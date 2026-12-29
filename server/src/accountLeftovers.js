// 탈퇴한 사람을 가리키는 채로 남는 값 치우기: 아무도 남지 않은 회사와 워크스페이스, 접속 기록, 다른 사람의 안내 줄에 적힌 이름.
//   · 탈퇴할 때: db.js eraseAccountData 가 같은 트랜잭션 안에서 그 사람 몫만(eraseLeftoversOf)
//   · 서버를 켤 때: 탈퇴한 계정의 수가 마지막으로 치웠을 때와 다르면 이미 탈퇴한 모든 사람의 것을 다시 훑어요(sweepAccountLeftovers, ROOM_ACCOUNT_LEFTOVERS=0 이면 하지 않음)
//     1.0.97 까지의 서버가 남긴, 삭제한 투표의 표와 삭제한 메시지의 반응은 켤 때마다 봐요(지금은 삭제할 때 지워서, 옛 서버로 되돌렸다 온 때만 있어요)
//   · 지우지 않고 세기만: ROOM_DB=/data/rooms.db node src/accountLeftovers.js --count (읽기 전용으로 열고, 줄 번호와 수만 보여 줘요)
// 세기와 지우기는 같은 조건(steps 의 where)을 써요. 사람이 한 명이라도 남은 회사와 워크스페이스의 것은 건드리지 않아요.
// 남은 사람: 쓰는 중, 승인 대기, 사용 중지. 승인된 적 없이 거절된 신청자만 빼요(refused). 회사 Google 연결의 비밀값은 쓰는 중이거나 승인을 기다리는 사람이 없으면 지워요.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { serviceBotNote } from './roomTerms.mjs';

const DELETED_NAME = '삭제된 계정'; // hangul-ok: 계정을 지울 때 남기는 저장 이름(데이터). db.js eraseAccountData 와 같은 값
const MARK = 'account_leftovers_1'; // 마지막으로 치웠을 때의 탈퇴한 계정 수
const DOMAIN = (col) => `lower(substr(${col}, instr(${col}, '@') + 1))`;
const ids = (n) => `(SELECT value FROM json_each(?${n}))`;
const columnsOf = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

const STAYS = `u.status != 'deleted' AND u.id NOT IN ${ids(1)}`; // ?1: refused 의 번호들
// 삭제했거나 아무도 읽을 수 없어 내용을 지운 메시지의 투표와 반응
const OF_DELETED = ['poll_votes', 'reactions'].map((table) => (
  { table, drop: true, where: `EXISTS (SELECT 1 FROM messages m WHERE m.id = ${table}.message_id AND (m.deleted = 1 OR (m.body = '' AND m.kind != 'system')))`, args: [] }));
const USES = "u.status IN ('active', 'pending')";

/**
 * 승인된 적 없이 거절된 가입 신청자(거절하면 사용 중지와 같은 상태가 돼요). 거절 기록이 있으면 그때까지 승인 전이었고, 그 뒤로 승인하거나 다시 쓰게 한 기록도,
 * 스스로 한 일도, 들어간 채널도, 만든 것도 없는 사람만이에요. 기록이 없어 모르는 사람은 넣지 않아요(남은 사람으로 봐요).
 * 가입하면 승인 전에도 전체 워크스페이스와 회사 기본 워크스페이스의 구성원 줄이 생겨서, 그 줄은 쓴 증거로 보지 않아요.
 */
function refused(db) {
  const off = db.prepare(`SELECT u.id FROM users u WHERE u.status = 'disabled' AND u.is_admin = 0 AND u.org_admin = 0
    AND u.id IN (SELECT target_id FROM audit WHERE action IN ('user.reject', 'org.reject'))`).all().map((r) => r.id);
  if (!off.length) return [];
  const used = new Set(db.prepare(`SELECT actor_id AS id FROM audit WHERE actor_id IN ${ids(1)}
    UNION SELECT target_id FROM audit WHERE target_id IN ${ids(1)} AND action IN ('user.approve', 'org.approve', 'user.enable', 'user.disable')
    UNION SELECT user_id FROM members WHERE user_id IN ${ids(1)}
    UNION SELECT created_by FROM rooms WHERE created_by IN ${ids(1)}
    UNION SELECT created_by FROM spaces WHERE created_by IN ${ids(1)}`).all(JSON.stringify(off)).map((r) => r.id));
  return off.filter((id) => !used.has(id));
}

