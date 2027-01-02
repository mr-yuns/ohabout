// 화면(렌더러)에서 온 값을 메인 프로세스가 그대로 믿지 않도록 확인하는 곳입니다(순수 함수).
// 화면에서 스크립트가 한 번이라도 실행되면 이 통로로 무엇이든 보낼 수 있으므로, 번호·경로·주소·설정 키를 모두 여기서 좁힙니다.
import { CHAT_PLATFORM_IDS, isAcpPlatform, isChatPlatform } from './agentPlatforms.mjs';
import { homedir } from 'node:os';
import { realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { normalizeLimits } from './limits.mjs';
import { usageWarnAt } from './usage.mjs';
import { notifyHoursOf, keywordList } from './notifyRules.mjs';
import { cleanAiOptions } from './aiOptions.mjs';
import { soloNo, parseSolo } from './soloScope.mjs';
import { parseSlashInput, validCommandName } from './aiCommands.mjs';
import { ASK_QUOTE_CHARS, cleanQuotes, quoteIssue, quoteProblem } from './quotes.mjs';
import { cleanChatGroups } from './chatGroups.mjs';
import { cleanSetting, cleanTheme } from '../core/settings.mjs';
import { APP_ICON_IDS } from '../core/appIcon.mjs';
import { LANGUAGE_SETTINGS } from '../core/i18n/locale.mjs';
import { t as tr } from '../core/i18n/index.mjs';

const bad = (message) => {
  const e = new Error(message);
  e.code = 'bad_input';
  e.local = true; // 우리가 쓴 안내(화면에 그대로 보여 줘도 되는 글)
  return e;
};

/** 방 번호: 양의 정수만(경로 조각이나 __proto__ 같은 글자를 넣을 수 없게). */
export function roomNo(value) {
  const id = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) throw bad(tr('main.ipcGuard.channelDirectMessageNumber'));
  return id;
}

/** 글·파일·질문 번호: 양의 정수만. */
// what 은 필드 이름의 id(main.field.*)예요. 문장 하나를 키 하나로 만들어 조사도 사전이 골라요.
const fieldOf = (what) => tr(`main.field.${what}`);

export function idNo(value, what = 'number') {
  const id = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) throw bad(tr('main.ipcGuard.invalidField', { field: fieldOf(what) }));
  return id;
}

export const FEEDBACK_FILE_MAX = 100 * 1024 * 1024;
export const FEEDBACK_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'mov', 'webm'];
/**
 * 개선 요청 첨부(이미지·동영상): 허용한 확장자와 크기(하나에 100MB)만 받습니다. 종류는 확장자로 정하고 화면이 보낸 값은 쓰지 않습니다.
 * (내용이 확장자와 맞는지는 방 서버가 앞부분 바이트로 한 번 더 확인합니다.)
 * @returns {{ name: string, ext: string, bytes: Buffer }}
 */
export function feedbackFile(file) {
  if (!file || typeof file !== 'object' || !(file.bytes instanceof ArrayBuffer || ArrayBuffer.isView(file.bytes))) throw bad(tr('main.app.fileUploadIsntValid'));
  const name = feedbackFileName(file.name);
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  if (!FEEDBACK_EXTS.includes(ext)) throw bad(tr('main.ipcGuard.onlyImagesVideosUploaded'));
  const bytes = file.bytes instanceof ArrayBuffer ? Buffer.from(file.bytes) : Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
  if (!bytes.length) throw bad(tr('main.ipcGuard.emptyFilesCantUploaded'));
  if (bytes.length > FEEDBACK_FILE_MAX) throw bad(tr('main.ipcGuard.files100Mb'));
  return { name, ext, bytes };
}
/** 개선 요청 첨부의 이름: 경로 조각·제어 문자·글자 방향을 뒤집는 문자를 지우고 120자로 자릅니다. */
export function feedbackFileName(raw) {
  const clean = stripBidi(String(raw || '').normalize('NFC')).replace(/[\u0000-\u001f\u007f\u200b-\u200d\u2060\ufeff]/g, ' ');
  const base = clean.split(/[\\/]/).pop().replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  const dot = base.lastIndexOf('.');
  return base.length > 120 && dot > 0 ? `${base.slice(0, 120 - (base.length - dot))}${base.slice(dot)}` : base.slice(0, 120);
}

/** 방 서버의 첨부 파일 번호: 16진수 글자만(서버가 무작위로 만든 값). 경로 조각을 넣을 수 없습니다. */
export function fileNo(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8,64}$/.test(value)) throw bad(tr('main.ipcGuard.fileNumberIsntValid'));
  return value;
}

/** 0 도 받는 번호(안 읽은 구간의 시작, 보고 있는 방 없음 등). */
export function countNo(value) {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n) || n < 0) throw bad(tr('main.ipcGuard.numberIsntValid'));
  return n;
}

export function text(value, max, what = 'content') {
  const s = value === undefined || value === null ? '' : String(value);
  if (s.length > max) throw bad(tr('main.ipcGuard.fieldTooLong', { field: fieldOf(what) }));
  return s;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function uuid(value, what = 'number') {
  if (typeof value !== 'string' || !UUID.test(value)) throw bad(tr('main.ipcGuard.invalidField', { field: fieldOf(what) }));
  return value;
}

// ---------- 작업 흐름(할 일·제안·결과). 글자 수는 내용 계층(content.mjs)의 한도와 같습니다.
const TASK_STATUSES = ['todo', 'doing', 'waiting', 'done', 'dropped'];

/** 진행 단계 번호: 서버가 만든 짧은 글자(영문·숫자·-·_)만. */
export function stageNo(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(value)) throw bad(tr('main.ipcGuard.progressStageIsntValid'));
  return value;
}
// 단계를 넘기면서 함께 지목하는 다음 담당자(선택): 없으면 null, 있으면 { targetId, suggest? } 만 남깁니다.
export function advanceNext(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw bad(tr('main.ipcGuard.progressStageIsntValid'));
  const suggest = value.suggest === undefined ? null : value.suggest;
  if (suggest !== null && suggest !== 'fresh' && suggest !== 'handoff') throw bad(tr('main.ipcGuard.progressStageIsntValid'));
  return { targetId: idNo(value.targetId), ...(suggest ? { suggest } : {}) };
}

