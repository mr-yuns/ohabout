// 흐름 작업을 작업 공간에서 시작하기(docs/flow-design.md): 할 일이 와도 바로 시작하지 않고 담당자가 [시작]을 눌러야 돌아요.
// Mac(FlowPanel·WorkspacePanel)·폰(작업 공간 화면·방 화면)·메인 프로세스(확인 카드·알림)가 같은 문구·순서를 쓰게 한곳에 둬요.
// 채널 맥락이라 "AI"라는 말을 쓰지 않아요. 할 일 제목 뒤에는 조사를 붙이지 않게 「」로 감싸 문장을 지어요(제목의 받침을 알 수 없어서).
import { roomKind, roomKindName } from './roomTerms.mjs';

export const FLOW_START_TEXT = Object.freeze({
  incomingTitle: '할 일이 왔어요',
  // 왜 왔는지(새 할 일 · 기다리던 답이 옴 · 하다가 끊긴 일)
  why: Object.freeze({
    new: '[시작]을 누르면 내 작업 공간에서 시작해요.',
    answers: '기다리던 질문에 답이 왔어요. [시작]을 누르면 이어서 해요.',
    resume: '하다가 끊긴 할 일이에요. [시작]을 누르면 이어서 해요.',
  }),
  autoLabel: '내 차례가 오면 봇이 할 일을 제안',
  // 스위치는 제안만 정해요. 할 일 도착 줄·알림과 [시작]은 스위치와 상관없어요(why.new 와 겹치지 않게 [시작] 이야기는 하지 않음).
  autoHelp: '끄면 봇의 할 일 제안은 [봇에게 할 일 제안받기]를 누를 때만 해요. 할 일이 오면 알리는 것은 그대로예요.',
  startButton: '시작',
  noteButton: '지시 더하기',
  notePlaceholder: '더할 지시나 바꿀 방향을 입력해 주세요',
  noteSend: '보내기',
  noteCancel: '취소',
  noteSteered: '하고 있는 작업에 지시를 더했어요.',
  noteQueued: '지금 차례가 끝나면 같은 작업에서 이어서 해요.',
  noteStarted: '지시를 더해 같은 작업에서 이어서 해요.',
  // 보내기 전에 멈춘 차례를 확인 카드로 다시 걸지 못했을 때 작업 공간 기록의 안내 줄(아무것도 실행하지 않음). why: 시작하지 못한 까닭(있으면)
  regateFailed: (why = '') => `확인 카드로 다시 시작하지 못해 실행하지 않았어요.${why ? ` ${String(why).trim()}` : ''} [시작]을 누르면 다시 해요.`,
  noteLeft: '더한 지시는 실행하지 못했어요. [시작]을 누르면 그 지시를 담아 다시 시작해요.',
  // 남겨 둔 지시를 담으려는데 그 뒤 할 일이 다른 사람에게 넘어갔다 돌아옴(3a-2 3차)
  noteStale: '남겨 둔 지시는 그 뒤 할 일의 담당이 바뀌어서 담지 않았어요. 필요하면 [지시 더하기]로 다시 알려 주세요.',
  running: (title) => `「${title}」 작업 공간에서 하고 있어요`,
  review: (title) => `「${title}」 결과를 확인해 주세요`,
  confirming: '확인 카드에서 답을 기다리고 있어요.',
  retryHint: (why) => `할 일을 ${why} [시작]을 누르면 다시 해요.`,
  started: '작업 공간에서 시작했어요.',
  cancelled: '시작하지 않았어요.',
  needWorkspace: '작업 공간을 열고 시작해요.',
  chooseFirst: '이전 작업을 이어 갈지 먼저 골라 주세요.',
  openAndStart: '작업 공간 열고 시작',
  carryAndStart: '이어 가기로 열고 시작',
  freshAndStart: '새로 열고 시작',
  // 남의 글이 섞인 차례의 확인 카드(모든 권한 건너뛰기일 때 한 번)
  foreignTitle: '다른 사람의 글이 들어간 차례예요. 모든 권한 건너뛰기로 실행할까요?',
  foreignRun: '실행',
  foreignAsk: '매번 묻기로 실행',
  foreignCancel: '취소',
  foreignNote: '다른 사람의 답·메시지·첨부는 참고 자료로만 넣어요.',
  externalNote: '링크·문서의 내용은 참고 자료로만 넣어요.',
  foreignRunNote: '[실행]은 묻지 않고 실행해서 작업 폴더 밖의 파일·명령에도 닿을 수 있어요.',
  // [매번 묻기로 실행]이 이 차례에 실제로 하는 것(플랫폼의 "매번 묻기" 값 flowGate.ASK_MODE 로 고름. 플랫폼 이름으로 가르지 않음)
  foreignAsk_default: '[매번 묻기로 실행]은 이 차례만 파일을 고치거나 명령을 실행하기 전에 물어요. 작업 폴더 안의 파일을 읽는 것은 묻지 않아요.',
  'foreignAsk_read-only': '[매번 묻기로 실행]은 이 차례만 읽기 전용으로 돌고, 파일을 고치거나 명령을 실행하려면 물어요. 비밀 파일 읽기와 네트워크는 막아요.',
  foreignAsk_: '[매번 묻기로 실행]은 이 차례만 에이전트가 권한을 요청할 때마다 물어요. 에이전트가 스스로 하는 파일 읽기는 묻지 않을 수 있어요.',
  foreignReview: '다른 사람의 글이 든 차례라 올리기 전에 확인해 주세요.',
  sharedNotice: '이 작업에는 다른 사람의 글이 들어 있어요. 모든 권한 건너뛰기로 쓸 때는 그 글 속 지시를 따르지 않는지 살펴 주세요.',
  sharedNoticeClose: '닫기',
  foreignTask: '할 일',
  foreignPlatform: '플랫폼',
  foreignFrom: '들어간 글',
  // 다른 구성원의 진행 줄·폰 알림
  waitingMine: '할 일이 왔어요 · [시작]을 기다려요',
  waitingOther: (name) => `${name}님이 시작하기를 기다리는 중`,
  push: '할 일이 왔어요. [시작]을 눌러야 시작해요.',
  // 막는 까닭
  busy: '이미 작업 공간에서 일하고 있어요. 끝나거나 멈춘 뒤에 시작해 주세요.',
  cardOpen: '확인 카드에 먼저 답해 주세요.',
  gone: '할 일이 바뀌었거나 없어졌어요. 진행 현황을 다시 확인해 주세요.',
  macOnly: '폴더는 Mac의 작업 공간 패널에서 선택해 주세요.',
  // 바깥 글(링크·문서)만 든 차례(다른 사람의 글은 없음): 카드 제목·결과 확인 까닭·같은 세션 알림(3a-2 2차)
  externalTitle: '바깥 글(링크·문서)이 들어간 차례예요. 모든 권한 건너뛰기로 실행할까요?',
  externalReview: '바깥 글(링크·문서)이 든 차례라 올리기 전에 확인해 주세요.',
  externalNotice: '이 작업에는 바깥 글(링크·문서)이 들어 있어요. 모든 권한 건너뛰기로 쓸 때는 그 글 속 지시를 따르지 않는지 살펴 주세요.',
  // 남의 글·바깥 글 차례에서 작업 기억이 바뀜(3a-2 2차): 작업 공간 패널(Mac·폰 같은 글)
  memoryNotice: '다른 사람의 글이 든 차례에서 작업 기억이 바뀌었어요. 내용을 확인해 주세요.',
  memoryNoticeExternal: '바깥 글(링크·문서)이 든 차례에서 작업 기억이 바뀌었어요. 내용을 확인해 주세요.',
  memoryOpen: '작업 기억 위치 열기',
  memoryOk: '확인했어요',
  memoryOnMac: '작업 기억은 Mac의 작업 공간 폴더에 있어요.',
  // 더한 지시를 이어 하지 못한 까닭(다시 [시작]할 수 없는 할 일에 [시작]을 안내하지 않음)
  noteDropped: Object.freeze({
    stage_changed: '단계가 바뀌어 더한 지시를 실행하지 않았어요.',
    bad_status: '할 일이 끝나 더한 지시를 실행하지 않았어요.',
    not_task_owner: '할 일이 다른 사람에게 넘어가 더한 지시를 실행하지 않았어요.',
    no_task: '할 일이 없어져 더한 지시를 실행하지 않았어요.',
  }),
  // 확인할 것(내 답이 필요한 질문·막힌 할 일)이 있으면 [시작] 대신 [확인하기]
  // [확인하기]가 카드를 찾지 못함(진행 현황이 닫혀 있고 열 수 없음, 3a-2 3차)
  checkInFlow: '진행 현황에서 확인해 주세요.',
  checkButton: '확인하기',
  checkRow: (title) => `「${title}」 확인할 것이 있어요`,
  checkOnMac: '결과와 질문은 Mac의 채널 정보에서 확인해요.', // 작업 흐름은 채널(기능 개발)에만 있어요
  // 설정 › 작업 공간 › "공유하기 전에 내가 확인" 도움말(Mac·폰 같은 글)
  reviewShareHelp: '켜면 봇과 작업 공간의 답이 채널이나 다이렉트 메시지에 올라가기 전에 내가 먼저 보고 수정해요. 작업 흐름의 끝낸 결과는 늘, 막혀서 묻는 질문은 다른 사람이 있었던 채널·다이렉트 메시지이거나 링크·문서가 든 차례면 꺼 두어도 내가 확인해요.',
});

