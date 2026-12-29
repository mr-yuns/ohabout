// ⌘Q(메뉴의 "ohabout 종료")로 앱을 끌 때 정하는 것(순수 함수. 시험: test/quitPlan.test.mjs).
// - 내 AI 가 일하는 중이면 한 번만 묻고(끝내기·취소), 아니면 묻지 않고 바로 끕니다.
//   예전에는 "끝나면 종료"(일이 끝날 때까지 앱이 켜진 채 기다림)·"멈추고 종료"·"취소" 세 갈래와, AI 가 쉬어도 남은 것(첨부·터미널)이 있으면
//   따로 묻는 창이 있어 ⌘Q 를 눌러도 앱이 꺼지지 않은 채 남는 일이 잦았어요.
// - 끄기로 정한 뒤에는 정리(내 AI 의 일 멈추고 기록 남기기, 최대 8초)가 늦어지거나 창이 닫히지 않아도 QUIT_EXIT_MS 뒤 반드시 끝냅니다.

/** 끄기로 정한 뒤 이 시간 안에 꺼지지 않으면 정리를 마치고 프로세스를 바로 끝냅니다(stopForQuit 의 8초보다 넉넉히). */
export const QUIT_EXIT_MS = 15e3;

/** 끄거나 계정을 바꿔도 잃지 않는 곳: 일하지 않고, 멈춘 뒤 보류된 요청만 남았는데 모두 입력칸으로 돌아옴(queueKeep). 묻지 않아요 */
export const comesBack = (b) => !!b?.idle && (b.queued || 0) <= (b.kept?.n || 0);
/** 확인할 일: 내 AI 의 일(홈 세션의 일괄 보관·삭제는 빼고 — 끄면 시작한 것만 마치고 멈추며 남은 대화는 그대로라 묻지 않음). */
export const aiBusy = (busy = []) => (Array.isArray(busy) ? busy : []).filter((b) => b && !b.manage && !comesBack(b));

/**
 * ⌘Q 를 눌렀을 때 할 일. 'ask' 면 한 번 묻고, 'quit' 이면 바로 끕니다.
 * decided: 이미 끄기로 정해짐(업데이트로 다시 열기·종료 신호) — 묻지 않음.
 * @param {{ busy?: Array<object>, decided?: boolean }} state busy 는 조정부의 busyRooms()
 * @returns {'ask'|'quit'}
 */
export function quitPlan({ busy = [], decided = false } = {}) {
  if (decided) return 'quit';
  return aiBusy(busy).length ? 'ask' : 'quit';
}
