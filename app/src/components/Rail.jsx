import React, { useEffect, useRef, useState } from 'react';
import { Avatar, BusyButton, Confirm, Dot, Icon, LiquidSeg, LoadingText, Menu, MenuItem, NewDot, RingButton, Tip } from '../ui.jsx';
import { AccentPicker, ACCENT_OPTIONS, THEME_MODE_OPTIONS, useTheme } from './ThemePicker.jsx';
import { updateLine } from '../lib/updateProgress.js';
import { createClickGate } from '../lib/people.js';
import { openProfile } from '../lib/profileCard.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { useT } from '../lib/i18n.jsx';
import { t } from '../../core/i18n/index.mjs';

// 맨 왼쪽 떠 있는 유리 막대(칸 너비 76px 안에 폭 52px, 단추 40px 동그라미·아이콘 18px): 홈 · 채널 · 다이렉트 메시지 · 에이전트 · (서비스 봇) 와 아래쪽의 업데이트 · 가입 신청 · 접속 중인 사람 · 화면 모양 · 내 프로필.
// 위 막대 아래에서 시작해요(워크스페이스 단추와 검색 단추는 위 막대 TopBar 로). 막대 바탕은 창을 끄는 영역(drag), 단추는 끌기에서 빠집니다(styles.css .rail).
// 알림(종) 단추는 위 막대 맨 오른쪽으로 옮겼어요(TopBar › AlertsBell).
// quiet: 새 글만 있는 목록(채널·다이렉트 메시지)은 숫자 대신 회색 점(NewDot). 수는 화면 읽기 이름에만 남겨요(배지 두 종류 규칙: 빨강 숫자 = 나를 부름).
// counted: 이름(label)에 이미 수가 들어 있음(접속자·가입 신청). 읽어 주는 이름에 수를 다시 붙이지 않아요(U-022: '현재 접속자 3명 3' 반복 없음).
// 말풍선은 막대 오른쪽에(아래 칸·배지를 가리지 않게, U-022).
function RailButton({ label, shortcut = '', active = false, badge = 0, tone = '', dot = false, quiet = false, countName = '', counted = false, children, className = '', ...rest }) {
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
          {dot && badge === 0 && <i className="rail-dot" aria-hidden="true" />}
        </button>
      )}
    </Tip>
  );
}

