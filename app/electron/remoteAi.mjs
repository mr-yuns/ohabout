import { hasGrant } from '../core/aiGrant.mjs';
// 원격 내 AI 의 Mac 쪽 실행기(docs/remote-ai.md): 같은 사용자의 폰이 방 서버를 거쳐 보낸 요청을 받아, 이 Mac 의 기존 실행 경로(홈 대화·채널의 내 AI·승인)로
// 처리하고, 결과와 진행(스트리밍·도구 활동·끝·오류·승인 요청)을 폰으로 돌려보냅니다. 서버는 중계만 하고 내용은 모릅니다(app/core/remote.mjs 로 자기 잠금).
//
// 지키는 것
//   · "폰에서 내 AI 쓰기"(prefs.remoteAi, 기본 켜짐)가 꺼져 있으면 모든 요청을 거절하고 이벤트도 보내지 않습니다.
//   · 폰의 승인은 "폰에서도 승인 받기"(prefs.remoteApprovals, 기본 켜짐)가 켜져 있을 때만 받습니다. 꺼져 있으면 폰에는 "Mac 에서 승인이 필요해요"만 갑니다.
//     폰에서 고를 수 있는 답은 한 번 허용·거절(계획은 승인 뒤 방식, 되묻는 선택지는 글자)뿐입니다. "계속 허용"·"다시 묻지 않기"는 권한을 넓히는 설정이라 Mac 에서만 고릅니다.
//     한쪽에서 답하면 Mac 의 대기 목록에서 빠지므로(먼저 온 답 하나만 반영) 다른 쪽의 같은 요청은 닫힙니다.
//   · 요청 종류는 정해 둔 것(OPS)만 받습니다. 설정·보안·폴더 권한을 바꾸는 요청은 없습니다. 폴더는 Mac 에서 이미 확인한 것만 씁니다(실행부 deps 가 확인).
//   · 앱 기록(appLog)에는 요청 종류만 남기고 내용은 남기지 않습니다.
//   · 받은 요청은 방향(폰 → Mac)·시각(±5분)·번호(처음 보는 것)를 확인한 것만 처리합니다.
//   · 요청에는 보낸 기기의 서명이 있어야 합니다(core/remote.mjs sealSigned·openSigned). 내 계정의 서명 열쇠로 만든 서명만 받고, 받는 기기(to)가 이 Mac 이어야 합니다.
//     서명이 없는 요청(옛 폰)은 기본으로 거절하고 폰에 "폰 앱을 업데이트해 주세요"(code: phone_update)를 돌려줍니다(requireSigned: false 면 옛 폰도 받음).
//     서명이 있는데 맞지 않으면 아무 답 없이 버립니다. Mac 이 보내는 결과·이벤트에도 서명을 붙여 새 폰이 출처를 확인합니다.
// Electron 을 쓰지 않습니다(시험: test/remoteAi.test.mjs). 실제 실행은 main.mjs 가 넘기는 deps 가 합니다.
import { isChatPlatform, shortAiName } from './agentPlatforms.mjs';
import { ipcErrorKey } from './ipcErrorKey.mjs';
import { changedFiles, entryParts, entryTook, nestParts, runCounts, runSummary, thinkingTitle, turnFold } from '../src/lib/aiParts.js';
import { shownAnswer, splitParts } from '../src/lib/steerOrder.js';
import { withRemoteConsent } from './remoteConsent.mjs';
import { remoteAiScope, REMOTE_BODY_MAX, REMOTE_DIR, REMOTE_FILE_PART, REMOTE_PAGE_BYTES, RemoteReplay, isRemoteId, openSigned, sealSigned } from '../core/remote.mjs';
import { createHash } from 'node:crypto';
import { AI_FILE_MAX, AI_FILES_PER_MESSAGE } from './aiFiles.mjs';
import { AI_FULL_PARTS_MAX, fullPart } from './remoteImage.mjs';
import * as appLog from './appLog.mjs';
import { roomKind, thisRoom } from '../core/roomTerms.mjs';
import { t } from '../core/i18n/index.mjs';
import { askRequest } from './ipcGuard.mjs';
import { ASK_TOOL_NAMES } from './askTools.mjs';
import { REVIEW_REMOTE_DIFF_BYTES, reviewRemoteDiff, reviewRemoteInput, reviewRemoteList } from './remoteReview.mjs';
import { clipShell } from './ai/shellText.mjs';

const IMAGE_REF = /^[a-f0-9]{64}\.(png|jpg|gif|webp)$/;
export const REMOTE_OPS = ['info', 'limits', 'rules', 'consent.preflight', 'solo.list', 'solo.history', 'solo.read', 'solo.pin', 'solo.rename', 'solo.fork', 'solo.manage', 'solo.start', 'solo.file', 'solo.send', 'solo.stop', 'queue.steer', 'solo.watch', 'room.file', 'room.ask', 'room.rewrite', 'room.log', 'room.stop', 'room.watch', 'ws.info', 'ws.open', 'ws.continueChannelWork', 'ws.reviewDecision', 'ws.flowStart', 'ws.flowNote', 'ws.noticeClose', 'ws.memoryOk', 'ws.handoff', 'ws.handoffPost', 'ws.handoffRetry', 'ws.platform', 'ws.options', 'room.botOptions', 'solo.options', 'unwatch', 'approval.list', 'approval.respond', 'ai.image', 'svcBots.runLog', 'svcBots.revertUpkeep', 'task.stop', 'task.log', 'wait.cancel', 'wait.now', 'wait.accept', 'wait.drop', 'ask.status', 'ask.start', 'ask.stop', 'ask.find', 'review.list', 'review.diff'];
const OPS = new Set(REMOTE_OPS);
const WATCH_MS = 30 * 60e3; // 폰이 한 범위를 보고 있다고 보는 시간(그 범위로 요청하거나 watch 할 때마다 늘어남)
const FLUSH_MS = 150; // 스트리밍 조각을 묶어 보내는 간격
const TEXT_MAX = 100000; // 보낼 글
const IMAGE_MAX = 128 * 1024; // 폰에서 보내는 작은 그림(푼 바이트). base64 를 다시 잠가 base64 로 실으므로 body 상한(256KB) 안에 들게 작게 둠
const DETAIL_MAX = 100000; // 폰에 보이는 승인 내용(넘으면 폰에서는 답하지 못하고 Mac 에서 답함)
const PAGE_BUDGET = 120000; // 기록 한 쪽에 싣는 글자 수(여러 줄이 나눠 씀)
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

const refuse = (code, message) => Object.assign(new Error(message), { code, remote: true });
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** 범위(조정부의 방 번호·홈 대화 이름) → 폰에 보이는 모양 */
export function scopeOf(scope) {
  if (typeof scope === 'string') return { kind: 'solo', key: scope };
  if (Number.isSafeInteger(scope) && scope > 0) return { kind: 'room', roomId: scope };
  return null;
}
const keyOf = (scope) => (typeof scope === 'string' ? scope : `room:${scope}`);

function soloKeyArg(v) {
  if (typeof v !== 'string' || !SOLO_KEY.test(v)) throw refuse('bad_request', t('main.app.taskNumberIsntValid'));
  return v;
}
function roomArg(v) {
  if (!Number.isSafeInteger(v) || v <= 0) throw refuse('bad_request', t('main.ipcGuard.channelDirectMessageNumber'));
  return v;
}
function textArg(v) {
  if (typeof v !== 'string' || !v.trim()) throw refuse('bad_request', t('main.remoteAi.theresNothingSend'));
  if (v.length > TEXT_MAX) throw refuse('bad_request', t('main.remoteAi.messageTooLong'));
  return v;
}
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
 * ''는 기본 작업 폴더예요(새 홈 대화와 같은 뜻).
 */
export function folderArg(v) {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || v.length > 4096 || /[\u0000-\u001f]/.test(v)) throw refuse('bad_request', t('main.remoteAi.folderIsntValid'));
  return v;
}

/**
 * 폰이 고른 새 홈 대화의 폴더를 정합니다: 이 Mac 에서 이미 확인한 폴더만(최근 쓴 폴더·기본 작업 폴더). 새 폴더 권한은 주지 않습니다.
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

/** 스트리밍 조각 하나를 폰용으로 줄입니다(생각 글·diff 본문은 싣지 않고, 도구 입력/출력은 명령 단계의 앞뒤만 남긴 것만 — commandIO). 모르는 종류는 null. */
export function slimPart(part, { textMax = 40000 } = {}) {
  if (!part || typeof part !== 'object' || typeof part.kind !== 'string') return null;
  const id = String(part.id ?? '');
  switch (part.kind) {
    case 'text': { const t = String(part.text ?? ''); return { id, kind: 'text', text: t.length > textMax ? t.slice(-textMax) : t, ...(t.length > textMax ? { cut: true } : {}), ...(part.parent ? { sub: true, parent: str(part.parent, 80) } : {}) }; }
    case 'thinking': return thinkingPart(part, id);
    // group(명령·읽기·찾기·웹…): 폰의 진행 줄이 Mac 과 같은 요약("명령을 실행하는 중", "파일 2개 읽음")을 쓰려면 필요합니다(빠져 있어 "도구를 쓰는 중"으로만 보였음).
    // 결과 이미지는 참조만(폰이 ai.image 로 작은 그림을 받음), 명령은 종료 코드·걸린 시간까지(Mac 의 "종료 1 · 3.2초"와 같게)
    case 'tool': return { id, kind: 'tool', tool: str(part.tool, 80), label: str(part.label, 80), target: str(part.target, 200), status: str(part.status, 20), ...(part.group ? { group: str(part.group, 20) } : {}), ...(part.sub ? { sub: true } : {}), ...(part.parent ? { parent: str(part.parent, 80) } : {}),
      ...(Array.isArray(part.images) && part.images.length ? { images: part.images.slice(0, 8).map((x) => String(x?.ref || '')).filter((r) => IMAGE_REF.test(r)) } : {}),
      ...(Number.isInteger(part.exit) ? { exit: part.exit } : {}), ...(Number(part.ms) > 0 ? { ms: Math.round(Number(part.ms)) } : {}), ...taskBits(part), ...agentBits(part), ...commandIO(part) };
    case 'diff': return { id, kind: 'diff', file: str(part.file, 200), added: Number(part.added) || 0, removed: Number(part.removed) || 0, status: str(part.status, 20), ...(part.created ? { created: true } : {}), ...(part.parent ? { parent: str(part.parent, 80) } : {}) };
    case 'todo': return { id, kind: 'todo', items: (Array.isArray(part.items) ? part.items : []).slice(0, 50).map((x) => ({ text: str(x?.text, 300), status: str(x?.status, 20) })) };
    case 'notice': return { id, kind: 'notice', tone: str(part.tone, 20), text: str(part.text, 1000) };
    case 'question': return slimQuestion(part);
    case 'approval': return { id, kind: 'approval', approvalId: part.approvalId, tool: str(part.tool, 80), summary: str(part.summary, 300), state: str(part.state, 20), expiresAt: part.expiresAt || null };
    default: return null;
  }
}

