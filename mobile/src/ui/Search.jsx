// 홈 탭 맨 위 찾기창을 누르면 열리는 찾기 화면(Mac 의 ⌘K 찾기 창과 같은 말): 채널·다이렉트 메시지 이름 찾기와 할 수 있는 일.
// 메시지 내용 찾기는 이 기기가 받아 둔 글만으로는 모자라 Mac 에 물어 찾는 길(원격)로 따로 둡니다. AI에게 묻기 줄은 askAvailable() 이 참일 때만 나와요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, haptic } from './parts.jsx';
import { RoomRow } from './Rooms.jsx';
import { askAvailable, ASK_EXAMPLES } from '@app/lib/askAvailable.js';
import { matchesQuery } from '../../../app/electron/choseong.mjs';
import { roomsInSpace } from './workspace.js';
import './search.css';

const IDLE_MAX = 5; // 입력 전에는 묶음마다 최근 이만큼만

export default function Search({ c }) {
  const [q, setQ] = useState('');
  const input = useRef(null);
  useEffect(() => { const t = setTimeout(() => input.current?.focus(), 320); return () => clearTimeout(t); }, []);
  const query = q.trim();
  const joined = useMemo(() => roomsInSpace(c.rooms, c.space).filter((r) => r.joined && !r.archived), [c.rooms, c.space]);
  const groups = useMemo(() => {
    const list = query ? joined.filter((r) => matchesQuery(r.title, query)) : joined;
    return [
      { id: 'channel', label: '채널', rows: list.filter((r) => !r.dm) },
      { id: 'dm', label: '다이렉트 메시지', rows: list.filter((r) => r.dm) },
    ].map((g) => ({ ...g, rows: query ? g.rows : g.rows.slice(0, IDLE_MAX) })).filter((g) => g.rows.length);
  }, [joined, query]);
  const asks = askAvailable() ? (query ? [query] : ASK_EXAMPLES) : [];
  const acts = [
    { id: 'newRoom', label: '새 채널 만들기', Ic: Icon.Plus, run: () => c.go('groupPick') },
    { id: 'newDm', label: '다이렉트 메시지 보내기', Ic: Icon.Dm, run: () => c.go('dmPick') },
  ].filter((a) => !query || a.label.includes(query));
  return (
    <div className="screen search-screen">
      <header className="ms-bar">
        <label className={`ms-field${query ? ' has' : ''}`}>
          <Icon.Search size={18} />
          <input ref={input} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="무엇이든 묻거나 찾기" aria-label="무엇이든 묻거나 찾기" autoCapitalize="none" autoCorrect="off" />
          {q ? <button type="button" className="search-clear" onClick={() => { setQ(''); input.current?.focus(); }} aria-label="지우기"><Icon.Close size={14} /></button> : null}
        </label>
        <button type="button" className="ms-cancel" onClick={() => { haptic('tap'); c.back(); }}>취소</button>
      </header>
      <div className="scroll list-scroll">
        {asks.length ? (
          <section className="ms-group">
            <h2>{query ? 'AI에게 묻기' : '이렇게 물어볼 수 있어요'}</h2>
            <ul className="ms-actions">{asks.map((text) => <li key={text}><button type="button" className="ms-act"><span className="ms-tile ask" aria-hidden="true"><Icon.Sparkle size={17} /></span><span className="ms-act-text">{query ? `AI에게 묻기 · ‘${text}’` : text}</span><Icon.Right size={16} /></button></li>)}</ul>
          </section>
        ) : null}
        {groups.map((g) => (
          <section key={g.id} className="ms-group">
            <h2>{g.label}</h2>
            <ul className="rows">{g.rows.map((r) => <RoomRow key={r.id} r={r} onOpen={(id) => c.openRoom(id)} />)}</ul>
          </section>
        ))}
        {query && !groups.length ? <p className="sec-empty ms-none">‘{query}’에 맞는 채널이나 다이렉트 메시지가 없어요.</p> : null}
        {acts.length ? (
          <section className="ms-group">
            <h2>할 수 있는 일</h2>
            <ul className="ms-actions">{acts.map((a) => <li key={a.id}><button type="button" className="ms-act" onClick={() => { haptic('tap'); a.run(); }}><span className="ms-tile" aria-hidden="true"><a.Ic size={16} /></span><span className="ms-act-text">{a.label}</span></button></li>)}</ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
