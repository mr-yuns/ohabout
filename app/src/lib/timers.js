// 화면이 사라질 때 함께 지워야 하는 타이머 묶음. later 로 건 타이머는 끝나면 묶음에서 빠지고, clear 는 남은 것을 모두 지웁니다.
import { useEffect, useMemo, useRef } from 'react';

export function timerBag(set = setTimeout, unset = clearTimeout) {
  const ids = new Set();
  return {
    /** ms 뒤에 fn 을 부릅니다. 돌려준 값으로 cancel 할 수 있습니다. */
    later(fn, ms) {
      const id = set(() => { ids.delete(id); fn(); }, ms);
      ids.add(id);
      return id;
    },
    cancel(id) { if (ids.delete(id)) unset(id); },
    clear() { for (const id of ids) unset(id); ids.clear(); },
    get size() { return ids.size; },
  };
}

/** 컴포넌트가 사라질 때 저절로 지워지는 타이머 묶음. */
export function useTimers() {
  const bag = useRef(null);
  if (!bag.current) bag.current = timerBag();
  useEffect(() => () => bag.current.clear(), []);
  return bag.current;
}

/**
 * 입력칸이 포커스를 잃으면 잠깐 뒤 @·/ 목록을 닫아요. 그 안에 포커스가 돌아오면 닫지 않아요([멘션] 단추는 누르는 순간 포커스를 빼앗고, 떼면 목록을 연 뒤 돌려줘요).
 * → { blur, focus } 를 입력칸의 onBlur·onFocus 에 이어요.
 */
export function useBlurClose(close, ms = 120) {
  const timers = useTimers();
  const run = useRef(close);
  run.current = close;
  const waiting = useRef(null);
  return useMemo(() => ({
    blur() { timers.cancel(waiting.current); waiting.current = timers.later(() => run.current(), ms); },
    focus() { timers.cancel(waiting.current); },
  }), [timers, ms]);
}
