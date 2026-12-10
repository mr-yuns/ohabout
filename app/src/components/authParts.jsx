import React from 'react';
import { useT } from '../lib/i18n.jsx';

// 로그인 전 화면 전용 조각: 아이콘 경로, 앱 마크, 인증번호 칸, 비밀번호 강도, 진행 단계.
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
  "archive": "M4 5h16v4H4zM6 9v10h12V9M10 13h4",
  "eye": "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z",
  "eyeoff": "M3 3l18 18M10.6 5.1A10.4 10.4 0 0112 5c6 0 10 7 10 7a17.6 17.6 0 01-3.2 3.9M6.6 6.6A17.4 17.4 0 002 12s4 7 10 7a9.7 9.7 0 004.4-1.1M9.9 9.9a3 3 0 004.2 4.2",
  "mail": "M3 6h18v12H3zM3 7l9 6 9-6",
  "wifi": "M2 9a15 15 0 0120 0M5 12.5a10 10 0 0114 0M8.5 16a5 5 0 017 0M12 19.5h.01",
  "server": "M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01",
  "laptop": "M5 5h14v10H5zM2 19h20",
  "alert": "M12 3l10 18H2L12 3zM12 10v4.5M12 17.5h.01",
  "device": "M4 5h16v11H4zM9 20h6M12 16v4",
  "at": "M12 16a4 4 0 100-8 4 4 0 000 8zM16 8v5.5a2.5 2.5 0 005 0V12a9 9 0 10-3.6 7.2"
};

export function Ico({ n, s = 16 }) {
  return <svg className="i" width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><path d={PATH[n]} /></svg>;
}

// 앱 마크: 검은 둥근 네모에 흰 표지(시안 OhAbout 표지). 가장자리 선은 어둡게에서만 보여요(.au-mark-edge).
export function Mark({ size = 28 }) {
  return (
    <svg className="au-mark" width={size} height={size} viewBox="100 100 824 824" aria-hidden="true">
      <rect x="100" y="100" width="824" height="824" rx="185" fill="#191A1C" />
      <rect className="au-mark-edge" x="104" y="104" width="816" height="816" rx="181" fill="none" strokeWidth="8" />
      <svg x="191" y="191" width="642" height="642" viewBox="2 5 483 435" fill="#FAF9F6">
        <path transform="translate(-2,-1)" d="M28 272C31 201 79 122 155 73C220 31 289 17 347 33C378 42 397 58 413 82Q417 88 412 93C347 146 265 189 164 229C116 247 69 261 34 275Q28 277 28 272Z" />
        <path transform="translate(2,1)" d="M87 306Q86 301 92 298C156 274 216 252 276 224C348 192 408 158 450 129Q455 126 457 133C476 200 455 273 407 329C358 388 287 419 222 415C159 412 104 375 87 306Z" />
      </svg>
    </svg>
  );
}

// 비밀번호 강도: 길이와 글자 종류로 0~4
export function strengthOf(pw, min) {
  if (!pw) return 0;
  if (pw.length < min) return 1;
  let v = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length >= 14) v++;
  return Math.min(4, Math.max(2, v));
}
export function Meter({ pw, min }) {
  const { t } = useT();
  const s = strengthOf(pw, min);
  const text = s === 0 ? t('auth.parts.minChars', { min }) : s === 1 ? t('auth.parts.moreChars', { n: min - pw.length }) : ['', '', t('auth.parts.fair'), t('auth.parts.good'), t('auth.parts.strong')][s];
  return <div className="au-meter" data-s={s} aria-live="polite"><i /><i /><i /><i /><small>{text}</small></div>;
}
export function Match({ a, b }) {
  const { t } = useT();
  if (!b) return null;
  if (a === b) return <small className="au-match ok"><Ico n="check" s={12} />{t('auth.parts.same')}</small>;
  return b.length >= a.length ? <small className="au-match no"><Ico n="x" s={12} />{t('auth.parts.differ')}</small> : null;
}

export function Steps({ items }) {
  return (
    <ol className="au-steps">
      {items.map(([st, t, sub]) => (
        <li key={t} className={`au-st ${st}`}>
          <span className="au-stm">{st === 'done' ? <Ico n="check" s={11} /> : st === 'now' ? <i /> : st === 'bad' ? <Ico n="x" s={11} /> : null}</span>
          <div><b>{t}</b>{sub && <small>{sub}</small>}</div>
        </li>
      ))}
    </ol>
  );
}

// 가입 진행 막대: '가입 2단계 중 2단계'. 번호가 필요한 서버는 가입 정보(1)와 인증번호(2) 두 단계예요.
export function StepBar({ n, total }) {
  const { t } = useT();
  return (
    <div className="au-stepbar">
      <span className="au-sbars" aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} className={i < n ? 'on' : ''} />)}</span>
      <span>{t('auth.login.stepOf', { n, total })}</span>
    </div>
  );
}
