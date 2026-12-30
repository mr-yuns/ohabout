// 봇이 답을 준비하며 웹을 찾는 중인지(서버 이벤트 bot.progress). 저장하지 않고 이 화면의 메모리에만 둬요. Mac·폰이 함께 써요.
// 그 호출의 상태가 '답변 준비 중'(working)일 때만 글에 보여서(core/botName.mjs botCallStateText), 끝난 호출의 값이 남아 있어도 보이지 않아요.
import { useCallback, useSyncExternalStore } from 'react';

const rooms = new Map(); // 방 → Map(봇 주인 → 답하는 호출 글 번호)
const subs = new Set();
const tell = () => subs.forEach((f) => f());

/** 서버가 알린 것({ userId, messageId, web })을 적어요. 봇 하나는 한 방에서 한 번에 한 호출만 답해요. */
export function noteBotDoing(roomId, d) {
  if (!Number.isSafeInteger(d?.userId)) return;
  const room = rooms.get(roomId);
  if (d.web === true && Number.isSafeInteger(d.messageId)) {
    if (room?.get(d.userId) === d.messageId) return;
    if (room) room.set(d.userId, d.messageId); else rooms.set(roomId, new Map([[d.userId, d.messageId]]));
  } else {
    if (!room?.delete(d.userId)) return;
    if (!room.size) rooms.delete(roomId);
  }
  tell();
}

/** 보지 않는 동안 끝난 것은 알려 오지 않아요: 방을 다시 보기 시작할 때 그 방을 비우면 도는 것은 서버가 다시 알려요. 방을 주지 않으면 모두(계정 바꿈·다시 연결). */
export function clearBotDoing(roomId = null) {
  if (roomId === null ? !rooms.size : !rooms.has(roomId)) return;
  if (roomId === null) rooms.clear(); else rooms.delete(roomId);
  tell();
}

/** 지금 웹을 찾는 호출들('봇 주인:글 번호' 를 이은 글). messageId 를 주면 그 글의 것만(그 글이 달라질 때만 다시 그리게). */
export const webCalls = (roomId, messageId = 0) => [...(rooms.get(roomId) || [])].filter(([, id]) => !messageId || id === messageId).map((x) => x.join(':')).join(' ');
export const onWeb = (calls, userId, messageId) => calls.split(' ').includes(`${userId}:${messageId}`);

const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
export function useWebCalls(roomId, messageId = 0) {
  const get = useCallback(() => webCalls(roomId, messageId), [roomId, messageId]);
  return useSyncExternalStore(subscribe, get, get);
}
