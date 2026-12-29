// 로그인된 기기에서 승인받아 비밀번호를 다시 정하면 내 메모·봇 기억·내 방식·봇 설정·지난 글이 새 기기에서도 바로 열리는지(QA MR-07, PA7-03).
// 실제 방 서버(메모리 DB)에 앱의 계층을 붙여요. 동료는 접속하지 않은 채로 봐요(동료가 다시 건네주지 못하는 상황).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import * as account from '../core/account.mjs';
import { loadSealed, openOwned } from '../core/sealed.mjs';
import { openMemo, sealMemo } from '../core/memos.mjs';
import { N, OLD, NEXT, id22, openAll, EXPECT, memory, snapshot, ready, approveFirst } from './support/accountWorld.mjs';

// 이 기기에 예전 기억이 없으면 봇 설정에는 주인 서명을 하지 않아요(옮겨 온 서명을 맞춰 볼 값이 없음). 봇이 도는 Mac 이 전에 확인한 내용과 같은지 스스로 봐요(svcSettingsSeen.test).
const MOVED = { ...EXPECT, bot: { ...EXPECT.bot, signed: false } };

for (const known of [false, true]) test(`승인받아 비밀번호를 다시 정하면 동료가 없어도 메모·봇 기억·내 방식·봇 설정·혼자 채널·DM 이 새 기기에서 모두 열린다(${known ? '전에 쓰던 기기' : '처음 쓰는 기기'})`, async (t) => {
  const { w, me, mate, data } = await ready(t);
  const trustBefore = Object.keys(me.vault.trust.users);
  const WANT = known ? EXPECT : MOVED;
  const next = await w.ask(me.email, {}, undefined, known ? memory(me.local.data) : null);
  const [shown] = await me.approval.list();
  assert.deepEqual([shown.device, shown.carry], ['New Mac', 'all']);
  const before = snapshot(w, me.user.id);
  assert.deepEqual(await me.approval.approve(shown.requestId), { approved: true, skipped: 0 });
  assert.equal(snapshot(w, me.user.id), before, '마치기 전에는 예전 것이 그대로예요');
  assert.deepEqual(await next.recovery.status(), { state: 'approved', carried: true });
  await next.start(await next.recovery.finish());
  assert.deepEqual(await openAll(w, next, data), WANT);
  assert.deepEqual(Object.keys(next.vault.trust.users).filter((id) => Number(id) !== me.user.id), trustBefore.filter((id) => Number(id) !== me.user.id), '함께 이야기하던 사람을 기억한 것도 이어져요');
  assert.ok(next.vault.trust.holders[`r:${data.shared}`][mate.user.id] >= 1, '누가 글을 읽을 수 있는지도 이어져요');
  // 새 글은 새 번호의 열쇠로 써요.
  await next.req('POST', `/api/rooms/${data.solo}/messages`, { body: '재설정 뒤의 글' });
  assert.ok(next.vault.rooms.get(data.solo).version > 1);
  // 쓰던 기기도 새 비밀번호로 다시 로그인하면 모두 열려요.
  const again = await w.device().start(await account.login(w.device().api, { email: me.email, password: NEXT }, N));
  assert.deepEqual(await openAll(w, again, data), { ...WANT, solo: ['혼자 쓴 글', '재설정 뒤의 글'] });
  // 동료가 돌아오면 바뀐 것을 묻지 않고 받아들이고, 서로 글이 열려요.
  const back = await w.device().start(await account.login(w.device().api, { email: mate.email, password: OLD }, N));
  await next.vault.sync();
  await back.vault.sync();
  await next.req('POST', `/api/rooms/${data.shared}/messages`, { body: '다시 만난 글' });
  await back.vault.sync();
  assert.deepEqual((await back.req('GET', `/api/rooms/${data.shared}`)).messages.filter((x) => x.kind === 'chat').map((x) => x.body), ['같이 쓴 글', '다시 만난 글']);
  const asked = new Set(me.asks.map((a) => a.id));
  assert.deepEqual([...back.asks, ...next.asks].filter((a) => !asked.has(a.id)).map((a) => [a.type, a.reason, a.kind, a.targetId, a.userId]), [], '쓰던 기기에서 이미 묻던 것 말고는 새로 묻지 않아요');
});

