import { useCallback, useLayoutEffect, useRef } from 'react';

// 늘 같은 함수(정체)를 돌려주되, 부르면 마지막으로 그린 때의 fn 을 불러요.
// memo 한 줄(Message 등)에 넘기는 처리 함수가 그릴 때마다 새로 만들어져 memo 가 소용없어지는 것을 막아요.
// fn 이 없을 수 있는 자리(null 이면 단추를 숨기는 처리 함수)에는 쓰지 마세요: 돌려주는 값은 늘 함수예요.
export function useStableCallback(fn) {
  const ref = useRef(fn);
  useLayoutEffect(() => { ref.current = fn; });
  return useCallback((...args) => ref.current?.(...args), []);
}
