// 로컬 ohabout 서버의 실제 WebSocket 중계를 거친 원격 요청의 출처 확인.
// 서버(또는 서버를 장악한 사람)는 내 공개 열쇠를 알아 요청을 잠글 수는 있지만 내 서명 열쇠가 없어서, 그렇게 만든 요청은 Mac 이 실행하지 않아야 해요.
// 실제 서버 중계에 Mac 쪽 실제 RemoteAi 와 폰 쪽 실제 RemoteAi 를 붙이고, 실행부(deps)만 가짜예요. 운영 서버·계정·Mac은 쓰지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO } from '../../../server/test/support/client.js';
import * as e2ee from '../../../app/core/e2ee.mjs';
import { openSigned, sealSigned, sealToSelf } from '../../../app/core/remote.mjs';
import { RemoteAi as MacRemoteAi } from '../../../app/electron/remoteAi.mjs';
import { RemoteAi as MobileRemoteAi } from '../../src/bridge/remote.js';

const serverRequire = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = serverRequire('ws');

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (fn, ms = 3000) => {
  const started = Date.now();
  while (!(await fn())) {
    if (Date.now() - started > ms) throw new Error('로컬 WebSocket 왕복이 시간 안에 끝나지 않았어요.');
    await wait(15);
  }
};
const MAC_DEVICE = 'mac-device-0001';

