// 1초 시계 하나를 보이는 줄이 모두 함께 써요(줄마다 따로 돌리지 않게). 보는 줄이 없으면 멈추고, 화면이 가려진 동안은 건너뛰어요. Mac·폰 공용.
import { useEffect, useState } from 'react';

const watchers = new Set();
let ticking = 0;
const tick = () => { if (document.hidden) return; const now = Date.now(); for (const f of watchers) f(now); };

export function useSecond(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    watchers.add(setNow);
    if (!ticking) { ticking = setInterval(tick, 1000); document.addEventListener('visibilitychange', tick); }
    return () => {
      watchers.delete(setNow);
      if (!watchers.size) { clearInterval(ticking); ticking = 0; document.removeEventListener('visibilitychange', tick); }
    };
  }, [active]);
  return now;
}
