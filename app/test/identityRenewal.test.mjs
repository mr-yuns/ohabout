// 닫힌 채널의 [본인 확인하기]: 로그인한 채 이메일 인증번호로 비밀번호를 새로 정하고 이 Mac 의 로그인을 이어 가요(electron/identityRenewal.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createIdentityRenewal } from '../electron/identityRenewal.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function mac({ reset, openFails = false } = {}) {
  const m = { me: { id: 1, email: 'lee@example.com' }, epoch: 1, log: [], sent: [], keys: { privateKey: new Uint8Array(4).fill(7), signKey: new Uint8Array(4).fill(7) } };
  m.flow = createIdentityRenewal({
    me: () => m.me,
    mark: () => m.epoch,
    changed: () => Object.assign(new Error('바뀜'), { code: 'session_changed' }),
    connect: () => async (method, path, body) => { m.sent.push([path, body]); return { ok: true }; },
    reset: async (api, input) => { m.log.push('reset'); m.input = input; return reset ? reset(m) : { user: m.me, token: 'new', ...m.keys }; },
    close: async () => { m.log.push('close'); m.epoch += 1; },
    open: async (out) => { m.log.push('open'); if (openFails) throw new Error('열지 못함'); m.token = out.token; },
    expire: async (reason) => { m.log.push(`login:${reason}`); m.me = null; },
  });
  return m;
}

test('번호는 지금 로그인한 계정의 이메일로만 보내고 확인해요. 로그인하지 않았으면 보내지 않아요', async () => {
  const m = mac();
  await m.flow.start('someone@else.example');
  await m.flow.check('12345678', 'someone@else.example');
  assert.deepEqual(m.sent, [['/api/password/recovery/start', { email: 'lee@example.com' }], ['/api/password/recovery/check', { email: 'lee@example.com', code: '12345678' }]]);
  m.me = null;
  await assert.rejects(m.flow.start(), { code: 'session_changed' });
  assert.equal(m.sent.length, 2);
});

test('새 비밀번호를 정하면 옛 로그인을 닫고 새 로그인으로 이어 가요. 서버의 끊김이 답보다 먼저 와도 로그인 화면으로 가지 않아요', async () => {
  const m = mac({ reset: (x) => { assert.equal(x.flow.hold('password_recovered'), true); return { user: x.me, token: 'new', ...x.keys }; } });
  assert.equal(m.flow.hold('expired'), false, '평소의 끊김은 붙잡지 않아요');
  const user = await m.flow.finish('12345678', 'next-password');
  assert.deepEqual([user.email, m.token, m.log, m.input], ['lee@example.com', 'new', ['reset', 'close', 'open'], { email: 'lee@example.com', code: '12345678', newPassword: 'next-password' }]);
  assert.equal(m.flow.hold('expired'), false, '마친 뒤의 끊김은 평소처럼');
});

test('번호가 틀리는 등 거절되면 로그인한 그대로 남고, 답을 잃었는데 로그인이 끊겼으면 로그인 화면에서 까닭을 알려요', async () => {
  const no = mac({ reset: () => { throw Object.assign(new Error('틀림'), { code: 'bad_recovery_code' }); } });
  await assert.rejects(no.flow.finish('00000000', 'next-password'), { code: 'bad_recovery_code' });
  assert.deepEqual([no.log, no.me.id, no.flow.hold('expired')], [['reset'], 1, false]);
  const lost = mac({ reset: (x) => { x.flow.hold('password_recovered'); throw Object.assign(new Error('끊김'), { code: 'offline' }); } });
  await assert.rejects(lost.flow.finish('12345678', 'next-password'), { code: 'offline' });
  assert.deepEqual(lost.log, ['reset', 'login:password_recovered']);
});

test('마치는 사이 다른 계정으로 바뀌었으면 그 계정을 건드리지 않고 받은 것을 지워요. 두 번 겹쳐 마치지 않아요', async () => {
  const m = mac({ reset: async (x) => { await assert.rejects(x.flow.finish('12345678', 'again'), { code: 'session_changed' }); x.epoch += 1; return { user: x.me, token: 'new', ...x.keys }; } });
  await assert.rejects(m.flow.finish('12345678', 'next-password'), { code: 'session_changed' });
  assert.deepEqual([m.log, m.token], [['reset'], undefined]);
  assert.ok(m.keys.privateKey.every((x) => x === 0) && m.keys.signKey.every((x) => x === 0));
});

test('비밀번호는 바뀌었는데 이 Mac 에서 열지 못하면 새 비밀번호로 로그인하게 해요', async () => {
  const m = mac({ openFails: true });
  await assert.rejects(m.flow.finish('12345678', 'next-password'), /열지 못함/);
  assert.deepEqual([m.log, m.flow.hold('expired')], [['reset', 'close', 'open', 'login:password_recovered'], false]);
});

test('이어 붙임: 화면은 이메일을 보내지 않고, 로그아웃은 본인 확인과 상관없으며, 마친 뒤 보던 채널로 돌아와요', () => {
  const preload = read('electron/preload.cjs'), main = read('electron/main.mjs'), app = read('src/App.jsx');
  assert.match(preload, /identityStart: \(\) => call\('identity:start'\),\n\s+identityCheck: \(code\) => call\('identity:check', code\),\n\s+identityFinish: \(code, newPassword, roomId\) => call\('identity:finish', \{ code, newPassword, roomId \}\),/);
  assert.match(preload, /logout: \(\) => call\('auth:logout'\),/);
  const expire = main.slice(main.indexOf('async function expireSession('));
  assert.match(main, /reset: async \(api, input\) => deviceApproval\.renew\(api, input,/, '메모와 봇 기억을 옮기며 바꿔요');
  assert.match(expire.split('\n')[2], /if \(identityRenewal\.hold\(reason\)\) return;/);
  assert.match(main, /send\('auth:renewed', \{ user \}\);\n\s+if \([^\n]*\) primaryNavigation\.send\('ui:openRoom', \{ roomId \}\);/);
  assert.doesNotMatch(app, /identityReset|logout\(\{ identity/);
  assert.match(app, /onConfirmIdentity=\{\(\) => setIdentityOpen\(/);
  assert.match(app, /window\.room\.onAuthRenewed\?\.\(/);
});
