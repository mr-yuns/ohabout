// 공개 채널은 그 워크스페이스 구성원이면 아무도 켜져 있지 않아도 바로 열려요(소유자 결정 D-32·D-33, docs/e2ee-design.md 2·4·7절).
// 실제 방 서버(메모리 DB)에 앱의 계층을 붙여요. 채널 열쇠를 워크스페이스 열쇠로 잠근 줄(room_open_keys)을 앱이 저절로 만들고 잇는지 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as account from '../core/account.mjs';
import { KIND } from '../core/content.mjs';
import * as e2ee from '../core/e2ee.mjs';
import { N, OLD, memory, world } from './support/accountWorld.mjs';

const round = async (list, n = 3) => { for (let i = 0; i < n; i += 1) for (const c of list) await c.vault.sync(); };
const read = async (c, room) => (await c.req('GET', `/api/rooms/${room}`)).messages.filter((m) => m.kind === 'chat').map((m) => (m.locked ? '(잠김)' : m.body));
const write = (c, room, body) => c.req('POST', `/api/rooms/${room}/messages`, { body });
const make = async (c, spaceId, more = {}) => (await c.req('POST', '/api/rooms', { title: '채널', visibility: 'public', spaceId, ...more })).room.id;
const join = (c, room) => c.req('POST', `/api/rooms/${room}/join-public`, {});
const show = (c, room, visibility) => c.req('PATCH', `/api/rooms/${room}`, { visibility });
const kick = (by, room, who) => by.api('DELETE', `/api/rooms/${room}/members/${who.user.id}`);
const drop = (by, space, who) => by.api('DELETE', `/api/spaces/${space}/members/${who.user.id}`);
const open = (w, room) => w.db.prepare('SELECT version FROM room_open_keys WHERE room_id = ? ORDER BY version').all(room).map((r) => r.version);
const own = (w, room, who) => w.db.prepare('SELECT version FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version').all(room, who.user.id).map((r) => r.version);
const keyVersion = (w, room) => w.db.prepare('SELECT key_version AS v FROM rooms WHERE id = ?').get(room).v;
// 전체 워크스페이스의 물음은 빼요: 이 시험은 가입을 DB 에서 바로 승인해 가입 증명이 없어요.
const asked = (...list) => list.flatMap((c) => c.asks.filter((a) => !a.isDefault).map((a) => [a.kind, a.targetId, a.userId]));
const waiting = (w) => w.db.prepare("SELECT target_id FROM key_requests WHERE kind = 'room'").all().map((r) => r.target_id);
const again = async (w, c) => { c.off(); const next = w.device(c.local); next.email = c.email; return next.start(await account.login(next.api, { email: c.email, password: OLD }, N)); };
// 옛 앱처럼: 새 번호를 만들 때 공개 줄을 싣지 않고, 채우지도 않아요.
const likeOld = (c) => { c.hooks.after = (m, p, out) => { if (p.startsWith('/api/keys?')) for (const r of out.rooms) { delete r.open; delete r.newcomers; } if (/keys\/members/.test(p)) delete out.open; return out; }; };
const likeNew = (c) => { delete c.hooks.after; };
// 서버 DB 에 쓸 수 있는 사람이 끼워 넣기
const insert = (w, room, who) => w.db.prepare("INSERT OR IGNORE INTO members (room_id, user_id, role, ai, last_read_id, joined_at) VALUES (?, ?, '', 'none', 0, ?)").run(room, who.user.id, new Date().toISOString());

// 팀 워크스페이스 하나에 names 를 모두 넣어요. 첫 사람이 만든 사람이에요.
// by: 나머지를 넣는 사람(둘째에게 관리자를 주고 맡길 때 1). 워크스페이스에 넣어 준 사람이 떠나면 그 사람의 서명은 증거가 되지 못해요(채널과 상관없이 원래 그래요).
async function team(t, names = ['owner', 'mate', 'third'], by = 0) {
  const w = await world(t, { publicEmailDomains: [] }), list = [];
  for (const name of names) list.push(await w.signup(name));
  w.db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(list[0].user.id); // 워크스페이스는 회사 관리자가 만들어요
  await round(list);
  const space = (await list[0].req('POST', '/api/spaces', { name: '팀' })).space.id;
  await list[0].req('POST', `/api/spaces/${space}/members`, { userId: list[1].user.id });
  if (by) await list[0].api('PATCH', `/api/spaces/${space}/members/${list[1].user.id}`, { isAdmin: true });
  for (const c of list.slice(2)) await list[by].req('POST', `/api/spaces/${space}/members`, { userId: c.user.id });
  await round(list);
  return { w, space, list };
}

test('공개 채널에 들어가면 다른 구성원이 아무도 켜져 있지 않아도 바로 열리고 아무에게도 묻지 않는다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t);
  const room = await make(a, space);
  await write(a, room, '예전 글');
  a.off(); c.off();
  await join(b, room);
  assert.deepEqual(await read(b, room), ['예전 글']);
  await write(b, room, '들어왔어요');
  b.off();
  const c2 = await again(w, c);
  await join(c2, room);
  assert.deepEqual(await read(c2, room), ['예전 글', '들어왔어요'], '들어온 사람만 있던 뒤에 온 사람도');
  const a2 = await again(w, a);
  await round([a2, c2]);
  assert.deepEqual(await read(a2, room), ['예전 글', '들어왔어요']);
  assert.deepEqual([asked(a2, b, c2), waiting(w)], [[], []]);
});

test('업데이트 전부터 있던 공개 채널과 옛 앱이 만든 끊긴 번호는 구성원의 새 앱이 켜지면 저절로 이어진다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  likeOld(a); likeOld(b);
  const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: d.user.id }] });
  await write(a, room, '하나');
  await round([a, b, d]);
  w.db.prepare('DELETE FROM room_open_keys').run();
  await kick(a, room, d); // 옛 앱이 2번을 만들어요
  await a.vault.sync();
  await write(a, room, '둘');
  assert.deepEqual([keyVersion(w, room), open(w, room)], [2, []]);
  likeNew(b);
  await b.vault.sync(); // 새 앱이 된 B 는 만든 사람도 관리자도 아니에요
  assert.deepEqual(open(w, room), [1, 2]);
  a.off(); b.off();
  await join(c, room);
  assert.deepEqual(await read(c, room), ['하나', '둘']);
  assert.deepEqual([asked(a, b, c), waiting(w)], [[], []]);
});

test('이미 기다리던 사람은 새 앱이 켜지면 물음 없이 풀린다', async (t) => {
  const { w, space, list: [a, b] } = await team(t, ['owner', 'mate']);
  likeOld(a); likeOld(b);
  const room = await make(a, space);
  await write(a, room, '예전 글');
  await join(b, room);
  await b.vault.sync();
  assert.deepEqual(waiting(w), [room]);
  likeNew(a);
  await a.vault.sync();
  assert.deepEqual(asked(a), []);
  assert.deepEqual(waiting(w), []);
  await b.vault.sync();
  assert.deepEqual(await read(b, room), ['예전 글']);
});

test('들어온 사람은 다음 번호에서도 빠지지 않고, 그 번호도 아무도 없이 열린다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: c.user.id }] });
  await round([a, c]);
  await join(b, room);
  await round([a, b, c]);
  assert.deepEqual(own(w, room, b), [1], '구성원의 앱이 자기 줄도 건네요');
  await c.api('POST', `/api/rooms/${room}/leave`);
  await round([a, b]);
  await write(a, room, '2번 글');
  assert.deepEqual([keyVersion(w, room), open(w, room), own(w, room, b)], [2, [1, 2], [1, 2]]);
  assert.deepEqual(await read(b, room), ['2번 글']);
  a.off(); b.off();
  await join(d, room);
  assert.deepEqual(await read(d, room), ['2번 글']);
  // 막 들어온 사람의 앱이 새 번호를 만들어도(있던 사람을 확인할 수 없음) 있던 사람이 끊기거나 물리지 않아요
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await write(d, room, '3번 글');
  assert.equal(keyVersion(w, room), 3);
  const a2 = await again(w, a);
  assert.deepEqual(await read(a2, room), ['2번 글', '3번 글']);
  await round([a2, d]);
  assert.deepEqual([asked(a, a2, b, c, d), waiting(w)], [[], []]);
});

test('비공개로 바꾸면 있던 사람은 묻지 않고 이어지고, 그 뒤에 서버가 끼워 넣은 사람에게는 새 글이 열리지 않는다', async (t) => {
  // early: 들어온 사람이 자기 줄을 받기 전에(만든 사람이 꺼져 있을 때 들어옴) 비공개로 바꿈
  for (const early of [false, true]) {
    const { w, space, list: [first, b, c] } = await team(t);
    const room = await make(first, space);
    await write(first, room, '공개 글');
    if (early) first.off();
    await join(b, room);
    const a = early ? await again(w, first) : first;
    if (early) w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, b.user.id);
    await show(a, room, 'private');
    await write(a, room, '비공개 글');
    assert.deepEqual([keyVersion(w, room), open(w, room)], [2, [1]], '새 번호에는 공개 줄이 없어요');
    assert.deepEqual(own(w, room, b).includes(2), true, `자기 줄로 이어져요 ${early}`);
    await b.vault.sync();
    assert.deepEqual(await read(b, room), ['공개 글', '비공개 글']);
    assert.deepEqual(asked(a, b), []);
    insert(w, room, c);
    await round([c, a, b, c]);
    assert.deepEqual([...c.vault.roomKeys.get(room).keys()], [1], '공개였던 때의 번호만 열려요');
    w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
    await round([a, b, c]);
    assert.equal(keyVersion(w, room), 3);
    assert.deepEqual(own(w, room, c), [], '다음 번호도, 지난 번호의 자기 줄도 저절로 가지 않아요');
    assert.deepEqual([...new Set(asked(a, b).map(([, , who]) => who))], [c.user.id], '끼워 넣은 사람만 지금처럼 물어요');
  }
});

