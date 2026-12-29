// 북마크 함께 쓰기(GET·POST /api/me/bookmarks): 메시지 번호와 때만 두고, 나중에 누른 것이 이기고, 뺀 것은 되살아나지 않고, 내 기기에만 알려요
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { until } from './support/until.mjs';

const DAY = 864e5;
const PATH = '/api/me/bookmarks';
let srv, base, clock = Date.parse('2026-12-27T03:00:00.000Z');
const T = {}, ID = {};
const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const start = (options = {}) => createRoomServer({ rateLimit: false, allowedDomain: 'example.com', clock: () => clock, ...options });
before(async () => {
  srv = start();
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  for (const who of ['a', 'b']) await call('POST', '/api/signup', { email: `${who}@example.com`, name: `${who} 사람`, password: `password-test-${who}` });
  T.a = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-a' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.a)).users.filter((u) => u.status === 'pending')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: false }, T.a);
  T.a2 = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-a' })).token; // 같은 사람의 다른 기기
  T.b = (await call('POST', '/api/login', { email: 'b@example.com', password: 'password-test-b' })).token;
  for (const u of srv.db.prepare('SELECT id, email FROM users').all()) ID[u.email[0]] = u.id;
});
after(() => srv.close());

const post = (items, token = T.a) => call('POST', PATH, { items }, token);
const list = async (token = T.a) => (await call('GET', PATH, null, token)).items;
const add = (messageId, over = {}) => ({ roomId: 7, messageId, on: true, ago: 0, ...over });
const drop = (messageId, over = {}) => add(messageId, { on: false, ...over });
const ids = async (token) => (await list(token)).map(([, id]) => id).sort((x, y) => x - y);
const listen = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.got = [];
  s.on('message', (text) => { const m = JSON.parse(text); if (m.type === 'bookmarks.changed') s.got.push(m); if (m.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});

test('로그인한 본인만 읽고 쓰고, 다른 사람의 북마크는 보이지 않음', async () => {
  assert.equal((await call('GET', PATH)).status, 401);
  assert.equal((await call('POST', PATH, { items: [] })).status, 401);
  assert.deepEqual(await list(), []);
  const out = await post([add(11)]);
  assert.equal(out.status, 200);
  assert.deepEqual(out.items, [{ roomId: 7, messageId: 11, on: true, at: clock }]);
  assert.deepEqual(await list(T.a2), [[7, 11, clock]], '같은 사람의 다른 기기');
  assert.deepEqual(await list(T.b), []);
  clock += 1000;
});

test('서버에는 번호와 때만 남음(글 내용·미리보기·이름을 함께 보내도 버림)', async () => {
  await post([{ ...add(12), body: '비밀 본문', preview: '비밀', threadId: 3, roomTitle: '비밀 채널' }]);
  const cols = srv.db.prepare('PRAGMA table_info(bookmarks)').all().map((c) => c.name).sort();
  assert.deepEqual(cols, ['at', 'message_id', 'off', 'room_id', 'user_id']);
  assert.doesNotMatch(JSON.stringify(srv.db.prepare('SELECT * FROM bookmarks').all()), /비밀/);
  assert.doesNotMatch(JSON.stringify(await call('GET', PATH, null, T.a)), /비밀|threadId/);
  await post([drop(12)]);
  clock += 1000;
});

test('나중에 누른 것이 이김: 끊긴 동안 먼저 누른 것이 늦게 올라와도 뒤집지 못함', async () => {
  await post([add(20)]);
  clock += 60e3;
  await post([drop(20)], T.a2); // 다른 기기에서 뺌
  clock += 1000;
  const late = await post([add(20, { ago: 30e3 })]); // 30초 전에(빼기보다 먼저) 누른 것
  assert.equal(late.items[0].on, false, '뺀 것이 되살아나지 않음');
  assert.ok(!(await ids()).includes(20));
  const newer = await post([add(20, { ago: 100 })]);
  assert.equal(newer.items[0].on, true, '뺀 뒤에 다시 넣은 것은 들어감');
  await post([drop(20)]);
  clock += 1000;
});

test('앱이 서버 시계로 적은 누른 때(chosenAt)가 있으면 가는 데 걸린 시간을 빼고 견줌. 맞지 않는 때는 보지 않음', async () => {
  const at = (ms) => new Date(ms).toISOString(), t0 = clock;
  assert.equal((await call('GET', PATH, null, T.a)).now, at(t0), '목록과 함께 지금 서버 시계를 알려 줌');
  clock = t0 + 1500; // 1.5초 걸려 닿음
  assert.equal((await post([add(771, { chosenAt: at(t0) })])).items[0].at, t0);
  assert.deepEqual((await post([drop(771, { ago: 1200, chosenAt: at(t0 + 300) })])).items, [{ roomId: 7, messageId: 771, on: false, at: t0 + 300 }], '늦게 닿은 것보다 나중에 누른 것이 이김');
  for (const [id, chosenAt] of [[772, at(t0 + 864e5)], [773, at(t0 - 864e5)], [774, '어제'], [775, 5], [776, undefined]]) assert.equal((await post([add(id, { chosenAt })])).items[0].at, clock, `${chosenAt}: 닿은 때로 봄`);
  assert.equal((await post([add(777, { chosenAt: at(clock + 400) })])).items[0].at, clock, '지금보다 뒤일 수 없음');
  await post([771, 772, 773, 774, 775, 776, 777].map((id) => drop(id)).map((x) => ({ ...x, base: undefined })));
  clock += 10_000;
});

test('느린 연결에서 넣고 바로 뺀 것: 넣은 답을 보고 뺀 것은 때가 앞서도 그대로 들어감', async () => {
  // 넣기는 0초에 눌러 2초 뒤에 닿았고(서버는 2초로 적음), 빼기는 1초에 누름
  const { items: [row] } = await post([add(21)]);
  const off = await post([drop(21, { ago: 1000, base: row.at })]);
  assert.equal(off.items[0].on, false);
  assert.ok(off.items[0].at > row.at, '때는 줄마다 늘 앞으로만 감');
  assert.equal((await post([drop(21, { ago: 1000, base: row.at })])).items[0].on, false, '답을 잃고 다시 보내도 같음');
  clock += 1000;
});

test('함께 쓰기 전부터 기기에 있던 것: 없으면 더하고, 이미 있으면 그대로, 뺐던 것이면 되살리지 않음', async () => {
  await post([add(30), add(31)]);
  clock += 1000;
  await post([drop(31)]);
  const before = (await list()).find(([, id]) => id === 30);
  const out = await post([{ roomId: 7, messageId: 30, on: true, seq: 9 }, { roomId: 7, messageId: 31, on: true, seq: 8 }, { roomId: 7, messageId: 32, on: true, seq: 7 }, { roomId: 7, messageId: 33, on: true, seq: 6 }], T.a2);
  assert.deepEqual(out.items.map((x) => [x.messageId, x.on]), [[30, true], [31, false], [32, true], [33, true]]);
  assert.deepEqual((await list()).find(([, id]) => id === 30), before, '이미 있던 것의 때는 그대로');
  const at = Object.fromEntries((await list()).map(([, id, t]) => [id, t]));
  assert.ok(at[32] > at[33] && at[30] > at[32], '기기에 있던 차례를 지키고, 새로 누른 것보다 뒤');
  assert.equal((await post([drop(33)])).items[0].on, false, '넣었던 것을 뺄 수 있음');
  await post([30, 32].map((id) => drop(id)));
  clock += 1000;
});

test('되돌린 서버가 잃은 것을 기기가 전에 받은 때로 다시 올리면 그 때 그대로 들어가고, 그 뒤에 뺀 것은 살아나지 않음', async () => {
  const seq = (messageId, at) => ({ roomId: 7, messageId, on: true, seq: at });
  const [first, off] = [clock, clock + 5000];
  await post([add(70), add(71)]);
  clock = off;
  await post([drop(70), drop(71)]);
  clock += 60_000;
  const out = await post([seq(72, first - DAY), seq(70, first), seq(71, off + 10), seq(73, clock + 400 * DAY)]);
  assert.deepEqual(out.items.map((x) => [x.messageId, x.on, x.at]), [
    [72, true, first - DAY], // 줄이 없음: 받은 때 그대로
    [70, false, off], // 뺀 것이 나중
    [71, true, off + 10], // 뺀 뒤에 다시 넣은 것(그 기록을 잃은 서버)
    [73, true, clock], // 앞날은 지금으로
  ]);
  assert.deepEqual((await post([seq(72, clock)])).items[0].at, first - DAY, '이미 있는 것의 때는 그대로');
  await post([71, 72, 73].map((id) => drop(id)));
  clock += 1000;
});

test('바뀐 것만 내 모든 연결에 알리고, 바뀐 것이 없으면 알리지 않음', async () => {
  const [mine, other, stranger] = await Promise.all([listen(T.a), listen(T.a2), listen(T.b)]);
  try {
    const { items: [row] } = await post([add(40)]);
    await until(() => mine.got.length === 1 && other.got.length === 1);
    assert.deepEqual(other.got[0], { type: 'bookmarks.changed', items: [row] });
    await post([{ roomId: 7, messageId: 40, on: true, seq: 1 }], T.a2); // 이미 있음
    await post([add(40, { ago: 50e3 })], T.a2); // 먼저 누른 것
    clock += 1000;
    await post([drop(40)]);
    await until(() => other.got.length >= 2);
    assert.deepEqual(other.got.map((m) => m.items[0].on), [true, false]);
    assert.deepEqual(stranger.got, []);
  } finally { for (const s of [mine, other, stranger]) s.close(); }
});

test('모양이 틀린 것은 받지 않고, 그 글이 있는지는 알려 주지 않음', async () => {
  for (const items of [undefined, null, 'x', {}, [null], [1], [{ roomId: 0, messageId: 1, on: true, ago: 0 }], [{ roomId: 1, messageId: 1.5, on: true, ago: 0 }], [{ roomId: 1, messageId: '2', on: true, ago: 0 }],
    [{ roomId: 1, messageId: 2, on: 1, ago: 0 }], [{ roomId: 1, messageId: 2, on: true }], [{ roomId: 1, messageId: 2, on: false, seq: 1 }], [{ roomId: 1, messageId: 2, on: true, seq: 0 }], [{ roomId: 1, messageId: 2, on: true, ago: -1 }], [{ roomId: 1, messageId: 2, on: true, ago: '3' }],
    Array.from({ length: 501 }, (_, i) => add(i + 1))]) {
    const out = await post(items);
    assert.deepEqual([out.status, out.error?.code], [400, 'bad_bookmarks'], JSON.stringify(items)?.slice(0, 80));
  }
  // 남의 채널 글이든 없는 글이든 답이 같아요(방 번호를 떠볼 수 없음)
  const room = (await call('POST', '/api/rooms', { title: '남의 채널' }, T.b)).room;
  const { messages: [msg] } = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '남의 글' }, T.b);
  const [real, none] = (await post([{ roomId: room.id, messageId: msg.id, on: true, ago: 0 }, { roomId: 999999, messageId: 999999, on: true, ago: 0 }])).items;
  assert.deepEqual(Object.keys(real), Object.keys(none));
  assert.deepEqual([real.on, none.on], [true, true]);
  assert.equal((await call('GET', `/api/rooms/${room.id}/messages/${msg.id}`, null, T.a)).status, 404, '북마크했다고 읽을 수 있게 되지 않음');
  await post([{ roomId: room.id, messageId: msg.id, on: false, ago: 0 }, { roomId: 999999, messageId: 999999, on: false, ago: 0 }]);
  clock += 1000;
});

