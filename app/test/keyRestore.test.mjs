// 비밀번호를 다시 정한 사람에게 채널과 다이렉트 메시지를 다시 여는 규칙(소유자 결정 D-17·D-20, FA-01).
//   · 다시 정하는 길은 모두 이메일 인증번호를 거쳐요. 전에 있던 곳은 구성원의 앱이 켜져 있으면 묻지도 알리지도 않고 다시 열려요.
//   · 이 규칙이 생기기 전에 임시 비밀번호만으로 들어와 본인인지 모르는 사람(ask)에게는 어떤 앱도 열쇠를 주지 않고, 아무에게도 묻거나 알리지 않아요.
//     본인이 이메일로 다시 정하면 열려요. 서버가 끼워 넣은 처음 보는 사람은 지금처럼 물어요.
// 실제 방 서버(메모리 DB)에 앱의 계층을 붙여요. 주인 A, 구성원 B(mate)·C(third).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import * as e2ee from '../core/e2ee.mjs';
import { KeyVault } from '../core/keys.mjs';
import { KeyVault as OldVault } from '../../server/test/support/keys-old-app.mjs';
import { N, OLD, NEXT, world } from './support/accountWorld.mjs';

const DAY = 864e5;
const login = async (w, email, password = OLD, make = null) => {
  const c = w.device();
  if (make) { c.vault = make(c); c.asks = []; c.vault.on('ask', (a) => c.asks.push(a)); }
  return c.start(await account.login(c.api, { email, password }, N));
};
const round = async (list, n = 3) => { for (let i = 0; i < n; i += 1) for (const c of list) await c.vault.sync(); };
const chat = async (c, room) => (await c.req('GET', `/api/rooms/${room}`)).messages.filter((m) => m.kind === 'chat').map((m) => (m.locked ? '(잠김)' : m.body));
const write = (c, room, body) => c.req('POST', `/api/rooms/${room}/messages`, { body });
const make = async (c, title, others) => {
  const invite = others.map((x) => ({ userId: x.user.id }));
  const id = (await c.req('POST', '/api/rooms', { title, invite })).room.id;
  await c.vault.afterApi('POST', '/api/rooms', { invite }, { room: { id } });
  return id;
};
const invite = async (c, room, who) => { const path = `/api/rooms/${room}/members`; await c.req('POST', path, await c.vault.beforeApi('POST', path, { userId: who.user.id })); };
const dmOf = async (c, who) => {
  const id = (await c.req('POST', '/api/dm', { userId: who.user.id })).room.id;
  await c.vault.afterApi('POST', '/api/dm', { userId: who.user.id }, { room: { id } });
  return id;
};
const asksOf = (c, who) => c.vault.pendingAsks().filter((a) => a.userId === who.user.id);
const states = (c, ...rooms) => rooms.map((r) => c.vault.roomState(r));

// A·B·C 의 채널 both, A 와 C 만의 채널 onlyC, A 와 B 의 다이렉트 메시지 dm. 모두 글이 하나씩 있어요.
async function three(t, options) {
  const w = await world(t, options);
  const a = await w.signup('owner'), b = await w.signup('mate'), c = await w.signup('third');
  await round([a, b, c]);
  const both = await make(a, '셋이 채널', [b, c]), onlyC = await make(a, '둘이 채널', [c]), dm = await dmOf(a, b);
  for (const [room, body] of [[both, '셋의 글'], [onlyC, '둘의 글'], [dm, '비밀 이야기']]) await write(a, room, body);
  await round([a, b, c]);
  assert.deepEqual([await chat(b, both), await chat(c, both), await chat(c, onlyC), await chat(b, dm)], [['셋의 글'], ['셋의 글'], ['둘의 글'], ['비밀 이야기']]);
  return { w, a, b, c, both, onlyC, dm };
}
const mailCode = async (w, email) => {
  w.later(61e3); // 번호는 1분에 한 번만 보내요
  await w.device().api('POST', '/api/password/recovery/start', { email });
  return w.code(email);
};
const byMail = async (w, a, password = NEXT) => {
  a.off();
  const code = await mailCode(w, a.email), next = w.device();
  next.email = a.email;
  return next.start(await account.finishPasswordRecovery(next.api, { email: a.email, code, newPassword: password }, N));
};
// 관리자가 임시 비밀번호를 만들어 줘요. 돌려주는 값은 임시 비밀번호예요.
const byAdmin = async (w, admin, a) => {
  w.db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(admin.user.id);
  const temp = await account.tempPassword(N);
  await admin.api('POST', `/api/admin/users/${a.user.id}/reset-password`, temp.upload);
  a.off();
  return temp.tempPassword;
};
const byTemp = async (w, a, tempPassword, code, password = NEXT) => {
  const next = w.device();
  next.email = a.email;
  return next.start(await account.finishReset(next.api, { email: a.email, tempPassword, newPassword: password, code }, N));
};
// 이 규칙이 생기기 전에 임시 비밀번호만으로 들어와 로그인해 있는 사람: 서버가 처음 켜질 때 감사 기록으로 정하는 것(backfill)과 같게 만들어요.
const stranger = async (w, admin, a) => {
  const fake = w.device();
  fake.email = a.email;
  const tempPassword = await byAdmin(w, admin, a);
  const r = await account.finishReset(fake.api, { email: a.email, tempPassword, newPassword: NEXT, code: await mailCode(w, a.email) }, N);
  w.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
  w.srv.keyRestore.backfill();
  return fake.start(r);
};
// 옛 앱(표시를 모름)과 옛 서버(표시를 주지 않음)
const oldApp = (x) => new OldVault({ api: x.api, delayMs: 1e6, jitterMs: 0 });
const strip = (m, p, out) => JSON.parse(JSON.stringify(out, (k, v) => (['restore', 'restoreHere', 'restoreSkip'].includes(k) ? undefined : v)));

test('이메일로 다시 정하면 전에 있던 채널과 다이렉트 메시지가 묻지 않고 다시 열리고, 그 뒤에 만든 채널도 된다', async (t) => {
  const { w, a, b, c, both, onlyC, dm } = await three(t);
  const next = await byMail(w, a);
  assert.equal(next.vault.roomState(both), 'waiting');
  assert.equal((await next.vault.waitingFor(both)).restore.how, 'mail');
  await round([b, c, next]);
  assert.deepEqual([await chat(next, both), await chat(next, onlyC), await chat(next, dm)], [['셋의 글'], ['둘의 글'], ['비밀 이야기']]);
  // 새 글은 양쪽에서 모두 보여요.
  await write(next, both, '돌아왔어요');
  await write(c, both, '반가워요');
  await round([b, c, next]);
  for (const x of [next, b, c]) assert.deepEqual(await chat(x, both), ['셋의 글', '돌아왔어요', '반가워요']);
  assert.deepEqual([b.asks, c.asks], [[], []]);
  // 그 뒤에 만든 채널: 내가 만든 것도, 다른 구성원이 만들어 넣어 준 것도
  const mine = await make(next, '새 채널', [b, c]), theirs = await make(c, 'C 의 채널', [next, b]);
  await write(next, mine, '새 채널 글');
  await write(c, theirs, 'C 의 글');
  await round([b, c, next]);
  for (const x of [next, b, c]) assert.deepEqual([await chat(x, mine), await chat(x, theirs)], [['새 채널 글'], ['C 의 글']]);
  assert.deepEqual([b.asks, c.asks], [[], []]);
});

test('전에 그 사람을 본 적 없는 구성원만 켜져 있어도 다시 열리고, 예전에 누른 거절도 막지 못한다', async (t) => {
  const { w, a, b, c, both } = await three(t);
  // D: A 와 서로 열쇠를 주고받은 적도, 기억한 적도 없어요.
  const d = await w.signup('fourth');
  await round([b]);
  await invite(b, both, d);
  const next = await byMail(w, a);
  b.off(); c.off();
  delete d.vault.trust.users[a.user.id];
  if (d.vault.pins) delete d.vault.pins.fp[a.user.id];
  await round([d, next, d]);
  assert.deepEqual(await chat(next, both), ['셋의 글']);
  assert.deepEqual(d.asks, []);
});

test('예전 앱에서 거절해 둔 구성원도 이메일로 확인된 재설정이면 다시 건넨다', async (t) => {
  const { w, a, b, c, both, dm } = await three(t);
  const next = await byMail(w, a);
  c.off();
  // 예전 앱은 바뀐 열쇠마다 물었고, 거절하면 그 열쇠의 이름을 적어 뒀어요.
  const name = e2ee.sha256Hex(`${next.vault.me.publicKey}|${next.vault.me.signPublicKey}`).slice(0, 16);
  for (const room of [both, dm]) b.vault.trust.denied[`grant:room:${room}:${a.user.id}:${name}`] = 1;
  assert.equal(b.vault.deniedAsks().length, 2);
  await round([b, next]);
  assert.deepEqual([await chat(next, both), await chat(next, dm)], [['셋의 글'], ['비밀 이야기']]);
  assert.deepEqual([b.vault.deniedAsks(), b.asks], [[], []]);
});

