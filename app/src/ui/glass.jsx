// 유리 공용 부품(2026-12 글라스 개편, design/glass-redesign). Mac 은 ui.jsx 에서, 폰은 ui/parts.jsx 에서 다시 내보내요.
// 모양·움직임은 ui/glass.css, 색·길이는 theme/tokens.css. 쓰는 법(부품·props·자리)은 design/glass-redesign/COMPONENTS.md.
// 이 파일은 Mac 전용 모듈(프로필·메뉴 등)을 부르지 않아요(폰 묶음에 끌려 들어가지 않게).
import React, { useEffect, useRef, useState } from 'react';
import { useSlideThumb } from '../lib/slideThumb.js';
import { useT } from '../lib/i18n.jsx';
import { getLocale } from '../../core/i18n/index.mjs';

/**
 * 유리 판. tier: 'soft'(칩·hover·보조 단추) · 'mid'(막대·머리 줄·카드 틀, 기본) · 'strong'(메시지·폼·설정 줄·팝오버처럼 글을 읽는 칸).
 * as: 그릴 요소(기본 div, section·nav·header 등). 나머지 속성·ref 는 그대로 요소에 붙어요(React 19).
 */
export function GlassPanel({ tier = 'mid', as: Tag = 'div', className = '', children, ...rest }) {
  return <Tag className={`glass-panel glass-${tier}${className ? ` ${className}` : ''}`} {...rest}>{children}</Tag>;
}

/**
 * 오로라 바탕: 바탕색과 빛 덩어리 네 개 위로 흐린 덩어리 세 개가 천천히 오가요. 화면 읽기에는 보이지 않아요.
 * 부모가 position 을 가져야 하고, 내용은 그 위(z-index 1 이상)에 둬요. drift={false} 면 덩어리가 멈춰 있어요.
 */
export function Aurora({ drift = true, className = '' }) {
  return <div className={`aurora${drift ? '' : ' still'}${className ? ` ${className}` : ''}`} aria-hidden="true"><i /><i /><i /></div>;
}

/** 방향 글쇠로 고른 칸 옮기기(라디오 묶음). 다음 칸 번호, 움직이지 않으면 -1. 쓸 수 없는 칸은 건너뛰어요. */
export function segKeyIndex(key, at, disabled) {
  const n = disabled.length;
  const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
  if (key === 'Home' || key === 'End') {
    const order = [...Array(n).keys()];
    if (key === 'End') order.reverse();
    return order.find((i) => !disabled[i]) ?? -1;
  }
  if (!step) return -1;
  for (let k = 1; k <= n; k++) {
    const i = (((at + step * k) % n) + n) % n;
    if (!disabled[i]) return i;
  }
  return -1;
}

/**
 * 액체 알약 세그먼트: 옅은 유리 길 위로 진한 유리 알약이 고른 칸으로 미끄러져요(밝기 3칸·알림 거르기·칩 거르기).
 * options: [{ value, label, icon?, disabled? }]. size: 'md'(30px) · 'lg'(누르는 칸 44pt, 폰). block 이면 너비를 다 채워요.
 * 라디오 묶음이라 글쇠 ←→(↑↓)·Home·End 로 옮기고 Tab 은 고른 칸 하나에만 멈춰요. aria-label 이나 aria-labelledby 로 묶음 이름을 줘요.
 */
