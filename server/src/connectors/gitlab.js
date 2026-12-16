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
//   POST   /api/svc-connect/gitlab { id?, baseUrl, token } 연결 더하기·토큰 바꾸기(GET /user·/personal_access_tokens/self 로 확인)
//   POST   /api/svc-connect/gitlab/link { baseUrl, token } 개인 토큰으로 내 GitLab 계정 잇기(토큰은 버림)
//   GET    /api/svc-connect/gitlab/:연결/projects?q=        고를 수 있는 프로젝트(그 토큰으로 닿는 것)
//   POST   /api/svc-connect/gitlab/:연결/hooks { project }  웹훅 다시 만들기(손으로 만든 뒤 확인·실패 뒤 다시)
//   POST   /api/svc-connect/gitlab/:연결/secret             웹훅 비밀 토큰 바꾸기(API 로 만든 웹훅은 고쳐 넣고, 옛 값은 10분 더 받음)
//   GET    /api/svc-connect/gitlab/:연결/deliveries         최근 전달 20개(이벤트·결과 코드만)
//   GET    /api/svc-bots/:id/gitlab                        { connections, hooks(고른 프로젝트의 웹훅 상태), manual(손으로 만들 때 주소·비밀 토큰), waiting(기다리는 MR) }
import { keyedError } from '../keyedError.mjs';
import crypto from 'node:crypto';
import { verify } from '../hookPresets/verify.mjs';
import { GL_HOOK_EVENTS, GL_HOOK_EVENT_LABELS, cleanGlRule, glCalls, glClassify, glConflictEvent, glEventText, glIsConflict, isGlProject } from '../hookPresets/gitlab.mjs';
import { ghRuleSkip } from '../hookPresets/github.mjs';
import { HOOK_SECRET_SHOW_MS, apiFetch, clip, createDeliveries, createWaitNotes, iso, json, readBody, refuse, revealHookSecret, send, shownOf } from './extShared.js';
import { createSafeFetch } from './safeFetch.js';
import { noteText, noteValue } from './connText.mjs';

export const GL_BODY_MAX = 5 * 1024 * 1024;
export const GL_SEEN_MS = 7 * 24 * 3600e3; // 전달 기록을 두는 기간(7일) 내내 같은 전달·본문을 걸러요(고정 토큰은 시각이 없어서)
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
  if (u.pathname.replace(/\/+$/, '')) throw keyedError('errors.gl_url_path');
  const web = u.origin;
  return { web, api: `${web}/api/v4`, host: u.host.toLowerCase() };
}
const tokenOk = (v) => typeof v === 'string' && /^[A-Za-z0-9_\-.:]{16,200}$/.test(v.trim());
/** 날짜(YYYY-MM-DD) → 그날 끝(UTC ms) */
const dayEnd = (d) => { const t = Date.parse(`${String(d || '').slice(0, 10)}T23:59:59Z`); return Number.isFinite(t) ? t : null; };

