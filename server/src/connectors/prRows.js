// 고른 저장소의 PR·MR 줄(svc_gh_pr_state, GitHub 와 GitLab 이 함께 써요). 제목이 들어 있어 저장소의 번호로만 찾아요. 이름(repo)은 표의 자리일 뿐이에요.
// 어느 저장소인지는 { id: 번호, name: 이름 }으로 받아요. 번호를 아직 모르는 저장소(id 없음)는 번호 없이 적힌 줄만 이름으로 찾아요.
import { MERGE_UNSEEN, clip } from './extShared.js';

const pathOf = (name) => `/${name}/`;
/** 주소에 든 옛 이름을 새 이름으로 */
export const swapUrl = (url, old, name, path = pathOf) => (String(url || '').includes(path(old)) ? url.replace(path(old), () => path(name)) : url);

// repo_id_at: 번호를 아는 서버가 마지막으로 적은 때(늘 updated_at 과 같아요). 1.0.97 로 되돌린 동안 적힌 줄은 둘이 달라, 다시 켤 때 번호를 믿지 않아요(db.js)
export function createPrRows(db) {
  const T = 'svc_gh_pr_state';
  const AT = 'connection_id = @conn AND ((@id != 0 AND repo_id = @id) OR (@id = 0 AND repo_id = 0 AND repo = @name))';
  const q = {
    get: db.prepare(`SELECT rowid AS n, * FROM ${T} WHERE ${AT} AND number = @number`),
    open: db.prepare(`SELECT number FROM ${T} WHERE ${AT} AND state = 'open' ORDER BY number DESC LIMIT 50`),
    unseen: db.prepare(`SELECT number FROM ${T} WHERE ${AT} AND state = 'open' AND mergeable = ${MERGE_UNSEEN} ORDER BY number DESC LIMIT 50`),
    // 이 이름의 자리에 남아 있던 다른 저장소의 줄은 비워요
    clear: db.prepare(`DELETE FROM ${T} WHERE connection_id = ? AND repo = ? AND number = ? AND repo_id != ?`),
    add: db.prepare(`INSERT INTO ${T} (connection_id, repo, repo_id, number, installation_id, title, url, head_sha, head_ref, base_ref, private, state, mergeable, review, review_at, updated_at, repo_id_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16) ON CONFLICT DO NOTHING`),
    put: db.prepare(`UPDATE ${T} SET installation_id = ?1, title = ?2, url = ?3, head_sha = ?4, head_ref = ?5, base_ref = ?6, private = ?7, state = ?8, updated_at = ?9, repo_id_at = ?9 WHERE rowid = ?10`),
    ci: db.prepare(`UPDATE ${T} SET ci = ?1, ci_at = ?2, updated_at = ?3, repo_id_at = ?3 WHERE rowid = ?4`),
    review: db.prepare(`UPDATE ${T} SET review = ?1, review_at = ?2, updated_at = ?3, repo_id_at = ?3 WHERE rowid = ?4`),
    mergeable: db.prepare(`UPDATE ${T} SET mergeable = ?1, updated_at = ?2, repo_id_at = ?2 WHERE rowid = ?3`),
    strays: db.prepare(`SELECT rowid AS n, repo, url FROM ${T} WHERE connection_id = ? AND repo_id = ? AND repo != ?`),
    move: db.prepare(`UPDATE OR IGNORE ${T} SET repo = ?, url = ? WHERE rowid = ?`),
    drop: db.prepare(`DELETE FROM ${T} WHERE rowid = ?`),
    dropOthers: db.prepare(`DELETE FROM ${T} WHERE connection_id = ? AND repo = ? AND repo_id != ?`),
    dropRepo: db.prepare(`DELETE FROM ${T} WHERE ${AT}`),
    dropConn: db.prepare(`DELETE FROM ${T} WHERE connection_id = ?`),
    purge: db.prepare(`DELETE FROM ${T} WHERE state != 'open' AND updated_at < ?`),
  };
  const at = (conn, repo) => ({ conn, id: Number(repo.id) || 0, name: repo.name });
  const get = (conn, repo, number) => q.get.get({ ...at(conn, repo), number }) || null;
  const set = (what) => (conn, repo, number, ...values) => { const row = get(conn, repo, number); if (row) q[what].run(...values, row.n); };
  /** 처음 보는 PR 을 적어요. 이미 있으면 그대로 둬요(웹훅이 적은 더 새것) */
  function add(conn, repo, number, v) {
    if (get(conn, repo, number)) return;
    const id = Number(repo.id) || 0;
    q.clear.run(conn, repo.name, number, id);
    q.add.run(conn, repo.name, id, number, v.inst ?? null, clip(v.title, 200), clip(v.url, 300), clip(v.sha, 64), clip(v.head, 200), clip(v.base, 200), v.priv ? 1 : 0, v.state || 'open', v.mergeable ?? null, v.review || '', v.reviewAt ?? null, v.at);
  }
  /** 웹훅이 알려 준 지금 모습. 기다리는 까닭(CI·리뷰·충돌)은 건드리지 않아요 */
  function put(conn, repo, number, v) {
    const row = get(conn, repo, number);
    if (row) q.put.run(v.inst ?? null, clip(v.title, 200), clip(v.url, 300), clip(v.sha, 64), clip(v.head, 200), clip(v.base, 200), v.priv ? 1 : 0, v.state, v.at, row.n);
    else add(conn, repo, number, v);
  }
  /**
   * 번호마다 줄을 그 이름 아래에 둬요(moves: 번호 → 이름). 그 이름에 남아 있던 다른 번호의 줄과 번호를 모르는 옛 줄은 지워요(남의 제목일 수 있어요).
   * → 지운 것이 있는 번호들(부른 쪽이 다시 읽어 채워요)
   */
  function place(conn, moves) {
    const rows = [...moves].flatMap(([id, name]) => q.strays.all(conn, Number(id), name).map((r) => ({ ...r, name })));
    for (const r of rows) q.move.run(`\n${r.n}`, r.url, r.n); // 둘이 이름을 맞바꿔도 섞이지 않게 먼저 비켜 둬요
    const cut = [...moves].filter(([id, name]) => q.dropOthers.run(conn, name, Number(id)).changes).map(([id]) => id);
    // 새 이름으로 이미 적힌 같은 PR 은 그 뒤에 온 소식이라 그대로 둬요
    for (const r of rows) if (!q.move.run(r.name, swapUrl(r.url, r.repo, r.name), r.n).changes) q.drop.run(r.n);
    return cut;
  }
  return {
    get, add, put, place, ci: set('ci'), review: set('review'), mergeable: set('mergeable'),
    open: (conn, repo) => q.open.all(at(conn, repo)).map((r) => r.number),
    unseen: (conn, repo) => q.unseen.all(at(conn, repo)).map((r) => r.number),
    /** 그 저장소의 줄을 모두 지워요 → 지운 수 */
    dropRepo: (conn, repo) => q.dropRepo.run(at(conn, repo)).changes,
    dropConn: (conn) => q.dropConn.run(conn),
    purge: (before) => q.purge.run(before),
  };
}