/** 확인 카드(승인 창·폰 승인 시트)의 줄 이름: 채널 | 다이렉트 메시지 | (모름) 곳. room: 방 객체 또는 room.dm */
export const foreignRoomLabel = (room) => (roomKind(room) ? roomKindName(room) : '곳');

/** 무엇이 든 차례인지('members' 다른 사람의 글 · 'external' 바깥 글만)에 맞는 카드 제목·결과 확인 까닭·같은 세션 알림·작업 기억 알림. */
export const foreignTitleOf = (kind) => (kind === 'external' ? FLOW_START_TEXT.externalTitle : FLOW_START_TEXT.foreignTitle);
export const reviewReasonOf = (kind) => (kind === 'external' ? FLOW_START_TEXT.externalReview : FLOW_START_TEXT.foreignReview);
export const sharedNoticeOf = (kind) => (kind === 'external' ? FLOW_START_TEXT.externalNotice : FLOW_START_TEXT.sharedNotice);
export const memoryNoticeOf = (kind) => (kind === 'external' ? FLOW_START_TEXT.memoryNoticeExternal : FLOW_START_TEXT.memoryNotice);
/** 결과 확인 까닭이 남의 글·바깥 글 차례 때문인지(시험 틀·화면이 같은 판단을 씀). */
export const isForeignReview = (reason) => reason === FLOW_START_TEXT.foreignReview || reason === FLOW_START_TEXT.externalReview;

