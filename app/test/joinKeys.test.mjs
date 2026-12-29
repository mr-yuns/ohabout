// 정상으로 들어온 사람은 묻지 않고 열고, 나간 것을 본 사람에게는 다시 초대되기 전까지 아무 열쇠도 저절로 주지 않아요(소유자 결정 D-32, docs/e2ee-design.md 4·7절).
// 실제 방 서버(메모리 DB)에 앱의 계층을 붙여요. 무작위로 섞는 시험은 joinKeysMix.test.mjs 에 있어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import * as e2ee from '../core/e2ee.mjs';
import { N, OLD, memory, world } from './support/accountWorld.mjs';
import { until } from './support/until.mjs';

const round = async (list, n = 3) => { for (let i = 0; i < n; i += 1) for (const c of list) await c.vault.sync(); };
const chat = async (c, room) => (await c.req('GET', `/api/rooms/${room}`)).messages.filter((m) => m.kind === 'chat').map((m) => (m.locked ? '(잠김)' : m.body));
const write = (c, room, body) => c.req('POST', `/api/rooms/${room}/messages`, { body });
const make = async (c, others, title = '채널') => (await c.req('POST', '/api/rooms', { title, invite: others.map((x) => ({ userId: x.user.id })) })).room.id;
const invite = (c, room, who) => c.req('POST', `/api/rooms/${room}/members`, { userId: who.user.id });
const leave = (c, room) => c.api('POST', `/api/rooms/${room}/leave`);
const kick = (w, by, room, who) => by.api('DELETE', `/api/rooms/${room}/members/${who.user.id}`);
const versions = (w, room, who) => w.db.prepare('SELECT version FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version').all(room, who.user.id).map((r) => r.version);
const rowsOf = (w, room, who) => w.db.prepare('SELECT * FROM room_keys WHERE room_id = ? AND user_id = ?').all(room, who.user.id);
const asked = (c, who) => c.asks.filter((a) => a.userId === who.user.id && a.kind === 'room').map((a) => a.targetId);
// 서버 DB 에 쓸 수 있는 사람이 하는 일: 구성원 줄과 (백업에 있던) 옛 열쇠 줄을 되살려요.
const putBack = (w, room, who, rows = []) => {
  w.db.prepare("INSERT OR IGNORE INTO members (room_id, user_id, role, ai, last_read_id, joined_at) VALUES (?, ?, '', 'none', 0, ?)").run(room, who.user.id, new Date().toISOString());
  for (const r of rows) { const k = Object.keys(r); w.db.prepare(`INSERT OR REPLACE INTO room_keys (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map((x) => r[x])); }
};
// 앱을 껐다 켜요. local: 이 기기에 남은 기억(없으면 서버에 맡긴 기억만 써요)
const again = async (w, c, local = c.local) => { c.off(); const next = w.device(local); next.email = c.email; return next.start(await account.login(next.api, { email: c.email, password: OLD }, N)); };
async function people(t, names = ['owner', 'mate', 'third']) {
  const w = await world(t), out = [];
  for (const name of names) out.push(await w.signup(name));
  await round(out);
  return { w, list: out };
}
// 열쇠 읽기(GET /api/keys)를 막아, 초대하는 앱이 열쇠를 싣지 못하게 해요.
const blockKeys = (c) => { c.hooks.before = (m, p) => { if (p.startsWith('/api/keys')) throw new Error('offline'); }; };
const unblock = (c) => { delete c.hooks.before; };

test('나간 것을 본 앱은 서버가 그 사람의 옛 줄까지 되살려 끼워도 새 번호를 그 사람용으로 잠그지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b, c]);
  await write(a, room, '처음 글');
  await round([a, b, c]);
  const old = rowsOf(w, room, c);
  await leave(c, room);
  await round([a, b]); // A 와 B 가 C 가 나간 것을 보고 2번을 만들어요
  putBack(w, room, c, old);
  await round([c, a]);
  assert.deepEqual(versions(w, room, c), [1]);
  await leave(b, room); // 새 번호가 필요해져요
  await round([a, c]);
  assert.equal(a.vault.rooms.get(room).version, 3);
  assert.deepEqual(versions(w, room, c), [1], '다시 초대되지 않았으니 3도, 없던 동안의 2도 가지 않아요');
  assert.deepEqual(asked(a, c), [room], '지금처럼 사람에게 물어요');
});

test('나갔다가 정상으로 다시 초대된 사람은 그 뒤에 누가 새 번호를 만들어도 끊기지 않고 묻지도 않는다', async (t) => {
  // seen: A 가 C 가 없는 것을 본 때(열쇠를 바꾸기 전 / 바꾼 뒤 / 보지 못함)
  for (const seen of ['before', 'after', 'never']) {
    const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
    const room = await make(a, [b, c, d]);
    await round([a, b, c, d]);
    await leave(c, room);
    if (seen === 'before') { a.hooks.before = (m, p) => { if (m === 'POST' && /rooms\/\d+\/keys$/.test(p)) throw new Error('offline'); }; await a.vault.sync(); unblock(a); }
    if (seen === 'after') await round([a, b]);
    await invite(b, room, c);
    await round([c, b, a, d]);
    await write(a, room, '다시 반가워요');
    await leave(d, room);
    await round([a, b, c]); // A 가 새 번호를 만들어요
    await write(a, room, '새 번호 글');
    assert.deepEqual(await chat(c, room), ['다시 반가워요', '새 번호 글'], seen);
    assert.deepEqual([asked(a, c), asked(b, c)], [[], []], seen);
  }
});

test('다시 초대한 사람을 예전 번호까지만 알던 앱이 새 번호를 만들어도 다시 초대된 사람이 끊기지 않는다', async (t) => {
  const { w, list: [a, b, c, d, e] } = await people(t, ['owner', 'mate', 'third', 'fourth', 'fifth']);
  const room = await make(a, [b, c, d, e]);
  await write(a, room, '처음 글');
  await round([a, b, c, d, e]);
  await leave(c, room);
  await round([d, b, a, e]); // 2번은 D 가 만들어서, B 는 A 를 1번까지만 확인했어요
  assert.equal(b.vault.trust.holders[`r:${room}`][a.user.id], 1);
  await invite(a, room, c);
  await leave(e, room);
  await round([b, c, a, d]); // 3번은 B 가 만들어요
  assert.deepEqual(versions(w, room, c), [1, 2, 3]);
  assert.deepEqual(await chat(c, room), ['처음 글']);
  assert.deepEqual([a, b, d].flatMap((x) => asked(x, c)), []);
});

test('다시 초대한 사람이 가진 번호를 만든 사람이 바로 나가도(돌아와 있어도) 다시 초대된 사람이 끊기지 않는다', async (t) => {
  for (const back of [false, true]) {
    const { w, list: [a, b, c, d, e] } = await people(t, ['owner', 'mate', 'third', 'fourth', 'fifth']);
    const room = await make(a, [b, c, d]);
    await write(a, room, '처음 글');
    await round([a, b, c, d]);
    await leave(c, room);
    await round([d, b, a]); // 2번은 D 가 만들어요
    await invite(a, room, c);
    await invite(d, room, e);
    await leave(d, room); // A 가 2번을 가졌다는 줄에는 D 의 서명만 있어요
    // 나간 D 가 열쇠 줄 없이 막 돌아와 있어도 같아요
    if (back) { blockKeys(a); await invite(a, room, d); unblock(a); }
    await round([b, c, a]); // 3번은 B 가 만들어요
    assert.deepEqual(versions(w, room, c), [1, 2, 3]);
    assert.deepEqual([a, b].flatMap((x) => asked(x, c)), []);
    // 나간 D 의 서명은 이미 믿는 A 의 번호를 확인하는 데만 써요. D 가 서명한 줄만 있는 E 를 들이는 증거는 되지 못해요.
    assert.deepEqual(versions(w, room, e), [1, 2]);
  }
});

test('새 번호로 바꾸기 전에 내가 직접 다시 넣은 사람은 내가 만드는 다음 번호에서 빠지지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b, c]);
  await write(a, room, '처음 글');
  await round([a, b, c]);
  await kick(w, a, room, c);
  a.hooks.before = (m, p) => { if (m === 'POST' && /rooms\/\d+\/keys$/.test(p)) throw new Error('offline'); };
  await a.vault.sync().catch(() => {});
  await invite(a, room, c);
  await round([a]);
  assert.deepEqual(versions(w, room, c), [1]);
  unblock(a);
  await round([a, c, b]);
  assert.deepEqual(versions(w, room, c), [1, 2]);
  assert.deepEqual([a, b].flatMap((x) => asked(x, c)), []);
});

test('다시 넣은 사람이 또 나가면 그때까지의 확인도 쓰지 않는다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, c, d]);
  await round([a, b, c, d]);
  for (let i = 0; i < 2; i += 1) { await leave(c, room); await round([a, b]); await invite(a, room, c); await round([c, a, b]); }
  await leave(d, room);
  await round([a, b, c]); // A 가 만든 번호를 C 도 받아요
  const old = rowsOf(w, room, c), had = versions(w, room, c);
  await leave(c, room);
  await round([a]);
  putBack(w, room, c, old);
  await round([c, a]);
  await leave(b, room);
  await round([a, c]);
  assert.deepEqual(versions(w, room, c), had);
});

test('열쇠를 주고받은 적이 없는 앱도 켜져 있는 동안 나간 것을 봤으면 되살아난 사람에게 새 번호를 주지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b]);
  await round([a, b]);
  await invite(a, room, c);
  b.hooks.before = (m, p) => { if (p.includes('/keys/members')) throw new Error('offline'); }; // B 는 C 를 미리 확인하지 못했어요
  await round([c, b, a]);
  unblock(b);
  assert.equal(b.vault.trust.holders[`r:${room}`]?.[c.user.id], undefined);
  const old = rowsOf(w, room, c);
  await kick(w, a, room, c);
  await round([b]); // B 가 보고 새 번호를 만들어요
  putBack(w, room, c, old);
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await round([b, c]);
  assert.deepEqual(versions(w, room, c), [1]);
  // 아직 열쇠가 없던 때에 함께 있는 것만 봤어도 같아요.
  const invites = { title: '새 채널', invite: [b, c].map((x) => ({ userId: x.user.id })) }, made = await a.api('POST', '/api/rooms', invites), next = made.room.id;
  await round([b], 1);
  assert.equal(b.vault.rooms.get(next).version, 0);
  await a.vault.afterApi('POST', '/api/rooms', invites, made);
  const first = rowsOf(w, next, c);
  await kick(w, a, next, c);
  await round([a, b]);
  putBack(w, next, c, first);
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(next);
  await round([b, c]);
  assert.deepEqual(versions(w, next, c), [1]);
});

test('열쇠를 못 실은 초대: 초대한 앱이 다음에 맞출 때 묻지 않고 건네고, 다른 구성원에게도 묻지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b]);
  await write(a, room, '예전 글');
  await round([a, b]);
  blockKeys(a);
  await invite(a, room, c);
  assert.deepEqual(versions(w, room, c), []);
  await a.vault.sync().catch(() => {});
  unblock(a);
  await round([a, c, b]);
  assert.deepEqual(await chat(c, room), ['예전 글']);
  assert.deepEqual([asked(a, c), asked(b, c)], [[], []]);
  // 끝난 초대는 다시 쓰지 않아요: 나갔다가 서버가 끼워 넣으면 물어요.
  await leave(c, room);
  await round([a, b]);
  putBack(w, room, c);
  await round([c, a, b]);
  assert.deepEqual(versions(w, room, c), []);
  assert.deepEqual(asked(a, c), [room]);
});

test('열쇠를 못 실은 초대: 초대한 사람이 지금 번호를 아직 못 받았어도 가진 번호는 바로 건네고, 받는 대로 나머지를 건넨다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, d]);
  await write(a, room, '예전 글');
  await round([a, b]);
  await kick(w, a, room, d);
  await round([a]);
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 2').run(room, b.user.id);
  blockKeys(b);
  await invite(b, room, c);
  unblock(b);
  await round([b, c]);
  assert.deepEqual(versions(w, room, c), [1]);
  await round([a, b, c]);
  assert.deepEqual(versions(w, room, c), [1, 2]);
  assert.deepEqual(await chat(c, room), ['예전 글']);
  assert.deepEqual([...a.vault.pendingAsks(), ...b.vault.pendingAsks()].filter((q) => q.kind === 'room').map((q) => [q.userId, q.targetId]), []);
  assert.deepEqual(asked(b, c), []); // A 는 B 가 2번을 받는 사이 잠깐 물을 수 있지만 저절로 풀려요
});

test('나갔다 돌아온 사람이 서버에 자기 몫이 없는 번호를 기억하고 있어도 초대가 되고, 나머지 번호는 건네진다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, d]);
  await write(a, room, '예전 글');
  await round([a, b, d]);
  await kick(w, a, room, d);
  await round([b, a]); // 2번은 B 가 만들고
  await leave(b, room);
  await round([a]); // 3번은 A 가 만들어요
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND version = 2').run(room); // 2번을 가진 사람이 서버에 아무도 없어요
  await invite(a, room, b);
  await round([b, a]);
  assert.deepEqual([...b.vault.roomKeys.get(room).keys()].sort(), [1, 2, 3]);
  await invite(b, room, c); // B 의 앱만 2번을 기억해요
  await round([c, b, a]);
  assert.deepEqual(versions(w, room, c), [1, 3]);
  assert.deepEqual(await chat(c, room), ['예전 글']);
  assert.deepEqual([a, b].flatMap((x) => asked(x, c)), []);
});

test('열쇠를 못 실은 초대는 앱을 껐다 켜도, 내 다른 기기에서도 이어진다', async (t) => {
  for (const other of [false, true]) {
    const { w, list: [a, c] } = await people(t, ['owner', 'third']);
    const room = await make(a, []);
    await write(a, room, '예전 글');
    // 기억을 올리는 것은 되고, 열쇠를 읽고 건네는 것만 막혀요.
    a.hooks.before = (m, p) => { if (p.startsWith('/api/keys') && !(other && p === '/api/keys/trust')) throw new Error('offline'); };
    await invite(a, room, c);
    const next = await again(w, a, other ? memory() : a.local);
    await round([c, next]);
    assert.deepEqual(await chat(c, room), ['예전 글'], `다른 기기: ${other}`);
    assert.deepEqual(asked(next, c), []);
  }
});

test('열쇠를 못 실은 초대: 건넨 뒤에 받는 앱이 못 쓰는 줄을 버리고 다시 요청하면 그 번호도 묻지 않고 건넨다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, d]);
  await write(a, room, '예전 글');
  await round([a, b, d]);
  // C 는 D 가 초대했지만 열어 보기 전에 둘 다 나갔어요. 그때의 줄(D 의 서명)이 되살아나 C 의 1번 자리를 차지해요.
  await invite(d, room, c);
  const old = rowsOf(w, room, c);
  await kick(w, a, room, c);
  await kick(w, a, room, d);
  await round([a, b]);
  blockKeys(a);
  await invite(a, room, c);
  unblock(a);
  putBack(w, room, c, old);
  // B 가 만든 3번을 A 가 아직 못 받아서, 건넨 뒤에도 초대가 열려 있어요.
  w.db.prepare('UPDATE rooms SET key_version = 3, key_stale = 0 WHERE id = ?').run(room);
  putBack(w, room, b, rowsOf(w, room, b).filter((r) => r.version === 2).map((r) => ({ ...r, version: 3 })));
  a.vault.onServerMessage({ type: 'keys.changed' }); // 번호가 바뀌면 서버가 켜져 있는 앱에 알려요
  await round([a]);
  assert.deepEqual(rowsOf(w, room, c).map((r) => [r.version, r.created_by]), [[1, d.user.id], [2, a.user.id]]);
  await c.vault.sync(); // C 가 1번을 버리고 다시 요청해요
  assert.deepEqual(versions(w, room, c), [2]);
  await round([a, c]);
  assert.deepEqual([...c.vault.roomKeys.get(room).keys()].sort(), [1, 2]);
  assert.deepEqual(asked(a, c), []);
});

test('열쇠를 못 실은 초대가 여럿일 때 한 사람만 실패해도 그 사람에게 스스로 다시 건네고, 끝난 초대는 맞출 때마다 다시 읽지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, []);
  blockKeys(a);
  await invite(a, room, b);
  await invite(a, room, c);
  // B 에게 건네는 것만 실패해요. 뒤의 C 는 돼요.
  a.hooks.before = (m, p, body) => { if (p === '/api/keys/grants' && body.userId === b.user.id) throw new Error('offline'); };
  clearTimeout(a.vault.laterTimer);
  a.vault.laterTimer = null;
  await a.vault.sync();
  assert.deepEqual([versions(w, room, b), versions(w, room, c)], [[], [1]]);
  assert.ok(a.vault.laterTimer, '다시 해 볼 때를 잡아 둠');
  const read = [];
  a.hooks.before = (m, p) => { read.push(p); };
  await a.vault.sync();
  assert.deepEqual(versions(w, room, b), [1]);
  // 아무도 줄 수 없는 번호가 남아 열려 있는 초대: 요청이 없으면 상대의 열쇠를 되풀이해 읽지 않아요.
  a.vault.trust.left[`r:${room}`][`in:${b.user.id}`] = 3;
  await a.vault.sync();
  read.length = 0;
  await a.vault.sync();
  assert.deepEqual(read.filter((p) => p.startsWith('/api/keys/') && p !== '/api/keys/trust' && p !== '/api/keys/pins'), []);
});

test('승인해도 건넬 수 없는 번호(서버에 내 몫의 줄이 없음)는 화면에 묻지 않는다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, c, d]);
  await round([a, b, c, d]);
  await kick(w, a, room, d);
  await round([b, a, c]); // 2번은 B 가 만들어서, A 는 C 를 1번까지만 확인했어요
  for (const x of [a, c]) w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 2').run(room, x.user.id);
  a.hooks.before = (m, p) => { if (p === '/api/keys/requests') throw new Error('offline'); };
  const next = await again(w, c); // C 는 2번을 다시 요청해요
  await round([next, a]);
  assert.equal(a.vault.roomKeys.get(room).has(2), true);
  assert.deepEqual(a.vault.pendingAsks().filter((q) => q.kind === 'room'), []);
  await round([b, next]);
  assert.deepEqual(versions(w, room, c), [1, 2]);
});

// 초대 없이 서버에서 끼워진 사람(c)을 a 가 승인했는데 건네기가 실패해, 승인이 남아 있는 상태
async function heldApproval(t) {
  const { w, list: [a, b, c] } = await people(t), room = await make(a, [b]);
  await round([a, b]);
  putBack(w, room, c);
  noGrant(a);
  await round([c, a]);
  assert.deepEqual(asked(a, c), [room]);
  a.vault.answer(a.asks.at(-1).id, 'grant');
  await a.vault.sync().catch(() => {});
  const kept = () => [...a.vault.asks.values()].filter((x) => x.decision === 'grant').length;
  assert.deepEqual([kept(), versions(w, room, c)], [1, []], '승인이 남아 있음');
  return { w, room, a, b, c, kept };
}

test('건네지 못하고 남은 승인은 그 요청이 사라지면 함께 지운다: 나갔다가 초대 없이 돌아온 사람에게 다시 묻는다', async (t) => {
  const { w, room, a, c, kept } = await heldApproval(t);
  w.db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(room, c.user.id);
  w.db.prepare('DELETE FROM key_requests WHERE user_id = ?').run(c.user.id);
  await round([a]);
  assert.equal(kept(), 0);
  putBack(w, room, c);
  unblock(a);
  await round([c, a]);
  assert.deepEqual([asked(a, c), versions(w, room, c)], [[room, room], []]);
});

test('건네지 못하고 남은 승인은 승인할 때 있던 번호까지만 쓰고, 그 뒤에 생긴 번호는 다시 묻는다', async (t) => {
  const { w, room, a, c } = await heldApproval(t);
  stale(w, room);
  await round([a]); // 그사이 새 번호가 생김
  assert.equal(w.db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(room).key_version, 2);
  assert.deepEqual(versions(w, room, c), []);
  unblock(a);
  await round([a]);
  assert.deepEqual([asked(a, c), versions(w, room, c)], [[room, room], [1]]);
  a.vault.answer(a.vault.pendingAsks().find((x) => x.kind === 'room').id, 'grant');
  await round([a, c]);
  assert.deepEqual([versions(w, room, c), asked(a, c).length], [[1, 2], 2]);
});

test('열쇠를 못 실은 초대: 건네기 전에 나갔거나 사람이 거절했으면 건네지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b]);
  await round([a, b]);
  a.hooks.before = (m, p) => { if (p === '/api/keys/grants' || p.startsWith('/api/keys/users')) throw new Error('offline'); };
  await invite(a, room, c);
  await a.vault.sync();
  await leave(c, room);
  await a.vault.sync(); // 나간 것을 봐요
  unblock(a);
  putBack(w, room, c);
  await round([c, a]);
  assert.deepEqual(versions(w, room, c), []);
  assert.deepEqual(asked(a, c), [room]);
  // 물음에 거절한 뒤에는 조용해요. 그래도 직접 다시 초대하면 열려요.
  a.vault.answer(a.asks.at(-1).id, 'deny');
  await round([a, c]);
  assert.deepEqual(versions(w, room, c), []);
  await leave(c, room);
  await a.vault.sync();
  blockKeys(a);
  await invite(a, room, c);
  unblock(a);
  await round([a, c]);
  assert.equal(c.vault.roomState(room), 'ready');
  assert.deepEqual(a.vault.deniedAsks(), []);
});

test('열쇠를 못 실은 초대: 나간 것을 본 그 맞추기에서 새 번호를 만드는 사이에 되살아나도 새 번호를 주지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b]);
  await round([a, b]);
  blockKeys(a);
  await invite(a, room, c);
  unblock(a);
  await kick(w, a, room, c);
  // A 가 구성원 목록(C 없음)을 읽은 바로 뒤, 새 번호를 만들기 전에 서버가 C 를 다시 끼워요.
  let once = true;
  a.hooks.after = (m, p, out) => { if (once && p === '/api/keys?people=0') { once = false; putBack(w, room, c); } return out; };
  await a.vault.sync();
  delete a.hooks.after;
  await round([a, c, b, a]);
  assert.equal(once, false);
  assert.deepEqual(versions(w, room, c), []);
  assert.deepEqual([...new Set(asked(a, c))], [room]);
});

test('워크스페이스에 넣을 때 열쇠를 못 실어도 넣은 앱이 이어서 건넨다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const at = new Date().toISOString();
  const id = Number(w.db.prepare("INSERT INTO spaces (name, description, created_by, created_at) VALUES ('팀', '', ?, ?)").run(a.user.id, at).lastInsertRowid);
  w.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 1, ?)').run(id, a.user.id, at);
  await a.vault.sync();
  await a.req('POST', `/api/spaces/${id}/members`, { userId: b.user.id });
  await round([a, b]);
  blockKeys(a);
  await a.req('POST', `/api/spaces/${id}/members`, { userId: c.user.id });
  unblock(a);
  await round([a, c, b]);
  assert.equal(c.vault.spaceKeys.get(id)?.size, 1);
  assert.deepEqual([...a.asks, ...b.asks].filter((x) => x.kind === 'space' && x.targetId === id), []);
});

test('새 채널·다이렉트 메시지: 초대받은 앱이 먼저 맞춰도 만든 앱을 기다리고, 아무도 묻지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  for (const dm of [false, true]) {
    // A 의 앱이 만들었지만 아직 열쇠를 만들지 못한 사이예요(afterApi 전).
    const body = dm ? { userId: b.user.id } : { title: '새 채널', invite: [{ userId: b.user.id }, { userId: c.user.id }] }, path = dm ? '/api/dm' : '/api/rooms';
    const out = await a.api('POST', path, body), room = out.room.id;
    await round([b, c], 1);
    assert.equal(w.db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(room).v, 0);
    await a.vault.afterApi('POST', path, body, out);
    await round([b, c, a]);
    await write(b, room, '안녕하세요');
    for (const x of dm ? [a, b] : [a, b, c]) assert.deepEqual(await chat(x, room), ['안녕하세요']);
  }
  assert.deepEqual([a, b, c].flatMap((x) => x.asks.filter((q) => q.kind === 'room')), []);
});

test('새 채널: 만든 앱이 만들자마자 꺼져도 다시 켜면 넣은 사람 모두에게 열리고, 돌아오지 않으면 초대받은 앱이 만든다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  a.hooks.before = (m, p) => { if (p.startsWith('/api/keys')) throw new Error('offline'); };
  const room = await make(a, [b, c]);
  const next = await again(w, a);
  await round([next, b, c]);
  assert.deepEqual([next, b, c].map((x) => x.vault.roomState(room)), ['ready', 'ready', 'ready']);
  assert.deepEqual([next, b, c].flatMap((x) => x.asks.filter((q) => q.kind === 'room')), []);
  // 돌아오지 않는 경우: 15초가 지나면 초대받은 앱이 만들어 대화가 열려요.
  const alone = (await next.api('POST', '/api/rooms', { title: '혼자', invite: [{ userId: b.user.id }] })).room.id;
  next.off();
  await b.vault.sync();
  assert.equal(b.vault.roomState(alone), 'waiting');
  w.later(15_001);
  await b.vault.sync();
  assert.equal(b.vault.roomState(alone), 'ready');
});

test('옛 앱이 기억을 다시 써도 느슨해지지 않는다: 나간 번호를 올리면 더 엄격해지고, 초대 칸이 사라지면 묻는다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, c, d]), tk = `r:${room}`, id = c.user.id;
  await round([a, b, c, d]);
  await leave(c, room);
  await round([a, b]);
  assert.equal(a.vault.rooms.get(room).version, 2);
  assert.equal(a.vault.trust.left[tk][id], 1, '나가기 전에 받았을 수 있는 것은 1번까지예요');
  await invite(b, room, c);
  await round([c, b]);
  a.vault.trust.left[tk][id] = 2; // 옛 앱은 나간 것을 본 때의 번호를 적어요
  await leave(d, room);
  await round([a]);
  assert.deepEqual(versions(w, room, c), [1, 2], '3은 저절로 가지 않아요');
  await round([c, a]);
  assert.deepEqual(asked(a, c), [room]);
  // 초대 칸이 사라짐
  const other = await make(a, [b]);
  blockKeys(a);
  await invite(a, other, c);
  await a.vault.sync().catch(() => {});
  unblock(a);
  delete a.vault.trust.left[`r:${other}`];
  await round([a, c, a]);
  assert.deepEqual(versions(w, other, c), []);
  assert.ok(asked(a, c).includes(other));
});

// ---------- 내보낸 사람이 서버에서만 되살아났을 때(docs/e2ee-design.md 7절)
const stale = (w, room) => w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
const noMake = (c) => { c.hooks.before = (m, p) => { if (m === 'POST' && /rooms\/\d+\/keys$/.test(p)) throw new Error('offline'); }; }; // 새 번호 만들기만 막아요
const noGrant = (c) => { c.hooks.before = (m, p) => { if (p === '/api/keys/grants' || p.startsWith('/api/keys/users')) throw new Error('offline'); }; }; // 열쇠를 싣고 건네는 것만 막아요
const told = (...list) => { for (const c of list) c.vault.onServerMessage({ type: 'keys.changed' }); }; // 열쇠 상태가 바뀌면 서버가 켜진 앱에 알려요
const holds = (c, room) => [...(c.vault.roomKeys.get(room)?.keys() || [])].sort();

// 되살아난 사람이 만든 번호 자체는 받아요: 정상으로 돌아온 사람과 가리지 못해, 막으면 정상인 사람이 창도 없이 멈춰요(7절의 한계).
test('내보낸 사람이 서버에서 되살아나 스스로 새 번호를 만들어도, 나간 것을 본 앱은 그 사람을 믿지 않아 다음 번호를 주지 않는다', async (t) => {
  for (const early of [false, true]) { // early: A 와 B 가 새 번호를 만들기 전
    const { w, list: [a, b, c] } = await people(t);
    const room = await make(a, [b, c]);
    await write(a, room, '처음 글');
    await round([a, b, c]);
    const old = rowsOf(w, room, c), top = early ? 2 : 3;
    if (early) { noMake(a); noMake(b); }
    await kick(w, a, room, c);
    await round([a, b]);
    putBack(w, room, c, old);
    stale(w, room);
    await round([c], 1);
    assert.deepEqual(w.db.prepare('SELECT DISTINCT created_by AS g FROM room_keys WHERE room_id = ? AND version = ?').all(room, top).map((r) => r.g), [c.user.id], 'C 의 앱이 새 번호를 만들었어요');
    unblock(a); unblock(b);
    await round([a, b]);
    for (const x of [a, b]) {
      assert.deepEqual([holds(x, room).includes(top), x.vault.roomState(room)], [true, 'ready'], `early ${early}`);
      assert.ok(!(x.vault.trust.holders[`r:${room}`][c.user.id] >= top), 'C 를 열쇠를 가진 사람으로 적지 않아요(C 가 스스로 만든 확인값이 있어도)');
    }
    // 다음 번호는 C 에게 가지 않고, 남은 사람끼리는 이어져요.
    stale(w, room);
    await round([a, b]);
    await write(a, room, '우리끼리');
    assert.ok((await chat(b, room)).includes('우리끼리'));
    assert.ok(!versions(w, room, c).includes(top + 1));
    assert.deepEqual(holds(c, room).includes(top + 1), false);
  }
});

test('나갔다가 정상으로 돌아온 사람이 만든 번호는, 나간 것만 본 앱도 바로 받는다', async (t) => {
  for (const how of ['alone', 'signed', 'carried', 'later']) {
    const { w, list: [b, a, x, d, e] } = await people(t, ['owner', 'mate', 'third', 'fourth', 'fifth']);
    const room = await make(b, [a, x, d]);
    await write(b, room, '처음 글');
    await round([b, a, x, d]);
    // X 가 나갔다가 새 번호를 만들기 전에 돌아와요. A 는 나간 것만 봤어요.
    noMake(a); noMake(b);
    await leave(x, room);
    await round([a, b], 1);
    await invite(b, room, x);
    await x.vault.sync(); // 2번은 X 가 만들어요
    unblock(b);
    await round([b]);
    if (how === 'carried') { await leave(d, room); await round([b, x]); } // 3번은 B 가 2번을 이어 만들어요
    if (how === 'signed') await invite(b, room, e); // 2번을 B 도 E 에게 건넸어요
    if (how === 'later') { // 3번도 X 가 만들고, B 가 건넨 줄은 3번만 남아 있어요
      await leave(d, room);
      await round([x, b]);
      await invite(b, room, e);
      w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ? AND version < 3').run(room, e.user.id);
    }
    unblock(a);
    await round([a]);
    assert.deepEqual(holds(a, room), ['alone', 'signed'].includes(how) ? [1, 2] : [1, 2, 3], how);
    await write(x, room, '돌아왔어요');
    assert.deepEqual(await chat(a, room), ['처음 글', '돌아왔어요'], how);
    assert.deepEqual([a, b, x].flatMap((q) => [asked(q, a), asked(q, x)]).flat(), [], how);
  }
});

test('열쇠를 못 실은 초대: 초대한 앱이 보지 못한 사이에 내보내졌다가 서버에서 되살아난 사람에게는 건네지 않는다', async (t) => {
  // 꺼짐: 초대한 앱이 꺼진 사이 / 옛 기억: 새 기기에서 서버가 예전 기억을 돌려줌 / 뒤처진 기기: 둘째 기기가 꺼져 있었고 서버가 새 기억을 숨김
  for (const how of ['꺼짐', '옛 기억', '뒤처진 기기']) {
    const { w, list: [a, b, c] } = await people(t);
    const room = await make(b, [a]);
    await write(b, room, '예전 글');
    await round([b, a]);
    noGrant(a);
    await invite(a, room, c);
    const kept = w.db.prepare('SELECT * FROM key_trust WHERE user_id = ?').get(a.user.id);
    let local = a.local;
    if (how === '꺼짐') a.off();
    if (how === '옛 기억') local = memory();
    if (how === '뒤처진 기기') { // 그때까지의 기억을 가진 기기
      local = memory();
      const phone = w.device(local);
      noGrant(phone);
      await phone.start(await account.login(phone.api, { email: a.email, password: OLD }, N));
      phone.off();
    }
    unblock(a);
    await kick(w, b, room, c);
    await round(how === '꺼짐' ? [b] : [b, a]);
    if (how !== '꺼짐') { a.off(); w.db.prepare('UPDATE key_trust SET version = ?, blob = ? WHERE user_id = ?').run(kept.version, kept.blob, a.user.id); }
    await write(b, room, '내보낸 뒤 글');
    putBack(w, room, c);
    const next = await again(w, a, local);
    await round([next, c]);
    assert.deepEqual(versions(w, room, c), [], how);
    assert.deepEqual(asked(next, c), [room], how); // 사람에게 물어요
    // 그 뒤 나간 것을 본 B 가 만드는 번호도 가지 않아요.
    stale(w, room);
    await round([b, next, c]);
    assert.deepEqual(versions(w, room, c), [], how);
  }
});

test('열쇠를 못 실은 초대: 초대할 때 서버가 번호를 부풀렸어도, 그 뒤에 내보내졌다가 되살아난 사람에게 이어 가지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(b, [a]);
  await write(b, room, '예전 글');
  await round([b, a]);
  a.hooks.after = (m, p, out) => {
    if (p.startsWith('/api/keys?')) for (const r of out.rooms) if (r.roomId === room) r.version = 50;
    if (p === '/api/keys/grants') out.missing = [50];
    return out;
  };
  await a.vault.sync();
  await invite(a, room, c);
  await round([a], 1);
  const iv = a.vault.trust.left[`r:${room}`][`iv:${c.user.id}`];
  delete a.hooks.after;
  a.off();
  const old = rowsOf(w, room, c);
  await kick(w, b, room, c);
  await round([b]); // 2번
  putBack(w, room, c, old);
  b.off();
  const a2 = await again(w, a);
  await round([a2, c]);
  assert.ok(!(iv > 0) || iv > 5, `부풀린 값이 적혔어요 ${iv}`);
  assert.deepEqual(versions(w, room, c).includes(2), false);
});

test('나갔다 돌아온 사람이 다시 초대한 사람은, 그 사람이 나간 것을 봤어도 막히지 않고 바로 연다', async (t) => {
  const { list: [a, b, c] } = await people(t);
  const room = await make(a, [b]);
  await write(a, room, '하나');
  await round([a, b]);
  await invite(b, room, c);
  await round([c, a, b]);
  await leave(b, room);
  await round([a, c]); // C 도 B 가 나간 것을 봤어요
  await leave(c, room);
  await round([a]);
  await write(a, room, '둘');
  await invite(a, room, b);
  await round([b, a]);
  await invite(b, room, c);
  await round([c], 1);
  assert.deepEqual([await chat(c, room), c.vault.roomState(room)], [['하나', '둘'], 'ready']);
  await write(c, room, '셋');
  await round([a, b, c]);
  assert.deepEqual([await chat(a, room), [a, b, c].flatMap((x) => x.asks.filter((q) => q.kind === 'room'))], [['하나', '둘', '셋'], []]);
});

test('열쇠를 못 실은 초대: 바꿔야 하는 동안 초대한 앱이 꺼졌다 켜지면, 상태가 그대로여도 이어 가지 않는다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(b, [a, d]);
  await write(b, room, '예전 글');
  await round([b, a, d]);
  noMake(b);
  a.hooks.before = (m, p) => { if (p === '/api/keys/grants' || p.startsWith('/api/keys/users') || (m === 'POST' && /rooms\/\d+\/keys$/.test(p))) throw new Error('offline'); };
  await leave(d, room); // 바꿔야 함
  await round([a, b], 1);
  await invite(a, room, c);
  a.off();
  await kick(w, b, room, c); // 번호도 "바꿔야 함"도 그대로예요
  putBack(w, room, c);
  const next = await again(w, a);
  await round([next, c]);
  assert.deepEqual(versions(w, room, c), []);
});

test('열쇠를 못 실은 초대: 초대한 앱이 켜진 채 다른 사람이 나간 것을 봤으면 묻지 않고 건넨다', async (t) => {
  // 알림: 서버가 알려 줘서 그사이 두 번 바뀐 것을 한 번에 봄 / 목록: 알림은 놓쳤지만 다른 사람이 목록에서 빠진 것을 봄
  for (const how of ['알림', '목록']) {
    const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
    const room = await make(b, [a, d]);
    await write(b, room, '예전 글');
    await round([b, a, d]);
    noGrant(a);
    await invite(a, room, c);
    await a.vault.sync().catch(() => {});
    await leave(d, room);
    await round([b], 1); // 2번
    if (how === '알림') { stale(w, room); await round([b], 1); told(a); }
    unblock(a);
    await round([a, c, b]);
    assert.deepEqual(await chat(c, room), ['예전 글'], how);
    assert.deepEqual([a, b].flatMap((x) => asked(x, c)), [], how);
  }
});

test('열쇠를 못 실은 초대: 연결이 끊긴 사이에 번호가 바뀌었는데 누가 나갔는지 보지 못했으면 묻고, 다시 초대하면 바로 열린다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(b, [a]);
  await write(b, room, '예전 글');
  await round([b, a]);
  noGrant(a);
  await invite(a, room, c);
  await a.vault.sync().catch(() => {});
  await kick(w, b, room, c);
  await round([b], 1);
  putBack(w, room, c);
  told(a);
  a.vault.onServerMessage({ type: 'hello' }); // 끊겼다 다시 연결됨
  unblock(a);
  await round([a, c]);
  assert.deepEqual(versions(w, room, c), []);
  assert.deepEqual([...new Set(asked(a, c))], [room]);
  await kick(w, a, room, c);
  await round([a, b]);
  await invite(a, room, c);
  await round([c]);
  assert.equal(c.vault.roomState(room), 'ready');
});

test('열쇠를 실은 보통 초대는 그 뒤 초대한 앱이 꺼진 사이에 누가 나가도 절대 묻지 않는다', async (t) => {
  const { w, list: [a, b, c, d, e] } = await people(t, ['owner', 'mate', 'third', 'fourth', 'fifth']);
  const room = await make(b, [a, d, e]);
  await write(b, room, '예전 글');
  await round([b, a, d, e]);
  await invite(a, room, c);
  assert.equal(a.vault.trust.left[`r:${room}`]?.[`in:${c.user.id}`], undefined, '끝나지 않은 초대로 남지 않아요');
  a.off();
  await round([b, c]);
  await leave(d, room);
  await round([b, c]); // 2번
  const next = await again(w, a);
  await leave(e, room);
  await round([next, b, c]); // 3번
  await write(next, room, '새 글');
  assert.deepEqual(await chat(c, room), ['예전 글', '새 글']);
  assert.deepEqual(versions(w, room, c), [1, 2, 3]);
  assert.deepEqual([a, next, b].flatMap((x) => asked(x, c)), []);
});

test('다이렉트 메시지: 상대가 회사 전용으로 제한됐다가 다시 열려도 끊기거나 묻지 않고, 제한된 동안 상대의 이름과 사진은 주지 않는다', async (t) => {
  const w = await world(t, { publicEmailDomains: [] });
  const [a, c, lead] = [await w.signup('owner'), await w.signup('mate'), await w.signup('lead')], db = w.db, at = new Date().toISOString();
  db.prepare("UPDATE users SET email = 'owner@other.com' WHERE id = ?").run(a.user.id);
  db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(lead.user.id);
  db.prepare('UPDATE users SET is_admin = 0, org_admin = 0 WHERE id = ?').run(c.user.id);
  const home = Number(db.prepare("INSERT INTO spaces (name, description, created_by, created_at, org) VALUES ('회사', '', ?, ?, 'example.com')").run(lead.user.id, at).lastInsertRowid);
  db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 1, ?)').run(home, lead.user.id, at);
  db.prepare("INSERT INTO org_settings (domain, auto_approve, updated_at, updated_by, home_space) VALUES ('example.com', 0, ?, ?, ?)").run(at, lead.user.id, home);
  await round([a, c, lead]);
  const dm = (await a.req('POST', '/api/dm', { userId: c.user.id })).room.id;
  await write(a, dm, '글');
  await round([a, c]);
  const scope = (companyOnly) => lead.api('PATCH', `/api/org/users/${c.user.id}/scope`, { companyOnly });
  await scope(true);
  await round([a, c, lead]);
  // 남는 것은 상대의 번호뿐이에요.
  const data = await a.api('GET', '/api/keys?people=0'), whole = await a.api('GET', '/api/keys'), people_ = await a.api('GET', '/api/keys/people');
  assert.deepEqual(data.rooms.find((r) => r.roomId === dm).members.sort(), [a.user.id, c.user.id].sort());
  for (const out of [data.peopleNeeded, whole.people, people_]) assert.ok(!JSON.stringify(out ?? '').includes(c.user.publicKey || '"mate"') && !JSON.stringify(out ?? '').includes('"mate"'));
  await scope(false);
  await round([a, c, lead]);
  stale(w, dm);
  await round([a, c, a]);
  assert.deepEqual(versions(w, dm, c), [1, 2]);
  assert.deepEqual([asked(a, c), asked(c, a)], [[], []]);
  assert.deepEqual(await chat(c, dm), ['글']);
});

test('거절한 상대의 다이렉트 메시지를 앱을 켜자마자 열어도 거절이 풀리지 않는다', async (t) => {
  const { w, list: [a, , c] } = await people(t);
  const dm = (await a.req('POST', '/api/dm', { userId: c.user.id })).room.id;
  await write(a, dm, '둘의 글');
  await round([a, c]);
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(dm, c.user.id);
  const c2 = await again(w, c);
  await round([c2, a], 1);
  a.vault.answer(a.vault.pendingAsks().find((q) => q.targetId === dm && q.kind === 'room').id, 'deny');
  await round([a, c2]);
  assert.equal(a.vault.deniedAsks().length, 1);
  // 열쇠 읽기가 늦어 기억을 아직 못 읽은 사이에 그 대화를 열어요.
  a.off();
  const next = w.device(a.local);
  blockKeys(next);
  await next.start(await account.login(next.api, { email: a.email, password: OLD }, N)).catch(() => {});
  await next.req('POST', '/api/dm', { userId: c.user.id }).catch(() => {});
  unblock(next);
  await round([next, c2, next]);
  assert.deepEqual(versions(w, dm, c), []);
  assert.equal(next.vault.deniedAsks().length, 1);
});

test('새 채널을 만들었다는 답에 이미 있던 방의 번호가 와도, 그 방에 끼워 넣은 사람에게 열쇠를 주지 않는다', async (t) => {
  const { w, list: [a, b, m] } = await people(t);
  const secret = await make(b, [a]);
  await write(b, secret, '중요한 글');
  await round([b, a]);
  a.off();
  const next = w.device(a.local);
  blockKeys(next);
  await next.start(await account.login(next.api, { email: a.email, password: OLD }, N)).catch(() => {});
  await next.vault.afterApi('POST', '/api/rooms', { title: '점심', invite: [{ userId: m.user.id }] }, { room: { id: secret } }).catch(() => {});
  unblock(next);
  putBack(w, secret, m);
  await round([m, next]);
  assert.deepEqual(versions(w, secret, m), []);
  stale(w, secret);
  await round([next, m]);
  assert.deepEqual(versions(w, secret, m), []);
});

test('서버가 번호를 상한까지 부풀려도 나간 표시가 지워지지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b, c]), tk = `r:${room}`;
  await round([a, b, c]);
  await kick(w, a, room, c);
  noMake(a);
  a.hooks.after = (m, p, out) => { if (p.startsWith('/api/keys?')) for (const r of out.rooms) if (r.roomId === room) { r.version = 100000; r.stale = true; } return out; };
  await a.vault.sync();
  delete a.hooks.after;
  unblock(a);
  await round([a, b], 1);
  await invite(a, room, c);
  await round([a, c], 1);
  const old = rowsOf(w, room, c), had = versions(w, room, c);
  await kick(w, a, room, c);
  await round([a], 1);
  assert.equal(a.vault.trust.left[tk][c.user.id], 100000);
  a.off();
  putBack(w, room, c, old);
  const next = await again(w, a);
  assert.equal(next.vault.trust.left[tk][c.user.id], 100000);
  stale(w, room);
  await round([next, c]);
  assert.deepEqual(versions(w, room, c), had);
});

test('가입 승인이 되면 전체 워크스페이스에 건넨 것만 적는다(전에 실패한 다른 워크스페이스 추가는 적지 않음)', async (t) => {
  const { w, list: [a, , c] } = await people(t), at = new Date().toISOString();
  const id = Number(w.db.prepare("INSERT INTO spaces (name, description, created_by, created_at) VALUES ('팀', '', ?, ?)").run(a.user.id, at).lastInsertRowid);
  w.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 1, ?)').run(id, a.user.id, at);
  await a.vault.sync();
  const home = [...a.vault.spaces].find(([, s]) => s.isDefault)[0], no = (path) => { a.hooks.before = (m, p) => { if (m === 'POST' && p === path) throw Object.assign(new Error('no'), { status: 403 }); }; };
  no(`/api/spaces/${id}/members`);
  await a.req('POST', `/api/spaces/${id}/members`, { userId: c.user.id }).catch(() => {});
  delete a.vault.trust.holders[`s:${home}`]?.[c.user.id];
  unblock(a);
  const body = { status: 'active' }, path = `/api/admin/users/${c.user.id}`;
  await a.vault.beforeApi('POST', path, body);
  await a.vault.afterApi('POST', path, body, {});
  assert.equal(a.vault.trust.holders[`s:${id}`]?.[c.user.id], undefined);
  assert.equal(a.vault.trust.holders[`s:${home}`]?.[c.user.id], a.vault.spaces.get(home).version);
});

// ---------- 나간 표시와 초대를 적는 자리(한 줄만 달라져도 새거나 끊기는 곳)
test('바꿔야 하는 채로 나간 것을 처음 봤으면 지금 번호까지를 나가기 전의 것으로 친다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, c, d]);
  await round([a, b, c, d]);
  await leave(d, room);
  await round([b, c]); // 2번을 C 도 받았는데, A 는 아직 1번까지만 봤어요
  const old = rowsOf(w, room, c);
  noMake(a);
  await leave(c, room);
  await a.vault.sync();
  assert.equal(a.vault.trust.left[`r:${room}`][c.user.id], 2);
  putBack(w, room, c, old);
  unblock(a);
  await round([a, c]);
  assert.equal(a.vault.rooms.get(room).version, 3);
  assert.deepEqual(versions(w, room, c), [1, 2]);
});

test('다시 초대된 것을 봐 둔 사람은, 초대한 사람이 나간 뒤에 내가 만드는 번호에서 빠지지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b, c]);
  await write(a, room, '처음 글');
  await round([a, b, c]);
  await leave(c, room);
  await round([a, b]); // 2번
  await invite(b, room, c);
  await round([c, b, a], 1); // A 가 B 가 서명한 C 의 줄을 봐요
  await leave(b, room);
  await round([a, c]); // 3번은 A 가 만들어요
  assert.deepEqual(versions(w, room, c), [1, 2, 3]);
  assert.deepEqual(asked(a, c), []);
});

test('초대하기 전에 시작한 읽기의 늦은 답에 새 사람이 없어도, 나간 것으로 적거나 초대를 끝내지 않는다', async (t) => {
  for (const full of [true, false]) { // full: 열쇠를 실은 초대인지
    const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
    const room = await make(a, [b, d]);
    await write(a, room, '예전 글');
    await round([a, b, d]);
    // 초대 요청이 나가기 바로 전에 읽기를 시작해, 그 답(C 없음)은 초대가 끝난 뒤에 와요.
    let go, reading, held = false;
    const gate = new Promise((r) => { go = r; }), tick = () => new Promise((r) => setTimeout(r, 1));
    a.hooks.before = async (m, p) => {
      if (!full && (p === '/api/keys/grants' || p.startsWith('/api/keys/users'))) throw new Error('offline');
      if (m !== 'POST' || !p.endsWith('/members')) return;
      a.hooks.after = async (m2, p2, out) => { if (p2.startsWith('/api/keys?') && !held) { held = true; await gate; } return out; };
      reading = a.vault.sync();
      while (!held) await tick();
    };
    const inviting = invite(a, room, c);
    while (!a.vault.addedAt.has(`r:${room}|${c.user.id}`)) await tick();
    go();
    await reading;
    unblock(a);
    await inviting;
    delete a.hooks.after;
    assert.equal(a.vault.trust.left[`r:${room}`]?.[c.user.id], undefined);
    await round([a, c]);
    await leave(d, room);
    await round([a, c]);
    assert.deepEqual(versions(w, room, c), [1, 2], `full ${full}`);
    assert.deepEqual(await chat(c, room), ['예전 글']);
    assert.deepEqual(asked(a, c), []);
  }
});

test('거절된 초대는 건넨 것으로 적지 않아, 나중에 다른 사람이 초대해도 새 번호에서 빠지지 않는다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, d]);
  await round([a, b, d]);
  a.hooks.before = (m, p) => { if (m === 'POST' && p.endsWith('/members')) throw Object.assign(new Error('no'), { status: 403 }); };
  await invite(a, room, c).catch(() => {});
  unblock(a);
  await round([a]);
  assert.equal(a.vault.trust.holders[`r:${room}`]?.[c.user.id], undefined);
  await invite(b, room, c);
  await leave(d, room);
  await round([a, b, c]); // 2번은 A 가 만들어요
  assert.deepEqual(versions(w, room, c), [1, 2]);
  assert.deepEqual([a, b].flatMap((x) => asked(x, c)), []);
});

test('다시 넣은 사람이 같은 번호에서 또 나가면, 되살아나도 다음 번호를 주지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b, c]);
  await round([a, b, c]);
  noMake(a); noMake(c);
  await kick(w, a, room, c);
  await round([a], 1);
  await invite(a, room, c);
  await round([a, c], 1);
  const old = rowsOf(w, room, c);
  await kick(w, a, room, c); // 번호는 그대로 1번이에요
  await round([a], 1);
  putBack(w, room, c, old);
  unblock(a); unblock(c);
  await round([a, c]);
  assert.equal(a.vault.rooms.get(room).version, 2);
  assert.deepEqual(versions(w, room, c), [1]);
});

test('열쇠를 못 실은 초대가 열려 있어도, 사람이 그 뒤에 거절했으면 건네지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const room = await make(a, [b]);
  await round([a, b]);
  noGrant(a);
  await invite(a, room, c);
  await round([c]);
  a.hooks.before = (m, p) => { if (p === '/api/keys/grants') throw new Error('offline'); };
  // 내 다른 기기에서 거절한 것이 합쳐진 때예요.
  const denyId = `grant:room:${room}:${c.user.id}:${e2ee.sha256Hex(`${c.vault.me.publicKey}|${c.vault.me.signPublicKey}`).slice(0, 16)}`;
  a.vault.trust.denied[denyId] = 1;
  unblock(a);
  await round([a, c]);
  assert.deepEqual(versions(w, room, c), []);
  assert.ok(a.vault.trust.denied[denyId]);
});

// 정상인 사람을 묻지 않기: 아무도 나가지 않은 동안 함께 있는 구성원을 미리 확인해 둬요(#lookAround).
const knows = (c, who, room) => c.vault.trust.holders[`r:${room}`]?.[who.user.id] || 0;
const heldRow = (w, room, who, version = 1e9) => w.db.prepare('SELECT held FROM room_keys WHERE room_id = ? AND user_id = ? AND version <= ? ORDER BY version DESC LIMIT 1').get(room, who.user.id, version)?.held;
const setStale = (w, room) => w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);

test('갓 들어온 사람의 앱이 새 번호를 만들어도 아무도 빠지지 않고, 아무에게도 묻지 않는다', async (t) => {
  const { w, list } = await people(t, ['owner', 'mate', 'third', 'fourth', 'fifth']), [a, b, c, d, e] = list;
  const room = await make(a, [b, e]);
  await round([a, b, e]);
  await invite(b, room, c);
  await round([c, a, b, e]);
  await invite(c, room, d); // D 를 아는 것은 C 뿐이고, D 는 C 말고는 아무도 몰라요
  await round([d, c, b, a, e]);
  await leave(e, room);
  await round([d, a, b, c]); // 2번은 D 가 만들어요
  assert.deepEqual(w.db.prepare('SELECT DISTINCT created_by AS by FROM room_keys WHERE room_id = ? AND version = 2').all(room).map((r) => r.by), [d.user.id]);
  await write(d, room, '새 번호 글');
  for (const x of [a, b, c, d]) assert.deepEqual([(await chat(x, room)).at(-1), x.asks.filter((q) => q.kind === 'room')], ['새 번호 글', []]);
});

test('초대한 사람이 나가도, 그 사람이 초대한 구성원은 다음 번호에서 빠지지 않고 묻지도 않는다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b]);
  await round([a, b]);
  await invite(b, room, c);
  await invite(b, room, d);
  await round([c, d, a]); // B 가 나가기 전에 A 의 앱이 한 번 맞췄어요
  await leave(b, room);
  await round([a, c, d]); // 2번은 A 가 만들어요
  assert.deepEqual([versions(w, room, c), versions(w, room, d)], [[1, 2], [1, 2]]);
  assert.deepEqual([a, c, d].flatMap((x) => x.asks.filter((q) => q.kind === 'room')), []);
});

test('구성원이 많아 나눠서 확인해도, 차례로 이어진 초대를 끝까지 따라가 모두 확인한다', async (t) => {
  const { w, list } = await people(t, Array.from({ length: 26 }, (_, i) => `p${i}`)), last = list[0], line = list.slice(1).reverse();
  const room = await make(line[0], [line[1]]);
  for (let i = 1; i < line.length; i += 1) { await line[i].vault.sync(); await invite(line[i], room, line[i + 1] || last); } // 저마다 다음 사람 하나만 초대해요
  // 서버가 나중에 초대된 사람부터 줘도 같아요
  last.hooks.after = (m, p, json) => { if (p.includes('/keys/members')) json.members.reverse(); };
  await last.vault.sync();
  assert.deepEqual(line.filter((x) => !knows(last, x, room)).map((x) => x.user.id), []);
  assert.deepEqual(last.asks.filter((q) => q.kind === 'room'), []);
  assert.equal(versions(w, room, last).length, 1);
});

test('구성원이 들어왔다는 알림을 받으면 조금 뒤 그 사람 것만 읽어, 초대한 사람이 함께 있는 동안 확인해 둔다', async (t) => {
  const { list: [a, b, c] } = await people(t);
  const room = await make(a, [b]);
  await round([a, b]);
  const real = setTimeout, timers = [], paths = [];
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...more) => (/lookTimer/.test(fn) ? (timers.push([fn, ms]), { unref() {} }) : real(fn, ms, ...more)));
  const tell = (who) => a.vault.onServerMessage({ type: 'event', event: 'member.changed', roomId: room, data: { member: { userId: who.user.id } } });
  tell(b); // 이미 아는 구성원(역할이 바뀜 등)이면 읽지 않아요
  assert.equal(timers.length, 0);
  await invite(b, room, c);
  tell(c);
  assert.ok(timers.length === 1 && timers[0][1] >= 2e3 && timers[0][1] <= 10e3);
  a.hooks.before = (m, p) => { paths.push(p); };
  timers[0][0]();
  await until(() => paths.length > 1 && knows(a, c, room), '확인하고 기억을 올림'); // 안 사람으로 적은 뒤에 올려요
  assert.deepEqual(paths, [`/api/rooms/${room}/keys/members?evidence=1&who=${c.user.id}`, '/api/keys/trust']);
  assert.equal(knows(a, c, room), 1);
});

test('미리 확인은 맞추기와 따로 한 곳씩 돌고, 읽지 못하거나 그사이 바뀐 곳이 있어도 다음 곳으로 가며, 다 보면 기억에 남긴다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const rooms = [];
  for (let i = 0; i < 4; i += 1) rooms.push(await make(a, [b, c], `채널 ${i}`));
  await round([a, c]);
  b.vault.lookMs = 6e3;
  const real = setTimeout, timers = [];
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...more) => (/lookTimer/.test(fn) ? (timers.push({ fn, ms }), { unref() {} }) : real(fn, ms, ...more)));
  const reads = [];
  let blocked = 0, changed = 0;
  b.hooks.before = (m, p) => { const r = /rooms\/(\d+)\/keys\/members/.exec(p); if (r) { reads.push(Number(r[1])); if (Number(r[1]) === blocked) throw new Error('offline'); } };
  await b.vault.sync();
  assert.deepEqual(reads, [], '맞추는 동안에는 읽지 않아요');
  [blocked, changed] = [...b.vault.rooms.keys()].filter((r) => rooms.includes(r)); // 맨 먼저 볼 두 곳
  const rest = rooms.filter((r) => r !== blocked && r !== changed), stale = w.db.prepare('UPDATE rooms SET key_stale = ? WHERE id = ?');
  stale.run(1, changed);
  assert.ok(timers.length === 1 && timers[0].ms >= 6e3 && timers[0].ms <= 36e3, '켠 뒤 흩어서 시작해요');
  const had = b.vault.trustVersion, settled = () => timers.length || (reads.length >= rooms.length && b.vault.trustVersion > had); // 다 봤으면 서버가 기억을 받을 때까지
  for (let i = 0; timers.length && i < 9; i += 1) {
    const n = reads.length;
    timers.shift().fn();
    await until(settled, '한 곳을 다 보고 다음 차례를 잡음');
    assert.ok(reads.length - n <= 1, '한 번에 한 곳');
  }
  assert.deepEqual([...reads].sort((x, y) => x - y), rooms);
  assert.deepEqual([blocked, changed, ...rest].map((r) => knows(b, c, r)), [0, 0, 1, 1]);
  stale.run(0, changed);
  const kept = await again(w, b, null);
  assert.deepEqual(rest.map((r) => knows(kept, c, r)), [1, 1]);
});

test('내보내졌다가 서버에서 앞 번호의 줄만 되살아난 사람은, 갓 들어온 앱이 미리 확인해도 아는 사람이 되지 않는다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, c]);
  await round([a, b, c]);
  const old = rowsOf(w, room, c);
  await kick(w, a, room, c);
  await round([a, b]);
  putBack(w, room, c, old);
  await invite(b, room, d);
  await round([d]);
  assert.deepEqual([knows(d, a, room), knows(d, c, room)], [2, 0]);
});

test('번호의 열쇠를 안다는 확인값은 그 번호를 만든 사람의 것일 때만 통한다(베낌·다른 번호·다른 방·바뀐 공개 열쇠와 서명 열쇠·모르는 열쇠)', async (t) => {
  const { w, list: [a, b, c, m] } = await people(t, ['owner', 'mate', 'third', 'other']);
  const room = await make(a, [b, c]), key = () => a.vault.roomKeys.get(room).get(1);
  assert.ok(heldRow(w, room, a), '새 번호를 만들 때 함께 올려요');
  await round([a, b, c]);
  const about = { kind: 'room', targetId: room, version: 1, userId: m.user.id, publicKey: m.vault.me.publicKey, signPublicKey: m.vault.me.signPublicKey };
  assert.ok(e2ee.checkHoldProof(heldRow(w, room, a), key(), { ...about, userId: a.user.id, publicKey: a.vault.me.publicKey, signPublicKey: a.vault.me.signPublicKey }));
  // 서버 DB 에 쓸 수 있는 사람이 M 을 구성원으로 끼우고, M 이 스스로 서명한 줄에 확인값을 지어 붙여요.
  const wrong = e2ee.newKey(), wrapped = e2ee.sealKey(wrong, m.vault.me.publicKey, e2ee.keyContext.room(room, 1));
  const sig = e2ee.sign(m.vault.me.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 1, userId: m.user.id, publicKey: m.vault.me.publicKey, by: m.user.id, prev: 0, proof: '', wrapped }));
  const row = { ...rowsOf(w, room, a)[0], user_id: m.user.id, created_by: m.user.id, wrapped, sig };
  for (const [name, held] of [
    ['A 의 것을 베낌', heldRow(w, room, a)], ['모르는 열쇠', e2ee.holdProof(wrong, about)], ['다른 번호', e2ee.holdProof(key(), { ...about, version: 2 })],
    ['다른 방', e2ee.holdProof(key(), { ...about, targetId: room + 1 })], ['다른 공개 열쇠', e2ee.holdProof(key(), { ...about, publicKey: a.vault.me.publicKey })],
    ['다른 서명 열쇠', e2ee.holdProof(key(), { ...about, signPublicKey: a.vault.me.signPublicKey })],
    ['같은 공개 열쇠로 가입한 다른 사람', e2ee.holdProof(key(), { ...about, userId: a.user.id })], ['쓰레기', 'x'],
  ]) {
    putBack(w, room, m, [{ ...row, held }]);
    for (const x of [a, b, c]) x.vault.looked.clear();
    await round([a, b, c], 1);
    assert.deepEqual([a, b, c].map((x) => knows(x, m, room)), [0, 0, 0], name);
  }
  setStale(w, room);
  await round([b, a, c]);
  assert.deepEqual(versions(w, room, m), [1]);
});

test('서버가 번호를 만든 사람의 서명 열쇠만 바꿔 보여 주고 진짜 확인값을 붙여도, 새로 온 앱은 그 서명으로 끼운 사람을 믿지 않는다', async (t) => {
  for (const lie of [false, true]) {
    const { w, list: [a, b, n, m] } = await people(t, ['owner', 'mate', 'newbie', 'other']);
    const room = await make(a, [b]), fake = m.vault.me;
    await write(a, room, '지난 글');
    await round([a, b]);
    // N 은 A 를 처음 봐요. 서버는 N 에게만 A 의 서명 열쇠를 자기 것으로 바꿔 보여 줘요(공개 열쇠와 확인값은 진짜 그대로).
    n.vault.trust.users = {}; n.vault.pins.fp = {}; n.vault.pinKeys.clear();
    const swap = (x, id) => { if (!x || typeof x !== 'object') return; if ([x.userId, x.id, Number(id)].includes(a.user.id) && x.signPublicKey) x.signPublicKey = fake.signPublicKey; for (const [k, v] of Object.entries(x)) swap(v, k); };
    if (lie) n.hooks.after = (method, path, out) => { swap(out); return out; };
    await invite(b, room, n);
    // 그 서명 열쇠로 "A 가 M 에게 건넸다"는 줄을 만들어 M 을 끼워요.
    const wrapped = e2ee.sealKey(e2ee.newKey(), fake.publicKey, e2ee.keyContext.room(room, 1));
    const text = e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 1, userId: m.user.id, publicKey: fake.publicKey, by: a.user.id, prev: 0, proof: '', wrapped });
    putBack(w, room, m, [{ ...rowsOf(w, room, a)[0], user_id: m.user.id, wrapped, held: null, sig: e2ee.sign(fake.signKey, text) }]);
    await round([n], 2);
    assert.deepEqual([knows(n, a, room), knows(n, m, room)], [lie ? 0 : 1, 0]);
    a.off(); b.off();
    setStale(w, room);
    await round([n], 1);
    await write(n, room, '새 비밀');
    await round([m, n, m], 1);
    assert.deepEqual([n.vault.rooms.get(room).version, versions(w, room, m).includes(2), m.vault.roomKeys.get(room)?.size || 0, (await chat(m, room)).filter((x) => x !== '(잠김)')], [2, false, 0, []]);
  }
});

// 1번 열쇠를 아는 사람이 M 의 줄과 확인값을 지어, 서버 DB 로 M 을 구성원에 끼워요.
const forgeHeld = (w, room, a, m, key) => {
  const wrapped = e2ee.sealKey(key, m.vault.me.publicKey, e2ee.keyContext.room(room, 1));
  const sig = e2ee.sign(m.vault.me.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 1, userId: m.user.id, publicKey: m.vault.me.publicKey, by: m.user.id, prev: 0, proof: '', wrapped }));
  putBack(w, room, m, [{ ...rowsOf(w, room, a)[0], user_id: m.user.id, created_by: m.user.id, wrapped, sig,
    held: e2ee.holdProof(key, { kind: 'room', targetId: room, version: 1, userId: m.user.id, publicKey: m.vault.me.publicKey, signPublicKey: m.vault.me.signPublicKey }) }]);
};

test('나간 사람은 자기가 알던 번호로 확인값을 지어 다른 계정을 끼울 수 없다', async (t) => {
  const { w, list: [a, b, c, m] } = await people(t, ['owner', 'mate', 'third', 'other']);
  const room = await make(a, [b, c]);
  await round([a, b, c]);
  const key = c.vault.roomKeys.get(room).get(1);
  noMake(a); noMake(b);
  await kick(w, a, room, c);
  await round([a, b], 1); // 나간 것은 봤지만 아직 바꾸지 못했어요
  forgeHeld(w, room, a, m, key);
  const stale = w.db.prepare('UPDATE rooms SET key_stale = ? WHERE id = ?');
  await round([a, b], 1); // "바꿔야 함"인 동안
  stale.run(0, room); // 서버가 "바꿔야 함"을 지워 미리 확인하게 만들어도
  await round([a, b]);
  assert.deepEqual([knows(a, m, room), knows(b, m, room)], [0, 0]);
  unblock(a); unblock(b);
  stale.run(1, room);
  await round([a, b]);
  assert.equal(a.vault.rooms.get(room).version, 2);
  assert.deepEqual(versions(w, room, m), [1]);
});

test('나간 것을 보지 못한 앱도 "바꿔야 함"인 동안에는 확인값을 쓰지 않는다', async (t) => {
  const { w, list: [a, b, c, m] } = await people(t, ['owner', 'mate', 'third', 'other']);
  const room = await make(a, [b, c]);
  b.hooks.before = (method, p) => { if (p.includes('/keys/members')) throw new Error('offline'); }; // B 는 C 를 확인하지 못한 채 꺼졌어요
  await round([a, b, c]);
  const key = c.vault.roomKeys.get(room).get(1);
  b.off();
  noMake(a);
  await kick(w, a, room, c);
  forgeHeld(w, room, a, m, key);
  const next = w.device(b.local);
  next.email = b.email;
  noMake(next);
  await next.start(await account.login(next.api, { email: b.email, password: OLD }, N));
  await round([next], 1);
  assert.deepEqual([next.vault.trust.left[`r:${room}`]?.[c.user.id], knows(next, m, room)], [undefined, 0]);
});

test('옛 앱이 만들어 확인값이 없는 번호는 만든 사람의 새 앱이 켜지면 채우고, 그 뒤로 묻지 않는다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, [b, d]);
  w.db.prepare('UPDATE room_keys SET held = NULL WHERE room_id = ?').run(room);
  await invite(b, room, c);
  await round([c, b, d]);
  assert.equal(knows(c, a, room), 0);
  await round([a], 1);
  assert.ok(heldRow(w, room, a));
  c.vault.looked.clear(); // 10분 뒤
  await round([c]);
  assert.equal(knows(c, a, room), 1);
  await leave(d, room);
  await round([c, a, b]); // 2번은 C 가 만들어요
  assert.deepEqual([versions(w, room, a), versions(w, room, b)], [[1, 2], [1, 2]]);
  assert.deepEqual([a, b, c].flatMap((x) => x.asks.filter((q) => q.kind === 'room')), []);
});

test('확인값을 모르는 옛 서버에서도 열쇠가 멈추지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await people(t);
  const strip = (v) => { if (v && typeof v === 'object') { if (!Array.isArray(v)) { delete v.held; delete v.byHeld; } Object.values(v).forEach(strip); } return v; };
  for (const x of [a, b, c]) {
    x.hooks.after = (m, p, json) => strip(json);
    x.hooks.before = (m, p, body) => { if (p === '/api/keys/held') throw Object.assign(new Error('not found'), { status: 404 }); strip(body); };
  }
  const room = await make(a, [b]);
  await round([a, b]);
  await invite(a, room, c);
  await round([c, b, a]);
  await write(b, room, '글');
  assert.equal(heldRow(w, room, a), null);
  for (const x of [a, b, c]) assert.deepEqual([await chat(x, room), x.problems || []], [['글'], []]);
});

// 나에게 온 줄의 잠긴 값을 베껴, 건넨 사람만 M 으로 바꿔 다시 서명해요(서버 DB 에 쓸 수 있는 사람). held: M 의 줄에 적을 확인값
const resign = (w, room, n, m, row, held) => {
  putBack(w, room, m, [{ ...row, user_id: m.user.id, created_by: row.created_by, held }]);
  const publicKey = w.db.prepare('SELECT public_key AS k FROM users WHERE id = ?').get(n.user.id).k;
  const sig = e2ee.sign(m.vault.me.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: row.version, userId: n.user.id, publicKey, by: m.user.id, prev: row.prev, proof: row.proof, wrapped: row.wrapped }));
  w.db.prepare('UPDATE room_keys SET created_by = ?, sig = ? WHERE room_id = ? AND user_id = ? AND version = ?').run(m.user.id, sig, room, n.user.id, row.version);
};

test('나에게 온 줄을 베껴 다른 이름으로 다시 서명하면, 틀린 확인값은 늘 걸리고 없는 확인값은 다음 단계(heldRequired)에서 걸린다', async (t) => {
  for (const required of [false, true]) for (const how of ['없음', '건넨 사람의 것을 베낌', '다른 번호', '다른 방', '모르는 열쇠', '새로 온 번호의 줄, 없음']) {
    const { w, list: [a, b, n, m] } = await people(t, ['owner', 'mate', 'newbie', 'other']);
    const later = how.startsWith('새로'), room = await make(a, later ? [b, n] : [b]);
    await write(a, room, '글');
    await round(later ? [a, b, n] : [a, b]);
    n.off();
    if (later) { await leave(b, room); await round([a]); await write(a, room, '둘째 글'); } else await invite(a, room, n);
    const row = rowsOf(w, room, n).at(-1), about = { kind: 'room', targetId: room, version: row.version, userId: m.user.id, publicKey: m.vault.me.publicKey, signPublicKey: m.vault.me.signPublicKey };
    const key = a.vault.roomKeys.get(room).get(row.version);
    resign(w, room, n, m, row, { '건넨 사람의 것을 베낌': heldRow(w, room, a, row.version), '다른 번호': e2ee.holdProof(key, { ...about, version: row.version + 1 }), '다른 방': e2ee.holdProof(key, { ...about, targetId: room + 1 }), '모르는 열쇠': e2ee.holdProof(e2ee.newKey(), about) }[how] || null);
    const next = w.device(n.local);
    next.email = n.email;
    next.vault.heldRequired = required;
    await next.start(await account.login(next.api, { email: n.email, password: OLD }, N));
    const leaks = !required && /없음$/.test(how), name = `${required ? '다음' : '지금'} 단계, ${how}`;
    assert.equal(knows(next, m, room) > 0, leaks, name);
    assert.ok((await chat(next, room)).every((x) => x !== '(잠김)'), `열쇠는 진짜라 글은 열려요: ${name}`);
    a.off();
    setStale(w, room);
    await round([next, m, next, m], 1);
    assert.equal(m.vault.roomKeys.get(room)?.has(next.vault.rooms.get(room).version) || false, leaks, `N 이 만든 새 번호의 열쇠: ${name}`);
  }
});

test('건네는 사람은 자기 확인값을 같은 요청에 실어, 만든 사람이 아니어도 받은 사람이 바로 알아본다', async (t) => {
  const { w, list: [a, b, c, d] } = await people(t, ['owner', 'mate', 'third', 'fourth']);
  for (const x of [a, b, c, d]) x.vault.heldRequired = true;
  const room = await make(a, [b]);
  setStale(w, room);
  await round([a, b]);
  await write(b, room, '글');
  a.off();
  w.db.prepare('UPDATE room_keys SET held = NULL').run();
  for (const x of [c, d]) x.hooks.before = (m, p) => { if (p.includes('/keys/members')) throw new Error('offline'); }; // 미리 확인으로는 알 수 없게
  await invite(b, room, c); // 초대: 같은 요청에
  assert.ok(heldRow(w, room, b, 1) && heldRow(w, room, b, 2), '지난 번호의 것도 함께');
  await round([c], 1);
  assert.deepEqual([knows(c, b, room), await chat(c, room)], [2, ['글']]);
  w.db.prepare('UPDATE room_keys SET held = NULL').run();
  blockKeys(b);
  await invite(b, room, d); // 열쇠를 못 실은 초대: 나중에 건네는 요청에
  unblock(b);
  await round([d, b, d], 1);
  assert.deepEqual([knows(d, b, room), asked(b, d)], [2, []]);
});

test('빠진 확인값은 켤 때 100개씩 모아 한 번만 올리고, 옛 서버여도 멈추지 않는다', async (t) => {
  const { w, list: [a, b] } = await people(t, ['owner', 'mate']), rooms = [];
  for (let i = 0; i < 103; i += 1) rooms.push(await make(a, [b], `채널${i}`));
  await round([a, b], 1);
  const lacking = () => w.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE held IS NULL').get().n;
  assert.equal(lacking(), 0, '받은 사람도 올려요');
  w.db.prepare('UPDATE room_keys SET held = NULL').run();
  const sent = [];
  b.hooks.before = (m, p, body) => { if (p === '/api/keys/held') sent.push(body.list.length); };
  await round([b], 1);
  assert.deepEqual([sent, lacking()], [[100, 3], 103]);
  await round([b], 2);
  assert.equal(sent.length, 2, '다 채웠으면 다시 올리지 않아요');
  assert.ok(e2ee.checkHoldProof(heldRow(w, rooms[0], b), b.vault.roomKeys.get(rooms[0]).get(1), { kind: 'room', targetId: rooms[0], version: 1, userId: b.user.id, publicKey: b.vault.me.publicKey, signPublicKey: b.vault.me.signPublicKey }));
});

test('건넨 사람의 열쇠가 바뀐 것을 아직 받아들이지 않았으면, 새 열쇠로 만든 확인값을 틀린 것으로 치지 않는다', async (t) => {
  for (const required of [false, true]) {
    const { w, list: [a, b, n, m] } = await people(t, ['owner', 'mate', 'newbie', 'other']);
    const room = await make(a, [b]);
    await make(a, [n]); // N 은 A 의 열쇠를 전부터 알아요
    await round([a, b, n]);
    n.vault.heldRequired = required;
    const fresh = { publicKey: m.vault.me.publicKey, signPublicKey: m.vault.me.signPublicKey };
    const held = e2ee.holdProof(a.vault.roomKeys.get(room).get(1), { kind: 'room', targetId: room, version: 1, userId: a.user.id, ...fresh });
    n.hooks.after = (method, p, out) => {
      if (!p.startsWith('/api/keys?')) return out;
      if (out.peopleNeeded[a.user.id]) Object.assign(out.peopleNeeded[a.user.id], fresh);
      for (const k of out.rooms.find((r) => r.roomId === room)?.keys || []) k.byHeld = held;
      return out;
    };
    n.hooks.before = (method, p) => { if (p.includes('/keys/members')) throw new Error('offline'); };
    await invite(a, room, n);
    await round([n], 1);
    assert.deepEqual([n.vault.roomKeys.get(room).size, knows(n, a, room)], [1, required ? 0 : 1]);
  }
});