test('기기가 알려 준 때가 앞날이거나 아주 오래돼도 서버 시계를 벗어나지 않음', async () => {
  const old = (await post([add(50, { ago: 9e15 })])).items[0];
  assert.ok(old.on && old.at > 0 && old.at <= clock);
  await post([drop(50, { base: old.at })]);
  clock += 1000;
});

test('답마다 지금 서버 시계를 싣고, 서버 시계가 뒤로 간 뒤 지금 누른 것은 앞날로 적힌 것에 지지 않음', async () => {
  const was = clock; const now = () => new Date(clock).toISOString();
  assert.equal((await post([add(70)])).now, now());
  clock -= 600e3;
  for (const [press, on] of [[drop, false], [add, true], [drop, false]]) { // 바탕(base)을 모르는 기기에서
    const out = await post([press(70)]);
    assert.deepEqual([out.items[0].on, (await ids()).includes(70), out.now], [on, on, now()]);
  }
  clock = was + 1000;
  assert.deepEqual([(await post([add(70)])).items[0].on, (await post([drop(70, { ago: 500 })])).items[0].on], [true, true], '시계가 따라잡으면 다시 나중에 누른 것이 이김');
  await post([drop(70, { base: clock })]);
  clock += 1000;
  // 1초까지 앞선 것은 잇달아 적으며 밀린 것이라 전과 같이 견줌
  await post([add(71)]);
  for (const [back, on] of [[1000, true], [1, false]]) { clock -= back; assert.equal((await post([drop(71, { ago: 500 })])).items[0].on, on, `${back}`); }
  clock = was + 3000;
});

