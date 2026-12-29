// 처음 그린 뒤 새로 생긴 것만 움직여요(게임 결과: 주사위 굴림·제비·가위바위보 뒤집기). Mac·폰 같이.
// 결과는 상태·내 자리·글이 이어서 들어와 몇 ms 사이에 여러 번 다시 그려져요. 그때마다 "새것"이 풀리면 움직임이 시작하자마자 끊기니,
// 처음 본 때부터 hold(그 움직임의 길이) 동안 계속 새것으로 두고, 지나면 한 번 다시 그려 풀어요(숨겼다 보일 때 또 움직이지 않게).
import { useEffect, useRef, useState } from 'react';
import { useTimers } from './timers.js';

const START = 80; // 움직임이 실제로 시작하기까지의 여유(한두 장면)

/**
 * @param {string[]} keys 지금 보이는 것의 열쇠
 * @param {boolean} enabled 움직일지. 꺼져 있는 동안 본 것은 나중에도 움직이지 않아요
 * @param {() => number} hold 움직임 길이(ms). 새로 생긴 것이 있을 때만 물어요(스타일을 읽는 일이라 그릴 때마다 묻지 않게)
 * @returns {Set<string>} 지금 움직일 열쇠
 */
export function useFresh(keys, enabled, hold) {
  const seen = useRef(null); // 열쇠 → 새것이 풀리는 때(0 이면 처음부터 있던 것)
  if (seen.current == null) seen.current = new Map(keys.map((k) => [k, 0]));
  const timers = useTimers();
  const [, redraw] = useState(0);
  const now = Date.now();
  const fresh = new Set(enabled ? keys.filter((k) => !seen.current.has(k) || seen.current.get(k) > now) : []);
  useEffect(() => {
    const added = keys.filter((k) => !seen.current.has(k));
    if (!added.length) return;
    const ms = enabled ? hold() + START : 0;
    for (const k of added) seen.current.set(k, ms && now + ms);
    if (ms) timers.later(() => redraw((n) => n + 1), ms + 1);
  });
  return fresh;
}
