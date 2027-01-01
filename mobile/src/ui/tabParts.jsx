// 탭 화면들이 함께 쓰는 부품: 큰 제목 줄, 찾기 칸, 폭을 나눠 채우는 고르기 단추.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './parts.jsx';
import { useT } from '@app/lib/i18n.jsx';

/**
 * 탭 화면의 머리줄(iOS 큰 제목 문법): 위 한 줄(왼쪽 lead · 접힌 제목 · 오른쪽 단추)과 스크롤 안 첫 줄의 큰 제목(BigTitle).
 * 스크롤해서 큰 제목이 지나가면 머리줄 가운데에 작은 제목이 나타나고 아래 가는 선과 불투명 판이 생깁니다.
 * 2026-11 시각 개편: 34pt 큰 제목이 늘 자리를 차지하고 아래 선까지 있어 무거워 보였음.
 * 2026-12 움직임 2차: 예전에는 36px 에서 한 번에 바뀌었어요. 이제 iOS 큰 제목처럼 스크롤한 만큼(COLLAPSE_FROM~COLLAPSE_TO) 판·선·작은 제목이 이어서 짙어져요.
 *   머리줄 요소 하나에만 --collapse(0~1)를 써요(한 장면에 한 번, 읽기만 하고 배치는 바꾸지 않음). 다 펼친 모양·다 접힌 모양은 예전 두 모양과 같아요.
 *   collapsed(읽어 주기·누르기 막기)는 반을 넘을 때만 바뀌어요.
 */
export const COLLAPSE_FROM = 24;
export const COLLAPSE_TO = 48;
/** 스크롤 위치(px)를 접힌 정도(0~1, 소수 둘째 자리)로. */
export function collapseOf(scrollTop, from = COLLAPSE_FROM, to = COLLAPSE_TO) {
  const c = (scrollTop - from) / (to - from);
  return c <= 0 ? 0 : c >= 1 ? 1 : Math.round(c * 100) / 100;
}

/** 다 접히는 자리. 목록이 짧아 COLLAPSE_TO 까지 올라가지 않으면 끝까지 올렸을 때 다 접혀요: 덜 짙은 머리 뒤로 큰 제목이 비쳐 남지 않게(S2M-20) */
export const collapseEnd = (most) => (most > COLLAPSE_FROM + 1 ? Math.min(COLLAPSE_TO, most - 1) : COLLAPSE_TO);

export function BigHead({ title, lead = null, right = null }) {
  const ref = useRef(null);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const head = ref.current;
    const screen = head?.closest('.screen');
    const scroll = screen && [...screen.children].find((el) => el.classList.contains('scroll'));
    if (!scroll) return undefined;
    let frame = 0;
    let last = -1;
    const apply = () => {
      frame = 0;
      const c = collapseOf(scroll.scrollTop, COLLAPSE_FROM, collapseEnd(scroll.scrollHeight - scroll.clientHeight));
      if (c === last) return;
      last = c;
      head.style.setProperty('--collapse', String(c));
      setCollapsed(c >= 0.5);
    };
    const check = () => { if (!frame) frame = requestAnimationFrame(apply); };
    apply();
    scroll.addEventListener('scroll', check, { passive: true });
    return () => { cancelAnimationFrame(frame); scroll.removeEventListener('scroll', check); };
  }, []);
  return (
    <>
      <header ref={ref} className={`tab-top${collapsed ? ' collapsed' : ''}`}>
        <div className="toolbar-lead">{lead}</div>
        <span className="toolbar-title" aria-hidden={!collapsed}>{title}</span>
        <div className="toolbar-side">{right}</div>
      </header>
    </>
  );
}

/** 스크롤 안 첫 줄의 큰 제목(BigHead 와 함께 씀) */
export const BigTitle = ({ title }) => <h1 className="big-title">{title}</h1>;

// onActivate: 주면 칸은 누르는 단추처럼 쓰여요(키보드를 띄우지 않고 누르면 onActivate, 채널·DM 탭의 찾기 화면을 엽니다).
// 보이는 글은 어디서나 "검색" 하나, label 은 무엇을 찾는 칸인지(화면 읽기 이름).
export function SearchField({ value, onChange, label, placeholder = '', autoFocus = false, onActivate = null }) {
  const { t } = useT();
  const input = useRef(null);
  useEffect(() => {
    if (!autoFocus) return undefined;
    const timer = setTimeout(() => input.current?.focus(), 320);
    return () => clearTimeout(timer);
  }, [autoFocus]);
  return (
    <label className="search">
      <Icon.Search size={18} />
      <input ref={input} type="search" enterKeyHint="search" value={value} onChange={(e) => onChange(e.target.value)} onClick={onActivate || undefined} onKeyDown={onActivate ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); } } : undefined} readOnly={!!onActivate} aria-haspopup={onActivate ? 'dialog' : undefined} placeholder={placeholder || t('mobile.search.field')} aria-label={label} autoCapitalize="none" autoCorrect="off" />
      {value ? <button type="button" className="search-clear" onClick={() => { onChange(''); input.current?.focus(); }} aria-label={t('ai.chat.clear')}><Icon.Close size={14} /></button> : null}
    </label>
  );
}

// 목록 줄의 작은 글("종류 · 이름 · 날짜"). 줄이 바뀌는 자리의 가운뎃점은 가려져 줄 끝이나 앞에 점만 남지 않아요.
export function DotLine({ items }) {
  return <span className="nav-sub dot-line">{items.filter(Boolean).map((x, i) => <span key={i}>{i ? <i> · </i> : null}{x}</span>)}</span>;
}
