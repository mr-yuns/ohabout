// 키보드로 방 오가기(⌥↑·⌥↓, ⌥⇧↑·⌥⇧↓, ⌘[·⌘], ⌘1~9)의 순수 계산. 시험: test/aiPanel.test.mjs
import { spaceGroups } from './spaceGroups.js';
import { groupsForList, homeSections, kindIndex } from './navLists.js';
import { groupLists } from './chatGroups.js';
import { t } from '../../core/i18n/index.mjs';

/**
 * 사이드바에 보이는 순서의 방 번호. list 는 지금 둘째 칸 목록(lib/workspace.js LISTS)이고, components/Sidebar.jsx 의 묶음 순서와 같아요.
 * - 'home': 안 읽은 것 → 최근에 본 것(recent: 이 Mac 에서 연 방 번호, 최근 순)
 * - 'channel': 채널만(components/Sidebar.jsx, 시안 nav.ch). (고른 즐겨찾는 그룹이 있으면 그 그룹의 채널만, 섞인 그룹은 그 안의 채널만)
 *   별표한 채널 → 채널(전체 워크스페이스면 워크스페이스 묶음 순서, 접은 묶음은 뺌). 접은 묶음(secFold: fav·ch)의 방은 뺌
 * - 'dm': (고른 그룹이 있으면 그 그룹의 다이렉트 메시지만) 즐겨찾기 → 다이렉트 메시지
 * - 그 밖(에이전트·알림 목록, 목록을 접음): 방 목록이 보이지 않으니 즐겨찾기 → 채널 → 다이렉트 메시지 전체 순서
 * groups·groupSel: 즐겨찾는 그룹과 그 목록에서 고른 그룹 번호(다이렉트 메시지 목록은 lib/navLists.js groupsForList 로 그 목록에 보이는 것)
 */
export function sidebarOrder(rooms, { space = null, spaces = [], folded = () => false, list = '', recent = [], groups = [], groupSel = '', secFold = {} } = {}) {
  const joined = (rooms || []).filter((r) => r.joined);
  const channels = (favorite) => {
    const plain = joined.filter((r) => !r.dm && !!r.favorite === favorite);
    if (favorite) return plain;
    const { grouped, groups: spaceSets } = space?.isDefault ? spaceGroups(plain, spaces) : { grouped: false, groups: [] };
    return grouped ? spaceSets.filter((g) => !folded(g.space.id)).flatMap((g) => g.rooms) : plain;
  };
  if (list === 'home') {
    const { unread, recent: seen } = homeSections(joined, recent);
    return [...unread, ...seen].map((r) => r.id);
  }
  if (list === 'channel') {
    const group = groupSel ? groups.find((g) => g.id === groupSel && groupLists(g, kindIndex(rooms)).includes('channel')) : null; // 다이렉트 메시지만 든 그룹은 채널 목록에 칩이 없어요
    if (group) {
      const set = new Set(group.roomIds);
      return joined.filter((r) => !r.dm && set.has(r.id)).map((r) => r.id);
    }
    return [...(secFold.fav ? [] : channels(true)), ...(secFold.ch ? [] : channels(false))].map((r) => r.id);
  }
  if (list === 'dm') {
    const group = groupSel ? groupsForList(groups, list, kindIndex(rooms)).find((g) => g.id === groupSel) : null;
    if (group) {
      const set = new Set(group.roomIds);
      return joined.filter((r) => set.has(r.id)).map((r) => r.id);
    }
    return [...(secFold.fav ? [] : joined.filter((r) => r.dm && r.favorite)), ...(secFold.dm ? [] : joined.filter((r) => r.dm && !r.favorite))].map((r) => r.id);
  }
  const favorites = (rooms || []).filter((r) => r.favorite);
  const dms = joined.filter((r) => !r.favorite && r.dm);
  return [...favorites, ...channels(false), ...dms].map((r) => r.id);
}

