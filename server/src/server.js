// ohabout 방 서버: 계정, 방, 메시지, 결정을 보관하고 WebSocket 으로 실시간 중계합니다.
// 어떤 AI 자격 증명도 받지 않고, AI 와 나눈 대화 전문도 받지 않습니다.
// 방에는 사람이 올린 글과, 각자의 AI가 올린 협업용 요약(답변 초안·의견)만 남습니다.
import http from 'node:http';
import https from 'node:https';
import { createSecureContext } from 'node:tls';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chmodSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { WebSocketServer } from 'ws';
import { DatabaseSync } from 'node:sqlite';
import { signupProofKey, signupProof, matchesSignupProof } from './signupProof.js';
import { HOURS_DEFAULT, hoursFromQuiet, hoursOf, inHours, isDndQuiet, quietOf, validHours } from './pushHours.mjs';
import { authorDeletionLookup, authorDeletionText, deletionIdentity, deletionJournalPath, deletionReceipt, feedbackExportProof, openAccountDeletionJournal, recoverAccountDeletions } from './accountDeletion.js';
import { isDeepStrictEqual } from 'node:util';
import { sweepAccountLeftovers } from './accountLeftovers.js';
import { aliasTaken, DEFAULT_SPACE_NAME, drainAccountDeletionFiles, eraseAccountData, historicalGrantProof, openDb, privateProfilesByDefault, settleProfiles, now, resetServerId, sessionKey, trimWal, QUESTION_LINK_SQL } from './db.js';
import { createGitlab, gitlabConfig, issueDescription, issueLabels, issueReference, issueTitle, legacyIssueOrigin } from './gitlab.js';
import { createGithub, githubConfig } from './github.js';
import { backupDateMs } from './backupRetention.js';
import { createPasswordRecovery, RECOVERY_SECONDS } from './passwordRecovery.js';
import { createKeyCarry } from './keyCarry.js';
import { createKeyRestore } from './keyRestore.js';
import { createAiConsent } from './aiConsent.mjs';
import { createBookmarks, validBookmarks } from './bookmarks.js';
import { SETTING_KEYS, STATUS_KEYS, BOT_OTHERS, LIST_KEYS, cleanSetting, mergeLists, isAhead, pickedLater, readPick, cleanBot, refereeFromBot, botFromReferee, botPlatformOk } from './userSettings.mjs';
import { PUSH_TOKEN_RE, createPushSenders, pushConfigFromEnv } from './push.js';
import { pollDeadline, pollIsClosed } from './poll.mjs';
import { createGames } from './games.js';
import { createI18n } from './i18n/index.mjs';
import { requestLocale } from './requestLocale.mjs';
import { LOCALES } from './i18n/packs.mjs';
import { matchLocale } from './i18n/locale.mjs';
import { keyedError } from './keyedError.mjs';
import { decodeCursor, encodeCursor, readLimit, seekSorted, seekSql } from './paging.mjs';
import koPush from './i18n/ko/push.mjs';
import { gameName } from './games/index.mjs';
import { editWindowOpen } from './editRule.mjs';
import { seenName } from './nameRule.mjs';
import { nameKey, newAlias } from './aliasNames.mjs';
import { serviceBotNote } from './roomTerms.mjs';
import { invitePageFor, invitePageHeaders } from './invitePage.mjs';
import { publicInfoHeaders, publicInfoPage, readSupportEmail } from './publicInfo.mjs';
import { ohaboutPageHeaders, serveOhaboutAsset } from './ohaboutAssets.mjs';
import { ohaboutRoute, legacyOhaboutPath, legacyDefaultLangPath, sitePageRoute, DEFAULT_SITE_LANG } from './ohabout-site/routes.mjs';
import { visitorLang, languageSwitch, langCookie, VARY_LANG } from './ohabout-site/visitorLang.mjs';
import { renderOhaboutPage } from './ohabout-site/page.mjs';
import { countBadge, countBadgeHeaders } from './ohabout-site/counts.mjs';
import { createSiteCounts } from './siteCounts.js';
import { OHABOUT_SITE_ORIGIN } from './ohabout-site/site-origin.mjs';
import { mailWhen, renderMailHtml } from './mailTemplates.mjs';
import { toolMarketUrl } from './toolMarket.mjs';
import { trimSlash } from './trimSlash.mjs';
import { installPage, installPageHeaders } from './installPage.mjs';
import { notFoundPage, notFoundPageHeaders, wantsHtml } from './notFoundPage.mjs';
import { LEGACY_STAGES, StagesError, defaultStages, advanceState, canActOnStage, claimOf, agentOn, flowAble, stageCovered, normalizeStages, parseStages, removedStageTargets, stagesStale, stageMode, stageMovedText, stageResponded, stageResponders, storedRole, withStageRoles } from './stages.js';
import { stageAcceptedText, stageDeclinedText, stageLabel } from './stageRoles.mjs';
import { isEmoji } from './reactionEmoji.mjs';
import { inRoomSpace, seesRoom } from './roomSight.mjs';
import { createSvcBots } from './svcBots.js';
import { createSvcTriggers } from './svcTriggers.js';
import { createRoomBot } from './roomBot.js';
import { lockSvcSecretKey, openSvcSecretKey, rotateSvcSecretKey } from './svcSeal.js';
import { createGithubProvider } from './connectors/github.js';
import { createGitlabProvider } from './connectors/gitlab.js';
import { createJiraProvider } from './connectors/jira.js';
import { createSlackProvider } from './connectors/slack.js';
import { createGoogleProviders } from './connectors/google.js';
import { installLang, installScript } from './installScript.mjs';
import { createSvcConnect, openPageFor as svcOpenPageFor, openPageHeaders as svcOpenPageHeaders } from './svcConnect.js';

// 채널의 내 AI: 대화로 쓰는 모든 플랫폼(Claude·Codex·Kiro·Gemini 등, 앱의 app/electron/agentPlatforms.mjs)을 같은 규칙으로 받아요.
// 서버는 플랫폼 목록을 따로 두지 않고 id 형식만 봐요(영문 소문자로 시작, 소문자·숫자·하이픈, 40자까지). 그래서 앱에 플랫폼이 늘어도 서버를 고치지 않아요.
// 'none' 은 "AI 안 씀"이에요. 실행은 각 사용자의 Mac 이 하고, 서버는 이름만 받습니다. 앱 시험(app/test/parityPlatforms.test.mjs)이 앱의 플랫폼 id 가 모두 맞는지 봐요.
export const AI_ID = /^[a-z][a-z0-9-]{0,39}$/;
// 자바스크립트 객체가 원래 가진 이름(constructor·prototype 등)은 받지 않아요: 앱이 이름표 표에서 찾을 때 함수 글이 나오지 않게.
const AI_RESERVED = new Set(['constructor', 'prototype', ...Object.getOwnPropertyNames(Object.prototype).map((k) => k.toLowerCase())]);
export const aiOk = (ai) => typeof ai === 'string' && AI_ID.test(ai) && !AI_RESERVED.has(ai);
// 없앤 기능(API 키로 연결한 LLM)의 값: 옛 앱이 'llm'(더 예전에는 'internal')을 보내도 거절하지 않고 "안 씀"으로 받습니다.
export const aiValue = (ai) => (ai === 'llm' || ai === 'internal' ? 'none' : ai);
export const OUTCOMES = ['approve', 'conditional', 'reject', 'chosen'];
const MAX_AI_HOPS = 3;
const SESSION_DAYS = 30;
// 폰 세션(docs/mobile-design.md 3.4): 쓸 때마다 14일씩 늘고, 늘어도 로그인한 때부터 30일이 지나면 끝납니다(그 뒤 비밀번호로 다시 로그인).
// 훔친 토큰을 계속 쓰는 동안 끝나지 않는 일을 막습니다. Mac 세션은 로그인부터 30일 고정(SESSION_DAYS) 그대로입니다.
const MOBILE_IDLE_DAYS = 14;
const MOBILE_MAX_DAYS = 30;
const TOUCH_MS = 60e3; // 세션의 마지막으로 쓴 때(last_seen)·연장은 이 간격으로만 고칩니다(요청마다 DB 에 쓰지 않게).
const CLIENTS = ['mac', 'mobile']; // 로그인·소켓 인증의 client
const INSTALL_RE = /^[A-Za-z0-9_-]{22,128}$/; // 로그인의 install(앱 설치마다의 무작위 번호, base64url)
const SOCKET_MSG_MAX = 64 * 1024; // 원격 내 AI 메시지가 아닌 소켓 메시지 하나의 상한
// 폰 앱(Capacitor)의 웹 화면 출처: iOS 는 capacitor://localhost, Android 는 https://localhost. 이 출처만 받고 CORS 머리를 줍니다(APP_ORIGINS).
export const DEFAULT_APP_ORIGINS = ['capacitor://localhost', 'https://localhost'];
const CORS_ALLOW_HEADERS = 'Authorization, Content-Type, X-Room-Proto, X-Upload-Id, X-File-Name, If-None-Match';
const CORS_EXPOSE_HEADERS = 'X-Message-Id, ETag, Retry-After';
// ETag 를 붙이는 읽기 응답의 최소 크기(작은 응답은 304 로 아낄 것이 없음)
const ETAG_MIN_BYTES = 1024;
// If-None-Match 의 값들 가운데 이 ETag 와 같은 것이 있는지. 약한 표시(W/)와 앞단 압축이 붙인 꼬리(-gzip·-zstd·-br)는 떼고 견줘요.
const etagCore = (v) => String(v).trim().replace(/^W\//, '').replace(/^"|"$/g, '').replace(/-(gzip|zstd|br|deflate)$/, '');
export function etagMatches(header, tag) {
  if (typeof header !== 'string' || !header) return false;
  const want = etagCore(tag);
  return header.split(',').some((v) => v.trim() === '*' || etagCore(v) === want);
}
// 폰 알림(docs/mobile-design.md 6절)
const PUSH_SCOPES = ['important', 'all'];
// dnd: 방해 금지(켜 두는 동안 폰 알림을 보내지 않음), hours: 알림 받는 시간(Mac 설정 › 알림과 같은 이름·같은 판정, pushHours.mjs, PH-027).
// quiet 는 옛 폰이 읽는 방해 금지 시간이라 저장하지 않고 hours 에서 만들어 돌려줘요(pushPrefsOf). 값은 계정에 하나라 내 폰 모두 같아요.
const PUSH_DEFAULTS = { enabled: true, scope: 'important', quiet: null, dnd: false, hours: HOURS_DEFAULT, tz: 'Asia/Seoul', deferToMac: true, agentDone: true, agentNeedsYou: true, svcBots: true };
// 내 에이전트 세션 알림(Mac 이 POST /api/me/agent-push 로 알림): 끝남·나를 기다림. 켜고 끄는 칸(prefs)이 종류마다 하나예요.
const AGENT_PUSH_PREF = { agent_done: 'agentDone', agent_needs_you: 'agentNeedsYou' };
// 서비스 봇 알림 가운데 봇 주인의 폰으로 보내는 것(소유자 결정 D-50). 켜고 끄는 칸은 svcBots 하나예요.
// 바깥 요청 확인(svc_ext_ask)은 폰에 답하는 화면이 없어 뺐어요(Mac 알림은 그대로). 폰에 그 화면이 생기면 여기에 더하면 돼요.
const SVC_PUSH_KINDS = ['svc_needs_owner', 'svc_bot_removed', 'svc_run_expired', 'svc_schedule_broken'];
// 그 가운데 누르면 그 봇의 화면이 열리는 것(mobile/src/ui/pushRoute.js TO_BOT): 제목은 봇 이름, 알림 센터의 묶음도 봇마다예요
const SVC_BOT_KINDS = ['svc_needs_owner', 'svc_run_expired', 'svc_schedule_broken'];
const AGENT_KEY_RE = /^[a-z]+:[A-Za-z0-9._:-]{1,200}$/; // 원격 내 AI 의 세션 키와 같은 모양(app/electron/remoteAi.mjs SOLO_KEY)
const AGENT_AI_RE = /^[a-z0-9-]{1,40}$/;
const AGENT_STATES = ['done', 'failed', 'limit', 'skipped']; // skipped: 되풀이(예약 작업)를 건너뜀
const AGENT_NEEDS = ['approval', 'question', 'plan'];
const AGENT_TITLE_MAX = 80; // 알림 제목에 붙이는 세션 제목의 최대 글자 수(코드 단위가 아니라 글자)
const AGENT_REPEAT_MS = 10e3; // 같은 세션·같은 종류가 이 안에 다시 오면 하나만 보내요
// 알림을 끈 채널에서도 보내는 알림(앱의 notifyRules.mjs ALWAYS_NOTIFY 와 같음). 스레드 답글은 내 글에 달린 것(own)만.
// game_turn: 대화방 게임의 내 차례(design.md 1.4: 방 알림을 꺼도 받음). 알림 글에는 게임 이름만 싣고 비밀은 싣지 않아요.
// stage_nominated: 단계 담당자로 지목받음(내 차례·분담 요청처럼 알림을 끈 채널이면 서버가 처음부터 보내지 않아요, notifyNominee).
const PUSH_ALWAYS = ['mention', 'question', 'reply', 'decision_request', 'due', 'answer', 'decision', 'turn', 'assign', 'returned', 'stage_nominated', 'game_turn', 'svc_needs_owner', 'svc_ext_ask'];
// 방 알림 방식(room_prefs): 'on' 모든 글 · 'mention' 멘션만(muted=1, 옛 "알림 끄기") · 'off' 알림 끔(muted=1 + mute_off=1, 키워드만). 앱의 notifyRules.mjs OFF_SILENT 와 같음.
const MUTE_MODES = ['on', 'mention', 'off'];
const OFF_SILENT = ['mention', 'question', 'reply', 'decision_request'];
const REPLIES_BATCH_ROOTS = 200; // GET /api/rooms/:id/replies 의 roots 상한(메시지 한 쪽 120개보다 넉넉히)
const muteModeOf = (p) => (!p?.muted ? 'on' : p.mute_off ? 'off' : 'mention');
const MAC_ACTIVE_MS = 60e3; // Mac 이 이 시간 안에 입력이 있었다고 알렸으면(active) 폰 알림을 미룹니다.
const FRONT_MS = 30e3; // 폰 소켓이 이 시간 안에 무엇이든 보냈어야(pong 포함) "앞에 있음"으로 봅니다.
const SVC_RUN_PATH = /^\/o\/svc-run\/\d{1,15}$/; // 서비스 봇 실행을 앱으로 여는 페이지
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PAGE = 120;
const DELIVERY_PAGE = 100; // 전달할 글을 한 번에 돌려주는 수
const DELIVERY_BYTES = 2 * 1024 * 1024; // 전달할 글을 한 번에 돌려주는 크기(잠긴 본문 기준)
const DELIVERY_ACKS = 500; // 받았다는 확인을 한 번에 받는 수
const CLAIM_MS = 25 * 60e3; // 한 기기가 질문을 맡아 두는 시간(AI 작업 제한 20분보다 조금 길게)
// 봇 부르기를 맡은 기기의 마지막 소식(답·답하지 못함·놓음)은 기한이 지나고 이만큼까지 더 받아요. 그사이 다른 기기가 맡았으면 기기 번호가 달라 받지 않아요.
// 맡아 둔 시간을 이어 가지 않는 앱(1.0.97)이 여러 번 더 읽다 25분을 넘기면, 실패 알림도 거절되어 부른 사람이 계속 기다렸어요.
const CLAIM_LATE_MS = CLAIM_MS;
const LIMITS = { title: 80, role: 20, desc: 300 };
// 내용(글·제목·메모·AI 지침·산출물)은 앱이 방 열쇠로 잠가 올립니다(docs/e2ee-design.md 3절). 서버는 풀 수 없어 글자 수를 셀 수 없으므로
// 잠긴 값의 모양과 크기만 봅니다. 글자 수 한도(글 20,000자 등)는 앱이 확인합니다.
const SEALED_RE = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/; // "v1.<nonce 12바이트>.<잠긴 내용 + 확인값 16바이트>"
const SEALED_MAX = 100000; // 글 하나(20,000자 본문 + 제목·조사한 곳 + 첨부 5개의 이름·열쇠)를 잠근 크기의 상한
const SEALED_GUIDE_MAX = 500000; // AI 지침(100,000자)을 잠근 크기의 상한. 한글은 잠그면 글자 수의 4배쯤 됩니다.
const SEALED_SMALL_MAX = 8000; // 판정 요청 제목, 판정 메모, 산출물
// 내 진행 방식(stage_presets): 평문으로 두고 본인만 읽고 씁니다. 서식 글자 수 한도는 방의 AI 지침(앱의 GUIDE_MAX)과 같습니다.
const PRESET = { name: 30, max: 20, guide: 100000 };
// 재작업은 작업 메모·승인 요약·대기/반환 사유(각 2,000자)와 인계(4,000자)를 함께 보관합니다.
// 제목 200자를 포함해 JSON 이스케이프와 암호문의 Base64 인코딩까지 허용합니다.
const SEALED_TASK_MAX = 84 * 1024;
const SEALED_DIRECTION_MAX = 64000; // 단계별 방향(잠근 크기의 상한)
const DIRECTION_ANSWERS = new Set(['agree', 'change', 'object']);
const DIRECTION_ANSWER_REVS = 20; // 구성원마다 내보내는 지난 판 답의 수(바뀌지 않은 줄의 동의를 잇는 데 쓰임)
// 작업 흐름(docs/flow-design.md)
const TASK_STATUSES = ['todo', 'doing', 'waiting', 'done', 'dropped'];
const TASK_OPEN = ['todo', 'doing', 'waiting']; // 끝나지 않은 할 일
const TASKS_PER_STAGE = 50; // 한 단계의 할 일 수(안 함으로 바꾼 것은 세지 않음)
const TASKS_PER_POST = 20; // 한 번에 올리는 할 일 수
// 내 AI의 흐름 상태(빈 값은 없음). start_wait(3a-2): 할 일이 왔지만 담당자가 [시작]하기를 기다림(features.flowStart 를 아는 앱만 보냄)
const FLOWS = ['planning', 'plan_review', 'working', 'result_review', 'start_wait'];
const FILE_MAX = 20 * 1024 * 1024 + 28; // 첨부 파일 하나의 크기 한도(20MB). 앱이 잠가 올리므로 잠글 때 붙는 28바이트(nonce 12 + 확인값 16)를 더해 둡니다.
const FILES_PER_MESSAGE = 5;
// 같은 계정·채널의 재전송에서 최초 메시지를 확인할 식별자
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
// 개선 요청(앱 안에서 관리자에게 보내는 글): 내용은 방 대화와 달리 잠그지 않고 평문으로 둡니다(관리자가 읽어야 하므로).
const FEEDBACK_KINDS = ['request', 'issue'];
const FEEDBACK_STATUSES = ['new', 'seen', 'done'];
const FEEDBACK_LIMITS = { title: 80, body: 5000, files: 5 };
const FEEDBACK_PAGE = 50;
const REPORT_REASONS = ['harassment', 'spam', 'privacy', 'other'];
const REPORT_STATES = ['new', 'reviewing', 'resolved', 'dismissed'];
const REPORT_LIMITS = { excerpt: 1000, note: 2000, daily: 20 };
const REPORT_PAGE = 50;
const ORG_AUDIT_PAGE = 50;
// 회사 관리자에게 보일 일: 자기 회사 사람과 회사 설정·회사 워크스페이스를 관리자가 바꾼 것만이에요. 새 일은 여기 적기 전까지 보이지 않아요.
// 앱 전체 설정(settings.*)·앱 관리자 지정(user.admin_*)·채널 일(room.*, 채널 이름이 실림)·본인의 비밀번호 재설정과 로그인·본인이 숨은 것은 넣지 않아요.
const ORG_AUDIT = ['org.approve', 'org.reject', 'org.admin_grant', 'org.admin_revoke', 'org.sub_grant', 'org.sub_revoke', 'org.directory_hide', 'org.directory_show',
  'org.scope_close', 'org.scope_open', 'org.auto_approve_on', 'org.auto_approve_off', 'org.company_only_on', 'org.company_only_off', 'org.tool_market_set', 'org.tool_market_drop', 'org.home_set', 'signup.org_auto',
  'user.approve', 'user.reject', 'user.disable', 'user.enable', 'user.reset_password', 'user.directory_hide', 'user.directory_show', 'space.delete', 'space.restore'];
const REPORT_CONSENT_VERSION = 1;
const REPORT_KEEP_DAYS = 90;
// GitLab 이슈 등록: 앱이 "다 보냈다"고 알리지 못한 요청은 이만큼 지나면 서버가 올리고, 실패하면 아래 간격으로 다시 시도합니다(최대 횟수까지).
const ISSUE_ORPHAN_MS = 10 * 60e3;
const ISSUE_RETRY_MS = [60e3, 5 * 60e3, 30 * 60e3]; // 1·2·3번째 실패 뒤, 그 이후는 1시간
const ISSUE_MAX_TRIES = 20;
// 첨부 업로드가 실패하면 이슈를 만들지 않고 요청 전체를 다시 시도합니다(위 간격). 이 횟수째 시도에도 실패한 첨부는 빼고("올리지 못했어요" 줄) 이슈를 만듭니다.
const ISSUE_UPLOAD_TRIES = 3;
const ISSUE_SYNC_MS = 10 * 60e3; // 닫힌 이슈를 확인하는 간격
const issueRetryMs = (tries) => ISSUE_RETRY_MS[tries - 1] ?? 3600e3;
// 허용하는 파일: 확장자 → { 내려줄 종류, 앞부분 바이트(서명) 확인 }. 확장자와 내용이 맞아야 받습니다.
const ascii = (b, from, text) => b.length >= from + text.length && b.subarray(from, from + text.length).toString('latin1') === text;
const FEEDBACK_TYPES = {
  png: { mime: 'image/png', sniff: (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  jpg: { mime: 'image/jpeg', sniff: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  jpeg: { mime: 'image/jpeg', sniff: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  gif: { mime: 'image/gif', sniff: (b) => ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a') },
  webp: { mime: 'image/webp', sniff: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
  mp4: { mime: 'video/mp4', sniff: (b) => ascii(b, 4, 'ftyp') },
  mov: { mime: 'video/quicktime', sniff: (b) => ascii(b, 4, 'ftyp') },
  webm: { mime: 'video/webm', sniff: (b) => b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 },
};
// 파일 이름: 경로 조각·제어 문자·글자 방향을 뒤집는 문자를 지우고 120자로 자릅니다(확장자는 남김).
function feedbackFileName(raw) {
  let name = String(raw || '');
  try { name = decodeURIComponent(name); } catch {}
  name = name.normalize('NFC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ');
  name = name.split(/[\\/]/).pop().replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (name.length > 120) name = `${name.slice(0, 120 - (ext ? ext.length + 1 : 0))}${ext ? `.${ext}` : ''}`;
  return { name, ext };
}
// 메시지에 달 수 있는 반응(정해진 몇 가지만 받습니다)
export const REACTIONS = ['👍', '✅', '👀', '🙏', '❤️', '😄', '🎉', '🤔'];
export const POLL_OPTIONS_MAX = 10; // 투표 선택지 수 상한(앱의 core/content.mjs 와 같은 값)
const THREAD_KINDS = ['chat', 'question', 'ai_draft', 'ai_note']; // 댓글·반응·고정을 달 수 있는 글
const MAX_PINS = 30;
const MAX_TARGETS = 10; // 한 질문을 받을 수 있는 사람 수
const DAY_MS = 864e5;
const MY_TURN_DAYS = 30; // "내 차례"에 모으는 질문의 기간(판정 요청은 기간과 상관없이 모음)

// 사용자에게 보이는 오류 문구는 사전(errors.*)에서 요청의 언어로 만들어요. err.message 는 로그를 위해 늘 한국어예요.
const ERROR_KEY = /^errors\.\w+$/;
const i18nByLocale = new Map();
function i18nFor(locale) {
  const loc = locale || 'ko';
  let i = i18nByLocale.get(loc);
  if (!i) i18nByLocale.set(loc, (i = createI18n(loc)));
  return i;
}
function errorText(locale, key, params) {
  return i18nFor(locale).t(key, params);
}
class HttpError extends Error {
  // keyOrText: 사전 키('errors.…') 면 문구는 사전에서 요청의 언어로 만들고(params 는 그 문구의 자리 값), 아니면 글자 그대로 보내요.
  // detail: 화면이 안내에 쓰는 덧붙임 정보(예: 누가 언제 비밀번호를 재설정했는지). 문구의 자리 값(params)과 따로 둬요.
  constructor(status, code, keyOrText, detail, params) {
    const isKey = typeof keyOrText === 'string' && ERROR_KEY.test(keyOrText);
    super(isKey ? errorText('ko', keyOrText, params) : keyOrText);
    this.status = status;
    this.code = code;
    if (detail) this.detail = detail;
    if (isKey) {
      this.key = keyOrText;
      if (params) this.params = params;
    }
  }
  /** 응답에 싣는 문구: 보는 사람의 언어로. */
  textFor(locale) {
    return this.key ? errorText(locale, this.key, this.params) : this.message;
  }
}
// 오류 응답의 message: HttpError 는 요청의 언어로, 서버 안에서 난 오류는 오류 내용 없이 안내 문구만.
const errorMessage = (req, e) => (e.status ? (e instanceof HttpError ? e.textFor(req.locale) : e.key && ERROR_KEY.test(e.key) ? errorText(req.locale, e.key, e.params) : e.message) : errorText(req.locale, 'errors.server_error'));
// 개선 요청의 이슈 등록 실패 까닭: { key, params } JSON 이면 요청의 언어로, 아니면(옛 줄) 저장된 한국어 글 그대로.
function issueErrorText(stored, locale) {
  if (typeof stored !== 'string' || !stored.startsWith('{')) return stored || '';
  try {
    const v = JSON.parse(stored);
    return typeof v?.key === 'string' && ERROR_KEY.test(v.key) ? errorText(locale, v.key, v.params) : '';
  } catch { return ''; }
}
const koIssueError = (stored) => issueErrorText(stored, 'ko');
const NAME_ROOMS_MAX = 50; // POST /api/names 한 번에 물을 수 있는 방 수
const PEOPLE_MAX = 200; // 한 글에 나오는 사람 수(앱 core/people.mjs 와 같은 값)
const DELETED_ACCOUNT_NAME = '삭제된 계정'; // hangul-ok: 계정을 지울 때 db.js 가 남기는 저장 이름과 견주는 값(데이터)
const RESET_HOURS = 24; // 임시 비밀번호를 쓸 수 있는 시간
// 새로 정하는 비밀번호의 최소 길이. 서버는 비밀번호를 받지 않으므로(앱이 비밀번호로 계산한 로그인용 값만 옴) 서버가 길이를 확인할 수 없습니다.
// /api/health 의 passwordMin 으로 알려 주면 앱이 가입·비밀번호 바꾸기·재설정 마무리에서 이 길이를 씁니다. 인터넷에 열린 서버(공개 모드)는 더 길게 받습니다.
export const PASSWORD_MIN = 6;
export const PUBLIC_PASSWORD_MIN = 10;
// 공개 모드(PUBLIC_MODE=1, 서버가 인터넷에 열림)에서 꼭 있어야 하는 설정을 봅니다. 빠진 것이 있으면 그 까닭을, 없으면 '' 를 돌려줍니다.
//   · 메일 발송(MAIL_TRANSPORT=ses, MAIL_FROM): 가입할 때 메일로 인증번호를 보내 주소의 주인인지 확인합니다. 여러 회사가 함께 쓰므로
//     ALLOWED_DOMAIN 은 요구하지 않고(비우면 모든 도메인), 인증번호와 관리자 승인으로 아무나 들어오지 못하게 합니다. 인증번호는 끌 수 없습니다(SIGNUP_CODE=0 거절).
//   · TRUST_PROXY·TRUSTED_PROXY_IPS: TLS 를 끝내는 프록시(Caddy 등) 뒤에서만 띄웁니다. 없으면 모든 사람이 프록시 주소 하나로 보여
//     접속 주소별 횟수 제한(로그인·가입)이 한 사람의 실수로 모두를 막거나, 거꾸로 제대로 막지 못합니다.
//   · PUBLIC_URL 은 https: 설치 안내와 설치 스크립트가 이 주소를 내려 주므로 암호화되지 않은 주소를 퍼뜨리지 않게 합니다.
// 인증 전 소켓 벌점 장부: windowMs 안에 strikes 번 시간을 넘긴 주소를 penaltyMs 동안 '줄 세우지 않음'으로 표시해요.
// 주소는 cap 개까지만 기억하고, 넘으면 가장 오래 바뀌지 않은 주소부터 잊어요(Map 의 넣은 순서를 바뀐 순서로 씀).
export function strikeBook({ strikes = 3, windowMs = 60e3, penaltyMs = 60e3, cap = 10000, now = Date.now } = {}) {
  const book = new Map(); // 주소 -> { n: 이번 시간 안의 횟수, since: 세기 시작한 때, until: 줄 세우지 않는 때(0: 없음) }
  return {
    get size() { return book.size; },
    has: (ip) => book.has(ip),
    struck(ip) {
      const e = book.get(ip);
      if (!e) return false;
      const t = now();
      if (e.until > t) return true;
      if (e.until || t - e.since > windowMs) book.delete(ip); // 벌이 끝났거나 세는 시간이 지남
      return false;
    },
    strike(ip) {
      const t = now();
      let e = book.get(ip);
      if (e) book.delete(ip); // 맨 뒤(가장 최근)로 옮김
      if (!e || t - e.since > windowMs || (e.until && e.until <= t)) e = { n: 0, since: t, until: 0 };
      e.n += 1;
      if (e.n >= strikes) e.until = t + penaltyMs;
      book.set(ip, e);
      while (book.size > cap) book.delete(book.keys().next().value);
      return e.until > t;
    },
  };
}

export function publicModeProblem({ trustProxy, trustedProxies, publicUrl, mailTransport, mailFrom, signupCode = true }) {
  if (!(trustProxy === true || Number(trustProxy) >= 1)) return '공개 모드(PUBLIC_MODE=1)에서는 앞에 둔 프록시 수(TRUST_PROXY, 1 이상)를 꼭 적어야 해요.'; // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!trustedProxies?.length) return '공개 모드(PUBLIC_MODE=1)에서는 프록시의 접속 주소(TRUSTED_PROXY_IPS)를 꼭 적어야 해요.'; // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  let u = null;
  try { u = new URL(publicUrl); } catch {}
  if (u?.protocol !== 'https:') return '공개 모드(PUBLIC_MODE=1)에서는 PUBLIC_URL을 https:// 주소로 적어야 해요.'; // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (mailTransport !== 'ses') return '공개 모드(PUBLIC_MODE=1)에서는 가입 인증번호를 보낼 메일 발송 설정(MAIL_TRANSPORT=ses)을 꼭 적어야 해요.'; // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!mailFrom) return '공개 모드(PUBLIC_MODE=1)에서는 보내는 메일 주소(MAIL_FROM)를 꼭 적어야 해요.'; // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (signupCode === false) return '공개 모드(PUBLIC_MODE=1)에서는 가입 인증번호를 끌 수 없어요(SIGNUP_CODE=0 을 지워 주세요).'; // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  return '';
}
// ---------- 회사(메일 도메인)와 가입 인증번호 ----------
// 회사는 메일 도메인(@ 뒤 전체, 소문자)입니다. a@x.com 과 b@sub.x.com 은 다른 회사입니다.
// 공개 메일 도메인에는 회사가 없습니다(회사 관리자 없음, 같은 도메인이어도 사람 찾기에 서로 보이지 않음). PUBLIC_EMAIL_DOMAINS 로 더합니다.
export const PUBLIC_EMAIL_DOMAINS = ['gmail.com', 'googlemail.com', 'naver.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'outlook.com', 'hotmail.com',
  'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'yahoo.com', 'yahoo.co.kr', 'proton.me', 'protonmail.com', 'gmx.com', 'zoho.com', 'aol.com'];
export const domainOf = (email) => { const e = String(email || '').toLowerCase(); return e.slice(e.lastIndexOf('@') + 1); };
const INVITE_LINK_TTL_MS = 7 * DAY_MS;
const INVITE_LINK_RETENTION_MS = 30 * DAY_MS;
const ACTIVE_INVITE_LINK_LIMIT = 50;
const INVITE_LINK_LIST_LIMIT = 100;
const INVITE_LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const INVITE_KNOWN_MAX = 20000; // 초대 링크에 싣는 구성원 지문 목록의 글자 수(app/core/keys.mjs 는 300명까지)
const INVITE_USE_MS = 15 * DAY_MS; // 링크로 들어온 사람을 구성원의 앱에 알려 주는 동안(앱이 받아 주는 기한과 같음: 초대에 적힌 8일 + 7일)
const INVITE_LINKS_OUT = 50; // /api/keys 한 번에 주는 번호가 빠진 초대 링크 수(나머지는 다음에. 아무 순서라 여러 앱이 나눠 채움)
const inviteLinkHash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// 메일 주소의 도메인 부분(SQL). 메일은 소문자로 두고 @ 가 하나뿐입니다(가입 때 확인).
const DOMAIN_SQL = "substr(email, instr(email, '@') + 1)";
const SIGNUP_CODE_SEC = 600; // 인증번호가 쓸 수 있는 시간(10분)
const SIGNUP_CODE_TRIES = 5; // 이만큼 틀리면 그 번호는 무효
const LOOKUP_DAYS = 7; // 메일 주소 전체로 찾은 공간 밖의 사람을 1:1 대화·초대에 쓸 수 있는 날 수

// 메일 보내기: transport 가 'ses' 면 AWS SES(v2 SendEmail, 자격 증명은 SDK 기본값 = EC2 인스턴스 역할), 'log' 면 서버 로그에 남깁니다(개발용,
// 공개 모드에서는 쓸 수 없음). transport 가 없으면 null 입니다. 시험은 { send({ to, subject, text, html }) } 모양의 값을 createRoomServer 에 넘깁니다.
// text 는 꼭 있어야 하고(HTML 을 못 여는 메일 앱용), html 이 있으면 SES 가 두 본문을 한 통(multipart/alternative)으로 보냅니다.
// SES accepts either a mailbox or a display name followed by a mailbox in angle brackets.
// The mailbox is the operator's verified identity. The name is what the recipient sees.
export function accountMailSender(from) {
  const value = String(from || '').trim();
  if (!value || /[\r\n]/.test(value)) return '';
  const named = /^(?:[^<>]*?)<([^<>]+)>$/.exec(value);
  const address = (named ? named[1] : value).trim();
  return /^[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+$/.test(address) ? `Oh! About <${address}>` : '';
}

export function createMailer({ transport = '', from = '', region = 'ap-northeast-2' } = {}) {
  if (!transport) return null;
  if (transport === 'log') {
    return { transport, from, send: async ({ to, subject, text, html }) => { logLine('info', 'mail_log', { to, subject, text, html: Boolean(html), htmlLength: html ? html.length : 0 }); } };
  }
  if (transport !== 'ses') throw new Error(`이메일 발송 방식(MAIL_TRANSPORT)은 ses 나 log 여야 해요: ${transport}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  const sender = accountMailSender(from);
  if (!sender) throw new Error('이메일을 보내려면 보내는 주소(MAIL_FROM)가 있어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  let client = null;
  return {
    transport, from,
    async send({ to, subject, text, html }) {
      const { SESv2Client, SendEmailCommand } = await import('@aws-sdk/client-sesv2');
      client ||= new SESv2Client({ region });
      await client.send(new SendEmailCommand({
        FromEmailAddress: sender, Destination: { ToAddresses: [to] },
        Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: text, Charset: 'UTF-8' }, ...(html ? { Html: { Data: html, Charset: 'UTF-8' } } : {}) } } },
      }));
    },
  };
}

// 메일 보내기 실패의 까닭(운영 로그용): SES 오류 이름·HTTP 상태만. 받는 주소·본문·오류 글(주소가 들어갈 수 있음)은 남기지 않아요.
// 예: MessageRejected(샌드박스라 인증하지 않은 받는 주소)·AccessDeniedException(인스턴스 역할 권한)·NotFoundException(보내는 주소 인증 안 됨)
export const mailError = (e) => ({ error: typeof e?.name === 'string' ? e.name.slice(0, 60) : 'unknown', ...(Number.isInteger(e?.$metadata?.httpStatusCode) ? { status: e.$metadata.httpStatusCode } : {}) });

const SIGNUP_LIMIT = 5; // 한 접속 주소(IP)에서 1시간에 받을 가입 요청 수
const SIGNUP_WINDOW_MS = 3600e3;
// 앱이 보내는 통신 판 번호(X-Room-Proto 헤더, 소켓 주소의 proto). 없으면 0.3.0 까지의 옛 앱으로 봅니다.
// 2: 스레드(댓글)·팀 공간·새 비밀번호 정하기 화면이 있는 앱(0.4.0). /api/health 가 올라온 앱 버전을 알려 주는 기준으로만 씁니다.
// 3: 종단간 암호화를 아는 앱(로그인용 값으로 로그인, 공간·방 열쇠). 이보다 낮은 앱의 요청은 받지 않고 "업데이트가 필요해요"를 알립니다.
const PROTO_THREADS = 2;
const PROTO_E2EE = 3;
const WAL_TRIM_NOW_MAX = 16 * 1024 * 1024; // 이보다 큰 WAL 은 작업 스레드가 먼저 옮겨요(584MB 를 바로 자르면 1.5초 멈춰요)

// ---------- 운영 로그 ----------
// 한 줄에 하나씩 JSON 으로 남깁니다(docker logs 로 보고 grep·jq 로 거르기 쉽게). 비밀값·글 내용·토큰·메일 주소는 넣지 않습니다.
// 예외는 계정이 없는 서버의 처음 설정 번호(bootstrap_code, 첫 계정이 생기면 더 남지 않음)와,
// 이메일을 보내지 않는 서버에서 임시 비밀번호로 들어올 때의 인증번호(reset_code)입니다(받을 사람을 찾게 메일 주소도 함께 적음).
export function logLine(level, msg, fields = {}) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
}
// 메일을 보내지 않고 가입 인증번호를 만듭니다(서버 운영자가 `node src/server.js --signup-code <메일>` 로 씀).
// 메일을 받을 수 없는 계정을 만들 때 씁니다. 번호는 서버가 POST /api/signup/code 로 만드는 것과 같은 방식으로 저장하므로 가입 때 그대로 확인됩니다.
export function issueSignupCode(db, rawEmail, now = Date.now()) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error('이메일 주소 형식이 맞지 않아요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  const metaGet = db.prepare('SELECT value FROM meta WHERE key = ?');
  let secret = metaGet.get('signup_code_secret')?.value;
  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run('signup_code_secret', secret);
    secret = metaGet.get('signup_code_secret').value;
  }
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const key = 'sha256:' + crypto.createHash('sha256').update(email).digest('hex');
  const hash = crypto.createHmac('sha256', secret).update(`${email}|${code}`).digest('hex');
  db.prepare(`INSERT INTO signup_codes (email_key, code_hash, tries, expires_at, created_at) VALUES (?, ?, 0, ?, ?)
    ON CONFLICT(email_key) DO UPDATE SET code_hash = excluded.code_hash, tries = 0, expires_at = excluded.expires_at, created_at = excluded.created_at`)
    .run(key, hash, new Date(now + SIGNUP_CODE_SEC * 1000).toISOString(), new Date(now).toISOString());
  return { email, code };
}
// 오류의 종류와 짧은 설명, 스택 앞부분만 남깁니다(요청 본문이나 SQL 값이 길게 실리지 않게 자름).
export const errInfo = (e) => ({
  name: e?.name || typeof e, ...(e?.code ? { code: e.code } : {}), ...(e?.errcode !== undefined ? { errcode: e.errcode } : {}),
  message: String(e?.message ?? e).slice(0, 300), stack: String(e?.stack || '').split('\n').slice(1, 6).map((x) => x.trim()).join(' | '),
});
// 로그에 남기는 경로: 물음표 뒤(검색 값·이어 받을 자리)를 빼고, 번호와 파일 식별자는 가립니다(/api/rooms/12/messages → /api/rooms/:n/messages).
export const maskPath = (p) => String(p || '').split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:n').replace(/\/[\w-]{16,}(?=\/|$)/g, '/:id').slice(0, 120);
// 처리하지 못한 오류가 짧은 시간에 여러 번 나면 true 를 돌려줍니다(반쯤 고장 난 채 계속 도느니 끝내고 컨테이너가 다시 띄우게).
export function errorBurst(max = 5, windowMs = 60e3) {
  const times = [];
  return (at = Date.now()) => {
    times.push(at);
    while (times.length && at - times[0] > windowMs) times.shift();
    return times.length >= max;
  };
}
// 매일 백업의 날짜 이름: 한국 시각(UTC+9) 새벽 4시에 날이 바뀝니다(새벽 4시부터 다음 날 새벽 4시 전까지가 한 날).
export const BACKUP_HOUR_KST = 4;
const BACKUP_SHIFT_MS = (9 - BACKUP_HOUR_KST) * 3600e3;
export const backupDay = (t = Date.now()) => new Date(t + BACKUP_SHIFT_MS).toISOString().slice(0, 10);
// 다음 새벽 4시(KST)까지 남은 시간
const untilBackupMs = (t = Date.now()) => DAY_MS - ((t + BACKUP_SHIFT_MS) % DAY_MS);

// 로그인 확인(docs/e2ee-design.md 2절). 서버는 비밀번호를 받지 않습니다. 앱이 비밀번호로 계산한 로그인용 값만 받고,
// 그 값을 한 번 더 해시해 보관합니다(DB 를 읽은 사람이 보관된 값으로 로그인할 수 없게). 대입을 느리게 하는 계산(scrypt)은 앱이 합니다.
const KDF_MIN_N = 16384; // 앱이 비밀번호 계산에 쓰는 세기(scrypt N)로 받아 주는 범위(2의 거듭제곱)
const KDF_MAX_N = 1048576;
const KDF_DEFAULT_N = 131072; // 없는 메일에 내주는 세기(앱이 새 계정에 쓰는 값과 같게)
const loginHash = (loginKey) => 'sha256:' + crypto.createHash('sha256').update(String(loginKey)).digest('hex');
// 앱이 올리는 값의 모양. 서버는 이 값들을 풀 수 없으므로 모양만 확인합니다(base64url 글자).
const LOGIN_KEY_RE = /^[A-Za-z0-9_-]{43}$/; // 로그인용 값(32바이트)
const PUBLIC_KEY_RE = /^[A-Za-z0-9_-]{43}$/; // 공개 열쇠(X25519, 32바이트)
const ENC_PRIVATE_RE = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{64}$/; // 잠긴 개인 열쇠: nonce 12바이트 + (열쇠 32 + 확인값 16)바이트
const WRAPPED_RE = /^v1(?:\.[A-Za-z0-9_-]{1,100}){2,3}$/; // 잠긴 공간·방 열쇠
const SIGNATURE_RE = /^[A-Za-z0-9_-]{86}$/; // 건넨 사람의 서명(Ed25519, 64바이트)
const PROOF_RE = /^[A-Za-z0-9_-]{43}$/; // 앞 번호의 열쇠로 만든 증거(HMAC-SHA256, 32바이트)
const TRUST_RE = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/; // 내 열쇠로 잠근 "열쇠 기억"
const TRUST_MAX = 600000; // 열쇠 기억 하나의 크기 상한(글자)
// 미리 기억한 사람의 지문 기록(key_pins) 하나의 크기 상한(글자). 요청 본문 상한(1,000,000바이트) 안에 들어가게 둡니다(사람마다 약 45자, 약 2만 명).
const PINS_MAX = 990000;
const KEY_PEOPLE_PAGE = 500; // /api/keys/people 한 쪽의 사람 수(기본·최대, 설계 6절)
const KEY_PEOPLE_IDS_MAX = 100; // /api/keys/people?ids= 로 한 번에 물을 수 있는 사람 수
// since: 앱이 받은 peopleAt 을 그대로 돌려줌. peopleAt 은 서버만 풀 수 있는 잠근 값(열쇠가 바뀐 순번 keys_seq 와 받는 사람 번호)이에요:
// 순번을 그대로 주면 서버 전체의 가입·재설정 수와 차례가 드러나고(여러 회사가 한 서버를 씀), 아무 순번으로나 물어 남의 재설정 때를 좁혀 볼 수 있어요.
const KEYS_CURSOR_RE = /^k2\.[A-Za-z0-9_-]{58}$/; // k2: IV 12 + 순번 15자리 + 태그 16바이트(k1 은 처음부터 다시 받게 함)
const KEY_PEOPLE_CACHE_MS = 15e3; // /api/keys/people 의 사람 범위를 사람마다 기억해 두는 시간(쪽마다 다시 계산하지 않게. 그 사람의 공간 구성원이 바뀌면 바로 버림)
const KEY_PEOPLE_CACHE_MAX = 300; // 기억해 두는 사람 수(넘으면 오래된 것부터 버림. 한 사람 몫은 번호 4바이트 × 범위 사람 수)
const KEY_LABEL = 'ohabout/e2ee/v1'; // 앱의 e2ee.mjs와 같은 이름표(서명 대상 글을 똑같이 만들어야 서명을 확인할 수 있음)
const KDF_SALT_RE = /^[0-9a-f]{32}$/;
// 새 방(과 새 워크스페이스)의 첫 열쇠를 만든 사람의 앱이 만들게 다른 구성원의 앱이 기다리는 시간. 만든 앱은 응답을 받자마자 만들어요(요청 세 번). 그사이 연결이 끊겨도
// 다시 붙기(앱 RETRY_CAP_MS 7.5초)와 그 뒤 맞추기(1.9초)까지 약 10초라, 한 번 끊겨도 만든 앱이 먼저이게 15초예요. 꺼졌으면 이만큼 뒤에 다른 앱이 만들어요.
const FRESH_ROOM_MS = 15e3;
const TOLD_AGAIN_MS = 60e3; // 내용이 같은 열쇠 요청을 구성원에게 다시 알리기까지. 알림을 받은 앱이 건네다 실패했을 수 있어요(업데이트하지 않은 앱은 스스로 다시 하지 않음)
const TOLD_REQUESTS_MAX = 20_000; // 구성원에게 알린 열쇠 요청을 기억하는 수(넘으면 비우고 다시 셈)
const MAX_HELD_ROWS = 100; // 한 번에 올릴 수 있는 확인값 수(/api/keys/held)
const MAX_KEY_ROWS = 2000; // 한 번에 올릴 수 있는 잠긴 열쇠 수
const BOT_ALIAS_MAX = 20; // 사람의 봇 별칭 글자 수(docs/features.md "봇")
// 봇끼리 부르기: 사람 글에서 시작해 봇이 봇을 부를 때마다 하나씩 오르는 이어 부르기 횟수(meta.botHop)의 기본 상한.
// 넘으면 서버가 호출을 걸어 두고(state 'held') 사람이 [이어 하기]를 눌러야 이어 가요. 사람이 끼어들면(사람 글·[이어 하기]) 0부터 다시 세요.
export const BOT_HOP_MAX = 3;
// 폭 제한(봇끼리 자동으로 이어지는 폭주 막기, 3.7): 봇 글 하나가 부를 수 있는 봇 수와, 한 줄기(사람 글에서 시작)에서 봇이 봇을 부를 수 있는 총 횟수.
// "남이 부르기 한도 없음"(사람이 부르는 것)과 다른 장치예요. 넘으면 걸어 두고 사람이 [이어 하기]로 이어요(그때 줄기의 횟수를 새로 셈).
export const BOT_FANOUT_MAX = 2;
export const BOT_CHAIN_CALLS_MAX = 8;
// 봇 호출을 끝내지 못한 까닭(주인 Mac 이 알려 줌). 화면이 까닭과 해결 방법을 보여요(app/core/botName.mjs botFailureText).
// owner_declined·owner_timeout: 남이 부른 호출의 실행 전 승인 카드를 주인이 거절했거나 30분 동안 답하지 않음(owner_timeout 은 옛 앱만 보냄, 지금 카드는 기한 없음). isolation_failed: 안전 실행을 준비하지 못함(2b).
// owner_busy: 부른 사람의 요청이 이미 주인의 확인을 여럿 기다리고 있어 카드를 더 띄우지 않음. secret_withheld: 봇 답에 가리지 못한 비밀값 모양이 있어 올리지 않음.
const BOT_FAIL_REASONS = ['acp_others_off', 'owner_declined', 'owner_timeout', 'isolation_failed', 'owner_busy', 'secret_withheld', 'consent_off'];
// 나만 읽는 잠긴 값(user_sealed, app/core/sealed.mjs): 키 모양·종류·body 상한(글자 수)
// 키는 정해 둔 종류만: botmem:<방 번호>(내가 그 대화의 구성원일 때만 쓰기), style:mine(내 방식, 사람마다 하나)
const SEALED_KEY_RE = /^(botmem|style):([A-Za-z0-9_-]{1,64})$/;
const sealedKeyOk = (m) => m[1] === 'style' ? m[2] === 'mine' : /^[1-9][0-9]{0,15}$/.test(m[2]);
// 작업 공간(room_workspaces): 상태 값과 잠긴 보이기용 값의 상한(이름·브랜치·요약 3줄을 잠근 크기)
const WORKSPACE_STATES = ['idle', 'working', 'waiting'];
const WORKSPACE_SEALED_MAX = 16 * 1024;
const SEALED_BODY_MAX = 256 * 1024;
const SEALED_KEYS_MAX = 2000; // 사람마다 둘 수 있는 잠긴 값의 수
const SEALED_USER_BYTES_MAX = 16 * 1024 * 1024; // 사람마다 잠긴 값을 모두 더한 크기 상한
// 내 메모(memos, app/core/memos.mjs): 번호 모양·잠긴 글 상한(글자 수, 10,000자 메모를 잠가도 이보다 작음)·사람마다 수
const MEMO_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const MEMO_SEALED_MAX = 64 * 1024;
const MEMO_COUNT_MAX = 1000;
// 알림 종류마다 본문 문구(폰 알림)는 사전(push.*)에서 받는 사람의 언어로 만들어요. 시험: test/personalBot.test.js
// 종류 목록은 한국어 사전(push.*)의 키에서 와요(종류가 아닌 문구 키는 뺌).
const PUSH_NON_KINDS = new Set(['fallback', 'hidden', 'botOf', 'botNameless']);
const PUSH_KINDS = Object.keys(koPush).filter((k) => !PUSH_NON_KINDS.has(k));
// d 는 알림 자료(보낸 사람 from·봇이면 fromBot·서비스 봇이면 fromSvc). 게임 이름(gameName)은 종류로 찾은 한국어 이름이고, 다른 언어는 사전이 종류(gameType)로 찾아요.
// 단계 담당자 지목(stage_nominated)의 단계 이름은 기본 단계면 받는 사람의 언어로 그려요(앱의 stageLabel 과 같은 규칙).
function pushText(locale, kind, d) {
  const key = `push.${PUSH_KINDS.includes(kind) ? kind : 'fallback'}`;
  const tr = i18nFor(locale);
  if (kind === 'stage_nominated' && d.stageLabel) return tr.t(key, { ...d, stageLabel: stageLabel({ label: d.stageLabel }, (k, p) => tr.t(k, p)) });
  return tr.t(key, kind === 'game_turn' ? { ...d, gameName: gameName(d.gameType) } : d);
}
export const PUSH_TEXT = Object.fromEntries(PUSH_KINDS.map((kind) => [kind, (d) => pushText('ko', kind, d)]));

// 봇 이름 겹침을 볼 때의 모양: 유니코드 정규화, 공백 없앰, 소문자("배포 알림"·"배포알림"·"Deploy"·"deploy" 를 같은 이름으로 봄)
const botNameKey = (name) => String(name || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const safeEqual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// 올라온 공개 열쇠를 쓸 수 있는지 봅니다. 서버는 이 열쇠로 아무것도 풀지 않지만, 쓸 수 없는 열쇠가 계정에 남으면
// 다른 구성원의 앱이 그 사람용으로 열쇠를 잠그다 실패합니다. 그래서 가입·재설정 때 미리 거절합니다.
const X25519_SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const PROBE_KEY = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.alloc(32, 9)]), format: 'der', type: 'pkcs8' });
// X25519: 시험 삼아 한 번 계산해 봅니다. 차수가 낮은 점(0, 1 같은 값)은 계산이 실패합니다.
function usablePublicKey(text) {
  try {
    crypto.diffieHellman({ privateKey: PROBE_KEY, publicKey: crypto.createPublicKey({ key: Buffer.concat([X25519_SPKI, Buffer.from(text, 'base64url')]), format: 'der', type: 'spki' }) });
    return true;
  } catch {
    return false;
  }
}
// Ed25519: 차수가 낮은 점(과 그 다른 표기)은 아무나 맞는 서명을 만들 수 있어 받지 않습니다.
const WEAK_SIGN_KEYS = new Set([
  '0100000000000000000000000000000000000000000000000000000000000000', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  '0000000000000000000000000000000000000000000000000000000000000000', '0000000000000000000000000000000000000000000000000000000000000080',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  '0100000000000000000000000000000000000000000000000000000000000080', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
  'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
  'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
]);
const signKeyObject = (text) => {
  const raw = Buffer.from(text, 'base64url');
  if (raw.length !== 32 || WEAK_SIGN_KEYS.has(raw.toString('hex'))) throw new Error('weak');
  return crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI, raw]), format: 'der', type: 'spki' });
};
function usableSignKey(text) {
  try { signKeyObject(text); return true; } catch { return false; }
}
// 건넨 사람의 서명이 맞는지 봅니다(공개 서명 열쇠만으로 확인. 서버는 열쇠를 풀지 않습니다). 서명이 맞지 않는 열쇠를 받아 두면
// 받는 앱이 어차피 버리므로, 올릴 때 걸러 쓰레기 값으로 남을 방해하지 못하게 합니다. 믿을지 말지는 받는 앱이 다시 확인합니다.
function signedBy(signPublicKey, message, signature) {
  try {
    return crypto.verify(null, Buffer.from(message, 'utf8'), signKeyObject(signPublicKey), Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}
// 서명 대상 글(앱의 e2ee.mjs grantMessage 와 글자 하나까지 같아야 합니다).
const grantText = ({ kind, targetId, version, userId, publicKey, by, prev, proof, wrapped }) =>
  `${KEY_LABEL}/grant|${kind}:${targetId}|v${version}|to${userId}|${publicKey}|by${by}|prev${prev}|${proof}|${wrapped}`;
// 공개 채널의 채널 열쇠를 워크스페이스 열쇠로 잠근 줄의 서명 대상(앱의 grantMessage.shared 와 같음)
const openText = ({ roomId, version, spaceId, spaceKeyVersion, by, prev, proof, wrapped }) =>
  `${KEY_LABEL}/shared|room:${roomId}|v${version}|space:${spaceId}:v${spaceKeyVersion}|by${by}|prev${prev}|${proof}|${wrapped}`;
// 초대 링크의 서명 대상(앱의 inviteText 와 글자 하나까지 같아야 합니다)
const invitePassText = ({ serverId, kind, targetId, version, top, expiresAt, linkKey, boxKey, by, publicKey, signPublicKey }) =>
  `${KEY_LABEL}/invite-pass|server:${serverId}|${kind}:${targetId}|v${version}|top${top}|expires:${expiresAt}|link:${linkKey}|box:${boxKey}|by${by}|${publicKey}|${signPublicKey}`;
const inviteMadeText = (passText, known) => `${passText}|known:${crypto.createHash('sha256').update(known).digest('hex')}`;
const inviteUseText = ({ serverId, linkKey, userId, publicKey, signPublicKey }) => `${KEY_LABEL}/invite-use|server:${serverId}|link:${linkKey}|user:${userId}|${publicKey}|${signPublicKey}`;
const replacementProofText = ({ serverId, userId, publicKey, signPublicKey, expiresAt, requestId }) =>
  `${KEY_LABEL}/replacement|server:${serverId}|user:${userId}|public:${publicKey}|sign:${signPublicKey}|expires:${expiresAt}${requestId ? `|request:${requestId}` : ''}`;
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
// 구성원 역할: 예전 앱이 맞추지 못하는 기본 역할 표기('Design' 등)는 저장 이름(한국어)으로(stageRoles.mjs storedRole)
const cleanRole = (v) => storedRole(clean(v, LIMITS.role));
// 보이지 않는 글자(제어·서식 문자)를 sub 로 바꿉니다. 다만 그림 글자 사이를 잇는 ZWJ(👩‍💻)는 남깁니다(빼면 이모지가 둘로 쪼개짐).
// 이모지 이형 선택자(U+FE0E·FE0F)는 서식 문자가 아니라(Mn) 처음부터 남습니다. 글자 사이에 숨긴 ZWJ 는 그대로 뺍니다.
const HIDDEN_RE = /((?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic}))|[\p{Cc}\p{Cf}]/gu;
const stripHidden = (s, sub = '') => s.replace(HIDDEN_RE, (m, zwj) => zwj || sub);
// 표시 이름: 보이지 않는 글자를 빼고 공백을 하나로 줄입니다(눈으로 구분할 수 없는 이름으로 남을 흉내 내지 못하게).
// 길이에 맞춰 자른 뒤 끝에 걸린 반쪽(서로게이트)과 잇는 글자(ZWJ)를 뺍니다(자른 자리에 보이지 않는 글자가 남지 않게).
// 보이는 글자(그래핌) 단위로 자릅니다: 국기(지역 표시 글자 둘)·ZWJ 로 이은 이모지·서로게이트가 가운데에서 갈라지지 않게. 한도는 지금처럼 UTF-16 길이입니다.
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const cutVisible = (s, max) => {
  if (s.length <= max) return s.trim();
  let out = '';
  for (const { segment } of graphemes.segment(s)) { if (out.length + segment.length > max) break; out += segment; }
  // 첫 글자 하나가 한도보다 길면(결합 문자가 아주 많이 붙은 글자) 그 글자의 앞부분만 남깁니다(빈 값이 되지 않게).
  if (!out) out = s.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
  return out.trim();
};
// 보이는 글자가 하나도 남지 않으면(한글 채움 글자만 등, nameRule.mjs) 빈 이름이에요.
const cleanName = (v) => seenName(cutVisible(stripHidden(String(v ?? '').normalize('NFKC')).replace(/\s+/g, ' ').trim(), 30));
// 직함: 이름과 같은 규칙(보이지 않는 글자 빼기·공백 줄이기)
const cleanTitle = (v) => cutVisible(stripHidden(String(v ?? '')).replace(/\s+/g, ' ').trim(), 30);
// 기기 이름(로그인·소켓 인증의 device, 복구로 새 기기 로그인 요청의 device): 보이지 않는 글자(방향 표시·폭 없는 글자 포함)를 공백으로,
// 줄 구분 글자(U+2028·2029)를 포함한 공백을 하나로 줄이고 60자로 자릅니다.
const cleanDevice = (v) => cutVisible(stripHidden(typeof v === 'string' ? v : '', ' ').replace(/\s+/g, ' ').trim(), 60);
const normIp = (a) => String(a || '').replace(/^::ffff:/, '');
/**
 * 받기 주소의 IP 자리를 셀 묶음: IPv4 는 주소 하나, IPv6 는 앞 64비트(/64, 한 사람이 보통 받는 범위라 주소를 바꿔 가며 자리를 늘리지 못하게).
 * '2001:db8:1:2:aaaa::1' → '2001:db8:1:2::/64'
 */
export function ipGroup(ip) {
  const a = normIp(ip).toLowerCase().replace(/%.*$/, '');
  if (!a.includes(':')) return a || 'unknown';
  const [head, tail = ''] = a.split('::');
  const h = head ? head.split(':') : [];
  const t = a.includes('::') ? (tail ? tail.split(':') : []) : [];
  const parts = a.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return `${parts.slice(0, 4).map((x) => (x || '0').replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
/**
 * 같은 메일함으로 가는 주소를 한 칸으로 셀 때 쓰는 모양(받는 메일 주소 자체는 바꾸지 않음): + 뒤 꼬리표를 떼고,
 * gmail.com·googlemail.com 은 점도 뺍니다. 'A.b+x@googlemail.com' → 'ab@gmail.com'. 별칭을 바꿔 가며 한 사람에게 메일을 쌓지 못하게.
 */
export function mailboxOf(email) {
  const e = String(email || '').toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  let local = e.slice(0, at).replace(/\+.*$/, '');
  let domain = e.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local || e.slice(0, at)}@${domain}`;
}
// 주소(Host 헤더)로 받아 주는 모양: 이름이나 IP, 뒤에 포트. 그 밖의 글자가 있으면 거절합니다.
const HOST_RE = /^(?:[a-z0-9_](?:[a-z0-9_.-]*[a-z0-9_])?|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

// 남에게 보여 주는 사용자 정보. 계정 상태와 임시 비밀번호 여부는 본인과 관리자 화면에만 줍니다(selfUser).
// 프로필에서 화면에 함께 내보내는 값. 사진 자체는 크므로 판 번호만 싣고, 내용은 /api/users/:id/photo 로 따로 받습니다.
const PHOTO_MAX = 60000; // 사진 data URL 의 글자 수(앱이 96×96 으로 줄여 올립니다)
const PHOTO_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
// photo_v 는 사진을 바꾸거나 지울 때마다 오르고 되돌아가지 않습니다(앱이 판 번호로 사진을 기억하므로, 같은 번호가 다른 사진을 가리키면 안 됩니다).
// 사진이 없으면 photoV 를 0 으로 내보냅니다. 사진 열을 읽지 않는 조회는 has_photo 를 함께 읽습니다.
// faceV(profile_v)는 얼굴(사진·색·상태 메시지)이 바뀔 때마다 오르는 번호예요. 앱은 번호가 큰 쪽을 새 얼굴로 봐서, 기억해 둔 옛 줄이나 늦게 온 답이 새 얼굴을 덮지 않아요
// (photoV 0 만으로는 "아직 없음"과 "지움"을 가를 수 없음). 이 번호를 모르는 앱(1.0.97 까지)은 photoV 만 읽어요.
// 두 번호 모두 바꾼 때의 시각(ms)으로 올려요(nextFace): 서버를 백업으로 되돌려도 그 뒤에 바꾼 얼굴의 번호가 전에 나간 번호보다 커요.
// 임시 이름으로 보이는 자리에서는 사진도 숨겨요: photoV 를 0 으로 하고 masked 를 실어요(사진이 있는지도 알 수 없게). 회사 자리의 줄(personAt)은 진짜 사진과 함께
// 회사 밖에서 보이는 이름(outName)을 실어요. 앱은 사람마다 얼굴을 하나만 기억해서, 그 이름이 적힌 자리에서는 사진을 그리지 않아요(app/src/lib/profiles.js).
function profileOf(u) {
  const hasPhoto = u.has_photo !== undefined ? !!u.has_photo : !!u.photo, masked = isMasked(u);
  return { statusText: u.status_text || '', tone: Number.isInteger(u.tone) ? u.tone : null, photoV: hasPhoto && !masked ? u.photo_v || 0 : 0, faceV: u.profile_v,
    ...(masked ? { masked: true } : u.out_name ? { outName: u.out_name } : {}) };
}
/** 이 줄의 이름이 임시 이름인지. 사용자 줄 전체가 아닌 조회는 masked 를 함께 읽어요(MASKED) */
const isMasked = (u) => (u.masked !== undefined ? !!u.masked : !!u.alias && u.name === u.alias);
const MASKED = "(u.alias != '' AND u.name = u.alias) AS masked";
/** 본인과 사용자 관리 화면에서: 사진을 가리지 않은 줄 */
const unmasked = (u) => u && { ...u, masked: 0, out_name: isMasked(u) ? u.name : '' };
/** 얼굴을 그리는 값만(상태 메시지는 뺌): 멘션 명단·회사 구성원처럼 길거나 상태 메시지를 보이지 않는 목록에 */
const faceOf = (u) => { const { statusText, ...face } = profileOf(u); return face; };
// 옛 서비스 봇(예전 토큰 봇) 계정 줄은 옛 글의 글쓴이로만 남아요. 메일 칸은 자리 값이라 보내지 않고 bot 으로 표시해요(서비스 봇 v2 설계안 8.1).
// 숨김 표시(hidden)는 여기 싣지 않아요. 그 계정을 관리하는 사람에게만 server 의 hiddenMark 로 더해요.
// users.directory_hidden 은 두 표시를 더한 값이에요: HIDDEN_ADMIN(앱 관리자·회사 관리자가 숨김) + HIDDEN_SELF(본인이 숨김). 0 이 아니면 사람 목록에서 빠져요.
// 둘은 따로 켜고 꺼요(관리자가 다시 보이게 해도 본인이 숨긴 것은 남고, 본인은 관리자가 숨긴 것을 풀지 못해요).
const HIDDEN_ADMIN = 1;
const HIDDEN_SELF = 2;
// 이름·직함(users.name·title)은 본인이 공개 여부를 정한 "보이는 값"이라 그대로 내보내요. 본인이 적은 값(real_name·real_title)은 아래 realName·realTitle 로만 읽어요.
// 이메일은 받는 사람에 따라 달라서, 부르는 쪽이 정한 값(createRoomServer 의 emailFor)을 받아요. 주지 않으면 비워 둬요.
function publicUser(u, email = '') {
  return u && { id: u.id, email: u.bot_room ? '' : email, name: u.name, title: u.title || '', isAdmin: !!u.is_admin, ...profileOf(u), ...(u.bot_room ? { bot: true } : {}) };
}
// 본인이 적은 이름·직함: 본인, 사용자 관리(앱 관리자·그 회사의 관리자), 관리자용 기록·신고 관리·의견에서만 써요. alias 가 빈 줄(옛 서비스 봇·삭제된 계정)은 저장된 이름 그대로예요.
const realName = (u) => (u?.alias ? u.real_name : u?.name) || '';
const realTitle = (u) => (u?.alias ? u.real_title : u?.title) || '';
// 회사 자리에서 보이는 이름·직함의 SQL(사용자 줄의 별명은 u): 프로필을 공개했으면 적은 값, 비공개면 회사 밖과 같은 값
const PLACE_NAME = 'CASE WHEN u.profile_open = 1 THEN u.real_name ELSE u.name END';
const PLACE_TITLE = 'CASE WHEN u.profile_open = 1 THEN u.real_title ELSE u.title END';
const PLACE_MAIL = '(u.profile_open = 1 AND u.email LIKE';
// 회사 밖에서 보이는지(칸마다). 프로필 공개 스위치(profile_open)를 모르는 옛 앱에만 쓰여요
const showsOf = (u) => ({ name: !!u.show_name, title: !!u.show_title, email: !!u.show_email });
// 본인과 관리자 화면에 주는 회사 정보: domain(메일 도메인), orgAdmin(그 회사의 관리자), 승인 대기 때 누가 승인하는지(approvalBy 'app'·'org',
// 승인이 필요 없던 계정은 null), orgAdminCandidate(앱 관리자가 승인하면 회사 관리자가 되는 신청자)
function selfUserBase(u) {
  return u && {
    // name·title 은 다른 사람에게 보이는 값, realName·realTitle 은 본인이 적은 값, alias 는 이름이 비공개일 때 보이는 임시 이름, open 은 프로필 공개 스위치, shows 는 회사 밖에서 보이는지예요.
    ...publicUser(unmasked(u), u.email), realName: realName(u), realTitle: realTitle(u), alias: u.alias || '', open: !!u.profile_open, shows: showsOf(u), status: u.status, mustChange: !!u.must_change, moderationReports: true, userBlocks: true,
    domain: domainOf(u.email), orgAdmin: !!u.org_admin, orgRole: u.org_admin === 1 ? 'main' : u.org_admin === 2 ? 'sub' : null, orgAdminCandidate: !!u.org_admin_candidate, approvalBy: u.approval_by || null,
    // selfHidden: 내가 스스로 구성원 목록에서 숨었는지(PUT /api/me/directory-hidden). 관리자가 숨긴 것은 알리지 않아요(hiddenMark).
    selfHidden: !!(u.directory_hidden & HIDDEN_SELF),
    // companyOnly: 회사 전용 계정인지(전체 워크스페이스 구성원이 아니고 회사 워크스페이스 트리 안에서만 씀).
    companyOnly: !!u.org_only,
    // 이 서버가 아는 기능(앱이 새 경로를 쓸지 정함). personalBot: 사람의 봇 별칭(/api/me/bot)·대화별 남이 부르기·사용 기록(docs/features.md "봇")
    // sealed: 나만 읽는 잠긴 값(/api/me/sealed, 방 기억) · botPlatform: 봇 기본 플랫폼과 대화별 고정(PUT /api/me/bot { platform }, /api/me/bot/unpin)
    // botChain: 봇끼리 부르기(meta.botHop·[이어 하기]·[멈추기]·대화 설정 botChain)
    // workspaces: 작업 공간 있음·상태(GET/PUT/DELETE /api/rooms/:id/workspace, workspace.changed 알림)
    // selfHide: 나를 구성원 목록에서 숨기기(PUT /api/me/directory-hidden)
    // profilePrivacy: 이름·직함·이메일 공개 여부와 임시 이름(PATCH /api/me 의 shows·newAlias)
    // profileSwitch: 프로필 공개 스위치 하나(PATCH /api/me 의 open). 회사 계정은 켜도 회사 안에서만 보여요(companyAccount)
    // createSpaces: 회사 관리자가 아니어도 워크스페이스를 만들 수 있는 서버(POST /api/spaces). 회사 전용 계정은 관리하는 워크스페이스 아래에만 만들어서, 앱이 companyOnly 와 함께 봐요
    // agentFlag: 작업 공간 에이전트 규칙(구성원 줄의 agent 칸, 봇이 꺼진 사람의 흐름 참여, 봇 없는 결과·질문을 내 이름으로 asAi:false, 봇 글의 접은 원문 relay)
    features: { personalBot: true, sealed: true, memos: true, botPlatform: true, botChain: true, workspaces: true, flowStart: true, botHandoff: true, botAgain: true, botStop: true, selfHide: true, createSpaces: true, agentFlag: true, decisionReply: true, decisionReplyOutcome: true, stageAssignment: true, profilePrivacy: true, profileSwitch: true },
  };
}

// 봇끼리 대화를 멈춘 안내 줄의 글(저장 평문). 글쓴이의 이름이 바뀌면 내보낼 때 이 글도 다시 만들어요(rowMessage)
const botChainStopText = (name, repeated) => (repeated ? `같은 내용이 되풀이되어 ${name}님의 봇이 봇끼리 대화를 멈췄어요.` : `${name} 님이 봇끼리 대화를 멈췄어요.`); // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)

function storedMessage(m) {
  const meta = JSON.parse(m.meta || '{}');
  // 질문을 맡은 기기 번호와 기한 알림을 보냈는지는 서버 안에서만 씁니다.
  delete meta.claim;
  delete meta.claims;
  if (Array.isArray(meta.aiMentions)) {
    const raw = meta.aiMentionStates && typeof meta.aiMentionStates === 'object' ? meta.aiMentionStates : {};
    meta.aiMentionStates = Object.fromEntries(meta.aiMentions.map((id) => {
      const state = raw[String(id)];
      if (['working', 'review', 'waiting'].includes(state) && !(Date.now() - Date.parse(meta.aiMentionClaims?.[id]?.at) < CLAIM_MS)) return [id, 'pending'];
      // held: 봇끼리 이어 부르기 상한을 넘어 [이어 하기]를 기다림 · stopped: 봇끼리 대화를 멈춤
      // waiting: 주인의 확인(봇 승인 카드)을 기다림(2b)
      return [String(id), ['pending', 'working', 'review', 'waiting', 'answered', 'declined', 'failed', 'held', 'stopped'].includes(state) ? state : 'pending'];
    }));
  } else delete meta.aiMentionStates;
  delete meta.aiMentionClaims;
  delete meta.dueSent;
  delete meta.dueDone;
  // 글에 나오는 사람 번호는 rowMessage 가 이름과 함께 싣고 meta 에는 남기지 않아요
  const people = m.kind === 'system' ? null : meta.people;
  if (people) delete meta.people;
  // 넘기기 카드의 시도 표(3b 검토 G2)는 글쓴이(봇 주인)의 기기에만 보내요. 여기서는 늘 빼고, decorate·broadcastMessage 가 글쓴이에게만 다시 붙여요.
  if (meta.botHandoff && typeof meta.botHandoff === 'object' && 'token' in meta.botHandoff) {
    const { token: _token, ...rest } = meta.botHandoff;
    meta.botHandoff = rest;
  }
  return {
    ...(people && !m.deleted ? { people } : {}),
    id: m.id, roomId: m.room_id, kind: m.kind, authorId: m.author_id, authorName: m.author_name,
    ...(m.author_bot ? { authorBot: true } : {}), // 옛 서비스 봇(예전 토큰 봇)이 쓴 글: 화면이 글쓴이 옆에 "옛 서비스 봇"을 붙여요
    authorIsAi: !!m.author_is_ai, authorRole: m.author_role, targetUserId: m.target_user_id, targetName: m.target_name || null,
    // body 는 앱이 방 열쇠로 잠근 값이고 keyVersion 이 그 열쇠의 번호입니다(서버가 만든 안내 글은 평문이고 0).
    parentId: m.parent_id, threadId: m.thread_id || null, body: m.deleted ? '' : m.body, keyVersion: m.key_version || 0, deleted: !!m.deleted, editedAt: m.edited_at,
    meta: m.deleted ? {} : meta, createdAt: m.created_at,
    // 지운 글: 글쓴이의 앱이 지울 때 함께 올린 서명. 받는 앱이 글쓴이의 서명 열쇠로 확인한 뒤에만 자기 Mac 에 받아 둔 내용을 지웁니다
    // (서버가 "지움"으로만 표시한 글은 화면에서 지운 메시지로 보이지만, 각자의 Mac 에 받아 둔 내용은 남습니다).
    ...(m.deleted && m.delete_sig ? { deleteSig: m.delete_sig } : {}),
    // 내용의 판 번호(고칠 때마다 +1). 앱이 "이 판을 이 Mac 의 보관소에 넣었다"고 알릴 때 함께 보냅니다.
    bodyRev: m.body_rev || 0,
    // 받을 사람이 모두 받았거나 보관 기한이 지나 서버에서 내용을 지운 글(대화 내용은 각자의 Mac 에 남습니다. 서버에는 누가 언제 어떤 종류의 글을 썼는지만 남음).
    ...(!m.deleted && m.kind !== 'system' && m.body === '' ? { purged: true } : {}),
  };
}

// 질문을 받은 사람들의 번호. 여러 명에게 한 질문은 meta.targets 에, 한 사람에게 한 질문은 target_user_id 에 있습니다.
/** 질문의 한도 표시(limitedBy)에 그 사람을 넣거나 뺌 */
function setLimitedBy(meta, userId, on) {
  const ids = [...(meta.limitedBy || []).filter((id) => id !== userId), ...(on ? [userId] : [])];
  if (ids.length) meta.limitedBy = ids; else delete meta.limitedBy;
}
function targetIdsOf(row, meta = JSON.parse(row.meta || '{}')) {
  if (Array.isArray(meta.targets) && meta.targets.length) return meta.targets.map((t) => t.userId);
  return row.target_user_id ? [row.target_user_id] : [];
}
// 판정 요청·판정 글은 그 글이 가리키는 질문을 받을 수 있는 사람에게만 줍니다(질문이 그 사람이 들어오기 전의 글이면 주지 않음).
// 요청의 제목과 그 요청이 가리키는 답이, 받을 수 없는 질문·스레드의 내용을 옮기지 않게 합니다. a: 글의 별칭, floor: 그 사람의 시작점(SQL 식).
const linkedOk = (a, floor) => `NOT (${a}.kind IN ('decision_request', 'decision') AND COALESCE(json_extract(${a}.meta, '$.questionId'), 0) BETWEEN 1 AND ${floor})`;
const authorVisible = (a, viewer) => `NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.user_id = ${viewer} AND b.target_id = ${a}.author_id)`;
// 방 목록(GET /api/rooms) 조회. 방에 들어오기 전의 글(m.from_id 까지)은 안 읽은 수·열린 요청 수에 넣지 않습니다(그 글은 이 사람에게 주지 않음).
// mentions: 방 본문의 안 읽은 글 가운데 나를 부른 글(이름으로 부름·전체 언급) 수. 안 읽은 수와 같은 범위만 읽어 가볍습니다.
// 방 목록에는 내가 구성원인 방만 넣습니다(방은 초대받은 사람만 보고 들어옵니다).
// 측정(scripts/bench-rooms.mjs)과 시험(test/roomsQuery.test.js)이 고치기 전의 조회와 견줄 수 있게 내보냅니다.
// 스레드 안 읽은 수가 이 조회 시간의 거의 전부라(#18), 댓글만 담은 인덱스(messages_replies)를 thread_floor 뒤부터 읽게 "x.id > m.thread_floor" 를 따로 적었습니다
// (뒤의 MAX(...) 조건에 이미 들어 있는 조건이라 결과는 같습니다). 내가 그 스레드에 댓글을 달았는지는 messages_thread_authors 로 찾습니다.
// (SQL 안 설명) 목록 순서: 방 본문(스레드 답글 제외)의 안내 줄(system)이 아닌, 이 사람이 받을 수 있는 마지막 메시지 시각(들어오기 전 질문에 걸린 판정 글은 뺌). 링크·지침·설정·단계를 바꿔도(updated_at 이 바뀌어도) 순서는 그대로입니다(앱의 bumpsRoom 과 같은 규칙).
// 보관함은 보관한(바꾼) 시각순(하위 조회가 한 번만 돌게 나눠 씀)
// 방 목록 순서의 기준 activeAt: 이 사람이 받을 수 있는 방 본문의 안내 줄이 아닌 마지막 글의 시각(없으면 방을 만든 때).
// 방마다 적어 둔 마지막 글(rooms.latest_*, db.js migrateRoomLatest)이 이 사람에게 보이면 그 시각을 바로 쓰고(빠른 길),
// 그 글이 내가 차단한 사람의 글이거나 들어오기 전 질문에 걸린 판정이면 예전 하위 질의를 그대로 돌려요(예외 길). 그래서 값은 예전과 같아요.
const ROOM_ACTIVE_AT = `CASE WHEN r.latest_id = 0 THEN r.created_at
          WHEN NOT (r.latest_kind IN ('decision_request', 'decision') AND r.latest_qid BETWEEN 1 AND m.from_id)
            AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.user_id = m.user_id AND b.target_id = r.latest_author) THEN r.latest_at
          ELSE COALESCE((SELECT x.created_at FROM messages x WHERE x.room_id = r.id AND x.thread_id IS NULL AND ${authorVisible('x', 'm.user_id')} AND x.kind != 'system' AND ${linkedOk('x', 'm.from_id')} ORDER BY x.id DESC LIMIT 1), r.created_at) END`;
// 방마다의 안 읽은 수·열린 요청 수(아래 ROOMS_SQL 과 쪽 받기의 배지 계산이 같은 식을 써요). ? 는 보는 사람이에요.
const ROOM_OPEN_REQUESTS = `(SELECT COUNT(*) FROM messages x WHERE x.room_id = r.id AND x.kind = 'decision_request' AND x.target_user_id = ?
           AND m.user_id IS NOT NULL AND x.id > m.from_id AND ${authorVisible('x', 'm.user_id')} AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.request_id = x.id))`;
const ROOM_UNREAD = `(SELECT COUNT(*) FROM messages x WHERE x.room_id = r.id AND m.user_id IS NOT NULL AND x.thread_id IS NULL AND x.id > MAX(m.last_read_id, m.from_id)
           AND x.author_id != ? AND x.deleted = 0 AND x.kind NOT IN ('decision', 'system') AND ${linkedOk('x', 'm.from_id')} AND ${authorVisible('x', 'm.user_id')})`;
const ROOM_THREAD_UNREAD = `(SELECT COUNT(*) FROM messages x LEFT JOIN thread_reads tr ON tr.user_id = m.user_id AND tr.thread_id = x.thread_id
           WHERE x.room_id = r.id AND m.user_id IS NOT NULL AND x.thread_id IS NOT NULL AND x.deleted = 0 AND x.author_id != m.user_id
             AND x.id > m.thread_floor AND x.id > MAX(COALESCE(tr.last_read_id, 0), m.thread_floor) AND x.thread_id > m.from_id AND ${authorVisible('x', 'm.user_id')}
             AND (EXISTS (SELECT 1 FROM messages t WHERE (t.id = x.thread_id OR (t.thread_id = x.thread_id AND t.deleted = 0)) AND t.author_id = m.user_id)
               OR EXISTS (SELECT 1 FROM json_each(x.meta, '$.mentions') j WHERE j.value = m.user_id)
               OR json_extract(x.meta, '$.mentionAll') = 1))`;
const ROOM_MENTIONS = `(SELECT COUNT(*) FROM messages x WHERE x.room_id = r.id AND m.user_id IS NOT NULL AND x.thread_id IS NULL AND x.id > MAX(m.last_read_id, m.from_id)
           AND x.author_id != m.user_id AND x.deleted = 0 AND x.kind NOT IN ('decision', 'system') AND ${linkedOk('x', 'm.from_id')}
           AND ${authorVisible('x', 'm.user_id')} AND (EXISTS (SELECT 1 FROM json_each(x.meta, '$.mentions') j WHERE j.value = m.user_id) OR json_extract(x.meta, '$.mentionAll') = 1))`;
const ROOM_COLUMNS = `r.*, m.role AS my_role, m.ai AS my_ai, m.ai_chosen AS my_ai_chosen, m.agent AS my_agent, m.last_read_id, m.from_id AS my_from_id, COALESCE(p.favorite, 0) AS favorite, COALESCE(p.muted, 0) AS muted, COALESCE(p.mute_off, 0) AS mute_off,
        (SELECT COUNT(*) FROM members x WHERE x.room_id = r.id AND (r.kind != 'dm' OR ${inRoomSpace('x', 'r')})) AS member_count,
        ${ROOM_OPEN_REQUESTS} AS open_requests,
        ${ROOM_UNREAD} AS unread,
        ${ROOM_MENTIONS} AS mentions,
        ${ROOM_THREAD_UNREAD} AS thread_unread,
        (SELECT x.id FROM messages x WHERE x.room_id = r.id ORDER BY x.id DESC LIMIT 1) AS last_id,
        ${ROOM_ACTIVE_AT} AS active_at`;
// 바깥 반복은 내 구성원 줄(members_user)이에요. 예전에는 rooms_space 로 내 공간의 모든 방을 훑고 구성원 줄을 붙였어요(결과는 같음: 예전에도 m.user_id IS NOT NULL 인 줄만 남김).
// CROSS JOIN 은 SQLite 가 바깥 반복을 members 로 고정하게 하는 쓰임이에요(결과는 JOIN 과 같아요).
const ROOM_FROM = `FROM members m CROSS JOIN rooms r ON r.id = m.room_id
        LEFT JOIN room_prefs p ON p.room_id = r.id AND p.user_id = ?
      WHERE m.user_id = ?
        AND r.space_id IN (SELECT sm.space_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.user_id = ? AND s.deleted_at IS NULL)
        AND r.archived = ?`;
const ROOM_ORDER = `ORDER BY CASE WHEN r.archived = 1 THEN r.updated_at END DESC, active_at DESC, r.id DESC`;
export const ROOMS_SQL = `SELECT ${ROOM_COLUMNS}
      ${ROOM_FROM}
      ${ROOM_ORDER}`;
// 위와 같은 줄을 방 번호(JSON 배열, 마지막 ?)로 골라 읽어요(쪽 받기의 둘째 단계와 ids=). 순서는 부르는 쪽이 맞춰요.
export const ROOMS_BY_IDS_SQL = `SELECT ${ROOM_COLUMNS}
      ${ROOM_FROM}
        AND r.id IN (SELECT value FROM json_each(?))`;
// 쪽 받기의 첫 단계: 무거운 값(구성원 수·마지막 글) 없이 정렬 키와 배지·첫 쪽에 함께 실을 방을 고르는 값만 읽어요.
// 멘션 수는 폰 채널 탭의 빨간 숫자(counts.mentions)에 써요. 안 읽은 글 범위만 읽어 가벼워요.
const ROOM_STATS_COLUMNS = `r.id, r.kind, r.space_id, r.archived, r.updated_at, COALESCE(p.favorite, 0) AS favorite, COALESCE(p.muted, 0) AS muted,
        ${ROOM_OPEN_REQUESTS} AS open_requests, ${ROOM_UNREAD} AS unread, ${ROOM_THREAD_UNREAD} AS thread_unread, ${ROOM_MENTIONS} AS mentions, ${ROOM_ACTIVE_AT} AS active_at`;
export const ROOM_STATS_SQL = `SELECT ${ROOM_STATS_COLUMNS}
      ${ROOM_FROM}
      ${ROOM_ORDER}`;
// 다음 쪽: 커서 뒤의 정렬 키만 읽어요(?: 보는 사람 셋, 보관 여부, 커서 키…, 개수). 보통 목록은 (activeAt, id), 보관함은 (updated_at, activeAt, id) 내림차순이에요.
// MATERIALIZED: activeAt 식을 방마다 한 번만 계산해요(펼치면 거르기와 정렬에서 두 번 계산해요).
const ROOM_KEYS = (archived) => `WITH k AS MATERIALIZED (SELECT r.id, r.updated_at, ${ROOM_ACTIVE_AT} AS active_at
        FROM members m CROSS JOIN rooms r ON r.id = m.room_id
        WHERE m.user_id = ?
          AND r.space_id IN (SELECT sm.space_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.user_id = ? AND s.deleted_at IS NULL)
          AND r.archived = ?)
      SELECT * FROM k WHERE ${archived ? seekSql(['updated_at', 'active_at', 'id'], 'desc') : seekSql(['active_at', 'id'], 'desc')}
      ORDER BY ${archived ? 'updated_at DESC, ' : ''}active_at DESC, id DESC LIMIT ?`;
export const ROOM_KEYS_SQL = ROOM_KEYS(false);
export const ROOM_KEYS_ARCHIVED_SQL = ROOM_KEYS(true);
// 스레드마다 이 사람이 안 읽은 댓글 수(decorate 의 thread.unread)를 한 번에 셉니다. ?1: [[원글 번호, 이 번호 뒤부터 셈, 따라가는지(1·0)], ...], ?2: 보는 사람.
// 원글을 썼거나 댓글을 단 사람(따라가는 사람)은 모든 새 댓글을, 그 밖의 사람은 자기를 부른 댓글만 셉니다. 스레드마다 SQL 3개를 부르던 것을 묶었어요(결과는 같음).
export const THREAD_UNREAD_SQL = `SELECT json_extract(w.value, '$[0]') AS thread_id,
        (SELECT COUNT(*) FROM messages x WHERE x.thread_id = json_extract(w.value, '$[0]') AND x.deleted = 0 AND x.author_id != ?2 AND x.id > json_extract(w.value, '$[1]')
          AND ${authorVisible('x', '?2')} AND (json_extract(w.value, '$[2]') = 1 OR EXISTS (SELECT 1 FROM json_each(x.meta, '$.mentions') j WHERE j.value = ?2) OR json_extract(x.meta, '$.mentionAll') = 1)) AS n
      FROM json_each(?1) w`;
// 방의 글 한 쪽(앞쪽·뒤쪽). `+m.thread_id` 의 + 는 "이 조건으로 색인을 고르지 않기"예요: 없으면 SQLite 가 messages_thread(thread_id, id)를 골라
// 스레드가 아닌 글을 서버 전체에서 거꾸로 훑어, 글이 적은 방일수록 모든 글 수에 비례해 느려져요(PF-07, 시험 test/messagesQuery.test.js).
const MESSAGES_SQL = (range, order) => `SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, t.name AS target_name FROM messages m
  JOIN users u ON u.id = m.author_id LEFT JOIN users t ON t.id = m.target_user_id
  WHERE m.room_id = ?1 AND +m.thread_id IS NULL AND ${range} AND m.id > ?3 AND ${linkedOk('m', '?3')} ORDER BY m.id${order} LIMIT ?4`;
export const MESSAGES_PAGE_SQL = MESSAGES_SQL('m.id < ?2', ' DESC');
export const MESSAGES_AFTER_SQL = MESSAGES_SQL('m.id > ?2', '');
// 방 목록 줄마다의 마지막 글(미리보기, 잠긴 채로)을 한 번에 골라요. ?1: [[방 번호, 그 사람의 시작점(from_id)], ...], ?2: 보는 사람.
// 방마다: 시작점 뒤의, 지우지 않은 방 본문 글(스레드 댓글 제외) 가운데 보이는 종류의 가장 마지막 글. 들어오기 전 질문에 걸린 판정 글과 내가 차단한 사람의 글은 뺍니다.
export const LAST_MESSAGES_SQL = `SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, (SELECT pb.alias FROM personal_bots pb WHERE pb.user_id = m.author_id) AS author_bot_alias
      FROM json_each(?1) w JOIN messages m ON m.id = (SELECT x.id FROM messages x WHERE x.room_id = json_extract(w.value, '$[0]') AND x.id > json_extract(w.value, '$[1]') AND x.deleted = 0 AND x.thread_id IS NULL
          AND x.kind IN ('chat','question','ai_draft','ai_note','decision') AND ${linkedOk('x', "json_extract(w.value, '$[1]')")} AND ${authorVisible('x', '?2')} ORDER BY x.id DESC LIMIT 1)
        JOIN users u ON u.id = m.author_id`;
// 새 답글이 있는 내 스레드(알림 목록, GET /api/my-threads/unread): 방 목록의 thread_unread 와 같은 조건(원글·답글을 내가 썼거나 답글이 나를 부름, 아직 읽지 않은 남의 답글).
// 일의 양을 묶어요: 최근 답글(?2: 이 번호보다 뒤의 글, 서버 전체 마지막 글 번호 - UNREAD_THREADS_WINDOW)만 읽어요. 그보다 오래된 안 읽은 답글은 방 목록의 숫자로만 남아요.
// 댓글만 담은 인덱스(messages_replies: room_id, id)를 방마다 범위로 읽게 "x.id > ?2" 와 thread_floor 조건을 따로 적었어요. 측정: scripts/bench-rooms.mjs
export const UNREAD_THREADS_WINDOW = 50000;
export const UNREAD_THREADS_SQL = `SELECT x.room_id AS roomId, x.thread_id AS threadId, COUNT(*) AS unread, MAX(x.id) AS lastId, MAX(x.created_at) AS lastAt
      FROM members m JOIN rooms r ON r.id = m.room_id JOIN messages x ON x.room_id = m.room_id AND x.thread_id IS NOT NULL
        LEFT JOIN thread_reads tr ON tr.user_id = m.user_id AND tr.thread_id = x.thread_id
      WHERE m.user_id = ?1 AND r.archived = 0 AND x.id > ?2 AND x.id > m.thread_floor AND x.deleted = 0 AND x.author_id != m.user_id
        AND x.id > MAX(COALESCE(tr.last_read_id, 0), m.thread_floor) AND x.thread_id > m.from_id AND ${authorVisible('x', 'm.user_id')}
        AND r.space_id IN (SELECT sm.space_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.user_id = ?1 AND s.deleted_at IS NULL)
        AND (EXISTS (SELECT 1 FROM messages t WHERE (t.id = x.thread_id OR (t.thread_id = x.thread_id AND t.deleted = 0)) AND t.author_id = m.user_id)
          OR EXISTS (SELECT 1 FROM json_each(x.meta, '$.mentions') j WHERE j.value = m.user_id)
          OR json_extract(x.meta, '$.mentionAll') = 1)
      GROUP BY x.room_id, x.thread_id ORDER BY lastId DESC LIMIT 50`;
// 내가 낀 스레드 모두(왼쪽 [스레드] 목록, GET /api/my-threads): 원글이나 답글을 내가 썼거나 원글·답글이 나를 부른 스레드를 마지막 답글이 최근인 차례로.
// 줄은 그 스레드의 "마지막으로 볼 수 있는 답글"이에요(지운 답글·차단한 사람의 답글은 세지 않아요). 그래서 커서는 그 답글 번호 하나면 되고, 한 스레드가 두 쪽에 나오지 않아요.
// 들어오기 전의 원글(from_id)·보관한 채널·나간 채널·지운 워크스페이스는 새 답글 목록(UNREAD_THREADS_SQL)과 같은 조건으로 빠져요.
const callsMe = (a) => `${a}.deleted = 0 AND ${authorVisible(a, '?1')} AND (EXISTS (SELECT 1 FROM json_each(${a}.meta, '$.mentions') j WHERE j.value = ?1) OR json_extract(${a}.meta, '$.mentionAll') = 1)`;
const MY_THREAD = (id) => `(EXISTS (SELECT 1 FROM messages t WHERE t.id = ${id} AND (t.author_id = ?1 OR (${callsMe('t')})))
          OR EXISTS (SELECT 1 FROM messages t WHERE t.thread_id = ${id} AND t.author_id = ?1 AND t.deleted = 0)
          OR EXISTS (SELECT 1 FROM messages t WHERE t.thread_id = ${id} AND ${callsMe('t')}))`;
const MY_LIVE_ROOMS = `m.user_id = ?1 AND r.archived = 0
        AND r.space_id IN (SELECT sm.space_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.user_id = ?1 AND s.deleted_at IS NULL)`;
// 바로 찾기: 낀 스레드를 적어 둔 표(thread_people, db.js)에서 후보를 꺼내 마지막 답글 차례로 늘어놓고(MY_THREADS_DIRECT_SQL), 앞에서부터 한 쪽이 찰 때까지만 확인해요(MY_THREAD_CHECK_SQL).
// 표에는 지금은 아닌 것(지운 답글, 고쳐서 뺀 멘션)도 남아 있어 MY_THREAD 로 다시 봐요. 확인은 그 스레드의 답글을 모두 읽을 수도 있어, 후보 모두를 확인하면 서버를 오래 잡아요.
// 늘어놓기는 답글 수가 아니라 이 사람의 스레드 수에 비례해요. ?1: 보는 사람, ?2: 이 답글 번호보다 앞(확인은 그 답글 번호).
const MY_CANDIDATES = `FROM members m CROSS JOIN rooms r ON r.id = m.room_id CROSS JOIN thread_people p ON p.room_id = m.room_id AND p.user_id IN (0, m.user_id)
      WHERE ${MY_LIVE_ROOMS} AND p.thread_id > m.from_id`;
export const MY_THREADS_COUNT_SQL = `SELECT COUNT(*) AS n FROM (SELECT 1 ${MY_CANDIDATES} LIMIT ?2)`;
export const MY_THREADS_DIRECT_SQL = `WITH mine AS MATERIALIZED (SELECT DISTINCT p.thread_id ${MY_CANDIDATES}),
      last AS MATERIALIZED (SELECT (SELECT y.id FROM messages y WHERE y.thread_id = mine.thread_id AND y.deleted = 0 AND ${authorVisible('y', '?1')} ORDER BY y.id DESC LIMIT 1) AS id FROM mine)
      SELECT id FROM last WHERE id < ?2 ORDER BY id DESC`;
export const MY_THREAD_CHECK_SQL = `SELECT x.room_id AS roomId, x.thread_id AS threadId, x.id AS lastId, x.created_at AS lastAt
      FROM messages x WHERE x.id = ?2 AND ${MY_THREAD('x.thread_id')}`;
// 훑기: 낀 스레드가 아주 많은 사람은 하나씩 확인하는 것보다 최근 답글부터 훑는 것이 빨라요(곧 한 쪽이 차요).
// ?1: 보는 사람, ?2·?3: 답글 번호의 범위(양 끝은 빼고), ?4: 몇 줄. 답글만 담은 인덱스(messages_replies)를 방마다 그 범위만 읽어요(CROSS JOIN 은 이 차례를 지키게).
export const MY_THREADS_SQL = `SELECT x.room_id AS roomId, x.thread_id AS threadId, x.id AS lastId, x.created_at AS lastAt
      FROM members m CROSS JOIN rooms r ON r.id = m.room_id CROSS JOIN messages x ON x.room_id = m.room_id AND x.thread_id IS NOT NULL
      WHERE ${MY_LIVE_ROOMS}
        AND x.id > ?2 AND x.id < ?3 AND x.deleted = 0 AND x.thread_id > m.from_id AND ${authorVisible('x', '?1')}
        AND EXISTS (SELECT 1 FROM thread_people p WHERE p.room_id = x.room_id AND p.user_id IN (0, ?1) AND p.thread_id = x.thread_id)
        AND NOT EXISTS (SELECT 1 FROM messages y WHERE y.thread_id = x.thread_id AND y.id > x.id AND y.deleted = 0 AND ${authorVisible('y', '?1')})
        AND ${MY_THREAD('x.thread_id')}
      ORDER BY x.id DESC LIMIT ?4`;
export const MY_THREADS_DIRECT_MAX = 3000; // 후보가 이보다 많으면 훑어요
const MY_THREADS_BUDGET_MS = 15; // 한 요청이 찾는 데 쓰는 시간. 다 쓰면 모은 만큼만 주고 next 로 이어 받게 해요(요청 하나가 서버를 오래 잡지 않게)
const SCAN_SPAN = 4000; // 한 번에 읽는 글 번호의 폭. 넓히지 않아요: 답글이 없는 구간에서 넓힌 채 답글이 빽빽한 구간에 들어가면 한 번의 읽기가 서버를 오래 잡아요
/**
 * 훑기로 한 쪽을 모아요. read(앞 끝, 뒤 끝, 몇 줄) 은 MY_THREADS_SQL.
 * → { rows, next: 이어 받을 before 또는 null(끝) }. next 가 있어도 rows 가 비어 있을 수 있어요.
 */
export function scanMyThreads(read, { before, limit, budgetMs = MY_THREADS_BUDGET_MS, clock = () => performance.now() }) {
  const rows = [];
  const until = clock() + budgetMs;
  let top = before;
  while (top > 1) {
    const low = Math.max(0, top - 1 - SCAN_SPAN);
    rows.push(...read(low, top, limit - rows.length));
    if (rows.length >= limit) return { rows, next: rows.at(-1).lastId };
    top = low + 1;
    if (clock() >= until) break;
  }
  return { rows, next: top > 1 ? top : null };
}
/** 바로 찾기로 한 쪽을 모아요. ids: 후보의 마지막 답글 번호(최근 차례), check(번호): 지금도 낀 스레드면 그 줄. 하나는 꼭 확인해 늘 앞으로 가요. → scanMyThreads 와 같음 */
function pickMyThreads(ids, check, { limit, budgetMs = MY_THREADS_BUDGET_MS, clock = () => performance.now() }) {
  const rows = [];
  const until = clock() + budgetMs;
  for (const [i, id] of ids.entries()) {
    const row = check(id);
    if (row) rows.push(row);
    if (i < ids.length - 1 && (rows.length >= limit || clock() >= until)) return { rows, next: id };
  }
  return { rows, next: null };
}
export const myThreadsQueries = (db) => ({ count: db.prepare(MY_THREADS_COUNT_SQL), direct: db.prepare(MY_THREADS_DIRECT_SQL), check: db.prepare(MY_THREAD_CHECK_SQL), scan: db.prepare(MY_THREADS_SQL) });
/** 한 쪽: 후보가 적으면 바로 찾고, 많으면 훑어요. 두 길의 줄과 차례는 같고(시험 test/myThreads.test.js), 어느 쪽이든 줄이 모자란데 next 가 있을 수 있어요(시간을 다 씀). */
export function pageMyThreads(q, user, { max = MY_THREADS_DIRECT_MAX, ...page }) {
  if (q.count.get(user, max + 1).n > max) return scanMyThreads((low, top, n) => q.scan.all(user, low, top, n), page);
  return pickMyThreads(q.direct.all(user, page.before).map((x) => x.id), (id) => q.check.get(user, id), page);
}
// 이 사람($me)이 받은 질문 가운데 아직 답하지 않은 것을 고르는 조건(질문은 m). 답은 그 사람의 AI 초안이나 직접 단 댓글·답장입니다.
const PENDING_FOR_ME = `(m.target_user_id = $me OR EXISTS (SELECT 1 FROM json_each(m.meta, '$.targets') j WHERE json_extract(j.value, '$.userId') = $me))
        AND json_extract(m.meta, '$.closed') IS NULL
        AND NOT EXISTS (SELECT 1 FROM json_each(m.meta, '$.closedBy') j WHERE j.value = $me)
        AND NOT (json_extract(m.meta, '$.consult') IS NOT NULL AND EXISTS (SELECT 1 FROM messages rq JOIN decisions cd ON cd.request_id = rq.id
          WHERE rq.room_id = m.room_id AND rq.kind = 'decision_request' AND json_extract(rq.meta, '$.questionId') = m.id AND cd.outcome != 'superseded'))
        AND NOT EXISTS (SELECT 1 FROM messages d WHERE d.parent_id = m.id AND d.kind = 'ai_draft' AND d.deleted = 0 AND d.author_id = $me)
        AND (json_extract(m.meta, '$.consult') IS NOT NULL OR NOT EXISTS (SELECT 1 FROM messages c WHERE c.room_id = m.room_id AND c.author_id = $me AND c.kind = 'chat' AND c.deleted = 0
                        AND (json_extract(c.meta, '$.replyTo') = m.id OR c.thread_id = m.id)))`;
// 내가 지금 볼 수 있고 참여 중인, 보관되지 않은 방의 글만 고르는 이음(글은 m).
// 방에 들어오기 전의 글(me.from_id 까지)은 고르지 않습니다.
const MY_ROOMS = `JOIN rooms r ON r.id = m.room_id JOIN spaces s ON s.id = r.space_id
        JOIN members me ON me.room_id = r.id AND me.user_id = $me AND m.id > me.from_id
        JOIN space_members sm ON sm.space_id = r.space_id AND sm.user_id = $me`;

// 화면의 sortTurn과 같은 순서로 받은 질문·판정을 고른 뒤 각 목록의 상한을 적용합니다.
const RECEIVED_TURN_ORDER = `due_at ASC NULLS LAST, CASE WHEN due_at IS NULL THEN m.created_at END, m.id`;

// 서버가 내용을 갖고 있는 글(글은 m): 서버가 만든 안내 글과 지운 글, 내용이 비어 있는 옛 글은 뺍니다.
const HELD = `m.kind != 'system' AND m.deleted = 0 AND m.body != ''`;

// 앱이 방 열쇠로 잠가 올린 값인지 봅니다. 서버는 풀 수 없으므로 모양과 크기만 확인합니다.
function sealedValue(v, max = SEALED_SMALL_MAX) {
  if (typeof v !== 'string' || !SEALED_RE.test(v)) throw new HttpError(400, 'not_sealed', 'errors.not_sealed');
  if (v.length > max) throw new HttpError(400, 'too_long', 'errors.too_long');
  return v;
}

// 공식 사이트를 낼지(createRoomServer 의 officialSite, ROOM_OFFICIAL_SITE)
const OFFICIAL_SITE_MODES = ['auto', 'on', 'off'];

// trustProxy: 앞에 둔 프록시 수(0 이면 X-Forwarded-* 를 보지 않음, true 는 1). trustedProxies: 프록시의 접속 주소 목록(기본은 이 서버 자신).
// publicUrl: 설치 안내·스크립트에 넣을 주소. allowedHosts: 받아 줄 Host 목록(비우면 검사하지 않음). tls: { cert, key } 파일 경로(주면 HTTPS 로 뜸).
// backupDir: 매일 DB 를 복사해 둘 폴더(주지 않으면 DB 옆의 backups, '' 이면 끔). limits: 아래 LIM 의 값을 바꿀 때(시험용).
// requestLog: 요청 로그를 남기는 범위 — 'errors'(5xx·느린 요청만, 기본), 'changes'(+ 바꾸는 요청과 4xx), 'all'(모두). slowMs: 느린 요청의 기준.
// watchMs·watchFails: DB 쓰기 확인을 이 간격으로 해서 연달아 이만큼 실패하면 onFatal(이유)을 부릅니다(운영에서는 프로세스를 끝내 컨테이너가 다시 띄움).
// feedbackKeepDays: 끝낸 개선 요청의 첨부를 남겨 두는 날 수(0 이면 지우지 않음).
// officialSite: 공식 사이트(소개·문서·정책 페이지)를 낼지 — 'auto'(요청 Host 가 공식 주소일 때만, 기본), 'on'(늘), 'off'(안 냄). 운영 설정은 ROOM_OFFICIAL_SITE.
export function createRoomServer({
  dbPath = ':memory:', allowedDomain = '', rateLimit = true, trustProxy = 0, trustedProxies = null, publicUrl = '', allowedHosts = null, tls = null,
  downloadDir = '', filesDir = '', dueCheckMs = 60e3, walRetryMs = 3 * 60e3, sessionCheckMs = 30e3, authWaitMs = 5000, limits = {}, backupDir, backupKeep = 14,
  gitlab = null, github = null, gitlabTickMs = 60e3, clock = Date.now,
  requestLog = 'errors', slowMs = 1000, watchMs = 30e3, watchFails = 5, onFatal = null, feedbackKeepDays = 90, purgeEmptyRooms = true, sweepLeftovers = true,
  publicMode = false, accountDeletionEnabled = false, accountRecoveryEnabled = false, supportEmail = '', reportKeepDays = REPORT_KEEP_DAYS,
  officialSite = 'auto',
  // healthToken: 외부 감시가 /api/health 의 운영 상태 코드(problems)를 받을 때 X-Ohabout-Health-Token 머리로 보내는 값(ROOM_HEALTH_TOKEN). 비우면 컨테이너 안 확인만 받아요.
  healthToken = '',
  krRanges, // 시험용: 한국 IP 범위를 직접 넘겨요(비우면 kr-ranges.json, null 이면 IP 판단 없음)
  // signupCode: 가입할 때 메일 인증번호를 받을지(운영 설정은 SIGNUP_CODE, 코드로 띄우면 기본 꺼짐). mailer: 인증번호를 보내는 곳(createMailer, 시험은 가짜).
  // publicEmailDomains: 공개 메일 도메인에 더할 것(PUBLIC_EMAIL_DOMAINS).
  // openerLeadsOrg: 서버를 처음 연 사람(첫 계정)이 자기 회사의 대표 관리자도 되는지. 실제로 켜는 서버(serverOptions)는 늘 켜요(소유자 결정 56). 코드로 띄우는 시험·견본은 역할을 나눠 보려고 꺼 둬요.
  signupCode = false, mailer = null, publicEmailDomains = [], onBootstrapCode = null, openerLeadsOrg = false,
  // presenceAwayMs: 접속 안 함 알림을 미루는 시간(잠깐 오가는 것은 알리지 않음, 시험은 0 으로 바로). presencePerMin: 한 사람의 접속 알림 1분 상한.
  // appOrigins: 받을 폰 앱 출처(APP_ORIGINS). push: 폰 알림 발송부 { ios, android }(createPushSenders, 시험은 가짜). 둘 다 없으면 폰 알림은 꺼짐.
  // pushRetryMs: 보내기 실패를 다시 시도하는 간격들. pushDeferMs: Mac 을 쓰는 중인 사람의 폰 알림을 미루는 시간.
  // badgeGapMs: 읽음으로 바뀐 앱 아이콘 배지를 한 사람에게 보내는 최소 간격(그사이 바뀐 것은 모아 마지막 값 하나만 보냄).
  // presenceBatchMs: 묶음을 받겠다고 알린 앱(인증의 presenceBatch)에 접속 알림을 모아 보내는 간격(설계 H3b, 0 이면 묶지 않음).
  // presenceFlushMax: 묶음을 내보낼 때 한 차례에 담는 사람 수(나머지는 다음 차례에 이어서, 시험은 작게 줄여 나눠 보내는 길을 봐요).
  appOrigins = DEFAULT_APP_ORIGINS, presenceAwayMs = 3000, presencePerMin = 6, presenceBatchMs = 1000, presenceFlushMax = 100, push = null, pushRetryMs = [5e3, 30e3, 120e3], pushDeferMs = 120e3, badgeGapMs = 2e3,
  // serviceBots: 서비스 봇 v2(server/src/svcBots.js) 기능 표지(운영 설정 ROOM_SERVICE_BOTS, 기본 꺼짐). svcTickMs: 대기열 정리 간격.
  // svcPushKinds: 폰 푸시로도 보낼 서비스 봇 알림(위 SVC_PUSH_KINDS). Mac 알림(소켓)은 이 값과 관계없이 그대로 가요.
  // svcAskPushMs: 봇이 확인을 기다린 지 이만큼 지나도 그대로일 때만 폰에 알려요(보고 있다가 바로 답한 것은 알리지 않음, Mac 의 agentPush.mjs 와 같은 5초)
  serviceBots = false, svcTickMs = 30e3, svcPushKinds = SVC_PUSH_KINDS, svcAskPushMs = 5e3,
  // 로그인 없는 받기 주소(/hooks/…)의 서비스 거부 막기(보안 검토 7번): IP 마다 동시에 받는 수, 본문을 다 받는 시간(넘으면 연결을 끊음)
  svcHookPerIp = 4, svcHookBodyMs = 10e3,
  // svcConnectors: 서비스 봇 외부 연결 바탕(svcConnect.js, 운영 ROOM_SVC_CONNECTORS, 기본 꺼짐. serviceBots 도 켜져 있어야 해요).
  // svcProviders: 꽂을 공급자 모듈(GitHub·GitLab·Jira·Slack PR 이 더함). svcKeyRotate: 이 값이 지난번과 다르면 켤 때 서버 보관 열쇠를 한 번 바꿔요(ROOM_SVC_KEY_ROTATE).
  // svcFetch: 공개 주소 확인에 쓰는 fetch(시험용).
  svcConnectors = false, svcProviders = [], svcKeyRotate = '', svcFetch = globalThis.fetch,
  // flowWaits: the flow advance waits { waitMs, openMs, graceMs, firstMs } passed to advanceState. Only the flow simulator's server (started in
  // code) sets short values (app/electron/simHooks.mjs FLOW_FAST_SERVER). Empty keeps the defaults.
  flowWaits = {},
  // privateProfiles: 회사 밖에서 이름·직함·이메일·사진을 가릴지(기본 켜짐). 끄는 것은 시험·촬영·견본 서버뿐이에요(db.js privateProfilesByDefault).
  privateProfiles = privateProfilesByDefault(),
} = {}) {
  // 본인 정보에 이 서버가 켠 기능을 더해요(서비스 봇은 표지를 켠 서버만 features.serviceBots).
  const selfUser = (u) => {
    const out = selfUserBase(u);
    // 회사 관리자 후보는 저장된 값(org_admin_candidate) 대신 지금 상태로 계산해요(승인 때의 firstApproval 과 같은 조건, isOrgCandidate).
    if (out) out.orgAdminCandidate = isOrgCandidate(u);
    // companyPlace: 회사 사람이거나 회사 워크스페이스에 들어 있는지
    if (out) out.companyPlace = companyMember(u);
    // companyAccount: 회사 메일의 계정인지. 프로필을 공개해도 회사 밖에서는 늘 임시 이름이에요
    if (out) out.companyAccount = !!orgOf(u);
    // toolMarket: 우리 회사 도구 마켓플레이스의 Git 주소(정하지 않았으면 빈 글, 회사가 없으면 칸이 없음). 앱이 '우리 회사' 목록으로 보여요
    if (out && orgOf(u)) out.toolMarket = orgToolMarket(orgOf(u));
    // svcBotCreation: 봇 만들기가 만든 번호(creationId)를 알아, 답을 잃은 만들기를 다시 보내도 하나만 생겨요
    // svcBotStop: 채널의 진행 카드에서 주인·부른 사람이 멈추기(POST /api/svc-bots/runs/:id/stop)
    if (out?.features && serviceBots) Object.assign(out.features, { serviceBots: true, svcBotCreation: true, svcBotStop: true });
    if (out?.features && serviceBots && svcConnectors) out.features.svcBotConnectors = true;
    return out;
  };
  // [시작] 대기 폰 알림을 보낸 도착(3a-2): 사람·방·할 일·도착의 뜻(앱이 보낸 arrival)마다 하루 한 번. 다시 연결·상태 바꾸기·제목 고치기로는 되풀이하지 않고,
  // 담당이 나로 다시 바뀜·두 번째 답·다시 끊김처럼 뜻이 바뀐 새 도착은 알려요. 뜻을 보내지 않거나 꼴이 맞지 않으면 할 일마다 한 번(빈 값).
  // arrival 은 앱이 보내는 값이라 믿지 않아요(4차): 앱이 실제로 만드는 꼴(n<시각>:<단계 번호>·a<글 번호>·r<시작 시각>)만 받고,
  // 기억은 사람마다 따로(남의 기록을 밀어내지 못함, 사람마다 START_PUSH_KEEP 개), 푸시는 사람마다 한 시간에 START_PUSH_PER_HOUR 번까지.
  // 서버 하나(createRoomServer)마다 따로 둬요.
  const START_PUSH_MS = 24 * 3600e3;
  const START_PUSH_KEEP = 200;
  const START_PUSH_PER_HOUR = 30;
  const ARRIVAL = /^(?:n[0-9TZ:.-]{0,40}:\d{1,9}|a\d{1,15}|r\d{1,15})$/;
  const startArrival = (v) => (typeof v === 'string' && ARRIVAL.test(v) ? v : '');
  const startPushed = new Map(); // userId → Map(`방:할 일:뜻` → 보낸 때)
  const startPushTimes = new Map(); // userId → 보낸 때들(한 시간 창)
  const startPushOnce = (userId, roomId, taskId, arrival, at = Date.now()) => {
    const key = `${roomId}:${taskId}:${startArrival(arrival)}`;
    let mine = startPushed.get(userId);
    const seen = mine?.get(key);
    if (seen && at - seen < START_PUSH_MS) return false;
    const times = (startPushTimes.get(userId) || []).filter((t) => at - t < 3600e3);
    if (times.length >= START_PUSH_PER_HOUR) { startPushTimes.set(userId, times); return false; }
    startPushTimes.set(userId, [...times, at]);
    if (!mine) startPushed.set(userId, (mine = new Map()));
    mine.delete(key);
    mine.set(key, at);
    while (mine.size > START_PUSH_KEEP) mine.delete(mine.keys().next().value);
    return true;
  };
  // 넘기기 카드 폰 알림(3b 검토 F4): flow_start 와 같은 틀. 같은 사람·같은 방은 10분에 한 번, 사람마다 한 시간에 20번까지.
  // 남이 내 봇을 자꾸 불러 카드를 붙이게 해도 주인 폰이 알림으로 넘치지 않게 해요(카드 자체는 그대로 붙음). 서버 하나마다 따로.
  const HANDOFF_PUSH_ROOM_MS = 10 * 60e3;
  const HANDOFF_PUSH_PER_HOUR = 20;
  const handoffPushed = new Map(); // userId → Map(방 → 보낸 때)
  const handoffPushTimes = new Map(); // userId → 보낸 때들(한 시간 창)
  const handoffPushOnce = (userId, roomId, at = Date.now()) => {
    let mine = handoffPushed.get(userId);
    const seen = mine?.get(roomId);
    if (seen && at - seen < HANDOFF_PUSH_ROOM_MS) return false;
    const times = (handoffPushTimes.get(userId) || []).filter((t) => at - t < 3600e3);
    if (times.length >= HANDOFF_PUSH_PER_HOUR) { handoffPushTimes.set(userId, times); return false; }
    handoffPushTimes.set(userId, [...times, at]);
    if (!mine) handoffPushed.set(userId, (mine = new Map()));
    mine.delete(roomId);
    mine.set(roomId, at);
    while (mine.size > START_PUSH_KEEP) mine.delete(mine.keys().next().value);
    return true;
  };
  const contactEmail = readSupportEmail(supportEmail);
  if (!Number.isSafeInteger(reportKeepDays) || reportKeepDays < 1 || !Number.isFinite(new Date(Date.now() - reportKeepDays * DAY_MS).getTime())) {
    throw new Error('ROOM_REPORT_KEEP_DAYS는 1일 이상의 보존 기간이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  // /api/health 의 app·product 값. Mac 앱·폰 앱·운영 상태 확인(operationalHealth.js)이 이 값으로 ohabout 서버를 알아봅니다.
  const APP_ID = 'ohabout';
  const LIM = {
    fileMax: FILE_MAX, // 첨부 파일 하나
    uploadsPerMinute: 20, // 한 사람이 1분에 올리는 파일 수
    uploadBytesPerHour: 200 * 1024 * 1024, // 한 사람이 1시간에 올리는 양
    feedbackFileMax: 100 * 1024 * 1024, // 개선 요청 첨부 하나(방 첨부와 따로)
    feedbackBytesPerHour: 500 * 1024 * 1024, // 한 사람이 1시간에 개선 요청에 올리는 양(방 첨부의 1시간 총량과 따로 셈)
    feedbackPerDay: 30, // 한 사람이 하루에 보낼 수 있는 개선 요청 수
    pendingFiles: 20, // 한 사람이 글에 붙이지 않고 올려 둘 수 있는 파일 수
    filesTotalBytes: 100 * 1024 ** 3, // 방 첨부 전체 크기 상한(ROOM_FILES_MAX_MB). 서버가 첨부를 방이 삭제될 때까지 보관하므로 넉넉히 둡니다.
    feedbackFilesTotalBytes: 1024 ** 3, // 개선 요청 첨부 전체 크기 상한(방 첨부와 따로. 동영상이 방 첨부 자리를 먹지 않게)
    minFreeBytes: 500 * 1024 * 1024, // 디스크에 이만큼은 남겨 둠(이보다 적으면 글·첨부 쓰기를 507 로 거절하고 /api/health 에 알림)
    socketsPerUser: 10, // 한 사람이 동시에 여는 소켓 수
    requestsPerMinute: 600, // 한 사람의 API 요청 수
    roomsPerMinute: 10,
    spacesPerMinute: 10, // 한 사람이 1분에 만드는 워크스페이스 수
    ownSpacesMax: 50, // 회사 관리자가 아닌 사람이 만들어 살아 있는 회사 밖 워크스페이스 수(회사 워크스페이스는 세지 않음)
    ipRequestsPerMinute: 6000, // 한 접속 주소(IPv6 는 /64 묶음)의 요청 수(토큰 통: 1분에 이만큼 차오름). 회사 하나가 한 주소로 나가도 넉넉하게
    ipRequestsBurst: 3000, // 한 접속 주소가 한꺼번에 보낼 수 있는 요청 수(토큰 통 크기). 웹훅 받기(/hooks/)는 따로 셈
    exportsPerMinute: 10, // 한 사람이 1분에 결정 기록을 내보내는 횟수
    triggerSavesPerMinute: 20, // 한 사람이 1분에 서비스 봇 트리거를 만들거나 고치는 횟수(예약 계산이 무거워서)
    keyPeoplePerMinute: 300, // 한 사람이 1분에 구성원 열쇠 쪽(GET /api/keys/people)을 받는 횟수(500명씩, 처음 한 번 끝까지 받아도 넉넉하게)
    carryCommitsPerMinute: 10, // 옮길 것을 확정하는 횟수(맡긴 조각을 모두 풀어 보는 긴 일)
    carryPerMinute: 600, // 비밀번호를 다시 정할 때 옮길 것(keyCarry.js)을 읽고 맡기는 횟수(사람마다·접속 주소마다)
    usersPerMinute: 120, // 한 사람이 1분에 사람 목록(GET /api/users)을 부르는 횟수(다른 회사 사람 목록을 긁어 모으지 못하게)
    usersListMax: 500, // GET /api/users 가 한 번에 주는 사람 수 상한(앱의 PEOPLE_LIST_MAX 와 같게)
    acksPerMinute: 120, // 한 사람이 받았다는 확인을 보내는 횟수(앱이 묶어서 보냄)
    brokenKeysPerMinute: 30, // 한 사람이 "받은 열쇠를 쓸 수 없어요"라고 알려 다시 받는 횟수
    loginsPerMinutePerIp: 60, // 한 접속 주소의 로그인·재설정 요청 수
    accountFailures: 30, // 한 계정이 10분 동안 틀릴 수 있는 횟수(접속 주소와 상관없이). 넘으면 처음 보는 주소 묶음마다 2번씩만
    accountFailuresHard: 300, // 한 계정이 10분 동안 틀린 횟수가 이만큼이면 처음 보는 주소는 모두 막음(주소를 아주 많이 바꿔 가며 맞혀 보는 것 막기)
    pendingSocketsPerIp: 50, // 한 접속 주소에서 아직 인증하지 않은 소켓 수
    queuedSocketsPerIp: 250, // 위 자리가 꽉 찼을 때 한 접속 주소에서 자리를 기다릴 수 있는 연결 수(회사 NAT 뒤 앱이 한꺼번에 다시 붙을 때)
    queuedSocketsTotal: 1000, // 서버 전체에서 자리를 기다릴 수 있는 연결 수(maxConnections 2000 의 절반)
    preAuthStrikeMs: 60e3, // 인증하지 않고 시간을 넘긴 소켓이 자주 나온 주소에 줄을 세우지 않는 시간
    preAuthStrikes: 3, // 아래 시간 안에 인증하지 않고 시간을 넘긴 소켓이 이만큼 나오면 그 주소에 줄을 세우지 않음(한 소켓으로 회사 NAT 전체를 막지 않게)
    preAuthStrikeWindowMs: 60e3, // 위 횟수를 세는 시간
    preAuthStrikeAddrs: 10000, // 시간을 넘긴 소켓을 세어 두는 주소 수 상한(넘으면 가장 오래 바뀌지 않은 주소부터 잊음)
    socketHoldMs: 2000, // 소켓 수 상한에 걸린 새 소켓을 닫기 전에 붙잡아 두는 시간(바로 닫으면 옛 앱이 0.5초마다 다시 붙음)
    drainMs: 30e3, // 거절한 요청의 남은 본문을 흘려 버리는 시간
    signupCodesPerEmailDay: 10, // 같은 메일로 하루에 보내는 인증번호 수(1분에 한 번은 따로 막음)
    signupCodesPerIpHour: 30, // 같은 접속 주소(IPv6 는 /64 묶음)에서 1시간에 보내는 인증번호 수
    signupCodesPerHour: 300, // 서버 전체가 1시간에 보내는 인증번호 수(여러 주소에서 몰아 보내 메일 발송 평판을 떨어뜨리지 못하게)
    // 원격 내 AI 중계(docs/remote-ai.md): 같은 사용자의 폰 ↔ Mac 사이에 잠긴 body 를 넘기기만 합니다(저장·기록 없음).
    remoteBodyMax: 256 * 1024, // 메시지 하나의 body(글자 수)
    // 폰이 에이전트에 붙인 파일은 128KB 조각(잠그면 약 230K 글자)으로 한꺼번에 3개까지 보내요(remoteAi FILE_WINDOW).
    // 조각마다 잠그고 서명하는 계산이 폰·Mac 에서 40~50ms 라 파일은 초당 2~3MB(body 로 4~5MB)가 위쪽이에요. 그만큼은 막히지 않고, 그 이상은 막히게:
    remotePerSecond: 80, // 소켓 하나가 1초에 보내는 원격 메시지 수(다른 소켓 메시지와 따로 셈)
    remoteBytesPer10s: 48 * 1024 * 1024, // 한 사람이 10초에 넘기는 body 의 양(모든 기기 합)
    remoteQueueBytes: 1024 * 1024, // 받는 소켓에 아직 못 보낸 양이 이만큼을 넘으면 더 넘기지 않음(대기열 상한)
    // 폰 → 내 Mac 으로 넘기는 에이전트 첨부(POST /api/me/drops, docs/remote-ai.md): 폰이 잠가 올리고 같은 사람의 Mac 이 받아 가면 바로 지워요.
    dropMax: 20 * 1024 * 1024 + 1024, // 하나(Mac 의 에이전트 첨부 한도 20MB + 잠근 값의 앞뒤)
    dropsPerMinute: 120, // 한 사람이 1분에 올리는 수(작은 사진을 한 번에 100장까지 붙일 수 있어 그보다 넉넉히)
    dropBytesPerHour: 1024 * 1024 * 1024, // 한 사람이 1시간에 올리는 양
    dropsLive: 20, // 한 사람이 받아 가지 않은 채로 둘 수 있는 수
    dropKeepMs: 30 * 60e3, // 받아 가지 않은 것을 지우는 시간
    ...limits,
  };
  // 거절한 요청의 남은 본문을 흘려 버리는 양(파일 한도의 2배, 적어도 8MB). 넘으면 연결을 끊습니다.
  if (LIM.drainBytes === undefined) LIM.drainBytes = Math.max(LIM.fileMax * 2, 8 * 1024 * 1024);
  for (const [name, value] of Object.entries(LIM)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`제한 값 ${name} 이 숫자가 아니에요: ${value}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  if (trustProxy !== true && trustProxy !== false && !(Number.isInteger(trustProxy) && trustProxy >= 0)) throw new Error(`trustProxy(TRUST_PROXY)는 앞에 둔 프록시 수(0 이상의 정수)여야 해요: ${trustProxy}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  const proxyHops = trustProxy === true ? 1 : Math.max(0, Math.floor(Number(trustProxy) || 0));
  const proxySet = new Set((trustedProxies?.length ? trustedProxies : ['127.0.0.1', '::1']).map(normIp));
  let publicOrigin = '';
  if (publicUrl) {
    let u;
    try { u = new URL(publicUrl); } catch { throw new Error(`PUBLIC_URL이 주소 형식이 아니에요: ${publicUrl}`); } // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`PUBLIC_URL은 http:// 나 https:// 로 시작해야 해요: ${publicUrl}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    publicOrigin = u.origin;
  }
  if (publicMode) {
    const why = publicModeProblem({ trustProxy, trustedProxies, publicUrl, mailTransport: mailer ? mailer.transport || 'ses' : '', mailFrom: mailer ? mailer.from || '-' : '', signupCode });
    if (why) throw new Error(why);
  }
  if (signupCode && typeof mailer?.send !== 'function') throw new Error('가입 인증번호를 보내려면 이메일 발송 설정(MAIL_TRANSPORT)이 있어야 해요. 개발용이면 MAIL_TRANSPORT=log 나 SIGNUP_CODE=0 을 설정해 주세요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (accountRecoveryEnabled && (typeof mailer?.send !== 'function' || mailer.transport === 'log')) {
    throw new Error('비밀번호 재설정에는 인증번호를 이메일로 보낼 수 있는 발송 설정이 필요해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  const publicDomains = new Set([...PUBLIC_EMAIL_DOMAINS, ...publicEmailDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean)]);
  const isPublicDomain = (domain) => publicDomains.has(domain);
  // 그 사람의 회사(공개 메일 도메인이면 '')
  const orgOf = (u) => { const d = domainOf(u?.email); return d && !isPublicDomain(d) ? d : ''; };
  // 프로필을 공개한 사람의 이름·직함이 회사 밖에서도 보이는지(0·1). 회사 계정은 켜도 회사 안에서만 보여요. 이메일은 누구의 것도 회사 밖에 나가지 않아요(show_email 은 늘 0).
  // privateProfiles 를 끈 시험·촬영 서버만 어디서나 보여요.
  const outOpen = (u, open) => (open && (!privateProfiles || !orgOf(u)) ? 1 : 0);
  if (!OFFICIAL_SITE_MODES.includes(officialSite)) throw new Error(`officialSite(ROOM_OFFICIAL_SITE)는 ${OFFICIAL_SITE_MODES.join('·')} 중 하나여야 해요: ${officialSite}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  // 공식 사이트는 공식 주소(www.ohabout.com)와 그 www 없는 주소로 온 요청에만 냅니다. 운영은 앞단 Caddy 가 Host 를 그대로 넘깁니다.
  const officialHost = new URL(OHABOUT_SITE_ORIGIN).host;
  const officialHosts = new Set([officialHost, officialHost.replace(/^www\./, '')]);
  const officialSiteFor = (req) => officialSite === 'on'
    || (officialSite === 'auto' && officialHosts.has(String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '')));
  // 브라우저로 연 단독 페이지(초대·설치·연결·없는 주소)의 언어. 모두 이 하나로 정해요.
  const pageLang = (req) => visitorLang(req, { official: officialSiteFor(req), krRanges }).lang;
  // 이 서버가 공식 사이트를 내는지(auto 는 PUBLIC_URL 이 공식 주소일 때)
  const servesOfficialSite = officialSite === 'on' || (officialSite === 'auto' && !!publicOrigin && officialHosts.has(new URL(publicOrigin).host));
  const hostSet = allowedHosts?.length ? new Set([...allowedHosts, ...(publicOrigin ? [new URL(publicOrigin).host] : [])].map((h) => String(h).trim().toLowerCase()).filter(Boolean)) : null;
  if (tls && !(tls.cert && tls.key)) throw new Error('HTTPS로 실행하려면 인증서(ROOM_TLS_CERT)와 키(ROOM_TLS_KEY) 파일 경로가 둘 다 있어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  // 암호화되는지: 서버가 직접 HTTPS 로 뜨거나, 앞단 프록시가 HTTPS 로 내준다고 알려 준 경우(PUBLIC_URL 이 https)
  const encrypted = !!tls || publicOrigin.startsWith('https://');
  // 첨부 파일은 DB 옆의 files 폴더에 둡니다(메모리 DB 로 띄운 시험에서는 임시 폴더).
  const fileRoot = filesDir || (dbPath === ':memory:' ? mkdtempSync(join(tmpdir(), 'ohabout-files-')) : join(dirname(dbPath), 'files'));
  mkdirSync(fileRoot, { recursive: true });
  // 올리는 중인 파일은 .tmp 에 흘려 쓰고, 다 받으면 제자리로 옮깁니다. 서버를 다시 켜면 받다 만 파일을 지웁니다.
  const tmpRoot = join(fileRoot, '.tmp');
  rmSync(tmpRoot, { recursive: true, force: true });
  mkdirSync(tmpRoot, { recursive: true });
  const filePath = (f) => join(fileRoot, String(f.room_id), f.id);
  // 폰이 내 Mac 에 넘기는 에이전트 첨부(잠긴 바이트)는 drops/<사용자 번호>/<번호> 에 잠깐만 둡니다. 백업하지 않고, 서버를 다시 켜면 모두 지웁니다
  // (폰은 Mac 이 받지 못했다고 하면 예전 길(원격 조각)로 다시 보내요). 올리는 중인 것은 drops/.tmp 에 흘려 씁니다.
  const dropRoot = dbPath === ':memory:' ? mkdtempSync(join(tmpdir(), 'ohabout-drops-')) : join(dirname(dbPath), 'drops');
  rmSync(dropRoot, { recursive: true, force: true });
  mkdirSync(join(dropRoot, '.tmp'), { recursive: true });
  // 개선 요청 첨부는 데이터 폴더의 feedback/<요청 번호>/<파일 번호> 에 둡니다(메모리 DB 로 띄운 시험에서는 임시 폴더).
  const feedbackRoot = dbPath === ':memory:' ? mkdtempSync(join(tmpdir(), 'ohabout-feedback-')) : join(dirname(dbPath), 'feedback');
  const feedbackPath = (f) => join(feedbackRoot, String(f.feedback_id), f.id);
  // 첨부는 크기만 압니다. 이름·종류와 내용을 푸는 열쇠는 글 안에 잠겨 있습니다.
  const fileOut = (f) => ({ id: f.id, size: f.size });
  const feedbackOut = (f, locale = 'ko') => ({
    id: f.id, kind: f.kind, title: f.title, body: f.body, appVersion: f.app_version, os: f.os, status: f.status, createdAt: f.created_at,
    user: { id: f.user_id, name: f.user_real_name || f.user_name, email: f.user_email }, // 의견은 앱 관리자만 읽어서 본인이 적은 이름으로. 바깥 이슈(issueDescription)에는 보이는 이름(user_name)만 가요
    files: q.feedbackFiles.all(f.id).map((x) => ({ id: x.id, name: x.name, mime: x.mime, size: x.size })),
    // GitLab 이슈는 서버 관리자에게만 알립니다(보낸 사람은 GitLab 권한이 없을 수 있음).
    issueUrl: f.issue_url || '', issueIid: f.issue_iid ?? null, issueState: f.issue_state || 'pending', issueError: issueErrorText(f.issue_error, locale),
  });
  // 내려받기 폴더의 version.json: { version, file, arch, sha256 } (app/scripts/release.mjs 가 만듭니다)
  // version.json 은 파일 시각·크기가 바뀔 때만 다시 읽어요(앱이 다시 붙을 때마다 부르는 /api/health 가 매번 파일을 읽고 풀지 않게).
  let releaseRead = null; // { key, bytes, info }
  function release() {
    if (!downloadDir) return null;
    try {
      const path = join(downloadDir, 'version.json');
      const st = statSync(path);
      const key = `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
      if (releaseRead?.key !== key) {
        const bytes = readFileSync(path);
        releaseRead = { key, bytes, info: JSON.parse(bytes) };
      }
      const { bytes, info } = releaseRead;
      // 파일 이름은 내려받기 폴더 바로 아래의 것만 받습니다(경로 글자가 있으면 없는 것으로 봄).
      return info.file && /^[\w.-]+$/.test(info.file) && !info.file.startsWith('.') && existsSync(join(downloadDir, info.file)) ? { info, bytes } : null;
    } catch {
      return null;
    }
  }
  const db = openDb(dbPath, { privateProfiles });
  settleProfiles(db, { privateProfiles, companyOf: (email) => orgOf({ email }) });
  let svcKey;
  try {
    if (svcKeyRotate && dbPath !== ':memory:' && db.prepare("SELECT value FROM meta WHERE key = 'svc_secret_rotate_mark'").get()?.value !== String(svcKeyRotate)) {
      const { relocked } = rotateSvcSecretKey(db, dbPath, { mark: String(svcKeyRotate) });
      logLine('info', 'svc_secret_rotated', { relocked });
    }
    svcKey = openSvcSecretKey(db, dbPath);
  } catch (error) {
    db.close();
    throw error;
  }
  const existingDeletionJournal = dbPath !== ':memory:' && existsSync(deletionJournalPath(dbPath));
  let proofKey;
  const pendingAccountDeletions = new Map();
  const deletionServerId = db.prepare("SELECT value FROM meta WHERE key = 'server_id'").get()?.value;
  let deletionJournal;
  try {
    const required = !!db.prepare("SELECT 1 FROM meta WHERE key = 'account_deletion_journal'").get();
    proofKey = signupProofKey(dbPath, { create: !required && !existingDeletionJournal });
    deletionJournal = openAccountDeletionJournal(dbPath, deletionServerId, { enabled: accountDeletionEnabled, required, proofKey });
    if (deletionJournal) recoverAccountDeletions(db, deletionJournal, deletionServerId, proofKey);
  } catch (error) {
    deletionJournal?.close();
    db.close();
    throw error;
  }
  // 이미 탈퇴한 사람이 남긴 것(아무도 남지 않은 회사와 워크스페이스의 이름 등)을 한 번 치워요. 치우지 못해도 서버는 떠요(다음에 켤 때 다시 해요)
  if (sweepLeftovers) {
    try {
      const swept = sweepAccountLeftovers(db);
      if (swept?.some((s) => s.rows)) logLine('info', 'account_leftovers_swept', { rows: swept.filter((s) => s.rows).map((s) => `${s.table}:${s.what}:${s.rows}`).join(' ') });
    } catch (e) { logLine('error', 'account_leftovers_failed', { err: errInfo(e) }); }
  }
  db.exec("UPDATE members SET ai_status = 'offline'");
  const sockets = new Map(); // userId -> Set<ws>
  const postTimes = new Map(); // userId -> number[]
  const mentionAllTimes = new Map(); // `${방}:${사용자}` -> number[] (@ALL 을 보낸 때)
  // 요청 수 제한(정해진 시간 창 안의 횟수). rateLimit 을 끄면(시험) 세지 않습니다.
  const counters = new Map(); // key -> { at, n }
  function hit(key, max, message, windowMs = 60e3, params) {
    if (!rateLimit) return;
    const t = Date.now();
    let c = counters.get(key);
    if (!c || t - c.at >= windowMs) counters.set(key, (c = { at: t, n: 0 }));
    if (++c.n > max) throw Object.assign(new HttpError(429, 'too_fast', message, undefined, params), { retryAfter: Math.max(1, Math.ceil((c.at + windowMs - t) / 1000)) });
  }
  // 접속 주소마다 토큰 통(1분에 perMinute 개씩 차오르고 burst 개까지 쌓임). 비었으면 다시 찰 때까지 남은 초, 아니면 0.
  // 표는 주소 묶음 수만큼 자라므로 가득 찬(오래 조용한) 통은 주기적으로 지워요(sweepBuckets).
  const buckets = new Map(); // 주소 묶음 → { tokens, at }
  const BUCKETS_MAX = 100_000;
  let bucketsSweptAt = 0;
  function takeToken(key, perMinute, burst) {
    if (!rateLimit) return 0;
    const t = Date.now();
    // 주소를 아주 많이 바꿔 가며 보내도 표가 끝없이 커지지 않게: 가득 차면 다 찬 통을 지우고(1초에 한 번), 그래도 차 있으면 가장 오래된 것을 밀어내요.
    if (!buckets.has(key) && buckets.size >= BUCKETS_MAX) {
      if (t - bucketsSweptAt >= 1000) { bucketsSweptAt = t; sweepBuckets(); }
      if (buckets.size >= BUCKETS_MAX) buckets.delete(buckets.keys().next().value);
    }
    const b = buckets.get(key) || { tokens: burst, at: t };
    b.tokens = Math.min(burst, b.tokens + ((t - b.at) * perMinute) / 60e3);
    b.at = t;
    buckets.set(key, b);
    if (b.tokens < 1) return Math.max(1, Math.ceil(((1 - b.tokens) * 60) / perMinute));
    b.tokens -= 1;
    return 0;
  }
  function sweepBuckets() {
    const t = Date.now();
    for (const [k, b] of buckets) if (b.tokens + ((t - b.at) * LIM.ipRequestsPerMinute) / 60e3 >= LIM.ipRequestsBurst) buckets.delete(k);
  }
  // 1초에 max 번까지만 바로 실행하고, 넘친 것은 그 1초가 끝날 때 한 번만 실행합니다(마지막 상태는 꼭 전해지게).
  const gates = new Map(); // key -> { at, n, timer }
  function throttle(key, max, fn) {
    const t = Date.now();
    let g = gates.get(key);
    if (!g || t - g.at >= 1000) {
      if (g?.timer) clearTimeout(g.timer);
      gates.set(key, (g = { at: t, n: 0, timer: null }));
    }
    if (g.n < max) { g.n += 1; fn(); return; }
    if (g.timer) return;
    g.timer = setTimeout(() => { gates.delete(key); try { fn(); } catch (e) { logLine('error', 'throttled_send_failed', { err: errInfo(e) }); } }, g.at + 1000 - t);
    g.timer.unref();
  }

  const exportDecisionsSql = `SELECT d.*, u.name AS decided_by_name, rq.meta AS request_meta
    FROM decisions d JOIN users u ON u.id = d.decided_by JOIN messages rq ON rq.id = d.request_id
    WHERE d.room_id = ? AND d.outcome NOT IN ('superseded', 'closed')`;
  // 1:1 대화 나가기: 두 사람 모두의 시작점(from_id)이 그 글 번호 이상이라 아무도 읽을 수 없게 된 글(스레드 댓글은 원글 번호로 봄).
  const UNREADABLE = `SELECT m.id FROM messages m WHERE m.room_id = ? AND m.kind != 'system'
      AND NOT EXISTS (SELECT 1 FROM members mb WHERE mb.room_id = m.room_id AND mb.from_id < COALESCE(m.thread_id, m.id))`;
  const q = {
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    userCount: db.prepare('SELECT COUNT(*) AS n FROM users'),
    insertUser: db.prepare('INSERT INTO users (email, name, title, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updateUser: db.prepare('UPDATE users SET name = ?, title = ?, status_text = ?, tone = ?, photo = ?, photo_v = ?, profile_v = ? WHERE id = ?'),
    // 본인이 적은 이름·직함, 임시 이름, 공개 여부. 보이는 값(name·title)은 updateUser·insertUser 가 함께 맞춰요
    setPrivacy: db.prepare('UPDATE users SET real_name = ?, real_title = ?, alias = ?, profile_open = ?, show_name = ?, show_title = ?, show_email = ? WHERE id = ?'),
    shownName: db.prepare('SELECT name, status FROM users WHERE id = ?'),
    setLogin: db.prepare('UPDATE users SET login_hash = ?, kdf_salt = ?, kdf_n = ? WHERE id = ?'),
    setKeyPair: db.prepare('UPDATE users SET public_key = ?, enc_private_key = ?, sign_public_key = ?, enc_sign_key = ? WHERE id = ?'),
    savePreviousAuthorLookup: db.prepare('INSERT OR IGNORE INTO previous_author_lookups (user_id, lookup) VALUES (?, ?)'),
    previousAuthorLookups: db.prepare('SELECT lookup FROM previous_author_lookups WHERE user_id = ?'),
    setEncPrivate: db.prepare('UPDATE users SET enc_private_key = ?, enc_sign_key = ? WHERE id = ?'),
    // 없는 메일에 내줄 세기: 가입한 계정들이 가장 많이 쓰는 값(없으면 기본값)
    commonKdfN: db.prepare("SELECT kdf_n AS n FROM users WHERE status != 'deleted' GROUP BY kdf_n ORDER BY COUNT(*) DESC LIMIT 1"),
    setUserStatus: db.prepare('UPDATE users SET status = ? WHERE id = ?'),
    setUserAdmin: db.prepare('UPDATE users SET is_admin = ? WHERE id = ?'),
    adminCount: db.prepare("SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND status = 'active'"),
    allUsers: db.prepare(`SELECT * FROM users WHERE status != 'deleted' ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, name`),
    // s_* : 세션의 값(사용자 열과 이름이 겹치지 않게 따로 붙임)
    // 사람의 봇(personal_bots)·남이 부르기(members.bot_others)·사용 기록(bot_calls). docs/features.md "봇"
    personalBot: db.prepare('SELECT alias, alias_key, updated_at FROM personal_bots WHERE user_id = ?'),
    putPersonalBot: db.prepare('INSERT INTO personal_bots (user_id, alias, alias_key, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET alias = excluded.alias, alias_key = excluded.alias_key, updated_at = excluded.updated_at'),
    dropPersonalBot: db.prepare('DELETE FROM personal_bots WHERE user_id = ?'),
    // 내가 들어 있는 모든 대화의 다른 구성원과 그 사람들의 별칭: 별칭 겹침 확인에 써요.
    roomMatesOf: db.prepare(`SELECT DISTINCT u.id, u.name, u.email, pb.alias_key FROM members me JOIN members x ON x.room_id = me.room_id JOIN users u ON u.id = x.user_id
      LEFT JOIN personal_bots pb ON pb.user_id = u.id WHERE me.user_id = ? AND u.status != 'deleted' AND ${seesRoom('me')}`),
    setBotOthers: db.prepare('UPDATE members SET bot_others = ? WHERE room_id = ? AND user_id = ?'),
    insertBotCall: db.prepare('INSERT INTO bot_calls (owner_id, caller_id, room_id, message_id, kind, at) VALUES (?, ?, ?, ?, ?, ?)'),
    purgeBotCalls: db.prepare('DELETE FROM bot_calls WHERE at < ?'),
    // 사용 기록 묶음: 지난 30일의 줄을 부른 사람·대화·종류별로 세요(7일 수는 함께). 이름·대화 제목은 지금 값으로 붙여요.
    botUsage: db.prepare(`SELECT c.caller_id, c.room_id, c.kind, SUM(CASE WHEN c.at >= ?2 THEN 1 ELSE 0 END) AS n7, COUNT(*) AS n30,
      u.name AS caller_name, u.email AS caller_email, r.title AS room_title, r.kind AS room_kind
      FROM bot_calls c LEFT JOIN users u ON u.id = c.caller_id LEFT JOIN rooms r ON r.id = c.room_id
      WHERE c.owner_id = ?1 AND c.at >= ?3 GROUP BY c.caller_id, c.room_id, c.kind`),
    session: db.prepare(`SELECT u.*, s.expires_at, s.token AS s_key, s.sid AS s_sid, s.client AS s_client, s.device AS s_device, s.created_at AS s_created, s.last_seen AS s_seen
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`),
    insertSession: db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at, sid, client, device, last_seen, install) VALUES (?, ?, ?, ?, lower(hex(randomblob(12))), ?, ?, ?, ?)"),
    touchSession: db.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token = ?'),
    setSessionDevice: db.prepare('UPDATE sessions SET device = ? WHERE token = ?'),
    setSessionLabel: db.prepare('UPDATE sessions SET label = ? WHERE token = ?'),
    // 다시 로그인해도 바꾼 기기 이름이 이어지게(PH-023): 같은 사람·같은 종류·같은 설치의 가장 최근 세션이 가진 이름(사용자 설정 칸이 없을 때)
    lastSessionLabel: db.prepare("SELECT label FROM sessions WHERE user_id = ? AND client = ? AND install = ? AND label != '' ORDER BY created_at DESC LIMIT 1"),
    userSessions: db.prepare(`SELECT s.*, (SELECT platform FROM push_devices p WHERE p.session_key = s.token) AS push_platform FROM sessions s
      WHERE s.user_id = ? AND s.expires_at >= ? ORDER BY COALESCE(s.last_seen, s.created_at) DESC`),
    sessionBySid: db.prepare('SELECT * FROM sessions WHERE user_id = ? AND sid = ?'),
    sessionByKey: db.prepare('SELECT client, install, expires_at FROM sessions WHERE token = ?'),
    // 폰 알림
    pushDevicesOf: db.prepare('SELECT p.*, s.sid AS notification_session, s.install FROM push_devices p JOIN sessions s ON s.token = p.session_key WHERE p.user_id = ? AND s.expires_at >= ?'),
    pushDevice: db.prepare('SELECT * FROM push_devices WHERE id = ?'),
    pushToken: db.prepare('SELECT 1 FROM push_devices WHERE token = ?'),
    dropPushFor: db.prepare('DELETE FROM push_devices WHERE token = ? OR session_key = ?'),
    insertPush: db.prepare('INSERT INTO push_devices (user_id, session_key, platform, token, created_at, last_seen, preview_version, lang, svc_bots) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    dropPushSession: db.prepare('DELETE FROM push_devices WHERE session_key = ?'),
    pushBySession: db.prepare('SELECT * FROM push_devices WHERE session_key = ?'),
    touchPush: db.prepare('UPDATE push_devices SET last_seen = ? WHERE id = ?'),
    dropPushToken: db.prepare('DELETE FROM push_devices WHERE token = ?'),
    pushPrefs: db.prepare('SELECT push FROM user_prefs WHERE user_id = ?'),
    userSettings: db.prepare('SELECT key, value, updated_at FROM user_settings WHERE user_id = ?'),
    userSetting: db.prepare('SELECT value, updated_at FROM user_settings WHERE user_id = ? AND key = ?'),
    putUserSetting: db.prepare('INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'),
    dropUserSetting: db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key = ?'),
    setPushPrefs: db.prepare('INSERT INTO user_prefs (user_id, push) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET push = excluded.push'),
    // 배지 수: 참여 중이고 보관되지 않았고 알림을 켠 채널의 안 읽은 메시지 수(앱의 countsUnread 와 같은 기준, 방 본문만)
    unreadTotal: db.prepare(`SELECT COALESCE(SUM((SELECT COUNT(*) FROM messages x WHERE x.room_id = m.room_id AND x.thread_id IS NULL AND x.id > MAX(m.last_read_id, m.from_id)
        AND x.author_id != m.user_id AND x.deleted = 0 AND x.kind NOT IN ('decision', 'system') AND ${linkedOk('x', 'm.from_id')} AND ${authorVisible('x', 'm.user_id')})), 0) AS n
      FROM members m JOIN rooms r ON r.id = m.room_id LEFT JOIN room_prefs p ON p.room_id = r.id AND p.user_id = m.user_id
      WHERE m.user_id = ? AND r.archived = 0 AND COALESCE(p.muted, 0) = 0
        AND r.space_id IN (SELECT sm.space_id FROM space_members sm JOIN spaces sp ON sp.id = sm.space_id WHERE sm.user_id = m.user_id AND sp.deleted_at IS NULL)`),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
    deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    failures: db.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE email = ? AND ip = ? AND at > ?'),
    failureAt: db.prepare('SELECT at FROM login_failures WHERE email = ? AND ip = ? AND at > ? ORDER BY at LIMIT 1 OFFSET ?'),
    accountFailureAt: db.prepare('SELECT at FROM login_failures WHERE email = ? AND at > ? ORDER BY at LIMIT 1 OFFSET ?'),
    addFailure: db.prepare('INSERT INTO login_failures (email, ip, at) VALUES (?, ?, ?)'),
    deleteOtherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?'),
    sessionAlive: db.prepare('SELECT u.status, s.expires_at, s.client, s.created_at, s.last_seen FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?'),
    accountFailures: db.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE email = ? AND at > ?'),
    pendingFiles: db.prepare('SELECT COUNT(*) AS n FROM files WHERE uploaded_by = ? AND message_id IS NULL'),
    // 방 첨부와 개선 요청 첨부는 상한을 따로 둡니다(개선 요청의 동영상이 방 첨부 자리를 먹지 않게).
    filesTotal: db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM files'),
    feedbackFilesTotal: db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM feedback_files'),
    clearFailures: db.prepare('DELETE FROM login_failures WHERE email = ?'),
    clearFailuresAt: db.prepare('DELETE FROM login_failures WHERE email = ? AND ip = ?'),
    // 이 계정으로 로그인에 성공한 적이 있는 접속 주소(계정 단위 잠금에서 본인을 구분하는 데 씀)
    knownLogin: db.prepare('SELECT 1 AS x FROM known_logins WHERE email = ? AND ip = ?'),
    rememberLogin: db.prepare('INSERT INTO known_logins (email, ip, at) VALUES (?, ?, ?) ON CONFLICT(email, ip) DO UPDATE SET at = excluded.at'),
    purgeKnownLogins: db.prepare('DELETE FROM known_logins WHERE at < ?'),

    // 방에 들어오기 전의 글(m.from_id 까지)은 안 읽은 수·열린 요청 수에 넣지 않습니다(그 글은 이 사람에게 주지 않음).
    rooms: db.prepare(ROOMS_SQL),
    roomsByIds: db.prepare(ROOMS_BY_IDS_SQL),
    roomStats: db.prepare(ROOM_STATS_SQL),
    roomKeys: db.prepare(ROOM_KEYS_SQL),
    roomKeysArchived: db.prepare(ROOM_KEYS_ARCHIVED_SQL),
    myRoomCount: db.prepare('SELECT COUNT(*) AS n FROM members WHERE user_id = ?'),
    lastMessages: db.prepare(LAST_MESSAGES_SQL),
    room: db.prepare('SELECT * FROM rooms WHERE id = ?'),
    updateRoom: db.prepare('UPDATE rooms SET title = ?, description = ?, kind = ?, visibility = ?, stage = ?, stages = ?, archived = ?, updated_at = ? WHERE id = ?'),
    touchRoom: db.prepare('UPDATE rooms SET updated_at = ? WHERE id = ?'),

    inviteLink: db.prepare('SELECT * FROM room_invite_links WHERE room_id = ? AND id = ?'),
    inviteLinkByHash: db.prepare('SELECT * FROM room_invite_links WHERE token_hash = ?1 OR token_hash2 = ?1'),
    inviteLinks: db.prepare(`SELECT * FROM room_invite_links WHERE room_id = ?1 AND (?2 OR issued_by = ?3)
      ORDER BY (revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?4) DESC, id DESC LIMIT ?5`),
    addInviteLink: db.prepare(`INSERT INTO room_invite_links (room_id, issued_by, email, role, token_hash, created_at, expires_at, token_hash2)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9
      WHERE (SELECT COUNT(*) FROM room_invite_links WHERE room_id = ?1 AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?6) < ?8`),
    purgeInviteLinks: db.prepare('DELETE FROM room_invite_links WHERE COALESCE(revoked_at, accepted_at, expires_at) <= ?'),
    // 초대 링크에 함께 둔 서명한 초대와 잠근 열쇠(db.js invite_*). 링크를 쓰거나 회수하거나 만든 사람이 빠지면 트리거가 바로 지워요
    addInvitePass: db.prepare('INSERT INTO invite_passes (link_id, kind, target_id, version, pass, known) VALUES (?, ?, ?, ?, ?, ?)'),
    invitePasses: db.prepare('SELECT * FROM invite_passes WHERE link_id = ? ORDER BY kind'),
    invitePass: db.prepare('SELECT p.*, r.history_visible FROM invite_passes p JOIN room_invite_links l ON l.id = p.link_id JOIN rooms r ON r.id = l.room_id WHERE p.link_id = ? AND p.kind = ? AND l.expires_at > ?'),
    addInviteKey: db.prepare('INSERT OR IGNORE INTO invite_keys (link_id, kind, version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    inviteKeys: db.prepare('SELECT * FROM invite_keys WHERE link_id = ? AND kind = ? ORDER BY version'),
    openInvites: db.prepare(`SELECT p.link_id, p.kind, p.target_id, p.version, p.pass, r.history_visible FROM invite_passes p JOIN room_invite_links l ON l.id = p.link_id JOIN rooms r ON r.id = l.room_id WHERE l.expires_at > ?2 AND r.archived = 0
      AND ((p.kind = 'room' AND p.target_id IN (SELECT room_id FROM members WHERE user_id = ?1)) OR (p.kind = 'space' AND p.target_id IN (SELECT space_id FROM space_members WHERE user_id = ?1))) ORDER BY random()`),
    purgeInvitePasses: db.prepare('DELETE FROM invite_passes WHERE link_id IN (SELECT id FROM room_invite_links WHERE expires_at <= ?)'),
    // 링크로 들어와 아직 구성원의 앱이 확인해 주지 않은 사람
    addInviteUse: db.prepare('INSERT OR REPLACE INTO invite_uses (kind, target_id, user_id, upto, pass, use, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    inviteUse: db.prepare('SELECT * FROM invite_uses WHERE kind = ? AND target_id = ? AND user_id = ?'),
    confirmInviteUse: db.prepare('UPDATE invite_uses SET confirmed = 1 WHERE kind = ? AND target_id = ? AND user_id = ?'),
    // 이미 확인된 사람도 앱이 받아 주는 동안(INVITE_USE_MS)은 함께 줘요: 구성원의 앱마다 그 링크를 쓴 것으로 적어 둬야, 나간 사람이 서버 DB 를 고쳐 같은 링크로 다시 들어오지 못해요.
    // 확인해 준 구성원이 그사이 나갔어도 다른 앱이 스스로 확인하게도 해요. 많으면 급한 것부터: 확인 전, 새 번호를 만들어야 하거나 그 사람이 열쇠를 요청 중, 나머지.
    openInviteUses: db.prepare(`SELECT u.*, u.rowid AS at FROM invite_uses u LEFT JOIN rooms r ON u.kind = 'room' AND r.id = u.target_id LEFT JOIN spaces s ON u.kind = 'space' AND s.id = u.target_id
      WHERE u.user_id != ?1 AND ((u.kind = 'room' AND u.target_id IN (SELECT room_id FROM members WHERE user_id = ?1)) OR (u.kind = 'space' AND u.target_id IN (SELECT space_id FROM space_members WHERE user_id = ?1)))
      AND u.created_at > ?2
      ORDER BY u.confirmed, (COALESCE(r.key_stale, s.key_stale) = 1 OR EXISTS (SELECT 1 FROM key_requests k WHERE k.kind = u.kind AND k.target_id = u.target_id AND k.user_id = u.user_id)) DESC, u.rowid DESC LIMIT 200`),
    purgeInviteUses: db.prepare('DELETE FROM invite_uses WHERE created_at <= ?'),
    endorseSpaceKey: db.prepare("UPDATE space_keys SET own = json_object('wrapped', wrapped, 'sig', sig, 'prev', prev, 'proof', proof, 'created_by', user_id), wrapped = ?, created_by = ?, sig = ?, prev = ?, proof = ? WHERE space_id = ? AND version = ? AND user_id = ? AND created_by = user_id"),
    endorseRoomKey: db.prepare("UPDATE room_keys SET own = json_object('wrapped', wrapped, 'sig', sig, 'prev', prev, 'proof', proof, 'created_by', user_id), wrapped = ?, created_by = ?, sig = ?, prev = ?, proof = ? WHERE room_id = ? AND version = ? AND user_id = ? AND created_by = user_id"),
    revokeInviteLink: db.prepare('UPDATE room_invite_links SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?1'),
    consumeInviteLink: db.prepare('UPDATE room_invite_links SET accepted_at = ?1, accepted_by = ?2 WHERE id = ?3 AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?1'),
    // 한 사람에게 남은 쓸 수 있는 링크를 모두 사용 중지: 채널 하나(참여·나가기·내보내기), 공간의 모든 채널(공간에서 빼기)
    revokeRoomInvitesOf: db.prepare('UPDATE room_invite_links SET revoked_at = ?1 WHERE room_id = ?2 AND email = ?3 AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?1'),
    revokeSpaceInvitesOf: db.prepare(`UPDATE room_invite_links SET revoked_at = ?1 WHERE room_id IN (SELECT id FROM rooms WHERE space_id = ?2) AND email = ?3
      AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?1`),
    // 이 때에 다른 사람이 만든 링크로 참여했는지: 참여하면서 함께 끝난 링크예요(inviteLinkOut)
    joinedByOther: db.prepare('SELECT 1 FROM room_invite_links WHERE room_id = ? AND email = ? AND accepted_at = ? AND issued_by != ? LIMIT 1'),
    // 예전 서버는 참여한 뒤에도 같은 사람의 먼저 만든 링크를 남겼어요. 끝난 때는 참여한 때로 적어요(지금 서버가 참여할 때 하는 것과 같게)
    revokeLeftInvites: db.prepare(`UPDATE room_invite_links AS l SET revoked_at = (SELECT min(o.accepted_at) FROM room_invite_links o
        WHERE o.room_id = l.room_id AND o.email = l.email AND o.accepted_at >= l.created_at) WHERE l.revoked_at IS NULL AND l.accepted_at IS NULL AND l.expires_at > ?1
      AND EXISTS (SELECT 1 FROM room_invite_links o WHERE o.room_id = l.room_id AND o.email = l.email AND o.accepted_at >= l.created_at)`),
    // 예전 서버는 내보낸 사람의 링크도 남겼어요. 채널에 남은 나감 글(memberNote)로 가려요: 링크를 만든 뒤 그 채널에서 빠졌거나,
    // 그 공간의 채널에서 빠졌고 지금 그 공간 구성원이 아님. 나감 글은 한 번만 모아요(받는 사람이 없는 안내 글이라 messages_target 색인으로 찾음).
    revokeGoneInvites: db.prepare(`WITH open AS MATERIALIZED (
        SELECT l.id, l.room_id, l.created_at, r.space_id, u.id AS user_id FROM room_invite_links l JOIN rooms r ON r.id = l.room_id JOIN users u ON u.email = l.email
        WHERE l.revoked_at IS NULL AND l.accepted_at IS NULL AND l.expires_at > ?1),
      gone AS MATERIALIZED (
        SELECT m.room_id, r.space_id, m.author_id AS user_id, max(m.created_at) AS at FROM messages m CROSS JOIN rooms r ON r.id = m.room_id
        WHERE m.target_user_id IS NULL AND m.kind = 'system' AND m.author_id IN (SELECT user_id FROM open) AND m.created_at >= (SELECT min(created_at) FROM open)
          AND CASE WHEN json_valid(m.meta) THEN json_extract(m.meta, '$.event') END IN ('member_leave', 'member_removed') GROUP BY m.room_id, m.author_id)
      UPDATE room_invite_links SET revoked_at = ?1 WHERE id IN (
        SELECT o.id FROM open o JOIN gone g ON g.user_id = o.user_id AND g.space_id = o.space_id AND g.at >= o.created_at
        WHERE g.room_id = o.room_id OR NOT EXISTS (SELECT 1 FROM space_members s WHERE s.space_id = o.space_id AND s.user_id = o.user_id))`),

    // 예전 서버는 링크를 만든 사람이 빠져도 링크를 남겼어요(지금은 트리거 invite_link_* 가 그 자리에서 끝냄)
    revokeMakerGoneInvites: db.prepare(`UPDATE room_invite_links SET revoked_at = ?1 WHERE id IN (SELECT l.id FROM room_invite_links l JOIN rooms r ON r.id = l.room_id JOIN users u ON u.id = l.issued_by
      WHERE l.revoked_at IS NULL AND l.accepted_at IS NULL AND l.expires_at > ?1 AND (u.status != 'active' OR NOT EXISTS (SELECT 1 FROM members m WHERE m.room_id = l.room_id AND m.user_id = l.issued_by)
        OR NOT EXISTS (SELECT 1 FROM space_members s WHERE s.space_id = r.space_id AND s.user_id = l.issued_by)))`),

    // bot_alias: 사람의 봇 별칭(personal_bots, 없으면 NULL).
    members: db.prepare(`SELECT m.*, u.name, u.email, u.show_email, u.title, u.status_text, u.tone, u.photo_v, u.profile_v, (u.photo != '') AS has_photo, ${MASKED}, u.status AS user_status, pb.alias AS bot_alias FROM members m JOIN users u ON u.id = m.user_id LEFT JOIN personal_bots pb ON pb.user_id = m.user_id WHERE m.room_id = ? ORDER BY m.joined_at`),
    memberFull: db.prepare(`SELECT m.*, u.name, u.email, u.show_email, u.title, u.status_text, u.tone, u.photo_v, u.profile_v, (u.photo != '') AS has_photo, ${MASKED}, u.status AS user_status, pb.alias AS bot_alias FROM members m JOIN users u ON u.id = m.user_id LEFT JOIN personal_bots pb ON pb.user_id = m.user_id WHERE m.room_id = ? AND m.user_id = ?`),
    memberIds: db.prepare('SELECT user_id, from_id FROM members WHERE room_id = ?'),
    // 핵심 구성원(설계 H5): 꼭 넣을 사람(?2, 나를 맨 앞) 먼저, 그다음 역할이 있거나 봇을 쓰는 사람을 joined_at 순으로 ?3 명까지
    membersCore: db.prepare(`SELECT m.*, u.name, u.email, u.show_email, u.title, u.status_text, u.tone, u.photo_v, u.profile_v, (u.photo != '') AS has_photo, ${MASKED}, u.status AS user_status, pb.alias AS bot_alias FROM members m JOIN users u ON u.id = m.user_id LEFT JOIN personal_bots pb ON pb.user_id = m.user_id WHERE m.room_id = ?1 AND (m.user_id IN (SELECT value FROM json_each(?2)) OR m.role != '' OR m.ai != 'none')
      ORDER BY m.user_id = ?4 DESC, m.user_id IN (SELECT value FROM json_each(?2)) DESC, m.joined_at, m.user_id LIMIT ?3`),
    // 구성원 쪽(joined_at, user_id 순서, 색인 members_room_joined)
    membersPage: db.prepare(`SELECT m.*, u.name, u.email, u.show_email, u.title, u.status_text, u.tone, u.photo_v, u.profile_v, (u.photo != '') AS has_photo, ${MASKED}, u.status AS user_status, pb.alias AS bot_alias FROM members m JOIN users u ON u.id = m.user_id LEFT JOIN personal_bots pb ON pb.user_id = m.user_id WHERE m.room_id = ? ORDER BY m.joined_at, m.user_id LIMIT ?`),
    membersPageAfter: db.prepare(`SELECT m.*, u.name, u.email, u.show_email, u.title, u.status_text, u.tone, u.photo_v, u.profile_v, (u.photo != '') AS has_photo, ${MASKED}, u.status AS user_status, pb.alias AS bot_alias FROM members m JOIN users u ON u.id = m.user_id LEFT JOIN personal_bots pb ON pb.user_id = m.user_id WHERE m.room_id = ? AND (m.joined_at, m.user_id) > (?, ?) ORDER BY m.joined_at, m.user_id LIMIT ?`),
    membersByIds: db.prepare(`SELECT m.*, u.name, u.email, u.show_email, u.title, u.status_text, u.tone, u.photo_v, u.profile_v, (u.photo != '') AS has_photo, ${MASKED}, u.status AS user_status, pb.alias AS bot_alias FROM members m JOIN users u ON u.id = m.user_id LEFT JOIN personal_bots pb ON pb.user_id = m.user_id WHERE m.room_id = ? AND m.user_id IN (SELECT value FROM json_each(?))`),
    // 1:1 대화에서 워크스페이스에 없는 사람은 세지 않아요(줄은 남아 있음, roomSight.mjs)
    memberCount: db.prepare(`SELECT COUNT(*) AS n FROM members m JOIN rooms r ON r.id = m.room_id WHERE m.room_id = ? AND (r.kind != 'dm' OR ${inRoomSpace('m', 'r')})`),
    member: db.prepare('SELECT * FROM members WHERE room_id = ? AND user_id = ?'),
    upsertMember: db.prepare(`INSERT INTO members (room_id, user_id, role, ai, ai_status, last_read_id, joined_at, from_id, thread_floor, ai_chosen) VALUES (?, ?, ?, ?, 'offline', ?, ?, ?, ?, ?)
      ON CONFLICT(room_id, user_id) DO UPDATE SET role = excluded.role, ai = excluded.ai, ai_chosen = MAX(ai_chosen, excluded.ai_chosen)`),
    deleteMember: db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?'),
    setAiStatus: db.prepare('UPDATE members SET ai_status = ? WHERE room_id = ? AND user_id = ? AND ai_status != ?'),
    setAllOffline: db.prepare("UPDATE members SET ai_status = 'offline' WHERE user_id = ?"),
    setRead: db.prepare('UPDATE members SET last_read_id = MAX(last_read_id, ?) WHERE room_id = ? AND user_id = ?'),
    memberRooms: db.prepare('SELECT room_id FROM members WHERE user_id = ?'),
    setAgent: db.prepare('UPDATE members SET agent = ? WHERE room_id = ? AND user_id = ?'),
    setAiPinned: db.prepare('UPDATE members SET ai_pinned = ? WHERE room_id = ? AND user_id = ?'),
    // 나만 읽는 잠긴 값(user_sealed)
    sealedGet: db.prepare('SELECT rev, body, updated_at FROM user_sealed WHERE user_id = ? AND key = ?'),
    sealedList: db.prepare('SELECT key, rev, updated_at FROM user_sealed WHERE user_id = ? AND key LIKE ? ORDER BY key'),
    sealedCount: db.prepare('SELECT COUNT(*) AS n FROM user_sealed WHERE user_id = ?'),
    sealedBytes: db.prepare('SELECT COALESCE(SUM(LENGTH(body)), 0) AS n FROM user_sealed WHERE user_id = ? AND key != ?'),
    wsGet: db.prepare('SELECT state, platform, rev, sealed, updated_at FROM room_workspaces WHERE room_id = ? AND user_id = ?'),
    wsPut: db.prepare('INSERT INTO room_workspaces (room_id, user_id, state, platform, rev, sealed, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(room_id, user_id) DO UPDATE SET state = excluded.state, platform = excluded.platform, rev = excluded.rev, sealed = excluded.sealed, updated_at = excluded.updated_at'),
    wsDelete: db.prepare('DELETE FROM room_workspaces WHERE room_id = ? AND user_id = ?'),
    wsMine: db.prepare('SELECT w.room_id, w.state, w.platform, w.rev, w.sealed, w.updated_at FROM room_workspaces w JOIN members m ON m.room_id = w.room_id AND m.user_id = w.user_id WHERE w.user_id = ? ORDER BY w.room_id LIMIT 2000'),
    // 내 메모: 늘 user_id 로 묶어 읽고 써요(남의 메모 번호로는 아무것도 하지 못함)
    memoList: db.prepare('SELECT id, sealed, rev, pinned, created_at, updated_at FROM memos WHERE user_id = ? ORDER BY pinned DESC, created_at DESC, id LIMIT 1000'),
    memoGet: db.prepare('SELECT id, user_id, sealed, rev, pinned, created_at, updated_at FROM memos WHERE id = ? AND user_id = ?'),
    memoTaken: db.prepare('SELECT 1 FROM memos WHERE id = ?'),
    memoCount: db.prepare('SELECT COUNT(*) AS n FROM memos WHERE user_id = ?'),
    memoAdd: db.prepare('INSERT INTO memos (id, user_id, sealed, rev, pinned, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)'),
    memoEdit: db.prepare('UPDATE memos SET sealed = ?, rev = ?, updated_at = ? WHERE id = ? AND user_id = ? AND rev = ?'),
    memoPin: db.prepare('UPDATE memos SET pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?'),
    memoDelete: db.prepare('DELETE FROM memos WHERE id = ? AND user_id = ?'),
    sealedPut: db.prepare('INSERT INTO user_sealed (user_id, key, rev, body, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET rev = excluded.rev, body = excluded.body, updated_at = excluded.updated_at'),
    lastThreadOther: db.prepare('SELECT * FROM messages WHERE thread_id = ? AND author_id != ? AND deleted = 0 ORDER BY id DESC LIMIT 1'),
    // 봇끼리 대화를 멈출 때 볼 이 대화의 최근 봇 호출 글(meta 에 aiMentions 가 있는 글)
    recentBotCalls: db.prepare("SELECT id, meta FROM messages WHERE room_id = ? AND deleted = 0 AND kind = 'chat' AND meta LIKE '%\"aiMentions\"%' ORDER BY id DESC LIMIT ?"),

    messagesPage: db.prepare(MESSAGES_PAGE_SQL),
    messagesAfter: db.prepare(MESSAGES_AFTER_SQL),
    // ?4: 그 사람의 시작점(받을 수 없는 질문의 판정 요청은 세지 않음)
    firstUnread: db.prepare(`SELECT MIN(x.id) AS id FROM messages x WHERE x.room_id = ?1 AND x.thread_id IS NULL AND x.id > ?2 AND x.author_id != ?3 AND x.deleted = 0 AND x.kind NOT IN ('decision', 'system') AND ${linkedOk('x', '?4')} AND ${authorVisible('x', '?3')}`),
    unreadCount: db.prepare(`SELECT COUNT(*) AS n FROM messages x WHERE x.room_id = ?1 AND x.thread_id IS NULL AND x.id > ?2 AND x.author_id != ?3 AND x.deleted = 0 AND x.kind NOT IN ('decision', 'system') AND ${linkedOk('x', '?4')} AND ${authorVisible('x', '?3')}`),
    // 회사 관리자가 승인하는 신청(approval_by 'org')은 앱 관리자의 대기 수에 넣지 않습니다.
    pendingUsers: db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'pending' AND approval_by != 'org'"),
    activeCount: db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'"),
    insertFile: db.prepare('INSERT INTO files (id, room_id, size, uploaded_by, upload_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    fileByUpload: db.prepare('SELECT * FROM files WHERE room_id = ? AND uploaded_by = ? AND upload_id = ?'),
    file: db.prepare('SELECT * FROM files WHERE id = ?'),
    attachFile: db.prepare('UPDATE files SET message_id = ? WHERE id = ?'),
    filesOfMessage: db.prepare('SELECT * FROM files WHERE message_id = ?'),
    filesOfRoom: db.prepare('SELECT * FROM files WHERE room_id = ?'),
    dropFileContent: db.prepare('UPDATE files SET size = 0 WHERE id = ?'),
    // 그 가운데 내용이 남은 글
    unreadable: db.prepare(`${UNREADABLE} AND m.body != ''`),
    // 그 글에 딸린 공감과 게임(내용을 이미 지운 글의 것도). 수·참가자·비밀은 게임과 함께 지워집니다(ON DELETE CASCADE).
    dropUnreadableReactions: db.prepare(`DELETE FROM reactions WHERE message_id IN (${UNREADABLE})`),
    dropUnreadableGames: db.prepare(`DELETE FROM games WHERE message_id IN (${UNREADABLE}) RETURNING message_id`),
    dropContent: db.prepare("UPDATE messages SET body = '' WHERE id = ?"),
    dropReceipts: db.prepare('DELETE FROM receipts WHERE message_id = ?'),
    // 받았다는 확인(옛 앱용): 적어만 두고 아무것도 지우지 않습니다. 옛 앱의 따라잡기(GET /api/delivery)가 끝나게 하는 데만 씁니다.
    putReceipt: db.prepare(`INSERT INTO receipts (message_id, user_id, body_rev, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET body_rev = excluded.body_rev, created_at = excluded.created_at`),
    // 내가 받았다고 알릴 수 있는 글인지: 내가 지금 그 방의 구성원이고(공간 구성원), 내가 들어온 뒤의 글이며, 서버가 지금 갖고 있는 판이어야 합니다.
    ackable: db.prepare(`SELECT m.id FROM messages m JOIN members me ON me.room_id = m.room_id AND me.user_id = $me AND me.from_id < COALESCE(m.thread_id, m.id)
      JOIN rooms r ON r.id = m.room_id JOIN spaces s ON s.id = r.space_id AND s.deleted_at IS NULL
      JOIN space_members sm ON sm.space_id = r.space_id AND sm.user_id = $me
      WHERE m.id = $id AND m.body_rev = $rev AND ${HELD}`),
    // 옛 앱의 따라잡기용: 내가 받았다고 알리지 않은 글(내가 참여한 모든 방, 스레드 댓글·내가 쓴 글 포함). 글 번호 순으로 이어 받습니다.
    undelivered: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, t.name AS target_name FROM messages m
      JOIN members me ON me.room_id = m.room_id AND me.user_id = $me AND me.from_id < COALESCE(m.thread_id, m.id)
      JOIN rooms r ON r.id = m.room_id JOIN spaces s ON s.id = r.space_id AND s.deleted_at IS NULL
      JOIN space_members sm ON sm.space_id = r.space_id AND sm.user_id = $me
      JOIN users u ON u.id = m.author_id LEFT JOIN users t ON t.id = m.target_user_id
      WHERE m.id > $after AND ${HELD} AND ${linkedOk('m', 'me.from_id')}
        AND NOT EXISTS (SELECT 1 FROM receipts rc WHERE rc.message_id = m.id AND rc.user_id = $me AND rc.body_rev = m.body_rev)
      ORDER BY m.id LIMIT $limit`),
    deleteFile: db.prepare('DELETE FROM files WHERE id = ?'),
    reportByClient: db.prepare('SELECT * FROM moderation_reports WHERE reporter_id = ? AND client_id = ?'),
    reportById: db.prepare('SELECT * FROM moderation_reports WHERE id = ?'),
    reportCount: db.prepare('SELECT COUNT(*) AS n FROM moderation_reports WHERE reporter_id = ? AND created_at > ?'),
    reportMatching: db.prepare(`SELECT * FROM moderation_reports WHERE reporter_id = ? AND created_at > ?
      AND target_user_id = ? AND kind = ? AND room_id IS ? AND message_id IS ? AND body_rev IS ? AND reason = ?
      AND excerpt = ? AND note = ? AND consent_version = ? ORDER BY id DESC LIMIT 1`),
    reportInsert: db.prepare(`INSERT INTO moderation_reports
      (client_id, reporter_id, target_user_id, kind, room_id, message_id, body_rev, reason, excerpt, note, consent_version, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    myReports: db.prepare('SELECT * FROM moderation_reports WHERE reporter_id = ? AND (?2 = 0 OR id < ?2) ORDER BY id DESC LIMIT ?3'),
    // ?4: 뺄 대상(ownReportsOf), ?5: 보는 앱 관리자. 본인에 대한 신고는 본인이 저장한 상태로 거르고 세요(reportOut 과 같게).
    adminReports: db.prepare(`SELECT * FROM moderation_reports WHERE (?1 = 0 OR id < ?1)
      AND (?2 = '' OR CASE WHEN target_user_id = ?5 THEN COALESCE(own_status, status) ELSE status END = ?2) AND target_user_id IS NOT ?4 ORDER BY id DESC LIMIT ?3`),
    otherAppAdmin: db.prepare("SELECT 1 AS x FROM users WHERE is_admin = 1 AND status = 'active' AND id != ? LIMIT 1"),
    // closed_at: 지금 상태로 처리를 끝낸 때. 메모만 고치거나 그대로 다시 저장하면 그대로이고, 기각에서 처리 완료처럼 결론이 바뀌면 새로 적어요(보관 기한과 settledSince 가 봐요)
    reportUpdate: db.prepare(`UPDATE moderation_reports SET status = ?1, resolution_note = ?2, resolved_by = ?3,
      own_status = NULL, own_note = '', updated_at = ?4, version = version + 1,
      closed_at = CASE WHEN ?1 IN ('resolved', 'dismissed') THEN CASE WHEN status = ?1 THEN COALESCE(closed_at, ?4) ELSE ?4 END ELSE NULL END
      WHERE id = ?5 AND version = ?6`),
    reportOwn: db.prepare('UPDATE moderation_reports SET own_status = ?, own_note = ?, version = version + 1 WHERE id = ? AND version = ?'),
    reportOverdue: db.prepare(`SELECT COUNT(*) AS n FROM moderation_reports WHERE created_at <= ?1 AND target_user_id IS NOT ?2
      AND ((status = 'new' AND target_user_id IS NOT ?3) OR (target_user_id = ?3 AND COALESCE(own_status, status) = 'new'))`),
    purgeReports: db.prepare("DELETE FROM moderation_reports WHERE closed_at IS NOT NULL AND closed_at <= ? AND status IN ('resolved', 'dismissed')"),
    myBlocks: db.prepare(`SELECT b.target_id AS userId, u.name, u.email, b.created_at AS createdAt FROM user_blocks b
      JOIN users u ON u.id = b.target_id WHERE b.user_id = ? ORDER BY b.created_at DESC, b.target_id`),
    blockIds: db.prepare('SELECT target_id AS userId FROM user_blocks WHERE user_id = ?'),
    putBlock: db.prepare('INSERT OR IGNORE INTO user_blocks (user_id, target_id, created_at) VALUES (?, ?, ?)'),
    removeBlock: db.prepare('DELETE FROM user_blocks WHERE user_id = ? AND target_id = ?'),
    hasBlock: db.prepare('SELECT created_at AS createdAt FROM user_blocks WHERE user_id = ? AND target_id = ?'),
    hasBlocks: db.prepare('SELECT 1 FROM user_blocks WHERE user_id = ? LIMIT 1'),
    blockersOf: db.prepare('SELECT user_id FROM user_blocks WHERE target_id = ?'),
    blockersAmong: db.prepare('SELECT DISTINCT user_id FROM user_blocks WHERE user_id IN (SELECT value FROM json_each(?))'),
    pairBlocked: db.prepare('SELECT 1 FROM user_blocks WHERE (user_id = ?1 AND target_id = ?2) OR (user_id = ?2 AND target_id = ?1) LIMIT 1'),
    insertFeedback: db.prepare('INSERT INTO feedback (user_id, kind, title, body, app_version, os, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    feedback: db.prepare('SELECT f.*, u.name AS user_name, u.real_name AS user_real_name, u.email AS user_email FROM feedback f JOIN users u ON u.id = f.user_id WHERE f.id = ?'),
    feedbackList: db.prepare(`SELECT f.*, u.name AS user_name, u.real_name AS user_real_name, u.email AS user_email FROM feedback f JOIN users u ON u.id = f.user_id WHERE ($before = 0 OR f.id < $before) AND ($status = '' OR f.status = $status) ORDER BY f.id DESC LIMIT $limit`),
    feedbackSince: db.prepare('SELECT COUNT(*) AS n FROM feedback WHERE user_id = ? AND created_at > ?'),
    // 끝냄(done)으로 바꾼 때를 적어 둡니다(이미 끝낸 요청이면 처음 끝낸 때를 그대로, 다시 열면 지움).
    setFeedbackStatus: db.prepare("UPDATE feedback SET status = ?1, done_at = CASE WHEN ?1 = 'done' THEN CASE WHEN done_at = '' THEN ?2 ELSE done_at END ELSE '' END WHERE id = ?3"),
    // 끝냈는데 끝낸 때가 비어 있는 요청(이 열을 넣기 전에 끝낸 것): 처음 본 때를 끝낸 때로 적습니다(그때부터 보관 기한을 셈).
    markDoneAt: db.prepare("UPDATE feedback SET done_at = ? WHERE status = 'done' AND done_at = ''"),
    // 끝낸 지 오래된 요청의 첨부
    oldFeedbackFiles: db.prepare("SELECT x.* FROM feedback_files x JOIN feedback f ON f.id = x.feedback_id WHERE f.status = 'done' AND f.done_at != '' AND f.done_at < ?"),
    deleteFeedbackFile: db.prepare('DELETE FROM feedback_files WHERE id = ?'),
    submitFeedback: db.prepare("UPDATE feedback SET submitted_at = ? WHERE id = ? AND submitted_at = ''"),
    issueClaim: db.prepare("UPDATE feedback SET issue_state = 'pending', issue_tries = issue_tries + 1, issue_at = ? WHERE id = ?"),
    issueDone: db.prepare("UPDATE feedback SET issue_state = 'created', issue_iid = ?, issue_url = ?, issue_error = '' WHERE id = ?"),
    issueFailed: db.prepare("UPDATE feedback SET issue_state = 'failed', issue_error = ? WHERE id = ?"),
    issueReset: db.prepare("UPDATE feedback SET issue_state = 'pending', issue_tries = 0, issue_error = '', issue_at = '' WHERE id = ? AND issue_state != 'created' AND issue_state != 'closed'"),
    issueDue: db.prepare("SELECT f.*, u.name AS user_name, u.real_name AS user_real_name, u.email AS user_email FROM feedback f JOIN users u ON u.id = f.user_id WHERE f.issue_state IN ('pending', 'failed') AND f.issue_tries < ? ORDER BY f.id LIMIT 20"),
    issueOpen: db.prepare("SELECT id, issue_iid, issue_at, status FROM feedback WHERE issue_state = 'created' AND issue_iid IS NOT NULL"),
    feedbackExportsOf: db.prepare("SELECT id, issue_url, body, issue_tries FROM feedback WHERE user_id = ? AND (issue_url != '' OR issue_tries > 0)"),
    issueClosed: db.prepare("UPDATE feedback SET issue_state = 'closed', status = 'done', done_at = CASE WHEN done_at = '' THEN ?1 ELSE done_at END WHERE id = ?2"),
    deleteFeedback: db.prepare('DELETE FROM feedback WHERE id = ?'),
    feedbackFiles: db.prepare('SELECT * FROM feedback_files WHERE feedback_id = ? ORDER BY created_at, rowid'),
    feedbackFile: db.prepare('SELECT * FROM feedback_files WHERE id = ? AND feedback_id = ?'),
    insertFeedbackFile: db.prepare('INSERT INTO feedback_files (id, feedback_id, name, mime, size, path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    staleFiles: db.prepare('SELECT * FROM files WHERE message_id IS NULL AND created_at < ?'),
    message: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, t.name AS target_name FROM messages m
      JOIN users u ON u.id = m.author_id LEFT JOIN users t ON t.id = m.target_user_id WHERE m.id = ?`),
    // q.message 를 여러 글에 한 번에(번호 JSON 배열)
    messagesByIds: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, t.name AS target_name FROM messages m
      JOIN users u ON u.id = m.author_id LEFT JOIN users t ON t.id = m.target_user_id WHERE m.id IN (SELECT value FROM json_each(?))`),
    pendingAiMentions: db.prepare(`SELECT m.room_id AS roomId, m.id AS messageId
      FROM members me JOIN rooms r ON r.id = me.room_id AND r.archived = 0
      JOIN spaces s ON s.id = r.space_id AND s.deleted_at IS NULL
      JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = me.user_id
      JOIN messages m ON m.room_id = me.room_id AND m.id > me.ai_from_id AND COALESCE(m.thread_id, m.id) > me.from_id
      WHERE me.user_id = $user AND me.ai != 'none' AND m.kind = 'chat' AND m.deleted = 0
        AND ${authorVisible('m', '$user')}
        AND json_type(m.meta, '$.aiMentions') = 'array'
        AND EXISTS (SELECT 1 FROM json_each(m.meta, '$.aiMentions') WHERE value = $user)
        AND (json_extract(m.meta, '$.aiMentionStates.' || me.user_id) IS NULL
          OR json_extract(m.meta, '$.aiMentionStates.' || me.user_id) = 'pending'
          OR (json_extract(m.meta, '$.aiMentionStates.' || me.user_id) IN ('working','review','waiting')
            AND (json_extract(m.meta, '$.aiMentionClaims.' || me.user_id || '.at') IS NULL
              OR (strftime('%s','now') - strftime('%s', json_extract(m.meta, '$.aiMentionClaims.' || me.user_id || '.at'))) >= ${CLAIM_MS / 1000})))
        AND NOT EXISTS (SELECT 1 FROM message_client_receipts rc WHERE rc.room_id = m.room_id AND rc.user_id = $user
          AND rc.client_id = ('ai-mention-' || m.id || '-' || me.user_id))
      ORDER BY m.id`),
    clientReceipt: db.prepare('SELECT first_id, message_ids FROM message_client_receipts WHERE user_id = ? AND room_id = ? AND client_id = ?'),
    setClientReceiptMessages: db.prepare('UPDATE message_client_receipts SET message_ids = ? WHERE user_id = ? AND room_id = ? AND client_id = ?'),
    insertClientReceipt: db.prepare('INSERT INTO message_client_receipts (user_id, room_id, client_id, first_id, message_ids) VALUES (?, ?, ?, ?, ?)'),
    dropClientReceipt: db.prepare('DELETE FROM message_client_receipts WHERE user_id = ? AND room_id = ? AND client_id = ?'),
    planApproveReceipt: db.prepare('SELECT task_count AS tasks, question_count AS questions, reused_count AS reused FROM plan_approve_receipts WHERE user_id = ? AND room_id = ? AND client_id = ?'),
    insertPlanApproveReceipt: db.prepare('INSERT INTO plan_approve_receipts (user_id, room_id, client_id, task_count, question_count, reused_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    bumpPlanRevision: db.prepare('UPDATE rooms SET plan_revision = plan_revision + 1 WHERE id = ?'),
    quoteOriginals: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, t.name AS target_name FROM messages m
      JOIN users u ON u.id = m.author_id LEFT JOIN users t ON t.id = m.target_user_id
      WHERE m.room_id = ? AND m.id IN (SELECT value FROM json_each(?))`),
    questionActivityIds: db.prepare(`SELECT id FROM messages WHERE room_id = ? AND (${QUESTION_LINK_SQL}) = ? AND author_id = ?
      AND deleted = 0 AND (${QUESTION_LINK_SQL}) IS NOT NULL AND id > ? AND id < ? ORDER BY id DESC LIMIT ?`),
    answerVersions: db.prepare(`SELECT id, body_rev FROM messages WHERE room_id = ? AND (${QUESTION_LINK_SQL}) = ? AND author_id = ?
      AND deleted = 0 AND kind IN ('chat','ai_draft','decision') AND (${QUESTION_LINK_SQL}) IS NOT NULL AND id > ? ORDER BY id`),
    childOf: db.prepare('SELECT * FROM messages WHERE parent_id = ? AND kind = ? AND deleted = 0 ORDER BY id DESC LIMIT 1'),
    insertMessage: db.prepare(`INSERT INTO messages (room_id, kind, author_id, author_is_ai, author_role, target_user_id, parent_id, body, key_version, meta, created_at, thread_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    // 고치면 내용의 판 번호를 올립니다(앞 판을 받았다는 확인은 더 세지 않고, 새 내용을 다시 전달합니다).
    editMessage: db.prepare('UPDATE messages SET body = ?, key_version = ?, edited_at = ?, body_rev = body_rev + 1 WHERE id = ?'),
    // 지운 글은 잠긴 내용도 바로 지웁니다.
    deleteMessage: db.prepare("UPDATE messages SET deleted = 1, body = '', edited_at = ?, delete_sig = ? WHERE id = ?"),
    // Limit after resolving each question's recipients so answered rows do not displace older open work.
    // Start each lookup from the short JSON target list. Unary + on m.id removes
    // SQLite column affinity so both JSON expression indexes can seek by question id.
    pendingDecisionQuestions: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot,
      (SELECT json_group_array(member.user_id)
       FROM json_each(CASE WHEN json_array_length(m.meta, '$.targets') > 0 THEN json_extract(m.meta, '$.targets')
                           ELSE json_array(json_object('userId', m.target_user_id)) END) target
       CROSS JOIN members member ON member.room_id = m.room_id AND member.user_id = json_extract(target.value, '$.userId')
       JOIN users person ON person.id = member.user_id AND person.status = 'active'
       JOIN space_members sm ON sm.space_id = $space AND sm.user_id = member.user_id
       WHERE m.id > member.from_id
         AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.user_id = $viewer AND b.target_id = member.user_id)
         AND NOT EXISTS (SELECT 1 FROM json_each(m.meta, '$.closedBy') c WHERE c.value = member.user_id)
         AND NOT EXISTS (SELECT 1 FROM messages rq WHERE rq.room_id = m.room_id AND rq.kind = 'decision_request'
           AND rq.deleted = 0 AND json_extract(rq.meta, '$.questionId') = +m.id AND rq.target_user_id = member.user_id)
         AND (json_extract(m.meta, '$.consult') IS NOT NULL OR NOT EXISTS
           (SELECT 1 FROM messages a WHERE a.room_id = m.room_id AND (${QUESTION_LINK_SQL}) = +m.id
            AND a.author_id = member.user_id AND a.kind IN ('chat','ai_draft') AND a.deleted = 0 AND (${QUESTION_LINK_SQL}) IS NOT NULL))
      ) AS pending_ids
      FROM messages m JOIN users u ON u.id = m.author_id
      WHERE m.room_id = $room AND m.kind = 'question' AND m.deleted = 0 AND m.id > $from
        AND (m.thread_id IS NULL OR m.thread_id > $from)
        AND json_extract(m.meta, '$.needsDecision') = 1 AND json_extract(m.meta, '$.closed') IS NULL
        AND ${authorVisible('m', '$viewer')} AND pending_ids != '[]'
      ORDER BY m.id DESC LIMIT 51`),
    openQuestionsFor: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, NULL AS target_name FROM messages m JOIN users u ON u.id = m.author_id
      WHERE m.room_id = $room AND m.kind = 'question' AND m.deleted = 0 AND m.id > $from AND m.created_at > $since
        AND ${authorVisible('m', '$me')} AND ${PENDING_FOR_ME}
      ORDER BY m.id`),
    // 이 사람이 이 질문에 올린 가장 최근 AI 답
    draftBy: db.prepare("SELECT * FROM messages WHERE parent_id = ? AND kind = 'ai_draft' AND deleted = 0 AND author_id = ? ORDER BY id DESC LIMIT 1"),
    // 대기 상태를 확인할 때는 답변 본문 없이 AI 답·스레드 댓글·답장을 각각의 인덱스에서 찾습니다.
    hasAnswerBy: db.prepare(`SELECT 1 FROM messages WHERE parent_id = $question AND author_id = $target AND kind = 'ai_draft' AND deleted = 0
      UNION ALL SELECT 1 FROM messages WHERE thread_id = $question AND author_id = $target AND room_id = $room AND kind = 'chat' AND deleted = 0
      UNION ALL SELECT 1 FROM messages WHERE json_extract(meta, '$.replyTo') = $question AND author_id = $target AND room_id = $room AND kind = 'chat' AND deleted = 0
      LIMIT 1`),
    // "내 차례": 내 판정을 기다리는 요청, 나에게 온 답 없는 질문, 내가 하고 답·판정을 기다리는 질문(내가 속한 모든 공간·방)
    turnRequests: db.prepare(`SELECT m.*, r.title AS room_title, r.kind AS room_kind, r.space_id, s.name AS space_name,
        NULLIF(json_extract(m.meta, '$.dueAt'), '') AS due_at FROM messages m ${MY_ROOMS}
      WHERE m.kind = 'decision_request' AND m.target_user_id = $me AND r.archived = 0 AND s.deleted_at IS NULL
        AND ${authorVisible('m', '$me')}
        AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.user_id = $me AND b.target_id = json_extract(m.meta, '$.askerId'))
        AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.request_id = m.id)
      ORDER BY ${RECEIVED_TURN_ORDER} LIMIT 200`),
    turnQuestions: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, r.title AS room_title, r.kind AS room_kind, r.space_id, s.name AS space_name,
        NULLIF(json_extract(m.meta, '$.dueAt'), '') AS due_at
      FROM messages m JOIN users u ON u.id = m.author_id ${MY_ROOMS}
      WHERE m.kind = 'question' AND m.deleted = 0 AND m.created_at > $since AND r.archived = 0 AND s.deleted_at IS NULL
        AND ${authorVisible('m', '$me')} AND ${PENDING_FOR_ME} ORDER BY ${RECEIVED_TURN_ORDER} LIMIT 200`),
    turnAsked: db.prepare(`SELECT m.*, r.title AS room_title, r.kind AS room_kind, r.space_id, s.name AS space_name FROM messages m ${MY_ROOMS}
      WHERE m.kind = 'question' AND m.author_id = $me AND m.deleted = 0 AND m.created_at > $since AND r.archived = 0 AND s.deleted_at IS NULL
      ORDER BY NULLIF(json_extract(m.meta, '$.dueAt'), '') ASC NULLS LAST, m.id DESC`),
    // 기한이 달린 열린 판정 요청과, 기한이 달렸는데 아직 답이 다 오지 않은 질문(기한 알림에 씀)
    dueRequests: db.prepare(`SELECT m.* FROM messages m JOIN rooms r ON r.id = m.room_id
      WHERE m.kind = 'decision_request' AND r.archived = 0 AND json_extract(m.meta, '$.dueAt') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.request_id = m.id)`),
    dueQuestions: db.prepare(`SELECT m.* FROM messages m JOIN rooms r ON r.id = m.room_id
      WHERE m.kind = 'question' AND m.deleted = 0 AND r.archived = 0 AND json_extract(m.meta, '$.dueAt') > ?
        AND json_extract(m.meta, '$.dueDone') IS NULL`),
    // 방 전체의 판정(내보내기): 닫히거나 새 답으로 바뀐 요청은 뺍니다.
    exportDecisions: db.prepare(exportDecisionsSql + ' ORDER BY d.id'),
    exportDecision: db.prepare(exportDecisionsSql + ' AND d.request_id = ?'),
    setAiGuide: db.prepare('UPDATE rooms SET ai_guide = ?, ai_guide_key = ?, ai_guide_by = ?, updated_at = ? WHERE id = ?'),
    setLink: db.prepare('UPDATE rooms SET link = ?, link_key = ?, link_by = ?, updated_at = ? WHERE id = ?'),
    setQuestionContext: db.prepare('UPDATE rooms SET question_context = ?, updated_at = ? WHERE id = ?'),
    setHistoryVisible: db.prepare('UPDATE rooms SET history_visible = ?, updated_at = ? WHERE id = ?'),
    setMeta: db.prepare('UPDATE messages SET meta = ? WHERE id = ?'),
    // 두 사람이 이 방에서 최근에 쓴 글(질문·대화): AI 끼리 이어진 질문 수를 세는 데 씁니다.
    pairRecent: db.prepare(`SELECT kind, author_is_ai FROM messages WHERE room_id = ? AND deleted = 0
      AND kind IN ('question', 'chat', 'decision', 'redraft') AND author_id IN (?, ?) ORDER BY id DESC LIMIT 8`),
    setAiFrom: db.prepare('UPDATE members SET ai_from_id = ? WHERE room_id = ? AND user_id = ?'),
    maxMessageId: db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM messages WHERE room_id = ?'),
    purgeFailures: db.prepare('DELETE FROM login_failures WHERE at < ?'),
    hasExpired: db.prepare('SELECT 1 FROM sessions WHERE user_id = ? AND expires_at < ? LIMIT 1'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
    // 스레드(댓글)
    threadRepliesBefore: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, NULL AS target_name FROM messages m JOIN users u ON u.id = m.author_id
      WHERE m.thread_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`),
    threadRepliesAfter: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, NULL AS target_name FROM messages m JOIN users u ON u.id = m.author_id
      WHERE m.thread_id = ? AND m.id > ? ORDER BY m.id ASC LIMIT ?`),
    threadRepliesLatest: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, NULL AS target_name FROM messages m JOIN users u ON u.id = m.author_id
      WHERE m.thread_id = ? ORDER BY m.id DESC LIMIT ?`),
    threadReply: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, NULL AS target_name FROM messages m JOIN users u ON u.id = m.author_id
      WHERE m.thread_id = ? AND m.id = ?`),
    repliesOfRoots: db.prepare(`SELECT m.*, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot, NULL AS target_name FROM messages m JOIN users u ON u.id = m.author_id
      WHERE m.thread_id IN (SELECT value FROM json_each(?1)) AND m.id > ?2 ORDER BY m.id ASC LIMIT ?3`),
    threadCopies: db.prepare(`SELECT * FROM messages WHERE kind = 'chat' AND deleted = 0 AND json_extract(meta, '$.fromThreadReply') = ? AND json_extract(meta, '$.fromThreadReply') IS NOT NULL
      AND room_id = ? AND author_id = ?`),
    threadReplyExistsBefore: db.prepare('SELECT 1 AS x FROM messages WHERE thread_id = ? AND id < ? LIMIT 1'),
    threadReplyExistsAfter: db.prepare('SELECT 1 AS x FROM messages WHERE thread_id = ? AND id > ? LIMIT 1'),
    threadStats: db.prepare(`SELECT thread_id, COUNT(*) AS n, MAX(id) AS last_id, MAX(created_at) AS last_at FROM messages x
      WHERE thread_id IN (SELECT value FROM json_each(?1)) AND deleted = 0 AND ${authorVisible('x', '?2')} GROUP BY thread_id`),
    threadAuthors: db.prepare(`SELECT DISTINCT thread_id, author_id FROM messages x
      WHERE thread_id IN (SELECT value FROM json_each(?1)) AND deleted = 0 AND ${authorVisible('x', '?2')}`),
    threadUnreadMany: db.prepare(THREAD_UNREAD_SQL),
    // othersEver: 이 방에 나 말고 다른 사람이 있었던 적(구성원·글·할 일)
    otherMember: db.prepare('SELECT 1 FROM members WHERE room_id = ? AND user_id != ? LIMIT 1'),
    otherAuthor: db.prepare('SELECT 1 FROM messages WHERE room_id = ? AND author_id != ? LIMIT 1'),
    otherTask: db.prepare('SELECT 1 FROM tasks WHERE room_id = ? AND (owner_id != ? OR COALESCE(created_by, owner_id) != ?) LIMIT 1'),
    threadRead: db.prepare('SELECT last_read_id FROM thread_reads WHERE user_id = ? AND thread_id = ?'),
    threadReadsOf: db.prepare('SELECT thread_id, last_read_id FROM thread_reads WHERE user_id = ? AND thread_id IN (SELECT value FROM json_each(?))'),
    unreadThreads: db.prepare(UNREAD_THREADS_SQL),
    myThreads: myThreadsQueries(db),
    lastMessageId: db.prepare('SELECT MAX(id) AS id FROM messages'),
    setThreadRead: db.prepare(`INSERT INTO thread_reads (user_id, thread_id, last_read_id) VALUES (?, ?, ?)
      ON CONFLICT(user_id, thread_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)`),
    setReadAll: db.prepare('UPDATE members SET last_read_id = MAX(last_read_id, ?), thread_floor = MAX(thread_floor, ?) WHERE room_id = ? AND user_id = ?'),
    setThreadFloor: db.prepare('UPDATE members SET thread_floor = ? WHERE room_id = ? AND user_id = ?'),
    clearMember: db.prepare('UPDATE members SET from_id = MAX(from_id, ?1), last_read_id = MAX(last_read_id, ?1), thread_floor = MAX(thread_floor, ?1) WHERE room_id = ?2 AND user_id = ?3'),
    // 반응·고정
    reactionsOf: db.prepare(`SELECT r.message_id, r.emoji, r.user_id, u.name FROM reactions r JOIN users u ON u.id = r.user_id
      WHERE r.message_id IN (SELECT value FROM json_each(?)) ORDER BY r.created_at, r.rowid`),
    reaction: db.prepare('SELECT 1 AS x FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'),
    addReaction: db.prepare('INSERT OR IGNORE INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)'),
    dropReactions: db.prepare('DELETE FROM reactions WHERE message_id = ?'),
    removeReaction: db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'),
    pollVotesOf: db.prepare(`SELECT v.message_id, v.choice, v.user_id, u.name FROM poll_votes v JOIN users u ON u.id = v.user_id
      WHERE v.message_id IN (SELECT value FROM json_each(?)) ORDER BY v.created_at, v.rowid`),
    clearPollVotes: db.prepare('DELETE FROM poll_votes WHERE message_id = ? AND user_id = ?'),
    dropPollVotes: db.prepare('DELETE FROM poll_votes WHERE message_id = ?'),
    addPollVote: db.prepare('INSERT OR IGNORE INTO poll_votes (message_id, user_id, choice, created_at) VALUES (?, ?, ?, ?)'),
    pins: db.prepare(`SELECT p.*, pu.name AS pinned_by_name, m.body, m.key_version, m.kind, m.author_id, m.author_is_ai, m.meta AS message_meta, m.created_at AS message_at, u.name AS author_name, (u.bot_room IS NOT NULL) AS author_bot
      FROM pins p JOIN messages m ON m.id = p.message_id JOIN users u ON u.id = m.author_id JOIN users pu ON pu.id = p.pinned_by
      WHERE p.room_id = ? AND p.message_id > ? AND m.deleted = 0 ORDER BY p.created_at DESC, p.message_id DESC`),
    pin: db.prepare('SELECT * FROM pins WHERE message_id = ?'),
    pinCount: db.prepare('SELECT COUNT(*) AS n FROM pins WHERE room_id = ?'),
    addPin: db.prepare('INSERT OR IGNORE INTO pins (message_id, room_id, pinned_by, created_at) VALUES (?, ?, ?, ?)'),
    removePin: db.prepare('DELETE FROM pins WHERE message_id = ?'),
    // 사용자별 방 설정(즐겨찾기·알림 끄기)
    pref: db.prepare('SELECT favorite, muted, mute_off FROM room_prefs WHERE user_id = ? AND room_id = ?'),
    setPref: db.prepare(`INSERT INTO room_prefs (user_id, room_id, favorite, muted, mute_off) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, room_id) DO UPDATE SET favorite = excluded.favorite, muted = excluded.muted, mute_off = excluded.mute_off`),
    // 1:1 대화
    roomByDm: db.prepare('SELECT * FROM rooms WHERE dm_key = ?'),
    roomsWithContext: db.prepare('SELECT * FROM rooms WHERE question_context = 1'),
    dmPeer: db.prepare(`SELECT u.id, u.name, u.status_text, u.tone, u.photo_v, u.profile_v, (u.photo != '') AS has_photo, ${MASKED} FROM members m JOIN users u ON u.id = m.user_id WHERE m.room_id = ? AND m.user_id != ? LIMIT 1`),
    setMustChange: db.prepare('UPDATE users SET must_change = ? WHERE id = ?'),
    setReset: db.prepare('UPDATE users SET must_change = 1, reset_at = ?, reset_by = ? WHERE id = ?'),
    // 감사 기록: 서버 관리자가 한 일을 누가·무엇을·언제로 남깁니다.
    insertAudit: db.prepare('INSERT INTO audit (at, actor_id, actor_name, action, target_id, target_name, space_id, space_name, detail, actor_email, target_email, org) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    recentAudit: db.prepare(`SELECT a.* FROM audit a WHERE (?1 = 0 OR a.id < ?1) AND (a.space_id IS NULL OR EXISTS (
      SELECT 1 FROM spaces s WHERE s.id = a.space_id AND s.is_default = 1
    )) AND (a.action NOT GLOB 'org.*' OR a.action IN ('org.directory_hide', 'org.directory_show') OR (a.action IN ('org.admin_grant', 'org.admin_revoke', 'org.sub_revoke', 'org.auto_approve_off')
      AND EXISTS (SELECT 1 FROM users ua WHERE ua.id = a.actor_id AND ua.is_admin = 1 AND NOT (ua.org_admin > 0 AND substr(ua.email, instr(ua.email, '@') + 1) = a.detail))))
    ORDER BY a.id DESC LIMIT ?2`),
    // 그 사람의 사용을 마지막으로 바꾼 기록 한 줄. 사용 중지를 되돌릴 때, 내가 한 중지가 아직 마지막인지 봐요.
    lastUse: db.prepare(`SELECT id, at, actor_id, action FROM audit WHERE target_id = ?
      AND action IN ('user.disable', 'user.enable', 'user.approve', 'user.reject', 'org.approve', 'org.reject') ORDER BY id DESC LIMIT 1`),
    // 그 뒤로 새로 처리 완료가 된, 다른 관리자가 맡은 그 사람에 대한 신고(전에 닫힌 신고의 메모만 고친 것은 아니에요)
    settledSince: db.prepare("SELECT 1 FROM moderation_reports WHERE target_user_id = ? AND status = 'resolved' AND resolved_by != ? AND closed_at > ? LIMIT 1"),
    // 한 회사의 기록(회사 관리자): 적을 때의 회사로 거르고, 보일 일만.
    orgAudit: db.prepare(`SELECT * FROM audit WHERE org = ?1 AND org != '' AND (?2 = 0 OR id < ?2) AND action IN (${ORG_AUDIT.map((a) => `'${a}'`).join(', ')}) ORDER BY id DESC LIMIT ?3`),
    // 구성원이 한 명도 없는 방(공간에서 빠지며 혼자 있던 방이 남은 경우)
    orphanRooms: db.prepare(`SELECT r.*, u.name AS creator_name FROM rooms r JOIN users u ON u.id = r.created_by
      WHERE r.space_id = ? AND r.kind != 'dm' AND NOT EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id) ORDER BY r.updated_at DESC`),
    // 공개 채널 둘러보기: 이 공간의 보관되지 않은 공개 채널 가운데 내가 구성원이 아니고 구성원이 한 명 이상 있는 것(구성원이 없으면 들어와도 메시지를 열어 줄 사람이 없음)
    publicRooms: db.prepare(`SELECT r.id, r.title, r.description, r.kind, r.updated_at, (SELECT COUNT(*) FROM members m WHERE m.room_id = r.id) AS member_count FROM rooms r
      WHERE r.space_id = ? AND r.kind != 'dm' AND r.visibility = 'public' AND r.archived = 0
        AND NOT EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id AND m.user_id = ?)
        AND EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id)
      ORDER BY r.updated_at DESC LIMIT 500`),
    setVisibility: db.prepare('UPDATE rooms SET visibility = ?, updated_at = ? WHERE id = ?'),
    // 모두 나가서 구성원이 한 명도 없게 된, 보관되지 않은 방(1:1 대화 제외): 서버를 켤 때 한 번 찾아 지웁니다(purgeEmpty). 보관된 방은 건드리지 않습니다.
    emptyRooms: db.prepare("SELECT r.* FROM rooms r WHERE r.kind != 'dm' AND r.archived = 0 AND NOT EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id) ORDER BY r.id"),
    roomMessageCount: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ?'),
    dropMemberRoomKeys: db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?'),
    archiveRoom: db.prepare('UPDATE rooms SET archived = 1, updated_at = ? WHERE id = ?'),
    setArchived: db.prepare('UPDATE rooms SET archived = ?, updated_at = ? WHERE id = ?'),
    allSpaceMembers: db.prepare(`SELECT u.*, sm.is_admin AS space_admin, sm.joined_at FROM space_members sm JOIN users u ON u.id = sm.user_id
      WHERE sm.space_id = ? AND u.status != 'pending' ORDER BY (u.status != 'active'), sm.is_admin DESC, u.name`),
    // 팀 공간
    defaultSpace: db.prepare('SELECT * FROM spaces WHERE is_default = 1'),
    space: db.prepare('SELECT * FROM spaces WHERE id = ?'),
    liveSiblingByName: db.prepare(`SELECT id FROM spaces WHERE deleted_at IS NULL AND is_default = 0
      AND org = ? AND parent_id IS ? AND name = ? COLLATE NOCASE`),
    // 회사 것이 아닌 맨 위 워크스페이스: 내가 구성원인 곳끼리만 견줘요
    myLiveSiblingByName: db.prepare(`SELECT s.id FROM spaces s JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = ?
      WHERE s.deleted_at IS NULL AND s.is_default = 0 AND s.org = '' AND s.parent_id IS ? AND s.name = ? COLLATE NOCASE`),
    ownSpaceCount: db.prepare("SELECT COUNT(*) AS n FROM spaces WHERE created_by = ? AND org = '' AND is_default = 0 AND deleted_at IS NULL"),
    insertSpace: db.prepare('INSERT INTO spaces (name, description, is_default, created_by, created_at, org, parent_id) VALUES (?, ?, 0, ?, ?, ?, ?)'),
    updateSpace: db.prepare('UPDATE spaces SET name = ?, description = ?, default_stages = ? WHERE id = ?'),
    // 회사 전용이 되며 넘겨받을 사람이 없어 닫아 둔 워크스페이스(deleted_by 가 빈 값. 사람이 지운 것에는 지운 사람이 있어요)
    closedSpacesOf: db.prepare(`SELECT s.* FROM spaces s JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = ? AND sm.is_admin = 1
      WHERE s.deleted_at IS NOT NULL AND s.deleted_by IS NULL AND s.org = '' AND s.is_default = 0 ORDER BY s.id`),
    setSpaceDeleted: db.prepare('UPDATE spaces SET deleted_at = ?, deleted_by = ? WHERE id = ?'),
    mySpaces: db.prepare(`SELECT s.*, sm.is_admin AS my_admin FROM spaces s JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = ?
      WHERE s.deleted_at IS NULL ORDER BY s.is_default DESC, s.name`),
    spacesNeedingAdminHandoff: db.prepare(`SELECT s.id, s.name FROM space_members mine JOIN spaces s ON s.id = mine.space_id
      WHERE mine.user_id = ? AND mine.is_admin = 1 AND s.is_default = 0 AND s.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM space_members peer WHERE peer.space_id = s.id AND peer.user_id != mine.user_id)
        AND NOT EXISTS (SELECT 1 FROM space_members peer JOIN users u ON u.id = peer.user_id
          WHERE peer.space_id = s.id AND peer.user_id != mine.user_id AND peer.is_admin = 1 AND u.status = 'active')
      ORDER BY s.id`),
    allSpaces: db.prepare('SELECT * FROM spaces ORDER BY is_default DESC, (deleted_at IS NOT NULL), name'),
    spaceMember: db.prepare(`SELECT sm.* FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.space_id = ? AND sm.user_id = ? AND s.deleted_at IS NULL`),
    spaceMemberRow: db.prepare('SELECT * FROM space_members WHERE space_id = ? AND user_id = ?'),
    spaceMemberIds: db.prepare(`SELECT sm.user_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id JOIN users u ON u.id = sm.user_id
      WHERE sm.space_id = ? AND s.deleted_at IS NULL AND u.status = 'active'`),
    spaceMemberRows: db.prepare('SELECT user_id FROM space_members WHERE space_id = ?'), // 사용 중지·대기 중까지 모두
    spaceMembers: db.prepare(`SELECT u.*, sm.is_admin AS space_admin, sm.joined_at FROM space_members sm JOIN users u ON u.id = sm.user_id
      WHERE sm.space_id = ? AND u.status = 'active' ORDER BY sm.is_admin DESC, u.name`),
    spaceAdminCount: db.prepare(`SELECT COUNT(*) AS n FROM space_members sm JOIN users u ON u.id = sm.user_id WHERE sm.space_id = ? AND sm.is_admin = 1 AND u.status = 'active'`),
    addSpaceMember: db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, ?, ?)'),
    setSpaceAdmin: db.prepare('UPDATE space_members SET is_admin = ? WHERE space_id = ? AND user_id = ?'),
    // 관리자를 넘겨받을 사람: 그 공간에 가장 먼저 들어온, 쓸 수 있는 다른 사람 계정(봇 방 계정 제외)
    spaceHeir: db.prepare(`SELECT sm.user_id FROM space_members sm JOIN users u ON u.id = sm.user_id WHERE sm.space_id = ? AND sm.user_id != ? AND u.status = 'active' AND u.bot_room IS NULL ORDER BY sm.joined_at, sm.user_id LIMIT 1`),
    removeSpaceMember: db.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?'),
    spaceRoomCount: db.prepare("SELECT COUNT(*) AS n FROM rooms WHERE space_id = ? AND kind != 'dm'"),
    spaceRoomIds: db.prepare('SELECT id FROM rooms WHERE space_id = ?'),
    spaceRoomsOfUser: db.prepare('SELECT r.* FROM rooms r JOIN members m ON m.room_id = r.id AND m.user_id = ? WHERE r.space_id = ?'),
    sharedSpace: db.prepare(`SELECT 1 AS x FROM space_members a JOIN space_members b ON b.space_id = a.space_id JOIN spaces s ON s.id = a.space_id
      WHERE a.user_id = ? AND b.user_id = ? AND s.deleted_at IS NULL LIMIT 1`),
    // 방은 앞사람(보는 쪽)이 지금 볼 수 있는 것만 쳐요: 1:1 대화의 워크스페이스에서 빠진 사람은 줄이 남아도 상대를 더 보지 못하고, 남은 사람은 상대를 계속 봐요.
    // 팀 공간(전체 워크스페이스 제외)이나 방을 함께 쓰는지, 메일 주소 전체로 찾았는지(holder 가 requester 를): 전체 워크스페이스 열쇠 요청을 받을 사람을 정할 때 씁니다.
    sharedTeam: db.prepare(`SELECT 1 AS x FROM space_members a JOIN space_members b ON b.space_id = a.space_id JOIN spaces s ON s.id = a.space_id
      WHERE a.user_id = ? AND b.user_id = ? AND s.is_default = 0 AND s.deleted_at IS NULL
      UNION SELECT 1 FROM members a JOIN members b ON b.room_id = a.room_id JOIN rooms r ON r.id = a.room_id JOIN spaces s ON s.id = r.space_id
      WHERE a.user_id = ? AND b.user_id = ? AND s.deleted_at IS NULL AND ${inRoomSpace('a', 'r')}
      UNION SELECT 1 FROM user_lookups WHERE user_id = ? AND target_id = ? AND at > ? LIMIT 1`),
    // sharedTeam 을 한 사람(앞 ?)에 대해 한 번에: 팀 공간·채널을 함께 쓰거나 최근에 메일 주소로 찾은 사람 번호(현재 접속자 목록이 구성원마다 묻지 않게)
    sharedTeamIds: db.prepare(`SELECT b.user_id AS id FROM space_members a JOIN space_members b ON b.space_id = a.space_id JOIN spaces s ON s.id = a.space_id
      WHERE a.user_id = ? AND s.is_default = 0 AND s.deleted_at IS NULL
      UNION SELECT b.user_id FROM members a JOIN members b ON b.room_id = a.room_id JOIN rooms r ON r.id = a.room_id JOIN spaces s ON s.id = r.space_id
      WHERE a.user_id = ? AND s.deleted_at IS NULL AND ${inRoomSpace('a', 'r')}
      UNION SELECT target_id FROM user_lookups WHERE user_id = ? AND at > ?`),
    // 접속자 명단(rosterOf): 지운 계정이 아닌 모든 사람의 번호·이름(목록 조건과 범위는 쓰는 곳에서 걸러요)
    rosterUsers: db.prepare("SELECT id, name, email, bot_room, directory_hidden FROM users WHERE status <> 'deleted'"),
    // 번호 목록(JSON 배열)의 사람들을 한 번에 읽기. 사진 자료(photo)는 싣지 않고 있는지만(has_photo, profileOf 가 씀)
    usersByIds: db.prepare(`SELECT id, email, show_email, name, title, status_text, tone, photo_v, profile_v, photo <> '' AS has_photo, ${MASKED}, status, is_admin, bot_room, directory_hidden
      FROM users u WHERE id IN (SELECT value FROM json_each(?))`),
    // 열쇠 목록의 people(keysFor)을 한 번에 읽기: 공개 열쇠·서명 열쇠·이름·재설정 증거(replacementOf)만
    keyPeopleByIds: db.prepare(`SELECT id, name, email, public_key, sign_public_key, key_replacement_proof
      FROM users WHERE id IN (SELECT value FROM json_each(?))`),
    // /api/keys/people 한 쪽: 번호 목록(JSON 배열) 가운데 after 보다 큰 번호부터, since 가 있으면 그때 이후 열쇠가 바뀐 사람만(번호 순)
    keyPeoplePage: db.prepare(`SELECT id, name, email, public_key, sign_public_key, key_replacement_proof, key_previous
      FROM users WHERE id IN (SELECT value FROM json_each(?1)) AND id > ?2 AND (?3 IS NULL OR keys_seq > ?3) ORDER BY id LIMIT ?4`),
    // 그 사람들 가운데 열쇠가 가장 늦게 바뀐 때(/api/keys?people=0 의 peopleAt)
    keyPeopleAt: db.prepare('SELECT MAX(keys_seq) AS at FROM users WHERE id IN (SELECT value FROM json_each(?))'),
    // 사람 찾기: 숨긴 계정(directory_hidden)은 본인(마지막 ?)이 아니면 빼요. 이름·직함은 보이는 값으로, 이메일의 일부로는 공개한 사람만 찾아요(주소 전체는 부르는 쪽이 따로 봄).
    spaceUsers: db.prepare(`SELECT u.* FROM users u JOIN space_members sm ON sm.user_id = u.id AND sm.space_id = ?
      WHERE u.status = 'active' AND u.bot_room IS NULL AND (u.name LIKE ? OR (u.show_email = 1 AND u.email LIKE ?) OR u.title LIKE ?) AND (u.directory_hidden = 0 OR u.id = ?) ORDER BY u.name LIMIT ?`),
    // spaceUsers 를 회사 워크스페이스에서: 그 자리에 보이는 진짜 이름·직함·이메일로 찾아요(companySpace).
    companySpaceUsers: db.prepare(`SELECT u.* FROM users u JOIN space_members sm ON sm.user_id = u.id AND sm.space_id = ?
      WHERE u.status = 'active' AND u.bot_room IS NULL AND (${PLACE_NAME} LIKE ? OR ${PLACE_MAIL} ?) OR ${PLACE_TITLE} LIKE ?) AND (u.directory_hidden = 0 OR u.id = ?) ORDER BY ${PLACE_NAME} LIMIT ?`),
    // 회사 워크스페이스(org 가 있는 공간)는 그 회사 사람만 넣을 수 있어 org 를 주면 그 회사 사람만 찾습니다(빈 값이면 모두).
    // $known: 진짜 이름이 보이는 사람 번호(JSON 배열, relatedTo). 이 사람들은 진짜 값으로, 나머지는 보이는 값과 공개한 이메일로 찾아요.
    spaceCandidates: db.prepare(`SELECT u.* FROM users u WHERE u.status = 'active' AND u.bot_room IS NULL
      AND CASE WHEN u.id IN (SELECT value FROM json_each($known)) THEN ${PLACE_NAME} LIKE $text OR ${PLACE_MAIL} $text) OR ${PLACE_TITLE} LIKE $text
        ELSE u.name LIKE $text OR (u.show_email = 1 AND u.email LIKE $text) OR u.title LIKE $text END
      AND ($org = '' OR ${DOMAIN_SQL} = $org) AND NOT EXISTS (SELECT 1 FROM space_members sm WHERE sm.space_id = $space AND sm.user_id = u.id) ORDER BY u.name LIMIT 50`),
    platformUserSpaces: db.prepare(`SELECT sm.user_id, sm.is_admin, s.id, s.name FROM space_members sm JOIN spaces s ON s.id = sm.space_id
      WHERE s.is_default = 1 AND s.deleted_at IS NULL`),
    insertRoomIn: db.prepare('INSERT INTO rooms (title, description, kind, visibility, stage, stages, created_by, created_at, updated_at, space_id, flow, stage_at, stage_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)'),
    insertDmIn: db.prepare("INSERT INTO rooms (title, description, kind, visibility, stage, created_by, created_at, updated_at, dm_key, space_id) VALUES ('', '', 'dm', 'private', NULL, ?, ?, ?, ?, ?)"),
    offlineSpaceRooms: db.prepare("UPDATE members SET ai_status = 'offline' WHERE room_id IN (SELECT id FROM rooms WHERE space_id = ?)"),
    // 공간·방 열쇠(잠긴 채로 보관). 받는 사람 번호 0 은 공간 열쇠로 잠근 방 열쇠(공개 방)입니다.
    // 지금 열쇠의 번호는 spaces·rooms 의 key_version 에 따로 둡니다(내려가지 않음). 그 번호의 줄이 하나도 없으면 "바꿔야 함"으로 봅니다.
    spaceKeyAt: db.prepare('SELECT 1 AS x FROM space_keys WHERE space_id = ? AND version = ? LIMIT 1'),
    roomKeyAt: db.prepare('SELECT 1 AS x FROM room_keys WHERE room_id = ? AND version = ? LIMIT 1'),
    setSpaceKeyVersion: db.prepare('UPDATE spaces SET key_version = ?, key_stale = 0 WHERE id = ?'),
    setRoomKeyVersion: db.prepare('UPDATE rooms SET key_version = ?, key_stale = 0 WHERE id = ?'),
    spaceKeysOf: db.prepare('SELECT * FROM space_keys WHERE space_id = ? AND user_id = ? ORDER BY version'),
    roomKeysOf: db.prepare('SELECT * FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version'),
    // keys/members 용: 모두의 번호는 색인만으로 한 번에(사람마다 찾으면 그때마다 공간의 모든 번호를 훑어요), 줄은 꼭 볼 번호만
    spaceKeysHeld: db.prepare('SELECT user_id, version FROM space_keys WHERE space_id = ? ORDER BY version'),
    roomKeysHeld: db.prepare('SELECT user_id, version FROM room_keys WHERE room_id = ? ORDER BY version'),
    spaceKeyOf: db.prepare('SELECT * FROM space_keys WHERE space_id = ? AND version = ? AND user_id = ?'),
    roomKeyOf: db.prepare('SELECT * FROM room_keys WHERE room_id = ? AND version = ? AND user_id = ?'),
    spaceKeyRow: db.prepare('SELECT 1 AS x FROM space_keys WHERE space_id = ? AND version = ? AND user_id = ?'),
    // 이 사람이 이 번호를 받을 수 있었는지: 자기 몫이거나, 구성원 모두가 여는 줄(옛 공개 방의 0, 공개 채널의 room_open_keys)
    roomKeyRow: db.prepare('SELECT 1 AS x FROM room_keys WHERE room_id = ?1 AND version = ?2 AND user_id IN (?3, 0) UNION ALL SELECT 1 FROM room_open_keys WHERE room_id = ?1 AND version = ?2 LIMIT 1'),
    spaceKeyVersions: db.prepare('SELECT DISTINCT version FROM space_keys WHERE space_id = ? ORDER BY version'),
    roomKeyVersions: db.prepare('SELECT version FROM room_keys WHERE room_id = ?1 UNION SELECT version FROM room_open_keys WHERE room_id = ?1 ORDER BY version'),
    // 공개 채널의 줄(번호마다 하나). 다시 잠가 바꿔도 처음 잠근 워크스페이스 열쇠 번호(since_space_version)는 남겨요: 그 열쇠를 알던 사람은 이 번호를 이미 알 수 있어요(roomLeaked).
    openKeysOf: db.prepare('SELECT * FROM room_open_keys WHERE room_id = ? ORDER BY version'),
    openKeyAt: db.prepare('SELECT * FROM room_open_keys WHERE room_id = ? AND version = ?'),
    putOpenKey: db.prepare(`INSERT INTO room_open_keys (room_id, version, space_key_version, since_space_version, wrapped, created_by, signer_key, sig, prev, proof, created_at) VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
      ON CONFLICT(room_id, version) DO UPDATE SET space_key_version = excluded.space_key_version, wrapped = excluded.wrapped, created_by = excluded.created_by, signer_key = excluded.signer_key,
        sig = excluded.sig, prev = excluded.prev, proof = excluded.proof, bad = 0, created_at = excluded.created_at`),
    spoilOpenKey: db.prepare('UPDATE room_open_keys SET bad = 1 WHERE room_id = ? AND version = ?'),
    // 공개 줄에 대해 한 사람이 번호마다 한 번 하는 말('bad'·'fix'. db.js room_open_says)
    openSay: db.prepare('SELECT how FROM room_open_says WHERE room_id = ? AND version = ? AND user_id = ?'),
    sayOpen: db.prepare('INSERT OR IGNORE INTO room_open_says (room_id, version, user_id, how) VALUES (?, ?, ?, ?)'),
    roomKeyOwn: db.prepare('SELECT 1 AS x FROM room_keys WHERE room_id = ? AND version = ? AND user_id = ?'),
    // 그 번호를 만든 사람과 그 확인값(held). 기기를 옮기며 자기 줄을 스스로 다시 서명한 사람도 같은 모양이라, 그 번호에서 가장 먼저 생긴 줄(rowid 는 넣은 차례)을 만든 사람인지 봐요. 만든 사람이 기기를 옮겨 자기 줄이 새로 생겨도 그대로예요
    roomKeyMaker: db.prepare("SELECT u.id AS userId, u.public_key AS publicKey, u.sign_public_key AS signPublicKey, k.held FROM room_keys k JOIN users u ON u.id = k.user_id WHERE k.room_id = ? AND k.version = ? AND k.created_by = k.user_id AND k.held IS NOT NULL AND u.status = 'active' AND k.user_id = (SELECT f.created_by FROM room_keys f WHERE f.room_id = k.room_id AND f.version = k.version ORDER BY f.created_at, f.rowid LIMIT 1)"),
    spaceKeyMaker: db.prepare("SELECT u.id AS userId, u.public_key AS publicKey, u.sign_public_key AS signPublicKey, k.held FROM space_keys k JOIN users u ON u.id = k.user_id WHERE k.space_id = ? AND k.version = ? AND k.created_by = k.user_id AND k.held IS NOT NULL AND u.status = 'active' AND k.user_id = (SELECT f.created_by FROM space_keys f WHERE f.space_id = k.space_id AND f.version = k.version ORDER BY f.created_at, f.rowid LIMIT 1)"),
    roomRequests: db.prepare("SELECT user_id FROM key_requests WHERE kind = 'room' AND target_id = ?"),
    // 지금 번호의 자기 몫 줄이 없는 구성원(공개 줄로 들어온 사람). 켜져 있는 앱이 확인한 뒤 자기 몫을 건네요.
    newcomers: db.prepare(`SELECT m.user_id AS id FROM members m JOIN space_members s ON s.space_id = ?2 AND s.user_id = m.user_id JOIN users u ON u.id = m.user_id AND u.status = 'active'
      WHERE m.room_id = ?1 AND NOT EXISTS (SELECT 1 FROM room_keys k WHERE k.room_id = ?1 AND k.version = ?3 AND k.user_id = m.user_id) LIMIT 50`),
    insertSpaceKey: db.prepare('INSERT OR IGNORE INTO space_keys (space_id, version, user_id, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    insertRoomKey: db.prepare('INSERT OR IGNORE INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    dropSpaceKey: db.prepare('DELETE FROM space_keys WHERE space_id = ? AND version = ? AND user_id = ?'),
    dropRoomKey: db.prepare('DELETE FROM room_keys WHERE room_id = ? AND version = ? AND user_id = ?'),
    // 받은 사람의 앱이 아직 받아들이지 않은 줄(noteUnopened). unopenedBy: 내가 만든 지금 번호의 줄 가운데, 지금도 구성원인 사람이 못 열고 있는 방과 가장 이른 때
    setSpaceHeld: db.prepare('UPDATE space_keys SET held = ?1 WHERE space_id = ?2 AND version = ?3 AND user_id = ?4 AND held IS NOT ?1'),
    setRoomHeld: db.prepare('UPDATE room_keys SET held = ?1 WHERE room_id = ?2 AND version = ?3 AND user_id = ?4 AND held IS NOT ?1'),
    spaceHeld: db.prepare('SELECT held FROM space_keys WHERE space_id = ? AND version = ? AND user_id = ?'),
    roomHeld: db.prepare('SELECT held FROM room_keys WHERE room_id = ? AND version = ? AND user_id = ?'),
    roomKeyNow: db.prepare('SELECT k.version, k.created_by, k.unopened_at FROM room_keys k JOIN rooms r ON r.id = k.room_id AND r.key_version = k.version WHERE k.room_id = ? AND k.user_id = ?'),
    setUnopened: db.prepare('UPDATE room_keys SET unopened_at = ? WHERE room_id = ? AND version = ? AND user_id = ?'),
    clearUnopened: db.prepare('UPDATE room_keys SET unopened_at = NULL WHERE room_id = ? AND user_id = ? AND unopened_at IS NOT NULL RETURNING created_by'),
    unopenedBy: db.prepare(`SELECT k.room_id, MIN(k.unopened_at) AS at FROM room_keys k JOIN rooms r ON r.id = k.room_id AND r.key_version = k.version
      JOIN members m ON m.room_id = k.room_id AND m.user_id = k.user_id JOIN space_members s ON s.space_id = r.space_id AND s.user_id = k.user_id
      JOIN users u ON u.id = k.user_id AND u.status = 'active' WHERE k.created_by = ? AND k.unopened_at IS NOT NULL GROUP BY k.room_id`),
    roomKeyHolders: db.prepare("SELECT k.user_id AS id FROM room_keys k JOIN users u ON u.id = k.user_id AND u.status = 'active' WHERE k.room_id = ? AND k.version = ?"),
    dropUserSpaceKeys: db.prepare('DELETE FROM space_keys WHERE user_id = ?'),
    dropUserRoomKeys: db.prepare('DELETE FROM room_keys WHERE user_id = ?'),
    setSpaceStale: db.prepare('UPDATE spaces SET key_stale = ? WHERE id = ?'),
    setRoomStale: db.prepare('UPDATE rooms SET key_stale = ? WHERE id = ?'),
    // 내가 구성원인 방(구성원에게만 열쇠를 줍니다)
    keyRooms: db.prepare(`SELECT r.id, r.space_id, r.visibility, r.key_stale, r.key_version, r.title, r.kind, r.created_by, r.created_at, m.user_id AS joined FROM rooms r LEFT JOIN members m ON m.room_id = r.id AND m.user_id = ?
      WHERE m.user_id IS NOT NULL
        AND r.space_id IN (SELECT sm.space_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id WHERE sm.user_id = ? AND s.deleted_at IS NULL)
      ORDER BY r.id`),
    addKeyRequest: db.prepare('INSERT OR IGNORE INTO key_requests (kind, target_id, user_id, review, created_at) VALUES (?, ?, ?, ?, ?)'),
    dropKeyRequest: db.prepare('DELETE FROM key_requests WHERE kind = ? AND target_id = ? AND user_id = ?'),
    dropUserKeyRequests: db.prepare('DELETE FROM key_requests WHERE user_id = ?'),
    reviewKeyRequest: db.prepare('UPDATE key_requests SET review = 1 WHERE kind = ? AND target_id = ? AND user_id = ? AND review = 0'),
    myKeyRequests: db.prepare('SELECT kind, target_id, review FROM key_requests WHERE user_id = ?'),
    // 내가 건네줄 수 있는 열쇠 요청: 내가 그 공간·방의 열쇠를 가진 것만(방은 공간 열쇠로 잠긴 것도 포함)
    keyRequestsFor: db.prepare(`SELECT kr.kind, kr.target_id, kr.user_id, kr.review FROM key_requests kr WHERE kr.user_id != $me AND (
        (kr.kind = 'space' AND EXISTS (SELECT 1 FROM space_keys k WHERE k.space_id = kr.target_id AND k.user_id = $me))
        OR (kr.kind = 'room' AND EXISTS (SELECT 1 FROM room_keys k WHERE k.room_id = kr.target_id AND k.user_id IN ($me, 0)))
        OR (kr.kind = 'room' AND EXISTS (SELECT 1 FROM room_open_keys k WHERE k.room_id = kr.target_id)))
      ORDER BY kr.created_at LIMIT 200`),
    // 열쇠 기억(사람마다 하나, 그 사람의 앱이 잠가 맡겨 둔 값)
    trust: db.prepare('SELECT version, blob FROM key_trust WHERE user_id = ?'),
    insertTrust: db.prepare('INSERT INTO key_trust (user_id, version, blob, updated_at) VALUES (?, ?, ?, ?)'),
    updateTrust: db.prepare('UPDATE key_trust SET version = ?, blob = ?, updated_at = ? WHERE user_id = ? AND version = ?'),
    dropTrust: db.prepare('DELETE FROM key_trust WHERE user_id = ?'),
    // 미리 기억한 사람의 지문 기록(사람마다 하나, 열쇠 기억과 같은 방식의 순서 번호)
    keyPins: db.prepare('SELECT version, blob FROM key_pins WHERE user_id = ?'),
    insertKeyPins: db.prepare('INSERT INTO key_pins (user_id, version, blob, updated_at) VALUES (?, ?, ?, ?)'),
    updateKeyPins: db.prepare('UPDATE key_pins SET version = ?, blob = ?, updated_at = ? WHERE user_id = ? AND version = ?'),
    dropKeyPins: db.prepare('DELETE FROM key_pins WHERE user_id = ?'),
    // 내 진행 방식(본인 것만)
    presets: db.prepare('SELECT * FROM stage_presets WHERE user_id = ? ORDER BY id'),
    preset: db.prepare('SELECT * FROM stage_presets WHERE id = ? AND user_id = ?'),
    presetCount: db.prepare('SELECT COUNT(*) AS n FROM stage_presets WHERE user_id = ?'),
    presetByName: db.prepare('SELECT id FROM stage_presets WHERE user_id = ? AND name_key = ?'),
    insertPreset: db.prepare('INSERT INTO stage_presets (user_id, name, name_key, stages, flow, guide, link, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updatePreset: db.prepare('UPDATE stage_presets SET name = ?, name_key = ?, stages = ?, flow = ?, guide = ?, link = ?, updated_at = ? WHERE id = ? AND user_id = ?'),
    deletePreset: db.prepare('DELETE FROM stage_presets WHERE id = ? AND user_id = ?'),
    metaGet: db.prepare('SELECT value FROM meta WHERE key = ?'),
    metaSet: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    writtenUpTo: db.prepare("SELECT 1 AS x FROM messages WHERE room_id = ? AND id <= ? AND kind != 'system' AND deleted = 0 LIMIT 1"),
    signupDefaultGrant: db.prepare('SELECT user_id, space_id, public_key, sign_public_key, proof, revoked_at, done_at FROM signup_default_grants WHERE user_id = ?'),
    insertSignupDefaultGrant: db.prepare(`INSERT INTO signup_default_grants (user_id, space_id, public_key, sign_public_key, proof, issued_at, revoked_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(user_id) DO UPDATE SET space_id = excluded.space_id, public_key = excluded.public_key, sign_public_key = excluded.sign_public_key, proof = excluded.proof, issued_at = excluded.issued_at, revoked_at = NULL, done_at = NULL`),
    // 폐기(중지·비밀번호 재설정: 그대로는 쓰지 못함. renewSignupGrant 만 되살림)와 마침(다 받음: done_at 에도 같은 때를 적어, 그 뒤에 들어간 곳에서만 다시 씀. verifiedSignupGrant)
    // 이미 폐기된 것은 처음 폐기한 때를 그대로 둬요(renewSignupGrant 가 그때를 기준으로 씀): 중지·임시 비밀번호·메일 재설정이 이어져도 그사이 들어간 곳을 잃지 않게
    revokeSignupDefaultGrant: db.prepare('UPDATE signup_default_grants SET revoked_at = ?, done_at = NULL WHERE user_id = ? AND (revoked_at IS NULL OR revoked_at = done_at)'),
    renewSignupGrant: db.prepare('UPDATE signup_default_grants SET public_key = ?1, sign_public_key = ?2, proof = ?3, revoked_at = ?4, done_at = ?4 WHERE user_id = ?5'),
    revokedSignups: db.prepare("SELECT u.* FROM signup_default_grants g JOIN users u ON u.id = g.user_id WHERE g.revoked_at IS NOT NULL AND g.done_at IS NULL AND u.status = 'active' AND u.must_change = 0"),
    finishSignupGrant: db.prepare('UPDATE signup_default_grants SET revoked_at = ?1, done_at = ?1 WHERE user_id = ?2 AND (revoked_at IS NULL OR revoked_at = done_at)'),
    // 가입 인증번호(메일은 해시로만)
    signupCode: db.prepare('SELECT * FROM signup_codes WHERE email_key = ?'),
    putSignupCode: db.prepare(`INSERT INTO signup_codes (email_key, code_hash, tries, expires_at, created_at) VALUES (?, ?, 0, ?, ?)
      ON CONFLICT(email_key) DO UPDATE SET code_hash = excluded.code_hash, tries = 0, expires_at = excluded.expires_at, created_at = excluded.created_at`),
    signupCodeTried: db.prepare('UPDATE signup_codes SET tries = tries + 1 WHERE email_key = ?'),
    dropSignupCode: db.prepare('DELETE FROM signup_codes WHERE email_key = ?'),
    purgeSignupCodes: db.prepare('DELETE FROM signup_codes WHERE expires_at < ?'),
    codeSendsByEmail: db.prepare('SELECT COUNT(*) AS n FROM signup_code_log WHERE email_key = ? AND at > ?'),
    codeSendsByIp: db.prepare('SELECT COUNT(*) AS n FROM signup_code_log WHERE ip = ? AND at > ?'),
    codeSendsSince: db.prepare('SELECT COUNT(*) AS n FROM signup_code_log WHERE at > ?'),
    addCodeSend: db.prepare('INSERT INTO signup_code_log (email_key, ip, at) VALUES (?, ?, ?)'),
    purgeCodeSends: db.prepare('DELETE FROM signup_code_log WHERE at < ?'),
    // 회사(메일 도메인). 메일은 소문자로 두고 @ 가 하나뿐이라 @ 뒤 전체를 도메인으로 봅니다.
    setApproval: db.prepare('UPDATE users SET approval_by = ?, org_admin_candidate = ? WHERE id = ?'),
    clearCandidate: db.prepare('UPDATE users SET org_admin_candidate = 0 WHERE id = ?'),
    orgAdmin: db.prepare(`SELECT * FROM users WHERE org_admin = 1 AND status = 'active' AND ${DOMAIN_SQL} = ? ORDER BY id LIMIT 1`),
    orgAdminsAll: db.prepare(`SELECT * FROM users WHERE org_admin = 1 AND ${DOMAIN_SQL} = ?`),
    // 그 회사의 관리자 모두(회사 관리자 1 · 서브 관리자 2, 쓸 수 있는 계정만). 회사 관리자가 먼저.
    orgAdmins: db.prepare(`SELECT * FROM users WHERE org_admin > 0 AND status = 'active' AND ${DOMAIN_SQL} = ? ORDER BY org_admin, name`),
    orgMembers: db.prepare(`SELECT * FROM users WHERE status = 'active' AND ${DOMAIN_SQL} = ? ORDER BY name`),
    setOrgAdmin: db.prepare('UPDATE users SET org_admin = ?, org_admin_candidate = 0 WHERE id = ?'),
    orgRepresentative: db.prepare(`SELECT * FROM users WHERE org_admin = 1 AND status != 'deleted' AND ${DOMAIN_SQL} = ? ORDER BY id LIMIT 1`),
    firstCompanyApplicant: db.prepare(`SELECT id FROM users WHERE status = 'pending' AND ${DOMAIN_SQL} = ? ORDER BY id LIMIT 1`),
    // 그 회사에 지금 쓰는 계정(앱 관리자는 빼고)이 있는지. 아무도 없을 때만 첫 신청자가 회사 관리자 후보가 됩니다.
    // 사용 중지(disabled)는 세지 않아요: 거절한 가입 신청도 disabled 라, 세면 먼저 거절한 신청 하나 때문에 다음 신청자가 후보가 되지 못해요.
    // 앱 관리자는 회사 일을 맡지 않으므로, 앱 관리자와 같은 메일 도메인의 첫 신청자도 후보가 됩니다.
    orgHasMembers: db.prepare(`SELECT 1 AS x FROM users WHERE status = 'active' AND is_admin = 0 AND ${DOMAIN_SQL} = ? LIMIT 1`),
    divertCompanyApplicants: db.prepare(`UPDATE users SET approval_by = 'org', org_admin_candidate = 0 WHERE status = 'pending' AND ${DOMAIN_SQL} = ?`),
    // 회사 대표가 없어지면 회사 관리자가 승인하던 신청을 앱 관리자 승인으로 돌립니다(회사 관리자 후보는 아님).
    returnCompanyApplicants: db.prepare(`UPDATE users SET approval_by = 'app', org_admin_candidate = 0 WHERE status = 'pending' AND approval_by = 'org' AND ${DOMAIN_SQL} = ?`),
    orgPending: db.prepare(`SELECT * FROM users WHERE status = 'pending' AND approval_by = 'org' AND ${DOMAIN_SQL} = ? ORDER BY created_at, id`),
    orgSettings: db.prepare('SELECT * FROM org_settings WHERE domain = ?'),
    setOrgHome: db.prepare(`INSERT INTO org_settings (domain, auto_approve, updated_at, updated_by, home_space) VALUES (?, 0, ?, ?, ?)
      ON CONFLICT(domain) DO UPDATE SET home_space = excluded.home_space, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
    setOrgCompanyOnly: db.prepare(`INSERT INTO org_settings (domain, auto_approve, updated_at, updated_by, company_only) VALUES (?, 0, ?, ?, ?)
      ON CONFLICT(domain) DO UPDATE SET company_only = excluded.company_only, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
    setOrgToolMarket: db.prepare(`INSERT INTO org_settings (domain, auto_approve, updated_at, updated_by, tool_market) VALUES (?, 0, ?, ?, ?)
      ON CONFLICT(domain) DO UPDATE SET tool_market = excluded.tool_market, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
    setOrgOnly: db.prepare('UPDATE users SET org_only = ? WHERE id = ?'),
    // 회사 전용 가입을 켤 때 함께 제한할 기존 계정: 회사 관리자(대표·서브)와 앱 관리자, 봇은 빼요.
    orgScopeTargets: db.prepare(`SELECT * FROM users WHERE status != 'deleted' AND bot_room IS NULL AND is_admin = 0 AND org_admin = 0 AND org_only = 0 AND ${DOMAIN_SQL} = ? ORDER BY id`),
    // 회사 기본 워크스페이스에 넣을 그 회사 계정(지운 계정·봇 빼고)
    orgAccounts: db.prepare(`SELECT * FROM users WHERE status != 'deleted' AND bot_room IS NULL AND ${DOMAIN_SQL} = ? ORDER BY id`),
    spaceDms: db.prepare("SELECT * FROM rooms WHERE space_id = ? AND kind = 'dm' AND dm_key IS NOT NULL"),
    dmsOf: db.prepare("SELECT r.* FROM members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ? AND r.kind = 'dm' AND r.dm_key IS NOT NULL"),
    dmPerson: db.prepare(`SELECT u.id, u.name, u.status, u.status_text, u.tone, u.photo_v, u.profile_v, (u.photo != '') AS has_photo, ${MASKED} FROM users u WHERE u.id = ?`),
    // 두 사람이 함께 쓰는 워크스페이스(전체 워크스페이스·지운 공간 빼고)
    sharedTeamSpaceIds: db.prepare(`SELECT a.space_id AS id FROM space_members a JOIN space_members b ON b.space_id = a.space_id JOIN spaces s ON s.id = a.space_id
      WHERE a.user_id = ? AND b.user_id = ? AND s.is_default = 0 AND s.deleted_at IS NULL ORDER BY a.space_id`),
    moveRoomSpace: db.prepare('UPDATE rooms SET space_id = ? WHERE id = ?'),
    hiddenUsers: db.prepare('SELECT id, email, is_admin FROM users WHERE directory_hidden != 0'),
    setDirectoryHidden: db.prepare('UPDATE users SET directory_hidden = ? WHERE id = ?'), // 두 표시를 더한 값(HIDDEN_ADMIN·HIDDEN_SELF)
    setOrgSettings: db.prepare(`INSERT INTO org_settings (domain, auto_approve, updated_at, updated_by) VALUES (?, ?, ?, ?)
      ON CONFLICT(domain) DO UPDATE SET auto_approve = excluded.auto_approve, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
    orgActiveIds: db.prepare(`SELECT id FROM users WHERE status = 'active' AND ${DOMAIN_SQL} = ?`),
    // 사람 찾기: 같은 회사(공개 메일 도메인 제외)의 쓸 수 있는 사람. 같은 회사 사람끼리는 진짜 이름·직함·이메일이 보여서 그 값으로 찾아요(relatedTo).
    orgUsers: db.prepare(`SELECT u.* FROM users u WHERE u.status = 'active' AND ${DOMAIN_SQL} = ? AND (${PLACE_NAME} LIKE ? OR ${PLACE_MAIL} ?) OR ${PLACE_TITLE} LIKE ?) AND (u.directory_hidden = 0 OR u.id = ?) ORDER BY ${PLACE_NAME} LIMIT ?`),
    // 이 사람이 볼 수 있는 사람(본인, 같은 회사, 워크스페이스를 함께 쓰는 사람, 방을 함께 쓰는 사람, 메일 주소 전체로 찾은 사람).
    // 방은 내가 지금 볼 수 있는 것만(줄만 남은 1:1 대화로는 상대가 보이지 않음).
    // 전체 워크스페이스는 가입한 사람 모두가 구성원이라 회사와 상관없이 모두가 보입니다. 워크스페이스·방으로 보이는 사람은 쓸 수 있는 계정(승인 대기·중지 제외)만입니다.
    // 옛 서비스 봇 계정 줄(users.bot_room)은 누구에게도 "볼 수 있는 사람"이 아닙니다(초대·1:1 대화·사람 찾기에 나오지 않음).
    visibleIds: db.prepare(`SELECT id FROM (SELECT $me AS id
      UNION SELECT id FROM users WHERE $org != '' AND ${DOMAIN_SQL} = $org
      UNION SELECT b.user_id FROM space_members a JOIN space_members b ON b.space_id = a.space_id JOIN spaces s ON s.id = a.space_id JOIN users bu ON bu.id = b.user_id
        WHERE a.user_id = $me AND s.deleted_at IS NULL AND bu.status = 'active'
      UNION SELECT b.user_id FROM members a JOIN members b ON b.room_id = a.room_id JOIN rooms r ON r.id = a.room_id JOIN spaces s ON s.id = r.space_id JOIN users bu ON bu.id = b.user_id
        WHERE a.user_id = $me AND s.deleted_at IS NULL AND bu.status = 'active' AND ${inRoomSpace('a', 'r')}
      UNION SELECT target_id FROM user_lookups WHERE user_id = $me AND at > $since AND $lookups = 1)
      WHERE id = $me OR id NOT IN (SELECT id FROM users WHERE bot_room IS NOT NULL)`),
    putLookup: db.prepare('INSERT INTO user_lookups (user_id, target_id, at) VALUES (?, ?, ?) ON CONFLICT(user_id, target_id) DO UPDATE SET at = excluded.at'),
    purgeLookups: db.prepare('DELETE FROM user_lookups WHERE at < ?'),

    artifacts: db.prepare('SELECT a.*, u.name AS updated_by_name FROM artifacts a JOIN users u ON u.id = a.updated_by WHERE a.room_id = ? ORDER BY a.id'),
    artifact: db.prepare('SELECT * FROM artifacts WHERE id = ?'),
    insertArtifact: db.prepare('INSERT INTO artifacts (room_id, body, key_version, status, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
    updateArtifact: db.prepare('UPDATE artifacts SET body = ?, key_version = ?, status = ?, updated_by = ?, updated_at = ? WHERE id = ?'),
    deleteArtifact: db.prepare('DELETE FROM artifacts WHERE id = ?'),

    // 할 일: 순서(sort)대로, 같으면 올린 순서대로
    tasks: db.prepare('SELECT t.*, u.name AS owner_name FROM tasks t JOIN users u ON u.id = t.owner_id WHERE t.room_id = ? ORDER BY t.sort, t.id'),
    task: db.prepare('SELECT * FROM tasks WHERE id = ?'),
    taskWaitReceipt: db.prepare('SELECT question_id FROM task_wait_receipts WHERE user_id = ? AND room_id = ? AND task_id = ? AND client_id = ?'),
    insertTaskWaitReceipt: db.prepare('INSERT INTO task_wait_receipts (user_id, room_id, task_id, client_id, question_id) VALUES (?, ?, ?, ?, ?)'),
    insertTask: db.prepare("INSERT INTO tasks (room_id, stage_id, owner_id, body, key_version, status, by_ai, sort, created_at, updated_at, stage_seq, created_by) VALUES (?, ?, ?, ?, ?, 'todo', ?, ?, ?, ?, ?, ?)"),
    updateTask: db.prepare('UPDATE tasks SET body = ?, key_version = ?, status = ?, question_id = ?, sort = ?, updated_at = ?, done_at = ?, stage_seq = ?, owner_id = ?, created_by = ?, revision = revision + 1 WHERE id = ? AND revision = ?'),
    stageTasks: db.prepare("SELECT COUNT(*) FILTER (WHERE status != 'dropped') AS n, COALESCE(MAX(sort), 0) AS top FROM tasks WHERE room_id = ? AND stage_id = ?"),
    // 끝나지 않은 할 일 수. 중지된 계정이 맡은 것은 아무도 끝낼 수 없으니 세지 않습니다(넘기기를 막지 않게).
    openTasks: db.prepare("SELECT COUNT(*) AS n FROM tasks t JOIN users u ON u.id = t.owner_id WHERE t.room_id = ? AND t.stage_id = ? AND t.status IN ('todo', 'doing', 'waiting') AND u.status = 'active'"),
    ownerTaskHead: db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM tasks WHERE room_id = ? AND stage_id = ? AND stage_seq = ? AND owner_id = ? AND status != 'dropped'"),
    stageTaskCounts: db.prepare("SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status IN ('todo', 'doing', 'waiting')) AS open, COUNT(*) FILTER (WHERE status IN ('todo', 'doing', 'waiting') AND owner_id = ?3) AS mine FROM tasks WHERE room_id = ?1 AND stage_id = ?2 AND status != 'dropped'"),
    // "이 단계에서 할 일 없음" 표시(AI가 판단하는 단계에서 구성원마다 하나)
    passes: db.prepare('SELECT p.*, u.name AS user_name FROM stage_passes p JOIN users u ON u.id = p.user_id WHERE p.room_id = ? ORDER BY p.created_at, p.user_id'),
    putPass: db.prepare(`INSERT INTO stage_passes (room_id, stage_id, user_id, body, key_version, by_ai, created_at, stage_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(room_id, stage_id, user_id) DO UPDATE SET body = excluded.body, key_version = excluded.key_version, by_ai = excluded.by_ai, created_at = excluded.created_at, stage_seq = excluded.stage_seq`),
    deletePass: db.prepare('DELETE FROM stage_passes WHERE room_id = ? AND stage_id = ? AND user_id = ?'),
    deletePassesOf: db.prepare('DELETE FROM stage_passes WHERE room_id = ? AND user_id = ?'),
    // 단계별 방향: 판 번호가 맞을 때만 바꾸고(changes 가 1 이 아니면 다른 사람이 먼저 올린 것), 구성원별 답은 판마다 한 줄입니다.
    putDirection: db.prepare('UPDATE rooms SET direction = ?, direction_key = ?, direction_rev = direction_rev + 1, direction_by = ?, direction_at = ?, updated_at = ? WHERE id = ? AND direction_rev = ?'),
    // 구성원마다 최근 판의 답(지금 판 이하, 한 사람당 ?3 판까지), 새 판이 먼저. 나간 사람·지운 계정의 답은 이미 지워져 있습니다.
    directionAnswers: db.prepare(`SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY rev DESC) AS n FROM direction_answers WHERE room_id = ?1 AND rev <= ?2)
      WHERE n <= ?3 ORDER BY rev DESC, at, user_id`),
    directionAnswer: db.prepare('SELECT * FROM direction_answers WHERE room_id = ? AND user_id = ? AND rev = ?'),
    pruneDirectionAnswers: db.prepare('DELETE FROM direction_answers WHERE room_id = ? AND rev <= ?'),
    putDirectionAnswer: db.prepare(`INSERT INTO direction_answers (room_id, user_id, rev, rows, note, note_key, at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(room_id, user_id, rev) DO UPDATE SET rows = excluded.rows, note = excluded.note, note_key = excluded.note_key, at = excluded.at`),
    deleteDirectionAnswersOf: db.prepare('DELETE FROM direction_answers WHERE room_id = ? AND user_id = ?'),
    directionAgreedLine: db.prepare("SELECT 1 FROM messages WHERE room_id = ? AND kind = 'system' AND json_extract(meta, '$.event') = 'direction' AND json_extract(meta, '$.agreed') = ? LIMIT 1"),
    // 이번 방문(stage_seq)에서 그 단계에 올린 내 할 일('안 함' 제외)
    myStageTasks: db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE room_id = ? AND stage_id = ? AND owner_id = ? AND status != 'dropped' AND stage_seq = ?"),
    setFlow: db.prepare('UPDATE rooms SET flow = ?, updated_at = ? WHERE id = ?'),
    assignmentRooms: db.prepare('SELECT room_id FROM stage_assignments WHERE ? IN (owner_id, previous_id, next_id, by_id)'),
    stageAssignment: db.prepare(`SELECT revision, owner_id AS ownerId, previous_id AS previousId,
      next_id AS nextId, by_id AS byId, mode, suggest FROM stage_assignments WHERE room_id = ?`),
    setStageAssignment: db.prepare(`INSERT INTO stage_assignments (room_id,revision,owner_id,previous_id,next_id,by_id,mode,suggest)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(room_id) DO UPDATE SET revision=excluded.revision,
      owner_id=excluded.owner_id, previous_id=excluded.previous_id, next_id=excluded.next_id,
      by_id=excluded.by_id, mode=excluded.mode, suggest=excluded.suggest WHERE stage_assignments.revision = excluded.revision - 1`),
    // 끝난 단계마다 그 단계를 떠날 때의 담당자(db.js 의 reset_stage_assignment 가 적음). 지금도 이 방의 구성원인 사람만.
    pastOwners: db.prepare(`SELECT p.stage_id AS stageId, p.owner_id AS ownerId FROM stage_past_owners p
      JOIN members m ON m.room_id = p.room_id AND m.user_id = p.owner_id WHERE p.room_id = ?`),
    // 단계에 (다시) 들어옴: 들어온 때를 적고 번호를 올립니다.
    enterStage: db.prepare('UPDATE rooms SET stage_at = ?, stage_seq = stage_seq + 1 WHERE id = ?'),
    touchStage: db.prepare('UPDATE rooms SET stage_at = ? WHERE id = ?'),
    // 지운 단계의 할 일을 남은 단계로: 내용은 그대로라 revision 을 올리지 않아요(하는 중인 에이전트의 완료 요청이 어긋나지 않게).
    // 옮겨 간 곳이 지금 단계면(?5) 끝나지 않은 할 일은 이번 방문(?6)의 할 일로 쳐요.
    moveStageTasks: db.prepare("UPDATE tasks SET stage_id = ?3, sort = sort + ?4, stage_seq = CASE WHEN ?5 = 1 AND status IN ('todo', 'doing', 'waiting') THEN ?6 ELSE stage_seq END WHERE room_id = ?1 AND stage_id = ?2"),
    setStageLeft: db.prepare('UPDATE rooms SET stage_left = ?, flow_left = ? WHERE id = ?'),
    stageElsewhere: db.prepare('SELECT 1 FROM rooms WHERE id <> ?1 AND instr(stages, ?2) > 0 LIMIT 1'), // 그 단계 id 를 다른 방이 쓰는지
    dropTasksOf: db.prepare("UPDATE tasks SET status = 'dropped', question_id = NULL, updated_at = ?, revision = revision + 1 WHERE room_id = ? AND owner_id = ? AND status IN ('todo', 'doing', 'waiting')"),
    setStage: db.prepare('UPDATE rooms SET stage = ?, updated_at = ?, stage_at = ?, stage_seq = stage_seq + 1 WHERE id = ?'),
    // "내 차례가 된 단계"를 볼 방: 내가 구성원인, 보관되지 않은 기능 개발 방(지운 공간 제외)
    turnRooms: db.prepare(`SELECT r.*, s.name AS space_name FROM rooms r JOIN spaces s ON s.id = r.space_id
      JOIN members me ON me.room_id = r.id AND me.user_id = ?1 JOIN space_members sm ON sm.space_id = r.space_id AND sm.user_id = ?1
      WHERE r.kind = 'feature' AND r.flow = 1 AND r.archived = 0 AND r.stage IS NOT NULL AND s.deleted_at IS NULL ORDER BY r.updated_at DESC LIMIT 200`),

    decisions: db.prepare(`SELECT d.*, u.name AS decided_by_name,
      CASE WHEN rq.deleted = 0 AND json_extract(rq.meta, '$.decisionKind') IN ('tech', 'review') THEN json_extract(rq.meta, '$.decisionKind') END AS request_decision_kind,
      EXISTS (SELECT 1 FROM decision_answer_snapshots s JOIN messages a ON a.id = s.message_id
        WHERE s.request_id = d.request_id AND a.deleted = 0 AND COALESCE(a.body_rev, 0) != s.body_rev) AS answer_edited
      FROM decisions d JOIN users u ON u.id = d.decided_by LEFT JOIN messages rq ON rq.id = d.request_id
      WHERE d.room_id = ? AND d.outcome NOT IN ('superseded', 'closed') ORDER BY d.id`),
    // answer_edited: 직접 쓴 답을 판정한 뒤 그 답글이 고쳐졌는지(판정 때 남긴 판 번호와 지금 판이 다름). 판 번호를 남기기 전의 옛 판정·지운 답은 0.
    decisionByRequest: db.prepare(`SELECT d.*, u.name AS decided_by_name,
      CASE WHEN rq.deleted = 0 AND json_extract(rq.meta, '$.decisionKind') IN ('tech', 'review') THEN json_extract(rq.meta, '$.decisionKind') END AS request_decision_kind,
      EXISTS (SELECT 1 FROM decision_answer_snapshots s JOIN messages a ON a.id = s.message_id
        WHERE s.request_id = d.request_id AND a.deleted = 0 AND COALESCE(a.body_rev, 0) != s.body_rev) AS answer_edited
      FROM decisions d JOIN users u ON u.id = d.decided_by LEFT JOIN messages rq ON rq.id = d.request_id WHERE d.request_id = ?`),
    snapshotRequestsOf: db.prepare('SELECT request_id AS requestId FROM decision_answer_snapshots WHERE message_id = ?'),
    insertDecisionAnswerSnapshot: db.prepare(`INSERT INTO decision_answer_snapshots
      (request_id, room_id, message_id, author_id, body, key_version, body_rev, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    decisionAnswerSnapshot: db.prepare('SELECT * FROM decision_answer_snapshots WHERE request_id = ?'),
    deleteDecisionAnswerSnapshot: db.prepare('DELETE FROM decision_answer_snapshots WHERE message_id = ?'),
    questionStamp: db.prepare(`SELECT body_rev AS bodyRev, edited_at AS editedAt, json_extract(meta,'$.needsDecision') AS needsDecision
      FROM messages WHERE id = ? AND room_id = ? AND kind = 'question'`),
    questionDecisionRows: db.prepare(`SELECT rq.id, rq.kind, rq.meta, rq.created_at, rq.thread_id, rq.target_user_id, json_extract(rq.meta, '$.questionId') AS question_id, d.outcome
      FROM messages rq LEFT JOIN decisions d ON d.request_id = rq.id
      WHERE rq.room_id = ? AND rq.kind = 'decision_request' AND rq.deleted = 0
        AND json_extract(rq.meta, '$.questionId') IN (SELECT value FROM json_each(?))
      ORDER BY json_extract(rq.meta, '$.questionId'), rq.id`),
    setDecisionPeople: db.prepare('UPDATE decisions SET people = ? WHERE request_id = ?'),
    // 이 방에 쓴 글이 시작점(floor) 뒤에 있는지. 댓글은 원글의 자리로 봐요(원글을 볼 수 없으면 댓글도 볼 수 없어요)
    wroteInRoom: db.prepare('SELECT 1 AS x FROM messages WHERE room_id = ?1 AND author_id = ?2 AND id > ?3 AND COALESCE(thread_id, id) > ?3 LIMIT 1'),
    namedInRoom: db.prepare('SELECT 1 AS x FROM message_people WHERE room_id = ? AND user_id = ? AND root_id > ?'),
    lastNamed: db.prepare(`SELECT MAX(COALESCE((SELECT MAX(COALESCE(thread_id, id)) FROM messages WHERE room_id = ?1 AND author_id = ?2), 0),
      COALESCE((SELECT root_id FROM message_people WHERE room_id = ?1 AND user_id = ?2), 0)) AS id`),
    leftRoomsOf: db.prepare(`SELECT r.id FROM rooms r WHERE NOT EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id AND m.user_id = ?1)
      AND (EXISTS (SELECT 1 FROM messages x WHERE x.room_id = r.id AND x.author_id = ?1) OR EXISTS (SELECT 1 FROM message_people p WHERE p.room_id = r.id AND p.user_id = ?1))`),
    insertDecision: db.prepare('INSERT INTO decisions (room_id, request_id, body, key_version, outcome, decided_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    openRequestsForQuestion: db.prepare(`SELECT m.* FROM messages m WHERE m.room_id = ? AND m.kind = 'decision_request'
      AND json_extract(m.meta, '$.questionId') = ? AND m.target_user_id = ? AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.request_id = m.id)`),
    // 이 사람이 이 질문으로 받은 판정 요청 가운데 이미 끝난 것(판정했거나 방을 나가 닫힌 것)이 있는지. 새 답으로 바뀌어 닫힌 것(superseded)은 빼고 봅니다.
    settledRequestForQuestion: db.prepare(`SELECT 1 AS x FROM messages m JOIN decisions d ON d.request_id = m.id AND d.outcome != 'superseded'
      WHERE m.room_id = ? AND m.kind = 'decision_request' AND json_extract(m.meta, '$.questionId') = ? AND m.target_user_id = ? LIMIT 1`),
    openRequests: db.prepare(`SELECT m.* FROM messages m WHERE m.room_id = ? AND m.kind = 'decision_request'
      AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.request_id = m.id) ORDER BY m.id`),
    openRequestsOf: db.prepare(`SELECT m.* FROM messages m WHERE m.room_id = ? AND m.kind = 'decision_request' AND m.target_user_id = ?
      AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.request_id = m.id)`),
    // 상담 요청(meta.consult): 이 사람이 받은 아직 열린 것(닫히지 않았고 판정도 없음), 그리고 한 질문의 끝난 판정(뒤에 바뀐 것 제외)
    openConsultsOf: db.prepare(`SELECT m.* FROM messages m WHERE m.room_id = ? AND m.kind = 'question' AND m.deleted = 0 AND m.target_user_id = ?
      AND json_extract(m.meta, '$.consult') IS NOT NULL AND json_extract(m.meta, '$.closed') IS NULL
      AND NOT EXISTS (SELECT 1 FROM messages rq JOIN decisions d ON d.request_id = rq.id WHERE rq.room_id = m.room_id AND rq.kind = 'decision_request'
        AND json_extract(rq.meta, '$.questionId') = m.id AND d.outcome != 'superseded')`),
    consultDecision: db.prepare(`SELECT d.*, u.name AS decided_by_name,
      CASE WHEN json_extract(rq.meta, '$.decisionKind') IN ('tech', 'review') THEN json_extract(rq.meta, '$.decisionKind') END AS request_decision_kind
      FROM decisions d JOIN users u ON u.id = d.decided_by JOIN messages rq ON rq.id = d.request_id
      WHERE d.room_id = ? AND rq.kind = 'decision_request' AND json_extract(rq.meta, '$.questionId') = ? AND d.outcome != 'superseded' ORDER BY d.id LIMIT 1`),
  };

  // ---------- 이름·직함·이메일이 보이는 자리
  // 비공개는 회사 워크스페이스에는 적용되지 않아요: 회사 워크스페이스와 그 아래에 딸린 것(채널·대화·메시지·구성원·알림 등)에는 모두의 진짜 이름·직함·이메일이,
  // 그 밖(전체 워크스페이스, 회사 것이 아닌 팀)에는 본인이 정한 값과 임시 이름이 보여요. 보는 사람이 아니라 자리로 정해요.
  // 저장한 users.name·title 은 늘 "회사 밖에서 보이는 값"이고, 회사 자리로 내보낼 때만 아래 함수들이 진짜 값으로 바꿔요. 그래서 빠뜨린 길이 있어도 임시 이름이 보여요.
  // 회사 자리인지는 이 함수 하나로만 정해요: 이 공간이나 그 위 공간 가운데 하나가 회사(공개 메일 도메인 제외) 공간이면 회사 자리예요(inOrgTree 와 같은 뜻).
  // spaces 의 org·parent_id 는 만든 뒤에 바뀌지 않아 기억해 둬요. 바꾸는 코드가 생기면 그때 companySpaces·companyRooms 를 비워야 해요.
  const companySpaces = new Map();
  function companySpace(spaceId) {
    if (!spaceId) return false;
    let company = companySpaces.get(spaceId);
    if (company === undefined) {
      company = false;
      const seen = new Set();
      for (let s = q.space.get(spaceId); s && !s.is_default && !seen.has(s.id); s = s.parent_id ? q.space.get(s.parent_id) : null) {
        if (s.org && !isPublicDomain(s.org)) { company = true; break; }
        seen.add(s.id);
      }
      companySpaces.set(spaceId, company);
    }
    return company;
  }
  // 방의 자리: 채널은 워크스페이스, 1:1 대화는 두 사람의 사이로 정해요(같은 회사이거나 회사 워크스페이스를 함께 쓰면 회사 자리).
  // 회사 동료의 1:1 대화도 둘 다 전체 워크스페이스에 있으면 그곳에 놓여서, 놓인 곳으로 정하면 동료가 임시 이름으로 보여요.
  // 값은 true·false 이거나, 회사가 달라서 함께 쓰는 워크스페이스를 그때그때 봐야 하는 1:1 대화의 두 사람 [a, b] 예요.
  const companyRooms = new Map();
  const companyPair = (a, b) => userSpaces(a).some((id) => companySpace(id) && spaceIds(id).has(b));
  function companyRoom(roomId) {
    let place = companyRooms.get(roomId);
    if (place === undefined) {
      const room = q.room.get(roomId);
      if (!room) return false;
      const pair = isDm(room) && room.dm_key ? room.dm_key.split(':').map(Number) : null;
      if (!pair) place = companySpace(room.space_id);
      else { const [a, b] = pair.map((id) => orgOf(q.userById.get(id))); place = (!!a && a === b) || pair; }
      companyRooms.set(roomId, place);
    }
    return Array.isArray(place) ? companyPair(...place) : place;
  }
  // 프로필을 공개한 사람이 적은 이름·직함: 번호 → { name, title }. 여기 없는 사람(비공개)은 회사 자리에서도 회사 밖과 같은 임시 이름이에요. 회사 자리의 줄마다 사람을 다시 읽지 않게 기억해 둬요.
  // users 를 고치는 곳이 여럿이라(프로필·가입·계정 삭제·정리) 고친 줄은 이 연결에만 있는 임시 트리거가 알려 줘요. 고친 사람만 다음에 다시 읽어요.
  let realValues = null;
  const realStale = new Set();
  let namesInTx = false; // 지금 트랜잭션에서 이름이 바뀌었는지(tx 가 시작할 때 끄고, 되돌리면 다시 읽어요)
  const rosterMemos = new Map(); // 접속자 명단(rosterOf)
  const nameWatch = `names_touched_${crypto.randomBytes(4).toString('hex')}`;
  db.function(nameWatch, (id) => { realStale.add(Number(id)); rosterMemos.clear(); namesInTx = true; return null; });
  db.exec(`CREATE TEMP TRIGGER ${nameWatch}_u AFTER UPDATE OF name, title, alias, real_name, real_title, profile_open ON main.users BEGIN SELECT ${nameWatch}(NEW.id); END;
    CREATE TEMP TRIGGER ${nameWatch}_i AFTER INSERT ON main.users BEGIN SELECT ${nameWatch}(NEW.id); END`);
  const readRealValues = db.prepare(`SELECT id, real_name, real_title FROM users WHERE alias != '' AND profile_open = 1 AND (?1 IS NULL OR id = ?1)`);
  function realOf(userId) {
    if (!realValues) {
      realValues = new Map(readRealValues.all(null).map((u) => [u.id, { name: u.real_name, title: u.real_title }]));
      realStale.clear();
    } else if (realStale.delete(userId)) {
      const u = readRealValues.get(userId);
      if (u) realValues.set(userId, { name: u.real_name, title: u.real_title }); else realValues.delete(userId);
    }
    return realValues.get(userId);
  }
  // 트랜잭션을 되돌릴 때: 되돌리기 전에 읽은 자리·이름을 버려요
  function forgetPlaces() {
    companySpaces.clear();
    companyRooms.clear();
    if (namesInTx) { realValues = null; rosterMemos.clear(); }
  }
  /** 그 자리에서 보이는 이름. name: 회사 밖에서 보이는 값(users.name) */
  const nameAt = (company, userId, name) => (company ? realOf(userId)?.name : '') || name;
  /** 그 자리에서 보이는 사람 줄(사용자 줄은 id, 구성원 줄은 user_id). 회사 자리이고 프로필을 공개한 사람이면 이름·직함·사진이 진짜 값이고 이메일도 보여요 */
  function personAt(company, u) {
    if (!company || !u) return u;
    const real = realOf(u.user_id ?? u.id);
    return real ? { ...unmasked(u), name: real.name || u.name, title: real.title, show_email: 1 } : u;
  }
  const nameInRoom = (roomId, u) => nameAt(companyRoom(roomId), u.id, u.name);
  /**
   * 어느 자리인지 모르는 길(사람 찾기·접속 중·회사 화면 등): 보는 사람과 같은 회사이거나 회사 워크스페이스를 함께 쓰는 사람인지.
   * 그 사람들만 진짜 값이 보여요. 여러 사람을 볼 때는 돌려준 함수를 되풀이해 써요(사람마다 묻지 않음). u 에는 id 와 email 이 있어야 해요.
   */
  function relatedTo(viewer) {
    const org = orgOf(viewer), teams = userSpaces(viewer.id).filter(companySpace).map(spaceIds);
    return (u) => (!!org && orgOf(u) === org) || teams.some((ids) => ids.has(u.id));
  }
  /** 본인에게 알려 주는 구분: 회사 사람이거나 회사 워크스페이스에 들어 있는지(공개 여부가 회사 밖에만 적용됨) */
  const companyMember = (u) => !!orgOf(u) || userSpaces(u.id).some(companySpace);

  const aiConsent = createAiConsent({
    db, q, now, HttpError, auth, visibleRoom, hit, aiOk, aiValue, pendingAccountDeletions,
    onGameConsent: (...args) => games.onGameConsent(...args), sendTo,
  });

  // 가입 시 확인한 열쇠에만 기본 공간 자격을 발급합니다. pending 증명은 별도의 승인 전에는 사용할 수 없습니다.
  const recordSignup = (spaceId, user) => {
    if (!proofKey) return;
    const proof = signupProof(proofKey, user.status, spaceId, user);
    q.insertSignupDefaultGrant.run(user.id, spaceId, user.public_key, user.sign_public_key, proof, now());
  };
  // 가입 증명은 전체 워크스페이스 번호에 묶여 있어요. 같은 증명으로 그 사람 회사의 기본 워크스페이스 열쇠도 묻지 않고 건네요
  // (회사 가입자는 모두 회사 기본 워크스페이스에 자동으로 들어가요. 회사 전용 계정은 전체 워크스페이스 구성원이 아니어도 증명은 남겨 둬요).
  const verifiedSignupGrant = (spaceId, user, phase = 'active') => {
    if (!proofKey || user.must_change || user.status !== phase) return false;
    const target = q.space.get(spaceId);
    if (!target || target.deleted_at) return false;
    const row = q.signupDefaultGrant.get(user.id);
    if (!row || !q.space.get(row.space_id)?.is_default) return false;
    // 다 받아서 마친 증명은 그 뒤에 들어간 곳에만 써요: 회사 기본 워크스페이스를 나중에 정하면 있던 직원이 모두 들어가고, 회사 전용이던 사람은 전체 워크스페이스에 다시 열려요.
    // 폐기한 증명(중지·재설정)은 done_at 이 없어 어디에도 쓰지 못해요.
    if (row.revoked_at && !(phase === 'active' && row.revoked_at === row.done_at && q.spaceMemberRow.get(spaceId, user.id)?.joined_at >= row.done_at)) return false;
    const fits = target.is_default ? row.space_id === spaceId : (!!orgOf(user) && orgHomeId(orgOf(user)) === spaceId);
    return fits && row.public_key === user.public_key && row.sign_public_key === user.sign_public_key &&
      matchesSignupProof(row.proof, signupProof(proofKey, phase, row.space_id, user));
  };
  // 가입 증명은 전체 워크스페이스와 회사 기본 워크스페이스 열쇠를 다 받은 뒤에 거둬요(하나를 먼저 받아도 다른 하나는 묻지 않고 받게).
  // 구성원인지는 캐시(keyMember)가 아니라 줄로 봐요: 승인하는 중에는 캐시가 아직 승인 전이라, 회사 기본 워크스페이스를 빠뜨리고 거둬요.
  const settleSignupGrant = (user, at) => {
    const row = q.signupDefaultGrant.get(user.id);
    if (!row || (row.revoked_at && row.revoked_at !== row.done_at)) return;
    const places = [q.defaultSpace.get().id, orgHomeId(orgOf(user))].map((sid) => sid && q.spaceMemberRow.get(sid, user.id)).filter(Boolean);
    if (row.done_at && !places.some((m) => m.joined_at >= row.done_at)) return; // 마친 뒤로 새로 들어간 곳이 없음
    if (places.every((m) => spaceKeyVersion(m.space_id) && !missingVersions('space', m.space_id, user.id).length)) q.finishSignupGrant.run(at, user.id);
  };

  // 폐기한 가입 증명을 "마친 것"으로 다시 발급해요(정함 95). 마친 때(done_at)는 돌아온 때가 아니라 폐기한 때예요: 자리를 비운 동안과 그 뒤에 들어간 곳
  // (그사이 정한 회사 기본 워크스페이스 등)에만 쓰이고, 폐기하기 전부터 있던 곳은 열지 않아요.
  //   · 가입하고 승인받을 때 서버가 확인한 증명이 있던 사람만: 증명에 적힌 그때의 열쇠와 이메일로 확인해요. DB 에서 상태만 바꾼 계정에는 없어요.
  //   · 열쇠가 그대로면(중지했다 다시 쓰게 한 사람) 그대로 살리고, 바뀌었으면 이메일로 확인하고 비밀번호를 다시 정한 열쇠일 때만(keyRestore 'mail') 그 열쇠로 다시 만들어요.
  //   · 본인인지 모르는 사람(ask·some)에게는 발급하지 않아요.
  const renewSignupGrant = (userId) => {
    const user = q.userById.get(userId), row = proofKey && q.signupDefaultGrant.get(userId);
    if (!row || !user || user.status !== 'active' || user.must_change || !q.space.get(row.space_id)?.is_default) return;
    if (!matchesSignupProof(row.proof, signupProof(proofKey, 'active', row.space_id, { ...user, public_key: row.public_key, sign_public_key: row.sign_public_key }))) return;
    const how = keyRestore.out(user, true).restore?.how, same = row.public_key === user.public_key && row.sign_public_key === user.sign_public_key;
    if (how === 'ask' || how === 'some' || !(same || how === 'mail')) return;
    q.renewSignupGrant.run(user.public_key, user.sign_public_key, signupProof(proofKey, 'active', row.space_id, user), row.revoked_at && !row.done_at ? row.revoked_at : now(), user.id);
  };

  // ---------- 실시간 중계 ----------
  // 보낼 수 있는 소켓인지: 열려 있고 세션이 아직 만료되지 않았어야 합니다.
  // 만료 시각이 지났으면 보내지 않고 바로 닫습니다(30초마다 도는 점검을 기다리는 사이에 글이 새지 않게).
  function live(ws) {
    if (ws.readyState !== 1) return false;
    if (ws.exp > Date.now() && !pendingAccountDeletions.has(ws.userId)) return true;
    shut(ws, 4401, endReason(ws.sid) || 'session_ended');
    return false;
  }
  // 소켓을 닫습니다. 닫는 인사에 답하지 않는 상대는 1초 뒤에 그냥 끊습니다(답을 30초 기다리며 붙어 있지 않게).
  function shut(ws, code, reason) {
    try { ws.close(code, reason); } catch {}
    setTimeout(() => ws.terminate(), 1000).unref();
  }
  // 소켓으로 보내기. DB 트랜잭션(tx) 안에서는 바로 보내지 않고 모아 두었다가, 커밋한 뒤에 보냅니다(되돌린 변경을 앱에 알리지 않게).
  let txSends = null;
  function wsSend(ws, text) {
    if (txSends) txSends.push([ws, text]);
    else ws.send(text);
  }
  // 트랜잭션 안이면 커밋한 뒤에, 아니면 바로 부릅니다(되돌린 변경으로 폰 알림이 가지 않게).
  function afterCommit(fn) {
    if (txSends) txSends.push([null, fn]);
    else fn();
  }
  // 내 메모 한 줄(평문은 번호·판·고정·때만, 글은 잠긴 채)
  const memoOut = (r) => ({ id: r.id, sealed: r.sealed, rev: r.rev, pinned: !!r.pinned, createdAt: r.created_at, updatedAt: r.updated_at });
  // 잠긴 메모 글의 모양: "s1.memo.<판>." 으로 시작하는 10조각(app/core/sealed.mjs), 상한 MEMO_SEALED_MAX
  function memoSealed(body, rev) {
    if (typeof body !== 'string' || !body || body.length > MEMO_SEALED_MAX) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed');
    const head = body.split('.', 3);
    if (head[0] !== 's1' || body.split('.').length !== 10) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_2');
    if (head[1] !== 'memo' || head[2] !== String(rev)) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_3');
  }
  function sendTo(userId, payload) {
    const set = sockets.get(userId);
    if (!set) return;
    const text = JSON.stringify(payload);
    for (const ws of set) if (live(ws)) wsSend(ws, text);
  }
  // 방 구성원 번호는 메모리에 두고, 구성원이 바뀔 때만 다시 읽습니다(이벤트마다 DB 를 읽지 않게).
  // 함께 두는 값: 구성원마다 "이 번호보다 큰 글만 받음"(from_id, 방에 들어온 때의 마지막 글 번호).
  const memberIdCache = new Map();
  const memberFloorCache = new Map();
  function memberFloors(roomId) {
    let floors = memberFloorCache.get(roomId);
    if (!floors) {
      floors = new Map(q.memberIds.all(roomId).map((r) => [r.user_id, r.from_id || 0]));
      memberFloorCache.set(roomId, floors);
    }
    return floors;
  }
  function memberIds(roomId) {
    let ids = memberIdCache.get(roomId);
    if (!ids) {
      ids = new Set(memberFloors(roomId).keys());
      memberIdCache.set(roomId, ids);
    }
    return ids;
  }
  // 이 사람이 이 방에서 받을 수 있는 글의 시작점. 이 번호보다 큰 글만 줍니다(들어오기 전의 글은 줄도 내용도 주지 않음).
  // 구성원이 아니면 글을 하나도 주지 않습니다(방 자체를 볼 수 없어 visibleRoom 에서 먼저 막힙니다).
  const NO_MESSAGES = Number.MAX_SAFE_INTEGER;
  function floorOf(roomId, userId) {
    const from = memberFloors(roomId).get(userId);
    return from === undefined ? NO_MESSAGES : from;
  }
  // 이 사람이 이 글(DB 의 줄)을 받을 수 있는지. 스레드 댓글은 원글로 봅니다(들어오기 전의 원글에 뒤에 달린 댓글도 받지 않음).
  // 판정 요청·판정 글은 그 글이 가리키는 질문도 받을 수 있어야 합니다(linkedOk 와 같은 규칙).
  const linkedQuestion = (m) => (['decision_request', 'decision'].includes(m.kind) ? Number((typeof m.meta === 'string' ? JSON.parse(m.meta || '{}') : m.meta || {}).questionId) || 0 : 0);
  const canRead = (m, userId, floor = floorOf(m.room_id, userId)) => {
    const linked = linkedQuestion(m);
    return (m.thread_id || m.id) > floor && (!linked || linked > floor);
  };
  // 이 답글을 채널에도 보낸 사본을 이 사람이 볼 수 있는지. 원글보다 늦게 들어온 사람은 스레드를 못 보지만, 사본에 보이는 파일은 받을 수 있습니다(답글의 글은 주지 않음).
  const hasThreadCopy = (reply, userId) => !!reply.thread_id && !reply.deleted && q.threadCopies.all(reply.id, reply.room_id, reply.author_id).some((copy) => canRead(copy, userId));
  // 판정 기록(방의 상태)을 이 사람에게 줄지: 들어온 뒤에 생긴 요청인데 그 질문은 들어오기 전의 글이면 주지 않습니다(요청 글을 주지 않는 것과 같게).
  // 들어오기 전에 생긴 요청의 판정 기록은 지금처럼 방의 상태로 줍니다.
  // 1:1 대화는 들어올 사람이 없어 시작점이 "대화 나가기"에서만 올라갑니다. 그 앞의 판정 기록은 지운 대화의 일부라 주지 않습니다(canRead 그대로).
  const recordOk = (request, userId) => !request || (isDm(q.room.get(request.room_id)) ? canRead(request, userId) : !(request.id > floorOf(request.room_id, userId)) || canRead(request, userId));
  // fromId: 새로 들어오는 사람이면 지금까지의 마지막 글 번호(그 뒤의 글부터 받음). 방을 만들 때부터 있는 사람은 0.
  // 이미 구성원이면 역할과 AI 만 바뀌고 시작점은 그대로입니다. 나갔다 다시 들어오면 새 줄이라 다시 들어온 때부터입니다.
  // chosen: 본인이 이 방의 AI(안 씀 포함)를 정했는지(members.ai_chosen). 한 번 올라가면 내려가지 않습니다. 초대·다시 열기로 생기는 줄은 false.
  // lastId: 읽은 자리와 스레드 바닥(그때의 마지막 글 번호. 이전 글이 안 읽은 글로 쏟아지지 않게). fromId: 이 번호보다 큰 글만 줍니다(0 이면 처음 글부터).
  function setMember(roomId, userId, role, ai, lastId, at, fromId = 0, chosen = false) {
    const floor = Math.max(lastId, fromId);
    for (const ws of sockets.get(userId) || []) {
      const ad = ws.aiMention.get(roomId);
      if (ad && ad.provider !== ai) {
        ws.aiMention.delete(roomId);
        publishedMentionStatus.delete(`${userId}:${roomId}`);
      }
    }
    const isNew = !q.member.get(roomId, userId);
    q.upsertMember.run(roomId, userId, role, ai, floor, at, fromId, floor, chosen ? 1 : 0);
    memberIdCache.delete(roomId);
    memberFloorCache.delete(roomId);
    if (isNew) aiConsent.joined(roomId, userId);
  }
  // 1:1 대화 나가기: 이 사람의 시작점(from_id)을 올립니다. 구성원은 그대로이고 그 번호까지의 글은 줄도 내용도 주지 않습니다.
  // 읽음 위치·스레드 읽음 자리도 함께 올려 지운 대화가 안 읽은 수에 남지 않게 합니다.
  function clearMember(roomId, userId, fromId) {
    q.clearMember.run(fromId, roomId, userId);
    aiConsent.forget(roomId, userId);
    memberFloorCache.delete(roomId);
  }
  function removeMember(roomId, userId) {
    q.deleteMember.run(roomId, userId);
    aiConsent.forget(roomId, userId);
    q.wsDelete.run(roomId, userId); // 나간 대화의 작업 공간 줄(앱의 작업 공간 폴더는 그 Mac 에 남아요)
    // 대화방 게임: 모집·진행·멈춤 판에서 나감으로 처리하고(주인 넘겨받기·규칙 모듈 onLeave), 심판이었으면 기다리던 일을 멈춰요(games.js).
    games.onMemberRemoved(roomId, userId);
    publishedMentionStatus.delete(`${userId}:${roomId}`);
    for (const ws of sockets.get(userId) || []) ws.aiMention.delete(roomId);
    memberIdCache.delete(roomId);
    memberFloorCache.delete(roomId);
    // 서비스 봇: 나간 사람의 봇은 그 방에서 빠지고, 방이 비면 남은 봇도 빠져요(svcBots.js onMemberRemoved)
    svc.onMemberRemoved(roomId, userId);
  }
  // 공간 구성원(쓸 수 있는 계정만)도 메모리에 둡니다. 지운 공간은 구성원이 없는 것으로 봅니다(아무도 못 들어감).
  // 사람 → 그 사람의 공간 번호(지우지 않은 공간, q.mySpaces)도 메모리에 둡니다(접속 알림 받는 사람 고르기, presenceAudience).
  // 이 값은 공간 구성원·공간 지우기가 바뀔 때만 바뀌고, 그런 곳은 모두 spaceIdCache 를 지워요. 그래서 spaceIdCache 를 지울 때(delete·clear)
  // 함께 지워요: 지우는 곳마다 따로 부르다 하나를 빠뜨리면 지난 공간으로 알림이 가는 숨은 결함이 되므로 한 곳에 묶었어요.
  // 지울 때 지난 구성원을 남겨 두었다가 이번 차례가 끝나면 새 구성원과 견줘 space.members 사건을 보내요(flushSpaceMembers).
  // clear(notify): 바뀐 공간을 아는 곳(계정 상태·가입·계정 지우기)은 그 사람의 공간만 견줘요. 넘기지 않으면 알고 있는 공간 모두를 견줘요.
  // clearQuiet: 트랜잭션을 되돌릴 때 캐시만 비워요(되돌렸으니 바뀐 구성원이 없어요. 사건을 보내거나 견주려고 다시 읽지 않아요).
  const userSpaceCache = new Map();
  // /api/keys/people 의 사람 범위: userId -> { ids: Int32Array(번호 순), spaces: 그때의 내 공간, tick, at }. 넣은 차례(= 만든 때 차례)로 두어
  // 오래된 것부터 버려요. 범위(내 공간의 구성원)는 공간 구성원이 바뀔 때만 바뀌고 그런 곳은 모두 아래 SpaceIdCache 를 지나므로, 바뀐 공간의 차례
  // (keyPeopleTouched)가 만든 때보다 늦거나 내 공간 목록이 달라졌으면 버려요(다른 공간이 바뀌었다고 모두 버리지 않게).
  const keyPeopleCache = new Map();
  const keyPeopleTouched = new Map(); // spaceId -> 마지막으로 구성원이 바뀐 차례
  let keyPeopleTick = 0;
  let keyPeopleAllAt = 0; // 모든 공간이 바뀐 것으로 칠 차례(어느 공간인지 모르고 비울 때)
  const touchKeyPeople = (spaceId) => { keyPeopleTick += 1; if (spaceId === undefined) keyPeopleAllAt = keyPeopleTick; else keyPeopleTouched.set(spaceId, keyPeopleTick); };
  function pruneKeyPeople(t = Date.now()) {
    for (const [id, e] of keyPeopleCache) { if (t - e.at <= KEY_PEOPLE_CACHE_MS && keyPeopleCache.size <= KEY_PEOPLE_CACHE_MAX) break; keyPeopleCache.delete(id); }
    if (!keyPeopleCache.size) keyPeopleTouched.clear();
  }
  class SpaceIdCache extends Map {
    delete(spaceId) { noteSpaceChange(spaceId, super.get(spaceId)); userSpaceCache.clear(); touchKeyPeople(spaceId); return super.delete(spaceId); }
    clear(notify) {
      for (const id of notify ?? new Set([...this.keys(), ...spaceSeen.keys()])) noteSpaceChange(id, super.get(id));
      if (notify) for (const id of notify) touchKeyPeople(id);
      this.#clear(!notify);
    }
    clearQuiet() { this.#clear(true); }
    #clear(all) { userSpaceCache.clear(); if (all) touchKeyPeople(); super.clear(); }
  }
  const spaceIdCache = new SpaceIdCache();
  // 공간 구성원이 바뀐 것을 알리는 사건 space.members { spaceId, memberCount, joined?, left? }(설계 H2). 앱은 공간 목록의 memberIds 없이(GET /api/spaces?members=0)
  // 구성원 수, 1:1 대화 줄의 dm.spaceIds, 접속자 목록을 이 사건으로 고쳐요. 옛 앱은 모르는 type 이라 무시해요.
  // - 바뀌기 전 값은 spaceSeen(그 공간을 처음 읽었을 때의 값, 그 뒤로는 마지막으로 견준 값)이에요. 캐시는 바뀐 뒤에 다시 채워질 수 있어
  //   (예: 계정 승인이 상태를 쓴 뒤 열쇠를 저장하며 spaceIds 를 읽음) 바뀌기 전 값으로 믿지 않고, spaceSeen 이 없을 때만 써요.
  //   spaceSeen 은 처음 읽을 때(트랜잭션 밖에서만: 안에서는 이미 바뀐 값일 수 있어요)와 견줄 때만 써요.
  //   같은 차례(동기 실행)가 끝나면 한 번에 새 구성원과 견줘 바뀐 공간만 보내요(여러 사람을 한꺼번에 바꾸는 batchSpaces 도 공간마다 한 번).
  // - 둘 다 없는 공간(서버를 켠 뒤 아무도 읽지 않은 공간)은 바뀌기 전 값을 몰라 보내지 않아요. 공간 목록(GET /api/spaces)을 받은 앱이 있으면 그 공간은 읽혔어요.
  // - 견줄 때 캐시를 새로 채우지 않아요(캐시는 예전처럼 읽을 때만 채워요).
  // - 받는 사람은 바뀐 뒤의 구성원이에요(빠진 사람은 spaces.changed 로 공간 목록을 다시 받아요). 같은 차례에 들어온 사람에게는 left 를 빼고 보내요
  //   (들어오기 전에 누가 있었는지는 알릴 일이 아니에요). 구성원 번호는 지금도 memberIds 로 구성원에게 보이는 값이에요.
  const spaceBefore = new Map();
  const spaceSeen = new Map();
  let spaceFlushQueued = false;
  function noteSpaceChange(spaceId, cached) {
    const before = spaceSeen.get(spaceId) ?? cached;
    if (spaceId == null || !before || spaceBefore.has(spaceId)) return;
    spaceBefore.set(spaceId, before);
    if (!spaceFlushQueued) {
      spaceFlushQueued = true;
      queueMicrotask(flushSpaceMembers);
    }
  }
  // 회사 워크스페이스에 들어오거나 빠지면 그곳 사람과의 1:1 대화에서 보이는 이름이 달라질 수 있어요(companyRoom): 두 사람의 구성원 줄을 다시 알려요.
  function tellCompanyMoves(moved, people) {
    const told = new Set();
    for (const id of moved) for (const room of q.dmsOf.all(id)) {
      const pair = room.dm_key.split(':').map(Number);
      if (told.has(room.id) || !pair.every((x) => people.has(x))) continue;
      told.add(room.id);
      companyRoom(room.id);
      if (Array.isArray(companyRooms.get(room.id))) for (const x of pair) memberChanged(room.id, x);
    }
  }
  function flushSpaceMembers() {
    spaceFlushQueued = false;
    const changed = [...spaceBefore];
    spaceBefore.clear();
    const moved = [];
    if (issueStopping) return;
    for (const [spaceId, before] of changed) {
      let after;
      try {
        after = spaceIdCache.get(spaceId) || new Set(q.spaceMemberIds.all(spaceId).map((r) => r.user_id));
      } catch (e) {
        if (issueStopping) return; // 서버를 닫는 중(DB 닫힘)
        logLine('error', 'space_members_failed', { spaceId, err: errInfo(e) });
        continue;
      }
      spaceSeen.set(spaceId, after);
      const joined = [...after].filter((id) => !before.has(id)).sort((a, b) => a - b);
      const left = [...before].filter((id) => !after.has(id)).sort((a, b) => a - b);
      if (!joined.length && !left.length) continue;
      for (const id of joined) touchRoster(id);
      if (companySpace(spaceId)) tellCompanyMoves([...joined, ...left], new Set([...before, ...after]));
      if (companySpace(spaceId)) for (const id of [...joined, ...left]) sendTo(id, { type: 'org_changed' }); // 회사 워크스페이스에 들어오거나 빠지면 공개 설정의 글이 달라져요(selfUser companyPlace)
      const event = { type: 'space.members', spaceId, memberCount: after.size, ...(joined.length ? { joined } : {}), ...(left.length ? { left } : {}) };
      const fresh = left.length && joined.length ? { type: 'space.members', spaceId, memberCount: after.size, joined } : event;
      const comers = new Set(joined);
      for (const id of after) sendTo(id, comers.has(id) ? fresh : event);
      moved.push({ spaceId, before, people: [...joined, ...left] });
    }
    if (moved.length) presenceMoved(moved);
  }
  // 접속자 명단(GET /api/online 쪽 모드): 목록에 보일 수 있는 사람(지운 계정·옛 봇 계정·숨긴 계정이 아님) 모두의 { id, name } 을 이름순
  // (Intl.Collator('ko'), 지금 화면의 localeCompare(…, 'ko') 와 같은 순서) 다음 번호순으로 하나만 둬요. SQL 정렬은 한글·영문 순서가 달라 쓰지 않아요.
  // 범위(공간 하나·내 공간 모두)는 쪽을 만들 때 그 범위의 구성원(spaceIds, 쓸 수 있는 계정만)으로 걸러요. 그래서 구성원·계정 상태가 바뀌어도
  // 명단은 그대로이고, 사람이 늘거나(가입) 이름·숨김이 바뀔 때만 버려요.
  // 명단은 둘이에요: 회사 밖에서 보이는 이름의 것(false)과 진짜 이름의 것(true). 쓰는 자리에 맞는 것을 골라요(rosterFor).
  const dropRoster = () => { rosterMemos.clear(); };
  const nameOrder = new Intl.Collator('ko').compare;
  const rosterCmp = (a, b) => nameOrder(a.name, b.name) || a.id - b.id;
  function rosterOf(company) {
    let roster = rosterMemos.get(company);
    if (!roster) {
      const list = q.rosterUsers.all()
        .filter((u) => !u.bot_room && !u.directory_hidden)
        .map((u) => ({ id: u.id, name: nameAt(company, u.id, u.name), email: u.email }))
        .sort(rosterCmp);
      rosterMemos.set(company, (roster = { list, pos: new Map(list.map((u, i) => [u.id, i])) }));
    }
    return roster;
  }
  // 한 범위의 명단: 공간 하나면 그 자리의 이름으로, 내 공간 모두(related)면 사람마다 정한 이름으로. 두 명단이 모두 이름순이라 다시 정렬하지 않고 합쳐요.
  function rosterFor(inside, company, related = null) {
    const get = (name, id) => { const { list, pos } = rosterOf(name); return pos.has(id) ? list[pos.get(id)] : null; };
    if (!related) return { list: rosterOf(company).list.filter((u) => inside.has(u.id)), get: (id) => get(company, id) };
    const known = new Set();
    const real = rosterOf(true).list.filter((u) => inside.has(u.id) && related(u) && known.add(u.id));
    const list = [];
    let i = 0;
    for (const u of rosterOf(false).list) {
      if (!inside.has(u.id) || known.has(u.id)) continue;
      while (i < real.length && rosterCmp(real[i], u) < 0) list.push(real[i++]);
      list.push(u);
    }
    return { list: [...list, ...real.slice(i)], get: (id) => get(known.has(id), id) };
  }
  // 명단의 자리가 바뀐 사람(접속 표시·이름·숨김이 바뀜, 공간에 새로 들어옴)을 바뀐 차례 번호·시각과 함께 기억해요(사람마다 마지막 하나).
  // 쪽 커서에 첫 쪽의 차례 번호를 담아 두고, 다음 쪽에서 그 뒤에 자리가 바뀌어 이미 지난 자리로 옮겨 간 사람을 late 로 함께 줘요(쪽 사이에 빠지는 사람이 없게).
  // ROSTER_KEEP_MS 보다 오래된 것은 버리고 버린 것 가운데 가장 큰 차례 번호를 rosterFloor 에 둬요. 커서의 차례 번호가 그보다 작으면
  // 놓친 late 가 있을 수 있어 첫 쪽부터 다시 받게 해요(reset). 차례 번호는 서버 안에서만 뜻이 있어 커서에 서버 실행 번호(rosterRun)를 함께 담아요.
  const ROSTER_KEEP_MS = 10 * 60 * 1000;
  const rosterTouched = new Map();
  const rosterRun = crypto.randomBytes(6).toString('base64url');
  let rosterSeq = 0;
  let rosterFloor = 0;
  function touchRoster(userId) {
    const at = Date.now();
    rosterTouched.delete(userId);
    rosterTouched.set(userId, [++rosterSeq, at]);
    for (const [id, [n, t]] of rosterTouched) {
      if (t >= at - ROSTER_KEEP_MS) break;
      rosterTouched.delete(id);
      rosterFloor = n;
    }
  }
  function userSpaces(userId) {
    let ids = userSpaceCache.get(userId);
    if (!ids) {
      ids = q.mySpaces.all(userId).map((s) => s.id);
      userSpaceCache.set(userId, ids);
    }
    return ids;
  }
  function spaceIds(spaceId) {
    let ids = spaceIdCache.get(spaceId);
    if (!ids) {
      ids = new Set(q.spaceMemberIds.all(spaceId ?? 0).map((r) => r.user_id));
      spaceIdCache.set(spaceId, ids);
      if (spaceId != null && !txDepth && !spaceSeen.has(spaceId)) spaceSeen.set(spaceId, ids); // space.members 가 견줄 바뀌기 전 값(처음 읽을 때만)
    }
    return ids;
  }
  const inSpace = (spaceId, userId) => spaceIds(spaceId).has(userId);
  // 이벤트는 방 구성원 가운데 방이 속한 공간의 구성원에게만 보냅니다(방 구성원으로 남아 있어도 공간에서 빠졌으면 받지 못함).
  function audience(roomId) {
    const inside = spaceIds(q.room.get(roomId)?.space_id);
    return new Set([...memberIds(roomId)].filter((id) => inside.has(id)));
  }
  // 방을 볼 사람·부를 사람·받을 사람·셀 사람은 모두 audience(한 사람이면 canSeeRoom)로 정해요. memberIds 는 "대화의 두 사람이 누구인지"만 말해 줘요:
  // 1:1 대화에서는 워크스페이스에서 빠져도 줄이 남아요(settleDms). SQL 로 물을 때는 roomSight.mjs 를 써요.
  function broadcastRoom(roomId, event, data) {
    for (const id of audience(roomId)) sendTo(id, { type: 'event', roomId, event, data });
  }
  // 입력 중 표시와 AI 진행 상황은 그 방을 보고 있는 화면에만 보냅니다.
  function broadcastViewers(roomId, event, data) {
    const text = JSON.stringify({ type: 'event', roomId, event, data });
    for (const uid of audience(roomId)) for (const ws of sockets.get(uid) || []) if ((ws.viewing === roomId || ws.views?.has(roomId)) && live(ws)) wsSend(ws, text);
  }
  // 봇이 답을 준비하며 웹을 찾는 중인지(bot_progress): 찾는 중이면 답하는 호출 글의 번호를 함께. 찾는 말·주소는 받지도 보내지도 않아요.
  function tellBotWeb(userId, roomId) {
    let messageId = 0;
    for (const ws of sockets.get(userId) || []) messageId ||= ws.botWeb.get(roomId) || 0;
    broadcastViewers(roomId, 'bot.progress', { userId, messageId, web: !!messageId });
  }
  // 글이 실린 이벤트(새 글, 고친 글)를 받을 사람: 방 구성원 가운데 그 글이 올라오기 전부터 있던 사람(공간 구성원)만.
  // 그 글 뒤에 들어온 사람에게는 보내지 않습니다. messageId 는 그 글의 번호(스레드 댓글이면 원글 번호)입니다.
  function readersOf(roomId, messageId) {
    const inside = spaceIds(q.room.get(roomId)?.space_id);
    return [...memberFloors(roomId)].filter(([id, from]) => from < messageId && inside.has(id)).map(([id]) => id);
  }
  // 봇 글이면 글쓴이의 봇 별칭(authorBotAlias)을 함께 실어요(목록·미리보기가 구성원 줄 없이도 대화와 같은 봇 이름을 씀)
  // 서비스 봇 글(meta.svcBot)은 봇 이름으로 보이므로 주인의 별칭을 싣지 않아요(실으면 별칭을 먼저 보는 화면이 사람의 봇 이름으로 보임)
  // 방을 나간 사람의 별칭도 싣지 않아요: 구성원 줄이 없는 대화·찾기에서 "○○님의 봇"인 것과 같게 하고, 나간 뒤에 바꾼 별칭이 남은 사람에게 보이지 않게
  function withBotAlias(m) {
    const alias = m?.authorIsAi && m.authorId && !m.meta?.svcBot && q.member.get(m.roomId, m.authorId) ? q.personalBot.get(m.authorId)?.alias : '';
    return alias ? { ...m, authorBotAlias: alias } : m;
  }
  // 새 메시지·고친 메시지: 잠긴 글 전체를 그대로 보냅니다(잠긴 글은 앞부분만 잘라 보낼 수 없습니다).
  function broadcastMessage(roomId, m, event = 'message.created', replyRecipient = null) {
    m = withBotAlias(m);
    const text = JSON.stringify({ type: 'event', roomId, event, data: m });
    // 판정 요청·판정 글은 그 질문을 받을 수 있는 사람에게만(질문 번호가 더 앞이므로 그 번호로 거릅니다).
    const linked = ['decision_request', 'decision'].includes(m.kind) ? Number(m.meta?.questionId) || 0 : 0;
    const personal = replyRecipient ? JSON.stringify({ type: 'event', roomId, event, data: { ...m, replyToMe: true } }) : text;
    // 넘기기 카드의 시도 표(G2): 글쓴이(봇 주인)의 기기에만 붙여 보내요(다른 구성원에게 가는 글에는 없음)
    const ownerToken = m.authorIsAi && m.authorId && m.meta?.botHandoff ? handoffTokenOf(m.id) : '';
    const ownerText = ownerToken ? JSON.stringify({ type: 'event', roomId, event, data: { ...m, meta: { ...m.meta, botHandoff: { ...m.meta.botHandoff, token: ownerToken } } } }) : '';
    const group = !isDm(q.room.get(roomId));
    // 차단 관계는 받는 사람마다 묻지 않고 한 번에 읽어요: 글쓴이·판정한 사람을 차단한 사람, (스레드 댓글이면) 누구든 차단한 사람.
    const readers = readersOf(roomId, linked || m.threadId || m.id).filter((id) => sockets.get(id)?.size);
    if (!readers.length) return;
    const blockersOf = (target) => new Set(target ? q.blockersOf.all(target).map((r) => r.user_id) : []);
    const authorBlockers = m.authorId && m.kind !== 'system' ? blockersOf(m.authorId) : new Set();
    const decisionBlockers = blockersOf(m.decision?.decidedBy);
    const anyBlockers = m.threadRoot ? new Set(q.blockersAmong.all(JSON.stringify(readers)).map((r) => r.user_id)) : new Set();
    for (const id of readers) {
      const sessions = sockets.get(id);
      const blocked = authorBlockers.has(id);
      const hiddenDecision = decisionBlockers.has(id);
      let payload = id === replyRecipient ? personal : ownerText && id === m.authorId ? ownerText : text;
      if (blocked || hiddenDecision || anyBlockers.has(id)) {
        let data = id === replyRecipient ? { ...m, replyToMe: true } : m;
        if (hiddenDecision) data = { ...data, decision: { ...m.decision, body: '', keyVersion: 0 } };
        if (blocked) data = group ? concealMessage(m) : { ...m, blockedByViewer: true };
        if (m.threadRoot) data = { ...data, threadRoot: { id: m.threadRoot.id, thread: messageOut(m.threadRoot.id, id).thread } };
        payload = JSON.stringify({ type: 'event', roomId, event, data });
      }
      for (const ws of sessions) if (live(ws)) wsSend(ws, payload);
    }
  }
  // 판정 기록이 생겼다는 이벤트: 방을 보는 사람 가운데 그 기록을 받을 수 있는 사람에게만 보냅니다(recordOk).
  function broadcastDecision(roomId, requestId) {
    const request = q.message.get(requestId);
    const decision = q.decisionByRequest.get(requestId);
    for (const id of audience(roomId)) if (recordOk(request, id)) {
      sendTo(id, { type: 'event', roomId, event: 'decision.created', data: decisionOut(decision, id) });
    }
  }
  // 글에 달린 것의 변화(반응): 그 글을 받을 수 있는 구성원의 모든 앱에 보냅니다(그 방을 앞에 띄워 두지 않았어도).
  // 받을 사람은 새 글과 같습니다(readersOf): 그 글 뒤에 들어온 사람과 참여하지 않은 사람에게는 보내지 않습니다.
  function broadcastToReaders(roomId, messageId, event, data) {
    const text = JSON.stringify({ type: 'event', roomId, event, data });
    for (const id of readersOf(roomId, messageId)) for (const ws of sockets.get(id) || []) if (live(ws)) wsSend(ws, text);
  }
  // 고정된 글 목록: 방 구성원의 모든 앱에, 그 사람이 받을 수 있는 글만 추려 보냅니다(그 방을 앞에 띄워 두지 않았어도).
  function broadcastPins(roomId) {
    for (const uid of audience(roomId)) {
      let text = null;
      for (const ws of sockets.get(uid) || []) {
        if (!live(ws)) continue;
        text ??= JSON.stringify({ type: 'event', roomId, event: 'pins.changed', data: pinsOut(roomId, floorOf(roomId, uid), uid) });
        wsSend(ws, text);
      }
    }
  }
  // 한 사람이 앱을 여러 개 켰을 수 있으므로, AI 상태는 켜 둔 앱들의 상태를 모아서 정합니다.
  // 이 사람이 켜 둔 앱 가운데 작업 흐름을 지원하는 것이 있는지. 예전 앱은 AI 상태만 알리고 흐름에는 응답하지 못합니다.
  // 앱이 연결되면 flow_capable 을 한 번 알립니다(흐름 상태 flow_status 를 보낸 소켓도 지원하는 것으로 봄).
  // 폰(client 'mobile')은 AI 를 돌리지 않으므로 작업 흐름의 판정에서 뺍니다(docs/mobile-design.md 1.3). 사람의 접속 표시(presence)는 폰도 셉니다.
  // macOnline: AI 를 맡을 수 있는 앱(Mac)이 하나라도 켜져 있는지. flowAppOf: 켜 둔 Mac 앱이 작업 흐름을 지원하는지(폰만 켰으면 Mac 이 켜질 때까지 기다림, 예전 앱 아님).
  const macOnline = (userId) => { for (const ws of sockets.get(userId) || []) if (!ws.mobile) return true; return false; };
  const flowAppOf = (userId) => { let mac = false; for (const ws of sockets.get(userId) || []) { if (ws.mobile) continue; if (ws.flowCapable) return true; mac = true; } return !mac; };
  function effectiveAiStatus(userId, roomId) {
    let best = 'offline';
    for (const ws of sockets.get(userId) || []) {
      const st = ws.ai?.get(roomId);
      if (st === 'busy') return 'busy';
      if (st === 'online') best = 'online';
    }
    return best;
  }
  // 채널 멘션은 현재 방에 연결된 앱이 같은 공급자를 실제로 준비했다고 광고한 경우에만 허용합니다.
  // 예전 앱은 공급자 광고가 없으므로 일반 AI 상태는 유지하되 멘션 상태는 offline으로 둡니다.
  function effectiveAiMentionStatus(userId, roomId, provider, device = null) {
    if (!provider || provider === 'none') return 'offline';
    let result = 'offline';
    for (const ws of sockets.get(userId) || []) {
      const ad = ws.aiMention.get(roomId);
      if (!live(ws) || ad?.provider !== provider || (device && device !== ad.device)) continue;
      if (ad.status === 'online') return 'online';
      if (ad.status === 'busy') result = 'busy';
    }
    return result;
  }
  // 이 대화에서 봇 호출을 받을 준비가 된 기기가 모두 새 호출 표기(@별칭·@○○님의 봇)를 아는 앱인지(ai_status 의 botMention).
  // 옛 Mac 앱은 글 속의 "@○○님의 AI" 만 알아봐서, 하나라도 옛 앱이면 false 로 알려 부르는 앱이 옛 표기를 넣게 해요. 준비된 기기가 없으면 true.
  function botMentionOf(userId, roomId, provider) {
    if (!provider || provider === 'none') return true;
    for (const ws of sockets.get(userId) || []) {
      const ad = ws.aiMention.get(roomId);
      if (live(ws) && ad?.provider === provider && !ad.bot) return false;
    }
    return true;
  }
  // AI 가 꺼짐으로 보이는 까닭: 앱은 켜져 있는데 AI 가 준비되지 않았을 때 그 앱이 알려 준 것입니다
  // ('folder' 참고할 폴더를 고르지 않았거나 찾을 수 없음, 'ai' 이 Mac 에서 그 AI 를 실행할 수 없음). 앱이 꺼져 있으면 빈 값입니다.
  // 질문을 보내는 사람에게 "앱을 켜면 조사해요"가 아니라 실제 까닭을 알려 주는 데만 씁니다. 저장하지 않고 연결된 앱의 값만 봅니다.
  // 'manual': 준비는 됐지만(online) 남의 질문에 AI를 바로 쓰지 않도록 해 둔 앱. 준비된 앱이 모두 그럴 때만 알립니다
  // (하나라도 바로 조사하는 앱이 있으면 그 앱이 맡으므로 빈 값). 질문한 사람에게 "곧 조사해요" 대신 "확인한 뒤 답해요"를 보이는 데 씁니다.
  function aiWhyOf(userId, roomId) {
    let why = '';
    let manual = false;
    for (const ws of sockets.get(userId) || []) {
      const st = ws.ai?.get(roomId);
      // 조사 중(busy)인 앱도 같습니다: 내가 누른 질문 하나만 조사하는 중이면 'manual' 을 그대로 알려, 조사하지 않는 다른 질문이 "조사 중"으로 보이지 않게 합니다.
      if (st === 'busy' || st === 'online') {
        if (ws.aiWhy?.get(roomId) === 'manual') manual = true;
        else return '';
      }
      if (st === 'offline') why ||= ws.aiWhy?.get(roomId) || '';
    }
    return manual ? 'manual' : why;
  }
  // 내 AI의 흐름 상태(할 일 정리 중·제안 확인 대기·작업 중·결과 확인 대기)와 그 할 일. 저장하지 않고 연결된 앱이 알려 준 값만 봅니다
  // (앱이 꺼지면 사라짐). 같은 사람이 앱을 여러 개 켰으면 값을 알려 준 앱 가운데 하나의 것을 씁니다.
  function flowOf(userId, roomId) {
    for (const ws of sockets.get(userId) || []) {
      const f = ws.flow?.get(roomId);
      if (f) return f;
    }
    return null;
  }
  const publishedFlow = new Map(); // `${userId}:${roomId}` → 마지막으로 방에 알린 값(바뀔 때만 알리게)
  // 그 방에서 "내 AI 참여"를 어떻게 정했는지(앱이 알려 준 값: 'on'·'off'·'unset'. 알린 적이 없으면 ''). DB 에 두지 않습니다.
  function flowAutoOf(userId, roomId) {
    // 같은 계정으로 켠 앱이 여럿이고 값이 다르면: 하나라도 켜 두었으면 켜짐, 아니면 처음 찾은 값
    let found = '';
    for (const ws of sockets.get(userId) || []) {
      const v = ws.flowAuto?.get(roomId);
      if (v === 'on') return 'on';
      if (v && !found) found = v;
    }
    return found;
  }
  function publishFlow(userId, roomId) {
    const f = flowOf(userId, roomId);
    const auto = flowAutoOf(userId, roomId);
    const key = `${userId}:${roomId}`;
    const text = f || auto ? `${f?.flow || ''}:${f?.taskId ?? ''}:${auto}` : '';
    if ((publishedFlow.get(key) || '') === text) return;
    if (text) publishedFlow.set(key, text);
    else publishedFlow.delete(key);
    broadcastRoom(roomId, 'member.flow', { userId, flow: f?.flow || '', flowTaskId: f?.taskId ?? null, flowAuto: auto, flowAt: f?.at || null });
  }
  const publishedWhy = new Map(); // `${userId}:${roomId}` → 마지막으로 방에 알린 까닭(까닭만 바뀌어도 알리게)
  const publishedMentionStatus = new Map(); // `${userId}:${roomId}` → 멘션용 공급자 준비 상태
  function memberAiStatus(userId, roomId) {
    const provider = q.member.get(roomId, userId)?.ai || 'none';
    const why = aiWhyOf(userId, roomId);
    return { userId, aiStatus: effectiveAiStatus(userId, roomId), aiMentionStatus: effectiveAiMentionStatus(userId, roomId, provider), botMention: botMentionOf(userId, roomId, provider), ...(why ? { aiWhy: why } : {}) };
  }
  function publishAiStatus(userId, roomId) {
    const data = memberAiStatus(userId, roomId);
    const { aiStatus: status, aiMentionStatus: mentionStatus, aiWhy: why = '' } = data;
    const key = `${userId}:${roomId}`;
    const whyChanged = (publishedWhy.get(key) || '') !== why;
    if (why) publishedWhy.set(key, why);
    else publishedWhy.delete(key);
    const changed = q.setAiStatus.run(status, roomId, userId, status).changes || whyChanged;
    const mentionKey = `${mentionStatus}:${data.botMention}`;
    if (changed || mentionKey !== (publishedMentionStatus.get(key) || 'offline:true')) {
      if (mentionKey === 'offline:true') publishedMentionStatus.delete(key); else publishedMentionStatus.set(key, mentionKey);
      broadcastRoom(roomId, 'member.status', data);
    }
  }
  function roomRow(roomId) {
    const r = q.room.get(roomId);
    return { id: r.id, spaceId: r.space_id, title: r.title, description: r.description, kind: r.kind, visibility: r.visibility, stage: r.stage, flow: !!r.flow, archived: !!r.archived, updatedAt: r.updated_at, stageAt: r.stage_at || null, createdBy: r.created_by, memberCount: q.memberCount.get(roomId).n };
  }
  // 지금 그 방을 볼 수 있는 사람인지: 방이 속한 공간의 구성원이면서 방 구성원이어야 합니다.
  function canSeeRoom(roomId, userId) {
    const room = q.room.get(roomId);
    return !!room && inSpace(room.space_id, userId) && memberIds(roomId).has(userId);
  }
  // 방에 아직 들어 있는 사람인지. canSeeRoom 과 달리 잠시 사용이 중지된 계정도 들어 있는 것으로 봐요(다시 쓰면 이어서 답할 수 있음).
  // 1:1 대화에서 워크스페이스에 없는 사람은 줄이 남아 있어도 들어 있지 않은 것으로 봐요.
  function stillIn(roomId, userId) {
    if (!q.member.get(roomId, userId)) return false;
    const room = q.room.get(roomId);
    return !isDm(room) || !!q.spaceMemberRow.get(room.space_id, userId);
  }
  // 방에 관한 알림(data.roomId 가 있는 것)은 지금 그 방을 볼 수 있는 사람에게만 보냅니다.
  // 질문한 뒤 공간에서 빠졌거나 방에서 나간 사람에게 답·판정 알림이 따라가지 않게, 이 한 곳에서 막습니다.
  // 방과 관계없는 알림(가입 신청, 공간에 넣음 등)은 그대로 갑니다.
  // 받는 사람이 알림을 끈 방이면 muted 를 붙입니다(앱이 멘션·질문·판정 요청과 내 질문의 답·내 판정 결과·내 글의 댓글만 알리게).
  // 어느 글에 관한 알림이면(data.messageId) 그 글을 받을 수 있는 사람에게만 보냅니다(들어오기 전의 글은 알리지 않음).
  // pushed: 폰으로 보낼 값(보통은 data 그대로). false 면 폰에는 보내지 않고 켜져 있는 앱에만 알려요.
  function notifyUser(userId, kind, data, pushed = data) {
    if (data.roomId && !canSeeRoom(data.roomId, userId)) return;
    if (data.roomId && data.messageId && !(floorOf(data.roomId, userId) < (data.threadId || data.messageId))) return;
    if (data.roomId && data.messageId) {
      const about = q.message.get(data.messageId);
      if (about && (!canRead(about, userId) || (about.author_id && q.hasBlock.get(userId, about.author_id)))) return;
    }
    const pref = data.roomId ? q.pref.get(userId, data.roomId) : null;
    const muted = !!pref?.muted;
    const text = JSON.stringify({ type: 'notify', kind, ...data, ...(muted ? { muted: true } : {}), ...(pref?.muted && pref?.mute_off ? { muteOff: true } : {}) });
    // 외부 확인 요청은 Mac 최근 알림에만 쌓아요(폰 소켓에도, 폰 푸시로도 보내지 않음, SVC_PUSH_KINDS).
    for (const ws of sockets.get(userId) || []) if (live(ws) && (kind !== 'svc_ext_ask' || !ws.mobile)) wsSend(ws, text);
    if (pushed) queuePush(userId, kind, pushed);
  }
  // ---------- 폰 알림(푸시) ----------
  // notifyUser 의 알림과 폰 전용 새 메시지 알림(chat)을 Apple·Google 로 보냅니다(docs/mobile-design.md 6절).
  // 대화 본문은 서버가 모르므로 싣지 않고, 제목은 채널 이름(다이렉트 메시지면 보낸 사람), 본문은 종류 문구, 배지는 안 읽은 수입니다.
  const pushOn = !!(push?.ios || push?.android);
  const pushSender = (device) => push?.[device.platform];
  const pushTimers = new Set();
  let pushClosed = false; // 서버를 닫음: 가던 것이 이제야 실패해도 더 걸지 않아요
  const later = (fn, ms) => {
    if (pushClosed) return;
    const t = setTimeout(() => { pushTimers.delete(t); try { fn(); } catch (e) { logLine('error', 'push_failed', { err: errInfo(e) }); } }, ms);
    t.unref();
    pushTimers.add(t);
  };
  // 옛 판이 저장한 방해 금지 시간(quiet)만 있으면 매일 알림 받는 시간으로 읽어요. 돌려줄 때 quiet 는 hours 에서 다시 만들어요(옛 폰이 읽음).
  function pushPrefsOf(userId) {
    let v = {};
    try { v = JSON.parse(q.pushPrefs.get(userId)?.push || '{}'); } catch {}
    const saved = v && typeof v === 'object' ? v : {};
    const hours = hoursOf(saved.hours || (saved.quiet ? hoursFromQuiet(saved.quiet) : null));
    return { ...PUSH_DEFAULTS, ...saved, dnd: saved.dnd === true, hours, quiet: quietOf(hours, { dnd: saved.dnd === true }) };
  }
  // Mac 앱이 최근 1분 안에 입력이 있었다고 알렸는지({ type: 'active' })
  const macActive = (userId) => [...(sockets.get(userId) || [])].some((ws) => !ws.mobile && ws.activeAt && Date.now() - ws.activeAt < MAC_ACTIVE_MS);
  // 그 세션의 폰이 앞에 있고 그 화면(sees)을 보고 있는지: 뒤로 갈 때 앱이 보낸 view(background)와 최근 활동 시각을 함께 봅니다.
  const inFront = (userId, sid, sees) => [...(sockets.get(userId) || [])].some((ws) => ws.sid === sid && ws.mobile && ws.readyState === 1 && !ws.background
    && Date.now() - (ws.seenAt || 0) < FRONT_MS && sees(ws));
  const watching = (userId, sid, roomId) => inFront(userId, sid, (ws) => ws.viewing === roomId);
  // 이 알림이 말하는 봇의 확인·에이전트 작업이 그 폰의 앞 화면에 떠 있는지(view 의 seeing). 다른 Mac 이 들고 있는 일은 그 화면에 없으니 기기 번호까지 같아야 해요.
  // 봇의 나머지 알림(하지 못함·되풀이 멈춤)은 화면을 보고 있어도 알려요: 그 화면이 바뀌는 것만으로는 알아채기 어려워요.
  const onScreen = (userId, sid, kind, data) => (kind === 'svc_needs_owner' || !!AGENT_PUSH_PREF[kind]) && !!data.mac && inFront(userId, sid, ({ seeing: s }) => s?.mac === data.mac
    && (kind === 'svc_needs_owner' ? s.botId === data.botId : s.solo === data.solo));
  // 그 알림의 메시지를 이미 읽었는지(다른 기기에서 읽음). 메시지가 없는 알림은 읽음을 따지지 않습니다.
  function alreadyRead(userId, data) {
    if (!data.roomId || !data.messageId) return false;
    const m = q.member.get(data.roomId, userId);
    if (!m) return true;
    if (data.threadId && data.threadId !== data.messageId) return Math.max(q.threadRead.get(userId, data.threadId)?.last_read_id || 0, m.thread_floor || 0) >= data.messageId;
    return (m.last_read_id || 0) >= data.messageId;
  }
  // 단계 담당자 지목(stage_nominated)은 메시지가 없어 읽음으로 따지지 못해요. 미룬 사이 수락·거절·취소했거나 다른 사람을 지목했거나
  // 단계가 넘어갔으면(같은 사람을 다음 단계에 또 지목해도 stage_seq 가 바뀜) 끝난 지목이라 보내지 않아요.
  function nominationOver(userId, kind, data) {
    if (kind !== 'stage_nominated') return false;
    const room = q.room.get(data.roomId);
    if (!room || room.stage !== data.stageId || (room.stage_seq || 0) !== data.stageSeq) return true;
    return q.stageAssignment.get(data.roomId)?.nextId !== userId;
  }
  // 서비스 봇 알림이 이미 지난 일인지: 봇을 지웠거나(주인이 달라졌거나), 기다리던 확인에 그사이 답했거나 그 일이 멈췄어요.
  function svcOver(userId, kind, data) {
    if (!String(kind).startsWith('svc_')) return false;
    if (svc.s$.bot.get(data.botId)?.owner_id !== userId) return true;
    return kind === 'svc_needs_owner' && svc.s$.run.get(data.runId)?.state !== 'needs_owner';
  }
  /** 처리할 새 기기 로그인 요청이 남아 있지 않은지(그사이 승인·거절했거나 취소함) */
  const requestOver = (userId, kind) => kind === 'device_request' && !passwordRecovery.deviceRequestsFor(q.userById.get(userId)).length;
  // 알림의 보낸이: 봇이 보낸 것이면 봇 이름(별칭, 없으면 "○○님의 봇", app/core/botName.mjs 와 같은 규칙)과 fromBot.
  // 앱은 fromBot 이면 봇 이름에 조사를 붙여 보여요("도우미가 답했어요"). 옛 앱은 from 만 읽어요.
  // 서비스 봇 글이면(svcName: 서버가 확인한 meta.svcBot.name) 봇 이름 그대로와 fromSvc(앱이 "서비스 봇" 꼬리표를 붙임). 주인 이름·별칭은 쓰지 않아요.
  function senderOf(userId, name, bot, svcName = '') {
    if (!bot) return { from: name };
    if (svcName) return { from: svcName, fromBot: true, fromSvc: true };
    const alias = userId ? q.personalBot.get(userId)?.alias : '';
    // 별칭이 없으면 from 은 예전 그대로(옛 앱이 읽음), botOwner 는 폰 알림이 받는 사람의 언어로 봇 이름을 만들 때 써요.
    return { from: alias || `${name}님의 봇`, fromBot: true, ...(alias ? {} : { botOwner: name || '' }) }; // hangul-ok: 저장하는 기본 봇 이름·예약어 검사(데이터). 화면은 botName 이 그림
  }
  function pushContent(userId, kind, data, room, lang = 'ko') {
    // 별칭 없는 사람의 봇은 보낸 사람 이름을 받는 사람의 언어로 만들어요(botOwner 가 없으면 from 그대로).
    const sender = data.fromBot && !data.fromSvc && 'botOwner' in data ? i18nFor(lang).t(data.botOwner ? 'push.botOf' : 'push.botNameless', { name: data.botOwner }) : data.from;
    // 서비스 봇 확인 요청의 곳 이름(svcConnect pushAsk): 재료(whereL10n, hooks.extLabel.*)가 있으면 이 기기의 언어로, 없거나 그리지 못하면 where(저장된 이름표) 그대로
    const wl = data.whereL10n;
    const tr = i18nFor(lang);
    const place = wl && typeof wl.key === 'string' && /^hooks\.extLabel\.[A-Za-z]{1,20}$/.test(wl.key) && tr.has(wl.key) ? tr.t(wl.key, wl.params && typeof wl.params === 'object' && !Array.isArray(wl.params) ? wl.params : {}) : '';
    const shown = { ...(sender === data.from ? data : { ...data, from: sender }), ...(place ? { where: String(place).slice(0, 100) } : {}) };
    // 내 에이전트 세션 알림: 제목은 세션 제목만(Mac 이 보낸 값), 비면 받는 기기 언어의 "에이전트 작업"(push.agent_untitled), 본문은 상태(push.agent_*).
    // 플랫폼 이름(data.name)은 옛 Mac 도 계속 보내지만 제목에는 쓰지 않아요(2026-12-21 소유자 결정: 플랫폼 이름 빼기).
    const agent = !!AGENT_PUSH_PREF[kind];
    const agentTitle = agent ? data.title || tr.t('push.agent_untitled') : '';
    // 봇 화면이 열리는 서비스 봇 알림: 제목은 봇 이름, 본문은 상태(에이전트 알림과 같은 모양). 무엇을 하려는지·명령·글은 싣지 않아요.
    const svcBot = SVC_BOT_KINDS.includes(kind);
    const title = svcBot ? data.botName || tr.t('bots.serviceBot') : room ? (isDm(room) ? String(shown.from || dmOf(room, userId, lang).name) : room.title) : agent ? agentTitle : (data.spaceName || 'Oh! About');
    const body = pushText(lang, kind, shown);
    const extra = { kind, ...(data.roomId ? { roomId: data.roomId } : {}), ...(data.messageId ? { messageId: data.messageId } : {}), ...(data.threadId ? { threadId: data.threadId } : {}),
      ...(data.taskId ? { taskId: data.taskId } : {}), ...(data.spaceId ? { spaceId: data.spaceId } : {}),
      // 서비스 봇 알림: 폰이 그 봇의 그 일을 열 값만(봇·실행 번호, 확인을 기다리는 Mac 의 기기 번호, mobile/src/ui/pushRoute.js)
      ...(Number.isSafeInteger(data.botId) ? { botId: data.botId } : {}), ...(Number.isSafeInteger(data.runId) ? { runId: data.runId } : {}), ...(svcBot && data.mac ? { mac: data.mac } : {}),
      // 내 에이전트 세션: 폰이 그 세션을 열 값만(세션 키·플랫폼·알린 Mac 의 기기 번호·기다리는 종류). 세션 제목은 알림 제목에만, 내용·경로는 없어요.
      ...(agent ? { solo: data.solo, ai: data.ai, ...(data.mac ? { mac: data.mac } : {}), ...(data.need ? { need: data.need } : {}), ...(data.state ? { state: data.state } : {}) } : {}) };
    return { title, body, hiddenBody: i18nFor(lang).t('push.hidden'), badge: q.unreadTotal.get(userId).n, data: extra,
      threadId: svcBot ? `svc-${data.botId}` : room ? `room-${room.id}` : agent ? `agent-${data.solo}` : '',
      // 같은 봇이 또 기다리거나 또 하지 못했으면 알림을 쌓지 않고 앞의 것을 바꿔요
      ...(kind === 'svc_needs_owner' ? { collapseId: `svc-ask-${data.botId}` } : kind === 'svc_run_expired' ? { collapseId: `svc-end-${data.botId}` } : {}) };
  }
  // 알림을 보낼지 정해 보냅니다. 트랜잭션 안에서 불리면 커밋한 뒤에(되돌린 변경을 알리지 않게), 요청 처리가 끝난 다음 차례에 합니다.
  function queuePush(userId, kind, data) {
    if (!pushOn) return;
    if (String(kind).startsWith('svc_') && !svcPushKinds.includes(kind)) return;
    // 봇의 확인 요청: 잠깐 기다렸다가 그대로 기다리고 있을 때만. 그사이 답하고 다음 확인을 또 기다리면 나중 것만 알려요(svcWaits)
    const ask = kind === 'svc_needs_owner';
    const wait = ask ? waitSvc(data) : data;
    afterCommit(() => later(() => pushNow(userId, kind, wait, false), ask ? svcAskPushMs : 0));
  }
  const waitSvc = (data) => { svcWaits.set(data.runId, ++svcWaitSeq); return { ...data, waitId: svcWaitSeq }; };
  function pushNow(userId, kind, data, deferred) {
    const agentPref = AGENT_PUSH_PREF[kind];
    // 미뤄 둔 에이전트 알림: 돌아오면 다른 판단보다 먼저 기다림 표를 지워요(기기·설정 때문에 일찍 끝나도 표에 남지 않게).
    // 그사이 Mac 에서 읽었거나 답했으면(agent_seen) 또는 같은 세션의 더 새 알림으로 바뀌었으면 버려요.
    if (agentPref && deferred) {
      const k = `${userId}:${data.solo}`;
      if (agentWaits.get(k) !== data.deferId) return;
      agentWaits.delete(k);
    }
    if (kind === 'svc_needs_owner') {
      if (svcWaits.get(data.runId) !== data.waitId) return;
      svcWaits.delete(data.runId);
    }
    if (pendingAccountDeletions.has(userId)) return;
    const svcKind = String(kind).startsWith('svc_');
    // 서비스 봇 알림은 봇 화면이 있는 판으로 등록한 폰에만(옛 앱은 눌러도 갈 곳이 없어요)
    const devices = q.pushDevicesOf.all(userId, now()).filter((d) => pushSender(d) && (!svcKind || d.svc_bots));
    if (!devices.length) return;
    const prefs = pushPrefsOf(userId);
    if (!prefs.enabled) return;
    if (agentPref && prefs[agentPref] === false) return;
    if (svcKind && (prefs.svcBots === false || svcOver(userId, kind, data))) return;
    const room = data.roomId ? q.room.get(data.roomId) : null;
    if (data.roomId && (!room || !canSeeRoom(room.id, userId))) return;
    if (data.messageId) {
      const about = q.message.get(data.messageId);
      if (!about || about.deleted || !canRead(about, userId) || (about.author_id && q.hasBlock.get(userId, about.author_id))) return;
    }
    const pref = room ? q.pref.get(userId, room.id) : null;
    const muted = !!pref?.muted;
    if (kind === 'chat') {
      if (muted || (!isDm(room) && prefs.scope !== 'all')) return;
    } else if (muted && pref.mute_off && (OFF_SILENT.includes(kind) || kind === 'thread')) return; // 알림 끔: 키워드만(폰 푸시는 본문을 못 읽어 키워드 알림이 없으니 방 알림은 모두 막음)
    else if (muted && !PUSH_ALWAYS.includes(kind) && !(kind === 'thread' && data.own)) return;
    // 방해 금지·알림 받는 시간 밖(사용자가 고른 시간대의 시각): 보내지 않아요(Mac 의 알림 설정과 같은 두 칸)
    // 새 기기 로그인 요청은 10분만 기다리고 새 기기 앞에 사람이 서 있으니, 알림 받는 시간은 보지 않아요(Mac 의 승인 요청과 같은 규칙).
    if (prefs.dnd || (kind !== 'device_request' && !inHours(prefs.hours, prefs.tz))) return;
    if (requestOver(userId, kind)) return;
    if (deferred) {
      if (alreadyRead(userId, data) || nominationOver(userId, kind, data)) return;
    } else if (prefs.deferToMac && macActive(userId)) {
      // Mac 을 쓰는 중: 2분 미뤘다가 그사이 읽지 않았으면 보냅니다. 에이전트 알림은 세션마다 하나만 기다리고, Mac 이 agent_seen 을 보내면 지워요.
      if (agentPref) {
        const deferId = ++agentWaitSeq;
        agentWaits.set(`${userId}:${data.solo}`, deferId);
        later(() => pushNow(userId, kind, { ...data, deferId }, true), pushDeferMs);
        return;
      }
      const wait = kind === 'svc_needs_owner' ? waitSvc(data) : data;
      later(() => pushNow(userId, kind, wait, true), pushDeferMs);
      return;
    }
    // 그 채널을 보고 있는 폰은 빼요. 봇 화면으로 가는 알림은 채널에서 답할 수 없으니 채널을 보고 있어도 보내요.
    // 봇의 확인과 에이전트 작업의 알림은 그 봇·그 작업의 화면을 보고 있는 폰을 빼요.
    const targets = devices.filter((d) => !(room && !SVC_BOT_KINDS.includes(kind) && watching(userId, d.session_key, room.id)) && !onScreen(userId, d.session_key, kind, data));
    if (!targets.length) return;
    // 기기마다 등록한 언어(push_devices.lang, 비어 있으면 한국어)로 문구를 만들어요: 같은 언어는 한 번만 만들어요.
    const byLang = new Map();
    for (const d of targets) if (!byLang.has(d.lang || 'ko')) byLang.set(d.lang || 'ko', pushContent(userId, kind, data, room, d.lang || 'ko'));
    // 그 봇의 Mac 이 꺼진 동안에는 한 번만. 한 폰이라도 받으면(또는 모두 받지 못하고 끝나면) told 를 한 번 불러요
    let told = kind === 'svc_run_expired' ? svc.tellAway(data.botId, data.at) : null;
    if (kind === 'svc_run_expired' && !told) return;
    let left = targets.length;
    const ended = (got) => {
      left -= 1;
      if (!told || (!got && left)) return;
      const tell = told;
      told = null;
      try { tell(got); } catch (e) { logLine('error', 'push_failed', { err: errInfo(e) }); }
    };
    for (const d of targets) {
      const msg = byLang.get(d.lang || 'ko');
      const scope = { ...msg.data, recipientId: userId, notificationSession: d.notification_session };
      // 판정(decision)도 폰이 풀어 Mac 알림(describeNotify)처럼 제목·메모를 보여요. 판정을 모르는 옛 폰은 받은 알림 글 그대로예요.
      const preview = d.preview_version === 1 && data.messageId && ['chat', 'mention', 'reply', 'thread', 'question', 'answer', 'decision_request', 'decision'].includes(kind);
      deliverPush(d, preview ? { ...msg, preview: true, data: { ...scope, previewVersion: 1 } } : { ...msg, data: scope }, 0, { data, ended });
    }
  }
  // 미뤄 둔 에이전트 알림(사람:세션 키 → 미룬 번호)과 최근에 받은 알림(사람:종류:세션 키 → 시각, 10초 안에 같은 것은 하나만)
  const agentWaits = new Map();
  let agentWaitSeq = 0;
  const agentRecent = new Map();
  // 폰에 알리려고 기다리는 서비스 봇의 확인(실행 번호 → 마지막 기다림의 번호)
  const svcWaits = new Map();
  let svcWaitSeq = 0;
  // ---------- 앱 아이콘 배지
  // 폰 알림에 실은 배지(안 읽은 수)는 읽어도 그대로 남으므로, 읽음이 바뀌면 그 사람의 iPhone 에 배지 수만 바꾸는 소리 없는 알림을 보냅니다.
  // 같은 사람의 읽음이 잇따르면 badgeGapMs 에 한 번만, 그때의 수로 보냅니다. 기기에 마지막으로 보낸 수와 같으면 보내지 않습니다.
  // Android 는 알림을 띄우지 않고 숫자만 바꿀 수 없어 보내지 않습니다(알림 창의 알림을 지우면 숫자도 줄어듦).
  const badgeSent = new Map(); // 기기(push_devices 의 번호와 토큰) → 마지막으로 보낸 배지 수
  const badgeKey = (d) => `${d.id}:${d.token}`;
  const badgeAt = new Map(); // 사람 → 마지막으로 배지를 보낸 시각
  const badgeWait = new Set(); // 배지 보내기를 기다리는 사람
  const badgeJobs = new Map(); // 기기 → 지금 배지를 맞추는 일(다시 보내기까지). 기기마다 하나뿐이에요
  function queueBadge(userId) {
    if (!push?.ios?.sendBadge) return;
    afterCommit(() => {
      if (badgeWait.has(userId)) return;
      badgeWait.add(userId);
      later(() => { badgeWait.delete(userId); badgeNow(userId); }, Math.max(0, (badgeAt.get(userId) || 0) + badgeGapMs - Date.now()));
    });
  }
  const badgeDevices = (userId) => q.pushDevicesOf.all(userId, now()).filter((d) => d.platform === 'ios' && pushSender(d)?.sendBadge);
  function badgeNow(userId) {
    const devices = badgeDevices(userId);
    if (!devices.length) return;
    const n = q.unreadTotal.get(userId).n;
    const targets = devices.filter((d) => badgeSent.get(badgeKey(d)) !== n);
    if (!targets.length) return;
    badgeAt.set(userId, Date.now());
    for (const d of targets) sendBadge(d, n);
  }
  // 한 기기의 배지를 맞춰요. 못 보내면 그 기기에만 정한 횟수까지 다시 보내요: 보냈던 수가 아니라 그때 다시 센 수예요(늦게 닿은 옛 수가 새 수를 덮지 않게).
  // 그사이 새로 보내기 시작했거나(새 읽음), 글 알림이 그 수를 실어 갔거나, 등록이 사라졌으면 그만둬요. 끝내 못 보내면 다음 읽음이나 알림 때 맞춥니다.
  function sendBadge(d, n, attempt = 0, job = {}) {
    const key = badgeKey(d);
    const mine = () => badgeJobs.get(key) === job;
    badgeSent.set(key, n);
    badgeJobs.set(key, job);
    Promise.resolve().then(() => pushSender(d).sendBadge({ token: d.token, badge: n })).catch((e) => ({ status: 'retry', err: errInfo(e) })).then((r) => {
      if (!mine()) return;
      if (r?.status === 'ok') { badgeJobs.delete(key); return; }
      badgeSent.delete(key);
      const wait = retryIn(r, attempt);
      if (wait >= 0) {
        later(() => {
          if (!mine()) return;
          badgeJobs.delete(key);
          if (!badgeDevices(d.user_id).some((c) => badgeKey(c) === key)) return;
          const cur = q.unreadTotal.get(d.user_id).n;
          if (badgeSent.get(key) !== cur) sendBadge(d, cur, attempt + 1, job);
        }, wait);
        return;
      }
      badgeJobs.delete(key);
      if (r?.status === 'gone') { dropToken(d, r); return; }
      logLine('warn', 'push_badge_failed', { platform: d.platform, user: d.user_id, ...(r?.err ? { err: r.err } : { reason: r?.reason || String(r?.status) }) });
    });
  }
  // 다시 보낼 때까지 기다릴 시간(ms). 다시 보내지 않으면 -1. 푸시 서버가 연결을 닫아 끊긴 것(closed)은 처음 한 번만 곧바로 보내고, 또 끊기면 정한 간격을 기다려요.
  const retryIn = (r, attempt) => (r?.status !== 'retry' || attempt >= pushRetryMs.length ? -1 : r.reason === 'closed' && !attempt ? 0 : pushRetryMs[attempt]);
  // 더는 쓸 수 없는 토큰 지우기. 기록에 토큰은 남기지 않습니다. 지우지 못하면 다음에 보낼 때 다시 지워요.
  function dropToken(d, r) {
    try {
      q.dropPushToken.run(d.token);
      logLine('info', 'push_token_dropped', { platform: d.platform, user: d.user_id, reason: r.reason || '' });
    } catch (e) { logLine('error', 'push_failed', { platform: d.platform, user: d.user_id, err: errInfo(e) }); }
  }
  const sendPush = (d, msg) => Promise.resolve().then(() => pushSender(d).send({ token: d.token, ...msg })).catch((e) => ({ status: 'retry', err: errInfo(e) }));
  const pushFailed = (d, r, attempt) => logLine('warn', 'push_failed', { platform: d.platform, user: d.user_id, ...(r?.err ? { err: r.err } : { reason: r?.reason || String(r?.status) }), tries: attempt + 1 });
  // 이 기기로 지금 보내도 되는지. 다시 보낼 때는 그사이 지난 일이 됐는지도 봐요(지운 글·차단한 사람·끝난 일·처음 보낼 때는 안 읽었는데 그사이 읽은 글)
  function pushReady(d, msg, attempt, { data, seen }) {
    if (pendingAccountDeletions.has(d.user_id)) return false;
    const { kind } = msg.data;
    if (attempt && msg.data.messageId) {
      const about = q.message.get(msg.data.messageId);
      if (!about || about.deleted || (about.author_id && q.hasBlock.get(d.user_id, about.author_id))) return false;
      if (!seen && alreadyRead(d.user_id, msg.data)) return false;
    }
    if (attempt && (svcOver(d.user_id, kind, data) || nominationOver(d.user_id, kind, data) || requestOver(d.user_id, kind))) return false;
    const cur = q.pushDevice.get(d.id);
    return !!cur && !!pushSender(cur) && cur.token === d.token; // 아니면 그사이 로그아웃했거나 토큰이 바뀜
  }
  // 한 기기로 보내기. 다시 보낼 만한 실패는 pushRetryMs 간격으로 다시 시도하고, 더는 쓸 수 없는 토큰은 지웁니다.
  // 다시 보낼 때 알림의 번호(id)는 그대로고(두 번 받아도 하나만 남게) 배지는 그때의 수예요(그사이 바뀐 수를 옛 수로 덮지 않게).
  // data: 알림의 재료(pushNow), ended(got): 이 기기로 보내는 일이 끝남(다시 시도까지). 푸시 서버가 받았으면 true, 끝내 보내지 못했거나 보내지 않았으면 false. 무엇이 던져도 꼭 한 번 불러요.
  function deliverPush(d, msg, attempt = 0, job = {}) {
    const { data = msg.data, ended = () => {} } = job;
    const end = (got) => { if (!got) badgeSent.delete(badgeKey(d)); ended(got); };
    let next = null;
    try {
      const seen = attempt ? job.seen : alreadyRead(d.user_id, msg.data);
      if (pushReady(d, msg, attempt, { data, seen })) next = { msg: attempt ? { ...msg, badge: q.unreadTotal.get(d.user_id).n } : { id: crypto.randomUUID(), ...msg }, job: { data, ended, seen } };
    } catch (e) { logLine('error', 'push_failed', { platform: d.platform, user: d.user_id, err: errInfo(e) }); }
    if (!next) { end(false); return; }
    badgeSent.set(badgeKey(d), next.msg.badge);
    sendPush(d, next.msg).then((r) => {
      if (r?.status === 'ok') { end(true); return; }
      const wait = retryIn(r, attempt);
      if (wait >= 0) { later(() => deliverPush(d, next.msg, attempt + 1, next.job), wait); return; }
      if (r?.status === 'gone') dropToken(d, r); else pushFailed(d, r, attempt);
      end(false);
    });
  }
  // 감사 기록 한 줄. actor 는 한 사람, target 은 당한 사람, space 는 관련 공간입니다.
  // org 는 이 일이 일어난 회사: 공간 일은 그 공간의 회사, 사람 일은 대상의 회사. 둘 다 없으면(회사 설정) 부르는 쪽이 줘요.
  function audit(actor, action, { target = null, space = null, detail = '', org = space ? space.org : orgOf(target) } = {}) {
    // 이름은 겹칠 수 있어 메일도 함께 남깁니다(같은 이름으로 바꾼 사람과 구분). 관리자만 보는 기록이라 본인이 적은 이름으로 남겨요.
    q.insertAudit.run(now(), actor?.id ?? null, realName(actor), action, target?.id ?? null, realName(target), space?.id ?? null, space?.name || '', String(detail || ''), actor?.email || '', target?.email || '', org || '');
  }
  // actorIs: 한 사람의 이름 대신 쓸 말('appAdmin'). actor 는 문장의 임자 자리(ko 는 조사까지), owner 는 대상의 것(ko 는 '○○님의'), who 는 조사 없는 이름, admin 은 '회사 관리자 ○○'이에요.
  const auditOut = (a, locale, actorIs = '') => {
    const key = `server.audit.${a.action.replace(/\./g, '_')}`;
    const i18n = i18nFor(locale);
    // 사람 이름에는 '님'이 붙고(ko), 이름이 아닌 말(삭제된 계정·앱 관리자·이름이 비어 있는 옛 줄)에는 붙지 않아요. 그 말은 보는 사람의 언어로 바꿔요.
    // 이름은 스스로 바꿀 수 있어, 메일이 남아 있으면 이름이 '삭제된 계정'이어도 사람이에요.
    const word = (key2, params) => i18n.t(`server.names.audit.${key2}`, params);
    const who = (name, email, other = '') => {
      const plain = other || (name === DELETED_ACCOUNT_NAME && !email ? 'deleted' : name ? '' : 'unknown');
      return { plain: !!plain, name: plain ? word(plain) : word('person', { name }), owner: word('owner', plain ? { name: word(plain), plain } : { name }) };
    };
    const [actor, target] = [who(a.actor_name, a.actor_email, actorIs), who(a.target_name, a.target_email)];
    const subject = word('subject', { name: actor.name });
    const where = a.space_id != null && (q.space.get(a.space_id)?.is_default || a.space_name === DEFAULT_SPACE_NAME) ? i18n.t('nav.allWorkspaces') : a.space_name || i18n.t('server.names.unknown');
    const params = { actor: subject, who: actor.name, admin: actor.plain ? subject : word('subject', { name: word('companyAdmin', { name: actor.name }) }), target: target.name, owner: target.owner, space: where,
      detail: a.detail || (a.action.startsWith('org.') ? word('goneDomain') : '') }; // 쓰는 사람이 없어 지운 회사(db.js eraseAccountData)
    let text = i18n.has(key) ? i18n.t(key, params) : a.action;
    // 이름이 아닌 말로 시작하는 문장은 첫 글자를 크게(en: "A deleted account …"). 사람 이름은 적은 그대로 둬요.
    if ([actor, target].some((x) => x.plain && text.startsWith(x.name))) text = text[0].toLocaleUpperCase(locale) + text.slice(1);
    return {
      id: a.id, at: a.at, action: a.action, actorId: a.actor_id, actorName: a.actor_name, actorEmail: a.actor_email || '', targetId: a.target_id, targetName: a.target_name, targetEmail: a.target_email || '',
      spaceId: a.space_id, spaceName: a.space_name, detail: a.detail,
      // 줄 글은 보는 관리자의 언어로. 모르는 action 은 action 이름 그대로.
      text,
    };
  };
  // 회사 관리자가 보는 한 줄. 회사 밖 사람(앱 관리자)이 한 일은 누구인지 싣지 않고 '앱 관리자'로만, 대상도 이 회사 사람일 때만 실어요.
  // 이름과 메일은 그때 적어 둔 것이라, 지금 계정을 찾아보지 않아요(회사를 옮긴 사람의 새 메일이 앞 회사에 보이지 않게).
  function orgAuditOut(a, org, locale) {
    // 삭제된 계정은 메일이 함께 지워져 있어요. 메일이 남아 있으면 이름이 무엇이든(이름은 스스로 바꿀 수 있어요) 메일의 회사로만 가려요.
    const outside = (email) => !!email && domainOf(email) !== org;
    const mine = (name, email) => (email ? (outside(email) ? ['', ''] : [name, email]) : [name === DELETED_ACCOUNT_NAME ? name : '', '']);
    const [actor, actorEmail] = mine(a.actor_name, a.actor_email);
    const [target, targetEmail] = mine(a.target_name, a.target_email);
    const out = auditOut({ ...a, actor_name: actor, actor_email: actorEmail, target_name: target, target_email: targetEmail }, locale, outside(a.actor_email) ? 'appAdmin' : '');
    return { id: out.id, at: out.at, action: out.action, text: out.text, actorEmail: out.actorEmail, targetEmail: out.targetEmail };
  }
  // 옛 앱(0.3.0 까지)인지: 새 앱은 요청마다 X-Room-Proto 헤더를 보냅니다. /api/health 가 올라온 앱 버전을 알릴지 정하는 데만 씁니다.
  const isLegacy = (req) => !(Number(req.headers['x-room-proto']) >= PROTO_THREADS);
  // 1:1 대화는 방 이름 대신 상대 이름을 보여 줍니다.
  const isDm = (room) => room?.kind === 'dm';
  /** 1:1 대화의 두 사람 가운데 userId 가 아닌 사람의 번호. 상대가 계정을 삭제했거나 워크스페이스에서 빠져 구성원 줄이 없어도 알아요 */
  function dmPeerId(room, userId) {
    const [a, b] = String((room.dm_key === undefined ? q.room.get(room.id) : room).dm_key || '').split(':').map(Number);
    return (userId === a ? b : a) || 0;
  }
  // "삭제된 계정"은 계정을 정말 삭제했을 때만이에요. 구성원 줄이 없어도(워크스페이스에서 빠지며 지운 예전 서버의 자료) 계정이 있으면 원래 이름이에요.
  // locale 을 주면(요청 한 사람에게만 가는 응답) 그 이름을 그 언어로, 안 주면 옛 앱이 읽는 한국어 그대로(새 앱은 displayNames 가 그림).
  function dmOf(room, userId, locale = null) {
    if (!isDm(room)) return null;
    const known = q.dmPeer.get(room.id, userId) || q.dmPerson.get(dmPeerId(room, userId)), peer = known?.status === 'deleted' ? null : known;
    const seen = personAt(companyRoom(room.id), peer);
    return seen ? { userId: seen.id, name: seen.name, ...profileOf(seen) } : { userId: null, name: locale ? i18nFor(locale).t('server.names.deletedAccount') : DELETED_ACCOUNT_NAME };
  }
  // 1:1 대화를 더 이어 갈 수 없는지: 서로 차단했거나, 상대가 계정을 삭제했거나, 상대가 이 대화가 있는 공간에 없을 때(빠졌거나 회사 전용이 됨)예요: 받을 사람이 없어요.
  function dmContactBlocked(room, userId) {
    if (!isDm(room) || !room.dm_key) return false;
    const peer = dmPeerId(room, userId);
    if (q.pairBlocked.get(userId, peer)) return true;
    return q.userById.get(peer)?.status === 'deleted' || !q.spaceMemberRow.get(room.space_id, peer) || !q.member.get(room.id, peer);
  }
  const dmUnavailable = () => new HttpError(409, 'dm_unavailable', 'errors.dm_unavailable');
  const titleFor = (room, userId, locale = null) => (isDm(room) ? dmOf(room, userId, locale).name : room.title);
  const notifyTitle = (room) => (isDm(room) ? '다이렉트 메시지' : room.title); // hangul-ok: 다른 사람 기기로 가는 알림 값(받는 사람의 언어를 모름). 새 앱은 방 종류와 상대 이름으로 그림
  function requireNotDm(room, message) {
    if (isDm(room)) throw new HttpError(400, 'dm_room', message);
  }

  // 프록시(nginx 등) 뒤에서는 TRUST_PROXY 에 프록시 수를 적어야 사람마다 다른 IP 로 봅니다.
  // X-Forwarded-For 는 클라이언트가 마음대로 적어 보낼 수 있으므로, 믿는 프록시가 붙인 값(오른쪽에서 프록시 수만큼)만 씁니다.
  // 접속 상대가 프록시 주소(trustedProxies)가 아니면 직접 연결로 보고 헤더를 무시합니다.
  const warnedPeers = new Set();
  function fromProxy(req) {
    if (!proxyHops) return false;
    const peer = normIp(req.socket.remoteAddress);
    if (proxySet.has(peer) || proxySet.has('*')) return true;
    if (req.headers['x-forwarded-for'] && !warnedPeers.has(peer) && warnedPeers.size < 50) {
      warnedPeers.add(peer);
      console.warn(`X-Forwarded-For를 무시했어요: 접속 상대 ${peer} 가 믿는 프록시 목록(TRUSTED_PROXY_IPS)에 없어요.`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    }
    return false;
  }
  function clientIp(req) {
    const peer = normIp(req.socket.remoteAddress);
    if (!fromProxy(req)) return peer;
    const list = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    return list.length ? normIp(list[Math.max(0, list.length - proxyHops)]) : peer;
  }
  // 접속 주소별 제한·잠금에 쓰는 묶음(IPv6 는 /64 로 묶어, 주소를 바꿔 가며 제한을 비켜 가지 못하게)
  const ipKey = (req) => ipGroup(clientIp(req));
  // 설치 안내와 설치 스크립트에 넣을 서버 주소. PUBLIC_URL 이 있으면 그것만 쓰고, 없으면 Host 를 엄격히 검사해서 씁니다.
  // X-Forwarded-Proto 는 믿는 프록시가 보낸 "https" 일 때만 반영합니다(그 밖의 값은 스크립트에 들어가지 않음).
  function originOf(req) {
    if (publicOrigin) return publicOrigin;
    const host = String(req.headers.host || '');
    if (host.length > 255 || !HOST_RE.test(host)) throw new HttpError(400, 'bad_host', 'errors.bad_host');
    const secure = !!tls || (fromProxy(req) && String(req.headers['x-forwarded-proto'] || '').trim().toLowerCase() === 'https');
    return `${secure ? 'https' : 'http'}://${host.toLowerCase()}`;
  }

  // ---------- 서버 설정 ----------
  // 가입할 때 관리자 승인을 받을지(기본은 받음). meta 표에 두어 서버를 다시 켜도 그대로입니다.
  // 회사 메일 도메인(ALLOWED_DOMAIN)을 정하지 않은 서버는 승인을 끌 수 없고, 꺼져 있던 값도 켜진 것으로 봅니다
  // (메일을 보내지 않아 주소의 주인인지 확인할 수 없으므로, 도메인 제한마저 없으면 아무나 들어옵니다).
  // 공개 모드(인터넷에 열린 서버)에서는 도메인이 있어도 끌 수 없습니다(그 도메인 메일 주소를 적기만 하면 누구나 들어오므로).
  const approvalLocked = publicMode || !allowedDomain;
  const allowedDomains = String(allowedDomain || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
  const signupApproval = () => approvalLocked || q.metaGet.get('signup_approval')?.value !== '0';
  // 가입 요청 횟수 제한: 접속 주소(IP)마다 1시간에 SIGNUP_LIMIT 번. 서버를 다시 켜면 처음부터 셉니다.
  const signupTimes = new Map(); // ip -> number[]
  function checkSignupRate(ip) {
    if (!rateLimit) return;
    const t = Date.now();
    const list = (signupTimes.get(ip) || []).filter((x) => t - x < SIGNUP_WINDOW_MS);
    if (list.length >= SIGNUP_LIMIT) {
      throw new HttpError(429, 'signup_limited', 'errors.signup_limited', undefined, { signupLimit: SIGNUP_LIMIT });
    }
    list.push(t);
    signupTimes.set(ip, list);
  }
  // 서버 관리자의 차단 스위치: 끄면 어느 방도 질문 조사 때 방의 최근 대화를 참고하지 않습니다(기본은 허용, 방마다 따로 켜야 동작).
  const questionContextAllowed = () => q.metaGet.get('question_context_allowed')?.value !== '0';
  // 공용 메일(gmail·naver 같은 PUBLIC_EMAIL_DOMAINS) 가입을 앱 관리자 승인 없이 바로 들이기(기본 꺼짐). 메일 인증번호를 받는 서버에서만 켜져요
  // (주소의 주인인지 확인한 가입만 바로 들어와요). 공용 메일은 회사가 아니라 회사 관리자도 생기지 않아요.
  const publicMailAuto = () => !!signupCode && q.metaGet.get('public_mail_auto')?.value === '1';
  const adminSettings = () => ({ signupApproval: signupApproval(), questionContextAllowed: questionContextAllowed(), allowedDomain, publicMode, pendingUsers: q.pendingUsers.get().n,
    publicMailAuto: publicMailAuto(), publicMailAutoAvailable: !!signupCode });

  // ---------- 계정 ----------
  // client·device: 로그인한 앱이 알려 준 기기 종류('mac'·'mobile')와 이름(기기 목록에 보임). 폰 세션은 14일 뒤 끝나고, 쓸 때마다 늘어납니다.
  function newSession(userId, { client = 'mac', device = '', install = '', ends = null } = {}) {
    const token = crypto.randomBytes(32).toString('hex');
    const t = now();
    const exp = new Date(Date.now() + (client === 'mobile' ? MOBILE_IDLE_DAYS : SESSION_DAYS) * 864e5).toISOString();
    q.insertSession.run(sessionKey(token), userId, t, exp, client, device, t, install); // DB 에는 토큰의 SHA-256만 둡니다.
    const label = savedDeviceLabel(userId, client, install);
    if (label) q.setSessionLabel.run(label, sessionKey(token));
    // 돌아온 기기의 "로그아웃됨" 줄은 치워요. 앱이 자기 옛 로그인의 해시(ends)를 알려 주면 그 줄만: 설치 번호는 백업으로 새 폰에 옮겨 가 잃어버린 폰과 같을 수 있어요.
    // 해시를 보내지 않는 옛 앱만 설치 번호로 봐요.
    if (ends) for (const x of ends) ended.hide.run(userId, `sha256:${x}`); else if (install) ended.hideInstall.run(userId, client, install);
    sendTo(userId, { type: 'devices.changed' }); // 열어 둔 '로그인한 기기' 목록이 새 로그인을 바로 보이게(QA MR-31)
    return token;
  }
  // 사람이 바꾼 기기 이름(PH-023)은 세션이 아니라 설치에 붙여 둬요: 로그아웃하면 세션이 지워져도 같은 설치로 다시 로그인하면 이어받아요.
  // 설치는 앱이 로그인 때 보내는 무작위 번호(install, 서버는 SHA-256만 둠)로 알아봐요. 기기 이름(device)은 누구나 같은 값을 보낼 수 있어
  // (흔한 모델 이름) 쓰지 않아요: 비밀번호를 아는 사람이 같은 이름으로 로그인해도 내가 붙인 이름을 얻지 못하게. 번호를 보내지 않는 옛 앱은 잇지 않아요.
  // 서버만 쓰는 사용자 설정 칸이라 GET /api/me/settings 에는 나가지 않아요(SETTING_KEYS 밖).
  // 그 설치의 로그인이 하나도 없이 30일이 지나면 지워요(purgeEnded): 로그아웃된 기기의 이름은 30일 동안만 보관해요.
  const deviceLabelKey = (client, install) => `device-label:${client}:i:${install}`;
  function savedDeviceLabel(userId, client, install) {
    if (!install) return '';
    const row = q.userSetting.get(userId, deviceLabelKey(client, install));
    if (row) { try { return String(JSON.parse(row.value) || ''); } catch { return ''; } } // '' 이면 자동 이름으로 돌린 기기
    return q.lastSessionLabel.get(userId, client, install)?.label || '';
  }
  // 폰 알림이 어느 로그인으로 갔는지 확인하는 값. 로그인 토큰과 별도로 발급한 기기 목록 번호입니다.
  function sessionUser(session) {
    const user = selfUser(session);
    return session.s_client === 'mobile' ? { ...user, notificationSession: session.s_sid } : user;
  }
  function loginResult(token, user) {
    return { token, user: sessionUser(q.session.get(sessionKey(token))), keys: accountKeys(user) };
  }
  // 로그인·소켓 인증 요청의 기기 종류와 이름. client 를 주지 않은 앱(지금의 Mac 앱)은 'mac' 입니다.
  // install: 앱 설치마다의 무작위 번호(새 앱만 보냄). 모양이 틀리면 없는 것으로 보고(로그인은 그대로) SHA-256 으로만 둡니다.
  // ends: 그 기기가 이 서버에서 끝낸 로그인들의 SHA-256(없으면 옛 앱). 본인의 줄에만 듣고 저장하지 않아요.
  const hashList = (v, max) => (Array.isArray(v) ? v.slice(0, max).filter((x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)) : []);
  function clientOf(b) {
    if (b.client !== undefined && !CLIENTS.includes(b.client)) throw new HttpError(400, 'bad_client', 'errors.bad_client');
    const install = typeof b.install === 'string' && INSTALL_RE.test(b.install) ? crypto.createHash('sha256').update(b.install).digest('hex') : '';
    return { client: b.client || 'mac', device: cleanDevice(b.device), install, ends: Array.isArray(b.ends) ? hashList(b.ends, 64) : null };
  }
  // 세션을 썼다고 적습니다(1분에 한 번만 씀). 폰 세션은 만료를 지금부터 14일 뒤로 늘리되 로그인한 때부터 30일을 넘기지 않습니다.
  // row: { s_key, s_client, s_created, s_seen, expires_at } 모양(q.session 의 줄). 늘어난 만료는 그 세션의 소켓에도 바로 반영합니다(live).
  function touchSession(row, userId) {
    const t = Date.now();
    if (row.s_seen && t - Date.parse(row.s_seen) < TOUCH_MS) return row.expires_at;
    let exp = row.expires_at;
    if (row.s_client === 'mobile') exp = new Date(Math.min(Date.parse(row.s_created) + MOBILE_MAX_DAYS * DAY_MS, t + MOBILE_IDLE_DAYS * DAY_MS)).toISOString();
    q.touchSession.run(new Date(t).toISOString(), exp, row.s_key);
    for (const ws of sockets.get(userId) || []) if (ws.sid === row.s_key) ws.exp = Date.parse(exp);
    return exp;
  }
  // 끝난 로그인의 까닭: 그때 접속해 있지 않던 기기도 다음에 물으면(401 의 detail.reason, 소켓의 4401) 같은 까닭을 보여 줘요.
  // 그 로그인 값(이나 그 해시)을 실제로 가진 기기만 알 수 있어요. 서버를 다시 켜도 남게 DB 에 두어요.
  // 30일이 지나면 지우는데, 사람이 지우라고 한 까닭(기기를 내보냄·계정 삭제)만은 1년 둬요: 늦게 켜진 기기도 지우게. 그때는 누구의 어느 기기인지는 지우고 해시·까닭·때만 남겨요.
  // 사용 중지는 풀릴 수 있어 30일이에요. 모두 100000줄까지예요. 넘칠 때는 폰이 남긴 글을 지우게 하는 까닭(내보냄·사용 중지·계정 삭제)을 마지막까지 두고, 스스로 로그아웃한 것과 날짜가 지난 것부터 지워요.
  // 한 사람이 로그인을 되풀이해 남의 까닭을 밀어내지 못하게 사람마다 최근 200줄까지예요. 날짜가 지나 끝난 것('expired')은 나중에 올려 쓰려고 적을 뿐 알려 주지 않아요.
  const endedKeep = "CASE WHEN reason IN ('device_removed', 'disabled', 'account_deleted') THEN 0 WHEN reason IN ('logout', 'expired') THEN 2 ELSE 1 END, at DESC";
  const endedDevice = 'sid, client, device, label, install, created_at, last_seen';
  const endedCopy = endedDevice.split(', ').map((c) => `CASE WHEN install <> '' THEN ${c} END`).join(', '); // 설치 번호를 보내지 않는 옛 앱: 돌아왔는지 알 수 없어 목록에 두지 않고, 이름도 남기지 않아요
  const endedBlank = endedDevice.split(', ').map((c) => `${c} = NULL`).join(', ');
  const ENDED_SHOWN = "'password_changed', 'password_recovered', 'password_reset', 'expired'"; // 기기 목록에 남는 까닭(스스로 로그아웃했거나 목록에서 로그아웃시킨 것은 남지 않음)
  const ended = {
    put: db.prepare('INSERT OR REPLACE INTO ended_sessions (token, reason, at, user_id) VALUES (?, ?, ?, ?)'),
    get: db.prepare("SELECT reason FROM ended_sessions WHERE token = ? AND reason <> 'expired'"),
    expire: db.prepare(`INSERT OR IGNORE INTO ended_sessions (token, reason, at, user_id, ${endedDevice}) SELECT token, 'expired', ?, user_id, ${endedCopy} FROM sessions WHERE expires_at < ?`),
    // "로그아웃됨" 줄: 비밀번호가 바뀌었거나 만료돼 끝난 기기의 종류·이름을 까닭과 함께 적어요. 세션을 지우기 전에 불러요.
    device: db.prepare(`INSERT OR REPLACE INTO ended_sessions (token, reason, at, user_id, ${endedDevice}) SELECT token, ?, ?, user_id, ${endedCopy} FROM sessions WHERE token = ?`),
    // 본인의 줄만. 설치 번호가 같아도 묶지 않아요: 잃어버린 폰의 줄이 백업으로 옮긴 새 폰에 가려지지 않게.
    devices: db.prepare(`SELECT * FROM ended_sessions WHERE user_id = ? AND sid IS NOT NULL AND at >= ? AND reason IN (${ENDED_SHOWN}, 'device_removed') ORDER BY last_seen DESC LIMIT 200`),
    // 누른 줄 하나만. 지웠다고 알려 온 줄도 다시 누를 수 있어요(거짓으로 알렸을 수 있음. 정말 지운 기기는 다시 알려 와요)
    askWipe: db.prepare(`UPDATE ended_sessions SET reason = 'device_removed', at = ?, wiped_at = NULL WHERE user_id = ? AND sid = ? AND at >= ? AND (reason IN (${ENDED_SHOWN}) OR (reason = 'device_removed' AND wiped_at IS NOT NULL))`),
    shown: db.prepare(`SELECT 1 FROM ended_sessions WHERE user_id = ? AND sid = ? AND at >= ? AND reason IN (${ENDED_SHOWN}, 'device_removed')`),
    wiped: db.prepare('UPDATE ended_sessions SET wiped_at = ? WHERE token = ? AND sid IS NOT NULL AND wiped_at IS NULL'),
    owner: db.prepare('SELECT user_id FROM ended_sessions WHERE token = ?'),
    hide: db.prepare(`UPDATE ended_sessions SET ${endedBlank} WHERE user_id = ? AND token = ?`),
    hideInstall: db.prepare(`UPDATE ended_sessions SET ${endedBlank} WHERE user_id = ? AND client = ? AND install = ?`),
    ofUser: db.prepare('INSERT OR REPLACE INTO ended_sessions (token, reason, at, user_id) SELECT token, ?, ?, user_id FROM sessions WHERE user_id = ?'),
    raise: db.prepare('UPDATE ended_sessions SET reason = ?, at = ? WHERE user_id = ?'),
    forget: db.prepare(`UPDATE ended_sessions SET user_id = NULL, ${endedBlank} WHERE user_id = ?`),
    // 기한이 지난 줄과, 기기 칸을 모르는 옛 서버가 지운 계정에 남긴 칸: 누구의 어느 기기인지 지워요
    blank: db.prepare(`UPDATE ended_sessions SET user_id = NULL, wiped_at = NULL, ${endedBlank} WHERE (at < ? OR user_id IS NULL) AND COALESCE(user_id, wiped_at, ${endedDevice}) IS NOT NULL`),
    purge: db.prepare(`DELETE FROM ended_sessions WHERE at < CASE WHEN reason IN ('device_removed', 'account_deleted') THEN ? ELSE ? END OR token NOT IN (SELECT token FROM ended_sessions ORDER BY ${endedKeep} LIMIT 100000)`),
    purgeUser: db.prepare(`DELETE FROM ended_sessions WHERE token IN (SELECT token FROM (
      SELECT token, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY ${endedKeep}) AS n FROM ended_sessions WHERE user_id IS NOT NULL) WHERE n > 200)`),
  };
  // 바꾼 기기 이름의 updated_at 은 그 설치의 로그인이 마지막으로 있던 날이에요(하루에 한 번만 적음)
  const labelSeen = db.prepare(`UPDATE user_settings SET updated_at = ? WHERE key GLOB 'device-label:*' AND updated_at < ? AND EXISTS (
    SELECT 1 FROM sessions s WHERE s.user_id = user_settings.user_id AND s.install <> '' AND user_settings.key = 'device-label:' || s.client || ':i:' || s.install)`);
  const labelPurge = db.prepare("DELETE FROM user_settings WHERE key GLOB 'device-label:*' AND updated_at < ?");
  const endReason = (key) => ended.get.get(key)?.reason;
  // 비밀번호가 바뀌어 끝나는 로그인들: 세션을 지우기 전에 불러요(기기 이름을 옮겨 적음)
  function rememberDevices(keys, reason) {
    for (const key of keys) ended.device.run(reason, isoAt(clock()), key);
  }
  /** 날짜가 지난 로그인을 끝난 것으로 옮겨요(매시 정리, 기기 목록을 읽을 때) */
  function settleExpired() {
    ended.expire.run(isoAt(clock()), now());
    q.purgeSessions.run(now());
  }
  const endedSince = () => isoAt(clock() - 30 * DAY_MS); // 줄이 보이는 기한
  /** 기한이 지난 까닭과 기기 이름을 정리해요(켤 때와 매시) */
  function purgeEnded() {
    ended.purge.run(isoAt(clock() - 365 * DAY_MS), endedSince());
    ended.blank.run(endedSince());
    ended.purgeUser.run();
    labelSeen.run(isoAt(clock()), isoAt(clock() - DAY_MS));
    labelPurge.run(endedSince());
  }
  /** 로그아웃된 내 기기들. state: kept 남은 글이 있을 수 있음 · asked 지우라고 해 둠 · none 기기가 남은 것이 없다고 알려 옴 */
  const endedDevices = (userId) => ended.devices.all(userId, endedSince()).map((s) => ({
    id: s.sid, client: s.client, device: s.label || s.device, createdAt: s.created_at, lastSeen: s.last_seen || s.created_at, state: s.wiped_at ? 'none' : s.reason === 'device_removed' ? 'asked' : 'kept',
  }));
  /** 로그아웃된 내 기기에 남은 글을 지우게 해요: 그 기기가 다음에 켜져 물으면 '내보냄'으로 알아요. → 내 기기 줄이 맞는지 */
  function askWipe(userId, sid) {
    if (!ended.shown.get(userId, sid, endedSince())) return false;
    if (ended.askWipe.run(isoAt(clock()), userId, sid, endedSince()).changes) sendTo(userId, { type: 'devices.changed' });
    return true;
  }
  /** 그 로그인을 가졌던 기기가 남은 것을 지웠다고 알려 옴(까닭과 같이 해시를 아는 기기만) */
  function noteWiped(key) {
    const s = q.sessionByKey.get(key);
    if (s && s.expires_at < now()) settleExpired();
    if (ended.wiped.run(isoAt(clock()), key).changes) sendTo(ended.owner.get(key).user_id, { type: 'devices.changed' });
  }
  function rememberEnds(userId, keys, reason) {
    for (const key of keys) ended.put.run(key, reason, isoAt(clock()), userId);
  }
  // 그 사람의 로그인 모두(지금 것, 날짜가 지난 것, 비밀번호를 바꿔 먼저 끝난 것)의 까닭을 이것으로: 다시 로그인할 수 없는 계정이라, 먼저 끝난 폰도 남긴 글을 지워야 해요.
  function rememberAllEnds(userId, reason) {
    const at = isoAt(clock());
    ended.ofUser.run(reason, at, userId);
    ended.raise.run(reason, at, userId);
  }
  const sessionKeysOf = (userId, except = '') => q.userSessions.all(userId, now()).map((s) => s.token).filter((key) => key !== except);
  // 세션 하나를 끝냅니다: DB 에서 지우고, 그 세션으로 열어 둔 소켓도 끊습니다.
  function endSession(key, reason) {
    const userId = q.session.get(key)?.id;
    q.deleteSession.run(key);
    if (userId) rememberEnds(userId, [key], reason); // 있던 로그인만(아무 값으로나 로그아웃을 불러 줄을 늘리지 못하게). 로그아웃하다 꺼진 앱도 다음에 켤 때 알아요
    for (const set of sockets.values()) for (const ws of set) if (ws.sid === key) ws.close(4401, reason);
    if (userId) sendTo(userId, { type: 'devices.changed' }); // 남은 내 기기들의 목록에서 바로 빠지게
  }
  // 열려 있는 소켓의 세션이 아직 유효한지 확인합니다(로그아웃·만료·계정 중지 뒤에 소켓만 남지 않게).
  function checkSessions() {
    const t = now();
    for (const set of sockets.values()) {
      for (const ws of set) {
        const s = q.sessionAlive.get(ws.sid);
        if (!s || s.status !== 'active' || s.expires_at < t) { shut(ws, 4401, endReason(ws.sid) || 'session_ended'); continue; }
        // 열려 있는 소켓도 쓰는 중으로 칩니다(폰 세션 연장). 다른 소켓·요청이 늘린 만료도 여기서 맞춥니다.
        ws.exp = Date.parse(touchSession({ s_key: ws.sid, s_client: s.client, s_created: s.created_at, s_seen: s.last_seen, expires_at: s.expires_at }, ws.userId));
      }
    }
  }
  // 옛 방식(비밀번호를 그대로 보내는) 요청이 오면 받지 않고 업데이트를 알립니다.
  function refuseOldBody(b, ...names) {
    if (names.some((n) => b[n] !== undefined)) throw new HttpError(426, 'update_required', 'errors.update_required');
  }
  // 앱이 올린 로그인용 값·소금값·세기의 모양을 확인하고, 보관할 값으로 바꿉니다. 비밀번호 길이 같은 규칙은 앱이 확인합니다(서버는 비밀번호를 모름).
  function loginValues(b) {
    const n = b.kdfN;
    const ok = KDF_SALT_RE.test(String(b.kdfSalt ?? '')) && Number.isInteger(n) && n >= KDF_MIN_N && n <= KDF_MAX_N && !(n & (n - 1)) && LOGIN_KEY_RE.test(String(b.loginKey ?? ''));
    if (!ok) throw new HttpError(400, 'bad_account_keys', 'errors.bad_account_keys');
    return { hash: loginHash(b.loginKey), salt: b.kdfSalt, n };
  }
  // 공개 열쇠 두 개(대화 열쇠를 받는 X25519, 건넨 열쇠에 서명하는 Ed25519)와 잠긴 개인 열쇠 두 개의 모양을 확인합니다.
  // 쓸 수 없는 공개 열쇠(차수가 낮은 점)는 받지 않습니다. 그런 열쇠가 계정에 남으면 다른 구성원의 앱이 새 열쇠를 만들다 걸립니다.
  function keyPairValues(b) {
    const shaped = [b.publicKey, b.signPublicKey].every((v) => PUBLIC_KEY_RE.test(String(v ?? ''))) && [b.encPrivateKey, b.encSignKey].every((v) => ENC_PRIVATE_RE.test(String(v ?? '')));
    if (!shaped) throw new HttpError(400, 'bad_account_keys', 'errors.bad_account_keys');
    if (!usablePublicKey(b.publicKey) || !usableSignKey(b.signPublicKey)) throw new HttpError(400, 'weak_account_keys', 'errors.weak_account_keys');
    return { publicKey: b.publicKey, encPrivateKey: b.encPrivateKey, signPublicKey: b.signPublicKey, encSignKey: b.encSignKey };
  }
  // 로그인용 값 확인. 없는 계정이어도 같은 계산을 해서, 응답 시간으로 가입한 메일인지 알 수 없게 합니다.
  function verifyLogin(user, loginKey) {
    const given = typeof loginKey === 'string' ? loginKey : '';
    const same = safeEqual(loginHash(given), user && String(user.login_hash).length === 71 ? user.login_hash : loginHash('no-such-user'));
    return !!user && same && LOGIN_KEY_RE.test(given);
  }
  // 로그인한 앱에 돌려주는 내 열쇠: 공개 열쇠와, 열쇠 푸는 값으로 잠근 개인 열쇠(앱이 비밀번호로 풉니다).
  const accountKeys = (u) => ({ publicKey: u.public_key, encPrivateKey: u.enc_private_key, signPublicKey: u.sign_public_key, encSignKey: u.enc_sign_key });
  // 로그인 전에 앱이 비밀번호 계산에 쓸 소금값·세기를 내줍니다. 없는 메일에도 그 메일로 늘 같은 가짜 값을 내주어,
  // 이 응답으로는 가입한 메일인지 알 수 없게 합니다. 가짜 값은 서버만 아는 값(meta 의 prelogin_secret)으로 만들어 서버를 다시 켜도 같습니다.
  let preloginSecret = '';
  function prelogin(b, ip = '') {
    const email = clean(b.email, 120).toLowerCase();
    hit(`prelogin:${ip}`, LIM.loginsPerMinutePerIp * 2, 'errors.too_fast_3');
    const user = q.userByEmail.get(email);
    if (user) return { kdfSalt: user.kdf_salt, kdfN: user.kdf_n };
    if (!preloginSecret) {
      preloginSecret = q.metaGet.get('prelogin_secret')?.value || crypto.randomBytes(32).toString('hex');
      q.metaSet.run('prelogin_secret', preloginSecret);
    }
    return { kdfSalt: crypto.createHmac('sha256', preloginSecret).update(email).digest('hex').slice(0, 32), kdfN: q.commonKdfN.get()?.n || KDF_DEFAULT_N };
  }
  // 로그인 잠금: (메일, 접속 주소 묶음)으로 10분에 8번. 계정 하나가 10분에 LIM.accountFailures 번 넘게 틀리면(여러 주소에서 맞혀 보는 중)
  // 처음 보는 주소 묶음은 묶음마다 LOCKED_PAIR_TRIES 번까지만 받습니다. 계정을 통째로 잠그면 남이 여러 주소에서 일부러 틀려 본인을
  // 계속 막을 수 있어서, 처음 보는 곳의 본인도 몇 번은 해 볼 수 있게 했어요. 틀린 횟수가 LIM.accountFailuresHard 번에 이르면
  // (주소를 아주 많이 바꿔 가며 맞혀 보는 중) 처음 보는 주소는 모두 막습니다.
  // 그 계정으로 로그인에 성공한 적이 있는 접속 주소는 계정 단위 제한에서 빼 줍니다(그 주소도 10분에 8번 제한은 그대로).
  const LOCKED_PAIR_TRIES = 2;
  const lockNoted = new Map(); // email -> 감사 기록에 남긴 마지막 시각
  // 막힘이 풀리기까지 남은 초: 막힘 기준 아래로 내려가려면 가장 오래된 실패들이 10분 창에서 빠져야 해요(화면의 남은 시간 막대).
  const lockSeconds = (row) => Math.max(1, Math.min(600, Math.ceil((new Date(row?.at || Date.now()).getTime() + 10 * 60e3 - Date.now()) / 1000)));
  function requireNotLocked(email, ip, message) {
    const since = new Date(Date.now() - 10 * 60e3).toISOString();
    const own = q.failures.get(email, ip, since).n;
    if (own >= 8) throw new HttpError(429, 'locked', message, { retryAfter: lockSeconds(q.failureAt.get(email, ip, since, own - 8)) });
    const acct = q.accountFailures.get(email, since).n;
    if (acct >= LIM.accountFailures && !q.knownLogin.get(email, ip)) {
      // 관리자가 알 수 있게 감사 기록에 남깁니다(계정마다 10분에 한 번, 있는 계정만).
      const target = q.userByEmail.get(email);
      if (target && Date.now() - (lockNoted.get(email) || 0) > 10 * 60e3) {
        lockNoted.set(email, Date.now());
        audit(null, 'login.account_locked', { target, detail: email });
      }
      if (acct >= LIM.accountFailuresHard) throw new HttpError(429, 'locked', 'errors.locked', { retryAfter: lockSeconds(q.accountFailureAt.get(email, since, acct - LIM.accountFailuresHard)) });
      if (own >= LOCKED_PAIR_TRIES) throw new HttpError(429, 'locked', 'errors.locked', { retryAfter: lockSeconds(q.failureAt.get(email, ip, since, own - LOCKED_PAIR_TRIES)) });
    }
  }
  // 비밀번호가 맞았을 때: 이 접속 주소에서 센 실패만 지우고(다른 주소에서 틀린 횟수는 그대로 둠), 이 주소를 기억합니다.
  function passwordOk(email, ip) {
    q.clearFailuresAt.run(email, ip);
    q.rememberLogin.run(email, ip, now());
  }

  // 가입 메일 주소의 모양과 도메인 제한(ALLOWED_DOMAIN, 비우면 모든 도메인)
  function signupEmail(raw) {
    const email = clean(raw, 120).toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'bad_email', 'errors.bad_email');
    if (allowedDomains.length && !allowedDomains.some((domain) => email.endsWith('@' + domain))) throw new HttpError(400, 'bad_domain', 'errors.bad_domain', undefined, { allowedDomains: allowedDomains.join(', ') });
    return email;
  }
  // 가입 인증번호: 메일 주소는 해시(emailKey)로만 두고, 번호는 서버만 아는 값으로 만든 HMAC 으로만 둡니다(DB 를 읽어도 번호를 알 수 없게).
  let codeSecret = '';
  const emailKey = (email) => 'sha256:' + crypto.createHash('sha256').update(email).digest('hex');
  function codeHash(email, code) {
    if (!codeSecret) {
      codeSecret = q.metaGet.get('signup_code_secret')?.value || crypto.randomBytes(32).toString('hex');
      q.metaSet.run('signup_code_secret', codeSecret);
    }
    return crypto.createHmac('sha256', codeSecret).update(`${email}|${code}`).digest('hex');
  }
  const isoAt = (ms) => new Date(ms).toISOString();
  const nextFace = (v) => Math.max((v || 0) + 1, Math.trunc(clock())); // 다음 사진·얼굴 번호(profileOf)
  const bookmarks = createBookmarks(db, clock);
  const keyCarry = createKeyCarry({ db, HttpError, signedBy, grantText, serverId: deletionServerId, now });
  const keyRestore = createKeyRestore({ db, proofKey, now, missing: missingVersions, onError: (e, userId) => logLine('error', 'key_restore_backfill_failed', { userId, err: errInfo(e) }) });
  // 인증번호는 비밀번호 재설정을 끈 서버도 써요: 관리자의 임시 비밀번호로 들어올 때 본인인지 확인해요(finishReset).
  const passwordRecovery = createPasswordRecovery(clock, { onDrop: keyCarry.drop,
    // 새 기기가 기다리거나 끝난 것을 로그인된 기기에 바로 알려요(요청 내용은 싣지 않음: 앱이 다시 물어 봄). 모르는 옛 앱은 지나쳐요.
    onChange: (request, state, quiet) => sendTo(request.userId, { type: 'key.replacement', state, requestId: request.requestId, ...(quiet ? { quiet: true } : {}) }) });
  const canMail = typeof mailer?.send === 'function' && mailer.transport !== 'log';
  const availableRecovery = (user) => user?.status === 'active' && !pendingAccountDeletions.has(user.id) ? user : null;
  const recoveryUser = (id) => availableRecovery(q.userById.get(id));
  function recoveryEmail(body) {
    if (!accountRecoveryEnabled) throw new HttpError(404, 'not_found', 'errors.not_found');
    return cleanEmail(body);
  }
  function cleanEmail(body) {
    const email = clean(body.email, 120).toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'bad_email', 'errors.bad_email');
    return email;
  }
  // 메일의 제목·본문은 사전(mail.*)에서 메일을 일으킨 요청의 언어로 만들어요.
  const mailText = (locale, key, params) => errorText(locale, `mail.${key}`, params);
  const mailHtml = (locale, kind, values) => renderMailHtml(kind, { locale, supportEmail: contactEmail, siteUrl: servesOfficialSite ? OHABOUT_SITE_ORIGIN : publicOrigin, t: (key, params) => mailText(locale, key, params), ...values });
  function sendRecoveryMail(mail) {
    Promise.resolve().then(() => mailer.send(mail)).catch((e) => logLine('warn', 'password_recovery_mail_failed', mailError(e)));
  }
  // 쓰던 기기에서 거절한 뒤 하루 동안은 이메일 인증번호만으로 비밀번호를 새로 정할 수 없어요. 쓰던 기기가 승인하면 바로 돼요.
  // 거절한 뒤에 관리자가 임시 비밀번호를 만들었으면 그 비밀번호로 마치는 길(finishReset)만 열려요: 모든 기기가 로그아웃돼 승인할 기기가 없고, 막는 것은 주인뿐이에요.
  // 거절한 때(recovery_rejected_at)는 지우지 않아요: 이메일만 훔친 사람이 finishPasswordRecovery 로 마칠 수 있게 되니까요.
  // 거절은 7일에 두 번까지이고 두 번째는 지금 비밀번호가 있어야 해서(rejectReplacement), 훔친 기기나 비밀번호로 주인을 계속 막을 수 없어요.
  const rejectedAt = (user) => Date.parse(user?.recovery_rejected_at || '') || 0;
  const blockedUntil = (user) => { const until = rejectedAt(user) + DAY_MS; return until > clock() ? isoAt(until) : ''; };
  // 번호가 맞은 뒤에만 불러요: 계정이 있는지, 거절했는지가 남에게 드러나지 않게.
  function requireNotRejected(user) {
    const until = blockedUntil(user);
    if (!until) return;
    // orgCanReset: 회사 관리자에게 임시 비밀번호를 부탁할 수 있는지. 관리자에게는 막혔다는 것을 알리지 않아요(D-20). 본인이 직접 부탁해요.
    const org = orgOf(user), help = !!org && q.orgAdmins.all(org).some((admin) => canResetPassword(admin, user));
    throw new HttpError(403, 'recovery_rejected', 'errors.recovery_rejected', { until, ...(help ? { orgCanReset: true } : {}) });
  }
  // 임시 비밀번호를 받아 아직 새로 정하지 않은 계정인지. 이 사람에게는 비밀번호 재설정을 끈 서버도 번호를 줘요.
  const resetting = (user) => !!user?.must_change && !resetInfo(user).expired;
  const resetSinceReject = (user) => resetting(user) && Date.parse(user.reset_at || '') > rejectedAt(user);
  function startPasswordRecovery(body, ip, locale = 'ko') {
    const email = cleanEmail(body);
    const user = availableRecovery(q.userByEmail.get(email));
    const { limited, spent, code } = passwordRecovery.start(email, ip, accountRecoveryEnabled || resetting(user) ? user : null);
    if (limited) throw new HttpError(429, 'recovery_limited', 'errors.recovery_limited');
    if (spent) throw new HttpError(429, 'recovery_spent', 'errors.recovery_spent');
    if (code && canMail) {
      // 막힌 동안에도 보내요(쓰던 기기에서 승인받을 때 필요). 언제부터 되는지는 메일에 적어요. 임시 비밀번호가 있어도 이메일만으로는 막혀 있어 똑같이 적어요.
      const until = blockedUntil(user);
      const values = { code, until: until && mailWhen((key, params) => mailText(locale, key, params), until) };
      sendRecoveryMail({
        to: email, subject: mailText(locale, 'recoverySubject', { code }),
        text: mailText(locale, 'recoveryBody', values), html: mailHtml(locale, 'recovery', { ...values, email }),
      });
    } else if (code) {
      // 이메일을 보내지 않는 서버: 서버를 운영하는 사람이 본인인지 확인하고 알려 줘요(server/deploy.md). 관리 화면에는 보이지 않아요.
      logLine('warn', 'reset_code', { email, code, minutes: RECOVERY_SECONDS / 60, note: '임시 비밀번호로 들어오려는 사람의 인증번호예요. 본인인지 확인한 뒤 알려 주세요.' }); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    }
    return { ok: true, expiresInSec: RECOVERY_SECONDS };
  }
  // 번호를 넣은 걸음에서 바로 확인해요(비밀번호를 다 정한 뒤에야 틀린 것이나 막힌 것을 알지 않게). 번호는 그대로 남고, 틀린 횟수는 마칠 때의 것과 함께 세요.
  function checkRecoveryCode(body, ip) {
    const email = cleanEmail(body), user = availableRecovery(q.userByEmail.get(email));
    const { limited, valid } = passwordRecovery.check(email, ip, accountRecoveryEnabled || resetting(user) ? user : null, body.code);
    if (limited) throw new HttpError(429, 'recovery_limited', 'errors.recovery_limited_2');
    if (!valid) throw new HttpError(400, 'bad_recovery_code', 'errors.bad_recovery_code');
    requireNotRejected(user);
    return { ok: true };
  }
  // 계정에 일어난 일을 본인의 이메일로 알려요(받는 사람이 앱에서 고른 언어, 고르지 않았으면 요청한 언어). 보내지 못해도 하던 일은 그대로 끝나요.
  function mailOwner(user, kind, locale) {
    if (!canMail) return;
    let picked = '';
    try { picked = JSON.parse(q.userSetting.get(user.id, 'language')?.value || '""'); } catch { /* 읽을 수 없으면 요청한 언어로 */ }
    const lang = picked && picked !== 'auto' ? picked : locale;
    const t = (key, params) => mailText(lang, key, params), at = now(), about = { canReset: accountRecoveryEnabled, support: contactEmail };
    sendRecoveryMail({
      to: user.email, subject: t(`${kind}Subject`),
      text: `${t(`${kind}Body`, about)}\n\n${t('noticeDetails', { when: mailWhen(t, at), email: user.email, support: contactEmail })}`,
      html: mailHtml(lang, kind, { email: user.email, now: at, canReset: accountRecoveryEnabled }),
    });
  }
  // 로그인이 끊긴다고 본인의 폰에 한 번 알려요. 폰 등록은 로그인과 함께 지워지므로, 지우기 전에 불러 두고 다 끝난 뒤에 보내요.
  // 방해 금지·알림 받는 시간과는 상관없어요(나중에 보낼 수 없음). 폰 알림을 끈 사람에게는 보내지 않아요.
  // by: 이 일을 한 앱 설치. 로그인한 채 비밀번호를 새로 정한 폰은 새 로그인으로 이어지니 알리지 않아요.
  function signedOutPush(userId, kind, by = '') {
    const devices = pushOn && pushPrefsOf(userId).enabled ? q.pushDevicesOf.all(userId, now()).filter((d) => pushSender(d) && !(by && d.install === by)) : [];
    return () => {
      for (const d of devices) {
        const msg = pushContent(userId, kind, {}, null, d.lang || 'ko');
        const out = { id: crypto.randomUUID(), ...msg, data: { ...msg.data, recipientId: userId, notificationSession: d.notification_session } };
        const send = (attempt) => {
          // 다시 보낼 때: 그사이 계정이 사라졌거나 이 폰으로 다시 로그인했으면 지난 일이에요
          if (attempt && (pendingAccountDeletions.has(userId) || q.userById.get(userId)?.status !== 'active' || q.pushToken.get(d.token))) return;
          sendPush(d, out).then((r) => {
            const wait = retryIn(r, attempt);
            if (wait >= 0) later(() => send(attempt + 1), wait);
            else if (r?.status !== 'ok') pushFailed(d, r, attempt);
          });
        };
        send(0);
      }
    };
  }
  // self: 로그인해 있는 기기가 스스로 승인할 요청(passwordRecovery.js). 이메일은 지금 로그인한 계정의 것이고, 다른 기기에 알리지 않아요.
  function startDeviceReplacement(body, ip, { self = false } = {}) {
    const email = recoveryEmail(body);
    const user = availableRecovery(q.userByEmail.get(email));
    const publicKey = String(body?.publicKey || '');
    const signPublicKey = String(body?.signPublicKey || '');
    if (!PUBLIC_KEY_RE.test(publicKey) || !PUBLIC_KEY_RE.test(signPublicKey) ||
        !usablePublicKey(publicKey) || !usableSignKey(signPublicKey)) {
      throw new HttpError(400, 'bad_replacement_proof', 'errors.bad_replacement_proof');
    }
    const result = passwordRecovery.deviceRequest(email, ip, user, body.code, { publicKey, signPublicKey }, cleanDevice(body?.device), { carries: body?.carry === 1, self });
    if (result.limited) throw new HttpError(429, 'recovery_limited', 'errors.recovery_limited_2');
    if (!result.valid) throw new HttpError(400, 'bad_recovery_code', 'errors.bad_recovery_code');
    if (result.notify && !keyRestore.unconfirmed(user)) queuePush(user.id, 'device_request', {});
    return { ...result.request, carry: 1 };
  }
  // 옮길 것(keyCarry.js): 로그인한 기기가 만들어 맡기고, 승인된 요청의 새 기기가 받아 서명해 돌려줘요.
  function carryRequest(user, requestId) {
    const request = passwordRecovery.openRequest(requestId, user);
    if (!request) throw new HttpError(409, 'replacement_request_stale', 'errors.replacement_request_stale');
    return request;
  }
  function carryTaker(requestId, ip) {
    hit(`carry:${ip}`, LIM.carryPerMinute, 'errors.too_fast_5');
    const request = passwordRecovery.approvedRequest(requestId, recoveryUser);
    if (!request) throw new HttpError(409, 'replacement_request_stale', 'errors.replacement_request_stale');
    return request;
  }
  // 인증번호 보내기. 이미 가입한 메일이어도 같은 응답을 돌려줍니다(계정이 있는지 드러내지 않음. 그때는 메일을 보내지 않음).
  // 같은 메일함(mailboxOf: + 꼬리표·gmail 점을 뺀 모양) 1분에 1번·하루 LIM.signupCodesPerEmailDay 번, 같은 접속 주소(ip 는 ipGroup 묶음)
  // 1시간에 LIM.signupCodesPerIpHour 번, 서버 전체 1시간에 LIM.signupCodesPerHour 번까지(429 too_many_codes).
  let codeCapNoted = 0;
  function requestSignupCode(b, ip = '', locale = 'ko') {
    if (!signupCode) throw new HttpError(400, 'code_off', 'errors.code_off');
    const email = signupEmail(b?.email);
    const key = emailKey(email);
    const sendKey = emailKey(mailboxOf(email));
    const t = clock();
    q.purgeCodeSends.run(isoAt(t - DAY_MS));
    q.purgeSignupCodes.run(isoAt(t - DAY_MS));
    const tooMany = (message) => new HttpError(429, 'too_many_codes', message);
    if (q.codeSendsByEmail.get(sendKey, isoAt(t - 60e3)).n >= 1) throw tooMany('errors.too_many_codes');
    if (q.codeSendsByEmail.get(sendKey, isoAt(t - DAY_MS)).n >= LIM.signupCodesPerEmailDay) throw tooMany('errors.too_many_codes_2');
    if (q.codeSendsByIp.get(ip, isoAt(t - 3600e3)).n >= LIM.signupCodesPerIpHour) throw tooMany('errors.too_many_codes_3');
    if (q.codeSendsSince.get(isoAt(t - 3600e3)).n >= LIM.signupCodesPerHour) {
      if (t - codeCapNoted > 10 * 60e3) {
        codeCapNoted = t;
        logLine('warn', 'signup_codes_capped', { perHour: LIM.signupCodesPerHour });
      }
      throw tooMany('errors.too_many_codes_4');
    }
    q.addCodeSend.run(sendKey, ip, isoAt(t));
    if (!q.userByEmail.get(email)) {
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      q.putSignupCode.run(key, codeHash(email, code), isoAt(t + SIGNUP_CODE_SEC * 1000), isoAt(t));
      audit(null, 'signup.code_sent', { detail: key });
      // 처음 설정 번호: 계정이 하나도 없는 서버(첫 가입자가 앱 관리자가 됨)에서는 메일을 보내지 않고, 번호를 서버 로그에만 남깁니다.
      // 메일을 받을 수 없는 주소(예: admin@<내 도메인>)로 첫 관리자를 만들 수 있게 하려는 것입니다. 로그는 서버 운영자만 보므로,
      // 서버를 처음 띄운 사람만 첫 계정을 만들 수 있습니다. 첫 계정이 생기면 지금처럼 메일로만 보냅니다.
      if (q.userCount.get().n === 0) {
        if (typeof onBootstrapCode === 'function') onBootstrapCode({ email, code });
        else logLine('warn', 'bootstrap_code', { code, minutes: SIGNUP_CODE_SEC / 60, note: '계정이 없는 서버의 첫 가입(앱 관리자)용 인증번호예요. 메일은 보내지 않았어요.' }); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
        return { ok: true, expiresInSec: SIGNUP_CODE_SEC, by: 'operator' }; // 앱이 메일이 아니라 서버 로그를 보라고 안내해요(옛 앱은 무시)
      }
      // 메일은 응답을 기다리게 하지 않고 보냅니다(보내는 데 걸리는 시간으로 계정이 있는지 드러나지 않게). 실패는 받는 주소 없이 로그에만 남깁니다.
      Promise.resolve().then(() => mailer.send({
        to: email,
        subject: mailText(locale, 'signupSubject', { code }),
        text: mailText(locale, 'signupBody', { code }), html: mailHtml(locale, 'signup', { code, email }),
      })).catch((e) => logLine('warn', 'mail_failed', mailError(e)));
    }
    return { ok: true, expiresInSec: SIGNUP_CODE_SEC };
  }
  // 가입 때 인증번호를 확인합니다. 없거나 시간이 지났거나 SIGNUP_CODE_TRIES 번 틀린 번호는 받지 않습니다(detail.left 는 남은 횟수).
  // 맞으면 그 번호의 열쇠(emailKey)를 돌려줍니다. 번호는 가입이 끝난 뒤에 지웁니다(가입 횟수 제한에 걸려도 같은 번호로 다시 할 수 있게).
  function checkSignupCode(email, code) {
    const key = emailKey(email);
    const row = q.signupCode.get(key);
    const bad = (left) => new HttpError(400, 'bad_code', left > 0 ? 'errors.bad_code' : 'errors.bad_code_2', { left }, { left });
    if (!row || row.expires_at <= isoAt(clock()) || row.tries >= SIGNUP_CODE_TRIES) throw bad(0);
    const given = typeof code === 'string' ? code.trim() : typeof code === 'number' ? String(code).padStart(6, '0') : '';
    if (!/^\d{6}$/.test(given)) throw bad(SIGNUP_CODE_TRIES - row.tries);
    if (!safeEqual(codeHash(email, given), row.code_hash)) {
      q.signupCodeTried.run(key);
      throw bad(SIGNUP_CODE_TRIES - row.tries - 1);
    }
    return key;
  }

  // 가입: 앱이 비밀번호로 계산한 로그인용 값과, 새로 만든 열쇠 쌍(공개 열쇠 + 잠긴 개인 열쇠)을 올립니다.
  // 메일 확인을 켠 서버(signupCode)는 POST /api/signup/code 로 받은 번호(code)도 함께 받습니다.
  function signup(b, ip = '', locale = 'ko') {
    refuseOldBody(b, 'password');
    const email = signupEmail(b.email);
    const name = cleanName(b.name);
    if (!name) throw new HttpError(400, 'bad_name', 'errors.bad_name');
    const login = loginValues(b);
    const pair = keyPairValues(b);
    // 인증번호를 먼저 봅니다: 이미 가입한 메일에는 번호를 보내지 않으므로 여기서 막혀, 메일 확인을 켠 서버에서는 계정이 있는지 드러나지 않습니다.
    // 번호를 틀린 요청은 아래 가입 횟수에 세지 않습니다(번호마다 틀릴 수 있는 횟수가 따로 있음).
    const codeKey = signupCode ? checkSignupCode(email, b.code) : null;
    // 형식이 맞는 요청만 셉니다(오타로 돌려보낸 것은 세지 않음). 이미 가입한 메일인지 묻는 요청도 셉니다.
    checkSignupRate(ip);
    if (q.userByEmail.get(email)) throw new HttpError(409, 'exists', 'errors.exists');
    const first = q.userCount.get().n === 0;
    // 처음 가입한 사람(앱 관리자)과, 승인을 꺼 둔 동안 가입한 사람은 바로 쓸 수 있습니다. 메일 도메인 제한은 위에서 그대로 적용됩니다.
    const joinOrg = orgOf({ email });
    // 전역 가입 승인 설정은 회사 계정의 승인 경계를 우회하지 않습니다.
    // 첫 회사 계정과 이미 대표가 있는 회사의 추가 계정은 회사 경로를 따릅니다.
    const companyJoin = !first && !!joinOrg;
    // 회사 대표가 있는 회사가 '승인 없이 바로 가입'을 골랐으면, 메일 인증번호를 거친 가입은 바로 들어옵니다(대표가 없는 회사는 앱 관리자 승인 그대로).
    // 대표가 사용 중지(disabled)면 바로 가입도 멈춰요(q.orgAdmin 은 쓰는 계정의 대표만 찾음).
    const orgAuto = companyJoin && !!codeKey && !!q.orgAdmin.get(joinOrg) && orgAutoApprove(joinOrg);
    // 공용 메일 바로 가입: 앱 관리자가 켜 두었고 메일 인증번호를 확인한 가입이면 승인 없이 들어와요.
    const publicAuto = !first && !joinOrg && !!codeKey && publicMailAuto();
    const active = first || orgAuto || publicAuto || (!companyJoin && !signupApproval());
    // 회사 전용 가입을 켠 회사의 새 가입자는 회사 전용 계정이에요(전체 워크스페이스에 넣지 않음).
    const orgOnlyJoin = companyJoin && orgCompanyOnly(joinOrg);
    // 이름과 직함은 적은 그대로 real_* 에 두고, 다른 사람에게는 공개 여부에 따른 값만 보여요(회사 계정은 회사 안에서만 공개로, 그 밖의 계정은 비공개로 시작해요).
    const title = cleanTitle(b.title), alias = newAlias(locale, aliasTaken(db)), open = privateProfiles && !joinOrg ? 0 : 1, show = outOpen({ email }, open);
    tx(() => { // 두 줄이 함께: 사이에서 멈추면 적은 이름이 임시 이름으로 굳어요
      q.insertUser.run(email, show ? name : alias, show ? title : '', login.hash, login.salt, login.n, pair.publicKey, pair.encPrivateKey, pair.signPublicKey, pair.encSignKey, active ? 'active' : 'pending', first ? 1 : 0, now());
      q.setPrivacy.run(name, title, alias, open, show, show, privateProfiles ? 0 : show, q.userByEmail.get(email).id);
    });
    dropRoster(); // 접속자 명단에 새 사람(승인되면 구성원으로 걸러져 보여요)
    if (codeKey) q.dropSignupCode.run(codeKey);
    // 서버를 처음 연 사람은 자기 회사의 대표 관리자이기도 해요(소유자 결정 56). 그러지 않으면 두 번째로 가입한 동료가 그 자리를 받았어요(MA1-03).
    if (first && joinOrg && openerLeadsOrg) {
      const opener = q.userByEmail.get(email);
      q.setOrgAdmin.run(1, opener.id);
      audit(opener, 'org.admin_grant', { target: opener, detail: joinOrg });
    }
    if (orgOnlyJoin) q.setOrgOnly.run(1, q.userByEmail.get(email).id);
    let user = q.userByEmail.get(email);
    // 새 계정 표시: 처음 설정을 아직 끝내지 않은 계정으로 적어 둡니다. 이 키가 없는 계정은 앱이 기존 계정으로 보고 처음 설정을 띄우지 않아요(app/core/onboarding.mjs).
    q.putUserSetting.run(user.id, 'onboarding', JSON.stringify(cleanSetting('onboarding', { done: false }).value), now());
    // 누가 승인하는지: 공개 메일 도메인은 앱 관리자, 회사 관리자가 없는 회사의 신청자도 앱 관리자(승인하면 그 사람이 회사 관리자가 됨),
    // 회사 관리자가 있는 회사의 추가 가입은 그 회사에서 승인합니다.
    const org = orgOf(user);
    const orgAdmin = org ? q.orgRepresentative.get(org) : null;
    if (!active) {
      // 회사 관리자 후보는 대표가 없고 아직 아무도 들어오지 않은 회사의 신청자만입니다(대표를 회수한 회사의 새 신청은 앱 관리자가 그냥 승인).
      q.setApproval.run(!org || !orgAdmin ? 'app' : 'org', org && !orgAdmin && !q.orgHasMembers.get(org) ? 1 : 0, user.id);
      user = q.userById.get(user.id);
    }
    // 가입한 사람은 전체 공간에 들어갑니다(회사 전용 계정은 빼요). 회사 가입자는 회사 기본 워크스페이스에도 자동으로 들어가요. 다른 팀 공간은 공간 관리자가 넣어 줍니다.
    // 기본 공간·회사 기본 워크스페이스 열쇠는 가입을 승인한 앱이 함께 주거나, 가입 증명을 확인한 기존 구성원의 앱이 전달합니다.
    // 가입 증명은 회사 전용 계정에도 남겨요(회사 기본 워크스페이스 열쇠와, 나중에 전체 워크스페이스에 다시 열 때 씀).
    const defaultSpaceId = q.defaultSpace.get().id;
    if (!user.org_only) q.addSpaceMember.run(defaultSpaceId, user.id, 0, now());
    spaceIdCache.clear(user.org_only ? [] : [defaultSpaceId]); // 쓰기 바로 뒤에 지워요(아래에서 예외가 나도 캐시가 낡지 않게). recordSignup 은 캐시를 읽지 않아 결과가 같아요.
    recordSignup(defaultSpaceId, user);
    if (org) joinOrgHome(user);
    // 관리자에게: 승인이 필요하면 승인 대기를, 아니면 누가 가입했는지를 알립니다. 회사 관리자가 승인할 신청이면 그 회사 관리자에게도 알립니다.
    // 회사 관리자가 승인할 신청은 앱 관리자에게 승인 대기로 알리지 않습니다(회사 관리자에게만).
    // 회사가 바로 가입을 허용해 들어온 사람은 그 회사 관리자들에게만 알립니다(회사 일이라 앱 관리자에게는 알리지 않음).
    if (orgAuto) for (const a of q.orgAdmins.all(org)) notifyUser(a.id, 'joined', { name: realName(user) });
    else if (!first && (active || user.approval_by !== 'org')) for (const admin of db.prepare("SELECT id FROM users WHERE is_admin = 1 AND status = 'active'").all()) notifyUser(admin.id, active ? 'joined' : 'pending', { name: realName(user) });
    if (user.approval_by === 'org') notifyOrgPending(org, realName(user));
    if (!first && active) audit(user, orgAuto ? 'signup.org_auto' : publicAuto ? 'signup.public_auto' : 'signup.auto', { detail: user.email, org });
    return { user: selfUser(user) };
  }

  // 임시 비밀번호가 아직 쓸 수 있는지와, 화면에 보여 줄 재설정 정보(누가·언제·언제까지)
  function resetInfo(user) {
    const at = user.reset_at || null, by = user.reset_by ? q.userById.get(user.reset_by) : null;
    const expiresAt = at ? new Date(new Date(at).getTime() + RESET_HOURS * 3600e3).toISOString() : null;
    return { resetBy: by ? nameAt(relatedTo(user)(by), by.id, by.name) : '', resetAt: at, expiresAt, expired: !expiresAt || expiresAt < now() };
  }

  function login(b, ip = '') {
    refuseOldBody(b, 'password');
    clientOf(b); // 기기 종류가 틀린 요청은 로그인 시도로 세지 않고 돌려보냅니다.
    const email = clean(b.email, 120).toLowerCase();
    hit(`login:${ip}`, LIM.loginsPerMinutePerIp, 'errors.too_fast_4');
    requireNotLocked(email, ip, 'errors.locked_2');
    // 확인보다 먼저 한 번으로 세어 둡니다. 맞으면 아래에서 지웁니다.
    q.addFailure.run(email, ip, now());
    const user = q.userByEmail.get(email);
    // 옛 서비스 봇 계정 줄은 로그인할 수 없어요(글쓴이 표시로만 남음).
    if (!verifyLogin(user, b.loginKey) || pendingAccountDeletions.has(user.id) || user.bot_room) throw new HttpError(401, 'bad_login', 'errors.bad_login');
    passwordOk(email, ip);
    if (user.status === 'pending') throw new HttpError(403, 'pending', 'errors.pending');
    if (user.status !== 'active') throw new HttpError(403, 'disabled', 'errors.disabled');
    // 관리자가 재설정한 임시 비밀번호로는 들어올 수 없고, 새 비밀번호를 정해야 합니다.
    if (user.must_change) {
      const info = resetInfo(user);
      if (info.expired) throw new HttpError(403, 'reset_expired', 'errors.reset_expired', undefined, { resetHours: RESET_HOURS });
      throw new HttpError(403, 'must_change', 'errors.must_change', { resetBy: info.resetBy, resetAt: info.resetAt, expiresAt: info.expiresAt });
    }
    return loginResult(newSession(user.id, clientOf(b)), user);
  }

  // 임시 비밀번호(의 로그인용 값)를 확인하고 새 비밀번호를 정합니다(로그인 전이라 메일과 임시 비밀번호로 본인을 확인).
  // 예전 비밀번호로 잠근 개인 열쇠는 풀 수 없으므로, 앱이 새 열쇠 쌍(대화용·서명용)을 만들어 함께 올립니다. 예전 공개 열쇠로 잠가 둔
  // 공간·방 열쇠와 예전 열쇠로 잠근 "열쇠 기억"은 더 풀 수 없어 지웁니다. 공간·방 열쇠는 그 뒤 열쇠 요청으로 다시 받아요.
  // 임시 비밀번호는 관리자도 알아서 이것만으로는 들어올 수 없어요: 이메일로 받은 인증번호(code)가 꼭 맞아야 하고, 맞으면 이메일 재설정과 똑같이 전에 있던 채널이 다시 열려요.
  function finishReset(b, ip = '', locale = 'ko') {
    refuseOldBody(b, 'tempPassword', 'newPassword');
    clientOf(b); // 기기 종류가 틀렸으면 비밀번호를 바꾸기 전에 돌려보냅니다.
    const email = clean(b.email, 120).toLowerCase();
    hit(`login:${ip}`, LIM.loginsPerMinutePerIp, 'errors.too_fast_3');
    requireNotLocked(email, ip, 'errors.locked_3');
    q.addFailure.run(email, ip, now()); // 로그인과 같이 먼저 세고, 다 끝나면 지웁니다.
    const user = q.userByEmail.get(email);
    if (!verifyLogin(user, b.tempLoginKey) || pendingAccountDeletions.has(user.id)) throw new HttpError(401, 'bad_login', 'errors.bad_login_2');
    if (user.status === 'pending') throw new HttpError(403, 'pending', 'errors.pending');
    if (user.status !== 'active') throw new HttpError(403, 'disabled', 'errors.disabled');
    if (!user.must_change) throw new HttpError(400, 'no_reset', 'errors.no_reset');
    if (resetInfo(user).expired) throw new HttpError(403, 'reset_expired', 'errors.reset_expired', undefined, { resetHours: RESET_HOURS });
    const next = loginValues(b);
    const pair = keyPairValues(b);
    const proof = verifyReplacementProof(user, pair, b.replacementProof);
    // 임시 비밀번호를 그대로 다시 올린 경우(앱도 먼저 확인합니다. 소금값이 같을 때만 여기서 걸립니다).
    if (next.hash === user.login_hash) throw new HttpError(400, 'same_password', 'errors.same_password');
    passwordOk(email, ip); // 임시 비밀번호가 맞았으니 로그인 실패로 세지 않아요. 번호가 없거나 틀린 것은 따로 세요(번호마다 틀릴 수 있는 횟수가 있음).
    // 번호를 보낼 줄 모르는 옛 앱: 무엇을 하면 되는지 알려 줘요(임시 비밀번호가 맞은 뒤라 계정이 있는지는 드러나지 않음).
    if (b.code === undefined || b.code === null || b.code === '') throw new HttpError(400, 'reset_code_required', accountRecoveryEnabled ? 'errors.reset_code_required' : 'errors.reset_code_required_2', { by: canMail ? 'mail' : 'operator' });
    const { limited, valid } = passwordRecovery.check(email, ip, availableRecovery(user), b.code);
    if (limited) throw new HttpError(429, 'recovery_limited', 'errors.recovery_limited_2');
    if (!valid) throw new HttpError(400, 'bad_recovery_code', 'errors.bad_recovery_code');
    if (!resetSinceReject(user)) requireNotRejected(user);
    const token = resetAccountKeys(user, next, pair, clientOf(b), { proof });
    passwordRecovery.consume(email);
    mailOwner(user, 'resetDone', locale);
    if (!orgOf(user)) usersChanged(); // 앱 관리자의 목록에서 "비밀번호 재설정 중"을 거둬요(회사 사람의 것은 앱 관리자에게 보이지 않아 알리지 않음, managedUser)
    const fresh = q.userById.get(user.id);
    return loginResult(token, fresh);
  }

  // 이메일 인증번호가 맞은 뒤에만 불러요.
  function resetAccountKeys(user, next, pair, client, { recovery = false, proof = null, carry = null } = {}) {
    return tx(() => {
      const carried = carry?.(); // 옮길 줄을 예전 것과 견줘 정해요(어긋나면 여기서 던져 모두 되돌림). 쓰는 일은 아래에서 예전 줄을 지운 뒤에 해요.
      if (user.sign_public_key !== pair.signPublicKey) {
        q.savePreviousAuthorLookup.run(user.id, authorDeletionLookup(deletionServerId, user.id, user.sign_public_key));
      }
      q.setLogin.run(next.hash, next.salt, next.n, user.id);
      q.setKeyPair.run(pair.publicKey, pair.encPrivateKey, pair.signPublicKey, pair.encSignKey, user.id);
      // key_previous: 증거로 바꾼 때만 바로 앞 열쇠 묶음을 남겨요(다른 사람의 앱이 기억한 지문과 견줘 증거를 확인. 증거 없이 바꾸면 비움).
      // keys_seq: 열쇠가 바뀐 순번(서버 전체에서 하나씩 늘어남). 다른 사람의 앱이 바뀐 사람만 받을 때(/api/keys/people?since) 이 사람이 들어가요.
      db.prepare('UPDATE users SET key_replacement_proof = ?, key_previous = ?, keys_seq = (SELECT MAX(keys_seq) FROM users) + 1 WHERE id = ?')
        .run(proof ? JSON.stringify(proof) : null, proof ? JSON.stringify({ publicKey: user.public_key, signPublicKey: user.sign_public_key }) : null, user.id);
      q.setMustChange.run(0, user.id);
      db.prepare('UPDATE users SET recovery_rejected_at = NULL, recovery_rejects = 0 WHERE id = ?').run(user.id); // 거절은 예전 로그인의 것이라 새 로그인에서는 처음부터
      keyRestore.record(user, pair); // 전에 있던 곳을 적어 두므로 열쇠 줄을 지우기 전에
      q.dropUserSpaceKeys.run(user.id);
      q.dropUserRoomKeys.run(user.id);
      q.dropUserKeyRequests.run(user.id);
      q.dropTrust.run(user.id);
      q.dropKeyPins.run(user.id);
      carried?.();
      if (recovery) {
        db.prepare('UPDATE users SET reset_at = NULL, reset_by = NULL WHERE id = ?').run(user.id);
        q.revokeSignupDefaultGrant.run(now(), user.id);
        rememberDevices(sessionKeysOf(user.id), 'password_recovered');
        q.deleteUserSessions.run(user.id);
        q.clearFailures.run(user.email);
        db.prepare('DELETE FROM known_logins WHERE email = ?').run(user.email);
        audit(null, 'user.recover_password', { target: user });
      }
      renewSignupGrant(user.id); // 위에서 keyRestore.record 가 이메일로 확인한 새 열쇠를 적은 뒤에
      // 키 교체와 새 내용의 암호화 번호 전환을 같은 트랜잭션으로 처리합니다.
      for (const s of q.mySpaces.all(user.id)) markSpaceStale(s.id);
      for (const { room_id } of q.memberRooms.all(user.id)) markRoomStale(room_id);
      return newSession(user.id, client);
    });
  }

  // A recovery proof is optional for legacy email/admin recovery. When present,
  // it must be signed by the account's still-current signing key and expire soon.
  // This is the server-side half of trusted-device replacement. Every reset also
  // needs an emailed code; keyRestore.js records that and other members' apps
  // reopen past channels from that mark (see KeyVault).
  function verifyReplacementProof(user, pair, proof) {
    if (proof === undefined) return;
    // 로그인한 채 인증번호까지 확인해 만든 자기 요청(self)은 본인인지 모르던 사람도 스스로 승인해요. 그것이 본인을 확인하는 길이에요.
    if (!passwordRecovery.openRequest(proof?.requestId, user)?.self) requireConfirmed(user);
    if (!proof || proof.userId !== user.id || proof.publicKey !== pair.publicKey ||
        proof.signPublicKey !== pair.signPublicKey || typeof proof.serverId !== 'string' ||
        proof.serverId !== deletionServerId || typeof proof.expiresAt !== 'string' ||
        (proof.requestId !== undefined && (typeof proof.requestId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof.requestId))) ||
        !SIGNATURE_RE.test(String(proof.signature || ''))) {
      throw new HttpError(400, 'bad_replacement_proof', 'errors.bad_replacement_proof_2');
    }
    const expires = Date.parse(proof.expiresAt);
    const nowMs = clock();
    if (!Number.isFinite(expires) || expires <= nowMs || expires > nowMs + 15 * 60e3 ||
        !signedBy(user.sign_public_key, replacementProofText({ serverId: proof.serverId, userId: user.id, publicKey: pair.publicKey, signPublicKey: pair.signPublicKey, expiresAt: proof.expiresAt, requestId: proof.requestId }), proof.signature)) {
      throw new HttpError(400, 'bad_replacement_proof', 'errors.bad_replacement_proof_2');
    }
    return { serverId: proof.serverId, userId: user.id, publicKey: pair.publicKey, signPublicKey: pair.signPublicKey,
      expiresAt: proof.expiresAt, signature: proof.signature, ...(proof.requestId ? { requestId: proof.requestId } : {}) };
  }

  function replacementOf(user) {
    if (!user?.key_replacement_proof) return {};
    try { return { replacementProof: JSON.parse(user.key_replacement_proof) }; } catch { return {}; }
  }

  // 본인인지 모르는 채 로그인해 있는 기기는(keyRestore.js) 새 기기를 승인하지도 거절하지도 못해요.
  function requireConfirmed(user) {
    if (keyRestore.unconfirmed(user)) throw new HttpError(403, 'identity_unconfirmed', 'errors.identity_unconfirmed');
    return user;
  }
  // 거절하거나 이미 한 승인을 거둬요. 화면에 보인 요청이 아니라 내 계정의 지금 번호를 막아요(passwordRecovery.js).
  // 잇달아 두 번까지예요: 첫 번째는 그냥, 두 번째는 지금 비밀번호가 있어야 하고, 각각 그때부터 하루 동안 막아요. 세 번째부터는 아무것도 바꾸지 않고,
  // 마지막으로 거절한 때부터 7일이 지나야 다시 처음부터 세요(처음 거절한 때부터 세면 7일의 끝과 다음 7일의 처음을 붙여 사흘 가까이 막을 수 있어요).
  // 앱 안에서 비밀번호를 바꿔도 이어서 세어, 비밀번호를 아는 사람이 되풀이해 막아도 주인은 늦어도 이틀 안에 들어와요.
  function rejectReplacement(req, body) {
    const user = requireConfirmed(auth(req)), stale = () => new HttpError(409, 'replacement_request_stale', 'errors.replacement_request_stale');
    if (!passwordRecovery.canReject(user)) throw stale(); // 막을 것이 없으면 비밀번호를 묻기 전에 이미 끝났다고 알려요
    const again = clock() - (Date.parse(user.recovery_rejected_at || '') || 0) < 7 * DAY_MS ? user.recovery_rejects : 0;
    if (again >= 2) throw new HttpError(403, 'reject_limit', 'errors.reject_limit');
    if (again) {
      if (body?.currentLoginKey === undefined) throw new HttpError(403, 'password_required', 'errors.reject_password_required');
      const ip = ipKey(req);
      requireNotLocked(user.email, ip, 'errors.locked_3');
      q.addFailure.run(user.email, ip, now());
      if (!verifyLogin(user, body.currentLoginKey)) throw new HttpError(400, 'bad_password', 'errors.bad_password');
      passwordOk(user.email, ip);
    }
    if (!passwordRecovery.rejectDeviceRequest(user)) throw stale();
    db.prepare('UPDATE users SET recovery_rejected_at = ?, recovery_rejects = ? WHERE id = ?').run(isoAt(clock()), again + 1, user.id);
    return { ok: true };
  }

  function issueReplacementProof(req, body) {
    const user = auth(req);
    const pair = { publicKey: String(body?.publicKey || ''), signPublicKey: String(body?.signPublicKey || '') };
    if (!PUBLIC_KEY_RE.test(pair.publicKey) || !PUBLIC_KEY_RE.test(pair.signPublicKey) ||
        !usablePublicKey(pair.publicKey) || !usableSignKey(pair.signPublicKey)) {
      throw new HttpError(400, 'bad_replacement_proof', 'errors.bad_replacement_proof');
    }
    const expiresAt = typeof body?.expiresAt === 'string' ? body.expiresAt : '';
    const signature = typeof body?.signature === 'string' ? body.signature : '';
    const proof = { serverId: deletionServerId, userId: user.id, publicKey: pair.publicKey, signPublicKey: pair.signPublicKey, expiresAt, signature, ...(body?.requestId !== undefined ? { requestId: body.requestId } : {}) };
    const verified = verifyReplacementProof(user, pair, proof);
    if (body?.requestId !== undefined && !passwordRecovery.approveDeviceRequest(body.requestId, user, verified)) {
      throw new HttpError(409, 'replacement_request_stale', 'errors.replacement_request_stale');
    }
    return { proof };
  }

  function finishPasswordRecovery(body, ip, locale = 'ko') {
    const email = recoveryEmail(body);
    refuseOldBody(body, 'password', 'currentPassword', 'newPassword', 'tempPassword');
    const client = clientOf(body);
    const user = availableRecovery(q.userByEmail.get(email));
    const { limited, valid } = passwordRecovery.check(email, ip, user, body.code, body.replacementProof?.requestId);
    if (limited) throw new HttpError(429, 'recovery_limited', 'errors.recovery_limited_2');
    if (!valid) throw new HttpError(400, 'bad_recovery_code', 'errors.bad_recovery_code');
    const next = loginValues(body);
    const pair = keyPairValues(body);
    const proof = verifyReplacementProof(user, pair, body.replacementProof);
    if (proof?.requestId && !passwordRecovery.approvedDeviceRequest(proof.requestId, user, proof)) {
      throw new HttpError(409, 'replacement_request_stale', 'errors.replacement_request_stale');
    }
    if (!proof) requireNotRejected(user);
    if (next.hash === user.login_hash) throw new HttpError(400, 'same_password', 'errors.same_password_2');
    if (pair.publicKey === user.public_key || pair.signPublicKey === user.sign_public_key) {
      throw new HttpError(400, 'bad_account_keys', 'errors.bad_account_keys_2');
    }
    const request = proof?.requestId ? passwordRecovery.approvedRequest(proof.requestId, recoveryUser) : null;
    const tellPhones = signedOutPush(user.id, 'signed_out', client.install);
    let token;
    try {
      token = resetAccountKeys(user, next, pair, client, { recovery: true, proof, carry: () => keyCarry.plan(request, user, pair, body.carry) });
    } catch (error) {
      // 그사이 바뀐 것이 있어요. 아무것도 바꾸지 않았고, 승인한 기기가 켜져 있으면 다시 만들어 맡겨요.
      if (error?.code === 'recovery_carry_stale') sendTo(user.id, { type: 'key.replacement', state: 'carry_stale', requestId: proof.requestId });
      throw error;
    }
    passwordRecovery.consume(email);
    disconnectAccount(user.id, 'password_recovered'); // 관리자의 재설정(password_reset)과 나눠요. 이 값을 모르는 옛 앱은 "로그인이 끝났어요"로 보여요.
    tellPhones();
    passwordOk(email, ip);
    if (user.must_change && !orgOf(user)) usersChanged();
    mailOwner(user, 'resetDone', locale);
    const fresh = q.userById.get(user.id);
    return loginResult(token, fresh);
  }

  function requestedSession(req) {
    const h = req.headers.authorization || '';
    return h.startsWith('Bearer ') && h.length > 7 ? sessionKey(h.slice(7)) : '';
  }
  function usableSession(user) {
    // 옛 서비스 봇 계정 줄(users.bot_room)은 글쓴이 표시로만 남아 로그인 세션을 쓰지 않아요(관리자가 비밀번호를 재설정해도 들어올 수 없게).
    return user?.status === 'active' && user.expires_at >= now() && !pendingAccountDeletions.has(user.id) && !user.bot_room;
  }
  function requireSession(key) {
    const user = key && q.session.get(key);
    if (!usableSession(user)) {
      const reason = key && endReason(key);
      throw new HttpError(401, 'unauthorized', 'errors.unauthorized', reason ? { reason } : undefined);
    }
    return user;
  }
  function auth(req) {
    const user = requireSession(requestedSession(req));
    req.userId = user.id; // 요청 로그에 남길 사용자 번호(이름·메일은 남기지 않음)
    user.expires_at = touchSession(user, user.id);
    // 한 사람이 보내는 요청 수를 한 곳에서 셉니다(찾기·방 목록처럼 따로 제한이 없던 요청까지).
    hit(`req:${user.id}`, LIM.requestsPerMinute, 'errors.too_fast_5');
    return user;
  }
  function accountDeletionHandoffs(user) {
    const handoffs = [];
    // 마지막 운영 관리자 없이 기존 서버를 그대로 두면 가입 승인과 운영 복구를 할 수 없습니다.
    if (user.is_admin && q.adminCount.get().n === 1) handoffs.push({ kind: 'server' });
    const domain = orgOf(user);
    if (user.org_admin === 1 && domain && (q.orgActiveIds.all(domain).some(({ id }) => id !== user.id) || q.orgPending.all(domain).length)) {
      handoffs.push({ kind: 'organization', domain });
    }
    for (const space of q.spacesNeedingAdminHandoff.all(user.id)) {
      handoffs.push({ kind: 'workspace', spaceId: space.id, name: space.name });
    }
    return handoffs;
  }
  function eraseAccount(userId, at = now()) {
    // 지우는 동안 끊기는 소켓도, 그때 꺼져 있던 기기도 만료가 아니라 삭제로 알게 먼저 적어요(그래야 폰이 보내지 않은 글까지 지움)
    rememberAllEnds(userId, 'account_deleted');
    ended.forget.run(userId); // 더 올려 쓸 까닭이 없으니 누구의 것인지는 남기지 않아요
    const email = q.userById.get(userId)?.email;
    const joined = q.memberRooms.all(userId);
    const assigned = q.assignmentRooms.all(userId);
    const associated = new Set(joined.map(({ room_id }) => room_id));
    for (const { room_id } of db.prepare('SELECT DISTINCT room_id FROM messages WHERE author_id = ?').iterate(userId)) associated.add(room_id);
    for (const { room_id } of db.prepare('SELECT room_id FROM message_people WHERE user_id = ?').iterate(userId)) associated.add(room_id);
    const spaces = q.mySpaces.all(userId);
    // 대화방 게임: 지우기 전에 그 사람이 속한 방마다 채널에서 빠진 것과 같이 정리해요(removeMember 와 같은 길, games.onMemberRemoved).
    // 진행·멈춤 판에서는 나감(규칙 모듈 onLeave), 모집 판에서는 빠지고 남은 첫 참가자가 맡고, 심판이면 기다리던 일을 멈춰요('gone').
    // 이미 지운 계정이면(아래 eraseAccountData 가 false) 할 일이 없어요.
    if (q.userById.get(userId)?.status !== 'deleted') for (const { room_id: roomId } of joined) tx(() => games.onMemberRemoved(roomId, userId));
    // 서비스 봇: 지운 사람의 봇이 놓여 있던 방(봇·배치 줄은 eraseAccountData 가 지우고, 지운 뒤 그 방들에 알림)
    const svcRooms = svc.roomsOfOwner(userId);
    // 받은 상담 요청(아직 고르지 않은 것)은 방을 나갈 때와 같이 닫아, 묻는 사람이 다른 사람에게 다시 물을 수 있게 합니다.
    const gone = q.userById.get(userId);
    if (gone && gone.status !== 'deleted') {
      for (const { room_id: roomId } of joined) {
        for (const c of q.openConsultsOf.all(roomId, userId)) tx(() => closeConsult(roomId, c, JSON.parse(c.meta || '{}'), { actor: gone, role: q.member.get(roomId, userId)?.role || '', requestBody: '', keyVersion: 0 }));
      }
    }
    // 남의 서비스 봇에 시켜 둔 일은 멈춘 것으로 끝나요(지운 뒤 그 봇 주인과 방에 알림). 내 연결로 바깥 서비스에 만든 웹훅·앱은 지운 뒤에 거둬요
    const asked = svc.askedOf(userId);
    const leaveServices = svcConnect.leaveOwner(userId);
    if (!eraseAccountData(db, userId, at, proofKey)) return false;
    leaveServices();
    // 캐시는 예전처럼 아래 두 줄 뒤에 지워요(svc.placedChanged 가 지우기 전 캐시로 보내는 순서 그대로). 그 사이에 예외가 나도 지우게 finally 로 감쌌어요.
    try {
      for (const roomId of svcRooms) if (q.room.get(roomId)) svc.placedChanged(roomId);
      for (const run of asked) svc.runEnded(run);
      if (email) passwordRecovery.consume(email);
    } finally {
      memberIdCache.clear();
      memberFloorCache.clear();
      spaceIdCache.clear(spaces.map((s) => s.id)); // space.members 는 그 사람이 있던 공간만 견줘요
    }
    disconnectAccount(userId, 'account_deleted');
    for (const { room_id } of assigned) assignmentChanged(room_id);
    for (const { room_id: roomId } of joined) {
      broadcastRoom(roomId, 'member.changed', { left: userId, memberCount: q.memberCount.get(roomId).n });
      dmChanged(q.room.get(roomId), memberIds(roomId)); // 열어 둔 1:1 대화의 머리줄(이름·접속 표시)과 입력칸
      keysChanged(audience(roomId), 'room', roomId);
      if (q.room.get(roomId)?.direction_rev) directionChanged(roomId); // 지운 사람의 답과 올린 방향이 사라졌을 수 있어 알립니다.
    }
    for (const space of spaces) {
      keysChanged(spaceIds(space.id), 'space', space.id);
      spaceChanged(space.id);
    }
    const peers = new Set([...associated].flatMap((roomId) => [...audience(roomId)]));
    for (const uid of peers) sendTo(uid, { type: 'account.deletion.changed' });
    // 남의 글에 나오는 이름도 열린 화면에서 바로
    for (const roomId of associated) broadcastRoom(roomId, 'member.changed', { renamed: { userId, name: DELETED_ACCOUNT_NAME } });
    return true;
  }
  function disconnectAccount(userId, reason) {
    for (const ws of sockets.get(userId) || []) shut(ws, 4401, reason);
  }
  function applyDeletionRequest(record) {
    const user = q.userById.get(record.user_id);
    if (!user || user.status === 'deleted' || !matchesSignupProof(record.account, deletionIdentity(proofKey, deletionServerId, user))) {
      pendingAccountDeletions.delete(record.user_id);
      return 'server_removed';
    }
    pendingAccountDeletions.set(user.id, record);
    try {
      eraseAccount(user.id, record.requested_at);
      pendingAccountDeletions.delete(user.id);
      return 'server_removed';
    } catch (error) {
      disconnectAccount(user.id, 'account_deleted');
      logLine('error', 'account_deletion_apply_failed', { userId: user.id, err: errInfo(error) });
      return 'processing';
    }
  }
  function confirmAccountDeletion(req, body) {
    if (!accountDeletionEnabled) throw new HttpError(404, 'not_found', 'errors.not_found');
    refuseOldBody(body, 'password', 'currentPassword');
    const { requestId } = body;
    if (typeof requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId)) {
      throw new HttpError(400, 'bad_request_id', 'errors.bad_request_id');
    }
    const key = requestedSession(req);
    const prior = deletionJournal.get(requestId);
    const receipt = key && deletionReceipt(proofKey, requestId, key);
    // 이미 받은 요청은 보내던 세션에서만 다시 조회합니다. 이 세션으로 다른 API를 열 수는 없습니다.
    if (prior && receipt && matchesSignupProof(prior.receipt, receipt) && clock() - Date.parse(prior.requested_at) < 7 * DAY_MS) {
      return { requestId, state: applyDeletionRequest(prior) };
    }
    const user = auth(req);
    if (prior) throw new HttpError(409, 'request_id_used', 'errors.request_id_used');
    // 응답을 받지 못한 앱은 비밀번호를 다시 보내기 전에 접수 여부만 확인합니다.
    if (body.currentLoginKey === undefined) return { requestId, state: 'not_received' };
    const ip = ipKey(req);
    requireNotLocked(user.email, ip, 'errors.locked_3');
    q.addFailure.run(user.email, ip, now());
    if (!verifyLogin(user, body.currentLoginKey)) throw new HttpError(400, 'bad_password', 'errors.bad_password');
    passwordOk(user.email, ip);
    const handoffs = accountDeletionHandoffs(user);
    if (handoffs.length) throw new HttpError(409, 'account_deletion_handoff', 'errors.account_deletion_handoff', { handoffs });
    const signature = body.deletionSig;
    if (typeof signature !== 'string' || !SIGNATURE_RE.test(signature) ||
        !signedBy(user.sign_public_key, authorDeletionText(deletionServerId, user.id, requestId), signature)) {
      throw new HttpError(400, 'bad_deletion_signature', 'errors.bad_deletion_signature');
    }
    if ([...issueBusy].some((id) => q.feedback.get(id)?.user_id === user.id)) {
      throw new HttpError(409, 'account_deletion_feedback_busy', 'errors.account_deletion_feedback_busy');
    }
    const lookup = authorDeletionLookup(deletionServerId, user.id, user.sign_public_key);
    const exports = q.feedbackExportsOf.all(user.id).map((entry) => {
      const originProof = entry.issue_url && feedbackExportProof(proofKey, entry.id, entry.issue_url,
        legacyIssueOrigin(entry.body, q.feedbackFiles.all(entry.id)));
      return { id: entry.id, issue_url: entry.issue_url, issue_tries: entry.issue_tries, originProof };
    });
    deletionJournal.add(requestId, user.id, deletionIdentity(proofKey, deletionServerId, user), receipt, isoAt(clock()), lookup, signature, exports,
      q.previousAuthorLookups.all(user.id).map((row) => row.lookup));
    return { requestId, state: applyDeletionRequest(deletionJournal.get(requestId)) };
  }
  function deletedAuthorProofs(req, body) {
    auth(req);
    const { lookups } = body;
    if (!Array.isArray(lookups) || lookups.length > 100 ||
        lookups.some((value) => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))) {
      throw new HttpError(400, 'bad_deletion_lookups', 'errors.bad_deletion_lookups');
    }
    const proofs = [];
    const unverified = [];
    for (const lookup of new Set(lookups)) {
      const proof = deletionJournal?.authorProof(lookup);
      if (proof) proofs.push(proof);
      else if (deletionJournal?.hasUnverifiedLookup(lookup)) unverified.push(lookup);
    }
    return { proofs, ...(unverified.length ? { unverified } : {}) };
  }
  const adminOnly = (req) => {
    const u = auth(req);
    if (!u.is_admin) throw new HttpError(403, 'not_admin', 'errors.not_admin');
    return u;
  };

  // ---------- 회사(메일 도메인) ----------
  // 회사 관리자(1)·서브 관리자(2): 자기 회사의 가입 승인과 회사 워크스페이스를 다룹니다. 앱 관리자(서버 관리자) 권한은 아닙니다.
  // 서브 관리자를 정하고 해제하는 일은 그 회사의 대표 관리자만 합니다.
  const orgAdminOnly = (req) => {
    const u = auth(req);
    if (!u.org_admin || !orgOf(u)) throw new HttpError(403, 'not_org_admin', 'errors.not_org_admin');
    return u;
  };
  // 회사가 '승인 없이 바로 가입'을 골랐는지. 가입 때 메일 인증번호를 받는 서버(signupCode)에서만 켜진 것으로 봅니다.
  const orgAutoApprove = (org) => !!signupCode && !!org && !!q.orgSettings.get(org)?.auto_approve;
  // GET /api/org 의 settings. autoApproveAvailable: 이 서버에서 '승인 없이 바로 가입'을 고를 수 있는지(메일 인증번호를 받는 서버만).
  // companyOnly: 회사 전용 가입(새 가입자와 관리자가 아닌 기존 계정을 회사 워크스페이스 트리 안으로 제한). homeSpaceId: 회사 기본 워크스페이스.
  const orgSettingsOut = (org) => ({ autoApprove: orgAutoApprove(org), autoApproveAvailable: !!signupCode, companyOnly: orgCompanyOnly(org), homeSpaceId: orgHomeId(org), toolMarket: orgToolMarket(org) });
  // 회사 기본 워크스페이스: 회사 대표가 처음 들어올 때 이름을 넣어 만들거나 고른 회사 워크스페이스예요. 그 회사 계정은 모두 자동으로 들어가요.
  // 지웠거나 다른 회사 것이 된 공간은 없는 것으로 봐요(그러면 회사 대표가 다시 정해요).
  const orgHomeId = (org) => {
    const id = org ? q.orgSettings.get(org)?.home_space : null;
    const s = id ? q.space.get(id) : null;
    return s && !s.deleted_at && !s.is_default && s.org === org ? s.id : null;
  };
  const isOrgHome = (s) => !!s?.org && orgHomeId(s.org) === s.id;
  const orgCompanyOnly = (org) => !!org && !!q.orgSettings.get(org)?.company_only;
  const orgToolMarket = (org) => (org && q.orgSettings.get(org)?.tool_market) || '';
  // 그 회사의 워크스페이스 트리 안인지: 이 공간이나 그 위 공간 가운데 하나가 그 회사 공간이면 안이에요(회사 공간 아래의 여러 회사 프로젝트 포함).
  // 전체 워크스페이스는 늘 밖이에요.
  function inOrgTree(space, org) {
    const seen = new Set();
    for (let s = space; s && !seen.has(s.id); s = s.parent_id ? q.space.get(s.parent_id) : null) {
      if (s.is_default) return false;
      if (org && s.org === org) return true;
      seen.add(s.id);
    }
    return false;
  }
  // 이 사람을 이 공간에 넣을 수 있는지: 회사 전용 계정은 자기 회사 워크스페이스 트리 안에만 들어가요.
  const spaceOpenTo = (space, u) => !u?.org_only || inOrgTree(space, orgOf(u));
  // 회사 기본 워크스페이스에 넣기(이미 구성원이면 그대로). 쓸 수 있는 계정이면 앱이 열쇠를 받게 알려요.
  function joinOrgHome(user) {
    const home = orgHomeId(orgOf(user));
    if (!home || q.spaceMemberRow.get(home, user.id)) return false;
    q.addSpaceMember.run(home, user.id, 0, now());
    spaceIdCache.delete(home);
    if (user.status === 'active') {
      keysChanged([user.id], 'space', home);
      sendTo(user.id, { type: 'rooms.changed' });
    }
    spaceChanged(home);
    return true;
  }
  // 요청한 사람이 기본으로 쓰는 공간: 전체 워크스페이스, 회사 전용 계정은 회사 기본 워크스페이스(없으면 첫 공간). 예전 앱이 공간을 주지 않을 때 씁니다.
  function startSpaceOf(user) {
    const def = q.defaultSpace.get().id;
    if (inSpace(def, user.id)) return def;
    const home = orgHomeId(orgOf(user));
    if (home && inSpace(home, user.id)) return home;
    return q.mySpaces.all(user.id)[0]?.id ?? def;
  }
  // 두 사람의 1:1 대화를 둘 공간: 둘 다 전체 워크스페이스에 있으면 그곳, 아니면 함께 쓰는 워크스페이스(회사 기본 워크스페이스 먼저). 없으면 null.
  function dmSpaceFor(aId, bId) {
    const def = q.defaultSpace.get().id;
    if (q.spaceMemberRow.get(def, aId) && q.spaceMemberRow.get(def, bId)) return def;
    const shared = q.sharedTeamSpaceIds.all(aId, bId).map((r) => r.id);
    const home = orgHomeId(orgOf(q.userById.get(aId)));
    return shared.includes(home) ? home : shared[0] ?? null;
  }
  // 회사 전용으로 바꾸며 전체 워크스페이스(와 회사 트리 밖 공간)에서 빼기. 1:1 대화는 나가지 않아요: 두 사람이 함께 쓰는 다른 워크스페이스가 있으면
  // 그리로 옮기고, 없으면(회사 밖 사람) 제한된 동안 보이지 않다가 다시 열면 돌아와요.
  function leaveOutsideSpaces(target) {
    const def = q.defaultSpace.get(), was = q.mySpaces.all(target.id).map((s) => s.id);
    for (const room of q.spaceRoomsOfUser.all(target.id, def.id)) {
      if (!isDm(room)) continue;
      const peer = [...memberIds(room.id)].find((id) => id !== target.id);
      // 옮길 곳은 회사 트리 안의 함께 쓰는 워크스페이스만(트리 밖 공간은 바로 아래에서 빠지므로 그리로 옮기면 다시 열어도 못 봐요)
      const to = peer ? q.sharedTeamSpaceIds.all(target.id, peer).map((r) => r.id).filter((id) => inOrgTree(q.space.get(id), orgOf(target))) : [];
      const home = orgHomeId(orgOf(target));
      const dest = to.includes(home) ? home : to[0];
      if (dest) {
        q.moveRoomSpace.run(dest, room.id);
        for (const id of [target.id, peer]) sendTo(id, { type: 'rooms.changed' });
      }
    }
    if (q.spaceMemberRow.get(def.id, target.id)) dropFromSpace(def, target, { keepDms: true });
    for (const s of q.mySpaces.all(target.id)) {
      if (s.is_default || inOrgTree(s, orgOf(target))) continue;
      // 그 공간의 마지막 관리자였으면 가장 먼저 들어온 다른 구성원에게 관리자를 넘겨요(관리자 없는 공간이 남지 않게).
      // 넘겨받을 사람이 없으면 빼지 않고 닫아 둬요: 아무도 볼 수 없고, 전체 워크스페이스를 다시 열어 주면 그대로 돌아와요(setCompanyOnlyNow).
      const row = q.spaceMemberRow.get(s.id, target.id);
      if (row?.is_admin && q.spaceAdminCount.get(s.id).n <= (target.status === 'active' ? 1 : 0)) { // 쓸 수 있는 관리자만 세요
        const heir = q.spaceHeir.get(s.id, target.id);
        if (!heir) { closeSpace(s, null); continue; }
        q.setSpaceAdmin.run(1, s.id, heir.user_id);
      }
      dropFromSpace(s, target, { keepDms: true });
    }
    for (const id of was) if (!q.spaceMemberRow.get(id, target.id)) settleDms(target, id, false); // 다 빠진 뒤라 남은 곳은 회사 트리 안뿐이에요
  }
  // 방을 더 볼 수 없게 된 사람의 앱이 그 방에 알려 둔 것(봇 준비 상태·작업 흐름·진행 중 표시·보고 있는 화면)을 지워요. 구성원 줄이 남는 1:1 대화면 꺼짐을 남은 사람에게도 알려요
  function quietBot(user, roomId) {
    const open = sockets.get(user.id);
    if (!open?.size) return; // 켜 둔 앱이 없으면 알려 둔 것도 없어요
    for (const ws of open) {
      for (const m of [ws.ai, ws.aiMention, ws.aiWhy, ws.flow]) m.delete(roomId);
      if (ws.progress.delete(roomId)) broadcastViewers(roomId, 'ai.progress', { userId: user.id, name: shownNameOf(user.id, roomId), label: '', active: false });
      if (ws.botWeb.delete(roomId)) tellBotWeb(user.id, roomId);
      if (ws.viewing === roomId) ws.viewing = null;
      ws.views?.delete(roomId);
    }
    if (q.member.get(roomId, user.id)) publishAiStatus(user.id, roomId);
  }
  // 1:1 대화가 놓인 워크스페이스를 지울 때: 두 사람이 함께 쓰는 다른 워크스페이스가 있으면 그리로 옮겨 이어 가요.
  // 없으면 그대로 둬요: 워크스페이스를 되살리거나(그 자리에) 다른 곳에서 만나면(settleDms) 다시 보여요. 되살려도 옮긴 대화는 옮긴 곳에 그대로 있어요(두 사람 다 거기서 이어 쓰고 있으므로).
  function rescueDms(spaceId) {
    for (const room of q.spaceDms.all(spaceId)) {
      const pair = room.dm_key.split(':').map(Number), dest = dmSpaceFor(...pair);
      if (!dest) continue;
      q.moveRoomSpace.run(dest, room.id);
      for (const id of pair) sendTo(id, { type: 'rooms.changed' });
      dmChanged(q.room.get(room.id), pair);
    }
  }
  // 이 사람이 워크스페이스에 들어오거나 빠진 뒤 1:1 대화를 맞춰요. 두 사람이 함께 볼 수 없게 됐는데 함께 쓰는 다른 워크스페이스가 있으면 그리로 옮겨 이어 가고,
  // 없으면 그대로 둬요: 남은 사람에게는 지난 글이 보이되 보낼 수 없고(dmContactBlocked), 다시 함께하면 저절로 이어져요. back: 들어왔는지
  function settleDms(target, spaceId, back) {
    for (const room of q.dmsOf.all(target.id)) {
      const peer = dmPeerId(room, target.id), here = room.space_id === spaceId;
      // 지운 워크스페이스에는 구성원 줄이 남아 있어도 함께 볼 수 없어요
      const both = !q.space.get(room.space_id)?.deleted_at && [target.id, peer].every((id) => q.spaceMemberRow.get(room.space_id, id)), dest = both ? null : dmSpaceFor(target.id, peer);
      if (!here && !dest) continue; // 이 워크스페이스와 상관없는 대화
      if (dest) {
        q.moveRoomSpace.run(dest, room.id);
        for (const id of [target.id, peer]) sendTo(id, { type: 'rooms.changed' });
      }
      if (back) memberChanged(room.id, target.id); // 빠질 때 닫은 앱이 다시 열게
      else if (!dest) {
        sendTo(target.id, { type: 'event', roomId: room.id, event: 'member.changed', data: { left: target.id, memberCount: q.memberCount.get(room.id).n, space: true } });
        // 이어질 수 없는 것은 채널에서 빠질 때와 같게: 하던 게임에서는 나가고(남은 사람이 끝없이 기다리지 않게), 그 사람의 서비스 봇은 이 대화에서 빠지고
        // (정해 둔 시각의 일이 볼 수 없는 곳으로 가지 않게), 봇이 켜져 있다는 표시도 꺼요
        games.onMemberRemoved(room.id, target.id);
        svc.onMemberRemoved(room.id, target.id);
        quietBot(target, room.id);
      }
      dmChanged(q.room.get(room.id), [target.id, peer]);
    }
  }
  // 회사 전용으로 제한하거나(on) 전체 워크스페이스에 다시 열기(off). 바뀌었으면 true.
  function setCompanyOnly(actor, target, on) {
    if (!!target.org_only === on) return false;
    return batchSpaces(() => setCompanyOnlyNow(actor, target, on));
  }
  function setCompanyOnlyNow(actor, target, on) {
    q.setOrgOnly.run(on ? 1 : 0, target.id);
    const after = q.userById.get(target.id);
    if (on) {
      joinOrgHome(after);
      leaveOutsideSpaces(after);
    } else {
      const def = q.defaultSpace.get().id;
      if (!q.spaceMemberRow.get(def, after.id)) {
        q.addSpaceMember.run(def, after.id, 0, now());
        spaceIdCache.delete(def);
        settleDms(after, def, true);
        if (after.status === 'active') keysChanged([after.id], 'space', def);
        spaceChanged(def);
      }
      for (const s of q.closedSpacesOf.all(after.id)) reopenSpace(s);
    }
    audit(actor, on ? 'org.scope_close' : 'org.scope_open', { target: after, detail: orgOf(after) });
    sendTo(after.id, { type: 'spaces.changed' });
    sendTo(after.id, { type: 'rooms.changed' });
    sendTo(after.id, { type: 'org_changed' });
    return true;
  }
  /** 이 사람이 그 회사(org)의 관리자(회사 관리자·서브 관리자)인지 */
  const orgAdminOf = (u, org) => !!org && !!u?.org_admin && orgOf(u) === org;
  // 회사 관리자가 이 계정의 숨김을 바꿀 수 있는지: 대표(1)는 회사 안 누구든, 서브(2)는 대표와 앱 관리자 계정은 빼고.
  const orgCanHide = (actor, target) => actor.org_admin === 1 || (!target.is_admin && target.org_admin !== 1);
  // 회사 관리자가 이 계정을 회사 전용으로 바꾸거나 다시 열 수 있는지: 앱 관리자 계정은 아니고, 서브 관리자는 대표 계정을 바꾸지 못해요.
  // 회사 관리자(대표·서브)도 회사 전용으로 바꾸지 않아요(회사 전체 스위치와 같은 규칙. 관리자는 회사 밖 공간을 만들 수 있어 제한이 새요).
  const orgCanScope = (actor, target) => !target.is_admin && !target.org_admin;
  // 회사 관리자가 이 계정의 임시 비밀번호를 만들어 줄 수 있는지(소유자 결정 D-28): 대표는 회사 안 누구든(앱 관리자 계정은 대표도 앱 관리자일 때만), 서브는 일반 구성원만(대표·다른 서브·앱 관리자 계정은 빼고).
  // 앱 관리자 계정을 빼는 까닭: 회사 메일함까지 여는 대표가 앱 관리자 권한(다른 회사의 사용자·서버 설정)에 닿지 않게 해요.
  const orgCanReset = (actor, target) => (actor.org_admin === 1 ? !target.is_admin || !!actor.is_admin : !target.is_admin && !target.org_admin);
  // actor 가 target 의 임시 비밀번호를 만들 수 있는지. 회사 계정은 그 회사의 관리자만, 회사가 없는 계정은 앱 관리자만이에요.
  // 두 목록(/api/org members·/api/admin/users)의 canResetPassword 와 막힌 사람에게 알리는 orgCanReset 이 이것을 써요. 길(reset-password)은 까닭을 가려 알리려고 같은 조건을 차례로 봐요.
  const canResetPassword = (actor, target) => target.status === 'active' && !target.bot_room && target.id !== actor.id
    && (orgOf(target) ? orgAdminOf(actor, orgOf(target)) && orgCanReset(actor, target) : !!actor.is_admin);
  // 관리자에게 주는 다른 사람의 정보. mustChange(임시 비밀번호를 받아 아직 새로 정하지 않음)는 회사 계정이면 알리지 않아요. 회사 관리자의 목록에도 없어요(D-20).
  // 이름·직함·이메일은 본인이 적은 값이에요(가입 승인·사용 중지처럼 누구인지 알아야 하는 화면). 공개 여부와 임시 이름은 본인에게만 줘요.
  const managedUser = (u) => {
    const { realName: name, realTitle: title, alias: _alias, shows: _shows, open: _open, outName: _outName, ...out } = selfUser(u);
    return { ...out, name, title, mustChange: !!u.must_change && !orgOf(u) };
  };
  // 회사 관리자에게 주는 자기 회사 사람의 정보(managedUser 보다 적음)
  const orgPerson = (u) => ({ ...publicUser(unmasked(u), u.email), name: realName(u), title: realTitle(u) });
  // 관리자(앱 관리자·회사 관리자·서브 관리자)가 된 회사 전용 계정은 전체 워크스페이스에 다시 열어요.
  function liftCompanyOnly(actor, targetId) {
    const t = q.userById.get(targetId);
    if (t?.org_only) setCompanyOnly(actor, t, false);
  }
  // 회사 기본 워크스페이스로 고를 수 있는 그 회사의 맨 위 워크스페이스(위 공간이 없거나 전체 워크스페이스 바로 아래, 지우지 않은 것)
  const orgTopSpaces = (org) => q.allSpaces.all().filter((sp) => !sp.is_default && !sp.deleted_at && sp.org === org && (!sp.parent_id || !!q.space.get(sp.parent_id)?.is_default));
  // 숨긴 계정(directory_hidden): 사람 목록(사람 찾기·접속 중·워크스페이스 구성원·추가 후보)에서만 빠져요. 본인에게는 늘 보여요.
  // 숨김을 바꾸고 숨긴 계정을 표시와 함께 볼 수 있는 사람은 앱 관리자와 그 계정의 회사 관리자(대표·서브)예요.
  const listedFor = (viewer, u) => !u.directory_hidden || u.id === viewer.id;
  const canManageHidden = (viewer, target) => !!viewer?.is_admin || orgAdminOf(viewer, orgOf(target));
  // 숨김 표시는 그 계정을 관리하는 사람에게만 실어요(본인·다른 사람에게는 관리자가 숨겼는지 알리지 않음).
  // hidden: 관리자가 숨김(관리자가 켜고 끔) · selfHidden: 본인이 숨김(관리자는 바꾸지 못함). 둘 중 하나라도 있으면 사람 목록에서 빠져요.
  const hiddenFlags = (u) => ({ ...(u.directory_hidden & HIDDEN_ADMIN ? { hidden: true } : {}), ...(u.directory_hidden & HIDDEN_SELF ? { selfHidden: true } : {}) });
  const hiddenMark = (viewer, u) => (u?.directory_hidden && canManageHidden(viewer, u) ? hiddenFlags(u) : {});
  // 이 사람이 관리하는 숨긴 계정 번호(공간 응답의 hiddenIds). 요청마다 한 번 읽어 여러 공간에 씁니다. 관리자가 아니면 읽지 않아요.
  const managedHiddenIds = (viewer) => (viewer?.is_admin || viewer?.org_admin ? new Set(q.hiddenUsers.all().filter((u) => canManageHidden(viewer, u)).map((u) => u.id)) : new Set());
  // 회사 관리자 후보: 앱 관리자가 지금 승인하면 그 회사의 관리자가 되는 신청자(대표가 없고 쓰는 구성원도 없는 회사의 승인 대기).
  // adminUserChange 의 firstApproval 과 화면의 '회사 관리자 후보' 표시가 이 하나를 씁니다.
  const isOrgCandidate = (u) => {
    const org = orgOf(u);
    return !!u && u.status === 'pending' && u.approval_by !== 'org' && !!org && !q.orgRepresentative.get(org) && !q.orgHasMembers.get(org);
  };
  // 이 사람이 볼 수 있는 사람 번호: 본인, 같은 회사(공개 메일 도메인 제외), 워크스페이스·방을 함께 쓰는 사람, 메일 주소 전체로 찾은 사람(LOOKUP_DAYS 동안).
  // 전체 워크스페이스는 가입한 사람 모두가 구성원이라 회사와 상관없이 모두가 서로 보입니다. lookups 를 끄면 메일로 찾은 사람은 뺍니다(접속 알림처럼 상대에게 나를 알리는 경우).
  function visibleSet(user, lookups = true) {
    return new Set(q.visibleIds.all({ $me: user.id, $org: orgOf(user), $since: isoAt(Date.now() - LOOKUP_DAYS * DAY_MS), $lookups: lookups ? 1 : 0 }).map((r) => r.id));
  }
  const canSee = (user, targetId) => visibleSet(user).has(targetId);
  /** 1:1 대화의 상대나 쓸 수 있는지가 바뀜(차단·계정 삭제): 보는 사람마다 다른 방 정보를 그 사람 것으로 보내요. 1:1 대화가 아니면 아무것도 하지 않아요. */
  function dmChanged(room, ids) {
    if (!isDm(room)) return;
    for (const id of ids) if (canSeeRoom(room.id, id)) sendTo(id, { type: 'event', event: 'room.changed', roomId: room.id, data: roomOut(room, id, { dmSpaces: true }) });
  }
  function updateBlock(user, targetId, blocked) {
    if (targetId === user.id) throw new HttpError(400, 'block_self', 'errors.block_self');
    const target = blocked && q.userById.get(targetId);
    const previous = blocked && q.hasBlock.get(user.id, targetId);
    if (previous) return { blocked: true, userId: targetId, ...previous };
    if (blocked && (!target || target.status === 'deleted' || !canSee(user, targetId))) {
      throw new HttpError(404, 'no_user', 'errors.no_user');
    }
    const change = blocked ? q.putBlock.run(user.id, targetId, now()) : q.removeBlock.run(user.id, targetId);
    if (change.changes) {
      sendTo(user.id, { type: 'blocks.changed', userId: user.id, targetId, blocked, blockedUserIds: q.blockIds.all(user.id).map((row) => row.userId) });
      queueBadge(user.id);
      const dmKey = `${Math.min(user.id, targetId)}:${Math.max(user.id, targetId)}`;
      dmChanged(q.roomByDm.get(dmKey), [user.id, targetId]);
    }
    return { blocked, userId: targetId, ...(blocked ? q.hasBlock.get(user.id, targetId) : {}) };
  }

  function reportText(value, max) {
    if (value === undefined) return '';
    if (typeof value !== 'string' || value.length > max) {
      throw new HttpError(400, 'report_text', 'errors.report_text', undefined, { max });
    }
    return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  }

  // 앱 관리자(actor)가 이 사람의 사용을 중지하거나 다시 쓰게 할 수 있는지: 자기 자신·봇·승인 대기·삭제된 계정은 아니에요(adminUserChange 와 같은 규칙).
  const canSuspend = (actor, target) => !!actor.is_admin && !!target && target.id !== actor.id && !target.bot_room && ['active', 'disabled'].includes(target.status);
  // 방금 한 사용 중지를 되돌릴 때 앱이 돌려주는 번호(기록 줄의 번호). 그 뒤로 누가 그 사람의 사용을 바꿨으면(다시 쓰게 했다가 새로 중지한 것도) 맞지 않아요.
  const undoMark = (target) => q.lastUse.get(target.id)?.id;
  const undoable = (actor, target, mark) => {
    const last = target?.status === 'disabled' && Number.isSafeInteger(mark) ? q.lastUse.get(target.id) : null;
    if (!last || last.id !== mark || last.actor_id !== actor.id || last.action !== 'user.disable') return false;
    // 중지된 것을 보고 다른 관리자가 이 사람의 다른 신고를 처리 완료로 닫았으면 풀지 않아요(그 신고만 처리된 채 사람은 다시 쓰게 돼요)
    return !q.settledSince.get(target.id, actor.id, last.at);
  };
  // 앱 관리자 본인에 대한 신고(D-36): 다른 앱 관리자가 있으면 본인에게는 없는 신고예요. 목록·늦은 신고 수·처리가 모두 이 값(뺄 대상의 번호, 뺄 것이 없으면 0)을 써요.
  // 지금 쓰는 앱 관리자만 세고 부를 때마다 다시 봐요. 한 사람뿐이면 신고가 묻히지 않게 보이되 신고한 사람은 빼요(reportOut).
  const ownReportsOf = (admin) => (q.otherAppAdmin.get(admin.id) ? admin.id : 0);
  // admin: 신고 관리에서 보는 앱 관리자. 없으면 신고한 사람에게 주는 모양.
  function reportOut(row, admin = null) {
    const result = { id: row.id, kind: row.kind, reason: row.reason, status: row.status,
      createdAt: row.created_at, updatedAt: row.updated_at };
    if (row.closed_at) result.expiresAt = isoAt(Date.parse(row.closed_at) + reportKeepDays * DAY_MS);
    const target = row.target_user_id === null ? null : q.userById.get(row.target_user_id);
    const reporter = admin || !target || row.reporter_id === null ? null : q.userById.get(row.reporter_id);
    // 신고 관리(앱 관리자)에는 본인이 적은 이름, 신고한 사람에게는 그 사람에게 보이는 이름
    const named = { ...result, targetName: (admin ? realName(target) : target && nameAt(!!reporter && relatedTo(reporter)(target), target.id, target.name)) || '', targetDeleted: row.target_user_id === null, excerpt: row.excerpt };
    if (!admin) return named; // 신고한 사람에게는 자기가 고른 상대와 자기가 보낸 발췌만 더해요(여러 건을 가릴 수 있게)
    // reporterDeleted: 처리 전에 신고한 사람이 계정을 삭제했어요(번호와 이름은 DB 에도 없음)
    const full = { ...named, reporterId: row.reporter_id ?? '', reporterName: realName(q.userById.get(row.reporter_id)), reporterDeleted: row.reporter_id === null, targetUserId: row.target_user_id,
      targetStatus: target?.status || '', canSuspend: canSuspend(admin, target),
      roomId: row.room_id, messageId: row.message_id, bodyRev: row.body_rev,
      note: row.note, consentVersion: row.consent_version, consentedAt: row.created_at,
      resolutionNote: row.resolution_note, reviewerId: row.resolved_by, reviewerName: row.resolved_by ? realName(q.userById.get(row.resolved_by)) : '', version: row.version };
    if (row.target_user_id !== admin.id) return full;
    // 나에 대한 신고: 신고한 사람과(탈퇴했는지도), 그 사람이 쓴 설명(누구인지 적혀 있을 수 있음), 그 사람을 가리키는 메시지 자리(다이렉트 메시지면 상대가 곧 신고한 사람), 다른 앱 관리자가 남긴 이름과 메모를 빼요.
    // 상태와 메모는 본인이 저장한 것(own_status·own_note)이에요. 진짜 처리는 바꾸지 않아, 다른 앱 관리자가 생기거나 돌아오면 처음 그대로 봐요.
    // 1.0.97 앱은 "사용자 {번호}"를 그려서 번호를 빈 글로 보내요(null 이면 그 앱에 자리표시자가 그대로 보여요).
    const saved = row.own_status !== null;
    return { ...full, reporterId: '', reporterName: '', reporterDeleted: false, note: '', roomId: null, messageId: null, bodyRev: null,
      status: row.own_status ?? row.status, resolutionNote: row.own_note, reviewerId: saved ? admin.id : null, reviewerName: saved ? realName(admin) : '' };
  }

  // 처리할 신고 한 줄. 나에 대한 신고이고 다른 앱 관리자가 있으면 없는 번호와 같은 답이에요(D-36).
  function reportFor(admin, id) {
    const row = q.reportById.get(Number(id));
    if (!row || (row.target_user_id === admin.id && ownReportsOf(admin))) throw new HttpError(404, 'report_missing', 'errors.report_missing');
    return row;
  }
  const reportVersion = (version) => {
    if (!Number.isSafeInteger(version) || version < 1) throw new HttpError(400, 'report_status', 'errors.report_status');
    return version;
  };
  // 신고에서 사용 중지·되돌리기의 답. changed: 이 요청이 실제로 바꿨는지(아니면 그사이 다른 관리자가 처리한 지금 상태), undo: 되돌릴 때 돌려줄 번호.
  const reportUse = (admin, id, changed, undo) => ({ changed, report: reportOut(q.reportById.get(id), admin), overdue: overdueReports(admin), ...(undo ? { undo } : {}) });
  // 신고된 사람의 사용을 중지하고 신고를 처리 완료로. 한 트랜잭션이라 하나만 바뀌는 일이 없어요.
  // 이미 중지됐거나 신고가 그사이 바뀌었으면 아무것도 바꾸지 않아요.
  function suspendReported(admin, id, body) {
    const version = reportVersion(body.version);
    const note = reportText(body.resolutionNote, REPORT_LIMITS.note);
    const row = reportFor(admin, id);
    const target = row.target_user_id === null ? null : q.userById.get(row.target_user_id);
    if (!canSuspend(admin, target)) throw new HttpError(404, 'no_user', 'errors.no_user');
    if (target.status === 'disabled' || row.version !== version) return reportUse(admin, row.id, false);
    if (row.status !== 'resolved' || row.resolution_note !== note) q.reportUpdate.run('resolved', note, admin.id, isoAt(clock()), row.id, version);
    changeStatus(admin, target, 'disabled', [], 'user.disable');
    return reportUse(admin, row.id, true, undoMark(target));
  }
  // 되돌리기: 내가 한 중지가 아직 마지막이고 신고도 그때 그대로일 때만, 사람을 다시 쓰게 하고 신고를 앞 상태로 돌려요(메모는 둬요).
  function undoSuspend(admin, id, body) {
    const version = reportVersion(body.version);
    if (!REPORT_STATES.includes(body.status)) throw new HttpError(400, 'report_status', 'errors.report_status');
    const row = reportFor(admin, id);
    const target = row.target_user_id === null ? null : q.userById.get(row.target_user_id);
    if (row.version !== version || !undoable(admin, target, body.undo)) return reportUse(admin, row.id, false);
    if (row.status !== body.status) q.reportUpdate.run(body.status, row.resolution_note, admin.id, isoAt(clock()), row.id, version);
    changeStatus(admin, target, 'active', [], 'user.enable');
    return reportUse(admin, row.id, true);
  }

  function submitReport(user, body) {
    if (body.consent !== true || body.consentVersion !== REPORT_CONSENT_VERSION) {
      throw new HttpError(400, 'report_consent', 'errors.report_consent');
    }
    const { clientId, kind, targetUserId, reason } = body;
    if (typeof clientId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(clientId) ||
      !['message', 'user'].includes(kind) || !REPORT_REASONS.includes(reason) ||
      !Number.isSafeInteger(targetUserId) || targetUserId < 1) {
      throw new HttpError(400, 'report_input', 'errors.report_input');
    }
    if (targetUserId === user.id) throw new HttpError(400, 'report_self', 'errors.report_self');
    const isMessage = kind === 'message';
    const { roomId = null, messageId = null, bodyRev = null } = body;
    if (isMessage && (![roomId, messageId, bodyRev].every(Number.isSafeInteger) || roomId < 1 || messageId < 1 || bodyRev < 0)) {
      throw new HttpError(400, 'report_input', 'errors.report_input_2');
    }
    if (!isMessage && (roomId !== null || messageId !== null || bodyRev !== null || body.excerpt !== undefined)) {
      throw new HttpError(400, 'report_input', 'errors.report_input_3');
    }
    const excerpt = reportText(body.excerpt, REPORT_LIMITS.excerpt);
    const note = reportText(body.note, REPORT_LIMITS.note);
    return tx(() => {
      const prior = q.reportByClient.get(user.id, clientId);
      if (prior) {
        if (prior.target_user_id === null) return { report: reportOut(prior) };
        if (prior.kind !== kind || prior.target_user_id !== targetUserId || prior.room_id !== roomId ||
          prior.message_id !== messageId || prior.body_rev !== bodyRev || prior.reason !== reason ||
          prior.excerpt !== excerpt || prior.note !== note) {
          throw new HttpError(409, 'report_duplicate', 'errors.report_duplicate');
        }
        return { report: reportOut(prior) };
      }
      // 앱을 닫아 전송 식별자가 바뀌어도, 최근 24시간 안에 이미 같은 내용을 보냈으면 기존 접수를 보여 줍니다.
      const since = isoAt(clock() - DAY_MS);
      const same = q.reportMatching.get(user.id, since, targetUserId, kind, roomId, messageId, bodyRev, reason, excerpt, note, REPORT_CONSENT_VERSION);
      if (same) return { report: reportOut(same) };
      const target = q.userById.get(targetUserId);
      if (!target || target.status === 'deleted' || (!isMessage && !canSee(user, targetUserId))) {
        throw new HttpError(404, 'report_target', 'errors.report_target');
      }
      if (isMessage) {
        visibleRoom(roomId, user.id);
        const message = q.message.get(messageId);
        if (!message || message.room_id !== roomId || message.author_id !== targetUserId ||
          message.kind === 'system' || !canRead(message, user.id)) {
          throw new HttpError(404, 'report_target', 'errors.report_target_2');
        }
        if (message.deleted || message.body_rev !== bodyRev) {
          throw new HttpError(409, 'report_message_changed', 'errors.report_message_changed');
        }
      }
      if (q.reportCount.get(user.id, since).n >= REPORT_LIMITS.daily) {
        throw new HttpError(429, 'report_limited', 'errors.report_limited');
      }
      const at = isoAt(clock());
      const inserted = q.reportInsert.run(clientId, user.id, targetUserId, kind, roomId, messageId, bodyRev, reason, excerpt, note, REPORT_CONSENT_VERSION, at, at);
      return { report: reportOut(q.reportById.get(inserted.lastInsertRowid)) };
    });
  }

  function reportPage(rows, admin) {
    const page = rows.slice(0, REPORT_PAGE);
    return { items: page.map((row) => reportOut(row, admin)), next: rows.length > REPORT_PAGE ? page.at(-1).id : null };
  }

  const overdueReports = (admin) => q.reportOverdue.get(isoAt(clock() - DAY_MS), ownReportsOf(admin), admin.id).n;
  // 회사 관리자에게 승인할 신청 수를 알립니다(앱 관리자에게 가는 알림과 같은 모양, kind 'org_pending').
  function notifyOrgPending(org, name = '') {
    const admins = org ? q.orgAdmins.all(org) : [];
    const count = admins.length ? q.orgPending.all(org).length : 0;
    if (count) for (const a of admins) notifyUser(a.id, 'org_pending', { count, ...(name ? { name } : {}) });
  }
  // 사람 목록에서 숨기기·다시 보이기(앱 관리자는 'user.*', 회사 관리자는 'org.*', 본인은 'user.self_*' 감사 기록). 관리자는 HIDDEN_ADMIN, 본인은 HIDDEN_SELF 만 바꿔요.
  // 목록에서 빠지는지가 바뀌면 그 사람이 속한 워크스페이스의 구성원 앱이 목록을 다시 읽게 알려요.
  function setDirectoryHidden(actor, target, hidden, byApp, bit = HIDDEN_ADMIN) {
    const was = target.directory_hidden || 0;
    if (!!(was & bit) === hidden) return;
    const next = hidden ? was | bit : was & ~bit;
    q.setDirectoryHidden.run(next, target.id);
    if (!!was !== !!next) {
      dropRoster(); // 접속자 명단에서 빠지거나 다시 들어와요
      touchRoster(target.id);
    }
    const action = bit === HIDDEN_SELF ? `user.self_${hidden ? 'hide' : 'show'}` : `${byApp ? 'user' : 'org'}.directory_${hidden ? 'hide' : 'show'}`;
    audit(actor, action, { target, detail: byApp || bit === HIDDEN_SELF ? '' : orgOf(target) });
    // 본인이 바꾼 것은 목록에서 빠지는지와 상관없이 알려요(알림이 오는지로 관리자가 숨겼는지 짐작하지 못하게).
    if (!!was !== !!next || bit === HIDDEN_SELF) for (const sp of q.mySpaces.all(target.id)) spaceChanged(sp.id, [target.id]);
    if (bit === HIDDEN_SELF) sendTo(target.id, { type: 'org_changed' }); // 내 다른 기기의 설정 스위치도
  }
  // 회사 관리자 정하기·해제. 회사마다 한 명이라, 정하면 그 회사의 다른 회사 관리자는 해제됩니다(서브 관리자는 그대로). 바뀐 사람의 앱에는 org_changed 를 보냅니다.
  function setOrgAdmin(actor, target, on) {
    const org = orgOf(target);
    if (on) {
      for (const other of q.orgAdminsAll.all(org)) {
        if (other.id === target.id) continue;
        q.setOrgAdmin.run(0, other.id);
        audit(actor, 'org.admin_revoke', { target: other, detail: org });
        sendTo(other.id, { type: 'org_changed' });
      }
      q.setOrgAdmin.run(1, target.id);
      if (target.org_admin !== 1) audit(actor, 'org.admin_grant', { target, detail: org });
      liftCompanyOnly(actor, target.id);
      notifyOrgPending(org);
    } else if (target.org_admin) {
      q.setOrgAdmin.run(0, target.id);
      audit(actor, target.org_admin === 2 ? 'org.sub_revoke' : 'org.admin_revoke', { target, detail: org });
    }
    sendTo(target.id, { type: 'org_changed' });
  }
  // 계정 상태 바꾸기(앱 관리자의 승인·거절·중지, 회사 관리자의 승인·거절). 승인할 때 승인하는 사람의 앱이 전체 공간 열쇠를 이 사람용으로 잠가 올립니다(spaceKeys).
  // 앱 관리자가 사용자 관리를 열어 둔 사이 목록에 보이는 것이 바뀜(다른 관리자의 처리, 재설정을 마침): 내용 없이 다시 읽게만 해요. 모르는 옛 앱은 그냥 지나가요.
  function usersChanged() {
    for (const a of db.prepare("SELECT id FROM users WHERE is_admin = 1 AND status = 'active'").all()) sendTo(a.id, { type: 'users.changed' });
  }
  // 회사 것이 아닌 워크스페이스의 하나뿐인 관리자가 쓸 수 없게 되면, 가장 먼저 들어온 다른 구성원도 관리자로(관리할 사람이 없는 공간이 남지 않게).
  // 그 사람의 관리자 표시는 그대로 둬요: 다시 쓰게 되면 함께 관리해요. 회사 워크스페이스는 회사 관리자가 관리해요.
  function handOverSpaces(target) {
    for (const s of q.mySpaces.all(target.id)) {
      if (s.is_default || !s.my_admin || (s.org && !isPublicDomain(s.org)) || q.spaceAdminCount.get(s.id).n) continue;
      const heir = q.spaceHeir.get(s.id, target.id);
      if (!heir) continue;
      q.setSpaceAdmin.run(1, s.id, heir.user_id);
      sendTo(heir.user_id, { type: 'spaces.changed', spaceId: s.id });
    }
  }
  function changeStatus(actor, target, status, spaceKeys, action) {
    const assigned = status === 'active' ? [] : q.assignmentRooms.all(target.id);
    q.setUserStatus.run(status, target.id);
    // 캐시는 예전처럼 아래 일을 마친 뒤 지워요(결과를 바꾸지 않게). 회사 승인 경로(PATCH /api/org/users)는 트랜잭션 밖이라,
    // 그 사이에 예외(열쇠 검사 등)가 나도 지우게 finally 로 감쌌어요.
    try {
      if (status !== target.status) passwordRecovery.consume(target.email);
      if (status === 'active' && target.status === 'pending') {
        const home = q.defaultSpace.get().id;
        if (verifiedSignupGrant(home, target, 'pending')) recordSignup(home, q.userById.get(target.id));
      } else if (status !== 'active') {
        q.revokeSignupDefaultGrant.run(now(), target.id);
      } else if (target.status === 'disabled') {
        renewSignupGrant(target.id); // 다시 쓰게 한 것도 가입 승인처럼 관리자가 정한 일
      }
      // 승인하는 앱은 전체 공간 열쇠를 함께 올려요. 회사 전용 계정은 전체 공간 구성원이 아니라 받지 않아요(열쇠를 저장하지 않음).
      const homeId = q.defaultSpace.get().id;
      if (status === 'active' && spaceKeys.length && q.spaceMemberRow.get(homeId, target.id)) storeUserKeys('space', homeId, target, spaceKeys, actor);
      if (status !== target.status) audit(actor, action, { target });
      if (status !== 'active') handOverSpaces(target);
    } finally {
      spaceIdCache.clear(q.mySpaces.all(target.id).map((s) => s.id)); // 쓸 수 있는 계정만 공간 구성원으로 칩니다(space.members 는 그 사람의 공간만 견줘요).
    }
    if (status !== 'active') {
      rememberAllEnds(target.id, 'disabled');
      q.deleteUserSessions.run(target.id);
      for (const ws of sockets.get(target.id) || []) ws.close(4401, 'disabled');
    }
    usersChanged();
    for (const { room_id } of q.memberRooms.all(target.id)) memberChanged(room_id, target.id);
    for (const { room_id } of assigned) assignmentChanged(room_id);
    for (const a of db.prepare("SELECT id FROM users WHERE is_admin = 1 AND status = 'active'").all()) sendTo(a.id, { type: 'rooms.changed' });
  }

  // ---------- 방 ----------
  function visibleRoom(roomId, userId) {
    const room = q.room.get(roomId);
    // 방이 속한 공간의 구성원이 아니면(지운 공간 포함) 방이 있는지도 알려 주지 않습니다.
    // 방은 구성원(초대받은 사람)만 봅니다. 구성원이 아닌 사람에게는 방이 없을 때와 같은 응답을 주어, 방 번호로 방이 있는지 알 수 없게 합니다.
    if (!room || !inSpace(room.space_id, userId) || !q.member.get(roomId, userId)) throw new HttpError(404, 'no_room', 'errors.no_room');
    return room;
  }
  // 방의 진행 단계 목록. 1:1 대화는 단계가 없습니다. 목록이 비어 있는 방(옮기기 전)은 예전 5단계로 봅니다.
  // 단계마다 담당 역할(roles)을 붙여 줍니다. 저장된 값이 없는 단계(담당 역할을 넣기 전의 방)는 이름으로 기본값을 채웁니다(DB 는 고치지 않음).
  // 지목한 사람이 권한 시작 방식(suggest)은 수락을 기다리는 동안에만 싣습니다.
  function assignmentOf(roomId) {
    const row = q.stageAssignment.get(roomId);
    if (!row) return row;
    const { suggest, ...rest } = row;
    return suggest && rest.nextId != null ? { ...rest, suggest } : rest;
  }
  const configuredStages = (room) => withStageRoles(parseStages(room.stages) || LEGACY_STAGES)
    .map(({ id, label, roles }) => ({ id, label, roles }));
  function stagesOf(room) {
    if (isDm(room)) return [];
    const stages = configuredStages(room);
    const current = stages.find((stage) => stage.id === room.stage);
    const assignment = current && assignmentOf(room.id);
    if (assignment) current.assignment = assignment;
    // 끝난 단계에는 그 단계를 떠날 때의 담당자를 붙여요(지금 단계는 assignment 가 말해 줌).
    for (const past of q.pastOwners.all(room.id)) {
      const stage = stages.find((s) => s.id === past.stageId);
      if (stage && stage !== current) stage.pastOwnerId = past.ownerId;
    }
    return stages;
  }
  // 이 공간에서 새 방에 처음 채우는 목록: 공간에 정한 값이 있으면 그것, 없으면 내장 기본값(id 는 새 방에 만들 때 붙음)
  const spaceDefaultStages = (space) => withStageRoles(parseStages(space.default_stages) || defaultStages());
  // dmSpaces: 1:1 대화면 dm.spaceIds 를 함께(roomsOut 과 같은 값, 차단 바뀜 사건이 방 목록 줄을 바꿀 때 씀)
  function roomOut(room, userId, { dmSpaces = false } = {}) {
    const dm = userId ? (dmSpaces ? withDmSpaces(dmOf(room, userId), userId) : dmOf(room, userId)) : null;
    return {
      ...(dm ? { dm, dmUnavailable: dmContactBlocked(room, userId) } : {}),
      id: room.id, spaceId: room.space_id, title: dm ? dm.name : room.title, description: room.description, kind: room.kind, visibility: room.visibility,
      stage: room.stage, stages: stagesOf(room), archived: !!room.archived, createdBy: room.created_by, createdAt: room.created_at, updatedAt: room.updated_at,
      // 작업 흐름: 이 방에서 켰는지, 지금 단계에 들어온 때와 그 번호(단계가 바뀔 때마다 오름)
      flow: !!room.flow, stageAt: room.stage_at || null, stageSeq: room.stage_seq || 0,
      companyPlace: companyRoom(room.id), // 회사 자리인지(모두의 진짜 이름이 보임). 여러 방의 이름을 한곳에 모을 때 앱이 어느 이름을 쓸지 알아요
      ...(room.kind === 'discussion' && room.flow_left ? { flowLeft: true } : {}), // 다시 단계로 진행하면 켜질 값(설정 화면이 켜기 전에 미리 보여 줌)
      aiGuide: room.ai_guide || '', aiGuideKey: room.ai_guide_key || 0, aiGuideBy: room.ai_guide_by || null, // 방 열쇠로 잠긴 AI 지침, 그 열쇠의 번호, 올린 사람
      link: room.link || '', linkKey: room.link_key || 0, linkBy: room.link_by || null, // 방 열쇠로 잠긴 참고 링크(http·https 주소 하나), 그 열쇠의 번호, 올린 사람
      direction: room.direction || '', directionKey: room.direction_key || 0, directionRev: room.direction_rev || 0, directionBy: room.direction_by || null, directionAt: room.direction_at || null, // 방 열쇠로 잠긴 단계별 방향, 그 열쇠의 번호, 판 번호(0 이면 없음), 올린 사람과 때
      planRevision: Number(room.plan_revision) || 0,
      // 질문 조사 때 방의 최근 대화 참고: 방에서 켰고 서버 관리자가 막지 않았을 때만 켜짐입니다. 1:1 대화는 늘 꺼짐입니다.
      questionContext: !isDm(room) && !!room.question_context && questionContextAllowed(),
      questionContextAllowed: questionContextAllowed(),
      // 새 구성원에게 이전 대화 보이기(기본 켬). 초대할 때의 값이 그 사람에게 굳습니다. 1:1 대화에는 없습니다.
      historyVisible: !isDm(room) && !!room.history_visible,
      // 봇끼리 서로 부르기: 늘 켜짐(2026-12-15 결정). 옛 앱이 읽는 칸이라 남겨 둬요(rooms.bot_chain 은 더 보지 않음).
      botChain: true,
    };
  }
  // 새로 들어오는 사람(초대·다시 열기)의 시작점: 이전 대화 보이기가 켜져 있으면 0(처음 글부터), 꺼져 있으면 지금 마지막 글 번호(그 뒤의 글부터).
  const joinFloor = (room, lastId) => (room.history_visible ? 0 : lastId);
  // 채널 공개 범위 값: 주지 않으면 fallback. 'public'(워크스페이스 구성원이 찾아 들어옴)·'private'(초대받은 사람만) 밖의 값은 거절합니다.
  function roomVisibility(value, fallback) {
    if (value === undefined || value === null) return fallback;
    if (value !== 'public' && value !== 'private') throw new HttpError(400, 'bad_visibility', 'errors.bad_visibility');
    return value;
  }
  // 방의 AI 지침(이 방의 기획)을 고칠 수 있는 사람: 이 방의 구성원 누구나, 그리고 그 공간의 관리자·서버 관리자.
  // 기획 담당이 방을 만들지 않았어도 기획을 올리고 고칠 수 있어야 해서 구성원에게 엽니다(바꾸면 누가 바꿨는지 방에 한 줄이 남습니다).
  const platformRoomAdmin = (room, user) => !!user.is_admin && !!q.space.get(room.space_id)?.is_default;
  // 회사 방은 해당 회사 관리자만 내부 방 관리까지 할 수 있습니다. 앱 관리자는 전체 공간에서만 관리합니다.
  const orgRoomAdmin = (room, user) => {
    const space = q.space.get(room.space_id);
    return !!space?.org && orgAdminOf(user, space.org);
  };
  const canEditGuide = (room, user) => room.created_by === user.id || platformRoomAdmin(room, user) || !!q.spaceMember.get(room.space_id, user.id)?.is_admin || !!q.member.get(room.id, user.id);
  // 방의 최근 대화 참고를 켜고 끌 사람: 방을 만든 사람과 공간·서버 관리자(구성원 전체가 아님).
  const canEditContext = (room, user) => room.created_by === user.id || platformRoomAdmin(room, user) || !!q.spaceMember.get(room.space_id, user.id)?.is_admin;
  // 방의 보관을 바꿀 사람: 방을 만든 사람과 서버 관리자. 만든 사람이 공간에서 빠졌으면 그 공간의 관리자도(아무도 못 바꾸는 방이 남지 않게).
  // 앱은 목록 줄·스냅숏의 canArchive 로 [보관]/[보관 해제]를 보일지 정합니다(구성원이 아니거나 1:1 대화면 false).
  const canArchive = (room, user) => room.created_by === user.id || platformRoomAdmin(room, user) || (!inSpace(room.space_id, room.created_by) && !!q.spaceMember.get(room.space_id, user.id)?.is_admin);
  // 채널 구성원을 내보낼 사람(채널 관리자): 방을 만든 사람, 그 공간의 관리자, 서버 관리자(전체 공간), 회사 관리자(그 회사 공간).
  // canEditContext 와 같은 사람에 orgRoomAdmin 을 더했어요: 구성원 관리는 다시 열기(reopen)와 같은 "방 관리"라, 회사 공간에서는 회사 관리자가
  // 서버 관리자 자리를 맡는다는 orgRoomAdmin 의 규칙을 따라요(회사 공간 관리자를 따로 두지 않은 회사도 문제 구성원을 내보낼 수 있게).
  // 내보내기 경로는 이 사람이 그 채널의 구성원이기도 해야 받아요(참여하지 않은 채널의 구성원 목록은 보지 않으므로).
  const canManageMembers = (room, user) => room.created_by === user.id || platformRoomAdmin(room, user) || orgRoomAdmin(room, user) || !!q.spaceMember.get(room.space_id, user.id)?.is_admin;
  // 어디까지 읽었는지(lastReadId)는 본인 줄에만 넣습니다(남이 어디까지 읽었는지 알 수 없게).
  // aiFromId 는 앱이 "이 질문을 상대의 AI 가 맡는지"를 그리는 데 써서 그대로 둡니다.
  // fromId(방에 들어오기 전의 글을 받지 않는 시작점)는 앱이 "고른 글 가운데 이 사람이 들어오기 전 글이 있는지" 알려 주는 데 씁니다.
  // 1:1 대화에서는 넣지 않습니다(나가기로 올라간 시작점이 상대에게 보이지 않게).
  const memberOut = (row, viewerId = null, roomId = row.room_id, dm = isDm(q.room.get(roomId)), m = personAt(companyRoom(roomId), row)) => ({
    userId: m.user_id, name: m.name, email: emailOpen(viewerId, m.user_id, m.show_email) ? m.email : '', title: m.title, ...profileOf(m), role: m.role, ai: m.ai, ...(m.agent ? { agent: m.agent } : {}), aiStatus: m.ai_status,
    aiMentionStatus: effectiveAiMentionStatus(m.user_id, roomId, m.ai),
    ...(['offline', 'online', 'busy'].includes(m.ai_status) && roomId && aiWhyOf(m.user_id, roomId) ? { aiWhy: aiWhyOf(m.user_id, roomId) } : {}),
    // aiChosen 도 본인 줄에만: 이 방의 AI(안 씀 포함)를 스스로 정했는지. 앱이 기본 AI로 맞출지 정하는 데 씁니다.
    // aiPinned 도 본인 줄에만: 이 방의 봇 플랫폼을 이 방에서 고정했는지(false 면 봇 기본 플랫폼을 따름, docs/features.md "봇")
    ...(m.user_id === viewerId ? { lastReadId: m.last_read_id, aiChosen: !!m.ai_chosen, aiPinned: !!m.ai_pinned } : {}),
    // online: AI 를 맡을 수 있는 앱(Mac)이 켜져 있는지(작업 흐름 판정용, 폰은 세지 않음). 화면의 접속 표시는 presence 이벤트와 /api/online 이 맡습니다.
    aiFromId: m.ai_from_id || 0, ...(dm ? {} : { fromId: m.from_id || 0 }), disabled: m.user_status !== 'active',
    online: macOnline(m.user_id) && (!dm || canSeeRoom(roomId, m.user_id)), // 1:1 대화의 상대가 워크스페이스에서 빠졌으면 켜졌는지 알리지 않아요
    // 사람의 봇(서비스 봇 줄에는 없음): botAlias 는 별칭(없으면 빠짐, 화면은 "○○님의 봇"). 남이 부르기는 늘 켜져 있어 botOthersOff 는 싣지 않아요(2026-12-15 결정).
    // botOthers 는 본인 줄에만: 옛 앱의 대화별 스위치가 둔 값('members'·'off', 없으면 null). 옛 앱 화면이 읽기만 하고 서버는 보지 않아요.
    // botMention: 이 대화에서 봇 호출을 받을 기기가 모두 새 호출 표기(@별칭·@○○님의 봇)를 아는 앱인지. 아니면 부르는 앱이 옛 표기로 넣어요(옛 Mac 앱이 답하게).
    ...(m.bot_alias ? { botAlias: m.bot_alias } : {}), botMention: botMentionOf(m.user_id, roomId, m.ai),
    ...(m.user_id === viewerId ? { botOthers: BOT_OTHERS.includes(m.bot_others) ? m.bot_others : null } : {}),
    // 켜 둔 앱이 작업 흐름을 지원하는지(예전 앱이면 false: 그 사람의 AI는 흐름에 응답하지 못함. 폰만 켠 사람은 true)
    flowApp: flowAppOf(m.user_id),
    // 그 방에서 "내 AI 참여"를 켰는지('on'·'off'·'unset', 모르면 ''). 끄거나 정하지 않은 사람은 AI 없이 사람으로 응답합니다.
    flowAuto: roomId ? flowAutoOf(m.user_id, roomId) : '',
    // 내 AI의 흐름 상태('' 이면 없음)와 그 할 일 번호
    flow: (roomId && flowOf(m.user_id, roomId)?.flow) || '', flowTaskId: (roomId && flowOf(m.user_id, roomId)?.taskId) ?? null, flowAt: (roomId && flowOf(m.user_id, roomId)?.at) || null,
  });
  // 한 사람의 설정 값(JSON). 없거나 깨졌으면 null.
  function settingOf(userId, key) {
    const row = q.userSetting.get(userId, key);
    try { return row ? JSON.parse(row.value) : null; } catch { return null; }
  }
  // 설정 한 키를 쓰고 이 사용자의 모든 연결(다른 기기 포함)에 알립니다. 같은 밀리초에도 뒤에 쓴 것이 늦게 보이게 시각을 올려요.
  // 사람이 고른 때: 끊겼던 기기는 고른 값을 나중에 올려요. 언제 고른 것인지(userSettings.mjs readPick)를 서버 시계로 바꿔 chosenAt 으로 돌려줘,
  // 앱이 두 기기 가운데 나중에 고른 것을 가려요(app/core/settingsSync.mjs). 서버만 쓰는 칸(SETTING_KEYS 밖)에 { of, at, sure } 로 두고, of 가 지금 updatedAt 과 다르면 지난 값의 것이라 보지 않아요.
  const CHOSEN = 'chosen:';
  /** 지금 값을 사람이 고른 때(pickedLater 의 cur). 고른 때를 모르면 저장한 때 */
  function chosenOf(userId, key, row) {
    const c = settingOf(userId, CHOSEN + key);
    return c?.of === row.updated_at ? { at: c.at, sure: c.sure === true } : { at: row.updated_at, sure: false };
  }
  function putSetting(userId, key, value, { ago = 0, trip = null } = {}) {
    const prev = q.userSetting.get(userId, key);
    const prevMs = prev ? Date.parse(prev.updated_at) || 0 : 0;
    const at = Date.now();
    const savedMs = Math.max(at, prevMs + 1);
    const updatedAt = new Date(savedMs).toISOString();
    q.putUserSetting.run(userId, key, JSON.stringify(value), updatedAt);
    const chosenAt = ago || trip !== null ? new Date((isAhead(savedMs, at) ? at : savedMs) - ago - (trip || 0)).toISOString() : ''; // 서버 시계가 뒤로 간 뒤에는 저장한 때가 앞날이라 지금에서 세요
    if (chosenAt) q.putUserSetting.run(userId, CHOSEN + key, JSON.stringify({ of: updatedAt, at: chosenAt, ...(trip !== null ? { sure: true } : {}) }), updatedAt);
    sendTo(userId, { type: 'settings.changed', key, value, updatedAt, ...(chosenAt ? { chosenAt } : {}) });
    return updatedAt;
  }
  // 계정에 남긴 사용 한도(aiUsage, app/core/accountUsage.mjs): 내용은 잠겨 있어 서버는 언제 읽은 값인지만 봐요.
  // Mac 이 여러 대면 더 새로 읽은 값이 이겨요. 기기 시계는 서로 달라 "읽은 지 얼마나 됐는지"(chosenAgo)를 서버 시계로 바꿔 견줘요.
  // 같은 값을 다시 올릴 때(기본 플랫폼만 바뀜)도 요청이 오가는 시간만큼 어긋나, 그만큼은 같은 때로 봐요.
  // 빈 값은 지우기: 그 Mac 이 본 값(baseUpdatedAt)이 그사이 바뀌었으면 다른 Mac 이 올린 것이라 두어요.
  const USAGE_TIE_MS = 15e3;
  function putUsage(userId, value, b) {
    const key = 'aiUsage';
    const prev = q.userSetting.get(userId, key);
    const chosen = prev ? settingOf(userId, CHOSEN + key) : null;
    const chosenAt = chosen?.of === prev?.updated_at ? chosen?.at : '';
    const kept = () => ({ key, value: settingOf(userId, key), updatedAt: prev?.updated_at || null, ...(chosenAt ? { chosenAt } : {}), stale: true });
    if (!value.body) {
      if (!prev || (typeof b?.baseUpdatedAt === 'string' && b.baseUpdatedAt !== prev.updated_at)) return kept();
      for (const k of [key, CHOSEN + key]) q.dropUserSetting.run(userId, k);
      const updatedAt = now();
      sendTo(userId, { type: 'settings.changed', key, value: null, updatedAt });
      return { key, value: null, updatedAt, stale: false };
    }
    const { ago } = readPick(b);
    const before = prev ? Date.parse(chosenAt || prev.updated_at) : 0;
    const at = Date.now();
    if (!isAhead(before, at) && at - ago < before - USAGE_TIE_MS) return kept(); // 앞날이면 그 뒤에 서버 시계가 뒤로 간 것이라 견주지 않아요
    return { key, value, updatedAt: putSetting(userId, key, value, { ago }), stale: false };
  }
  // 사람의 봇 이름표(GET·PUT /api/me/bot). 화면에 보일 이름 규칙은 app/core/botName.mjs 와 같아요(별칭, 없으면 "○○님의 봇").
  function personalBotOut(user) {
    const alias = q.personalBot.get(user.id)?.alias || '';
    const defaultName = `${user.name}님의 봇`; // hangul-ok: 저장하는 기본 봇 이름·예약어 검사(데이터). 화면은 botName 이 그림
    return { alias, defaultName, name: alias || defaultName, platform: cleanBot(settingOf(user.id, 'bot')).platform };
  }
  // 봇 기본 플랫폼을 고정하지 않은 내 대화(members.ai_pinned = 0)에 맞춰요. 봇 쉬기('none')로 둔 대화와 이미 같은 대화는 건드리지 않아요.
  // 바꾼 대화마다 구성원 줄을 다시 알려요(주인 Mac 이 그 대화의 플랫폼을 바꿔 다음 호출부터 새 플랫폼으로 답함). 바꾼 대화 수를 돌려줘요.
  function followBotPlatform(user, platform) {
    if (!aiOk(platform) || platform === 'none') return 0;
    let n = 0;
    for (const r of q.memberRooms.all(user.id)) {
      const m = q.member.get(r.room_id, user.id);
      const room = q.room.get(r.room_id);
      if (!m || m.ai_pinned || m.ai === 'none' || m.ai === platform || !room || room.archived) continue;
      setMember(r.room_id, user.id, m.role, platform, m.last_read_id, now(), m.from_id || 0, true);
      memberChanged(r.room_id, user.id);
      if (canSeeRoom(r.room_id, user.id)) n++; // 지금 볼 수 없는 1:1 대화도 맞춰 두되(다시 함께하면 그대로 이어지게) 바꾼 수에는 넣지 않아요
    }
    return n;
  }
  // 별칭이 겹치는지(docs/features.md "봇"): 정규화(botNameKey)한 뒤 내 이름, 내가 있는 대화의 사람 이름,
  // 다른 사람의 별칭·기본 봇 이름("○○님의 봇")과 견줘요. 전체 멘션 낱말(@전체·@모두·@ALL·@Everyone)과 "님의 봇"·"님의 AI"로 끝나는 이름도 받지 않아요
  // (다른 사람의 기본 이름처럼 보이지 않게). 나중에 들어온 사람과 겹치면 멘션 후보의 꼬리표("· ○○님의 봇")로 나눠요.
  function botAliasFree(user, alias) {
    const key = botNameKey(alias);
    if (/[@\n]/.test(alias) || ['all', 'everyone', '전체', '모두'].includes(key)) throw new HttpError(400, 'bad_bot_alias', 'errors.bad_bot_alias'); // hangul-ok: 저장하는 기본 봇 이름·예약어 검사(데이터). 화면은 botName 이 그림
    // "님의 봇"·"님의 AI"가 어디에 들어 있어도 거절해요("철수님의 봇 도우미"처럼 남의 봇 호출 표기를 흉내 내 호출을 가로채지 못하게)
    if (/님의(봇|ai)/.test(key)) throw new HttpError(400, 'bad_bot_alias', 'errors.bad_bot_alias_2'); // hangul-ok: 저장하는 기본 봇 이름·예약어 검사(데이터). 화면은 botName 이 그림
    // 진짜 이름과 임시 이름을 함께 봐요. 남의 진짜 이름은 그 이름이 보이는 사이(relatedTo)에만 봐요(겹친다는 답으로 진짜 이름을 알아내지 못하게).
    const related = relatedTo(user), sameName = (name) => !!name && (botNameKey(name) === key || botNameKey(`${name}님의 봇`) === key); // hangul-ok: 저장하는 기본 봇 이름·예약어 검사(데이터). 화면은 botName 이 그림
    const taken = [user.name, user.alias, realName(user)].some((name) => name && botNameKey(name) === key) || q.roomMatesOf.all(user.id).some((u) => u.id !== user.id
      && (u.alias_key === key || sameName(u.name) || sameName(nameAt(related(u), u.id, ''))));
    if (taken) throw new HttpError(409, 'bot_alias_taken', 'errors.bot_alias_taken');
  }
  function membersOut(roomId, viewerId = null) {
    const dm = isDm(q.room.get(roomId));
    return q.members.all(roomId).map((m) => memberOut(m, viewerId, roomId, dm));
  }
  function memberChanged(roomId, userId) {
    const m = q.memberFull.get(roomId, userId);
    if (!m) return;
    // memberCount: 열어 두지 않은 방의 목록 줄도 구성원 수를 맞추게 함께 싣습니다(혼자 남았는지에 따라 "방 삭제하기"·"방 나가기"가 갈림).
    const memberCount = q.memberCount.get(roomId).n;
    for (const id of audience(roomId)) sendTo(id, { type: 'event', roomId, event: 'member.changed', data: { member: memberOut(m, id, roomId), memberCount } });
  }
  // 나간 방에 남은 글의 이름도 바로 바뀌게, 그 글을 볼 수 있는 사람에게 번호와 새 이름만 알려요(구성원이 아니라 member 는 싣지 않음).
  function renamedWhereLeft(userId, name) {
    for (const { id: roomId } of q.leftRoomsOf.all(userId)) {
      const last = q.lastNamed.get(roomId, userId).id;
      const data = { renamed: { userId, name: nameAt(companyRoom(roomId), userId, name) } };
      for (const id of audience(roomId)) if (floorOf(roomId, id) < last) sendTo(id, { type: 'event', roomId, event: 'member.changed', data });
    }
  }
  // 방에 들어오거나 나간 사실을 방에 한 줄 남깁니다(서버가 만드는 안내 글: 평문, 내용 없는 사실만).
  // 들어온 줄은 구성원으로 넣기 전에, 나간 줄은 구성원에서 뺀 뒤에 남깁니다: 남아 있는 사람만 받고,
  // 들어온 사람이 받는 글은 지금처럼 들어온 뒤의 글부터입니다(이 줄이 그 시작점 앞에 놓임).
  // 안내 글은 안 읽은 글로 세지 않고 방을 목록 위로 올리지도 않습니다. 1:1 대화에는 남기지 않습니다.
  // by: 관리자가 내보낸 때 내보낸 사람. 줄의 글쓴이는 빠진 사람이고, 내보낸 사람은 meta.by 에 둬요(앱이 "○○ 님이 △△ 님을 내보냈어요"로 그림).
  function memberNote(room, user, role, joined, by = null) {
    if (isDm(room)) return;
    const event = joined ? 'member_join' : by ? 'member_removed' : 'member_leave';
    const body = joined ? '채널에 들어왔어요.' : by ? '채널에서 내보내졌어요.' : '채널에서 나갔어요.'; // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
    const meta = by ? { event, by: { id: by.id, name: by.name } } : { event };
    const r = q.insertMessage.run(room.id, 'system', user.id, 0, role || '', null, null, body, 0, JSON.stringify(meta), now(), null);
    broadcastMessage(room.id, messageOut(Number(r.lastInsertRowid)));
  }
  // by: 넣은 사람. 초대 링크로 스스로 들어온 사람에게는 알리지 않아요(이미 그 채널을 열고 있어요)
  function addInvitedRoomMember(room, target, role, by = null) {
    if (q.member.get(room.id, target.id)) return false;
    memberNote(room, target, role, true);
    const lastId = q.maxMessageId.get(room.id).id;
    setMember(room.id, target.id, role, 'none', lastId, now(), joinFloor(room, lastId));
    q.bumpPlanRevision.run(room.id);
    memberChanged(room.id, target.id);
    roomBot.onJoin(room, target); // 채팅방 봇의 입장 인사: 구성원 줄을 넣은 뒤라 들어온 사람도 받아요
    if (by) notifyUser(target.id, 'invited', { roomId: room.id, roomTitle: room.title, from: nameInRoom(room.id, by) });
    sendTo(target.id, { type: 'rooms.changed' });
    return true;
  }
  // 이 사람이 그 이메일의 초대 링크를 만들 수 있는지: 워크스페이스 밖의 사람을 들이는 링크는 그 워크스페이스의 관리자만
  const mayInviteEmail = (space, user, email) => {
    if (space.is_default || q.spaceMember.get(space.id, user.id)?.is_admin) return true;
    const target = q.userByEmail.get(email);
    return target?.status === 'active' && inSpace(space.id, target.id);
  };
  // 까닭(detail.reason): ended 끝났거나 없는 링크 · account 살아 있지만 다른 이메일의 링크. 옛 앱은 code 만 봐요.
  // 만든 사람이 차단했는지·이미 구성원인지는 드러나지 않게, 그런 때도 끝난 링크와 같은 답이에요.
  const invalidInviteLink = (reason = 'ended') => new HttpError(404, 'invalid_invite', 'errors.invalid_invite', { reason });
  // canReissue: 앱에 주소가 남아 있지 않은 링크를 복사하면 같은 사람에게 새로 만들어요. 만들 수 없는 줄에는 [복사]를 두지 않게 알려요
  // 내가 만든 링크를 받은 사람이 다른 사람의 링크로 참여했으면 내 것도 그때 함께 끝나요. 다른 사람의 링크는 관리자에게만 보이니, 까닭 없이 '사용 중지됨'으로 보이지 않게 참여했다고 알려요
  function inviteLinkOut(link, at, space, user, admin) {
    if (!admin && link.revoked_at && q.joinedByOther.get(link.room_id, link.email, link.revoked_at, link.issued_by)) link = { ...link, accepted_at: link.revoked_at, revoked_at: null };
    const status = link.revoked_at ? 'revoked' : link.accepted_at ? 'accepted' : link.expires_at <= at ? 'expired' : 'active';
    // 다른 사람이 만든 링크의 주소: 그 주소의 계정이 있고 이메일이 그 자리에서 보이지 않으면 싣지 않아요(그 줄로는 다시 만들 수도 없어요). 내가 만든 링크는 내가 적은 주소라 그대로예요.
    const invited = link.issued_by === user.id ? null : q.userByEmail.get(link.email);
    if (invited && !emailOpen(user.id, invited.id, personAt(companySpace(space.id), invited).show_email)) link = { ...link, email: '' };
    return { id: link.id, email: link.email, role: link.role, createdAt: link.created_at, expiresAt: link.expires_at,
      revokedAt: link.revoked_at, acceptedAt: link.accepted_at, status, canReissue: !!link.email && mayInviteEmail(space, user, link.email) };
  }
  // 링크를 쓰지 않고 보기만 합니다. joined: 이미 이 채널의 구성원 / secret: 앱이 만든 링크를 새 앱이 연 것(비밀값에서 뽑은 토큰)
  function checkInviteLink(token, user, at) {
    if (typeof token !== 'string' || !INVITE_LINK_TOKEN_RE.test(token)) throw invalidInviteLink();
    const hash = inviteLinkHash(token), link = q.inviteLinkByHash.get(hash);
    if (!link) throw invalidInviteLink();
    if (link.email !== user.email) throw invalidInviteLink(!link.accepted_at && (link.revoked_at || link.expires_at <= at) ? 'ended' : 'account');
    const room = q.room.get(link.room_id);
    const space = room && q.space.get(room.space_id);
    if (!space || space.deleted_at || room.archived || isDm(room)) throw invalidInviteLink();
    const inWorkspace = inSpace(space.id, user.id), found = { link, room, space, inWorkspace, joined: false, secret: !!link.token_hash2 && link.token_hash === hash };
    // 이미 이 채널의 구성원이면 링크가 끝났거나 만든 사람이 빠졌어도 채널을 열어 줍니다: 응답을 못 받아 다시 눌렀거나, 받아 둔 다른 링크를 누른 때. 살아 있던 링크는 쓴 것으로 끝내요.
    if (inWorkspace && q.member.get(room.id, user.id)) return { ...found, joined: true };
    if (link.accepted_at || link.revoked_at || link.expires_at <= at) throw invalidInviteLink();

    const issuer = q.userById.get(link.issued_by);
    if (q.hasBlock.get(link.issued_by, user.id)) throw invalidInviteLink(); // 만든 사람이 차단한 사람: 차단한 것이 드러나지 않게 없는 링크와 같은 답(풀면 다시 돼요)
    if (issuer?.status !== 'active' || !inSpace(space.id, issuer.id) || !q.member.get(room.id, issuer.id)) throw invalidInviteLink();
    // 팀 공간에 새 사람을 넣으려면 수락하는 지금도 발급자가 그 공간의 관리자여야 합니다.
    if (!inWorkspace && (space.is_default || !q.spaceMember.get(space.id, issuer.id)?.is_admin)) throw invalidInviteLink();
    if (!inWorkspace && !spaceOpenTo(space, user)) throw new HttpError(403, 'org_only_space', 'errors.org_only_space');
    return found;
  }
  // 이 사람에게 줄 초대 묶음: 워크스페이스 것은 밖에서 들어오는 사람에게만. 본인인지 확인되지 않은 계정에는 주지 않아요(열쇠를 받을 수 없는 사람)
  const passesFor = ({ link, inWorkspace, joined, secret }, user) => (joined || !secret || unverified(user) ? [] : q.invitePasses.all(link.id).filter((p) => p.kind === 'room' || !inWorkspace));
  function openInviteLink(token, user) {
    const found = checkInviteLink(token, user, isoAt(clock())), { link, room, space } = found;
    return {
      roomId: room.id, spaceId: space.id, title: room.title, // 이름: 들어갈 수 있는 사람에게만, 들어가기 전 화면에 보이려고
      passes: passesFor(found, user).map((p) => {
        const inSpaces = p.kind === 'space', current = inSpaces ? space.key_version : room.key_version, maker = (inSpaces ? q.spaceKeyMaker : q.roomKeyMaker).get(p.target_id, current);
        return { kind: p.kind, targetId: p.target_id, ...JSON.parse(p.pass), known: p.known, current, keys: inviteKeysOf(p, room.history_visible).map(keyOut), ...(maker ? { maker } : {}) };
      }),
    };
  }
  // 이전 메시지 보이기가 꺼진 채널이면 링크를 만든 번호부터만
  const inviteFrom = (p, historyVisible) => (p.kind === 'room' && !historyVisible ? p.version : 1);
  const inviteKeysOf = (p, historyVisible) => q.inviteKeys.all(p.link_id, p.kind).filter((k) => k.version >= inviteFrom(p, historyVisible));
  // b.use: 링크의 비밀값으로 만든, 이 사람이 썼다는 서명. b.keys: 링크로 연 열쇠를 자기 열쇠로 다시 잠근 줄(kind 마다). b.seen: 연 묶음의 가장 큰 번호
  function acceptInviteLink(b, user) {
    const at = isoAt(clock()), found = checkInviteLink(b.token, user, at), { link, room, space, inWorkspace } = found;
    const result = { roomId: room.id, spaceId: space.id };
    if (found.joined) {
      q.consumeInviteLink.run(at, user.id, link.id);
      q.revokeRoomInvitesOf.run(at, room.id, link.email);
      return result;
    }
    const passes = (SIGNATURE_RE.test(String(b.use ?? '')) ? passesFor(found, user) : []).map((p) => ({ ...p, pass: JSON.parse(p.pass), keys: inviteKeysOf(p, room.history_visible) }))
      .filter((p) => signedBy(p.pass.linkKey, inviteUseText({ serverId: deletionServerId, linkKey: p.pass.linkKey, userId: user.id, publicKey: user.public_key, signPublicKey: user.sign_public_key }), b.use));
    // 앱이 묶음을 연 뒤에 새 번호가 채워졌으면 다시 열고 옵니다(쓰는 순간 묶음을 지우므로)
    if (passes.some((p) => p.keys.some((k) => k.version > (Number(b.seen?.[p.kind]) || 0)))) throw new HttpError(409, 'key_stale', 'errors.key_stale');
    if (!q.consumeInviteLink.run(at, user.id, link.id).changes) throw invalidInviteLink();
    // 같은 사람에게 보낸 다른 링크도 함께 끝내요. 남겨 두면 내보낸 뒤 그 링크로 다시 들어와요(새로 만들 때는 먼저 보낸 링크를 끊지 않아요).
    q.revokeRoomInvitesOf.run(at, room.id, link.email);
    if (!inWorkspace) {
      q.addSpaceMember.run(space.id, user.id, 0, at);
      spaceIdCache.delete(space.id);
      settleDms(user, space.id, true);
      spaceChanged(space.id);
      keysChanged([user.id], 'space', space.id);
    }
    if (addInvitedRoomMember(room, user, link.role)) keysChanged([user.id], 'room', room.id);
    for (const p of passes) {
      const spaceKind = p.kind === 'space', offered = new Set(p.keys.map((k) => k.version));
      for (const k of keyList(b.keys?.[p.kind], 'version')) {
        if (!offered.has(k.version)) continue;
        requireGrantSigned(p.kind, p.target_id, k.version, k, user, user);
        if (spaceKind) q.insertSpaceKey.run(p.target_id, k.version, user.id, k.wrapped, user.id, k.sig, k.prev, k.proof, at);
        else q.insertRoomKey.run(p.target_id, k.version, user.id, null, k.wrapped, user.id, k.sig, k.prev, k.proof, at);
        putHeld(p.kind, p.target_id, k.version, user, k.held);
      }
      q.addInviteUse.run(p.kind, p.target_id, user.id, spaceKind ? space.key_version : room.key_version, JSON.stringify(p.pass), JSON.stringify({ publicKey: user.public_key, signPublicKey: user.sign_public_key, sig: b.use }), at);
    }
    if (passes.length) keysChanged([...audience(room.id)].filter((id) => id !== user.id), 'room', room.id); // 켜져 있는 구성원의 앱이 새 사람을 확인해 둬요
    return result;
  }
  // 링크를 만든 사람의 앱이 올린 묶음을 보관합니다. 서명은 만든 사람의 것이고, 링크의 비밀값으로도 서명돼 있어야 해요. 워크스페이스 것은 밖 사람에게 만든 링크에만 둬요.
  function putInvitePasses(linkId, room, space, email, list, user) {
    const target = q.userByEmail.get(email), outside = !space.is_default && !(target && inSpace(space.id, target.id)) && !!q.spaceMember.get(space.id, user.id)?.is_admin;
    if (!Array.isArray(list) || unverified(user)) return;
    for (const kind of ['room', 'space']) {
      const p = list.find((x) => x?.kind === kind), targetId = kind === 'space' ? space.id : room.id;
      if (!p || (kind === 'space' && !outside)) continue;
      const pass = { version: p.version, top: p.top, expiresAt: p.expiresAt, linkKey: p.linkKey, boxKey: p.boxKey, by: user.id, publicKey: user.public_key, signPublicKey: user.sign_public_key, sig: p.sig, linkSig: p.linkSig };
      const text = invitePassText({ serverId: deletionServerId, kind, targetId, ...pass });
      if (![p.version, p.top, p.expiresAt].every((v) => Number.isSafeInteger(v) && v > 0) || p.version > (kind === 'space' ? space : room).key_version || p.top < p.version || p.top > (kind === 'space' ? space : room).key_version + 1 || ![p.linkKey, p.boxKey].every((v) => PUBLIC_KEY_RE.test(String(v ?? '')))
        || typeof p.known !== 'string' || p.known.length > INVITE_KNOWN_MAX || ![p.sig, p.linkSig].every((v) => SIGNATURE_RE.test(String(v ?? '')))
        || !signedBy(user.sign_public_key, text, p.sig) || !signedBy(p.linkKey, inviteMadeText(text, p.known), p.linkSig)) throw badKeys();
      q.addInvitePass.run(linkId, kind, targetId, (kind === 'space' ? space : room).key_version, JSON.stringify(pass), p.known); // 만든 사람이 지금 번호를 아직 못 받았으면 초대의 번호(p.version)가 더 낮아요
      putInviteKeys({ ...q.invitePass.get(linkId, kind, isoAt(clock())), pass }, keyList(p.keys, 'version'), user);
    }
  }
  // 링크의 잠금 쌍으로 잠근 열쇠 줄. 사람에게 건네는 줄과 같은 규칙이에요(올린 사람이 그 번호를 받은 적이 있어야 하고, 그 사람의 서명이어야 함). 이미 있는 번호는 바꾸지 않아요.
  function putInviteKeys(p, keys, user) {
    const at = now();
    let added = 0;
    for (const k of keys) {
      if (k.version > (p.kind === 'space' ? spaceKeyVersion : roomKeyVersion)(p.target_id)) throw badKeys('errors.bad_keys_3');
      if (k.version < inviteFrom(p, p.history_visible) || !(p.kind === 'space' ? q.spaceKeyRow : q.roomKeyRow).get(p.target_id, k.version, user.id)) continue;
      requireGrantSigned(p.kind, p.target_id, k.version, k, { id: p.pass.by, public_key: p.pass.boxKey }, user);
      added += Number(q.addInviteKey.run(p.link_id, p.kind, k.version, k.wrapped, user.id, k.sig, k.prev, k.proof, at).changes);
      putHeld(p.kind, p.target_id, k.version, user, k.held);
    }
    return added;
  }
  // 저장해 둔 안내 줄과 질문에는 그때의 이름이 재료로 적혀 있어요(accountLeftovers.js withoutNames 와 같은 자리). 그 뒤에 이름을 비공개로 바꾼 사람의
  // 이름이 새지 않게, 내보낼 때마다 그 방에서 지금 보이는 이름으로 바꿔요. 삭제된 계정은 지울 때 정리한 그대로 둬요.
  const shownNameOf = (userId, roomId) => nameAt(companyRoom(roomId), userId, q.shownName.get(userId)?.name || '');
  function rowMessage(stored) {
    const company = companyRoom(stored.room_id);
    const row = !company ? stored : { ...stored, author_name: nameAt(company, stored.author_id, stored.author_name),
      ...(stored.target_name ? { target_name: nameAt(company, stored.target_user_id, stored.target_name) } : {}) };
    const withShownName = (person, id) => {
      const u = person?.name && Number.isSafeInteger(person[id]) ? q.shownName.get(person[id]) : null;
      if (!u || u.status === 'deleted') return person;
      const name = nameAt(company, person[id], u.name);
      return name !== person.name ? { ...person, name } : person;
    };
    const { people, ...rest } = storedMessage(row);
    const m = people ? { ...rest, ...namesIn(company, people) } : rest;
    if (m.deleted) return m;
    if (m.kind === 'question') return Array.isArray(m.meta.targets) ? { ...m, meta: { ...m.meta, targets: m.meta.targets.map((t) => withShownName(t, 'userId')) } } : m;
    if (m.kind !== 'system') return m;
    const { meta } = m;
    switch (meta.event) {
      case 'service_bot': {
        const next = { ...meta, owner: withShownName(meta.owner, 'id') };
        return next.owner === meta.owner ? m : { ...m, meta: next, body: serviceBotNote(next).text };
      }
      case 'member_removed': return { ...m, meta: { ...meta, by: withShownName(meta.by, 'id') } };
      case 'stage': return meta.from?.owner ? { ...m, meta: { ...meta, from: { ...meta.from, owner: withShownName(meta.from.owner, 'id') } } } : m;
      case 'stage_assign': return meta.previous ? { ...m, meta: { ...meta, previous: withShownName(meta.previous, 'id') } } : m;
      case 'bot_chain_stop': return row.author_name ? { ...m, body: botChainStopText(row.author_name, meta.reason === 'repeat') } : m;
      default: return m;
    }
  }
  function decisionOut(d, viewerId) {
    // body: 판정한 사람의 앱이 잠근 제목·메모(서버가 닫은 요청은 비어 있음)
    if (!d) return null;
    // 판정 종류는 판정 글이 아니라 LEFT JOIN 한 원 요청의 공개 메타데이터에서만 가져옵니다.
    // 요청이 오래돼 없거나 삭제됐다면 종류를 추측해 붙이지 않아 옛 클라이언트의 기본값을 유지합니다.
    const decisionKind = d.request_decision_kind;
    const concealed = viewerId && q.hasBlock.get(viewerId, d.decided_by);
    return { id: d.id, roomId: d.room_id, requestId: d.request_id, body: concealed ? '' : d.body, keyVersion: concealed ? 0 : d.key_version,
      outcome: d.outcome, decidedBy: d.decided_by, decidedByName: nameAt(companyRoom(d.room_id), d.decided_by, d.decided_by_name), createdAt: d.created_at, ...(decisionKind ? { decisionKind } : {}),
      ...(d.people && !concealed ? namesIn(companyRoom(d.room_id), JSON.parse(d.people)) : {}),
      ...(d.answer_edited ? { answerEdited: true } : {}) };
  }
  function outdatedBasis(meta, postedAt, question) {
    if (!question?.needsDecision) return false;
    if (Number.isSafeInteger(meta.questionRev)) return question.bodyRev !== meta.questionRev;
    // 판 번호가 없는 기존 기록은 게시 이후 수정된 시각이 남아 있을 때만 구분합니다.
    return !!question.editedAt && !!postedAt && (meta.direct ? question.editedAt > postedAt : question.editedAt >= postedAt);
  }
  function requestOutdated(row, meta = JSON.parse(row.meta || '{}')) {
    return !!meta.questionId && outdatedBasis(meta, row.created_at, q.questionStamp.get(meta.questionId, row.room_id));
  }
  function withDecision(m) {
    if (m.kind !== 'decision_request' && m.kind !== 'ai_draft' && !(m.kind === 'chat' && m.meta.direct)) return m;
    const questionId = m.kind === 'ai_draft' ? m.parentId : m.meta.questionId;
    const outdated = questionId && outdatedBasis(m.meta, m.createdAt, q.questionStamp.get(questionId, m.roomId));
    if (outdated) m = { ...m, meta: { ...m.meta, outdatedQuestion: true } };
    return m.kind === 'decision_request' ? { ...m, decision: decisionOut(q.decisionByRequest.get(m.id)) } : m;
  }
  function concealMessage(m) {
    return { id: m.id, roomId: m.roomId, threadId: m.threadId, authorId: m.authorId, bodyRev: m.bodyRev,
      createdAt: m.createdAt, deleted: m.deleted, kind: m.kind, body: '', meta: {}, reactions: [],
      thread: m.thread, blockedByViewer: true, concealed: true };
  }
  // 메시지에 반응과 스레드 요약(댓글 수·마지막 시각·참여자)을 붙입니다. userId 를 주면 그 사람의 안 읽은 댓글 수도 넣습니다.
  function decorate(list, userId) {
    if (!list.length) return list;
    const ids = JSON.stringify(list.map((m) => m.id));
    const company = companyRoom(list[0].roomId);
    const reactions = new Map();
    for (const r of q.reactionsOf.all(ids)) {
      const byEmoji = reactions.get(r.message_id) || reactions.set(r.message_id, new Map()).get(r.message_id);
      (byEmoji.get(r.emoji) || byEmoji.set(r.emoji, []).get(r.emoji)).push({ id: r.user_id, name: nameAt(company, r.user_id, r.name) });
    }
    const votes = new Map(); // 투표 글 → 선택지 → 고른 사람
    if (list.some((m) => m.meta?.poll)) for (const v of q.pollVotesOf.all(ids)) {
      const byChoice = votes.get(v.message_id) || votes.set(v.message_id, new Map()).get(v.message_id);
      (byChoice.get(v.choice) || byChoice.set(v.choice, []).get(v.choice)).push({ id: v.user_id, name: nameAt(company, v.user_id, v.name) });
    }
    // 게임 카드: 공개 상태(글자 없음)를 붙입니다. 사람별 비밀은 여기 넣지 않습니다(글 이벤트는 방 구성원 모두에게 같은 내용으로 감).
    const gameOuts = list.some((m) => m.meta?.game) ? games.outsFor(list.map((m) => m.id)) : null;
    const ends = list.some((m) => m.meta?.svcBot?.run) ? svc.cardEnds(list) : null; // 끝난 서비스 봇 실행: 카드 글이 '일하는 중'으로 남았어도 앱이 끝난 것으로 그려요
    const calls = list.some((m) => m.meta?.svcMentions) ? svc.callLines(list) : null; // 부른 서비스 봇의 일이 카드 없이 기다리거나 끝났으면 부른 글 아래에 그 줄을 그려요
    const stats = new Map(q.threadStats.all(ids, userId ?? 0).map((t) => [t.thread_id, t]));
    const authors = new Map();
    if (stats.size) for (const a of q.threadAuthors.all(ids, userId ?? 0)) (authors.get(a.thread_id) || authors.set(a.thread_id, []).get(a.thread_id)).push(a.author_id);
    const unread = userId && stats.size ? threadUnreadOf(list.filter((m) => stats.has(m.id)), authors, userId) : new Map();
    const blocks = userId && !isDm(q.room.get(list[0].roomId)) ? new Set(q.blockIds.all(userId).map((row) => row.userId)) : null;
    const questionDecisions = new Map();
    if (userId) {
      for (const m of list) {
        if (m.kind === 'question' && !m.deleted && m.meta?.needsDecision) questionDecisions.set(m.id, { records: new Map(), stamp: { bodyRev: m.bodyRev, editedAt: m.editedAt, needsDecision: true } });
      }
    }
    if (questionDecisions.size) {
      const roomId = list[0].roomId;
      const floor = floorOf(roomId, userId);
      for (const row of q.questionDecisionRows.all(roomId, JSON.stringify([...questionDecisions.keys()]))) {
        if (!canRead(row, userId, floor)) continue;
        const meta = JSON.parse(row.meta);
        const { records, stamp } = questionDecisions.get(row.question_id);
        records.set(row.target_user_id, {
          requestId: row.id, targetUserId: row.target_user_id, outcome: row.outcome,
          ...(meta.direct && !Number.isSafeInteger(meta.questionRev) ? {direct:true, createdAt:row.created_at} : {}),
          ...(Number.isSafeInteger(meta.questionRev) ? { questionRev: meta.questionRev } : {}),
          ...(outdatedBasis(meta, row.created_at, stamp) ? { outdatedQuestion: true } : {}),
        });
      }
    }
    return list.map((m) => {
      const out = { ...m, reactions: m.deleted ? [] : [...(reactions.get(m.id) || [])].map(([emoji, users]) => ({ emoji, users })), thread: null };
      if (m.decision && blocks?.has(m.decision.decidedBy)) out.decision = { ...m.decision, body: '', keyVersion: 0 };
      if (m.meta?.poll) {
        // 저장된 마감 시각으로 계산하므로 앱·서버를 꺼 두어도 마감이 밀리지 않습니다.
        if (!m.meta.poll.closedAt && pollIsClosed(m.meta.poll)) out.meta = { ...m.meta, poll: { ...m.meta.poll, closedAt: m.meta.poll.closesAt } };
        out.poll = { votes: m.deleted ? [] : [...(votes.get(m.id) || [])].sort(([a], [b]) => a - b).map(([choice, users]) => ({ choice, users })) };
      }
      if (m.meta?.game) out.game = gameOuts.get(m.id) || null;
      // 채팅방 봇 글(roomBot.js): 저장한 사람 번호에 지금 이름을 붙여요(지운 계정은 "삭제된 계정")
      if (m.kind === 'system' && m.meta?.event === 'room_bot' && Array.isArray(m.meta.roomBot?.people)) {
        out.meta = { ...m.meta, roomBot: { ...m.meta.roomBot, people: m.meta.roomBot.people.map((id) => ({ id, name: nameAt(company, id, q.shownName.get(id)?.name || '') })) } };
      }
      const end = !m.deleted && ends?.get(m.meta?.svcBot?.run);
      if (end) out.meta = { ...m.meta, svcBot: { ...m.meta.svcBot, end } };
      if (calls?.has(m.id)) out.meta = { ...m.meta, svcCalls: calls.get(m.id) };
      if (questionDecisions.has(m.id)) out.questionDecisions = [...questionDecisions.get(m.id).records.values()];
      const t = stats.get(m.id);
      if (t) {
        out.thread = { count: t.n, lastId: t.last_id, lastAt: t.last_at, participants: authors.get(m.id) || [] };
        if (userId) out.thread.unread = unread.get(m.id) || 0;
      }
      // 시도 표(G2)는 보는 사람이 글쓴이(봇 주인)일 때만
      if (userId && m.authorIsAi && m.authorId === userId && m.meta?.botHandoff) {
        const token = handoffTokenOf(m.id);
        if (token) out.meta = { ...out.meta, botHandoff: { ...out.meta.botHandoff, token } };
      }
      return m.kind !== 'system' && blocks?.has(m.authorId) ? concealMessage(out) : out;
    });
  }
  /** 넘기기 카드에 적힌 시도 표(3b 검토 F2·G2). 글쓴이에게만 붙여 보내요. */
  function handoffTokenOf(messageId) {
    const row = q.message.get(messageId);
    if (!row || row.deleted) return '';
    const t = JSON.parse(row.meta || '{}').botHandoff?.token;
    return typeof t === 'string' ? t : '';
  }
  // 스레드에서 이 사람이 안 읽은 댓글 수(원글 번호 → 수). 원글을 썼거나 댓글을 단 사람은 모든 새 댓글을, 그 밖의 사람은 자기를 부른 댓글만 셉니다.
  // 방의 구성원이 아니면 0 입니다. 원글마다 SQL 을 부르지 않고 방마다 구성원 줄 하나, 스레드 읽음 한 번, 셈 한 번으로 묶어요(THREAD_UNREAD_SQL).
  function threadUnreadOf(roots, authors, userId) {
    const out = new Map();
    const byRoom = new Map();
    for (const m of roots) (byRoom.get(m.roomId) || byRoom.set(m.roomId, []).get(m.roomId)).push(m);
    for (const [roomId, list] of byRoom) {
      const me = q.member.get(roomId, userId);
      if (!me) continue;
      const reads = new Map(q.threadReadsOf.all(userId, JSON.stringify(list.map((m) => m.id))).map((r) => [r.thread_id, r.last_read_id]));
      const want = list.map((m) => [m.id, Math.max(reads.get(m.id) || 0, me.thread_floor || 0), m.authorId === userId || (authors.get(m.id) || []).includes(userId) ? 1 : 0]);
      for (const r of q.threadUnreadMany.all(JSON.stringify(want), userId)) out.set(r.thread_id, r.n);
    }
    return out;
  }
  // 스레드 줄({ roomId, threadId, … })에 원글(root, 잠긴 그대로)을 붙여요. 지금 볼 수 없는 방의 줄은 빼요.
  function withRoots(list, userId) {
    const seeRoom = new Map(); // 방마다 한 번만 확인해요(스레드 여럿이 몇 방에 모여 있음)
    const rows = list.filter((t) => seeRoom.get(t.roomId) ?? seeRoom.set(t.roomId, canSeeRoom(t.roomId, userId)).get(t.roomId));
    // decorate 는 한 방의 글들을 한 번에 붙이는 함수라(차단·방 종류가 방마다 다름) 방별로 모아 한 번씩만 불러요(스레드마다 부르지 않게).
    // 원글도 한 번에 읽어요(스레드마다 q.message 를 부르지 않게).
    const rootRows = new Map(q.messagesByIds.all(JSON.stringify(rows.map((t) => t.threadId))).map((m) => [m.id, m]));
    const roots = new Map();
    const byRoom = new Map();
    for (const t of rows) {
      const m = withDecision(rowMessage(rootRows.get(t.threadId)));
      (byRoom.get(m.roomId) || byRoom.set(m.roomId, []).get(m.roomId)).push(m);
    }
    for (const list of byRoom.values()) for (const m of decorate(list, userId)) roots.set(m.id, m);
    return rows.map((t) => ({ ...t, root: withBotAlias(roots.get(t.threadId)) }));
  }
  function messageOut(id, userId) {
    return decorate([withDecision(rowMessage(q.message.get(id)))], userId)[0];
  }
  const peopleIn = (meta) => { try { return JSON.parse(meta || '{}').people; } catch { return null; } };
  function pinSvcName(p) {
    if (!p.author_is_ai) return {};
    let name = '';
    try { name = JSON.parse(p.message_meta || '{}')?.svcBot?.name; } catch {}
    return typeof name === 'string' && name.trim() ? { svcName: name.trim().slice(0, 40) } : {};
  }
  // 모두를 부른 글인지(앱이 공지 글의 "@전체"에 색을 칠할지 봄, app/src/lib/mentions.js showsMentionAll)
  function pinMentionAll(p) {
    let meta = null;
    try { meta = JSON.parse(p.message_meta || '{}'); } catch {}
    return { ...(meta?.mentionAll === true ? { mentionAll: true } : {}), ...(meta?.fromThread != null ? { fromThread: meta.fromThread } : {}) };
  }
  function pinsOut(roomId, floor, userId) {
    const company = companyRoom(roomId);
    // 미리보기 글은 앱이 풀어서 만듭니다(서버는 잠긴 글을 그대로 줍니다). floor: 보는 사람이 받을 수 있는 글의 시작점.
    return q.pins.all(roomId, floor).filter((p) => !p.author_id || !q.hasBlock.get(userId, p.author_id)).map((p) => ({
      messageId: p.message_id, roomId, kind: p.kind, authorId: p.author_id, authorName: nameAt(company, p.author_id, p.author_name), authorIsAi: !!p.author_is_ai, body: p.body, keyVersion: p.key_version,
      ...namesIn(company, peopleIn(p.message_meta)),
      ...pinSvcName(p), // 서비스 봇 글이면 봇 이름(고정 글 줄이 "○○님의 봇"으로 보이지 않게)
      ...pinMentionAll(p),
      createdAt: p.message_at, pinnedBy: p.pinned_by, pinnedByName: nameAt(company, p.pinned_by, p.pinned_by_name), pinnedAt: p.created_at,
    }));
  }
  // 반응·고정·댓글을 달 수 있는 글인지 확인하고 돌려줍니다.
  function targetMessage(roomId, messageId, userId) {
    const m = q.message.get(Number(messageId));
    if (!m || m.room_id !== roomId || !canRead(m, userId)) throw new HttpError(404, 'no_message', 'errors.no_message');
    if (m.deleted) throw new HttpError(409, 'deleted', 'errors.deleted');
    if (!THREAD_KINDS.includes(m.kind)) throw new HttpError(400, 'bad_message', 'errors.bad_message');
    return m;
  }
  // ---------- 작업 흐름: 할 일과 단계 넘기기 (docs/flow-design.md)
  // body: 올린 사람(createdBy)의 앱이 잠근 제목·메모. 앱이 잠긴 내용 안에 적힌 잠근 사람(by)·맡은 사람(owner, 없으면 by)과 견줍니다.
  // createdBy 는 예전 행(열이 생기기 전)이면 맡은 사람입니다.
  function addRoomTasks(room, user, b) {
    const roomId = room.id;
    requireMember(roomId, user.id);
    requireFlowRoom(room, 'errors.dm_room_7');
    requireWritable(roomId);
    requireStageVisit(room, b);
    hit(`task:${user.id}`, 120, 'errors.too_fast_6');
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > TASKS_PER_POST) throw new HttpError(400, 'bad_items', 'errors.bad_items', undefined, { tasksPerPost: TASKS_PER_POST });
    requireDiskSpace();
    const stages = stagesOf(room);
    const adding = new Map(); // 단계 → 이번에 더하는 수
    const owners = []; // 할 일마다 맡을 사람
    for (const it of b.items) {
      if (!it || typeof it !== 'object' || typeof it.stageId !== 'string' || !stages.some((s) => s.id === it.stageId)) throw new HttpError(400, 'bad_stage', 'errors.bad_stage');
      sealedValue(it.body, SEALED_TASK_MAX);
      adding.set(it.stageId, (adding.get(it.stageId) || 0) + 1);
      // 나눠 맡기: 다른 사람에게 맡기는 할 일은 지금 단계에서, 같은 역할의 구성원에게, 그 역할을 맡은 사람(아직 아무도 맡지 않았으면 나)만 올립니다.
      if (it.ownerId === undefined || it.ownerId === null || it.ownerId === user.id) { owners.push(user.id); continue; }
      if (!Number.isSafeInteger(it.ownerId) || it.stageId !== room.stage) throw new HttpError(400, 'bad_owner', 'errors.bad_owner');
      const g = sameRoleGroup(room, user.id, it.ownerId);
      if (g.claimer !== null && g.claimer !== user.id) throw new HttpError(403, 'not_claimer', 'errors.not_claimer');
      requireFlowApp(it.ownerId);
      owners.push(it.ownerId);
    }
    const keyVersion = currentKey(roomId, b.keyVersion);
    const tops = new Map();
    for (const [stageId, n] of adding) {
      const cur = q.stageTasks.get(roomId, stageId);
      if (cur.n + n > TASKS_PER_STAGE) throw new HttpError(400, 'too_many_tasks', 'errors.too_many_tasks', undefined, { tasksPerStage: TASKS_PER_STAGE });
      tops.set(stageId, cur.top);
    }
    const t = now();
    const assigned = [];
    b.items.forEach((it, i) => {
      tops.set(it.stageId, tops.get(it.stageId) + 1);
      // 지금 단계에 올린 할 일에는 이번 방문 번호를 적습니다(다시 들어온 단계에서 예전 할 일과 구분).
      const r = q.insertTask.run(roomId, it.stageId, owners[i], it.body, keyVersion, it.byAi ? 1 : 0, tops.get(it.stageId), t, t, it.stageId === room.stage ? room.stage_seq || 0 : 0, user.id);
      if (owners[i] !== user.id) assigned.push([owners[i], Number(r.lastInsertRowid)]);
    });
    // 할 일을 올린 단계에 남겨 둔 내 "할 일 없음" 표시는 지웁니다.
    let cleared = 0;
    for (const stageId of adding.keys()) cleared += q.deletePass.run(roomId, stageId, user.id).changes;
    if (cleared) passesChanged(roomId);
    const out = tasksChanged(roomId);
    for (const [to, taskId] of assigned) notifyAssigned(room, user, to, taskId);
    return out;
  }
  // 복호화한 본문은 Mac에 둡니다. 서버는 질문·답의 번호와 판만 비교합니다.
  function answerVersion(roomId, userId, questionIds) {
    const hash = crypto.createHash('sha256');
    const floor = floorOf(roomId, userId);
    for (const id of [...new Set(questionIds)].sort((a,b) => a-b)) {
      const question = q.message.get(id);
      if (question?.room_id !== roomId || question.kind !== 'question' || !canRead(question, userId, floor)) continue;
      hash.update(`q${id}:${question.body_rev}:${question.deleted};`);
      if (question.deleted) continue;
      for (const target of [...new Set(targetIdsOf(question))].sort((a,b) => a-b)) {
        for (const reply of q.answerVersions.iterate(roomId, id, target, floor)) {
          hash.update(`a${reply.id}:${reply.body_rev};`);
        }
      }
    }
    return hash.digest('hex');
  }

  // 두 기기에서 같은 AI 제안을 동시에 승인하는 경우를 막습니다. 앱이 현재 방문의
  // 담당자별 마지막 할 일 번호를 보냈을 때만 검사해, 예전 앱의 요청은 계속 허용합니다.
  function requireCurrentTaskHeads(room, user, items, heads) {
    if (heads === undefined) return;
    if (!heads || typeof heads !== 'object' || Array.isArray(heads)) throw new HttpError(400, 'bad_task_heads', 'errors.bad_task_heads');
    const expectedOwners = new Set(items.map(item => Number.isSafeInteger(item?.ownerId) ? item.ownerId : user.id));
    const supplied = new Map();
    for (const [rawOwner, rawHead] of Object.entries(heads)) {
      const owner = Number(rawOwner);
      if (!Number.isSafeInteger(owner) || owner <= 0 || !Number.isSafeInteger(rawHead) || rawHead < 0) throw new HttpError(400, 'bad_task_heads', 'errors.bad_task_heads');
      supplied.set(owner, rawHead);
    }
    for (const owner of expectedOwners) if (!supplied.has(owner)) throw new HttpError(400, 'bad_task_heads', 'errors.bad_task_heads_2');
    for (const [owner, head] of supplied) {
      if (q.ownerTaskHead.get(room.id, room.stage, room.stage_seq || 0, owner).id !== head) {
        throw new HttpError(409, 'tasks_changed', 'errors.tasks_changed');
      }
    }
  }

  function tasksOut(roomId) {
    const company = companyRoom(roomId);
    return q.tasks.all(roomId).map((t) => ({
      id: t.id, roomId, stageId: t.stage_id, ownerId: t.owner_id, ownerName: nameAt(company, t.owner_id, t.owner_name), createdBy: t.created_by ?? t.owner_id, body: t.body, keyVersion: t.key_version,
      status: t.status, byAi: !!t.by_ai, questionId: t.question_id ?? null, order: t.sort, createdAt: t.created_at, updatedAt: t.updated_at, doneAt: t.done_at ?? null, stageSeq: t.stage_seq || 0, revision: Number.isSafeInteger(t.revision) ? t.revision : 0,
      ownerAt: t.owner_at || t.created_at,
    }));
  }
  function tasksChanged(roomId) {
    const tasks = tasksOut(roomId);
    broadcastRoom(roomId, 'tasks.changed', tasks);
    return { tasks };
  }
  // 한 단계의 할 일을 모두 다른 단계의 끝으로 옮기고 옮긴 수를 돌려줍니다(부르는 쪽이 tasksChanged 로 알림).
  function moveStageTasks(roomId, fromId, toId) {
    const room = q.room.get(roomId);
    return q.moveStageTasks.run(roomId, fromId, toId, q.stageTasks.get(roomId, toId).top, room.stage === toId ? 1 : 0, room.stage_seq || 0).changes;
  }
  // 나눠 맡기·맡기 바꾸기(docs/flow-design.md 3절 "맡기"): 지금 단계에서 같은 역할의 응답할 사람끼리만 할 일을 주고받습니다.
  // 요청한 사람이 든 같은 역할 묶음(둘 이상)을 돌려주고, 아니면 거절합니다.
  function sameRoleGroup(room, userId, targetId) {
    const stage = stagesOf(room).find((s) => s.id === room.stage);
    const list = stagesOf(room);
    const g = stage ? claimOf({ stage, members: flowMembers(room.id), tasks: flowTasks(room.id), stageSeq: room.stage_seq || 0, userId, last: list[list.length - 1]?.id === stage.id }) : null;
    if (!g || !g.ids.includes(targetId)) throw new HttpError(403, 'bad_owner', 'errors.bad_owner_2');
    return g;
  }
  // 예전 앱(접속해 있지만 작업 흐름을 지원하지 않음)은 분담 요청을 풀지 못해 승인·거절을 할 수 없습니다.
  function requireFlowApp(targetId) {
    if (macOnline(targetId) && !flowAppOf(targetId)) throw new HttpError(409, 'old_app', 'errors.old_app');
  }
  // 할 일을 맡겼다고 맡은 사람에게 알립니다(제목은 싣지 않음. 받은 앱이 그 할 일을 풀어 채웁니다).
  function notifyAssigned(room, user, targetId, taskId) {
    if (targetId === user.id || q.pref.get(targetId, room.id)?.muted) return;
    notifyUser(targetId, 'assign', { roomId: room.id, roomTitle: notifyTitle(room), taskId, from: nameInRoom(room.id, user) });
  }
  // 할 일과 단계 넘기기는 진행 단계가 있는 방(기능 개발)에서만 씁니다.
  function requireStageVisit(room, { expectedStageId, expectedStageSeq }) {
    if ((expectedStageId !== undefined && expectedStageId !== room.stage) ||
        (expectedStageSeq !== undefined && expectedStageSeq !== (room.stage_seq || 0))) {
      throw new HttpError(409, 'stage_changed', 'errors.stage_changed', { stage: room.stage });
    }
  }
  function requireFlowRoom(room, message) {
    requireNotDm(room, message);
    if (room.kind !== 'feature' || !room.stage) throw new HttpError(400, 'no_stages', 'errors.no_stages');
  }
  // 단계 담당자를 구할 때 쓰는 구성원 목록(앱이 방을 읽은 응답의 members 로 구하는 것과 같은 값)
  const flowMembers = (roomId) => q.members.all(roomId).map((m) => ({ userId: m.user_id, role: m.role, disabled: m.user_status !== 'active', ai: m.ai, agent: m.agent || null, aiStatus: m.ai_status, flow: flowOf(m.user_id, roomId)?.flow || '', online: macOnline(m.user_id), flowApp: flowAppOf(m.user_id), flowAuto: flowAutoOf(m.user_id, roomId) }));
  // 넘기기 조건을 볼 때 쓰는 방의 모양(앱이 방을 읽은 응답으로 보는 것과 같은 값)
  // guide: 흐름을 시작할 바탕(AI 지침이나 참고 링크)이 있는지
  const flowRoom = (room) => ({ stage: room.stage, stages: stagesOf(room), stageSeq: room.stage_seq || 0, stageAt: room.stage_at, archived: !!room.archived, guide: !!room.ai_guide || !!room.link, createdAt: room.created_at });
  const flowTasks = (roomId) => q.tasks.all(roomId).map((t) => ({ id: t.id, stageId: t.stage_id, ownerId: t.owner_id, createdBy: t.created_by ?? t.owner_id, createdAt: t.created_at, status: t.status, stageSeq: t.stage_seq || 0, doneAt: t.done_at, updatedAt: t.updated_at }));
  const flowPasses = (roomId) => q.passes.all(roomId).map((p) => ({ stageId: p.stage_id, userId: p.user_id, stageSeq: p.stage_seq || 0, byAi: !!p.by_ai, createdAt: p.created_at }));
  // 방을 나가거나 공간에서 빠진 사람의 끝나지 않은 할 일은 "안 함"으로 바꿉니다(아무도 끝낼 수 없는 할 일이 단계를 막지 않게).
  function dropTasksOf(roomId, userId) {
    if (q.dropTasksOf.run(now(), roomId, userId).changes) tasksChanged(roomId);
    if (q.deletePassesOf.run(roomId, userId).changes) passesChanged(roomId); // 나간 사람의 "할 일 없음" 표시도 지웁니다.
    if (q.deleteDirectionAnswersOf.run(roomId, userId).changes) directionChanged(roomId); // 나간 사람이 방향에 한 답도 지웁니다.
  }
  // "이 단계에서 할 일 없음" 표시. body: 표시한 사람의 앱이 잠근 이유 한 줄. 지난 단계의 표시도 기록으로 남습니다.
  // 구성원별 답: 지금 판뿐 아니라 지난 판의 답도 내보냅니다(한 사람당 최근 DIRECTION_ANSWER_REVS 판, 새 판이 먼저). 바뀌지 않은 줄은
  // 예전 판의 동의를 앱이 줄의 since 로 이어 셉니다. rows 는 평문 값(줄 번호별 agree·change·object), note 는 방 열쇠로 잠긴 말입니다.
  function directionAnswersOut(roomId) {
    const rev = q.room.get(roomId)?.direction_rev || 0;
    if (!rev) return [];
    return q.directionAnswers.all(roomId, rev, DIRECTION_ANSWER_REVS).map((a) => ({ userId: a.user_id, rev: a.rev, rows: JSON.parse(a.rows), note: a.note, noteKey: a.note_key, at: a.at }));
  }
  // 앱의 latestAnswers 와 같은 규칙: 단계마다 사람별로 지금 판 이하의 가장 최근 답을 셉니다(바뀌지 않은 줄의 앞 판 동의를 잇기 위해서예요.
  // 서버는 잠긴 줄의 since 를 몰라, 바뀐 줄의 다시 동의 요구는 보내는 앱의 agreedNow 가 맡습니다).
  // 지금 판에 change·object 가 하나라도 있으면 아니고, 지금 판에 동의가 하나도 없어도 아닙니다(동의 없는 답으로 줄을 남기지 않게).
  function directionAllAgreed(room, rev) {
    const latest = new Map(); // 단계 → { 사람 → { rev, value } }
    let fresh = false;
    for (const a of q.directionAnswers.all(room.id, rev, DIRECTION_ANSWER_REVS)) {
      for (const [stageId, v] of Object.entries(JSON.parse(a.rows))) {
        if (a.rev === rev) {
          if (v !== 'agree') return false;
          fresh = true;
        }
        const by = latest.get(stageId) || latest.set(stageId, new Map()).get(stageId);
        const prev = by.get(a.user_id);
        if (!prev || a.rev >= prev.rev) by.set(a.user_id, { rev: a.rev, value: v });
      }
    }
    if (!fresh) return false;
    const stages = stagesOf(room);
    const members = flowMembers(room.id);
    let named = 0;
    for (const [stageId, by] of latest) {
      const at = stages.findIndex((s) => s.id === stageId);
      if (at < 0) continue;
      const last = at === stages.length - 1;
      const agreed = new Set([...by].filter(([, x]) => x.value === 'agree').map(([id]) => id));
      if (!agreed.size) continue; // 지난 판의 반대·바꿈만 남은 단계는 세지 않아요(바뀐 줄인지 서버는 모름)
      // 앱의 rowNeed 와 같은 규칙: 담당자가 있는 단계만 담당자 모두의 동의를 봅니다. 담당이 없는 단계의 정할 사람은 잠긴 방향 본문에만 있어,
      // 서버는 그 단계에 누군가 동의했는지만 봅니다(누가 정하는지는 보내는 앱의 agreedNow 가 압니다).
      const need = stageMode(stages[at], members, last) === 'assigned' ? stageResponders(stages[at], members, last) : [];
      if (!need.every((id) => agreed.has(id))) return false;
      named += 1;
    }
    return named > 0;
  }
  function assignmentChanged(roomId) {
    const room = roomOut(q.room.get(roomId));
    broadcastRoom(roomId, 'room.changed', room);
    return { room };
  }
  function directionChanged(roomId) {
    const room = q.room.get(roomId);
    const answers = directionAnswersOut(roomId);
    const out = roomOut(room);
    // 이벤트에는 방향 필드와 답만 싣습니다(방 전체를 다시 보내지 않음). 앱은 받은 필드만 기존 방 상태에 합칩니다.
    // 이름이 예전 direction.changed(방 전체를 실음)와 다른 것은, 옛 앱이 일부 필드만 든 방 객체로 방 상태를 통째로 바꾸지 않게 하려는 거예요.
    const { direction, directionKey, directionRev, directionBy, directionAt } = out;
    broadcastRoom(roomId, 'direction.updated', { room: { id: roomId, direction, directionKey, directionRev, directionBy, directionAt }, answers });
    return { room: out, answers };
  }
  function passesOut(roomId) {
    const company = companyRoom(roomId);
    return q.passes.all(roomId).map((p) => ({ roomId, stageId: p.stage_id, stageSeq: p.stage_seq || 0, userId: p.user_id, userName: nameAt(company, p.user_id, p.user_name), body: p.body, keyVersion: p.key_version, byAi: !!p.by_ai, createdAt: p.created_at }));
  }
  function passesChanged(roomId) {
    const passes = passesOut(roomId);
    broadcastRoom(roomId, 'passes.changed', passes);
    return { passes };
  }
  // 진행 단계가 바뀐 것을 방에 한 줄 남기고(서버가 만드는 안내 글: 평문, 단계 이름은 서버가 아는 값), 새 단계의 담당자에게 "내 차례"를 알립니다.
  const TURN_GAP_MS = 2 * 60e3;
  const turnSent = new Map(); // "방:사람" → 마지막으로 "내 차례"를 알린 때
  // 지목받은 사람이 담당자 지정을 거절하면 채널에 한 줄을 남겨요(지목한 사람과 구성원이 알고 다시 정할 수 있게).
  // 알림은 따로 보내지 않아요. 옛 앱은 모르는 줄이라 저장된 본문을 그대로 보여 줘요.
  function stageDeclined(roomId, user, stage, byId) {
    const meta = { event: 'stage_assign', action: 'declined', stage: { id: stage.id, label: stage.label }, by: user.id, ...(byId ? { from: byId } : {}) };
    const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, stageDeclinedText(stage.label), 0, JSON.stringify(meta), now(), null);
    broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
  }
  // 지목받은 사람이 담당자를 맡으면 채널에 한 줄을 남겨요(지목한 사람이 패널을 열지 않아도 알게). 앞 담당자가 따로 있었으면 그 사람도 적어요
  // (담당이 넘어간 것을 앞 담당자가 알게). mode 는 고른 시작 방식(fresh·handoff)이에요.
  function stageAccepted(roomId, user, stage, mode, byId, previousId) {
    const previous = previousId && previousId !== user.id ? q.userById.get(previousId) : null;
    const meta = { event: 'stage_assign', action: 'accepted', mode, stage: { id: stage.id, label: stage.label }, by: user.id,
      ...(byId && byId !== user.id ? { from: byId } : {}), ...(previous ? { previous: { id: previous.id, name: previous.name } } : {}) };
    const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, stageAcceptedText(stage.label), 0, JSON.stringify(meta), now(), null);
    broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
  }
  // 담당자를 정하는 요청에서 스스로 맡는 시작 방식('fresh'|'handoff', 없으면 '')
  function takeOf(b, user) {
    if (b.take === undefined) return '';
    if (b.targetId !== user.id || !['fresh', 'handoff'].includes(b.take)) throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
    return b.take;
  }
  // 지목받은 사람에게 알림 한 건(Mac 알림·앱 안 알림 줄·폰 알림): 스스로 고른 것과 알림을 끈 채널은 알리지 않아요(내 차례·분담 요청과 같은 규칙).
  // 지목 취소 뒤 같은 사람을 금방 다시 지목해도(번호만 바뀜) 같은 단계 차례에서는 2분에 한 번만 알려요. 단계를 넘기면 차례가 바뀌어 다시 알려요.
  // stageSeq: Mac 을 쓰는 중이라 미룬 폰 알림을 보내기 전에 지목이 아직 남아 있는지 보는 데 써요(nominationOver).
  const nominateSent = new Map(); // "방:단계 차례:단계:사람" → 마지막으로 알린 때
  function notifyNominee(roomId, user, stage, targetId) {
    if (targetId === user.id || q.pref.get(targetId, roomId)?.muted) return;
    const room = q.room.get(roomId);
    const key = `${roomId}:${room.stage_seq || 0}:${stage.id}:${targetId}`;
    if (Date.now() - (nominateSent.get(key) || 0) < TURN_GAP_MS) return;
    if (nominateSent.size > 5000) nominateSent.clear();
    nominateSent.set(key, Date.now());
    notifyUser(targetId, 'stage_nominated', { roomId, roomTitle: notifyTitle(room), stageId: stage.id, stageSeq: room.stage_seq || 0, stageLabel: stage.label, from: nameInRoom(roomId, user) });
  }
  // from.ownerId: 떠나는 단계의 담당자(있었으면). 줄에 적어 두어 그 사람이 자기 담당이 끝난 것을 알고, 끝난 단계에 누가 담당자였는지도 남습니다.
  // nomineeId: 넘기면서 다음 단계 담당자로 지목한 사람. 그 사람에게는 "내 차례" 대신 지목 알림 한 건만 가요(notifyNominee).
  function stageMoved(roomId, user, from, to, nomineeId = null) {
    const room = q.room.get(roomId);
    const owner = from?.ownerId ? q.userById.get(from.ownerId) : null;
    const meta = { event: 'stage', from: from ? { id: from.id, label: from.label, ...(owner ? { owner: { id: owner.id, name: owner.name } } : {}) } : null, to: { id: to.id, label: to.label }, by: user.id };
    const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, stageMovedText(to.label), 0, JSON.stringify(meta), now(), null);
    const messageId = Number(r.lastInsertRowid);
    broadcastMessage(roomId, messageOut(messageId));
    // "내 차례" 알림: 작업 흐름을 켠 방에서, 새 단계에 응답할 사람에게만 보냅니다. AI가 판단하는 단계는 그 방에서 AI를 쓰는 구성원에게만.
    // 알림을 끈 방이면 보내지 않고, 같은 방의 알림은 2분 안에 한 번만 보냅니다(단계를 잇달아 넘겨도 쏟아지지 않게).
    if (!room.flow) return;
    const list = stagesOf(room);
    const members = flowMembers(roomId);
    const last = list.findIndex((s) => s.id === to.id) === list.length - 1;
    const judged = stageMode(to, members, last) === 'judged';
    const turn = stageResponders(to, members, last).filter((id) => !judged || agentOn(members.find((m) => m.userId === id)));
    for (const id of turn) {
      if (id === user.id || id === nomineeId || q.pref.get(id, roomId)?.muted) continue;
      const key = `${roomId}:${to.id}:${id}`; // 단계마다 따로 셉니다(금방 넘어간 다음 단계의 알림이 빠지지 않게)
      if (Date.now() - (turnSent.get(key) || 0) < TURN_GAP_MS) continue;
      if (turnSent.size > 5000) turnSent.clear();
      turnSent.set(key, Date.now());
      notifyUser(id, 'turn', { roomId, roomTitle: notifyTitle(room), messageId, stageId: to.id, stageLabel: to.label, from: nameInRoom(roomId, user) });
    }
  }
  function artifactsOut(roomId) {
    const company = companyRoom(roomId);
    // updatedBy: 잠긴 내용 안에 적힌 올린 사람과 앱이 견줍니다.
    return q.artifacts.all(roomId).map((a) => ({ id: a.id, roomId, body: a.body, keyVersion: a.key_version, status: a.status, updatedBy: a.updated_by, updatedByName: nameAt(company, a.updated_by, a.updated_by_name), updatedAt: a.updated_at }));
  }

  // 메시지 창: 기본은 최신 한 쪽, before 는 그 앞쪽, after 는 그 뒤쪽, around 는 그 메시지 앞뒤를 돌려줍니다.
  // 보는 사람이 방에 들어오기 전의 글은 주지 않습니다(floorOf). 구성원이 아니면 빈 창입니다.
  // limit: 한 쪽의 글 수(1~PAGE, 기본 PAGE). 화면이 작은 기기(모바일)가 작은 쪽으로 받을 때 씁니다.
  // floorAtLeast: 이 번호까지의 글은 주지 않아요(봇이 부른 사람이 읽을 수 있는 글만 받을 때, readerFloor).
  // readableBy 로 받은 사람의 시작점: 그 사람이 이 대화의 구성원이어야 해요(아니면 400). 시작점 값 자체는 돌려주지 않고 거르는 데만 써요.
  // 쉼표로 여러 사람을 주면(봇끼리 부르기 줄기의 사람들, 3.7) 그 가운데 가장 늦은 시작점으로 걸러요(모두가 읽을 수 있는 글만).
  function readerFloor(roomId, raw) {
    const ids = String(raw ?? '').split(',').map(Number);
    if (!ids.length || ids.length > 50 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0 || !stillIn(roomId, id))) throw new HttpError(400, 'bad_reader', 'errors.bad_reader');
    return Math.max(...ids.map((id) => floorOf(roomId, id)));
  }
  function messageWindow(roomId, { before, after, around, limit } = {}, userId, floorAtLeast = 0) {
    const out = (rows) => decorate(rows.map(rowMessage).map(withDecision), userId);
    const floor = Math.max(floorOf(roomId, userId), floorAtLeast);
    const page = Number.isInteger(limit) && limit >= 1 && limit <= PAGE ? limit : PAGE;
    if (around) {
      // 그 글부터 뒤쪽이 절반(올림), 앞쪽이 나머지: 합쳐서 page 를 넘지 않습니다(limit=1 이면 그 글 하나).
      const back = Math.floor(page / 2);
      const ahead = page - back;
      const older = back ? q.messagesPage.all(roomId, around, floor, back + 1) : q.messagesPage.all(roomId, around, floor, 1);
      const newer = q.messagesAfter.all(roomId, around - 1, floor, ahead + 1);
      return { messages: out([...older.slice(0, back).reverse(), ...newer.slice(0, ahead)]), hasMore: older.length > back, hasNewer: newer.length > ahead };
    }
    if (after !== null && after !== undefined) {
      const newer = q.messagesAfter.all(roomId, after, floor, page + 1);
      return { messages: out(newer.slice(0, page)), hasNewer: newer.length > page };
    }
    const rows = q.messagesPage.all(roomId, before || Number.MAX_SAFE_INTEGER, floor, page + 1);
    return { messages: out(rows.slice(0, page).reverse()), hasMore: rows.length > page, hasNewer: false };
  }

  // 다른 사람이 있었던 적: 만든 사람이 아니거나, 다른 구성원(지금), 다른 사람이 쓴 글(들어옴·나감 기록 포함, 지운 글도 셈), 다른 사람이 맡거나 올린 할 일
  function othersEver(room, userId) {
    if (room.created_by !== userId) return true;
    return !!(q.otherMember.get(room.id, userId) || q.otherAuthor.get(room.id, userId) || q.otherTask.get(room.id, userId, userId));
  }

  // dmSpaces: 1:1 대화면 room.dm.spaceIds 를 함께(GET /api/rooms/:id?dmSpaces=1, 방 목록 줄과 같은 값. 매개변수가 없는 응답은 예전 그대로)
  // 구성원이 많은 방의 스냅숏(GET /api/rooms/:id?members=lite, 설계 H5): 1:1 대화·작업 흐름 방이 아니고 MEMBERS_INLINE 명보다 많으면
  // members 를 핵심 구성원(나, 역할이 있거나 봇을 쓰는 사람, 이번 글 창·할 일·기다리는 요청·판정·고정 글에 나오는 사람)으로 줄여요.
  // 나머지는 GET /api/rooms/:id/members 로 받아요(멘션 명단 fields=mention, 구성원 칸 쪽). 흐름 방은 작업 흐름 계산이 구성원 전체를 쓰므로 늘 전체예요.
  const MEMBERS_INLINE = 300;
  const MEMBERS_CORE_MAX = 500;
  const MEMBER_PAGE_DEFAULT = 200; // 구성원 칸(사람이 스크롤하는 목록)
  const MEMBER_PAGE_MAX = 200;
  const MENTION_PAGE_DEFAULT = 1000; // 멘션 명단(가벼운 줄, 끝까지 이어 받음)
  const MENTION_PAGE_MAX = 1000;
  const MEMBER_IDS_MAX = 100;
  const MEMBER_CURSOR = ['str', 'int']; // joined_at, user_id
  function liteMembers(room, userId, snap) {
    const total = q.memberCount.get(room.id).n;
    if (isDm(room) || room.flow || total <= MEMBERS_INLINE) return { total, members: null };
    const want = new Set([userId]);
    const add = (id) => { if (Number.isSafeInteger(id) && id > 0) want.add(id); };
    for (const m of snap.messages) { add(m.authorId); add(m.targetUserId); for (const id of m.thread?.participants || []) add(id); }
    for (const p of snap.pins || []) add(p.authorId);
    for (const t of snap.tasks) { add(t.ownerId); add(t.createdBy); }
    for (const r of snap.openRequests) { add(r.authorId); add(r.targetUserId); }
    for (const d of snap.decisions) if (d) add(d.decidedBy);
    // 한 줄 더 받아 상한을 넘었는지 봐요(cut: 역할·봇을 쓰는 사람까지 다 담지 못함 → membersCut, 앱은 명단을 받아 채워요)
    const got = q.membersCore.all(room.id, JSON.stringify([...want]), MEMBERS_CORE_MAX + 1, userId);
    const cut = got.length > MEMBERS_CORE_MAX;
    const rows = got.slice(0, MEMBERS_CORE_MAX)
      .sort((a, b) => (a.joined_at < b.joined_at ? -1 : a.joined_at > b.joined_at ? 1 : a.user_id - b.user_id));
    return { total, cut, members: rows.map((m) => memberOut(m, userId, room.id, false)) };
  }
  // 멘션 명단의 가벼운 줄: 입력칸 @ 목록·직접 친 이름 해석·칠할 이름에 쓰는 칸만(봇 계산은 봇을 쓰는 사람만, memberOut 과 같은 값)
  const mentionMemberOut = (row, roomId, m = personAt(companyRoom(roomId), row)) => ({
    userId: m.user_id, name: m.name, title: m.title, ...faceOf(m), role: m.role, disabled: m.user_status !== 'active', ai: m.ai,
    ...(m.bot_alias ? { botAlias: m.bot_alias } : {}), aiMentionStatus: effectiveAiMentionStatus(m.user_id, roomId, m.ai), botMention: botMentionOf(m.user_id, roomId, m.ai),
  });
  // GET /api/rooms/:id/members: 구성원 쪽(limit 기본·최대 200), fields=mention 이면 가벼운 줄(limit 기본·최대 1000), ids= 면 그 가운데 구성원인 사람(최대 100).
  // 구성원만 받아요(visibleRoom). 커서는 자리(joined_at, user_id)만 담고 범위는 그 방이에요. 줄은 스냅숏의 members 와 같은 사람·같은 모양이에요.
  function roomMembersPage(room, user, sp) {
    const dm = isDm(room);
    if (sp.has('ids')) {
      if (sp.has('limit') || sp.has('cursor') || sp.has('fields')) throw badPeople();
      const parts = String(sp.get('ids')).split(',');
      if (parts.length > MEMBER_IDS_MAX || parts.some((x) => !/^[1-9][0-9]{0,15}$/.test(x) || !Number.isSafeInteger(Number(x)))) throw badPeople();
      const ids = [...new Set(parts.map(Number))];
      const byId = new Map(q.membersByIds.all(room.id, JSON.stringify(ids)).map((m) => [m.user_id, m]));
      return { members: ids.filter((id) => byId.has(id)).map((id) => memberOut(byId.get(id), user.id, room.id, dm)) };
    }
    const fields = sp.get('fields');
    if (fields !== null && fields !== 'mention') throw badPeople();
    const light = fields === 'mention';
    const limit = readLimit(sp, light ? { def: MENTION_PAGE_DEFAULT, max: MENTION_PAGE_MAX } : { def: MEMBER_PAGE_DEFAULT, max: MEMBER_PAGE_MAX });
    const scope = `members:${room.id}`;
    const after = decodeCursor(sp.get('cursor'), scope, MEMBER_CURSOR);
    const rows = after ? q.membersPageAfter.all(room.id, after[0], after[1], limit + 1) : q.membersPage.all(room.id, limit + 1);
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return {
      // 구성원 칸 줄에는 들어온 시각(joinedAt, 쪽 순서의 기준)을 더 실어요: 앱이 다시 연결 뒤 첫 쪽부터 다시 받을 때 받아 둔 줄과 자리를 맞춰요.
      members: items.map((m) => (light ? mentionMemberOut(m, room.id) : { ...memberOut(m, user.id, room.id, dm), joinedAt: m.joined_at })),
      total: q.memberCount.get(room.id).n,
      next: hasMore && last ? encodeCursor(scope, [last.joined_at, last.user_id]) : null,
      hasMore: !!(hasMore && last),
    };
  }
  function roomSnapshot(roomId, userId, { around = null, latest = false, limit = null, dmSpaces = false, lite = false } = {}) {
    const room = visibleRoom(roomId, userId);
    const me = q.member.get(roomId, userId);
    const floor = floorOf(roomId, userId);
    // 어디까지 읽었는지: 들어오기 전의 글은 받지 않으므로 읽은 것으로 칩니다.
    const readTo = me ? Math.max(me.last_read_id, floor) : 0;
    // 읽지 않은 첫 글이 최신 한 쪽보다 앞에 있으면 그 글 앞뒤부터 보여 줍니다.
    const firstUnreadId = me ? q.firstUnread.get(roomId, readTo, userId, floor).id : null;
    let win = messageWindow(roomId, around ? { around, limit } : { limit }, userId);
    if (!around && !latest && firstUnreadId && win.hasMore && win.messages.length && firstUnreadId < win.messages[0].id) win = messageWindow(roomId, { around: firstUnreadId, limit }, userId);
    const { messages, hasMore, hasNewer } = win;
    const pref = q.pref.get(userId, roomId);
    const viewer = me && !isDm(room) ? q.userById.get(userId) : null;
    const snap = {
      // 서버의 지금 시각: 기다리는 시간(단계에 들어온 뒤 5분 등)을 이 Mac 의 시계가 아니라 서버 기준으로 셉니다.
      now: now(),
      // othersEver(3a-2): 이 방에 나 말고 다른 사람이 있었던 적이 있는지(지금·예전 구성원, 다른 사람이 쓴 글·할 일, 만든 사람).
      // 흐름 작업은 이 값이 참이면 늘 남의 글 차례로 봐요. 앱은 값이 없으면(옛 서버) 있었던 것으로 봐요.
      room: { ...roomOut(room, userId, { dmSpaces }), othersEver: othersEver(room, userId) },
      prefs: { favorite: !!pref?.favorite, muted: !!pref?.muted, mute: muteModeOf(pref) },
      pins: pinsOut(roomId, floor, userId),
      // botOthers: 이 대화에서 정한 "다른 사람이 내 봇 부르기"('members'·'off', 없으면 null = 기본값 따르기). 구성원 줄의 같은 값과 같아요.
      // hiddenBefore: 나에게 보이지 않는, 들어오기 전의 글이 있는지(들어옴 같은 안내 줄은 빼고). 빈 채널과 지난 글이 가려진 채널을 앱이 가려요.
      me: me ? { userId: me.user_id, role: me.role, ai: me.ai, lastReadId: me.last_read_id, hiddenBefore: floor > 0 && !!q.writtenUpTo.get(roomId, floor), aiChosen: !!me.ai_chosen, botOthers: BOT_OTHERS.includes(me.bot_others) ? me.bot_others : null } : null,
      members: membersOut(roomId, userId),
      messages,
      hasMore,
      hasNewer,
      firstUnreadId,
      // 안 읽은 글 수("놓친 내용 요약" 단추를 보일지 정하는 데 씁니다)
      unreadCount: me ? q.unreadCount.get(roomId, readTo, userId, floor).n : 0,
      canEditGuide: !!viewer && canEditGuide(room, viewer),
      canEditContext: !!viewer && canEditContext(room, viewer),
      canArchive: !!viewer && canArchive(room, viewer),
      // 구성원 줄의 [내보내기]를 보일지(채널 관리자, 보관하지 않은 채널). 누구를 내보낼 수 있는지(본인·만든 사람 제외)는 화면이 구성원 줄로 정해요.
      canManageMembers: !!viewer && !room.archived && canManageMembers(room, viewer),
      artifacts: artifactsOut(roomId),
      tasks: tasksOut(roomId),
      passes: passesOut(roomId),
      directionAnswers: directionAnswersOut(roomId),
      decisions: q.decisions.all(roomId).filter((d) => recordOk(q.message.get(d.request_id), userId)).map((d) => decisionOut(d, userId)),
      openRequests: q.openRequests.all(roomId).filter((m) => canRead(m, userId) && !q.hasBlock.get(userId, m.author_id)).map((m) => {
        const meta = JSON.parse(m.meta || '{}');
        return { id: m.id, roomId, kind: m.kind, authorId: m.author_id, targetUserId: m.target_user_id, body: m.body, keyVersion: m.key_version, ...namesIn(companyRoom(roomId), meta.people), ...(meta.questionId ? { questionId: meta.questionId } : {}), ...(meta.direct ? { direct: true } : {}), ...(Number.isSafeInteger(meta.questionRev) ? { questionRev: meta.questionRev } : {createdAt:m.created_at}), ...(requestOutdated(m, meta) ? { outdatedQuestion: true } : {}) };
      }),
    };
    if (!lite) return snap;
    // members=lite: 핵심 구성원으로 줄였으면 membersLite, 늘 membersTotal(줄이지 않았으면 members 그대로예요)
    const { total, cut, members } = liteMembers(room, userId, snap);
    if (members) { snap.members = members; snap.membersLite = true; if (cut) snap.membersCut = true; }
    snap.membersTotal = total;
    return snap;
  }

  // 지금 방 열쇠로 잠근 것만 받습니다. 구성원이 빠져 열쇠를 바꿔야 하는 방("바꿔야 함" 표시)이거나 지난 번호의 열쇠로 잠근 글이면
  // 돌려보내고, 앱은 열쇠를 다시 맞춘 뒤(새 열쇠 만들기 포함) 다시 잠가 보냅니다. "구성원이 빠지면 다음 글부터 새 열쇠"를 서버가 지킵니다.
  function currentKey(roomId, keyVersion) {
    const room = q.room.get(roomId);
    const cur = room?.key_version || 0;
    if (cur && keyVersion === cur && roomLeaked(room)) roomWoken.add(roomId); // 이제 새 번호가 필요해요: 앱이 다시 맞추면 "바꿔야 함"으로 알려요
    if (!cur || roomStale(room) || roomLeaked(room) || keyVersion !== cur) throw new HttpError(409, 'key_stale', 'errors.key_stale');
    return cur;
  }
  // 앱이 골라 보낸 "부른 사람" 목록에서 이 방의 구성원만 남깁니다(나 자신은 빼고).
  function pickedMentions(picked, members, selfId) {
    if (!Array.isArray(picked)) return [];
    const inRoom = new Set(members.map((m) => m.user_id));
    return [...new Set(picked.map(Number))].filter((id) => inRoom.has(id) && id !== selfId).slice(0, 50);
  }

  // 글 속에 이름이 나오는 사람들(meta.people, app/core/people.mjs). 본문에는 번호만 잠겨 있고, 이름은 내보낼 때마다 그 자리에서 지금 보이는 것을 실어요(namesIn).
  // 이 방의 구성원이거나, 묻는 사람(userId)이 볼 수 있는 이 방의 글을 썼거나 그 글에 나온 사람만 받아요(번호를 적어 넣어 모르는 사람의 이름을 알아내지 못하게). before: 고치는 글에 이미 있던 사람
  function peopleOf(roomId, userId, raw, before = []) {
    if (!Array.isArray(raw)) return [];
    const kept = new Set(before), floor = floorOf(roomId, userId);
    return [...new Set(raw)].filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, PEOPLE_MAX)
      .filter((id) => kept.has(id) || !!q.member.get(roomId, id) || !!q.wroteInRoom.get(roomId, id, floor) || !!q.namedInRoom.get(roomId, id, floor));
  }
  const deletedOf = (raw) => (Array.isArray(raw) ? raw.slice(0, PEOPLE_MAX).filter((id) => Number.isSafeInteger(id) && q.shownName.get(id)?.status === 'deleted') : []);
  /** 글 하나에 싣는 이름들 { 번호: 이름 }. 없으면 아무것도 싣지 않아요 */
  function namesIn(company, people) {
    if (!Array.isArray(people) || !people.length) return {};
    const names = {};
    for (const id of people) {
      const u = q.shownName.get(id);
      if (u) names[id] = u.status === 'deleted' ? u.name : nameAt(company, id, u.name);
    }
    return { names };
  }

  // 봇 호출(meta.aiMentions): 부를 수 있는 사람의 봇만 남깁니다. callerId 는 부른 사람이에요. 남이 부르기는 늘 켜져 있어요(2026-12-15 결정).
  // 한도는 두지 않아요(사용 기록 bot_calls 만 남김, recordBotCalls). 서비스 봇은 부를 수 없어요(봇 줄에는 AI 가 없음).
  function aiMentionIds(raw, members, spaceId, asAi, callerId) {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new HttpError(400, 'bad_ai_mentions', 'errors.bad_ai_mentions');
    if (asAi) throw new HttpError(400, 'ai_mention_chain', 'errors.ai_mention_chain');
    const byId = new Map(members.map((m) => [m.user_id, m]));
    const ids = [...new Set(raw)];
    if (ids.length > 10) throw new HttpError(400, 'too_many_ai_mentions', 'errors.too_many_ai_mentions');
    const notReady = [];
    for (const id of ids) {
      const member = byId.get(id);
      if (!member || member.user_status !== 'active' || !inSpace(spaceId, id) || !member.ai || member.ai === 'none') {
        throw new HttpError(409, 'ai_mention_unavailable', 'errors.ai_mention_unavailable');
      }
      if (effectiveAiMentionStatus(id, member.room_id, member.ai) === 'offline') notReady.push(id);
    }
    if (notReady.length) throw new HttpError(409, 'ai_mention_not_ready', 'errors.ai_mention_not_ready', { userIds: notReady });
    return ids;
  }
  /** 이미 올린 글 m 으로 봇을 부를 수 있는지: 고쳐 부르기와 실패한 봇 다시 부르기(↻)가 함께 써요. 새 글과 같은 확인에, 이 글을 받을 수 있고 이 글보다 앞서 봇을 켠 사람만 → 부를 사람들 */
  function aiMentionsOn(m, picked, callerId) {
    const members = q.members.all(m.room_id);
    const ids = aiMentionIds(picked, members, q.room.get(m.room_id).space_id, !!m.author_is_ai, callerId);
    const byId = new Map(members.map((x) => [x.user_id, x]));
    if (ids.some((id) => !canRead(m, id) || !(m.id > (byId.get(id).ai_from_id || 0)))) {
      throw new HttpError(409, 'ai_mention_unavailable', m.thread_id ? 'errors.ai_mention_unavailable_2' : 'errors.ai_mention_unavailable_3');
    }
    return ids;
  }
  // ── 봇끼리 부르기
  // 글의 이어 부르기 횟수: 봇이 쓴 글에 서버가 적은 meta.botHop(사람 글·[이어 하기]로 다시 센 글은 0)
  const hopOf = (m) => {
    const meta = typeof m?.meta === 'string' ? JSON.parse(m.meta || '{}') : m?.meta || {};
    return Number.isSafeInteger(meta.botHop) && meta.botHop > 0 ? meta.botHop : 0;
  };
  // 글의 줄기 정보(meta.botChain): 줄기를 시작한 사람 글(root), 줄기에 든 사람들(readers: 시작한 사람·[이어 하기]를 누른 사람·중간 봇의 주인·서비스 봇),
  // 그 사람들이 모두 읽을 수 있는 가장 좁은 시작점(floor, 1:1 대화는 null). 봇끼리 부른 호출을 받은 Mac 은 이 사람들이 모두 읽을 수 있는 글만 넣어요(4.4).
  // 서버가 정하고 앱이 보낸 값은 믿지 않아요. 사람 글은 meta 가 없어도 { root: 그 글, readers: [글쓴이] } 로 봐요.
  function chainInfo(m) {
    const meta = typeof m?.meta === 'string' ? JSON.parse(m.meta || '{}') : m?.meta || {};
    const c = meta.botChain;
    if (c && Number.isSafeInteger(c.root) && Array.isArray(c.readers)) return { root: c.root, readers: c.readers.filter(Number.isSafeInteger) };
    return { root: m.id, readers: [m.author_id] };
  }
  function chainMeta(roomId, root, readers) {
    const list = [...new Set(readers)].slice(0, 50);
    const room = q.room.get(roomId);
    return { root, readers: list, floor: isDm(room) ? null : Math.max(...list.map((id) => { const f = floorOf(roomId, id); return f === NO_MESSAGES ? Number.MAX_SAFE_INTEGER : f; })) };
  }
  /**
   * 봇이 쓰는 글의 이어 부르기 횟수와 줄기. 사람의 봇 답은 부른 글(aiMentionReplyTo)의 hop + 1.
   * 부른 글이 없는 사람의 봇 글(투표·사다리 바로 올리기 등)은 null(봇을 부를 수 없음).
   */
  function botChainOf(roomId, user, input) {
    const inputMeta = input.meta;
    const srcId = inputMeta?.aiMentionReplyTo;
    if (!Number.isSafeInteger(srcId) || srcId <= 0) return null;
    const src = q.message.get(srcId);
    if (!src || src.room_id !== roomId) return null;
    const info = chainInfo(src);
    return { hop: hopOf(src) + 1, parent: src.id, chain: chainMeta(roomId, info.root, [...info.readers, user.id]) };
  }
  // 이 대화에서 봇 호출을 받을 준비가 된 기기 가운데 봇끼리 부르기를 아는 앱(ai_status 의 botChain)이 있는지.
  // 1단계 앱은 봇 글이 부른 호출을 맡지 않아 대기로만 남으므로, 그런 앱만 켜져 있으면 빼요(새 앱이 하나라도 있으면 그 앱이 맡음).
  function chainReadyOf(userId, roomId, provider) {
    for (const ws of sockets.get(userId) || []) {
      const ad = ws.aiMention.get(roomId);
      if (live(ws) && ad?.provider === provider && ['online', 'busy'].includes(ad.status) && ad.chain) return true;
    }
    return false;
  }
  /**
   * 봇이 쓴 글에서 부를 사람의 봇. 사람의 글과 달리 받을 수 없는 봇은 거절하지 않고 빼요(봇의 답 자체는 올라가게).
   * 봇끼리 서로 부르기는 늘 켜져 있어요(2026-12-15 결정). 자기 봇·서비스 봇·쉬는 봇·주인 Mac 이 꺼진 봇은 빼요.
   */
  // 받을 수 없는 봇은 까닭과 함께 skipped 로 돌려줘 그 글에 안내해요(meta.botCallsSkipped): offline·old_app·fanout(옛 글의 chain_off·others_off 는 화면이 그대로 읽음).
  // 한 글이 부를 수 있는 봇은 BOT_FANOUT_MAX 개까지예요.
  function botCallIds(raw, members, room, callerId, chain) {
    if (!Array.isArray(raw) || raw.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new HttpError(400, 'bad_ai_mentions', 'errors.bad_ai_mentions');
    if (!chain) throw new HttpError(400, 'ai_mention_chain', 'errors.ai_mention_chain_2');
    const byId = new Map(members.map((m) => [m.user_id, m]));
    const ids = [], skipped = [];
    for (const id of [...new Set(raw)].slice(0, 10)) {
      const m = byId.get(id);
      if (!m || id === callerId || m.user_status !== 'active' || !inSpace(room.space_id, id) || !m.ai || m.ai === 'none') continue;
      const why = effectiveAiMentionStatus(id, room.id, m.ai) === 'offline' ? 'offline'
        : !chainReadyOf(id, room.id, m.ai) ? 'old_app' : ids.length >= BOT_FANOUT_MAX ? 'fanout' : '';
      if (why) skipped.push({ userId: id, why }); else ids.push(id);
    }
    return { ids, skipped };
  }
  // 봇끼리 대화를 멈춰요: 이 대화의 최근 봇 글이 부른 호출 가운데 아직 끝나지 않은 것(대기·작업 중·걸어 둠)을 'stopped' 로 끝내고,
  // 그 글이 깨운 서비스 봇의 받지 않은 사건도 지워요. 주인 Mac 은 바뀐 상태를 보고 하던 차례를 멈춰요. 멈춘 호출 수를 돌려줘요.
  // root: 멈출 줄기(meta.botChain.root).
  function stopBotChain(roomId, root) {
    let n = 0;
    for (const row of q.recentBotCalls.all(roomId, 300)) {
      const meta = JSON.parse(row.meta || '{}');
      if (!(meta.botHop > 0) && !(meta.botContinued > 0)) continue; // [이어 하기]로 hop 을 0으로 다시 센 봇 글도 봇끼리 대화예요
      if (meta.botChain?.root !== root) continue;
      const states = { ...(meta.aiMentionStates || {}) };
      let changed = false;
      for (const [id, st] of Object.entries(states)) {
        if (['pending', 'working', 'review', 'waiting', 'held'].includes(st)) { states[id] = 'stopped'; changed = true; n++; }
      }
      if (!changed && !meta.botHeld) continue;
      delete meta.aiMentionClaims;
      delete meta.botHeld;
      delete meta.botHeldBots; // 옛 서비스 봇을 걸어 둔 표시(옛 글에만 남음)
      q.setMeta.run(JSON.stringify({ ...meta, aiMentionStates: states }), row.id);
      broadcastMessage(roomId, messageOut(row.id), 'message.updated');
    }
    return n;
  }
  // 남이 내 봇을 부른 것을 사용 기록에 남깁니다(한도에는 쓰지 않음). 내가 내 봇을 부른 것은 남기지 않아요. 90일이 지난 줄은 한 시간에 한 번 지워요.
  function recordBotCalls(roomId, callerId, messageId, ownerIds, kind = 'call') {
    const at = now();
    for (const ownerId of ownerIds) if (ownerId !== callerId) q.insertBotCall.run(ownerId, callerId, roomId, messageId, kind, at);
  }

  function requireWritable(roomId) {
    if (q.room.get(roomId)?.archived) throw new HttpError(409, 'archived', 'errors.archived');
  }

  function requireMember(roomId, userId) {
    const m = q.member.get(roomId, userId);
    // 방 참여자로 남아 있어도 공간에서 빠졌거나 공간이 지워졌으면 쓸 수 없습니다.
    // 구성원이 아닌 사람에게 그 번호의 방이 있는지·어떤 종류인지 알리지 않게 종류 없는 말로 써요.
    if (!m || !inSpace(q.room.get(roomId)?.space_id, userId)) throw new HttpError(403, 'not_member', 'errors.not_member');
    return m;
  }

  function checkRate(userId) {
    if (!rateLimit) return;
    const t = Date.now();
    const list = (postTimes.get(userId) || []).filter((x) => t - x < 60e3);
    if (list.length >= 40) throw new HttpError(429, 'too_fast', 'errors.too_fast');
    list.push(t);
    postTimes.set(userId, list);
  }

  // 넘기기 카드 상태 바꾸기는 한 사람이 1분에 20번까지예요(시험에서 rateLimit 을 꺼도 적용, 3b).
  function handoffRate(userId) {
    const t = Date.now();
    const key = `handoff:${userId}`;
    const list = (mentionAllTimes.get(key) || []).filter((x) => t - x < 60e3);
    if (list.length >= 20) throw new HttpError(429, 'too_fast', 'errors.too_fast_2');
    list.push(t);
    mentionAllTimes.set(key, list);
  }
  // @ALL 은 한 사람이 한 방에서 1분에 3번까지입니다(시험에서 rateLimit 을 꺼도 적용).
  function checkMentionAllRate(roomId, userId) {
    const t = Date.now();
    const key = `${roomId}:${userId}`;
    const list = (mentionAllTimes.get(key) || []).filter((x) => t - x < 60e3);
    if (list.length >= 3) throw new HttpError(400, 'mention_all_too_fast', 'errors.mention_all_too_fast');
    list.push(t);
    mentionAllTimes.set(key, list);
    if (mentionAllTimes.size > 5000) for (const [k, v] of mentionAllTimes) if (!v.some((x) => t - x < 60e3)) mentionAllTimes.delete(k);
  }

  // 같은 식별자로 다시 보낼 때에도 현재 이 사람이 읽을 수 있는 결과만 돌려줍니다.
  function postedMessages(roomId, userId, clientId) {
    const receipt = q.clientReceipt.get(userId, roomId, clientId);
    if (!receipt) return [];
    const floor = floorOf(roomId, userId);
    let ids;
    try { ids = JSON.parse(receipt.message_ids); } catch { ids = null; }
    if (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      throw new HttpError(409, 'post_unavailable', 'errors.post_unavailable');
    }
    const rows = ids.map(id => q.message.get(id)).filter(m => m && m.room_id === roomId && canRead(m, userId, floor));
    if (rows.length !== ids.length || rows[0]?.id !== receipt.first_id) throw new HttpError(409, 'post_unavailable', 'errors.post_unavailable');
    return decorate(rows.map(rowMessage).map(withDecision), userId);
  }

  function requireOpenQuestion(roomId, questionId, targetId, userId) {
    const existing = q.message.get(questionId);
    const meta = existing ? JSON.parse(existing.meta || '{}') : {};
    if (!existing || existing.room_id !== roomId || existing.kind !== 'question' || existing.deleted ||
        !canRead(existing, userId) || !canRead(existing, targetId) || !canSeeRoom(roomId, targetId) ||
        q.userById.get(targetId)?.status !== 'active' || !targetIdsOf(existing, meta).includes(targetId) ||
        meta.closed || (meta.closedBy || []).includes(targetId)) {
      throw new HttpError(409, 'question_unavailable', 'errors.question_unavailable');
    }
  }

  function waitingTask(roomId, taskId, userId) {
    const task = q.task.get(taskId);
    if (!task || task.room_id !== roomId) throw new HttpError(404, 'no_task', 'errors.no_task');
    if (task.owner_id !== userId) throw new HttpError(403, 'not_task_owner', 'errors.not_task_owner');
    return task;
  }

  function postedWait(roomId, taskId, userId, clientId) {
    const receipt = q.taskWaitReceipt.get(userId, roomId, taskId, clientId);
    if (!receipt) return [];
    const message = receipt.question_id && q.message.get(receipt.question_id);
    if (!message || message.room_id !== roomId || message.kind !== 'question' || message.deleted || !canRead(message, userId)) {
      throw new HttpError(409, 'post_unavailable', 'errors.post_unavailable_2');
    }
    return [messageOut(message.id, userId)];
  }

  function requireUnanswered(question, userId, onlyIfUnanswered) {
    if (onlyIfUnanswered === true) {
      // Also protects an older Mac that requests an automatic claim for a workspace-only review.
      if (JSON.parse(question.meta || '{}').workspaceReview === true) {
        throw new HttpError(409, 'workspace_review', 'errors.question_unavailable');
      }
      if (q.hasAnswerBy.get({ $room: question.room_id, $target: userId, $question: question.id }) ||
          q.settledRequestForQuestion.get(question.room_id, question.id, userId)) {
        throw new HttpError(409, 'answered', 'errors.answered');
      }
    } else if (q.draftBy.get(question.id, userId)) {
      throw new HttpError(409, 'answered', 'errors.answered_2');
    }
  }

  function checkQuestionRevision(question, expected) {
    if (expected === undefined) return;
    if (!Number.isSafeInteger(expected) || expected < 0) throw new HttpError(400, 'bad_revision', 'errors.bad_revision');
    if ((question.body_rev || 0) !== expected) throw new HttpError(409, 'question_changed', 'errors.question_changed');
  }

  function postMessage(roomId, user, input, completedTaskId = null, decidingReply = false) {
    const destination = visibleRoom(roomId, user.id);
    const me = requireMember(roomId, user.id);
    const clientId = typeof input.clientId === 'string' && CLIENT_ID_RE.test(input.clientId) ? input.clientId : null;
    if (clientId) {
      const messages = postedMessages(roomId, user.id, clientId);
      if (messages.length) return { messages, repeated: true };
    }
    if (dmContactBlocked(destination, user.id)) throw dmUnavailable();
    requireWritable(roomId);
    checkRate(user.id);
    requireDiskSpace();
    const kind = input.kind || 'chat';
    const asAi = !!input.asAi;
    // "○○님의 요청" 표시(meta.botRequestBy)는 서버가 정합니다: 봇 호출에 답하는 글(aiMentionReplyTo)에서 원문 글쓴이가 주인이 아닐 때만.
    // 앱이 보낸 값은 그 원문 글쓴이와 같을 때만 받고, 그 밖의 글(서비스 봇 글 포함)에 붙여 보내면 거절해요(남의 요청인 것처럼 꾸미지 못하게).
    if (input.meta?.botRequestBy !== undefined) {
      if (!asAi || kind !== 'chat' || input.meta?.aiMentionReplyTo === undefined || !Number.isSafeInteger(input.meta.botRequestBy)) throw new HttpError(400, 'bad_bot_request_by', 'errors.bad_bot_request_by');
    }
    // 첨부: 이 방에 내가 올려 둔, 아직 다른 글에 붙지 않은 파일만 붙일 수 있습니다.
    const fileIds = Array.isArray(input.files) ? [...new Set(input.files.map(String))] : [];
    if (fileIds.length > FILES_PER_MESSAGE) throw new HttpError(400, 'too_many_files', 'errors.too_many_files', undefined, { filesPerMessage: FILES_PER_MESSAGE });
    const files = fileIds.map((id) => q.file.get(id));
    if (files.some((f) => !f || f.room_id !== roomId || f.uploaded_by !== user.id || f.message_id)) throw new HttpError(400, 'bad_file', 'errors.bad_file');
    // ai_note: 내 AI 의 답을 "방에 공유"할 때 AI 가 만든 파일을 함께 붙입니다(사람이 공유 상자에서 고른 것만).
    // ai_draft: "내 AI에게 맡기기"로 쓴 답을 검토한 사람이 함께 보내기로 고른 파일을 붙입니다(/api/health 의 draftFiles 로 앱이 알아봄).
    if (files.length && !['chat', 'question', 'ai_note', 'ai_draft'].includes(kind)) throw new HttpError(400, 'bad_file', 'errors.bad_file_2');
    // 본문은 앱이 지금 방 열쇠로 잠근 값입니다. 빈 글인지, 몇 글자인지는 앱이 확인합니다.
    if (input.body === undefined || input.body === null || input.body === '') throw new HttpError(400, 'empty', 'errors.empty');
    const body = sealedValue(input.body, SEALED_MAX);
    const keyVersion = currentKey(roomId, input.keyVersion);
    const meta = completedTaskId === null ? {} : { completedTaskId };
    if (files.length) meta.files = files.map(fileOut);
    let parentId = input.parentId ? Number(input.parentId) : null;
    let targetUserId = input.targetUserId ? Number(input.targetUserId) : null;
    const members = q.members.all(roomId);
    // 봇끼리 부르기: 봇이 쓴 글(사람의 봇 답)도 봇을 부를 수 있어요.
    // 이어 부르기 횟수(meta.botHop)는 서버가 부모 글의 hop + 1 로 정하고(사람 글은 0), 앱이 보낸 값이 다르면 거절해요(꾸민 값을 믿지 않음).
    // 상한(BOT_HOP_MAX)을 넘은 호출은 걸어 두고(state 'held', meta.botHeld) 사람이 [이어 하기]를 눌러야 이어 가요.
    // 봇이 부른 봇이 받을 수 없으면(대화의 "봇끼리 서로 부르기" 끔·주인이 남이 부르기 끔·주인 Mac 꺼짐) 글은 올리고 그 호출만 빼요.
    const fromBot = asAi;
    const chain = kind === 'chat' && fromBot ? botChainOf(roomId, user, input) : null;
    if (input.meta?.botHop !== undefined && input.meta.botHop !== (chain ? chain.hop : 0)) throw new HttpError(400, 'bad_bot_hop', 'errors.bad_bot_hop');
    const botCalls = kind === 'chat' && fromBot && input.meta?.aiMentions !== undefined ? botCallIds(input.meta.aiMentions, members, q.room.get(roomId), user.id, chain) : null;
    let aiMentions = botCalls ? botCalls.ids : kind === 'chat' && input.meta?.aiMentions !== undefined
      ? aiMentionIds(input.meta.aiMentions, members, q.room.get(roomId).space_id, false, user.id) : [];
    if (chain) {
      meta.botHop = chain.hop;
      meta.botChain = chain.chain;
    }
    if (botCalls?.skipped.length) meta.botCallsSkipped = botCalls.skipped;
    // 걸어 두는 때: 이어 부르기 횟수가 상한을 넘거나(hop), 이 줄기에서 봇이 봇을 부른 총 횟수가 상한을 넘을 때(budget)
    const chainRootRow = chain?.chain.root ? q.message.get(chain.chain.root) : null;
    const chainUsed = chainRootRow ? Number(JSON.parse(chainRootRow.meta || '{}').botChainCalls) || 0 : 0;
    const botHeldWhy = !chain ? '' : chain.hop > BOT_HOP_MAX ? 'hop' : chainUsed + (botCalls?.ids.length || 0) > BOT_CHAIN_CALLS_MAX ? 'budget' : '';
    const botHeld = !!botHeldWhy;

    if (!['chat', 'question', 'ai_draft', 'redraft', 'ai_note'].includes(kind)) throw new HttpError(400, 'bad_kind', 'errors.bad_kind');
    // 서비스 봇(svcBots.js): 봇 결과 글의 표지(meta.svcBot, 서버가 확인하고 이름·부른 사람을 채움)와 사람 글의 봇 부르기(meta.svcMentions)
    let svcMentions = [];
    if (input.meta?.svcBot !== undefined || input.meta?.svcAskedBy !== undefined) {
      if (!asAi || kind !== 'chat') throw new HttpError(400, 'bad_svc_bot', 'errors.bad_svc_bot');
      Object.assign(meta, svc.checkPost(roomId, user, input.meta.svcBot, input.meta.svcAskedBy));
    }
    if (input.meta?.svcMentions !== undefined) {
      if (asAi || kind !== 'chat') throw new HttpError(400, 'bad_svc_mentions', 'errors.bad_svc_mentions');
      svcMentions = svc.checkMentions(roomId, user, input.meta.svcMentions);
      meta.svcMentions = svcMentions;
    }
    if (['ai_draft', 'ai_note'].includes(kind) && !asAi) throw new HttpError(400, 'ai_only', 'errors.ai_only');
    // 에이전트 결과를 봇이 다시 쓴 글(agent -> bot -> channel): 에이전트 원문을 접어 붙여요. 원문은 방 열쇠로 잠근 값만, 잠긴 글 상한 안에서, 봇 글에만 받아요.
    if (input.meta?.relay !== undefined) {
      const rel = input.meta.relay;
      if (!asAi || !['chat', 'question', 'ai_draft', 'ai_note'].includes(kind) || !rel || typeof rel !== 'object' || Array.isArray(rel)) throw new HttpError(400, 'bad_relay', 'errors.bad_relay');
      meta.relay = { original: sealedValue(rel.original, SEALED_MAX), keyVersion: currentKey(roomId, rel.keyVersion) };
    }
    // 투표: 서버는 선택지 수와 여러 개 고르기 여부만 압니다(질문·선택지 글자는 잠긴 본문 안). 방 본문에 올리는 일반 글만
    // (채널에서 부른 AI 가 요청대로 올리는 AI 글도 됩니다. 그래야 부름받은 사람의 이름으로 올라가지 않음).
    if (input.meta?.poll !== undefined) {
      const p = input.meta.poll;
      if (kind !== 'chat' || input.threadId || input.meta?.replyTo != null || !p || typeof p !== 'object' || Array.isArray(p)
        || !Number.isSafeInteger(p.options) || p.options < 2 || p.options > POLL_OPTIONS_MAX || (p.multi !== undefined && typeof p.multi !== 'boolean')) {
        throw new HttpError(400, 'bad_poll', 'errors.bad_poll');
      }
      let closesAt = null;
      if (p.closesAt !== undefined) {
        closesAt = pollDeadline(p.closesAt);
        if (!closesAt || Date.parse(closesAt) <= Date.now()) throw new HttpError(400, 'bad_poll', 'errors.bad_poll_2');
      }
      meta.poll = { options: p.options, ...(p.multi ? { multi: true } : {}), ...(closesAt ? { closesAt } : {}) };
    }
    // 게임 카드: 서버는 종류·평문 설정·참가자 번호·심판 번호만 압니다(제목은 잠긴 본문). 글을 넣은 뒤 games 표를 만듭니다.
    let gamePlan = null;
    if (input.meta?.game !== undefined) {
      if (kind !== 'chat' || input.threadId || input.meta?.replyTo != null || meta.poll) throw new HttpError(400, 'bad_game', 'errors.bad_game');
      gamePlan = games.checkCreate(destination, user, input.meta.game, { members });
      meta.game = { type: gamePlan.type };
    }
    if (['redraft'].includes(kind) && asAi) throw new HttpError(400, 'human_only', 'errors.human_only');
    if (asAi && me.ai === 'none' && !svc.rawResultAllowed(roomId, user, input)) throw new HttpError(400, 'no_ai', 'errors.no_ai', undefined, { room: destination });

    // 조사 중 질문이 수정됐다는 안내는 AI가 해당 질문을 읽은 뒤에만 남길 수 있습니다.
    // 일반 글이나 잠긴 개인 초안의 meta에는 이 플래그를 허용하지 않습니다.
    if (input.meta?.questionChanged !== undefined) {
      if (kind !== 'ai_note' || !asAi || input.meta.questionChanged !== true || !Number.isSafeInteger(input.meta.replyTo)) {
        throw new HttpError(400, 'bad_question_changed', 'errors.bad_question_changed');
      }
      const linked = q.message.get(input.meta.replyTo);
      if (!linked || linked.room_id !== roomId || linked.kind !== 'question' || linked.deleted || !canRead(linked, user.id) || !targetIdsOf(linked).includes(user.id)) {
        throw new HttpError(400, 'bad_question_changed', 'errors.bad_question_changed');
      }
      meta.questionChanged = true;
    }

    if (parentId) {
      const parent = q.message.get(parentId);
      if (!parent || parent.room_id !== roomId || !canRead(parent, user.id)) throw new HttpError(400, 'bad_parent', 'errors.bad_parent');
    }

    // 스레드 댓글: 원글 아래에 달리는 일반 글입니다. 댓글에 단 댓글은 같은 스레드로 들어갑니다.
    let threadId = input.threadId ? Number(input.threadId) : null;
    let threadRoot = null;
    if (threadId) {
      if (kind !== 'chat') throw new HttpError(400, 'bad_thread', 'errors.bad_thread');
      threadRoot = q.message.get(threadId);
      if (threadRoot?.thread_id) threadRoot = q.message.get(threadRoot.thread_id);
      if (!threadRoot || threadRoot.room_id !== roomId || !(threadRoot.id > me.from_id) || !THREAD_KINDS.includes(threadRoot.kind)) throw new HttpError(400, 'bad_thread', 'errors.bad_thread_2');
      threadId = threadRoot.id;
      // 봇이 쓴 글은 이 스레드를 볼 수 없는 사람의 봇 호출만 빼요(사람은 거절해서 다시 고르게 함).
      if (fromBot) aiMentions = aiMentions.filter((id) => canRead(threadRoot, id));
      else if (aiMentions.some(id => !canRead(threadRoot, id))) throw new HttpError(409, 'ai_mention_unavailable', 'errors.ai_mention_unavailable_2');
      if (threadRoot.deleted && !q.threadStats.get(JSON.stringify([threadId]), 0)) throw new HttpError(409, 'deleted', 'errors.deleted_2');
      // 게임 카드 스레드(마피아 낮 토론): 쓰러진 사람·구경하는 사람·밤에는 쓰지 못해요(games.js threadProblem)
      const gameThread = games.threadProblem(threadId, user.id);
      if (gameThread) throw new HttpError(409, 'game_thread_closed', gameThread);
    }

    let replyRecipient = null;
    let handoffDone = null; // [방에 올리기]로 done 이 될 넘기기 카드 { card, cardMeta }
    if (input.meta?.botHandoffOf !== undefined && kind !== 'chat') throw new HttpError(400, 'bad_bot_handoff', 'errors.bad_bot_handoff');
    if (input.meta?.botHandoff !== undefined && kind !== 'chat') throw new HttpError(400, 'bad_bot_handoff', 'errors.bad_bot_handoff_2');
    if (kind === 'chat' && input.meta?.replyTo != null && !threadId) {
      const root = Number.isSafeInteger(input.meta.replyTo) ? q.message.get(input.meta.replyTo) : null;
      if (root?.room_id !== roomId || root.deleted || root.thread_id ||
          !THREAD_KINDS.includes(root.kind) || !canRead(root, user.id)) {
        throw new HttpError(409, 'reply_unavailable', 'errors.reply_unavailable');
      }
      if (root.author_id !== user.id && canRead(root, root.author_id)) replyRecipient = root.author_id;
    }
    if (kind === 'chat' || kind === 'ai_note') {
      if (input.meta?.replyTo) meta.replyTo = Number(input.meta.replyTo);
      // 스레드 답글을 채널에도 올린 글: 어느 스레드의 답글인지(원글 번호)만 표시해요. 글 내용은 서버가 읽지 않아요.
      if (input.meta?.fromThread != null) {
        const from = Number.isSafeInteger(input.meta.fromThread) ? q.message.get(input.meta.fromThread) : null;
        if (kind !== 'chat' || threadId || from?.room_id !== roomId || from.deleted || from.thread_id || !canRead(from, user.id)) {
          throw new HttpError(400, 'bad_from_thread', 'errors.bad_from_thread');
        }
        meta.fromThread = from.id;
        // 답글에 붙은 파일은 사본에 다시 붙일 수 없어(이미 다른 글에 붙음) 개수만 표시용으로 받아요.
        if (input.meta.fromThreadFiles !== undefined) {
          if (!Number.isSafeInteger(input.meta.fromThreadFiles) || input.meta.fromThreadFiles < 1 || input.meta.fromThreadFiles > FILES_PER_MESSAGE) throw new HttpError(400, 'bad_from_thread', 'errors.bad_from_thread');
          meta.fromThreadFiles = input.meta.fromThreadFiles;
        }
        meta.fromThreadFileIds = []; // 앱은 사본의 잠긴 글에 적힌 파일 가운데 서버가 여기 적은 것만 보여요(남의 파일 번호와 가짜 이름을 적지 못하게)
        // 파일이 붙은 답글의 번호: 사본을 볼 수 있는 사람이 그 파일도 받게(hasThreadCopy) 적어 두므로, 그 스레드에 내가 쓴 답글만 받아요.
        if (input.meta.fromThreadReply !== undefined) {
          const reply = Number.isSafeInteger(input.meta.fromThreadReply) ? q.message.get(input.meta.fromThreadReply) : null;
          if (!meta.fromThreadFiles || reply?.thread_id !== from.id || reply.author_id !== user.id) throw new HttpError(400, 'bad_from_thread', 'errors.bad_from_thread');
          meta.fromThreadReply = reply.id;
          meta.fromThreadFileIds = q.filesOfMessage.all(reply.id).map((f) => f.id);
        }
      } else if (input.meta?.fromThreadFiles !== undefined || input.meta?.fromThreadReply !== undefined) {
        throw new HttpError(400, 'bad_from_thread', 'errors.bad_from_thread');
      }
      if (input.meta?.aiMentionReplyTo !== undefined) {
        if (!asAi || kind !== 'chat' || !Number.isSafeInteger(input.meta.aiMentionReplyTo)) throw new HttpError(400, 'bad_ai_mention_reply', 'errors.bad_ai_mention_reply');
        const device = clean(input.aiMentionDevice, 100);
        if (!device) throw new HttpError(400, 'bad_ai_mention_device', 'errors.bad_ai_mention_device');
        if (!Number.isSafeInteger(input.aiMentionRevision) || input.aiMentionRevision < 0) throw new HttpError(400, 'bad_ai_mention_revision', 'errors.bad_ai_mention_revision');
        const source = q.message.get(input.meta.aiMentionReplyTo);
        const sourceMeta = source ? JSON.parse(source.meta || '{}') : {};
        // 봇 글이 부른 호출(봇끼리 부르기)에도 답해요. 봇 글의 aiMentions 는 서버가 이어 부르기 규칙으로 정한 값이에요.
        if (!source || source.room_id !== roomId || source.kind !== 'chat' || source.deleted ||
            !Array.isArray(sourceMeta.aiMentions) || !sourceMeta.aiMentions.includes(user.id) ||
            source.body_rev !== input.aiMentionRevision || me.ai === 'none' || source.id <= me.ai_from_id || !canRead(source, user.id)) {
          throw new HttpError(409, 'ai_mention_changed', 'errors.ai_mention_changed');
        }
        const claim = sourceMeta.aiMentionClaims?.[String(user.id)];
        if (!claim || claim.device !== device || claim.ai !== me.ai || Date.now() - Date.parse(claim.at) >= CLAIM_MS + CLAIM_LATE_MS) throw new HttpError(409, 'ai_mention_claim_expired', 'errors.ai_mention_claim_expired');
        const expectedClientId = `ai-mention-${source.id}-${user.id}`;
        if (clientId !== expectedClientId) throw new HttpError(400, 'bad_ai_mention_client', 'errors.bad_ai_mention_client');
        meta.aiMentionReplyTo = source.id;
        // 남이 부른 호출의 답이면 "○○님의 요청" 표시를 붙여요. 앱이 보낸 값은 원문 글쓴이와 같아야 해요(옛 앱은 보내지 않아 서버가 붙임).
        if (input.meta?.botRequestBy !== undefined && input.meta.botRequestBy !== (source.author_id === user.id ? null : source.author_id)) {
          throw new HttpError(400, 'bad_bot_request_by', 'errors.bad_bot_request_by_2');
        }
        if (source.author_id !== user.id) meta.botRequestBy = source.author_id;
        if (!source.thread_id) meta.replyTo = source.id;
        else delete meta.replyTo;
        if (threadId !== source.thread_id) {
          throw new HttpError(409, 'ai_mention_changed', 'errors.ai_mention_changed_2');
        }
        const states = { ...(sourceMeta.aiMentionStates || {}) };
        if (['declined', 'failed', 'stopped', 'held'].includes(states[String(user.id)])) {
          throw new HttpError(409, 'ai_mention_closed', 'errors.ai_mention_closed');
        }
        states[String(user.id)] = 'answered';
        delete sourceMeta.aiMentionClaims[user.id];
        if (!Object.keys(sourceMeta.aiMentionClaims).length) delete sourceMeta.aiMentionClaims;
        q.setMeta.run(JSON.stringify({ ...sourceMeta, aiMentionStates: states }), source.id);
        broadcastMessage(roomId, messageOut(source.id), 'message.updated');
      }
      // 넘기기 카드(docs/ACP.md "봇 → 작업 공간 넘기기"): 봇 호출에 답하는 봇 글에만 붙어요. 서버는 상태만 알아요(제목·요약은 잠긴 본문 안).
      // 처음 상태는 늘 ask 이고, 앱이 다른 칸을 보내면 거절해요(꾸민 상태로 카드를 만들지 못하게).
      if (input.meta?.botHandoff !== undefined) {
        const h = input.meta.botHandoff;
        if (!asAi || kind !== 'chat' || meta.aiMentionReplyTo === undefined || !h || typeof h !== 'object' || Array.isArray(h) || h.state !== 'ask'
          || Object.keys(h).some((k) => !['state', 'open'].includes(k)) || (h.open !== undefined && h.open !== true)) {
          throw new HttpError(400, 'bad_bot_handoff', 'errors.bad_bot_handoff_2');
        }
        meta.botHandoff = { state: 'ask', ...(h.open ? { open: true } : {}), at: now() };
      }
      // [방에 올리기](3b): 작업 공간 결과를 넘기기 카드의 답글로 올려요. 카드의 주인(봇 글을 쓴 사람)이 넘긴(accepted) 카드에만, 같은 묶음 안에서 카드를 done 으로.
      if (input.meta?.botHandoffOf !== undefined) {
        const cardId = input.meta.botHandoffOf;
        // 봇이 다시 쓰지 않은 결과(봇 꺼짐·빠짐)는 카드 주인이 자기 이름으로 올려요(asAi 없이도 받음, 카드 주인 확인은 그대로).
        if (kind !== 'chat' || !Number.isSafeInteger(cardId) || cardId <= 0 || meta.aiMentionReplyTo !== undefined || input.meta?.botHandoff !== undefined) {
          throw new HttpError(400, 'bad_bot_handoff', 'errors.bad_bot_handoff');
        }
        const card = q.message.get(cardId);
        if (!card || card.room_id !== roomId || card.deleted || card.kind !== 'chat' || !card.author_is_ai || card.author_id !== user.id) throw new HttpError(409, 'handoff_gone', 'errors.handoff_gone');
        // 카드와 같은 자리: 본문의 카드면 그 카드에 답장(replyTo), 스레드 안의 카드면 같은 스레드의 댓글
        if (card.thread_id ? threadId !== card.thread_id || input.meta?.replyTo != null : threadId || meta.replyTo !== cardId) throw new HttpError(400, 'bad_bot_handoff', 'errors.bad_bot_handoff_3');
        const cardMeta = JSON.parse(card.meta || '{}');
        const hs = cardMeta.botHandoff?.state;
        if (!hs) throw new HttpError(409, 'not_handoff', 'errors.not_handoff');
        if (hs !== 'accepted') throw new HttpError(409, `handoff_${hs}`, hs === 'done' ? 'errors.handoff' : 'errors.handoff_2', { state: hs });
        meta.botHandoffOf = cardId;
        handoffDone = { card, cardMeta };
      }
      if (input.meta?.decisionMessageId) meta.decisionMessageId = Number(input.meta.decisionMessageId);
      if (input.meta?.error) meta.error = true;
      if (input.meta?.shared) meta.shared = true;
      targetUserId = null;
    }

    if (kind === 'question') {
      // 받는 사람은 한 명(targetUserId)이거나 여러 명(targetUserIds)입니다. 여러 명이어도 방에는 질문 하나로 남고, 각자의 AI 가 따로 답합니다.
      const many = Array.isArray(input.targetUserIds) && input.targetUserIds.length > 0;
      const ids = [...new Set((many ? input.targetUserIds : [targetUserId]).map(Number))];
      if (ids.length > MAX_TARGETS) throw new HttpError(400, 'too_many_targets', 'errors.too_many_targets', undefined, { maxTargets: MAX_TARGETS });
      const targets = ids.map((id) => members.find((m) => m.user_id === id));
      if (targets.some((t) => !t)) throw new HttpError(400, 'bad_target', 'errors.bad_target');
      for (const t of targets) {
        if (t.user_id === user.id) throw new HttpError(400, 'self_question', 'errors.self_question');
        if (t.user_status !== 'active') throw new HttpError(400, 'target_disabled', 'errors.target_disabled', undefined, { name: nameAt(companyRoom(roomId), t.user_id, t.name) });
      }
      if (asAi && targets.length > 1) throw new HttpError(400, 'ai_single_target', 'errors.ai_single_target');
      const target = targets[0];
      targetUserId = target.user_id;
      if (targets.length > 1) meta.targets = targets.map((t) => ({ userId: t.user_id, name: t.name, role: t.role, ai: t.ai }));
      meta.needsDecision = !!input.meta?.needsDecision;
      // 판정 기한: 판정이 필요한 질문에만 답니다. 지난 날짜와 너무 먼 날짜는 받지 않습니다.
      if (meta.needsDecision && input.meta?.dueAt) {
        const due = Date.parse(input.meta.dueAt);
        if (!Number.isFinite(due)) throw new HttpError(400, 'bad_due', 'errors.bad_due');
        if (due < Date.now() - 60e3) throw new HttpError(400, 'bad_due', 'errors.bad_due_2');
        if (due > Date.now() + 366 * DAY_MS) throw new HttpError(400, 'bad_due', 'errors.bad_due_3');
        meta.dueAt = new Date(due).toISOString();
        // 기한이 하루도 남지 않은 질문은 질문 알림에 기한이 함께 가므로 "하루 전" 알림을 따로 보내지 않습니다.
        if (due - Date.now() < DAY_MS) meta.dueSent = Object.fromEntries(targets.map((t) => [t.user_id, { soon: true }]));
      }
      meta.decisionKind = input.meta?.decisionKind === 'review' ? 'review' : 'tech';
      if (meta.needsDecision && input.meta?.workspaceReview === true) meta.workspaceReview = true;
      // 상담 요청: 판정이 필요한 한 사람에게 2~3개 선택지를 묻는 질문. 서버는 {v:1,n} 만 압니다(선택지 글은 잠긴 본문 안). AI 가 올릴 수 없습니다.
      if (input.meta?.consult !== undefined) {
        const c = input.meta.consult;
        if (asAi || !meta.needsDecision || targets.length !== 1 || !c || typeof c !== 'object' || Array.isArray(c) || c.v !== 1 || ![2, 3].includes(c.n)) {
          throw new HttpError(400, 'bad_consult', 'errors.bad_consult');
        }
        meta.consult = { v: 1, n: c.n };
      }
      meta.targetRole = target.role;
      meta.targetAi = target.ai;
      if (asAi) {
        // 같은 두 사람 사이에서, 사람이 쓴 글 없이 이어진 AI 질문 수를 서버가 셉니다(앱이 알려 주는 값에 기대지 않음).
        let chain = 0;
        // 사람이 쓴 글·판정·다시 조사 요청이 끼면 처음부터 다시 셉니다.
        for (const r of q.pairRecent.all(roomId, user.id, target.user_id)) {
          if (!(r.kind === 'question' && r.author_is_ai)) break;
          chain++;
        }
        const hop = chain + 1;
        if (hop > MAX_AI_HOPS) throw new HttpError(429, 'hop_limit', 'errors.hop_limit', undefined, { maxAiHops: MAX_AI_HOPS });
        meta.hop = hop;
      }
    }

    if (kind === 'ai_draft') {
      const question = parentId ? q.message.get(parentId) : null;
      if (!question || question.kind !== 'question') throw new HttpError(400, 'no_question', 'errors.no_question');
      if (!targetIdsOf(question).includes(user.id)) throw new HttpError(403, 'not_target', 'errors.not_target');
      if (question.deleted) throw new HttpError(409, 'question_deleted', 'errors.question_deleted');
      // 상담 요청에는 AI 초안도, 판정 요청도 만들지 않습니다(받은 사람이 직접 고른 답만 남음).
      if (JSON.parse(question.meta || '{}').consult) throw new HttpError(400, 'bad_consult', 'errors.bad_consult');
      checkQuestionRevision(question, input.expectedQuestionRev);
      // 다시 조사한 답이 아니면, 한 질문에 한 사람은 답을 한 번만 올립니다(같은 계정으로 켠 다른 기기가 또 답하지 않게).
      // 여러 명에게 한 질문이면 받은 사람마다 자기 답을 하나씩 올립니다.
      if (!input.meta?.redraft) requireUnanswered(question, user.id, input.onlyIfUnanswered);
      // 제목과 "조사한 곳"은 본문과 함께 잠겨 있습니다. 판정이 필요한 질문이면 판정 요청에 쓸 제목도 따로 잠가 올립니다(requestBody).
      if (JSON.parse(question.meta || '{}').needsDecision) {
        sealedValue(input.requestBody);
        meta.questionRev = question.body_rev || 0;
      }
      meta.redraft = !!input.meta?.redraft;
      targetUserId = question.author_id;
    }

    if (kind === 'redraft') {
      const request = parentId ? q.message.get(parentId) : null;
      if (!request || request.kind !== 'decision_request') throw new HttpError(400, 'no_request', 'errors.no_request');
      if (request.target_user_id !== user.id) throw new HttpError(403, 'not_decider', 'errors.not_decider');
      if (q.decisionByRequest.get(request.id)) throw new HttpError(409, 'decided', 'errors.decided');
      meta.questionId = JSON.parse(request.meta).questionId;
      targetUserId = user.id;
    }

    // 부른 사람은 앱이 고른 목록만 받습니다(서버는 본문을 읽지 않음). 이 방의 구성원인지만 확인합니다.
    const mentions = pickedMentions(input.mentions, members, user.id);
    if (mentions.length) meta.mentions = mentions;
    const people = peopleOf(roomId, user.id, input.people);
    if (people.length) meta.people = people;
    // 전체 언급(@ALL): 본문은 잠겨 있어 서버가 읽을 수 없으니 앱이 meta.mentionAll 로 알립니다. 사람 목록으로 풀어 넣지 않고 표시만 남깁니다(방이 커도 글이 커지지 않음).
    if (input.meta?.mentionAll !== undefined && typeof input.meta.mentionAll !== 'boolean') throw new HttpError(400, 'bad_mention_all', 'errors.bad_mention_all');
    const mentionAll = input.meta?.mentionAll === true;
    if (mentionAll) {
      checkMentionAllRate(roomId, user.id);
      meta.mentionAll = true;
    }

    // 화면이 보고 있던 원문 판을 답글에도 남깁니다. 지연된 답글은 보존하되
    // 그보다 새 원문을 보고 만든 미결 요청을 이전 답글로 대체하지 않습니다.
    let directRequest = null;
    if (kind === 'chat' && !asAi && (threadRoot || meta.replyTo) && typeof input.requestBody === 'string'
        && input.requestBody.length <= SEALED_SMALL_MAX && SEALED_RE.test(input.requestBody)) {
      const question = threadRoot || q.message.get(meta.replyTo);
      if (question?.kind === 'question' && question.room_id === roomId && !question.deleted && canRead(question, user.id)) {
        const qMeta = JSON.parse(question.meta || '{}');
        if (qMeta.needsDecision && !qMeta.consult && targetIdsOf(question, qMeta).includes(user.id)) {
          const currentRev = question.body_rev || 0;
          const rev = input.expectedQuestionRev === undefined ? currentRev : input.expectedQuestionRev;
          if (!Number.isSafeInteger(rev) || rev < 0 || rev > currentRev) throw new HttpError(400, 'bad_revision', 'errors.bad_revision');
          Object.assign(meta, { direct: true, questionId: question.id, questionRev: rev });
          if (decidingReply || (!q.draftBy.get(question.id, user.id) && !q.settledRequestForQuestion.get(roomId, question.id, user.id))) {
            const pending = q.openRequestsForQuestion.all(roomId, question.id, user.id);
            const hasNewer = rev < currentRev && pending.some(r => (JSON.parse(r.meta).questionRev ?? currentRev) > rev);
            if (!hasNewer) directRequest = { question, qMeta, pending };
          }
        }
      }
    }

    if (aiMentions.length) {
      meta.aiMentions = aiMentions;
      meta.aiMentionStates = Object.fromEntries(aiMentions.map((id) => [String(id), botHeld ? 'held' : 'pending']));
      if (botHeld) { meta.botHeld = true; meta.botHeldWhy = botHeldWhy; }
    }
    // 봇 글이 쓴 플랫폼(그 대화의 봇 플랫폼). 나중에 플랫폼을 바꿔도 지난 글은 쓴 플랫폼 그대로 보여요.
    // 봇이 다시 쓰지 않고 그대로 옮긴 작업 공간 답(공유한 AI 메모·질문)은 답을 만든 작업 공간 플랫폼을 앱이 meta.botPlatform 으로 알려 줘요.
    // 표시만 하는 값이라(권한에 쓰지 않음) 서버는 id 형식만 보고, 맞지 않거나 보내지 않으면(옛 앱) 지금처럼 봇 플랫폼으로 남겨요.
    const madeBy = asAi && !meta.relay && ((kind === 'ai_note' && meta.shared) || kind === 'question') ? input.meta?.botPlatform : undefined;
    if (aiOk(madeBy) && aiValue(madeBy) !== 'none') meta.botPlatform = madeBy;
    else if (asAi && me.ai && me.ai !== 'none') meta.botPlatform = me.ai;
    // 채팅방 봇 매크로(roomBot.js checkMacro): 채널 본문의 사람 글만. 문구 매크로는 글을 넣은 뒤 서버가 봇 글로 답하고, 에이전트 매크로는 표지만 남겨요.
    const roomMacro = input.meta?.roomMacro !== undefined ? roomBot.checkMacro(destination, user, input.meta.roomMacro, { kind, asAi, threadId, aiMentions }) : null;
    if (roomMacro) meta.roomMacro = roomMacro.meta;
    // 댓글이 달리기 전의 스레드 참여자(원글 작성자와 댓글을 단 사람들): 새 댓글을 알릴 사람입니다.
    const followers = threadRoot
      ? [...new Set([threadRoot.author_id, ...q.threadAuthors.all(JSON.stringify([threadId])).map((a) => a.author_id)])].filter((id) => canSeeRoom(roomId, id))
      : [];
    const res = q.insertMessage.run(roomId, kind, user.id, asAi ? 1 : 0, me.role, targetUserId, parentId, body, keyVersion, JSON.stringify(meta), now(), threadId);
    if (svcMentions.length) svc.enqueueMentions(roomId, Number(res.lastInsertRowid), user, svcMentions);
    // 서비스 봇이 새로 시작한 줄기는 그 글이 줄기의 뿌리예요.
    if (meta.botChain && meta.botChain.root === null) {
      meta.botChain.root = Number(res.lastInsertRowid);
      q.setMeta.run(JSON.stringify(meta), Number(res.lastInsertRowid));
    }
    // 사용 기록: 사람이 부른 것은 'call', 봇이 부른 것(봇끼리 대화)은 'chain'. 걸어 둔 호출은 [이어 하기] 때 남겨요.
    if (aiMentions.length && !botHeld) recordBotCalls(roomId, user.id, Number(res.lastInsertRowid), aiMentions, fromBot ? 'chain' : 'call');
    // 줄기의 봇끼리 호출 수를 뿌리 글에 세어 둬요(폭 제한). 걸어 둔 호출은 [이어 하기] 때 새로 세요.
    if (chainRootRow && aiMentions.length && !botHeld) {
      const rootMeta = JSON.parse(q.message.get(chainRootRow.id).meta || '{}');
      q.setMeta.run(JSON.stringify({ ...rootMeta, botChainCalls: (Number(rootMeta.botChainCalls) || 0) + aiMentions.length }), chainRootRow.id);
    }
    for (const f of files) q.attachFile.run(Number(res.lastInsertRowid), f.id);
    if (gamePlan) games.insert(Number(res.lastInsertRowid), destination, user, gamePlan);
    // [방에 올리기]: 같은 묶음 안에서 넘기기 카드를 done 으로(결과 글 번호를 적어 카드에서 그 글로 갈 수 있게)
    if (handoffDone) {
      const { card, cardMeta } = handoffDone;
      q.setMeta.run(JSON.stringify({ ...cardMeta, botHandoff: { ...cardMeta.botHandoff, state: 'done', result: Number(res.lastInsertRowid), doneAt: now() } }), card.id);
    }
    if (!threadId) q.touchRoom.run(now(), roomId); // 댓글은 방 본문에 보이지 않으니 방을 목록 위로 올리지 않습니다.
    const created = [messageOut(Number(res.lastInsertRowid))];
    if (threadId) {
      // 방 본문의 원글 요약("댓글 N개")과 안 읽음 수를 화면이 바로 고칠 수 있게 함께 보냅니다.
      created[0].threadRoot = { id: threadId, thread: messageOut(threadId).thread };
      created[0].followers = followers;
      q.setThreadRead.run(user.id, threadId, created[0].id); // 내가 단 댓글까지는 읽은 것으로 칩니다.
    }

    // 판정이 필요한 질문에 AI 초안이 오면, 답한 사람에게 판정 요청을 만듭니다.
    if (kind === 'ai_draft') {
      const question = q.message.get(parentId);
      const qMeta = JSON.parse(question.meta);
      // 답이 올라갔으니 맡기를 풉니다(다른 기기에서 "다시 조사"를 바로 맡을 수 있게).
      if (qMeta.claim || qMeta.claims?.[user.id]) {
        delete qMeta.claim;
        delete qMeta.claims?.[user.id];
        q.setMeta.run(JSON.stringify(qMeta), question.id);
      }
      if (qMeta.needsDecision) {
        // 내가 다시 조사해 올린 답이면 내 이전 판정 요청만 닫습니다(같은 질문을 받은 다른 사람의 요청은 그대로).
        let dueSent = qMeta.dueSent?.[user.id] || null; // 이 질문의 기한 알림을 이미 받았으면 새 요청에서 또 보내지 않습니다.
        for (const old of q.openRequestsForQuestion.all(roomId, question.id, user.id)) {
          dueSent = JSON.parse(old.meta).dueSent || dueSent;
          q.insertDecision.run(roomId, old.id, '', 0, 'superseded', user.id, now());
          broadcastDecision(roomId, old.id);
        }
        const reqMeta = { ...(meta.people ? { people: meta.people } : {}), questionId: question.id, questionRev: question.body_rev || 0, draftId: created[0].id, decisionKind: qMeta.decisionKind, askerId: question.author_id, askerIsAi: !!question.author_is_ai, askerRole: question.author_role };
        if (qMeta.dueAt) {
          reqMeta.dueAt = qMeta.dueAt;
          // 기한이 하루도 남지 않은 채 생긴 요청은 요청 알림에 기한이 함께 가므로 "하루 전" 알림을 따로 보내지 않습니다.
          reqMeta.dueSent = dueSent || (Date.parse(qMeta.dueAt) - Date.now() < DAY_MS ? { soon: true } : {});
        }
        const r = q.insertMessage.run(roomId, 'decision_request', user.id, 0, me.role, user.id, created[0].id, input.requestBody, keyVersion, JSON.stringify(reqMeta), now(), null);
        created.push(messageOut(Number(r.lastInsertRowid)));
      }
    }
    let replacedRequest = false;
    if (directRequest) {
      const { question, qMeta, pending } = directRequest;
      let dueSent = qMeta.dueSent?.[user.id] || null;
      for (const old of pending) {
        dueSent = JSON.parse(old.meta).dueSent || dueSent;
        q.insertDecision.run(roomId, old.id, '', 0, 'superseded', user.id, now());
        broadcastDecision(roomId, old.id);
        replacedRequest = true;
      }
      const reqMeta = { ...(meta.people ? { people: meta.people } : {}), questionId: question.id, questionRev: meta.questionRev, draftId: created[0].id, decisionKind: qMeta.decisionKind,
        askerId: question.author_id, askerIsAi: !!question.author_is_ai, askerRole: question.author_role, direct: true };
      if (qMeta.dueAt) {
        reqMeta.dueAt = qMeta.dueAt;
        reqMeta.dueSent = dueSent || (Date.parse(qMeta.dueAt) - Date.now() < DAY_MS ? { soon: true } : {});
      }
      const r = q.insertMessage.run(roomId, 'decision_request', user.id, 0, me.role, user.id, created[0].id, input.requestBody, keyVersion, JSON.stringify(reqMeta), now(), null);
      if (threadId) q.touchRoom.run(now(), roomId);
      created.push(messageOut(Number(r.lastInsertRowid)));
    }
    if (roomMacro?.reply) created.push(messageOut(roomBot.macroReply(destination, user, created[0].id, roomMacro.meta.item)));
    for (const m of created) broadcastMessage(roomId, m, 'message.created', m.id === created[0].id ? replyRecipient : null);
    if (handoffDone) broadcastMessage(roomId, messageOut(handoffDone.card.id), 'message.updated');
    if (clientId) {
      const ids = created.map((m) => m.id);
      q.insertClientReceipt.run(user.id, roomId, clientId, ids[0], JSON.stringify(ids));
    }

    const room = q.room.get(roomId);
    const roomTitle = notifyTitle(room);
    const thread = threadId ? { threadId } : {};
    // 알림에는 내용을 싣지 않습니다. 어느 방의 어느 글인지만 알리고, 받은 앱이 그 글을 풀어 보여 줍니다.
    // 전체 언급이면 이 글을 받을 수 있는 구성원 전원(글쓴이 빼고)이 불린 사람입니다. 방에 나중에 들어온 사람은 받을 수 없는 글이라 빠집니다(readersOf).
    const called = mentionAll ? [...new Set([...mentions, ...readersOf(roomId, threadId || created[0].id).filter((id) => id !== user.id)])] : mentions;
    // 보낸이: 봇이 올린 글(asAi)이면 봇 이름(별칭)과 fromBot("도우미가 내 메시지에 답장했어요", 남이 부른 봇의 답이 사람의 답처럼 보이지 않게)
    const sender = senderOf(user.id, nameInRoom(roomId, user), asAi, asAi ? String(meta.svcBot?.name || '') : '');
    for (const id of called) notifyUser(id, 'mention', { roomId, roomTitle, messageId: created[0].id, ...thread, ...sender });
    if (replyRecipient && !called.includes(replyRecipient)) notifyUser(replyRecipient, 'reply', { roomId, roomTitle, messageId: created[0].id, ...sender });
    // 남이 부른 봇 답에 넘기기 카드가 붙으면 봇 주인(이 글을 올린 사람)의 다른 기기에 한 번 알려요(카드는 한 번만 생김: 같은 clientId 는 위에서 되돌려 줌).
    if (meta.botHandoff && meta.botRequestBy && handoffPushOnce(user.id, roomId)) notifyUser(user.id, 'bot_handoff', { roomId, roomTitle, messageId: created[0].id, ...thread });
    // 스레드 댓글은 원글 작성자와 그 스레드에 댓글을 단 사람에게 알립니다(멘션으로 이미 알린 사람은 빼고).
    // 원글 작성자에게는 own 을 붙입니다(앱이 알림을 끈 방에서도 "내 글에 달린 댓글"은 알리게). 받을 수 있는지는 다른 알림과 같이 notifyUser 가 봅니다.
    for (const id of followers) if (id !== user.id && !called.includes(id)) notifyUser(id, 'thread', { roomId, roomTitle, messageId: created[0].id, threadId, ...sender, ...(id === threadRoot.author_id ? { own: true } : {}) });
    if (kind === 'question') {
      for (const id of targetIdsOf({ target_user_id: targetUserId }, meta)) notifyUser(id, 'question', { roomId, roomTitle, messageId: created[0].id, ...sender, ...(meta.dueAt ? { dueAt: meta.dueAt } : {}) });
    }
    // 답을 바꿔 다시 낸 요청은 다시 알리지 않습니다(처음 생길 때 한 번).
    if (created[1]?.kind === 'decision_request' && !replacedRequest && !decidingReply) notifyUser(user.id, 'decision_request', { roomId, roomTitle, messageId: created[1].id, ...(created[1].meta.dueAt ? { dueAt: created[1].meta.dueAt } : {}) });
    if (kind === 'ai_draft') notifyUser(targetUserId, 'answer', { roomId, roomTitle, messageId: created[0].id, ...senderOf(user.id, nameInRoom(roomId, user), true) });
    // 폰 전용 새 메시지 알림(chat): 앱이 만드는 일반 새 메시지 알림을 폰은 받지 못하므로 서버가 보냅니다(docs/mobile-design.md 6.1).
    // 방 본문의 메시지만, 위에서 이미 알린 사람(멘션·답장·질문·답)은 빼고. 채널 범위·알림 끄기·방해 금지는 queuePush 가 봅니다.
    if (pushOn && !threadId && ['chat', 'question', 'ai_draft'].includes(kind)) {
      const told = new Set([...called, replyRecipient, ...(kind === 'question' ? targetIdsOf({ target_user_id: targetUserId }, meta) : []), ...(kind === 'ai_draft' ? [targetUserId] : [])]);
      for (const id of readersOf(roomId, created[0].id)) if (id !== user.id && !told.has(id)) queuePush(id, 'chat', { roomId, roomTitle, messageId: created[0].id, ...sender });
    }
    return { messages: created };
  }

  function editMessage(roomId, user, messageId, { body, keyVersion, remove, mentions: rawPicked, mentionAll: rawAllPicked, aiMentions: aiPicked, people: rawPeople, deleteSig, expectedBodyRev, svcDevice, svcLease }) {
    const m = q.message.get(messageId);
    if (!m || m.room_id !== roomId || !canRead(m, user.id)) throw new HttpError(404, 'no_message', 'errors.no_message');
    if (m.author_id !== user.id) throw new HttpError(403, 'not_author', 'errors.not_author');
    requireMember(roomId, user.id);
    requireWritable(roomId);
    if (expectedBodyRev !== undefined) {
      if (!Number.isSafeInteger(expectedBodyRev) || expectedBodyRev < 0) throw new HttpError(400, 'bad_message_revision', 'errors.bad_message_revision');
      if (m.deleted || (m.body_rev || 0) !== expectedBodyRev) {
        throw new HttpError(409, 'message_changed', 'errors.message_changed');
      }
    }
    if (!['chat', 'question', 'ai_note'].includes(m.kind)) throw new HttpError(400, 'not_editable', 'errors.not_editable');
    if (!remove && JSON.parse(m.meta || '{}').poll) throw new HttpError(400, 'not_editable', 'errors.not_editable_2');
    if (!remove && JSON.parse(m.meta || '{}').game) throw new HttpError(400, 'not_editable', 'errors.not_editable_3');
    // 수정 규칙(editRule.mjs, 앱과 같은 값): AI 가 쓴 글("○○님의 AI")은 사람이 본문을 고칠 수 없고, 사람 글도 보낸 뒤 5분까지만 고칩니다.
    // 시각은 서버 기준(created_at 과 이 서버의 시계)이라 앱의 시계가 달라도 같은 결과입니다. 지우기는 두 규칙과 상관없이 그대로 됩니다.
    // 서비스 봇 진행 카드(svcBots.js cardEditable): 실행 Mac 이 쥔 실행의 카드만 고쳐요. 실행이 길어도 고칠 수 있게 5분 규칙은 보지 않고,
    // 카드를 고쳐 사람·봇을 부르지 못하게 멘션·전체 언급·AI 호출은 받지 않아요(앞 판의 표시 그대로).
    const svcCard = !remove && !!m.author_is_ai && svc.cardEditable(m, user, svcDevice, svcLease);
    if (svcCard && aiPicked !== undefined) throw new HttpError(400, 'bad_ai_mentions', 'errors.bad_ai_mentions_2');
    const picked = svcCard ? undefined : rawPicked;
    const allPicked = svcCard ? undefined : rawAllPicked;
    if (!remove && m.author_is_ai && !svcCard) throw new HttpError(403, 'ai_not_editable', 'errors.ai_not_editable');
    if (!remove && !svcCard && !editWindowOpen(m.created_at, clock())) throw new HttpError(403, 'edit_window_passed', 'errors.edit_window_passed');
    if (remove) {
      // deleteSig: 글쓴이의 앱이 [방, 글, 글 식별자]에 서명한 값(있으면 보관해 받는 앱에 전합니다. 서버는 글 식별자를 몰라 확인하지 않습니다).
      q.deleteMessage.run(now(), typeof deleteSig === 'string' && SIGNATURE_RE.test(deleteSig) ? deleteSig : null, messageId);
      if (m.kind === 'chat') q.deleteDecisionAnswerSnapshot.run(messageId);
      q.dropPollVotes.run(messageId); // 투표를 지우면 누가 무엇을 골랐는지도 같은 묶음에서 지워요.
      q.dropReactions.run(messageId);
      q.dropReceipts.run(messageId);
      for (const f of q.filesOfMessage.all(messageId)) removeFile(f); // 지운 글의 첨부는 서버에서도 지웁니다.
      if (q.removePin.run(messageId).changes) broadcastPins(roomId); // 지운 글은 고정에서도 뺍니다.
      games.onMessageDeleted(messageId); // 게임 카드를 지우면 게임도 취소돼요(씨앗 공개).
    }
    else {
      // 고친 글도 지금 방 열쇠로 다시 잠가 올립니다(첨부의 이름·열쇠가 든 덩어리째).
      if (body === undefined || body === null || body === '') throw new HttpError(400, 'empty', 'errors.empty');
      requireDiskSpace();
      // 고친 글로 AI 를 다시 부르면(aiMentions) 새 글과 같은 확인을 거칩니다: 사람이 쓴 일반 글, 이 공간의 활성 구성원이 연결한 AI,
      // 이 채널에서 호출을 받을 기기, 그리고 이 글(스레드면 원글)을 받을 수 있고 이 글보다 앞서 AI 를 연결한 사람만.
      // 보내지 않으면(옛 앱·폰 앱) 아래에서 지금처럼 호출을 지웁니다. 확인은 글을 바꾸기 전에 해서, 거절되면 아무것도 바뀌지 않습니다.
      let aiMentions = [];
      if (aiPicked !== undefined) {
        if (m.kind !== 'chat') throw new HttpError(400, 'bad_ai_mentions', 'errors.bad_ai_mentions_3');
        aiMentions = aiMentionsOn(m, aiPicked, user.id);
        if (aiMentions.length) checkRate(user.id); // AI 를 부르는 수정은 새 글처럼 보내는 빠르기 한도에 셉니다.
      }
      // 서버가 내용을 이미 지운 글(모두 받았거나 보관 기한이 지남)도 작성자의 앱이 이 Mac 의 내용으로 다시 잠가 올립니다.
      // 고친 내용은 새 판이라, 받을 사람 모두가 다시 받아 확인할 때까지 서버가 갖고 있습니다.
      q.editMessage.run(sealedValue(body, SEALED_MAX), currentKey(roomId, keyVersion), now(), messageId);
      q.dropReceipts.run(messageId);
      // 부른 사람은 앱이 다시 골라 보낸 목록으로 바꾸고(보내지 않으면 그대로 둠), 새로 부른 사람에게만 알립니다.
      const meta = JSON.parse(m.meta || '{}');
      // 원문을 고치면 진행 중인 AI 호출은 stale 처리합니다(맡아 둔 기기의 답은 판 번호가 달라 거절). 이미 게시된 답변은 기록으로 남깁니다.
      delete meta.aiMentions;
      delete meta.aiMentionStates;
      delete meta.aiMentionClaims;
      // 고친 글이 다시 부른 AI 는 새 판에 대해 처음부터 기다립니다(이미 답한 AI 도 고친 내용에 다시 답함).
      // 앞 판 답의 재전송 번호(ai-mention-글-사람)를 지워야 대기 목록·맡기·답 올리기가 새 판을 처리합니다.
      // 앞 판을 맡았던 기기가 늦게 다시 보내는 답은 판 번호 확인(ai_mention_changed)에서 거절되어 두 번 올라가지 않습니다.
      if (aiMentions.length) {
        meta.aiMentions = aiMentions;
        meta.aiMentionStates = Object.fromEntries(aiMentions.map((id) => [String(id), 'pending']));
        for (const id of aiMentions) q.dropClientReceipt.run(id, roomId, `ai-mention-${messageId}-${id}`);
        recordBotCalls(roomId, user.id, messageId, aiMentions); // 고친 글로 다시 부른 것도 새로 부른 것처럼 사용 기록에 남겨요
      }
      const before = meta.mentions || [];
      const next = Array.isArray(picked) ? pickedMentions(picked, q.members.all(roomId).filter((m) => stillIn(roomId, m.user_id) || before.includes(m.user_id)), user.id) : before;
      if (next.length) meta.mentions = next; else delete meta.mentions;
      // 본문이 통째로 바뀌므로 나오는 사람도 통째로 바꿔요(보내지 않는 옛 앱은 이름을 글자 그대로 잠가 나오는 사람이 없어요)
      // 판정한 답글이면 판정 때의 글도 내보내기에 보이므로(approvedAnswer) 거기 나온 사람을 남겨요
      const judged = meta.people && q.snapshotRequestsOf.all(messageId).length ? meta.people : [];
      const people = [...new Set([...peopleOf(roomId, user.id, rawPeople, meta.people), ...judged])];
      if (people.length) meta.people = people; else delete meta.people;
      // 전체 언급(@ALL)도 고친 글을 따릅니다: 넣으면 표시하고 처음 켜질 때 모두에게 알리며, 빼면 표시를 지웁니다(보내지 않으면 그대로 둠).
      if (allPicked !== undefined && typeof allPicked !== 'boolean') throw new HttpError(400, 'bad_mention_all', 'errors.bad_mention_all');
      const room = q.room.get(roomId);
      const allBefore = meta.mentionAll === true;
      const allNow = typeof allPicked === 'boolean' ? allPicked && room?.kind !== 'dm' : allBefore;
      // 한 글에서 전체 알림은 한 번만: 뺐다가 다시 넣어도 다시 알리지 않게, 뺄 때 이미 알렸다는 표시를 남깁니다.
      const allFresh = allNow && !allBefore && !meta.mentionAllSent;
      if (allFresh) checkMentionAllRate(roomId, user.id);
      if (allBefore && !allNow) meta.mentionAllSent = true;
      if (allNow) meta.mentionAll = true; else delete meta.mentionAll;
      q.setMeta.run(JSON.stringify(meta), messageId);
      const called = next.filter((x) => !before.includes(x));
      if (allFresh) for (const id of readersOf(roomId, m.thread_id || messageId)) if (id !== user.id && !called.includes(id) && !before.includes(id)) called.push(id);
      for (const id of called) notifyUser(id, 'mention', { roomId, roomTitle: notifyTitle(room), messageId, ...(m.thread_id ? { threadId: m.thread_id } : {}), from: nameInRoom(roomId, user) });
    }
    const out = messageOut(messageId);
    broadcastMessage(roomId, out, 'message.updated');
    if (!remove && q.pin.get(messageId)) broadcastPins(roomId); // 공지로 올린 글을 고치면 열려 있는 화면의 공지 줄도 새 글로(지우면 위에서 이미 알림)
    // 댓글을 지우면 방 본문 원글의 "댓글 N개"도 맞춥니다.
    if (remove && m.thread_id) broadcastMessage(roomId, messageOut(m.thread_id), 'message.updated');
    // 채널에도 보낸 답글이면: 답글은 볼 수 없고 사본만 보는 사람(원글보다 늦게 들어옴)에게도 지워진 것을 알려요(번호만).
    if (remove && m.thread_id) {
      const told = new Set(readersOf(roomId, m.thread_id));
      for (const copy of q.threadCopies.all(messageId, roomId, m.author_id)) for (const id of readersOf(roomId, copy.id)) {
        if (!told.has(id)) { told.add(id); sendTo(id, { type: 'event', roomId, event: 'thread.reply_deleted', data: { id: messageId } }); }
      }
    }
    // 판정한 뒤 그 답글을 고치면 판정 기록(answerEdited)을 다시 보내 카드·판정 기록이 "판정 뒤 수정됨"을 바로 보이게 합니다.
    if (!remove && m.kind === 'chat') for (const { requestId } of q.snapshotRequestsOf.all(messageId)) broadcastDecision(roomId, requestId);
    return { message: out };
  }

  function removeFile(f) {
    try { rmSync(filePath(f), { force: true }); } catch {}
    q.deleteFile.run(f.id);
  }

  function decide(roomId, user, { requestId, outcome, body, keyVersion, expectedAnswerRev, files: rawFiles, people: rawPeople }) {
    requireMember(roomId, user.id);
    requireWritable(roomId);
    const request = q.message.get(Number(requestId));
    if (!request || request.room_id !== roomId || request.kind !== 'decision_request') throw new HttpError(404, 'no_request', 'errors.no_request');
    if (request.target_user_id !== user.id) throw new HttpError(403, 'not_decider', 'errors.not_decider_2');
    // 'chosen' 은 상담 요청의 답(POST /consults/:qid/answer)만 남깁니다. 판정 요청으로는 고를 수 없어요.
    if (outcome === 'chosen' || !OUTCOMES.includes(outcome)) throw new HttpError(400, 'bad_outcome', 'errors.bad_outcome');
    // 판정에 붙이는 첨부: 글의 첨부와 같은 규칙(이 방에 내가 올려 둔, 아직 어디에도 붙지 않은 파일, 5개까지).
    // 파일의 이름·열쇠는 판정 글의 잠긴 내용에 들어 있고, 파일은 방에 남는 판정 글에 붙어 그 글을 볼 수 있는 사람만 받습니다.
    const fileIds = Array.isArray(rawFiles) ? [...new Set(rawFiles.map(String))] : [];
    if (fileIds.length > FILES_PER_MESSAGE) throw new HttpError(400, 'too_many_files', 'errors.too_many_files', undefined, { filesPerMessage: FILES_PER_MESSAGE });
    const files = fileIds.map((id) => q.file.get(id));
    if (files.some((f) => !f || f.room_id !== roomId || f.uploaded_by !== user.id || f.message_id)) throw new HttpError(400, 'bad_file', 'errors.bad_file');
    requireDiskSpace();
    const prev = q.decisionByRequest.get(request.id);
    if (prev) throw new HttpError(409, 'decided', prev.outcome === 'superseded' ? 'errors.decided_2' : prev.outcome === 'closed' ? 'errors.decided_3' : 'errors.decided');
    const meta = JSON.parse(request.meta);
    if (requestOutdated(request, meta)) throw new HttpError(409, 'question_changed', 'errors.question_changed_2');
    // 제목과 메모는 판정하는 사람의 앱이 한 덩어리로 잠가 올립니다. 판정 기록과 방에 남는 판정 글에 같은 값을 둡니다.
    // 첨부가 있으면 그 이름·열쇠가 함께 잠기므로 글 하나와 같은 상한을 씁니다.
    const sealed = sealedValue(body, files.length ? SEALED_MAX : SEALED_SMALL_MAX);
    const version = currentKey(roomId, keyVersion);
    q.insertDecision.run(roomId, request.id, sealed, version, outcome, user.id, now());
    const people = peopleOf(roomId, user.id, rawPeople, meta.people);
    if (people.length) q.setDecisionPeople.run(JSON.stringify(people), request.id);
    if (meta.direct) {
      const answer = q.message.get(meta.draftId);
      if (!answer || answer.room_id !== roomId || answer.kind !== 'chat' || answer.deleted ||
          answer.author_id !== request.target_user_id ||
          (answer.thread_id !== meta.questionId && JSON.parse(answer.meta || '{}').replyTo !== meta.questionId) ||
          !canRead(answer, user.id) || (expectedAnswerRev !== undefined && answer.body_rev !== expectedAnswerRev)) {
        throw new HttpError(409, 'answer_changed', 'errors.answer_changed');
      }
      q.insertDecisionAnswerSnapshot.run(request.id, roomId, answer.id, answer.author_id, answer.body, answer.key_version, answer.body_rev, answer.created_at);
    }
    const { dueSent, people: _asked, ...shown } = meta; // 기한 알림을 보냈는지는 요청 글에서만 씁니다.
    const r = q.insertMessage.run(roomId, 'decision', user.id, 0, request.author_role, meta.askerId, request.id, sealed, version,
      JSON.stringify({ ...shown, ...(people.length ? { people } : {}), outcome, requestId: request.id, ...(files.length ? { files: files.map(fileOut) } : {}) }), now(), null);
    for (const f of files) q.attachFile.run(Number(r.lastInsertRowid), f.id);
    q.touchRoom.run(now(), roomId);
    const decision = decisionOut(q.decisionByRequest.get(request.id));
    const msg = messageOut(Number(r.lastInsertRowid));
    broadcastMessage(roomId, msg);
    broadcastDecision(roomId, request.id);
    const room = q.room.get(roomId);
    if (meta.askerId !== user.id) notifyUser(meta.askerId, 'decision', { roomId, roomTitle: notifyTitle(room), messageId: msg.id, from: nameInRoom(roomId, user), outcome });
    return { decision, message: msg };
  }

  // Only the recipient may adopt their edited reply as the final answer.
  // All three public records and the retry receipt commit together.
  function recordDecisionReply(roomId, questionId, user, input) {
    visibleRoom(roomId, user.id);
    requireMember(roomId, user.id);
    const { clientId, expectedQuestionRev, outcome = 'approve' } = input; // 고른 판정을 보내지 않는 옛 앱: 답을 그대로 결정으로 남김(byReply, "답변으로 정함")
    if (typeof clientId !== 'string' || !CLIENT_ID_RE.test(clientId)) throw new HttpError(400, 'bad_client_id', 'errors.bad_client_id');
    if (!['approve', 'conditional', 'reject'].includes(outcome)) throw new HttpError(400, 'bad_outcome', 'errors.bad_outcome');
    const prior = postedMessages(roomId, user.id, clientId);
    if (prior.length) {
      const [reply, request, decision] = prior;
      if (reply.threadId !== questionId || request?.kind !== 'decision_request' || decision?.kind !== 'decision' ||
          decision.parentId !== request.id || request.meta?.questionRev !== expectedQuestionRev) {
        throw new HttpError(409, 'post_unavailable', 'errors.post_unavailable');
      }
      return { messages: prior, decision: decisionOut(q.decisionByRequest.get(request.id)), repeated: true };
    }
    requireOpenQuestion(roomId, questionId, user.id, user.id);
    const question = q.message.get(questionId);
    const meta = JSON.parse(question.meta || '{}');
    if (!meta.needsDecision || meta.consult || q.hasBlock.get(user.id, question.author_id)) throw new HttpError(409, 'question_unavailable', 'errors.question_unavailable');
    if (expectedQuestionRev !== question.body_rev) throw new HttpError(409, 'question_changed', 'errors.question_changed');
    const settledHere = q.questionDecisionRows.all(roomId, JSON.stringify([questionId])).some(row =>
      row.target_user_id === user.id && row.outcome && row.outcome !== 'superseded' &&
      !outdatedBasis(JSON.parse(row.meta), row.created_at, {needsDecision: true, bodyRev: question.body_rev, editedAt: question.edited_at}));
    if (settledHere) throw new HttpError(409, 'decided', 'errors.decided');
    const { messages } = postMessage(roomId, user, { kind: 'chat', threadId: questionId, clientId, expectedQuestionRev,
      body: input.body, requestBody: input.requestBody, keyVersion: input.keyVersion, files: input.files, people: input.people }, null, true);
    const request = messages[1];
    if (!request || request.kind !== 'decision_request') throw new HttpError(409, 'no_request', 'errors.no_request');
    const settled = decide(roomId, user, { requestId: request.id, outcome, body: input.decisionBody, keyVersion: input.keyVersion, expectedAnswerRev: 0, people: input.decisionPeople });
    const ids = [messages[0].id, request.id, settled.message.id];
    q.setClientReceiptMessages.run(JSON.stringify(ids), user.id, roomId, clientId);
    return { messages: postedMessages(roomId, user.id, clientId), decision: settled.decision };
  }

  // ---------- 상담 요청 ----------
  // 상담 요청: 판정이 필요한 질문 하나(meta.consult)에 받은 한 사람만 답합니다(고른 결과 'chosen'). 시간이 지나도 서버가 저절로 정하지 않습니다.
  // 답(answer)과 닫기(close)는 같은 질문에 대한 조건부 한 트랜잭션이라 둘 중 하나만 이깁니다.
  function consultOf(roomId, user, questionId) {
    requireMember(roomId, user.id);
    requireWritable(roomId);
    const question = q.message.get(Number(questionId));
    const meta = question ? JSON.parse(question.meta || '{}') : {};
    if (!question || question.room_id !== roomId || question.kind !== 'question' || !meta.consult || !canRead(question, user.id)) throw new HttpError(404, 'no_message', 'errors.no_message_3');
    if (question.deleted) throw new HttpError(409, 'question_deleted', 'errors.question_deleted');
    return { question, meta };
  }
  function consultRevision(question, expectedRev) {
    if (!Number.isSafeInteger(expectedRev) || expectedRev < 0) throw new HttpError(400, 'bad_revision', 'errors.bad_revision');
    checkQuestionRevision(question, expectedRev);
  }
  // 질문을 닫고(meta.closed) 받은 사람 앞의 요청과 'closed' 판정을 남깁니다. 부르는 쪽이 트랜잭션 안에서 부릅니다.
  function closeConsult(roomId, question, meta, { actor, role, requestBody, keyVersion, people: rawPeople }) {
    q.setMeta.run(JSON.stringify({ ...meta, closed: true }), question.id);
    const people = peopleOf(roomId, actor.id, rawPeople, meta.people);
    const reqMeta = { questionId: question.id, questionRev: question.body_rev || 0, consult: true, askerId: question.author_id, askerIsAi: !!question.author_is_ai,
      askerRole: question.author_role, decisionKind: meta.decisionKind || 'tech', ...(meta.dueAt ? { dueAt: meta.dueAt } : {}), ...(people.length ? { people } : {}) };
    const r = q.insertMessage.run(roomId, 'decision_request', actor.id, 0, role, question.target_user_id, question.id, requestBody, keyVersion, JSON.stringify(reqMeta), now(), null);
    const requestId = Number(r.lastInsertRowid);
    q.insertDecision.run(roomId, requestId, '', 0, 'closed', actor.id, now());
    q.touchRoom.run(now(), roomId);
    broadcastMessage(roomId, messageOut(requestId));
    broadcastMessage(roomId, messageOut(question.id), 'message.updated'); // 기다리는 사람 화면이 "닫혔어요"로 바뀌게
    broadcastDecision(roomId, requestId);
    return requestId;
  }
  function answerConsult(roomId, user, questionId, { requestBody, body, keyVersion, expectedRev, files: rawFiles, people: rawPeople }) {
    const me = requireMember(roomId, user.id);
    hit(`consult:${user.id}`, 30, 'errors.too_fast_17');
    const { question, meta } = consultOf(roomId, user, questionId);
    const targets = targetIdsOf(question, meta);
    if (targets.length !== 1 || targets[0] !== user.id) throw new HttpError(403, 'consult_not_target', 'errors.consult_not_target');
    if (meta.closed || q.consultDecision.get(roomId, question.id)) throw new HttpError(409, 'decided', meta.closed ? 'errors.decided_3' : 'errors.decided');
    consultRevision(question, expectedRev);
    const fileIds = Array.isArray(rawFiles) ? [...new Set(rawFiles.map(String))] : [];
    if (fileIds.length > FILES_PER_MESSAGE) throw new HttpError(400, 'too_many_files', 'errors.too_many_files', undefined, { filesPerMessage: FILES_PER_MESSAGE });
    const files = fileIds.map((id) => q.file.get(id));
    if (files.some((f) => !f || f.room_id !== roomId || f.uploaded_by !== user.id || f.message_id)) throw new HttpError(400, 'bad_file', 'errors.bad_file');
    requireDiskSpace();
    const sealedRequest = sealedValue(requestBody, SEALED_SMALL_MAX);
    const sealed = sealedValue(body, files.length ? SEALED_MAX : SEALED_SMALL_MAX);
    const version = currentKey(roomId, keyVersion);
    // 묻는 사람이 이미 방을 나갔으면 답을 보내지 않고 상담을 닫습니다(나간 사람에게 판정 글이 가지 않게). 닫힘은 남기고 답에는 409 로 알립니다.
    if (!memberIds(roomId).has(question.author_id)) { // 줄 그대로: 1:1 대화에서 잠시 빠진 사람의 상담은 닫지 않아요
      const requestId = closeConsult(roomId, question, meta, { actor: user, role: me.role, requestBody: sealedRequest, keyVersion: version, people: rawPeople });
      return { failed: new HttpError(409, 'decided', 'errors.decided_3', { decision: decisionOut(q.decisionByRequest.get(requestId), user.id) }) };
    }
    const people = peopleOf(roomId, user.id, rawPeople, meta.people);
    const reqMeta = { questionId: question.id, questionRev: question.body_rev || 0, consult: true, askerId: question.author_id, askerIsAi: !!question.author_is_ai,
      askerRole: question.author_role, decisionKind: meta.decisionKind || 'tech', ...(meta.dueAt ? { dueAt: meta.dueAt } : {}), ...(people.length ? { people } : {}) };
    const rq = q.insertMessage.run(roomId, 'decision_request', user.id, 0, me.role, user.id, question.id, sealedRequest, version, JSON.stringify(reqMeta), now(), null);
    const requestId = Number(rq.lastInsertRowid);
    q.insertDecision.run(roomId, requestId, sealed, version, 'chosen', user.id, now());
    if (people.length) q.setDecisionPeople.run(JSON.stringify(people), requestId);
    const r = q.insertMessage.run(roomId, 'decision', user.id, 0, me.role, question.author_id, requestId, sealed, version,
      JSON.stringify({ ...reqMeta, outcome: 'chosen', requestId, ...(files.length ? { files: files.map(fileOut) } : {}) }), now(), null);
    for (const f of files) q.attachFile.run(Number(r.lastInsertRowid), f.id);
    q.touchRoom.run(now(), roomId);
    const request = messageOut(requestId);
    const message = messageOut(Number(r.lastInsertRowid));
    broadcastMessage(roomId, request);
    broadcastMessage(roomId, message);
    broadcastDecision(roomId, requestId);
    if (question.author_id !== user.id) notifyUser(question.author_id, 'decision', { roomId, roomTitle: notifyTitle(q.room.get(roomId)), messageId: message.id, from: nameInRoom(roomId, user), outcome: 'chosen' });
    return { request, decision: decisionOut(q.decisionByRequest.get(requestId)), message };
  }
  function closeConsultRoute(roomId, user, questionId, { requestBody, keyVersion, expectedRev, people: rawPeople }) {
    const me = requireMember(roomId, user.id);
    hit(`consult:${user.id}`, 30, 'errors.too_fast_17');
    const { question, meta } = consultOf(roomId, user, questionId);
    if (question.author_id !== user.id) throw new HttpError(403, 'consult_not_asker', 'errors.consult_not_asker');
    const done = q.consultDecision.get(roomId, question.id);
    if (done) throw new HttpError(409, 'decided', done.outcome === 'closed' ? 'errors.decided_3' : 'errors.decided', { decision: decisionOut(done, user.id) });
    consultRevision(question, expectedRev);
    const sealedRequest = sealedValue(requestBody, SEALED_SMALL_MAX);
    const version = currentKey(roomId, keyVersion);
    const requestId = closeConsult(roomId, question, meta, { actor: user, role: me.role, requestBody: sealedRequest, keyVersion: version, people: rawPeople });
    return { decision: decisionOut(q.decisionByRequest.get(requestId), user.id) };
  }

  function roomsFor(user, archived, opts) {
    return roomsOut(user, q.rooms.all(user.id, user.id, user.id, user.id, user.id, archived ? 1 : 0), opts);
  }
  // 1:1 대화 줄의 dm.spaceIds(설계 H2): 내 공간 가운데 상대가 구성원인 공간(메모리의 공간 구성원으로 셈). 앱은 공간 목록의 memberIds 대신 이 값으로
  // 팀 공간 보기에 이 대화를 보일지, 대화를 열 때 맞출 공간을 정해요. 상대를 모르면(지운 계정 등) 빈 목록이에요.
  const withDmSpaces = (dm, userId) => (dm ? { ...dm, spaceIds: dm.userId ? userSpaces(userId).filter((sid) => spaceIds(sid).has(dm.userId)) : [] } : dm);
  // ROOMS_SQL(·ROOMS_BY_IDS_SQL) 줄을 방 목록 응답 줄로 바꿔요. dmSpaces: 1:1 대화 줄에 dm.spaceIds 를 싣는지(쪽 모드·ids·dmSpaces=1, 옛 응답에는 없음).
  function roomsOut(user, rows, { dmSpaces = false } = {}) {
    // 마지막 글 미리보기도 내가 받을 수 있는 글에서만 고릅니다(방마다 묻지 않고 한 번에).
    const lasts = new Map(q.lastMessages.all(JSON.stringify(rows.filter((r) => r.my_ai).map((r) => [r.id, r.my_from_id || 0])), user.id).map((m) => [m.room_id, m]));
    return rows.map((r) => {
      const last = r.my_ai ? lasts.get(r.id) || null : null;
      const dm = dmSpaces ? withDmSpaces(dmOf(r, user.id), user.id) : dmOf(r, user.id);
      return {
        ...(dm ? { dm, ...(companyRoom(r.id) ? { companyPlace: true } : {}) } : {}), // companyPlace: 1:1 대화는 놓인 워크스페이스로는 알 수 없어 줄마다(채널은 워크스페이스의 값을 씀)
        favorite: !!r.favorite, muted: !!r.muted, mute: muteModeOf(r),
        id: r.id, spaceId: r.space_id, title: dm ? dm.name : r.title, description: r.description, kind: r.kind, visibility: r.visibility, stage: r.stage, flow: !!r.flow, archived: !!r.archived,
        updatedAt: r.updated_at, activeAt: r.active_at, stageAt: r.stage_at || null, createdBy: r.created_by, memberCount: r.member_count, joined: !!r.my_ai, myRole: r.my_role, myAi: r.my_ai,
        canArchive: !dm && !!r.my_ai && canArchive(r, user), // [보관]/[보관 해제]를 보일지(만든 사람이 공간에서 빠진 방의 공간 관리자 포함)
        // 이 방의 AI(안 씀 포함)를 스스로 정했는지: 앱이 고르지 않은 방만 기본 AI로 맞추는 데 씁니다(작업 흐름 채널에 초대받은 경우 등).
        ...(r.my_ai ? { myAiChosen: !!r.my_ai_chosen } : {}),
        ...(r.my_ai && r.my_from_id ? { fromId: r.my_from_id } : {}), // 내 시작점: 이 번호까지의 글은 나에게 주지 않아요. 앱이 그 앞 스레드에 남은 쓰던 글을 치워요
        // 내 구성원 줄의 agent 칸('on'·'off', 정한 적이 없으면 없음): 앱이 방을 훑을 때 지금 참여와 다르면 다시 보내요.
        ...(r.my_ai && (r.my_agent === 'on' || r.my_agent === 'off') ? { myAgent: r.my_agent } : {}),
        unread: r.my_ai ? r.unread + r.thread_unread : 0, openRequests: r.open_requests,
        ...(r.my_ai ? { lastReadId: r.last_read_id } : {}), // 내가 어디까지 읽었는지: 앱의 종이 읽은 멘션과 그 뒤에 온 멘션을 갈라요
        mentions: r.my_ai ? r.mentions : 0, // 안 읽은 글 가운데 나를 부른 글(방 본문만. 스레드 댓글은 안 읽은 수에만 셈)
        // 마지막 글(잠긴 채로). 목록에 보이는 미리보기는 앱이 풀어서 만듭니다. 봇 글이면 글쓴이의 봇 별칭(authorBotAlias)도 실어 목록에서도 봇 이름이 같게 보여요.
        // 서비스 봇 글(meta.svcBot)은 봇 이름으로 보이므로 별칭을 싣지 않아요.
        last: last ? (() => { const out = rowMessage(last); return { ...out, ...(last.author_is_ai && last.author_bot_alias && !out.meta?.svcBot ? { authorBotAlias: last.author_bot_alias } : {}) }; })() : null,
      };
    });
  }

  // 방 목록 쪽 받기(GET /api/rooms?limit=&cursor=&counts=1, 설계 H4a·6장·7장). 옛 앱은 매개변수를 보내지 않아 roomsFor 로 예전 그대로 받아요.
  // - 순서는 예전과 같아요: 보통 목록은 (activeAt, id), 보관함은 (updated_at, activeAt, id) 내림차순이에요.
  // - 첫 쪽(cursor 없음)은 맨 앞 limit 개에 더해, 그 뒤의 방 가운데 아래 묶음마다 목록 순서로 최대 ROOM_GROUP_MAX 개를 함께 실어요(설계 7장, 화면 위쪽 묶음에 바로 필요해서).
  //   여러 묶음에 드는 방은 한 번만, 목록 순서로 실어요. 보관함에는 함께 싣는 방이 없어요(배지에 쓰지 않음).
  // - 다음 쪽(cursor 있음)은 아무 방도 빼지 않고 맨 앞 limit 개의 마지막 줄부터 최근 순으로 이어요. 그래서 첫 쪽에 함께 실은 방은 제자리에서 다시 올 수 있고
  //   (앱 pager 가 id 로 합쳐요), 쪽 사이에 읽음·즐겨찾기가 바뀌어도 빠지는 방이 없어요. 다음 쪽끼리는 겹치지 않아요.
  // - 새 글이 온 방은 맨 앞으로 가므로 실시간 사건으로 받아요(쪽으로 다시 받지 않음).
  // - 첫 쪽에 counts=1 이면 막대·공간 배지 수를 줘요(앱 badgeCount·railCounts·spaceBadges 와 같은 규칙, 방해 금지 같은 설정은 앱이 곱해요).
  //   배지는 함께 실은 방의 상한과 관계없이 모든 방을 세요. 보관함(archived=1)에는 counts 를 주지 않아요(400).
  const ROOM_PAGE_MAX = 100; // 사람이 스크롤하는 목록(설계 6장): 앱 기본 30, 서버 최대 100
  const ROOM_PAGE_DEFAULT = 30;
  const ROOM_GROUP_MAX = 30; // 첫 쪽에 함께 싣는 묶음마다 최대(설계 7장)
  const ROOM_IDS_MAX = 100;
  // 첫 쪽에 함께 싣는 묶음: 즐겨찾기, 안 읽은 방(스레드·멘션 포함), 내 판정을 기다리는 요청이 있는 방.
  // 안 읽은 방은 알림 끈 방을 빼요(앱 unreadRooms·countsUnread, notifyRules.mjs 와 같음). 기다리는 요청은 알림을 꺼도 넣어요.
  const ROOM_GROUPS = [
    (r) => !!r.favorite,
    (r) => !r.muted && r.unread + r.thread_unread > 0,
    (r) => r.open_requests > 0,
  ];
  function roomExtras(rest) {
    const take = new Set();
    for (const inGroup of ROOM_GROUPS) {
      let n = 0;
      for (const r of rest) {
        if (n >= ROOM_GROUP_MAX) break;
        if (inGroup(r)) { take.add(r.id); n += 1; }
      }
    }
    return rest.filter((r) => take.has(r.id));
  }
  function roomsPage(user, { archived, limit, cursor, counts }) {
    const me = user.id;
    const arch = archived ? 1 : 0;
    // 범위 이름의 2: 다음 쪽이 함께 실은 방을 빼던 예전 커서(rooms:0·rooms:1)와 섞이지 않게 바꿨어요(예전 커서는 400 bad_cursor).
    const scope = archived ? 'rooms2:1' : 'rooms2:0';
    const shape = archived ? ['str', 'str', 'int'] : ['str', 'int'];
    const keyOf = (r) => (archived ? [r.updated_at, r.active_at, r.id] : [r.active_at, r.id]);
    const after = decodeCursor(cursor, scope, shape);
    let rows;
    let last;
    let hasMore;
    let badges = null;
    let fullRows = null; // 이미 ROOMS_SQL 의 줄이면(방이 적은 사람) 다시 읽지 않아요
    if (!after) {
      // 방이 쪽 크기의 3배 이하인 사람은 전체 줄을 한 번에 읽는 쪽이 가벼워요(가벼운 값 → 고른 줄 다시 읽기는 거의 같은 일을 두 번 해요).
      // 두 길의 줄 모양·값은 같아요(같은 식, test/roomsPaging.test.js). 많이 든 사람은 가벼운 값만 모두 읽고 고른 줄만 다시 읽어요.
      const small = q.myRoomCount.get(me).n <= limit * 3;
      const all = small ? q.rooms.all(me, me, me, me, me, arch) : q.roomStats.all(me, me, me, me, me, arch);
      const top = all.slice(0, limit);
      const rest = all.slice(limit);
      const extras = archived ? [] : roomExtras(rest);
      hasMore = extras.length < rest.length; // 남은 방을 모두 함께 실었으면 다음 쪽이 없어요
      rows = [...top, ...extras];
      last = top.at(-1);
      if (small) fullRows = rows;
      if (counts) badges = roomCounts(user, all);
    } else {
      const keys = (archived ? q.roomKeysArchived : q.roomKeys).all(me, me, arch, ...after, limit + 1);
      hasMore = keys.length > limit;
      rows = keys.slice(0, limit);
      last = rows.at(-1);
    }
    if (!fullRows) {
      const full = new Map(q.roomsByIds.all(me, me, me, me, me, arch, JSON.stringify(rows.map((r) => r.id))).map((r) => [r.id, r]));
      fullRows = rows.map((r) => full.get(r.id)).filter(Boolean);
    }
    const more = !!(hasMore && last);
    // 이 목록은 내림차순이라 커서의 문자열 키가 잘리면 방이 빠져요(paging.mjs encodeCursor). exact 로 잘리지 않게 막아요(시각은 24자라 잘릴 일이 없음).
    // 그래도 막혀 던지면 500 이 되니 어느 방의 어떤 키였는지 운영 로그에 남겨요(키 길이만, 값은 남기지 않음).
    let next = null;
    if (more) {
      try { next = encodeCursor(scope, keyOf(last), { exact: true }); } catch (e) {
        logLine('error', 'room_page_cursor_failed', { userId: me, roomId: last.id, archived: !!archived, keyLengths: keyOf(last).map((k) => String(k ?? '').length), err: errInfo(e) });
        throw e;
      }
    }
    return { rooms: roomsOut(user, fullRows, { dmSpaces: true }), next, hasMore: more, ...(badges ? { counts: badges } : {}) };
  }
  // 막대 배지(home·channel·dm)와 공간 배지(bySpace): 앱의 badgeCount·railCounts(navLists.js)·spaceBadges(spaces.js)를 그대로 옮겼어요.
  // unread(channel·dm)·mentions 는 폰 아래 탭 숫자(tabCounts: 알림 끈 방을 뺀 안 읽은 글, 기다리는 요청은 세지 않음, 채널 멘션)와 같아요.
  // bySpace 의 fav(즐겨찾기 채널의 안 읽음)·dmUnread·dmWaiting(그 공간에 보이는 1:1 대화, dm.spaceIds 와 같은 규칙)은
  // 앱이 받은 줄과 상관없이 접힌 묶음 배지(spaceGroups.js liveGroupUnread)와 '다른 곳' 표시(spaces.js elsewhereFromCounts)를 세는 데 써요.
  // 방해 금지·배지 끄기 같은 기기 설정은 앱이 곱해요. 1:1 대화는 여러 공간에 보일 수 있어 전체 워크스페이스에만 세요.
  function roomCounts(user, rows) {
    const spaces = q.mySpaces.all(user.id);
    const homeId = spaces.find((sp) => sp.is_default)?.id;
    const bySpace = {};
    for (const sp of spaces) bySpace[sp.id] = { unread: 0, waiting: 0, fav: 0, dmUnread: 0, dmWaiting: 0 };
    // unread: 기다리는 요청을 빼고 안 읽은 글만(알림 끈 방 제외) 종류별로, mentions: 채널의 나를 부른 안 읽은 글(알림 끈 방도 셈)
    // — 폰 아래 탭 숫자(mobile navLists.js tabCounts)가 이 값을 써요.
    const out = { home: 0, channel: 0, dm: 0, bySpace, unread: { channel: 0, dm: 0 }, mentions: 0 };
    const mine = userSpaces(user.id); // 1:1 대화가 보일 공간 후보(내 공간), 방마다 다시 읽지 않게 한 번만
    for (const r of rows) {
      const unread = r.unread + r.thread_unread;
      const badge = (!r.archived && !r.muted ? unread : 0) + (r.open_requests || 0);
      const dm = isDm(r);
      out.home += badge;
      out[dm ? 'dm' : 'channel'] += badge;
      if (!r.archived && !r.muted) out.unread[dm ? 'dm' : 'channel'] += unread;
      if (!r.archived && !dm) out.mentions += r.mentions || 0;
      const b = bySpace[dm ? homeId : r.space_id];
      if (b) {
        b.unread += r.muted ? 0 : unread;
        b.waiting += r.open_requests || 0;
        if (!dm && r.favorite && !r.muted) b.fav += unread;
      }
      // 1:1 대화가 보이는 공간: 상대가 구성원인 내 공간(withDmSpaces 와 같음). 배지에 더할 것이 있는 대화만 상대를 찾아요.
      const dmBadge = (r.muted ? 0 : unread) + (r.open_requests || 0);
      if (dm && dmBadge) {
        const peer = q.dmPeer.get(r.id, user.id);
        for (const sid of peer ? mine.filter((id) => spaceIds(id).has(peer.id)) : []) {
          const d = bySpace[sid];
          if (!d) continue;
          d.dmUnread += r.muted ? 0 : unread;
          d.dmWaiting += r.open_requests || 0;
        }
      }
    }
    return out;
  }
  // 받은 범위 밖 방의 줄(이름 찾기·알림): ids=1,2,3(최대 100). 내가 구성원인 방만, 보관한 방도 함께 줘요. 순서는 받은 번호 순서예요.
  function roomsByIds(user, raw) {
    const parts = String(raw).split(',');
    if (parts.length > ROOM_IDS_MAX || parts.some((x) => !/^[1-9][0-9]{0,15}$/.test(x) || !Number.isSafeInteger(Number(x)))) throw new HttpError(400, 'bad_rooms', 'errors.bad_rooms');
    const ids = [...new Set(parts.map(Number))];
    const me = user.id;
    const json = JSON.stringify(ids);
    const rows = new Map([0, 1].flatMap((arch) => q.roomsByIds.all(me, me, me, me, me, arch, json)).map((r) => [r.id, r]));
    return roomsOut(user, ids.map((id) => rows.get(id)).filter(Boolean), { dmSpaces: true });
  }

  // ---------- 내 차례·판정 기한 ----------
  // 질문을 받은 한 사람이 지금 어떤 상태인지: 방을 나감(gone) / 답을 기다림(waiting) / AI 답을 올리지 않기로 함(closed)
  // / 답은 왔고 판정을 기다림(decision) / 끝남(answered)
  function targetState(question, meta, userId) {
    if (!stillIn(question.room_id, userId)) return 'gone';
    // 상담 요청은 AI 답 없이 받은 사람이 고르면 끝납니다.
    // 스레드 댓글·답장은 상담 요청의 답이 아닙니다: 상태는 상담 판정(고름·닫힘)과 닫힘 표시에서만 옵니다.
    if (meta.consult) {
      const done = q.consultDecision.get(question.room_id, question.id);
      if (done) return done.outcome === 'closed' ? 'closed' : 'answered';
      return meta.closed ? 'closed' : 'waiting';
    }
    if (q.hasAnswerBy.get({ $room: question.room_id, $target: userId, $question: question.id })) {
      const request = meta.needsDecision && q.openRequestsForQuestion.all(question.room_id, question.id, userId)[0];
      if (!request) return 'answered';
      return outdatedBasis(JSON.parse(request.meta), request.created_at, { bodyRev:question.body_rev, editedAt:question.edited_at, needsDecision:true }) ? 'outdated' : 'decision';
    }
    if (meta.closed || (meta.closedBy || []).includes(userId)) return 'closed';
    return 'waiting';
  }
  function myTurn(user, locale = 'ko') {
    const since = new Date(Date.now() - MY_TURN_DAYS * DAY_MS).toISOString();
    const base = (m, meta) => ({
      roomId: m.room_id, roomTitle: m.room_kind === 'dm' ? errorText(locale, 'server.dm.with', { name: dmOf({ id: m.room_id, kind: 'dm' }, user.id, locale).name }) : m.room_title,
      spaceId: m.space_id, spaceName: m.space_name, messageId: m.id, createdAt: m.created_at, dueAt: meta.dueAt || null,
      // 제목은 앱이 이 잠긴 글을 풀어 채웁니다(판정 요청은 그 제목, 질문은 첫 줄).
      // authorId: 잠긴 글 안에 적힌 글쓴이와 앱이 견줍니다(같은 방의 다른 글과 맞바꾼 것을 알아봄).
      kind: m.kind, authorId: m.author_id, body: m.body, keyVersion: m.key_version, ...namesIn(companyRoom(m.room_id), meta.people),
    });
    // (가) 내 판정을 기다리는 요청
    const decisions = q.turnRequests.all({ $me: user.id }).map((m) => {
      const meta = JSON.parse(m.meta || '{}');
      const asker = meta.askerId ? q.userById.get(meta.askerId) : null;
      // direct: 내가 직접 쓴 답글에서 생긴 요청(방 내용의 openRequests 와 같은 값). 폰 스레드가 "답글만으로는 판정이 끝나지 않아요" 줄을 이 요청에만 띄워요.
      return { type: 'decision', ...base(m, meta), decisionKind: meta.decisionKind || 'tech', ...(asker ? { ...senderOf(asker.id, nameInRoom(m.room_id, asker), !!meta.askerIsAi), fromId: asker.id } : { from: '' }), ...(meta.direct ? { direct: true } : {}), ...(Number.isSafeInteger(meta.questionRev) ? { questionRev: meta.questionRev } : {}), ...(requestOutdated(m, meta) ? { outdatedQuestion: true } : {}) };
    });
    // (나) 나에게 온 질문 가운데 답이 없는 것
    const questions = q.turnQuestions.all({ $me: user.id, $since: since }).map((m) => {
      const meta = JSON.parse(m.meta || '{}');
      return { type: 'question', ...base(m, meta), needsDecision: !!meta.needsDecision, ...senderOf(m.author_id, nameAt(companyRoom(m.room_id), m.author_id, m.author_name), !!m.author_is_ai) };
    });
    // (다) 내가 한 질문 가운데 답이나 판정이 아직 없는 것(받은 사람마다 따로 봅니다)
    const waiting = [];
    const waitingLimit = 200;
    let waitingHasMore = false;
    for (const m of q.turnAsked.iterate({ $me: user.id, $since: since })) {
      const meta = JSON.parse(m.meta || '{}');
      const waitingFor = [];
      for (const id of targetIdsOf(m, meta)) {
        const state = targetState(m, meta, id);
        if (state === 'waiting' || state === 'decision' || state === 'outdated') {
          waitingFor.push({ userId: id, name: shownNameOf(id, m.room_id), what: state === 'waiting' ? 'answer' : 'decision',
            ...(state === 'outdated' ? { outdatedQuestion: true } : {}) });
        }
      }
      if (!waitingFor.length) continue;
      if (waiting.length === waitingLimit) {
        waitingHasMore = true;
        break;
      }
      waiting.push({ type: 'waiting', ...base(m, meta), needsDecision: !!meta.needsDecision, waitingFor });
    }
    // (라) 내 차례가 된 단계: 내가 지금 단계의 담당자이고, 그 단계에 끝나지 않은 할 일이 있거나 아직 할 일이 없는 방
    const stages = [];
    const advances = [];
    for (const r of q.turnRooms.all(user.id)) {
      const list = stagesOf(r);
      const at = list.findIndex((s) => s.id === r.stage);
      if (at < 0) continue;
      const n = q.stageTaskCounts.get(r.id, r.stage, user.id);
      const members = flowMembers(r.id);
      const last = at === list.length - 1;
      const judged = stageMode(list[at], members, last) === 'judged';
      const tasks = flowTasks(r.id);
      const passes = flowPasses(r.id);
      // 넘길 차례: 넘기기 조건이 찼고(끝나지 않은 할 일이 없고, 응답할 사람이 모두 응답했거나 기다리는 시간이 지남) 내가 물음을 받을 사람
      const adv = advanceState({ room: flowRoom(r), members, tasks, passes, ...flowWaits });
      if (adv.ready && (adv.askIds.includes(user.id) || adv.open)) {
        advances.push({ type: 'advance', roomId: r.id, roomTitle: r.title, spaceId: r.space_id, spaceName: r.space_name, stageId: r.stage, stageLabel: list[at].label, stageIndex: at, nextLabel: adv.to.label, empty: adv.empty, ...(adv.unanswered ? { unanswered: true } : {}), updatedAt: r.stage_at || r.updated_at }); // 그 단계가 시작된 시각(링크·지침을 바꿔도 그대로)
      } else if (!adv.ready && adv.until && (adv.opening || stageResponded(user.id, r.stage, r.stage_seq || 0, tasks, passes))) {
        // 아직 기다리는 중: 조건이 시간으로 풀리는 때(until)를 알려, 앱이 다시 켜졌을 때도 그때 다시 확인하게 합니다(화면에는 보이지 않는 줄).
        advances.push({ type: 'advance', pending: true, roomId: r.id, stageId: r.stage, until: new Date(adv.until).toISOString(), updatedAt: r.stage_at || r.updated_at }); // 그 단계가 시작된 시각(링크·지침을 바꿔도 그대로)
      }
      // 내 차례: 내가 이 단계에 응답할 사람이고, 이번 방문에서 아직 응답하지 않았거나(할 일도 "할 일 없음" 표시도 없음) 끝나지 않은 내 할 일이 있음
      if (!stageResponders(list[at], members, last).includes(user.id)) continue;
      // 같은 역할의 다른 사람이 맡았으면(맡기) 응답한 것으로 봅니다.
      if (stageCovered(user.id, list[at], { members, tasks, passes, stageSeq: r.stage_seq || 0, last }) && !n.mine) continue;
      stages.push({ type: 'stage', roomId: r.id, roomTitle: r.title, spaceId: r.space_id, spaceName: r.space_name, stageId: r.stage, stageLabel: list[at].label, stageIndex: at, tasks: n.total, openTasks: n.open, myOpenTasks: n.mine, ...(judged ? { judged: true } : {}), updatedAt: r.stage_at || r.updated_at }); // 그 단계가 시작된 시각(링크·지침을 바꿔도 그대로)
    }
    // (마) 대화방 게임에서 내 행동을 기다리는 것(공개 상태만, 제목은 앱이 카드 글을 풀어 채움)
    const gameTurns = games.turnsFor(user.id).map((g) => {
      const room = q.room.get(g.roomId);
      return { type: 'game', roomId: g.roomId, roomTitle: room ? notifyTitle(room) : '', spaceId: room?.space_id ?? null, messageId: g.id, gameType: g.type, deadline: g.deadline, updatedAt: g.startedAt || g.createdAt };
    });
    return { now: now(), decisions, questions, waiting, ...(waiting.length === waitingLimit ? { waitingHasMore } : {}), stages, advances, games: gameTurns };
  }
  // 판정 기한 알림: 기한 하루 전(soon)과 지난 직후(over)에 판정할 사람에게 한 번씩 알립니다.
  // 그 사람이 접속해 있을 때만 보내고 보냈다고 적어 두므로, 꺼 두었던 사람은 다음에 켰을 때 받습니다.
  function checkDue(nowMs = Date.now()) {
    const phaseOf = (dueAt) => { const due = Date.parse(dueAt); return !Number.isFinite(due) ? null : nowMs >= due ? 'over' : nowMs >= due - DAY_MS ? 'soon' : null; };
    // 제목은 싣지 않습니다. 받은 앱이 그 글(messageId)을 풀어 제목을 채웁니다.
    const tell = (roomId, userId, messageId, phase, dueAt) => {
      if (!sockets.has(userId) || !canSeeRoom(roomId, userId)) return false;
      notifyUser(userId, 'due', { roomId, roomTitle: notifyTitle(q.room.get(roomId)), messageId, phase, dueAt });
      return true;
    };
    // 답이 와서 판정만 남은 요청
    for (const r of q.dueRequests.all()) {
      const meta = JSON.parse(r.meta || '{}');
      const phase = phaseOf(meta.dueAt);
      const sent = meta.dueSent || {};
      if (!phase || sent[phase]) continue;
      if (!tell(r.room_id, r.target_user_id, r.id, phase, meta.dueAt)) continue;
      q.setMeta.run(JSON.stringify({ ...meta, dueSent: { ...sent, soon: true, ...(phase === 'over' ? { over: true } : {}) } }), r.id);
    }
    // 기한이 달렸는데 아직 답도 오지 않은 질문: 받은 사람(답이 오면 판정할 사람)에게 알립니다. 기한이 이틀 넘게 지난 질문은 더 보지 않습니다.
    for (const m of q.dueQuestions.all(new Date(nowMs - 2 * DAY_MS).toISOString())) {
      const meta = JSON.parse(m.meta || '{}');
      if (!meta.needsDecision) continue;
      const phase = phaseOf(meta.dueAt);
      const pending = targetIdsOf(m, meta).filter((id) => targetState(m, meta, id) === 'waiting');
      let changed = false;
      if (!pending.length) { meta.dueDone = true; changed = true; }
      for (const id of phase ? pending : []) {
        const sent = meta.dueSent?.[id] || {};
        if (sent[phase] || !tell(m.room_id, id, m.id, phase, meta.dueAt)) continue;
        meta.dueSent = { ...(meta.dueSent || {}), [id]: { ...sent, soon: true, ...(phase === 'over' ? { over: true } : {}) } };
        changed = true;
      }
      if (changed) q.setMeta.run(JSON.stringify(meta), m.id);
    }
  }

  // ---------- 팀 공간 ----------
  // 내가 구성원인 공간인지 확인합니다. 아니면 공간이 있는지도 알려 주지 않습니다.
  function requireSpace(spaceId, userId) {
    const s = q.space.get(spaceId);
    if (!s || s.deleted_at || !inSpace(s.id, userId)) throw new HttpError(404, 'no_space', 'errors.no_space');
    return s;
  }
  // 공간 관리: 그 공간의 관리자, 그 공간을 가진 회사의 관리자(회사 관리자·서브 관리자), 서버 관리자. 전체 공간은 모두가 자동으로 들어가 있어서 관리할 것이 없습니다.
  const canManageSpace = (s, user) => !s.is_default && !s.deleted_at && (orgAdminOf(user, s.org) || !!q.spaceMember.get(s.id, user.id)?.is_admin);
  // 공간 지우기·되살리기: 그 공간을 가진 회사의 관리자, 회사 것이 아니면 그 공간의 관리자(지운 공간도 봐야 해서 spaceMemberRow)
  const canDeleteSpace = (s, user) => !s.is_default && (orgAdminOf(user, s.org) || (!s.org && !!q.spaceMemberRow.get(s.id, user.id)?.is_admin));
  // 같은 자리의 같은 이름. 회사 것이 아닌 맨 위 워크스페이스는 서로 모르는 사람들의 것이라 내가 아는 것끼리만 견줘요(남의 이름 때문에 막히거나 그 이름이 있다고 드러나지 않게).
  const sameNameSpace = (org, parentId, name, user) => (org || (parentId && !q.space.get(parentId)?.is_default)
    ? q.liveSiblingByName.get(org, parentId, name) : q.myLiveSiblingByName.get(user.id, parentId, name));
  // 회사 관리자가 아닌 사람이 회사 밖 워크스페이스를 끝없이 만들지 못하게
  function requireSpaceRoom(user) {
    if (q.ownSpaceCount.get(user.id).n >= LIM.ownSpacesMax) throw new HttpError(429, 'too_many_spaces', 'errors.too_many_spaces', undefined, { max: LIM.ownSpacesMax });
  }
  // 새 방의 기본 진행 단계를 고칠 수 있는 사람: 그 공간의 관리자, 그 회사의 관리자, 서버 관리자(전체 공간은 서버 관리자만)
  const canSetSpaceStages = (s, user) => !s.deleted_at && (s.is_default ? !!user?.is_admin : (orgAdminOf(user, s.org) || !!q.spaceMember.get(s.id, user.id)?.is_admin));
  function manageSpace(spaceId, user) {
    const s = q.space.get(spaceId);
    if (!s || s.deleted_at || (!orgAdminOf(user, s.org) && !inSpace(s.id, user.id))) throw new HttpError(404, 'no_space', 'errors.no_space');
    if (s.is_default) throw new HttpError(400, 'default_space', 'errors.default_space');
    if (!canManageSpace(s, user)) throw new HttpError(403, 'not_space_admin', 'errors.not_space_admin');
    return s;
  }
  // 내 진행 방식의 값 검사. cur 가 있으면(고치기) 주지 않은 항목은 지금 값을 둡니다.
  // 이름 1~30자(보이지 않는 글자 빼고 빈칸 하나로, 사람 안에서 겹침 불가·대소문자 무시), 단계는 방의 단계와 같은 규칙(id 는 저장하지 않음),
  // 작업 흐름은 불리언, 서식은 글자(100,000자까지).
  function presetValues(userId, b, cur = null) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'bad_request', 'errors.bad_request');
    let name = cur?.name;
    if (b.name !== undefined || !cur) {
      if (typeof b.name !== 'string') throw new HttpError(400, 'bad_name', 'errors.bad_name_2');
      name = b.name.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
      if (!name) throw new HttpError(400, 'bad_name', 'errors.bad_name_2');
      if ([...name].length > PRESET.name) throw new HttpError(400, 'bad_name', 'errors.bad_name_3', undefined, { max: PRESET.name });
    }
    const nameKey = name.toLowerCase();
    const same = q.presetByName.get(userId, nameKey);
    if (same && same.id !== cur?.id) throw new HttpError(409, 'preset_exists', 'errors.preset_exists');
    let stages = cur?.stages;
    if (b.stages !== undefined || !cur) {
      let list;
      try { list = normalizeStages(b.stages); } catch (e) { if (e instanceof StagesError) throw new HttpError(400, e.code, e.key || e.message, undefined, e.params); throw e; }
      stages = JSON.stringify(list.map((x) => ({ label: x.label, roles: x.roles })));
    }
    let flow = cur ? cur.flow : 1;
    if (b.flow !== undefined) {
      if (typeof b.flow !== 'boolean') throw new HttpError(400, 'bad_flow', 'errors.bad_flow');
      flow = b.flow ? 1 : 0;
    }
    let guide = cur ? cur.guide : '';
    if (b.guide !== undefined) {
      if (typeof b.guide !== 'string') throw new HttpError(400, 'bad_guide', 'errors.bad_guide');
      guide = b.guide.replace(/\0/g, '').trim();
      if (guide.length > PRESET.guide) throw new HttpError(400, 'bad_guide', 'errors.bad_guide_2', undefined, { max: PRESET.guide });
    }
    // 링크 칸 보이기(새 방 창에서 링크 칸을 보일지). 링크 값은 담지 않습니다.
    let link = cur ? cur.link || 0 : 0;
    if (b.link !== undefined) {
      if (typeof b.link !== 'boolean') throw new HttpError(400, 'bad_link', 'errors.bad_link');
      link = b.link ? 1 : 0;
    }
    return { name, nameKey, stages, flow, guide, link };
  }
  const presetOut = (p) => {
    let stages = [];
    try { stages = JSON.parse(p.stages); } catch {}
    return { id: p.id, name: p.name, stages, flow: !!p.flow, guide: p.guide, link: !!p.link, createdAt: p.created_at, updatedAt: p.updated_at };
  };
  // 공간 구성원은 그 공간을 쓰는 사람끼리 모두 보입니다(전체 워크스페이스는 가입한 사람 모두, 팀 공간은 그 공간 구성원).
  // hidden: 이 사람이 관리하는 숨긴 계정 번호(managedHiddenIds). 공간 목록은 한 번 읽어 넘겨요.
  // hidden 이 null 이면(GET /api/spaces?members=0) memberIds·hiddenIds 를 싣지 않아요(설계 H2). memberCount 는 그대로예요.
  function spaceOut(s, user, hidden = managedHiddenIds(user)) {
    const ids = hidden ? [...spaceIds(s.id)] : null;
    const me = q.spaceMember.get(s.id, user.id), canDelete = !s.deleted_at && !isOrgHome(s) && canDeleteSpace(s, user);
    return {
      // roomCount: 지울 수 있는 사람에게만, 함께 닫힐 채널 수(삭제 확인 창)
      id: s.id, name: s.name, description: s.description, isDefault: !!s.is_default, isAdmin: !!me?.is_admin, canManage: canManageSpace(s, user), canDelete, ...(canDelete ? { roomCount: q.spaceRoomCount.get(s.id).n } : {}), org: s.org || '', parentId: s.parent_id || null,
      // hiddenIds: 구성원 가운데 내가 관리하는 숨긴 계정(나 빼고). 관리하지 않는 사람에게는 늘 빈 목록이에요(숨겼는지 알리지 않음).
      // 앱이 접속 중인 사람 수처럼 사람을 세거나 그릴 때 거릅니다. memberIds(열쇠·권한 계산)는 그대로예요.
      ...(ids ? { memberCount: ids.length, memberIds: ids, hiddenIds: ids.filter((id) => id !== user.id && hidden.has(id)) } : { memberCount: spaceIds(s.id).size }), createdAt: s.created_at,
      // orgHome: 회사 기본 워크스페이스(그 회사 계정이 모두 들어가고, 회사 사람은 나가거나 뺄 수 없음)
      ...(isOrgHome(s) ? { orgHome: true } : {}),
      // companyPlace: 회사 자리인지(모두의 진짜 이름이 보임). 앱이 사람을 어느 이름으로 볼지 이 값으로 알아요
      ...(companySpace(s.id) ? { companyPlace: true } : {}),
      defaultStages: spaceDefaultStages(s), stagesCustom: !!parseStages(s.default_stages), canStages: canSetSpaceStages(s, user), supportsSettingsPatch: true,
    };
  }
  // 이메일을 내보내는 길은 모두 이 셋을 거쳐요: 본인이거나 그 사람이 공개했을 때만(앱 관리자·회사 관리자도 사용자 관리 밖에서는 같아요).
  // 회사 자리의 줄은 personAt 이 공개한 것으로 바꿔서 넘겨요(show_email 만 풀리고 아래의 다른 규칙은 그대로).
  // 채널 구성원(memberOut)은 emailOpen 만, 사람 목록(찾기·워크스페이스 구성원·접속 중)은 emailFor·emailsFor 로 아래 규칙도 함께 봐요:
  // 다른 회사 사람의 메일 주소는 공개했어도 팀 공간이나 채널을 함께 쓰거나 메일 주소 전체로 찾은 적이 있을 때(LOOKUP_DAYS)만 보여 줘요.
  // 전체 워크스페이스는 회사와 상관없이 모두가 들어 있어서, 그 목록으로 다른 회사 사람들의 메일 주소를 모으지 못하게 해요.
  // 다른 회사 사람인지에 따라 달라지는 것은 공개한 사람의 주소뿐이라, 비공개인 사람의 회사는 드러나지 않아요.
  function emailOpen(viewerId, userId, shown) { return viewerId === userId || !!shown; }
  function emailFor(viewer, u) {
    if (!viewer || !u || !emailOpen(viewer.id, u.id, u.show_email)) return '';
    if (viewer.id === u.id || viewer.is_admin) return u.email;
    const org = orgOf(viewer);
    if (org && org === orgOf(u)) return u.email;
    return q.sharedTeam.get(viewer.id, u.id, viewer.id, u.id, viewer.id, u.id, isoAt(Date.now() - LOOKUP_DAYS * DAY_MS)) ? u.email : '';
  }
  const peopleOut = (viewer, u) => publicUser(u, emailFor(viewer, u));
  // emailFor 와 같은 규칙을 여러 사람에게: 다른 회사 사람이 처음 나올 때 함께 쓰는 사람 집합을 질의 한 번으로 구해 둬요.
  function emailsFor(viewer) {
    const org = orgOf(viewer);
    let shared = null;
    return (u) => {
      if (!emailOpen(viewer.id, u.id, u.show_email)) return '';
      if (viewer.id === u.id || viewer.is_admin || (org && org === orgOf(u))) return u.email;
      shared ??= new Set(q.sharedTeamIds.all(viewer.id, viewer.id, viewer.id, isoAt(Date.now() - LOOKUP_DAYS * DAY_MS)).map((r) => r.id));
      return shared.has(u.id) ? u.email : '';
    };
  }
  // 검색어가 이 사람에게 보여 주지 않는 이메일(공개했지만 다른 회사 사람)에만 맞은 줄은 빼요: 주소의 일부가 드러나거나, 앱이 주소로 찾은 사람으로 잘못 보지 않게.
  function withoutHiddenMail(viewer, list, text) {
    if (!text) return list;
    const emailOf = emailsFor(viewer), key = text.slice(0, 40);
    return list.filter((u) => !u.show_email || emailOf(u) || `${u.name}\n${u.title || ''}`.toLowerCase().includes(key));
  }
  // 접속자 목록 쪽 받기(GET /api/online?members=1&limit=&cursor=, 설계 H1·6장). 옛 앱은 매개변수를 보내지 않아 예전 응답(전체 목록)을 그대로 받아요.
  // - 순서: 나 → 접속 중 → 접속 안 함, 묶음 안은 이름순(Intl.Collator('ko')) 다음 번호순이에요. 예전 앱이 전체 목록을 받아 그리던 순서(onlineRows)와 같아요.
  // - 범위는 예전과 같아요(내 공간 모두 또는 내가 속한 공간 하나). 목록에 보이는 사람(쓰는 계정, 옛 봇 계정 아님, 숨기지 않음)과 나(숨겼어도)만 줘요.
  //   줄 모양(메일 가림 포함)도 예전 줄과 같아요. 커서는 지난 쪽의 마지막 자리만 담고 권한을 주지 않아요(범위·구성원 검사는 요청마다 다시 해요).
  // - 커서 키는 [서버 실행 번호, 첫 쪽의 차례 번호, 묶음(0 나·1 접속 중·2 접속 안 함), 이름, 번호]예요. 자리 번호는 명단이 바뀌면 밀려서 쓰지 않아요.
  //   실행 번호가 다르거나(서버를 다시 켬) late 를 다 줄 수 없으면(너무 많거나 오래됨) { reset: true } 로 답하고 앱은 첫 쪽부터 다시 받아요.
  //   차례 번호가 지금보다 크거나 음수인 커서는 400 bad_cursor 예요.
  // - 쪽 사이에 접속 표시·이름·숨김·구성원이 바뀌어 이미 지난 자리로 옮겨 간 사람은 다음 쪽의 late 에 함께 줘요(rosterTouched). 그래서 쪽을 끝까지 이으면
  //   빠지는 사람이 없어요("누락 없음"을 "겹침 없음"보다 앞에 둠). 접속 중에서 접속 안 함으로 옮겨 아직 받지 않은 자리로 간 사람은 그 자리에서 다시 와요.
  //   앱은 users·late 를 번호로 합치고 묶음·이름순 자리에 넣어요. 목록에서 빠진 사람(숨김·공간에서 빠짐)은 쪽으로 알리지 않아요(space.members·다시 받기).
  // - online·total 은 서버가 세요(숨긴 사람은 빼고 나는 넣어요, 예전 응답과 같은 수). onlineIds 는 첫 쪽에만 실어요(접속 중인 사람 번호, 나 포함).
  const ONLINE_PAGE_DEFAULT = 30; // 사람이 스크롤하는 목록(설계 6장): 앱 기본 30, 서버 최대 100
  const ONLINE_PAGE_MAX = 100;
  const ONLINE_IDS_MAX = 100;
  const ONLINE_CURSOR = ['str', 'int', 'int', 'str', 'int']; // 서버 실행 번호, 첫 쪽의 차례 번호, 묶음(0 나 · 1 접속 중 · 2 접속 안 함), 이름, 번호
  const ONLINE_LATE_MAX = 3; // late 가 쪽 크기의 이 배수를 넘으면 첫 쪽부터 다시 받게 해요(reset)
  const badPeople = () => new HttpError(400, 'bad_people', 'errors.bad_people');
  // 줄 만들기: 그 쪽의 사람만 한 번에 읽어 예전 줄과 같은 모양으로(메일 가림 emailsFor). 명단이 낡았어도 범위·목록 조건을 다시 봐요.
  // seen: 그 사람을 회사 자리의 값으로 보일지(공간 하나면 그 공간의 자리, 내 공간 모두면 relatedTo)
  function onlineRowsOf(user, inside, seen, ids) {
    if (!ids.length) return [];
    const emailOf = emailsFor(user);
    const byId = new Map(q.usersByIds.all(JSON.stringify(ids)).map((u) => [u.id, u]));
    return ids.map((id) => byId.get(id))
      .filter((u) => u && inside.has(u.id) && u.status === 'active' && !u.bot_room && listedFor(user, u))
      .map((u) => personAt(seen(u), u))
      .map((u) => ({ ...publicUser(u, emailOf(u)), online: isShownOnline(u.id) }));
  }
  // 첫 쪽부터 다시 받으라는 답: 서버를 다시 켰거나(커서의 실행 번호가 다름), 쪽 사이에 바뀐 사람이 너무 많거나 오래돼 late 를 다 줄 수 없을 때.
  const onlineReset = () => ({ members: true, paged: true, reset: true, users: [], next: null, hasMore: false });
  function onlinePage(user, { scope, inside, seen, company, related }, { limit, cursor }) {
    const raw = decodeCursor(cursor, scope, ONLINE_CURSOR);
    if (raw && raw[0] !== rosterRun) return onlineReset();
    const after = raw && raw.slice(1);
    if (after && (after[0] < 0 || after[0] > rosterSeq || after[1] < 0 || after[1] > 2 || after[3] < 1)) throw keyedError('errors.bad_cursor', undefined, { status: 400, code: 'bad_cursor' });
    if (after && after[0] < rosterFloor) return onlineReset();
    const roster = rosterFor(inside, company, related);
    const meIn = inside.has(user.id) && user.status === 'active' && !user.bot_room;
    const groups = [meIn ? [{ id: user.id, name: '' }] : [], [], []];
    for (const u of roster.list) if (u.id !== user.id) groups[isShownOnline(u.id) ? 1 : 2].push(u);
    const seq = after ? after[0] : rosterSeq;
    // 커서 다음 자리부터 limit + 1 명을 묶음 차례로 모아요(남는 한 명이 있으면 다음 쪽이 있어요).
    let g = 0;
    let at = 0;
    if (after) {
      const mark = { name: after[2], id: after[3] };
      g = after[1];
      at = g === 0 ? groups[0].length : seekSorted(groups[g], mark, rosterCmp);
    }
    const picked = [];
    for (; g < 3 && picked.length <= limit; g += 1, at = 0) {
      for (; at < groups[g].length && picked.length <= limit; at += 1) picked.push([g, groups[g][at]]);
    }
    const hasMore = picked.length > limit;
    const page = picked.slice(0, limit);
    const lastPicked = page.at(-1);
    const next = hasMore && lastPicked ? encodeCursor(scope, [rosterRun, seq, lastPicked[0], lastPicked[0] === 0 ? '' : lastPicked[1].name, lastPicked[1].id]) : null;
    const meOnline = meIn && isShownOnline(user.id);
    const out = { members: true, paged: true, users: onlineRowsOf(user, inside, seen, page.map(([, u]) => u.id)) };
    if (after) {
      // late: 첫 쪽 뒤에 자리가 바뀌어 커서보다 앞자리에 있는 사람(이미 받았을 수도 있어요. 앱이 번호로 합쳐요)
      const mark = [after[1], { name: after[2], id: after[3] }];
      const before = (gr, u) => gr < mark[0] || (gr === mark[0] && rosterCmp(u, mark[1]) < 0);
      const late = [];
      for (const [id, [n]] of rosterTouched) {
        if (n <= seq || id === user.id || !inside.has(id)) continue;
        const u = roster.get(id);
        if (!u) continue;
        const gr = isShownOnline(id) ? 1 : 2;
        if (before(gr, u)) late.push([gr, u]);
      }
      if (late.length > limit * ONLINE_LATE_MAX) return onlineReset();
      late.sort((a, b) => a[0] - b[0] || rosterCmp(a[1], b[1]));
      out.late = onlineRowsOf(user, inside, seen, late.map(([, u]) => u.id));
    }
    Object.assign(out, { online: groups[1].length + (meOnline ? 1 : 0), total: groups[1].length + groups[2].length + (meIn ? 1 : 0) });
    if (!after) out.onlineIds = [...(meOnline ? [user.id] : []), ...groups[1].map((u) => u.id)];
    return Object.assign(out, { next, hasMore: !!next });
  }
  // 접속자 목록에서 찾기(q=): 범위 안의 목록에 보이는 사람과 나 가운데 보는 사람에게 보이는 이름·직함·이메일이 맞는 사람만, 목록과 같은 순서로 최대 100명.
  // 가려진 이메일은 줄에 실리지 않으므로 그것으로는 찾아지지 않아요. q 를 모르는 옛 서버는 전체 목록을 주고 앱이 같은 규칙으로 걸러요.
  function onlineSearch(user, { inside, seen, company, related }, text) {
    const key = text.toLowerCase();
    const others = rosterFor(inside, company, related).list.filter((u) => u.id !== user.id);
    const ids = [...(inside.has(user.id) ? [user.id] : []), ...others.filter((u) => isShownOnline(u.id)).map((u) => u.id), ...others.filter((u) => !isShownOnline(u.id)).map((u) => u.id)];
    const users = onlineRowsOf(user, inside, seen, ids).filter((u) => [u.name, u.title, u.email].some((v) => typeof v === 'string' && v.toLowerCase().includes(key)));
    return { members: true, users: users.slice(0, ONLINE_PAGE_MAX) };
  }
  // 받은 범위 밖 사람의 줄(방금 접속한 사람 등): ids=1,2,3(최대 100). 범위 안의 목록에 보이는 사람과 나만, 받은 번호 순서로 줘요.
  function onlineByIds(user, { inside, seen }, raw) {
    const parts = String(raw).split(',');
    if (parts.length > ONLINE_IDS_MAX || parts.some((x) => !/^[1-9][0-9]{0,15}$/.test(x) || !Number.isSafeInteger(Number(x)))) throw badPeople();
    return { members: true, paged: true, users: onlineRowsOf(user, inside, seen, [...new Set(parts.map(Number))]) };
  }
  const spaceMemberOut = (u, viewer) => ({ ...peopleOut(viewer, u), ...hiddenMark(viewer, u), ...(u.home_mate ? { homeMate: true } : {}), spaceAdmin: !!u.space_admin, joinedAt: u.joined_at, online: isShownOnline(u.id), ...(u.status !== 'active' ? { disabled: true } : {}) });
  // 구성원 목록: 공간을 관리할 수 있는 사람에게는 사용이 중지된 계정도 보여 줍니다(빼거나 관리자에서 해제할 수 있게).
  // homeMate: 회사 기본 워크스페이스에서 내보낼 수 없는 그 회사 사람. 관리하는 사람에게만(이메일이 비공개면 앱이 스스로 알 수 없어요).
  // 숨긴 계정은 본인, 그 공간을 관리하는 사람, 숨김을 관리하는 사람(앱 관리자·그 계정의 회사 관리자)에게만 보여요. hidden 표시는 숨김을 관리하는 사람에게만.
  const spaceMembersFor = (s, user) => {
    const manager = canManageSpace(s, user);
    return spacePeople(s.id, manager ? q.allSpaceMembers : q.spaceMembers).filter((u) => manager || listedFor(user, u) || canManageHidden(user, u)).map((u) => spaceMemberOut(manager && isOrgHome(s) && orgOf(u) === s.org ? { ...u, home_mate: true } : u, user));
  };
  // 그 공간에 보이는 이름의 구성원 줄. 회사 자리면 진짜 이름으로 바꾸고 같은 묶음(쓰는 계정 → 관리자) 안에서 그 이름순으로 다시 놓아요.
  function spacePeople(spaceId, query = q.spaceMembers) {
    const company = companySpace(spaceId), rows = query.all(spaceId);
    if (!company) return rows;
    return rows.map((u) => personAt(true, u)).sort((a, b) => (a.status !== 'active') - (b.status !== 'active') || b.space_admin - a.space_admin || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id));
  }
  const spaceOrgAdminIds = (space) => space?.org ? q.orgAdmins.all(space.org).map((user) => user.id) : [];
  // 공간이 바뀌면 해당 구성원과 회사 관리자에게 다시 읽도록 알립니다.
  // 여러 계정을 한꺼번에 바꿀 때(회사 기본 워크스페이스 정하기·회사 전용 켜기)는 공간 알림을 모았다가 끝난 뒤 공간마다 한 번만 보내요(사람 수의 제곱으로 늘지 않게).
  let spaceBatch = null;
  function batchSpaces(fn) {
    if (spaceBatch) return fn();
    spaceBatch = { changed: new Map(), stale: new Set() };
    try {
      return fn();
    } finally {
      const b = spaceBatch;
      spaceBatch = null;
      for (const id of b.stale) keysChanged(spaceIds(id), 'space', id);
      for (const [id, extra] of b.changed) spaceChanged(id, [...extra]);
    }
  }
  function spaceChanged(spaceId, extra = []) {
    if (spaceBatch) {
      const set = spaceBatch.changed.get(spaceId) || new Set();
      for (const id of extra) set.add(id);
      spaceBatch.changed.set(spaceId, set);
      return;
    }
    for (const id of new Set([...spaceIds(spaceId), ...spaceOrgAdminIds(q.space.get(spaceId)), ...extra])) sendTo(id, { type: 'spaces.changed', spaceId });
  }
  // 접속 알림은 같은 공간을 하나라도 함께 쓰는 사람에게만 보냅니다. 전체 워크스페이스는 모두가 함께 쓰므로 가입한 사람 모두에게 갑니다.
  // 본인의 기기에도 보내요: 앱은 붙을 때 /api/online 을 한 번 읽고 그 뒤로는 이 알림으로만 고쳐서, 자리를 비운 채 다시 붙은 뒤
  // (잠자기에서 깨어 잠금을 풀기 전) 돌아오면 본인 화면에는 앱을 다시 켤 때까지 "접속 안 함"으로 남았어요(test/presence.test.js).
  // 받는 사람마다 SQL 을 묻지 않고 메모리의 공간 구성원(spaceIds)으로 골라요(접속한 사람 C명 × 공간 수의 Set 조회). spaceIds 는 쓰는 계정만 담는데,
  // 소켓은 쓰는 계정만 붙고(usableSession) 쓸 수 없게 되면 닫히므로(changeStatus·계정 지우기) 예전 sharedSpace 질의와 받는 사람이 같아요.
  // 옛 서비스 봇 계정(bot_room)은 소켓이 붙을 때 적어 둔 값(ws.botRoom)으로 걸러요. 순서도 예전처럼 sockets 의 순서예요.
  // 예전과 다른 점 하나: 사용 중지 직후 닫히는 중인 그 사람의 소켓은 이제 받는 사람에서 빠져요(쓰는 계정만 공간 구성원으로 쳐서. 개인정보 쪽으로 더 나아요).
  // 닫히는 중인 소켓에는 예전에도 보내지 않았으므로(live 가 readyState 를 봄) 실제로 받는 사건은 같아요.
  // 사건에 붙이는 값(설계 H1): spaceIds 는 그 사람의 공간 가운데 받는 사람도 구성원인 공간(받는 사람이 속하지 않은 공간 번호는 넣지 않음),
  // listed 는 받는 사람의 사람 목록에 그 사람이 보이는지(숨긴 계정이 아니거나 본인). 숨긴 사람의 접속 알림은 예전에도 갔고, 목록에 없다는 것으로
  // 이미 알 수 있는 사실이라 새로 드러나는 것은 없어요. 옛 앱은 모르는 필드를 무시해요.
  const presenceAudience = (userId) => {
    const mineIds = userSpaces(userId);
    const mine = mineIds.map(spaceIds);
    const out = [];
    for (const [id, set] of sockets) {
      const shared = mineIds.filter((_, i) => mine[i].has(id));
      if (id !== userId && !shared.length) continue;
      let botRoom = false;
      let org = '';
      for (const ws of set) { ({ botRoom, org } = ws); break; }
      if (!botRoom) out.push([id, shared, org]);
    }
    return out;
  };
  // 묶음(설계 H3b): 인증에 presenceBatch 를 실은 앱의 소켓에는 사건을 바로 보내지 않고 presenceBatchMs 동안 모아
  // { type: 'presence.batch', items: [사건에서 type 을 뺀 값…] } 한 번으로 보내요. 그사이 같은 사람의 사건이 또 오면 칸을 합쳐 마지막 값만 남기고
  // 자리는 마지막으로 바뀐 순서예요. 받는 사람·칸(spaceIds·listed)은 보낼 때(묶음을 내보낼 때) 다시 골라요: 그사이 공간에서 빠지거나 숨긴 사람이
  // 되면 바뀐 범위를 따라요(옛 사건이 늦게 새지 않게). 알리지 않은 옛 앱의 소켓은 예전처럼 사건 하나씩 바로 받아요(바이트도 같음).
  // 붙기 전에 바뀐 사람은 그 소켓에 보내지 않아요(예전처럼 인증 뒤에 바뀐 것만 받음. 그 전 상태는 앱이 접속자 목록으로 받음).
  const presencePending = new Map(); // userId -> { user, fields, seq } 묶어 보낼 사람(마지막으로 바뀐 순서)
  let presenceSeq = 0; // 바뀔 때마다 하나씩(소켓은 인증 때의 값을 presenceFrom 으로 기억)
  let presenceFlushTimer = null;
  let presenceLegacy = 0; // 묶음을 모르는 소켓 수(0 이면 사건마다 받는 사람을 고르지 않아요)
  let presenceBatched = 0; // 묶음을 받는 소켓 수(0 이면 모으지 않아요)
  // name: 소켓이 붙을 때 읽어 둔 값이 아니라 지금 보이는 이름(그사이 이름을 비공개로 바꿨을 수 있음)
  // 접속 알림은 자리가 없어서, 받는 사람과 같은 회사이거나 회사 워크스페이스를 함께 쓸 때만 진짜 이름이에요(relatedTo 와 같은 규칙).
  // 그 이름이 회사 밖에서 보이는 이름과 다르면 그 이름도 outName 으로 실어요: 앱의 접속 목록은 지금 보는 워크스페이스에 맞는 쪽을 골라 써요(회사 밖 목록에 진짜 이름이 섞이지 않게).
  const presenceItem = (user, fields, shared, hidden, to, org) => {
    const outName = q.shownName.get(user.id)?.name || '';
    const name = nameAt((!!org && org === orgOf(user)) || shared.some(companySpace), user.id, outName);
    return { userId: user.id, name, ...(name === outName ? {} : { outName }), ...fields, spaceIds: shared, listed: !hidden || to === user.id };
  };
  // 한 번에 내보내는 사람 수(presenceFlushMax, 기본 100). 많은 사람이 한꺼번에 붙을 때(접속 2,000 측정: 한 번에 다 내보내면 이벤트 루프가 1.6초 멈춤)
  // 나머지는 다음 차례(setImmediate)에 이어서 보내요.
  const PRESENCE_FLUSH_MAX = Math.max(1, presenceFlushMax);
  function flushPresence() {
    presenceFlushTimer = null;
    const out = new Map(); // 소켓 -> 묶음에 담을 값(JSON 글)들
    let n = 0;
    for (const [userId, { user, fields, seq }] of presencePending) {
      if (n++ >= PRESENCE_FLUSH_MAX) break;
      presencePending.delete(userId);
      const hidden = !!q.userById.get(user.id)?.directory_hidden;
      for (const [id, shared, org] of presenceAudience(user.id)) {
        let item = null;
        for (const ws of sockets.get(id) || []) {
          if (!ws.presenceBatch || ws.presenceFrom >= seq || !live(ws)) continue;
          item ??= JSON.stringify(presenceItem(user, fields, shared, hidden, id, org));
          const list = out.get(ws);
          if (list) list.push(item); else out.set(ws, [item]);
        }
      }
    }
    for (const [ws, items] of out) wsSend(ws, `{"type":"presence.batch","items":[${items.join(',')}]}`);
    if (presencePending.size && !presenceFlushTimer && !issueStopping) {
      presenceFlushTimer = setImmediate(flushPresence);
      presenceFlushTimer.unref?.();
    }
  }
  function sendPresence(user, fields) {
    const batch = presenceBatchMs > 0 && presenceBatched > 0;
    if (batch) {
      const before = presencePending.get(user.id);
      presencePending.delete(user.id);
      presencePending.set(user.id, { user, fields: before ? { ...before.fields, ...fields } : fields, seq: ++presenceSeq });
      if (!presenceFlushTimer && !issueStopping) {
        presenceFlushTimer = setTimeout(flushPresence, presenceBatchMs);
        presenceFlushTimer.unref?.();
      }
      if (!presenceLegacy) return;
    }
    const hidden = !!q.userById.get(user.id)?.directory_hidden;
    for (const [id, shared, org] of presenceAudience(user.id)) {
      let text = null;
      for (const ws of sockets.get(id) || []) {
        if ((batch && ws.presenceBatch) || !live(ws)) continue;
        wsSend(ws, text ??= JSON.stringify({ type: 'presence', ...presenceItem(user, fields, shared, hidden, id, org) }));
      }
    }
  }
  // 워크스페이스 구성원이 바뀌어 함께 쓰는 곳이 없어졌거나 새로 생긴 두 사람에게만 서로의 접속 표시를 알려요(앱은 붙을 때만 접속자 목록을 읽어서, 알리지 않으면
  // 지난 표시로 굳어요). 없어졌으면 접속 안 함, 생겼으면 지금 접속 중. 이미 접속 안 함으로 아는 사람의 것은 보내지 않아요
  // (방금 꺼져 그 알림이 아직 묶음으로 모이는 중인 사람은 묶음을 받는 앱이 아직 몰라서 알려요: 모아 둔 알림을 보낼 때는 이미 받는 사람이 아니에요). 남아 있는 사람끼리는 달라진 것이 없어 보내지 않아요.
  // moved: [{ spaceId, before: 바뀌기 전 구성원, people: 들어오거나 빠진 사람 }]. 사람이 많으면 묶음(PRESENCE_FLUSH_MAX)으로 나눠 이어서 해요.
  function presenceMoved(moved) {
    const old = new Map(moved.map((m) => [m.spaceId, m.before]));
    const people = [...new Set(moved.flatMap((m) => m.people))].filter((id) => shownOnline.has(id) || presencePending.has(id) || sockets.has(id));
    const step = () => {
      if (issueStopping) return;
      // 구성원 기억(spaceIdCache·userSpaceCache)은 있으면 쓰고 새로 채우지 않아요(위 flushSpaceMembers 와 같은 규칙). 이번 묶음에서 읽은 것만 잠깐 둬요
      const read = new Map();
      const idsNow = (sid) => spaceIdCache.get(sid) || read.get(sid) || read.set(sid, new Set(q.spaceMemberIds.all(sid).map((r) => r.user_id))).get(sid);
      const users = new Map(); // 사람도 묶음마다 한 번만 읽어요(받는 사람 × 바뀐 사람만큼 읽으면 500명 회사에서 0.4초 멈췄어요)
      const userOf = (id) => users.get(id) || users.set(id, q.userById.get(id)).get(id);
      const items = new Map(); // 받는 사람 -> (누구 -> 사건)
      const late = new Map(); // 받는 사람 -> 모이는 중인 꺼짐(묶음을 받는 앱에만)
      const tell = (to, who, shared) => {
        if (!sockets.has(to)) return;
        const on = shownOnline.has(who);
        if (!on && (shared.length || !presencePending.has(who))) return;
        const list = on ? items : late;
        const user = userOf(who);
        if (!list.has(to)) list.set(to, new Map());
        if (user) list.get(to).set(who, presenceItem(user, { online: shared.length > 0 }, shared, !!user.directory_hidden, to, sockets.get(to).values().next().value?.org));
      };
      for (const id of people.splice(0, PRESENCE_FLUSH_MAX)) {
        // 사용이 중지된 사람은 구성원 줄이 남아 있어도 함께 쓰는 사람이 아니에요(spaceIds 는 쓰는 계정만): 여기서 꺼짐을 알리지 않으면, 꺼진 알림을 미루는 사이 빠질 때 굳어요
        const now = (userSpaceCache.get(id) || q.mySpaces.all(id).map((r) => r.id)).filter((sid) => idsNow(sid).has(id)), sets = now.map(idsNow);
        const was = [...now.filter((sid) => !old.has(sid)).map(idsNow), ...[...old.values()].filter((set) => set.has(id))];
        for (const other of new Set([...sockets.keys(), ...shownOnline, ...presencePending.keys()])) {
          if (other === id) continue;
          const shares = sets.some((set) => set.has(other));
          if (shares === was.some((set) => set.has(other))) continue;
          const shared = shares ? now.filter((_, i) => sets[i].has(other)) : [];
          tell(other, id, shared);
          tell(id, other, shared);
        }
      }
      for (const to of new Set([...items.keys(), ...late.keys()])) {
        const list = [...(items.get(to)?.values() || [])], all = [...list, ...(late.get(to)?.values() || [])];
        if (!all.length) continue;
        for (const ws of sockets.get(to) || []) {
          if (!live(ws) || ws.botRoom) continue;
          if (ws.presenceBatch) wsSend(ws, JSON.stringify({ type: 'presence.batch', items: all }));
          else for (const item of list) wsSend(ws, JSON.stringify({ type: 'presence', ...item }));
        }
      }
      if (people.length) setImmediate(step).unref?.();
    };
    step();
  }
  // 사람의 접속 표시: 그 사람의 기기 가운데 하나라도 지금 쓰고 있으면 접속 중이에요.
  // 기기가 자리를 비웠다고 알리면(away: Mac 의 잠금·잠자기·한동안 입력 없음, 폰 앱이 뒤로 감) 그 기기는 세지 않아요.
  // 소켓이 붙어 있지 않은 기기(꺼짐·잠자기·연결 끊김)는 심장박동이 끊긴 뒤(30초마다 확인, 늦어도 1분) 빠져요.
  const deviceActive = (ws) => ws.readyState === 1 && !ws.away && !(ws.mobile && ws.background);
  const userOnline = (userId) => [...(sockets.get(userId) || [])].some(deviceActive);
  // 화면에 보이는 값(/api/online·구성원 목록·presence 사건)은 알린 값(shownOnline) 하나로 맞춰요.
  // 접속 안 함으로 바뀌는 것은 presenceAwayMs(기본 3초) 기다렸다 알려요: 앱 전환·다시 붙기처럼 잠깐 오가는 것은 알리지 않아요. 접속 중으로 바뀌는 것은 바로.
  // 한 사람의 알림은 1분에 presencePerMin(기본 6) 번까지예요. 넘으면 그 1분이 끝날 때 마지막 상태로 한 번만 알려요(빠르게 오가도 받는 쪽이 넘치지 않게).
  const shownOnline = new Set(); // 접속 중으로 알린 사람(바뀔 때만 다시 알려요)
  const presenceWait = new Map(); // userId -> 미뤄 둔 알림 타이머
  const presenceBudget = new Map(); // userId -> { at, n } 이번 1분 동안 알린 수
  const isShownOnline = (userId) => shownOnline.has(userId);
  function syncPresence(user) {
    clearTimeout(presenceWait.get(user.id));
    presenceWait.delete(user.id);
    const on = userOnline(user.id);
    if (on === shownOnline.has(user.id)) return;
    if (!on && presenceAwayMs > 0) return void presenceLater(user, presenceAwayMs);
    announcePresence(user);
  }
  function presenceLater(user, ms) {
    // 서버를 닫는 중이면 미루지 않아요(닫은 DB 를 타이머가 건드리지 않게). 닫을 때 남은 타이머도 close 에서 지워요.
    if (issueStopping) return;
    const timer = setTimeout(() => { presenceWait.delete(user.id); if (!issueStopping) announcePresence(user); }, ms);
    timer.unref?.();
    presenceWait.set(user.id, timer);
  }
  function announcePresence(user) {
    const on = userOnline(user.id);
    if (on === shownOnline.has(user.id)) return;
    const t = Date.now();
    let b = presenceBudget.get(user.id);
    if (!b || t - b.at >= 60e3) presenceBudget.set(user.id, (b = { at: t, n: 0 }));
    if (b.n >= presencePerMin) return void presenceLater(user, b.at + 60e3 - t);
    b.n += 1;
    if (on) shownOnline.add(user.id); else shownOnline.delete(user.id);
    touchRoster(user.id); // 접속 중·접속 안 함 묶음을 옮겨요(GET /api/online 쪽 모드의 late)
    sendPresence(user, { online: on });
  }
  // The channels this person is out of for good, kept for that person only: [room, why, when], newest last.
  // Their apps drop what was being written there even when they were closed or offline (GET /api/me/left-rooms).
  // Leaving with the workspace is not one of them: the person or the workspace may come back.
  const LEFT_ROOMS = 'left-rooms';
  const LEFT_ROOMS_MAX = 200;
  function leftRooms(userId) {
    try { const rows = JSON.parse(q.userSetting.get(userId, LEFT_ROOMS)?.value || '[]'); return Array.isArray(rows) ? rows : []; } catch { return []; }
  }
  function noteLeftRoom(userId, roomId, why) {
    const old = leftRooms(userId);
    const rows = old.filter(([id]) => id !== roomId);
    if (why) rows.push([roomId, why, now()]);
    else if (rows.length === old.length) return;
    q.putUserSetting.run(userId, LEFT_ROOMS, JSON.stringify(rows.slice(-LEFT_ROOMS_MAX)), now());
  }
  // 방에서 나가기: 스스로 나갈 때, 공간에서 빠져 그 공간의 방에서 함께 빠질 때, 채널 관리자가 내보낼 때(by: 내보낸 사람) 씁니다. withSpace: 공간에서 빠지며 함께.
  function leaveRoom(room, user, { by = null, withSpace = false } = {}) {
    const roomId = room.id;
    // 나가는 사람에게 걸려 있던 판정 요청은 닫습니다(아무도 판정할 수 없는 요청이 남지 않게).
    for (const r of q.openRequestsOf.all(roomId, user.id)) {
      q.insertDecision.run(roomId, r.id, '', 0, 'closed', user.id, now());
      broadcastDecision(roomId, r.id);
    }
    // 나가는 사람이 받은 상담 요청(아직 고르지 않은 것)도 닫습니다. 묻는 사람이 다른 사람에게 다시 물을 수 있게.
    for (const c of q.openConsultsOf.all(roomId, user.id)) closeConsult(roomId, c, JSON.parse(c.meta || '{}'), { actor: user, role: q.member.get(roomId, user.id)?.role || '', requestBody: '', keyVersion: 0 });
    const role = q.member.get(roomId, user.id)?.role;
    if (room.kind === 'feature') q.bumpPlanRevision.run(roomId);
    const assignment = assignmentOf(roomId);
    removeMember(roomId, user.id);
    noteLeftRoom(user.id, roomId, withSpace ? null : by ? 'removed' : 'left');
    q.revokeRoomInvitesOf.run(isoAt(clock()), roomId, user.email); // 남은 초대 링크로 다시 들어오지 못하게(다시 부르려면 새로 만들어요)
    if (assignment && [assignment.ownerId, assignment.previousId, assignment.nextId, assignment.byId].includes(user.id)) assignmentChanged(roomId);
    memberNote(room, user, role, false, by);
    roomBot.onLeave(room, user); // 채팅방 봇의 나감 문구(남은 사람만 받음)
    dropTasksOf(roomId, user.id);
    // 나간 사람이 방 열쇠를 알고 있으므로, 다음 글부터 새 열쇠를 쓰게 합니다(모든 방이 구성원마다 잠근 방 열쇠를 씁니다).
    // 나간 사람 몫으로 서버에 둔 잠긴 열쇠 줄과 열쇠 요청도 지웁니다(나간 뒤에는 이 방의 열쇠를 서버에서 받을 길이 없게).
    // 다만 그 사람이 빠져 구성원이 0명이 된 방(공간에서 빠지며 보관되는 방)은 줄을 남깁니다: 새 글을 쓸 사람이 없고,
    // 만든 사람이 다시 열었을 때(reopen) 방의 상태(AI 지침·산출물)를 풀 열쇠가 있어야 합니다.
    q.dropKeyRequest.run('room', roomId, user.id);
    if (q.memberCount.get(roomId).n > 0) q.dropMemberRoomKeys.run(roomId, user.id);
    markRoomStale(roomId);
    quietBot(user, roomId);
    publishedFlow.delete(`${user.id}:${roomId}`);
    const memberCount = q.memberCount.get(roomId).n;
    // removed: 관리자가 내보냈어요. 빠진 사람의 앱이 "나갔어요" 대신 "내보내졌어요"라고 알려요.
    const data = { left: user.id, memberCount, ...(by ? { removed: true } : {}) };
    broadcastRoom(roomId, 'member.changed', data);
    // space: 스스로 나가거나 내보내진 것이 아니라 공간과 함께 빠졌어요. 다시 들어올 수 있어서 빠진 사람의 앱이 쓰던 글과 보내지 못한 글을 남겨 둬요.
    sendTo(user.id, { type: 'event', roomId, event: 'member.changed', data: withSpace ? { ...data, space: true } : data });
    // 글과 첨부는 방에 그대로 남습니다(서버가 방이 삭제될 때까지 보관. docs/e2ee-design.md 0절).
  }
  // 방 삭제: 혼자 남은 구성원이 방을 지울 때(DELETE /api/rooms/:id), 그리고 서버를 켤 때 모두 나간 방을 정리할 때 씁니다(1:1 대화 제외).
  // user 는 지운 사람. 서버를 켤 때의 정리는 user 없이 부릅니다(감사 기록의 행위자는 비워 두고 방 번호·공간만 남김).
  // 방과 방에 딸린 모든 줄을 지웁니다. 되돌릴 수 없습니다. 지운 글 수(messages)와 디스크에서 지울 첨부 파일·폴더 경로(paths)를 돌려줍니다.
  // 부르는 쪽이 트랜잭션(tx) 안에서 부르고, 커밋된 뒤에 removeRoomFiles(paths) 로 디스크의 첨부를 지웁니다
  // (DB 가 되돌려졌는데 파일만 사라지는 일이 없게). 그 방의 구성원에게 rooms.changed 의 removed 로 알리고,
  // 지운 사람에게는 mine 을 붙여 그 사람의 앱들이 이 Mac 에 받아 둔 그 방의 대화도 지우게 합니다.
  const ROOM_MESSAGES = 'SELECT id FROM messages WHERE room_id = ?';
  const DELETE_ROOM_SQL = [
    `DELETE FROM reactions WHERE message_id IN (${ROOM_MESSAGES})`,
    `DELETE FROM poll_votes WHERE message_id IN (${ROOM_MESSAGES})`,
    'DELETE FROM games WHERE room_id = ?', // 수·참가자·비밀은 함께 지워져요(ON DELETE CASCADE)
    `DELETE FROM receipts WHERE message_id IN (${ROOM_MESSAGES})`,
    `DELETE FROM thread_reads WHERE thread_id IN (${ROOM_MESSAGES})`,
    'DELETE FROM thread_people WHERE room_id = ?',
    'DELETE FROM message_people WHERE room_id = ?',
    'DELETE FROM pins WHERE room_id = ?',
    'DELETE FROM decisions WHERE room_id = ?',
    'DELETE FROM files WHERE room_id = ?',
    'DELETE FROM tasks WHERE room_id = ?',
    'DELETE FROM stage_passes WHERE room_id = ?',
    'DELETE FROM direction_answers WHERE room_id = ?',
    'DELETE FROM artifacts WHERE room_id = ?',
    'DELETE FROM task_wait_receipts WHERE room_id = ?',
    'DELETE FROM messages WHERE room_id = ?',
    'DELETE FROM message_client_receipts WHERE room_id = ?',
    'DELETE FROM plan_approve_receipts WHERE room_id = ?',
    'DELETE FROM room_prefs WHERE room_id = ?',
    'DELETE FROM room_keys WHERE room_id = ?',
    'DELETE FROM room_open_keys WHERE room_id = ?',
    'DELETE FROM room_open_says WHERE room_id = ?',
    'DELETE FROM room_workspaces WHERE room_id = ?',
    'DELETE FROM room_bot_items WHERE room_id = ?', // 채팅방 봇 항목과 설정(roomBot.js)
    'DELETE FROM room_bots WHERE room_id = ?',
    "DELETE FROM key_requests WHERE kind = 'room' AND target_id = ?",
    "DELETE FROM user_settings WHERE key = 'ai-consent:' || ?",
    'DELETE FROM members WHERE room_id = ?',
    'DELETE FROM rooms WHERE id = ?',
  ].map((sql) => db.prepare(sql));
  function deleteRoom(room, user = null) {
    const roomId = room.id;
    const seen = audience(roomId);
    if (user) seen.add(user.id);
    const members = [...memberIds(roomId)];
    // 되돌릴 수 없는 일이라 지운 사람이 서버 관리자가 아니어도 감사 기록에 남깁니다. 서버를 켤 때의 정리는 제목 없이 방 번호·공간만 남깁니다.
    if (user) audit(user, 'room.delete', { space: q.space.get(room.space_id), detail: room.title });
    else audit(null, 'room.purge_empty', { space: q.space.get(room.space_id), detail: String(roomId) });
    const files = q.filesOfRoom.all(roomId);
    // 지운 방·글 수를 쌓아 둡니다. 배포 스크립트가 "사람·방·글 수가 줄지 않았는지" 볼 때 이 수를 더해 봅니다(deploy.sh 의 COUNT_JS).
    const messages = q.roomMessageCount.get(roomId).n;
    q.metaSet.run('deleted_rooms', String((Number(q.metaGet.get('deleted_rooms')?.value) || 0) + 1));
    q.metaSet.run('deleted_room_messages', String((Number(q.metaGet.get('deleted_room_messages')?.value) || 0) + messages));
    games.onRoomDeleted(roomId); // 그 방 게임의 타이머·맡기(메모리)
    svc.onRoomDeleted(roomId); // 서비스 봇 배치·그 방의 요청(방 줄보다 먼저)
    for (const stmt of DELETE_ROOM_SQL) stmt.run(roomId);
    // 메모리에 든 그 방의 상태
    memberIdCache.delete(roomId);
    memberFloorCache.delete(roomId);
    for (const set of sockets.values()) {
      for (const ws of set) {
        for (const m of [ws.ai, ws.flow, ws.flowAuto, ws.aiWhy, ws.progress, ws.botWeb]) m.delete(roomId);
        if (ws.viewing === roomId) ws.viewing = null;
        ws.views?.delete(roomId);
      }
    }
    for (const uid of members) {
      noteLeftRoom(uid, roomId, 'deleted');
      publishedFlow.delete(`${uid}:${roomId}`);
      publishedWhy.delete(`${uid}:${roomId}`);
      mentionAllTimes.delete(`${roomId}:${uid}`);
    }
    for (const k of turnSent.keys()) if (k.startsWith(`${roomId}:`)) turnSent.delete(k);
    for (const id of seen) sendTo(id, { type: 'rooms.changed', removed: roomId, deleted: true, ...(id === user?.id ? { mine: true } : {}) });
    // 디스크의 첨부와 그 방의 첨부 폴더: 여기서 지우지 않고 경로만 돌려줍니다.
    return { messages, paths: [...files.map(filePath), join(fileRoot, String(roomId))] };
  }
  // 지운 방의 첨부를 디스크에서 지웁니다(트랜잭션이 커밋된 뒤에만 부름). 지우지 못해도(권한 등) 방 삭제는 이미 끝났으므로 기록만 남깁니다.
  function removeRoomFiles(paths) {
    let failed = 0;
    let err = null;
    for (const p of paths) { try { rmSync(p, { recursive: true, force: true }); } catch (e) { failed += 1; err = e; } }
    if (failed) logLine('error', 'room_files_remove_failed', { failed, err: errInfo(err) });
  }
  // 서버를 켤 때 한 번: 모두 나가서 구성원이 한 명도 없게 된, 보관되지 않은 방(1:1 대화 제외)을 찾아 방과 딸린 자료를 모두 지웁니다.
  // 예전에 마지막 구성원까지 나갈 수 있던 때에 남은 공개 방입니다(이제는 초대로만 들어오므로 아무도 들어갈 수 없음).
  // 보관된 방(혼자 있던 사람이 공간에서 빠져 보관된 방: 만든 사람·서버 관리자가 다시 열 수 있음)과 구성원이 있는 방은 건드리지 않습니다. 
  // ROOM_PURGE_EMPTY=0 이면 하지 않습니다.
  // 방마다 따로 트랜잭션으로 지워, 한 방이 실패해도 다른 방은 그대로 진행하고 실패한 방은 건너뜁니다. 첨부는 그 방의 커밋 뒤에 지웁니다.
  // 서버 기록에는 방 번호·제목을 남기지 않고 개수와 글 수 합계만 남깁니다(방 번호·공간은 감사 기록에).
  function purgeEmpty() {
    const out = { rooms: 0, messages: 0, failed: 0 };
    for (const room of q.emptyRooms.all()) {
      try {
        const done = tx(() => deleteRoom(room));
        removeRoomFiles(done.paths);
        out.rooms += 1;
        out.messages += done.messages;
      } catch (e) {
        out.failed += 1;
        logLine('error', 'empty_room_purge_failed', { err: errInfo(e) });
      }
    }
    if (out.rooms || out.failed) logLine('info', 'empty_rooms_purged', out);
    return out;
  }
  // 공간에 "지움" 표시: 방·글·구성원 기록은 두고 아무도 보지 못하게 해요. byId: 지운 사람(빈 값이면 회사 전용이 되며 닫힌 것)
  function closeSpace(s, byId) {
    const members = [...spaceIds(s.id)];
    q.setSpaceDeleted.run(now(), byId, s.id);
    spaceIdCache.delete(s.id); // 쓰기 바로 뒤
    rescueDms(s.id); // 지운 표시 뒤에(옮길 곳에서 이 워크스페이스가 빠지게)
    q.offlineSpaceRooms.run(s.id);
    const roomIds = new Set(q.spaceRoomIds.all(s.id).map((r) => r.id)); // 옮긴 1:1 대화는 빼고
    for (const set of sockets.values()) for (const ws of set) {
      if (roomIds.has(ws.viewing)) ws.viewing = null;
      for (const rid of roomIds) { ws.views?.delete(rid); ws.ai.delete(rid); ws.aiMention.delete(rid); ws.progress.delete(rid); ws.botWeb.delete(rid); }
    }
    for (const uid of new Set([...members, ...spaceOrgAdminIds(s)])) {
      sendTo(uid, { type: 'spaces.changed', spaceId: s.id, removed: true });
      sendTo(uid, { type: 'rooms.changed' });
    }
  }
  // 되살리기. 지운 사이 회사 전용이 된 구성원은 이제 들어올 수 없는 곳이라 빼고 돌아와요.
  function reopenSpace(s) {
    q.setSpaceDeleted.run(null, null, s.id);
    spaceIdCache.delete(s.id);
    const open = q.space.get(s.id);
    for (const { user_id: id } of q.spaceMemberRows.all(s.id)) if (!spaceOpenTo(open, q.userById.get(id))) dropFromSpace(open, q.userById.get(id));
    for (const uid of new Set([...spaceIds(s.id), ...spaceOrgAdminIds(s)])) {
      sendTo(uid, { type: 'spaces.changed', spaceId: s.id });
      sendTo(uid, { type: 'rooms.changed' });
    }
  }
  // 공간에서 빼기: 그 공간의 방에서도 함께 나갑니다. 글·결정·첨부는 방에 그대로 남습니다.
  // 1:1 대화에서는 나가지 않아요: 다시 함께하면 그 대화가 돌아와요(settleDms). keepDms: 회사 전용으로 바꿀 때. 옮기는 일은 leaveOutsideSpaces 가 해요.
  function dropFromSpace(space, target, { keepDms = false } = {}) {
    for (const room of q.spaceRoomsOfUser.all(target.id, space.id)) {
      if (isDm(room)) { aiConsent.forget(room.id, target.id); continue; }
      leaveRoom(room, target, { withSpace: true });
      // 혼자 있던 방은 볼 사람이 없어지므로 보관해 둡니다(지우지 않음).
      if (!room.archived && q.memberCount.get(room.id).n === 0) q.archiveRoom.run(now(), room.id);
    }
    const roomIds = new Set(q.spaceRoomIds.all(space.id).map((r) => r.id));
    for (const ws of sockets.get(target.id) || []) {
      if (roomIds.has(ws.viewing)) ws.viewing = null;
      for (const rid of roomIds) ws.views?.delete(rid);
    }
    aiConsent.forgetSpace(space.id, target.id);
    q.removeSpaceMember.run(space.id, target.id);
    q.revokeSpaceInvitesOf.run(isoAt(clock()), space.id, target.email); // 들어가 본 적 없는 채널의 초대 링크도 이 공간으로 다시 들이므로 함께
    spaceIdCache.delete(space.id);
    if (!keepDms) settleDms(target, space.id, false);
    // 빠진 사람이 공간 열쇠를 알고 있으므로 새 공간 열쇠를 쓰게 합니다(방 열쇠는 위의 leaveRoom 에서 방마다 바꾸게 했습니다).
    q.dropKeyRequest.run('space', space.id, target.id);
    markSpaceStale(space.id);
    sendTo(target.id, { type: 'spaces.changed', spaceId: space.id, removed: true });
    sendTo(target.id, { type: 'rooms.changed' });
    spaceChanged(space.id);
  }

  // ---------- 공간·방 열쇠 (docs/e2ee-design.md 2·4절) ----------
  // 서버는 잠긴 열쇠를 보관하고 건네주기만 합니다. 열쇠를 만들고, 잠그고, 푸는 일은 모두 앱이 합니다.
  // 열쇠 번호(version)는 1부터 오르고, 지금 쓰는 열쇠는 가장 큰 번호입니다. 지난 번호의 열쇠는 지난 글을 읽는 데 계속 씁니다.
  // 여러 줄을 쓰는 일을 한 트랜잭션으로 묶습니다(중간에 오류가 나면 모두 되돌림: 글은 올라갔는데 판정 요청은 없는 식의 반쯤 쓴 상태가 남지 않게).
  // 안에서 다시 부르면 바깥 트랜잭션에 합쳐집니다. 그사이 소켓으로 보낼 것은 커밋한 뒤에 보내고, 되돌리면 버립니다.
  // 되돌리면 구성원 캐시도 비웁니다(트랜잭션 안에서 바뀐 구성원으로 다시 채워졌을 수 있음). 공간 구성원 캐시는 사건 없이 비워요(clearQuiet).
  let txDepth = 0;
  function tx(fn) {
    if (txDepth) return fn();
    db.exec('BEGIN');
    txDepth = 1;
    namesInTx = false;
    txSends = [];
    let sends = null;
    try {
      const out = fn();
      db.exec('COMMIT');
      sends = txSends;
      return out;
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {} // 디스크가 찬 경우 등 SQLite 가 이미 되돌렸으면 ROLLBACK 이 실패합니다.
      memberIdCache.clear();
      memberFloorCache.clear();
      spaceIdCache.clearQuiet();
      forgetPlaces();
      throw e;
    } finally {
      txDepth = 0;
      txSends = null;
      if (sends) for (const [ws, text] of sends) if (!ws) { try { text(); } catch (e) { logLine('error', 'after_commit_failed', { err: errInfo(e) }); } } else if (ws.readyState === 1) { try { ws.send(text); } catch {} }
    }
  }
  // 트랜잭션 안에서 일부만 되돌릴 수 있게 감쌉니다(여러 사람의 일을 한 번에 도는 정기 점검에서 하나가 실패해도 나머지는 남게).
  // 실패하면 그 안에서 쓴 줄과 보내려던 소켓 글만 버리고 오류를 다시 던집니다. 캐시도 tx 와 같이 비웁니다.
  function rowTx(fn) {
    if (!txDepth) return tx(fn);
    const sent = txSends.length;
    db.exec('SAVEPOINT svc_row');
    try {
      const out = fn();
      db.exec('RELEASE svc_row');
      return out;
    } catch (e) {
      db.exec('ROLLBACK TO svc_row');
      db.exec('RELEASE svc_row');
      txSends.length = sent;
      memberIdCache.clear();
      memberFloorCache.clear();
      spaceIdCache.clearQuiet();
      forgetPlaces();
      throw e;
    }
  }
  // 라우트 처리기를 트랜잭션으로 감쌉니다(여러 줄을 쓰는 라우트).
  const T = (fn) => (...args) => tx(() => fn(...args));
  // 지금 열쇠의 번호: spaces·rooms 에 따로 적어 둔 값이고 내려가지 않습니다(남은 줄의 가장 큰 번호로 계산하지 않음).
  const spaceKeyVersion = (spaceId) => q.space.get(spaceId)?.key_version || 0;
  const roomKeyVersion = (roomId) => q.room.get(roomId)?.key_version || 0;
  // "바꿔야 함": 구성원이 빠졌거나(key_stale), 지금 번호의 줄이 하나도 남지 않았을 때입니다(그 번호를 받은 사람이 모두 열쇠 쌍을 바꿨거나
  // 풀리지 않는다고 알림). 이때 번호를 되돌리지 않고 새 번호(+1)를 만들게 해서, 빠진 사람이 아는 예전 열쇠를 다시 쓰지 않습니다.
  const spaceStale = (s) => !!s.key_stale || (s.key_version > 0 && !q.spaceKeyAt.get(s.id, s.key_version));
  const roomStale = (r) => !!r.key_stale || (r.key_version > 0 && !q.roomKeyAt.get(r.id, r.key_version));
  // 공개 채널(워크스페이스 구성원이면 누구나 들어옴): 채널 열쇠를 워크스페이스 열쇠로 잠근 줄(room_open_keys)을 앱이 올려 두어, 들어온 사람이 아무도 없이도 열어요.
  const openable = (room) => room.visibility === 'public' && !isDm(room);
  // 지금도 쓸 수 있는 줄인지: 올린 사람이 그 워크스페이스에 있고 열쇠가 그대로여야 받는 앱이 서명을 확인해요. 아니면 빠진 번호로 치고, 켜진 앱이 다시 잠가 바꿔요.
  function openUsable(k, spaceId) {
    if (k.bad || !q.spaceMemberRow.get(spaceId, k.created_by)) return false;
    const by = q.userById.get(k.created_by);
    return by.sign_public_key === k.signer_key && !['ask', 'some'].includes(keyRestore.out(by, true).restore?.how);
  }
  // 지금 번호를 워크스페이스에서 빠진 사람(이나 잃어버린 기기)이 알 수 있는지: 그 줄을 잠갔던 워크스페이스 열쇠가 이제 옛것이에요. 다음 글부터 새 번호를 쓰되, 공개 채널을
  // 한꺼번에 바꾸면 채널 수 × 구성원 수만큼 잠가야 해서 그 채널에 글을 쓸 때 바꿔요(currentKey 가 돌려보내고 roomWoken 에 적음. 서버를 다시 켜면 다음 글 때 다시 적음).
  const roomWoken = new Set();
  function roomLeaked(room) {
    const k = room.key_version > 0 && q.openKeyAt.get(room.id, room.key_version);
    if (!k) return false;
    const space = q.space.get(room.space_id);
    return k.since_space_version !== space.key_version || spaceStale(space);
  }
  const roomStaleShown = (r) => roomStale(r) || (roomWoken.has(r.id) && roomLeaked(r));
  // 열쇠가 바뀌었다고 앱에 알립니다(앱이 /api/keys 를 다시 읽습니다). 내용은 싣지 않습니다.
  function keysChanged(ids, kind, targetId) {
    for (const id of ids) sendTo(id, { type: 'keys.changed', kind, targetId });
  }
  // 구성원이 빠졌을 때: 다음 글부터 새 열쇠(번호 +1)를 쓰라는 표시를 남기고 남은 구성원의 앱에 알립니다. 열쇠가 아직 없으면 표시할 것이 없습니다.
  function markSpaceStale(spaceId) {
    if (!spaceKeyVersion(spaceId)) return;
    q.setSpaceStale.run(1, spaceId);
    if (spaceBatch) spaceBatch.stale.add(spaceId);
    else keysChanged(spaceIds(spaceId), 'space', spaceId);
  }
  function markRoomStale(roomId) {
    if (!roomKeyVersion(roomId)) return;
    q.setRoomStale.run(1, roomId);
    keysChanged(audience(roomId), 'room', roomId);
  }
  const badKeys = (message = 'errors.bad_keys_8') => new HttpError(400, 'bad_keys', message);
  // 올라온 잠긴 열쇠 목록의 모양을 확인합니다. field 는 줄마다 있어야 하는 번호('version' 이나 'userId')이고, 같은 번호가 두 번 오면 거절합니다.
  // 줄마다 건넨 사람의 서명(sig)이 있어야 합니다. prev·proof 는 앞 번호의 열쇠로 만든 증거입니다(없으면 prev 0, proof 빈 값).
  function keyList(value, field) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.length > MAX_KEY_ROWS) throw badKeys();
    const seen = new Set();
    return value.map((k) => keyEntry(k, field, seen));
  }
  function keyEntry(k, field = null, seen = null) {
    const n = field ? (k && typeof k === 'object' ? k[field] : null) : 1;
    const prev = k?.prev === undefined ? 0 : k.prev;
    const proof = k?.proof === undefined ? '' : k.proof;
    const ok = k && typeof k === 'object' && Number.isInteger(n) && n > 0 && !seen?.has(n) && WRAPPED_RE.test(String(k.wrapped ?? ''))
      && Number.isInteger(prev) && prev >= 0 && (prev === 0 ? proof === '' : PROOF_RE.test(String(proof)));
    if (!ok) throw badKeys();
    if (!SIGNATURE_RE.test(String(k.sig ?? ''))) throw badKeys('errors.bad_keys');
    seen?.add(n);
    return { ...(field ? { [field]: n } : {}), wrapped: k.wrapped, sig: k.sig, prev, proof, held: k.held, spaceKeyVersion: Number.isInteger(k.spaceKeyVersion) ? k.spaceKeyVersion : null };
  }
  // 한 사람용으로 잠근 열쇠에 붙은 서명이 올린 사람의 것인지 봅니다(받는 사람과 그 공개 열쇠, 대상·번호가 서명에 묶여 있음).
  function requireGrantSigned(kind, targetId, version, k, target, by) {
    if (k.prev >= version) throw badKeys();
    const text = grantText({ kind, targetId, version, userId: target.id, publicKey: target.public_key, by: by.id, prev: k.prev, proof: k.proof, wrapped: k.wrapped });
    if (!signedBy(by.sign_public_key, text, k.sig)) throw badKeys('errors.bad_keys_2');
  }
  // 공개 채널의 줄: 지금 워크스페이스 열쇠로 잠근 것만 받아요(빠진 사람이 아는 옛 열쇠로 잠그지 않게). 서명은 올린 사람의 것이어야 해요.
  function requireOpenKey(room, version, k, by) {
    const space = q.space.get(room.space_id);
    if (k.spaceKeyVersion !== space.key_version || spaceStale(space)) throw new HttpError(409, 'space_key_stale', 'errors.key_conflict');
    if (k.prev >= version) throw badKeys();
    const text = openText({ roomId: room.id, version, spaceId: space.id, spaceKeyVersion: k.spaceKeyVersion, by: by.id, prev: k.prev, proof: k.proof, wrapped: k.wrapped });
    if (!signedBy(by.sign_public_key, text, k.sig)) throw badKeys('errors.bad_keys_2');
  }
  const putOpenKey = (roomId, version, k, by) => q.putOpenKey.run(roomId, version, k.spaceKeyVersion, k.wrapped, by.id, by.sign_public_key, k.sig, k.prev, k.proof, now());
  // 줄이 생겨 기다리던 사람이 스스로 열 수 있게 됐으면 요청을 거두고, 그 사람과 (화면에 물음이 떠 있을 수 있는) 구성원의 앱에 알려요.
  function settleRoomRequests(roomId) {
    for (const { user_id } of q.roomRequests.all(roomId)) {
      if (missingVersions('room', roomId, user_id).length) continue;
      q.dropKeyRequest.run('room', roomId, user_id);
      for (const id of audience(roomId)) if (id !== user_id) sendTo(id, { type: 'keys.request', kind: 'room', targetId: roomId, userId: user_id, done: true });
      keysChanged([user_id], 'room', roomId);
    }
  }
  const BOT_CALLS_DAYS = 90; // 봇 사용 기록(bot_calls)을 두는 날 수
  // 이 사람이 아직 받지 못한 열쇠 번호. 방은 공간 열쇠로 잠긴 번호(옛 공개 방의 지난 번호, 공개 채널의 줄)를 받은 것으로 칩니다(공간 열쇠로 풀 수 있음).
  function missingVersions(kind, targetId, userId) {
    if (kind === 'space') {
      const have = new Set(q.spaceKeysOf.all(targetId, userId).map((k) => k.version));
      return q.spaceKeyVersions.all(targetId).map((k) => k.version).filter((v) => !have.has(v));
    }
    const have = new Set([...q.roomKeysOf.all(targetId, userId), ...q.roomKeysOf.all(targetId, 0)].map((k) => k.version));
    const open = q.openKeysOf.all(targetId);
    if (open.length) {
      const spaceId = q.room.get(targetId).space_id, refused = keyRestore.refusal(q.userById.get(userId));
      for (const k of open) if (openUsable(k, spaceId) && !refused?.('room', targetId, k.version)) have.add(k.version);
    }
    return q.roomKeyVersions.all(targetId).map((k) => k.version).filter((v) => !have.has(v));
  }
  // 그 공간·방의 열쇠를 받을 수 있는 사람인지: 공간은 쓸 수 있는 구성원, 방은 참여자이면서 그 공간의 구성원
  function keyMember(kind, targetId, userId) {
    if (kind === 'space') {
      const s = q.space.get(targetId);
      return !!s && !s.deleted_at && spaceIds(s.id).has(userId);
    }
    const room = q.room.get(targetId);
    return !!room && inSpace(room.space_id, userId) && !!q.member.get(room.id, userId);
  }
  // 열쇠 요청을 이 사람(holder)에게 보일지: 전체 워크스페이스는 모두가 서로 보이지만, 열쇠를 건네 달라는 요청은 앱 관리자, 같은 회사 사람,
  // 팀 공간·방을 함께 쓰는 사람에게만 갑니다(다른 회사 사람에게 새 가입자가 알려지지 않게). 팀 공간·방의 요청은 구성원끼리라 그대로 보입니다.
  function keyRequestShown(kind, targetId, holderId, requesterId) {
    if (kind !== 'space' || !q.space.get(targetId)?.is_default) return true;
    const holder = q.userById.get(holderId);
    if (!holder) return false;
    const org = orgOf(holder);
    return !!holder.is_admin || (!!org && org === orgOf(q.userById.get(requesterId))) || !!q.sharedTeam.get(holderId, requesterId, holderId, requesterId, holderId, requesterId, isoAt(Date.now() - LOOKUP_DAYS * DAY_MS));
  }
  // 요청 하나를 받은 구성원의 앱이 건넬지·물을지 정하는 데 쓰는 값(이름은 안내용이라 빼고)
  const keyRequestView = (kind, targetId, u, missing, review) => ({
    publicKey: u.public_key, signPublicKey: u.sign_public_key, ...replacementOf(u), ...keyRestore.out(u), missing, review: !!review,
    // evidence: 요청한 사람이 이미 받은 열쇠 줄(누가 건넸는지 앱이 서명으로 확인)
    evidence: (kind === 'space' ? q.spaceKeysOf.all(targetId, u.id) : q.roomKeysOf.all(targetId, u.id)).slice(-5).map(keyOut),
    ...(kind === 'space' && verifiedSignupGrant(targetId, u) ? { signupGrant: true } : {}),
    // restoreHere: 열쇠가 바뀌기 전부터 계속 여기에 있던 사람(새로 끼워 넣은 사람에게는 붙지 않음). restoreSkip: 그때도 받지 못했던 번호(저절로 건네지 않음)
    ...restoreHere(kind, targetId, u),
  });
  // 마지막으로 알린 요청: `종류:대상:사람` → { 내용의 요약, 모두에게 알린 때, 지금 켜져 있고 이미 알린 구성원들 }. 앱은 맞출 때마다 요청을 다시 보내므로, 그때마다 알리면
  // 함께 기다리는 앱들이 서로를 깨워 끝없이 되풀이해요. 새 요청이거나 위의 값이 달라졌으면 모두에게, 그대로면 새로 볼 수 있게 된 구성원(같은 팀에 들어옴,
  // 같은 회사가 됨)에게만 알려요. 다만 알린 지 1분이 지났으면 그대로여도 모두에게 다시 알려요: 알림을 받은 앱이 건네다 실패했을 수 있어요. 시간이 지났다고
  // 스스로 요청을 다시 보내는 앱은 없어, 가만히 있으면 여전히 조용해요. 접속하지 않은 앱은 켤 때 목록(keysFor)에서 봐요. 메모리에만 둬요: 서버를 다시 켜면 요청마다 한 번 더 알릴 뿐이에요.
  const toldRequests = new Map();
  function tellRequest(kind, targetId, u, missing, review, fresh) {
    const key = `${kind}:${targetId}:${u.id}`, was = toldRequests.get(key);
    const view = crypto.createHash('sha256').update(JSON.stringify(keyRequestView(kind, targetId, u, missing, review))).digest('base64url');
    const holders = [...(kind === 'space' ? spaceIds(targetId) : memberIds(targetId))].filter((id) => id !== u.id && sockets.get(id)?.size
      && (kind === 'space' || inSpace(q.room.get(targetId).space_id, id)) && keyRequestShown(kind, targetId, id, u.id));
    const at = clock(), same = !fresh && was?.view === view && Math.abs(at - was.at) < TOLD_AGAIN_MS; // abs: 서버 시계가 뒤로 가도 그만큼 기다리게 하지 않아요
    const told = new Set(same ? was.ids : []);
    for (const id of holders) if (!told.has(id)) sendTo(id, { type: 'keys.request', kind, targetId, userId: u.id });
    if (!was && toldRequests.size >= TOLD_REQUESTS_MAX) toldRequests.clear();
    toldRequests.set(key, { view, at: same ? was.at : at, ids: Uint32Array.from(holders) }); // 나갔거나 끊긴 사람은 빼 둬요: 다시 함께하면 또 알려요
  }
  // 새 열쇠를 올릴 때 저장하지 않을 줄: 본인을 확인할 때까지 닫아 둔 다른 사람의 몫(그 사람이 스스로 만든 채널의 자기 몫은 그대로)
  const withheld = (kind, targetId, version, k, by) => k.userId !== by.id && !!keyRestore.refusal(q.userById.get(k.userId))?.(kind, targetId, version);
  // 이미 있는 번호의 열쇠를 한 사람용으로 보관합니다(초대, 공간에 넣기, 가입 승인, 열쇠 건네주기). target 은 받는 사람, by 는 건네는 사람입니다.
  // 건네는 사람이 그 번호의 열쇠를 받은 적이 있어야 하고(자기가 모르는 번호를 남에게 건넬 수 없음), 줄마다 건네는 사람의 서명이 맞아야 합니다.
  // 이미 받은 번호는 덮어쓰지 않습니다. 다 받았으면 그 사람의 열쇠 요청을 지웁니다.
  // 링크로 들어와 아직 구성원의 앱이 확인해 주지 않은 사람인지
  const waitingUse = (kind, targetId, userId) => { const u = q.inviteUse.get(kind, targetId, userId); return u && !u.confirmed ? u : null; };
  function storeUserKeys(kind, targetId, target, list, by) {
    const cur = kind === 'space' ? spaceKeyVersion(targetId) : roomKeyVersion(targetId);
    if (list.some((k) => k.version > cur)) throw badKeys('errors.bad_keys_3');
    const refused = keyRestore.refusal(target); // 본인을 확인할 때까지 닫아 둔 곳에는 아무도 건네지 못해요(이 표시를 모르는 옛 앱도). 확인하면 다시 받아요.
    if (refused) {
      list = list.filter((k) => !refused(kind, targetId, k.version));
      if (!list.length) return 0;
    }
    for (const k of list) {
      if (!(kind === 'space' ? q.spaceKeyRow.get(targetId, k.version, by.id) : q.roomKeyRow.get(targetId, k.version, by.id))) throw badKeys('errors.bad_keys_4');
      requireGrantSigned(kind, targetId, k.version, k, target, by);
    }
    let added = 0;
    const at = now(), use = waitingUse(kind, targetId, by.id) ? null : waitingUse(kind, targetId, target.id); // 자기도 아직 확인을 기다리는 사람은 남을 확인해 주지 못해요
    const completed = tx(() => {
      for (const k of list) {
        const fresh = Number((kind === 'space' ? q.insertSpaceKey.run(targetId, k.version, target.id, k.wrapped, by.id, k.sig, k.prev, k.proof, at)
          : q.insertRoomKey.run(targetId, k.version, target.id, null, k.wrapped, by.id, k.sig, k.prev, k.proof, at)).changes);
        added += fresh;
        // 링크로 들어온 사람이 스스로 잠근 줄: 구성원이 서명한 줄로 한 번 바꿔요(본인에게는 스스로 잠근 줄을 계속 줌, ownKey). 그 뒤로는 직접 초대받은 사람과 같은 증거가 돼요(그 초대를 모르는 옛 앱에도).
        if (!fresh && use && k.version <= use.upto) (kind === 'space' ? q.endorseSpaceKey : q.endorseRoomKey).run(k.wrapped, by.id, k.sig, k.prev, k.proof, targetId, k.version, target.id);
        putHeld(kind, targetId, k.version, by, k.held);
      }
      if (use && list.some((k) => k.version === use.upto)) q.confirmInviteUse.run(kind, targetId, target.id);
      const complete = !missingVersions(kind, targetId, target.id).length;
      if (complete && kind === 'space') settleSignupGrant(target, at);
      return complete && q.dropKeyRequest.run(kind, targetId, target.id).changes;
    });
    if (completed) {
      // 요청이 다 채워졌다고 다른 구성원의 앱에 알립니다(그 앱의 화면에 떠 있던 확인을 거두게). 구성원 한 명이 건네주면 됩니다.
      const holders = kind === 'space' ? spaceIds(targetId) : new Set([...memberIds(targetId)].filter((id) => inSpace(q.room.get(targetId).space_id, id)));
      for (const id of holders) if (id !== target.id && id !== by.id) sendTo(id, { type: 'keys.request', kind, targetId, userId: target.id, done: true });
    }
    if (added) keysChanged([target.id], kind, targetId);
    return added;
  }
  // 나 말고 이 방의 열쇠 줄을 가진 사람이 있는지(중지됐거나 빠진 사람 포함). 공간 열쇠로 잠긴 줄(받는 사람 0, 공개 방이던 때의 것)은
  // 그것을 풀 수 있을 다른 구성원이 있을 때만 칩니다(혼자 있는 방에서 내가 그 줄을 풀지 못하면 건네줄 사람이 없으므로 내 앱이 새 열쇠를 만들게).
  const roomHeldByOthers = (roomId, userId) => !!db.prepare('SELECT 1 AS x FROM room_keys WHERE room_id = ? AND user_id NOT IN (?, 0) LIMIT 1').get(roomId, userId)
    || (!!(q.roomKeysOf.all(roomId, 0).length || q.openKeysOf.all(roomId).length) && [...audience(roomId)].some((uid) => uid !== userId));
  // 새 번호의 열쇠를 올릴 수 있는 때: 열쇠가 아직 없거나(처음 만들기), 구성원이 빠져 바꿔야 할 때뿐입니다. 번호는 지금 번호 + 1 이어야 합니다.
  function requireNextVersion(version, current, stale) {
    if (version !== current + 1) throw new HttpError(409, 'key_conflict', 'errors.key_conflict');
    if (current > 0 && !stale) throw new HttpError(409, 'key_current', 'errors.key_current');
  }
  // 잠긴 열쇠 한 줄을 앱에 내줄 때의 모양: 잠긴 값과 함께 건넨 사람(by)·서명·앞 번호와의 이음을 줍니다(앱이 확인).
  const keyOut = (k) => ({ version: k.version, wrapped: k.wrapped, by: k.created_by, sig: k.sig, prev: k.prev, proof: k.proof });
  // 내 몫의 줄: 링크로 들어와 스스로 잠근 줄이 있으면 그것(own, db.js). 구성원이 서명한 줄은 다른 앱에 주는 증거로만 써요.
  const ownKey = (k) => (k.own ? { ...k, ...JSON.parse(k.own) } : k);
  // 지금 번호를 만든 사람이 올린 확인값(held). 구성원의 앱이 그 번호의 열쇠로 확인해, 새로 들어온 앱도 있던 구성원을 알아봐요. 다른 사람의 값은 주지 않아요: 확인되지 않은 사람에게
  // 열쇠를 받은 사람도 값을 만들 수 있어, 그 서명을 증거로 치지 않는 뜻이 없어져요.
  // 링크로 들어와 스스로 잠근 줄도 같은 모양이라 빼요: 그 사람은 초대(entered)로 확인해요.
  const heldOut = (rows, version, kind, targetId) => { const k = rows.find((x) => x.version === version && x.created_by === x.user_id && x.held); return k && !(waitingUse(kind, targetId, k.user_id)?.upto >= version) ? { held: k.held } : {}; };
  // 내 앱에게: 내 지금 번호의 줄에 확인값이 있는지(없으면 앱이 올려요)
  const ownHeld = (grant, version) => (grant.version === version ? { held: !!grant.held } : {});
  // 내 줄을 건넨 사람이 그 번호의 자기 줄에 올린 확인값. 내 앱이 방금 푼 열쇠로 견줘, 그 사람이 열쇠를 아는 사람인지 봐요
  const byHeld = (kind, grant) => {
    const held = grant.created_by !== grant.user_id && (kind === 'space' ? q.spaceHeld.get(grant.space_id, grant.version, grant.created_by) : q.roomHeld.get(grant.room_id, grant.version, grant.created_by))?.held;
    return held ? { byHeld: held } : {};
  };
  const putHeld = (kind, targetId, version, user, held) => { if (typeof held === 'string' && PROOF_RE.test(held)) (kind === 'space' ? q.setSpaceHeld : q.setRoomHeld).run(held, targetId, version, user.id); };
  function historicalSigner(kind, grant) {
    if (!grant.history_proof || !proofKey) return null;
    const signer = q.userById.get(grant.created_by);
    const serverId = q.metaGet.get('server_id')?.value;
    if (!serverId || signer?.status !== 'deleted') return null;
    if (!matchesSignupProof(grant.history_proof, historicalGrantProof(proofKey, serverId, kind, grant, signer))) return null;
    return { publicKey: signer.public_key, signPublicKey: signer.sign_public_key };
  }
  function recipientKeyOut(kind, grant) {
    const signer = historicalSigner(kind, grant), before = keyRestore.signedBefore(kind, grant);
    return { ...keyOut(grant), ...(signer ? { historicalSigner: signer } : {}), ...(before ? { signedBefore: before } : {}) };
  }
  // 이메일로 확인하지 않은 채 비밀번호가 바뀐 사람(본인인지 모름·일부만 열림. 모두 열려 보이는 표시가 없는 사람도 빈 표시로 남아 있음): 그 사람이 새로 만든 열쇠를 다른 구성원의 앱이 받지 않을 수 있어요.
  const unverified = (user) => ['ask', 'some'].includes(keyRestore.out(user, true).restore?.how);
  // 내 몫의 지금 열쇠 줄을 내 앱이 아직 받아들이지 않았는지(아니면 이제 열었는지) 적어요. 내 줄에만, 누가 만든 줄이든 똑같이 적어요: 만든 사람이 위와 같은
  // 사람일 때만 적으면 답이 달라져 누가 그런 사람인지 알아낼 수 있어요. 만든 사람에게 알리는 것만 가리고, 방만 알려요. 있던 줄에 칸 하나라 늘지 않고,
  // 열면 지워지며, 나가거나 비밀번호를 다시 정하면 줄과 함께 없어져요.
  function noteUnopened(roomId, user, unopened) {
    const tell = (ids) => keysChanged([...new Set(ids)].filter((id) => id !== user.id && unverified(q.userById.get(id))), 'room', roomId);
    if (!unopened) return tell(q.clearUnopened.all(roomId, user.id).map((k) => k.created_by));
    const row = q.roomKeyNow.get(roomId, user.id);
    if (!row || row.unopened_at) return;
    q.setUnopened.run(now(), roomId, row.version, user.id);
    tell([row.created_by]);
  }
  // 요청한 사람의 바뀐 열쇠를 받아들이지 않아 묻지도 건네지도 않고 지나간 구성원들(`방:사람:공개 열쇠` → 번호들). 메모리에만 두고, 앱이 다시 알려요.
  const passed = new Map();
  const passKey = (roomId, user) => `${roomId}:${user.id}:${user.public_key}`;
  // 방의 지금 열쇠를 가진 구성원의 앱이 모두 지나갔는지. 하나라도 남았으면 그 사람이 접속해 저절로 열릴 수 있어요.
  const passedByAll = (roomId, user) => {
    const set = keyRestore.out(user, true).restore?.how === 'some' && passed.get(passKey(roomId, user));
    return !!set && q.roomKeyHolders.all(roomId, q.room.get(roomId).key_version).every((k) => k.id === user.id || set.has(k.id) || !keyMember('room', roomId, k.id));
  };
  // 구성원마다 가진 번호(오름차순)와, 그 가운데 마지막 다섯 줄(증거로 주는 것)
  function keysHeld(kind, targetId) {
    const [held, one] = kind === 'space' ? [q.spaceKeysHeld, q.spaceKeyOf] : [q.roomKeysHeld, q.roomKeyOf], versions = new Map();
    for (const { user_id: id, version } of held.all(targetId)) if (versions.has(id)) versions.get(id).push(version); else versions.set(id, [version]);
    const of = (userId) => versions.get(userId) || [], row = (userId) => (version) => one.get(targetId, version, userId);
    return { of, last: (userId) => of(userId).slice(-5).map(row(userId)), givers: (userId) => of(userId).map((v) => row(userId)(v).created_by) };
  }
  // keys/members 의 who=번호: 그 사람과, 그 사람에게 열쇠를 건넨 사람을 거슬러 올라간 구성원만 남겨요(한 사람의 증거만 볼 때 구성원 모두의 줄을 보내지 않게).
  function keyKin(url, list, idOf, giversOf) {
    const who = Number(url.searchParams.get('who'));
    if (!Number.isSafeInteger(who) || who <= 0) return list;
    const here = new Map(list.map((m) => [idOf(m), m])), keep = new Set(here.has(who) ? [who] : []);
    for (const id of keep) for (const by of giversOf(id)) if (here.has(by)) keep.add(by);
    return [...keep].map((id) => here.get(id));
  }
  // 그 공간·방의 구성원 번호(중지된 계정 포함). 앱이 "이 열쇠를 건넨 사람이 구성원인지" 볼 때 씁니다.
  const spaceMemberIdsAll = (spaceId) => db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId).map((r) => r.user_id);
  const keyTargetName = (kind, targetId, locale = 'ko') => (kind === 'space' ? (q.space.get(targetId)?.is_default ? errorText(locale, 'nav.allWorkspaces') : q.space.get(targetId)?.name || '') : (isDm(q.room.get(targetId)) ? errorText(locale, 'server.dm.title') : q.room.get(targetId)?.title || ''));
  // 앱이 로그인한 뒤와 열쇠가 바뀔 때마다 읽는 것: 내 공간·방의 잠긴 열쇠, 내가 건네줄 수 있는 열쇠 요청,
  // 내가 낸 열쇠 요청의 상태, 그리고 내가 맡겨 둔 "열쇠 기억"(잠긴 채로)
  // 열쇠 목록의 구성원 읽기. 공간 구성원은 한 요청 안에서 공간마다 한 번만 읽어요(방마다 다시 읽으면 방 1,000개 × 5,000명을 읽었어요). 결과는 예전과 같아요.
  function keyMemberReaders() {
    const spaceMemo = new Map(); // spaceId → 구성원 번호(spaceMemberIdsAll 의 순서 그대로)
    const insideMemo = new Map(); // spaceId → 위 번호의 Set
    const membersOfSpace = (spaceId) => {
      let ids = spaceMemo.get(spaceId);
      if (!ids) spaceMemo.set(spaceId, (ids = spaceMemberIdsAll(spaceId)));
      return ids;
    };
    const membersOfRoom = (room) => {
      let inside = insideMemo.get(room.space_id);
      if (!inside) insideMemo.set(room.space_id, (inside = new Set(membersOfSpace(room.space_id))));
      return q.memberIds.all(room.id).map((r) => r.user_id).filter((id) => inside.has(id));
    };
    // 앱에 주는 방의 구성원 번호(rooms[].members). 1:1 대화는 나갈 수 없으므로, 상대가 회사 전용으로 제한돼 워크스페이스에서 잠시 빠져도 목록에 남겨요:
    // 빼면 상대의 앱이 "나간 사람"으로 적어, 다시 연 뒤 새 열쇠에서 빠지고 화면에 물어요. 번호만 남기고, 이름과 열쇠 묶음(people·keyPeopleIds)은 지금처럼 주지 않아요.
    const listedInRoom = (room) => (isDm(room) ? q.memberIds.all(room.id).map((r) => r.user_id) : membersOfRoom(room));
    return { membersOfSpace, membersOfRoom, listedInRoom };
  }
  // 열쇠 목록의 people 에 드는 사람: 내 공간·방(keysFor 의 spaces·rooms) 구성원 모두에서 나를 뺀 것. 처음 나온 순서예요.
  // /api/keys 의 people 과 /api/keys/people 이 같은 사람만 주게 둘이 이것을 함께 써요(더 넓히지 않음).
  function keyPeopleIds(user, spaces = null, rooms = null) {
    if (!spaces || !rooms) {
      const { membersOfSpace, membersOfRoom } = keyMemberReaders();
      spaces = q.mySpaces.all(user.id).map((s) => ({ members: membersOfSpace(s.id) }));
      rooms = q.keyRooms.all(user.id, user.id).map((r) => ({ members: membersOfRoom(r) }));
    }
    return [...new Set([...spaces, ...rooms].flatMap((t) => t.members || []))].filter((id) => id !== user.id);
  }
  const restoreHere = (kind, id, u) => { const at = keyRestore.here(kind, id, u); return at ? { restoreHere: true, ...(at.skip.length ? { restoreSkip: at.skip } : {}) } : {}; };
  // 열쇠 묶음 한 줄(people 과 같은 칸).
  // lean(새 경로에서만): 어떻게 다시 들어온 사람인지(restore, keyRestore.js)와 재설정 증거의 바로 앞 열쇠 묶음(replacementPrevious)도 실어요.
  // related: 자리가 없는 목록이라, 보는 사람과 회사로 이어진 사람만 진짜 이름이에요(relatedTo)
  function keyPersonOut(u, related, lean = false) {
    const out = { publicKey: u.public_key, signPublicKey: u.sign_public_key, name: nameAt(related(u), u.id, u.name), ...replacementOf(u), ...(lean ? keyRestore.out(u) : {}) };
    if (lean && out.replacementProof && u.key_previous) {
      try { out.replacementPrevious = JSON.parse(u.key_previous); } catch { /* 읽을 수 없으면 싣지 않아요(앱은 바뀐 열쇠로 봄) */ }
    }
    return out;
  }
  // lean(people=0): people(구성원 모두의 열쇠 묶음)을 빼고, 대신 내 열쇠 줄을 건넨 사람의 묶음(peopleNeeded)과 지문 기록(pins), peopleAt 을 줘요.
  // 앱은 나머지를 /api/keys/people 에서 쪽으로, 그 뒤로는 peopleAt 이후 바뀐 사람만 받아요(설계 H6).
  // peopleAt(설계 H6, 보안 검토 LOW-A): 순번을 서버만 아는 값(meta 의 keys_cursor_secret)으로 잠가(AES-256-GCM) 줘요. 앱은 받은 그대로
  // 돌려주고 견줄 때도 같은지만 봐요. 같은 사람·같은 순번이면 같은 값이 되게 IV 를 HMAC 으로 만들어요(바뀌지 않았으면 다시 받지 않게).
  // 받는 사람 번호를 함께 묶어(AAD) 남의 값을 가져다 쓸 수 없어요. 풀 수 없는 값이면 null(처음부터 다시 받으라는 신호).
  // HMAC(IV)용과 AES-GCM용 열쇠는 HKDF 로 나눠요. 순번은 15자리로 채워 값의 길이로 자릿수가 드러나지 않게 해요(k2, 늘 58자).
  let keysCursorKeys = null;
  function keysCursorSecret() {
    if (!keysCursorKeys) {
      let secret = q.metaGet.get('keys_cursor_secret')?.value;
      if (!secret) {
        q.metaSet.run('keys_cursor_secret', crypto.randomBytes(32).toString('hex'));
        secret = q.metaGet.get('keys_cursor_secret').value;
      }
      const derive = (info) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'hex'), Buffer.alloc(0), info, 32));
      keysCursorKeys = { iv: derive('ohabout/keys-cursor/iv'), aes: derive('ohabout/keys-cursor/aes') };
    }
    return keysCursorKeys;
  }
  function keysCursor(userId, seq) {
    const keys = keysCursorSecret();
    const text = String(seq).padStart(15, '0');
    const iv = crypto.createHmac('sha256', keys.iv).update(`${userId}|${text}`).digest().subarray(0, 12);
    const c = crypto.createCipheriv('aes-256-gcm', keys.aes, iv);
    c.setAAD(Buffer.from(`keys-cursor|${userId}`));
    const body = Buffer.concat([c.update(text), c.final()]);
    return 'k2.' + Buffer.concat([iv, body, c.getAuthTag()]).toString('base64url');
  }
  function keysCursorSeq(userId, cursor) {
    if (!KEYS_CURSOR_RE.test(cursor)) return null;
    try {
      const raw = Buffer.from(cursor.slice(3), 'base64url');
      if (raw.length !== 43) return null;
      const d = crypto.createDecipheriv('aes-256-gcm', keysCursorSecret().aes, raw.subarray(0, 12));
      d.setAAD(Buffer.from(`keys-cursor|${userId}`));
      d.setAuthTag(raw.subarray(27));
      const text = Buffer.concat([d.update(raw.subarray(12, 27)), d.final()]).toString();
      return /^\d{15}$/.test(text) ? Number(text) : null;
    } catch {
      return null;
    }
  }
  // 공개 채널에서 앱이 할 일(새 앱만 읽는 칸): open 은 공개 줄을 채워도 되는 채널, newcomers 는 지금 번호의 자기 몫이 없는 사람.
  // dm 은 1:1 대화: 앱이 기억해 두었다가, 서버가 나중에 공개 채널이라고 해도 채우지 않아요(1:1 대화는 공개가 될 수 없음).
  // 열쇠가 바뀐 뒤 본인을 확인하지 않은 사람에게는 주지 않아요: 그 사람이 올린 줄은 다른 앱이 받지 않아요.
  function openRoomOut(r, user) {
    if (isDm(r)) return { dm: true };
    if (!openable(r) || unverified(user)) return {};
    const lacking = r.key_version > 0 ? q.newcomers.all(r.id, r.space_id, r.key_version).map((m) => m.id).filter((id) => id !== user.id && !keyRestore.refusal(q.userById.get(id))) : [];
    return { open: true, ...(lacking.length ? { newcomers: lacking } : {}) };
  }
  // 공개 채널의 지금 번호를 만든 사람과 그 확인값. 줄에 든 열쇠가 그 사람이 만든 것인지 앱이 견줘요(가짜 열쇠를 처음 받는 열쇠로 기억하지 않게). 공개 줄에 붙이고(안 열린다고 알린
  // 줄에도), 공개 줄이 없으면 내 몫의 줄에 붙여요: 누가 가짜 내 몫을 건네 두었을 수 있어요
  const makerOut = (r) => { const maker = r.key_version > 0 && openable(r) && q.roomKeyMaker.get(r.id, r.key_version); return maker ? { maker } : {}; };
  // 초대 링크에서 앱이 할 일(새 앱만 읽는 칸): links 는 번호가 빠진(곧 새 번호가 생길) 살아 있는 링크, entered 는 링크로 들어와 확인을 기다리는 사람. 본인인지 확인되지 않은 계정에는 주지 않아요.
  function invitesFor(user) {
    const out = new Map(), at = (kind, id) => { const key = `${kind}:${id}`; if (!out.has(key)) out.set(key, {}); return out.get(key); };
    if (unverified(user)) return () => ({});
    let left = INVITE_LINKS_OUT;
    for (const p of q.openInvites.all(user.id, isoAt(clock()))) {
      if (!left) break;
      const t = (p.kind === 'space' ? q.space : q.room).get(p.target_id), has = q.inviteKeys.all(p.link_id, p.kind).map((k) => k.version), from = inviteFrom(p, p.history_visible);
      if (!(p.kind === 'space' ? spaceStale(t) : roomStaleShown(t)) && has.filter((v) => v >= from).length >= t.key_version - from + 1) continue;
      left -= 1;
      (at(p.kind, p.target_id).links ||= []).push({ id: p.link_id, from, has, pass: JSON.parse(p.pass) });
    }
    // 먼저 들어온 사람부터: 링크로 들어온 사람이 이어 초대했으면 앞사람을 확인해야 뒷사람도 확인돼요
    for (const u of q.openInviteUses.all(user.id, isoAt(clock() - INVITE_USE_MS)).sort((a, b) => a.at - b.at)) if (!keyRestore.refusal(q.userById.get(u.user_id))) (at(u.kind, u.target_id).entered ||= []).push({ userId: u.user_id, pass: JSON.parse(u.pass), use: JSON.parse(u.use) });
    return (kind, id) => out.get(`${kind}:${id}`) || {};
  }
  function keysFor(user, locale = 'ko', { lean = false } = {}) {
    const invites = lean ? invitesFor(user) : () => ({});
    const { membersOfSpace, membersOfRoom, listedInRoom } = keyMemberReaders();
    // restoreHere: 내가 비밀번호를 다시 정하기 전부터 있던 곳. 내 앱은 그런 곳에서 구성원을 미리 확인하지 않아요(다시 정한 사람에게만 붙음)
    const renewed = keyRestore.out(user).restore?.how === 'mail', mineHere = (kind, id) => (renewed && keyRestore.here(kind, id, user) ? { restoreHere: true } : {});
    // fresh: 다른 구성원이 방금 만들어 아직 열쇠가 없는 공간·방. 남은 시간(ms) 동안 앱은 첫 열쇠를 만들지 않고 만든 사람의 앱을 기다려요(옛 앱은 모르는 칸이라 지금처럼).
    const at = clock(), closed = keyRestore.refusal(user);
    const freshFor = (x, here) => { const ms = x.key_version === 0 && x.created_by && x.created_by !== user.id && here(x.created_by) ? Date.parse(x.created_at) + FRESH_ROOM_MS - at : 0; return ms > 0 ? { fresh: Math.min(ms, FRESH_ROOM_MS) } : {}; }; // 서버 시계가 뒤로 가도 그보다 길게 기다리게 하지 않아요
    const spaces = q.mySpaces.all(user.id).map((s) => ({
      ...freshFor(s, (id) => spaceIds(s.id).has(id)), spaceId: s.id, isDefault: !!s.is_default, ...(isOrgHome(s) ? { orgHome: true } : {}), version: s.key_version, stale: spaceStale(s), ...mineHere('space', s.id), ...invites('space', s.id), members: membersOfSpace(s.id),
      keys: q.spaceKeysOf.all(s.id, user.id).map(ownKey).map((grant) => ({ ...recipientKeyOut('space', grant), ...ownHeld(grant, s.key_version), ...byHeld('space', grant) })),
    }));
    const roomRows = q.keyRooms.all(user.id, user.id);
    const rooms = roomRows.map((r) => ({
      // visibility: 열쇠 구조를 알려 주는 값이라 늘 'private'(어느 방이든 구성원마다 잠금). 공개 채널이어도 그렇습니다:
      // 업데이트하지 않은 옛 앱은 'public' 을 보면 방 열쇠를 공간 열쇠로 잠그고 풀려 하므로, 채널의 공개 여부는 방 정보(roomOut)로만 알립니다.
      roomId: r.id, spaceId: r.space_id, visibility: 'private', joined: !!r.joined, version: r.key_version, stale: roomStaleShown(r), ...freshFor(r, (id) => q.member.get(r.id, id)), ...(lean ? openRoomOut(r, user) : {}),
      ...mineHere('room', r.id), ...invites('room', r.id), members: listedInRoom(r),
      keys: q.roomKeysOf.all(r.id, user.id).map(ownKey).map((grant) => ({ ...recipientKeyOut('room', grant), ...ownHeld(grant, r.key_version), ...byHeld('room', grant), ...(grant.version === r.key_version && !q.openKeyAt.get(r.id, r.key_version) ? makerOut(r) : {}), ...(grant.unopened_at ? { unopened: true } : {}) })),
      // shared: 공간 열쇠로 잠근 줄(옛 공개 방의 지난 번호와 공개 채널의 줄). retired: 올린 사람이 떠났거나 열쇠가 바뀐 줄. 전에 열어 본 앱만 열 수 있어 빠진 번호로 쳐요. bad: 누가 안 열린다고 알린 줄.
      shared: [...q.roomKeysOf.all(r.id, 0).map((grant) => ({ ...recipientKeyOut('room', grant), spaceKeyVersion: grant.space_key_version })),
        ...q.openKeysOf.all(r.id).filter((k) => !closed?.('room', r.id, k.version)).map((k) => ({ ...recipientKeyOut('room', k), spaceKeyVersion: k.space_key_version, ...(k.version === r.key_version ? makerOut(r) : {}), ...(openUsable(k, r.space_id) ? {} : { retired: true, ...(k.bad ? { bad: true } : {}) }) }))],
    }));
    const requests = [];
    for (const r of q.keyRequestsFor.all({ $me: user.id })) {
      if (!keyMember(r.kind, r.target_id, user.id) || !keyRequestShown(r.kind, r.target_id, user.id, r.user_id)) continue;
      let missing = keyMember(r.kind, r.target_id, r.user_id) ? missingVersions(r.kind, r.target_id, r.user_id) : [];
      // 그사이 빠졌거나 이미 다 받은 사람의 요청은 지웁니다.
      if (!missing.length) { q.dropKeyRequest.run(r.kind, r.target_id, r.user_id); continue; }
      const u = personAt(r.kind === 'space' ? companySpace(r.target_id) : companyRoom(r.target_id), q.userById.get(r.user_id));
      const refused = keyRestore.refusal(u);
      if (refused) missing = missing.filter((v) => !refused(r.kind, r.target_id, v));
      if (!missing.length) continue; // 본인을 확인할 때까지 닫아 둔 곳의 요청은 아무에게도 묻지 않아요(옛 앱도 묻지 않게 서버에서)
      requests.push({
        // 화면의 확인 창에 쓰는 이름(서버가 알려 준 값이라 안내용입니다)
        kind: r.kind, targetId: r.target_id, userId: r.user_id, name: u.name, email: emailOpen(user.id, u.id, u.show_email) ? u.email : '', targetName: keyTargetName(r.kind, r.target_id, locale),
        ...keyRequestView(r.kind, r.target_id, u, missing, r.review),
      });
    }
    const trust = q.trust.get(user.id), related = relatedTo(user);
    const ids = keyPeopleIds(user, spaces, roomRows.map((r) => ({ members: membersOfRoom(r) })));
    if (lean) {
      // 건넨 사람(내 줄·공간 열쇠로 잠근 줄의 by)의 묶음만. people 에 드는 사람이어야 해요(people 보다 넓히지 않음).
      const inPeople = new Set(ids);
      const by = [...new Set([...spaces, ...rooms].flatMap((t) => [...(t.keys || []), ...(t.shared || [])].map((k) => k.by)))].filter((id) => inPeople.has(id));
      const peopleNeeded = {};
      for (const u of q.keyPeoplePage.all(JSON.stringify(by), 0, null, by.length || 1)) peopleNeeded[u.id] = keyPersonOut(u, related, true);
      const pins = q.keyPins.get(user.id), mine = keyRestore.refusal(user);
      return {
        publicKey: user.public_key, signPublicKey: user.sign_public_key, spaces, rooms, requests, peopleNeeded, peopleAt: ids.length ? keysCursor(user.id, q.keyPeopleAt.get(JSON.stringify(ids)).at ?? 0) : null,
        serverId: deletionServerId, ...keyRestore.out(user, true), // restore: 내 열쇠가 바뀐 까닭(왜 기다리는지 알릴 때)
        // unopened: 내가 만든 열쇠를 아직 못 여는 구성원이 있는 방과 그렇게 된 지 몇 ms 인지(누구인지는 주지 않음)
        unopened: unverified(user) ? q.unopenedBy.all(user.id).map((r) => ({ roomId: r.room_id, ago: Math.max(0, Date.parse(now()) - Date.parse(r.at)) })) : [],
        waiting: q.myKeyRequests.all(user.id).map((r) => ({ kind: r.kind, targetId: r.target_id, review: !!r.review || !!mine && missingVersions(r.kind, r.target_id, user.id).some((v) => mine(r.kind, r.target_id, v)) || r.kind === 'room' && passedByAll(r.target_id, user) })),
        trust: trust ? { version: trust.version, blob: trust.blob } : null,
        pins: pins ? { version: pins.version, blob: pins.blob } : null,
      };
    }
    // people: 위 공간·방의 구성원 모두의 열쇠 묶음. 앱이 함께 있는 사람의 열쇠를 미리 기억해 두었다가, 나중에 바뀌면(비밀번호 재설정) 알아봅니다.
    // 사람마다 읽지 않고 한 번에 읽어요(keyPeopleByIds). 넣는 순서는 예전처럼 처음 나온 순서예요.
    const people = {};
    const rows = new Map(q.keyPeopleByIds.all(JSON.stringify(ids)).map((u) => [u.id, u]));
    for (const id of ids) {
      const u = rows.get(id);
      if (u) people[id] = keyPersonOut(u, related);
    }
    return {
      publicKey: user.public_key, signPublicKey: user.sign_public_key, spaces, rooms, requests, people, serverId: deletionServerId,
      waiting: q.myKeyRequests.all(user.id).map((r) => ({ kind: r.kind, targetId: r.target_id, review: !!r.review })),
      trust: trust ? { version: trust.version, blob: trust.blob } : null,
    };
  }

  // ---------- HTTP ----------
  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req.iterator({ destroyOnReturn: false })) {
      size += c.length;
      if (size > 1_000_000) throw new HttpError(413, 'too_large', 'errors.too_large');
      chunks.push(c);
    }
    if (!chunks.length) return {};
    // 본문은 JSON 으로만 받습니다. 다른 사이트의 웹 쪽이 브라우저의 단순 요청(text/plain 등)으로 보내는 것을 막습니다.
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) throw new HttpError(415, 'bad_content_type', 'errors.bad_content_type');
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'bad_json', 'errors.bad_json'); }
    // null·배열·숫자 같은 값은 받지 않습니다(뒤에서 b.email 처럼 읽다가 500 이 나고 로그가 쌓이던 문제).
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'bad_json', 'errors.bad_json_2');
    return body;
  }

  // ---------- 첨부 올리기 제한 ----------
  const uploads = new Map(); // userId -> { list: [{ at, bytes }], inflight }
  let reservedBytes = 0; // 지금 받고 있는 올리기들이 맡아 둔 크기(디스크 여유 계산에 넣음)
  const reservedBy = { room: 0, feedback: 0 }; // 그 가운데 방 첨부·개선 요청 첨부의 몫(각자의 상한 계산에 넣음)
  let storageLoggedAt = 0;
  // 데이터 폴더(DB·첨부가 있는 디스크)의 남은 공간. 글을 쓸 때마다 묻지 않게 5초 동안 기억합니다.
  const dataRoot = dbPath === ':memory:' ? fileRoot : dirname(dbPath);
  let diskSeen = { at: 0, free: Infinity };
  function diskFree(fresh = false) {
    if (fresh || Date.now() - diskSeen.at > 5000) {
      let free = Infinity;
      try { const st = statfsSync(dataRoot); free = st.bavail * st.bsize; } catch {}
      diskSeen = { at: Date.now(), free };
    }
    return diskSeen.free;
  }
  let diskLoggedAt = 0;
  // 글·판정·할 일처럼 DB 에 내용을 쓰기 전에 부릅니다. 디스크가 거의 차서 쓰다 실패하면(SQLITE_FULL) "서버 오류"로만 보이므로, 먼저 짧은 이유로 거절합니다.
  function requireDiskSpace() {
    const free = diskFree();
    if (free >= LIM.minFreeBytes) return;
    if (Date.now() - diskLoggedAt > 600e3) {
      diskLoggedAt = Date.now();
      logLine('error', 'disk_low', { freeMb: Math.floor(free / 1024 / 1024), minMb: Math.floor(LIM.minFreeBytes / 1024 / 1024), action: '글·첨부 쓰기를 거절함. 데이터 폴더의 디스크를 정리해 주세요.' }); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    }
    throw new HttpError(507, 'disk_full', 'errors.disk_full');
  }
  const mbOf = (n) => Math.round(n / 1024 / 1024);
  const mb = (n) => mbOf(n).toLocaleString('ko-KR');
  const hourBytes = (u, feedback = false) => u.list.reduce((sum, x) => sum + (!!x.feedback === feedback ? x.bytes : 0), 0);
  function storageFull(used) {
    // 관리자가 알 수 있게 로그에 남깁니다(10분에 한 번). GET /api/admin/health 의 warnings 에도 보입니다(앱 관리자 전용).
    if (Date.now() - storageLoggedAt > 600e3) {
      storageLoggedAt = Date.now();
      logLine('error', 'files_full', { usedMb: Math.round(used / 1024 / 1024), action: `첨부 저장 공간이 가득 차 올리기를 거절했어요(방 첨부 상한 ${mb(LIM.filesTotalBytes)}MB). ROOM_FILES_MAX_MB를 늘리거나 디스크를 정리해 주세요.` }); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    }
    return new HttpError(507, 'storage_full', 'errors.storage_full');
  }
  // 거절한 요청의 남은 본문을 버립니다. 앱(fetch)은 본문을 다 보낸 뒤에야 응답을 읽어서, 서버가 바로 끊으면 거절 사유 대신 "연결 끊김"으로 보입니다.
  // 그래서 응답은 바로 보내되 연결은 두고, 남은 본문을 정해진 양(max)·시간(LIM.drainMs)까지만 받아 버립니다. 넘으면 끊습니다.
  function drainBody(req, max = LIM.drainBytes) {
    let left = max;
    const stop = () => { clearTimeout(timer); req.off('data', onData); };
    const cut = () => { stop(); req.socket?.destroy(); };
    const onData = (c) => { left -= c.length; if (left < 0) cut(); };
    const timer = setTimeout(cut, LIM.drainMs);
    timer.unref();
    req.on('data', onData);
    req.once('end', stop);
    req.once('close', stop);
    req.resume();
  }
  // 올리기 전에 제한을 확인하고 자리를 맡아 둡니다(알린 크기만큼). 받는 동안 알린 크기를 넘으면 그만큼 더 맡습니다.
  // 먼저 맡아 두므로 동시에 여러 개를 올려도 합계가 상한을 넘지 않고, 이미 받기 시작한 올리기가 나중에 온 것 때문에 실패하지 않습니다.
  // feedback: 개선 요청 첨부면 true(1시간 총량을 방 첨부와 따로 셉니다).
  function beginUpload(userId, declared, feedback = false, replay = false) {
    const t = Date.now();
    let u = uploads.get(userId);
    if (!u) uploads.set(userId, (u = { list: [], inflight: 0 }));
    u.list = u.list.filter((x) => x.open || t - x.at < 3600e3);
    const hourMax = feedback ? LIM.feedbackBytesPerHour : LIM.uploadBytesPerHour;
    const overHour = (more) => rateLimit && hourBytes(u, feedback) + more > hourMax;
    // 저장 공간이 모자라면 지금 쓰는 양을, 괜찮으면 -1 을 돌려줍니다(첨부 상한과 디스크 여유를 매번 다시 읽음).
    // 방 첨부와 개선 요청 첨부는 상한을 따로 봅니다. 디스크 여유는 둘을 합쳐 봅니다.
    const kind = feedback ? 'feedback' : 'room';
    const overStorage = (more) => {
      const used = (feedback ? q.feedbackFilesTotal : q.filesTotal).get().n + reservedBy[kind];
      if (used + more > (feedback ? LIM.feedbackFilesTotalBytes : LIM.filesTotalBytes)) return used;
      if (diskFree(true) < LIM.minFreeBytes + reservedBytes + more) return used;
      return -1;
    };
    if (rateLimit && u.list.filter((x) => t - x.at < 60e3).length >= LIM.uploadsPerMinute) {
      throw new HttpError(429, 'upload_limited', 'errors.upload_limited', undefined, { uploadsPerMinute: LIM.uploadsPerMinute });
    }
    if (!replay && overHour(declared)) throw new HttpError(429, 'upload_limited', 'errors.upload_limited_2', undefined, { mb: mbOf(hourMax) });
    if ((replay ? 0 : q.pendingFiles.get(userId).n) + u.inflight >= LIM.pendingFiles) {
      throw new HttpError(429, 'too_many_pending', 'errors.too_many_pending', undefined, { pendingFiles: LIM.pendingFiles });
    }
    const full = replay ? -1 : overStorage(declared);
    if (full >= 0) throw storageFull(full);
    const entry = { at: t, bytes: replay ? 0 : declared, open: true, feedback };
    let received = 0;
    let reserved = entry.bytes;
    reservedBytes += reserved;
    reservedBy[kind] += reserved;
    u.list.push(entry);
    u.inflight += 1;
    return {
      add(n) {
        received += n;
        if (replay || received <= reserved) return;
        // 알린 크기보다 더 오면(크기를 알리지 않은 올리기 포함) 그만큼 더 맡습니다.
        const more = received - reserved;
        if (overHour(more)) throw new HttpError(429, 'upload_limited', 'errors.upload_limited_2', undefined, { mb: mbOf(hourMax) });
        const used = overStorage(more);
        if (used >= 0) throw storageFull(used);
        reserved += more;
        reservedBytes += more;
        reservedBy[kind] += more;
        entry.bytes = reserved;
      },
      // saved: 파일이 저장됐는지. 저장되지 않은 올리기는 1시간 총량에 세지 않습니다(1분 횟수에는 셈).
      end(saved) {
        u.inflight -= 1;
        reservedBytes -= reserved;
        reservedBy[kind] -= reserved;
        entry.open = false;
        entry.bytes = saved ? received : 0;
      },
    };
  }
  // 운영자가 알아야 할 상태. /api/health 에는 이유 코드만, GET /api/admin/health 에는 메시지까지 내보냅니다(자세한 숫자는 넣지 않음).
  // lastAt: 가장 최근 사본의 날짜 이름, error: 마지막 백업이 실패한 이유, check: 마지막으로 만든 사본의 무결성 확인 결과('ok'·'failed', 아직 없으면 null).
  const backupState = { lastAt: null, error: '', check: null };
  // DB 에 실제로 쓰고 다시 읽어 봅니다(health_probe 한 줄). 디스크가 차거나 파일이 잠겨 쓰기가 막힌 것을 알아챕니다.
  const probeStmt = { put: db.prepare('INSERT INTO health_probe (id, at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at'), get: db.prepare('SELECT at FROM health_probe WHERE id = 1') };
  function probeDb() {
    const mark = `${now()}#${crypto.randomBytes(4).toString('hex')}`;
    try {
      probeStmt.put.run(mark);
      return probeStmt.get.get()?.at === mark ? { ok: true } : { ok: false, error: 'read_back_mismatch' };
    } catch (e) {
      return { ok: false, error: errInfo(e), full: (Number(e?.errcode) & 0xff) === 13 };
    }
  }
  // 이벤트 루프 지연: 한 스레드가 오래 막히면 그동안 모든 요청·소켓이 멈춥니다. 10초마다 그 사이의 가장 긴 지연을 적고, 최근 1분 것을 봅니다.
  const loopDelay = monitorEventLoopDelay({ resolution: 20 });
  loopDelay.enable();
  const loopWindows = [];
  const loopTimer = setInterval(() => {
    loopWindows.push(loopDelay.max / 1e6);
    if (loopWindows.length > 6) loopWindows.shift();
    loopDelay.reset();
  }, 10e3);
  loopTimer.unref();
  const loopDelayMs = () => Math.round(Math.max(loopDelay.max / 1e6, ...loopWindows));
  // 운영자가 알아야 할 상태. /api/health 에는 이유 코드만, GET /api/admin/health 에는 메시지까지 내보냅니다(자세한 숫자는 넣지 않음).
  // level: 'error' 는 서버가 제대로 돌지 못하는 상태(healthy 가 false), 'warn' 은 사람이 손봐야 하는 상태.
  function healthWarnings(db = probeDb()) {
    const list = [];
    // 지원 메일은 공식 사이트의 지원·정책 페이지에만 보이므로, 그 페이지를 내는 서버에서만 알립니다.
    if (publicMode && servesOfficialSite && !contactEmail) list.push({ code: 'support_email_missing', level: 'warn' });
    if (!db.ok) list.push({ code: 'db_write_failed', level: 'error' });
    if (!encrypted) list.push({ code: 'no_tls', level: 'warn' });
    const used = q.filesTotal.get().n;
    if (used >= LIM.filesTotalBytes) list.push({ code: 'files_full', level: 'warn' });
    else if (used >= LIM.filesTotalBytes * 0.9) list.push({ code: 'files_nearly_full', level: 'warn' });
    const free = diskFree(true);
    if (free < LIM.minFreeBytes) list.push({ code: 'disk_full', level: 'warn' });
    else if (free < LIM.minFreeBytes * 2) list.push({ code: 'disk_low', level: 'warn' });
    if (backupState.error) list.push({ code: 'backup_failed', level: 'warn' });
    if (pendingAccountDeletions.size) list.push({ code: 'account_deletion_pending', level: 'warn' });
    if (deletionJournal?.hasExternalErasure()) list.push({ code: 'account_deletion_external_pending', level: 'warn' });
    if (backupState.check === 'failed') list.push({ code: 'backup_check_failed', level: 'warn' });
    // 백업이 켜져 있는데 이틀 넘게 새 사본이 없으면(서버를 막 켜서 오늘 사본을 만드는 중일 때는 빼고)
    if (backupRoot && !backupRunning && (!backupState.lastAt || backupState.lastAt < backupDay(Date.now() - 2 * DAY_MS))) list.push({ code: 'backup_stale', level: 'warn' });
    if (loopDelayMs() >= 2000) list.push({ code: 'event_loop_slow', level: 'warn' });
    return list;
  }

  // 요청을 처리하다 오류가 났을 때, 응답을 받을 상대가 이미 연결을 끊었는지.
  // req.destroyed 만 보면 안 됩니다: Node 는 본문을 다 읽은 요청도 destroyed 로 표시해서, 본문을 다 받은 뒤에 난 서버 오류(DB 오류 등)까지
  // "상대가 끊음"으로 보고 응답하지 않게 됩니다(앱은 연결이 끊길 때까지 기다림). 본문을 다 받았으면(req.complete) 응답 쪽 연결이 살아 있는지를 봅니다.
  const clientGone = (req, res, e) => req.aborted || e?.code === 'ECONNRESET' || res.destroyed || !!res.socket?.destroyed || (req.destroyed && !req.complete);

  // 파일 올리기·받기 요청이 실패했을 때의 응답(방 첨부와 개선 요청 첨부가 함께 씁니다).
  // 디스크가 가득 차서 SQLite 가 쓰지 못한 오류(SQLITE_FULL)는 서버 오류 대신 507 과 짧은 이유로 알립니다.
  const diskFullError = (e) => (!e?.status && (Number(e?.errcode) & 0xff) === 13 ? new HttpError(507, 'disk_full', 'errors.disk_full_2') : e);
  // ---------- 내 Mac 에 넘기는 에이전트 첨부(drops, docs/remote-ai.md) ----------
  // 폰이 파일마다 새 열쇠로 잠가 올리고(POST /api/me/drops), 같은 사람의 Mac 이 받아 간 뒤 지워요(GET·DELETE /api/me/drops/<번호>).
  // 열쇠는 원격 메시지(내 공개 열쇠로 잠김) 안에만 있어 서버는 풀 수 없습니다. 받아 가지 않은 것은 LIM.dropKeepMs 뒤에 지워요.
  const DROP_ID = /^[0-9a-f]{32}$/;
  const dropHours = new Map(); // userId -> [{ at, bytes }] 1시간 동안 올린 양
  const dropInflight = new Map(); // userId -> 지금 받고 있는 수
  const dropInflightBytes = new Map(); // userId -> 지금 받고 있는 올리기들이 받은 양(1시간 한도에 함께 셈, 동시에 올려도 넘지 않게)
  const dropDir = (userId) => join(dropRoot, String(userId));
  const liveDrops = (userId) => { try { return readdirSync(dropDir(userId)).filter((n) => DROP_ID.test(n)).length; } catch { return 0; } };
  function sweepDrops() {
    const t = Date.now();
    let users = [];
    try { users = readdirSync(dropRoot, { withFileTypes: true }); } catch {}
    for (const u of users) {
      if (!u.isDirectory() || !/^\d+$/.test(u.name)) continue;
      const dir = join(dropRoot, u.name);
      let names = [];
      try { names = readdirSync(dir); } catch {}
      for (const n of names) {
        const f = join(dir, n);
        try { if (t - statSync(f).mtimeMs > LIM.dropKeepMs) rmSync(f, { force: true }); } catch {}
      }
      try { if (!readdirSync(dir).length) rmdirSync(dir); } catch {}
    }
    for (const [id, list] of dropHours) {
      const kept = list.filter((x) => t - x.at < 3600e3);
      if (kept.length) dropHours.set(id, kept); else dropHours.delete(id);
    }
  }
  async function dropRequest(req, res, dropId) {
    const user = auth(req);
    const json = { 'Content-Type': 'application/json; charset=utf-8' };
    if (dropId) {
      const f = join(dropDir(user.id), dropId); // 내 폴더만 봐요(다른 사람의 번호를 알아도 받거나 지울 수 없음)
      if (req.method === 'DELETE') {
        rmSync(f, { force: true });
        res.writeHead(200, json);
        return void res.end(JSON.stringify({ ok: true }));
      }
      let st;
      try { st = statSync(f); } catch { throw new HttpError(404, 'no_file', 'errors.no_file'); }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store' });
      return void createReadStream(f).on('error', () => res.destroy()).pipe(res); // 읽는 사이에 지워졌으면 끊어요(받는 쪽은 실패로 봄)
    }
    sweepDrops(); // 남아 있는 것(받아 간 사람 폴더만 남아 가벼움)을 올리기마다 먼저 치워 한도를 바르게 세요
    const declared = Number(req.headers['content-length'] || 0);
    const tooLarge = () => new HttpError(413, 'file_too_large', 'errors.file_too_large', undefined, { floor: Math.floor(LIM.dropMax / 1024 / 1024) });
    if (declared > LIM.dropMax) throw tooLarge();
    hit(`drop:${user.id}`, LIM.dropsPerMinute, 'errors.upload_limited', 60e3, { uploadsPerMinute: LIM.dropsPerMinute });
    const t = Date.now();
    const hour = (dropHours.get(user.id) || []).filter((x) => t - x.at < 3600e3);
    const hourUsed = hour.reduce((n, x) => n + x.bytes, 0);
    if (rateLimit && hourUsed + declared > LIM.dropBytesPerHour) throw new HttpError(429, 'upload_limited', 'errors.upload_limited_2', undefined, { mb: mbOf(LIM.dropBytesPerHour) });
    const busy = dropInflight.get(user.id) || 0;
    if (liveDrops(user.id) + busy >= LIM.dropsLive) throw new HttpError(429, 'too_many_pending', 'errors.too_many_pending', undefined, { pendingFiles: LIM.dropsLive });
    const want = declared || LIM.dropMax; // 크기를 알리지 않았으면 한도만큼 맡아 둬요
    if (diskFree(true) < LIM.minFreeBytes + reservedBytes + want) throw new HttpError(507, 'disk_full', 'errors.disk_full');
    const id = crypto.randomBytes(16).toString('hex');
    const tmp = join(dropRoot, '.tmp', `${id}.part`);
    let size = 0;
    let counted = 0;
    let fh = null;
    dropInflight.set(user.id, busy + 1);
    reservedBytes += want;
    try {
      // 본문을 메모리에 모으지 않고 임시 파일에 흘려 쓰면서 크기를 셉니다(방 첨부와 같게). 한도를 넘으면 바로 그만 받고 지웁니다.
      fh = await open(tmp, 'wx', 0o600);
      for await (const c of req.iterator({ destroyOnReturn: false })) {
        size += c.length;
        if (size > LIM.dropMax) throw tooLarge();
        dropInflightBytes.set(user.id, (dropInflightBytes.get(user.id) || 0) + c.length);
        counted += c.length;
        if (rateLimit && hourUsed + dropInflightBytes.get(user.id) > LIM.dropBytesPerHour) throw new HttpError(429, 'upload_limited', 'errors.upload_limited_2', undefined, { mb: mbOf(LIM.dropBytesPerHour) }); // 크기를 알리지 않은 올리기·동시에 올리는 것도 받는 동안 셈
        await fh.write(c);
      }
      await fh.close();
      fh = null;
      if (!size) throw new HttpError(400, 'empty', 'errors.empty_2');
      requireSession(user.s_key); // 받는 사이에 로그아웃했으면 두지 않아요
      mkdirSync(dropDir(user.id), { recursive: true, mode: 0o700 });
      renameSync(tmp, join(dropDir(user.id), id));
      dropHours.set(user.id, [...(dropHours.get(user.id) || []), { at: t, bytes: size }]);
      res.writeHead(200, json);
      return void res.end(JSON.stringify({ drop: { id, size } }));
    } catch (e) {
      if (fh) await fh.close().catch(() => {});
      rmSync(tmp, { force: true });
      throw e;
    } finally {
      reservedBytes -= want;
      const n = (dropInflight.get(user.id) || 1) - 1;
      if (n > 0) dropInflight.set(user.id, n); else dropInflight.delete(user.id);
      const left = (dropInflightBytes.get(user.id) || 0) - counted;
      if (left > 0) dropInflightBytes.set(user.id, left); else dropInflightBytes.delete(user.id);
    }
  }
  function fileFail(req, res, e) {
    e = diskFullError(e);
    const status = e.status || 500;
    // 올리다가 상대가 끊은 연결은 서버 오류가 아니라서 기록하지 않습니다(응답을 받을 상대도 없음).
    if (!e.status && clientGone(req, res, e)) return;
    if (status === 500) res.failure = errInfo(e); // 요청 로그 한 줄에 함께 남깁니다.
    // 본문을 다 받기 전에 거절할 때는 연결을 바로 끊지 않고 남은 본문을 흘려 버립니다(앱이 거절 사유를 받을 수 있게).
    if (!req.complete) drainBody(req);
    if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    return void res.end(JSON.stringify({ error: { code: e.status ? e.code || 'server_error' : 'server_error', message: errorMessage(req, e) } }));
  }
  const R = (method, pattern, fn) => [method, new RegExp(`^${pattern}$`), fn];
  // ---------- 개선 요청 → GitHub(또는 GitLab) 이슈 ----------
  // GitHub 은 저장소·토큰이(GITHUB_REPO·GITHUB_TOKEN), GitLab 은 주소·프로젝트·토큰이 모두 있어야 켜집니다. 둘 다 있으면 GitHub 을 씁니다.
  // 꺼져 있으면 아래 함수는 아무것도 하지 않습니다.
  const githubClient = github ? createGithub(github) : null;
  const gitlabClient = gitlab ? createGitlab(gitlab) : null;
  const gitlabOrigin = gitlab && new URL(gitlab.url).origin;
  const gl = githubClient || gitlabClient;
  const issueBusy = new Set(); // 지금 올리고 있는 요청(같은 요청으로 이슈가 두 번 생기지 않게)
  let externalErasureJob = null;
  let issueStopping = false;
  let lastIssueSync = 0;
  const issueReady = (f, t) => {
    if (f.issue_tries >= ISSUE_MAX_TRIES || !['pending', 'failed'].includes(f.issue_state)) return false;
    // 앱이 "다 보냈다"고 알렸거나, 알리지 못한 채 만든 지 10분이 지난 요청만 올립니다.
    if (!f.submitted_at && t - Date.parse(f.created_at) < ISSUE_ORPHAN_MS) return false;
    return !f.issue_tries || t - Date.parse(f.issue_at) >= issueRetryMs(f.issue_tries);
  };
  // 한 요청을 GitLab 에 올립니다. 실패는 요청에 짧은 사유로 남기고(토큰·응답 본문은 남기지 않음) 다음 주기에 다시 시도합니다.
  async function registerIssue(id, { manual = false } = {}) {
    if (!gl || issueBusy.has(id)) return;
    const f = q.feedback.get(id);
    if (!f || pendingAccountDeletions.has(f.user_id) || (!manual && !issueReady(f, clock()))) return;
    if (!['pending', 'failed'].includes(f.issue_state)) return;
    issueBusy.add(id);
    q.issueClaim.run(new Date(clock()).toISOString(), id);
    try {
      let issue = await gl.findByRequest(id);
      if (!issue && (publicMode || accountDeletionEnabled || deletionJournal)) {
        issue = await gl.createIssue({ ...issueReference(f), labels: issueLabels(f.kind) });
      }
      if (!issue) {
        const files = [];
        // 첨부를 하나라도 올리지 못하면 이슈를 만들지 않고 실패로 남겨 다음 주기에 처음부터 다시 올립니다(잠깐의 GitLab 오류로 첨부만 빠진 이슈가 생기지 않게).
        // ISSUE_UPLOAD_TRIES 번째 시도에도 안 되는 첨부는 그 줄만 안내하고 이슈를 만듭니다(한 파일 때문에 요청이 끝내 올라가지 않는 일이 없게).
        const lastChance = f.issue_tries + 1 >= ISSUE_UPLOAD_TRIES;
        for (const x of q.feedbackFiles.all(id)) {
          // 첨부를 올릴 수 없는 곳(GitHub)은 이름만 적고 ohabout에서 보라고 안내합니다(url null).
          if (!gl.upload) { files.push({ name: x.name, mime: x.mime, url: null }); continue; }
          let url = '';
          try { url = await gl.upload({ name: x.name, mime: x.mime, bytes: await readFile(feedbackPath(x)) }); } catch {}
          if (!url && !lastChance) throw keyedError('errors.issue_attach', { name: gl.name });
          files.push({ name: x.name, mime: x.mime, url });
        }
        issue = await gl.createIssue({ title: issueTitle(f.kind, f.title), description: issueDescription(f, files), labels: issueLabels(f.kind) });
      }
      q.issueDone.run(issue.iid, issue.url, id);
    } catch (e) {
      // 실패 까닭은 사전 키(JSON)로 저장하고 보여 줄 때 요청의 언어로 그려요(옛 줄은 한국어 글 그대로).
      const why = JSON.stringify(typeof e?.key === 'string' && /^errors\.issue_/.test(e.key) ? { key: e.key, params: e.params } : { key: 'errors.issue_failed', params: { name: gl.name } });
      q.issueFailed.run(why, id);
      console.error(`${gl.name} 이슈 등록 실패(요청 ${id}): ${koIssueError(why)}`); // hangul-ok: 운영자가 보는 로그(요청한 사람에게 보이지 않음)
    } finally {
      issueBusy.delete(id);
    }
  }
  // 닫힌 이슈의 요청을 ohabout에서도 완료로 바꿉니다. 만든 이슈 가운데 가장 오래된 것 이후에 바뀐 닫힌 이슈만 묶어서 읽습니다.
  async function syncClosedIssues() {
    const open = q.issueOpen.all();
    if (!gl || !open.length) return;
    const since = new Date(Math.min(...open.map((r) => Date.parse(r.issue_at) || 0)) - 60e3).toISOString();
    try {
      const closed = await gl.closedIids(since);
      for (const r of open) if (closed.has(r.issue_iid)) q.issueClosed.run(now(), r.id);
    } catch (e) {
      console.error(`${gl.name} 이슈 상태를 읽지 못했어요: ${e?.message}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    }
  }
  // force: 닫힌 이슈 확인 주기를 기다리지 않고 지금 합니다(시험용).
  async function gitlabTick(force = false) {
    if (!gl || issueStopping) return;
    if ((githubClient?.eraseIssue || gitlabClient?.eraseIssue) && deletionJournal) {
      if (!externalErasureJob) {
        externalErasureJob = eraseExternalFeedback().finally(() => { externalErasureJob = null; });
      }
      await externalErasureJob;
    }
    if (issueStopping) return;
    for (const f of q.issueDue.all(ISSUE_MAX_TRIES)) await registerIssue(f.id);
    if (force || clock() - lastIssueSync >= ISSUE_SYNC_MS) {
      lastIssueSync = clock();
      await syncClosedIssues();
    }
  }
  async function eraseExternalFeedback() {
    for (const entry of deletionJournal.dueExternalErasure(clock())) {
      if (issueStopping) break;
      try {
        let location;
        try { location = new URL(entry.issue_url).origin; } catch { /* 계획을 확인할 수 없는 주소 */ }
        const adapter = location === 'https://github.com' ? githubClient : location === gitlabOrigin ? gitlabClient : null;
        if (!adapter?.eraseIssue) {
          deletionJournal.finishExternalErasure(entry, 'queued', 'external_provider_unconfigured', clock() + 3600e3);
          continue;
        }
        const removed = await adapter.eraseIssue({
          id: entry.feedback_id, url: entry.issue_url, legacyAttempts: entry.legacy_attempts,
          attachmentsChecked: entry.attachments_checked === 1,
          recordAttachmentsChecked: () => {
            if (!deletionJournal.confirmExternalAttachments(entry).changes) throw new Error('첨부 삭제 확인을 기록하지 못했어요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
          },
          verifyOrigin: (origin) => matchesSignupProof(entry.origin_proof, feedbackExportProof(proofKey, entry.feedback_id, entry.issue_url, origin)),
        });
        if (removed) {
          deletionJournal.finishExternalErasure(entry, 'removed', '');
        }
      } catch (error) {
        const reason = error.code || 'external_retry';
        const manual = ['external_scope', 'external_origin', 'external_missing_issue', 'external_uploads_unknown'].includes(reason);
        deletionJournal.finishExternalErasure(entry, manual ? 'manual' : 'queued', reason, clock() + 3600e3);
        logLine('warn', 'account_deletion_external_pending', { feedbackId: entry.feedback_id, reason });
      }
    }
  }

  function adminUserChange(req, b, id) {
    const admin = adminOnly(req);
    const target = q.userById.get(Number(id));
    if (!target || target.status === 'deleted') throw new HttpError(404, 'no_user', 'errors.no_user');
    if (b.orgAdmin !== undefined && typeof b.orgAdmin !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
    if (b.hidden !== undefined && typeof b.hidden !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
    if (b.orgAdmin && !orgOf(target)) throw new HttpError(400, 'public_domain', 'errors.public_domain');
    const org = orgOf(target);
    const rep = org ? q.orgRepresentative.get(org) : null;
    // 회사의 첫 승인: 대표가 없고 아직 쓰는 구성원이 없는 회사의 신청자를 승인하면 그 사람이 회사 관리자가 됩니다(isOrgCandidate).
    // 대표를 회수한 회사(구성원이 있음)의 신청은 앱 관리자가 그냥 승인합니다.
    const firstApproval = b.status === 'active' && isOrgCandidate(target);
    if (firstApproval && q.firstCompanyApplicant.get(org)?.id !== target.id) {
      throw new HttpError(409, 'first_company_applicant', 'errors.first_company_applicant');
    }
    // 회사 관리자 지정: 대표가 없는 회사의 쓰는 계정만. 대표가 있는 회사는 그 회사 안에서 대표를 넘깁니다.
    const appoint = b.orgAdmin === true && !firstApproval;
    if (appoint && rep) throw new HttpError(403, 'org_owned', 'errors.org_owned');
    if (appoint && (target.status !== 'active' || (b.status !== undefined && b.status !== 'active'))) {
      throw new HttpError(400, 'not_active', 'errors.not_active');
    }
    // 마지막 앱 관리자 해제는 다른 변경(상태·회사 관리자·숨김)보다 먼저 막아요(라우트가 트랜잭션이라 되돌려지지만 끊긴 연결은 돌아오지 않음).
    if (b.isAdmin !== undefined && !b.isAdmin && target.is_admin && q.adminCount.get().n <= 1) throw new HttpError(400, 'last_admin', 'errors.last_admin');
    let autoApproveOff = false; // 회수하며 바로 가입도 꺼졌는지(되돌린 뒤 앱이 알림)
    // 승인할 때 관리자의 앱이 전체 공간 열쇠를 이 사람의 공개 열쇠로 잠가 함께 올립니다(spaceKeys). 없으면 그 사람의 앱이 로그인한 뒤 열쇠를 요청합니다.
    const spaceKeys = keyList(b.spaceKeys, 'version');
    if (b.status !== undefined) {
      if (!['active', 'disabled'].includes(b.status)) throw new HttpError(400, 'bad_status', 'errors.bad_status');
      // from: 가입 신청 목록에서 누른 승인·거절. 그사이 다른 관리자가 승인한 사람을 '거절'로 사용 중지하지 않게 해요(옛 앱은 보내지 않아 그대로).
      if (b.from === 'pending' && target.status !== 'pending') throw new HttpError(409, 'not_pending', 'errors.not_pending');
      if (target.id === admin.id && b.status !== 'active') throw new HttpError(400, 'self', 'errors.self');
      // undo: 방금 한 중지의 [되돌리기]. 그사이 다른 관리자가 이 사람의 사용을 바꿨으면 그 처리를 풀지 않아요(옛 앱은 보내지 않아 그대로).
      if (b.undo !== undefined && !undoable(admin, target, b.undo)) throw new HttpError(409, 'undo_moved', 'errors.undo_moved');
      // 그 회사의 관리자이기도 한 앱 관리자(서버를 처음 연 사람 등)는 여기서도 승인해요: 어느 화면에서 누르든 같은 사람이에요.
      if (target.status === 'pending' && (target.approval_by === 'org' || (!!org && q.orgRepresentative.get(org))) && !orgAdminOf(admin, org)) throw new HttpError(403, 'org_approval', 'errors.org_approval');
      const action = b.status === 'active' ? (target.status === 'pending' ? 'user.approve' : 'user.enable') : (target.status === 'pending' ? 'user.reject' : 'user.disable');
      changeStatus(admin, target, b.status, spaceKeys, action);
      if (firstApproval) {
        setOrgAdmin(admin, q.userById.get(target.id), true);
        q.divertCompanyApplicants.run(org);
        notifyOrgPending(org);
      }
    }
    if (appoint) {
      // 기다리는 신청을 먼저 회사 승인으로 옮긴 뒤 정합니다(setOrgAdmin 이 새 관리자에게 승인할 신청 수를 알림).
      q.divertCompanyApplicants.run(org);
      setOrgAdmin(admin, q.userById.get(target.id), true);
    } else if (b.orgAdmin === false && target.org_admin) {
      // 회수: 대표(1)든 서브 관리자(2)든 회사 관리 권한을 거둡니다. 대표가 없어지면 기다리는 신청은 앱 관리자가 승인합니다.
      const wasMain = target.org_admin === 1;
      setOrgAdmin(admin, q.userById.get(target.id), false);
      if (wasMain && !q.orgRepresentative.get(org)) {
        q.returnCompanyApplicants.run(org);
        // 바로 가입도 끕니다(새 대표가 정해졌을 때 예전 선택이 몰래 다시 켜지지 않게. 새 대표가 다시 고름).
        if (q.orgSettings.get(org)?.auto_approve) {
          q.setOrgSettings.run(org, 0, now(), admin.id);
          audit(admin, 'org.auto_approve_off', { detail: org, org });
          autoApproveOff = true;
        }
        for (const a of q.orgAdmins.all(org)) sendTo(a.id, { type: 'org_changed' });
      }
    }
    // hidden: 워크스페이스 구성원 목록·사람 찾기에서 숨기기(앱 관리자는 누구든, 나 자신도)
    if (b.hidden !== undefined) setDirectoryHidden(admin, q.userById.get(target.id), b.hidden, true);
    if (b.isAdmin !== undefined) {
      q.setUserAdmin.run(b.isAdmin ? 1 : 0, target.id);
      if (b.isAdmin) liftCompanyOnly(admin, target.id);
      if (!!b.isAdmin !== !!target.is_admin) {
        audit(admin, b.isAdmin ? 'user.admin_grant' : 'user.admin_revoke', { target });
        // 켜 둔 앱이 내 정보(관리 화면)와 워크스페이스·채널 목록(앱 관리자만 하는 관리·보관)을 다시 받아요.
        sendTo(target.id, { type: 'org_changed' });
        sendTo(target.id, { type: 'spaces.changed' });
      }
    }
    const after = q.userById.get(target.id);
    // changed: 사용 상태가 이 요청으로 바뀌었는지(이미 그 상태였으면 거짓), undo: 방금 한 중지를 되돌릴 때 돌려줄 번호
    const changed = b.status === undefined ? undefined : after.status !== target.status;
    if (b.status === undefined) usersChanged(); // 사용 상태는 changeStatus 가 알려요
    return { user: { ...managedUser(after), ...hiddenMark(admin, after) }, ...(autoApproveOff ? { autoApproveOff } : {}),
      ...(changed === undefined ? {} : { changed }), ...(changed && target.status === 'active' ? { undo: undoMark(target) } : {}) };
  }

  // 대화방 게임(games.js): 표·규칙 모듈·마감 타이머·경로. 사람별 비밀은 sendTo 로 본인에게만 갑니다.
  // notifyTurn: 행동을 기다리게 된 사람에게 "내 차례" 알림(Mac 알림·폰 푸시). 게임 이름만 싣고 비밀은 싣지 않아요.
  const notifyGameTurn = (userId, room, gameId, gameType) => notifyUser(userId, 'game_turn', { roomId: room.id, roomTitle: notifyTitle(room), spaceId: room.space_id, messageId: gameId, gameType });
  // macOnline: 심판 Mac 이 꺼져 있으면 판정을 45초 기다리지 않고 잠깐 뒤 멈춰요(AI 심판, games.js).
  const games = createGames({ db, gameAllowed: aiConsent.gameAllowed, tx, now, HttpError, auth, visibleRoom, requireMember, requireWritable, canRead, readersOf, sendTo, afterCommit, isDm, q, logLine, errInfo, rateLimit, CLIENT_ID_RE, notifyGameTurn, macOnline, recordBotCalls });
  const svc = createSvcBots({
    db, clock, now, HttpError, auth, enabled: serviceBots, visibleRoom, requireMember, requireWritable, q, memberIds, canSeeRoom, stillIn, dmContactBlocked,
    broadcastRoom, broadcastMessage, messageOut, sendTo, notifyUser, queuePush, macOnline, canSee, hit, PHOTO_MAX, PHOTO_RE, shownNameOf,
  });
  // 서비스 봇 트리거(svcTriggers.js): 받기 주소의 서명 비밀값은 DB 와 따로 둔 서버 보관 열쇠로 잠가요(svcSeal.js svcSecretKey).
  // 받기 주소는 PUBLIC_URL(없으면 요청한 주소)을 앞에 붙여 보여 줘요.
  const svcTrig = createSvcTriggers({
    db, tx, clock, HttpError, enabled: serviceBots, svc, secretKey: svcKey.key, sendTo, notifyUser, rowTx, logLine, errInfo,
    limitSave: (user) => hit(`trigger:${user.id}`, LIM.triggerSavesPerMinute, 'errors.too_fast_20'),
    hookBase: (req) => { try { return trimSlash(originOf(req)); } catch { return ''; } },
  });
  svc.attach(svcTrig);
  // 채팅방 봇(roomBot.js): 채널마다 하나. 입장 인사·나감 문구·문구 매크로의 답은 서버가 잠긴 문구를 복사해 바로 올려요.
  const roomBot = createRoomBot({
    db, now, HttpError, auth, visibleRoom, requireMember, requireWritable, q, isDm, canEditContext, currentKey, sealedValue, broadcastRoom, broadcastMessage, messageOut,
  });
  // 외부 연결 바탕(svcConnect.js): 공급자 모듈은 svcProviders 로 꽂아요. ohabout 쪽 메일은 가입 인증번호를 받는 서버(SIGNUP_CODE)이거나
  // 허용한 회사 도메인의 메일일 때 "확인된 메일"로 봐요(Slack·Jira 메일 자동 잇기, 결정 22).
  const svcConnect = createSvcConnect({
    db, clock, HttpError, enabled: serviceBots && svcConnectors, svc, secretKey: svcKey.key, sendTo, notifyUser, q, canSeeRoom, publicUrl,
    originOf: (req) => { try { return originOf(req); } catch { return ''; } }, providers: svcProviders, adminOf: (u) => !!u?.is_admin, orgOf, orgMemberIds: (org) => q.orgMembers.all(org).map((u) => u.id), fetchImpl: svcFetch,
    adoptHooks: svcTrig.adoptHooks,
    audit, emailTrusted: (u) => signupCode || allowedDomains.some((dm) => String(u.email || '').toLowerCase().endsWith(`@${dm}`)),
    serverId: () => q.metaGet.get('server_id')?.value || '',
    langOf: pageLang, afterCommit, logLine,
  });
  if (serviceBots && svcConnectors) { svc.attachConnect(svcConnect); svcTrig.attachConnect(svcConnect); }
  // 기록을 이어 읽는 자리(앞서 받은 next). 없으면 0 = 맨 위부터
  const auditBefore = (url) => {
    const raw = url.searchParams.get('before');
    if (raw === null) return 0;
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, 'bad_request', 'errors.bad_request');
    return n;
  };
  const routes = [
    // signupApproval: 가입할 때 관리자 승인이 필요한지(로그인 전의 가입 화면이 안내 문구를 맞추는 데 씁니다)
    // wsAuth: 'message' 는 소켓 토큰을 주소 대신 첫 메시지({ type: 'auth', token, proto })로 받는다는 표시입니다.
    // encrypted 가 false 면 암호화 없이(HTTP) 떠 있는 것이고, warnings 에 운영자가 봐야 할 상태가 담깁니다.
    // app·product는 이미 설치된 앱이 서버를 식별하는 프로토콜 값입니다.
    // 헤더가 없는 초기 버전은 Collab Room.app만 설치하므로 다른 번들의 업데이트를 안내하지 않습니다.
    // ok는 이 방 서버의 응답인지, healthy는 DB를 읽고 쓸 수 있는지 나타냅니다.
    // keeps: 서버가 잠긴 대화와 첨부를 방이 삭제될 때까지 보관한다는 표시(운영 점검용. 앱은 이 값을 읽지 않고, 받았다는 확인은 어느 서버에도 보내지 않습니다).
    // 서버가 제대로 도는지는 healthy(DB 에 쓸 수 있는지)와 problems(warnings 의 이유 코드)로 봅니다. 컨테이너의 HEALTHCHECK·배포 확인은 healthy 를 봅니다.
    // 로그인 없이 읽는 공개 응답이라 warnings(메시지)·lastBackup 같은 운영 상세는 싣지 않습니다. 그 상세는 GET /api/admin/health(앱 관리자 전용)에서 읽습니다.
    R('GET', '/api/health', (req) => {
      const info = release()?.info;
      const hidden = info && isLegacy(req) && /^ohabout-/.test(info.file);
      const warnings = healthWarnings();
      // 운영 상태 코드(problems: 백업 실패·디스크 부족 등)는 로그인 없이 아무에게나 주지 않아요(고장 난 때를 골라 공격하지 못하게).
      // 컨테이너 안의 상태 확인(healthcheck.js: 이 컴퓨터에서 프록시를 거치지 않고 부름)과 감시 값(healthToken)을 보낸 외부 감시에만 줘요.
      const given = String(req.headers['x-ohabout-health-token'] || '');
      const direct = ['127.0.0.1', '::1'].includes(normIp(req.socket.remoteAddress)) && !req.headers['x-forwarded-for'] && !req.headers.forwarded;
      const detailed = direct || (!!healthToken && safeEqual(given, healthToken));
      return {
        ok: true, app: APP_ID, product: APP_ID, version: 2, appVersion: info && !hidden ? info.version || null : null, signupApproval: signupApproval(),
        // serverId: 이 서버의 고유 번호(DB meta). 앱이 이 Mac 의 자료를 서버 주소 대신 이 번호로 나눕니다(주소가 바뀌어도 같은 자료).
        // passwordMin: 새로 정하는 비밀번호의 최소 길이(서버는 비밀번호를 모르므로 앱이 확인함).
        serverId: q.metaGet.get('server_id')?.value || null, passwordMin: publicMode ? PUBLIC_PASSWORD_MIN : PASSWORD_MIN,
        wsAuth: 'message', wsBeat: true, keeps: true, encrypted, healthy: !warnings.some((w) => w.level === 'error'), ...(detailed ? { problems: warnings.map((w) => w.code) } : {}),
        ...(accountDeletionEnabled ? { accountDeletion: true } : {}),
        ...(accountRecoveryEnabled ? { accountRecovery: true, trustedDeviceRecovery: true } : {}),
        // resetCode: 임시 비밀번호로 들어올 때 인증번호가 있어야 하는 서버. 번호를 이메일로 보내는지('mail'), 서버 로그에 남겨 운영하는 사람이 알려 주는지('operator')
        resetCode: canMail ? 'mail' : 'operator',
        moderationReports: true,
        ...(deletionJournal ? { accountDeletionProofs: true } : {}),
        // signupCode: 가입에 메일 인증번호가 필요한지(POST /api/signup/code). orgs: 회사(메일 도메인)·회사 관리자를 아는 서버.
        signupCode, orgs: true,
        // draftFiles: AI 답(ai_draft)에 첨부를 붙일 수 있음. decisionFiles: 판정(POST /decisions)에 첨부를 붙일 수 있음. 옛 서버는 두 값이 없어 앱이 첨부 칸을 숨깁니다.
        draftFiles: true, decisionFiles: true,
        // repliesBatch: 여러 스레드의 댓글을 한 번에 주는 GET /api/rooms/:id/replies 가 있음(Mac 의 지난 글 채우기가 스레드마다 묻지 않게). 옛 서버는 없어 앱이 스레드마다 받아요.
        repliesBatch: true,
        // liveNames: 글에 나오는 사람 번호(people)를 받고 내보낼 때마다 지금 이름(names)을 실어요. 옛 서버면 앱이 이름을 글자 그대로 잠가요
        liveNames: true,
        // drops: 폰이 내 Mac 에 넘기는 에이전트 첨부를 한 번에 받아 두는 POST /api/me/drops 가 있음. 옛 서버는 없어 폰이 조각(원격 중계)으로만 보내요
        drops: true,
        // games: 대화방 게임 틀(games.js)의 판. 옛 서버는 값이 없고 GET /games 가 404 라, 새 앱의 게임 고르기 창이 "서버를 업데이트하면 게임을 열 수 있어요"를 보이고 사다리만 열어요.
        games: 1,
        // push: 폰 알림을 보낼 수 있는지(발송부 키가 있는지). 둘 다 false 면 등록은 받지만 알림은 가지 않습니다.
        push: { ios: !!push?.ios, android: !!push?.android },
      };
    }),
    // 운영 상세(앱 관리자 전용): 서버 경고 메시지와 마지막 백업. 앱의 설정 › 사용자 관리 › 서버 상태가 읽습니다.
    R('GET', '/api/admin/health', (req) => {
      adminOnly(req);
      const warnings = healthWarnings().map((w) => ({ ...w, message: errorText(req.locale, `server.health.${w.code}`) }));
      return {
        healthy: !warnings.some((w) => w.level === 'error'), encrypted, warnings,
        lastBackup: backupState.lastAt, lastBackupOk: backupState.lastAt ? !backupState.error && backupState.check !== 'failed' : null,
      };
    }),
    ...aiConsent.routes(R, T),
    ...games.routes(R),
    ...svc.routes(R, T),
    ...svcTrig.routes(R, T),
    ...svcConnect.routes(R, T),
    ...roomBot.routes(R, T),
    R('GET', '/api/admin/settings', (req) => { adminOnly(req); return { settings: adminSettings() }; }),
    // 승인을 꺼도 이미 기다리던 신청은 그대로 둡니다(관리자가 직접 승인하거나 거절).
    R('PATCH', '/api/admin/settings', (req, b) => {
      const admin = adminOnly(req);
      if (b.signupApproval !== undefined) {
        if (typeof b.signupApproval !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
        if (!b.signupApproval && publicMode) {
          throw new HttpError(400, 'public_mode', 'errors.public_mode');
        }
        if (!b.signupApproval && !allowedDomain) {
          throw new HttpError(400, 'no_domain', 'errors.no_domain');
        }
        const before = signupApproval();
        q.metaSet.run('signup_approval', b.signupApproval ? '1' : '0');
        if (before !== b.signupApproval) audit(admin, b.signupApproval ? 'settings.approval_on' : 'settings.approval_off');
      }
      if (b.publicMailAuto !== undefined) {
        if (typeof b.publicMailAuto !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
        if (b.publicMailAuto && !signupCode) throw new HttpError(409, 'signup_code_off', 'errors.public_mail_code_off');
        const before = publicMailAuto();
        q.metaSet.run('public_mail_auto', b.publicMailAuto ? '1' : '0');
        if (before !== b.publicMailAuto) audit(admin, b.publicMailAuto ? 'settings.public_auto_on' : 'settings.public_auto_off');
      }
      if (b.questionContextAllowed !== undefined) {
        if (typeof b.questionContextAllowed !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
        const before = questionContextAllowed();
        q.metaSet.run('question_context_allowed', b.questionContextAllowed ? '1' : '0');
        if (before !== b.questionContextAllowed) {
          audit(admin, b.questionContextAllowed ? 'settings.question_context_on' : 'settings.question_context_off');
          // 막으면 켜 두었던 방을 모두 끄고 방마다 한 줄 남깁니다. 다시 허용해도 저절로 켜지지 않고, 방에서 다시 켜야 합니다
          // (방 사람들이 모르는 사이에 다른 사람의 글이 다시 AI 서비스로 나가지 않게).
          if (!b.questionContextAllowed) {
            for (const room of q.roomsWithContext.all()) {
              q.setQuestionContext.run(0, now(), room.id);
              const r = q.insertMessage.run(room.id, 'system', admin.id, 0, q.member.get(room.id, admin.id)?.role || '', null, null,
                '서버 관리자가 막아 최근 메시지 참고가 꺼졌어요.', 0, // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
                JSON.stringify({ event: 'question_context', on: false, by: 'admin' }), now(), null);
              broadcastMessage(room.id, messageOut(Number(r.lastInsertRowid)));
              broadcastRoom(room.id, 'room.changed', roomOut(q.room.get(room.id)));
            }
          }
        }
      }
      return { settings: adminSettings() };
    }),
    R('POST', '/api/signup/code', (req, b) => requestSignupCode(b, ipKey(req), req.locale)),
    R('POST', '/api/signup', (req, b) => signup(b, ipKey(req), req.locale)),
    R('POST', '/api/prelogin', (req, b) => prelogin(b, ipKey(req))),
    R('POST', '/api/login', (req, b) => login(b, ipKey(req))),
    // 감사 기록: 서버 관리자가 최근 기록을 봅니다(기본 100건, 많아야 500건). next 를 before 로 보내면 그 앞의 기록을 이어 줘요.
    R('GET', '/api/admin/audit', (req, b, p, url) => {
      adminOnly(req);
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 100, 1), 500);
      const rows = q.recentAudit.all(auditBefore(url), limit + 1);
      return { entries: rows.slice(0, limit).map((a) => auditOut(a, req.locale)), next: rows.length > limit ? rows[limit - 1].id : null };
    }),
    R('POST', '/api/reports', (req, body) => submitReport(auth(req), body)),
    R('GET', '/api/reports', (req, b, p, url) => {
      const user = auth(req);
      const before = Number(url.searchParams.get('before')) || 0;
      return reportPage(q.myReports.all(user.id, before, REPORT_PAGE + 1), null);
    }),
    R('GET', '/api/admin/reports', (req, b, p, url) => {
      const admin = adminOnly(req);
      const before = Number(url.searchParams.get('before')) || 0;
      const status = url.searchParams.get('status') || '';
      if (status && !REPORT_STATES.includes(status)) throw new HttpError(400, 'report_status', 'errors.report_status');
      return { ...reportPage(q.adminReports.all(before, status, REPORT_PAGE + 1, ownReportsOf(admin), admin.id), admin), overdue: overdueReports(admin) };
    }),
    R('PATCH', '/api/admin/reports/(\\d+)', (req, body, [id]) => {
      const admin = adminOnly(req);
      const { status, version } = body;
      if (!REPORT_STATES.includes(status) || !Number.isSafeInteger(version) || version < 1) {
        throw new HttpError(400, 'report_status', 'errors.report_status');
      }
      const note = reportText(body.resolutionNote, REPORT_LIMITS.note);
      return tx(() => {
        const current = reportFor(admin, id);
        if (current.target_user_id === null && note) {
          throw new HttpError(409, 'report_redacted', 'errors.report_redacted');
        }
        const saved = current.target_user_id === admin.id ? q.reportOwn.run(status, note, current.id, version)
          : q.reportUpdate.run(status, note, admin.id, isoAt(clock()), current.id, version);
        if (!saved.changes) throw new HttpError(409, 'report_version_changed', 'errors.report_version_changed');
        return { report: reportOut(q.reportById.get(current.id), admin), overdue: overdueReports(admin) };
      });
    }),
    R('POST', '/api/admin/reports/(\\d+)/suspend', T((req, body, [id]) => suspendReported(adminOnly(req), id, body))),
    R('POST', '/api/admin/reports/(\\d+)/suspend/undo', T((req, body, [id]) => undoSuspend(adminOnly(req), id, body))),
    // ---------- 개선 요청: 로그인한 사람이 보내고, 서버 관리자가 읽습니다(내용은 평문 — 방 대화처럼 잠그지 않음) ----------
    R('POST', '/api/feedback', (req, b) => {
      const user = auth(req);
      if (!FEEDBACK_KINDS.includes(b.kind)) throw new HttpError(400, 'bad_kind', 'errors.bad_kind_2');
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      const body = typeof b.body === 'string' ? b.body.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '') : '';
      if (!title) throw new HttpError(400, 'empty_title', 'errors.empty_title');
      if (title.length > FEEDBACK_LIMITS.title) throw new HttpError(400, 'title_too_long', 'errors.title_too_long', undefined, { max: FEEDBACK_LIMITS.title });
      if (!body.trim()) throw new HttpError(400, 'empty_body', 'errors.empty_body');
      if (body.length > FEEDBACK_LIMITS.body) throw new HttpError(400, 'body_too_long', 'errors.body_too_long', undefined, { max: FEEDBACK_LIMITS.body });
      const appVersion = typeof b.appVersion === 'string' && /^[\w.+-]{1,20}$/.test(b.appVersion) ? b.appVersion : '';
      const os = typeof b.os === 'string' ? b.os.replace(/[^\p{L}\p{N} ._+()-]/gu, '').trim().slice(0, 40) : '';
      // 하루 한도는 서버 시계 기준 최근 24시간으로 셉니다(DB 기준이라 서버를 다시 켜도 그대로).
      if (q.feedbackSince.get(user.id, new Date(Date.now() - DAY_MS).toISOString()).n >= LIM.feedbackPerDay) {
        throw new HttpError(429, 'feedback_limited', 'errors.feedback_limited', undefined, { feedbackPerDay: LIM.feedbackPerDay });
      }
      const id = Number(q.insertFeedback.run(user.id, b.kind, title, body, appVersion, os, 'new', now()).lastInsertRowid);
      for (const admin of db.prepare("SELECT id FROM users WHERE is_admin = 1 AND status = 'active'").all()) notifyUser(admin.id, 'feedback', { from: realName(user) });
      return { id };
    }),
    // 서버 관리자만: 최근 것부터 FEEDBACK_PAGE 건씩. before 는 앞 쪽의 마지막 번호(next)입니다.
    R('GET', '/api/feedback', (req, b, p, url) => {
      adminOnly(req);
      const before = Math.max(Number(url.searchParams.get('before')) || 0, 0);
      // status: 그 상태의 의견만(앱의 '새 것만'). 앱이 받아 둔 쪽에서만 고르면 뒤쪽에 있는 새 의견이 '없음'으로 보였어요(PA7-42).
      const status = url.searchParams.get('status') || '';
      if (status && !FEEDBACK_STATUSES.includes(status)) throw new HttpError(400, 'bad_status', 'errors.bad_status');
      const rows = q.feedbackList.all({ before, status, limit: FEEDBACK_PAGE + 1 });
      const page = rows.slice(0, FEEDBACK_PAGE);
      return { items: page.map((f) => feedbackOut(f, req.locale)), next: rows.length > FEEDBACK_PAGE ? page[page.length - 1].id : null };
    }),
    // 앱이 내용 저장과 첨부 올리기를 모두 마친 뒤 부릅니다(작성자 본인, 한 번만). 그때 GitLab 이슈를 올립니다.
    R('POST', '/api/feedback/(\\d+)/submit', (req, b, [id]) => {
      const user = auth(req);
      const f = q.feedback.get(Number(id));
      if (!f || f.user_id !== user.id) throw new HttpError(404, 'no_feedback', 'errors.no_feedback');
      if (q.submitFeedback.run(now(), f.id).changes) setImmediate(() => { registerIssue(f.id).catch((e) => logLine('error', 'gitlab_issue_failed', { err: errInfo(e) })); });
      return { ok: true };
    }),
    // 서버 관리자만: 올리지 못한 요청을 지금 다시 올립니다.
    R('POST', '/api/feedback/(\\d+)/issue', async (req, b, [id]) => {
      adminOnly(req);
      const f = q.feedback.get(Number(id));
      if (!f) throw new HttpError(404, 'no_feedback', 'errors.no_feedback');
      if (!gl) throw new HttpError(409, 'gitlab_off', 'errors.gitlab_off');
      if (['created', 'closed'].includes(f.issue_state)) throw new HttpError(409, 'issue_exists', 'errors.issue_exists', undefined, { name: gl.name });
      if (!issueBusy.has(f.id)) {
        q.issueReset.run(f.id);
        await registerIssue(f.id, { manual: true });
      }
      return { item: feedbackOut(q.feedback.get(f.id), req.locale) };
    }),
    R('PATCH', '/api/feedback/(\\d+)', (req, b, [id]) => {
      adminOnly(req);
      const f = q.feedback.get(Number(id));
      if (!f) throw new HttpError(404, 'no_feedback', 'errors.no_feedback');
      if (!FEEDBACK_STATUSES.includes(b.status)) throw new HttpError(400, 'bad_status', 'errors.bad_status');
      q.setFeedbackStatus.run(b.status, now(), f.id);
      return { item: feedbackOut({ ...f, status: b.status }, req.locale) };
    }),
    R('DELETE', '/api/feedback/(\\d+)', (req, b, [id]) => {
      adminOnly(req);
      const f = q.feedback.get(Number(id));
      if (!f) throw new HttpError(404, 'no_feedback', 'errors.no_feedback');
      q.deleteFeedback.run(f.id); // 첨부 줄은 함께 지워집니다(ON DELETE CASCADE).
      rmSync(join(feedbackRoot, String(f.id)), { recursive: true, force: true });
      return { ok: true };
    }),
    R('POST', '/api/password/reset-finish', (req, b) => finishReset(b, ipKey(req), req.locale)),
    R('POST', '/api/me/key-replacement-proof', (req, b) => issueReplacementProof(req, b)),
    // 로그인한 채 하는 [본인 확인하기]: 인증번호가 맞으면 이 기기가 스스로 승인할 요청을 만들어, 내 메모와 봇 기억을 새 열쇠로 옮겨요.
    R('POST', '/api/me/key-replacement-self', (req, b) => startDeviceReplacement({ ...b, email: auth(req).email }, ipKey(req), { self: true })),
    R('GET', '/api/me/key-replacement-requests', (req) => {
      const user = auth(req);
      if (keyRestore.unconfirmed(user)) return { carry: 1, requests: [], approved: [] }; // 승인도 거절도 할 수 없는 기기(requireConfirmed)
      // device: 로그인 전의 새 기기가 알려 준 이름 그대로(감사 P1-1). 내 기기에 붙인 이름으로 바꿔 보이면 남이 그 이름을 대어 내 기기인 척할 수 있어요.
      // approved: 승인했지만 새 기기가 아직 마치지 않은 것(거둘 수 있음). 옛 앱은 모르는 칸이라 지나쳐요.
      return { carry: 1, requests: (passwordRecovery.deviceRequestsFor(user) || []).map(request => ({ ...request, serverId: deletionServerId })),
        approved: (passwordRecovery.deviceRequestsFor(user, 'approved') || []).map(({ requestId, device, expiresAt }) => ({ requestId, device, expiresAt })) };
    }),
    // 새 기기로 옮길 것(keyCarry.js): 내 열쇠로 잠긴 줄의 목록 → 조각마다 맡기기 → 서명과 함께 확정. 승인은 그 뒤에 위 key-replacement-proof 로 해요.
    R('GET', '/api/me/key-replacement-carry', (req, b, p, url) => {
      const user = auth(req);
      hit(`carry:${user.id}`, LIM.carryPerMinute, 'errors.too_fast_5');
      return keyCarry.page(user, String(url.searchParams.get('after') || '').slice(0, 200));
    }),
    R('POST', '/api/me/key-replacement-carry', (req, b) => {
      const user = auth(req);
      hit(`carry:${user.id}`, LIM.carryPerMinute, 'errors.too_fast_5');
      keyCarry.stage(carryRequest(user, b?.requestId), b);
      return { ok: true };
    }),
    R('POST', '/api/me/key-replacement-carry/commit', (req, b) => {
      const user = auth(req);
      hit(`carry-commit:${user.id}`, LIM.carryCommitsPerMinute, 'errors.too_fast_5');
      keyCarry.commit(carryRequest(user, b?.requestId), user, b);
      return { ok: true };
    }),
    R('POST', '/api/me/key-replacement-reject', rejectReplacement),
    R('POST', '/api/password/recovery/start', (req, b) => startPasswordRecovery(b, ipKey(req), req.locale)),
    R('POST', '/api/password/recovery/check', (req, b) => checkRecoveryCode(b, ipKey(req))),
    R('POST', '/api/password/recovery/device-request', (req, b) => startDeviceReplacement(b, ipKey(req))),
    R('POST', '/api/password/recovery/device-status', (req, b) => {
      const status = passwordRecovery.deviceStatus(b?.requestId, recoveryUser);
      const carry = status.state === 'approved' ? keyCarry.offer(passwordRecovery.approvedRequest(b.requestId, recoveryUser)) : undefined;
      return carry ? { ...status, carry } : status;
    }),
    R('POST', '/api/password/recovery/device-carry', (req, b) => keyCarry.read(carryTaker(b?.requestId, ipKey(req)), b)),
    R('POST', '/api/password/recovery/device-carry-signed', (req, b) => {
      keyCarry.stageSigned(carryTaker(b?.requestId, ipKey(req)), b);
      return { ok: true };
    }),
    R('POST', '/api/password/recovery/device-cancel', (req, b) => {
      passwordRecovery.cancelDeviceRequest(b?.requestId);
      return { ok: true };
    }),
    R('POST', '/api/password/recovery/finish', (req, b) => finishPasswordRecovery(b, ipKey(req), req.locale)),
    // 로그아웃: 세션을 지우고, 그 세션으로 열어 둔 소켓도 끊습니다.
    R('POST', '/api/logout', (req) => {
      const h = req.headers.authorization || '';
      if (h.startsWith('Bearer ') && h.length > 7) endSession(sessionKey(h.slice(7)), 'logout');
      return { ok: true };
    }),
    // 끝난 로그인의 까닭을 나중에 다시 묻기: 로그인 화면에 머무는 폰이 그 뒤에 계정이 지워졌는지, 기기에서 내보내졌는지 알아 남긴 글을 지우게.
    // 로그인 값이 아니라 그 SHA-256 만 받고(이것으로는 로그인할 수 없음), 까닭을 아는 것만 돌려줘요. → { reasons: { [해시]: 까닭 } }
    // wiped: 끝난 뒤 이 기기에 남은 것이 없게 된 로그인들(지웠거나 남길 것이 없었음). 본인의 기기 목록에만 보여요.
    R('POST', '/api/session-ends', (req, b) => {
      hit(`ends:${ipKey(req)}`, 60, 'errors.too_fast_5');
      for (const x of hashList(b.wiped, 20)) noteWiped(`sha256:${x}`);
      return { reasons: Object.fromEntries(hashList(b.sessions, 20).map((x) => [x, endReason(`sha256:${x}`)]).filter(([, reason]) => reason)) };
    }),
    // 내 기기(로그인 세션) 목록: 기기 종류·이름, 로그인한 때·마지막으로 쓴 때·끝나는 때, 지금 이 요청의 세션인지(current), 폰 알림을 등록했는지(push).
    R('GET', '/api/me/devices', (req) => {
      const user = auth(req);
      if (q.hasExpired.get(user.id, now())) settleExpired();
      return {
        ended: endedDevices(user.id), // 로그아웃된 기기(30일). 옛 앱은 모르는 칸이라 devices 에 섞지 않아요
        devices: q.userSessions.all(user.id, now()).map((s) => ({
          id: s.sid, client: s.client, device: s.label || s.device, createdAt: s.created_at, lastSeen: s.last_seen || s.created_at, expiresAt: s.expires_at,
          current: s.token === user.s_key, push: s.push_platform || null,
        })),
      };
    }),
    // 기기 하나의 세션 끝내기(분실한 폰 등): 세션을 지우고 그 세션의 소켓을 닫습니다. 폰 알림 등록도 함께 지워집니다.
    R('DELETE', '/api/me/devices/([0-9a-f]{24})', (req, b, [sid]) => {
      const user = auth(req);
      if (q.hasExpired.get(user.id, now())) settleExpired();
      const s = q.sessionBySid.get(user.id, sid);
      if (!s && askWipe(user.id, sid)) return { ok: true, current: false }; // 이미 로그아웃된 기기: 남은 글을 지우게
      if (!s) throw new HttpError(404, 'no_device', 'errors.no_device');
      endSession(s.token, 'device_removed');
      return { ok: true, current: s.token === user.s_key };
    }),
    // 기기 이름 바꾸기(설정 › 로그인한 기기): 내 세션만. 이름은 앱이 알려 주는 기기 이름과 같은 규칙(숨은 글자·겹친 공백 정리, 앞뒤 공백 빼고 60자).
    // 앱이 소켓마다 알려 주는 이름(device)은 그대로 두고 따로(label) 저장해 덮어쓰이지 않게 해요. 내 다른 기기들의 목록·폰의 내 Mac 이름도 바로 바꿔요.
    R('PATCH', '/api/me/devices/([0-9a-f]{24})', (req, b, [sid]) => {
      const user = auth(req);
      hit(`devices:${user.id}`, 30, 'errors.too_fast_7'); // 바꿀 때마다 내 모든 기기에 알려요(설정 저장처럼 1분에 몇 번까지만)
      const s = q.sessionBySid.get(user.id, sid);
      if (!s) throw new HttpError(404, 'no_device', 'errors.no_device');
      if (typeof b.name !== 'string') throw new HttpError(400, 'bad_name', 'errors.bad_name');
      // 비우면(공백·숨은 글자만이어도) 바꾼 이름을 지우고 앱이 알려 주는 자동 이름으로 돌아가요.
      const { device: name } = clientOf({ device: b.name });
      q.setSessionLabel.run(name, s.token);
      // 비운 것도 적어 둬요('' = 자동 이름): 같은 설치의 다른 세션에 남은 옛 이름을 다음 로그인이 다시 잇지 않게. 설치 번호가 없는 옛 앱 세션은 그 세션에만 둬요.
      if (s.install) q.putUserSetting.run(user.id, deviceLabelKey(s.client, s.install), JSON.stringify(name), now());
      sendTo(user.id, { type: 'devices.changed' });
      if (s.client !== 'mobile') sendMacStatus(user.id);
      return { ok: true, device: { id: s.sid, device: name || s.device, auto: !name } };
    }),
    // 폰 알림 등록: 이 로그인 세션에 기기 토큰 하나. 같은 토큰이 다른 세션(같은 폰의 예전 로그인)에 있으면 옮겨 옵니다.
    R('POST', '/api/me/push', (req, b) => {
      const user = auth(req);
      if (user.s_client !== 'mobile') throw new HttpError(400, 'not_mobile', 'errors.not_mobile');
      if (!['ios', 'android'].includes(b.platform)) throw new HttpError(400, 'bad_platform', 'errors.bad_platform');
      const token = typeof b.token === 'string' ? b.token.trim() : '';
      if (!PUSH_TOKEN_RE[b.platform].test(token)) throw new HttpError(400, 'bad_push_token', 'errors.bad_push_token');
      const t = now();
      const cur = q.pushBySession.get(user.s_key);
      const previewVersion = b.previewVersion === 1 ? 1 : 0;
      // 알림 문구의 언어: 언어 태그 모양이면 받아 등록된 팩 중 가장 맞는 것을 저장하고(없으면 en), 모양이 틀린 값만 거절해요. 없으면 한국어(옛 폰은 보내지 않음).
      if (b.lang != null && !(typeof b.lang === 'string' && b.lang.length <= 35 && /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(b.lang))) throw new HttpError(400, 'bad_push_lang', 'errors.bad_push_lang');
      const lang = b.lang == null ? null : matchLocale(b.lang, LOCALES) || 'en';
      const svcBots = b.svcBots === 1 ? 1 : 0; // 서비스 봇 화면이 있는 판(svc_* 알림을 받음). 옛 폰은 보내지 않아요
      if (cur && cur.token === token && cur.platform === b.platform && cur.preview_version === previewVersion && (cur.lang ?? null) === lang && cur.svc_bots === svcBots) q.touchPush.run(t, cur.id);
      else tx(() => { q.dropPushFor.run(token, user.s_key); q.insertPush.run(user.id, user.s_key, b.platform, token, t, t, previewVersion, lang, svcBots); });
      return { ok: true, push: { ios: !!push?.ios, android: !!push?.android } };
    }),
    R('DELETE', '/api/me/push', (req) => {
      const user = auth(req);
      q.dropPushSession.run(user.s_key);
      return { ok: true };
    }),
    // 시험 알림(Mac 설정 › 알림의 [시험 알림]과 같은 자리, 폰 설정 › 폰 알림): 이 폰(이 로그인 세션)에만 한 번 보내 실제로 닿는지 봐요.
    // 알림을 꺼 두었으면 보내지 않고 까닭을 돌려줘요(방해 금지 시간은 사람이 직접 누른 것이라 보지 않아요). 30초에 한 번.
    // → { sent: true } · { sent: false, reason: 'off' | 'no_device' | 'no_server' }
    R('POST', '/api/me/push/test', (req) => {
      const user = auth(req);
      if (user.s_client !== 'mobile') throw new HttpError(400, 'not_mobile', 'errors.not_mobile');
      if (!pushOn) return { sent: false, reason: 'no_server' };
      const d = q.pushBySession.get(user.s_key);
      if (!d || !pushSender(d)) return { sent: false, reason: 'no_device' };
      if (!pushPrefsOf(user.id).enabled) return { sent: false, reason: 'off' };
      hit(`pushtest:${user.id}`, 1, 'errors.too_fast_5', 30e3); // 실제로 보낼 때만 세요(다시 등록하고 바로 보내면 막히지 않게)
      const msg = pushContent(user.id, 'test', {}, null, d.lang || 'ko');
      deliverPush(d, { ...msg, data: { ...msg.data, recipientId: user.id, notificationSession: d.notification_session } }, 0);
      return { sent: true };
    }),
    // 내 에이전트 세션 알림(docs/remote-ai.md): 같은 사용자의 Mac 이 홈 세션의 끝남·나를 기다림을 알리면 그 사람의 폰으로 보내요.
    // Mac 세션만 부를 수 있고 받는 사람은 늘 본인이에요. 알림 제목은 세션 제목(없으면 "에이전트 작업"), 본문은 상태예요(2026-12-21 소유자 결정: 플랫폼 이름 빼기).
    // name(플랫폼 표시 이름)은 옛 Mac 과 맞추려고 계속 받아 검사하지만 알림에는 쓰지 않아요.
    // 세션 제목(title)은 한 줄 80자로 정리해 그 알림에만 쓰고 저장하거나 로그에 남기지 않아요. 답·명령·출력·경로는 받지 않아요.
    // { kind: 'agent_done', key, ai, name, title, state } · { kind: 'agent_needs_you', key, ai, name, title, need } → { queued } · { queued: false, reason: 'off' | 'no_device' | 'no_server' }
    // { kind: 'agent_seen', key }: Mac 에서 읽었거나 답함 → 미뤄 둔 그 세션의 알림을 지워요. 1분에 30번.
    R('POST', '/api/me/agent-push', (req, b) => {
      const user = auth(req);
      if (user.s_client === 'mobile') throw new HttpError(403, 'mac_only_push', 'errors.mac_only_push');
      hit(`agentpush:${user.id}`, 30, 'errors.too_fast_5', 60e3);
      const bad = () => new HttpError(400, 'bad_request', 'errors.bad_request');
      const kind = b?.kind;
      const key = b?.key;
      if (!(kind === 'agent_seen' || AGENT_PUSH_PREF[kind]) || typeof key !== 'string' || !AGENT_KEY_RE.test(key)) throw bad();
      if (kind === 'agent_seen') { agentWaits.delete(`${user.id}:${key}`); return { ok: true }; }
      if (typeof b.ai !== 'string' || !AGENT_AI_RE.test(b.ai)) throw bad();
      if (b.name !== undefined && typeof b.name !== 'string') throw bad();
      if (b.title !== undefined && typeof b.title !== 'string') throw bad();
      // 표시 이름(40자)·세션 제목(80자): 줄바꿈·제어·방향 문자를 빼고 폭 없는 글자(\u200b 등)는 지운 뒤 한 줄로
      const line = (v, max) => [...String(v || '').replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
      const name = line(b.name, 40);
      const title = line(b.title, AGENT_TITLE_MAX);
      const extra = kind === 'agent_done' ? (AGENT_STATES.includes(b.state) ? { state: b.state } : null) : (AGENT_NEEDS.includes(b.need) ? { need: b.need } : null);
      if (!extra) throw bad();
      if (!pushOn) return { queued: false, reason: 'no_server' };
      if (!q.pushDevicesOf.all(user.id, now()).some(pushSender)) return { queued: false, reason: 'no_device' };
      const prefs = pushPrefsOf(user.id);
      if (!prefs.enabled || prefs[AGENT_PUSH_PREF[kind]] === false) return { queued: false, reason: 'off' };
      const seen = `${user.id}:${kind}:${key}`;
      if (Date.now() - (agentRecent.get(seen) || 0) < AGENT_REPEAT_MS) return { queued: false, reason: 'repeat' };
      if (agentRecent.size > 5000) agentRecent.clear();
      agentRecent.set(seen, Date.now());
      queuePush(user.id, kind, { solo: key, ai: b.ai, name, ...(title ? { title } : {}), mac: user.s_sid || '', ...extra });
      return { queued: true };
    }),
    // 폰 알림 설정(사람마다 하나, 모든 폰에 같게): 켬·끔, 범위(important: 멘션·질문·판정·답·결과·차례와 다이렉트 메시지 / all: 모든 새 메시지),
    // 방해 금지 시간(tz 시간대의 HH:MM~HH:MM, null 이면 없음), Mac 을 쓰는 중이면 2분 미루기(deferToMac).
    // 사용자별 설정(Mac·폰이 함께 쓰는 값: favoritePeople · chatGroups). 본인만 읽고 씁니다. 마지막에 쓴 것이 이깁니다(updatedAt 이 늦은 쪽).
    // GET → { settings: { 키: { value, updatedAt, chosenAt? } }, now } · PUT /api/me/settings/:key { value, baseUpdatedAt?, chosenAgo?, chosenAt?, was? } → { key, value, updatedAt, stale, now }.
    // was: 목록을 고치기 직전에 보던 것. 주면 더한 것·뺀 것만 지금 목록에 얹고, 합친 목록을 value 로 돌려줘요(core/settings.mjs mergeLists).
    // chosenAgo·chosenAt: 사람이 언제 고른 것인지(readPick). 주면 chosenAt(서버 시계로 고른 때)을 함께 돌려주고 알려요. now: 지금 서버 시계(앱이 읽고 올릴 때마다 기기 시계와 맞춰 봄).
    // aiUsage(Mac 이 올리는 상태)만 다르게: 더 새로 읽은 값이 이기고, 진 쪽은 지금 값을 stale 로 받아요(putUsage).
    // stale: baseUpdatedAt 을 보냈는데 그 사이 다른 기기가 먼저 바꿔 둔 경우(그래도 이번 값이 이기고, 화면은 필요하면 다시 읽음).
    // 지금 값보다 먼저 고른 것이 늦게 올라오면(아래) 쓰지 않고 지금 값을 같은 모양으로 돌려줘요(kept: true, 앱이 이어 고친 것을 이 값을 보고 고친 것으로 보지 않게).
    // 쓴 뒤에는 이 사용자의 모든 연결(다른 기기 포함)에 { type: 'settings.changed', key, value, updatedAt } 를 보냅니다.
    // The channels I left, was removed from or that were deleted (why: left | removed | deleted). Only to me; a channel I am in again is not listed.
    R('GET', '/api/me/left-rooms', (req) => {
      const user = auth(req);
      return { rooms: leftRooms(user.id).filter(([id]) => !q.member.get(id, user.id)).map(([roomId, why, at]) => ({ roomId, why, at })) };
    }),
    R('GET', '/api/me/settings', (req) => {
      const out = {};
      const rows = q.userSettings.all(auth(req).id);
      for (const r of rows) {
        if (!SETTING_KEYS.includes(r.key) && !STATUS_KEYS.includes(r.key)) continue;
        try { out[r.key] = { value: JSON.parse(r.value), updatedAt: r.updated_at }; } catch { /* 깨진 값은 건너뜀 */ }
      }
      for (const r of rows) {
        const entry = r.key.startsWith(CHOSEN) ? out[r.key.slice(CHOSEN.length)] : null;
        if (!entry) continue;
        try { const c = JSON.parse(r.value); if (c.of === entry.updatedAt) entry.chosenAt = c.at; } catch { /* 없는 것으로 봄 */ }
      }
      return { settings: out, now: now() };
    }),
    R('PUT', '/api/me/settings/([A-Za-z]{1,40})', (req, b, [key]) => {
      const user = auth(req);
      hit(`settings:${user.id}`, 60, 'errors.too_fast_7');
      if (!SETTING_KEYS.includes(key) && !STATUS_KEYS.includes(key)) throw new HttpError(404, 'unknown_setting', 'errors.unknown_setting');
      const checked = cleanSetting(key, b?.value);
      if (!checked.ok) throw new HttpError(400, 'bad_setting', checked.key);
      if (key === 'aiUsage') return putUsage(user.id, checked.value, b);
      const reply = (out) => ({ key, ...out, now: now() });
      // 봇 설정: 기본 플랫폼(platform)은 이 경로로 바꾸지 않고 늘 서버의 지금 값을 지켜요(바꾸기는 PUT /api/me/bot { platform } 하나).
      // 옛 앱·다른 기기가 오래된 사본({ others, platform })을 통째로 올려도 기본 플랫폼이 되돌아가지 않게 해요.
      const botBefore = key === 'bot' ? cleanBot(settingOf(user.id, 'bot')) : null;
      if (key === 'bot') checked.value.platform = botBefore.platform;
      // 봇끼리 서로 부르기(chain)도 모르는 옛 앱이 빼고 보내면 지금 값을 지켜요.
      if (key === 'bot' && typeof b?.value?.chain !== 'boolean') checked.value.chain = botBefore.chain;
      const prev = q.userSetting.get(user.id, key);
      const stale = typeof b?.baseUpdatedAt === 'string' && !!prev && prev.updated_at !== b.baseUpdatedAt;
      const pick = readPick(b);
      // 두 기기가 같은 순간에 다시 붙으면 서로의 값을 보기 전에 올려요. 지금 값을 못 보고(baseUpdatedAt 이 다름) 올린 것이 지금 값보다 먼저 고른 것이면
      // 쓰지 않고 지금 값을 돌려줘요. 지금 값을 보고 올린 것은 앱이 이미 견준 것이라 그대로 쓰고, 고른 때를 모르는 앱(1.0.97)은 전과 같이 마지막에 닿은 것이 이겨요.
      if (prev && prev.updated_at !== b.baseUpdatedAt && pickedLater(chosenOf(user.id, key, prev), pick)) {
        const kept = settingOf(user.id, key);
        if (kept !== null) return reply({ value: kept, updatedAt: prev.updated_at, stale: true, kept: true });
      }
      // 목록(즐겨찾는 사람·그룹): 앱이 고치기 직전에 보던 목록(was)을 함께 보내면 더한 것·뺀 것만 지금 목록에 얹어요. 그 사이 다른 기기가 더한 것이 사라지지 않아요.
      // 바뀌는 것이 없으면(답을 잃고 다시 보냄) 쓰지도 알리지도 않아요. was 를 모르는 앱(1.0.97)은 전과 같이 통째로 덮어요.
      if (prev && LIST_KEYS.includes(key) && Array.isArray(b.was)) {
        const cur = settingOf(user.id, key);
        const merged = mergeLists(key, b.was, cur, checked.value);
        if (merged === null) throw new HttpError(400, 'bad_setting', 'errors.setting_too_big');
        if (JSON.stringify(merged) === JSON.stringify(cur)) return reply({ value: merged, updatedAt: prev.updated_at, stale });
        checked.value = merged;
      }
      const updatedAt = putSetting(user.id, key, checked.value, pick);
      // 봇 설정과 옛 게임 심판 설정은 옛 앱이 같은 뜻으로 읽는 값이라 함께 맞춰 둬요(지금은 둘 다 보지 않음, 부르기·심판은 늘 켜짐):
      // bot 이 바뀌면 gameReferee.allow 를, 옛 앱·옛 폰이 gameReferee 를 바꾸면 bot.others 를 바꿔요. 이미 같으면 쓰지 않아요.
      if (key === 'bot') {
        const referee = settingOf(user.id, 'gameReferee');
        const next = refereeFromBot(checked.value, referee);
        if (!referee || referee.allow !== next.allow) putSetting(user.id, 'gameReferee', next, pick);
      } else if (key === 'gameReferee') {
        const bot = settingOf(user.id, 'bot');
        const next = { ...cleanBot(bot), others: botFromReferee(checked.value).others };
        if (!bot || cleanBot(bot).others !== next.others) putSetting(user.id, 'bot', next, pick);
      }
      return reply({ value: checked.value, updatedAt, stale });
    }),
    // 북마크(bookmarks.js): 메시지 번호와 때만 두고 내 모든 기기가 함께 써요. 본인만 읽고 바꿔요.
    // GET → { items: [[roomId, messageId, at], …], now: 지금 서버 시계 }(지금 있는 것) · POST { items: [{ roomId, messageId, on, ago, chosenAt?, base? } | { …, on: true, seq }] } → { items: 줄마다 지금 상태, now }
    // 바뀌면 내 모든 연결에 { type: 'bookmarks.changed', items: [{ roomId, messageId, on, at }] } 를 보내요.
    R('GET', '/api/me/bookmarks', (req) => ({ items: bookmarks.list(auth(req).id), now: new Date(clock()).toISOString() })),
    R('POST', '/api/me/bookmarks', (req, b) => {
      const user = auth(req);
      hit(`bookmarks:${user.id}`, 60, 'errors.too_fast_7');
      if (!validBookmarks(b.items)) throw new HttpError(400, 'bad_bookmarks', 'errors.bad_setting');
      const { items, changed } = tx(() => bookmarks.change(user.id, b.items));
      if (changed.length) sendTo(user.id, { type: 'bookmarks.changed', items: changed });
      return { items, now: new Date(clock()).toISOString() };
    }),
    // ── 사람의 봇(docs/features.md "봇"). 본인만 읽고 바꿔요.
    // GET → { bot: { alias, defaultName, name } }  alias 는 별칭(없으면 ''), name 은 화면에 보일 이름(별칭, 없으면 "○○님의 봇").
    // PUT { alias } → 같은 모양. 빈 값이면 별칭을 지워요(기본 이름으로). 1~20자, 이름 정리 규칙(cleanName)을 따라요.
    //   내가 들어 있는 대화의 사람 이름(나 포함)·서비스 봇 이름·다른 사람의 별칭·다른 사람의 기본 봇 이름과 겹치면(정규화한 뒤) 409 bot_alias_taken.
    //   바꾸면 내가 있는 대화의 구성원 줄(botAlias)을 다시 알려요.
    R('GET', '/api/me/bot', (req) => ({ bot: personalBotOut(auth(req)) })),
    R('PUT', '/api/me/bot', (req, b) => {
      const user = auth(req);
      hit(`settings:${user.id}`, 60, 'errors.too_fast_8');
      // 봇 기본 플랫폼(docs/features.md "봇"): 계정 설정 bot.platform 에 두고(Mac·폰이 같이 봄), 고정하지 않은 대화(ai_pinned = 0)를 함께 바꿔요.
      // 별칭과 따로 보내도 되고(alias 를 빼면 별칭은 그대로), 둘 다 보내면 둘 다 바꿔요. → { bot, rooms: 바뀐 대화 수 }
      let rooms = 0;
      if (b?.platform !== undefined) {
        if (!botPlatformOk(b.platform) || (b.platform !== '' && b.platform !== 'none' && !aiOk(aiValue(b.platform)))) throw new HttpError(400, 'bad_ai', 'errors.bad_ai');
        const cur = cleanBot(settingOf(user.id, 'bot'));
        if (cur.platform !== b.platform) {
          putSetting(user.id, 'bot', { ...cur, platform: b.platform });
          rooms = followBotPlatform(user, b.platform);
        }
        if (b.alias === undefined) return { bot: personalBotOut(user), rooms };
      }
      if (b?.alias !== undefined && b.alias !== null && typeof b.alias !== 'string') throw new HttpError(400, 'bad_bot_alias', 'errors.bad_bot_alias_3');
      const alias = cleanName(b?.alias ?? '');
      if ([...alias].length > BOT_ALIAS_MAX) throw new HttpError(400, 'bad_bot_alias', 'errors.bad_bot_alias_4', undefined, { botAliasMax: BOT_ALIAS_MAX });
      const prev = q.personalBot.get(user.id)?.alias || '';
      if (alias === prev) return { bot: personalBotOut(user), rooms };
      if (alias) {
        botAliasFree(user, alias);
        q.putPersonalBot.run(user.id, alias, botNameKey(alias), now());
      } else q.dropPersonalBot.run(user.id);
      for (const r of q.memberRooms.all(user.id)) memberChanged(r.room_id, user.id);
      return { bot: personalBotOut(user), rooms };
    }),
    // 대화의 봇 플랫폼 고정 풀기(docs/features.md "봇") → { unpinned: 푼 대화 수 }
    //   { roomIds: [번호…] }  그 대화들은 이제 봇 기본 플랫폼을 따라요(대화 정보 › 봇 플랫폼 › 기본 따르기). 봇 쉬기가 아니면 지금 기본 플랫폼으로 바로 맞춰요.
    //   { platform }          그 플랫폼을 쓰는 내 대화를 모두 풀어요(새 앱이 처음 켤 때, 옛 기본 AI 와 같은 대화를 기본 따르기로 옮김).
    R('POST', '/api/me/bot/unpin', (req, b) => {
      const user = auth(req);
      hit(`settings:${user.id}`, 60, 'errors.too_fast_8');
      const ids = b?.roomIds;
      const platform = b?.platform;
      if (ids !== undefined && (!Array.isArray(ids) || ids.length > 500 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0))) throw new HttpError(400, 'bad_rooms', 'errors.bad_rooms');
      if (platform !== undefined && !aiOk(platform)) throw new HttpError(400, 'bad_ai', 'errors.bad_ai');
      if (ids === undefined && platform === undefined) throw new HttpError(400, 'bad_rooms', 'errors.bad_rooms_2');
      const target = cleanBot(settingOf(user.id, 'bot')).platform;
      const want = new Set(ids || []);
      let unpinned = 0;
      for (const r of q.memberRooms.all(user.id)) {
        const m = q.member.get(r.room_id, user.id);
        if (!m || !m.ai_pinned) continue;
        if (ids !== undefined ? !want.has(r.room_id) : m.ai !== platform) continue;
        q.setAiPinned.run(0, r.room_id, user.id);
        // 대화 정보에서 기본 따르기를 고른 대화는 지금 기본 플랫폼으로 바로 맞춰요(봇 쉬기인 대화는 그대로).
        const room = q.room.get(r.room_id);
        if (ids !== undefined && aiOk(target) && target !== 'none' && m.ai !== 'none' && m.ai !== target && room && !room.archived) setMember(r.room_id, user.id, m.role, target, m.last_read_id, now(), m.from_id || 0, true);
        memberChanged(r.room_id, user.id);
        if (canSeeRoom(r.room_id, user.id)) unpinned++; // followBotPlatform 과 같이 지금 보이는 대화만 세요
      }
      return { unpinned };
    }),
    // ── 나만 읽는 잠긴 값(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"). 본인만 읽고 써요. 서버는 내용을 읽지 못하고 크기·판 번호만 봐요.
    // GET /api/me/sealed?prefix=botmem: → { items: [{ key, rev, updatedAt }] }(내용 없이 목록만)
    // GET /api/me/sealed/:key → { key, rev, body, updatedAt }(없으면 rev 0, body null)
    // PUT /api/me/sealed/:key { baseRev, body } → { key, rev, updatedAt }. 서버의 판이 baseRev 와 다르면 409 stale(detail 에 지금 값).
    //   body 앞머리의 종류·판("s1.<종류>.<판>.")이 키의 종류·새 판(baseRev + 1)과 같아야 해요(다른 키·판으로 잠근 값을 받지 않음).
    //   쓴 뒤에는 내 모든 연결(다른 기기 포함)에 { type: 'sealed.changed', key, rev, updatedAt } 를 보내요(내용은 싣지 않음).
    R('GET', '/api/me/sealed', (req, b, p, url) => {
      const user = auth(req);
      const prefix = url.searchParams.get('prefix') || '';
      if (prefix && !/^[a-z]{1,20}:$/.test(prefix)) throw new HttpError(400, 'bad_key', 'errors.bad_key');
      return { items: q.sealedList.all(user.id, `${prefix}%`).map((r) => ({ key: r.key, rev: r.rev, updatedAt: r.updated_at })) };
    }),
    R('GET', '/api/me/sealed/([a-z]{1,20}:[A-Za-z0-9_-]{1,64})', (req, b, [key]) => {
      const user = auth(req);
      const km = SEALED_KEY_RE.exec(key);
      if (!km || !sealedKeyOk(km)) throw new HttpError(404, 'unknown_sealed', 'errors.unknown_sealed');
      const row = q.sealedGet.get(user.id, key);
      return row ? { key, rev: row.rev, body: row.body, updatedAt: row.updated_at } : { key, rev: 0, body: null, updatedAt: null };
    }),
    R('PUT', '/api/me/sealed/([a-z]{1,20}:[A-Za-z0-9_-]{1,64})', T((req, b, [key]) => {
      const user = auth(req);
      const m = SEALED_KEY_RE.exec(key);
      if (!m || !sealedKeyOk(m)) throw new HttpError(404, 'unknown_sealed', 'errors.unknown_sealed');
      // 방 기억은 내가 구성원인 대화에만 써요(다른 번호로 서버 저장소를 쓰지 못하게).
      if (m[1] === 'botmem' && !canSeeRoom(Number(m[2]), user.id)) throw new HttpError(403, 'not_member', 'errors.not_member_2'); // 방이 있는지·종류를 알리지 않음
      hit(`sealed:${user.id}`, 240, 'errors.too_fast_9');
      requireDiskSpace();
      const baseRev = b?.baseRev;
      if (!Number.isSafeInteger(baseRev) || baseRev < 0) throw new HttpError(400, 'bad_rev', 'errors.bad_rev');
      const body = b?.body;
      if (typeof body !== 'string' || !body || body.length > SEALED_BODY_MAX) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_4', undefined, { sealedBodyMax: SEALED_BODY_MAX / 1024 });
      const head = body.split('.', 3);
      if (head[0] !== 's1' || body.split('.').length !== 10) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_2');
      if (head[1] !== m[1] || head[2] !== String(baseRev + 1)) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_3');
      const row = q.sealedGet.get(user.id, key);
      const cur = row?.rev || 0;
      if (cur !== baseRev) throw new HttpError(409, 'stale', 'errors.stale', { key, rev: cur, body: row?.body ?? null, updatedAt: row?.updated_at ?? null });
      if (!row && q.sealedCount.get(user.id).n >= SEALED_KEYS_MAX) throw new HttpError(409, 'too_many', 'errors.too_many');
      if (q.sealedBytes.get(user.id, key).n + body.length > SEALED_USER_BYTES_MAX) throw new HttpError(409, 'too_large', 'errors.too_large_2');
      const prevMs = row ? Date.parse(row.updated_at) || 0 : 0;
      const updatedAt = new Date(Math.max(Date.now(), prevMs + 1)).toISOString();
      q.sealedPut.run(user.id, key, baseRev + 1, body, updatedAt);
      sendTo(user.id, { type: 'sealed.changed', key, rev: baseRev + 1, updatedAt });
      return { key, rev: baseRev + 1, updatedAt };
    })),
    // ── 내 메모(홈 대시보드, app/core/memos.mjs). 본인 것만 읽고 써요: 모든 질의가 user_id 로 묶여 남의 번호는 404(있는지 알리지 않음).
    // GET    /api/me/memos → { memos: [{ id, sealed, rev, pinned, createdAt, updatedAt }] }(고정 먼저, 새것부터)
    // POST   /api/me/memos { id, sealed, pinned? } → { memo }. sealed 는 "s1.memo.1." 로 시작하는 내 열쇠로 잠근 값, id 는 앱이 만든 22자
    // PATCH  /api/me/memos/:id { baseRev, sealed } → { memo }(글 고치기, 판이 다르면 409 stale + 지금 값) · { pinned } → { memo }(고정만, 판은 그대로)
    // DELETE /api/me/memos/:id → { deleted: true }
    // 쓴 뒤에는 내 모든 연결(다른 기기 포함)에 { type: 'memo.changed', id } 를 보내요(내용은 싣지 않음).
    R('GET', '/api/me/memos', (req) => ({ memos: q.memoList.all(auth(req).id).map(memoOut) })),
    R('POST', '/api/me/memos', T((req, b) => {
      const user = auth(req);
      hit(`memo:${user.id}`, 240, 'errors.too_fast_10');
      requireDiskSpace();
      const id = b?.id;
      if (typeof id !== 'string' || !MEMO_ID_RE.test(id)) throw new HttpError(400, 'bad_memo_id', 'errors.bad_memo_id');
      memoSealed(b?.sealed, 1);
      if (q.memoTaken.get(id)) throw new HttpError(409, 'memo_exists', 'errors.memo_exists');
      if (q.memoCount.get(user.id).n >= MEMO_COUNT_MAX) throw new HttpError(409, 'too_many', 'errors.too_many_2', undefined, { max: MEMO_COUNT_MAX });
      const at = new Date().toISOString();
      q.memoAdd.run(id, user.id, b.sealed, b.pinned === true ? 1 : 0, at, at);
      sendTo(user.id, { type: 'memo.changed', id });
      return { memo: memoOut(q.memoGet.get(id, user.id)) };
    })),
    R('PATCH', '/api/me/memos/([A-Za-z0-9_-]{22})', T((req, b, [id]) => {
      const user = auth(req);
      hit(`memo:${user.id}`, 240, 'errors.too_fast_10');
      const row = q.memoGet.get(id, user.id);
      if (!row) throw new HttpError(404, 'no_memo', 'errors.no_memo');
      const prevMs = Date.parse(row.updated_at) || 0;
      const at = new Date(Math.max(Date.now(), prevMs + 1)).toISOString();
      if (b?.sealed !== undefined) {
        const baseRev = b?.baseRev;
        if (!Number.isSafeInteger(baseRev) || baseRev < 1) throw new HttpError(400, 'bad_rev', 'errors.bad_rev');
        if (row.rev !== baseRev) throw new HttpError(409, 'stale', 'errors.stale_2', memoOut(row));
        requireDiskSpace();
        memoSealed(b.sealed, baseRev + 1);
        if (!q.memoEdit.run(b.sealed, baseRev + 1, at, id, user.id, baseRev).changes) throw new HttpError(409, 'stale', 'errors.stale_2', memoOut(q.memoGet.get(id, user.id)));
      } else if (typeof b?.pinned === 'boolean') {
        q.memoPin.run(b.pinned ? 1 : 0, at, id, user.id);
      } else throw new HttpError(400, 'bad_request', 'errors.bad_request_2');
      sendTo(user.id, { type: 'memo.changed', id });
      return { memo: memoOut(q.memoGet.get(id, user.id)) };
    })),
    R('DELETE', '/api/me/memos/([A-Za-z0-9_-]{22})', T((req, b, [id]) => {
      const user = auth(req);
      hit(`memo:${user.id}`, 240, 'errors.too_fast_10');
      if (!q.memoDelete.run(id, user.id).changes) throw new HttpError(404, 'no_memo', 'errors.no_memo');
      sendTo(user.id, { type: 'memo.changed', id });
      return { deleted: true };
    })),
    // ── 작업 공간(docs/features.md "작업 공간"). 내 줄만 읽고 써요(다른 사람의 작업 공간은 보이지 않음). 대화 구성원만, 서비스 봇은 쓰지 못해요.
    // GET → { exists, state, platform, rev, sealed, updatedAt }(없으면 exists:false, rev 0)
    // PUT { baseRev, state: idle|working|waiting, platform, sealed } → { rev, updatedAt }. sealed 는 내 열쇠로 잠근 값("s1.ws.<새 판>." 으로 시작)만 받아요.
    //   서버 판이 baseRev 와 다르면 409 stale(detail 에 지금 값). 쓴 뒤 내 모든 연결에 { type: 'workspace.changed', roomId, exists, state, platform, rev } 를 보내요.
    // DELETE → { deleted }([작업 공간 닫기]). 작업 공간은 앱의 [작업 공간 열기]로만 생겨요(서버가 만들지 않음). 쓰기(PUT·DELETE)는 같은 빈도 제한을 함께 써요.
    // GET /api/me/workspaces → { rows: [{ roomId, state, platform, rev, sealed, updatedAt }] }: 내가 구성원인 방의 내 줄(앱이 시작·다시 연결 때 맞추기에 씀).
    R('GET', '/api/rooms/(\\d+)/workspace', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      const row = q.wsGet.get(roomId, user.id);
      return row ? { exists: true, state: row.state, platform: row.platform, rev: row.rev, sealed: row.sealed, updatedAt: row.updated_at } : { exists: false, rev: 0 };
    }),
    R('PUT', '/api/rooms/(\\d+)/workspace', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      hit(`workspace:${user.id}`, 240, 'errors.too_fast_11');
      const baseRev = b?.baseRev;
      if (!Number.isSafeInteger(baseRev) || baseRev < 0) throw new HttpError(400, 'bad_rev', 'errors.bad_rev');
      const state = b?.state;
      if (!WORKSPACE_STATES.includes(state)) throw new HttpError(400, 'bad_state', 'errors.bad_state');
      const platform = b?.platform ?? '';
      if (platform !== '' && !aiOk(platform)) throw new HttpError(400, 'bad_platform', 'errors.bad_platform_2');
      const sealed = b?.sealed;
      if (typeof sealed !== 'string' || !sealed || sealed.length > WORKSPACE_SEALED_MAX) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_5');
      const head = sealed.split('.', 3);
      if (head[0] !== 's1' || sealed.split('.').length !== 10) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_2');
      if (head[1] !== 'ws' || head[2] !== String(baseRev + 1)) throw new HttpError(400, 'bad_sealed', 'errors.bad_sealed_3');
      const row = q.wsGet.get(roomId, user.id);
      const cur = row?.rev || 0;
      if (cur !== baseRev) throw new HttpError(409, 'stale', 'errors.stale_3', row ? { exists: true, state: row.state, platform: row.platform, rev: row.rev, sealed: row.sealed, updatedAt: row.updated_at } : { exists: false, rev: 0 });
      const prevMs = row ? Date.parse(row.updated_at) || 0 : 0;
      const updatedAt = new Date(Math.max(Date.now(), prevMs + 1)).toISOString();
      q.wsPut.run(roomId, user.id, state, platform, baseRev + 1, sealed, updatedAt);
      sendTo(user.id, { type: 'workspace.changed', roomId, exists: true, state, platform, rev: baseRev + 1, updatedAt });
      return { rev: baseRev + 1, updatedAt };
    })),
    R('GET', '/api/me/workspaces', (req) => {
      const user = auth(req);
      return { rows: q.wsMine.all(user.id).map((r) => ({ roomId: r.room_id, state: r.state, platform: r.platform, rev: r.rev, sealed: r.sealed, updatedAt: r.updated_at })) };
    }),
    R('DELETE', '/api/rooms/(\\d+)/workspace', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      hit(`workspace:${user.id}`, 240, 'errors.too_fast_11');
      const deleted = q.wsDelete.run(roomId, user.id).changes > 0;
      if (deleted) sendTo(user.id, { type: 'workspace.changed', roomId, exists: false });
      return { deleted };
    }),
    // 옛 앱의 대화별 "다른 사람이 내 봇 부르기" { value: 'members'|'off'|null }. 남이 부르기는 늘 켜져 있어(2026-12-15 결정) 값을 받아 두기만 하고 보지 않아요.
    // 옛 앱이 오류 없이 스위치를 그리도록 같은 모양으로 답해요(botOthersOff 는 늘 false).
    R('PUT', '/api/rooms/(\\d+)/me/bot-others', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      const value = b?.value ?? null;
      if (value !== null && !BOT_OTHERS.includes(value)) throw new HttpError(400, 'bad_bot_others', 'errors.bad_bot_others');
      q.setBotOthers.run(value, roomId, user.id);
      memberChanged(roomId, user.id);
      return { botOthers: value, botOthersOff: false };
    }),
    // 봇 사용 기록: 지난 30일 동안 다른 사람이 내 봇을 부른 횟수(지난 7일 수 함께)와 부른 사람·대화별 수, 게임 심판 판정 수.
    // → { days7, days30, people: [{ userId, name, n7, n30 }], rooms: [{ roomId, title, dm, n7, n30 }], referee: { n7, n30 } }
    // 대화 제목은 내가 지금도 그 대화의 구성원일 때만 붙여요(나간 대화는 title 이 null).
    R('GET', '/api/me/bot/usage', (req) => {
      const user = auth(req);
      const t = Date.now();
      const rows = q.botUsage.all(user.id, isoAt(t - 7 * DAY_MS), isoAt(t - 30 * DAY_MS));
      const people = new Map(), related = relatedTo(user);
      const rooms = new Map();
      // chain: 봇끼리 대화로 내 봇이 불린 횟수(다른 봇이 부름). 사람이 부른 횟수(days7·days30)와 따로 세요.
      const out = { days7: 0, days30: 0, people: [], rooms: [], referee: { n7: 0, n30: 0 }, chain: { n7: 0, n30: 0 } };
      for (const r of rows) {
        if (r.kind === 'referee') { out.referee.n7 += r.n7; out.referee.n30 += r.n30; continue; }
        if (r.kind === 'chain') { out.chain.n7 += r.n7; out.chain.n30 += r.n30; continue; }
        out.days7 += r.n7;
        out.days30 += r.n30;
        const p = people.get(r.caller_id) || { userId: r.caller_id, name: r.caller_id ? nameAt(related({ id: r.caller_id, email: r.caller_email }), r.caller_id, r.caller_name || '') : '', n7: 0, n30: 0 };
        p.n7 += r.n7; p.n30 += r.n30;
        people.set(r.caller_id, p);
        const mine = canSeeRoom(r.room_id, user.id);
        const room = rooms.get(r.room_id) || { roomId: r.room_id, title: mine && r.room_title != null ? r.room_title : null, dm: r.room_kind === 'dm', n7: 0, n30: 0 };
        room.n7 += r.n7; room.n30 += r.n30;
        rooms.set(r.room_id, room);
      }
      const order = (a, b) => b.n30 - a.n30 || b.n7 - a.n7;
      out.people = [...people.values()].sort(order);
      out.rooms = [...rooms.values()].sort(order);
      return out;
    }),
    R('GET', '/api/me/push-prefs', (req) => ({ prefs: pushPrefsOf(auth(req).id) })),
    // 앱 아이콘 배지 수: 폰 알림에 싣는 것과 같은 기준(알림을 켠 채널의 안 읽은 메시지 수). 폰 앱이 읽은 뒤·앞에 올 때 맞춥니다.
    R('GET', '/api/me/badge', (req) => ({ n: q.unreadTotal.get(auth(req).id).n })),
    R('PATCH', '/api/me/push-prefs', (req, b) => {
      const user = auth(req);
      const next = pushPrefsOf(user.id);
      const dndBefore = next.dnd; // 옛 폰이 읽어 간 quiet 가 방해 금지용 구간이었는지 보려고
      const bad = () => new HttpError(400, 'bad_setting', 'errors.bad_setting');
      for (const k of ['enabled', 'deferToMac', 'dnd', 'agentDone', 'agentNeedsYou', 'svcBots']) {
        if (b[k] === undefined) continue;
        if (typeof b[k] !== 'boolean') throw bad();
        next[k] = b[k];
      }
      if (b.scope !== undefined) {
        if (!PUSH_SCOPES.includes(b.scope)) throw bad();
        next.scope = b.scope;
      }
      if (b.tz !== undefined) {
        let ok = typeof b.tz === 'string' && b.tz.length <= 64;
        try { if (ok) new Intl.DateTimeFormat('en', { timeZone: b.tz }); } catch { ok = false; }
        if (!ok) throw new HttpError(400, 'bad_tz', 'errors.bad_tz');
        next.tz = b.tz;
      }
      if (b.quiet !== undefined) {
        const v = b.quiet;
        if (v !== null && !(v && typeof v === 'object' && HHMM_RE.test(v.from) && HHMM_RE.test(v.to) && v.from !== v.to)) throw new HttpError(400, 'bad_quiet', 'errors.bad_quiet');
        // 옛 폰: 방해 금지 시간을 알림 받는 시간으로(평일만 같은 모드는 지키고 시각만). 방해 금지 중에 보여 준 하루 종일 구간을 그대로 다시 보내면 그대로 둬요.
        if (!(dndBefore && isDndQuiet(v))) next.hours = hoursFromQuiet(v === null ? null : { from: v.from, to: v.to }, next.hours);
      }
      if (b.hours !== undefined) {
        if (!validHours(b.hours)) throw new HttpError(400, 'bad_hours', 'errors.bad_hours');
        next.hours = { mode: b.hours.mode, start: b.hours.start, end: b.hours.end };
      }
      // quiet 는 hours 에서 만들어 돌려주는 값이라 저장하지 않아요
      const stored = { ...next };
      delete stored.quiet;
      q.setPushPrefs.run(user.id, JSON.stringify(stored));
      next.quiet = quietOf(next.hours, next);
      return { prefs: next };
    }),
    // 서비스 봇의 토큰으로 부르면 봇에 필요한 값만 줘요(사람의 봇·회사·기능 표시 같은 사람 계정의 값은 주지 않음, 0단계 검토 R-4).
    R('GET', '/api/me', (req) => ({ user: sessionUser(auth(req)) })),
    // 나를 워크스페이스 구성원 목록·사람 찾기·접속 중 목록에서 숨기기·다시 보이기(본인 표시만, 관리자가 숨긴 것은 그대로).
    // 이미 함께 쓰는 채널·DM·공간과 그 안의 이름·대화는 그대로예요(관리자가 숨긴 것과 같은 규칙, 앱 관리자·회사 관리자에게는 selfHidden 표시와 함께 보임).
    R('PUT', '/api/me/directory-hidden', (req, b) => {
      const user = auth(req);
      if (typeof b?.hidden !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      setDirectoryHidden(user, user, b.hidden, false, HIDDEN_SELF);
      return { user: selfUser(q.userById.get(user.id)) };
    }),
    R('GET', '/api/me/blocks', (req) => {
      const user = auth(req), related = relatedTo(user);
      return { items: q.myBlocks.all(user.id).map(({ userId, name, email, createdAt }) => ({ userId, name: nameAt(related({ id: userId, email }), userId, name), createdAt })) };
    }),
    R('PUT', '/api/me/blocks/(\\d+)', T((req, b, [id]) => updateBlock(auth(req), Number(id), true))),
    R('DELETE', '/api/me/blocks/(\\d+)', T((req, b, [id]) => updateBlock(auth(req), Number(id), false))),
    R('GET', '/api/me/account-deletion', (req) => ({ handoffs: accountDeletionHandoffs(auth(req)) })),
    R('POST', '/api/me/account-deletion', confirmAccountDeletion),
    R('POST', '/api/me/deleted-author-proofs', deletedAuthorProofs),
    R('PATCH', '/api/me', (req, b) => {
      const u = auth(req);
      refuseOldBody(b, 'newPassword', 'currentPassword');
      // 프로필 공개 스위치(open)와 임시 이름 다시 뽑기(newAlias). 적지 않은 칸은 지금 그대로예요.
      // shows: 칸마다 정하던 옛 앱(1.0.3 까지)의 값. 이름 스위치만 프로필 스위치로 받고(직함·이메일만 켜면 이름까지 공개되지 않게), 회사 계정은 회사 밖에 공개할 수 없어 받지 않아요.
      if (b.open !== undefined && typeof b.open !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      let open = !!u.profile_open;
      if (b.shows !== undefined) {
        const given = b.shows && typeof b.shows === 'object' && !Array.isArray(b.shows) ? Object.entries(b.shows) : null;
        if (!given || given.some(([k, v]) => !['name', 'title', 'email'].includes(k) || typeof v !== 'boolean')) throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
        if (!orgOf(u) && b.shows.name !== undefined) open = b.shows.name;
      }
      if (b.open !== undefined) open = b.open;
      const shown = !!outOpen(u, open);
      if (b.newAlias !== undefined && b.newAlias !== true) throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      if (b.newAlias) hit(`alias:${u.id}`, 30, 'errors.too_fast_5'); // 뽑을 때마다 함께 있는 사람들에게 알려요
      // 이름·직함은 본인이 적은 값이에요. 공개 여부를 모르는 옛 앱(shows 를 보내지 않음)은 화면에 보이는 값(임시 이름, 빈 직함)을 그대로 돌려보내므로,
      // 비공개인데 보이는 값과 같으면 고치지 않은 것으로 봐요(본인이 적은 값을 임시 이름이나 빈 값으로 덮지 않게).
      // 임시 이름은 이름을 공개한 뒤에도 봐요: 공개하기 전의 화면을 그대로 둔 옛 기기가 돌려보낸 것일 수 있어요.
      const echoed = (v, shown, on) => v === undefined || v === null || (b.shows === undefined && !on && String(v).trim() === shown);
      const oldAlias = b.shows === undefined && !!u.alias && typeof b.name === 'string' && b.name.trim() === u.alias;
      const [wasName, wasTitle] = [realName(u), realTitle(u)];
      const givenName = oldAlias || echoed(b.name, u.name, u.show_name) ? wasName : b.name;
      // 규칙이 생기기 전에 지은 이름은 그대로 둬요: 이름을 바꾸지 않는 저장(비밀번호·직함 등)까지 막지 않게
      const ownName = cleanName(givenName) || (givenName === wasName ? wasName : '');
      if (!ownName) throw new HttpError(400, 'bad_name', 'errors.bad_name');
      const ownTitle = cleanTitle(echoed(b.title, u.title || '', u.show_title) ? wasTitle : b.title);
      // 이름을 공개한 사이 다른 사람이나 봇이 이 임시 이름을 쓰기 시작했으면, 다시 비공개로 할 때 새로 뽑아요.
      const lost = !shown && !!u.show_name && !!u.alias && aliasTaken(db, u.id)(nameKey(u.alias));
      const alias = b.newAlias || !u.alias || lost ? newAlias(req.locale, aliasTaken(db)) : u.alias;
      const name = shown ? ownName : alias;
      const title = shown ? ownTitle : '';
      // 프로필: 상태 메시지(60자), 아바타 색(0~5 또는 자동), 사진(줄인 data URL, 빈 값이면 지움)
      // 글자·숫자가 아닌 값(배열·객체·불리언)은 다른 값으로 바꿔 저장하지 않고 거절합니다.
      if (b.statusText !== undefined && typeof b.statusText !== 'string') throw new HttpError(400, 'bad_status', 'errors.bad_status_2');
      // 상태 메시지는 다른 사람의 화면에 이름 옆에 보이므로, 이름처럼 보이지 않는 글자(제어·서식 문자)를 뺍니다.
      const statusText = b.statusText === undefined ? (u.status_text || '') : cutVisible(stripHidden(b.statusText, ' ').replace(/\s+/g, ' ').trim(), 60);
      const tone = b.tone === undefined ? (Number.isInteger(u.tone) ? u.tone : null) : b.tone;
      if (tone !== null && !(typeof tone === 'number' && Number.isInteger(tone) && tone >= 0 && tone <= 5)) throw new HttpError(400, 'bad_tone', 'errors.bad_tone');
      if (b.photo !== undefined && typeof b.photo !== 'string') throw new HttpError(400, 'bad_photo', 'errors.bad_photo');
      const photo = b.photo === undefined ? (u.photo || '') : b.photo;
      if (photo && (photo.length > PHOTO_MAX || !PHOTO_RE.test(photo))) throw new HttpError(400, 'bad_photo', 'errors.bad_photo');
      const photoChanged = photo !== (u.photo || '');
      const photoV = photoChanged ? nextFace(u.photo_v) : u.photo_v || 0; // 지울 때도 올립니다(0 으로 되돌리면 다음 사진이 예전 번호를 다시 쓰게 됩니다).
      const profileChanged = statusText !== (u.status_text || '') || tone !== (Number.isInteger(u.tone) ? u.tone : null) || photoChanged
        || open !== !!u.profile_open || alias !== u.alias; // 사진이 가려지거나 보이는 자리가 바뀌어요
      // 비밀번호 검증을 통과하기 전에는 같은 요청의 프로필도 저장하거나 알리지 않습니다.
      // 열쇠 쌍은 그대로이고 개인 열쇠를 잠그는 비밀번호만 바뀝니다.
      const changingPassword = b.loginKey !== undefined;
      let next;
      let pair;
      if (changingPassword) {
        const ip = ipKey(req);
        requireNotLocked(u.email, ip, 'errors.locked_3');
        q.addFailure.run(u.email, ip, now());
        if (!verifyLogin(u, b.currentLoginKey)) throw new HttpError(400, 'bad_password', 'errors.bad_password');
        passwordOk(u.email, ip);
        next = loginValues(b);
        pair = keyPairValues(b);
        if (pair.publicKey !== u.public_key || pair.signPublicKey !== u.sign_public_key) throw new HttpError(400, 'bad_account_keys', 'errors.bad_account_keys_3');
        if (next.hash === u.login_hash) throw new HttpError(400, 'same_password', 'errors.same_password_2'); // 소금값까지 같은 값을 그대로 다시 올린 것(같은 비밀번호인지는 앱이 먼저 확인해요)
      }
      if (name !== u.name || ownName !== wasName || open !== !!u.profile_open) {
        dropRoster(); // 접속자 명단의 이름순 자리가 바뀌어요
        touchRoster(u.id);
      }
      const others = changingPassword ? sessionKeysOf(u.id, u.s_key) : [];
      tx(() => {
        q.updateUser.run(name, title, statusText, tone, photo, photoV, profileChanged ? nextFace(u.profile_v) : u.profile_v, u.id);
        q.setPrivacy.run(ownName, ownTitle, alias, ...[open, shown, shown, shown && !privateProfiles].map(Number), u.id);
        if (changingPassword) {
          q.setLogin.run(next.hash, next.salt, next.n, u.id);
          q.setEncPrivate.run(pair.encPrivateKey, pair.encSignKey, u.id);
          rememberDevices(others, 'password_changed');
          q.deleteOtherSessions.run(u.id, u.s_key);
        }
      });
      if (changingPassword) {
        for (const ws of sockets.get(u.id) || []) if (ws.sid !== u.s_key) ws.close(4401, 'password_changed');
        if (others.length) sendTo(u.id, { type: 'devices.changed' });
        mailOwner(u, 'changed', req.locale);
      }
      // 이름·직무·프로필이 바뀌면 함께 있는 방의 참여자 목록에도 바로 반영합니다.
      const shownChanged = name !== u.name || title !== (u.title || '') || ownName !== wasName || ownTitle !== wasTitle || profileChanged;
      if (shownChanged) {
        renamedWhereLeft(u.id, name);
        for (const { room_id } of q.memberRooms.all(u.id)) {
          memberChanged(room_id, u.id);
          // 1:1 대화는 상대 이름이 방 이름이라, 상대의 목록도 다시 읽게 합니다.
          const room = q.room.get(room_id);
          if (isDm(room) && (name !== u.name || ownName !== wasName || profileChanged)) for (const id of audience(room_id)) if (id !== u.id) sendTo(id, { type: 'rooms.changed' });
        }
      }
      if (shownChanged) {
        sendTo(u.id, { type: 'org_changed' }); // 내 다른 기기의 막대 얼굴·내 메뉴·설정도: 앱이 내 정보를 다시 읽는 알림이라 옛 Mac 앱(1.0.97)에서도 바로 바뀌어요
      }
      return { user: selfUser(q.userById.get(u.id)) };
    }),
    // 내 진행 방식: 새 방을 만들 때 고를 진행 단계·작업 흐름·AI 지침 서식을 사람마다 저장합니다(docs/features.md "진행 방식").
    // 본인 것만 읽고 씁니다. 남의 번호는 없는 것과 같게 404 입니다.
    R('GET', '/api/me/stage-presets', (req) => ({ presets: q.presets.all(auth(req).id).map(presetOut) })),
    R('POST', '/api/me/stage-presets', T((req, b) => {
      const user = auth(req);
      if (q.presetCount.get(user.id).n >= PRESET.max) throw new HttpError(400, 'too_many_presets', 'errors.too_many_presets', undefined, { max: PRESET.max });
      const v = presetValues(user.id, b);
      const t = now();
      const id = Number(q.insertPreset.run(user.id, v.name, v.nameKey, v.stages, v.flow, v.guide, v.link, t, t).lastInsertRowid);
      return { preset: presetOut(q.preset.get(id, user.id)) };
    })),
    R('PATCH', '/api/me/stage-presets/(\\d+)', T((req, b, [id]) => {
      const user = auth(req);
      const cur = q.preset.get(Number(id), user.id);
      if (!cur) throw new HttpError(404, 'no_preset', 'errors.no_preset');
      const v = presetValues(user.id, b, cur);
      q.updatePreset.run(v.name, v.nameKey, v.stages, v.flow, v.guide, v.link, now(), cur.id, user.id);
      return { preset: presetOut(q.preset.get(cur.id, user.id)) };
    })),
    R('DELETE', '/api/me/stage-presets/(\\d+)', (req, b, [id]) => {
      const user = auth(req);
      if (!q.deletePreset.run(Number(id), user.id).changes) throw new HttpError(404, 'no_preset', 'errors.no_preset');
      return { ok: true };
    }),
    // 프로필 사진: 내가 볼 수 있는 사람(전체 워크스페이스 구성원 모두, 같은 회사, 팀 공간·방을 함께 쓰는 사람 등. visibleSet)의 것만 받습니다.
    // 임시 이름으로 보이는 사람의 사진은 회사 자리에서 진짜 이름이 보이는 사이(relatedTo)와 그 계정을 관리하는 사람만 받아요.
    R('GET', '/api/users/(\\d+)/photo', (req, b, [id]) => {
      const user = auth(req);
      const target = Number(id);
      if (!canSee(user, target)) throw new HttpError(404, 'not_found', 'errors.not_found_2');
      const them = q.userById.get(target);
      const may = !them || target === user.id || !isMasked(them) || (!!them.profile_open && relatedTo(user)(them)) || user.is_admin || !!orgAdminOf(user, orgOf(them));
      return { photo: (may && them?.photo) || '' };
    }),
    // 사람 찾기·초대 목록: spaceId 를 주면 그 워크스페이스 구성원 안에서 찾습니다(전체 워크스페이스면 회사와 상관없이 모든 사용자, 팀 공간이면 그 공간 구성원만).
    // spaceId 가 없는 옛 앱은 같은 회사 사람만 돌려줍니다(공개 메일 도메인 사람은 같은 도메인이어도 서로 보이지 않음. 사용자 관리는 /api/admin/users).
    // 검색어가 메일 주소 전체와 같으면(대소문자 무시) 그 공간 밖의 사람도 그 한 명만 돌려주고, 그 사람을 LOOKUP_DAYS 동안 1:1 대화·초대·사진에 쓸 수 있게 기억합니다.
    R('GET', '/api/users', (req, b, p, url) => {
      const user = auth(req);
      const text = clean(url.searchParams.get('q'), 120).toLowerCase();
      const s = `%${text.slice(0, 40)}%`;
      const spaceId = Number(url.searchParams.get('spaceId')) || null;
      hit(`users:${user.id}`, LIM.usersPerMinute, 'errors.too_fast_5');
      // limit: 한 번에 받을 사람 수(기본 50, 최대 LIM.usersListMax). 사람 고르는 창이 모두를 불러올 때 씁니다. 보이는 사람의 범위는 같습니다.
      // 상한까지 찬 목록을 받은 앱은 검색어로 다시 찾아 합칩니다(app/src/lib/people.js PEOPLE_LIST_MAX).
      const wanted = Math.floor(Number(url.searchParams.get('limit')));
      const limit = wanted >= 1 ? Math.min(LIM.usersListMax, wanted) : 50;
      // 어느 값으로 찾고 보일지: spaceId 가 있으면 그 워크스페이스의 자리로, 없으면 보는 사람과 회사로 이어진 사람만 진짜 값(relatedTo).
      let list, seen;
      if (spaceId) {
        requireSpace(spaceId, user.id);
        const company = companySpace(spaceId);
        seen = () => company;
        list = (company ? q.companySpaceUsers : q.spaceUsers).all(spaceId, s, s, s, user.id, limit);
      } else {
        const org = orgOf(user);
        seen = relatedTo(user);
        list = org ? q.orgUsers.all(org, s, s, s, user.id, limit) : [];
      }
      list = withoutHiddenMail(user, list.map((u) => personAt(seen(u), u)), text);
      // 메일 주소 전체로 찾기: 숨긴 계정은 메일 주소로도 새로 찾지 못해요(이미 있는 대화는 방 목록에 그대로 있음).
      const exact = EMAIL_RE.test(text) ? q.userByEmail.get(text) : null;
      // 회사 전용 계정이 끼면 같은 회사이거나 워크스페이스를 함께 쓸 때만 찾아져요.
      const scopeOk = (u) => !(user.org_only || u.org_only) || (!!orgOf(user) && orgOf(user) === orgOf(u)) || !!q.sharedSpace.get(user.id, u.id);
      // 찾은 기록(user_lookups)은 이미 목록에 있던 사람이어도 남겨요: 메일 주소를 아는 사람이니, 그 사람이 이메일을 공개했으면 목록에도 보여 줘요(emailFor). 비공개면 찾은 결과에도 싣지 않아요.
      if (exact && exact.status === 'active' && listedFor(user, exact) && scopeOk(exact) && (!spaceId || inSpace(spaceId, exact.id))) {
        if (exact.id !== user.id) q.putLookup.run(user.id, exact.id, now());
        if (!list.some((u) => u.id === exact.id)) list = [personAt(seen(exact), exact)];
      }
      return { users: list.map((u) => peopleOut(user, u)) };
    }),
    // 지금 앱을 켜고 접속해 있는 사람들
    // spaceId 를 주면 그 공간 구성원만(없으면 전체 공간) 돌려줍니다.
    R('GET', '/api/online', (req, b, p, url) => {
      const user = auth(req);
      // userId: 그 사람 한 명이 지금 접속 중인지(프로필 화면). 공간을 고르지 않아요: 접속 알림을 받는 사이(같은 공간을 함께 씀)면 알려 주고, 아니면 빈 목록.
      const one = Number(url.searchParams.get('userId'));
      if (Number.isSafeInteger(one) && one > 0) {
        const them = q.userById.get(one);
        const shared = one === user.id || (visibleSet(user, false).has(one) && !!q.sharedSpace.get(user.id, one));
        return { users: shared && them?.status === 'active' && isShownOnline(one) ? [peopleOut(user, personAt(relatedTo(user)(them), them))] : [] };
      }
      // all=1: 내가 속한 모든 워크스페이스(화면의 "전체 워크스페이스" 보기는 모든 워크스페이스의 채널을 함께 보여 주므로 접속자도 함께 셈).
      // 예전에는 시작 워크스페이스 한 곳만 세서 다른 워크스페이스에만 있는 사람이 대화 중이어도 빠졌어요(2026-12-16 소유자).
      const all = url.searchParams.get('all') === '1';
      const space = all ? null : requireSpace(Number(url.searchParams.get('spaceId')) || startSpaceOf(user), user.id);
      const sp = url.searchParams;
      // 공간 하나면 그 자리의 이름으로, 내 공간 모두면 보는 사람과 회사로 이어진 사람만 진짜 이름이에요.
      const company = !all && companySpace(space.id), related = all ? relatedTo(user) : null, seen = related || (() => company);
      const text = clean(sp.get('q'), 120);
      if (sp.get('members') === '1' && (text || sp.has('ids') || sp.has('limit') || sp.has('cursor'))) {
        // 쪽 모드(onlinePage·onlineByIds): 새 매개변수(ids·limit·cursor)가 있을 때만. 없으면 아래 예전 응답 그대로예요(옛 앱).
        // 범위는 예전과 같아요. 내 공간 모두는 합집합을 만들지 않고 메모리의 공간 구성원에 묻기만 해요.
        const sets = all ? userSpaces(user.id).map(spaceIds) : [spaceIds(space.id)];
        const inside = sets.length === 1 ? sets[0] : { has: (id) => sets.some((set) => set.has(id)) };
        if (text) {
          if (sp.has('ids') || sp.has('limit') || sp.has('cursor')) throw badPeople();
          hit(`online:${user.id}`, LIM.usersPerMinute, 'errors.too_fast_5');
          return onlineSearch(user, { inside, seen, company, related }, text);
        }
        if (sp.has('ids')) {
          if (sp.has('limit') || sp.has('cursor')) throw badPeople();
          return onlineByIds(user, { inside, seen }, sp.get('ids'));
        }
        // 범위 이름: 커서를 만든 목록(내 공간 모두·공간 하나). 다른 범위의 커서는 400 bad_cursor 예요.
        const scope = { scope: all ? 'online:all' : `online:s:${space.id}`, inside, seen, company, related };
        return onlinePage(user, scope, { limit: readLimit(sp, { def: ONLINE_PAGE_DEFAULT, max: ONLINE_PAGE_MAX }), cursor: sp.get('cursor') });
      }
      const inside = all
        ? new Set(q.mySpaces.all(user.id).flatMap((s) => [...spaceIds(s.id)]))
        : spaceIds(space.id);
      // members=1: 현재 접속자 목록(Mac 막대·폰 홈)이 그 워크스페이스의 구성원 모두를 접속 여부(online)와 함께 받아요(나 → 접속 중 → 접속 안 함은 앱이 정렬).
      // 숨긴 계정은 사람 목록과 같이 빼요(listedFor: 본인은 보임). 그래서 앱은 숨긴 사람을 목록·접속 수·전체 수 어디에도 세지 않고, 누가 숨겼는지도 알지 못해요.
      // 관리하는 사람에게도 숨김 표시를 싣지 않아요(숨긴 계정은 설정의 사용자 관리에서 봐요). total·online 은 이 목록의 수예요. 예전 앱은 이 인자를 보내지 않아 응답이 그대로예요.
      if (url.searchParams.get('members') === '1') {
        // 수백 명이어도 질의 두 번(사람 한 번에 읽기 + 메일을 보여 줄 사람 집합)으로 끝나게 해요(구성원마다 묻지 않음).
        const emailOf = emailsFor(user);
        const people = q.usersByIds.all(JSON.stringify([...inside]))
          .filter((u) => u.status === 'active' && !u.bot_room && listedFor(user, u))
          .map((u) => personAt(seen(u), u))
          .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
          .map((u) => ({ ...publicUser(u, emailOf(u)), online: isShownOnline(u.id) }));
        return { users: people, members: true, online: people.filter((u) => u.online).length, total: people.length };
      }
      // presence=1: 앱이 접속 표시(방 구성원의 초록 점)를 채울 때 씁니다. 숨긴 계정도 넣되, 그 계정을 관리하지 않는 사람에게는 번호만 줘요
      // (이름·직함 같은 사람 정보와 숨김 표시는 빼요). 관리하는 사람에게는 hidden 표시와 함께. presence 가 없으면 사람 목록용이라 숨긴 계정을 빼요.
      const presence = url.searchParams.get('presence') === '1';
      const users = [...sockets.keys()].filter((id) => inside.has(id) && isShownOnline(id)).map((id) => q.userById.get(id))
        .filter((u) => u && u.status === 'active' && (presence || listedFor(user, u)))
        .map((u) => personAt(seen(u), u))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
        .map((u) => (listedFor(user, u) || canManageHidden(user, u) ? { ...peopleOut(user, u), ...hiddenMark(user, u) } : { id: u.id }));
      return { users, total: inside.size };
    }),
    R('GET', '/api/admin/users', (req) => {
      const admin = adminOnly(req);
      // 이전 클라이언트 호환을 위해 전체 워크스페이스만 제공합니다.
      const bySpace = new Map();
      for (const r of q.platformUserSpaces.all()) {
        (bySpace.get(r.user_id) || bySpace.set(r.user_id, []).get(r.user_id)).push({ id: r.id, name: r.name, isDefault: true, isAdmin: !!r.is_admin });
      }
      // orgHasMain: 그 사람의 회사에 대표 회사 관리자가 있는지(없으면 앱 관리자가 회사 관리자를 지정할 수 있음). 공개 메일은 false.
      const users = q.allUsers.all();
      const withMain = new Set(users.filter((u) => u.org_admin === 1 && orgOf(u)).map((u) => orgOf(u)));
      return { users: users.map((u) => ({ ...managedUser(u), ...hiddenFlags(u), spaces: bySpace.get(u.id) || [], canResetPassword: canResetPassword(admin, u), orgHasMain: !!orgOf(u) && withMain.has(orgOf(u)) })) };
    }),
    // 앱 관리자의 사용자 바꾸기: status(승인·거절·중지·다시 쓰기), isAdmin(앱 관리자), orgAdmin(그 회사의 관리자). 앱은 POST 를 쓰고 PATCH 도 같습니다.
    // 여러 줄을 바꾸므로 트랜잭션으로 묶어, 중간 검증에 걸리면 앞선 변경도 남지 않게 합니다.
    R('POST', '/api/admin/users/(\\d+)', T((req, b, [id]) => adminUserChange(req, b, id))),
    R('PATCH', '/api/admin/users/(\\d+)', T((req, b, [id]) => adminUserChange(req, b, id))),
    // 비밀번호 재설정: 관리자의 앱이 임시 비밀번호를 만들어 화면에 한 번 보여 주고, 서버에는 그 로그인용 값만 올립니다
    // (서버는 임시 비밀번호도 받지 않음). 그 사람의 로그인은 모두 끊고, 본인의 이메일과 폰에 알립니다.
    // 회사 계정은 그 회사의 관리자가(D-28), 회사가 없는 계정은 앱 관리자가 만들어요. 회사는 저장된 메일 도메인으로만 정해요(요청에 적은 값은 보지 않음).
    // 임시 비밀번호만으로는 들어올 수 없어요: 본인의 이메일로 간 인증번호가 있어야 하고, 막힌 하루는 거절한 뒤에 만든 것만 풀어요(finishReset).
    R('POST', '/api/admin/users/(\\d+)/reset-password', (req, b, [id]) => {
      const admin = auth(req);
      if (!admin.is_admin && !orgAdminOf(admin, orgOf(admin))) throw new HttpError(403, 'not_admin', 'errors.not_admin');
      hit(`reset:${admin.id}`, 20, 'errors.too_fast_5'); // 만들 때마다 그 사람을 로그아웃시키고 메일을 보내요
      const target = q.userById.get(Number(id));
      const org = orgOf(target), own = orgAdminOf(admin, org); // own: 내가 관리하는 회사의 사람
      // 회사 관리자에게 다른 회사나 공개 메일의 사람은 없는 사람과 같아요
      if (!target || target.status === 'deleted' || target.bot_room || (!own && !admin.is_admin)) throw new HttpError(404, 'no_user', 'errors.no_user');
      if (target.id === admin.id) throw new HttpError(400, 'self', 'errors.self_2');
      if (org && !own) throw new HttpError(403, 'org_owned', 'errors.org_owned_2');
      if (own && !orgCanReset(admin, target)) throw new HttpError(403, 'org_reset_denied', 'errors.org_reset_denied');
      // 쓰고 있는 계정만 재설정합니다. 승인 대기 계정을 재설정하면 본인이 정한 비밀번호가 덮여, 승인된 뒤에도 못 들어오게 됩니다.
      if (target.status !== 'active') {
        throw new HttpError(400, 'not_active', target.status === 'pending' ? 'errors.not_active_2' : 'errors.not_active_3');
      }
      const temp = loginValues(b);
      hit(`reset:${admin.id}:${target.id}`, 5, 'errors.too_many_resets', 3600e3); // 한 사람에게 메일과 로그아웃을 되풀이하지 않게
      const at = isoAt(clock()); // 거절한 때와 앞뒤를 견줘요(resetSinceReject). 같은 시계로 적어요
      const tellPhones = signedOutPush(target.id, 'temp_password'); // 폰 등록은 로그인과 함께 지워지니 먼저 불러 둬요
      // 한 묶음으로 저장해요. 비밀번호만 바뀌고 must_change 가 남지 않으면, 메일 번호 없이 임시 비밀번호로 들어올 수 있어요.
      tx(() => {
        q.setLogin.run(temp.hash, temp.salt, temp.n, target.id);
        q.setReset.run(at, admin.id, target.id);
        q.revokeSignupDefaultGrant.run(at, target.id);
        audit(admin, 'user.reset_password', { target, detail: org });
        q.clearFailures.run(target.email);
        rememberDevices(sessionKeysOf(target.id), 'password_reset');
        q.deleteUserSessions.run(target.id);
      });
      for (const ws of sockets.get(target.id) || []) ws.close(4401, 'password_reset');
      tellPhones();
      passwordRecovery.allowOne(target.email);
      mailOwner(target, 'tempMade', req.locale);
      if (!org) usersChanged();
      // codeBy: 그 사람이 새 비밀번호를 정할 때 넣을 인증번호를 어디서 받는지(health 의 resetCode 와 같음). 관리자가 전할 때 함께 알려 줘요.
      return { expiresAt: new Date(new Date(at).getTime() + RESET_HOURS * 3600e3).toISOString(), codeBy: canMail ? 'mail' : 'operator', user: (admin.is_admin ? managedUser : orgPerson)(q.userById.get(target.id)) };
    }),
    // ---------- 회사(메일 도메인) ----------
    // 내 회사: 도메인, 공개 메일 도메인인지, 회사 관리자(없으면 null), 내가 회사 관리자인지
    R('GET', '/api/org', (req) => {
      const user = auth(req);
      const org = orgOf(user);
      const admin = org ? q.orgAdmin.get(org) : null;
      const role = !org ? null : user.org_admin === 1 ? 'main' : user.org_admin === 2 ? 'sub' : null;
      // admins는 회사 관리자, members는 서브 관리자·대표로 지정하거나 구성원 목록에서 숨길 수 있는 같은 회사 사람입니다.
      // 관리자에게는 적은 이름과 이메일, 그 밖의 회사 사람에게는 회사 자리에서 보이는 값이에요(비공개로 둔 관리자는 임시 이름)
      const nameHere = (u) => (role ? realName(u) : nameAt(true, u.id, u.name));
      const admins = org ? q.orgAdmins.all(org).map((u) => ({ id: u.id, name: nameHere(u), email: role ? u.email : emailFor(user, personAt(true, u)), role: u.org_admin === 1 ? 'main' : 'sub' })) : [];
      // 회사 내부 역할은 대표 회사 관리자만 정합니다. 앱 관리자는 서비스 이용 제한만 담당합니다.
      const canAppoint = !!org && role === 'main';
      return {
        domain: domainOf(user.email), isPublic: !org, admin: admin ? { id: admin.id, name: nameHere(admin) } : null, admins,
        me: { orgAdmin: !!role, orgRole: role, canAppoint }, settings: orgSettingsOut(org),
        // homeSpace: 회사 기본 워크스페이스. 없으면 대표 회사 관리자가 꼭 정해요(앱이 창을 띄움). homeChoices: 대표에게만, 기본으로 고를 수 있는 다른 회사 워크스페이스(맨 위 단계이고 대표가 구성원인 곳).
        homeSpace: (() => { const id = orgHomeId(org); const sp = id ? q.space.get(id) : null; return sp ? { id: sp.id, name: sp.name } : null; })(),
        ...(role === 'main' ? { homeChoices: orgTopSpaces(org).filter((sp) => sp.id !== orgHomeId(org) && q.spaceMemberRow.get(sp.id, user.id)).map((sp) => ({ id: sp.id, name: sp.name })) } : {}),
        // members: 회사 관리자(대표·서브)에게만. hidden 은 관리자가 구성원 목록·사람 찾기에서 숨긴 계정(회사 관리자가 바꿈), selfHidden 은 본인이 숨은 계정(바꾸지 못함).
        // audit: 회사의 바꾼 기록(GET /api/org/audit)을 볼 수 있는 서버인지(옛 서버에는 값이 없어 앱이 줄을 두지 않음).
        // canHide: 내가 이 사람의 숨김을 바꿀 수 있는지(서브 관리자는 대표·앱 관리자 계정을 바꾸지 못함). canResetPassword: 내가 이 사람의 임시 비밀번호를 만들 수 있는지.
        // companyOnly: 회사 전용 계정(전체 워크스페이스에 없음). canScope: 내가 이 계정을 회사 전용으로 바꾸거나 다시 열 수 있는지(앱 관리자 계정은 아님).
        ...(role ? { members: q.orgMembers.all(org).map((u) => ({ id: u.id, name: realName(u), email: u.email, title: realTitle(u), ...faceOf(unmasked(u)), role: u.org_admin === 1 ? 'main' : u.org_admin === 2 ? 'sub' : null, ...hiddenFlags(u), canHide: orgCanHide(user, u), canResetPassword: canResetPassword(user, u),
          ...(u.org_only ? { companyOnly: true } : {}), canScope: orgCanScope(user, u) })), audit: true } : {}),
      };
    }),
    // 회사의 바꾼 기록(대표·서브 관리자): 자기 회사 것만, 최근 것부터 50건씩. 어느 회사인지는 보낸 값이 아니라 로그인한 사람의 회사로만 정해요.
    R('GET', '/api/org/audit', (req, b, p, url) => {
      const org = orgOf(orgAdminOnly(req));
      const rows = q.orgAudit.all(org, auditBefore(url), ORG_AUDIT_PAGE + 1);
      const page = rows.slice(0, ORG_AUDIT_PAGE);
      return { entries: page.map((a) => orgAuditOut(a, org, req.locale)), next: rows.length > ORG_AUDIT_PAGE ? page.at(-1).id : null };
    }),
    // 회사 대표가 같은 회사의 활성 구성원을 서브 관리자로 정하거나 해제합니다.
    R('PATCH', '/api/org/admins/(\\d+)', (req, b, [id]) => {
      const user = auth(req);
      const org = orgOf(user);
      if (!org || user.org_admin !== 1) throw new HttpError(403, 'not_org_admin', 'errors.not_org_admin_2');
      if (typeof b?.sub !== 'boolean') throw new HttpError(400, 'bad_request', 'errors.bad_request');
      const target = q.userById.get(Number(id));
      if (!target || target.status !== 'active' || orgOf(target) !== org) throw new HttpError(404, 'no_user', 'errors.no_user');
      if (target.org_admin === 1) throw new HttpError(409, 'org_main_admin', 'errors.org_main_admin');
      const next = b.sub ? 2 : 0;
      if (target.org_admin !== next) {
        q.setOrgAdmin.run(next, target.id);
        audit(user, b.sub ? 'org.sub_grant' : 'org.sub_revoke', { target, detail: org });
        if (b.sub) liftCompanyOnly(user, target.id);
        sendTo(target.id, { type: 'org_changed' });
        if (b.sub) notifyOrgPending(org);
      }
      return { user: managedUser(q.userById.get(target.id)) };
    }),
    // 회사 대표 관리자 인계: 현재 대표만 같은 회사의 활성 구성원에게 대표 자리를 넘깁니다.
    R('PATCH', '/api/org/admins/main/(\\d+)', (req, b, [id]) => {
      const user = orgAdminOnly(req);
      if (user.org_admin !== 1) throw new HttpError(403, 'not_org_admin', 'errors.not_org_admin_3');
      const org = orgOf(user);
      const target = q.userById.get(Number(id));
      if (!target || target.status !== 'active' || orgOf(target) !== org) throw new HttpError(404, 'no_user', 'errors.no_user_2');
      if (target.id === user.id) return { user: selfUser(target) };
      setOrgAdmin(user, target, true);
      return { user: managedUser(q.userById.get(target.id)) };
    }),
    // 회사 워크스페이스(회사 관리자·서브 관리자): 이 회사가 가진 워크스페이스(지운 것 포함). 지운 것은 여기서 되살립니다.
    R('GET', '/api/org/spaces', (req) => {
      const user = orgAdminOnly(req);
      const org = orgOf(user);
      return {
        spaces: q.allSpaces.all().filter((s) => !s.is_default && s.org === org).map((s) => ({
          id: s.id, name: s.name, description: s.description, deletedAt: s.deleted_at || null, member: !!q.spaceMemberRow.get(s.id, user.id), home: isOrgHome(s),
          roomCount: q.spaceRoomCount.get(s.id).n, memberCount: q.spaceMembers.all(s.id).length, admins: spacePeople(s.id).filter((u) => u.space_admin).map((u) => u.name),
        })),
      };
    }),
    // 회사 가입 방식(대표 회사 관리자만): autoApprove 가 true 면 같은 회사 메일로 인증번호 확인을 마친 가입은 승인 없이 바로 들어옵니다.
    // 가입 때 메일 인증번호를 받지 않는 서버에서는 고를 수 없어요(409). 서브 관리자·앱 관리자는 바꾸지 못해요(403).
    // toolMarket: 회사 도구 마켓플레이스의 Git 주소(빈 글이면 연결 해제). 회사 사람 모두의 앱에 나오므로 바뀌면 모두에게 알려요.
    R('PATCH', '/api/org/settings', (req, b) => {
      const user = orgAdminOnly(req);
      if (user.org_admin !== 1) throw new HttpError(403, 'not_org_admin', 'errors.not_org_admin_4');
      const hasAuto = b?.autoApprove !== undefined;
      const hasOnly = b?.companyOnly !== undefined;
      const hasMarket = b?.toolMarket !== undefined;
      if ((!hasAuto && !hasOnly && !hasMarket) || (hasAuto && typeof b.autoApprove !== 'boolean') || (hasOnly && typeof b.companyOnly !== 'boolean') || (hasMarket && typeof b.toolMarket !== 'string')) throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      const market = hasMarket ? toolMarketUrl(b.toolMarket) : '';
      if (hasMarket && b.toolMarket.trim() && !market) throw new HttpError(400, 'bad_tool_market', 'errors.bad_tool_market');
      if (hasAuto && b.autoApprove && !signupCode) throw new HttpError(409, 'signup_code_off', 'errors.signup_code_off');
      const org = orgOf(user);
      // 회사 전용 가입은 회사 기본 워크스페이스가 있어야 켤 수 있어요(제한된 계정이 들어갈 곳).
      if (hasOnly && b.companyOnly && !orgHomeId(org)) throw new HttpError(409, 'org_home_required', 'errors.org_home_required');
      let changed = false;
      let moved = false;
      tx(() => {
        if (hasAuto && orgAutoApprove(org) !== b.autoApprove) {
          q.setOrgSettings.run(org, b.autoApprove ? 1 : 0, now(), user.id);
          audit(user, b.autoApprove ? 'org.auto_approve_on' : 'org.auto_approve_off', { detail: org, org });
          changed = true;
        }
        if (hasOnly && orgCompanyOnly(org) !== b.companyOnly) {
          q.setOrgCompanyOnly.run(org, now(), user.id, b.companyOnly ? 1 : 0);
          audit(user, b.companyOnly ? 'org.company_only_on' : 'org.company_only_off', { detail: org, org });
          // 켜면 이미 있는 계정(회사 관리자·앱 관리자 빼고)도 회사 전용으로 바꿔요. 끄면 새 가입자만 전처럼 들어오고, 이미 제한한 계정은 그대로예요(계정마다 다시 열기).
          if (b.companyOnly) batchSpaces(() => { for (const u of q.orgScopeTargets.all(org)) setCompanyOnly(user, u, true); });
          changed = true;
        }
        if (hasMarket && orgToolMarket(org) !== market) {
          q.setOrgToolMarket.run(org, now(), user.id, market);
          audit(user, market ? 'org.tool_market_set' : 'org.tool_market_drop', { detail: org, org });
          moved = true;
        }
      });
      if (moved) for (const a of q.orgActiveIds.all(org)) sendTo(a.id, { type: 'org_changed' });
      else if (changed) for (const a of q.orgAdmins.all(org)) sendTo(a.id, { type: 'org_changed' });
      return { settings: orgSettingsOut(org) };
    }),
    // 회사 기본 워크스페이스 정하기(대표 회사 관리자만): spaceId 로 기존 회사 워크스페이스(맨 위 단계)를 고르거나, name 으로 새로 만들어요.
    // 정하면 그 회사 계정(지운 계정·봇 빼고)을 모두 넣어요. 바꿀 때도 같고, 예전 기본 워크스페이스의 구성원은 그대로예요.
    // 고르는 사람이 구성원인 곳만 받아요: 들어간 사람은 공개 채널의 지난 글을 묻지 않고 보게 되므로, 팀 밖의 대표가 스스로 들어가거나 팀이 내보낸 사람을 돌려놓지 못하게 해요.
    R('PUT', '/api/org/home', T((req, b) => {
      const user = orgAdminOnly(req);
      if (user.org_admin !== 1) throw new HttpError(403, 'not_org_admin', 'errors.org_home_main_only');
      const org = orgOf(user);
      let space;
      if (b?.spaceId !== undefined) {
        const sid = Number(b.spaceId);
        space = Number.isSafeInteger(sid) && sid > 0 ? q.space.get(sid) : null;
        if (!space || !orgTopSpaces(org).some((sp) => sp.id === space.id) || !q.spaceMemberRow.get(space.id, user.id)) throw new HttpError(404, 'no_space', 'errors.no_space');
      } else {
        const name = clean(b?.name, 30);
        if (!name) throw new HttpError(400, 'bad_name', 'errors.bad_name_4');
        if (q.liveSiblingByName.get(org, null, name)) throw new HttpError(409, 'space_exists', 'errors.space_exists');
        const t = now();
        const id = Number(q.insertSpace.run(name, '', user.id, t, org, null).lastInsertRowid);
        q.addSpaceMember.run(id, user.id, 1, t);
        spaceIdCache.delete(id);
        space = q.space.get(id);
      }
      if (orgHomeId(org) !== space.id) {
        q.setOrgHome.run(org, now(), user.id, space.id);
        audit(user, 'org.home_set', { space, detail: org });
      }
      batchSpaces(() => { for (const u of q.orgAccounts.all(org)) joinOrgHome(u); });
      keysChanged([user.id], 'space', space.id); // 정한 사람의 앱이 첫 열쇠를 바로 만들게(옛 앱은 이 요청 뒤에 스스로 맞추지 않아요)
      spaceChanged(space.id);
      for (const a of q.orgAdmins.all(org)) sendTo(a.id, { type: 'org_changed' });
      return { homeSpace: { id: space.id, name: space.name }, space: spaceOut(q.space.get(space.id), user) };
    })),
    // 회사 관리자가 같은 회사 계정을 회사 전용으로 바꾸거나(companyOnly true) 전체 워크스페이스에 다시 열어요(false).
    // 서브 관리자는 대표 회사 관리자 계정을 바꾸지 못하고, 앱 관리자 계정은 누구도 바꾸지 못해요. 제한하려면 회사 기본 워크스페이스가 있어야 해요.
    R('PATCH', '/api/org/users/(\\d+)/scope', T((req, b, [id]) => {
      const user = orgAdminOnly(req);
      if (typeof b?.companyOnly !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      const target = q.userById.get(Number(id));
      if (!target || target.status === 'deleted' || target.bot_room || orgOf(target) !== orgOf(user)) throw new HttpError(404, 'no_user', 'errors.no_user');
      if (!orgCanScope(user, target)) throw new HttpError(403, 'org_scope_denied', 'errors.org_scope_denied');
      if (b.companyOnly && !orgHomeId(orgOf(user))) throw new HttpError(409, 'org_home_required', 'errors.org_home_required');
      setCompanyOnly(user, target, b.companyOnly);
      for (const a of q.orgAdmins.all(orgOf(user))) sendTo(a.id, { type: 'org_changed' });
      return { user: { ...orgPerson(q.userById.get(target.id)), companyOnly: !!q.userById.get(target.id).org_only } };
    })),
    // 회사 관리자(대표·서브)가 같은 회사 계정을 워크스페이스 구성원 목록·사람 찾기에서 숨기거나 다시 보이게 해요(다른 회사·공개 메일 계정은 없는 사람처럼 404).
    R('PATCH', '/api/org/users/(\\d+)/hidden', (req, b, [id]) => {
      const user = orgAdminOnly(req);
      if (typeof b?.hidden !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      const target = q.userById.get(Number(id));
      if (!target || target.status === 'deleted' || orgOf(target) !== orgOf(user)) throw new HttpError(404, 'no_user', 'errors.no_user');
      // 서브 관리자는 대표 회사 관리자와 앱 관리자 계정을 숨기거나 다시 보이게 하지 못해요(대표는 회사 안 누구든).
      if (!orgCanHide(user, target)) throw new HttpError(403, 'org_hide_denied', 'errors.org_hide_denied');
      setDirectoryHidden(user, target, b.hidden, false);
      const after = q.userById.get(target.id);
      return { user: { ...orgPerson(after), ...hiddenMark(user, after) } };
    }),
    // 회사 관리자가 승인할 신청(같은 회사, 승인 대기, approvalBy 'org')
    R('GET', '/api/org/pending', (req) => {
      const user = orgAdminOnly(req);
      return { users: q.orgPending.all(orgOf(user)).map((u) => ({ id: u.id, name: realName(u), email: u.email, title: realTitle(u), createdAt: u.created_at })) };
    }),
    // 회사 관리자의 승인·거절. 같은 회사의 approvalBy 'org' 신청만 다룹니다(거절하면 앱 관리자의 거절처럼 사용 중지 상태가 됨).
    R('PATCH', '/api/org/users/(\\d+)', (req, b, [id]) => {
      const user = orgAdminOnly(req);
      const target = q.userById.get(Number(id));
      // 다른 관리자가 먼저 처리한 신청은 '없는 사람'이 아니라 '이미 처리함'으로 알려요(PA7-39)
      const mine = !!target && orgOf(target) === orgOf(user);
      if (mine && ['active', 'disabled'].includes(target.status)) throw new HttpError(409, 'not_pending', 'errors.not_pending');
      if (!mine || target.approval_by !== 'org') throw new HttpError(404, 'no_user', 'errors.no_user');
      if (!['active', 'rejected'].includes(b.status)) throw new HttpError(400, 'bad_status', 'errors.bad_status');
      if (target.status !== 'pending') throw new HttpError(409, 'not_pending', 'errors.not_pending');
      const spaceKeys = b.status === 'active' ? keyList(b.spaceKeys, 'version') : [];
      changeStatus(user, target, b.status === 'active' ? 'active' : 'disabled', spaceKeys, b.status === 'active' ? 'org.approve' : 'org.reject');
      return { user: managedUser(q.userById.get(target.id)) };
    }),
    // 1:1 대화: 같은 두 사람 사이에는 하나만 있습니다. 있으면 그 대화를, 없으면 새로 만들어 돌려줍니다.
    R('POST', '/api/dm', T((req, b) => {
      const user = auth(req);
      const target = q.userById.get(Number(b.userId));
      if (!target || target.status !== 'active') throw new HttpError(404, 'no_user', 'errors.no_user');
      if (target.id === user.id) throw new HttpError(400, 'self_dm', 'errors.self_dm');
      // 내가 볼 수 있는 사람(전체 워크스페이스 구성원 모두, 같은 회사, 팀 공간·방을 함께 쓰는 사람, 메일 주소 전체로 찾은 사람)과만 열 수 있습니다. 대화는 두 사람 사이에 하나이고,
      // 저장은 전체 공간에 합니다(팀 공간 구성원이 바뀌어도 대화가 사라지지 않게). 화면에서는 두 사람이 함께 있는 공간마다 보입니다.
      if (!q.sharedSpace.get(user.id, target.id) || !canSee(user, target.id)) throw new HttpError(404, 'no_user', 'errors.no_user');
      if (q.pairBlocked.get(user.id, target.id)) throw dmUnavailable();
      // 회사 전용 계정이 끼면 대화는 두 사람이 함께 쓰는 워크스페이스에 둬요(전체 워크스페이스 구성원이 아니므로). 예전 대화가 한쪽이 못 보는 공간에 있으면 옮겨요.
      const dmSpace = dmSpaceFor(user.id, target.id);
      if (!dmSpace) throw new HttpError(404, 'no_user', 'errors.no_user');
      const key = `${Math.min(user.id, target.id)}:${Math.max(user.id, target.id)}`;
      let room = q.roomByDm.get(key);
      if (room && !(inSpace(room.space_id, user.id) && inSpace(room.space_id, target.id))) {
        q.moveRoomSpace.run(dmSpace, room.id);
        room = q.room.get(room.id);
        for (const id of [user.id, target.id]) sendTo(id, { type: 'rooms.changed' });
      }
      // 예전 서버는 워크스페이스에서 빠진 사람의 구성원 줄을 1:1 대화에서도 지웠어요. 다시 함께 있을 때 열면 되살려요.
      const lost = room ? [user.id, target.id].filter((id) => !q.member.get(room.id, id)) : [];
      // 지난 글은 보이고(두 사람의 대화), 안 읽은 글로 쏟아지지 않게 지금까지의 글은 읽은 것으로 쳐요.
      for (const id of lost) setMember(room.id, id, '', 'none', q.maxMessageId.get(room.id).id, now());
      for (const id of lost) { memberChanged(room.id, id); keysChanged([id], 'room', room.id); sendTo(id, { type: 'rooms.changed' }); }
      if (lost.length) dmChanged(room, [user.id, target.id]);
      if (!room) {
        const t = now();
        const roomId = Number(q.insertDmIn.run(user.id, t, t, key, dmSpace).lastInsertRowid);
        setMember(roomId, user.id, '', 'none', 0, t);
        setMember(roomId, target.id, '', 'none', 0, t);
        room = q.room.get(roomId);
        for (const id of [user.id, target.id]) sendTo(id, { type: 'rooms.changed' });
      }
      return roomSnapshot(room.id, user.id);
    })),

    // ---------- 팀 공간 ----------
    // 내가 속한 공간들. memberIds 는 화면이 "이 공간에 함께 있는 사람"을 가리는 데 씁니다.
    // members=0: memberIds·hiddenIds 를 빼고 숨긴 계정 훑기(managedHiddenIds)도 하지 않아요. 앱은 1:1 대화 줄의 dm.spaceIds 와 space.members 사건을 써요.
    // 매개변수가 없으면 예전 그대로예요(옛 앱).
    R('GET', '/api/spaces', (req, b, p, url) => {
      const user = auth(req);
      const hidden = url.searchParams.get('members') === '0' ? null : managedHiddenIds(user);
      return { spaces: q.mySpaces.all(user.id).map((s) => spaceOut(s, user, hidden)) };
    }),
    // 승인된 계정이면 누구나 만들고, 만든 사람이 첫 공간 관리자가 됩니다.
    // org(어느 회사 것인지): 회사 관리자·서브 관리자가 만들면 그 회사, 일반 사용자는 위 공간의 것을 물려받고 맨 위(전체 워크스페이스 아래 포함)면 빈 값이에요.
    R('POST', '/api/spaces', (req, b) => {
      const user = auth(req);
      const orgAdmin = !!user.org_admin && !!orgOf(user);
      const name = clean(b.name, 30);
      if (!name) throw new HttpError(400, 'bad_name', 'errors.bad_name_4');
      hit(`space:${user.id}`, LIM.spacesPerMinute, 'errors.too_fast_21', undefined, { spacesPerMinute: LIM.spacesPerMinute });
      const parentId = b.parentId === undefined || b.parentId === null ? null : Number(b.parentId);
      if (parentId !== null && (!Number.isSafeInteger(parentId) || parentId <= 0)) throw new HttpError(400, 'bad_parent', 'errors.bad_parent_2');
      const parent = parentId === null ? null : q.space.get(parentId);
      if (parentId !== null && (!parent || parent.deleted_at || (!parent.is_default && !canManageSpace(parent, user)))) throw new HttpError(403, 'parent_forbidden', 'errors.parent_forbidden');
      const project = b.project === true;
      if (project && parentId === null) throw new HttpError(400, 'project_parent_required', 'errors.project_parent_required');
      // 회사 전용 계정은 회사 트리 밖에 워크스페이스를 만들지 못해요(여러 회사 프로젝트는 회사 트리 안의 위 공간 아래에만).
      const outsideTree = parent && !parent.is_default ? !spaceOpenTo(parent, user) : project || !orgAdmin;
      if (user.org_only && outsideTree) throw new HttpError(403, 'org_only_space', 'errors.org_only_space');
      if (parent && !parent.is_default && parent.org && parent.org !== orgOf(user) && !project) throw new HttpError(403, 'parent_org_mismatch', 'errors.parent_org_mismatch');
      // 회사 워크스페이스 아래의 여러 회사 프로젝트는 회사 관리자만 만들어요
      if (project && parent.org && !orgAdmin) throw new HttpError(403, 'not_admin', 'errors.not_admin_2');
      const org = project ? '' : orgAdmin ? orgOf(user) : parent?.org || '';
      if (!org && !orgAdmin) requireSpaceRoom(user);
      if (sameNameSpace(org, parentId, name, user)) throw new HttpError(409, 'space_exists', 'errors.space_exists');
      const t = now();
      const id = Number(q.insertSpace.run(name, clean(b.description, 200), user.id, t, org, parentId).lastInsertRowid);
      q.addSpaceMember.run(id, user.id, 1, t);
      spaceIdCache.delete(id);
      spaceChanged(id);
      return { space: spaceOut(q.space.get(id), user) };
    }),
    R('PATCH', '/api/spaces/(\\d+)', T((req, b, [id]) => {
      const user = auth(req);
      const withStages = b.defaultStages !== undefined;
      const stageOnly = withStages && b.name === undefined && b.description === undefined;
      const s = stageOnly ? q.space.get(Number(id)) : manageSpace(Number(id), user);
      if (!s || s.deleted_at || (!orgAdminOf(user, s.org) && !inSpace(s.id, user.id))) throw new HttpError(404, 'no_space', 'errors.no_space');
      if (withStages && !canSetSpaceStages(s, user)) throw new HttpError(403, 'not_space_admin', 'errors.not_space_admin');
      const current = spaceOut(s, user);
      const name = b.name === undefined ? s.name : clean(b.name, 30);
      const description = b.description === undefined ? s.description : clean(b.description, 200);
      if (!name) throw new HttpError(400, 'bad_name', 'errors.bad_name_4');
      let stages = s.default_stages;
      if (withStages) {
        if (b.defaultStages === null) stages = null;
        else {
          let list;
          try { list = normalizeStages(b.defaultStages, parseStages(s.default_stages) || []); }
          catch (e) { if (e instanceof StagesError) throw new HttpError(400, e.code, e.key || e.message, undefined, e.params); throw e; }
          // 새 단계의 ID는 서버가 배정합니다. 응답 유실로 같은 템플릿이 다시 오면 처음 저장한 ID를 씁니다.
          const definition = values => values.map(({ label, roles }) => ({ label, roles }));
          if (!current.stagesCustom || !isDeepStrictEqual(definition(list), definition(current.defaultStages))) stages = JSON.stringify(list);
        }
      }
      const changed = { name: name !== s.name, description: description !== s.description, defaultStages: stages !== s.default_stages };
      if (b.expected !== undefined) {
        const fields = Object.keys(changed).filter(field => b[field] !== undefined);
        if (!b.expected || typeof b.expected !== 'object' || Array.isArray(b.expected) || !fields.every(field => Object.hasOwn(b.expected, field))) {
          throw new HttpError(400, 'bad_request', 'errors.bad_request_3');
        }
        if (fields.some(field => changed[field] && !isDeepStrictEqual(b.expected[field], current[field]))) {
          throw new HttpError(409, 'space_settings_changed', 'errors.space_settings_changed', {space: current});
        }
      }
      if (changed.name) {
        const same = sameNameSpace(s.org, s.parent_id, name, user);
        if (same && same.id !== s.id) throw new HttpError(409, 'space_exists', 'errors.space_exists');
      }
      if (!Object.values(changed).some(Boolean)) return {space: current};
      q.updateSpace.run(name, description, stages, s.id);
      spaceChanged(s.id);
      return { space: spaceOut(q.space.get(s.id), user) };
    })),
    // 공간 지우기(canDeleteSpace): 방·글·첨부·구성원 기록은 DB 에 그대로 두고, 공간에 "지움" 표시만 합니다.
    // 지운 공간의 방은 누구도 볼 수 없고(목록·글·첨부·찾기·이벤트 모두 막힘), 되살리면 그대로 돌아옵니다.
    R('POST', '/api/spaces/(\\d+)/delete', (req, b, [id]) => {
      const user = auth(req);
      const s = q.space.get(Number(id));
      if (!s || s.deleted_at || (!orgAdminOf(user, s.org) && !inSpace(s.id, user.id))) throw new HttpError(404, 'no_space', 'errors.no_space');
      if (s.is_default) throw new HttpError(400, 'default_space', 'errors.default_space_2');
      if (!canDeleteSpace(s, user)) throw new HttpError(403, 'not_admin', 'errors.not_admin_3');
      if (isOrgHome(s)) throw new HttpError(409, 'org_home_space', 'errors.org_home_delete');
      const rooms = q.spaceRoomCount.get(s.id).n;
      // rooms: 확인 창이 말한 채널 수. 그사이 채널이 늘었으면 확인했어도 새 수로 한 번 더 묻게 해요
      if (rooms && (b.confirm !== true || (Number.isSafeInteger(b.rooms) && rooms > b.rooms))) throw new HttpError(409, 'has_rooms', 'errors.has_rooms', undefined, { rooms });
      tx(() => { closeSpace(s, user.id); audit(user, 'space.delete', { space: s }); });
      return { ok: true, rooms };
    }),
    R('POST', '/api/spaces/(\\d+)/restore', (req, b, [id]) => {
      const admin = auth(req);
      const s = q.space.get(Number(id));
      if (!s || !s.deleted_at) throw new HttpError(404, 'no_space', 'errors.no_space_2');
      if (!canDeleteSpace(s, admin)) throw new HttpError(403, 'not_admin', 'errors.not_admin_4');
      if (!spaceOpenTo(s, admin)) throw new HttpError(403, 'org_only_space', 'errors.org_only_space');
      if (sameNameSpace(s.org, s.parent_id, s.name, admin)) throw new HttpError(409, 'space_exists', 'errors.space_exists_2');
      // 지웠다 되살려 한도를 넘지 못하게: 누가 되살리든 만든 사람의 수로 봐요
      const maker = s.org ? null : q.userById.get(s.created_by);
      if (maker && !maker.org_admin) requireSpaceRoom(maker);
      tx(() => { reopenSpace(s); audit(admin, 'space.restore', { space: s }); });
      return { ok: true };
    }),
    // 이전 클라이언트의 앱 관리자 화면에는 전체 워크스페이스만 제공합니다.
    R('GET', '/api/admin/spaces', (req) => {
      const user = adminOnly(req);
      return {
        spaces: [q.defaultSpace.get()].map((s) => ({
          id: s.id, name: s.name, description: s.description, isDefault: !!s.is_default, parentId: s.parent_id || null, org: s.org || '', deletedAt: s.deleted_at || null,
          member: !!q.spaceMemberRow.get(s.id, user.id), roomCount: q.spaceRoomCount.get(s.id).n,
          memberCount: q.spaceMembers.all(s.id).length, admins: q.spaceMembers.all(s.id).filter((u) => u.space_admin).map((u) => u.name),
          // 워크스페이스 관리자(쓸 수 있는 계정만)의 번호: 사용 중지할 사람이 유일한 관리자인지, 관리자가 없는 워크스페이스인지 화면이 가리는 데 씁니다.
          adminIds: q.spaceMembers.all(s.id).filter((u) => u.space_admin).map((u) => u.id),
        })),
      };
    }),
    R('GET', '/api/spaces/(\\d+)/members', (req, b, [id]) => {
      const user = auth(req);
      const s = q.space.get(Number(id));
      if (!s || s.deleted_at || (!orgAdminOf(user, s.org) && !inSpace(s.id, user.id))) throw new HttpError(404, 'no_space', 'errors.no_space');
      return { space: spaceOut(s, user), members: spaceMembersFor(s, user) };
    }),
    // 구성원으로 넣을 사람 찾기: 아직 이 공간에 없는 사람. 회사 워크스페이스는 그 회사 사람만, 여러 회사 프로젝트는 모두(공간 관리자만)
    R('GET', '/api/spaces/(\\d+)/candidates', (req, b, [id], url) => {
      const user = auth(req);
      const s = manageSpace(Number(id), user);
      const text = clean(url.searchParams.get('q'), 120).toLowerCase();
      const t = `%${text.slice(0, 40)}%`;
      // 숨긴 계정은 숨김을 관리하는 사람(앱 관리자·그 계정의 회사 관리자)에게만 후보로 보여요(메일 주소 전체로 찾아도 같음).
      const shown = (u) => (listedFor(user, u) || canManageHidden(user, u)) && spaceOpenTo(s, u);
      // 회사 워크스페이스의 후보는 모두 그 회사 사람이라 진짜 값이에요. 여러 회사 프로젝트의 후보는 아직 그 자리에 없는 사람들이라, 나와 회사로 이어진 사람만 진짜 값이에요.
      const related = relatedTo(user), seen = (u) => (!!s.org && companySpace(s.id)) || related(u);
      const known = q.rosterUsers.all().filter(seen).map((u) => u.id);
      let list = withoutHiddenMail(user, q.spaceCandidates.all({ $known: JSON.stringify(known), $text: t, $org: s.org, $space: s.id }).filter(shown).map((u) => personAt(seen(u), u)), text);
      const exact = EMAIL_RE.test(text) ? q.userByEmail.get(text) : null;
      if (exact && exact.status === 'active' && shown(exact) && (!s.org || orgOf(exact) === s.org) && !q.spaceMemberRow.get(s.id, exact.id) && !list.some((u) => u.id === exact.id)) {
        if (exact.id !== user.id) q.putLookup.run(user.id, exact.id, now());
        list = [personAt(seen(exact), exact)];
      }
      return { users: list.map((u) => ({ ...peopleOut(user, u), ...hiddenMark(user, u) })) };
    }),
    R('POST', '/api/spaces/(\\d+)/members', (req, b, [id]) => {
      const user = auth(req);
      const s = manageSpace(Number(id), user);
      // 구성원을 넣는 일은 그 공간의 구성원인 공간 관리자만 합니다. 서버 관리자여도 그 공간의 구성원이 아니면 스스로 들어가거나
      // 남을 넣을 수 없습니다(공간의 대화는 구성원만 읽습니다. 서버 관리자가 스스로 구성원이 되어 열쇠를 받는 길을 두지 않습니다).
      // 공간 관리자가 없어진 공간은 서버 관리자가 기존 구성원 가운데 한 사람을 공간 관리자로 지정해 되살립니다(PATCH …/members/:id).
      if (!q.spaceMember.get(s.id, user.id)?.is_admin) throw new HttpError(403, 'not_space_member_admin', 'errors.not_space_member_admin');
      const target = q.userById.get(Number(b.userId));
      if (!target || target.status !== 'active' || !canSee(user, target.id)) throw new HttpError(404, 'no_user', 'errors.no_user');
      // 회사 워크스페이스에는 그 회사 사람만 넣을 수 있습니다(여러 회사 프로젝트는 org 가 없어 누구나).
      if (s.org && orgOf(target) !== s.org) throw new HttpError(403, 'org_space_member', 'errors.org_space_member');
      // 회사 전용 계정은 자기 회사 워크스페이스 트리 밖 공간에 넣을 수 없어요.
      if (!spaceOpenTo(s, target)) throw new HttpError(403, 'org_only_space', 'errors.org_only_space');
      // 넣는 사람의 앱이 공간 열쇠를 새 구성원의 공개 열쇠로 잠가 함께 올립니다(keys). 없으면 새 구성원의 앱이 열쇠를 요청하고,
      // 열쇠를 가진 구성원이 화면에서 확인한 뒤에 건넵니다.
      const keys = keyList(b.keys, 'version');
      const added = !q.spaceMemberRow.get(s.id, target.id);
      if (added) {
        q.addSpaceMember.run(s.id, target.id, b.isAdmin ? 1 : 0, now());
        spaceIdCache.delete(s.id);
        settleDms(target, s.id, true);
        if (user.is_admin) audit(user, 'space.member_add', { target, space: s });
        notifyUser(target.id, 'space_added', { spaceId: s.id, spaceName: s.name, from: nameAt(companySpace(s.id), user.id, user.name) });
        sendTo(target.id, { type: 'rooms.changed' });
        spaceChanged(s.id);
      }
      if (keys.length) storeUserKeys('space', s.id, target, keys, user);
      else if (added) keysChanged([target.id], 'space', s.id);
      return { members: spaceMembersFor(s, user) };
    }),
    R('PATCH', '/api/spaces/(\\d+)/members/(\\d+)', (req, b, [id, uid]) => {
      const user = auth(req);
      const s = manageSpace(Number(id), user);
      const row = q.spaceMemberRow.get(s.id, Number(uid));
      if (!row) throw new HttpError(404, 'no_user', 'errors.no_user_3');
      if (typeof b.isAdmin !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      // 마지막 관리자 검사는 쓸 수 있는 계정에만 합니다(중지된 계정은 관리자 수에 들어 있지 않으므로 해제해도 수가 줄지 않음).
      const targetActive = q.userById.get(row.user_id)?.status === 'active';
      if (!b.isAdmin && row.is_admin && targetActive && q.spaceAdminCount.get(s.id).n <= 1) throw new HttpError(409, 'last_space_admin', 'errors.last_space_admin');
      q.setSpaceAdmin.run(b.isAdmin ? 1 : 0, s.id, row.user_id);
      spaceChanged(s.id);
      return { members: spaceMembersFor(s, user) };
    }),
    // 구성원 빼기(공간 관리자) 또는 스스로 나가기(내 번호). 그 공간의 방에서도 함께 나갑니다.
    R('DELETE', '/api/spaces/(\\d+)/members/(\\d+)', T((req, b, [id, uid]) => {
      const user = auth(req);
      const self = Number(uid) === user.id;
      const s = self ? requireSpace(Number(id), user.id) : manageSpace(Number(id), user);
      if (s.is_default) throw new HttpError(400, 'default_space', 'errors.default_space_3');
      const row = q.spaceMemberRow.get(s.id, Number(uid));
      if (!row) throw new HttpError(404, 'no_user', 'errors.no_user_3');
      const target = q.userById.get(row.user_id);
      // 회사 기본 워크스페이스에는 그 회사 계정이 늘 들어 있어요(나가거나 뺄 수 없음. 쓰지 않게 하려면 계정을 중지해요).
      if (isOrgHome(s) && orgOf(target) === s.org) throw new HttpError(409, 'org_home_space', self ? 'errors.org_home_leave' : 'errors.org_home_remove');
      if (row.is_admin && target.status === 'active' && q.spaceAdminCount.get(s.id).n <= 1) {
        throw new HttpError(409, 'last_space_admin', self ? 'errors.last_space_admin_2' : 'errors.last_space_admin_3');
      }
      dropFromSpace(s, target);
      if (user.is_admin) audit(user, self ? 'space.leave_self' : 'space.member_remove', { target, space: s });
      return { ok: true };
    })),

    // ---------- 공간·방 열쇠 ----------
    // 내 공간·방의 잠긴 열쇠와, 내가 건네줄 수 있는 열쇠 요청
    // only=self: 내 공개 열쇠 둘만(앱을 다시 열 때 저장한 열쇠와 견줄 때). people=0: people 대신 peopleNeeded·peopleAt·pins(keysFor 의 lean).
    // 매개변수가 없으면 예전 그대로예요(옛 앱).
    R('GET', '/api/keys', (req, b, p, url) => {
      const user = auth(req);
      if (url.searchParams.get('only') === 'self') return { publicKey: user.public_key, signPublicKey: user.sign_public_key };
      return keysFor(user, req.locale, { lean: url.searchParams.get('people') === '0' });
    }),
    // 열쇠 목록의 people 을 쪽으로(번호 순, after 는 지난 쪽의 마지막 번호). since 가 있으면 그때 이후 열쇠가 바뀐 사람만, ids 가 있으면 그 사람들만.
    // 사람은 /api/keys 의 people 과 같은 범위(keyPeopleIds)이고 줄 모양도 같아요(재설정 증거가 있으면 replacementPrevious 를 더함).
    R('GET', '/api/keys/people', (req, b, p, url) => {
      const user = auth(req);
      const sp = url.searchParams;
      const afterRaw = sp.get('after') ?? '0';
      if (!/^\d{1,15}$/.test(afterRaw)) throw new HttpError(400, 'bad_cursor', 'errors.bad_cursor');
      const limit = readLimit(sp, { def: KEY_PEOPLE_PAGE, max: KEY_PEOPLE_PAGE });
      const sinceRaw = sp.get('since');
      if (sinceRaw !== null && sinceRaw.length > 200) throw badKeys();
      hit(`keypeople:${user.id}`, LIM.keyPeoplePerMinute, 'errors.too_fast_5');
      // 범위는 쪽마다 다시 계산하지 않고 잠깐 기억해요(방 구성원은 그 공간 구성원 안이라, 내 공간의 구성원이 바뀌었는지만 보면 돼요).
      const t = Date.now();
      const mine = userSpaces(user.id);
      let cached = keyPeopleCache.get(user.id);
      if (cached && (t - cached.at > KEY_PEOPLE_CACHE_MS || cached.tick < keyPeopleAllAt || cached.spaces.length !== mine.length
        || cached.spaces.some((id, i) => id !== mine[i] || (keyPeopleTouched.get(id) || 0) > cached.tick))) cached = null;
      if (!cached) {
        cached = { ids: Int32Array.from(keyPeopleIds(user)).sort(), spaces: [...mine], tick: keyPeopleTick, at: t };
        keyPeopleCache.delete(user.id);
        keyPeopleCache.set(user.id, cached);
        pruneKeyPeople(t);
      }
      // since: 그때 이후 열쇠가 바뀐 사람만. 풀 수 없거나(다른 서버·지난 비밀값) 서버 순번이 그보다 작아졌으면(되돌린 DB) reset 으로 알려
      // 앱이 처음부터 다시 받게 해요(앱은 순번을 모르니 견주는 일은 서버가 해요).
      let since = null;
      if (sinceRaw !== null) {
        since = keysCursorSeq(user.id, sinceRaw);
        const top = cached.ids.length ? q.keyPeopleAt.get(JSON.stringify([...cached.ids])).at ?? 0 : 0;
        if (since === null || since > top) return { people: [], next: null, hasMore: false, reset: true };
      }
      let ids = cached.ids;
      const idsRaw = sp.get('ids');
      if (idsRaw !== null) {
        if (!/^\d{1,15}(,\d{1,15}){0,99}$/.test(idsRaw)) throw badKeys();
        const asked = new Set(idsRaw.split(',').map(Number));
        if (asked.size > KEY_PEOPLE_IDS_MAX) throw badKeys();
        ids = ids.filter((id) => asked.has(id));
      }
      // 번호 순 목록에서 after 뒤만 넘겨요(쪽마다 범위 전체를 SQL 에 넘기지 않게. since 가 없으면 이 쪽에 들 만큼만).
      const after = Number(afterRaw);
      let from = 0;
      for (let lo = 0, hi = ids.length; lo < hi;) { const mid = (lo + hi) >> 1; if (ids[mid] <= after) lo = from = mid + 1; else hi = mid; }
      const related = relatedTo(user);
      const out = (page, more, last) => ({ people: page.map((u) => ({ id: u.id, ...keyPersonOut(u, related, true) })), next: more ? last : null, hasMore: more });
      if (since === null) {
        const window = [...ids.slice(from, from + limit)];
        const more = from + limit < ids.length;
        return out(q.keyPeoplePage.all(JSON.stringify(window), after, null, limit), more, window.at(-1));
      }
      const rows = q.keyPeoplePage.all(JSON.stringify([...ids.slice(from)]), after, since, limit + 1);
      const page = rows.slice(0, limit);
      return out(page, rows.length > limit, page.at(-1)?.id);
    }),
    // 다른 사람의 공개 열쇠 묶음(대화 열쇠를 받는 공개 열쇠 + 공개 서명 열쇠). 그 사람용으로 열쇠를 잠그거나 그 사람의 서명을 확인할 때 씁니다.
    // 공간을 하나라도 함께 쓰는 사람의 것만 줍니다(서버 관리자는 승인할 사람의 것도). 앱은 처음 본 값을 기억해 두고, 달라지면 사람에게 묻습니다.
    R('GET', '/api/keys/users', (req, b, p, url) => {
      const user = auth(req);
      const ids = [...new Set(String(url.searchParams.get('ids') || '').split(',').map(Number))].filter((n) => Number.isInteger(n) && n > 0).slice(0, 100);
      // 회사 관리자는 자기가 승인할 신청자(같은 회사, approvalBy 'org')의 것도 받습니다(승인할 때 전체 공간 열쇠를 잠가 올림).
      // 볼 수 없는 사람(메일 주소로 찾지 않은 사람 등)은 열쇠를 잠그고 서명을 확인하는 데 필요한 공개 열쇠만 주고 이름은 비웁니다.
      const seen = visibleSet(user);
      const org = user.org_admin ? orgOf(user) : '', related = relatedTo(user);
      const pendingForMe = (u) => !!org && u.status === 'pending' && u.approval_by === 'org' && orgOf(u) === org;
      return {
        users: ids.map((id) => q.userById.get(id)).filter((u) => u && (u.id === user.id || user.is_admin || pendingForMe(u) || (u.status === 'active' && q.sharedSpace.get(user.id, u.id))))
          .map((u) => ({ id: u.id, name: user.is_admin || pendingForMe(u) || seen.has(u.id) ? nameAt(related(u), u.id, u.name) : '', publicKey: u.public_key, signPublicKey: u.sign_public_key, ...replacementOf(u), ...keyRestore.out(u) })),
      };
    }),
    // 열쇠 요청: 내가 구성원인 공간·방의 열쇠 가운데 아직 받지 못한 것이 있다고 알립니다. 열쇠를 가진 구성원의 앱이 보고,
    // 전에 열쇠를 건넨 적이 있는 같은 열쇠의 사람이면 바로 건네주고, 열쇠가 바뀌었거나 처음 보는 사람이면 화면에서 사람의 확인을 받습니다
    // (그 판단은 서버가 아니라 각자의 앱이 합니다). review 는 화면 안내에만 쓰는 표시입니다.
    // broken 은 받았지만 쓸 수 없는 번호입니다(풀리지 않거나, 건넨 사람을 확인할 수 없는 것). 지우고 다시 받습니다.
    // unopened(방만): 받은 지금 번호의 줄을 내 앱이 아직 받아들이지 않았는지(true) · 이제 열었는지(false). noteUnopened
    R('POST', '/api/keys/requests', (req, b) => {
      const user = auth(req);
      const kind = b.kind === 'space' ? 'space' : b.kind === 'room' ? 'room' : null;
      const targetId = Number(b.targetId);
      if (!kind || !Number.isInteger(targetId) || !keyMember(kind, targetId, user.id)) throw new HttpError(404, 'no_key_target', 'errors.no_key_target');
      let dropped = false; // 받은 줄을 지웠는지: 내용이 전에 알린 것과 같아져도 다시 알려요
      if (b.broken !== undefined) {
        if (!Array.isArray(b.broken) || b.broken.length > MAX_KEY_ROWS || b.broken.some((v) => !Number.isInteger(v) || v <= 0)) throw badKeys();
        // 받은 줄을 지우고 다시 받는 일을 되풀이해 남의 앱을 바쁘게 만들지 못하게 횟수를 둡니다.
        if (b.broken.length) hit(`broken:${user.id}`, LIM.brokenKeysPerMinute, 'errors.too_fast_12');
        const keys = (kind === 'space' ? q.spaceKeysOf : q.roomKeysOf).all(targetId, user.id);
        const protectedVersions = b.historicalGrants === true ? new Set() :
          new Set(keys.filter((grant) => historicalSigner(kind, grant)).map((grant) => grant.version));
        // 이전 앱은 탈퇴 전 서명을 해석하지 못합니다. 기존에 건넨 열쇠를 그 요청으로 지우지 않습니다.
        for (const v of b.broken) {
          if (!protectedVersions.has(v) && (kind === 'space' ? q.dropSpaceKey : q.dropRoomKey).run(targetId, v, user.id).changes) dropped = true;
          // 자기 몫이 없으면 공개 채널의 줄이 열리지 않은 것이에요. 지우지는 않아요: 그 줄로 이미 연 사람이 있고, 떠난 사람이 알던 번호인지도 이 줄로 알아요. 구성원의 앱이 다시 잠가 바꿔요.
          // 한 사람의 말은 번호마다 한 번만 들어요(고친 줄을 되풀이해 망가뜨리지 못하게). 알린 사람은 그 번호를 채우지 못해요(keys/open).
          if (kind === 'room' && !keys.some((k) => k.version === v) && openable(q.room.get(targetId)) && q.openKeyAt.get(targetId, v) && q.sayOpen.run(targetId, v, user.id, 'bad').changes) q.spoilOpenKey.run(targetId, v);
        }
      }
      if (kind === 'room' && typeof b.unopened === 'boolean') noteUnopened(targetId, user, b.unopened);
      const missing = missingVersions(kind, targetId, user.id);
      if (!missing.length) {
        q.dropKeyRequest.run(kind, targetId, user.id);
        return { pending: false, missing, review: false };
      }
      // 이미 받은 열쇠나 확인된 기본 공간 가입 증명이 없으면 검토 대기로 표시합니다.
      const held = (kind === 'space' ? q.spaceKeysOf.all(targetId, user.id) : q.roomKeysOf.all(targetId, user.id)).length;
      const refused = keyRestore.refusal(user), closed = !!refused && missing.some((v) => refused(kind, targetId, v));
      const automatic = held || (kind === 'room' && openable(q.room.get(targetId))) || (kind === 'space' && verifiedSignupGrant(targetId, user)) || !!keyRestore.here(kind, targetId, user) || !!waitingUse(kind, targetId, user.id);
      const added = !!q.addKeyRequest.run(kind, targetId, user.id, automatic ? 0 : 1, now()).changes;
      const waits = !!q.myKeyRequests.all(user.id).find((r) => r.kind === kind && r.target_id === targetId)?.review; // 화면에 물었는지(구성원에게도 보이는 값)
      const review = closed || kind === 'room' && passedByAll(targetId, user) || waits;
      const asks = refused ? missing.filter((v) => !refused(kind, targetId, v)) : missing;
      if (asks.length) tellRequest(kind, targetId, user, asks, waits, added || dropped);
      return { pending: true, missing, review };
    }),
    // 열쇠 요청에 "사람의 확인을 기다리는 중" 표시 남기기: 열쇠를 가진 구성원의 앱이 이 요청을 자동으로 건네지 않고 화면에 물었을 때 알립니다.
    // 요청한 사람의 화면이 "○○ 님이 확인하면 돌아와요"로 안내하는 데만 씁니다.
    // passed(방만): 그 사람의 바뀐 열쇠를 받아들이지 않아 묻지도 건네지도 않고 지나갔다는 알림(사람에게는 보이지 않음). 가진 구성원이 모두 그러면 저절로
    // 열릴 길이 없으니, 요청한 사람의 화면이 [본인 확인하기]를 보입니다(passedByAll).
    R('POST', '/api/keys/requests/review', (req, b) => {
      const user = auth(req);
      const kind = b.kind === 'space' ? 'space' : b.kind === 'room' ? 'room' : null;
      const targetId = Number(b.targetId);
      const userId = Number(b.userId);
      if (!kind || !Number.isInteger(targetId) || !keyMember(kind, targetId, user.id)) throw new HttpError(404, 'no_key_target', 'errors.no_key_target');
      if (b.passed === true) {
        const who = kind === 'room' && Number.isInteger(userId) && keyMember('room', targetId, userId) && q.userById.get(userId);
        if (who && unverified(who)) {
          const key = passKey(targetId, who);
          const set = passed.get(key) || new Set(), was = set.told && passedByAll(targetId, who);
          passed.set(key, set.add(user.id));
          set.told = passedByAll(targetId, who);
          if (set.told && !was) keysChanged([userId], kind, targetId); // 모두 지나간 것이 된 때 한 번만(앱은 되풀이해 알려요)
        }
        return { ok: true };
      }
      if (Number.isInteger(userId) && q.reviewKeyRequest.run(kind, targetId, userId).changes) keysChanged([userId], kind, targetId);
      return { ok: true };
    }),
    // 열쇠 건네주기: 열쇠를 가진 구성원의 앱이, 받지 못한 구성원의 공개 열쇠로 잠가 서명해 올립니다(요청이 없어도 올릴 수 있음).
    R('POST', '/api/keys/grants', (req, b) => {
      const user = auth(req);
      const kind = b.kind === 'space' ? 'space' : b.kind === 'room' ? 'room' : null;
      const targetId = Number(b.targetId);
      const userId = Number(b.userId);
      if (!kind || !Number.isInteger(targetId) || !keyMember(kind, targetId, user.id)) throw new HttpError(404, 'no_key_target', 'errors.no_key_target');
      if (!Number.isInteger(userId) || userId === user.id || !keyMember(kind, targetId, userId)) throw new HttpError(400, 'bad_key_target', 'errors.bad_key_target');
      const keys = keyList(b.keys, 'version');
      if (!keys.length) throw badKeys();
      return { added: storeUserKeys(kind, targetId, q.userById.get(userId), keys, user), missing: missingVersions(kind, targetId, userId) };
    }),
    // 열쇠 기억 맡기기: 앱이 다른 사람의 열쇠를 처음 본 값 등을 내 열쇠로 잠가 올립니다(서버는 풀 수 없음). 어느 Mac 에서든 같은 기억을 씁니다.
    // base 는 앱이 읽었던 순서 번호입니다. 그사이 다른 Mac 이 먼저 고쳤으면 409 와 함께 지금 값을 돌려주고, 앱이 합쳐서 다시 올립니다.
    R('POST', '/api/keys/trust', (req, b) => {
      const user = auth(req);
      if (typeof b.blob !== 'string' || b.blob.length > TRUST_MAX || !TRUST_RE.test(b.blob) || !Number.isInteger(b.base) || b.base < 0) throw badKeys('errors.bad_keys');
      const cur = q.trust.get(user.id);
      const conflict = () => new HttpError(409, 'trust_conflict', 'errors.trust_conflict', { trust: q.trust.get(user.id) ? { version: q.trust.get(user.id).version, blob: q.trust.get(user.id).blob } : null });
      if (!cur) {
        if (b.base !== 0) throw conflict();
        q.insertTrust.run(user.id, 1, b.blob, now());
        return { version: 1 };
      }
      if (b.base !== cur.version || !q.updateTrust.run(cur.version + 1, b.blob, now(), user.id, cur.version).changes) throw conflict();
      return { version: cur.version + 1 };
    }),
    // 미리 기억한 사람의 지문 기록 맡기기(설계 H6 T2). 열쇠 기억(/api/keys/trust)과 같은 규칙이에요: 앱이 내 열쇠로 잠가 올리고(서버는 풀 수 없음),
    // base 는 앱이 읽었던 순서 번호이고, 그사이 다른 기기가 먼저 고쳤으면 409 와 함께 지금 값을 돌려줘요.
    R('POST', '/api/keys/pins', (req, b) => {
      const user = auth(req);
      if (typeof b.blob !== 'string' || b.blob.length > PINS_MAX || !TRUST_RE.test(b.blob) || !Number.isInteger(b.base) || b.base < 0) throw badKeys('errors.bad_keys');
      const read = () => { const cur = q.keyPins.get(user.id); return cur ? { version: cur.version, blob: cur.blob } : null; };
      const cur = q.keyPins.get(user.id);
      const conflict = () => new HttpError(409, 'pins_conflict', 'errors.trust_conflict', { pins: read() });
      if (!cur) {
        if (b.base !== 0) throw conflict();
        q.insertKeyPins.run(user.id, 1, b.blob, now());
        return { version: 1 };
      }
      if (b.base !== cur.version || !q.updateKeyPins.run(cur.version + 1, b.blob, now(), user.id, cur.version).changes) throw conflict();
      return { version: cur.version + 1 };
    }),
    // 공간 열쇠를 받을 사람들(쓸 수 있는 구성원)과 각자 받은 번호. 새 열쇠를 만들어 잠글 때 씁니다.
    // evidence=1 이면 각자가 받은 열쇠 줄(누가 건넸는지와 그 서명)도 줍니다. 앱이 "이 사람은 내가 아는 구성원에게서 열쇠를 받은 사람"인지 확인합니다.
    R('GET', '/api/spaces/(\\d+)/keys/members', (req, b, [id], url) => {
      const user = auth(req);
      const s = requireSpace(Number(id), user.id);
      const evidence = url.searchParams.get('evidence') === '1';
      // 볼 수 없는 사람은 이름을 비웁니다(열쇠를 잠그는 데는 공개 열쇠만 씀).
      const seen = s.is_default ? visibleSet(user) : null, stale = spaceStale(s), keys = keysHeld('space', s.id);
      const making = (!s.key_version || stale) && (!!s.is_default || isOrgHome(s)); // 새 번호를 만들 때이고, 저절로 들어가는 곳
      return {
        spaceId: s.id, version: s.key_version, stale,
        // heldByOthers: 나 말고 이 공간의 열쇠 줄을 가진 사람이 있는지(중지됐거나 빠진 사람 포함). 열쇠가 하나도 없는 앱은 이것이 참이면 새 열쇠를 스스로 만들지 않습니다.
        heldByOthers: !!db.prepare('SELECT 1 AS x FROM space_keys WHERE space_id = ? AND user_id != ? LIMIT 1').get(s.id, user.id),
        // signupGrant: 가입이 확인됐고 지금 번호를 받지 못한 사람(요청에 붙는 표시와 같음). 새 번호를 만드는 앱이 요청을 기다리지 않고 함께 잠가요: 사람마다 요청하면 큰 회사에서 요청이 몰려요.
        //   새 번호를 만들 때만 실어요: 그 밖에는 쓰는 앱이 없고, 임시 비밀번호를 받은 동료를 짐작할 수 있어요
        members: keyKin(url, spacePeople(s.id), (u) => u.id, keys.givers).map((u) => {
          const has = keys.of(u.id), rows = evidence ? keys.last(u.id) : [];
          return { ...(making && !has.includes(s.key_version) && verifiedSignupGrant(s.id, u) ? { signupGrant: true } : {}), userId: u.id, name: !seen || seen.has(u.id) ? u.name : '', publicKey: u.public_key, signPublicKey: u.sign_public_key, ...replacementOf(u), ...keyRestore.out(u), ...restoreHere('space', s.id, u), has, ...(evidence ? { rows: rows.map(keyOut), ...heldOut(rows, s.key_version, 'space', s.id) } : {}) };
        }),
      };
    }),
    // 새 공간 열쇠 올리기(처음 만들기, 또는 구성원이 빠진 뒤 바꾸기). 구성원마다 그 사람의 공개 열쇠로 잠가 서명한 것을 올립니다.
    // 빠뜨린 구성원은 나중에 열쇠 요청으로 받습니다. 올리는 사람 자신의 것은 꼭 들어 있어야 합니다(아무도 못 푸는 열쇠가 생기지 않게).
    R('POST', '/api/spaces/(\\d+)/keys', (req, b, [id]) => {
      const user = auth(req);
      const s = requireSpace(Number(id), user.id);
      const cur = s.key_version;
      requireNextVersion(b.version, cur, spaceStale(s));
      const keys = keyList(b.keys, 'userId');
      if (!keys.some((k) => k.userId === user.id)) throw badKeys('errors.bad_keys_5');
      if (keys.some((k) => !q.spaceMemberRow.get(s.id, k.userId))) throw new HttpError(400, 'bad_key_target', 'errors.bad_key_target');
      for (const k of keys) requireGrantSigned('space', s.id, cur + 1, k, q.userById.get(k.userId), user);
      const at = now();
      tx(() => {
        for (const k of keys) {
          if (withheld('space', s.id, cur + 1, k, user)) continue;
          q.insertSpaceKey.run(s.id, cur + 1, k.userId, k.wrapped, user.id, k.sig, k.prev, k.proof, at);
        }
        putHeld('space', s.id, cur + 1, user, b.held);
        q.setSpaceKeyVersion.run(cur + 1, s.id);
        if (s.is_default || isOrgHome(s)) for (const k of keys) settleSignupGrant(q.userById.get(k.userId), at);
      });
      keysChanged(spaceIds(s.id), 'space', s.id);
      return { version: cur + 1 };
    }),
    // 방 열쇠를 받을 사람들(쓸 수 있는 참여자)과 각자 받은 번호, 그리고 그 방이 속한 공간의 지금 열쇠 번호
    R('GET', '/api/rooms/(\\d+)/keys/members', (req, b, [id], url) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      const space = q.space.get(room.space_id);
      const evidence = url.searchParams.get('evidence') === '1', keys = keysHeld('room', roomId);
      return {
        roomId, spaceId: room.space_id, visibility: 'private', version: room.key_version, stale: roomStaleShown(room), // 열쇠 구조(늘 구성원마다). 위 keysFor 와 같음
        ...(openable(room) && !unverified(user) ? { open: true } : {}), // 새 번호에 공개 줄(shared)도 함께 올리는 채널
        spaceKeyVersion: space.key_version, spaceStale: spaceStale(space),
        heldByOthers: roomHeldByOthers(roomId, user.id),
        members: keyKin(url, q.members.all(roomId).filter((m) => m.user_status === 'active' && inSpace(room.space_id, m.user_id)), (m) => m.user_id, keys.givers)
          // name: 앱이 본문의 @이름 으로 부른 사람을 고를 때 씁니다(서버는 본문을 읽지 않습니다).
          .map((m) => {
            const u = q.userById.get(m.user_id);
            const rows = evidence ? keys.last(m.user_id) : [];
            return { userId: m.user_id, name: nameAt(companyRoom(roomId), m.user_id, m.name), publicKey: u.public_key, signPublicKey: u.sign_public_key, ...replacementOf(u), ...keyRestore.out(u), ...restoreHere('room', roomId, u), has: keys.of(m.user_id), ...(evidence ? { rows: rows.map(keyOut), ...heldOut(rows, room.key_version, 'room', roomId) } : {}) };
          }),
      };
    }),
    // 내가 가진 지금 번호의 내 줄에 확인값(held)을 붙입니다(하나, 또는 list 로 100개까지). 그 번호의 열쇠를 안다는 값이라 내 줄에만 적습니다. 묶음에서는 그사이 나갔거나
    // 번호가 바뀐 곳을 건너뜁니다(다음에 맞출 때 다시 올림).
    R('POST', '/api/keys/held', (req, b) => {
      const user = auth(req), one = b.list === undefined, list = one ? [b] : b.list;
      if (!Array.isArray(list) || list.length > MAX_HELD_ROWS || list.some((k) => typeof k?.held !== 'string' || !PROOF_RE.test(k.held))) throw badKeys();
      tx(() => {
        for (const k of list) {
          const kind = k.kind === 'space' ? 'space' : 'room', id = Number(k.targetId);
          if (one) { if (kind === 'space') requireSpace(id, user.id); else requireMember(visibleRoom(id, user.id).id, user.id); }
          else if (!Number.isInteger(id) || !keyMember(kind, id, user.id)) continue;
          if (k.version === (kind === 'space' ? spaceKeyVersion(id) : roomKeyVersion(id))) putHeld(kind, id, k.version, user, k.held);
          else if (one) throw badKeys();
        }
      });
      return { ok: true };
    }),
    // 새 방 열쇠 올리기(처음 만들기, 또는 구성원이 빠진 뒤 바꾸기). 줄마다 올리는 사람의 서명이 있어야 합니다.
    // 모든 방이 같습니다: keys 에 구성원마다 그 사람의 공개 열쇠로 잠근 것을 올립니다(올리는 사람 것은 꼭).
    // 공개 채널은 워크스페이스 열쇠로 잠근 한 줄(shared)을 함께 올려, 그 뒤에 들어온 사람도 아무도 없이 엽니다. 싣지 않아도(옛 앱) 받고, 다른 앱이 나중에 채웁니다(keys/open).
    // 비공개 채널·1:1 대화의 shared 와 예전 공개 방의 history 는 받지 않습니다.
    R('POST', '/api/rooms/(\\d+)/keys', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      const cur = room.key_version;
      requireNextVersion(b.version, cur, roomStale(room) || roomLeaked(room));
      const at = now();
      if (b.history || (b.shared && !openable(room))) throw badKeys('errors.bad_keys_6');
      const keys = keyList(b.keys, 'userId');
      if (!keys.some((k) => k.userId === user.id)) throw badKeys('errors.bad_keys_5');
      if (keys.some((k) => !stillIn(roomId, k.userId))) throw new HttpError(400, 'bad_key_target', 'errors.bad_key_target');
      for (const k of keys) requireGrantSigned('room', roomId, cur + 1, k, q.userById.get(k.userId), user);
      const open = b.shared ? keyEntry(b.shared) : null;
      if (open) requireOpenKey(room, cur + 1, open, user);
      // 앞 번호가 있는 방의 새 번호는 앞 번호와 이어져야 합니다: 올리는 사람이 받은(또는 공간 열쇠로 잠겨 있는) 앞 번호를 prev 로 가리키고 그 증거(proof)를 실어야 합니다.
      // 서버는 열쇠를 몰라 증거 자체는 확인하지 못하지만(받는 앱이 확인), 앞 번호의 줄이 하나도 없는 사람이 번호만 올려 방을 막는 것은 여기서 막습니다.
      // 예외: 이 방의 열쇠 줄을 가진 다른 사람이 아무도 없을 때(혼자만 있던 방에서 비밀번호를 재설정함)는 이을 앞 번호가 없으므로 prev 0 을 받습니다.
      if (cur > 0) {
        const linked = (k) => (k.prev > 0
          ? !!q.roomKeyRow.get(roomId, k.prev, user.id) // 내 몫의 줄이거나 공간 열쇠로 잠긴 줄(받는 사람 0)
          : !roomHeldByOthers(roomId, user.id));
        if (!keys.every(linked) || (open && !linked(open))) throw badKeys('errors.bad_keys_7');
      }
      tx(() => {
        for (const k of keys) if (!withheld('room', roomId, cur + 1, k, user)) q.insertRoomKey.run(roomId, cur + 1, k.userId, null, k.wrapped, user.id, k.sig, k.prev, k.proof, at);
        putHeld('room', roomId, cur + 1, user, b.held);
        if (open) putOpenKey(roomId, cur + 1, open, user);
        q.setRoomKeyVersion.run(cur + 1, roomId);
      });
      roomWoken.delete(roomId);
      keysChanged(audience(roomId), 'room', roomId);
      return { version: cur + 1 };
    }),
    // 공개 채널에 빠진 공개 줄 채우기: 구성원의 앱이 가진 번호를 워크스페이스 열쇠로 잠가 올립니다(이미 있던 공개 채널, 옛 앱이 만든 번호, 올린 사람이 떠난 줄).
    // 비공개로 바뀐 채널도 공개였던 번호의 줄은 다시 잠글 수 있습니다(그때 들어온 사람이 계속 열게). 쓸 수 있는 줄이 이미 있는 번호는 바꾸지 않습니다. added 는 이번에 채운 수입니다.
    // 공개 줄을 가짜로 바꿔 새로 온 사람을 막지 못하게: 안 열린다고 알린 사람은 그 번호를 채우지 못하고, 그 줄은 자기 몫을 받은 사람만 채웁니다.
    // differs: 이미 있는 줄이 내 열쇠와 다르다는 뜻입니다. 자기 몫을 받은 사람이 남의 줄을 번호마다 한 번만 바꿀 수 있어, 번갈아 바꾸는 다툼은 끝납니다.
    R('POST', '/api/rooms/(\\d+)/keys/open', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      const fixed = [];
      const keys = keyList(b.keys, 'version').filter((k) => {
        const had = q.openKeyAt.get(roomId, k.version), said = q.openSay.get(roomId, k.version, user.id)?.how, own = !!q.roomKeyOwn.get(roomId, k.version, user.id);
        if (said === 'bad') return false;
        if (!had) return true;
        if (!openUsable(had, room.space_id)) return !had.bad || own;
        if (b.differs !== true || said || !own || had.created_by === user.id || !openable(room)) return false;
        fixed.push(k.version);
        return true;
      });
      for (const k of keys) {
        // 그사이 비공개로 바뀌었으면 앱이 다시 읽어요. 비공개 채널은 공개였던 번호의 줄을 다시 잠그는 것만 받아요.
        if (unverified(user) || !(openable(room) || q.openKeyAt.get(roomId, k.version))) throw new HttpError(409, 'key_conflict', 'errors.key_conflict');
        if (k.version > room.key_version) throw badKeys('errors.bad_keys_3');
        if (!q.roomKeyRow.get(roomId, k.version, user.id)) throw badKeys('errors.bad_keys_4');
        requireOpenKey(room, k.version, k, user);
      }
      tx(() => { for (const k of keys) putOpenKey(roomId, k.version, k, user); for (const v of fixed) q.sayOpen.run(roomId, v, user.id, 'fix'); });
      if (keys.length) settleRoomRequests(roomId);
      if (fixed.length) keysChanged(audience(roomId), 'room', roomId); // 가짜 줄을 보고 기다리던 앱이 다시 읽게
      return { added: keys.length };
    }),

    R('GET', '/api/rooms', (req, b, p, url) => {
      const user = auth(req);
      const sp = url.searchParams;
      const archived = sp.get('archived') === '1';
      let out;
      // 새 매개변수(limit·cursor·counts·ids)가 없으면 예전과 같은 응답이에요(옛 앱).
      if (sp.has('ids')) {
        if (sp.has('limit') || sp.has('cursor') || sp.has('counts')) throw new HttpError(400, 'bad_page', 'errors.bad_page_5');
        out = { rooms: roomsByIds(user, sp.get('ids')) };
      } else if (sp.has('limit') || sp.has('cursor') || sp.has('counts')) {
        // 배지는 보관하지 않은 목록으로만 세요. 보관함에 counts 를 달면 400 이에요(조용히 무시하면 앱이 빈 배지로 잘못 알아요).
        if (archived && sp.has('counts')) throw new HttpError(400, 'bad_page', 'errors.bad_page_5');
        const limit = readLimit(sp, { def: ROOM_PAGE_DEFAULT, max: ROOM_PAGE_MAX });
        const cursor = sp.get('cursor');
        out = roomsPage(user, { archived, limit, cursor, counts: sp.get('counts') === '1' && !cursor });
      } else out = { rooms: roomsFor(user, archived, { dmSpaces: sp.get('dmSpaces') === '1' }) }; // dmSpaces=1: 쪽으로 받지 않는 앱도 dm.spaceIds 를(설계 H2)
      if (user.is_admin) out.pendingUsers = q.pendingUsers.get().n; // 관리자에게 승인 대기 수를 함께 알려 줍니다.
      return out;
    }),
    R('POST', '/api/rooms', T((req, b) => {
      const user = auth(req);
      hit(`room:${user.id}`, LIM.roomsPerMinute, 'errors.too_fast_13', undefined, { roomsPerMinute: LIM.roomsPerMinute });
      const title = clean(b.title, LIMITS.title);
      if (!title) throw new HttpError(400, 'bad_title', 'errors.bad_title');
      const kind = b.kind === 'feature' ? 'feature' : 'discussion';
      // 공개 범위: 'private'(기본, 초대받은 사람만) 또는 'public'(같은 워크스페이스 구성원이 찾아 스스로 들어옴). 열쇠는 어느 쪽이든 구성원마다 잠급니다.
      const visibility = roomVisibility(b.visibility, 'private');
      // 방은 공간 하나에 속합니다. 공간을 주지 않으면(예전 앱) 전체 공간에 만듭니다.
      // 공간을 줬는데 숫자가 아니거나, 없거나 내가 구성원이 아닌 공간이면 거절합니다(조용히 전체 공간에 만들지 않음).
      let space;
      if (b.spaceId === undefined || b.spaceId === null) space = requireSpace(startSpaceOf(user), user.id);
      else {
        const sid = typeof b.spaceId === 'number' || (typeof b.spaceId === 'string' && /^\d+$/.test(b.spaceId)) ? Number(b.spaceId) : NaN;
        const found = Number.isInteger(sid) && sid > 0 ? q.space.get(sid) : null;
        if (!found || found.deleted_at || !inSpace(found.id, user.id)) throw new HttpError(400, 'bad_space', 'errors.bad_space');
        space = found;
      }
      // 진행 단계: 주지 않으면 이 공간의 기본값. 준 것은 검사하고 id 는 서버가 새로 붙입니다.
      let stages;
      try { stages = normalizeStages(b.stages === undefined || b.stages === null ? spaceDefaultStages(space) : b.stages); } catch (e) { if (e instanceof StagesError) throw new HttpError(400, e.code, e.key || e.message, undefined, e.params); throw e; }
      const t = now();
      // 작업 흐름: 새로 만드는 기능 개발 방은 켠 채로 만듭니다(만들 때 끌 수 있음). 이미 있던 방은 꺼져 있습니다.
      if (b.flow !== undefined && typeof b.flow !== 'boolean') throw new HttpError(400, 'bad_flow', 'errors.bad_flow_2');
      const res = q.insertRoomIn.run(title, clean(b.description, LIMITS.desc), kind, visibility, kind === 'feature' ? stages[0].id : null, JSON.stringify(stages), user.id, t, t, space.id, kind === 'feature' && b.flow !== false ? 1 : 0, t);
      const roomId = Number(res.lastInsertRowid);
      // 만든 사람은 이 방의 AI를 정한 것으로 둡니다. 기본 AI를 아직 고르지 않은 앱은 chosen: false 를 보내, 고른 뒤 방을 열 때 맞출 수 있게 합니다.
      setMember(roomId, user.id, cleanRole(b.role), aiOk(aiValue(b.ai)) ? aiValue(b.ai) : 'none', 0, t, 0, b.chosen !== false);
      // 새 대화를 만든 사람의 봇 플랫폼은 기본 플랫폼으로 시작해요(기본 따르기). 앱이 pinned: true 로 보내면 고정해요.
      if (b.pinned === true) q.setAiPinned.run(1, roomId, user.id);
      const invites = Array.isArray(b.invite) ? b.invite.slice(0, 50) : [];
      const seen = invites.length ? visibleSet(user) : null;
      for (const inv of invites) {
        const u = q.userById.get(Number(inv.userId));
        if (u && u.status === 'active' && u.id !== user.id && inSpace(space.id, u.id) && seen.has(u.id)) { // 같은 공간 구성원 가운데 내가 볼 수 있는 사람만 초대됩니다.
          setMember(roomId, u.id, cleanRole(inv.role), 'none', 0, t);
          notifyUser(u.id, 'invited', { roomId, roomTitle: title, from: nameInRoom(roomId, user) });
        }
      }
      for (const id of audience(roomId)) sendTo(id, { type: 'rooms.changed' });
      return roomSnapshot(roomId, user.id);
    })),
    R('GET', '/api/rooms/(\\d+)', (req, b, [id], url) => {
      const user = auth(req);
      const roomId = Number(id);
      const before = Number(url.searchParams.get('before')) || null;
      // after=0 은 "처음부터"입니다(한 번도 읽지 않은 방의 안 읽은 구간을 읽을 때 씁니다).
      const afterRaw = url.searchParams.get('after');
      const after = afterRaw !== null && afterRaw !== '' && Number.isFinite(Number(afterRaw)) && Number(afterRaw) >= 0 ? Number(afterRaw) : null;
      // limit: 한 쪽의 글 수(1~120, 없으면 120). 범위 밖의 값은 400 으로 돌려보냅니다.
      const limitRaw = url.searchParams.get('limit');
      const limit = limitRaw === null ? null : Number(limitRaw);
      if (limit !== null && !(Number.isInteger(limit) && limit >= 1 && limit <= PAGE)) throw new HttpError(400, 'bad_limit', 'errors.bad_limit', undefined, { page: PAGE });
      // readableBy: 봇 주인의 Mac 이 남이 부른 호출의 맥락을 모을 때, 부른 사람도 읽을 수 있는 글만 받아요.
      // 그 사람도 이 대화의 구성원이어야 하고, 두 사람의 시작점 가운데 늦은 쪽부터 줘요(들어오기 전 글·그 앞 원글의 스레드는 빠짐). 메시지만 돌려줘요.
      const readerRaw = url.searchParams.get('readableBy');
      if (readerRaw !== null) {
        visibleRoom(roomId, user.id);
        const around = Number(url.searchParams.get('around')) || null;
        return messageWindow(roomId, { before, after, around, limit }, user.id, readerFloor(roomId, readerRaw));
      }
      // 앞·뒤 쪽을 더 읽을 때는 메시지만 돌려줍니다(참여자·산출물은 다시 보내지 않음).
      if (before || after !== null) {
        visibleRoom(roomId, user.id);
        return messageWindow(roomId, { before, after, limit }, user.id);
      }
      return roomSnapshot(roomId, user.id, { around: Number(url.searchParams.get('around')) || null, latest: url.searchParams.get('latest') === '1', limit, dmSpaces: url.searchParams.get('dmSpaces') === '1', lite: url.searchParams.get('members') === 'lite' });
    }),
    R('GET', '/api/rooms/(\\d+)/members', (req, b, [id], url) => {
      const user = auth(req);
      return roomMembersPage(visibleRoom(Number(id), user.id), user, url.searchParams);
    }),
    R('PATCH', '/api/rooms/(\\d+)', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireNotDm(room, 'errors.dm_room');
      const title = b.title !== undefined ? clean(b.title, LIMITS.title) : room.title;
      if (!title) throw new HttpError(400, 'bad_title', 'errors.bad_title');
      const kind = ['feature', 'discussion'].includes(b.kind) ? b.kind : room.kind;
      // 진행 단계 목록과 현재 단계: 목록은 검사해서 통째로 바꾸고, 현재 단계는 (바뀐) 목록 안의 id 여야 합니다.
      const oldStages = configuredStages(room);
      const oldOwnerId = assignmentOf(roomId)?.ownerId ?? null; // 단계를 바꾸면 지워지므로 미리 읽어 둬요(단계 이동 안내 줄에 적음)
      let stages = oldStages;
      let gone = new Map(); // 없어지는 단계 → 그 단계의 할 일(과 지금 단계)이 옮겨 갈 남은 단계
      if (b.stages !== undefined) {
        if (b.stagesReplace !== undefined && typeof b.stagesReplace !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
        try { stages = normalizeStages(b.stages, oldStages, { given: (id) => !q.stageElsewhere.get(roomId, `"${id}"`) }); } catch (e) { if (e instanceof StagesError) throw new HttpError(400, e.code, e.key || e.message, undefined, e.params); throw e; }
        // 앱은 고칠 때 보고 있던 목록(expectedStages)을 함께 보내요. 그사이 다른 사람이 바꿨으면 덮어쓰지 않고 지금 목록을 돌려줘요.
        const current = { stage: room.stage, stages: stagesOf(room) };
        if (b.expectedStages !== undefined && (!Array.isArray(b.expectedStages) || stagesStale(oldStages, b.expectedStages, stages))) throw new HttpError(409, 'stages_changed', 'errors.stages_changed', current);
        gone = removedStageTargets(oldStages, stages);
        // 할 일이 있는 단계는 삭제할 수 없어요(D-19·D-25). 옛 앱이 보낸 목록도 같아요(할 일이 사라지거나 말없이 옮겨지지 않게).
        // 단계 묶음을 통째로 바꾸는 요청(stagesReplace, 앱이 한 번 물은 뒤에 보냄)만 할 일을 앞 단계로 옮기며 없앨 수 있어요. '안 함'으로 둔 것은 막지 않고 함께 옮겨요.
        const busy = b.stagesReplace === true ? [] : [...gone.keys()].filter((id) => q.stageTasks.get(roomId, id).n > 0);
        if (busy.length) throw new HttpError(409, 'stage_has_tasks', 'errors.stage_has_tasks', { ...current, busy });
      }
      let stage = room.stage;
      if (b.stage !== undefined && b.stage !== null) {
        if (typeof b.stage !== 'string' || !stages.some((s) => s.id === b.stage)) throw new HttpError(400, 'bad_stage', 'errors.bad_stage');
        stage = b.stage;
      }
      // 현재 단계를 목록에서 지우면 할 일과 같은 곳(앞 단계, 없으면 첫 단계)으로 옮깁니다.
      if (stage && !(b.stage !== undefined && b.stage !== null)) stage = gone.get(stage) || stage;
      // 종류를 바꾸면 단계 표시도 맞춥니다(기능 개발은 단계가 있고, 자유 논의는 없음). 할 일은 그대로 두고, 다시 돌아오면 떠난 단계에서 이어 갑니다.
      const left = gone.get(room.stage_left) || (stages.some((s) => s.id === room.stage_left) ? room.stage_left : null);
      if (kind !== room.kind) stage = kind === 'feature' ? (stage || left || stages[0].id) : null;
      const resumed = kind === 'feature' && kind !== room.kind && !!left && stage === left;
      // 공개 범위: 방을 만든 사람과 공간·서버 관리자만 바꿉니다(canEditContext 와 같은 사람, 2026-12-13 소유자 결정). 바꾼 사실은 방에 한 줄 남깁니다.
      const visibility = roomVisibility(b.visibility, room.visibility);
      if (visibility !== room.visibility && !canEditContext(room, user)) throw new HttpError(403, 'not_owner', 'errors.not_owner_2');
      const archived = b.archived !== undefined ? (b.archived ? 1 : 0) : room.archived;
      // 방을 만든 사람이 공간에서 빠졌으면, 그 공간의 관리자도 보관을 바꿀 수 있습니다(canArchive).
      if (archived !== room.archived && !canArchive(room, user)) {
        throw new HttpError(403, 'not_owner', 'errors.not_owner');
      }
      if (room.archived && archived && (b.title !== undefined || b.description !== undefined || b.visibility !== undefined || b.stage !== undefined || b.stages !== undefined || b.kind !== undefined || b.aiGuide !== undefined || b.link !== undefined || b.questionContext !== undefined || b.historyVisible !== undefined)) requireWritable(roomId);
      // 질문 조사 때 방의 최근 대화 참고: 방을 만든 사람과 공간·서버 관리자만 켜고 끕니다(AI 지침보다 좁게: 다른 사람의 글이 AI 서비스로 가는 설정이라).
      let questionContext = null;
      if (b.questionContext !== undefined) {
        if (typeof b.questionContext !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
        if (!canEditContext(room, user)) throw new HttpError(403, 'not_owner', 'errors.not_owner_2');
        if (b.questionContext && !questionContextAllowed()) throw new HttpError(403, 'disabled', 'errors.disabled_2');
        if (b.questionContext !== !!room.question_context) questionContext = b.questionContext;
      }
      // 새 구성원에게 이전 대화 보이기: 최근 대화 참고와 같은 사람(방을 만든 사람과 공간·서버 관리자)이 바꿉니다. 1:1 대화에는 없습니다.
      // 바꾼 뒤에 들어오는 사람에게만 작용합니다(이미 들어온 사람의 시작점은 그대로).
      // 봇끼리 서로 부르기는 늘 켜져 있어요(2026-12-15 결정). 옛 앱이 보내는 botChain 은 모양만 보고 바꾸지 않아요(안내 줄도 남기지 않음).
      if (b.botChain !== undefined && typeof b.botChain !== 'boolean') throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      let historyVisible = null;
      if (b.historyVisible !== undefined) {
        if (typeof b.historyVisible !== 'boolean' || isDm(room)) throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
        if (!canEditContext(room, user)) throw new HttpError(403, 'not_owner', 'errors.not_owner_2');
        if (b.historyVisible !== !!room.history_visible) historyVisible = b.historyVisible;
      }
      // 이 방의 AI 지침: 방 구성원과 공간·서버 관리자가 고칩니다. 길면 자르지 않고 돌려보냅니다.
      let guide = null;
      if (b.aiGuide !== undefined) {
        if (!canEditGuide(room, user)) throw new HttpError(403, 'not_owner', 'errors.not_owner_3');
        // 지침은 앱이 방 열쇠로 잠가 올립니다(글자 수는 앱이 확인). 빈 값은 지우기입니다.
        const text = b.aiGuide === null || b.aiGuide === '' ? '' : sealedValue(b.aiGuide, SEALED_GUIDE_MAX);
        if (text) currentKey(roomId, b.aiGuideKey);
        if (text !== (room.ai_guide || '')) guide = text;
      }
      // 이 방의 참고 링크: AI 지침과 같은 사람이 고치고, 앱이 방 열쇠로 잠가 올립니다(주소 검사는 앱이 함). 빈 값은 지우기입니다.
      let link = null;
      if (b.link !== undefined) {
        if (!canEditGuide(room, user)) throw new HttpError(403, 'not_owner', 'errors.not_owner_4');
        const text = b.link === null || b.link === '' ? '' : sealedValue(b.link, SEALED_SMALL_MAX);
        if (text) currentKey(roomId, b.linkKey);
        if (text !== (room.link || '')) link = text;
      }
      // 작업 흐름 켜고 끄기: 방 구성원이면 누구나. 기능 개발 방에서만 켭니다. 자유 논의에서 돌아오면 끄기 전 값(flow_left)으로, 함께 보낸 값이 있으면 그 값으로.
      if (b.flow !== undefined && typeof b.flow !== 'boolean') throw new HttpError(400, 'bad_flow', 'errors.bad_flow_2');
      const flow = b.flow !== undefined ? (b.flow && kind === 'feature' ? 1 : 0) : kind === 'feature' ? (room.kind === 'feature' ? room.flow : room.flow_left ?? 0) : 0;
      if (flow !== room.flow && room.archived && archived) requireWritable(roomId);
      const description = b.description !== undefined ? clean(b.description, LIMITS.desc) : room.description;
      // 바뀌는 값이 없으면(다른 기기에서 같은 보관 요청을 다시 보냄 등) 갱신 시각을 그대로 둡니다(보관함 순서가 이유 없이 올라가지 않게).
      const roomChanged = title !== room.title || description !== room.description || kind !== room.kind || stage !== room.stage
        || JSON.stringify(stages) !== JSON.stringify(oldStages) || Number(archived) !== Number(room.archived); // 예전 방(역할 없는 단계)도 채운 값끼리 견줌
      q.updateRoom.run(title, description, kind, room.visibility, stage, JSON.stringify(stages), archived, roomChanged ? now() : room.updated_at, roomId);
      const stageChanged = kind === 'feature' && !!stage && stage !== room.stage;
      if (flow !== room.flow) {
        q.setFlow.run(flow, now(), roomId);
        // 켜고 끈 사실을 방에 한 줄 남깁니다(서버가 만드는 안내 글: 평문).
        const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, flow ? '작업 흐름을 켰어요.' : '작업 흐름을 껐어요.', 0, JSON.stringify({ event: 'flow', on: !!flow }), now(), null); // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
        broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      }
      // 단계가 바뀌었으면 그 단계에 새로 들어온 것으로 칩니다(응답을 처음부터). 흐름을 켰을 때는 기다리는 시간만 지금부터 다시 셉니다.
      // 자유 논의로 바꿨다 돌아온 것은 떠난 방문을 그대로 이어요(그때 올린 할 일이 이번 방문의 할 일로 남게).
      if (stageChanged && !resumed) q.enterStage.run(now(), roomId);
      else if (resumed || (flow && !room.flow)) q.touchStage.run(now(), roomId);
      const leftNow = kind === 'feature' ? null : room.kind === 'feature' ? room.stage && (gone.get(room.stage) || room.stage) : left;
      const flowLeft = kind === 'feature' ? null : room.kind === 'feature' ? (b.flow === false ? 0 : room.flow) : room.flow_left ?? null;
      if (leftNow !== (room.stage_left ?? null) || flowLeft !== (room.flow_left ?? null)) q.setStageLeft.run(leftNow, flowLeft, roomId);
      // 없어진 단계의 할 일은 남은 단계로 옮겨요(없어진 단계를 가리킨 채 화면에서 사라지지 않게. QA MA4a-02·PA4-02).
      let movedTasks = 0;
      for (const [from, to] of gone) movedTasks += moveStageTasks(roomId, from, to);
      const stagesChanged = JSON.stringify(stages) !== JSON.stringify(oldStages);
      // 자유 논의로 바꿨다 돌아오는 것만으로는 판을 올리지 않아요(확인을 기다리던 제안이 그대로 남게. 꺼진 동안에는 승인할 수 없고, 다른 단계로 돌아오면 단계 방문 번호가 달라요).
      if (guide !== null || link !== null || stagesChanged || (flow !== room.flow && kind === room.kind)) q.bumpPlanRevision.run(roomId);
      if (guide !== null) {
        q.setAiGuide.run(guide, guide ? b.aiGuideKey : 0, guide ? user.id : null, now(), roomId);
        // 바꾼 사실만 방에 한 줄 남깁니다(내용은 방 정보에서 봅니다).
        const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, guide ? '봇 지침을 바꿨어요.' : '봇 지침을 삭제했어요.', 0, JSON.stringify({ event: 'ai_guide', cleared: !guide, ...(guide && !room.ai_guide ? { first: true } : {}) }), now(), null); // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
        broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      }
      if (link !== null) {
        q.setLink.run(link, link ? b.linkKey : 0, link ? user.id : null, now(), roomId);
        const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, link ? (room.link ? '이 채널의 링크를 바꿨어요.' : '이 채널의 링크를 넣었어요.') : '이 채널의 링크를 삭제했어요.', 0, JSON.stringify({ event: 'link', cleared: !link }), now(), null); // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
        broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      }
      // 진행 단계가 바뀌었으면(손으로 고르거나, 지금 단계를 목록에서 지워서) 방에 한 줄 남기고 새 단계의 담당자에게 알립니다.
      if (kind === 'feature' && room.kind === 'feature' && room.stage && stage && stage !== room.stage) {
        const left = oldStages.find((s) => s.id === room.stage) || null;
        stageMoved(roomId, user, left && { ...left, ownerId: oldOwnerId }, stages.find((s) => s.id === stage));
      }
      if (questionContext !== null) {
        q.setQuestionContext.run(questionContext ? 1 : 0, now(), roomId);
        // 켜고 끈 사실을 방의 모두가 보게 한 줄 남깁니다. 예전 앱도 이 문장을 그대로 보여 줍니다.
        const text = questionContext
          ? '질문 조사 때 최근 메시지 참고를 켰어요.' // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
          : '질문 조사 때 최근 메시지 참고를 껐어요.'; // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
        const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, text, 0, JSON.stringify({ event: 'question_context', on: questionContext }), now(), null);
        broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      }
      if (visibility !== room.visibility) {
        q.setVisibility.run(visibility, now(), roomId);
        // 비공개로: 지금 번호는 워크스페이스 구성원이 열 수 있으니 새 번호로 바꾸게 해요. 공개로: 구성원의 앱이 공개 줄을 채우게 알려요.
        if (visibility === 'private') { if (q.openKeyAt.get(roomId, room.key_version)) markRoomStale(roomId); } else keysChanged(audience(roomId), 'room', roomId);
        const text = visibility === 'public'
          ? '이 채널을 공개로 바꿨어요.' // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
          : '이 채널을 비공개로 바꿨어요.'; // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
        const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, text, 0, JSON.stringify({ event: 'visibility', public: visibility === 'public' }), now(), null);
        broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      }
      if (historyVisible !== null) {
        q.setHistoryVisible.run(historyVisible ? 1 : 0, now(), roomId);
        // 바꾼 사실을 방의 모두가 보게 한 줄 남깁니다(서버가 만드는 안내 글: 평문).
        const text = historyVisible
          ? '새 구성원에게 이전 메시지 보이기를 켰어요.' // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
          : '새 구성원에게 이전 메시지 보이기를 껐어요.'; // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
        const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, text, 0, JSON.stringify({ event: 'history_visible', on: historyVisible }), now(), null);
        broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      }
      const out = roomOut(q.room.get(roomId));
      broadcastRoom(roomId, 'room.changed', out);
      if (movedTasks) tasksChanged(roomId);
      // 방 목록은 구성원에게만, 바뀐 한 줄만 보냅니다(보관이 바뀌면 목록을 다시 읽게).
      const row = roomRow(roomId);
      const archiveChanged = archived !== room.archived;
      for (const uid of audience(roomId)) sendTo(uid, archiveChanged ? { type: 'rooms.changed' } : { type: 'rooms.changed', room: row });
      return { room: out, ...(gone.size ? { movedTasks } : {}) };
    })),
    R('POST', '/api/rooms/(\\d+)/join', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = q.room.get(roomId);
      // 스스로 들어갈 수 없습니다. 방 구성원이 초대해야 구성원이 되고, 이 요청은 구성원이 자기 역할·AI 를 정할 때만 씁니다.
      // 없는 방 번호·다른 공간의 방에도 같은 거절을 주어, 구성원이 아닌 사람이 방 번호로 방이 있는지 알 수 없게 합니다.
      const existing = room && inSpace(room.space_id, user.id) ? q.member.get(roomId, user.id) : null;
      if (!existing) throw new HttpError(403, 'invite_only', 'errors.invite_only_2');
      if (room.archived) throw new HttpError(400, 'archived', 'errors.archived_2');
      b.ai = aiValue(b.ai);
      if (!aiOk(b.ai)) throw new HttpError(400, 'bad_ai', 'errors.bad_ai');
      // agent: 흐름에 작업 공간 에이전트로 참여하는지('on'·'off'). 없으면 바꾸지 않습니다(role·ai 와 달리 덮어쓰지 않음).
      if (b.agent !== undefined && b.agent !== 'on' && b.agent !== 'off') throw new HttpError(400, 'bad_agent', 'errors.bad_ai');
      // 시작점(from_id)은 초대받을 때 정해진 그대로입니다(이미 구성원이라 아래 setMember 는 역할·AI 만 바꿉니다).
      const lastId = existing.last_read_id;
      // 방을 처음 열 때의 기본 AI 적용은 다른 창에서 명시 선택이 먼저 끝났을 수 있습니다.
      // 조건부 요청은 최신 DB 줄을 다시 확인해 이미 고른 값은 절대 덮지 않습니다.
      if (b.onlyIfUnchosen === true && (existing.ai_chosen || existing.ai !== 'none')) return roomSnapshot(roomId, user.id);
      const role = b.onlyIfUnchosen === true ? existing.role : cleanRole(b.role);
      // 본인이 역할·AI 를 보냈으므로 "정했음"으로 올립니다(앱이 조용히 기본 AI로 맞추는 요청도 같음). chosen: false 는 기본 AI를 아직 고르지 않은 채 들어가는 앱.
      setMember(roomId, user.id, role, b.ai, lastId, now(), lastId, b.chosen !== false);
      if (b.agent === 'on' || b.agent === 'off') q.setAgent.run(b.agent, roomId, user.id);
      // 봇 플랫폼 고정(docs/features.md "봇"): 기본 플랫폼으로 조용히 맞추는 요청(onlyIfUnchosen)·pinned: false 는 기본 따르기, 그 밖에 사람이 고른 플랫폼은 이 대화에 고정.
      // 역할만 바꾸고 플랫폼은 그대로인 요청은 고정 여부를 바꾸지 않아요.
      if (b.pinned === false || b.onlyIfUnchosen === true) q.setAiPinned.run(0, roomId, user.id);
      else if (b.pinned === true || b.ai !== existing.ai) q.setAiPinned.run(1, roomId, user.id);
      if (role !== existing.role) {
        q.bumpPlanRevision.run(roomId);
        // 역할을 바꾸면, 이전 역할로 남긴 "할 일 없음" 판정은 새 역할의 판단을 막으면 안 됩니다.
        // 같은 단계·사용자 판정만 지우고 다른 구성원의 판정은 유지합니다.
        if (room.kind === 'feature' && room.stage && q.deletePass.run(roomId, room.stage, user.id).changes) passesChanged(roomId);
      }
      // AI 를 새로 켰으면 지금까지의 질문은 맡지 않고, 이후에 오는 질문부터 맡습니다.
      // 나갔다가 다시 들어온 경우도 AI 를 새로 켠 것으로 봅니다(나가기 전 질문을 몰래 다시 조사하지 않게).
      if (b.ai !== 'none' && existing.ai === 'none') q.setAiFrom.run(q.maxMessageId.get(roomId).id, roomId, user.id);
      memberChanged(roomId, user.id);
      return roomSnapshot(roomId, user.id);
    })),
    // 구성원이 없는 방: 혼자 있던 사람이 공간에서 빠지면 방이 보관된 채 남습니다.
    // 방을 만든 사람(공간에 다시 들어온 경우)과 서버 관리자, 회사 것이 아닌 공간의 관리자가, 그 공간의 구성원일 때만 목록을 보고 다시 열 수 있습니다.
    R('GET', '/api/spaces/(\\d+)/orphan-rooms', (req, b, [id]) => {
      const user = auth(req);
      const s = q.space.get(Number(id));
      if (!s || s.deleted_at || (!inSpace(s.id, user.id) && !orgAdminOf(user, s.org))) throw new HttpError(404, 'no_space', 'errors.no_space');
      return {
        rooms: q.orphanRooms.all(s.id).filter((r) => r.created_by === user.id || (s.is_default && user.is_admin) || (!s.is_default && (orgAdminOf(user, s.org) || (!s.org && !!q.spaceMember.get(s.id, user.id)?.is_admin))))
          .map((r) => ({ id: r.id, title: r.title, createdBy: r.created_by, createdByName: nameAt(companySpace(s.id), r.created_by, r.creator_name), archived: !!r.archived, updatedAt: r.updated_at })),
      };
    }),
    // 다시 열기: 부른 사람이 구성원으로 들어가고 보관을 풉니다(초대 없이 들어가는 단 하나의 관리 경로: 구성원이 0명이라 초대할 사람이 없는 방).
    // 서버 관리자가 남의 방을 열면 감사 기록에 남깁니다.
    R('POST', '/api/rooms/(\\d+)/reopen', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = q.room.get(roomId);
      const mine = room && (room.created_by === user.id || platformRoomAdmin(room, user) || orgRoomAdmin(room, user) || !!q.spaceMember.get(room.space_id, user.id)?.is_admin);
      if (!room || !inSpace(room.space_id, user.id) || isDm(room) || !mine) throw new HttpError(404, 'no_room', 'errors.no_room');
      // 참여자가 있는 방은 이 길로 못 들어갑니다. 그 방의 구성원이 아닌 사람(만든 사람·서버 관리자 포함)에게는 방이 없을 때와 같은 응답을 줍니다.
      if (q.memberCount.get(roomId).n > 0) {
        if (!q.member.get(roomId, user.id)) throw new HttpError(404, 'no_room', 'errors.no_room');
        throw new HttpError(409, 'has_members', 'errors.has_members');
      }
      const t = now();
      memberNote(room, user, '', true);
      const lastId = q.maxMessageId.get(roomId).id;
      setMember(roomId, user.id, '', 'none', lastId, t, joinFloor(room, lastId)); // 이전 대화 보이기가 켜진 방이면 처음 글부터, 꺼진 방이면 그 뒤의 글부터
      q.setArchived.run(0, t, roomId);
      if (room.created_by !== user.id) audit(user, 'room.reopen', { space: q.space.get(room.space_id), detail: room.title });
      sendTo(user.id, { type: 'rooms.changed' });
      return roomSnapshot(roomId, user.id);
    })),
    // 공개 채널 둘러보기: 내가 속한 워크스페이스의 공개 채널 가운데 아직 들어가지 않은 것(비공개 채널은 이 목록에도, 들어가기에도 나오지 않습니다).
    R('GET', '/api/spaces/(\\d+)/public-rooms', (req, b, [id]) => {
      const user = auth(req);
      const s = requireSpace(Number(id), user.id);
      return { rooms: q.publicRooms.all(s.id, user.id).map((r) => ({ id: r.id, spaceId: s.id, title: r.title, description: r.description, kind: r.kind, memberCount: r.member_count, updatedAt: r.updated_at })) };
    }),
    // 공개 채널에 스스로 들어가기: 그 채널이 속한 워크스페이스의 구성원이면 초대 없이 구성원이 됩니다(초대받은 사람과 같은 줄·같은 시작점 규칙).
    // 메시지를 여는 데 필요한 것은 구성원의 앱이 미리 올려 둔 공개 줄(room_open_keys)을 새 구성원의 앱이 워크스페이스 열쇠로 풀어 얻습니다: 아무도 켜져 있지 않아도 열립니다.
    // 줄이 아직 없으면(새 앱을 쓰는 구성원이 켜진 적 없음) 예전처럼 새 구성원의 앱이 요청을 남기고, 켜진 구성원의 앱이 채웁니다.
    // 비공개 채널·1:1 대화·없는 채널·다른 워크스페이스의 채널은 모두 같은 404 로 거절합니다(번호로 비공개 채널이 있는지 알 수 없게).
    R('POST', '/api/rooms/(\\d+)/join-public', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = q.room.get(roomId);
      if (!room || !inSpace(room.space_id, user.id) || isDm(room) || room.visibility !== 'public') throw new HttpError(404, 'no_room', 'errors.no_room');
      if (q.member.get(roomId, user.id)) return roomSnapshot(roomId, user.id); // 이미 구성원(다른 기기에서 먼저 들어감)
      if (room.archived) throw new HttpError(400, 'archived', 'errors.archived_2');
      if (q.memberCount.get(roomId).n === 0) throw new HttpError(404, 'no_room', 'errors.no_room');
      const t = now();
      memberNote(room, user, '', true);
      const lastId = q.maxMessageId.get(roomId).id;
      setMember(roomId, user.id, '', 'none', lastId, t, joinFloor(room, lastId));
      q.bumpPlanRevision.run(roomId);
      memberChanged(roomId, user.id);
      roomBot.onJoin(room, user); // 채팅방 봇의 입장 인사(구성원 줄을 넣은 뒤)
      sendTo(user.id, { type: 'rooms.changed' });
      // 접속해 있는 구성원 몇 명에게도 알려, 들어온 사람의 자기 몫을 건네게 해요(모두에게 알리면 큰 채널에서 앱이 한꺼번에 다시 읽어요).
      keysChanged([user.id, ...[...audience(roomId)].filter((uid) => uid !== user.id && sockets.get(uid)?.size).slice(0, 3)], 'room', roomId);
      // 올린 사람이 떠난 줄만 있으면 옛 앱은 기다리기만 하고 요청하지 않아요. 여기서 대신 남겨요.
      if (missingVersions('room', roomId, user.id).length && q.openKeysOf.all(roomId).length) q.addKeyRequest.run('room', roomId, user.id, 0, now());
      return roomSnapshot(roomId, user.id);
    })),
    R('POST', '/api/rooms/(\\d+)/leave', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      requireMember(roomId, user.id);
      const room = q.room.get(roomId);
      requireNotDm(room, 'errors.dm_room_2');
      // 마지막 구성원은 나갈 수 없습니다(공개·비공개·보관된 방 모두). 볼 사람이 없는 방이 남지 않게 하되, 나가기가 경고 없이 삭제가 되지 않도록
      // 삭제는 DELETE /api/rooms/:id 로만 합니다(앱은 이 거절을 받으면 삭제 확인 창을 띄웁니다).
      if (q.memberCount.get(roomId).n <= 1) throw new HttpError(409, 'last_member', 'errors.last_member');
      leaveRoom(room, user);
      sendTo(user.id, { type: 'rooms.changed' });
      return { ok: true };
    })),
    // 채널 관리자가 구성원 내보내기(canManageMembers). 요청한 사람도 그 채널의 구성원이어야 해요.
    // 1:1 대화(두 사람뿐)·보관된 채널은 거절하고, 자기 자신은 [나가기](POST /leave)로 나가요.
    // 채널을 만든 사람은 내보낼 수 없어요: 만든 사람은 채널 관리자이기도 해서, 공간 관리자와 서로 내보내는 일이 생기지 않게 하고
    // 비공개 채널을 만든 사람이 제 채널에서 밀려나 다시 들어올 길이 없어지지 않게요.
    // 빠지는 일은 스스로 나갈 때와 같은 leaveRoom 으로(판정·상담 요청 닫기, 할 일 정리, 그 사람 몫의 열쇠 줄 지우기 → 다음 글부터 새 열쇠),
    // 채널에는 "관리자가 내보냈어요" 줄이 남고, 빠진 사람의 앱은 member.changed 의 removed 로 알려요. 감사 기록에도 남겨요.
    R('DELETE', '/api/rooms/(\\d+)/members/(\\d+)', T((req, b, [id, uid]) => {
      const user = auth(req);
      const roomId = Number(id);
      const targetId = Number(uid);
      requireMember(roomId, user.id);
      const room = q.room.get(roomId);
      requireNotDm(room, 'errors.dm_room_kick');
      if (!canManageMembers(room, user)) throw new HttpError(403, 'not_room_manager', 'errors.not_room_manager');
      if (room.archived) throw new HttpError(409, 'archived', 'errors.archived_2');
      if (targetId === user.id) throw new HttpError(400, 'kick_self', 'errors.kick_self');
      const target = q.userById.get(targetId);
      if (!target || !q.member.get(roomId, targetId)) throw new HttpError(404, 'not_room_member', 'errors.not_room_member');
      if (room.created_by === targetId) throw new HttpError(403, 'kick_creator', 'errors.kick_creator');
      leaveRoom(room, target, { by: user });
      audit(user, 'room.member_remove', { target, space: q.space.get(room.space_id), detail: room.title });
      sendTo(target.id, { type: 'rooms.changed' });
      return { members: membersOut(roomId, user.id) };
    })),
    // 방 삭제: 그 방의 구성원이 나 혼자일 때만(1:1 대화 제외). 보관된 방도 지울 수 있습니다. 대화·파일·판정 기록이 모두 지워지고 되돌릴 수 없습니다.
    // DB 의 삭제가 커밋된 뒤에 디스크의 첨부를 지웁니다. 첨부를 지우지 못해도 방은 이미 지워졌으므로 기록만 남기고 성공으로 답합니다.
    R('DELETE', '/api/rooms/(\\d+)', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const { paths } = tx(() => {
        requireMember(roomId, user.id);
        const room = q.room.get(roomId);
        requireNotDm(room, 'errors.dm_room_3');
        if (q.memberCount.get(roomId).n !== 1) throw new HttpError(409, 'has_members', 'errors.has_members_2');
        return deleteRoom(room, user);
      });
      removeRoomFiles(paths);
      return { ok: true, deleted: true };
    }),
    // 1:1 대화 나가기(이전 대화 지우기): 1:1 대화의 구성원만. 구성원은 그대로 두고(두 사람 사이에 하나뿐) 내 시작점만 지금 마지막 글 번호로 올립니다.
    // 그 번호까지의 글은 나에게 줄도 내용도 주지 않습니다(floorOf). 상대가 아직 볼 수 있는 글은 서버에 그대로 두고,
    // 두 사람 모두 나가서 아무도 읽을 수 없게 된 글만 내용·첨부·투표한 표·공감·게임을 지웁니다(dropUnreadable).
    // 상대의 대화는 그대로입니다. 내 다른 기기도 이 Mac 에 받아 둔 이전 대화를 지우게 알립니다(room.cleared).
    R('POST', '/api/rooms/(\\d+)/clear', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const { fromId, paths } = tx(() => {
        requireMember(roomId, user.id);
        const room = q.room.get(roomId);
        if (!isDm(room)) throw new HttpError(400, 'not_dm', 'errors.not_dm');
        const last = q.maxMessageId.get(roomId).id;
        clearMember(roomId, user.id, last);
        return { fromId: last, paths: dropUnreadable(roomId) };
      });
      removeRoomFiles(paths); // DB 가 커밋된 뒤에 디스크의 첨부를 지웁니다.
      sendTo(user.id, { type: 'room.cleared', roomId, fromId });
      sendTo(user.id, { type: 'rooms.changed' });
      queueBadge(user.id); // 지운 대화의 안 읽은 글도 배지에서 뺍니다.
      return { ok: true, fromId };
    }),
    R('POST', '/api/rooms/(\\d+)/members', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      requireNotDm(q.room.get(roomId), 'errors.dm_room_4');
      const target = q.userById.get(Number(b.userId));
      if (!target || target.status !== 'active' || !canSee(user, target.id)) throw new HttpError(404, 'no_user', 'errors.no_user');
      if (!inSpace(q.room.get(roomId).space_id, target.id)) throw new HttpError(400, 'not_in_space', 'errors.not_in_space');
      // 초대하는 사람의 앱이 방 열쇠(지난 번호까지)를 새 구성원의 공개 열쇠로 잠가 함께 올립니다(keys). 없으면 새 구성원의 앱이 열쇠를 요청합니다.
      // 이전 대화 보이기(rooms.history_visible, 기본 켬)가 켜진 방이면 새 구성원은 처음 글부터 보고, 꺼진 방이면 초대받은 뒤의 글부터 봅니다.
      // 그때의 설정이 그 사람의 시작점(from_id)에 굳습니다. 읽은 자리는 두 경우 모두 지금 마지막 글이라 이전 글이 안 읽은 글로 쏟아지지 않습니다.
      // 꺼진 방에서도 열쇠는 지난 번호까지 건넵니다(방의 상태가 지난 번호로 잠겨 있을 수 있음): 이전 글은 서버가 주지 않는 것으로 막습니다.
      const keys = keyList(b.keys, 'version');
      const invited = addInvitedRoomMember(q.room.get(roomId), target, cleanRole(b.role), user);
      if (keys.length) storeUserKeys('room', roomId, target, keys, user);
      else if (invited) keysChanged([target.id], 'room', roomId);
      return { members: membersOut(roomId, user.id) };
    })),
    R('GET', '/api/rooms/(\\d+)/invite-links', (req, b, [id]) => {
      const user = auth(req);
      const room = visibleRoom(Number(id), user.id);
      requireNotDm(room, 'errors.dm_room_5');
      const at = isoAt(clock());
      const space = q.space.get(room.space_id);
      const admin = canEditContext(room, user);
      return { invites: q.inviteLinks.all(room.id, admin ? 1 : 0, user.id, at, INVITE_LINK_LIST_LIMIT).map((link) => inviteLinkOut(link, at, space, user, admin)) };
    }),
    // hashes: 앱이 만든 링크(비밀값에서 뽑은 토큰의 해시, 링크 글자의 해시). 이때는 토큰을 돌려주지 않아요. passes: 함께 두는 서명한 초대와 잠근 열쇠(putInvitePasses). 없으면(옛 앱) 서버가 만들어요.
    R('POST', '/api/rooms/(\\d+)/invite-links', T((req, b, [id]) => {
      const user = auth(req);
      const room = visibleRoom(Number(id), user.id);
      requireWritable(room.id);
      requireNotDm(room, 'errors.dm_room_6');
      const rawEmail = typeof b.email === 'string' ? b.email.trim() : '';
      if (rawEmail.length > 120) throw new HttpError(400, 'bad_email', 'errors.bad_email');
      const email = signupEmail(rawEmail);
      const space = q.space.get(room.space_id);
      if (!mayInviteEmail(space, user, email)) throw new HttpError(403, 'not_space_admin', 'errors.not_space_admin_2');
      const made = Array.isArray(b.hashes) && b.hashes.length === 2 ? b.hashes : null;
      if (made && (made[0] === made[1] || made.some((h) => !/^[0-9a-f]{64}$/.test(String(h)) || q.inviteLinkByHash.get(h)))) throw badKeys();
      const token = made ? null : crypto.randomBytes(32).toString('base64url');
      const time = clock();
      const at = isoAt(time);
      const row = q.addInviteLink.run(room.id, user.id, email, cleanRole(b.role), made ? made[0] : inviteLinkHash(token), at, isoAt(time + INVITE_LINK_TTL_MS), ACTIVE_INVITE_LINK_LIMIT, made ? made[1] : null);
      if (!row.changes) throw new HttpError(429, 'too_many_invite_links', 'errors.too_many_invite_links', undefined, { activeInviteLinkLimit: ACTIVE_INVITE_LINK_LIMIT });
      if (made) putInvitePasses(Number(row.lastInsertRowid), room, space, email, b.passes, user);
      return { invite: inviteLinkOut(q.inviteLink.get(room.id, row.lastInsertRowid), at, space, user), ...(token ? { token } : {}) };
    })),
    R('DELETE', '/api/rooms/(\\d+)/invite-links/(\\d+)', T((req, b, [roomId, id]) => {
      const user = auth(req);
      const room = visibleRoom(Number(roomId), user.id);
      const link = q.inviteLink.get(room.id, Number(id));
      if (!link || (link.issued_by !== user.id && !canEditContext(room, user))) throw invalidInviteLink();
      const at = isoAt(clock());
      q.revokeInviteLink.run(at, link.id);
      return { ok: true, invite: inviteLinkOut(q.inviteLink.get(room.id, link.id), at, q.space.get(room.space_id), user, canEditContext(room, user)) };
    })),
    R('POST', '/api/invite-links/open', (req, b) => openInviteLink(b.token, auth(req))),
    R('POST', '/api/invite-links/accept', T((req, b) => acceptInviteLink(b, auth(req)))),
    // 살아 있는 초대 링크에 빠진 번호 채우기: 그 번호를 가진 구성원의 앱이 링크의 잠금 쌍으로 잠가 올립니다. 그사이 쓰거나 끝난 링크면 아무것도 하지 않습니다.
    R('POST', '/api/keys/invites', T((req, b) => {
      const user = auth(req), p = q.invitePass.get(Number(b.id) || 0, b.kind === 'space' ? 'space' : 'room', isoAt(clock()));
      if (!p || !keyMember(p.kind, p.target_id, user.id) || unverified(user)) return { added: 0 };
      return { added: putInviteKeys({ ...p, pass: JSON.parse(p.pass) }, keyList(b.keys, 'version'), user) };
    })),
    R('POST', '/api/rooms/(\\d+)/read', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      requireMember(roomId, user.id);
      // all: "모두 읽음으로 표시". 방 본문과 스레드 댓글을 지금까지 온 것 모두 읽은 것으로 칩니다.
      const lastId = b.all ? q.maxMessageId.get(roomId).id : Number(b.lastId) || 0;
      if (b.all) q.setReadAll.run(lastId, lastId, roomId, user.id);
      else q.setRead.run(lastId, roomId, user.id);
      // 같은 계정으로 켠 다른 앱의 안 읽음 수도 함께 줄입니다. 폰 아이콘 배지도 맞춥니다.
      sendTo(user.id, { type: 'read', roomId, lastId, ...(b.all ? { all: true } : {}) });
      queueBadge(user.id);
      return { ok: true, lastId };
    }),
    // 사용자별 방 설정: 즐겨찾기와 알림 끄기. 서버에 두어 다른 기기에서도 같게 보입니다.
    R('PATCH', '/api/rooms/(\\d+)/prefs', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const cur = q.pref.get(user.id, roomId) || { favorite: 0, muted: 0, mute_off: 0 };
      const favorite = b.favorite !== undefined ? (b.favorite ? 1 : 0) : cur.favorite;
      // mute('on'·'mention'·'off')가 새 방식. 옛 앱의 muted(참/거짓)도 받아요: 켜면 지금 방식을 이어가고(알림 끔이면 그대로), 끄면 모두 받음.
      if (b.mute !== undefined && !MUTE_MODES.includes(b.mute)) throw new HttpError(400, 'bad_mute', 'errors.bad_mute');
      let muted = cur.muted; let muteOff = cur.mute_off;
      if (b.mute !== undefined) { muted = b.mute === 'on' ? 0 : 1; muteOff = b.mute === 'off' ? 1 : 0; }
      else if (b.muted !== undefined) { muted = b.muted ? 1 : 0; if (!muted) muteOff = 0; }
      q.setPref.run(user.id, roomId, favorite, muted, muteOff);
      if (muted !== cur.muted) queueBadge(user.id); // 알림을 끈 채널은 배지 수에 넣지 않으므로 다시 맞춥니다.
      const prefs = { favorite: !!favorite, muted: !!muted, mute: muteModeOf({ muted, mute_off: muteOff }) };
      sendTo(user.id, { type: 'room.prefs', roomId, ...prefs }); // 내 다른 기기의 사이드바도 바로 맞춥니다.
      return { prefs };
    }),
    // 스레드: 원글과 댓글. 쿼리가 없는 옛 호출은 첫 500개를 그대로 반환합니다.
    R('GET', '/api/rooms/(\\d+)/threads/(\\d+)', (req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const root = q.message.get(Number(mid));
      const query = new URL(req.url, 'http://localhost').searchParams;
      // readableBy: 부른 사람도 읽을 수 있는 스레드만(그 사람이 들어오기 전의 원글이면 주지 않음)
      const readerFloorOf = query.has('readableBy') ? readerFloor(roomId, query.get('readableBy')) : 0;
      // 들어오기 전의 원글이면 스레드도 주지 않습니다(댓글은 원글보다 뒤의 글이라 원글만 보면 됩니다). 들어오기 전 질문의 판정 글도 같아요(글 하나를 읽는 길과 같게).
      if (!root || root.room_id !== roomId || root.thread_id || !canRead(root, user.id, Math.max(floorOf(roomId, user.id), readerFloorOf))) throw new HttpError(404, 'no_message', 'errors.no_message');
      if (['latest','before','after','around'].filter(key => query.has(key)).length > 1) throw new HttpError(400, 'bad_page', 'errors.bad_page');
      const rawLimit = query.get('limit');
      const limit = rawLimit === null ? 500 : Number(rawLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new HttpError(400, 'bad_limit', 'errors.bad_limit_2');
      if (query.has('latest') && query.get('latest') !== '1') throw new HttpError(400, 'bad_page', 'errors.bad_page_2');
      const parseCursor = (key, allowZero = false) => {
        if (!query.has(key)) return null;
        const raw = query.get(key);
        if (!/^\d+$/.test(raw)) throw new HttpError(400, 'bad_page', 'errors.bad_page_3');
        const value = Number(raw);
        if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) throw new HttpError(400, 'bad_page', 'errors.bad_page_3');
        return value;
      };
      const before = parseCursor('before');
      const after = parseCursor('after', true);
      const around = parseCursor('around');
      let rows;
      if (around !== null) {
        const target = q.threadReply.get(root.id, around);
        if (!target) throw new HttpError(404, 'no_message', 'errors.no_message_2');
        const older = q.threadRepliesBefore.all(root.id, around, limit - 1);
        const newer = q.threadRepliesAfter.all(root.id, around, limit - 1);
        const back = Math.min(older.length, Math.max(Math.floor((limit - 1) / 2), limit - 1 - newer.length));
        rows = [...older.slice(0, back).reverse(), target, ...newer.slice(0, limit - 1 - back)];
      } else if (before !== null) {
        rows = q.threadRepliesBefore.all(root.id, before, limit).reverse();
      } else if (query.has('latest')) {
        rows = q.threadRepliesLatest.all(root.id, limit).reverse();
      } else {
        rows = q.threadRepliesAfter.all(root.id, after ?? 0, limit);
      }
      const hasMore = rows.length ? !!q.threadReplyExistsBefore.get(root.id, rows[0].id)
        : after !== null && !!q.threadReplyExistsBefore.get(root.id, after + 1);
      const hasNewer = rows.length ? !!q.threadReplyExistsAfter.get(root.id, rows.at(-1).id)
        : before !== null && !!q.threadReplyExistsAfter.get(root.id, before - 1);
      return {
        root: messageOut(root.id, user.id),
        replies: decorate(rows.map(rowMessage).map(withDecision), user.id),
        hasMore,
        hasNewer,
        lastReadId: Math.max(q.threadRead.get(user.id, root.id)?.last_read_id || 0, q.member.get(roomId, user.id)?.thread_floor || 0),
      };
    }),
    // 여러 스레드의 댓글(Mac 의 지난 글 채우기): roots 로 준 원글들의 댓글을 after 뒤부터 번호순으로 limit 개까지 한 번에 줍니다.
    // 스레드 하나를 읽는 경로(위)와 같은 규칙이에요: 이 방의 원글이고 내가 받을 수 있는 글(시작점 뒤)일 때만, 댓글은 지운 것을 포함해 같은 모양으로.
    // 받을 수 없는 원글은 빼고 그 번호를 roots 에 넣지 않아요(앱은 roots 에 든 원글만 다 받은 것으로 봐요). hasNewer: 뒤에 댓글이 더 있음.
    R('GET', '/api/rooms/(\\d+)/replies', (req, b, [id], url) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const raw = String(url.searchParams.get('roots') || '');
      if (!/^\d+(,\d+)*$/.test(raw)) throw new HttpError(400, 'bad_page', 'errors.bad_page_3');
      const ids = [...new Set(raw.split(',').map(Number))];
      if (ids.length > REPLIES_BATCH_ROOTS || ids.some((n) => !Number.isSafeInteger(n) || n < 1)) throw new HttpError(400, 'bad_page', 'errors.bad_page_3');
      const afterRaw = url.searchParams.get('after') ?? '0';
      const limitRaw = url.searchParams.get('limit') ?? '500';
      if (!/^\d+$/.test(afterRaw) || !/^\d+$/.test(limitRaw)) throw new HttpError(400, 'bad_page', 'errors.bad_page_3');
      const after = Number(afterRaw);
      const limit = Number(limitRaw);
      if (!Number.isSafeInteger(after) || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new HttpError(400, 'bad_limit', 'errors.bad_limit_2');
      const floor = floorOf(roomId, user.id);
      const roots = q.messagesByIds.all(JSON.stringify(ids)).filter((m) => m.room_id === roomId && !m.thread_id && m.id > floor).map((m) => m.id).sort((x, y) => x - y);
      const rows = roots.length ? q.repliesOfRoots.all(JSON.stringify(roots), after, limit + 1) : [];
      const page = rows.slice(0, limit);
      return { roots, replies: decorate(page.map(rowMessage).map(withDecision), user.id), hasNewer: rows.length > limit };
    }),
    R('POST', '/api/rooms/(\\d+)/threads/(\\d+)/read', (req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id);
      requireMember(roomId, user.id);
      const root = q.message.get(Number(mid));
      if (!root || root.room_id !== roomId || root.thread_id) throw new HttpError(404, 'no_message', 'errors.no_message');
      q.setThreadRead.run(user.id, root.id, Number(b.lastId) || 0);
      sendTo(user.id, { type: 'read', roomId, threadId: root.id, lastId: Number(b.lastId) || 0 });
      return { ok: true };
    }),
    // 반응: 같은 반응을 다시 누르면 뺍니다. 그 글을 받을 수 있는 구성원에게 알립니다.
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/reactions', (req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      const m = targetMessage(roomId, mid, user.id);
      const emoji = String(b.emoji || '');
      if (!isEmoji(emoji)) throw new HttpError(400, 'bad_emoji', 'errors.bad_emoji');
      const has = !!q.reaction.get(m.id, user.id, emoji);
      const on = b.on === undefined ? !has : !!b.on;
      if (on && !has) q.addReaction.run(m.id, user.id, emoji, now());
      if (!on && has) q.removeReaction.run(m.id, user.id, emoji);
      const reactions = messageOut(m.id).reactions;
      broadcastToReaders(roomId, m.thread_id || m.id, 'message.reactions', { messageId: m.id, threadId: m.thread_id || null, reactions });
      return { reactions };
    }),
    // 투표하기: 고른 선택지(0부터 센 번호) 목록으로 내 표를 바꿉니다. 빈 목록이면 내 표를 거둡니다. 마감한 투표에는 할 수 없습니다.
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/poll', (req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      const m = targetMessage(roomId, mid, user.id);
      const poll = JSON.parse(m.meta || '{}').poll;
      if (!poll) throw new HttpError(400, 'not_poll', 'errors.not_poll');
      if (pollIsClosed(poll)) throw new HttpError(409, 'poll_closed', 'errors.poll_closed');
      const choices = Array.isArray(b.choices) ? [...new Set(b.choices)] : null;
      if (!choices || choices.some((c) => !Number.isSafeInteger(c) || c < 0 || c >= poll.options) || (!poll.multi && choices.length > 1)) {
        throw new HttpError(400, 'bad_choice', poll.multi ? 'errors.bad_choice' : 'errors.bad_choice_2');
      }
      tx(() => {
        if (pollIsClosed(poll)) throw new HttpError(409, 'poll_closed', 'errors.poll_closed');
        q.clearPollVotes.run(m.id, user.id);
        const at = now();
        for (const c of choices) q.addPollVote.run(m.id, user.id, c, at);
      });
      const out = messageOut(m.id);
      broadcastMessage(roomId, out, 'message.updated');
      return { poll: out.poll };
    }),
    // 투표 마감: 투표를 만든 사람만 할 수 있습니다. 마감하면 더 투표할 수 없고 결과는 그대로 남습니다.
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/poll/close', (req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      const m = targetMessage(roomId, mid, user.id);
      const meta = JSON.parse(m.meta || '{}');
      if (!meta.poll) throw new HttpError(400, 'not_poll', 'errors.not_poll');
      if (m.author_id !== user.id) throw new HttpError(403, 'not_author', 'errors.not_author_2');
      if (!meta.poll.closedAt) {
        meta.poll = { ...meta.poll, closedAt: pollIsClosed(meta.poll) ? meta.poll.closesAt : now() };
        q.setMeta.run(JSON.stringify(meta), m.id);
        broadcastMessage(roomId, messageOut(m.id), 'message.updated');
      }
      return { ok: true, closedAt: meta.poll.closedAt };
    }),
    // 고정: 방 구성원이면 누구나 고정·해제할 수 있습니다(방 본문의 글만).
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/pin', (req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      const m = targetMessage(roomId, mid, user.id);
      if (m.thread_id) throw new HttpError(400, 'bad_message', 'errors.bad_message_2');
      const on = b.on === undefined ? !q.pin.get(m.id) : !!b.on;
      if (on && !q.pin.get(m.id)) {
        if (q.pinCount.get(roomId).n >= MAX_PINS) throw new HttpError(400, 'too_many_pins', 'errors.too_many_pins', undefined, { maxPins: MAX_PINS });
        q.addPin.run(m.id, roomId, user.id, now());
      }
      if (!on) q.removePin.run(m.id);
      broadcastPins(roomId);
      return { pins: pinsOut(roomId, floorOf(roomId, user.id), user.id) };
    }),
    R('GET', '/api/rooms/(\\d+)/messages/(\\d+)', (req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const m = q.message.get(Number(mid));
      // 방에 들어오기 전의 글은 없는 글로 답합니다(구성원이 아니면 어떤 글도 받지 못함).
      // 볼 수 있는 채널 사본이 가리키는 답글이면, 지워진 것이 아니라 스레드에만 있는 것임을 코드로 알려 사본이 파일을 계속 보이게 합니다.
      if (m?.room_id === roomId && !canRead(m, user.id) && hasThreadCopy(m, user.id)) throw new HttpError(404, 'thread_only', 'errors.no_message');
      if (!m || m.room_id !== roomId || !canRead(m, user.id)) throw new HttpError(404, 'no_message', 'errors.no_message');
      // 봇 글이면 글쓴이의 봇 별칭도 실어요(폰 잠금 화면 미리보기·답장 원문이 구성원 줄 없이도 봇 이름을 쓰게)
      return { message: withBotAlias(messageOut(m.id, user.id)) };
    }),
    R('GET', '/api/rooms/(\\d+)/quote-originals', (req, b, [id], url) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const raw = url.searchParams.get('ids');
      if (raw === null || raw === '') return { messages: [] };
      const parts = raw.split(',');
      if (parts.length > 50) throw new HttpError(400, 'too_many_ids', 'errors.too_many_ids');
      const ids = [];
      const seen = new Set();
      for (const part of parts) {
        if (!/^\d{1,15}$/.test(part)) throw new HttpError(400, 'bad_ids', 'errors.bad_ids');
        const messageId = Number(part);
        if (!Number.isSafeInteger(messageId) || messageId <= 0) throw new HttpError(400, 'bad_ids', 'errors.bad_ids');
        if (!seen.has(messageId)) { seen.add(messageId); ids.push(messageId); }
      }
      const rows = q.quoteOriginals.all(roomId, JSON.stringify(ids));
      const floor = floorOf(roomId, user.id);
      const visible = new Map(rows.filter(m => canRead(m, user.id, floor)).map(m => [m.id, m]));
      return { messages: decorate(ids.map(messageId => visible.get(messageId)).filter(Boolean).map(rowMessage).map(withDecision), user.id).map(withBotAlias) }; // 북마크 목록이 봇 이름을 대화와 같게 씀
    }),
    // 흐름 작업이 기다리는 오래된 질문의 답을 찾습니다. 일반 채널 페이지처럼 최근 600개로 자르지 않고,
    // 지정한 질문과 그 수신자에게 연결된 글만 훑습니다. 본문은 앱에서 풀고 서버는 잠긴 행만 돌려줍니다.
    R('GET', '/api/rooms/(\\d+)/question-activity', (req, _body, [id], url) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const parts = (url.searchParams.get('ids') || '').split(',');
      const ids = [...new Set(parts.map(Number))];
      if (parts.length > 6 || parts.some(part => !/^[1-9]\d*$/.test(part)) || ids.some(id => !Number.isSafeInteger(id))) {
        throw new HttpError(400, 'bad_ids', 'errors.bad_ids_2');
      }
      const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
      const limit = Number(url.searchParams.get('limit') ?? 80);
      if (!Number.isSafeInteger(before) || before <= 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 80) {
        throw new HttpError(400, 'bad_page', 'errors.bad_page_4');
      }
      const floor = floorOf(roomId, user.id);
      const questions = ids.map(id => q.message.get(id)).filter(m => m?.room_id === roomId && m.kind === 'question' && canRead(m, user.id, floor));
      const candidates = [];
      for (const question of questions) {
        if (question.deleted) continue;
        for (const target of new Set(targetIdsOf(question))) {
          candidates.push(...q.questionActivityIds.all(roomId, question.id, target, floor, before, limit + 1));
        }
      }
      const recent = candidates.sort((a, b) => b.id - a.id);
      const page = recent.slice(0, limit).reverse().map(({ id }) => rowMessage(q.message.get(id)));
      return {
        answerVersion:answerVersion(roomId, user.id, ids),
        questions: decorate(questions.map(rowMessage).map(withDecision), user.id),
        messages: decorate(page.map(withDecision), user.id),
        hasMore: recent.length > limit,
      };
    }),
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/close', (req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id);
      requireMember(roomId, user.id);
      const m = q.message.get(Number(mid));
      if (!m || m.room_id !== roomId || m.kind !== 'question') throw new HttpError(404, 'no_message', 'errors.no_message_3');
      const meta = JSON.parse(m.meta || '{}');
      // 상담 요청은 받은 사람의 답(consults/answer)이나 묻는 사람의 닫기(consults/close)로만 끝납니다.
      if (meta.consult) throw new HttpError(400, 'bad_consult', 'errors.bad_consult');
      if (!targetIdsOf(m, meta).includes(user.id)) throw new HttpError(403, 'not_target', 'errors.not_target');
      checkQuestionRevision(m, b.expectedQuestionRev);
      // 여러 명에게 한 질문은 닫은 사람만 적어 둡니다(다른 사람의 AI 는 계속 답할 수 있게).
      if (meta.targets?.length > 1) meta.closedBy = [...new Set([...(meta.closedBy || []), user.id])];
      else meta.closed = true;
      q.setMeta.run(JSON.stringify(meta), m.id);
      broadcastMessage(roomId, messageOut(m.id), 'message.updated'); // 기다리는 사람 화면에서 "답하지 않기로 했어요"로 바뀌게
      return { ok: true };
    }),
    // 질문 맡기: 같은 계정으로 앱을 여러 개 켰을 때 한 기기만 조사하게 합니다.
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/claim', (req, b, [id, mid]) => {
      const user = auth(req);
      // 질문은 Mac 이 맡습니다(폰은 AI 를 돌리지 않음, docs/mobile-design.md 1.3). 폰은 직접 답하기·답하지 않기로 처리합니다.
      if (user.s_client === 'mobile' && !b.release) throw new HttpError(403, 'mobile_claim', 'errors.mobile_claim');
      const roomId = Number(id);
      requireMember(roomId, user.id);
      const m = q.message.get(Number(mid));
      if (!m || m.room_id !== roomId || m.kind !== 'question') throw new HttpError(404, 'no_message', 'errors.no_message_3');
      const meta = JSON.parse(m.meta || '{}');
      if (meta.consult) throw new HttpError(400, 'bad_consult', 'errors.bad_consult'); // 상담 요청에는 AI 조사를 시작하지 않습니다.
      if (!targetIdsOf(m, meta).includes(user.id)) throw new HttpError(403, 'not_target', 'errors.not_target');
      const device = clean(b.device, 60);
      if (!device) throw new HttpError(400, 'bad_device', 'errors.bad_device');
      // 맡기는 받은 사람마다 따로 둡니다(여러 명에게 한 질문을 각자의 기기가 동시에 조사할 수 있게).
      const mine = meta.claims?.[user.id];
      if (b.release) {
        const other = mine && mine.device !== device && Date.now() - Date.parse(mine.at) < CLAIM_MS;
        if (mine?.device === device) delete meta.claims[user.id];
        // failed: 조사가 실패했거나 멈췄음. 봇이 꺼진 방에는 봇 이름의 안내 글을 올릴 수 없어서, 질문에 받은 사람 번호만 적어 화면이 "곧 조사해요"로 남지 않게 해요.
        const failed = b.failed === true && !other && !m.deleted && !(meta.failedBy || []).includes(user.id);
        if (failed) meta.failedBy = [...(meta.failedBy || []), user.id];
        // limited: 그 Mac 이 질문 한도로 조사하지 않음. 실패와 달리 같은 사람의 다른 Mac 은 스스로 맡을 수 있어요. 질문을 고쳐도 두 표시는 남겨요: 고친 질문을 켜 둔 Mac 이 스스로 다시 맡지 않아, 지우면 화면이 "곧 조사해요"로 남아요.
        const limited = b.limited === true && !failed && !other && !m.deleted && ![...(meta.failedBy || []), ...(meta.limitedBy || [])].includes(user.id);
        if (limited || (failed && meta.limitedBy)) setLimitedBy(meta, user.id, limited);
        if (mine?.device === device || failed || limited) q.setMeta.run(JSON.stringify(meta), m.id);
        if (failed || limited) broadcastMessage(roomId, messageOut(m.id), 'message.updated');
        return { ok: true };
      }
      if (m.deleted) throw new HttpError(409, 'question_deleted', 'errors.question_deleted_2');
      if (meta.closed || (meta.closedBy || []).includes(user.id)) throw new HttpError(409, 'closed', 'errors.closed');
      if (!b.redraft) requireUnanswered(m, user.id, b.onlyIfUnanswered);
      // 취소했거나 멈췄거나 조사하지 못한 질문은 같은 사람의 어느 Mac 도 스스로 맡지 않아요. 옛 앱의 자동 맡기도 onlyIfUnanswered 라 함께 막히고(closed 는 조용히 넘어감),
      // 사람이 누른 조사는 옛 앱은 onlyIfUnanswered 없이, 새 앱은 manual 과 함께 와요.
      if (!b.redraft && b.onlyIfUnanswered === true && b.manual !== true && (meta.failedBy || []).includes(user.id)) throw new HttpError(409, 'closed', 'errors.closed');
      // 다시 조사 요청(after = 그 요청 글 번호) 뒤에 이미 새 답이 올라왔으면, 다른 기기가 또 다시 쓰지 않게 합니다.
      if (b.after) {
        const latest = q.draftBy.get(m.id, user.id);
        if (latest && latest.id > Number(b.after)) throw new HttpError(409, 'answered', 'errors.answered_3');
      }
      const held = mine && mine.device !== device && Date.now() - Date.parse(mine.at) < CLAIM_MS;
      if (held) throw new HttpError(409, 'claimed', 'errors.claimed');
      // 다시 맡으면 앞의 실패·한도 표시를 지워요.
      const again = [...(meta.failedBy || []), ...(meta.limitedBy || [])].includes(user.id);
      setLimitedBy(meta, user.id, false);
      const { failedBy = [], ...kept } = meta;
      const rest = failedBy.filter((id) => id !== user.id);
      q.setMeta.run(JSON.stringify({ ...kept, ...(rest.length ? { failedBy: rest } : {}), claims: { ...(meta.claims || {}), [user.id]: { device, at: now() } } }), m.id);
      if (again) broadcastMessage(roomId, messageOut(m.id), 'message.updated');
      return { ok: true };
    }),
    // 사람이 부른 연결 AI의 대기 글. 본문은 여전히 방 열쇠로 잠겨 있고, 서버는 대상·claim·중복만 관리합니다.
    R('GET', '/api/ai/mentions/pending', (req) => {
      const user = auth(req);
      return { items: q.pendingAiMentions.all({ $user: user.id }) };
    }),
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/ai-mention-claim', T((req, b, [id, mid]) => {
      const user = auth(req);
      if (user.s_client === 'mobile') throw new HttpError(403, 'mobile_claim', 'errors.mobile_claim');
      const roomId = Number(id), messageId = Number(mid);
      const room = visibleRoom(roomId, user.id);
      const member = requireMember(roomId, user.id);
      if (room.archived) throw new HttpError(409, 'archived', 'errors.archived_3');
      if (q.userById.get(user.id)?.status !== 'active' || member.ai === 'none') throw new HttpError(409, 'ai_unavailable', 'errors.ai_unavailable');
      const source = q.message.get(messageId);
      // 봇 글이 부른 호출(봇끼리 부르기)도 맡아요(aiMentions 는 서버가 이어 부르기 규칙으로 정한 값).
      if (!source || source.room_id !== roomId || source.kind !== 'chat' || source.deleted || source.id <= member.ai_from_id || !canRead(source, user.id)) throw new HttpError(404, 'ai_mention_unavailable', 'errors.ai_mention_unavailable_4');
      const meta = JSON.parse(source.meta || '{}');
      if (!Array.isArray(meta.aiMentions) || !meta.aiMentions.includes(user.id)) throw new HttpError(403, 'not_ai_mention', 'errors.not_ai_mention');
      const device = clean(b.device, 100);
      if (!device) throw new HttpError(400, 'bad_device', 'errors.bad_device');
      if (q.clientReceipt.get(user.id, roomId, `ai-mention-${messageId}-${user.id}`)) return { answered: true };
      const claims = meta.aiMentionClaims || {};
      const own = claims[user.id];
      const states = meta.aiMentionStates || {};
      const state = states[user.id] || 'pending';
      // stopped: 봇끼리 대화를 누군가 멈춤. held: 이어 부르기 상한을 넘어 [이어 하기]를 기다림(맡지 않음).
      if (['declined', 'failed', 'answered', 'stopped'].includes(state)) return { closed: true, state };
      if (state === 'held') return { held: true, state };
      const heldFor = own && own.ai === member.ai ? Date.now() - Date.parse(own.at) : Infinity;
      const held = heldFor < CLAIM_MS;
      const endState = b.dismiss === true ? 'declined' : b.failed === true ? 'failed' : b.release === true ? 'pending' : null;
      // review: 공유 전 검토, waiting: 주인 확인(봇 승인 카드) 기다림 — 둘 다 맡아 둔 시간을 이어 가요(카드에 기한이 없어 기다리는 동안 Mac 이 10분마다 다시 보냄)
      if (endState || b.review === true || b.waiting === true) {
        if (!(endState ? heldFor < CLAIM_MS + CLAIM_LATE_MS : held) || own.device !== device) throw new HttpError(409, 'claimed', 'errors.claimed_2');
        if (endState) delete claims[user.id]; else own.at = now();
        states[user.id] = endState || (b.waiting === true ? 'waiting' : 'review');
        // 답하지 못한 까닭(정해 둔 것만): 부른 사람에게 "답변을 받지 못했어요" 대신 까닭과 해결 방법을 보여요(app/core/botName.mjs botFailureText).
        // 그때의 플랫폼도 함께 남겨요(나중에 플랫폼을 바꿔도 안내가 그때 플랫폼 이름 그대로).
        const failures = { ...(meta.aiMentionFailures || {}) };
        const failedOn = { ...(meta.aiMentionFailedOn || {}) };
        if (endState === 'failed' && BOT_FAIL_REASONS.includes(b.reason)) { failures[user.id] = b.reason; failedOn[user.id] = member.ai; }
        else { delete failures[user.id]; delete failedOn[user.id]; }
        if (Object.keys(failures).length) meta.aiMentionFailures = failures; else delete meta.aiMentionFailures;
        if (Object.keys(failedOn).length) meta.aiMentionFailedOn = failedOn; else delete meta.aiMentionFailedOn;
      } else {
        // 내가 차단한 사람이나 더 이어 갈 수 없는 1:1 의 부르기는 새로 맡지 않아요(대기 목록과 같은 규칙). 맡아 둔 일은 위에서 끝낼 수 있어요
        if (q.hasBlock.get(user.id, source.author_id) || dmContactBlocked(room, user.id)) throw new HttpError(404, 'ai_mention_unavailable', 'errors.ai_mention_unavailable_4');
        if (held && own.device !== device) throw new HttpError(409, 'claimed', 'errors.claimed_3');
        if (effectiveAiMentionStatus(user.id, roomId, member.ai, device) === 'offline') throw new HttpError(409, 'ai_mention_unavailable', 'errors.ai_mention_unavailable_5');
        claims[user.id] = { device, ai: member.ai, at: now() };
        states[user.id] = 'working';
      }
      meta.aiMentionStates = states;
      if (Object.keys(claims).length) meta.aiMentionClaims = claims; else delete meta.aiMentionClaims;
      q.setMeta.run(JSON.stringify(meta), messageId);
      broadcastMessage(roomId, messageOut(messageId), 'message.updated');
      return { ok: true, revision: source.body_rev, state: states[user.id], ...(b.dismiss ? { dismissed: true } : {}), ...(b.release ? { released: true } : {}) };
    })),
    // ── 봇끼리 부르기
    // [이어 하기]: 이어 부르기 상한을 넘어 걸어 둔 호출을 사람이 이어요. 사람이 끼어든 것이라 hop 을 0 부터 다시 세요.
    //   대화 구성원(사람)만 할 수 있어요. 걸어 둔 사람의 봇 호출은 대기로 돌려요. 사용 기록은 이때 남겨요.
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/bot-continue', T((req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id), messageId = Number(mid);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      const m = q.message.get(messageId);
      if (!m || m.room_id !== roomId || m.deleted || !canRead(m, user.id)) throw new HttpError(404, 'no_message', 'errors.no_message');
      const meta = JSON.parse(m.meta || '{}');
      if (!meta.botHeld) return { ok: true, continued: 0 };
      const states = { ...(meta.aiMentionStates || {}) };
      const resumed = Object.entries(states).filter(([, st]) => st === 'held').map(([uid]) => Number(uid));
      for (const uid of resumed) states[uid] = 'pending';
      delete meta.botHeld;
      delete meta.botHeldBots; // 옛 서비스 봇을 걸어 둔 표시(옛 글에만 남음)
      delete meta.botHeldWhy;
      // 이은 사람도 줄기의 사람이 돼요: 그 뒤의 봇 호출은 이 사람도 읽을 수 있는 글만 넣어요(4.4). 줄기의 봇끼리 호출 수는 새로 세요.
      const info = chainInfo(m);
      const root = info.root ?? messageId;
      const next = { ...meta, aiMentionStates: states, botHop: 0, botContinuedBy: user.id, botContinued: (Number(meta.botContinued) || 0) + 1, botChain: chainMeta(roomId, root, [...info.readers, user.id]) };
      if (!Object.keys(states).length) delete next.aiMentionStates;
      q.setMeta.run(JSON.stringify(next), messageId);
      const rootRow = root !== messageId ? q.message.get(root) : null;
      if (rootRow) q.setMeta.run(JSON.stringify({ ...JSON.parse(rootRow.meta || '{}'), botChainCalls: resumed.length }), root);
      else q.setMeta.run(JSON.stringify({ ...next, botChainCalls: resumed.length }), messageId);
      // 사용 기록은 [이어 하기]를 누른 사람이 부른 것으로 남겨요.
      if (resumed.length) recordBotCalls(roomId, user.id, messageId, resumed, 'chain');
      broadcastMessage(roomId, messageOut(messageId), 'message.updated');
      return { ok: true, continued: resumed.length };
    })),
    // 답하지 못한 호출 다시 부르기(그 줄 끝의 ↻) { userId, files?: false(그 글의 파일은 봇이 읽지 않게) }: 부른 사람이 같은 글로 그 봇만 다시 불러요. 실패한 호출만 대기로 돌리고(두 번 눌러도 한 번),
    //   봇 글이 부른 호출(봇끼리 부르기)은 줄기 규칙이 따로 있어 받지 않아요. 글은 그대로라 판 번호도 그대로예요(Mac 은 failed 를 보면 그 글을 처음 보는 것으로 돌려요).
    //   처음 부를 때 막는 것은 여기서도 막아요: 이어 갈 수 없는 1:1, 끝난 게임 스레드, 꺼진 봇과 Mac, 이 글 뒤에 켠 봇
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/bot-again', T((req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id), messageId = Number(mid);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      if (dmContactBlocked(room, user.id)) throw dmUnavailable();
      const m = q.message.get(messageId);
      if (!m || m.room_id !== roomId || m.deleted || m.kind !== 'chat' || m.author_is_ai || m.author_id !== user.id || !canRead(m, user.id)) throw new HttpError(404, 'no_message', 'errors.no_message');
      const meta = JSON.parse(m.meta || '{}');
      const owner = b?.userId;
      if (!Number.isSafeInteger(owner) || !(meta.aiMentions || []).includes(owner) || meta.aiMentionStates?.[owner] !== 'failed') return { ok: true, again: false };
      const gameThread = m.thread_id && games.threadProblem(m.thread_id, user.id);
      if (gameThread) throw new HttpError(409, 'game_thread_closed', gameThread);
      aiMentionsOn(m, [owner], user.id);
      checkRate(user.id);
      meta.aiMentionStates[owner] = 'pending';
      if (b.files === false) meta.aiFiles = false;
      for (const k of ['aiMentionFailures', 'aiMentionFailedOn', 'aiMentionClaims']) {
        if (!meta[k]) continue;
        delete meta[k][owner];
        if (!Object.keys(meta[k]).length) delete meta[k];
      }
      q.setMeta.run(JSON.stringify(meta), messageId);
      recordBotCalls(roomId, user.id, messageId, [owner]);
      broadcastMessage(roomId, messageOut(messageId), 'message.updated');
      return { ok: true, again: true };
    })),
    // 답하는 중인 봇 멈추기(상태 줄의 [멈추기]) { userId? }: 부른 사람은 이 글이 부른 봇을, 봇 주인은 자기 봇을 멈춰요. userId 가 없으면 내가 멈출 수 있는 것 모두.
    //   부른 사람이 멈추면 stopped, 주인이 남의 부르기를 멈추면 거절과 같은 declined 예요. 답하던 Mac 은 바뀐 상태를 보고 실행을 멈추고, 늦게 온 답은 받지 않아요(ai_mention_closed).
    //   봇 글이 부른 호출은 봇끼리 대화라 줄기째 멈춰요(bot-chain/stop).
    R('POST', '/api/rooms/(\\d+)/messages/(\\d+)/bot-stop', T((req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id), messageId = Number(mid);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      hit(`botstop:${user.id}`, 60, 'errors.too_fast_14');
      const m = q.message.get(messageId);
      if (!m || m.room_id !== roomId || m.deleted || m.kind !== 'chat' || m.author_is_ai || !canRead(m, user.id)) throw new HttpError(404, 'no_message', 'errors.no_message');
      const meta = JSON.parse(m.meta || '{}');
      const caller = m.author_id === user.id;
      const ids = (meta.aiMentions || []).filter((x) => (b?.userId === undefined || x === b.userId) && (caller || x === user.id)
        && ['pending', 'working', 'review', 'waiting'].includes(meta.aiMentionStates?.[x]));
      if (!ids.length) return { ok: true, stopped: 0 };
      for (const x of ids) {
        meta.aiMentionStates[x] = caller ? 'stopped' : 'declined';
        if (meta.aiMentionClaims) delete meta.aiMentionClaims[x];
      }
      if (meta.aiMentionClaims && !Object.keys(meta.aiMentionClaims).length) delete meta.aiMentionClaims;
      q.setMeta.run(JSON.stringify(meta), messageId);
      broadcastMessage(roomId, messageOut(messageId), 'message.updated');
      return { ok: true, stopped: ids.length };
    })),
    // ── 넘기기 카드(docs/ACP.md "봇 → 작업 공간 넘기기"): [넘기기]·[아니요] { state: 'accepted'|'declined' }.
    //   카드(봇 답)를 쓴 사람 = 봇 주인만 바꿀 수 있어요. ask 에서만 바뀌고(두 기기가 함께 눌러도 한쪽만), done 은 [방에 올리기] 글이 만들어요(postMessage botHandoffOf).
    //   빈도 제한은 시험 설정과 상관없이 늘 걸어요(사람마다 1분에 20번).
    R('PATCH', '/api/rooms/(\\d+)/messages/(\\d+)/bot-handoff', T((req, b, [id, mid]) => {
      const user = auth(req);
      const roomId = Number(id), messageId = Number(mid);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      handoffRate(user.id);
      // token(3b 검토 F2): [넘기기] 한 번의 시도 표. accepted 와 함께만 받고 카드에 적어요. 같은 표로 다시 오면(응답을 잃은 앱) accepted 여도 같은 결과.
      if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some((k) => k !== 'state' && k !== 'token') || !['accepted', 'declined'].includes(b.state)
        || (b.token !== undefined && (b.state !== 'accepted' || typeof b.token !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(b.token)))) {
        throw new HttpError(400, 'bad_bot_handoff', 'errors.bad_bot_handoff_4');
      }
      const m = q.message.get(messageId);
      if (!m || m.room_id !== roomId || m.deleted || !canRead(m, user.id)) throw new HttpError(404, 'no_message', 'errors.no_message');
      const meta = JSON.parse(m.meta || '{}');
      const hs = meta.botHandoff;
      if (!hs || m.kind !== 'chat' || !m.author_is_ai) throw new HttpError(409, 'not_handoff', 'errors.not_handoff');
      if (m.author_id !== user.id) throw new HttpError(403, 'not_bot_owner', 'errors.not_bot_owner');
      if (hs.state === 'accepted' && b.state === 'accepted' && b.token && hs.token === b.token) return { ok: true, state: 'accepted', repeated: true };
      if (hs.state !== 'ask') throw new HttpError(409, `handoff_${hs.state}`, hs.state === 'accepted' ? 'errors.handoff_3' : hs.state === 'declined' ? 'errors.handoff_4' : 'errors.handoff_5', { state: hs.state });
      q.setMeta.run(JSON.stringify({ ...meta, botHandoff: { ...hs, state: b.state, [b.state === 'accepted' ? 'acceptedAt' : 'declinedAt']: now(), ...(b.token ? { token: b.token } : {}) } }), messageId);
      broadcastMessage(roomId, messageOut(messageId), 'message.updated');
      return { ok: true, state: b.state };
    })),
    // [멈추기] { chain: 줄기 번호(meta.botChain.root), auto? } 또는 { chains: [줄기 번호…] }: 그 줄기들의 대기·작업 중·걸어 둔 봇 호출을 끝내요. 대화 구성원 누구나(사람) 할 수 있어요.
    //   chains 는 상태 줄의 [멈추기] 한 번으로 지금 이어지는 줄기를 모두 멈출 때(한 요청·안내 줄 하나). 옛 앱의 chain 하나도 그대로 받아요.
    //   새 앱은 chain(첫 줄기)도 함께 보내서, chains 를 모르는 옛 서버에서도 적어도 첫 줄기는 멈춰요.
    //   auto 는 주인 Mac 이 같은 내용의 되풀이를 알아보고 스스로 멈춘 것: chain 하나와만, 그 줄기에 봇이 든 사람만 쓸 수 있고, 까닭(repeat)은 서버가 정해요.
    //   멈춘 호출이 없으면 대화에 줄을 남기지 않아요. 너무 자주 누르면 잠시 막아요.
    R('POST', '/api/rooms/(\\d+)/bot-chain/stop', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const me = requireMember(roomId, user.id);
      hit(`chainstop:${user.id}`, 30, 'errors.too_fast_14');
      const okRoot = (x) => Number.isSafeInteger(x) && x > 0;
      const many = b?.chains !== undefined;
      // chains 와 함께 온 chain 은 옛 서버가 멈출 첫 줄기(새 앱이 함께 보냄): chains 안의 하나여야 해요.
      if (many && (b?.auto !== undefined || !Array.isArray(b.chains) || !b.chains.length || b.chains.length > 20 || !b.chains.every(okRoot) || (b.chain !== undefined && !b.chains.includes(b.chain)))) throw new HttpError(400, 'bad_chain', 'errors.bad_chain');
      const roots = many ? [...new Set(b.chains)] : [b?.chain];
      if (!many && !okRoot(roots[0])) throw new HttpError(400, 'bad_chain', 'errors.bad_chain');
      const root = roots[0];
      // auto: 이 줄기에서 내 봇이 불린 사람(되풀이를 알아본 봇 주인의 Mac)만
      const inChain = !many && b?.auto === true && q.recentBotCalls.all(roomId, 300).some((row) => {
        const meta = JSON.parse(row.meta || '{}');
        return (row.id === root || meta.botChain?.root === root) && (meta.aiMentions || []).includes(user.id);
      });
      let stopped = 0;
      for (const x of roots) stopped += stopBotChain(roomId, x);
      if (stopped) {
        const r = q.insertMessage.run(roomId, 'system', user.id, 0, me.role || '', null, null, botChainStopText(user.name, inChain), 0, JSON.stringify({ event: 'bot_chain_stop', chain: root, ...(roots.length > 1 ? { chains: roots } : {}), ...(inChain ? { reason: 'repeat' } : {}) }), now(), null);
        broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      }
      return { ok: true, stopped };
    })),
    R('GET', '/api/rooms/(\\d+)/pending-decision-questions', (req, b, [id]) => {
      const user = auth(req), roomId = Number(id);
      const me = requireMember(roomId, user.id);
      const room = q.room.get(roomId);
      const rows = q.pendingDecisionQuestions.all({ $room: roomId, $space: room.space_id, $viewer: user.id, $from: me.from_id });
      return { questions: rows.slice(0, 50).map(row => ({ ...rowMessage(row), awaitingUserIds: JSON.parse(row.pending_ids) })), hasMore: rows.length > 50 };
    }),
    R('GET', '/api/rooms/(\\d+)/open-questions', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      requireMember(roomId, user.id);
      const me = q.member.get(roomId, user.id);
      const since = new Date(Date.now() - 7 * 864e5).toISOString();
      return { questions: q.openQuestionsFor.all({ $room: roomId, $me: user.id, $from: Math.max(me.ai_from_id || 0, me.from_id || 0), $since: since }).map(rowMessage) };
    }),
    // "내 차례": 내가 속한 모든 공간·방에서 내가 할 일과 내가 기다리는 일을 모읍니다(보관된 방과 지운 공간은 빼고).
    R('GET', '/api/my-turn', (req) => myTurn(auth(req), req.locale)),
    // 새 답글이 있는 내 스레드(Mac·폰의 알림 목록). 원글(root, 잠긴 그대로)을 함께 실어 앱이 한 번에 풀어 미리보기를 채워요(스레드마다 묻지 않게). 읽으면 목록에서 빠져요.
    R('GET', '/api/my-threads/unread', (req) => {
      const user = auth(req);
      const floor = Math.max(0, (q.lastMessageId.get()?.id || 0) - UNREAD_THREADS_WINDOW);
      return { threads: withRoots(q.unreadThreads.all(user.id, floor), user.id) };
    }),
    // 내가 낀 스레드 모두(왼쪽 [스레드] 목록). before: 앞 쪽이 준 next(마지막 답글 번호, 그보다 앞의 것), limit: 1~100. threads 가 limit 보다 적거나 비어도 next 가 있으면 더 있어요. 새 답글 수(unread)는 원글의 thread.unread 와 같은 값이에요.
    // 옛 서버에는 없는 주소라 404 가 오고, 앱은 새 답글이 있는 스레드만 보여요(app/src/lib/myThreads.js).
    R('GET', '/api/my-threads', (req, b, p, url) => {
      const user = auth(req);
      const limit = readLimit(url.searchParams, { def: 30, max: 100 });
      const raw = url.searchParams.get('before');
      if (raw !== null && (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < 1)) throw new HttpError(400, 'bad_page', 'errors.bad_page_3');
      const end = (q.lastMessageId.get()?.id || 0) + 1;
      const { rows, next } = pageMyThreads(q.myThreads, user.id, { before: raw === null ? end : Math.min(end, Number(raw)), limit });
      const threads = withRoots(rows, user.id).filter((t) => canRead({ room_id: t.roomId, id: t.threadId, kind: t.root.kind, meta: t.root.meta }, user.id)); // 들어오기 전 질문의 판정 글은 빼요(글 하나를 읽는 길과 같게)
      // 앱은 방 목록을 쪽으로 받아서 오래된 채널은 이름을 모를 수 있어요. 이름과 DM 인지를 함께 줘요
      const rooms = new Map([...new Set(threads.map((t) => t.roomId))].map((id) => { const r = q.room.get(id); return [id, { roomTitle: titleFor(r, user.id, req.locale), dm: isDm(r) }]; }));
      return { threads: threads.map((t) => ({ ...t, ...rooms.get(t.roomId), unread: t.root.thread?.unread || 0 })), next };
    }),
    // 방 전체의 판정을 질문·AI 답과 함께 돌려줍니다(결정 내보내기). 모두 잠긴 채로 주고, 앱이 풀어서 Markdown 으로 만듭니다. 방을 볼 수 있는 사람만 받습니다.
    R('GET', '/api/rooms/(\\d+)/decisions/export', (req, b, [id], url) => {
      hit(`export:${auth(req).id}`, LIM.exportsPerMinute, 'errors.too_fast_5');
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      // 판정 기록은 방의 상태라 그대로 주고, 함께 싣는 질문·AI 답은 내가 받을 수 있는 글일 때만 싣습니다.
      // 스레드 댓글(직접 답)은 원글로 봅니다(canRead). 받을 수 없는 질문의 요청에서 나온 판정 기록은 싣지 않습니다(recordOk).
      const shown = (m) => (m && !m.deleted && m.room_id === roomId && canRead(m, user.id) && !q.hasBlock.get(user.id, m.author_id) ? m : null);
      const requestId = url.searchParams.get('requestId');
      const records = requestId === null ? q.exportDecisions.all(roomId) : q.exportDecision.all(roomId, requestId);
      return {
        room: { id: room.id, title: titleFor(room, user.id, req.locale), description: room.description },
        exportedAt: now(),
        decisions: records.filter((d) => recordOk(q.message.get(d.request_id), user.id)).map((d) => {
          const meta = JSON.parse(d.request_meta || '{}');
          const question = shown(meta.questionId ? q.message.get(meta.questionId) : null);
          const draft = shown(meta.draftId ? q.message.get(meta.draftId) : null);
          const snapshot = meta.direct && draft && question ? q.decisionAnswerSnapshot.get(d.request_id) : null;
          const answerChanged = !!snapshot && (draft.body_rev || 0) !== snapshot.body_rev;
          const approvedAnswer = answerChanged ? {
            id: snapshot.message_id, roomId, kind: 'chat', authorId: snapshot.author_id,
            body: snapshot.body, keyVersion: snapshot.key_version, bodyRev: snapshot.body_rev,
            createdAt: snapshot.created_at,
          } : null;
          return {
            ...decisionOut(d, user.id), decisionKind: meta.decisionKind || 'tech', dueAt: meta.dueAt || null,
            question: question ? withBotAlias(rowMessage(question)) : null, // 내보낸 글의 봇 이름도 대화와 같게
            answer: draft ? withBotAlias(rowMessage(draft)) : null,
            ...(snapshot ? { answerChanged } : {}),
            ...(approvedAnswer ? { approvedAnswer } : {}),
          };
        }),
      };
    }),
    // 전달 확인(옛 앱 호환). 서버가 대화를 방이 삭제될 때까지 보관하므로(docs/e2ee-design.md 0절) 새 앱은 이 두 요청을 부르지 않습니다.
    // 옛 앱(0.5.48 까지)이 불러도 오류 없이 끝나게 받아만 줍니다: 확인은 적어 두되 그 때문에 지우는 것은 없습니다.
    // GET: 내가 받았다고 알리지 않은 글을 글 번호 순으로 돌려줍니다. after 는 이어 받을 자리(마지막으로 받은 글 번호)입니다.
    R('GET', '/api/delivery', (req, b, p, url) => {
      const user = auth(req);
      const after = Math.max(0, Number(url.searchParams.get('after')) || 0);
      const rows = q.undelivered.all({ $me: user.id, $after: after, $limit: DELIVERY_PAGE + 1 });
      // 한 번에 보내는 양을 글 수와 크기로 묶습니다(잠긴 글은 하나가 100KB 까지 될 수 있음).
      const out = [];
      let size = 0;
      for (const m of rows.slice(0, DELIVERY_PAGE)) {
        if (out.length && size + m.body.length > DELIVERY_BYTES) break;
        size += m.body.length;
        const message = rowMessage(m);
        out.push(m.kind !== 'system' && !isDm(q.room.get(m.room_id)) && q.hasBlock.get(user.id, m.author_id)
          ? concealMessage(message) : message);
      }
      return { messages: out, more: out.length < rows.length };
    }),
    // POST: items 는 [글 번호, 내용의 판 번호(bodyRev)] 목록입니다. 로그인한 본인 몫으로만 적습니다.
    R('POST', '/api/delivery/ack', (req, b) => {
      const user = auth(req);
      hit(`ack:${user.id}`, LIM.acksPerMinute, 'errors.too_fast_15');
      if (!Array.isArray(b.items) || b.items.length > DELIVERY_ACKS) throw new HttpError(400, 'bad_items', 'errors.bad_items_2');
      return { ok: true, confirmed: confirmDelivery(user.id, b.items) };
    }),
    // 글 올리기(판정 요청을 함께 만들고 앞 요청을 닫음)·고치기·지우기·판정은 여러 줄을 쓰므로 트랜잭션으로 묶습니다(T).
    R('GET', '/api/rooms/(\\d+)/messages/sent/([A-Za-z0-9_-]{8,64})', (req, _body, [id, clientId]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      return { messages: postedMessages(roomId, user.id, clientId) };
    }),
    R('POST', '/api/rooms/(\\d+)/messages', (req, b, [id]) => {
      const roomId = Number(id);
      const user = auth(req);
      try {
        return tx(() => postMessage(roomId, user, b));
      } catch (e) {
        // 전송이 취소된 뒤, 보낸 사람의 구성원 목록만 현재 호출 상태로 맞춥니다.
        if (e.code === 'ai_mention_not_ready') {
          for (const userId of e.detail.userIds) {
            sendTo(user.id, { type: 'event', roomId, event: 'member.status', data: memberAiStatus(userId, roomId) });
          }
        }
        throw e;
      }
    }),
    R('PATCH', '/api/rooms/(\\d+)/messages/(\\d+)', T((req, b, [id, mid]) => editMessage(Number(id), auth(req), Number(mid), b))),
    R('DELETE', '/api/rooms/(\\d+)/messages/(\\d+)', T((req, b, [id, mid]) => editMessage(Number(id), auth(req), Number(mid), { remove: true }))),
    R('POST', '/api/rooms/(\\d+)/questions/(\\d+)/decision-reply', T((req, b, [id, qid]) => recordDecisionReply(Number(id), Number(qid), auth(req), b))),
    // 기기에 받아 둔 글(Mac 의 찾기)의 이름 맞추기: 꺼져 있던 사이 바뀐 이름을 방마다 물어요. 내가 들어 있는 방에서, 그 방에 있거나 내가 볼 수 있는 글을 쓴 사람만 알려 줘요.
    // 지운 계정은 글도 함께 지워져 어느 방에 있었는지 알 수 없어요. 이름이 남지 않았으니 그대로 "삭제된 계정"으로 답해요.
    R('POST', '/api/names', (req, b) => {
      const user = auth(req);
      hit(`names:${user.id}`, 60, 'errors.too_fast_6');
      const rooms = Array.isArray(b?.rooms) ? b.rooms.slice(0, NAME_ROOMS_MAX) : [];
      return { rooms: rooms.filter((x) => Number.isSafeInteger(x?.roomId) && canSeeRoom(x.roomId, user.id))
        .map((x) => ({ roomId: x.roomId, names: {}, ...namesIn(companyRoom(x.roomId), [...peopleOf(x.roomId, user.id, x.ids), ...deletedOf(x.ids)]) })) };
    }),
    R('POST', '/api/rooms/(\\d+)/decisions', T((req, b, [id]) => decide(Number(id), auth(req), b))),
    R('POST', '/api/rooms/(\\d+)/consults/(\\d+)/answer', (req, b, [id, qid]) => {
      // 묻는 사람이 없어 상담을 닫은 경우는 닫힘을 저장한 뒤에 오류를 돌려줍니다(트랜잭션을 되돌리지 않음).
      const out = tx(() => answerConsult(Number(id), auth(req), Number(qid), b || {}));
      if (out.failed) throw out.failed;
      return out;
    }),
    R('POST', '/api/rooms/(\\d+)/consults/(\\d+)/close', T((req, b, [id, qid]) => closeConsultRoute(Number(id), auth(req), Number(qid), b || {}))),
    R('POST', '/api/rooms/(\\d+)/artifacts', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      // 종류·제목·주소·참고 번호는 앱이 한 덩어리로 잠가 올립니다(이름이 비었는지, 주소 모양이 맞는지는 앱이 확인).
      const body = sealedValue(b.body);
      const keyVersion = currentKey(roomId, b.keyVersion);
      const status = b.status === 'confirmed' ? 'confirmed' : 'draft';
      if (b.id) {
        const a = q.artifact.get(Number(b.id));
        if (!a || a.room_id !== roomId) throw new HttpError(404, 'no_artifact', 'errors.no_artifact');
        q.updateArtifact.run(body, keyVersion, status, user.id, now(), a.id);
      } else {
        q.insertArtifact.run(roomId, body, keyVersion, status, user.id, now());
      }
      const artifacts = artifactsOut(roomId);
      broadcastRoom(roomId, 'artifacts.changed', artifacts);
      return { artifacts };
    }),
    R('DELETE', '/api/rooms/(\\d+)/artifacts/(\\d+)', (req, b, [id, aid]) => {
      const user = auth(req);
      const roomId = Number(id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      const a = q.artifact.get(Number(aid));
      if (!a || a.room_id !== roomId) throw new HttpError(404, 'no_artifact', 'errors.no_artifact');
      q.deleteArtifact.run(a.id);
      const artifacts = artifactsOut(roomId);
      broadcastRoom(roomId, 'artifacts.changed', artifacts);
      return { artifacts };
    }),
    R('POST', '/api/rooms/(\\d+)/plans/approve', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      if (typeof b.clientId !== 'string' || !CLIENT_ID_RE.test(b.clientId)) throw new HttpError(400, 'bad_client_id', 'errors.bad_client_id');
      const old = q.planApproveReceipt.get(user.id, roomId, b.clientId);
      if (old) return { receipt:old, repeated:true };
      requireFlowRoom(room, 'errors.dm_room_8');
      requireWritable(roomId);
      if (b.expectedStageId !== room.stage || b.expectedStageSeq !== room.stage_seq) throw new HttpError(409, 'stage_changed', 'errors.stage_changed_2');
      if (b.expectedPlanRevision !== room.plan_revision) throw new HttpError(409, 'guide_changed', 'errors.guide_changed');
      const currentStage = stagesOf(room).find(stage => stage.id === room.stage);
      if (!currentStage || !canActOnStage(currentStage, flowMembers(roomId), user.id)) {
        throw new HttpError(403, 'not_assignee', 'errors.not_assignee');
      }
      if (!Array.isArray(b.items) || !Array.isArray(b.questions) || b.items.length > TASKS_PER_POST || b.questions.length > 2 || (!b.items.length && !b.questions.length)) {
        throw new HttpError(400, 'bad_items', 'errors.bad_items_3');
      }
      if (b.items.some(item => item?.stageId !== room.stage)) throw new HttpError(409, 'stage_changed', 'errors.stage_changed_3');
      requireCurrentTaskHeads(room, user, b.items, b.expectedOwnerTaskHeads);
      if (b.items.length) addRoomTasks(room, user, {...b, items:b.items.map(item => ({...item, byAi:true}))});
      let reused = 0;
      for (const question of b.questions) {
        const target = question?.targetUserId;
        if (!Number.isSafeInteger(target) || target === user.id) throw new HttpError(400, 'bad_target', 'errors.bad_target');
        if (question.existingId !== undefined) {
          if (!Number.isSafeInteger(question.existingId) || question.existingId <= 0) throw new HttpError(400, 'bad_question', 'errors.bad_question');
          requireOpenQuestion(roomId, question.existingId, target, user.id);
          reused++;
        } else {
          postMessage(roomId, user, {kind:'question', asAi:question.asAi !== false, targetUserId:target, body:question.body,
            keyVersion:question.keyVersion, mentions:question.mentions, people:question.people, ...(question.relay !== undefined ? { meta: { relay: question.relay } } : {})});
        }
      }
      const receipt = {tasks:b.items.length, questions:b.questions.length - reused, reused};
      q.insertPlanApproveReceipt.run(user.id, roomId, b.clientId, receipt.tasks, receipt.questions, receipt.reused, now());
      return {receipt};
    })),
    R('GET', '/api/rooms/(\\d+)/plans/sent/([A-Za-z0-9_-]{8,64})', (req, _body, [id, clientId]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const receipt = q.planApproveReceipt.get(user.id, roomId, clientId);
      return { receipt:receipt || null };
    }),
    // ---------- 작업 흐름 (docs/flow-design.md 4절·8절)
    R('GET', '/api/rooms/(\\d+)/tasks', (req, b, [id]) => {
      const roomId = Number(id);
      visibleRoom(roomId, auth(req).id);
      return { tasks: tasksOut(roomId) };
    }),
    // 할 일 올리기: 방 구성원. 맡은 사람은 올린 사람입니다. 제목·메모는 앱이 한 덩어리로 잠가 올립니다(글자 수는 앱이 확인).
    R('POST', '/api/rooms/(\\d+)/tasks', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      return addRoomTasks(room, user, b);
    })),
    // 할 일 고치기: 맡은 사람. "안 함"(dropped)으로 바꾸는 것만은 방을 만든 사람과 관리자(서버·공간)도 할 수 있습니다.
    R('PATCH', '/api/rooms/(\\d+)/tasks/(\\d+)', T((req, b, [id, tid]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireFlowRoom(room, 'errors.dm_room_7');
      const task = q.task.get(Number(tid));
      if (!task || task.room_id !== roomId) throw new HttpError(404, 'no_task', 'errors.no_task');
      const mine = task.owner_id === user.id;
      const creator = task.created_by ?? task.owner_id;
      // 맡은 사람 바꾸기(나눠 맡기·맡지 않기·내가 맡기): 아직 시작하지 않은 지금 단계의 할 일을 같은 역할의 구성원끼리만 주고받습니다.
      // 받는 쪽이 풀 때 잠근 사람(createdBy)과 잠긴 내용의 맡을 사람이 맞아야 하므로, 바꾸는 사람이 새로 잠근 body 를 함께 보냅니다.
      let owner = task.owner_id;
      if (b.ownerId !== undefined && b.ownerId !== task.owner_id) {
        if (!Number.isSafeInteger(b.ownerId)) throw new HttpError(400, 'bad_owner', 'errors.bad_owner_3');
        requireMember(roomId, user.id);
        // 올린 사람에게 되돌리기(맡은 사람의 돌려보내기, 올린 사람의 거두기)는 다시 잠그지 않습니다: 올린 사람이 잠근 내용 그대로 그 사람의 할 일이 됩니다.
        // 그 밖(분담 요청·넘겨받기)은 받는 앱이 잠긴 내용으로 맡은 사람을 확인하므로 새로 잠근 내용을 함께 보냅니다.
        const back = b.ownerId === creator;
        if (back && b.body !== undefined) throw new HttpError(400, 'bad_owner', 'errors.bad_owner_4');
        if (!back && b.body === undefined) throw new HttpError(400, 'bad_owner', 'errors.bad_owner_5');
        if (task.stage_id !== room.stage || (task.stage_seq || 0) !== (room.stage_seq || 0) || task.status !== 'todo' || (b.status !== undefined && b.status !== 'todo')) throw new HttpError(409, 'task_started', 'errors.task_started');
        const g = sameRoleGroup(room, user.id, b.ownerId);
        if (!g.ids.includes(task.owner_id)) throw new HttpError(403, 'bad_owner', 'errors.bad_owner_2');
        // 맡은 사람이 넘김: 올린 사람에게 돌려보내기이거나, 담당하는 사람의 분담 요청. 맡지 않은 사람은 자기에게 가져오기(넘겨받기·거두기)만.
        if (mine ? !back && g.claimer !== user.id : b.ownerId !== user.id) throw new HttpError(403, 'not_task_owner', 'errors.not_task_owner_2');
        if (mine && !back) requireFlowApp(b.ownerId);
        // 돌려보내기: 올린 사람이 이번 방문에 "할 일 없음"을 남겼으면(담당을 넘김) 돌려보낼 수 없습니다(손을 뗀 사람의 AI가 다시 일하지 않게).
        const passed = mine && back ? q.passes.all(roomId).find((p) => p.stage_id === room.stage && p.user_id === creator && (p.stage_seq || 0) === (room.stage_seq || 0)) : null;
        if (passed) throw new HttpError(409, 'creator_passed', 'errors.creator_passed', undefined, { name: nameAt(companyRoom(roomId), passed.user_id, passed.user_name) });
        // 넘겨받기(올린 사람이 아닌 사람이 가져옴): 지금 맡은 사람이 이번 방문에 이미 일을 시작했거나 끝냈으면 받지 않습니다.
        if (!mine && !back && flowTasks(roomId).some((t) => t.ownerId === task.owner_id && t.stageId === room.stage && (t.stageSeq || 0) === (room.stage_seq || 0) && ['doing', 'waiting', 'done'].includes(t.status))) {
          throw new HttpError(409, 'task_started', 'errors.task_started_2');
        }
        owner = b.ownerId;
      } else if (mine) requireMember(roomId, user.id);
      else {
        const manager = room.created_by === user.id || platformRoomAdmin(room, user) || !!q.spaceMember.get(room.space_id, user.id)?.is_admin;
        const onlyDrop = b.status === 'dropped' && ['title', 'note', 'body', 'questionId', 'order'].every((k) => b[k] === undefined);
        // 분담을 요청한 사람은 아직 승인되지 않은 그 할 일을 "안 함"으로 바꿀 수 있습니다(담당을 넘길 때 함께 거둠).
        const pending = creator === user.id && task.owner_id !== creator && task.status === 'todo';
        if (!(manager || pending) || !onlyDrop) throw new HttpError(403, 'not_task_owner', 'errors.not_task_owner_3');
      }
      if (b.expectedRevision !== undefined && (!Number.isSafeInteger(b.expectedRevision) || b.expectedRevision < 0)) {
        throw new HttpError(400, 'bad_revision', 'errors.bad_revision_2');
      }
      requireWritable(roomId);
      hit(`task:${user.id}`, 240, 'errors.too_fast_16');
      if (b.status !== undefined && !TASK_STATUSES.includes(b.status)) throw new HttpError(400, 'bad_status', 'errors.bad_status_3');
      const status = b.status ?? task.status;
      let body = task.body;
      let keyVersion = task.key_version;
      if (b.body !== undefined) {
        body = sealedValue(b.body, SEALED_TASK_MAX);
        keyVersion = currentKey(roomId, b.keyVersion);
      }
      // 기다리는 질문: 이 방의 질문이어야 하고, "답 기다림"이 아니면 지웁니다.
      let questionId = status === 'waiting' ? task.question_id : null;
      if (status === 'waiting' && b.questionId !== undefined) {
        questionId = null;
        if (b.questionId !== null) {
          const question = q.message.get(Number(b.questionId));
          // 이 방의 질문이면 기다릴 수 있습니다. 다른 담당자가 같은 것을 이미 물었으면 새로 묻지 않고 그 질문의 답을 함께 기다립니다.
          if (!question || question.room_id !== roomId || question.kind !== 'question' || question.deleted || !canRead(question, user.id)) throw new HttpError(400, 'bad_question', 'errors.bad_question_2');
          questionId = question.id;
        }
      }
      let sort = task.sort;
      if (b.order !== undefined) {
        if (!Number.isSafeInteger(b.order) || b.order < 0 || b.order > 1e6) throw new HttpError(400, 'bad_order', 'errors.bad_order');
        sort = b.order;
      }
      const t = now();
      // 지금 단계의 할 일을 다시 열거나 시작하거나 끝내면 이번 방문의 응답으로 칩니다(앞선 방문에 올린 할 일도).
      const seq = b.status !== undefined && b.status !== task.status && b.status !== 'dropped' && task.stage_id === room.stage ? room.stage_seq || 0 : task.stage_seq || 0;
      // 내용을 새로 잠갔으면 잠근 사람이 올린 사람이 됩니다(받는 앱이 잠긴 내용의 by 와 견줌).
      const doneAt = status === 'done' ? task.done_at ?? t : null;
      const changed = q.updateTask.run(body, keyVersion, status, questionId, sort, t, doneAt, seq, owner,
        b.body !== undefined ? user.id : task.created_by, task.id, b.expectedRevision ?? task.revision);
      if (changed.changes !== 1) {
        throw new HttpError(409, 'task_changed', 'errors.task_changed', { revision: task.revision });
      }
      const out = tasksChanged(roomId);
      if (owner !== task.owner_id && owner !== creator) notifyAssigned(room, user, owner, task.id);
      // 돌려보냈으면 원래 요청한 사람에게 알림 한 줄(카드 없이 그 사람의 할 일로 돌아감)
      if (owner !== task.owner_id && owner === creator && owner !== user.id && !q.pref.get(owner, room.id)?.muted) notifyUser(owner, 'returned', { roomId: room.id, roomTitle: notifyTitle(room), taskId: task.id, from: nameInRoom(room.id, user) });
      return out;
    })),
    // AI 결과와 할 일 완료를 한 트랜잭션으로 저장합니다. clientId 재시도는 두 결과를 함께 돌려줍니다.
    R('POST', '/api/rooms/(\\d+)/tasks/(\\d+)/complete', T((req, b, [id, tid]) => {
      const user = auth(req);
      const roomId = Number(id);
      const taskId = Number(tid);
      const room = visibleRoom(roomId, user.id);
      requireFlowRoom(room, 'errors.dm_room_9');
      requireMember(roomId, user.id);
      if (typeof b.clientId !== 'string' || !CLIENT_ID_RE.test(b.clientId)) throw new HttpError(400, 'bad_client_id', 'errors.bad_client_id');
      const messages = postedMessages(roomId, user.id, b.clientId);
      if (messages.length) {
        const message = messages[0];
        if (messages.length !== 1 || !['ai_note', 'chat'].includes(message.kind) || message.deleted || message.meta?.completedTaskId !== taskId) {
          throw new HttpError(409, 'post_unavailable', 'errors.post_unavailable_3');
        }
        return { messages, repeated: true };
      }
      requireWritable(roomId);
      const task = q.task.get(taskId);
      if (!task || task.room_id !== roomId) throw new HttpError(404, 'no_task', 'errors.no_task');
      if (task.owner_id !== user.id) throw new HttpError(403, 'not_task_owner', 'errors.not_task_owner_4');
      if (!Number.isSafeInteger(b.task?.expectedRevision) || b.task.expectedRevision < 0) throw new HttpError(400, 'bad_revision', 'errors.bad_revision_2');
      if (task.status !== 'doing' || task.revision !== b.task.expectedRevision) throw new HttpError(409, 'task_changed', 'errors.task_changed', { revision: task.revision });
      if (b.answerGuard !== undefined) {
        const { ids, version } = b.answerGuard || {};
        if (!Array.isArray(ids) || !ids.length || ids.length > 6 || !ids.every(id => Number.isSafeInteger(id) && id > 0) ||
            typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) throw new HttpError(400, 'bad_answer_guard', 'errors.bad_answer_guard');
        if (version !== answerVersion(roomId, user.id, ids)) throw new HttpError(409, 'answer_changed', 'errors.answer_changed_2');
      }
      const taskBody = sealedValue(b.task.body, SEALED_TASK_MAX);
      const taskKeyVersion = currentKey(roomId, b.task.keyVersion);
      const t = now();
      const changed = q.updateTask.run(taskBody, taskKeyVersion, 'done', null, task.sort, t, t, task.stage_seq, user.id, user.id, taskId, b.task.expectedRevision);
      if (changed.changes !== 1) throw new HttpError(409, 'task_changed', 'errors.task_changed', { revision: task.revision });
      // 일반 메시지와 같은 용량·빈도·멘션 규칙을 적용하고 두 변경이 커밋된 뒤 알립니다.
      // 결과 글은 봇 글(ai_note)이에요. 봇이 다시 쓰지 않은 결과(봇 꺼짐·전달 항목 없음·빠짐)는 담당자가 확인한 뒤 자기 이름으로 올려요(asAi:false → chat).
      const byAi = b.message?.asAi !== false;
      const out = postMessage(roomId, user, {
        kind: byAi ? 'ai_note' : 'chat', asAi: byAi, meta: { shared: true, ...(b.message?.relay !== undefined ? { relay: b.message.relay } : {}) }, clientId: b.clientId,
        body: b.message?.body, keyVersion: b.message?.keyVersion, mentions: b.message?.mentions, people: b.message?.people,
      }, taskId);
      tasksChanged(roomId);
      return out;
    })),
    // 막힌 할 일의 질문과 waiting 상태를 한 트랜잭션으로 기록합니다.
    R('POST', '/api/rooms/(\\d+)/tasks/(\\d+)/wait', T((req, b, [id, tid]) => {
      const user = auth(req);
      const roomId = Number(id);
      const taskId = Number(tid);
      const room = visibleRoom(roomId, user.id);
      const task = waitingTask(roomId, taskId, user.id);
      if (typeof b.clientId !== 'string' || !CLIENT_ID_RE.test(b.clientId)) throw new HttpError(400, 'bad_client_id', 'errors.bad_client_id');
      const messages = postedWait(roomId, taskId, user.id, b.clientId);
      if (messages.length) return { messages, repeated:true };
      requireFlowRoom(room, 'errors.dm_room_10');
      requireWritable(roomId);
      requireDiskSpace();
      if (!Number.isSafeInteger(b.task?.expectedRevision) || b.task.expectedRevision < 0) throw new HttpError(400, 'bad_revision', 'errors.bad_revision_2');
      if (task.status !== 'doing' || b.task.expectedRevision !== task.revision) throw new HttpError(409, 'task_changed', 'errors.task_changed', { revision: task.revision });
      const question = b.question || {};
      const targetId = question.targetUserId;
      if (!Number.isSafeInteger(targetId) || targetId === user.id) throw new HttpError(400, 'bad_target', 'errors.bad_target');
      let questionId;
      if (question.existingId !== undefined) {
        if (!Number.isSafeInteger(question.existingId) || question.existingId <= 0) throw new HttpError(400, 'bad_question', 'errors.bad_question');
        requireOpenQuestion(roomId, question.existingId, targetId, user.id);
        questionId = question.existingId;
      } else {
        const posted = postMessage(roomId, user, {kind:'question', asAi:question.asAi !== false, targetUserId:targetId,
          body:question.body, keyVersion:question.keyVersion, mentions:question.mentions, people:question.people, ...(question.relay !== undefined ? { meta: { relay: question.relay } } : {})});
        questionId = posted.messages[0].id;
      }
      const taskBody = sealedValue(b.task.body, SEALED_TASK_MAX);
      const keyVersion = currentKey(roomId, b.task.keyVersion);
      const changed = q.updateTask.run(taskBody, keyVersion, 'waiting', questionId, task.sort, now(), null, task.stage_seq, task.owner_id, user.id, task.id, task.revision);
      if (changed.changes !== 1) throw new HttpError(409, 'task_changed', 'errors.task_changed', { revision: task.revision });
      q.insertTaskWaitReceipt.run(user.id, roomId, taskId, b.clientId, questionId);
      tasksChanged(roomId);
      return { messages: [messageOut(questionId, user.id)] };
    })),
    R('GET', '/api/rooms/(\\d+)/tasks/(\\d+)/wait/([A-Za-z0-9_-]{8,64})', (req, _b, [id, tid, clientId]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      const taskId = Number(tid);
      waitingTask(roomId, taskId, user.id);
      return { messages: postedWait(roomId, taskId, user.id, clientId) };
    }),
    // "이 단계에서 할 일 없음" 표시: 방 구성원이 지금 단계에 자기 표시를 남깁니다(모든 단계에서. 담당 단계에서 AI가 할 일을 못 찾았을 때도).
    // 이유 한 줄은 앱이 잠가 올립니다. 이번 방문에서 그 단계에 올린 내 할 일이 있으면 남길 수 없습니다(할 일을 올리면 표시는 지워짐).
    R('POST', '/api/rooms/(\\d+)/stage/pass', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireFlowRoom(room, 'errors.dm_room_11');
      requireWritable(roomId);
      requireStageVisit(room, b);
      if (b.expectedPlanRevision !== undefined && b.expectedPlanRevision !== room.plan_revision) throw new HttpError(409, 'guide_changed', 'errors.guide_changed');
      hit(`task:${user.id}`, 120, 'errors.too_fast_17');
      const stage = stagesOf(room).find((s) => s.id === room.stage);
      if (typeof b.stageId !== 'string' || !stage || b.stageId !== room.stage) throw new HttpError(409, 'stage_changed', 'errors.stage_changed_4', { stage: room.stage });
      if (q.myStageTasks.get(roomId, room.stage, user.id, room.stage_seq || 0).n) throw new HttpError(409, 'has_tasks', 'errors.has_tasks');
      const body = sealedValue(b.body, SEALED_TASK_MAX);
      q.putPass.run(roomId, room.stage, user.id, body, currentKey(roomId, b.keyVersion), b.byAi ? 1 : 0, now(), room.stage_seq || 0);
      return passesChanged(roomId);
    })),
    // 단계별 방향(방 열쇠로 잠긴 값 하나): 방 구성원이 올리고, 판 번호(baseRev)가 지금과 같을 때만 바뀝니다.
    // 서버는 내용을 풀 수 없고, 판 번호·올린 사람·때만 압니다. 먼저 올린 사람이 이기고 나중 사람은 409(stale)로 지금 판을 받습니다.
    R('PUT', '/api/rooms/(\\d+)/direction', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      if (!canEditGuide(room, user)) throw new HttpError(403, 'not_owner', 'errors.not_owner_3');
      requireFlowRoom(room, 'errors.dm_room_11');
      requireWritable(roomId);
      hit(`direction:${user.id}`, 60, 'errors.too_fast_17');
      if (!Number.isSafeInteger(b.baseRev) || b.baseRev < 0) throw new HttpError(400, 'bad_direction', 'errors.bad_direction');
      const body = sealedValue(b.body, SEALED_DIRECTION_MAX);
      const key = currentKey(roomId, b.keyVersion);
      const stale = () => {
        const cur = q.room.get(roomId) || room; // 다른 사람이 먼저 올렸을 수 있어 지금 값을 다시 읽습니다.
        return new HttpError(409, 'stale', 'errors.direction_stale', { directionRev: cur.direction_rev || 0, direction: cur.direction || '', directionKey: cur.direction_key || 0, directionBy: cur.direction_by || null });
      };
      if (b.baseRev !== (room.direction_rev || 0)) throw stale();
      const at = now();
      if (q.putDirection.run(body, key, user.id, at, at, roomId, b.baseRev).changes !== 1) throw stale();
      const rev = b.baseRev + 1;
      q.pruneDirectionAnswers.run(roomId, rev - DIRECTION_ANSWER_REVS); // 내보내지 않는 오래된 판의 답은 지웁니다.
      // 올렸다는 사실만 방에 한 줄 남깁니다(서버가 만드는 안내 글: 평문, 줄 내용은 담지 않음).
      const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, rev === 1 ? '단계별 방향을 올렸어요.' : '단계별 방향을 수정했어요.', 0, JSON.stringify({ event: 'direction', state: rev === 1 ? 'proposed' : 'changed', rev }), at, null); // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
      broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      return directionChanged(roomId);
    })),
    // 방향의 줄마다 내 답(agree·change·object)을 남깁니다. 내 답만 쓰이고(userId 는 받지 않음), 같은 판의 내 이전 답과 합쳐집니다.
    R('POST', '/api/rooms/(\\d+)/direction/answers', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireFlowRoom(room, 'errors.dm_room_11');
      requireWritable(roomId);
      hit(`direction:${user.id}`, 60, 'errors.too_fast_17');
      const rev = room.direction_rev || 0;
      if (!rev || !room.direction || b.rev !== rev) throw new HttpError(409, 'stale', 'errors.direction_stale', { directionRev: rev, direction: room.direction || '', directionKey: room.direction_key || 0, directionBy: room.direction_by || null });
      const ids = new Set(stagesOf(room).map((s) => s.id));
      const rows = b.rows;
      if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw new HttpError(400, 'bad_direction', 'errors.bad_direction');
      const keys = Object.keys(rows);
      if (!keys.length || keys.length > 12 || keys.some((k) => !ids.has(k) || !DIRECTION_ANSWERS.has(rows[k]))) throw new HttpError(400, 'bad_direction', 'errors.bad_direction');
      const old = q.directionAnswer.get(roomId, user.id, rev);
      // 합칠 때 지금 방향의 단계에 없는 줄(지난 줄)은 버립니다.
      const merged = Object.fromEntries(Object.entries({ ...(old ? JSON.parse(old.rows) : {}), ...rows }).filter(([k]) => ids.has(k)));
      let note = old?.note || '';
      let noteKey = old?.note_key || 0;
      const needsNote = (r) => Object.values(r).some((v) => v !== 'agree');
      if (b.note === '') { note = ''; noteKey = 0; } // 말을 지움(남은 줄에 change·object 가 없을 때만, 아래에서 확인)
      else if (b.note !== undefined && b.note !== null) {
        note = sealedValue(b.note, SEALED_SMALL_MAX);
        noteKey = currentKey(roomId, b.noteKey);
      }
      // 이번 요청의 줄에 change·object 가 있으면 이번 요청에 말이 있어야 하고(예전에 남긴 말은 셈하지 않음), 합친 줄에 있으면 남은 말이 있어야 합니다.
      if (needsNote(rows) && !(typeof b.note === 'string' && b.note !== '')) throw new HttpError(400, 'bad_direction', 'errors.bad_direction');
      if (needsNote(merged) && !note) throw new HttpError(400, 'bad_direction', 'errors.bad_direction');
      const at = now();
      q.putDirectionAnswer.run(roomId, user.id, rev, JSON.stringify(merged), note, noteKey, at);
      // "모두 동의" 줄은 판마다 한 번, 서버가 직접 셉니다(앱의 agreedNow 는 힌트일 뿐). 방향의 줄은 방 열쇠로 잠겨 있어 서버가 줄마다 정하는 사람은 모르므로,
      // 이 판에 답이 오른 단계마다 그 단계에 응답할 사람이 모두 agree 이고 이 판에 change·object 를 남긴 사람이 없을 때만 남깁니다.
      const realAgree = keys.every((k) => rows[k] === 'agree') && !needsNote(merged) && directionAllAgreed(room, rev);
      if (b.agreedNow === true && realAgree && !q.directionAgreedLine.get(roomId, rev)) {
        const r = q.insertMessage.run(roomId, 'system', user.id, 0, q.member.get(roomId, user.id)?.role || '', null, null, '단계별 방향에 모두 동의했어요.', 0, JSON.stringify({ event: 'direction', state: 'agreed', rev, agreed: rev }), at, null); // hangul-ok: 서버가 방에 남기는 안내 줄(저장 평문). 앱이 meta.event 로 보는 사람의 언어로 그림(core/systemText.mjs)
        broadcastMessage(roomId, messageOut(Number(r.lastInsertRowid)));
      }
      return directionChanged(roomId);
    })),
    // 내 표시를 지웁니다(없으면 그대로).
    R('POST', '/api/rooms/(\\d+)/stage/pass/cancel', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireFlowRoom(room, 'errors.dm_room_11');
      requireWritable(roomId);
      hit(`task:${user.id}`, 240, 'errors.too_fast_17');
      if (typeof b.stageId !== 'string') throw new HttpError(400, 'bad_stage', 'errors.bad_stage');
      return q.deletePass.run(roomId, b.stageId, user.id).changes ? passesChanged(roomId) : { passes: passesOut(roomId) };
    }),
    R('POST', '/api/rooms/(\\d+)/stage/assignment', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireFlowRoom(room, 'errors.dm_room');
      requireWritable(roomId);
      hit(`task:${user.id}`, 240, 'errors.too_fast_17');
      const current = stagesOf(room).find((s) => s.id === room.stage);
      if (!current || b.stageId !== room.stage || b.stageSeq !== room.stage_seq) {
        throw new HttpError(409, 'stage_changed', 'errors.stage_changed', { stage: room.stage });
      }
      const { revision = 0, ownerId = null, previousId = null, nextId = null, byId = null, mode = null } = current.assignment || {};
      if (revision !== b.revision) throw new HttpError(409, 'assignment_changed', 'errors.assignment_changed');
      let result;
      if (b.action === 'nominate') {
        if (!Number.isSafeInteger(b.targetId) || !q.member.get(roomId, b.targetId)
          || !inSpace(room.space_id, b.targetId) || q.userById.get(b.targetId)?.status !== 'active') {
          throw new HttpError(400, 'not_room_member', 'errors.not_room_member');
        }
        if (b.targetId === ownerId || b.targetId === nextId) throw new HttpError(409, 'already_nominated', 'errors.already_nominated');
        // suggest: 지목하는 사람이 권하는 시작 방식. 받는 사람이 그대로 고르지 않아도 됩니다. 스스로를 지목할 때는 받지 않아요.
        if (b.suggest !== undefined && !['fresh', 'handoff'].includes(b.suggest)) throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
        // take: 스스로 맡을 때의 시작 방식. 나에게 다시 묻지 않고 바로 담당자가 돼요. 옛 앱은 보내지 않아 지금처럼 지목만 남아요.
        const take = takeOf(b, user);
        result = take
          ? q.setStageAssignment.run(roomId, revision + 1, user.id, ownerId, null, null, take, null)
          : q.setStageAssignment.run(roomId, revision + 1, ownerId, previousId, b.targetId, user.id, mode, b.targetId !== user.id && b.suggest ? b.suggest : null);
      } else if (['cancel', 'fresh', 'handoff'].includes(b.action)) {
        const cancel = b.action === 'cancel';
        if (!nextId || (nextId !== user.id && !(cancel && byId === user.id))) {
          throw new HttpError(403, 'not_nominated', 'errors.not_nominated');
        }
        result = cancel
          ? q.setStageAssignment.run(roomId, revision + 1, ownerId, previousId, null, null, mode, null)
          : q.setStageAssignment.run(roomId, revision + 1, user.id, ownerId, null, null, b.action, null);
      } else throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      if (!result.changes) throw new HttpError(409, 'assignment_changed', 'errors.assignment_changed');
      // 남이 지목한 것을 지목받은 사람이 거절했을 때만 안내 줄을 남겨요(스스로 고른 것을 접거나 지목한 사람이 취소한 것은 남기지 않음).
      if (b.action === 'cancel' && nextId === user.id && byId !== user.id) stageDeclined(roomId, user, current, byId);
      if (b.action === 'fresh' || b.action === 'handoff') stageAccepted(roomId, user, current, b.action, byId, ownerId);
      if (b.action === 'nominate' && b.take) stageAccepted(roomId, user, current, b.take, null, ownerId);
      if (b.action === 'nominate') notifyNominee(roomId, user, current, b.targetId);
      return assignmentChanged(roomId);
    })),
    // 단계 넘기기: 지금 단계가 from 일 때만 다음 단계로. 그 단계의 담당자(담당 없음이면 구성원 누구나)만 넘깁니다.
    R('POST', '/api/rooms/(\\d+)/stage/advance', T((req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      const room = visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireFlowRoom(room, 'errors.dm_room_12');
      requireWritable(roomId);
      const stages = stagesOf(room);
      const at = stages.findIndex((s) => s.id === room.stage);
      if (typeof b.from !== 'string' || at < 0 || b.from !== room.stage) throw new HttpError(409, 'stage_changed', 'errors.stage_changed_4', { stage: room.stage });
      if (at === stages.length - 1) throw new HttpError(400, 'last_stage', 'errors.last_stage');
      // 담당자만 넘깁니다. 다만 기다리는 시간이 지나도 응답한 사람이 없으면(담당자가 예전 앱을 쓰거나 자리를 비움) 방 구성원 누구나 넘길 수 있습니다.
      if (!canActOnStage(stages[at], flowMembers(roomId), user.id)
        && !(room.flow && advanceState({ room: flowRoom(room), members: flowMembers(roomId), tasks: flowTasks(roomId), passes: flowPasses(roomId), ...flowWaits }).open)) {
        throw new HttpError(403, 'not_assignee', 'errors.not_assignee_2');
      }
      const open = q.openTasks.get(roomId, room.stage).n;
      if (open && b.force !== true) throw new HttpError(409, 'open_tasks', 'errors.open_tasks', { open }, { open });
      // 넘기면서 다음 단계의 담당자를 함께 지목할 수 있어요(b.next, 선택). 새 단계의 첫 지정으로 남고, 받는 사람이 시작 방식을 골라 수락하거나 거절해요.
      const nominee = b.next ?? null;
      if (nominee !== null) {
        if (typeof nominee !== 'object' || !Number.isSafeInteger(nominee.targetId) || !q.member.get(roomId, nominee.targetId)
          || !inSpace(room.space_id, nominee.targetId) || q.userById.get(nominee.targetId)?.status !== 'active') {
          throw new HttpError(400, 'not_room_member', 'errors.not_room_member');
        }
        if (nominee.suggest !== undefined && !['fresh', 'handoff'].includes(nominee.suggest)) throw new HttpError(400, 'bad_setting', 'errors.bad_setting');
      }
      const take = nominee && takeOf(nominee, user);
      const next = stages[at + 1];
      const leftOwnerId = stages[at].assignment?.ownerId ?? null;
      q.setStage.run(next.id, now(), now(), roomId); // 단계가 바뀌면 앞 단계의 지정은 지워져요(db.js reset_stage_assignment)
      if (take) q.setStageAssignment.run(roomId, 1, user.id, null, null, null, take, null);
      else if (nominee) q.setStageAssignment.run(roomId, 1, null, null, nominee.targetId, user.id, null, nominee.targetId !== user.id && nominee.suggest ? nominee.suggest : null);
      stageMoved(roomId, user, { ...stages[at], ownerId: leftOwnerId }, next, nominee?.targetId ?? null);
      if (take) stageAccepted(roomId, user, next, take, null, null);
      if (nominee) notifyNominee(roomId, user, next, nominee.targetId);
      const out = roomOut(q.room.get(roomId));
      broadcastRoom(roomId, 'room.changed', out);
      // 방 목록에는 구성원에게 바뀐 한 줄만 보냅니다.
      const row = roomRow(roomId);
      for (const uid of audience(roomId)) sendTo(uid, { type: 'rooms.changed', room: row });
      return { room: out };
    })),
    // 글 찾기는 서버에 없습니다. 서버는 본문을 읽을 수 없어서, 앱이 받아 푼 글을 이 Mac 에서 찾습니다(docs/e2ee-design.md 5절).
  ];

  // 폰 앱(Capacitor)의 웹 화면 출처(APP_ORIGINS)인지. 이 출처의 요청은 받고, CORS 머리를 줍니다(docs/mobile-design.md 4.6).
  const appOriginSet = new Set(appOrigins.map((o) => trimSlash(String(o).trim().toLowerCase())).filter(Boolean));
  const appOrigin = (req) => appOriginSet.has(String(req.headers.origin || '').toLowerCase());
  // 브라우저가 다른 사이트의 웹 쪽에서 보낸 요청인지: 브라우저는 Origin 에 주소를 붙입니다. 폰 앱의 출처(APP_ORIGINS)만 받습니다.
  // Mac 앱(Electron 메인 프로세스의 fetch·WebSocket)은 Origin 을 보내지 않고, 값이 없거나 null·file:// 이면 그대로 받습니다.
  const browserOrigin = (req) => {
    const o = String(req.headers.origin || '');
    return !!o && o !== 'null' && !/^file:/i.test(o) && !appOrigin(req);
  };
  // ALLOWED_HOSTS 를 정했으면 그 이름으로 온 요청만 받습니다(다른 이름을 이 서버 IP 로 돌려 붙는 것을 막음).
  const hostAllowed = (req) => !hostSet || hostSet.has(String(req.headers.host || '').toLowerCase());
  // 요청 로그 한 줄: 방법·경로(번호는 가림)·상태·걸린 시간·사용자 번호. 5xx 와 느린 요청은 늘 남기고, 나머지는 requestLog 에 따릅니다.
  // 응답을 다 보내기 전에 끊긴 요청은 status 0 입니다. 파일을 올리고 받는 요청은 오래 걸리는 것이 정상이라 느린 요청으로 치지 않습니다.
  function logRequest(req, res, t0) {
    if (requestLog === 'off') return;
    const ms = Math.round(performance.now() - t0);
    const status = res.writableFinished ? res.statusCode : 0;
    const path = maskPath(req.url);
    const transfer = /\/files(\/|$)/.test(path) || path.startsWith('/download/');
    const failed = status >= 500 || !!res.failure;
    const slow = !transfer && ms >= slowMs;
    let want = failed || slow || requestLog === 'all';
    if (!want && requestLog === 'changes') want = path !== '/api/health' && (status >= 400 || !['GET', 'HEAD'].includes(req.method));
    if (!want) return;
    logLine(failed ? 'error' : slow ? 'warn' : 'info', 'request', {
      method: req.method, path, status, ms, ...(slow ? { slow: true } : {}), ...(req.userId ? { user: req.userId } : {}), ...(res.failure ? { err: res.failure } : {}),
    });
  }
  // 로그인 없는 받기 주소(POST /hooks/…, 보안 검토 7번): 서명을 확인하기 전에 본문을 천천히 보내는 연결 몇 개로 정상 웹훅이 모두 503 이 되지 않게
  // IP 마다 동시에 svcHookPerIp 개까지만 받고(넘으면 429), 본문은 svcHookBodyMs 안에 다 받아야 해요(넘으면 연결을 끊음). 브라우저 왕복(GET /o/…)은 그대로예요.
  const hookInflight = new Map(); // IP 묶음(ipGroup) → 받는 중인 수
  async function hookGuard(req, res, refuse, run) {
    if (req.method !== 'POST') return run();
    const ip = ipKey(req); // IPv6 는 /64 로 묶어 세요(fix-review 12)
    req.hookIp = ip; // 공급자 받기(connectors/github.js)도 같은 묶음으로 공평하게 나눠요
    const n = hookInflight.get(ip) || 0;
    if (n >= svcHookPerIp) { res.setHeader('Connection', 'close'); return void refuse(429, 'too_many', 'errors.too_many_4'); }
    hookInflight.set(ip, n + 1);
    const deadline = setTimeout(() => { if (!req.complete) { res.failure = { name: 'BodyTimeout' }; req.destroy(); } }, svcHookBodyMs);
    deadline.unref?.();
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(deadline);
      const left = (hookInflight.get(ip) || 1) - 1;
      if (left > 0) hookInflight.set(ip, left); else hookInflight.delete(ip);
    };
    try {
      return await run();
    } finally {
      // 거절(413 등)한 뒤 남은 본문을 흘려 버리는 동안에도 IP 자리와 svcHookBodyMs 마감을 그대로 쥐어요(fix-review 12):
      // 큰 본문을 보내는 연결 여럿으로 자리·마감을 비켜 가며 연결을 오래 붙잡지 못하게. 본문이 다 오거나 연결이 닫히면 놓아요.
      // 답을 다 보낸 뒤에 연결이 닫히면 Node 는 req 에 알려 주지 않아(req 의 'close' 가 오지 않음) 연결(socket)에서 봐요. 이어 쓰는 연결에 듣는 것이 쌓이지 않게 놓을 때 떼요.
      const { socket } = req;
      const done = () => { req.off('end', done); socket.off('close', done); release(); };
      if (req.complete || req.destroyed || socket.destroyed) release();
      else { req.once('end', done); socket.once('close', done); }
    }
  }
  const siteCounts = createSiteCounts({ db, now: clock, ipOf: ipKey, onError: (e) => logLine('error', 'site_counts_failed', { err: errInfo(e) }) });
  const handler = async (req, res) => {
    const t0 = performance.now();
    res.once('close', () => { try { logRequest(req, res, t0); } catch {} });
    res.setHeader('Cache-Control', 'no-store');
    req.locale = requestLocale(req); // Content-Language 에서 고른 언어 코드(헤더가 없으면 'ko'). 오류 문구·메일·알림이 이 언어를 따라요.
    const refuse = (status, code, key) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { code, message: errorText(req.locale, key) } }));
    };
    if (!hostAllowed(req)) return void refuse(421, 'bad_host', 'errors.bad_host_2');
    // 접속 주소마다 요청 수 제한(스크립트가 여러 계정·토큰 없이 몰아 부르는 것). 웹훅 받기(/hooks/)는 GitHub 같은 곳이 여러 회사 몫을
    // 같은 주소에서 보내므로 여기서 세지 않고 받기 주소마다 따로 세요(svcTriggers·공급자 모듈).
    if (!String(req.url).startsWith('/hooks/')) {
      const wait = takeToken(`ip:${ipKey(req)}`, LIM.ipRequestsPerMinute, LIM.ipRequestsBurst);
      if (wait) {
        res.setHeader('Retry-After', String(wait));
        if (!req.complete) drainBody(req);
        return void refuse(429, 'too_fast', 'errors.too_fast_5');
      }
    }
    // 폰 앱 출처에만 CORS 머리를 줍니다. 로그인은 쿠키가 아니라 Authorization: Bearer 라 자격 증명(쿠키) 허용은 주지 않습니다.
    res.setHeader('Vary', 'Origin');
    if (appOrigin(req)) {
      res.setHeader('Access-Control-Allow-Origin', String(req.headers.origin));
      res.setHeader('Access-Control-Expose-Headers', CORS_EXPOSE_HEADERS);
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE', 'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS, 'Access-Control-Max-Age': '600' });
        return void res.end();
      }
    }
    if (browserOrigin(req) && !['GET', 'HEAD'].includes(req.method)) return void refuse(403, 'cross_site', 'errors.cross_site');
    // 서비스 봇 웹훅 받기(svcTriggers.js): 로그인 없이 서명으로만 받아요. 본문은 기록하지 않아요(요청 기록의 경로도 /hooks/sb/:id 로 가림).
    // 외부 연결 공급자의 로그인 없는 주소(svcConnect.js pathHandler): GitHub 앱 웹훅 /hooks/github-app·브라우저 왕복 /o/github/…, GitLab·Jira 받기 /hooks/gitlab/:연결·/hooks/jira/:연결,
    // Slack 받기·버튼 /hooks/slack/:연결/:봇(/actions)·설치 /o/slack/callback
    // 받기는 서명으로만 받고, 본문은 기록하지 않아요(오류 기록도 이름·코드만).
    const svcPath = serviceBots && svcConnectors ? svcConnect.pathHandler(req.method, String(req.url).split('?')[0]) : null;
    if (svcPath) {
      try {
        await hookGuard(req, res, refuse, () => svcPath(req, res));
      } catch (e) {
        res.failure = { name: e?.name || 'Error', ...(e?.code ? { code: e.code } : {}) };
        if (!res.headersSent) refuse(500, 'server_error', 'errors.server_error');
      }
      return;
    }
    const svcHook = /^\/hooks\/sb\/([^/?]*)$/.exec(String(req.url).split('?')[0]);
    if (svcHook) {
      try {
        await hookGuard(req, res, refuse, () => svcTrig.handleHook(req, res, svcHook[1]));
      } catch (e) {
        // 오류의 문구에 본문 조각이 섞일 수 있어(JSON 해석 오류 등) 이름·코드만 남겨요.
        res.failure = { name: e?.name || 'Error', ...(e?.code ? { code: e.code } : {}) };
        if (!res.headersSent) refuse(500, 'server_error', 'errors.server_error');
      }
      return;
    }
    const path = String(req.url).split('?')[0];
    if (['GET', 'HEAD'].includes(req.method) && !path.startsWith('/api/')) {
      // 공식 사이트(소개·문서·정책 페이지와 그 파일)는 공식 주소로 온 요청에만 냅니다(ROOM_OFFICIAL_SITE).
      // 직접 운영하는 서버는 설치 안내(/install, / 는 그리로 보냄)와 설치 스크립트만 내고, 그 밖의 사이트 경로는 없는 주소로 답합니다.
      const official = officialSiteFor(req);
      if (official && path.startsWith('/ohabout-assets/')) {
        try { return await serveOhaboutAsset(req, res, path.slice('/ohabout-assets/'.length)); }
        catch (error) { return fileFail(req, res, error); }
      }
      const query = String(req.url).slice(path.length);
      if (official) {
        // 언어 전환(/lang?to=ko&next=/features): 고른 언어를 쿠키로 남기고 그 언어의 같은 페이지로 보내요. 보낼 주소는 사이트 경로 표에서 새로 만들어요(열린 리다이렉트 없음).
        if (path === '/lang') {
          const choice = languageSwitch(new URLSearchParams(query));
          if (!choice) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            return void res.end('Unsupported language\n');
          }
          res.writeHead(302, { Location: choice.location, 'Set-Cookie': langCookie(choice.lang), 'Cache-Control': 'private, no-store' });
          return void res.end();
        }
        // README 의 다운로드·방문 수 배지. 수가 작아 보이지 않을 때는 1×1 투명 그림이에요.
        const badge = /^\/badge\/(downloads|visits)\.svg$/.exec(path)?.[1];
        if (badge) {
          res.writeHead(200, countBadgeHeaders);
          return void res.end(req.method === 'HEAD' ? undefined : countBadge(badge, new URLSearchParams(query).get('lang'), siteCounts.shown()[badge]));
        }
        // 옛 '/en/…' 주소는 영어가 기본 주소가 되면서 '/…' 로 옮겼어요.
        const moved = legacyDefaultLangPath(path);
        if (moved) {
          res.writeHead(301, { Location: moved + query });
          return void res.end();
        }
        // 쿠키가 ko 이거나(쿠키가 없으면) 한국 IP·한국어 브라우저인 방문자가 영어 주소의 사이트 페이지를 열면 /ko… 로 보내요(en 쿠키와 검색 로봇은 제외). 방문자마다 달라서 캐시에 남기지 않아요.
        const visit = sitePageRoute(path) ? visitorLang(req, { official, krRanges }) : null;
        if (visit?.redirect) {
          res.writeHead(302, { Location: visit.redirect, 'Cache-Control': 'private, no-store', Vary: VARY_LANG });
          return void res.end();
        }
      }
      const page = official ? ohaboutRoute(path) : null;
      const selfInstall = !official && (path === '/' || path === '/install');
      if (page || selfInstall || path === '/install.sh') {
        // 요청 호스트 검증은 공개 페이지에도 적용하고, 요청에서 구한 주소는 같은 서버에 연결하는 설치 스크립트와 설치 안내에만 씁니다.
        let origin;
        try { origin = originOf(req); } catch (error) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          return void res.end(`${error.message}\n`);
        }
        if (path === '/install.sh') {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          return void res.end(req.method === 'HEAD' ? undefined : installScript(origin, installLang(new URLSearchParams(String(req.url).slice(path.length)).get('lang'))));
        }
        if (selfInstall) {
          if (path === '/') {
            res.writeHead(302, { Location: '/install' });
            return void res.end();
          }
          const lang = pageLang(req);
          res.writeHead(200, { ...installPageHeaders, Vary: VARY_LANG, 'Content-Language': lang });
          return void res.end(req.method === 'HEAD' ? undefined : installPage({ origin, info: release()?.info, approval: signupApproval(), lang }));
        }
        const location = legacyOhaboutPath(page, new URLSearchParams(query.slice(1)));
        if (location) {
          res.writeHead(302, { Location: location });
          return void res.end();
        }
        const html = req.method === 'HEAD' ? undefined : renderOhaboutPage({
          ...page, info: release()?.info, approval: signupApproval(), counts: siteCounts.shown(),
        });
        // 영어 주소는 쿠키·IP·브라우저 언어에 따라 /ko… 로 보내질 수 있어서 공유 캐시에 남기지 않아요. /ko… 는 늘 같아요.
        res.writeHead(200, {
          ...ohaboutPageHeaders, 'Content-Language': page.lang,
          ...(page.lang === DEFAULT_SITE_LANG ? { Vary: VARY_LANG, 'Cache-Control': 'private, no-cache' } : {}),
        });
        siteCounts.visit(req);
        return void res.end(html);
      }
      const info = official && publicInfoPage(path, { supportEmail: contactEmail,
        accountDeletionEnabled, accountRecoveryEnabled, feedbackKeepDays, reportKeepDays, backupDays: backupRoot ? backupKeep : 0 });
      if (info) {
        res.writeHead(200, sitePageRoute(path).lang === DEFAULT_SITE_LANG ? { ...publicInfoHeaders, Vary: VARY_LANG } : publicInfoHeaders);
        siteCounts.visit(req);
        return void res.end(req.method === 'HEAD' ? undefined : info);
      }
    }
    // 초대 안내와 앱 배포 파일
    if (['GET', 'HEAD'].includes(req.method) && !path.startsWith('/api/')) {
      if (path === '/invite') {
        const lang = pageLang(req);
        res.writeHead(200, { ...invitePageHeaders, Vary: VARY_LANG, 'Content-Language': lang });
        return void res.end(req.method === 'HEAD' ? undefined : invitePageFor(lang));
      }
      // 서비스 봇 "ohabout에서 열기"(svcConnect.js): 내용·토큰 없이 앱 열기·설치 안내만
      if (serviceBots && svcConnectors && SVC_RUN_PATH.test(path)) {
        const lang = pageLang(req);
        res.writeHead(200, { ...svcOpenPageHeaders, 'Content-Language': lang });
        return void res.end(req.method === 'HEAD' ? undefined : svcOpenPageFor(lang));
      }
    }
    if (req.method === 'GET' && !path.startsWith('/api/')) {
      const published = release();
      const info = published?.info;
      if (path === '/download/version.json' && info) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        // 분리 서명은 공백을 포함한 원본 바이트 전체를 검증합니다.
        return void res.end(published.bytes);
      }
      // 배포자가 서명한 값(version.json.sig)이 있으면 내줍니다. 앱이 공개 키로 version.json 의 진위를 확인하는 데 씁니다.
      if (path === '/download/version.json.sig' && info) {
        const sig = join(downloadDir, 'version.json.sig');
        let st = null;
        try { st = statSync(sig); } catch {}
        if (st?.isFile() && st.size > 0 && st.size <= 16 * 1024) {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': st.size });
          return void createReadStream(sig).pipe(res);
        }
      }
      // 올려 둔 그 파일 하나만 내줍니다(다른 경로는 읽지 않음).
      if (info && path === `/download/${info.file}`) {
        const file = join(downloadDir, info.file);
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': statSync(file).size });
        if (officialSiteFor(req)) siteCounts.download(req, res);
        return void createReadStream(file).pipe(res);
      }
    }
    // 브라우저로 연 없는 주소: 사람이 읽는 페이지로 답해요. 끝에 / 가 붙은 우리 페이지는 붙지 않은 주소로 보내요(초대 링크의 # 뒤는 브라우저가 이어 줘요).
    // API(/api/)·웹훅(/hooks/)과 HTML 을 원하지 않는 요청은 아래에서 지금처럼 JSON 으로 답해요.
    if (wantsHtml(req) && !/^\/(api|hooks)(\/|$)/.test(path)) {
      const official = officialSiteFor(req), trimmed = trimSlash(path);
      if (trimmed !== path && (['/invite', '/install'].includes(trimmed) || (official && sitePageRoute(trimmed)) || (serviceBots && svcConnectors && SVC_RUN_PATH.test(trimmed)))) {
        res.writeHead(301, { Location: trimmed + String(req.url).slice(path.length) });
        return void res.end();
      }
      const lang = pageLang(req);
      res.writeHead(404, { ...notFoundPageHeaders, Vary: VARY_LANG, 'Content-Language': lang });
      return void res.end(req.method === 'HEAD' ? undefined : notFoundPage({ lang, official }));
    }
    // 개선 요청 첨부: 올리기(작성자 본인, 그 요청에 5개까지)와 받기(서버 관리자와 작성자). 이름은 X-File-Name 헤더(URL 인코딩)로 받습니다.
    const feedbackRoute = String(req.url).split('?')[0].match(/^\/api\/feedback\/(\d+)\/files(?:\/([\w-]+))?$/);
    if (feedbackRoute && ['POST', 'GET'].includes(req.method)) {
      try {
        const user = auth(req);
        const fb = q.feedback.get(Number(feedbackRoute[1]));
        // 남의 요청은 있는지도 알려 주지 않습니다(관리자는 받기만 할 수 있음).
        if (!fb || (fb.user_id !== user.id && !(req.method === 'GET' && user.is_admin))) throw new HttpError(404, 'no_feedback', 'errors.no_feedback');
        if (req.method === 'GET' && feedbackRoute[2]) {
          const f = q.feedbackFile.get(feedbackRoute[2], fb.id);
          if (!f || !existsSync(feedbackPath(f))) throw new HttpError(404, 'no_file', 'errors.no_file');
          res.writeHead(200, {
            'Content-Type': f.mime, 'Content-Length': f.size, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'",
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
          });
          return void createReadStream(feedbackPath(f)).pipe(res);
        }
        if (req.method === 'POST' && !feedbackRoute[2]) {
          const { name, ext } = feedbackFileName(req.headers['x-file-name']);
          const type = FEEDBACK_TYPES[ext];
          if (!name || !type) throw new HttpError(415, 'bad_type', 'errors.bad_type');
          if (q.feedbackFiles.all(fb.id).length >= FEEDBACK_LIMITS.files) throw new HttpError(409, 'too_many_files', 'errors.too_many_files_2', undefined, { max: FEEDBACK_LIMITS.files });
          const declared = Number(req.headers['content-length'] || 0);
          const tooLarge = () => new HttpError(413, 'file_too_large', 'errors.file_too_large', undefined, { floor: Math.floor(LIM.feedbackFileMax / 1024 / 1024) });
          if (declared > LIM.feedbackFileMax) throw tooLarge();
          const slot = beginUpload(user.id, declared, true);
          const id = crypto.randomBytes(16).toString('hex');
          const tmp = join(tmpRoot, `${id}.part`);
          let size = 0;
          let fh = null;
          let saved = false;
          let head = Buffer.alloc(0);
          let checked = false;
          const checkHead = () => {
            checked = true;
            if (!type.sniff(head)) throw new HttpError(415, 'bad_type', 'errors.bad_type_2', undefined, { name, ext });
          };
          try {
            fh = await open(tmp, 'wx', 0o600);
            for await (const c of req.iterator({ destroyOnReturn: false })) {
              size += c.length;
              if (size > LIM.feedbackFileMax) throw tooLarge();
              slot.add(c.length);
              if (!checked) {
                head = Buffer.concat([head, c.subarray(0, 16 - head.length)]);
                if (head.length >= 16) checkHead(); // 앞부분 서명은 처음 받은 조각에서 바로 확인합니다(맞지 않으면 더 받지 않음).
              }
              await fh.write(c);
            }
            await fh.close();
            fh = null;
            if (!size) throw new HttpError(400, 'empty', 'errors.empty_2');
            if (!checked) checkHead();
            // 동시에 올린 파일이 5개를 넘지 않게 저장 직전에 다시 셉니다.
            requireSession(user.s_key);
            if (q.feedbackFiles.all(fb.id).length >= FEEDBACK_LIMITS.files) throw new HttpError(409, 'too_many_files', 'errors.too_many_files_2', undefined, { max: FEEDBACK_LIMITS.files });
            const row = { id, feedback_id: fb.id };
            mkdirSync(join(feedbackRoot, String(fb.id)), { recursive: true });
            renameSync(tmp, feedbackPath(row));
            q.insertFeedbackFile.run(id, fb.id, name, type.mime, size, `${fb.id}/${id}`, now());
            saved = true;
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            return void res.end(JSON.stringify({ file: { id, name, mime: type.mime, size } }));
          } catch (e) {
            if (fh) await fh.close().catch(() => {});
            rmSync(tmp, { force: true });
            throw e;
          } finally {
            slot.end(saved);
          }
        }
        throw new HttpError(404, 'not_found', 'errors.not_found');
      } catch (e) {
        return fileFail(req, res, e);
      }
    }
    const dropRoute = String(req.url).split('?')[0].match(/^\/api\/me\/drops(?:\/([0-9a-f]{32}))?$/);
    if (dropRoute && (dropRoute[1] ? ['GET', 'DELETE'].includes(req.method) : req.method === 'POST')) {
      try {
        return await dropRequest(req, res, dropRoute[1] || '');
      } catch (e) {
        return fileFail(req, res, e);
      }
    }
    const fileRoute = String(req.url).split('?')[0].match(/^\/api\/rooms\/(\d+)\/files(?:\/([\w-]+))?$/);
    if (fileRoute && ['POST', 'GET', 'DELETE'].includes(req.method)) {
      try {
        const user = auth(req);
        const roomId = Number(fileRoute[1]);
        if (req.method === 'POST' && !fileRoute[2]) {
          if (dmContactBlocked(visibleRoom(roomId, user.id), user.id)) throw dmUnavailable();
          requireMember(roomId, user.id);
          requireWritable(roomId);
          const uploadId = String(req.headers['x-upload-id'] || '');
          if (uploadId && !/^[0-9a-f]{64}$/.test(uploadId)) throw new HttpError(400, 'bad_upload_id', 'errors.bad_upload_id');
          const declared = Number(req.headers['content-length'] || 0);
          const tooLarge = () => new HttpError(413, 'file_too_large', 'errors.file_too_large', undefined, { floor: Math.floor(LIM.fileMax / 1024 / 1024) });
          if (declared > LIM.fileMax) throw tooLarge();
          // 사람별 횟수·총량, 붙이지 않은 파일 수, 서버 전체 저장 공간을 먼저 확인합니다(넘으면 이유를 알려 거절).
          const lookup = () => uploadId && q.fileByUpload.get(roomId, user.id, uploadId);
          const replay = !!lookup();
          const slot = beginUpload(user.id, declared, false, replay);
          const id = crypto.randomBytes(16).toString('hex');
          const tmp = join(tmpRoot, `${id}.part`);
          let size = 0;
          const digest = uploadId ? crypto.createHash('sha256') : null;
          let fh = null;
          let saved = false;
          try {
            // 본문을 메모리에 모으지 않고 임시 파일에 흘려 쓰면서 크기를 셉니다. 한도를 넘으면 바로 그만 받고 지웁니다.
            if (!replay) fh = await open(tmp, 'wx', 0o600);
            for await (const c of req.iterator({ destroyOnReturn: false })) {
              size += c.length;
              if (size > LIM.fileMax) throw tooLarge();
              slot.add(c.length);
              digest?.update(c);
              if (fh) await fh.writeFile(c);
            }
            if (fh) await fh.close();
            fh = null;
            if (!size) throw new HttpError(400, 'empty', 'errors.empty_2');
            // 내용은 앱이 파일마다 새 열쇠로 잠가 올린 것입니다. 이름과 종류는 받지 않고(글 안에 잠겨 있음) 크기만 적어 둡니다.
            if (uploadId && uploadId !== digest.digest('hex')) throw new HttpError(409, 'upload_mismatch', 'errors.upload_mismatch');
            const f = { id, room_id: roomId, size };
            // 본문을 받는 사이에 방이 삭제·보관됐거나 내가 나갔을 수 있어 다시 확인합니다(없는 방의 첨부 폴더에 파일이 남지 않게).
            // 여기부터 줄을 넣을 때까지는 기다리는 곳이 없어 그사이에 방이 바뀌지 않습니다.
            requireSession(user.s_key);
            if (dmContactBlocked(visibleRoom(roomId, user.id), user.id)) throw dmUnavailable();
            requireMember(roomId, user.id);
            requireWritable(roomId);
            const prior = lookup();
            if (prior && existsSync(filePath(prior))) {
              if (!replay) rmSync(tmp, { force: true });
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              return void res.end(JSON.stringify({ file: fileOut(prior) }));
            }
            if (replay || prior) throw new HttpError(409, 'file_changed', 'errors.file_changed');
            mkdirSync(join(fileRoot, String(roomId)), { recursive: true });
            renameSync(tmp, filePath(f));
            try {
              q.insertFile.run(f.id, roomId, size, user.id, uploadId || null, now());
            } catch (e) {
              // 줄을 넣지 못했으면 옮긴 파일을 지웁니다(가리키는 줄이 없는 파일이 디스크에 남지 않게). 방이 없어서였다면 방을 찾을 수 없다고 알립니다.
              rmSync(filePath(f), { force: true });
              if (!q.room.get(roomId)) {
                try { rmSync(join(fileRoot, String(roomId)), { recursive: true, force: true }); } catch {}
                throw new HttpError(404, 'no_room', 'errors.no_room');
              }
              throw e;
            }
            saved = true;
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            return void res.end(JSON.stringify({ file: fileOut(f) }));
          } catch (e) {
            if (fh) await fh.close().catch(() => {});
            rmSync(tmp, { force: true });
            throw e;
          } finally {
            slot.end(saved);
          }
        }
        // 아직 글에 붙이지 않은 내 파일을 지웁니다(입력칸에서 붙인 파일을 뺄 때). 글에 붙은 파일은 글을 지울 때 함께 지워집니다.
        if (req.method === 'DELETE' && fileRoute[2]) {
          const f = q.file.get(fileRoute[2]);
          if (!f || f.room_id !== roomId || f.message_id || f.uploaded_by !== user.id) throw new HttpError(404, 'no_file', 'errors.no_file');
          removeFile(f);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          return void res.end(JSON.stringify({ ok: true }));
        }
        if (req.method === 'GET' && fileRoute[2]) {
          const room = visibleRoom(roomId, user.id); // 방을 볼 수 있는 사람만 첨부를 받을 수 있습니다.
          const f = q.file.get(fileRoute[2]);
          // 아직 글에 붙이지 않은 파일은 올린 사람만 받을 수 있습니다(보내기 전에 입력칸에서 미리 보는 데 씁니다).
          const pendingMine = f && !f.message_id && f.uploaded_by === user.id;
          // 내가 받을 수 없는 글(방에 들어오기 전의 글, 구성원이 아닌 방의 글)에 붙은 파일은 없는 파일로 답합니다.
          const owner = f?.message_id ? q.message.get(f.message_id) : null;
          const mine = pendingMine || (owner && owner.room_id === roomId && (canRead(owner, user.id) || hasThreadCopy(owner, user.id))
            && (isDm(room) || !q.hasBlock.get(user.id, owner.author_id)));
          if (!f || f.room_id !== roomId || !mine || !existsSync(filePath(f))) throw new HttpError(404, 'no_file', 'errors.no_file');
          // 잠긴 바이트를 그대로 내줍니다(이름·종류는 서버가 모릅니다). X-Message-Id: 이 파일이 붙은 글(앱이 그 글을 풀어 파일의 열쇠를 찾는 데 씁니다).
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': f.size, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'attachment', ...(f.message_id ? { 'X-Message-Id': String(f.message_id) } : {}) });
          return void createReadStream(filePath(f)).pipe(res);
        }
        throw new HttpError(404, 'not_found', 'errors.not_found');
      } catch (e) {
        return fileFail(req, res, e);
      }
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      let url;
      try { url = new URL(req.url, 'http://x'); } catch { throw new HttpError(400, 'bad_url', 'errors.bad_url'); }
      // 종단간 암호화 전의 앱(통신 판 번호가 3보다 낮은 앱)의 요청은 받지 않고 업데이트를 알립니다.
      // /api/health 만은 답합니다(옛 앱이 새 버전이 올라왔는지 보고 스스로 업데이트할 수 있게).
      if (url.pathname.startsWith('/api/') && url.pathname !== '/api/health' && !(Number(req.headers['x-room-proto']) >= PROTO_E2EE)) throw new HttpError(426, 'update_required', 'errors.update_required');
      const route = routes.find(([m, re]) => m === req.method && re.test(url.pathname));
      if (!route) throw new HttpError(404, 'not_found', 'errors.not_found');
      const params = url.pathname.match(route[1]).slice(1);
      const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readJson(req) : {};
      const out = await route[2](req, body, params, url, res);
      if (res.writableEnded) return;
      const text = JSON.stringify(out);
      // 자주 그대로 다시 받는 읽기(방 목록 등): 본문의 해시를 ETag 로 주고, 앱이 받아 둔 값(If-None-Match)과 같으면 본문 없이 304 로 답해요.
      // 처리는 그대로 하므로(본문만 생략) 결과는 같아요. 앞단 압축(Caddy encode)이 붙인 W/ 와 -gzip 같은 꼬리는 떼고 견줘요.
      if (req.method === 'GET' && text.length >= ETAG_MIN_BYTES) {
        const tag = `"${crypto.createHash('sha1').update(text).digest('base64url')}"`;
        res.setHeader('ETag', tag);
        if (etagMatches(req.headers['if-none-match'], tag)) {
          res.writeHead(304);
          return void res.end();
        }
      }
      res.writeHead(200);
      res.end(text);
    } catch (err) {
      const e = diskFullError(err);
      const status = e.status || 500;
      if (!e.status && clientGone(req, res, e)) return; // 상대가 끊은 연결
      if (status === 500) res.failure = errInfo(e); // 요청 로그 한 줄에 함께 남깁니다.
      if (!req.complete) drainBody(req, 8 * 1024 * 1024); // 너무 큰 본문(413)도 사유를 받을 수 있게
      // 429 에는 다시 해도 되는 때(초)를 Retry-After 로도 알려요(스크립트·프록시가 읽게).
      const retryAfter = status === 429 ? e.retryAfter ?? e.detail?.retryAfter : undefined;
      if (Number.isFinite(retryAfter) && retryAfter > 0) res.setHeader('Retry-After', String(Math.ceil(retryAfter)));
      res.writeHead(status);
      // 서버 안에서 난 오류(DB 오류 등)는 오류 이름도 내용도 싣지 않습니다(server_error 와 안내 문구만).
      res.end(JSON.stringify({ error: { code: e.status ? e.code || 'server_error' : 'server_error', message: errorMessage(req, e), ...(e.status && e.detail ? { detail: e.detail } : {}) } }));
    }
  };
  // 인증서와 키(ROOM_TLS_CERT·ROOM_TLS_KEY)가 있으면 HTTPS 로 직접 뜹니다(WebSocket 도 같은 서버라 wss 가 됨). 없으면 HTTP.
  const server = tls ? https.createServer({ cert: readFileSync(tls.cert), key: readFileSync(tls.key) }, handler) : http.createServer(handler);
  // 느리게 보내며 연결을 붙잡는 요청과 너무 많은 연결을 막습니다.
  server.headersTimeout = 15e3;
  // 앞단(Caddy)은 쉬는 연결을 2분 동안 다시 써요. 여기서 먼저 닫으면(Node 기본 5초) 막 닫힌 연결로 온 보내기 요청이 드물게 502 로 실패해, 앞단보다 늦게 닫아요.
  // 앞단 없이 바로 여는 서버는 그대로 둬요(쉬는 연결로 자리를 오래 붙잡지 못하게).
  if (trustProxy) server.keepAliveTimeout = 130e3;
  server.requestTimeout = 300e3;
  server.maxConnections = 2000;

  // 소켓 메시지 하나의 상한: 원격 내 AI 메시지만 remoteBodyMax 까지 받고, 그 밖의 메시지는 SOCKET_MSG_MAX(64KB)를 넘으면 버립니다.
  const wss = new WebSocketServer({ noServer: true, path: '/ws', maxPayload: Math.max(SOCKET_MSG_MAX, LIM.remoteBodyMax + 1024), verifyClient: ({ req }) => hostAllowed(req) && !browserOrigin(req) });
  // 업그레이드 요청은 모두 /ws 의 처리기가 받습니다. /ws 가 아닌 다른 경로는 그 처리기가 400 으로 거절합니다.
  // 인증 전 소켓 자리(접속 주소마다 pendingSocketsPerIp 개): 붙기만 하고 인증하지 않는 연결로 자리를 채우지 못하게 합니다.
  // - 자리는 인증 메시지를 받거나 소켓이 닫히면 바로 비고, 인증하지 않고 authWaitMs 를 넘긴 소켓은 4400(auth_timeout)으로 닫습니다.
  // - 자리가 꽉 찼을 때 새 연결은 바로 1013 으로 닫지 않고, WebSocket 으로 바꾸기 전에 잠깐(도착부터 authWaitMs 까지) 줄을 세웁니다.
  //   회사 NAT 뒤의 앱 수백 개가 서버를 다시 켠 직후 한꺼번에 붙어도, 앞의 연결이 인증하는 대로(왕복 한 번) 자리가 비어 차례로 붙습니다.
  //   기다리는 연결은 HTTP 요청만 받아 둔 상태(소켓 객체·타이머 없음)이고, 주소마다 queuedSocketsPerIp, 서버 전체 queuedSocketsTotal 까지만 둡니다.
  // - 인증하지 않고 시간을 넘긴 소켓이 preAuthStrikeWindowMs 안에 preAuthStrikes 번 나온 주소는 preAuthStrikeMs 동안 줄을 세우지 않습니다
  //   (예전처럼 자리가 없으면 바로 1013). 오래 머문 소켓 하나로 같은 NAT 뒤 모두가 1분 동안 줄을 못 서지 않게 몇 번을 봐요.
  //   그래서 인증하지 않는 연결을 쏟아붓는 주소가 붙잡는 소켓은 처음 몇 번의 authWaitMs 뒤로 예전과 같은 pendingSocketsPerIp 개예요.
  //   세어 두는 주소 수는 preAuthStrikeAddrs 까지예요(넘으면 가장 오래 바뀌지 않은 주소부터 잊어 메모리가 끝없이 늘지 않음).
  const preAuth = new Map(); // 접속 주소 -> { n: 차지한 자리 수, queue: 자리를 기다리는 연결 }
  const preAuthStrikes = strikeBook({ strikes: LIM.preAuthStrikes, windowMs: LIM.preAuthStrikeWindowMs, penaltyMs: LIM.preAuthStrikeMs, cap: LIM.preAuthStrikeAddrs });
  let preAuthQueued = 0; // 서버 전체에서 자리를 기다리는 연결 수
  const preAuthGate = (ip) => {
    let g = preAuth.get(ip);
    if (!g) preAuth.set(ip, (g = { n: 0, queue: [] }));
    return g;
  };
  const preAuthTidy = (ip, g) => { if (!g.n && !g.queue.length) preAuth.delete(ip); };
  const preAuthStruck = (ip) => preAuthStrikes.struck(ip);
  const preAuthStrike = (ip) => preAuthStrikes.strike(ip);
  // 자리를 주지 않는 연결: 예전과 같이 WebSocket 으로 바꾼 뒤 1013 으로 닫습니다(앱은 1013 을 받으면 간격을 두고 다시 붙음).
  function refuseUpgrade(req, socket, head) {
    if (socket.destroyed) return;
    wss.handleUpgrade(req, socket, head, (ws) => { ws.on('error', () => {}); shut(ws, 1013, 'try_again_later'); });
  }
  // 자리 하나를 차지하고 WebSocket 으로 바꿉니다. 자리는 인증 메시지를 받거나(연결 처리기) 소켓이 닫히면 비웁니다.
  function admitUpgrade(req, socket, head, ip, arrived) {
    const g = preAuthGate(ip);
    g.n += 1;
    const slot = {
      arrived,
      done: false,
      release() {
        if (slot.done) return;
        slot.done = true;
        g.n -= 1;
        preAuthPump(ip, g);
        preAuthTidy(ip, g);
      },
    };
    socket.once('close', slot.release); // 바꾸지 못한 업그레이드(잘못된 경로·헤더)도 닫히면 자리를 돌려줌
    wss.handleUpgrade(req, socket, head, (ws) => { req.preAuthSlot = slot; wss.emit('connection', ws, req); });
  }
  // 자리가 비면 줄의 맨 앞부터 들입니다. 그 주소가 시간을 넘긴 소켓을 냈으면 줄을 모두 1013 으로 돌려보냅니다.
  function preAuthPump(ip, g) {
    const struck = preAuthStruck(ip);
    while (g.queue.length && (struck || g.n < LIM.pendingSocketsPerIp)) {
      const e = g.queue.shift();
      preAuthQueued -= 1;
      const head = unqueue(e);
      if (e.socket.destroyed) continue;
      if (struck) refuseUpgrade(e.req, e.socket, head);
      else admitUpgrade(e.req, e.socket, head, ip, e.arrived);
    }
  }
  // 줄에서 뺄 때: 기다리는 동안 붙인 처리기를 떼고, 그동안 받은 바이트를 head 뒤에 붙여 ws 에 넘깁니다(같은 틱에 ws 가 받기 시작).
  function unqueue(e) {
    clearTimeout(e.timer);
    e.socket.removeListener('close', e.gone);
    e.socket.removeListener('end', e.ended);
    e.socket.removeListener('data', e.onData);
    return e.extra.length ? Buffer.concat([e.head, ...e.extra]) : e.head;
  }
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {}); // 기다리는 동안 상대가 끊어도 서버가 죽지 않게(바꾼 뒤에는 ws 가 따로 받음)
    const ip = ipKey(req);
    const arrived = Date.now();
    const g = preAuthGate(ip);
    if (g.n < LIM.pendingSocketsPerIp) return void admitUpgrade(req, socket, head, ip, arrived);
    if (preAuthStruck(ip) || g.queue.length >= LIM.queuedSocketsPerIp || preAuthQueued >= LIM.queuedSocketsTotal) {
      preAuthTidy(ip, g);
      return void refuseUpgrade(req, socket, head);
    }
    const e = { req, socket, head, arrived, extra: [], bytes: 0, timer: null };
    e.gone = () => { // 기다리다 상대가 끊음
      const i = g.queue.indexOf(e);
      if (i < 0) return;
      g.queue.splice(i, 1);
      preAuthQueued -= 1;
      unqueue(e);
      preAuthTidy(ip, g);
    };
    // 기다리는 동안에도 소켓을 읽어야 상대가 끊은 것(FIN)을 알아챕니다. 앱은 101 을 받기 전에 아무것도 보내지 않으므로, 받은 것은 넘겨주기만 하고 4KB 를 넘으면 끊습니다.
    e.ended = () => socket.destroy();
    e.onData = (chunk) => {
      e.extra.push(chunk);
      e.bytes += chunk.length;
      if (e.bytes > 4096) socket.destroy();
    };
    e.timer = setTimeout(() => { // authWaitMs 안에 자리가 나지 않음
      const i = g.queue.indexOf(e);
      if (i < 0) return;
      g.queue.splice(i, 1);
      preAuthQueued -= 1;
      const rest = unqueue(e);
      preAuthTidy(ip, g);
      refuseUpgrade(req, socket, rest);
    }, authWaitMs);
    socket.once('close', e.gone);
    socket.once('end', e.ended);
    socket.on('data', e.onData);
    g.queue.push(e);
    preAuthQueued += 1;
  });
  server.on('clientError', (err, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); });
  wss.on('error', () => {});
  wss.on('connection', (ws, req) => {
    ws.on('error', () => {}); // 잘못된 프레임(너무 큰 메시지 등)으로 서버가 죽지 않게
    let token = null;
    let proto = 0;
    try {
      const params = new URL(req.url, 'http://x').searchParams;
      token = params.get('token');
      proto = Number(params.get('proto')) || 0;
    } catch {}
    // 주소에 토큰을 실어 붙는 방식은 받지 않습니다(토큰이 서버·프록시의 접속 기록에 남음). 통신 판 3 의 앱은 아래의 첫 메시지로 인증합니다.
    // 옛 앱(통신 판 3 미만)이 이렇게 붙으면 4401(update_required)로 닫아 로그인 화면으로 보내고, 거기서 업데이트 안내를 받게 합니다.
    if (token) return void (proto >= PROTO_E2EE ? shut(ws, 4400, 'token_in_url') : shut(ws, 4401, 'update_required'));
    // 새 방식: 주소에 토큰 없이 붙은 뒤 첫 메시지로 { type: 'auth', token, proto } 를 보냅니다(토큰이 프록시 접근 로그에 남지 않게).
    // authWaitMs(5초) 안에 오지 않으면 4400(auth_timeout), 첫 메시지가 auth 가 아니면 4400(bad_handshake)으로 닫습니다.
    // 4401 은 토큰이 틀리거나 끝난 경우에만 씁니다(앱이 4401 을 "다시 로그인"으로 처리하므로, 순서·시간 문제로 로그아웃되지 않게).
    // 인증 전 소켓 자리(위의 upgrade 처리기)는 인증 메시지를 받으면 바로 비웁니다. 기다릴 수 있는 시간은 도착부터 authWaitMs 이고,
    // 줄을 서느라 늦게 들어온 소켓에도 인증 메시지가 올 만큼(최대 1초)은 줍니다.
    const slot = req.preAuthSlot;
    const release = () => {
      clearTimeout(timer);
      slot?.release();
    };
    const left = slot ? Math.max(Math.min(authWaitMs, 1000), slot.arrived + authWaitMs - Date.now()) : authWaitMs;
    const timer = setTimeout(() => {
      // 시간을 넘기도록 인증하지 않은 소켓을 셉니다. 자주 나온 주소는 한동안 줄을 세우지 않습니다(자리를 비우기 전에 표시해 기다리던 연결도 돌려보냄).
      if (slot) preAuthStrike(ipKey(req));
      release();
      shut(ws, 4400, 'auth_timeout');
    }, left);
    ws.once('close', release);
    ws.once('message', (raw) => {
      release();
      if (raw.length > 4096) return void shut(ws, 4400, 'bad_handshake'); // 인증 메시지는 작습니다(큰 프레임 상한은 원격 메시지용)
      let msg = null;
      try { msg = JSON.parse(raw); } catch {}
      if (!msg || msg.type !== 'auth' || typeof msg.token !== 'string' || !msg.token) return void shut(ws, 4400, 'bad_handshake');
      // client·device: 기기 종류('mac'·'mobile', 없으면 세션의 값)와 이름(60자). 틀린 종류는 받지 않습니다.
      if (msg.client !== undefined && !CLIENTS.includes(msg.client)) return void shut(ws, 4400, 'bad_client');
      startSocket(ws, msg.token, Number(msg.proto) || proto, msg);
    });
  });

  function startSocket(ws, token, proto, hello = {}) {
    // 종단간 암호화 전의 앱은 받지 않습니다. 4401 로 닫아 로그인 화면으로 보내고, 거기서 로그인하면 업데이트 안내를 받습니다.
    if (!(proto >= PROTO_E2EE)) return void shut(ws, 4401, 'update_required');
    const key = sessionKey(token);
    const user = q.session.get(key);
    if (!usableSession(user)) return void shut(ws, 4401, endReason(key) || 'unauthorized');
    // 한 사람이 여는 소켓 수를 제한합니다. 상한에 닿으면 먼저 응답이 없는(끊긴 것으로 보이는) 소켓을 정리하고,
    // 그래도 꽉 차 있으면 새 소켓을 받지 않습니다. 가장 오래된 것을 닫는 방식은 옛 앱들이 서로 밀어내며 0.5초마다 다시 붙어서 쓰지 않습니다.
    // 새 소켓은 바로 닫지 않고 잠시 붙잡았다가 4408 로 닫습니다(옛 앱의 재접속 간격을 늦춤).
    const open = sockets.get(user.id);
    if (open && open.size >= LIM.socketsPerUser) {
      for (const old of [...open]) if (old.isAlive === false && Date.now() - (old.pingAt || 0) > 5000) { old.detach(); old.terminate(); }
    }
    if ((sockets.get(user.id)?.size || 0) >= LIM.socketsPerUser) {
      setTimeout(() => shut(ws, 4408, 'too_many_connections'), LIM.socketHoldMs).unref();
      return;
    }
    ws.userId = user.id;
    ws.org = orgOf(user); // 접속 알림에 어느 이름을 실을지(presenceItem)
    ws.botRoom = !!user.bot_room; // 옛 서비스 봇 계정 줄인지(접속 알림을 받지 않음, presenceAudience)
    ws.sid = key; // 세션 번호(토큰의 SHA-256). 로그아웃·만료 때 이 세션의 소켓을 찾아 끊습니다.
    // 폰 소켓: 폰 세션이거나 소켓 인증이 client 'mobile' 이면. AI 상태·작업 흐름 판정과 질문 맡기에서 빠지고, 접속 표시는 그대로입니다.
    ws.mobile = user.s_client === 'mobile' || hello.client === 'mobile';
    const { device } = clientOf({ device: hello.device });
    if (device && device !== user.s_device) { q.setSessionDevice.run(device, key); sendTo(user.id, { type: 'devices.changed' }); }
    ws.pubSid = user.s_sid || ''; // 기기 목록의 세션 번호(토큰과 무관한 무작위 값). 원격 내 AI 가 기기를 가리킬 때 씁니다.
    ws.remoteBudget = { at: 0, n: 0 };
    ws.exp = Date.parse(touchSession(user, user.id)); // 세션 만료 시각. 지나면 이 소켓으로는 아무것도 보내지 않습니다(live).
    ws.seenAt = Date.now(); // 마지막으로 무엇이든 받은 때(pong 포함). 폰이 앞에 있는지 볼 때 씁니다.
    ws.background = hello.background === true; // 폰 앱이 뒤로 갔다고 알렸는지(view 의 background, 뒤에서 붙으면 인증에 함께)
    ws.away = hello.away === true; // 기기가 자리를 비웠다고 알렸는지(presence 의 away, 붙을 때는 인증에 함께)
    ws.presenceBatch = hello.presenceBatch === true; // 접속 알림을 묶음(presence.batch)으로 받는 앱인지(설계 H3b, 옛 앱은 싣지 않음)
    if (ws.presenceBatch) presenceBatched += 1; else presenceLegacy += 1;
    ws.presenceFrom = presenceSeq; // 이 뒤에 바뀐 사람만 묶음에 담아요
    ws.activeAt = 0; // Mac 앱이 입력이 있었다고 알린 때(active)
    ws.viewing = null;
    ws.seeing = null; // 폰의 맨 앞에 있는 서비스 봇·에이전트 작업 화면(view 의 seeing)
    ws.views = new Set(); // 앞에 있지 않은 다른 창들이 보는 방(view 의 roomIds)
    ws.ai = new Map(); // 방마다 이 앱의 AI 상태
    ws.aiMention = new Map(); // 방마다 이 앱의 멘션용 준비 상태
    ws.flow = new Map(); // 방마다 이 앱의 AI 흐름 상태 { flow, taskId }
    ws.flowAuto = new Map(); // 방마다 이 앱의 "내 AI 참여" 값('on'·'off'·'unset')
    ws.aiWhy = new Map(); // 방마다, 꺼짐이면 그 까닭('folder'·'ai')
    ws.progress = new Map(); // 방마다 이 앱의 AI 진행 문구
    ws.botWeb = new Map(); // 방마다 이 앱의 봇이 답하며 웹을 찾는 호출 글 번호
    ws.isAlive = true;
    ws.budget = { at: Date.now(), n: 0, ai: 0, ping: 0 };
    ws.on('pong', () => { ws.isAlive = true; ws.seenAt = Date.now(); });
    if (!sockets.has(user.id)) sockets.set(user.id, new Set());
    sockets.get(user.id).add(ws);
    // 메시지 하나를 처리하다 오류가 나도(DB 오류 등) 그 소켓은 계속 받습니다. 오류는 로그 한 줄로 남기고 그 메시지만 버립니다
    // (처리기 밖으로 던지면 처리하지 못한 오류가 되고, 그 소켓이 다음 메시지·pong 을 처리하지 못한 채 남을 수 있음).
    ws.on('message', (raw) => {
      try { onSocketMessage(raw); } catch (e) { logLine('error', 'socket_message_failed', { user: user.id, err: errInfo(e) }); }
    });
    function onSocketMessage(raw) {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (!live(ws)) return; // 세션이 만료된 소켓이 보낸 것은 받지 않습니다.
      ws.seenAt = Date.now();
      // 원격 내 AI: 같은 사용자의 폰 ↔ Mac 사이 중계(따로 세는 상한). 그 밖의 메시지는 예전 상한(64KB)을 넘으면 버립니다.
      if (msg.type === 'remote') return void relayRemote(ws, msg);
      if (raw.length > SOCKET_MSG_MAX) return;
      // 폰은 AI 를 돌리지 않습니다: AI 상태·흐름·진행 알림은 받지 않습니다(다른 구성원에게 폰이 AI 를 맡은 것처럼 보이지 않게).
      if (ws.mobile && ['flow_capable', 'flow_status', 'ai_status', 'ai_progress', 'bot_progress'].includes(msg.type)) return;
      // 이 앱이 작업 흐름을 지원한다는 알림(연결될 때 한 번). 예전 앱은 보내지 않습니다.
      if ((msg.type === 'flow_capable' || msg.type === 'flow_status') && !ws.flowCapable) {
        ws.flowCapable = true;
        // 방을 먼저 읽어 둔 다른 구성원의 앱은 이 사람을 "흐름을 지원하지 않는 앱"으로 알고 있을 수 있습니다. 바뀐 것을 알립니다(예전 앱은 이 값을 무시).
        sendPresence(user, { online: isShownOnline(user.id), flowApp: true });
      }
      if (msg.type === 'flow_capable') return;
      // 자리 비움(presence)과 확인 신호(ping)에 실린 지금의 자리 비움 값은 아래 상한보다 먼저 받아요(버려지면 접속 표시가 틀린 채 남음).
      // 알림은 syncPresence 가 모으고 1분 상한을 둬요. ping 의 away 는 놓친 presence 를 30초 안에 바로잡아요(옛 앱의 ping 에는 없음).
      if (msg.type === 'presence' || (msg.type === 'ping' && typeof msg.away === 'boolean')) {
        const away = msg.away === true;
        if (away !== ws.away) { ws.away = away; syncPresence(user); }
        if (msg.type === 'presence') return;
      }
      // 소켓 하나가 1초에 10번 넘게 보내면 버립니다.
      const t = Date.now();
      if (t - ws.budget.at > 1000) ws.budget = { at: t, n: 0, ai: 0, ping: 0 };
      // 앱이 연결이 살아 있는지 묻는 것(조용히 끊긴 연결을 앱이 알아채는 데 씁니다). 위 10번 상한과 따로 셉니다:
      // 다른 메시지를 많이 보낸 순간의 확인 신호가 버려지면 앱이 살아 있는 연결을 끊고 다시 붙기 때문이에요(앱은 몇 초에 한 번 보냄).
      if (msg.type === 'ping') {
        if (++ws.budget.ping > 5) return;
        return void ws.send('{"type":"pong"}');
      }
      // AI 상태·진행 알림은 방 수만큼 한꺼번에 올 수 있어 따로 넉넉히 셉니다(다 버리면 상대에게 "꺼져 있음"으로 보임).
      if (['ai_status', 'ai_progress', 'bot_progress', 'flow_status'].includes(msg.type)) { if (++ws.budget.ai > 400) return; }
      else if (++ws.budget.n > 10) return;
      // Mac 앱이 최근 1분 안에 입력이 있었다는 알림: 그동안 폰 알림을 2분 미룹니다(docs/mobile-design.md 6.4).
      if (msg.type === 'active') { if (!ws.mobile) ws.activeAt = Date.now(); return; }
      const roomId = Number(msg.roomId);
      if (msg.type === 'view') {
        // background: 폰 앱이 뒤로 감(앱은 { type: 'view', roomId: null, background: true } 를 보냄). 앞에 올 때 다시 view 를 보냅니다.
        ws.background = msg.background === true;
        // seeing: 폰의 맨 앞에 있는 서비스 봇·에이전트 작업 화면({ mac, botId } 또는 { mac, solo }). 내 알림을 거르는 데만 써요(onScreen). 예전 앱은 보내지 않아요.
        const s = msg.seeing;
        ws.seeing = s && typeof s === 'object' ? { mac: s.mac, botId: s.botId, solo: s.solo } : null;
        syncPresence(user);
        const room = roomId && q.room.get(roomId);
        ws.viewing = room && canSeeRoom(roomId, user.id) ? roomId : null; // 구성원만 방을 봅니다.
        // 한 앱이 창 여러 개로 여러 방을 볼 수 있습니다(roomIds: 열린 모든 창의 방, 앞에 있는 창의 방은 roomId). 예전 앱은 roomId 만 보냅니다.
        const before = ws.views || new Set();
        const wanted = Array.isArray(msg.roomIds) ? msg.roomIds.slice(0, 20).map(Number) : [];
        ws.views = new Set(wanted.filter((id) => Number.isSafeInteger(id) && id > 0 && id !== ws.viewing && canSeeRoom(id, user.id)));
        // 방을 보기 시작하면, 그 방에서 지금 진행 중인 AI 줄을 바로 알려 줍니다(진행 문구는 보는 화면에만 보내므로).
        for (const id of [ws.viewing, ...[...ws.views].filter((id) => !before.has(id))]) {
          if (!id) continue;
          for (const [uid, set] of sockets) {
            const web = [...set].find((other) => other.botWeb.has(id));
            if (web) ws.send(JSON.stringify({ type: 'event', roomId: id, event: 'bot.progress', data: { userId: uid, messageId: web.botWeb.get(id), web: true } }));
            for (const other of set) {
              if (!other.progress.has(id)) continue;
              ws.send(JSON.stringify({ type: 'event', roomId: id, event: 'ai.progress', data: { userId: uid, name: shownNameOf(uid, id), ...other.progress.get(id), active: true } }));
              break;
            }
          }
        }
        return;
      }
      if (!q.member.get(roomId, user.id) || !inSpace(q.room.get(roomId)?.space_id, user.id)) return;
      if (msg.type === 'ai_status' && ['online', 'busy', 'offline'].includes(msg.status)) {
        // DB 쓰기와 방 전체 알림은 방마다 1초에 2번까지만 합니다(넘친 것은 1초 끝에 마지막 상태로 한 번). 알림은 상태가 실제로 바뀔 때만 갑니다.
        // 같은 값을 다시 보낸 것도 반영합니다(방을 나갔다 다시 들어오면 DB 의 상태가 꺼짐으로 돌아가 있어서).
        ws.ai.set(roomId, msg.status);
        const member = q.member.get(roomId, user.id);
        if (member && member.ai !== 'none' && aiValue(msg.mentionProvider) === member.ai && ['online', 'busy'].includes(msg.mentionStatus) && typeof msg.mentionDevice === 'string' && msg.mentionDevice.length > 0 && msg.mentionDevice.length <= 100) {
          // bot: 새 호출 표기를 아는 앱(botMention: true 를 보냄). 옛 앱은 보내지 않아요.
          // chain: 봇끼리 부르기(봇 글이 부른 호출)를 받는 앱(botChain: true 를 보냄, 2a). 1단계 앱은 보내지 않아요.
          ws.aiMention.set(roomId, { provider: member.ai, device: msg.mentionDevice, status: msg.mentionStatus, bot: msg.botMention === true, chain: msg.botChain === true });
        } else ws.aiMention.delete(roomId);
        // 꺼짐의 까닭(#20): 아는 두 값만 받습니다. 준비됐거나 까닭을 보내지 않으면 지웁니다.
        if (msg.status === 'offline' && ['folder', 'ai', 'limit'].includes(msg.why)) ws.aiWhy.set(roomId, msg.why);
        else if (['online', 'busy'].includes(msg.status) && msg.why === 'manual') ws.aiWhy.set(roomId, msg.why); // 준비됐지만(또는 누른 질문만 조사 중) 남의 질문에 바로 쓰지 않음
        else ws.aiWhy.delete(roomId);
        throttle(`st:${user.id}:${roomId}`, 2, () => publishAiStatus(user.id, roomId));
      }
      // 내 AI의 흐름 상태: 아는 값만 받습니다(빈 값은 지우기). 할 일 번호는 이 방의 할 일일 때만 둡니다.
      if (msg.type === 'flow_status' && (msg.flow === '' || msg.flow === null || msg.flow === undefined || FLOWS.includes(msg.flow))) {
        if (msg.flow) {
          const task = Number.isSafeInteger(msg.taskId) ? q.task.get(msg.taskId) : null;
          // at: 이 상태(같은 할 일)가 시작된 때. 다른 구성원의 진행 줄에 "4분째"처럼 경과 시간을 보이는 데 씁니다.
          const before = ws.flow.get(roomId);
          const taskId = task && task.room_id === roomId ? task.id : null;
          // [시작] 대기(3a-2)는 이 방의 할 일이고 보낸 사람이 그 할 일의 담당자일 때만 받아요(남의 할 일로 "시작 대기"를 띄우지 않게).
          if (msg.flow === 'start_wait' && !(taskId && task.owner_id === user.id)) ws.flow.delete(roomId);
          else {
            ws.flow.set(roomId, { flow: msg.flow, taskId, at: before && before.flow === msg.flow && before.taskId === taskId ? before.at : now() });
            // [시작] 대기가 새로 됨: 내 폰에 한 번 알려요. 같은 도착(사람·방·할 일·도착의 뜻)은 연결이 바뀌거나 상태가 오가도 한 번만(startPushed).
            if (msg.flow === 'start_wait' && startPushOnce(user.id, roomId, taskId, msg.arrival)) notifyUser(user.id, 'flow_start', { roomId, roomTitle: notifyTitle(q.room.get(roomId)) });
          }
        } else ws.flow.delete(roomId);
        // 함께 온 "내 AI 참여" 값(예전 앱은 보내지 않음)
        if (['on', 'off', 'unset'].includes(msg.auto)) ws.flowAuto.set(roomId, msg.auto);
        throttle(`fl:${user.id}:${roomId}`, 2, () => publishFlow(user.id, roomId));
      }
      // AI 진행 상황은 저장하지 않고 그 순간만 방에 알립니다(대화 전문은 보내지 않음).
      if (msg.type === 'ai_progress') {
        // review: 조사가 끝나고 사람이 답을 확인하는 중(문구가 아니라 종류로 구분)
        // questionId: 지금 조사하는 질문(있을 때만). 바로 쓰지 않는 방에서 어느 질문을 조사 중인지 화면이 가리는 데 씁니다.
        if (msg.active) ws.progress.set(roomId, { label: clean(msg.label, 60), review: !!msg.review, ...(Number.isSafeInteger(msg.questionId) && msg.questionId > 0 ? { questionId: msg.questionId } : {}) });
        else ws.progress.delete(roomId);
        // 방마다 1초에 5번까지만 알립니다(넘친 것은 1초 끝에 마지막 문구로 한 번).
        throttle(`pg:${user.id}:${roomId}`, 5, () => {
          // 다른 앱에서 아직 조사 중이면 그 진행 문구를 이어서 보여 줍니다.
          let cur = ws.progress.get(roomId);
          if (!cur) for (const other of sockets.get(user.id) || []) if (other.progress.has(roomId)) cur = other.progress.get(roomId);
          broadcastViewers(roomId, 'ai.progress', { userId: user.id, name: shownNameOf(user.id, roomId), label: cur?.label || '', review: !!cur?.review, active: !!cur, ...(cur?.questionId ? { questionId: cur.questionId } : {}) });
        });
      }
      // 봇 호출에 답하는 앱이 웹을 찾기 시작하거나 마침: 그 순간만 방에 알려요(저장하지 않음).
      if (msg.type === 'bot_progress' && Number.isSafeInteger(msg.messageId) && msg.messageId > 0) {
        if (msg.web === true) ws.botWeb.set(roomId, msg.messageId); else ws.botWeb.delete(roomId);
        throttle(`bw:${user.id}:${roomId}`, 5, () => tellBotWeb(user.id, roomId));
      }
      if (msg.type === 'typing') {
        broadcastViewers(roomId, 'typing', { userId: user.id, name: shownNameOf(user.id, roomId), stop: !!msg.stop });
      }
    }
    // 소켓을 목록에서 뺍니다(닫힐 때, 또는 응답 없는 소켓을 정리할 때). 두 번 불려도 한 번만 합니다.
    let detached = false;
    ws.detach = () => {
      if (detached) return;
      detached = true;
      const set = sockets.get(user.id);
      set?.delete(ws);
      if (set && set.size === 0) sockets.delete(user.id);
      if (ws.presenceBatch) presenceBatched -= 1; else presenceLegacy -= 1;
      // 이 앱이 맡고 있던 방의 AI 상태만 다시 계산해 알립니다.
      for (const roomId of ws.ai.keys()) publishAiStatus(user.id, roomId);
      // 이 앱이 알리던 흐름 상태를 지웁니다(다른 앱이 알린 값이 없으면 방에 "없음"으로 알림).
      for (const roomId of ws.flow.keys()) publishFlow(user.id, roomId);
      for (const roomId of ws.progress.keys()) broadcastViewers(roomId, 'ai.progress', { userId: user.id, name: shownNameOf(user.id, roomId), label: '', active: false });
      for (const roomId of ws.botWeb.keys()) tellBotWeb(user.id, roomId);
      if (!ws.mobile) sendMacStatus(user.id);
      if (!sockets.has(user.id)) q.setAllOffline.run(user.id);
      syncPresence(user);
    };
    ws.on('close', ws.detach);
    ws.send(JSON.stringify({ type: 'hello', user: selfUser(user), blockedUserIds: q.blockIds.all(user.id).map((row) => row.userId) }));
    // 접속했다는 것을 모두에게 알립니다(같은 사람이 앱을 여러 개 켜도, 쓰고 있는 기기가 처음 생길 때 한 번만).
    // hello 다음에 알려요: 본인의 기기도 이 알림을 받는데, 앱은 hello 전에 온 것은 버려요. 같은 차례 안이라 hello 뒤에 읽는 /api/online 에도 이미 반영돼요.
    syncPresence(user);
    // 원격 내 AI: 폰에는 붙을 때 한 번 내 Mac 목록을, Mac 이 붙으면 그 사용자의 폰들에 바뀐 목록을 알립니다.
    if (ws.mobile) sendMacStatus(user.id, ws);
    else sendMacStatus(user.id);
  }

  // ---------- 원격 내 AI 중계(docs/remote-ai.md)
  // 폰(client 'mobile')이 보낸 { type: 'remote', id, toSid?, body } 는 같은 사용자의 Mac 소켓 하나(toSid 가 있으면 그 세션, 없으면 가장 최근에 쓴 Mac)로,
  // Mac 이 보낸 것은 같은 사용자의 폰 소켓(toSid 가 있으면 그 세션만, 없으면 모든 폰)으로 넘깁니다. 다른 사람에게는 절대 넘기지 않습니다.
  // body 는 그 사용자 자신의 공개 열쇠로 잠긴 값이라 서버는 풀 수 없고, 저장하거나 기록에 남기지 않습니다(오류 기록에도 body 를 싣지 않음).
  // 넘길 수 없으면 보낸 소켓에 { type: 'remote_error', id, code } 를 돌려줍니다(code: bad_request·too_big·rate_limited·offline·busy).
  const remoteBytes = new Map(); // userId -> { at, n } 10초 동안 넘긴 body 의 양
  const REMOTE_ID = /^[A-Za-z0-9_-]{8,64}$/;
  const SID = /^[0-9a-f]{24}$/;
  function relayRemote(ws, msg) {
    const id = typeof msg.id === 'string' && REMOTE_ID.test(msg.id) ? msg.id : null;
    const fail = (code) => { if (live(ws)) ws.send(JSON.stringify({ type: 'remote_error', id, code })); };
    if (!id || typeof msg.body !== 'string' || !msg.body || (msg.toSid !== undefined && msg.toSid !== null && !(typeof msg.toSid === 'string' && SID.test(msg.toSid)))) return fail('bad_request');
    if (msg.body.length > LIM.remoteBodyMax) return fail('too_big');
    const t = Date.now();
    if (t - ws.remoteBudget.at > 1000) ws.remoteBudget = { at: t, n: 0 };
    if (++ws.remoteBudget.n > LIM.remotePerSecond) return fail('rate_limited');
    let used = remoteBytes.get(ws.userId);
    if (!used || t - used.at > 10e3) remoteBytes.set(ws.userId, (used = { at: t, n: 0 }));
    if (used.n + msg.body.length > LIM.remoteBytesPer10s) return fail('rate_limited');
    const mine = [...(sockets.get(ws.userId) || [])].filter((o) => o !== ws && o.mobile !== ws.mobile && o.readyState === 1 && o.exp > t);
    let targets = msg.toSid ? mine.filter((o) => o.pubSid === msg.toSid) : mine;
    // 폰 → Mac: Mac 한 대에만(지정이 없으면 가장 최근에 입력이 있었거나 무엇이든 보낸 Mac)
    if (ws.mobile && targets.length > 1) targets = [targets.reduce((a, b) => (Math.max(b.activeAt || 0, b.seenAt || 0) > Math.max(a.activeAt || 0, a.seenAt || 0) ? b : a))];
    if (!targets.length) return fail('offline');
    const open = targets.filter((o) => o.bufferedAmount <= LIM.remoteQueueBytes);
    if (!open.length) return fail('busy');
    used.n += msg.body.length;
    const text = JSON.stringify({ type: 'remote', id, fromSid: ws.pubSid, body: msg.body });
    for (const o of open) if (live(o)) o.send(text);
  }
  // 그 사용자의 Mac 목록: 기기 목록(끝나지 않은 Mac 세션)과 지금 붙어 있는지. 붙은 소켓이 있으면 마지막 입력 시각(activeAt)도 함께.
  function macList(userId) {
    const open = [...(sockets.get(userId) || [])].filter((o) => !o.mobile && o.readyState === 1);
    return q.userSessions.all(userId, now()).filter((s) => s.client !== 'mobile').slice(0, 20).map((s) => {
      const here = open.filter((o) => o.pubSid === s.sid);
      const activeAt = Math.max(0, ...here.map((o) => o.activeAt || 0));
      return { sid: s.sid, device: s.label || s.device || '', online: here.length > 0, lastSeen: s.last_seen || s.created_at, ...(activeAt ? { activeAt } : {}) };
    });
  }
  // only: 그 소켓에만(폰이 막 붙었을 때). 없으면 그 사용자의 모든 폰 소켓에.
  function sendMacStatus(userId, only = null) {
    const phones = only ? [only] : [...(sockets.get(userId) || [])].filter((o) => o.mobile);
    if (!phones.length) return;
    const text = JSON.stringify({ type: 'mac_status', macs: macList(userId) });
    for (const o of phones) if (live(o)) o.send(text);
  }

  // ---------- 백업 ----------
  // 하루에 한 번 DB 를 backups/rooms-<날짜>.db 로 복사합니다. backupKeep일 지난 사본은 정기 점검 때 정리합니다.
  // 한국 시각 새벽 4시에 만들고, 날짜 이름도 새벽 4시에 바뀝니다(backupDay). 서버를 켤 때(듣기 시작한 뒤) 오늘 사본이 없으면 그때 만듭니다.
  // 사본은 작업 스레드(backupWorker.js)가 따로 연 연결로 만들어 서버를 멈추지 않고, 만든 뒤 무결성을 확인합니다.
  // 사본에는 글의 잠긴 본문이 그대로 들어 있습니다(서버가 대화의 원본을 보관하므로, 사본으로 되돌려도 대화를 잃지 않게). 첨부 폴더(files/)는
  // 같은 작업 스레드가 <백업 폴더>/files/ 로 새 파일만 복사하고, 줄이 사라진 첨부(글 지움·방 삭제)는 backupKeep 일 뒤에 그 사본도 지웁니다.
  const backupRoot = backupDir === undefined ? (dbPath === ':memory:' ? '' : join(dirname(dbPath), 'backups')) : (backupDir || '');
  // 만들다 만 사본(.tmp, .tmp-journal)을 지웁니다. 실패한 백업이 디스크를 차지한 채 남지 않게, 백업 전과 실패한 뒤에 부릅니다.
  function cleanBackupTmp() {
    try {
      for (const item of readdirSync(backupRoot, { withFileTypes: true })) {
        if (item.isFile() && /^rooms-\d{4}-\d{2}-\d{2}\.db\.tmp(-journal)?$/.test(item.name)) {
          rmSync(join(backupRoot, item.name), { force: true });
        }
      }
    } catch {}
  }
  let backupRunning = null; // 지금 만드는 중인 백업(끝나면 null)
  let backupChain = Promise.resolve(); // 백업은 한 번에 하나씩 차례로 합니다.
  let backupWorker = null;
  function runBackupWorker(tmp, file, day, create) {
    return new Promise((resolve) => {
      const w = new Worker(new URL('./backupWorker.js', import.meta.url), { workerData: { dbPath, tmp, file, filesDir: fileRoot, filesBackup: join(backupRoot, 'files'), day, keepDays: backupKeep, minFree: LIM.minFreeBytes, create } });
      backupWorker = w;
      w.unref();
      let done = false;
      const finish = (r) => { if (!done) { done = true; backupWorker = null; resolve(r); } };
      w.once('message', finish);
      w.once('error', (e) => finish({ ok: false, error: String(e?.message || e) }));
      w.once('exit', (code) => finish({ ok: false, error: `백업 작업이 끝났어요(코드 ${code}).` })); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    });
  }
  async function backupOnce(day) {
    const file = join(backupRoot, `rooms-${day}.db`);
    try {
      mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
      cleanBackupTmp();
      const create = !existsSync(file);
      const t0 = performance.now();
      const r = await runBackupWorker(`${file}.tmp`, file, day, create);
      if (r.check) backupState.check = r.check;
      if (!r.ok) throw new Error(r.error || '백업을 만들지 못했어요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
      if (create) {
        logLine('info', 'backup_done', { day, ms: Math.round(performance.now() - t0), check: r.check, ...(r.files ? { files: r.files.copied, filesMarked: r.files.marked, filesRemoved: r.files.removed } : {}) });
      }
      backupState.lastAt = r.lastAt;
      backupState.error = r.files?.error || '';
      if (backupState.error) logLine('error', 'backup_files_failed', { day, err: backupState.error });
      return file;
    } catch (e) {
      cleanBackupTmp();
      backupState.error = String(e.message || e);
      logLine('error', 'backup_failed', { day, err: errInfo(e) });
      return null;
    }
  }
  // 당일 사본이 있으면 새로 만들지 않고 보존 기간만 확인합니다.
  function backupNow(day = backupDay()) {
    if (!backupRoot || !Number.isFinite(backupDateMs(day))) return Promise.resolve(null);
    const run = backupChain.then(() => backupOnce(day));
    backupChain = run.then(() => {}, () => {});
    backupRunning = run;
    run.finally(() => { if (backupRunning === run) backupRunning = null; }).catch(() => {});
    return run;
  }
  // 새벽 4시(KST)마다 백업합니다. 서버를 켜면 듣기 시작한 뒤에 오늘 사본이 없을 때만 만듭니다(듣기 전에 하면 큰 DB 에서 시작이 늦어져 배포 확인이 실패함).
  let backupTimer = null;
  function scheduleBackup() {
    if (!backupRoot) return;
    backupTimer = setTimeout(() => { backupNow(); scheduleBackup(); }, untilBackupMs());
    backupTimer.unref();
  }
  server.once('listening', () => { if (backupRoot) { backupNow(); scheduleBackup(); } });

  // 서버는 잠긴 글과 첨부를 방이 삭제될 때까지 보관합니다(docs/e2ee-design.md 0절). 내용을 지우는 경우는
  // 글쓴이의 글 지우기(editMessage), 방 삭제(deleteRoom·purgeEmpty), 그리고 아래의 1:1 대화 나가기뿐입니다.
  // 1:1 대화에서 두 사람 모두 나가(시작점을 올려) 아무도 읽을 수 없게 된 글의 내용·첨부·투표한 표·공감·게임을 지웁니다. 한 사람만 나갔으면 상대가 볼 수 있어 남깁니다.
  // 부르는 쪽이 트랜잭션 안에서 부르고, 돌려받은 첨부 파일 경로는 커밋된 뒤에 지웁니다(removeRoomFiles. DB 가 되돌려졌는데 파일만 사라지지 않게).
  function dropUnreadable(roomId) {
    const paths = [];
    for (const { id } of q.unreadable.all(roomId)) {
      for (const f of q.filesOfMessage.all(id)) {
        if (!f.size) continue;
        paths.push(filePath(f));
        q.dropFileContent.run(f.id);
      }
      q.dropContent.run(id);
      q.dropPollVotes.run(id); // 누가 무엇을 골랐는지도 글 내용과 같은 때에
      q.dropReceipts.run(id);
    }
    q.dropUnreadableReactions.run(roomId);
    games.onGamesDropped(q.dropUnreadableGames.all(roomId).map((g) => g.message_id));
    return paths;
  }
  // 옛 앱이 받았다고 알린 글들을 적습니다. 본인 몫만 적히고(userId 는 로그인한 사람), 받을 수 없는 글·지금 판이 아닌 확인은 버립니다. 지우는 것은 없습니다.
  function confirmDelivery(userId, items) {
    const ids = [];
    tx(() => {
      const at = now();
      for (const it of items) {
        const [id, rev] = Array.isArray(it) ? it : [];
        if (!Number.isSafeInteger(id) || !Number.isSafeInteger(rev) || id <= 0 || rev < 0) continue;
        if (!q.ackable.get({ $me: userId, $id: id, $rev: rev })) continue;
        q.putReceipt.run(id, userId, rev, at);
        ids.push(id);
      }
    });
    return ids.length;
  }

  // 끝낸 지 feedbackKeepDays 일이 지난 개선 요청의 첨부를 지웁니다(요청 글과 GitLab 이슈는 그대로. 동영상이 쌓여 디스크를 채우지 않게).
  function dropOldFeedbackFiles(at = Date.now()) {
    q.markDoneAt.run(new Date(at).toISOString());
    if (!(feedbackKeepDays > 0)) return 0;
    const rows = q.oldFeedbackFiles.all(new Date(at - feedbackKeepDays * DAY_MS).toISOString());
    for (const x of rows) {
      try { rmSync(feedbackPath(x), { force: true }); } catch {}
      q.deleteFeedbackFile.run(x.id);
    }
    return rows.length;
  }
  // first: 서버를 켤 때 한 번(듣기 전). 그때는 백업을 하지 않습니다(듣기 시작한 뒤에 따로 함).
  let walWorker = null;
  let walJob = null; // 큰 WAL 을 옮기는 중이면 그 일(끝나면 null)
  let walTimer = null; // 자르지 못해 뒤에 한 번 더 할 일
  /**
   * WAL 을 비웁니다. 작으면 바로 자르고, 크면 작업 스레드가 먼저 DB 파일로 옮긴 뒤에 자릅니다(그동안 요청이 멈추지 않게).
   * 백업 같은 다른 쪽이 읽는 중이라 자르지 못했으면 walRetryMs 뒤에 한 번만 더 합니다(지운 내용이 다음 정리까지 남지 않게). again: 그 한 번인지
   */
  function emptyWal(again = false) {
    if (walJob) return;
    clearTimeout(walTimer);
    let size = 0;
    try { size = statSync(`${dbPath}-wal`).size; } catch {}
    if (size <= WAL_TRIM_NOW_MAX) { trimNow(again); return; }
    // 작업 스레드를 만들지 못했거나 도중에 죽었어도 끝난 것으로 봐요(여기서 거절되면 다음 정리와 백업까지 멈춰요)
    walJob = moveWal().catch((e) => logLine('error', 'wal_move_failed', { err: errInfo(e) })).then(() => {
      walWorker = null;
      walJob = null;
      if (!issueStopping) trimNow(again);
    });
  }
  const moveWal = () => new Promise((resolve, reject) => {
    walWorker = new Worker(new URL('./walWorker.js', import.meta.url), { workerData: { dbPath } });
    walWorker.unref();
    let failed = null;
    walWorker.once('error', (e) => { failed = e; });
    walWorker.once('exit', () => { if (failed) reject(failed); else resolve(); });
  });
  const trimNow = (again) => {
    try {
      if (trimWal(db)) return;
      logLine('warn', 'wal_trim_busy', { again: !again });
    } catch (e) { logLine('error', 'wal_trim_failed', { err: errInfo(e) }); }
    if (again) return;
    walTimer = setTimeout(() => emptyWal(true), walRetryMs);
    walTimer.unref();
  };
  // 매시 정리. 한 줄이나 한 단계가 실패해도 나머지 정리와 WAL 비우기·백업은 이어서 해요(실패는 단계마다 한 줄로 남김)
  const purge = (first = false) => {
    const step = (name, run) => { try { run(); } catch (e) { logLine('error', 'purge_failed', { step: name, err: errInfo(e) }); } };
    const each = (name, rows, run) => step(name, () => {
      let failed = 0, first = null;
      for (const row of rows()) try { run(row); } catch (e) { failed += 1; first ||= e; }
      if (failed) logLine('error', 'purge_failed', { step: name, failed, err: errInfo(first) });
    });
    const t = Date.now();
    step('recovery', () => passwordRecovery.purge());
    step('ended_sessions', purgeEnded);
    each('account_deletions', () => [...pendingAccountDeletions.values()], applyDeletionRequest);
    step('account_files', () => {
      const accountFiles = drainAccountDeletionFiles(db, fileRoot, feedbackRoot);
      if (accountFiles.pending) logLine('warn', 'account_deletion_files_pending', { pending: accountFiles.pending });
    });
    each('stale_files', () => q.staleFiles.all(new Date(t - 864e5).toISOString()), removeFile); // 올리고 하루 넘게 글에 붙지 않은 파일
    step('login_failures', () => q.purgeFailures.run(new Date(t - 864e5).toISOString()));
    step('sessions', settleExpired);
    step('lookups', () => q.purgeLookups.run(isoAt(clock() - LOOKUP_DAYS * DAY_MS))); // 메일 주소로 찾은 기록은 쓸 수 있는 동안만
    step('invite_links', () => q.purgeInviteLinks.run(isoAt(clock() - INVITE_LINK_RETENTION_MS)));
    step('invite_passes', () => q.purgeInvitePasses.run(isoAt(clock())));
    step('invite_uses', () => q.purgeInviteUses.run(isoAt(clock() - INVITE_LINK_RETENTION_MS))); // 앱은 초대에 적힌 날에서 7일까지만 받아요
    // 예전 서버가 남긴 초대 링크
    if (first) each('old_invites', () => [q.revokeLeftInvites, q.revokeGoneInvites, q.revokeMakerGoneInvites], (old) => old.run(isoAt(clock())));
    for (const [ip, list] of signupTimes) if (!list.some((x) => t - x < SIGNUP_WINDOW_MS)) signupTimes.delete(ip);
    for (const [key, c] of counters) if (t - c.at >= 60e3) counters.delete(key);
    sweepBuckets();
    for (const [key, g] of gates) if (!g.timer && t - g.at >= 1000) gates.delete(key);
    for (const [id, u] of uploads) if (!u.inflight && !u.list.some((x) => t - x.at < 3600e3)) uploads.delete(id);
    for (const [email, at] of lockNoted) if (t - at > 600e3) lockNoted.delete(email);
    step('known_logins', () => q.purgeKnownLogins.run(new Date(t - 90 * DAY_MS).toISOString())); // 90일 동안 로그인하지 않은 접속 주소는 잊습니다.
    step('feedback_files', () => dropOldFeedbackFiles());
    step('reports', () => q.purgeReports.run(isoAt(clock() - reportKeepDays * DAY_MS)));
    step('bot_calls', () => q.purgeBotCalls.run(isoAt(clock() - BOT_CALLS_DAYS * DAY_MS))); // 봇 사용 기록은 90일만(새 호출이 없어도 매시 정리)
    emptyWal(); // 지운 내용이 WAL 의 옛 쪽에 남지 않게(백업이 읽는 중이면 자르지 못해, 비운 뒤에 백업을 시작합니다)
    // 새벽 4시 백업이 실패했거나 그때 서버가 꺼져 있었으면, 매시 정리 때 다시 해 봅니다(오늘 사본이 있으면 아무것도 하지 않음).
    const backup = () => { if (!first && backupRoot && !backupRunning && !issueStopping) backupNow(); };
    if (walJob) void walJob.then(backup); else backup();
  };
  // 시작 때의 정리가 쓰지 못해도(디스크 가득 등) 서버는 떠서 읽기·실시간 연결을 이어 갑니다(재시작을 되풀이하지 않게).
  try { tx(() => keyRestore.backfill()); } catch (e) { logLine('error', 'key_restore_backfill_failed', { err: errInfo(e) }); }
  // 이 서버로 올리기 전에 비밀번호를 다시 정했거나 중지했다 다시 쓰는 사람의 증명(위의 표시를 정한 뒤에)
  try { tx(() => { for (const u of q.revokedSignups.all()) renewSignupGrant(u.id); }); } catch (e) { logLine('error', 'signup_grant_renew_failed', { err: errInfo(e) }); }
  try { purge(true); } catch (e) { logLine('error', 'purge_failed', { err: errInfo(e) }); }
  try { if (purgeEmptyRooms) purgeEmpty(); } catch (e) { logLine('error', 'empty_rooms_purge_failed', { err: errInfo(e) }); }
  const purgeTimer = setInterval(() => { try { purge(); } catch (e) { logLine('error', 'purge_failed', { err: errInfo(e) }); } }, 3600e3);
  purgeTimer.unref();
  // 받아 가지 않은 에이전트 첨부(drops)는 5분마다 보고 LIM.dropKeepMs 가 지난 것을 지워요.
  const dropTimer = setInterval(() => { try { sweepDrops(); } catch (e) { logLine('error', 'drops_sweep_failed', { err: errInfo(e) }); } }, 5 * 60e3);
  dropTimer.unref();
  // 서버 자체 감시: DB 에 쓰지 못하는 상태가 이어지면(디스크 고장·파일 잠김) 떠 있기만 하고 아무것도 저장하지 못하는 상태로 남지 않게 onFatal 을 부릅니다.
  // 운영(아래 시작 부분)에서는 프로세스를 끝내고, 컨테이너의 재시작 정책(--restart unless-stopped)이 다시 띄웁니다.
  let watchFailed = 0;
  const watchTimer = setInterval(() => {
    const r = probeDb();
    if (r.ok) { watchFailed = 0; return; }
    // 디스크가 가득 차서 쓰지 못하는 것은 다시 띄워도 낫지 않고, 끝내면 읽기·실시간 연결까지 끊깁니다. 이때는 끝내지 않고 507 로 거절하며 버팁니다.
    const full = r.full || diskFree(true) < LIM.minFreeBytes;
    watchFailed = full ? 0 : watchFailed + 1;
    logLine('error', 'db_probe_failed', { count: watchFailed, of: watchFails, err: r.error, ...(full ? { disk_full: true } : {}) });
    if (!full && watchFailed >= watchFails && onFatal) onFatal('db_write_failed');
  }, watchMs);
  watchTimer.unref();
  // 판정 기한을 주기적으로 확인합니다(기본 1분).
  // 게임 마감 타이머를 DB 에서 다시 걸어요(서버를 다시 켜도 진행 중인 게임의 마감이 이어지게).
  try { games.restoreTimers(); } catch (e) { logLine('error', 'game_timers_failed', { err: errInfo(e) }); }
  const dueTimer = setInterval(() => { try { checkDue(); } catch (e) { logLine('error', 'due_check_failed', { err: errInfo(e) }); } }, dueCheckMs);
  dueTimer.unref();
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      // 아직 인증하지 않은 소켓(userId 없음)은 인증 대기 시간이 따로 닫습니다.
      if (!ws.isAlive && ws.userId) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.pingAt = Date.now();
      ws.ping();
    }
    pruneKeyPeople(); // 기간이 지난 열쇠 범위 기억도 30초마다 버려요(묻는 사람이 없어도 남지 않게)
  }, 30000);
  // 열려 있는 소켓의 세션이 아직 유효한지 주기적으로 확인합니다(기본 30초).
  const sessionTimer = setInterval(() => { try { checkSessions(); } catch (e) { logLine('error', 'session_check_failed', { err: errInfo(e) }); } }, sessionCheckMs);
  sessionTimer.unref();
  // 끝난 새 기기 요청과 그때 맡아 둔 조각(keyCarry.js)은 1분마다 비워요: 매시 정리까지 두면 끝난 것이 다른 사람의 자리를 차지해요.
  const recoveryTimer = setInterval(() => passwordRecovery.purge(), 60e3);
  recoveryTimer.unref();
  const gitlabTimer = setInterval(() => { gitlabTick().catch((e) => logLine('error', 'gitlab_tick_failed', { err: errInfo(e) })); }, gitlabTickMs);
  gitlabTimer.unref();
  // 서비스 봇 대기열 정리(임대 끝·24시간 만료·오래된 기록)와 예약 평가(svcTriggers.js tick). 표지가 꺼져 있어도 남은 줄은 정리해요.
  // 둘은 따로 끝내요: 한쪽이 실패해도 다른 쪽 결과가 되돌아가지 않게(MA6a-26).
  const svcTick = (t = clock()) => {
    let failed = null;
    for (const step of [() => svc.sweep(t), () => svcTrig.tick(t)]) try { tx(step); } catch (e) { failed ||= e; }
    if (failed) throw failed;
  };
  const svcTimer = setInterval(() => { try { svcTick(); } catch (e) { logLine('error', 'svc_tick_failed', { err: errInfo(e) }); } }, svcTickMs);
  svcTimer.unref();

  return {
    server, db, keyRestore, eraseAccount, purgeRecovery: () => passwordRecovery.purge(), recoveryHeld: () => keyCarry.held, gitlabTick, checkDue, checkSessions, backupNow, purge, purgeEmpty, dropOldFeedbackFiles, probeDb, encrypted,
    svcTick, // 시험용: 서비스 봇 대기열 정리를 지금 시각(또는 준 시각)으로 한 번 돌려요
    siteCounts, // 시험용: 모은 방문·다운로드 수를 바로 써요(flush)
    svcConnect, // 공급자 모듈·시험이 부르는 외부 연결 바탕(saveConnection·receive·linkIdentity 등)
    restoreGameTimers: () => games.restoreTimers(), // 시험용: DB 의 마감으로 게임 타이머를 다시 걸어요(서버를 켤 때와 같은 길)
    gameMemory: () => games.memoryStats(), // 시험용: 게임이 메모리에 둔 맡기·타이머·행동 속도·씨앗 약속의 수
    agentWaitCount: () => agentWaits.size, // 시험용: 미뤄 둔 에이전트 알림 수(돌아오면 지워져야 함)
    // 지금 만드는 백업이 끝날 때까지 기다립니다(시험용).
    backupIdle: () => backupChain,
    walIdle: () => walJob ?? Promise.resolve(), // 시험용: 큰 WAL 을 비우는 일이 끝날 때까지
    close: () => new Promise((r) => {
      issueStopping = true;
      clearInterval(heartbeat); clearInterval(purgeTimer); clearInterval(dueTimer); clearInterval(sessionTimer); clearInterval(recoveryTimer); clearInterval(gitlabTimer); clearInterval(svcTimer);
      clearInterval(watchTimer); clearInterval(loopTimer); clearInterval(dropTimer); clearTimeout(backupTimer); clearTimeout(walTimer); loopDelay.disable();
      games.close();
      siteCounts.flush(); // 연결이 늦게 닫혀 강제로 끝나도 지금까지 센 것은 남게. 그 뒤에 센 것은 연결이 모두 닫히면 써요
      // 백업 작업 스레드가 DB 를 쥔 채 남지 않게, 끝난 뒤에 닫았다고 알립니다(바로 같은 DB 를 다시 열 때 database is locked 가 나지 않게).
      const worker = Promise.all([backupWorker, walWorker].map((w) => w?.terminate().catch(() => {})));
      for (const g of gates.values()) if (g.timer) clearTimeout(g.timer);
      // 인증 전 자리를 기다리던 연결(아직 WebSocket 으로 바꾸지 않음)은 그냥 끊습니다.
      for (const g of preAuth.values()) for (const e of g.queue.splice(0)) { clearTimeout(e.timer); e.socket.destroy(); }
      preAuthQueued = 0;
      pushClosed = true;
      for (const t of pushTimers) clearTimeout(t);
      pushTimers.clear();
      for (const t of presenceWait.values()) clearTimeout(t);
      presenceWait.clear();
      clearTimeout(presenceFlushTimer);
      clearImmediate(presenceFlushTimer);
      presenceFlushTimer = null;
      presencePending.clear();
      // 업그레이드된 소켓은 HTTP 종료 콜백과 별도로 닫힙니다. DB를 쓰는 detach까지 기다립니다.
      const socketsClosed = [wss].map(wsServer => new Promise(resolve => wsServer.close(resolve)));
      for (const c of wss.clients) c.terminate();
      server.close(() => {
        Promise.allSettled([worker, externalErasureJob, ...socketsClosed]).then(() => { siteCounts.close(); deletionJournal?.close(); r(); });
      });
    }),
  };
}

// 환경 변수를 읽어 서버 설정으로 바꿉니다. 잘못 적은 값은 조용히 넘기지 않고 오류로 멈춥니다
// (예: ROOM_FILES_MAX_MB=abc 면 상한이 꺼지고, TRUST_PROXY=true 면 0 으로 읽혀 꺼지던 문제).
export function configFromEnv(env = process.env) {
  const bad = (name, why) => new Error(`환경 변수 ${name} 의 값이 올바르지 않아요: "${env[name]}" (${why})`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  const num = (name, def, { min = 0, integer = true } = {}) => {
    const raw = env[name];
    if (raw === undefined || raw === '') return def;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min || (integer && !Number.isInteger(n))) throw bad(name, `${min} 이상의 ${integer ? '정수' : '숫자'}여야 해요.`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    return n;
  };
  const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
  // 인증서·키는 둘 다 있거나 둘 다 없어야 합니다. 하나만 있거나 빈 값이면 HTTP 로 조용히 뜨지 않고 멈춥니다.
  const tlsNamed = env.ROOM_TLS_CERT !== undefined || env.ROOM_TLS_KEY !== undefined;
  if (tlsNamed && !(env.ROOM_TLS_CERT && env.ROOM_TLS_KEY)) {
    throw new Error('ROOM_TLS_CERT와 ROOM_TLS_KEY에는 둘 다 파일 경로를 적어야 해요(하나만 있거나 빈 값이면 HTTPS로 뜰 수 없어요). HTTP로 실행하려면 두 줄을 모두 지워 주세요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  if (!['', '0', '1'].includes(env.ROOM_BACKUP ?? '')) throw bad('ROOM_BACKUP', '0(끔)이나 1(켬)이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!['', '0', '1'].includes(env.ROOM_ACCOUNT_DELETION ?? '')) throw bad('ROOM_ACCOUNT_DELETION', '0(끔)이나 1(켬)이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!['', '0', '1'].includes(env.ROOM_ACCOUNT_RECOVERY ?? '')) throw bad('ROOM_ACCOUNT_RECOVERY', '0(끔)이나 1(켬)이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (env.ROOM_ACCOUNT_RECOVERY === '1' && env.MAIL_TRANSPORT !== 'ses') {
    throw bad('ROOM_ACCOUNT_RECOVERY', '비밀번호 재설정에는 MAIL_TRANSPORT=ses가 필요해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  if (!['', 'errors', 'changes', 'all'].includes(env.ROOM_LOG_REQUESTS ?? '')) throw bad('ROOM_LOG_REQUESTS', 'errors·changes·all 가운데 하나여야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!['', '0', '1'].includes(env.ROOM_PURGE_EMPTY ?? '')) throw bad('ROOM_PURGE_EMPTY', '0(모두 나간 채널을 지우지 않음)이나 1(서버를 켤 때 지움, 기본)이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!['', '0', '1'].includes(env.ROOM_ACCOUNT_LEFTOVERS ?? '')) throw bad('ROOM_ACCOUNT_LEFTOVERS', '0(탈퇴한 사람이 남긴 것을 켤 때 치우지 않음)이나 1(치움, 기본)이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!['', '0', '1'].includes(env.PUBLIC_MODE ?? '')) throw bad('PUBLIC_MODE', '0(사내망)이나 1(인터넷에 열린 서버)이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!['', '0', '1'].includes(env.ROOM_SERVICE_BOTS ?? '')) throw bad('ROOM_SERVICE_BOTS', '0(서비스 봇 끔, 기본)이나 1(켬)이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!['', 'ses', 'log'].includes(env.MAIL_TRANSPORT ?? '')) throw bad('MAIL_TRANSPORT', 'ses(AWS SES)나 log(개발용, 서버 로그에 남김)여야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (!['', '0', '1'].includes(env.SIGNUP_CODE ?? '')) throw bad('SIGNUP_CODE', '0(가입 인증번호 끔, 개발·시험용)이나 1(켬)이어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (env.MAIL_TRANSPORT === 'ses' && !accountMailSender(env.MAIL_FROM)) {
    throw new Error(`MAIL_TRANSPORT=ses 로 이메일을 보내려면 보내는 주소(MAIL_FROM, 예: Oh! About <no-reply@example.com>)를 적어야 해요: "${env.MAIL_FROM ?? ''}"`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  // 가입 인증번호: 메일 발송 설정이 있으면 켜집니다(SIGNUP_CODE=0 이면 끔). 메일 설정이 없는 사내 서버는 지금처럼 인증번호 없이 가입합니다.
  // SIGNUP_CODE=1 인데 메일 설정이 없으면 번호를 보낼 수 없으므로 멈춥니다. 공개 모드는 아래 publicModeProblem 이 ses 와 인증번호를 요구합니다.
  const mail = { transport: env.MAIL_TRANSPORT || '', from: String(env.MAIL_FROM || '').trim(), region: env.AWS_REGION || 'ap-northeast-2' };
  const signupCode = env.SIGNUP_CODE === '0' ? false : env.SIGNUP_CODE === '1' || !!mail.transport;
  if (signupCode && !mail.transport) throw new Error('SIGNUP_CODE=1 이면 인증번호를 보낼 이메일 발송 설정(MAIL_TRANSPORT)이 있어야 해요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  // 더는 쓰지 않는 설정: 적혀 있어도 읽지 않고(값이 무엇이든 아무것도 지우지 않음), 시작할 때 한 줄 알립니다.
  const unused = ['ROOM_KEEP_DAYS', 'ROOM_ACK_REQUIRE'].filter((name) => env[name] !== undefined && env[name] !== '');
  const filesMaxMb = num('ROOM_FILES_MAX_MB', null, { min: 1, integer: false });
  num('ROOM_DEPLOY_BACKUP_KEEP_DAYS', 14, { min: 1 });
  // 폰 앱 출처: 쉼표로 적은 출처만 받습니다(비우면 기본값). 출처는 "scheme://host[:port]" 모양만(경로 없이).
  const appOrigins = env.APP_ORIGINS === undefined || env.APP_ORIGINS === '' ? DEFAULT_APP_ORIGINS : list(env.APP_ORIGINS);
  for (const o of appOrigins) if (!/^[a-z][a-z0-9+.-]*:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(o)) throw bad('APP_ORIGINS', `출처는 capacitor://localhost 처럼 경로 없이 적어야 해요: ${o}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  const push = pushConfigFromEnv(env);
  const dbPath = env.ROOM_DB || new URL('../data/rooms-v2.db', import.meta.url).pathname;
  // 공개 모드: 빠진 설정이 있으면 시작하지 않습니다(--check 도 같은 이유로 멈춤).
  const publicMode = env.PUBLIC_MODE === '1';
  // 공식 사이트: 비우거나 auto 면 공식 주소로 온 요청에만, 1 이면 늘, 0 이면 내지 않음
  const officialSite = new Map([['', 'auto'], ['auto', 'auto'], ['1', 'on'], ['0', 'off']]).get(env.ROOM_OFFICIAL_SITE ?? '');
  if (!officialSite) throw bad('ROOM_OFFICIAL_SITE', 'auto·1·0 중 하나'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  if (publicMode) {
    const why = publicModeProblem({ trustProxy: num('TRUST_PROXY', 0), trustedProxies: list(env.TRUSTED_PROXY_IPS), publicUrl: env.PUBLIC_URL || '', mailTransport: mail.transport, mailFrom: mail.from, signupCode });
    if (why) throw new Error(why);
  }
  return {
    port: num('PORT', 4610, { min: 1 }),
    host: env.HOST || '0.0.0.0',
    dbPath,
    unused,
    options: {
      dbPath,
      downloadDir: env.ROOM_DOWNLOADS || new URL('../downloads', import.meta.url).pathname,
      tls: tlsNamed ? { cert: env.ROOM_TLS_CERT, key: env.ROOM_TLS_KEY } : null,
      allowedDomain: env.ALLOWED_DOMAIN || '',
      publicMode,
      accountDeletionEnabled: env.ROOM_ACCOUNT_DELETION === '1',
      accountRecoveryEnabled: env.ROOM_ACCOUNT_RECOVERY === '1',
      healthToken: (() => {
        const v = String(env.ROOM_HEALTH_TOKEN || '').trim();
        if (v && (v.length < 16 || v.length > 200 || /[^\x21-\x7e]/.test(v))) throw bad('ROOM_HEALTH_TOKEN', '16~200자, 공백 없는 영문·숫자·기호'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
        return v;
      })(),
      supportEmail: readSupportEmail(env.ROOM_SUPPORT_EMAIL),
      officialSite,
      reportKeepDays: num('ROOM_REPORT_KEEP_DAYS', REPORT_KEEP_DAYS, { min: 1 }),
      signupCode, openerLeadsOrg: true,
      privateProfiles: true, // 운영에서는 늘 비공개로 시작해요(시험용 환경 값을 보지 않음, db.js privateProfilesByDefault)
      mail, // 메일 발송 설정({ transport, from, region }). 시작할 때 createMailer 로 만듭니다(--check 는 만들지 않음).
      publicEmailDomains: list(env.PUBLIC_EMAIL_DOMAINS),
      trustProxy: num('TRUST_PROXY', 0), // 앞에 둔 프록시 수
      trustedProxies: list(env.TRUSTED_PROXY_IPS), // 프록시의 접속 주소(비우면 127.0.0.1·::1)
      publicUrl: env.PUBLIC_URL || '',
      allowedHosts: list(env.ALLOWED_HOSTS),
      filesDir: env.ROOM_FILES || '',
      limits: filesMaxMb === null ? {} : { filesTotalBytes: filesMaxMb * 1024 * 1024 },
      backupDir: env.ROOM_BACKUP === '0' ? '' : (env.ROOM_BACKUP_DIR || undefined),
      backupKeep: num('ROOM_BACKUP_KEEP', 14, { min: 1 }),
      // 요청 로그: 기본은 5xx·느린 요청과 바꾸는 요청(changes). all 이면 읽는 요청까지 모두.
      requestLog: env.ROOM_LOG_REQUESTS || 'changes',
      // 서버를 켤 때 모두 나가서 구성원이 없는, 보관되지 않은 방(1:1 대화 제외)을 지울지. 0 이면 지우지 않고 그대로 둡니다.
      purgeEmptyRooms: env.ROOM_PURGE_EMPTY !== '0',
      sweepLeftovers: env.ROOM_ACCOUNT_LEFTOVERS !== '0',
      gitlab: gitlabConfig({ url: env.GITLAB_URL, project: env.GITLAB_PROJECT, token: env.GITLAB_TOKEN, erasureToken: env.GITLAB_FEEDBACK_ERASURE_TOKEN }),
      github: githubConfig({ repo: env.GITHUB_REPO, token: env.GITHUB_TOKEN, erasureToken: env.GITHUB_FEEDBACK_ERASURE_TOKEN }),
      appOrigins,
      // 서비스 봇 v2(server/src/svcBots.js): 출시 전까지 운영은 끔(기본). 시험 서버만 ROOM_SERVICE_BOTS=1.
      serviceBots: env.ROOM_SERVICE_BOTS === '1',
      // 서비스 봇 외부 연결 바탕(svcConnect.js): 공급자 PR 이 모두 들어올 때까지 운영은 끔. ROOM_SVC_KEY_ROTATE: 값을 바꿔 띄우면 서버 보관 열쇠를 한 번 바꿔요.
      svcConnectors: env.ROOM_SVC_CONNECTORS === '1',
      svcKeyRotate: env.ROOM_SVC_KEY_ROTATE || '',
      // 꽂을 공급자(svcConnect.js). 하위 표지: ROOM_SVC_GITHUB·ROOM_SVC_GITLAB·ROOM_SVC_JIRA·ROOM_SVC_SLACK·ROOM_SVC_GOOGLE=0 이면 그 연결을 꺼요(기본 켬, 외부 연결 표지가 켜져 있을 때만 쓰임).
      svcProviders: [
        // ROOM_SVC_ALLOW_LOCAL=1: 시험·개발용 가짜 GitHub·GitLab·Jira(http·이 컴퓨터·사설 주소)를 받아요. 운영은 비워 둬요(https·바깥 주소만, 보안 검토 3번).
        ...(env.ROOM_SVC_GITHUB === '0' ? [] : [createGithubProvider({ allowLocal: env.ROOM_SVC_ALLOW_LOCAL === '1' })]),
        ...(env.ROOM_SVC_GITLAB === '0' ? [] : [createGitlabProvider({ allowLocal: env.ROOM_SVC_ALLOW_LOCAL === '1' })]),
        ...(env.ROOM_SVC_JIRA === '0' ? [] : [createJiraProvider({ allowLocal: env.ROOM_SVC_ALLOW_LOCAL === '1' })]),
        ...(env.ROOM_SVC_SLACK === '0' ? [] : [createSlackProvider()]),
        ...(env.ROOM_SVC_GOOGLE === '0' ? [] : createGoogleProviders()),
      ],
      push, // 폰 알림 발송부 설정({ apns, fcm }). 시작할 때 createPushSenders 로 키 파일을 읽어 만듭니다(--check 도 읽어서 확인).
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stop = (message) => { console.error(message); process.exit(1); };
  let conf;
  try { conf = configFromEnv(process.env); } catch (e) { stop(`설정 오류: ${e.message}`); } // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  const { port, host, dbPath, options } = conf;
  const noteUnused = () => { for (const name of conf.unused) logLine('warn', 'unused_setting', { name, action: `${name} 은(는) 더는 쓰지 않는 설정이에요. 서버는 대화와 첨부를 방이 삭제될 때까지 보관해요. room.env 에서 지워도 돼요.` }); }; // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  // --check: 설정만 확인하고 끝냅니다(배포 스크립트가 컨테이너를 바꾸기 전에 부름). DB 는 열지 않습니다.
  if (process.argv.includes('--check')) {
    try {
      if (options.tls) createSecureContext({ cert: readFileSync(options.tls.cert), key: readFileSync(options.tls.key) });
      if (options.publicUrl) new URL(options.publicUrl);
      // 메일 발송: 설정 모양을 보고, SES 면 보내는 데 쓰는 SDK 가 이미지에 있는지도 봅니다(메일은 보내지 않음).
      createMailer(options.mail);
      if (options.mail.transport === 'ses') await import('@aws-sdk/client-sesv2');
      // 폰 알림 키: 파일을 읽고 모양만 확인합니다(Apple·Google 로 보내지는 않음).
      const senders = createPushSenders(options.push);
      console.log(`폰 알림: iOS ${senders.ios ? '켜짐' : '꺼짐'} · Android ${senders.android ? '켜짐' : '꺼짐'}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
      senders.ios?.close();
    } catch (e) { stop(`설정 오류: ${e.message}`); } // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    console.log('설정 확인: 문제없어요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    process.exit(0);
  }
  // DB·첨부·백업 파일은 이 서버를 돌리는 계정만 읽게 만듭니다(새로 만드는 파일 600, 폴더 700).
  process.umask(0o077);
  // --signup-code <메일>: 메일을 보내지 않고 그 메일의 가입 인증번호를 만들어 보여 주고 끝냅니다(10분 유효). 돌고 있는 서버와 같은 DB 를 써도 됩니다.
  const codeAt = process.argv.indexOf('--signup-code');
  if (codeAt !== -1) {
    try {
      const db = openDb(dbPath, { privateProfiles: true });
      const { email, code } = issueSignupCode(db, process.argv[codeAt + 1]);
      db.close();
      console.log(`${email} 의 가입 인증번호: ${code} (10분 동안 쓸 수 있어요. 메일은 보내지 않았어요.)`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
      process.exit(0);
    } catch (e) { stop(`인증번호를 만들지 못했어요: ${e.message}`); } // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  // --new-server-id: 서버 고유 번호를 새로 만들고 끝냅니다(운영 DB 사본으로 띄운 시험 서버가 운영 서버와 같은 번호를 내지 않게).
  // 앱은 이 번호로 이 Mac 의 자료를 나누므로, 같은 번호의 서버 두 곳에 붙으면 두 서버의 자료가 한 곳에 섞입니다.
  if (process.argv.includes('--new-server-id')) {
    try {
      const db = openDb(dbPath, { privateProfiles: true });
      const id = resetServerId(db);
      db.close();
      console.log(`서버 고유 번호를 새로 만들었어요: ${id}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
      process.exit(0);
    } catch (e) { stop(`서버 고유 번호를 만들지 못했어요: ${e.message}`); } // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  const rotateKey = process.argv.includes('--rotate-svc-secret-key');
  try {
    const keyLock = lockSvcSecretKey(dbPath);
    if (keyLock) process.once('exit', () => keyLock.close());
  } catch (e) { stop(e.message); }
  // --rotate-svc-secret-key: 서버와 같은 잠금을 쥔 동안 비밀값을 새 열쇠로 다시 잠그고 끝냅니다.
  if (rotateKey) {
    try {
      const db = openDb(dbPath, { privateProfiles: true });
      const r = rotateSvcSecretKey(db, dbPath);
      db.close();
      console.log(`서비스 봇 비밀값 열쇠를 바꿨어요: 다시 잠금 ${r.relocked}개`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
      process.exit(0);
    } catch (e) { stop(`서비스 봇 비밀값 열쇠를 바꾸지 못했어요: ${e.message}`); } // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  }
  // 스스로 끝내기: 반쯤 고장 난 채(떠 있지만 저장하지 못하거나 오류가 이어짐) 계속 돌지 않고 끝내, 컨테이너의 재시작 정책이 다시 띄우게 합니다.
  // 기준은 보수적입니다: DB 쓰기 확인이 30초 간격으로 5번 연달아 실패하거나(약 2분 반), 처리하지 못한 오류가 1분 안에 5번 날 때만.
  const fatal = (reason, extra = {}) => {
    logLine('error', 'fatal_exit', { reason, ...extra, action: '프로세스를 끝내요. 컨테이너가 다시 띄워요(--restart unless-stopped).' }); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    setTimeout(() => process.exit(1), 200).unref();
  };
  let srv;
  let push;
  try { push = createPushSenders(options.push); } catch (e) { stop(`설정 오류: ${e.message}`); } // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  try { srv = createRoomServer({ ...options, push, mailer: createMailer(options.mail), onFatal: (reason) => fatal(reason) }); } catch (e) { stop(`서버를 시작하지 못했어요: ${e.message}`); } // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  // 예전에 644 로 만들어진 DB 파일도 소유자만 읽게 좁힙니다.
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) { try { chmodSync(f, 0o600); } catch {} }
  const burst = errorBurst(5, 60e3);
  process.on('uncaughtException', (e) => {
    logLine('error', 'uncaught', { err: errInfo(e) });
    if (burst()) fatal('uncaught_burst');
  });
  // 컨테이너를 멈출 때(SIGTERM) 연결을 닫고 DB 를 정리한 뒤 끝냅니다(배포 스크립트가 멈춘 DB 를 복사할 수 있게).
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      setTimeout(() => process.exit(0), 3000).unref();
      push.ios?.close();
      srv.close().then(() => { try { srv.db.close(); } catch {} process.exit(0); });
    });
  }
  // 포트가 이미 쓰이고 있는 등으로 듣지 못하면, 듣지도 않는 채 떠 있지 않고 오류로 끝냅니다.
  let listening = false;
  srv.server.on('error', (e) => {
    if (!listening) stop(`서버가 ${host}:${port} 에서 듣지 못했어요: ${e.message}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    logLine('error', 'server_error', { err: errInfo(e) });
  });
  srv.server.listen(port, host, () => {
    listening = true;
    console.log(`방 서버 시작: ${options.tls ? 'https' : 'http'}://${host}:${port} (DB ${dbPath})`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    noteUnused();
    console.log(options.github ? `이슈 연동: GitHub(${options.github.repo})` : options.gitlab ? `이슈 연동: GitLab(프로젝트 ${options.gitlab.project})` : '이슈 연동: 꺼짐'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    console.log(options.signupCode ? `가입 인증번호: 켜짐(메일 ${options.mail.transport})` : '가입 인증번호: 꺼짐'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    console.log(`폰 알림: iOS ${push.ios ? '켜짐' : '꺼짐'} · Android ${push.android ? '켜짐' : '꺼짐'} · 폰 앱 출처 ${options.appOrigins.join(', ')}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    if (options.mail.transport === 'log') console.warn('주의: MAIL_TRANSPORT=log 라 가입 인증번호가 메일 대신 서버 로그에 남아요(개발용).'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    if (!options.github && ['GITHUB_REPO', 'GITHUB_TOKEN'].some((n) => process.env[n])) console.warn('주의: GitHub 이슈 연동은 GITHUB_REPO·GITHUB_TOKEN 이 모두 있어야 켜져요.'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    const glNames = ['GITLAB_URL', 'GITLAB_PROJECT', 'GITLAB_TOKEN'];
    if (!options.gitlab && glNames.some((n) => process.env[n])) console.warn(`주의: GitLab 연동은 ${glNames.join('·')} 가 모두 있어야 켜져요. 비어 있는 것: ${glNames.filter((n) => !process.env[n]).join(', ')}`); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
    if (!srv.encrypted) console.warn('주의: 연결이 암호화되지 않았어요(HTTP). 대화 내용은 앱이 잠가서 보내지만, 로그인용 값·세션 토큰과 방 이름 같은 정보가 그대로 오가요. ROOM_TLS_CERT·ROOM_TLS_KEY로 HTTPS를 켜거나, 앞단 프록시에서 HTTPS를 끝내고 PUBLIC_URL을 https 주소로 적어 주세요(server/deploy.md).'); // hangul-ok: 운영자가 보는 설정 오류·로그(요청한 사람에게 보이지 않음)
  });
}
