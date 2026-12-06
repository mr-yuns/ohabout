// 홈 탭 맨 위 찾기창을 누르면 홈 위에 덮이는 찾기 화면(아래 탭 막대는 그대로): 입력하면 채널·다이렉트 메시지 이름과 할 수 있는 일,
// 그리고 같은 사람의 Mac 에 물어 찾은 메시지 묶음과 "AI에게 묻기" 줄. 폰에는 전체 메시지 색인이 없어 메시지 찾기와 묻기는 모두 켜진 Mac 이 해요(원격 ask.find·ask.start, docs/remote-ai.md).
// Mac 이 꺼져 있으면 채널·사람 이름 찾기만 하고 "Mac이 켜져 있을 때 AI에게 물어볼 수 있어요" 안내를 보여요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Icon, haptic } from './parts.jsx';
import { RoomRow, byRecent } from './Rooms.jsx';
import { useMacs } from './AiParts.jsx';
import { newTaskAsk } from './HomeAi.jsx';
import { matchesQuery } from '../../../app/electron/choseong.mjs';
import { shortWhen } from '@app/lib/format.js';
import { roomsInSpace } from './workspace.js';
import { ASK_EXAMPLES, askSpaceId, askState } from './ask.js';
import './search.css';

const NONE = { on() {}, off() {}, mac: null, macs: [], macGen: 0, picked: null, ask: null }; // 시험처럼 Mac 연결이 없는 곳
const FIND_MS = 300; // 입력을 멈춘 뒤 Mac 에 물어 찾기까지
const SHOWN_HITS = 5;
const seen = new Map(); // Mac 세션 → 마지막으로 받은 상태(화면을 다시 열 때 깜빡이지 않게)

// 작성자 얼굴 색: 번호를 받지 않으므로 이름으로 정한 고정 색
const toneOf = (name) => [...String(name || '')].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 6;

// 찾는 말을 미리보기에서 표시(<mark>)
function marked(text, query) {
  const q = query.trim();
  if (!q) return text;
  const parts = String(text).split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'g'));
  return parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
}

// 묻기 줄의 상태: 켜진 Mac 의 ask.status 로 정해요(Mac 이 꺼져 있으면 응답이 없어 macoff)
function useAskState(remote) {
  const { mac, off, gen } = useMacs(remote);
  const sid = mac?.sid || '';
  const [got, setGot] = useState(() => seen.get(sid) || null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    setProblem('');
    setGot(seen.get(sid) || null);
    if (!sid || off || typeof remote.ask?.status !== 'function') return undefined;
    let live = true;
    remote.ask.status().then((s) => { if (!live) return; seen.set(sid, s); setGot(s); }, (e) => { if (live) setProblem(String(e?.code || 'failed')); });
    return () => { live = false; };
  }, [remote, sid, off, gen]);
  const state = off ? 'hidden' : askState({ mac: sid ? mac : null, status: got, problem });
  return { state, status: got, online: !!sid && !off && !problem };
}

// 메시지 찾기: 켜진 Mac 의 찾기 색인에서(내가 볼 수 있는 방만). 멈춘 뒤에 한 번, 마지막 입력의 결과만 써요. Mac 이 꺼져 있거나 못 받으면 채널·사람 이름 찾기만 보여요.
// 홈의 찾기 화면과 채널·DM 탭의 찾기 화면이 함께 씁니다.
// 폰이 아는 방 목록 기준으로 가입했고 보관하지 않은 방의 글만 남깁니다(나간 방·보관한 방의 글은 뺌).
export const knownHits = (hits, rooms) => { const known = new Set((rooms || []).filter((r) => r.joined && !r.archived).map((r) => r.id)); return (hits || []).filter((h) => known.has(h.roomId)); };

