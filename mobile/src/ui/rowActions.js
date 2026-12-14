// 목록 줄에서 할 수 있는 일(폰 P2): 채널·다이렉트 메시지 줄과 에이전트 작업 줄의 밀기 칸과 길게 누르기 시트 항목.
// 시트 항목은 Mac 의 줄 메뉴와 같은 목록이에요.
//   · 채널·DM: app/src/lib/roomActions.js roomActions(Mac RoomMenu.jsx 와 같은 목록, ACTION-MAP §2)
//   · 작업: app/src/lib/soloList.js sessionMenuItems(막힌 항목은 흐리게 + 까닭 한 줄)
// 폰에서 할 수 없는 Mac 항목은 뺍니다(아래 LEFT_OUT, 까닭은 주석). 밀기 칸 배열의 [0] 은 늘 가장자리 쪽 칸이고 가득 밀면 그 칸의 동작을 해요(rowSwipe.js).
// 밀기 칸 글 = 시트(목록) 글이고(두 줄까지), 가장자리는 되돌리기 쉬운 동작이에요(보관·나가기·삭제는 안쪽 칸, 누르면 확인 그대로).
// 시험: test/row-actions.test.mjs
import { roomActions, tidySeps } from '@app/lib/roomActions.js';
import { canArchiveRoom, roomExitAction } from '@app/lib/roomExit.js';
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

/**
 * 목록에는 있지만 폰 줄 시트(RowActions.jsx run)가 아직 열 화면을 잇지 않은 항목: 내 역할 · 내 봇 설정.
 * 시트를 여는 화면이 이 둘을 처리하면 roomSheetItems(…, { withPending: true }) 로 부르거나 이 목록을 비워요.
 */
export const ROOM_SHEET_PENDING = Object.freeze(['members', 'botSetup']);

/** 작업 줄 시트에 두는 Mac 항목(이 순서는 sessionMenuItems 가 정함) */
export const TASK_SHEET_IDS = Object.freeze(['pin', 'read', 'rename', 'fork', 'archive', 'delete']);

// 칸 모양(색은 토큰만: accent · warn · danger · neutral(--chip)). 글은 목록 항목과 같은 사전 키.
const TILE = {
  readAll: { icon: 'CheckAll', tone: 'accent', label: 'chat.roomMenu.readAll' },
  favorite: { icon: 'Star', tone: 'warn', label: 'chat.roomMenu.favorite' },
  unfavorite: { icon: 'Star', tone: 'warn', label: 'chat.roomMenu.unfavorite' },
  mute: { icon: 'BellOff', tone: 'neutral', label: 'chat.roomMenu.mute' },
  unmute: { icon: 'Bell', tone: 'neutral', label: 'chat.roomMenu.unmute' },
  archive: { icon: 'Archive', tone: 'accent', label: 'solo.verb.archiveLabel' },
  unarchive: { icon: 'Archive', tone: 'accent', label: 'chat.roomMenu.unarchive' },
  leave: { icon: 'Exit', tone: 'danger', label: 'chat.roomMenu.leave' },
  leaveDm: { icon: 'Exit', tone: 'danger', label: 'chat.roomMenu.leaveDm' },
  deleteRoom: { icon: 'Trash', tone: 'danger', label: 'chat.roomMenu.deleteRoom' },
  pin: { icon: 'Pin', tone: 'warn', label: 'solo.menu.pin' },
  unpin: { icon: 'Pin', tone: 'warn', label: 'solo.menu.unpin' },
  read: { icon: 'CheckAll', tone: 'accent', label: 'solo.menu.markRead' },
  delete: { icon: 'Trash', tone: 'danger', label: 'common.delete' },
};
// id: 할 일(시트 항목과 같은 이름), look: 칸 모양
const tile = (id, look = id) => ({ id, ...TILE[look] });

