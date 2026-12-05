import React, { useEffect, useRef, useState } from 'react';
import { Avatar, BusyButton, Confirm, Dot, Icon, LoadingText, Menu, MenuItem, Seg, Tip } from '../ui.jsx';
import { AccentPicker, ACCENT_OPTIONS, THEME_MODE_OPTIONS, THEME_SHOWN_OPTIONS, useTheme } from './ThemePicker.jsx';
import { updateLine } from '../lib/updateProgress.js';
import { createClickGate } from '../lib/people.js';
import { openProfile } from '../lib/profileCard.js';
import { useSlideThumb } from '../lib/slideThumb.js';

// 맨 왼쪽 떠 있는 유리 막대(칸 너비 76px 안에 폭 52px, 단추 40px 동그라미·아이콘 18px): 홈 · 채널 · 다이렉트 메시지 · (서비스 봇) · 에이전트 · 알림 과 아래쪽의 업데이트 · 가입 승인 · 접속 중인 사람 · 테마 · 내 프로필.
// 위 막대 아래에서 시작해요(워크스페이스 단추와 검색 단추는 위 막대 TopBar 로). 막대 바탕은 창을 끄는 영역(drag), 단추는 끌기에서 빠집니다(styles.css .rail).
// countDot: 수를 큰 배지 대신 작은 점으로만 알리고(알림), 수는 말풍선과 읽어 주는 이름에 둡니다(countName: 수 앞에 붙는 이름, "알림 · 내 차례 5").
function RailButton({ label, shortcut = '', active = false, badge = 0, tone = '', dot = false, countDot = false, countName = '', children, className = '', ...rest }) {
  const count = badge > 99 ? '99+' : badge;
  // 배지: 그린 뒤에 생기면 톡 나타나고(.pop), 수가 바뀌면 숫자가 아래에서 올라와요(.num.tick, interact.css). 처음 그릴 때는 그대로.
  const firstBadge = useRef(badge);
  const moved = useRef(false);
  if (badge !== firstBadge.current) moved.current = true; // 한 번 바뀐 뒤에는 처음 수로 돌아와도 움직임
  const tick = moved.current;
  const named = badge > 0 ? (countName ? `${label} · ${countName} ${count}` : `${label} ${count}`) : label;
  return (
    <Tip text={countDot ? named : label} kbd={shortcut} className="rail-tip">
      {(id) => (
        <button type="button" className={`rail-btn${active ? ' on' : ''}${className ? ` ${className}` : ''}`} aria-label={named} aria-describedby={id} aria-current={active && !rest['aria-haspopup'] ? 'page' : undefined} {...rest}>
          {children}
          {badge > 0 && (countDot ? <i className="rail-dot count" aria-hidden="true" /> : <span className={`rail-badge${tone ? ` ${tone}` : ''}${firstBadge.current ? '' : ' pop'}`} aria-hidden="true"><span key={tick ? count : 'n'} className={`num${tick ? ' tick' : ''}`}>{count}</span></span>)}
          {dot && badge === 0 && <i className="rail-dot" aria-hidden="true" />}
        </button>
      )}
    </Tip>
  );
}

