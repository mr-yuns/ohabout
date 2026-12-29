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
//   GET    /api/svc-connect/github                    { app(관리자: 번호·설치 수·마지막 전달), usable, installs(내 것), pending(조직 승인 대기), linked(내 GitHub 계정), left(내가 끊은 계정 수) }
//   POST   /api/svc-connect/github/manifest           (관리자) { name, public?, baseUrl?(GHES), org? } → { url }  브라우저로 열 주소(매니페스트를 GitHub 로 보내는 쪽)
//   POST   /api/svc-connect/github/app                (관리자) { appId, slug, privateKey, webhookSecret, clientId, clientSecret, baseUrl? }  손으로 입력(앱 번호로 확인)
//   POST   /api/svc-connect/github/app/key            (관리자) { privateKey }  개인 키 바꾸기(GitHub 에서 새로 만든 키, 앱 번호로 확인)
//   POST   /api/svc-connect/github/app/webhook-secret (관리자) 웹훅 비밀값 바꾸기(서버가 만들어 GitHub 앱 설정에 넣음, 옛 값은 10분 더 받음)
//   GET    /api/svc-connect/github/deliveries         (관리자) 최근 전달 20개(시각·이벤트·결과 코드)
//   POST   /api/svc-connect/github/link               → { url }  GitHub 로그인(앱 사용자 인증)으로 내 계정 잇기 + 내가 쓸 수 있는 설치 가져오기
//   POST   /api/svc-connect/github/install { botId? } → { url }  설치 화면(저장소 고르기). 돌아오면 같은 일을 해요
//   DELETE /api/svc-connect/github/installs/:id       이 설치를 ohabout 에서 잊기(GitHub 쪽 앱 제거는 GitHub 에서)
//   GET    /api/svc-connect/github/left               → { left: [{ installationId, account }] }  내가 끊었고 GitHub 에 아직 설치된 계정
//   POST   /api/svc-connect/github/installs/:id/again → { connected } 끊은 계정 다시 연결(이 사람 것인지 GitHub 에 다시 확인) 또는 { url }(확인하지 못해 GitHub 로그인으로)
//   GET    /api/svc-bots/:id/github                   { app, repos(고를 수 있는 저장소), pending, linked, left, waiting(기다리는 PR: CI·리뷰·충돌) }
// 브라우저 쪽(로그인 없음, state 한 번 쓰기 1시간): GET /o/github/manifest/:state · /o/github/created · /o/github/callback
//   · /o/github/start/:state: 잇기·설치의 첫 주소(link·install 이 돌려주는 url). 이 브라우저에 쿠키를 심고 "어느 ohabout 계정에 잇는지"를 보여 준 뒤
//     [계속]으로 GitHub 에 가요. callback 은 그 쿠키가 있어야 받아요(보안 검토 2번, oauthStart.js).
import { keyedError } from '../keyedError.mjs';
import { createFairSlots } from '../fairSlots.js';
import { MERGE_UNSEEN, PR_FILL_PAGES, checkFailKey, createReadLine, reachable } from './extShared.js';
import { createPrRows, swapUrl } from './prRows.js';
import { createNames, pickedId, pickedName } from './repoNames.js';
import { createSafeFetch } from './safeFetch.js';
import { standalonePage } from '../ohabout-site/standalone.mjs';
import { errorText, flowLocale, tOf } from './connText.mjs';
import { sentBefore } from './extShared.js';
import crypto from 'node:crypto';
import { verify } from '../hookPresets/verify.mjs';
import { clearStartCookie, newStartCookie, startCookieOk, startPage } from './oauthStart.js';
import { GH_PERMISSIONS, GH_SUBSCRIBE, calledText, cleanGhRule, ghRuleFromHook, ghCalls, ghClassify, ghConflictEvent, ghEventText, ghRuleSkip, isGhRepo } from '../hookPresets/github.mjs';
import { readHookBody, refuseTooLarge } from '../svcTriggers.js';
import { trimSlash } from '../trimSlash.mjs';
import { PR_STATE_UNSEEN } from '../db.js';

export const GH_BODY_MAX = 5 * 1024 * 1024; // GitHub 웹훅은 25MB 까지지만 서비스 봇에 쓸 것은 5MB 안
export const GH_WAIT_MS = 30 * 24 * 3600e3; // 조직 소유자 승인을 기다린다고 보여 주는 기간. 거절은 GitHub 이 알려 주지 않아서, 이만큼 지나면 기다리지 않는 것으로 봐요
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