test('서버가 끼워 넣은 처음 보는 사람은 지금처럼 묻고, 나간 것을 본 채널에 끼워진 사람은 묻지도 열지도 않는다', async (t) => {
  const { w, a, b, c, both, onlyC } = await three(t);
  const d = await w.signup('fourth');
  const put = (room, id) => w.db.prepare("INSERT INTO members (room_id, user_id, role, ai, last_read_id, joined_at) VALUES (?, ?, '', 'none', 0, ?)").run(room, id, new Date().toISOString());
  put(both, d.user.id);
  const next = await byMail(w, d);
  await round([b, c, next]);
  assert.equal(next.vault.roomState(both), 'waiting');
  assert.ok(asksOf(b, d).some((x) => x.targetId === both && x.reason === 'new'));
  // C 는 onlyC 를 가지고 있다가 나갔고, 서버가 다시 끼웠어요.
  await c.req('POST', `/api/rooms/${onlyC}/leave`);
  await a.vault.sync();
  put(onlyC, c.user.id);
  const back = await byMail(w, c);
  // 서버가 계속 있던 곳이라고 꾸며도, 나간 것을 본 앱은 열지 않아요.
  a.hooks.after = (m, p, out) => { for (const r of out?.requests || []) if (r.userId === c.user.id && r.targetId === onlyC && r.kind === 'room') r.restoreHere = true; return out; };
  await round([a, back]);
  assert.deepEqual(states(back, onlyC, both), ['waiting', 'ready'], '계속 있던 채널만 열려요');
  assert.equal(asksOf(a, c).some((x) => x.targetId === onlyC && x.kind === 'room'), false);
  // 사실대로면 초대 없이 끼워진 사람이라 지금처럼 물어요. 열쇠가 바뀌기 전의 물음은 남지 않아요.
  delete a.hooks.after;
  await round([a, back]);
  const left = asksOf(a, c).map((x) => `${x.kind}:${x.targetId}`);
  assert.ok(left.includes(`room:${onlyC}`));
  assert.equal(new Set(left).size, left.length);
});

// 쓰던 기기에서 새 기기 요청을 거절해요.
const refuse = async (w, a) => {
  w.later(61e3);
  await w.ask(a.email);
  await a.approval.reject((await a.approval.list())[0].requestId);
};

test('쓰던 기기에서 거절하면 하루 동안 이메일로는 다시 정할 수 없고, 하루가 지나면 묻지 않고 열린다', async (t) => {
  const { w, a, b, c, both, dm } = await three(t);
  await refuse(w, a);
  await assert.rejects(byMail(w, a), { code: 'recovery_rejected' });
  w.later(DAY);
  const next = await byMail(w, a);
  await round([b, c, next]);
  assert.deepEqual([await chat(next, both), await chat(next, dm)], [['셋의 글'], ['비밀 이야기']]);
  assert.deepEqual([b.asks, c.asks], [[], []]);
});

test('막힌 하루에도 거절한 뒤에 관리자가 만든 임시 비밀번호로는 바로 들어와 묻지 않고 열리고, 이메일만으로는 그대로 막혀 있다', async (t) => {
  const { w, a, b, c, both, dm } = await three(t);
  await refuse(w, a);
  const tempPassword = await byAdmin(w, c, a);
  await assert.rejects(byMail(w, a), { code: 'recovery_rejected' });
  w.later(61e3);
  const next = await byTemp(w, a, tempPassword, await mailCode(w, a.email));
  await round([b, c, next]);
  assert.deepEqual([await chat(next, both), await chat(next, dm)], [['셋의 글'], ['비밀 이야기']]);
  assert.deepEqual([b.asks, c.asks], [[], []]);
});

test('거절한 바로 뒤라도 쓰던 기기에서 승인하면 바로 다시 정하고, 전에 있던 곳이 열린다', async (t) => {
  const { w, a, b, both } = await three(t);
  await refuse(w, a);
  w.later(61e3);
  const other = await w.ask(a.email);
  await a.approval.approve((await a.approval.list())[0].requestId);
  await other.start(await other.recovery.finish());
  await round([b, other]);
  assert.deepEqual(await chat(other, both), ['셋의 글']);
  assert.equal((await other.vault.waitingFor(both)).restore.how, 'mail');
  assert.deepEqual(b.asks, []);
});

test('7일 안에 또 거절하려면 지금 비밀번호가 있어야 하고, 틀리면 요청도 보고 있던 승인도 그대로다', async (t) => {
  const { w, a } = await three(t);
  await refuse(w, a);
  w.later(DAY + 61e3);
  await w.ask(a.email);
  const { requestId } = (await a.approval.list())[0];
  await assert.rejects(a.approval.reject(requestId), { code: 'password_required' });
  await assert.rejects(a.approval.reject(requestId, { email: a.email, password: 'wrong-password-1' }), { code: 'bad_password' });
  assert.equal((await a.approval.list()).length, 1);
  await a.approval.reject(requestId, { email: a.email, password: OLD });
  assert.deepEqual(await a.approval.list(), []);
});

test('임시 비밀번호로는 번호 없이 새 비밀번호를 정할 수 없고, 번호가 맞으면 묻지 않고 열린다', async (t) => {
  const { w, a, b, c, both } = await three(t);
  const tempPassword = await byAdmin(w, c, a), code = await mailCode(w, a.email);
  await assert.rejects(byTemp(w, a, tempPassword, undefined), { code: 'reset_code_required' });
  await assert.rejects(byTemp(w, a, tempPassword, String((Number(code) + 1) % 1e8).padStart(8, '0')), { code: 'bad_recovery_code' });
  assert.equal(w.db.prepare('SELECT must_change FROM users WHERE id = ?').get(a.user.id).must_change, 1);
  const next = await byTemp(w, a, tempPassword, code);
  await round([b, next]);
  assert.deepEqual(await chat(next, both), ['셋의 글']);
  assert.deepEqual(b.asks, []);
});

test('관리자가 임시 비밀번호를 두 번 만들며 두 번째를 스스로 승인해도 본인의 번호가 없으면 들어오지 못한다', async (t) => {
  const { w, a, c, b, both, dm } = await three(t);
  const fake = await stranger(w, c, a);
  const mine = Buffer.from(fake.vault.me.signKey), { serverId } = await fake.api('GET', '/api/health');
  // 화면 그대로여도, 앞서 들어온 기기의 서명을 붙여도 번호가 없으면 안 돼요.
  const tempPassword = await byAdmin(w, c, fake);
  const two = w.device();
  // 고친 앱: 앞서 들어온 기기의 서명으로 새 열쇠를 스스로 승인해 보내요.
  two.hooks.before = (m, p, body) => {
    if (p !== '/api/password/reset-finish') return;
    const fact = { serverId, userId: a.user.id, publicKey: body.publicKey, signPublicKey: body.signPublicKey, expiresAt: new Date(Date.now() + 3600e3).toISOString() };
    body.replacementProof = { ...fact, signature: e2ee.sign(mine, e2ee.replacementProofText(fact)) };
  };
  await assert.rejects(account.finishReset(w.device().api, { email: a.email, tempPassword, newPassword: OLD }, N), { code: 'reset_code_required' });
  await assert.rejects(account.finishReset(two.api, { email: a.email, tempPassword, newPassword: OLD }, N), (e) => e.status === 403);
  await round([b]);
  assert.deepEqual([b.asks, w.db.prepare('SELECT must_change FROM users WHERE id = ?').get(a.user.id).must_change], [[], 1]);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ? AND room_id IN (?, ?)').get(a.user.id, both, dm).n, 0);
});