// 내 프로필 단추: 누르면 계정 메뉴(프로필·설정…·의견 보내기·릴리스 노트·계정 전환·로그아웃)가 뜹니다.
// 계정 전환: 이 Mac 에 로그인해 둔 다른 계정을 누르면 비밀번호 없이 바뀌고, '다른 계정 추가'는 지금 계정을 세워 두고 로그인 화면으로 갑니다.
function AccountButton({ user, onSettings, onProfile, onFeedback, onWhatsNew, whatsNewDot, onLogout, onSwitchAccount, onAccounts }) {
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
      <RailButton label={`${user.name} 계정`} className="rail-me" active={!!anchor} dot={!!(whatsNewDot && onWhatsNew)} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        <Avatar id={user.id} name={user.name} size="sm" />
      </RailButton>
      {/* 사용법(한 번·두 번 누르기)은 목록 위 글 대신 줄 말풍선으로 둬요(Slack 처럼 목록만, 최종 디자인 검토 취향 2) */}
      {anchor && (
        <Menu anchor={anchor} up side="right" keyNav onClose={close} width={276} label="계정 메뉴" className="rpop">
          <div className="prow"><span className="avatar-wrap"><Avatar id={user.id} name={user.name} />{/* 내 계정은 늘 접속 중 */}<i className="presence" /></span><span className="prow-text"><b>{user.name}</b><small>{user.statusText || user.title || user.email}</small></span></div>
          <hr />
          <MenuItem icon={<Icon.Gear size={16} />} hint="⌘," onClick={go(onSettings)}>설정…{whatsNewDot && onWhatsNew ? <Dot tone="accent" /> : null}</MenuItem>
          <MenuItem icon={<Icon.Chat size={16} />} onClick={go(onFeedback)}>의견 보내기</MenuItem>
          {onSwitchAccount && (
            <>
              <hr />
              <div className="menu-label">계정 전환</div>
              {accounts.map((a) => (
                // 이름과 메일을 두 줄로 둡니다(한 줄에 나란히 두면 긴 메일이 이름을 가립니다).
                <MenuItem key={a.id} className="menu-item two-line" icon={<Avatar id={a.userId} name={a.name || a.email} size="sm" />} title={a.email} onClick={go(() => onSwitchAccount(a.id))}>
                  <span className="mi-name">{a.name || a.email}</span>
                  {a.name && <span className="mi-sub-line">{a.email}</span>}
                </MenuItem>
              ))}
              {onAccounts && accounts.length > 0 && <MenuItem icon={<Icon.Swap size={16} />} onClick={go(onAccounts)}>계정 바꾸기…</MenuItem>}
              <MenuItem icon={<Icon.PersonAdd size={16} />} onClick={go(() => onSwitchAccount(null))}>다른 계정 추가</MenuItem>
            </>
          )}
          <hr />
          <MenuItem icon={<Icon.Exit size={16} />} onClick={go(onLogout)}>로그아웃</MenuItem>
        </Menu>
      )}
    </>
  );
}


// 업데이트: 설정 바로 위의 동그라미. 새 버전이 있으면 누를 수 있는 표시, 받는 동안에는 테두리가 진행만큼 차오르고
// (확인·설치처럼 양을 모르는 단계는 고리 자리에 강조색 스피너 .spin.md.accent), 끝나면 앱이 알아서 다시 시작합니다. 실패하면 빨간 표시를 눌러 다시 시도합니다.
// 화면 읽기 프로그램에는 단계 이름만 알립니다(받는 중 1%마다 다시 읽히지 않게).
const RING = 2 * Math.PI * 8.5;
function updateStageText(stage, line) {
  if (stage === 'download') return '업데이트를 받고 있어요';
  return line.failed ? [line.title, line.detail].filter(Boolean).join(' ') : line.title;
}
function UpdateButton({ update, progress, onUpdate, onRetry }) {
  const line = updateLine(progress);
  if (!line && !update?.version) return null;
  const pct = line ? (line.pct ?? (progress?.stage === 'restart' ? 100 : null)) : null;
  const spinning = !!line && pct === null && !line.failed;
  const label = !line ? `새 버전 ${update.version} 업데이트` : line.failed ? `${line.title} 눌러서 다시 시도` : line.pct !== null ? `업데이트 ${line.pct}%` : line.title;
  const state = !line ? 'ready' : line.failed ? 'failed' : 'busy';
  return (
    <>
      {line && <span className="sr-only" role="status" aria-live="polite">{updateStageText(progress.stage, line)}</span>}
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
    </>
  );
}