/**
 * 회사(메일 도메인) 가운데 who 에 드는 사람이 아무도 없는 것. 지금 그 도메인을 쓰는 사람뿐 아니라, 전에 쓴 사람이 있어도 남겨요:
 * 운영자가 메일 도메인을 바꿔 준 회사는 탈퇴한 것이 아니에요. 옛 도메인은 기록에 적힌 메일, 그 사람이 만든 워크스페이스와 바꾼 설정에서 찾아요.
 */
function without(db, domains, who, ...args) {
  const col = (sql) => db.prepare(sql).all(...args).map((r) => r.d);
  const live = new Set(col(`SELECT DISTINCT ${DOMAIN('u.email')} AS d FROM users u WHERE ${who}`));
  const left = [...new Set(domains)].filter((d) => d && !live.has(d));
  if (!left.length) return []; // 거의 언제나 여기서 끝나요(기록 전체를 훑지 않음)
  const moved = new Set([
    ...['actor', 'target'].flatMap((p) => col(`SELECT DISTINCT ${DOMAIN(`a.${p}_email`)} AS d FROM audit a JOIN users u ON u.id = a.${p}_id WHERE a.${p}_email != '' AND ${who}`)),
    ...col(`SELECT DISTINCT s.org AS d FROM spaces s JOIN users u ON u.id = s.created_by WHERE s.org != '' AND ${who}`),
    // 앱 관리자는 남의 회사 대표를 회수하면서 그 회사의 바로 가입을 꺼요. 그 회사 사람이었던 적이 있으면 위의 기록에 그때의 메일이 있어요
    ...col(`SELECT o.domain AS d FROM org_settings o JOIN users u ON u.id = o.updated_by WHERE ${who} AND NOT EXISTS (
      SELECT 1 FROM audit a WHERE a.actor_id = u.id AND a.actor_email != '' AND a.action = 'org.auto_approve_off' AND lower(a.detail) = o.domain)`),
  ]);
  return left.filter((d) => !moved.has(d));
}

/**
 * 이제 아무도 닿을 수 없는 워크스페이스: 전체 워크스페이스가 아니고, 구성원이 없고, 그 안의 어느 채널에도 사람이 없고, 관리할 회사 사람도 없음.
 * 1:1 대화의 구성원 줄은 워크스페이스에서 빠져도 남으므로 세지 않아요(대화의 글은 그대로이고, 두 사람이 다른 곳에서 만나면 그리로 옮겨 이어져요).
 * 지운 표시만 한 워크스페이스는 구성원 줄이 남아 있어 여기 들지 않아요(되살릴 수 있게 둬요).
 */
const emptySpaces = (db, out) => db.prepare(`SELECT s.id, s.org, s.created_by FROM spaces s WHERE s.is_default = 0
  AND NOT EXISTS (SELECT 1 FROM space_members m JOIN users u ON u.id = m.user_id WHERE m.space_id = s.id AND ${STAYS})
  AND NOT EXISTS (SELECT 1 FROM rooms r JOIN members m ON m.room_id = r.id JOIN users u ON u.id = m.user_id WHERE r.space_id = s.id AND r.kind != 'dm' AND ${STAYS})`).all(out);

/**
 * 치울 것의 목록. people: 탈퇴한 사람 번호, orgs: 아무도 남지 않은 회사, idle: 쓰는 사람도 기다리는 사람도 없는 회사, spaces: 아무도 닿을 수 없는 워크스페이스 번호.
 * 표나 칸이 아직 없는 옛 DB 를 세기만 할 때는 그 줄을 건너뛰어요.
 */
