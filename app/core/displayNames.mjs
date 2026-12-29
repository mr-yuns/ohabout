// 서버가 저장·전송하는 한국어 자리표시 이름(삭제된 계정·알 수 없음)을 보는 사람의 언어로 바꿔 보여 줍니다.
// 옛 앱과 옛 줄을 위해 서버는 이 값을 그대로 보내므로, 새 앱이 화면에 그릴 때만 바꿉니다. 다른 이름은 그대로 돌려줍니다.
import { koT } from './i18n/index.mjs';

const DELETED = '삭제된 계정'; // hangul-ok: 서버가 지운 계정에 남기는 저장 이름과 견주는 값(데이터)
const NO_PEER = '(알 수 없음)'; // hangul-ok: 옛 서버가 상대를 찾지 못한 1:1 대화에 보내던 값과 견주는 값(데이터). 계정을 삭제했는지 워크스페이스에서 빠졌는지 알 수 없어요

export function shownName(name, t = koT) {
  if (name === DELETED) return t('common.deletedAccount');
  if (name === NO_PEER) return t('server.names.unknown');
  return name;
}

/** 질문을 받은 사람들 [{ userId, name }]. 저장된 이름(meta.targets)에는 지운 계정의 자리표시 이름이 있을 수 있어 화면에 그릴 때는 이 함수로 읽어요. */
export const shownTargets = (m, t = koT) => (m?.meta?.targets?.length ? m.meta.targets : [{ userId: m?.targetUserId, name: m?.targetName }]).map((x) => ({ ...x, name: shownName(x.name, t) }));

/** 1:1 대화 방의 제목은 방 종류와 상대 이름에서 그립니다(서버가 보낸 title 은 옛 앱용 한국어일 수 있음). 다른 방은 그대로. */
export function shownRoom(room, t = koT) {
  if (!room || room.kind !== 'dm' || !room.dm) return room;
  const name = shownName(room.dm.name, t);
  return name === room.dm.name && name === room.title ? room : { ...room, title: name, dm: { ...room.dm, name } };
}

export const shownRooms = (rooms, t = koT) => (Array.isArray(rooms) ? rooms.map((r) => shownRoom(r, t)) : rooms);
