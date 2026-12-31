import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sameProps } from '../lib/sameProps.js';
import { useStableCallback } from '../lib/useStableCallback.js';
import { Avatar, Dot, Icon, LiquidSeg, LoadingText, Menu, MenuItem, MoreRow, NewDot, RingButton, Tip } from '../ui.jsx';
import { AccentPicker, ACCENT_OPTIONS, THEME_MODE_OPTIONS, TINT_OPTIONS, useTheme } from './ThemePicker.jsx';
import { updateLine } from '../lib/updateProgress.js';
import { createClickGate } from '../lib/people.js';
import { useOnlineFind } from '../lib/onlineCount.js';
import { openProfile } from '../lib/profileCard.js';
import { ownName, ownTitle } from '../lib/profileEdit.js';
import { approvalCount } from '../lib/org.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { useT } from '../lib/i18n.jsx';
import { useSavedAccounts } from '../lib/savedAccounts.js';
import { t } from '../../core/i18n/index.mjs';

// 맨 왼쪽 떠 있는 유리 막대(칸 너비 76px 안에 폭 52px, 단추 40px 동그라미·아이콘 18px): 홈 · 채널 · 다이렉트 메시지 · 에이전트 · (서비스 봇) 와 아래쪽의 업데이트 · 가입 신청 · 접속 중인 사람 · 화면 모양 · 내 프로필.
// 위 막대 아래에서 시작해요(워크스페이스 단추와 검색 단추는 위 막대 TopBar 로). 막대 바탕은 창을 끄는 영역(drag), 단추는 끌기에서 빠집니다(styles.css .rail).
// 알림(종) 단추는 위 막대 맨 오른쪽으로 옮겼어요(TopBar › AlertsBell).
// quiet: 새 글만 있는 목록(채널·다이렉트 메시지)은 숫자 대신 회색 점(NewDot). 수는 화면 읽기 이름에만 남겨요(배지 두 종류 규칙: 빨강 숫자 = 나를 부름).
// counted: 이름(label)에 이미 수가 들어 있음(접속자·가입 신청). 읽어 주는 이름에 수를 다시 붙이지 않아요(U-022: '현재 접속자 3명 3' 반복 없음).
// 말풍선은 막대 오른쪽에(아래 칸·배지를 가리지 않게, U-022).
// memo(lib/sameProps.js): 글 하나가 와서 막대가 다시 그려져도 배지·이름·아이콘이 같은 단추는 다시 그리지 않아요.
const RailButton = memo(function RailButton({ label, shortcut = '', active = false, badge = 0, tone = '', dot = false, quiet = false, countName = '', counted = false, children, className = '', ...rest }) {
  const count = badge > 99 ? '99+' : badge;
  // 배지: 그린 뒤에 생기면 톡 나타나고(.pop), 수가 바뀌면 숫자가 아래에서 올라와요(.num.tick, interact.css). 처음 그릴 때는 그대로.
  const firstBadge = useRef(badge);
  const moved = useRef(false);
  if (badge !== firstBadge.current) moved.current = true; // 한 번 바뀐 뒤에는 처음 수로 돌아와도 움직임
  const tick = moved.current;
  const named = badge > 0 && !counted ? (countName ? `${label} · ${countName} ${count}` : `${label} ${count}`) : label; // countName: 수 앞에 붙는 이름("서비스 봇 · 확인 필요 2")
  return (
    <Tip text={label} kbd={shortcut} side="right" className="rail-tip dock-item">
      {(id) => (
        <button type="button" className={`rail-btn${active ? ' on' : ''}${className ? ` ${className}` : ''}`} aria-label={named} aria-describedby={id} aria-current={active && !rest['aria-haspopup'] ? 'page' : undefined} {...rest}>
          {children}
          {badge > 0 && quiet && <NewDot corner />}
          {badge > 0 && !quiet && <span className={`rail-badge${tone ? ` ${tone}` : ''}${firstBadge.current ? '' : ' pop'}`} aria-hidden="true"><span key={tick ? count : 'n'} className={`num${tick ? ' tick' : ''}`}>{count}</span></span>}
          {dot && badge === 0 && <NewDot corner />}
        </button>
      )}
    </Tip>
  );
}, sameProps);

