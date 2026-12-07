// 누르면 비동기 작업(IPC·서버 요청·AI 조회)을 하는 단추의 "처리 중" 표시 규칙(시험: test/busy.test.mjs).
// 화면 부품은 ui.jsx 의 IconButton(busy·spin)과 BusyButton 이 이 규칙을 씁니다.
// - 처리 중이면 아이콘이 돕니다(새로고침 아이콘은 그 아이콘이, 그 밖은 같은 자리의 작은 원형 진행 표시). 글 단추는 글 앞에 작은 원형 진행 표시.
// - 처리 중에는 다시 누를 수 없습니다(중복 실행 방지). aria-busy 로 화면 읽기 프로그램에도 알립니다.
// - 너무 빨리 끝나 깜빡이지 않게 한 번 켜지면 최소 BUSY_MIN_MS 동안 보입니다.
// - 처리 함수가 Promise 를 돌려주면 단추가 스스로 처리 중이 됩니다(busy 를 따로 넘기지 않아도 됨).

export const BUSY_MIN_MS = 400;

/** Promise(처럼 then 이 있는 것)인지 */
export const isThenable = (v) => !!v && (typeof v === 'object' || typeof v === 'function') && typeof v.then === 'function';

/** since 에 켠 처리 중 표시를 now 에 끄려 할 때 더 보여야 하는 시간(ms). 0 이면 바로 끕니다. */
export function busyLeft(since, now, min = BUSY_MIN_MS) {
  if (!since) return 0;
  return Math.max(0, min - (now - since));
}

/**
 * 단추 하나의 처리 중 상태 기계(화면과 떼어 시험). onChange(busy) 로 보일 상태를 알립니다.
 * click(fn): 처리 중이면 아무것도 하지 않고 { skipped: true }. fn 이 Promise 를 돌려주면 처리 중으로 바꾸고, 끝난 뒤(성공·실패 모두)
 * 최소 표시 시간을 채우고 끕니다. 실패는 삼킵니다(알림은 처리 함수가 맡음). 동기 처리 함수는 처리 중 표시 없이 끝납니다.
 */
export function busyState({ min = BUSY_MIN_MS, now = () => Date.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), onChange = () => {} } = {}) {
  let on = false;
  return {
    get busy() { return on; },
    click(fn, ...args) {
      if (on) return { skipped: true };
      const since = now(); // 누른 때부터 셈
      let r;
      try { r = fn?.(...args); } catch { return { done: Promise.resolve() }; }
      if (!isThenable(r)) return { done: Promise.resolve() };
      on = true;
      onChange(true);
      const done = Promise.resolve(r).catch(() => {}).then(async () => {
        const left = busyLeft(since, now(), min);
        if (left) await wait(left);
        on = false;
        onChange(false);
      });
      return { done };
    },
  };
}