function steps({ people, orgs, idle, spaces, at, past }) {
  const [who, org, unused, space] = [people, orgs, idle, spaces].map((v) => JSON.stringify(v));
  return [
    { table: 'org_settings', drop: true, where: `domain IN ${ids(1)}`, args: [org] },
    { table: 'svc_google_orgs', drop: true, where: `org IN ${ids(1)}`, args: [unused] }, // 회사가 함께 쓰던 Google 연결 정보(비밀값째)
    { table: 'rooms', set: "title = '', description = ''", where: `space_id IN ${ids(1)} AND (title != '' OR description != '')`, args: [space] },
    { table: 'spaces', set: "name = '', description = '', org = '', default_stages = NULL, deleted_at = COALESCE(deleted_at, ?2)",
      where: `id IN ${ids(1)} AND (name != '' OR description != '' OR org != '' OR default_stages IS NOT NULL)`, args: [space], more: [at] },
    // 가입과 로그인 막힘의 detail 에는 그때의 메일이 있어요. 메일을 바꾼 사람은 지금 메일로 찾아지지 않으니 통째로 비워요.
    { table: 'audit', set: "detail = ''", where: `detail != '' AND (actor_id IN ${ids(1)} OR target_id IN ${ids(1)}) AND (action GLOB 'signup.*' OR action = 'login.account_locked')`, args: [who] },
    { table: 'audit', needs: ['org'], set: "org = '', detail = '', space_name = ''",
      where: `(org IN ${ids(1)} OR (action GLOB 'org.*' AND lower(detail) IN ${ids(1)}) OR space_id IN ${ids(2)}) AND (org != '' OR detail != '' OR space_name != '')`, args: [org, space] },
    // 로그인한 적이 있는 접속 주소. 이 표에는 사람 번호가 없어, 그 메일을 쓰는 계정이 없으면 지워요(메일을 바꾼 뒤 탈퇴한 사람의 옛 메일도)
    { table: 'known_logins', drop: true, where: "email NOT IN (SELECT lower(email) FROM users WHERE status != 'deleted')", args: [] },
    // 끝난 로그인의 기기 이름(까닭과 해시는 남겨 늦게 켜진 기기가 지울 수 있게)
    { table: 'ended_sessions', needs: ['user_id', 'wiped_at'], set: 'user_id = NULL, sid = NULL, client = NULL, device = NULL, label = NULL, install = NULL, created_at = NULL, last_seen = NULL, wiped_at = NULL',
      where: `user_id IN ${ids(1)}`, args: [who] },
    { table: 'bookmarks', key: 'user_id', drop: true, where: `user_id IN ${ids(1)}`, args: [who] }, // 북마크를 모르는 1.0.97 로 되돌린 사이 탈퇴한 사람의 것(줄 번호가 없는 표라 사람 번호를 보여 줘요)
    ...(past ? OF_DELETED : []),
  ];
}

// 다른 사람이 남긴 안내 줄과 질문에는 그때의 이름이 재료로 적혀 있어요. 줄은 남기고 탈퇴한 사람의 이름만 지워요(앱은 이름이 없는 줄을 이름 없이 그려요).
// near: 한 사람만 찾을 때 그 번호가 든 줄로 먼저 좁혀요(글이 많은 서버에서 탈퇴가 서버를 오래 잡지 않게). meta 는 언제나 빈칸 없이 이어 쓴 JSON 이라 빠지는 줄이 없고,
// 더 긴 번호(12 를 찾을 때 123)도 걸리지만 withoutNames 가 걸러요
const NAMED = (near) => `SELECT id, kind, meta FROM messages WHERE kind IN ('system', 'question') AND deleted = 0 ${near ? `AND instr(meta, CASE kind WHEN 'system' THEN '"id":' ELSE '"userId":' END || ?1)` : ''} AND json_valid(meta) AND (
  (kind = 'system' AND json_extract(meta, '$.event') IN ('service_bot', 'member_removed', 'stage', 'stage_assign')) OR (kind = 'question' AND json_type(meta, '$.targets') = 'array'))`;