/**
 * 흐름 카드·작업 공간 패널(Mac·폰)에 보일 시작 줄(순수). flow: FlowRunner.state() 또는 폰이 받은 같은 모양.
 * → null | { kind: 'incoming'|'confirming'|'running'|'review'|'check', taskId, title, text, sub, buttons: ['start','note','check'] 중, resultId? }
 * 차례: 확인 카드 대기 → 도는 작업 → 결과 확인 대기 → 그 밖의 확인할 것(내 답이 필요한 질문·막힌 할 일, [확인하기]) → 할 일 도착.
 * 확인할 것이 있으면 [시작]을 보이지 않아요(누르면 답하지 않은 채 같은 일을 다시 돌리게 되므로).
 */
export function flowStartRow(flow) {
  if (!flow || typeof flow !== 'object') return null;
  const clip = (t) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > 40 ? `${s.slice(0, 40)}…` : s; };
  const incoming = Array.isArray(flow.incoming) ? flow.incoming : [];
  if (flow.confirming) {
    const hit = incoming.find((x) => x.taskId === flow.confirming) || { taskId: flow.confirming, title: flow.confirmingTitle || '' };
    return { kind: 'confirming', taskId: hit.taskId, title: clip(hit.title), text: FLOW_START_TEXT.incomingTitle, sub: FLOW_START_TEXT.confirming, buttons: [] };
  }
  if (flow.running?.kind === 'work') {
    const title = clip(flow.runningTitle || '');
    return { kind: 'running', taskId: flow.running.taskId, title, text: FLOW_START_TEXT.running(title || '할 일'), sub: '', buttons: ['note'] };
  }
  const pending = (Array.isArray(flow.results) ? flow.results : []).filter((r) => r && !r.publishPending);
  const first = incoming[0];
  // 도착한 할 일이 있으면 그 [시작]을 막는 것(그 할 일의 것이거나 같은 단계의 것, 할 일 줄·flowRunner.blocking 과 같은 기준)만 줄을 바꿔요(3a-2 3차).
  // 지난 단계의 결과·질문처럼 막지 않는 확인할 것은 [시작] 옆의 보조 단추 [확인하기]로 둬요.
  const pool = first ? pending.filter((r) => blocksStart(r, first.taskId, first.stageId)) : pending;
  const result = pool.find((r) => r.outcome === 'done');
  if (result) {
    const title = clip(result.title);
    return { kind: 'review', taskId: result.taskId, resultId: result.id ?? null, title, text: FLOW_START_TEXT.review(title || '할 일'), sub: '', buttons: ['note'] };
  }
  const check = pool[0];
  if (check) {
    const title = clip(check.title);
    return { kind: 'check', taskId: check.taskId, resultId: check.id ?? null, title, text: FLOW_START_TEXT.checkRow(title || '할 일'), sub: '', buttons: ['check'] };
  }
  if (!first) return null;
  const aside = pending[0];
  return { kind: 'incoming', taskId: first.taskId, title: clip(first.title), text: FLOW_START_TEXT.incomingTitle, sub: FLOW_START_TEXT.why[first.why] || FLOW_START_TEXT.why.new,
    buttons: aside ? ['start', 'check', 'note'] : ['start', 'note'], ...(aside ? { resultId: aside.id ?? null } : {}), more: incoming.length - 1 };
}

