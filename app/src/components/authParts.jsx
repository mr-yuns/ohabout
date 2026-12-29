import React from 'react';
import { useT } from '../lib/i18n.jsx';
import { passwordProblem } from '../../electron/passwordRule.mjs';

// 로그인 전 화면 전용 조각: 아이콘 경로, 앱 마크, 비밀번호 강도, 단계 막대.
const PATH = {
  "wave": "M3 12h3l3-7 4 14 3-7h5",
  "info": "M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.5h.01",
  "check": "M5 12.5l4.5 4.5L19 7.5",
  "x": "M6 6l12 12M18 6L6 18",
  "chat": "M4 5h16v11H9l-5 4V5z",
  "bot": "M7 8h10a3 3 0 013 3v5a3 3 0 01-3 3H7a3 3 0 01-3-3v-5a3 3 0 013-3zM12 8V4.5M9 13h.01M15 13h.01M9.5 16h5",
  "spark": "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z",
  "lock": "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3",
  "shield": "M12 3l8 3v6c0 4.5-3.3 8-8 9-4.7-1-8-4.5-8-9V6l8-3z",
  "clock": "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2",
  "userplus": "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20a6.5 6.5 0 0113 0M19 8v6M16 11h6",
  "users": "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20a6.5 6.5 0 0113 0M16 4.5a3.5 3.5 0 010 6.5M18 14.5a6.5 6.5 0 013.5 5.5",
  "back": "M15 6l-6 6 6 6",
  "refresh": "M20 12a8 8 0 11-2.3-5.7M20 4v5h-5",
  "plus": "M12 5v14M5 12h14",
  "chev": "M9 6l6 6-6 6",
  "eye": "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z",
  "eyeoff": "M3 3l18 18M10.6 5.1A10.4 10.4 0 0112 5c6 0 10 7 10 7a17.6 17.6 0 01-3.2 3.9M6.6 6.6A17.4 17.4 0 002 12s4 7 10 7a9.7 9.7 0 004.4-1.1M9.9 9.9a3 3 0 004.2 4.2",
  "mail": "M3 6h18v12H3zM3 7l9 6 9-6",
  "wifi": "M2 9a15 15 0 0120 0M5 12.5a10 10 0 0114 0M8.5 16a5 5 0 017 0M12 19.5h.01",
  "server": "M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01",
  "laptop": "M5 5h14v10H5zM2 19h20",
  "alert": "M12 3l10 18H2L12 3zM12 10v4.5M12 17.5h.01",
  "device": "M4 5h16v11H4zM9 20h6M12 16v4",
  "at": "M12 16a4 4 0 100-8 4 4 0 000 8zM16 8v5.5a2.5 2.5 0 005 0V12a9 9 0 10-3.6 7.2",
  "out": "M14 5h5v5M19 5l-8 8M11 5H7a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4"
};

/** 사용이 중지된 계정 오류 아래의 [문의하기 ↗]가 여는 곳: 공식 웹 페이지의 문의하기(사이트 바닥글 '문의하기'와 같은 /support) */
export const SUPPORT_PATH = '/support';

export function Ico({ n, s = 16 }) {
  return <svg className="i" width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><path d={PATH[n]} /></svg>;
}

export { AppMark as Mark } from '../ui/AppMark.jsx';

// 비밀번호 강도: 길이와 글자 종류로 0~4. 쓸 수 없는 비밀번호(짧음·너무 긺·이메일과 같음)는 가장 약함이에요
export function strengthOf(pw, min, email = '') {
  if (!pw) return 0;
  if (passwordProblem(pw, email, min)) return 1;
  let v = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length >= 14) v++;
  return Math.min(4, Math.max(2, v));
}
/** 쓸 수 없는 새 비밀번호의 까닭 한마디(칸 바로 아래, Mac 설정의 비밀번호 바꾸기도 같은 말): 모자란 글자 수 · 이메일과 같음. 쓸 수 있으면 '' */
export function passwordHint(t, pw, min, email) {
  if (!pw) return '';
  if (pw.length < min) return t('auth.parts.moreChars', { n: min - pw.length });
  return passwordProblem(pw, email, min)?.key === 'core.password.sameAsEmail' ? t('auth.parts.notEmail') : '';
}
// 적기 전에는 글을 비워요: 몇 자 이상인지는 칸 안의 글이 이미 말해요(docs/design/screens/login.md).
export function Meter({ pw, min, email }) {
  const { t } = useT();
  const s = strengthOf(pw, min, email);
  const text = s === 1 ? passwordHint(t, pw, min, email) : ['', '', t('auth.parts.fair'), t('auth.parts.good'), t('auth.parts.strong')][s];
  return <div className="au-meter" data-s={s} aria-live="polite"><i /><i /><i /><i /><small>{text}</small></div>;
}
export function Match({ a, b }) {
  const { t } = useT();
  if (!b) return null;
  if (a === b) return <small className="au-match ok"><Ico n="check" s={12} />{t('auth.parts.same')}</small>;
  return b.length >= a.length ? <small className="au-match no"><Ico n="x" s={12} />{t('auth.parts.differ')}</small> : null;
}

// 가입 진행 막대: '가입 2/2'. 번호가 필요한 서버는 가입 정보(1)와 인증번호(2) 두 단계예요.
export function StepBar({ n, total, text }) {
  const { t } = useT();
  return (
    <div className="au-stepbar">
      <span className="au-sbars" aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} className={i < n ? 'on' : ''} />)}</span>
      <span>{text || t('auth.login.stepOf', { n, total })}</span>
    </div>
  );
}
