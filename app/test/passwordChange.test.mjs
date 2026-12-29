// 설정에서 지금 비밀번호를 알고 바꾸기: 자료가 하나도 닫히지 않는지, 답을 못 받아도 바뀌었는지 알 수 있는지(QA PA7-27).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { EXPECT, N, NEXT, OLD, openAll, ready } from './support/accountWorld.mjs';

const THIRD = 'third-password-789';
const change = (c, currentPassword, newPassword, o = {}) => account.sendPasswordRequest(c.api, { method: 'PATCH', path: '/api/me', body: { currentPassword, newPassword } },
  { email: c.email, privateKey: c.vault.me.privateKey, signKey: c.vault.me.signKey, confirmWaits: [0, 5, 5], ...N, ...o });
const lost = () => Object.assign(new Error('offline'), { code: 'offline', status: 0 });
const isChange = (method, path) => method === 'PATCH' && path === '/api/me';
const login = async (w, email, password) => { const c = w.device(); c.email = email; return c.start(await account.login(c.api, { email, password }, N)); };
const failures = (w) => w.db.prepare('SELECT COUNT(*) n FROM login_failures').get().n;

test('지금 비밀번호를 알고 바꾸면 메모·봇 기억·내 방식·봇 설정·채널·DM 이 쓰던 기기와 다시 로그인한 기기에서 모두 그대로 열린다', async (t) => {
  const { w, me, data } = await ready(t);
  const other = await login(w, me.email, OLD);
  const keys = () => w.db.prepare('SELECT public_key, sign_public_key FROM users WHERE id = ?').get(me.user.id);
  const before = keys(), rows = w.db.prepare('SELECT COUNT(*) n FROM room_keys WHERE user_id = ?').get(me.user.id).n;
  assert.equal((await change(me, OLD, NEXT)).user.id, me.user.id);
  assert.deepEqual(keys(), before, '계정의 열쇠 쌍은 바뀌지 않아요');
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM room_keys WHERE user_id = ?').get(me.user.id).n, rows);
  assert.deepEqual(await openAll(w, me, data), EXPECT, '바꾼 기기는 로그인이 이어지고 모두 열려요');
  await assert.rejects(other.api('GET', '/api/me'), { status: 401 }, '다른 기기는 로그아웃돼요');
  await assert.rejects(login(w, me.email, OLD), { status: 401 });
  const again = await login(w, me.email, NEXT);
  assert.deepEqual(await openAll(w, again, data), EXPECT);
  // 한 번 더 바꿔도 같아요.
  await change(again, NEXT, THIRD);
  assert.deepEqual(await openAll(w, await login(w, me.email, THIRD), data), EXPECT);
});

test('바뀐 뒤 답만 끊기면 스스로 확인해 바꿨다고 알리고, 로그인 실패로 세지 않는다', async (t) => {
  const { w, me, data } = await ready(t);
  me.hooks.after = (method, path) => { if (isChange(method, path)) throw lost(); };
  const r = await change(me, OLD, NEXT);
  assert.equal(r.user.id, me.user.id);
  assert.equal(failures(w), 0);
  me.hooks.after = null;
  assert.deepEqual(await openAll(w, await login(w, me.email, NEXT), data), EXPECT);
});

test('답이 끊긴 요청을 브라우저가 스스로 한 번 더 보내 두 번째가 거절돼도, 바뀐 것을 알아보고 바꿨다고 알린다', async (t) => {
  const { w, me } = await ready(t);
  let sent = 0;
  // 첫 요청은 됐지만 답이 끊기고, 같은 요청이 다시 가서 "지금 비밀번호가 맞지 않아요"를 받아요(Chrome 이 쉬던 연결에서 하는 일).
  me.hooks.after = async (method, path) => { if (isChange(method, path) && (sent += 1) === 1) throw Object.assign(new Error('bad'), { status: 400, code: 'bad_password' }); };
  assert.equal((await change(me, OLD, NEXT)).user.id, me.user.id);
  assert.equal(sent, 1);
  me.hooks.after = null;
  await login(w, me.email, NEXT);
  // 정말 틀린 비밀번호는 그대로 틀렸다고 알려요.
  await assert.rejects(change(me, OLD, THIRD), { code: 'bad_password' });
});

test('보내기 전에 끊기면 바뀌지 않았다고 알리고, 이어진 뒤 다시 누르면 바뀐다', async (t) => {
  const { w, me } = await ready(t);
  me.hooks.before = (method, path) => { if (isChange(method, path)) throw lost(); };
  await assert.rejects(change(me, OLD, NEXT), { code: 'offline' });
  me.hooks.before = null;
  await change(me, OLD, NEXT);
  await login(w, me.email, NEXT);
});

test('확인도 못 하면 모른다고 알리고, 이어진 뒤 그대로 다시 누르면 이미 바뀐 것을 알려 준다', async (t) => {
  const { w, me } = await ready(t);
  let down = false;
  me.hooks.before = () => { if (down) throw lost(); };
  me.hooks.after = (method, path) => { if (isChange(method, path)) { down = true; throw lost(); } };
  await assert.rejects(change(me, OLD, NEXT), { code: 'password_unsure', key: 'core.account.changeUnsure' });
  down = false;
  me.hooks.after = null;
  // 새 비밀번호를 앞과 다르게 적었으면: 지금 비밀번호가 무엇인지 알려 줘요(틀렸다고만 하지 않고 로그인 실패로도 세지 않음).
  await assert.rejects(change(me, OLD, THIRD), { code: 'password_moved', key: 'core.account.changeAlready' });
  assert.equal(failures(w), 0);
  assert.equal((await change(me, OLD, NEXT)).user.id, me.user.id);
  assert.equal(failures(w), 0);
  // 확인된 뒤에는 평소처럼 봐요.
  await assert.rejects(change(me, OLD, THIRD), { code: 'bad_password' });
  await change(me, NEXT, THIRD);
});

test('지금과 같은 비밀번호로는 바꾸지 않는다', async (t) => {
  const { w, me } = await ready(t);
  const other = await login(w, me.email, OLD);
  await assert.rejects(change(me, OLD, OLD), { code: 'same_password', key: 'errors.same_password_2' });
  assert.equal((await other.api('GET', '/api/me')).user.id, me.user.id, '다른 기기도 로그아웃되지 않아요');
  // 앱을 거치지 않고 지금 값을 그대로 다시 올려도 서버가 받지 않아요.
  const row = w.db.prepare('SELECT * FROM users WHERE id = ?').get(me.user.id);
  const pre = await me.api('POST', '/api/prelogin', { email: me.email });
  const keys = await (await import('../core/e2ee.mjs')).derivePasswordKeys(OLD, pre.kdfSalt, pre.kdfN);
  await assert.rejects(me.api('PATCH', '/api/me', { currentLoginKey: keys.loginKey, loginKey: keys.loginKey, kdfSalt: pre.kdfSalt, kdfN: pre.kdfN,
    publicKey: row.public_key, signPublicKey: row.sign_public_key, encPrivateKey: row.enc_private_key, encSignKey: row.enc_sign_key }), { status: 400, code: 'same_password' });
});