// 할 일 한 줄: 제목은 한 줄 200자, 메모는 2,000자.
function taskTitle(value) {
  const title = text(value, 200, 'todo').replace(/\s+/g, ' ').trim();
  if (!title) throw bad(tr('main.ipcGuard.enterDo'));
  return title;
}

/** 올릴 할 일 목록: [{ stageId, title, note?, ownerId? }] 1~20개. byAi 는 화면이 정하지 못합니다(사람이 올린 것). */
export function taskItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 20) throw bad(tr('main.ipcGuard.post20DosOnce'));
  return items.map((it) => {
    if (!it || typeof it !== 'object') throw bad(tr('main.ipcGuard.doIsntValid'));
    return { stageId: stageNo(it.stageId), title: taskTitle(it.title), note: text(it.note, 2000, 'note'), ...(it.ownerId === undefined ? {} : { ownerId: idNo(it.ownerId, 'assigneeNo') }) };
  });
}

/** 할 일 고치기: 상태·제목·메모·기다리는 질문·순서 가운데 준 것만. */
export function taskPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw bad(tr('main.ipcGuard.contentEditIsntValid'));
  const out = {};
  if (patch.expectedRevision !== undefined) {
    if (!Number.isSafeInteger(patch.expectedRevision) || patch.expectedRevision < 0) throw bad(tr('main.ipcGuard.doVersionIsntValid'));
    out.expectedRevision = patch.expectedRevision;
  }
  if (patch.status !== undefined) {
    if (!TASK_STATUSES.includes(patch.status)) throw bad(tr('main.ipcGuard.doStatusIsntValid'));
    out.status = patch.status;
  }
  if (patch.title !== undefined) out.title = taskTitle(patch.title);
  if (patch.note !== undefined) out.note = text(patch.note, 2000, 'note');
  if (patch.handoff !== undefined) out.handoff = text(patch.handoff, 4000, 'handoffBody');
  if (patch.questionId !== undefined) out.questionId = patch.questionId === null ? null : idNo(patch.questionId, 'questionNo');
  if (patch.ownerId !== undefined) out.ownerId = idNo(patch.ownerId, 'assigneeNo'); // 맡을 사람 바꾸기(맡지 않기·내가 맡기)
  if (patch.order !== undefined) {
    if (!Number.isSafeInteger(patch.order) || patch.order < 0 || patch.order > 1e6) throw bad(tr('main.ipcGuard.orderIsntValid'));
    out.order = patch.order;
  }
  if (!Object.keys(out).length || (Object.keys(out).length === 1 && Object.hasOwn(out, 'expectedRevision'))) throw bad(tr('main.ipcGuard.theresNothingChange'));
  return out;
}

// 고친 질문 목록: [{ to: 구성원 번호, text }] 3개까지.
function flowQuestions(list) {
  if (!Array.isArray(list) || list.length > 3) throw bad(tr('main.ipcGuard.post3Questions'));
  return list.map((q) => {
    if (!q || typeof q !== 'object') throw bad(tr('main.ipcGuard.questionIsntValid'));
    return { to: idNo(q.to, 'recipient'), text: text(q.text, 2000, 'question') };
  });
}

/** 제안 승인 때 고친 목록: { items?: [{ title, note? }], questions?: [{ to, text }] }. 주지 않은 것은 제안 그대로 씁니다. */
/** 맡겨진 할 일을 승인할 때 고친 제목·메모(준 것만). */
export function assignedEdit(edited) {
  if (edited === undefined || edited === null) return {};
  if (typeof edited !== 'object' || Array.isArray(edited)) throw bad(tr('main.app.editedContentIsntValid'));
  if (edited.expectedRevision !== undefined && (!Number.isSafeInteger(edited.expectedRevision) || edited.expectedRevision < 0)) throw bad(tr('main.ipcGuard.doVersionIsntValid'));
  return {
    ...(edited.title !== undefined ? { title: taskTitle(edited.title) } : {}),
    ...(edited.note !== undefined ? { note: text(edited.note, 2000, 'note') } : {}),
    ...(edited.expectedRevision !== undefined ? { expectedRevision: edited.expectedRevision } : {}),
  };
}

export function planEdit(edited) {
  if (edited === undefined || edited === null) return {};
  if (typeof edited !== 'object' || Array.isArray(edited)) throw bad(tr('main.app.editedContentIsntValid'));
  const out = {};
  if (edited.items !== undefined) {
    if (!Array.isArray(edited.items) || edited.items.length > 20) throw bad(tr('main.ipcGuard.post20DosOnce'));
    out.items = edited.items.map((it) => {
      if (!it || typeof it !== 'object') throw bad(tr('main.ipcGuard.doIsntValid'));
      // ownerId: 나눠 맡을 사람(같은 역할 구성원). 없거나 null 이면 나.
      return { title: taskTitle(it.title), note: text(it.note, 2000, 'note'), ...(it.ownerId !== undefined && it.ownerId !== null ? { ownerId: idNo(it.ownerId, 'assigneeNo') } : {}) };
    });
  }
  if (edited.questions !== undefined) {
    if (!Array.isArray(edited.questions) || edited.questions.length > 2) throw bad(tr('main.ipcGuard.suggestionIncludeTwoQuestions'));
    out.questions = flowQuestions(edited.questions);
    if (out.questions.some(q => !q.text)) throw bad(tr('main.ipcGuard.enterQuestion'));
  }
  return out;
}