// 내 프로필 단추: 누르면 계정 메뉴(내 프로필·설정…·의견 보내기·릴리스 노트·계정 전환·로그아웃)가 뜹니다.
// 맨 위 이름 줄을 누르면 내 프로필 창(다른 사람 이름을 눌렀을 때와 같은 창, U-023). 화면 모양은 이 메뉴가 아니라 막대의 화면 모양 단추(ThemeButton)에서 골라요.
// 계정 전환: 이 Mac 에 로그인해 둔 다른 계정을 누르면 비밀번호 없이 바뀌고, '다른 계정 추가'와 '다시 로그인' 줄(로그인이 만료된 계정)은 지금 계정을 세워 두고 로그인 화면으로 갑니다.
function AccountButton({ user, offline = false, deviceAsks = 0, onSettings, onFeedback, onWhatsNew, whatsNewDot, onLogout, onSwitchAccount, onAccounts }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const toggle = useCallback((event) => { const el = event.currentTarget; setAnchor((a) => (a ? null : el)); }, []); // 늘 같은 함수(막대 단추 memo)
  const [saved] = useSavedAccounts({ on: !!anchor });
  const accounts = saved.filter((a) => !a.current);
  const close = () => setAnchor(null);
  const go = (fn) => () => { close(); fn(); };
  // 메인이 멈추는 일을 세고 묻는 동안(최대 1.5초) 메뉴는 닫혔으니 이 단추가 기다리는 중으로 보여요
  const [leaving, setLeaving] = useState(false);
  const logout = async () => { if (leaving) return; close(); setLeaving(true); try { await onLogout(); } finally { setLeaving(false); } };
  const me = { ...user, name: ownName(user), title: ownTitle(user) }; // 내 계정 자리에는 남에게 보이는 임시 이름이 아니라 내가 적은 이름
  return (
    <>
      <RailButton label={t('nav.rail.account', { name: me.name })} className="rail-me" active={!!anchor} badge={deviceAsks} countName={t('settings.newDevice.title')} dot={!!(whatsNewDot && onWhatsNew)} aria-haspopup="menu" aria-expanded={!!anchor} aria-busy={leaving || undefined} onClick={toggle}>
        {leaving ? <i className="spin md" aria-hidden="true" /> : <span className="avatar-wrap"><Avatar id={user.id} name={me.name} size="sm" /><i className={`presence${offline ? ' off' : ''}`} /></span>}{/* 내 계정은 접속 중(시안 rb-me), 서버와 끊긴 동안만 꺼진 점(채널 목록 접속 점과 같은 규칙) */}
      </RailButton>
      {/* 사용법(한 번·두 번 누르기)은 목록 위 글 대신 줄 말풍선으로 둬요(Slack 처럼 목록만, 최종 디자인 검토 취향 2) */}
      {anchor && (
        <Menu anchor={anchor} up side="right" keyNav onClose={close} width={276} label={t('nav.rail.accountMenu')} className="rpop">
          <button type="button" role="menuitem" className="prow prow-btn" title={t('nav.rail.myProfile')} aria-label={`${me.name} · ${t('nav.rail.myProfile')}`} onClick={go(() => openProfile({ userId: user.id, person: me }))}>
            <span className="avatar-wrap"><Avatar id={user.id} name={me.name} />{/* 내 계정은 접속 중(끊긴 동안만 꺼짐) */}<i className={`presence${offline ? ' off' : ''}`} /></span><span className="prow-text"><b>{me.name}</b><small>{user.statusText || me.title || user.email}</small></span><Icon.Right size={14} className="prow-go" />
          </button>
          <hr />
          <MenuItem icon={<Icon.Gear size={16} />} hint="⌘," onClick={go(onSettings)}>{t('nav.rail.settings')}{deviceAsks > 0 || (whatsNewDot && onWhatsNew) ? <Dot tone="accent" /> : null}</MenuItem>
          <MenuItem icon={<Icon.Chat size={16} />} onClick={go(onFeedback)}>{t('nav.rail.feedback')}</MenuItem>
          {onSwitchAccount && (
            <>
              <hr />
              <div className="menu-label">{t('nav.rail.switchAccount')}</div>
              {accounts.map((a) => (
                // 이름과 메일을 두 줄로 둡니다(한 줄에 나란히 두면 긴 메일이 이름을 가립니다).
                <MenuItem key={a.id} className="menu-item two-line" icon={<Avatar id={a.userId} name={a.name || a.email} size="sm" />} hint={a.ended ? <span className="chip warn">{t('nav.app.acctRelogin')}</span> : null} title={a.email} onClick={go(() => onSwitchAccount(a.id))}>
                  <span className="mi-name">{a.name || a.email}</span>
                  {a.name && <span className="mi-sub-line">{a.email}</span>}
                </MenuItem>
              ))}
              {onAccounts && accounts.length > 0 && <MenuItem icon={<Icon.Swap size={16} />} onClick={go(onAccounts)}>{t('nav.rail.manageAccounts')}</MenuItem>}
              <MenuItem icon={<Icon.PersonAdd size={16} />} onClick={go(() => onSwitchAccount(null))}>{t('nav.rail.addAccount')}</MenuItem>
            </>
          )}
          <hr />
          <MenuItem icon={<Icon.Exit size={16} />} disabled={leaving} onClick={logout}>{t('nav.rail.logout')}</MenuItem>
        </Menu>
      )}
    </>
  );
}


