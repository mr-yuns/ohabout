// 방(채널·다이렉트 메시지) 동작 목록 하나(U-005, 설계 ACTION-MAP §2). 항목·순서·글·권한 규칙은 여기 한 곳에서 정하고,
// 여는 곳(surface)마다 그곳에서 달리 닿을 수 없는 항목만 골라 보여요(제품 결정 2026-12, 'r2 메뉴 다듬기').
//   · 'row'    목록 줄 ⋯·우클릭(Mac Sidebar·HomeBoard) · 폰 줄 길게 누르기 시트: 방을 열지 않고 하는 일만.
//               정보·파일·내 역할·봇·채널 설정은 열어서 봐요. 그룹에 넣기는 그룹 칩 메뉴의 [채널/다이렉트 메시지 고르기]에서.
//   · 'header' 열린 방의 머리 ⋯(Mac Room.jsx) · 폰 방 머리 ⋯ 시트: 방 안에서 다른 단추로 닿지 않는 일만.
//               채널 정보(⌘I·정보 단추) 안에 파일·링크·내 역할이 있고, 내 봇은 머리 봇 칩, 모두 읽음은 열면 저절로라 빼요.
// 권한 규칙은 예전 그대로예요: 보관 = canArchiveRoom, 나가기·삭제 = roomExitAction(lib/roomExit.js).
// 순수 함수라 React·창 없이 시험해요(test/roomActions.test.mjs).
import { canArchiveRoom, roomExitAction } from './roomExit.js';

/** Mac 에만 있는 항목(폰 시트는 뺌): 옆에 나란히 열기 · 새 창에서 열기 — 폰은 한 화면에 한 곳만 보여요. */
export const ROOM_MAC_ONLY = Object.freeze(['beside', 'newWindow']);

/** 여는 곳마다 보이는 항목(순서는 아래 목록 순서). 나가기 자리는 roomExitAction 이 셋 중 하나를 골라요. */
export const ROOM_SURFACES = Object.freeze({
  row: Object.freeze(['favorite', 'mute', 'readAll', 'beside', 'newWindow', 'invite', 'archive', 'unarchive', 'leaveDm', 'deleteRoom', 'leave']),
  header: Object.freeze(['favorite', 'mute', 'invite', 'svcBots', 'roomSettings', 'archive', 'unarchive', 'leaveDm', 'deleteRoom', 'leave']),
});

/**
 * 방 동작 목록.
 * info: 방 목록 한 줄 { id, joined, archived, dm, favorite, muted, unread, createdBy, canArchive, memberCount }
 * user: 나 { id, isAdmin, features }
 * opts:
 *   surface: 'row' | 'header' — 여는 곳(ROOM_SURFACES)
 *   platform: 'mac' | 'phone' — 'phone' 이면 ROOM_MAC_ONLY 를 빼요
 *   svcOn: 서버가 서비스 봇을 켠 계정(기본: user.features.serviceBots === true)
 *   beside: '옆에 나란히 열기'를 보일지(한 작업 공간이 켜져 있을 때, 부른 쪽이 정함)
 *   newWindow: '새 창에서 열기'를 보일지(Mac 에서 새 창을 열 수 있을 때, 부른 쪽이 정함)
 *   folded: 좁은 머리에서 접힌 단추들 [{ label(번역한 글), icon(React 요소), hint?(단축키 글), run() }] → 맨 위 '이 화면' 묶음(머리에서만)
 * → 항목 배열:
 *   { id, icon(Icon 이름), label(사전 키), filled?, danger?, disabled?, hint?(사전 키, 흐린 까닭) }
 *   { id: 'folded:<n>', text, iconEl, keys?, run }(folded 에서 온 것)
 *   { sep: true } · { title: 사전 키 }(작은 제목)
 *   구분선은 정리돼 있어요(처음·끝·연달아 나오는 것 없음).
 * id 는 부른 쪽 동작 이름이에요(App.jsx roomAction · 폰 RowActions.jsx run): favorite mute readAll beside newWindow
 * invite svcBots roomSettings archive unarchive leaveDm deleteRoom leave.
 */
