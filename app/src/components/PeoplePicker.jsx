import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, FailRow, Icon, LoadFail, LoadingText } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { openProfile } from '../lib/profileCard.js';
import { PEOPLE_LIST_MAX, filterPeople, moveActive, peopleSub, sortPeople, splitFavorites } from '../lib/people.js';
import { useT } from '../lib/i18n.jsx';
import { useReread } from '../lib/useReread.js';
import { keepPeople } from '../lib/profiles.js';

// 사람 고르는 목록(다이렉트 메시지 보내기·그룹 대화 만들기): 검색칸 + 모든 사람(즐겨찾기 먼저, 가나다). 나는 뺍니다.
// mode 'single': 한 번 누르면 고르기만, 두 번 누르거나 Enter 면 onOpen. mode 'multi': 누르면 체크가 켜지고 꺼집니다(onToggle).
// ↑↓ 로 줄을 옮기고, 검색칸에 포커스가 있는 채로 씁니다. 사람은 한 번에(PEOPLE_LIST_MAX 까지) 받아 거르고, 상한까지 찼으면 검색어로 서버에서 더 찾아 합칩니다.
// compact: 목록을 낮게(약 네 줄). 아래 칸(채널 이름 등)이 목록에 묻히지 않게(U-036).
// 이미 있는 곳에 사람을 더할 때(채널 초대·워크스페이스 구성원 추가):
//   source(검색어) → 사람을 찾을 다른 주소(한 번에 SOURCE_MAX 명까지라 검색어마다 서버에서 찾음), exclude: 목록에서 뺄 번호, emptyText: 더할 사람이 없을 때의 글
//   inside(u): 이미 들어와 있는 사람. 고를 수 없고 맨 아래 "참여 중 N명 ›"으로 접어 두며, 이름으로 찾으면 함께 보여요(DM-110). 모두 들어와 있으면 insideEmpty
//   checking(u): 이미 있는지 서버에 묻는 중(줄이 나왔다 사라지지 않게 기다림 줄로), onUsers(사람들): 새로 받은 사람
const SOURCE_MAX = 50;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // 메일 주소를 숨긴 사람은 주소 전체로 서버에서만 찾아져요(폰의 사람 고르기와 같음)
export default function PeoplePicker({ user, spaceId, online, favorites = [], mode = 'single', selected = [], placeholder, autoFocus = false, compact = false, admins = false, source = null, exclude = [], emptyText = '', inside = null, checking = null, insideEmpty = null, onSelect, onToggle, onOpen, onUsers }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(false);
  const again = useReread();
  const [active, setActive] = useState(null);
  const listRef = useRef(null);
  // 관리자에게 부탁할 때: 관리자만(한 명도 없으면 모두). 검색어로 서버에서 더 찾은 사람도 같아요
  const isAsked = (u) => !admins || ((Array.isArray(admins) ? admins.includes(u.id) : u.isAdmin) && u.id !== user.id);
  useEffect(() => {
    let alive = true;
    if (!again.again.current) { setUsers(null); setError(false); }
    (source ? window.room.api('GET', source('')) : window.room.api('GET', `/api/users?q=&limit=${PEOPLE_LIST_MAX}${spaceId ? `&spaceId=${spaceId}` : ''}`))
      .then(keepPeople)
      .then((r) => {
        if (!alive) return;
        const all = r.users || [];
        const only = all.filter(isAsked);
        setUsers(only.length ? only : all); setError(false);
      })
      .catch(() => { if (alive) setError(true); })
      .finally(() => { if (alive) again.done(); });
    return () => { alive = false; };
  }, [spaceId, again.tick, admins]); // eslint-disable-line react-hooks/exhaustive-deps
  // 목록이 상한까지 찼으면 받지 못한 사람이 있을 수 있어요: 검색어로 서버에서 다시 찾아 합칩니다.
  const [found, setFound] = useState(null); // { q, users, error }
  const refind = useReread();
  const key = q.trim();
  const full = (users?.length || 0) >= PEOPLE_LIST_MAX;
  const asks = !!key && (full || !!source || EMAIL.test(key));
  useEffect(() => {
    if (!asks) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      window.room.api('GET', source ? source(key) : `/api/users?q=${encodeURIComponent(key)}&limit=50${spaceId ? `&spaceId=${spaceId}` : ''}`)
        .then(keepPeople)
        .then((r) => { if (alive) setFound({ q: key, users: r.users || [] }); })
        .catch((e) => { if (alive) setFound({ q: key, users: [], error: e || true }); })
        .finally(() => { if (alive) refind.done(); });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [key, asks, spaceId, refind.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const answer = asks && found?.q === key ? found : null;
  const everyone = useMemo(() => (answer && users ? [...new Map([...users, ...(users.some(isAsked) ? answer.users.filter(isAsked) : answer.users)].map((u) => [u.id, u])).values()] : users), [users, answer]); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = useMemo(() => new Set((answer?.users || []).map((u) => u.id)), [answer]);
  useEffect(() => { if (everyone) onUsers?.(everyone); }, [everyone]); // eslint-disable-line react-hooks/exhaustive-deps
  const pool = exclude.length || inside || checking ? everyone?.filter((u) => !exclude.includes(u.id) && !inside?.(u) && !checking?.(u)) : everyone;
  const already = inside ? sortPeople(filterPeople(everyone, q, hits).filter((u) => inside(u)), user.id) : [];
  const [insideOpen, setInsideOpen] = useState(false);
  const wait = !!users && ((!!checking && filterPeople(everyone, q, hits).some((u) => checking(u))) || (asks && !answer));
  const more = (!!source || !!inside) && !key && (users?.length || 0) >= (source ? SOURCE_MAX : PEOPLE_LIST_MAX);
  const { favorites: favRows, others } = useMemo(() => splitFavorites(filterPeople(pool, q, hits), favorites, user.id), [pool, q, hits, favorites, user.id]);
  const rows = [...favRows, ...others];
  const ids = rows.map((r) => r.id);
  const picked = mode === 'single' ? (selected[0] ?? null) : active;
  // 지금 가리키는 줄(single 은 고른 줄, multi 는 ↑↓ 로 옮긴 줄)이 화면에 보이게 합니다.
  useEffect(() => { if (picked != null) listRef.current?.querySelector(`[data-id="${picked}"]`)?.scrollIntoView?.({ block: 'nearest' }); }, [picked]);
  // 아바타 단추: 프로필 창을 이 창 위에 엽니다(줄을 고르거나 켜거나 열지 않음).
  const showProfile = (u) => openProfile({ userId: u.id, person: { name: u.name, email: u.email, title: u.title, statusText: u.statusText } });
  const pick = (u) => (mode === 'single' ? onSelect?.(u) : (setActive(u.id), onToggle?.(u)));
  function onKeyDown(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && ((mode === 'multi' && e.metaKey) || e.target.closest?.('button'))) return; // ⌘↵ 는 창의 주 단추, 단추(접힌 줄·다시 시도)의 Enter 는 그 단추 누르기
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = moveActive(ids, picked, e.key === 'ArrowDown' ? 1 : -1);
      const u = rows.find((r) => r.id === next);
      if (!u) return;
      if (mode === 'single') onSelect?.(u); else setActive(u.id);
    } else if (e.key === 'Enter') {
      // 고른 줄이 없으면 검색어가 있을 때만 첫 줄(검색 결과 맨 위)을 씁니다: 아무것도 안 고르고 Enter 를 눌러 엉뚱한 사람을 열지 않게.
      const u = rows.find((r) => r.id === picked) || (q.trim() ? rows[0] : null);
      if (!u) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) { showProfile(u); return; } // Shift+Enter: 가리키는 줄의 프로필
      if (mode === 'single') onOpen?.(u); else { setActive(u.id); onToggle?.(u); }
    }
  }
  const row = (u) => {
    const on = selected.includes(u.id);
    const isOnline = !!online?.has(u.id);
    return (
      <li key={u.id} id={`pick-${u.id}`} data-id={u.id} role="option" aria-selected={mode === 'single' ? picked === u.id : on} className={`pick-row${(mode === 'single' ? picked === u.id : on) ? ' on' : ''}${mode === 'multi' && active === u.id ? ' cursor' : ''}`}
        onClick={() => pick(u)} onDoubleClick={mode === 'single' ? () => onOpen?.(u) : undefined}>
        <button type="button" className="avatar-wrap pick-avatar" tabIndex={-1} aria-label={t('nav.people.viewProfileOf', { name: u.name })} title={t('nav.people.viewProfile')}
          onClick={(e) => { e.stopPropagation(); showProfile(u); }} onDoubleClick={(e) => e.stopPropagation()}><Avatar id={u.id} name={u.name} />{isOnline && <i className="presence" />}</button>
        <span className="pp-text">
          <span className="pp-name"><b>{u.name}</b></span>
          <span className="pp-sub">{peopleSub(u, isOnline)}</span>
        </span>
        {/* 고름 표시는 줄 오른쪽 끝 같은 칸: 여러 명(그룹 채팅)은 체크, 한 명(다이렉트 메시지)은 라디오. 두 창의 아바타·이름 자리가 같아요 */}
        {mode === 'multi' ? <input type="checkbox" tabIndex={-1} aria-hidden="true" checked={on} readOnly /> : <input type="radio" tabIndex={-1} aria-hidden="true" checked={picked === u.id} readOnly />}
      </li>
    );
  };
  // 이미 들어와 있는 사람: 고를 수 없어요
  const insideRow = (u) => (
    <li key={u.id} role="option" aria-selected={false} aria-disabled="true" className="pick-row off">
      <span className="avatar-wrap"><Avatar id={u.id} name={u.name} />{online?.has(u.id) && <i className="presence" />}</span>
      <span className="pp-text">
        <span className="pp-name"><b>{u.name}</b></span>
        <span className="pp-sub">{peopleSub(u, !!online?.has(u.id))}</span>
      </span>
      <span className="row-note">{t('room.dlg.inChannel')}</span>
    </li>
  );
  const none = users && !wait && !answer?.error && !rows.length && !(key && already.length);
  return (
    <div className="pick" onKeyDown={onKeyDown}>
      {/* 키 안내(↑↓ 로 줄 옮기기, Enter 로 고르기)는 칸 안 글이 아닌 말풍선(title)으로 */}
      <label className="search-field"><Icon.Search size={16} /><input autoFocus={autoFocus} value={q} placeholder={placeholder} aria-label={t('nav.people.search')} role="combobox" aria-expanded="true" aria-controls="pick-list" aria-activedescendant={picked != null ? `pick-${picked}` : undefined} onChange={(e) => setQ(e.target.value)}
          title={t('nav.people.keysTip')} /></label>
      {error && !users && <div className={`pick-list pick-fail${compact ? ' compact' : ''}`}><LoadFail onRetry={again.reread} /></div>}
      {answer?.error && <FailRow error={answer.error} onRetry={refind.reread} />}
      <ul id="pick-list" hidden={error && !users} ref={listRef} onMouseDown={mode === 'single' ? (e) => { if (!e.target.closest('button')) e.preventDefault(); } : undefined /* 줄을 눌러도 찾기 칸의 초점을 그대로 둬서 고른 뒤 바로 Enter 로 열려요 */} className={`pick-list${compact ? ' compact' : ''}`} role="listbox" aria-multiselectable={mode === 'multi' || undefined} aria-label={t('nav.people.list')} aria-busy={!users && !error}>
        {favRows.length > 0 && <li className="pick-label" role="presentation"><Icon.Star size={11} filled />{t('room.people.favorites')}</li>}
        {favRows.map(row)}
        {favRows.length > 0 && others.length > 0 && <li className="pick-label" role="presentation">{t('nav.people.everyone')}</li>}
        {others.map(row)}
        {!users && !error && <li className="user-empty" role="presentation"><LoadingText text={t('nav.people.loading')} /></li>}
        {wait && <li className="user-empty" role="presentation"><LoadingText /></li>}
        {none && !(more && already.length) && <li className="user-empty" role="presentation">{key ? t('nav.people.noMatch', { q: key }) : already.length ? insideEmpty : emptyText ? sentenceLines(emptyText) : t('nav.people.none')}</li>}
        {already.length > 0 && !key && !wait && (
          <li className="user-inside" role="presentation"><button type="button" className="btn text sm" aria-expanded={insideOpen} onClick={() => setInsideOpen(!insideOpen)}>{t('room.dlg.insideN', { n: already.length })}<Icon.Chevron open={insideOpen} size={12} /></button></li>
        )}
        {(key || insideOpen) && already.map(insideRow)}
      </ul>
      {more && <p className="hint">{sentenceLines(t('room.dlg.tooMany', { n: source ? SOURCE_MAX : PEOPLE_LIST_MAX }))}</p>}
    </div>
  );
}
