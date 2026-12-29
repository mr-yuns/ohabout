// 내가 낀 스레드 모두(GET /api/my-threads): 무엇이 들어가고 무엇이 빠지는지, 커서로 이어 받아도 빠지거나 겹치지 않는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { createRoomServer, MY_THREAD_CHECK_SQL, MY_THREADS_COUNT_SQL, MY_THREADS_DIRECT_SQL, MY_THREADS_SQL, myThreadsQueries, pageMyThreads, scanMyThreads, UNREAD_THREADS_SQL } from '../src/server.js';
import { addBlocks, fillRooms } from '../scripts/rooms-fixture.mjs';
import { appClient, PROTO_HEADER } from './support/client.js';

/** 끝까지 이어 받은 줄. 쪽마다 limit 을 넘지 않는지도 봐요. */
function readAll(q, user, { top, limit, max, budgetMs }) {
  const out = [];
  for (let before = top, n = 0; before; n++) {
    assert.ok(n < 10000, '끝나지 않음');
    const page = pageMyThreads(q, user, { before, limit, max, budgetMs });
    assert.ok(page.rows.length <= limit);
    assert.ok(page.next === null || page.next < before, '커서는 늘 앞으로');
    out.push(...page.rows);
    before = page.next;
  }
  return out;
}

// SQL 을 쓰지 않고 줄 하나씩 따져 만든 답
function expected(db, user) {
  const spaces = new Set(db.prepare('SELECT sm.space_id AS id FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.user_id = ? AND s.deleted_at IS NULL').all(user).map((r) => r.id));
  const from = new Map(db.prepare('SELECT m.room_id, m.from_id, r.space_id, r.archived FROM members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ?').all(user).filter((m) => !m.archived && spaces.has(m.space_id)).map((m) => [m.room_id, m.from_id]));
  const blocked = new Set(db.prepare('SELECT target_id FROM user_blocks WHERE user_id = ?').all(user).map((r) => r.target_id));
  const all = db.prepare('SELECT id, room_id, thread_id, author_id, deleted, meta FROM messages ORDER BY id').all();
  const authorOf = new Map(all.map((m) => [m.id, m.author_id]));
  const calls = (m) => { const meta = JSON.parse(m.meta); return !m.deleted && !blocked.has(m.author_id) && (meta.mentionAll === true || (meta.mentions || []).includes(user)); };
  const rootCalls = new Set(all.filter((m) => !m.thread_id && calls(m)).map((m) => m.id));
  const threads = new Map();
  for (const m of all) {
    if (!m.thread_id || m.deleted || blocked.has(m.author_id) || !from.has(m.room_id) || m.thread_id <= from.get(m.room_id)) continue;
    const t = threads.get(m.thread_id) || threads.set(m.thread_id, { roomId: m.room_id, threadId: m.thread_id, mine: authorOf.get(m.thread_id) === user || rootCalls.has(m.thread_id) }).get(m.thread_id);
    t.lastId = m.id;
    if (m.author_id === user || calls(m)) t.mine = true;
  }
  return [...threads.values()].filter((t) => t.mine).sort((a, b) => b.lastId - a.lastId).map((t) => [t.roomId, t.threadId, t.lastId]);
}

