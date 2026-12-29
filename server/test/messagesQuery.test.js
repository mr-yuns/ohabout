// 방의 글 한 쪽을 읽는 조회(PF-07): 글이 많은 방·적은 방·스레드가 많은 방 모두 그 방의 글만 읽고, 결과는 조건 그대로예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { MESSAGES_AFTER_SQL, MESSAGES_PAGE_SQL } from '../src/server.js';

const MAX = Number.MAX_SAFE_INTEGER;
const [BIG, SMALL, THREADS] = [1, 2, 3];

function filled() {
  const db = openDb(':memory:');
  db.exec('PRAGMA foreign_keys = OFF');
  // 사용자가 한 명뿐이면 통계를 낸 뒤 SQLite 가 그 한 줄짜리 표를 통째로 읽는 편을 골라요. 실제 서버처럼 여러 명을 두고 견줘요.
  const user = db.prepare(`INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, created_at)
    VALUES (?, 'a', 'x', 'x', 1, 'x', 'x', 'x', 'x', '2026-01-01')`);
  for (let i = 1; i <= 100; i++) user.run(`a${i}@corp.example`);
  const put = db.prepare("INSERT INTO messages (room_id, kind, author_id, body, thread_id, created_at) VALUES (?, 'chat', 1, 'x', ?, '2026-01-01')");
  db.exec('BEGIN');
  for (let i = 0; i < 6; i++) put.run(SMALL, null); // 작은 방의 글은 오래된 것뿐
  const root = Number(put.run(THREADS, null).lastInsertRowid);
  for (let i = 0; i < 6000; i++) { if (i % 3 === 0) put.run(THREADS, root); else put.run(i % 2 ? BIG : 10 + (i % 40), null); }
  put.run(THREADS, null);
  db.exec('COMMIT');
  return db;
}

test('글 한 쪽: 큰 방·작은 방·스레드가 많은 방 모두 방 색인(messages_room)으로 찾고 따로 정렬하지 않음', () => {
  const db = filled();
  for (const analyzed of [false, true]) { // 통계(ANALYZE)가 있는 DB 에서도 같은 색인
    if (analyzed) db.exec('ANALYZE');
    for (const [name, sql] of [['앞쪽', MESSAGES_PAGE_SQL], ['뒤쪽', MESSAGES_AFTER_SQL]]) {
      for (const room of [BIG, SMALL, THREADS]) {
        const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(room, name === '앞쪽' ? MAX : 0, 0, 121).map((r) => r.detail).join(' | ');
        assert.match(plan, /SEARCH m USING INDEX messages_room \(room_id=\? AND id>\?/, `${name} ${room} ${analyzed}: ${plan}`);
        assert.doesNotMatch(plan, /messages_thread|SCAN|TEMP B-TREE/, plan);
      }
    }
  }
  db.close();
});

test('글 한 쪽: 스레드 댓글과 시작점 앞의 글은 빼고, 앞쪽은 최신부터·뒤쪽은 오래된 것부터', () => {
  const db = filled();
  const ids = (sql, ...args) => db.prepare(sql).all(...args).map((r) => r.id);
  assert.deepEqual(ids(MESSAGES_PAGE_SQL, SMALL, MAX, 0, 4), [6, 5, 4, 3]);
  assert.deepEqual(ids(MESSAGES_PAGE_SQL, SMALL, 4, 1, 10), [3, 2]);
  assert.deepEqual(ids(MESSAGES_AFTER_SQL, SMALL, 2, 0, 3), [3, 4, 5]);
  assert.deepEqual(ids(MESSAGES_AFTER_SQL, SMALL, 0, 4, 10), [5, 6]);
  const last = db.prepare('SELECT MAX(id) AS id FROM messages').get().id;
  assert.deepEqual(ids(MESSAGES_PAGE_SQL, THREADS, MAX, 0, 121), [last, 7], '댓글 2,000개는 본문 목록에 없음');
  assert.deepEqual(ids(MESSAGES_AFTER_SQL, THREADS, 0, 0, 121), [7, last]);
  db.close();
});
