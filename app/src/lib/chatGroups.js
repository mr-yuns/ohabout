// 즐겨찾는 대화 그룹(왼쪽 대화 칸의 칩)의 순수 함수. 저장 모양은 electron/chatGroups.mjs. 시험: test/chatGroups.test.mjs
import { ALL_GROUP, GROUP_MAX, GROUP_NAME_MAX, cleanChatGroups } from '../../electron/chatGroups.mjs';
import { t } from '../../core/i18n/index.mjs';

export { ALL_GROUP, GROUP_MAX, GROUP_NAME_MAX, cleanChatGroups };

const collapse = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ── 목록마다 따로 보이는 그룹(Mac 사이드바의 채널·다이렉트 메시지 목록, 폰의 채널·DM 탭이 같은 규칙. 저장 모양 { id, name, roomIds }와 서버는 그대로)
// - 채널 목록에서 만든 그룹은 번호 앞에 'c-', 다이렉트 메시지 목록에서 만든 그룹은 'd-'(newGroupId(kind)): 비어 있어도 그 목록에만 보여요.
// - 앞 글자가 없는 예전 그룹은 든 방의 종류로 정해요. 섞여 있으면 두 목록 모두에 보이되 각 목록에서는 그 종류의 방만 보여요.
//   든 방의 종류를 하나도 알 수 없으면(비었거나 나간 방만 남음) 두 목록 모두에 보여요(어디서도 지울 수 없게 되지 않게).
// 시험: test/navLists.test.mjs(Mac), mobile/test/nav-lists.test.mjs(폰)
export const GROUP_PREFIX = { channel: 'c-', dm: 'd-' };
const LISTS = ['channel', 'dm'];
/** 방의 종류(그룹 목록 나누기): 1:1 은 'dm', 여럿이 모인 방은 'channel' */
const kindOfRoom = (room) => (room?.dm || room?.kind === 'dm' ? 'dm' : 'channel');
/** 방 목록으로 kindOf(방 번호 → 'channel' | 'dm' | null) 만들기(보관한 방도 넣어 줘요) */
export const kindIndex = (rooms) => {
  const map = new Map((rooms || []).map((r) => [r.id, kindOfRoom(r)]));
  return (id) => map.get(id) || null;
};
/** 번호 앞 글자로 정해진 목록('channel' | 'dm', 앞 글자가 없는 예전 그룹이면 null) */
export const prefixList = (id) => LISTS.find((k) => String(id || '').startsWith(GROUP_PREFIX[k])) || null;

/** 그룹이 보이는 목록들. kindOf: 방 번호 → 'channel' | 'dm' | null(모르는 방) */
export function groupLists(group, kindOf = () => null) {
  const fixed = prefixList(group?.id);
  if (fixed) return [fixed];
  const kinds = new Set((group?.roomIds || []).map(kindOf).filter(Boolean));
  return kinds.size ? LISTS.filter((k) => kinds.has(k)) : [...LISTS];
}

/** 그 목록에 보이는 그룹, 각 그룹의 방 번호는 그 종류만 */
export function groupsForList(groups, list, kindOf = () => null) {
  return (groups || []).filter((g) => groupLists(g, kindOf).includes(list)).map((g) => ({ ...g, roomIds: g.roomIds.filter((id) => kindOf(id) === list) }));
}

/** 한 목록에서 그룹의 방을 고친 뒤 저장할 방 번호: 다른 종류의 방(섞인 예전 그룹)과 모르는 방 번호는 그대로 두고 이 종류만 바꿔요 */
export function mergeGroupRooms(group, list, picked, kindOf = () => null) {
  const kept = (group?.roomIds || []).filter((id) => kindOf(id) !== list);
  return [...new Set([...kept, ...picked])];
}

/**
 * 그룹 이름 검사: 비었거나 20자를 넘거나 같은 이름이 있으면 까닭(없으면 ''). exceptId: 이름을 바꾸는 그룹.
 * list·kindOf 를 주면 그 목록('channel' | 'dm' 또는 그 배열)에 함께 보이는 그룹끼리만 이름 겹침을 봐요(다른 목록에만 보이는 같은 이름은 괜찮음).
 */
