// 목록 줄에서 할 수 있는 일(폰 P2): 채널·다이렉트 메시지 줄과 에이전트 작업 줄의 밀기 칸과 길게 누르기 시트 항목.
// 시트 항목은 Mac 의 줄 메뉴와 같은 목록이에요.
//   · 채널·DM: app/src/lib/roomActions.js roomActions(Mac RoomMenu.jsx 와 같은 목록, ACTION-MAP §2)
//   · 작업: app/src/lib/soloList.js sessionMenuItems(막힌 항목은 흐리게 + 까닭 한 줄)
// 폰에서 할 수 없는 Mac 항목은 뺍니다(아래 LEFT_OUT, 까닭은 주석). 밀기 칸 배열의 [0] 은 늘 가장자리 쪽 칸이고 가득 밀면 그 칸의 동작을 해요(rowSwipe.js).
// 밀기 칸 글은 74px 칸에 한 줄로 들어가는 짧은 말(알림 끄기·Mute, PA2-03)이고 온전한 이름은 시트에 있어요. 밀기에는 되돌리기 쉬운 동작만 둬요(B4): 앞쪽 = 읽음, 뒤쪽 = 알림 끄기·보관(방) / 보관(작업).
// 나가기·삭제처럼 되돌릴 수 없는 일은 밀기에 두지 않고 길게 누르기 시트에서만(누르면 확인 그대로).
// 시험: test/row-actions.test.mjs
import { roomActions, tidySeps } from '@app/lib/roomActions.js';
import { canArchiveRoom } from '@app/lib/roomExit.js';
import { sessionMenuItems } from '@app/lib/soloList.js';

export { tidySeps };

/**
 * Mac 줄 메뉴에 있지만 폰에는 두지 않는 항목과 까닭(보고·시험용).
 *   beside · newWindow: 옆에 나란히 열기 · 새 창에서 열기 — 폰은 한 화면에 한 곳만 보여요(분할 보기·창 없음)
 *   export: Markdown 으로 내보내기 — Mac 의 저장 창으로 Mac 에 파일을 만들어요
 *   desktop · open · copy: Claude 데스크톱·터미널에서 열기·이어 가는 명령 복사 — Mac 의 다른 앱에서 여는 일
 *   pick: 선택 — 여러 줄을 고르는 Mac 목록의 선택 모드(폰은 줄 하나씩)
 */
export const LEFT_OUT = Object.freeze({ room: ['beside', 'newWindow'], task: ['beside', 'export', 'desktop', 'open', 'copy', 'pick'] });

/** 작업 줄 시트에 두는 Mac 항목(이 순서는 sessionMenuItems 가 정함) */
export const TASK_SHEET_IDS = Object.freeze(['pin', 'read', 'rename', 'fork', 'archive', 'delete']);

// 칸 모양(색은 토큰만: accent · warn · danger · neutral(--chip)). 글은 칸에 들어가는 짧은 말(mobile.rows.*), 보관은 목록 항목과 같은 사전 키.
const TILE = {
  readAll: { icon: 'CheckAll', tone: 'accent', label: 'mobile.rows.read' },
  mute: { icon: 'BellOff', tone: 'neutral', label: 'mobile.rows.mute' },
  unmute: { icon: 'Bell', tone: 'neutral', label: 'mobile.rows.unmute' },
  archive: { icon: 'Archive', tone: 'accent', label: 'solo.verb.archiveLabel' },
  unarchive: { icon: 'Unarchive', tone: 'accent', label: 'chat.roomMenu.unarchive' },
  read: { icon: 'CheckAll', tone: 'accent', label: 'mobile.rows.read' },
};
// id: 할 일(시트 항목과 같은 이름), look: 칸 모양
const tile = (id, look = id) => ({ id, ...TILE[look] });

/**
 * 채널·DM 줄의 밀기 칸. info: 방 목록 한 줄, user: 나({ id, isAdmin })
 * 오른쪽으로 밀기(왼쪽 끝): 모두 읽음으로 표시(안 읽은 것이 있을 때, 가득 밀면 바로)
 * 왼쪽으로 밀기(오른쪽 끝): 알림 끄기/켜기(가장자리) · 보관(보관 권한)
 * 보관한 채널: 오른쪽 끝에 보관 해제(권한이 있을 때)만. 즐겨찾기·그룹·나가기는 길게 누르기 시트에.
 */
