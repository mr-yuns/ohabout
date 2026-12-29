// 기한의 말과 색(lib/myTurn.js dueInfo)을 시간이 흐르는 대로: 목록·글을 열어 둔 채 날이 바뀌거나 기한이 지나도 맞아요.
// 보는 줄이 모두 시계 하나를 함께 쓰고, 말이나 색이 바뀐 줄만 다시 그려요. 화면이 가려진 동안은 건너뛰고 다시 보일 때 바로 맞춰요. Mac·폰 공용.
import { useSyncExternalStore } from 'react';
import { dueInfo } from './myTurn.js';

const EVERY_MS = 10e3;
const watchers = new Set();
let ticking = 0;
const tick = () => { if (document.hidden) return; for (const look of watchers) look(); };
const still = () => () => {};

function watch(look) {
  watchers.add(look);
  if (!ticking) { ticking = setInterval(tick, EVERY_MS); document.addEventListener('visibilitychange', tick); }
  return () => {
    watchers.delete(look);
    if (!watchers.size) { clearInterval(ticking); ticking = 0; document.removeEventListener('visibilitychange', tick); }
  };
}

/** dueAt 의 { tone, label, brief }(기한이 없으면 null). 화면 언어가 바뀌어도 부르는 화면이 다시 그려지며 맞아요. */
export function useDue(dueAt) {
  const read = () => { const due = dueInfo(dueAt); return due ? `${due.tone}\n${due.label}` : ''; };
  useSyncExternalStore(dueAt ? watch : still, read, read);
  return dueInfo(dueAt);
}