/** 위·아래 방(끝에서 멈춤). unread 면 안 읽은 방만 돌아가며 찾습니다. 갈 곳이 없으면 null */
export function stepRoom(order, rooms, currentId, dir, { unread = false } = {}) {
  const n = order.length;
  if (!n) return null;
  const at = order.indexOf(currentId);
  if (!unread) {
    if (at < 0) return dir > 0 ? order[0] : order[n - 1];
    const next = at + dir;
    return next >= 0 && next < n ? order[next] : null;
  }
  const start = at < 0 ? (dir > 0 ? -1 : n) : at;
  for (let k = 1; k <= n; k++) {
    const id = order[(((start + dir * k) % n) + n) % n];
    if (id !== currentId && ((rooms || []).find((r) => r.id === id)?.unread || 0) > 0) return id;
  }
  return null;
}

/** 방 방문 기록(뒤로·앞으로). 같은 방을 연달아 넣지 않고, 뒤로 간 뒤 새 방을 열면 앞쪽 기록은 버립니다. */
export class RoomHistory {
  constructor(max = 50) {
    this.max = max;
    this.list = [];
    this.at = -1;
  }
  visit(id) {
    if (id == null || this.list[this.at] === id) return;
    this.list = [...this.list.slice(0, this.at + 1), id].slice(-this.max);
    this.at = this.list.length - 1;
  }
  back() {
    if (this.at <= 0) return null;
    this.at -= 1;
    return this.list[this.at];
  }
  forward() {
    if (this.at >= this.list.length - 1) return null;
    this.at += 1;
    return this.list[this.at];
  }
  /** 사라진 방(나감·지움)을 기록에서 뺍니다. */
  forget(id) {
    const before = this.list.slice(0, this.at + 1).filter((x) => x === id).length;
    this.list = this.list.filter((x) => x !== id);
    this.at = Math.min(this.list.length - 1, this.at - before);
  }
}

/** 키 하나를 방 이동 명령으로 바꿉니다. 아니면 null. { kind: 'step', dir, unread } | { kind: 'back' } | { kind: 'forward' }
 *  ⌘1~9 는 방 이동이 아니라 열린 탭 고르기예요(채널 탭은 App 의 runChat, 작업 탭은 TerminalWorkspace, lib/sessionKeys.js). */
export function roomKey(e) {
  if (!e || e.ctrlKey) return null;
  if (e.altKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return { kind: 'step', dir: e.key === 'ArrowUp' ? -1 : 1, unread: !!e.shiftKey };
  if (e.metaKey && !e.altKey && !e.shiftKey && (e.key === '[' || e.code === 'BracketLeft')) return { kind: 'back' };
  if (e.metaKey && !e.altKey && !e.shiftKey && (e.key === ']' || e.code === 'BracketRight')) return { kind: 'forward' };
  return null;
}

/**
 * 채널 안 찾기(⌘F)를 창 전체에서 받을 때인지. 채널·스레드·에이전트 대화·터미널은 저마다 ⌘F 를 먼저 받아(전파를 멈추거나 기본 동작을 막음) 여기까지 오지 않아요.
 * active: 지금 초점이 있는 요소. 터미널 안이면 터미널 찾기의 것이라 받지 않아요.
 */
export function roomFindKey(e, active = null) {
  if (!e || e.defaultPrevented || e.isComposing || !e.metaKey || e.altKey || e.shiftKey || e.ctrlKey || e.code !== 'KeyF') return false;
  return !active?.closest?.('.terminal-view');
}

export const roomKeys = () => [['⌥↑ · ⌥↓', t('nav.keys.step')], ['⌥⇧↑ · ⌥⇧↓', t('nav.keys.unreadStep')], ['⌘[ · ⌘]', t('nav.keys.history')]];

/**
 * 작업(홈)에서 대화 단추를 눌렀을 때 열 대화: 마지막에 본 대화(ids 순서대로) → 참여 중인 첫 대화. 없으면 null.
 * 보관한 대화와 참여하지 않은 대화는 고르지 않습니다.
 */
export function fallbackRoomId(rooms, lastIds = []) {
  const open = (rooms || []).filter((r) => r.joined && !r.archived);
  for (const id of lastIds) {
    const hit = id == null || id === '' ? null : open.find((r) => String(r.id) === String(id));
    if (hit) return hit.id;
  }
  return open[0]?.id ?? null;
}