function useMessageHits(c, query) {
  const remote = c.room?.remote || NONE;
  const { state, status, online } = useAskState(remote);
  const spaceId = askSpaceId(c.space);
  const [hits, setHits] = useState([]);
  const rooms = c.rooms;
  useEffect(() => {
    setHits([]);
    if (!query || !online || state === 'update' || typeof remote.ask?.find !== 'function') return undefined;
    let live = true;
    const t = setTimeout(() => { remote.ask.find(query, spaceId).then((list) => { if (live) setHits(knownHits(list, rooms)); }, () => {}); }, FIND_MS);
    return () => { live = false; clearTimeout(t); };
  }, [query, online, state, remote, spaceId, rooms]);
  return { hits, state, status, spaceId };
}

function MessageHits({ hits, query, c }) {
  if (!query || !hits.length) return null;
  const openHit = (h) => { haptic('tap'); c.openRoom(h.roomId, h.threadId ? { threadId: h.threadId, focusId: h.id } : { focusId: h.id }); };
  const shown = hits.slice(0, SHOWN_HITS);
  return (
    <section className="ms-group">
      <h2>메시지 {hits.length > SHOWN_HITS ? `${SHOWN_HITS}개 이상` : `${shown.length}개`}</h2>
      <ul className="rows">{shown.map((h) => (
        <li key={`${h.roomId}:${h.id}`}>
          <button type="button" className="room-row ms-hit" onClick={() => openHit(h)}>
            <Avatar id={0} name={h.authorName} tone={toneOf(h.authorName)} size="md" />
            <span className="room-main">
              <span className="room-line"><span className="room-name">{h.authorName}</span><span className="room-when">{h.roomTitle}</span></span>
              <span className="room-line"><span className="room-preview">{marked(h.preview, query)}</span></span>
              <span className="sr-only">{shortWhen(h.createdAt)}</span>
            </span>
          </button>
        </li>
      ))}</ul>
    </section>
  );
}

/**
 * 채널·DM 탭의 찾기 화면: 목록의 찾기 칸을 누르면 큰 제목·칩이 접히고 칸이 맨 위로 올라가 [취소]가 생겨요.
 * 결과는 그 탭 종류의 이름("채널") 묶음과 "메시지 n개" 묶음(Mac 에 물어 찾기, 켜진 Mac 이 없으면 이름만).
 */
export function ChatFind({ c, joined, placeholder, noun, none, onClose }) {
  const [q, setQ] = useState('');
  const input = useRef(null);
  useEffect(() => { const t = setTimeout(() => input.current?.focus(), 320); return () => clearTimeout(t); }, []);
  const query = q.trim();
  const rows = useMemo(() => (query ? byRecent(joined.filter((r) => matchesQuery(r.title, query))) : []), [joined, query]);
  const { hits } = useMessageHits(c, query);
  return (
    <div className="search-screen" role="search">
      <header className="ms-bar">
        <label className={`ms-field${query ? ' has' : ''}`}>
          <Icon.Search size={16} />
          <input ref={input} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoCapitalize="none" autoCorrect="off" />
          {q ? <button type="button" className="search-clear" onClick={() => { setQ(''); input.current?.focus(); }} aria-label="지우기"><Icon.Close size={14} /></button> : null}
        </label>
        <button type="button" className="ms-cancel" onClick={() => { haptic('tap'); onClose(); }}>취소</button>
      </header>
      <div className="scroll list-scroll">
        {query && rows.length ? (
          <section className="ms-group">
            <h2>{noun}</h2>
            <ul className="rows">{rows.map((r) => <RoomRow key={r.id} r={{ ...r, unread: 0, mentions: 0 }} onOpen={(id) => c.openRoom(id)} />)}</ul>
          </section>
        ) : null}
        <MessageHits hits={hits} query={query} c={c} />
        {query && !rows.length && !hits.length ? <p className="sec-empty">{none(query)}</p> : null}
      </div>
    </div>
  );
}

