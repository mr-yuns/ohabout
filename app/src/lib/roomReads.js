// 채널 정보가 지난 메시지에서 모은 것(폰 사진·파일·링크·투표·게임·스레드, Mac 투표·게임)을 채널마다 기억해요.
// 채널 정보를 다시 열면 처음부터 읽지 않고 읽던 자리에서 이어요. 메모리에만 두고, 로그아웃하면 모두 버려요.
// 보이는 사람이 바뀌었거나(차단·삭제된 계정) 연결이 끊겨 그사이 고친 글을 놓쳤을 수 있으면 버리고 다시 읽어요. 아직 열리지 않던 글이 섞인 것은 열쇠가 온 때에도요.
const ROOMS = 4;
const kept = new Map(); // 채널 → { value, update }. 오래 열지 않은 것이 앞
const dry = new Map(); // 목록 → 새로 찾은 것 없이 이어 읽은 쪽 수(useReadOn.js)

export const recallRead = (roomId) => kept.get(roomId)?.value ?? null;
/** update(value, msg): 화면이 열려 있지 않은 동안 온 실시간 알림을 반영한 값(null 이면 버림) */
export function keepRead(roomId, value, update) {
  kept.delete(roomId);
  kept.set(roomId, { value, update });
  if (kept.size > ROOMS) kept.delete(kept.keys().next().value);
}
export const dryOf = (id) => dry.get(id) || 0;
export const setDry = (id, n) => { if (n) dry.set(id, n); else dry.delete(id); };
export function forgetRead(roomId) {
  kept.delete(roomId);
  for (const id of dry.keys()) if (id.startsWith(`${roomId}:`)) dry.delete(id);
}
export function clearReads() { kept.clear(); dry.clear(); }

/** 읽을 때 열리지 않던 글이 섞여 있는지: 사진·투표였어도 목록에 없고, 열쇠가 오면 열릴 수 있어요 */
export const holdsLocked = (value) => (value?.list || value?.messages || []).some((m) => m.locked && m.locked !== 'gone');

/**
 * 화면에 보이는 줄(data-post: 글 번호) 가운데 가장 지난 글. 다시 읽을 때 여기까지만 읽어, 길게 읽어 둔 목록도 처음부터 모두 다시 받지 않아요.
 * 보이는 줄이 없으면 Infinity(가장 새 쪽만). 덮인 화면(inert)의 줄은 보지 않아요
 */
export function oldestSeen(box) {
  let id = Infinity;
  for (const el of box?.querySelectorAll?.('[data-post]') || []) {
    if (el.closest?.('[inert]')) continue;
    const at = el.getBoundingClientRect?.(); // 자리를 잴 수 없으면 보이는 것으로 쳐요
    if (!at || (at.height && at.bottom > 0 && at.top < globalThis.innerHeight)) id = Math.min(id, Number(el.getAttribute('data-post')) || id);
  }
  return id;
}

// 연결이 끊긴 사이 고치거나 지운 글은 알림이 오지 않아요. 다시 이어지거나 열쇠가 오면 떠 있는 채널 정보에 알려 지난 글을 다시 읽게 해요.
const open = new Set();
/** fn(why): 다시 이어졌을 때('hello')·열쇠가 왔을 때('keys') 부를 것 → 그만 듣기 */
export const onReadsStale = (fn) => { open.add(fn); return () => { open.delete(fn); }; };

// 열쇠는 여러 방의 것이 잇달아 와요: 처음 것에 바로 알리고, 그 뒤 1초 안에 더 온 것은 한 번으로 묶어 알려요.
const KEYS_REST = 1000;
let rest = null;
let more = false;
function keysCame() {
  for (const [id, row] of [...kept]) if (holdsLocked(row.value)) forgetRead(id);
  if (rest) { more = true; return; }
  for (const fn of [...open]) fn('keys');
  rest = setTimeout(() => { rest = null; if (more) { more = false; keysCame(); } }, KEYS_REST);
  rest.unref?.();
}

/** 앱이 받은 실시간 알림을 기억해 둔 것에 반영해요(두 앱의 맨 바깥 화면이 불러요. { type: 'keys' }: 열쇠가 바뀜) */
export function readsHeard(msg) {
  if (['hello', 'blocks.changed', 'account.cache.removed'].includes(msg?.type)) {
    clearReads();
    if (msg.type === 'hello') for (const fn of [...open]) fn('hello');
    return;
  }
  if (msg?.type === 'keys') { keysCame(); return; }
  const roomId = Number(msg?.roomId);
  const row = kept.get(roomId);
  if (!row) return;
  if (['room.cleared', 'room.accessLost'].includes(msg.type) || (msg.type === 'event' && (msg.event === 'room.deleted' || (msg.event === 'member.changed' && msg.data?.left)))) {
    forgetRead(roomId);
    return;
  }
  const value = msg.type === 'event' ? row.update(row.value, msg) : row.value;
  if (value) row.value = value; else forgetRead(roomId);
}