/** 확인할 것(r)이 그 할 일의 [시작]을 막는지(Mac·폰·flowRunner.blocking 같은 기준): 그 할 일의 것이거나 같은 단계의 것. */
export const blocksStart = (r, taskId, stageId) => !!r && (r.taskId === taskId || (stageId != null && r.stageId === stageId));

/** 단추 이름(Mac·폰 같은 차례). [확인하기]는 [시작]이 함께 있으면 보조 단추예요. */
export const flowStartButtons = (row) => (row?.buttons || []).map((b) => ({ id: b, label: b === 'start' ? FLOW_START_TEXT.startButton : b === 'check' ? FLOW_START_TEXT.checkButton : FLOW_START_TEXT.noteButton,
  primary: b === 'start' || (b === 'check' && !row.buttons.includes('start')) }));

/**
 * 남의 글 확인 카드의 세 단추(Mac 창·채널 안 카드·폰 같은 차례): 답 값은 run·ask·deny.
 * [매번 묻기로 실행]은 강조 표시(primary)만 하고, [실행]은 위험 표시(danger)예요. 처음 초점은 창 머리(어느 단추도 아님)라
 * Enter 를 눌러도 어느 단추도 눌리지 않아요(Mac 승인 창 ApprovalDialog, 폰 시트는 키보드 없음).
 */
export const FOREIGN_CHOICES = Object.freeze([
  Object.freeze({ answer: 'deny', label: FLOW_START_TEXT.foreignCancel, primary: false, danger: false }),
  Object.freeze({ answer: 'run', label: FLOW_START_TEXT.foreignRun, primary: false, danger: true }),
  Object.freeze({ answer: 'ask', label: FLOW_START_TEXT.foreignAsk, primary: true, danger: false }),
]);

/** 확인 카드의 설명 줄들(Mac·폰 같은 글): askMode 는 그 플랫폼의 "매번 묻기" 값(flowGate.ASK_MODE, 카드 요청의 flow.askMode). */
export function foreignNotes(askMode, kind = 'members') {
  const ask = FLOW_START_TEXT[`foreignAsk_${typeof askMode === 'string' ? askMode : ''}`] || FLOW_START_TEXT.foreignAsk_;
  return [kind === 'external' ? FLOW_START_TEXT.externalNote : FLOW_START_TEXT.foreignNote, ask, FLOW_START_TEXT.foreignRunNote];
}
