import { dmInSpace, visibleInSpace } from './spaceGroups.js';
// 팀 공간: 방이 어느 공간에 보이는지, 공간별 안 읽음·판정 대기 수를 정하는 규칙(화면이 씁니다).

// 방이 이 공간에 보이는지.
// - 방은 속한 공간에서만 보입니다.
// - 1:1 대화는 공간에 묶이지 않습니다. 전체 공간에서는 늘 보이고, 팀 공간에서는 상대가 그 공간 구성원일 때 보입니다.
export function inSpaceRoom(room, space) {
  if (!space) return true;
  if (room.dm) return !!space.isDefault || dmInSpace(room, space);
  return room.spaceId === space.id;
}

// 공간별 안 읽은 메시지 수와 내 판정을 기다리는 요청 수(공간 전환기에 표시).
// 알림을 끈 방의 안 읽음은 세지 않습니다(Dock 배지와 같은 규칙). 1:1 대화는 여러 공간에 보일 수 있어서 전체 공간에만 셉니다.
export function spaceBadges(rooms, spaces) {
  const home = spaces.find((s) => s.isDefault);
  const out = {};
  for (const s of spaces) out[s.id] = { unread: 0, waiting: 0 };
  for (const r of rooms) {
    if (!r.joined) continue;
    const b = out[r.dm ? home?.id : r.spaceId];
    if (!b) continue;
    b.unread += r.muted ? 0 : r.unread || 0;
    b.waiting += r.openRequests || 0;
  }
  return out;
}

// 공간 전환기의 "다른 곳에 쌓인 것" 점: 지금 공간에서 보이지 않는 방의 안 읽음(알림 끈 방 제외)·내 판정 대기만 셉니다.
// 공간별 합계(spaceBadges)를 더하면, 전체 공간에서는 이미 사이드바에 보이는 팀 공간 방까지, 팀 공간에서는 거기 보이는 1:1 대화까지 '다른 곳'으로 잡힙니다.
export function elsewhereBadge(rooms, space) {
  let count = 0;
  let waiting = false;
  for (const r of rooms || []) {
    if (!r.joined || visibleInSpace(r, space)) continue; // 사이드바와 같은 규칙(전체 공간은 모든 방을 보임)
    count += (r.muted ? 0 : r.unread || 0) + (r.openRequests || 0);
    if (r.openRequests > 0) waiting = true;
  }
  return { count, waiting };
}

// 방 목록을 쪽으로 받는 중(설계 H4c)이면 받은 줄만으로는 '다른 곳'을 셀 수 없어 서버 counts(lib/roomFeed.js live)로 세요.
// 다른 곳 = 모든 방(home) - 이 공간 채널(bySpace) - 이 공간에 보이는 1:1 대화(dmUnread·dmWaiting, dm.spaceIds 와 같은 규칙).
// 전체 공간은 모든 방이 보이므로 받은 줄로 세던 그대로(0)예요. 서버가 dmUnread 를 주지 않으면 받은 줄로 세요.
export function elsewhereFromCounts(counts, rooms, space) {
  const here = counts?.bySpace?.[space?.id];
  if (!counts || !space || space.isDefault || !here || here.dmUnread == null) return elsewhereBadge(rooms, space);
  const waitingAll = Object.values(counts.bySpace || {}).reduce((n, b) => n + (b?.waiting || 0), 0);
  return {
    count: Math.max(0, counts.home - here.unread - here.waiting - here.dmUnread - here.dmWaiting),
    waiting: waitingAll - here.waiting - here.dmWaiting > 0,
  };
}

// 접속 알림에 온 사람이 내가 아는 공간 구성원인지. 모르는 사람이면(방금 가입이 승인됐거나 공간에 새로 들어온 사람) 공간 목록이 낡은 것이므로
// 화면이 공간 목록을 다시 읽습니다("접속 중 N명"이 구성원 목록을 보고 세기 때문).
// 공간 목록에 memberIds 가 하나도 없으면(새 서버, GET /api/spaces?members=0) 늘 안다고 봐요: 구성원 바뀜은 space.members 사건으로 와서 다시 읽을 필요가 없어요.
export function knowsMember(spaces, userId) {
  const list = spaces || [];
  if (list.length && !list.some((s) => Array.isArray(s.memberIds))) return true;
  return list.some((s) => (s.memberIds || []).includes(userId));
}

// 공간 구성원 바뀜 사건 space.members { spaceId, memberCount, joined?, left? }(설계 H2)을 받은 목록에 그 자리에서 반영해요(목록을 다시 받지 않음).
// - 공간 목록: 그 공간의 memberCount(옛 서버처럼 memberIds 가 있으면 그것도).
// - 방 목록: 1:1 대화 상대가 들어오거나 빠졌으면 그 줄의 dm.spaceIds 만 고쳐요(dm.spaceIds 가 있는 줄만, 옛 서버 줄은 공간의 memberIds 로 봄).
// - 나 자신이 들어오거나 빠졌으면 내 공간·대화가 통째로 바뀐 것이라 화면이 두 목록을 다시 받아요(membersTouchMe).
const idList = (v) => (Array.isArray(v) ? v.filter(Number.isSafeInteger) : []);
export function spacesAfterMembers(spaces, ev) {
  if (!Array.isArray(spaces) || !Number.isSafeInteger(ev?.spaceId)) return spaces;
  const joined = idList(ev.joined);
  const left = new Set(idList(ev.left));
  let changed = false;
  const out = spaces.map((s) => {
    if (s.id !== ev.spaceId) return s;
    const next = { ...s };
    if (Number.isSafeInteger(ev.memberCount) && ev.memberCount >= 0) next.memberCount = ev.memberCount;
    if (Array.isArray(s.memberIds)) next.memberIds = [...new Set([...s.memberIds.filter((id) => !left.has(id)), ...joined])];
    changed = true;
    return next;
  });
  return changed ? out : spaces;
}
export function roomsAfterMembers(rooms, ev) {
  if (!Array.isArray(rooms) || !Number.isSafeInteger(ev?.spaceId)) return rooms;
  const joined = new Set(idList(ev.joined));
  const left = new Set(idList(ev.left));
  if (!joined.size && !left.size) return rooms;
  let changed = false;
  const out = rooms.map((r) => {
    const ids = r.dm && Array.isArray(r.dm.spaceIds) ? r.dm.spaceIds : null;
    if (!ids) return r;
    const peer = r.dm.userId;
    const has = ids.includes(ev.spaceId);
    if (joined.has(peer) && !has) { changed = true; return { ...r, dm: { ...r.dm, spaceIds: [...ids, ev.spaceId] } }; }
    if (left.has(peer) && has) { changed = true; return { ...r, dm: { ...r.dm, spaceIds: ids.filter((id) => id !== ev.spaceId) } }; }
    return r;
  });
  return changed ? out : rooms;
}
export const membersTouchMe = (ev, meId) => meId != null && (idList(ev?.joined).includes(meId) || idList(ev?.left).includes(meId));

/** 워크스페이스 설정을 저장한 답(saved)을 목록에 바로 넣어요: 목록을 다시 읽기 전에 구성원이 바뀌어도 저장 앞의 값이 다시 나타나지 않게. */
export const spacesAfterSave = (spaces, saved) => spaces.map((s) => {
  if (s.id !== saved?.id) return s;
  const next = { ...s };
  for (const key of ['name', 'description', 'defaultStages', 'stagesCustom']) if (Object.hasOwn(saved, key)) next[key] = saved[key];
  return next;
});
