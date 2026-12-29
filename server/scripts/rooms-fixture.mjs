// 방 목록 조회(GET /api/rooms)를 재거나 견줄 때 쓰는 자료를 DB 에 직접 넣습니다(#18).
// 측정(scripts/bench-rooms.mjs)과 시험(test/roomsQuery.test.js)이 함께 씁니다. 서버 코드는 이 파일을 쓰지 않습니다.

// 이 조회를 고치기 전의 SQL(c3de577)입니다. 새 조회의 결과가 이것과 같은지 견주는 기준이라 조건·집계는 고치지 않습니다.
// 새 조회가 그냥 꺼내 싣는 열(예: my_ai_chosen)을 더하면 견줄 수 있게 여기에도 같은 열만 더합니다.
const linkedOk = (a, floor) => `NOT (${a}.kind IN ('decision_request', 'decision') AND COALESCE(json_extract(${a}.meta, '$.questionId'), 0) BETWEEN 1 AND ${floor})`;
export const OLD_ROOMS_SQL = `SELECT r.*, m.role AS my_role, m.ai AS my_ai, m.ai_chosen AS my_ai_chosen, m.last_read_id, m.from_id AS my_from_id, COALESCE(p.favorite, 0) AS favorite, COALESCE(p.muted, 0) AS muted,
        (SELECT COUNT(*) FROM members x WHERE x.room_id = r.id) AS member_count,
        (SELECT COUNT(*) FROM messages x WHERE x.room_id = r.id AND x.kind = 'decision_request' AND x.target_user_id = ?
           AND m.user_id IS NOT NULL AND x.id > m.from_id AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.request_id = x.id)) AS open_requests,
        (SELECT COUNT(*) FROM messages x WHERE x.room_id = r.id AND m.user_id IS NOT NULL AND x.thread_id IS NULL AND x.id > MAX(m.last_read_id, m.from_id)
           AND x.author_id != ? AND x.deleted = 0 AND x.kind NOT IN ('decision', 'system') AND ${linkedOk('x', 'm.from_id')}) AS unread,
        (SELECT COUNT(*) FROM messages x LEFT JOIN thread_reads tr ON tr.user_id = m.user_id AND tr.thread_id = x.thread_id
           WHERE x.room_id = r.id AND m.user_id IS NOT NULL AND x.thread_id IS NOT NULL AND x.deleted = 0 AND x.author_id != m.user_id
             AND x.id > MAX(COALESCE(tr.last_read_id, 0), m.thread_floor) AND x.thread_id > m.from_id
             AND (EXISTS (SELECT 1 FROM messages t WHERE (t.id = x.thread_id OR (t.thread_id = x.thread_id AND t.deleted = 0)) AND t.author_id = m.user_id)
               OR EXISTS (SELECT 1 FROM json_each(x.meta, '$.mentions') j WHERE j.value = m.user_id)
               OR json_extract(x.meta, '$.mentionAll') = 1)) AS thread_unread,
        (SELECT x.id FROM messages x WHERE x.room_id = r.id ORDER BY x.id DESC LIMIT 1) AS last_id
      FROM rooms r LEFT JOIN members m ON m.room_id = r.id AND m.user_id = ?
        LEFT JOIN room_prefs p ON p.room_id = r.id AND p.user_id = ?
      WHERE (r.visibility = 'public' OR m.user_id IS NOT NULL)
        AND r.space_id IN (SELECT sm.space_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.user_id = ? AND s.deleted_at IS NULL)
        AND r.archived = ?
      ORDER BY r.updated_at DESC`;