// 업데이트: 설정 바로 위의 동그라미. 새 버전이 있으면 누를 수 있는 표시, 받는 동안에는 테두리가 진행만큼 차오르고
// (확인·설치처럼 양을 모르는 단계는 고리 자리에 강조색 스피너 .spin.md.accent), 끝나면 앱이 알아서 다시 시작합니다. 실패하면 빨간 표시를 눌러 다시 시도합니다.
// 화면 읽기 프로그램에는 단계 이름만 알립니다(받는 중 1%마다 다시 읽히지 않게).
const RING = 2 * Math.PI * 8.5;
// 실패면 까닭(첫 문장)까지: 단추에 올린 말풍선에서도 왜 멈췄는지 읽을 수 있게.
function updateStageText(stage, line, t) {
  if (stage === 'download') return t('nav.rail.updateDownloading');
  return line.failed ? [line.title, line.detail].filter(Boolean).join(' ') : line.title;
}
function UpdateButton({ update, progress, onUpdate, onRetry }) {
  const { t } = useT();
  const line = updateLine(progress);
  if (!line && !update?.version) return null;
  const pct = line ? (line.pct ?? (progress?.stage === 'restart' ? 100 : null)) : null;
  const spinning = !!line && pct === null && !line.failed;
  const label = !line ? t('nav.rail.updateTo', { version: update.version }) : line.failed ? t('nav.rail.updateRetry', { title: updateStageText(progress.stage, line, t) }) : line.pct !== null ? t('nav.rail.updatePct', { pct: line.pct }) : line.title;
  const state = !line ? 'ready' : line.failed ? 'failed' : 'busy';
  // 새 버전이 있거나 받는 % 를 알 때는 둘레 빛 고리 단추(RingButton): 준비면 빛이 돌고, 받는 중이면 고리가 % 만큼 차요.
  const ring = state === 'ready' || (state === 'busy' && !spinning);
  return (
    <>
      {line && <span className="sr-only" role="status" aria-live="polite">{updateStageText(progress.stage, line, t)}</span>}
      {ring ? (
        <Tip text={label} side="right" className="rail-tip dock-item">
          {(id) => (
            <RingButton label={label} aria-describedby={id} className={`rail-update rail-ring ${state}`} progress={state === 'busy' ? (pct || 0) : undefined} disabled={state === 'busy'} onClick={state === 'ready' ? onUpdate : undefined}>
              {state === 'ready' ? <Icon.Download size={18} /> : <b className="rail-ring-pct">{pct || 0}</b>}
            </RingButton>
          )}
        </Tip>
      ) : (
      <RailButton label={label} className={`rail-update ${state}`} disabled={state === 'busy'} onClick={state === 'ready' ? onUpdate : state === 'failed' ? onRetry : undefined}>
        {spinning ? <i className="spin md accent" aria-hidden="true" /> : (
          <svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true">
            <circle className="track" cx="11" cy="11" r="8.5" />
            <circle className="arc" cx="11" cy="11" r="8.5" strokeDasharray={RING} strokeDashoffset={state === 'ready' ? RING : RING * (1 - (pct || 0) / 100)} transform="rotate(-90 11 11)" />
            {state === 'ready' && <path className="glyph" d="M11 14.5V7.5M8 10.5l3-3 3 3" />}
            {state === 'failed' && <path className="glyph" d="M11 7v5M11 14.6v.1" />}
          </svg>
        )}
      </RailButton>
      )}
    </>
  );
}

