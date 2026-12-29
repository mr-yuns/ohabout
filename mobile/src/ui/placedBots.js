// 이 채널에 둔 서비스 봇(GET /api/rooms/:id/svc-bots, 구성원이면 읽을 수 있어요). @ 로 부를 봇이고(정함 143),
// "@Everyone Digest"·"@전체 알림" 같은 봇 이름을 모두 부르기로 읽지 않게 하는 데도 써요(Mac 의 useServiceBots.js useRoomSvcBots 와 같음).
import { useEffect, useState } from 'react';
import { ROSTER_WAIT_MS } from '@app/lib/roomRoster.js';

const NONE = Object.freeze([]);
const known = new WeakMap(); // 방 서버 연결 → { epoch, rooms: Map(채널 번호 → 봇) }: 다시 들어왔을 때 바로 써요. 로그인이 바뀌면 버려요
const book = (room) => {
  if (known.get(room)?.epoch !== room.epoch) known.set(room, { epoch: room.epoch, rooms: new Map() });
  return known.get(room).rooms;
};
const read = async (room, roomId) => { const rooms = book(room); const r = await room.api('GET', `/api/rooms/${roomId}/svc-bots`); rooms.set(roomId, Array.isArray(r?.bots) ? r.bots : NONE); };

/** 이 채널의 봇을 한 번이라도 받았는지 */
export const placedKnown = (room, roomId) => book(room).has(roomId);
/** 보내기 직전에: 아직 받지 못한 이 채널의 봇을 받아요(명단처럼 3초까지). 막 연 채널에서 이름을 다 쳐 보낸 글이 봇을 부르지 않은 채 올라가지 않게 */
export async function placedNow(room, roomId) {
  let timer = 0;
  await Promise.race([read(room, roomId).catch(() => {}), new Promise((done) => { timer = setTimeout(done, ROSTER_WAIT_MS); })]);
  clearTimeout(timer);
  return book(room).get(roomId) || NONE;
}

export function usePlacedBots(room, roomId, on) {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!on || !roomId) return undefined;
    let live = true;
    const load = () => read(room, roomId).then(() => { if (live) redraw((n) => n + 1); }, () => {}); // 받지 못하면 마지막으로 안 것 그대로
    const hear = (e) => { if (e?.type === 'event' && e.event === 'svc.placed' && Number(e.roomId) === Number(roomId)) void load(); };
    void load();
    room.on('event', hear);
    return () => { live = false; room.off('event', hear); };
  }, [room, roomId, on]);
  return (on && book(room).get(roomId)) || NONE;
}
