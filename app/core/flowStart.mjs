// 흐름 작업을 작업 공간에서 시작하기(docs/flow-design.md): 할 일이 와도 바로 시작하지 않고 담당자가 [시작]을 눌러야 돌아요.
// Mac(FlowPanel·WorkspacePanel)·폰(작업 공간 화면·방 화면)·메인 프로세스(확인 카드·알림)가 같은 문구·순서를 쓰게 한곳에 둬요.
// 채널 맥락이라 "AI"라는 말을 쓰지 않아요. 할 일 제목 뒤에는 조사를 붙이지 않게 「」로 감싸 문장을 지어요(제목의 받침을 알 수 없어서).
import { roomKind, roomKindLabel } from './roomTerms.mjs';
import { koT, i18nFor, LOCALES } from './i18n/index.mjs';
import { koLazy, memoByT } from './i18n/lazy.mjs';

// 글은 사전(flow.core)에 있고, 이 파일은 그 글을 보는 사람의 t 로 모아 줘요(flowStartText(t)). 기기를 떠나는 글(메인 프로세스가 폰에 보내는 까닭·알림·일지 줄)과
// 한국어 판 FLOW_START_TEXT 는 한국어로 남기는 줄(일지)에 그대로 써요. 글 그대로 맞춰 보는 isForeignReview 는 등록된 모든 언어의 글과 견줘요.
const FLOW_PLAIN = [
  'incomingTitle', 'autoLabel', 'startButton', 'noteButton', 'notePlaceholder', 'noteSend', 'noteCancel', 'noteQueued', 'noteLeft', 'noteLost', 'confirming',
  'chooseFirst', 'carryAsk', 'carryAndStart', 'freshAndStart', 'foreignRun', 'foreignAsk', 'foreignCancel', 'foreignNote', 'foreignReview',
  'sharedNoticeClose', 'foreignTask', 'foreignPlatform', 'waitingMine', 'push',
  'busy', 'busyReview', 'queuedOne', 'unqueue', 'cardOpen', 'gone', 'externalReview', 'sharedShort', 'externalShort', 'memoryShort', 'memoryExternal', 'memoryAgain', 'memoryOpen', 'memoryOk', 'memoryOnMac',
  'checkButton', 'checkOnMac', 'reviewHere', 'checkHere', 'reviewShareHelp',
];
const FLOW_FN = {
  startFailed: (why = '') => ({ why: why ? String(why).trim() : '' }),
  noteLostText: (text) => ({ text }),
  queued: (title) => ({ title }),
  queuedMore: (title, more) => ({ title, more }),
  running: (title) => ({ title }),
  review: (title) => ({ title }),
  waitingOther: (name) => ({ name }),
  checkRow: (title) => ({ title }),
};
const WHY_KEYS = ['answers', 'resume']; // 새로 온 할 일은 까닭을 말하지 않아요([시작]이 옆에 있음)
const lazyGroup = (t, area, keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { enumerable: true, get: () => t(`flow.core.${area}.${k}`) }); return Object.freeze(o); };

/** 시작 줄·확인 카드 글 모음(보는 사람의 t). 글 이름은 사전 flow.core.* 와 같아요. */
export const flowStartText = memoByT((t) => {
  const o = {};
  for (const k of FLOW_PLAIN) Object.defineProperty(o, k, { enumerable: true, get: () => t(`flow.core.${k}`) });
  for (const k of Object.keys(FLOW_FN)) o[k] = (...a) => t(`flow.core.${k}`, FLOW_FN[k](...a));
  o.why = lazyGroup(t, 'why', WHY_KEYS);
  return Object.freeze(o);
});
export const FLOW_START_TEXT = koLazy(() => flowStartText(koT));

/** 확인 카드(승인 창·폰 승인 시트)의 줄 이름: 채널 | 다이렉트 메시지 | (모름) 곳. room: 방 객체 또는 room.dm */
export const foreignRoomLabel = (room, t = koT) => (roomKind(room) ? roomKindLabel(room, t) : t('flow.core.place'));