/** 결과 승인 때 고친 내용: { share?: 방에 올릴 글, handoff?: 넘길 내용, questions?: [{ to, text }], answer?: 내 AI가 나에게 물은 것에 단 답 }. */
export function resultEdit(edited) {
  if (edited === undefined || edited === null) return {};
  if (typeof edited !== 'object' || Array.isArray(edited)) throw bad(tr('main.app.editedContentIsntValid'));
  const out = {};
  if (typeof edited.basisStamp === 'string' && /^[a-f0-9]{16}$/.test(edited.basisStamp)) out.basisStamp = edited.basisStamp;
  if (edited.share !== undefined) out.share = text(edited.share, 20000, 'postBody');
  if (edited.handoff !== undefined) out.handoff = text(edited.handoff, 4000, 'handoffBody');
  if (edited.questions !== undefined) out.questions = flowQuestions(edited.questions);
  if (edited.answer !== undefined) out.answer = text(edited.answer, 4000, 'answer');
  return out;
}

// 방 서버 요청 주소 확인은 방 핵심(app/core/apiPath.mjs)에 있습니다(폰 앱과 같이 씀). 여기서는 그대로 다시 내보냅니다.
export { checkApi, sameOrigin } from '../core/apiPath.mjs';

/**
 * 화면이 보낸 글 고치기(PATCH /api/rooms/:방/messages/:글)에서는 번역 칸(l10n)을 떼요. 사람이 고친 글은 그 사람의 말이고,
 * 번역 칸을 새로 실어 고치는 것은 메인 프로세스가 고치는 앱 카드뿐이에요(core/l10n.mjs, content.mjs #sealEdit).
 */
export function withoutEditL10n(method, path, body) {
  if (String(method).toUpperCase() !== 'PATCH' || !/^\/api\/rooms\/\d+\/messages\/\d+$/.test(String(path).split('?')[0])) return body;
  if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'l10n')) return body;
  const { l10n, ...rest } = body;
  return rest;
}

/** 화면이 일반 API 통로로 계정 삭제 요청(조회 말고 보내기)을 직접 보내지 못하게 합니다. 삭제는 account:delete 로만 합니다. */
export function isAccountDeletionSend(method, path) {
  return String(method).toUpperCase() !== 'GET' && String(path).split('?')[0] === '/api/me/account-deletion';
}

/** Claude·Codex 의 CLI 파일·명령을 직접 쓰는 기능(지침 파일·MCP·다른 앱 대화 가져오기 등)의 AI 이름: claude·codex 만. ACP 에이전트는 그 기능이 없어(플랫폼 차이) 받지 않아요. */
export function aiNo(value) {
  if (value !== 'claude' && value !== 'codex') throw bad(tr('main.app.platformNameIsntValid'));
  return value;
}

/** 대화로 쓰는 AI: Claude·Codex 와 ACP 플랫폼 모두(electron/agentPlatforms.mjs). 홈 대화·채널의 내 AI 가 같은 규칙이에요. */
export function homeAiNo(value) {
  if (!isChatPlatform(value)) throw bad(tr('main.app.platformNameIsntValid'));
  return value;
}

// 홈 대화는 그 대화에, 방에서는 방 범위에 저장합니다.
export function aiOptionScope(ai, raw, soloStore, rooms) {
  if (raw == null) return null;
  if (typeof raw !== 'object') throw bad(tr('main.app.scopeIsntValid'));
  if (raw.key !== undefined) {
    const key = soloNo(raw.key);
    const p = parseSolo(key);
    const meta = soloStore.get(key);
    // 그 대화의 에이전트와 요청의 AI 가 같아야 합니다(다른 에이전트의 설정을 이 대화에 쓰거나 이 대화의 세션에 보내지 않게).
    if ((meta?.ai || p.ai) !== ai) throw bad(tr('main.ipcGuard.settingDoesntMatchTasks'));
    // Claude·Codex 앱에서 시작해 ohabout 에서 아직 보내지 않은 대화는 ohabout 기록(meta)이 없어요. 그래도 그 대화의 설정을 고를 수 있어요(저장할 때 기록을 만듦).
    // 새 대화(new-)와 ACP 대화는 ohabout 이 만들 때 기록이 생기므로, 기록이 없으면 사라진 대화예요.
    if (!meta && (p.fresh || isAcpPlatform(p.ai))) throw bad(tr('main.ipcGuard.couldntFindTaskSelect'));
    return { key };
  }
  const roomId = roomNo(raw.roomId);
  if (!rooms.has(roomId)) throw bad(tr('main.ipcGuard.isntChannelDirectMessage'));
  // use 'bot': 채널 봇 전용 모델 칸(botOptions). 아니면 에이전트(내 AI)의 칸.
  return raw.use === 'bot' ? { roomId, use: 'bot' } : { roomId };
}

/** @파일 멘션의 검색 글자: 글자만, 200자까지, 제어 문자는 받지 않습니다(빈 글자는 전체 목록). */
export function mentionQuery(value) {
  if (value !== undefined && value !== null && typeof value !== 'string') throw bad(tr('main.ipcGuard.searchTextIsntValid'));
  const s = String(value || '');
  if (s.length > 200 || /[\u0000-\u001f]/.test(s)) throw bad(tr('main.ipcGuard.searchTextIsntValid'));
  return s;
}

