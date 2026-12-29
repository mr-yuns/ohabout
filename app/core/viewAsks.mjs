// 메시지 보기 요청(열쇠 보관소의 'ask': 초대한 사람의 증거가 없는 처음 보는 사람이 채널·다이렉트 메시지·워크스페이스의 메시지를 보려 함)을
// 화면에 보일 줄로 바꾸고 사람마다 하나로 묶어요. Mac 메인·화면과 폰이 같이 써요(시험: app/test/viewAsks.test.mjs).
import { DIRECT } from './roomTerms.mjs';

/** 보려는 곳의 이름과 종류('room'·'dm'·'space'). room: 이 앱의 방 줄({ dm, title }), 모르면 null */
export function askPlace(ask, room = null) {
  if (ask.kind === 'space') return { target: String(ask.targetName || ''), kind: 'space' };
  // 서버가 다이렉트 메시지의 targetName 으로 보내는 글자는 이름이 아니라서, 방 줄의 title(상대 이름)만 써요.
  const sent = ask.targetName === DIRECT ? '' : String(ask.targetName || '');
  if (room?.dm || ask.targetName === DIRECT) return { target: String(room?.title || sent), kind: 'dm' };
  return { target: sent || String(room?.title || ''), kind: 'room' };
}

/** 요청 줄 → 사람마다 하나(받은 차례 그대로). 줄: { id, userId, name, email, target, kind } */
export function askPeople(rows) {
  const by = new Map();
  for (const r of rows || []) {
    const p = by.get(r.userId) || { userId: r.userId, name: r.name || '', email: r.email || '', places: [] };
    p.places.push({ id: r.id, target: r.target || '', kind: r.kind || 'room' });
    by.set(r.userId, p);
  }
  return [...by.values()];
}

/** 글에 넣을 값: 몇 곳인지, 한 곳이면 그 이름과 종류 */
export const askPlaceText = (places) => ({ n: places.length, place: places.length === 1 ? places[0].target : '', kind: places[0]?.kind || 'room' });