/** 무엇이 든 차례인지('members' 다른 사람의 글 · 'external' 바깥 글만)에 맞는 카드 제목(작업 공간 안내와 같은 글)·결과 확인 까닭. */
export const foreignTitleOf = (kind, t = koT) => { const w = flowStartText(t); return kind === 'external' ? w.externalShort : w.sharedShort; };
export const reviewReasonOf = (kind, t = koT) => { const w = flowStartText(t); return kind === 'external' ? w.externalReview : w.foreignReview; };
/** 작업 공간 위쪽의 안내 한 줄(Mac·폰 같은 짧은 글, 풀이는 따로 두지 않아요). 작업 기억은 [확인]이 남의 글 표시를 푸는 자리라 까닭(누구의 글 뒤인지)을 꼭 말해요. ws: { sharedNotice, memoryTaint } 가운데 지금 보일 것 → { kind, short, rest(뒤에 남은 수) } | null. 차례는 남의 글 → 작업 기억 */
export function workspaceNoticeOf(ws, t = koT) {
  const w = flowStartText(t);
  if (ws?.sharedNotice) return { kind: 'shared', short: ws.sharedNotice === 'external' ? w.externalShort : w.sharedShort, rest: ws.memoryTaint ? 1 : 0 };
  if (ws?.memoryTaint) return { kind: 'memory', short: ws.memoryAgain ? w.memoryAgain : ws.memoryTaint === 'external' ? w.memoryExternal : w.memoryShort, rest: 0 };
  return null;
}
/** 결과 확인 까닭이 남의 글·바깥 글 차례 때문인지(시험 틀·화면이 같은 판단을 씀). 까닭은 쓴 사람의 언어로 저장되므로 등록된 모든 언어의 글과 맞춰 봐요. */
export const isForeignReview = (reason) => LOCALES.map(i18nFor).filter(Boolean).some((p) => reason === reviewReasonOf('members', p.t) || reason === reviewReasonOf('external', p.t));

/** 앱을 다시 켠 뒤 혼자 시작하지 않은 까닭(flow.lineHeld 의 why) → 사전 열쇠. 모르는 까닭은 "시작하지 못했어요." */
const LINE_WHY = { cut: 'flow.core.held.cut', card: 'flow.core.held.card', platform: 'flow.core.held.platform', mode: 'agents.codex.agentTooWide', consent: 'notes.local.orch.consentOff', changed: 'errors.task_changed' };

/**
 * 할 일 줄(Mac FlowPanel·폰 StageFlow)에서 걸어 둔 [시작]이 시작하지 않고 멈춰 있는지 → null | { why }. 멈춰 있으면 줄 끝에 [시작]을 보여요.
 * 되풀이 때문이면(byRepeats) 까닭은 되풀이가 남아 있는 동안만 말해요(taskIds 가 없는 옛 Mac 은 먼저 멈춘 하나만 알려요). 앱을 다시 켠 뒤 건 때와 달라진 것이면(lineHeld) 그 까닭을 말해요.
 * 보내지 못한 [지시 더하기]가 남았으면([시작 취소]·[멈추기] 뒤, flow.noted) 다시 시작할 때 함께 보낸다는 것도 같은 자리에 말해요.
 */
export function startHeld(flow, taskId, t = koT) {
  const by = flow?.byRepeats;
  const line = (Array.isArray(flow?.lineHeld) ? flow.lineHeld : []).find((x) => x.taskId === taskId);
  const repeats = !!by && (by.taskIds || [by.taskId]).includes(taskId);
  const noted = isNoted(flow, taskId);
  if (!repeats && !line && !noted) return null;
  const why = repeats ? (by.n > 0 ? t('session.repeats.held') : '') : !line ? '' : Object.hasOwn(LINE_WHY, line.why) ? t(LINE_WHY[line.why]) : flowStartText(t).startFailed();
  return { why: [why, noted ? flowStartText(t).noteLeft : ''].filter(Boolean).join(' ') };
}
const isNoted = (flow, taskId) => Array.isArray(flow?.noted) && flow.noted.includes(taskId);

/** 앞 일이 끝나면 시작할 할 일들(건 차례대로) → [{ taskId, title }]. all 이 없는 옛 Mac 은 하나만 알려요. */
export function queuedStarts(flow) {
  const q = flow?.queued;
  return (Array.isArray(q?.all) && q.all.length ? q.all : [q]).filter((x) => Number(x?.taskId) > 0);
}