// 가입 승인 대기: 관리자 계정에서는 항상 자리를 유지하고, 실제 대기 건수만 배지로 표시합니다.
// 누르면 떠 있는 작은 창에 기다리는 사람을 한 줄씩 보이고, 그 자리에서 [거절]·[승인]합니다(설정 › 사용자 관리·회사와 같은 요청).
// 거절과 회사 관리자 후보의 승인은 설정 화면처럼 한 번 묻습니다. 맨 아래 줄로 설정 › 사용자 관리(앱 관리자)·회사(회사 관리자)를 엽니다.
function ApprovalButton({ user, pendingUsers = 0, orgPending = 0, onPending, onOrg, onChanged }) {
  const [anchor, setAnchor] = useState(null);
  const [list, setList] = useState(null); // [{ id, name, email, title, via: 'app'|'org', orgAdminCandidate, domain, byOrg }]
  const [done, setDone] = useState({}); // id → '승인했어요' | '거절했어요'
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
  const label = app ? '가입 승인 대기' : '회사 가입 승인 대기';
  function open(action) { setAnchor(null); action?.(); }
  async function review(u, status) {
    setError('');
    try {
      if (u.via === 'org') await window.room.orgReview(u.id, status === 'active' ? 'active' : 'rejected');
      else await window.room.api('POST', `/api/admin/users/${u.id}`, { status: status === 'active' ? 'active' : 'disabled' });
      setDone((d) => ({ ...d, [u.id]: status === 'active' ? '승인했어요' : '거절했어요' }));
      onChanged?.();
    } catch (e) {
      setError(e.message);
    }
  }
  const waiting = (list || []).filter((u) => !done[u.id] && !u.byOrg).length; // 막대 배지와 같은 수(회사 관리자가 승인할 사람은 빼요)
  return <>
    <RailButton label={label} badge={count} tone="accent" active={!!anchor} aria-haspopup="menu" aria-expanded={!!anchor}
      onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}><Icon.PersonAdd size={18} /></RailButton>
    {anchor && <Menu anchor={anchor} side="right" up keyNav onClose={() => setAnchor(null)} width={300} reflow={`${list === null}:${(list || []).length}`} label="가입 승인 목록" className="rpop">
      <div className="menu-label rpop-head">가입 승인{waiting > 0 && <span>{waiting}명 대기</span>}</div>
      {!list && <div className="menu-empty" role="status"><LoadingText /></div>}
      {list && list.length === 0 && !error && <div className="menu-empty">기다리는 가입 요청이 없어요.</div>}
      {error && <div className="menu-empty rpop-error" role="alert">{error}</div>}
      {(list || []).map((u) => (
        <div key={u.id} className="prow">
          <Avatar id={u.id} name={u.name} />
          <span className="prow-text"><b>{u.name}</b><small title={u.email}>{u.email || u.title}</small></span>
          {done[u.id] ? <span className={`prow-done${done[u.id] === '승인했어요' ? ' ok' : ''}`} role="status">{done[u.id] === '승인했어요' && <Icon.Check size={12} />}{done[u.id]}</span>
            : u.byOrg ? <span className="prow-note">회사 관리자가 승인해요</span>
              : <>
                <button type="button" className="btn sm" onClick={() => { setAnchor(null); setAsk({ u, status: 'reject', title: `${u.name} 님의 가입 신청을 거절할까요?` }); }}>거절</button>
                {u.orgAdminCandidate
                  ? <button type="button" className="btn sm primary" onClick={() => { setAnchor(null); setAsk({ u, status: 'active', title: `${u.name} 님의 가입을 승인할까요?\n이 사람이 ${u.domain}의 회사 관리자가 돼요.` }); }}>승인</button>
                  : <BusyButton className="btn sm primary" onClick={() => review(u, 'active')}>승인</BusyButton>}
              </>}
        </div>
      ))}
      <hr />
      {app && <MenuItem icon={<Icon.People size={16} />} hint={pendingUsers || undefined} onClick={() => open(onPending)}>사용자 관리 열기</MenuItem>}
      {company && <MenuItem icon={<Icon.Building size={16} />} hint={orgPending || undefined} onClick={() => open(onOrg)}>회사 설정 열기</MenuItem>}
    </Menu>}
    {ask && <Confirm title={ask.title} confirmLabel={ask.status === 'active' ? '승인' : '거절'} danger={ask.status !== 'active'} onClose={() => setAsk(null)} onConfirm={async () => { await review(ask.u, ask.status); setAsk(null); }} />}
  </>;
}

