// 채널 봇 상태 하나를 읽어 두고, 실시간 알림 room.bot.changed 가 오면 다시 읽어요(Mac·폰 같은 훅. 요청·알림 받는 길만 넘겨요).
// api: (method, path, body) => Promise, listen: (fn) => 해제 함수. fn 은 서버 알림 { type: 'event', roomId, event } 을 받아요.
// enabled 가 거짓이면(다이렉트 메시지·구성원이 아님) 읽지 않고 null 이에요.
import { useCallback, useEffect, useRef, useState } from 'react';
import { roomBotApi } from './roomMacros.js';

export function useRoomBot(roomId, enabled, { api, listen }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const seq = useRef(0);
  const ways = useRef({ api, listen });
  ways.current = { api, listen };
  const reload = useCallback(async () => {
    if (!enabled || !roomId) return null;
    const mine = ++seq.current;
    try {
      const out = await roomBotApi(ways.current.api, roomId).load();
      if (mine === seq.current) { setState(out || null); setError(null); }
      return out;
    } catch (e) {
      if (mine === seq.current) setError(e);
      return null;
    }
  }, [roomId, enabled]);
  useEffect(() => {
    seq.current += 1;
    setState(null);
    setError(null);
    if (!enabled || !roomId) return undefined;
    void reload();
    const off = ways.current.listen?.((msg) => {
      if (msg?.type === 'event' && Number(msg.roomId) === Number(roomId) && msg.event === 'room.bot.changed') void reload();
    });
    return () => { seq.current += 1; off?.(); };
  }, [roomId, enabled, reload]);
  // 쓰는 경로가 돌려준 새 상태를 바로 넣어요(알림을 기다리지 않게)
  const put = useCallback((out) => { if (out?.bot) { seq.current += 1; setState({ bot: out.bot, items: out.items || [] }); setError(null); } }, []);
  return { state, error, reload, put };
}
