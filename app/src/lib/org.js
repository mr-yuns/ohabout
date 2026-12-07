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

/** 가입 승인을 기다리는 동안의 안내: 누가 승인하는지, 회사 관리자 후보인지. */
export function waitingText({ approvalBy, orgAdminCandidate, email } = {}) {
  const domain = domainOf(email);
  const lines = [tNow(approvalBy === 'org' ? 'misc.auth.org.byOrg' : 'misc.auth.org.byAdmin')];
  if (orgAdminCandidate && domain) lines.push(tNow('misc.auth.org.candidate', { domain }));
  return lines.join('\n');
}

/** 가입 인증번호 오류를 화면 문구로: 틀리면 남은 횟수, 너무 자주 받으면 기다리라는 안내. */
export function signupCodeError(err) {
  if (err?.code === 'bad_code') {
    const left = Number(err.detail?.left);
    if (Number.isFinite(left) && left <= 0) return tNow('misc.auth.code.tooMany');
    return Number.isFinite(left) ? tNow('misc.auth.code.wrongLeft', { left }) : tNow('misc.auth.code.wrong');
  }
  if (err?.code === 'too_many_codes') return tNow('misc.auth.code.tooOften');
  return err?.message || tNow('misc.auth.code.sendFail');
}

// 인증번호를 다시 받기까지 기다리는 시간(서버: 같은 메일 1분에 1번)
export const SIGNUP_CODE_RESEND_SEC = 60;