// 현재 접속자: 사람 아이콘과 지금 워크스페이스에서 접속 중인 사람 수(App 의 spaceOnline). 누르면 그 워크스페이스의 접속자 목록이 뜨고(서버가 워크스페이스로 거름),
// 한 번 누르면 프로필, 두 번 누르면 그 사람과의 다이렉트 메시지(대화 속 이름·아바타와 같은 규칙, lib/people.js).
// 테마 단추(현재 접속자와 내 계정 사이): 누르면 바로 밝기·강조색을 고르는 작은 창. 설정 › 화면과 같은 부품·같은 저장(계정에 저장해 폰과 함께 씀).
// 창 안은 메뉴 항목이 아니라 고르기 부품이라 방향키 이동(keyNav)을 쓰지 않아요(Seg·강조색 묶음이 스스로 방향키를 받음).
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
  const [anchor, setAnchor] = useState(null);
  const [theme, setTheme] = useTheme(saved, onTheme);
  const mode = THEME_MODE_OPTIONS.find((o) => o.value === theme.mode)?.label || '';
  // '시스템'은 따로 고르는 칸이 아니라 "Mac 설정을 따르기" 체크예요. 따르는 동안 칸 표시는 지금 Mac 이 보여 주는 밝기를 따라가요.
  const following = theme.mode === 'system';
  const systemDark = useSystemDark(); // Mac 밝기가 바뀌면 단추 그림과 칸 표시도 따라 바뀌어요
  const shown = following ? (systemDark ? 'dark' : 'light') : theme.mode;
  const accent = ACCENT_OPTIONS.find((o) => o.value === theme.accent)?.label || '';
  return (
    <>
      <RailButton label={`테마 · ${mode} · ${accent}`} className="rail-theme" aria-haspopup="menu" aria-expanded={!!anchor} active={!!anchor} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        {shown === 'dark' ? <Icon.Moon size={18} /> : <Icon.Sun size={18} />}
      </RailButton>
      {anchor && (
        <Menu anchor={anchor} up side="right" onClose={() => setAnchor(null)} width={308} label="테마" className="rpop theme-pop">
          <div className="menu-label rpop-head">밝기</div>
          <div className="theme-pop-row">
            <Seg value={following ? shown : theme.mode} onChange={(m) => setTheme({ mode: m })} options={THEME_SHOWN_OPTIONS} aria-label="밝기" />
          </div>
          <label className="theme-pop-follow">
            <input type="checkbox" checked={following} onChange={(e) => setTheme({ mode: e.target.checked ? 'system' : shown })} />
            <span>Mac 설정을 따르기</span>
          </label>
          <div className="theme-pop-row">
            <span className="theme-pop-title">강조색</span>
            <AccentPicker value={theme.accent} custom={theme.custom} onChange={setTheme} />
          </div>
          <hr />
          <MenuItem icon={<Icon.Gear size={16} />} onClick={() => { setAnchor(null); onOpenLook?.(); }}>설정 › 화면 열기</MenuItem>
        </Menu>
      )}
    </>
  );
}