/** 내 AI 세부 설정: 그 AI 의 아는 키(모델·추론 강도·속도 등)와 정해진 값 모양만 받습니다. 그 밖의 옵션은 넣을 수 없습니다. */
export function aiOptionsPatch(ai, raw) {
  try {
    // Claude·Codex 와 ACP 플랫폼(홈 대화만): ACP 는 모델·승인 방식·에이전트 설정(config) 모양만 받습니다(aiOptions.mjs 의 cleanAcpOptions).
    return cleanAiOptions(isAcpPlatform(ai) ? ai : aiNo(ai), raw);
  } catch (e) {
    throw bad(e.message);
  }
}

/**
 * "내 AI" 입력칸에서 "/" 목록으로 고른 명령인지: { command: true, ai } 를 함께 보냈고 글이 "/이름" 으로 시작할 때만입니다.
 * @returns {{ ai: string, name: string } | null}
 */
export function slashRequest(body, opts) {
  if (!opts || typeof opts !== 'object' || opts.command !== true) return null;
  const parsed = parseSlashInput(body);
  if (!parsed || !validCommandName(parsed.name)) throw bad(tr('main.ipcGuard.commandNameIsntValid'));
  return { ai: aiNo(opts.ai), name: parsed.name };
}

/** 명령인지 메인이 가릴 글({ command: 'check', ai }): 화면이 아직 목록을 읽을 수 없던 "/이름 …". 명령 모양이 아니면 null(보통 글). */
export function slashCheck(body, opts) {
  if (!opts || typeof opts !== 'object' || opts.command !== 'check') return null;
  const parsed = parseSlashInput(body);
  return parsed && validCommandName(parsed.name) ? { ai: aiNo(opts.ai), name: parsed.name } : null;
}

/** 앱 명령으로 부르는 Codex 기능(압축·검토·AGENTS.md 만들기): { op } 가 정해진 이름일 때만. 없으면 ''. */
export function opRequest(opts) {
  if (!opts || typeof opts !== 'object' || opts.op === undefined) return '';
  if (!['compact', 'review', 'init', 'goal'].includes(opts.op)) throw bad(tr('main.ipcGuard.commandNameIsntValid'));
  return opts.op;
}

/**
 * Codex /review 의 검토 대상(review/start 의 target): 커밋하지 않은 변경 · 기준 브랜치와 비교 · 특정 커밋. 없으면 null.
 * 브랜치 이름과 커밋 번호는 git 이 쓰는 모양만 받습니다(옵션처럼 보이는 - 로 시작하는 이름은 받지 않음).
 */
export function reviewTargetInput(opts) {
  const t = opts && typeof opts === 'object' ? opts.target : undefined;
  if (t === undefined || t === null) return null;
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw bad(tr('main.ipcGuard.reviewTargetIsntValid'));
  if (t.type === 'uncommittedChanges') return { type: 'uncommittedChanges' };
  if (t.type === 'baseBranch' && typeof t.branch === 'string' && /^(?!-)[\w./@+-]{1,200}$/.test(t.branch) && !t.branch.includes('..')) return { type: 'baseBranch', branch: t.branch };
  if (t.type === 'commit' && typeof t.sha === 'string' && /^[0-9a-f]{7,64}$/i.test(t.sha)) return { type: 'commit', sha: t.sha, ...(typeof t.title === 'string' && t.title.trim() ? { title: t.title.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) } : {}) };
  throw bad(tr('main.ipcGuard.reviewTargetIsntValid'));
}

// "내 AI" 입력칸에 붙인 고른 글(방의 대화에서 고른 글). 없으면 빈 목록, 모양이 맞지 않거나 상한을 넘으면 보내지 않습니다.
export function quotesInput(opts) {
  const raw = opts && typeof opts === 'object' ? opts.quotes : undefined;
  if (raw === undefined || raw === null || (Array.isArray(raw) && !raw.length)) return [];
  // 내 작업 공간에만 들어가는 글이라 사람에게 보내는 질문(QUOTE_CHARS)보다 넉넉한 상한을 씁니다.
  const issue = quoteIssue(raw, ASK_QUOTE_CHARS);
  if (issue) throw Object.assign(bad(quoteProblem(raw, undefined, ASK_QUOTE_CHARS)), { key: issue.key, params: issue.params }); // 메시지는 한국어, 화면은 열쇠로 보는 사람 언어로 그려요
  return cleanQuotes(raw, ASK_QUOTE_CHARS);
}

// 예전 실험실 키(labBookmarks·labCompact·labPopout·labRewrite)는 더 받지 않습니다(북마크·방 별도 창·AI 문장 다듬기는 늘 켜진 정식 기능, 대화 간격은 compactChat).
// askAi: ⌘K 의 AI에게 묻기(기본 켜짐) · askAiNoticed: 처음 쓸 때의 안내를 본 에이전트와 안내 판(이 Mac 의 계정별, 기본 에이전트가 바뀌면 다시 안내). remoteAi: 폰에서 내 AI 쓰기(원격 내 AI, 기본 켜짐) · remoteApprovals: 폰에서도 승인 받기(기본 켜짐). docs/remote-ai.md
// mediaOriginal: 사진·동영상을 원본으로 보내기(기본 꺼짐 = 보통 화질, 이 Mac 에만. src/lib/videoFit.js)
const BOOL_PREFS = ['reviewBeforeShare', 'notifications', 'dnd', 'dockBadge', 'dockBounce', 'linkPreview', 'investigateWithMySettings', 'aiAutoAnswer', 'compactChat', 'flowAutoJoin', 'remoteAi', 'remoteApprovals', 'windowVibrancy', 'askAi', 'aiAutoResume', 'aiTaskSummaries', 'mediaOriginal'];
/**
 * 없앤 설정 키(3a-2): 흐름 작업이 작업 공간으로 옮겨 가며 "ACP 에이전트로 남의 글 다루기" 스위치를 없앴어요. 옛 설정 파일에 남은 값은 읽을 때 버려요(prefsNow·시작 때 한 번 지움).
 */