/**
 * 보조 AI·백그라운드 명령 조각의 작업 표시(설계 agent-visibility PR 4): 작업 상태(task)·시작 시각·진행 요약(note)·도구 수(stats).
 * 폰이 Mac 처럼 "돌고 있음 · 2분 10초"·"한도로 멈춤"을 그리게. 옛 폰은 모르는 칸이라 무시해요.
 */
function taskBits(p) {
  const out = {};
  if (p.task && typeof p.task === 'object' && p.task.id) out.task = { id: str(p.task.id, 80), state: str(p.task.state, 20), ...(Number(p.task.endedAt) > 0 ? { endedAt: Math.round(Number(p.task.endedAt)) } : {}) };
  if ((p.group === 'agent' || p.bg || p.task) && Number(p.startedAt) > 0) out.startedAt = Math.round(Number(p.startedAt));
  if (p.bg) out.bg = true;
  if (typeof p.note === 'string' && p.note.trim()) out.note = str(p.note, 160);
  if (p.stats && typeof p.stats === 'object') out.stats = { tools: Number(p.stats.tools) || 0, tokens: Number(p.stats.tokens) || 0, ms: Number(p.stats.ms) || 0 };
  return out;
}

/**
 * 보조 에이전트 줄이 가리키는 상세(설계 agent-activity P4): 원래 도구 호출 번호(ref, 기록 줄은 번호를 p1… 로 바꾸므로)와 Codex 자식 대화 번호(thread).
 * 폰이 task.log 로 그 에이전트의 대화를 물을 때 써요. 옛 폰은 모르는 칸이라 무시해요.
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
const LIVE_IO_BUDGET = 24 * 1024; // 진행 묶음 하나·지금 진행(watch 의 live) 하나에 싣는 입력·출력의 합(넘으면 오래된 단계부터 뺌)
const ENTRY_IO_BUDGET = 48 * 1024; // 끝난 차례 한 줄(entry 이벤트)에 싣는 입력·출력의 합
const PAGE_IO_BUDGET = 48 * 1024; // 기록 한 쪽에 싣는 입력·출력의 합(조각을 다 얹고 남은 자리 안에서, 새 줄·새 단계부터)

/** 글을 앞뒤만 남깁니다(순수): 줄이 많으면 앞뒤 lines 줄씩, 그래도 bytes 를 넘으면 앞뒤 바이트씩. 끝의 빈 줄·공백은 뺍니다. */
export function clipStepText(text, { lines = STEP_OUT_LINES, bytes = STEP_OUT_BYTES } = {}) {
  let s = String(text ?? '').replace(/\s+$/, '');
  const rows = s.split('\n');
  if (rows.length > lines * 2 + 1) s = [...rows.slice(0, lines), t('agents.feed.linesOmitted', { n: rows.length - lines * 2 }), ...rows.slice(-lines)].join('\n');
  if (Buffer.byteLength(s) <= bytes) return s;
  const half = Math.max(0, Math.floor((bytes - 96) / 2));
  const buf = Buffer.from(s);
  const head = buf.subarray(0, half).toString().replace(/\uFFFD+$/, ''); // 자른 자리에서 깨진 글자는 버림
  const tail = buf.subarray(buf.length - half).toString().replace(/^\uFFFD+/, '');
  return `${head}\n${t('agents.feed.charsOmitted', { n: Math.max(0, s.length - head.length - tail.length) })}\n${tail}`;
}
const isCommandStep = (p) => p?.kind === 'tool' && p.group === 'command';
/** 명령 단계면 { input, output }(앞뒤만), 아니면 {}. output 은 아직 없어도 '' 로 실어요(받은 것으로 보게). */
export function commandIO(p) {
  if (!isCommandStep(p)) return {};
  return { input: clipStepText(p.input, { lines: 20, bytes: STEP_IN_BYTES }), output: clipStepText(typeof p.output === 'string' ? p.output : '') };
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
 * 다르면 처음부터 [지금 보내기]를 빼요(대기 중에 플랫폼을 바꾼 요청은 끝난 뒤 보내요). 글·첨부는 보내지 않아요(폰은 수만 보여요).
 */
export function queueView(queue) {
  const list = Array.isArray(queue) ? queue : [];
  const next = list.find((q) => q && !q.held && QUEUE_KINDS.includes(q.kind));
  // queueNext: 그 첫 요청의 번호(새 폰이 queue.steer 에 실어 보내, 그사이 첫 요청이 바뀌었으면 Mac 이 넣지 않게)
  return { queued: list.length, ...(next?.canSteer ? { queueSteer: true, ...(typeof next.id === 'string' && next.id ? { queueNext: next.id } : {}), ...(next.steerAi ? { queueAi: str(next.steerAi, 40) } : {}) } : {}) };
}

const QUEUE_KINDS = ['chat', 'summary', 'shell']; // 입력칸에서 보낸 대기 요청(지금 보내기·보류·취소를 받는 것)

/**
 * 폰의 지금 보내기 실행부(main.mjs 의 deps.steer·deps.queueSteer). 범위가 숫자면 채널(roomNo), 글이면 홈 대화(soloNo)로 나눠요.
 * - steer(scope, text): 지금 하는 일에 끼워 넣기(Mac 입력칸의 ⌘Enter, solo:steer·ai:steer 와 같은 실행부). 못 넣으면 { ok:false, reason }.
 * - queueSteer(scope, id): 보류하지 않은 첫 대기 요청을 끼워 넣기(Mac 대기 줄의 [지금 보내기]). id 는 새 폰이 본 첫 요청 번호예요.
 *   그 요청이 지금도 첫 요청일 때만 넣고, 아니면 { ok:false, reason:'changed' }(빨리 두 번 눌러 다음 요청까지 넣지 않게). 옛 폰은 id 가 없어 지금의 첫 요청을 넣어요.
 */
export function remoteSteerDeps({ orchestrator, roomNo, soloNo, needUser, body }) {
  const scopeKey = (scope) => (typeof scope === 'number' ? roomNo(scope) : soloNo(scope));
  return {
    steer: (scope, text) => {
      needUser();
      const b = body(text);
      return typeof scope === 'number' ? orchestrator.steer(roomNo(scope), b) : orchestrator.solo.steer(soloNo(scope), b);
    },
    queueSteer: async (scope, id = '') => {
      needUser();
      const k = scopeKey(scope);
      const item = (orchestrator.live.queue(k) || []).find((q) => !q.held && QUEUE_KINDS.includes(q.kind));
      if (id && item?.id !== id) return { ok: false, reason: 'changed' };
      if (!item?.canSteer) return { ok: false, reason: 'busy' };
      return orchestrator.queueAction(k, item.id, 'steer');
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
  if (!Object.keys(out).length) return {};
  return { ...out, at: now };
}

/** 질문 카드 조각 → 폰용(질문·보기·고른 답, 미리보기는 앞부분만). */
function slimQuestion(part) {
  const answers = part.answers && typeof part.answers === 'object' ? Object.fromEntries(Object.entries(part.answers).slice(0, 8).map(([k, v]) => [str(k, 2000), Array.isArray(v) ? v.slice(0, 20).map((x) => str(x, 500)) : str(v, 2000)])) : null;
  return {
    id: String(part.id ?? ''), kind: 'question', state: str(part.state, 20), title: str(part.title, 1000), answers,
    questions: (Array.isArray(part.questions) ? part.questions : []).slice(0, 4).map((q) => ({ id: str(q?.id, 2000), header: str(q?.header, 60), question: str(q?.question, 2000), multi: !!q?.multi,
      options: (Array.isArray(q?.options) ? q.options : []).slice(0, 8).map((o) => ({ label: str(o?.label, 200), ...(o?.description ? { description: str(o.description, 500) } : {}), ...(o?.preview ? { preview: str(o.preview, 1000) } : {}) })) })),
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
const PARTS_TEXT = 160; // 일하는 중간에 나온 글은 첫머리만(답이 따로 없는 줄은 끝의 글이 답이라 더 길게)
const PARTS_ANSWER_TEXT = 2000;
const PAGE_PARTS_BUDGET = 60000; // 기록 한 쪽에 싣는 조각의 바이트 수 상한(넘으면 새 줄부터 채우고 안 들어가는 줄은 조각을 빼고 한 줄 요약(note)만 남김)
// 잠긴 body 는 JSON 바이트를 base64 로 늘린 글(4/3배)이라, 글자 수가 아니라 UTF-8 바이트로 셉니다(한글은 글자당 3바이트). 봉투·서명 몫으로 여유를 둡니다.
export const PAGE_BYTES = REMOTE_PAGE_BYTES;
const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v));

function turnPart(p, { answerText }) {
  if (!p || typeof p !== 'object' || typeof p.kind !== 'string') return null;
  const id = String(p.id ?? '').slice(0, 80);
  const kin = p.parent || p.sub ? { sub: true, ...(p.parent ? { parent: str(p.parent, 80) } : {}) } : {};
  switch (p.kind) {
    case 'text': {
      const t = String(p.text ?? '').trim();
      const max = answerText.has(p) ? PARTS_ANSWER_TEXT : PARTS_TEXT;
      return t ? { id, kind: 'text', text: t.slice(0, max), ...(t.length > max ? { cut: true } : {}), ...kin } : null;
    }
    case 'thinking': return thinkingPart(p, id);
    case 'tool': return { id, kind: 'tool', tool: str(p.tool, 40), label: str(p.label || p.tool, 60), target: str(p.target, 120), status: str(p.status, 20), ...(p.group ? { group: str(p.group, 20) } : {}), ...kin,
      ...(Array.isArray(p.images) && p.images.length ? { images: Math.min(p.images.length, 99) } : {}),
      ...(Number.isInteger(p.exit) ? { exit: p.exit } : {}), ...(Number(p.ms) > 0 ? { ms: Math.round(Number(p.ms)) } : {}), ...taskBits(p), ...agentBits(p), ...commandIO(p) };
    case 'diff': return { id, kind: 'diff', file: str(p.file, 120), added: Number(p.added) || 0, removed: Number(p.removed) || 0, status: str(p.status, 20), ...(p.created ? { created: true } : {}), ...kin };
    case 'todo': return { id, kind: 'todo', items: (Array.isArray(p.items) ? p.items : []).slice(0, 30).map((x) => ({ text: str(x?.text, 120), status: str(x?.status, 20) })) };
    // 보조 에이전트 상세의 알림 표시(agentLog.mjs): compact(대화 요약 뒤 이어 감)·message(뒤에 받은 말)와 그 원문 body
    case 'notice': return { id, kind: 'notice', tone: str(p.tone, 20), text: str(p.text, p.message && !p.compact ? AGENT_MESSAGE_TEXT : 300), ...(p.compact ? { compact: true } : p.message ? { message: true } : {}),
      ...((p.compact || p.message) && p.body ? { body: str(p.body, p.compact ? AGENT_PROMPT : AGENT_MESSAGE) } : {}) };
    case 'question': return { id, kind: 'question', state: str(p.state, 20), title: str(p.title, 200) };
    case 'approval': return { id, kind: 'approval', approvalId: p.approvalId, tool: str(p.tool, 60), summary: str(p.summary, 120), state: str(p.state, 20) };
    default: return null;
  }
}

/**
 * 조각이 max 개를 넘으면 줄입니다(순수): 마지막 할 일·기다리는 승인·돌고 있는 조각과 그 부모는 늘 남기고, 나머지는 새것부터 채웁니다(차례는 그대로).
 * @returns {{ parts: object[], dropped: string[] }} dropped: 뺀 조각의 번호
 */
export function capParts(all, max = TURN_PARTS_MAX) {
  if (all.length <= max) return { parts: all, dropped: [] };
  const byId = new Map(all.map((p) => [p.id, p]));
  const keep = new Set();
  const pin = (p) => { for (let q = p; q && !keep.has(q.id); q = byId.get(q.parent)) keep.add(q.id); };
  const todo = [...all].reverse().find((p) => p.kind === 'todo');
  if (todo) pin(todo);
  for (const p of all) if ((p.kind === 'approval' && p.state === 'pending') || p.status === 'running') pin(p);
  for (let i = all.length - 1; i >= 0 && keep.size < max; i--) pin(all[i]);
  return { parts: all.filter((p) => keep.has(p.id)), dropped: all.filter((p) => !keep.has(p.id)).map((p) => p.id) };
}

/**
 * 기록 줄의 조각을 폰용으로 줄입니다(순수). 조각이 없으면 {} (옛 줄·옛 Mac 과 같게 폰은 note 한 줄을 그림).
 * 번호는 이 차례 안에서 p1·p2… 로 새로 매기고(부모 번호도 따라 바꿈) 승인 번호(approvalId)는 그대로 둡니다.
 * 60개를 넘어 앞을 뺐으면 partsDropped 와 함께, 폰이 자기 언어로 요약을 만들 종류별 개수(counts)를 보냅니다.
 * io: 명령 단계의 입력·출력에 쓸 바이트(새 단계부터, 넘는 단계는 입력·출력 없이)
 * → { parts, partsDropped?, counts? }
 */
export function slimTurnParts(e, { io = ENTRY_IO_BUDGET } = {}) {
  if (!Array.isArray(e?.parts)) return phoneSteers(e);
  const raw = entryParts(e);
  // 답이 따로 없는 줄은 끝에 이어진 본 글이 지금까지의 답(turnFold 와 같은 규칙)이라 그 글만 길게 보냅니다.
  const answerText = new Set(String(e.text ?? '').trim() ? [] : turnFold(raw, { mode: 'compact', answer: false }).after.filter((p) => p?.kind === 'text' && !p.parent));
  const all = raw.map((p) => turnPart(p, { answerText })).filter(Boolean);
  if (!all.length) return phoneSteers(e);
  const { parts: kept, dropped } = capParts(all);
  const num = new Map(kept.map((p, i) => [p.id, `p${i + 1}`]));
  const parts = kept.map((p) => { const { parent, ...rest } = p; return { ...rest, id: num.get(p.id), ...(parent && num.has(parent) ? { parent: num.get(parent) } : {}) }; });
  fitIO(parts, io);
  const counts = dropped.length ? runCounts(nestParts(raw.filter((p) => p && (p.kind === 'tool' || p.kind === 'diff' || p.kind === 'approval'))).top) : null;
  return { parts, ...(dropped.length ? { partsDropped: dropped.length, counts } : {}), ...phoneSteers(e, kept, num) };
}

/**
 * 차례에 끼워 넣은 말의 자리(답 줄의 steers, app/src/lib/steerOrder.js)를 폰 쪽 조각 번호로(순수): 그 자리까지(기록 조각의 차례로)의 마지막 남은 조각.
 * 남은 조각이 없으면 ''(맨 앞), 자리 조각을 찾지 못하면 마지막 조각(맨 끝, Mac 과 같은 규칙). 옛 폰은 모르는 칸이라 지금처럼 그려요.
 * e.allParts: 폰에 보내기 전에 걸러 낸 조각이 있으면 거르기 전의 조각(멈춘 줄의 글 조각)
 */
/**
 * 끼워 넣은 말에 따로 답한 차례(답이 여럿): 앞 묶음에 이미 보인 답을 가리는 판단을 Mac 이 해서 결과만 보내요(steerOrder.js shownAnswer).
 * shownFrom: 마지막 줄에 그릴 글의 시작 글자 · hideParts: 앞 묶음에서 뺄 폰 쪽 조각 번호(잘린 첫 답 등). 옛 폰은 모르는 칸이라 예전처럼 그려요.
 */
function phoneShown(e, slim) {
  const texts = Array.isArray(e.answerTexts) && e.answerTexts.length > 1 ? e.answerTexts.map((x) => String(x ?? '')) : null;
  if (!texts || !slim.steers?.length || String(e.text ?? '') !== texts.join('\n\n')) return slim;
  const segs = splitParts(slim.parts, slim.steers.map((s) => s.after));
  const { from, hide } = shownAnswer(segs.slice(0, -1), texts);
  return { ...slim, ...(from > 0 ? { shownFrom: from } : {}), ...(hide.length ? { hideParts: hide } : {}) };
}

const STEERS_MAX = 200; // 한 차례에 끼워 넣은 말의 자리(넘는 말은 예전처럼 답 줄 위에 그려요)
function phoneSteers(e, kept = [], num = new Map()) {
  if (!Array.isArray(e?.steers) || !e.steers.length) return {};
  const all = Array.isArray(e.allParts) ? e.allParts : Array.isArray(e.parts) ? e.parts : [];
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
// 기록 줄과 같은 규칙으로 줄여요: 생각 글·diff 본문은 빼고(제목·+/− 만), 입력·출력은 명령 단계만 앞뒤를 남겨요. 그 에이전트의 글은 답처럼 2000자까지.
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
  const texts = new Set(items.filter((p) => p?.kind === 'text'));
  const all = items.map((p) => turnPart(p, { answerText: texts })).filter(Boolean);
  const { parts, dropped } = capParts(all, AGENT_PARTS_MAX);
  fitIO(parts, AGENT_IO);
  // 고친 파일: 같은 파일은 한 줄로 +/− 를 더해요(경로는 이름만 보이고 [검토]는 Mac 의 변경 사항으로)
  const byFile = new Map();
  for (const p of items) {
    if (p?.kind !== 'diff' || ['denied', 'error'].includes(p.status)) continue;
    const key = String(p.path || p.file || '');
    if (!key) continue;
    const f = byFile.get(key) || { file: str(String(p.file || key.split('/').pop()), 200), added: 0, removed: 0 };
    f.added += Number(p.added) || 0;
    f.removed += Number(p.removed) || 0;
    if (p.created) f.created = true;
    byFile.set(key, f);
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
    ...(byFile.size ? { files: [...byFile.values()].slice(0, AGENT_FILES), ...(byFile.size > AGENT_FILES ? { filesMore: byFile.size - AGENT_FILES } : {}) } : {}),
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
  const strip = (e) => { if (!e || !e.parts) return e; const { parts, partsDropped, counts, ...rest } = e; return rest; };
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
const CHANGED_NAMES_MAX = 40;
const changedCount = (e) => {
  const files = changedFiles(entryParts(e), Array.isArray(e.changed) ? e.changed : []).files;
  if (!files.length) return {};
  const names = files.slice(0, CHANGED_NAMES_MAX).map((f) => String(f.file || '').split('/').pop().slice(0, 120)).filter(Boolean);
  return { changed: files.length, ...(names.length ? { changedNames: names } : {}) };
};

/** 기록 한 줄을 폰용으로(내 말·답·오류·알림 줄). cap: 글의 상한. io: 명령 단계의 입력·출력에 쓸 바이트(slimTurnParts) */
export function slimEntry(e, cap = 20000, { took = 0, io = ENTRY_IO_BUDGET } = {}) {
  if (!e || typeof e !== 'object') return null;
  const text = String(e.text ?? '');
  return {
    id: String(e.id ?? ''), type: str(e.type, 20), text: text.slice(0, cap), ...(text.length > cap ? { cut: true } : {}),
    ...(e.at ? { at: e.at } : {}), ...(e.stopped ? { stopped: true } : {}), ...(e.partial ? { partial: true } : {}),
    ...(e.type === 'me' && e.steered === true ? { steered: true } : {}), // 일하는 중에 끼워 넣은 내 말(Mac 의 "진행 중에 보냄"), 옛 폰은 모르는 칸
    // 끼워 넣은 자리(그 차례·그때 마지막 진행 조각 번호): 폰이 일하는 중 진행 칸의 그 자리에 그려요(steerOrder.js). 옛 폰은 모르는 칸
    ...(e.type === 'me' && e.steered === true && typeof e.streamId === 'string' && e.streamId && typeof e.afterPart === 'string' ? { streamId: str(e.streamId, 80), afterPart: str(e.afterPart, 200) } : {}),
    ...(Number.isSafeInteger(e.questionId) ? { questionId: e.questionId } : {}),
    ...(e.type === 'ai' && Number.isSafeInteger(e.decisionReview?.questionId) && e.decisionReview.questionId > 0 && Number.isSafeInteger(e.decisionReview.questionRev) && e.decisionReview.questionRev >= 0
      ? { decisionReview: { questionId: e.decisionReview.questionId, questionRev: e.decisionReview.questionRev } } : {}),
    ...(Array.isArray(e.files) && e.files.length ? { files: e.files.slice(0, 20).map((f) => ({ name: str(f?.name, 200), image: !!f?.image })) } : {}),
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
    // 백그라운드 결과 줄(설계 agent-visibility 3.4): 스스로 답한 차례(auto: true·작업 이름 autoTask)·차례 사이 편집(auto 'edit'·bg: 누가·파일 이름)·
    // 한도 뒤 이어 간 차례(auto 'resume')·한도로 멈춘 줄(limit)·이어 가기 안내 줄(resume). 옛 폰은 모르는 칸이라 지금처럼 글만 그려요.
    ...(e.auto === true || e.auto === 'edit' || e.auto === 'resume' ? { auto: e.auto } : {}),
    ...(typeof e.autoTask === 'string' && e.autoTask ? { autoTask: str(e.autoTask, 120) } : {}),
    ...(e.auto === 'edit' && e.bg && typeof e.bg === 'object' ? { bg: { ...(e.bg.task ? { task: str(e.bg.task, 120) } : {}), ...(Number(e.bg.agents) > 1 ? { agents: Number(e.bg.agents) } : {}), n: Number(e.bg.n) || 0, files: (Array.isArray(e.bg.files) ? e.bg.files : []).slice(0, 5).map((f) => str(f, 120)) } } : {}),
    ...(e.type === 'error' && e.limit && typeof e.limit === 'object' ? { limit: { resetAt: Number(e.limit.resetAt) > 0 ? Math.round(Number(e.limit.resetAt)) : null } } : {}),
    ...(e.type === 'session' && e.resume && typeof e.resume === 'object' ? { resume: { at: Number(e.resume.at) || 0, n: Number(e.resume.n) || 0 } } : {}),
    // 작업 공간 바꿈 구분 줄: 글(text)은 한국어로 남고, 폰은 이 값으로 자기 언어의 줄을 그려요.
    ...(e.type === 'session' && e.wsSwitch && typeof e.wsSwitch === 'object' && typeof e.wsSwitch.to === 'string' ? { wsSwitch: { to: str(e.wsSwitch.to, 40), name: str(shortAiName(e.wsSwitch.to), 60), count: Number.isSafeInteger(e.wsSwitch.count) && e.wsSwitch.count > 0 ? e.wsSwitch.count : 0 } } : {}),
    ...(e.type === 'ai' ? workNote(e.parts) : {}),
    // 끝난 차례의 조각과 걸린 시간: 폰이 Mac 처럼 일을 "작업함 · 3분 12초" 한 줄로 접어요. 없으면(옛 줄) 폰은 위의 note 한 줄을 그대로 그려요.
    // 멈춘 줄의 글은 said 로 따로 가므로 조각에서는 뺍니다.
    ...(e.type === 'ai' ? phoneShown(e, slimTurnParts(e, { io })) : {}),
    ...((e.type === 'error' && e.stopped) ? slimTurnParts(e.type === 'error' ? { ...e, parts: (e.parts || []).filter((p) => p?.kind !== 'text'), allParts: e.parts } : e, { io }) : e.type === 'error' ? phoneSteers(e) : {}),
    ...((e.type === 'ai' || e.type === 'error') && Math.round(took || Number(e.took)) > 0 ? { took: Math.round(took || Number(e.took)) } : {}),
    // 도구 결과 이미지(참조만, 8개까지): 폰이 답 카드 아래에 작은 그림으로(ai.image)
    ...(e.type === 'ai' && Array.isArray(e.parts) ? entryImages(e.parts) : {}),
    // AI 가 물은 질문(읽기 전용 카드): 폰도 Mac 처럼 질문·보기·고른 답을 보입니다.
    ...(e.type === 'ai' && Array.isArray(e.parts) && e.parts.some((p) => p?.kind === 'question') ? { questions: e.parts.filter((p) => p?.kind === 'question').slice(0, 4).map(slimQuestion) } : {}),
    // 멈춘 줄(error·stopped)은 멈추기 전까지 쓴 답 글과 한 일 요약을 함께 보냅니다. 폰에서 멈추면 쓰던 답이 사라지고 빨간 한 줄만 남았음(실제 Codex 로 확인).
    ...(e.type === 'error' && e.stopped && Array.isArray(e.parts) ? { ...workNote(e.parts), ...said(e.parts, cap) } : {}),
    // 넘겨받은 요청(3b): 내 줄은 제목·요청한 사람·상태, 답 줄은 [방에 올리기]에 쓸 카드 여부·올린 글 번호. 넘긴 항목 전체(요청 글·인용)는 Mac 에만 둬요.
    ...(e.handoff && typeof e.handoff === 'object' ? { handoff: {
      title: str(e.handoff.title, 200), ...(e.type === 'me' ? { requester: str(e.handoff.requester, 120), state: str(e.handoff.state, 20),
        ...(e.handoff.stalled === 'accepting' ? { stalled: 'accepting' } : {}), ...(e.handoff.closed ? { closed: str(e.handoff.closed, 40) } : {}) } : {}),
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
  const { parts, dropped } = capParts((live.parts || []).map((p) => slimPart(p)).filter(Boolean));
  fitIO(parts, LIVE_IO_BUDGET); // 명령 출력은 새 단계부터 자리만큼
  const started = Number(live.startedAt) || 0;
  // droppedIds: 뺀 조각의 번호(폰이 그 조각의 늦은 바뀜을 맨 뒤에 새로 붙이지 않게 알아 둠)
  return { streamId: live.streamId, kind: str(live.kind, 20), startedAt: started || null, ...(started > 0 ? { elapsed: Math.max(0, now - started) } : {}), parts, ...(dropped.length ? { partsDropped: dropped.length, droppedIds: dropped.slice(-500) } : {}) };
}
/**
 * 기록 한 쪽(여러 줄)을 폰용으로. 줄마다 글 상한을 나누고, took 이 없으면 내 말 시각부터 셉니다.
 * 조각은 마지막에 얹습니다: 조각 없는 쪽의 바이트를 재고, room(보낼 수 있는 바이트) 안에서 새 줄부터 채우며 안 들어가는 줄은 조각 없이(note 한 줄만) 둡니다.
 * 명령 단계의 입력·출력은 그다음에 남은 자리(PAGE_IO_BUDGET 까지)에 새 줄·새 단계부터 얹고, 자리가 모자란 오래된 단계는 입력·출력 없이 둡니다.
 * room: 이 쪽이 쓸 수 있는 JSON 바이트(기본 PAGE_BYTES, 같은 답에 다른 것이 실리면 그만큼 뺀 값)
 */
export function slimPage(entries, { room = PAGE_BYTES } = {}) {
  const list = (Array.isArray(entries) ? entries : []).filter((e) => SHOWN.has(e?.type) && !e.rewound);
  const cap = Math.max(1000, Math.floor(PAGE_BUDGET / Math.max(1, list.length)));
  const tooks = entryTook(list); // 줄의 took 이 없으면 내 말 시각부터(예전 기록·가져온 기록)
  const out = list.map((e, i) => slimEntry(e, cap, { took: tooks[i], io: Infinity }));
  const extra = out.map((e) => {
    if (!e.parts) return null;
    const x = { parts: e.parts, partsDropped: e.partsDropped, counts: e.counts };
    delete e.parts; delete e.partsDropped; delete e.counts;
    // 입력·출력은 따로 떼어 두었다가 조각을 다 얹은 뒤 남은 자리에 얹어요(조각 자리를 먼저 지킴)
    const io = x.parts.map((p) => (typeof p.output === 'string' ? { input: p.input, output: p.output } : null));
    for (const p of x.parts) if (typeof p.output === 'string') dropIO(p);
    return { x, io };
  });
  const base = jsonBytes(out);
  const partsRoom = Math.min(PAGE_PARTS_BUDGET, room - base);
  let left = partsRoom;
  for (let i = out.length - 1; i >= 0; i--) {
    if (!extra[i]) continue;
    const { x } = extra[i];
    const n = jsonBytes(x) + 12;
    if (n > left) { extra[i] = null; continue; } // 이 줄은 안 들어감: 더 오래된(작은) 줄은 들어갈 수 있어 계속
    left -= n;
    out[i].parts = x.parts;
    if (x.partsDropped) { out[i].partsDropped = x.partsDropped; out[i].counts = x.counts; }
  }
  let ioLeft = Math.min(PAGE_IO_BUDGET, room - base - (partsRoom - left));
  for (let i = out.length - 1; i >= 0 && ioLeft > 0; i--) {
    if (!extra[i]) continue;
    const { x, io } = extra[i];
    for (let k = x.parts.length - 1; k >= 0; k--) {
      if (!io[k]) continue;
      const n = ioBytes(io[k]);
      if (n > ioLeft) continue; // 이 단계는 출력 없이(폰은 "Mac에서 볼 수 있어요")
      ioLeft -= n;
      Object.assign(x.parts[k], io[k]);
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
    roomTitle: str(r?.roomTitle, 120), authorName: str(r?.authorName, 80), createdAt: str(r?.createdAt, 40), preview: str(r?.preview, 120) });
const askRefs = (refs) => (Array.isArray(refs) ? refs : []).map(askRef).filter((r) => r && (r.kind === 'guide' || (r.id > 0 && r.roomId > 0))).slice(0, 5);
const ASK_CARD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 진행 줄은 글 대신 도구 코드만 보내요(폰이 자기 언어로 옮김).
const isAskTool = (tool) => typeof tool === 'string' && ASK_TOOL_NAMES.includes(tool);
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
      cards: (Array.isArray(payload.cards) ? payload.cards : []).map(slimCard).filter(Boolean).slice(0, 8), note: str(payload.note, 200) };
  }
  if (payload?.state === 'progress') return isAskTool(payload.tool) ? { id, state: 'progress', tool: payload.tool } : null;
  return { id, state: 'error', code: str(payload?.code, 40) || 'error', message: str(payload?.message, 300) };
}
// 메시지 찾기 결과 한 줄(미리보기·방·시각만). 글 전문은 보내지 않아요.
export function slimHit(h) {
  if (!h || !Number.isSafeInteger(h.id) || !Number.isSafeInteger(h.roomId)) return null;
  // 글쓴이 번호·봇 글 표시: 폰이 방 화면과 같은 얼굴 색·봇 얼굴로 그리게(폰 점검 PX-019)
  return { id: h.id, roomId: h.roomId, threadId: Number.isSafeInteger(h.threadId) ? h.threadId : null, roomTitle: str(h.roomTitle, 120), authorName: str(h.authorName, 80), authorId: Number.isSafeInteger(h.authorId) && h.authorId > 0 ? h.authorId : 0, authorIsAi: !!h.authorIsAi, createdAt: str(h.createdAt, 40), preview: str(h.body, 200) };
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
    this.wsAware = new Set(); // ws.* 요청을 보낸 폰(작업 공간 알림을 아는 새 폰)
    this.thoughts = new Map(); // (범위|진행|조각) → 이어 붙인 생각 글(제목 계산용)
    this.buf = new Map(); // 범위 이름 → { scope, items, timer } 묶어 보낼 스트리밍 조각
    this.lastPrefs = null;
    this.uploads = new Map(); // (폰|올리기 번호) → 받는 중인 파일 { key, name, size, parts, next, chunks, hash, at, batch }
    this.doneUploads = new Map(); // (폰|올리기 번호) → 다 받은 올리기 { key, size, promise, at } (마지막 조각이 다시 오면 같은 답, 2분)
    // 받아 둔 파일의 첨부 번호 → { key, from, batch, size, image, at } (그 폰이 그 범위의 solo.send·room.ask 에서만 씀).
    // key: 작업 키(글자) 또는 방 번호(숫자). 늘 === 로 견줘 작업 키 'room:5' 와 방 5 가 섞이지 않아요
    this.phoneFiles = new Map();
    this.sweepTimer = null;
  }

  // 오래 멈춘 올리기와 보내지 않은 파일을 치워요(요청마다, 그리고 받아 둔 것이 있는 동안 SWEEP_MS 마다)
  #sweepFiles() {
    const now = this.now();
    for (const [k, u] of this.uploads) if (now - u.at > UPLOAD_IDLE_MS) this.uploads.delete(k);
    for (const [k, u] of this.doneUploads) if (now - u.at > UPLOAD_IDLE_MS) this.doneUploads.delete(k);
    for (const [id, f] of this.phoneFiles) if (now - f.at > PHONE_FILE_MS) this.#dropFile(id);
  }

  #armSweep() {
    if (this.sweepTimer || (!this.uploads.size && !this.doneUploads.size && !this.phoneFiles.size)) return;
    this.sweepTimer = this.timers.set(() => { this.sweepTimer = null; this.#sweepFiles(); this.#armSweep(); }, SWEEP_MS);
    this.sweepTimer?.unref?.(); // 이 타이머 때문에 앱이 끝나지 못하는 일이 없게
  }

  // 받아 둔 파일 하나를 잊고 Mac 첨부 보관소의 임시 파일(디스크)도 지워요(작업은 soloFiles, 채널 내 AI 는 aiFiles)
  // 그 폰이 이 작업(key: 홈 대화·채널)에 받아 두고 이번에 넣지 않은 파일(시트에서 뺀 것): 보냈거나 끼워 넣은 뒤 더 쓰지 않아 지워요
  #dropUnsent(key, from) {
    for (const [id, f] of this.phoneFiles) if (f.key === key && f.from === (from || '')) this.#dropFile(id);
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
    for (const f of this.phoneFiles.values()) n += f.size || 0;
    return n;
  }

  /** solo.send·room.ask 의 files: 그 폰이 이 범위(작업 키·방 번호)에 올려 둔 첨부 번호만(Mac 화면에서 붙인 파일·다른 폰·다른 범위에 올린 파일은 가리킬 수 없음) */
  #phoneFileIds(key, v, from) {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > AI_FILES_PER_MESSAGE) throw refuse('bad_request', t('main.remoteAi.attachedFileMissing'));
    const ids = [...new Set(v)];
    if (!ids.every((id) => { const f = typeof id === 'string' ? this.phoneFiles.get(id) : null; return f?.key === key && f.from === (from || ''); })) throw refuse('bad_request', t('main.remoteAi.attachedFileMissing'));
    return ids;
  }

  #attachKinds(op, a) {
    const kinds = { images: !!a.image, files: false };
    if ((op !== 'solo.send' && op !== 'room.ask') || !Array.isArray(a.files)) return kinds;
    for (const id of a.files) {
      const f = typeof id === 'string' ? this.phoneFiles.get(id) : null;
      if (f?.image) kinds.images = true; else kinds.files = true; // 모르는 번호는 실행 때 거절하지만, 동의는 더 엄하게(파일로) 봐요
    }
    return kinds;
  }

  /**
   * 파일 한 조각(solo.file: { key, … } · room.file: { roomId, … }): { upload, part, parts, size, data, name?(0번), batch?(0번), hash?(마지막) }.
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
      if (batch) for (const [id, f] of this.phoneFiles) if (f.key === key && f.from === phone && f.batch !== batch) this.#dropFile(id);
      const busy = [...this.uploads].filter(([k]) => k.startsWith(`${phone}|`));
      if (busy.length >= UPLOADS_MAX) {
        const stale = busy.filter(([, b]) => this.now() - b.at > UPLOAD_STALE_MS).sort((x, y) => x[1].at - y[1].at);
        for (const [k] of stale.slice(0, busy.length - UPLOADS_MAX + 1)) this.uploads.delete(k);
        if (busy.length - stale.length >= UPLOADS_MAX) throw refuse('busy', t('main.remoteAi.filesBusy'));
      }
      const mine = [...this.phoneFiles.values()].filter((f) => f.key === key && (!batch || (f.from === phone && f.batch === batch)));
      if (mine.length >= AI_FILES_PER_MESSAGE) throw refuse('too_big', t('main.remoteAi.tooManyFiles', { n: AI_FILES_PER_MESSAGE }));
      if (this.#pendingBytes() + a.size > PHONE_FILES_TOTAL) throw refuse('too_big', t('main.remoteAi.filesTotalTooBig', { mb: Math.floor(PHONE_FILES_TOTAL / 1024 / 1024) }));
      if (this.uploads.size + this.phoneFiles.size >= PHONE_FILES_COUNT) throw refuse('too_big', t('main.remoteAi.filesTotalTooMany', { n: PHONE_FILES_COUNT }));
      u = { key, name: str(a.name, 200) || 'file', size: a.size, parts, next: 0, chunks: [], at: this.now(), batch };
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
      const rec = await stage(key, { name: u.name, bytes: all });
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
    this.buf.clear();
    this.thoughts.clear();
    this.watchers.clear();
    this.wsAware.clear();
    this.replay.clear();
    this.uploads.clear();
    this.doneUploads.clear();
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
      reply = { t: 'result', re: msg.id, ok: true, value: (await this.run(op, args, from)) ?? null };
    } catch (e) {
      if (!e?.remote) this.log.info('remote', `원격 요청을 처리하지 못했어요: ${op}`, e); // hangul-ok: log
      reply = { t: 'result', re: msg.id, ok: false, error: { code: e?.remote || e?.code ? String(e.code || 'failed') : 'failed', message: String(e?.message || t('main.remoteAi.couldntProcessRequest')).slice(0, 300), ...ipcErrorKey(e) } }; // key·params: 폰이 자기 언어로 다시 그려요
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
    const target = scope === 'ask' ? null : scope === 'private' ? soloKeyArg(choice ? choice.roomId : a.key) : roomArg(choice ? choice.roomId : a.roomId);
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
      return { provider };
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
    const d = this.deps;
    switch (op) {
      // attach: 작업(새 작업·작업 입력칸)에 여러 파일을 받는 Mac(solo.file). 옛 Mac 은 없어 폰이 그림 한 장(128KB)만 붙여요.
      // attach.room: 채널의 내 AI(room.ask)에도 여러 파일을 받는 Mac(room.file). 없으면(1.0.93) 폰은 채널 내 AI 에 예전 그림 한 장만 붙여요.
      // steer: 일하는 중 지금 보내기(solo.send·room.ask 의 now, queue.steer)를 받는 Mac. 없으면(옛 Mac) 폰은 일하는 중 보낸 말을 늘 대기열에 둬요.
      case 'info': return { ...(await d.info()), approvals: this.prefs().remoteApprovals, ...(d.steer && d.queueSteer ? { steer: true } : {}), ...(d.soloFile ? { attach: { size: AI_FILE_MAX, count: AI_FILES_PER_MESSAGE, part: REMOTE_FILE_PART, total: PHONE_FILES_TOTAL, ...(d.roomFile ? { room: true } : {}) } } : {}) };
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
      case 'solo.list': return { rows: (await d.soloList()).map(slimRow).filter(Boolean) };
      case 'solo.history': {
        const key = soloKeyArg(a.key);
        if (a.cursor !== undefined && a.cursor !== null && (typeof a.cursor !== 'string' || a.cursor.length > 2000)) throw refuse('bad_request', t('main.remoteAi.readPositionIsntValid'));
        const page = await d.soloHistory(key, a.cursor ?? null);
        return { entries: slimPage(page?.entries), cursor: typeof page?.cursor === 'string' ? page.cursor : null };
      }
      // 폰에서 그 작업을 보고 있음: 새 답변을 읽음으로(Mac 목록·탭의 점도 함께 꺼짐)
      case 'solo.read': return { read: !!(await d.soloRead(soloKeyArg(a.key))) };
      // 목록 줄의 밀기·길게 누르기(폰 P2): Mac 작업 메뉴(soloList.js sessionMenuItems)의 고정·이름 바꾸기·분기·보관·삭제와 같은 실행부.
      // 옛 Mac 은 이 요청을 몰라 bad_op → 폰이 까닭을 알려요. 보관한 작업은 폰 목록에 오지 않아 보관 해제는 받지 않아요.
      case 'solo.pin': {
        if (typeof a.pinned !== 'boolean') throw refuse('bad_request', t('notes.local.solo.badPin'));
        if (!d.soloPin) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = await d.soloPin(soloKeyArg(a.key), a.pinned);
        return { pinned: !!r?.pinned };
      }
      case 'solo.rename': {
        if (typeof a.name !== 'string' || !a.name.trim() || a.name.length > 200) throw refuse('bad_request', t('notes.local.solo.nameRequired'));
        if (!d.soloRename) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = await d.soloRename(soloKeyArg(a.key), a.name);
        return { name: str(r?.name, 200), savedToAi: r?.savedToAi === 'later' ? 'later' : r?.savedToAi !== false };
      }
      case 'solo.fork': {
        if (!d.soloFork) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const next = await d.soloFork(soloKeyArg(a.key));
        return { key: typeof next === 'string' ? next : str(next?.key, 240) };
      }
      // 하나만(폰 줄 하나). 삭제는 폰이 자기 확인 시트로 물은 뒤에만 보내요(실행부가 Mac 확인 창을 다시 띄우지 않음).
      case 'solo.manage': {
        if (!['archive', 'delete'].includes(a.action)) throw refuse('bad_request', t('main.app.couldntProcessRequestPlease'));
        if (!d.soloManage) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = (await d.soloManage(a.action, soloKeyArg(a.key), a.busy === true)) || {};
        const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
        const sk = r.skipped && typeof r.skipped === 'object' ? r.skipped : {};
        return {
          action: a.action, total: n(r.total), done: n(r.done), ok: n(r.ok), failed: n(r.failed), reason: str(r.reason, 300), stopped: !!r.stopped, ...(r.cancelled ? { cancelled: true } : {}),
          skipped: { channel: n(sk.channel), busy: n(sk.busy), elsewhere: n(sk.elsewhere), fresh: n(sk.fresh), unavailable: n(sk.unavailable) },
        };
      }
      case 'solo.start': {
        if (!isChatPlatform(a.ai)) throw refuse('bad_request', t('main.app.platformNameIsntValid')); // Claude·Codex 와 ACP 에이전트(Mac 이 다시 연결 여부를 봄)
        if (typeof a.folder !== 'string') throw refuse('bad_request', t('main.remoteAi.folderIsntValid'));
        if (a.model !== undefined && (typeof a.model !== 'string' || a.model.length > 120)) throw refuse('bad_request', t('main.remoteAi.modelNameIsntValid'));
        // 새 작업 시트의 추론 강도(새 폰): 글자 모양만 여기서 보고, 그 플랫폼·모델에 맞는지는 Mac 이 작업 화면의 칩과 같은 맞추기로 다시 봐요(main.mjs remoteSoloStart).
        if (a.effort !== undefined && (typeof a.effort !== 'string' || !/^[a-z]{0,20}$/.test(a.effort))) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        // 새 작업 시트의 승인 방식(새 폰, PH-018): 글자 모양만 여기서 보고, 받는 값인지(목록에 있고 보호를 크게 낮추지 않음)는 Mac 이 다시 봐요(main.mjs remoteSoloStart).
        if (a.mode !== undefined && (typeof a.mode !== 'string' || !/^[A-Za-z-]{0,32}$/.test(a.mode))) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        const key = await d.soloStart(a.ai, a.folder, a.model, a.effort, a.mode);
        this.watch(from, key);
        return { key };
      }
      case 'solo.file': return this.#filePart(soloKeyArg(a.key), a, from);
      case 'solo.send': {
        const key = soloKeyArg(a.key);
        const text = textArg(a.text);
        const image = imageArg(a.image);
        const files = this.#phoneFileIds(key, a.files, from);
        if (files.length + (image ? 1 : 0) > AI_FILES_PER_MESSAGE) throw refuse('too_big', t('main.remoteAi.tooManyFiles', { n: AI_FILES_PER_MESSAGE }));
        this.watch(from, key);
        // now(새 폰, info.steer): 일하는 중이면 지금 하는 일에 끼워 넣어요(Mac 의 ⌘Enter 와 같은 실행부). 첨부가 있거나 받지 못하면 아래처럼 대기열로.
        let idle = false; // 끼워 넣으려는 사이 차례가 막 끝났으면(reason 'idle') 아래 보내기가 바로 새 실행을 시작해요. 폰은 "끝난 뒤 보낼게요"를 띄우지 않아요
        if (a.now === true && !image && !files.length && d.steer) {
          const r = await d.steer(key, text);
          if (r?.ok) { this.#dropUnsent(key, from); return { steered: true }; }
          idle = r?.reason === 'idle';
        }
        // 실패하면(확인받지 않은 폴더 등) 받아 둔 번호를 그대로 둬서 폰이 다시 올리지 않고 다시 보낼 수 있어요(30분 안).
        // 다만 Mac 이 이미 그 요청의 폴더로 옮긴 번호(보내기 도중 실패, 감사 참고 C)는 더 쓸 수 없어 잊어요: 같은 번호로 다시 보내면
        // bad_request 라 폰이 파일을 다시 올려요(첨부 없이 메시지만 가지 않게). 옮긴 파일은 크기 합에도 더 세지 않아요
        try {
          await d.soloSend(key, text, image, ...(files.length ? [files] : []));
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
      case 'solo.watch': return this.watchView(from, soloKeyArg(a.key));
      case 'room.file': return this.#filePart(roomArg(a.roomId), a, from);
      // 채널의 내 AI 에게 묻기: 글과 옛 그림 한 장(image), 새 폰은 먼저 이 방에 올려 둔 파일 files(solo.send 와 같은 규칙)
      case 'room.ask': {
        const roomId = roomArg(a.roomId);
        const text = textArg(a.text);
        const image = imageArg(a.image);
        const files = this.#phoneFileIds(roomId, a.files, from);
        if (files.length + (image ? 1 : 0) > AI_FILES_PER_MESSAGE) throw refuse('too_big', t('main.remoteAi.tooManyFiles', { n: AI_FILES_PER_MESSAGE }));
        this.watch(from, roomId);
        let idle = false; // solo.send 의 now 와 같음
        if (a.now === true && !image && !files.length && d.steer) {
          const r = await d.steer(roomId, text);
          if (r?.ok) { this.#dropUnsent(roomId, from); return { steered: true }; }
          idle = r?.reason === 'idle';
        }
        try {
          await d.roomAsk(roomId, text, image, ...(files.length ? [files] : []));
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
      case 'room.log': {
        const roomId = roomArg(a.roomId);
        const all = (await d.roomLog(roomId)) || [];
        const end = a.cursor === undefined || a.cursor === null ? all.length : Math.max(0, Math.min(all.length, Number.isSafeInteger(a.cursor) ? a.cursor : Number(a.cursor) || 0));
        const start = Math.max(0, end - LOG_PAGE);
        return { entries: slimPage(all.slice(start, end)), cursor: start > 0 ? start : null };
      }
      // 변경 사항 보기(읽기만, remoteReview.mjs): 폴더·범위 판정은 Mac 화면의 ai:review*·solo:review* 와 같은 길(d.review). 스테이지·되돌리기 요청은 없어요.
      case 'review.list':
      case 'review.diff': {
        if ((a.key === undefined) === (a.roomId === undefined)) throw refuse('bad_request', t('review.error.input'));
        const scope = a.key !== undefined ? { key: soloKeyArg(a.key) } : { roomId: roomArg(a.roomId) };
        const req = reviewRemoteInput(a);
        if (op === 'review.list') {
          if (req.scope === 'turn' && !req.turn) throw refuse('bad_request', t('review.error.input'));
          return reviewRemoteList(await d.review('list', scope, req));
        }
        if (!req.path || (req.scope === 'turn' && !req.turn)) throw refuse('bad_request', t('review.error.input'));
        return reviewRemoteDiff(await d.review('diff', scope, req, { max: REVIEW_REMOTE_DIFF_BYTES }));
      }
      case 'room.stop': return { stopped: !!(await d.roomStop(roomArg(a.roomId))) };
      // 백그라운드 작업 멈추기·한도 기다림 단추(설계 agent-visibility 4.7): 홈 대화(key)나 채널(roomId) 하나. 폰 원격이 켜져 있어야(위의 문턱) 받아요.
      case 'task.stop':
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
          return { log: slimAgentLog(await d.agentLog(scope, ref)) };
        }
        if (op === 'task.stop') {
          if (typeof a.taskId !== 'string' || !/^[\w.-]{1,120}$/.test(a.taskId)) throw refuse('bad_request', t('main.app.taskNumberIsntValid'));
          if (!d.stopTask) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
          return { stopped: !!(await d.stopTask(scope, a.taskId)) };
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
        return { workspace: await d.wsInfo(roomId) };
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
        return { workspace: await d.wsContinueChannelWork(roomId) };
      }
      // 남의 글이 든 세션 알림 닫기(3a-2): Mac 의 [닫기]와 같은 길
      case 'ws.reviewDecision': {
        const roomId = roomArg(a.roomId);
        if (!Number.isSafeInteger(a.messageId) || a.messageId <= 0) throw refuse('bad_request', t('main.remoteAi.messageNumberIsntValid'));
        this.watch(from, roomId);
        return { started: await d.wsReviewDecision(roomId, a.messageId) === true };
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
        return { workspace: await d.wsMemoryOk(roomId) };
      }
      // 흐름 작업 [시작]·[지시 더하기](3a-2): Mac 화면의 IPC 와 같은 길(orchestrator.flowStart·flowNote)이고, 폰이 보낸 값은 모양만 보고 Mac 이 다시 판단해요.
      // 폰에는 넘겨받기 확인 창이 없어 다른 Mac 에 열린 작업 공간은 열지 않고 안내해요(ws_elsewhere). carry 는 true·false·없음(null: 옛 세션이 있으면 고르게 ws_choose)만.
      case 'ws.flowStart':
      case 'ws.flowNote': {
        const roomId = roomArg(a.roomId);
        if (!Number.isSafeInteger(a.taskId) || a.taskId <= 0) throw refuse('bad_request', t('main.remoteAi.doNumberIsntValid'));
        const folder = folderArg(a.folder);
        if (a.carry !== undefined && a.carry !== null && typeof a.carry !== 'boolean') throw refuse('bad_request', t('main.remoteAi.openModeIsntValid'));
        const text = op === 'ws.flowNote' ? textArg(a.text) : '';
        if (from) this.wsAware.add(from);
        this.watch(from, roomId);
        const r = op === 'ws.flowNote' ? await d.flowNote(roomId, a.taskId, text, a.carry ?? null, folder) : await d.flowStart(roomId, a.taskId, a.carry ?? null, folder);
        return { ...r, workspace: await d.wsInfo(roomId) };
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
        const r = await d.wsHandoff(roomId, a.messageId, a.carry ?? null, folder);
        return { ...r, workspace: await d.wsInfo(roomId) };
      }
      case 'ws.handoffPost':
      case 'ws.handoffRetry': {
        const roomId = roomArg(a.roomId);
        if (typeof a.entryId !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(a.entryId)) throw refuse('bad_request', t('main.remoteAi.recordNumberIsntValid'));
        if (from) this.wsAware.add(from);
        if (op === 'ws.handoffRetry') return { ...(await d.wsHandoffRetry(roomId, a.entryId)), workspace: await d.wsInfo(roomId) };
        return d.wsHandoffPost(roomId, a.entryId, textArg(a.text));
      }
      // 작업 공간 플랫폼 바꾸기(4단계): Mac 의 머리줄 고르기와 같은 길(orchestrator.wsSetPlatform). 값은 대화용 플랫폼 id 모양만 보고 Mac 이 연결·준비·바쁨을 다시 봐요.
      case 'ws.platform': {
        const roomId = roomArg(a.roomId);
        if (!isChatPlatform(a.platform)) throw refuse('bad_request', t('main.app.platformNameIsntValid'));
        if (from) this.wsAware.add(from);
        const r = await d.wsSetPlatform(roomId, a.platform);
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
      // 작업 공간의 모델·추론 강도(폰 작업 공간 입력칸의 플랫폼 칩 시트, Mac 작업 공간 입력칸 AiMeter 의 모델 메뉴와 같은 칸 { roomId }, 2026-12-16 소유자).
      // ai 는 폰이 보는 작업 공간 플랫폼이에요. 폰은 모델·추론 강도 글자만 보낼 수 있고, 값·연결 여부는 Mac 이 다시 봐요(main.mjs wsOptions).
      case 'ws.options': {
        const roomId = roomArg(a.roomId);
        if (!isChatPlatform(a.ai)) throw refuse('bad_request', t('main.app.platformNameIsntValid'));
        const o = a.options;
        if (o !== undefined && o !== null && (typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some((k) => !['model', 'effort'].includes(k) || typeof o[k] !== 'string' || o[k].length > 160))) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        if (!d.wsOptions) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        if (from) this.wsAware.add(from);
        const r = await d.wsOptions(roomId, a.ai, o || null);
        return { model: str(r?.model, 160), effort: str(r?.effort, 20) };
      }
      // 에이전트 작업의 모델·추론 강도(폰 작업 화면 입력칸 아래 모델 칩, Mac 작업 화면 AiMeter 의 모델 메뉴와 같은 칸). options 가 없으면 지금 값만 읽어요.
      // 폰은 모델·추론 강도 글자만 보낼 수 있어요. 승인 방식은 읽기만(mode)이라 폰에서 보호를 낮출 수 없어요. 값이 맞는지는 Mac 이 다시 봐요(main.mjs soloOptions).
      case 'solo.options': {
        const key = soloKeyArg(a.key);
        const o = a.options;
        if (o !== undefined && o !== null && (typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some((k) => !['model', 'effort'].includes(k) || typeof o[k] !== 'string' || o[k].length > 160))) throw refuse('bad_request', t('main.app.settingValueIsntValid'));
        if (!d.soloOptions) throw refuse('bad_op', t('main.remoteAi.macDoesntRecognizeRequest'));
        const r = await d.soloOptions(key, o || null);
        return { model: str(r?.model, 160), effort: str(r?.effort, 20), mode: str(r?.mode, 40) };
      }
      // AI에게 묻기(폰, docs/remote-ai.md): 화면의 묻기와 같은 길(main.mjs startAsk). 폰이 보낸 값은 askRequest 가 질문·워크스페이스·앞선 쌍·보고 있는 채널(context)만 남기고 걸러요
      // (앞선 카드(prior)·방·글 번호·발췌·한도는 폰이 정하지 못함. 보는 채널도 묻기 세션이 참여 여부를 다시 확인해요). 켜짐·처음 안내 확인·에이전트·동시 2개는 Mac 이 다시 봐요. 답은 이 요청을 보낸 폰 하나에만 이벤트(ask)로 가요.
      case 'ask.status': {
        const st = (await d.askStatus()) || {};
        const ag = st.agent && typeof st.agent === 'object' ? { id: str(st.agent.id, 40), name: str(st.agent.name, 60), maker: str(st.agent.maker, 40), via: str(st.agent.via, 10) } : null;
        // ready: 이 에이전트로 지금 물을 수 있는지. 모르는 값은 ACP 에이전트면 확인 필요('check')로, 아니면 'ok' 로 봐요. 칸이 없는 옛 Mac 은 'ok'(옛 Mac 에는 ACP 묻기가 없었음).
        const ready = ['ok', 'check', 'blocked'].includes(st.ready) ? st.ready : ag?.via === 'acp' ? 'check' : 'ok';
        return { enabled: st.enabled !== false, noticed: !!st.noticed, agent: ag, ready, reason: str(st.reason, 200) };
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
        if (a.size === undefined) return { src: await d.aiImageThumb(a.ref) };
        if (a.size !== 'full' || !Number.isSafeInteger(a.part) || a.part < 0 || a.part >= AI_FULL_PARTS_MAX) throw refuse('bad_request', t('main.remoteAi.imageRequestIsntValid'));
        const piece = fullPart(await d.aiImageFull(a.ref), a.part);
        if (!piece) throw refuse('bad_request', t('main.remoteAi.imagePieceNumberIsnt'));
        return piece;
      }
      case 'svcBots.runLog': return this.runLogPart(a);
      // 기억 정리 [되돌리기](PR 13, 폰 봇 자세히): 봇 폴더는 실행 Mac 에만 있어요. 이 Mac 이 실행 Mac 이 아니면 not_host(폰이 다른 켜진 Mac 에 물음).
      case 'svcBots.revertUpkeep': {
        for (const k of ['botId', 'runId']) if (!Number.isSafeInteger(a[k]) || a[k] <= 0) throw refuse('bad_request', t('main.remoteAi.runNumberIsntValid'));
        if (a.force !== undefined && typeof a.force !== 'boolean') throw refuse('bad_request', t('main.remoteAi.undoValueIsntValid'));
        return this.deps.svcRevertUpkeep(a.botId, a.runId, a.force === true);
      }
      case 'approval.list': return { items: (d.approvalItems() || []).map((item) => this.approvalView(item)) };
      case 'approval.respond': return this.respond(a.id, a.answer);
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
    const live = snap.live ? liveView(snap.live) : null;
    // 같은 답에 진행(live)과 최근 줄이 함께 실리므로 진행이 쓴 바이트만큼 뺀 몫 안에서 조각을 얹습니다.
    const recent = typeof scope === 'string' && this.deps.soloRecent ? slimPage(((await this.deps.soloRecent(scope)) || []).slice(-LOG_PAGE), { room: PAGE_BYTES - (live ? jsonBytes(live) : 0) - 2048 }) : undefined;
    // 범위 상태(작업판·한도 기다림): 진행이 없어도(차례가 끝나도) 도는 백그라운드 작업과 기다림을 처음부터 보이게. 옛 폰은 모르는 칸이라 무시해요.
    const extra = slimExtra(snap.extra);
    return { scope: scopeOf(scope), live, ...queueView(snap.queue), activity: this.deps.activity(scope) || null, ...(recent ? { recent } : {}), ...(Object.keys(extra).length ? { extra } : {}) };
  }

  // ---------- 승인

  /** 폰에서 답할 수 있는 요청인지와 그 까닭(답할 수 없을 때). */
  respondable(item) {
    if (!this.prefs().remoteApprovals) return 'off';
    if (item.form) return 'form';
    if (item.truncated || String(item.detail ?? '').length > DETAIL_MAX) return 'long';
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
      ...(item.svcBot ? { svcBot: { botId: item.svcBot.botId, botName: str(item.svcBot.botName, 60), runId: item.svcBot.runId, ...(item.kind === 'svcRun' ? { pcWork: true } : {}), ...(item.kind === 'svcPush' ? { push: true } : {}), ...(item.svcBot.where ? { where: str(item.svcBot.where, 200) } : {}) } } : {}),
      // 기한은 없어요(main.mjs askApproval): expiresAt·waitMin 을 싣지 않아 폰은 남은 시간을 보이지 않아요(옛 Mac 이 보낸 값만 보임).
      // createdAt: 요청이 생긴 시각(폰의 "내 확인 필요" 카드가 "3분 전"으로 보임, 목업 31). 옛 Mac 은 싣지 않아 폰은 시각을 비워요.
      ...(typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt)) ? { createdAt: item.createdAt } : {}),
      canRespond: !why, ...(why ? { macOnly: why } : {}),
      // 방 종류(true 면 다이렉트 메시지). 폰의 방 목록에 없는 방도 채널로 잘못 부르지 않게(boolean 일 때만, 모르면 싣지 않음)
      ...(typeof item.dm === 'boolean' ? { dm: item.dm } : {}),
      // 할 일의 종류(Codex·ACP 에이전트의 승인은 도구 이름 대신 이것으로 명령·파일을 알림). 폰이 제목을 "명령을 실행하려고 해요"처럼 고릅니다.
      ...(item.kind === 'command' || item.kind === 'file' ? { act: item.kind } : {}),
    };
    if (why === 'off') return base;
    if (item.choice) return { ...base, questions: (item.questions || []).map((q) => ({ id: q.id, header: q.header, question: q.question, multi: !!q.multi, options: (q.options || []).map((o) => ({ label: o.label, description: o.description, ...(o.preview ? { preview: str(o.preview, 2000) } : {}) })) })) };
    const detail = String(item.detail ?? '');
    return {
      ...base, summary: str(item.summary, 300), detail: detail.slice(0, DETAIL_MAX), lines: item.lines || 0, ...(item.headLines === 2 ? { headLines: 2 } : {}), diff: !!item.diff,
      ...(item.server ? { server: str(item.server, 200) } : {}), ...(item.cwd ? { cwd: str(item.cwd, 2000) } : {}), ...(item.outside ? { outside: true } : {}),
      ...(item.reason ? { reason: str(item.reason, 2000) } : {}), context: item.context || { kind: 'chat' },
      ...(item.kind === 'plan' ? { planChoices: (item.planChoices || [['plan-default'], ['plan-acceptEdits']]).map((c) => ({ value: c[0], label: c[1] || '', description: c[2] || '' })) } : {}),
      ...(item.form ? { title: str(item.title || item.message, 300) } : {}),
      ...(item.flow ? { flow: { title: str(item.flow.title, 200), platform: str(item.flow.platform, 40), askMode: str(item.flow.askMode, 40), foreign: item.flow.foreign === 'external' ? 'external' : 'members', ...(item.flow.handoff ? { handoff: true } : {}) } } : {}),
    };
  }

  /** main.mjs 의 승인 대기 목록이 바뀜(새 요청 pending=true, 끝남 pending=false). 폰들에 알립니다. */
  approval(item, pending, how = 'user') {
    if (!this.prefs().remoteAi || !item) return;
    if (pending) this.event(null, 'approval', { approval: this.approvalView(item) });
    else this.event(null, 'approval_closed', { id: item.id, reason: how === 'abort' ? 'abort' : 'answered' });
  }

  async respond(rawId, answer) {
    if (!Number.isSafeInteger(rawId) || rawId < 0) throw refuse('bad_request', t('main.remoteAi.requestNumberIsntValid'));
    if (!this.prefs().remoteApprovals) throw refuse('approvals_off', t('main.remoteAi.phoneApprovalsTurnedOff'));
    const item = this.deps.approvalItem(rawId);
    if (!item) throw refuse('answered', t('main.remoteAi.approvalRequestHasAlready'));
    const why = this.respondable(item);
    if (why) throw refuse('mac_only', t('main.remoteAi.requestMustAnsweredMac'));
    let value;
    if (item.choice) {
      // 되묻는 선택지: 물어본 질문의 id 에 대한 글자만(없으면 닫기)
      const ids = new Set((item.questions || []).map((q) => q.id));
      const picked = answer && typeof answer === 'object' && !Array.isArray(answer) ? Object.entries(answer).filter(([k, v]) => ids.has(k) && typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim().slice(0, 2000)]) : [];
      value = picked.length ? Object.fromEntries(picked) : null;
    } else if (item.kind === 'flowForeign') {
      // 남의 글 확인 카드(3a-2): [실행](once)·[매번 묻기로 실행](ask)·[취소](deny). Mac 과 같은 답만.
      if (!['once', 'ask', 'deny'].includes(answer)) throw refuse('bad_request', t('main.remoteAi.confirmationAnswerIsntValid'));
      value = answer;
    } else if (item.kind === 'plan') {
      if (!['plan-default', 'plan-acceptEdits', 'deny'].includes(answer)) throw refuse('bad_request', t('main.remoteAi.planApprovalAnswerIsnt'));
      value = answer;
    } else {
      if (answer === 'room' || (typeof answer === 'string' && answer.startsWith('rule'))) throw refuse('mac_only', t('main.remoteAi.onlyChooseAlwaysAllow'));
      if (!['once', 'deny'].includes(answer)) throw refuse('bad_request', t('main.remoteAi.approvalAnswerIsntValid'));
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

  /** 설정이 바뀜: 폰들에 알리고, 폰 승인 스위치가 바뀌었으면 대기 중인 요청을 새 모양으로 다시 보냅니다. */
  settingsChanged() {
    const p = this.prefs();
    const before = this.lastPrefs;
    this.lastPrefs = p;
    if (before && before.remoteAi === p.remoteAi && before.remoteApprovals === p.remoteApprovals) return;
    this.event(null, 'settings', p);
    if (!p.remoteAi) { this.watchers.clear(); this.deps.askAbort?.(); return; }
    if (!before || before.remoteApprovals !== p.remoteApprovals) for (const item of this.deps.approvalItems() || []) this.approval(item, true);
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
    if (payload.begin) item = { streamId: payload.streamId, begin: true, kind: str(payload.kind, 20) };
    else if (payload.end) item = { streamId: payload.streamId, end: true };
    else if (Array.isArray(payload.changes)) {
      const changes = payload.changes.map((c) => slimChange(c, this.thought(scope, payload.streamId, c))).filter(Boolean);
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
    this.toWatchers(scope, 'activity', { activity: activity ? { label: str(activity.label, 200), progress: str(activity.progress, 200), ...(activity.why ? { why: str(activity.why, 40) } : {}) } : null });
  }

  /** 기록에 줄이 생김(답·오류·내 말): 진행이 끝난 뒤의 줄이 늦게 닿지 않게 묶어 둔 조각을 먼저 보냅니다. */
  entry(scope, entry) {
    if (!entry || !SHOWN.has(entry.type)) return;
    this.flush(scope);
    this.toWatchers(scope, 'entry', { entry: slimEntry(entry) });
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
    incoming: (Array.isArray(f?.incoming) ? f.incoming : []).slice(0, 10).map((x) => ({ taskId: num(x.taskId), title: title(x.title), why: ['new', 'answers', 'resume'].includes(x.why) ? x.why : 'new', ...sid(x.stageId) })).filter((x) => x.taskId),
    confirming: num(f?.confirming), confirmingTitle: title(f?.confirmingTitle),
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
  const platforms = Array.isArray(w.platforms) ? { platforms: w.platforms.slice(0, 20).filter((p) => isChatPlatform(p?.id)).map((p) => ({ id: p.id, name: String(p.name || p.id).slice(0, 40), ok: !!p.ok, connected: p.connected !== false, available: !!p.available, login: ['needed', 'unknown'].includes(p.login) ? p.login : '', ...(p.why ? { why: String(p.why).slice(0, 200) } : {}) })), switchBusy: String(w.switchBusy || '').slice(0, 200) } : {};
  const kindOf = (k) => (k === 'external' ? 'external' : 'members');
  return { ...base, ...(['offered', 'running', 'failed', 'done'].includes(w.collaborationStart) ? { collaborationStart: w.collaborationStart } : {}), ...(w.sharedNotice ? { sharedNotice: kindOf(w.sharedNotice) } : {}), ...(w.memoryTaint ? { memoryTaint: kindOf(w.memoryTaint) } : {}), mode: w.mode === 'worktree' ? 'worktree' : 'direct', branch: String(w.branch || '').slice(0, 120), platform: String(w.platform || '').slice(0, 40), state: String(w.state || 'idle').slice(0, 20),
    bytes: Number(w.bytes) || 0, ...(w.more ? { more: true } : {}), ...(w.sizing ? { sizing: true } : {}), hidden: (Array.isArray(w.hidden) ? w.hidden : []).slice(0, 5).map((h) => String(h).slice(0, 120)), missing: !!w.missing, linkChanged: !!w.linkChanged, ...(w.elsewhere ? { elsewhere: typeof w.elsewhere === 'string' ? w.elsewhere.slice(0, 60) : true } : {}), migrated: !!w.migrated, ...platforms };
}

export function slimRow(r) {
  if (!r || typeof r !== 'object' || typeof r.key !== 'string' || r.archived || r.channel) return null;
  return {
    key: r.key, ai: str(r.ai, 20), name: str(r.name || r.title, 200), cwd: str(r.cwd, 2000), at: r.at || null,
    // 그 대화에서 고른 모델을 함께 보냅니다(고른 적이 없으면 비워 둡니다).
    ...(typeof r.model === 'string' && r.model ? { model: str(r.model, 300) } : {}),
    ...(r.busy ? { busy: true } : {}), ...(r.pinned ? { pinned: true } : {}), ...(r.unreadReply ? { unread: true } : {}), ...(r.fresh ? { fresh: true } : {}),
    ...(r.locked ? { locked: str(r.locked, 200) } : {}), ...(r.home ? { home: true } : {}),
    // 목록 꼬리(설계 agent-visibility 3.1): 한도 기다림과 차례 없이 도는 백그라운드 작업 수
    ...(r.limitWait && typeof r.limitWait.state === 'string' ? { limitWait: { state: str(r.limitWait.state, 20), resetAt: Number(r.limitWait.resetAt) > 0 ? Math.round(Number(r.limitWait.resetAt)) : null } } : {}),
    ...(Number(r.bgTasks) > 0 ? { bgTasks: Math.min(99, Number(r.bgTasks)) } : {}),
    // 진행 중 경과 시간 꼬리(단계 C G2): 지금 도는 차례가 시작된 시각(ms)
    ...(r.busy && Number(r.busyAt) > 0 ? { busyAt: Math.round(Number(r.busyAt)) } : {}),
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
