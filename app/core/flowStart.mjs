// 흐름 작업을 작업 공간에서 시작하기(docs/flow-design.md): 할 일이 와도 바로 시작하지 않고 담당자가 [시작]을 눌러야 돌아요.
// Mac(FlowPanel·WorkspacePanel)·폰(작업 공간 화면·방 화면)·메인 프로세스(확인 카드·알림)가 같은 문구·순서를 쓰게 한곳에 둬요.
// 채널 맥락이라 "AI"라는 말을 쓰지 않아요. 할 일 제목 뒤에는 조사를 붙이지 않게 「」로 감싸 문장을 지어요(제목의 받침을 알 수 없어서).
import { roomKind, roomKindLabel } from './roomTerms.mjs';
import { koT, i18nFor, LOCALES } from './i18n/index.mjs';
import { koLazy, memoByT } from './i18n/lazy.mjs';

// 글은 사전(flow.core)에 있고, 이 파일은 그 글을 보는 사람의 t 로 모아 줘요(flowStartText(t)). 기기를 떠나는 글(메인 프로세스가 폰에 보내는 까닭·알림·일지 줄)과
// 한국어 판 FLOW_START_TEXT 는 한국어로 남기는 줄(일지)에 그대로 써요. 글 그대로 맞춰 보는 isForeignReview 는 등록된 모든 언어의 글과 견줘요.
const FLOW_PLAIN = [
  'incomingTitle', 'autoLabel', 'autoHelp', 'startButton', 'noteButton', 'notePlaceholder', 'noteSend', 'noteCancel', 'noteSteered', 'noteQueued',
  'noteStarted', 'noteLeft', 'noteStale', 'confirming', 'started', 'cancelled', 'needWorkspace', 'chooseFirst', 'openAndStart', 'carryAndStart',
  'freshAndStart', 'foreignTitle', 'foreignRun', 'foreignAsk', 'foreignCancel', 'foreignNote', 'externalNote', 'foreignRunNote',
  'foreignAsk_default', 'foreignAsk_read-only', 'foreignAsk_', 'foreignReview', 'sharedNotice', 'sharedNoticeClose', 'foreignTask',
  'foreignPlatform', 'foreignFrom', 'waitingMine', 'push', 'busy', 'cardOpen', 'gone', 'macOnly', 'externalTitle', 'externalReview',
  'externalNotice', 'memoryNotice', 'memoryNoticeExternal', 'memoryOpen', 'memoryOk', 'memoryOnMac', 'checkInFlow', 'checkButton', 'checkOnMac', 'reviewShareHelp',
];
const DICT_KEY = { 'foreignAsk_default': 'foreignAskDefault', 'foreignAsk_read-only': 'foreignAskReadOnly', 'foreignAsk_': 'foreignAskOther' };
const FLOW_FN = {
  regateFailed: (why = '') => ({ why: why ? String(why).trim() : '' }),
  running: (title) => ({ title }),
  review: (title) => ({ title }),
  retryHint: (why) => ({ why }), // 한국어 전용(주 프로세스가 만든 Mac 알림): why 는 한국어 서술어라 영어 글은 쓰지 않아요
  waitingOther: (name) => ({ name }),
  checkRow: (title) => ({ title }),
};
const WHY_KEYS = ['new', 'answers', 'resume'];
const DROP_KEYS = ['stage_changed', 'bad_status', 'not_task_owner', 'no_task'];
const lazyGroup = (t, area, keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { enumerable: true, get: () => t(`flow.core.${area}.${k}`) }); return Object.freeze(o); };

