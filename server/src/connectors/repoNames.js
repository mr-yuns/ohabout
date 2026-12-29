// 고른 저장소·프로젝트를 알아보는 규칙(GitHub·GitLab·Jira 가 함께 써요): 번호로 알아보고, 이름은 보여 주기만 해요.
//   이름(Jira 는 프로젝트 키)은 바뀌고, 쓰던 이름을 다른 저장소가 이어 쓰기도 해요. 이름으로 견주면 남의 저장소의 소식·제목·답이 섞여요.
//   1. 봇이 고른 것(svc_bot_connectors.scopes)마다 번호를 적어 둬요(scope_ids { 이름: 번호 }). 번호를 아직 모르는 것(예전에 고른 것)만 이름으로 알아봐요
//   2. 번호와 이름은 바깥 서비스가 답한 것으로만 적어요. 소식에 적힌 이름은 늦게 온 옛것일 수 있어, 적어 둔 것과 어긋나면 그 번호의 지금 이름을 물어요
//   3. 새 이름을 다른 번호가 쓰고 있다고 적혀 있으면 그 번호의 지금 이름도 물어 한꺼번에 바꿔요. 모르면 합치지 않고 둬요(번호로 알아보니 소식은 계속 받아요)
//   4. 전에 고른 번호는 사람이 그 이름을 다시 골라 저장한 때만 달라져요
//
//   pickedName   봇이 고른 것인지(고른 이름을 돌려줘요)
//   createNames  공급자마다 하나: settle(이름 맞추기) · choose(저장할 때 번호 정하기) · seen(고른 봇이 있는지) · lookup(바깥에 묻기, 실패하면 쉬기)
import { json } from './extShared.js';
import { swapUrl } from './prRows.js';

export const NAME_ASK_MS = 5 * 60e3; // 물어도 달라진 것이 없던 것을 다시 묻기까지
export const NAME_REST_MS = 60e3; // 바깥이 답하지 않으면(한도·끊김) 쉬는 시간. 더 쉬라고 하면 그만큼
const ROUNDS = 5; // 이름이 꼬리를 물고 넘어간 것을 따라가는 횟수
const ASKS = 50; // 한 번에 묻는 번호 수
const REMEMBER = 5000; // 메모리에 기억하는 답의 수