test('본인인지 모르는 사람에게는 처음 보는 구성원도, 직접 초대해도, 새 다이렉트 메시지와 새 채널로도 열쇠가 가지 않고 아무도 묻지 않는다', async (t) => {
  const { w, a, b, c, both, onlyC, dm } = await three(t);
  const admin = await w.signup('boss');
  await round([admin, b, c]);
  const fake = await stranger(w, admin, a);
  const none = (...rooms) => assert.deepEqual(states(fake, ...rooms), rooms.map(() => 'waiting'));
  await round([b, c, fake, b, c]);
  none(both, onlyC, dm);
  // 다시 정한 뒤의 새 글도 보이지 않아요.
  await write(b, both, '그 뒤의 새 글');
  await write(b, dm, '둘만의 새 글');
  // B 가 이 사람을 넣어 새로 만든 채널: 다른 사람에게는 열리고 이 사람만 닫혀 있어요.
  const fresh = await make(b, 'B 의 새 채널', [fake, c]);
  await write(b, fresh, 'B 의 새 채널 글');
  await round([b, c, fake]);
  none(both, dm, fresh);
  assert.deepEqual(await chat(c, fresh), ['B 의 새 채널 글']);
  // D: 이 사람을 처음 봐요. 기억하지도, 직접 만든 다이렉트 메시지의 열쇠를 주지도 않아요.
  const d = await w.signup('fourth');
  const first = await dmOf(d, fake);
  await write(d, first, 'D 의 첫 글');
  await invite(b, both, d);
  await round([b, d, fake, d]);
  none(first, both);
  assert.deepEqual([d.vault.trust.users[a.user.id], d.vault.pins?.fp[a.user.id]], [undefined, undefined], '처음 본 값으로 적지 않아요');
  // 나갔다가 전부터 알던 B, 처음 본 D 가 다시 초대해도 그래요.
  for (const by of [b, d]) {
    await fake.api('POST', `/api/rooms/${both}/leave`, {});
    await round([b, c, d]);
    await invite(by, both, fake);
    await round([by, fake, b, c, d, fake]);
    none(both);
  }
  // 표시를 모르는 옛 앱이 초대해도 서버가 그 사람 몫을 두지 않아요.
  c.off();
  const old = await login(w, c.email, OLD, oldApp);
  await fake.api('POST', `/api/rooms/${onlyC}/leave`, {});
  await round([old]);
  await invite(old, onlyC, fake);
  await round([old, fake, old]);
  none(onlyC);
  const rows = w.db.prepare('SELECT room_id FROM room_keys WHERE user_id = ?').all(a.user.id).map((r) => r.room_id);
  assert.deepEqual([both, onlyC, dm, fresh, first].filter((id) => rows.includes(id)), []);
  for (const x of [b, c, d]) assert.deepEqual(asksOf(x, a), []);
});

test('본인인지 모르는 사람이 자기 다른 계정을 초대해도 지난 글과 새 글이 모두 열리지 않는다', async (t) => {
  const { w, a, b, c, both, onlyC } = await three(t);
  const admin = await w.signup('boss');
  await round([admin, b, c]);
  const fake = await stranger(w, admin, a);
  await round([b, c, fake, admin]);
  for (const room of [both, onlyC]) await fake.api('POST', `/api/rooms/${room}/members`, { userId: admin.user.id });
  await round([admin, fake, b, c, admin]);
  assert.deepEqual(states(admin, both, onlyC), ['waiting', 'waiting']);
  await write(b, both, '그 뒤의 새 글');
  // 새 열쇠로 바꿔야 할 때도 그 계정은 들지 않아요.
  const d = await w.signup('fourth');
  await round([d, b]);
  await invite(b, both, d);
  await round([b, d]);
  await d.req('POST', `/api/rooms/${both}/leave`);
  await round([b]);
  await write(b, both, '열쇠를 바꾼 뒤의 글');
  await round([b, c, admin, fake]);
  assert.deepEqual([...states(admin, both, onlyC), ...states(fake, both)], ['waiting', 'waiting', 'waiting']);
  assert.deepEqual(await chat(c, both), ['셋의 글', '그 뒤의 새 글', '열쇠를 바꾼 뒤의 글']);
});

// 업데이트 전에 임시 비밀번호로 들어온 뒤 구성원이 다시 열어 준 사람. open: 다시 열린 방들(나머지의 열쇠 줄은 없음). 그 뒤 서버가 처음 켜지며 한 번 정해요.
// B 는 새 비밀번호를 이미 받아들였고 C 는 아직이에요(옛 앱에서 물음에 답하지 않음). before: 그 전에 할 일(돌려준 방의 줄은 지우지 않음)
const reopened = async (t, open, before = () => []) => {
  const s = await three(t), { w, a, b, c } = s, admin = await w.signup('boss'), temp = await byAdmin(w, admin, a), d = w.device();
  d.email = a.email;
  await d.start(await account.finishReset(d.api, { email: a.email, tempPassword: temp, newPassword: NEXT, code: await mailCode(w, a.email) }, N));
  await round([b, d]);
  const rooms = open(s);
  if (rooms.includes(s.onlyC)) await round([c, d]);
  const later = await before(s, d) || [];
  w.db.prepare(`DELETE FROM room_keys WHERE user_id = ? AND room_id NOT IN (SELECT value FROM json_each(?))`).run(a.user.id, JSON.stringify([...rooms, ...later]));
  if (!rooms.length) w.db.prepare('DELETE FROM space_keys WHERE user_id = ?').run(a.user.id);
  w.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
  d.off();
  w.srv.keyRestore.backfill();
  const mark = w.db.prepare('SELECT how, targets FROM key_restores WHERE user_id = ?').get(a.user.id);
  const e = await login(w, a.email, NEXT);
  await round([b, c, e]);
  return { ...s, e, admin, how: mark?.how, closed: JSON.parse(mark?.targets || '[]').filter((x) => x[0] === 'room').map((x) => x[1]) };
};
const quiet = (list, who) => { for (const x of list) assert.deepEqual([x.asks, asksOf(x, who)], [[], []]); };
const seenBy = async (x, who) => (await x.api('GET', `/api/keys/people?ids=${who.user.id}`)).people[0]?.restore;

test('잘 쓰던 사람은 업데이트 뒤에도 끊기지 않는다: 모두 열려 있으면 본인도 다른 구성원도 아무것도 보지 않고, 새 열쇠의 글과 새 채널도 그대로 된다', async (t) => {
  const { w, a, b, c, e, how, closed, both, onlyC, dm } = await reopened(t, (s) => [s.both, s.onlyC, s.dm]);
  assert.deepEqual([how, closed], ['some', []]);
  assert.deepEqual(states(e, both, onlyC, dm), ['ready', 'ready', 'ready']);
  for (const room of [both, onlyC, dm]) assert.equal((await e.vault.waitingFor(room)).restore, null);
  await write(e, both, '잘 쓰고 있어요');
  await c.api('POST', `/api/rooms/${both}/leave`, {});
  await round([b, e, b]);
  await write(b, both, '새 열쇠의 글');
  await round([b, e, b, e]);
  assert.deepEqual(await chat(e, both), ['셋의 글', '잘 쓰고 있어요', '새 열쇠의 글']);
  const next = await make(b, '새 채널', [e]);
  await write(b, next, '새 채널 글');
  await round([b, e]);
  assert.deepEqual(await chat(e, next), ['새 채널 글']);
  assert.deepEqual([await seenBy(b, a), await seenBy(c, a)], [undefined, undefined]);
  quiet([b, c], a);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM key_requests WHERE user_id = ?').get(a.user.id).n, 0);
});