test('한 사람이 둘 수 있는 수를 넘으면 더 넣지 않고(답에서 빠짐), 이미 있던 것은 그대로', async () => {
  const user = ID.b, put = srv.db.prepare('INSERT INTO bookmarks (user_id, room_id, message_id, at, off) VALUES (?, 1, ?, ?, 0)');
  srv.db.exec('BEGIN');
  for (let i = 1; i <= 4999; i++) put.run(user, i, i);
  srv.db.exec('COMMIT');
  const out = await post([add(8001), add(8002), add(1, { roomId: 1 })], T.b);
  assert.deepEqual(out.items.map((x) => x.messageId), [8001, 1], '한 자리만 남아 둘째는 들어가지 않음');
  assert.equal((await list(T.b)).length, 5000);
  clock += 1000;
  await post([drop(8001)], T.b);
  assert.deepEqual((await post([add(8002)], T.b)).items.map((x) => x.on), [true], '자리가 나면 들어감');
  srv.db.prepare('DELETE FROM bookmarks WHERE user_id = ?').run(user);
});

test('뺀 표시는 5,000개를 넘으면 오래된 것부터 지우고 지금 있는 것은 건드리지 않음', async () => {
  const user = ID.b, put = srv.db.prepare('INSERT INTO bookmarks (user_id, room_id, message_id, at, off) VALUES (?, 1, ?, ?, ?)');
  srv.db.exec('BEGIN');
  for (let i = 1; i <= 5000; i++) put.run(user, i, clock - DAY + i, 1);
  put.run(user, 9001, 5, 0); // 아주 오래된, 지금 있는 북마크
  srv.db.exec('COMMIT');
  await post([drop(9002), drop(9003)], T.b);
  clock += 1000;
  const left = srv.db.prepare('SELECT message_id AS id FROM bookmarks WHERE user_id = ? AND off = 1 ORDER BY at').all(user).map((r) => r.id);
  assert.equal(left.length, 5000);
  assert.ok(!left.includes(1) && !left.includes(2) && left.includes(3) && left.includes(9003));
  assert.deepEqual(await ids(T.b), [9001]);
  srv.db.prepare('DELETE FROM bookmarks WHERE user_id = ?').run(user);
});

