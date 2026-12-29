// 서비스 봇 외부 연결의 공통 바탕(서비스 봇 설계안 2.1·4.3·4.4·6.2.1·6.4·7.9, 9절 PR 8). 표는 db.js migrateSvcBots 에 있어요.
// 공급자(GitHub·GitLab·Jira·Slack)는 이 파일에 꽂는 모듈이에요(createRoomServer({ svcProviders })). 이 파일은 공급자를 몰라도 되는 일만 해요:
//   연결 기록(svc_connections·svc_bot_connectors)과 서버 보관 열쇠로 잠근 비밀값, 봇마다 연결 켜기·끄기(끄면 그 연결의 트리거가 멈춤),
//   외부 계정 잇기(ext_identities, 결정 22), 외부 요청 받기(receive: 누가 부를 수 있나·목록 밖 요청·고리 막기 1·2·4·5·받기 한도),
//   목록 밖 요청의 주인 확인([이번만 실행]·[늘 허용]·[무시], 결정 21), 원본에 답 쓰기 줄(공급자마다 간격·429/Retry-After 3번·[다시 보내기]),
//   "ohabout에서 열기" 링크(/o/svc-run/:id), 서버 공개 주소 확인, 감사 기록(출처마다).
// 기능 표지: createRoomServer({ serviceBots, svcConnectors }) (운영 ROOM_SVC_CONNECTORS=1, 기본 꺼짐). 꺼져 있으면 아래 경로는 404 예요.
//
// API(사람 계정만)
//   GET    /api/svc-connect                        { server: { publicUrl, https, reachable, checkedAt, problem }, serverConnections(관리자만), mine, identities, providers }
//   POST   /api/svc-connect/server/check           (관리자) 서버가 자기 공개 주소로 /api/health 를 불러 바깥에서 닿는지 봐요
//   DELETE /api/svc-connect/connections/:id        끊기(내 연결, 서버 연결은 관리자): 잠근 비밀값을 지우고 그 연결을 쓰는 봇 연결·트리거를 멈춰요
//   POST   /api/svc-connect/identities { provider, extId, label }   손으로 잇기(공급자의 identity 가 'manual' 일 때만. 남이 이은 번호는 409)
//   DELETE /api/svc-connect/identities/:provider/:extId              내 외부 계정 끊기
//   GET    /api/svc-bots/:id/connectors            봇의 연결(상태 칩 status: ok·relogin·admin·expiring·off, 부르는 법 how)
//   PUT    /api/svc-bots/:id/connectors/:provider { connectionId, state?, scopes? }   봇에서 [켜기]·[끄기](사람 단위 연결은 남음)
//   DELETE /api/svc-bots/:id/connectors/:provider  봇에서 연결 빼기(봇 몫 비밀값 지움, 트리거 멈춤)
//   GET    /api/svc-bots/ext-asks                  내 확인 필요: 목록 밖 요청·고리 한도에서 멈춘 요청(봉한 본문 sealedPayload, 주인만 풀 수 있음)
//   POST   /api/svc-bots/ext-asks/:id { action: 'once'|'always'|'ignore', seen?: 본 봉한 본문의 해시 }  ('always' 는 더한 허용 항목 allowed 를 돌려줘요)
//   POST   /api/svc-bots/:id/ext-allow/remove { provider, id|email }          [늘 허용]을 되돌림(허용 목록에서 그 항목만 뺌)
//   POST   /api/svc-bots/runs/:run/reply { body, leaseToken }  실행 Mac 이 결과를 원본에 답해요(서버가 연결 비밀값으로 씀. 본문은 메모리에서만). 실행마다 한 번(실패면 다시)
//   GET    /api/svc-runs/:run/where                "ohabout에서 열기": 주인에게 봇·실행, 결과 방 구성원에게 방·카드 글
//   GET    /o/svc-run/:run                         내용 없는 쪽: 앱 열기(ohabout://svc-run/<번호>)·설치 안내
//
// 공급자 모듈 모양(createRoomServer({ svcProviders: [...] })):
//   { id, label, scope: 'server'|'user', identity: 'oauth'|'email'|'manual'|'none', triggerKinds?: [kind],
//     connectionProvider?: 공급자 id   봇 연결이 다른 공급자의 연결을 써요(Gmail·Calendar 봇 연결 → 사람의 Google 연결, PR 12)
//     connExtra?(connection) → 객체          연결 모양(connOut)에 더할 공급자 칸(Google: 이은 Mac·테스트 모드)
//     how?(bot, connection) → [문자열]                 부르는 법(연결 카드)
//     cleanEvents?(raw) → 객체                          트리거 events(고른 이벤트·거르기, 평문) 모양 확인(던지면 400)
//     reply?({ connection, connector, ref, body, secrets }) → { postId, url? }   원본에 답(실패면 { status, retryAfter? } 를 단 오류)
//     guide?({ connection, connector, ref, text, extUser, secrets }) → { postId }|null   목록 밖 사람에게 안내 답(Slack 나만 보기·GitHub 공개 답글)
//     outKey?(ref) → 문자열, outGapMs?: 수                내보내기 줄(같은 열쇠는 차례로, 간격)
//     onDisconnect?({ connection, secrets })             끊을 때 공급자에서 폐기(실패해도 끊기는 끝남)
//     attach?(ctx)                                       서버가 켤 때 한 번: { db, clock, HttpError, svc, connect(이 파일이 돌려주는 값), publicUrl, adminOf, person, writer, sendTo }
//     routes?(R, T) → [경로]                             공급자 API(/api/svc-connect/<공급자>/… 등, 사람 계정)
//     paths?: { 'POST /hooks/…': (req, res, query) => …, 'GET /o/…': … }   로그인 없는 받기 주소·브라우저 왕복 쪽(정규식 열쇠, server.js 가 넘김)
//     status?(bot, connector, connection) → 상태 칩|''   봇 연결 상태를 공급자가 더 안다면(예: 조직 승인 대기)
//     checkScopes?({ user, bot, scopes, connection })    봇이 고른 범위(저장소 등)가 그 사람이 쓸 수 있는 것인지(던지면 400)
//     checkConnect?({ user, bot, scopes, connection })   봇에서 켤 때마다 더 볼 것(던지면 그 오류. Google: 실행 Mac 의 연결인지)
//     verifyScopes?({ user, bot, scopes, connection, secret }) → 아무 값   저장 전에 공급자 API 로 범위를 확인(비동기, 던지면 그 오류. GitLab 프로젝트 권한)
//     picked?({ bot, connection, scopes })           새로 고른 곳(저장 뒤, 기다리지 않음. 뺀 때에는 빈 목록): 이미 열려 있던 PR·MR 을 뒤에서 채우고 뺀 곳의 것은 지워요
//     afterScopes?({ bot, connector, connection, scopes, prevScopes, prevConnectionId, pre, locale }) → setup   저장 뒤(웹훅 만들기 등), 답의 setup 으로 돌아감
//     onBotDeleted?({ botId, connector: { provider, extApp, connectionId, scopes }, secrets })   봇·봇 연결을 지운 뒤(공급자 쪽 정리)
//     sweep?(t)                                          30초마다(svcTick) }
//   공급자 모듈이 부르는 함수는 createSvcConnect 가 돌려주는 값(saveConnection·receive·recordPost 등)이에요.
import crypto from 'node:crypto';
import { lockSecret, openSecret, sealInbox } from './svcSeal.js';
import { createI18n, i18nFor, sharedTextIn } from './i18n/index.mjs';
import { standalonePage, escapeHtml as esc } from './ohabout-site/standalone.mjs';
import { visitorLang, VARY_LANG } from './ohabout-site/visitorLang.mjs';
import { noteText, tOf, withHtml } from './connectors/connText.mjs';
import { PR_STATE_UNSEEN } from './db.js';
import { trimSlash } from './trimSlash.mjs';
import { unanswered } from './connectors/extShared.js';

export const EXT_PROVIDERS = ['github', 'gitlab', 'jira', 'slack', 'email'];
export const EXT_LOOP_WINDOW_MS = 10 * 60e3; // 같은 스레드 10분에
export const EXT_LOOP_WINDOW_MAX = 3; //        3번까지
export const EXT_LOOP_DAY_MAX = 20; //          하루 20번까지(결정 29)
export const EXT_DEPTH_MAX = 2; // 봇이 봇을 부른 사슬은 깊이 2까지(3이면 끊음)
export const EXT_IN_PER_MINUTE = 120; // 연결마다 분당 받는 이벤트(4.4 받기 한도)
export const EXT_POSTS_KEEP_MS = 7 * 24 * 3600e3;
export const EXT_ASK_TTL_MS = 24 * 3600e3; // 목록 밖 요청을 기다리는 시간(대기열과 같음)
export const EXT_ASK_KEEP_MS = 7 * 24 * 3600e3; // 만료 뒤 봉한 채 두는 시간([다시 보내기], 결정 28)
export const EXT_REPLY_LINES = 60; // 원본 답은 앞 60줄 + "나머지는 ohabout에서"
export const EXT_REPLY_TRIES = 3; // 429·Retry-After 면 3번까지
export const EXT_EXPIRING_MS = 30 * 24 * 3600e3; // 토큰이 30일 안에 끝나면 "곧 끝남"
export const EXT_ASK_LIST_MAX = 200;
export const EXT_ASK_PENDING_MAX = 50; // 봇마다 기다리는 목록 밖·고리 한도 요청(넘으면 더 받지 않고 감사 기록만, 보안 검토 5번)
export const EXT_ASK_PER_REQUESTER_MAX = 5; // 그 가운데 한 사람(공급자·외부 계정)이 차지할 수 있는 수(한 사람이 50개를 다 채워 남의 요청을 막지 못하게, fix-review 12)
export const EXT_GUIDE_GAP_MS = 24 * 3600e3; // 공개 안내 답은 (봇, 스레드, 외부 사람)마다 24시간에 한 번
export const EXT_ASK_PUSH_GAP_MS = 10 * 60e3; // 확인 필요 폰 알림은 봇마다 10분에 한 번(그사이 온 것은 묶어 한 번 더)
const CONN_STATES = ['ok', 'needs_action', 'pending_admin', 'broken'];
const PROVIDER_RE = /^[a-z][a-z0-9-]{1,20}$/;
const EXT_ID_MAX = 200;
const LABEL_MAX = 120;
const REPLY_MAX = 60000;
const ASK_ID_RE = /^[A-Za-z0-9_-]{22}$/;

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const json = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

/** 상태 칩(설계안 7.3.2 다섯 가지): 연결 상태·토큰 만료·봇에서 끔 → ok·relogin·admin·expiring·off. 봇 연결은 남고 연결이 없어졌으면 꺼 둔 것이 아니라 다시 연결할 것 */
export function connStatus(conn, connector = null, now = Date.now()) {
  if (!conn) return connector ? 'relogin' : 'off';
  if (connector && connector.state === 'off') return 'off';
  if (conn.state === 'pending_admin') return 'admin';
  if (conn.state === 'needs_action' || conn.state === 'broken') return 'relogin';
  const exp = [conn.expires_at, connector?.token_expires_at].filter((x) => x != null);
  if (exp.some((x) => x <= now)) return 'relogin';
  if (exp.some((x) => x - now < EXT_EXPIRING_MS)) return 'expiring';
  return 'ok';
}

/** 원본에 쓸 답: 앞 60줄(넘으면 "나머지는 ohabout에서") + "ohabout에서 열기" 링크 */
export function replyBody(text, link) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').trim().split('\n');
  const cut = lines.length > EXT_REPLY_LINES;
  const head = lines.slice(0, EXT_REPLY_LINES).join('\n').slice(0, REPLY_MAX);
  return [head, cut ? '…나머지는 Oh! About에서 볼 수 있어요.' : '', link ? `Oh! About에서 열기: ${link}` : ''].filter(Boolean).join('\n\n'); // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
}

/** 목록 밖 사람에게 보낼 안내(Slack 나만 보기·GitHub/GitLab/Jira 공개 답글이 같은 문구) */
export function guidanceText(botName, ownerName) {
  const o = ownerName ? `${ownerName} 님` : '주인'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
  return `이 봇(‘${botName}’)은 ${o}만 부를 수 있어요. ${o}에게 요청을 전했어요.`; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
}

