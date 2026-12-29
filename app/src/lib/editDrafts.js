// 고치던 글(S2P-08): 보낸 글을 고치다가 다른 채널에 다녀와도, 쓰던 새 글처럼 고치던 그대로 이어져요. Mac·폰이 같이 씀.
// 앱이 켜져 있는 동안 메모리에만 둬요. 저장·취소·채널을 나감·로그아웃에서 지워요.
// key: Mac 은 글 번호, 폰은 '채널/스레드'(한 화면에 하나만 고침).
const kept = new Map(); // key → { roomId, message(고치기를 연 때의 글), text, picks }
let signIn = {}; // 로그아웃하면 바뀜. 그 안에는 나간 채널 → 나간 횟수: 그 전에 꺼낸 그 채널의 글을 도로 두지 않게

export const keptEdit = (key) => kept.get(key) || null;
export const keepEdit = (key, entry) => { kept.set(key, entry); };
export const dropEdit = (key) => { kept.delete(key); };

/** 저장을 보내는 동안 꺼내 둬요(그사이 돌아와도 이미 보낸 고침이 다시 열리지 않게). → 저장하지 못했을 때 도로 두는 함수 */
export function takeEdit(key) {
  const entry = kept.get(key);
  const now = signIn, room = Number(entry?.roomId), left = now[room];
  kept.delete(key);
  return () => { if (entry && now === signIn && left === now[room] && !kept.has(key)) kept.set(key, entry); };
}

/** 그 채널을 나감·볼 수 없게 됨 */
export function dropRoomEdits(roomId) {
  signIn[Number(roomId)] = (signIn[Number(roomId)] || 0) + 1;
  for (const [key, x] of kept) if (Number(x.roomId) === Number(roomId)) kept.delete(key);
}

/** 로그아웃·계정이 바뀜 */
export function clearEdits() { signIn = {}; kept.clear(); }
