import { t as tNow } from '../../core/i18n/index.mjs';
// 회사(조직): 메일 도메인이 같은 사람들이 한 회사입니다(소문자, @ 뒤 전체가 정확히 같을 때). 공개 메일 도메인에는 회사가 없습니다.
// 회사 관리자·가입 승인 대기는 방 서버의 /api/org 로 읽습니다(서버가 /api/health 에 orgs: true 를 알릴 때).

// 공개 메일 도메인(서버의 기본 목록과 같음). 서버가 더한 도메인은 모를 수 있어, 화면의 단추를 숨기는 데만 쓰고 판단은 서버가 합니다.
export const PUBLIC_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'naver.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'yahoo.com', 'yahoo.co.kr', 'proton.me', 'protonmail.com', 'gmx.com', 'zoho.com', 'aol.com',
];

/** 메일 주소의 도메인(소문자). 맞지 않으면 ''. */
export function domainOf(email) {
  const text = String(email || '').trim().toLowerCase();
  const at = text.lastIndexOf('@');
  return at > 0 && at < text.length - 1 ? text.slice(at + 1) : '';
}

export const isPublicDomain = (domain) => PUBLIC_EMAIL_DOMAINS.includes(String(domain || '').toLowerCase());

/** 회사가 있는 사람인지(서버가 알려 준 회사 정보 기준). 모르면(옛 서버·읽기 전) false. */
export const hasOrg = (org) => !!org && !!org.domain && org.isPublic !== true;

/** 사용자 줄의 회사: 공개 메일(gmail·naver 등)이 아닌 메일 도메인(없으면 ''). 서버가 domain 을 안 주면 메일 주소에서 읽어요.
 *  서버가 더한 공개 도메인은 모를 수 있어 보여 주는 데만 써요. */
export const companyOf = (u) => {
  const domain = String(u?.domain || domainOf(u?.email)).toLowerCase();
  return domain && !isPublicDomain(domain) ? domain : '';
};

/** 왼쪽 막대의 가입 신청 단추 수: 내가 승인할 수 있는 대기만(앱 관리자는 앱 대기, 회사 관리자는 회사 대기). 0이면 단추를 숨겨요. */
export function approvalCount(user, pendingUsers = 0, orgPending = 0) {
  return Math.max(0, (user?.isAdmin ? Number(pendingUsers) || 0 : 0) + (user?.orgAdmin ? Number(orgPending) || 0 : 0));
}

/**
 * 설정 › 사용자 관리의 가입 신청 목록 하나: 앱 관리자가 받은 신청(GET /api/admin/users 의 pending, 모든 회사 포함)과
 * 회사 관리자가 받은 신청(GET /api/org/pending)을 한 목록으로 합쳐요. 같은 사람이 둘 다에 있으면 회사 쪽 줄로 처리해요(회사 관리자 승인이 그 신청의 길).
 * via: 'app'(앱 관리자가 승인) · 'org'(내가 회사 관리자로 승인). byOrg: 다른 회사 관리자가 승인할 신청(앱 관리자는 보기만 해요).
 * 누가 승인할 수 있는지는 서버가 정해요(이 목록은 단추를 보일 곳만 고름).
 */
export function signupRequests(appUsers = [], orgUsers = []) {
  const app = new Map((appUsers || []).filter((u) => u.status === 'pending').map((u) => [u.id, u]));
  const byId = new Map();
  for (const u of orgUsers || []) byId.set(u.id, { domain: domainOf(u.email), ...app.get(u.id), ...u, status: 'pending', via: 'org', byOrg: false });
  for (const u of app.values()) if (!byId.has(u.id)) byId.set(u.id, { ...u, via: 'app', byOrg: u.approvalBy === 'org' });
  return [...byId.values()].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id - b.id);
}

/** 승인·거절하려던 신청이 이미 없는지(다른 관리자가 먼저 처리함). 화면은 줄을 지우고 알려요. */
export const reviewGone = (err) => err?.code === 'not_pending' || err?.code === 'no_user';

/** 사용자 관리 화면의 줄 차례와 줄 단추를 바꾸는 값(lib/rowGuard.js useRowGuard 에 넘겨요). org: 회사 관리자만, 아니면 null */
export function userRowsKey(requests, users, org) {
  return [
    ...requests.map((u) => `r${u.id}`),
    ...users.filter((u) => u.status !== 'pending').map((u) => `${u.id}:${u.status}${u.hidden ? 'h' : ''}${u.selfHidden ? 's' : ''}`),
    ...(Array.isArray(org?.admins) ? org.admins : []).map((u) => `a${u.id}:${u.role}`),
    ...(Array.isArray(org?.members) ? org.members : []).map((u) => `m${u.id}:${u.role || ''}${u.hidden ? 'h' : ''}${u.selfHidden ? 's' : ''}${u.companyOnly ? 'c' : ''}`),
  ].join(' ');
}

/**
 * 설정 › 회사(앱 관리자): 서버에 있는 회사(공개 메일이 아닌 메일 도메인) 목록. 사용자 목록을 메일 도메인으로 묶어 세요(대략적인 수).
 * members: 사용 중인 계정 수 · pending: 가입 신청 수 · admin: 대표 회사 관리자 이름(없으면 '').
 */
export function companiesOf(users = []) {
  const map = new Map();
  for (const u of users || []) {
    const domain = companyOf(u);
    if (!domain || u.status === 'deleted') continue;
    const c = map.get(domain) || { domain, members: 0, pending: 0, admin: '' };
    if (u.status === 'active') c.members += 1;
    if (u.status === 'pending') c.pending += 1;
    if (u.status === 'active' && u.orgAdmin && u.orgRole !== 'sub') c.admin = u.name || '';
    map.set(domain, c);
  }
  return [...map.values()].sort((a, b) => b.members - a.members || a.domain.localeCompare(b.domain));
}

/** 가입 인증번호 오류를 화면 문구로: 틀리면 남은 횟수, 너무 자주 받으면 기다리라는 안내. */
export function signupCodeError(err) {
  if (err?.code === 'bad_code') {
    const left = Number(err.detail?.left);
    return left > 0 ? tNow('misc.auth.code.wrongLeft', { left }) : tNow('misc.auth.code.wrong');
  }
  if (err?.code === 'too_many_codes') return tNow('misc.auth.code.tooOften');
  return err?.message || tNow('misc.auth.code.sendFail');
}

/** 가입이 거절된 까닭이 어느 칸의 것인지(칸의 잘못이 아니면 ''). 'code' 가 아니면 가입 정보 단계의 칸이라 그 단계로 돌아가 표시해요(Mac·폰 같이 씀) */
export const signupFieldOf = (err) => ({ bad_email: 'email', bad_domain: 'email', exists: 'email', bad_name: 'name', weak_password: 'password', bad_code: 'code' }[err?.code] || '');
/** 비밀번호를 바꾸거나 다시 정하다 거절된 까닭이 어느 칸의 것인지: 지금 비밀번호 'current' · 새 비밀번호 'next' · 칸의 잘못이 아님 '' */
export const passwordFieldOf = (err) => ({ bad_password: 'current', weak_password: 'next', same_password: 'next' }[err?.code] || '');

// 인증번호를 다시 받기까지 기다리는 시간(서버: 같은 메일 1분에 1번)
export const SIGNUP_CODE_RESEND_SEC = 60;