/** "ohabout에서 열기" 쪽(내용 없음): 앱 열기 + 설치 안내. 실행 번호만 주소에 있어요. */
const OPEN_SCRIPT = "const m = /^\\/o\\/svc-run\\/(\\d{1,15})$/.exec(location.pathname); if (m) { const a = document.getElementById('open'); a.href = 'ohabout://svc-run/' + m[1]; a.hidden = false; }";
const OPEN_HASH = crypto.createHash('sha256').update(OPEN_SCRIPT).digest('base64');
export const openPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', Vary: VARY_LANG,
  'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${OPEN_HASH}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
};
/** 열기 쪽 화면(언어별): 앱 밖에서 브라우저로 여는 링크라 방문자의 언어(visitorLang)로 정해요. */
export function openPageFor(locale = 'ko') {
  const t = tOf(locale);
  return standalonePage({
    title: t('server.conn.open.title'), glyph: 'link', lang: locale,
    body: `<h1>${esc(t('server.conn.open.heading'))}</h1>
<p>${esc(t('server.conn.open.text'))}</p>
<div class="acts"><a id="open" class="btn" hidden>${esc(t('server.conn.open.button'))}</a></div>
<p class="small">${withHtml(t('server.conn.open.noApp'), { link: `<a href="/install">${esc(t('server.conn.open.installGuide'))}</a>` })}</p>`,
    script: `<script>${OPEN_SCRIPT}</script>`,
  });
}

