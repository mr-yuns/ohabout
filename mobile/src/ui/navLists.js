// 첫 화면(ListRoot.jsx)의 목록과 탭 숫자 규칙. 화면 없이 시험할 수 있게 따로 둡니다(test/nav-lists.test.mjs).
// 즐겨찾는 그룹의 저장 모양(chatGroups: [{ id, name, roomIds }])과 서버는 그대로 두고, 탭마다 그 종류의 방만 보여 줍니다(어느 탭에 보일지는 Mac 과 같은 @app/lib/chatGroups.js).
import { groupsForList, kindIndex, prefixList } from '@app/lib/chatGroups.js';

/** 방 목록의 시각(마지막 글, 없으면 활동·바뀐 때) */
export const roomWhen = (r) => r.last?.createdAt || r.activeAt || r.updatedAt || '';
/** 최근 순(대화 줄 목록이 함께 씀, Rooms.jsx 가 다시 내보냄) */
export const byRecent = (list) => [...list].sort((a, b) => String(roomWhen(b)).localeCompare(String(roomWhen(a))));

export const KINDS = ['channel', 'dm'];
export const kindOf = (r) => (r?.dm ? 'dm' : 'channel');
export const roomsOfKind = (rooms, kind) => (rooms || []).filter((r) => kindOf(r) === kind);

const byId = (rooms) => new Map((rooms || []).map((r) => [r.id, r]));

/**
 * 그 탭에 보일 즐겨찾는 그룹(Mac 과 같은 규칙, @app/lib/chatGroups.js groupsForList): 번호 앞 글자(c-·d-)가 있으면 그 탭에만,
 * 앞 글자가 없는 예전 그룹은 든 방의 종류로(그 종류의 방이 있는 탭에, 종류를 알 수 있는 방이 없으면 두 탭 모두에). 방 번호는 그 종류만 남겨요.
 * rooms: 종류를 알 방 목록(워크스페이스로 거르기 전 전체)
 */
export const groupsForKind = (groups, rooms, kind) => groupsForList(groups, kind, kindIndex(rooms));

/** 그룹에 넣을 방을 그 탭의 종류 안에서만 바꿉니다. 다른 종류의 방(과 아직 모르는 방 번호)은 그대로 둡니다. */
export function setKindRooms(groups, id, rooms, kind, chosen) {
  const known = byId(rooms);
  const keep = (n) => !known.has(n) || kindOf(known.get(n)) !== kind;
  return groups.map((g) => (g.id !== id ? g : { ...g, roomIds: [...new Set([...g.roomIds.filter(keep), ...chosen])] }));
}

/** 그 탭에서 그룹 지우기: 다른 종류의 방이 남아 있으면 그 탭의 방만 빼고, 없으면 그룹을 지웁니다. */
export function removeKindFromGroup(groups, id, rooms, kind) {
  const known = byId(rooms);
  const g = groups.find((x) => x.id === id);
  if (!g) return groups;
  if (prefixList(g.id)) return groups.filter((x) => x.id !== id); // c-·d- 그룹은 그 탭에만 보여서, 다른 종류의 방이 섞여 있어도 통째로 지워요
  const others = g.roomIds.filter((n) => known.has(n) && kindOf(known.get(n)) !== kind);
  return others.length ? groups.map((x) => (x.id === id ? { ...x, roomIds: others } : x)) : groups.filter((x) => x.id !== id);
}

// ---------- 홈

const live = (rooms) => (rooms || []).filter((r) => r.joined && !r.archived);

/** 안 읽은 것: 채널·다이렉트 메시지를 가리지 않고 최근 순(알림을 끈 방은 탭 숫자처럼 뺌) */
export const unreadRooms = (rooms) => byRecent(live(rooms).filter((r) => !r.muted && (r.unread || 0) > 0));

export const RECENT_MAX = 12;
export const recentKey = (userId) => `recentRooms:${userId}`;

/** 이 폰에서 연 방을 맨 앞에(같은 방은 한 번만, 최대 RECENT_MAX) */
export function rememberRecent(list, roomId, max = RECENT_MAX) {
  const id = Number(roomId);
  if (!Number.isSafeInteger(id) || id <= 0) return list;
  if (list[0] === id) return list;
  return [id, ...list.filter((n) => n !== id)].slice(0, max);
}

