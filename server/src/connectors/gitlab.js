// 서비스 봇 GitLab 연결(서비스 봇 설계안 4.2 GitLab·4.3 GitLab·4.4·6.2.1·6.4·7.9, 9절 PR 10, 결정 16·23·25·31·37).
// gitlab.com 과 직접 운영 GitLab 모두. 사람마다 연결 하나(scope user): 인스턴스 주소 + 토큰(프로젝트·그룹 액세스 토큰 또는 개인 토큰, scope api)을
// 서버 보관 열쇠로 잠가 둬요. 봇마다 프로젝트를 고르면 서버가 그 토큰으로 프로젝트 웹훅을 API 로 만들어요(비밀 토큰 X-Gitlab-Token).
// 토큰에 Maintainer 권한이 없어 만들 수 없으면 "손으로 만들기" 안내(주소·비밀 토큰·켤 이벤트)를 돌려줘요. 공통 바탕(svcConnect.js)에 꽂는 공급자 모듈이에요.
//
// 답 정체(결정 25): 프로젝트·그룹 액세스 토큰이면 GitLab 이 만든 봇 사용자로 써요. 개인 토큰이면(무료 등급 등) 주인 이름이라 머리말
//   "🤖 ‘봇 이름’ · ohabout 서비스 봇"을 붙여요. 토큰은 Mac·에이전트에 건네지 않아요.
// 받기  POST /hooks/gitlab/:연결(로그인 없음): X-Gitlab-Token(또는 서명 토큰 whsec_) 확인 → X-Gitlab-Event-UUID·본문 지문 24시간 중복 → 202 → 메모리에서
//       고리 막기 1(우리 봇 사용자 글·머리말 붙은 내 글) → MR 상태(svc_gh_pr_state 같이 씀)·병합 충돌 → 부르기(`/ohabout 핸들`·`@핸들`·라벨) → 이벤트 규칙
//       → svcConnect.receive. 부르기가 들어가면 부른 글에 👀(award emoji), Mac 이 1분 안에 받지 않으면 "기다려요" 답(고쳐 씀). 목록 밖 사람이면 공개 안내 답.
// 답    svcConnect.replyRun → reply: 같은 MR·이슈 토론(discussion)의 답글, 아니면 새 댓글. "기다려요" 글이 있으면 그 글을 고쳐 씀.
// 내 계정 잇기  개인 토큰으로 연결하면 그 토큰의 주인(GET /user)으로 이어요. 프로젝트 토큰이면 [GitLab 계정 잇기]에 개인 토큰(read_user)을 한 번 넣어
//       확인하고 버려요(서버에 남기지 않음). 외부 계정 번호는 `<호스트>/<사용자 번호>`.
//
// API(사람 계정)
//   GET    /api/svc-connect/gitlab                         { usable, connections(내 것: 호스트·토큰 종류·사용자·만료·웹훅), linked(내 GitLab 계정), hookEvents }
//   POST   /api/svc-connect/gitlab { id?, baseUrl, token, check? } 연결 더하기·토큰 바꾸기(GET /user·/personal_access_tokens/self 로 확인. id 와 check: true 면 확인만 하고 { checked: true })
//   POST   /api/svc-connect/gitlab/link { baseUrl, token } 개인 토큰으로 내 GitLab 계정 잇기(토큰은 버림)
//   GET    /api/svc-connect/gitlab/:연결/projects?q=        고를 수 있는 프로젝트(그 토큰으로 닿는 것)
//   POST   /api/svc-connect/gitlab/:연결/hooks { project }  웹훅 다시 만들기(손으로 만든 뒤 확인·실패 뒤 다시)
//   POST   /api/svc-connect/gitlab/:연결/secret             웹훅 비밀 토큰 바꾸기(API 로 만든 웹훅은 고쳐 넣고, 옛 값은 10분 더 받음)
//   GET    /api/svc-connect/gitlab/:연결/deliveries         최근 전달 20개(이벤트·결과 코드만)
//   GET    /api/svc-bots/:id/gitlab                        { connections, hooks(고른 프로젝트의 웹훅 상태), manual(손으로 만들 때 주소·비밀 토큰), waiting(기다리는 MR) }
import { keyedError } from '../keyedError.mjs';
import crypto from 'node:crypto';
import { verify } from '../hookPresets/verify.mjs';
import { calledText } from '../hookPresets/github.mjs';
import { GL_HOOK_EVENTS, GL_HOOK_EVENT_LABELS, cleanGlRule, glCalls, glClassify, glConflictEvent, glEventText, glIsConflict, isGlProject } from '../hookPresets/gitlab.mjs';
import { ghRuleSkip } from '../hookPresets/github.mjs';
import { HOOK_RESEND_MAX, HOOK_SECRET_SHOW_MS, MERGE_UNSEEN, PR_FILL_PAGES, apiFetch, checkFailKey, clip, createDeliveries, createReadLine, createWaitNotes, eraseHooks, iso, json, reachable, readBody, refuse, refusedBy, revealHookSecret, send, sentBefore, shownOf } from './extShared.js';
import { createPrRows } from './prRows.js';
import { createNames, pickedId, pickedName } from './repoNames.js';
import { createSafeFetch } from './safeFetch.js';
import { trimSlash } from '../trimSlash.mjs';
import { noteText, noteValue } from './connText.mjs';
import { refuseTooLarge } from '../svcTriggers.js';
import { PR_STATE_UNSEEN } from '../db.js';

export const GL_BODY_MAX = 5 * 1024 * 1024;
export const GL_SEEN_MS = 7 * 24 * 3600e3; // 전달 기록을 두는 기간(7일) 내내 같은 전달·본문을 걸러요(고정 토큰은 시각이 없어서)
export const GL_REACH_MS = 5 * 60e3; // 주인이 프로젝트에 닿는지 다시 물은 답을 기억하는 시간(GitHub 와 같음)
const HOOK_PAGES_MAX = 10; // 프로젝트의 웹훅에서 우리 것을 찾을 때 읽는 쪽 수(100개씩)
export const GL_PREV_SECRET_MS = 10 * 60e3;
const INFLIGHT_MAX = 16;
const DELIVERIES_SHOWN = 20;
/** 개인 토큰으로 쓴 글의 머리말(우리 글 알아보기에도 씀) */
export const glHeader = (botName) => `🤖 ‘${clip(botName, 60)}’ · Oh! About 서비스 봇`; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
const HEADER_RE = /^🤖 ‘[^’\n]{0,60}’ · (?:Oh! About|OhAbout|ohabout) 서비스 봇/; // 예전 글은 소문자 ohabout // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)

/**
 * 웹 주소(gitlab.com 또는 직접 운영) → { web, api, host }. 주소는 원점(https://호스트[:포트])만 받아요(보안 검토 3·13번): 앞 경로를 받으면
 * 같은 호스트에서 내가 올린 파일(…/-/raw/…)이 /api/v4/user 자리에 답하게 만들어 남의 계정을 가로챌 수 있어서예요(/api/v4/version 모양 확인도 같은 길로 속일 수 있어 쓰지 않음).
 * http·이 컴퓨터 주소는 allowLocal(시험·개발)일 때만 받아요.
 */
export function glBase(raw, { allowLocal = false } = {}) {
  const text = String(raw || '').trim() || 'https://gitlab.com';
  let u;
  try { u = new URL(text); } catch { throw keyedError('errors.gl_url_invalid'); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(allowLocal && u.protocol === 'http:' && local)) throw keyedError('errors.gl_url_https');
  if (u.username || u.password || u.search || u.hash) throw keyedError('errors.gl_url_parts');
  if (trimSlash(u.pathname)) throw keyedError('errors.gl_url_path');
  const web = u.origin;
  return { web, api: `${web}/api/v4`, host: u.host.toLowerCase() };
}
const tokenOk = (v) => typeof v === 'string' && /^[A-Za-z0-9_\-.:]{16,200}$/.test(v.trim());
/** 날짜(YYYY-MM-DD) → 그날 끝(UTC ms) */
const dayEnd = (d) => { const t = Date.parse(`${String(d || '').slice(0, 10)}T23:59:59Z`); return Number.isFinite(t) ? t : null; };

