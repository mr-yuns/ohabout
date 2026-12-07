import { t as tNow } from '../../core/i18n/index.mjs';
// 1:1 대화 목록 규칙과 나가기(시험: test/dmList.test.mjs).
//   · 목록(사이드바·홈·찾기)에는 나에게 보이는 글이 하나라도 있는 1:1 대화만 둡니다. 방 서버는 내 시작점 뒤의 마지막 글을 last 로 줍니다
//     (나간 뒤에는 비고, 새 글이 오면 다시 참). 지금 열어 둔 1:1 대화는 글이 없어도 보입니다(+·접속 중인 사람·구성원 줄에서 막 연 대화).
//   · 나가기는 이 Mac 의 그 대화 입력칸 초안(방·스레드·별도 창)도 지웁니다.

/** 이 방 줄을 목록에 보일지. 1:1 대화가 아니면 늘 보입니다. */
export function dmShown(room, currentId = null) {
  if (!room?.dm) return true;
  return !!room.last || room.id === currentId || (room.unread || 0) > 0;
}

/** 목록에서 글이 없는 1:1 대화를 뺍니다(지금 열린 방은 남김). */
export const withShownDms = (rooms, currentId = null) => (rooms || []).filter((r) => dmShown(r, currentId));

/** 1:1 대화 나가기 확인 창의 글: 질문 한 줄 + 설명 한 줄 */
export const leaveDmAsk = (name) => tNow('misc.leave.dm', { name: name || tNow('misc.leave.peer') });

/** 이 방의 입력칸 초안 키들(draft:<서버>:<사용자>:<방>, 그 뒤에 :popout·스레드 등이 붙은 것 포함). */
export function roomDraftKeys(keys, serverUrl, userId, roomId) {
  const base = `draft:${serverUrl}:${userId}:${roomId}`;
  return (keys || []).filter((k) => k === base || k.startsWith(`${base}:`));
}