export default function Search({ c, onClose, onTab }) {
  const [q, setQ] = useState('');
  const input = useRef(null);
  useEffect(() => { const t = setTimeout(() => input.current?.focus(), 320); return () => clearTimeout(t); }, []);
  const query = q.trim();
  const { hits, state, status, spaceId } = useMessageHits(c, query);
  const joined = useMemo(() => roomsInSpace(c.rooms, c.space).filter((r) => r.joined && !r.archived), [c.rooms, c.space]);
  const rows = useMemo(() => (query ? joined.filter((r) => matchesQuery(r.title, query)) : []), [joined, query]);
  const ask = (text) => { haptic('tap'); c.go('ask', { question: text, spaceId, status }); };
  const asks = state === 'on' ? (query ? [query] : ASK_EXAMPLES) : [];
  const note = state === 'macoff' ? 'Mac이 켜져 있을 때 AI에게 물어볼 수 있어요'
    : state === 'noagent' ? '에이전트를 연결하면 AI에게 물어볼 수 있어요'
      : state === 'check' ? 'Mac에서 안전 실행 확인을 마치면 AI에게 물어볼 수 있어요'
        : state === 'blocked' ? (status?.reason || 'Mac의 기본 에이전트로는 AI에게 물어볼 수 없어요')
          : state === 'update' ? 'Mac 앱을 업데이트하면 AI에게 물어볼 수 있어요' : '';
  const acts = [
    { id: 'newRoom', label: '새 채널 만들기', Ic: Icon.Plus, run: () => c.go('groupPick') },
    { id: 'newTask', label: '작업 맡기기', Ic: Icon.Bot, run: () => { newTaskAsk.pending = true; newTaskAsk.at = Date.now(); onTab('ai'); } },
  ];
  return (
    <div className="search-screen" role="search">
      <header className="ms-bar">
        <label className={`ms-field${query ? ' has' : ''}`}>
          <Icon.Search size={16} />
          <input ref={input} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && query && state === 'on') ask(query); }} placeholder="무엇이든 묻거나 찾기" aria-label="무엇이든 묻거나 찾기" autoCapitalize="none" autoCorrect="off" />
          {q ? <button type="button" className="search-clear" onClick={() => { setQ(''); input.current?.focus(); }} aria-label="지우기"><Icon.Close size={14} /></button> : null}
        </label>
        <button type="button" className="ms-cancel" onClick={() => { haptic('tap'); onClose(); }}>취소</button>
      </header>
      <div className="scroll list-scroll">
        {note ? (
          <section className="ms-group">
            <p className="ms-note"><Icon.Info size={15} /><span>{note}</span></p>
            {state === 'noagent' ? <div className="ms-note-act"><button type="button" className="btn" onClick={() => c.toast('Mac 앱의 설정 › 에이전트 연결에서 연결해 주세요', 'info')}>에이전트 연결</button></div> : null}
            {state === 'check' ? <div className="ms-note-act"><button type="button" className="btn" onClick={() => c.toast(`Mac 앱의 설정 › 봇 › 안전 실행 상태에서 ${status?.agent?.name || '에이전트'}를 확인해 주세요`, 'info')}>확인 방법</button></div> : null}
            {state === 'blocked' ? <div className="ms-note-act"><button type="button" className="btn" onClick={() => c.toast('Mac 앱의 설정에서 기본 에이전트를 바꿔 주세요', 'info')}>기본 에이전트 바꾸기</button></div> : null}
          </section>
        ) : null}
        {asks.length ? (
          <section className="ms-group">
            <h2>{query ? '' : '이렇게 물어볼 수 있어요'}</h2>
            <ul className="ms-actions">{asks.map((text) => <li key={text}><button type="button" className="ms-act" onClick={() => ask(text)}><span className="ms-tile ask" aria-hidden="true"><Icon.Sparkle size={17} /></span><span className="ms-act-text">{query ? `AI에게 묻기 · ‘${text}’` : text}</span><Icon.Right size={16} /></button></li>)}</ul>
            <p className="ms-cap">{status?.agent?.name || '에이전트'}가 이 Mac에서 답해요</p>
          </section>
        ) : null}
        {query && rows.length ? (
          <section className="ms-group">
            <h2>채널·다이렉트 메시지</h2>
            <ul className="rows">{rows.map((r) => <RoomRow key={r.id} r={r} plain onOpen={(id) => c.openRoom(id)} />)}</ul>
          </section>
        ) : null}
        <MessageHits hits={hits} query={query} c={c} />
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
