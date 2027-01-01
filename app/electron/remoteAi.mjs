import { hasGrant } from '../core/aiGrant.mjs';
// 원격 내 AI 의 Mac 쪽 실행기(docs/remote-ai.md): 같은 사용자의 폰이 방 서버를 거쳐 보낸 요청을 받아, 이 Mac 의 기존 실행 경로(홈 대화·채널의 내 AI·승인)로
// 처리하고, 결과와 진행(스트리밍·도구 활동·끝·오류·승인 요청)을 폰으로 돌려보냅니다. 서버는 중계만 하고 내용은 모릅니다(app/core/remote.mjs 로 자기 잠금).
//
// 지키는 것
//   · "폰에서 내 AI 쓰기"(prefs.remoteAi, 기본 켜짐)가 꺼져 있으면 모든 요청을 거절하고 이벤트도 보내지 않습니다.
//   · 폰의 승인은 "폰에서도 승인 받기"(prefs.remoteApprovals, 기본 켜짐)가 켜져 있을 때만 받습니다. 꺼져 있으면 폰에는 "Mac 에서 승인이 필요해요"만 갑니다.
//     폰에서 고를 수 있는 답은 한 번 허용·거절(계획은 승인 뒤 방식, 되묻는 선택지는 글자)뿐입니다. "계속 허용"·"다시 묻지 않기"는 권한을 넓히는 설정이라 Mac 에서만 고릅니다.
//     한쪽에서 답하면 Mac 의 대기 목록에서 빠지므로(먼저 온 답 하나만 반영) 다른 쪽의 같은 요청은 닫힙니다.
//   · 요청 종류는 정해 둔 것(OPS)만 받습니다. 설정·보안을 바꾸는 요청은 없습니다. 폴더는 이미 확인한 것과 내 작업이 있던 것만 씁니다(실행부 deps 가 확인).
//     아직 확인하지 않은 폴더면 confirm_needed 로 돌려보내고, 폰이 Mac 확인 창과 같은 글로 물어 승인하면 그 물음의 표(agree)를 실어 다시 보냅니다(soloRunner.mjs askPhone).
//     "폰에서도 승인 받기"를 꺼 두면 묻지 않고 예전처럼 거절합니다.
//   · 앱 기록(appLog)에는 요청 종류만 남기고 내용은 남기지 않습니다.
//   · 받은 요청은 방향(폰 → Mac)·시각(±5분)·번호(처음 보는 것)를 확인한 것만 처리합니다.
//   · 요청에는 보낸 기기의 서명이 있어야 합니다(core/remote.mjs sealSigned·openSigned). 내 계정의 서명 열쇠로 만든 서명만 받고, 받는 기기(to)가 이 Mac 이어야 합니다.
//     서명이 없는 요청(옛 폰)은 기본으로 거절하고 폰에 "폰 앱을 업데이트해 주세요"(code: phone_update)를 돌려줍니다(requireSigned: false 면 옛 폰도 받음).
//     서명이 있는데 맞지 않으면 아무 답 없이 버립니다. Mac 이 보내는 결과·이벤트에도 서명을 붙여 새 폰이 출처를 확인합니다.
// Electron 을 쓰지 않습니다(시험: test/remoteAi.test.mjs). 실제 실행은 main.mjs 가 넘기는 deps 가 합니다.
import { withoutDeliveryRow } from '../core/delivery.mjs';
import { CHAT_PLATFORM_IDS, isChatPlatform, shortAiName } from './agentPlatforms.mjs';
import { ipcErrorKey } from './ipcErrorKey.mjs';
import { planAnswer } from './planChoices.mjs';
import { addFileLines, changedFiles, shownFileLines, undoScope, entryParts, entryTook, keptPlan, nestParts, runCounts, runSummary, thinkingTitle } from '../src/lib/aiParts.js';
import { answersOf, shownAnswer, splitParts } from '../src/lib/steerOrder.js';
import { askHomes, canJoin } from '../src/lib/askRows.js';
import { withRemoteConsent } from './remoteConsent.mjs';
import { remoteAiScope, REMOTE_BODY_MAX, REMOTE_DIR, REMOTE_FILE_PART, REMOTE_PAGE_BYTES, RemoteReplay, isRemoteId, openSigned, sealSigned } from '../core/remote.mjs';
import { createHash } from 'node:crypto';
import { AI_FILE_MAX, AI_FILES_PER_MESSAGE } from './aiFiles.mjs';
import { FOLDER_SERVERS_MAX } from './ai/ompMcp.mjs';
import { AI_FULL_PARTS_MAX, fullPart } from './remoteImage.mjs';
import { SENT_VIDEO_PARTS_MAX, sentFilm, sentPicture } from './sentImages.mjs';
import { namedSession } from './soloScope.mjs';
import * as appLog from './appLog.mjs';
import { saidError } from './localError.mjs';
import { plainPreview } from '../core/notificationPreview.mjs';
import { roomKind, thisRoom } from '../core/roomTerms.mjs';
import { queuedStarts } from '../core/flowStart.mjs';
import { t } from '../core/i18n/index.mjs';
import { askRequest } from './ipcGuard.mjs';
import { parseSlashInput } from './aiCommands.mjs';
import { entryPhonePaths, withPhonePath } from './remotePath.mjs';
import { ASK_TOOL_NAMES, ASK_WEB } from './askTools.mjs';
import { REVIEW_REMOTE_DIFF_BYTES, reviewRemoteDiff, reviewRemoteInput, reviewRemoteList } from './remoteReview.mjs';
import { REMOTE_TOOL_OPS } from './remoteTools.mjs';
import { clipShell } from './ai/shellText.mjs';
import { blockedBy, shownOutput } from './ai/denyText.mjs';
import { answerText, pickedLabels } from './ai/acpAsk.mjs';

const IMAGE_REF = /^[a-f0-9]{64}\.(png|jpg|gif|webp)$/;
const ENTRY_ID = /^[A-Za-z0-9._:/-]{1,200}$/;
export const REMOTE_OPS = ['info', 'limits', 'rules', 'consent.preflight', 'solo.list', 'solo.history', 'solo.read', 'solo.pin', 'solo.rename', 'solo.fork', 'solo.manage', 'solo.start', 'solo.file', 'solo.send', 'solo.stop', 'queue.steer', 'queue.send', 'queue.cancel', 'file.drop', 'solo.watch', 'room.file', 'room.ask', 'room.rewrite', 'room.summarize', 'room.log', 'room.stop', 'room.watch', 'ws.info', 'ws.open', 'ws.continueChannelWork', 'ws.reviewDecision', 'ws.flowStart', 'ws.flowNote', 'ws.flowUnqueue', 'ws.flowAuto', 'ws.flowLeave', 'ws.noticeClose', 'ws.memoryOk', 'ws.handoff', 'ws.handoffPost', 'ws.handoffRetry', 'ws.taskChange', 'ws.platform', 'ws.options', 'room.botOptions', 'solo.options', 'ai.commands', 'ai.mentions', 'unwatch', 'approval.list', 'approval.respond', 'ai.image', 'ai.sent', 'ai.sentLook', 'ai.sentVideo', 'svcBots.list', 'svcBots.open', 'svcBots.todo', 'svcBots.ask', 'svcBots.runNow', 'svcBots.cancel', 'svcBots.noSend', 'svcBots.extAct', 'svcBots.retry', 'svcBots.memoryOk', 'svcBots.runLog', 'svcBots.revertUpkeep', 'task.stop', 'turn.undo', 'task.log', 'wait.cancel', 'wait.now', 'wait.accept', 'wait.drop', 'ask.status', 'ask.notice', 'ask.start', 'ask.stop', 'ask.find', 'review.list', 'review.diff', ...REMOTE_TOOL_OPS];
const OPS = new Set(REMOTE_OPS);
const WATCH_MS = 30 * 60e3; // 폰이 한 범위를 보고 있다고 보는 시간(그 범위로 요청하거나 watch 할 때마다 늘어남)
const FLUSH_MS = 150; // 스트리밍 조각을 묶어 보내는 간격
const TEXT_MAX = 100000; // 보낼 글
const IMAGE_MAX = 128 * 1024; // 폰에서 보내는 작은 그림(푼 바이트). base64 를 다시 잠가 base64 로 실으므로 body 상한(256KB) 안에 들게 작게 둠
const SAID_MAX = 20000; // 봇을 부른 사람이 쓴 글(넘으면 폰에서는 답하지 못하고 Mac 에서 답함)
const DETAIL_MAX = 100000; // 폰에 보이는 승인 내용(넘으면 폰에서는 답하지 못하고 Mac 에서 답함)
const PAGE_TEXT_MIN = 900; // 자리가 모자라도 줄마다 남기는 글(바이트, 한글 300자)
const LOG_PAGE = 30;
const SID = /^[0-9a-f]{24}$/;
// 서비스 봇 실행 기록(svcBots.runLog): 원격 한 번(잠근 body 256KB)에 들게 나눠 보내요(ai.image 처럼 Mac 이 줄여서 줌).
// 첫 쪽(part 0)은 단계·상태 같은 짧은 값만, 다음 쪽부터 결과 글을 RUN_LOG_PART 글자씩(한글 3바이트 × 4/3 base64 → 160KB 안).
// 결과 글은 RUN_LOG_TEXT_MAX 글자까지(넘으면 cut), 서버의 10초 4MB 한도 안에서 폰이 한 쪽씩 차례로 받아요.
export const RUN_LOG_PART = 40000;
export const RUN_LOG_TEXT_MAX = 400000;
const RUN_LOG_STEPS = 100;
const SOLO_KEY = /^[a-z]+:[A-Za-z0-9._:-]{1,200}$/;
// 폰 새 작업의 여러 파일(solo.file, PH-018 후속): Mac 새 작업 화면과 같은 한도(파일 하나 AI_FILE_MAX, 한 번에 AI_FILES_PER_MESSAGE 개)를
// REMOTE_FILE_PART 바이트 조각으로 차례로 받아 합쳐요. 원격 메시지 하나하나가 이미 잠기고 서명돼 있고, 다 받으면 폰이 마지막 조각에 실은 SHA-256 으로 다시 봐요.
const UPLOAD_ID = /^[A-Za-z0-9_-]{16,64}$/;
const FILE_HASH = /^[0-9a-f]{64}$/;
const UPLOADS_MAX = 4; // 폰 하나가 동시에 보내는 중인 파일(폰은 하나씩 보냄, 폰 세션마다 셈)
const UPLOAD_IDLE_MS = 2 * 60e3; // 조각이 이만큼 오지 않으면 받던 파일을 버림. 다 받은 올리기의 결과도 이만큼 기억(마지막 조각을 다시 보낸 폰에 같은 답)
// 폰은 파일을 하나씩 올려요: 그 폰이 받는 중 4개가 찬 채로 새 올리기를 시작하면, 조각이 이만큼 오지 않은 올리기(그만둔 것)를 오래된 것부터 버려 자리를 내요.
// 폰의 busy 다시 시도(약 1분)가 2분 정리보다 먼저 끝나 막히지 않게(감사 P2 다시 검토 7)
const UPLOAD_STALE_MS = 30e3;
const PHONE_FILE_MS = 30 * 60e3; // 받아 둔 파일을 보내지 않으면 이만큼 뒤에 지움
const SWEEP_MS = 60e3; // 받는 중·받아 둔 파일이 있는 동안 이만큼마다 치움(요청이 오지 않아도 30분 뒤 지우기가 실제로 되게)
// 받는 중(밝힌 크기)과 받아 두고 아직 보내지 않은 파일을 모두 합친 상한(모든 폰). 넘으면 too_big 으로 거절(폰은 info.attach.total 로 먼저 막음)
export const PHONE_FILES_TOTAL = 200 * 1024 * 1024;
// 받는 중과 받아 두고 아직 보내지 않은 파일의 개수 상한(모든 폰, 감사 참고 D). 작은 파일을 아주 많이 쌓아 Mac 의 임시 파일·기억이 늘지 않게. 넘으면 too_big
export const PHONE_FILES_COUNT = 400;

/**
 * 칸(parts)을 모르는 옛 폰의 카드에 그 요청이 다 보이는지. 옛 폰은 글(detail)의 첫 줄만 카드에 보이고 거기서 바로 승인할 수 있어요.
 * 그래서 짧은 한 줄이고 뜻이 숨지 않은 요청만 참이에요. Codex 가 더 넓은 권한·접속·터미널에 넣을 글자를 묻는 요청은 한 줄이어도 옛 폰이 무엇인지 알리지 못해요.
 */
const OLD_PHONE_LINE = 200;
const WIDE_ASKS = ['permissions', 'widen', 'network', 'stdin'];
export const oldPhoneShows = (item) => {
  const text = String(item?.detail ?? '').trim();
  return !!text && text.length <= OLD_PHONE_LINE && !/[\r\n\u2028\u2029]/.test(text) && !item.unseen && !WIDE_ASKS.includes(item.request);
};
const SHOWN_PHONES = 20; // 보여 준 작업 목록을 기억하는 폰 수(넘으면 먼저 받은 것부터 잊음)
const refuse = (code, message) => Object.assign(new Error(message), { code, remote: true });
/** 폰의 확인 시트가 말할, 멈추는 것의 수. 없으면 싣지 않아요 */
const stopsView = (s) => (s?.work || s?.jobs || s?.repeats || s?.unsure ? { stops: { work: s.work || 0, jobs: s.jobs || 0, repeats: s.repeats || 0, ...(s.unsure ? { unsure: true } : {}) } } : {});
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
/** 고르지 않은 추론 강도로 쓰는 단계(그 작업의 폴더로 푼 값). 없으면 칸을 넣지 않아요 */
const usualOf = (r) => (r?.usualEffort ? { usualEffort: str(r.usualEffort, 20) } : {});
/** 폰에서 승인한 물음의 표(askPhone 의 mark). 모양이 다르면 없는 것으로 봐요 */
const agreeArg = (a) => (typeof a.agree === 'string' && FILE_HASH.test(a.agree) ? a.agree : '');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** 범위(조정부의 방 번호·홈 대화 이름) → 폰에 보이는 모양 */
export function scopeOf(scope) {
  if (typeof scope === 'string') return { kind: 'solo', key: scope };
  if (Number.isSafeInteger(scope) && scope > 0) return { kind: 'room', roomId: scope };
  return null;
}
const keyOf = (scope) => (typeof scope === 'string' ? scope : `room:${scope}`);

// 그림 요청의 답: size 가 없으면 작은 그림, 'full' 이면 선명한 그림의 part 번째 조각
async function imageAnswer(a, thumb, full) {
  if (a.size === undefined) return { src: await thumb() };
  if (a.size !== 'full' || !Number.isSafeInteger(a.part) || a.part < 0 || a.part >= AI_FULL_PARTS_MAX) throw refuse('bad_request', t('main.remoteAi.imageRequestIsntValid'));
  const piece = fullPart(await full(), a.part);
  if (!piece) throw refuse('bad_request', t('main.remoteAi.imagePieceNumberIsnt'));
  return piece;
}
function soloKeyArg(v) {
  if (typeof v !== 'string' || !SOLO_KEY.test(v)) throw refuse('bad_request', t('main.app.taskNumberIsntValid'));
  return v;
}
/** 되풀이가 멈춘다는 물음에 폰에서 하겠다고 했는지: 물은 수(repeats, 옛 폰은 보내지 않아 true). 누르지 않았으면 false */
const stopArg = (a) => a.stopRepeats === true && (Number.isSafeInteger(a.repeats) && a.repeats > 0 ? a.repeats : true);
function roomArg(v) {
  if (!Number.isSafeInteger(v) || v <= 0) throw refuse('bad_request', t('main.ipcGuard.channelDirectMessageNumber'));
  return v;
}
// 봇·실행 번호, 폰이 지시마다 붙인 번호(서버 대기열의 요청 번호로 그대로 써서 같은 지시가 두 번 들어가지 않아요)
function svcNo(v) {
  if (!Number.isSafeInteger(v) || v <= 0) throw refuse('bad_request', t('main.ipc.botNumberIsntValid'));
  return v;
}
function svcAskId(v) {
  if (!isRemoteId(v)) throw refuse('bad_request', t('main.remoteAi.requestNumberIsntValid'));
  return v;
}
function textArg(v) {
  if (typeof v !== 'string' || !v.trim()) throw refuse('bad_request', t('main.remoteAi.theresNothingSend'));
  if (v.length > TEXT_MAX) throw refuse('bad_request', t('main.remoteAi.messageTooLong'));
  return v;
}
// 에이전트에 보내는 말: 사진·파일을 붙였으면 글이 없어도 돼요(Mac 입력칸과 같음)
const askText = (v, attached) => (attached && typeof v === 'string' && !v.trim() ? '' : textArg(v));
// 작은 그림: { name, data(base64) }. 실제로 그림인지는 실행부가 내용으로 다시 봅니다(aiFiles.stage 의 sniffImage).
function imageArg(v) {
  if (v === undefined || v === null) return null;
  if (!v || typeof v !== 'object' || typeof v.data !== 'string' || !/^[A-Za-z0-9+/_-]+=*$/.test(v.data)) throw refuse('bad_request', t('main.remoteAi.imageFormatIsntValid'));
  const bytes = Buffer.from(v.data, 'base64');
  if (!bytes.length || bytes.length > IMAGE_MAX) throw refuse('too_big', t('main.remoteAi.onlyImages128Kb'));
  return { name: str(v.name, 200) || '그림', bytes }; // hangul-ok: default attachment name sent with the message
}

/**
 * 작업 공간 열기·[시작]·[넘기기]에 폰이 함께 보낸 폴더(3b 검토 F9): 없으면 undefined, 있으면 모양만 보고 Mac 이 remoteFolder() 로 다시 판단해요.
 * ''는 기본 작업 폴더예요(새 홈 대화와 같은 뜻). 폰 시트가 그 폴더의 MCP 서버를 함께 보였으면 { path, servers: 보인 이름 }으로 와요.
 */
export function folderArg(v) {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'object') {
    if (typeof v.path !== 'string' || !Array.isArray(v.servers) || v.servers.length > FOLDER_SERVERS_MAX || !v.servers.every((n) => typeof n === 'string' && n.length <= 100)) throw refuse('bad_request', t('main.remoteAi.folderIsntValid'));
    return { path: folderArg(v.path), servers: [...v.servers] };
  }
  if (typeof v !== 'string' || v.length > 4096 || /[\u0000-\u001f]/.test(v)) throw refuse('bad_request', t('main.remoteAi.folderIsntValid'));
  return v;
}

/**
 * 폰이 고른 새 홈 대화의 폴더를 정합니다: 이 Mac 에서 확인한 폴더만(최근 쓴 폴더·기본 작업 폴더). 여기서는 새 폴더 권한을 주지 않아요(폰에서 승인한 폴더는 부르는 쪽이 적은 뒤 넘겨요).
 * folder: ''(기본 작업 폴더) · 경로(최근 쓴 폴더에 있어야 함)
 * @returns {{ cwd: string }}
 */
export function remoteFolder(folder, { recentFolders = [], defaultFolder = '', confirmed = () => false, exists = () => false } = {}) {
  if (typeof folder !== 'string') throw refuse('bad_request', t('main.remoteAi.folderIsntValid'));
  const cwd = folder === '' ? defaultFolder : folder;
  const known = folder === '' ? !!cwd : recentFolders.includes(cwd);
  if (!known || !exists(cwd) || !confirmed(cwd)) throw refuse('folder_unconfirmed', t('main.remoteAi.onlyPickFoldersYouve'));
  return { cwd };
}

/**
 * 폰이 고른 작업 공간 폴더를 이 대화에 연결해도 되는지(3b 검토 F9·G1, 순수). 새 홈 대화와 같은 목록·검사(remoteFolder)를 거치고,
 * 위험 수준(risk(cwd): folderRisk)이 ok 인 폴더만 받아요(warn 은 Mac 의 확인 창에서만 연결). 쓸 수 있는 폴더가 이미 있는 대화는 바꾸지 않아요.
 * current: { folder, ok } 지금 대화의 폴더와 쓸 수 있는지 → { cwd, same } (same: 이미 그 폴더)
 */
// dm: 폴더를 연결할 방의 종류(room.dm, 모르면 null → 종류 없는 말, core/roomTerms.mjs)
export function roomFolderFor(folder, { current = {}, risk = () => ({ level: 'ok' }), macOnly = t('main.remoteAi.connectMac'), dm = null, ...known } = {}) {
  const { cwd } = remoteFolder(folder, known);
  const r = risk(cwd) || { level: 'block', reason: t('main.remoteAi.couldntCheckFolder') };
  if (r.level === 'block') throw refuse('folder_unconfirmed', r.reason || t('main.remoteAi.cantSelectFolder'));
  if (r.level !== 'ok') throw refuse('folder_mac_only', macOnly);
  if (current.folder && current.ok) {
    if (current.folder === cwd) return { cwd, same: true };
    throw refuse('folder_set', t('main.remoteAi.folderAlreadySet', { where: thisRoom(dm, '에는'), kind: roomKind(dm) })); // hangul-ok: Korean-only josa argument of a dictionary sentence
  }
  return { cwd, same: false };
}

/**
 * "/" 목록을 볼 자리 하나: 열린 작업 { key } · 채널의 작업 공간 { roomId } · 서비스 봇 대화 { botId } · 아직 시작하지 않은 새 작업 { ai, folder }(solo.start 가 받는 것과 같은 모양).
 */
function commandsPlace(a) {
  if (['key', 'roomId', 'botId', 'ai'].filter((k) => a[k] !== undefined).length !== 1) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
  if (a.key !== undefined) return { key: soloKeyArg(a.key) };
  if (a.roomId !== undefined) return { roomId: roomArg(a.roomId) };
  if (a.botId !== undefined) return { botId: svcNo(a.botId) };
  if (!isChatPlatform(a.ai)) throw refuse('bad_request', t('main.app.platformNameIsntValid'));
  const folder = folderArg(a.folder);
  if (typeof folder !== 'string') throw refuse('bad_request', t('main.remoteAi.folderIsntValid'));
  return { ai: a.ai, folder };
}
const COMMANDS_MAX = 1000;
const MENTIONS_MAX = 50; // @파일 후보(한 번에 보일 수만큼, 더 치면 좁혀져요)
const COMMANDS_BYTES = 120000;
/**
 * "/" 목록을 폰에 보낼 모양으로: 화면이 쓰는 칸만 남겨요(스킬 파일의 경로 path 와 상태 등은 보내지 않음).
 * 설명은 폰에서 한 줄이라 100자까지, 목록이 길어 넘치면 설명부터 줄이고 그래도 넘치면 뒤의 줄을 빼요.
 */
export function slimCommands(items, max = COMMANDS_BYTES) {
  const row = (i, desc) => ({
    group: str(i.group, 20), kind: str(i.kind, 20), name: str(i.name, 200), desc: str(i.desc, desc), hint: str(i.hint, 80), aliases: (Array.isArray(i.aliases) ? i.aliases : []).filter((x) => typeof x === 'string').slice(0, 5).map((x) => str(x, 200)),
    ...(i.act ? { act: str(i.act, 20) } : {}), ...(i.op ? { op: str(i.op, 20) } : {}),
    ...(i.title ? { title: str(i.title, 120) } : {}), ...(i.tool ? { tool: { key: str(i.tool.key, 300), title: str(i.tool.title, 120) } } : {}), // 앱에 추가한 도구에서 온 줄(로고는 tools.logos)
  });
  const list = items.filter((i) => i && typeof i.name === 'string' && i.name).slice(0, COMMANDS_MAX);
  let out = [];
  for (const desc of [100, 40, 0]) {
    out = list.map((i) => row(i, desc));
    if (Buffer.byteLength(JSON.stringify(out)) <= max) return out;
  }
  let used = 2;
  return out.filter((r) => { used += Buffer.byteLength(JSON.stringify(r)) + 1; return used <= max; });
}

// 답한 계획의 글(대화에 남음): 진행 중에는 넉넉히, 기록 줄은 그 차례의 마지막 계획만 길게. 옛 폰은 모르는 칸이라 예전처럼 한 줄만 그려요.
const PLAN_LIVE = 20000;
const PLAN_LAST = 8000;
const PLAN_EARLIER = 1000;
const planBits = (p, max) => (keptPlan(p) ? { ...(p.go ? { go: str(p.go, 40), ...(p.goMode ? { goMode: str(p.goMode, 48) } : {}) } : {}), planText: String(p.planText).slice(0, max), ...(p.planCut || p.planText.length > max ? { planCut: true } : {}) } : {});

// 승인한 요청이 어느 단계의 것인지(폰도 한 줄로, src/lib/askRows.js). 진행 조각의 번호(id)는 이미 도구 호출의 번호라 그것을 가리키기만 해요.
// 기록 줄은 번호를 p1… 로 바꾸므로 짝지은 조각의 번호(calls)를 실어요(slimTurnParts). 옛 폰은 모르는 칸이라 지금처럼 두 줄로 그려요.
const askBits = (p, home = null) => (!canJoin(p) || !(home || p.call) ? {} : { ...(home ? { calls: home } : { call: p.call }), ...(p.site ? { site: str(p.site, 120) } : {}), ...(p.app ? { app: str(p.app, 80) } : {}) });

// 사람이 거절하지 않았는데 막힌 일(정함 189): 무엇이 막았는지(blocked)와, 폰이 결과를 받지 않는 단계면 훅·플러그인·자동 검토가 적은 까닭(blockedWhy)까지.
// 옛 폰은 모르는 칸이라 상태(denied)대로 "거절함"으로 그려요.
const blockedBits = (p) => {
  const by = blockedBy(p);
  if (!by) return {};
  const why = isCommandStep(p) ? '' : shownOutput(p).trim();
  return { status: 'denied', blocked: by, ...(why ? { blockedWhy: str(why, 300) } : {}) };
};