test('공개 줄을 올린 사람이 떠난 바로 뒤에 비공개로 바꿔도, 있던 사람은 끊기지 않고 공개였던 때의 글도 계속 열린다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space);
  await join(c, room);
  await join(b, room);
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await write(c, room, '2번 글'); // 막 들어온 C 가 만든 번호라, A 와 B 는 공개 줄로만 열어요
  await round([a, b]);
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND version = 2 AND user_id != ?').run(room, c.user.id);
  await b.vault.sync();
  await a.vault.sync();
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND version = 2 AND user_id != ?').run(room, c.user.id);
  await drop(a, space, c);
  await show(a, room, 'private');
  await write(a, room, '3번 글');
  assert.deepEqual(own(w, room, b).includes(3), true);
  const b2 = await again(w, b);
  assert.deepEqual(await read(b2, room), ['2번 글', '3번 글']);
  // 그 뒤에 새 기기처럼 처음 여는 사람도, 다시 잠근 줄로 공개였던 때의 번호를 열어요
  assert.equal(w.db.prepare('SELECT created_by AS by FROM room_open_keys WHERE room_id = ? AND version = 2').get(room).by !== c.user.id, true);
  assert.deepEqual([asked(a, b, b2, d), waiting(w)], [[], []]);
});

test('워크스페이스 열쇠를 다른 구성원이 바꾼 뒤에 비공개로 바꿔도, 공개 줄로 들어온 사람이 빠지지 않는다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space);
  await join(c, room);
  await round([a, c]);
  await drop(a, space, d);
  await c.vault.sync(); // 워크스페이스의 새 열쇠는 C 가 만들어, A 는 B 가 그것을 받은 것을 줄의 서명으로만 알아요
  await write(c, room, '2번 글');
  c.off();
  await round([a, b]);
  a.off();
  await join(b, room);
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, b.user.id);
  const a2 = await again(w, a);
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, b.user.id); // 자기 몫을 건네기 전에 바뀐 것처럼
  const before = keyVersion(w, room);
  await show(a2, room, 'private');
  assert.deepEqual([keyVersion(w, room), own(w, room, b)], [before + 1, [before + 1]]);
  await write(a2, room, '비공개 글');
  await b.vault.sync();
  assert.deepEqual(await read(b, room), ['2번 글', '비공개 글']);
  assert.deepEqual([asked(a2, b), waiting(w)], [[], []]);
});

test('비공개로 바꾼 사람이 나간 뒤에도, 스스로 들어왔던 사람들이 다음 번호에서 서로 빠지지 않는다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t);
  const room = await make(a, space);
  c.off();
  await join(b, room);
  b.off();
  const c2 = await again(w, c);
  await join(c2, room); // B 와 C 는 초대한 사람이 없고 서로 건넨 적도 없어요
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id != ?').run(room, a.user.id);
  await show(a, room, 'private');
  const b2 = await again(w, b);
  await round([b2, c2], 1);
  await a.api('POST', `/api/rooms/${room}/leave`);
  await b2.vault.sync();
  await write(b2, room, '3번 글');
  await c2.vault.sync();
  assert.deepEqual([keyVersion(w, room), own(w, room, c2).includes(3)], [3, true]);
  assert.deepEqual(await read(c2, room), ['3번 글']);
  assert.deepEqual([asked(b2, c2), waiting(w)], [[], []]);
});

test('비공개로 바뀐 채널의 서버 말이 "공개였다"여도, 진짜 공개 줄이 없으면 끼워 넣은 사람을 새 번호에 넣지 않는다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t);
  const room = await make(a, space, { visibility: 'private', invite: [{ userId: b.user.id }] });
  await round([a, b]);
  const fake = e2ee.wrapKey(e2ee.newKey(), a.vault.spaceKeys.get(space).get(1), e2ee.keyContext.roomBySpace(room, 1, space, 1));
  insert(w, room, c);
  a.hooks.after = (m, p, out) => { if (p.startsWith('/api/keys?')) out.rooms.find((r) => r.roomId === room).shared = [{ version: 1, spaceKeyVersion: 1, wrapped: fake, by: b.user.id, sig: 'x', prev: 0, proof: '' }]; return out; };
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await a.vault.sync();
  assert.equal(keyVersion(w, room), 2);
  assert.deepEqual(own(w, room, c), []);
});

test('비공개로 바꿨다가 다시 공개로 바꾸면 그 사이의 글까지 바로 열린다', async (t) => {
  const { w, space, list: [a, b] } = await team(t, ['owner', 'mate']);
  const room = await make(a, space, { visibility: 'private' });
  await write(a, room, '하나');
  await show(a, room, 'public');
  await show(a, room, 'private');
  await write(a, room, '둘');
  await show(a, room, 'public');
  a.off();
  await join(b, room);
  assert.deepEqual(await read(b, room), ['하나', '둘']);
  assert.deepEqual([asked(a, b), waiting(w)], [[], []]);
});

test('내보낸 사람도 워크스페이스 구성원이면 공개 채널에 다시 들어와 바로 열린다', async (t) => {
  for (const before of [false, true]) { // before: 남은 앱이 나간 것을 보기 전에 돌아옴
    const { w, space, list: [a, b, c] } = await team(t);
    const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
    await write(a, room, '하나');
    await round([a, b, c]);
    await kick(a, room, b);
    if (!before) { await round([a, c]); await write(a, room, '없던 동안'); }
    a.off(); c.off();
    await join(b, room);
    await write(b, room, '돌아왔어요');
    assert.deepEqual(await read(b, room), before ? ['하나', '돌아왔어요'] : ['하나', '없던 동안', '돌아왔어요']);
    const a2 = await again(w, a), c2 = await again(w, c);
    await round([a2, c2, b]);
    // 다음 번호에서도 끊기지 않아요
    await c2.api('POST', `/api/rooms/${room}/leave`);
    await round([a2, b]);
    await write(a2, room, '다음 번호');
    assert.equal((await read(b, room)).at(-1), '다음 번호');
    assert.deepEqual([asked(a, a2, b, c, c2), waiting(w)], [[], []]);
  }
});

test('공개 채널에서 내보낸 사람이 스스로 다시 들어와 새 번호를 만들어도, 나간 것을 본 구성원이 막히지 않는다', async (t) => {
  for (const old of [false, true]) { // old: 돌아온 사람이 옛 앱처럼 공개 줄 없이 만듦
    const { w, space, list: [a, b, c] } = await team(t);
    const room = await make(a, space, { invite: [{ userId: b.user.id }, { userId: c.user.id }] });
    await write(a, room, '하나');
    await round([a, b, c]);
    const noMake = (x) => { x.hooks.before = (m, p) => { if (m === 'POST' && /rooms\/\d+\/keys$/.test(p)) throw new Error('offline'); }; };
    noMake(a); noMake(c);
    await kick(a, room, b);
    await round([a, c], 1); // A 와 C 는 나간 것을 보고, 새 번호는 아직 만들지 않았어요
    assert.equal(a.vault.trust.left[`r:${room}`][b.user.id], 1);
    if (old) likeOld(b);
    await join(b, room);
    await write(b, room, '돌아왔어요');
    likeNew(b);
    assert.deepEqual([keyVersion(w, room), w.db.prepare('SELECT DISTINCT created_by AS g FROM room_keys WHERE room_id = ? AND version = 2').all(room).map((r) => r.g)], [2, [b.user.id]]);
    delete a.hooks.before; delete c.hooks.before;
    await round([a, c]);
    for (const x of [a, c]) assert.deepEqual(await read(x, room), ['하나', '돌아왔어요'], `old ${old}`);
    assert.deepEqual([asked(a, b, c), waiting(w)], [[], []]);
  }
});

test('공개 줄을 올린 사람이 워크스페이스를 떠나도, 전에 들어온 사람은 다시 켜도 계속 열고 새로 온 사람도 열린다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth'], 1);
  const room = await make(a, space);
  await write(a, room, '하나');
  a.off();
  await join(b, room); // B 에게는 자기 줄이 없어요
  assert.deepEqual(own(w, room, b), []);
  await drop(b, space, a);
  const b2 = await again(w, b);
  assert.deepEqual(await read(b2, room), ['하나']);
  await round([b2, c, d]);
  b2.off(); d.off();
  await join(c, room);
  assert.deepEqual(await read(c, room), ['하나']);
  assert.deepEqual([asked(b, b2, c, d), waiting(w)], [[], []]);
});

test('워크스페이스에서 빠진 사람의 워크스페이스 열쇠로는 그 뒤의 글이 열리지 않고, 새 번호는 그 채널에 글을 쓸 때 만든다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t);
  const rooms = [];
  for (let i = 0; i < 3; i += 1) { const id = await make(a, space, { title: `채널 ${i}` }); await write(a, id, '하나'); rooms.push(id); }
  await round([a, b, c]);
  const old = new Map(c.vault.spaceKeys.get(space)); // C 는 채널에 들어온 적이 없어요
  for (const [v, k] of old) old.set(v, Uint8Array.from(k));
  await drop(a, space, c);
  assert.equal((await join(c, rooms[0]).catch((e) => e)).status, 404);
  await round([a, b]);
  assert.deepEqual(rooms.map((r) => keyVersion(w, r)), [1, 1, 1], '바로 모두 바꾸지 않아요(채널 수 × 구성원 수만큼 잠가야 해요)');
  a.off();
  await join(b, rooms[0]);
  assert.deepEqual(await read(b, rooms[0]), ['하나'], '그사이 들어와도 열려요');
  await write(b, rooms[0], '빠진 뒤의 글');
  assert.deepEqual(rooms.map((r) => keyVersion(w, r)), [2, 1, 1]);
  const row = w.db.prepare('SELECT * FROM room_open_keys WHERE room_id = ? AND version = 2').get(rooms[0]);
  assert.ok(!old.has(row.space_key_version));
  for (const k of old.values()) for (const v of [1, 2]) assert.throws(() => e2ee.unwrapKey(row.wrapped, k, e2ee.keyContext.roomBySpace(rooms[0], 2, space, v)));
  const a2 = await again(w, a);
  assert.deepEqual(await read(a2, rooms[0]), ['하나', '빠진 뒤의 글']);
  assert.deepEqual([asked(a, a2, b), waiting(w)], [[], []]);
});