test('일부만 열려 있던 사람은 열린 곳을 그대로 쓰고, 닫힌 곳은 아무에게도 묻지 않은 채 본인에게만 [본인 확인하기]가 보인다', async (t) => {
  const { w, a, b, c, e, how, closed, both, onlyC, dm } = await reopened(t, (s) => [s.both]);
  assert.deepEqual([how, closed.sort()], ['some', [onlyC, dm].sort()]);
  const rows = (room) => w.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(room, a.user.id).n;
  // 열린 곳: 새 열쇠를 만들 때도 함께 받아요.
  await write(e, both, '내 글');
  await c.api('POST', `/api/rooms/${both}/leave`, {});
  await round([b, e, b]);
  await write(b, both, '새 열쇠의 글');
  await round([b, e, b, e]);
  assert.deepEqual(await chat(e, both), ['셋의 글', '내 글', '새 열쇠의 글']);
  // 닫힌 곳: B 는 새 비밀번호를 받아들였고 D 는 처음 보는 사람이지만 묻지도 건네지도 않아요. 표시를 모르는 옛 앱도 그래요.
  const d = await w.signup('newbie');
  await round([d, c]);
  await invite(c, onlyC, d);
  await round([c, d, b, e, c, d, b, e]);
  const old = await login(w, b.email, OLD, oldApp), oldD = await login(w, d.email, OLD, oldApp);
  await round([old, oldD, e]);
  assert.deepEqual([...states(e, onlyC, dm), rows(onlyC), rows(dm)], ['waiting', 'waiting', 0, 0]);
  quiet([b, c, d, old, oldD], a);
  assert.deepEqual([(await e.vault.waitingFor(dm)).restore, (await e.vault.waitingFor(onlyC)).restore, (await e.vault.waitingFor(both)).restore], [{ how: 'ask' }, { how: 'ask' }, null]);
  assert.deepEqual([await seenBy(b, a), await seenBy(d, a)], [undefined, undefined], '다른 구성원의 앱에는 아무 표시도 가지 않음');
  // 구성원이 나가 새 열쇠를 만들어도, 나갔다가 다시 초대받아도 닫힌 곳은 본인을 확인할 때까지 닫혀 있어요.
  await d.api('POST', `/api/rooms/${onlyC}/leave`, {});
  await round([c, e, c]);
  await write(c, onlyC, '닫힌 곳의 새 글');
  await round([c, e]);
  assert.deepEqual([...states(e, onlyC), rows(onlyC)], ['waiting', 0]);
  await e.api('POST', `/api/rooms/${dm}/leave`, {}).catch(() => {});
  await e.api('POST', `/api/rooms/${onlyC}/leave`, {});
  w.later(1000);
  await invite(c, onlyC, e);
  await round([c, e, c, e]);
  assert.deepEqual([...states(e, onlyC), rows(onlyC), (await e.vault.waitingFor(onlyC)).restore], ['waiting', 0, { how: 'ask' }]);
  // 처음 보는 사람이 새로 부른 채널은 열리고, 예전 비밀번호만 아는 C 가 새로 부른 채널은 물음 대신 본인에게 [본인 확인하기]가 보여요.
  const fresh = await make(d, 'D 의 채널', [e]), stuck = await make(c, 'C 의 채널', [e]);
  await write(d, fresh, 'D 의 글');
  await write(c, stuck, 'C 의 글');
  await round([c, d, e, c, d, e]);
  assert.deepEqual([await chat(e, fresh), ...states(e, stuck), (await e.vault.waitingFor(stuck)).restore], [['D 의 글'], 'waiting', { how: 'ask' }]);
  quiet([b, c, d], a);
  // 번호를 받고 확인한 뒤 그만둬도 로그인과 열쇠, 열린 곳이 그대로예요.
  const was = w.db.prepare('SELECT public_key, login_hash FROM users WHERE id = ?').get(a.user.id), code = await mailCode(w, a.email);
  await e.api('POST', '/api/password/recovery/check', { email: a.email, code });
  assert.deepEqual(w.db.prepare('SELECT public_key, login_hash FROM users WHERE id = ?').get(a.user.id), was);
  await round([b, e]);
  assert.deepEqual(await chat(e, both), ['셋의 글', '내 글', '새 열쇠의 글']);
  // 본인 이메일로 다시 정하면 닫혀 있던 곳과 그사이 들어간 곳까지 모두 묻지 않고 열려요.
  const next = await byMail(w, { ...a, off: () => e.off() }, 'next-password-456');
  await round([b, c, d, next, b, c, d, next]);
  assert.deepEqual([await chat(next, both), await chat(next, dm), await chat(next, onlyC), await chat(next, stuck), await chat(next, fresh)],
    [['셋의 글', '내 글', '새 열쇠의 글'], ['비밀 이야기'], ['둘의 글', '닫힌 곳의 새 글'], ['C 의 글'], ['D 의 글']]);
  quiet([b, c, d], a);
});

test('다시 열린 곳이 없으면 계속 본인인지 모르는 사람이다: 재설정한 뒤에 만들거나 초대받은 채널은 다시 열어 준 것으로 세지 않는다', async (t) => {
  assert.equal((await reopened(t, () => [])).how, 'ask');
  const { e, a, b, how, mine } = await (async () => {
    let mine;
    const s = await reopened(t, () => [], async ({ w, b }, d) => {
      w.later(1000);
      const x = await w.signup('other');
      await round([d, x, b]);
      mine = [await make(d, '내가 만든 채널', [x]), await make(x, '내 다른 계정이 만든 채널', [d])];
      await x.api('POST', `/api/rooms/${mine[0]}/leave`, {});
      await round([d, x, d, x]);
      assert.deepEqual(states(d, ...mine), ['ready', 'ready']);
      return mine;
    });
    return { ...s, mine };
  })();
  assert.equal(how, 'ask');
  assert.deepEqual(states(e, ...mine), ['ready', 'ready'], '가진 열쇠까지 빼앗지는 않음');
  assert.deepEqual(await seenBy(b, a), { how: 'ask' });
});

// 다시 열린 채널을 쓰는 A 의 열쇠를 C 는 아직 예전 것으로 알아요. B 가 A 의 지금 열쇠로 건네며 서명한 줄이 있을 때만 C 의 앱도 그 채널의 새 열쇠에 A 를 넣어요.
// make(s): C 의 앱이 새 열쇠를 만들게 해요. 돌려주는 값은 A 가 받은 번호들이에요.
const renewBy = async (s, maker, room) => {
  s.w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await round([maker], 1);
  return s.w.db.prepare('SELECT version FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version').all(room, s.a.user.id).map((r) => r.version);
};
// C 의 앱이 확인한 증거의 기억(그 채널에만)
const lentOf = (x) => Object.values(x.vault.trust.left).flatMap((m) => Object.keys(m).filter((k) => k.startsWith('lent:')));
const forget = (x) => { for (const m of Object.values(x.vault.trust.left)) for (const k of Object.keys(m)) if (k.startsWith('lent:')) delete m[k]; };
const top = (s, room) => s.w.db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(room).v;

test('다시 열린 채널은 A 를 예전 열쇠로 아는 C 의 앱이 새 열쇠를 만들어도 끊기지 않고, 닫힌 채널과 C 가 아는 A 의 열쇠는 그대로다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, a, b, c, e, both, onlyC } = s, known = structuredClone(c.vault.trust.users[a.user.id].cur);
  assert.notEqual(known[0], e.vault.me.publicKey);
  assert.ok((await renewBy(s, c, both)).includes(top(s, both)));
  await write(c, both, 'C 의 새 글');
  await round([e, b, c]);
  assert.deepEqual([await chat(e, both), await chat(b, both)], [['셋의 글', 'C 의 새 글'], ['셋의 글', 'C 의 새 글']]);
  quiet([b, c], a);
  assert.deepEqual([c.vault.trust.users[a.user.id].cur, c.vault.trust.holders[`r:${both}`][a.user.id]], [known, 1], '기억하는 열쇠도, 가진 것으로 확인한 번호도 바꾸지 않음');
  assert.deepEqual([await renewBy(s, c, onlyC), ...states(e, onlyC)], [[], 'waiting'], '닫힌 채널은 그대로');
  const dm = await dmOf(c, e);
  await round([e, c, e]);
  assert.deepEqual(states(e, dm), ['waiting'], '다른 대화에는 쓰지 않음');
  // 증거를 준 B 가 나가도 내가 이미 건넨 줄이 있어 이어져요.
  await b.api('POST', `/api/rooms/${both}/leave`, {});
  await round([c, e]);
  assert.ok((await renewBy(s, c, both)).includes(top(s, both)));
  // A 가 나간 것을 C 가 본 뒤에는, 서버가 A 의 옛 줄까지 되살려 끼워도 넣지 않아요.
  const rows = w.db.prepare('SELECT * FROM room_keys WHERE room_id = ? AND user_id = ?').all(both, a.user.id), member = w.db.prepare('SELECT * FROM members WHERE room_id = ? AND user_id = ?').get(both, a.user.id);
  const put = (table, r) => w.db.prepare(`INSERT INTO ${table} (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`).run(...Object.values(r));
  await e.api('POST', `/api/rooms/${both}/leave`, {});
  await round([c]);
  put('members', member);
  for (const r of rows) put('room_keys', r);
  assert.deepEqual(await renewBy(s, c, both), rows.map((r) => r.version).sort((x, y) => x - y));
});

// 여기 경우들은 C 의 앱이 증거를 아직 본 적 없을 때예요(본 뒤에는 아래처럼 기억해 둬요).
for (const [name, before] of [
  ['증거를 준 B 가 이미 채널을 나갔으면', async ({ b, both }) => { await b.api('POST', `/api/rooms/${both}/leave`, {}); }],
  ['C 가 B 의 열쇠도 받아들이지 않았으면', async ({ w, b }) => {
    const other = await e2ee.passwordBundle('another-password', N);
    w.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ? WHERE id = ?').run(other.upload.publicKey, other.upload.signPublicKey, b.user.id); // B 도 열쇠가 바뀜. 줄은 C 가 기억하는 예전 열쇠로 서명돼 있음
  }],
  ['C 가 이 채널에서 A 를 거절해 뒀으면', async ({ a, c, e, both }) => { c.vault.trust.denied[`grant:room:${both}:${a.user.id}:${e2ee.sha256Hex(`${e.vault.me.publicKey}|${e.vault.me.signPublicKey}`).slice(0, 16)}`] = 1; }],
  ['서버가 A 의 열쇠를 바꿔치기하고 서명이 맞지 않는 줄만 넣었으면', async ({ w, a }) => {
    const fake = await e2ee.passwordBundle('server-password', N);
    w.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ? WHERE id = ?').run(fake.upload.publicKey, fake.upload.signPublicKey, a.user.id); // B 가 진짜 A 에게 건넨 줄은 그대로 있음
  }],
  ['건넨 사람을 B 로 꾸민 줄뿐이면', async ({ w, a, both }) => { w.db.prepare("UPDATE room_keys SET sig = (SELECT sig FROM room_keys WHERE room_id = ? AND user_id != ? LIMIT 1) WHERE room_id = ? AND user_id = ?").run(both, a.user.id, both, a.user.id); }],
]) test(`${name} C 의 앱은 새 열쇠에 A 를 넣지 않는다`, async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]);
  forget(s.c);
  await before(s);
  assert.ok(!(await renewBy(s, s.c, s.both)).includes(top(s, s.both)));
});