/** 스트리밍 조각 하나를 폰용으로 줄입니다(생각 글·diff 본문은 싣지 않고, 도구 입력/출력은 명령 단계의 앞뒤만 남긴 것만 — commandIO). 모르는 종류는 null. */
export function slimPart(part, { textMax = 40000 } = {}) {
  if (!part || typeof part !== 'object' || typeof part.kind !== 'string') return null;
  const id = String(part.id ?? '');
  switch (part.kind) {
    case 'text': { const t = String(part.text ?? ''); return { id, kind: 'text', text: t.length > textMax ? t.slice(-textMax) : t, ...(t.length > textMax ? { cut: true } : {}), ...(part.keep ? { keep: true } : {}), ...(part.parent ? { sub: true, parent: str(part.parent, 80) } : {}) }; }
    case 'thinking': return thinkingPart(part, id);
    // group(명령·읽기·찾기·웹…): 폰의 진행 줄이 Mac 과 같은 요약("명령을 실행하는 중", "파일 2개 읽음")을 쓰려면 필요합니다(빠져 있어 "도구를 쓰는 중"으로만 보였음).
    // 결과 이미지는 참조만(폰이 ai.image 로 작은 그림을 받음), 명령은 종료 코드·걸린 시간까지(Mac 의 "종료 1 · 3.2초"와 같게)
    case 'tool': return { id, kind: 'tool', tool: str(part.tool, 80), label: str(part.label, 80), target: str(part.target, 200), status: str(part.status, 20), ...(part.group ? { group: str(part.group, 20) } : {}), ...(part.sub ? { sub: true } : {}), ...(part.parent ? { parent: str(part.parent, 80) } : {}),
      ...(Array.isArray(part.images) && part.images.length ? { images: part.images.slice(0, 8).map((x) => String(x?.ref || '')).filter((r) => IMAGE_REF.test(r)) } : {}),
      ...(Number.isInteger(part.exit) ? { exit: part.exit } : {}), ...(Number(part.ms) > 0 ? { ms: Math.round(Number(part.ms)) } : {}), ...taskBits(part), ...agentBits(part), ...commandIO(part), ...blockedBits(part) };
    // path·root: 작업 폴더 안의 자리(remotePath.mjs 가 붙임). 이름이 같은 파일을 폰이 가려 열어요. 옛 폰은 모르는 칸
    case 'diff': return { id, kind: 'diff', file: str(part.file, 200), ...part.at, added: Number(part.added) || 0, removed: Number(part.removed) || 0, status: str(part.status, 20), ...(part.created ? { created: true } : {}), ...(part.same ? { same: true } : {}), ...(part.parent ? { parent: str(part.parent, 80) } : {}), ...blockedBits(part) };
    case 'todo': return { id, kind: 'todo', items: (Array.isArray(part.items) ? part.items : []).slice(0, 50).map((x) => ({ text: str(x?.text, 300), status: str(x?.status, 20), ...(x?.doing ? { doing: str(x.doing, 200) } : {}), ...(x?.owner ? { owner: str(x.owner, 80) } : {}) })) };
    case 'notice': return { id, kind: 'notice', tone: str(part.tone, 20), text: str(part.text, 1000) };
    case 'question': return slimQuestion(part);
    case 'approval': return { id, kind: 'approval', approvalId: part.approvalId, tool: str(part.tool, 80), summary: str(part.summary, 300), state: str(part.state, 20), expiresAt: part.expiresAt || null, ...askBits(part), ...planBits(part, PLAN_LIVE) };
    default: return null;
  }
}

/**
 * 보조 AI·백그라운드 명령 조각의 작업 표시(설계 agent-visibility PR 4): 작업 상태(task)·시작 시각·진행 요약(note)·도구 수(stats).
 * 폰이 Mac 처럼 "돌고 있음 · 2분 10초"·"한도로 멈춤"을 그리게. 옛 폰은 모르는 칸이라 무시해요.
 */
function taskBits(p) {
  const out = {};
  if (p.task && typeof p.task === 'object' && p.task.id) out.task = { id: str(p.task.id, 80), state: str(p.task.state, 20), ...(Number(p.task.endedAt) > 0 ? { endedAt: Math.round(Number(p.task.endedAt)) } : {}), ...(p.task.stop ? { stop: true } : {}), ...(p.task.bg ? { bg: true } : {}) };
  if ((p.group === 'agent' || p.bg || p.task) && Number(p.startedAt) > 0) out.startedAt = Math.round(Number(p.startedAt));
  if (p.bg) out.bg = true;
  if (typeof p.note === 'string' && p.note.trim()) out.note = str(p.note, 160);
  if (p.stats && typeof p.stats === 'object') out.stats = { tools: Number(p.stats.tools) || 0, tokens: Number(p.stats.tokens) || 0, ms: Number(p.stats.ms) || 0 };
  return out;
}

/**
 * 보조 에이전트 줄이 가리키는 상세(설계 agent-activity P4): 원래 도구 호출 번호(ref, 기록 줄은 번호를 p1… 로 바꾸므로)와 Codex 자식 대화 번호(thread).
 * 폰이 task.log 로 그 에이전트의 대화를 물을 때 써요. 명령의 ref 는 기록 줄에만 붙여요(slimTurnParts, 작업판의 toolUseId 와 이음). 옛 폰은 모르는 칸이라 무시해요.
 */
function agentBits(p) {
  if (p.group !== 'agent') return {};
  const ref = typeof p.id === 'string' && /^[\w.:-]{1,120}$/.test(p.id) ? p.id : '';
  const thread = typeof p.thread === 'string' && /^[\w.:-]{1,120}$/.test(p.thread) ? p.thread : '';
  return { ...(ref ? { ref } : {}), ...(thread ? { thread } : {}) };
}

// ---------- 명령 단계의 입력·출력(2026-12 소유자 결정: 폰에서도 명령 출력을 봐요)
// 명령 단계(group 'command')만 명령(input)과 출력(output)을 싣습니다. 파일 읽기·고치기·찾기 같은 다른 단계의 입력·출력은 그대로 싣지 않아요.
// 출력은 앞 40줄·뒤 40줄만 남기고 가운데는 "… (N줄 생략) …" 한 줄로, 그래도 8KB(UTF-8)를 넘으면 앞뒤 바이트만 남겨요. 명령은 2KB 까지.
// output 칸이 있으면(빈 글이어도) 폰은 받은 것으로 보고, 칸이 없으면(옛 Mac·자리가 모자라 뺀 단계) "명령 출력은 Mac에서 볼 수 있어요"를 보여요.
export const STEP_OUT_LINES = 40; // 앞뒤로 남기는 줄 수(각각)
export const STEP_OUT_BYTES = 8 * 1024; // 단계 하나의 출력
export const STEP_IN_BYTES = 2 * 1024; // 단계 하나의 명령
const LIVE_BYTES = 120 * 1024; // 지금 진행 하나의 JSON 바이트(남은 자리에 최근 줄이 함께 실려요)
const LIVE_IO_BUDGET = 24 * 1024; // 진행 묶음 하나·지금 진행(watch 의 live) 하나에 싣는 입력·출력의 합(넘으면 오래된 단계부터 뺌)
const ENTRY_IO_BUDGET = 48 * 1024; // 끝난 차례 한 줄(entry 이벤트)에 싣는 입력·출력의 합
const PAGE_IO_BUDGET = 48 * 1024; // 기록 한 쪽에 싣는 입력·출력의 합(조각을 다 얹고 남은 자리 안에서, 새 줄·새 단계부터)

/** 글을 앞뒤만 남깁니다(순수): 줄이 많으면 앞뒤 lines 줄씩, 그래도 bytes 를 넘으면 앞뒤 바이트씩. 끝의 빈 줄·공백은 뺍니다. */
export function clipStepText(text, { lines = STEP_OUT_LINES, bytes = STEP_OUT_BYTES } = {}) {
  let s = String(text ?? '').trimEnd();
  const rows = s.split('\n');
  if (rows.length > lines * 2 + 1) s = [...rows.slice(0, lines), t('agents.feed.linesOmitted', { n: rows.length - lines * 2 }), ...rows.slice(-lines)].join('\n');
  if (Buffer.byteLength(s) <= bytes) return s;
  const half = Math.max(0, Math.floor((bytes - 96) / 2));
  const buf = Buffer.from(s);
  const head = buf.subarray(0, half).toString().replace(/(?<!\uFFFD)\uFFFD+$/, ''); // 자른 자리에서 깨진 글자는 버림
  const tail = buf.subarray(buf.length - half).toString().replace(/^\uFFFD+/, '');
  return `${head}\n${t('agents.feed.charsOmitted', { n: Math.max(0, s.length - head.length - tail.length) })}\n${tail}`;
}
const isCommandStep = (p) => p?.kind === 'tool' && p.group === 'command';
/** 명령 단계면 { input, output }(앞뒤만, AI 에게 하는 고정 글은 뺌), 아니면 {}. output 은 아직 없어도 '' 로 실어요(받은 것으로 보게). */
export function commandIO(p) {
  if (!isCommandStep(p)) return {};
  return { input: clipStepText(p.input, { lines: 20, bytes: STEP_IN_BYTES }), output: clipStepText(shownOutput(p)) };
}
const ioBytes = (p) => (p && typeof p.output === 'string' ? Buffer.byteLength(JSON.stringify(p.input ?? '')) + Buffer.byteLength(JSON.stringify(p.output)) + 20 : 0);
const dropIO = (p) => { delete p.input; delete p.output; };
/** 조각들(이 자리에서 고침)의 입력·출력 합을 budget 안으로: 뒤(새 단계)부터 남기고 들지 않는 단계는 입력·출력을 뺍니다. → 쓴 바이트 */
export function fitIO(parts, budget) {
  let used = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    const n = ioBytes(parts[i]);
    if (!n) continue;
    if (used + n <= budget) used += n;
    else dropIO(parts[i]);
  }
  return used;
}

const BOARD_ROWS = 30;
const BOARD_STEPS = 20;
const LIVE_STATE = new Set(['running', 'waiting', 'paused']);
/** 작업판 한 줄 → 폰용(이름·상태·시각·수·요약·최근 단계의 이름·대상·상태만, 출력은 싣지 않음) */
function slimTask(x) {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string') return null;
  const num = (v) => (Number(v) > 0 ? Math.round(Number(v)) : undefined);
  const o = { id: str(x.id, 80), kind: str(x.kind, 20), title: str(x.title, 200), state: str(x.state, 20), startedAt: num(x.startedAt), lastAt: num(x.lastAt), endedAt: num(x.endedAt), tools: num(x.tools), tokens: num(x.tokens) };
  if (x.agent) o.agent = str(x.agent, 80);
  if (x.kind === 'repeat') o.at = num(x.at);
  if (x.parent) o.parent = str(x.parent, 80);
  if (x.fg) o.fg = true;
  if (x.lastTool) o.lastTool = str(x.lastTool, 60);
  if (x.summary) o.summary = str(x.summary, 200);
  if (x.result) o.result = str(x.result, 300);
  if (x.error) o.error = str(x.error, 300);
  if (x.toolUseId) o.toolUseId = str(x.toolUseId, 80);
  if (x.retry && Number(x.retry.n) > 0) o.retry = { n: Number(x.retry.n), max: Number(x.retry.max) || 0 };
  o.steps = (Array.isArray(x.steps) ? x.steps : []).slice(-BOARD_STEPS).map((st) => ({ id: str(st?.id, 80), label: str(st?.label, 60), target: str(st?.target, 120), group: str(st?.group, 20), status: str(st?.status, 20) }));
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}
/**
 * 대기 요청(aiLive queue) → 폰용: 수(queued, 옛 폰도 씀)와 보류하지 않은 첫 요청을 지금 끼워 넣을 수 있는지(queueSteer, 새 폰의 [지금 보내기]).
 * queueAi: 그 요청을 받을 플랫폼(steerAi). 폰은 범위 상태의 steerAi(지금 통로의 플랫폼)와 함께 Mac 과 같은 steerFits(app/src/lib/aiParts.js)로
 * 다르면 처음부터 [지금 보내기]를 빼요(대기 중에 플랫폼을 바꾼 요청은 끝난 뒤 보내요). 하나면 글은 보내지 않아요(폰은 수만 보여요).
 * 둘 이상이거나 보류된 것이 있으면 무엇을 보내고 취소하는지 알게 items: 요청마다 { id(취소할 수 있는 것만), text(앞 QUEUE_TEXT 글자 한 줄), files(첨부 수), held }, QUEUE_ITEMS 개까지. 옛 폰은 모르는 칸
 * held: 멈춘 뒤 보류된 요청의 수(새 폰이 [보내기]를 보여요, queue.send). 옛 폰은 모르는 칸
 */
export function queueView(queue) {
  const list = Array.isArray(queue) ? queue : [];
  const next = list.find((q) => q && !q.held && QUEUE_KINDS.includes(q.kind));
  // queueNext: 그 첫 요청의 번호(새 폰이 queue.steer 에 실어 보내, 그사이 첫 요청이 바뀌었으면 Mac 이 넣지 않게)
  // queueId: 취소할 수 있는 첫 요청(위의 next, 모두 보류 중이면 그 첫 요청)의 번호. 새 폰의 [취소](queue.cancel)가 실어 보내요
  const first = next || list.find((q) => q && QUEUE_KINDS.includes(q.kind));
  const held = list.filter((q) => q?.held && QUEUE_KINDS.includes(q.kind)).length;
  const items = list.length > 1 || held ? list.slice(0, QUEUE_ITEMS).map((q) => ({ ...(typeof q?.id === 'string' && q.id && QUEUE_KINDS.includes(q.kind) ? { id: q.id } : {}), text: str(String(q?.text ?? '').replace(/\s+/g, ' ').trim(), QUEUE_TEXT), ...(q?.files?.length ? { files: q.files.length } : {}), ...(q?.held && QUEUE_KINDS.includes(q.kind) ? { held: true } : {}) })) : null;
  return { queued: list.length, ...(held ? { held } : {}), ...(items ? { items } : {}), ...(typeof first?.id === 'string' && first.id ? { queueId: first.id } : {}), ...(next?.canSteer ? { queueSteer: true, ...(typeof next.id === 'string' && next.id ? { queueNext: next.id } : {}), ...(next.steerAi ? { queueAi: str(next.steerAi, 40) } : {}) } : {}) };
}

const QUEUE_ITEMS = 10;
const QUEUE_TEXT = 80;
const QUEUE_KINDS = ['chat', 'summary', 'shell']; // 입력칸에서 보낸 대기 요청(지금 보내기·보류·취소를 받는 것)

/**
 * 폰의 지금 보내기 실행부(main.mjs 의 deps.steer·deps.queueSteer). 범위가 숫자면 채널(roomNo), 글이면 홈 대화(soloNo)로 나눠요.
 * - steer(scope, text): 지금 하는 일에 끼워 넣기(Mac 입력칸의 ⌘Enter, solo:steer·ai:steer 와 같은 실행부). 못 넣으면 { ok:false, reason }.
 *   isCommand(범위, 글)이 명령이라고 하면 끼워 넣지 않아요({ ok:false, reason:'command' }, Mac 입력칸처럼 지금 일이 끝난 뒤에).
 * - queueSteer(scope, id): 보류하지 않은 첫 대기 요청을 끼워 넣기(Mac 대기 줄의 [지금 보내기]). id 는 새 폰이 본 첫 요청 번호예요.
 *   그 요청이 지금도 첫 요청일 때만 넣고, 아니면 { ok:false, reason:'changed' }(빨리 두 번 눌러 다음 요청까지 넣지 않게). 옛 폰은 id 가 없어 지금의 첫 요청을 넣어요.
 * - queueSend(scope, id): 멈춘 뒤 보류된 요청 보내기(Mac 대기 줄의 [보내기]). 그사이 보냈거나 취소했으면 { ok:false }.
 */
export function remoteSteerDeps({ orchestrator, roomNo, soloNo, needUser, body, isCommand = null }) {
  const scopeKey = (scope) => (typeof scope === 'number' ? roomNo(scope) : soloNo(scope));
  return {
    steer: async (scope, text, askId = '') => {
      needUser();
      const b = body(text);
      if (isCommand && parseSlashInput(b) && await isCommand(scopeKey(scope), b)) return { ok: false, reason: 'command' };
      return typeof scope === 'number' ? orchestrator.steer(roomNo(scope), b, undefined, askId) : orchestrator.solo.steer(soloNo(scope), b, undefined, askId);
    },
    queueSteer: async (scope, id = '') => {
      needUser();
      const k = scopeKey(scope);
      const item = (orchestrator.live.queue(k) || []).find((q) => !q.held && QUEUE_KINDS.includes(q.kind));
      if (id && item?.id !== id) return { ok: false, reason: 'changed' };
      if (!item?.canSteer) return { ok: false, reason: 'busy' };
      return orchestrator.queueAction(k, item.id, 'steer');
    },
    queueSend: async (scope, id) => {
      needUser();
      const k = scopeKey(scope);
      const item = (orchestrator.waiting.get(k) || []).find((x) => x.id === id && x.held && QUEUE_KINDS.includes(x.kind));
      if (!item) return { ok: false };
      if ((await orchestrator.consentOff?.(orchestrator.sends(k, item), { where: k }))?.length) return { ok: false, reason: 'consent' }; // 붙인 것의 동의를 거뒀으면 보내도 다시 보류돼요
      if (!item.held || item.cancelled) return { ok: false };
      orchestrator.queueAction(k, id, 'send');
      return { ok: true };
    },
    /** 그 요청에 붙인 것의 종류(보내기 동의) */
    queueKinds: (scope, id) => {
      const files = (orchestrator.waiting.get(scopeKey(scope)) || []).find((x) => x.id === id)?.files || [];
      return { images: files.some((f) => f.image), files: files.some((f) => !f.image) };
    },
    queueCancel: async (scope, id) => {
      needUser();
      const k = scopeKey(scope);
      const item = (orchestrator.live.queue(k) || []).find((q) => q.id === id && QUEUE_KINDS.includes(q.kind));
      return item ? orchestrator.queueAction(k, id, 'cancel') : null;
    },
  };
}

/**
 * 범위 상태(aiLive extra) → 폰용: 작업판(tasks, 도는 것 먼저 30줄까지)과 한도 기다림(wait). 다음 요청 제안·Codex 목표는 폰이 쓰지 않아 뺍니다.
 * at: 보낸 때의 Mac 시계(폰이 경과·"8초 전"을 자기 시계로 셀 때 두 기기 시계 차를 빼요). 실을 것이 없으면 {}.
 */
export function slimExtra(extra, now = Date.now()) {
  if (!extra || typeof extra !== 'object') return {};
  const out = {};
  if (Array.isArray(extra.tasks)) {
    const rows = extra.tasks.filter((x) => x && typeof x === 'object');
    const live = rows.filter((x) => LIVE_STATE.has(x.state));
    out.tasks = [...live, ...rows.filter((x) => !LIVE_STATE.has(x.state))].slice(0, BOARD_ROWS).map(slimTask).filter(Boolean);
  }
  const w = extra.wait;
  if (w && typeof w === 'object' && typeof w.state === 'string') {
    out.wait = { state: str(w.state, 20), resetAt: Number(w.resetAt) > 0 ? Math.round(Number(w.resetAt)) : null, n: Number(w.n) || 0, kind: str(w.kind, 40), platform: str(w.platform, 40), ...(Number(w.sub) > 0 ? { sub: Math.min(99, Number(w.sub)) } : {}), ...(w.waitingOn ? { waitingOn: true } : {}) };
  }
  // 지금 끼워 넣을 수 있는지(새 폰, Mac 의 info.steer): 'now' 지금 하는 일에 · 'plan' Codex 계획 카드에 고칠 점으로. 없으면 끝난 뒤 보내요.
  // steerAi: 지금 통로의 플랫폼(첫 대기 요청의 queueAi 와 다르면 폰이 [지금 보내기]를 빼요, Mac 의 steerFits 와 같은 판단)
  if (extra.steer === 'now' || extra.steer === 'plan') { out.steer = extra.steer; if (extra.steerAi) out.steerAi = str(extra.steerAi, 40); }
  if (extra.modeLater === true) out.modeLater = true; // 좁힌 승인 방식이 다음 답부터 적용됨(Codex)
  if (!Object.keys(out).length) return {};
  return { ...out, at: now };
}

/** 질문 카드 조각 → 폰용(질문·보기·고른 답, 미리보기는 앞부분만). */
function slimQuestion(part) {
  const answers = part.answers && typeof part.answers === 'object' ? Object.fromEntries(Object.entries(part.answers).slice(0, 20).map(([k, v]) => [str(k, 2000), Array.isArray(v) ? v.slice(0, 20).map((x) => str(x, 500)) : str(v, 2000)])) : null;
  return {
    id: String(part.id ?? ''), kind: 'question', state: str(part.state, 20), title: str(part.title, 1000), answers,
    questions: (Array.isArray(part.questions) ? part.questions : []).slice(0, 20).map((q) => ({ id: str(q?.id, 2000), header: str(q?.header, 60), question: str(q?.question, 2000), multi: !!q?.multi,
      options: (Array.isArray(q?.options) ? q.options : []).slice(0, 50).map((o) => ({ label: str(o?.label, 200), ...(o?.description ? { description: str(o.description, 500) } : {}), ...(o?.preview ? { preview: str(o.preview, 1000) } : {}) })) })),
  };
}

// 생각 조각: 글 전체는 싣지 않고 첫 제목(Codex 생각 요약의 **제목**)만, 걸린 시간과 지난 대화에서 읽어 온 생각 표시는 그대로
function thinkingPart(part, id) {
  const title = thinkingTitle(part.text);
  return { id, kind: 'thinking', done: !!part.done, ...(title ? { title: str(title, 120) } : {}), ...(Number(part.ms) > 0 ? { ms: Math.round(Number(part.ms)) } : {}), ...(part.past ? { past: true } : {}) };
}

// ---------- 끝난 차례의 조각(기록 줄의 parts): 폰이 Mac 처럼 "작업함 · 3분 12초"로 접을 수 있게 줄여 보냅니다.
// 단계마다 이름·대상·상태·+/− 만 싣고 diff 본문·생각 글·그림 참조는 뺍니다(그림은 개수만). 입력·출력은 명령 단계만 앞뒤를 남겨(commandIO) 자리가 있는 만큼 싣습니다.
// 한 차례에 60개까지(뒤쪽을 남기고 앞은 개수만 알림).
export const TURN_PARTS_MAX = 60;
export const PARTS_TEXT_MAX = 20000; // 일하는 중간에 쓴 글 하나의 상한(답 글과 같게). 폰도 Mac 처럼 모두 보여요
const TURN_TEXT_BYTES = 60 * 1024; // 한 차례의 중간 글을 다 합친 바이트(넘으면 오래된 글부터 첫머리만)
const PARTS_TEXT_HEAD = 160; // 자리가 모자란 글의 첫머리
const PAGE_PARTS_BUDGET = 60000; // 기록 한 쪽에 싣는 조각의 바이트 수 상한(넘으면 새 줄부터 채우고 안 들어가는 줄은 조각을 빼고 한 줄 요약(note)만 남김)
// 잠긴 body 는 JSON 바이트를 base64 로 늘린 글(4/3배)이라, 글자 수가 아니라 UTF-8 바이트로 셉니다(한글은 글자당 3바이트). 봉투·서명 몫으로 여유를 둡니다.
export const PAGE_BYTES = REMOTE_PAGE_BYTES;
const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v));

function turnPart(p, { homes, lastPlan = null } = {}) {
  if (!p || typeof p !== 'object' || typeof p.kind !== 'string') return null;
  const id = String(p.id ?? '').slice(0, 80);
  const kin = p.parent || p.sub ? { sub: true, ...(p.parent ? { parent: str(p.parent, 80) } : {}) } : {};
  switch (p.kind) {
    case 'text': {
      const t = String(p.text ?? '').trim();
      return t ? { id, kind: 'text', text: t.slice(0, PARTS_TEXT_MAX), ...(t.length > PARTS_TEXT_MAX ? { cut: true } : {}), ...(p.keep ? { keep: true } : {}), ...kin } : null;
    }
    case 'thinking': return thinkingPart(p, id);
    case 'tool': return { id, kind: 'tool', tool: str(p.tool, 40), label: str(p.label || p.tool, 60), target: str(p.target, 120), status: str(p.status, 20), ...(p.group ? { group: str(p.group, 20) } : {}), ...kin,
      // 결과 그림의 참조(8개까지): 폰도 Mac 처럼 낸 일 바로 아래 제자리에 그려요(@app/lib/turnProgress.js flowTurn). 옛 폰은 길이만 세요(imageCount)
      ...(Array.isArray(p.images) && p.images.length ? { images: p.images.slice(0, 8).map((x) => String(x?.ref || '')).filter((r) => IMAGE_REF.test(r)) } : {}),
      ...(Number.isInteger(p.exit) ? { exit: p.exit } : {}), ...(Number(p.ms) > 0 ? { ms: Math.round(Number(p.ms)) } : {}), ...taskBits(p), ...agentBits(p), ...commandIO(p), ...blockedBits(p) };
    case 'diff': return { id, kind: 'diff', file: str(p.file, 120), ...p.at, added: Number(p.added) || 0, removed: Number(p.removed) || 0, status: str(p.status, 20), ...(p.created ? { created: true } : {}), ...(p.same ? { same: true } : {}), ...kin, ...blockedBits(p) };
    case 'todo': return { id, kind: 'todo', items: (Array.isArray(p.items) ? p.items : []).slice(0, 30).map((x) => ({ text: str(x?.text, 120), status: str(x?.status, 20) })) };
    // 보조 에이전트 상세의 알림 표시(agentLog.mjs): compact(대화 요약 뒤 이어 감)·message(뒤에 받은 말)와 그 원문 body
    case 'notice': return { id, kind: 'notice', tone: str(p.tone, 20), text: str(p.text, p.message && !p.compact ? AGENT_MESSAGE_TEXT : 300), ...(p.compact ? { compact: true } : p.message ? { message: true } : {}),
      ...((p.compact || p.message) && p.body ? { body: str(p.body, p.compact ? AGENT_PROMPT : AGENT_MESSAGE) } : {}) };
    case 'question': return { id, kind: 'question', state: str(p.state, 20), title: str(p.title, 200) };
    case 'approval': return { id, kind: 'approval', approvalId: p.approvalId, tool: str(p.tool, 60), summary: str(p.summary, 120), state: str(p.state, 20), ...(homes?.has(p.id) ? askBits(p, homes.get(p.id).map((x) => String(x).slice(0, 80))) : {}), ...planBits(p, p === lastPlan ? PLAN_LAST : PLAN_EARLIER) };
    default: return null;
  }
}

// 그 차례에 쓴 글(보조 에이전트 안의 글은 빼고)
const isSaid = (p) => p.kind === 'text' && !p.sub && !p.parent;
// 글의 앞 n 글자(이모지처럼 두 자리로 된 글자를 반으로 자르지 않게)
const headText = (s, n) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, '');
/** 글 조각들을 첫머리만 남겨 두고, 새 글부터 자리(room 바이트)만큼 온전히 되돌려요. 다 들어가지 않는 글은 들어가는 데까지. → 쓴 바이트 */
function fitTexts(parts, room) {
  const long = parts.filter((p) => isSaid(p) && p.text.length > PARTS_TEXT_HEAD).map((p) => ({ p, full: p.text, cut: p.cut }));
  const bytes = (x) => Buffer.byteLength(JSON.stringify(x));
  for (const { p } of long) { p.text = headText(p.text, PARTS_TEXT_HEAD); p.cut = true; }
  let left = room;
  for (const { p, full, cut } of long.reverse()) {
    const head = bytes(p.text);
    const n = bytes(full) - head;
    if (n <= left) { p.text = full; if (!cut) delete p.cut; left -= n; continue; }
    if (left <= 0) continue;
    let lo = PARTS_TEXT_HEAD, hi = full.length; // 들어가는 가장 긴 앞부분(글자마다 바이트가 달라 재면서 찾아요)
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (bytes(headText(full, mid)) - head <= left) lo = mid; else hi = mid - 1; }
    p.text = headText(full, lo);
    left -= bytes(p.text) - head;
  }
  return room - left;
}

/**
 * 조각이 max 개를 넘으면 줄입니다(순수): 쓴 글은 max 개까지 먼저 남기고(단계가 많아도 글이 빠지지 않게), 단계도 따로 max 개까지(글의 수를 달리하려면 texts). 마지막 할 일·기다리는 승인·돌고 있는 조각과 그 부모는 늘 남기고, 나머지는 새것부터 채웁니다(차례는 그대로).
 * @returns {{ parts: object[], dropped: string[] }} dropped: 뺀 조각의 번호
 */
