// 폰 다리가 사용자에게 말할 것만 말하는지(D-24): 계정이 바뀌어 그만둔 요청은 조용히 끝나고, 알림 정리가 실패하면 말없이 다시 해 보고,
// 옛 Mac 이 모르는 요청은 어느 화면에서든 같은 한 문장으로 끝나며 그 Mac 을 '업데이트 필요'로 기억해요.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { e2ee, openSigned, sealSigned } from '@core/index.mjs';
import { createI18n } from '@core/i18n/index.mjs';
import { RemoteAi } from '../src/bridge/remote.js';
import { MobileRoom } from '../src/bridge/session.js';
import { fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure, tick, N } from './support/fakes.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const ko = createI18n('ko').t;
const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = '1'.repeat(24);

function setupRemote({ authorizeAi = () => true } = {}) {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000, authorizeAi });
  const status = (online) => remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online, lastSeen: '2026-12-23T01:00:00Z' }] });
  const answer = (m, value, ok = true) => {
    const s = sealSigned(ok ? { t: 'result', re: m.id, ok: true, value } : { t: 'result', re: m.id, ok: false, error: value }, ME, { dir: 'm2p', from: 'mac-dev' });
    remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body });
  };
  status(true);
  return { remote, sent, status, answer, opOf: (m) => openSigned(m.body, ME, { id: m.id, dir: 'p2m' }).value.op };
}

const rooms = new Set();
after(() => { for (const room of rooms) room.conn.disconnect(); });

async function setupRoom({ preview = null } = {}) {
  const server = fakeServer();
  await server.addUser('a@example.com', 'correct-horse-1');
  const backends = memoryBackends();
  const room = new MobileRoom({
    prefs: memoryPrefs(), secure: memorySecure(), fetch: server.fetch, WebSocket: fakeSockets().FakeSocket, preview, previewRetryMs: 5,
    openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n), kdf: { N, minN: N },
  });
  rooms.add(room);
  return { room, server };
}

test('옛 Mac 이 모르는 요청: 무엇을 눌렀든 같은 한 문장, 그 Mac 을 업데이트 필요로 기억하고 다시 켜지면 잊음', async () => {
  const { remote, sent, status, answer } = setupRemote();
  let told = 0;
  remote.on('macs', () => { told += 1; });
  for (const call of [() => remote.rules(), () => remote.room.rewrite(3, '글', 'short'), () => remote.botOptions(3, 'claude')]) {
    const before = sent.length;
    const p = call();
    p.catch(() => {});
    for (let i = 0; i < 3 && sent.length === before; i += 1) await tick();
    answer(sent[before], { code: 'bad_op', message: '이 Mac이 모르는 요청이에요.' }, false);
    await assert.rejects(p, (e) => e.code === 'bad_op' && e.key === 'mobile.mac.needsUpdate' && e.message === ko('mobile.mac.needsUpdate'));
  }
  assert.equal(remote.outdated.has(MAC), true);
  assert.equal(told, 1, '처음 알았을 때 한 번만 화면을 다시 그림');
  status(false);
  assert.equal(remote.outdated.has(MAC), false, 'Mac 앱이 다시 시작되면(업데이트했을 수 있음) 잊음');
  assert.equal(ko('mobile.mac.needsUpdate'), 'Mac의 Oh! About을 업데이트해 주세요.');
});

test('폰이 끊긴 사이 Mac 을 업데이트함: 다시 붙으면 업데이트 필요가 남지 않고, 아직 옛 Mac 이면 다음 요청 때 다시 기억함', async () => {
  const { remote, sent, status, answer } = setupRemote();
  const ask = async (value, ok) => {
    const before = sent.length;
    const p = remote.rules();
    p.catch(() => {});
    for (let i = 0; i < 5 && sent.length === before; i += 1) await tick();
    answer(sent[before], value, ok);
    return p.then(() => 'ok', (e) => e.code);
  };
  assert.equal(await ask({ code: 'bad_op' }, false), 'bad_op');
  assert.equal(remote.outdated.has(MAC), true);
  remote.disconnected(); // 폰이 뒤로 가 끊김: Mac 이 꺼졌다 켜지는 것을 폰은 보지 못해요
  status(true);
  assert.equal(remote.outdated.has(MAC), false);
  assert.equal(await ask({ rules: [] }, true), 'ok');
  assert.equal(remote.outdated.has(MAC), false);
  assert.equal(await ask({ code: 'bad_op' }, false), 'bad_op');
  assert.equal(remote.outdated.has(MAC), true, '업데이트하지 않은 Mac 은 다시 기억');
});

