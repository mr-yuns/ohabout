// 로컬 ohabout 서버를 거친 폰 → 내 Mac 에이전트 첨부(카톡처럼 서버에 한 번에 올리는 길, docs/remote-ai.md).
// 폰은 실제 RemoteAi + 실제 Connection 으로 잠가 올리고(POST /api/me/drops), Mac 은 실제 RemoteAi + 실제 Connection 으로 받아 풀고 지워요.
// 서버가 본 틀·파일 폴더에 평문이 없고, 받은 뒤 서버에 남지 않는지, 옛 Mac 이면 조각으로 가는지 확인해요. 같은 파일을 두 길로 보내 걸린 시간도 적어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO } from '../../../server/test/support/client.js';
import * as e2ee from '../../../app/core/e2ee.mjs';
import { Connection } from '../../../app/core/connection.mjs';
import { RemoteAi as MacRemoteAi } from '../../../app/electron/remoteAi.mjs';
import { RemoteAi as MobileRemoteAi } from '../../src/bridge/remote.js';
import { dropUpload } from '../../src/bridge/dropUpload.js';
import { until } from '../../../app/test/support/until.mjs';

const serverRequire = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = serverRequire('ws');

function connect(base, token, device) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token, proto: PROTO, device })));
    socket.on('message', (raw) => { if (JSON.parse(raw).type === 'hello') resolve(socket); });
    socket.on('error', reject);
  });
}

