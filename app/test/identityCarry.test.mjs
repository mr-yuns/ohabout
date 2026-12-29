// 로그인한 채 비밀번호를 새로 정하는 [본인 확인하기]: 이 기기가 예전 열쇠를 가지고 있으니 내 메모·봇 기억·혼자 쓰는 채널을 새 열쇠로 옮겨요.
//   · 이메일 인증번호와 지금 로그인이 둘 다 있어야 해요. 본인인지 모르는 사람(keyRestore.js 'ask')도 이 길만은 스스로 승인할 수 있어요.
//   · 내 다른 기기나 다른 구성원에게는 아무것도 보이지 않아요(소유자 결정 D-20).
// 실제 방 서버(메모리 DB)에 앱의 계층을 붙여요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { sealMemo } from '../core/memos.mjs';
import { N, OLD, NEXT, EXPECT, world, fill, openAll, memory, snapshot } from './support/accountWorld.mjs';

const LAST = 'last-password-789';
const code = async (w, email) => { w.later(61e3); await w.device().api('POST', '/api/password/recovery/start', { email }); return w.code(email); };
const round = async (list, n = 3) => { for (let i = 0; i < n; i += 1) for (const c of list) await c.vault.sync(); };
const chat = async (c, room) => (await c.req('GET', `/api/rooms/${room}`)).messages.filter((m) => m.kind === 'chat').map((m) => (m.locked ? '(잠김)' : m.body));

// 관리자의 임시 비밀번호만으로 들어와 본인인지 모르는 A(how 'ask'), 그 앞에 A 와 B 가 쓰던 채널 past(A 에게는 닫혀 있음)
async function doubt(t) {
  const w = await world(t);
  const boss = await w.signup('boss'), a = await w.signup('owner'), b = await w.signup('mate');
  await round([boss, a, b]);
  const past = (await a.req('POST', '/api/rooms', { title: '전에 쓰던 채널', invite: [{ userId: b.user.id }] })).room.id;
  await a.vault.afterApi('POST', '/api/rooms', { invite: [{ userId: b.user.id }] }, { room: { id: past } });
  await a.req('POST', `/api/rooms/${past}/messages`, { body: '전에 쓴 글' });
  await round([a, b]);
  w.db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(boss.user.id);
  const temp = await account.tempPassword(N);
  await boss.api('POST', `/api/admin/users/${a.user.id}/reset-password`, temp.upload);
  a.off();
  const here = w.device(memory());
  here.email = a.email;
  const r = await account.finishReset(here.api, { email: a.email, tempPassword: temp.tempPassword, newPassword: NEXT, code: await code(w, a.email) }, N);
  w.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
  w.srv.keyRestore.backfill();
  await here.start(r);
  assert.equal((await b.api('GET', `/api/keys/people?ids=${a.user.id}`)).people[0]?.restore?.how, 'ask');
  await round([b, here]);
  assert.equal(here.vault.roomState(past), 'waiting');
  return { w, a, b, here, past };
}
// 로그인한 채 마치고, 같은 기기에서 새 로그인으로 이어 가요(여는 쪽이 옛 로그인을 닫아요)
const renew = async (w, here, options = {}) => {
  const out = await here.approval.renew(w.device().api, { email: here.email, code: await code(w, here.email), newPassword: LAST }, { ...N, ...options });
  here.off();
  const next = w.device(here.local);
  next.email = here.email;
  return next.start(out);
};

test('본인인지 모르던 사람이 로그인한 채 새 비밀번호를 정하면 메모·봇 기억·내 방식·혼자 쓰는 채널이 그대로이고, 닫혀 있던 채널은 구성원의 앱이 다시 열어요', async (t) => {
  const { w, a, b, here, past } = await doubt(t);
  // B 는 아직 A 의 새 열쇠를 받지 않아 A 가 만든 채널을 열지 못하지만, A 의 자료는 A 가 열 수 있어야 해요
  const data = await fill(w, here, b);
  await here.vault.sync();
  assert.deepEqual(await openAll(w, here, data), EXPECT);
  b.off(); // 구성원이 아무도 켜지 않아도 내 것은 바로 열려요
  const old = here.token;
  const real = await renew(w, here);
  assert.deepEqual(await openAll(w, real, data), EXPECT);
  const gone = w.device();
  gone.token = old;
  await assert.rejects(gone.api('GET', '/api/me'), { status: 401 }, '옛 로그인은 끝나요');
  // 구성원이 켜지면 묻지 않고 전에 있던 채널이 열리고, B 도 그사이 A 가 만든 채널을 읽어요
  const back = w.device(b.local);
  await back.start(await account.login(back.api, { email: b.email, password: OLD }, N));
  assert.equal(w.db.prepare('SELECT how FROM key_restores WHERE user_id = ?').get(a.user.id).how, 'mail');
  await round([back, real]);
  assert.deepEqual([await chat(real, past), await chat(back, data.shared), await chat(back, data.dm)], [['전에 쓴 글'], ['같이 쓴 글'], ['둘이 쓴 글']]);
  assert.deepEqual([back.asks, real.asks], [[], []]);
  await back.req('POST', `/api/rooms/${past}/messages`, { body: '새 글' });
  assert.deepEqual(await chat(real, past), ['전에 쓴 글', '새 글']);
});

