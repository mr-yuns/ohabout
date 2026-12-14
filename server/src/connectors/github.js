// 서비스 봇 GitHub 연결(서비스 봇 설계안 4.2·4.3 GitHub·4.4·6.2.1·6.4·7.9, 9절 PR 9, 결정 15·16·23·37).
// 서버마다 ohabout GitHub 앱 하나(scope server 연결)를 관리자가 만들고(매니페스트 흐름 또는 앱 번호·개인 키·웹훅 비밀값 손 입력),
// 사람마다 앱을 자기 저장소·조직에 설치하고, 봇마다 저장소를 골라 켜요. 공통 바탕(svcConnect.js)에 꽂는 공급자 모듈이에요.
//
// 받기  POST /hooks/github-app(로그인 없음): X-Hub-Signature-256 확인 → X-GitHub-Delivery·본문 지문 24시간 중복 거르기 → 202(10초 안) → 메모리에서
//       설치 바뀜·PR 상태(svc_gh_pr_state)·고리 막기 1(우리 앱 글) → 부르기(`@슬러그 핸들`·라벨 `ohabout:핸들`) → 이벤트 규칙(4.2, 내 행동·공개 저장소 거르기)
//       → svcConnect.receive(봉해 대기열). 부르기가 들어가면 부른 글에 👀, 실행 Mac 이 1분 안에 받지 않으면 "기다려요" 답(시작·끝·만료에 고쳐 씀).
//       목록 밖 사람이면 같은 이슈·PR 에 공개 안내 답(결정 21).
// 답    svcConnect.replyRun 이 reply 를 불러요: 그 저장소·Issues/Pull requests 쓰기로 좁힌 설치 토큰(1시간, 끝나기 5분 전까지 다시 씀)으로 댓글.
//       리뷰 댓글에서 부르면 같은 리뷰 스레드 답글. 토큰은 Mac·에이전트에 건네지 않아요.
// 병합 충돌 기본 브랜치 push·PR synchronize 때 열린 PR 의 mergeable 을 30초·2분에 다시 보고(GitHub 가 늦게 계산), 없음 → 있음일 때만 pr.conflict.
//
// API(사람 계정. 관리자 표시는 서버 관리자만)
//   GET    /api/svc-connect/github                    { app(관리자: 번호·설치 수·마지막 전달), usable, installs(내 것), pending(조직 승인 대기), linked(내 GitHub 계정) }
//   POST   /api/svc-connect/github/manifest           (관리자) { name, public?, baseUrl?(GHES), org? } → { url }  브라우저로 열 주소(매니페스트를 GitHub 로 보내는 쪽)
//   POST   /api/svc-connect/github/app                (관리자) { appId, slug, privateKey, webhookSecret, clientId, clientSecret, baseUrl? }  손으로 입력(앱 번호로 확인)
//   POST   /api/svc-connect/github/app/key            (관리자) { privateKey }  개인 키 바꾸기(GitHub 에서 새로 만든 키, 앱 번호로 확인)
//   POST   /api/svc-connect/github/app/webhook-secret (관리자) 웹훅 비밀값 바꾸기(서버가 만들어 GitHub 앱 설정에 넣음, 옛 값은 10분 더 받음)
//   GET    /api/svc-connect/github/deliveries         (관리자) 최근 전달 20개(시각·이벤트·결과 코드)
//   POST   /api/svc-connect/github/link               → { url }  GitHub 로그인(앱 사용자 인증)으로 내 계정 잇기 + 내가 쓸 수 있는 설치 가져오기
//   POST   /api/svc-connect/github/install { botId? } → { url }  설치 화면(저장소 고르기). 돌아오면 같은 일을 해요
//   DELETE /api/svc-connect/github/installs/:id       이 설치를 ohabout 에서 잊기(GitHub 쪽 앱 제거는 GitHub 에서)
//   GET    /api/svc-bots/:id/github                   { app, repos(고를 수 있는 저장소), pending, linked, waiting(기다리는 PR: CI·리뷰·충돌) }
// 브라우저 쪽(로그인 없음, state 한 번 쓰기 1시간): GET /o/github/manifest/:state · /o/github/created · /o/github/callback
//   · /o/github/start/:state: 잇기·설치의 첫 주소(link·install 이 돌려주는 url). 이 브라우저에 쿠키를 심고 "어느 ohabout 계정에 잇는지"를 보여 준 뒤
//     [계속]으로 GitHub 에 가요. callback 은 그 쿠키가 있어야 받아요(보안 검토 2번, oauthStart.js).
import { keyedError } from '../keyedError.mjs';
import { createFairSlots } from '../fairSlots.js';
import { createSafeFetch } from './safeFetch.js';
import { standalonePage } from '../ohabout-site/standalone.mjs';
import { errorText, flowLocale, tOf, withHtml } from './connText.mjs';
import crypto from 'node:crypto';
import { verify } from '../hookPresets/verify.mjs';
import { clearStartCookie, newStartCookie, startCookieOk, startPage } from './oauthStart.js';
import { GH_PERMISSIONS, GH_SUBSCRIBE, cleanGhRule, ghCalls, ghClassify, ghConflictEvent, ghEventText, ghRuleSkip, isGhRepo } from '../hookPresets/github.mjs';

export const GH_BODY_MAX = 5 * 1024 * 1024; // GitHub 웹훅은 25MB 까지지만 서비스 봇에 쓸 것은 5MB 안
export const GH_SEEN_MS = 7 * 24 * 3600e3; // 전달 기록을 두는 기간(sweep 이 7일 뒤 지움) 내내 같은 전달·본문을 걸러요(서명에 시각이 없어 하루 뒤 재전송을 막으려고)
export const GH_STATE_MS = 3600e3;
export const GH_REACH_MS = 5 * 60e3; // 주인이 저장소에 닿는지 다시 물은 답을 기억하는 시간(fix-review 11)
export const GH_WAIT_AFTER_MS = 60e3; // 부른 뒤 이만큼 실행 Mac 이 받지 않으면 "기다려요" 답
export const GH_TOKEN_EARLY_MS = 5 * 60e3; // 설치 토큰은 끝나기 5분 전까지 다시 써요
export const GH_PREV_SECRET_MS = 10 * 60e3; // 웹훅 비밀값을 바꾼 뒤 옛 값도 받는 시간
const DELIVERIES_SHOWN = 20;
const STATE_RE = /^[A-Za-z0-9_-]{43}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
const ORG_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const INFLIGHT_MAX = 16; // 본문을 받는 중인 요청 수(모든 IP 합). 차면 받는 중인 것이 없는 IP 묶음만 더 받아요(INFLIGHT_HARD 까지, fairSlots.js)
const INFLIGHT_HARD = 64; // 그래도 넘지 않는 상한(본문 1MB 씩이라 메모리 상한)

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const json = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const html = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const newState = () => crypto.randomBytes(32).toString('base64url');