// 반대 방향: A 의 앱이 만든 새 열쇠를 C 의 앱이 받는 것. 같은 증거가 있고, 앞 번호의 열쇠와 이어질 때만 받아요.
const quietNow = (x, before) => assert.deepEqual(x.asks.slice(before), []);

test('다시 열린 채널에서 A 의 앱이 새 열쇠를 만들어도 C 는 새 글을 보고, C 가 아는 A 의 열쇠는 그대로이고, A 의 서명은 다른 사람을 넣는 증거가 되지 않는다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, a, b, c, e, both } = s, known = structuredClone(c.vault.trust.users[a.user.id].cur);
  assert.ok((await renewBy(s, e, both)).includes(top(s, both)));
  await write(e, both, 'A 의 새 글');
  await round([c, b, c]);
  assert.deepEqual([await chat(c, both), ...states(c, both)], [['셋의 글', 'A 의 새 글'], 'ready']);
  await write(c, both, 'C 의 답');
  await round([e, b]);
  for (const x of [e, b]) assert.deepEqual(await chat(x, both), ['셋의 글', 'A 의 새 글', 'C 의 답']);
  quiet([b, c], a);
  assert.deepEqual([c.vault.trust.users[a.user.id].cur, c.vault.trust.holders[`r:${both}`][a.user.id]], [known, 1]);
  // A 가 새로 초대한 D: C 의 앱은 A 의 서명만으로 D 를 새 열쇠에 넣지 않아요.
  const d = await w.signup('fourth');
  await invite(e, both, d);
  await round([d, c]);
  await renewBy(s, c, both);
  const got = (who) => !!w.db.prepare('SELECT 1 FROM room_keys WHERE room_id = ? AND user_id = ? AND version = ?').get(both, who.user.id, top(s, both));
  assert.deepEqual([got(a), got(b), got(d)], [true, true, false]);
});

test('C 의 앱이 꺼진 사이 A 의 앱이 새 열쇠를 만들고 B 의 앱이 그다음 열쇠를 만들어도, C 가 켜지면 모두 이어진다', async (t) => {
  for (const makers of ['e', 'eb', 'ebe']) {
    const s = await reopened(t, (x) => [x.both, x.dm]), { b, e, both, a } = s, texts = ['셋의 글'];
    forget(s.c);
    s.c.off();
    for (const k of makers) { await round([b, e]); await renewBy(s, s[k], both); texts.push(`${k}${texts.length}`); await write(s[k], both, texts.at(-1)); }
    const c = await login(s.w, s.c.email);
    await round([c], 1);
    assert.deepEqual([await chat(c, both), ...states(c, both)], [texts, 'ready'], makers);
    await write(c, both, 'C 의 글');
    await round([b, e]);
    for (const x of [b, e]) assert.deepEqual(await chat(x, both), [...texts, 'C 의 글']);
    quiet([b, c], a);
  }
});

test('열어 준 B 가 나간 뒤에도 A 와 C 는 서로 끊기지 않고, A 가 나가거나 비밀번호를 이메일로 다시 정하면 그 기억을 지운다', async (t) => {
  for (const first of ['e', 'c']) {
    const s = await reopened(t, (x) => [x.both, x.dm]), { w, a, b, c, e, both } = s, maker = s[first], other = first === 'e' ? c : e;
    assert.equal(lentOf(c).filter((k) => k.startsWith(`lent:${a.user.id}:`)).length > 0, true);
    await b.api('POST', `/api/rooms/${both}/leave`, {});
    b.off();
    await renewBy(s, maker, both);
    if (first === 'e') { await round([c, e]); const ask = asksOf(e, c).find((q) => q.kind === 'room'); e.vault.answer(ask.id, 'grant'); await round([e]); } // A 는 C 가 이 채널의 글을 보던 것을 몰라 한 번 물어요(예전과 같음)
    await write(maker, both, 'B 가 나간 뒤의 글');
    await round([other, maker, other]);
    assert.deepEqual([await chat(other, both), ...states(other, both)], [['셋의 글', 'B 가 나간 뒤의 글'], 'ready'], first);
    assert.deepEqual([c.asks, asksOf(c, a)], [[], []]);
    // 이 기기에 남은 기억을 다른 기기에서도 써요(서버에 맡긴 열쇠 기억).
    const c2 = await login(w, c.email);
    assert.deepEqual(lentOf(c2), lentOf(c));
    if (first === 'e') { await e.api('POST', `/api/rooms/${both}/leave`, {}); await round([c]); assert.deepEqual(Object.keys(c.vault.trust.left[`r:${both}`]).filter((k) => k.startsWith('lent:')), []); }
    else { const n = await byMail(w, { ...e, email: a.email }, 'third-password-789'); await round([c, n]); assert.deepEqual([lentOf(c), await chat(n, both)], [[], ['셋의 글', 'B 가 나간 뒤의 글']]); }
  }
});

// A 의 새 열쇠를 받지 않는 경우. forge: 서버가 꾸미거나 이어짐을 알 수 없는 줄을 C 에게 넣어요(signer 의 서명, 앞 번호는 prev).
const forge = (s, signer, prev) => {
  const { w, a, c, e, both } = s, version = top(s, both) + 1, at = new Date().toISOString(), key = e2ee.newKey(), known = e.vault.roomKeys.get(both).get(version - 1);
  const proof = prev ? e2ee.chainProof(known, { kind: 'room', targetId: both, version, prev }, key) : '';
  const wrapped = e2ee.sealKey(key, c.vault.me.publicKey, e2ee.keyContext.room(both, version));
  const sig = e2ee.sign(signer, e2ee.grantMessage.user({ kind: 'room', targetId: both, version, userId: c.user.id, publicKey: c.vault.me.publicKey, by: a.user.id, prev, proof, wrapped }));
  w.db.prepare('INSERT INTO room_keys (room_id, version, user_id, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(both, version, c.user.id, wrapped, a.user.id, sig, prev, proof, at);
  w.db.prepare('UPDATE rooms SET key_version = ? WHERE id = ?').run(version, both);
};
for (const [name, act] of [
  ['C 가 이 채널에서 A 를 거절해 뒀으면', async (s) => { s.c.vault.trust.denied[`grant:room:${s.both}:${s.a.user.id}:${e2ee.sha256Hex(`${s.e.vault.me.publicKey}|${s.e.vault.me.signPublicKey}`).slice(0, 16)}`] = 1; await renewBy(s, s.e, s.both); }],
  ['C 의 앱이 증거를 보기 전에 B 가 나갔으면', async (s) => { forget(s.c); await s.b.api('POST', `/api/rooms/${s.both}/leave`, {}); s.b.off(); await renewBy(s, s.e, s.both); }],
  ['C 의 앱이 A 가 나간 것을 본 뒤면', async (s) => { s.c.vault.trust.left[`r:${s.both}`] = { ...s.c.vault.trust.left[`r:${s.both}`], [s.a.user.id]: top(s, s.both) }; await renewBy(s, s.e, s.both); }],
  ['앞 번호와 이어지는지 알 수 없는 줄이면', async (s) => { forge(s, s.e.vault.me.signKey, 0); }],
  ['서버가 A 의 서명 열쇠만 바꿔치기했으면(예전 증거는 그대로, 앞 번호의 열쇠도 앎)', async (s) => {
    const fake = await e2ee.passwordBundle('server-password', N);
    s.w.db.prepare('UPDATE users SET sign_public_key = ?, keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = ?').run(fake.upload.signPublicKey, s.a.user.id);
    forge(s, fake.signKey, top(s, s.both));
  }],
  ['본인인지 모르는 사람(ask)으로 바뀌었으면', async (s) => {
    s.w.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
    s.w.db.prepare('UPDATE room_keys SET created_by = user_id WHERE user_id = ?').run(s.a.user.id);
    s.w.db.prepare('UPDATE space_keys SET created_by = user_id WHERE user_id = ?').run(s.a.user.id);
    s.w.srv.keyRestore.backfill();
    assert.equal(s.w.db.prepare('SELECT how FROM key_restores WHERE user_id = ?').get(s.a.user.id).how, 'ask');
    await renewBy(s, s.e, s.both);
  }],
]) test(`${name} C 의 앱은 A 의 앱이 만든 새 열쇠를 받지 않는다`, async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { c, both } = s, before = [...c.vault.roomKeys.get(both).keys()];
  await act(s);
  assert.ok(top(s, both) > Math.max(...before));
  await round([c, c]);
  assert.deepEqual([[...c.vault.roomKeys.get(both).keys()], states(c, both)], [before, ['waiting']]);
  quiet([c], s.a);
});