export const RETIRED_PREFS = Object.freeze(['acpOthersRuns']);
export const withoutRetiredPrefs = (prefs) => Object.fromEntries(Object.entries(prefs && typeof prefs === 'object' ? prefs : {}).filter(([k]) => !RETIRED_PREFS.includes(k)));
/** 대화 간격 줄이기: 새 키(compactChat)를 정했으면 그 값, 아니면 실험실 때의 값(labCompact)을 이어받습니다. */
export const compactChatOf = (prefs) => (typeof prefs?.compactChat === 'boolean' ? prefs.compactChat : prefs?.labCompact === true);

/** 방 설정에서 "질문 조사 때 방의 최근 대화 참고"를 켜는 요청인지: 켤 때만 메인 프로세스의 확인 창을 거칩니다(끄는 쪽은 바로 적용). */
export const turnsOnQuestionContext = (method, path, body) => method === 'PATCH' && /^\/api\/rooms\/\d+$/.test(String(path)) && body?.questionContext === true;
/** 서비스 봇 전용 IPC나 Mac 실행기가 처리하는 쓰기 요청. 화면의 일반 API 통로에서는 받지 않아요. */
export function isServiceBotControlApi(method, path, body) {
  if (method === 'PATCH') return body?.sealed !== undefined && /^\/api\/svc-bots\/\d+(?:\/triggers\/\d+)?$/.test(path);
  return method === 'POST' && /^\/api\/svc-bots\/(?:ext-asks\/[A-Za-z0-9_-]{22}|runs\/\d+\/reply)$/.test(path);
}
export const questionContextNotice = () => tr('main.ipcGuard.questionContextNotice');

/**
 * 바꾸려는 설정 가운데 "지키는 힘을 낮추는 것"을 골라 설명을 돌려줍니다. 이런 변경은 메인 프로세스의 확인 창을 거칩니다
 * (화면에서 스크립트가 돌아도 몰래 낮출 수 없게). 높이는 쪽(먼저 확인 켜기, 한도 줄이기)은 바로 적용합니다.
 * @param {object} before 지금 설정(한도는 맞춰진 값) @param {object} patch cleanPrefs 를 거친 변경
 * @returns {string[]} 낮추는 변경의 설명(없으면 빈 배열)
 */
export function loweredSecurity(before, patch) {
  const out = [];
  if (patch.investigateWithMySettings === true && !before.investigateWithMySettings) out.push(tr('main.ipcGuard.settingsAlsoIncludedWhen'));
  if (patch.reviewBeforeShare === false && before.reviewBeforeShare) out.push(tr('main.ipcGuard.botWorkAreaAnswers'));
  // 원격 내 AI 의 두 스위치는 기본이 켜짐이라, 꺼 두었다가 다시 켤 때만 묻습니다(값이 없으면 켜짐으로 봄).
  if (patch.remoteAi === true && before.remoteAi === false) out.push(tr('main.ipcGuard.workAreaUsedPhone'));
  if (patch.remoteApprovals === true && before.remoteApprovals === false) out.push(tr('main.ipcGuard.alsoApprovePhone'));
  if (patch.limits) {
    const cur = normalizeLimits(before.limits);
    const label = { perAskerPerHour: tr('main.ipcGuard.perPersonQuestionLimit'), totalPerHour: tr('main.ipcGuard.hourlyResearchLimit'), concurrent: tr('main.ipcGuard.concurrentResearchLimit') };
    for (const key of Object.keys(label)) if (patch.limits[key] > cur[key]) out.push(tr('main.ipcGuard.raises', { label: label[key], cur: cur[key], patch: patch.limits[key] }));
  }
  return out;
}

/**
 * 지키는 힘을 낮추는 변경의 확인 창(DM-221): 하나만 바꾸면 그 스위치의 이름으로 묻고(무엇을 바꾸는지 제목만 봐도 알게), 여럿이면 묶어서 물어요.
 * lines: loweredSecurity 결과. → confirmBox 에 그대로 넘기는 { message, approve? }
 */
export function loweredAsk(patch, lines) {
  const one = lines.length === 1 && ['investigateWithMySettings', 'reviewBeforeShare', 'remoteAi', 'remoteApprovals'].find((k) => k in patch && typeof patch[k] === 'boolean');
  if (!one || patch.limits) return { message: tr('main.app.changeSettingsLowerProtection', { join: lines.join(' ') }) };
  return { message: `${tr(`main.ipcGuard.ask.${one}`)} ${lines[0]}`, approve: tr(`main.ipcGuard.go.${one === 'reviewBeforeShare' ? 'off' : 'on'}`) };
}

// 기본 AI: 새 방·초대받은 방에서 묻지 않고 쓸 도구. 아직 고르지 않았으면 값이 없습니다(화면에는 빈 글자로 줌).
// 기본 AI: Claude·Codex 와 ACP 에이전트(채널의 내 AI 로도 씀), 사용 안 함
export const DEFAULT_AI_VALUES = [...CHAT_PLATFORM_IDS, 'none'];
export const defaultAiOf = (prefs) => (DEFAULT_AI_VALUES.includes(prefs?.defaultAi) ? prefs.defaultAi : '');

