// 이 Mac 이 자리 비움인지(잠금·잠자기·한동안 입력 없음, electron/presenceWatch.mjs). 메인이 바뀔 때 알려 줘요(presence:away).
// 자리 비움 동안은 화면에 보이는 작업도 읽음으로 치지 않아요(components/ReadReply.jsx).
import { useEffect, useState } from 'react';

// 돌려주는 값: null(아직 모름, 메인이 답하기 전) | true(자리 비움) | false(자리에 있음). 모를 때는 읽음으로 치지 않고 기다려요(처음 한 번 답이 오기 전에 보이는 작업이 읽음이 되지 않게).
// 메인이 답하지 못하거나(오래된 메인·오류) 알 방법이 없으면 자리에 있는 것으로 봐요.
export function useMacAway() {
  const [away, setAway] = useState(null);
  useEffect(() => {
    let alive = true;
    const known = (v) => { if (alive) setAway(!!v); };
    const unknown = () => { if (alive) setAway((cur) => cur ?? false); };
    const ask = window.room?.presenceAway?.();
    if (ask?.then) ask.then(known, unknown); else unknown();
    const off = window.room?.onPresenceAway?.((p) => setAway(!!p?.away));
    return () => { alive = false; off?.(); };
  }, []);
  return away;
}
