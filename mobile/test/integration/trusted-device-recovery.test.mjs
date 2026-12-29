import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { DEFAULT_SERVER } from '../../src/bridge/csp.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';

const require = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = require('ws');

async function setup(t) {
  const emails = [];
  let skew = 0;
  const srv = createRoomServer({ accountRecoveryEnabled: true, rateLimit: false, backupDir: '', publicEmailDomains: ['example.invalid'], clock: () => Date.now() + skew,
    mailer: { send: async mail => { emails.push(mail); } } });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + srv.server.address().port;
  const stages = [];
  const phone = deviceName => {
    const backends = memoryBackends();
    return new MobileRoom({
      secure: memorySecure(), prefs: memoryPrefs(), openBackend: backends.open, dropBackend: backends.drop,
      kdf: { N: TEST_KDF_N, minN: TEST_KDF_N }, deviceName: () => deviceName,
      WebSocket: class extends WebSocket { constructor(url) { super(origin.replace('http:', 'ws:') + new URL(url).pathname); } },
      fetch: async (url, init) => {
        const request = new URL(url);
        assert.equal(request.origin, DEFAULT_SERVER);
        if (request.pathname.endsWith('device-request') || request.pathname.endsWith('recovery/finish')) {
          stages.push({ path: request.pathname, fields: Object.keys(JSON.parse(init.body)) });
        }
        return fetch(origin + request.pathname + request.search, init);
      },
    });
  };
  const phones = [];
  t.after(async () => {
    for (const p of phones) { p.conn.disconnect(); p.deviceRecoveryCancel(); }
    await srv.close();
    srv.db.close();
  });
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  return { srv, raw, app: appClient(raw), stages, emails, open: name => { const p = phone(name); phones.push(p); return p; },
    later: ms => { skew += ms; }, code: email => emails.filter(m => m.to === email).at(-1).subject.match(/\b[0-9]{8}$/)?.[0] };
}

test('두 iPhone 앱 세션에서 기존 기기가 승인한 뒤에만 새 기기로 로그인한다', async t => {
  const { raw, app, stages, open, code: codeOf } = await setup(t);
  const old = open('기존 iPhone'), next = open('새 iPhone');
  const email = 'trusted-device@example.invalid';
  const password = 'old-mobile-recovery-pass';
  const newPassword = 'new-mobile-recovery-pass';
  assert.equal((await app('POST', '/api/signup', { email, name: '복구 시험자', password })).status, 200);
  await old.login(email, password);
  const oldToken = old.conn.token;
  assert.equal((await next.health()).trustedDeviceRecovery, true);
  await next.requestPasswordRecovery(email);
  const code = codeOf(email);
  assert.ok(code);
  const waiting = await next.deviceRecoveryStart({ email, code, newPassword });
  assert.equal(waiting.state, 'waiting');
  assert.ok(Date.parse(waiting.expiresAt) > Date.now(), '남은 시간을 보여 줄 수 있게 끝나는 때도 알려요');
  assert.deepEqual(await next.deviceRecoveryStatus(), { state: 'waiting' });
  await assert.rejects(next.deviceRecoveryFinish(), { code: 'recovery_device_waiting' });
  const { requests } = await old.keyReplacementRequests();
  assert.equal(requests[0].device, '새 iPhone');
  assert.deepEqual(Object.keys(requests[0]).sort(), ['askedAt', 'carry', 'device', 'expiresAt', 'requestId']);
  assert.equal(requests[0].carry, 'all', '이 폰의 것을 새 기기로 옮겨 줄 수 있음');
  assert.equal((await old.approveKeyReplacement(requests[0].requestId)).approved, true);
  assert.deepEqual(await next.deviceRecoveryStatus(), { state: 'approved', carried: true });
  assert.equal((await next.deviceRecoveryFinish()).email, email);
  assert.equal((await raw('GET', '/api/me', undefined, oldToken)).status, 401);
  assert.equal((await raw('GET', '/api/me', undefined, next.conn.token)).status, 200);
  assert.deepEqual(stages[0].fields.sort(), ['carry', 'code', 'device', 'email', 'publicKey', 'signPublicKey']);
  assert.ok(stages[1].fields.includes('replacementProof'));
  assert.ok(stages.every(item => !item.fields.includes('newPassword')));
});