const no = (id) => (id ? String(id) : '');
const idsOf = (k) => { const v = json(k?.scope_ids, null); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
const scopesOf = (k) => { const v = json(k?.scopes, null); return Array.isArray(v) ? v : []; };

/** 이 봇이 고른 저장소면 봇이 적어 둔 이름, 아니면 ''. 번호를 아는 것은 번호가 같을 때만이에요 */
export function pickedName(k, id, name) {
  const ids = idsOf(k);
  const scopes = scopesOf(k);
  return (id && scopes.find((n) => no(ids[n]) === no(id))) || (scopes.includes(name) && !ids[name] ? name : '');
}
/** 봇이 그 이름으로 적어 둔 저장소의 번호(모르면 '') */
export const pickedId = (k, name) => no(idsOf(k)[name]);

/**
 * provider · ctx(): attach 로 받은 서버 쪽 · isName(이름): 그 서비스의 이름 모양인지
 * ask(conn, 번호, via) → 그 번호의 지금 이름. 실패는 { status, retryAfter? } 를 단 오류
 * extra(connId, held): 봇이 고른 것 말고 이름을 적어 둔 곳에서 그 이름들(held.has)을 쓰는 [{ id, name }]
 * place(connId, moves: 번호 → 새 이름, blanks: 번호를 새로 안 이름 → 번호) → 다시 읽어 채울 번호들. 이름을 바꾸는 저장 안에서 불러요(PR·MR 줄)
 * moved(conn, { now, teach, moves, names: 옛 이름 → 새 이름, again }): 맞춘 뒤. 그 서비스만의 표를 바꾸고 다시 읽어요
 * shape(conn): 스레드 열쇠와 주소에서 이름이 든 자리(renameRepos)
 */
export function createNames({ provider, ctx, isName, ask, extra = () => [], place = () => [], moved = () => {}, shape = () => ({}) }) {
  const answers = new Map(); // `${연결}/${물은 것}` → { at, value } 달라진 것이 없던 답(NAME_ASK_MS 동안 다시 묻지 않아요)
  const resting = new Map(); // 연결 → 이때까지 묻지 않아요
  const asking = new Map(); // 묻는 중인 것(함께 온 소식이 한 번만 묻게)
  const current = new Map(); // `${연결}/${번호}` → 바깥이 마지막으로 답한 이름
  let q = null;
  const clock = () => ctx().clock();
  function attach() {
    const { db } = ctx();
    q = {
      picks: db.prepare('SELECT * FROM svc_bot_connectors WHERE provider = ? AND connection_id = ?'),
      setIds: db.prepare('UPDATE svc_bot_connectors SET scope_ids = ?, scope_ids_conn = connection_id WHERE provider = ? AND bot_id = ?'),
    };
  }
  const picks = (connId) => q.picks.all(provider, connId);
  /** 이 연결의 봇들이 적어 둔 것 [{ id: 번호 또는 '', name }] */
  const noted = (connId) => picks(connId).flatMap((k) => { const ids = idsOf(k); return scopesOf(k).map((name) => ({ id: no(ids[name]), name })); });
  /** 그 저장소를 고른 봇이 있으면 적어 둔 이름, 없으면 '' */
  const seen = (connId, id, name) => { for (const k of picks(connId)) { const n = pickedName(k, id, name); if (n) return n; } return ''; };
  /** 그 저장소를 고른 봇들 */
  const botsOf = (connId, id, name) => picks(connId).filter((k) => pickedName(k, id, name)).map((k) => k.bot_id);
  /** 이 연결에서 그 이름으로 적어 둔 번호(모르면 '') */
  const idOf = (connId, name) => noted(connId).find((r) => r.name === name && r.id)?.id || '';
  /** 번호를 모르는 이름들 */
  const blanks = (connId) => [...new Set(noted(connId).filter((r) => !r.id).map((r) => r.name))];

  // ---------- 바깥에 묻기

  const trim = (map, stale) => { if (map.size > REMEMBER) for (const [k, v] of map) if (stale(v) || map.size > REMEMBER * 2) map.delete(k); };
  /** call 의 답, 없거나 닿지 않으면 '', 이번에는 모르면 null. 같은 것은 한 번만 묻고, 실패하면 소식마다 묻지 않게 쉬어요. fresh: 기억한 답을 쓰지 않아요 */
  async function lookup(conn, what, call, { fresh = false } = {}) {
    const at = `${conn.id}/${what}`;
    if ((conn.state && conn.state !== 'ok') || clock() < (resting.get(conn.id) ?? 0)) return null;
    const known = answers.get(at);
    if (known && !fresh && clock() - known.at < NAME_ASK_MS) return known.value;
    if (!asking.has(at)) {
      asking.set(at, Promise.resolve().then(call).catch((e) => {
        if ([403, 404, 422].includes(e?.status) && e.retryAfter === undefined) { keep(conn, what, ''); return ''; }
        resting.set(conn.id, clock() + Math.max(NAME_REST_MS, (Number(e?.retryAfter) || 0) * 1000));
        return null;
      }).finally(() => asking.delete(at)));
    }
    return asking.get(at);
  }
  /** 물어봤지만 달라진 것이 없는 답: 잠시 다시 묻지 않아요 */
  function keep(conn, what, value) {
    answers.set(`${conn.id}/${what}`, { at: clock(), value });
    trim(answers, (v) => clock() - v.at >= NAME_ASK_MS);
  }
  /** 번호의 지금 이름. said: 어긋난 이름(같은 까닭으로는 다시 묻지 않고, 새 이름이 적힌 소식이면 바로 물어요) */
  const nameOf = (conn, { id, said = '', via, fresh }) => lookup(conn, `${id}|${said}`, async () => { const name = await ask(conn, id, via); return isName(name) ? name : ''; }, { fresh });

  // ---------- 이름 맞추기

  /** 지금 이름을 물어야 할 번호들: 소식과 이름이 어긋난 번호, 그 이름을 이제 다른 번호가 쓰는 번호, 이름만 적힌 것을 확인할 번호 → [{ id, said }] */
  function odd(connId, now, news) {
    const held = new Map([...now].filter(([, name]) => name).map(([id, name]) => [name, id])); // 이름 → 지금 그 이름을 쓰는 번호
    const out = new Map(news.filter((n) => n.sure).map((n) => [n.id, n.name]));
    const add = (id, said) => { if (!out.has(id)) out.set(id, said); };
    for (const r of [...noted(connId), ...(held.size ? extra(connId, held) : [])]) {
      if (r.id && held.has(r.name) && held.get(r.name) !== r.id) add(r.id, r.name);
      for (const n of news) {
        if (now.has(n.id)) continue;
        if (r.id && r.id === n.id ? r.name !== n.name : !r.id && (r.name === n.name || r.name === n.was)) add(n.id, n.name);
        else if (r.id && r.id !== n.id && r.name === n.name) add(r.id, n.name);
      }
    }
    return [...out].filter(([id]) => !now.has(id)).slice(0, ASKS).map(([id, said]) => ({ id, said }));
  }
  /**
   * 이 연결에 적어 둔 이름을 지금 이름으로 맞추고, 모르던 번호를 채워요.
   *   facts: 바깥이 방금 답한 [{ id, name, asked? }] (asked: 그 이름으로 물었어요. 옛 이름으로 물어도 답하는 서비스가 있어요)
   *   news: 소식에 적힌 [{ id, name, was?, via?, sure? }] (was: 소식이 알려 준 옛 이름 · via: 물을 때 쓸 것 · sure: 어긋나지 않아도 물어요)
   * → 이름이 바뀐 것이 있는지
   */
  async function settle(conn, { facts = [], news = [] } = {}) {
    const now = new Map(facts.filter((f) => f.id && isName(f.name)).map((f) => [no(f.id), f.name]));
    const said = news.filter((n) => n.id && isName(n.name)).map((n) => ({ ...n, id: no(n.id) }));
    const via = new Map(said.map((n) => [n.id, n.via]));
    const asked = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      const next = odd(conn.id, now, said);
      if (!next.length) break;
      for (const o of next) { now.set(o.id, await nameOf(conn, { ...o, via: via.get(o.id) ?? said[0]?.via, fresh: said.some((n) => n.sure && n.id === o.id) })); asked.push(o); }
    }
    if (!now.size || !ctx().connect.connection(conn.id)) return false;
    for (const [id, name] of now) if (name) current.set(`${conn.id}/${id}`, name);
    trim(current, () => false);
    const teach = new Map(); // 이름만 적힌 것 → 번호
    for (const [id, name] of now) if (name) teach.set(name, id);
    for (const n of said) if (n.was && now.get(n.id)) teach.set(n.was, n.id);
    for (const f of facts) if (f.asked && now.has(no(f.id))) teach.set(f.asked, no(f.id));
    const renamed = apply(conn, now, teach);
    for (const o of asked) if (now.get(o.id) && !renamed.has(o.id)) keep(conn, `${o.id}|${o.said}`, now.get(o.id));
    return renamed.size > 0;
  }
  /** 번호를 모르던 이름에 번호를 적어요(teach: 이름 → 번호). 아는 번호는 바꾸지 않아요 → 이번에 적은 것: Map(이름 → 번호) */
  function learn(connId, teach) {
    const learned = new Map();
    for (const k of picks(connId)) {
      const ids = idsOf(k);
      const fill = scopesOf(k).filter((name) => !ids[name] && teach.has(name));
      if (!fill.length) continue;
      for (const name of fill) learned.set(name, teach.get(name));
      q.setIds.run(JSON.stringify({ ...ids, ...Object.fromEntries(fill.map((name) => [name, teach.get(name)])) }), provider, k.bot_id);
    }
    return learned;
  }
  /** → 이름이 바뀐 번호들: Map(번호 → 새 이름) */
  function apply(conn, now, teach) {
    const learned = learn(conn.id, teach);
    const rows = noted(conn.id);
    const moves = new Map(rows.filter((r) => now.get(r.id) && now.get(r.id) !== r.name).map((r) => [r.id, now.get(r.id)]));
    // 새 이름을 쓰던 번호가 어디로 갔는지 모르면 둘이 하나로 합쳐지니 그대로 둬요
    const stuck = ([id, to]) => rows.some((r) => r.name === to && r.id !== id && !moves.has(r.id)) || [...moves].some(([other, name]) => other !== id && name === to);
    for (let out = [...moves].filter(stuck); out.length; out = [...moves].filter(stuck)) for (const [id] of out) moves.delete(id);
    const names = new Map(rows.filter((r) => moves.has(r.id)).map((r) => [r.name, moves.get(r.id)]));
    let again = [];
    const inside = () => { again = place(conn.id, moves, learned); };
    if (moves.size) tellRenamed(ctx().sendTo, renameRepos(ctx().db, { provider, connId: conn.id, moves, at: clock(), ...shape(conn), inside }));
    else if (learned.size) inside();
    moved(conn, { now, teach, moves, names, again });
    return moves;
  }

  /**
   * 봇의 고른 것을 저장한 뒤, 이름마다 번호를 정해요. found: 고른 이름을 지금 쓰는 번호 [{ asked, id, name? }] (모르면 빼요. name 은 바깥이 방금 답한 지금 이름)
   * 전에 고른 이름을 지금은 다른 번호가 쓰면: 전에 고른 것의 지금 이름도 함께 골랐거나 전에 고른 것이 없어졌으면 새로 고른 것이고,
   * 아니면 화면이 옛 이름을 그대로 보낸 것이라 전에 고른 것을 지켜요(이름은 settle 이 새것으로 바꿔요).
   * → 새로 정한 번호들
   */
  async function choose(conn, botId, found = []) {
    const mine = () => picks(conn.id).find((k) => k.bot_id === botId);
    const live = new Map(found.filter((f) => f.id).map((f) => [f.asked, no(f.id)]));
    const now = new Map(); // 전에 고른 번호 → 지금 이름('' 없어짐, null 모름)
    const before = mine();
    for (const name of before ? scopesOf(before) : []) {
      const was = pickedId(before, name);
      if (was && live.has(name) && live.get(name) !== was) now.set(was, await nameOf(conn, { id: was, said: name }));
    }
    const k = mine();
    if (!k) return [];
    const scopes = scopesOf(k);
    const ids = {};
    for (const name of scopes) {
      const was = pickedId(k, name);
      const here = live.get(name) || '';
      const to = now.get(was);
      const id = was && here && was !== here && to !== '' && !scopes.includes(to) ? was : here || was;
      if (id) ids[name] = id;
    }
    // 이름이 바뀐 것을 새 이름으로 다시 골랐으면(번호가 같아요) 자동 실행과 지난 답할 곳도 새 이름을 따라가요
    const again = new Map(Object.keys(ids).map((name) => [ids[name], name]));
    const old = Object.entries(idsOf(k)).filter(([name, id]) => !scopes.includes(name) && again.has(no(id)));
    q.setIds.run(JSON.stringify({ ...Object.fromEntries(old), ...ids }), provider, botId);
    if (old.length) {
      const moves = new Map(old.map(([, id]) => [no(id), again.get(no(id))]));
      renameRepos(ctx().db, { provider, connId: conn.id, moves, botId, at: clock(), ...shape(conn) });
    }
    await settle(conn, { facts: [...found, ...[...now].map(([id, name]) => ({ id, name }))] });
    return [...new Set(Object.keys(ids).filter((name) => ids[name] !== pickedId(k, name)).map((name) => ids[name]))];
  }

  /** 바깥이 마지막으로 답한 그 번호의 이름(아직 물은 적이 없으면 '') */
  const nameNow = (connId, id) => (id && current.get(`${connId}/${id}`)) || '';
  return { attach, seen, botsOf, idOf, blanks, lookup, keep, learn, settle, choose, nameNow };
}

