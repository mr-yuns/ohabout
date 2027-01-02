// 판정 카드를 대화 화면에서 어떻게 보일지(펼침·접힘·숨김)를 이 Mac 에 기억합니다.
// 내 화면에만 적용됩니다: 방의 다른 사람에게는 영향이 없고, 판정 기록 자체(방 정보의 "판정 기록")는 그대로 남습니다.
import { useSyncExternalStore } from 'react';

const key = (roomId) => `decisionView:${roomId}`;
const cache = new Map(); // 방 번호 -> { 판정 요청 글 번호: 'folded' | 'hidden' }
const subs = new Set();
let version = 0;
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

/** 저장된 글에서 쓸 수 있는 값만 고릅니다(글 번호: 'folded' 또는 'hidden'). 깨졌으면 빈 값. */
export function parseView(raw) {
  try {
    const v = JSON.parse(raw || '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([k, s]) => /^\d+$/.test(k) && (s === 'folded' || s === 'hidden')));
  } catch {
    return {};
  }
}

/** 카드 하나의 상태를 바꾼 새 값. state 가 'folded'·'hidden' 이 아니면 펼친 상태(기록에서 뺌)입니다. */
export function nextView(view, id, state) {
  const out = { ...(view || {}) };
  if (state === 'folded' || state === 'hidden') out[id] = state;
  else delete out[id];
  return out;
}

/** 대화에서 숨긴 카드의 글 번호들 */
export const hiddenIds = (view) => Object.keys(view || {}).filter((k) => view[k] === 'hidden').map(Number);

function load(roomId) {
  if (!cache.has(roomId)) {
    let raw = '';
    try { raw = localStorage.getItem(key(roomId)) || ''; } catch {}
    cache.set(roomId, parseView(raw));
  }
  return cache.get(roomId);
}

function save(roomId, view) {
  cache.set(roomId, view);
  try { localStorage.setItem(key(roomId), JSON.stringify(view)); } catch {}
  version += 1;
  subs.forEach((fn) => fn());
}

export const setDecisionView = (roomId, id, state) => save(roomId, nextView(load(roomId), id, state));
/** 숨긴 카드면 다시 보이게 하고 true 를 돌려줍니다(알림·찾기로 그 카드에 갈 때). 숨기지 않았으면 그대로 두고 false. */
export function revealDecision(roomId, id) {
  if (load(roomId)[id] !== 'hidden') return false;
  setDecisionView(roomId, id, '');
  return true;
}
/** 숨긴 카드를 모두 다시 보이게 합니다(접어 둔 것은 그대로). */
export const showAllDecisions = (roomId) => save(roomId, Object.fromEntries(Object.entries(load(roomId)).filter(([, s]) => s !== 'hidden')));

export function useDecisionView(roomId) {
  useSyncExternalStore(subscribe, () => version, () => version); // 폰의 글 줄도 같은 것을 써요(서버 그리기로 보는 시험 포함)
  return load(roomId);
}
