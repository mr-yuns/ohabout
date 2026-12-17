import { emptyLive } from './aiParts.js';

// 진행 하나를 담는 작은 저장소: set 은 늘 최신으로 두고, 멈춤(숨은 칸)이 아닐 때만 구독자에게 알려요. 다시 보이면(pause(false)) 한 번 알려요.
// get 은 구독자에게 마지막으로 알린 값이라, 멈춘 동안 다른 까닭으로 다시 그려도 그대로예요.
export function createLiveStore() {
  let cur = emptyLive();
  let shown = cur;
  let paused = false;
  const subs = new Set();
  const emit = () => { shown = cur; subs.forEach((f) => f()); };
  return {
    get: () => shown,
    latest: () => cur,
    set: (next, force = false) => { cur = next; if (force || (!paused && shown !== cur)) emit(); },
    pause: (on) => { paused = !!on; if (!paused && shown !== cur) emit(); },
    subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
  };
}