test('서버가 이메일로 다시 정하기 전의 열쇠와 줄로 되돌려도, C 의 앱은 그 열쇠에 새 열쇠를 주지 않는다', async (t) => {
  const s = await three(t), { w, a, b, c } = s, room = await make(b, 'B 의 채널', [a, c]);
  await round([a, b, c]);
  const user = w.db.prepare('SELECT public_key, sign_public_key FROM users WHERE id = ?').get(a.user.id), rows = w.db.prepare('SELECT * FROM room_keys WHERE user_id = ?').all(a.user.id);
  const n = await byMail(w, a);
  await round([b, c, n]);
  n.off();
  w.db.exec('DELETE FROM key_restores');
  w.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ? WHERE id = ?').run(user.public_key, user.sign_public_key, a.user.id);
  w.db.prepare('DELETE FROM room_keys WHERE user_id = ?').run(a.user.id);
  for (const r of rows) w.db.prepare(`INSERT INTO room_keys (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`).run(...Object.values(r));
  assert.ok(!(await renewBy({ ...s, c }, c, room)).includes(top(s, room)));
});

test('A 가 이메일로 확인한 뒤 서버가 대신 들어왔던 사람의 열쇠와 줄로 되돌려도, C 의 앱은 그 열쇠에 새 열쇠를 주지도 받지도 않는다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, a, b, c, e, both } = s, signKey = Buffer.from(e.vault.me.signKey);
  const user = w.db.prepare('SELECT public_key, sign_public_key FROM users WHERE id = ?').get(a.user.id), rows = w.db.prepare('SELECT * FROM room_keys WHERE user_id = ?').all(a.user.id);
  assert.ok(lentOf(c).length > 0, 'C 는 그 열쇠를 이 채널에서만 증거로 써 왔음');
  const n = await byMail(w, { ...e, email: a.email }, 'third-password-789');
  await round([b, c, n]);
  assert.deepEqual([lentOf(c), states(c, both)], [[], ['ready']]);
  n.off();
  const back = () => {
    w.db.exec('DELETE FROM key_restores');
    w.db.prepare('UPDATE users SET public_key = ?, sign_public_key = ?, keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = ?').run(user.public_key, user.sign_public_key, a.user.id);
    w.db.prepare('DELETE FROM room_keys WHERE user_id = ?').run(a.user.id);
    for (const r of rows) w.db.prepare(`INSERT INTO room_keys (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`).run(...Object.values(r));
  };
  back();
  assert.ok(!(await renewBy(s, c, both)).includes(top(s, both)));
  // 받는 쪽: 그 열쇠로 만들고 앞 번호와 이어지는 줄. 이 기기의 기억은 서버에 올린 것을 다시 읽어도 남아 있어요.
  c.off();
  const c2 = await login(w, c.email), v = top(s, both);
  await round([c2], 1);
  forge({ ...s, c: c2, e: { vault: c2.vault } }, signKey, v);
  await round([c2]);
  assert.ok(c2.vault.roomKeys.get(both).has(v) && !c2.vault.roomKeys.get(both).has(v + 1));
});

test('이메일로 다시 정한 사람에게는 이 규칙을 쓰지 않는다: 증거를 따로 읽지도 기억하지도 않고 예전처럼 열린다', async (t) => {
  const s = await three(t), { w, a, b, c, both } = s, looked = [];
  for (const x of [b, c]) x.hooks.before = (m, p) => { if (/keys\/members\?.*who=/.test(p)) looked.push(p); };
  const n = await byMail(w, a);
  await round([b, c, n]);
  for (const maker of [n, c]) {
    w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(both);
    await round([maker], 1);
    await write(maker, both, `글 ${maker.user.id}`);
    await round([b, c, n]);
  }
  for (const x of [b, c, n]) assert.deepEqual(await chat(x, both), ['셋의 글', `글 ${a.user.id}`, `글 ${c.user.id}`]);
  assert.deepEqual([looked, lentOf(b), lentOf(c)], [[], [], []]);
});

// 워크스페이스(공간) 열쇠: 그 워크스페이스의 줄만 증거로 쳐요. B 가 만든 팀 워크스페이스에 C 와 A 가 함께 있어요.
const team = async (s) => {
  const { w, b, c, e } = s, at = new Date().toISOString();
  const id = Number(w.db.prepare("INSERT INTO spaces (name, description, created_by, created_at) VALUES ('팀', '', ?, ?)").run(b.user.id, at).lastInsertRowid);
  for (const x of [b, c, e]) w.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)').run(id, x.user.id, at);
  await round([b], 1);
  for (const x of [c, e]) await b.api('POST', '/api/keys/grants', { kind: 'space', targetId: id, userId: x.user.id, keys: (await b.vault.beforeApi('POST', `/api/spaces/${id}/members`, { userId: x.user.id })).keys });
  await round([b, c, e]);
  return id;
};
const renewSpace = async (s, maker, id) => {
  s.w.db.prepare('UPDATE spaces SET key_stale = 1 WHERE id = ?').run(id);
  await round([maker], 1);
  return s.w.db.prepare('SELECT user_id FROM space_keys WHERE space_id = ? AND version = (SELECT key_version FROM spaces WHERE id = ?) ORDER BY user_id').all(id, id).map((r) => r.user_id);
};

test('워크스페이스 열쇠도 서로 끊기지 않아서, 누가 나갈 때마다 이미 받아들인 B 에게 다시 묻지 않는다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { a, b, c, e } = s, id = await team(s), all = [a, b, c].map((x) => x.user.id), n = b.asks.length;
  for (const maker of [c, e, c]) {
    assert.deepEqual(await renewSpace(s, maker, id), all);
    await round([b, c, e, b]);
    for (const x of [b, c, e]) assert.equal(x.vault.spaceKeys.get(id).size, s.w.db.prepare('SELECT key_version AS v FROM spaces WHERE id = ?').get(id).v);
  }
  quietNow(b, n);
  assert.deepEqual([c.asks, asksOf(c, a)], [[], []]);
  // 채널의 증거로 워크스페이스를, 워크스페이스의 증거로 채널을 열지 않아요.
  s.w.db.prepare('UPDATE space_keys SET sig = (SELECT sig FROM space_keys WHERE space_id = ?1 AND user_id = ?2 LIMIT 1) WHERE space_id = ?1 AND user_id = ?3').run(id, c.user.id, a.user.id);
  for (const k of Object.keys(c.vault.trust.left[`s:${id}`])) delete c.vault.trust.left[`s:${id}`][k];
  assert.deepEqual(await renewSpace(s, c, id), [b, c].map((x) => x.user.id));
});

test('닫힌 워크스페이스에서는 새 번호를 받아도 앞 번호가 저절로 열리지 않는다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, a, b, c, e } = s, id = await team(s);
  await renewSpace(s, b, id);
  await round([b, c, e]);
  // 첫 번호만 받지 못한 채로 정해진 사람: 서버가 그 번호를 닫아 둬요.
  w.db.prepare('DELETE FROM space_keys WHERE space_id = ? AND user_id = ? AND version = 1').run(id, a.user.id);
  w.db.exec("DELETE FROM key_restores; DELETE FROM meta WHERE key = 'key_restore_backfill'");
  w.srv.keyRestore.backfill();
  assert.deepEqual(JSON.parse(w.db.prepare('SELECT targets FROM key_restores WHERE user_id = ?').get(a.user.id).targets).filter((x) => x[0] === 'space' && x[1] === id).map((x) => x[3]), [[1]]);
  const n = b.asks.length, f = await login(w, a.email, NEXT);
  e.off();
  await round([b, c, f]);
  assert.ok((await renewSpace(s, c, id)).includes(a.user.id));
  await round([b, c, f, b, f]);
  assert.deepEqual([...f.vault.spaceKeys.get(id).keys()].sort(), [2, 3]);
  quietNow(b, n);
});

test('C 의 앱이 옛 앱이면 지금처럼 새 열쇠에서 A 가 빠지고, B 가 건네면 다시 이어진다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, a, b, c, e, both } = s;
  const old = await login(w, c.email, OLD, oldApp);
  assert.ok(!(await renewBy(s, old, both)).includes(top(s, both)));
  await round([e, b, e]);
  const [ask] = asksOf(b, a);
  assert.deepEqual([ask.kind, ask.targetId, ...states(e, both)], ['room', both, 'waiting']);
  b.vault.answer(ask.id, 'grant');
  await round([b, e]);
  assert.deepEqual(states(e, both), ['ready']);
});

