// 홈 탭 맨 위 찾기창을 누르면 홈 위에 덮이는 찾기 화면(아래 탭 막대는 그대로): 입력하면 채널·다이렉트 메시지 이름과 할 수 있는 일.
// 입력 전에는 AI에게 물어볼 말(askAvailable() 이 참일 때만)만 나와요. 메시지 내용 찾기는 Mac 에 물어 찾는 길(원격)로 따로 둡니다.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, haptic } from './parts.jsx';
import { RoomRow } from './Rooms.jsx';
import { askAvailable } from '@app/lib/askAvailable.js';
import { matchesQuery } from '../../../app/electron/choseong.mjs';
import { roomsInSpace } from './workspace.js';
import './search.css';

// 입력 전 물어볼 말(폰 문장)
const ASK_EXAMPLES = ['이번 주 배포 일정 알려줘', '어제 디자인 고도화 결정만 요약해줘'];

export default function Search({ c, onClose, onTab }) {
  const [q, setQ] = useState('');
  const input = useRef(null);
  useEffect(() => { const t = setTimeout(() => input.current?.focus(), 320); return () => clearTimeout(t); }, []);
  const query = q.trim();
  const joined = useMemo(() => roomsInSpace(c.rooms, c.space).filter((r) => r.joined && !r.archived), [c.rooms, c.space]);
  const rows = useMemo(() => (query ? joined.filter((r) => matchesQuery(r.title, query)) : []), [joined, query]);
  const asks = askAvailable() ? (query ? [query] : ASK_EXAMPLES) : [];
  const acts = [
    { id: 'newRoom', label: '새 채널 만들기', Ic: Icon.Plus, run: () => c.go('groupPick') },
    { id: 'newTask', label: '작업 맡기기', Ic: Icon.Bot, run: () => onTab('ai') },
  ];
  return (
    <div className="search-screen" role="search">
      <header className="ms-bar">
        <label className={`ms-field${query ? ' has' : ''}`}>
          <Icon.Search size={16} />
          <input ref={input} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="무엇이든 묻거나 찾기" aria-label="무엇이든 묻거나 찾기" autoCapitalize="none" autoCorrect="off" />
          {q ? <button type="button" className="search-clear" onClick={() => { setQ(''); input.current?.focus(); }} aria-label="지우기"><Icon.Close size={14} /></button> : null}
        </label>
        <button type="button" className="ms-cancel" onClick={() => { haptic('tap'); onClose(); }}>취소</button>
      </header>
      <div className="scroll list-scroll">
        {asks.length ? (
          <section className="ms-group">
            <h2>{query ? '' : '이렇게 물어볼 수 있어요'}</h2>
            <ul className="ms-actions">{asks.map((text) => <li key={text}><button type="button" className="ms-act"><span className="ms-tile ask" aria-hidden="true"><Icon.Sparkle size={17} /></span><span className="ms-act-text">{query ? `AI에게 묻기 · ‘${text}’` : text}</span><Icon.Right size={16} /></button></li>)}</ul>
          </section>
        ) : null}
        {query && rows.length ? (
          <section className="ms-group">
            <h2>채널·다이렉트 메시지</h2>
            <ul className="rows">{rows.map((r) => <RoomRow key={r.id} r={r} plain onOpen={(id) => c.openRoom(id)} />)}</ul>
          </section>
        ) : null}
        {query ? (
          <section className="ms-group">
            <h2>할 수 있는 일</h2>
            <ul className="ms-actions">{acts.map((a) => <li key={a.id}><button type="button" className="ms-act" onClick={() => { haptic('tap'); a.run(); }}><a.Ic size={17} /><span className="ms-act-text">{a.label}</span></button></li>)}</ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
