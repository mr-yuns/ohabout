// 방 목록을 새 글 사건으로 바로 고친 값이 서버 방 목록 조회와 같은지 봅니다(P3, 설계 H4b). server 의존성이 필요해서 연동 시험 쪽에 둬요.
// 1) 무작위 DB: 글 하나(방 본문·스레드 댓글·질문에 걸린 판정 요청·이미 판정된 요청·안내 줄·차단한 사람 글)를 더한 뒤의 ROOMS_SQL·LAST_MESSAGES_SQL 과 견줘요.
// 2) 실제 서버: 웹소켓으로 온 사건(차단한 사람에게 가려 보내는 글 포함)을 차례로 반영한 목록이 GET /api/rooms 와 같아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openDb } from '../../../server/src/db.js';
import { createRoomServer, ROOMS_SQL, LAST_MESSAGES_SQL } from '../../../server/src/server.js';
import { appClient, PROTO, PROTO_HEADER } from '../../../server/test/support/client.js';
import { addBlocks, fillRooms, rng, roomRows } from '../../../server/scripts/rooms-fixture.mjs';
import { applyMessageCreated, updateNeedsList } from '../../../app/src/lib/roomListEvents.js';

const WebSocket = createRequire(new URL('../../../server/package.json', import.meta.url))('ws');

// 열린 서버 DB 에서 한 사람의 방 목록 줄(화면이 쓰는 값만, 서버가 주는 순서대로)
function listOf(db, user) {
  const rows = roomRows(db.prepare(ROOMS_SQL), user, false).filter((r) => r.my_ai !== null);
  const lasts = new Map(db.prepare(LAST_MESSAGES_SQL).all(JSON.stringify(rows.map((r) => [r.id, r.my_from_id || 0])), user).map((m) => [m.room_id, m]));
  return rows.map((r) => {
    const last = lasts.get(r.id);
    return { id: r.id, joined: true, unread: r.unread + r.thread_unread, mentions: r.mentions, openRequests: r.open_requests, activeAt: r.active_at, updatedAt: r.updated_at,
      last: last ? { id: last.id, kind: last.kind, authorId: last.author_id, createdAt: last.created_at } : null };
  });
}
const shape = (list) => list.map((r) => ({ ...r, updatedAt: undefined, last: r.last ? { id: r.last.id, kind: r.last.kind, authorId: r.last.authorId, createdAt: r.last.createdAt } : null }));