test('본인인지 모르던 사람도 이메일로 다시 정하면 전에 있던 곳과 그사이 들어간 채널이 묻지 않고 열리고, 먼저 들어와 있던 기기는 끊긴다', async (t) => {
  const { w, a, b, c, both, onlyC, dm } = await three(t);
  const admin = await w.signup('boss');
  await round([admin, b, c]);
  const fake = await stranger(w, admin, a);
  await round([b, c, fake]);
  const room = await make(b, 'B 의 새 채널', [fake, c]);
  await write(b, room, '회의 3시');
  await round([b, c, fake]);
  const token = fake.token;
  const real = await byMail(w, fake, OLD);
  await round([b, c, real]);
  assert.deepEqual([await chat(real, both), await chat(real, onlyC), await chat(real, dm), await chat(real, room)], [['셋의 글'], ['둘의 글'], ['비밀 이야기'], ['회의 3시']]);
  assert.deepEqual([b.asks, c.asks], [[], []]);
  const gone = w.device();
  gone.token = token;
  await assert.rejects(gone.api('GET', '/api/me'), { status: 401 });
});

test('옛 앱과 새 앱, 옛 서버와 새 서버가 섞여도 깨지지 않는다', async (t) => {
  const { w, a, b, c, both, dm } = await three(t);
  // 옛 앱을 쓰는 C 는 지금처럼 기다리기만 하고, 새 앱을 쓰는 B 가 다시 열어 줘요.
  c.off();
  const old = await login(w, c.email, OLD, oldApp);
  const next = await byMail(w, a);
  await round([old, next]);
  assert.equal(next.vault.roomState(both), 'waiting');
  await round([b, next, old]);
  assert.deepEqual(await chat(next, both), ['셋의 글']);
  // 표시를 모르는 옛 서버: 새 앱은 바뀐 열쇠를 묻지도 알리지도 않고 두고, 새 서버가 되면 바로 열어요.
  const last = await byMail(w, next, OLD);
  for (const x of [b, last]) x.hooks.after = strip;
  await round([last, b, last]);
  assert.equal((await last.vault.waitingFor(both)).restore, null);
  assert.deepEqual([...states(last, both, dm), b.asks.length], ['waiting', 'waiting', 0]);
  for (const x of [b, last]) delete x.hooks.after;
  b.vault.peopleAt = undefined; // 앱을 다시 켠 것과 같게(구성원 열쇠를 처음부터 다시 받음)
  await round([b, last]);
  assert.deepEqual([await chat(last, dm), await chat(last, both)], [['비밀 이야기'], ['셋의 글']]);
});

// ---------- 본인인지 확인되지 않은 동안 새로 만든 대화: 이메일로 확인하면 앞서 쓴 글까지 열려요
const confirmed = (s) => byMail(s.w, { ...s.e, email: s.a.email });
for (const how of ['some', 'ask']) {
  test(`확인되지 않은 동안(${how}) A 가 C 와 새로 만든 곳의 글은, A 가 이메일로 확인하면 둘 다 그대로 본다`, async (t) => {
    const s = await reopened(t, (x) => (how === 'some' ? [x.both, x.dm] : [])), { b, c, e } = s;
    assert.equal(s.how, how);
    const dm = await dmOf(e, c), room = await make(e, '새 채널', [b, c]);
    await write(e, dm, 'DM 첫 글');
    await write(e, room, '채널 첫 글');
    await round([b, c, e]);
    assert.deepEqual([...states(c, dm, room), await chat(c, dm)], ['waiting', 'waiting', ['(잠김)']]);
    const n = await confirmed(s);
    await round([n, b, c]);
    for (const x of [n, b, c]) assert.deepEqual(await chat(x, room), ['채널 첫 글']);
    for (const x of [n, c]) assert.deepEqual(await chat(x, dm), ['DM 첫 글']);
    await write(c, dm, '확인한 뒤의 글');
    await round([n]);
    assert.deepEqual(await chat(n, dm), ['DM 첫 글', '확인한 뒤의 글']);
    // A 에 대해서는 아무도 묻지 않아요. 'ask' 동안 A 가 한 초대는 증거가 아니라서, 함께 초대된 사람을 새 번호에 넣을지는 물을 수 있어요.
    if (how === 'some') quiet([b, c], n);
    for (const x of [n, b, c]) assert.deepEqual([asksOf(x, n), x.asks.filter((q) => q.userId === n.user.id), x.problems], [[], [], []]);
  });
}

test('C 가 꺼져 있다가 나중에 켜도 A 가 확인하기 전에 쓴 글을 보고, 서버가 확인됐다는 표시 없이 앞 열쇠만 붙이면 받지 않는다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, c, e } = s;
  c.off();
  const dm = await dmOf(e, c);
  await write(e, dm, 'DM 첫 글');
  const n = await confirmed(s);
  await round([n]);
  // 표시를 떼어 낸 답: 앞 열쇠로 건넨 줄이라는 것만으로는 받지 않아요. 이 앱은 아무것도 올리지 않아 서버의 줄은 그대로예요.
  const apart = await login(w, c.email, OLD, (x) => new KeyVault({ api: async (m, path, body) => (m === 'GET' ? strip(m, path, await x.api(m, path, body)) : {}), delayMs: 1e6, jitterMs: 0 }));
  await round([apart], 1);
  assert.equal(apart.vault.roomState(dm), 'waiting');
  apart.off();
  const c2 = await login(w, c.email);
  await round([c2, n]);
  for (const x of [c2, n]) assert.deepEqual(await chat(x, dm), ['DM 첫 글']);
});

// DB 만 고칠 수 있는 사람이 A 의 앞 열쇠로 다음 번호의 줄을 만들고, 만든 때를 확인하기 전으로 앞당겨 C 에게 넣어요.
const slip = (w, room, by, c, signKey, prev, known) => {
  const version = w.db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(room).v + 1, key = e2ee.newKey();
  const proof = e2ee.chainProof(known, { kind: 'room', targetId: room, version, prev }, key), wrapped = e2ee.sealKey(key, c.vault.me.publicKey, e2ee.keyContext.room(room, version));
  const sig = e2ee.sign(signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version, userId: c.user.id, publicKey: c.vault.me.publicKey, by, prev, proof, wrapped }));
  w.db.prepare('INSERT INTO room_keys (room_id, version, user_id, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(room, version, c.user.id, wrapped, by, sig, prev, proof, '2020-01-01T00:00:00.000Z');
  w.db.prepare('UPDATE rooms SET key_version = ?, key_stale = 0 WHERE id = ?').run(version, room);
  return version;
};
for (const [name, start] of [
  ['잃어버린 기기의', async (t) => { const s = await three(t); return { ...s, old: s.a.vault }; }],
  ['대신 들어왔던 사람의', async (t) => { const s = await reopened(t, (x) => [x.both, x.dm]); return { ...s, old: s.e.vault }; }],
]) test(`A 가 이메일로 확인한 뒤에는 ${name} 열쇠로 새 번호를 만들고 날짜를 앞당겨 넣어도 C 가 받지 않는다(앱을 막 켰어도)`, async (t) => {
  const s = await start(t), { w, a, b, c, both, old } = s;
  const signKey = Buffer.from(old.me.signKey), known = Buffer.from(old.roomKeys.get(both).get(1));
  c.off();
  const n = await byMail(w, s.e ? { ...s.e, email: a.email } : a, 'third-password-789');
  const c2 = await login(w, c.email);
  await round([b, c2, n]);
  assert.deepEqual(states(c2, both), ['ready']);
  const version = slip(w, both, a.user.id, c2, signKey, 1, known);
  await round([c2]);
  assert.ok(!c2.vault.roomKeys.get(both).has(version));
});

test('다시 정하기 전에 A 이름의 큰 번호 줄을 잠깐 넣어 두어도, C 는 A 의 새 열쇠를 받아들일 때 적은 번호 뒤로는 앞 열쇠를 받지 않는다', async (t) => {
  const { w, a, b, c, both } = await three(t), extra = await w.signup('extra');
  const signKey = Buffer.from(a.vault.me.signKey), known = Buffer.from(a.vault.roomKeys.get(both).get(1));
  w.db.prepare("INSERT INTO room_keys (room_id, version, user_id, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, 1000, ?, 'x', ?, 'x', 0, '', '2020-01-01T00:00:00.000Z')").run(both, extra.user.id, a.user.id);
  const n = await byMail(w, a);
  w.db.exec('DELETE FROM room_keys WHERE version = 1000');
  await round([b, c, n]);
  assert.deepEqual(states(c, both), ['ready']);
  const version = slip(w, both, a.user.id, c, signKey, 1, known);
  await round([c]);
  assert.ok(!c.vault.roomKeys.get(both).has(version));
});

