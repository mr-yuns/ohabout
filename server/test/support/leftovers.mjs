// 지운 뒤 DB 에 남은 줄 찾기: 서비스 봇·바깥 서비스 표를 모두 훑어요. 표가 새로 생겨도 봇·연결·사람을 가리키는 칸이 있으면 저절로 봐요.
const BOT = ['bot_id'];
const CONN = ['connection_id', 'connector_id'];
const USER = ['owner_id', 'user_id', 'asker_id', 'actor_id', 'placed_by'];

const tables = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name);
const columns = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
export const svcTables = (db) => tables(db).filter((t) => /^(svc|ext)_/.test(t));

/** { 표 이름: 줄 수 } — bots·conns·users 를 가리키는 서비스 봇 줄. words 는 모든 표의 모든 칸에서 찾아요 */
export function leftovers(db, { bots = [], conns = [], users = [], words = [] }) {
  const out = {};
  const add = (table, rows) => { if (rows.length) out[table] = [...new Set([...(out[table] || []), ...rows.map((r) => JSON.stringify(r))])]; };
  for (const table of svcTables(db)) {
    const cols = columns(db, table);
    const at = (names, ids) => names.filter((c) => cols.includes(c)).flatMap((c) => ids.map((id) => [c, id]));
    const refs = [...at(BOT, bots), ...at(CONN, conns), ...at(USER, users),
      ...(table === 'svc_bots' ? bots.map((id) => ['id', id]) : []), ...(table === 'svc_connections' ? conns.map((id) => ['id', id]) : [])];
    for (const [c, id] of refs) add(table, db.prepare(`SELECT * FROM ${table} WHERE ${c} = ?`).all(id));
  }
  if (words.length) for (const table of tables(db)) add(table, db.prepare(`SELECT * FROM ${table}`).all().filter((r) => words.some((w) => Object.values(r).some((v) => typeof v === 'string' && v.includes(w)))));
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.map((r) => JSON.parse(r))]));
}
export const counts = (found) => Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.length]));
