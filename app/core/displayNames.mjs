// 서버가 저장·전송하는 한국어 자리표시 이름(지운 계정, 모르는 상대)을 보는 사람의 언어로 바꿔 보여 줍니다.
// 옛 앱과 옛 줄을 위해 서버는 이 값을 그대로 보내므로, 새 앱이 화면에 그릴 때만 바꿉니다. 다른 이름은 그대로 돌려줍니다.
import { koT } from './i18n/index.mjs';

const DELETED = '삭제된 계정'; // hangul-ok: 서버가 지운 계정에 남기는 저장 이름과 견주는 값(데이터)
const UNKNOWN_PEER = '(알 수 없음)'; // hangul-ok: 서버가 상대를 못 찾을 때 보내는 값과 견주는 값(데이터)

export function shownName(name, t = koT) {
  if (name === DELETED) return t('common.deletedAccount');
  if (name === UNKNOWN_PEER) return t('common.unknownPeer');
  return name;
}

/** 1:1 대화 방의 제목은 방 종류와 상대 이름에서 그립니다(서버가 보낸 title 은 옛 앱용 한국어일 수 있음). 다른 방은 그대로. */
export function shownRoom(room, t = koT) {
  if (!room || room.kind !== 'dm' || !room.dm) return room;
  const name = shownName(room.dm.name, t);
  return name === room.dm.name && name === room.title ? room : { ...room, title: name, dm: { ...room.dm, name } };
}

export const shownRooms = (rooms, t = koT) => (Array.isArray(rooms) ? rooms.map((r) => shownRoom(r, t)) : rooms);