test('무작위 자료: 바로 찾기와 훑기가 모두, 나간 채널·들어오기 전·보관·지운 워크스페이스·지운 답글·차단을 섞어도 하나씩 따진 답과 같고, 쪽을 나눠도 빠지거나 겹치지 않음', () => {
  const seen = { threads: 0, blocked: 0, pages: 0, rootCalls: 0 };
  for (const seed of [31, 32, 33]) {
    const db = openDb(':memory:');
    fillRooms(db, { seed, users: 10, rooms: 12, messages: 3000, memberRate: 0.6, realistic: false });
    addBlocks(db, { seed, users: 10, rate: 0.2 });
    seen.blocked += db.prepare('SELECT COUNT(*) AS n FROM user_blocks').get().n;
    // 원글에서 부른 것과 나중에 고쳐서 부르거나 뺀 것도 섞어요(고치기는 트리거가 받아요)
    const setMeta = db.prepare('UPDATE messages SET meta = ? WHERE id = ?');
    for (const { id, meta } of db.prepare("SELECT id, meta FROM messages WHERE thread_id IS NULL AND kind = 'chat' AND deleted = 0").all()) {
      const m = JSON.parse(meta);
      if (id % 5 === 0) { m.mentions = [1 + (id % 10)]; seen.rootCalls++; } else if (id % 97 === 0) m.mentionAll = true; else if (id % 7 === 0) { delete m.mentions; delete m.mentionAll; } else continue;
      setMeta.run(JSON.stringify(m), id);
    }
    const q = myThreadsQueries(db);
    for (let user = 1; user <= 10; user++) {
      const want = expected(db, user);
      seen.threads += want.length;
      for (const [limit, max, budgetMs] of [[7, 3000], [100, 3000], [7, 3000, 0], [100, 3000, 0], [7, 0], [100, 0], [100, 0, 0]]) { // budgetMs 0: 쪽마다 시간이 다 되어도
        const rows = readAll(q, user, { top: 3001, limit, max, budgetMs });
        assert.deepEqual(rows.map((r) => [r.roomId, r.threadId, r.lastId]), want, `씨앗 ${seed}, 사용자 ${user}, 쪽 ${limit}, ${max ? '바로' : '훑기'}, 예산 ${budgetMs ?? '그대로'}`);
        if (want.length > limit) seen.pages++;
      }
      // 새 답글 목록에 있는 스레드는 모두 여기에도 있어요(굵게 보일 자리가 있음)
      const ids = new Set(want.map((w) => w[1]));
      for (const u of db.prepare(UNREAD_THREADS_SQL).all(user, 0)) assert.ok(ids.has(u.threadId), `새 답글 스레드 ${u.threadId}`);
    }
    db.close();
  }
  for (const [name, n] of Object.entries(seen)) assert.ok(n > 10, `${name} 가 너무 적음: ${n}`);
});

test('한 쪽 모으기: 시간이 다 되면 모은 만큼만 주고, 이어 받으면 나머지가 옴', () => {
  const ids = [99000, 60000, 50, 3];
  const read = (low, top, n) => ids.filter((id) => id > low && id < top).slice(0, n).map((lastId) => ({ lastId }));
  let now = 0;
  const slow = { clock: () => (now += 40), budgetMs: 80 };
  const first = scanMyThreads(read, { before: 100001, limit: 30, ...slow });
  assert.deepEqual(first.rows.map((r) => r.lastId), [99000]);
  assert.equal(first.next, 92001, '답글이 없는 구간을 지나도 읽는 폭을 넓히지 않음');
  assert.ok(first.next > 1);
  const got = [...first.rows];
  for (let before = first.next; before;) { const page = scanMyThreads(read, { before, limit: 30, ...slow }); got.push(...page.rows); before = page.next; }
  assert.deepEqual(got.map((r) => r.lastId), ids);
  const quick = scanMyThreads(read, { before: 100001, limit: 30, clock: () => 0 });
  assert.deepEqual([quick.rows.length, quick.next], [4, null]);
  assert.deepEqual(scanMyThreads(read, { before: 1, limit: 30 }), { rows: [], next: null }, '글이 하나도 없는 서버');
});

test('바로 찾기: 마지막 답글이 최근인 것부터 한 쪽이 찰 때까지만 확인하고, 고쳐서 뺀 멘션만 많으면 시간이 다 된 데서 이어 받게 함', () => {
  const db = openDb(':memory:');
  fillRooms(db, { seed: 5, users: 3, rooms: 1, messages: 5, memberRate: 1 });
  db.exec('UPDATE members SET from_id = 0; UPDATE rooms SET archived = 0, space_id = (SELECT id FROM spaces WHERE is_default = 1); INSERT OR IGNORE INTO space_members (space_id, user_id, joined_at) SELECT (SELECT id FROM spaces WHERE is_default = 1), id, 1 FROM users; DELETE FROM user_blocks');
  const ins = db.prepare("INSERT INTO messages (room_id, kind, author_id, body, meta, created_at, thread_id) VALUES (1, 'chat', 2, 'x', ?, 't', ?)");
  const call = (n) => Array.from({ length: n }, () => { const root = Number(ins.run('{}', null).lastInsertRowid); return [root, Number(ins.run('{"mentions":[1]}', root).lastInsertRowid)]; });
  const old = call(40); const quit = call(200);
  const real = myThreadsQueries(db);
  let looked = 0;
  const q = { ...real, check: { get: (...a) => { looked += 1; return real.check.get(...a); } } };
  const first = pageMyThreads(q, 1, { before: 1e9, limit: 30, budgetMs: 1e9 });
  assert.deepEqual([first.rows.length, looked], [30, 30]);
  assert.deepEqual(first.rows.map((r) => r.threadId), quit.slice(-30).reverse().map(([root]) => root));
  for (const [, id] of quit) db.prepare("UPDATE messages SET meta = '{}' WHERE id = ?").run(id);
  looked = 0;
  let now = 0;
  const slow = { budgetMs: 15, clock: () => (now += 1) }; // 하나 확인할 때마다 1ms
  const cut = pageMyThreads(q, 1, { before: 1e9, limit: 30, ...slow });
  assert.ok(looked <= 16, `한 요청에 확인한 수 ${looked}`);
  assert.deepEqual([cut.rows, typeof cut.next], [[], 'number'], '빈 쪽이어도 이어 받을 자리가 있음');
  const got = []; let asks = 0;
  for (let before = 1e9; before; asks++) { const page = pageMyThreads(q, 1, { before, limit: 30, ...slow }); assert.ok(page.next === null || page.next < before); got.push(...page.rows.map((r) => r.threadId)); before = page.next; }
  assert.deepEqual(got, [...old].reverse().map(([root]) => root));
  assert.ok(asks > 10 && asks < 40, `요청 ${asks}번`);
  assert.equal(pageMyThreads(q, 1, { before: 1e9, limit: 40, budgetMs: 1e9 }).next, null, '마지막 줄까지 꼭 맞게 찼으면 끝');
  db.close();
});

