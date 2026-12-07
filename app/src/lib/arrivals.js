// 목록을 불러올 때 "하나씩 가져와 채워지는" 흐름(Mac 의 대화·에이전트 목록, 폰의 에이전트 목록이 함께 씀).
// 불러오기를 기다린 뒤 처음 온 줄들과, 그 뒤 새로 생긴 줄만 차례로 떠오르게 표시합니다(motion.css 의 .row-enter).
// 화면에 다시 들어왔을 때 이미 있던 줄(메모리에 있던 목록)이나, 가상 목록에서 스크롤로 다시 그려지는 줄은 움직이지 않습니다.
// 움직임 줄이기를 켜면 CSS 가 움직임을 끕니다. 시험: test/arrivals.test.mjs
import { useRef } from 'react';

/** 차례 간격(ms)과 한 줄 움직임 길이(ms). motion.css 의 .row-enter 와 같게 둡니다. */
export const ENTER_STEP = 35;
export const ENTER_MS = 240;
/** 차례를 매기는 줄 수(그 뒤 줄은 마지막 차례와 함께 떠오름) */
export const ENTER_MAX = 10;
const WINDOW = ENTER_MAX * ENTER_STEP + ENTER_MS + 200;

/**
 * 순수 상태 기계: state = { waited, seen: Set|null, at: Map<key,{t,i}> }.
 * ready 가 false 인 동안(불러오는 중)은 waited 를 켭니다. ready 가 처음 true 가 될 때 기다린 적이 없으면(이미 있던 목록) 움직이지 않고 모두 본 것으로 둡니다.
 */
export function noteArrivals(state, keys, ready, now = Date.now()) {
  if (!ready || !keys) { state.waited = true; return state; }
  if (!state.seen) {
    state.seen = new Set();
    if (!state.waited) { for (const k of keys) state.seen.add(k); return state; }
  }
  let n = 0;
  for (const k of keys) {
    if (state.seen.has(k)) continue;
    state.seen.add(k);
    state.at.set(k, { t: now, i: Math.min(n++, ENTER_MAX) });
  }
  return state;
}

/** 그 줄에 붙일 표시: 막 도착했으면 { className: 'row-enter', style: { '--enter-i': 차례 } }, 아니면 null */
export function arrivalOf(state, key, now = Date.now()) {
  const a = state.at.get(key);
  if (!a) return null;
  if (now - a.t > WINDOW) { state.at.delete(key); return null; }
  return { className: 'row-enter', style: { '--enter-i': a.i } };
}

/**
 * keys: 지금 목록의 줄 키(보이는 줄만이 아니라 전체), ready: 목록이 왔는지(불러오는 중이면 false).
 * → (key) => 표시 또는 null
 */
export function useArrivals(keys, ready) {
  const ref = useRef(null);
  if (!ref.current) ref.current = { waited: false, seen: null, at: new Map() };
  noteArrivals(ref.current, keys, ready);
  const state = ref.current;
  return (key) => arrivalOf(state, key);
}
