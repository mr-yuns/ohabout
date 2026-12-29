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
 * - create: 회사 관리자만. 어디 아래에 만들지는 새 워크스페이스 창 안에서 골라요(newSpaceParents)
 * - leave: 전체가 아니고, 회사 기본 워크스페이스(내 메일 도메인의 회사 홈)가 아님 → 설정 창의 나가기 확인으로
 * - delete: 전체가 아니고 지울 수 있음(canDelete, 서버가 안 주면 앱 관리자) → 설정 창의 삭제 확인으로
 */
export function spaceActions(space, user = {}) {
  if (!space) return [];
  const homeLocked = !!space.orgHome && !!space.org && String(user.email || '').toLowerCase().endsWith(`@${space.org}`);
  return [
    { id: 'settings', manage: !!(space.canManage || space.canStages) },
    user.orgAdmin && { id: 'create' },
    !space.isDefault && !homeLocked && { id: 'leave' },
    !space.isDefault && (space.canDelete ?? user.isAdmin) && { id: 'delete', danger: true },
  ].filter(Boolean);
}

/** 새 워크스페이스 창의 '어디 아래' 후보: 관리할 수 있는 워크스페이스(전체 제외). 맨 위(상위 없음)는 늘 첫 칸이라 여기엔 없어요. */
export const newSpaceParents = (spaces = []) => spaces.filter((s) => !s.isDefault && s.canManage);