for (const known of [false, true]) test(`승인받아 다시 정한 뒤에도 전부터 함께 있던 구성원이 다시 달라고 하면 묻지 않고 건넨다(${known ? '전에 쓰던 기기' : '처음 쓰는 기기'})`, async (t) => {
  const { w, me, mate, data } = await ready(t);
  const next = await w.ask(me.email, {}, undefined, known ? memory(me.local.data) : null);
  await approveFirst(me);
  await next.start(await next.recovery.finish());
  await next.vault.sync();
  const version = next.vault.rooms.get(data.shared).version;
  assert.ok(version > 1);
  // 그 구성원에게 남은 줄은 재설정하기 전의 내가 건넨 것뿐이에요(새 번호의 줄은 받지 못함)
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ? AND version > 1').run(data.shared, mate.user.id);
  w.db.prepare("INSERT OR REPLACE INTO key_requests (kind, target_id, user_id, review, created_at) VALUES ('room', ?, ?, 0, ?)").run(data.shared, mate.user.id, new Date().toISOString());
  await next.vault.sync();
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ? AND version = ?').get(data.shared, mate.user.id, version).n, 1);
  assert.deepEqual(next.asks.filter((a) => a.kind === 'room'), []);
});

test('승인한 뒤 마치기 전에 메모를 고치면 아무것도 바꾸지 않고, 승인한 기기가 다시 맡긴 뒤에 마친다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  await me.api('PATCH', `/api/me/memos/${data.memo}`, { baseRev: 1, sealed: sealMemo(me.vault.me, data.memo, 2, '고친 메모') });
  const before = snapshot(w, me.user.id);
  const requestId = me.approval.approved.request.requestId;
  let stale = 0;
  next.hooks.before = async (method, path) => {
    if (path !== '/api/password/recovery/finish') return;
    if (stale === 1) { assert.equal(snapshot(w, me.user.id), before); assert.equal(await me.approval.onServerMessage({ type: 'key.replacement', state: 'carry_stale', requestId }), true); }
    stale += 1;
  };
  // 첫 마치기는 어긋나 거절되고(아무것도 안 바뀜), 다음 시도 앞에서 승인한 기기가 다시 맡겨요. 그 시도도 옛 묶음이라 한 번 더 돌아요.
  await next.start(await next.recovery.finish());
  assert.ok(stale >= 2);
  assert.deepEqual(await openAll(w, next, data), { ...MOVED, memo: ['고친 메모'] });
});

test('옛 앱이 승인하면 옮기지 못한다는 것을 마치기 전에 알 수 있다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  const { requests: [request] } = await me.api('GET', '/api/me/key-replacement-requests');
  await account.keyReplacementProof(me.api, { ...request, signKey: me.vault.me.signKey });
  assert.deepEqual(await next.recovery.status(), { state: 'approved', carried: false });
  await next.start(await next.recovery.finish());
  const [memo] = (await next.api('GET', '/api/me/memos')).memos.map((r) => openMemo(next.vault.me, r));
  assert.equal(memo.locked, true);
  assert.equal(next.vault.roomState(data.shared), 'waiting');
});

test('새 기기의 앱이 옛것이면 메모·봇 기억은 옮기고 지난 글은 예전처럼 동료를 기다린다', async (t) => {
  const { w, me, data } = await ready(t);
  // 옛 앱: 요청에 carry 를 싣지 않고, 받은 carry 를 모르며, 마칠 때도 보내지 않아요.
  const next = await w.ask(me.email, {}, (c) => async (method, path, body) => {
    const { carry: _c, ...rest } = body || {};
    const out = await c.api(method, path, rest);
    delete out.carry;
    return out;
  });
  assert.equal((await me.approval.list())[0].carry, 'some');
  await approveFirst(me);
  await next.start(await next.recovery.finish());
  const got = await next.api('GET', '/api/me/memos');
  assert.equal(openMemo(next.vault.me, got.memos[0]).text, '메모 하나');
  assert.deepEqual((await loadSealed(next.api, next.vault.me, 'style:mine')).value, EXPECT.style);
  const bot = w.db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(data.bot);
  assert.deepEqual(openOwned(bot.sealed, next.vault.me, { key: `svcbot:${data.bot}`, rev: 3 }), { ...EXPECT.bot, signed: false });
  assert.equal(next.vault.roomState(data.shared), 'waiting');
});

test('화면에 보인 요청이 다른 요청으로 바뀌면 승인하지 않고, 값이 하나라도 달라도 승인하지 않는다', async (t) => {
  const { w, me } = await ready(t);
  await w.ask(me.email);
  const [first] = await me.approval.list();
  w.later(61e3);
  const other = await w.ask(me.email, { device: 'Other Mac' });
  await assert.rejects(me.approval.approve(first.requestId), { code: 'recovery_device_expired' });
  assert.equal((await other.recovery.status()).state, 'waiting');
  // 보지 않은 요청의 번호를 바로 넘겨도 승인하지 않아요.
  const { requests: [now] } = await me.api('GET', '/api/me/key-replacement-requests');
  await assert.rejects(me.approval.approve(now.requestId), { code: 'recovery_device_expired' });
  // 같은 번호인데 서버가 새 열쇠를 바꿔 말해도 승인하지 않아요.
  await me.approval.list();
  const fake = await e2ee.passwordBundle('attacker', { N: e2ee.KDF_MIN_N });
  me.hooks.after = (method, path, json) => (path === '/api/me/key-replacement-requests' ? { ...json, requests: json.requests.map((r) => ({ ...r, publicKey: fake.upload.publicKey })) } : json);
  await assert.rejects(me.approval.approve(now.requestId), { code: 'recovery_device_expired' });
  me.hooks.after = null;
  // 확인 창이 떠 있는 사이 바뀐 것도 마찬가지예요.
  await me.approval.list();
  await assert.rejects(me.approval.approve(now.requestId, { check: () => {}, confirm: async () => { me.vault.lock(); return true; } }), { code: 'recovery_device_expired' });
  assert.equal((await other.recovery.status()).state, 'waiting');
});