// 끝나는 쪽 화면: 글은 사전 server.conn.<name>.title·text(자리 값 params), 언어는 flowLocale. text 를 주면 그 글을 본문으로. tone: ok(됨)·wait(승인을 기다림)·bad(안 됨)
function page(locale, name, { tone = 'ok', params, text } = {}) {
  const t = tOf(locale);
  const title = t(`server.conn.${name}.title`, params);
  return standalonePage({
    title, kind: tone === 'wait' ? '' : tone, glyph: { bad: 'alert', wait: 'clock' }[tone] || 'check', lang: locale,
    body: `<h1>${html(title)}</h1><p>${html(text ?? t(`server.conn.${name}.text`, params))}</p>${tone === 'bad' ? '' : `<p class="small">${html(t('server.conn.page.closeNote'))}</p>`}`,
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
const CI_BAD = ['failure', 'timed_out', 'action_required', 'startup_failure', 'cancelled'];

export function createGithubProvider({ fetchImpl = globalThis.fetch, outGapMs = 750, recheckMs = [30e3, 120e3], waitAfterMs = GH_WAIT_AFTER_MS, contextComments = 10, reachMs = GH_REACH_MS, allowLocal = false } = {}) {
  const netFetch = createSafeFetch({ allowLocal, fetchImpl });
  let x = null; // attach 로 받은 서버 쪽(db·clock·svc·connect …)
  let q = null;
  let prs = null; // PR 줄(prRows.js)
  const tokens = new Map(); // `${연결}:${설치}:${저장소 번호(모르면 이름)}:${쓰기}` → { token, exp }
  const reach = new Map(); // `${연결}:${주인}:${저장소 번호(모르면 이름)}` → { ok, at } 주인이 지금도 그 저장소에 닿는지(설치 토큰으로 다시 확인, reachMs 동안 기억)
  const pending = new Set(); // 받은 뒤 처리 중인 일(시험이 기다림)
  const timers = new Set();
  const slots = createFairSlots({ soft: INFLIGHT_MAX, hard: INFLIGHT_HARD }); // IP 묶음(server.js ipGroup, req.hookIp)마다 공평하게
  const track = (p) => { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); return p; };
  const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); track(Promise.resolve().then(fn).catch(() => {})); }, ms); t.unref?.(); timers.add(t); };
  const line = createReadLine({ gapMs: Math.min(outGapMs, 200), later, track });

  // 저장소는 { id: 번호, name: 이름 }으로 다녀요. 번호로 알아보고 이름은 보여 줄 때와 GitHub 주소에만 써요(repoNames.js)
  const names = createNames({
    provider: 'github', ctx: () => x, isName: isGhRepo,
    ask: async (conn, id, inst) => (await mint(conn, secretOf(conn), { id }, false, inst)).name,
    // 사람마다 고를 수 있는 저장소 목록
    extra: (connId, held) => q.allInstalls.all(connId).flatMap((i) => json(i.repos, []).filter((r) => r.id && held.has(r.name)).map((r) => ({ id: String(r.id), name: r.name }))),
    place: (connId, moves, learned) => [...prs.place(connId, moves), ...[...learned].filter(([name]) => prs.dropRepo(connId, { name })).map(([, id]) => id)],
    moved: (conn, { now, teach, again }) => {
      for (const i of q.allInstalls.all(conn.id)) {
        const list = json(i.repos, []);
        const next = list.map((r) => { const id = r.id ?? (Number(teach.get(r.name)) || undefined); return { ...r, ...(id ? { id } : {}), name: now.get(String(id)) || r.name }; });
        if (next.some((r, n) => r.name !== list[n].name || r.id !== list[n].id)) q.setRepos.run(JSON.stringify(next), x.clock(), conn.id, i.installation_id, i.user_id);
      }
      for (const id of again) fill(conn.id, { id, name: names.seen(conn.id, id, '') });
    },
  });

  // ---------- 바탕

  function attach(ctx) {
    x = ctx;
    const { db } = ctx;
    names.attach();
    prs = createPrRows(db);
    q = {
      app: db.prepare("SELECT * FROM svc_connections WHERE scope = 'server' AND provider = 'github' ORDER BY id DESC LIMIT 1"),
      installsOf: db.prepare('SELECT * FROM svc_gh_installs WHERE connection_id = ? AND user_id = ? ORDER BY account'),
      allInstalls: db.prepare('SELECT * FROM svc_gh_installs WHERE connection_id = ?'),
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
      leave: db.prepare('INSERT OR IGNORE INTO svc_gh_left (connection_id, installation_id, user_id) VALUES (?, ?, ?)'),
      left: db.prepare('SELECT 1 FROM svc_gh_left WHERE connection_id = ? AND installation_id = ? AND user_id = ?'),
      leftOf: db.prepare('SELECT installation_id FROM svc_gh_left WHERE connection_id = ? AND user_id = ? LIMIT 50'),
      leftCount: db.prepare('SELECT COUNT(*) AS n FROM svc_gh_left WHERE connection_id = ? AND user_id = ?'),
      loginIds: db.prepare("SELECT ext_id FROM ext_identities WHERE provider = 'github' AND how = 'oauth' AND user_id = ?"),
      rejoin: db.prepare('DELETE FROM svc_gh_left WHERE connection_id = ? AND installation_id = ? AND user_id = ?'),
      dropLeft: db.prepare('DELETE FROM svc_gh_left WHERE connection_id = ? AND installation_id = ?'),
      dropConnLeft: db.prepare('DELETE FROM svc_gh_left WHERE connection_id = ?'),
      addRequest: db.prepare('INSERT INTO svc_gh_requests (connection_id, user_id, ext_id, account_id, created_at) VALUES (?, ?, ?, ?, ?)'),
      sameRequest: db.prepare('DELETE FROM svc_gh_requests WHERE connection_id = ? AND user_id = ? AND account_id = ?'),
      requestCount: db.prepare('SELECT COUNT(*) AS n FROM svc_gh_requests WHERE connection_id = ? AND user_id = ? AND created_at > ?'),
      dropRequests: db.prepare("DELETE FROM svc_gh_requests WHERE connection_id = ? AND user_id = ? AND account_id IN ('', ?)"),
      dropOldRequests: db.prepare("DELETE FROM svc_gh_requests WHERE connection_id = ? AND user_id = ? AND account_id IN ('', ?) AND id <> ?"),
      purgeRequests: db.prepare('DELETE FROM svc_gh_requests WHERE created_at <= ?'),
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
      dropUnseenPrs: db.prepare(PR_STATE_UNSEEN),
      dropInstallPrs: db.prepare('DELETE FROM svc_gh_pr_state WHERE connection_id = ? AND installation_id = ?'),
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
    } catch (e) {
      if (e && e.status === undefined && !e.down) e.down = ac.signal.aborted ? 'slow' : 'net'; // 닿지 못한 까닭(checkFailKey 가 갈라 말해요)
      throw e;
    } finally { clearTimeout(timer); }
  }
  const jwtOf = (s) => `Bearer ${appJwt(s.appId, s.pem, x.clock())}`;

  const PERMISSIONS = { r: { issues: 'read', pull_requests: 'read', metadata: 'read' }, w: { issues: 'write', pull_requests: 'write' }, c: { checks: 'read', metadata: 'read' } };
  /** 그 저장소가 든 설치들(first 부터). 번호를 모르는 옛 목록은 이름으로 봐요 */
  const installsWith = (connId, at, first = null) => [...new Set([first, ...q.allInstalls.all(connId).filter((i) => !i.suspended && json(i.repos, []).some((r) => sameRepo(at, r))).map((i) => i.installation_id)])].filter(Boolean);
  /** 같은 저장소인지: 둘 다 번호를 알면 번호로, 한쪽이라도 모르면 이름으로 */
  const sameRepo = (at, r) => (at.id && r.id ? String(r.id) === String(at.id) : r.name === at.name);
  /**
   * 새 설치 토큰: 저장소 하나 + 쓰기(w: Issues·Pull requests)·읽기(r)·CI 읽기(c)로 좁혀 만들어요. 번호로 좁히면 다른 저장소에는 닿지 않고, 답에 그 번호의 지금 이름이 와요.
   * → { token, id, name } (답에 저장소가 없으면 id·name 은 '')
   */
  async function mint(conn, s, at, write = false, first = null) {
    const kind = write === 'checks' ? 'c' : write ? 'w' : 'r';
    const body = at.id ? { repository_ids: [Number(at.id)], permissions: PERMISSIONS[kind] } : { repositories: [at.name.split('/')[1]], permissions: PERMISSIONS[kind] };
    let failed = keyedError('errors.gh_no_target', undefined, { status: 404 });
    for (const installation of at.id ? installsWith(conn.id, at, first) : [first]) {
      let r;
      try { r = await gh(s.apiUrl, 'POST', `/app/installations/${Number(installation)}/access_tokens`, { auth: jwtOf(s), body }); } catch (e) {
        failed = e;
        if ([403, 404, 422].includes(e?.status)) continue; // 이 설치에는 그 저장소가 없어요
        throw e;
      }
      if (!r?.token) throw keyedError('errors.gh_no_install_token', undefined, { status: 502 });
      const exp = Date.parse(r.expires_at || '') || x.clock() + 3600e3;
      const repo = (Array.isArray(r.repositories) ? r.repositories : []).find((one) => (at.id ? String(one?.id) === String(at.id) : one?.full_name));
      tokens.set(`${conn.id}:${installation}:${at.id || at.name}:${kind}`, { token: r.token, exp });
      if (tokens.size > 2000) for (const [k, v] of tokens) if (v.exp < x.clock()) tokens.delete(k);
      return { token: r.token, id: repoIdOf(repo) ? String(repo.id) : '', name: isGhRepo(repo?.full_name) ? repo.full_name : '' };
    }
    throw failed;
  }
  /** 설치 토큰을 끝나기 5분 전까지 다시 써요. 새로 만들었으면 답에 적힌 번호와 이름으로 적어 둔 것을 맞춰요 */
  async function installToken(conn, s, installation, at, write) {
    const hit = tokens.get(`${conn.id}:${installation}:${at.id || at.name}:${write === 'checks' ? 'c' : write ? 'w' : 'r'}`);
    if (hit && hit.exp - x.clock() > GH_TOKEN_EARLY_MS) return hit.token;
    const made = await mint(conn, s, at, write, installation);
    if (made.id && made.name) await names.settle(conn, { facts: [{ id: made.id, name: made.name }] });
    return made.token;
  }
  /** 그 저장소의 API 부르기(저장소 하나로 좁힌 토큰으로). path 는 /repos/<저장소> 뒤 */
  async function inRepo(conn, s, installation, at, write, method, path, body) {
    const token = await installToken(conn, s, installation, at, write);
    return gh(s.apiUrl, method, `/repos/${names.nameNow(conn.id, at.id) || at.name}${path}`, { auth: `Bearer ${token}`, body });
  }
  /**
   * 그 저장소에 글 쓰기. 쓰기 바로 앞에서 그 번호의 지금 이름을 GitHub 에 물어 그 이름으로 써요. 이름을 다른 저장소가 이어 쓰고 있어도 그쪽에는 쓰지 않고,
   * 지금 이름을 알 수 없으면 쓰지 않고 던져요(부른 쪽이 "답을 올리지 못했어요"로 알려요).
   */
  async function writeIn(conn, s, installation, at, method, path, body) {
    if (!at.id) return inRepo(conn, s, installation, at, true, method, path, body);
    // 아직 글을 쓰기 전이라 GitHub 가 잠깐 답하지 못하거나(5xx) 연결이 바로 끊기면(net) 보내는 쪽이 다시 해도 두 번 올라가지 않아요.
    // 10초를 다 기다린 것(slow)은 다시 하지 않아요: 앱이 20초에 그만 기다려요
    const made = await mint(conn, s, at, true, installation).catch((e) => { if ((e?.status >= 500 || e?.down === 'net') && e.retryAfter === undefined) e.retryAfter = 1; throw e; });
    if (!made.name) throw keyedError('errors.gh_no_target', undefined, { status: 409 });
    await names.settle(conn, { facts: [{ id: made.id, name: made.name }] });
    return gh(s.apiUrl, method, `/repos/${made.name}${path}`, { auth: `Bearer ${made.token}`, body });
  }

  // ---------- 설치(사람마다)

  const repoIdOf = (r) => (Number.isSafeInteger(r?.id) && r.id > 0 ? r.id : 0);
  const reposOut = (list) => (Array.isArray(list) ? list : []).filter((r) => isGhRepo(r?.full_name)).slice(0, 1000).map((r) => ({ name: r.full_name, private: r.private !== false, ...(repoIdOf(r) ? { id: r.id } : {}) }));
  function saveInstall(conn, userId, inst, repos) {
    const t = x.clock();
    q.putInstall.run(conn.id, Number(inst.id), userId, clip(inst.account?.login, 100), clip(inst.account?.type, 20), clip(inst.account?.id, 40), clip(inst.repository_selection, 20),
      JSON.stringify(reposOut(repos)), inst.suspended_at ? 1 : 0, t, t);
  }
  /**
   * 저장소 목록을 쪽마다 끝까지(열 쪽까지) 읽어요. 읽는 사이 앞쪽이 바뀌면 뒤가 밀려 빠뜨린 것이 있을 수 있어,
   * 앞쪽들을 한 번 더 받아 견주고 다르면 처음부터 다시 읽어요(세 번까지). 하나가 빠지고 하나가 들어오면 수는 그대로라 저장소로 견줘요.
   */
  async function repoPages(api, path, auth, tries = 3) {
    const read = (page, at = page) => gh(api, 'GET', `${path}?per_page=100&page=${page}`, { auth }).catch((e) => { e.page = at; throw e; });
    const listed = (r) => [r?.total_count, ...(r?.repositories || []).map((one) => one?.id || one?.full_name)].join();
    const pages = [];
    let steady = true;
    do {
      pages.push(await read(pages.length + 1));
      steady &&= pages.at(-1)?.total_count === pages[0]?.total_count;
    } while (pages.length < 10 && pages.at(-1)?.repositories?.length === 100 && pages.at(-1).total_count > pages.length * 100);
    if (steady && pages.length > 1 && tries > 1) steady = (await Promise.all(pages.slice(0, -1).map((_, i) => read(i + 1, pages.length)))).every((r, i) => listed(r) === listed(pages[i]));
    return steady || tries <= 1 ? pages.flatMap((r) => r?.repositories || []) : repoPages(api, path, auth, tries - 1);
  }
  const joining = new Set(); // 지금 읽는 사람 { conn, id: 고른 계정, userId, cut: 읽는 사이 다른 창에서 그 계정을 끊었는지, news: 읽는 사이 GitHub 알림이 온 계정들, gone: 그 가운데 앱을 지운 것, joined: 고른 계정을 저장했는지 }
  /**
   * 사용자 토큰으로 이 앱의 내 설치들과 그 안에서 내가 닿는 저장소를 가져와 기록해요(잇기·설치 뒤). 내가 끊은 설치는 이번에 다시 고른 것(picked)만 → { n: 쓸 수 있는 설치 수, cut: 고른 것을 읽는 사이 끊었는지 }.
   * 읽지 못한 계정은 있던 저장소를 그대로 두고, 나머지를 마친 뒤 던져요. 고른 계정이 연결됐으면 다른 계정을 읽지 못한 것은 넘어가요.
   * 읽는 사이 GitHub 알림(앱을 지움·저장소를 바꿈)이 온 계정은 읽은 것이 옛것일 수 있어 저장하지 않고 처음부터 다시 읽어요(세 번까지).
   */
  async function syncUserInstalls(conn, s, userToken, userId, picked = 0, asked = 0) { // asked: 방금 적은 승인 대기 줄. 전에 설치한 것을 다시 읽었다고 지우지 않아요
    const mine = { conn: conn.id, id: picked, userId, cut: false, news: new Set(), gone: new Set(), joined: false, asked };
    joining.add(mine);
    try {
      for (let left = 2; ; left -= 1) {
        mine.news.clear();
        const n = await readInstalls(conn, s, userToken, userId, mine, !left);
        if (n !== null) return { n, cut: mine.cut };
      }
    } finally { joining.delete(mine); }
  }
  /** 한 번 읽기 → 쓸 수 있는 설치 수. 알림이 와서 다시 읽어야 하면 null(last 면 읽은 대로 저장) */
  async function readInstalls(conn, s, userToken, userId, mine, last) {
    const picked = mine.id;
    const auth = `Bearer ${userToken}`;
    const r = await gh(s.apiUrl, 'GET', '/user/installations?per_page=100', { auth });
    const list = (Array.isArray(r?.installations) ? r.installations : []).filter((inst) => Number.isSafeInteger(Number(inst?.id)));
    list.sort((a, b) => (Number(b.id) === picked) - (Number(a.id) === picked)); // 고른 계정부터
    const seen = new Set(list.map((inst) => Number(inst.id)));
    const here = () => x.connect.connection(conn.id) && x.connect.alive(userId); // GitHub 를 기다리는 사이 앱을 끊었거나 계정을 지웠으면 그만둬요
    let failed = null;
    const stale = (id) => mine.gone.has(id) || (!last && mine.news.has(id)); // GitHub 의 목록은 지운 뒤에도 잠깐 옛것일 수 있어요
    for (const inst of list) {
      const id = Number(inst.id);
      let repos;
      try { repos = await repoPages(s.apiUrl, `/user/installations/${id}/repositories`, auth); } catch (e) {
        if (!here()) return 0;
        if (e.page > 1 || ![403, 404].includes(e.status)) { // 볼 수 없다는 답이 아니면 읽지 못한 것이에요(한도는 429 로 와요)
          failed ||= e;
          continue;
        }
        repos = [];
      }
      if (!here()) return 0;
      await names.settle(conn, { facts: repos.filter(repoIdOf).map((one) => ({ id: one.id, name: one.full_name })) });
      if (!here()) return 0;
      if (stale(id) || (id === picked ? mine.cut : q.left.get(conn.id, id, userId))) continue; // 묻는 사이에 끊었어도
      saveInstall(conn, userId, inst, repos);
      if (id !== picked) continue;
      q.rejoin.run(conn.id, id, userId); // 끊은 표시는 저장할 때 거둬요: 그 전에 서버가 꺼지면 끊은 채예요
      mine.joined = true;
    }
    if (!last && [...mine.news].some((id) => seen.has(id) || hasInstall(conn, id, userId))) return null;
    for (const row of q.installsOf.all(conn.id, userId)) if (!seen.has(row.installation_id)) q.dropMine.run(conn.id, row.installation_id, userId);
    const own = q.installsOf.all(conn.id, userId), n = own.length;
    for (const row of own) q.dropOldRequests.run(conn.id, userId, row.account_id, mine.asked);
    if (failed && !mine.joined) throw failed;
    return n;
  }
  /** 내가 끊은 계정 가운데 GitHub 에 아직 설치된 것(멈춘 것은 빼고). GitHub 에서 지운 것은 적어 둔 것도 거둬요 */
  async function leftInstalls(conn, s, userId) {
    const list = await Promise.all(q.leftOf.all(conn.id, userId).map(async ({ installation_id: id }) => {
      try {
        const inst = await gh(s.apiUrl, 'GET', `/app/installations/${id}`, { auth: jwtOf(s) });
        return inst?.account?.login && !inst.suspended_at ? { installationId: id, account: clip(inst.account.login, 100) } : null;
      } catch (e) { if (e?.status === 404) q.dropLeft.run(conn.id, id); return null; }
    }));
    return list.filter(Boolean);
  }
  /**
   * 이 설치가 지금도 이 사람 것인지 GitHub 에 물어, 닿는 저장소들을 돌려줘요. 확인하지 못하면 null.
   * 로그인으로 확인한 본인 계정이면 모두, 조직이나 남의 계정이면 저장소마다 권한을 봐요. 공개 저장소는 누구나 읽을 수 있어서 읽기만으로는 증거가 아니에요.
   * 조직의 저장소가 한 쪽을 넘거나 답에 거절이 섞이면, 일부만 담지 않고 확인하지 못한 것으로 봐요(GitHub 로그인이면 내가 닿는 것을 모두 받아요).
   */
  async function reposNow(s, userId, inst) {
    const ids = q.loginIds.all(userId).map((r) => r.ext_id);
    if (!ids.length) return null;
    const auth = `Bearer ${(await gh(s.apiUrl, 'POST', `/app/installations/${Number(inst.id)}/access_tokens`, { auth: jwtOf(s), body: { permissions: { metadata: 'read' } } }))?.token}`;
    if (inst.account?.type === 'User' && ids.includes(String(inst.account.id))) return repoPages(s.apiUrl, '/installation/repositories', auth);
    const got = await gh(s.apiUrl, 'GET', '/installation/repositories?per_page=100', { auth });
    const repos = (got?.repositories || []).filter((r) => isGhRepo(r?.full_name));
    if (got?.total_count > (got?.repositories || []).length) return null;
    let refused = false;
    const none = (e) => { if (e?.status === 403) refused = true; else if (e?.status !== 404) throw e; return null; };
    const reads = new Set();
    let sure = false;
    for (const extId of ids) {
      const login = (await gh(s.apiUrl, 'GET', `/user/${encodeURIComponent(extId)}`, { auth }).catch(none))?.login;
      for (let i = 0; login && i < repos.length; i += 10) {
        await Promise.all(repos.slice(i, i + 10).map(async (r) => {
          const can = (await gh(s.apiUrl, 'GET', `/repos/${r.full_name}/collaborators/${encodeURIComponent(login)}/permission`, { auth }).catch(none))?.permission;
          if (!['admin', 'maintain', 'write', 'triage', 'read'].includes(can)) return;
          reads.add(r);
          if (can !== 'read' || r.private !== false) sure = true;
        }));
      }
    }
    return sure && !refused ? repos.filter((r) => reads.has(r)) : null;
  }
  const hasInstall = (conn, id, userId) => q.installsOf.all(conn.id, userId).some((i) => i.installation_id === id);
  /** 끊은 계정을 다시 연결해요. → 연결했는지(이 사람 것인지 확인하지 못했으면 false) */
  async function rejoin(conn, s, userId, id) {
    let inst;
    let repos;
    try {
      inst = await gh(s.apiUrl, 'GET', `/app/installations/${id}`, { auth: jwtOf(s) });
      repos = inst?.suspended_at ? null : await reposNow(s, userId, inst);
    } catch (e) {
      if (!inst && e?.status === 404) { q.dropLeft.run(conn.id, id); throw new x.HttpError(404, 'no_install', 'errors.no_install'); }
      throw new x.HttpError(502, 'gh_check_failed', checkFailKey(e, { refused: 'errors.ext_down' }), undefined, { label: 'GitHub' });
    }
    if (!repos) return false;
    await names.settle(conn, { facts: repos.filter(repoIdOf).map((one) => ({ id: one.id, name: one.full_name })) });
    if (x.connect.connection(conn.id) && x.connect.alive(userId) && hasInstall(conn, id, userId)) return true; // 다른 기기에서 함께 눌러 먼저 연결됨
    if (!x.connect.connection(conn.id) || !x.connect.alive(userId) || !q.left.get(conn.id, id, userId)) throw new x.HttpError(404, 'no_install', 'errors.no_install'); // GitHub 를 기다리는 사이 앱을 끊었거나 지웠거나 계정을 지웠어요
    saveInstall(conn, userId, inst, repos);
    q.rejoin.run(conn.id, id, userId);
    q.dropRequests.run(conn.id, userId, clip(inst.account?.id, 40));
    return true;
  }
  const installsOut = (rows) => rows.map((i) => ({
    installationId: i.installation_id, account: i.account, accountType: i.account_type, selection: i.repo_selection, repos: json(i.repos, []), suspended: !!i.suspended, updatedAt: iso(i.updated_at),
  }));
  /**
   * 내 설치마다 그 저장소를 보는 내 봇들의 이름(설치를 빼면 멈추는 봇). 같은 저장소에 내 다른 설치로도 닿으면 멈추지 않으니 넣지 않아요.
   * 같은 설치를 다른 사람도 쓸 수 있어서 남의 봇은 이름도 수도 싣지 않아요.
   */
  function installsMine(conn, userId) {
    const rows = q.installsOf.all(conn.id, userId);
    const bots = x.connect.botsOfConn(conn.id).filter((b) => b.owner_id === userId).map((b) => {
      const k = x.connect.connectorOf(b.id, 'github');
      return { name: b.name, at: json(k?.scopes, []).map((name) => ({ id: pickedId(k, name), name })) };
    });
    const sees = (row, at) => json(row.repos, []).some((r) => sameRepo(at, r));
    return installsOut(rows).map((out, i) => ({
      ...out, botNames: bots.filter((b) => b.at.some((at) => sees(rows[i], at) && !rows.some((o, j) => j !== i && !o.suspended && sees(o, at)))).map((b) => b.name),
    }));
  }
  /** 이 사람이 고를 수 있는 저장소(내가 확인한 설치, 멈추지 않은 것) → Map(이름 → { installationId, private, id? }) */
  function reposOf(conn, userId) {
    const out = new Map();
    for (const i of q.installsOf.all(conn.id, userId)) if (!i.suspended) for (const r of json(i.repos, [])) out.set(r.name, { installationId: i.installation_id, private: r.private, account: i.account, id: r.id });
    return out;
  }
  /** 이 사람이 고를 수 있는 저장소 가운데 그 저장소 → { installationId, id? } 또는 undefined */
  const haveOf = (conn, userId, at) => [...reposOf(conn, userId)].find(([name, r]) => sameRepo(at, { id: r.id, name }))?.[1];

  /**
   * 주인이 지금도 그 저장소에 닿는지(fix-review 11): 기록해 둔 설치(reposOf)에 더해, 이벤트마다 설치 토큰으로 GitHub 에 다시 물어요
   * (GET /user/{id} → GET /repos/{repo}/collaborators/{login}/permission). 조직에서 빠진 주인은 기록이 남아 있어도 더는 받지 않아요.
   * 답(닿음·안 닿음)은 reachMs 동안 기억하고, 잠깐의 실패(네트워크·5xx·한도)는 기억하지 않고 이번에는 받지 않아요.
   */
  async function ownerReaches(conn, s, ownerId, at) {
    const have = haveOf(conn, ownerId, at);
    if (!have || !s) return false;
    const key = `${conn.id}:${ownerId}:${at.id || at.name}`;
    const hit = reach.get(key);
    if (hit && x.clock() - hit.at < reachMs) return hit.ok;
    let ok = false;
    try {
      for (const id of ownerGhIds(ownerId)) {
        let u;
        try { u = await gh(s.apiUrl, 'GET', `/user/${encodeURIComponent(id)}`, { auth: `Bearer ${await installToken(conn, s, have.installationId, at, false)}` }); } catch (e) { if (e?.status === 404) continue; throw e; }
        if (!u?.login) continue;
        let p;
        try { p = await inRepo(conn, s, have.installationId, at, false, 'GET', `/collaborators/${encodeURIComponent(u.login)}/permission`); } catch (e) { if (e?.status === 404 || e?.status === 403) continue; throw e; }
        if (['admin', 'maintain', 'write', 'triage', 'read'].includes(p?.permission)) { ok = true; break; }
      }
    } catch { return false; }
    reach.set(key, { ok, at: x.clock() });
    if (reach.size > 2000) for (const [k, v] of reach) if (x.clock() - v.at >= reachMs) reach.delete(k);
    return ok;
  }

  // ---------- 공급자 모양(svcConnect.js)

  const how = (bot, conn, t) => (conn?.ext_account ? [t('server.how.githubMention', { account: conn.ext_account, handle: bot.handle }), t('server.how.label', { handle: bot.handle })] : []);
  const waitsOf = (conn, userId) => q.requestCount.get(conn.id, userId, x.clock() - GH_WAIT_MS).n;
  /**
   * 방금 승인을 요청한 조직의 GitHub 번호. 돌아온 주소에는 어느 조직인지가 없어서, 앱이 받은 설치 요청 목록에서 이 사람(extIds)이 가장 나중에 한 것을 봐요.
   * 설치 화면을 연 때(from)보다 먼저 한 요청은 다른 조직의 것일 수 있어서 보지 않아요(시계가 조금 어긋나도 되게 5분 넉넉히). 모르면 ''
   */
  async function askedAccount(s, extIds, from) {
    try {
      const list = await gh(s.apiUrl, 'GET', '/app/installation-requests?per_page=100', { auth: jwtOf(s) });
      const mine = (Array.isArray(list) ? list : []).filter((r) => r?.account?.id != null && extIds.includes(String(r.requester?.id)) && Date.parse(r.created_at) >= from - 5 * 60e3);
      return clip(mine.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]?.account.id, 40);
    } catch { return ''; }
  }
  /** 승인을 기다린다고 적어요. 같은 조직에 다시 요청하면 새 때로 바꿔 한 줄만 둬요 */
  function addWait(conn, userId, extId, account) {
    q.sameRequest.run(conn.id, userId, account);
    return Number(q.addRequest.run(conn.id, userId, extId, account, x.clock()).lastInsertRowid);
  }
  function status(bot, k, conn) {
    if (!conn) return '';
    const scopes = json(k.scopes, []);
    if (scopes.some((name) => !haveOf(conn, bot.owner_id, { id: pickedId(k, name), name }))) return 'relogin'; // 승인을 기다리는 중이어도, 보던 저장소가 빠진 것은 본인이 할 일이 있어요
    if (!scopes.length && waitsOf(conn, bot.owner_id)) return 'admin';
    return '';
  }
  function checkScopes({ user, scopes, connection }) {
    const have = reposOf(connection, user.id);
    const bad = scopes.find((r) => !isGhRepo(r) || !have.has(r));
    if (bad) throw new x.HttpError(400, 'gh_repo_not_installed', 'errors.gh_repo_not_installed', undefined, { clip: clip(bad, 100) });
  }
  const outKey = (ref) => `inst:${ref?.target?.installation || ''}`;

  /** 답할 곳(ref.target)의 저장소. 번호를 적기 전의 것이면 그 봇이 그 이름으로 적어 둔 번호 */
  const targetOf = (t, botId) => ({ id: String(t.repoId || (botId && pickedId(x.connect.connectorOf(botId, 'github'), t.repo)) || ''), name: t.repo });
  async function reply({ ref, body, marks, since: from, secrets, runId }) {
    const conn = appConn();
    const s = secrets?.connection;
    const t = ref?.target || {};
    if (!conn || !s || !t.installation || !isGhRepo(t.repo)) throw keyedError('errors.gh_no_target', undefined, { status: 409 });
    const run = runId ? x.svc.s$.run.get(runId) : null;
    const at = targetOf(t, run?.bot_id);
    // 주인이 더는 닿지 않는 저장소에는 쓰지 않아요(보안 검토 9번)
    if (run && !(await ownerReaches(conn, s, run.owner_id, at))) throw keyedError('errors.gh_repo_owner_lost', undefined, { status: 403 });
    const call = runId ? q.call.get(runId) : null;
    const since = from ? `&since=${encodeURIComponent(new Date(from).toISOString())}` : '';
    const app = `${conn.ext_account}[bot]`.toLowerCase();
    const written = (path) => sentBefore(marks, (c) => String(c.user?.login).toLowerCase() === app, () => inRepo(conn, s, t.installation, at, true, 'GET', `${path}?per_page=100${since}`));
    let r;
    let postId;
    if (call?.wait_comment_id) {
      r = await writeIn(conn, s, t.installation, at, 'PATCH', `/issues/comments/${call.wait_comment_id}`, { body });
      postId = `c${r?.id}`;
    } else if (t.reviewCommentId && t.number) {
      r = await written(`/pulls/${t.number}/comments`) || await writeIn(conn, s, t.installation, at, 'POST', `/pulls/${t.number}/comments/${t.reviewCommentId}/replies`, { body });
      postId = `rc${r?.id}`;
    } else if (t.number) {
      r = await written(`/issues/${t.number}/comments`) || await writeIn(conn, s, t.installation, at, 'POST', `/issues/${t.number}/comments`, { body });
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
    const r = await writeIn(conn, s, t.installation, targetOf(t), 'POST', `/issues/${t.number}/comments`, { body: text });
    return { postId: `c${r?.id}` };
  }
  function onDisconnect({ connection }) {
    const id = connection?.id;
    if (!id) return;
    for (const k of [...tokens.keys()]) if (k.startsWith(`${id}:`)) tokens.delete(k);
    q.dropConn.run(id); q.dropConnReq.run(id); q.dropConnLeft.run(id); prs.dropConn(id); q.dropConnCalls.run(id); q.dropConnDeliveries.run(id);
  }
  const forgetBot = (botId) => { q.dropBotCalls.run(botId); };
  const onBotDeleted = () => { q.dropUnseenPrs.run(); };

  // ---------- 받기

  const send = (res, status, body) => {
    if (res.headersSent) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const refuse = (res, status, code, message) => send(res, status, { error: { code, message } });

  async function hook(req, res) {
    const conn = appConn();
    if (!conn) return refuse(res, 404, 'not_found', '없는 경로예요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (Number(req.headers['content-length']) > GH_BODY_MAX) return refuseTooLarge(req, res, '본문이 너무 커요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    // 자리를 IP 묶음마다 공평하게(fix-review 12): 몇 IP 가 느린 본문으로 16자리를 다 채워도 받는 중인 것이 없는 IP(GitHub 의 진짜 전달)는 들어와요
    const release = slots.take(req.hookIp || 'unknown');
    if (!release) return refuse(res, 503, 'busy', '잠시 뒤에 다시 보내 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    let body;
    try { body = await readHookBody(req, GH_BODY_MAX); } finally { release(); }
    if (body === null) return refuseTooLarge(req, res, '본문이 너무 커요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    try {
      const s = secretOf(conn);
      const t = x.clock();
      const secrets = [s?.webhookSecret, s?.prevWebhookSecret && s.prevUntil > t ? s.prevWebhookSecret : ''].filter(Boolean);
      let ok = false;
      for (const secret of secrets) if (await verify({ source: 'github', secret }, req.headers, body, t)) { ok = true; break; }
      if (!ok || !x.connect.connection(conn.id)) return refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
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
    const came = x.clock(); // 받은 때: 바깥에 물어보느라 늦어져도 먼저 온 부탁이 나중 것을 덮지 않게(svcConnect holdAsk)
    q.connEvent.run(x.clock(), conn.id);
    if (name === 'ping') return 'ping';
    if (name === 'installation' || name === 'installation_repositories') return onInstallation(conn, s, name, b);
    const at = await locate(conn, name, b);
    const appBot = `${conn.ext_account}[bot]`.toLowerCase();
    const sender = b?.sender || {};
    // 고리 막기 1: 우리 앱이 쓴 글·한 일은 트리거가 아니에요
    const ours = (sender.type === 'Bot' && String(sender.login || '').toLowerCase() === appBot)
      || [b?.comment, b?.review, b?.issue].some((o) => o?.performed_via_github_app && String(o.performed_via_github_app.id) === String(s.appId));
    trackPr(conn, at, name, b);
    if (ours) return 'own';
    const results = [];
    const called = new Set();
    for (const c of ghCalls(name, b, conn.ext_account)) {
      const r = await onCall(conn, s, at, name, b, c, came);
      if (r.bot && c.how !== 'hidden') called.add(r.bot);
      results.push(`call:${r.result}`);
    }
    const ev = classify(at, name, b);
    if (ev) for (const r of await onEvent(conn, s, ev, called)) results.push(`event:${r}`);
    return results.join(',') || (ev ? `${ev.event}:none` : `${name}:skip`);
  }

  /**
   * 소식이 온 저장소 → { id, name }. 적어 둔 이름과 어긋나면 지금 이름을 GitHub 에 물어 함께 맞춰요. 늦게 온 옛 소식에는 옛 이름이 적혀 있어요.
   * 번호는 늘 와요. 번호가 없는 소식은 번호를 모르는 저장소의 것으로만 봐요.
   */
  async function locate(conn, name, b) {
    const said = String(b?.repository?.full_name || '');
    const id = repoIdOf(b?.repository) ? String(b.repository.id) : '';
    if (!id || !isGhRepo(said)) return { id: '', name: said };
    const from = name === 'repository' && b.action === 'renamed' ? b.changes?.repository?.name?.from : '';
    await names.settle(conn, { news: [{ id, name: said, via: Number(b.installation?.id) || null, ...(from ? { was: `${said.split('/')[0]}/${from}`, sure: true } : {}) }] });
    return { id, name: names.nameNow(conn.id, id) || said, ...(from ? {} : { said }) };
  }
  /** 소식 가르기: 저장소를 번호와 지금 이름으로 적어요 */
  function classify(at, name, b) {
    const ev = ghClassify(name, b.repository?.full_name === at.name ? b : { ...b, repository: { ...b.repository, full_name: at.name } });
    return ev && { ...ev, repoId: at.id, url: linkOf(at, ev.url) };
  }
  const linkOf = (at, url) => (at.said && at.said !== at.name ? swapUrl(url, at.said, at.name) : url);
  const atOf = (ev) => ({ id: ev.repoId || '', name: ev.repo });

  function onInstallation(conn, s, name, b) {
    const id = Number(b?.installation?.id);
    if (!Number.isSafeInteger(id)) return 'installation:bad';
    const t = x.clock();
    for (const j of joining) if (j.conn === conn.id) { j.news.add(id); if (name === 'installation') j.gone[b.action === 'deleted' ? 'add' : 'delete'](id); }
    const rows = q.installRows.all(conn.id, id);
    if (name === 'installation') {
      if (b.action === 'deleted') { q.dropInstall.run(conn.id, id); q.dropLeft.run(conn.id, id); q.dropInstallPrs.run(conn.id, id); changedOwners(rows); return 'installation:deleted'; }
      if (b.action === 'suspend' || b.action === 'unsuspend') { q.suspend.run(b.action === 'suspend' ? 1 : 0, t, conn.id, id); changedOwners(rows); return `installation:${b.action}`; }
      if (b.action === 'created') {
        // 조직 소유자가 승인한 설치: 요청한 사람(requester)이 GitHub 계정을 이었으면 그 사람에게 이어요
        const repos = JSON.stringify(reposOut(b.repositories));
        const acct = b.installation.account || {};
        const reqId = b.requester?.id != null ? String(b.requester.id) : '';
        const owner = reqId ? x.connect.resolveIdentity('github', { id: reqId }) : null;
        const users = new Set(rows.map((r) => r.user_id));
        if (owner) users.add(owner);
        if (!users.size) users.add(0);
        for (const u of users) q.putInstall.run(conn.id, id, u, clip(acct.login, 100), clip(acct.type, 20), clip(acct.id, 40), clip(b.installation.repository_selection, 20), repos, 0, t, t);
        if (owner) { q.dropRequests.run(conn.id, owner, clip(acct.id, 40)); q.rejoin.run(conn.id, id, owner); q.dropMine.run(conn.id, id, 0); x.sendTo(owner, { type: 'svc.connections' }); }
        changedOwners(q.installRows.all(conn.id, id));
        return owner ? 'installation:created:linked' : 'installation:created';
      }
      return `installation:${clip(b.action, 30)}`;
    }
    // installation_repositories: 빠진 저장소는 모두에게서 빼고, 더한 저장소는 더한 사람(sender)이 이은 사람이면 그 사람에게만 더해요
    const removed = (b.repositories_removed || []).map((r) => ({ id: r.id, name: String(r.full_name) }));
    for (const r of removed) for (const at of [{ id: r.id || names.idOf(conn.id, r.name), name: r.name }, { name: r.name }]) prs.dropRepo(conn.id, at);
    const added = reposOut(b.repositories_added);
    const adder = b.sender?.id != null ? x.connect.resolveIdentity('github', { id: String(b.sender.id) }) : null;
    for (const row of rows) {
      let list = json(row.repos, []).filter((r) => !removed.some((one) => sameRepo(one, r)));
      if (row.user_id === adder || (row.user_id === 0 && !adder)) list = [...list.filter((r) => !added.some((one) => sameRepo(one, r))), ...added];
      q.setRepos.run(JSON.stringify(list), t, conn.id, id, row.user_id);
    }
    // 이미 설치한 조직에 저장소를 더하는 것으로 승인하면 설치 소식(installation)은 오지 않고 여기로 와요
    const asker = b.action === 'added' && b.requester?.id != null ? x.connect.resolveIdentity('github', { id: String(b.requester.id) }) : null;
    if (asker) { q.dropRequests.run(conn.id, asker, clip(b.installation.account?.id ?? rows[0]?.account_id, 40)); x.sendTo(asker, { type: 'svc.connections' }); }
    changedOwners(rows.filter((r) => r.user_id !== asker));
    return `installation_repositories:${b.action}`;
  }
  function changedOwners(rows) {
    for (const u of new Set(rows.map((r) => r.user_id))) if (u) x.sendTo(u, { type: 'svc.connections' });
  }

  /** PR 상태(기다리는 까닭)와 병합 충돌 다시 보기 */
  function trackPr(conn, { id, name: now, said }, name, b) {
    const repo = names.seen(conn.id, id, now);
    if (!repo) return;
    const at = { id, name: repo };
    if (id && prs.place(conn.id, new Map([[id, repo]])).length) fill(conn.id, at); // 이 이름에 남의 줄이나 번호 없는 옛 줄이 있었어요
    const t = x.clock();
    const n = b.pull_request?.number;
    if (name === 'pull_request' && n) {
      const pr = b.pull_request;
      prs.put(conn.id, at, n, { ...prOf(pr, linkOf({ name: now, said }, pr.html_url)), inst: Number(b.installation?.id) || null, priv: b.repository.private !== false, state: pr.merged ? 'merged' : pr.state === 'closed' ? 'closed' : 'open', at: t });
      if (b.action === 'review_requested') prs.review(conn.id, at, n, 'requested', t, t);
      if (['opened', 'reopened', 'synchronize'].includes(b.action)) { prs.ci(conn.id, at, n, 'pending', t, t); recheckLater(conn, at, [n]); }
      return;
    }
    if (name === 'pull_request_review' && n && b.action === 'submitted') {
      const st = String(b.review?.state || '').toLowerCase();
      prs.review(conn.id, at, n, st === 'approved' ? 'approved' : st === 'changes_requested' ? 'changes' : 'commented', t, t);
      return;
    }
    if (name === 'check_suite' || name === 'workflow_run') {
      const o = name === 'check_suite' ? b.check_suite : b.workflow_run;
      const done = b.action === 'completed';
      const ci = !done ? 'pending' : CI_BAD.includes(o?.conclusion) ? 'failed' : 'passed';
      for (const pr of (o?.pull_requests || []).slice(0, 10)) prs.ci(conn.id, at, pr.number, ci, t, t);
      return;
    }
    if (name === 'push' && b.ref === `refs/heads/${b.repository.default_branch}` && !b.deleted) {
      const open = prs.open(conn.id, at);
      if (open.length) recheckLater(conn, at, open);
    }
  }
  const prOf = (pr, url = pr.html_url) => ({ title: pr.title, url, sha: pr.head?.sha, head: pr.head?.ref, base: pr.base?.ref });
  function recheckLater(conn, at, numbers) {
    for (const ms of recheckMs) later(ms, () => recheck(conn.id, at, numbers));
  }
  /** 열린 PR 의 mergeable 을 다시 봐요. 없음 → 있음(false)으로 바뀌면 pr.conflict 이벤트 하나. inLine: 읽는 줄에서 부름(한도에 걸리면 줄이 쉬어요) */
  async function recheck(connId, at, numbers, { inLine = false } = {}) {
    const conn = appConn();
    if (!conn || conn.id !== connId) return [];
    const s = secretOf(conn);
    const out = [];
    for (const n of numbers.slice(0, 50)) {
      const row = prs.get(conn.id, at, n);
      if (!row || row.state !== 'open' || !row.installation_id) continue;
      let pr;
      try { pr = await inRepo(conn, s, row.installation_id, at, false, 'GET', `/pulls/${n}`); } catch (e) { if (inLine) throw e; continue; }
      if (typeof pr?.mergeable !== 'boolean' || !isOf(at, pr)) continue; // 아직 계산 중
      const now = pr.mergeable ? 1 : 0;
      prs.mergeable(conn.id, at, n, now, row.mergeable === MERGE_UNSEEN ? row.updated_at : x.clock());
      if (row.mergeable !== 0 && row.mergeable !== MERGE_UNSEEN && now === 0) {
        const repo = names.nameNow(conn.id, at.id) || at.name;
        const ev = ghConflictEvent({ repo, number: n, title: pr.title || row.title, url: pr.html_url || row.url, installation: row.installation_id, isPrivate: !!row.private, branch: row.head_ref, baseBranch: row.base_ref });
        out.push(...(await onEvent(conn, s, { ...ev, repoId: at.id }, new Set())));
      }
    }
    return out;
  }
  /** 읽은 PR 이 그 저장소의 것인지(공개 저장소는 다른 저장소의 토큰으로도 읽혀요) */
  const isOf = (at, pr) => !at.id || !pr?.base?.repo?.id || String(pr.base.repo.id) === String(at.id);

  // ---------- 저장소를 고른 바로 뒤: 이미 열려 있던 PR 채우기

  const soft = (e) => { if (e?.status === 429) throw e; return null; }; // 권한이 없어 못 읽는 것은 모르는 채로 두고, 한도는 줄이 쉬게 넘겨요
  /** 봇이 저장소를 골라 저장했어요. 번호를 정하고, 새로 고른 곳의 열린 PR 을 뒤에서 한 번 읽어 둬요. 그 뒤로는 웹훅이 이어서 바꿔요. 이벤트는 만들지 않아요 */
  function picked({ bot, connection, scopes }) {
    const have = reposOf(connection, bot.owner_id);
    track((async () => {
      const k = x.connect.connectorOf(bot.id, 'github');
      if (k?.connection_id !== connection.id) return;
      const ids = await names.choose(connection, bot.id, json(k.scopes, []).map((name) => ({ asked: name, id: have.get(name)?.id })));
      q.dropUnseenPrs.run();
      const fresh = new Map(ids.map((id) => [id, { id, name: names.seen(connection.id, id, '') }]));
      for (const name of scopes) if (!names.idOf(connection.id, name)) fresh.set(name, { id: '', name });
      for (const at of fresh.values()) fill(connection.id, at);
    })().catch(() => {}));
  }
  /** 지금도 이 연결로 그 저장소를 보는 봇이 있으면 연결을, 아니면 null(읽는 사이 끊거나 뺐으면 적지 않아요) */
  const stillSeen = (connId, at) => { const conn = appConn(); return conn?.id === connId && names.seen(connId, at.id, at.name) ? conn : null; };
  const askedOf = (pr) => [...(Array.isArray(pr?.requested_reviewers) ? pr.requested_reviewers : []), ...(Array.isArray(pr?.requested_teams) ? pr.requested_teams : [])];
  function addPr(connId, inst, at, pr) {
    if (!Number.isSafeInteger(pr?.number) || !isOf(at, pr)) return;
    const t = Date.parse(pr.updated_at) || x.clock();
    const asked = askedOf(pr).length > 0;
    prs.add(connId, at, pr.number, { ...prOf(pr), inst, priv: pr.base?.repo?.private !== false, mergeable: MERGE_UNSEEN, review: asked ? 'requested' : '', reviewAt: asked ? t : null, at: t });
  }
  /** 열린 PR 읽기를 줄에 세워요. 이 저장소에서 봇들이 일한 PR 은 기다리는 까닭까지 이어서 읽어요 */
  function fill(connId, at) {
    const inst = installsWith(connId, at)[0];
    if (inst && at.name) line.add(`${connId}:${inst}`, `list:${at.id || at.name}`, () => fillRepo(connId, inst, at));
  }
  async function fillRepo(connId, inst, first) {
    let at = first;
    for (let page = 1; page <= PR_FILL_PAGES; page += 1) {
      const conn = stillSeen(connId, at);
      if (!conn) return;
      const list = await inRepo(conn, secretOf(conn), inst, at, false, 'GET', `/pulls?state=open&sort=updated&direction=desc&per_page=100&page=${page}`);
      if (!at.id) at = { ...at, id: names.idOf(connId, at.name) }; // 이름으로 물은 답에서 번호를 알았어요
      if (!Array.isArray(list) || !stillSeen(connId, at)) return;
      for (const pr of list) addPr(connId, inst, at, pr);
      if (list.length < 100) break;
    }
    // 봇이 일한 PR 은 기다리는 까닭까지 바로 보이게 먼저 읽어요(저장소를 뺐다가 다시 고른 때)
    for (const botId of names.botsOf(connId, at.id, at.name)) {
      const bot = x.svc.s$.bot.get(botId);
      for (const w of bot ? workedOn(bot) : []) if (sameRepo(at, w)) readPr(bot, connId, inst, at, w.number);
    }
    const learn = () => { for (const n of prs.unseen(connId, at)) line.add(`${connId}:${inst}`, `merge:${at.id || at.name}#${n}`, () => recheck(connId, at, [n], { inLine: true })); };
    learn();
    for (const ms of recheckMs) later(ms, learn); // GitHub 는 물어본 뒤에 계산해요
  }
  /** 봇이 일한 PR 이 왜 기다리는지(CI·리뷰·충돌) 한 번 읽어요. 이미 아는 PR 이면 아무것도 하지 않아요 */
  function readPr(bot, connId, inst, at, n) {
    const row = prs.get(connId, at, n);
    if (row && (row.state !== 'open' || row.ci_at !== null)) return;
    line.add(`${connId}:${inst}`, `pr:${at.id || at.name}#${n}`, async () => {
      const conn = stillSeen(connId, at);
      if (!conn) return;
      const s = secretOf(conn);
      const was = prs.get(connId, at, n);
      const pr = await inRepo(conn, s, inst, at, false, 'GET', `/pulls/${n}`);
      if (pr?.state !== 'open' || !isOf(at, pr)) return;
      const runs = pr.head?.sha ? await inRepo(conn, s, inst, at, 'checks', 'GET', `/commits/${encodeURIComponent(pr.head.sha)}/check-runs?per_page=100`).catch(soft) : null;
      const reviews = await inRepo(conn, s, inst, at, false, 'GET', `/pulls/${n}/reviews?per_page=100`).catch(soft);
      if (!stillSeen(connId, at)) return;
      const here = { ...at, name: names.seen(connId, at.id, at.name) };
      addPr(connId, inst, here, pr);
      const now = prs.get(connId, here, n);
      if (now?.state !== 'open') return;
      // 읽는 사이 웹훅이 바꾼 칸은 그쪽이 더 새것이에요
      const t = now.updated_at;
      if (now.ci_at === null) { const ci = ciOf(runs?.check_runs); prs.ci(connId, here, n, ci.state, ci.at || t, t); }
      if (now.review_at === (was?.review_at ?? now.review_at)) { const r = reviewOf(pr, reviews, t); prs.review(connId, here, n, r.state, r.at, t); }
      if (now.mergeable === MERGE_UNSEEN && typeof pr.mergeable === 'boolean') prs.mergeable(connId, here, n, pr.mergeable ? 1 : 0, t);
      x.sendTo(bot.owner_id, { type: 'svc.changed', botId: bot.id });
    });
  }
  /** 커밋의 CI 묶음 → { state, at }. 하나라도 실패면 실패, 도는 것이 있으면 기다림 */
  function ciOf(runs) {
    const list = (Array.isArray(runs) ? runs : []).filter((r) => r && typeof r === 'object');
    const when = (xs, key, pickAt) => { const all = xs.map((r) => Date.parse(r[key])).filter(Number.isFinite); return all.length ? pickAt(...all) : 0; };
    const bad = list.filter((r) => CI_BAD.includes(r.conclusion));
    if (bad.length) return { state: 'failed', at: when(bad, 'completed_at', Math.max) };
    const live = list.filter((r) => r.status !== 'completed');
    if (live.length) return { state: 'pending', at: when(live, 'started_at', Math.min) };
    return list.length ? { state: 'passed', at: when(list, 'completed_at', Math.max) } : { state: '', at: 0 };
  }
  /** 낸 리뷰와 아직 기다리는 리뷰어 → { state, at }. 사람마다 마지막 결정만 봐요. 다시 리뷰를 부탁받은 사람의 옛 변경 요청은 끝난 일이에요 */
  function reviewOf(pr, reviews, t) {
    const asked = askedOf(pr);
    const last = new Map();
    for (const r of Array.isArray(reviews) ? reviews : []) if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r?.state) && r.user?.id) last.set(r.user.id, r);
    const said = (state) => [...last.values()].filter((r) => r.state === state && !asked.some((u) => u?.id === r.user.id)).at(-1);
    const changes = said('CHANGES_REQUESTED');
    if (changes) return { state: 'changes', at: Date.parse(changes.submitted_at) || t };
    if (asked.length) return { state: 'requested', at: t };
    const approved = said('APPROVED');
    return approved ? { state: 'approved', at: Date.parse(approved.submitted_at) || t } : { state: '', at: null };
  }

  /** ref(답할 곳)와 맥락 */
  function refOf(ev, extra = {}) {
    return {
      thread: ev.thread, label: ev.label, url: ev.url || '', ...(ev.postId ? { postId: ev.postId } : {}),
      // 이름표를 보는 사람 언어로 다시 그릴 재료(태그·릴리스·배포·보안처럼 낱말이 든 것만, core/serviceBotText.mjs extLabelText)
      ...(ev.lk ? { l10n: { key: 'hooks.extLabel.github', params: { lk: ev.lk, repo: ev.repo ?? '', tail: ev.tail ?? '' } } } : {}),
      target: { installation: ev.installation, repo: ev.repo, ...(ev.repoId ? { repoId: ev.repoId } : {}), ...(ev.number ? { number: ev.number } : {}), ...(ev.commentId ? { commentId: ev.commentId } : {}), ...(ev.reviewCommentId ? { reviewCommentId: ev.reviewCommentId } : {}), ...extra },
    };
  }
  const extUserOf = (u) => (u ? { id: u.id, login: u.login, ...(u.bot ? { bot: true } : {}) } : {});

  async function contextOf(conn, s, ev) {
    if (!ev.number || !ev.installation || !contextComments) return [];
    try {
      const list = await inRepo(conn, s, ev.installation, atOf(ev), false, 'GET', `/issues/${ev.number}/comments?per_page=100`);
      return (Array.isArray(list) ? list : []).filter((c) => `c${c.id}` !== ev.postId).slice(-contextComments).map((c) => ({ author: c.user?.login ? `@${clip(c.user.login, 60)}` : '?', text: String(c.body || '').slice(0, 4000) }));
    } catch { return null; } // 읽지 못함
  }

  async function onCall(conn, s, at, name, b, c, came) {
    const ev = classify(at, name, b);
    if (!ev || !ev.number) return { result: 'no_thread' };
    const bot = q.botsByHandle.get(c.handle, conn.id);
    if (!bot) return { result: 'no_bot' };
    const k = x.connect.connectorOf(bot.id, 'github');
    if (!pickedName(k, at.id, at.name)) {
      x.svc.audit(bot, 'ext_event', { source: 'github', extId: clip(ev.thread, 100), detail: 'ignored:repo' });
      return { result: 'repo', bot: bot.id };
    }
    // 받을 때 다시 봐요(보안 검토 9번·fix-review 11): 주인이 조직에서 빠졌거나 [이 설치 잊기]를 했으면 고를 때 확인한 저장소라도 더는 받지 않아요
    if (!(await ownerReaches(conn, s, bot.owner_id, at))) {
      x.svc.audit(bot, 'ext_event', { source: 'github', extId: clip(ev.thread, 100), detail: 'ignored:no_access' });
      return { result: 'no_access', bot: bot.id };
    }
    if (c.how === 'hidden') return unreadCall(conn, bot, ev, b);
    const near = name === 'issue_comment' || name === 'pull_request_review_comment' || name === 'pull_request_review' ? await contextOf(conn, s, ev) : [];
    const context = [
      ev.title ? { author: ev.author?.login ? `@${clip(ev.author.login, 60)}` : '?', text: `${ev.isPr ? 'PR' : '이슈'} 제목: ${ev.title}${name.startsWith('issue_comment') || name.startsWith('pull_request_review') ? `\n\n${String(b.issue?.body || b.pull_request?.body || '').slice(0, 4000)}` : ''}` } : null, // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
      ...(near || []),
    ].filter(Boolean);
    const extUser = extUserOf(ev.sender);
    const ref = { ...refOf(ev), at: came };
    const text = c.how === 'label' ? `라벨 ohabout:${c.handle} 을 붙여 불렀어요.` : calledText(ev, c, 'github'); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    const r = x.connect.receive({
      provider: 'github', connection: conn, bot, kind: 'call', extUser, ref, depth: ev.sender?.bot ? 1 : 0, fromBot: !!ev.sender?.bot,
      payload: { source: 'github', kind: 'call', event: c.how === 'label' ? 'label.bot' : 'mention', text, ...(c.line ? { line: c.line } : {}), context, ...(near ? {} : { contextMissing: true }), extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url } },
    });
    if (r.result === 'queued') {
      q.addCall.run(r.runId, bot.id, conn.id, ev.installation, ev.repo, ev.number, 'queued', x.clock());
      if (ev.isPr) readPr(bot, conn.id, ev.installation, at, ev.number);
      track(react(conn, s, ev).catch(() => {}));
    } else if (r.result === 'asked' && r.guidance) {
      track(x.connect.guide('github', { connection: conn, bot, ref, extUser, text: `${r.guidance}\n\n— Oh! About 서비스 봇 안내` }).catch(() => {})); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    }
    return { result: r.result, bot: bot.id };
  }
  /** 읽지 못하는 글 안에서 불렀어요(callsIn): 실행하지 않고 같은 곳에 답해요. 한 글에서 여러 봇을 불렀어도 답은 한 번 */
  const told = new WeakSet();
  function unreadCall(conn, bot, ev, b) {
    const extUser = extUserOf(ev.sender);
    const ref = refOf(ev);
    const r = x.connect.receive({ provider: 'github', connection: conn, bot, kind: 'call', extUser, ref, fromBot: !!ev.sender?.bot, hidden: true });
    if (r.guidance && !told.has(b)) { told.add(b); track(x.connect.guide('github', { connection: conn, bot, ref, extUser, text: r.guidance }).catch(() => {})); }
    return { result: r.result, bot: bot.id };
  }
  /** 받음 표시 👀(댓글·리뷰 댓글·이슈/PR 본문) */
  async function react(conn, s, ev) {
    const path = ev.commentId ? `/issues/comments/${ev.commentId}/reactions`
      : ev.postId?.startsWith('rc') ? `/pulls/comments/${ev.postId.slice(2)}/reactions`
        : ev.postId?.startsWith('i') ? `/issues/${ev.number}/reactions` : '';
    if (path) await inRepo(conn, s, ev.installation, atOf(ev), true, 'POST', path, { content: 'eyes' });
  }

  async function onEvent(conn, s, ev, called) {
    const out = [];
    const { text, rawText, rawL10n } = ghEventText(ev);
    for (const t of x.connect.eventTriggers('github', conn.id)) {
      if (called.has(t.bot_id)) continue; // 같은 글로 부른 봇은 부르기로만 한 번
      const bot = x.svc.s$.bot.get(t.bot_id);
      const k = bot && x.connect.connectorOf(bot.id, 'github');
      const repo = bot && pickedName(k, ev.repoId, ev.repo);
      if (!repo) continue;
      if (!(await ownerReaches(conn, s, bot.owner_id, atOf(ev)))) { // 주인이 더는 닿지 않는 저장소(보안 검토 9번, 이벤트마다 GitHub 에 다시 확인)
        x.svc.audit(bot, 'ext_event', { source: 'github', extId: clip(ev.thread, 100), detail: `filtered:no_access:${ev.event}` });
        out.push('no_access');
        continue;
      }
      const rule = json(t.events, {});
      const ids = ownerGhIds(bot.owner_id);
      const own = !!ev.sender && ids.includes(ev.sender.id);
      const canAsk = !!ev.sender && x.connect.canAsk(bot, 'github', extUserOf(ev.sender));
      const skip = ghRuleSkip(rule, { ...ev, repo }, { own, canAsk, ownerIds: ids }); // 규칙이 고른 저장소는 봇이 적어 둔 이름으로 견줘요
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
      if (r.result === 'queued' && ev.isPr && ev.installation) readPr(bot, conn.id, ev.installation, atOf(ev), ev.number);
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
    q.purgeRequests.run(t - GH_WAIT_MS);
    q.purgeDeliveries.run(t - 7 * 24 * 3600e3);
    prs.purge(t - 7 * 24 * 3600e3);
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
          const at = targetOf({ repo: c.repo, ...json(run.ext_ref, null)?.target }, c.bot_id);
          if (create) {
            const r = await writeIn(conn, s, c.installation_id, at, 'POST', `/issues/${c.number}/comments`, { body });
            if (r?.id) { q.setCall.run(state, r.id, c.run_id); x.connect.recordPost('github', `c${r.id}`, c.bot_id, c.run_id, conn.id); }
          } else if (c.wait_comment_id) {
            await writeIn(conn, s, c.installation_id, at, 'PATCH', `/issues/comments/${c.wait_comment_id}`, { body });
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
  const pub = () => trimSlash(String(x.publicUrl || ''));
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
  function manifestOf(name, isPublic, locale) {
    const base = pub();
    return {
      name, url: base, description: tOf(locale)('server.conn.github.appAbout'), public: !!isPublic,
      hook_attributes: { url: `${base}/hooks/github-app`, active: true },
      redirect_url: `${base}/o/github/created`, callback_urls: [`${base}/o/github/callback`],
      request_oauth_on_install: true, setup_on_update: true,
      default_permissions: GH_PERMISSIONS, default_events: GH_SUBSCRIBE,
    };
  }
  /** 앱 비밀값 저장(새로 또는 같은 연결 고치기) */
  function saveApp({ appId, slug, name, pem, webhookSecret, clientId, clientSecret, web, api, owner = null }, userId) {
    const cur = appConn();
    const id = x.connect.saveConnection({
      id: cur?.id ?? null, scope: 'server', ownerId: userId, provider: 'github', baseUrl: web, extAccount: slug, label: clip(name || slug, 120), state: 'ok',
      secret: { appId: String(appId), slug, name: clip(name, 120), pem, webhookSecret, clientId: clientId || '', clientSecret: clientSecret || '', apiUrl: api, webUrl: web, ...ownerOf(owner) },
    });
    tokens.clear();
    return id;
  }
  /** 앱의 주인. 조직의 앱은 GitHub 설정 쪽의 주소가 달라요 */
  const ownerOf = (o) => ({ owner: clip(o?.login, 100), org: o?.type === 'Organization' });
  /** 조직 표시를 적기 전에 만든 앱: 관리자가 연결을 볼 때 한 번 물어 적어 둬요. 그 전에는 개인 앱의 주소예요 */
  let asked = 0;
  async function learnOwner() {
    const conn = appConn();
    const s = conn && asked !== conn.id ? secretOf(conn) : null;
    if (!s || s.org !== undefined) return;
    asked = conn.id;
    try {
      const info = await gh(s.apiUrl, 'GET', '/app', { auth: jwtOf(s) });
      const now = appConn();
      const cur = now?.id === conn.id ? secretOf(now) : null;
      if (cur?.appId !== s.appId || cur.org !== undefined || !ORG_RE.test(String(info?.owner?.login || ''))) return;
      x.connect.saveConnection({ id: now.id, scope: 'server', ownerId: now.owner_id, provider: 'github', baseUrl: now.base_url, extAccount: now.ext_account, label: now.label, state: now.state, secret: { ...cur, ...ownerOf(info.owner) } });
    } catch { asked = 0; } // 다음에 볼 때 다시 물어요
  }
  /** 관리자가 넣은 주소: 모양(ghBase) + 내부 주소가 아닌지(DNS 를 풀어 봄) */
  async function baseOf(raw) {
    let base;
    try { base = ghBase(raw, { allowLocal }); } catch (e) { throw new x.HttpError(400, 'bad_github_url', e.key || e.message, undefined, e.params); }
    try { await netFetch.check(base.api); } catch (e) { throw new x.HttpError(400, e?.blocked ? 'svc_url_blocked' : 'bad_github_url', e?.blocked ? e.key || e.message : 'errors.gh_url_invalid', undefined, e?.blocked ? e.params : undefined); }
    return base;
  }
  /** keyOnly: 개인 키만 바꾸는 창(주소·앱 번호 칸이 없으니 그걸 고치라고 하지 않아요, MA6b-12) */
  async function checkApp(api, appId, pem, { keyOnly = false } = {}) {
    let info;
    try { info = await gh(api, 'GET', '/app', { auth: `Bearer ${appJwt(appId, pem, x.clock())}` }); } catch (e) {
      const refused = 'errors.gh_app_check_failed';
      throw new x.HttpError(400, 'gh_app_check_failed', keyOnly && e?.status === 404 ? refused : checkFailKey(e, { refused, wrong: keyOnly ? '' : 'errors.gh_app_check_failed_2' }), undefined, { label: 'GitHub' });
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
    const locale = flowLocale(row, x.langOf(req));
    if (!row || row.purpose !== 'manifest' || row.expires_at <= x.clock()) return pageOut(res, 404, locale, 'page.expiredSettings', { tone: 'bad' });
    const d = json(row.data, {});
    const t = tOf(locale);
    const target = `${d.web}${d.org ? `/organizations/${d.org}` : ''}/settings/apps/new?state=${encodeURIComponent(st)}`;
    res.writeHead(200, {
      ...PAGE_HEADERS,
      'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${SUBMIT_HASH}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action ${new URL(d.web).origin}`,
    });
    const title = t('server.conn.github.manifestTitle');
    res.end(standalonePage({
      title, lang: locale,
      body: `<h1>${html(title)}</h1><p>${html(t('server.conn.github.manifestGo'))}</p>
<form id="f" class="acts" method="post" action="${html(target)}"><input type="hidden" name="manifest" value="${html(JSON.stringify(manifestOf(d.name, d.public, d.lang)))}"><button type="submit" class="btn">${html(t('server.conn.github.manifestButton'))}</button></form>`,
      script: `<script>${SUBMIT_SCRIPT}</script>`,
    }));
  }

  async function created(req, res) {
    const p = queryOf(req);
    const st = p.get('state');
    const row = stateOf(st, ['manifest']);
    const locale = flowLocale(row, x.langOf(req));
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
    saveApp({ appId: r.id, slug: r.slug, name: r.name, pem: r.pem, webhookSecret: r.webhook_secret, clientId: r.client_id, clientSecret: r.client_secret, web: d.web, api: d.api, owner: r.owner }, row.user_id);
    return pageOut(res, 200, locale, 'github.created', { params: { slug: r.slug } });
  }

  /** 잇기·설치의 첫 주소: 이 브라우저에 쿠키를 심고(state 줄에 해시), 어느 ohabout 계정에 잇는지 보여 준 뒤 [계속]으로 GitHub 에 가요 */
  function start(req, res, [st]) {
    const row = stateOf(st, ['link', 'install']);
    const locale = flowLocale(row, x.langOf(req));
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
    const locale = flowLocale(row, x.langOf(req)); // 시작할 때 줄에 적어 둔 앱의 언어(줄이 없으면 브라우저의 언어)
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
    const done = (name, params, denied = 0, cut = false) => { // cut: 권한이 없어서가 아니라 내가 끊었어요
      x.sendTo(row.user_id, { type: 'svc.connections', ...(denied ? { denied } : {}), ...(cut ? { cut } : {}) });
      if (row.bot_id) x.sendTo(row.user_id, { type: 'svc.changed', botId: row.bot_id });
      return pageOut(res, 200, locale, name, { params, ...(denied ? { tone: 'bad' } : name.startsWith('github.waitOwner') ? { tone: 'wait' } : {}) });
    };
    if (!code) {
      if (action === 'request') {
        const asked = await askedAccount(s, ownerGhIds(row.user_id), row.expires_at - GH_STATE_MS);
        if (!x.connect.connection(conn.id)) return pageOut(res, 409, locale, 'github.noApp', { tone: 'bad' });
        addWait(conn, row.user_id, '', asked);
        return done('github.waitOwner');
      }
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
      const asked = action === 'request' ? await askedAccount(s, [String(me.id)], row.expires_at - GH_STATE_MS) : '';
      if (!x.connect.connection(conn.id)) return pageOut(res, 409, locale, 'github.noApp', { tone: 'bad' });
      try {
        x.connect.linkIdentity({ provider: 'github', extId: String(me.id), userId: row.user_id, how: 'oauth', label: `@${clip(me.login, 60)}` });
      } catch (e) { return pageOut(res, 409, locale, 'github.notLinked', { tone: 'bad', text: errorText(e, locale, tOf(locale)('server.conn.page.tryAgain')) }); }
      const wait = action === 'request' ? addWait(conn, row.user_id, String(me.id), asked) : 0;
      const pick = row.purpose === 'link' ? Number(json(row.data, {}).pick) || 0 : 0; // 앱에서 고른 끊은 계정
      const at = row.purpose === 'install' ? Number(p.get('installation_id')) : pick;
      const { n, cut } = await syncUserInstalls(conn, s, token, row.user_id, at, wait);
      if (n) await x.connect.readopt(conn.id, { ownerId: row.user_id, locale }); // 앱을 다시 만들었으면 끊긴 봇 연결을 이어 붙여요(MA6b-05)
      if (cut && !hasInstall(conn, at, row.user_id)) return done('github.cut', {}, at, true);
      if (pick && !hasInstall(conn, pick, row.user_id)) return done('github.denied', { login: clip(me.login, 60) }, pick);
      if (action === 'request') return done(n ? 'github.waitOwnerMore' : 'github.waitOwnerLinked', { login: clip(me.login, 60) });
      return done('github.linked', { login: clip(me.login, 60), n });
    } catch {
      x.sendTo(row.user_id, { type: 'svc.connections' }); // 읽은 계정까지는 저장했으니 앱이 다시 읽게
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
      ...(admin ? { appId: s?.appId || '', owner: s?.owner || '', settingsUrl: `${conn.base_url}${s?.org ? `/organizations/${s.owner}` : ''}/settings/apps/${conn.ext_account}`, installs: q.installCount.get(conn.id).n, lastDeliveryAt: iso(last?.at ?? null), lastDeliveryStatus: last?.status ?? null, hasOauth: !!(s?.clientId && s?.clientSecret) } : {}),
    };
  }
  /** 이 봇이 요즘(7일) 일한 이슈·PR → [{ id: 저장소 번호, name, number }] */
  function workedOn(bot) {
    const out = new Map();
    for (const r of q.runsOfBot.all(bot.id, x.clock() - 7 * 24 * 3600e3)) {
      const t = json(r.ext_ref, null)?.target;
      if (!t?.repo || !t.number) continue;
      const at = targetOf(t, bot.id);
      out.set(`${at.id || at.name}#${t.number}`, { ...at, number: Number(t.number) });
    }
    return [...out.values()];
  }
  /**
   * 그 가운데 지금 고른 저장소의 열린 PR. 뺀 저장소와 주인이 더는 닿지 않는 저장소의 제목은, 다른 봇이 아직 보고 있어도 이 봇의 주인에게 보이지 않아요
   * (봇을 부를 때와 같은 ownerReaches 로 봐요)
   */
  async function waitingOf(conn, bot) {
    const k = x.connect.connectorOf(bot.id, 'github');
    if (k?.connection_id !== conn.id) return [];
    // 번호를 적기 전에 고른 것과 그때 적은 줄은 번호로 다시 읽어요
    for (const name of json(k.scopes, [])) { const id = pickedId(k, name); if (!id || prs.dropRepo(conn.id, { name })) fill(conn.id, { id, name }); }
    const reasonOf = (pr) => (pr?.state !== 'open' ? '' : pr.mergeable === 0 ? 'conflict' : pr.ci === 'pending' ? 'ci' : pr.ci === 'failed' ? 'ci_failed' : pr.review === 'requested' ? 'review' : pr.review === 'changes' ? 'changes' : '');
    const keyOf = (at) => at.id || at.name;
    const list = workedOn(bot).filter((w) => pickedName(k, w.id, w.name) && reasonOf(prs.get(conn.id, w, w.number)));
    const s = list.length ? secretOf(conn) : null;
    const repos = new Map(list.map((w) => [keyOf(w), w]));
    const can = await reachable([...repos.keys()], (key) => track(ownerReaches(conn, s, bot.owner_id, repos.get(key))), () => x.sendTo(bot.owner_id, { type: 'svc.connections' }));
    // 닿는지 묻는 사이 이름이나 번호를 새로 알았을 수 있어 줄을 다시 읽어요
    const mine = x.connect.connectorOf(bot.id, 'github');
    return list.filter((w) => can.has(keyOf(w))).flatMap((w) => {
      const repo = pickedName(mine, w.id, w.name);
      const pr = repo && prs.get(conn.id, w, w.number);
      const reason = reasonOf(pr);
      return reason ? [{ repo, number: pr.number, title: pr.title, url: pr.url, reason, since: iso(reason.startsWith('ci') ? pr.ci_at : reason === 'conflict' ? pr.updated_at : pr.review_at) }] : [];
    }).slice(0, 20);
  }

  function routes(R) {
    return [
      R('GET', '/api/svc-connect/github', (req) => {
        const user = x.person(req);
        const isAdmin = !!x.adminOf(user);
        const conn = appConn();
        if (isAdmin) void learnOwner();
        return {
          app: appOut(conn, isAdmin), usable: x.connect.serverInfo().usable, admin: isAdmin,
          installs: conn ? installsMine(conn, user.id) : [],
          pending: conn ? waitsOf(conn, user.id) : 0,
          linked: q.linked.all(user.id).map((i) => ({ extId: i.ext_id, label: i.label })),
          left: conn ? q.leftCount.get(conn.id, user.id).n : 0,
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
        return { url: `${pub()}/o/github/manifest/${st}`, manifest: manifestOf(name, b.public === true, req.locale) };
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
        const id = saveApp({ appId, slug, name: info.name || slug, pem, webhookSecret, clientId: clip(b.clientId, 100), clientSecret: clip(b.clientSecret, 200), web: base.web, api: base.api, owner: info.owner }, user.id);
        return { app: appOut(x.connect.connection(id), true) };
      }),
      R('POST', '/api/svc-connect/github/app/key', async (req, b) => {
        admin(req);
        const conn = appConn();
        const s = secretOf(conn);
        if (!conn || !s) throw new x.HttpError(404, 'no_github_app', 'errors.no_github_app');
        const pem = cleanPem(b.privateKey);
        await checkApp(s.apiUrl, s.appId, pem, { keyOnly: true });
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
        const cut = conn ? [...joining].filter((j) => j.conn === conn.id && j.id === Number(id) && j.userId === user.id) : [];
        for (const j of cut) j.cut = true;
        if (!conn || (!q.dropMine.run(conn.id, Number(id), user.id).changes && !cut.length)) throw new x.HttpError(404, 'no_install', 'errors.no_install');
        q.leave.run(conn.id, Number(id), user.id);
        x.sendTo(user.id, { type: 'svc.connections' });
        return { deleted: true };
      }),
      R('GET', '/api/svc-connect/github/left', async (req) => {
        const user = x.person(req);
        const conn = appConn();
        const s = secretOf(conn);
        return { left: s ? await leftInstalls(conn, s, user.id) : [] };
      }),
      R('POST', '/api/svc-connect/github/installs/(\\d+)/again', async (req, b, [n]) => {
        const user = x.writer(req);
        const conn = appConn();
        const s = secretOf(conn);
        const id = Number(n);
        if (s && hasInstall(conn, id, user.id)) return { connected: true };
        if (!s || !q.left.get(conn.id, id, user.id)) throw new x.HttpError(404, 'no_install', 'errors.no_install');
        if (await rejoin(conn, s, user.id, id)) {
          await x.connect.readopt(conn.id, { ownerId: user.id, locale: req.locale });
          x.sendTo(user.id, { type: 'svc.connections' });
          return { connected: true };
        }
        if (!s.clientId) throw new x.HttpError(409, 'gh_no_oauth', 'errors.gh_no_oauth');
        return { url: `${pub()}/o/github/start/${stateFor('link', user.id, null, { pick: id }, req.locale)}` }; // 서버가 확인하지 못하면 GitHub 로그인으로 확인해요
      }),
      R('GET', '/api/svc-bots/(\\d+)/github', async (req, b, [id]) => {
        const user = x.person(req);
        const bot = x.svc.ownBot(user, id);
        const conn = appConn();
        if (!conn) return { app: null, repos: [], pending: 0, linked: false, waiting: [] };
        const repos = [...reposOf(conn, user.id)].map(([name, v]) => ({ name, private: v.private, account: v.account, installationId: v.installationId })).sort((a, b2) => a.name.localeCompare(b2.name));
        return {
          app: appOut(conn, false), repos, pending: waitsOf(conn, user.id), linked: ownerGhIds(user.id).length > 0, left: q.leftCount.get(conn.id, user.id).n, account: q.linked.get(user.id)?.label || '', waiting: await waitingOf(conn, bot),
        };
      }),
    ];
  }

  return {
    id: 'github', label: 'GitHub', scope: 'server', identity: 'oauth', triggers: true, outGapMs,
    how, cleanEvents: cleanGhRule, ruleFromHook: ghRuleFromHook, reply, guide, outKey, status, checkScopes, picked, onDisconnect, onBotDeleted, forgetBot, attach, routes, sweep,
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
    recheckNow: (repo, numbers) => { const conn = appConn(); return conn ? recheck(conn.id, { id: names.idOf(conn.id, repo), name: repo }, numbers) : []; },
    close: () => { line.stop(); for (const t of timers) clearTimeout(t); timers.clear(); },
  };
}
