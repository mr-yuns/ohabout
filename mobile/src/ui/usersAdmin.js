// 설정 › 사용자 관리(OrgAdmin.jsx)의 셈만 모은 곳: 누구를 보이고, 줄에 무슨 말을 붙이고, 그 사람에게 무엇을 할 수 있는지.
// 할 수 있는지는 서버가 준 값을 먼저 보고, 마지막 판단도 서버가 해요(여기는 보일 줄만 고름).
import { domainOf, isPublicDomain } from '@app/lib/org.js';

export const inCompany = (u) => !!u.domain && !isPublicDomain(u.domain);

/**
 * 사람 목록 하나. users: 앱 관리자가 받은 모든 계정(아니면 null) · org: 내가 관리하는 회사(아니면 null).
 * member: 내 회사 사람이면 GET /api/org 의 그 줄(회사 관리자로 할 수 있는 일은 이 값으로 봐요).
 */
export function peopleOf(users, org) {
  const members = new Map((org?.members || []).map((m) => [m.id, m]));
  if (users) return users.filter((u) => u.status === 'active' || u.status === 'disabled').map((u) => (members.has(u.id) ? { ...u, member: members.get(u.id) } : u));
  return [...members.values()].map((m) => ({
    id: m.id, name: m.name, email: m.email, title: m.title, tone: m.tone, photoV: m.photoV, domain: domainOf(m.email), status: 'active',
    orgAdmin: !!m.role, orgRole: m.role, hidden: !!m.hidden, selfHidden: !!m.selfHidden, canResetPassword: m.canResetPassword === true, member: m,
  }));
}

/** 다시 읽은 목록에서 달라지지 않은 사람은 앞의 것을 그대로 써요(바뀐 줄만 다시 그리게). */
export function keepSame(before, next) {
  const old = new Map((before || []).map((x) => [x.id, x]));
  return next.map((x) => { const o = old.get(x.id); return o && JSON.stringify(o) === JSON.stringify(x) ? o : x; });
}

/** 한 사람에게 붙는 말 모두, 중요한 것부터: 나 · 맡은 일 · 직함 · 상태. 목록 줄에는 맨 앞 하나만 보여요. */
export function rolesOf(u, me, t) {
  return [
    u.id === me.id && t('settings.users.me'),
    u.isAdmin && t('settings.users.admin'),
    u.orgAdmin && (u.orgRole === 'sub' ? t('settings.users.subAdmin') : t('settings.users.orgAdmin')),
    u.title,
    u.mustChange && t('settings.users.mustChange'),
    u.hidden && t('settings.users.hiddenTag'),
    u.selfHidden && t('settings.users.selfHiddenTag'),
  ].filter(Boolean);
}

export const matches = (u, needle) => !needle || [u.name, u.email, u.title].some((x) => String(x || '').toLowerCase().includes(needle));

/** 회사 관리자 화면의 묶음. scope: 회사 워크스페이스만 쓰게 하는 기능이 있는지(옛 서버와 기본 워크스페이스가 없는 회사는 없음)
 *  users: 앱 관리자가 받은 계정들. 회사 목록에는 얼굴 색이 없어, 같은 사람이 사람 목록과 다른 색으로 보이지 않게 빌려 와요. */
export function staffOf(org, users = null) {
  const faces = new Map((users || []).map((u) => [u.id, u]));
  const face = (m) => { const u = faces.get(m.id); return u ? { ...m, tone: u.tone, photoV: u.photoV } : m; };
  const members = (org?.members || []).map(face);
  const main = org?.me?.orgRole === 'main' ? (org.admins || []).filter((a) => a.role === 'main').map(face) : [];
  const subs = members.filter((m) => m.role === 'sub');
  const others = members.filter((m) => m.role !== 'main');
  const appoint = org?.me?.canAppoint === true;
  return {
    main, subs, others, appoint, appointable: others.filter((m) => m.role !== 'sub'),
    show: main.length > 0 || appoint,
    scope: members.some((m) => 'canScope' in m) && !!org?.homeSpace,
    limited: members.filter((m) => m.companyOnly),
    scopable: members.filter((m) => !m.companyOnly && m.canScope),
  };
}

/** 구성원 목록에서 숨긴 계정을 다시 보일 수 있는지 · 숨길 수 있는지. 본인이 숨은 것은 본인만 바꿔요. */
export const canShow = (u, app) => !!u.hidden && (app || u.member?.canHide !== false);
export const canHide = (u, app, me) => !u.hidden && (app ? !(u.id === me.id && u.selfHidden) : !u.selfHidden && u.member?.canHide !== false);

/** 이 사람에게 지금 할 수 있는 일(시트에 보이는 차례). 할 수 없는 일은 넣지 않아요.
 *  보기·복사·숨기기처럼 가벼운 일 → 권한을 바꾸는 일(앱 관리자와 회사 관리자를 나란히) → 되돌리기 어려운 일(빨간 줄). Mac 사람 메뉴도 같은 차례예요.
 *  reset: 만들 수 있는지는 서버가 사람마다 준 값만 봐요. 회사 목록에 값이 없는 옛 서버에서는 보이지 않아요(D-28). */
export function actionsOf(u, { me, app, staff = null }) {
  const self = u.id === me.id;
  const mine = !!staff && !!u.member; // 내가 관리하는 회사의 사람
  const sub = mine && staff.appoint && !self;
  const mySub = sub && u.member.role === 'sub';
  return [
    !self && 'profile',
    'copy',
    canShow(u, app) && 'show',
    canHide(u, app, me) && 'hide',
    mine && staff.scope && u.member.canScope && (u.member.companyOnly ? 'scopeOff' : 'scopeOn'),
    app && !self && (u.isAdmin ? 'adminOff' : 'adminOn'),
    app && !self && !u.orgAdmin && inCompany(u) && u.orgHasMain === false && 'orgOn',
    sub && !u.member.role && 'subOn',
    mySub && 'subOff', // 내 회사의 서브 관리자는 대표인 내가 바로 해제해요
    !self && (app ? u.canResetPassword ?? !inCompany(u) : u.canResetPassword === true) && 'reset',
    app && !self && u.orgAdmin && !mySub && 'orgOff',
    app && !self && 'disable',
  ].filter(Boolean);
}

/** 첫 화면 '가입 방법' 줄의 값: 앱과 회사의 방법이 하나로 같을 때만 말해요('ask' · 'open' · ''). */
export function joinNow(settings, org) {
  const all = new Set();
  if (settings) { all.add(settings.signupApproval ? 'ask' : 'open'); if (settings.publicMailAuto) all.add('open'); }
  if (org) all.add(org.settings?.autoApprove === true ? 'open' : 'ask');
  return all.size === 1 ? [...all][0] : '';
}