test('떠난 사람이 알던 번호는 다시 잠가도 "바꿔야 함"이 풀리지 않는다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t, undefined, 1);
  const room = await make(a, space, { invite: [{ userId: b.user.id }] });
  await write(a, room, '하나');
  await round([a, b, c]);
  a.off();
  await drop(b, space, a); // 줄을 올린 A 가 떠나 B 가 새 워크스페이스 열쇠로 다시 잠가요. 채널에서도 빠지므로 새 번호가 돼요
  w.db.prepare('UPDATE rooms SET key_stale = 0 WHERE id = ?').run(room);
  await b.vault.sync();
  assert.equal(w.db.prepare('SELECT created_by AS by FROM room_open_keys WHERE room_id = ? AND version = 1').get(room).by, b.user.id);
  await write(b, room, '둘');
  assert.equal(keyVersion(w, room), 2);
});

test('서버가 채널과 워크스페이스에 끼워 넣은 사람은 워크스페이스 열쇠가 없어 열지 못하고, 자기 줄도 가지 않는다', async (t) => {
  const { w, space, list: [a, b] } = await team(t, ['owner', 'mate']);
  const x = await w.signup('intruder');
  await round([a, b, x]);
  const room = await make(a, space, { invite: [{ userId: b.user.id }] });
  await write(a, room, '하나');
  w.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)').run(space, x.user.id, new Date().toISOString());
  insert(w, room, x);
  await round([x, a, b, x]);
  assert.deepEqual(own(w, room, x), []);
  assert.equal(x.vault.roomKeys.get(room)?.size || 0, 0);
});

test('1:1 대화로 본 방은 서버가 공개 채널이라고 해도 공개 줄을 만들지 않는다', async (t) => {
  const { w, list: [a, b, c] } = await team(t);
  const room = (await a.req('POST', '/api/dm', { userId: b.user.id })).room.id;
  await write(a, room, '둘만의 글');
  await round([a, b]);
  w.db.prepare("UPDATE rooms SET kind = 'discussion', visibility = 'public', dm_key = NULL WHERE id = ?").run(room);
  const a2 = await again(w, a);
  await round([a2, b]);
  assert.deepEqual(open(w, room), []);
  await join(c, room);
  assert.deepEqual(await read(c, room), ['(잠김)']);
});

test('채널이 많으면 나눠서 채우고, 기다리는 사람이 있는 채널부터 한다', async (t) => {
  const { w, space, list: [a, b] } = await team(t, ['owner', 'mate']);
  likeOld(a);
  const rooms = [];
  for (let i = 0; i < 70; i += 1) rooms.push(await make(a, space, { title: `채널 ${i}` }));
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM room_open_keys').get().n, 0);
  likeOld(b);
  await join(b, rooms[50]);
  await b.vault.sync();
  likeNew(a);
  await a.vault.sync();
  const first = w.db.prepare('SELECT COUNT(*) AS n FROM room_open_keys').get().n;
  assert.ok(first > 0 && first < 70, `한 번에 ${first}`);
  assert.deepEqual(open(w, rooms[50]), [1]);
  for (let i = 0; i < 5; i += 1) await a.vault.sync();
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM room_open_keys').get().n, 70);
});

test('열리지 않는 공개 줄이 있으면 들어온 앱이 알리고, 구성원의 앱이 다시 만든다', async (t) => {
  const { w, space, list: [a, b] } = await team(t, ['owner', 'mate']);
  const room = await make(a, space);
  await write(a, room, '하나');
  w.db.prepare('UPDATE room_open_keys SET sig = ? WHERE room_id = ?').run('A'.repeat(86), room);
  await join(b, room);
  assert.deepEqual(await read(b, room), ['(잠김)']);
  await round([a, b]);
  assert.deepEqual(await read(b, room), ['하나']);
  assert.deepEqual([asked(a, b), waiting(w)], [[], []]);
});