export function LiquidSeg({ value, onChange, options, size = 'md', block = false, className = '', 'aria-label': ariaLabel, 'aria-labelledby': labelledBy }) {
  const box = useRef(null);
  useSlideThumb(box, { item: '.liquid-seg-item.on', variant: 'liquid' });
  const disabled = options.map((o) => !!o.disabled);
  const at = options.findIndex((o) => o.value === value);
  const stop = at >= 0 && !disabled[at] ? at : disabled.indexOf(false);
  const onKeyDown = (e) => {
    const next = segKeyIndex(e.key, at < 0 ? stop : at, disabled);
    if (next < 0) return;
    e.preventDefault();
    onChange?.(options[next].value);
    box.current?.querySelectorAll('.liquid-seg-item')[next]?.focus();
  };
  return (
    <div ref={box} role="radiogroup" aria-label={ariaLabel} aria-labelledby={labelledBy} onKeyDown={onKeyDown}
      className={`liquid-seg${size === 'lg' ? ' lg' : ''}${block ? ' block' : ''}${className ? ` ${className}` : ''}`}>
      {options.map((o, i) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} disabled={o.disabled} tabIndex={i === stop ? 0 : -1}
          className={`liquid-seg-item${o.value === value ? ' on' : ''}`} onClick={() => { if (o.value !== value) onChange?.(o.value); }}>
          {o.icon || null}<span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * 숫자 굴림: 바뀐 자리만 0~9 띠가 굴러 새 숫자에 멈춰요(오른쪽 자리부터 차례로). 화면 읽기에는 숫자 글 그대로 읽혀요.
 * value: 숫자(네 자리부터 쉼표)나 글('1,204' 처럼 숫자가 아닌 글자는 그 자리에 그대로). 0 이면 흐린 글자(.is-zero).
 * 자리는 오른쪽 끝부터 세어 key 를 줘서, 자릿수가 바뀌어도 일의 자리는 같은 띠가 굴러요.
 */
export function Odometer({ value, className = '' }) {
  const text = typeof value === 'number' ? value.toLocaleString(getLocale()) : String(value ?? '');
  const chars = [...text];
  const zero = /^0+$/.test(text);
  const cols = chars.map((ch, i) => {
    const fromRight = chars.length - 1 - i;
    if (!/\d/.test(ch)) return <span key={`s${fromRight}`} className="odo-sym" aria-hidden="true">{ch}</span>;
    const d = Number(ch);
    return (
      <span key={`d${fromRight}`} className="odo-col" style={{ '--i': fromRight }} aria-hidden="true">
        <span className="odo-strip" style={{ '--d': d }}>{DIGITS}</span>
      </span>
    );
  });
  return (
    <span className={`odometer${zero ? ' is-zero' : ''}${className ? ` ${className}` : ''}`}>
      <span className="sr-only">{text}</span>
      {cols}
    </span>
  );
}
const DIGITS = [...'0123456789'].map((d) => <span key={d}>{d}</span>);

/** 그린 뒤 값이 바뀌었는지(처음 값과 다르면 true). 처음 그릴 때는 움직이지 않고, 바뀐 때만 움직이게 써요. */
function useChanged(value) {
  const first = useRef(value);
  return value !== first.current;
}

/**
 * 빨간 숫자 배지: 나를 부르거나 내 답을 기다리는 것(승인·질문·판정)만. n 이 0 이면 그리지 않아요.
 * label: 화면 읽기 이름(예: '승인 대기 3개'). 없으면 숫자만 읽혀요. max 를 넘으면 'max+'. corner 면 아이콘 칸 오른쪽 위에 붙어요.
 * 그린 뒤 숫자가 바뀌면 톡 나타나요(처음 그릴 때는 그대로).
 */
export function CountBadge({ n, label, max = 99, corner = false, className = '' }) {
  const changed = useChanged(n);
  if (!n) return null;
  const shown = n > max ? `${max}+` : String(n);
  return (
    <span key={changed ? shown : 'n'} className={`count-badge${corner ? ' corner' : ''}${changed ? ' tick' : ''}${className ? ` ${className}` : ''}`}
      role={label ? 'img' : undefined} aria-label={label || undefined}>{shown}</span>
  );
}

/** 회색 점 배지: 새 글만 있음을 알려요(숫자 없음). label 을 주면 화면 읽기에 그 이름으로, 없으면 읽지 않아요(줄 이름에 이미 있을 때). */
export function NewDot({ label, corner = false, className = '' }) {
  return <span className={`new-dot${corner ? ' corner' : ''}${className ? ` ${className}` : ''}`} role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'} />;
}

/** 그려지는 체크(승인·인증·첨부 끝남). size: px. 움직임 줄이기면 그려진 모습 그대로. */
export function DrawCheck({ size = 16, width = 2.6, className = '' }) {
  return (
    <svg className={`draw-check${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

/** 인증번호에서 숫자만 골라 length 자리까지(붙여넣기의 띄어쓰기·하이픈은 버림). */
export const codeDigits = (text, length = 6) => String(text ?? '').replace(/\D/g, '').slice(0, length);

/**
 * 인증번호 칸: 칸 length 개(기본 6)로 보이지만 실제 입력칸은 하나라, 붙여넣기·문자 자동 채우기(one-time-code)·화면 읽기가 한 번에 돼요.
 * value·onChange(숫자 글): 부모가 값을 가져요. onComplete(code): 다 채운 순간 한 번.
 * status: ''(입력 중) · 'ok'(맞음: 칸이 하나로 합쳐지고 체크가 그려짐) · 'bad'(틀림: 빨간 경계로 흔들림. 다시 치면 부모가 '' 로 돌려요).
 * label: 화면 읽기 이름(기본 '인증번호 {n}자리'). describedBy: 도움말·오류 줄 id.
 */
export function CodeInput({ length = 6, value = '', onChange, onComplete, status = '', disabled = false, autoFocus = false, label, describedBy, id, name, className = '' }) {
  const { t } = useT();
  const digits = codeDigits(value, length);
  const [shakes, setShakes] = useState(0);
  const was = useRef(''); // 틀린 채로 다시 열려도(임시 비밀번호의 첫 걸음으로 돌아옴) 한 번 흔들려요
  useEffect(() => {
    if (status === 'bad' && was.current !== 'bad') setShakes((n) => n + 1);
    was.current = status;
  }, [status]);
  const take = (raw) => {
    const next = codeDigits(raw, length);
    if (next === digits) return;
    onChange?.(next);
    if (next.length === length) onComplete?.(next);
  };
  const cells = [];
  for (let i = 0; i < length; i++) {
    cells.push(<span key={i} className={`code-cell${digits[i] ? ' filled' : ''}${i === Math.min(digits.length, length - 1) && status !== 'ok' ? ' active' : ''}`} style={{ '--ci': i }}>{digits[i] || ''}</span>);
  }
  return (
    <div className={`code-input${status ? ` ${status}` : ''}${length > 6 ? ' long' : ''}${className ? ` ${className}` : ''}`}>
      <div key={shakes} className={`code-cells${shakes && status === 'bad' ? ' shake' : ''}`} aria-hidden="true">{cells}</div>
      <input className="code-field" id={id} name={name} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={length}
        value={digits} disabled={disabled} autoFocus={autoFocus} spellCheck={false} aria-label={label || t('auth.parts.code', { n: length })}
        aria-invalid={status === 'bad' || undefined} aria-describedby={describedBy}
        onChange={(e) => take(e.target.value)}
        onPaste={(e) => { const text = e.clipboardData?.getData('text'); if (text == null) return; e.preventDefault(); take(text); }} />
      {status === 'ok' && <span className="code-check" aria-hidden="true"><DrawCheck size={16} /></span>}
    </div>
  );
}

/**
 * 테두리 빛이 도는 단추(새 버전 받기·업데이트). children 은 단추 안 내용(아이콘·짧은 글), label 은 화면 읽기 이름.
 * progress(0~100)를 주면 돌지 않고 그만큼 찬 고리가 돼요. 진행 중에는 label 에 진행률을 넣어 주세요(예: '업데이트 받는 중 40%').
 */
export function RingButton({ children, label, progress, className = '', ...rest }) {
  const has = Number.isFinite(progress);
  const p = has ? Math.max(0, Math.min(100, Math.round(progress))) : 0;
  return (
    <button type="button" className={`ring-btn${className ? ` ${className}` : ''}`} aria-label={label} data-progress={has ? p : undefined} style={has ? { '--p': p } : undefined} {...rest}>
      <span className="ring-btn-glow" aria-hidden="true" />
      <span className="ring-btn-face">{children}</span>
    </button>
  );
}