// allowLocal: 시험·개발용 가짜 GitLab(http·이 컴퓨터 주소)을 받아요(운영은 끔, ROOM_SVC_ALLOW_LOCAL=1). 끄면 https·바깥 주소만, 확인한 IP 로만 연결해요(safeFetch.js).
export function createGitlabProvider({ fetchImpl = globalThis.fetch, outGapMs = 300, recheckMs = [30e3, 120e3], waitAfterMs, contextNotes = 10, allowLocal = false } = {}) {
  const netFetch = createSafeFetch({ allowLocal, fetchImpl });
  let x = null;
  let q = null;
  let deliveries = null;
  const pending = new Set();
  const timers = new Set();
  let inflight = 0;
  const track = (p) => { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); return p; };
  const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); track(Promise.resolve().then(fn).catch(() => {})); }, ms); t.unref?.(); timers.add(t); };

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
    q = {
      connsOf: db.prepare("SELECT * FROM svc_connections WHERE owner_id = ? AND scope = 'user' AND provider = 'gitlab' ORDER BY id"),
      hooksOf: db.prepare("SELECT * FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ? ORDER BY scope"),
      hook: db.prepare("SELECT * FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ? AND scope = ?"),
      putHook: db.prepare(`INSERT INTO svc_ext_hooks (provider, connection_id, scope, ext_id, hook_id, state, error, created_at, updated_at) VALUES ('gitlab', ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider, connection_id, scope) DO UPDATE SET ext_id = excluded.ext_id, hook_id = excluded.hook_id, state = excluded.state, error = excluded.error, updated_at = excluded.updated_at`),
      hookEvent: db.prepare("UPDATE svc_ext_hooks SET last_event_at = ?, state = CASE WHEN state = 'manual' THEN 'ok' ELSE state END WHERE provider = 'gitlab' AND connection_id = ? AND scope = ?"),
      dropHook: db.prepare("DELETE FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ? AND scope = ?"),
      dropHooks: db.prepare("DELETE FROM svc_ext_hooks WHERE provider = 'gitlab' AND connection_id = ?"),
      scopesInUse: db.prepare("SELECT scopes FROM svc_bot_connectors WHERE provider = 'gitlab' AND connection_id = ?"),
      botsByHandle: db.prepare(`SELECT b.* FROM svc_bots b JOIN svc_bot_connectors c ON c.bot_id = b.id AND c.provider = 'gitlab'
        WHERE lower(b.handle) = ? AND b.deleted_at IS NULL AND c.connection_id = ?`),
      glIds: db.prepare("SELECT ext_id, label FROM ext_identities WHERE provider = 'gitlab' AND user_id = ? ORDER BY verified_at DESC"),
      runsOfBot: db.prepare("SELECT ext_ref FROM svc_bot_runs WHERE bot_id = ? AND source = 'gitlab' AND created_at > ? ORDER BY id DESC LIMIT 200"),
      pr: db.prepare('SELECT * FROM svc_gh_pr_state WHERE connection_id = ? AND repo = ? AND number = ?'),
      putPr: db.prepare(`INSERT INTO svc_gh_pr_state (connection_id, repo, number, installation_id, title, url, head_sha, head_ref, base_ref, private, state, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(connection_id, repo, number) DO UPDATE SET installation_id = excluded.installation_id, title = excluded.title,
        url = excluded.url, head_sha = excluded.head_sha, head_ref = excluded.head_ref, base_ref = excluded.base_ref, private = excluded.private, state = excluded.state, updated_at = excluded.updated_at`),
      prCi: db.prepare('UPDATE svc_gh_pr_state SET ci = ?, ci_at = ?, updated_at = ? WHERE connection_id = ? AND repo = ? AND number = ?'),
      prReview: db.prepare('UPDATE svc_gh_pr_state SET review = ?, review_at = ?, updated_at = ? WHERE connection_id = ? AND repo = ? AND number = ?'),
      prMergeable: db.prepare('UPDATE svc_gh_pr_state SET mergeable = ?, updated_at = ? WHERE connection_id = ? AND repo = ? AND number = ?'),
      openPrs: db.prepare("SELECT * FROM svc_gh_pr_state WHERE connection_id = ? AND repo = ? AND state = 'open' ORDER BY number DESC LIMIT 50"),
      dropPrs: db.prepare('DELETE FROM svc_gh_pr_state WHERE connection_id = ?'),
    };
  }

  /** GitLab API(연결 토큰). 401 이면 연결을 "다시 로그인 필요"로 */
  async function asConn(conn, method, path, body, s = secretOf(conn)) {
    if (!s?.token) throw keyedError('errors.gl_no_token', undefined, { status: 409 });
    try {
      return await apiFetch(netFetch, `${s.apiUrl}${path}`, { method, headers: { 'PRIVATE-TOKEN': s.token }, body, label: 'GitLab', clock: x.clock });
    } catch (e) {
      if (e?.status === 401) x.connect.setConnectionState(conn.id, 'needs_action', noteValue('server.note.gitlab_token_rejected'));
      throw e;
    }
  }
  const proj = (t) => encodeURIComponent(t.projectId ? String(t.projectId) : t.project);
  const kindPath = (t) => (t.noteable === 'mr' ? 'merge_requests' : 'issues');
  const notesPath = (t) => `/projects/${proj(t)}/${kindPath(t)}/${Number(t.iid)}/notes`;
  /** 개인 토큰(주인 이름)이면 머리말을 붙여요 */
  function headed(conn, botName, body) {
    const s = secretOf(conn);
    return s?.tokenKind === 'personal' ? `${glHeader(botName || '서비스 봇')}\n\n${body}` : body; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
  }
  const ownerIds = (userId) => q.glIds.all(userId).map((r) => r.ext_id);

  // ---------- 토큰 확인·연결

  /** 토큰으로 사용자·토큰 정보를 확인해요 → { user, tokenKind, scopes, expiresAt } */
  async function checkToken(base, token) {
    const call = (path) => apiFetch(netFetch, `${base.api}${path}`, { headers: { 'PRIVATE-TOKEN': token }, label: 'GitLab', clock: x.clock });
    let me;
    try { me = await call('/user'); } catch (e) {
      throw new x.HttpError(400, 'gl_token_check_failed', e?.status === 401 ? 'errors.gl_token_check_failed' : 'errors.gl_token_check_failed_2');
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
    return { id, info, linked };
  }

  // ---------- 웹훅(프로젝트마다)

  const hookUrl = (connId) => `${String(x.publicUrl || '').replace(/\/+$/, '')}/hooks/gitlab/${connId}`;
  const hookBody = (connId, secret) => ({
    url: hookUrl(connId), token: secret, enable_ssl_verification: true, ...Object.fromEntries(GL_HOOK_EVENTS.map((e) => [e, true])),
    confidential_issues_events: false, confidential_note_events: false, wiki_page_events: false,
  });
  /** 프로젝트에 웹훅을 만들어요(이미 만든 것이 그대로 있으면 둠). 권한이 없으면 manual → 상태 줄 */
  async function ensureHook(conn, project, locale) {
    const s = secretOf(conn);
    const t = x.clock();
    const cur = q.hook.get(conn.id, project);
    if (cur?.state === 'ok' && !cur.hook_id) return hookOut(cur, locale); // 손으로 만든 웹훅이 이미 받고 있음(겹쳐 만들지 않게)
    let projectId = cur?.ext_id || '';
    try {
      if (!projectId) projectId = String((await asConn(conn, 'GET', `/projects/${encodeURIComponent(project)}`, undefined, s))?.id || '');
      if (cur?.hook_id) {
        const have = await asConn(conn, 'GET', `/projects/${projectId}/hooks/${cur.hook_id}`, undefined, s).catch(() => null);
        if (have?.url === hookUrl(conn.id)) { q.putHook.run(conn.id, project, projectId, cur.hook_id, 'ok', '', t, t); return hookOut(q.hook.get(conn.id, project), locale); }
      }
      const r = await asConn(conn, 'POST', `/projects/${projectId}/hooks`, hookBody(conn.id, s.hookSecret), s);
      q.putHook.run(conn.id, project, projectId, String(r?.id || ''), 'ok', '', t, t);
    } catch (e) {
      const manual = [401, 403, 404].includes(e?.status) && !!projectId;
      q.putHook.run(conn.id, project, projectId, '', manual ? 'manual' : 'failed', noteValue(manual ? 'server.note.gitlab_hook_manual' : e?.status ? 'server.note.hook_failed' : 'server.note.hook_failed_conn', manual || !e?.status ? undefined : { status: e.status }), t, t);
    }
    return hookOut(q.hook.get(conn.id, project), locale);
  }
  async function dropHook(conn, project, s = secretOf(conn)) {
    const h = q.hook.get(conn.id, project);
    if (!h) return;
    q.dropHook.run(conn.id, project);
    if (h.hook_id && h.ext_id && s?.token) await apiFetch(netFetch, `${s.apiUrl}/projects/${h.ext_id}/hooks/${h.hook_id}`, { method: 'DELETE', headers: { 'PRIVATE-TOKEN': s.token }, label: 'GitLab', clock: x.clock }).catch(() => {});
  }
  const hookOut = (h, locale) => (h ? { project: h.scope, state: h.state, error: noteText(h.error, locale), lastEventAt: iso(h.last_event_at), createdAt: iso(h.created_at) } : null);
  /** 이 연결을 쓰는 봇들이 고른 프로젝트 모두 */
  const inUse = (connId) => new Set(q.scopesInUse.all(connId).flatMap((r) => json(r.scopes, [])));
  // 받기 비밀 토큰은 처음 보여 줄 때부터 10분만 보여요(그 뒤로는 secretHidden, 다시 보려면 POST …/secret 로 새로 만듦. 보안 검토 14번)
  const manualOf = (conn) => {
    const s = secretOf(conn);
    const show = revealHookSecret(x, conn, s);
    return { url: hookUrl(conn.id), secret: show ? s.hookSecret : '', secretHidden: !show, connectionId: conn.id, events: GL_HOOK_EVENT_LABELS };
  };

  // ---------- 공급자 모양(svcConnect.js)

  const how = (bot, conn, t) => [t('server.how.prefixed', { prefix: '/ohabout', handle: bot.handle }), t('server.how.mention', { handle: bot.handle }), t('server.how.label', { handle: bot.handle })];
  function status(bot, k, conn) {
    if (!conn) return '';
    const scopes = json(k.scopes, []);
    if (scopes.some((p) => q.hook.get(conn.id, p)?.state === 'failed')) return 'relogin';
    return '';
  }
  function checkScopes({ scopes }) {
    const bad = scopes.find((p) => !isGlProject(p));
    if (bad) throw new x.HttpError(400, 'bad_project', 'errors.bad_project', undefined, { clip: clip(bad, 100) });
  }
  /** 저장 전에 그 토큰으로 프로젝트에 닿는지 봐요 */
  async function verifyScopes({ scopes, connection }) {
    checkScopes({ scopes });
    for (const p of scopes.slice(0, 50)) {
      try { await asConn(connection, 'GET', `/projects/${encodeURIComponent(p)}`); } catch (e) {
        throw new x.HttpError(400, 'gl_project_unreachable', e?.status === 404 || e?.status === 403 ? 'errors.gl_project_unreachable' : 'errors.gl_project_unreachable_2', undefined, { clip: clip(p, 100) });
      }
    }
    return true;
  }
  /** 저장 뒤: 새로 고른 프로젝트에 웹훅을 만들고, 아무 봇도 안 쓰는 프로젝트의 웹훅은 지워요 */
  async function afterScopes({ connection, scopes, prevScopes, prevConnectionId, locale }) {
    const hooks = [];
    if (connection && connection.provider === 'gitlab') for (const p of scopes) hooks.push(await ensureHook(connection, p, locale));
    const used = connection ? inUse(connection.id) : new Set();
    const oldConn = prevConnectionId && prevConnectionId !== connection?.id ? connOf(prevConnectionId) : connection;
    const oldUsed = oldConn ? inUse(oldConn.id) : new Set();
    for (const p of prevScopes) if (oldConn && !(oldConn.id === connection?.id ? used : oldUsed).has(p)) await dropHook(oldConn, p);
    return { hooks, ...(hooks.some((h) => h?.state === 'manual') ? { manual: manualOf(connection) } : {}) };
  }
  const outKey = (ref) => `conn:${ref?.connectionId || ''}`;

  async function reply({ connection, ref, body, botName, runId }) {
    const conn = connOf(connection?.id);
    const t = ref?.target || {};
    if (!conn || !t.iid || !['mr', 'issue'].includes(t.noteable)) throw keyedError('errors.gl_no_target', undefined, { status: 409 });
    const text = headed(conn, botName, body);
    const waitPost = wait.waitPostOf(runId);
    let r;
    let postId;
    if (waitPost) { r = await asConn(conn, 'PUT', `${notesPath(t)}/${waitPost.replace(/^n/, '')}`, { body: text }); postId = waitPost; }
    else if (t.discussionId) { r = await asConn(conn, 'POST', `/projects/${proj(t)}/${kindPath(t)}/${Number(t.iid)}/discussions/${encodeURIComponent(t.discussionId)}/notes`, { body: text }); postId = `n${r?.id}`; }
    else { r = await asConn(conn, 'POST', notesPath(t), { body: text }); postId = `n${r?.id}`; }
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
    const s = secrets?.connection;
    const hooks = q.hooksOf.all(id);
    q.dropHooks.run(id); deliveries.dropConn(id); q.dropPrs.run(id); wait.dropConn(id);
    for (const h of hooks) {
      if (h.hook_id && h.ext_id && s?.token) await apiFetch(netFetch, `${s.apiUrl}/projects/${h.ext_id}/hooks/${h.hook_id}`, { method: 'DELETE', headers: { 'PRIVATE-TOKEN': s.token }, label: 'GitLab', clock: x.clock }).catch(() => {});
    }
  }
  /** 봇을 지우거나 봇에서 GitLab 을 빼면: 다른 봇이 안 쓰는 프로젝트의 웹훅을 지워요(결정 31) */
  async function onBotDeleted({ botId, connector }) {
    wait.dropBot(botId);
    const conn = connOf(connector?.connectionId);
    if (!conn) return;
    const used = inUse(conn.id);
    for (const p of connector.scopes || []) if (!used.has(p)) await dropHook(conn, p);
  }

  // ---------- 받기

  async function hook(req, res, [connIdText]) {
    const conn = connOf(Number(connIdText));
    // 없는 연결은 본문을 읽지 않고 서명이 틀린 것과 같은 401(보안 검토 7번)
    if (!conn) { res.setHeader('Connection', 'close'); return refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (Number(req.headers['content-length']) > GL_BODY_MAX) { res.setHeader('Connection', 'close'); return refuse(res, 413, 'too_large', '본문이 너무 커요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (inflight >= INFLIGHT_MAX) return refuse(res, 503, 'busy', '잠시 뒤에 다시 보내 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    inflight += 1;
    let body;
    try { body = await readBody(req, GL_BODY_MAX); } finally { inflight -= 1; }
    if (body === null) { res.setHeader('Connection', 'close'); return refuse(res, 413, 'too_large', '본문이 너무 커요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    try {
      const s = secretOf(conn);
      const t = x.clock();
      const secrets = [s?.hookSecret, s?.prevHookSecret && s.prevUntil > t ? s.prevHookSecret : ''].filter(Boolean);
      let ok = false;
      for (const secret of secrets) if (await verify({ source: 'gitlab', secret }, req.headers, body, t)) { ok = true; break; }
      if (!ok) return refuse(res, 401, 'bad_token', '비밀 토큰이 맞지 않아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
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
    const repo = String(b?.project?.path_with_namespace || '');
    if (isGlProject(repo)) q.hookEvent.run(x.clock(), conn.id, repo);
    const evs = glClassify(b, { host: s.host });
    const sender = evs[0]?.sender || null;
    // 고리 막기 1: 우리 봇 사용자(프로젝트·그룹 토큰)가 쓴 글·한 일, 개인 토큰이면 머리말 붙은 내 글
    const note = b?.object_kind === 'note' ? String(b.object_attributes?.note || '') : '';
    const fromToken = !!sender && sender.id === `${s.host}/${s.user?.id}`;
    if (fromToken && (s.tokenKind !== 'personal' || HEADER_RE.test(note))) { trackMr(conn, s, b, evs); return 'own'; }
    trackMr(conn, s, b, evs);
    const results = [];
    const called = new Set();
    for (const c of glCalls(b)) {
      const r = await onCall(conn, s, b, evs, c);
      if (r.bot) called.add(r.bot);
      results.push(`call:${r.result}`);
    }
    if (evs.length) for (const r of onEvent(conn, evs, called)) results.push(`event:${r}`);
    for (const ev of conflictsOf(conn, b, evs)) for (const r of onEvent(conn, [ev], called)) results.push(`event:${r}`);
    return results.join(',') || (evs.length ? `${evs[0].event}:none` : `${clip(b?.object_kind, 30) || 'unknown'}:skip`);
  }

  /** MR 상태(기다리는 까닭)·대상 브랜치 push 때 열린 MR 병합 가능 다시 보기 */
  function trackMr(conn, s, b, evs) {
    const repo = String(b?.project?.path_with_namespace || '');
    if (!isGlProject(repo)) return;
    const t = x.clock();
    const a = b.object_attributes || {};
    const priv = evs[0]?.private === false ? 0 : 1;
    if (b.object_kind === 'merge_request' && Number.isSafeInteger(a.iid)) {
      const state = a.state === 'merged' || a.action === 'merge' ? 'merged' : a.state === 'closed' || a.action === 'close' ? 'closed' : 'open';
      q.putPr.run(conn.id, repo, a.iid, null, clip(a.title, 200), clip(a.url, 300), clip(a.last_commit?.id, 64), clip(a.source_branch, 200), clip(a.target_branch, 200), priv, state, t);
      if (a.action === 'open' || a.action === 'reopen' || (a.action === 'update' && a.oldrev)) q.prCi.run('pending', t, t, conn.id, repo, a.iid);
      if (a.action === 'approved' || a.action === 'approval') q.prReview.run('approved', t, t, conn.id, repo, a.iid);
      if (evs.some((e) => e.event === 'pr.review_requested')) q.prReview.run('requested', t, t, conn.id, repo, a.iid);
      return;
    }
    if (b.object_kind === 'pipeline' && Number.isSafeInteger(b.merge_request?.iid) && q.pr.get(conn.id, repo, b.merge_request.iid)) {
      const st = String(a.status || '');
      const ci = st === 'failed' ? 'failed' : st === 'success' ? 'passed' : ['pending', 'running', 'created', 'waiting_for_resource', 'preparing'].includes(st) ? 'pending' : '';
      if (ci) q.prCi.run(ci, t, t, conn.id, repo, b.merge_request.iid);
      return;
    }
    if (b.object_kind === 'push' && b.ref === `refs/heads/${b.project?.default_branch}` && !/^0+$/.test(String(b.after || ''))) {
      const open = q.openPrs.all(conn.id, repo).map((p) => p.number);
      if (open.length) for (const ms of recheckMs) later(ms, () => recheck(conn.id, repo, open, b.project?.id));
    }
  }
  /** MR 갱신이 충돌을 알리면(없음 → 있음일 때만) pr.conflict */
  function conflictsOf(conn, b, evs) {
    if (b?.object_kind !== 'merge_request') return [];
    const a = b.object_attributes || {};
    const repo = String(b.project?.path_with_namespace || '');
    const row = Number.isSafeInteger(a.iid) ? q.pr.get(conn.id, repo, a.iid) : null;
    if (!row || row.state !== 'open') return [];
    const status = a.detailed_merge_status || a.merge_status;
    if (!status || ['checking', 'unchecked', 'preparing', 'approvals_syncing'].includes(String(status))) return [];
    const now = glIsConflict(status) ? 0 : 1;
    q.prMergeable.run(now, x.clock(), conn.id, repo, a.iid);
    if (row.mergeable === 0 || now !== 0) return [];
    return [glConflictEvent({ repo, number: a.iid, title: a.title, url: a.url, isPrivate: evs[0]?.private !== false, branch: a.source_branch, baseBranch: a.target_branch, projectId: b.project?.id ?? null })];
  }
  async function recheck(connId, repo, numbers, projectId) {
    const conn = connOf(connId);
    if (!conn) return [];
    const out = [];
    for (const n of numbers.slice(0, 50)) {
      const row = q.pr.get(conn.id, repo, n);
      if (!row || row.state !== 'open') continue;
      let mr;
      try { mr = await asConn(conn, 'GET', `/projects/${encodeURIComponent(projectId ? String(projectId) : repo)}/merge_requests/${n}`); } catch { continue; }
      const status = mr?.detailed_merge_status || mr?.merge_status;
      if (!status || ['checking', 'unchecked', 'preparing'].includes(String(status))) continue;
      const now = glIsConflict(status) ? 0 : 1;
      q.prMergeable.run(now, x.clock(), conn.id, repo, n);
      if (row.mergeable !== 0 && now === 0) {
        out.push(...onEvent(conn, [glConflictEvent({ repo, number: n, title: mr.title || row.title, url: mr.web_url || row.url, isPrivate: !!row.private, branch: row.head_ref, baseBranch: row.base_ref, projectId })], new Set()));
      }
    }
    return out;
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
    } catch { return []; }
  }

  async function onCall(conn, s, b, evs, c) {
    const ev = evs.find((e) => e.number && e.noteable) || null;
    if (!ev) return { result: 'no_thread' };
    const bot = q.botsByHandle.get(c.handle, conn.id);
    if (!bot) return { result: 'no_bot' };
    const k = x.connect.connectorOf(bot.id, 'gitlab');
    if (!json(k?.scopes, []).includes(ev.repo)) {
      x.svc.audit(bot, 'ext_event', { source: 'gitlab', extId: clip(ev.thread, 100), detail: 'ignored:project' });
      return { result: 'project', bot: bot.id };
    }
    const desc = ev.noteable === 'mr' ? b.merge_request?.description ?? b.object_attributes?.description : b.issue?.description ?? b.object_attributes?.description;
    const context = [
      ev.title ? { author: '?', text: `${ev.isPr ? 'MR' : '이슈'} 제목: ${ev.title}${b.object_kind === 'note' && desc ? `\n\n${String(desc).slice(0, 4000)}` : ''}` } : null, // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
      ...(b.object_kind === 'note' ? await contextOf(conn, ev) : []),
    ].filter(Boolean);
    const extUser = extUserOf(ev.sender);
    const ref = refOf(ev, conn);
    const text = c.how === 'label' ? `라벨 ohabout:${c.handle} 을 붙여 불렀어요.` : c.ask || ev.text || ''; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    const r = x.connect.receive({
      provider: 'gitlab', connection: conn, bot, kind: 'call', extUser, ref, depth: ev.sender?.bot ? 1 : 0, fromBot: !!ev.sender?.bot,
      payload: { source: 'gitlab', kind: 'call', event: c.how === 'label' ? 'label.bot' : 'mention', text, context, extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url } },
    });
    if (r.result === 'queued') {
      wait.add(r.runId, bot.id, conn.id, { ...ref.target, botName: bot.name });
      track(react(conn, ev).catch(() => {}));
    } else if (r.result === 'asked' && r.guidance) {
      track(x.connect.guide('gitlab', { connection: conn, bot, ref, extUser, text: `${r.guidance}\n\n— Oh! About 서비스 봇 안내` }).catch(() => {})); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    }
    return { result: r.result, bot: bot.id };
  }
  /** 받음 표시 👀(award emoji): 댓글이면 그 댓글, 새 MR·이슈 본문이면 그 MR·이슈 */
  async function react(conn, ev) {
    const t = { projectId: ev.projectId, project: ev.repo, noteable: ev.noteable, iid: ev.number };
    const path = ev.noteId ? `${notesPath(t)}/${ev.noteId}/award_emoji` : `/projects/${proj(t)}/${kindPath(t)}/${ev.number}/award_emoji`;
    await asConn(conn, 'POST', path, { name: 'eyes' });
  }

  function onEvent(conn, evs, called) {
    const out = [];
    for (const t of x.connect.eventTriggers('gitlab', conn.id)) {
      if (called.has(t.bot_id)) continue; // 같은 글로 부른 봇은 부르기로만 한 번
      const bot = x.svc.s$.bot.get(t.bot_id);
      const k = bot && x.connect.connectorOf(bot.id, 'gitlab');
      const scopes = json(k?.scopes, []);
      const rule = json(t.events, {});
      const ids = bot ? ownerIds(bot.owner_id) : [];
      let hit = null;
      let last = 'event';
      for (const ev of evs) {
        if (!bot || !scopes.includes(ev.repo)) { last = 'project'; continue; }
        const own = !!ev.sender && ids.includes(ev.sender.id);
        const canAsk = !!ev.sender && x.connect.canAsk(bot, 'gitlab', extUserOf(ev.sender));
        const skip = ghRuleSkip(rule, ev, { own, canAsk, ownerIds: ids });
        if (!skip) { hit = ev; break; }
        last = skip;
      }
      if (!hit) {
        if (bot && ['own_action', 'public_unknown', 'bot_branch'].includes(last)) x.svc.audit(bot, 'ext_event', { source: 'gitlab', extId: clip(evs[0]?.thread, 100), detail: `filtered:${last}:${evs[0]?.event}` });
        out.push(last);
        continue;
      }
      const { text, rawText, rawL10n } = glEventText(hit);
      const extUser = extUserOf(hit.sender);
      const ref = refOf(hit, conn);
      const r = x.connect.receive({
        provider: 'gitlab', connection: conn, bot, triggerId: t.id, kind: 'event', extUser, ref, fromBot: !!hit.sender?.bot && hit.event === 'comment',
        payload: { source: 'gitlab', kind: 'event', event: hit.event, text, context: [], extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url }, rawText, rawL10n },
      });
      out.push(r.result);
    }
    return out;
  }

  function sweep(t) {
    if (!q) return;
    deliveries.purge(t - 7 * 24 * 3600e3);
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
  function waitingOf(bot) {
    const threads = new Map();
    for (const r of q.runsOfBot.all(bot.id, x.clock() - 7 * 24 * 3600e3)) { const ref = json(r.ext_ref, null); if (ref?.thread && ref.connectionId) threads.set(ref.thread, ref.connectionId); }
    const out = [];
    for (const [th, connId] of threads) {
      const m = /^gitlab:(.+)!(\d+)$/.exec(th);
      const pr = m && q.pr.get(connId, m[1], Number(m[2]));
      if (!pr || pr.state !== 'open') continue;
      const reason = pr.mergeable === 0 ? 'conflict' : pr.ci === 'pending' ? 'ci' : pr.ci === 'failed' ? 'ci_failed' : pr.review === 'requested' ? 'review' : '';
      if (reason) out.push({ provider: 'gitlab', repo: pr.repo, number: pr.number, title: pr.title, url: pr.url, reason, since: iso(reason.startsWith('ci') ? pr.ci_at : reason === 'conflict' ? pr.updated_at : pr.review_at) });
    }
    return out.slice(0, 20);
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
        const { id, linked } = await saveConn(user, b);
        // 토큰을 바꿨으면 이 연결의 웹훅이 새 토큰으로도 닿는지 다시 봐요(손으로 만든 것은 그대로)
        if (b.id != null) for (const h of q.hooksOf.all(id)) if (h.state !== 'manual') await ensureHook(connOf(id), h.scope);
        return { connection: connRowOut(connOf(id), req.locale), linked: !!linked };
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
        if (!isGlProject(b.project) || !inUse(conn.id).has(b.project)) throw new x.HttpError(400, 'bad_project', 'errors.bad_project_2');
        const h = await ensureHook(conn, b.project, req.locale);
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
          if (h.state === 'ok' && h.hook_id) { try { await asConn(conn, 'PUT', `/projects/${h.ext_id}/hooks/${h.hook_id}`, hookBody(conn.id, next)); continue; } catch {} }
          manual.push(h.scope);
        }
        return { rotated: true, manual, ...(manual.length ? { secret: next, url: hookUrl(conn.id) } : {}) };
      }),
      R('GET', '/api/svc-connect/gitlab/(\\d+)/deliveries', (req, b, [id]) => {
        const user = x.person(req);
        const conn = mineConn(user, id);
        return { deliveries: deliveries.list(conn.id, DELIVERIES_SHOWN) };
      }),
      R('GET', '/api/svc-bots/(\\d+)/gitlab', (req, b, [id]) => {
        const user = x.person(req);
        const bot = x.svc.ownBot(user, id);
        const k = x.connect.connectorOf(bot.id, 'gitlab');
        const conn = k ? connOf(k.connection_id) : null;
        const hooks = conn ? json(k.scopes, []).map((p) => hookOut(q.hook.get(conn.id, p), req.locale) || { project: p, state: 'none', error: '', lastEventAt: null }) : [];
        return {
          connections: q.connsOf.all(user.id).map((c) => connRowOut(c, req.locale)), connectionId: conn?.id ?? null, hooks, linked: q.glIds.all(user.id).length > 0, account: q.glIds.get(user.id)?.label || '',
          ...(conn && hooks.some((h) => h.state === 'manual') ? { manual: manualOf(conn) } : {}), waiting: waitingOf(bot),
        };
      }),
    ];
  }

  return {
    id: 'gitlab', label: 'GitLab', scope: 'user', identity: 'oauth', triggers: true, outGapMs,
    how, cleanEvents: cleanGlRule, reply, guide, outKey, status, checkScopes, verifyScopes, afterScopes, onDisconnect, onBotDeleted, attach, routes, sweep,
    paths: { 'POST /hooks/gitlab/(\\d{1,12})': hook },
    /** 시험·실제 확인: 받은 뒤 처리 중인 일이 모두 끝날 때까지 */
    idle: async () => { while (pending.size) await Promise.all([...pending]); await wait.idle(); },
    /** 시험: 병합 가능 다시 보기를 기다리지 않고 지금 */
    recheckNow: (connId, repo, numbers, projectId) => recheck(connId, repo, numbers, projectId),
    close: () => { for (const t of timers) clearTimeout(t); timers.clear(); },
  };
}