// 내 프로필 단추: 누르면 계정 메뉴(내 프로필·설정…·의견 보내기·릴리스 노트·계정 전환·로그아웃)가 뜹니다.
// 맨 위 이름 줄을 누르면 내 프로필 창(다른 사람 이름을 눌렀을 때와 같은 창, U-023). 화면 모양은 이 메뉴가 아니라 막대의 화면 모양 단추(ThemeButton)에서 골라요.
// 계정 전환: 이 Mac 에 로그인해 둔 다른 계정을 누르면 비밀번호 없이 바뀌고, '다른 계정 추가'는 지금 계정을 세워 두고 로그인 화면으로 갑니다.
function AccountButton({ user, onSettings, onFeedback, onWhatsNew, whatsNewDot, onLogout, onSwitchAccount, onAccounts }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const [accounts, setAccounts] = useState([]);
  useEffect(() => {
    if (!anchor || !window.room.accounts) return;
    window.room.accounts().then((r) => setAccounts(Array.isArray(r) ? r.filter((a) => !a.current) : [])).catch(() => setAccounts([]));
  }, [anchor]);
  const close = () => setAnchor(null);
  const go = (fn) => () => { close(); fn(); };
  return (
    <>
      <RailButton label={t('nav.rail.account', { name: user.name })} className="rail-me" active={!!anchor} dot={!!(whatsNewDot && onWhatsNew)} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        <span className="avatar-wrap"><Avatar id={user.id} name={user.name} size="sm" /><i className="presence" /></span>{/* 내 계정은 늘 접속 중(시안 rb-me) */}
      </RailButton>
      {/* 사용법(한 번·두 번 누르기)은 목록 위 글 대신 줄 말풍선으로 둬요(Slack 처럼 목록만, 최종 디자인 검토 취향 2) */}
      {anchor && (
        <Menu anchor={anchor} up side="right" keyNav onClose={close} width={276} label={t('nav.rail.accountMenu')} className="rpop">
          <button type="button" role="menuitem" className="prow prow-btn" title={t('nav.rail.myProfile')} aria-label={`${user.name} · ${t('nav.rail.myProfile')}`} onClick={go(() => openProfile({ userId: user.id, person: user }))}>
            <span className="avatar-wrap"><Avatar id={user.id} name={user.name} />{/* 내 계정은 늘 접속 중 */}<i className="presence" /></span><span className="prow-text"><b>{user.name}</b><small>{user.statusText || user.title || user.email}</small></span><Icon.Right size={14} className="prow-go" />
          </button>
          <hr />
          <MenuItem icon={<Icon.Gear size={16} />} hint="⌘," onClick={go(onSettings)}>{t('nav.rail.settings')}{whatsNewDot && onWhatsNew ? <Dot tone="accent" /> : null}</MenuItem>
          <MenuItem icon={<Icon.Chat size={16} />} onClick={go(onFeedback)}>{t('nav.rail.feedback')}</MenuItem>
          {onSwitchAccount && (
            <>
              <hr />
              <div className="menu-label">{t('nav.rail.switchAccount')}</div>
              {accounts.map((a) => (
                // 이름과 메일을 두 줄로 둡니다(한 줄에 나란히 두면 긴 메일이 이름을 가립니다).
                <MenuItem key={a.id} className="menu-item two-line" icon={<Avatar id={a.userId} name={a.name || a.email} size="sm" />} title={a.email} onClick={go(() => onSwitchAccount(a.id))}>
                  <span className="mi-name">{a.name || a.email}</span>
                  {a.name && <span className="mi-sub-line">{a.email}</span>}
                </MenuItem>
              ))}
              {onAccounts && accounts.length > 0 && <MenuItem icon={<Icon.Swap size={16} />} onClick={go(onAccounts)}>{t('nav.rail.manageAccounts')}</MenuItem>}
              <MenuItem icon={<Icon.PersonAdd size={16} />} onClick={go(() => onSwitchAccount(null))}>{t('nav.rail.addAccount')}</MenuItem>
            </>
          )}
          <hr />
          <MenuItem icon={<Icon.Exit size={16} />} onClick={go(onLogout)}>{t('nav.rail.logout')}</MenuItem>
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

// 가입 승인 대기: 관리자 계정에서는 항상 자리를 유지하고, 실제 대기 건수만 배지로 표시합니다.
// 누르면 떠 있는 작은 창에 기다리는 사람을 한 줄씩 보이고, 그 자리에서 [거절]·[승인]합니다(설정 › 사용자 관리·회사와 같은 요청).
// 거절과 회사 관리자 후보의 승인은 설정 화면처럼 한 번 묻습니다. 맨 아래 줄로 설정 › 사용자 관리(앱 관리자)·회사(회사 관리자)를 엽니다.
function ApprovalButton({ user, pendingUsers = 0, orgPending = 0, onPending, onOrg, onChanged, onToast = null }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const [list, setList] = useState(null); // [{ id, name, email, title, via: 'app'|'org', orgAdminCandidate, domain, byOrg }]
  const [done, setDone] = useState({}); // id → 'approved' | 'rejected'
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // { u, status, title }
  const app = !!user?.isAdmin;
  const company = !!user?.orgAdmin;
  const count = (app ? pendingUsers : 0) + (company ? orgPending : 0);
  useEffect(() => {
    if (!anchor) return undefined;
    let alive = true;
    setList(null);
    setError('');
    setDone({});
    Promise.all([
      app ? window.room.api('GET', '/api/admin/users').then((r) => (r?.users || []).filter((u) => u.status === 'pending').map((u) => ({ ...u, via: 'app', byOrg: u.approvalBy === 'org' }))) : [],
      company ? window.room.api('GET', '/api/org/pending').then((r) => (Array.isArray(r?.users) ? r.users : []).map((u) => ({ ...u, via: 'org' }))) : [],
    ]).then(([a, o]) => {
      if (!alive) return;
      const byId = new Map();
      for (const u of [...o, ...a]) if (!byId.has(u.id) || byId.get(u.id).byOrg) byId.set(u.id, u); // 회사 관리자이기도 하면 회사 승인으로 처리
      setList([...byId.values()]);
    }).catch((e) => { if (alive) { setList([]); setError(e.message); } });
    return () => { alive = false; };
  }, [anchor, app, company]);
  if (!app && !company) return null;
  const label = app ? t('nav.rail.approvalsLabel', { n: count }) : t('nav.rail.approvalsOrgLabel', { n: count }); // '가입 신청 {n}'(U-022)
  function open(action) { setAnchor(null); action?.(); }
  async function review(u, status) {
    setError('');
    try {
      if (u.via === 'org') await window.room.orgReview(u.id, status === 'active' ? 'active' : 'rejected');
      else await window.room.api('POST', `/api/admin/users/${u.id}`, { status: status === 'active' ? 'active' : 'disabled' });
      setDone((d) => ({ ...d, [u.id]: status === 'active' ? 'approved' : 'rejected' }));
      onChanged?.();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }
  // [모두 승인]: 메뉴는 이미 닫혀 있어 오류 줄이 안 보이므로, 성공·실패 수를 알림 한 번으로 알려요.
  async function reviewAll(all) {
    let n = 0;
    let failed = 0;
    for (const u of all) { if (await review(u, 'active')) n += 1; else failed += 1; }
    if (failed) onToast?.(t('ui.approvePartial', { n, failed }), null, 'bad');
    else if (n) onToast?.(t('ui.approvedN', { n }));
  }
  const waiting = (list || []).filter((u) => !done[u.id] && !u.byOrg).length; // 막대 배지와 같은 수(회사 관리자가 승인할 사람은 빼요)
  // [모두 승인](소유자 결정 MX-P02): 줄 단추는 보조, 묶음 위 주 단추 하나. 회사 관리자 후보는 하나씩 확인하므로 빼요.
  const bulk = (list || []).filter((u) => !done[u.id] && !u.byOrg && !u.orgAdminCandidate);
  return <>
    <RailButton label={label} counted badge={count} tone="accent" active={!!anchor} aria-haspopup="menu" aria-expanded={!!anchor}
      onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}><Icon.PersonAdd size={18} /></RailButton>
    {anchor && <Menu anchor={anchor} side="right" up keyNav onClose={() => setAnchor(null)} width={300} reflow={`${list === null}:${(list || []).length}`} label={t('nav.rail.approvalsList')} className="rpop">
      <div className="menu-label rpop-head">{t('nav.rail.approvals')}{waiting > 0 && <span>{t('nav.rail.approvalsWaiting', { n: waiting })}</span>}</div>
      {bulk.length > 1 && <div className="rpop-bulk"><button type="button" className="btn sm primary" onClick={() => { setAnchor(null); setAsk({ all: bulk, status: 'active', title: t('ui.approveAllAsk', { n: bulk.length }) }); }}>{t('ui.approveAll')}</button></div>}
      {!list && <div className="menu-empty" role="status"><LoadingText /></div>}
      {list && list.length === 0 && !error && <div className="menu-empty">{t('nav.rail.approvalsNone')}</div>}
      {error && <div className="menu-empty rpop-error" role="alert">{error}</div>}
      {(list || []).map((u) => (
        <div key={u.id} className="prow">
          <Avatar id={u.id} name={u.name} />
          <span className="prow-text"><b>{u.name}</b><small title={u.email}>{u.email || u.title}</small></span>
          {done[u.id] ? <span className={`prow-done${done[u.id] === 'approved' ? ' ok' : ''}`} role="status">{done[u.id] === 'approved' && <Icon.Check size={12} />}{t(done[u.id] === 'approved' ? 'nav.rail.approved' : 'nav.rail.rejected')}</span>
            : u.byOrg ? <span className="prow-note">{t('nav.rail.byOrg')}</span>
              : <>
                <button type="button" className="btn sm" onClick={() => { setAnchor(null); setAsk({ u, status: 'reject', title: t('nav.rail.rejectAsk', { name: u.name }) }); }}>{t('ui.reject')}</button>
                {u.orgAdminCandidate
                  ? <button type="button" className="btn sm" onClick={() => { setAnchor(null); setAsk({ u, status: 'active', title: t('nav.rail.approveAdminAsk', { name: u.name, domain: u.domain }) }); }}>{t('ui.approve')}</button>
                  : <BusyButton className="btn sm" onClick={() => review(u, 'active')}>{t('ui.approve')}</BusyButton>}
              </>}
        </div>
      ))}
      <hr />
      {app && <MenuItem icon={<Icon.People size={16} />} hint={pendingUsers || undefined} onClick={() => open(onPending)}>{t('nav.rail.openUsers')}</MenuItem>}
      {company && <MenuItem icon={<Icon.Building size={16} />} hint={orgPending || undefined} onClick={() => open(onOrg)}>{t('nav.rail.openOrg')}</MenuItem>}
    </Menu>}
    {ask && <Confirm title={ask.title} confirmLabel={ask.all ? t('ui.approveAll') : ask.status === 'active' ? t('ui.approve') : t('ui.reject')} danger={ask.status !== 'active'} onClose={() => setAsk(null)} onConfirm={async () => { if (ask.all) await reviewAll(ask.all); else await review(ask.u, ask.status); setAsk(null); }} />}
  </>;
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
  const [theme, setTheme] = useTheme(saved, onTheme);
  const mode = THEME_MODE_OPTIONS.find((o) => o.value === theme.mode)?.label || '';
  // 밝기는 설정 › 화면과 같은 세 칸(시스템·밝게·어둡게)이에요. '시스템'(Mac 설정을 따름)이면 단추 그림은 지금 Mac 이 보여 주는 밝기를 따라가요.
  const following = theme.mode === 'system';
  const systemDark = useSystemDark(); // Mac 밝기가 바뀌면 단추 그림과 칸 표시도 따라 바뀌어요
  const shown = following ? (systemDark ? 'dark' : 'light') : theme.mode;
  const accent = ACCENT_OPTIONS.find((o) => o.value === theme.accent)?.label || '';
  return (
    <>
      <RailButton label={t('nav.rail.theme', { mode, accent })} shortcut="⌘⇧L" className="rail-theme" aria-haspopup="menu" aria-expanded={!!anchor} active={!!anchor} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        {shown === 'dark' ? <Icon.Moon size={18} /> : <Icon.Sun size={18} />}
      </RailButton>
      {anchor && (
        <Menu anchor={anchor} up side="right" onClose={() => setAnchor(null)} width={308} label={t('nav.rail.themeMenu')} className="rpop theme-pop">
          <div className="menu-label rpop-head">{t('nav.rail.brightness')}</div>
          <div className="theme-pop-row">
            <LiquidSeg block value={theme.mode} onChange={(m) => setTheme({ mode: m })} options={THEME_MODE_OPTIONS} aria-label={t('nav.rail.brightness')} />
          </div>
          <div className="theme-pop-row">
            <span className="theme-pop-title">{t('nav.rail.accent')}</span>
            <AccentPicker value={theme.accent} custom={theme.custom} onChange={setTheme} />
          </div>
          <hr />
          <MenuItem icon={<Icon.Gear size={16} />} onClick={() => { setAnchor(null); onOpenLook?.(); }}>{t('nav.rail.openLook')}</MenuItem>
        </Menu>
      )}
    </>
  );
}

// 현재 접속자: 사람 아이콘과 지금 워크스페이스에서 접속 중인 사람 수(App 의 spaceOnline). 누르면 그 워크스페이스의 접속자 목록이 뜨고(서버가 워크스페이스로 거름),
// 한 번 누르면 프로필, 두 번 누르면 그 사람과의 다이렉트 메시지(대화 속 이름·아바타와 같은 규칙, lib/people.js).

function OnlineButton({ count = 0, spaceId, spaceName = '', meId, onDm }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const [users, setUsers] = useState(null);
  const close = () => setAnchor(null);
  const gate = useRef(null);
  const usersRef = useRef(null); // 누른 사람의 이름·직함을 프로필 창에 함께 넘겨요(지금 채널 구성원이 아니어도 이름이 보이게, U-021)
  if (!gate.current) gate.current = createClickGate({ onSingle: (id) => { setAnchor(null); const u = (usersRef.current || []).find((x) => x.id === id); openProfile({ userId: id, person: u ? { name: u.name, title: u.title, email: u.email, statusText: u.statusText } : null }); }, onDouble: (id) => { setAnchor(null); if (id !== meId) onDm?.(id); } });
  useEffect(() => () => gate.current.cancel(), []);
  // 열 때(또는 워크스페이스가 바뀔 때)는 비우고 새로 받아요.
  useEffect(() => { if (anchor) setUsers(null); }, [anchor, spaceId]);
  // 열려 있는 동안 접속자 수가 바뀌면(접속 표시 사건) 목록을 다시 받아요. 받는 동안에는 지난 목록을 그대로 둬서 깜빡이지 않아요.
  useEffect(() => {
    if (!anchor) return undefined;
    let alive = true;
    window.room.api('GET', `/api/online${spaceId ? `?spaceId=${spaceId}` : ''}`).then((r) => { if (alive) setUsers(Array.isArray(r?.users) ? r.users : []); }).catch(() => { if (alive) setUsers((u) => u || []); });
    return () => { alive = false; };
  }, [anchor, spaceId, count]);
  const list = (users || []).slice().sort((a, b) => (a.id === meId ? -1 : b.id === meId ? 1 : 0));
  usersRef.current = users;
  return (
    <>
      <RailButton label={t('nav.rail.online', { n: count })} counted badge={count} tone="ok" aria-haspopup="menu" aria-expanded={!!anchor} active={!!anchor} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        <Icon.People size={18} />
      </RailButton>
      {anchor && (
        <Menu anchor={anchor} up side="right" keyNav onClose={close} width={276} reflow={`${spaceName}:${users === null}:${list.length}`} label={t('nav.rail.onlineMenu')} className="rpop">
          <div className="menu-label rpop-head">{t('nav.rail.onlineHead', { n: users ? users.length : count })}{spaceName && <span>{spaceName}</span>}</div>
          {!users && <div className="menu-empty" role="status"><LoadingText /></div>}
          {users && users.length === 0 && <div className="menu-empty">{t('nav.rail.onlineNone')}</div>}
          <div className="online-list">
            {list.map((u) => (
              <div key={u.id} className="menu-row online-row">
                <MenuItem className="menu-item two-line" icon={<span className="avatar-wrap"><Avatar id={u.id} name={u.name} /><i className="presence" /></span>} title={u.id === meId ? t('nav.rail.clickProfile') : t('nav.rail.clickProfileDm')} onClick={() => gate.current.click(u.id)}>
                  <span className="mi-name">{u.name}</span>
                  <span className="mi-sub-line">{u.id === meId ? [u.title, t('nav.rail.me')].filter(Boolean).join(' · ') : u.title || t('room.presence.online')}</span>
                </MenuItem>
                {u.id !== meId && onDm && <button type="button" className="btn sm online-dm" aria-label={t('nav.rail.messageTo', { name: u.name })} onClick={() => { setAnchor(null); onDm(u.id); }}>{t('nav.rail.message')}</button>}
              </div>
            ))}
          </div>
        </Menu>
      )}
    </>
  );
}

/**
 * list: 둘째 칸에 보이는 목록(lib/workspace.js LISTS). 다섯 단추는 그 목록만 바꾸고 오른쪽 작업 공간은 그대로예요.
 * counts: 막대 배지(lib/navLists.js railCounts: 홈 = Dock 배지와 같은 합, 채널·다이렉트 메시지 = 그 종류만), agentTurns: 답을 기다리는 에이전트 작업 수.
 * 알림 목록(list 'alerts')은 막대에 단추가 없고 위 막대 종 단추의 알림 판 '모두 보기'로 열려요(그때는 막대에 고른 표시가 없음).
 * 위에서 아래: 홈 · 채널 · 다이렉트 메시지 · 에이전트 · (서비스 봇) / (업데이트) · (가입 신청) · 접속 중인 사람 · 내 프로필(내 프로필·화면 모양·설정…·의견 보내기·계정 전환·로그아웃).
 * 워크스페이스 바꾸기와 찾기(⌘K)는 위 막대(TopBar)에 있어요.
 */
export const RAIL_ITEMS = ['home', 'channel', 'dm', 'agent', 'svcbot', 'update', 'approval', 'online', 'theme', 'me'];
export const RAIL_LISTS = [
  { list: 'home', get label() { return t('nav.lists.home'); }, Glyph: Icon.Home },
  { list: 'channel', get label() { return t('nav.lists.channel'); }, Glyph: Icon.Channels },
  { list: 'dm', get label() { return t('nav.lists.dm'); }, Glyph: Icon.Dm },
  { list: 'agent', get label() { return t('nav.lists.agent'); }, Glyph: Icon.Bot, shortcut: '⌘⇧H' },
  // 서비스 봇(서비스 봇 설계안 7.1): 서버가 서비스 봇을 켠 계정에서만 보여요(svcBots). 배지 = 내 확인 필요 수(주황), 없고 실행 중이면 강조색 점
  { list: 'svcbot', get label() { return t('nav.lists.svcbot'); }, Glyph: Icon.ServiceBot, shortcut: '⌘⇧B' },
];
export default function Rail({ user, space, onToast = null, list = 'home', counts = {}, agentTurns = 0, svcBots = null, onList, onSettings, onFeedback, onWhatsNew, whatsNewDot = false, onLogout, onSwitchAccount = null, onAccounts = null, update = null, updateProgress = null, onUpdate, onUpdateRetry, pendingUsers = 0, orgPending = 0, onPending, onOrg, onlineCount = 0, onDm, onPendingChanged, theme = null, onTheme = null, onOpenLook = null }) {
  // 지금 목록 타일은 단추마다 그리지 않고 표시 하나가 위아래로 미끄러져요(lib/slideThumb.js). 메뉴를 연 단추의 타일은 그 단추에 그대로.
  const views = useRef(null);
  useSlideThumb(views, { item: '.rail-btn[aria-current="page"]', variant: 'tile' });
  const { t } = useT();
  const badgeOf = (k) => (k === 'agent' ? agentTurns : k === 'svcbot' ? svcBots?.asks || 0 : counts[k] || 0);
  return (
    <nav className="rail drag" aria-label={t('nav.rail.main')}>
      <div ref={views} className="rail-group" data-rail={RAIL_ITEMS.join(' ')}>
        {/* 배지: 홈·에이전트(내 차례인 작업 수)·서비스 봇(내 확인 필요 수)은 빨간 숫자, 채널·다이렉트 메시지는 새 글 회색 점 */}
        {RAIL_LISTS.filter(({ list: k }) => k !== 'svcbot' || svcBots).map(({ list: k, label, Glyph, shortcut = '' }) => (
          <RailButton key={k} label={k === 'svcbot' && !badgeOf(k) && svcBots?.running ? t('nav.rail.working', { label }) : label} shortcut={shortcut} active={list === k} badge={badgeOf(k)} quiet={k === 'channel' || k === 'dm'}
            countName={k === 'svcbot' ? t('nav.rail.needsReview') : ''} dot={k === 'svcbot' && !!svcBots?.running} data-list={k} onClick={() => onList?.(k)}>
            <Glyph size={18} />
          </RailButton>
        ))}
      </div>
      <div className="rail-spacer" />
      <div className="rail-group">
        <UpdateButton update={update} progress={updateProgress} onUpdate={onUpdate} onRetry={onUpdateRetry} />
        <ApprovalButton user={user} pendingUsers={pendingUsers} orgPending={orgPending} onPending={onPending} onOrg={onOrg} onChanged={onPendingChanged} onToast={onToast} />
        <OnlineButton count={onlineCount} spaceId={space?.id} spaceName={space ? (space.isDefault ? t('nav.allWorkspaces') : space.name) : ''} meId={user.id} onDm={onDm} />
        {onTheme && <ThemeButton theme={theme} onTheme={onTheme} onOpenLook={onOpenLook} />}
        <AccountButton user={user} onSettings={onSettings} onFeedback={onFeedback} onWhatsNew={onWhatsNew} whatsNewDot={whatsNewDot} onLogout={onLogout} onSwitchAccount={onSwitchAccount} onAccounts={onAccounts} />
      </div>
    </nav>
  );
}
