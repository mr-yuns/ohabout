// 목록 줄에서 할 수 있는 일(폰 P2): 채널·다이렉트 메시지 줄과 에이전트 작업 줄의 밀기 칸과 길게 누르기 시트 항목.
// 시트 항목은 Mac 의 줄 메뉴와 같은 순서·같은 글·같은 권한 규칙입니다.
//   · 채널·DM: app/src/components/RoomMenu.jsx(권한은 app/src/lib/roomExit.js canArchiveRoom·roomExitAction)
//   · 작업: app/src/lib/soloList.js sessionMenuItems(막힌 항목은 흐리게 + 까닭 한 줄)
// 폰에서 할 수 없는 Mac 항목은 뺍니다(아래 LEFT_OUT, 까닭은 주석). 밀기 칸 배열의 [0] 은 늘 가장자리 쪽 칸이고 가득 밀면 그 칸의 동작을 해요(rowSwipe.js).
// 시험: test/row-actions.test.mjs
import { canArchiveRoom, roomExitAction } from '@app/lib/roomExit.js';
import { roomKind } from '@core/roomTerms.mjs';
import { sessionMenuItems } from '@app/lib/soloList.js';

/**
 * Mac 줄 메뉴에 있지만 폰에는 두지 않는 항목과 까닭(보고·시험용).
 *   beside: 옆에 나란히 열기 — 폰은 한 화면에 한 곳만 보여요(분할 보기 없음)
 *   export: Markdown 으로 내보내기 — Mac 의 저장 창으로 Mac 에 파일을 만들어요
 *   desktop · open · copy: Claude 데스크톱·터미널에서 열기·이어 가는 명령 복사 — Mac 의 다른 앱에서 여는 일
 *   pick: 선택 — 여러 줄을 고르는 Mac 목록의 선택 모드(폰은 줄 하나씩)
 */
export const LEFT_OUT = Object.freeze({ room: ['beside'], task: ['beside', 'export', 'desktop', 'open', 'copy', 'pick'] });

/** 작업 줄 시트에 두는 Mac 항목(이 순서는 sessionMenuItems 가 정함) */
export const TASK_SHEET_IDS = Object.freeze(['pin', 'read', 'rename', 'fork', 'archive', 'delete']);

// 칸 모양(색은 토큰만: accent · warn · danger · neutral(--chip))
const TILE = {
  readAll: { icon: 'CheckAll', tone: 'accent', label: 'mobile.rows.read' },
  favorite: { icon: 'Star', tone: 'warn', label: 'mobile.rows.favorite' },
  unfavorite: { icon: 'Star', tone: 'warn', label: 'mobile.rows.unfavorite' },
  mute: { icon: 'BellOff', tone: 'neutral', label: 'mobile.rows.mute' },
  unmute: { icon: 'Bell', tone: 'neutral', label: 'mobile.rows.unmute' },
  archive: { icon: 'Archive', tone: 'accent', label: 'solo.verb.archiveLabel' },
  unarchive: { icon: 'Archive', tone: 'accent', label: 'solo.verb.unarchiveLabel' },
  leave: { icon: 'Exit', tone: 'danger', label: 'mobile.rows.leave' },
  leaveDm: { icon: 'Exit', tone: 'danger', label: 'mobile.rows.leave' },
  deleteRoom: { icon: 'Trash', tone: 'danger', label: 'common.delete' },
  pin: { icon: 'Pin', tone: 'warn', label: 'mobile.rows.pin' },
  unpin: { icon: 'Pin', tone: 'warn', label: 'mobile.rows.unpin' },
  read: { icon: 'CheckAll', tone: 'accent', label: 'mobile.rows.read' },
  delete: { icon: 'Trash', tone: 'danger', label: 'common.delete' },
};
// id: 할 일(시트 항목과 같은 이름), look: 칸 모양
const tile = (id, look = id) => ({ id, ...TILE[look] });

/**
 * 채널·DM 줄의 밀기 칸. info: 방 목록 한 줄, user: 나({ id, isAdmin })
 * 왼쪽 끝(오른쪽으로 밀기): 모두 읽음(안 읽은 것이 있을 때) · 즐겨찾기
 * 오른쪽 끝(왼쪽으로 밀기): 알림 끄기 · 보관(만든 사람·관리자) 또는 나가기(DM 나가기, 혼자 남은 채널은 삭제). 가장자리는 보관/나가기
 * 보관한 채널: 오른쪽 끝에 보관 해제(권한이 있을 때) 또는 나가기만
 */
export function roomSwipe(info, user) {
  if (!info) return { lead: [], trail: [] };
  const owner = !info.dm && canArchiveRoom(info, user);
  const exit = roomExitAction(info);
  const exitTile = exit ? [tile(exit)] : [];
  if (info.archived) return { lead: [], trail: owner ? [tile('unarchive')] : exitTile };
  const lead = [...(info.joined && info.unread ? [tile('readAll')] : []), tile('favorite', info.favorite ? 'unfavorite' : 'favorite')];
  const trail = [...(owner && info.joined ? [tile('archive')] : exitTile), ...(info.joined ? [tile('mute', info.muted ? 'unmute' : 'mute')] : [])];
  return { lead, trail };
}