test('옛 Mac 에 보내기: 동의를 확인하는 요청을 몰라도 내용은 보내지 않고 같은 한 문장으로 끝남', async () => {
  const { remote, sent, answer, opOf } = setupRemote();
  const p = remote.ask.start({ question: 'private' });
  p.catch(() => {});
  await tick();
  assert.equal(opOf(sent[0]), 'consent.preflight');
  answer(sent[0], { code: 'bad_op' }, false);
  await assert.rejects(p, { code: 'bad_op', key: 'mobile.mac.needsUpdate' });
  assert.equal(sent.length, 1);
});

test('폰이 말하는 옛 Mac 안내 문장은 사전에 하나만 있음', () => {
  for (const lang of ['ko', 'en']) {
    const lines = ['mobile.mjs', 'core.mjs', 'workspace.mjs', 'solo.mjs', 'chat.mjs']
      .flatMap((f) => readFileSync(new URL(`../../app/core/i18n/${lang}/${f}`, import.meta.url), 'utf8').split('\n').filter((l) => /^\s*\w+: ['"]/.test(l)).map((l) => `${f}: ${l.trim()}`));
    const said = lines.filter((l) => (lang === 'ko' ? /Mac\S*( \S+){0,3}을 (최신 버전으로 )?업데이트/ : /[Uu]pdate \S.*\bMac\b/).test(l));
    assert.deepEqual(said.map((l) => l.split(':')[1].trim()), ['needsUpdate'], said.join('\n'));
  }
});

test('계정이 바뀌어 그만둔 요청은 오류로 끝나지만 화면에는 아무 말도 하지 않음', async () => {
  const { room, server } = await setupRoom();
  await room.login('a@example.com', 'correct-horse-1');
  const p = room.api('GET', '/api/me');
  p.catch(() => {});
  room.epoch += 1; // 답을 기다리는 사이 계정이 바뀜
  await assert.rejects(p, (e) => e.code === 'session_changed' && e.quiet === true && e.message === '');
  assert.ok(server.calls.length);

  const vite = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { errorText } = await vite.ssrLoadModule('/src/ui/parts.jsx');
    assert.equal(errorText(Object.assign(new Error(''), { code: 'session_changed', quiet: true }), '대신할 글'), '');
    assert.notEqual(errorText(new Error('')), '', '조용한 표시가 없으면 늘 까닭을 말함');
  } finally { await vite.close(); }
  assert.match(readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8'), /if \(!text\) return;/, '빈 알림은 띄우지 않음');
});

test('로그아웃하며 끝난 Mac 요청도 조용함', async () => {
  const { remote } = setupRemote();
  const p = remote.rules();
  p.catch(() => {});
  remote.reset();
  await assert.rejects(p, (e) => e.code === 'locked' && e.quiet === true);
});

test('알림 정리가 실패하면 말하지 않고 다시 해 봄', async () => {
  let calls = 0;
  let fail = 2;
  const preview = { update: async () => true, clear: async () => { calls += 1; if (fail > 0) { fail -= 1; throw new Error('keychain'); } } };
  const { room } = await setupRoom({ preview });
  const notices = [];
  room.on('notice', (text) => notices.push(text));
  await room.login('a@example.com', 'correct-horse-1');
  await room.logout();
  for (let i = 0; i < 200 && calls < 3; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(notices, []);
  assert.ok(calls >= 3, `실패한 뒤에도 다시 정리함(${calls}번)`);
});
