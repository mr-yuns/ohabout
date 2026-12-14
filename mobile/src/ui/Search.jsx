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
import { useT } from '@app/lib/i18n.jsx';
import { roomsInSpace } from './workspace.js';
import { askExamples, askSpaceId, askState } from './ask.js';
import { addRecent, clearRecent, readRecent, removeRecent } from './recentSearch.js';
import { useFadeEdges } from './ChatGroups.jsx';
import { SEARCH_KINDS, SEARCH_PERIODS, filterLabel, filterPayload, periodStart } from '@app/lib/searchFilters.js';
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

function useMessageHits(c, query, filter = null) {
  const remote = c.room?.remote || NONE;
  const { state, status, online } = useAskState(remote);
  const spaceId = askSpaceId(c.space);
  const [hits, setHits] = useState([]);
  const rooms = c.rooms;
  useEffect(() => {
    setHits([]);
    if ((!query && !filter) || !online || state === 'update' || typeof remote.ask?.find !== 'function') return undefined;
    let live = true;
    const timer = setTimeout(() => { remote.ask.find(query, spaceId, filter).then((list) => { if (live) setHits(knownHits(list, rooms)); }, () => {}); }, FIND_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [query, online, state, remote, spaceId, rooms, filterKey(filter)]); // eslint-disable-line react-hooks/exhaustive-deps
  return { hits, state, status, spaceId };
}

export function MessageHits({ hits, query, c, onOpen = null }) {
  const { t } = useT();
  const [all, setAll] = useState(false); // 처음 5개, [모두 보기]로 Mac 이 준 결과 전부(Mac 찾기 창처럼 결과를 버리지 않게)
  useEffect(() => { setAll(false); }, [query]);
  if (!hits.length) return null; // 찾는 말 없이 거르기 칩만 골라도 Mac 이 찾은 글을 보여요
  const openHit = (h) => { haptic('tap'); onOpen?.(); c.openRoom(h.roomId, h.threadId ? { threadId: h.threadId, focusId: h.id } : { focusId: h.id }); };
  const shown = all ? hits : hits.slice(0, SHOWN_HITS);
  // 얼굴 색은 방·목록과 같은 프로필 색(다이렉트 메시지 상대·나), 모르면 글쓴이 번호로(Avatar 기본). 예전 Mac 은 번호를 주지 않아 이름으로(점검 PX-019).
  const tones = new Map((c.rooms || []).filter((r) => r.dm?.userId && Number.isInteger(r.dm.tone)).map((r) => [r.dm.userId, r.dm.tone]));
  if (c.user?.id && Number.isInteger(c.user.tone)) tones.set(c.user.id, c.user.tone);
  const toneOfPerson = (h) => (h.authorId ? tones.get(h.authorId) : toneOf(h.authorName));
  return (
    <section className="ms-group">
      <h2>{t('mobile.search.hits', { n: hits.length })}</h2>
      <ul className="rows">{shown.map((h) => (
        <li key={`${h.roomId}:${h.id}`}>
          <button type="button" className="room-row ms-hit" onClick={() => openHit(h)}>
            <Avatar id={h.authorId || 0} name={h.authorName} tone={h.authorIsAi ? undefined : toneOfPerson(h)} ai={!!h.authorIsAi} size="md" />
            <span className="room-main">
              <span className="room-line"><span className="room-name">{h.authorName}</span><span className="room-when">{[h.roomTitle, h.createdAt ? shortWhen(h.createdAt) : ''].filter(Boolean).join(' · ')}</span></span>
              <span className="room-line"><span className="room-preview">{marked(String(h.preview || '').replace(/\s+/g, ' ').trim(), query)}</span></span>
            </span>
          </button>
        </li>
      ))}</ul>
      {!all && hits.length > SHOWN_HITS ? <button type="button" className="link-btn ms-show-all" onClick={() => { haptic('tap'); setAll(true); }}>{t('mobile.search.showAll', { n: hits.length })}<Icon.Down size={14} /></button> : null}
    </section>
  );
}

/** 최근 검색 묶음(PR-03): 홈 찾기와 채널·DM 찾기가 같은 칸을 써요(U-108) */
function RecentSearches({ uid, recent, setRecent, onPick }) {
  const { t } = useT();
  if (!recent.length) return null;
  return (
    <section className="ms-group ms-recent">
      <h2><span>{t('mobile.search.recent')}</span><button type="button" className="link-btn ms-recent-clear" onClick={() => { haptic('tap'); setRecent(clearRecent(uid)); }}>{t('mobile.search.recentClear')}</button></h2>
      <ul className="ms-actions">{recent.map((text) => (
        <li key={text} className="ms-recent-row">
          <button type="button" className="ms-act" onClick={() => { haptic('tap'); onPick(text); }}><span className="ms-tile" aria-hidden="true"><Icon.Clock size={16} /></span><span className="ms-act-text">{text}</span></button>
          <button type="button" className="ms-recent-x icon-btn" aria-label={t('mobile.search.recentRemove', { q: text })} onClick={() => { haptic('tap'); setRecent(removeRecent(uid, text)); }}><Icon.Close size={14} /></button>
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
  const { t } = useT();
  const [q, setQ] = useState('');
  const input = useRef(null);
  useEffect(() => { const timer = setTimeout(() => input.current?.focus(), 320); return () => clearTimeout(timer); }, []);
  const query = q.trim();
  const rows = useMemo(() => (query ? byRecent(joined.filter((r) => matchesQuery(r.title, query))) : []), [joined, query]);
  const { hits } = useMessageHits(c, query);
  // 빈 화면 = 최근 찾은 것(홈 찾기와 같은 칸, U-108). 결과를 연 검색어만 남겨요.
  const uid = c.user?.id || c.me?.id || 0;
  const [recent, setRecent] = useState(() => readRecent(uid));
  const remember = () => { if (query) setRecent(addRecent(uid, query)); };
  return (
    <div className="search-screen" role="search">
      <header className="ms-bar">
        <label className={`ms-field${query ? ' has' : ''}`}>
          <Icon.Search size={16} />
          <input ref={input} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoCapitalize="none" autoCorrect="off" />
          {q ? <button type="button" className="search-clear" onClick={() => { setQ(''); input.current?.focus(); }} aria-label={t('mobile.search.clear')}><Icon.Close size={14} /></button> : null}
        </label>
        <button type="button" className="ms-cancel" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
      </header>
      <div className="scroll list-scroll">
        {!query ? <RecentSearches uid={uid} recent={recent} setRecent={setRecent} onPick={(text) => { setQ(text); input.current?.focus(); }} /> : null}
        {query && rows.length ? (
          <section className="ms-group">
            <h2>{noun}</h2>
            <ul className="rows">{rows.map((r) => <RoomRow key={r.id} r={{ ...r, unread: 0, mentions: 0 }} onOpen={(id) => { remember(); c.openRoom(id); }} />)}</ul>
          </section>
        ) : null}
        <MessageHits hits={hits} query={query} c={c} onOpen={remember} />
        {query && !rows.length && !hits.length ? <p className="sec-empty">{none(query)}</p> : null}
      </div>
    </div>
  );
}

// 홈 찾기의 거르기 칩(Mac ⌘K 의 보낸 사람·기간·종류 4개): 고른 칩은 Mac 에 함께 보내 Mac 의 찾기 색인이 걸러요(원격 ask.find filter,
// Mac 이 searchFilter 로 다시 확인). 칩만 골라도 찾아요. 받은 결과는 폰에서도 보낸 사람·기간·봇 답으로 한 번 더 걸러 칩과 어긋나지 않게 해요.
const HOME_KINDS = SEARCH_KINDS;
const filterKey = (f) => (f ? JSON.stringify(f) : '');
export function filterHomeHits(hits, { authorId = 0, period = '', kind = '' } = {}, now = new Date()) {
  const since = periodStart(period, now);
  return (hits || []).filter((h) => (!authorId || h.authorId === authorId)
    && (!since || new Date(h.createdAt).getTime() >= since)
    && (kind !== 'ai' || !!h.authorIsAi));
}

export default function Search({ c, onClose, onTab }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const input = useRef(null);
  useEffect(() => { const timer = setTimeout(() => input.current?.focus(), 320); return () => clearTimeout(timer); }, []);
  const query = q.trim();
  const [authorId, setAuthorId] = useState(0);
  const [period, setPeriod] = useState('');
  const [kind, setKind] = useState('');
  const filtered = !!(authorId || period || kind);
  const [senderNames, setSenderNames] = useState(() => new Map());
  // 기간은 칩을 고른 때를 기준으로(다시 그릴 때마다 시각이 바뀌어 찾기를 되풀이하지 않게)
  const filter = useMemo(() => filterPayload({ person: authorId ? { id: authorId, name: senderNames.get(authorId) || '' } : null, period, kind }) || null, [authorId, period, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const { hits: found, state, status, spaceId } = useMessageHits(c, query, filter);
  const hits = filtered ? filterHomeHits(found, { authorId, period, kind }) : found;
  // 보낸 사람 고르기: 받은 결과의 글쓴이(고른 사람은 결과가 바뀌어도 남겨 둠)
  useEffect(() => {
    const add = (found || []).filter((h) => h.authorId && h.authorName && !senderNames.has(h.authorId));
    if (add.length) setSenderNames((m) => { const next = new Map(m); for (const h of add) next.set(h.authorId, h.authorName); return next; });
  }, [found]); // eslint-disable-line react-hooks/exhaustive-deps
  const senders = [...senderNames].filter(([id]) => id === authorId || (found || []).some((h) => h.authorId === id));
  // Mac ⌘K 처럼 Mac 에 찾을 수 있으면 칩을 늘 보여요(찾는 말 없이 칩만 골라도 찾음)
  const showFilters = state === 'on';
  const [chipRow, chipEdges] = useFadeEdges([showFilters, senders.length]); // 칩 줄이 넘치면 끝을 흐리게(U-108)
  const joined = useMemo(() => roomsInSpace(c.rooms, c.space).filter((r) => r.joined && !r.archived), [c.rooms, c.space]);
  const rows = useMemo(() => (query ? joined.filter((r) => matchesQuery(r.title, query)) : []), [joined, query]);
  // 최근 검색(PR-03): 묻거나 결과를 연 검색어만 남겨요(치는 도중의 글자는 남기지 않음)
  const uid = c.user?.id || c.me?.id || 0;
  const [recent, setRecent] = useState(() => readRecent(uid));
  const remember = () => { if (query) setRecent(addRecent(uid, query)); };
  const ask = (text) => { haptic('tap'); remember(); c.go('ask', { question: text, spaceId, status }); };
  const asks = state === 'on' ? (query ? [query] : filtered ? [] : askExamples(t)) : [];
  const agentName = status?.agent?.name || t('home.board.agentFallback');
  const note = state === 'macoff' ? t('mobile.search.noteMacoff')
    : state === 'noagent' ? t('nav.search.noAgent')
      : state === 'check' ? t('mobile.search.noteCheck')
        : state === 'blocked' ? (status?.reason || t('mobile.search.noteBlocked'))
          : state === 'update' ? t('mobile.search.noteUpdate') : '';
  const acts = [
    { id: 'newRoom', label: t('nav.search.act.newRoom'), Ic: Icon.Plus, run: () => c.go('groupPick') },
    { id: 'newTask', label: t('nav.search.act.newTask'), Ic: Icon.Bot, run: () => { newTaskAsk.pending = true; newTaskAsk.at = Date.now(); onTab('ai'); } },
  ];
  return (
    <div className="search-screen" role="search">
      <header className="ms-bar">
        <label className={`ms-field${query ? ' has' : ''}`}>
          <Icon.Search size={16} />
          <input ref={input} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && query && state === 'on') ask(query); }} placeholder={t('mobile.search.placeholder')} aria-label={t('nav.topBar.placeholder')} autoCapitalize="none" autoCorrect="off" />
          {q ? <button type="button" className="search-clear" onClick={() => { setQ(''); input.current?.focus(); }} aria-label={t('mobile.search.clear')}><Icon.Close size={14} /></button> : null}
        </label>
        <button type="button" className="ms-cancel" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
      </header>
      <div className="scroll list-scroll">
        {note ? (
          <section className="ms-group">
            <p className="ms-note"><Icon.Info size={15} /><span>{note}</span></p>
            {state === 'noagent' ? <div className="ms-note-act"><button type="button" className="btn" onClick={() => c.toast(t('mobile.search.toastConnect'), 'info')}>{t('nav.search.connectAgent')}</button></div> : null}
            {state === 'check' ? <div className="ms-note-act"><button type="button" className="btn" onClick={() => c.toast(t('mobile.search.toastCheck', { name: agentName }), 'info')}>{t('mobile.search.checkHow')}</button></div> : null}
            {state === 'blocked' ? <div className="ms-note-act"><button type="button" className="btn" onClick={() => c.toast(t('mobile.search.toastChange'), 'info')}>{t('nav.search.changeAgent')}</button></div> : null}
          </section>
        ) : null}
        {!query && !filtered ? <RecentSearches uid={uid} recent={recent} setRecent={setRecent} onPick={(text) => { setQ(text); input.current?.focus(); }} /> : null}
        {asks.length ? (
          <section className="ms-group">
            <h2>{query ? '' : t('mobile.search.examplesTitle')}</h2>
            <ul className="ms-actions">{asks.map((text) => <li key={text}><button type="button" className="ms-act" onClick={() => ask(text)}><span className="ms-tile ask" aria-hidden="true"><Icon.Sparkle size={17} /></span><span className="ms-act-text">{query ? t('nav.search.askQuery', { text }) : text}</span><Icon.Right size={16} /></button></li>)}</ul>
            <p className="ms-cap">{t('nav.search.answersHere', { name: agentName })}</p>
          </section>
        ) : null}
        {showFilters ? (
          <div ref={chipRow} className={`room-find-filters ms-filters${chipEdges}`} role="group" aria-label={t('nav.search.filters')}>
            <select aria-label={t('nav.search.sender')} value={authorId || ''} onChange={(e) => { haptic('select'); setAuthorId(Number(e.target.value) || 0); }}>
              <option value="">{t('nav.search.sender')}</option>
              {senders.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            {SEARCH_PERIODS.map((p) => <button type="button" key={p.id} aria-pressed={period === p.id} onClick={() => { haptic('select'); setPeriod(period === p.id ? '' : p.id); }}>{p.label}</button>)}
            {HOME_KINDS.map((k) => <button type="button" key={k.id} aria-pressed={kind === k.id} onClick={() => { haptic('select'); setKind(kind === k.id ? '' : k.id); }}>{k.label}</button>)}
          </div>
        ) : null}
        {query && rows.length && !filtered ? (
          <section className="ms-group">
            <h2>{t('misc.work.kindChat')}</h2>
            <ul className="rows">{rows.map((r) => <RoomRow key={r.id} r={r} plain onOpen={(id) => { remember(); c.openRoom(id); }} />)}</ul>
          </section>
        ) : null}
        <MessageHits hits={hits} query={query} c={c} onOpen={remember} />
        {filtered && !hits.length ? <p className="sec-empty" role="status">{t('nav.search.noResult', { q: [query, filterLabel({ person: authorId ? { name: senderNames.get(authorId) } : null, period, kind })].filter(Boolean).join(' · ') })}</p> : null}
        {query && !filtered ? (
          <section className="ms-group">
            <h2>{t('nav.search.actions')}</h2>
            <ul className="ms-actions">{acts.map((a) => <li key={a.id}><button type="button" className="ms-act" onClick={() => { haptic('tap'); a.run(); }}><a.Ic size={17} /><span className="ms-act-text">{a.label}</span></button></li>)}</ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