// allowLocal: 시험·개발용 가짜 GitLab(http·이 컴퓨터 주소)을 받아요(운영은 끔, ROOM_SVC_ALLOW_LOCAL=1). 끄면 https·바깥 주소만, 확인한 IP 로만 연결해요(safeFetch.js).
export function createGitlabProvider({ fetchImpl = globalThis.fetch, outGapMs = 300, recheckMs = [30e3, 120e3], waitAfterMs, contextNotes = 10, reachMs = GL_REACH_MS, allowLocal = false } = {}) {
  const netFetch = createSafeFetch({ allowLocal, fetchImpl });
  let x = null;
  let q = null;
  let deliveries = null;
  let prs = null; // MR 줄(prRows.js)
  const pending = new Set();
  const timers = new Set();
  let inflight = 0;
  const reach = new Map(); // `${연결}:${프로젝트 번호(모르면 이름)}` → { ok, at } 주인이 지금도 그 프로젝트에 닿는지(ownerReaches)
  const track = (p) => { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); return p; };
  const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); track(Promise.resolve().then(fn).catch(() => {})); }, ms); t.unref?.(); timers.add(t); };
  const line = createReadLine({ gapMs: Math.min(outGapMs, 200), later, track });

  // 프로젝트는 { id: 번호, name: 경로 }로 다녀요. 번호로 알아보고 경로는 보여 줄 때만 써요(repoNames.js)
  const names = createNames({
    provider: 'gitlab', ctx: () => x, isName: isGlProject,
    ask: async (conn, id) => (await asConn(conn, 'GET', `/projects/${id}`))?.path_with_namespace,
    place: (connId, moves, learned) => [...prs.place(connId, moves), ...[...learned].filter(([name]) => prs.dropRepo(connId, { name })).map(([, id]) => id)],
    moved: (conn, { moves, names: renamed, again }) => {
      moveHooks(conn, moves, renamed);
      for (const id of again) fill(conn.id, { id, name: names.seen(conn.id, id, '') });
    },
  });

  // ---------- 바탕

  const connOf = (id) => { const c = id ? x.connect.connection(id) : null; return c && c.provider === 'gitlab' ? c : null; };
  const secretOf = (conn) => (conn ? x.connect.openConnectionSecret(conn.id) : null);
  const wait = createWaitNotes({
    provider: 'gitlab', waitAfterMs, connOf,
    post: async (conn, t, body) => { const r = await asConn(conn, 'POST', notesPath(t), { body: headed(conn, t.botName, body) }); return r?.id ? `n${r.id}` : ''; },
    edit: (conn, t, postId, body) => asConn(conn, 'PUT', `${notesPath(t)}/${String(postId).replace(/^n/, '')}`, { body: headed(conn, t.botName, body) }),
  });

  function attach(ctx) {
    x = ctx;
    const { db } = ctx;
    deliveries = createDeliveries(db, 'gitlab');
    wait.attach(ctx);
    names.attach();
    prs = createPrRows(db);
    q = {
      connsOf: db.prepare("SELECT * FROM svc_connections WHERE owner_id = ? AND scope = 'user' AND provider = 'gitlab' ORDER BY id"),
      hooksOf: db.prepare("SELECT * FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ? ORDER BY scope"),
      hook: db.prepare("SELECT * FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ? AND scope = ?"),
      putHook: db.prepare(`INSERT INTO svc_ext_hooks (provider, connection_id, scope, ext_id, hook_id, state, error, created_at, updated_at) VALUES ('gitlab', ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider, connection_id, scope) DO UPDATE SET ext_id = excluded.ext_id, hook_id = excluded.hook_id, state = excluded.state, error = excluded.error, updated_at = excluded.updated_at`),
      hookEvent: db.prepare("UPDATE svc_ext_hooks SET last_event_at = ?, state = CASE WHEN state = 'manual' THEN 'ok' ELSE state END WHERE provider = 'gitlab' AND connection_id = ? AND scope = ?"),
      hookById: db.prepare("SELECT * FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ? AND ext_id = ?"),
      renameHook: db.prepare("UPDATE svc_ext_hooks SET scope = ?, updated_at = ? WHERE provider = 'gitlab' AND connection_id = ? AND scope = ?"),
      dropHook: db.prepare("DELETE FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ? AND scope = ?"),
      dropHooks: db.prepare("DELETE FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ?"),
      botsByHandle: db.prepare(`SELECT b.* FROM svc_bots b JOIN svc_bot_connectors c ON c.bot_id = b.id AND c.provider = 'gitlab'
        WHERE lower(b.handle) = ? AND b.deleted_at IS NULL AND c.connection_id = ?`),
      glIds: db.prepare("SELECT ext_id, label FROM ext_identities WHERE provider = 'gitlab' AND user_id = ? ORDER BY verified_at DESC"),
      runsOfBot: db.prepare("SELECT ext_ref FROM svc_bot_runs WHERE bot_id = ? AND source = 'gitlab' AND created_at > ? ORDER BY id DESC LIMIT 200"),
      dropUnseenPrs: db.prepare(PR_STATE_UNSEEN),
    };
    // 예전에 고른 프로젝트의 번호는 웹훅 줄에 적혀 있어요
    for (const h of db.prepare("SELECT connection_id, scope, ext_id FROM svc_ext_hooks WHERE provider = 'gitlab' AND ext_id != ''").all()) names.learn(h.connection_id, new Map([[h.scope, h.ext_id]]));
  }

  /** GitLab API(연결 토큰). 401 이면 연결을 "다시 로그인 필요"로 */
  const asConn = (conn, method, path, body, s = secretOf(conn)) => asSeen(conn, () => rest(s, method, path, body));
  async function asSeen(conn, call) {
    try { return await call(); } catch (e) {
      if (e?.status === 401) x.connect.setConnectionState(conn.id, 'needs_action', noteValue('server.note.gitlab_token_rejected'));
      throw e;
    }
  }
  /** GitLab API(넘겨받은 토큰만으로. 연결을 이미 끊은 뒤의 정리에도 써요) */
  async function rest(s, method, path, body) {
    if (!s?.token) throw keyedError('errors.gl_no_token', undefined, { status: 409 });
    return apiFetch(netFetch, `${s.apiUrl}${path}`, { method, headers: { 'PRIVATE-TOKEN': s.token }, body, label: 'GitLab', clock: x.clock });
  }
  const proj = (t) => encodeURIComponent(t.projectId ? String(t.projectId) : t.project);
  const kindPath = (t) => (t.noteable === 'mr' ? 'merge_requests' : 'issues');
  const notesPath = (t) => `/projects/${proj(t)}/${kindPath(t)}/${Number(t.iid)}/notes`;
  /** 개인 토큰(주인 이름)이면 머리말을 붙여요 */
  function headed(conn, botName, body) {
    const s = secretOf(conn);
    return s?.tokenKind === 'personal' ? `${glHeader(botName || '서비스 봇')}\n\n${body}` : body; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
  }
  /**
   * 주인이 지금도 그 프로젝트에 닿는지(연결 토큰은 주인의 것이라 그 토큰으로 봐요). 프로젝트에서 빠진 뒤에도 만들어 둔 웹훅은 소식을 계속 보내와서, 받을 때와 제목을 보이기 전에 다시 물어요.
   * → true 닿음 · false 안 닿음(둘은 reachMs 동안 기억) · null 이번에는 모름(토큰이 끊겼거나 GitLab 이 답하지 않음)
   */
  async function ownerReaches(conn, at) {
    const key = `${conn.id}:${at.id || at.name}`;
    const hit = reach.get(key);
    if (hit && x.clock() - hit.at < reachMs) return hit.ok;
    let ok = true;
    try {
      const p = await asConn(conn, 'GET', `/projects/${proj({ projectId: at.id, project: at.name })}`);
      if (p?.id) await names.settle(conn, { facts: [{ id: p.id, name: p.path_with_namespace, ...(at.id ? {} : { asked: at.name }) }] });
    } catch (e) {
      if (![403, 404].includes(e?.status)) return null;
      ok = false;
    }
    reach.set(key, { ok, at: x.clock() });
    if (reach.size > 2000) for (const [k, v] of reach) if (x.clock() - v.at >= reachMs) reach.delete(k);
    return ok;
  }
  const ownerIds = (userId) => q.glIds.all(userId).map((r) => r.ext_id);

  // ---------- 토큰 확인·연결

  /** 토큰으로 사용자·토큰 정보를 확인해요 → { user, tokenKind, scopes, expiresAt } */
  async function checkToken(base, token) {
    const call = (path) => apiFetch(netFetch, `${base.api}${path}`, { headers: { 'PRIVATE-TOKEN': token }, label: 'GitLab', clock: x.clock });
    let me;
    try { me = await call('/user'); } catch (e) {
      throw new x.HttpError(400, 'gl_token_check_failed', checkFailKey(e, { refused: 'errors.gl_token_check_failed', wrong: 'errors.gl_token_check_failed_2' }), undefined, { label: 'GitLab' });
    }
    if (me?.id == null || !me.username) throw new x.HttpError(400, 'gl_token_check_failed', 'errors.gl_token_check_failed_3');
    const self = await call('/personal_access_tokens/self').catch(() => null);
    const scopes = Array.isArray(self?.scopes) ? self.scopes.map((v) => clip(v, 40)).slice(0, 20) : [];
    const bot = me.bot === true || /^(?:project|group)_\d+_bot/.test(String(me.username));
    const tokenKind = !bot ? 'personal' : /^group_/.test(String(me.username)) ? 'group' : 'project';
    return { user: { id: String(me.id), username: clip(me.username, 100), name: clip(me.name, 100), bot }, tokenKind, scopes, expiresAt: self?.expires_at ? dayEnd(self.expires_at) : null };
  }
  /** 사람이 넣은 주소: 모양(glBase) + 내부 주소가 아닌지(DNS 를 풀어 봄) */
  async function baseOf(raw) {
    let base;
    try { base = glBase(raw, { allowLocal }); } catch (e) { throw new x.HttpError(400, 'bad_gitlab_url', e.key || e.message, undefined, e.params); }
    try { await netFetch.check(base.web); } catch (e) { throw new x.HttpError(400, e?.blocked ? 'svc_url_blocked' : 'bad_gitlab_url', e?.blocked ? e.key || e.message : 'errors.bad_gitlab_url', undefined, e?.blocked ? e.params : undefined); }
    return base;
  }
  const linkOwner = (base, user, userId) => x.connect.linkIdentity({ provider: 'gitlab', extId: `${base.host}/${user.id}`, userId, how: 'oauth', label: `@${user.username} (${base.host})` });

  async function saveConn(user, b) {
    const base = await baseOf(b.baseUrl);
    const token = String(b.token ?? '').trim();
    if (!tokenOk(token)) throw new x.HttpError(400, 'bad_token', 'errors.bad_token');
    const cur = b.id != null ? x.connect.connection(Number(b.id)) : null;
    if (b.id != null && (!cur || cur.provider !== 'gitlab' || cur.owner_id !== user.id)) throw new x.HttpError(404, 'no_connection', 'errors.no_connection_2');
    const prev = cur ? secretOf(cur) : null;
    if (cur && prev?.host && prev.host !== base.host) throw new x.HttpError(400, 'gl_host_changed', 'errors.gl_host_changed');
    const info = await checkToken(base, token);
    if (info.scopes.length && !info.scopes.includes('api')) throw new x.HttpError(400, 'gl_token_scope', 'errors.gl_token_scope');
    if (cur && b.check === true) return null; // 다시 연결하는 창은 확인만 먼저 해요: 그 사이 닫으면 쓰던 토큰이 그대로예요(MA6b-16)
    const id = x.connect.saveConnection({
      id: cur?.id ?? null, scope: 'user', ownerId: user.id, provider: 'gitlab', baseUrl: base.web, extAccount: info.user.username, label: base.host, state: 'ok', expiresAt: info.expiresAt,
      secret: {
        token, tokenKind: info.tokenKind, scopes: info.scopes, apiUrl: base.api, webUrl: base.web, host: base.host, user: info.user,
        hookSecret: prev?.hookSecret || crypto.randomBytes(24).toString('base64url'), ...(prev?.prevHookSecret ? { prevHookSecret: prev.prevHookSecret, prevUntil: prev.prevUntil } : {}),
        ...shownOf(prev),
      },
    });
    if (cur && cur.state !== 'ok') x.connect.setConnectionState(id, 'ok');
    let linked = null;
    if (info.tokenKind === 'personal') { try { linked = linkOwner(base, info.user, user.id); } catch {} }
    for (const key of reach.keys()) if (key.startsWith(`${id}:`)) reach.delete(key); // 토큰이 바뀌었으니 닿는 곳을 다시 물어요
    return { id, info, linked };
  }

  // ---------- 웹훅(프로젝트마다)

  const hookUrl = (connId) => `${trimSlash(String(x.publicUrl || ''))}/hooks/gitlab/${connId}`;
  const hookBody = (connId, secret) => ({
    url: hookUrl(connId), token: secret, enable_ssl_verification: true, ...Object.fromEntries(GL_HOOK_EVENTS.map((e) => [e, true])),
    confidential_issues_events: false, confidential_note_events: false, wiki_page_events: false,
  });
  /** 그 프로젝트에 있는 우리 웹훅의 번호들. 받는 주소가 완전히 같은 것만 우리 것으로 봐요(볼 수 없으면 던져요) */
  async function oursAt(connId, projectId, s) {
    const out = [];
    for (let page = 1; ; page += 1) {
      const list = await rest(s, 'GET', `/projects/${projectId}/hooks?per_page=100&page=${page}`) || [];
      out.push(...list.filter((h) => h?.url === hookUrl(connId)).map((h) => String(h.id)));
      if (list.length < 100 || page >= HOOK_PAGES_MAX) return out;
    }
  }
  /** 웹훅 하나를 지워요 → GitLab 이 받지 않아 남았으면 그 번호(이미 없으면 ''). 그 프로젝트의 웹훅을 볼 수 있을 때만 불러요 */
  const wipe = (s, projectId, id) => rest(s, 'DELETE', `/projects/${projectId}/hooks/${id}`).then(() => '', (e) => (e?.status === 404 ? '' : `${projectId}/${id}`));
  /** 그 프로젝트에 만든 우리 웹훅을 모두 지워요. h: 우리 줄(지운 뒤라도 됨) → 남은 것들의 번호 */
  async function eraseOurs(connId, h, s, free) {
    if (!h.ext_id) return []; // 프로젝트 번호를 모르면 만든 적이 없어요
    const left = await eraseHooks({
      hookId: h.hook_id, lost: h.state === 'failed', free, find: () => oursAt(connId, h.ext_id, s), erase: (id) => rest(s, 'DELETE', `/projects/${h.ext_id}/hooks/${id}`),
      // 지우는 사이 다른 봇이 이 웹훅을 이어 쓰기로 했으면 새로 만들어 줘요
      erased: async (id) => { const at = rowAt(connId, h); const conn = stillSeen(connId, at); if (conn && hookAt(connId, at)?.hook_id === id) await ensureHook(conn, names.seen(connId, at.id, at.name)); },
    });
    return left.map((id) => `${h.ext_id}/${id}`);
  }
  /** 그 프로젝트의 소식을 받을 곳이 아직 있는지: GitLab 을 기다리는 사이 연결을 끊거나, 봇이나 계정을 지우거나, 봇이 그 프로젝트를 뺄 수 있어요 */
  const stillSeen = (connId, at) => { const conn = connOf(connId); return conn && names.seen(connId, at.id, at.name) ? conn : null; };
  /** 그 프로젝트의 웹훅 줄. 번호로 찾고, 번호를 적지 못한 줄(프로젝트를 읽지 못해 만들지 못한 것)만 경로로 봐요 */
  function hookAt(connId, at) {
    const byId = at.id ? q.hookById.get(connId, String(at.id)) : null;
    const h = byId || q.hook.get(connId, at.name);
    return h && (byId || !h.ext_id || !at.id) ? h : null;
  }
  /** 웹훅 줄이 가리키는 프로젝트 */
  const rowAt = (connId, h) => ({ id: h.ext_id || names.idOf(connId, h.scope), name: h.scope });
  /** 웹훅의 받기 비밀값을 지금 것으로 맞춰요. 보내는 사이 또 바꿨으면 그 값으로 다시 보내요(먼저 보낸 것이 늦게 닿아도 마지막 값이 남게) */
  async function sendSecret(conn, projectId, hookId, s) {
    for (let n = 0; n <= HOOK_RESEND_MAX; n += 1) {
      const secret = secretOf(conn)?.hookSecret ?? s.hookSecret;
      await asConn(conn, 'PUT', `/projects/${projectId}/hooks/${hookId}`, hookBody(conn.id, secret), s);
      if ((secretOf(conn)?.hookSecret ?? secret) === secret) return;
    }
  }
  /**
   * 프로젝트에 웹훅을 만들어요(이미 만든 것이 그대로 있으면 둠). 권한이 없으면 manual → 상태 줄. 만드는 사이 쓸 곳이 없어졌으면 만든 것을 지우고 null
   * 웹훅 번호는 그 웹훅이 GitLab 에 없는 것을 본 뒤에만 잊어요. 번호를 모르면 만들기 전에 받는 주소로 찾아 이어 써요.
   */
  async function ensureHook(conn, project, locale) {
    const at = { id: names.idOf(conn.id, project), name: project };
    const seen = () => stillSeen(conn.id, at);
    if (!seen()) return null;
    const old = q.hook.get(conn.id, project);
    if (at.id && old?.ext_id && old.ext_id !== at.id) { x.connect.left('gitlab', await dropHook(conn, old)); return ensureHook(conn, project, locale); } // 이 이름을 쓰던 다른 프로젝트에 만든 것
    if (at.id) moveHooks(conn, new Map([[at.id, project]]), new Map()); // 옛 이름으로 만들어 둔 것
    const s = secretOf(conn);
    const t = x.clock();
    const cur = hookAt(conn.id, at);
    if (cur?.state === 'ok' && !cur.hook_id) return hookOut(cur, locale); // 손으로 만든 웹훅이 이미 받고 있음(겹쳐 만들지 않게)
    let projectId = cur?.ext_id || at.id;
    let mine = cur?.hook_id || ''; // 우리 줄에 적힌 번호
    let known = mine; // 끝에 적을 번호
    let sent = false; // 만들기를 보냈는지(답을 잃으면 만들어졌을 수 있어요)
    // 기다리는 사이 우리 줄이 바뀌었는지: 다른 요청이 먼저 만들었거나, 이 웹훅을 지웠어요
    const rowId = () => hookAt(conn.id, at)?.hook_id || '';
    const put = (state, error = '') => {
      if (!seen() || rowId() !== mine) return;
      q.putHook.run(conn.id, names.seen(conn.id, at.id, at.name), projectId, known, state, error, t, t);
      mine = known;
    };
    try {
      if (!projectId) {
        const p = await asConn(conn, 'GET', `/projects/${encodeURIComponent(project)}`, undefined, s);
        projectId = String(p?.id || '');
        if (projectId) await names.settle(conn, { facts: [{ id: projectId, name: String(p.path_with_namespace || ''), asked: project }] });
        at.id = projectId;
        const now = names.seen(conn.id, at.id, project);
        if (now && names.idOf(conn.id, now) === at.id && (now !== project || q.hookById.get(conn.id, at.id))) return ensureHook(conn, now, locale); // 다른 이름으로 만들어 둔 웹훅을 이어 써요
      }
      const have = mine && await asConn(conn, 'GET', `/projects/${projectId}/hooks/${mine}`, undefined, s).catch((e) => { if (e?.status === 404) return null; throw e; });
      if (have?.url === hookUrl(conn.id)) {
        if (cur.state !== 'ok') await sendSecret(conn, projectId, mine, s); // 앞서 새 비밀값이 닿지 않았을 수 있어요
        put('ok');
      } else {
        const found = await asSeen(conn, () => oursAt(conn.id, projectId, s));
        known = ''; // 이 프로젝트의 웹훅을 볼 수 있는데 그 번호의 것은 없어요
        for (const id of found) {
          if (await sendSecret(conn, projectId, id, s).then(() => true, (e) => { if (e?.status === 404) return false; throw e; })) { known = id; break; }
        }
        if (known) {
          put('ok');
          // 답을 잃고 또 만들어 둘이 된 것은 거둬요(지금 줄이 쓰는 것은 두고)
          for (const id of found) if (seen() && id !== rowId()) x.connect.left('gitlab', [await wipe(s, projectId, id)]);
        } else if (seen() && rowId() === mine) {
          sent = true;
          known = String((await asConn(conn, 'POST', `/projects/${projectId}/hooks`, hookBody(conn.id, s.hookSecret), s))?.id || '');
          if (seen() && rowId() !== mine) { if (rowId() !== known) x.connect.left('gitlab', [await wipe(s, projectId, known)]); } else {
            put('ok');
            if (seen() && secretOf(conn)?.hookSecret !== s.hookSecret) await sendSecret(conn, projectId, known, s); // 만드는 사이 비밀값을 바꿨어요
          }
        }
      }
    } catch (e) {
      const refused = refusedBy(e) && !!projectId;
      const note = refused ? noteValue('server.note.gitlab_hook_manual') : e?.status ? noteValue('server.note.hook_failed', { status: e.status }) : noteValue('server.note.hook_failed_conn');
      // 이미 받고 있던 웹훅은 이 토큰으로 확인하지 못할 뿐이라 그대로 둬요. 번호를 버리면 다음에 하나를 더 만들고, 끊어도 GitLab 에 남아요
      if (refused && known && known === cur?.hook_id && cur.state === 'ok') put('ok');
      else put(refused && !known && cur?.state !== 'failed' ? 'manual' : 'failed', note); // 만든 답을 잃은 것은 만들어졌을 수 있어요. 끊을 때 남은 것으로 적게 지켜요
    }
    if (seen()) return hookOut(hookAt(conn.id, at), locale);
    x.connect.left('gitlab', await eraseOurs(conn.id, { scope: project, ext_id: projectId, hook_id: known, state: sent && !known ? 'failed' : '' }, s, () => !seen()));
    return null;
  }
  /** 이름이 바뀐 프로젝트의 웹훅 줄도 새 이름 아래에 둬요. moves: 번호 → 새 이름, renamed: 옛 이름 → 새 이름(번호를 적지 못한 줄) */
  function moveHooks(conn, moves, renamed) {
    const rows = q.hooksOf.all(conn.id).map((h) => ({ ...h, to: h.ext_id ? moves.get(h.ext_id) : renamed.get(h.scope) })).filter((h) => h.to && h.to !== h.scope);
    const put = (from, to) => q.renameHook.run(to, x.clock(), conn.id, from);
    for (const h of rows) put(h.scope, `\n${h.scope}`); // 둘이 이름을 맞바꿔도 섞이지 않게 먼저 비켜 둬요
    for (const h of rows) {
      const there = q.hook.get(conn.id, h.to);
      if (there && there.ext_id === h.ext_id) { // 새 이름으로 이미 다시 골라 웹훅이 둘이면 새것만 남겨요
        q.dropHook.run(conn.id, `\n${h.scope}`);
        if (h.hook_id && h.hook_id !== there.hook_id) track(wipe(secretOf(conn), h.ext_id, h.hook_id).then((left) => x.connect.left('gitlab', [left])));
        continue;
      }
      if (there) track(dropHook(conn, there).then((left) => x.connect.left('gitlab', left))); // 이제 아무 봇도 고르지 않은 프로젝트의 것
      put(`\n${h.scope}`, h.to);
    }
  }
  /** 웹훅 하나(h: 우리 줄)를 지워요 → 남은 것들의 번호 */
  async function dropHook(conn, h) {
    const at = rowAt(conn.id, h);
    q.dropHook.run(conn.id, h.scope);
    return eraseOurs(conn.id, h, secretOf(conn), () => !stillSeen(conn.id, at));
  }
  /** 아무 봇도 안 쓰는 프로젝트의 웹훅을 지워요. 하나를 지우는 사이 다른 봇이 다음 프로젝트를 고를 수 있어 하나마다 지우기 바로 앞에서 봐요 */
  async function dropUnused(conn, projects) {
    const left = [];
    for (const p of projects) {
      const h = conn && q.hook.get(conn.id, p);
      if (h && !stillSeen(conn.id, rowAt(conn.id, h))) left.push(...await dropHook(conn, h));
    }
    x.connect.left('gitlab', left);
  }
  const hookOut = (h, locale) => (h ? { project: h.scope, state: h.state, error: noteText(h.error, locale), lastEventAt: iso(h.last_event_at), createdAt: iso(h.created_at) } : null);
  // 받기 비밀 토큰은 처음 보여 줄 때부터 10분만 보여요(그 뒤로는 secretHidden, 다시 보려면 POST …/secret 로 새로 만듦. 보안 검토 14번)
  const manualOf = (conn) => {
    const s = secretOf(conn);
    const show = revealHookSecret(x, conn, s);
    return { url: hookUrl(conn.id), secret: show ? s.hookSecret : '', secretHidden: !show, connectionId: conn.id, events: GL_HOOK_EVENT_LABELS };
  };

  // ---------- 공급자 모양(svcConnect.js)

  const how = (bot, conn, t) => [t('server.how.prefixed', { prefix: '/ohabout', handle: bot.handle }), t('server.how.mention', { handle: bot.handle }), t('server.how.label', { handle: bot.handle })];
  // 상태(status)는 따로 없어요: 웹훅만 못 만든 것은 연결이 끊긴 것이 아니라(MA6b-22) 그 프로젝트 줄에서 다시 만들어요
  function checkScopes({ scopes }) {
    const bad = scopes.find((p) => !isGlProject(p));
    if (bad) throw new x.HttpError(400, 'bad_project', 'errors.bad_project', undefined, { clip: clip(bad, 100) });
  }
  /** 저장 전에 그 토큰으로 프로젝트에 닿는지 봐요 → 고른 프로젝트들의 번호와 지금 경로 */
  async function verifyScopes({ scopes, connection }) {
    checkScopes({ scopes });
    const found = [];
    for (const p of scopes.slice(0, 50)) {
      try {
        const one = await asConn(connection, 'GET', `/projects/${encodeURIComponent(p)}`);
        found.push({ asked: p, id: String(one?.id ?? ''), name: String(one?.path_with_namespace ?? '') });
        for (const key of [p, one?.id]) reach.delete(`${connection.id}:${key}`);
      } catch (e) {
        throw new x.HttpError(400, 'gl_project_unreachable', e?.status === 404 || e?.status === 403 ? 'errors.gl_project_unreachable' : 'errors.gl_project_unreachable_2', undefined, { clip: clip(p, 100) });
      }
    }
    return found;
  }
  /** 저장 뒤: 고른 프로젝트의 번호를 정해 웹훅을 만들고, 아무 봇도 안 쓰는 프로젝트의 웹훅은 지워요 */
  async function afterScopes({ bot, connection, prevScopes, prevConnectionId, pre, locale }) {
    const hooks = [];
    if (connection?.provider === 'gitlab') {
      const fresh = await names.choose(connection, bot.id, pre || []);
      for (const p of json(x.connect.connectorOf(bot.id, 'gitlab')?.scopes, [])) { const h = await ensureHook(connection, p, locale); if (h) hooks.push(h); }
      for (const id of fresh) fill(connection.id, { id, name: names.seen(connection.id, id, '') });
    }
    await dropUnused(prevConnectionId && prevConnectionId !== connection?.id ? connOf(prevConnectionId) : connection, prevScopes);
    return { hooks, ...(connection && connOf(connection.id) && hooks.some((h) => h.state === 'manual') ? { manual: manualOf(connection) } : {}) };
  }
  const outKey = (ref) => `conn:${ref?.connectionId || ''}`;

  async function reply({ connection, ref, body, marks, botName, runId }) {
    const conn = connOf(connection?.id);
    const t = ref?.target || {};
    if (!conn || !t.iid || !['mr', 'issue'].includes(t.noteable)) throw keyedError('errors.gl_no_target', undefined, { status: 409 });
    const text = headed(conn, botName, body);
    const waitPost = wait.waitPostOf(runId);
    const written = () => sentBefore(marks, (n) => n.author?.username === conn.ext_account, async () => (await asConn(conn, 'GET', `${notesPath(t)}?order_by=created_at&sort=desc&per_page=100`)).reverse());
    let r;
    let postId;
    if (waitPost) { r = await asConn(conn, 'PUT', `${notesPath(t)}/${waitPost.replace(/^n/, '')}`, { body: text }); postId = waitPost; }
    else if (t.discussionId) { r = await written() || await asConn(conn, 'POST', `/projects/${proj(t)}/${kindPath(t)}/${Number(t.iid)}/discussions/${encodeURIComponent(t.discussionId)}/notes`, { body: text }); postId = `n${r?.id}`; }
    else { r = await written() || await asConn(conn, 'POST', notesPath(t), { body: text }); postId = `n${r?.id}`; }
    wait.ended(runId);
    const s = secretOf(conn);
    const url = t.project && s?.webUrl ? `${s.webUrl}/${t.project}/-/${kindPath(t)}/${Number(t.iid)}#note_${postId.slice(1)}` : '';
    return { postId, url };
  }
  async function guide({ connection, ref, text }) {
    const conn = connOf(connection?.id);
    const t = ref?.target || {};
    if (!conn || !t.iid || !['mr', 'issue'].includes(t.noteable)) return null;
    const path = t.discussionId ? `/projects/${proj(t)}/${kindPath(t)}/${Number(t.iid)}/discussions/${encodeURIComponent(t.discussionId)}/notes` : notesPath(t);
    const r = await asConn(conn, 'POST', path, { body: text });
    return { postId: `n${r?.id}` };
  }
  /** 연결을 끊으면 이 연결로 만든 웹훅을 GitLab 에서 지우고 기록을 정리해요(토큰 자체는 사람이 GitLab 에서 지움: 서비스 봇 › 설정 › 연결 안내) */
  async function onDisconnect({ connection, secrets }) {
    const id = connection?.id;
    if (!id) return;
    const job = leave({ connection, secrets });
    q.dropHooks.run(id); deliveries.dropConn(id); prs.dropConn(id); wait.dropConn(id);
    await job();
  }
  /** 이 연결로 만든 웹훅을 GitLab 에서 지우는 일(우리 줄을 지우기 전에 번호를 읽어 둬요) */
  function leave({ connection, secrets }) {
    const s = secrets?.connection;
    const hooks = q.hooksOf.all(connection.id);
    const job = async () => {
      const left = [];
      for (const h of hooks) left.push(...await eraseOurs(connection.id, h, s));
      x.connect.left('gitlab', left);
    };
    return () => track(job());
  }
  const forgetBot = (botId) => wait.dropBot(botId);
  /** 봇을 지우거나 봇에서 GitLab 을 빼면: 다른 봇이 안 쓰는 프로젝트의 웹훅을 지워요(결정 31) */
  async function onBotDeleted({ connector }) {
    const conn = connOf(connector?.connectionId);
    if (!conn) return;
    q.dropUnseenPrs.run();
    await track(dropUnused(conn, connector.scopes || []));
  }

  // ---------- 받기

  async function hook(req, res, [connIdText]) {
    const conn = connOf(Number(connIdText));
    // 없는 연결은 본문을 읽지 않고 서명이 틀린 것과 같은 401(보안 검토 7번)
    if (!conn) { res.setHeader('Connection', 'close'); return refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (Number(req.headers['content-length']) > GL_BODY_MAX) return refuseTooLarge(req, res, '본문이 너무 커요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (inflight >= INFLIGHT_MAX) return refuse(res, 503, 'busy', '잠시 뒤에 다시 보내 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    inflight += 1;
    let body;
    try { body = await readBody(req, GL_BODY_MAX); } finally { inflight -= 1; }
    if (body === null) return refuseTooLarge(req, res, '본문이 너무 커요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    try {
      const s = secretOf(conn);
      const t = x.clock();
      const secrets = [s?.hookSecret, s?.prevHookSecret && s.prevUntil > t ? s.prevHookSecret : ''].filter(Boolean);
      let ok = false;
      for (const secret of secrets) if (await verify({ source: 'gitlab', secret }, req.headers, body, t)) { ok = true; break; }
      if (!ok || !connOf(conn.id)) return refuse(res, 401, 'bad_token', '비밀 토큰이 맞지 않아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      const name = clip(req.headers['x-gitlab-event'], 60);
      const delivery = clip(req.headers['x-gitlab-event-uuid'] || req.headers['idempotency-key'] || req.headers['webhook-id'], 100) || crypto.randomUUID();
      const hash = crypto.createHash('sha256').update(body).digest('base64url');
      if (deliveries.seen(conn.id, delivery, hash, t - GL_SEEN_MS)) return send(res, 200, { duplicate: true });
      let value;
      try { value = JSON.parse(body.toString('utf8')); } catch {
        deliveries.add(delivery, conn.id, hash, name, 400, 'bad_json', t);
        return refuse(res, 400, 'bad_json', 'JSON 형식이 아니에요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      }
      const kind = clip(value?.object_kind, 30);
      deliveries.add(delivery, conn.id, hash, `${kind || name}${value?.object_attributes?.action ? `.${clip(value.object_attributes.action, 20)}` : value?.object_attributes?.status ? `.${clip(value.object_attributes.status, 20)}` : ''}`, 202, '', t);
      send(res, 202, { accepted: true });
      // 202 를 먼저 보내고(GitLab 은 10초 안에 답이 없으면 실패로 셈) 메모리에서 처리해요. 평문 본문은 처리가 끝나면 버려요.
      track(Promise.resolve().then(() => handle(conn, s, value)).then((r) => deliveries.result(conn.id, delivery, r || 'ok'), () => deliveries.result(conn.id, delivery, 'error')));
    } finally {
      body.fill(0);
    }
  }

  /** 받은 웹훅 하나 → 결과 한 줄(최근 전달 목록) */
  async function handle(conn, s, b) {
    const came = x.clock(); // 받은 때: 바깥에 물어보느라 늦어져도 먼저 온 부탁이 나중 것을 덮지 않게(svcConnect holdAsk)
    const at = await locate(conn, b);
    const h = hookAt(conn.id, at);
    if (h) q.hookEvent.run(x.clock(), conn.id, h.scope);
    if (b?.project && at.name !== b.project.path_with_namespace) b = { ...b, project: { ...b.project, path_with_namespace: at.name } }; // 늦게 온 옛 소식
    const evs = glClassify(b, { host: s.host });
    const sender = evs[0]?.sender || null;
    // 고리 막기 1: 우리 봇 사용자(프로젝트·그룹 토큰)가 쓴 글·한 일, 개인 토큰이면 머리말 붙은 내 글
    const note = b?.object_kind === 'note' ? String(b.object_attributes?.note || '') : '';
    const fromToken = !!sender && sender.id === `${s.host}/${s.user?.id}`;
    if (fromToken && (s.tokenKind !== 'personal' || HEADER_RE.test(note))) { trackMr(conn, at, b, evs); return 'own'; }
    trackMr(conn, at, b, evs);
    const results = [];
    const called = new Set();
    for (const c of glCalls(b)) {
      const r = await onCall(conn, at, b, evs, c, came);
      if (r.bot && c.how !== 'hidden') called.add(r.bot);
      results.push(`call:${r.result}`);
    }
    if (evs.length) for (const r of await onEvent(conn, evs, called)) results.push(`event:${r}`);
    for (const ev of conflictsOf(conn, at, b, evs)) for (const r of await onEvent(conn, [ev], called)) results.push(`event:${r}`);
    return results.join(',') || (evs.length ? `${evs[0].event}:none` : `${clip(b?.object_kind, 30) || 'unknown'}:skip`);
  }

  /** 소식이 온 프로젝트 → { id, name }. 적어 둔 경로와 어긋나면 지금 경로를 GitLab 에 물어 함께 맞춰요 */
  async function locate(conn, b) {
    const said = String(b?.project?.path_with_namespace || '');
    const id = Number.isSafeInteger(b?.project?.id) && b.project.id > 0 ? String(b.project.id) : '';
    if (!id || !isGlProject(said)) return { id, name: said };
    await names.settle(conn, { news: [{ id, name: said }] });
    return { id, name: names.nameNow(conn.id, id) || said };
  }

  /** MR 상태(기다리는 까닭)·대상 브랜치 push 때 열린 MR 병합 가능 다시 보기 */
  function trackMr(conn, { id, name }, b, evs) {
    const repo = names.seen(conn.id, id, name);
    if (!repo) return;
    const at = { id, name: repo };
    if (id && prs.place(conn.id, new Map([[id, repo]])).length) fill(conn.id, at); // 이 이름에 남의 줄이나 번호 없는 옛 줄이 있었어요
    const t = x.clock();
    const a = b.object_attributes || {};
    if (b.object_kind === 'merge_request' && Number.isSafeInteger(a.iid)) {
      const state = a.state === 'merged' || a.action === 'merge' ? 'merged' : a.state === 'closed' || a.action === 'close' ? 'closed' : 'open';
      prs.put(conn.id, at, a.iid, { title: a.title, url: a.url, sha: a.last_commit?.id, head: a.source_branch, base: a.target_branch, priv: evs[0]?.private !== false, state, at: t });
      if (a.action === 'open' || a.action === 'reopen' || (a.action === 'update' && a.oldrev)) prs.ci(conn.id, at, a.iid, 'pending', t, t);
      if (a.action === 'approved' || a.action === 'approval') prs.review(conn.id, at, a.iid, 'approved', t, t);
      if (evs.some((e) => e.event === 'pr.review_requested')) prs.review(conn.id, at, a.iid, 'requested', t, t);
      return;
    }
    if (b.object_kind === 'pipeline' && Number.isSafeInteger(b.merge_request?.iid)) {
      const ci = ciOf(a.status);
      if (ci) prs.ci(conn.id, at, b.merge_request.iid, ci, t, t);
      return;
    }
    if (b.object_kind === 'push' && b.ref === `refs/heads/${b.project?.default_branch}` && !/^0+$/.test(String(b.after || ''))) {
      const open = prs.open(conn.id, at);
      if (open.length) for (const ms of recheckMs) later(ms, () => recheck(conn.id, at, open));
    }
  }
  /** MR 갱신이 충돌을 알리면(없음 → 있음일 때만) pr.conflict */
  function conflictsOf(conn, at, b, evs) {
    if (b?.object_kind !== 'merge_request') return [];
    const a = b.object_attributes || {};
    const row = Number.isSafeInteger(a.iid) ? prs.get(conn.id, at, a.iid) : null;
    if (!row || row.state !== 'open') return [];
    const now = mergeOf(a);
    if (now === null) return [];
    prs.mergeable(conn.id, at, a.iid, now, x.clock());
    if (row.mergeable === 0 || row.mergeable === MERGE_UNSEEN || now !== 0) return [];
    return [glConflictEvent({ repo: at.name, number: a.iid, title: a.title, url: a.url, isPrivate: evs[0]?.private !== false, branch: a.source_branch, baseBranch: a.target_branch, projectId: b.project?.id ?? null })];
  }
  /** 파이프라인 상태 → 우리 낱말(모르는 상태는 '') */
  const ciOf = (status) => {
    const st = String(status || '');
    return st === 'failed' ? 'failed' : st === 'success' ? 'passed' : ['pending', 'running', 'created', 'waiting_for_resource', 'preparing'].includes(st) ? 'pending' : '';
  };
  /** 병합 상태 → 1·0, 아직 계산 중이면 null */
  const mergeOf = (mr) => { const st = mr?.detailed_merge_status || mr?.merge_status; return !st || ['checking', 'unchecked', 'preparing', 'approvals_syncing'].includes(String(st)) ? null : glIsConflict(st) ? 0 : 1; };
  async function recheck(connId, at, numbers, { inLine = false } = {}) {
    const conn = connOf(connId);
    if (!conn) return [];
    const out = [];
    for (const n of numbers.slice(0, 50)) {
      const row = prs.get(conn.id, at, n);
      if (!row || row.state !== 'open') continue;
      let mr;
      try { mr = await asConn(conn, 'GET', `${mrPath(at)}/${n}`); } catch (e) { if (inLine) throw e; continue; }
      const now = mergeOf(mr);
      if (now === null) continue;
      prs.mergeable(conn.id, at, n, now, row.mergeable === MERGE_UNSEEN ? row.updated_at : x.clock());
      if (row.mergeable !== 0 && row.mergeable !== MERGE_UNSEEN && now === 0) {
        const repo = names.nameNow(conn.id, at.id) || at.name;
        out.push(...await onEvent(conn, [glConflictEvent({ repo, number: n, title: mr.title || row.title, url: mr.web_url || row.url, isPrivate: !!row.private, branch: row.head_ref, baseBranch: row.base_ref, projectId: Number(at.id) || null })], new Set()));
      }
    }
    return out;
  }

  // ---------- 프로젝트를 고른 바로 뒤: 이미 열려 있던 MR 채우기(github.js picked 와 같은 방식)

  const lineKey = (connId) => String(connId);
  /** 뺀 프로젝트의 MR 은 지우고, 번호를 알 수 없던 곳의 것도 읽어 둬요(번호를 정한 곳은 afterScopes 가 읽어요) */
  function picked({ connection, scopes }) {
    q.dropUnseenPrs.run();
    for (const name of scopes) if (names.seen(connection.id, '', name)) fill(connection.id, { id: '', name });
  }
  const mrPath = (at) => `/projects/${proj({ projectId: at.id, project: at.name })}/merge_requests`;
  function addMr(connId, at, mr) {
    if (!Number.isSafeInteger(mr?.iid)) return;
    const t = Date.parse(mr.updated_at) || x.clock();
    const asked = Array.isArray(mr.reviewers) && mr.reviewers.length > 0;
    prs.add(connId, at, mr.iid, { title: mr.title, url: mr.web_url, sha: mr.sha, head: mr.source_branch, base: mr.target_branch, priv: true, mergeable: mergeOf(mr) ?? MERGE_UNSEEN, review: asked ? 'requested' : '', reviewAt: asked ? t : null, at: t });
  }
  /** 열린 MR 읽기를 줄에 세워요. 이 프로젝트에서 봇들이 일한 MR 은 기다리는 까닭까지 이어서 읽어요 */
  const fill = (connId, at) => { if (at.name) line.add(lineKey(connId), `list:${at.id || at.name}`, () => fillRepo(connId, at)); };
  async function fillRepo(connId, at) {
    for (let page = 1; page <= PR_FILL_PAGES; page += 1) {
      const conn = stillSeen(connId, at);
      if (!conn) return;
      const list = await asConn(conn, 'GET', `${mrPath(at)}?state=opened&order_by=updated_at&sort=desc&per_page=100&page=${page}`);
      if (!Array.isArray(list) || !stillSeen(connId, at)) return;
      const here = { ...at, name: names.seen(connId, at.id, at.name) };
      for (const mr of list) addMr(connId, here, mr);
      if (list.length < 100) break;
    }
    for (const botId of names.botsOf(connId, at.id, at.name)) {
      const bot = x.svc.s$.bot.get(botId);
      for (const w of bot ? workedOn(bot, connId) : []) if (w.id && at.id ? w.id === at.id : w.name === at.name) readMr(bot, connId, at, w.number);
    }
    const learn = () => { for (const n of prs.unseen(connId, at)) line.add(lineKey(connId), `merge:${at.id || at.name}!${n}`, () => recheck(connId, at, [n], { inLine: true })); };
    learn();
    for (const ms of recheckMs) later(ms, learn);
  }
  /** 봇이 일한 MR 이 왜 기다리는지(파이프라인·리뷰어·충돌) 한 번 읽어요. 이미 아는 MR 이면 아무것도 하지 않아요 */
  function readMr(bot, connId, at, n) {
    const row = prs.get(connId, at, n);
    if (row && (row.state !== 'open' || row.ci_at !== null)) return;
    line.add(lineKey(connId), `mr:${at.id || at.name}!${n}`, async () => {
      const conn = stillSeen(connId, at);
      if (!conn) return;
      const was = prs.get(connId, at, n);
      const mr = await asConn(conn, 'GET', `${mrPath(at)}/${n}`);
      if (mr?.state && mr.state !== 'opened') return;
      const ok = Array.isArray(mr?.reviewers) && mr.reviewers.length ? await asConn(conn, 'GET', `${mrPath(at)}/${n}/approvals`).catch((e) => { if (e?.status === 429) throw e; return null; }) : null;
      if (!stillSeen(connId, at)) return;
      const here = { ...at, name: names.seen(connId, at.id, at.name) };
      addMr(connId, here, mr);
      const now = prs.get(connId, here, n);
      if (now?.state !== 'open') return;
      const t = now.updated_at;
      const pipe = mr.head_pipeline || mr.pipeline;
      if (now.ci_at === null) prs.ci(connId, here, n, ciOf(pipe?.status), Date.parse(pipe?.finished_at || pipe?.updated_at || pipe?.created_at) || t, t);
      if (ok?.approved_by?.length && now.review_at === (was?.review_at ?? now.review_at)) prs.review(connId, here, n, 'approved', t, t);
      const merge = mergeOf(mr);
      if (now.mergeable === MERGE_UNSEEN && merge !== null) prs.mergeable(connId, here, n, merge, t);
      x.sendTo(bot.owner_id, { type: 'svc.changed', botId: bot.id });
    });
  }

  function refOf(ev, conn) {
    return {
      thread: ev.thread, label: ev.label, url: ev.url || '', ...(ev.postId ? { postId: ev.postId } : {}),
      // 이름표를 보는 사람 언어로 다시 그릴 재료(태그·릴리스·배포·보안처럼 낱말이 든 것만, core/serviceBotText.mjs extLabelText)
      ...(ev.lk ? { l10n: { key: 'hooks.extLabel.gitlab', params: { lk: ev.lk, repo: ev.repo ?? '', tail: ev.tail ?? '' } } } : {}),
      target: {
        project: ev.repo, ...(ev.projectId ? { projectId: ev.projectId } : {}), ...(ev.number && ev.noteable ? { iid: ev.number, noteable: ev.noteable } : {}),
        ...(ev.noteId ? { noteId: ev.noteId } : {}), ...(ev.discussionId ? { discussionId: ev.discussionId } : {}), connection: conn.id,
      },
    };
  }
  const extUserOf = (u) => (u ? { id: u.id, login: u.login, ...(u.name ? { name: u.name } : {}), ...(u.bot ? { bot: true } : {}) } : {});

  async function contextOf(conn, ev) {
    if (!ev.number || !ev.noteable || !contextNotes) return [];
    try {
      const list = await asConn(conn, 'GET', `/projects/${proj({ projectId: ev.projectId, project: ev.repo })}/${ev.noteable === 'mr' ? 'merge_requests' : 'issues'}/${ev.number}/notes?sort=desc&order_by=created_at&per_page=${contextNotes + 5}`);
      return (Array.isArray(list) ? list : []).filter((n) => !n.system && `n${n.id}` !== ev.postId).slice(0, contextNotes).reverse()
        .map((n) => ({ author: n.author?.username ? `@${clip(n.author.username, 60)}` : '?', text: String(n.body || '').slice(0, 4000) }));
    } catch { return null; } // 읽지 못함
  }

  const atOf = (ev) => ({ id: ev.projectId ? String(ev.projectId) : '', name: ev.repo });
  async function onCall(conn, at, b, evs, c, came) {
    const ev = evs.find((e) => e.number && e.noteable) || null;
    if (!ev) return { result: 'no_thread' };
    const bot = q.botsByHandle.get(c.handle, conn.id);
    if (!bot) return { result: 'no_bot' };
    const k = x.connect.connectorOf(bot.id, 'gitlab');
    if (!pickedName(k, at.id, at.name)) {
      x.svc.audit(bot, 'ext_event', { source: 'gitlab', extId: clip(ev.thread, 100), detail: 'ignored:project' });
      return { result: 'project', bot: bot.id };
    }
    if (await ownerReaches(conn, at) === false) {
      x.svc.audit(bot, 'ext_event', { source: 'gitlab', extId: clip(ev.thread, 100), detail: 'ignored:no_access' });
      return { result: 'no_access', bot: bot.id };
    }
    if (c.how === 'hidden') return unreadCall(conn, bot, ev, b);
    const desc = ev.noteable === 'mr' ? b.merge_request?.description ?? b.object_attributes?.description : b.issue?.description ?? b.object_attributes?.description;
    const near = b.object_kind === 'note' ? await contextOf(conn, ev) : [];
    const context = [
      ev.title ? { author: '?', text: `${ev.isPr ? 'MR' : '이슈'} 제목: ${ev.title}${b.object_kind === 'note' && desc ? `\n\n${String(desc).slice(0, 4000)}` : ''}` } : null, // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
      ...(near || []),
    ].filter(Boolean);
    const extUser = extUserOf(ev.sender);
    const ref = { ...refOf(ev, conn), at: came };
    const text = c.how === 'label' ? `라벨 ohabout:${c.handle} 을 붙여 불렀어요.` : calledText(ev, c, 'gitlab'); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    const r = x.connect.receive({
      provider: 'gitlab', connection: conn, bot, kind: 'call', extUser, ref, depth: ev.sender?.bot ? 1 : 0, fromBot: !!ev.sender?.bot,
      payload: { source: 'gitlab', kind: 'call', event: c.how === 'label' ? 'label.bot' : 'mention', text, ...(c.line ? { line: c.line } : {}), context, ...(near ? {} : { contextMissing: true }), extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url } },
    });
    if (r.result === 'queued') {
      wait.add(r.runId, bot.id, conn.id, { ...ref.target, botName: bot.name });
      if (ev.isPr) readMr(bot, conn.id, at, ev.number);
      track(react(conn, ev).catch(() => {}));
    } else if (r.result === 'asked' && r.guidance) {
      track(x.connect.guide('gitlab', { connection: conn, bot, ref, extUser, text: `${r.guidance}\n\n— Oh! About 서비스 봇 안내` }).catch(() => {})); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    }
    return { result: r.result, bot: bot.id };
  }
  /** 읽지 못하는 글 안에서 불렀어요(callsIn): 실행하지 않고 같은 곳에 답해요. 한 글에서 여러 봇을 불렀어도 답은 한 번 */
  const told = new WeakSet();
  function unreadCall(conn, bot, ev, b) {
    const extUser = extUserOf(ev.sender);
    const ref = refOf(ev, conn);
    const r = x.connect.receive({ provider: 'gitlab', connection: conn, bot, kind: 'call', extUser, ref, fromBot: !!ev.sender?.bot, hidden: true });
    if (r.guidance && !told.has(b)) { told.add(b); track(x.connect.guide('gitlab', { connection: conn, bot, ref, extUser, text: r.guidance }).catch(() => {})); }
    return { result: r.result, bot: bot.id };
  }
  /** 받음 표시 👀(award emoji): 댓글이면 그 댓글, 새 MR·이슈 본문이면 그 MR·이슈 */
  async function react(conn, ev) {
    const t = { projectId: ev.projectId, project: ev.repo, noteable: ev.noteable, iid: ev.number };
    const path = ev.noteId ? `${notesPath(t)}/${ev.noteId}/award_emoji` : `/projects/${proj(t)}/${kindPath(t)}/${ev.number}/award_emoji`;
    await asConn(conn, 'POST', path, { name: 'eyes' });
  }

  async function onEvent(conn, evs, called) {
    const out = [];
    for (const t of x.connect.eventTriggers('gitlab', conn.id)) {
      if (called.has(t.bot_id)) continue; // 같은 글로 부른 봇은 부르기로만 한 번
      const bot = x.svc.s$.bot.get(t.bot_id);
      const k = bot && x.connect.connectorOf(bot.id, 'gitlab');
      const rule = json(t.events, {});
      const ids = bot ? ownerIds(bot.owner_id) : [];
      let hit = null;
      let last = 'event';
      for (const ev of evs) {
        const repo = bot && pickedName(k, atOf(ev).id, ev.repo);
        if (!repo) { last = 'project'; continue; }
        const own = !!ev.sender && ids.includes(ev.sender.id);
        const canAsk = !!ev.sender && x.connect.canAsk(bot, 'gitlab', extUserOf(ev.sender));
        const skip = ghRuleSkip(rule, { ...ev, repo }, { own, canAsk, ownerIds: ids }); // 규칙이 고른 프로젝트는 봇이 적어 둔 이름으로 견줘요
        if (!skip) { hit = ev; break; }
        last = skip;
      }
      if (!hit) {
        if (bot && ['own_action', 'public_unknown', 'bot_branch'].includes(last)) x.svc.audit(bot, 'ext_event', { source: 'gitlab', extId: clip(evs[0]?.thread, 100), detail: `filtered:${last}:${evs[0]?.event}` });
        out.push(last);
        continue;
      }
      if (await ownerReaches(conn, atOf(hit)) === false) {
        x.svc.audit(bot, 'ext_event', { source: 'gitlab', extId: clip(hit.thread, 100), detail: `filtered:no_access:${hit.event}` });
        out.push('no_access');
        continue;
      }
      const { text, rawText, rawL10n } = glEventText(hit);
      const extUser = extUserOf(hit.sender);
      const ref = refOf(hit, conn);
      const r = x.connect.receive({
        provider: 'gitlab', connection: conn, bot, triggerId: t.id, kind: 'event', extUser, ref, fromBot: !!hit.sender?.bot && hit.event === 'comment',
        payload: { source: 'gitlab', kind: 'event', event: hit.event, text, context: [], extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url }, rawText, rawL10n },
      });
      if (r.result === 'queued' && hit.isPr && hit.number) readMr(bot, conn.id, atOf(hit), hit.number);
      out.push(r.result);
    }
    return out;
  }

  function sweep(t) {
    if (!q) return;
    deliveries.purge(t - 7 * 24 * 3600e3);
    prs.purge(t - 7 * 24 * 3600e3);
    wait.sweep(t);
  }

  // ---------- 경로

  function connRowOut(c, locale) {
    const s = secretOf(c);
    const last = deliveries.last(c.id);
    return {
      id: c.id, host: c.label, baseUrl: c.base_url, account: c.ext_account, state: c.state, status: x.connect.connStatus(c, null, x.clock()), expiresAt: iso(c.expires_at),
      tokenKind: s?.tokenKind || '', scopes: s?.scopes || [], user: s?.user ? { username: s.user.username, name: s.user.name, bot: !!s.user.bot } : null,
      hooks: q.hooksOf.all(c.id).map((h) => hookOut(h, locale)), lastDeliveryAt: iso(last?.at ?? null), lastDeliveryStatus: last?.status ?? null, lastError: noteText(c.last_error, locale),
    };
  }
  const mineConn = (user, id) => {
    const c = connOf(Number(id));
    if (!c || c.owner_id !== user.id) throw new x.HttpError(404, 'no_connection', 'errors.no_connection_2');
    return c;
  };
  /** 이 봇이 요즘(7일) 그 연결에서 일한 MR → [{ id: 프로젝트 번호, name, number }] */
  function workedOn(bot, connId) {
    const out = new Map();
    for (const r of q.runsOfBot.all(bot.id, x.clock() - 7 * 24 * 3600e3)) {
      const ref = json(r.ext_ref, null);
      const t = ref?.target;
      if (ref?.connectionId !== connId || !t?.project || !t.iid || t.noteable !== 'mr') continue;
      const at = { id: String(t.projectId || pickedId(x.connect.connectorOf(bot.id, 'gitlab'), t.project)), name: t.project };
      out.set(`${at.id || at.name}!${t.iid}`, { ...at, number: Number(t.iid) });
    }
    return [...out.values()];
  }
  /** 그 가운데 지금 고른 프로젝트의 열린 MR. 뺀 프로젝트와 주인이 더는 닿지 않는 프로젝트의 제목은 보이지 않아요(봇을 부를 때와 같은 ownerReaches 로 봐요) */
  async function waitingOf(bot) {
    const k = x.connect.connectorOf(bot.id, 'gitlab');
    const conn = k ? connOf(k.connection_id) : null;
    if (!conn) return [];
    // 번호를 적기 전에 고른 것과 그때 적은 줄은 번호로 다시 읽어요
    for (const name of json(k.scopes, [])) { const id = pickedId(k, name); if (!id || prs.dropRepo(conn.id, { name })) fill(conn.id, { id, name }); }
    const reasonOf = (pr) => (pr?.state !== 'open' ? '' : pr.mergeable === 0 ? 'conflict' : pr.ci === 'pending' ? 'ci' : pr.ci === 'failed' ? 'ci_failed' : pr.review === 'requested' ? 'review' : '');
    const keyOf = (at) => at.id || at.name;
    const list = workedOn(bot, conn.id).filter((w) => pickedName(k, w.id, w.name) && reasonOf(prs.get(conn.id, w, w.number)));
    const repos = new Map(list.map((w) => [keyOf(w), w]));
    const can = await reachable([...repos.keys()], (key) => track(ownerReaches(conn, repos.get(key))), () => x.sendTo(bot.owner_id, { type: 'svc.connections' }));
    // 닿는지 묻는 사이 이름이나 번호를 새로 알았을 수 있어 줄을 다시 읽어요
    const mine = x.connect.connectorOf(bot.id, 'gitlab');
    return list.filter((w) => can.has(keyOf(w))).flatMap((w) => {
      const repo = pickedName(mine, w.id, w.name);
      const pr = repo && prs.get(conn.id, w, w.number);
      const reason = reasonOf(pr);
      return reason ? [{ provider: 'gitlab', repo, number: pr.number, title: pr.title, url: pr.url, reason, since: iso(reason.startsWith('ci') ? pr.ci_at : reason === 'conflict' ? pr.updated_at : pr.review_at) }] : [];
    }).slice(0, 20);
  }

  function routes(R) {
    return [
      R('GET', '/api/svc-connect/gitlab', (req) => {
        const user = x.person(req);
        return {
          usable: x.connect.serverInfo().usable, connections: q.connsOf.all(user.id).map((c) => connRowOut(c, req.locale)),
          linked: q.glIds.all(user.id).map((i) => ({ extId: i.ext_id, label: i.label })), hookEvents: GL_HOOK_EVENT_LABELS,
        };
      }),
      R('POST', '/api/svc-connect/gitlab', async (req, b) => {
        const user = x.writer(req);
        const info = x.connect.serverInfo();
        if (!info.usable) throw new x.HttpError(409, 'public_url_unusable', 'errors.public_url_unusable', undefined, { problemCode: info.problemCode, status: info.problemStatus });
        const saved = await saveConn(user, b);
        if (!saved) return { checked: true };
        const { id, linked } = saved;
        // 토큰을 바꿨으면 이 연결의 웹훅을 새 토큰으로 다시 봐요. 권한이 없어 못 만든 것도 이제 만들 수 있어요(손으로 만들어 받고 있는 것은 그대로)
        if (b.id != null) for (const h of q.hooksOf.all(id)) await ensureHook(x.connect.needConn(id), h.scope);
        const resumed = b.id == null ? await x.connect.readopt(id, { locale: req.locale }) : [];
        return { connection: connRowOut(x.connect.needConn(id), req.locale), linked: !!linked, ...(resumed.length ? { resumed } : {}) };
      }),
      R('POST', '/api/svc-connect/gitlab/link', async (req, b) => {
        const user = x.writer(req);
        const base = await baseOf(b.baseUrl);
        let token = String(b.token ?? '').trim();
        if (!tokenOk(token)) throw new x.HttpError(400, 'bad_token', 'errors.bad_token_2');
        try {
          const info = await checkToken(base, token);
          if (info.user.bot) throw new x.HttpError(400, 'gl_not_personal', 'errors.gl_not_personal');
          return { identity: linkOwner(base, info.user, user.id) };
        } finally { token = null; } // 확인에만 쓰고 버려요(서버에 남기지 않음)
      }),
      R('GET', '/api/svc-connect/gitlab/(\\d+)/projects', async (req, b, [id]) => {
        const user = x.person(req);
        const conn = mineConn(user, id);
        const qs = new URL(String(req.url), 'http://x').searchParams.get('q') || '';
        const search = clip(qs, 100);
        let list;
        try { list = await asConn(conn, 'GET', `/projects?membership=true&min_access_level=20&simple=true&per_page=50&order_by=last_activity_at${search ? `&search=${encodeURIComponent(search)}` : ''}`); } catch (e) {
          throw new x.HttpError(502, 'gl_projects_failed', e?.status === 401 ? 'errors.gl_projects_failed' : 'errors.gl_projects_failed_2');
        }
        return { projects: (Array.isArray(list) ? list : []).filter((p) => isGlProject(p?.path_with_namespace)).map((p) => ({ path: p.path_with_namespace, id: p.id, visibility: clip(p.visibility, 20) || 'private', url: clip(p.web_url, 300) })) };
      }),
      R('POST', '/api/svc-connect/gitlab/(\\d+)/hooks', async (req, b, [id]) => {
        const user = x.writer(req);
        const conn = mineConn(user, id);
        if (!isGlProject(b.project) || !stillSeen(conn.id, { id: names.idOf(conn.id, b.project), name: b.project })) throw new x.HttpError(400, 'bad_project', 'errors.bad_project_2');
        const h = await ensureHook(conn, b.project, req.locale);
        x.connect.needConn(conn.id);
        x.sendTo(user.id, { type: 'svc.connections' });
        return { hook: h, ...(h?.state === 'manual' ? { manual: manualOf(conn) } : {}) };
      }),
      R('POST', '/api/svc-connect/gitlab/(\\d+)/secret', async (req, b, [id]) => {
        const user = x.writer(req);
        const conn = mineConn(user, id);
        const s = secretOf(conn);
        const next = crypto.randomBytes(24).toString('base64url');
        x.connect.saveConnection({ id: conn.id, scope: 'user', ownerId: user.id, provider: 'gitlab', baseUrl: conn.base_url, extAccount: conn.ext_account, label: conn.label, state: conn.state, expiresAt: conn.expires_at,
          secret: { ...s, hookSecret: next, prevHookSecret: s.hookSecret, prevUntil: x.clock() + GL_PREV_SECRET_MS, hookSecretShown: true, hookSecretUntil: x.clock() + HOOK_SECRET_SHOW_MS } });
        const manual = [];
        for (const h of q.hooksOf.all(conn.id)) {
          if (h.hook_id) {
            try { await sendSecret(conn, h.ext_id, h.hook_id, s); continue; } catch (e) {
              // 옛 값으로는 10분 뒤부터 받지 못해요. 다음에 이 웹훅을 볼 때 새 값을 보내게 실패로 남겨요
              const t = x.clock();
              const note = refusedBy(e) ? noteValue('server.note.gitlab_hook_manual') : noteValue('server.note.hook_failed', { status: e?.status || 502 });
              const now = hookAt(conn.id, rowAt(conn.id, h));
              if (now?.hook_id === h.hook_id) q.putHook.run(conn.id, now.scope, now.ext_id, now.hook_id, 'failed', note, t, t);
            }
          }
          manual.push(h.scope);
        }
        x.connect.needConn(conn.id);
        return { rotated: true, manual, ...(manual.length ? { secret: next, url: hookUrl(conn.id) } : {}) };
      }),
      R('GET', '/api/svc-connect/gitlab/(\\d+)/deliveries', (req, b, [id]) => {
        const user = x.person(req);
        const conn = mineConn(user, id);
        return { deliveries: deliveries.list(conn.id, DELIVERIES_SHOWN) };
      }),
      R('GET', '/api/svc-bots/(\\d+)/gitlab', async (req, b, [id]) => {
        const user = x.person(req);
        const bot = x.svc.ownBot(user, id);
        const k = x.connect.connectorOf(bot.id, 'gitlab');
        const conn = k ? connOf(k.connection_id) : null;
        const hooks = conn ? json(k.scopes, []).map((p) => hookOut(hookAt(conn.id, { id: pickedId(k, p), name: p }), req.locale) || { project: p, state: 'none', error: '', lastEventAt: null }) : [];
        return {
          connections: q.connsOf.all(user.id).map((c) => connRowOut(c, req.locale)), connectionId: conn?.id ?? null, hooks, linked: q.glIds.all(user.id).length > 0, account: q.glIds.get(user.id)?.label || '',
          ...(conn && hooks.some((h) => h.state === 'manual') ? { manual: manualOf(conn) } : {}), waiting: await waitingOf(bot),
        };
      }),
    ];
  }

  return {
    id: 'gitlab', label: 'GitLab', scope: 'user', identity: 'oauth', triggers: true, outGapMs,
    how, cleanEvents: cleanGlRule, reply, guide, outKey, checkScopes, verifyScopes, afterScopes, picked, onDisconnect, onBotDeleted, forgetBot, leave, attach, routes, sweep,
    paths: { 'POST /hooks/gitlab/(\\d{1,12})': hook },
    /** 시험·실제 확인: 받은 뒤 처리 중인 일이 모두 끝날 때까지 */
    idle: async () => { while (pending.size) await Promise.all([...pending]); await wait.idle(); },
    /** 시험: 병합 가능 다시 보기를 기다리지 않고 지금 */
    recheckNow: (connId, repo, numbers) => recheck(connId, { id: names.idOf(connId, repo), name: repo }, numbers),
    close: () => { line.stop(); for (const t of timers) clearTimeout(t); timers.clear(); },
  };
}