// 방 목록 조회의 activeAt 을 방마다 적어 둔 값(rooms.latest_*)으로 바꾸기 전의 SQL(설계 H4a, server.js 의 ROOMS_SQL 을 그대로 옮김)이에요.
// 새 조회가 보는 사람마다 같은 결과를 주는지 견주는 기준이라 고치지 않아요(test/roomsQuery.test.js, scripts/bench-rooms.mjs).
const authorVisible = (a, viewer) => `NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.user_id = ${viewer} AND b.target_id = ${a}.author_id)`;
export const PRE_H4A_ROOMS_SQL = `SELECT r.*, m.role AS my_role, m.ai AS my_ai, m.ai_chosen AS my_ai_chosen, m.agent AS my_agent, m.last_read_id, m.from_id AS my_from_id, COALESCE(p.favorite, 0) AS favorite, COALESCE(p.muted, 0) AS muted, COALESCE(p.mute_off, 0) AS mute_off,
        (SELECT COUNT(*) FROM members x WHERE x.room_id = r.id) AS member_count,
        (SELECT COUNT(*) FROM messages x WHERE x.room_id = r.id AND x.kind = 'decision_request' AND x.target_user_id = ?
           AND m.user_id IS NOT NULL AND x.id > m.from_id AND ${authorVisible('x', 'm.user_id')} AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.request_id = x.id)) AS open_requests,
        (SELECT COUNT(*) FROM messages x WHERE x.room_id = r.id AND m.user_id IS NOT NULL AND x.thread_id IS NULL AND x.id > MAX(m.last_read_id, m.from_id)
           AND x.author_id != ? AND x.deleted = 0 AND x.kind NOT IN ('decision', 'system') AND ${linkedOk('x', 'm.from_id')} AND ${authorVisible('x', 'm.user_id')}) AS unread,
        (SELECT COUNT(*) FROM messages x WHERE x.room_id = r.id AND m.user_id IS NOT NULL AND x.thread_id IS NULL AND x.id > MAX(m.last_read_id, m.from_id)
           AND x.author_id != m.user_id AND x.deleted = 0 AND x.kind NOT IN ('decision', 'system') AND ${linkedOk('x', 'm.from_id')}
           AND ${authorVisible('x', 'm.user_id')} AND (EXISTS (SELECT 1 FROM json_each(x.meta, '$.mentions') j WHERE j.value = m.user_id) OR json_extract(x.meta, '$.mentionAll') = 1)) AS mentions,
        (SELECT COUNT(*) FROM messages x LEFT JOIN thread_reads tr ON tr.user_id = m.user_id AND tr.thread_id = x.thread_id
           WHERE x.room_id = r.id AND m.user_id IS NOT NULL AND x.thread_id IS NOT NULL AND x.deleted = 0 AND x.author_id != m.user_id
             AND x.id > m.thread_floor AND x.id > MAX(COALESCE(tr.last_read_id, 0), m.thread_floor) AND x.thread_id > m.from_id AND ${authorVisible('x', 'm.user_id')}
             AND (EXISTS (SELECT 1 FROM messages t WHERE (t.id = x.thread_id OR (t.thread_id = x.thread_id AND t.deleted = 0)) AND t.author_id = m.user_id)
               OR EXISTS (SELECT 1 FROM json_each(x.meta, '$.mentions') j WHERE j.value = m.user_id)
               OR json_extract(x.meta, '$.mentionAll') = 1)) AS thread_unread,
        (SELECT x.id FROM messages x WHERE x.room_id = r.id ORDER BY x.id DESC LIMIT 1) AS last_id,
        COALESCE((SELECT x.created_at FROM messages x WHERE x.room_id = r.id AND x.thread_id IS NULL AND ${authorVisible('x', 'm.user_id')} AND x.kind != 'system' AND ${linkedOk('x', 'm.from_id')} ORDER BY x.id DESC LIMIT 1), r.created_at) AS active_at
      FROM rooms r LEFT JOIN members m ON m.room_id = r.id AND m.user_id = ?
        LEFT JOIN room_prefs p ON p.room_id = r.id AND p.user_id = ?
      WHERE m.user_id IS NOT NULL
        AND r.space_id IN (SELECT sm.space_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.user_id = ? AND s.deleted_at IS NULL)
        AND r.archived = ?
      ORDER BY CASE WHEN r.archived = 1 THEN r.updated_at END DESC, active_at DESC, r.id DESC`;

// 서버(roomsFor)와 같은 순서로 값을 넣어 조회합니다.
export const roomRows = (stmt, userId, archived) => stmt.all(userId, userId, userId, userId, userId, archived ? 1 : 0);