/** 기억한 값 읽기(계정마다 따로, 이 폰에만). 모양이 틀리면 빈 목록 */
export function readRecent(prefs, userId) {
  if (!userId) return [];
  try {
    const v = JSON.parse(prefs?.get?.(recentKey(userId)) || '[]');
    return Array.isArray(v) ? v.filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, RECENT_MAX) : [];
  } catch { return []; }
}

// 알림 화면에서 읽은 내 차례 줄(계정마다 이 폰에만): 읽음 규칙과 키는 Mac 과 같은 @app/lib/readAlerts.js
export const seenKey = (userId) => (userId ? `askSeen:${userId}` : '');
/** 폰의 저장소(prefs)를 readAlerts.js 가 쓰는 모양으로 */
export const seenStore = (prefs) => ({ getItem: (k) => prefs?.get?.(k) ?? null, setItem: (k, v) => prefs?.set?.(k, v) });
/** 알림 화면의 내 차례 줄: 승인 요청 + 판정 + 질문 + 메시지 보기 요청(@app/lib/readAlerts.js 의 turn.mine 모양) */
export const alertTurn = ({ approvals = [], decisions = [], questions = [], asks = [] } = {}) => ({
  mine: [...approvals.map(approvalRow), ...decisions, ...questions, ...asks.map(viewAskRow)],
});
export const approvalRow = (a) => ({ type: 'ai', request: a });
export const viewAskRow = (a) => ({ type: 'look', messageId: a.id, createdAt: a.createdAt || a.at || '' });

export function writeRecent(prefs, userId, list) {
  if (userId) prefs?.set?.(recentKey(userId), JSON.stringify(list));
}

/** 최근에 본 것: 기억한 순서대로 지금 참여한 방만. skip(이미 위 묶음에 있는 방)은 빼요. */
export function recentRooms(ids, rooms, skip = new Set()) {
  const known = byId(live(rooms));
  return ids.filter((id) => known.has(id) && !skip.has(id)).map((id) => known.get(id));
}

/** 에이전트가 기다려요: 새 답이 와서 내 차례인 작업(일하는 중은 빼요), 최근 순 */
export const waitingTasks = (rows) => [...(rows || [])].filter((r) => r.unread && !r.busy).sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));

// ---------- 탭 숫자

/**
 * 채널·DM = 그 종류의 안 읽은 수(알림을 끈 방은 뺌), 에이전트 = 답을 기다리는 작업(tasks, aiState.js waitingTotal: 홈 카드·띠·알림과 같은 수),
 * 알림 단추 = 알림 화면의 안 읽은 것(아직 읽지 않은 내 차례 unread + 새 답글 스레드 + 새 답변 작업). unread 를 주지 않으면 내 차례를 모두 세요
 */
export function tabCounts({ rooms, decisions = 0, questions = 0, threads = 0, agents = 0, asks = 0, devices = 0, tasks = 0, unread = tasks + decisions + questions + asks, live: server = null }) {
  const counted = live(rooms).filter((r) => !r.muted);
  const sum = (list) => list.reduce((n, r) => n + (r.unread || 0), 0);
  // server: 방 목록을 쪽으로 받는 중이면 서버 수(@app/lib/roomFeed.js live 의 unread{channel, dm}·mentions, 설계 H4c). 받은 줄로 센 값과 같은 규칙이에요.
  const channels = server ? server.unread.channel : sum(roomsOfKind(counted, 'channel'));
  const dms = server ? server.unread.dm : sum(roomsOfKind(counted, 'dm'));
  return {
    channels,
    dms,
    ...(tasks ? { tasks } : {}),
    ...(devices ? { devices } : {}), // 설정 탭: 기다리는 새 기기 로그인 요청
    activity: unread + threads + agents,
    mentions: server?.mentions ?? roomsOfKind(live(rooms), 'channel').reduce((n, r) => n + (r.mentions || 0), 0), // 채팅 탭 빨간 숫자: 나를 부른 글(알림을 끈 방도 셈)
  };
}

/** 대화 머리의 뒤로 단추 옆 빨간 숫자: 이 대화를 뺀 다른 채널에서 나를 부른 글(채널 탭의 빨간 숫자와 같은 규칙). 그냥 안 읽은 글은 세지 않아요 */
export function mentionsElsewhere(mentions, rooms, id) {
  const here = roomsOfKind(live(rooms), 'channel').find((r) => r.id === id);
  return Math.max(0, (mentions || 0) - (here?.mentions || 0));
}