/** 시작 줄·확인 카드 글 모음(보는 사람의 t). 글 이름은 사전 flow.core.* 와 같고, foreignAsk_ 로 시작하는 셋만 foreignAskDefault 처럼 이어 써요. */
export const flowStartText = memoByT((t) => {
  const o = {};
  for (const k of FLOW_PLAIN) Object.defineProperty(o, k, { enumerable: true, get: () => t(`flow.core.${DICT_KEY[k] || k}`) });
  for (const k of Object.keys(FLOW_FN)) o[k] = (...a) => t(`flow.core.${k}`, FLOW_FN[k](...a));
  o.why = lazyGroup(t, 'why', WHY_KEYS);
  o.noteDropped = lazyGroup(t, 'noteDropped', DROP_KEYS);
  return Object.freeze(o);
});
export const FLOW_START_TEXT = koLazy(() => flowStartText(koT));

/** 확인 카드(승인 창·폰 승인 시트)의 줄 이름: 채널 | 다이렉트 메시지 | (모름) 곳. room: 방 객체 또는 room.dm */
export const foreignRoomLabel = (room, t = koT) => (roomKind(room) ? roomKindLabel(room, t) : t('flow.core.place'));

/** 무엇이 든 차례인지('members' 다른 사람의 글 · 'external' 바깥 글만)에 맞는 카드 제목·결과 확인 까닭·같은 세션 알림·작업 기억 알림. */
export const foreignTitleOf = (kind, t = koT) => { const w = flowStartText(t); return kind === 'external' ? w.externalTitle : w.foreignTitle; };
export const reviewReasonOf = (kind, t = koT) => { const w = flowStartText(t); return kind === 'external' ? w.externalReview : w.foreignReview; };
export const sharedNoticeOf = (kind, t = koT) => { const w = flowStartText(t); return kind === 'external' ? w.externalNotice : w.sharedNotice; };
export const memoryNoticeOf = (kind, t = koT) => { const w = flowStartText(t); return kind === 'external' ? w.memoryNoticeExternal : w.memoryNotice; };
/** 결과 확인 까닭이 남의 글·바깥 글 차례 때문인지(시험 틀·화면이 같은 판단을 씀). 까닭은 쓴 사람의 언어로 저장되므로 등록된 모든 언어의 글과 맞춰 봐요. */
export const isForeignReview = (reason) => LOCALES.map(i18nFor).filter(Boolean).some((p) => reason === reviewReasonOf('members', p.t) || reason === reviewReasonOf('external', p.t));

/**
 * 흐름 카드·작업 공간 패널(Mac·폰)에 보일 시작 줄(순수). flow: FlowRunner.state() 또는 폰이 받은 같은 모양.
 * → null | { kind: 'incoming'|'confirming'|'running'|'review'|'check', taskId, title, text, sub, buttons: ['start','note','check'] 중, resultId? }
 * 차례: 확인 카드 대기 → 도는 작업 → 결과 확인 대기 → 그 밖의 확인할 것(내 답이 필요한 질문·막힌 할 일, [확인하기]) → 할 일 도착.
 * 확인할 것이 있으면 [시작]을 보이지 않아요(누르면 답하지 않은 채 같은 일을 다시 돌리게 되므로).
 */