async function setupServer() {
  const srv = createRoomServer({ rateLimit: false });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${srv.server.address().port}`;
    const raw = async (method, path, body, token) => {
      const res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, ...(await res.json()) };
    };
    const call = appClient(raw);
    const signup = await call('POST', '/api/signup', { email: 'local-sign@example.com', name: '로컬 서명 시험', password: 'password-test-1' });
    const mobileToken = (await call('POST', '/api/login', { email: 'local-sign@example.com', password: 'password-test-1', client: 'mobile', device: 'local-iPhone' })).token;
    const macToken = (await call('POST', '/api/login', { email: 'local-sign@example.com', password: 'password-test-1', device: 'local-Mac' })).token;
    return { srv, base, userId: signup.user.id, mobileToken, macToken, stop: () => srv.close() };
  } catch (error) {
    await srv.close();
    throw error;
  }
}

function connect(base, token, device) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token, proto: PROTO, device })));
    socket.on('message', (raw) => { if (JSON.parse(raw).type === 'hello') resolve({ socket }); });
    socket.on('error', reject);
  });
}

async function withPair(run, macOptions = {}) {
  const t = await setupServer();
  const pair = e2ee.generateKeyPair();
  const me = { userId: t.userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const calls = [];
  const logs = [];
  const toPhone = []; // 폰 소켓이 받은 원격 메시지(풀어 본 값)
  let phone;
  let macSocket;
  try {
    phone = await connect(t.base, t.mobileToken, 'local-iPhone');
    macSocket = await connect(t.base, t.macToken, 'local-Mac');
    const macRemote = new MacRemoteAi({
      send: (message) => macSocket.socket.send(JSON.stringify({ type: 'remote', ...message })),
      me: () => me,
      device: () => MAC_DEVICE,
      prefs: () => ({ remoteAi: true, remoteApprovals: true }),
      deps: { info: async () => ({ device: 'Mac', ais: [], folders: [], defaultFolder: '' }), soloStart: async (ai, folder) => { calls.push(['soloStart', ai, folder]); return 'claude:k1'; } },
      log: { info: (c, m) => logs.push(m), warn: (c, m) => logs.push(m), error: (c, m) => logs.push(m) },
      timers: { set: (fn) => ({ fn }), clear() {} },
      ...macOptions,
    });
    const mobile = new MobileRemoteAi({ send: (message) => phone.socket.send(JSON.stringify({ type: 'remote', ...message })), me: () => me });
    phone.socket.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.type === 'remote') {
        try { toPhone.push({ fromSid: m.fromSid, ...openSigned(m.body, me, { id: m.id, dir: 'm2p' }) }); } catch { /* 풀리지 않는 것은 시험에서 볼 필요 없음 */ }
      }
      if (['remote', 'remote_error', 'mac_status'].includes(m.type)) mobile.onMessage(m);
    });
    macSocket.socket.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'remote') macRemote.onMessage(m); });
    await until(() => mobile.mac?.device === 'local-Mac');
    // 폰 소켓으로 직접 보내는 값(서버가 만든 것과 같은 모양): 폰 앱의 서명 없이 내 공개 열쇠로 잠근 요청
    const inject = (body, id) => phone.socket.send(JSON.stringify({ type: 'remote', id, toSid: mobile.mac.sid, body }));
    await run({ mobile, me, calls, logs, toPhone, inject, phone, macSocket });
  } finally {
    phone?.socket.close();
    macSocket?.socket.close();
    await t.stop();
  }
}

const START = { op: 'solo.start', args: { ai: 'claude', folder: '' } };

test('정상: 폰이 서명한 요청은 실제 서버 중계를 거쳐 Mac 이 실행하고, Mac 의 결과에도 서명이 있고, 폰이 Mac 의 기기 번호를 기억해 다음 요청에 실음', async () => {
  await withPair(async ({ mobile, calls, toPhone }) => {
    await mobile.info();
    assert.equal(mobile.deviceOf.get(mobile.mac.sid), MAC_DEVICE, 'Mac 이 서명하며 알려 준 기기 번호를 기억');
    assert.ok(toPhone.length > 0 && toPhone.every((m) => m.signed && m.from === MAC_DEVICE), 'Mac 이 보낸 것은 모두 서명됨');
    assert.equal(await mobile.solo.start('claude', ''), 'claude:k1');
    assert.deepEqual(calls, [['soloStart', 'claude', '']]);
  });
});

test('위조: 서버가 내 공개 열쇠로 잠가 넣은 요청(서명 없음)은 Mac 이 실행하지 않고, 폰에는 앱을 업데이트하라는 코드(phone_update)만 감', async () => {
  await withPair(async ({ mobile, me, calls, toPhone, inject }) => {
    const forged = sealToSelf(START, { userId: me.userId, publicKey: me.publicKey }, { dir: 'p2m' });
    inject(forged.body, forged.id);
    await until(() => toPhone.some((m) => m.value?.re === forged.id));
    const reply = toPhone.find((m) => m.value?.re === forged.id).value;
    assert.equal(reply.ok, false);
    assert.equal(reply.error.code, 'phone_update');
    assert.match(reply.error.message, /업데이트/);
    await wait(100);
    assert.deepEqual(calls, [], '실행되지 않음');
  });
});

test('위조: 다른 서명 열쇠(다른 계정·다른 기기가 만든 것)로 서명했거나 서명을 지어낸 요청은 아무 답 없이 버려짐', async () => {
  await withPair(async ({ mobile, me, calls, toPhone, logs, inject }) => {
    await mobile.info();
    const before = toPhone.length;
    const attacker = e2ee.generateSignKeyPair();
    const wrongKey = sealSigned(START, { ...me, ...attacker }, { dir: 'p2m', to: MAC_DEVICE });
    inject(wrongKey.body, wrongKey.id);
    // 서명 칸만 지어내기: 맞는 모양의 서명 글(64바이트)이지만 이 요청의 서명이 아님
    const fake = sealToSelf({ ...START, s: { v: 1, from: '', to: MAC_DEVICE, sig: e2ee.sign(attacker.signKey, 'x') } }, me, { dir: 'p2m' });
    inject(fake.body, fake.id);
    await until(() => logs.filter((l) => l.includes('bad_signature')).length === 2);
    await wait(100);
    assert.deepEqual(calls, []);
    assert.equal(toPhone.length, before, '답도 없음');
  });
});

test('다른 기기로 돌려쓰기: 다른 Mac 으로 가는 서명된 요청은 이 Mac 이 실행하지 않고 mac_changed 로 알림, 서명된 요청을 그대로 다시 보내도 한 번만 실행', async () => {
  await withPair(async ({ mobile, me, calls, toPhone, inject }) => {
    await mobile.info();
    const other = sealSigned(START, me, { dir: 'p2m', to: 'some-other-mac' });
    inject(other.body, other.id);
    await until(() => toPhone.some((m) => m.value?.re === other.id));
    assert.equal(toPhone.find((m) => m.value?.re === other.id).value.error.code, 'mac_changed');
    assert.deepEqual(calls, []);
    const mine = sealSigned(START, me, { dir: 'p2m', to: MAC_DEVICE });
    inject(mine.body, mine.id);
    inject(mine.body, mine.id); // 서버가 같은 요청을 다시 넣음
    await until(() => calls.length >= 1);
    await wait(150);
    assert.equal(calls.length, 1, '재전송은 버려짐');
  });
});

test('호환: 서명 없는 요청을 받도록 켠 Mac(옛 폰 허용 기간)은 서명 없는 요청도 실행하되, 서명이 틀린 것은 여전히 버림', async () => {
  await withPair(async ({ me, calls, inject, toPhone }) => {
    const old = sealToSelf(START, { userId: me.userId, publicKey: me.publicKey }, { dir: 'p2m' });
    inject(old.body, old.id);
    await until(() => calls.length === 1);
    const bad = sealToSelf({ ...START, s: { v: 1, from: '', to: '', sig: 'AAAA' } }, me, { dir: 'p2m' });
    inject(bad.body, bad.id);
    await wait(150);
    assert.equal(calls.length, 1);
    assert.ok(!toPhone.some((m) => m.value?.re === bad.id));
  }, { requireSigned: false });
});
