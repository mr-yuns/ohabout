// 방 목록 조회(GET /api/rooms)와 새 답글 스레드 목록(GET /api/my-threads/unread)의 시간을 잽니다(#18). 임시 DB 에 큰 자료를 넣고, 고치기 전 SQL 과 지금 SQL 을 같은 자료에서 돌립니다.
//   node --no-warnings scripts/bench-rooms.mjs [--users 100] [--rooms 300] [--messages 200000] [--plan]
// 운영 DB 는 건드리지 않습니다(임시 폴더에 만들고 끝나면 지웁니다).
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb } from '../src/db.js';
import { ROOMS_SQL, UNREAD_THREADS_SQL, UNREAD_THREADS_WINDOW } from '../src/server.js';
import { OLD_ROOMS_SQL, PRE_H4A_ROOMS_SQL, fillRooms, roomRows } from './rooms-fixture.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : Number(process.argv[i + 1]); };
const size = { users: arg('users', 100), rooms: arg('rooms', 300), messages: arg('messages', 200000) };

const dir = mkdtempSync(join(tmpdir(), 'ohabout-bench-'));
try {
  const path = join(dir, 'rooms.db');
  let db = openDb(path, { privateProfiles: false });
  let t0 = performance.now();
  fillRooms(db, { ...size, seed: 18, realistic: true });
  console.log(`자료: 사용자 ${size.users}명, 방 ${size.rooms}개, 글 ${size.messages}건 (넣는 데 ${Math.round(performance.now() - t0)}ms)`);

  const sample = Array.from({ length: Math.min(20, size.users) }, (_, i) => 1 + Math.floor((i * size.users) / Math.min(20, size.users)));
  const measure = (name, sql) => {
    const stmt = db.prepare(sql);
    for (const u of sample) roomRows(stmt, u, false); // 캐시를 데웁니다
    const times = [];
    let rows = 0;
    for (let round = 0; round < 3; round++) {
      for (const u of sample) {
        t0 = performance.now();
        rows += roomRows(stmt, u, false).length;
        times.push(performance.now() - t0);
      }
    }
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    console.log(`${name}: 평균 ${avg.toFixed(2)}ms, 중앙값 ${times[times.length >> 1].toFixed(2)}ms, 최대 ${times.at(-1).toFixed(2)}ms (한 번에 방 ${Math.round(rows / times.length)}개)`);
    if (process.argv.includes('--plan')) {
      for (const row of db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1, 1, 1, 1, 1, 0)) console.log(`   ${row.id} <- ${row.parent}: ${row.detail}`);
    }
  };
  // 고치기 전: #18 에서 더한 인덱스를 빼고 옛 SQL 을 돌립니다.
  db.exec('DROP INDEX messages_replies; DROP INDEX messages_thread_authors');
  measure('고치기 전(옛 SQL, 새 인덱스 없음)', OLD_ROOMS_SQL);
  // 지금: 자료가 있는 DB 를 다시 열면 인덱스가 생깁니다(운영 DB 가 올라가는 길과 같음).
  db.close();
  t0 = performance.now();
  db = openDb(path, { privateProfiles: false });
  console.log(`자료가 있는 DB 를 다시 여는 데 ${Math.round(performance.now() - t0)}ms (인덱스 두 개를 만듦)`);
  measure('옛 SQL + 새 인덱스', OLD_ROOMS_SQL);
  // 설계 H4a: 방마다 적어 둔 마지막 글(rooms.latest_*)과 members_user 색인. 전·후를 번갈아 두 번씩 재요(부하 흔들림을 줄이게).
  for (let i = 0; i < 2; i++) {
    db.exec('DROP INDEX IF EXISTS members_user');
    measure('H4a 전(고치기 직전 SQL, members_user 없음)', PRE_H4A_ROOMS_SQL);
    db.exec('CREATE INDEX IF NOT EXISTS members_user ON members(user_id, room_id)');
    measure('지금(H4a)', ROOMS_SQL);
  }
  // 새 답글 스레드 목록: 최근 범위로 묶은 것(서버와 같은 값)과 묶지 않은 것(범위 0)
  const threadsStmt = db.prepare(UNREAD_THREADS_SQL);
  const last = db.prepare('SELECT MAX(id) AS id FROM messages').get().id || 0;
  for (const [name, floor] of [['새 답글 스레드(범위 없음)', 0], [`새 답글 스레드(최근 ${UNREAD_THREADS_WINDOW}건)`, Math.max(0, last - UNREAD_THREADS_WINDOW)]]) {
    for (const u of sample) threadsStmt.all(u, floor);
    const times = [];
    let rows = 0;
    for (let round = 0; round < 3; round++) for (const u of sample) { t0 = performance.now(); rows += threadsStmt.all(u, floor).length; times.push(performance.now() - t0); }
    times.sort((a, b) => a - b);
    console.log(`${name}: 평균 ${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2)}ms, 중앙값 ${times[times.length >> 1].toFixed(2)}ms, 최대 ${times.at(-1).toFixed(2)}ms (한 번에 스레드 ${Math.round(rows / times.length)}개)`);
  }
  db.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