// 가입 승인 대기: 내가 승인할 수 있는 가입 신청이 있을 때만 보여요(없으면 자리도 없음). 바탕 없이 빨간 숫자만(파란 원은 고른 자리처럼 보였어요).
// 누르면 설정 › 사용자 관리의 가입 신청 목록으로 바로 가요(승인은 그 한 곳에서만, 팝업 없음, D9). 수는 App 이 살아 있게 맞춰요.
function ApprovalButton({ user, pendingUsers = 0, orgPending = 0, onPending }) {
  const { t } = useT();
  const count = approvalCount(user, pendingUsers, orgPending);
  if (count <= 0) return null;
  const label = user?.isAdmin ? t('nav.rail.approvalsLabel', { n: count }) : t('nav.rail.approvalsOrgLabel', { n: count }); // '가입 신청 {n}'(U-022)
  return <RailButton label={label} counted badge={count} className="rail-attn" data-rail-approvals="" onClick={() => onPending?.()}><Icon.PersonAdd {...railIcon(20)} /></RailButton>;
}

// 화면 모양 단추(현재 접속자와 내 계정 사이): 누르면 바로 밝기·강조색을 고르는 작은 창. 설정 › 화면과 같은 부품·같은 저장(계정에 저장해 폰과 함께 씀).
// 창 안은 메뉴 항목이 아니라 고르기 부품이라 방향키 이동(keyNav)을 쓰지 않아요(Seg·강조색 묶음이 스스로 방향키를 받음). ⌘⇧L(밝게·어둡게 바꾸기)은 말풍선에 보여요.
function useSystemDark() {
  const query = '(prefers-color-scheme: dark)';
  const [dark, setDark] = useState(() => !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return undefined;
    const on = () => setDark(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return dark;
}
function ThemeButton({ theme: saved, onTheme, onOpenLook }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const toggle = useCallback((event) => { const el = event.currentTarget; setAnchor((a) => (a ? null : el)); }, []); // 늘 같은 함수(막대 단추 memo)
  const [theme, setTheme] = useTheme(saved, onTheme);
  const mode = THEME_MODE_OPTIONS.find((o) => o.value === theme.mode)?.label || '';
  // 밝기는 설정 › 화면과 같은 세 칸(시스템·밝게·어둡게)이에요. '시스템'(Mac 설정을 따름)이면 단추 그림은 지금 Mac 이 보여 주는 밝기를 따라가요.
  const following = theme.mode === 'system';
  const systemDark = useSystemDark(); // Mac 밝기가 바뀌면 단추 그림과 칸 표시도 따라 바뀌어요
  const shown = following ? (systemDark ? 'dark' : 'light') : theme.mode;
  const accent = ACCENT_OPTIONS.find((o) => o.value === theme.accent)?.label || '';
  return (
    <>
      <RailButton label={t('nav.rail.theme', { mode, accent })} shortcut="⌘⇧L" className="rail-theme" aria-haspopup="menu" aria-expanded={!!anchor} active={!!anchor} onClick={toggle}>
        {shown === 'dark' ? <Icon.Moon size={18} /> : <Icon.Sun size={18} />}
      </RailButton>
      {anchor && (
        <Menu anchor={anchor} up side="right" onClose={() => setAnchor(null)} width={308} label={t('nav.rail.themeMenu')} className="rpop theme-pop">
          <div className="theme-pop-row">
            <span className="theme-pop-title">{t('nav.rail.brightness')}</span>
            <LiquidSeg block value={theme.mode} onChange={(m) => setTheme({ mode: m })} options={THEME_MODE_OPTIONS} aria-label={t('nav.rail.brightness')} />
          </div>
          <div className="theme-pop-row">
            <span className="theme-pop-title">{t('nav.rail.accent')}</span>
            <AccentPicker value={theme.accent} custom={theme.custom} onChange={setTheme} />
          </div>
          <div className="theme-pop-row">
            <span className="theme-pop-title">{t('settings.tint.label')}</span>
            <LiquidSeg block value={theme.tint === 'full' ? 'full' : 'point'} onChange={(v) => setTheme({ tint: v })} options={TINT_OPTIONS} aria-label={t('settings.tint.label')} />
          </div>
          <hr />
          <MenuItem icon={<Icon.Gear size={16} />} onClick={() => { setAnchor(null); onOpenLook?.(); }}>{t('nav.rail.openLook')}</MenuItem>
        </Menu>
      )}
    </>
  );
}

// 현재 접속자: 사람 아이콘과 지금 워크스페이스에서 접속 중인 사람 수. 누르면 그 워크스페이스의 구성원 모두가 뜨고(나 → 접속 중 → 접속 안 함, 접속 중인 사람만 초록 점),
// 한 번 누르면 프로필, 두 번 누르면 그 사람과의 다이렉트 메시지(대화 속 이름·아바타와 같은 규칙, lib/people.js).
// 목록과 숫자는 App 이 받는 같은 목록 하나(lib/onlineCount.js useSpaceOnline, 폰 홈 접속자 시트와 같음): 숨긴 계정은 서버가 빼서 목록·접속 수·전체 수 어디에도 없어요.
// people: 지금 워크스페이스의 줄(받기 전·워크스페이스를 막 바꿨으면 null), count: 접속 수(막대 배지 = 목록 머리 '접속 중 n명'), total: 전체 수(목록 머리).
// 쪽으로 받는 서버면 목록은 30명씩 와요: 끝에서 한 화면 앞까지 스크롤하면 onMore 로 다음 쪽 하나(받는 중 불러오는 중, 실패하면 끝에 한 줄, 누르면 그 쪽만 다시).
// 스크롤할 때만 부르므로 끝 줄이 보인 채로 멈춰 있으면 더 받지 않아요(설계 6장 스크롤 받기 안전 규칙). 숫자는 서버가 센 수라 받은 줄 수와 상관없어요.

function OnlineButton({ count = null, total = null, people = null, spaceName = '', me = null, offline = false, legacy = false, hasMore = false, loadingMore = false, moreFailed = false, onMore = null, onlineIds = null, onSearch = null, spaceId = null, runs = 0, onDm }) {
  const meId = me?.id;
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const toggle = useCallback((event) => { const el = event.currentTarget; setAnchor((a) => (a ? null : el)); }, []); // 늘 같은 함수(막대 단추 memo)
  const close = () => setAnchor(null);
  const [query, setQuery] = useState('');
  const listEl = useRef(null);
  const [hold, setHold] = useState(null); // 찾는 동안 창 크기를 찾기 전 그대로 둬요(칠 때마다 줄면 찾기 칸이 움직임)
  const type = (text) => { if (!query && listEl.current) setHold({ minWidth: listEl.current.offsetWidth, minHeight: listEl.current.offsetHeight }); setQuery(text); };
  useEffect(() => { if (!anchor) setQuery(''); }, [anchor]);
  const find = useOnlineFind({ rows: people, hasMore, onlineIds, search: onSearch, query, scope: spaceId, runs, ready: !offline, meId });
  const gate = useRef(null);
  const usersRef = useRef(null); // 누른 사람의 이름·직함을 프로필 창에 함께 넘겨요(지금 채널 구성원이 아니어도 이름이 보이게, U-021)
  if (!gate.current) gate.current = createClickGate({ onSingle: (id) => { setAnchor(null); const u = (usersRef.current || []).find((x) => x.id === id); openProfile({ userId: id, person: u ? { name: u.name, title: u.title, email: u.email, statusText: u.statusText } : null }); }, onDouble: (id) => { setAnchor(null); if (id !== meId) onDm?.(id); } });
  useEffect(() => () => gate.current.cancel(), []);
  // 끊긴 동안은 지난 목록·숫자를 보이지 않아요('접속 중 0명 · 접속 중인 사람이 없어요'로 읽혔음, MF-16). 받는 동안(워크스페이스를 막 바꿈)은 불러오는 중.
  const list = offline ? [] : find.rows || [];
  usersRef.current = list;
  const nearEnd = (event) => {
    const el = event.currentTarget;
    if (!find.text && hasMore && !loadingMore && !moreFailed && el.scrollHeight - el.scrollTop - el.clientHeight <= el.clientHeight) onMore?.();
  };
  return (
    <>
      <RailButton label={count == null ? t('nav.rail.onlineMenu') : t('nav.rail.online', { n: count })} counted badge={count ?? 0} tone="ok" aria-haspopup="menu" aria-expanded={!!anchor} active={!!anchor} onClick={toggle}>
        <Icon.People {...railIcon(20)} />
      </RailButton>
      {anchor && (
        <Menu anchor={anchor} up side="right" keyNav onClose={close} width={276} reflow={`${spaceName}:${offline}:${people === null}:${list.length}`} label={t('nav.rail.onlineMenu')} className="rpop">
          {/* 옛 서버(members=1 모름)는 접속 중인 사람만 줘서 전체 수를 몰라요: 예전 머리. 머리는 한 줄(긴 워크스페이스 이름은 말줄임, 목록 굴림 높이와 겹치지 않게) */}
          <div className="menu-label rpop-head online-menu-head">{offline || !people ? t('nav.rail.onlineMenu') : legacy ? t('nav.rail.onlineHead', { n: count ?? 0 }) : t('nav.rail.onlineHeadAll', { n: count ?? 0, total: total ?? people.length })}{spaceName && <span title={spaceName}>{spaceName}</span>}</div>
          {offline && <div className="menu-empty" role="status">{t('common.loadWhenBack')}</div>}
          {!offline && !people && <div className="menu-empty" role="status"><LoadingText /></div>}
          {/* 받는 중·끊긴 동안에도 칸은 그대로(초점을 잃지 않게), 목록이 있을 때만 칠 수 있어요 */}
          <label className="menu-search"><Icon.Search size={14} /><input value={query} readOnly={offline || !people} placeholder={t('room.dlg.peoplePh')} aria-label={t('room.dlg.peoplePh')} onChange={(e) => type(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && find.text && list.length === 1 && !find.loading && !find.failed) gate.current.click(list[0].id); }} /></label>
          {!offline && people && people.length === 0 && <div className="menu-empty">{t('nav.rail.onlineNone')}</div>}
          <div ref={listEl} className="online-list" style={!offline && find.text ? hold : undefined} onScroll={nearEnd}>
            {!offline && people && find.text && !list.length && !find.loading && !find.failed && <div className="menu-empty" role="status">{t('nav.people.noMatch', { q: find.text })}</div>}
            {list.map((u) => (
              <div key={u.id} className="menu-row online-row">
                <MenuItem className="menu-item two-line" icon={<span className="avatar-wrap"><Avatar id={u.id} name={u.name} />{u.online ? <i className="presence" /> : null}</span>} title={u.id === meId ? t('nav.rail.clickProfile') : t('nav.rail.clickProfileDm')} onClick={() => gate.current.click(u.id)}>
                  <span className="mi-name">{u.name}</span>
                  <span className="mi-sub-line">{u.id === meId ? [u.title, t('nav.rail.me')].filter(Boolean).join(' · ') : u.title || t(u.online ? 'room.presence.online' : 'room.presence.offline')}</span>
                </MenuItem>
                {u.id !== meId && onDm && <button type="button" className="btn sm online-dm" aria-label={t('nav.rail.messageTo', { name: u.name })} onClick={() => { setAnchor(null); onDm(u.id); }}>{t('nav.rail.message')}</button>}
              </div>
            ))}
            {!offline && people && (find.text ? <MoreRow loading={find.loading} failed={find.failed} text={t('nav.rail.onlineMoreFailed')} onMore={find.retry} />
              : <MoreRow loading={loadingMore} failed={moreFailed} text={t('nav.rail.onlineMoreFailed')} onMore={onMore} />)}
          </div>
        </Menu>
      )}
    </>
  );
}

/**
 * list: 둘째 칸에 보이는 목록(lib/workspace.js LISTS). 다섯 단추는 그 목록만 바꾸고 오른쪽 작업 공간은 그대로예요.
 * counts: 채널·다이렉트 메시지의 안 읽은 수(lib/navLists.js railCounts), agentTurns: 답을 기다리는 에이전트 작업 수.
 * 홈(달력과 메모장)에는 배지가 없어요. 나를 기다리는 일은 그 일이 있는 단추의 배지와 위 막대의 종이 알려요. 알림은 막대에 단추가 없고 위 막대 종 단추의 알림 판(AlertsBell)에서만 봐요.
 * 위에서 아래: 홈 · 채널 · 다이렉트 메시지 · 에이전트 · (서비스 봇) · 도구 / (업데이트) · (가입 신청) · 접속 중인 사람 · 화면 모양(밝기·강조색) · 내 프로필(내 프로필·설정…·의견 보내기·계정 전환·로그아웃).
 * 워크스페이스 바꾸기와 찾기(⌘K)는 위 막대(TopBar)에 있어요.
 */
export const RAIL_ITEMS = ['home', 'channel', 'dm', 'agent', 'svcbot', 'tools', 'update', 'approval', 'online', 'theme', 'me'];
/** 막대 그림은 저마다 칸 안의 여백이 달라 같은 크기로 그리면 채널만 크고 에이전트는 작아 보여요. 보이는 크기가 14~15px 로 같게 크기를 따로 주고, 선 굵기는 모두 1.2px 로 맞춰요. */
const railIcon = (size = 18) => ({ size, sw: 28.8 / size });
export const RAIL_LISTS = [
  { list: 'home', get label() { return t('nav.lists.home'); }, Glyph: Icon.Home, size: 22 },
  { list: 'channel', get label() { return t('nav.lists.channel'); }, Glyph: Icon.Channels },
  { list: 'dm', get label() { return t('nav.lists.dm'); }, Glyph: Icon.Dm },
  { list: 'agent', get label() { return t('nav.lists.agent'); }, Glyph: Icon.Bot, shortcut: '⌘⇧H', size: 22 },
  // 서비스 봇(서비스 봇 설계안 7.1): 서버가 서비스 봇을 켠 계정에서만 보여요(svcBots). 배지 = 내 확인 필요 수(주황), 없고 실행 중이면 강조색 점
  { list: 'svcbot', get label() { return t('nav.lists.svcbot'); }, Glyph: Icon.ServiceBot, shortcut: '⌘⇧B', size: 20 },
  { list: 'tools', get label() { return t('nav.lists.tools'); }, Glyph: Icon.Puzzle, shortcut: '⌘⇧M', size: 20 }, // 도구(마켓플레이스, components/Tools.jsx)
];
export default function Rail({ user, space, onToast = null, list = 'home', counts = {}, agentTurns = 0, svcBots = null, onList, onSettings, onFeedback, onWhatsNew, whatsNewDot = false, onLogout, onSwitchAccount = null, onAccounts = null, deviceAsks = 0, update = null, updateProgress = null, onUpdate, onUpdateRetry, pendingUsers = 0, orgPending = 0, onPending, onlineCount = null, onlineTotal = null, onlinePeople = null, onlineLegacy = false, onlineHasMore = false, onlineLoadingMore = false, onlineMoreFailed = false, onlineIds = null, onOnlineSearch = null, onlineRuns = 0, onOnlineMore = null, offline = false, onDm, theme = null, onTheme = null, onOpenLook = null }) {
  // 지금 목록 타일은 단추마다 그리지 않고 표시 하나가 위아래로 미끄러져요(lib/slideThumb.js). 메뉴를 연 단추의 타일은 그 단추에 그대로.
  const views = useRef(null);
  useSlideThumb(views, { item: '.rail-btn[aria-current="page"]', variant: 'tile' });
  const { t } = useT();
  const badgeOf = (k) => (k === 'agent' ? agentTurns : k === 'svcbot' ? svcBots?.asks || 0 : counts[k] || 0);
  const nameOf = (k, label) => (k === 'svcbot' && !badgeOf(k) && svcBots?.running ? t('nav.rail.working', { label }) : label);
  // 목록 단추마다 늘 같은 처리 함수(막대 단추 memo 가 글이 올 때마다 깨지지 않게). 부르면 마지막 onList 를 불러요.
  const pickList = useStableCallback((k) => onList?.(k));
  const listClicks = useMemo(() => Object.fromEntries(RAIL_LISTS.map(({ list: k }) => [k, () => pickList(k)])), [pickList]);
  return (
    <nav className="rail drag" aria-label={t('nav.rail.main')}>
      <div ref={views} className="rail-group" data-rail={RAIL_ITEMS.join(' ')}>
        {/* 배지: 에이전트(내 차례인 작업 수)·서비스 봇(내 확인 필요 수)은 빨간 숫자, 채널·다이렉트 메시지는 새 글 회색 점 */}
        {RAIL_LISTS.filter(({ list: k }) => k !== 'svcbot' || svcBots).map(({ list: k, label, Glyph, size, shortcut = '' }) => (
          <RailButton key={k} label={nameOf(k, label)} shortcut={shortcut} active={list === k} badge={badgeOf(k)} quiet={k === 'channel' || k === 'dm'}
            countName={k === 'svcbot' ? t('nav.rail.needsReview') : ''} dot={k === 'svcbot' && !!svcBots?.running} data-list={k} onClick={listClicks[k]}>
            <Glyph {...railIcon(size)} />
          </RailButton>
        ))}
      </div>
      <div className="rail-spacer" />
      <div className="rail-group">
        <UpdateButton update={update} progress={updateProgress} onUpdate={onUpdate} onRetry={onUpdateRetry} />
        <ApprovalButton user={user} pendingUsers={pendingUsers} orgPending={orgPending} onPending={onPending} />
        <OnlineButton count={onlineCount} total={onlineTotal} people={onlinePeople} spaceName={space ? (space.isDefault ? t('nav.allWorkspaces') : space.name) : ''} me={user} offline={offline} legacy={onlineLegacy}
          hasMore={onlineHasMore} loadingMore={onlineLoadingMore} moreFailed={onlineMoreFailed} onMore={onOnlineMore} onlineIds={onlineIds} onSearch={onOnlineSearch} spaceId={space?.id} runs={onlineRuns} onDm={onDm} />
        {onTheme && <ThemeButton theme={theme} onTheme={onTheme} onOpenLook={onOpenLook} />}
        <AccountButton user={user} offline={offline} onSettings={onSettings} deviceAsks={deviceAsks} onFeedback={onFeedback} onWhatsNew={onWhatsNew} whatsNewDot={whatsNewDot} onLogout={onLogout} onSwitchAccount={onSwitchAccount} onAccounts={onAccounts} />
      </div>
    </nav>
  );
}