async function withPair({ macDrop = true } = {}, run) {
  const srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const signup = await call('POST', '/api/signup', { email: 'drop@example.com', name: '첨부 시험', password: 'password-test-1' });
  const phoneToken = (await call('POST', '/api/login', { email: 'drop@example.com', password: 'password-test-1', client: 'mobile', device: 'local-iPhone' })).token;
  const macToken = (await call('POST', '/api/login', { email: 'drop@example.com', password: 'password-test-1', device: 'local-Mac' })).token;
  const pair = e2ee.generateKeyPair();
  const me = { userId: signup.user.id, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const frames = [];
  const staged = [];
  const sent = [];
  const deleted = [];
  const phoneConn = new Connection();
  phoneConn.configure({ serverUrl: base, token: phoneToken });
  const macConn = new Connection();
  macConn.configure({ serverUrl: base, token: macToken });
  let phone;
  let macSocket;
  try {
    phone = await connect(base, phoneToken, 'local-iPhone');
    macSocket = await connect(base, macToken, 'local-Mac');
    for (const s of [phone, macSocket]) { const send = s.send.bind(s); s.send = (x, ...r) => { frames.push(String(x)); return send(x, ...r); }; s.on('message', (m) => frames.push(String(m))); }
    let seq = 0;
    const macRemote = new MacRemoteAi({
      send: (message) => macSocket.send(JSON.stringify({ type: 'remote', ...message })),
      me: () => me,
      prefs: () => ({ remoteAi: true, remoteApprovals: true }),
      device: () => 'mac-test',
      deps: {
        info: async () => ({ device: 'local-Mac', ais: [] }),
        aiProvider: () => 'claude',
        aiConsents: () => raw('GET', '/api/me/ai-consents', undefined, macToken),
        soloKnown: () => true,
        soloFile: async (key, file) => { staged.push({ key, name: file.name, bytes: Buffer.from(file.bytes) }); seq += 1; return { id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`, name: file.name, size: file.bytes.length, image: false }; },
        soloFileDrop: () => {},
        soloSend: async (key, text, image, files) => { sent.push({ key, text, files }); },
        ...(macDrop ? { dropFetch: (id, max) => macConn.dropDownload(id, max), dropDelete: async (id) => { await macConn.api('DELETE', `/api/me/drops/${id}`); deleted.push(id); } } : {}),
      },
      log: { info() {}, warn() {}, error() {} },
      timers: { set: (fn) => ({ fn }), clear() {} },
    });
    const authorizeAi = async (grant) => { assert.equal((await raw('PUT', '/api/me/ai-consents', { ...grant, version: 1, allowed: true }, phoneToken)).status, 200); return true; };
    const mobile = new MobileRemoteAi({ authorizeAi, send: (message) => phone.send(JSON.stringify({ type: 'remote', ...message })), me: () => me, drop: { ready: () => true, put: (sealed, onSent, stopped) => dropUpload(phoneConn, sealed, onSent, stopped, { XHR: null }), remove: (id) => phoneConn.api('DELETE', `/api/me/drops/${id}`) } });
    phone.on('message', (m) => { const v = JSON.parse(m); if (['remote', 'remote_error', 'mac_status'].includes(v.type)) mobile.onMessage(v); });
    macSocket.on('message', (m) => { const v = JSON.parse(m); if (v.type === 'remote') macRemote.onMessage(v); });
    await until(() => mobile.mac?.device === 'local-Mac');
    await mobile.info();
    await run({ mobile, staged, sent, frames, deleted, macConn });
  } finally {
    phone?.close();
    macSocket?.close();
    await srv.close();
  }
}

const fileOf = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 4096) b.set(e2ee.randomBytes(Math.min(4096, n - i)), i); return b; };

test('서버로 받는 Mac: 폰이 잠가 한 번에 올린 파일을 Mac 이 받아 그대로 두고, 서버 틀에는 내용·이름이 없어요', async () => {
  await withPair({}, async ({ mobile, staged, sent, frames, deleted, macConn }) => {
    const doc = fileOf(3 * 1024 * 1024 + 77);
    const marker = new TextEncoder().encode('PLAIN-MARKER-0123456789');
    doc.set(marker, 1000);
    const seen = [];
    const out = await mobile.solo.send('claude:k1', '봐 줘', { files: [{ name: '회의록-비밀.pdf', blob: new Blob([doc]), image: false }], onProgress: (p) => seen.push(p.sent) });
    assert.deepEqual(out, { queued: true });
    assert.equal(staged.length, 1);
    assert.equal(staged[0].name, '회의록-비밀.pdf');
    assert.equal(createHash('sha256').update(staged[0].bytes).digest('hex'), createHash('sha256').update(doc).digest('hex'));
    assert.deepEqual(sent.map((s) => s.files.length), [1]);
    assert.equal(seen.at(-1), doc.length);
    const solo = frames.map((f) => JSON.parse(f)).filter((f) => f.type === 'remote');
    assert.ok(solo.every((f) => f.body.length < 20000), '원격 틀은 작음(내용은 서버 올리기로)');
    const all = frames.join('\n');
    assert.ok(!all.includes('회의록') && !all.includes('PLAIN-MARKER'), '틀에 이름·내용 평문 없음');
    await until(() => deleted.length === 1);
    await assert.rejects(macConn.dropDownload(deleted[0]), (e) => e.status === 404, 'Mac 이 받은 뒤 서버에 남지 않음');
  });
});

test('옛 Mac(서버에서 받지 못함)에는 같은 파일을 예전처럼 조각으로 보내요', async () => {
  await withPair({ macDrop: false }, async ({ mobile, staged, frames }) => {
    const doc = fileOf(300 * 1024);
    await mobile.solo.send('claude:k1', '봐 줘', { files: [{ name: 'a.bin', blob: new Blob([doc]), image: false }] });
    assert.equal(createHash('sha256').update(staged[0].bytes).digest('hex'), createHash('sha256').update(doc).digest('hex'));
    assert.ok(frames.filter((f) => JSON.parse(f).type === 'remote').length > 3, '조각 여러 개로');
  });
});

test('걸린 시간(같은 17.5MB, 로컬 서버): 서버 한 번 올리기와 조각 나눠 보내기', { timeout: 300e3 }, async () => {
  const doc = fileOf(Math.round(17.5 * 1024 * 1024));
  const times = {};
  for (const [name, macDrop] of [['drop', true], ['relay', false]]) {
    await withPair({ macDrop }, async ({ mobile, staged }) => {
      const t0 = performance.now();
      await mobile.solo.send('claude:k1', '봐 줘', { files: [{ name: 'v.mov', blob: new Blob([doc]), image: false }] });
      times[name] = Math.round(performance.now() - t0);
      assert.equal(staged[0].bytes.length, doc.length);
    });
  }
  console.log(`[drop-timing] drop=${times.drop}ms relay=${times.relay}ms`);
  assert.ok(times.drop < times.relay, '서버 한 번 올리기가 더 빨라요');
});