test('두 번 승인해도 한 번만 이뤄지고, 만드는 도중 끊기면 승인되지 않으며 다시 누르면 이어진다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  const [{ requestId }] = await me.approval.list();
  const before = snapshot(w, me.user.id);
  me.hooks.before = (method, path) => { if (path === '/api/me/key-replacement-carry/commit') throw Object.assign(new Error('offline'), { code: 'offline', status: 0 }); };
  await assert.rejects(me.approval.approve(requestId), { code: 'offline' });
  assert.equal((await next.recovery.status()).state, 'waiting');
  assert.equal(snapshot(w, me.user.id), before);
  me.hooks.before = null;
  const [a, b] = await Promise.allSettled([me.approval.approve(requestId), me.approval.approve(requestId)]);
  assert.deepEqual([a.status, b.status, b.reason?.code], ['fulfilled', 'rejected', 'recovery_device_busy']);
  await assert.rejects(me.approval.approve(requestId), { code: 'recovery_device_expired' });
  await next.start(await next.recovery.finish());
  assert.deepEqual(await openAll(w, next, data), MOVED);
});

test('마치는 답을 받지 못해도 이미 바뀌었으면 그대로 로그인하고, 바뀌지 않았으면 예전 것이 그대로다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  const lost = Object.assign(new Error('offline'), { code: 'offline', status: 0 });
  // 보내기 전에 끊김: 바뀐 것이 없어요.
  const before = snapshot(w, me.user.id);
  next.hooks.before = (method, path) => { if (path === '/api/password/recovery/finish') throw lost; };
  await assert.rejects(next.recovery.finish(), { code: 'offline' });
  assert.equal(snapshot(w, me.user.id), before);
  // 서버는 바꿨는데 답이 끊김
  next.hooks.before = null;
  next.hooks.after = (method, path) => { if (path === '/api/password/recovery/finish') throw lost; };
  await next.start(await next.recovery.finish());
  assert.deepEqual(await openAll(w, next, data), MOVED);
});

// 쉬던 연결에서 답이 끊기면 브라우저가 같은 요청을 스스로 한 번 더 보내요. 첫 요청으로 이미 끝나, 두 번째는 거절로 와요.
function sendTwice(c, at) {
  let body, n = 0;
  c.hooks.before = (method, path, b) => { if (path === at) body = b; };
  c.hooks.after = async (method, path) => { if (path === at && (n += 1) === 1) return c.api(method, path, body); };
  return () => n;
}

test('마치는 요청이 두 번 가서 두 번째가 거절돼도, 이미 바뀐 것을 알아보고 그대로 로그인한다', async (t) => {
  const { w, me, data } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  const sent = sendTwice(next, '/api/password/recovery/finish');
  await next.start(await next.recovery.finish());
  assert.equal(sent(), 1);
  assert.deepEqual(await openAll(w, next, data), MOVED);
  // 기기 없이 다시 정하는 길도 같아요.
  const alone = w.device();
  w.later(120e3);
  await alone.api('POST', '/api/password/recovery/start', { email: me.email });
  sendTwice(alone, '/api/password/recovery/finish');
  const out = await account.finishPasswordRecovery(alone.api, { email: me.email, code: w.code(me.email), newPassword: 'third-password-789' }, N);
  assert.equal(out.user.id, me.user.id);
  assert.ok(out.token);
  // 정말 틀린 번호는 그대로 알리고, 로그인 실패로 세지 않아요.
  const before = snapshot(w, me.user.id);
  await assert.rejects(account.finishPasswordRecovery(w.device().api, { email: me.email, code: '00000000', newPassword: 'other-password-789' }, N), { code: 'bad_recovery_code' });
  assert.equal(snapshot(w, me.user.id), before);
  assert.equal(w.db.prepare('SELECT count(*) n FROM login_failures').get().n, 0);
});