function withoutNames(row, gone) {
  const meta = JSON.parse(row.meta);
  let hit = false;
  const clear = (person, id, name) => { if (person && gone.has(person[id]) && person.name && person.name !== name) { person.name = name; hit = true; } };
  if (row.kind === 'question') for (const t of meta.targets) clear(t, 'userId', DELETED_NAME); // 질문은 받은 사람을 이름으로 늘어놓아서 빈칸 대신 지운 계정의 이름으로
  else clear({ service_bot: meta.owner, member_removed: meta.by, stage: meta.from?.owner, stage_assign: meta.previous }[meta.event], 'id', '');
  return hit ? meta : null;
}
function clearNames(db, people, dry) {
  const gone = new Set(people);
  const found = [];
  const near = gone.size === 1 ? people.map(String) : [];
  if (gone.size) for (const row of db.prepare(NAMED(near.length > 0)).iterate(...near)) { const meta = withoutNames(row, gone); if (meta) found.push({ id: row.id, kind: row.kind, meta }); }
  if (dry) return found.map((r) => r.id);
  const note = db.prepare('UPDATE messages SET body = COALESCE(?, body), meta = ?, body_rev = body_rev + 1 WHERE id = ?');
  const question = db.prepare('UPDATE messages SET meta = ? WHERE id = ?'); // 질문의 판 번호는 그대로: 올리면 받은 판정이 고치기 전 질문의 것이 돼요
  for (const { id, kind, meta } of found) {
    if (kind === 'question') question.run(JSON.stringify(meta), id);
    else note.run(meta.event === 'service_bot' ? serviceBotNote(meta).text : null, JSON.stringify(meta), id);
  }
  return found.map((r) => r.id);
}

/** 세거나(dry) 치워요 → [{ table, what, rows, ids }]. what 은 지움(delete)·비움(clear) */
function run(db, scope, dry) {
  const out = [];
  const tables = new Map();
  const has = (table, needs = []) => {
    if (!tables.has(table)) tables.set(table, columnsOf(db, table));
    return tables.get(table).length > 0 && needs.every((c) => tables.get(table).includes(c));
  };
  for (const s of steps(scope)) {
    const what = s.drop ? 'delete' : 'clear';
    if (!has(s.table, s.needs)) { out.push({ table: s.table, what, rows: 0, ids: [] }); continue; }
    if (dry) {
      const rows = db.prepare(`SELECT ${s.key || 'rowid'} AS id FROM ${s.table} WHERE ${s.where}`).all(...s.args);
      out.push({ table: s.table, what, rows: rows.length, ids: rows.map((r) => r.id) });
    } else {
      const done = db.prepare(s.drop ? `DELETE FROM ${s.table} WHERE ${s.where}` : `UPDATE ${s.table} SET ${s.set} WHERE ${s.where}`).run(...s.args, ...(s.more || []));
      out.push({ table: s.table, what, rows: Number(done.changes) });
    }
  }
  const named = clearNames(db, scope.people, dry);
  out.push({ table: 'messages', what: 'clear', rows: named.length, ...(dry ? { ids: named } : {}) });
  return out;
}

/** 탈퇴한 그 사람 몫(eraseAccountData 의 트랜잭션 안에서, 구성원 줄과 메일을 지운 뒤). spaces: 탈퇴하기 전에 있던 워크스페이스 번호들 */
export function eraseLeftoversOf(db, { userId, email, spaces, at }) {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  const out = JSON.stringify(refused(db));
  const mine = new Set(spaces);
  const empty = emptySpaces(db, out).filter((s) => mine.has(s.id) || (s.org && s.org === domain));
  const gone = new Set(without(db, [domain, ...empty.map((s) => s.org)], STAYS, out));
  const left = empty.filter((s) => !s.org || gone.has(s.org));
  return run(db, { people: [userId], orgs: [...gone], idle: without(db, [domain, ...gone], USES), spaces: left.map((s) => s.id), at }, false);
}

