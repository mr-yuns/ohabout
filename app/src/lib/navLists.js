// 둘째 칸 목록(홈 · 채널 · 다이렉트 메시지 · 알림)의 순수 계산: 막대 배지, 홈의 묶음, 최근에 본 것, 목록마다 따로 보이는 즐겨찾는 그룹, 알림 단추의 수.
// 화면은 components/Sidebar.jsx(목록)·Rail.jsx(막대), 키보드 순서는 lib/roomNav.js sidebarOrder 가 같은 함수를 써요. 시험: test/navLists.test.mjs
import { badgeCount, countsUnread } from '../../electron/notifyRules.mjs';

/** 방의 종류: 1:1 은 'dm', 여럿이 모인 방은 'channel' */
export const roomKind = (room) => (room?.dm ? 'dm' : 'channel');

/**
 * 내 차례(홈의 빨간 점, Mac 막대와 iPhone 탭이 함께 씀, DM-59): 내 답을 기다리는 것 = 승인 요청 + 판정 + 질문 + 보기 요청.
 * 안 읽은 글은 세지 않아요(채널·다이렉트 메시지 단추의 회색 점과 홈 카드, Dock 배지가 알려요).
 */
export const myTurnCount = ({ approvals = 0, decisions = 0, questions = 0, asks = 0 } = {}) => approvals + decisions + questions + asks;

/** 나에게 온 판정·질문(GET /api/my-turn 의 답, 두 앱이 함께 씀). 내용이 어디에도 없는 옛 글(locked 'gone')은 제목 없는 줄이 되므로 빼요. */
export const turnAsks = (turn) => ({ decisions: (turn?.decisions || []).filter((x) => x?.locked !== 'gone'), questions: (turn?.questions || []).filter((x) => x?.locked !== 'gone') });

/** 안 읽은 수: 홈(home) = Dock 배지와 같은 합, 채널·다이렉트 메시지 = 같은 함수에 그 종류만 거른 배열(막대의 회색 점) */
export function railCounts(rooms, prefs = {}) {
  const list = rooms || [];
  return {
    home: badgeCount(list, prefs),
    channel: badgeCount(list.filter((r) => roomKind(r) === 'channel'), prefs),
    dm: badgeCount(list.filter((r) => roomKind(r) === 'dm'), prefs),
  };
}

/** 홈 '최근에 본 것'에 보이는 수(시안 nav.home.c) */
export const RECENT_SHOWN = 4;
/** 이 Mac 에 기억하는 최근에 연 방 수(안 읽은 것으로 빠지는 줄이 있어도 넷을 채우게 넉넉히) */
export const RECENT_KEEP = 20;

/** 홈의 '안 읽은 것': 참여 중이고 보관하지 않은 방 가운데 알림을 켠 채 안 읽은 글이 있거나 내 판정을 기다리는 방(막대 배지가 세는 것과 같은 방). 목록 순서 그대로 */
export const unreadRooms = (rooms) => (rooms || []).filter((r) => r.joined && !r.archived && ((countsUnread(r) && (r.unread || 0) > 0) || (r.openRequests || 0) > 0));

/**
 * 홈의 묶음 둘(방): 안 읽은 것과 최근에 본 것. 최근에 본 것은 이 Mac 에서 연 순서이고, 안 읽은 것에 이미 있는 방·참여하지 않은 방·보관한 방은 빼요.
 * @returns {{ unread: object[], recent: object[] }}
 */
export function homeSections(rooms, recentIds = [], max = RECENT_SHOWN) {
  const unread = unreadRooms(rooms);
  const inUnread = new Set(unread.map((r) => r.id));
  const byId = new Map((rooms || []).map((r) => [r.id, r]));
  const recent = [];
  for (const id of recentIds || []) {
    const r = byId.get(id);
    if (!r || !r.joined || r.archived || inUnread.has(id) || recent.includes(r)) continue;
    recent.push(r);
    if (recent.length >= max) break;
  }
  return { unread, recent };
}

/** 최근에 연 방 목록에 하나를 맨 앞으로(같은 방은 한 번만, 최대 max) */
export function pushRecent(ids, id, max = RECENT_KEEP) {
  if (id == null || id === '' || typeof id === 'string') return ids || [];
  const list = Array.isArray(ids) ? ids : [];
  if (list[0] === id) return list;
  return [id, ...list.filter((x) => x !== id)].slice(0, max);
}

// 최근에 본 것은 이 Mac 의 계정마다 기억해요(서버에 올리지 않음). '이 Mac의 내 자료 삭제'가 지우는 키(lib/draftKey.js)예요.
const RECENT_PREFIX = 'recentRooms:v1:';
export const recentStorageKey = (server, userId) => (server && userId ? `${RECENT_PREFIX}${encodeURIComponent(server)}:${userId}` : '');
export const isRecentStorageKey = (key) => key.startsWith(RECENT_PREFIX);
export function readRecent(key, storage) {
  try {
    const raw = key ? (storage || window.localStorage).getItem(key) : null;
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((n) => Number.isInteger(n) && n > 0).slice(0, RECENT_KEEP) : [];
  } catch { return []; }
}
export function writeRecent(key, ids, storage) {
  if (!key) return;
  try { (storage || window.localStorage).setItem(key, JSON.stringify((ids || []).slice(0, RECENT_KEEP))); } catch { /* 공간이 모자라도 화면은 그대로 써요. */ }
}

// 즐겨찾는 그룹을 목록마다 따로 보이는 규칙은 Mac·폰이 함께 쓰는 lib/chatGroups.js 에 있어요(번호 앞 글자 c-·d-, 앞 글자가 없으면 든 방의 종류).
export { GROUP_PREFIX, groupLists, groupsForList, kindIndex, mergeGroupRooms } from './chatGroups.js';

/** 그 목록에서 고른 그룹(없거나 그 목록에 보이지 않으면 '') */
export const listGroupSel = (shownGroups, sel) => (sel && shownGroups.some((g) => g.id === sel) ? sel : '');
