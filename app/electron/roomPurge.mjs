// 삭제된 방·나간 방의 이 Mac 자료 정리와, 방의 별도 창을 닫을 때를 정하는 규칙. Electron 을 쓰지 않습니다(시험: test/roomPurge.test.mjs).
// 이 Mac 의 사본에는 방 서버에 본문이 없는 옛 글(서버가 대화를 보관하기 전에 받은 글)이 들어 있을 수 있어, 지우면 되살릴 수 없습니다.
// 그래서 바로 지우는 것은 사람이 한 일이 분명할 때뿐이고, 방 서버의 말만으로는 바로 지우지 않습니다.
//   · 바로 지움  방이 삭제됨(purgeRoom: 그 방의 모든 자료), 내가 이 앱에서 직접 방을 나감(dropRoomCopy: 대화 사본만)
//   · 표시해 두었다가 7일 뒤에 지움(sweepLeftCopies)  방 서버가 "빠졌다"고만 알려 준 경우: 다른 기기에서 나감, 남이 나를 공간에서 뺌,
//     꺼져 있던 동안 빠짐. 그 사이 다시 구성원이 되면 표시를 풀고 사본을 그대로 씁니다.
//   · 지우지 않음  방 목록을 제대로 받지 못했거나, 그 방이 없다는 답(404 no_room)을 따로 받지 못한 경우, 시계가 이상한 경우
// dropRoomCopy 가 지우는 것은 대화 사본(글·첨부·찾기 색인·북마크)입니다. 내 AI 기록과 방별 설정(폴더 등)은 이 Mac 에만 있는 내 자료라 남깁니다.

const ALL = Number.MAX_SAFE_INTEGER;

/**
 * 삭제된 방 하나의 자료를 이 Mac 에서 지우고, 그 방에서 돌던 일을 멈춥니다. 다른 방의 자료와 작업은 건드리지 않습니다.
 *   · 내 AI: 도는 작업 멈춤, 줄 선 요청·질문 조사·흐름 작업 버림, 그 방의 승인·선택 대기 닫기, 진행 표시 지움(orchestrator.dropRoom)
 *   · 받아 둔 대화·첨부(chats), 찾기 색인(search), 북마크(bookmarks)
 *   · 내 AI 비공개 기록(logs.dropLog), 내 AI에게 붙였던 파일(aiFiles.clearRoom)
 *   · 그 방의 세션에 적어 둔 승인 규칙(soloStore.dropRoomRules)
 *   · 방별 상태 전체(store.dropRoom): 폴더 경로, 세션 번호, 바로 쓰기·올리기 전 확인 값, 정했음 표시, 작업 흐름의 이 Mac 상태
 * 멈추는 작업이 끝나기 전에 남긴 것(세션 번호·기록 줄)이 있을 수 있어, 그 방의 줄이 끝난 뒤 한 번 더 지웁니다.
 * sameScope(): 그사이 로그아웃·계정 바뀜이 없었는지(바뀌었으면 두 번째 정리는 하지 않음: 다른 계정·서버의 같은 번호 방을 지우지 않게).
 * @returns {Promise<void>} 두 번째 정리까지 끝나면 풀립니다.
 */
/**
 * 방 하나의 대화 사본을 이 Mac 에서 지웁니다: 받아 둔 글과 첨부(chats), 찾기 색인(search), 북마크(bookmarks), 다시 알림(reminders), 스레드 모아 보기 기록(threads), 보내지 않은 예약 메시지(scheduled). 다른 방의 자료는 건드리지 않습니다.
 * 내가 이 앱에서 직접 방을 나갔을 때, 그리고 빠진 방으로 표시한 지 7일이 지났을 때(sweepLeftCopies) 씁니다.
 */
