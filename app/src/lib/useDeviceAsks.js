// 로그인된 기기 쪽: 내 계정으로 로그인하려고 기다리는 새 기기 요청(Mac App.jsx·폰 MobileApp.jsx 가 함께 씀).
// 서버의 실시간 소식(key.replacement)이 오면 바로, 다시 연결되면 한 번 물어요. 처음 보는 요청이면 onNew 로 알려 앱이 묻는 창을 열어요(소유자 결정 61번).
import { useCallback, useEffect, useRef, useState } from 'react';

/** 서버 소식이 새 기기 요청 목록을 바꾸는 것인지(carry_stale 은 승인한 기기만 아는 일이라 뺌) */
export const asksChanged = (msg) => msg?.type === 'key.replacement' && msg.state !== 'carry_stale';

/** 다음에 다시 물을 때까지의 시간(ms). 요청이 끝나는 시각이 지나면 다시 물어 내려요. 이 기기의 시계가 틀려도 쉬지 않고 묻지 않게 15초는 둬요. */
export function nextAskCheck(asks, now) {
  const ends = asks.map((a) => Date.parse(a.expiresAt)).filter(Number.isFinite);
  return ends.length ? Math.max(15e3, Math.min(...ends) - now + 1000) : 15e3;
}

/**
 * @param {() => Promise<{requests:object[]}>|undefined} read 지금 요청 목록
 * @param {{ who: number|string|null, online: boolean, onNew?: (ask:object) => void }} o who: 로그인한 계정(없으면 묻지 않음), onNew: 처음 보는 요청이 있을 때 한 번
 */
export function useDeviceAsks(read, { who, online, onNew = null }) {
  const [asks, setAsks] = useState([]);
  const seq = useRef(0);
  const known = useRef(new Set());
  const live = useRef({ read, who, onNew });
  live.current = { read, who, onNew };
  const load = useCallback(async (quiet = false) => {
    if (!live.current.who) return;
    const mine = ++seq.current;
    let list;
    try { list = (await live.current.read())?.requests || []; } catch { return; } // 못 읽으면 보이던 그대로 두고 다음에 다시 물어요
    if (mine !== seq.current) return;
    const fresh = list.find((a) => !known.current.has(a.requestId));
    for (const a of list) known.current.add(a.requestId);
    setAsks(list);
    if (fresh && quiet !== true) live.current.onNew?.(fresh);
  }, []);
  useEffect(() => { seq.current += 1; known.current.clear(); setAsks([]); }, [who]);
  useEffect(() => { if (who && online) void load(); }, [who, online, load]);
  useEffect(() => {
    if (!asks.length) return undefined;
    const timer = setInterval(() => load(), nextAskCheck(asks, Date.now()));
    return () => clearInterval(timer);
  }, [asks, load]);
  // quiet: 같은 사람이 짧은 사이에 되풀이한 요청(서버가 셈). 목록만 바꾸고 창을 다시 띄우지 않아요
  const onServer = useCallback((msg) => { if (asksChanged(msg)) void load(!!msg.quiet); }, [load]);
  return { asks, onServer };
}