test('값: 글 하나를 더한 서버 목록과 같음(방 본문·스레드 댓글·질문에 걸린 요청·판정된 요청·안내 줄·차단, 목록 순서 전체, 마지막 글 번호)', () => {
  const USERS = 12;
  const seen = { cases: 0, blocked: 0, unread: 0, requests: 0, mentions: 0, thread: 0, threadCounted: 0, closed: 0, question: 0, last: 0 };
  for (const seed of [1, 2, 3]) {
    const db = openDb(':memory:');
    fillRooms(db, { seed, users: USERS, rooms: 10, messages: 1500, memberRate: 0.6, realistic: true });
    addBlocks(db, { seed, users: USERS, rate: 0.25 });
    const rand = rng(seed * 31);
    const pick = (a) => a[Math.floor(rand() * a.length)];
    const insert = db.prepare(`INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id) VALUES (?, ?, ?, ?, 'x', ?, 0, ?, ?)`);
    const blocks = db.prepare('SELECT 1 FROM user_blocks WHERE user_id = ? AND target_id = ?');
    const member = db.prepare('SELECT from_id FROM members WHERE room_id = ? AND user_id = ?');
    const roots = db.prepare("SELECT id, author_id FROM messages WHERE room_id = ? AND thread_id IS NULL AND kind = 'chat' AND deleted = 0 AND id > ?");
    const questions = db.prepare("SELECT id FROM messages WHERE room_id = ? AND kind = 'question' AND id > ?");
    const memberIds = db.prepare('SELECT user_id FROM members WHERE room_id = ?');
    const authorsOf = db.prepare(`SELECT DISTINCT author_id FROM messages WHERE thread_id = ? AND deleted = 0`);
    const decide = db.prepare("INSERT INTO decisions (room_id, request_id, outcome, decided_by, created_at) VALUES (?, ?, 'approve', ?, ?)");
    for (let i = 0; i < 160; i++) {
      const user = 1 + Math.floor(rand() * USERS);
      const before = listOf(db, user);
      if (!before.length) continue;
      const room = pick(before).id;
      const from = member.get(room, user).from_id || 0;
      const kind = pick(['chat', 'chat', 'question', 'ai_draft', 'decision_request', 'decision_request', 'decision', 'system', 'thread', 'thread']);
      const authorId = 1 + Math.floor(rand() * USERS);
      const meta = pick([{}, {}, { mentions: [user] }, { mentionAll: true }, { mentions: [user === 1 ? 2 : 1] }]);
      const createdAt = new Date(Date.UTC(2026, 11, 1) + i * 1000 + seed * 1e7).toISOString();
      let row = kind; let threadId = null; let followers; let closed = false; let target = null;
      if (kind === 'thread') {
        const root = pick(roots.all(room, from));
        if (!root) continue;
        row = 'chat'; threadId = root.id;
        const inRoom = new Set(memberIds.all(room).map((m) => m.user_id));
        followers = [...new Set([root.author_id, ...authorsOf.all(root.id).map((a) => a.author_id)])].filter((id) => inRoom.has(id));
      }
      if (kind === 'decision_request' || kind === 'question') target = pick([user, authorId === 1 ? 2 : 1]);
      // 질문에 걸린 요청·판정: 받을 수 있는 질문(이 사람의 시작점 뒤)에만 걸어요(그 앞이면 서버가 이 사람에게 사건을 보내지 않음)
      if (kind === 'decision_request' || kind === 'decision') {
        const q = pick(questions.all(room, from));
        if (q) { meta.questionId = q.id; seen.question += 1; }
      }
      const result = insert.run(room, row, authorId, target, JSON.stringify(meta), createdAt, threadId);
      const id = Number(result.lastInsertRowid);
      // 이미 판정이 끝난 요청 글(closeConsult·answerConsult 가 보내는 글)
      if (kind === 'decision_request' && rand() < 0.4) { decide.run(room, id, authorId, createdAt); closed = true; }
      const data = { id, kind: row, authorId, authorName: `사용자${authorId}`, authorIsAi: false, body: 'x', createdAt, meta, ...(target ? { targetUserId: target } : {}),
        ...(threadId ? { threadId, followers } : {}), ...(closed ? { decision: { outcome: 'approve' } } : {}),
        ...(blocks.get(user, authorId) && kind !== 'system' ? { blockedByViewer: true } : {}) };
      const got = applyMessageCreated(before, room, data, user);
      const want = listOf(db, user);
      assert.deepEqual(shape(got), shape(want), `씨앗 ${seed}, 글 ${i}: ${kind} 글쓴이 ${authorId} 사용자 ${user} ${JSON.stringify(meta)}`);
      const row0 = before.find((r) => r.id === room); const row1 = got.find((r) => r.id === room);
      seen.cases += 1;
      if (data.blockedByViewer) seen.blocked += 1;
      if (row1.unread > row0.unread) seen.unread += 1;
      if (row1.openRequests > row0.openRequests) seen.requests += 1;
      if (row1.mentions > row0.mentions) seen.mentions += 1;
      if (threadId) { seen.thread += 1; if (row1.unread > row0.unread) seen.threadCounted += 1; }
      if (closed) seen.closed += 1;
      if (row1.last?.id !== row0.last?.id) seen.last += 1;
    }
    db.close?.();
  }
  // 시험이 실제로 각 경우를 밟았는지
  for (const [key, min] of Object.entries({ cases: 300, blocked: 5, unread: 30, requests: 3, mentions: 5, thread: 20, threadCounted: 3, closed: 3, question: 10, last: 30 })) assert.ok(seen[key] >= min, `${key} ${JSON.stringify(seen)}`);
});