/** 즐겨찾기한 사람 목록(저장된 값을 정리해 돌려줌) */
export const favoritePeopleOf = (list) => (Array.isArray(list) ? [...new Set(list.filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500) : []);

/** 설정 바꾸기: 아는 키만, 정해진 종류의 값만 받습니다. */
export function cleanPrefs(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return out;
  for (const key of BOOL_PREFS) if (typeof patch[key] === 'boolean') out[key] = patch[key];
  if (patch.defaultAi === '' || DEFAULT_AI_VALUES.includes(patch.defaultAi)) out.defaultAi = patch.defaultAi; // 빈 글자: 아직 정하지 않음(처음 설정의 '나중에 선택하기')
  if (typeof patch.askAiNoticed === 'string' && patch.askAiNoticed.length <= 40) out.askAiNoticed = patch.askAiNoticed;
  // 즐겨찾기한 사람(사용자 번호 목록, 중복·잘못된 값은 버림)
  if (Array.isArray(patch.favoritePeople)) out.favoritePeople = [...new Set(patch.favoritePeople.filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  // 대화 그룹(칩)과 고른 칩
  if (Array.isArray(patch.chatGroups)) out.chatGroups = cleanChatGroups(patch.chatGroups);
  if (typeof patch.chatGroupSel === 'string' && patch.chatGroupSel.length <= 40) out.chatGroupSel = patch.chatGroupSel;
  // 다이렉트 메시지 목록에서 고른 그룹(채널 목록의 chatGroupSel 과 따로, 이 Mac 에만)
  if (typeof patch.dmGroupSel === 'string' && patch.dmGroupSel.length <= 40) out.dmGroupSel = patch.dmGroupSel;
  // 화면 테마(밝기·강조색): 계정에 저장해 Mac·폰이 함께 씁니다(core/settings.mjs).
  if (patch.theme && typeof patch.theme === 'object' && !Array.isArray(patch.theme)) out.theme = cleanTheme(patch.theme);
  // 앱 아이콘(색): 이 Mac 에만 둡니다(core/appIcon.mjs). 모르는 값은 버립니다.
  if (APP_ICON_IDS.includes(patch.appIcon)) out.appIcon = patch.appIcon;
  // 앱 언어(auto 또는 등록된 언어 팩 코드): 계정에 저장해 Mac·폰이 각자 이 값으로 실제 언어를 정해요(core/settings.mjs). 모르는 값은 버립니다.
  if (LANGUAGE_SETTINGS.includes(patch.language)) out.language = patch.language;
  // 옛 게임 심판 허용(gameReferee)과 봇 설정(bot: "다른 사람이 내 봇 부르기"의 기본값): 계정에 저장해 Mac·폰·방 서버가 함께 봐요(core/settings.mjs).
  if (patch.gameReferee && typeof patch.gameReferee === 'object' && !Array.isArray(patch.gameReferee)) out.gameReferee = cleanSetting('gameReferee', patch.gameReferee).value;
  if (patch.bot && typeof patch.bot === 'object' && !Array.isArray(patch.bot)) out.bot = cleanSetting('bot', patch.bot).value;
  // 처음 설정 진행(onboarding): 계정에 저장해 Mac·폰이 함께 봐요(core/settings.mjs, core/onboarding.mjs).
  if (patch.onboarding && typeof patch.onboarding === 'object' && !Array.isArray(patch.onboarding)) out.onboarding = cleanSetting('onboarding', patch.onboarding).value;
  if (patch.defaultFolder === '' || (typeof patch.defaultFolder === 'string' && patch.defaultFolder.startsWith('/') && !/[\u0000-\u001f]/.test(patch.defaultFolder))) out.defaultFolder = patch.defaultFolder;
  if (patch.limits && typeof patch.limits === 'object') out.limits = normalizeLimits(patch.limits);
  // 내 AI 사용량 경고를 시작하는 구간(%): 숫자만 받고 범위로 맞춥니다(usage.mjs).
  if (typeof patch.usageWarnAt === 'number' && Number.isFinite(patch.usageWarnAt)) out.usageWarnAt = usageWarnAt(patch.usageWarnAt);
  // 알림 받는 시간({ mode, start, end })과 키워드 알림(글자 목록): 모양을 맞춰 받습니다(notifyRules.mjs).
  if (patch.notifyHours && typeof patch.notifyHours === 'object' && !Array.isArray(patch.notifyHours)) out.notifyHours = notifyHoursOf(patch.notifyHours);
  if (Array.isArray(patch.notifyKeywords) || typeof patch.notifyKeywords === 'string') out.notifyKeywords = keywordList(patch.notifyKeywords);
  return out;
}

// 통째로 작업 폴더로 쓰면 안 되는 곳: 디스크 전체, 시스템 폴더, 홈 폴더 전체, 로그인·키가 든 폴더
const SYSTEM_DIRS = ['/System', '/Library', '/usr', '/bin', '/sbin', '/etc', '/var', '/private', '/opt', '/Applications', '/Volumes', '/Users', '/cores', '/dev', '/tmp'];
export const HOME_SECRET_DIRS = ['.ssh', '.aws', '.kube', '.gnupg', '.config', '.claude', '.codex', '.docker', '.azure', 'Library'];
const HOME_BROAD_DIRS = ['Desktop', 'Documents', 'Downloads'];

/**
 * 고른 폴더를 내 AI 의 작업 폴더로 써도 되는지 봅니다.
 * @returns {{ level: 'block'|'warn'|'ok', reason?: string }}
 */
// macOS 의 기본 디스크는 대소문자를 가리지 않아 /SYSTEM·/users/ME·~/LIBRARY 도 같은 곳입니다. 그래서 견줄 때는 소문자로 접어 봅니다(fold).
// 접으면 막는 쪽으로만 넓어집니다(괜찮던 폴더가 새로 막히는 것은 대소문자만 다른 위험 폴더뿐).
export function folderRisk(folder, home = homedir(), { fold = process.platform === 'darwin' } = {}) {
  if (typeof folder !== 'string' || !folder.startsWith('/') || /[\u0000-\u001f]/.test(folder)) return { level: 'block', reason: tr('main.ipcGuard.folderPathIsntValid') };
  const k = (x) => (fold ? x.toLowerCase() : x);
  const path = k(resolve(folder));
  const h = k(resolve(home));
  if (path === '/') return { level: 'block', reason: tr('main.ipcGuard.wholeDiskCantSelected') };
  if (path === h) return { level: 'block', reason: tr('main.ipcGuard.wholeHomeFolderCant') };
  if (h.startsWith(path + sep)) return { level: 'block', reason: tr('main.ipcGuard.folderContainsWholeHome') };
  for (const d of HOME_SECRET_DIRS) {
    const p = k(resolve(h, d));
    if (path === p || path.startsWith(p + sep)) return { level: 'block', reason: tr('main.ipcGuard.foldersSignInfoKeys', { dir: d }) };
  }
  // 홈·작업용 볼륨·임시 폴더 아래의 폴더는 괜찮지만, 시스템 폴더 자체나 그 아래는 막습니다.
  const underHome = path.startsWith(h + sep);
  if (!underHome) {
    for (const d of SYSTEM_DIRS) {
      if (path === k(d)) return { level: 'block', reason: tr('main.ipcGuard.systemFoldersCantSelected', { dir: d }) };
    }
    for (const d of ['/System', '/Library', '/usr', '/bin', '/sbin', '/etc', '/dev', '/cores']) {
      if (path.startsWith(k(d) + sep)) return { level: 'block', reason: tr('main.ipcGuard.foldersUnderSystemFolder', { dir: d }) };
    }
    if (/^\/(private\/)?(var|etc)(\/|$)/i.test(path) && !/^\/(private\/)?var\/folders\//i.test(path)) return { level: 'block', reason: tr('main.ipcGuard.foldersUnderSystemFolders') };
    if (/^\/Volumes\/[^/]+$/i.test(path)) return { level: 'warn', reason: tr('main.ipcGuard.wholeDiskAllFiles'), code: 'volume' };
    if (/^\/Users\/[^/]+$/i.test(path)) return { level: 'block', reason: tr('main.ipcGuard.anotherUsersWholeHome') };
  }
  for (const d of HOME_BROAD_DIRS) {
    if (path === k(resolve(h, d))) return { level: 'warn', reason: tr('main.ipcGuard.allPersonalFilesCould', { dir: d }), code: 'homeBroad', dir: d };
  }
  return { level: 'ok' };
}

const RISK_RANK = { ok: 0, warn: 1, block: 2 };
/**
 * 폴더 위험 수준을 적힌 경로와 실제 경로(realpath) 둘 다로 보고 더 높은 수준을 돌려줘요(3b 검토 H1).
 * ~/work 가 ~/Documents 를 가리키는 심볼릭 링크여도 warn 으로 봐요. 실제 경로를 구하지 못하면(없는 폴더 등) 닫힌 쪽(block)이에요.
 * 홈도 실제 경로로 한 번 더 봐요(홈 자체가 링크인 경우). 홈 대화(soloRunner)·채팅방 폴더 연결(main.mjs)이 같이 써요.
 */
export function folderRiskReal(folder, home = homedir(), { realpath = realpathSync } = {}) {
  let real;
  try { real = realpath(folder); } catch { return { level: 'block', reason: tr('main.ipcGuard.couldntFindFolderSelect') }; }
  let realHome = home;
  try { realHome = realpath(home); } catch {}
  let worst = { level: 'ok' };
  for (const r of [folderRisk(folder, home), folderRisk(real, realHome), folderRisk(real, home)]) if ((RISK_RANK[r.level] ?? 2) > (RISK_RANK[worst.level] ?? 0)) worst = r;
  return worst;
}

/**
 * 채팅방 추가 폴더 하나의 위험 수준(3b 검토 J1, 순수에 가깝게): 이미 연결해 둔 폴더(had)가 지금 없으면 적힌 경로만 보고(관계없는 저장이 막히지 않게),
 * 그 밖(새로 더하는 폴더·지금 있는 폴더)은 실제 경로로도 봐요(folderRiskReal). 다시 생긴 폴더는 실행 쪽이 읽기 전에 다시 봐요.
 */
export function extraFolderRisk(folder, { had = [], exists = () => true, home = homedir(), realpath = realpathSync } = {}) {
  return had.includes(folder) && !exists(folder) ? folderRisk(folder, home) : folderRiskReal(folder, home, { realpath });
}

/** 요청을 보낸 화면이 앱 자신의 화면(묶어 둔 index.html, 개발 실행이면 개발 서버)인지 봅니다. */
export function ownFrame(url, { indexUrl, devUrl = '' }) {
  const u = String(url || '');
  if (!u) return false;
  // 주소 표기(%20 같은 인코딩)가 달라도 같은 파일이면 같은 것으로 봅니다.
  const norm = (x) => {
    try {
      const parsed = new URL(x);
      return `${parsed.protocol}//${parsed.host}${decodeURIComponent(parsed.pathname)}`;
    } catch {
      return '';
    }
  };
  const bare = norm(u);
  if (bare && bare.startsWith('file:') && bare === norm(indexUrl)) return true;
  if (devUrl) {
    try {
      const from = new URL(u);
      const dev = new URL(devUrl);
      return ['http:', 'https:'].includes(dev.protocol) && from.protocol === dev.protocol
        && !from.username && !from.password && from.origin === dev.origin;
    } catch {
      return false;
    }
  }
  return false;
}

/** 앱 창의 탐색과 IPC 송신 프레임에 같은 주소 경계를 적용합니다. */
export function bindWindowNavigation(contents, allowed, openExternal) {
  contents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame && ownFrame(event.url, allowed)) return;
    event.preventDefault();
    if (event.isMainFrame && /^https?:\/\//i.test(event.url)) openExternal(event.url);
  });
  contents.on('will-redirect', (event) => {
    if (!event.isMainFrame || !ownFrame(event.url, allowed)) event.preventDefault();
  });
}

// 실행될 수 있는 파일 종류의 판단은 화면도 함께 쓰는 fileKinds.mjs 에 있습니다.
export { executableKind, blockedAttachKind, blockedAttachNotice } from './fileKinds.mjs';

// 승인 창·알림에 보일 글에서 글자 방향을 뒤집는 제어 문자를 지웁니다(명령이 다르게 보이지 않게).
export function stripBidi(value) {
  return String(value ?? '').replace(/[‪-‮⁦-⁩‎‏؜]/g, '');
}

/**
 * AI에게 묻기 요청(ask:start): 질문 글, 워크스페이스 번호(없으면 전체 보기), 이어서 묻기의 앞선 질문·답 쌍,
 * 보고 있는 채널(context)과 같은 창의 앞선 카드·확인된 번호(prior)만 받습니다. 고른 메시지 같은 다른 칸은 버려요.
 * 읽을 글은 메인 프로세스가 이 Mac 의 색인에서 정하고(화면이 범위를 넓힐 수 없음), 보는 채널·앞선 카드·확인된 번호도 묻기 세션이 다시 확인해요(askTools.createAskSession).
 * @returns {{ question: string, spaceId: number|null, turns: Array<{q: string, a: string}>, context: {roomId: number, threadId: number|null}|null,
 *   prior: {cards: Array<{id: string, kind: 'B'|'C'|'D', action: string, args: object, summary: string}>, known: {rooms: number[], people: number[], bots: number[]}}|null }}
 */
export function askRequest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad(tr('main.ipcGuard.checkWhatWantAsk'));
  const question = text(raw.question, 500, 'question').trim();
  if (!question) throw bad(tr('main.ipcGuard.enterWhatWantAsk'));
  const spaceId = raw.spaceId === undefined || raw.spaceId === null ? null : idNo(raw.spaceId, 'workspaceNo');
  const list = raw.turns === undefined || raw.turns === null ? [] : raw.turns;
  if (!Array.isArray(list) || list.length > 8) throw bad(tr('main.ipcGuard.checkEarlierQuestionsAnswers'));
  const turns = list.slice(-4).map((t) => ({ q: text(t?.q, 500, 'priorQuestion').trim(), a: text(t?.a, 8000, 'priorAnswer').trim() }));
  return { question, spaceId, turns, context: askContext(raw.context), prior: askPrior(raw.prior) };
}

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const ASK_PRIOR_CARDS = 8;
const ASK_KNOWN_MAX = 50;
const ASK_CARD_ACTION = /^[a-z][a-zA-Z.]{0,40}$/;

// 보고 있는 채널: { roomId, threadId|null }. 번호가 틀리면 묻기를 받지 않아요.
function askContext(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad(tr('main.ipcGuard.checkViewedChannel'));
  return { roomId: roomNo(raw.roomId), threadId: raw.threadId === undefined || raw.threadId === null ? null : idNo(raw.threadId, 'threadNo') };
}

// 앞선 카드 하나: 모양이 맞는 것만 그 다섯 칸으로 다시 만들어요(아니면 null 로 버림). 값(args)은 JSON 으로 옮겨 평범한 객체로 만들어요.
function askPriorCard(c) {
  if (!isPlain(c) || typeof c.id !== 'string' || !UUID.test(c.id) || !['B', 'C', 'D'].includes(c.kind)) return null;
  if (typeof c.action !== 'string' || !ASK_CARD_ACTION.test(c.action) || typeof c.summary !== 'string' || c.summary.length > 200 || !isPlain(c.args)) return null;
  let json;
  try { json = JSON.stringify(c.args); } catch { return null; }
  if (typeof json !== 'string' || json.length > 2000) return null;
  return { id: c.id, kind: c.kind, action: c.action, args: JSON.parse(json), summary: c.summary };
}

// 앞선 카드(8장까지)와 확인된 번호(채널·사람·봇 각각 양의 정수 50개까지). 틀린 카드·번호는 버리고 묻기는 받아요.
// 폰의 이어 묻기도 이 규칙 그대로예요(main.mjs remoteAsk.start 가 그 폰에 보낸 카드·번호로 다시 만든 뒤 여기로).
export function askPrior(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad(tr('main.ipcGuard.checkPriorCards'));
  const cards = (Array.isArray(raw.cards) ? raw.cards : []).map(askPriorCard).filter(Boolean).slice(0, ASK_PRIOR_CARDS);
  const ids = (v) => (Array.isArray(v) ? v.filter((x) => Number.isSafeInteger(x) && x > 0).slice(0, ASK_KNOWN_MAX) : []);
  const known = isPlain(raw.known) ? raw.known : {};
  return { cards, known: { rooms: ids(known.rooms), people: ids(known.people), bots: ids(known.bots) } };
}
