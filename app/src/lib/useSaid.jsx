import React, { useCallback, useEffect, useState } from 'react';

/**
 * 결과가 화면에 바로 보여(줄이 빠짐·상태가 바뀜) 알림 줄을 띄우지 않는 일을, 화면을 듣는 사람에게만 한 번 알려요(Mac·폰 함께).
 * [칸, say]: 칸은 늘 그려 두고, say(글)로 말해요. hold: 물음 창이나 시트가 떠 있는 동안은 뒤의 화면이 읽히지 않아서 닫힌 뒤에 말하고, 새 창이 열리면 비워 닫을 때 다시 읽히지 않아요.
 */
export function useSaid(hold = false) {
  const [now, setNow] = useState({ wait: '', text: '', n: 0 });
  useEffect(() => {
    if (hold ? !now.text : !now.wait) return;
    setNow((s) => (hold ? { ...s, text: '' } : { wait: '', text: s.wait, n: s.n + 1 }));
  }, [hold, now]);
  const say = useCallback((text) => setNow((s) => ({ ...s, wait: s.wait ? `${s.wait} ${text}` : text })), []);
  return [<div className="sr-only" role="status">{now.text ? <span key={now.n}>{now.text}</span> : null}</div>, say];
}
