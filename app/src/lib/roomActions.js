// 방(채널·다이렉트 메시지) 동작 목록 하나(U-005, 설계 ACTION-MAP §2).
// Mac 목록 줄 ⋯·우클릭·방 머리 ⋯(RoomMenu.jsx)와 폰 길게 누르기 시트(mobile/src/ui/rowActions.js roomSheetItems)가
// 같은 목록·같은 순서·같은 글을 써요. 여는 곳마다 항목을 가르지 않아요(머리 ⋯ = 목록 ⋯ = 우클릭).
// 권한 규칙은 예전 그대로예요: 보관 = canArchiveRoom, 나가기·삭제 = roomExitAction(lib/roomExit.js).
// 순수 함수라 React·창 없이 시험해요(test/roomActions.test.mjs).
import { canArchiveRoom, roomExitAction } from './roomExit.js';
import { roomKind } from '../../core/roomTerms.mjs';

/** Mac 에만 있는 항목(폰 시트는 뺌): 옆에 나란히 열기 · 새 창에서 열기 — 폰은 한 화면에 한 곳만 보여요. */
export const ROOM_MAC_ONLY = Object.freeze(['beside', 'newWindow']);

/**
 * 방 동작 목록.
 * info: 방 목록 한 줄 { id, joined, archived, dm, favorite, muted, unread, createdBy, canArchive, memberCount }
 * user: 나 { id, isAdmin, features }
 * opts:
 *   platform: 'mac' | 'phone' — 'phone' 이면 ROOM_MAC_ONLY 를 빼요(단축키 표시 keys 도 뺌)
 *   groups: 즐겨찾는 그룹 [{ id, name, roomIds }] 또는 null(그룹 묶음 없음)
 *   svcOn: 서버가 서비스 봇을 켠 계정(기본: user.features.serviceBots === true)
 *   beside: '옆에 나란히 열기'를 보일지(한 작업 공간이 켜져 있을 때, 부른 쪽이 정함)
 *   newWindow: '새 창에서 열기'를 보일지(Mac 에서 새 창을 열 수 있을 때, 부른 쪽이 정함)
 *   folded: 좁은 머리에서 접힌 단추들 [{ label(번역한 글), icon(React 요소), hint?(단축키 글), run() }] → 맨 위 '이 화면' 묶음
 *   where: 'row' | 'header' | 'home' | 'tab' — 기록용(목록은 같아요, 접힌 단추는 folded 로만 들어와요)
 * → 항목 배열:
 *   { id, icon(Icon 이름), label(사전 키), params?, filled?, danger?, disabled?, hint?(사전 키, 흐린 까닭), keys?(단축키 글, Mac) }
 *   { id: 'group:<id>', text(그룹 이름), check(넣었는지) }
 *   { id: 'folded:<n>', text, iconEl, keys?, run }(folded 에서 온 것)
 *   { sep: true } · { title: 사전 키 }(작은 제목)
 *   구분선은 정리돼 있어요(처음·끝·연달아 나오는 것 없음).
 * id 는 부른 쪽 동작 이름이에요(App.jsx roomAction · 폰 RowActions.jsx run): favorite mute readAll group:<id> groupNew info files
 * members beside newWindow invite botSetup svcBots roomSettings archive unarchive leaveDm deleteRoom leave.
 */
export function roomActions(info, user, { platform = 'mac', groups = null, svcOn, beside = false, newWindow = false, folded = [] } = {}) {
  if (!info) return [];
  const mac = platform !== 'phone';
  const dm = !!info.dm;
  const joined = !!info.joined;
  const live = joined && !info.archived;
  const manage = joined && !dm;
  const svc = svcOn ?? user?.features?.serviceBots === true;
  const out = [];

  // (이 화면) 좁은 머리에서 접힌 단추
  const fold = (folded || []).filter(Boolean);
  if (fold.length) {
    out.push({ title: 'chat.roomMenu.thisScreen' });
    fold.forEach((f, i) => out.push({ id: `folded:${i}`, text: f.label, iconEl: f.icon, ...(f.hint ? { keys: f.hint } : {}), run: f.run }));
    out.push({ sep: true });
  }

  // 1~3 되돌리기 쉬운 것
  out.push({ id: 'favorite', icon: 'Star', filled: !!info.favorite, label: info.favorite ? 'chat.roomMenu.unfavorite' : 'chat.roomMenu.favorite' });
  if (joined) {
    out.push({ id: 'mute', icon: info.muted ? 'Bell' : 'BellOff', label: info.muted ? 'chat.roomMenu.unmute' : 'chat.roomMenu.mute' });
    out.push({ id: 'readAll', icon: 'CheckAll', label: 'chat.roomMenu.readAll', ...(info.unread ? {} : { disabled: true, hint: 'chat.roomMenu.noUnread' }) });
  }

  // 4 그룹에 넣기(보관한 채널은 그룹 화면이 고르지 않아 뺌)
  if (groups && live) {
    out.push({ sep: true }, { title: 'chat.roomMenu.addToGroup' });
    for (const g of groups) out.push({ id: `group:${g.id}`, text: g.name, check: (g.roomIds || []).includes(info.id) });
    out.push({ id: 'groupNew', icon: 'Plus', label: 'chat.roomMenu.newGroup' });
  }

  // 5~9 보기·열기
  out.push({ sep: true });
  out.push({ id: 'info', icon: 'Info', label: 'chat.roomMenu.info', params: { kind: roomKind(info) || '' }, ...(mac ? { keys: '⌘I' } : {}) });
  if (joined) out.push({ id: 'files', icon: 'Clip', label: 'chat.roomMenu.files' });
  if (manage) out.push({ id: 'members', icon: 'Person', label: 'chat.roomMenu.myRole' });
  if (mac && beside && live) out.push({ id: 'beside', icon: 'Split', label: 'chat.roomMenu.beside' });
  if (mac && newWindow) out.push({ id: 'newWindow', icon: 'Out', label: 'chat.roomMenu.newWindow' });

  // 10~13 사람·봇·설정
  out.push({ sep: true });
  if (manage && !info.archived) out.push({ id: 'invite', icon: 'PersonAdd', label: 'chat.room.invite' });
  if (live) out.push({ id: 'botSetup', icon: 'Bot', label: 'chat.roomMenu.botSetup' });
  if (svc && live) out.push({ id: 'svcBots', icon: 'ServiceBot', label: 'chat.roomMenu.svcBots' });
  if (manage && !info.archived) out.push({ id: 'roomSettings', icon: 'Gear', label: 'room.dlg.settingsTitle' });

  // 14~15 보관·나가기(누르면 확인을 거쳐요, 부른 쪽 그대로)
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

  const list = tidySeps(out);
  return mac ? list : tidySeps(list.filter((x) => !ROOM_MAC_ONLY.includes(x.id)));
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