export function capParts(all, max = TURN_PARTS_MAX, texts = max) {
  if (all.length <= max) return { parts: all, dropped: [] };
  const byId = new Map(all.map((p) => [p.id, p]));
  const keep = new Set();
  const homes = askHomes(all); // 승인한 요청은 그 도구와 함께 남거나 함께 빠져요(도구 없이 승인만 한 줄로 남지 않게)
  const pin = (p) => { for (let q = p; q && !keep.has(q.id); q = byId.get(q.parent)) keep.add(q.id); for (const id of homes.get(p?.id) || []) if (!keep.has(id)) pin(byId.get(id)); };
  const todo = [...all].reverse().find((p) => p.kind === 'todo');
  if (todo) pin(todo);
  for (const p of all) if ((p.kind === 'approval' && p.state === 'pending') || p.status === 'running' || keptPlan(p)) pin(p);
  const said = all.filter(isSaid).slice(-texts).filter((p) => !keep.has(p.id));
  for (let i = all.length - 1; i >= 0 && keep.size < max; i--) if (!isSaid(all[i])) pin(all[i]);
  for (const p of said) pin(p);
  return { parts: all.filter((p) => keep.has(p.id)), dropped: all.filter((p) => !keep.has(p.id)).map((p) => p.id) };
}

/**
 * 기록 줄의 조각을 폰용으로 줄입니다(순수). 조각이 없으면 {} (옛 줄·옛 Mac 과 같게 폰은 note 한 줄을 그림).
 * 번호는 이 차례 안에서 p1·p2… 로 새로 매기고(부모 번호도 따라 바꿈) 승인 번호(approvalId)는 그대로 둡니다.
 * 60개를 넘어 앞을 뺐으면 partsDropped 와 함께, 폰이 자기 언어로 요약을 만들 종류별 개수(counts)를 보냅니다.
 * io: 명령 단계의 입력·출력에 쓸 바이트(새 단계부터, 넘는 단계는 입력·출력 없이) · text: 중간 글에 쓸 바이트(fitTexts)
 * → { parts, partsDropped?, counts? }
 */