test('내 다른 기기에는 승인 요청으로 보이지 않고, 번호가 틀리거나 로그인하지 않았으면 아무것도 바뀌지 않아요', async (t) => {
  const { w, b, here } = await doubt(t);
  await fill(w, here, b);
  await here.vault.sync();
  const other = w.device(memory());
  await other.start(await account.login(other.api, { email: here.email, password: NEXT }, N));
  const before = snapshot(w, here.user.id), right = await code(w, here.email), wrong = right === '00000000' ? '11111111' : '00000000';
  const side = w.device().api, input = { email: here.email, newPassword: LAST };
  await assert.rejects(here.approval.renew(side, { ...input, code: wrong }, N), { code: 'bad_recovery_code' });
  const stranger = w.device();
  await assert.rejects(stranger.api('POST', '/api/me/key-replacement-self', { code: right }), { status: 401 });
  assert.equal(snapshot(w, here.user.id), before);
  // 마치기 바로 앞에 다른 기기가 목록을 읽어도 비어 있어요. 남의 이메일을 적어 보내도 지금 로그인한 계정의 것으로만 봐요
  const seen = [];
  here.hooks.after = async (method, path) => { if (path === '/api/me/key-replacement-proof') seen.push(await other.api('GET', '/api/me/key-replacement-requests')); };
  const sent = [];
  here.hooks.before = (method, path, body) => { if (path === '/api/me/key-replacement-self') sent.push(Object.keys(body).sort()); };
  await here.approval.renew(side, { ...input, code: right }, N);
  assert.deepEqual(seen, [{ carry: 1, requests: [], approved: [] }]);
  assert.deepEqual(sent, [['carry', 'code', 'publicKey', 'signPublicKey']]);
});

test('마치기 전에 메모를 고치면 이 기기가 다시 옮겨 새 메모까지 남고, 옮길 준비가 안 되면 바꾸지 않고 멈춰요', async (t) => {
  const { w, b, here } = await doubt(t);
  const data = await fill(w, here, b);
  await here.vault.sync();
  // 채널을 다 불러오지 못하면(서버가 답하지 않음) 그대로 두고 까닭을 말해요
  const before = snapshot(w, here.user.id), sync = here.vault.sync;
  here.vault.sync = async () => { throw new Error('network'); };
  await assert.rejects(here.approval.renew(w.device().api, { email: here.email, code: await code(w, here.email), newPassword: LAST }, N), { code: 'recovery_carry_unready' });
  here.vault.sync = sync;
  assert.equal(snapshot(w, here.user.id), before);
  // 옮긴 것을 서버가 돌려주지 않아도(옛 서버이거나 그사이 비움) 메모를 잃은 채 마치지 않아요
  const side = w.device();
  side.hooks.after = (method, path, json) => (path === '/api/password/recovery/device-status' ? { ...json, carry: undefined } : json);
  await assert.rejects(here.approval.renew(side.api, { email: here.email, code: await code(w, here.email), newPassword: LAST }, N), { code: 'recovery_carry_bad' });
  assert.equal(snapshot(w, here.user.id), before);
  // 승인과 마침 사이에 메모를 고침(내 다른 기기에서 고친 것과 같음)
  let edited = 0;
  here.hooks.after = async (method, path) => {
    if (path === '/api/me/key-replacement-proof' && !edited++) await here.api('PATCH', `/api/me/memos/${data.memo}`, { baseRev: 1, sealed: sealMemo(here.vault.me, data.memo, 2, '고친 메모') });
  };
  const real = await renew(w, here, { carryWaitMs: 1 });
  assert.equal(edited, 1);
  assert.deepEqual(await openAll(w, real, data), { ...EXPECT, memo: ['고친 메모'] });
});