/**
 * 채널·DM 줄의 밀기 칸. info: 방 목록 한 줄, user: 나({ id, isAdmin })
 * 오른쪽으로 밀기(왼쪽 끝): 모두 읽음으로 표시(안 읽은 것이 있을 때, 가장자리) · 즐겨찾기에 추가/빼기
 * 왼쪽으로 밀기(오른쪽 끝): 알림 끄기/켜기(가장자리) · 보관(보관 권한) · 나가기(DM 나가기, 혼자 남은 채널은 삭제)
 * 보관한 채널: 오른쪽 끝에 보관 해제(권한이 있을 때) 또는 나가기만
 */
export function roomSwipe(info, user) {
  if (!info) return { lead: [], trail: [] };
  const owner = !info.dm && info.joined && canArchiveRoom(info, user);
  const exit = roomExitAction(info);
  const exitTile = exit ? [tile(exit)] : [];
  if (info.archived) return { lead: [], trail: owner ? [tile('unarchive')] : exitTile };
  const lead = [...(info.joined && info.unread ? [tile('readAll')] : []), tile('favorite', info.favorite ? 'unfavorite' : 'favorite')];
  const trail = [...(info.joined ? [tile('mute', info.muted ? 'unmute' : 'mute')] : []), ...(owner ? [tile('archive')] : []), ...exitTile];
  return { lead, trail };
}

/**
 * 채널·DM 줄을 길게 눌러 여는 시트 항목 = roomActions(…, { platform: 'phone' }) (Mac RoomMenu 와 같은 목록, Mac 전용 항목만 빠짐).
 * → [{ id, icon, label(사전 키), params?, danger?, disabled?, hint?(사전 키), check?, text? } | { sep: true } | { title: 사전 키 }]
 * groups: 이 탭에 보이는 즐겨찾는 그룹(null 이면 그룹 칸 없음), svcOn: 서버가 서비스 봇을 켠 계정
 * folded: 방 머리 ⋯ 에서 열 때 맨 위 '이 화면' 묶음([{ label, icon, run }], roomActions 와 같음)
 * withPending: ROOM_SHEET_PENDING(내 역할·내 봇 설정)도 넣기(부른 쪽이 그 항목을 처리할 때)
 */
export function roomSheetItems(info, user, { groups = null, svcOn = false, folded = [], withPending = false } = {}) {
  if (!info) return [];
  const items = roomActions(info, user, { platform: 'phone', groups, svcOn, folded });
  return withPending ? items : tidySeps(items.filter((x) => !ROOM_SHEET_PENDING.includes(x.id)));
}

/** 폰 작업 줄(remoteAi slimRow) → Mac 메뉴가 보는 모양. 폰 목록에는 채널에 묶인 대화·보관한 대화가 오지 않아요. */
export const taskTarget = (row) => ({
  key: row.key, ai: row.ai, name: row.name, has: !row.fresh, pinned: !!row.pinned, unreadReply: row.unread ? true : undefined,
  busy: !!row.busy, channel: null, archived: false,
});

/**
 * 작업 줄의 밀기 칸.
 * 오른쪽으로 밀기(왼쪽 끝): 읽음으로 표시(새 답이 있을 때, 가장자리) · 고정. 왼쪽으로 밀기(오른쪽 끝): 보관(가장자리) · 삭제(안쪽, 확인을 거침).
 * Mac 메뉴에서 막힌 동작(보내기 전 대화의 보관 등)은 칸에서 빼요(시트에서는 흐리게 까닭과 함께).
 */
export function taskSwipe(row) {
  if (!row) return { lead: [], trail: [] };
  const { items } = sessionMenuItems(taskTarget(row));
  const ok = (id) => items.some((x) => x.id === id && !x.disabled);
  return {
    lead: [...(ok('read') ? [tile('read')] : []), ...(ok('pin') ? [tile('pin', row.pinned ? 'unpin' : 'pin')] : [])],
    trail: [...(ok('archive') ? [tile('archive')] : []), ...(ok('delete') ? [tile('delete')] : [])],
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
const TASK_ICON = { pin: 'Pin', read: 'CheckAll', rename: 'Edit', fork: 'Branch', archive: 'Archive', delete: 'Trash' };