export function slimTurnParts(e, { io = ENTRY_IO_BUDGET, text = TURN_TEXT_BYTES } = {}) {
  if (!Array.isArray(e?.parts)) return phoneSteers(e);
  const raw = entryParts(e);
  const lastPlan = raw.filter(keptPlan).at(-1);
  const homes = askHomes(raw);
  const all = raw.map((p) => turnPart(p, { homes, lastPlan })).filter(Boolean);
  if (!all.length) return phoneSteers(e);
  const { parts: kept, dropped } = capParts(all);
  const num = new Map(kept.map((p, i) => [p.id, `p${i + 1}`]));
  // 원래 번호(ref): 명령은 작업판과, 승인한 도구와 막힌 도구는 보조 에이전트의 기록(slimAgentLog)과 이어요(askRows.js moveAsks)
  const asked = new Set(kept.flatMap((p) => p.calls || []));
  const refOf = (p) => ((isCommandStep(p) && /^[\w.:-]{1,120}$/.test(p.id)) || ((asked.has(p.id) || p.blocked) && /^[\w.:/#-]{1,120}$/.test(p.id)) || p.kind === 'question' ? { ref: p.id } : {});
  const parts = kept.map((p) => { const { parent, ...rest } = p; return { ...rest, id: num.get(p.id), ...refOf(p), ...(parent && num.has(parent) ? { parent: num.get(parent) } : {}), ...(p.calls ? { calls: p.calls.map((x) => num.get(x)).filter(Boolean) } : {}) }; });
  fitTexts(parts, text);
  fitIO(parts, io);
  const counts = dropped.length ? runCounts(nestParts(raw.filter((p) => p && (p.kind === 'tool' || p.kind === 'diff' || p.kind === 'approval'))).top) : null;
  if (counts?.blocked) { counts.denied += counts.blocked; delete counts.blocked; } // 이 셈은 "막힘"을 모르는 옛 폰이 읽어요
  return { parts, ...(dropped.length ? { partsDropped: dropped.length, counts } : {}), ...phoneSteers(e, kept, num) };
}

/**
 * 차례에 끼워 넣은 말의 자리(답 줄의 steers, app/src/lib/steerOrder.js)를 폰 쪽 조각 번호로(순수): 그 자리까지(기록 조각의 차례로)의 마지막 남은 조각.
 * 남은 조각이 없으면 ''(맨 앞), 자리 조각을 찾지 못하면 마지막 조각(맨 끝, Mac 과 같은 규칙). 옛 폰은 모르는 칸이라 지금처럼 그려요.
 */
/**
 * 끼워 넣은 말에 따로 답한 차례(답이 여럿): 앞 묶음에 이미 보인 답을 가리는 판단을 Mac 이 해서 결과만 보내요(steerOrder.js shownAnswer).
 * shown: { from: 마지막 줄에 그릴 글의 시작 글자, hide: 뺄 폰 쪽 조각 번호(잘린 첫 답 등) }. shownFrom·hideParts: 마지막 묶음을 견주지 않은 같은 값(1.0.0 폰용)
 */
function phoneShown(e, slim, cap) {
  const texts = answersOf(e);
  if (!texts || !slim.parts?.length) return slim;
  const segs = splitParts(slim.parts, (slim.steers || []).map((s) => s.after));
  const { from, hide } = shownAnswer(segs.slice(0, -1), texts, null, cap); // 옛 폰(마지막 묶음의 글을 접음)
  const whole = shownAnswer(segs.slice(0, -1), texts, segs.at(-1), cap);
  return { ...slim, ...(from > 0 ? { shownFrom: from } : {}), ...(hide.length ? { hideParts: hide } : {}), ...(whole.from > 0 || whole.hide.length ? { shown: whole } : {}) };
}

const STEERS_MAX = 200; // 한 차례에 끼워 넣은 말의 자리(넘는 말은 예전처럼 답 줄 위에 그려요)
function phoneSteers(e, kept = [], num = new Map()) {
  if (!Array.isArray(e?.steers) || !e.steers.length) return {};
  const all = Array.isArray(e.parts) ? e.parts : [];
  const pos = new Map(all.map((p, i) => [String(p?.id ?? '').slice(0, 80), i]));
  const steers = e.steers.slice(0, STEERS_MAX).map((x) => {
    const after = String(x?.after ?? '').slice(0, 80);
    const lim = after === '' ? -1 : pos.has(after) ? pos.get(after) : Infinity;
    let at = '';
    for (const p of kept) if ((pos.get(p.id) ?? Infinity) <= lim) at = num.get(p.id);
    return { id: String(x?.id ?? '').slice(0, 200), after: at };
  });
  return { steers };
}

// ---------- 보조 에이전트 상세(task.log, 설계 agent-activity P4)
// 기록 줄과 같은 규칙으로 줄여요: 생각 글·diff 본문은 빼고(제목·+/− 만), 입력·출력은 명령 단계만 앞뒤를 남겨요. 그 에이전트의 글은 대화처럼 모두(자리가 모자라면 오래된 글부터 첫머리만).
// 조각은 AGENT_PARTS_MAX 개(돌고 있는 것·새것부터), 지시 4000자·결과 8000자, 고친 파일 30개. 다 합쳐 PAGE_BYTES 를 넘으면 오래된 조각부터 뺍니다.
export const AGENT_PARTS_MAX = 120;
const AGENT_PROMPT = 4000;
const AGENT_MESSAGE_TEXT = 120; // 받은 말 알림의 text 는 옛 폰용 짧은 글(새 폰은 body 원문을 씀)
const AGENT_MESSAGE = 2000; // 보조 에이전트가 뒤에 받은 말(알림 조각의 body)
const AGENT_RESULT = 8000;
const AGENT_FILES = 30;
const AGENT_IO = 40 * 1024;
export function slimAgentLog(log, { budget = PAGE_BYTES - 8000 } = {}) {
  if (!log || typeof log !== 'object') return null;
  if (log.same) return { same: true, rev: str(log.rev, 200) };
  const items = Array.isArray(log.items) ? log.items : [];
  const all = items.map((p) => turnPart(p)).filter(Boolean);
  const { parts, dropped } = capParts(all, AGENT_PARTS_MAX);
  fitTexts(parts, TURN_TEXT_BYTES);
  fitIO(parts, AGENT_IO);
  // 고친 파일: 같은 파일은 한 줄로 +/− 를 더해요(경로는 이름만 보이고 [검토]는 Mac 의 변경 사항으로)
  const byFile = new Map();
  for (const p of items) {
    if (p?.kind !== 'diff' || ['denied', 'error'].includes(p.status)) continue;
    const key = String(p.path || p.file || '');
    if (!key) continue;
    const prev = byFile.get(key);
    byFile.set(key, { file: str(String(p.file || key.split('/').pop()), 200), ...p.at, ...prev, ...addFileLines(prev, p) });
  }
  const prompt = String(log.prompt ?? '');
  const result = String(log.result ?? '');
  const num = (v) => (Number(v) > 0 ? Math.round(Number(v)) : undefined);
  const out = {
    id: str(log.id, 120), kind: str(log.kind, 20) || 'agent', ...(log.title ? { title: str(log.title, 200) } : {}), ...(log.agentType ? { agentType: str(log.agentType, 80) } : {}),
    ...(log.model ? { model: str(log.model, 80) } : {}), ...(log.state ? { state: str(log.state, 20) } : {}), ...(num(log.startedAt) ? { startedAt: num(log.startedAt) } : {}), ...(num(log.endedAt) ? { endedAt: num(log.endedAt) } : {}),
    ...(prompt ? { prompt: prompt.slice(0, AGENT_PROMPT), ...(prompt.length > AGENT_PROMPT ? { promptCut: true } : {}) } : {}),
    ...(result ? { result: result.slice(0, AGENT_RESULT), ...(result.length > AGENT_RESULT ? { resultCut: true } : {}) } : {}),
    ...(log.error ? { error: str(log.error, 600) } : {}), ...(log.note ? { note: str(log.note, 300) } : {}), parts,
    ...(byFile.size ? { files: [...byFile.values()].slice(0, AGENT_FILES).map(shownFileLines).map(({ created, ...f }) => (created ? { ...f, created } : f)), ...(byFile.size > AGENT_FILES ? { filesMore: byFile.size - AGENT_FILES } : {}) } : {}),
    ...(dropped.length || log.more || log.cut ? { partsDropped: dropped.length || 1 } : {}),
    source: str(log.source, 20), rev: str(log.rev, 200),
  };
  // 앞에서 뺀 단계 수(폰이 "앞의 단계 n개"로): Mac 이 조각 수로 뺀 것과 여기서 뺀 것만 셀 수 있어요. 파일 끝쪽만 읽어 뺀 것(cut)은 몇 개인지 몰라 보내지 않아요.
  let exact = log.cut ? 0 : (Number(log.dropped) || 0) + dropped.length;
  // 자리가 모자라면 오래된 조각부터(돌고 있는 것은 남김)
  while (out.parts.length && jsonBytes(out) > budget) {
    const i = out.parts.findIndex((p) => p.status !== 'running');
    out.parts.splice(i < 0 ? 0 : i, 1);
    out.partsDropped = (out.partsDropped || 0) + 1;
    if (!log.cut) exact += 1;
  }
  if (exact > 0) out.dropped = exact;
  return out;
}

// 조정부의 바뀐 조각(change) 하나 → 폰용. 글 조각의 늘어난 뒷부분은 { from, add } 그대로, 생각 조각의 글은 버립니다.
export function slimChange(change, thought = '') {
  const part = change?.part;
  if (!part) return null;
  if (has(change, 'add')) {
    if (part.kind === 'text') return { id: String(change.id), kind: 'text', from: Number(change.from) || 0, add: String(change.add ?? ''), ...(part.parent ? { sub: true, parent: str(part.parent, 80) } : {}) };
    // 생각 글은 보내지 않고, 이어 붙인 글(thought)에서 첫 제목만 계산해 보냅니다(조각에는 글이 없고 늘어난 뒷부분만 오므로).
    if (part.kind === 'thinking') return thinkingPart({ ...part, text: thought }, String(change.id));
    return null;
  }
  return slimPart({ ...part, ...(part.kind === 'thinking' && thought ? { text: thought } : {}), id: change.id });
}

// 보낼 값에서 기록 줄의 조각(parts·partsDropped·counts)을 뺀 사본(뺄 것이 없으면 null)
function withoutParts(value) {
  const strip = (e) => { if (!e || !e.parts) return e; const { parts, partsDropped, counts, shown, shownFrom, hideParts, ...rest } = e; return rest; };
  const v = value?.value;
  if (v && (Array.isArray(v.entries) || Array.isArray(v.recent))) return { ...value, value: { ...v, ...(v.entries ? { entries: v.entries.map(strip) } : {}), ...(v.recent ? { recent: v.recent.map(strip) } : {}) } };
  if (value?.entry) return { ...value, entry: strip(value.entry) };
  return null;
}

// 보낼 값에서 명령 단계의 입력·출력을 뺀 사본(뺄 것이 없으면 null): 진행 묶음(items)·답 줄(entry)·기록 쪽(entries·recent)·지금 진행(live)
function withoutIO(value) {
  let hit = false;
  const lean = (list) => (Array.isArray(list) ? list.map((p) => { if (!p || typeof p.output !== 'string') return p; hit = true; const { input, output, ...rest } = p; return rest; }) : list);
  const entry = (e) => (e && Array.isArray(e.parts) ? { ...e, parts: lean(e.parts) } : e);
  const out = { ...value };
  if (Array.isArray(value?.items)) out.items = value.items.map((it) => (Array.isArray(it?.changes) ? { ...it, changes: lean(it.changes) } : it));
  if (value?.entry) out.entry = entry(value.entry);
  const v = value?.value;
  if (v && typeof v === 'object') out.value = { ...v, ...(Array.isArray(v.entries) ? { entries: v.entries.map(entry) } : {}), ...(Array.isArray(v.recent) ? { recent: v.recent.map(entry) } : {}), ...(v.live?.parts ? { live: { ...v.live, parts: lean(v.live.parts) } } : {}) };
  return hit ? out : null;
}

// 바뀐 파일 수와 그 파일 이름(마지막 조각만, 40개·120자까지): 폰이 차례 사이 편집 수를 더할 때 Mac 처럼 이미 센 이름을 빼요(bgSummary except).
const ASKED_MAX = 40; // 폰이 보내지 못한 줄과 견줄, 이 범위에서 받은 지시의 번호(새것부터)
const CHANGED_NAMES_MAX = 40;
const CHANGED_PATHS_MAX = 2000;
const changedOf = (e) => changedFiles(entryParts(e), Array.isArray(e.changed) ? e.changed : []).files;
const nameOf = (f) => String(f.file || '').split('/').pop().slice(0, 120);
// 다 싣지 못하면 되돌려도 그대로 남는 파일부터(폰은 도구가 고친 파일은 조각으로도 알지만, 명령으로 바뀐 파일은 이 이름으로만 알아요)
const namedOf = (e, files) => {
  if (files.length <= CHANGED_NAMES_MAX) return files.filter(nameOf);
  const { kept } = undoScope(e.undo, files);
  return [...files.filter((f) => kept.has(f.key)), ...files.filter((f) => !kept.has(f.key))].slice(0, CHANGED_NAMES_MAX).filter(nameOf);
};
const changedCount = (e) => {
  const files = changedOf(e);
  if (!files.length) return {};
  const named = namedOf(e, files).map((f) => [nameOf(f), f.part?.at]);
  // 이름과 같은 차례의 자리(폴더 안 경로). 한 줄에 CHANGED_PATHS_MAX 글자까지만, 모르는 것은 null
  let room = CHANGED_PATHS_MAX;
  const at = named.map(([, x]) => (x?.path && (room -= x.path.length) >= 0 ? { path: x.path, ...(x.root ? { root: x.root } : {}) } : null));
  return { changed: files.length, ...(named.length ? { changedNames: named.map(([name]) => name) } : {}), ...(at.some(Boolean) ? { changedAt: at } : {}) };
};

/** 되돌려지는 파일 수(n)와 그대로 남는 파일(kept: changedNames 의 몇째인지, 늘 보냄. 없으면 폰은 옛 Mac 으로 보고 수를 말하지 않아요). 경로는 보내지 않음 */
const undoCount = (e) => {
  const files = changedOf(e);
  const { n, kept } = undoScope(e.undo, files);
  return { n, kept: namedOf(e, files).flatMap((f, i) => (kept.has(f.key) ? [i] : [])) };
};

// 내 대화가 아닌 일(흐름 작업·요약·질문 조사)의 줄인지: 앱의 [다시 하기] 규칙(app/src/lib/aiParts.js entryFlags)과 같은 뜻
const asideEntry = (e) => (e.type === 'me' ? !!(e.flowTaskId || e.appMade || e.summary) : e.type === 'ai' ? !!(e.flowWork || e.summary) : e.type === 'error' && (!e.userEntryId || !!(e.questionId || e.flowTaskId || e.flowWork)));

/** 답 아래 할 일 상태 줄에 필요한 값만(상태·할 일 번호·제목·바꾼 쪽·까닭) */
export function slimTaskChange(c) {
  return { state: str(c?.state, 20), items: (Array.isArray(c?.items) ? c.items : []).slice(0, 10).map((x) => ({ id: Number(x?.id) || 0, to: str(x?.to, 20), ...(x?.title ? { title: str(x.title, 200) } : {}), ...(x?.why ? { why: str(x.why, 20) } : {}) })) };
}

/** 기록 한 줄을 폰용으로(내 말·답·오류·알림 줄). cap: 글의 상한. io: 명령 단계의 입력·출력에 쓸 바이트(slimTurnParts) */
export function slimEntry(entry, cap = 20000, { took = 0, io = ENTRY_IO_BUDGET, texts = TURN_TEXT_BYTES } = {}) {
  if (!entry || typeof entry !== 'object') return null;
  const e = withoutDeliveryRow(entry); // 앞 판이 남긴 기록과 플랫폼 기록에서 읽은 답에도 폰이 보이고 복사할 글에 남지 않게
  const text = String(e.text ?? '');
  return {
    id: String(e.id ?? ''), type: str(e.type, 20), text: text.slice(0, cap), ...(text.length > cap ? { cut: true } : {}),
    ...(e.at ? { at: e.at } : {}), ...(e.stopped ? { stopped: true } : {}), ...(e.partial ? { partial: true } : {}),
    ...(e.type === 'me' && typeof e.askId === 'string' && e.askId ? { askId: str(e.askId, 64) } : {}), // 폰이 그 지시에 붙인 번호(폰이 먼저 그린 줄과 짝을 맞춤). 옛 폰은 모르는 칸
    ...(e.type === 'me' && typeof e.askRef === 'string' && e.askRef ? { askRef: str(e.askRef, 80) } : {}), // 이 답이 보이는 질문 카드의 번호: 폰이 그 카드를 받았을 때만 말풍선을 빼요(steerOrder.js withCards). 옛 폰은 모르는 칸이라 말풍선도 그려요
    ...(e.type === 'me' && e.steered === true ? { steered: true } : {}), // 일하는 중에 끼워 넣은 내 말(Mac 의 "진행 중에 보냄"), 옛 폰은 모르는 칸
    ...(e.type === 'me' && e.gone === true ? { steered: false, gone: true } : {}), // 그 말을 에이전트가 읽지 않아 줄로 돌아감: 폰은 그 줄을 빼요(옛 폰은 "진행 중에 보냄"만 지움)
    // 끼워 넣은 자리(그 차례·그때 마지막 진행 조각 번호): 폰이 일하는 중 진행 칸의 그 자리에 그려요(steerOrder.js). 옛 폰은 모르는 칸
    ...(e.type === 'me' && e.steered === true && typeof e.streamId === 'string' && e.streamId && typeof e.afterPart === 'string' ? { streamId: str(e.streamId, 80), afterPart: str(e.afterPart, 200) } : {}),
    ...(Number.isSafeInteger(e.questionId) ? { questionId: e.questionId } : {}),
    ...(e.type === 'error' && Number.isSafeInteger(e.summaryAfter) ? { summaryAfter: e.summaryAfter } : {}), // 끝내지 못한 요약: 폰의 [다시 시도]가 같은 곳부터 다시 요약
    ...(e.retried === true ? { retried: true } : {}), // 다시 한 요약의 앞선 요청·실패 줄(화면에서 뺌). 옛 폰은 모르는 칸이라 그대로 보여요
    ...(asideEntry(e) || e.masked ? { aside: true } : {}), // 폰의 [다시 하기]가 이 줄 때문에 엉뚱한 요청을 다시 보내지 않게. 옛 폰은 모르는 칸
    ...(e.type === 'error' && typeof e.login === 'string' && e.login ? { login: str(e.login, 40) } : {}), // 로그인이 풀린 플랫폼: 폰은 터미널 명령 대신 자기 말로 알려요
    ...(e.type === 'ai' && Number.isSafeInteger(e.decisionReview?.questionId) && e.decisionReview.questionId > 0 && Number.isSafeInteger(e.decisionReview.questionRev) && e.decisionReview.questionRev >= 0
      ? { decisionReview: { questionId: e.decisionReview.questionId, questionRev: e.decisionReview.questionRev } } : {}),
    ...(e.type === 'ai' && e.taskChange ? { taskChange: slimTaskChange(e.taskChange) } : {}), // 말로 바꾼 할 일(답 아래 한 줄), 옛 폰은 모르는 칸
    ...(Array.isArray(e.files) && e.files.length ? { files: e.files.slice(0, 20).map((f) => ({ name: str(f?.name, 200), image: !!f?.image, ...(e.type === 'me' && sentPicture(e, f) ? { pic: true } : {}),
      ...(e.type === 'me' && sentFilm(e, f) ? { film: true, ...(Number.isSafeInteger(f.size) && f.size >= 0 ? { size: f.size } : {}) } : {}) })) } : {}),
    ...(e.type === 'me' && Array.isArray(e.quotes) && e.quotes.length ? { quotes: e.quotes.length } : {}), // 채널에서 고른 글의 수(내용은 Mac 에만). 옛 폰은 모르는 칸
    // Codex 앱의 예약 실행이 보낸 요청(내 말 줄): 폰도 Mac 처럼 "예약 실행이 보냄"을 붙여요.
    ...(e.type === 'me' && e.scheduled === true ? { scheduled: true } : {}),
    // 대화 요약본(Claude 이어 쓰기 요약문): 폰도 Mac 처럼 접힌 구분 줄로 그려요. 옛 폰은 모르는 칸이라 지금처럼 말풍선으로 보여요.
    ...(e.type === 'me' && e.compact === true ? { compact: true } : {}),
    // 알릴 내용 없이 끝난 Codex 자동화의 답 줄: 폰이 자기 언어로 그 한 줄을 그려요(글은 옛 폰을 위해 Mac 언어로 함께 보냄).
    ...(e.type === 'ai' && e.quiet === true ? { quiet: true } : {}),
    // ! 셸 줄(OhAbout 셸 모드·Claude Code 기록의 ! 명령): 폰도 Mac 처럼 명령·출력·끝난 모양을 그려요(예전에는 빈 알림 줄로 보였음).
    ...(e.type === 'shell' ? {
      command: str(e.command, 4000), ...(typeof e.output === 'string' && e.output ? { output: clipShell(e.output, 4000) } : {}),
      ...(typeof e.exitCode === 'number' ? { exitCode: e.exitCode } : {}), ...(e.timedOut ? { timedOut: true } : {}),
      ...(e.state === 'running' ? { state: 'running' } : {}),
    } : {}),
    // 바뀐 파일 수: Mac 의 "파일 N개 바뀜" 카드와 같은 셈(고친 파일 조각 + 폴더 견주기, 경로마다 한 번). 예전에는 폴더 견주기만 세어 폰이 적게 보였어요(배포 전 확인 G).
    ...changedCount(e),
    // 되돌릴 수 있는 파일 수(보관 번호와 경로는 보내지 않음). done: 이미 되돌림 · legacy: 뒤의 수정까지 되돌리는 이전 기록 · skipped: 보관하지 못한 파일 수(옛 폰이 글로 보임) · kept: 그대로 남는 파일 · unsure: 지금은 충돌하는 기록 · unknown: 고치기 전 내용을 확인하지 못해 막힌 파일의 이름
    ...(e.undo?.id && Array.isArray(e.undo.files) && e.undo.files.length ? { undo: { ...undoCount(e), ...(e.undo.done ? { done: true } : {}), ...(e.undo.version !== 2 ? { legacy: true } : {}), ...(e.undo.skipped?.length ? { skipped: e.undo.skipped.length } : {}), ...(e.undo.unsure ? { unsure: true, ...(typeof e.undo.unknown === 'string' && e.undo.unknown ? { unknown: str(e.undo.unknown, 200) } : {}) } : {}) } } : {}),
    // 백그라운드 결과 줄(설계 agent-visibility 3.4): 스스로 답한 차례(auto: true·작업 이름 autoTask)·차례 사이 편집(auto 'edit'·bg: 누가·파일 이름)·
    // 한도 뒤 이어 간 차례(auto 'resume')·한도로 멈춘 줄(limit)·이어 가기 안내 줄(resume). 옛 폰은 모르는 칸이라 지금처럼 글만 그려요.
    ...(e.auto === true || e.auto === 'edit' || e.auto === 'resume' ? { auto: e.auto } : {}),
    ...(typeof e.autoTask === 'string' && e.autoTask ? { autoTask: str(e.autoTask, 120) } : {}),
    ...(Number(e.autoMs) > 0 ? { autoMs: Math.round(Number(e.autoMs)) } : {}), // 그 작업이 걸린 시간(작업판은 끝난 줄을 곧 지워요)
    ...(e.autoBy === 'repeat' ? { autoBy: 'repeat' } : {}), // 되풀이가 울려 온 답(옛 폰은 "백그라운드 작업 끝남")
    ...(['stopped', 'failed', 'limit'].includes(e.autoState) ? { autoState: e.autoState } : {}), // 그 작업이 끝난 모습(없으면 잘 끝남)
    ...(e.auto === 'edit' && e.bg && typeof e.bg === 'object' ? { bg: { ...(e.bg.task ? { task: str(e.bg.task, 120) } : {}), ...(Number(e.bg.agents) > 1 ? { agents: Number(e.bg.agents) } : {}), n: Number(e.bg.n) || 0, files: (Array.isArray(e.bg.files) ? e.bg.files : []).slice(0, 5).map((f) => str(f, 120)) } } : {}),
    ...(e.type === 'error' && e.limit && typeof e.limit === 'object' ? { limit: { resetAt: Number(e.limit.resetAt) > 0 ? Math.round(Number(e.limit.resetAt)) : null } } : {}),
    ...(e.type === 'session' && e.join === true ? { join: true } : {}), // 저절로 작업 흐름에 참여한 줄([그만두기]). 옛 폰은 모르는 칸이라 글만 그려요.
    ...(e.type === 'session' && e.resume && typeof e.resume === 'object' ? { resume: { at: Number(e.resume.at) || 0, n: Number(e.resume.n) || 0 } } : {}),
    // 작업 공간 바꿈 구분 줄: 글(text)은 한국어로 남고, 폰은 이 값으로 자기 언어의 줄을 그려요.
    ...(e.type === 'session' && e.wsSwitch && typeof e.wsSwitch === 'object' && typeof e.wsSwitch.to === 'string' ? { wsSwitch: { to: str(e.wsSwitch.to, 40), name: str(shortAiName(e.wsSwitch.to), 60), count: Number.isSafeInteger(e.wsSwitch.count) && e.wsSwitch.count > 0 ? e.wsSwitch.count : 0 } } : {}),
    ...(e.type === 'ai' || (e.type === 'error' && Array.isArray(e.parts)) ? workNote(e.parts) : {}),
    // 끝난 차례의 조각과 걸린 시간: 폰이 Mac 처럼 글은 모두, 글 사이의 일은 한 줄로 그려요. 없으면(옛 줄) 폰은 위의 note 한 줄을 그대로 그려요.
    // 멈추거나 실패한 줄도 그때까지 쓴 글과 한 일을 그 자리 그대로 보내요(Mac 과 같게). 멈춘 줄의 said 는 복사할 글이자 옛 폰이 그리는 글이에요.
    ...(e.type === 'ai' ? phoneShown(e, slimTurnParts(e, { io, text: texts }), cap) : e.type === 'error' ? slimTurnParts(e, { io, text: texts }) : {}),
    ...((e.type === 'ai' || e.type === 'error') && Math.round(took || Number(e.took)) > 0 ? { took: Math.round(took || Number(e.took)) } : {}),
    // 그 차례의 번호: 폰이 도는 동안 펼친 목록을 끝난 뒤에도 펼친 채로 이어요(steerOrder.js foldOf). 옛 폰은 모르는 칸
    ...((e.type === 'ai' || e.type === 'error') && typeof e.streamId === 'string' && e.streamId ? { turn: str(e.streamId, 80) } : {}),
    // 도구 결과 이미지(참조만, 8개까지): 옛 폰은 답 카드 아래에 모아서, 새 폰은 조각에 없는 것(앞에서 뺀 단계)만 그 자리에(ai.image)
    ...(e.type === 'ai' && Array.isArray(e.parts) ? entryImages(e.parts) : {}),
    // AI 가 물은 질문(읽기 전용 카드): 폰도 Mac 처럼 질문·보기·고른 답을 보입니다. 실패하거나 한도로 멈춘 줄에도 실어요(옛 폰은 그 줄에서 그리지 않음)
    ...((e.type === 'ai' || e.type === 'error') && Array.isArray(e.parts) && e.parts.some((p) => p?.kind === 'question') ? { questions: e.parts.filter((p) => p?.kind === 'question').slice(0, 20).map(slimQuestion) } : {}),
    // 멈춘 줄(error·stopped)은 멈추기 전까지 쓴 답 글과 한 일 요약을 함께 보냅니다. 폰에서 멈추면 쓰던 답이 사라지고 빨간 한 줄만 남았음(실제 Codex 로 확인).
    ...(e.type === 'error' && e.stopped && Array.isArray(e.parts) ? said(e.parts, cap) : {}),
    // 넘겨받은 요청(3b): 내 줄은 제목·요청한 사람·상태, 답 줄은 [방에 올리기]에 쓸 카드 여부·올린 글 번호. 넘긴 항목 전체(요청 글·인용)는 Mac 에만 둬요.
    ...(e.handoff && typeof e.handoff === 'object' ? { handoff: {
      title: str(e.handoff.title, 200), ...(e.type === 'me' ? { requester: str(e.handoff.requester, 120), state: str(e.handoff.state, 20),
        ...(e.handoff.stalled === 'accepting' ? { stalled: 'accepting' } : {}), ...(e.handoff.byRepeats === true ? { byRepeats: true } : {}), ...(e.handoff.closed ? { closed: str(e.handoff.closed, 40) } : {}) } : {}),
      ...(Number.isSafeInteger(e.handoff.card) ? { card: e.handoff.card } : {}), ...(e.handoff.fromTask ? { fromTask: true } : {}),
      ...(e.handoff.posted ? { posted: Number.isSafeInteger(e.handoff.posted) ? e.handoff.posted : true } : {}),
    } } : {}),
  };
}
function entryImages(parts) {
  const refs = [...new Set(parts.flatMap((p) => (p?.kind === 'tool' && Array.isArray(p.images) ? p.images.map((x) => String(x?.ref || '')) : [])).filter((r) => IMAGE_REF.test(r)))].slice(0, 8);
  return refs.length ? { images: refs } : {};
}
function said(parts, cap) {
  const text = parts.filter((p) => p?.kind === 'text' && typeof p.text === 'string').map((p) => p.text.trim()).filter(Boolean).join('\n\n');
  return text ? { said: text.slice(0, cap), ...(text.length > cap ? { cut: true } : {}) } : {};
}

/**
 * 답 줄에 붙일 한 일 요약(Mac 의 접은 줄과 같은 글, src/lib/aiParts.js 의 runSummary): "파일 1개 읽음 · 명령 1개 실행함 · 파일 2개 고침".
 * 다 끝난 조각(기록 줄의 parts)으로 Mac 이 만들어 보냅니다. 폰이 받은 진행 조각으로 세면 마지막 묶음보다 답 줄이 먼저 와 적게 셌습니다.
 */
function workNote(parts) {
  const tools = (Array.isArray(parts) ? parts : []).filter((p) => p && (p.kind === 'tool' || p.kind === 'diff' || p.kind === 'approval'));
  if (!tools.some((p) => p.kind !== 'approval')) return {};
  const s = runSummary(nestParts(tools).top); // Mac 언어(폰의 진행 줄·카드 요약과 같은 규칙)
  const note = [s.label, ...s.tail.map((t) => t.text)].filter(Boolean).join(' · ');
  return note ? { note: str(note, 200) } : {};
}
const SHOWN = new Set(['me', 'ai', 'error', 'session', 'shell']);
/**
 * 지금 도는 진행(처음 받는 상태): 조각은 뒤쪽 60개까지(앞은 개수만). elapsed: 시작부터 지금까지(ms) — 폰은 자기 시계로 "작업 중 · 1분 03초"를 세므로
 * 두 기기의 시계가 달라도 같은 시간이 보여요(startedAt 은 옛 폰을 위해 그대로 둠).
 */
export function liveView(live, now = Date.now()) {
  const all = (live.parts || []).map((p) => slimPart(p)).filter(Boolean);
  let parts, dropped;
  for (const [steps, texts] of [[TURN_PARTS_MAX, TURN_PARTS_MAX], [30, TURN_PARTS_MAX], [12, TURN_PARTS_MAX], [12, 24], [6, 8]]) { // 그래도 크면 오래된 단계부터, 그다음 오래된 글을 더 빼요
    ({ parts, dropped } = capParts(all.map((p) => ({ ...p })), steps, texts));
    // 마지막 글은 지금 쓰는 중일 수 있어 자르지 않아요(폰은 길이가 맞아야 이어 붙임). 앞의 글은 새 글부터 자리만큼
    const now = parts.findLast(isSaid);
    fitTexts(parts.filter((p) => p !== now), Math.max(0, TURN_TEXT_BYTES - (now ? jsonBytes(now.text) : 0)));
    fitIO(parts, LIVE_IO_BUDGET); // 명령 출력은 새 단계부터 자리만큼
    if (jsonBytes(parts) <= LIVE_BYTES) break;
  }
  const started = Number(live.startedAt) || 0;
  // droppedIds: 뺀 조각의 번호(폰이 그 조각의 늦은 바뀜을 맨 뒤에 새로 붙이지 않게 알아 둠)
  return { streamId: live.streamId, kind: str(live.kind, 20), ...(live.auto === true ? { auto: true } : {}), startedAt: started || null, ...(started > 0 ? { elapsed: Math.max(0, now - started) } : {}), parts, ...(dropped.length ? { partsDropped: dropped.length, droppedIds: dropped.slice(-500) } : {}) };
}
/**
 * 한 쪽의 줄마다 글 상한(글자). 자리의 3/4 안에서 새 줄부터 온전히(20000자까지) 두고, 자리가 모자란 오래된 줄만 짧게요.
 * 예전에는 줄 수로 똑같이 나눠, 줄이 많은 대화에서는 방금 받은 긴 답도 4000자에서 잘렸어요.
 */
function pageCaps(list, room) {
  const bytes = (e) => Buffer.byteLength(JSON.stringify(e.stopped ? (e.parts || []).filter((p) => p?.kind === 'text').map((p) => p.text).join('\n\n') : String(e.text ?? '')).slice(0, 60000));
  let left = Math.floor(room * 3 / 4) - list.length * PAGE_TEXT_MIN;
  return list.map((e) => [e, bytes(e)]).reverse().map(([, n]) => {
    if (n <= left) { left -= n; return 20000; }
    const cap = Math.max(PAGE_TEXT_MIN / 3, Math.floor(left / 3));
    left = Math.max(0, left - cap * 3);
    return Math.floor(cap);
  }).reverse();
}

/**
 * 기록 한 쪽(여러 줄)을 폰용으로. took 이 없으면 내 말 시각부터 셉니다.
 * 조각은 마지막에 얹습니다: 조각 없는 쪽의 바이트를 재고, room(보낼 수 있는 바이트) 안에서 새 줄부터 채우며 안 들어가는 줄은 쓴 글만, 그래도 안 되면 조각 없이(note 한 줄만) 둡니다. 남은 자리에는 중간 글을 새 줄부터 온전히 얹어요.
 * 명령 단계의 입력·출력은 그다음에 남은 자리(PAGE_IO_BUDGET 까지)에 새 줄·새 단계부터 얹고, 자리가 모자란 오래된 단계는 입력·출력 없이 둡니다.
 * room: 이 쪽이 쓸 수 있는 JSON 바이트(기본 PAGE_BYTES, 같은 답에 다른 것이 실리면 그만큼 뺀 값)
 */
export function slimPage(entries, { room = PAGE_BYTES } = {}) {
  const list = (Array.isArray(entries) ? entries : []).filter((e) => SHOWN.has(e?.type) && !e.rewound);
  const caps = pageCaps(list, room);
  const tooks = entryTook(list); // 줄의 took 이 없으면 내 말 시각부터(예전 기록·가져온 기록)
  const out = list.map((e, i) => slimEntry(e, caps[i], { took: tooks[i], io: Infinity, texts: Infinity }));
  const extra = out.map((e) => {
    if (!e.parts) return null;
    const x = { parts: e.parts, partsDropped: e.partsDropped, counts: e.counts };
    delete e.parts; delete e.partsDropped; delete e.counts;
    // 입력·출력은 따로 떼어 두었다가 조각을 다 얹은 뒤 남은 자리에 얹어요(조각 자리를 먼저 지킴)
    const io = new Map(x.parts.filter((p) => typeof p.output === 'string').map((p) => [p, { input: p.input, output: p.output }]));
    for (const p of x.parts) if (typeof p.output === 'string') dropIO(p);
    // 중간 글도 첫머리만 두고 남은 자리에 온전히. 앞 묶음에 이미 보인 답(shownFrom)은 답 줄에서 뺐으므로 줄이지 않아요
    const full = e.shown?.from > 0 || e.shownFrom > 0 ? null : x.parts.filter(isSaid).map((p) => ({ p, text: p.text, cut: p.cut }));
    if (full) fitTexts(x.parts, 0);
    return { x, io, full };
  });
  const base = jsonBytes(out);
  const partsRoom = Math.min(PAGE_PARTS_BUDGET, room - base);
  let left = partsRoom;
  for (let i = out.length - 1; i >= 0; i--) {
    if (!extra[i]) continue;
    const { x } = extra[i];
    let n = jsonBytes(x) + 12;
    // 안 들어가면 단계를 빼고 쓴 글만이라도(끼워 넣은 말의 자리는 조각 번호로 찾으므로 그런 줄은 그대로)
    if (n > left && !out[i].steers && x.parts.some(isSaid)) {
      const said = x.parts.filter(isSaid);
      x.partsDropped = (x.partsDropped || 0) + x.parts.length - said.length;
      x.parts = said;
      n = jsonBytes(x) + 12;
    }
    if (n > left) { extra[i] = null; delete out[i].shown; delete out[i].shownFrom; delete out[i].hideParts; continue; } // 이 줄은 안 들어감: 더 오래된(작은) 줄은 들어갈 수 있어 계속
    left -= n;
    out[i].parts = x.parts;
    if (x.partsDropped) { out[i].partsDropped = x.partsDropped; if (x.counts) out[i].counts = x.counts; }
  }
  // 남은 자리에 새 줄의 글부터 온전히, 그다음 명령의 입력·출력
  let rest = room - base - (partsRoom - left);
  for (let i = out.length - 1; i >= 0 && rest > 0; i--) {
    if (!extra[i]?.full) continue;
    for (const { p, text, cut } of extra[i].full) { p.text = text; if (cut) p.cut = true; else delete p.cut; }
    rest -= fitTexts(extra[i].x.parts, rest);
  }
  let ioLeft = Math.min(PAGE_IO_BUDGET, rest);
  for (let i = out.length - 1; i >= 0 && ioLeft > 0; i--) {
    if (!extra[i]) continue;
    const { x, io } = extra[i];
    for (let k = x.parts.length - 1; k >= 0; k--) {
      const own = io.get(x.parts[k]);
      if (!own) continue;
      const n = ioBytes(own);
      if (n > ioLeft) continue; // 이 단계는 출력 없이(폰은 "Mac에서 볼 수 있어요")
      ioLeft -= n;
      Object.assign(x.parts[k], own);
    }
  }
  return out;
}

// AI에게 묻기(폰): 이벤트·찾기 결과를 폰용으로 줄여요. 폰은 답 글과 참고한 곳(방·글 번호는 Mac 이 넘긴 글 가운데서만 옴)만 받아요.
// 사용 안내 줄({ kind: 'guide' })은 항목 이름·제목만 넘겨요(폰은 설정 화면을 열지 않아 open 은 빼요).
const GUIDE_ID = /^[a-z][a-z0-9-]{0,40}$/;
const askRef = (r) => (r?.kind === 'guide'
  ? (GUIDE_ID.test(String(r.id)) ? { kind: 'guide', id: r.id, title: str(r.title, 80) } : null)
  : { id: Number(r?.id) || 0, roomId: Number(r?.roomId) || 0, threadId: Number.isSafeInteger(r?.threadId) ? r.threadId : null,
    roomTitle: str(r?.roomTitle, 120), authorName: str(r?.authorName, 80), ...(r?.authorIsAi ? { authorIsAi: true, ...(r.svcName ? { svcName: str(r.svcName, 40) } : {}), ...(r.authorBotAlias ? { authorBotAlias: str(r.authorBotAlias, 40) } : {}) } : {}), createdAt: str(r?.createdAt, 40), preview: str(r?.preview, 120) });
const askRefs = (refs) => (Array.isArray(refs) ? refs : []).map(askRef).filter((r) => r && (r.kind === 'guide' || (r.id > 0 && r.roomId > 0))).slice(0, 5);
const ASK_CARD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 진행 줄은 글 대신 도구 코드만 보내요(폰이 자기 언어로 옮김).
const isAskTool = (tool) => typeof tool === 'string' && (tool === ASK_WEB || ASK_TOOL_NAMES.includes(tool));
/** 대신 해 주기 카드는 요약만 폰에 가요(실행 이름·값은 Mac 에만 있고, 누르는 건 Mac 에서만 해요). */
export function slimCard(c) {
  if (!c || typeof c.id !== 'string' || !ASK_CARD_ID.test(c.id) || !['B', 'C', 'D'].includes(c.kind) || typeof c.summary !== 'string') return null;
  return { id: c.id, kind: c.kind, summary: str(c.summary, 200) };
}
/** 폰에 보낼 모양으로 줄여요. 진행 줄은 Mac 이 정해 둔 도구 코드일 때만 보내고, 아니면 null(보내지 않음). */
export function slimAsk(payload) {
  const id = str(payload?.id, 64);
  if (payload?.state === 'answer') {
    return { id, state: 'answer', text: str(payload.text, 6000), refs: askRefs(payload.refs), sent: Number(payload.sent) || 0, scope: payload.scope === 'all' ? 'all' : 'space',
      cards: (Array.isArray(payload.cards) ? payload.cards : []).map(slimCard).filter(Boolean).slice(0, 8) };
  }
  if (payload?.state === 'progress') return payload.tool === '' || isAskTool(payload.tool) ? { id, state: 'progress', tool: payload.tool } : null;
  return { id, state: 'error', code: str(payload?.code, 40) || 'error', message: str(payload?.message, 300) };
}
// 메시지 찾기 결과 한 줄(미리보기·방·시각만). 글 전문은 보내지 않아요.
export function slimHit(h) {
  if (!h || !Number.isSafeInteger(h.id) || !Number.isSafeInteger(h.roomId)) return null;
  // 글쓴이 번호·봇 글 표시: 폰이 방 화면과 같은 얼굴 색·봇 얼굴로 그리게(폰 점검 PX-019)
  return { id: h.id, roomId: h.roomId, threadId: Number.isSafeInteger(h.threadId) ? h.threadId : null, roomTitle: str(h.roomTitle, 120), authorName: str(h.authorName, 80), authorId: Number.isSafeInteger(h.authorId) && h.authorId > 0 ? h.authorId : 0, authorIsAi: !!h.authorIsAi, ...(h.svcName ? { svcName: str(h.svcName, 40) } : {}), createdAt: str(h.createdAt, 40), preview: str(plainPreview(h.body), 200) };
}
const ASK_CODES = new Set(['off', 'noagent', 'notice', 'busy', 'needcheck', 'blocked']); // 묻기를 시작하지 못한 까닭 중 폰이 사실대로 알려 줄 것
const ASK_FIND_MAX = 20;
const ASK_FIND_KINDS = new Set(['question', 'decision', 'file', 'ai']);
// 폰이 보낸 찾기 거르기 값: 아는 칸만, 맞는 모양만 남겨요. 남는 것이 없으면 null(거르기 없음). 맞지 않는 칸이 있으면 요청을 거절해요.
export function askFindFilter(raw) {
  if (raw === undefined || raw === null) return null;
  const bad = () => refuse('bad_request', t('main.remoteAi.searchTextIsntValid'));
  if (typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some((k) => !['authorId', 'authorName', 'since', 'kind'].includes(k))) throw bad();
  const f = {};
  if (raw.authorName !== undefined && raw.authorId === undefined) throw bad();
  if (raw.authorId !== undefined) { if (!Number.isSafeInteger(raw.authorId) || raw.authorId <= 0) throw bad(); f.authorId = raw.authorId; f.authorName = str(raw.authorName, 80); }
  if (raw.since !== undefined) { if (!Number.isFinite(raw.since) || raw.since <= 0) throw bad(); f.since = raw.since; }
  if (raw.kind !== undefined) { if (!ASK_FIND_KINDS.has(raw.kind)) throw bad(); f.kind = raw.kind; }
  return Object.keys(f).length ? f : null;
}

export class RemoteAi {
  /**
   * @param {object} o
   * @param {(msg: object) => void} o.send 방 서버 소켓으로 보내기
   * @param {() => ({userId:number, publicKey:string, privateKey:Uint8Array, signPublicKey:string, signKey:Uint8Array}|null)} o.me 내 열쇠(잠겨 있으면 null)
   * @param {() => string} o.device 이 Mac 의 기기 번호(요청의 받는 기기와 견줌) @param {boolean} [o.requireSigned] 서명 없는 요청 거절(기본 true)
   * @param {() => ({remoteAi:boolean, remoteApprovals:boolean})} o.prefs 두 스위치
   * @param {object} o.deps 실제 실행(main.mjs): info·soloList·soloHistory·soloRecent·soloStart·soloSend·soloStop·roomAsk·roomLog·roomStop·
   *   liveSnapshot·activity·approvalItems·approvalItem·respondApproval
   */
  constructor({ send, me, prefs, deps, device = () => '', requireSigned = true, log = appLog, now = Date.now, flushMs = FLUSH_MS, timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) } }) {
    this.sendFn = send;
    this.meFn = me;
    this.deviceFn = device;
    this.requireSigned = requireSigned;
    this.prefsFn = prefs;
    this.deps = deps;
    this.log = log;
    this.now = now;
    this.flushMs = flushMs;
    this.timers = timers;
    this.replay = new RemoteReplay({ now });
    this.watchers = new Map(); // 범위 이름 → Map(폰 세션 번호 → 끝나는 시각)
    this.svcWatch = new Map(); // 서비스 봇 화면을 연 폰 → 끝나는 시각
    this.toolWatch = new Map(); // 도구 화면을 연 폰 → 끝나는 시각
    this.svcRuns = ''; // 마지막으로 알린 도는 일(실행과 상태)
    this.svcDirty = false;
    this.svcTimer = null;
    this.wsAware = new Set(); // ws.* 요청을 보낸 폰(작업 공간 알림을 아는 새 폰)
    this.thoughts = new Map(); // (범위|진행|조각) → 이어 붙인 생각 글(제목 계산용)
    this.buf = new Map(); // 범위 이름 → { scope, items, timer } 묶어 보낼 스트리밍 조각
    this.lastPrefs = null;
    this.uploads = new Map(); // (폰|올리기 번호) → 받는 중인 파일 { key, name, size, parts, next, chunks, hash, at, batch }
    this.doneUploads = new Map(); // (폰|올리기 번호) → 다 받은 올리기 { key, size, promise, at } (마지막 조각이 다시 오면 같은 답, 2분)
    // 받아 둔 파일의 첨부 번호 → { key, from, batch, size, image, at } (그 폰이 그 범위의 solo.send·room.ask 에서만 씀).
    // key: 작업 키(글자) 또는 방 번호(숫자). 늘 === 로 견줘 작업 키 'room:5' 와 방 5 가 섞이지 않아요
    this.phoneFiles = new Map();
    this.shownSolo = new Map(); // 폰 → Map(작업 이름 → 그 폰에 마지막으로 보여 준 세션 번호, #sameTask)
    this.asking = new Map(); // 지금 받는 중인 지시(#once)
    this.sweepTimer = null;
  }

  // 오래 멈춘 올리기와 보내지 않은 파일을 치워요(요청마다, 그리고 받아 둔 것이 있는 동안 SWEEP_MS 마다)
  #sweepFiles() {
    const now = this.now();
    for (const [k, u] of this.uploads) if (now - u.at > UPLOAD_IDLE_MS) this.uploads.delete(k);
    for (const [k, u] of this.doneUploads) if (now - u.at > UPLOAD_IDLE_MS) this.doneUploads.delete(k);
    for (const [id, f] of this.phoneFiles) if (now - f.at > PHONE_FILE_MS && !f.keep) this.#dropFile(id);
  }

  #armSweep() {
    if (this.sweepTimer || (!this.uploads.size && !this.doneUploads.size && !this.phoneFiles.size)) return;
    this.sweepTimer = this.timers.set(() => { this.sweepTimer = null; this.#sweepFiles(); this.#armSweep(); }, SWEEP_MS);
    this.sweepTimer?.unref?.(); // 이 타이머 때문에 앱이 끝나지 못하는 일이 없게
  }

  // 받아 둔 파일 하나를 잊고 Mac 첨부 보관소의 임시 파일(디스크)도 지워요(작업은 soloFiles, 채널 내 AI 는 aiFiles)
  // 그 폰이 이 작업(key: 홈 대화·채널)에 받아 두고 이번에 넣지 않은 파일(시트에서 뺀 것): 보냈거나 끼워 넣은 뒤 더 쓰지 않아 지워요
  // 줄에서 취소해 돌려준 것(back)은 이번 지시와 상관없이 폰 입력칸에 남아 있을 수 있어 두어요
  #dropUnsent(key, from) {
    for (const [id, f] of this.phoneFiles) if (f.key === key && f.from === (from || '') && !f.back) this.#dropFile(id);
  }
  #dropFile(id) {
    const f = this.phoneFiles.get(id);
    this.phoneFiles.delete(id);
    try { (typeof f?.key === 'number' ? this.deps.roomFileDrop : this.deps.soloFileDrop)?.(id); } catch { /* 이미 없음 */ }
  }

  // 받는 중(밝힌 크기)과 받아 두고 보내지 않은 파일의 합(PHONE_FILES_TOTAL 과 견줌)
  #pendingBytes() {
    let n = 0;
    for (const u of this.uploads.values()) n += u.size;
    for (const f of this.phoneFiles.values()) if (!f.keep) n += f.size || 0;
    return n;
  }

  /** 폰이 이 Mac 에 둔 파일. 줄에서 취소해 남긴 것(keep)은 이 Mac 을 다시 켰어도 번호로 찾아요. */
  #phoneFile(id) {
    if (typeof id !== 'string') return null;
    const row = this.phoneFiles.has(id) ? null : this.deps.phoneKept?.(id);
    if (row) this.phoneFiles.set(id, { ...row, back: true, keep: true, at: this.now() });
    return this.phoneFiles.get(id) || null;
  }

  /** solo.send·room.ask 의 files: 그 폰이 이 범위(작업 키·방 번호)에 올려 둔 첨부 번호만(Mac 화면에서 붙인 파일·다른 폰·다른 범위에 올린 파일은 가리킬 수 없음) */
  #phoneFileIds(key, v, from) {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > AI_FILES_PER_MESSAGE) throw refuse('too_big', t('main.remoteAi.tooManyFiles', { n: AI_FILES_PER_MESSAGE }));
    const ids = [...new Set(v)];
    if (!ids.every((id) => { const f = this.#phoneFile(id); return f?.key === key && f.from === (from || ''); })) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
    return ids;
  }

  #attachKinds(op, a) {
    const kinds = { images: !!a.image, files: false };
    if (op === 'queue.send') return this.deps.queueKinds?.(a.key !== undefined ? soloKeyArg(a.key) : roomArg(a.roomId), a.id) || kinds; // 보류된 요청에 붙인 것: 지금 플랫폼으로 가요
    if ((op !== 'solo.send' && op !== 'room.ask') || !Array.isArray(a.files)) return kinds;
    for (const id of a.files) {
      const f = this.#phoneFile(id);
      if (f?.image) kinds.images = true; else kinds.files = true; // 모르는 번호는 실행 때 거절하지만, 동의는 더 엄하게(파일로) 봐요
    }
    return kinds;
  }

  /**
   * 폰이 고친 칸(solo.options·ws.options): 모델·추론 강도·승인 방식(mode, D-34)의 글자 모양만 여기서 봐요. 값이 맞는지는 main.mjs(phoneTaskMode)가 다시 봐요.
   * "폰에서도 승인 받기"를 꺼 둔 Mac 은 승인 방식도 폰에서 바꾸지 못해요(방식을 넓혀 승인을 대신하지 않게).
   */
  #optionsArg({ options: o }) {
    if (o === undefined || o === null) return null;
    if (typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some((k) => !['model', 'effort', 'mode'].includes(k) || typeof o[k] !== 'string' || o[k].length > 160)
      || (o.mode !== undefined && !/^[A-Za-z-]{0,32}$/.test(o.mode))) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
    if (o.mode !== undefined && !this.prefs().remoteApprovals) throw refuse('approvals_off', t('main.remoteAi.modeMacOnly'));
    return o;
  }

  /** 지금 승인 방식과, 폰에서 바꿀 수 있는지(setMode. 이 칸이 없는 옛 Mac 이면 폰은 보기만) */
  #modeOf(r) {
    return { mode: str(r?.mode, 40), ...slimAgentModes(r?.agentModes), ...(this.prefs().remoteApprovals ? { setMode: true } : {}) };
  }

  /**
   * 파일 한 조각(solo.file: { key, … } · room.file: { roomId, … }): { upload, part, parts, size, data, name?(0번), batch?(0번), placeOk?(0번: 찍은 위치가 남아도 그대로 보내겠다고 폰에서 물은 내용의 지문), hash?(마지막) }.
   * key 는 작업 키(글자) 또는 방 번호(숫자, 채널의 내 AI). 한도·묶음·청소 규칙은 두 범위가 같아요.
   * 조각은 차례대로만 받고(이미 받은 조각이 다시 오면 그대로 받았다고만 답함), 다 받으면 크기·SHA-256 을 확인해 그 작업의 첨부로 둬요.
   * 다 받은 올리기의 마지막 조각이 다시 오면(답을 놓친 폰) 2분 동안 같은 결과를 돌려줘요(한 조각짜리 파일도 두 번 두지 않음).
   * batch: 폰이 보내기 한 묶음(다시 시도해도 같은 값)에 붙인 번호. 같은 폰이 같은 작업에 새 묶음을 시작하면 보내지 않은 옛 묶음의 파일을 지우고,
   * 개수 상한은 그 묶음 안에서만 세요(다시 시도가 앞서 받아 둔 파일 때문에 막히지 않게). 옛 폰(batch 없음)은 예전처럼 그 작업 전체로 세요.
   * → 중간: { received }, 끝: { id, name, size, image }
   */
  async #filePart(key, a, from) {
    const d = this.deps;
    const room = typeof key === 'number';
    const stage = room ? d.roomFile : d.soloFile;
    if (!stage) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
    this.#sweepFiles();
    const broken = () => refuse('bad_request', t('main.remoteAi.fileBroken'));
    const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
    if (typeof a.upload !== 'string' || !UPLOAD_ID.test(a.upload)) throw broken();
    if (!int(a.size, 1, Number.MAX_SAFE_INTEGER)) throw broken();
    if (a.size > AI_FILE_MAX) throw refuse('too_big', t('main.remoteAi.fileTooBig', { mb: Math.floor(AI_FILE_MAX / 1024 / 1024) }));
    const parts = Math.ceil(a.size / REMOTE_FILE_PART);
    if (a.parts !== parts || !int(a.part, 0, parts - 1)) throw broken();
    const phone = from || '';
    const slot = `${phone}|${a.upload}`;
    const done = this.doneUploads.get(slot);
    if (done) {
      if (done.key !== key || done.size !== a.size) throw broken();
      return a.part === parts - 1 ? done.promise : { received: parts };
    }
    let u = this.uploads.get(slot);
    if (a.part === 0 && !u) {
      if (!room && d.soloKnown && !d.soloKnown(key)) throw refuse('bad_request', t('main.remoteAi.taskNotFound'));
      // 채널의 내 AI: 작업 공간이 없거나 준비되지 않았으면(room.ask 가 거절할 상태) 첫 조각에서 막아 헛되이 다 올리지 않게
      if (room) d.roomFileReady?.(key);
      const batch = typeof a.batch === 'string' && UPLOAD_ID.test(a.batch) ? a.batch : '';
      // 같은 폰이 같은 작업에 새 묶음을 시작: 보내지 않은 옛 묶음의 파일은 버려진 것이라 지워요
      if (batch) for (const [id, f] of this.phoneFiles) if (f.key === key && f.from === phone && f.batch !== batch && !f.back) this.#dropFile(id);
      const busy = [...this.uploads].filter(([k]) => k.startsWith(`${phone}|`));
      if (busy.length >= UPLOADS_MAX) {
        const stale = busy.filter(([, b]) => this.now() - b.at > UPLOAD_STALE_MS).sort((x, y) => x[1].at - y[1].at);
        for (const [k] of stale.slice(0, busy.length - UPLOADS_MAX + 1)) this.uploads.delete(k);
        if (busy.length - stale.length >= UPLOADS_MAX) throw refuse('busy', t('main.remoteAi.filesBusy'));
      }
      const mine = [...this.phoneFiles.values()].filter((f) => f.key === key && (!batch || (f.from === phone && f.batch === batch)));
      if (mine.length >= AI_FILES_PER_MESSAGE) throw refuse('too_big', t('main.remoteAi.tooManyFiles', { n: AI_FILES_PER_MESSAGE }));
      if (this.#pendingBytes() + a.size > PHONE_FILES_TOTAL) throw refuse('too_big', t('main.remoteAi.filesTotalTooBig', { mb: Math.floor(PHONE_FILES_TOTAL / 1024 / 1024) }));
      if (this.uploads.size + [...this.phoneFiles.values()].filter((f) => !f.keep).length >= PHONE_FILES_COUNT) throw refuse('too_big', t('main.remoteAi.filesTotalTooMany', { n: PHONE_FILES_COUNT }));
      u = { key, name: str(a.name, 200) || 'file', size: a.size, parts, next: 0, chunks: [], at: this.now(), batch, placeOk: typeof a.placeOk === 'string' && FILE_HASH.test(a.placeOk) ? a.placeOk : '' };
      this.uploads.set(slot, u);
      this.#armSweep();
    }
    if (!u || u.key !== key || u.size !== a.size) { this.uploads.delete(slot); throw broken(); }
    if (a.part < u.next) return { received: u.next }; // 답을 놓친 폰이 같은 조각을 다시 보냄
    if (a.part > u.next || typeof a.data !== 'string' || !/^[A-Za-z0-9_-]*$/.test(a.data)) { this.uploads.delete(slot); throw broken(); }
    const bytes = Buffer.from(a.data, 'base64url');
    const want = a.part < parts - 1 ? REMOTE_FILE_PART : a.size - REMOTE_FILE_PART * (parts - 1);
    if (bytes.length !== want) { this.uploads.delete(slot); throw broken(); }
    u.chunks.push(bytes);
    u.next += 1;
    u.at = this.now();
    if (u.next < parts) return { received: u.next };
    this.uploads.delete(slot);
    const all = Buffer.concat(u.chunks);
    if (typeof a.hash !== 'string' || !FILE_HASH.test(a.hash) || createHash('sha256').update(all).digest('hex') !== a.hash) throw broken();
    // 보관소에 두는 동안 같은 마지막 조각이 다시 와도 같은 약속을 기다려요(두 번 두지 않음)
    const entry = { key, size: a.size, at: this.now() };
    entry.promise = (async () => {
      const rec = await stage(key, { name: u.name, bytes: all, placeOk: u.placeOk });
      this.phoneFiles.set(rec.id, { key, from: phone, batch: u.batch, size: all.length, image: !!rec.image, at: this.now() });
      return { id: rec.id, name: str(rec.name, 200), size: rec.size, image: !!rec.image };
    })();
    this.doneUploads.set(slot, entry);
    this.#armSweep();
    try {
      const value = await entry.promise;
      entry.at = this.now();
      return value;
    } catch (e) {
      if (this.doneUploads.get(slot) === entry) this.doneUploads.delete(slot);
      throw e;
    }
  }

  prefs() {
    const p = this.prefsFn() || {};
    return { remoteAi: p.remoteAi !== false, remoteApprovals: p.remoteApprovals !== false };
  }

  /** 로그아웃·계정 바뀜: 보고 있던 범위와 묶어 둔 것, 받은 번호를 비웁니다. */
  reset() {
    for (const b of this.buf.values()) if (b.timer) this.timers.clear(b.timer);
    if (this.soloTimer) { this.timers.clear(this.soloTimer); this.soloTimer = null; }
    if (this.svcTimer) { this.timers.clear(this.svcTimer); this.svcTimer = null; }
    this.svcWatch.clear();
    this.toolWatch.clear();
    this.svcRuns = '';
    this.svcDirty = false;
    this.buf.clear();
    this.thoughts.clear();
    this.watchers.clear();
    this.wsAware.clear();
    this.replay.clear();
    this.uploads.clear();
    this.doneUploads.clear();
    this.asking.clear();
    this.shownSolo.clear();
    this.phoneFiles.clear(); // 받아 둔 파일은 계정이 바뀌면 Mac 의 첨부 보관소(AiFiles.setScope)가 함께 지워요
    if (this.sweepTimer) { this.timers.clear(this.sweepTimer); this.sweepTimer = null; }
  }

  // ---------- 보내기

  // 이벤트·결과 하나를 내 공개 열쇠로 잠가 보냅니다. sid 가 있으면 그 폰에만, 없으면 내 모든 폰에(서버가 나눔).
  emitTo(sid, value) {
    const me = this.meFn();
    if (!me) return false;
    const seal = (v) => sealSigned(v, me, { dir: REMOTE_DIR.toPhone, from: this.deviceFn(), at: this.now() });
    let sealed = seal(value);
    // 너무 크면 먼저 명령 출력을 빼고(폰은 "Mac에서 볼 수 있어요"), 그래도 크면 조각(parts)을 빼고 한 번 더 보냅니다(조각은 접은 줄을 위한 덤이고 없어도 폰이 note 한 줄로 그려요).
    if (sealed.body.length > REMOTE_BODY_MAX) { const lean = withoutIO(value); if (lean) { value = lean; sealed = seal(lean); } }
    if (sealed.body.length > REMOTE_BODY_MAX) { const lean = withoutParts(value); if (lean) sealed = seal(lean); }
    if (sealed.body.length > REMOTE_BODY_MAX) {
      this.log.warn('remote', `원격 응답이 너무 커서 보내지 않았어요: ${value?.ev || value?.t || ''}`); // hangul-ok: log
      if (value?.t !== 'result') return false;
      sealed = seal({ t: 'result', re: value.re, ok: false, error: { code: 'too_big', message: t('main.remoteAi.contentTooLargeSend') } });
    }
    this.sendFn({ type: 'remote', id: sealed.id, ...(sid ? { toSid: sid } : {}), body: sealed.body });
    return true;
  }

  event(sid, ev, data) {
    return this.emitTo(sid, { t: 'event', ev, ...data });
  }

  // 그 범위를 보고 있는 폰들
  watching(scope) {
    const map = this.watchers.get(keyOf(scope));
    if (!map) return [];
    const t = this.now();
    for (const [sid, until] of map) if (until < t) map.delete(sid);
    if (!map.size) this.watchers.delete(keyOf(scope));
    return [...map.keys()];
  }

  watch(sid, scope) {
    if (!sid) return;
    const k = keyOf(scope);
    if (!this.watchers.has(k)) this.watchers.set(k, new Map());
    this.watchers.get(k).set(sid, this.now() + WATCH_MS);
  }

  /** 작업 공간이 바뀜(열기·닫기·차례 끝): 그 방을 보는 새 폰에만 지금 정보를 보내요. */
  async workspace(roomId) {
    if (!this.prefs().remoteAi) return;
    const sids = this.watching(roomId).filter((sid) => this.wsAware.has(sid));
    if (!sids.length) return;
    let info;
    try { info = await this.deps.wsInfo(roomId); } catch { return; }
    for (const sid of sids) this.event(sid, 'ws', { scope: scopeOf(roomId), workspace: info });
  }

  /** 그 대화의 모델·승인 방식이 바뀜: 보고 있는 폰이 칩을 다시 읽게(값은 싣지 않음) */
  optionsChanged(scope) { this.toWatchers(scope, 'options', {}); }

  toWatchers(scope, ev, data) {
    if (!this.prefs().remoteAi) return;
    const shown = scopeOf(scope);
    if (!shown) return;
    for (const sid of this.watching(scope)) this.event(sid, ev, { scope: shown, ...data });
  }

  // ---------- 받기

  /**
   * 방 서버 소켓의 메시지. 원격 메시지면 처리하고 true(다른 곳에 넘기지 않음), 아니면 false.
   * 처리 결과는 { t: 'result', re: 요청 번호, ok, value | error: { code, message } } 로 그 폰에 돌려줍니다.
   */
  async onMessage(msg) {
    if (msg?.type === 'remote_error') return true; // Mac 이 보낸 이벤트를 넘기지 못함(폰이 없음 등): 할 일 없음
    if (msg?.type !== 'remote') return false;
    this.#sweepFiles(); // 요청마다 오래된 올리기·보내지 않은 파일을 치워요(타이머와 함께)
    const me = this.meFn();
    if (!me || !isRemoteId(msg.id)) return true;
    let opened;
    try {
      opened = openSigned(msg.body, me, { id: msg.id, dir: REMOTE_DIR.toMac, now: this.now() });
    } catch (e) {
      this.log.warn('remote', `원격 요청을 풀지 못했어요(${e?.code || 'error'})`); // hangul-ok: log
      return true;
    }
    const req = opened.value;
    if (!this.replay.accept(msg.id)) {
      this.log.warn('remote', '같은 원격 요청이 다시 와서 버렸어요'); // hangul-ok: log
      return true;
    }
    const sender = typeof msg.fromSid === 'string' && SID.test(msg.fromSid) ? msg.fromSid : null;
    if (opened.signed) {
      // 받는 기기가 이 Mac 이어야 합니다. 비어 있는 것은 처음 이 Mac 의 기기 번호를 알아내는 'info' 만 받습니다.
      const mine = String(this.deviceFn() || '');
      if (!(opened.to === mine || (opened.to === '' && req?.op === 'info'))) {
        this.log.warn('remote', '다른 기기로 보낸 원격 요청이라 거절했어요'); // hangul-ok: log
        this.emitTo(sender, { t: 'result', re: msg.id, ok: false, error: { code: 'mac_changed', message: t('main.remoteAi.requestSentDifferentMac') } });
        return true;
      }
    } else if (this.requireSigned) {
      this.log.warn('remote', '서명 없는 원격 요청을 거절했어요(옛 폰)'); // hangul-ok: log
      this.emitTo(sender, { t: 'result', re: msg.id, ok: false, error: { code: 'phone_update', message: t('main.remoteAi.updateAppPhone') } });
      return true;
    }
    const from = sender;
    const op = req && typeof req.op === 'string' && OPS.has(req.op) ? req.op : '';
    this.log.info('remote', `원격 요청: ${op || '모르는 종류'}`); // hangul-ok: log
    let reply;
    try {
      if (!this.prefs().remoteAi) throw refuse('remote_off', t('main.remoteAi.usingWorkAreasPhone'));
      if (!op) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
      const args = req.args && typeof req.args === 'object' && !Array.isArray(req.args) ? req.args : {};
      if (!this.prefs().remoteApprovals) delete args.agree;
      reply = { t: 'result', re: msg.id, ok: true, value: (await this.run(op, args, from)) ?? null };
    } catch (e) {
      if (e?.code === 'confirm_needed' && !this.prefs().remoteApprovals) Object.assign(e, { code: 'unconfirmed', params: undefined }); // 폰에서 승인할 수 없는 Mac: 까닭만
      if (!e?.remote) this.log.info('remote', `원격 요청을 처리하지 못했어요: ${op}`, e); // hangul-ok: log
      reply = { t: 'result', re: msg.id, ok: false, error: { code: e?.remote || e?.code ? String(e.code || 'failed') : 'failed', message: String(saidError(e) || t('main.remoteAi.couldntProcessRequest')).slice(0, 300), ...ipcErrorKey(e) } }; // key·params: 폰이 자기 언어로 다시 그려요
    }
    this.emitTo(from, reply);
    return true;
  }

  async run(op, a, from) {
    const preflight = op === 'consent.preflight';
    // Bind a follow-up to the pending question, never to a scope supplied by the phone.
    const pending = op === 'approval.respond' && a.answer && typeof a.answer === 'object' && Object.keys(a.answer).length
      ? this.deps.approvalItem(a.id) : null;
    const choice = pending?.choice ? pending : null;
    const scope = choice ? (typeof choice.roomId === 'string' ? 'private' : 'workspace') : remoteAiScope(preflight ? a.op : op, a);
    if (!scope) {
      if (preflight) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
      return this.#execute(op, a, from);
    }
    const target = scope === 'ask' ? null : scope === 'private' ? soloKeyArg(choice ? choice.roomId : a.key) : scope === 'service' ? svcNo(a.botId) : roomArg(choice ? choice.roomId : a.roomId);
    const required = () => refuse('consent_required', t('mobile.aiConsent.required'));
    const changed = () => refuse('consent_changed', t('mobile.aiConsent.changed'));
    const { userId, publicKey } = this.meFn() || {};
    if (!userId || !publicKey || !this.deps.aiProvider) throw required();
    const checkAccount = () => {
      const current = this.meFn();
      if (!this.prefs().remoteAi || current?.userId !== userId || current?.publicKey !== publicKey) throw changed();
    };
    const lookup = async () => {
      const id = await this.deps.aiProvider(scope, target);
      checkAccount();
      return id;
    };
    if (preflight) {
      const provider = await lookup();
      if (typeof provider !== 'string' || !isChatPlatform(provider)) throw required();
      const { images, files } = this.#attachKinds(a.op, a);
      return { provider, ...(images || files ? { kinds: [...(images ? ['images'] : []), ...(files ? ['files'] : [])] } : {}) }; // kinds: 폰이 모르는, 이 요청에 붙인 것(더 물을 동의)
    }
    const provider = choice ? choice.ai : a.consentProvider;
    if (choice && a.consentProvider !== undefined && a.consentProvider !== provider) throw changed();
    if (typeof provider !== 'string' || !isChatPlatform(provider)) throw required();
    const roomId = scope === 'workspace' ? target : null;
    // 붙인 것의 종류: 그림(옛 image·받아 둔 파일 중 그림)은 images, 그 밖의 파일은 files 동의가 더 있어야 해요(폰이 받는 동의와 같은 묶음).
    const kinds = this.#attachKinds(op, a);
    const verify = async () => {
      let result;
      try { result = await this.deps.aiConsents(); } catch { throw required(); }
      checkAccount();
      const granted = (scope, roomId) => hasGrant(result?.grants, { provider, scope, roomId, version: 1 });
      if (!granted(scope, roomId) || (kinds.images && !granted('images', null)) || (kinds.files && !granted('files', null))) throw required();
    };
    await verify();
    if (await lookup() !== provider || (choice && this.deps.approvalItem(a.id) !== choice)) throw changed();
    return withRemoteConsent({ provider, roomId: scope === 'rewrite' ? target : roomId, verify }, () => this.#execute(op, a, from));
  }

  async #execute(op, a, from) {
    return (op === 'solo.send' || op === 'room.ask') && a.askId !== undefined && this.deps.asks ? this.#once(op, a, from) : this.#act(op, a, from);
  }

  /** 그 폰에 보낸 목록: 줄마다 어느 세션이었는지 */
  #showSolo(from, rows) {
    this.shownSolo.delete(from || '');
    this.shownSolo.set(from || '', new Map(rows.filter(([key]) => typeof key === 'string').map(([key, id]) => [key, typeof id === 'string' ? id : ''])));
    for (const old of [...this.shownSolo.keys()].slice(0, -SHOWN_PHONES)) this.shownSolo.delete(old);
  }

  /** 되감기가 아니라 실행이 이어 가며 세션 번호가 바뀜(soloRunner keepSession): 같은 작업이라 앞 번호를 본 폰의 기억만 새 번호로 옮겨요. 다른 번호를 본 폰(되감기 전 등)은 그대로 */
  soloMoved(key, was, now) {
    for (const seen of this.shownSolo.values()) if (seen.get(key) === was) seen.set(key, now);
  }

  /**
   * 폰은 작업을 이름으로만 가리켜요(1.0.97 폰도). 되감으면 이름은 그대로이고 세션이 바뀌므로, 그 폰이 마지막으로 본 세션이 아니면 하지 않고 목록을 다시 받게 해요.
   * 무엇을 보고 있는지 모르면(Mac 을 다시 켬) 이름에 적힌 세션과 지금 세션이 다른 작업은 지우지 않아요. → 실행부에 넘길 세션 번호(하는 사이 바뀌었는지 거기서 다시 봄)
   */
  #sameTask(from, a) {
    if (!this.deps.soloSession) return [];
    const key = soloKeyArg(a.key);
    const now = this.deps.soloSession(key);
    const seen = this.shownSolo.get(from || '')?.get(key);
    const named = namedSession(key);
    if (seen ? seen !== now : a.action === 'delete' && seen === undefined && named && named !== now) {
      this.soloChanged();
      throw refuse('task_changed', t('main.app.taskChangedSelectAgain'));
    }
    return [now];
  }

  /**
   * 폰이 지시마다 붙인 번호(askId, 새 폰): 이미 받은 지시면 다시 일하지 않고 남은 기록 줄(entry)을 돌려줘요. 답만 끊긴 지시를 폰이 다시 보내도 두 번 일하지 않게.
   * 아직 줄에 서 있거나 Mac 을 다시 켜 이번 기록에 없으면 entry 없이 known 만(폰이 기록을 다시 읽음).
   */
  async #once(op, a, from) {
    if (typeof a.askId !== 'string' || !/^[\w-]{8,64}$/.test(a.askId)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
    const { asks, askEntry } = this.deps;
    const scope = op === 'solo.send' ? soloKeyArg(a.key) : roomArg(a.roomId);
    while (this.asking.has(a.askId)) await this.asking.get(a.askId).catch(() => {}); // 앞의 것이 아직 답하지 않았으면 그 끝을 봄
    if (asks.has(scope, a.askId)) {
      this.watch(from, scope);
      this.#dropUnsent(scope, from);
      const entry = slimEntry(askEntry?.(scope, a.askId));
      return { queued: true, known: true, ...(entry ? { entry } : {}) };
    }
    const run = this.#act(op, a, from);
    this.asking.set(a.askId, run);
    const mine = () => this.asking.get(a.askId) === run; // 그사이 계정이 바뀌었으면(reset) 다른 계정의 목록에 적지 않음
    try {
      const r = await run;
      if (mine()) asks.add(scope, a.askId);
      return r;
    } finally { if (mine()) this.asking.delete(a.askId); }
  }

  async #act(op, a, from) {
    const d = this.deps;
    switch (op) {
      // attach: 작업(새 작업·작업 입력칸)에 여러 파일을 받는 Mac(solo.file). 옛 Mac 은 없어 폰이 그림 한 장(128KB)만 붙여요.
      // attach.room: 채널의 내 AI(room.ask)에도 여러 파일을 받는 Mac(room.file). 없으면(1.0.93) 폰은 채널 내 AI 에 예전 그림 한 장만 붙여요.
      // attach.noText: 글 없이 사진·파일만 보낸 요청도 받는 Mac. 없으면(1.0.97 까지) 폰이 글을 함께 써 달라고 알려요.
      // steer: 일하는 중 지금 보내기(solo.send·room.ask 의 now, queue.steer)를 받는 Mac. 없으면(옛 Mac) 폰은 일하는 중 보낸 말을 늘 대기열에 둬요.
      // stops: 폰이 보내는 자료를 모두 철회할지 물을 때만 부탁하는, 멈추는 것의 수(셀 수 없으면 싣지 않음)
      case 'info': return { ...(await d.info()), ...(a?.stops === true ? stopsView(await Promise.resolve().then(() => d.consentStops?.()).catch(() => null)) : {}), approvals: this.prefs().remoteApprovals, ...(this.prefs().remoteApprovals ? { startConfirm: true } : { askFolders: undefined }), ...(d.steer && d.queueSteer ? { steer: true } : {}), ...(d.soloFile ? { attach: { size: AI_FILE_MAX, count: AI_FILES_PER_MESSAGE, part: REMOTE_FILE_PART, total: PHONE_FILES_TOTAL, noText: true, ...(d.roomFile ? { room: true } : {}) } } : {}) };
      // 사용 한도: Mac 이 받아 둔 값(remoteLimits.mjs). 옛 Mac 은 이 요청을 몰라 폰이 줄을 숨겨요. force: 폰 에이전트 탭의 [새로고침](모두 다시 읽음, 5초 안에 거듭 누르면 방금 값)
      case 'limits': return d.limits ? await d.limits(a?.force === true) : { platforms: [] };
      // 작업 공간 규칙(설정 › 작업 공간)을 폰 설정에서 보기만(폰 점검 PR-07). 바꾸는 요청은 받지 않아요.
      case 'rules': {
        if (!d.rules) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = (await d.rules()) || {};
        const n = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);
        const l = r.limits && typeof r.limits === 'object' ? r.limits : {};
        return {
          reviewBeforeShare: !!r.reviewBeforeShare, aiAutoAnswer: !!r.aiAutoAnswer, flowAutoJoin: r.flowAutoJoin !== false, askAi: r.askAi !== false,
          remoteAi: r.remoteAi !== false, remoteApprovals: r.remoteApprovals !== false, investigateWithMySettings: !!r.investigateWithMySettings,
          aiAutoResume: r.aiAutoResume !== false, // 한도가 풀리면 자동으로 이어서 하기(폰은 보기만, 옛 Mac 은 이 칸이 없어 폰이 줄을 숨김)
          limits: { perAskerPerHour: n(l.perAskerPerHour, 1, 200), totalPerHour: n(l.totalPerHour, 1, 1000), concurrent: n(l.concurrent, 1, 4) }, usageWarnAt: n(r.usageWarnAt, 1, 100),
        };
      }
      case 'solo.list': {
        const { rows: list, failed, waiting } = await d.soloList(a.again === true); // again: 사람이 다시 시도함(옛 폰은 보내지 않아요)
        d.soloFresh?.(); // 사본을 먼저 주고, 새로 읽어 달라졌으면 solo 로 다시 알려요
        const rows = list.map((r) => slimRow(r, { channels: a?.channels === true })).filter(Boolean);
        this.#showSolo(from, list.map((r) => [r?.key, r?.id]));
        return { rows, ...(failed?.length ? { failed } : {}), ...(waiting?.length ? { waiting } : {}) }; // 아직 읽지 못한 플랫폼: 폰이 "작업이 없어요"로 보이지 않게
      }
      case 'solo.history': {
        const key = soloKeyArg(a.key);
        if (a.cursor !== undefined && a.cursor !== null && (typeof a.cursor !== 'string' || a.cursor.length > 2000)) throw refuse('bad_request', t('main.remoteAi.readPositionIsntValid'));
        const page = await d.soloHistory(key, a.cursor ?? null);
        if (!a.cursor && d.soloSession) this.#showSolo(from, [...(this.shownSolo.get(from || '') || []), [key, d.soloSession(key)]]); // 대화를 연 폰은 지금 세션을 보고 있어요
        return { entries: slimPage(this.placed(key, page?.entries)), cursor: typeof page?.cursor === 'string' ? page.cursor : null };
      }
      // 폰에서 그 작업을 보고 있음: 새 답변을 읽음으로(Mac 목록·탭의 점도 함께 꺼짐)
      case 'solo.read': return { read: !!(await d.soloRead(soloKeyArg(a.key))) };
      // 목록 줄의 밀기·길게 누르기(폰 P2): Mac 작업 메뉴(soloList.js sessionMenuItems)의 고정·이름 바꾸기·분기·보관·삭제와 같은 실행부.
      // 옛 Mac 은 이 요청을 몰라 bad_op → 폰이 까닭을 알려요. 보관한 작업은 폰 목록에 오지 않아 보관 해제는 받지 않아요.
      case 'solo.pin': {
        if (typeof a.pinned !== 'boolean') throw refuse('bad_request', t('notes.local.solo.badPin'));
        if (!d.soloPin) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = await d.soloPin(soloKeyArg(a.key), a.pinned, ...this.#sameTask(from, a));
        return { pinned: !!r?.pinned };
      }
      case 'solo.rename': {
        if (typeof a.name !== 'string' || !a.name.trim() || a.name.length > 200) throw refuse('bad_request', t('notes.local.solo.nameRequired'));
        if (!d.soloRename) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = await d.soloRename(soloKeyArg(a.key), a.name, ...this.#sameTask(from, a));
        return { name: str(r?.name, 200), savedToAi: r?.savedToAi === 'later' ? 'later' : r?.savedToAi !== false };
      }
      case 'solo.fork': {
        if (!d.soloFork) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const next = await d.soloFork(soloKeyArg(a.key), this.#sameTask(from, a)[0], ...(agreeArg(a) ? [agreeArg(a)] : []));
        return { key: typeof next === 'string' ? next : str(next?.key, 240) };
      }
      // 하나만(폰 줄 하나). 삭제는 폰이 자기 확인 시트로 물은 뒤에만 보내요(실행부가 Mac 확인 창을 다시 띄우지 않음).
      case 'solo.manage': {
        if (!['archive', 'unarchive', 'delete'].includes(a.action)) throw refuse('bad_request', t('main.app.couldntProcessRequestPlease'));
        if (!d.soloManage) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const [id] = this.#sameTask(from, a);
        const r = (await d.soloManage(a.action, soloKeyArg(a.key), a.busy === true, stopArg(a), id, a.undo === true, a.held === true)) || {}; // undo: 폰의 보관 알림에서 [되돌리기]
        const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
        const sk = r.skipped && typeof r.skipped === 'object' ? r.skipped : {};
        return {
          action: a.action, total: n(r.total), done: n(r.done), ok: n(r.ok), failed: n(r.failed), reason: str(r.reason, 300), stopped: !!r.stopped, ...(r.cancelled ? { cancelled: true } : {}), ...(a.action === 'archive' ? { undo: true } : {}), // undo: 이 Mac 은 보관을 되돌리는 요청(unarchive)도 받아요(폰 알림의 [되돌리기])
          skipped: { channel: n(sk.channel), busy: n(sk.busy), elsewhere: n(sk.elsewhere), fresh: n(sk.fresh), unavailable: n(sk.unavailable) },
        };
      }
      case 'solo.start': {
        if (!isChatPlatform(a.ai)) throw refuse('bad_request', t('main.app.platformNameIsntValid')); // Claude·Codex 와 ACP 에이전트(Mac 이 다시 연결 여부를 봄)
        if (typeof a.folder !== 'string') throw refuse('bad_request', t('main.remoteAi.folderIsntValid'));
        if (a.model !== undefined && (typeof a.model !== 'string' || a.model.length > 120)) throw refuse('bad_request', t('main.remoteAi.modelNameIsntValid'));
        // 새 작업 시트의 추론 강도(새 폰): 글자 모양만 여기서 보고, 그 플랫폼·모델에 맞는지는 Mac 이 작업 화면의 칩과 같은 맞추기로 다시 봐요(main.mjs remoteSoloStart).
        if (a.effort !== undefined && (typeof a.effort !== 'string' || !/^[a-z]{0,20}$/.test(a.effort))) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        // 새 작업 시트의 승인 방식(새 폰, PH-018): 글자 모양만 여기서 보고, 받는 값인지는 Mac 이 다시 봐요(main.mjs remoteSoloStart).
        // confirm: 보호를 크게 낮추는 방식인지 폰에서 물어 [바꾸기]를 받음. "폰에서도 승인 받기"를 꺼 둔 Mac 은 그런 방식을 받지 않아요(그 밖의 방식은 그대로)
        if (a.mode !== undefined && (typeof a.mode !== 'string' || !/^[A-Za-z-]{0,32}$/.test(a.mode))) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        if (a.confirm === true && !this.prefs().remoteApprovals) throw refuse('approvals_off', t('main.remoteAi.modeMacOnly'));
        const key = await d.soloStart(a.ai, a.folder, a.model, a.effort, a.mode, ...(a.confirm === true || agreeArg(a) ? [a.confirm === true] : []), ...(agreeArg(a) ? [agreeArg(a)] : []));
        this.watch(from, key);
        return { key };
      }
      case 'solo.file': return this.#filePart(soloKeyArg(a.key), a, from);
      case 'solo.send': {
        const key = soloKeyArg(a.key);
        const image = imageArg(a.image);
        const files = this.#phoneFileIds(key, a.files, from);
        const text = askText(a.text, image || files.length);
        if (files.length + (image ? 1 : 0) > AI_FILES_PER_MESSAGE) throw refuse('too_big', t('main.remoteAi.tooManyFiles', { n: AI_FILES_PER_MESSAGE }));
        this.watch(from, key);
        // now(새 폰, info.steer): 일하는 중이면 지금 하는 일에 끼워 넣어요(Mac 의 ⌘Enter 와 같은 실행부). 받지 못하면 아래처럼 대기열로.
        // 사진·파일을 붙인 말은 줄에 세운 뒤 곧바로 이어 넣어요(soloSend 의 now, Mac 의 [지금 보내기]와 같음)
        let idle = false; // 끼워 넣으려는 사이 차례가 막 끝났으면(reason 'idle') 아래 보내기가 바로 새 실행을 시작해요. 폰은 "끝난 뒤 보낼게요"를 띄우지 않아요
        if (a.now === true && !image && !files.length && d.steer) {
          const r = await d.steer(key, text, ...(a.askId ? [a.askId] : []));
          if (r?.gone) throw refuse('session_changed', t('main.remoteAi.couldntProcessRequest')); // 넣는 사이 Mac 의 계정이 바뀜: 가지 않은 글을 폰이 지우지 않게
          if (r?.ok) { this.#dropUnsent(key, from); return { steered: true }; }
          idle = r?.reason === 'idle';
        }
        // 실패하면(확인받지 않은 폴더 등) 받아 둔 번호를 그대로 둬서 폰이 다시 올리지 않고 다시 보낼 수 있어요(30분 안).
        // 다만 Mac 이 이미 그 요청의 폴더로 옮긴 번호(보내기 도중 실패, 감사 참고 C)는 더 쓸 수 없어 잊어요: 같은 번호로 다시 보내면
        // bad_request 라 폰이 파일을 다시 올려요(첨부 없이 메시지만 가지 않게). 옮긴 파일은 크기 합에도 더 세지 않아요
        try {
          const now = a.now === true && (!!image || files.length > 0);
          await d.soloSend(key, text, image, ...(files.length || a.askId || agreeArg(a) || now ? [files] : []), ...(a.askId || agreeArg(a) || now ? [a.askId || ''] : []), ...(agreeArg(a) || now ? [agreeArg(a) || ''] : []), ...(now ? [true] : []));
        } catch (e) {
          for (const id of files) if (d.soloFileStaged && !d.soloFileStaged(id)) this.phoneFiles.delete(id);
          throw e;
        }
        for (const id of files) this.phoneFiles.delete(id); // 보낸 파일은 보관소가 그 요청의 폴더로 옮겼어요
        // 그 폰이 이 작업에 받아 두고 이번에 넣지 않은 파일(시트에서 뺀 것)은 더 쓰지 않아 지워요
        this.#dropUnsent(key, from);
        return { queued: true, ...(idle ? { idle: true } : {}) };
      }
      case 'solo.stop': return { stopped: !!(await d.soloStop(soloKeyArg(a.key))) };
      // 첫 대기 요청을 지금 하는 일에 끼워 넣기(Mac 입력칸의 ⌘Enter, 새 폰은 info.steer 일 때만): 홈 대화(key)나 채널(roomId) 하나.
      // 끼워 넣지 못하면(대기 요청 없음·첨부 있는 요청·지금 하는 일이 받지 못함) 대기열 그대로 두고 { steered: false }.
      case 'queue.steer': {
        if ((a.key === undefined) === (a.roomId === undefined)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        const scope = a.key !== undefined ? soloKeyArg(a.key) : roomArg(a.roomId);
        if (!d.queueSteer) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        // id(새 폰): 폰이 본 첫 대기 요청(queueNext). 없으면 옛 폰이라 지금의 첫 요청
        if (a.id !== undefined && (typeof a.id !== 'string' || !a.id || a.id.length > 64)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        this.watch(from, scope);
        const r = await d.queueSteer(scope, a.id || '');
        return { steered: r?.ok === true, ...(r?.reason === 'changed' ? { changed: true } : {}) }; // changed: 그사이 첫 요청이 바뀜(폰은 알림 없이 새 대기 줄을 보여요)
      }
      // 멈춘 뒤 보류된 요청 보내기(Mac 대기 줄의 [보내기]): 폰이 본 요청만. 그사이 보냈거나 취소했으면 { sent: false }
      case 'queue.send': {
        if ((a.key === undefined) === (a.roomId === undefined)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        const scope = a.key !== undefined ? soloKeyArg(a.key) : roomArg(a.roomId);
        if (typeof a.id !== 'string' || !a.id || a.id.length > 64) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        if (!d.queueSend) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        this.watch(from, scope);
        const r = await d.queueSend(scope, a.id);
        if (r?.reason === 'consent') throw refuse('consent_required', t('mobile.aiConsent.required'));
        return { sent: r?.ok === true };
      }
      // 대기 요청 하나 취소(Mac 대기 줄의 [취소]): 폰이 본 요청(queueId)만. 쓴 글과 붙인 파일(여기 둔 채 번호로)을 돌려줘 폰이 입력칸에 되살려요. 이미 시작했거나 없어졌으면 { cancelled: false }
      case 'queue.cancel': {
        if ((a.key === undefined) === (a.roomId === undefined)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        const scope = a.key !== undefined ? soloKeyArg(a.key) : roomArg(a.roomId);
        if (typeof a.id !== 'string' || !a.id || a.id.length > 64) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        if (!d.queueCancel) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        this.watch(from, scope);
        const r = await d.queueCancel(scope, a.id);
        if (!r) return { cancelled: false };
        // 폰이 올린 파일(solo.file)과 같은 자리에 두어 그 번호로 다시 보낼 수 있어요. keep(새 폰): 이 Mac 을 다시 켜도 남기고, 보내거나 폰이 뺐다고 할 때(file.drop) 지워요.
        // 뺀 것을 알려 주지 않는 옛 폰의 것은 올린 파일과 같은 때(PHONE_FILE_MS)에 지워요
        const keep = a.keep === true;
        const files = (d.queueFiles?.(scope, r, keep ? from || '' : '') || []).map(({ id, name, size, image }) => ({ id, name: str(name, 200), size, image: !!image }));
        for (const f of files) this.phoneFiles.set(f.id, { key: scope, from: from || '', back: true, keep, size: f.size, image: f.image, at: this.now() });
        this.#armSweep();
        return { cancelled: true, text: str(r.text, 100000), ...(r.askId ? { askId: r.askId } : {}), ...(files.length ? { files } : {}) };
      }
      // 줄에서 취소해 번호로 돌려준 파일을 폰이 입력칸에서 뺐거나, 폰에 같은 내용이 있어 더 쓰지 않음
      case 'file.drop': {
        if (!Array.isArray(a.ids) || a.ids.length > AI_FILES_PER_MESSAGE) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        const mine = a.ids.filter((id) => { const f = this.#phoneFile(id); return f?.back && f.from === (from || ''); });
        for (const id of mine) this.#dropFile(id);
        return { dropped: mine.length };
      }
      case 'solo.watch': return this.watchView(from, soloKeyArg(a.key));
      case 'room.file': return this.#filePart(roomArg(a.roomId), a, from);
      // 채널의 내 AI 에게 묻기: 글과 옛 그림 한 장(image), 새 폰은 먼저 이 방에 올려 둔 파일 files(solo.send 와 같은 규칙)
      case 'room.ask': {
        const roomId = roomArg(a.roomId);
        const image = imageArg(a.image);
        const files = this.#phoneFileIds(roomId, a.files, from);
        const text = askText(a.text, image || files.length);
        if (files.length + (image ? 1 : 0) > AI_FILES_PER_MESSAGE) throw refuse('too_big', t('main.remoteAi.tooManyFiles', { n: AI_FILES_PER_MESSAGE }));
        this.watch(from, roomId);
        let idle = false; // solo.send 의 now 와 같음
        if (a.now === true && !image && !files.length && d.steer) {
          const r = await d.steer(roomId, text, ...(a.askId ? [a.askId] : []));
          if (r?.gone) throw refuse('session_changed', t('main.remoteAi.couldntProcessRequest')); // 넣는 사이 Mac 의 계정이 바뀜: 가지 않은 글을 폰이 지우지 않게
          if (r?.ok) { this.#dropUnsent(roomId, from); return { steered: true }; }
          idle = r?.reason === 'idle';
        }
        try {
          const stop = stopArg(a), agree = agreeArg(a), now = a.now === true && (!!image || files.length > 0); // now: 사진·파일을 붙인 말도 곧바로 이어 넣음(solo.send 와 같음)
          await d.roomAsk(roomId, text, image, ...(files.length || a.askId || stop || agree || now ? [files] : []), ...(a.askId || stop || agree || now ? [a.askId || ''] : []), ...(stop || agree || now ? [stop] : []), ...(agree || now ? [agree || ''] : []), ...(now ? [true] : []));
        } catch (e) {
          for (const id of files) if (d.roomFileStaged && !d.roomFileStaged(id)) this.phoneFiles.delete(id);
          throw e;
        }
        for (const id of files) this.phoneFiles.delete(id);
        this.#dropUnsent(roomId, from);
        return { queued: true, ...(idle ? { idle: true } : {}) };
      }
      // 문장 다듬기(폰 입력창 [+] › 문장 다듬기, 폰 점검 PR-06): Mac 입력창의 [문장 다듬기]와 같은 길(ai:rewrite → orchestrator.rewrite). 결과 글만 돌려주고 보내지 않아요.
      case 'room.rewrite': {
        if (!d.roomRewrite) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const roomId = roomArg(a.roomId);
        const text = textArg(a.text);
        if (!['short', 'polite', 'question'].includes(a.style)) throw refuse('bad_request', t('main.remoteAi.rewriteStyleIsntValid'));
        const out = await d.roomRewrite(roomId, text, a.style);
        return { text: typeof out === 'string' ? out : '' };
      }
      // 놓친 내용 요약(폰 채널의 [요약]): Mac 화면의 ai:summarize 와 같은 길. 방에는 올리지 않고 내 작업 공간에만 남아요. 봇에 보내기를 허용했는지는 Mac 이 다시 봐요
      case 'room.summarize': {
        if (!d.roomSummarize) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const roomId = roomArg(a.roomId);
        if (!Number.isSafeInteger(a.afterId) || a.afterId < 0) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        const out = await d.roomSummarize(roomId, a.afterId);
        return { count: Number(out?.count) || 0, held: Number(out?.held) || 0 };
      }
      case 'room.log': {
        const roomId = roomArg(a.roomId);
        const all = (await d.roomLog(roomId)) || [];
        const end = a.cursor === undefined || a.cursor === null ? all.length : Math.max(0, Math.min(all.length, Number.isSafeInteger(a.cursor) ? a.cursor : Number(a.cursor) || 0));
        const start = Math.max(0, end - LOG_PAGE);
        return { entries: slimPage(this.placed(roomId, all.slice(start, end))), cursor: start > 0 ? start : null };
      }
      // 변경 사항 보기(읽기만, remoteReview.mjs): 폴더·범위 판정은 Mac 화면의 ai:review*·solo:review* 와 같은 길(d.review). 스테이지·되돌리기 요청은 없어요.
      case 'review.list':
      case 'review.diff': {
        if ((a.key === undefined) === (a.roomId === undefined)) throw refuse('bad_request', t('review.error.input'));
        const scope = a.key !== undefined ? { key: soloKeyArg(a.key) } : { roomId: roomArg(a.roomId) };
        const req = reviewRemoteInput(a);
        if (op === 'review.list') {
          if (req.scope === 'turn' && !req.turn) throw refuse('bad_request', t('review.error.input'));
          if (scope.key && a.ask === true && this.prefs().remoteApprovals) await d.reviewFolder?.(scope.key, agreeArg(a)); // ask: 물을 줄 아는 폰(없으면 까닭만: none·why)
          return reviewRemoteList(await d.review('list', scope, req));
        }
        if (!req.path || (req.scope === 'turn' && !req.turn)) throw refuse('bad_request', t('review.error.input'));
        return reviewRemoteDiff(await d.review('diff', scope, req, { max: REVIEW_REMOTE_DIFF_BYTES }));
      }
      case 'room.stop': return { stopped: !!(await d.roomStop(roomArg(a.roomId))) };
      // 백그라운드 작업 멈추기·한도 기다림 단추(설계 agent-visibility 4.7): 홈 대화(key)나 채널(roomId) 하나. 폰 원격이 켜져 있어야(위의 문턱) 받아요.
      case 'task.stop':
      case 'turn.undo':
      case 'task.log':
      case 'wait.cancel':
      case 'wait.now':
      case 'wait.accept':
      case 'wait.drop': {
        if ((a.key === undefined) === (a.roomId === undefined)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        const scope = a.key !== undefined ? soloKeyArg(a.key) : roomArg(a.roomId);
        if (op === 'task.log') {
          if (!d.agentLog) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
          const id = (v) => (v === undefined ? '' : typeof v === 'string' && /^[\w.:-]{1,120}$/.test(v) ? v : null);
          const ref = { taskId: id(a.taskId), toolUseId: id(a.toolUseId), thread: id(a.thread), rev: typeof a.rev === 'string' ? a.rev.slice(0, 200) : '' };
          if (ref.taskId === null || ref.toolUseId === null || ref.thread === null || (!ref.taskId && !ref.toolUseId && !ref.thread)) throw refuse('bad_request', t('main.app.taskNumberIsntValid'));
          const log = await d.agentLog(scope, ref);
          return { log: slimAgentLog(Array.isArray(log?.items) ? { ...log, items: log.items.map((p) => withPhonePath(p, this.dirs(scope))) } : log) };
        }
        if (op === 'task.stop') {
          if (typeof a.taskId !== 'string' || !/^[\w.-]{1,120}$/.test(a.taskId)) throw refuse('bad_request', t('main.app.taskNumberIsntValid'));
          if (!d.stopTask) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
          return { stopped: !!(await d.stopTask(scope, a.taskId)) };
        }
        // 이 답이 고친 파일을 고치기 전으로(Mac 화면의 [되돌리기]와 같은 길). 그 뒤에 다른 수정이 있으면 undo_conflict 로 그 까닭을 돌려줘요.
        if (op === 'turn.undo') {
          if (typeof a.entryId !== 'string' || !/^[\w-]{1,80}$/.test(a.entryId)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
          if (!d.undoTurn) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
          return { count: Number((await d.undoTurn(scope, a.entryId))?.count) || 0 };
        }
        if (!d.limitAction) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        return await d.limitAction(scope, op.slice(5));
      }
      case 'room.watch': return this.watchView(from, roomArg(a.roomId));
      // 작업 공간(3a): room.* 는 옛 이름 그대로 작업 공간으로 이어요(옛 폰). ws.* 를 쓴 폰에만 작업 공간 알림(ws 이벤트)을 보내요(옛 폰이 모르는 이벤트를 받지 않게).
      case 'ws.info': {
        const roomId = roomArg(a.roomId);
        if (from) this.wsAware.add(from);
        this.watch(from, roomId);
        // stops: 폰이 나가기·삭제를 물을 때만 부탁하는, 끊기는 것의 수. 작업 공간 화면이 읽을 때는 세지 않아요(세느라 늦어지지 않게)
        const [workspace, stops] = await Promise.all([d.wsInfo(roomId), a.stops === true ? Promise.resolve().then(() => d.wsStops?.(roomId)).catch(() => null) : null]);
        return { workspace, ...(stops?.work || stops?.jobs || stops?.repeats ? { stops: { ...(stops.work ? { work: true } : {}), jobs: stops.jobs, repeats: stops.repeats } } : {}) };
      }
      case 'ws.open': {
        const roomId = roomArg(a.roomId);
        const folder = folderArg(a.folder);
        if (from) this.wsAware.add(from);
        this.watch(from, roomId);
        return { workspace: await d.wsOpen(roomId, a.carry === true, folder, ...(a.skipFirst === true ? [true] : [])) };
      }
      // 채널 내용 먼저 살펴보기(묻고 시작): Mac 작업 공간 패널의 단추와 같은 길(orchestrator.continueChannelWork, Mac 이 상태·준비를 다시 봄)
      case 'ws.continueChannelWork': {
        const roomId = roomArg(a.roomId);
        if (from) this.wsAware.add(from);
        this.watch(from, roomId);
        return { workspace: await d.wsContinueChannelWork(roomId, stopArg(a)) };
      }
      // 남의 글이 든 세션 알림 닫기(3a-2): Mac 의 [닫기]와 같은 길
      case 'ws.reviewDecision': {
        const roomId = roomArg(a.roomId);
        if (!Number.isSafeInteger(a.messageId) || a.messageId <= 0) throw refuse('bad_request', t('main.remoteAi.messageNumberIsntValid'));
        this.watch(from, roomId);
        return { started: await d.wsReviewDecision(roomId, a.messageId, stopArg(a)) === true };
      }
      case 'ws.noticeClose': {
        const roomId = roomArg(a.roomId);
        if (from) this.wsAware.add(from);
        return { workspace: await d.wsNoticeClose(roomId) };
      }
      // 남의 글 차례에서 바뀐 작업 기억을 확인함(3a-2 2차): Mac 의 [확인했어요]와 같은 길
      case 'ws.memoryOk': {
        const roomId = roomArg(a.roomId);
        if (from) this.wsAware.add(from);
        return { workspace: await d.wsMemoryOk(roomId, a.mark === undefined ? undefined : String(a.mark).slice(0, 80)) }; // mark: 폰이 기억 안내를 연 때의 지문(옛 폰은 보내지 않음)
      }
      // stopRepeats: 남은 되풀이가 멈춘다는 물음에 폰에서 하겠다고 했음(없으면 repeats_left 로 돌려보내 폰이 물음). 아래 넘기기와 위 결정 답·살펴보기도 같아요.
      // 흐름 작업 [시작]·[지시 더하기]·[시작 취소](3a-2): Mac 화면의 IPC 와 같은 길(orchestrator.flowStart·flowNote)이고, 폰이 보낸 값은 모양만 보고 Mac 이 다시 판단해요.
      // 폰에는 넘겨받기 확인 창이 없어 다른 Mac 에 열린 작업 공간은 열지 않고 안내해요(ws_elsewhere). carry 는 true·false·없음(null: 옛 세션이 있으면 고르게 ws_choose)만.
      case 'ws.flowUnqueue': {
        const roomId = roomArg(a.roomId);
        // taskId: 기다리는 것이 여럿일 때 취소할 할 일(보내지 않는 옛 폰은 맨 앞의 것)
        if (a.taskId !== undefined && (!Number.isSafeInteger(a.taskId) || a.taskId <= 0)) throw refuse('bad_request', t('main.remoteAi.doNumberIsntValid'));
        if (from) this.wsAware.add(from);
        await d.flowUnqueue(roomId, a.taskId ?? null);
        return { workspace: await d.wsInfo(roomId) };
      }
      // "내 에이전트가 할 일 제안" 켜고 끄기: Mac 의 진행 단계 스위치와 같은 값이에요(이 Mac 의 내 에이전트에만)
      case 'ws.flowAuto': {
        const roomId = roomArg(a.roomId);
        if (typeof a.on !== 'boolean') throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        if (from) this.wsAware.add(from);
        await d.flowAuto(roomId, a.on);
        return { workspace: await d.wsInfo(roomId) };
      }
      case 'ws.flowStart':
      case 'ws.flowNote': {
        const roomId = roomArg(a.roomId);
        if (!Number.isSafeInteger(a.taskId) || a.taskId <= 0) throw refuse('bad_request', t('main.remoteAi.doNumberIsntValid'));
        const folder = folderArg(a.folder);
        if (a.carry !== undefined && a.carry !== null && typeof a.carry !== 'boolean') throw refuse('bad_request', t('main.remoteAi.openModeIsntValid'));
        const text = op === 'ws.flowNote' ? textArg(a.text) : '';
        if (from) this.wsAware.add(from);
        this.watch(from, roomId);
        const r = op === 'ws.flowNote' ? await d.flowNote(roomId, a.taskId, text, a.carry ?? null, folder, stopArg(a)) : await d.flowStart(roomId, a.taskId, a.carry ?? null, folder, stopArg(a));
        return { ...r, workspace: await d.wsInfo(roomId) };
      }
      // 저절로 참여한 작업 흐름의 [그만두기]: 이 채널의 자동 진행을 끄기만 해요(켜는 것은 Mac 에서). 기록의 그 줄은 entry 이벤트로 바뀌어 와요.
      case 'ws.flowLeave': {
        await d.flowLeave(roomArg(a.roomId));
        return { ok: true };
      }
      // 봇 → 작업 공간 넘기기(3b): 폰의 [넘기기]·[방에 올리기]·[다시 하기]. 폰이 보낸 값은 모양만 보고 Mac 이 카드·기록을 다시 읽어 판단해요.
      // 폰에는 넘겨받기 확인 창이 없어 다른 Mac 에 열린 작업 공간은 안내만(ws_elsewhere). 폰이 고른 폴더(folder)는 Mac 이 다른 검사를 다 지나 폴더가 없는 자리(no_folder)에서만 연결해요(G5).
      case 'ws.handoff': {
        const roomId = roomArg(a.roomId);
        if (!Number.isSafeInteger(a.messageId) || a.messageId <= 0) throw refuse('bad_request', t('main.remoteAi.messageNumberIsntValid'));
        if (a.carry !== undefined && a.carry !== null && typeof a.carry !== 'boolean') throw refuse('bad_request', t('main.remoteAi.openModeIsntValid'));
        const folder = folderArg(a.folder);
        if (from) this.wsAware.add(from);
        this.watch(from, roomId);
        const r = await d.wsHandoff(roomId, a.messageId, a.carry ?? null, folder, stopArg(a));
        return { ...r, workspace: await d.wsInfo(roomId) };
      }
      case 'ws.handoffPost':
      case 'ws.handoffRetry': {
        const roomId = roomArg(a.roomId);
        if (typeof a.entryId !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(a.entryId)) throw refuse('bad_request', t('main.remoteAi.recordNumberIsntValid'));
        if (from) this.wsAware.add(from);
        if (op === 'ws.handoffRetry') return { ...(await d.wsHandoffRetry(roomId, a.entryId, stopArg(a))), workspace: await d.wsInfo(roomId) };
        return d.wsHandoffPost(roomId, a.entryId, textArg(a.text));
      }
      // 답 아래 할 일 상태 줄의 [바꾸기]·[되돌리기]: Mac 이 기록과 서버의 할 일을 다시 읽어 확인해요(core/taskChange.mjs)
      case 'ws.taskChange': {
        const roomId = roomArg(a.roomId);
        if (typeof a.entryId !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(a.entryId) || !['apply', 'undo'].includes(a.action)) throw refuse('bad_request', t('main.remoteAi.recordNumberIsntValid'));
        return { taskChange: slimTaskChange(await d.wsTaskChange(roomId, a.entryId, a.action)) };
      }
      // 작업 공간 플랫폼 바꾸기(4단계): Mac 의 머리줄 고르기와 같은 길(orchestrator.wsSetPlatform). 값은 대화용 플랫폼 id 모양만 보고 Mac 이 연결·준비·바쁨을 다시 봐요.
      case 'ws.platform': {
        const roomId = roomArg(a.roomId);
        if (!isChatPlatform(a.platform)) throw refuse('bad_request', t('main.app.platformNameIsntValid'));
        if (from) this.wsAware.add(from);
        // stops: 멈추는 백그라운드 작업도 말할 줄 아는 폰(물은 수는 repeats·jobs). 옛 폰은 되풀이만 물어요
        const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0);
        const r = await (a.stops === true ? d.wsSetPlatform(roomId, a.platform, a.stopRepeats === true && count(a.repeats), count(a.jobs)) : d.wsSetPlatform(roomId, a.platform, stopArg(a)));
        return { changed: !!r?.changed, count: Number.isSafeInteger(r?.count) ? r.count : 0, workspace: await d.wsInfo(roomId) };
      }
      // 채팅방 봇의 모델·추론 강도(폰·Mac 채널 입력칸의 내 봇 칩이 여는 칸과 같은 칸). options 가 없으면 지금 값만 읽어요.
      // 폰은 모델·추론 강도 글자만 보낼 수 있고, 값이 맞는지·그 플랫폼이 이 Mac 에 연결됐는지는 Mac 이 다시 봐요(main.mjs roomBotOptions).
      case 'room.botOptions': {
        const roomId = roomArg(a.roomId);
        if (!isChatPlatform(a.ai)) throw refuse('bad_request', t('main.app.platformNameIsntValid'));
        const o = a.options;
        if (o !== undefined && o !== null && (typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some((k) => !['model', 'effort'].includes(k) || typeof o[k] !== 'string' || o[k].length > 160))) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        if (!d.roomBotOptions) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = await d.roomBotOptions(roomId, a.ai, o || null);
        return { model: str(r?.model, 160), effort: str(r?.effort, 20) };
      }
      // 작업 공간의 모델·추론 강도·승인 방식(폰 작업 공간 입력칸의 칩 시트, Mac 작업 공간 입력칸 AiMeter 와 같은 칸 { roomId }, 2026-12-16 소유자).
      // ai 는 폰이 보는 작업 공간 플랫폼이에요. 값·연결 여부는 Mac 이 다시 봐요(#optionsArg, main.mjs wsOptions).
      case 'ws.options': {
        const roomId = roomArg(a.roomId);
        if (!isChatPlatform(a.ai)) throw refuse('bad_request', t('main.app.platformNameIsntValid'));
        const o = this.#optionsArg(a);
        if (!d.wsOptions) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        if (from) this.wsAware.add(from);
        const r = await d.wsOptions(roomId, a.ai, o, a.confirm === true);
        return { model: str(r?.model, 160), effort: str(r?.effort, 20), ...usualOf(r), ...this.#modeOf(r) };
      }
      // 에이전트 작업의 모델·추론 강도·승인 방식(폰 작업 화면 입력칸 아래 칩, Mac 작업 화면 AiMeter 와 같은 칸). options 가 없으면 지금 값만 읽어요.
      // 값이 맞는지는 Mac 이 다시 봐요(#optionsArg, main.mjs soloOptions).
      case 'solo.options': {
        const key = soloKeyArg(a.key);
        const o = this.#optionsArg(a);
        if (!d.soloOptions) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = await d.soloOptions(key, o, a.confirm === true);
        const facts = d.soloFacts?.(key) || null; // 작업 정보의 되풀이·기록 길이(새 칸, 옛 폰은 읽지 않음)
        return { model: str(r?.model, 160), effort: str(r?.effort, 20), ...usualOf(r), ...this.#modeOf(r), ...slimFacts(facts) };
      }
      // 폰 입력칸의 "/" 목록: 그 자리의 Mac 입력칸과 같은 목록(main.mjs remoteCommands). 읽지 못했으면 null(빈 목록과 달라 폰이 다음에 다시 물음)
      case 'ai.commands': {
        const place = commandsPlace(a);
        if (!d.commands) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const items = await d.commands(place);
        return { items: Array.isArray(items) ? slimCommands(items) : null };
      }
      // 폰 입력칸의 @파일 찾기: 그 자리의 Mac 입력칸과 같은 찾기(main.mjs remoteMentions). 연결한 폴더는 상대 경로, 채널에 더한 폴더는 그 폴더의 경로까지
      case 'ai.mentions': {
        const place = commandsPlace(a);
        if (place.botId || (a.query !== undefined && typeof a.query !== 'string')) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        if (!d.mentions) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const items = await d.mentions(place, a.query || '');
        return { items: (Array.isArray(items) ? items : []).filter((i) => typeof i?.path === 'string' && i.path.length <= 1000).slice(0, MENTIONS_MAX).map((i) => ({ path: i.path, dir: !!i.dir })) };
      }
      // AI에게 묻기(폰, docs/remote-ai.md): 화면의 묻기와 같은 길(main.mjs startAsk). 폰이 보낸 값은 askRequest 가 질문·워크스페이스·앞선 쌍·보고 있는 채널(context)만 남기고 걸러요
      // (앞선 카드(prior)·방·글 번호·발췌·한도는 폰이 정하지 못함. 보는 채널도 묻기 세션이 참여 여부를 다시 확인해요). 켜짐·처음 안내 확인·에이전트·동시 2개는 Mac 이 다시 봐요. 답은 이 요청을 보낸 폰 하나에만 이벤트(ask)로 가요.
      case 'ask.status': {
        const st = (await d.askStatus()) || {};
        const ag = st.agent && typeof st.agent === 'object' ? { id: str(st.agent.id, 40), name: str(st.agent.name, 60), maker: str(st.agent.maker, 40), via: str(st.agent.via, 10) } : null;
        // ready: 이 에이전트로 지금 물을 수 있는지. 모르는 값은 ACP 에이전트면 확인 필요('check')로, 아니면 'ok' 로 봐요. 칸이 없는 옛 Mac 은 'ok'(옛 Mac 에는 ACP 묻기가 없었음).
        const ready = ['ok', 'check', 'blocked'].includes(st.ready) ? st.ready : ag?.via === 'acp' ? 'check' : 'ok';
        // assist: 도구를 쓰는지. 폰의 안내가 보내는 자료를 여기에 맞춰요(칸이 없으면 넓게 알림).
        // noticeKey: 처음 안내를 아직 안 봤을 때만. 폰이 아는 안내와 같은 판이면 폰에서 같은 안내를 보여 주고 ask.notice 로 저장해요(이 칸이 없는 옛 Mac 이면 Mac 에서 봐야 함).
        return { enabled: st.enabled !== false, connected: st.connected === true, noticed: !!st.noticed, agent: ag, ready, reason: str(st.reason, 200), ...(typeof st.assist === 'boolean' ? { assist: st.assist } : {}), ...(!st.noticed && st.noticeKey ? { noticeKey: str(st.noticeKey, 60) } : {}) };
      }
      // 폰에서 처음 안내를 읽고 [물어보기]를 누름: Mac 화면에서 누른 것과 같은 칸에 저장해요. 지금 에이전트·안내 판과 다른 값이면 저장하지 않아요(다른 안내를 본 것).
      case 'ask.notice': {
        if (!from) throw refuse('bad_request', t('main.remoteAi.cantTellWhichPhone'));
        if (typeof a.key !== 'string' || !a.key || a.key.length > 60) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        if (!d.askNotice) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        if (await d.askNotice(a.key) !== true) throw refuse('notice', t('main.askRun.readFirstTimeNotice'));
        return { noticed: true };
      }
      case 'ask.start': {
        if (!from) throw refuse('bad_request', t('main.remoteAi.cantTellWhichPhone'));
        let req;
        try { req = askRequest({ ...a, prior: undefined }); } catch (e) { throw refuse('bad_request', String(e?.message || t('main.ipcGuard.checkWhatWantAsk'))); }
        let started;
        try {
          started = await d.askStart(req, (payload) => { if (this.prefs().remoteAi) { const out = slimAsk(payload); if (out) this.event(from, 'ask', out); } }, from);
        } catch (e) {
          if (ASK_CODES.has(e?.code)) throw refuse(e.code, String(e.message || '').slice(0, 300));
          throw refuse('failed', t('main.remoteAi.couldntAsk'));
        }
        return { id: str(started?.id, 64), agent: started?.agent ? { id: str(started.agent.id, 40), name: str(started.agent.name, 60), maker: str(started.agent.maker, 40) } : null };
      }
      case 'ask.stop': return { stopped: !!from && !!(await d.askStop(a.id, from)) };
      case 'ask.find': {
        if (!from) throw refuse('bad_request', t('main.remoteAi.cantTellWhichPhone'));
        const q = typeof a.query === 'string' ? a.query.trim() : '';
        // filter: 홈 찾기의 거르기 칩(Mac ⌘K 와 같은 보낸 사람·기간·종류). 값은 Mac 이 다시 걸러요(searchIndex.mjs searchFilter). 칩만 고르면 찾는 말이 없어도 찾아요.
        const filter = askFindFilter(a.filter);
        if ((!q && !filter) || q.length > 200) throw refuse('bad_request', t('main.remoteAi.searchTextIsntValid'));
        if (a.spaceId !== undefined && a.spaceId !== null && (!Number.isSafeInteger(a.spaceId) || a.spaceId <= 0)) throw refuse('bad_request', t('main.remoteAi.workspaceNumberIsntValid'));
        const hits = (await d.askFind(q, a.spaceId ?? null, filter)) || [];
        return { hits: hits.map(slimHit).filter(Boolean).slice(0, ASK_FIND_MAX) };
      }
      case 'unwatch': {
        const scope = a.scope?.kind === 'room' ? roomArg(a.scope.roomId) : soloKeyArg(a.scope?.key);
        this.watchers.get(keyOf(scope))?.delete(from);
        return { ok: true };
      }
      // 도구 결과 이미지(참조로만, Mac 이 줄여서 줌). 기본은 작은 그림 한 조각(원격 한 번에 실을 수 있는 크기).
      // size: 'full' 이면 크게 볼 선명한 그림을 part 번째 조각으로(remoteImage.mjs 의 fullPart, 폰이 차례로 받아 이어 붙임).
      case 'ai.image': {
        if (typeof a.ref !== 'string' || !IMAGE_REF.test(a.ref)) throw refuse('bad_request', t('main.remoteAi.imageReferenceIsntValid'));
        return imageAnswer(a, () => d.aiImageThumb(a.ref), () => d.aiImageFull(a.ref));
      }
      // 내가 그 말에 붙여 보낸 사진(sentImages.mjs): 범위(key·roomId 하나)·그 말의 번호·몇 번째 파일인지. 답은 ai.image 와 같은 모양.
      case 'ai.sent': {
        if ((a.key === undefined) === (a.roomId === undefined)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        const scope = a.key !== undefined ? soloKeyArg(a.key) : roomArg(a.roomId);
        if (typeof a.entryId !== 'string' || !ENTRY_ID.test(a.entryId) || !Number.isSafeInteger(a.i) || a.i < 0 || a.i >= 20) throw refuse('bad_request', t('main.remoteAi.imageReferenceIsntValid'));
        if (!d.sentThumb) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        return imageAnswer(a, () => d.sentThumb(scope, a.entryId, a.i), () => d.sentFull(scope, a.entryId, a.i));
      }
      // 내가 그 말에 붙여 보낸 동영상(sentImages.mjs): 첫 장면과 길이(ai.sentLook → { look: { p, s } | null }), 트는 내용(ai.sentVideo, REMOTE_FILE_PART 바이트씩 part 번째 조각).
      // 옛 폰은 film 표시를 몰라 청하지 않아요.
      case 'ai.sentLook':
      case 'ai.sentVideo': {
        if ((a.key === undefined) === (a.roomId === undefined)) throw refuse('bad_request', t('main.remoteAi.couldntProcessRequest'));
        const scope = a.key !== undefined ? soloKeyArg(a.key) : roomArg(a.roomId);
        if (typeof a.entryId !== 'string' || !ENTRY_ID.test(a.entryId) || !Number.isSafeInteger(a.i) || a.i < 0 || a.i >= 20) throw refuse('bad_request', t('main.remoteAi.imageReferenceIsntValid'));
        if (!d.sentLook || !d.sentVideo) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        if (op === 'ai.sentLook') {
          const look = await d.sentLook(scope, a.entryId, a.i);
          return { look: look?.p ? { p: look.p, ...(Number.isFinite(look.s) ? { s: look.s } : {}) } : null };
        }
        if (!Number.isSafeInteger(a.part) || a.part < 0 || a.part >= SENT_VIDEO_PARTS_MAX) throw refuse('bad_request', t('main.remoteAi.imagePieceNumberIsnt'));
        const piece = await d.sentVideo(scope, a.entryId, a.i, a.part);
        if (!piece) throw refuse('bad_request', t('main.remoteAi.imagePieceNumberIsnt'));
        return piece;
      }
      // 서비스 봇 화면(remoteSvc.mjs): 보기·글 보내기·[지금 하기]·멈추기·자동 실행의 자료를 보내지 않기·"확인할 것"에 답하기만. 만들기·연결·설정·승인 방식·기억을 바꾸는 요청은 없어요.
      // 화면을 연 폰에만 바뀜 이벤트(svcBots)를 보내요.
      case 'svcBots.list':
      case 'svcBots.open':
      case 'svcBots.todo':
      case 'svcBots.ask':
      case 'svcBots.runNow':
      case 'svcBots.noSend':
      case 'svcBots.cancel': {
        if (!d.svc) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        if (from) this.svcWatch.set(from, this.now() + WATCH_MS);
        if (op === 'svcBots.list') return d.svc.list();
        const botId = svcNo(a.botId);
        if (op === 'svcBots.open' || op === 'svcBots.todo') {
          const r = await (op === 'svcBots.todo' ? d.svc.todo(botId, svcNo(a.from + 1) - 1) : d.svc.open(botId, a.before === undefined || a.before === null ? null : svcNo(a.before)));
          return r.todo && !this.prefs().remoteApprovals ? { ...r, todo: { ...r.todo, answers: false } } : r; // answers: false 면 폰은 무시와 다시 보내기만
        }
        if (op === 'svcBots.cancel') return d.svc.cancel(botId, svcNo(a.runId));
        if (op === 'svcBots.noSend') return d.svc.noSend(botId, String(a.provider || ''), a.roomId === null ? null : svcNo(a.roomId));
        const askId = svcAskId(a.askId);
        return op === 'svcBots.ask' ? d.svc.ask(botId, textArg(a.text), askId) : d.svc.runNow(botId, askId);
      }
      // "확인할 것"에 답하기: 무시·다시 보내기 말고는 승인이라 "폰에서도 승인 받기"를 따라요. 본 글의 표시(mark)가 지금과 다르면 Mac 화면과 같이 받지 않아요
      case 'svcBots.extAct':
      case 'svcBots.retry':
      case 'svcBots.memoryOk': {
        if (!d.svc) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        if (op !== 'svcBots.memoryOk') svcAskId(a.id);
        if (op === 'svcBots.retry') return d.svc.retry(svcNo(a.botId), a.id);
        if (op === 'svcBots.extAct' && a.action === 'ignore') { await d.svc.extAct(a.id, 'ignore', ''); return { ok: true }; }
        if ((op === 'svcBots.extAct' && a.action !== 'once') || typeof a.mark !== 'string' || !a.mark) throw refuse('bad_request', t('main.ipc.answerIsntValid'));
        if (!this.prefs().remoteApprovals) throw refuse('approvals_off', t('main.remoteAi.phoneApprovalsTurnedOff'));
        if (op === 'svcBots.memoryOk') return d.svc.memoryOk(svcNo(a.botId), a.mark);
        await d.svc.extAct(a.id, 'once', a.mark);
        return { ok: true };
      }
      case 'svcBots.runLog': return this.runLogPart(a);
      // 기억 정리 [되돌리기](PR 13, 폰 봇 자세히): 봇 폴더는 실행 Mac 에만 있어요. 이 Mac 이 실행 Mac 이 아니면 not_host(폰이 다른 켜진 Mac 에 물음).
      case 'svcBots.revertUpkeep': {
        for (const k of ['botId', 'runId']) if (!Number.isSafeInteger(a[k]) || a[k] <= 0) throw refuse('bad_request', t('main.remoteAi.runNumberIsntValid'));
        if (a.force !== undefined && typeof a.force !== 'boolean') throw refuse('bad_request', t('main.remoteAi.undoValueIsntValid'));
        return this.deps.svcRevertUpkeep(a.botId, a.runId, a.force === true);
      }
      case 'approval.list': return { items: (d.approvalItems() || []).map((item) => this.approvalView(item)) };
      case 'approval.respond': return this.respond(a.id, a.answer, { parts: a.shows === 'parts' });
      // 도구 화면(remoteTools.mjs): 화면을 연 폰에만 바뀜 이벤트(tools)를 보내요
      case 'tools.catalog': case 'tools.search': case 'tools.logos': case 'tools.detail': case 'tools.mine': case 'tools.add': case 'tools.found': case 'tools.import':
      case 'tools.foundHide': case 'tools.setOn': case 'tools.remove': case 'tools.update': case 'tools.retry': case 'tools.setFields': case 'tools.login': case 'tools.logout': {
        const what = op.slice(6);
        if (!d.tools?.has(what)) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        if (from) this.toolWatch.set(from, this.now() + WATCH_MS);
        return d.tools.run(what, a);
      }
      default: throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
    }
  }

  /**
   * 서비스 봇 실행 기록 한 쪽(폰의 실행 시트 [단계 기록 보기]). 기록은 실행한 Mac 의 runs/<실행>.bin 에만 있어요(이 Mac 의 기록 열쇠로 잠금).
   * 이 Mac 에 기록이 없고 이 Mac 이 그 봇의 실행 Mac 도 아니면 not_host 로 거절해요(폰이 다른 켜진 Mac 에 물어요).
   * → part 0: { log: { steps, state·시각·플랫폼…, textLength, cut }, parts }, part n(1~): { text, part, parts }
   */
  async runLogPart(a) {
    for (const k of ['botId', 'runId']) if (!Number.isSafeInteger(a[k]) || a[k] <= 0) throw refuse('bad_request', t('main.remoteAi.runNumberIsntValid'));
    const part = a.part === undefined ? 0 : a.part;
    if (!Number.isSafeInteger(part) || part < 0) throw refuse('bad_request', t('main.remoteAi.recordPageNumberIsnt'));
    const { host, log } = (await this.deps.svcRunLog(a.botId, a.runId)) || {};
    if (!log) {
      if (!host) throw refuse('not_host', t('main.remoteAi.macIsntOneRan'));
      return { log: null, parts: 0 };
    }
    const full = String(log.text || '');
    const text = full.slice(0, RUN_LOG_TEXT_MAX);
    const parts = 1 + Math.ceil(text.length / RUN_LOG_PART);
    if (part >= parts) throw refuse('bad_request', t('main.remoteAi.recordPageNumberIsnt'));
    if (part > 0) return { text: text.slice((part - 1) * RUN_LOG_PART, part * RUN_LOG_PART), part, parts };
    // 걸음은 '@이름' 코드로 남아요(serviceBots/runner.mjs). 폰은 stepCodes 를 보는 사람 언어로 그려요. steps 는 같은 걸음을 이 Mac 의 언어로 그린 글(저장하지 않음)이에요.
    const stepCodes = (Array.isArray(log.steps) ? log.steps : []).slice(0, RUN_LOG_STEPS).map((s) => str(String(s ?? ''), 300));
    const steps = stepCodes.map((step) => str(t('notes.svc.step', { step }), 300));
    return {
      log: {
        runId: a.runId, botId: a.botId, kind: str(log.kind, 20), mode: str(log.mode, 20), platform: str(log.platform, 40), result: str(log.result, 20),
        startedAt: str(log.startedAt, 40) || null, endedAt: str(log.endedAt, 40) || null, steps, stepCodes, ...(log.steps?.length > RUN_LOG_STEPS ? { stepsCut: log.steps.length - RUN_LOG_STEPS } : {}),
        error: str(log.error, 300), note: str(log.note, 2000), branch: str(log.branch, 200),
        ...(log.pr && typeof log.pr === 'object' ? { pr: { url: str(log.pr.url, 500), number: Number(log.pr.number) || 0 } } : {}),
        textLength: text.length, ...(full.length > text.length ? { cut: true } : {}),
      },
      parts,
    };
  }

  // 범위를 보기 시작함: 지금 진행(조각 전체)·활동·이번 실행에서 주고받은 줄(홈 대화)을 돌려줍니다. 이후의 바뀐 조각은 이벤트로 옵니다.
  async watchView(from, scope) {
    this.watch(from, scope);
    this.flush(scope);
    const snap = (await this.deps.liveSnapshot(scope)) || {};
    const live = snap.live ? liveView({ ...snap.live, parts: (snap.live.parts || []).map((p) => withPhonePath(p, this.dirs(scope))) }) : null;
    // 같은 답에 진행(live)과 최근 줄이 함께 실리므로 진행이 쓴 바이트만큼 뺀 몫 안에서 조각을 얹습니다.
    const recent = typeof scope === 'string' && this.deps.soloRecent ? slimPage(this.placed(scope, ((await this.deps.soloRecent(scope)) || []).slice(-LOG_PAGE)), { room: PAGE_BYTES - (live ? jsonBytes(live) : 0) - 2048 }) : undefined;
    // 범위 상태(작업판·한도 기다림): 진행이 없어도(차례가 끝나도) 도는 백그라운드 작업과 기다림을 처음부터 보이게. 옛 폰은 모르는 칸이라 무시해요.
    const extra = slimExtra(snap.extra);
    return { scope: scopeOf(scope), live, ...queueView(snap.queue), activity: this.deps.activity(scope) || null, ...(this.deps.asks ? { asked: this.deps.asks.list(scope).slice(-ASKED_MAX) } : {}), ...(recent ? { recent } : {}), ...(Object.keys(extra).length ? { extra } : {}) };
  }

  // ---------- 승인

  /** 폰에서 답할 수 있는 요청인지와 그 까닭(답할 수 없을 때). */
  respondable(item) {
    if (!this.prefs().remoteApprovals) return 'off';
    if (item.form) return item.url ? 'link' : 'form'; // 주소는 Mac 의 브라우저에서 열어요
    if (item.kind === 'svcPermission') return 'settings'; // 봇의 승인 방식을 넓히는 일은 허용하면 이 Mac 이 기억하는 보안 설정이라 Mac 에서만
    if (item.kind === 'svcSettings') return 'settings'; // 봇 설정 확인은 전문을 글자 그대로 보고 답해야 해서 Mac 에서만(이 종류를 모르는 옛 폰도 승인할 수 없게)
    if (item.onceMissing) return 'always'; // 폰은 한 번만 승인해요. 계속 허락만 되는 요청은 Mac 에서 범위를 보고 정해요
    if (item.blank) return 'blank'; // 무엇을 하는지 알려 주지 않은 요청은 어디서도 승인할 수 없어요(폰의 거절만 받음)
    if (item.truncated || String(item.detail ?? '').length > DETAIL_MAX || item.said?.cut || String(item.said?.text ?? '').length > SAID_MAX) return 'long';
    return '';
  }

  /** 승인 요청을 폰에 보일 모양으로. 폰 승인이 꺼져 있으면 무엇을 하는지는 싣지 않습니다(Mac 에서 확인). */
  approvalView(item) {
    const why = this.respondable(item);
    const base = {
      id: item.id, scope: scopeOf(item.roomId), roomTitle: str(item.roomTitle, 200), ai: str(item.ai, 20), tool: str(item.tool, 200),
      // svcRun(서비스 봇 PC 작업 확인)은 폰이 아는 도구 승인 모양(once·deny)으로 보내고, 어느 봇·실행인지는 svcBot 에 실어요.
      // pcWork: PC 작업 확인(봇이 쓴 할 일·답을 폰이 글로 그림), 아니면 그 실행의 도구 승인. 폰의 "내 확인 필요" 한 목록이 써요(설계안 7.8).
      kind: item.choice ? 'choice' : item.form ? 'form' : item.kind === 'plan' ? 'plan' : item.kind === 'flowForeign' ? item.kind : 'tool',
      ...(item.svcBot ? { svcBot: { botId: item.svcBot.botId, botName: str(item.svcBot.botName, 60), runId: item.svcBot.runId, ...(item.kind === 'svcRun' ? { pcWork: true } : {}), ...(item.kind === 'svcPermission' ? { permission: true } : {}), ...(item.kind === 'svcSettings' ? { settings: true, first: item.settingsCheck !== 'changed' } : {}), ...(item.kind === 'svcReply' ? { reply: str(item.svcBot.waitId, 40) || 'other' } : {}), ...(item.kind === 'svcPush' ? { push: true } : {}), ...(item.kind === 'svcGitConfig' ? { gitConfig: true } : {}), ...(item.kind === 'svcCodexConfig' ? { codexConfig: true } : {}), ...(item.svcBot.where ? { where: str(item.svcBot.where, 200) } : {}) } } : {}),
      // 기한은 없어요(main.mjs askApproval): expiresAt·waitMin 을 싣지 않아 폰은 남은 시간을 보이지 않아요(옛 Mac 이 보낸 값만 보임).
      // createdAt: 요청이 생긴 시각(폰의 "내 확인 필요" 카드가 "3분 전"으로 보임, 목업 31). 옛 Mac 은 싣지 않아 폰은 시각을 비워요.
      ...(typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt)) ? { createdAt: item.createdAt } : {}),
      canRespond: !why, ...(why ? { macOnly: why } : {}),
      // 방 종류(true 면 다이렉트 메시지). 폰의 방 목록에 없는 방도 채널로 잘못 부르지 않게(boolean 일 때만, 모르면 싣지 않음)
      ...(typeof item.dm === 'boolean' ? { dm: item.dm } : {}),
      // 할 일의 종류(Codex·ACP 에이전트의 승인은 도구 이름 대신 이것으로 명령·파일을 알림). 폰이 제목을 "명령을 실행하려고 해요"처럼 고릅니다.
      ...(item.kind === 'command' || item.kind === 'file' ? { act: item.kind } : {}), ...(item.change ? { change: item.change } : {}),
    };
    if (why === 'off') return base;
    if (item.choice) return { ...base, questions: (item.questions || []).map((q) => ({ id: q.id, header: q.header, question: q.question, multi: !!q.multi, ...(q.own === false ? { own: false } : {}), options: (q.options || []).map((o) => ({ label: o.label, description: o.description, ...(o.preview ? { preview: str(o.preview, 2000) } : {}) })) })) };
    const detail = String(item.detail ?? '');
    // 칸(parts)을 모르는 옛 폰은 글에서 "옵션: {" 를 찾아 실행 조건으로 읽어요. 명령 글에 든 가짜 표식을 그렇게 읽지 않게 표식만 빈칸으로 어긋내요(칸은 받은 그대로)
    const command = typeof item.parts?.command === 'string' ? item.parts.command : '';
    const safe = command && detail.startsWith(command) ? command.replace(/(\n\n(?:옵션|Options):) (?=\{)/g, '$1  ') + detail.slice(command.length) : detail; // hangul-ok: the marker old phones look for
    return {
      ...base, summary: str(item.summary, 300), detail: safe.slice(0, DETAIL_MAX), ...(item.parts ? { parts: item.parts } : {}), ...(item.unseen ? { unseen: true } : {}), lines: item.lines || 0, ...(item.headLines === 2 ? { headLines: 2 } : {}), diff: !!item.diff,
      ...(item.server ? { server: str(item.server, 200) } : {}), ...(item.cwd ? { cwd: str(item.cwd, 2000) } : {}), ...(item.outside ? { outside: true } : {}),
      ...(item.reason ? { reason: str(item.reason, 2000) } : {}), context: item.context || { kind: 'chat' },
      // 봇 확인은 앱이 붙인 까닭(why)과 에이전트가 적은 까닭(agentReason)을 나눠 보여요(Mac 승인 창과 같음). reason 은 둘을 이은 글(옛 폰)
      ...(item.svcBot && item.why ? { why: str(item.why, 2000) } : {}), ...(item.svcBot && item.agentReason ? { agentReason: str(item.agentReason, 2000) } : {}),
      ...(item.svcBot && item.said ? { said: { who: str(item.said.who, 80), text: item.said.text.length > SAID_MAX ? `${item.said.text.slice(0, SAID_MAX)}…` : item.said.text } } : {}), // 부른 사람이 쓴 글 그대로
      ...(item.kind === 'plan' ? { planChoices: (item.planChoices || [['plan-default'], ['plan-acceptEdits']]).map((c) => ({ value: c[0], label: c[1] || '', description: c[2] || '' })) } : {}),
      ...(item.form ? { title: str(item.title || item.message, 300) } : {}),
      ...(item.flow ? { flow: { title: str(item.flow.title, 200), platform: str(item.flow.platform, 40), askMode: str(item.flow.askMode, 40), foreign: item.flow.foreign === 'external' ? 'external' : 'members', ...(item.flow.handoff ? { handoff: true } : {}) } } : {}),
    };
  }

  /** main.mjs 의 승인 대기 목록이 바뀜(새 요청 pending=true, 끝남 pending=false). 폰들에 알립니다. */
  approval(item, pending, how = 'user') {
    if (!this.prefs().remoteAi || !item) return;
    if (pending) this.event(null, 'approval', { approval: this.approvalView(item) });
    else this.event(null, 'approval_closed', { id: item.id, reason: how === 'abort' ? 'abort' : 'answered', ...(how === 'feedback' ? { said: true } : {}) }); // said: 입력칸에서 보낸 말로 닫힘(그 말을 보낸 폰은 알리지 않음)
  }

  // parts: 답한 폰이 요청을 칸으로 나눠 모두 그리는지(답의 shows:'parts'). 이 표시가 없는 옛 폰(v1.0.97 까지)의 승인은 그 폰 카드에 다 보이는 요청만 받아요.
  async respond(rawId, answer, { parts = false } = {}) {
    if (!Number.isSafeInteger(rawId) || rawId < 0) throw refuse('bad_request', t('main.remoteAi.requestNumberIsntValid'));
    if (!this.prefs().remoteApprovals) throw refuse('approvals_off', t('main.remoteAi.phoneApprovalsTurnedOff'));
    const item = this.deps.approvalItem(rawId);
    if (!item) throw refuse('answered', t('main.remoteAi.approvalRequestHasAlready'));
    const why = this.respondable(item);
    if (why && !(why === 'blank' && answer === 'deny')) throw refuse('mac_only', t('main.remoteAi.requestMustAnsweredMac'));
    let value;
    if (item.choice) {
      // 되묻는 선택지: 물어본 질문의 id 에 대한 글자만(없으면 닫기)
      const asked = new Map((item.questions || []).map((q) => [q.id, q]));
      const picked = answer && typeof answer === 'object' && !Array.isArray(answer) ? Object.entries(answer).filter(([k, v]) => asked.has(k) && typeof v === 'string' && v.trim()).map(([k, v]) => [k, answerText(asked.get(k), v)]) : [];
      // 직접 쓴 답을 받지 못하는 질문(own: false)인데 입력칸이 있는 옛 폰이 쓴 글을 보내면, 카드를 둔 채 알려요(버리고 건너뛴 것으로 하지 않게)
      if (picked.some(([k, v]) => { const q = asked.get(k); return q.own === false && !pickedLabels(q, v); })) throw refuse('bad_request', t('main.remoteAi.choiceOnlyListed'));
      value = picked.length ? Object.fromEntries(picked) : null;
    } else if (item.kind === 'flowForeign') {
      // 남의 글 확인 카드(3a-2): [묻지 않고 실행](once)·[묻고 실행](ask)·[취소](deny). Mac 과 같은 답만.
      if (!['once', 'ask', 'deny'].includes(answer)) throw refuse('bad_request', t('main.remoteAi.confirmationAnswerIsntValid'));
      value = answer;
    } else if (item.kind === 'plan') {
      if (answer !== 'deny' && !String(answer).startsWith('plan-')) throw refuse('bad_request', t('main.remoteAi.planApprovalAnswerIsnt'));
      if (!planAnswer(item, answer)) { this.approval(item, true); throw refuse('changed', t('main.app.planChanged')); } // 카드가 바뀌는 순간 누름: 새 카드를 다시 보내요
      value = answer;
    } else {
      if (answer === 'room' || (typeof answer === 'string' && answer.startsWith('rule'))) throw refuse('mac_only', t('main.remoteAi.onlyChooseAlwaysAllow'));
      if (!['once', 'deny'].includes(answer)) throw refuse('bad_request', t('main.remoteAi.approvalAnswerIsntValid'));
      if (answer === 'once' && !parts && !oldPhoneShows(item)) throw refuse('mac_only', t('main.remoteAi.phoneCantShowRequest'));
      value = answer;
    }
    if (!(await this.deps.respondApproval(rawId, value))) throw refuse('answered', t('main.remoteAi.approvalRequestHasAlready'));
    this.log.info('remote', `폰에서 승인 요청에 답했어요(${item.choice ? 'choice' : value === 'deny' ? 'deny' : 'allow'})`); // hangul-ok: log
    return { answered: true };
  }

  /** 작업 목록이 바뀜(새 답변·읽음·이름 등): 폰들이 목록을 다시 받게 알려요(1초 안의 여러 번은 한 번으로). 폰의 새 답변 점도 함께 맞춰져요. */
  soloChanged() {
    if (!this.prefs().remoteAi || this.soloTimer) return;
    this.soloTimer = this.timers.set(() => { this.soloTimer = null; this.event(null, 'solo', {}); }, 1000);
  }

  /**
   * 서비스 봇이 바뀜: 그 화면을 연 폰에만, 1초 안의 여러 번은 한 번으로. 도는 일(active)은 함께 싣고,
   * 걸음만 바뀌었으면 changed 없이 보내 폰이 목록을 다시 받지 않게 해요. data: 서버가 봇·실행이 바뀌었다고 알림
   */
  svcChanged({ data = false } = {}) {
    const svc = this.deps.svc;
    if (!svc || !this.prefs().remoteAi) return;
    if (data) this.svcDirty = true;
    if (this.svcTimer) return;
    const now = this.now();
    for (const [sid, until] of this.svcWatch) if (until < now) this.svcWatch.delete(sid);
    if (!this.svcWatch.size) return;
    this.svcTimer = this.timers.set(() => {
      this.svcTimer = null;
      const active = svc.active();
      const runs = active.map((x) => `${x.runId}:${x.state}`).join();
      const changed = this.svcDirty || runs !== this.svcRuns;
      this.svcRuns = runs;
      this.svcDirty = false;
      for (const sid of this.svcWatch.keys()) this.event(sid, 'svcBots', { active, ...(changed ? { changed: true } : {}) });
    }, 1000);
  }

  /** 도구가 바뀜(추가·켜기·로그인 끝남): 도구 화면을 연 폰에만 내 도구를 통째로 보내요 */
  toolsChanged(mine) {
    if (!this.deps.tools || !this.prefs().remoteAi) return;
    const now = this.now();
    for (const [sid, until] of this.toolWatch) if (until < now) this.toolWatch.delete(sid);
    if (!this.toolWatch.size) return;
    const view = this.deps.tools.mineView(mine);
    for (const sid of this.toolWatch.keys()) this.event(sid, 'tools', { mine: view });
  }

  /** 설정이 바뀜: 폰들에 알리고, 폰 승인 스위치가 바뀌었으면 대기 중인 요청을 새 모양으로 다시 보냅니다. */
  settingsChanged() {
    const p = this.prefs();
    const before = this.lastPrefs;
    this.lastPrefs = p;
    if (before && before.remoteAi === p.remoteAi && before.remoteApprovals === p.remoteApprovals) return;
    this.event(null, 'settings', p);
    if (!p.remoteAi) { this.watchers.clear(); this.svcWatch.clear(); this.toolWatch.clear(); this.deps.askAbort?.(); return; }
    if (!before || before.remoteApprovals !== p.remoteApprovals) for (const item of this.deps.approvalItems() || []) this.approval(item, true);
  }

  /** 그 범위의 작업 폴더들을 읽는 함수(변경 사항의 폴더와 같은 차례). 고친 파일이 있을 때 한 번만 읽어요. 못 읽으면 빈 것 = 폰은 이름만 앎 */
  dirs(scope) {
    let list = null;
    return () => { if (!list) { try { list = (this.deps.workDirs?.(scope) || []).filter(Boolean); } catch { list = []; } } return list; };
  }

  /** 기록 줄들의 고친 파일에 폴더 안 자리를 붙임 */
  placed(scope, entries) {
    const dirs = this.dirs(scope);
    return Array.isArray(entries) ? entries.map((e) => entryPhonePaths(e, dirs)) : entries;
  }

  // ---------- 진행(조정부의 이벤트)

  /** 조정부의 live 이벤트(aiLive.mjs 의 payload): 보는 폰이 있으면 폰용으로 줄여 묶어 보냅니다. */
  live(scope, payload) {
    if (!payload || !this.prefs().remoteAi || !this.watching(scope).length) return;
    // 범위 상태가 바뀜(작업판·한도 기다림): 새 이벤트 extra(바꿔 끼움). 옛 폰은 EVENTS 로 걸러 받지 않아요.
    if (payload.extra && typeof payload.extra === 'object' && !payload.streamId) { this.toWatchers(scope, 'extra', { extra: slimExtra(payload.extra) }); return; }
    // 대기 요청이 바뀜: 수와 첫 요청을 지금 끼워 넣을 수 있는지(새 이벤트 queue, 옛 폰은 EVENTS 로 걸러 받지 않고 watch 때의 수만 써요)
    if (Array.isArray(payload.queue) && !payload.streamId) { this.toWatchers(scope, 'queue', queueView(payload.queue)); return; }
    let item = null;
    if (payload.begin || payload.end) this.forgetThoughts(scope);
    if (payload.begin) item = { streamId: payload.streamId, begin: true, kind: str(payload.kind, 20), ...(payload.auto === true ? { auto: true } : {}) };
    else if (payload.end) item = { streamId: payload.streamId, end: true };
    else if (Array.isArray(payload.changes)) {
      const changes = payload.changes.map((c) => slimChange(c?.part?.kind === 'diff' ? { ...c, part: withPhonePath(c.part, this.dirs(scope)) } : c, this.thought(scope, payload.streamId, c))).filter(Boolean);
      if (changes.length) item = { streamId: payload.streamId, changes };
    }
    if (!item) return;
    const k = keyOf(scope);
    let b = this.buf.get(k);
    if (!b) this.buf.set(k, (b = { scope, items: [], timer: null }));
    mergeItem(b.items, item);
    if (item.end) this.flush(scope);
    else if (!b.timer) b.timer = this.timers.set(() => this.flush(scope), this.flushMs);
  }

  // 생각 조각의 글을 (범위·진행·조각 번호)마다 이어 붙여 둡니다: 제목만 계산하려고 쓰고 폰에는 보내지 않아요. 진행이 시작하거나 끝나면 비웁니다.
  thought(scope, streamId, change) {
    if (change?.part?.kind !== 'thinking') return '';
    const key = `${keyOf(scope)}|${streamId}|${change.id}`;
    if (!has(change, 'add')) return String(change.part.text ?? '') || this.thoughts.get(key) || ''; // 끝남·걸린 시간 같은 바뀜에는 글이 없어, 이어 붙여 둔 글에서

    const from = Number(change.from) || 0;
    const text = (from === 0 ? '' : (this.thoughts.get(key) || '').slice(0, from)) + String(change.add ?? '');
    this.thoughts.set(key, text.length > 200000 ? text.slice(-200000) : text);
    return this.thoughts.get(key);
  }

  forgetThoughts(scope) {
    const prefix = `${keyOf(scope)}|`;
    for (const k of this.thoughts.keys()) if (k.startsWith(prefix)) this.thoughts.delete(k);
  }

  /** 묶어 둔 스트리밍 조각을 지금 보냅니다. */
  flush(scope) {
    const k = keyOf(scope);
    const b = this.buf.get(k);
    if (!b) return;
    if (b.timer) this.timers.clear(b.timer);
    this.buf.delete(k);
    fitIO(b.items.flatMap((it) => it.changes || []), LIVE_IO_BUDGET); // 한 묶음의 명령 출력은 새 바뀜부터 자리만큼
    if (b.items.length) this.toWatchers(scope, 'stream', { items: b.items });
  }

  activity(scope, activity) {
    this.toWatchers(scope, 'activity', { activity: activity ? { label: str(activity.label, 200), progress: str(activity.progress, 200), ...(activity.why ? { why: str(activity.why, 40) } : {}), ...(activity.slotWait ? { slotWait: true } : {}) } : null });
  }

  /** 기록에 줄이 생김(답·오류·내 말): 진행이 끝난 뒤의 줄이 늦게 닿지 않게 묶어 둔 조각을 먼저 보냅니다. */
  entry(scope, entry) {
    if (!entry || !SHOWN.has(entry.type)) return;
    this.flush(scope);
    this.toWatchers(scope, 'entry', { entry: slimEntry(entryPhonePaths(entry, this.dirs(scope))) });
  }

  error(scope, message) {
    this.flush(scope);
    this.toWatchers(scope, 'error', { message: str(message, 500) });
  }
}

/** 폰에 보낼 흐름 작업 시작 줄의 재료(순수, core/flowStart.mjs flowStartRow 가 읽는 칸만, 3a-2). */
export function publicFlow(f) {
  const title = (t) => String(t || '').slice(0, 200);
  const num = (n) => (Number.isSafeInteger(n) && n > 0 ? n : null);
  // 단계 번호·결과 번호(3a-2 4차): 폰의 blocksStart 가 Mac 과 같은 판정(그 할 일의 것이거나 같은 단계의 것)을 하게. 옛 폰은 모르는 칸이라 무시해요.
  const sid = (v) => (typeof v === 'string' && v ? { stageId: v.slice(0, 64) } : {});
  const rid = (v) => (typeof v === 'string' && v ? { id: v.slice(0, 80) } : Number.isSafeInteger(v) ? { id: v } : {});
  return {
    auto: f?.auto === true,
    autoEdit: true, // 폰에서도 이 값을 바꿀 수 있는 Mac(ws.flowAuto). 이 칸이 없으면(옛 Mac) 폰은 스위치를 보이지 않아요
    ...(f?.autoIdle ? { autoIdle: true } : {}), // 켜도 스스로 제안하지 않는 채널(스위치를 보이지 않아요)
    incoming: (Array.isArray(f?.incoming) ? f.incoming : []).slice(0, 10).map((x) => ({ taskId: num(x.taskId), title: title(x.title), why: ['new', 'answers', 'resume'].includes(x.why) ? x.why : 'new', ...sid(x.stageId) })).filter((x) => x.taskId),
    ...(num(f?.byRepeats?.taskId) ? { byRepeats: { taskId: num(f.byRepeats.taskId), taskIds: (Array.isArray(f.byRepeats.taskIds) ? f.byRepeats.taskIds : [f.byRepeats.taskId]).map(num).filter(Boolean).slice(0, 20), n: num(f.byRepeats.n) || 0, title: title(f.byRepeats.title), ...sid(f.byRepeats.stageId) } } : {}),
    ...(f?.lineHeld?.length ? { lineHeld: f.lineHeld.slice(0, 30).map((x) => ({ taskId: num(x.taskId), why: String(x.why || '').slice(0, 20), title: title(x.title), ...sid(x.stageId) })).filter((x) => x.taskId) } : {}), // 앱을 다시 켠 뒤 혼자 시작하지 않은 할 일과 까닭
    ...(f?.noted?.length ? { noted: f.noted.map(num).filter(Boolean).slice(0, 30) } : {}), // 더한 지시가 남아 다시 [시작]하기를 기다리는 할 일
    ...(num(f?.notedTask?.taskId) ? { notedTask: { taskId: num(f.notedTask.taskId), title: title(f.notedTask.title), ...sid(f.notedTask.stageId) } } : {}), // 그 맨 앞의 것(시작 줄의 이름)
    confirming: num(f?.confirming), confirmingTitle: title(f?.confirmingTitle),
    ...(num(f?.queued?.taskId) ? { queued: { taskId: num(f.queued.taskId), title: title(f.queued.title), all: queuedStarts(f).slice(0, 30).map((x) => ({ taskId: num(x.taskId), title: title(x.title) })).filter((x) => x.taskId) } } : {}), // 앞 일이 끝나면 시작할 할 일(taskId·title 은 맨 앞, all 은 모두. 옛 폰은 모르는 칸이라 무시)
    running: f?.running?.kind === 'work' ? { kind: 'work', taskId: num(f.running.taskId) } : null, runningTitle: title(f?.runningTitle),
    results: (Array.isArray(f?.results) ? f.results : []).slice(0, 10).map((r) => ({ ...rid(r.id), taskId: num(r.taskId), title: title(r.title), outcome: r.outcome === 'done' ? 'done' : String(r.outcome || '').slice(0, 20), publishPending: !!r.publishPending, ...sid(r.stageId) })),
  };
}

// 홈 목록의 줄 → 폰용(채널에 묶인 것·보관한 것은 빼고, 세션 번호는 싣지 않음)
/** 폰에 보낼 작업 공간 정보(순수): 전체 경로는 빼고 폴더 이름·브랜치·플랫폼·크기·상태만. */
export function publicWorkspace(w) {
  if (!w || typeof w !== 'object') return { has: false, available: false, carry: false };
  const name = (p) => String(p || '').replace(/\/+$/, '').split('/').pop().slice(0, 120);
  const base = { has: !!w.has, available: w.available !== false, carry: !!w.carry, folderLabel: name(w.folder), busy: String(w.busy || '').slice(0, 200), ...(w.flow ? { flow: publicFlow(w.flow) } : {}) };
  if (!w.has) return base;
  // 작업 공간 플랫폼 고르기(4단계): 이 Mac 에서 연결한 대화용 플랫폼(이름·준비 여부·까닭). 이 칸이 없으면(옛 Mac) 폰은 고르기를 숨겨요.
  const platforms = Array.isArray(w.platforms) ? { platforms: w.platforms.filter((p) => isChatPlatform(p?.id)).slice(0, CHAT_PLATFORM_IDS.length).map((p) => ({ id: p.id, name: String(p.name || p.id).slice(0, 40), ok: !!p.ok, connected: p.connected !== false, available: !!p.available, login: ['needed', 'unknown'].includes(p.login) ? p.login : '', ...(p.why ? { why: String(p.why).slice(0, 200) } : {}) })), switchBusy: String(w.switchBusy || '').slice(0, 200) } : {};
  const kindOf = (k) => (k === 'external' ? 'external' : 'members');
  return { ...base, ...(['offered', 'running', 'failed', 'done'].includes(w.collaborationStart) ? { collaborationStart: w.collaborationStart } : {}), ...(w.sharedNotice ? { sharedNotice: kindOf(w.sharedNotice) } : {}), ...(w.memoryTaint ? { memoryTaint: kindOf(w.memoryTaint), ...(w.memoryMark ? { memoryMark: String(w.memoryMark).slice(0, 80) } : {}), ...(w.memoryAgain ? { memoryAgain: true } : {}) } : {}), mode: w.mode === 'worktree' ? 'worktree' : 'direct', branch: String(w.branch || '').slice(0, 120), platform: String(w.platform || '').slice(0, 40), state: String(w.state || 'idle').slice(0, 20),
    bytes: Number(w.bytes) || 0, ...(w.more ? { more: true } : {}), ...(w.sizing ? { sizing: true } : {}), hidden: (Array.isArray(w.hidden) ? w.hidden : []).slice(0, 5).map((h) => String(h).slice(0, 120)), missing: !!w.missing, linkChanged: !!w.linkChanged, ...(w.elsewhere ? { elsewhere: typeof w.elsewhere === 'string' ? w.elsewhere.slice(0, 60) : true } : {}), migrated: !!w.migrated, ...platforms };
}

/** 승인 방식 칩에 함께 보일 에이전트 모드(MA5b-23): 이름과 묻지 않게 하는 값인지만, 네 개까지 */
export function slimAgentModes(modes) {
  const list = (Array.isArray(modes) ? modes : []).filter((m) => typeof m?.name === 'string' && m.name).slice(0, 4).map((m) => ({ name: str(m.name, 60), ...(m.risky === true ? { risky: true } : {}) }));
  return list.length ? { agentModes: list } : {};
}

/** 폰 작업 정보에 보일 되풀이(때·다음 실행·지난 회차 판정, soloRoutine.mjs routineView)와 기록 길이. 없는 것은 칸을 두지 않아요 */
export function slimFacts(f) {
  const r = f?.routine;
  const last = r?.last;
  const day = (d) => Number.isInteger(d) && d >= 0 && d <= 6;
  return {
    ...(r ? { routine: { repeat: str(r.repeat, 10), ...(day(r.day) ? { day: r.day } : {}), ...(Array.isArray(r.days) ? { days: r.days.filter(day).slice(0, 7) } : {}), time: str(r.time, 5), text: str(r.text, 300), on: !!r.on, next: Number(r.next) || null,
      last: last ? { at: Number(last.at) || 0, result: str(last.result, 10), why: str(last.why, 200), ...(last.over ? { over: true } : {}) } : null } } : {}),
    ...(f?.usage?.window > 0 ? { usage: { used: Number(f.usage.used) || 0, window: Number(f.usage.window) } } : {}),
  };
}

// channels: 채널 작업 공간으로 옮긴 작업도 채널 이름과 함께(Mac 목록과 같게, S2A-88). 그 줄을 작업 공간으로 열 줄 아는 폰만 부탁해요(옛 폰은 홈 작업으로 열려다 막혀서 전처럼 빼요).
export function slimRow(r, { channels = false } = {}) {
  if (!r || typeof r !== 'object' || typeof r.key !== 'string' || r.archived) return null;
  const channel = r.channel ? (channels && r.channel.workspace && Number(r.channel.roomId) > 0 ? { roomId: Number(r.channel.roomId), title: str(r.channel.title, 200), dm: r.channel.dm ?? null, workspace: true } : null) : undefined;
  if (channel === null) return null;
  return {
    key: r.key, ai: str(r.ai, 20), name: str(r.name || r.title, 200), cwd: str(r.cwd, 2000), at: r.at || null,
    // 그 대화에서 고른 모델을 함께 보냅니다(고른 적이 없으면 비워 둡니다).
    ...(typeof r.model === 'string' && r.model ? { model: str(r.model, 300) } : {}),
    ...(r.busy ? { busy: true, ...(r.bgOnly ? { bgOnly: true } : {}) } : {}), ...(r.pinned ? { pinned: true } : {}), ...(r.unreadReply ? { unread: true } : {}), ...(r.fresh ? { fresh: true } : {}),
    ...(r.locked ? { locked: str(r.locked, 200) } : {}), ...(r.home ? { home: true } : {}), ...(channel ? { channel } : {}),
    // 마지막 차례가 끝나지 못함 · 정해진 시각에 되풀이하는 작업('on', 지난번이 실패했으면 'failed')
    ...(r.failed ? { failed: true } : {}), ...(['on', 'failed'].includes(r.routine) ? { routine: r.routine } : {}),
    // 목록 꼬리(설계 agent-visibility 3.1): 한도 기다림과 차례 없이 도는 백그라운드 작업 수
    ...(r.limitWait && typeof r.limitWait.state === 'string' ? { limitWait: { state: str(r.limitWait.state, 20), resetAt: Number(r.limitWait.resetAt) > 0 ? Math.round(Number(r.limitWait.resetAt)) : null } } : {}),
    ...(Number(r.held) > 0 ? { held: Math.min(99, Number(r.held)) } : {}), // 삭제하면 없어지는 줄 선 요청(삭제 확인 시트가 말함)
    ...(r.commands === true ? { commands: true } : {}), ...(r.deleteStops ? { deleteStops: { jobs: Number(r.deleteStops.jobs) || 0, repeats: Number(r.deleteStops.repeats) || 0 } } : {}),
    ...(r.shares?.length ? { shares: [{ n: Math.min(99, r.shares.reduce((n, x) => n + (Number(x?.n) || 0), 0)) }] } : {}), // 폰은 하나씩만 정리해 띄운 작업은 보내지 않아요
    ...(Number(r.bgTasks) > 0 ? { bgTasks: Math.min(99, Number(r.bgTasks)) } : {}),
    ...(Number(r.repeats) > 0 ? { repeats: Math.min(99, Number(r.repeats)) } : {}), // 남은 되풀이(보관·삭제 확인 시트가 말함)
    // 진행 중 경과 시간 꼬리(단계 C G2): 지금 도는 차례가 시작된 시각(ms)
    ...(r.busy && Number(r.busyAt) > 0 ? { busyAt: Math.round(Number(r.busyAt)) } : {}),
    ...(r.busy && r.slotWait ? { slotWait: true } : {}), // 다른 작업이 끝나기를 기다리는 중(busyAt 은 없음). 옛 폰은 시간 없이 진행 중으로 보여요
  };
}

// 묶음에 조각 묶음 하나를 더합니다. 같은 진행의 바뀐 조각은 하나로 합치고, 같은 글 조각의 이어지는 뒷부분은 이어 붙입니다.
function mergeItem(items, item) {
  const last = items[items.length - 1];
  if (!item.changes || !last?.changes || last.streamId !== item.streamId) { items.push(item); return; }
  for (const c of item.changes) {
    const i = last.changes.findIndex((x) => x.id === c.id);
    const prev = i >= 0 ? last.changes[i] : null;
    if (prev && has(c, 'add') && has(prev, 'add') && prev.from + prev.add.length === c.from) last.changes[i] = { ...prev, ...c, from: prev.from, add: prev.add + c.add };
    else if (prev && has(c, 'add') && has(prev, 'text') && prev.text.length === c.from) last.changes[i] = { ...prev, text: prev.text + c.add };
    else if (prev) last.changes[i] = c;
    else last.changes.push(c);
  }
}