export function roomActions(info, user, { surface = 'row', platform = 'mac', svcOn, beside = false, newWindow = false, folded = [] } = {}) {
  if (!info) return [];
  const mac = platform !== 'phone';
  const shown = ROOM_SURFACES[surface] || ROOM_SURFACES.row;
  const dm = !!info.dm;
  const joined = !!info.joined;
  const live = joined && !info.archived;
  const manage = joined && !dm;
  const svc = svcOn ?? user?.features?.serviceBots === true;
  const out = [];

  // (이 화면) 좁은 머리에서 접힌 단추
  const fold = surface === 'header' ? (folded || []).filter(Boolean) : [];
  if (fold.length) {
    out.push({ title: 'chat.roomMenu.thisScreen' });
    fold.forEach((f, i) => out.push({ id: `folded:${i}`, text: f.label, iconEl: f.icon, ...(f.hint ? { keys: f.hint } : {}), run: f.run }));
    out.push({ sep: true });
  }

  // 되돌리기 쉬운 것
  out.push({ id: 'favorite', icon: 'Star', filled: !!info.favorite, label: info.favorite ? 'chat.roomMenu.unfavorite' : 'chat.roomMenu.favorite' });
  if (joined) {
    out.push({ id: 'mute', icon: info.muted ? 'Bell' : 'BellOff', label: info.muted ? 'chat.roomMenu.unmute' : 'chat.roomMenu.mute' });
    out.push({ id: 'readAll', icon: 'CheckAll', label: 'chat.roomMenu.readAll', ...(info.unread ? {} : { disabled: true, hint: 'chat.roomMenu.noUnread' }) });
  }

  // 열기(Mac)
  out.push({ sep: true });
  if (mac && beside && live) out.push({ id: 'beside', icon: 'Split', label: 'chat.roomMenu.beside' });
  if (mac && newWindow) out.push({ id: 'newWindow', icon: 'Out', label: 'chat.roomMenu.newWindow' });

  // 사람·봇·설정
  out.push({ sep: true });
  if (manage && !info.archived) out.push({ id: 'invite', icon: 'PersonAdd', label: 'chat.room.invite' });
  if (svc && live) out.push({ id: 'svcBots', icon: 'ServiceBot', label: 'chat.roomMenu.svcBots' });
  if (manage && !info.archived) out.push({ id: 'roomSettings', icon: 'Gear', label: 'room.dlg.settingsTitle' });

  // 보관·나가기(누르면 확인을 거쳐요, 부른 쪽 그대로)
  out.push({ sep: true });
  if (manage && canArchiveRoom(info, user)) {
    out.push(info.archived
      ? { id: 'unarchive', icon: 'Archive', label: 'chat.roomMenu.unarchive' }
      : { id: 'archive', icon: 'Archive', label: 'solo.verb.archiveLabel' });
  }
  if (joined) {
    const exit = roomExitAction(info);
    if (exit === 'leaveDm') out.push({ id: 'leaveDm', icon: 'Exit', danger: true, label: 'chat.roomMenu.leaveDm' });
    else if (exit === 'deleteRoom') out.push({ id: 'deleteRoom', icon: 'Trash', danger: true, label: 'chat.roomMenu.deleteRoom' });
    else if (exit === 'leave') out.push({ id: 'leave', icon: 'Exit', danger: true, label: 'chat.roomMenu.leave' });
  }

  const keep = (x) => x.sep || x.title || x.run || (shown.includes(x.id) && (mac || !ROOM_MAC_ONLY.includes(x.id)));
  return tidySeps(out.filter(keep));
}

/** 이어진 구분선·처음과 끝의 구분선은 하나로/빼기(작은 제목 바로 앞 구분선은 남겨요) */
export function tidySeps(items) {
  const out = [];
  for (const x of items) {
    if (x.sep && (!out.length || out[out.length - 1].sep)) continue;
    out.push(x);
  }
  while (out.length && out[out.length - 1].sep) out.pop();
  return out;
}
