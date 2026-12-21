// 대규모 목록 쪽 받기(페이징)를 재는 가짜 자료를 DB 에 직접 넣습니다(설계 ~/.ohabout-dev/design/paging/DESIGN.md 4.3).
// 측정(scripts/bench-paging.mjs)이 씁니다. 서버 코드는 이 파일을 쓰지 않습니다. 운영 DB 에는 쓰지 않습니다(부르는 쪽이 임시 DB 를 엽니다).
//
// 모양(scale=1):
//   사용자 5,000명(숨김 2%, 회사 전용 5%) — 큰 회사(big.example) 60%, 나머지는 작은 회사 50곳
//   공간: 전체 워크스페이스(회사 전용이 아닌 사람 모두) + 큰 회사 기본 워크스페이스(큰 회사 사람 모두, 약 3,000명) + 팀 공간 30개(50~500명)
//   채널 20,000개: 5,000명 채널 3개(전체 워크스페이스), 500명 채널 50개, 나머지 2~30명
//   많이 든 사람(heavy): 1~4번은 채널 1,000개씩에 더 들어가요(열쇠 목록 측정용)
//   DM 30,000개, 글 500,000건(스레드 20%, 판정 요청·판정 일부, 큰 채널에 5%), 차단 일부
import { createHash, randomBytes } from 'node:crypto';
import { rng } from './rooms-fixture.mjs';

export const BIG_ORG = 'big.example';

export function scaleSize(scale = 1) {
  const n = (v, min = 1) => Math.max(min, Math.round(v * scale));
  return {
    users: n(5000, 20), teamSpaces: n(30, 2), channels: n(20000, 10), bigChannels: 3, midChannels: n(50, 1),
    dms: n(30000, 5), messages: n(500000, 100), heavy: 4, heavyRooms: n(1000, 5),
  };
}