/** 이미 탈퇴한 사람들의 것. 탈퇴할 때와 같은 조건을 이름이 남은 모든 회사에 써요 */
function pastScope(db) {
  const all = (sql) => db.prepare(sql).all();
  const people = all("SELECT id FROM users WHERE status = 'deleted'").map((r) => r.id);
  const out = JSON.stringify(refused(db));
  const auditOrg = columnsOf(db, 'audit').includes('org');
  const named = [
    ...all("SELECT DISTINCT org AS d FROM spaces WHERE org != ''"), ...all('SELECT domain AS d FROM org_settings'),
    ...(columnsOf(db, 'svc_google_orgs').length ? all('SELECT org AS d FROM svc_google_orgs') : []),
    ...(auditOrg ? all("SELECT DISTINCT org AS d FROM audit WHERE org != ''") : []), ...all("SELECT DISTINCT lower(detail) AS d FROM audit WHERE action GLOB 'org.*' AND detail GLOB '?*.?*'"),
  ].map((r) => r.d);
  const orgs = people.length ? without(db, named, STAYS, out) : [];
  const [goneOrgs, gone] = [new Set(orgs), new Set(people)];
  const spaces = emptySpaces(db, out).filter((s) => (s.org ? goneOrgs.has(s.org) : gone.has(s.created_by))).map((s) => s.id);
  return { people, orgs, idle: without(db, named, USES), spaces, at: new Date().toISOString(), past: true };
}

/** 지우지 않고 세기만. 읽기 전용으로 연 DB 에서도 돼요 */
export const countAccountLeftovers = (db) => run(db, pastScope(db), true);

/**
 * 서버를 켤 때. 탈퇴할 때 함께 치우니 보통은 할 일이 없지만, 이 정리를 모르는 옛 서버로 되돌린 사이 탈퇴한 사람과 도메인을 바꾼 뒤 탈퇴한 사람의 옛 도메인이 남을 수 있어요.
 * 그래서 탈퇴한 계정 수가 적어 둔 것과 다르면 다시 훑고, 같으면 하지 않아요(사용 중지만 했을 때도 다음 탈퇴 뒤에 켤 때까지 그대로예요).
 * → 치운 것의 목록, 할 일이 없으면 null
 */
export function sweepAccountLeftovers(db) {
  const deleted = String(db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'deleted'").get().n);
  if (db.prepare('SELECT value FROM meta WHERE key = ?').get(MARK)?.value === deleted) {
    const out = OF_DELETED.map(({ table, where }) => ({ table, what: 'delete', rows: Number(db.prepare(`DELETE FROM ${table} WHERE ${where}`).run().changes) })).filter((s) => s.rows);
    return out.length ? out : null;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = run(db, pastScope(db), false);
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(MARK, deleted);
    db.exec('COMMIT');
    return out;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {} // SQLite 가 먼저 되돌렸으면 원래 오류를 돌려줘요
    throw error;
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  if (process.argv[2] !== '--count') {
    console.error('사용할 옵션은 --count 하나예요(지우지 않고 세기만 해요).'); // hangul-ok: 운영자용 명령의 글(요청한 사람에게 보이지 않음)
    process.exitCode = 1;
  } else {
    const db = new DatabaseSync(process.env.ROOM_DB || '/data/rooms.db', { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 3000');
      for (const { table, what, rows, ids: found } of countAccountLeftovers(db)) {
        console.log(`${table}\t${what}\t${rows}${rows ? `\t${found.slice(0, 50).join(',')}${rows > 50 ? ',…' : ''}` : ''}`);
      }
    } finally {
      db.close();
    }
  }
}
