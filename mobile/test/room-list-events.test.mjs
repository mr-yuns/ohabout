// 폰 방 목록: 새 글(message.created)마다 목록을 다시 받지 않고 사건 내용으로 바로 고쳐요(P3, 설계 H4b).
// 1) 화면 코드: 다시 받기 목록에서 빠졌고, 목록에 없는 방이면 다시 받으며, 고침(message.updated)은 안 읽은 방일 때만 다시 받아요.
// 2) 값: 서버 방 목록 조회(ROOMS_SQL·LAST_MESSAGES_SQL)가 글 하나를 더한 뒤 주는 값과 같아요(차단한 사람 글 포함).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../../server/src/db.js';
import { ROOMS_SQL, LAST_MESSAGES_SQL } from '../../server/src/server.js';
import { addBlocks, fillRooms, rng, roomRows } from '../../server/scripts/rooms-fixture.mjs';
import { applyMessageCreated } from '../../app/src/lib/roomListEvents.js';

const source = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');

test('화면: message.created 는 다시 받기 목록에 없고 목록에 없는 방일 때만 다시 받음', () => {
  assert.match(source, /\['member\.changed', 'room\.changed'\]\.includes\(m\.event\)\) soon\(\);/);
  assert.doesNotMatch(source, /\['message\.created'[^\]]*\]\.includes\(m\.event\)/);
  assert.match(source, /import \{ applyMessageCreated \} from '@app\/lib\/roomListEvents\.js';/);
  assert.match(source, /if \(!roomsRef\.current\.some\(\(r\) => r\.id === rid\)\) soon\(\);\s*else \{[\s\S]*?setRooms\(\(list\) => applyMessageCreated\(list, rid, m\.data, room\.user\?\.id, \{ watching \}\)\);/);
  assert.match(source, /m\.event === 'message\.updated' && roomsRef\.current\.find\(\(r\) => r\.id === Number\(m\.roomId \|\| m\.data\?\.roomId\)\)\?\.unread > 0\) soon\(\);/);
  assert.doesNotMatch(source, /m\.event === 'message\.created'\) soon\(\)/);
});

// 열린 서버 DB 에서 한 사람의 방 목록 줄을 (화면이 쓰는 값만) 읽어요.
function listOf(db, user) {
  const rows = roomRows(db.prepare(ROOMS_SQL), user, false).filter((r) => r.my_ai !== null);
  const lasts = new Map(db.prepare(LAST_MESSAGES_SQL).all(JSON.stringify(rows.map((r) => [r.id, r.my_from_id || 0])), user).map((m) => [m.room_id, m]));
  return rows.map((r) => {
    const last = lasts.get(r.id);
    return { id: r.id, joined: true, unread: r.unread + r.thread_unread, mentions: r.mentions, openRequests: r.open_requests, activeAt: r.active_at, updatedAt: r.updated_at,
      last: last ? { kind: last.kind, authorId: last.author_id, createdAt: last.created_at } : null };
  });
}

test('값: 글 하나를 더한 서버 목록과 같음(종류·글쓴이·멘션·요청·차단)', () => {
  const USERS = 12;
  const seen = { cases: 0, blocked: 0, unread: 0, requests: 0, mentions: 0 };
  for (const seed of [1, 2, 3]) {
    const db = openDb(':memory:');
    fillRooms(db, { seed, users: USERS, rooms: 10, messages: 1500, memberRate: 0.6, realistic: true });
    addBlocks(db, { seed, users: USERS, rate: 0.25 });
    const rand = rng(seed * 31);
    const pick = (a) => a[Math.floor(rand() * a.length)];
    const insert = db.prepare(`INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id) VALUES (?, ?, ?, ?, 'x', ?, 0, ?, NULL)`);
    const blocks = db.prepare('SELECT 1 FROM user_blocks WHERE user_id = ? AND target_id = ?');
    for (let i = 0; i < 120; i++) {
      const user = 1 + Math.floor(rand() * USERS);
      const before = listOf(db, user);
      if (!before.length) continue;
      const room = pick(before).id;
      const kind = pick(['chat', 'chat', 'question', 'ai_draft', 'decision_request', 'decision', 'system']);
      const authorId = 1 + Math.floor(rand() * USERS);
      const meta = pick([{}, {}, { mentions: [user] }, { mentionAll: true }, { mentions: [user === 1 ? 2 : 1] }]);
      const targetUserId = kind === 'decision_request' || kind === 'question' ? pick([user, authorId === 1 ? 2 : 1]) : null;
      const createdAt = new Date(Date.UTC(2026, 11, 1) + i * 1000 + seed * 1e7).toISOString();
      insert.run(room, kind, authorId, targetUserId, JSON.stringify(meta), createdAt);
      const data = { kind, authorId, authorName: `사용자${authorId}`, authorIsAi: false, body: 'x', createdAt, meta, ...(targetUserId ? { targetUserId } : {}),
        ...(blocks.get(user, authorId) && kind !== 'system' ? { blockedByViewer: true } : {}) };
      const got = applyMessageCreated(before, room, data, user).find((r) => r.id === room);
      const want = listOf(db, user).find((r) => r.id === room);
      const strip = (r) => ({ ...r, last: r.last ? { kind: r.last.kind, authorId: r.last.authorId, createdAt: r.last.createdAt } : null, updatedAt: undefined });
      assert.deepEqual(strip(got), strip(want), `씨앗 ${seed}, 글 ${i}: ${kind} 글쓴이 ${authorId} 사용자 ${user} ${JSON.stringify(meta)}`);
      seen.cases += 1;
      if (data.blockedByViewer) seen.blocked += 1;
      if (got.unread > before.find((r) => r.id === room).unread) seen.unread += 1;
      if (got.openRequests > before.find((r) => r.id === room).openRequests) seen.requests += 1;
      if (got.mentions > before.find((r) => r.id === room).mentions) seen.mentions += 1;
    }
    db.close?.();
  }
  // 시험이 실제로 각 경우를 밟았는지
  assert.ok(seen.cases > 200 && seen.blocked > 5 && seen.unread > 20 && seen.requests > 3 && seen.mentions > 5, JSON.stringify(seen));
});
