import React, { useEffect, useRef } from 'react';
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

// 앱 마크: 강조색 둥근 네모 안의 말풍선
export function Mark({ size = 28 }) {
  const g = Math.round(size * 0.64);
  return (
    <span className="au-mark" style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }} aria-hidden="true">
      <svg width={g} height={g} viewBox="0 0 24 24"><path d="M4 6.8A2.8 2.8 0 016.8 4h7.4A2.8 2.8 0 0117 6.8v4.4a2.8 2.8 0 01-2.8 2.8H9.5L6 16.8V14h-.2A1.8 1.8 0 014 12.2z" /><path d="M20 9.5v5.3a2.7 2.7 0 01-2.7 2.7H17v2.8l-3.4-2.8H11" /></svg>
    </span>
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

// 인증번호 칸(6자리·8자리): 한 칸에 한 글자, 자동으로 다음 칸, 붙여 넣기 지원
export function Otp({ len, value, onChange, bad, disabled, autoFocus, label, describedBy }) {
  const { t } = useT();
  const refs = useRef([]);
  useEffect(() => { if (autoFocus) refs.current[0]?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const put = (digits, from) => {
    const next = (value.slice(0, from) + digits).slice(0, len);
    onChange(next);
    refs.current[Math.min(next.length, len - 1)]?.focus();
  };
  const cells = [];
  for (let i = 0; i < len; i++) {
    if (len === 8 && i === 4) cells.push(<i key="dash" className="au-dash" aria-hidden="true" />);
    cells.push(
      <input key={i} ref={(el) => { refs.current[i] = el; }} className={`au-cell${value[i] ? ' filled' : ''}`} inputMode="numeric"
        autoComplete={i ? 'off' : 'one-time-code'} maxLength={1} value={value[i] || ''} aria-label={t('auth.parts.digit', { n: i + 1 })} aria-describedby={describedBy} disabled={disabled}
        onChange={(e) => { const d = e.target.value.replace(/\D/g, ''); if (d) put(d, i); }}
        onKeyDown={(e) => { if (/^\d$/.test(e.key) && !e.metaKey && !e.ctrlKey) { e.preventDefault(); put(e.key, i); return; } if (e.key === 'ArrowLeft' && i) { e.preventDefault(); refs.current[i - 1]?.focus(); return; } if (e.key === 'ArrowRight' && i < len - 1) { e.preventDefault(); refs.current[i + 1]?.focus(); return; } if (e.key === 'Backspace' && !value[i] && i) { onChange(value.slice(0, i - 1)); refs.current[i - 1]?.focus(); } else if (e.key === 'Backspace') onChange(value.slice(0, i)); }}
        onPaste={(e) => { const d = e.clipboardData.getData('text').replace(/\D/g, ''); if (d) { e.preventDefault(); put(d, 0); } }} />,
    );
  }
  return <div className={`au-otp${len > 6 ? ' long' : ''}${bad ? ' bad' : ''}`} role="group" aria-label={label || t('auth.parts.code', { n: len })}>{cells}</div>;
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
