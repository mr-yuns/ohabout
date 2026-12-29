// 서비스 봇 Slack 연결(서비스 봇 설계안 4.3 Slack·4.4·6.2.1·6.4·7.3.2·7.9, 9절 PR 11, 결정 17·21·22·31). Orca 와 같이 봇마다 Slack 앱이에요.
// 공통 바탕(svcConnect.js)에 꽂는 공급자 모듈이에요.
//
// 워크스페이스 연결(사람 × Slack 워크스페이스마다 하나, svc_connections scope user, ext_account = 팀 번호):
//   사람이 Slack 앱 설정의 "Your App Configuration Tokens"에서 만든 refresh 토큰(xoxe-)을 한 번 붙여 넣어요. 서버가 바로 tooling.tokens.rotate 로
//   12시간짜리 접근 토큰을 받아 확인하고(auth.test), 새 refresh 토큰과 함께 서버 보관 열쇠로 잠가 둬요(refresh 토큰은 한 번 쓰면 바뀌어 늘 다시 잠금).
//   잠근 값 { refreshToken, accessToken, accessExp, teamId, teamName, teamUrl, userId }. 구성 토큰의 주인(user_id)으로 내 Slack 계정을 이어요(how oauth).
//   [토큰 잊기]는 토큰만 지우고 연결·봇 앱은 그대로 둬요(봇 앱은 봇 토큰으로 계속 돎). 구성 토큰이 갱신에 실패해도 연결은 끊지 않고 lastError 만 남겨요.
// 봇 앱(봇 연결 svc_bot_connectors, ext_app = 앱 번호, 잠근 값 { appId, clientId, clientSecret, signingSecret, botToken?, botUserId?, botId?, installedBy?,
//   pendingAdmin?, revoked?, dmOff?, name, handle }):
//   봇에서 [Slack 연결] → 서버가 구성 토큰으로 apps.manifest.create(이벤트 주소 없이) → 받은 서명 비밀값을 잠근 뒤 apps.manifest.update 로
//   이벤트·버튼 주소(<PUBLIC_URL>/hooks/slack/<연결>/<봇>)를 켜요(Slack 이 그때 보내는 url_verification 에 서명을 확인해 답할 수 있게).
//   → 주인이 OAuth v2 로 설치(state 7일, 돌아올 주소 <PUBLIC_URL>/o/slack/callback 고정) → oauth.v2.access 로 봇 토큰(xoxb-)을 받아 잠가요.
//   관리자 승인이 필요한 워크스페이스는 [관리자 승인을 요청했어요] 표시(상태 칩 admin)로 두고, 승인 뒤 같은 설치 링크로 마쳐요.
//   봇 이름·핸들이 바뀌면 sweep 이 apps.manifest.update 로 고쳐요. 봇을 지우면 apps.manifest.delete(결정 31).
// 받기  POST /hooks/slack/:연결/:봇(로그인 없음): X-Slack-Signature(v0, HMAC-SHA256 'v0:<시각>:<본문>') + X-Slack-Request-Timestamp 5분 →
//       url_verification 이면 challenge → event_id 24시간 중복(재시도 X-Slack-Retry-Num 도 같은 번호라 걸러짐) → 200 을 먼저(3초 안) →
//       메모리에서 고리 막기 1(봇·앱 글, 우리 봇 사용자, 바뀐 글) → 부르기(app_mention·DM·봇이 있는 스레드 이어 말하기) → 채널 새 글 규칙.
//       부르기가 들어가면 그 글에 👀, Mac 이 1분 안에 받지 않으면 스레드에 "기다려요"(실행이 시작되면 고쳐 씀).
//       목록 밖 사람은 그 사람만 보는 안내(chat.postEphemeral) + 주인 확인(8단계 길).
//       POST /hooks/slack/:연결/:봇/actions: 버튼(같은 서명). [다시 이어 하기](실패한 스레드, 주인·부른 사람만)는 그 요청을 다시 줄 세워요.
// 답    svcConnect.replyRun → reply: 같은 스레드(채널 글이면 그 글을 스레드로)에 봇 앱으로 mrkdwn + [Oh! About에서 열기] 단추, "기다려요" 글이 있으면 고쳐 씀.
//       끝나면 👀 → ✅, 실패하면 ❌ + [다시 이어 하기]. 채널마다 초당 1개(outKey·outGapMs), 429·Retry-After 는 8단계 줄이 3번까지.
// 내 계정 잇기  구성 토큰 주인·앱을 설치한 사람은 자동(로그인으로 확인), 그 밖의 사람은 서비스 봇 › 설정 › 연결 › [내 계정 연결]의 [Slack 계정 연결](그 워크스페이스의 봇 앱으로
//       OAuth 사용자 인증 → authed_user 번호만 쓰고 토큰은 버림). 외부 계정 번호는 `<팀>:<사용자>`.
//
// API(사람 계정)
//   GET    /api/svc-connect/slack                       { usable, connections(내 워크스페이스), linked(내 Slack 계정), linkTeams(계정을 이을 수 있는 워크스페이스:
//                                                        내 봇이거나 내가 구성원인 방에 놓인 봇의 앱이 있는 곳만), appsUrl, scopes }
//   POST   /api/svc-connect/slack { token }             구성 토큰 붙여 넣기(같은 워크스페이스면 토큰만 바꿈) → { connection, linked }
//   POST   /api/svc-connect/slack/(\d+)/forget          [토큰 잊기]
//   POST   /api/svc-connect/slack/link { teamId }       [Slack 계정 잇기] → { url }
//   GET    /api/svc-bots/:id/slack                      { connections, connectionId, app(설치·관리자 승인·DM), channels(들어간 채널), linked, account }
//   POST   /api/svc-bots/:id/slack/app                  봇 앱 다시 만들기(만들지 못했을 때)
//   POST   /api/svc-bots/:id/slack/install              → { url } 설치(OAuth) 시작
//   POST   /api/svc-bots/:id/slack/admin { pending }    관리자 승인을 요청했어요 / 취소
//   POST   /api/svc-bots/:id/slack/dm { on }            DM 받기 켬·끔
// 브라우저 쪽(로그인 없음): GET /o/slack/start/:state(설치·계정 잇기의 첫 주소: 이 브라우저에 쿠키를 심고 어느 ohabout 계정인지 보여 준 뒤 Slack 으로,
//   보안 검토 2번, oauthStart.js) · GET /o/slack/callback(설치·계정 잇기, 시작 쪽의 쿠키가 있어야 받음)
import { keyedError } from '../keyedError.mjs';
import { createI18n } from '../i18n/index.mjs';
import { errorText, flowLocale, noteText, noteValue, tOf } from './connText.mjs';
import crypto from 'node:crypto';
import { standalonePage } from '../ohabout-site/standalone.mjs';
import { SLACK_BOT_SCOPES, SLACK_SCOPE_CHIPS, SLACK_USER_SCOPES, cleanSlackRule, isSlackChannel, isSlackTeam, isSlackTs, isSlackUser, mentionsBot, slackEventText, slackManifest, slackPlain, slackRuleSkip, toMrkdwn } from '../hookPresets/slack.mjs';
import { clearStartCookie, newStartCookie, startCookieOk, startPage } from './oauthStart.js';
import { CANCELLED_TEXT, EXPIRED_TEXT, EXT_WAIT_AFTER_MS, START_TEXT, WAIT_TEXT, checkFailKey, clip, createDeliveries, iso, json, readBody, refuse, send, sentBefore } from './extShared.js';
import { refuseTooLarge } from '../svcTriggers.js';
import { trimSlash } from '../trimSlash.mjs';
import { seesRoom } from '../roomSight.mjs';

export const SLACK_BODY_MAX = 1024 * 1024;
export const SLACK_SKEW_S = 5 * 60; // 서명 시각 허용(5분)
export const SLACK_STATE_MS = 7 * 24 * 3600e3; // 설치 링크(관리자 승인을 기다릴 수 있게 7일)
export const SLACK_THREAD_MS = 24 * 3600e3; // 봇이 답한 스레드의 이어 말하기
const INFLIGHT_MAX = 16;
const STATE_RE = /^[A-Za-z0-9_-]{43}$/;
const CONFIG_TOKEN_RE = /^xoxe-[0-9]-[A-Za-z0-9-]{20,400}$/;
const DOWN_ERRORS = new Set(['fatal_error', 'internal_error', 'service_unavailable', 'request_timeout']); // 값이 틀린 것이 아니라 Slack 쪽 고장
const AUTH_ERRORS = new Set(['invalid_auth', 'not_authed', 'token_revoked', 'token_expired', 'account_inactive', 'invalid_refresh_token', 'invalid_token']);
const APP_GONE = new Set(['app_not_found', 'invalid_app_id']); // 앱이 이미 없다는 답(지울 것이 남지 않았어요)
const NAME_CACHE_MS = 10 * 60e3;
const THREAD_PAGES_MAX = 20; // 스레드 한 번에 읽는 쪽(200개씩). 넘으면 읽지 못한 것으로 봐요
const READ_TRIES = 3; // 읽기 한 번을 다시 해 보는 수(처음까지)
const READ_HOLD_MS = 120e3; // 기다리기 전에 앞 글 없이 먼저 적어 둔 요청을 Mac 이 받아 가지 않게 두는 시간(다 읽으면 바로 풀려요)
const READ_WAIT_MS = 90e3; // 스레드 하나를 읽으며 기다리는 시간의 합. Slack 이 더 기다리라고 하면 읽지 못한 것으로 봐요
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });
const FILES_MAX = 10; // 봇에게 이름을 전하는 파일 수
export const RETRY_ACTION = 'ohabout_retry';
export const OPEN_ACTION = 'ohabout_open';
export const RETRY_TEXT = '다시 이어 하기'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
export const RETRY_NOTE = '실행하지 못했어요. 봇 주인이나 부른 사람이 [다시 이어 하기]를 누르면 다시 해요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
export const RETRIED_TEXT = '다시 시작했어요. 끝나면 이 글에 결과를 적을게요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)

