import { visibleInSpace } from './spaceGroups.js';
// 팀 공간: 방이 어느 공간에 보이는지, 공간별 안 읽음·판정 대기 수를 정하는 규칙(화면이 씁니다).

// 방이 이 공간에 보이는지.
// - 방은 속한 공간에서만 보입니다.
// - 1:1 대화는 공간에 묶이지 않습니다. 전체 공간에서는 늘 보이고, 팀 공간에서는 상대가 그 공간 구성원일 때 보입니다.
export function inSpaceRoom(room, space) {
  if (!space) return true;
  if (room.dm) return !!space.isDefault || (space.memberIds || []).includes(room.dm.userId);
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

// 접속 알림에 온 사람이 내가 아는 공간 구성원인지. 모르는 사람이면(방금 가입이 승인됐거나 공간에 새로 들어온 사람) 공간 목록이 낡은 것이므로
// 화면이 공간 목록을 다시 읽습니다("접속 중 N명"이 구성원 목록을 보고 세기 때문).
export function knowsMember(spaces, userId) {
  return (spaces || []).some((s) => (s.memberIds || []).includes(userId));
}
