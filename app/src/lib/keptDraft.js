// 화면을 떠나도 남는 적던 글(서비스 봇의 대화·자동 실행 폼·성격 글과 기억, MA6a-07·14).
// 앱을 켜 둔 동안만 메모리에 두고 디스크에는 쓰지 않아요. key 에 사람과 봇이 들어가 다른 사람·다른 봇의 글과 섞이지 않아요.
import { useCallback, useRef, useState } from 'react';

const kept = new Map();
const first = (initial) => (typeof initial === 'function' ? initial() : initial);

/** 지금 남아 있는 글(없으면 undefined) */
export const keptValue = (key) => kept.get(key);
export const keepValue = (key, value) => { kept.set(key, value); };
export const dropKept = (key) => { kept.delete(key); };
/** 시험용 */
export const clearKept = () => { kept.clear(); };

/**
 * useState 와 같지만 화면이 사라졌다 돌아와도 값이 남아요. set(undefined) 는 처음 값으로 되돌리고 남긴 것도 지워요.
 * 화면이 사라진 뒤에 끝난 일(보내기)이 set 을 불러도 남긴 값이 고쳐져요.
 */
export function useKept(key, initial) {
  const init = useRef(initial);
  init.current = initial;
  const [state, setState] = useState(() => ({ key, value: kept.has(key) ? kept.get(key) : first(initial) }));
  const value = state.key === key ? state.value : kept.has(key) ? kept.get(key) : first(initial);
  const set = useCallback((next) => {
    const cur = kept.has(key) ? kept.get(key) : first(init.current);
    const v = typeof next === 'function' ? next(cur) : next;
    if (v === undefined) kept.delete(key); else kept.set(key, v);
    setState({ key, value: v === undefined ? first(init.current) : v });
  }, [key]);
  return [value, set];
}
