// 새로 읽기 막대 하나(2026-12-21 소유자): 앱 어디서 목록을 새로 읽든, 진행은 통합 검색창(맨 위 막대 "무엇이든 묻거나 검색") 아래 가장자리의
// 흐르는 막대 하나로 보여요(TopBar.jsx 의 .tb-load, ⌘K 가 펼쳐져 있으면 그 창의 입력 영역 아래 선, SearchPalette.jsx).
// - 읽는 곳마다 holdBusy() 로 표를 넣고, 끝나면 돌려받은 함수로 빼요. 표가 하나라도 있으면 막대가 켜져요(여럿이 읽어도 막대는 하나).
// - 켜고 끄는 때는 막대 쪽에서 useShownWhile 을 한 번만 걸어요(lib/loadPhase.js). 저절로 하는 읽기는 300ms 안에 끝나면 안 보이고,
//   사람이 시킨 읽기(⌘R·F5·띠의 [다시 시도], now)는 바로 보여요. 보이면 어느 쪽이든 최소 500ms.
// - 화면 읽기 프로그램의 '새로고침하는 중'은 사람이 시킨 읽기(announce)에만 알려요(저절로 하는 읽기는 조용히).
// - 목록을 당겨서 읽을 때는 막대를 켜지 않아요: 당긴 자리의 ↻ 하나로 보여요(2026-12-28 소유자, lib/usePullRefresh.js).
// - 막대를 그리는 곳(hostBar)이 없으면(따로 띄운 채널 창) 당기기는 지금처럼 그 칸 안 ↻ 가 돌고, 목록 머리 막대도 예전 자리에 그려요(useBarHosted).
//   모달 창 안·창 전체를 덮는 설정 화면도 막대가 가려지거나 없어서 그 칸 안 ↻ 그대로예요(소유자 결정: 예외 곳은 지금 표시 그대로).
// 폰은 이 모듈을 쓰지 않아요(늘 보이는 통합 검색창이 없어 iOS 방식 그대로, 2026-12-21 소유자).
import { useEffect, useSyncExternalStore } from 'react';

const holds = new Map(); // 표 → { announce, now }
const subs = new Set();
let hosts = 0;
const emit = () => { for (const fn of [...subs]) fn(); };

/**
 * 읽기 하나를 막대에 올려요. 다 읽으면 돌려받은 함수를 불러 내려요(여러 번 불러도 한 번만 빠짐).
 * announce: 화면 읽기 프로그램에 '새로고침하는 중'을 알림(사람이 시킨 읽기), now: 300ms 기다리지 않고 바로 보임(사람이 시킨 읽기)
 */
export function holdBusy({ announce = false, now = false } = {}) {
  const token = {};
  holds.set(token, { announce: !!announce, now: !!now });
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

/** 지금 막대 상태를 수 하나로(구독용, 같은 값이면 다시 그리지 않음): 1 읽는 중 · 2 알림 · 4 바로 보임 */
export function busyFlags() {
  let f = holds.size ? 1 : 0;
  for (const o of holds.values()) f |= (o.announce ? 2 : 0) | (o.now ? 4 : 0);
  return f;
}

/** 지금 올려 둔 표 수(시험용) */
export const busyCount = () => holds.size;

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

/** 당기지 않고 읽을 때(⌘R·F5·띠) 진행을 어디에 보일지: 'bar'(위 막대) 또는 'here'(그 칸 안 ↻, 예외 곳). */
export function pullSpot(anchor) {
  if (!barHosted()) return 'here';
  return anchor?.closest?.(HERE_SELECTOR) ? 'here' : 'bar';
}

/** active 인 동안 막대에 표 하나를 올려 둬요(opts: holdBusy 와 같음). */
export function useBusyHold(active, { announce = false, now = false } = {}) {
  useEffect(() => (active ? holdBusy({ announce, now }) : undefined), [active, announce, now]);
}

/** 지금 하나라도 읽는 중인지(막대를 그리는 쪽에서 씀) */
export function useBusyNow() {
  return useSyncExternalStore(subscribeBusy, busyNow, () => false);
}

/** 막대를 그리는 쪽의 상태: { busy, announce, now } */
export function useBusyState() {
  const f = useSyncExternalStore(subscribeBusy, busyFlags, () => 0);
  return { busy: !!(f & 1), announce: !!(f & 2), now: !!(f & 4) };
}

/** 이 창에 위 막대가 있는지(없으면 따로 띄운 창: 목록 머리 막대처럼 예전 자리에 그려요) */
export function useBarHosted() {
  return useSyncExternalStore(subscribeBusy, barHosted, () => false);
}

/** 시험용: 표와 막대 자리를 처음으로 */
export function resetBusyBar() {
  holds.clear();
  hosts = 0;
  emit();
}
