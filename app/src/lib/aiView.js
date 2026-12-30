// 끝난 차례를 보이는 방식(간단히·자세히)을 이 Mac 하나에 한 값으로 기억합니다(localStorage).
// 에이전트 탭의 작업과 모든 채널의 작업 공간이 같은 값을 봅니다. 다른 창에서 바꿔도 storage 알림으로 따라갑니다. 시험: test/aiFold.test.mjs
import { useSyncExternalStore } from 'react';
import { VIEW_MODES } from './aiKeys.js';

export const AI_VIEW_KEY = 'ohabout:aiView';
const subs = new Set();
let cached = null;

/** 기억해 둔 보기 방식. 없거나 모르는 값(없어진 보통)이면 간단히(compact). */
export function readAiView(storage) {
  let v = '';
  try { v = storage?.getItem(AI_VIEW_KEY) || ''; } catch { /* 읽지 못하면 기본값 */ }
  return VIEW_MODES.includes(v) ? v : 'compact';
}

export function writeAiView(storage, mode) {
  if (!VIEW_MODES.includes(mode)) return;
  try { storage?.setItem(AI_VIEW_KEY, mode); } catch { /* 저장하지 못해도 이번 실행에서는 그대로 */ }
}

const store = () => (typeof localStorage === 'undefined' ? null : localStorage);
const current = () => { if (cached === null) cached = readAiView(store()); return cached; };
const notify = () => subs.forEach((fn) => fn());
const subscribe = (fn) => {
  subs.add(fn);
  if (subs.size === 1 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    subs.delete(fn);
    if (!subs.size && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
};
function onStorage(e) {
  if (e.key !== AI_VIEW_KEY) return;
  cached = null;
  notify();
}

/** 보기 방식을 바꾸고 이 창의 모든 대화에 알립니다. */
export function setAiView(mode) {
  if (!VIEW_MODES.includes(mode) || mode === current()) return;
  writeAiView(store(), mode);
  cached = mode;
  notify();
}

export function useAiView() {
  return useSyncExternalStore(subscribe, current, current);
}