/**
 * 흐름 카드·작업 공간 패널(Mac·폰)에 보일 시작 줄(순수). flow: FlowRunner.state() 또는 폰이 받은 같은 모양.
 * → null | { kind: 'incoming'|'confirming'|'running'|'review'|'check'|'queued', taskId, title, text, sub, buttons: ['start','note','check','unqueue'] 중, resultId?, queuedId?(취소할 기다리는 할 일) }
 * 차례: 확인 카드 대기 → 도는 작업 → 결과 확인 대기 → 그 밖의 확인할 것(내 답이 필요한 질문·막힌 할 일, [확인하기]) → 기다리는 [시작] → 할 일 도착.
 * 앞 일이 끝나기를 기다리는 [시작](flow.queued)은 어느 줄에서든 이름과 [시작 취소]로 보여요(D-24). 여럿이면 맨 앞의 것과 남은 수를 말하고, [시작 취소]는 그 맨 앞의 것을 거둬요.
 * 이번 단계에 확인할 것이 있으면 그 할 일의 이름으로 [확인하기]를 보여요. [확인하기]는 그 결과의 할 일 줄에만 있어, 지난 단계의 확인할 것을 새 할 일의 줄에 얹지 않아요.
 * 저절로 이어 하려다 시작하지 않은 할 일(flow.byRepeats·lineHeld)은 까닭과 [시작]을 함께 보여요(누르면 같은 물음을 거쳐 이어 함).
 */
export function flowStartRow(flow, t = koT) {
  const w = flowStartText(t);
  if (!flow || typeof flow !== 'object') return null;
  const clip = (v) => { const s = String(v || '').replace(/\s+/g, ' ').trim(); return s.length > 40 ? `${s.slice(0, 40)}…` : s; };
  const incoming = Array.isArray(flow.incoming) ? flow.incoming : [];
  const line = queuedStarts(flow);
  const queued = line.length ? { taskId: line[0].taskId, title: clip(line[0].title || incoming.find((x) => x.taskId === line[0].taskId)?.title) } : null;
  const next = !queued ? '' : !queued.title ? w.queuedOne : line.length > 1 ? w.queuedMore(queued.title, line.length - 1) : w.queued(queued.title);
  const off = queued ? ['unqueue'] : [];
  const wait = queued ? { queuedId: queued.taskId } : {};
  if (flow.confirming) {
    const hit = incoming.find((x) => x.taskId === flow.confirming) || { taskId: flow.confirming, title: flow.confirmingTitle || '' };
    return { kind: 'confirming', taskId: hit.taskId, title: clip(hit.title), text: w.incomingTitle, sub: w.confirming, buttons: [] };
  }
  if (flow.running?.kind === 'work') {
    const title = clip(flow.runningTitle || '');
    return { kind: 'running', taskId: flow.running.taskId, title, text: w.running(title || t('flow.core.taskFallback')), sub: next, buttons: [...off, 'note'], ...wait };
  }
  const pending = (Array.isArray(flow.results) ? flow.results : []).filter((r) => r && !r.publishPending);
  const stopped = flow.byRepeats?.taskId ? flow.byRepeats : flow.lineHeld?.[0]; // 걸어 둔 [시작]이 시작하지 않고 멈춘 할 일(먼저 멈춘 것)
  const stuck = stopped?.taskId;
  const held = (x) => ((x.taskId === stuck || isNoted(flow, x.taskId)) && startHeld(flow, x.taskId, t)?.why) || '';
  const go = (x) => (x.taskId === stuck && !line.some((q) => q.taskId === stuck) ? ['start'] : []);
  // 다음 차례가 아닌 할 일이면 incoming 에 없으므로 함께 실린 이름으로 보여요(누른 [시작]이 까닭 없이 사라지지 않게)
  const first = incoming.find((x) => x.taskId === stuck) || (stopped?.title ? stopped : incoming[0] || (flow.notedTask?.title ? flow.notedTask : undefined)); // 도착 줄이 없는 채널(자동 진행 꺼짐)도 남은 지시는 보여요
  // 도착한 할 일이 있으면 그보다 먼저 확인할 것(그 할 일의 것이거나 같은 단계의 것, flowRunner.blocking 과 같은 기준)만 줄을 바꿔요(3a-2 3차).
  const pool = first ? pending.filter((r) => blocksStart(r, first.taskId, first.stageId)) : pending;
  const result = pool.find((r) => r.outcome === 'done');
  if (result) {
    const title = clip(result.title);
    return { kind: 'review', taskId: result.taskId, resultId: result.id ?? null, title, text: w.review(title || t('flow.core.taskFallback')), sub: held(result) || next, buttons: [...off, 'note', 'check', ...go(result)], ...wait };
  }
  const check = pool[0];
  if (check) {
    const title = clip(check.title);
    return { kind: 'check', taskId: check.taskId, resultId: check.id ?? null, title, text: w.checkRow(title || t('flow.core.taskFallback')), sub: held(check) || next, buttons: [...off, 'check', ...go(check)], ...wait };
  }
  if (queued) return { kind: 'queued', taskId: queued.taskId, title: queued.title, text: w.busy, sub: '', buttons: off, more: line.length - 1, ...wait };
  if (!first) return null;
  // 새로 온 할 일은 까닭 줄을 두지 않아요: "[시작]을 누르면 … 시작해요"는 단추와 같은 말이에요(DM-93). 답이 와서·끊겨서 다시 온 것만 까닭을 말해요.
  return { kind: 'incoming', taskId: first.taskId, title: clip(first.title), text: w.incomingTitle, sub: held(first) || w.why[first.why] || '',
    buttons: ['note', 'start'], more: incoming.filter((x) => x.taskId !== first.taskId).length };
}

