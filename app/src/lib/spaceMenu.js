// 위 막대 워크스페이스 메뉴의 순수 계산(시험: test/finalMacFixes.test.mjs). 화면은 components/SpaceSwitcher.jsx.
import { t } from '../../core/i18n/index.mjs';

/** 둘째 줄: "5명 · 판정 1 · 안 읽은 메시지 3" (badge: { waiting, unread }) */
export function spaceMenuSub(space, badge = {}) {
  const unread = badge.unread > 99 ? '99+' : badge.unread;
  return [t('space.menu.members', { n: space.memberCount }), badge.waiting > 0 && t('space.menu.decisions', { n: badge.waiting }), badge.unread > 0 && t('space.menu.unread', { n: unread })].filter(Boolean).join(' · ');
}

/**
 * 워크스페이스 동작 목록(ACTION-MAP §7, U-026): 위 막대 이름 ⌄ 와 그 칸 우클릭이 같은 목록을 써요. 보이는 조건은 지금 규칙 그대로예요.
 * - settings: 늘(관리할 수 있으면 '설정·구성원 관리', 아니면 '구성원 보기')
 * - create: 만들 곳이 있는 사람(canCreateSpace). 어디 아래에 만들지는 새 워크스페이스 창 안에서 골라요(newSpaceParents)
 * - leave: 전체가 아니고, 회사 기본 워크스페이스(내 메일 도메인의 회사 홈)가 아님 → 설정 창의 나가기 확인으로
 * - delete: 전체가 아니고 지울 수 있음(canDelete, 서버가 안 주면 앱 관리자) → 설정 창의 삭제 확인으로
 */
export function spaceActions(space, user = {}, spaces = []) {
  if (!space) return [];
  const homeLocked = !!space.orgHome && !!space.org && String(user.email || '').toLowerCase().endsWith(`@${space.org}`);
  return [
    { id: 'settings', manage: !!(space.canManage || space.canStages) },
    canCreateSpace(user, spaces) && { id: 'create' },
    !space.isDefault && !homeLocked && { id: 'leave' },
    !space.isDefault && (space.canDelete ?? user.isAdmin) && { id: 'delete', danger: true },
  ].filter(Boolean);
}

/** 새 워크스페이스 창의 '어디 아래' 후보: 관리할 수 있는 워크스페이스(전체 제외). 다른 회사의 것 아래에는 회사 관리자의 여러 회사 프로젝트만 만들 수 있어요. 맨 위(상위 없음)는 canCreateTop 이 정해요. */
export const newSpaceParents = (spaces, user) => (spaces || []).filter((s) => !s.isDefault && s.canManage && (!s.org || !!user?.orgAdmin || s.org === user?.domain));

/** 맨 위에 만들 수 있는지: 회사 전용 계정은 회사 워크스페이스 아래에만 만들어요 */
export const canCreateTop = (user) => !!user?.orgAdmin || !user?.companyOnly;

/** 워크스페이스를 만들 수 있는지. 누구나 만들 수 있다고 알리지 않는 옛 서버(features.createSpaces 없음)에서는 회사 관리자만 */
export const canCreateSpace = (user, spaces) => !!user?.orgAdmin || (user?.features?.createSpaces === true && (canCreateTop(user) || newSpaceParents(spaces, user).length > 0));

/** 새 워크스페이스의 처음 구성원을 같은 회사 밖에서도 고르는지: 회사 것이 아닌 워크스페이스(여러 회사 프로젝트, 일반 사용자가 회사 밖에 만든 것) */
export const opensToAll = (user, parent, project) => (user?.orgAdmin ? !!parent && project : !parent?.org);
