import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Icon, Kbd, LoadingText } from '../ui.jsx';
import { openProfile } from '../lib/profileCard.js';
import { PEOPLE_LIST_MAX, filterPeople, moveActive, peopleSub, splitFavorites } from '../lib/people.js';
import { useScreenFail } from '../lib/appNotice.js';
import { useT } from '../lib/i18n.jsx';
import { failure, failureText } from '../lib/failure.js';

// 사람 고르는 목록(다이렉트 메시지 보내기·그룹 대화 만들기): 검색칸 + 모든 사람(즐겨찾기 먼저, 가나다). 나는 뺍니다.
// mode 'single': 한 번 누르면 고르기만, 두 번 누르거나 Enter 면 onOpen. mode 'multi': 누르면 체크가 켜지고 꺼집니다(onToggle).
// ↑↓ 로 줄을 옮기고, 검색칸에 포커스가 있는 채로 씁니다. 사람은 한 번에(PEOPLE_LIST_MAX 까지) 받아 거르고, 상한까지 찼으면 검색어로 서버에서 더 찾아 합칩니다.
// compact: 목록을 낮게(약 네 줄). 아래 칸(채널 이름 등)이 목록에 묻히지 않게(U-036).
export default function PeoplePicker({ user, spaceId, online, favorites = [], mode = 'single', selected = [], placeholder, autoFocus = false, compact = false, onSelect, onToggle, onOpen, onLoaded }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  // 처음 목록을 못 불러옴: 붉은 줄 + [다시 시도] 대신 앱 맨 위 안내 띠(↻ = 다시 읽기), 목록 자리는 중립 한 줄.
  useScreenFail(error && !users ? failureText(t, error) : '', () => setAttempt((n) => n + 1));
  const [active, setActive] = useState(null);
  const listRef = useRef(null);
  useEffect(() => {
    let alive = true;
    setUsers(null);
    window.room.api('GET', `/api/users?q=&limit=${PEOPLE_LIST_MAX}${spaceId ? `&spaceId=${spaceId}` : ''}`)
      .then((r) => { if (alive) { setUsers(r.users || []); setError(''); onLoaded?.(r.users || []); } })
      .catch((e) => { if (alive) setError(failure(e, 'nav.people.loadFailed')); });
    return () => { alive = false; };
  }, [spaceId, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  // 목록이 상한까지 찼으면 받지 못한 사람이 있을 수 있어요: 검색어로 서버에서 다시 찾아 합칩니다.
  const [found, setFound] = useState(null); // { q, users }
  const full = (users?.length || 0) >= PEOPLE_LIST_MAX;
  useEffect(() => {
    const key = q.trim();
    if (!full || !key) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      window.room.api('GET', `/api/users?q=${encodeURIComponent(key)}&limit=50${spaceId ? `&spaceId=${spaceId}` : ''}`)
        .then((r) => { if (alive) setFound({ q: key, users: r.users || [] }); })
        .catch(() => {});
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [q, full, spaceId]);
  const pool = useMemo(() => (found && users && found.q === q.trim() ? [...new Map([...users, ...found.users].map((u) => [u.id, u])).values()] : users), [users, found, q]);
  const { favorites: favRows, others } = useMemo(() => splitFavorites(filterPeople(pool, q), favorites, user.id), [pool, q, favorites, user.id]);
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
  return (
    <div className="pick" onKeyDown={onKeyDown}>
      <div className="search-field"><Icon.Search size={16} /><input autoFocus={autoFocus} value={q} placeholder={placeholder} aria-label={t('nav.people.search')} role="combobox" aria-expanded="true" aria-controls="pick-list" aria-activedescendant={picked != null ? `pick-${picked}` : undefined} onChange={(e) => setQ(e.target.value)} />
        {/* 키 안내: ↑↓ 로 줄을 옮기고 ↵ 로 고름(다이렉트 메시지는 열기) */}
        <span className="pick-keys" aria-hidden="true"><Kbd keys="↑" /><Kbd keys="↓" />{t('nav.people.keyMove')}<Kbd keys="↵" />{t('ui.select')}</span></div>
      {error && !users && <p className="hint">{t('misc.notice.notLoaded')}</p>}
      <ul id="pick-list" ref={listRef} className={`pick-list${compact ? ' compact' : ''}`} role="listbox" aria-multiselectable={mode === 'multi' || undefined} aria-label={t('nav.people.list')} aria-busy={!users && !error}>
        {favRows.length > 0 && <li className="pick-label" role="presentation"><Icon.Star size={11} filled />{t('room.people.favorites')}</li>}
        {favRows.map(row)}
        {favRows.length > 0 && others.length > 0 && <li className="pick-label" role="presentation">{t('nav.people.everyone')}</li>}
        {others.map(row)}
        {!users && !error && <li className="user-empty" role="presentation"><LoadingText text={t('nav.people.loading')} /></li>}
        {users && rows.length === 0 && <li className="user-empty" role="presentation">{q.trim() ? t('nav.people.noMatch', { q: q.trim() }) : t('nav.people.none')}</li>}
      </ul>
    </div>
  );
}