test('임시 비밀번호로 새 비밀번호를 정하는 요청이 두 번 가도 이미 바뀐 것을 알아본다', async (t) => {
  const { w, me, mate } = await ready(t);
  const temp = await account.tempPassword(N);
  await me.api('POST', `/api/admin/users/${mate.user.id}/reset-password`, temp.upload);
  const c = w.device();
  await c.api('POST', '/api/password/recovery/start', { email: mate.email });
  const code = w.code(mate.email);
  sendTwice(c, '/api/password/reset-finish');
  const out = await account.finishReset(c.api, { email: mate.email, tempPassword: temp.tempPassword, newPassword: 'third-password-789', code }, N);
  assert.equal(out.user.id, mate.user.id);
  await assert.rejects(account.finishReset(w.device().api, { email: mate.email, tempPassword: temp.tempPassword, newPassword: 'other-password-789', code }, N), (e) => e.status === 401 || e.status === 400);
});

test('시간이 지나면 마칠 수 없고 예전 것이 그대로다', async (t) => {
  const { w, me } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  const before = snapshot(w, me.user.id);
  w.later(601e3);
  await assert.rejects(next.recovery.finish(), { code: 'recovery_device_expired' });
  assert.equal(snapshot(w, me.user.id), before);
  await assert.rejects(me.api('POST', '/api/me/key-replacement-carry', { requestId: 'x'.repeat(43), doc: id22(), part: 0, text: '{}' }), { code: 'replacement_request_stale' });
});

test('옮길 것이 바뀌었거나 다른 요청의 것이면 새 기기도 서버도 받지 않는다', async (t) => {
  const { w, me } = await ready(t);
  const next = await w.ask(me.email);
  await approveFirst(me);
  const before = snapshot(w, me.user.id);
  // 서버가 조각을 바꿔 줌
  next.hooks.after = (method, path, json) => (path === '/api/password/recovery/device-carry' ? { text: json.text.replace('"h"', '"H"') } : json);
  await assert.rejects(next.recovery.finish(), { code: 'recovery_carry_bad' });
  // 서버가 다른 사람의 서명을 붙여 줌
  const fake = e2ee.generateSignKeyPair();
  next.hooks.after = (method, path, json) => (path === '/api/password/recovery/device-status' && json.carry ? { ...json, carry: { ...json.carry, signPublicKey: fake.signPublicKey } } : json);
  await assert.rejects(next.recovery.finish(), { code: 'recovery_carry_bad' });
  assert.equal(snapshot(w, me.user.id), before);
  next.hooks.after = null;
  // 앞 요청의 묶음을 다음 요청에 되풀이해 보내도 서명이 맞지 않아요.
  const sent = [];
  me.hooks.before = (method, path, body) => { if (method === 'POST' && path.startsWith('/api/me/key-replacement-carry')) sent.push([path, body]); };
  w.later(61e3);
  const second = await w.ask(me.email);
  await approveFirst(me);
  me.hooks.before = null;
  w.later(61e3);
  await w.ask(me.email);
  const [third] = await me.approval.list();
  const replay = async () => { for (const [path, body] of sent) await me.api('POST', path, { ...body, requestId: third.requestId }); };
  await assert.rejects(replay(), { code: 'bad_carry' });
  await assert.rejects(second.recovery.finish(), { code: 'recovery_device_expired' });
});

test('확인하지 못한 채널 열쇠는 옮기지 않고, 몇 곳인지 먼저 알린 뒤 알고도 승인한 때만 이어 간다(서버가 섞은 줄)', async (t) => {
  const { w, me, data } = await ready(t);
  // 서버가 내 공개 열쇠로 잠근 가짜 열쇠 줄을 끼워 넣어요(다음 번호).
  const forged = e2ee.newKey();
  const wrapped = e2ee.sealKey(forged, me.vault.me.publicKey, e2ee.keyContext.room(data.shared, 9));
  w.db.prepare('INSERT INTO room_keys (room_id, version, user_id, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, 9, ?, ?, ?, ?, 0, ?, ?)')
    .run(data.shared, me.user.id, wrapped, me.user.id, 'A'.repeat(86), '', new Date().toISOString());
  const next = await w.ask(me.email);
  const [{ requestId }] = await me.approval.list();
  let told = null;
  await assert.rejects(me.approval.approve(requestId), (e) => { told = e; return e.code === 'recovery_carry_partial'; });
  assert.deepEqual([told.lost, told.key, told.params], [{ rooms: 1, alone: 0 }, 'core.account.carryPartial', { n: 1, alone: 0 }]);
  assert.equal((await next.recovery.status()).state, 'waiting', '알리기만 하고 승인하지 않았어요');
  assert.equal((await me.approval.approve(requestId, { partial: true })).skipped, 1);
  await next.start(await next.recovery.finish());
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND version = 9').get(data.shared).n, 0);
  assert.equal(next.vault.roomKeys.get(data.shared)?.has(9) ?? false, false);
});