export function groupNameProblem(groups, name, exceptId = null, { list = null, kindOf = () => null } = {}) {
  const n = collapse(name);
  if (!n) return t('chat.group.nameEmpty');
  if (n.length > GROUP_NAME_MAX) return t('chat.group.nameMax', { max: GROUP_NAME_MAX });
  const lists = list == null ? null : [].concat(list);
  const together = (g) => !lists || groupLists(g, kindOf).some((k) => lists.includes(k));
  if (n === ALL_GROUP || n === t('nav.allGroups') || groups.some((g) => g.id !== exceptId && g.name === n && together(g))) return t('chat.group.nameDup');
  return '';
}

/** 새 그룹을 맨 뒤에 더합니다(만든 순서). 더할 수 없으면 groups 그대로. 이름 겹침은 새 그룹이 보일 목록(번호 앞 글자)에서 봐요. */
export function addGroup(groups, { id, name, roomIds = [] }, { kindOf = () => null } = {}) {
  if (groupNameProblem(groups, name, null, { list: prefixList(id), kindOf }) || groups.length >= GROUP_MAX) return groups;
  return cleanChatGroups([...groups, { id, name, roomIds }]);
}

/** 이름 바꾸기. 이름 겹침은 그 그룹이 보이는 목록에서 봐요. */
export function renameGroup(groups, id, name, { kindOf = () => null } = {}) {
  const target = groups.find((g) => g.id === id);
  if (groupNameProblem(groups, name, id, { list: target ? groupLists(target, kindOf) : null, kindOf })) return groups;
  return groups.map((g) => (g.id === id ? { ...g, name: collapse(name) } : g));
}

export const removeGroup = (groups, id) => groups.filter((g) => g.id !== id);

/** 그룹에 넣을 대화를 통째로 정합니다(대화 고르기). */
export const setGroupRooms = (groups, id, roomIds) => groups.map((g) => (g.id === id ? { ...g, roomIds: [...new Set(roomIds)] } : g));

/** 대화 고르기 창에서 고른 것을 지금 그룹에 얹어요: 창을 연 때(first)와 견줘 더하고 뺀 것만. 창을 연 사이 다른 기기가 넣고 뺀 대화는 그대로 둬요. */
export function pickRooms(first, now, picked) {
  const [had, has, on] = [new Set(first), new Set(now), new Set(picked)];
  return [...[...has].filter((id) => on.has(id) || !had.has(id)), ...[...on].filter((id) => !has.has(id) && !had.has(id))];
}

/** 나간 대화·지워진 대화를 그룹에서 뺍니다(knownIds: 지금 있는 대화 번호). 바뀐 것이 없으면 같은 배열을 돌려줍니다. */
export function pruneGroups(groups, knownIds) {
  const known = knownIds instanceof Set ? knownIds : new Set(knownIds);
  let changed = false;
  const next = groups.map((g) => {
    const roomIds = g.roomIds.filter((n) => known.has(n));
    if (roomIds.length === g.roomIds.length) return g;
    changed = true;
    return { ...g, roomIds };
  });
  return changed ? next : groups;
}

/** 고른 칩의 대화만(목록의 순서 그대로). 전체거나 없는 그룹이면 전체. */
export function filterByGroup(rooms, groups, selected) {
  if (!selected || selected === ALL_GROUP) return rooms;
  const g = groups.find((x) => x.id === selected);
  if (!g) return rooms;
  const set = new Set(g.roomIds);
  return rooms.filter((r) => set.has(r.id));
}

/** 고른 칩 값 맞추기: 지워졌거나 모르는 값이면 전체 */
export const validSelection = (groups, selected) => (selected && groups.some((g) => g.id === selected) ? selected : ALL_GROUP);

/** 칩에 붙일 안 읽은 수(알림을 끈 대화도 그 대화의 안 읽은 수 그대로, 참여한 대화만) */
export function groupUnread(rooms, group) {
  const set = new Set(group.roomIds);
  return rooms.reduce((n, r) => (set.has(r.id) && r.joined ? n + (r.unread || 0) : n), 0);
}

/** 새 그룹 번호. kind('channel' | 'dm')를 주면 그 목록의 그룹이라는 앞 글자(c-·d-, GROUP_PREFIX)를 붙여요(저장 모양은 그대로). Mac·폰 모두 kind 를 줘요. */
export const newGroupId = (kind = '') => `${GROUP_PREFIX[kind] || ''}g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