/** GitHub 앱 JWT(RS256, 9분): 설치 토큰·앱 정보·웹훅 설정에 써요 */
export function appJwt(appId, pem, now = Date.now()) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const sec = Math.floor(now / 1000);
  const data = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: sec - 60, exp: sec + 540, iss: String(appId) })}`;
  return `${data}.${crypto.sign('RSA-SHA256', Buffer.from(data), pem).toString('base64url')}`;
}

/** 웹 주소(github.com 또는 GHES) → API 주소. http·이 컴퓨터 주소는 allowLocal(시험·개발용 가짜 GitHub)일 때만 받아요. */
export function ghBase(raw, { allowLocal = false } = {}) {
  const text = String(raw || '').trim() || 'https://github.com';
  let u;
  try { u = new URL(text); } catch { throw keyedError('errors.gh_url_invalid'); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(allowLocal && u.protocol === 'http:' && local)) throw keyedError('errors.gh_url_https');
  const web = u.origin;
  return { web, api: u.hostname === 'github.com' ? 'https://api.github.com' : `${web}/api/v3` };
}

// 끝나는 쪽 화면: 글은 사전 server.conn.<name>.title·text(자리 값 params), 언어는 시작할 때 줄에 적어 둔 것(flowLocale). text 를 주면 그 글을 본문으로.
function page(locale, name, { tone = 'ok', params, text } = {}) {
  const t = tOf(locale);
  const title = t(`server.conn.${name}.title`, params);
  return standalonePage({
    title, kind: tone, glyph: tone === 'bad' ? 'alert' : 'check', lang: locale,
    body: `<h1>${html(title)}</h1><p>${html(text ?? t(`server.conn.${name}.text`, params))}</p><p class="small">${html(t('server.conn.page.closeNote'))}</p>`,
  });
}
const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
// 매니페스트 쪽: 폼을 GitHub 로 보내는 스크립트 하나(내용과 상관없이 같은 글이라 해시로 허용)
const SUBMIT_SCRIPT = "document.getElementById('f').submit();";
const SUBMIT_HASH = crypto.createHash('sha256').update(SUBMIT_SCRIPT).digest('base64');

// allowLocal: 시험·개발용 가짜 GitHub(http·이 컴퓨터 주소)를 받아요(운영은 끔, ROOM_SVC_ALLOW_LOCAL=1). 끄면 https·바깥 주소만, 확인한 IP 로만 연결하고
// 리다이렉트는 따라가지 않아요(safeFetch.js). GHES 주소는 관리자가 넣으므로 서버 안쪽(메타데이터 주소 등)으로 부르지 못하게 막아요.
export function createGithubProvider({ fetchImpl = globalThis.fetch, outGapMs = 750, recheckMs = [30e3, 120e3], waitAfterMs = GH_WAIT_AFTER_MS, contextComments = 10, reachMs = GH_REACH_MS, allowLocal = false } = {}) {
  const netFetch = createSafeFetch({ allowLocal, fetchImpl });
  let x = null; // attach 로 받은 서버 쪽(db·clock·svc·connect …)
  let q = null;
  const tokens = new Map(); // `${연결}:${설치}:${저장소}:${쓰기}` → { token, exp }
  const reach = new Map(); // `${연결}:${주인}:${저장소}` → { ok, at } 주인이 지금도 그 저장소에 닿는지(설치 토큰으로 다시 확인, reachMs 동안 기억)
  const pending = new Set(); // 받은 뒤 처리 중인 일(시험이 기다림)
  const timers = new Set();
  const slots = createFairSlots({ soft: INFLIGHT_MAX, hard: INFLIGHT_HARD }); // IP 묶음(server.js ipGroup, req.hookIp)마다 공평하게
  const track = (p) => { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); return p; };
  const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); track(Promise.resolve().then(fn).catch(() => {})); }, ms); t.unref?.(); timers.add(t); };

  // ---------- 바탕

  function attach(ctx) {
    x = ctx;
    const { db } = ctx;
    q = {
      app: db.prepare("SELECT * FROM svc_connections WHERE scope = 'server' AND provider = 'github' ORDER BY id DESC LIMIT 1"),
      installsOf: db.prepare('SELECT * FROM svc_gh_installs WHERE connection_id = ? AND user_id = ? ORDER BY account'),
      installRows: db.prepare('SELECT * FROM svc_gh_installs WHERE connection_id = ? AND installation_id = ?'),
      installCount: db.prepare('SELECT COUNT(DISTINCT installation_id) AS n FROM svc_gh_installs WHERE connection_id = ?'),
      putInstall: db.prepare(`INSERT INTO svc_gh_installs (connection_id, installation_id, user_id, account, account_type, account_id, repo_selection, repos, suspended, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(connection_id, installation_id, user_id) DO UPDATE SET account = excluded.account, account_type = excluded.account_type,
        account_id = excluded.account_id, repo_selection = excluded.repo_selection, repos = excluded.repos, suspended = excluded.suspended, updated_at = excluded.updated_at`),
      setRepos: db.prepare('UPDATE svc_gh_installs SET repos = ?, updated_at = ? WHERE connection_id = ? AND installation_id = ? AND user_id = ?'),
      suspend: db.prepare('UPDATE svc_gh_installs SET suspended = ?, updated_at = ? WHERE connection_id = ? AND installation_id = ?'),
      dropInstall: db.prepare('DELETE FROM svc_gh_installs WHERE connection_id = ? AND installation_id = ?'),
      dropMine: db.prepare('DELETE FROM svc_gh_installs WHERE connection_id = ? AND installation_id = ? AND user_id = ?'),
      dropAllMine: db.prepare('DELETE FROM svc_gh_installs WHERE connection_id = ? AND user_id = ?'),
      addRequest: db.prepare('INSERT INTO svc_gh_requests (connection_id, user_id, ext_id, created_at) VALUES (?, ?, ?, ?)'),
      requestsOf: db.prepare('SELECT * FROM svc_gh_requests WHERE connection_id = ? AND user_id = ? ORDER BY id'),
      dropRequests: db.prepare('DELETE FROM svc_gh_requests WHERE connection_id = ? AND user_id = ?'),
      addState: db.prepare('INSERT INTO svc_gh_states (state, purpose, user_id, bot_id, data, expires_at) VALUES (?, ?, ?, ?, ?, ?)'),
      state: db.prepare('SELECT * FROM svc_gh_states WHERE state = ?'),
      setStateData: db.prepare('UPDATE svc_gh_states SET data = ? WHERE state = ?'),
      account: db.prepare('SELECT name, email FROM users WHERE id = ?'),
      dropState: db.prepare('DELETE FROM svc_gh_states WHERE state = ?'),
      purgeStates: db.prepare('DELETE FROM svc_gh_states WHERE expires_at < ?'),
      seen: db.prepare('SELECT 1 FROM svc_gh_deliveries WHERE connection_id = ? AND (delivery = ? OR body_hash = ?) AND at > ? LIMIT 1'),
      addDelivery: db.prepare('INSERT OR REPLACE INTO svc_gh_deliveries (delivery, connection_id, body_hash, event, status, result, at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
      setDelivery: db.prepare('UPDATE svc_gh_deliveries SET result = ? WHERE delivery = ?'),
      deliveries: db.prepare('SELECT * FROM svc_gh_deliveries WHERE connection_id = ? ORDER BY at DESC, rowid DESC LIMIT ?'),
      purgeDeliveries: db.prepare('DELETE FROM svc_gh_deliveries WHERE at < ?'),
      pr: db.prepare('SELECT * FROM svc_gh_pr_state WHERE connection_id = ? AND repo = ? AND number = ?'),
      putPr: db.prepare(`INSERT INTO svc_gh_pr_state (connection_id, repo, number, installation_id, title, url, head_sha, head_ref, base_ref, private, state, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(connection_id, repo, number) DO UPDATE SET installation_id = excluded.installation_id, title = excluded.title,
        url = excluded.url, head_sha = excluded.head_sha, head_ref = excluded.head_ref, base_ref = excluded.base_ref, private = excluded.private, state = excluded.state, updated_at = excluded.updated_at`),
      prCi: db.prepare('UPDATE svc_gh_pr_state SET ci = ?, ci_at = ?, updated_at = ? WHERE connection_id = ? AND repo = ? AND number = ?'),
      prReview: db.prepare('UPDATE svc_gh_pr_state SET review = ?, review_at = ?, updated_at = ? WHERE connection_id = ? AND repo = ? AND number = ?'),
      prMergeable: db.prepare('UPDATE svc_gh_pr_state SET mergeable = ?, updated_at = ? WHERE connection_id = ? AND repo = ? AND number = ?'),
      openPrs: db.prepare("SELECT * FROM svc_gh_pr_state WHERE connection_id = ? AND repo = ? AND state = 'open' ORDER BY number DESC LIMIT 50"),
      purgePrs: db.prepare("DELETE FROM svc_gh_pr_state WHERE state != 'open' AND updated_at < ?"),
      addCall: db.prepare('INSERT OR REPLACE INTO svc_gh_calls (run_id, bot_id, connection_id, installation_id, repo, number, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
      call: db.prepare('SELECT * FROM svc_gh_calls WHERE run_id = ?'),
      liveCalls: db.prepare("SELECT * FROM svc_gh_calls WHERE state IN ('queued', 'waiting', 'started')"),
      setCall: db.prepare('UPDATE svc_gh_calls SET state = ?, wait_comment_id = COALESCE(?, wait_comment_id) WHERE run_id = ?'),
      dropBotCalls: db.prepare('DELETE FROM svc_gh_calls WHERE bot_id = ?'),
      purgeCalls: db.prepare('DELETE FROM svc_gh_calls WHERE created_at < ?'),
      botsByHandle: db.prepare(`SELECT b.* FROM svc_bots b JOIN svc_bot_connectors c ON c.bot_id = b.id AND c.provider = 'github'
        WHERE lower(b.handle) = ? AND b.deleted_at IS NULL AND c.connection_id = ?`),
      ghIds: db.prepare("SELECT ext_id FROM ext_identities WHERE provider = 'github' AND user_id = ?"),
      runsOfBot: db.prepare("SELECT ext_ref FROM svc_bot_runs WHERE bot_id = ? AND source = 'github' AND created_at > ? ORDER BY id DESC LIMIT 200"),
      connEvent: db.prepare('UPDATE svc_connections SET last_event_at = ? WHERE id = ?'),
      linked: db.prepare("SELECT ext_id, label FROM ext_identities WHERE provider = 'github' AND user_id = ? ORDER BY verified_at DESC"),
      dropConn: db.prepare('DELETE FROM svc_gh_installs WHERE connection_id = ?'),
      dropConnReq: db.prepare('DELETE FROM svc_gh_requests WHERE connection_id = ?'),
      dropConnPr: db.prepare('DELETE FROM svc_gh_pr_state WHERE connection_id = ?'),
      dropConnCalls: db.prepare('DELETE FROM svc_gh_calls WHERE connection_id = ?'),
      dropConnDeliveries: db.prepare('DELETE FROM svc_gh_deliveries WHERE connection_id = ?'),
    };
  }
  const appConn = () => q.app.get() || null;
  const secretOf = (conn) => (conn ? x.connect.openConnectionSecret(conn.id) : null);
  const ownerGhIds = (userId) => q.ghIds.all(userId).map((r) => r.ext_id);

  /** GitHub API 부르기. 실패는 { status, retryAfter? } 를 단 오류(본문은 싣지 않음: 비밀값이 섞일 수 있어서) */
  async function gh(apiUrl, method, path, { auth = '', body, accept } = {}) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10e3);
    timer.unref?.();
    try {
      const res = await netFetch(`${apiUrl}${path}`, {
        method, signal: ac.signal, redirect: 'manual',
        headers: { Accept: accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ohabout-room-server', ...(auth ? { Authorization: auth } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      const data = text ? json(text, null) : null;
      if (!res.ok) {
        const e = keyedError('errors.gh_status', { status: res.status }, { status: res.status });
        const ra = Number(res.headers.get('retry-after'));
        const reset = Number(res.headers.get('x-ratelimit-reset'));
        if (Number.isFinite(ra) && res.headers.get('retry-after') !== null) e.retryAfter = ra;
        else if (res.headers.get('x-ratelimit-remaining') === '0' && reset) e.retryAfter = Math.max(1, reset - Math.floor(x.clock() / 1000));
        if ((res.status === 403 || res.status === 429) && e.retryAfter !== undefined) e.status = 429;
        throw e;
      }
      return data;
    } finally { clearTimeout(timer); }
  }
  const jwtOf = (s) => `Bearer ${appJwt(s.appId, s.pem, x.clock())}`;

  /** 설치 토큰: 저장소 하나 + 쓰기(Issues·Pull requests 쓰기) 또는 읽기로 좁혀 만들고 끝나기 5분 전까지 다시 써요 */
  async function installToken(conn, s, installation, repo = '', write = false) {
    const key = `${conn.id}:${installation}:${repo}:${write ? 'w' : 'r'}`;
    const hit = tokens.get(key);
    if (hit && hit.exp - x.clock() > GH_TOKEN_EARLY_MS) return hit.token;
    const body = repo
      ? { repositories: [repo.split('/')[1]], permissions: write ? { issues: 'write', pull_requests: 'write' } : { issues: 'read', pull_requests: 'read', metadata: 'read' } }
      : { permissions: { metadata: 'read' } };
    const r = await gh(s.apiUrl, 'POST', `/app/installations/${Number(installation)}/access_tokens`, { auth: jwtOf(s), body });
    const exp = Date.parse(r?.expires_at || '') || x.clock() + 3600e3;
    if (!r?.token) throw keyedError('errors.gh_no_install_token', undefined, { status: 502 });
    tokens.set(key, { token: r.token, exp });
    if (tokens.size > 2000) for (const [k, v] of tokens) if (v.exp < x.clock()) tokens.delete(k);
    return r.token;
  }
  async function asInstall(conn, s, installation, repo, write, method, path, body) {
    const token = await installToken(conn, s, installation, repo, write);
    return gh(s.apiUrl, method, path, { auth: `Bearer ${token}`, body });
  }

  // ---------- 설치(사람마다)

  const reposOut = (list) => (Array.isArray(list) ? list : []).filter((r) => isGhRepo(r?.full_name)).slice(0, 1000).map((r) => ({ name: r.full_name, private: r.private !== false }));
  /** 사용자 토큰으로 이 앱의 내 설치들과 그 안에서 내가 닿는 저장소를 가져와 기록해요(잇기·설치 뒤). */
  async function syncUserInstalls(conn, s, userToken, userId) {
    const auth = `Bearer ${userToken}`;
    const r = await gh(s.apiUrl, 'GET', '/user/installations?per_page=100', { auth });
    const list = Array.isArray(r?.installations) ? r.installations : [];
    const seen = new Set();
    for (const inst of list) {
      const id = Number(inst?.id);
      if (!Number.isSafeInteger(id)) continue;
      seen.add(id);
      const reps = await gh(s.apiUrl, 'GET', `/user/installations/${id}/repositories?per_page=100`, { auth }).catch(() => null);
      const t = x.clock();
      q.putInstall.run(conn.id, id, userId, clip(inst.account?.login, 100), clip(inst.account?.type, 20), clip(inst.account?.id, 40), clip(inst.repository_selection, 20),
        JSON.stringify(reposOut(reps?.repositories)), inst.suspended_at ? 1 : 0, t, t);
    }
    for (const row of q.installsOf.all(conn.id, userId)) if (!seen.has(row.installation_id)) q.dropMine.run(conn.id, row.installation_id, userId);
    if (seen.size) q.dropRequests.run(conn.id, userId);
    return seen.size;
  }
  const installsOut = (rows) => rows.map((i) => ({
    installationId: i.installation_id, account: i.account, accountType: i.account_type, selection: i.repo_selection, repos: json(i.repos, []), suspended: !!i.suspended, updatedAt: iso(i.updated_at),
  }));
  /** 이 사람이 고를 수 있는 저장소(내가 확인한 설치, 멈추지 않은 것) → Map(이름 → { installationId, private }) */
  function reposOf(conn, userId) {
    const out = new Map();
    for (const i of q.installsOf.all(conn.id, userId)) if (!i.suspended) for (const r of json(i.repos, [])) out.set(r.name, { installationId: i.installation_id, private: r.private, account: i.account });
    return out;
  }

  /**
   * 주인이 지금도 그 저장소에 닿는지(fix-review 11): 기록해 둔 설치(reposOf)에 더해, 이벤트마다 설치 토큰으로 GitHub 에 다시 물어요
   * (GET /user/{id} → GET /repos/{repo}/collaborators/{login}/permission). 조직에서 빠진 주인은 기록이 남아 있어도 더는 받지 않아요.
   * 답(닿음·안 닿음)은 reachMs 동안 기억하고, 잠깐의 실패(네트워크·5xx·한도)는 기억하지 않고 이번에는 받지 않아요.
   */
  async function ownerReaches(conn, s, ownerId, repo) {
    const have = reposOf(conn, ownerId).get(repo);
    if (!have || !s) return false;
    const key = `${conn.id}:${ownerId}:${repo}`;
    const hit = reach.get(key);
    if (hit && x.clock() - hit.at < reachMs) return hit.ok;
    let ok = false;
    try {
      for (const id of ownerGhIds(ownerId)) {
        let u;
        try { u = await asInstall(conn, s, have.installationId, repo, false, 'GET', `/user/${encodeURIComponent(id)}`); } catch (e) { if (e?.status === 404) continue; throw e; }
        if (!u?.login) continue;
        let p;
        try { p = await asInstall(conn, s, have.installationId, repo, false, 'GET', `/repos/${repo}/collaborators/${encodeURIComponent(u.login)}/permission`); } catch (e) { if (e?.status === 404 || e?.status === 403) continue; throw e; }
        if (['admin', 'maintain', 'write', 'triage', 'read'].includes(p?.permission)) { ok = true; break; }
      }
    } catch { return false; }
    reach.set(key, { ok, at: x.clock() });
    if (reach.size > 2000) for (const [k, v] of reach) if (x.clock() - v.at >= reachMs) reach.delete(k);
    return ok;
  }

  // ---------- 공급자 모양(svcConnect.js)

  const how = (bot, conn, t) => (conn?.ext_account ? [t('server.how.githubMention', { account: conn.ext_account, handle: bot.handle }), t('server.how.label', { handle: bot.handle })] : []);
  function status(bot, k, conn) {
    if (!conn) return '';
    const have = reposOf(conn, bot.owner_id);
    const scopes = json(k.scopes, []);
    const waiting = q.requestsOf.all(conn.id, bot.owner_id).length > 0;
    if (scopes.some((r) => !have.has(r))) return waiting ? 'admin' : 'relogin';
    if (!scopes.length && waiting) return 'admin';
    return '';
  }
  function checkScopes({ user, scopes, connection }) {
    const have = reposOf(connection, user.id);
    const bad = scopes.find((r) => !isGhRepo(r) || !have.has(r));
    if (bad) throw new x.HttpError(400, 'gh_repo_not_installed', 'errors.gh_repo_not_installed', undefined, { clip: clip(bad, 100) });
  }
  const outKey = (ref) => `inst:${ref?.target?.installation || ''}`;

  async function reply({ ref, body, secrets, runId }) {
    const conn = appConn();
    const s = secrets?.connection;
    const t = ref?.target || {};
    if (!conn || !s || !t.installation || !isGhRepo(t.repo)) throw keyedError('errors.gh_no_target', undefined, { status: 409 });
    // 주인이 더는 닿지 않는 저장소에는 쓰지 않아요(보안 검토 9번)
    const run = runId ? x.svc.s$.run.get(runId) : null;
    if (run && !(await ownerReaches(conn, s, run.owner_id, t.repo))) throw keyedError('errors.gh_repo_owner_lost', undefined, { status: 403 });
    const call = runId ? q.call.get(runId) : null;
    let r;
    let postId;
    if (call?.wait_comment_id) {
      r = await asInstall(conn, s, t.installation, t.repo, true, 'PATCH', `/repos/${t.repo}/issues/comments/${call.wait_comment_id}`, { body });
      postId = `c${r?.id}`;
    } else if (t.reviewCommentId && t.number) {
      r = await asInstall(conn, s, t.installation, t.repo, true, 'POST', `/repos/${t.repo}/pulls/${t.number}/comments/${t.reviewCommentId}/replies`, { body });
      postId = `rc${r?.id}`;
    } else if (t.number) {
      r = await asInstall(conn, s, t.installation, t.repo, true, 'POST', `/repos/${t.repo}/issues/${t.number}/comments`, { body });
      postId = `c${r?.id}`;
    } else {
      throw keyedError('errors.gh_no_issue_pr', undefined, { status: 409 });
    }
    if (call) q.setCall.run('ended', null, call.run_id);
    return { postId, url: r?.html_url || '' };
  }
  async function guide({ ref, text, secrets }) {
    const conn = appConn();
    const s = secrets?.connection;
    const t = ref?.target || {};
    if (!conn || !s || !t.installation || !t.number) return null;
    const r = await asInstall(conn, s, t.installation, t.repo, true, 'POST', `/repos/${t.repo}/issues/${t.number}/comments`, { body: text });
    return { postId: `c${r?.id}` };
  }
  function onDisconnect({ connection }) {
    const id = connection?.id;
    if (!id) return;
    for (const k of [...tokens.keys()]) if (k.startsWith(`${id}:`)) tokens.delete(k);
    q.dropConn.run(id); q.dropConnReq.run(id); q.dropConnPr.run(id); q.dropConnCalls.run(id); q.dropConnDeliveries.run(id);
  }
  const onBotDeleted = ({ botId }) => { q.dropBotCalls.run(botId); };

  // ---------- 받기

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > GH_BODY_MAX) { for (const b of chunks) b.fill(0); return null; }
      chunks.push(c);
    }
    const body = Buffer.concat(chunks);
    for (const b of chunks) b.fill(0);
    return body;
  }
  const send = (res, status, body) => {
    if (res.headersSent) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const refuse = (res, status, code, message) => send(res, status, { error: { code, message } });

  async function hook(req, res) {
    const conn = appConn();
    if (!conn) return refuse(res, 404, 'not_found', '없는 경로예요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (Number(req.headers['content-length']) > GH_BODY_MAX) { res.setHeader('Connection', 'close'); return refuse(res, 413, 'too_large', '본문이 너무 커요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    // 자리를 IP 묶음마다 공평하게(fix-review 12): 몇 IP 가 느린 본문으로 16자리를 다 채워도 받는 중인 것이 없는 IP(GitHub 의 진짜 전달)는 들어와요
    const release = slots.take(req.hookIp || 'unknown');
    if (!release) return refuse(res, 503, 'busy', '잠시 뒤에 다시 보내 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    let body;
    try { body = await readBody(req); } finally { release(); }
    if (body === null) { res.setHeader('Connection', 'close'); return refuse(res, 413, 'too_large', '본문이 너무 커요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    try {
      const s = secretOf(conn);
      const t = x.clock();
      const secrets = [s?.webhookSecret, s?.prevWebhookSecret && s.prevUntil > t ? s.prevWebhookSecret : ''].filter(Boolean);
      let ok = false;
      for (const secret of secrets) if (await verify({ source: 'github', secret }, req.headers, body, t)) { ok = true; break; }
      if (!ok) return refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      const name = String(req.headers['x-github-event'] || '').replace(/[^a-z_]/g, '').slice(0, 60);
      const delivery = clip(req.headers['x-github-delivery'], 100) || crypto.randomUUID();
      const hash = crypto.createHash('sha256').update(body).digest('base64url');
      if (q.seen.get(conn.id, delivery, hash, t - GH_SEEN_MS)) return send(res, 200, { duplicate: true });
      if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) {
        q.addDelivery.run(delivery, conn.id, hash, name, 415, 'json_only', t);
        return refuse(res, 415, 'json_only', 'GitHub 앱 웹훅의 본문 형식을 JSON(application/json)으로 바꿔 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      }
      let value;
      try { value = JSON.parse(body.toString('utf8')); } catch {
        q.addDelivery.run(delivery, conn.id, hash, name, 400, 'bad_json', t);
        return refuse(res, 400, 'bad_json', 'JSON 형식이 아니에요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      }
      q.addDelivery.run(delivery, conn.id, hash, `${name}${value?.action ? `.${clip(value.action, 30)}` : ''}`, 202, '', t);
      send(res, 202, { accepted: true });
      // 202 를 먼저 보내고(10초 안) 메모리에서 처리해요. 평문 본문은 처리가 끝나면 버려요.
      track(Promise.resolve().then(() => handle(conn, s, name, value)).then(
        (result) => { q.setDelivery.run(clip(result || 'ok', 100), delivery); },
        () => { q.setDelivery.run('error', delivery); },
      ));
    } finally {
      body.fill(0);
    }
  }

  /** 받은 웹훅 하나 처리 → 결과 한 줄(최근 전달 목록) */
  async function handle(conn, s, name, b) {
    q.connEvent.run(x.clock(), conn.id);
    if (name === 'ping') return 'ping';
    if (name === 'installation' || name === 'installation_repositories') return onInstallation(conn, s, name, b);
    const appBot = `${conn.ext_account}[bot]`.toLowerCase();
    const sender = b?.sender || {};
    // 고리 막기 1: 우리 앱이 쓴 글·한 일은 트리거가 아니에요
    const ours = (sender.type === 'Bot' && String(sender.login || '').toLowerCase() === appBot)
      || [b?.comment, b?.review, b?.issue].some((o) => o?.performed_via_github_app && String(o.performed_via_github_app.id) === String(s.appId));
    trackPr(conn, s, name, b);
    if (ours) return 'own';
    const results = [];
    const called = new Set();
    for (const c of ghCalls(name, b, conn.ext_account)) {
      const r = await onCall(conn, s, name, b, c);
      if (r.bot) called.add(r.bot);
      results.push(`call:${r.result}`);
    }
    const ev = ghClassify(name, b);
    if (ev) for (const r of await onEvent(conn, s, ev, called)) results.push(`event:${r}`);
    return results.join(',') || (ev ? `${ev.event}:none` : `${name}:skip`);
  }

  function onInstallation(conn, s, name, b) {
    const id = Number(b?.installation?.id);
    if (!Number.isSafeInteger(id)) return 'installation:bad';
    const t = x.clock();
    const rows = q.installRows.all(conn.id, id);
    if (name === 'installation') {
      if (b.action === 'deleted') { q.dropInstall.run(conn.id, id); changedOwners(rows); return 'installation:deleted'; }
      if (b.action === 'suspend' || b.action === 'unsuspend') { q.suspend.run(b.action === 'suspend' ? 1 : 0, t, conn.id, id); changedOwners(rows); return `installation:${b.action}`; }
      if (b.action === 'created') {
        // 조직 소유자가 승인한 설치: 요청한 사람(requester)이 GitHub 계정을 이었으면 그 사람에게 이어요
        const repos = JSON.stringify(reposOut(b.repositories?.map((r) => ({ full_name: r.full_name, private: r.private }))));
        const acct = b.installation.account || {};
        const reqId = b.requester?.id != null ? String(b.requester.id) : '';
        const owner = reqId ? x.connect.resolveIdentity('github', { id: reqId }) : null;
        const users = new Set(rows.map((r) => r.user_id));
        if (owner) users.add(owner);
        if (!users.size) users.add(0);
        for (const u of users) q.putInstall.run(conn.id, id, u, clip(acct.login, 100), clip(acct.type, 20), clip(acct.id, 40), clip(b.installation.repository_selection, 20), repos, 0, t, t);
        if (owner) { q.dropRequests.run(conn.id, owner); q.dropMine.run(conn.id, id, 0); x.sendTo(owner, { type: 'svc.connections' }); }
        changedOwners(q.installRows.all(conn.id, id));
        return owner ? 'installation:created:linked' : 'installation:created';
      }
      return `installation:${clip(b.action, 30)}`;
    }
    // installation_repositories: 빠진 저장소는 모두에게서 빼고, 더한 저장소는 더한 사람(sender)이 이은 사람이면 그 사람에게만 더해요
    const removed = new Set((b.repositories_removed || []).map((r) => r.full_name));
    const added = reposOut(b.repositories_added);
    const adder = b.sender?.id != null ? x.connect.resolveIdentity('github', { id: String(b.sender.id) }) : null;
    for (const row of rows) {
      let list = json(row.repos, []).filter((r) => !removed.has(r.name));
      if (row.user_id === adder || (row.user_id === 0 && !adder)) list = [...list, ...added.filter((a) => !list.some((r) => r.name === a.name))];
      q.setRepos.run(JSON.stringify(list), t, conn.id, id, row.user_id);
    }
    changedOwners(rows);
    return `installation_repositories:${b.action}`;
  }
  function changedOwners(rows) {
    for (const u of new Set(rows.map((r) => r.user_id))) if (u) x.sendTo(u, { type: 'svc.connections' });
  }

  /** PR 상태(기다리는 까닭)와 병합 충돌 다시 보기 */
  function trackPr(conn, s, name, b) {
    const repo = b?.repository?.full_name;
    if (!isGhRepo(repo)) return;
    const t = x.clock();
    const inst = Number(b?.installation?.id) || null;
    const priv = b.repository.private !== false ? 1 : 0;
    if (name === 'pull_request' && b.pull_request?.number) {
      const pr = b.pull_request;
      const state = pr.merged ? 'merged' : pr.state === 'closed' ? 'closed' : 'open';
      q.putPr.run(conn.id, repo, pr.number, inst, clip(pr.title, 200), clip(pr.html_url, 300), clip(pr.head?.sha, 64), clip(pr.head?.ref, 200), clip(pr.base?.ref, 200), priv, state, t);
      if (b.action === 'review_requested') q.prReview.run('requested', t, t, conn.id, repo, pr.number);
      if (['opened', 'reopened', 'synchronize'].includes(b.action)) { q.prCi.run('pending', t, t, conn.id, repo, pr.number); recheckLater(conn, repo, [pr.number]); }
      return;
    }
    if (name === 'pull_request_review' && b.pull_request?.number && b.action === 'submitted') {
      const st = String(b.review?.state || '').toLowerCase();
      if (q.pr.get(conn.id, repo, b.pull_request.number)) q.prReview.run(st === 'approved' ? 'approved' : st === 'changes_requested' ? 'changes' : 'commented', t, t, conn.id, repo, b.pull_request.number);
      return;
    }
    if (name === 'check_suite' || name === 'workflow_run') {
      const o = name === 'check_suite' ? b.check_suite : b.workflow_run;
      const done = b.action === 'completed';
      const ci = !done ? 'pending' : ['failure', 'timed_out', 'action_required', 'startup_failure', 'cancelled'].includes(o?.conclusion) ? 'failed' : 'passed';
      for (const pr of (o?.pull_requests || []).slice(0, 10)) if (q.pr.get(conn.id, repo, pr.number)) q.prCi.run(ci, t, t, conn.id, repo, pr.number);
      return;
    }
    if (name === 'push' && b.ref === `refs/heads/${b.repository.default_branch}` && !b.deleted) {
      const open = q.openPrs.all(conn.id, repo).map((p) => p.number);
      if (open.length) recheckLater(conn, repo, open);
    }
  }
  function recheckLater(conn, repo, numbers) {
    for (const ms of recheckMs) later(ms, () => recheck(conn.id, repo, numbers));
  }
  /** 열린 PR 의 mergeable 을 다시 봐요. 없음 → 있음(false)으로 바뀌면 pr.conflict 이벤트 하나 */
  async function recheck(connId, repo, numbers) {
    const conn = appConn();
    if (!conn || conn.id !== connId) return [];
    const s = secretOf(conn);
    const out = [];
    for (const n of numbers.slice(0, 50)) {
      const row = q.pr.get(conn.id, repo, n);
      if (!row || row.state !== 'open' || !row.installation_id) continue;
      let pr;
      try { pr = await asInstall(conn, s, row.installation_id, repo, false, 'GET', `/repos/${repo}/pulls/${n}`); } catch { continue; }
      if (typeof pr?.mergeable !== 'boolean') continue; // 아직 계산 중
      const now = pr.mergeable ? 1 : 0;
      q.prMergeable.run(now, x.clock(), conn.id, repo, n);
      if (row.mergeable !== 0 && now === 0) {
        const ev = ghConflictEvent({ repo, number: n, title: pr.title || row.title, url: pr.html_url || row.url, installation: row.installation_id, isPrivate: !!row.private, branch: row.head_ref, baseBranch: row.base_ref });
        out.push(...(await onEvent(conn, s, ev, new Set())));
      }
    }
    return out;
  }

  /** ref(답할 곳)와 맥락 */
  function refOf(ev, extra = {}) {
    return {
      thread: ev.thread, label: ev.label, url: ev.url || '', ...(ev.postId ? { postId: ev.postId } : {}),
      // 이름표를 보는 사람 언어로 다시 그릴 재료(태그·릴리스·배포·보안처럼 낱말이 든 것만, core/serviceBotText.mjs extLabelText)
      ...(ev.lk ? { l10n: { key: 'hooks.extLabel.github', params: { lk: ev.lk, repo: ev.repo ?? '', tail: ev.tail ?? '' } } } : {}),
      target: { installation: ev.installation, repo: ev.repo, ...(ev.number ? { number: ev.number } : {}), ...(ev.commentId ? { commentId: ev.commentId } : {}), ...(ev.reviewCommentId ? { reviewCommentId: ev.reviewCommentId } : {}), ...extra },
    };
  }
  const extUserOf = (u) => (u ? { id: u.id, login: u.login, ...(u.bot ? { bot: true } : {}) } : {});

  async function contextOf(conn, s, ev) {
    if (!ev.number || !ev.installation || !contextComments) return [];
    try {
      const list = await asInstall(conn, s, ev.installation, ev.repo, false, 'GET', `/repos/${ev.repo}/issues/${ev.number}/comments?per_page=100`);
      return (Array.isArray(list) ? list : []).filter((c) => `c${c.id}` !== ev.postId).slice(-contextComments).map((c) => ({ author: c.user?.login ? `@${clip(c.user.login, 60)}` : '?', text: String(c.body || '').slice(0, 4000) }));
    } catch { return []; }
  }

  async function onCall(conn, s, name, b, c) {
    const ev = ghClassify(name, b);
    if (!ev || !ev.number) return { result: 'no_thread' };
    const bot = q.botsByHandle.get(c.handle, conn.id);
    if (!bot) return { result: 'no_bot' };
    const k = x.connect.connectorOf(bot.id, 'github');
    if (!json(k?.scopes, []).includes(ev.repo)) {
      x.svc.audit(bot, 'ext_event', { source: 'github', extId: clip(ev.thread, 100), detail: 'ignored:repo' });
      return { result: 'repo', bot: bot.id };
    }
    // 받을 때 다시 봐요(보안 검토 9번·fix-review 11): 주인이 조직에서 빠졌거나 [이 설치 잊기]를 했으면 고를 때 확인한 저장소라도 더는 받지 않아요
    if (!(await ownerReaches(conn, s, bot.owner_id, ev.repo))) {
      x.svc.audit(bot, 'ext_event', { source: 'github', extId: clip(ev.thread, 100), detail: 'ignored:no_access' });
      return { result: 'no_access', bot: bot.id };
    }
    const context = [
      ev.title ? { author: ev.author?.login ? `@${clip(ev.author.login, 60)}` : '?', text: `${ev.isPr ? 'PR' : '이슈'} 제목: ${ev.title}${name.startsWith('issue_comment') || name.startsWith('pull_request_review') ? `\n\n${String(b.issue?.body || b.pull_request?.body || '').slice(0, 4000)}` : ''}` } : null, // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
      ...(name === 'issue_comment' || name === 'pull_request_review_comment' || name === 'pull_request_review' ? await contextOf(conn, s, ev) : []),
    ].filter(Boolean);
    const extUser = extUserOf(ev.sender);
    const ref = refOf(ev);
    const text = c.how === 'label' ? `라벨 ohabout:${c.handle} 을 붙여 불렀어요.` : ev.text || c.ask; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    const r = x.connect.receive({
      provider: 'github', connection: conn, bot, kind: 'call', extUser, ref, depth: ev.sender?.bot ? 1 : 0, fromBot: !!ev.sender?.bot,
      payload: { source: 'github', kind: 'call', event: c.how === 'label' ? 'label.bot' : 'mention', text, context, extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url } },
    });
    if (r.result === 'queued') {
      q.addCall.run(r.runId, bot.id, conn.id, ev.installation, ev.repo, ev.number, 'queued', x.clock());
      track(react(conn, s, ev).catch(() => {}));
    } else if (r.result === 'asked' && r.guidance) {
      track(x.connect.guide('github', { connection: conn, bot, ref, extUser, text: `${r.guidance}\n\n— Oh! About 서비스 봇 안내` }).catch(() => {})); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    }
    return { result: r.result, bot: bot.id };
  }
  /** 받음 표시 👀(댓글·리뷰 댓글·이슈/PR 본문) */
  async function react(conn, s, ev) {
    const path = ev.commentId ? `/repos/${ev.repo}/issues/comments/${ev.commentId}/reactions`
      : ev.postId?.startsWith('rc') ? `/repos/${ev.repo}/pulls/comments/${ev.postId.slice(2)}/reactions`
        : ev.postId?.startsWith('i') ? `/repos/${ev.repo}/issues/${ev.number}/reactions` : '';
    if (path) await asInstall(conn, s, ev.installation, ev.repo, true, 'POST', path, { content: 'eyes' });
  }

  async function onEvent(conn, s, ev, called) {
    const out = [];
    const { text, rawText, rawL10n } = ghEventText(ev);
    for (const t of x.connect.eventTriggers('github', conn.id)) {
      if (called.has(t.bot_id)) continue; // 같은 글로 부른 봇은 부르기로만 한 번
      const bot = x.svc.s$.bot.get(t.bot_id);
      const k = bot && x.connect.connectorOf(bot.id, 'github');
      if (!bot || !json(k?.scopes, []).includes(ev.repo)) continue;
      if (!(await ownerReaches(conn, s, bot.owner_id, ev.repo))) { // 주인이 더는 닿지 않는 저장소(보안 검토 9번, 이벤트마다 GitHub 에 다시 확인)
        x.svc.audit(bot, 'ext_event', { source: 'github', extId: clip(ev.thread, 100), detail: `filtered:no_access:${ev.event}` });
        out.push('no_access');
        continue;
      }
      const rule = json(t.events, {});
      const ids = ownerGhIds(bot.owner_id);
      const own = !!ev.sender && ids.includes(ev.sender.id);
      const canAsk = !!ev.sender && x.connect.canAsk(bot, 'github', extUserOf(ev.sender));
      const skip = ghRuleSkip(rule, ev, { own, canAsk, ownerIds: ids });
      if (skip) {
        if (['own_action', 'public_unknown', 'bot_branch'].includes(skip)) x.svc.audit(bot, 'ext_event', { source: 'github', extId: clip(ev.thread, 100), detail: `filtered:${skip}:${ev.event}` });
        out.push(skip);
        continue;
      }
      const extUser = extUserOf(ev.sender);
      const ref = refOf(ev);
      const r = x.connect.receive({
        provider: 'github', connection: conn, bot, triggerId: t.id, kind: 'event', extUser, ref, fromBot: !!ev.sender?.bot && ev.event === 'comment',
        payload: { source: 'github', kind: 'event', event: ev.event, text, context: [], extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url }, rawText, rawL10n },
      });
      out.push(r.result);
    }
    return out;
  }

  // ---------- 기다려요 답(4.4 "Mac이 꺼져 있을 때")

  const WAIT_TEXT = '주인 Mac이 꺼져 있어 기다려요(최대 24시간). 실행이 시작되면 이 글을 고쳐 쓸게요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  const START_TEXT = '실행을 시작했어요. 끝나면 이 글에 결과를 적을게요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  const EXPIRED_TEXT = '실행하지 못했어요. 주인 Mac이 24시간 동안 받지 않았어요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  const CANCELLED_TEXT = '실행이 멈췄어요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  function sweep(t) {
    if (!q) return;
    q.purgeStates.run(t);
    q.purgeDeliveries.run(t - 7 * 24 * 3600e3);
    q.purgePrs.run(t - 7 * 24 * 3600e3);
    q.purgeCalls.run(t - 3 * 24 * 3600e3);
    const conn = appConn();
    if (!conn) return;
    for (const c of q.liveCalls.all()) {
      const run = x.svc.s$.run.get(c.run_id);
      if (!run || c.connection_id !== conn.id) continue;
      const write = (state, body, create = false) => {
        q.setCall.run(state, null, c.run_id);
        track((async () => {
          const s = secretOf(conn);
          if (create) {
            const r = await asInstall(conn, s, c.installation_id, c.repo, true, 'POST', `/repos/${c.repo}/issues/${c.number}/comments`, { body });
            if (r?.id) { q.setCall.run(state, r.id, c.run_id); x.connect.recordPost('github', `c${r.id}`, c.bot_id, c.run_id, conn.id); }
          } else if (c.wait_comment_id) {
            await asInstall(conn, s, c.installation_id, c.repo, true, 'PATCH', `/repos/${c.repo}/issues/comments/${c.wait_comment_id}`, { body });
          }
        })().catch(() => {}));
      };
      if (c.state === 'queued' && run.state === 'waiting_mac' && t - c.created_at >= waitAfterMs) write('waiting', WAIT_TEXT, true);
      else if (c.state === 'queued' && run.state !== 'waiting_mac') q.setCall.run('started', null, c.run_id);
      else if (c.state === 'waiting' && ['running', 'needs_owner'].includes(run.state)) write('started', START_TEXT);
      else if (['waiting', 'started'].includes(c.state) && run.state === 'failed' && run.error === 'expired') write('ended', EXPIRED_TEXT);
      else if (['waiting', 'started'].includes(c.state) && run.state === 'cancelled') write('ended', CANCELLED_TEXT);
      else if (c.state === 'started' && ['done', 'failed'].includes(run.state) && !c.wait_comment_id) q.setCall.run('ended', null, c.run_id);
    }
  }

  // ---------- 앱 만들기·바꾸기(관리자)

  function admin(req) {
    const user = x.writer(req);
    if (!x.adminOf(user)) throw new x.HttpError(403, 'admin_only', 'errors.admin_only_2');
    return user;
  }
  function needUsable() {
    const info = x.connect.serverInfo();
    if (!info.usable) throw new x.HttpError(409, 'public_url_unusable', 'errors.public_url_unusable', undefined, { problemCode: info.problemCode, status: info.problemStatus });
  }
  const pub = () => String(x.publicUrl || '').replace(/\/+$/, '');
  // locale: 앱의 언어. 브라우저에서 끝나는 화면이 쓰도록 줄의 data 에 lang 으로 적어 둬요.
  function stateFor(purpose, userId, botId = null, data = {}, locale = 'ko') {
    const st = newState();
    q.addState.run(st, purpose, userId, botId, JSON.stringify({ ...data, lang: locale }), x.clock() + GH_STATE_MS);
    return st;
  }
  function stateOf(st, purposes) {
    const row = STATE_RE.test(st || '') ? q.state.get(st) : null;
    return row && row.expires_at > x.clock() && purposes.includes(row.purpose) ? row : null;
  }
  function manifestOf(name, isPublic) {
    const base = pub();
    return {
      name, url: base, description: 'Oh! About 서비스 봇이 이슈·PR 에서 불리고 답해요.', public: !!isPublic, // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
      hook_attributes: { url: `${base}/hooks/github-app`, active: true },
      redirect_url: `${base}/o/github/created`, callback_urls: [`${base}/o/github/callback`],
      request_oauth_on_install: true, setup_on_update: true,
      default_permissions: GH_PERMISSIONS, default_events: GH_SUBSCRIBE,
    };
  }
  /** 앱 비밀값 저장(새로 또는 같은 연결 고치기) */
  function saveApp({ appId, slug, name, pem, webhookSecret, clientId, clientSecret, web, api, owner = '' }, userId) {
    const cur = appConn();
    const id = x.connect.saveConnection({
      id: cur?.id ?? null, scope: 'server', ownerId: userId, provider: 'github', baseUrl: web, extAccount: slug, label: clip(name || slug, 120), state: 'ok',
      secret: { appId: String(appId), slug, name: clip(name, 120), pem, webhookSecret, clientId: clientId || '', clientSecret: clientSecret || '', apiUrl: api, webUrl: web, owner },
    });
    tokens.clear();
    return id;
  }
  /** 관리자가 넣은 주소: 모양(ghBase) + 내부 주소가 아닌지(DNS 를 풀어 봄) */
  async function baseOf(raw) {
    let base;
    try { base = ghBase(raw, { allowLocal }); } catch (e) { throw new x.HttpError(400, 'bad_github_url', e.key || e.message, undefined, e.params); }
    try { await netFetch.check(base.api); } catch (e) { throw new x.HttpError(400, e?.blocked ? 'svc_url_blocked' : 'bad_github_url', e?.blocked ? e.key || e.message : 'errors.gh_url_invalid', undefined, e?.blocked ? e.params : undefined); }
    return base;
  }
  async function checkApp(api, appId, pem) {
    let info;
    try { info = await gh(api, 'GET', '/app', { auth: `Bearer ${appJwt(appId, pem, x.clock())}` }); } catch (e) {
      throw new x.HttpError(400, 'gh_app_check_failed', e?.status === 401 ? 'errors.gh_app_check_failed' : 'errors.gh_app_check_failed_2');
    }
    if (String(info?.id) !== String(appId)) throw new x.HttpError(400, 'gh_app_check_failed', 'errors.gh_app_check_failed');
    return info;
  }
  const pemOk = (v) => typeof v === 'string' && /-----BEGIN (RSA )?PRIVATE KEY-----/.test(v) && v.length < 20000;
  function cleanPem(v) {
    if (!pemOk(v)) throw new x.HttpError(400, 'bad_private_key', 'errors.bad_private_key');
    try { crypto.createPrivateKey(v); } catch { throw new x.HttpError(400, 'bad_private_key', 'errors.bad_private_key_2'); }
    return v.trim();
  }

  // ---------- 브라우저 쪽

  const pageOut = (res, status, locale, name, opts) => { res.writeHead(status, PAGE_HEADERS); res.end(page(locale, name, opts)); };
  const queryOf = (req) => new URL(String(req.url), 'http://x').searchParams;

  function manifestPage(req, res, [st]) {
    const row = STATE_RE.test(st) ? q.state.get(st) : null;
    const locale = flowLocale(row);
    if (!row || row.purpose !== 'manifest' || row.expires_at <= x.clock()) return pageOut(res, 404, locale, 'page.expiredSettings', { tone: 'bad' });
    const d = json(row.data, {});
    const t = tOf(locale);
    const target = `${d.web}${d.org ? `/organizations/${d.org}` : ''}/settings/apps/new?state=${encodeURIComponent(st)}`;
    res.writeHead(200, {
      ...PAGE_HEADERS,
      'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${SUBMIT_HASH}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action ${new URL(d.web).origin}`,
    });
    res.end(`<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><title>${html(t('server.conn.github.manifestTitle'))}</title></head><body>
<form id="f" method="post" action="${html(target)}"><input type="hidden" name="manifest" value="${html(JSON.stringify(manifestOf(d.name, d.public)))}"><p>${withHtml(t('server.conn.github.manifestGo'), { button: `<button type="submit">${html(t('server.conn.github.manifestButton'))}</button>` })}</p></form>
<script>${SUBMIT_SCRIPT}</script></body></html>`);
  }

  async function created(req, res) {
    const p = queryOf(req);
    const st = p.get('state');
    const row = stateOf(st, ['manifest']);
    const locale = flowLocale(row);
    if (!row) return pageOut(res, 400, locale, 'page.expiredSettings', { tone: 'bad' });
    q.dropState.run(st);
    const d = json(row.data, {});
    const code = clip(p.get('code'), 100);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(code)) return pageOut(res, 400, locale, 'github.noCode', { tone: 'bad' });
    let r;
    try { r = await gh(d.api, 'POST', `/app-manifests/${code}/conversions`); } catch {
      return pageOut(res, 502, locale, 'github.noInfo', { tone: 'bad' });
    }
    if (!r?.id || !SLUG_RE.test(String(r.slug || '')) || !pemOk(r.pem) || !r.webhook_secret) return pageOut(res, 502, locale, 'github.shortInfo', { tone: 'bad' });
    saveApp({ appId: r.id, slug: r.slug, name: r.name, pem: r.pem, webhookSecret: r.webhook_secret, clientId: r.client_id, clientSecret: r.client_secret, web: d.web, api: d.api, owner: clip(r.owner?.login, 100) }, row.user_id);
    return pageOut(res, 200, locale, 'github.created', { params: { slug: r.slug } });
  }

  /** 잇기·설치의 첫 주소: 이 브라우저에 쿠키를 심고(state 줄에 해시), 어느 ohabout 계정에 잇는지 보여 준 뒤 [계속]으로 GitHub 에 가요 */
  function start(req, res, [st]) {
    const row = stateOf(st, ['link', 'install']);
    const locale = flowLocale(row);
    if (!row) return pageOut(res, 400, locale, 'page.expired', { tone: 'bad' });
    const conn = appConn();
    const s = secretOf(conn);
    if (!conn || !s) return pageOut(res, 409, locale, 'github.noApp', { tone: 'bad' });
    const go = row.purpose === 'link'
      ? `${s.webUrl}/login/oauth/authorize?client_id=${encodeURIComponent(s.clientId)}&redirect_uri=${encodeURIComponent(`${pub()}/o/github/callback`)}&state=${st}`
      : `${s.webUrl}/apps/${conn.ext_account}/installations/new?state=${st}`;
    const c = newStartCookie(st);
    q.setStateData.run(JSON.stringify({ ...json(row.data, {}), cookie: c.hash }), st);
    const who = q.account.get(row.user_id) || {};
    return startPage(res, {
      locale,
      title: tOf(locale)(row.purpose === 'link' ? 'server.conn.github.linkTitle' : 'server.conn.github.installTitle'),
      text: tOf(locale)(row.purpose === 'link' ? 'server.conn.github.linkText' : 'server.conn.github.installText'),
      account: { name: who.name, email: who.email }, go, cookie: c.header,
    });
  }

  async function callback(req, res) {
    const p = queryOf(req);
    const st = p.get('state');
    const row = stateOf(st, ['link', 'install']);
    const locale = flowLocale(row); // 시작할 때 줄에 적어 둔 앱의 언어(줄이 없으면 한국어)
    if (!row) return pageOut(res, 400, locale, 'page.expired', { tone: 'bad' });
    // 시작한 브라우저를 확인한 뒤에만 일회용 상태를 써요.
    if (!startCookieOk(req, st, json(row.data, {}).cookie)) return pageOut(res, 400, locale, 'page.mismatch', { tone: 'bad' });
    q.dropState.run(st);
    res.setHeader('Set-Cookie', clearStartCookie(st));
    const conn = appConn();
    const s = secretOf(conn);
    if (!conn || !s) return pageOut(res, 409, locale, 'github.noApp', { tone: 'bad' });
    const action = clip(p.get('setup_action'), 20);
    const code = clip(p.get('code'), 100);
    const done = (name, params) => {
      x.sendTo(row.user_id, { type: 'svc.connections' });
      if (row.bot_id) x.sendTo(row.user_id, { type: 'svc.changed', botId: row.bot_id });
      return pageOut(res, 200, locale, name, { params });
    };
    if (!code) {
      if (action === 'request') { q.addRequest.run(conn.id, row.user_id, '', x.clock()); return done('github.waitOwner'); }
      return pageOut(res, 400, locale, 'github.loginUnfinished', { tone: 'bad' });
    }
    let token;
    try {
      const r = await gh(s.webUrl, 'POST', '/login/oauth/access_token', { accept: 'application/json', body: { client_id: s.clientId, client_secret: s.clientSecret, code, redirect_uri: `${pub()}/o/github/callback` } });
      token = r?.access_token;
    } catch {}
    if (!token) return pageOut(res, 502, locale, 'github.loginUnchecked', { tone: 'bad' });
    try {
      const me = await gh(s.apiUrl, 'GET', '/user', { auth: `Bearer ${token}` });
      if (me?.id == null) throw new Error('no user');
      try {
        x.connect.linkIdentity({ provider: 'github', extId: String(me.id), userId: row.user_id, how: 'oauth', label: `@${clip(me.login, 60)}` });
      } catch (e) { return pageOut(res, 409, locale, 'github.notLinked', { tone: 'bad', text: errorText(e, locale, tOf(locale)('server.conn.page.tryAgain')) }); }
      if (action === 'request') q.addRequest.run(conn.id, row.user_id, String(me.id), x.clock());
      const n = await syncUserInstalls(conn, s, token, row.user_id);
      if (action === 'request' && !n) return done('github.waitOwnerLinked', { login: clip(me.login, 60) });
      return done('github.linked', { login: clip(me.login, 60), n });
    } catch {
      return pageOut(res, 502, locale, 'github.noInfoUser', { tone: 'bad' });
    } finally {
      // 사용자 토큰은 이 요청 안에서만 쓰고 버려요(서버에 남기지 않음)
      token = null;
    }
  }

  // ---------- 경로

  function appOut(conn, admin) {
    if (!conn) return null;
    const s = admin ? secretOf(conn) : null;
    const last = q.deliveries.all(conn.id, 1)[0];
    return {
      id: conn.id, slug: conn.ext_account, name: conn.label, baseUrl: conn.base_url, state: conn.state,
      ...(admin ? { appId: s?.appId || '', owner: s?.owner || '', installs: q.installCount.get(conn.id).n, lastDeliveryAt: iso(last?.at ?? null), lastDeliveryStatus: last?.status ?? null, hasOauth: !!(s?.clientId && s?.clientSecret) } : {}),
    };
  }
  function waitingOf(conn, bot) {
    const threads = new Set();
    for (const r of q.runsOfBot.all(bot.id, x.clock() - 7 * 24 * 3600e3)) { const ref = json(r.ext_ref, null); if (ref?.thread) threads.add(ref.thread); }
    const out = [];
    for (const th of threads) {
      const m = /^github:([^#]+)#(\d+)$/.exec(th);
      const pr = m && q.pr.get(conn.id, m[1], Number(m[2]));
      if (!pr || pr.state !== 'open') continue;
      const reason = pr.mergeable === 0 ? 'conflict' : pr.ci === 'pending' ? 'ci' : pr.ci === 'failed' ? 'ci_failed' : pr.review === 'requested' ? 'review' : pr.review === 'changes' ? 'changes' : '';
      if (reason) out.push({ repo: pr.repo, number: pr.number, title: pr.title, url: pr.url, reason, since: iso(reason.startsWith('ci') ? pr.ci_at : reason === 'conflict' ? pr.updated_at : pr.review_at) });
    }
    return out.slice(0, 20);
  }

  function routes(R) {
    return [
      R('GET', '/api/svc-connect/github', (req) => {
        const user = x.person(req);
        const isAdmin = !!x.adminOf(user);
        const conn = appConn();
        return {
          app: appOut(conn, isAdmin), usable: x.connect.serverInfo().usable, admin: isAdmin,
          installs: conn ? installsOut(q.installsOf.all(conn.id, user.id)) : [],
          pending: conn ? q.requestsOf.all(conn.id, user.id).length : 0,
          linked: q.linked.all(user.id).map((i) => ({ extId: i.ext_id, label: i.label })),
          permissions: GH_PERMISSIONS, events: GH_SUBSCRIBE,
        };
      }),
      R('POST', '/api/svc-connect/github/manifest', async (req, b) => {
        const user = admin(req);
        needUsable();
        let base;
        base = await baseOf(b.baseUrl);
        const name = clip(b.name, 34);
        if (!name) throw new x.HttpError(400, 'bad_name', 'errors.bad_name_5');
        if (b.org !== undefined && b.org !== '' && !ORG_RE.test(String(b.org))) throw new x.HttpError(400, 'bad_org', 'errors.bad_org');
        const st = stateFor('manifest', user.id, null, { web: base.web, api: base.api, name, public: b.public === true, org: b.org || '' }, req.locale);
        return { url: `${pub()}/o/github/manifest/${st}`, manifest: manifestOf(name, b.public === true) };
      }),
      R('POST', '/api/svc-connect/github/app', async (req, b) => {
        const user = admin(req);
        needUsable();
        let base;
        base = await baseOf(b.baseUrl);
        const appId = String(b.appId ?? '').trim();
        if (!/^\d{1,12}$/.test(appId)) throw new x.HttpError(400, 'bad_app_id', 'errors.bad_app_id');
        const pem = cleanPem(b.privateKey);
        const webhookSecret = String(b.webhookSecret ?? '');
        if (webhookSecret.length < 16 || webhookSecret.length > 200) throw new x.HttpError(400, 'bad_webhook_secret', 'errors.bad_webhook_secret');
        const info = await checkApp(base.api, appId, pem);
        const slug = String(info.slug || b.slug || '').toLowerCase();
        if (!SLUG_RE.test(slug)) throw new x.HttpError(400, 'bad_slug', 'errors.bad_slug');
        const id = saveApp({ appId, slug, name: info.name || slug, pem, webhookSecret, clientId: clip(b.clientId, 100), clientSecret: clip(b.clientSecret, 200), web: base.web, api: base.api, owner: clip(info.owner?.login, 100) }, user.id);
        return { app: appOut(x.connect.connection(id), true) };
      }),
      R('POST', '/api/svc-connect/github/app/key', async (req, b) => {
        admin(req);
        const conn = appConn();
        const s = secretOf(conn);
        if (!conn || !s) throw new x.HttpError(404, 'no_github_app', 'errors.no_github_app');
        const pem = cleanPem(b.privateKey);
        await checkApp(s.apiUrl, s.appId, pem);
        x.connect.saveConnection({ id: conn.id, scope: 'server', ownerId: conn.owner_id, provider: 'github', baseUrl: conn.base_url, extAccount: conn.ext_account, label: conn.label, state: 'ok', secret: { ...s, pem } });
        tokens.clear();
        return { app: appOut(appConn(), true) };
      }),
      R('POST', '/api/svc-connect/github/app/webhook-secret', async (req) => {
        admin(req);
        const conn = appConn();
        const s = secretOf(conn);
        if (!conn || !s) throw new x.HttpError(404, 'no_github_app', 'errors.no_github_app');
        const secret = crypto.randomBytes(32).toString('base64url');
        try { await gh(s.apiUrl, 'PATCH', '/app/hook/config', { auth: jwtOf(s), body: { secret } }); } catch {
          throw new x.HttpError(502, 'gh_hook_config_failed', 'errors.gh_hook_config_failed');
        }
        x.connect.saveConnection({ id: conn.id, scope: 'server', ownerId: conn.owner_id, provider: 'github', baseUrl: conn.base_url, extAccount: conn.ext_account, label: conn.label, state: conn.state,
          secret: { ...s, webhookSecret: secret, prevWebhookSecret: s.webhookSecret, prevUntil: x.clock() + GH_PREV_SECRET_MS } });
        return { rotated: true };
      }),
      R('GET', '/api/svc-connect/github/deliveries', (req) => {
        const user = x.person(req);
        if (!x.adminOf(user)) throw new x.HttpError(403, 'admin_only', 'errors.admin_only_3');
        const conn = appConn();
        return { deliveries: conn ? q.deliveries.all(conn.id, DELIVERIES_SHOWN).map((d) => ({ id: d.delivery, event: d.event, status: d.status, result: d.result, at: iso(d.at) })) : [] };
      }),
      R('POST', '/api/svc-connect/github/link', (req) => {
        const user = x.writer(req);
        const conn = appConn();
        const s = secretOf(conn);
        if (!conn || !s) throw new x.HttpError(404, 'no_github_app', 'errors.no_github_app_2');
        if (!s.clientId) throw new x.HttpError(409, 'gh_no_oauth', 'errors.gh_no_oauth');
        const st = stateFor('link', user.id, null, {}, req.locale);
        return { url: `${pub()}/o/github/start/${st}` }; // 이 서버의 시작 쪽(쿠키·계정 확인) → GitHub
      }),
      R('POST', '/api/svc-connect/github/install', (req, b) => {
        const user = x.writer(req);
        const conn = appConn();
        const s = secretOf(conn);
        if (!conn || !s) throw new x.HttpError(404, 'no_github_app', 'errors.no_github_app_2');
        const bot = b.botId != null ? x.svc.ownBot(user, b.botId) : null;
        const st = stateFor('install', user.id, bot?.id ?? null, {}, req.locale);
        return { url: `${pub()}/o/github/start/${st}` }; // 이 서버의 시작 쪽(쿠키·계정 확인) → GitHub 설치 화면
      }),
      R('DELETE', '/api/svc-connect/github/installs/(\\d+)', (req, b, [id]) => {
        const user = x.writer(req);
        const conn = appConn();
        if (!conn || !q.dropMine.run(conn.id, Number(id), user.id).changes) throw new x.HttpError(404, 'no_install', 'errors.no_install');
        x.sendTo(user.id, { type: 'svc.connections' });
        return { deleted: true };
      }),
      R('GET', '/api/svc-bots/(\\d+)/github', (req, b, [id]) => {
        const user = x.person(req);
        const bot = x.svc.ownBot(user, id);
        const conn = appConn();
        if (!conn) return { app: null, repos: [], pending: 0, linked: false, waiting: [] };
        const repos = [...reposOf(conn, user.id)].map(([name, v]) => ({ name, private: v.private, account: v.account, installationId: v.installationId })).sort((a, b2) => a.name.localeCompare(b2.name));
        return {
          app: appOut(conn, false), repos, pending: q.requestsOf.all(conn.id, user.id).length, linked: ownerGhIds(user.id).length > 0, account: q.linked.get(user.id)?.label || '', waiting: waitingOf(conn, bot),
        };
      }),
    ];
  }

  return {
    id: 'github', label: 'GitHub', scope: 'server', identity: 'oauth', triggers: true, outGapMs,
    how, cleanEvents: cleanGhRule, reply, guide, outKey, status, checkScopes, onDisconnect, onBotDeleted, attach, routes, sweep,
    paths: {
      'POST /hooks/github-app': hook,
      'GET /o/github/manifest/([A-Za-z0-9_-]{43})': manifestPage,
      'GET /o/github/start/([A-Za-z0-9_-]{43})': start,
      'GET /o/github/created': created,
      'GET /o/github/callback': callback,
    },
    /** 시험·실제 확인: 받은 뒤 처리 중인 일이 모두 끝날 때까지 */
    idle: async () => { while (pending.size) await Promise.all([...pending]); },
    /** 시험: 충돌 다시 보기를 기다리지 않고 지금 */
    recheckNow: (repo, numbers) => { const conn = appConn(); return conn ? recheck(conn.id, repo, numbers) : []; },
    close: () => { for (const t of timers) clearTimeout(t); timers.clear(); },
  };
}