test('PA7-01 새 기기를 승인한 폰은 새 비밀번호로 다시 들어와도 메모와 지난 글을 그대로 읽는다', async t => {
  const { app, open, code } = await setup(t);
  const email = 'approver@example.invalid', password = 'old-mobile-recovery-pass', newPassword = 'new-mobile-recovery-pass';
  assert.equal((await app('POST', '/api/signup', { email, name: '승인한 사람', password })).status, 200);
  const old = open('쓰던 폰'), next = open('새 폰');
  await old.login(email, password);
  await old.vault.sync();
  await old.memoAdd('잃으면 안 되는 메모');
  const roomId = (await old.api('POST', '/api/rooms', { title: '혼자 쓰는 채널' })).room.id;
  await old.vault.afterApi('POST', '/api/rooms', {}, { room: { id: roomId } });
  await old.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '승인하기 전의 글' });
  await next.requestPasswordRecovery(email);
  await next.deviceRecoveryStart({ email, code: code(email), newPassword });
  await old.approveKeyReplacement((await old.keyReplacementRequests()).requests[0].requestId);
  await next.deviceRecoveryStatus();
  await next.deviceRecoveryFinish();
  await old.login(email, newPassword);
  for (const phone of [old, next]) {
    await phone.vault.sync();
    assert.deepEqual((await phone.memoList()).map((m) => m.text), ['잃으면 안 되는 메모']);
    assert.ok((await phone.api('GET', `/api/rooms/${roomId}`)).messages.some((m) => m.body === '승인하기 전의 글'));
  }
});

test('임시 비밀번호로 들어오는 폰은 인증번호가 있어야 하고, 다른 구성원의 폰에는 아무것도 뜨지 않은 채 채널이 다시 열린다', async t => {
  const { srv, app, open, later, code } = await setup(t);
  const [boss, email] = ['boss@example.invalid', 'back@example.invalid'], password = 'old-mobile-recovery-pass', newPassword = 'new-mobile-recovery-pass';
  for (const [name, at] of [['관리자', boss], ['돌아온 구성원', email]]) assert.equal((await app('POST', '/api/signup', { email: at, name, password })).status, 200);
  const mate = open('관리자 폰'), mine = open('쓰던 폰');
  await mate.login(boss, password);
  await mate.vault.sync();
  const joined = srv.db.prepare('SELECT id, status FROM users WHERE email = ?').get(email);
  if (joined.status === 'pending') await mate.api('POST', `/api/admin/users/${joined.id}`, { status: 'active' });
  await mine.login(email, password);
  const invite = [{ userId: mine.user.id }];
  const roomId = (await mate.api('POST', '/api/rooms', { title: '같이 쓰는 채널', invite })).room.id;
  await mate.vault.afterApi('POST', '/api/rooms', { invite }, { room: { id: roomId } });
  await mate.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '다시 정하기 전의 글' });
  await mine.vault.sync();
  // 쓰던 폰에서 새 기기 요청을 거절하면 하루 동안 번호로는 다시 정할 수 없어요.
  const next = open('새 폰');
  await next.requestPasswordRecovery(email);
  await next.deviceRecoveryStart({ email, code: code(email), newPassword });
  await mine.rejectKeyReplacement((await mine.keyReplacementRequests()).requests[0].requestId);
  later(61e3);
  const temp = await mate.api('POST', `/api/admin/users/${mine.user.id}/reset-password`, {});
  assert.equal(temp.codeBy, 'mail');
  const told = [];
  for (const name of ['notice', 'ask', 'asks', 'key-changed']) { mate.on(name, x => told.push([name, x])); mate.vault.on(name, x => told.push([name, x])); }
  await assert.rejects(next.finishReset(email, temp.tempPassword, newPassword), { code: 'reset_code_required' });
  await next.requestPasswordRecovery(email);
  await assert.rejects(next.checkRecoveryCode(email, code(email)), { code: 'recovery_rejected' });
  // 거절한 뒤에 관리자가 만든 임시 비밀번호로는 바로 마칠 수 있어요. 이메일만으로 마치는 길은 위처럼 하루 동안 막혀 있어요.
  await next.finishReset(email, temp.tempPassword, newPassword, code(email));
  for (let i = 0; i < 2; i += 1) { await mate.vault.sync(); await next.vault.sync(); }
  const read = async p => (await p.api('GET', `/api/rooms/${roomId}`)).messages.map(m => [m.kind, m.body]);
  assert.deepEqual(await read(next), await read(mate));
  assert.ok((await read(next)).some(([kind, body]) => kind === 'chat' && body === '다시 정하기 전의 글'));
  assert.deepEqual([told.filter(([name]) => name !== 'notice'), mate.keyAsks()], [[], []]);
  assert.equal(told.some(([, x]) => String(x).includes('돌아온 구성원')), false);
});