test('뺀 표시는 아무리 오래돼도 남아, 몇 해 꺼져 있던 기기가 뺀 것을 되살리지 못함', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-marks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'rooms.db');
  const first = start({ dbPath });
  first.db.prepare("INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, created_at) VALUES ('c@example.com', 'c', '', '', 0, '', '', '', '', '2026-01-01')").run();
  const user = first.db.prepare("SELECT id FROM users WHERE email = 'c@example.com'").get().id;
  const put = first.db.prepare('INSERT INTO bookmarks (user_id, room_id, message_id, at, off) VALUES (?, 1, ?, ?, ?)');
  put.run(user, 1, clock - 900 * DAY, 1);
  put.run(user, 3, clock - 900 * DAY, 0);
  await first.close();
  const again = start({ dbPath });
  t.after(() => again.close());
  assert.deepEqual(again.db.prepare('SELECT message_id AS id FROM bookmarks ORDER BY id').all().map((r) => r.id), [1, 3]);
});

test('계정을 지우면 그 사람의 북마크도 지워지고 다른 사람의 것은 남음', async () => {
  await post([add(60)]);
  await post([add(60)], T.b);
  assert.equal(srv.eraseAccount(ID.b, '2026-12-27T03:00:00.000Z'), true);
  const left = srv.db.prepare('SELECT DISTINCT user_id AS id FROM bookmarks').all().map((r) => r.id);
  assert.deepEqual(left, [ID.a]);
});

test('너무 자주 보내면 잠시 뒤에 하라고 답함', async (t) => {
  const limited = start({ rateLimit: true });
  t.after(() => limited.close());
  await new Promise((r) => limited.server.listen(0, '127.0.0.1', r));
  const was = base;
  base = `http://127.0.0.1:${limited.server.address().port}`;
  t.after(() => { base = was; });
  await call('POST', '/api/signup', { email: 'd@example.com', name: 'd 사람', password: 'password-test-d' });
  const token = (await call('POST', '/api/login', { email: 'd@example.com', password: 'password-test-d' })).token;
  const codes = [];
  for (let i = 0; i < 61; i++) codes.push((await rawCall('POST', PATH, { items: [add(i + 1)] }, token)).status);
  assert.deepEqual([codes.slice(0, 60).every((c) => c === 200), codes[60]], [true, 429]);
});