/**
 * 채널·DM 줄을 길게 눌러 여는 시트 항목(Mac RoomMenu 와 같은 순서·글·권한).
 * → [{ id, icon, label(사전 키), params?, danger?, disabled?, hint?(사전 키), check? } | { sep: true } | { title: 사전 키 }]
 * groups: 이 탭에 보이는 즐겨찾는 그룹(null 이면 그룹 칸 없음), svcOn: 서버가 서비스 봇을 켠 계정
 */
export function roomSheetItems(info, user, { groups = null, svcOn = false } = {}) {
  if (!info) return [];
  const owner = canArchiveRoom(info, user);
  const dm = !!info.dm;
  const manage = info.joined && !dm;
  const exit = roomExitAction(info);
  const out = [
    { id: 'favorite', icon: 'Star', filled: !!info.favorite, label: info.favorite ? 'chat.roomMenu.unfavorite' : 'chat.roomMenu.favorite' },
    ...(info.joined ? [{ id: 'mute', icon: info.muted ? 'Bell' : 'BellOff', label: info.muted ? 'chat.roomMenu.unmute' : 'chat.roomMenu.mute' }] : []),
    ...(info.joined ? [{ id: 'readAll', icon: 'CheckAll', label: 'chat.roomMenu.readAll', disabled: !info.unread, ...(info.unread ? {} : { hint: 'chat.roomMenu.noUnread' }) }] : []),
  ];
  // 즐겨찾는 그룹에 넣기(Mac 사이드바 줄의 메뉴와 같음). 보관한 채널은 그룹에 넣지 않아요(그룹 화면이 보관한 채널을 고르지 않음).
  if (groups && info.joined && !info.archived) {
    out.push({ sep: true }, { title: 'chat.roomMenu.addToGroup' });
    for (const g of groups) out.push({ id: `group:${g.id}`, text: g.name, check: (g.roomIds || []).includes(info.id) });
    out.push({ id: 'groupNew', icon: 'Plus', label: 'chat.roomMenu.newGroup' }, { sep: true });
  }
  out.push({ sep: true }, { id: 'info', icon: 'Panel', label: 'chat.roomMenu.info', params: { kind: roomKind(info) || '' } });
  if (info.joined) out.push({ id: 'files', icon: 'Clip', label: 'chat.roomMenu.files' });
  if (manage && !info.archived) out.push({ id: 'invite', icon: 'PersonAdd', label: 'chat.room.invite' });
  if (svcOn && info.joined && !info.archived) out.push({ id: 'svcBots', icon: 'ServiceBot', label: 'chat.roomMenu.svcBots' });
  if (manage && !info.archived) out.push({ id: 'roomSettings', icon: 'Gear', label: 'room.dlg.settingsTitle' }); // 채널 설정 화면(RoomSettings.jsx)
  if (dm && info.joined) out.push({ sep: true }, { id: 'leaveDm', icon: 'Exit', danger: true, label: 'chat.roomMenu.leaveDm' });
  if (manage) {
    out.push({ sep: true });
    if (owner) out.push({ id: info.archived ? 'unarchive' : 'archive', icon: 'Archive', label: info.archived ? 'chat.roomMenu.unarchive' : 'solo.verb.archiveLabel' });
    out.push(exit === 'deleteRoom'
      ? { id: 'deleteRoom', icon: 'Trash', danger: true, label: 'chat.roomMenu.deleteRoom' }
      : { id: 'leave', icon: 'Exit', danger: true, label: 'chat.roomMenu.leave' });
  }
  return tidySeps(out);
}

/** 이어진 구분선·처음과 끝의 구분선은 하나로/빼기 */
export function tidySeps(items) {
  const out = [];
  for (const x of items) {
    if (x.sep && (!out.length || out[out.length - 1].sep)) continue;
    out.push(x);
  }
  while (out.length && out[out.length - 1].sep) out.pop();
  return out;
}

/** 폰 작업 줄(remoteAi slimRow) → Mac 메뉴가 보는 모양. 폰 목록에는 채널에 묶인 대화·보관한 대화가 오지 않아요. */
export const taskTarget = (row) => ({
  key: row.key, ai: row.ai, name: row.name, has: !row.fresh, pinned: !!row.pinned, unreadReply: row.unread ? true : undefined,
  busy: !!row.busy, channel: null, archived: false,
});

/**
 * 작업 줄의 밀기 칸.
 * 왼쪽 끝: 고정(가장자리) · 읽음(새 답이 있을 때). 오른쪽 끝: 보관 · 삭제(가장자리, 확인을 거침).
 * Mac 메뉴에서 막힌 동작(보내기 전 대화의 보관 등)은 칸에서 빼요(시트에서는 흐리게 까닭과 함께).
 */
export function taskSwipe(row) {
  if (!row) return { lead: [], trail: [] };
  const { items } = sessionMenuItems(taskTarget(row));
  const ok = (id) => items.some((x) => x.id === id && !x.disabled);
  return {
    lead: [...(ok('pin') ? [tile('pin', row.pinned ? 'unpin' : 'pin')] : []), ...(ok('read') ? [tile('read')] : [])],
    trail: [...(ok('delete') ? [tile('delete')] : []), ...(ok('archive') ? [tile('archive')] : [])],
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