test('찾는 길: 사람의 스레드를 표에서 바로 찾고, 훑을 때도 답글 인덱스를 방마다 범위로 읽음(글 전체를 훑지 않음)', () => {
  const db = openDb(':memory:');
  const planOf = (sql, ...args) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail);
  const scan = planOf(MY_THREADS_SQL, 1, 0, 10, 30);
  assert.ok(scan.some((d) => /SEARCH x USING INDEX messages_replies \(room_id=\? AND id>\? AND id<\?\)/.test(d)), scan.join('\n'));
  const direct = planOf(MY_THREADS_DIRECT_SQL, 1, 10);
  for (const plan of [direct, planOf(MY_THREADS_COUNT_SQL, 1, 30)]) assert.ok(plan.some((d) => /SEARCH p USING PRIMARY KEY \(room_id=\? AND user_id=\? AND thread_id>\?\)/.test(d)), plan.join('\n'));
  assert.ok(direct.some((d) => /SEARCH y USING INDEX messages_thread \(thread_id=\?\)/.test(d)), direct.join('\n'));
  const check = planOf(MY_THREAD_CHECK_SQL, 1, 10);
  assert.ok(check.some((d) => /SEARCH x USING INTEGER PRIMARY KEY/.test(d)), check.join('\n'));
  for (const plan of [scan, direct, check]) assert.ok(!plan.some((d) => /^SCAN (x|y|t|m|r|p)\b/.test(d)), plan.join('\n'));
  db.close();
});

