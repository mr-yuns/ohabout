import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * 효과(useEffect)로 읽는 목록·칸의 다시 읽기. LoadFail·FailRow 의 onRetry 에 reread 를 주면 그 읽기가 끝날 때까지 ↻ 가 돌고 한 번만 불러요.
 * - tick: 효과의 의존 값에 넣어요. reread() 가 올려 효과가 다시 돌아요.
 * - reread(): 다시 읽기. 그 읽기가 끝나면(done) 풀리는 Promise.
 * - again.current: 지금 도는 효과가 다시 읽기 때문인지. 그러면 보이던 실패 줄을 지우지 않고 두고(뼈대로 갔다 돌아오며 튀지 않게), 결과가 오면 바꿔요.
 * - done(): 읽기가 끝나면(성공·실패 모두) 불러요.
 */
export function useReread() {
  const [tick, setTick] = useState(0);
  const waits = useRef([]);
  const again = useRef(false);
  const done = useCallback(() => { again.current = false; for (const fn of waits.current.splice(0)) fn(); }, []);
  const reread = useCallback(() => new Promise((ok) => { again.current = true; waits.current.push(ok); setTick((n) => n + 1); }), []);
  useEffect(() => done, [done]);
  return useMemo(() => ({ tick, reread, again, done }), [tick, reread, done]);
}
