// 방 목록 조회(GET /api/rooms)를 빠르게 고친 뒤에도(#18) 결과가 고치기 전과 같은지 봅니다.
// 무작위 자료(들어오기 전 글, 스레드 읽음·"모두 읽음", 지운 글, 내용이 지워진 글, 판정 요청, 멘션, 보관한 방, 지워진 공간)를 넣고
// 고치기 전의 SQL 과 지금의 SQL 을 사람마다 돌려 방마다 모든 값을 견줍니다(내가 구성원인 방끼리. 구성원이 아닌 방은 이제 목록에 없습니다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb } from '../src/db.js';
import { ROOMS_SQL } from '../src/server.js';
import { OLD_ROOMS_SQL, fillRooms, roomRows } from '../scripts/rooms-fixture.mjs';

const USERS = 12;
// 알림 방식(mute_off)도 새로 더한 값이라 뺍니다. 나를 부른 글 수(mentions)는 새로 더한 값이라 고치기 전의 조회와 견줄 때는 뺍니다(아래 시험에서 따로 봅니다).
// 목록 순서 기준(active_at, 안내 줄이 아닌 마지막 메시지 시각)·내 agent 칸(my_agent)도 새로 더한 값이라 빼고, 순서도 방 번호로 맞춰 견줍니다(순서 규칙은 아래 시험에서 따로 봅니다).
const byId = (rows) => [...rows].sort((a, b) => a.id - b.id);
const noMentions = (rows) => byId(rows.map((r) => { const o = Object.assign(Object.create(null), r); delete o.mentions; delete o.active_at; delete o.mute_off; delete o.my_agent; return o; }));

test('방 목록: 무작위 자료에서 고치기 전의 조회와 방마다 값이 같음', () => {
  const seen = { rows: 0, unread: 0, threadUnread: 0, openRequests: 0, notJoined: 0 };
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const db = openDb(':memory:');
    fillRooms(db, { seed, users: USERS, rooms: 15, messages: 3000, memberRate: 0.5, realistic: false });
    const before = db.prepare(OLD_ROOMS_SQL);
    const after = db.prepare(ROOMS_SQL);
    for (let user = 1; user <= USERS; user++) {
      for (const archived of [false, true]) {
        // 고치기 전의 조회는 구성원이 아닌 공개 방도 한 줄씩 주었습니다. 이제 방 목록은 내가 구성원인 방만 주므로(초대 전용),
        // 고치기 전 결과에서 구성원인 줄만 남겨 견줍니다. 구성원이 아닌 줄이 실제로 빠졌는지도 셉니다(notJoined).
        const old = roomRows(before, user, archived);
        const want = byId(old.filter((r) => r.my_ai !== null));
        const got = noMentions(roomRows(after, user, archived));
        assert.deepEqual(got, want, `씨앗 ${seed}, 사용자 ${user}, 보관 ${archived}`);
        assert.ok(got.every((r) => r.my_ai !== null));
        seen.notJoined += old.length - want.length;
        for (const r of want) {
          seen.rows += 1;
          if (r.unread > 0) seen.unread += 1;
          if (r.thread_unread > 0) seen.threadUnread += 1;
          if (r.open_requests > 0) seen.openRequests += 1;
        }
      }
    }
    db.close();
  }
  // 견줄 값이 실제로 있었는지(모두 0 이어서 같았던 것이 아닌지) 확인합니다.
  for (const [name, n] of Object.entries(seen)) assert.ok(n > 20, `${name} 가 있는 방이 너무 적음: ${n}`);
});

