// 볼 수 없게 된 방(내보내짐·나감·삭제·워크스페이스에서 빠짐)의 화면을 걷어요. Mac 이 그 방의 탭을 닫고 까닭을 알림 줄로 말하는 것과 같아요(App.jsx revokeRoomAccess).
import { dropRoomEdits } from '@app/lib/editDrafts.js';
import { roomPlace, roomWord, thisRoom } from '@core/roomTerms.mjs';

// 이 폰에서 나가거나 지우는 중인 방: 그 일을 부른 화면이 결과를 알리므로 여기서 한 번 더 말하지 않아요.
const leaving = new Set();
/** drafts: 이 로그인의 글 보관(room.drafts). 나갔으면 시작할 때 있던 그 방의 쓰던 글과 보내지 못한 글을 지워요(서버 알림이 늦거나 오지 않아도, Mac App.jsx forgetRoom 과 같음). */
export async function leavingRoom(roomId, run, drafts = null) {
  const id = Number(roomId);
  leaving.add(id);
  const forget = drafts?.leaving(id);
  let left = false;
  try {
    const out = await run();
    left = true;
    return out;
  } finally {
    leaving.delete(id);
    forget?.(left);
    if (left) dropRoomEdits(id);
  }
}
export const isLeaving = (roomId) => leaving.has(Number(roomId));

/** 서버 알림이 볼 수 없게 된 방을 말하면 { roomIds, why }, 아니면 null. rooms: 지금 목록(워크스페이스에서 빠졌을 때 그 방들을 찾음) */
export function roomsGone(m, myId, rooms = []) {
  if (m?.type === 'rooms.changed' && m.removed) return { roomIds: [Number(m.removed)], why: m.deleted ? 'deleted' : 'lost' };
  if (m?.type === 'room.accessLost') return { roomIds: [Number(m.roomId)], why: 'lost' };
  if (m?.type === 'event' && m.event === 'room.deleted') return { roomIds: [Number(m.roomId)], why: 'deleted' };
  if (m?.type === 'event' && m.event === 'member.changed' && myId && m.data?.left === myId) return { roomIds: [Number(m.roomId)], why: m.data.removed === true ? 'removed' : m.data.space === true ? 'space' : 'left' };
  if (m?.type === 'spaces.changed' && m.removed === true && m.spaceId) {
    const roomIds = rooms.filter((r) => r.spaceId === m.spaceId && !r.dm).map((r) => r.id);
    return roomIds.length ? { roomIds, why: 'space' } : null;
  }
  return null;
}

/** 볼 수 없게 된 방에서 고치던 글을 지워요(그 방 화면이 닫혀 있어도). 워크스페이스에서 빠진 것은 쓰던 글처럼 남겨요. gone: roomsGone 의 답 */
export const forgetGoneEdits = (gone) => { if (gone && gone.why !== 'space') gone.roomIds.forEach(dropRoomEdits); };

/** 그 방 화면과 그 위에 쌓인 것(스레드·프로필·채널 설정)을 걷은 화면 목록. 그 위에서 다른 방을 열었으면 그 방은 남겨요. 열려 있지 않으면 받은 그대로 돌려줘요. */
export function withoutRooms(stack, roomIds) {
  let gone = false;
  const left = stack.filter((e, i) => {
    const id = i > 0 ? Number(e.params?.roomId) : 0;
    if (id) gone = roomIds.includes(id);
    return !gone;
  });
  return left.length === stack.length ? stack : left;
}

// 앱 관리자만 보는 화면. 사용자 관리는 회사 관리자도 봐요(Me.jsx 의 줄과 같은 조건).
const ADMIN_ONLY = ['settings.feedbackAdmin', 'settings.feedbackAdmin.item', 'settings.moderation'];
/** 더는 볼 수 없는 관리 화면과 그 위에 쌓인 것(프로필)을 걷은 화면 목록. 그 위에서 방을 열었으면 그 방은 남겨요. 열려 있지 않으면 받은 그대로 돌려줘요. */
export function withoutAdmin(stack, user) {
  if (user?.isAdmin === true) return stack;
  let gone = false;
  const left = stack.filter((e) => {
    if (ADMIN_ONLY.includes(e.kind) || (e.kind === 'settings.users' && user?.orgAdmin !== true)) gone = true;
    else if (e.params?.roomId) gone = false;
    return !gone;
  });
  return left.length === stack.length ? stack : left;
}

/** 보고 있던 방이 닫힌 까닭 한 줄. 'removed' 는 보고 있지 않아도 앱이 따로 알려서 여기서는 비워요. */
export function goneText(gone, room, t) {
  if (!gone || gone.why === 'removed' || gone.roomIds.every((id) => leaving.has(id))) return '';
  if (gone.why === 'deleted') return t('nav.app.roomDeleted');
  if (gone.why === 'left') return t('nav.app.left', { where: roomWord(room, '에서', t) }); // hangul-ok: 조사 짝(방 종류 사전이 고름)
  if (gone.why === 'space') return t('nav.app.placeGone', { place: roomPlace(room, room?.title || '', '이/가', t), what: roomWord(room, '을/를', t) }); // hangul-ok: 조사 짝(방 종류 사전이 고름)
  return t('nav.app.notMember', { where: thisRoom(room, '의', t), what: roomWord(room, '을/를', t) }); // hangul-ok: 조사 짝(방 종류 사전이 고름)
}
