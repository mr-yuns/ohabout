// 탭 화면들이 함께 쓰는 부품: 큰 제목 줄, 알림 단추, 찾기 칸, 폭을 나눠 채우는 고르기 단추.
import React, { useEffect, useRef, useState } from 'react';
import { HeaderStatus, Icon, IconButton } from './parts.jsx';
import { useT } from '@app/lib/i18n.jsx';

/**
 * 탭 화면의 머리줄(iOS 큰 제목 문법): 위 한 줄(왼쪽 lead · 접힌 제목 · 오른쪽 단추)과 스크롤 안 첫 줄의 큰 제목(BigTitle).
 * 스크롤해서 큰 제목이 지나가면 머리줄 가운데에 작은 제목이 나타나고 아래 가는 선과 반투명 재질이 생깁니다.
 * 2026-11 시각 개편: 34pt 큰 제목이 늘 자리를 차지하고 아래 선까지 있어 무거워 보였음.
 */
export function BigHead({ title, lead = null, right = null }) {
  const ref = useRef(null);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const screen = ref.current?.closest('.screen');
    const scroll = screen && [...screen.children].find((el) => el.classList.contains('scroll'));
    if (!scroll) return undefined;
    const check = () => setCollapsed(scroll.scrollTop > 36);
    check();
    scroll.addEventListener('scroll', check, { passive: true });
    return () => scroll.removeEventListener('scroll', check);
  }, []);
  return (
    <>
      <header ref={ref} className={`tab-top${collapsed ? ' collapsed' : ''}`}>
        <div className="toolbar-lead">{lead}</div>
        <span className="toolbar-title" aria-hidden={!collapsed}>{title}</span>
        <div className="toolbar-side">{right}</div>
      </header>
      <HeaderStatus />
    </>
  );
}

/**
 * 알림 단추(종, 배지): 설정을 뺀 모든 탭(홈·채널·DM·에이전트) 머리줄의 맨 오른쪽 같은 자리에 둡니다(탭을 바꿔도 자리가 그대로).
 * 누르면 알림 화면(승인 요청·내 차례·메시지 보기 요청·최근 알림)이 쌓여요. 숫자는 예전 활동 탭 숫자와 같아요.
 */
export function NoticeBell({ c }) {
  const { t } = useT();
  return <IconButton icon="Bell" label={t('nav.lists.alerts')} badge={c.counts?.activity || 0} className="notice-bell" onClick={() => c.go('notifications')} />;
}

/** 스크롤 안 첫 줄의 큰 제목(BigHead 와 함께 씀). sub: 큰 제목 아래 한 줄(홈의 워크스페이스·에이전트의 Mac 등, 하나만) */
export function BigTitle({ title, sub = null }) {
  if (!sub) return <h1 className="big-title">{title}</h1>;
  return <div className="big-title-wrap"><h1 className="big-title">{title}</h1><div className="big-sub">{sub}</div></div>;
}

// onActivate: 주면 칸은 누르는 단추처럼 쓰여요(키보드를 띄우지 않고 누르면 onActivate, 채널·DM 탭의 찾기 화면을 엽니다).
export function SearchField({ value, onChange, placeholder, autoFocus = false, onActivate = null }) {
  const { t } = useT();
  const input = useRef(null);
  useEffect(() => {
    if (!autoFocus) return undefined;
    const timer = setTimeout(() => input.current?.focus(), 320);
    return () => clearTimeout(timer);
  }, [autoFocus]);
  return (
    <div className="search">
      <Icon.Search size={18} />
      <input ref={input} type="search" enterKeyHint="search" value={value} onChange={(e) => onChange(e.target.value)} onClick={onActivate || undefined} onKeyDown={onActivate ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); } } : undefined} readOnly={!!onActivate} aria-haspopup={onActivate ? 'dialog' : undefined} placeholder={placeholder} aria-label={placeholder} autoCapitalize="none" autoCorrect="off" />
      {value ? <button type="button" className="search-clear" onClick={() => { onChange(''); input.current?.focus(); }} aria-label={t('ai.chat.clear')}><Icon.Close size={14} /></button> : null}
    </div>
  );
}