export function dropRoomCopy(roomId, { chats, search, bookmarks, onBookmarks = () => {}, reminders = null, onReminders = () => {}, threads = null, onThreads = () => {}, scheduled = null, onScheduled = () => {} }) {
  if (!Number.isSafeInteger(roomId) || roomId <= 0) return;
  chats.clearRoom(roomId, ALL);
  chats.flush();
  search.clearRoom(roomId, ALL);
  const refs = bookmarks.dropRoom(roomId, ALL);
  if (refs) onBookmarks(refs);
  if (reminders?.dropRoom(roomId, ALL)) onReminders();
  if (threads?.dropRoom(roomId, ALL)) onThreads();
  if (scheduled?.dropRoom(roomId)) onScheduled();
}

export const LEFT_KEEP_MS = 7 * 24 * 3600e3; // 빠진 방의 사본을 지우기까지 두는 시간

/** 방 하나를 "빠진 방"으로 표시합니다(marks: 방 번호 → 표시한 때의 ms). 이미 표시돼 있으면 처음 표시한 때를 그대로 둡니다. 앞날로 적힌 표시(시계가 되돌아감)는 지금으로 다시 적습니다. */
export function markLeft(marks, roomId, now) {
  if (!Number.isSafeInteger(roomId) || roomId <= 0 || !Number.isFinite(now)) return false;
  const at = marks[roomId];
  if (Number.isFinite(at) && at > 0 && at <= now) return false;
  marks[roomId] = now;
  return true;
}

/**
 * 받아 둔 사본 가운데 내가 더는 참여하지 않는 방의 것을 다룹니다(방 목록을 온전히 받았을 때만 부릅니다).
 *   joined  방 서버에서 방금 받은, 내가 참여한 방의 번호들(보관된 방 포함)
 *   marks   방 번호 → "빠진 방"으로 표시한 때(ms). 여기서 고치고, 바뀌었으면 changed 로 알립니다(부르는 쪽이 저장)
 *   check   (방 번호) => 'gone' | 'member' | 'unknown'. 방 서버가 그 방이 없다고(404 no_room) 분명히 답했을 때만 'gone'
 * 규칙
 *   · 목록에 있는 방의 표시는 풉니다(다시 구성원이 됨).
 *   · 사본이 있는데 목록에 없는 방은 check 가 'gone' 일 때만 표시합니다. 그 밖의 답이면 아무것도 하지 않습니다('member' 면 표시를 풂).
 *   · 표시한 지 keepMs 가 지났고 지금도 'gone' 이면 그때 사본을 지웁니다. 표시가 앞날이면(시계가 되돌아감) 지우지 않고 지금으로 다시 적습니다.
 * @returns {Promise<{ dropped: number[], marked: number[], unmarked: number[], changed: boolean }>}
 */
export async function sweepLeftCopies(joined, { chats, search, bookmarks, onBookmarks = () => {}, reminders = null, onReminders = () => {}, threads = null, onThreads = () => {}, scheduled = null, onScheduled = () => {}, marks, check, now = Date.now(), keepMs = LEFT_KEEP_MS }) {
  const out = { dropped: [], marked: [], unmarked: [], changed: false };
  if (!Array.isArray(joined) || !marks || typeof check !== 'function') return out;
  const mine = new Set(joined);
  const unmark = (id) => { if (id in marks) { delete marks[id]; out.unmarked.push(Number(id)); out.changed = true; } };
  for (const id of Object.keys(marks)) if (mine.has(Number(id))) unmark(id);
  const candidates = new Set([...chats.roomIds(), ...Object.keys(marks).map(Number)].filter((id) => Number.isSafeInteger(id) && id > 0 && !mine.has(id)));
  for (const id of candidates) {
    let verdict = 'unknown';
    try { verdict = await check(id); } catch { verdict = 'unknown'; }
    if (verdict === 'member') { unmark(id); continue; }
    if (verdict !== 'gone') continue;
    const at = marks[id];
    if (!(Number.isFinite(at) && at > 0 && at <= now)) {
      marks[id] = now;
      out.marked.push(id);
      out.changed = true;
    } else if (now - at >= keepMs) {
      dropRoomCopy(id, { chats, search, bookmarks, onBookmarks, reminders, onReminders, threads, onThreads, scheduled, onScheduled });
      delete marks[id];
      out.dropped.push(id);
      out.changed = true;
    }
  }
  return out;
}