function OnlineButton({ count = 0, spaceId, spaceName = '', meId, onDm }) {
  const [anchor, setAnchor] = useState(null);
  const [users, setUsers] = useState(null);
  const close = () => setAnchor(null);
  const gate = useRef(null);
  if (!gate.current) gate.current = createClickGate({ onSingle: (id) => { setAnchor(null); openProfile({ userId: id }); }, onDouble: (id) => { setAnchor(null); if (id !== meId) onDm?.(id); } });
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
  return (
    <>
      <RailButton label={`현재 접속자 ${count}명`} badge={count} tone="ok" aria-haspopup="menu" aria-expanded={!!anchor} active={!!anchor} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        <Icon.People size={18} />
      </RailButton>
      {anchor && (
        <Menu anchor={anchor} up side="right" keyNav onClose={close} width={276} reflow={`${spaceName}:${users === null}:${list.length}`} label="현재 접속자" className="rpop">
          <div className="menu-label rpop-head">접속 중 {users ? users.length : count}명{spaceName && <span>{spaceName}</span>}</div>
          {!users && <div className="menu-empty" role="status"><LoadingText /></div>}
          {users && users.length === 0 && <div className="menu-empty">지금 접속 중인 사람이 없어요.</div>}
          <div className="online-list">
            {list.map((u) => (
              <div key={u.id} className="menu-row online-row">
                <MenuItem className="menu-item two-line" icon={<span className="avatar-wrap"><Avatar id={u.id} name={u.name} /><i className="presence" /></span>} title={u.id === meId ? '한 번 누르면 프로필' : '한 번 누르면 프로필, 두 번 누르면 다이렉트 메시지'} onClick={() => gate.current.click(u.id)}>
                  <span className="mi-name">{u.name}</span>
                  <span className="mi-sub-line">{u.id === meId ? [u.title, '나'].filter(Boolean).join(' · ') : u.title || '접속 중'}</span>
                </MenuItem>
                {u.id !== meId && onDm && <button type="button" className="btn sm online-dm" aria-label={`${u.name} 님에게 메시지`} onClick={() => { setAnchor(null); onDm(u.id); }}>메시지</button>}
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
 * counts: 막대 배지(lib/navLists.js railCounts: 홈 = Dock 배지와 같은 합, 채널·다이렉트 메시지 = 그 종류만), agentTurns: 답을 기다리는 에이전트 작업 수,
 * turnCount: 알림 목록에 보이는 줄 수(내 차례·서비스 봇 확인 필요·새 답글 스레드·새 답변 작업, lib/navLists.js alertsCount). 알림 단추의 점과 말풍선.
 * 위에서 아래: 홈 · 채널 · 다이렉트 메시지 · (서비스 봇) · 에이전트 · 알림 / (업데이트) · (가입 승인) · 접속 중인 사람 · 테마(밝기·강조색) · 내 프로필(설정…·의견 보내기·계정 전환·로그아웃).
 * 워크스페이스 바꾸기와 찾기(⌘K)는 위 막대(TopBar)에 있어요.
 */
export const RAIL_ITEMS = ['home', 'channel', 'dm', 'svcbot', 'agent', 'alerts', 'update', 'approval', 'online', 'theme', 'me'];
export const RAIL_LISTS = [
  { list: 'home', label: '홈', Glyph: Icon.Home },
  { list: 'channel', label: '채널', Glyph: Icon.Channels },
  { list: 'dm', label: '다이렉트 메시지', Glyph: Icon.Dm },
  // 서비스 봇(서비스 봇 설계안 7.1): 서버가 서비스 봇을 켠 계정에서만 보여요(svcBots). 배지 = 내 확인 필요 수(주황), 없고 실행 중이면 강조색 점
  { list: 'svcbot', label: '서비스 봇', Glyph: Icon.ServiceBot, shortcut: '⌘⇧B' },
  { list: 'agent', label: '에이전트', Glyph: Icon.Bot, shortcut: '⌘⇧H' },
  { list: 'alerts', label: '알림', Glyph: Icon.Bell },
];
export default function Rail({ user, space, list = 'home', counts = {}, turnCount = 0, agentTurns = 0, svcBots = null, onList, onSettings, onProfile, onFeedback, onWhatsNew, whatsNewDot = false, onLogout, onSwitchAccount = null, onAccounts = null, update = null, updateProgress = null, onUpdate, onUpdateRetry, pendingUsers = 0, orgPending = 0, onPending, onOrg, onlineCount = 0, onDm, onPendingChanged, theme = null, onTheme = null, onOpenLook = null }) {
  // 지금 목록 타일은 단추마다 그리지 않고 표시 하나가 위아래로 미끄러져요(lib/slideThumb.js). 메뉴를 연 단추의 타일은 그 단추에 그대로.
  const views = useRef(null);
  useSlideThumb(views, { item: '.rail-btn[aria-current="page"]', variant: 'tile' });
  const badgeOf = (k) => (k === 'agent' ? agentTurns : k === 'alerts' ? turnCount : k === 'svcbot' ? svcBots?.asks || 0 : counts[k] || 0);
  return (
    <nav className="rail drag" aria-label="주 메뉴">
      <div ref={views} className="rail-group" data-rail={RAIL_ITEMS.join(' ')}>
        {/* 배지: 에이전트 = 내 차례(승인·질문·계획 확인을 기다리는) 에이전트 작업 수(주황), 알림 = 내 차례가 있거나 새 알림이 있으면 점 */}
        {RAIL_LISTS.filter(({ list: k }) => k !== 'svcbot' || svcBots).map(({ list: k, label, Glyph, shortcut = '' }) => (
          <RailButton key={k} label={k === 'svcbot' && !badgeOf(k) && svcBots?.running ? `${label}, 일하는 중` : label} shortcut={shortcut} active={list === k} badge={badgeOf(k)} tone={k === 'agent' || k === 'svcbot' ? 'warn' : ''}
            countDot={k === 'alerts'} countName={k === 'alerts' ? '처리할 알림' : k === 'svcbot' ? '확인 필요' : ''} dot={k === 'svcbot' && !!svcBots?.running} data-list={k} onClick={() => onList?.(k)}>
            <Glyph size={18} />
          </RailButton>
        ))}
      </div>
      <div className="rail-spacer" />
      <div className="rail-group">
        <UpdateButton update={update} progress={updateProgress} onUpdate={onUpdate} onRetry={onUpdateRetry} />
        <ApprovalButton user={user} pendingUsers={pendingUsers} orgPending={orgPending} onPending={onPending} onOrg={onOrg} onChanged={onPendingChanged} />
        <OnlineButton count={onlineCount} spaceId={space?.id} spaceName={space ? (space.isDefault ? '전체 워크스페이스' : space.name) : ''} meId={user.id} onDm={onDm} />
        {onTheme && <ThemeButton theme={theme} onTheme={onTheme} onOpenLook={onOpenLook} />}
        <AccountButton user={user} onSettings={onSettings} onProfile={onProfile} onFeedback={onFeedback} onWhatsNew={onWhatsNew} whatsNewDot={whatsNewDot} onLogout={onLogout} onSwitchAccount={onSwitchAccount} onAccounts={onAccounts} />
      </div>
    </nav>
  );
}