export function createSvcConnect(d) {
  const {
    db, clock, HttpError, enabled, svc, secretKey, sendTo, notifyUser, q, canSeeRoom, publicUrl = '', originOf = () => '', adoptHooks = () => 0,
    providers: list = [], adminOf, orgOf = () => '', orgMemberIds = () => [], emailTrusted = () => false, fetchImpl = globalThis.fetch, serverId = () => '',
    langOf = (req) => visitorLang(req).lang, // 브라우저로 연 페이지의 언어(server.js 의 pageLang)
    afterCommit = (fn) => fn(), logLine = () => {}, audit = () => {}, // server.js: 저장이 끝난 뒤에(되돌리면 부르지 않음) · 운영 기록 한 줄 · 감사 기록 한 줄
  } = d;
  const providers = new Map();
  for (const p of list) {
    if (!p || !PROVIDER_RE.test(p.id) || providers.has(p.id) || !['server', 'user'].includes(p.scope)) throw new Error(`서비스 봇 연결 공급자 모양이 맞지 않아요: ${p?.id}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    providers.set(p.id, p);
  }
  const c$ = {
    conn: db.prepare('SELECT * FROM svc_connections WHERE id = ?'),
    connsOf: db.prepare("SELECT * FROM svc_connections WHERE owner_id = ? AND scope = 'user' ORDER BY id"),
    serverConns: db.prepare("SELECT * FROM svc_connections WHERE scope = 'server' ORDER BY id"),
    addConn: db.prepare(`INSERT INTO svc_connections (scope, owner_id, provider, base_url, ext_account, label, state, secret_enc, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`),
    setConnSecret: db.prepare('UPDATE svc_connections SET secret_enc = ?, updated_at = ? WHERE id = ?'),
    setConn: db.prepare('UPDATE svc_connections SET base_url = ?, ext_account = ?, label = ?, state = ?, expires_at = ?, updated_at = ? WHERE id = ?'),
    connState: db.prepare('UPDATE svc_connections SET state = ?, last_error = ?, last_error_at = ?, updated_at = ? WHERE id = ?'),
    connEvent: db.prepare('UPDATE svc_connections SET last_event_at = ? WHERE id = ?'),
    dropConn: db.prepare('DELETE FROM svc_connections WHERE id = ?'),
    connector: db.prepare('SELECT * FROM svc_bot_connectors WHERE bot_id = ? AND provider = ?'),
    connectorsOf: db.prepare('SELECT * FROM svc_bot_connectors WHERE bot_id = ? ORDER BY provider'),
    connectorsOfConn: db.prepare('SELECT * FROM svc_bot_connectors WHERE connection_id = ?'),
    // scope_ids: 다른 연결로 옮기면 비워요(다른 사이트의 같은 번호는 다른 프로젝트예요)
    putConnector: db.prepare(`INSERT INTO svc_bot_connectors (bot_id, provider, connection_id, owner_id, state, ext_app, scopes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bot_id, provider) DO UPDATE SET connection_id = excluded.connection_id, state = excluded.state, scopes = excluded.scopes, lost = '', updated_at = excluded.updated_at,
        scope_ids = CASE WHEN connection_id = excluded.connection_id THEN scope_ids ELSE '{}' END`),
    loseConnector: db.prepare("UPDATE svc_bot_connectors SET state = 'off', secret_enc = '', lost = ?, updated_at = ? WHERE bot_id = ? AND provider = ?"),
    // 연결이 없어진 채 남은 그 사람의 봇 연결(같은 곳에 다시 연결하면 이어 붙여요)
    orphans: db.prepare("SELECT * FROM svc_bot_connectors WHERE owner_id = ? AND lost <> '' AND connection_id NOT IN (SELECT id FROM svc_connections) ORDER BY bot_id, provider"),
    setConnectorApp: db.prepare('UPDATE svc_bot_connectors SET ext_app = ?, token_expires_at = ?, updated_at = ? WHERE bot_id = ? AND provider = ?'),
    setConnectorSecret: db.prepare('UPDATE svc_bot_connectors SET secret_enc = ?, updated_at = ? WHERE bot_id = ? AND provider = ?'),
    connectorEvent: db.prepare('UPDATE svc_bot_connectors SET last_event_at = ? WHERE bot_id = ? AND provider = ?'),
    dropConnector: db.prepare('DELETE FROM svc_bot_connectors WHERE bot_id = ? AND provider = ?'),
    pauseConnTriggers: db.prepare("UPDATE svc_bot_triggers SET state = 'paused', paused_by = 'conn', next_at = NULL, updated_at = ? WHERE connector_id = ? AND state = 'on'"),
    pauseBotProviderTriggers: db.prepare("UPDATE svc_bot_triggers SET state = 'paused', paused_by = ?, next_at = NULL, updated_at = ? WHERE bot_id = ? AND kind = ? AND state = 'on'"),
    forgetPause: db.prepare("UPDATE svc_bot_triggers SET paused_by = '' WHERE bot_id = ? AND kind = ? AND paused_by = 'conn'"),
    moveTriggers: db.prepare('UPDATE svc_bot_triggers SET connector_id = ? WHERE bot_id = ? AND kind = ? AND connector_id IS NOT ?'),
    resumeTriggers: db.prepare("UPDATE svc_bot_triggers SET state = 'on', paused_by = '', updated_at = ? WHERE bot_id = ? AND kind = ? AND state = 'paused' AND paused_by = 'conn'"),
    eventTriggers: db.prepare(`SELECT t.* FROM svc_bot_triggers t JOIN svc_bots b ON b.id = t.bot_id JOIN svc_bot_connectors c ON c.bot_id = t.bot_id AND c.provider = t.kind
      WHERE t.kind = ? AND t.connector_id = ? AND t.state = 'on' AND b.state = 'on' AND b.deleted_at IS NULL AND c.state = 'on' ORDER BY t.id`),
    ident: db.prepare('SELECT * FROM ext_identities WHERE provider = ? AND ext_id = ?'),
    identsOf: db.prepare('SELECT * FROM ext_identities WHERE user_id = ? ORDER BY provider, ext_id'),
    putIdent: db.prepare(`INSERT INTO ext_identities (provider, ext_id, user_id, how, label, verified_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, ext_id) DO UPDATE SET user_id = excluded.user_id, how = excluded.how, label = excluded.label, verified_at = excluded.verified_at`),
    dropIdent: db.prepare('DELETE FROM ext_identities WHERE provider = ? AND ext_id = ? AND user_id = ?'),
    userByEmail: db.prepare("SELECT * FROM users WHERE lower(email) = lower(?) AND status = 'active' AND bot_room IS NULL"),
    // 우리 글 기록은 연결마다(열쇠 `<연결>:<글 번호>`): 인스턴스가 다르면 글 번호가 겹칠 수 있고, 가짜 인스턴스가 돌려준 번호로 진짜 인스턴스의 글을 막지 못하게(보안 검토 6번)
    post: db.prepare('SELECT * FROM svc_bot_ext_posts WHERE provider = ? AND ext_post_id = ?'),
    // 살아 있는 봇과 연결만: 바깥에 쓰고 돌아온 사이 봇·연결·계정이 없어졌으면 적지 않아요
    addPost: db.prepare(`INSERT OR REPLACE INTO svc_bot_ext_posts (provider, ext_post_id, bot_id, run_id, at, connection_id, post_id) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
      WHERE EXISTS (SELECT 1 FROM svc_bots WHERE id = ?3 AND deleted_at IS NULL) AND (?6 IS NULL OR EXISTS (SELECT 1 FROM svc_connections WHERE id = ?6))`),
    postsAny: db.prepare('SELECT run_id FROM svc_bot_ext_posts WHERE provider = ? AND post_id = ? AND run_id IS NOT NULL ORDER BY at DESC LIMIT 5'),
    purgePosts: db.prepare('DELETE FROM svc_bot_ext_posts WHERE at < ?'),
    // 봇이 그 서비스와 떨어질 때(연결 끊기·봇에서 빼기): 받은 요청·우리 글 번호·스레드 기록. 스레드 열쇠는 `<서비스>:…`
    dropPostsFrom: db.prepare('DELETE FROM svc_bot_ext_posts WHERE bot_id = ? AND provider = ?'),
    dropAsksFrom: db.prepare('DELETE FROM svc_ext_asks WHERE bot_id = ? AND provider = ?'),
    dropHitsFrom: db.prepare("DELETE FROM svc_ext_hits WHERE bot_id = ?1 AND substr(thread, 1, length(?2) + 1) = ?2 || ':'"),
    dropGuidesFrom: db.prepare("DELETE FROM svc_ext_guides WHERE bot_id = ?1 AND substr(thread, 1, length(?2) + 1) = ?2 || ':'"),
    // 외부 사람 번호: 실행 기록은 남기고 누구였는지만 비워요(다른 워크스페이스에 다시 연결하면 같은 번호가 남을 수 있어요)
    dropRunUsers: db.prepare("UPDATE svc_bot_runs SET ext_ref = json_remove(ext_ref, '$.target.user') WHERE bot_id = ? AND source = ? AND kind = 'ext' AND json_valid(ext_ref) AND json_extract(CASE WHEN json_valid(ext_ref) THEN ext_ref END, '$.target.user') IS NOT NULL"),
    dropInboxUsers: db.prepare("UPDATE svc_bot_inbox SET ext_ref = json_remove(ext_ref, '$.target.user') WHERE bot_id = ? AND source = ? AND kind = 'ext' AND json_valid(ext_ref) AND json_extract(CASE WHEN json_valid(ext_ref) THEN ext_ref END, '$.target.user') IS NOT NULL"),
    dropUnseenPrs: db.prepare(PR_STATE_UNSEEN),
    dropLostHooks: db.prepare('DELETE FROM svc_ext_hooks WHERE connection_id NOT IN (SELECT id FROM svc_connections)'),
    dropLostInstalls: db.prepare('DELETE FROM svc_gh_installs WHERE connection_id NOT IN (SELECT id FROM svc_connections)'),
    hits: db.prepare('SELECT COUNT(*) AS n FROM svc_ext_hits WHERE bot_id = ? AND thread = ? AND at > ?'),
    addHit: db.prepare('INSERT INTO svc_ext_hits (bot_id, thread, at) VALUES (?, ?, ?)'),
    purgeHits: db.prepare('DELETE FROM svc_ext_hits WHERE at < ?'),
    ask: db.prepare('SELECT * FROM svc_ext_asks WHERE id = ?'),
    asksOf: db.prepare("SELECT * FROM svc_ext_asks WHERE owner_id = ? AND state IN ('pending', 'expired') ORDER BY created_at, rowid"),
    // 같은 스레드·같은 사람·같은 까닭의 기다리는 요청(한 줄로 합침)
    sameAsk: db.prepare(`SELECT * FROM svc_ext_asks WHERE bot_id = ? AND state = 'pending' AND reason = ? AND json_extract(ext_ref, '$.thread') = ? AND json_extract(ext_user, '$.id') = ?
      ORDER BY created_at DESC LIMIT 1`),
    fillAsk: db.prepare("UPDATE svc_ext_asks SET sealed_payload = ? WHERE id = ? AND sealed_payload = ? AND state = 'pending'"),
    mergeAsk: db.prepare('UPDATE svc_ext_asks SET ext_user = ?, ext_ref = ?, asker_id = ?, depth = ?, sealed_payload = ?, trigger_id = ?, expires_at = ? WHERE id = ?'),
    pendingAsks: db.prepare("SELECT COUNT(*) AS n FROM svc_ext_asks WHERE bot_id = ? AND state = 'pending'"),
    pendingAsksBy: db.prepare("SELECT COUNT(*) AS n FROM svc_ext_asks WHERE bot_id = ? AND state = 'pending' AND provider = ? AND json_extract(ext_user, '$.id') = ?"),
    guided: db.prepare('SELECT at FROM svc_ext_guides WHERE bot_id = ? AND thread = ? AND ext_user = ?'),
    putGuided: db.prepare('INSERT OR REPLACE INTO svc_ext_guides (bot_id, thread, ext_user, at) VALUES (?, ?, ?, ?)'),
    userLanguage: db.prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = 'language'"),
    deviceLanguage: db.prepare('SELECT lang FROM push_devices WHERE user_id = ? AND lang IS NOT NULL ORDER BY last_seen DESC, id DESC LIMIT 1'),
    purgeGuided: db.prepare('DELETE FROM svc_ext_guides WHERE at < ?'),
    addAsk: db.prepare(`INSERT INTO svc_ext_asks (id, bot_id, owner_id, provider, reason, connection_id, trigger_id, ext_user, ext_ref, asker_id, depth, sealed_payload, state, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`),
    dropAsk: db.prepare('DELETE FROM svc_ext_asks WHERE id = ?'),
    expireAsks: db.prepare("UPDATE svc_ext_asks SET state = 'expired', ended_at = ? WHERE state = 'pending' AND expires_at < ?"),
    expiredAsks: db.prepare("SELECT * FROM svc_ext_asks WHERE state = 'pending' AND expires_at < ?"),
    purgeAsks: db.prepare("DELETE FROM svc_ext_asks WHERE state = 'expired' AND ended_at < ?"),
    setExtList: db.prepare('UPDATE svc_bots SET ext_ask_list = ?, updated_at = ? WHERE id = ?'),
    runReply: db.prepare('UPDATE svc_bot_runs SET ext_reply = ?, ext_reply_error = ? WHERE id = ?'),
    unsureRuns: db.prepare("SELECT id, created_at FROM svc_bot_runs WHERE (id = ? OR inbox_id = ?) AND ext_reply = 'failed' AND ext_reply_error = 'unsure' ORDER BY id"),
  };

  const off = () => new HttpError(404, 'not_found', 'errors.not_found');
  function person(req) {
    if (!enabled) throw off();
    return svc.person(req);
  }
  function writer(req) {
    if (!enabled) throw off();
    return svc.writer(req);
  }
  const providerOf = (id) => {
    const p = providers.get(id);
    if (!p) throw new HttpError(400, 'no_svc_provider', 'errors.no_svc_provider');
    return p;
  };
  const pathList = []; // [{ method, re, fn }] 공급자의 로그인 없는 주소
  const changed = (botId, ownerId) => sendTo(ownerId, { type: 'svc.changed', botId });
  const connChanged = (userId) => { if (userId) sendTo(userId, { type: 'svc.connections' }); };

  /** 지워지지 않은 계정인지. 바깥 서비스를 기다리는 사이 계정을 지울 수 있어서, 돌아온 뒤 적기 전에 봐요 */
  const alive = (userId) => { const u = q.userById.get(userId); return !!u && u.status !== 'deleted'; };
  const connGone = () => new HttpError(409, 'connection_gone', 'errors.connection_gone');
  /** 바깥 서비스를 기다린 뒤에도 연결이 있어야 하는 자리: 그사이 끊었으면 409 */
  const needConn = (id) => { const c = c$.conn.get(id); if (!c) throw connGone(); return c; };
  /** 바깥 서비스가 지우기를 받지 않아 그쪽에 남은 것. 운영자가 찾을 수 있게 번호만 한 줄로 남겨요(토큰·주소·이름은 적지 않고, 다시 시도하지도 않아요) */
  const left = (provider, ids) => { const some = ids.filter(Boolean).map(String); if (some.length) logLine('warn', 'svc_outside_left', { provider, ids: some }); };

  // ---------- 잠근 비밀값(서버 보관 열쇠, AAD 로 줄마다 묶음)

  const connAad = (id) => `svcconn:${id}`;
  const connectorAad = (botId, provider) => `svcbotconn:${botId}:${provider}`;
  const lock = (aad, value) => lockSecret(secretKey, aad, JSON.stringify(value ?? null));
  const open = (aad, locked) => { if (!locked) return null; const t = openSecret(secretKey, aad, locked); return t === null ? null : json(t, null); };

  /** 연결 하나를 만들거나 고쳐요(공급자 모듈이 OAuth·토큰 붙여 넣기를 끝낸 뒤). secret 은 서버 보관 열쇠로 잠가 둬요. → 연결 번호 */
  function saveConnection({ id = null, scope, ownerId = null, provider, baseUrl = '', extAccount = '', label = '', state = 'ok', secret, expiresAt = null }) {
    providerOf(provider);
    if (!['server', 'user'].includes(scope) || (scope === 'user' && !Number.isSafeInteger(ownerId))) throw new Error('연결 범위가 맞지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (!CONN_STATES.includes(state)) throw new Error('연결 상태가 맞지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    // 토큰을 확인하는 사이 계정을 지웠거나 연결을 끊었으면 다시 만들지 않아요. 서버 연결은 만든 관리자가 떠나도 남고, 만든 사람만 비워요
    if (ownerId !== null && !alive(ownerId)) { if (scope === 'user') throw connGone(); ownerId = null; }
    const t = clock();
    let connId = id;
    if (connId) {
      const cur = needConn(connId);
      if (cur.provider !== provider) throw new Error('연결 공급자가 맞지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
      c$.setConn.run(clip(baseUrl, 300), clip(extAccount, 200), clip(label, LABEL_MAX), state, expiresAt, t, connId);
    } else {
      connId = Number(c$.addConn.run(scope, ownerId, provider, clip(baseUrl, 300), clip(extAccount, 200), clip(label, LABEL_MAX), state, expiresAt, t, t).lastInsertRowid);
    }
    if (secret !== undefined) c$.setConnSecret.run(secret === null ? '' : lock(connAad(connId), secret), t, connId);
    connChanged(ownerId);
    for (const c of c$.connectorsOfConn.all(connId)) changed(c.bot_id, c.owner_id);
    return connId;
  }
  const openConnectionSecret = (connId) => { const c = c$.conn.get(connId); return c ? open(connAad(c.id), c.secret_enc) : null; };
  /** 연결 상태 바꾸기(토큰 갱신 실패·관리자 승인 대기 등). 감사 기록은 그 연결을 켠 봇마다 token_fail·token_refresh */
  function setConnectionState(connId, state, error = '') {
    if (!CONN_STATES.includes(state)) throw new Error('연결 상태가 맞지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    const c = c$.conn.get(connId);
    if (!c) return;
    const t = clock();
    c$.connState.run(state, clip(error, 200), error ? t : c.last_error_at, t, connId);
    if (state !== c.state) {
      const seen = new Set(); // 한 봇이 같은 연결을 둘(Gmail·Calendar)로 써도 감사 기록은 한 줄
      for (const k of c$.connectorsOfConn.all(connId)) {
        const bot = seen.has(k.bot_id) ? null : svc.s$.bot.get(k.bot_id);
        seen.add(k.bot_id);
        if (bot) svc.audit(bot, state === 'ok' ? 'token_refresh' : 'token_fail', { source: c.provider, extId: connId, detail: clip(error || state, 100) });
        changed(k.bot_id, k.owner_id);
      }
      connChanged(c.owner_id);
    }
  }
  function saveConnectorSecret(botId, provider, secret, { extApp, tokenExpiresAt } = {}) {
    const k = c$.connector.get(botId, provider);
    if (!k) throw connGone();
    const t = clock();
    c$.setConnectorSecret.run(secret == null ? '' : lock(connectorAad(botId, provider), secret), t, botId, provider);
    if (extApp !== undefined || tokenExpiresAt !== undefined) c$.setConnectorApp.run(extApp !== undefined ? clip(extApp, 200) : k.ext_app, tokenExpiresAt !== undefined ? tokenExpiresAt : k.token_expires_at, t, botId, provider);
    changed(botId, k.owner_id);
  }
  const openConnectorSecret = (botId, provider) => { const k = c$.connector.get(botId, provider); return k ? open(connectorAad(botId, provider), k.secret_enc) : null; };

  // ---------- 바깥으로 보이는 모양

  /** 이 연결을 쓰는(살아 있는) 봇들 */
  const botsOfConn = (id) => [...new Set(c$.connectorsOfConn.all(id).map((k) => k.bot_id))].map((x) => svc.s$.bot.get(x)).filter(Boolean);
  // names: 내 연결일 때만 봇 이름을 실어요(끊기 전에 무엇이 멈추는지 보이게). 서버 연결은 남의 봇도 쓰므로 수만
  function connOut(c, { withBots = true, names = false, locale } = {}) {
    const p = providers.get(c.provider);
    return {
      id: c.id, scope: c.scope, provider: c.provider, providerLabel: p?.label || c.provider, baseUrl: c.base_url, extAccount: c.ext_account, label: c.label,
      state: c.state, status: connStatus(c, null, clock()), lastError: noteText(c.last_error, locale), lastErrorAt: iso(c.last_error_at), expiresAt: iso(c.expires_at), lastEventAt: iso(c.last_event_at),
      hasSecret: !!c.secret_enc, createdAt: iso(c.created_at), updatedAt: iso(c.updated_at),
      ...(withBots ? { bots: botsOfConn(c.id).length } : {}), ...(names ? { botNames: botsOfConn(c.id).map((b) => b.name) } : {}),
      ...(p?.connExtra ? p.connExtra(c) : {}),
    };
  }
  function connectorOut(bot, k, locale) {
    const c = k.connection_id ? c$.conn.get(k.connection_id) : null;
    const p = providers.get(k.provider);
    return {
      provider: k.provider, providerLabel: p?.label || k.provider, connectionId: k.connection_id, state: k.state, status: connStatus(c, k, clock()),
      extApp: k.ext_app, scopes: json(k.scopes, []), tokenExpiresAt: iso(k.token_expires_at), lastEventAt: iso(k.last_event_at), hasSecret: !!k.secret_enc,
      ...(c ? {} : { gone: true, lastUrl: String(json(k.lost, null)?.base || '') }), connection: c ? connOut(c, { withBots: false, locale }) : null, how: p?.how ? p.how(bot, c, tOf(locale)) : [],
      ...(p?.status ? { status: (c && k.state !== 'off' && p.status(bot, k, c)) || connStatus(c, k, clock()) } : {}),
      ...(c && p?.need?.(bot, k, c) ? { need: p.need(bot, k, c) } : {}),
    };
  }
  const identOut = (i) => ({ provider: i.provider, extId: i.ext_id, how: i.how, label: i.label, verifiedAt: iso(i.verified_at) });
  function askOut(a) {
    const bot = svc.s$.bot.get(a.bot_id);
    return {
      id: a.id, botId: a.bot_id, botName: bot?.name || '', provider: a.provider, providerLabel: providers.get(a.provider)?.label || a.provider, reason: a.reason,
      extUser: json(a.ext_user, {}), ref: json(a.ext_ref, {}), state: a.state, createdAt: iso(a.created_at), expiresAt: iso(a.expires_at), sealedPayload: a.sealed_payload,
    };
  }

  // ---------- 서버 공개 주소

  const urlState = { reachable: null, checkedAt: null, problem: '', status: null }; // problem: 서버 공개 주소를 쓸 수 없는 까닭의 코드(사전 server.urlProblem.<코드>)
  const i18nByLocale = new Map();
  // locale: 까닭 글을 그릴 언어(요청의 언어, 없으면 한국어)
  function serverInfo(locale = 'ko') {
    let https = false;
    try { https = new URL(publicUrl).protocol === 'https:'; } catch {}
    const problemCode = !publicUrl ? 'empty' : !https ? 'notHttps' : urlState.problem;
    const problemStatus = urlState.status;
    if (!i18nByLocale.has(locale)) i18nByLocale.set(locale, createI18n(locale));
    const problem = problemCode ? i18nByLocale.get(locale).t(`server.urlProblem.${problemCode}`, { status: problemStatus }) : '';
    return { publicUrl, https, reachable: urlState.reachable, checkedAt: iso(urlState.checkedAt), problem, problemCode, problemStatus, usable: !!publicUrl && https && urlState.reachable !== false };
  }
  async function checkPublicUrl() {
    urlState.checkedAt = clock();
    if (!publicUrl) { urlState.reachable = false; urlState.problem = 'empty'; urlState.status = null; return serverInfo(); }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5000);
    timer.unref?.();
    try {
      const res = await fetchImpl(`${trimSlash(publicUrl)}/api/health`, { signal: ac.signal, headers: { 'X-Room-Proto': '3' } });
      const body = await res.json().catch(() => null);
      const same = res.ok && body?.app && (!serverId() || body.serverId === serverId());
      urlState.reachable = !!same;
      urlState.problem = same ? '' : res.ok ? 'otherServer' : 'status';
      urlState.status = same || res.ok ? null : res.status;
    } catch (e) {
      urlState.reachable = false;
      urlState.problem = e?.name === 'AbortError' ? 'timeout' : 'unreachable';
      urlState.status = null;
    } finally { clearTimeout(timer); }
    return serverInfo();
  }
  /** "ohabout에서 열기" 주소(내용·토큰 없음) */
  const openLink = (runId, req = null) => `${trimSlash(publicUrl || (req ? originOf(req) : ''))}/o/svc-run/${runId}`;

  // ---------- 외부 계정 잇기(결정 22)

  /**
   * 외부 계정을 사람에 이어요. how: 'oauth'(공급자 로그인으로 본인임을 확인) · 'email'(확인된 같은 메일) · 'manual'(본인이 적음, identity 가 manual 인 공급자만)
   * 로그인으로 확인한 것은 남이 이어 둔 것(메일·손)도 가져와요. 메일·손 잇기는 남이 이어 둔 번호를 바꾸지 못해요(409).
   */
  function linkIdentity({ provider, extId, userId, how, label = '' }) {
    if (!EXT_PROVIDERS.includes(provider) && !providers.has(provider)) throw new HttpError(400, 'bad_provider', 'errors.bad_provider');
    const id = clip(extId, EXT_ID_MAX);
    if (!id) throw new HttpError(400, 'bad_ext_id', 'errors.bad_ext_id');
    if (!['oauth', 'email', 'manual'].includes(how)) throw new HttpError(400, 'bad_how', 'errors.bad_how');
    if (!alive(userId)) throw connGone();
    const p = providers.get(provider);
    if (how === 'manual' && p?.identity !== 'manual') throw new HttpError(400, 'manual_not_allowed', 'errors.manual_not_allowed');
    const cur = c$.ident.get(provider, id);
    if (cur && cur.user_id !== userId && how !== 'oauth') throw new HttpError(409, 'ext_identity_taken', 'errors.ext_identity_taken');
    if (cur && cur.user_id === userId && cur.how === 'oauth' && how !== 'oauth') return identOut(cur); // 로그인으로 이은 것을 약한 방법으로 덮지 않음
    c$.putIdent.run(provider, id, userId, how, clip(label, LABEL_MAX), clock());
    if (cur && cur.user_id !== userId) {
      // 로그인으로 확인한 잇기가 남이 이어 둔 외부 계정을 가져갔어요: 원래 사람에게 알려요(내가 한 일이 아니면 알아차리게, 보안 검토 2번)
      connChanged(cur.user_id);
      notifyUser(cur.user_id, 'svc_identity_moved', { provider: providers.get(provider)?.label || provider, label: clip(cur.label || label, 100) });
    }
    connChanged(userId);
    return identOut(c$.ident.get(provider, id));
  }
  /**
   * 메일로 저절로 잇기(Slack·Jira·메일 보낸 사람): 외부 쪽 메일이 확인된 것(extVerified)이고 ohabout 계정의 메일도 확인된 것(emailTrusted)일 때만.
   * → 이은 사용자 번호 또는 null
   */
  function linkByEmail({ provider, extId, email, extVerified, label = '' }) {
    if (!extVerified || typeof email !== 'string' || !email.includes('@')) return null;
    const user = c$.userByEmail.get(email.trim());
    if (!user || !emailTrusted(user)) return null;
    const cur = c$.ident.get(provider, clip(extId, EXT_ID_MAX));
    if (cur && cur.user_id !== user.id) return null; // 남이 이어 둔 것(로그인·손)을 메일로 바꾸지 않음
    if (!cur) linkIdentity({ provider, extId, userId: user.id, how: 'email', label });
    return user.id;
  }
  /** 외부 사람 → ohabout 사용자 번호(잇지 않았으면 null). email 공급자(메일 보낸 사람)는 확인된 같은 메일이면 그 사람 */
  function resolveIdentity(provider, extUser) {
    const id = clip(extUser?.id, EXT_ID_MAX);
    if (provider === 'email') {
      const user = id ? c$.userByEmail.get(id) : null;
      return user && emailTrusted(user) ? user.id : null;
    }
    const row = id ? c$.ident.get(provider, id) : null;
    const u = row ? q.userById.get(row.user_id) : null;
    return u && u.status === 'active' ? u.id : null;
  }

  // ---------- 누가 부를 수 있나(6.2.1)

  const extListOf = (bot) => json(bot.ext_ask_list || '[]', []);
  /** 봇의 외부 허용 목록 모양 맞추기: [{ provider, id?, login?, email?, domain? }] */
  function cleanExtList(raw) {
    if (!Array.isArray(raw) || raw.length > EXT_ASK_LIST_MAX) throw new HttpError(400, 'bad_ext_list', 'errors.bad_ext_list', undefined, { extAskListMax: EXT_ASK_LIST_MAX });
    const out = [];
    const seen = new Set();
    for (const e of raw) {
      if (!e || typeof e !== 'object' || !(EXT_PROVIDERS.includes(e.provider) || providers.has(e.provider))) throw new HttpError(400, 'bad_ext_list', 'errors.bad_ext_list_2');
      const item = { provider: e.provider };
      if (e.provider === 'email') {
        if (typeof e.domain === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(e.domain)) item.domain = e.domain.toLowerCase();
        else if (typeof e.email === 'string' && /^[^@\s]+@[^@\s]+$/.test(e.email)) item.email = e.email.toLowerCase().slice(0, 200);
        else throw new HttpError(400, 'bad_ext_list', 'errors.bad_ext_list_3');
      } else {
        if (e.id !== undefined) item.id = clip(e.id, EXT_ID_MAX);
        if (e.login !== undefined) item.login = clip(e.login, 100);
        if (!item.id && !item.login) throw new HttpError(400, 'bad_ext_list', 'errors.bad_ext_list_4');
      }
      const key = JSON.stringify(item).toLowerCase();
      if (!seen.has(key)) { seen.add(key); out.push(item); }
    }
    return out;
  }
  /**
   * 외부 허용 목록(보안 검토 8번): 번호(id)가 있는 항목은 번호로만 견줘요(GitHub·GitLab 로그인은 이름을 바꾸면 남이 다시 쓸 수 있어서).
   * 로그인만 적은 항목은 처음 맞은 사람의 번호로 굳혀요(그 뒤로는 번호로만).
   * 메일·도메인 항목은 메일 공급자(provider 'email')의 보낸 사람이나 서버가 확인한 메일(extUser.emailVerified)만 견줘요.
   * Jira Data Center 처럼 사람이 프로필 메일을 직접 바꿀 수 있는 공급자의 웹훅 메일로는 맞추지 않아요(fix-review 11).
   */
  function extAllowed(bot, provider, extUser) {
    const id = clip(extUser?.id, EXT_ID_MAX);
    const login = String(extUser?.login ?? '').toLowerCase();
    const email = (provider === 'email' ? String(extUser?.email ?? id) : extUser?.emailVerified === true ? String(extUser?.email ?? '') : '').toLowerCase();
    const list = extListOf(bot);
    let pin = -1;
    const ok = list.some((e, i) => {
      if (e.provider === 'email') return !!email && (e.email ? e.email === email : email.endsWith(`@${e.domain}`));
      if (e.provider !== provider) return false;
      if (e.id) return !!id && e.id === id;
      if (e.login && login && e.login.toLowerCase() === login && id) { pin = i; return true; }
      return false;
    });
    if (pin >= 0) {
      list[pin] = { ...list[pin], id };
      c$.setExtList.run(JSON.stringify(list), clock(), bot.id);
      svc.audit(bot, 'ext_allow', { source: provider, extId: clip(login, 100), detail: 'pinned' });
      changed(bot.id, bot.owner_id);
    }
    return ok;
  }
  /** 이어진 사람은 봇의 "누가 부를 수 있나"(그 방 구성원 = 봇이 놓인 방 가운데 지금 볼 수 있는 곳이 하나라도) */
  /** 외부 사람이 이 봇을 부를 수 있나(이어진 사람은 누가 부를 수 있나, 아니면 외부 허용 목록). 공급자의 공개 저장소 거르기가 써요. */
  function canAsk(bot, provider, extUser) {
    const userId = resolveIdentity(provider, extUser);
    return userId ? ohaboutAllowed(bot, userId) : extAllowed(bot, provider, extUser);
  }
  function ohaboutAllowed(bot, userId) {
    if (bot.owner_id === userId) return true;
    if (bot.who_can_ask === 'list') return json(bot.ask_list, []).includes(userId);
    if (bot.who_can_ask === 'room') return svc.s$.placesOfBot.all(bot.id).some((p) => canSeeRoom(p.room_id, userId));
    return false;
  }

  // ---------- 받기(공급자 모듈이 부름)

  const inCounts = new Map();
  function rateIn(connId) {
    const minute = Math.floor(clock() / 60e3);
    const cur = inCounts.get(connId);
    const n = cur?.minute === minute ? cur.n + 1 : 1;
    inCounts.set(connId, { minute, n });
    if (inCounts.size > 5000) for (const [k, v] of inCounts) if (v.minute !== minute) inCounts.delete(k);
    return n <= EXT_IN_PER_MINUTE;
  }
  const userOut = (u) => ({ id: clip(u?.id, EXT_ID_MAX), ...(u?.login ? { login: clip(u.login, 100) } : {}), ...(u?.name ? { name: clip(u.name, 100) } : {}), ...(u?.bot ? { bot: true } : {}) });
  // 이름표를 다시 그릴 재료(hooks.extLabel.* 열쇠와 짧은 값 몇 개)만 남겨요. 모양이 다르면 버리고 label 그대로 보여요
  const l10nOut = (l) => {
    if (!l || typeof l.key !== 'string' || !/^hooks\.extLabel\.[A-Za-z]{1,20}$/.test(l.key)) return null;
    const p = l.params && typeof l.params === 'object' && !Array.isArray(l.params) ? Object.entries(l.params).slice(0, 8) : [];
    const params = Object.fromEntries(p.filter(([k, v]) => /^[A-Za-z]{1,20}$/.test(k) && ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, typeof v === 'string' ? clip(v, 200) : v]));
    return { key: l.key, params };
  };
  // 서버가 만드는 서비스 봇 글(웹훅 그대로 올리기 글)에는 요청한 기기가 없어요: 봇 주인 계정의 언어 설정(user_settings language)으로 그려요.
  // 'auto'(기기 따름, 처음 값)·없음·모르는 값이면 가장 최근에 쓴 폰 알림 기기의 언어(push_devices.lang), 그것도 없으면 'ko'.
  const ownerLang = (userId) => {
    let v = null;
    try { v = JSON.parse(c$.userLanguage.get(userId)?.value ?? 'null'); } catch {}
    if (i18nFor(v)) return v;
    const d = c$.deviceLanguage.get(userId)?.lang;
    return i18nFor(d) ? d : 'ko';
  };
  const refOut = (r, connId) => ({ thread: clip(r?.thread, 300), label: clip(r?.label, 200), ...(l10nOut(r?.l10n) ? { l10n: l10nOut(r.l10n) } : {}), ...(r?.url ? { url: clip(r.url, 500) } : {}), ...(r?.postId ? { postId: clip(r.postId, 200) } : {}), ...(Number.isFinite(r?.at) ? { at: r.at } : {}), ...(r?.target ? { target: r.target } : {}), ...(connId ? { connectionId: connId } : {}) });

  /**
   * 목록 밖 요청·고리 한도 멈춤: 대기열에 넣지 않고 봉해 두고 주인에게 알려요. → { id, merged } 또는 null(봇마다 상한을 넘어 받지 않음)
   * 수 제한(보안 검토 5번): 같은 스레드·같은 사람·같은 까닭의 기다리는 요청이 있으면 그 줄에 합쳐요(가장 새 요청으로 바꾸고 기다리는 시간을 다시 24시간).
   * 앞 글을 읽느라 늦게 닿은 앞 요청(ref.at 이 더 이름)은 나중 요청을 덮지 않아요.
   * 봇마다 기다리는 요청은 EXT_ASK_PENDING_MAX 개까지, 그 가운데 한 사람(공급자·외부 계정)은 EXT_ASK_PER_REQUESTER_MAX 개까지예요. 최근 알림과 폰 푸시는 봇마다 10분에 한 번이고, 그사이 온 새 요청은 묶어서 알려요.
   */
  // sealed·id: 주인 Mac 이 이미 봉한 본문과 그때 쓴 요청 번호(Google, 서버는 평문을 보지 않음). 이때는 봉한 번호가 달라 합치지 않아요.
  function holdAsk(bot, { provider, reason, connection, triggerId, extUser, ref, askerId, depth, payload, sealed: given = '', id: givenId = '' }) {
    const t = clock();
    const owner = q.userById.get(bot.owner_id);
    const user = JSON.stringify(userOut(extUser));
    const where = JSON.stringify(refOut(ref, connection?.id));
    const same = given ? null : c$.sameAsk.get(bot.id, reason, clip(ref?.thread, 300), clip(extUser?.id, EXT_ID_MAX));
    if (same) {
      if (Number.isFinite(ref?.at) && ref.at < json(same.ext_ref, {})?.at) {
        c$.mergeAsk.run(same.ext_user, same.ext_ref, same.asker_id, Math.max(depth || 0, same.depth || 0), same.sealed_payload, same.trigger_id, same.expires_at, same.id);
        return { merged: true };
      }
      const sealed = sealInbox(payload ?? null, { userId: owner.id, publicKey: owner.public_key }, { botId: bot.id, inboxId: same.id, at: t });
      c$.mergeAsk.run(user, where, askerId, Math.max(depth || 0, same.depth || 0), sealed, triggerId, t + EXT_ASK_TTL_MS, same.id);
      sendTo(bot.owner_id, { type: 'svc.extAsk', botId: bot.id });
      return { id: same.id, sealed, merged: true };
    }
    if (c$.pendingAsksBy.get(bot.id, provider, clip(extUser?.id, EXT_ID_MAX)).n >= EXT_ASK_PER_REQUESTER_MAX) {
      svc.auditThrottled(bot, 'ext_ask', { source: provider, extId: clip(ref?.thread, 100), detail: `${reason}:requester_cap` }, `ext_ask_requester:${provider}:${clip(extUser?.id, EXT_ID_MAX)}`);
      return null;
    }
    if (c$.pendingAsks.get(bot.id).n >= EXT_ASK_PENDING_MAX) {
      svc.audit(bot, 'ext_ask', { source: provider, extId: clip(ref?.thread, 100), detail: `${reason}:cap` });
      return null;
    }
    const id = givenId || crypto.randomBytes(16).toString('base64url');
    const sealed = given || sealInbox(payload ?? null, { userId: owner.id, publicKey: owner.public_key }, { botId: bot.id, inboxId: id, at: t });
    c$.addAsk.run(id, bot.id, bot.owner_id, provider, reason, connection?.id ?? null, triggerId, user, where, askerId, depth, sealed, t, t + EXT_ASK_TTL_MS);
    sendTo(bot.owner_id, { type: 'svc.extAsk', botId: bot.id });
    const who = extUser?.login ? `@${clip(extUser.login, 60)}` : clip(extUser?.name || extUser?.id, 60);
    pushAsk(bot, { botId: bot.id, botName: bot.name, reason, who, where: clip(ref?.label, 100), ...(l10nOut(ref?.l10n) ? { whereL10n: l10nOut(ref.l10n) } : {}), provider: providers.get(provider)?.label || provider }, t);
    return { id, sealed, merged: false };
  }
  // 확인 필요 알림 묶기: 창이 끝나면 정리하거나 새 요청을 받을 때 그동안 온 요청을 한 번에 알려요.
  const pushGate = new Map(); // 봇 → { last, more, ownerId, botName }
  function pushAsk(bot, data, t) {
    const g = pushGate.get(bot.id);
    if (g && t - g.last < EXT_ASK_PUSH_GAP_MS) { g.more += 1; g.botName = bot.name; return; }
    pushGate.set(bot.id, { last: t, more: 0, ownerId: bot.owner_id, botName: bot.name });
    const notice = g?.more ? { botId: bot.id, botName: bot.name, reason: 'batch', count: g.more + 1 } : data;
    notifyUser(bot.owner_id, 'svc_ext_ask', notice);
  }
  function flushPushes(t) {
    for (const [botId, g] of pushGate) {
      if (t - g.last < EXT_ASK_PUSH_GAP_MS) continue;
      if (g.more > 0 && svc.s$.bot.get(botId)) {
        notifyUser(g.ownerId, 'svc_ext_ask', { botId, botName: g.botName, reason: 'batch', count: g.more });
        pushGate.set(botId, { ...g, last: t, more: 0 });
      } else pushGate.delete(botId);
    }
  }
  /** 공개 안내 답을 보낼 차례인지((봇, 스레드, 외부 사람)마다 24시간에 한 번). 보낼 차례면 지금 시각을 적어요. */
  function guideDue(bot, ref, extUser) {
    const thread = clip(ref?.thread || ref?.postId, 300);
    const who = clip(extUser?.id, EXT_ID_MAX);
    const t = clock();
    const last = c$.guided.get(bot.id, thread, who)?.at;
    if (last != null && t - last < EXT_GUIDE_GAP_MS) return false;
    c$.putGuided.run(bot.id, thread, who, t);
    return true;
  }

  /**
   * 외부 요청·이벤트 받기(4.4·6.2.1). 공급자 모듈이 서명·중복을 확인한 뒤 불러요. 평문 payload 는 여기서 봉하고 버려요.
   * @param {{ provider, connection, bot, triggerId?, kind: 'call'|'event', extUser, ref: { thread, label, url?, postId? }, depth?, payload, fromBot? }} a
   *   kind 'call': 직접 부르기(누가 부를 수 있나를 봄) · 'event': 이벤트 규칙(주인 권한, 목록과 별개)
   *   depth: 이 글을 쓴 것이 서비스 봇이면 그 실행의 깊이 + 1(사람 글은 0)
   *   sealed·inboxId: 주인 Mac 이 주인 공개 열쇠로 이미 봉한 본문과 그 요청 번호(Google: 메일·일정 내용은 잠긴 채로만 서버를 지나고 대기열에 남아요). 그때 payload 는 없어요.
   *   hidden: 부른 줄이 읽지 못하는 글 안에 있었어요(hookPresets callsIn). 실행하지 않고, 부를 수 있는 사람에게만 그렇다고 답해요.
   * → { result: 'queued'|'own'|'rate'|'depth'|'bot_event'|'paused'|'ignored'|'asked'|'loop', id?, runId?, guidance? }
   */
  function receive({ provider, connection = null, bot: given, triggerId = null, kind, extUser = {}, ref = {}, depth = 0, payload, fromBot = false, sealed = '', inboxId = '', hold = 0, hidden = false }) {
    providerOf(provider);
    const bot = svc.s$.bot.get(given?.id ?? given);
    const ev = (b, result, extra = '') => { if (b) svc.audit(b, 'ext_event', { source: provider, extId: clip(ref.postId || ref.thread, 100), detail: `${result}${extra ? `:${extra}` : ''}`.slice(0, 200) }); return result; };
    if (!bot) return { result: 'paused' };
    payload = forOwner(bot, payload);
    if (connection?.id) c$.connEvent.run(clock(), connection.id);
    c$.connectorEvent.run(clock(), bot.id, provider);
    // 고리 막기 2: 우리가 쓴 글의 이벤트(고침 포함)는 버려요
    if (ref.postId && isOwnPost(provider, ref.postId, connection?.id)) return { result: ev(bot, 'own') };
    if (connection?.id && !rateIn(connection.id)) return { result: ev(bot, 'rate') };
    // 고리 막기 5: 다른 봇의 글은 부르기일 때만, 봇→봇 사슬은 깊이 2까지
    if (fromBot && kind !== 'call') return { result: ev(bot, 'bot_event') };
    // 봇→봇 깊이(결정 29): 부른 글이 우리 서버가 다른 연결로 쓴 서비스 봇 글이면 그 실행의 깊이 + 1 을 이어받아요(보안 검토 10번).
    // 같은 연결의 우리 글은 위에서 own 으로 버려요. 다른 인스턴스의 같은 글 번호와 겹쳐도 깊이가 커질 뿐(더 일찍 끊김)이에요.
    let d0 = Number.isSafeInteger(depth) && depth > 0 ? depth : 0;
    if (ref.postId) for (const p of c$.postsAny.all(provider, clip(ref.postId, 200))) { const r = svc.s$.run.get(p.run_id); if (r) d0 = Math.max(d0, (r.depth || 0) + 1); }
    if (d0 > EXT_DEPTH_MAX) { svc.audit(bot, 'loop_stop', { source: provider, extId: clip(ref.thread, 100), detail: `depth:${d0}` }); return { result: ev(bot, 'depth') }; }
    const k = c$.connector.get(bot.id, provider);
    // 다른 연결로 바꿨거나 끊긴 연결로 온 것도 받지 않아요(공급자가 바깥에 물어보는 사이 바뀔 수 있어요)
    if (bot.state !== 'on' || !k || k.state !== 'on' || (connection?.id && (k.connection_id !== connection.id || !c$.conn.get(connection.id)))) return { result: ev(bot, 'paused') };
    let askerId = null;
    if (kind === 'call') {
      askerId = resolveIdentity(provider, extUser);
      const ok = askerId ? ohaboutAllowed(bot, askerId) : extAllowed(bot, provider, extUser);
      if (hidden) return { result: ev(bot, 'ignored', 'hidden'), ...(ok && guideDue(bot, ref, extUser) ? { guidance: i18nFor(ownerLang(bot.owner_id)).t('hooks.extGuide.hidden') } : {}) };
      if (!ok) {
        if (bot.ext_unknown === 'ignore') { svc.audit(bot, 'ext_ignore', { source: provider, extId: clip(ref.thread, 100), detail: 'quiet' }); return { result: ev(bot, 'ignored', 'unknown') }; }
        const held = holdAsk(bot, { provider, reason: 'unknown', connection, triggerId, extUser, ref, askerId, depth: d0, payload, sealed, id: inboxId });
        if (!held) return { result: ev(bot, 'asked', 'cap') };
        if (!held.merged) svc.audit(bot, 'ext_ask', { source: provider, extId: clip(ref.thread, 100), detail: 'unknown' });
        // 공개 안내 답은 (봇, 스레드, 외부 사람)마다 24시간에 한 번만(같은 사람이 되풀이해 불러도 앱 이름의 공개 댓글이 쌓이지 않게)
        const out = { result: ev(bot, 'asked', held.merged ? 'merged' : 'unknown'), ask: held };
        return guideDue(bot, ref, extUser) ? { ...out, guidance: guidanceText(bot.name, q.userById.get(bot.owner_id)?.name || '') } : out;
      }
    } else if (kind !== 'event') throw new Error('받는 종류가 맞지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    // 고리 막기 4: 같은 스레드에서 같은 봇 실행은 10분에 3번·하루 20번까지
    const thread = clip(ref.thread || ref.postId || '', 300);
    if (thread) {
      const t = clock();
      const inWindow = c$.hits.get(bot.id, thread, t - EXT_LOOP_WINDOW_MS).n;
      const inDay = c$.hits.get(bot.id, thread, t - 24 * 3600e3).n;
      if (inWindow >= EXT_LOOP_WINDOW_MAX || inDay >= EXT_LOOP_DAY_MAX) {
        // 한도를 넘은 뒤에도 같은 수 제한(합치기·봇마다 상한·알림 묶기)
        const held = holdAsk(bot, { provider, reason: 'loop', connection, triggerId, extUser, ref, askerId, depth: d0, payload, sealed, id: inboxId });
        if (held && !held.merged) svc.audit(bot, 'loop_stop', { source: provider, extId: thread.slice(0, 100), detail: inWindow >= EXT_LOOP_WINDOW_MAX ? 'thread_10m' : 'thread_day' });
        return { result: ev(bot, 'loop', held ? '' : 'cap'), ask: held };
      }
      c$.addHit.run(bot.id, thread, t);
    }
    const r = svc.enqueue(bot, {
      kind: 'ext', source: provider, triggerId, roomId: targetRoomOf(bot, triggerId), askerId, ...(sealed ? { sealed, id: inboxId } : { payload }),
      ext: { ref: refOut(ref, connection?.id), asker: userOut(extUser), cap: '', depth: d0 }, hold,
    });
    return { result: ev(bot, 'queued', kind), id: r.id, runId: r.runId };
  }
  /** 그대로 올리기 글(*EventText 의 rawText, 서버 언어 'ko')을 봇 주인 언어로 다시 그려요(재료 rawL10n 도 그 언어로) */
  function forOwner(bot, payload) {
    const rl = payload?.rawL10n;
    if (typeof payload?.rawText !== 'string' || typeof rl?.key !== 'string' || !rl.key.startsWith('hooks.')) return payload;
    const lang = ownerLang(bot.owner_id);
    if (lang === (rl.lang || 'ko')) return payload;
    const r = sharedTextIn(lang, rl.key, rl.params && typeof rl.params === 'object' ? rl.params : {});
    return { ...payload, rawText: r.text, rawL10n: r.l10n };
  }
  /**
   * 앞 글을 읽으며 기다려야 할 때: 앞 글 없이 receive({ hold }) 로 먼저 적어 두고(그사이 서버가 꺼져도 요청이 남아요), 다 읽으면 r(그 답)의 본문을 채워요.
   * 그사이 지워졌거나 답했거나 같은 사람의 새 부탁으로 바뀌었으면 그대로 둬요.
   */
  function fill(r, botId, payload) {
    const bot = svc.s$.bot.get(botId);
    if (!bot) return;
    payload = forOwner(bot, payload);
    if (r.id) svc.fill(bot, r.id, payload);
    if (!r.ask?.sealed) return;
    const owner = q.userById.get(bot.owner_id);
    const sealed = sealInbox(payload, { userId: owner.id, publicKey: owner.public_key }, { botId: bot.id, inboxId: r.ask.id, at: clock() });
    if (c$.fillAsk.run(sealed, r.ask.id, r.ask.sealed).changes) sendTo(bot.owner_id, { type: 'svc.extAsk', botId: bot.id });
  }
  function targetRoomOf(bot, triggerId) {
    if (!triggerId) return null;
    const t = db.prepare('SELECT target_room FROM svc_bot_triggers WHERE id = ? AND bot_id = ?').get(triggerId, bot.id);
    return svc.targetFor(bot, t?.target_room);
  }
  /** 공급자 이벤트에 맞는 켜진 트리거(그 연결을 쓰는, 켜진 봇·켜진 봇 연결) */
  const eventTriggers = (provider, connectionId) => c$.eventTriggers.all(provider, connectionId);
  /** 서버가 외부에 쓴 글 번호를 7일 기억(그 글의 이벤트는 트리거가 아님) */
  const postKey = (connectionId, postId) => `${Number(connectionId) || 0}:${clip(postId, 200)}`;
  const recordPost = (provider, postId, botId, runId = null, connectionId = null) => c$.addPost.run(provider, postKey(connectionId, postId), botId, runId, clock(), connectionId ?? null, clip(postId, 200));
  const isOwnPost = (provider, postId, connectionId = null) => !!c$.post.get(provider, postKey(connectionId, postId));

  // ---------- 원본에 답 쓰기(내보내기 줄)

  const lanes = new Map(); // 열쇠 → { chain, last }
  /** 공급자마다·열쇠마다 차례로, outGapMs 간격, 429·Retry-After 면 기다렸다 3번까지 */
  function sendOut(p, key, fn) {
    const k = `${p.id}|${key || ''}`;
    const lane = lanes.get(k) || { chain: Promise.resolve(), last: 0 };
    const job = lane.chain.then(async () => {
      for (let attempt = 1; ; attempt++) {
        const gap = (p.outGapMs || 0) - (clock() - lane.last);
        if (gap > 0) await sleep(gap);
        lane.last = clock();
        try {
          return { ok: true, value: await fn(), tries: attempt };
        } catch (e) {
          const wait = Number(e?.retryAfter);
          const again = (e?.status === 429 || Number.isFinite(wait)) && attempt < EXT_REPLY_TRIES;
          if (!again) return { ok: false, error: e, tries: attempt };
          await sleep(Math.min(Math.max(Number.isFinite(wait) ? wait * 1000 : 1000 * attempt, 0), 60e3));
        }
      }
    });
    lane.chain = job.then(() => {}, () => {});
    lanes.set(k, lane);
    job.finally(() => { if (lanes.get(k) === lane && lane.chain === job) lanes.delete(k); }).catch(() => {});
    return job;
  }
  function secretsOf(conn, botId, provider) {
    return { connection: conn ? openConnectionSecret(conn.id) : null, connector: botId ? openConnectorSecret(botId, provider) : null };
  }
  /**
   * 실행 결과를 원본에 답해요(실행 Mac 이 부름). 본문은 메모리에서만 다뤄요.
   * 자동 원본 답은 유효한 임대가 필요하고, 끝난 실행의 주인 재전송에는 토큰이 없어요. 보내는 중·보냄이면 409를 돌려줘요.
   */
  async function replyRun(user, runId, body, req, leaseToken) {
    const run = svc.s$.run.get(runId);
    if (!run || run.owner_id !== user.id) throw new HttpError(404, 'no_svc_run', 'errors.no_svc_run');
    svc.runLease(run, leaseToken, { allowCompleted: true });
    if (['sending', 'sent'].includes(run.ext_reply)) throw new HttpError(409, 'svc_reply_done', 'errors.svc_reply_done');
    const ref = json(run.ext_ref || '', null);
    if (!ref || !run.source) throw new HttpError(409, 'no_ext_source', 'errors.no_ext_source');
    const bot = svc.s$.bot.get(run.bot_id);
    if (!bot) throw new HttpError(404, 'no_svc_bot', 'errors.no_svc_bot');
    const p = providers.get(run.source);
    if (!p?.reply) throw new HttpError(409, 'no_ext_reply', 'errors.no_ext_reply');
    if (typeof body !== 'string' || !body.trim() || body.length > REPLY_MAX) throw new HttpError(400, 'bad_body', 'errors.bad_body');
    const conn = ref.connectionId ? c$.conn.get(ref.connectionId) : null;
    const connector = c$.connector.get(bot.id, run.source);
    const status = connStatus(conn, connector, clock());
    const fail = (code, detail) => {
      c$.runReply.run('failed', code, run.id);
      svc.audit(bot, 'ext_reply', { source: run.source, extId: clip(ref.thread, 100), detail: `failed:${detail}` });
      svc.runChanged(run);
      return { ok: false, error: code };
    };
    if (!conn || ['relogin', 'admin', 'off'].includes(status)) return fail('connection', status);
    const link = openLink(run.id, req);
    const text = replyBody(body, link);
    // 지난번에(같은 요청을 [다시 시도]한 앞 실행도) 답을 받지 못했으면(올라갔는지 모름) 새로 쓰기 전에 그 글이 있는지 찾아요. 어디까지나 새 글을 쓰는 길만: 있는 글을 고치는 것은 두 번 해도 같아요
    const before = c$.unsureRuns.all(run.id, run.inbox_id);
    const marks = before.map((r) => openLink(r.id, req));
    c$.runReply.run('sending', '', run.id);
    const out = await sendOut(p, p.outKey ? p.outKey(ref) : ref.thread, () => p.reply({ connection: connOut(conn, { withBots: false }), connector: connector ? { provider: connector.provider, extApp: connector.ext_app, scopes: json(connector.scopes, []) } : null, ref, body: text, marks, since: before[0]?.created_at, secrets: secretsOf(conn, bot.id, run.source), botName: bot.name, runId: run.id }));
    // 답을 쓰는 사이 봇이나 계정을 지웠으면 기록도 없어요: 다시 적지 않아요
    if (!svc.s$.run.get(run.id) || !svc.s$.bot.get(bot.id)) throw new HttpError(404, 'no_svc_run', 'errors.no_svc_run');
    if (!out.ok) return fail(marks.length || unanswered(out.error) ? 'unsure' : out.error.status === 429 ? 'rate' : 'send', `${out.error?.status || 'error'}:${out.tries}`);
    if (out.value?.postId) recordPost(run.source, out.value.postId, bot.id, run.id, conn.id);
    c$.runReply.run('sent', '', run.id);
    svc.audit(bot, 'ext_reply', { source: run.source, extId: clip(out.value?.postId || ref.thread, 100), detail: `sent:${out.tries}` });
    svc.runChanged(run);
    return { ok: true, postId: out.value?.postId || null, url: out.value?.url || null };
  }
  /** 목록 밖 사람에게 안내 답(공급자 guide). 받기 응답을 막지 않게 부른 쪽이 기다리지 않아도 돼요. */
  async function guide(provider, { connection, bot: given, ref, extUser, text }) {
    const p = providers.get(provider);
    const bot = svc.s$.bot.get(given?.id ?? given);
    if (!p?.guide || !bot) return null;
    const out = await sendOut(p, p.outKey ? p.outKey(ref) : ref?.thread, () => p.guide({ connection: connection ? connOut(connection, { withBots: false }) : null, connector: null, ref, text, extUser, secrets: secretsOf(connection, bot.id, provider) }));
    if (out.ok && out.value?.postId) recordPost(provider, out.value.postId, bot.id, null, connection?.id ?? null);
    svc.audit(bot, 'ext_reply', { source: provider, extId: clip(ref?.thread, 100), detail: out.ok ? 'guide' : `guide_failed:${out.error?.status || 'error'}` });
    return out.ok ? out.value : null;
  }

  // ---------- 끊기

  /** 그 봇이 그 서비스에서 받아 둔 것을 지워요. 실행·감사 기록(봇 화면의 기록)은 두고 외부 사람 번호만 비워요 */
  function forgetFrom(botId, provider) {
    svc.dropFrom(botId, provider);
    c$.dropRunUsers.run(botId, provider);
    c$.dropInboxUsers.run(botId, provider);
    // [늘 허용]한 그 서비스의 사람도: 다른 워크스페이스나 주소에 다시 연결하면 엉뚱한 사람이 허용된 채일 수 있어요. 이메일로 허용한 사람은 서비스와 상관없어 그대로예요
    const bot = svc.s$.bot.get(botId);
    const list = bot ? extListOf(bot) : null;
    if (Array.isArray(list) && list.some((e) => e?.provider === provider)) c$.setExtList.run(JSON.stringify(list.filter((e) => e?.provider !== provider)), clock(), botId);
    c$.dropAsksFrom.run(botId, provider);
    c$.dropPostsFrom.run(botId, provider);
    c$.dropHitsFrom.run(botId, provider);
    c$.dropGuidesFrom.run(botId, provider);
    providers.get(provider)?.forgetBot?.(botId);
  }
  /** 연결을 끊어요(한 트랜잭션) → 저장한 뒤에 부를 함수(그 서비스에 만들어 둔 것 지우기) */
  function disconnectConnection(c, actorId) {
    const p = providers.get(c.provider);
    const secrets = { connection: openConnectionSecret(c.id), connector: null };
    const t = clock();
    for (const k of c$.connectorsOfConn.all(c.id)) {
      c$.loseConnector.run(JSON.stringify({ base: c.base_url, account: c.ext_account, on: k.state === 'on' }), t, k.bot_id, k.provider);
      const bot = svc.s$.bot.get(k.bot_id);
      if (bot) svc.audit(bot, 'disconnect', { actor: actorId, source: c.provider, extId: c.id });
      forgetFrom(k.bot_id, k.provider);
      changed(k.bot_id, k.owner_id);
    }
    c$.pauseConnTriggers.run(t, c.id);
    c$.dropConn.run(c.id);
    connChanged(c.owner_id);
    const connection = connOut(c, { withBots: false });
    return async () => { try { return (await p?.onDisconnect?.({ connection, secrets })) ?? null; } catch { return null; } };
  }
  // ---------- 다시 연결(MA6b-05)

  /** 이 사람이 그 서비스에 쓸 수 있는 연결들(서버 연결 포함) */
  const usableConns = (p, userId) => {
    const kind = p.connectionProvider || p.id;
    return [...c$.connsOf.all(userId), ...c$.serverConns.all()].filter((c) => c.provider === kind);
  };
  /** 봇 연결이 가리키는 연결. 끊긴 채라면 그 사람의 그 서비스 연결이 하나일 때 그것(여럿이면 사람이 골라요) */
  function connFor(p, user, given, cur) {
    const conn = Number.isSafeInteger(given) ? c$.conn.get(given) : cur?.connection_id ? c$.conn.get(cur.connection_id) : null;
    if (conn || given != null || !cur) return conn || null;
    const mine = usableConns(p, user.id);
    return mine.length === 1 ? mine[0] : null;
  }
  /** 그 봇·그 서비스의 자동 실행을 지금 연결로 옮기고(번호가 옛것이면 소식이 와도 안 깨어나요), 켜졌으면 연결 때문에 멈춘 것만 다시 켜요 */
  function followConn(botId, provider, connId, on, t) {
    c$.moveTriggers.run(connId, botId, provider, connId);
    if (on) c$.resumeTriggers.run(t, botId, provider);
  }
  /**
   * 새로 연결했을 때 같은 곳(주소·사이트·Mac)에 이어져 있다 끊긴 그 사람의 봇 연결을 이어 붙여요. 고른 곳에 새 연결로도 닿을 때만요.
   * 닿지 않는 곳이 있거나 쓰는 앱을 다시 만들어야 하면(readopt false, Slack) 그대로 두고 화면의 [다시 연결]에 맡겨요. → 이어 붙인 봇 이름
   */
  async function readopt(connId, { ownerId, locale } = {}) {
    const c = c$.conn.get(connId);
    const user = c ? q.userById.get(ownerId ?? c.owner_id) : null;
    const names = new Set();
    if (!c || !user) return [];
    for (const k of c$.orphans.all(user.id)) {
      const p = providers.get(k.provider);
      const was = json(k.lost, null);
      const bot = svc.s$.bot.get(k.bot_id);
      if (!p || p.readopt === false || !bot || (p.connectionProvider || p.id) !== c.provider || !was || was.base !== c.base_url) continue;
      const scopes = json(k.scopes, []);
      let pre = null;
      try {
        if (p.checkScopes && scopes.length) p.checkScopes({ user, bot, scopes, connection: c });
        if (p.checkConnect) p.checkConnect({ user, bot, scopes, connection: c, was });
        if (p.verifyScopes && scopes.length) pre = await p.verifyScopes({ user, bot, scopes, connection: c, secret: openConnectionSecret(c.id) });
      } catch { continue; }
      // 확인하는 사이 사람이 바꿨거나 연결이 또 끊겼으면 건드리지 않아요
      const now = c$.connector.get(k.bot_id, k.provider);
      if (!c$.conn.get(c.id) || !now || now.lost !== k.lost || now.connection_id !== k.connection_id) continue;
      const t = clock();
      c$.putConnector.run(bot.id, k.provider, c.id, bot.owner_id, was.on ? 'on' : 'off', k.ext_app, k.scopes, t, t);
      followConn(bot.id, k.provider, c.id, !!was.on, t);
      svc.audit(bot, 'connect', { actor: user.id, source: k.provider, extId: c.id, detail: 'again' });
      if (p.afterScopes) await Promise.resolve(p.afterScopes({ bot, connector: c$.connector.get(bot.id, k.provider), connection: c, scopes, prevScopes: [], prevConnectionId: null, pre, locale })).catch(() => {}); // 웹훅을 못 만들면 그 까닭은 연결 줄에 남아요
      if (!svc.s$.bot.get(bot.id) || c$.connector.get(bot.id, k.provider)?.connection_id !== c.id || !c$.conn.get(c.id)) continue; // 만드는 사이 봇을 지우거나 또 끊었어요
      p.picked?.({ bot, connection: c, scopes });
      changed(bot.id, bot.owner_id);
      names.add(bot.name);
    }
    return [...names];
  }
  /** 그 봇의 연결로 공급자 쪽에 만든 것(Slack 앱·웹훅)을 저장이 끝난 뒤에 지우게 해요(봇 삭제나 빼기가 되돌아가면 바깥도 그대로) */
  function clearOutside(k) {
    const p = providers.get(k.provider);
    if (!p?.onBotDeleted) return;
    const connector = { provider: k.provider, extApp: k.ext_app, connectionId: k.connection_id, scopes: json(k.scopes, []) };
    const secrets = { connection: null, connector: openConnectorSecret(k.bot_id, k.provider) };
    afterCommit(() => { Promise.resolve().then(() => p.onBotDeleted({ botId: k.bot_id, connector, secrets })).catch(() => {}); });
  }
  /** 봇을 지울 때(같은 트랜잭션). 우리 쪽 줄은 svcBots.js 가 한꺼번에 지워요(db.js eraseSvcBotRows) */
  function onBotDeleted(botId) {
    for (const k of c$.connectorsOf.all(botId)) clearOutside(k);
    pushGate.delete(botId);
  }
  /**
   * 계정을 지우기 바로 전에 불러요: 그 사람의 연결로 서비스 쪽에 만들어 둔 것(GitLab·Jira 웹훅, Slack 봇 앱)을 지울 일을 챙겨 둬요(지운 뒤에는 토큰도 번호도 없어요).
   * 돌려준 함수는 지운 뒤에 불러요. 그대로 두면 지운 사람의 저장소 소식이 계속 이 서버로 와요. 서비스가 받지 않아도 계정 삭제는 끝난 일이에요
   */
  function leaveOwner(userId) {
    if (!enabled) return () => {};
    const jobs = c$.connsOf.all(userId).map((c) => providers.get(c.provider)?.leave?.({ connection: connOut(c, { withBots: false }), secrets: { connection: openConnectionSecret(c.id), connector: null } })).filter(Boolean);
    return () => { for (const job of jobs) Promise.resolve().then(job).catch(() => {}); };
  }

  // ---------- 정리(svcTick)

  function sweep(t = clock()) {
    const late = new Map();
    for (const a of c$.expiredAsks.all(t)) {
      const bot = svc.s$.bot.get(a.bot_id);
      if (!bot) continue;
      svc.audit(bot, 'ext_ignore', { source: a.provider, extId: a.id, detail: 'expired' });
      late.set(bot.id, bot.owner_id);
    }
    c$.expireAsks.run(t, t);
    for (const [botId, owner] of late) sendTo(owner, { type: 'svc.extAsk', botId }); // 열려 있는 화면의 [한 번 승인]이 [다시 보내기]로 바뀌게
    c$.purgeAsks.run(t - EXT_ASK_KEEP_MS);
    c$.purgePosts.run(t - EXT_POSTS_KEEP_MS);
    c$.purgeHits.run(t - 24 * 3600e3);
    c$.purgeGuided.run(t - EXT_GUIDE_GAP_MS);
    flushPushes(t);
    // 볼 봇이 없어진 PR·MR 줄과 연결 없이 남은 웹훅·설치 줄. 지울 때마다 치우지만, 바깥을 기다리다 늦게 적힌 것까지 거둬요
    c$.dropUnseenPrs.run();
    c$.dropLostHooks.run();
    c$.dropLostInstalls.run();
    for (const p of providers.values()) if (p.sweep) { try { p.sweep(t); } catch {} }
  }

  /** 봇에서 연결 켜기·끄기·범위 바꾸기(PUT /api/svc-bots/:id/connectors/:provider 의 본체, 한 트랜잭션) */
  let putConnector = null; // routes(R, T) 가 T(putConnectorBody) 로 채움
  function putConnectorBody(req, b, [id, provider]) {
    const user = writer(req);
    const bot = svc.ownBot(user, id);
    const p = providerOf(provider);
    const state = b.state ?? 'on';
    if (!['on', 'off'].includes(state)) throw new HttpError(400, 'bad_state', 'errors.bad_state_2');
    const cur = c$.connector.get(bot.id, provider);
    const conn = connFor(p, user, b.connectionId, cur);
    const usable = conn && conn.provider === (p.connectionProvider || p.id) && (conn.scope === 'server' || conn.owner_id === user.id);
    if (!usable) throw new HttpError(400, 'no_connection', 'errors.no_connection');
    if (state === 'on' && ['relogin', 'admin'].includes(connStatus(conn, null, clock()))) throw new HttpError(409, 'connection_not_ready', 'errors.connection_not_ready');
    let scopes = cur ? json(cur.scopes, []) : [];
    if (b.scopes !== undefined) {
      if (!Array.isArray(b.scopes) || b.scopes.length > 100 || b.scopes.some((x) => typeof x !== 'string' || !x || x.length > 200)) throw new HttpError(400, 'bad_scopes', 'errors.bad_scopes');
      scopes = [...new Set(b.scopes)];
      if (p.checkScopes && scopes.length) p.checkScopes({ user, bot, scopes, connection: conn });
    }
    // 켤 때마다 공급자가 더 볼 것(Google: 이 봇의 실행 Mac 에서 이은 연결인지·보내기 동의를 받았는지)
    if (p.checkConnect && state === 'on') p.checkConnect({ user, bot, scopes, connection: conn });
    const t = clock();
    c$.putConnector.run(bot.id, provider, conn.id, bot.owner_id, state, cur?.ext_app || '', JSON.stringify(scopes), t, t);
    if (state === 'off') c$.pauseBotProviderTriggers.run('conn', t, bot.id, provider);
    if (state === 'on') adoptHooks(bot, provider, conn.id, t, user.id);
    followConn(bot.id, provider, conn.id, state === 'on', t);
    svc.audit(bot, state === 'on' ? 'connect' : 'disconnect', { actor: user.id, source: provider, extId: conn.id, detail: cur ? 'edit' : 'new' });
    changed(bot.id, bot.owner_id);
    return { connector: connectorOut(bot, c$.connector.get(bot.id, provider), req.locale) };
  }
  /** 공급자의 비동기 범위 확인(verifyScopes): 저장 전에 공급자 API 로 프로젝트 접근 등을 봐요(던지면 그 오류) */
  async function verifyFirst(req, b, [id, provider], p) {
    const user = writer(req);
    const bot = svc.ownBot(user, id);
    const cur = c$.connector.get(bot.id, provider);
    const conn = connFor(p, user, b.connectionId, cur);
    if (!conn || conn.provider !== (p.connectionProvider || p.id) || !(conn.scope === 'server' || conn.owner_id === user.id)) return null; // 본체가 400 으로 알려요
    if (!Array.isArray(b.scopes) || !b.scopes.length || b.scopes.length > 100 || b.scopes.some((x) => typeof x !== 'string' || !x || x.length > 200)) return null;
    return p.verifyScopes({ user, bot, scopes: [...new Set(b.scopes)], connection: conn, secret: openConnectionSecret(conn.id) });
  }

  // ---------- 경로

  function routes(R, T) {
    const own = (req, id) => svc.ownBot(person(req), id);
    putConnector = T(putConnectorBody);
    return [
      R('GET', '/api/svc-connect', (req) => {
        const user = person(req);
        const admin = !!adminOf(user);
        return {
          server: serverInfo(req.locale),
          admin,
          serverConnections: admin ? c$.serverConns.all().map((c) => connOut(c, { locale: req.locale })) : [],
          mine: c$.connsOf.all(user.id).map((c) => connOut(c, { names: true, locale: req.locale })),
          identities: c$.identsOf.all(user.id).map(identOut),
          providers: [...providers.values()].map((p) => ({ id: p.id, label: p.label || p.id, scope: p.scope, identity: p.identity || 'none' })),
          ...Object.assign({}, ...[...providers.values()].map((p) => p.overview?.(user))),
        };
      }),
      R('POST', '/api/svc-connect/server/check', T(async (req) => {
        const user = writer(req);
        if (!adminOf(user)) throw new HttpError(403, 'admin_only', 'errors.admin_only');
        await checkPublicUrl();
        return { server: serverInfo(req.locale) };
      })),
      R('DELETE', '/api/svc-connect/connections/(\\d+)', async (req, b, [id]) => {
        const user = writer(req);
        const c = c$.conn.get(Number(id));
        const mine = c && (c.scope === 'user' ? c.owner_id === user.id : !!adminOf(user));
        if (!mine) throw new HttpError(404, 'no_connection', 'errors.no_connection_2');
        const done = T(() => disconnectConnection(c, user.id))()();
        // 그 서비스에 남은 것(Slack 봇 앱)을 알려 줘요. 오래 걸리면 기다리지 않아요(끊기는 이미 끝났어요)
        let timer;
        const apps = await Promise.race([done, new Promise((ok) => { timer = setTimeout(() => ok(null), 12e3); timer.unref?.(); })]);
        clearTimeout(timer);
        return { deleted: true, ...(apps?.deleted || apps?.left?.length ? { apps } : {}) };
      }),
      R('POST', '/api/svc-connect/identities', T((req, b) => {
        const user = writer(req);
        const p = providerOf(b.provider);
        if (p.identity !== 'manual') throw new HttpError(400, 'manual_not_allowed', 'errors.manual_not_allowed');
        return { identity: linkIdentity({ provider: p.id, extId: b.extId, userId: user.id, how: 'manual', label: b.label || '' }) };
      })),
      // 번호에 / 나 % 가 들어가는 서비스(GitLab `호스트/번호`)가 있어 본문으로 받아요. 아래 주소는 옛 앱이 써요
      R('POST', '/api/svc-connect/identities/unlink', T((req, b) => {
        const user = writer(req);
        const r = c$.dropIdent.run(String(b.provider ?? ''), String(b.extId ?? ''), user.id);
        if (!r.changes) throw new HttpError(404, 'no_identity', 'errors.no_identity');
        connChanged(user.id);
        return { deleted: true };
      })),
      R('DELETE', '/api/svc-connect/identities/([a-z][a-z0-9-]{1,20})/([^/]{1,600})', T((req, b, [provider, extId]) => {
        const user = writer(req);
        const r = c$.dropIdent.run(provider, decodeURIComponent(extId), user.id);
        if (!r.changes) throw new HttpError(404, 'no_identity', 'errors.no_identity');
        connChanged(user.id);
        return { deleted: true };
      })),
      R('GET', '/api/svc-bots/(\\d+)/connectors', (req, b, [id]) => {
        const bot = own(req, id);
        return { connectors: c$.connectorsOf.all(bot.id).map((k) => connectorOut(bot, k, req.locale)) };
      }),
      // 공급자가 범위(프로젝트 등)를 공급자 API 로 확인해야 하면(verifyScopes, 비동기) 먼저 확인하고, 저장한 뒤 afterScopes(웹훅 만들기 등)를 불러요.
      R('PUT', '/api/svc-bots/(\\d+)/connectors/([a-z][a-z0-9-]{1,20})', async (req, b, params) => {
        const p0 = providers.get(params[1]);
        const pre = p0?.verifyScopes ? await verifyFirst(req, b, params, p0) : null;
        const prev = c$.connector.get(Number(params[0]), params[1]);
        const out = putConnector(req, b, params);
        const bot = svc.s$.bot.get(Number(params[0]));
        const k = c$.connector.get(bot.id, params[1]);
        if (p0?.afterScopes) {
          out.setup = await p0.afterScopes({ bot, connector: k, connection: c$.conn.get(k.connection_id), scopes: json(k.scopes, []), prevScopes: prev ? json(prev.scopes, []) : [], prevConnectionId: prev?.connection_id ?? null, pre, locale: req.locale });
          // 그 서비스에 웹훅이나 앱을 만드는 사이 봇을 지우거나 연결을 끊었으면(만든 것은 공급자가 치워요) 저장했다고 답하지 않아요
          if (!svc.s$.bot.get(bot.id)) throw new HttpError(404, 'no_svc_bot', 'errors.no_svc_bot');
          const now = c$.connector.get(bot.id, p0.id);
          if (!now || now.connection_id !== k.connection_id || !c$.conn.get(k.connection_id)) throw connGone();
          out.connector = connectorOut(bot, now, req.locale);
        }
        // 새로 고른 곳에 이미 있던 것을 뒤에서 읽어 두고(기다리는 PR), 뺀 곳의 것은 지워요. 답은 기다리지 않아요
        const had = prev?.connection_id === k.connection_id ? json(prev.scopes, []) : [];
        p0?.picked?.({ bot, connection: c$.conn.get(k.connection_id), scopes: json(k.scopes, []).filter((s) => !had.includes(s)) });
        return out;
      }),
      R('DELETE', '/api/svc-bots/(\\d+)/connectors/([a-z][a-z0-9-]{1,20})', T((req, b, [id, provider]) => {
        const user = writer(req);
        const bot = svc.ownBot(user, id);
        const k = c$.connector.get(bot.id, provider);
        if (!k) throw new HttpError(404, 'no_connector', 'errors.no_connector');
        clearOutside(k);
        c$.dropConnector.run(bot.id, provider);
        // 봇에서 뺀 것은 사람이 그만둔 것이라, 나중에 다시 연결해도 자동 실행을 저절로 켜지 않아요
        c$.pauseBotProviderTriggers.run('', clock(), bot.id, provider);
        c$.forgetPause.run(bot.id, provider);
        svc.audit(bot, 'disconnect', { actor: user.id, source: provider, extId: k.connection_id ?? '' });
        forgetFrom(bot.id, provider);
        changed(bot.id, bot.owner_id);
        return { deleted: true };
      })),
      R('GET', '/api/svc-bots/ext-asks', (req) => {
        const user = person(req);
        return { asks: c$.asksOf.all(user.id).filter((a) => svc.s$.bot.get(a.bot_id)).map(askOut) };
      }),
      R('POST', `/api/svc-bots/ext-asks/([A-Za-z0-9_-]{22})`, T((req, b, [id]) => {
        const user = writer(req);
        const a = ASK_ID_RE.test(id) ? c$.ask.get(id) : null;
        const bot = a && a.owner_id === user.id ? svc.s$.bot.get(a.bot_id) : null;
        if (!bot) throw new HttpError(404, 'no_ext_ask', 'errors.no_ext_ask');
        if (!['once', 'always', 'ignore'].includes(b.action)) throw new HttpError(400, 'bad_action', 'errors.bad_action');
        // seen: 앱이 풀어 보여 준 봉한 본문의 해시. 같은 스레드에서 또 부르면 같은 번호의 글이 바뀌므로(holdAsk), 본 글이 아니면 승인하지 않아요. 보내지 않는 옛 앱(1.0.97)은 전처럼 받아요
        if (b.action !== 'ignore' && b.seen !== undefined && b.seen !== crypto.createHash('sha256').update(a.sealed_payload).digest('hex')) throw new HttpError(409, 'ext_ask_changed', 'errors.ext_ask_changed');
        const extUser = json(a.ext_user, {});
        if (b.action === 'ignore') {
          c$.dropAsk.run(a.id);
          svc.audit(bot, 'ext_ignore', { actor: user.id, source: a.provider, extId: a.id, detail: a.reason });
          sendTo(user.id, { type: 'svc.extAsk', botId: bot.id });
          return { ignored: true };
        }
        let allowed = null;
        if (b.action === 'always') {
          if (a.reason !== 'unknown') throw new HttpError(400, 'bad_action', 'errors.bad_action_2');
          const entry = a.provider === 'email' ? { provider: 'email', email: String(extUser.id || '').toLowerCase() } : { provider: a.provider, id: extUser.id, ...(extUser.login ? { login: extUser.login } : {}) };
          const next = cleanExtList([...extListOf(bot), entry]);
          c$.setExtList.run(JSON.stringify(next), clock(), bot.id);
          allowed = a.provider === 'email' ? { provider: 'email', email: entry.email } : { provider: a.provider, id: entry.id };
          svc.audit(bot, 'ext_allow', { actor: user.id, source: a.provider, extId: clip(extUser.login || extUser.id, 100) });
        }
        // [이번만 실행]은 안전 모드(읽기 전용)에서 시작해요(6.1). 고리 한도에서 멈춘 것을 이어 가는 것은 원래 상한 그대로.
        const cap = a.reason === 'unknown' && b.action === 'once' ? 'safe' : '';
        const ref = json(a.ext_ref, {});
        c$.dropAsk.run(a.id);
        const r = svc.enqueue(bot, {
          kind: 'ext', source: a.provider, triggerId: a.trigger_id, roomId: targetRoomOf(bot, a.trigger_id), askerId: a.asker_id, sealed: a.sealed_payload, id: a.id,
          ext: { ref, asker: extUser, cap, depth: a.depth },
        });
        svc.audit(bot, 'ext_allow', { actor: user.id, source: a.provider, extId: a.id, detail: `${b.action}:${a.reason}` });
        sendTo(user.id, { type: 'svc.extAsk', botId: bot.id });
        changed(bot.id, bot.owner_id);
        return { queued: true, request: r.id, runId: r.runId, ...(allowed ? { allowed } : {}) };
      })),
      // [늘 허용]을 되돌림: 허용 목록에서 그 항목(공급자 + 번호·메일)만 빼요. 이미 없으면 그대로 성공.
      R('POST', '/api/svc-bots/(\\d+)/ext-allow/remove', T((req, b, [id]) => {
        const user = writer(req);
        const bot = svc.ownBot(user, id);
        const provider = typeof b?.provider === 'string' ? b.provider : '';
        const key = provider === 'email' ? String(b?.email || '').toLowerCase() : String(b?.id ?? '');
        if (!provider || !key) throw new HttpError(400, 'bad_entry', 'errors.bad_entry');
        const list = extListOf(bot);
        const next = list.filter((e) => !(e.provider === provider && (provider === 'email' ? String(e.email || '').toLowerCase() === key : String(e.id ?? '') === key)));
        if (next.length !== list.length) {
          c$.setExtList.run(JSON.stringify(next), clock(), bot.id);
          svc.audit(bot, 'ext_allow', { actor: user.id, source: provider, extId: clip(key, 100), detail: 'removed' });
          changed(bot.id, bot.owner_id);
        }
        return { removed: next.length !== list.length };
      })),
      R('POST', '/api/svc-bots/runs/(\\d+)/reply', T(async (req, b, [id]) => {
        const user = writer(req);
        const out = await replyRun(user, Number(id), b.body, req, b.leaseToken);
        if (!out.ok) throw new HttpError(502, 'ext_reply_failed', 'errors.ext_reply_failed', { reason: out.error });
        return out;
      })),
      ...[...providers.values()].flatMap((p) => (p.routes ? p.routes(R, T) : [])),
      R('GET', '/api/svc-runs/(\\d+)/where', (req, b, [id]) => {
        const user = svc.person(req);
        const run = svc.s$.run.get(Number(id));
        if (!run) throw new HttpError(404, 'no_svc_run', 'errors.no_svc_run');
        if (run.owner_id === user.id && svc.s$.bot.get(run.bot_id)) return { runId: run.id, botId: run.bot_id, owner: true, roomId: run.room_id, messageId: run.card_message_id };
        if (run.room_id && canSeeRoom(run.room_id, user.id)) return { runId: run.id, owner: false, roomId: run.room_id, messageId: run.card_message_id };
        throw new HttpError(404, 'no_svc_run', 'errors.no_svc_run');
      }),
    ];
  }

  /** 로그인 없는 공급자 주소(웹훅 받기·브라우저 왕복)를 찾아요. 없거나 꺼져 있으면 null. → (req, res) => Promise */
  function pathHandler(method, path) {
    if (!enabled) return null;
    const hit = pathList.find((x) => x.method === method && x.re.test(path));
    if (!hit) return null;
    const m = hit.re.exec(path);
    return (req, res) => hit.fn(req, res, m.slice(1));
  }
  const api = {
    readopt, disconnectConnection, botsOfConn, routes, sweep, receive, fill, pathHandler, canAsk, eventTriggers, recordPost, isOwnPost, guide, replyRun, openLink, checkPublicUrl, serverInfo,
    saveConnection, setConnectionState, openConnectionSecret, saveConnectorSecret, openConnectorSecret,
    linkIdentity, linkByEmail, resolveIdentity, cleanExtList, identityOf: (provider, extId) => c$.ident.get(provider, clip(extId, EXT_ID_MAX)) || null, onBotDeleted, leaveOwner, providers, connStatus,
    /** 연결로 온 요청(svc_bot_inbox 한 줄)이 온 그 연결이 아직 이 봇에 이어져 있는지 */
    linked: (i) => { const k = c$.connector.get(i.bot_id, i.source); const from = json(i.ext_ref, null)?.connectionId; return !!k && (from == null || from === k.connection_id) && !!c$.conn.get(k.connection_id); },
    alive, needConn, left,
    connectorOf: (botId, provider) => c$.connector.get(botId, provider), connection: (id) => c$.conn.get(id),
  };
  for (const p of providers.values()) {
    p.attach?.({ db, clock, HttpError, svc, connect: api, publicUrl, adminOf, orgOf, orgMemberIds, lock, open, person, writer, sendTo, audit, fetchImpl, langOf });
    for (const [key, fn] of Object.entries(p.paths || {})) {
      const [method, pattern] = key.split(' ');
      pathList.push({ method, re: new RegExp(`^${pattern}$`), fn });
    }
  }
  return api;
}