// C 가 A 의 새 열쇠를 받아들인 기억을 서버에 올린 뒤(아직 그 줄은 열지 못한 채) 다른 기기로 들어왔을 때. A 가 확인하기 전에 만든 번호는 둘이에요.
for (const name of ['번호를 적어 두지 않은 옛 기록', '두 기기가 함께 올려 합쳐진 기록']) test(`C 의 기억이 ${name}이어도, A 가 확인하기 전에 만든 대화는 닫히지 않는다`, async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, a, c, e } = s;
  c.off();
  const dm = await dmOf(e, c), tk = `r:${dm}`;
  await write(e, dm, 'DM 첫 글');
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(dm);
  await round([e], 1);
  await write(e, dm, 'DM 둘째 글');
  assert.equal(w.db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(dm).v, 2);
  const n = await confirmed(s);
  // 기억만 올리는 기기. hide: 서버의 답에서 떼어 낼 칸, first: 기억을 처음 올리기 바로 앞에 할 일
  const device = (hide, first = null) => login(w, c.email, OLD, (x) => new KeyVault({ delayMs: 1e6, jitterMs: 0, api: async (m, path, body) => {
    if (m !== 'GET' && path !== '/api/keys/trust') throw new Error('기억만 올림');
    if (m !== 'GET' && first) { const run = first; first = null; await run(); }
    return JSON.parse(JSON.stringify(await x.api(m, path, body), (k, v) => (hide.includes(k) ? undefined : v)));
  } }));
  const save = async (x, change) => { change(x.vault.trust); x.vault.trustDirty = true; await x.vault.sync(); };
  const merged = name.startsWith('두 기기'), notes = (x) => x.vault.trust.users[a.user.id].old.map((o) => o[2][tk]);
  // 다른 기기: A 가 바뀐 것을 아직 모르고, A 가 전에도 한 번 바뀐 적이 있다는 기록(그때 번호 1)을 가지고 있어요.
  const other = merged && await device(['restore', 'signedBefore']);
  if (other) await save(other, (tr) => { tr.users[a.user.id].old = [['older', 'older', { [tk]: 1 }]]; });
  const past = await device(['signedBefore'], other && (() => save(other, (tr) => { tr.denied.race = 1; })));
  await round([past], 1);
  assert.deepEqual([past.vault.roomState(dm), past.vault.trust.users[a.user.id].cur[0]], ['waiting', n.vault.me.publicKey]);
  for (const x of [past, other]) x && x.off();
  const c2 = await login(w, c.email);
  await round([c2]);
  assert.deepEqual([notes(c2), !!c2.vault.trust.denied.race], [merged ? [undefined, 1] : [undefined], merged]);
  assert.deepEqual(await chat(c2, dm), ['DM 첫 글', 'DM 둘째 글']);
});

test('C 가 꺼진 사이 A 가 만든 번호는, A 가 곧이어 이메일로 다시 정해도 C 가 그대로 열고 A 에게 다시 건넨다', async (t) => {
  const { w, a, c } = await three(t), dm = await dmOf(a, c);
  await round([a, c]);
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(dm);
  await round([a], 1);
  await write(a, dm, 'C 가 꺼진 사이의 글');
  assert.equal(w.db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(dm).v, 2);
  const n = await byMail(w, a);
  await round([c, n]);
  for (const x of [c, n]) assert.deepEqual((await chat(x, dm)).at(-1), 'C 가 꺼진 사이의 글');
});

// ---------- 본인인지 확인되지 않은 동안 새로 만든 곳을 상대가 못 여는 것: 만든 사람에게만 알려요
const wait = (x, room) => x.vault.waitingFor(room);
const unopenedOf = async (x) => (await x.req('GET', '/api/keys?people=0')).unopened;
test('상대가 못 여는 새 대화는 만든 A 에게만 누구인지 밝히지 않고 알리고, C 에게는 까닭 없이 기다린다고만 하며, 확인하면 바로 지운다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, b, c, e, both } = s;
  const dm = await dmOf(e, c), room = await make(e, '새 채널', [b, c]);
  await write(e, dm, 'DM 첫 글');
  await round([b, e]);
  assert.deepEqual([(await wait(e, dm)).unopenedAt, await unopenedOf(e)], [undefined, []], 'C 의 앱이 아직 받아 보지 않음');
  await round([c, e]);
  const seen = await unopenedOf(e);
  assert.deepEqual(seen.map((x) => [x.roomId, Object.keys(x)]).sort(), [[dm, ['roomId', 'ago']], [room, ['roomId', 'ago']]].sort());
  assert.ok(seen.every((x) => x.ago >= 0 && x.ago < 60_000));
  const mine = await wait(e, dm);
  assert.ok(Date.now() - mine.unopenedAt < 60_000);
  assert.deepEqual([mine.names, mine.restore, (await wait(e, both)).unopenedAt], [[], null, undefined]);
  const other = await wait(c, dm);
  assert.deepEqual([other.later, other.names, other.making, other.review, other.restore], [true, [], false, false, null]);
  assert.deepEqual([await unopenedOf(c), await unopenedOf(b)], [[], []]);
  quiet([b, c], e);
  // 되풀이해 맞춰도 알림이 오가지 않아요.
  const note = e.vault.keyNote(dm), at = w.db.prepare('SELECT unopened_at AS at FROM room_keys WHERE room_id = ? AND user_id = ?').get(dm, c.user.id).at;
  await round([c, e]);
  assert.deepEqual([e.vault.keyNote(dm).split(':')[0], w.db.prepare('SELECT unopened_at AS at FROM room_keys WHERE room_id = ? AND user_id = ?').get(dm, c.user.id).at], ['unopened', at]);
  assert.match(note, /^unopened:/);
  const n = await confirmed(s);
  await round([n, b, c, n]);
  assert.deepEqual([n.vault.keyNote(dm), (await wait(n, dm)).unopenedAt, await unopenedOf(n)], ['', undefined, []]);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE unopened_at IS NOT NULL AND user_id = ?').get(c.user.id).n, 0);
  assert.deepEqual([...states(c, dm, room), ...states(n, dm, room)], Array(4).fill('ready'));
});

test('C 가 A 의 새 열쇠를 받아들여 열면(예전 앱에서 답함) 못 연다는 알림이 바로 지워지고, 여느 사람이 만든 곳에서는 그 사람에게 아무것도 알리지 않는다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, b, c, e } = s;
  const dm = await dmOf(e, c), plain = await dmOf(b, c);
  await round([c, e]);
  assert.equal((await unopenedOf(e)).length, 1);
  // 다른 기기의 예전 앱에서 받아들여, 열쇠 기억이 바뀐 것과 같음
  const { users } = c.vault.trust, now = w.db.prepare('SELECT public_key AS p, sign_public_key AS k FROM users WHERE id = ?').get(e.user.id);
  users[e.user.id] = { cur: [now.p, now.k], old: users[e.user.id]?.old || [] };
  await round([c, e]);
  assert.deepEqual([...states(c, dm), await unopenedOf(e), e.vault.keyNote(dm)], ['ready', [], '']);
  await c.req('POST', '/api/keys/requests', { kind: 'room', targetId: plain, unopened: true });
  await b.vault.sync();
  assert.deepEqual([await unopenedOf(b), b.vault.keyNote(plain), (await wait(b, plain)).unopenedAt], [[], '', undefined]);
});

test('A 가 새 번호를 받지 못했는데 열쇠를 가진 구성원의 앱이 모두 지나갔을 때만 A 에게 본인 확인이 필요하다고 한다', async (t) => {
  const s = await reopened(t, (x) => [x.both, x.dm]), { w, b, c, e, both } = s;
  const f = await w.signup('sixth');
  await invite(b, both, f);
  await round([b, f, c]);
  // F 도 C 처럼 A 의 예전 열쇠만 알고, C 는 이 채널에서 A 를 거절해 뒀어요. B 의 앱은 꺼져 있어요.
  f.vault.trust.users[e.user.id] = structuredClone(c.vault.trust.users[e.user.id]);
  for (const x of [c, f]) x.vault.trust.denied[`grant:room:${both}:${e.user.id}:${e2ee.sha256Hex(`${e.vault.me.publicKey}|${e.vault.me.signPublicKey}`).slice(0, 16)}`] = 1;
  await renewBy(s, c, both);
  await write(c, both, '새 번호로 쓴 글');
  await round([e, c, f, e], 1);
  const left = await wait(e, both);
  assert.deepEqual([left.restore, left.names.length], [null, 3], 'B 의 앱이 열어 줄 수 있음');
  await b.api('POST', `/api/rooms/${both}/leave`, {});
  await round([c, e], 1);
  assert.deepEqual([(await wait(e, both)).restore, e.vault.keyNote(both)], [{ how: 'ask' }, 'wait:0:1:ask']);
  quiet([c, f], e);
});