/** 답 글의 끝 줄 "Oh! About에서 열기: 주소"와 그 앞의 글. 앞의 줄바꿈은 따로 세요(식에 넣으면 줄바꿈만 이어진 긴 글에서 길이의 제곱으로 느려져요) */
export function splitOpenLink(body) {
  const m = /(?:Oh! About|OhAbout|ohabout)에서 열기: (\S+)\s*$/.exec(body); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
  if (!m) return { link: '', rest: body };
  let end = m.index;
  while (body[end - 1] === '\n') end -= 1;
  return { link: /^https:\/\//.test(m[1]) ? m[1] : '', rest: body.slice(0, end) };
}
const htmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const newState = () => crypto.randomBytes(32).toString('base64url');
const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
// 끝나는 쪽 화면: 글은 사전 server.conn.<name>.title·text(자리 값 params), 언어는 flowLocale. text 를 주면 그 글을 본문으로.
function page(res, status, locale, name, { tone = 'ok', params, text } = {}) {
  const t = tOf(locale);
  const title = t(`server.conn.${name}.title`, params);
  res.writeHead(status, PAGE_HEADERS);
  res.end(standalonePage({
    title, kind: tone, glyph: tone === 'bad' ? 'alert' : 'check', lang: locale,
    body: `<h1>${htmlEsc(title)}</h1><p>${htmlEsc(text ?? t(`server.conn.${name}.text`, params))}</p>${tone === 'bad' ? '' : `<p class="small">${htmlEsc(t('server.conn.page.closeNote'))}</p>`}`,
  }));
}

/**
 * Slack 서명 확인(v0). 맞으면 true. 시각이 5분 넘게 어긋나거나 빈 값·길이 다름은 false(까닭은 알리지 않음).
 * @param {string} secret 앱 서명 비밀값
 * @param {Record<string,string>} headers 소문자 헤더
 * @param {Buffer} body 받은 원문 바이트
 * @param {number} nowMs
 */
export function slackVerify(secret, headers, body, nowMs = Date.now()) {
  const ts = String(headers['x-slack-request-timestamp'] || '');
  const sig = String(headers['x-slack-signature'] || '');
  if (!secret || !/^\d{1,12}$/.test(ts) || !/^v0=[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(Math.floor(nowMs / 1000) - Number(ts)) > SLACK_SKEW_S) return false;
  const mac = crypto.createHmac('sha256', secret).update(`v0:${ts}:`).update(body).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(`v0=${mac}`), Buffer.from(sig));
}
/** 시험·가짜 Slack: 본문에 서명 헤더 만들기 */
export function slackSign(secret, body, nowMs = Date.now()) {
  const ts = String(Math.floor(nowMs / 1000));
  return { 'x-slack-request-timestamp': ts, 'x-slack-signature': `v0=${crypto.createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}` };
}

export function createSlackProvider({
  fetchImpl = globalThis.fetch, apiUrl = 'https://slack.com/api', authorizeUrl = 'https://slack.com/oauth/v2/authorize', appsUrl = 'https://api.slack.com/apps',
  outGapMs = 1000, waitAfterMs = EXT_WAIT_AFTER_MS, contextMessages = 30, pause = sleep,
} = {}) {
  let x = null;
  let q = null;
  let deliveries = null;
  const pending = new Set();
  const retrying = new Set(); // [다시 이어 하기]를 하는 중인 실행. 메모리에만 적어서, 하는 사이 서버가 꺼져도 다시 누를 수 있어요
  let inflight = 0;
  const track = (p) => { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); return p; };
  const rotating = new Map(); // 연결 → 갱신 중인 약속(refresh 토큰은 한 번만 쓸 수 있어 겹치지 않게)
  const names = new Map(); // `${봇}:${U|C}…` → { name, at }
  const renameTried = new Map(); // 봇 → 마지막으로 매니페스트 고치기를 해 본 시각(실패해도 10분에 한 번)

  // ---------- 바탕

  function attach(ctx) {
    x = ctx;
    const { db } = ctx;
    deliveries = createDeliveries(db, 'slack');
    q = {
      connsOf: db.prepare("SELECT * FROM svc_connections WHERE owner_id = ? AND scope = 'user' AND provider = 'slack' ORDER BY id"),
      connOfTeam: db.prepare("SELECT * FROM svc_connections WHERE owner_id = ? AND scope = 'user' AND provider = 'slack' AND ext_account = ?"),
      // 계정을 이을 수 있는 워크스페이스(보안 검토 14번): 내 봇이거나 내가 지금 볼 수 있는 채널·다이렉트 메시지에 놓인 봇의 앱이 있는 곳만
      //   (남의 봇이 들어간 모든 워크스페이스 이름이 보이지 않게. 같은 방의 봇은 "그 방 구성원" 부르기 때문에 이을 수 있어야 해요)
      teams: db.prepare(`SELECT DISTINCT c.ext_account AS team, c.label AS name FROM svc_connections c JOIN svc_bot_connectors k ON k.connection_id = c.id AND k.provider = 'slack'
        JOIN svc_bots b ON b.id = k.bot_id AND b.deleted_at IS NULL
        WHERE c.provider = 'slack' AND k.ext_app != '' AND (b.owner_id = ?1 OR EXISTS (SELECT 1 FROM svc_bot_places p JOIN members m ON m.room_id = p.room_id WHERE p.bot_id = b.id AND m.user_id = ?1 AND ${seesRoom('m')}))`),
      botNear: db.prepare(`SELECT 1 FROM svc_bots b WHERE b.id = ?1 AND b.deleted_at IS NULL AND (b.owner_id = ?2 OR EXISTS (SELECT 1 FROM svc_bot_places p JOIN members m ON m.room_id = p.room_id WHERE p.bot_id = b.id AND m.user_id = ?2 AND ${seesRoom('m')}))`),
      appsOfTeam: db.prepare("SELECT k.* FROM svc_bot_connectors k JOIN svc_connections c ON c.id = k.connection_id WHERE k.provider = 'slack' AND c.provider = 'slack' AND c.ext_account = ? AND k.ext_app != '' ORDER BY k.updated_at DESC"),
      appsOfConn: db.prepare("SELECT * FROM svc_bot_connectors WHERE provider = 'slack' AND connection_id = ? AND ext_app != ''"),
      allApps: db.prepare("SELECT * FROM svc_bot_connectors WHERE provider = 'slack' AND ext_app != ''"),
      ids: db.prepare("SELECT ext_id, label FROM ext_identities WHERE provider = 'slack' AND user_id = ? ORDER BY verified_at DESC"),
      addState: db.prepare('INSERT INTO svc_slack_states (state, purpose, user_id, bot_id, connection_id, data, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
      state: db.prepare('SELECT * FROM svc_slack_states WHERE state = ?'),
      setStateData: db.prepare('UPDATE svc_slack_states SET data = ? WHERE state = ?'),
      account: db.prepare('SELECT name, email FROM users WHERE id = ?'),
      dropState: db.prepare('DELETE FROM svc_slack_states WHERE state = ?'),
      dropBotStates: db.prepare('DELETE FROM svc_slack_states WHERE bot_id = ?'),
      purgeStates: db.prepare('DELETE FROM svc_slack_states WHERE expires_at < ?'),
      putThread: db.prepare('INSERT OR REPLACE INTO svc_slack_threads (bot_id, channel, thread_ts, at) VALUES (?, ?, ?, ?)'),
      thread: db.prepare('SELECT * FROM svc_slack_threads WHERE bot_id = ? AND channel = ? AND thread_ts = ? AND at > ?'),
      dropBotThreads: db.prepare('DELETE FROM svc_slack_threads WHERE bot_id = ?'),
      purgeThreads: db.prepare('DELETE FROM svc_slack_threads WHERE at < ?'),
      addCall: db.prepare("INSERT OR REPLACE INTO svc_ext_calls (run_id, provider, bot_id, connection_id, target, wait_post, state, created_at) VALUES (?, 'slack', ?, ?, ?, ?, ?, ?)"),
      call: db.prepare("SELECT * FROM svc_ext_calls WHERE run_id = ? AND provider = 'slack'"),
      liveCalls: db.prepare("SELECT * FROM svc_ext_calls WHERE provider = 'slack' AND state IN ('queued', 'waiting', 'started')"),
      setCall: db.prepare("UPDATE svc_ext_calls SET state = ?, wait_post = CASE WHEN ? = '' THEN wait_post ELSE ? END WHERE run_id = ? AND provider = 'slack'"),
      dropBotCalls: db.prepare("DELETE FROM svc_ext_calls WHERE provider = 'slack' AND bot_id = ?"),
      dropConnCalls: db.prepare("DELETE FROM svc_ext_calls WHERE provider = 'slack' AND connection_id = ?"),
      purgeCalls: db.prepare("DELETE FROM svc_ext_calls WHERE provider = 'slack' AND created_at < ?"),
      runsOfBot: db.prepare("SELECT COUNT(*) AS n FROM svc_bot_runs WHERE bot_id = ? AND source = 'slack' AND created_at > ?"),
    };
  }
  const connOf = (id) => { const c = id ? x.connect.connection(id) : null; return c && c.provider === 'slack' ? c : null; };
  const connSecret = (conn) => (conn ? x.connect.openConnectionSecret(conn.id) : null) || {};
  const appSecret = (botId) => x.connect.openConnectorSecret(botId, 'slack') || {};
  /** 봇 앱 잠근 값 고치기(읽고 합쳐 다시 잠금) */
  function setApp(botId, patch, extra = {}) {
    const cur = appSecret(botId);
    const next = { ...cur, ...patch };
    for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k];
    x.connect.saveConnectorSecret(botId, 'slack', next, extra);
    return next;
  }
  const pub = () => trimSlash(String(x.publicUrl || ''));
  const hookPath = (connId, botId) => `/hooks/slack/${connId}/${botId}`;
  const ownerIds = (userId) => q.ids.all(userId).map((r) => r.ext_id);

  /** Slack Web API 부르기(폼). 실패는 { status, retryAfter?, slack } 를 단 오류(본문·토큰은 싣지 않음) */
  async function slack(method, params = {}, token = '') {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') form.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10e3);
    timer.unref?.();
    let res;
    try {
      res = await fetchImpl(`${apiUrl}/${method}`, {
        method: 'POST', signal: ac.signal, redirect: 'error',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8', 'User-Agent': 'ohabout-room-server', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: form.toString(),
      });
    } catch {
      throw keyedError('errors.slack_unreachable', undefined, { status: 502, down: ac.signal.aborted ? 'slow' : 'net' });
    } finally { clearTimeout(timer); }
    const ra = Number(res.headers.get('retry-after'));
    if (res.status === 429) throw keyedError('errors.slack_rate_limited', undefined, { status: 429, retryAfter: Number.isFinite(ra) && ra > 0 ? ra : 1, slack: 'ratelimited' });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw keyedError('errors.slack_status', { status: res.status }, { status: res.status });
    if (!data?.ok) {
      const code = clip(data?.error || 'unknown', 60);
      const status = AUTH_ERRORS.has(code) ? 401 : code === 'ratelimited' ? 429 : DOWN_ERRORS.has(code) ? 503 : 400;
      throw keyedError('errors.slack_code', { code }, { status, slack: code, ...(status === 429 ? { retryAfter: 1 } : {}), ...(Array.isArray(data?.errors) ? { details: data.errors.slice(0, 5).map((e) => clip(e?.message || e, 200)) } : {}) });
    }
    return data;
  }

  // ---------- 구성 토큰(워크스페이스)

  /** refresh 토큰으로 새 접근 토큰 → { accessToken, refreshToken, accessExp, teamId, userId } */
  async function rotate(refreshToken) {
    const r = await slack('tooling.tokens.rotate', { refresh_token: refreshToken });
    if (!r.token || !r.refresh_token) throw keyedError('errors.slack_no_token', undefined, { status: 502 });
    return { accessToken: r.token, refreshToken: r.refresh_token, accessExp: Number(r.exp) ? Number(r.exp) * 1000 : x.clock() + 12 * 3600e3, teamId: clip(r.team_id, 30), userId: clip(r.user_id, 30) };
  }
  /** 워크스페이스 연결의 구성 접근 토큰(끝나기 5분 전이면 갱신). 토큰이 없으면 409 */
  function configToken(conn) {
    const s = connSecret(conn);
    if (!s.refreshToken) return Promise.reject(new x.HttpError(409, 'slack_token_needed', 'errors.slack_token_needed'));
    if (s.accessToken && s.accessExp - x.clock() > 5 * 60e3) return Promise.resolve(s.accessToken);
    if (rotating.has(conn.id)) return rotating.get(conn.id);
    const p = (async () => {
      try {
        const r = await rotate(s.refreshToken);
        if (!connOf(conn.id)) return r.accessToken; // 갱신하는 사이 연결을 끊었어요: 저장하지 않고, 부른 쪽이 만든 것을 치우는 데만 써요
        const cur = connSecret(connOf(conn.id));
        x.connect.saveConnection({ id: conn.id, scope: 'user', ownerId: conn.owner_id, provider: 'slack', baseUrl: conn.base_url, extAccount: conn.ext_account, label: conn.label, state: conn.state, expiresAt: conn.expires_at,
          secret: { ...cur, accessToken: r.accessToken, refreshToken: r.refreshToken, accessExp: r.accessExp, tokenError: '' } });
        if (conn.last_error) x.connect.setConnectionState(conn.id, conn.state, '');
        return r.accessToken;
      } catch (e) {
        // 봇 앱은 봇 토큰으로 계속 돌아요: 연결 상태는 그대로 두고 까닭만 남겨요(설계안 9.2 위험 표)
        x.connect.setConnectionState(conn.id, conn.state, noteValue(e?.status === 401 ? 'server.note.slack_token_expired' : 'server.note.slack_token_failed'));
        throw new x.HttpError(e?.status === 401 ? 409 : 502, 'slack_token_failed', e?.status === 401 ? 'errors.slack_token_failed' : 'errors.slack_token_failed_2');
      } finally { rotating.delete(conn.id); }
    })();
    rotating.set(conn.id, p);
    return p;
  }

  async function saveWorkspace(user, b) {
    const token = String(b.token ?? '').trim();
    if (!CONFIG_TOKEN_RE.test(token)) throw new x.HttpError(400, 'bad_token', 'errors.bad_token_4');
    let r;
    try { r = await rotate(token); } catch (e) {
      throw new x.HttpError(400, 'slack_token_check_failed', e?.status === 400 ? 'errors.slack_token_check_failed' : checkFailKey(e, { refused: 'errors.slack_token_check_failed' }), undefined, { label: 'Slack' });
    }
    let me;
    try { me = await slack('auth.test', {}, r.accessToken); } catch { throw new x.HttpError(502, 'slack_token_check_failed', 'errors.slack_token_check_failed_3'); }
    const teamId = clip(me.team_id || r.teamId, 30);
    if (!isSlackTeam(teamId)) throw new x.HttpError(502, 'slack_token_check_failed', 'errors.slack_token_check_failed_3');
    const userId = clip(me.user_id || r.userId, 30);
    const teamName = clip(me.team || teamId, 100);
    const teamUrl = /^https:\/\//.test(String(me.url || '')) ? trimSlash(String(me.url)) : '';
    const cur = q.connOfTeam.get(user.id, teamId);
    const id = x.connect.saveConnection({
      id: cur?.id ?? null, scope: 'user', ownerId: user.id, provider: 'slack', baseUrl: teamUrl, extAccount: teamId, label: teamName, state: 'ok',
      secret: { refreshToken: r.refreshToken, accessToken: r.accessToken, accessExp: r.accessExp, teamId, teamName, teamUrl, userId },
    });
    if (cur?.last_error) x.connect.setConnectionState(id, 'ok', '');
    let linked = null;
    if (isSlackUser(userId)) { try { linked = x.connect.linkIdentity({ provider: 'slack', extId: `${teamId}:${userId}`, userId: user.id, how: 'oauth', label: `${clip(me.user || userId, 60)} (${teamName})` }); } catch {} }
    return { id, linked, teamName };
  }

  // ---------- 봇 앱

  /** 그 봇이 아직 이 워크스페이스에 이어져 있는지: Slack 을 기다리는 사이 연결을 끊거나, 봇이나 계정을 지우거나, 다른 워크스페이스로 바꿀 수 있어요 */
  const tied = (botId, connId) => !!connOf(connId) && !!x.svc.s$.bot.get(botId) && x.connect.connectorOf(botId, 'slack')?.connection_id === Number(connId);
  const untied = () => new x.HttpError(409, 'connection_gone', 'errors.connection_gone');
  /** 그 앱이 지금 이 봇의 앱일 때만 비워요(지우는 사이 새로 만든 앱의 값을 지우지 않게) */
  function clearApp(botId, appId) {
    if (x.connect.connectorOf(botId, 'slack')?.ext_app === appId) x.connect.saveConnectorSecret(botId, 'slack', null, { extApp: '' });
  }
  /** Slack 의 앱을 지워요 → 없어졌으면 true. Slack 이 받지 않아 남았으면 번호를 운영 기록에 남겨요 */
  async function eraseApp(appId, token) {
    try { await slack('apps.manifest.delete', { app_id: appId }, token); return true; } catch (e) {
      if (APP_GONE.has(e?.slack)) return true;
      x.connect.left('slack', [appId]);
      return false;
    }
  }
  /** 봇 앱 만들기: 이벤트 주소 없이 만들고 서명 비밀값을 잠근 뒤, 이벤트·버튼 주소를 켜요 */
  async function createApp(bot, conn) {
    const info = x.connect.serverInfo();
    if (!info.usable) throw new x.HttpError(409, 'public_url_unusable', 'errors.public_url_unusable', undefined, { problemCode: info.problemCode, status: info.problemStatus });
    const token = await configToken(conn);
    if (!tied(bot.id, conn.id)) throw untied();
    const path = hookPath(conn.id, bot.id);
    let r;
    try { r = await slack('apps.manifest.create', { manifest: slackManifest({ name: bot.name, handle: bot.handle, base: pub(), path, events: false }) }, token); } catch (e) {
      throw appFail(bot, e, 'errors.slack_app_failed');
    }
    const c = r.credentials || {};
    const appId = clip(r.app_id, 30);
    const whole = appId && c.client_id && c.client_secret && c.signing_secret;
    // 만드는 사이 쓸 봇이 없어졌거나 함께 누른 다른 요청이 먼저 만들었으면, 방금 만든 앱을 남기지 않아요
    if (!whole || !tied(bot.id, conn.id) || appSecret(bot.id).appId) {
      if (appId) await eraseApp(appId, token);
      if (!tied(bot.id, conn.id)) throw untied();
      if (!whole) throw new x.HttpError(502, 'slack_app_failed', 'errors.slack_app_failed_2');
      return appSecret(bot.id);
    }
    setApp(bot.id, { appId, clientId: String(c.client_id), clientSecret: String(c.client_secret), signingSecret: String(c.signing_secret), name: bot.name, handle: bot.handle,
      botToken: undefined, botUserId: undefined, botId: undefined, pendingAdmin: undefined, revoked: undefined, eventsOn: false }, { extApp: appId });
    x.svc.audit(bot, 'connect', { source: 'slack', extId: appId, detail: 'app_created' });
    await eventsOn(bot, conn, token);
    return appSecret(bot.id);
  }
  /** 앱 만들기 실패: 할 일이 보이는 글로 바꾸고(MA6b-17), Slack 의 코드는 봇 기록에만 남겨요 */
  function appFail(bot, e, other) {
    x.svc.audit(bot, 'connect', { source: 'slack', detail: `app_failed:${[e?.slack || e?.status, ...(e?.details || [])].join(' ')}`.slice(0, 200) });
    const known = e?.status === 401 ? 'errors.slack_token_failed' : e?.status === 429 || e?.down || e?.status >= 500 ? checkFailKey(e, { refused: '' }) : other;
    return new x.HttpError(502, 'slack_app_failed', known, undefined, { label: 'Slack' });
  }
  async function eventsOn(bot, conn, token) {
    const s = appSecret(bot.id);
    try {
      await slack('apps.manifest.update', { app_id: s.appId, manifest: slackManifest({ name: bot.name, handle: bot.handle, base: pub(), path: hookPath(conn.id, bot.id), events: true }) }, token);
    } catch (e) {
      if (!tied(bot.id, conn.id)) throw untied();
      throw appFail(bot, e, 'errors.slack_app_failed_3');
    }
    if (!tied(bot.id, conn.id)) throw untied();
    if (appSecret(bot.id).appId === s.appId) setApp(bot.id, { eventsOn: true, name: bot.name, handle: bot.handle });
  }
  async function deleteApp(conn, appId) {
    if (!conn || !appId) return false;
    let token;
    try { token = await configToken(conn); } catch { x.connect.left('slack', [appId]); return false; }
    return eraseApp(appId, token);
  }
  function installUrl(user, bot, conn, locale) {
    const s = appSecret(bot.id);
    if (!s.clientId) throw new x.HttpError(409, 'slack_no_app', 'errors.slack_no_app');
    const st = newState();
    const team = connSecret(conn).teamId || conn.ext_account;
    const go = `${authorizeUrl}?client_id=${encodeURIComponent(s.clientId)}&scope=${encodeURIComponent(SLACK_BOT_SCOPES.join(','))}&redirect_uri=${encodeURIComponent(`${pub()}/o/slack/callback`)}&state=${st}${team ? `&team=${encodeURIComponent(team)}` : ''}`;
    q.addState.run(st, 'install', user.id, bot.id, conn.id, JSON.stringify({ go, lang: locale || 'ko' }), x.clock() + SLACK_STATE_MS);
    return `${pub()}/o/slack/start/${st}`; // 이 서버의 시작 쪽(쿠키·계정 확인) → Slack
  }

  // ---------- 공급자 모양(svcConnect.js)

  const how = (bot, conn, t) => [t('server.how.slackMention', { handle: bot.handle }), t('server.how.slackDm')];
  /** 상태 칩: 앱이 없거나 설치 전·토큰이 취소됨 → relogin, 관리자 승인을 기다림 → admin */
  function status(bot, k) {
    const s = appSecret(bot.id);
    if (!s.appId) return 'relogin';
    if (s.revoked) return 'relogin';
    if (!s.botToken) return s.pendingAdmin ? 'admin' : 'relogin';
    return '';
  }
  /** 다시 로그인이 아니라 아직 덜 된 걸음(MA6b-33): 앱을 만들기 전 app, 만들었고 설치 전 install. 상태 이름은 그대로 두고(옛 앱) 덧붙여요 */
  function need(bot) {
    const s = appSecret(bot.id);
    if (s.revoked || s.pendingAdmin || s.botToken) return '';
    return s.appId ? 'install' : 'app';
  }
  function checkScopes({ scopes }) {
    const bad = scopes.find((c) => !isSlackChannel(c));
    if (bad) throw new x.HttpError(400, 'bad_channel', 'errors.bad_channel', undefined, { clip: clip(bad, 40) });
  }
  /** 봇 연결을 저장한 뒤: 이 봇의 앱이 없으면(또는 다른 워크스페이스로 바꿨으면) 만들고 설치 주소를 돌려줘요. 실패는 setup.error 로(봇 연결은 남음) */
  async function afterScopes({ bot, connection, prevConnectionId, locale }) {
    if (!connection || connection.provider !== 'slack') return {};
    const s = appSecret(bot.id);
    const user = { id: bot.owner_id };
    try {
      if (s.appId && prevConnectionId && prevConnectionId !== connection.id) {
        await deleteApp(connOf(prevConnectionId), s.appId);
        clearApp(bot.id, s.appId);
      }
      const cur = appSecret(bot.id);
      if (!cur.appId) await createApp(bot, connection);
      else if (!cur.eventsOn) await eventsOn(bot, connection, await configToken(connection));
      const now = appSecret(bot.id);
      return now.botToken ? { installed: true } : { installUrl: installUrl(user, bot, connection, locale) };
    } catch (e) {
      return { error: (e instanceof x.HttpError ? e : new x.HttpError(502, 'slack_app_failed', e?.key || e?.message || 'errors.slack_app_failed_4', undefined, e?.params)).textFor(locale) };
    }
  }
  const outKey = (ref) => `chan:${ref?.target?.team || ''}/${ref?.target?.channel || ''}`;

  /** 답 글: 끝 줄 "Oh! About에서 열기: 주소"(예전 글은 소문자 ohabout)는 단추로, 본문은 mrkdwn 으로(3000자씩 나눔) */
  function blocksOf(body) {
    const { link, rest } = splitOpenLink(body);
    const text = toMrkdwn(rest).trim() || '(빈 답)'; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    const chunks = [];
    for (let i = 0; i < text.length && chunks.length < 45; i += 2900) chunks.push(text.slice(i, i + 2900));
    const blocks = chunks.map((t) => ({ type: 'section', text: { type: 'mrkdwn', text: t } }));
    if (link) blocks.push({ type: 'actions', elements: [{ type: 'button', action_id: OPEN_ACTION, text: { type: 'plain_text', text: 'Oh! About에서 열기' }, url: link }] }); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
    return { text: text.slice(0, 3000), blocks };
  }
  const retryBlocks = (runId, note = RETRY_NOTE) => ({
    text: note,
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: note } }, { type: 'actions', elements: [{ type: 'button', action_id: RETRY_ACTION, text: { type: 'plain_text', text: RETRY_TEXT }, value: String(runId), style: 'primary' }] }],
  });
  const permalink = (teamUrl, channel, ts, threadTs = '') => (teamUrl && channel && ts ? `${teamUrl}/archives/${channel}/p${ts.replace('.', '')}${threadTs && threadTs !== ts ? `?thread_ts=${threadTs}&cid=${channel}` : ''}` : '');

  /** 봇 토큰으로 부르고, 토큰이 취소됐으면 봇 앱을 "다시 연결 필요"로 */
  async function asBot(botId, method, params) {
    const s = appSecret(botId);
    if (!s.botToken) throw keyedError('errors.slack_not_installed', undefined, { status: 409 });
    try { return await slack(method, params, s.botToken); } catch (e) {
      if (e?.status === 401 && appSecret(botId).botToken === s.botToken) markRevoked(botId); // 기다리는 사이 다시 설치했으면 새 토큰은 멀쩡해요
      throw e;
    }
  }
  function markRevoked(botId) {
    const bot = x.svc.s$.bot.get(botId);
    if (!bot || appSecret(botId).revoked) return;
    setApp(botId, { revoked: true });
    x.svc.audit(bot, 'token_fail', { source: 'slack', detail: 'bot_token_revoked' });
  }
  /** 스레드 읽기: 잦은 요청(429)이면 Slack 이 말한 만큼(Retry-After), 잠깐 닿지 않으면 1초 기다렸다 다시 읽어요. 돌려준 함수 하나가 기다리는 시간의 합을 함께 세요. onWait: 처음 기다리기 직전에 한 번 */
  const threadReader = (botId, onWait = null) => {
    let left = READ_WAIT_MS;
    return async (params) => {
      for (let n = 1; ; n += 1) {
        try { return await asBot(botId, 'conversations.replies', params); } catch (e) {
          const ms = e?.status === 429 ? e.retryAfter * 1000 : e?.status >= 500 ? 1000 : Infinity;
          if (n >= READ_TRIES || ms > left) throw e;
          if (left === READ_WAIT_MS) onWait?.();
          left -= ms;
          await pause(ms);
        }
      }
    };
  };
  const react = (botId, channel, ts, name, add = true) => asBot(botId, add ? 'reactions.add' : 'reactions.remove', { channel, timestamp: ts, name }).catch(() => null);

  async function reply({ ref, body, marks, runId, connector }) {
    const t = ref?.target || {};
    const botId = Number(t.bot) || 0;
    if (!botId || !isSlackChannel(t.channel) || !isSlackTs(t.ts)) throw keyedError('errors.slack_no_target', undefined, { status: 409 });
    void connector;
    const call = runId ? q.call.get(runId) : null;
    const threadTs = t.threadTs || t.ts;
    const msg = blocksOf(body);
    let r;
    if (call?.wait_post) r = await asBot(botId, 'chat.update', { channel: t.channel, ts: call.wait_post, ...msg });
    else {
      const { botUserId, botId: ident } = appSecret(botId);
      r = await sentBefore(marks, (m) => (!!botUserId && m.user === botUserId) || (!!ident && m.bot_id === ident), async () => (await asBot(botId, 'conversations.replies', { channel: t.channel, ts: threadTs, oldest: t.ts, limit: 200 })).messages)
        || await asBot(botId, 'chat.postMessage', { channel: t.channel, thread_ts: threadTs, unfurl_links: false, ...msg });
    }
    const ts = clip(r?.ts || call?.wait_post, 30);
    if (call) q.setCall.run('ended', '', '', runId);
    if (tied(botId, ref.connectionId)) q.putThread.run(botId, t.channel, threadTs, x.clock());
    if (t.kind === 'call') { await react(botId, t.channel, t.ts, 'eyes', false); await react(botId, t.channel, t.ts, 'white_check_mark'); }
    const conn = connOf(ref.connectionId);
    return { postId: `${t.channel}/${ts}`, url: permalink(conn?.base_url || '', t.channel, ts, threadTs) };
  }
  /** 목록 밖 사람에게 그 사람만 보는 안내(6.2.1) */
  async function guide({ ref, text }) {
    const t = ref?.target || {};
    if (!t.bot || !isSlackChannel(t.channel) || !isSlackUser(t.user)) return null;
    await asBot(Number(t.bot), 'chat.postEphemeral', { channel: t.channel, user: t.user, text, ...(t.threadTs ? { thread_ts: t.threadTs } : {}) });
    return null; // 나만 보는 글은 채널 글이 아니라 기록하지 않아요
  }
  /** 워크스페이스 연결을 끊으면 그 연결로 만든 봇 앱을 Slack 에서 지워요(봇 토큰은 공통 바탕이 이미 지움) */
  async function onDisconnect({ connection, secrets }) {
    const id = connection?.id;
    if (!id) return;
    q.dropConnCalls.run(id);
    deliveries.dropConn(id);
    const job = leave({ connection, secrets });
    // Slack 을 기다리기 전에 비워요: 기다리는 사이 다시 연결하면 그 봇에 새 앱이 생겨요
    for (const k of q.appsOfConn.all(id)) clearApp(k.bot_id, k.ext_app);
    return job();
  }
  /** 이 연결로 만든 봇 앱을 Slack 에서 지우는 일(우리 줄을 지우기 전에 앱 번호·이름을 읽어 둬요) */
  function leave({ connection, secrets }) {
    const s = secrets?.connection || {};
    const going = rotating.get(connection.id); // 갱신하는 중이면 refresh 토큰은 이미 쓴 것이라 그 결과를 써요
    const apps = q.appsOfConn.all(connection.id).map((k) => ({ id: k.ext_app, name: clip(appSecret(k.bot_id).name || x.svc.s$.bot.get(k.bot_id)?.name, 80) }));
    return async () => {
      let token = '';
      if (apps.length && s.refreshToken) { try { token = going ? await going : (await rotate(s.refreshToken)).accessToken; } catch {} }
      // 토큰이 없거나 Slack 이 거절하면 앱이 남아요. 무엇이 남았는지 돌려줘 사람이 직접 지우게 해요(MA6b-07)
      const out = { deleted: 0, left: [] };
      const ids = [];
      for (const { id: appId, name } of apps) {
        if (token && await slack('apps.manifest.delete', { app_id: appId }, token).then(() => true, (e) => APP_GONE.has(e?.slack))) out.deleted += 1;
        else { out.left.push({ name, url: `${appsUrl}/${appId}` }); ids.push(appId); }
      }
      x.connect.left('slack', ids);
      return out;
    };
  }
  const forgetBot = (botId) => { q.dropBotThreads.run(botId); q.dropBotCalls.run(botId); q.dropBotStates.run(botId); };
  /** 봇을 지우거나 봇에서 Slack 을 빼면 그 봇의 앱을 지워요(결정 31) */
  async function onBotDeleted({ connector }) {
    const conn = connOf(connector?.connectionId);
    if (connector?.extApp) await deleteApp(conn, connector.extApp);
  }

  // ---------- 이름(채널·사람, 봇 토큰으로 읽고 10분 둠)

  async function nameOf(botId, id) {
    const key = `${botId}:${id}`;
    const hit = names.get(key);
    if (hit && x.clock() - hit.at < NAME_CACHE_MS) return hit.name;
    let name = '';
    try {
      if (isSlackUser(id)) { const r = await asBot(botId, 'users.info', { user: id }); name = clip(r.user?.profile?.display_name || r.user?.real_name || r.user?.name, 60); }
      else if (isSlackChannel(id)) { const r = await asBot(botId, 'conversations.info', { channel: id }); name = r.channel?.is_im ? '다이렉트 메시지' : clip(r.channel?.name, 80); } // hangul-ok: 채널 이름 캐시에 넣는 이름(저장 글 라벨·AI 가 읽는 글에 쓰이고, 아래에서 같은 글과 견줌)
    } catch {}
    if (names.size > 5000) names.clear();
    names.set(key, { name, at: x.clock() });
    return name;
  }

  // ---------- 받기

  const pathBot = (connText, botText) => {
    const conn = connOf(Number(connText));
    const bot = conn ? x.svc.s$.bot.get(Number(botText)) : null;
    const k = bot ? x.connect.connectorOf(bot.id, 'slack') : null;
    return conn && bot && k && k.connection_id === conn.id ? { conn, bot } : null;
  };
  // 없는 연결·봇은 본문을 읽지 않고 서명이 틀린 것과 같은 401(보안 검토 7번)
  const unknownHook = (res) => { res.setHeader('Connection', 'close'); return refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); }; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  async function readSigned(req, res, conn, bot) {
    if (Number(req.headers['content-length']) > SLACK_BODY_MAX) { refuseTooLarge(req, res, '본문이 너무 커요.'); return null; } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (inflight >= INFLIGHT_MAX) { refuse(res, 503, 'busy', '잠시 뒤에 다시 보내 주세요.'); return null; } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    inflight += 1;
    let body;
    try { body = await readBody(req, SLACK_BODY_MAX); } finally { inflight -= 1; }
    if (body === null) { refuseTooLarge(req, res, '본문이 너무 커요.'); return null; } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    const s = appSecret(bot.id);
    if (!slackVerify(s.signingSecret, req.headers, body, x.clock())) {
      body.fill(0);
      x.svc.auditThrottled(bot, 'ext_reject', { source: 'slack', extId: conn.id, detail: 'signature' }, 'signature'); // 봇마다 1분에 한 줄(보안 검토 7번)
      refuse(res, 401, 'bad_signature', '서명이 맞지 않아요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      return null;
    }
    return { body, s };
  }

  async function hook(req, res, [connText, botText]) {
    const p = pathBot(connText, botText);
    if (!p) return unknownHook(res);
    const got = await readSigned(req, res, p.conn, p.bot);
    if (!got) return;
    const { body, s } = got;
    try {
      let value;
      try { value = JSON.parse(body.toString('utf8')); } catch { return refuse(res, 400, 'bad_json', 'JSON 형식이 아니에요.'); } // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      if (value?.type === 'url_verification') return send(res, 200, { challenge: clip(value.challenge, 200) });
      if (value?.type !== 'event_callback' || !value.event) return send(res, 200, { ok: true });
      const t = x.clock();
      // 전달 번호는 봇(앱)마다 따로 봐요: 한 워크스페이스 연결을 여러 봇 앱이 같이 써요(보안 검토 6번)
      const eventId = `${p.bot.id}:${clip(value.event_id, 60) || crypto.randomUUID()}`;
      const hash = crypto.createHash('sha256').update(body).digest('base64url');
      // Slack 은 3초 안에 답이 없으면 같은 event_id 로 다시 보내요(X-Slack-Retry-Num). 처음 것만 처리해요.
      if (deliveries.seen(p.conn.id, eventId, hash, t - 24 * 3600e3)) return send(res, 200, { duplicate: true });
      const ev = value.event;
      if (value.api_app_id && s.appId && value.api_app_id !== s.appId) { deliveries.add(eventId, p.conn.id, hash, clip(ev.type, 40), 200, 'other_app', t); return send(res, 200, { ok: true }); }
      deliveries.add(eventId, p.conn.id, hash, `${clip(ev.type, 30)}${ev.channel_type ? `.${clip(ev.channel_type, 10)}` : ''}`, 200, '', t);
      send(res, 200, { ok: true });
      // 처리는 메모리에서(평문 본문은 처리가 끝나면 버려요)
      track(Promise.resolve().then(() => handle(p.conn, p.bot, value)).then((r) => deliveries.result(p.conn.id, eventId, r || 'ok'), () => deliveries.result(p.conn.id, eventId, 'error')));
    } finally {
      body.fill(0);
    }
  }

  /** 받은 이벤트 하나 → 결과 한 줄 */
  async function handle(conn, bot0, v) {
    const bot = x.svc.s$.bot.get(bot0.id);
    if (!bot) return 'no_bot';
    const ev = v.event;
    const s = appSecret(bot.id);
    const team = clip(v.team_id || ev.team, 30) || conn.ext_account;
    if (ev.type === 'app_uninstalled' || ev.type === 'tokens_revoked') {
      setApp(bot.id, { revoked: true, botToken: undefined });
      x.svc.audit(bot, 'token_fail', { source: 'slack', detail: ev.type });
      return ev.type;
    }
    // 고리 막기 1: 봇·앱이 쓴 글(우리 봇 포함), 바뀐·지운 글, 참여 알림 같은 것은 부르기가 아니에요(다른 봇의 멘션만 깊이를 달고 받음)
    const fromBot = !!(ev.bot_id || ev.app_id || ev.subtype === 'bot_message');
    if (ev.user && ev.user === s.botUserId) return 'own';
    if (ev.bot_id && s.botId && ev.bot_id === s.botId) return 'own';
    if (ev.subtype && ev.subtype !== 'bot_message' && ev.subtype !== 'thread_broadcast' && ev.subtype !== 'file_share') return `skip:${clip(ev.subtype, 30)}`;
    const channel = clip(ev.channel, 30);
    const ts = clip(ev.ts, 30);
    if (!isSlackChannel(channel) || !isSlackTs(ts)) return 'bad_event';
    const threadTs = isSlackTs(ev.thread_ts) ? ev.thread_ts : '';
    const inThread = !!threadTs && threadTs !== ts;
    const user = isSlackUser(ev.user) ? ev.user : '';
    if (ev.type === 'app_mention') return onCall(conn, bot, { team, channel, ts, threadTs, user, text: ev.text, files: ev.files, event: 'mention', fromBot });
    if (ev.type !== 'message') return `skip:${clip(ev.type, 30)}`;
    if (ev.channel_type === 'im') {
      if (fromBot) return 'bot_dm';
      if (s.dmOff) { x.svc.audit(bot, 'ext_event', { source: 'slack', extId: channel, detail: 'ignored:dm_off' }); return 'dm_off'; }
      return onCall(conn, bot, { team, channel, ts, threadTs, user, text: ev.text, files: ev.files, event: 'dm', fromBot: false });
    }
    // 멘션이 든 채널 글은 app_mention 으로 따로 와요(두 번 부르지 않게)
    if (mentionsBot(ev.text, s.botUserId)) return 'mention_dup';
    if (inThread && !fromBot && q.thread.get(bot.id, channel, threadTs, x.clock() - SLACK_THREAD_MS)) {
      return onCall(conn, bot, { team, channel, ts, threadTs, user, text: ev.text, files: ev.files, event: 'thread', fromBot: false });
    }
    return onEvent(conn, bot, { team, channel, ts, threadTs, inThread, user, text: ev.text, fromBot });
  }

  async function extUserOf(bot, team, user, fromBot) {
    if (!user) return fromBot ? { id: `${team}:bot`, name: '다른 봇', bot: true } : {}; // hangul-ok: AI 가 읽는 글(부른 사람 이름)
    const name = await nameOf(bot.id, user);
    return { id: `${team}:${user}`, ...(name ? { name } : {}), ...(fromBot ? { bot: true } : {}) };
  }
  async function refOf(conn, bot, { team, channel, ts, threadTs, user }, kind) {
    const chName = await nameOf(bot.id, channel);
    const dm = channel.startsWith('D') || chName === '다이렉트 메시지'; // hangul-ok: nameOf 가 넣은 이름과 견주는 값
    const root = threadTs || ts;
    return {
      thread: `slack:${team}/${channel}/${root}`, label: dm ? '다이렉트 메시지' : `#${chName || channel}${threadTs && threadTs !== ts ? ' 스레드' : ''}`, // hangul-ok: 실행 기록에 저장하는 대화 라벨(AI·Slack 으로 나가는 글에 쓰임)
      url: permalink(conn.base_url || '', channel, ts, threadTs), postId: `${channel}/${ts}`,
      at: Number(ts) * 1000, // 글을 쓴 때: 늦게 읽은 앞 부탁이 나중 부탁을 덮지 않게(svcConnect holdAsk)
      target: { bot: bot.id, team, channel, ts, ...(threadTs ? { threadTs } : {}), ...(user ? { user } : {}), kind, connection: conn.id },
    };
  }
  /**
   * 스레드 맥락: 부른 글 앞의 글 30개(첫 글 + 끝쪽 29개). DM 이 스레드가 아니면 맥락 없음.
   * conversations.replies 는 오래된 글부터 줘서(공식 문서 "The earliest messages in the time range are returned first"), 부른 글 앞까지(latest)를 끝까지 넘겨 읽어요.
   * 끝까지 읽지 못하면 null 이에요: 오래된 글을 바로 앞 글처럼 보이지 않게 비우고, 못 읽었다는 것(contextMissing)을 화면과 봇에게 전해요.
   */
  async function contextOf(bot, channel, threadTs, ts, onWait) {
    if (!threadTs || !contextMessages) return [];
    try {
      const s = appSecret(bot.id);
      const read = threadReader(bot.id, onWait);
      const posts = new Map();
      for (let page = 0, cursor = ''; ; page += 1) {
        if (page >= THREAD_PAGES_MAX) return null;
        const r = await read({ channel, ts: threadTs, latest: ts, limit: 200, ...(cursor ? { cursor } : {}) });
        for (const m of Array.isArray(r.messages) ? r.messages : []) if (isSlackTs(m?.ts) && m.ts < ts) posts.set(m.ts, m);
        cursor = clip(r.response_metadata?.next_cursor, 1000);
        if (!cursor) break;
      }
      const all = [...posts.values()].sort((a, b) => (a.ts < b.ts ? -1 : 1));
      const near = all.length > contextMessages ? [all[0], ...all.slice(1 - contextMessages)] : all;
      const out = [];
      for (const m of contextMessages > 1 ? near : all.slice(-1)) {
        const self = m.user === s.botUserId || (!!m.bot_id && m.bot_id === s.botId);
        const who = self ? '봇' : m.user ? `@${(await nameOf(bot.id, m.user)) || m.user}` : '?'; // hangul-ok: AI 가 읽는 스레드 맥락의 글쓴이 이름
        out.push({ author: who, text: slackPlain(m.text, { botUser: s.botUserId }).slice(0, 4000), ...(self ? { self: true } : {}) });
      }
      return out;
    } catch { return null; }
  }
  const contextIn = (context) => (context ? { context } : { context: [], contextMissing: true });
  /** 함께 보낸 파일의 이름(지운 파일은 빼요). 이름만 전하고 내용은 받지 않아요 */
  const fileNames = (files) => (Array.isArray(files) ? files : []).filter((f) => f?.mode !== 'tombstone').map((f) => clip(f?.name || f?.title, 120)).filter(Boolean);

  async function onCall(conn, bot, m) {
    const s = appSecret(bot.id);
    const extUser = await extUserOf(bot, m.team, m.user, m.fromBot);
    const ref = await refOf(conn, bot, m, 'call');
    const text = slackPlain(m.text, { botUser: s.botUserId });
    const files = fileNames(m.files);
    const payload = (context) => ({ source: 'slack', kind: 'call', event: m.event, text, ...(files.length ? { files: files.slice(0, FILES_MAX) } : {}), ...(files.length > FILES_MAX ? { moreFiles: files.length - FILES_MAX } : {}), ...contextIn(context), extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url } });
    let early = null; // 기다리기 전에 앞 글 없이 먼저 적어 둔 것
    const context = await contextOf(bot, m.channel, m.threadTs, m.ts, () => { m.onWait?.(); early = takeCall(conn, bot, m, { extUser, ref, payload: payload(null), hold: READ_HOLD_MS }); });
    if (early) x.connect.fill(early, bot.id, payload(context));
    return `call:${(early || takeCall(conn, bot, m, { extUser, ref, payload: payload(context), hold: 0 })).result}`;
  }
  function takeCall(conn, bot, m, { extUser, ref, payload, hold }) {
    const r = x.connect.receive({ provider: 'slack', connection: conn, bot, kind: 'call', extUser, ref, depth: m.fromBot ? 1 : 0, fromBot: m.fromBot, payload, hold });
    if (r.result === 'queued') {
      if (m.retryOf) q.setCall.run('retried', '', '', m.retryOf);
      q.addCall.run(r.runId, bot.id, conn.id, JSON.stringify({ ...ref.target, event: m.event }), m.waitPost || '', 'queued', x.clock() + hold); // "기다려요" 글은 Mac 이 받아 갈 수 있게 된 뒤부터 재요
      q.putThread.run(bot.id, m.channel, m.threadTs || m.ts, x.clock());
      track(react(bot.id, m.channel, m.ts, 'eyes'));
    } else if (r.result === 'asked' && r.guidance) {
      const hint = 'Oh! About을 쓰고 있다면 서비스 봇 › 설정 › 연결의 [내 계정 연결]에서 [Slack 계정 연결]을 눌러 주세요. 연결한 뒤 봇 주인이 허용한 사람이면 바로 불러요.'; // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
      track(x.connect.guide('slack', { connection: conn, bot, ref, extUser, text: `${r.guidance}\n${hint}` }).catch(() => {}));
    }
    return r;
  }

  async function onEvent(conn, bot, m) {
    const triggers = x.connect.eventTriggers('slack', conn.id).filter((t) => t.bot_id === bot.id);
    if (!triggers.length) return 'event:none';
    const s = appSecret(bot.id);
    const sender = m.user ? { id: `${m.team}:${m.user}` } : null;
    const own = !!sender && ownerIds(bot.owner_id).includes(sender.id);
    const out = [];
    const hits = [];
    for (const t of triggers) {
      const rule = json(t.events, {});
      const skip = slackRuleSkip(rule, { channel: m.channel, inThread: m.inThread, text: slackPlain(m.text), sender }, { own });
      if (skip) {
        if (skip === 'own_action') x.svc.audit(bot, 'ext_event', { source: 'slack', extId: m.channel, detail: 'filtered:own_action:message' });
        out.push(skip);
      } else hits.push(t.id);
    }
    if (hits.length) {
      const extUser = await extUserOf(bot, m.team, m.user, m.fromBot);
      const ref = await refOf(conn, bot, m, 'event');
      const text = slackPlain(m.text, { botUser: s.botUserId });
      const { rawText, rawL10n, text: evText } = slackEventText({ event: 'message', channel: m.channel, channelName: ref.label.replace(/^#| 스레드$/g, ''), text, sender: extUser, url: ref.url }); // hangul-ok: AI 가 읽거나 외부 시스템(Slack·GitHub·GitLab·Jira)에 올리는 글(한국어 유지)
      const payload = (context) => ({ source: 'slack', kind: 'event', event: 'message', text: evText, ...contextIn(context), extUser, ref: { thread: ref.thread, label: ref.label, url: ref.url }, rawText, rawL10n });
      const take = (context, hold) => {
        const on = new Set(x.connect.eventTriggers('slack', conn.id).map((t) => t.id)); // 읽는 사이 끄거나 지운 규칙은 빼요
        return hits.map((id) => (on.has(id) ? x.connect.receive({ provider: 'slack', connection: conn, bot, triggerId: id, kind: 'event', extUser, ref, fromBot: m.fromBot, payload: payload(context), hold }) : { result: 'off' }));
      };
      let early = null; // 규칙이 여럿이어도 스레드는 한 번만 읽고, 기다려야 하면 규칙마다 먼저 적어 둬요
      const context = m.inThread ? await contextOf(bot, m.channel, m.threadTs, m.ts, () => { early = take(null, READ_HOLD_MS); }) : [];
      for (const r of early || []) x.connect.fill(r, bot.id, payload(context));
      out.push(...(early || take(context, 0)).map((r) => r.result));
    }
    return out.map((r) => `event:${r}`).join(',');
  }

  // ---------- 버튼([다시 이어 하기])

  async function actions(req, res, [connText, botText]) {
    const p = pathBot(connText, botText);
    if (!p) return unknownHook(res);
    const got = await readSigned(req, res, p.conn, p.bot);
    if (!got) return;
    let payload = null;
    try { payload = json(new URLSearchParams(got.body.toString('utf8')).get('payload') || '', null); } finally { got.body.fill(0); }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('');
    if (payload?.type !== 'block_actions') return;
    const a = Array.isArray(payload.actions) ? payload.actions[0] : null;
    if (a?.action_id !== RETRY_ACTION) return; // [Oh! About에서 열기] 같은 주소 단추는 할 일이 없어요
    track(retry(p.conn, p.bot, payload, a).catch(() => {}));
  }

  /**
   * [다시 이어 하기]: 실패한 부르기의 원래 글을 Slack 에서 다시 읽어 같은 길(누가 부를 수 있나·고리 한도)로 다시 불러요.
   * (실행 Mac 이 받은 요청의 봉한 본문은 받은 뒤 지우므로, 원래 글이 남아 있는 Slack 에서 다시 가져와요.) 결과는 실패 글을 고쳐 써요.
   */
  async function retry(conn, bot, payload, a) {
    const runId = Number(a.value);
    const team = clip(payload.team?.id || payload.user?.team_id, 30) || conn.ext_account;
    const user = clip(payload.user?.id, 30);
    const channel = clip(payload.channel?.id || payload.container?.channel_id, 30);
    const msgTs = clip(payload.container?.message_ts || payload.message?.ts, 30);
    const say = (text) => (isSlackChannel(channel) && isSlackUser(user) ? asBot(bot.id, 'chat.postEphemeral', { channel, user, text, ...(payload.message?.thread_ts ? { thread_ts: payload.message.thread_ts } : {}) }).catch(() => null) : null);
    const run = Number.isSafeInteger(runId) ? x.svc.s$.run.get(runId) : null;
    const target = run ? json(run.ext_ref, {})?.target || {} : {};
    const old = run ? q.call.get(run.id) : null;
    const event = json(old?.target, {}).event || 'mention';
    if (!run || run.bot_id !== bot.id || run.source !== 'slack' || target.kind !== 'call' || !isSlackChannel(target.channel) || !isSlackTs(target.ts)) return say('다시 이어 할 요청을 찾을 수 없어요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    const clicker = `${team}:${user}`;
    const ohaboutUser = x.connect.resolveIdentity('slack', { id: clicker });
    if (ohaboutUser !== bot.owner_id && `${target.team}:${target.user}` !== clicker) return say('봇 주인이나 처음 부른 사람만 다시 이어 할 수 있어요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    if (!['failed', 'cancelled'].includes(run.state) || old?.state === 'retried' || retrying.has(run.id)) return say('이미 다시 하고 있어요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
    retrying.add(run.id);
    try {
      let told = false;
      const onWait = () => { if (!told) track(say('다시 하는 중이에요. 조금 걸릴 수 있어요.')); told = true; }; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      let post = null;
      try {
        const r = await threadReader(bot.id, onWait)({ channel: target.channel, ts: target.threadTs || target.ts, oldest: target.ts, latest: target.ts, inclusive: true, limit: 10 });
        post = (Array.isArray(r.messages) ? r.messages : []).find((m) => m.ts === target.ts) || null;
      } catch (e) {
        if (e?.status === 429 || e?.status >= 500) return say('Slack에서 글을 읽지 못했어요. 잠시 뒤 다시 눌러 주세요.'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      }
      // 지워진 자리(답글이 달린 글을 지우면 남는 표시), 다른 사람의 글, 글도 파일도 멘션도 없는 글은 다시 할 일이 아니에요
      const mine = post && post.subtype !== 'tombstone' && (!target.user || post.user === target.user);
      if (!mine || !(slackPlain(post.text) || fileNames(post.files).length)) return say('원래 글을 찾을 수 없어 다시 하지 못했어요(지워졌을 수 있어요).'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      x.svc.audit(bot, 'retry', { actor: ohaboutUser || null, room: run.room_id, source: 'slack', extId: clip(clicker, 100) });
      const out = await onCall(conn, bot, { team: target.team || team, channel: target.channel, ts: target.ts, threadTs: target.threadTs || '', user: isSlackUser(target.user) ? target.user : '', text: post.text, files: post.files, event, fromBot: false, waitPost: isSlackTs(msgTs) ? msgTs : '', onWait, retryOf: old ? run.id : null });
      if (out !== 'call:queued') return say(`다시 하지 못했어요(${out.replace(/^call:/, '')}).`); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
      if (isSlackChannel(channel) && isSlackTs(msgTs)) await asBot(bot.id, 'chat.update', { channel, ts: msgTs, text: RETRIED_TEXT, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: RETRIED_TEXT } }] }).catch(() => null);
      await react(bot.id, target.channel, target.ts, 'x', false);
      return null;
    } finally { retrying.delete(run.id); }
  }

  // ---------- 브라우저 왕복(설치·계정 잇기)

  function stateOf(st) {
    const row = STATE_RE.test(st || '') ? q.state.get(st) : null;
    return row && row.expires_at > x.clock() && ['install', 'link'].includes(row.purpose) ? row : null;
  }
  /** 설치·계정 잇기의 첫 주소: 이 브라우저에 쿠키를 심고(state 줄에 해시), 어느 ohabout 계정인지 보여 준 뒤 [계속]으로 Slack 에 가요 */
  function start(req, res, [st]) {
    const row = stateOf(st);
    const data = row ? json(row.data, {}) : {};
    const locale = flowLocale(row, x.langOf(req));
    if (!row || typeof data.go !== 'string') return page(res, 400, locale, 'page.expired', { tone: 'bad' });
    const c = newStartCookie(st);
    q.setStateData.run(JSON.stringify({ ...data, cookie: c.hash }), st);
    const who = q.account.get(row.user_id) || {};
    const bot = row.bot_id ? x.svc.s$.bot.get(row.bot_id) : null;
    return startPage(res, {
      locale,
      title: tOf(locale)(row.purpose === 'install' ? 'server.conn.slack.installTitle' : 'server.conn.slack.linkTitle'),
      text: row.purpose === 'install' ? tOf(locale)('server.conn.slack.installText', { bot: bot?.name || '' }) : tOf(locale)('server.conn.slack.linkText'),
      account: { name: who.name, email: who.email }, go: data.go, cookie: c.header,
    });
  }
  async function callback(req, res) {
    const p = new URL(String(req.url), 'http://x').searchParams;
    const st = p.get('state');
    const row = stateOf(st);
    const locale = flowLocale(row, x.langOf(req)); // 시작할 때 줄에 적어 둔 앱의 언어(줄이 없으면 브라우저의 언어)
    if (!row) return page(res, 400, locale, 'page.expired', { tone: 'bad' });
    // 시작한 브라우저를 확인한 뒤에만 일회용 상태를 써요.
    if (!startCookieOk(req, st, json(row.data, {}).cookie)) {
      return page(res, 400, locale, 'page.mismatch', { tone: 'bad' });
    }
    q.dropState.run(st);
    const done = (name, params) => {
      x.sendTo(row.user_id, { type: 'svc.connections' });
      if (row.bot_id) x.sendTo(row.user_id, { type: 'svc.changed', botId: row.bot_id });
      return page(res, 200, locale, name, { params });
    };
    const err = clip(p.get('error'), 60);
    const code = clip(p.get('code'), 200);
    if (err || !code) {
      if (row.purpose === 'install' && row.bot_id) {
        // 다시 누를 수 있게 설치 링크를 남겨 둬요(관리자 승인 뒤에도 같은 링크로 마침)
        q.addState.run(st, row.purpose, row.user_id, row.bot_id, row.connection_id, row.data, row.expires_at);
      }
      return page(res, 400, locale, err === 'access_denied' ? 'slack.denied' : 'slack.unfinished', { tone: 'bad' });
    }
    const conn = connOf(row.connection_id);
    if (!conn) return page(res, 409, locale, 'slack.noWorkspace', { tone: 'bad' });
    const teamId = conn.ext_account;
    res.setHeader('Set-Cookie', clearStartCookie(st));
    if (row.purpose === 'install') {
      const bot = x.svc.s$.bot.get(row.bot_id);
      const s = bot ? appSecret(bot.id) : {};
      if (!bot || !s.clientId) return page(res, 409, locale, 'slack.noBotApp', { tone: 'bad' });
      let r;
      try { r = await slack('oauth.v2.access', { client_id: s.clientId, client_secret: s.clientSecret, code, redirect_uri: `${pub()}/o/slack/callback` }); } catch {
        return page(res, 502, locale, 'slack.installUnchecked', { tone: 'bad' });
      }
      if (r.team?.id !== teamId || (r.app_id && r.app_id !== s.appId) || !r.access_token || !isSlackUser(r.bot_user_id)) return page(res, 409, locale, 'slack.otherWorkspace', { tone: 'bad', params: { label: conn.label } });
      let botIdent = '';
      try { botIdent = clip((await slack('auth.test', {}, r.access_token)).bot_id, 30); } catch {}
      if (!tied(bot.id, conn.id) || appSecret(bot.id).appId !== s.appId) return page(res, 409, locale, 'slack.noBotApp', { tone: 'bad' });
      setApp(bot.id, { botToken: r.access_token, botUserId: r.bot_user_id, botId: botIdent || undefined, installedBy: clip(r.authed_user?.id, 30), pendingAdmin: undefined, revoked: undefined });
      x.svc.audit(bot, 'connect', { actor: row.user_id, source: 'slack', extId: s.appId, detail: 'installed' });
      if (isSlackUser(r.authed_user?.id)) { const who = await nameOf(bot.id, r.authed_user.id); try { x.connect.linkIdentity({ provider: 'slack', extId: `${teamId}:${r.authed_user.id}`, userId: row.user_id, how: 'oauth', label: `${who || r.authed_user.id} (${conn.label})` }); } catch {} }
      return done('slack.installed', { bot: bot.name, label: conn.label, handle: bot.handle });
    }
    if (row.purpose === 'link') {
      const k = json(row.data, {});
      const app = k.botId ? appSecret(k.botId) : {};
      let r;
      try { r = await slack('oauth.v2.access', { client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: `${pub()}/o/slack/callback` }); } catch {
        return page(res, 502, locale, 'slack.accountUnchecked', { tone: 'bad' });
      }
      // 사용자 토큰은 쓰지 않고 버려요(사람 번호만 확인)
      const u = r.authed_user?.id;
      if (r.team?.id !== teamId || !isSlackUser(u)) return page(res, 409, locale, 'slack.notLinked', { tone: 'bad' });
      const who = k.botId ? await nameOf(k.botId, u) : '';
      try { x.connect.linkIdentity({ provider: 'slack', extId: `${teamId}:${u}`, userId: row.user_id, how: 'oauth', label: `${who || u} (${conn.label})` }); } catch (e) {
        return page(res, 409, locale, 'slack.notLinked', { tone: 'bad', text: errorText(e, locale, tOf(locale)('server.conn.page.tryAgain')) });
      }
      return done('slack.linked', { label: conn.label });
    }
    return page(res, 400, locale, 'page.badLink', { tone: 'bad' });
  }

  // ---------- 정리(30초마다): "기다려요" 글, 실패 표시·[다시 이어 하기], 이름·핸들 바뀜 → 매니페스트 고침

  function sweep(t) {
    if (!q) return;
    deliveries.purge(t - 7 * 24 * 3600e3);
    q.purgeStates.run(t);
    q.purgeThreads.run(t - 7 * 24 * 3600e3);
    q.purgeCalls.run(t - 3 * 24 * 3600e3);
    for (const c of q.liveCalls.all()) {
      const run = x.svc.s$.run.get(c.run_id);
      const target = json(c.target, {});
      if (!run || !x.svc.s$.bot.get(c.bot_id) || !isSlackChannel(target.channel)) { q.setCall.run('ended', '', '', c.run_id); continue; }
      const thread = target.threadTs || target.ts;
      const write = (state, text, create = false, extra = null) => {
        q.setCall.run(state, '', '', c.run_id);
        track((async () => {
          const msg = extra || { text, blocks: [{ type: 'section', text: { type: 'mrkdwn', text } }] };
          if (c.wait_post) await asBot(c.bot_id, 'chat.update', { channel: target.channel, ts: c.wait_post, ...msg });
          else if (create) {
            const r = await asBot(c.bot_id, 'chat.postMessage', { channel: target.channel, thread_ts: thread, ...msg });
            if (r?.ts) { q.setCall.run(state, String(r.ts), String(r.ts), c.run_id); x.connect.recordPost('slack', `${target.channel}/${r.ts}`, c.bot_id, c.run_id, c.connection_id); }
          }
        })().catch(() => {}));
      };
      if (run.state === 'failed' || run.state === 'cancelled') {
        if (target.kind === 'call' && isSlackTs(target.ts)) track((async () => { await react(c.bot_id, target.channel, target.ts, 'eyes', false); await react(c.bot_id, target.channel, target.ts, 'x'); })());
        const canRetry = run.state === 'failed' && target.kind === 'call';
        const note = run.error === 'expired' ? `${EXPIRED_TEXT} 봇 주인이나 부른 사람이 [다시 이어 하기]를 누르면 다시 해요.` : run.state === 'cancelled' ? CANCELLED_TEXT : RETRY_NOTE; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
        if (canRetry) write('ended', note, true, retryBlocks(run.id, note));
        else write('ended', note, run.state !== 'cancelled' || !!c.wait_post);
        continue;
      }
      if (c.state === 'queued' && run.state === 'waiting_mac' && t - c.created_at >= waitAfterMs) write('waiting', WAIT_TEXT, true);
      else if (c.state === 'queued' && run.state !== 'waiting_mac') q.setCall.run('started', '', '', c.run_id);
      else if (c.state === 'waiting' && ['running', 'needs_owner'].includes(run.state)) write('started', START_TEXT);
      else if (run.state === 'done' && !c.wait_post) q.setCall.run('ended', '', '', c.run_id);
    }
    // 봇 이름·핸들이 바뀌면 그 앱의 매니페스트도 고쳐요(설계안 7.3.4)
    for (const k of q.allApps.all()) {
      const bot = x.svc.s$.bot.get(k.bot_id);
      const conn = bot ? connOf(k.connection_id) : null;
      const s = bot ? appSecret(bot.id) : {};
      if (!bot || !conn || !s.appId || !s.eventsOn || (s.name === bot.name && s.handle === bot.handle) || !connSecret(conn).refreshToken) continue;
      if (t - (renameTried.get(bot.id) || 0) < 10 * 60e3) continue;
      renameTried.set(bot.id, t);
      track((async () => {
        const token = await configToken(conn);
        await slack('apps.manifest.update', { app_id: s.appId, manifest: slackManifest({ name: bot.name, handle: bot.handle, base: pub(), path: hookPath(conn.id, bot.id), events: true }) }, token);
        if (!tied(bot.id, conn.id) || appSecret(bot.id).appId !== s.appId) return;
        setApp(bot.id, { name: bot.name, handle: bot.handle });
        x.svc.audit(bot, 'edit', { source: 'slack', extId: s.appId, detail: 'manifest_renamed' });
      })().catch(() => {}));
    }
  }

  // ---------- 경로

  function connRowOut(c, locale) {
    const s = connSecret(c);
    const apps = q.appsOfConn.all(c.id).filter((k) => x.svc.s$.bot.get(k.bot_id)).length;
    const last = deliveries.last(c.id);
    return {
      id: c.id, teamId: c.ext_account, teamName: c.label, teamUrl: c.base_url, state: c.state, status: x.connect.connStatus(c, null, x.clock()),
      hasToken: !!s.refreshToken, apps, lastError: noteText(c.last_error, locale), lastErrorAt: iso(c.last_error_at), lastEventAt: iso(last?.at ?? null),
    };
  }
  const mineConn = (user, id) => {
    const c = connOf(Number(id));
    if (!c || c.owner_id !== user.id) throw new x.HttpError(404, 'no_connection', 'errors.no_connection_2');
    return c;
  };
  function botSlack(user, id) {
    const bot = x.svc.ownBot(user, id);
    const k = x.connect.connectorOf(bot.id, 'slack');
    const conn = k ? connOf(k.connection_id) : null;
    if (!conn) throw new x.HttpError(409, 'slack_not_connected', 'errors.slack_not_connected');
    return { bot, k, conn };
  }
  async function channelsOf(bot) {
    const s = appSecret(bot.id);
    if (!s.botToken || s.revoked) return [];
    try {
      const r = await asBot(bot.id, 'users.conversations', { types: 'public_channel,private_channel', exclude_archived: true, limit: 200 });
      return (Array.isArray(r.channels) ? r.channels : []).filter((c) => isSlackChannel(c.id)).map((c) => ({ id: c.id, name: clip(c.name, 80), private: !!c.is_private }));
    } catch { return []; }
  }

  function routes(R) {
    return [
      R('GET', '/api/svc-connect/slack', (req) => {
        const user = x.person(req);
        const mineTeams = new Set(q.ids.all(user.id).map((r) => r.ext_id.split(':')[0]));
        return {
          usable: x.connect.serverInfo().usable, connections: q.connsOf.all(user.id).map((c) => connRowOut(c, req.locale)), appsUrl, scopes: SLACK_SCOPE_CHIPS,
          linked: q.ids.all(user.id).map((i) => ({ extId: i.ext_id, label: i.label })),
          linkTeams: q.teams.all(user.id).filter((r) => isSlackTeam(r.team) && !mineTeams.has(r.team)).map((r) => ({ teamId: r.team, teamName: r.name })),
        };
      }),
      R('POST', '/api/svc-connect/slack', async (req, b) => {
        const user = x.writer(req);
        const info = x.connect.serverInfo();
        if (!info.usable) throw new x.HttpError(409, 'public_url_unusable', 'errors.public_url_unusable', undefined, { problemCode: info.problemCode, status: info.problemStatus });
        const { id, linked, teamName } = await saveWorkspace(user, b);
        return { connection: connRowOut(connOf(id), req.locale), linked: !!linked, message: createI18n(req.locale).t('server.slackConfirmed', { team: teamName }) };
      }),
      R('POST', '/api/svc-connect/slack/(\\d+)/forget', (req, b, [id]) => {
        const user = x.writer(req);
        const c = mineConn(user, id);
        const s = connSecret(c);
        x.connect.saveConnection({ id: c.id, scope: 'user', ownerId: user.id, provider: 'slack', baseUrl: c.base_url, extAccount: c.ext_account, label: c.label, state: c.state, expiresAt: c.expires_at,
          secret: { teamId: s.teamId, teamName: s.teamName, teamUrl: s.teamUrl, userId: s.userId } });
        x.connect.setConnectionState(c.id, c.state, '');
        return { forgotten: true, connection: connRowOut(connOf(c.id), req.locale) };
      }),
      R('POST', '/api/svc-connect/slack/link', (req, b) => {
        const user = x.writer(req);
        const team = String(b.teamId || '');
        if (!isSlackTeam(team)) throw new x.HttpError(400, 'bad_team', 'errors.bad_team');
        const k = q.appsOfTeam.all(team).find((r) => { const s = appSecret(r.bot_id); return s.clientId && s.botToken && !s.revoked && q.botNear.get(r.bot_id, user.id); });
        if (!k) throw new x.HttpError(404, 'slack_no_app', 'errors.slack_no_app_2');
        const s = appSecret(k.bot_id);
        const st = newState();
        const go = `${authorizeUrl}?client_id=${encodeURIComponent(s.clientId)}&user_scope=${encodeURIComponent(SLACK_USER_SCOPES.join(','))}&redirect_uri=${encodeURIComponent(`${pub()}/o/slack/callback`)}&state=${st}&team=${encodeURIComponent(team)}`;
        q.addState.run(st, 'link', user.id, null, k.connection_id, JSON.stringify({ botId: k.bot_id, go, lang: req.locale || 'ko' }), x.clock() + 3600e3);
        return { url: `${pub()}/o/slack/start/${st}` }; // 이 서버의 시작 쪽(쿠키·계정 확인) → Slack
      }),
      R('GET', '/api/svc-bots/(\\d+)/slack', async (req, b, [id]) => {
        const user = x.person(req);
        const bot = x.svc.ownBot(user, id);
        const k = x.connect.connectorOf(bot.id, 'slack');
        const conn = k ? connOf(k.connection_id) : null;
        const s = appSecret(bot.id);
        const linked = q.ids.all(user.id);
        return {
          connections: q.connsOf.all(user.id).map((c) => connRowOut(c, req.locale)), connectionId: conn?.id ?? null, scopes: SLACK_SCOPE_CHIPS,
          app: conn && s.appId ? {
            appId: s.appId, installed: !!s.botToken && !s.revoked, revoked: !!s.revoked, pendingAdmin: !!s.pendingAdmin, eventsOn: !!s.eventsOn, botUserId: s.botUserId || '', dm: !s.dmOff,
            appUrl: `${appsUrl}/${s.appId}`, teamUrl: conn.base_url || '', handle: bot.handle,
          } : null,
          channels: conn ? await channelsOf(bot) : [], linked: conn ? linked.some((l) => l.ext_id.startsWith(`${conn.ext_account}:`)) : linked.length > 0,
          account: conn ? (linked.find((l) => l.ext_id.startsWith(`${conn.ext_account}:`))?.label || '') : '', recentCalls: q.runsOfBot.get(bot.id, x.clock() - 7 * 24 * 3600e3).n,
        };
      }),
      R('POST', '/api/svc-bots/(\\d+)/slack/app', async (req, b, [id]) => {
        const user = x.writer(req);
        const { bot, conn } = botSlack(user, id);
        const s = appSecret(bot.id);
        if (s.appId) { await deleteApp(conn, s.appId); clearApp(bot.id, s.appId); }
        await createApp(bot, conn);
        return { installUrl: installUrl(user, bot, conn, req.locale) };
      }),
      R('POST', '/api/svc-bots/(\\d+)/slack/install', (req, b, [id]) => {
        const user = x.writer(req);
        const { bot, conn } = botSlack(user, id);
        return { url: installUrl(user, bot, conn, req.locale) };
      }),
      R('POST', '/api/svc-bots/(\\d+)/slack/admin', (req, b, [id]) => {
        const user = x.writer(req);
        const { bot } = botSlack(user, id);
        if (!appSecret(bot.id).appId) throw new x.HttpError(409, 'slack_no_app', 'errors.slack_no_app');
        setApp(bot.id, { pendingAdmin: b.pending === false ? undefined : true });
        return { pendingAdmin: b.pending !== false };
      }),
      R('POST', '/api/svc-bots/(\\d+)/slack/dm', (req, b, [id]) => {
        const user = x.writer(req);
        const { bot } = botSlack(user, id);
        if (typeof b.on !== 'boolean') throw new x.HttpError(400, 'bad_value', 'errors.bad_value');
        setApp(bot.id, { dmOff: b.on ? undefined : true });
        return { dm: b.on };
      }),
    ];
  }

  return {
    id: 'slack', label: 'Slack', scope: 'user', identity: 'oauth', triggers: true, outGapMs,
    how, cleanEvents: cleanSlackRule, reply, guide, outKey, status, need, checkScopes, afterScopes, readopt: false, onDisconnect, onBotDeleted, forgetBot, leave, attach, routes, sweep,
    paths: {
      'POST /hooks/slack/(\\d{1,12})/(\\d{1,12})': hook,
      'POST /hooks/slack/(\\d{1,12})/(\\d{1,12})/actions': actions,
      'GET /o/slack/start/([A-Za-z0-9_-]{43})': start,
      'GET /o/slack/callback': callback,
    },
    /** 시험·실제 확인: 받은 뒤 처리 중인 일이 모두 끝날 때까지 */
    idle: async () => { while (pending.size) await Promise.all([...pending]); },
    close: () => {},
  };
}
