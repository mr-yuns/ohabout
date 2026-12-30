// 대화 탭의 워크스페이스 선택 규칙(화면 없이 시험할 수 있게 따로 둡니다). 방이 어느 워크스페이스에 보이는지는 Mac 과 같은
// app/src/lib/spaceGroups.js 의 visibleInSpace 를 그대로 씁니다(전체 워크스페이스는 모두, 팀 워크스페이스는 그 공간의 그룹 대화와 상대가 구성원인 DM).
import { t as tNow } from '@core/i18n/index.mjs';
import { groupUnread, orderSpaces, visibleInSpace } from '@app/lib/spaceGroups.js';
import { canCreateSpace } from '@app/lib/spaceMenu.js';
export { orderSpaces };

const key = (userId) => `spaceSel:${userId}`;

/** 이 기기에 기억한 워크스페이스 번호(계정마다 따로). 없거나 잘못된 값이면 null. */
export function readSpaceSel(prefs, userId) {
  if (!userId) return null;
  const n = Number(prefs?.get?.(key(userId)));
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** 고른 워크스페이스를 기억합니다. null 이면 지워서 전체 워크스페이스로 돌아갑니다. */
export function writeSpaceSel(prefs, userId, id) {
  if (!userId) return;
  prefs?.set?.(key(userId), id ? String(id) : '');
}

/** 지금 보는 워크스페이스. 기억한 것이 없어졌으면(나갔거나 지워짐) 전체 워크스페이스로, 목록을 아직 못 받았으면 null. */
export function resolveSpace(spaces, savedId) {
  const list = spaces || [];
  if (!list.length) return null;
  return list.find((s) => s.id === savedId) || list.find((s) => s.isDefault) || list[0];
}

/** 워크스페이스를 만들 수 있는지(Mac 과 같은 규칙). 회사 관리자인지는 따로 받은 회사 정보(org)로도 봐요 */
export const mayCreateSpace = ({ user, org, spaces }) => !!org?.me?.orgAdmin || canCreateSpace(user, spaces);

/** 전환기는 워크스페이스가 둘 이상이거나 만들 수 있을 때(mayCreateSpace) 보입니다. */
export const showSwitcher = (spaces) => (spaces || []).length > 1;

export const spaceLabel = (space) => (space?.isDefault ? tNow('nav.allWorkspaces') : space?.name || '');

/** 시트 목록 순서: 전체 워크스페이스 먼저, 나머지는 이름순. */
/** 그 워크스페이스에 보이는 방(space 가 없으면 전부). */
export const roomsInSpace = (rooms, space) => (rooms || []).filter((r) => visibleInSpace(r, space));

/** 워크스페이스별 안 읽은 수: 가입한 방 중 그 공간에 보이는 방의 합(알림을 끈 방은 Mac 과 같이 뺌). */
export const spaceUnread = (rooms, space) => groupUnread(roomsInSpace((rooms || []).filter((r) => r.joined && !r.archived), space));

/** 사람 고르기에 넘길 워크스페이스 번호: 고른 워크스페이스(전체 워크스페이스면 기본 공간) 번호. */
export const pickerSpaceId = (space, spaces) => (space || (spaces || []).find((s) => s.isDefault) || (spaces || [])[0])?.id ?? null;