/**
 * 보일 줄이 없는데 [지시 더하기]에 쓰던 글이 남은 할 일의 줄(Mac·폰 같음): 멈추거나 실패해 시작 줄이 없어져도 쓰던 글이 보이고, 보내면 그 할 일을 시작해요.
 * note: { taskId, title }
 */
export const keptNoteRow = (note, t = koT) => (note?.taskId ? { kind: 'kept', taskId: note.taskId, title: note.title || '', text: note.title ? t('flow.start.title', { title: note.title }) : t('flow.core.taskFallback'), sub: '', buttons: ['note'] } : null);

/** 확인할 것(r)을 그 할 일보다 먼저 확인해야 하는지(flowRunner.blocking 과 같은 기준): 그 할 일의 것이거나 같은 단계의 것. 걸어 둔 [시작]은 이것을 확인할 때까지 기다려요. */
export const blocksStart = (r, taskId, stageId) => !!r && (r.taskId === taskId || (stageId != null && r.stageId === stageId));

/** 단추 이름(Mac·폰 같은 차례: 주 단추가 맨 끝). [확인하기]는 [시작]이 함께 있으면 보조 단추예요. */
export const flowStartButtons = (row, t = koT) => {
  const w = flowStartText(t);
  return (row?.buttons || []).map((b) => ({ id: b, label: b === 'start' ? w.startButton : b === 'check' ? w.checkButton : b === 'unqueue' ? w.unqueue : w.noteButton, primary: b === 'start' || (b === 'check' && !row.buttons.includes('start')) }));
};

/**
 * 남의 글 확인 카드의 선택(Mac 창·채널 안 카드·폰 같은 글): 단추 둘 [취소]·[묻고 실행](primary)과 글자 단추 [묻지 않고 실행](danger). 답 값은 deny·ask·run.
 * 처음 초점은 창 머리(어느 단추도 아님)라
 * Enter 를 눌러도 어느 단추도 눌리지 않아요(Mac 승인 창 ApprovalDialog, 폰 시트는 키보드 없음).
 */
export const foreignChoices = (t = koT) => {
  const w = flowStartText(t);
  return Object.freeze([
    Object.freeze({ answer: 'deny', get label() { return w.foreignCancel; }, primary: false, danger: false }),
    Object.freeze({ answer: 'ask', get label() { return w.foreignAsk; }, primary: true, danger: false }),
    Object.freeze({ answer: 'run', get label() { return w.foreignRun; }, primary: false, danger: true }),
  ]);
};
export const FOREIGN_CHOICES = foreignChoices(koT);