/**
 * 이름이 바뀐 번호들(moves: 번호 → 새 이름)을 이름으로 적어 둔 곳에서 함께 바꿔요: 봇이 고른 값, 자동 실행이 고른 곳, 답할 곳(실행·요청·확인 요청), 고리 한도.
 *   head: 스레드 열쇠에서 이름 앞까지 · ends: 이름 바로 뒤에 와도 되는 글 · path(이름): 주소에서 그 이름이 든 자리(Jira 는 프로젝트 키 뒤에 이슈 번호가 붙어 달라요)
 *   botId: 이 봇의 것만 · inside(): 같은 저장에서 함께 바꿀 것(PR·MR 줄)
 * → 고른 값이 바뀐 봇들: Map(봇 → 주인). 주인의 화면에는 tellRenamed 로 알려요
 */
export function renameRepos(db, { provider, connId, moves, botId = null, at, head = `${provider}:`, ends = /^(?![\w./-])/, path, inside = () => {} }) {
  /** 글 앞의 옛 이름을 새 이름으로(owner/api 가 owner/api-2 를 건드리지 않게 이름이 끝나는 곳까지 봐요) */
  const swap = (text, old, name, before = '') => {
    const s = String(text ?? '');
    return s.startsWith(before + old) && ends.test(s.slice(before.length + old.length)) ? before + name + s.slice(before.length + old.length) : s;
  };
  const bots = new Map();
  db.exec('SAVEPOINT rename_repos');
  try {
    for (const k of db.prepare('SELECT * FROM svc_bot_connectors WHERE provider = ? AND connection_id = ?').all(provider, connId)) {
      const ids = idsOf(k);
      const scopes = scopesOf(k);
      const names = new Map(Object.keys(ids).filter((name) => moves.has(no(ids[name])) && moves.get(no(ids[name])) !== name).map((name) => [name, moves.get(no(ids[name]))]));
      if (!names.size || (botId && k.bot_id !== botId)) continue;
      const to = (name) => names.get(name) ?? name;
      db.prepare('UPDATE svc_bot_connectors SET scopes = ?, scope_ids = ?, scope_ids_conn = connection_id, updated_at = ? WHERE bot_id = ? AND provider = ?')
        .run(JSON.stringify([...new Set(scopes.map(to))]), JSON.stringify(Object.fromEntries(Object.entries(ids).map(([name, id]) => [to(name), id]))), at, k.bot_id, provider);
      bots.set(k.bot_id, k.owner_id);
      for (const t of db.prepare('SELECT id, events FROM svc_bot_triggers WHERE bot_id = ? AND kind = ?').all(k.bot_id, provider)) {
        const rule = json(t.events, {});
        const field = ['repos', 'projects'].find((f) => Array.isArray(rule[f]) && rule[f].some((name) => to(name) !== name));
        if (field) db.prepare('UPDATE svc_bot_triggers SET events = ? WHERE id = ?').run(JSON.stringify({ ...rule, [field]: [...new Set(rule[field].map(to))] }), t.id);
      }
      for (const [table, from] of [['svc_bot_runs', 'source'], ['svc_bot_inbox', 'source'], ['svc_ext_asks', 'provider']]) {
        for (const r of db.prepare(`SELECT id, ext_ref FROM ${table} WHERE bot_id = ? AND ${from} = ? AND ext_ref != ''`).all(k.bot_id, provider)) {
          const ref = json(r.ext_ref, null);
          if (!ref?.target || (ref.connectionId ?? connId) !== connId) continue;
          // 번호가 적힌 답할 곳은 그 번호의 것만 바꿔요. 번호를 적기 전의 것만 이름으로 봐요
          const id = no(ref.target.repoId ?? ref.target.projectId);
          const old = ref.target.repo ?? ref.target.project;
          const name = id ? moves.get(id) : names.get(old);
          if (typeof old !== 'string' || !name || name === old) continue;
          const next = {
            ...ref, thread: swap(ref.thread, old, name, head), label: swap(ref.label, old, name), ...(ref.url ? { url: swapUrl(ref.url, old, name, path) } : {}),
            ...(ref.l10n?.params?.repo ? { l10n: { ...ref.l10n, params: { ...ref.l10n.params, repo: swap(ref.l10n.params.repo, old, name) } } } : {}),
            target: { ...ref.target, ...Object.fromEntries(['repo', 'project', 'key'].filter((f) => typeof ref.target[f] === 'string').map((f) => [f, swap(ref.target[f], old, name)])) },
          };
          db.prepare(`UPDATE ${table} SET ext_ref = ? WHERE id = ?`).run(JSON.stringify(next), r.id);
          if (table === 'svc_bot_runs' && next.target.repo) db.prepare('UPDATE svc_gh_calls SET repo = ? WHERE run_id = ?').run(next.target.repo, r.id);
        }
      }
      for (const h of db.prepare('SELECT rowid AS n, thread FROM svc_ext_hits WHERE bot_id = ?').all(k.bot_id)) {
        const thread = [...names].reduce((t, [old, name]) => (t === h.thread ? swap(t, old, name, head) : t), h.thread);
        if (thread !== h.thread) db.prepare('UPDATE svc_ext_hits SET thread = ? WHERE rowid = ?').run(thread, h.n);
      }
    }
    inside();
    db.exec('RELEASE rename_repos');
  } catch (e) {
    db.exec('ROLLBACK TO rename_repos');
    db.exec('RELEASE rename_repos');
    throw e;
  }
  return bots;
}
/** 고른 이름이 바뀐 봇들(renameRepos 의 답)의 주인 화면이 연결과 봇(자동 실행)을 다시 읽게 알려요 */
export function tellRenamed(sendTo, bots) {
  for (const userId of new Set(bots.values())) sendTo(userId, { type: 'svc.connections' });
  for (const [botId, userId] of bots) sendTo(userId, { type: 'svc.changed', botId });
}