export function purgeRoom(roomId, { orchestrator, approvals, chats, search, bookmarks, logs, aiFiles, store, onBookmarks = () => {}, reminders = null, onReminders = () => {}, threads = null, onThreads = () => {}, scheduled = null, onScheduled = () => {}, solo = null, sameScope = () => true }) {
  if (!Number.isSafeInteger(roomId) || roomId <= 0) return Promise.resolve();
  const settled = orchestrator.dropRoom(roomId);
  for (const { item, finish } of [...approvals.values()]) if (item?.roomId === roomId) finish(item.choice ? null : 'deny', 'abort');
  const wipe = () => {
    dropRoomCopy(roomId, { chats, search, bookmarks, onBookmarks, reminders, onReminders, threads, onThreads, scheduled, onScheduled });
    logs.dropLog(roomId);
    aiFiles.clearRoom(roomId);
    store.dropRoom(roomId);
    solo?.dropRoomRules(roomId);
  };
  wipe();
  const again = () => { if (sameScope()) wipe(); };
  return Promise.resolve(settled).then(again, again);
}

/**
 * 방 서버가 보낸 알림을 보고 닫을 별도 창의 방 번호를 돌려줍니다(없으면 null).
 * 별도 창은 내가 구성원인 방만 엽니다. 그 방이 삭제됐거나 내가 그 방에서 나갔으면(직접 나감·공간에서 빠짐) 빈 뼈대로 남지 않게 닫습니다
 * (본 창이 나간 방을 닫고 홈으로 가는 것과 같은 규칙).
 */
export function popoutToClose(raw, meId) {
  if (raw?.type === 'rooms.changed' && raw.removed && raw.deleted) return Number(raw.removed) || null;
  if (raw?.type === 'event' && raw.event === 'member.changed' && meId && raw.data?.left === meId) return Number(raw.roomId) || null;
  return null;
}

/** 방 서버의 답이 "그 방에 더는 들어갈 수 없음"인지: 404 no_room(없거나 구성원이 아님)·403 private_room 만. 그 밖(끊김·500·다른 403·404)은 모름. */
export const roomGoneError = (e) => (e?.status === 404 && e?.code === 'no_room') || (e?.status === 403 && e?.code === 'private_room');

/**
 * 열어 둔 방을 다시 확인한 답으로 정할 것: 'lost'(그 방을 닫고 빠진 방으로 표시·작업 공간 정리) | 'keep'.
 * current: 확인을 시작한 뒤 계정·연결 회차가 그대로인지, connected: 지금 연결돼 있는지(끊겨서 난 오류는 모름).
 */
export function accessVerdict(error, { current = true, connected = true } = {}) {
  if (!current || !connected) return 'keep';
  return roomGoneError(error) ? 'lost' : 'keep';
}

/**
 * 방 목록을 온전히 받았을 때(앱을 켤 때 포함) 작업 공간 정리: 목록에 없는 방 가운데 방 서버가 들어갈 수 없다고 분명히 답한 방만 retire 해요.
 * 이미 "대화 없음"으로 남긴 것은 건너뛰고, 기다리는 사이 서버·계정이 바뀌었으면(sameScope) 그 뒤로는 아무것도 정리하지 않아요(바로 앞에서 다시 확인).
 *   check(방) → 'gone' | 'member' | 'unknown',  retire(방) → Promise
 * @returns {Promise<number[]>} 정리한 방 번호들
 */
export async function sweepWorkspaces({ joined = [], rooms = [], isOrphan = () => false, check, sameScope = () => true, retire }) {
  const mine = new Set(joined);
  const done = [];
  for (const id of rooms) {
    if (mine.has(id) || isOrphan(id) || !sameScope()) continue;
    let verdict = 'unknown';
    try { verdict = await check(id); } catch { verdict = 'unknown'; }
    if (verdict !== 'gone' || !sameScope()) continue;
    await retire(id);
    done.push(id);
  }
  return done;
}