test('낀 사람 표: 옛 DB 를 열면 한 번 채우고(두 번 열어도 그대로), 넣고 고칠 때는 트리거가 같은 줄을 적음. 표시 없이 실패하면 되돌림', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-people-'));
  try {
    const path = join(dir, 'rooms.db');
    let db = openDb(path);
    fillRooms(db, { seed: 41, users: 8, rooms: 6, messages: 1500, memberRate: 0.7, realistic: false });
    db.exec(`UPDATE messages SET meta = '{"mentions":[2,"x"]}' WHERE id % 11 = 0 AND deleted = 0; UPDATE messages SET meta = '{"mentionAll":true}' WHERE id % 113 = 0 AND deleted = 0;
      UPDATE messages SET meta = '깨진 글' WHERE id = (SELECT MAX(id) FROM messages WHERE kind = 'system' AND thread_id IS NULL)`);
    const people = () => db.prepare('SELECT room_id, user_id, thread_id FROM thread_people ORDER BY 1, 2, 3').all().map((r) => Object.values(r).join(':'));
    const byTrigger = new Set(people());
    assert.ok(byTrigger.size > 200 && [...byTrigger].some((x) => x.split(':')[1] === '0'));
    db.exec("DROP TABLE thread_people; DROP TRIGGER thread_people_on_reply; DROP TRIGGER thread_people_on_edit; DELETE FROM meta WHERE key = 'thread_people_1'");
    db.exec("CREATE TRIGGER fail_mark BEFORE INSERT ON meta WHEN NEW.key = 'thread_people_1' BEGIN SELECT RAISE(ABORT, 'mark failed'); END");
    db.close();
    assert.throws(() => openDb(path), /mark failed/);
    const raw = new DatabaseSync(path); // 다음에 켤 때 처음부터 다시 채워요
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM thread_people').get().n, 0);
    raw.exec('DROP TRIGGER fail_mark'); raw.close();
    db = openDb(path);
    const filled = people();
    assert.ok(filled.length > 200);
    for (const x of filled) assert.ok(byTrigger.has(x), `트리거가 적지 않은 줄 ${x}`); // 트리거 쪽에는 고치기 전의 것이 더 있을 수 있어요
    db.exec('DELETE FROM thread_people WHERE thread_id % 2 = 0');
    const left = people();
    db.close(); db = openDb(path);
    assert.deepEqual(people(), left, '두 번째부터는 다시 채우지 않음');
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('낀 사람 표: 바깥 문장이 어떤 충돌 규칙(OR ABORT·FAIL·ROLLBACK·REPLACE)으로 넣고 고쳐도 떨어지지 않고 같은 줄을 적음', () => {
  const people = new Map();
  for (const or of ['', 'OR ABORT', 'OR FAIL', 'OR ROLLBACK', 'OR IGNORE', 'OR REPLACE']) {
    const db = openDb(':memory:');
    fillRooms(db, { seed: 6, users: 5, rooms: 1, messages: 0, memberRate: 1 });
    const ins = db.prepare(`INSERT ${or} INTO messages (room_id, kind, author_id, body, meta, created_at, thread_id) VALUES (1, 'chat', ?, 'x', ?, 't', ?)`);
    const twice = '{"mentions":[3,3,2],"mentionAll":true}'; // 같은 사람을 두 번, 쓴 사람 스스로도
    const root = Number(ins.run(2, twice, null).lastInsertRowid);
    const reply = Number(ins.run(3, twice, root).lastInsertRowid);
    ins.run(3, twice, root); ins.run(2, '{}', root);
    const edit = db.prepare(`UPDATE ${or} messages SET meta = ? WHERE id = ?`);
    for (const id of [root, reply, reply]) edit.run('{"mentions":[4,4,3],"mentionAll":true}', id);
    people.set(or, db.prepare('SELECT user_id AS u, thread_id - ? AS t FROM thread_people ORDER BY 1').all(root).map((x) => `${x.u}:${x.t}`));
    db.close();
  }
  for (const [or, got] of people) assert.deepEqual(got, ['0:0', '2:0', '3:0', '4:0'], or);
});

test('낀 사람 표: 옛 서버로 되돌린 동안 지운 방의 줄과 지운 계정의 줄은 다음에 켤 때 치움', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-people-'));
  try {
    const path = join(dir, 'rooms.db');
    let db = openDb(path);
    fillRooms(db, { seed: 8, users: 6, rooms: 3, messages: 300, memberRate: 1, realistic: false });
    const count = (where = '1') => db.prepare(`SELECT COUNT(*) AS n FROM thread_people WHERE ${where}`).get().n;
    const kept = count('user_id != 4');
    assert.ok(kept < count());
    db.exec("INSERT INTO thread_people (room_id, user_id, thread_id) VALUES (999, 1, 5), (999, 0, 5); UPDATE users SET status = 'deleted' WHERE id = 4");
    db.close(); db = openDb(path);
    assert.deepEqual([count('room_id = 999'), count('user_id = 4'), count()], [0, 0, kept]);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

async function world(t) {
  const srv = createRoomServer({ rateLimit: false, openerLeadsOrg: true });
  t.after(async () => { await srv.close(); srv.db.close(); });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, route, payload, token) => {
    const r = await fetch(origin + route, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: payload === undefined ? undefined : JSON.stringify(payload) });
    return { status: r.status, ...await r.json() };
  };
  const app = appClient(raw);
  const people = {};
  for (const name of ['kim', 'lee', 'park']) {
    const body = { email: `${name}@example.com`, name, password: 'ohabout-threads-2026' };
    const id = (await app('POST', '/api/signup', body)).user.id;
    if (people.kim) { const ok = await app('POST', `/api/admin/users/${id}`, { status: 'active' }, people.kim.token); assert.equal(ok.status, 200, JSON.stringify(ok)); }
    people[name] = { id, token: (await app('POST', '/api/login', body)).token };
  }
  const { kim, lee, park } = people;
  const room = (await app('POST', '/api/rooms', { title: '배포 준비', invite: [{ userId: lee.id }] }, kim.token)).room.id;
  await app.syncAll();
  const say = async (who, body, more = {}) => { const r = await app('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body, ...(more.threadId ? { threadId: more.threadId } : {}), ...(more.mentions ? { mentions: more.mentions } : {}) }, who.token); assert.equal(r.status, 200, JSON.stringify(r)); return r.messages[0]; };
  const list = async (who, query = '') => { const r = await raw('GET', `/api/my-threads${query}`, undefined, who.token); assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  const ids = async (who) => (await list(who)).threads.map((x) => x.threadId);
  return { srv, app, raw, kim, lee, park, room, say, list, ids };
}

test('주소: 시작했거나 답했거나 불린 스레드가 최근 차례로 오고, 읽어도 남으며 새 답글 수만 0이 됨', async (t) => {
  const { app, raw, kim, lee, room, say, list, ids } = await world(t);
  const a = await say(kim, '내가 시작'); const b = await say(lee, '남이 시작, 내가 답'); const c = await say(lee, '남이 시작, 나를 부름'); const d = await say(lee, '나와 상관없음'); await say(kim, '답글 없음');
  const a1 = await say(lee, '답', { threadId: a.id });
  await say(kim, '제가 볼게요', { threadId: b.id });
  await say(lee, '@kim 봐 주세요', { threadId: c.id, mentions: [kim.id] });
  await say(lee, '혼잣말', { threadId: d.id });
  const e = await say(lee, '@kim 원글에서만 불러요', { mentions: [kim.id] });
  assert.ok(!(await ids(kim)).includes(e.id), '답글이 없으면 스레드가 아님');
  let got = await list(kim);
  assert.deepEqual(got.threads.map((x) => [x.threadId, x.unread]), [[c.id, 1], [b.id, 0], [a.id, 1]]);
  assert.equal(got.next, null);
  assert.deepEqual(got.threads[2].root, (await raw('GET', `/api/rooms/${room}/threads/${a.id}`, undefined, kim.token)).root, '원글은 스레드를 열었을 때와 같은 모양');
  assert.deepEqual((await app('GET', '/api/my-threads', undefined, kim.token)).threads.map((x) => x.root.body), ['남이 시작, 나를 부름', '남이 시작, 내가 답', '내가 시작'], '앱은 원글을 풀어서 봄');
  assert.deepEqual(Object.keys(got.threads[0]).sort(), ['dm', 'lastAt', 'lastId', 'roomId', 'roomTitle', 'root', 'threadId', 'unread']);
  assert.deepEqual([got.threads[0].roomTitle, got.threads[0].dm], ['배포 준비', false]);
  await app('POST', `/api/rooms/${room}/threads/${a.id}/read`, { lastId: a1.id }, kim.token);
  got = await list(kim);
  assert.deepEqual(got.threads.map((x) => [x.threadId, x.unread]), [[c.id, 1], [b.id, 0], [a.id, 0]], '읽어도 자리는 그대로');
  assert.deepEqual((await raw('GET', '/api/my-threads/unread', undefined, kim.token)).threads.map((x) => Object.keys(x).sort()), [['lastAt', 'lastId', 'roomId', 'root', 'threadId', 'unread']], '옛 앱이 쓰는 새 답글 목록의 답은 그대로');
  await say(lee, '또 답', { threadId: a.id });
  assert.deepEqual(await ids(kim), [a.id, c.id, b.id], '새 답글이 온 스레드가 맨 위로');
  // 커서
  const one = await list(kim, '?limit=1'); const two = await list(kim, `?limit=1&before=${one.next}`); const rest = await list(kim, `?limit=30&before=${two.next}`);
  assert.deepEqual([one, two, rest].flatMap((x) => x.threads.map((y) => y.threadId)), [a.id, c.id, b.id]);
  assert.equal(rest.next, null);
  for (const bad of ['?before=0', '?before=x', '?before=-1', '?limit=0', '?limit=101', '?before=99999999999999999999']) assert.equal((await raw('GET', `/api/my-threads${bad}`, undefined, kim.token)).status, 400, bad);
  assert.equal((await list(kim, '?before=9000000000000000')).threads.length, 3, '아주 큰 번호도 처음부터');
  assert.equal((await raw('GET', '/api/my-threads')).status, 401);
});

test('새지 않음: 지운 글·차단한 사람·들어오기 전·보관·나간 채널', async (t) => {
  const { srv, app, raw, kim, lee, park, room, say, list, ids } = await world(t);
  const a = await say(kim, '비밀 원글'); await say(lee, '비밀 답글', { threadId: a.id });
  const b = await say(lee, '이의 원글'); const mine = await say(kim, '내 답', { threadId: b.id }); await say(lee, '이의 답', { threadId: b.id });
  // 들어오기 전 대화: 뒤에 들어온 사람은 그 스레드에서 불려도 원글을 받지 않아요
  assert.equal((await app('PATCH', `/api/rooms/${room}`, { historyVisible: false }, kim.token)).status, 200);
  const added = await app('POST', `/api/rooms/${room}/members`, { userId: park.id }, kim.token);
  assert.equal(added.status, 200, JSON.stringify(added));
  await app.syncAll();
  await say(lee, '@park 봐 주세요', { threadId: a.id, mentions: [park.id] });
  assert.deepEqual(await ids(park), []);
  // 지운 글: 원글을 지우면 글은 비어서 오고, 하나뿐인 내 답을 지우면 낀 스레드가 아니에요
  await app('DELETE', `/api/rooms/${room}/messages/${a.id}`, undefined, kim.token);
  const gone = (await list(kim)).threads.find((x) => x.threadId === a.id);
  assert.equal(gone.root.deleted, true);
  assert.equal(gone.root.body, '');
  await app('DELETE', `/api/rooms/${room}/messages/${mine.id}`, undefined, kim.token);
  assert.deepEqual(await ids(kim), [a.id]);
  // 차단: 그 사람의 답글만 있던 스레드는 빠지고, 그 사람이 쓴 원글은 가려져요
  await say(kim, '다시 답', { threadId: b.id });
  assert.equal((await raw('PUT', `/api/me/blocks/${lee.id}`, undefined, kim.token)).status, 200);
  const blocked = (await list(kim)).threads;
  assert.deepEqual(blocked.map((x) => x.threadId), [b.id]);
  assert.equal(blocked[0].root.concealed, true);
  assert.equal(blocked[0].root.body, '');
  assert.equal((await raw('DELETE', `/api/me/blocks/${lee.id}`, undefined, kim.token)).status, 200);
  assert.equal((await ids(kim)).length, 2);
  // 보관한 채널은 새 답글 목록처럼 빠지고, 꺼내면 돌아와요
  srv.db.prepare('UPDATE rooms SET archived = 1 WHERE id = ?').run(room);
  assert.deepEqual(await ids(kim), []);
  srv.db.prepare('UPDATE rooms SET archived = 0 WHERE id = ?').run(room);
  // 나간 채널
  assert.ok((await ids(lee)).length);
  assert.equal((await app('POST', `/api/rooms/${room}/leave`, {}, lee.token)).status, 200);
  assert.deepEqual(await ids(lee), []);
});

test('원글에서만 불린 스레드도 답글이 달리면 들어오고, 고쳐서 부르거나 빼면 따라 바뀜. 방을 지우면 낀 사람 줄도 사라짐', async (t) => {
  const { srv, app, kim, lee, room, say, list, ids } = await world(t);
  const patch = async (m, body) => { const r = await app('PATCH', `/api/rooms/${room}/messages/${m.id}`, body, lee.token); assert.equal(r.status, 200, JSON.stringify(r)); };
  const a = await say(lee, '@kim 원글에서만 불러요', { mentions: [kim.id] });
  const b = await say(lee, '나와 상관없음');
  for (const m of [a, b]) await say(lee, '혼잣말', { threadId: m.id });
  assert.deepEqual((await list(kim)).threads.map((x) => [x.threadId, x.unread]), [[a.id, 0]], '새 답글로는 세지 않아요(알림 목록과 같게)');
  await patch(b, { body: '@kim 이제 불러요', mentions: [kim.id] });
  await patch(a, { body: '이제 부르지 않아요', mentions: [] });
  assert.deepEqual(await ids(kim), [b.id]);
  await patch(a, { body: '@모두 봐 주세요', mentions: [], mentionAll: true });
  assert.deepEqual(await ids(kim), [b.id, a.id]);
  assert.ok(srv.db.prepare('SELECT COUNT(*) AS n FROM thread_people WHERE room_id = ?').get(room).n >= 4);
  assert.equal((await app('POST', `/api/rooms/${room}/leave`, {}, lee.token)).status, 200);
  const gone = await app('DELETE', `/api/rooms/${room}`, undefined, kim.token);
  assert.equal(gone.status, 200, JSON.stringify(gone));
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM thread_people').get().n, 0);
});
