// 새로 읽기 막대 하나(2026-12-21 소유자): 앱 어디서 목록을 새로 읽든, 진행은 통합 검색창(맨 위 막대 "무엇이든 묻거나 검색") 아래 가장자리의
// 흐르는 막대 하나로 보여요(TopBar.jsx 의 .tb-load, ⌘K 가 펼쳐져 있으면 그 창의 입력 영역 아래 선, SearchPalette.jsx).
// - 읽는 곳마다 holdBusy() 로 표를 넣고, 끝나면 돌려받은 함수로 빼요. 표가 하나라도 있으면 막대가 켜져요(여럿이 읽어도 막대는 하나).
// - 켜고 끄는 때는 막대 쪽에서 useShownWhile(300ms 안에 끝나면 안 보임, 보이면 최소 500ms)을 한 번만 걸어요(lib/loadPhase.js).
// - 막대를 그리는 곳(hostBar)이 없으면(따로 띄운 채널 창) 당기기는 지금처럼 그 칸 안 ↻ 가 돌아요(pullSpot).
//   모달 창 안·창 전체를 덮는 설정 화면도 막대가 가려지거나 없어서 그 칸 안 ↻ 그대로예요(소유자 결정: 예외 곳은 지금 표시 그대로).
// 폰은 이 모듈을 쓰지 않아요(늘 보이는 통합 검색창이 없어 iOS 방식 그대로, 2026-12-21 소유자).
import { useEffect, useSyncExternalStore } from 'react';

const holds = new Set();
const subs = new Set();
let hosts = 0;
const emit = () => { for (const fn of [...subs]) fn(); };

/** 읽기 하나를 막대에 올려요. 다 읽으면 돌려받은 함수를 불러 내려요(여러 번 불러도 한 번만 빠짐). */
export function holdBusy() {
  const token = {};
  holds.add(token);
  emit();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holds.delete(token);
    emit();
  };
}

/** 지금 하나라도 읽는 중인지 */
export const busyNow = () => holds.size > 0;

export function subscribeBusy(fn) {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

/** 막대를 그리는 곳(맨 위 막대)이 있다고 알려요. 빼는 함수를 돌려줘요. */
export function hostBar() {
  hosts += 1;
  emit();
  return () => { hosts = Math.max(0, hosts - 1); emit(); };
}

export const barHosted = () => hosts > 0;

// 위 막대가 보이지 않는 곳: 모달 창(aria-modal)·창 전체를 덮는 화면(.page, 설정)
const HERE_SELECTOR = '[aria-modal="true"], .overlay, .page';

/** 당기기를 놓은 뒤 진행을 어디에 보일지: 'bar'(위 막대) 또는 'here'(그 칸 안 ↻, 예외 곳). */
export function pullSpot(anchor) {
  if (!barHosted()) return 'here';
  return anchor?.closest?.(HERE_SELECTOR) ? 'here' : 'bar';
}

/** active 인 동안 막대에 표 하나를 올려 둬요. */
export function useBusyHold(active) {
  useEffect(() => (active ? holdBusy() : undefined), [active]);
}

/** 지금 하나라도 읽는 중인지(막대를 그리는 쪽에서 씀) */
export function useBusyNow() {
  return useSyncExternalStore(subscribeBusy, busyNow, () => false);
}

/** 시험용: 표와 막대 자리를 처음으로 */
export function resetBusyBar() {
  holds.clear();
  hosts = 0;
  emit();
}