test('값: 글이 고쳐지거나 지워졌을 때 서버가 다시 세는 방은 안 읽은 글이 있는 방과 미리보기가 그 글인 방', () => {
  const db = openDb(':memory:');
  fillRooms(db, { seed: 4, users: 12, rooms: 10, messages: 1500, memberRate: 0.6, realistic: true });
  const list = listOf(db, 1);
  const withLast = list.filter((r) => r.last);
  assert.ok(withLast.length > 2);
  for (const r of withLast) {
    assert.equal(updateNeedsList(r, { id: r.last.id }), true);
    // 미리보기 글을 지운 뒤 서버 목록의 미리보기는 달라져요(그래서 다시 받아야 해요)
    db.prepare('UPDATE messages SET deleted = 1 WHERE id = ?').run(r.last.id);
    assert.notEqual(listOf(db, 1).find((x) => x.id === r.id).last?.id, r.last.id);
  }
  const quiet = { ...list[0], unread: 0, last: { id: 5 } };
  assert.equal(updateNeedsList(quiet, { id: 6 }), false);
  assert.equal(updateNeedsList(undefined, { id: 5 }), false);
});

async function fixture(t) {
  const server = createRoomServer({ rateLimit: false });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, route, payload, token) => {
    const response = await fetch(origin + route, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw);
  const join = async (name) => {
    const email = `${name}@example.com`;
    const password = 'ohabout-list-events-local-2026';
    const signed = await app('POST', '/api/signup', { email, name, password });
    server.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(signed.user.id);
    return app('POST', '/api/login', { email, password });
  };
  const a = await join('le-a'); const b = await join('le-b'); const c = await join('le-c');
  const room = (await app('POST', '/api/rooms', { title: 'list-events', invite: [{ userId: b.user.id }, { userId: c.user.id }] }, a.token)).room;
  const other = (await app('POST', '/api/rooms', { title: 'other', invite: [{ userId: b.user.id }] }, a.token)).room;
  await app.syncAll();
  const listen = (token) => new Promise((resolve, reject) => {
    const ws = new WebSocket(origin.replace('http', 'ws') + '/ws');
    const got = [];
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token, proto: PROTO })));
    ws.on('message', (data) => { const m = JSON.parse(data); got.push(m); if (m.type === 'hello') resolve({ ws, got }); });
    ws.on('error', reject);
    t.after(() => ws.close());
  });
  return { app, raw, a, b, c, room, other, listen };
}
const until = async (fn) => { for (let i = 0; i < 300 && !fn(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(fn()); };

test('실제 서버: 웹소켓으로 온 새 글 사건을 차례로 반영한 목록이 GET /api/rooms 와 같음(차단한 사람 글 포함)', async (t) => {
  const { app, raw, a, b, c, room, other, listen } = await fixture(t);
  const route = `/api/rooms/${room.id}`;
  assert.equal((await raw('PUT', `/api/me/blocks/${c.user.id}`, undefined, a.token)).status, 200); // a 가 c 를 차단
  const me = a.user.id;
  const roomsOf = async () => (await raw('GET', '/api/rooms', undefined, a.token)).rooms.map((r) => ({ id: r.id, joined: r.joined, unread: r.unread, mentions: r.mentions, openRequests: r.openRequests, activeAt: r.activeAt, updatedAt: r.updatedAt, last: r.last ? { id: r.last.id, kind: r.last.kind, authorId: r.last.authorId, createdAt: r.last.createdAt } : null }));
  let list = await roomsOf();
  const sa = await listen(a.token);
  let seenEvents = 0;
  const step = async (post) => {
    const sent = (await post()).messages.at(-1);
    await until(() => sa.got.some((m) => m.event === 'message.created' && m.data.id === sent.id));
    const event = sa.got.find((m) => m.event === 'message.created' && m.data.id === sent.id);
    seenEvents += 1;
    list = applyMessageCreated(list, event.roomId, event.data, me);
    assert.deepEqual(shape(list), shape(await roomsOf()), `사건 ${seenEvents}: ${event.data.kind}`);
    return event;
  };
  await step(() => app('POST', `${route}/messages`, { body: 'hello from b' }, b.token));
  await step(() => app('POST', `${route}/messages`, { body: 'mention a', meta: { mentions: [me] } }, b.token));
  const blocked = await step(() => app('POST', `${route}/messages`, { body: 'from c' }, c.token));
  assert.equal(blocked.data.blockedByViewer, true, '서버가 차단한 사람의 글에 붙이는 표지');
  await step(() => app('POST', `/api/rooms/${other.id}/messages`, { body: 'in other room' }, b.token));
  await step(() => app('POST', `${route}/messages`, { body: 'mine' }, a.token));
  const root = (await app('POST', `${route}/messages`, { body: 'root by a' }, a.token)).messages.at(-1);
  await until(() => sa.got.some((m) => m.event === 'message.created' && m.data.id === root.id));
  list = applyMessageCreated(list, room.id, sa.got.find((m) => m.event === 'message.created' && m.data.id === root.id).data, me);
  const reply = await step(() => app('POST', `${route}/messages`, { kind: 'chat', threadId: root.id, body: 'reply by b' }, b.token));
  assert.ok(reply.data.followers.includes(me));
  await step(() => app('POST', `${route}/messages`, { kind: 'chat', threadId: root.id, body: 'reply by c' }, c.token)); // 차단한 사람의 댓글
});

test('실제 서버: 투표·마감은 미리보기 글이어도 다시 받지 않고, 본문 고침과 삭제는 다시 받음(bodyRev)', async (t) => {
  const { app, raw, a, b, room, listen } = await fixture(t);
  const route = `/api/rooms/${room.id}`;
  const poll = (await app('POST', `${route}/messages`, { kind: 'chat', body: '', poll: { question: '점심', options: ['국수', '밥'] } }, b.token)).messages.at(-1);
  const rows = async () => (await raw('GET', '/api/rooms', undefined, a.token)).rooms;
  let row = (await rows()).find((r) => r.id === room.id);
  assert.equal(row.last.id, poll.id);
  assert.equal(typeof row.last.bodyRev, 'number'); // 서버 목록의 마지막 글이 판 번호를 실어 줘요
  assert.ok((await raw('POST', `${route}/read`, { lastId: poll.id }, a.token)).status < 300);
  row = (await rows()).find((r) => r.id === room.id);
  assert.equal(row.unread, 0);
  const sa = await listen(a.token);
  const updates = (id) => sa.got.filter((m) => m.event === 'message.updated' && m.data.id === id);
  const needs = async (n) => { await until(() => updates(poll.id).length >= n); return updateNeedsList(row, updates(poll.id)[n - 1].data); };
  assert.equal((await raw('POST', `${route}/messages/${poll.id}/poll`, { choices: [0] }, b.token)).status, 200);
  assert.equal(await needs(1), false, '투표');
  assert.equal((await raw('POST', `${route}/messages/${poll.id}/poll`, { choices: [1] }, a.token)).status, 200);
  assert.equal(await needs(2), false, '다른 사람의 투표');
  // 본문을 고치면 판 번호가 바뀌어 다시 받음
  const edited = await raw('PATCH', `${route}/messages/${poll.id}`, { body: '' }, b.token);
  if (edited.status === 200) assert.equal(await needs(3), true, '본문 고침');
  const mine = (await app('POST', `${route}/messages`, { body: 'to edit' }, b.token)).messages.at(-1);
  await raw('POST', `${route}/read`, { lastId: mine.id }, a.token);
  row = (await rows()).find((r) => r.id === room.id);
  assert.equal(row.last.id, mine.id);
  assert.equal(row.unread, 0);
  assert.equal((await app('PATCH', `${route}/messages/${mine.id}`, { body: 'edited' }, b.token)).message.body !== undefined, true);
  await until(() => updates(mine.id).length >= 1);
  assert.equal(updateNeedsList(row, updates(mine.id)[0].data), true, '본문 고침');
  assert.equal((await raw('DELETE', `${route}/messages/${mine.id}`, null, b.token)).status, 200);
  await until(() => updates(mine.id).length >= 2);
  assert.equal(updateNeedsList(row, updates(mine.id)[1].data), true, '삭제');
  assert.equal((await rows()).find((r) => r.id === room.id).last?.id === mine.id, false, '삭제한 글은 서버 미리보기에서 빠짐');
});