// 공개 줄을 꾸며요: key 를 who 의 앱이 가진 워크스페이스 열쇠로 잠그고 by 의 이름을 적어 signer 가 서명한 줄
const openRow = (room, space, key, who, by = who, signer = who) => {
  const sv = who.vault.spaces.get(space).version, wrapped = e2ee.wrapKey(key, who.vault.spaceKeys.get(space).get(sv), e2ee.keyContext.roomBySpace(room, 1, space, sv));
  return { version: 1, spaceKeyVersion: sv, wrapped, prev: 0, proof: '', sig: e2ee.sign(signer.vault.me.signKey, e2ee.grantMessage.shared({ roomId: room, version: 1, spaceId: space, spaceKeyVersion: sv, by: by.user.id, prev: 0, proof: '', wrapped })) };
};
const putOpen = (w, room, row, by) => w.db.prepare(`INSERT OR REPLACE INTO room_open_keys (room_id, version, space_key_version, since_space_version, wrapped, created_by, signer_key, sig, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(room, row.version, row.spaceKeyVersion, row.spaceKeyVersion, row.wrapped, by.user.id, by.vault.me.signPublicKey, row.sig, new Date().toISOString());
const fill = (c, room, row, more = {}) => c.api('POST', `/api/rooms/${room}/keys/open`, { keys: [row], ...more });

test('공개인 적 없는 채널에서 내보낸 사람이 공개 줄을 꾸며 넣어도 다음 번호를 받지 못한다', async (t) => {
  // 내보낸 C 는 1번 열쇠와 워크스페이스 열쇠를 알아요. 서버 DB 에 쓸 수 있는 사람과 함께 줄과 구성원 줄을 넣어요.
  for (const how of ['자기 이름', '내 이름으로 적음', '다른 계정의 서명', '서버가 공개라고 했다가 비공개라고 함']) {
    const { w, space, list: [a, b, c, m] } = await team(t, ['owner', 'mate', 'third', 'other']);
    const room = await make(a, space, { visibility: 'private', invite: [b, c].map((x) => ({ userId: x.user.id })) });
    await write(a, room, '함께 있던 때');
    await round([a, b, c]);
    const key = c.vault.roomKeys.get(room).get(1), by = { '내 이름으로 적음': a, '다른 계정의 서명': m }[how] || c;
    const row = openRow(room, space, key, c, by, how === '다른 계정의 서명' ? m : c);
    for (const x of [a, b]) x.hooks.before = (method, path) => { if (method === 'POST' && /rooms\/\d+\/keys$/.test(path)) throw new Error('offline'); };
    await kick(a, room, c);
    await round([a, b], 1);
    insert(w, room, c);
    putOpen(w, room, row, by);
    if (how === '다른 계정의 서명') insert(w, room, m);
    if (how.startsWith('서버가')) { // 앞 번호를 알던 사람의 줄이라도, 풀어 보지 못했으면(잠근 열쇠가 다름) 공개였다고 적지 않아요
      w.db.prepare("UPDATE rooms SET visibility = 'public' WHERE id = ?").run(room);
      w.db.prepare('UPDATE room_open_keys SET wrapped = ? WHERE room_id = ?').run(openRow(room, space, e2ee.newKey(), c).wrapped, room);
      await round([a, b], 1);
      w.db.prepare("UPDATE rooms SET visibility = 'private' WHERE id = ?").run(room);
      putOpen(w, room, row, by);
    }
    for (const x of [a, b]) delete x.hooks.before;
    await round([a, b], 2);
    await write(a, room, '내보낸 뒤의 비밀');
    await round([c, m], 1);
    assert.equal(keyVersion(w, room), 2, how);
    assert.deepEqual([own(w, room, c), own(w, room, m), !!c.vault.roomKeys.get(room)?.has(2), !!m.vault.roomKeys.get(room)?.has(2)], [[], [], false, false], how);
    assert.deepEqual(await read(b, room), ['함께 있던 때', '내보낸 뒤의 비밀'], how);
  }
});

test('내 앱이 꺼진 동안 스스로 들어온 사람의 앱이 만든 번호에서 비공개로 바꿔도, 들어와 있던 사람이 빠지지 않는다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space);
  await write(a, room, '하나');
  await a.vault.sync();
  for (const x of [b, c, d]) await join(x, room);
  await d.api('POST', `/api/rooms/${room}/leave`);
  await write(b, room, '둘'); // B 의 앱이 새 번호를 만들고 공개 줄을 올려요. A 는 아직 몰라요
  assert.equal(keyVersion(w, room), 2);
  assert.equal(a.vault.trust.holders[`r:${room}`]?.[b.user.id], undefined);
  await a.api('PATCH', `/api/rooms/${room}`, { visibility: 'private' }); // 바꾸기 전에 맞추지 못했어요(옛 앱이나 다른 기기에서 바꿈)
  await round([a], 1);
  assert.deepEqual([keyVersion(w, room), ...[b, c, d].map((x) => own(w, room, x).includes(3))], [3, true, true, false]);
  await write(a, room, '셋');
  await round([b, c], 1);
  for (const x of [b, c]) assert.deepEqual(await read(x, room), ['하나', '둘', '셋']);
  assert.deepEqual(asked(a, b, c), []);
  // 비공개인 것을 본 뒤로는, 채널에 없던 구성원이 내보낸 사람을 도와 꾸민 줄로 공개였던 것이 되지 않아요.
  const key = c.vault.roomKeys.get(room).get(3), sv = d.vault.spaces.get(space).version, link = { prev: 0, proof: '' };
  const wrapped = e2ee.wrapKey(key, d.vault.spaceKeys.get(space).get(sv), e2ee.keyContext.roomBySpace(room, 3, space, sv));
  a.hooks.before = b.hooks.before = (method, path) => { if (method === 'POST' && /rooms\/\d+\/keys$/.test(path)) throw new Error('offline'); };
  await kick(a, room, c);
  await round([a, b], 1);
  const m = d; // 이 채널에서 나간 것을 A 는 보지 못했어요
  assert.equal(a.vault.trust.left[`r:${room}`][m.user.id], undefined);
  for (const x of [c, m]) insert(w, room, x);
  putOpen(w, room, { version: 3, spaceKeyVersion: sv, wrapped, sig: e2ee.sign(m.vault.me.signKey, e2ee.grantMessage.shared({ roomId: room, version: 3, spaceId: space, spaceKeyVersion: sv, by: m.user.id, ...link, wrapped })) }, m);
  delete a.hooks.before; delete b.hooks.before;
  await round([a, b], 2);
  await write(a, room, '내보낸 뒤의 비밀');
  await round([c, m], 1);
  assert.deepEqual([c, m].map((x) => own(w, room, x).filter((v) => v > 3)), [[], []]);
  assert.deepEqual(await read(b, room), ['하나', '둘', '셋', '내보낸 뒤의 비밀']);
});

test('공개 채널을 만든 앱은, 그 뒤 다시 맞추기 전이라도 공개였던 것을 기억한다', async (t) => {
  const { space, list: [a] } = await team(t, ['owner', 'mate']);
  const room = await make(a, space);
  await write(a, room, '하나');
  assert.equal(a.vault.trust.left[`r:${room}`]?.open, 1);
});

test('비공개였다가 다시 공개가 된 채널도, 내 앱이 꺼진 동안 만든 번호에서 비공개로 바꿀 때 들어와 있던 사람이 빠지지 않는다', async (t) => {
  const { w, space, list: [a, b, c, d] } = await team(t, ['owner', 'mate', 'third', 'fourth']);
  const room = await make(a, space);
  await write(a, room, '하나');
  await a.req('PATCH', `/api/rooms/${room}`, { visibility: 'private' });
  await write(a, room, '둘');
  await round([a], 1);
  assert.ok(!a.vault.laterTimer);
  await a.req('PATCH', `/api/rooms/${room}`, { visibility: 'public' });
  if (!open(w, room).includes(2)) await round([a], 1);
  assert.deepEqual([open(w, room), !!a.vault.laterTimer], [[1, 2], true], '지난 번호까지 공개 줄을 올리고, 그 줄이 열리는 것을 보러 다시 맞추기를 예약해요');
  await round([a], 1);
  for (const x of [b, c, d]) await join(x, room);
  await d.api('POST', `/api/rooms/${room}/leave`);
  await write(b, room, '셋');
  await a.api('PATCH', `/api/rooms/${room}`, { visibility: 'private' });
  await round([a], 1);
  assert.deepEqual([keyVersion(w, room), ...[b, c, d].map((x) => own(w, room, x).includes(4))], [4, true, true, false]);
  assert.deepEqual(asked(a, b, c), []);
});

test('못 본 번호를 만든 사람이 나간 바로 뒤에 비공개로 바꿔도, 들어와 있던 사람이 빠지지 않는다', async (t) => {
  const { w, space, list: [a, b, c] } = await team(t);
  const room = await make(a, space);
  await write(a, room, '하나');
  await join(b, room);
  await round([a], 1); // A 는 B 가 들어온 것을 봤으니, 나간 것도 적어요
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await write(b, room, '둘'); // B 의 앱이 2번을 만들고 나가요. A 는 아직 몰라요
  await join(c, room);
  await b.api('POST', `/api/rooms/${room}/leave`);
  assert.deepEqual([keyVersion(w, room), a.vault.rooms.get(room).version], [2, 1]);
  await show(a, room, 'private');
  await round([a], 1);
  assert.ok(a.vault.trust.left[`r:${room}`][b.user.id] >= 2);
  const v = keyVersion(w, room);
  assert.deepEqual([v > 2, open(w, room).includes(v), own(w, room, c).includes(v), own(w, room, b).includes(v)], [true, false, true, false]);
  await write(a, room, '셋');
  assert.deepEqual([await read(c, room), asked(a, c)], [['하나', '둘', '셋'], []]);
});

test('비공개로 바뀐 것을 내 앱이 보기 전에 내보낸 사람이 공개 줄을 꾸며 넣어도 다음 번호를 받지 못한다', async (t) => {
  for (const how of ['자기 서명', '끼워 넣은 다른 계정의 서명']) {
    const { w, space, list: [a, b, c] } = await team(t), m = await w.signup('other');
    const room = await make(a, space);
    await write(a, room, '하나');
    for (const x of [b, c]) await join(x, room);
    await round([a, b, c]);
    await a.req('PATCH', `/api/rooms/${room}`, { visibility: 'private' });
    await round([b, c], 1); // B 의 앱이 비공개 번호를 만들어요. A 의 앱은 공개였던 것까지만 봤어요
    assert.deepEqual([keyVersion(w, room), a.vault.trust.left[`r:${room}`].open, own(w, room, c).includes(2)], [2, 1, true]);
    const key = c.vault.roomKeys.get(room).get(2), sv = c.vault.spaces.get(space).version, by = how === '자기 서명' ? c : m;
    const wrapped = e2ee.wrapKey(key, c.vault.spaceKeys.get(space).get(sv), e2ee.keyContext.roomBySpace(room, 2, space, sv));
    a.hooks.before = b.hooks.before = (method, path) => { if (method === 'POST' && /rooms\/\d+\/keys$/.test(path)) throw new Error('offline'); };
    await kick(a, room, c);
    await round([a, b], 1);
    assert.ok(a.vault.trust.left[`r:${room}`][c.user.id], how);
    w.db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, joined_at) VALUES (?, ?, ?)').run(space, m.user.id, new Date().toISOString());
    insert(w, room, c);
    putOpen(w, room, { version: 2, spaceKeyVersion: sv, wrapped, sig: e2ee.sign(by.vault.me.signKey, e2ee.grantMessage.shared({ roomId: room, version: 2, spaceId: space, spaceKeyVersion: sv, by: by.user.id, prev: 0, proof: '', wrapped })) }, by);
    delete a.hooks.before;
    await round([a], 2);
    await write(a, room, '내보낸 뒤의 비밀');
    await round([c], 1);
    assert.deepEqual([keyVersion(w, room), own(w, room, c).includes(3), (await read(c, room)).includes('내보낸 뒤의 비밀')], [3, false, false], how);
  }
});

test('비공개로 바꾸며 스스로 만든 번호도 바로 적어 둬, 다시 맞추기 전에 내보낸 사람이 채널에 없던 구성원의 도움으로 다음 번호를 받지 못한다', async (t) => {
  const { w, space, list: [a, b, c, s] } = await team(t, ['owner', 'mate', 'third', 'other']);
  const room = await make(a, space);
  await write(a, room, '하나');
  for (const x of [b, c]) await join(x, room);
  await round([a, b, c, s]);
  let made = false; // 새 번호를 올린 뒤로는 다시 맞추지 못해요
  a.hooks.before = (method, path) => { if (method === 'POST' && /rooms\/\d+\/keys$/.test(path)) made = true; else if (made && path.startsWith('/api/keys?')) throw new Error('offline'); };
  await a.req('PATCH', `/api/rooms/${room}`, { visibility: 'private' }).catch(() => {});
  if (!made) await a.vault.sync().catch(() => {});
  assert.deepEqual([keyVersion(w, room), a.vault.trust.left[`r:${room}`].open, a.vault.trust.left[`r:${room}`].shut], [2, 1, 2]);
  await round([c], 1);
  b.off();
  const key = c.vault.roomKeys.get(room).get(2), sv = s.vault.spaces.get(space).version, link = w.db.prepare('SELECT prev, proof FROM room_keys WHERE room_id = ? AND version = 2 LIMIT 1').get(room);
  const wrapped = e2ee.wrapKey(key, s.vault.spaceKeys.get(space).get(sv), e2ee.keyContext.roomBySpace(room, 2, space, sv));
  a.hooks.before = (method, path) => { if (method === 'POST' && /rooms\/\d+\/keys$/.test(path)) throw new Error('offline'); };
  await kick(a, room, c);
  await round([a], 1);
  insert(w, room, c);
  putOpen(w, room, { version: 2, spaceKeyVersion: sv, wrapped, sig: e2ee.sign(s.vault.me.signKey, e2ee.grantMessage.shared({ roomId: room, version: 2, spaceId: space, spaceKeyVersion: sv, by: s.user.id, ...link, wrapped })) }, s);
  w.db.prepare('UPDATE room_open_keys SET prev = ?, proof = ? WHERE room_id = ? AND version = 2').run(link.prev, link.proof, room);
  delete a.hooks.before;
  await round([a], 2);
  await write(a, room, '내보낸 뒤의 비밀');
  await round([c], 1);
  assert.deepEqual([keyVersion(w, room), own(w, room, c).includes(3), (await read(c, room)).includes('내보낸 뒤의 비밀')], [3, false, false]);
});

test('공개 줄을 베껴 다른 이름으로 다시 서명해도, 그 사람을 워크스페이스나 채널의 열쇠를 가진 사람으로 치지 않는다', async (t) => {
  const { w, space, list: [a, b, n] } = await team(t), m = await w.signup('other');
  const room = await make(a, space);
  const old = await make(a, space); // 만든 사람의 확인값이 없는 채널(옛 앱이 만들었거나 만든 사람이 나감)
  for (const id of [room, old]) await write(a, id, '글');
  await round([a, b]);
  w.db.prepare('UPDATE room_keys SET held = NULL WHERE room_id = ?').run(old);
  w.db.prepare('INSERT INTO space_members (space_id, user_id, joined_at) VALUES (?, ?, ?)').run(space, m.user.id, new Date().toISOString());
  let row;
  for (const id of [room, old]) {
    row = w.db.prepare('SELECT * FROM room_open_keys WHERE room_id = ?').get(id);
    const text = e2ee.grantMessage.shared({ roomId: id, version: 1, spaceId: space, spaceKeyVersion: row.space_key_version, by: m.user.id, prev: 0, proof: '', wrapped: row.wrapped });
    putOpen(w, id, { version: 1, spaceKeyVersion: row.space_key_version, wrapped: row.wrapped, sig: e2ee.sign(m.vault.me.signKey, text) }, m);
    await join(n, id);
  }
  await round([n], 2);
  for (const id of [room, old]) assert.deepEqual(await read(n, id), ['글'], '열쇠는 진짜라 그대로 열려요');
  for (const at of [`s:${space}`, `r:${room}`, `r:${old}`]) assert.equal(n.vault.trust.holders[at]?.[m.user.id], undefined);
  a.off(); b.off();
  w.db.prepare('UPDATE spaces SET key_stale = 1 WHERE id = ?').run(space);
  await round([n, m], 2);
  assert.equal(n.vault.spaces.get(space).version, row.space_key_version + 1);
  assert.equal(m.vault.spaceKeys.get(space)?.size || 0, 0);
});

test('구성원 한 명이 공개 줄을 가짜로 바꿔도 새로 온 사람은 가짜를 기억하지 않고, 구성원의 앱이 되돌리며, 다툼은 끝난다', async (t) => {
  const { w, space, list: [a, b, m, n] } = await team(t, ['owner', 'mate', 'other', 'fourth']);
  const room = await make(a, space);
  await write(a, room, '글');
  for (const x of [b, m]) await join(x, room);
  await round([a, b, m]);
  const at = () => w.db.prepare('SELECT * FROM room_open_keys WHERE room_id = ?').get(room), real = a.vault.roomKeys.get(room).get(1);
  const holds = () => e2ee.keyFingerprint(e2ee.unwrapKey(at().wrapped, a.vault.spaceKeys.get(space).get(at().space_key_version), e2ee.keyContext.roomBySpace(room, 1, space, at().space_key_version))) === e2ee.keyFingerprint(real);
  const fake = () => openRow(room, space, e2ee.newKey(), m);
  assert.equal((await fill(m, room, fake())).added, 0, '쓸 수 있는 줄은 그냥 바꾸지 못해요');
  assert.equal((await fill(m, room, fake(), { differs: true })).added, 1, '자기 몫이 있는 사람은 한 번 바꿀 수 있어요');
  assert.equal(holds(), false);
  // 구성원이 켜져 있지 않은 동안 들어온 N 은 가짜로 열지도, 기억하지도 않아요.
  let reads = 0; // 들어온 뒤 한 번만 맞추고 연결이 끊겨요
  n.hooks.before = (method, path) => { if (path.startsWith('/api/keys?') && (reads += 1) > 1) throw new Error('offline'); };
  await join(n, room);
  assert.deepEqual([await read(n, room), !!n.vault.timer, at().bad], [['(잠김)'], true, 0], '글이 열리지 않으면 곧 다시 맞춰요');
  await assert.rejects(write(n, room, '아무도 못 여는 글'), /offline/, '글이 하나도 열리지 않는 열쇠로는 쓰지 않고 다시 맞춰요');
  delete n.hooks.before;
  await round([n], 2);
  assert.deepEqual([await read(n, room), n.vault.roomKeys.get(room)?.size || 0, Object.keys(n.vault.trust.acc[`r:${room}`] || {})], [['(잠김)'], 0, []]);
  await assert.rejects(write(n, room, '아무도 못 여는 글'), { code: 'key_waiting' });
  assert.equal(at().bad, 1, '글이 하나도 열리지 않으면 알려요');
  assert.equal((await fill(n, room, openRow(room, space, e2ee.newKey(), n))).added, 0, '알린 사람은 채우지 못해요');
  assert.equal((await fill(m, room, fake(), { differs: true })).added, 1, 'M 이 자기 몫으로 한 번 더 채워도');
  await round([b, n, a, n], 2);
  assert.equal(holds(), true);
  assert.deepEqual(await read(n, room), ['글']);
  // 되풀이: 저마다 한 번뿐이라 M 은 더 바꾸거나 망가뜨리지 못해요.
  assert.equal((await fill(m, room, fake(), { differs: true })).added, 0);
  for (let i = 0; i < 3; i += 1) await m.api('POST', '/api/keys/requests', { kind: 'room', targetId: room, broken: [1] });
  await round([a, b, n], 1);
  assert.deepEqual([holds(), asked(a, b, n)], [true, []]);
  const sig = at().sig;
  await round([a, b, n], 3);
  assert.equal(at().sig, sig, '구성원끼리 번갈아 바꾸지 않아요');
});

test('가짜 줄로는, 그 번호로 쓴 글을 하나라도 연 뒤에만 쓴다: 글이 없거나 앞 번호의 글만 열리면 기다린다', async (t) => {
  for (const [how, text, second] of [['새 채널, 글 없음', false, false], ['앞 번호의 글만 열림', true, false], ['지금 번호의 글이 안 열림', true, true]]) {
    const { w, space, list: [a, m, n] } = await team(t, ['owner', 'other', 'fourth']);
    const room = await make(a, space);
    await join(m, room);
    await round([a, m]);
    if (text) {
      await write(a, room, '하나');
      w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
      await round([a, m]);
      if (second) await write(a, room, '둘');
    }
    // M 은 앞 열쇠를 아니 앞 번호와 이어지는 가짜도 만들 수 있어요.
    const version = keyVersion(w, room), prev = version - 1, key = e2ee.newKey(), sv = m.vault.spaces.get(space).version;
    assert.equal(version, text ? 2 : 1);
    const wrapped = e2ee.wrapKey(key, m.vault.spaceKeys.get(space).get(sv), e2ee.keyContext.roomBySpace(room, version, space, sv));
    const proof = prev ? e2ee.chainProof(m.vault.roomKeys.get(room).get(prev), { kind: 'room', targetId: room, version, prev }, key) : '';
    const sig = e2ee.sign(m.vault.me.signKey, e2ee.grantMessage.shared({ roomId: room, version, spaceId: space, spaceKeyVersion: sv, by: m.user.id, prev, proof, wrapped }));
    assert.equal((await fill(m, room, { version, spaceKeyVersion: sv, wrapped, prev, proof, sig }, { differs: true })).added, 1, how);
    a.off(); m.off();
    let reads = 0; // 들어오며 한 번 맞춘 뒤 연결이 끊겨, 가짜 줄을 임시로 둔 채예요
    n.hooks.before = (method, path) => { if (path.startsWith('/api/keys?') && (reads += 1) > 1) throw new Error('offline'); };
    await join(n, room);
    if (!reads) await n.vault.sync();
    const locked = async () => (await n.req('GET', `/api/rooms/${room}`)).messages.filter((x) => x.kind === 'chat').map((x) => x.locked || '');
    // 못 연 글은 "열 수 없는 글"이 아니라 기다리는 글이라, 진짜 열쇠가 오면 화면이 다시 읽어요.
    assert.deepEqual([await locked(), n.vault.guess.size], [text ? ['', ...(second ? ['waiting'] : [])] : [], 1], how);
    delete n.hooks.before;
    await round([n], 2);
    assert.deepEqual(await read(n, room), text ? ['하나', ...(second ? ['(잠김)'] : [])] : [], how);
    assert.equal(n.vault.roomState(room), 'waiting', how);
    await assert.rejects(write(n, room, '아무도 못 여는 글'), { code: 'key_waiting' }, how);
    const back = await again(w, a);
    await round([back, n], 3);
    await write(n, room, '이제 써요');
    assert.deepEqual(await read(back, room), [...(text ? ['하나'] : []), ...(second ? ['둘'] : []), '이제 써요'], how);
  }
});

test('안 열린다고 알린 가짜 줄은 기억해, 다시 맞춰도 그 열쇠로 쓰지 않는다', async (t) => {
  const { w, space, list: [a, m, n] } = await team(t, ['owner', 'other', 'fourth']);
  const room = await make(a, space);
  await write(a, room, '글');
  await join(m, room);
  await round([a, m]);
  const put = () => fill(m, room, openRow(room, space, e2ee.newKey(), m), { differs: true });
  await put();
  a.off();
  await join(n, room);
  await read(n, room);
  await round([n], 2);
  assert.equal((await put()).added, 1, 'M 이 다시 가짜로 채워요. N 의 두 번째 알림은 받아들여지지 않아요');
  await read(n, room);
  await round([n], 2);
  let told = 0; // 다시 안 열린다고 알린 횟수
  n.hooks.before = (method, path, body) => { if (method === 'POST' && path === '/api/keys/requests' && body?.broken) told += 1; };
  for (let i = 0; i < 5; i += 1) {
    await n.vault.sync();
    const shown = (await n.req('GET', `/api/rooms/${room}`)).messages.filter((x) => x.kind === 'chat').map((x) => x.locked);
    assert.deepEqual([shown, n.vault.roomState(room), n.vault.guess.get(room)?.keys.size, told], [['waiting'], 'waiting', 0, 0], '아무도 안 가진 열쇠로 적지 않아, 진짜 열쇠가 오면 화면이 다시 읽어요');
    await assert.rejects(write(n, room, '아무도 못 여는 글'), { code: 'key_waiting' });
  }
  const back = await again(w, a);
  await round([back, n], 3);
  assert.deepEqual([await read(n, room), n.vault.guess.size], [['글'], 0]);
});

test('번호를 만든 구성원이 엉터리 확인값을 올려도, 새로 온 사람은 아무도 없이 읽고 쓰며 진짜 줄을 망가졌다고 알리지 않는다', async (t) => {
  const { w, space, list: [a, m, n, o] } = await team(t, ['owner', 'other', 'fourth', 'fifth']);
  const room = await make(m, space);
  await write(m, room, '하나');
  await join(a, room);
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await round([m, a]);
  await write(m, room, '둘');
  const held = e2ee.holdProof(e2ee.newKey(), { kind: 'room', targetId: room, version: 2, userId: m.user.id, publicKey: m.vault.me.publicKey, signPublicKey: m.vault.me.signPublicKey });
  await m.api('POST', '/api/keys/held', { kind: 'room', targetId: room, version: 2, held });
  a.off(); m.off();
  const lines = ['하나', '둘'], kept = (c) => [c.vault.roomKeys.get(room).size, Object.keys(c.vault.trust.acc[`r:${room}`] || {}).length, c.vault.trust.left[`r:${room}`]?.open];
  for (const x of [n, o]) {
    await join(x, room);
    await round([x], 2);
    assert.equal(x.vault.roomState(room), 'ready');
    assert.deepEqual(await read(x, room), lines);
    await write(x, room, x.email);
    lines.push(x.email);
    await round([x], 1);
    assert.deepEqual([kept(x), waiting(w)], [[0, 0, undefined], []], '확인되지 않은 열쇠는 기억하지 않고 요청도 남기지 않아요');
  }
  // 열리지 않는 글이 섞여 있어도, 그 열쇠로 연 글이 있으면 줄을 의심하지 않아요.
  const junk = e2ee.encryptText(e2ee.newKey(), '{}', { roomId: room, kind: 'msg.chat', keyVersion: 2 });
  assert.throws(() => n.vault.decryptForRoom(room, 'msg.chat', 2, junk));
  await round([n], 2);
  assert.equal(n.vault.roomState(room), 'ready');
  // 임시 열쇠로는 남에게 건네지도, 새 번호를 만들지도 않아요.
  assert.deepEqual([own(w, room, n), own(w, room, o)], [[], []]);
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await round([n], 1);
  assert.equal(keyVersion(w, room), 2);
  w.db.prepare('UPDATE rooms SET key_stale = 0 WHERE id = ?').run(room);
  assert.equal(w.db.prepare('SELECT SUM(bad) AS n FROM room_open_keys WHERE room_id = ?').get(room).n, 0);
  // 구성원이 켜지면 자기 몫을 받아 제대로 이어져요.
  const back = await again(w, a);
  await round([back, n, o], 2);
  for (const x of [back, n, o]) assert.deepEqual(await read(x, room), lines);
  assert.deepEqual([n, o].map((x) => [...x.vault.roomKeys.get(room).keys()].sort()), [[1, 2], [1, 2]]);
  assert.deepEqual([n.vault.guess.size, asked(back, n, o)], [0, []]);
});

test('지난 번호의 줄이 가짜여도, 새로 온 사람은 확인된 지금 번호부터 받고 이어지지 않는 줄은 받지 않는다', async (t) => {
  const { w, space, list: [a, b, m, n] } = await team(t, ['owner', 'mate', 'other', 'fourth']);
  const room = await make(a, space, { invite: [b, m].map((x) => ({ userId: x.user.id })) });
  await write(a, room, '하나');
  await round([a, b, m]);
  for (let i = 0; i < 2; i += 1) { w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room); await round([a, b, m]); }
  assert.deepEqual([keyVersion(w, room), open(w, room)], [3, [1, 2, 3]]);
  await write(a, room, '셋');
  assert.equal((await fill(m, room, openRow(room, space, e2ee.newKey(), m), { differs: true })).added, 1);
  w.db.prepare('DELETE FROM room_open_keys WHERE room_id = ? AND version = 2').run(room); // 1번이 이어지는지 견줄 2번이 없어요
  await join(n, room);
  await round([n], 1);
  assert.deepEqual([[...n.vault.roomKeys.get(room).keys()], await read(n, room)], [[3], ['(잠김)', '셋']]);
  await round([a, b, n], 2);
  assert.deepEqual([await read(n, room), asked(a, b, m, n)], [['하나', '셋'], []]);
});

test('지난 번호의 공개 줄이 가짜여도, 내 몫으로 받은 번호가 있으면 그것부터 받는다', async (t) => {
  const { w, space, list: [a, m, n] } = await team(t, ['owner', 'other', 'fourth']);
  const room = await make(a, space, { invite: [{ userId: m.user.id }] });
  await write(a, room, '하나');
  await round([a, m]);
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await round([a, m]);
  await write(a, room, '둘');
  await join(n, room);
  await round([a], 1);
  assert.ok(own(w, room, n).includes(2));
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 1').run(room, n.user.id);
  assert.equal((await fill(m, room, openRow(room, space, e2ee.newKey(), m), { differs: true })).added, 1);
  // 아직 아무 열쇠도 기억하지 않은 N 의 앱(새 기기)
  w.db.prepare('DELETE FROM key_trust WHERE user_id = ?').run(n.user.id);
  const fresh = await again(w, Object.assign(n, { local: memory() }));
  assert.deepEqual([[...fresh.vault.roomKeys.get(room).keys()], (await read(fresh, room)).at(-1)], [[2], '둘']);
});

test('줄을 모르는 옛 서버에서는 예전처럼 요청하고 구성원에게 묻는다', async (t) => {
  const { w, space, list: [a, b] } = await team(t, ['owner', 'mate']);
  likeOld(a); likeOld(b);
  a.hooks.before = (m, p, body) => { assert.ok(!/keys\/open$/.test(p) && !body?.shared, '옛 서버가 모르는 것을 보내지 않아요'); };
  const room = await make(a, space);
  await write(a, room, '하나');
  await join(b, room);
  await round([b, a]);
  assert.deepEqual(asked(a), [['room', room, b.user.id]]);
});

// 구성원 M 이 고친 앱으로 만든, 가짜 열쇠를 담은 줄. to 가 있으면 그 사람 몫, 없으면 공개 줄
const fakeFor = (m, room, space, version, key, to = null, links = true) => {
  const sv = m.vault.spaces.get(space).version, prev = links ? version - 1 : 0, by = m.user.id;
  const proof = prev ? e2ee.chainProof(m.vault.roomKeys.get(room).get(prev), { kind: 'room', targetId: room, version, prev }, key) : '';
  const wrapped = to ? e2ee.sealKey(key, to.vault.me.publicKey, e2ee.keyContext.room(room, version)) : e2ee.wrapKey(key, m.vault.spaceKeys.get(space).get(sv), e2ee.keyContext.roomBySpace(room, version, space, sv));
  const text = to ? e2ee.grantMessage.user({ kind: 'room', targetId: room, version, userId: to.user.id, publicKey: to.vault.me.publicKey, by, prev, proof, wrapped }) : e2ee.grantMessage.shared({ roomId: room, version, spaceId: space, spaceKeyVersion: sv, by, prev, proof, wrapped });
  return { version, ...(to ? {} : { spaceKeyVersion: sv }), wrapped, prev, proof, sig: e2ee.sign(m.vault.me.signKey, text), ...(to ? { held: e2ee.holdProof(key, { kind: 'room', targetId: room, version, userId: by, publicKey: m.vault.me.publicKey, signPublicKey: m.vault.me.signPublicKey }) } : {}) };
};
const give = (m, room, to, row) => m.api('POST', '/api/keys/grants', { kind: 'room', targetId: room, userId: to.user.id, keys: [row] });
const openAt = (w, room, version) => w.db.prepare('SELECT * FROM room_open_keys WHERE room_id = ? AND version = ?').get(room, version);
const spoil = async (m, room, version) => { for (let i = 0; i < 2; i += 1) await m.api('POST', '/api/keys/requests', { kind: 'room', targetId: room, broken: [version] }); };

test('구성원 한 명이 가짜이거나 깨진 자기 몫을 건네도, 새로 온 사람은 다른 열쇠에 묶이지 않는다', async (t) => {
  for (const how of ['공개 줄도 같은 가짜', '공개 줄은 가짜, 자기 몫은 깨짐', '공개 줄은 진짜', '공개 줄은 진짜인데 안 열린다고 알림', '공개 줄이 없음']) {
    const { w, space, list: [a, m, n] } = await team(t, ['owner', 'other', 'fourth']);
    const room = await make(a, space), fake = e2ee.newKey();
    await write(a, room, '글');
    await join(m, room);
    await round([a, m]);
    const real = e2ee.keyFingerprint(a.vault.roomKeys.get(room).get(1)), bound = (x) => Object.values(x.vault.trust.acc[`r:${room}`] || {});
    n.hooks.before = (method, path) => { if (path.startsWith('/api/keys')) throw new Error('offline'); }; // 들어왔지만 열쇠는 아직 못 읽었어요
    await join(n, room);
    const row = fakeFor(m, room, space, 1, how.endsWith('깨짐') ? e2ee.newKey() : fake, n);
    if (how.endsWith('깨짐')) { row.wrapped = e2ee.sealKey(fake, m.vault.me.publicKey, e2ee.keyContext.room(room, 1)); row.sig = e2ee.sign(m.vault.me.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: room, version: 1, userId: n.user.id, publicKey: n.vault.me.publicKey, by: m.user.id, prev: 0, proof: '', wrapped: row.wrapped })); }
    assert.equal((await give(m, room, n, row)).added, 1, how);
    if (how.includes('가짜')) assert.equal((await fill(m, room, fakeFor(m, room, space, 1, fake), { differs: true })).added, 1, how);
    if (how.endsWith('알림')) await spoil(m, room, 1);
    if (how.endsWith('없음')) w.db.prepare('DELETE FROM room_open_keys WHERE room_id = ?').run(room);
    a.off(); m.off();
    const N1 = await again(w, n);
    await read(N1, room);
    await round([N1], 3);
    const alone = how.includes('진짜');
    assert.deepEqual([await read(N1, room), bound(N1)], alone ? [['글'], [real]] : [['(잠김)'], []], how);
    if (alone) assert.deepEqual(own(w, room, n), [], `가짜 몫은 바로 지우고 다시 받아요: ${how}`);
    if (alone) await write(N1, room, 'N 의 글'); else await assert.rejects(write(N1, room, '아무도 못 여는 글'), { code: 'key_waiting' }, how);
    const back = await again(w, a);
    for (const x of [back, N1]) x.vault.lentLooked.clear();
    await round([back, N1], 3);
    assert.deepEqual([await read(N1, room), bound(N1), asked(back, N1)], [['글', ...(alone ? ['N 의 글'] : [])], [real], []], how);
    w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
    await round([back, N1], 2);
    await write(N1, room, '다음 번호');
    assert.ok((await read(back, room)).includes('다음 번호'), how);
  }
});

test('확인값이 없는 채널에서는 자기 몫을 예전처럼 먼저 받는다', async (t) => {
  const { w, space, list: [a, b, n] } = await team(t);
  const room = await make(a, space);
  await write(a, room, '글');
  await join(b, room);
  await round([a, b]);
  await a.api('POST', `/api/rooms/${room}/leave`); // 만든 사람이 나감
  w.db.prepare('UPDATE rooms SET key_stale = 0 WHERE id = ?').run(room);
  n.vault.sync = async () => {}; // 자기 몫과 공개 줄을 한 번에 보게
  await b.req('POST', `/api/rooms/${room}/members`, { userId: n.user.id });
  delete n.vault.sync;
  await round([n], 1);
  assert.deepEqual([await read(n, room), n.vault.guess.size, [...n.vault.roomKeys.get(room).keys()], n.vault.trust.holders[`r:${room}`]?.[b.user.id]], [['글'], 0, [1], 1]);
});

test('구성원 한 명이 진짜 공개 줄을 안 열린다고 알려도, 새로 온 사람은 아무도 없이 읽고 쓴다', async (t) => {
  // known: 앞 번호를 이미 받은 구성원(지금 번호의 자기 몫만 없음)
  for (const known of [false, true]) for (const maker of [true, false]) for (const text of [true, false]) {
    const how = JSON.stringify({ known, maker, text });
    const { w, space, list: [a, m, n] } = await team(t, ['owner', 'other', 'fourth']);
    const room = await make(a, space);
    await write(a, room, '하나');
    await join(m, room);
    if (known) await join(n, room);
    await round([a, m]);
    n.off();
    w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
    await round([a, m]);
    if (text) await write(a, room, '둘');
    w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, n.user.id);
    if (!maker) w.db.prepare('UPDATE room_keys SET held = NULL WHERE room_id = ?').run(room);
    for (const v of [1, 2]) await spoil(m, room, v);
    assert.deepEqual([keyVersion(w, room), openAt(w, room, 1).bad, openAt(w, room, 2).bad], [2, 1, 1]);
    a.off(); m.off();
    const N1 = await again(w, n), lines = ['하나', ...(text ? ['둘'] : [])];
    if (!known) await join(N1, room);
    await read(N1, room);
    await round([N1], 2);
    assert.deepEqual(await read(N1, room), lines, how);
    const sure = maker && !known; // 만든 사람의 확인값과 맞으면 진짜예요. 아니면 지금 번호의 글을 연 뒤에만 써요
    if (sure || text) { await write(N1, room, 'N 의 글'); lines.push('N 의 글'); } else await assert.rejects(write(N1, room, '아직'), { code: 'key_waiting' }, how);
    assert.equal(N1.vault.trust.acc[`r:${room}`]?.[2] !== undefined, sure, how);
    const back = await again(w, a);
    N1.vault.lentLooked.clear(); back.vault.lentLooked.clear();
    await round([back, N1], 3);
    for (const x of [back, N1]) assert.deepEqual([await read(x, room), x.vault.guess.size, x.vault.roomState(room)], [lines, 0, 'ready'], how);
    assert.deepEqual(asked(back, N1), [], how);
  }
});

test('안 열린다고 알린 줄이 정말 가짜면, 글이 열리지 않아 쓰지 않고 다시 써 보지도 않는다', async (t) => {
  const { w, space, list: [a, m, n, b] } = await team(t, ['owner', 'other', 'fourth', 'mate']);
  const room = await make(a, space);
  await write(a, room, '글');
  for (const x of [m, b]) await join(x, room);
  await round([a, m, b]);
  w.db.prepare('UPDATE room_keys SET held = NULL WHERE room_id = ?').run(room);
  assert.equal((await fill(m, room, fakeFor(m, room, space, 1, e2ee.newKey()), { differs: true })).added, 1);
  await spoil(b, room, 1); // 줄을 바꾼 M 의 말은 더 듣지 않아요
  assert.deepEqual([openAt(w, room, 1).bad, openAt(w, room, 1).created_by], [1, m.user.id]);
  a.off(); m.off(); b.off();
  await join(n, room);
  for (let i = 0; i < 4; i += 1) {
    await read(n, room);
    await n.vault.sync();
    assert.deepEqual([n.vault.roomState(room), n.vault.guess.get(room)?.keys.size, n.vault.guess.get(room)?.refused.size, n.vault.roomKeys.get(room)?.size || 0], ['waiting', 0, 1, 0], String(i));
    await assert.rejects(write(n, room, '아무도 못 여는 글'), { code: 'key_waiting' });
  }
});

test('자기 몫을 받은 번호는, 그사이 앞 번호와 이어지는 가짜로 바뀐 공개 줄에 덮이지 않는다', async (t) => {
  const { w, space, list: [a, b, m] } = await team(t, ['owner', 'mate', 'other']);
  const room = await make(a, space, { invite: [b, m].map((x) => ({ userId: x.user.id })) });
  await write(a, room, '하나');
  await round([a, b, m]);
  b.off();
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await round([a, m]);
  await write(a, room, '둘');
  assert.equal((await fill(m, room, fakeFor(m, room, space, 2, e2ee.newKey()), { differs: true })).added, 1);
  a.off(); m.off();
  const back = await again(w, b);
  assert.deepEqual(await read(back, room), ['하나', '둘']);
  assert.equal(back.vault.trust.acc[`r:${room}`][2], e2ee.keyFingerprint(back.vault.roomKeys.get(room).get(2)));
});

// 고친 앱: 지금 번호의 글을 다른 열쇠로 잠가 올림
const writeWith = async (m, room, key, body) => {
  const keys = m.vault.roomKeys.get(room), v = m.vault.rooms.get(room).version, real = keys.get(v);
  keys.set(v, key);
  try { await write(m, room, body); } finally { keys.set(v, real); }
};
const lying = (w, room) => w.db.prepare("UPDATE room_keys SET held = ? WHERE room_id = ? AND user_id = created_by").run('A'.repeat(43), room); // 만든 사람이 올린 엉터리 확인값
const last = (w, room) => w.db.prepare('SELECT body FROM messages WHERE room_id = ? ORDER BY id DESC LIMIT 1').get(room);
const wipe = (w, room) => w.db.prepare('DELETE FROM messages WHERE room_id = ?').run(room);
const offline = (c) => { c.hooks.before = (method, path) => { if (path.startsWith('/api/keys')) throw new Error('offline'); }; };
const trying = (c, room) => { const g = c.vault.guess.get(room), key = g?.keys.get(g.version); return key ? e2ee.keyFingerprint(key) : ''; };

test('못 여는 글만 보여 물린 진짜 열쇠로 새 글이 열리면, 앱을 다시 켜지 않아도 바로 읽고 쓴다', async (t) => {
  // back: 진짜 글을 쓴 구성원의 앱이 몫을 다시 건네는지(아니면 서버에 줄이 없는 채로)
  for (const back of [true, false]) {
    const { w, space, list: [m, a, n] } = await team(t, ['owner', 'mate', 'fourth']);
    const room = await make(m, space);
    await join(a, room);
    await round([m, a]);
    lying(w, room);
    wipe(w, room);
    w.db.prepare('DELETE FROM room_open_keys WHERE room_id = ?').run(room);
    a.hooks.before = (method, path) => { if (/keys\/open/.test(path)) throw new Error('offline'); };
    await a.req('POST', `/api/rooms/${room}/members`, { userId: n.user.id });
    const real = a.vault.roomKeys.get(room).get(1);
    await writeWith(m, room, e2ee.newKey(), '아무도 못 여는 글');
    m.off();
    for (let i = 0; i < 3; i += 1) { await read(n, room); await n.vault.sync(); }
    assert.deepEqual([await read(n, room), n.vault.roomState(room), own(w, room, n), [...n.vault.guess.get(room).refused.keys()]], [['(잠김)'], 'waiting', [], [e2ee.keyFingerprint(real)]]);
    if (back) delete a.hooks.before; else offline(a);
    await write(a, room, '진짜 글');
    let told = 0;
    n.vault.on('changed', () => { told += 1; });
    n.vault.decryptForRoom(room, KIND.message('chat'), 1, last(w, room).body);
    assert.deepEqual([told, n.vault.roomState(room)], [1, 'ready'], '막힌 화면이 바로 풀려요');
    for (let i = 0; i < 3; i += 1) {
      assert.deepEqual([await read(n, room), n.vault.roomState(room), trying(n, room), n.vault.roomKeys.get(room).size], [['(잠김)', '진짜 글'], 'ready', e2ee.keyFingerprint(real), 0], `${back} ${i}`);
      await round(back ? [a, n] : [n], 1);
    }
    let synced = 0;
    n.vault.scheduleSync = () => { synced += 1; };
    for (let i = 0; i < 2; i += 1) await read(n, room);
    assert.equal(synced, 0, '못 여는 글이 남아 있어도 되풀이해 맞추지 않아요');
    delete n.vault.scheduleSync;
    await write(n, room, 'N 의 글');
    if (back) assert.deepEqual([own(w, room, n), (await read(a, room)).at(-1)], [[1], 'N 의 글']);
    assert.deepEqual(asked(a, n), []);
    const kept = n.vault.guess.get(room), old = [...kept.keys.values(), ...kept.refused.values()];
    assert.ok(kept.refused.size);
    n.vault.lock();
    assert.ok(old.every((k) => k.every((x) => x === 0)), '잠그면 물린 열쇠도 지워요');
  }
});

test('물린 열쇠로 글이 열려도, 써 보고 있던 다른 열쇠를 밀어내지 않는다', async (t) => {
  // N 의 앱이 하나를 물리고 다른 하나를 써 보는 동안(아직 연 글 없음) 물린 열쇠로 잠근 글이 와요. 어느 쪽이 진짜인지는 N 의 앱이 모름
  for (const how of ['진짜를 써 보는 중', '가짜를 써 보는 중']) {
    const { w, space, list: [m, a, f, n] } = await team(t, ['owner', 'mate', 'other', 'fourth']);
    const room = await make(m, space), fake = e2ee.newKey(), good = how.startsWith('진짜');
    for (const x of [a, f]) await join(x, room);
    await round([m, a, f]);
    const real = Buffer.from(a.vault.roomKeys.get(room).get(1)), [first, second] = good ? [fake, real] : [real, fake], id = e2ee.keyFingerprint;
    offline(n);
    await join(n, room);
    // 먼저 써 볼 내 몫과 그다음 써 볼 공개 줄(가짜는 F 가 넣음). 확인값은 둘 다와 맞지 않음
    lying(w, room);
    assert.equal((await give(good ? f : a, room, n, fakeFor(good ? f : a, room, space, 1, first, n))).added, 1, how);
    if (!good) assert.equal((await fill(f, room, fakeFor(f, room, space, 1, second), { differs: true })).added, 1);
    wipe(w, room);
    await writeWith(m, room, e2ee.newKey(), '아무도 못 여는 글');
    a.off(); f.off(); offline(m);
    delete n.hooks.before;
    await n.vault.sync();
    const { body } = last(w, room);
    wipe(w, room); // 못 여는 글은 첫째에만 써 보게
    assert.throws(() => n.vault.decryptForRoom(room, KIND.message('chat'), 1, body), { code: 'key_waiting' });
    await n.vault.sync();
    assert.deepEqual([trying(n, room), [...n.vault.guess.get(room).refused.keys()]], [id(second), [id(first)]], how);
    if (good) await writeWith(m, room, fake, '물린 열쇠의 글'); else await write(m, room, '물린 열쇠의 글');
    for (let i = 0; i < 3; i += 1) {
      assert.deepEqual([await read(n, room), n.vault.roomState(room), trying(n, room)], [['물린 열쇠의 글'], 'waiting', id(second)], `${how} ${i}`);
      await n.vault.sync();
    }
    await assert.rejects(write(n, room, '아직'), { code: 'key_waiting' }, how);
    // 진짜를 써 보던 앱은 진짜 글 하나로 풀리고, 가짜를 써 보던 앱은 자기 몫을 가진 구성원의 앱이 켜지면 풀려요
    if (good) await write(m, room, '진짜 글');
    const next = await again(w, a);
    for (const x of [next, n]) x.vault.lentLooked.clear();
    if (!good) await round([next, n], 3);
    for (let i = 0; i < 3; i += 1) {
      await read(n, room);
      assert.deepEqual([n.vault.roomState(room), id(n.vault.roomKey(room, 1))], ['ready', id(real)], `${how} 뒤 ${i}`);
      await round([next, n], 1);
    }
    await write(n, room, 'N 의 글');
    assert.equal((await read(next, room)).at(-1), 'N 의 글', how);
  }
});

test('물린 적 없는 가짜로 글을 열어 쓰고 있었어도, 그 줄이 사라지면 더 쓰지 않는다', async (t) => {
  const { w, space, list: [m, a, n] } = await team(t, ['owner', 'mate', 'fourth']);
  const room = await make(m, space), fake = e2ee.newKey();
  await join(a, room);
  await round([m, a]);
  const real = Buffer.from(a.vault.roomKeys.get(room).get(1));
  lying(w, room);
  wipe(w, room);
  w.db.prepare('DELETE FROM room_open_keys WHERE room_id = ?').run(room);
  a.hooks.before = (method, path) => { if (/keys\/open/.test(path)) throw new Error('offline'); };
  await a.req('POST', `/api/rooms/${room}/members`, { userId: n.user.id });
  a.off();
  await writeWith(m, room, e2ee.newKey(), '아무도 못 여는 글');
  for (let i = 0; i < 3; i += 1) { await read(n, room); await n.vault.sync(); }
  assert.equal((await fill(m, room, fakeFor(m, room, space, 1, fake))).added, 1);
  offline(m);
  await writeWith(m, room, fake, '가짜 글');
  for (let i = 0; i < 2; i += 1) { await n.vault.sync(); await read(n, room); }
  assert.deepEqual([n.vault.roomState(room), trying(n, room), [...n.vault.guess.get(room).refused.keys()]], ['ready', e2ee.keyFingerprint(fake), [e2ee.keyFingerprint(real)]], '문서에 적힌 한계');
  const back = await again(w, a); // 공개 줄과 내 몫을 모두 진짜로 바꿔요
  await round([back, n], 5);
  await read(n, room);
  assert.deepEqual([own(w, room, n), openAt(w, room, 1).created_by, n.vault.roomState(room), trying(n, room)], [[1], a.user.id, 'waiting', '']);
  await assert.rejects(write(n, room, '아무도 못 여는 글'), { code: 'key_waiting' });
  await write(back, room, '진짜 글');
  await read(n, room);
  assert.deepEqual([n.vault.roomState(room), trying(n, room)], ['ready', e2ee.keyFingerprint(real)]);
  await write(n, room, 'N 의 글');
  assert.equal((await read(back, room)).at(-1), 'N 의 글');
});

test('물린 열쇠는 몇 개까지만 기억하고, 못 여는 글이 많아도 되풀이해 맞추지 않는다', async (t) => {
  const { w, space, list: [a, m, n] } = await team(t, ['owner', 'other', 'fourth']);
  const room = await make(a, space);
  await join(m, room);
  await round([a, m]);
  w.db.prepare('DELETE FROM room_open_keys WHERE room_id = ?').run(room);
  wipe(w, room);
  for (let i = 0; i < 5; i += 1) await writeWith(m, room, e2ee.newKey(), '아무도 못 여는 글');
  a.off(); m.hooks.before = (method, path) => { if (/keys\/open/.test(path)) throw new Error('offline'); };
  offline(n);
  await join(n, room);
  delete n.hooks.before;
  const seen = [];
  for (let i = 0; i < 11; i += 1) {
    const key = e2ee.newKey();
    seen.push(e2ee.keyFingerprint(key));
    assert.equal((await give(m, room, n, fakeFor(m, room, space, 1, key, n))).added, 1, String(i));
    await n.vault.sync(); await read(n, room); await n.vault.sync();
    assert.deepEqual([own(w, room, n), n.vault.guess.get(room).refused.size], [[], Math.min(i + 1, 8)], String(i));
  }
  assert.deepEqual([...n.vault.guess.get(room).refused.keys()], seen.slice(-8));
  let synced = 0;
  n.vault.scheduleSync = () => { synced += 1; };
  for (let i = 0; i < 3; i += 1) await read(n, room);
  assert.equal(synced, 0);
});

test('지금 번호의 줄을 하나도 못 써도, 내 몫이 있는 지난 번호의 글은 읽는다', async (t) => {
  const { w, space, list: [a, b, n] } = await team(t);
  const room = await make(a, space);
  await write(a, room, '옛 글');
  await join(b, room);
  await round([a, b]);
  await a.req('POST', `/api/rooms/${room}/members`, { userId: n.user.id });
  n.off();
  w.db.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  await round([a, b]);
  await write(a, room, '새 글');
  w.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ? AND version = 2').run(room, n.user.id);
  w.db.prepare('UPDATE room_open_keys SET sig = ? WHERE room_id = ? AND version = 2').run('A'.repeat(86), room); // 새 앱이 확인하지 못하는 줄
  a.off(); b.off();
  const N1 = await again(w, n);
  await round([N1]);
  assert.deepEqual([await read(N1, room), N1.vault.roomState(room), N1.vault.roomKeys.get(room).size], [['옛 글', '(잠김)'], 'waiting', 0]);
  const back = await again(w, a);
  await round([back, N1]);
  assert.deepEqual([await read(N1, room), N1.vault.roomState(room)], [['옛 글', '새 글'], 'ready']);
});

test('번호를 만든 사람이 기기를 옮긴 바로 뒤에 꺼져도, 새로 온 사람은 구성원이 건넨 가짜 몫에 묶이지 않는다', async (t) => {
  const { w, space, list: [o, a, m, n] } = await team(t, ['owner', 'mate', 'other', 'fourth']);
  const room = await make(o, space, { invite: [{ userId: a.user.id }] }), fake = e2ee.newKey();
  await write(o, room, '진짜 글');
  await round([o, a]);
  await join(m, room);
  await round([o, a, m]);
  const real = e2ee.keyFingerprint(a.vault.roomKeys.get(room).get(1));
  a.off(); offline(m);
  const next = await w.ask(o.email), [shown] = await o.approval.list();
  await o.approval.approve(shown.requestId, { partial: true });
  o.off();
  assert.equal((await next.recovery.status()).state, 'approved');
  next.hooks.before = (method, path) => { if (method === 'POST' && /\/keys(\/|$)/.test(path) && !path.endsWith('/held')) throw new Error('offline'); }; // 새 번호를 만들기 전에 꺼져요
  await next.start(await next.recovery.finish());
  next.off();
  const rows = w.db.prepare('SELECT user_id, created_by FROM room_keys WHERE room_id = ? ORDER BY created_at, rowid').all(room);
  assert.deepEqual([keyVersion(w, room), rows.at(-1).user_id, rows.at(-1).created_by, rows[0].created_by], [1, o.user.id, o.user.id, o.user.id]);
  const bundle = { vault: { me: { publicKey: n.vault.me.publicKey } }, user: n.user };
  n.off();
  await m.req('POST', `/api/rooms/${room}/members`, { userId: n.user.id });
  delete m.hooks.before;
  assert.equal((await give(m, room, bundle, fakeFor(m, room, space, 1, fake, bundle))).added, 1);
  m.off();
  const N1 = await again(w, n);
  await round([N1]);
  assert.deepEqual([await read(N1, room), e2ee.keyFingerprint(N1.vault.roomKeys.get(room).get(1))], [['진짜 글'], real]);
  await write(N1, room, 'N 의 글');
  const back = await again(w, a);
  await round([back, N1], 5);
  await write(back, room, 'A 의 글');
  for (const x of [back, N1]) assert.deepEqual([await read(x, room), x.vault.roomState(room)], [['진짜 글', 'N 의 글', 'A 의 글'], 'ready']);
  assert.deepEqual([asked(back, N1), back.problems.map((e) => e.code)], [[], []]);
});
