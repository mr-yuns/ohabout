// 위 막대 워크스페이스 메뉴의 순수 계산(시험: test/finalMacFixes.test.mjs). 화면은 components/SpaceSwitcher.jsx.
import { t } from '../../core/i18n/index.mjs';

/** 둘째 줄: "5명 · 판정 1 · 안 읽은 메시지 3" (badge: { waiting, unread }) */
export function spaceMenuSub(space, badge = {}) {
  const unread = badge.unread > 99 ? '99+' : badge.unread;
  return [t('space.menu.members', { n: space.memberCount }), badge.waiting > 0 && t('space.menu.decisions', { n: badge.waiting }), badge.unread > 0 && t('space.menu.unread', { n: unread })].filter(Boolean).join(' · ');
}

/** 하위 워크스페이스 만들기 줄의 대상: 지금 보는 워크스페이스를 관리할 수 있을 때만 그 워크스페이스(전체를 보는 중이거나 관리할 수 없으면 줄이 없음). orgAdmin 이 아니면 없음 */
export const subSpaceParent = (space, orgAdmin) => (orgAdmin && space && !space.isDefault && space.canManage ? space : null);
