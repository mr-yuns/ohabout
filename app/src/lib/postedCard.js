// 만들기 창에서 올린 투표·사다리·게임이 바로 보이게: 올리면 그 대화가 맨 아래(방금 올린 카드)로 내려가요.
// 예전에는 위쪽 글을 보다가 올리면 카드가 보이지 않아 "올렸어요" 알림으로 대신했어요(D-24).
const events = new EventTarget();
/** 방금 이 대화에 카드를 올렸음 */
export const cardPosted = (roomId) => { events.dispatchEvent(new CustomEvent('posted', { detail: { roomId } })); };
/** 그 대화에 카드를 올리면 fn(). 돌려준 함수로 끊어요. */
export function onCardPosted(roomId, fn) {
  const hear = (e) => { if (e.detail.roomId === roomId) fn(); };
  events.addEventListener('posted', hear);
  return () => events.removeEventListener('posted', hear);
}