test('방 목록: 자료가 있는 예전 DB 를 열면 인덱스가 생기고, 스레드 안 읽은 수가 그 인덱스를 씀', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-rooms-'));
  try {
    const path = join(dir, 'rooms.db');
    let db = openDb(path);
    fillRooms(db, { seed: 7, users: USERS, rooms: 15, messages: 3000, memberRate: 0.5, realistic: false });
    // 인덱스가 없던 때의 DB 모양으로 되돌린 뒤 다시 엽니다.
    db.exec('DROP INDEX messages_replies; DROP INDEX messages_thread_authors');
    db.close();
    db = openDb(path);
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'messages'").all().map((r) => r.name);
    assert.ok(names.includes('messages_replies') && names.includes('messages_thread_authors'), names.join(', '));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 3000);
    assert.deepEqual(noMentions(roomRows(db.prepare(ROOMS_SQL), 1, false)), byId(roomRows(db.prepare(OLD_ROOMS_SQL), 1, false).filter((r) => r.my_ai !== null)));
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${ROOMS_SQL}`).all(1, 1, 1, 1, 1, 0).map((r) => r.detail);
    assert.ok(plan.some((d) => d.includes('messages_replies (room_id=? AND id>?)')), plan.join('\n'));
    assert.ok(plan.some((d) => d.includes('messages_thread_authors (thread_id=? AND author_id=?)')), plan.join('\n'));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('방 목록: 나를 부른 글 수는 방 본문의 안 읽은 글 가운데 나를 부른 것(이름·전체 언급)만 셈', () => {
  let seen = 0;
  for (const seed of [11, 12, 13]) {
    const db = openDb(':memory:');
    fillRooms(db, { seed, users: USERS, rooms: 10, messages: 2000, memberRate: 0.6, realistic: false });
    // 시험 자료는 스레드 댓글에만 멘션을 넣으므로, 방 본문 글 일부에도 넣습니다(이름으로 부름·전체 언급).
    db.exec(`UPDATE messages SET meta = json_set(meta, '$.mentions', json_array((id % ${USERS}) + 1, ((id * 7) % ${USERS}) + 1)) WHERE thread_id IS NULL AND id % 4 = 0`);
    db.exec("UPDATE messages SET meta = json_set(meta, '$.mentionAll', json('true')) WHERE thread_id IS NULL AND id % 29 = 0");
    const stmt = db.prepare(ROOMS_SQL);
    for (let user = 1; user <= USERS; user++) {
      for (const r of roomRows(stmt, user, false)) {
        if (r.my_ai === null) { assert.equal(r.mentions, 0); continue; }
        const floor = Math.max(r.last_read_id, r.my_from_id);
        const want = db.prepare(`SELECT meta, kind, author_id, deleted, thread_id FROM messages WHERE room_id = ? AND id > ?`).all(r.id, floor)
          .filter((x) => x.thread_id === null && x.author_id !== user && !x.deleted && !['decision', 'system'].includes(x.kind))
          .filter((x) => {
            const m = JSON.parse(x.meta || '{}');
            // 들어오기 전 질문에 걸린 판정 요청은 이 사람에게 주지 않는 글이라 안 읽은 수처럼 빼요.
            if (x.kind === 'decision_request' && m.questionId >= 1 && m.questionId <= r.my_from_id) return false;
            return (m.mentions || []).includes(user) || m.mentionAll === true;
          }).length;
        assert.equal(r.mentions, want, `씨앗 ${seed}, 사용자 ${user}, 방 ${r.id}`);
        assert.ok(r.mentions <= r.unread, '나를 부른 글은 안 읽은 글 안에 있어요');
        if (want > 0) seen += 1;
      }
    }
    db.close();
  }
  assert.ok(seen > 10, `나를 부른 글이 있는 방이 너무 적음: ${seen}`);
});

test('방 목록 순서: 안내 줄이 아닌 마지막 메시지 시각 순(링크·지침·단계를 바꿔 updated_at 이 바뀌어도 순서는 그대로)', () => {
  const db = openDb(':memory:');
  fillRooms(db, { seed: 7, users: USERS, rooms: 15, messages: 3000, memberRate: 0.5, realistic: false });
  const rows = roomRows(db.prepare(ROOMS_SQL), 1, false);
  for (let i = 1; i < rows.length; i++) assert.ok(String(rows[i - 1].active_at) >= String(rows[i].active_at), `${i} 번째 순서`);
  const last = rows.at(-1);
  db.prepare("UPDATE rooms SET updated_at = '2999-01-01T00:00:00.000Z' WHERE id = ?").run(last.id);
  assert.equal(roomRows(db.prepare(ROOMS_SQL), 1, false).at(-1).id, last.id);
});

test('방 목록 순서: 스레드 답글은 순서를 바꾸지 않음(방 본문에 보이지 않으므로)', () => {
  const db = openDb(':memory:');
  fillRooms(db, { seed: 8, users: USERS, rooms: 15, messages: 3000, memberRate: 0.5, realistic: false });
  const rows = roomRows(db.prepare(ROOMS_SQL), 1, false);
  const last = rows.at(-1);
  const root = db.prepare('SELECT id, author_id FROM messages WHERE room_id = ? AND thread_id IS NULL ORDER BY id DESC LIMIT 1').get(last.id);
  assert.ok(root, '원글이 있는 방이어야 해요');
  const cols = db.prepare("SELECT name FROM pragma_table_info('messages')").all().map((c) => c.name);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(root.id);
  const copy = { ...row, id: undefined, thread_id: root.id, created_at: '2999-01-01T00:00:00.000Z' };
  const use = cols.filter((c) => c !== 'id' && copy[c] !== undefined);
  db.prepare(`INSERT INTO messages (${use.join(',')}) VALUES (${use.map(() => '?').join(',')})`).run(...use.map((c) => copy[c]));
  assert.equal(roomRows(db.prepare(ROOMS_SQL), 1, false).at(-1).id, last.id);
});

test('보관함 순서: 보관한(바꾼) 시각 순', () => {
  const db = openDb(':memory:');
  fillRooms(db, { seed: 9, users: USERS, rooms: 15, messages: 3000, memberRate: 0.5, realistic: false });
  const rows = roomRows(db.prepare(ROOMS_SQL), 1, true);
  if (rows.length < 2) return;
  const last = rows.at(-1);
  db.prepare("UPDATE rooms SET updated_at = '2999-01-01T00:00:00.000Z' WHERE id = ?").run(last.id);
  assert.equal(roomRows(db.prepare(ROOMS_SQL), 1, true)[0].id, last.id);
});