// 씨앗이 같으면 같은 자료가 나오는 난수(mulberry32)
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// openDb 로 연 빈 DB 에 자료를 넣습니다.
//   realistic: 참이면 운영과 비슷한 모양(대부분 방을 만들 때부터 있었고, 거의 끝까지 읽음), 거짓이면 경계를 고루 밟는 무작위 값
export function fillRooms(db, { seed = 1, users = 100, rooms = 300, messages = 200000, memberRate = 0.3, realistic = true } = {}) {
  const rand = rng(seed);
  const int = (n) => Math.floor(rand() * n); // 0..n-1
  const chance = (p) => rand() < p;
  const t = '2026-01-01T00:00:00.000Z';
  db.exec('BEGIN');
  const insertUser = db.prepare(`INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, created_at)
    VALUES (?, ?, 'x', 'x', 1, 'x', 'x', 'x', 'x', 'active', ?)`);
  for (let u = 1; u <= users; u++) insertUser.run(`u${u}@example.com`, `사용자${u}`, t);

  // 공간 셋: 기본 공간(openDb 가 만듦), 일부만 들어 있는 공간, 지워진 공간
  const spaceA = db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  const insertSpace = db.prepare('INSERT INTO spaces (name, created_at, deleted_at) VALUES (?, ?, ?)');
  const spaceB = Number(insertSpace.run('둘째 공간', t, null).lastInsertRowid);
  const spaceGone = Number(insertSpace.run('지워진 공간', t, t).lastInsertRowid);
  const joinSpace = db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, joined_at) VALUES (?, ?, ?)');
  for (let u = 1; u <= users; u++) {
    if (realistic || chance(0.9)) joinSpace.run(spaceA, u, t);
    if (chance(0.4)) joinSpace.run(spaceB, u, t);
    if (chance(0.5)) joinSpace.run(spaceGone, u, t);
  }

  const insertRoom = db.prepare('INSERT INTO rooms (title, visibility, archived, created_by, created_at, updated_at, space_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (let r = 1; r <= rooms; r++) {
    const space = chance(0.75) ? spaceA : chance(0.8) ? spaceB : spaceGone;
    insertRoom.run(`방${r}`, chance(0.6) ? 'public' : 'private', chance(0.1) ? 1 : 0, 1 + int(users), t, new Date(Date.UTC(2026, 0, 1) + int(1e9)).toISOString(), space);
  }

  // 글: 방마다 원글 번호를 기억해 두고, 댓글은 같은 방의 원글에 답니다.
  const insertMessage = db.prepare(`INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertDecision = db.prepare("INSERT INTO decisions (room_id, request_id, outcome, decided_by, created_at) VALUES (?, ?, 'approve', ?, ?)");
  const roots = Array.from({ length: rooms + 1 }, () => []);
  const threads = Array.from({ length: rooms + 1 }, () => []); // 이미 댓글이 달린 원글(댓글은 주로 최근 스레드에 이어 달림)
  const questions = Array.from({ length: rooms + 1 }, () => []);
  for (let i = 1; i <= messages; i++) {
    const room = 1 + int(rooms);
    const author = 1 + int(users);
    const k = rand();
    const meta = {};
    let kind = 'chat', target = null, thread = null;
    if (roots[room].length && chance(realistic ? 0.2 : 0.35)) {
      const open = threads[room];
      if (open.length && chance(0.85)) thread = open[open.length - 1 - int(Math.min(open.length, 5))];
      else open.push(thread = roots[room][int(roots[room].length)]);
      if (chance(0.15)) meta.mentions = [1 + int(users), 1 + int(users)];
      if (chance(0.03)) meta.mentionAll = true;
    } else if (k < 0.04) {
      kind = 'question'; target = 1 + int(users);
    } else if (k < 0.07) {
      kind = 'decision_request'; target = 1 + int(users);
      if (questions[room].length) meta.questionId = questions[room][int(questions[room].length)];
    } else if (k < 0.09) {
      kind = 'decision';
      if (questions[room].length) meta.questionId = questions[room][int(questions[room].length)];
    } else if (k < 0.12) kind = 'system';
    else if (k < 0.15) kind = 'ai_draft';
    const deleted = chance(realistic ? 0.02 : 0.15) ? 1 : 0;
    const body = chance(realistic ? 0.5 : 0.3) ? '' : 'x'; // 빈 내용 = 받을 사람이 모두 받아 서버가 지운 글
    insertMessage.run(room, kind, author, target, body, JSON.stringify(meta), deleted, t, thread);
    if (!thread) roots[room].push(i);
    if (kind === 'question') questions[room].push(i);
    if (kind === 'decision_request' && chance(0.5)) insertDecision.run(room, i, author, t);
  }

  const insertMember = db.prepare(`INSERT INTO members (room_id, user_id, role, ai, last_read_id, joined_at, from_id, thread_floor) VALUES (?, ?, '', ?, ?, ?, ?, ?)`);
  const insertPref = db.prepare('INSERT INTO room_prefs (user_id, room_id, favorite, muted) VALUES (?, ?, ?, ?)');
  const insertRead = db.prepare('INSERT OR REPLACE INTO thread_reads (user_id, thread_id, last_read_id) VALUES (?, ?, ?)');
  for (let r = 1; r <= rooms; r++) {
    for (let u = 1; u <= users; u++) {
      if (chance(0.15)) insertPref.run(u, r, int(2), int(2)); // 구성원이 아닌 사람의 설정 줄도 섞입니다
      if (!chance(memberRate)) continue;
      const any = () => int(messages + 2); // 0..messages+1
      const recent = () => Math.max(0, messages - int(Math.max(1, Math.floor(messages / 20))));
      const from = realistic ? (chance(0.8) ? 0 : int(messages)) : (chance(0.4) ? 0 : any());
      const read = realistic ? Math.max(from, recent()) : (chance(0.2) ? 0 : any());
      const floor = realistic ? (chance(0.7) ? from : recent()) : (chance(0.4) ? 0 : any());
      insertMember.run(r, u, chance(0.5) ? 'claude' : 'none', read, t, from, floor);
      for (const root of roots[r]) {
        if (chance(realistic ? 0.02 : 0.2)) insertRead.run(u, root, realistic ? recent() : any());
      }
    }
  }
  db.exec('COMMIT');
  return { users, rooms, messages };
}

// 차단을 무작위로 넣어요(rate: 두 사람 사이에 차단이 있을 확률).
export function addBlocks(db, { seed = 1, users = 12, rate = 0.15 } = {}) {
  const rand = rng(seed * 7919);
  const insert = db.prepare("INSERT OR IGNORE INTO user_blocks (user_id, target_id, created_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z')");
  for (let u = 1; u <= users; u++) for (let v = 1; v <= users; v++) if (u !== v && rand() < rate) insert.run(u, v);
}

// 방 목록 activeAt 의 예외 길을 꼭 밟게, 방 몇 개의 마지막 글을 (1) 들어오기 전 질문에 걸린 판정 (2) 차단된 사람이 많이 차단당한 사람의 글로 만들어요.
// 글은 실제처럼 INSERT 로 넣어요(트리거가 rooms.latest_* 를 고쳐요).
export function addLatestEdges(db, { seed = 1 } = {}) {
  const rand = rng(seed * 104729);
  const rooms = db.prepare('SELECT id FROM rooms ORDER BY id').all().map((r) => r.id);
  const insert = db.prepare(`INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id)
    VALUES (?, ?, ?, NULL, 'x', ?, 0, '2026-06-01T00:00:00.000Z', NULL)`);
  const blocked = db.prepare('SELECT target_id AS id, COUNT(*) AS n FROM user_blocks GROUP BY target_id ORDER BY n DESC, target_id LIMIT 1').get()?.id || 1;
  for (const room of rooms) {
    const pick = rand();
    if (pick < 0.3) {
      // 방의 가장 이른 질문(없으면 번호 1)에 걸린 판정·판정 요청: from_id 가 그보다 큰 구성원에게는 숨겨짐
      const q = db.prepare("SELECT id FROM messages WHERE room_id = ? AND kind = 'question' ORDER BY id LIMIT 1").get(room)?.id || 1;
      insert.run(room, rand() < 0.5 ? 'decision' : 'decision_request', 1 + Math.floor(rand() * 5), JSON.stringify({ questionId: q }));
    } else if (pick < 0.55) {
      insert.run(room, 'chat', blocked, '{}');
    } else if (pick < 0.65) {
      insert.run(room, 'system', 1, '{}'); // 안내 줄은 순서를 바꾸지 않아요
    }
  }
}