export function roomSwipe(info, user) {
  if (!info) return { lead: [], trail: [] };
  const owner = !info.dm && info.joined && canArchiveRoom(info, user);
  if (info.archived) return { lead: [], trail: owner ? [tile('unarchive')] : [] };
  const lead = info.joined && info.unread ? [tile('readAll')] : [];
  const trail = [...(info.joined ? [tile('mute', info.muted ? 'unmute' : 'mute')] : []), ...(owner ? [tile('archive')] : [])];
  return { lead, trail };
}

/**
 * 채널·DM 시트 항목 = roomActions(…, { platform: 'phone' }) (Mac RoomMenu 와 같은 목록·같은 여는 곳 규칙, Mac 전용 항목만 빠짐).
 * → [{ id, icon, label(사전 키), danger?, disabled?, hint?(사전 키), text? } | { sep: true } | { title: 사전 키 }]
 * surface: 'row'(줄 길게 누르기: 즐겨찾기 · 알림 · 모두 읽음 | 초대 | 보관 · 나가기) · 'header'(방 머리 ⋯: 즐겨찾기 · 알림 | 초대 · 채널 설정 | 보관 · 나가기)
 * folded: 방 머리 ⋯ 에서 열 때 맨 위 '이 화면' 묶음([{ label, icon, run }], roomActions 와 같음)
 */
export function roomSheetItems(info, user, { surface = 'row', folded = [] } = {}) {
  if (!info) return [];
  return roomActions(info, user, { surface, platform: 'phone', folded });
}

/** 폰 작업 줄(remoteAi slimRow) → Mac 메뉴가 보는 모양. 채널 작업 공간으로 옮긴 작업은 channel 이 있고(Mac 처럼 삭제만 막음), 보관한 대화는 오지 않아요. */
export const taskTarget = (row) => ({
  key: row.key, ai: row.ai, name: row.name, has: !row.fresh, pinned: !!row.pinned, unreadReply: row.unread ? true : undefined,
  busy: !!row.busy, channel: row.channel || null, archived: false,
});

/**
 * 작업 줄의 밀기 칸.
 * 오른쪽으로 밀기(왼쪽 끝): 읽음으로 표시(새 답이 있을 때). 왼쪽으로 밀기(오른쪽 끝): 보관. 고정·이름 바꾸기·분기·삭제는 길게 누르기 시트에.
 * Mac 메뉴에서 막힌 동작(보내기 전 대화의 보관 등)은 칸에서 빼요(시트에서는 흐리게 까닭과 함께).
 */
export function taskSwipe(row) {
  if (!row) return { lead: [], trail: [] };
  const { items } = sessionMenuItems(taskTarget(row));
  const ok = (id) => items.some((x) => x.id === id && !x.disabled);
  return {
    lead: ok('read') ? [tile('read')] : [],
    trail: ok('archive') ? [tile('archive')] : [],
  };
}

/** 작업 줄 시트: Mac sessionMenuItems 에서 폰이 할 수 있는 항목만(순서·글·막힌 까닭은 Mac 그대로) → { items(text: 이미 번역된 Mac 글), notes } */
export function taskSheetItems(row) {
  if (!row) return { items: [], notes: [] };
  const { items, notes } = sessionMenuItems(taskTarget(row));
  const kept = tidySeps(items.filter((x) => x.sep || TASK_SHEET_IDS.includes(x.id)));
  const why = new Set(kept.filter((x) => !x.sep && x.why).map((x) => (/[.?!]$/.test(x.why) ? x.why : `${x.why}.`)));
  return { items: kept.map((x) => (x.sep ? x : { id: x.id, text: x.label, danger: !!x.danger, disabled: !!x.disabled, icon: TASK_ICON[x.id] })), notes: notes.filter((n) => why.has(n)) };
}
/** 작업 화면 ⋯ 시트: 목록에서 길게 누를 때와 같은 것·같은 차례(열어 본 작업이라 읽음 표시만 뺌). 고정·보관하러 목록으로 되돌아가지 않게 */
export const TASK_SCREEN_SKIP = Object.freeze(['read']);
export const taskScreenItems = (row) => tidySeps(taskSheetItems(row).items.filter((x) => x.sep || !TASK_SCREEN_SKIP.includes(x.id)));
const TASK_ICON = { pin: 'Pin', read: 'CheckAll', rename: 'Edit', fork: 'Branch', archive: 'Archive', delete: 'Trash' };