export function flowStartRow(flow, t = koT) {
  const w = flowStartText(t);
  if (!flow || typeof flow !== 'object') return null;
  const clip = (v) => { const s = String(v || '').replace(/\s+/g, ' ').trim(); return s.length > 40 ? `${s.slice(0, 40)}…` : s; };
  const incoming = Array.isArray(flow.incoming) ? flow.incoming : [];
  if (flow.confirming) {
    const hit = incoming.find((x) => x.taskId === flow.confirming) || { taskId: flow.confirming, title: flow.confirmingTitle || '' };
    return { kind: 'confirming', taskId: hit.taskId, title: clip(hit.title), text: w.incomingTitle, sub: w.confirming, buttons: [] };
  }
  if (flow.running?.kind === 'work') {
    const title = clip(flow.runningTitle || '');
    return { kind: 'running', taskId: flow.running.taskId, title, text: w.running(title || t('flow.core.taskFallback')), sub: '', buttons: ['note'] };
  }
  const pending = (Array.isArray(flow.results) ? flow.results : []).filter((r) => r && !r.publishPending);
  const first = incoming[0];
  // 도착한 할 일이 있으면 그 [시작]을 막는 것(그 할 일의 것이거나 같은 단계의 것, 할 일 줄·flowRunner.blocking 과 같은 기준)만 줄을 바꿔요(3a-2 3차).
  // 지난 단계의 결과·질문처럼 막지 않는 확인할 것은 [시작] 옆의 보조 단추 [확인하기]로 둬요.
  const pool = first ? pending.filter((r) => blocksStart(r, first.taskId, first.stageId)) : pending;
  const result = pool.find((r) => r.outcome === 'done');
  if (result) {
    const title = clip(result.title);
    return { kind: 'review', taskId: result.taskId, resultId: result.id ?? null, title, text: w.review(title || t('flow.core.taskFallback')), sub: '', buttons: ['note'] };
  }
  const check = pool[0];
  if (check) {
    const title = clip(check.title);
    return { kind: 'check', taskId: check.taskId, resultId: check.id ?? null, title, text: w.checkRow(title || t('flow.core.taskFallback')), sub: '', buttons: ['check'] };
  }
  if (!first) return null;
  const aside = pending[0];
  return { kind: 'incoming', taskId: first.taskId, title: clip(first.title), text: w.incomingTitle, sub: w.why[first.why] || w.why.new,
    buttons: aside ? ['start', 'check', 'note'] : ['start', 'note'], ...(aside ? { resultId: aside.id ?? null } : {}), more: incoming.length - 1 };
}

/** 확인할 것(r)이 그 할 일의 [시작]을 막는지(Mac·폰·flowRunner.blocking 같은 기준): 그 할 일의 것이거나 같은 단계의 것. */
export const blocksStart = (r, taskId, stageId) => !!r && (r.taskId === taskId || (stageId != null && r.stageId === stageId));

/** 단추 이름(Mac·폰 같은 차례). [확인하기]는 [시작]이 함께 있으면 보조 단추예요. */
export const flowStartButtons = (row, t = koT) => {
  const w = flowStartText(t);
  return (row?.buttons || []).map((b) => ({ id: b, label: b === 'start' ? w.startButton : b === 'check' ? w.checkButton : w.noteButton, primary: b === 'start' || (b === 'check' && !row.buttons.includes('start')) }));
};

/**
 * 남의 글 확인 카드의 세 단추(Mac 창·채널 안 카드·폰 같은 차례): 답 값은 run·ask·deny.
 * [매번 묻기로 실행]은 강조 표시(primary)만 하고, [실행]은 위험 표시(danger)예요. 처음 초점은 창 머리(어느 단추도 아님)라
 * Enter 를 눌러도 어느 단추도 눌리지 않아요(Mac 승인 창 ApprovalDialog, 폰 시트는 키보드 없음).
 */
export const foreignChoices = (t = koT) => {
  const w = flowStartText(t);
  return Object.freeze([
    Object.freeze({ answer: 'deny', get label() { return w.foreignCancel; }, primary: false, danger: false }),
    Object.freeze({ answer: 'run', get label() { return w.foreignRun; }, primary: false, danger: true }),
    Object.freeze({ answer: 'ask', get label() { return w.foreignAsk; }, primary: true, danger: false }),
  ]);
};
export const FOREIGN_CHOICES = foreignChoices(koT);

/** 확인 카드의 설명 줄들(Mac·폰 같은 글): askMode 는 그 플랫폼의 "매번 묻기" 값(flowGate.ASK_MODE, 카드 요청의 flow.askMode). */
export function foreignNotes(askMode, kind = 'members', t = koT) {
  const w = flowStartText(t);
  const ask = w[`foreignAsk_${typeof askMode === 'string' ? askMode : ''}`] || w.foreignAsk_;
  return [kind === 'external' ? w.externalNote : w.foreignNote, ask, w.foreignRunNote];
}