// openDb 로 연 빈 DB 에 넣어요. 돌려주는 값: 측정에 쓰는 번호들(공간·큰 채널·많이 든 사람).
export function fillScale(db, { seed = 21, scale = 1 } = {}) {
  const size = scaleSize(scale);
  const rand = rng(seed);
  const int = (n) => Math.floor(rand() * n);
  const chance = (p) => rand() < p;
  const pick = (arr) => arr[int(arr.length)];
  const sampleFrom = (arr, k) => {
    if (k >= arr.length) return arr.slice();
    const out = new Set();
    while (out.size < k) out.add(arr[int(arr.length)]);
    return [...out];
  };
  const T0 = Date.UTC(2026, 0, 1);
  const iso = (ms) => new Date(ms).toISOString();
  const t = iso(T0);
  db.exec('BEGIN');
  // 사용자: 이름은 한글·영문을 섞어(정렬 확인) 같은 이름도 조금 있게
  const family = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', 'Kim', 'Lee', 'Park', 'Alex', 'Sam'];
  const given = ['민준', '서연', '도윤', '하은', '지호', '수아', '예준', '지우', 'Chris', 'Jordan', 'Taylor', 'Morgan'];
  const insertUser = db.prepare(`INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, created_at, directory_hidden, org_only)
    VALUES (?, ?, 'x', 'x', 1, ?, 'x', ?, 'x', 'active', ?, ?, ?)`);
  const users = [];
  for (let u = 1; u <= size.users; u++) {
    const big = u <= 4 || chance(0.6); // 많이 든 사람(1~4)은 큰 회사
    const email = big ? `u${u}@${BIG_ORG}` : `u${u}@co${u % 50}.example`;
    const hidden = u > 20 && chance(0.02) ? 1 : 0; // 표본(앞 20명)은 숨기지 않아요
    const orgOnly = big && u > 2000 && chance(0.05 / 0.6) ? 1 : 0; // 소켓 측정(앞 2,000명)은 회사 전용이 아니게
    const key = createHash('sha256').update(`k${u}`).digest('base64');
    const id = Number(insertUser.run(email, `${pick(family)}${pick(given)}${u % 7 === 0 ? '' : u}`, key, key, t, hidden, orgOnly).lastInsertRowid);
    users.push({ id, big, orgOnly });
  }
  // 공간
  const home = db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  const insertSpace = db.prepare("INSERT INTO spaces (name, created_at, org) VALUES (?, ?, ?)");
  const company = Number(insertSpace.run('Big', t, BIG_ORG).lastInsertRowid);
  db.prepare('INSERT INTO org_settings (domain, auto_approve, updated_at, home_space) VALUES (?, 0, ?, ?)').run(BIG_ORG, t, company);
  const joinSpace = db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, ?, ?)');
  const spaceMembers = new Map([[home, []], [company, []]]);
  for (const u of users) {
    if (!u.orgOnly) { joinSpace.run(home, u.id, u.id === 1 ? 1 : 0, t); spaceMembers.get(home).push(u.id); }
    if (u.big) { joinSpace.run(company, u.id, u.id === 1 ? 1 : 0, t); spaceMembers.get(company).push(u.id); }
  }
  const teams = [];
  const open = users.filter((u) => !u.orgOnly).map((u) => u.id);
  for (let s = 0; s < size.teamSpaces; s++) {
    const id = Number(insertSpace.run(`Team ${s + 1}`, t, '').lastInsertRowid);
    const members = sampleFrom(open, 50 + int(451));
    members.forEach((uid, i) => joinSpace.run(id, uid, i === 0 ? 1 : 0, t));
    spaceMembers.set(id, members);
    teams.push(id);
  }
  // 채널
  const insertRoom = db.prepare('INSERT INTO rooms (title, kind, visibility, archived, created_by, created_at, updated_at, space_id, dm_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insertMember = db.prepare("INSERT OR IGNORE INTO members (room_id, user_id, role, ai, last_read_id, joined_at, from_id) VALUES (?, ?, '', ?, ?, ?, 0)");
  const roomMembers = []; // 방 번호 → 구성원(글쓴이 고르기)
  const rooms = [];
  const addRoom = (space, members, { kind = 'discussion', title, dmKey = null } = {}) => {
    const id = Number(insertRoom.run(title || '', kind, kind === 'dm' ? 'private' : (chance(0.6) ? 'public' : 'private'), kind !== 'dm' && chance(0.05) ? 1 : 0,
      members[0], t, iso(T0 + int(300 * 86400e3)), space, dmKey).lastInsertRowid);
    for (const uid of members) insertMember.run(id, uid, chance(0.1) ? 'claude' : 'none', 0, t);
    roomMembers[id] = members;
    rooms.push(id);
    return id;
  };
  const big = [];
  for (let c = 0; c < size.bigChannels; c++) big.push(addRoom(home, spaceMembers.get(home), { title: `all-hands ${c + 1}` }));
  for (let c = 0; c < size.midChannels; c++) {
    const space = c % 2 ? company : home;
    addRoom(space, sampleFrom(spaceMembers.get(space), 500), { title: `mid ${c + 1}` });
  }
  const small = [];
  const rest = size.channels - size.bigChannels - size.midChannels;
  for (let c = 0; c < rest; c++) {
    const r = rand();
    const space = r < 0.6 ? home : r < 0.8 ? company : pick(teams);
    const id = addRoom(space, sampleFrom(spaceMembers.get(space), 2 + int(29)), { title: `ch ${c + 1}` });
    if (space === home) small.push(id);
  }
  // 많이 든 사람: 전체 워크스페이스 작은 채널 heavyRooms 개에 더 들어가요
  for (let u = 1; u <= Math.min(size.heavy, users.length); u++) {
    for (const id of sampleFrom(small, size.heavyRooms)) if (insertMember.run(id, u, 'none', 0, t).changes) roomMembers[id] = [...roomMembers[id], u];
  }
  // DM: 전체 워크스페이스의 두 사람
  const homeIds = spaceMembers.get(home);
  const dmKeys = new Set();
  for (let d = 0; d < size.dms; d++) {
    const a = pick(homeIds);
    const b = pick(homeIds);
    const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
    if (a === b || dmKeys.has(key)) continue;
    dmKeys.add(key);
    addRoom(home, [a, b], { kind: 'dm', dmKey: key });
  }
  // 글: 큰 채널에 5%, 나머지는 고르게. 스레드 20%, 판정 요청·판정·질문·안내 줄 일부
  const insertMessage = db.prepare(`INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`);
  const insertDecision = db.prepare("INSERT INTO decisions (room_id, request_id, outcome, decided_by, created_at) VALUES (?, ?, 'approve', ?, ?)");
  const roots = new Map();
  const questions = new Map();
  for (let i = 1; i <= size.messages; i++) {
    const room = chance(0.05) ? pick(big) : pick(rooms);
    const members = roomMembers[room];
    const author = pick(members);
    const k = rand();
    const meta = {};
    let kind = 'chat', target = null, thread = null;
    const rr = roots.get(room);
    if (rr?.length && chance(0.2)) thread = rr[rr.length - 1 - int(Math.min(rr.length, 5))];
    else if (k < 0.03) { kind = 'question'; target = pick(members); }
    else if (k < 0.05) { kind = 'decision_request'; target = pick(members); const qs = questions.get(room); if (qs?.length) meta.questionId = pick(qs); }
    else if (k < 0.06) { kind = 'decision'; const qs = questions.get(room); if (qs?.length) meta.questionId = pick(qs); }
    else if (k < 0.08) kind = 'system';
    const id = Number(insertMessage.run(room, kind, author, target, 'x', JSON.stringify(meta), iso(T0 + i * 1000), thread).lastInsertRowid);
    if (!thread) { if (!rr) roots.set(room, [id]); else rr.push(id); }
    if (kind === 'question') { const qs = questions.get(room); if (qs) qs.push(id); else questions.set(room, [id]); }
    if (kind === 'decision_request' && chance(0.5)) insertDecision.run(room, id, author, t);
  }
  // 읽음: 대부분 거의 끝까지 읽음
  const last = db.prepare('SELECT MAX(id) AS id FROM messages').get().id || 0;
  db.prepare('UPDATE members SET last_read_id = ? WHERE abs(random()) % 10 < 8').run(Math.max(0, last - Math.floor(last / 50)));
  // 차단 일부
  const insertBlock = db.prepare('INSERT OR IGNORE INTO user_blocks (user_id, target_id, created_at) VALUES (?, ?, ?)');
  for (let b = 0; b < Math.round(size.users / 50); b++) { const a = pick(homeIds); const c = pick(homeIds); if (a !== c) insertBlock.run(a, c, t); }
  db.exec('COMMIT');
  return { size, home, company, teams, big, heavy: Array.from({ length: Math.min(size.heavy, users.length) }, (_, i) => i + 1), users: users.length };
}

// 로그인 세션(토큰)을 직접 만들어요. 돌려주는 값: userId → 토큰.
export function sessionsFor(db, ids, sessionKey) {
  const at = new Date().toISOString();
  const until = new Date(Date.now() + 7 * 86400e3).toISOString();
  const insert = db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at, sid, client, device, last_seen) VALUES (?, ?, ?, ?, ?, 'mac', 'bench', ?)");
  const out = new Map();
  db.exec('BEGIN');
  for (const id of ids) {
    const token = randomBytes(24).toString('hex');
    insert.run(sessionKey(token), id, at, until, randomBytes(12).toString('hex'), at);
    out.set(id, token);
  }
  db.exec('COMMIT');
  return out;
}
