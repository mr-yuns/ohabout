import { useEffect, useState } from 'react';

const read = () => ({ width: window.innerWidth, height: window.innerHeight });

/**
 * 창 안쪽 크기 { width, height }. 창 크기 알림(resize)은 처음 그린 뒤부터 들을 수 있어, 그사이(켜지는 동안) 바뀐 크기를 듣기 시작하며 한 번 더 읽어요.
 * 읽지 않으면 옛 너비로 셈한 채 남아, 목록과 옆 칸을 함께 펼쳐 칸이 창 밖으로 나갔어요(S2A-69).
 */
export function useWindowSize() {
  const [size, setSize] = useState(read);
  useEffect(() => {
    const on = () => setSize((cur) => { const next = read(); return next.width === cur.width && next.height === cur.height ? cur : next; });
    window.addEventListener('resize', on);
    on();
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}
