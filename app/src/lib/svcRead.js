import { useCallback, useEffect, useRef, useState } from 'react';

const onConnections = (msg) => msg?.type === 'svc.connections';
/** 이 봇의 연결 자료: 내 연결이 바뀌거나 이 봇이 바뀌면 다시 읽어요 */
export const onBot = (botId) => (msg) => onConnections(msg) || (msg?.type === 'svc.changed' && msg.botId === botId);

/**
 * 바깥 서비스 연결 자료를 읽는 훅. 읽지 못하면 앞에 읽은 값을 그대로 두고 error 로 알려요.
 * 실패를 빈 값으로 바꾸면 "연결이 없어요"·"저장소에서 빠졌어요"처럼 사실이 아닌 말이 나와요(MA6b-04).
 * key: 무엇을 읽는지(바뀌면 앞 값을 버려요) · read: 읽는 함수 · on: 읽을지 · watch: 다시 읽을 서버 알림
 * → { data: null(아직) | 값, error: '' | 까닭, load() → 값 | null }
 */
export function useSvcRead(key, read, { on = true, watch = onConnections } = {}) {
  const [got, setGot] = useState({ key, data: null, error: '' });
  const seq = useRef(0);
  const now = useRef({ read, watch });
  now.current = { read, watch };
  const load = useCallback(async () => {
    if (!on) return null;
    const n = ++seq.current;
    try {
      const data = await now.current.read();
      if (n === seq.current) setGot({ key, data, error: '' });
      return data;
    } catch (e) {
      if (n === seq.current) setGot((g) => ({ key, data: g.key === key ? g.data : null, error: e?.message || 'failed' }));
      return null;
    }
  }, [key, on]);
  useEffect(() => {
    void load();
    if (!on) return undefined;
    const off = window.room.onEvent?.((msg) => { if (now.current.watch(msg)) void load(); });
    return () => { seq.current += 1; off?.(); };
  }, [on, load]);
  const mine = on && got.key === key;
  return { data: mine ? got.data : null, error: mine ? got.error : '', load };
}
