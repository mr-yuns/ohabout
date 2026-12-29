import { cidKeeper } from './outbox.js';

// 게임 만들기 창에 쓰던 값과 그 전송 번호(두 앱 같이). 앱이 켜져 있는 동안 이 기기의 메모리에만 있어요.
// 사람·방·종류마다 따로라, 방을 옮기거나 [다른 게임]·고르기 창을 닫아도 그 방에서 다시 열면 이어 써요. 올리면 그 방 것을 비우고, 창에서 버리면 그 종류만 지워요.
const rooms = new Map();
const cids = new Map(); // 방마다 { 종류: 전송 번호(outbox.js cidKeeper) }
const keyOf = (meId, roomId) => `${meId}:${roomId}`;

/** 쓰던 값(없으면 null) */
export const keptGame = (meId, roomId, type) => rooms.get(keyOf(meId, roomId))?.[type] ?? null;
/** 쓰는 대로 남겨요. value 가 null 이면(처음 모습 그대로거나 버렸음) 지워요. */
export function keepGame(meId, roomId, type, value) {
  const key = keyOf(meId, roomId);
  const { [type]: _, ...rest } = rooms.get(key) || {};
  const next = value ? { ...rest, [type]: value } : rest;
  if (Object.keys(next).length) rooms.set(key, next); else rooms.delete(key);
}
/** 창에서 버렸어요: 쓰던 값도 전송 번호도 지워요. */
export function dropGame(meId, roomId, type) {
  keepGame(meId, roomId, type, null);
  delete cids.get(keyOf(meId, roomId))?.[type];
}
export const clearGames = (meId, roomId) => { rooms.delete(keyOf(meId, roomId)); cids.delete(keyOf(meId, roomId)); };

const CID_MS = 10 * 60_000;
/**
 * 만들기 창을 열 때 받는 전송 번호. 답을 못 받고 나갔다가 다시 열어 그대로 올리면 같은 번호라 두 장이 되지 않아요.
 * 10분이 지나면 새 번호예요(한참 뒤 같은 내용으로 또 만든 것은 새 게임이에요. 같은 번호면 서버가 옛 글을 돌려주고 아무것도 올라가지 않아요).
 */
export function gameCid(meId, roomId, type) {
  const key = keyOf(meId, roomId);
  const of = cids.get(key) || {};
  if (!(of[type]?.unsureAt > Date.now() - CID_MS)) of[type] = cidKeeper();
  cids.set(key, of);
  return of[type];
}
