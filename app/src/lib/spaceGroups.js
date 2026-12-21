// 전체 공간을 볼 때 사이드바 방 목록을 공간별 묶음으로 만드는 규칙(화면은 이 결과를 그리기만 합니다).
// 서버는 원래 내가 속한 모든 공간의 방만 돌려주므로, 여기서는 따로 권한을 가르지 않고 묶고 줄 세우기만 합니다.
import { countsUnread } from '../../electron/notifyRules.mjs';

// 1:1 대화 상대가 이 공간 구성원인지. 새 서버는 방 목록 줄에 dm.spaceIds(내 공간 가운데 상대가 구성원인 공간, GET /api/rooms?dmSpaces=1)를 주고
// 공간 목록에 memberIds 를 주지 않아요(GET /api/spaces?members=0, 설계 H2). dm.spaceIds 가 없으면(옛 서버) 공간의 memberIds 로 봐요.
export function dmInSpace(room, space) {
  if (!room?.dm || !space) return false;
  if (Array.isArray(room.dm.spaceIds)) return room.dm.spaceIds.includes(space.id);
  return (space.memberIds || []).includes(room.dm.userId);
}

// 지금 공간 보기에서 이 방이 목록에 나오는지. 전체 공간을 보는 중에는 내 모든 공간의 방과 1:1 대화가 나오고,
// 팀 공간을 보는 중에는 그 공간의 방과 상대가 그 공간 구성원인 1:1 대화만 나옵니다.
export function visibleInSpace(room, space) {
  if (!space) return true;
  if (space.isDefault) return true;
  if (room.dm) return dmInSpace(room, space);
  return room.spaceId === space.id;
}

// 1:1 대화를 열 때 맞출 공간: 보통은 전체 공간이고, 회사 전용 계정처럼 전체 공간이 없으면 상대가 구성원인 공간이나 대화가 저장된 공간이에요.
export function dmSpaceOf(room, spaces) {
  const list = spaces || [];
  return list.find((x) => x.isDefault)
    || (room?.dm ? list.find((x) => dmInSpace(room, x)) : null)
    || list.find((x) => x.id === room?.spaceId) || null;
}

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ko');

export function orderSpaces(spaces) {
  const first = new Map();
  for (const space of spaces || []) {
    if (space && Number.isSafeInteger(space.id) && !first.has(space.id)) first.set(space.id, space);
  }
  const list = [...first.values()];
  const byId = new Map(list.map((space) => [space.id, space]));
  const children = new Map();
  for (const space of list) {
    const parent = Number.isSafeInteger(space.parentId) && byId.has(space.parentId) ? space.parentId : 0;
    const group = children.get(parent) || [];
    group.push(space);
    children.set(parent, group);
  }
  const sort = (items) => [...items].sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || byName(a, b) || a.id - b.id);
  const out = [];
  const seen = new Set();
  const add = (items, depth = 0) => {
    for (const space of sort(items)) {
      if (seen.has(space.id)) continue;
      seen.add(space.id);
      out.push({ ...space, treeDepth: depth });
      add(children.get(space.id) || [], depth + 1);
    }
  };
  add(children.get(0) || []);
  add(list.filter((space) => !seen.has(space.id)));
  return out;
}

// 방 줄에 붙일 공간 꼬리표(공간 이름). 전체 공간의 방과 1:1 대화, 공간을 모르는 방은 ''.
export function spaceTag(room, spaces) {
  if (!room || room.dm) return '';
  const sp = (spaces || []).find((s) => s.id === room.spaceId);
  return sp && !sp.isDefault ? sp.name : '';
}

// 알림을 끈 방의 안 읽음은 세지 않습니다(Dock 배지·공간 전환기와 같은 규칙).
export const groupUnread = (rooms) => (rooms || []).reduce((n, r) => n + (countsUnread(r) ? r.unread || 0 : 0), 0);

// 묶음: 전체 공간 → 내가 속한 팀 공간(이름순). 방이 없는 팀 공간은 숨깁니다.
// 팀 공간 묶음이 하나도 없으면 묶지 않고(grouped false) 지금 모양 그대로 둡니다. 묶음 안의 순서는 받은 순서를 지킵니다.
// 돌려주는 값: { grouped, groups: [{ space, rooms, unread }] }
export function spaceGroups(rooms, spaces) {
  const list = (rooms || []).filter((r) => !r.dm);
  const home = (spaces || []).find((s) => s.isDefault);
  const teams = (spaces || []).filter((s) => !s.isDefault).sort(byName);
  const make = (space) => {
    const mine = list.filter((r) => r.spaceId === space.id);
    return { space, rooms: mine, unread: groupUnread(mine) };
  };
  const teamGroups = teams.map(make).filter((g) => g.rooms.length > 0);
  if (!teamGroups.length) return { grouped: false, groups: home ? [make(home)] : [{ space: null, rooms: list, unread: groupUnread(list) }] };
  return { grouped: true, groups: [...(home ? [make(home)] : []), ...teamGroups] };
}

// 접힌 묶음 제목 오른쪽에 보일 합계 배지(접혀 있고 안 읽은 글이 있을 때만). 없으면 0.
export const foldedBadge = (group, folded) => (folded && group.unread > 0 ? group.unread : 0);

export const foldKey = (spaceId) => `spaceFold:${spaceId}`;
