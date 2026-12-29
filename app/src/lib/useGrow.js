// 긴 줄 목록을 앞쪽 몇 줄만 먼저 그리고 나머지는 장면마다 아래로 이어 붙여요(열 때 멈칫하지 않게). 잠깐 뒤에는 모두 그려져 찾기·Tab·화면 읽기는 그대로예요.
// 대화 글 목록은 보던 자리를 지켜야 해서 따로 둬요(useItemFill.js).
import { useEffect, useState } from 'react';

export const GROW_FIRST = 30;
export const GROW_STEP = 30;

/** 지금까지 그릴 줄 수. id 가 바뀌면(다른 목록) 처음부터 다시 세요. */
export function useGrow(total, id) {
  const [at, setAt] = useState({ id, n: GROW_FIRST });
  const n = at.id === id ? at.n : GROW_FIRST;
  useEffect(() => {
    if (n >= total) return undefined;
    const raf = requestAnimationFrame(() => setAt({ id, n: n + GROW_STEP }));
    return () => cancelAnimationFrame(raf);
  }, [id, n, total]);
  return n;
}

/** 묶음마다 그릴 줄 수: 앞 묶음부터 n 줄까지 */
export function growSplit(counts, n) {
  let left = n;
  return counts.map((c) => { const take = Math.max(0, Math.min(c, left)); left -= c; return take; });
}
