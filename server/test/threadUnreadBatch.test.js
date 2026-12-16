// 글 목록의 스레드 안 읽은 수(thread.unread)를 스레드마다 SQL 3개로 세던 것을 한 번에 세도록 묶은 뒤에도(THREAD_UNREAD_SQL)
// 값이 고치기 전과 같은지 봅니다. 무작위 자료(스레드 읽음·시작점·멘션·전체 언급·지운 댓글)에 차단을 더해, 사람마다 모든 스레드를 견줍니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { THREAD_UNREAD_SQL } from '../src/server.js';
import { fillRooms } from '../scripts/rooms-fixture.mjs';

// 고치기 전에 스레드 하나마다 부르던 SQL(server.js 의 q.threadUnread 그대로)
const OLD_SQL = `SELECT COUNT(*) AS n FROM messages x WHERE x.thread_id = ?1 AND x.deleted = 0 AND x.author_id != ?2 AND x.id > ?3
      AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.user_id = ?2 AND b.target_id = x.author_id)
      AND (?4 = 1 OR EXISTS (SELECT 1 FROM json_each(x.meta, '$.mentions') j WHERE j.value = ?2) OR json_extract(x.meta, '$.mentionAll') = 1)`;
const USERS = 10;

test('스레드 안 읽은 수: 한 번에 센 값이 스레드마다 센 값과 같음(차단·읽음·시작점·멘션 포함)', () => {
  const seen = { compared: 0, nonzero: 0, follows: 0, mentionOnly: 0, blocked: 0 };
  for (const seed of [21, 22, 23]) {
    const db = openDb(':memory:');
    fillRooms(db, { seed, users: USERS, rooms: 8, messages: 2500, memberRate: 0.6, realistic: false });
    db.exec("UPDATE messages SET meta = json_set(meta, '$.mentionAll', json('true')) WHERE thread_id IS NOT NULL AND id % 37 = 0");
    const at = '2026-12-01T00:00:00.000Z';
    for (const [u, t] of [[1, 2], [2, 3], [3, 1], [4, 5], [6, 4]]) db.prepare('INSERT OR IGNORE INTO user_blocks (user_id, target_id, created_at) VALUES (?, ?, ?)').run(u, t, at);
    seen.blocked += db.prepare('SELECT COUNT(*) AS n FROM messages x JOIN user_blocks b ON b.target_id = x.author_id WHERE x.thread_id IS NOT NULL').get().n;
    const oldQ = db.prepare(OLD_SQL);
    const newQ = db.prepare(THREAD_UNREAD_SQL);
    const roots = db.prepare('SELECT DISTINCT t.id, t.room_id, t.author_id FROM messages t JOIN messages x ON x.thread_id = t.id ORDER BY t.id').all();
    for (let user = 1; user <= USERS; user++) {
      const byRoom = new Map();
      for (const r of roots) (byRoom.get(r.room_id) || byRoom.set(r.room_id, []).get(r.room_id)).push(r);
      for (const [roomId, list] of byRoom) {
        const me = db.prepare('SELECT thread_floor FROM members WHERE room_id = ? AND user_id = ?').get(roomId, user);
        if (!me) continue;
        const want = list.map((r) => {
          const read = db.prepare('SELECT last_read_id FROM thread_reads WHERE user_id = ? AND thread_id = ?').get(user, r.id)?.last_read_id || 0;
          const from = Math.max(read, me.thread_floor || 0);
          const follows = r.author_id === user || !!db.prepare('SELECT 1 FROM messages WHERE thread_id = ? AND author_id = ? AND deleted = 0 LIMIT 1').get(r.id, user);
          return [r.id, from, follows ? 1 : 0];
        });
        const got = new Map(newQ.all(JSON.stringify(want), user).map((row) => [row.thread_id, row.n]));
        for (const [id, from, follows] of want) {
          const n = oldQ.get(id, user, from, follows).n;
          assert.equal(got.get(id), n, `씨앗 ${seed}, 사용자 ${user}, 스레드 ${id}`);
          seen.compared++;
          if (n) { seen.nonzero++; if (follows) seen.follows++; else seen.mentionOnly++; }
        }
      }
    }
    db.close();
  }
  for (const [name, n] of Object.entries(seen)) assert.ok(n > 10, `${name} 가 너무 적음: ${n}`);
});

test('스레드 안 읽은 수: 빈 목록이면 빈 결과', () => {
  const db = openDb(':memory:');
  assert.deepEqual(db.prepare(THREAD_UNREAD_SQL).all('[]', 1), []);
  db.close();
});
