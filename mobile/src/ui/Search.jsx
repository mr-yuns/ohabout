// 아래 막대의 검색을 누르면 첫 화면 위에 덮이는 찾기 화면: 처음엔 최근 검색, 입력하면 채널·다이렉트 메시지 이름과 거르기 칩,
// 그리고 같은 사람의 Mac 에 물어 찾은 메시지 묶음과 "AI에게 묻기" 줄. 폰에는 전체 메시지 색인이 없어 메시지 찾기와 묻기는 모두 켜진 Mac 이 해요(원격 ask.find·ask.start, docs/remote-ai.md).
// Mac 이 꺼져 있으면 채널·사람 이름 찾기만 하고, 무엇을 할 수 없는지 한 줄로 알려요.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Empty, ErrorLine, Icon, LoadingLine, errorText, haptic } from './parts.jsx';
import { RoomRow } from './Rooms.jsx';
import { useMacs } from './AiParts.jsx';
import { bestFirst, contentQuery, matchesQuery, nameNeedle } from '../../../app/electron/choseong.mjs';
import { shortWhen } from '@app/lib/format.js';
import { namesAcross } from '@app/lib/members.js';
import { authorLabelOf } from '@core/botName.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { useBotAliases } from '@app/lib/useBotAliases.js';
import { readBotAliases } from '@core/botAliases.mjs';
import { roomsInSpace } from './workspace.js';
import { sentBy } from './roomSearch.js';
import { askSpaceId, askState } from './ask.js';
import { addRecent, clearRecent, readRecent, removeRecent } from './recentSearch.js';
import { useFadeEdges } from './ChatGroups.jsx';
import { SEARCH_KINDS, SEARCH_PERIODS, filterLabel, filterPayload, periodStart } from '@app/lib/searchFilters.js';
import { TaskRow, recentSoloRows } from './HomeAi.jsx';
import { SlimContext } from './slimRow.jsx';
import { BotRow, svcOn, useSvcList } from './SvcBots.jsx';
import { taskPlace } from './aiState.js';
import { recentRooms, roomWhen } from './navLists.js';
import { Fence } from './Fence.jsx';
import { scrollBehavior } from '@app/lib/scrollBehavior.js';
import { useReread } from '@app/lib/useReread.js';
import './search.css';

const NONE = { on() {}, off() {}, mac: null, macs: [], macGen: 0, picked: null, ask: null }; // 시험처럼 Mac 연결이 없는 곳
const NO_ROOM = { remote: NONE, on() {}, off() {} };
export const MAC_FIND_MAX = 20; // Mac 이 한 번에 주는 메시지 수(app/electron/remoteAi.mjs ASK_FIND_MAX). 이만큼 왔으면 더 있을 수 있어요
const FIND_MS = 300; // 입력을 멈춘 뒤 Mac 에 물어 찾기까지
const SHOWN_HITS = 5;
const SHOWN_TASKS = 3;
const SHOWN_RECENT = 5;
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
  // 상태만 못 받은 것(바쁨)이면 메시지는 그대로 물어봐요
  return { state, status: got, online: !!sid && !off && (!problem || problem === 'busy') };
}

// 메시지 찾기: 켜진 Mac 의 찾기 색인에서(내가 볼 수 있는 방만). 멈춘 뒤에 한 번, 마지막 입력의 결과만 써요. Mac 이 꺼져 있거나 못 받으면 채널·사람 이름 찾기만 보여요.
// 홈의 찾기 화면과 채널·DM 탭의 찾기 화면이 함께 씁니다.
// 폰이 아는 방 목록 기준으로 가입했고 보관하지 않은 방의 글만 남깁니다(나간 방·보관한 방의 글은 뺌).
export const knownHits = (hits, rooms) => { const known = new Set((rooms || []).filter((r) => r.joined && !r.archived).map((r) => r.id)); return (hits || []).filter((h) => known.has(h.roomId)); };

function useMessageHits(c, query, filter = null) {
  const remote = c.room?.remote || NONE;
  const { state, status, online } = useAskState(remote);
  const spaceId = askSpaceId(c.space);
  const [found, setFound] = useState(null); // Mac 이 답을 준 찾기: { key(찾는 말·거르기), list } 또는 { key, problem }
  const again = useReread();
  const key = `${query}|${filterKey(filter)}`;
  const on = (!!query || !!filter) && online && typeof remote.ask?.find === 'function';
  useEffect(() => {
    const reread = again.again.current; // 다시 찾는 동안에는 실패 줄을 그대로 둬요(↻ 만 돎)
    if (!reread) setFound(null);
    if (!on) { again.done(); return undefined; }
    let live = true;
    const timer = setTimeout(() => {
      remote.ask.find(query, spaceId, filter).then((list) => { if (live) setFound({ key, list }); }, (e) => { if (e?.code !== 'bad_op') console.error('[search] messages failed', e?.code || e?.message || e); if (live) setFound({ key, list: [], ...(e?.code === 'bad_op' ? { off: true } : { problem: true }) }); }).finally(() => { if (live) again.done(); });
    }, reread ? 0 : FIND_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [on, key, remote, spaceId, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const got = found?.key === key ? found : null;
  const hits = useMemo(() => knownHits(got?.list, c.rooms), [got, c.rooms]);
  // 메시지 찾기가 어디쯤인지: off(Mac 이 찾지 않음·옛 Mac) · finding(찾는 중) · failed(못 찾음, 그 줄을 누르면 다시) · done
  const phase = !on || got?.off ? 'off' : !got ? 'finding' : got.problem ? 'failed' : 'done';
  return { hits, more: (got?.list?.length || 0) >= MAC_FIND_MAX, state, status, spaceId, phase, retry: again.reread };
}

// 결과 아래의 상태 한 줄(Mac 찾기 창과 같은 말): 찾는 중 · 메시지는 못 찾음(누르면 다시) · 맞는 결과 없음(PH-007, PA2-09).
// Mac 이 찾으면 Mac 이 답을 준 뒤에만 '없음'을 말해요. 메시지를 찾지 않은 때(폰에서 AI 를 끔)는 찾아본 것(채널·다이렉트 메시지)만 없다고 하고, 안내 줄이 있으면 그 줄만 둬요.
export function searchLine({ query, filtered, rows, hits, note, phase }) {
  if (!contentQuery(query) && !filtered) return ''; // 치는 중인 낱자 하나('ㅂ')로는 아무 말도 하지 않아요
  if (phase === 'finding') return 'finding';
  if (phase === 'failed') return 'failed';
  if (hits || (rows && !filtered)) return '';
  return phase === 'done' ? 'none' : !filtered && !note ? 'names' : '';
}

export function MessageHits({ hits, more = false, query, c, onOpen = null }) {
  const { t } = useT();
  const [all, setAll] = useState(false); // 처음 5개, [모두 보기]로 Mac 이 준 결과 전부(Mac 찾기 창처럼 결과를 버리지 않게)
  useEffect(() => { setAll(false); }, [query]);
  const aliasOf = useBotAliases(hits, (id, owners) => readBotAliases((m, p) => c.room.api(m, p), id, owners), { room: c.room });
  if (!hits.length) return null; // 찾는 말 없이 거르기 칩만 골라도 Mac 이 찾은 글을 보여요
  const openHit = (h) => { haptic('tap'); onOpen?.(); c.openRoom(h.roomId, h.threadId ? { threadId: h.threadId, focusId: h.id } : { focusId: h.id }); };
  const shown = all ? hits : hits.slice(0, SHOWN_HITS);
  // 얼굴 색은 방·목록과 같은 프로필 색(다이렉트 메시지 상대·나), 모르면 글쓴이 번호로(Avatar 기본). 예전 Mac 은 번호를 주지 않아 이름으로(점검 PX-019).
  const tones = new Map((c.rooms || []).filter((r) => r.dm?.userId && Number.isInteger(r.dm.tone)).map((r) => [r.dm.userId, r.dm.tone]));
  if (c.user?.id && Number.isInteger(c.user.tone)) tones.set(c.user.id, c.user.tone);
  const toneOfPerson = (h) => (h.authorId ? tones.get(h.authorId) : toneOf(h.authorName));
  return (
    <section className="ms-group">
      <h2>{t(more ? 'mobile.search.hitsMore' : 'mobile.search.hits', { n: hits.length })}</h2>
      <ul className="rows">{shown.map((h) => (
        <li key={`${h.roomId}:${h.id}`}><Fence where="search-hit" id={h.id}>{() => (
          <button type="button" className="room-row ms-hit" onClick={() => openHit(h)}>
            <Avatar id={h.authorId || 0} name={h.authorName} tone={h.authorIsAi ? undefined : toneOfPerson(h)} ai={!!h.authorIsAi} size="lg" />
            <span className="room-main">
              <span className="room-line"><span className="room-name">{authorLabelOf(h, { botAlias: aliasOf(h) }, t)}</span><span className="room-when">{[h.roomTitle, h.createdAt ? shortWhen(h.createdAt) : ''].filter(Boolean).join(' · ')}</span></span>
              <span className="room-line"><span className="room-preview">{marked(plainPreview(h.preview).replace(/\s+/g, ' ').trim(), query)}</span></span>
            </span>
          </button>
        )}</Fence></li>
      ))}</ul>
      {!all && hits.length > SHOWN_HITS ? <button type="button" className="link-btn ms-show-all" onClick={() => { haptic('tap'); setAll(true); }}>{t('mobile.search.showAll', { n: hits.length })}<Icon.Down size={14} /></button> : null}
    </section>
  );
}

/** 최근 검색 묶음(PR-03, U-108) */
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

/** 최근에 연 곳(DP-16): 이 폰에서 연 채널·다이렉트 메시지 다섯 곳. 최근 검색과 같은 한 줄 모양(그림 32 · 이름 · 시각) */
function RecentPlaces({ list, onOpen }) {
  const { t } = useT();
  if (!list.length) return null;
  return (
    <section className="ms-group">
      <h2>{t('mobile.search.recentPlaces')}</h2>
      <ul className="ms-actions">{list.map((r) => (
        <li key={r.id}>
          <button type="button" className="ms-act" onClick={() => { haptic('tap'); onOpen(r.id); }}>
            {r.dm ? <Avatar id={r.dm.userId} name={r.title} tone={r.dm.tone} photoV={r.dm.photoV} size="lg" /> : <span className="ms-hash" aria-hidden="true"><Icon.Hash size={22} /></span>}
            <span className="ms-act-text one">{r.title}</span>
            <span className="room-when">{shortWhen(roomWhen(r))}</span>
          </button>
        </li>
      ))}</ul>
    </section>
  );
}

/** 에이전트 작업 결과(DP-15): 이름이 맞는 내 Mac 의 작업 3개 + [모두 보기]. Mac 의 찾기 창(⌘K)과 같은 묶음 */
function TaskHits({ list, query, onOpen }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  useEffect(() => { setAll(false); }, [query]);
  if (!list.length) return null;
  return (
    <section className="ms-group task-group">
      <h2>{t('mobile.search.tasks')}</h2>
      <ul className="ms-slim"><SlimContext.Provider value>{(all ? list : list.slice(0, SHOWN_TASKS)).map((r) => <TaskRow key={r.key} row={r} onOpen={onOpen} />)}</SlimContext.Provider></ul>
      {!all && list.length > SHOWN_TASKS ? <button type="button" className="link-btn ms-show-all" onClick={() => { haptic('tap'); setAll(true); }}>{t('mobile.search.tasksAll', { n: list.length })}<Icon.Down size={14} /></button> : null}
    </section>
  );
}

// 홈 찾기의 거르기 칩(Mac ⌘K 의 보낸 사람·기간·종류 4개): 고른 칩은 Mac 에 함께 보내 Mac 의 찾기 색인이 걸러요(원격 ask.find filter,
// Mac 이 searchFilter 로 다시 확인). 칩만 골라도 찾아요. 받은 결과는 폰에서도 보낸 사람·기간·봇 답으로 한 번 더 걸러 칩과 어긋나지 않게 해요.
const HOME_KINDS = SEARCH_KINDS;
const filterKey = (f) => (f ? JSON.stringify(f) : '');
export function filterHomeHits(hits, { authorId = 0, period = '', kind = '' } = {}, now = new Date()) {
  const since = periodStart(period, now);
  return (hits || []).filter((h) => (!authorId || sentBy(h, authorId, kind))
    && (!since || new Date(h.createdAt).getTime() >= since)
    && (kind !== 'ai' || !!h.authorIsAi));
}

export default function Search({ c, onClose }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const input = useRef(null);
  useEffect(() => { const timer = setTimeout(() => input.current?.focus(), 320); return () => clearTimeout(timer); }, []);
  // 이 화면이 덮은 목록과 머리는 화면 읽기와 초점에서도 빼요(아래 탭 막대는 그대로 쓸 수 있어요)
  const box = useRef(null);
  useLayoutEffect(() => {
    const under = [...(box.current?.parentNode?.children || [])].filter((el) => el !== box.current && !el.inert);
    for (const el of under) el.inert = true;
    return () => { for (const el of under) el.inert = false; };
  }, []);
  const query = q.trim();
  const [authorId, setAuthorId] = useState(0);
  const [period, setPeriod] = useState('');
  const [kind, setKind] = useState('');
  const filtered = !!(authorId || period || kind);
  const [seen, setSeen] = useState([]); // 받은 결과의 글쓴이: [{ company, members: [{ userId, name }] }]
  // 회사 채널과 그 밖의 글이 섞이면 회사 밖에서 보이는 이름으로(lib/members.js namesAcross)
  const senderNames = useMemo(() => namesAcross(seen), [seen]);
  // 기간은 칩을 고른 때를 기준으로(다시 그릴 때마다 시각이 바뀌어 찾기를 되풀이하지 않게)
  const filter = useMemo(() => filterPayload({ person: authorId ? { id: authorId, name: senderNames.get(authorId) || '' } : null, period, kind }) || null, [authorId, period, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const { hits: found, more, state, status, spaceId, phase, retry } = useMessageHits(c, query, filter);
  const hits = filtered ? filterHomeHits(found, { authorId, period, kind }) : found;
  // 보낸 사람 고르기: 받은 결과의 글쓴이(고른 사람은 결과가 바뀌어도 남겨 둠)
  useEffect(() => {
    const rows = (found || []).filter((h) => h.authorId && h.authorName);
    if (!rows.length) return;
    const company = new Set((c.spaces || []).filter((s) => s.companyPlace === true).map((s) => s.id));
    const place = new Map((c.rooms || []).map((r) => [r.id, r.dm ? r.companyPlace === true : company.has(r.spaceId)]));
    setSeen((list) => {
      const known = new Set(list.map((g) => `${g.company}:${g.members[0].userId}`));
      const add = [];
      for (const h of rows) {
        const at = place.get(h.roomId) === true;
        const key = `${at}:${h.authorId}`;
        if (!known.has(key)) { known.add(key); add.push({ company: at, members: [{ userId: h.authorId, name: h.authorName }] }); }
      }
      return add.length ? [...list, ...add] : list;
    });
  }, [found]); // eslint-disable-line react-hooks/exhaustive-deps
  const senders = [...senderNames].filter(([id]) => id === authorId || (found || []).some((h) => sentBy(h, id, kind)));
  // 거르기 칩은 글을 친 뒤에(B9). 이미 고른 칩이 있으면 지울 수 있게 그대로 둬요
  const showFilters = state === 'on' && (!!query || filtered);
  const [chipRow, chipEdges] = useFadeEdges([showFilters, senders.length]); // 칩 줄이 넘치면 끝을 흐리게(U-108)
  // 고른 칩은 줄 끝에서 잘리지 않게 보이는 곳으로 밀어요(DP-16)
  const showChip = (e) => { const el = e.currentTarget; requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: scrollBehavior() })); };
  const joined = useMemo(() => roomsInSpace(c.rooms, c.space).filter((r) => r.joined && !r.archived), [c.rooms, c.space]);
  // '#점심'은 채널만, '@김하늘'은 다이렉트 메시지만(Mac 의 찾기와 같음). 이름이 똑같은 곳이 맨 위
  const rows = useMemo(() => {
    const { text, only } = nameNeedle(query);
    if (!query) return [];
    return bestFirst(joined.filter((r) => (!only || (only === 'channel') === !r.dm) && (!text || matchesQuery(r.title, text))), text, (r) => r.title);
  }, [joined, query]);
  const tasks = useMemo(() => (query ? recentSoloRows((c.alertTasks || []).filter((r) => matchesQuery(r.name || '', query))) : []), [c.alertTasks, query]);
  const { mac, off, gen } = useMacs(c.room?.remote || NONE);
  const svcList = useSvcList({ room: c.room?.remote ? c.room : NO_ROOM, mac, offline: !mac || off, gen, active: !!query && svcOn(c.room) });
  const botAsk = nameNeedle(query);
  const bots = query && botAsk.only !== 'channel' && svcOn(c.room) ? (svcList.bots || []).filter((b) => matchesQuery(b.name || t('mobile.svc.botFallback'), botAsk.text)) : [];
  const places = useMemo(() => recentRooms(c.recent || [], joined).slice(0, SHOWN_RECENT), [c.recent, joined]);
  // 최근 검색(PR-03): 묻거나 결과를 연 검색어만 남겨요(치는 도중의 글자는 남기지 않음)
  const uid = c.user?.id || c.me?.id || 0;
  const [recent, setRecent] = useState(() => readRecent(uid));
  const remember = () => { if (query) setRecent(addRecent(uid, query)); };
  const ask = (text) => { haptic('tap'); remember(); c.go('ask', { question: text, spaceId, status }); };
  const asks = state === 'on' && query ? [query] : []; // 처음엔 최근 검색만(B9: 예시 질문 두 줄은 뺐어요)
  const agentName = status?.agent?.name || t('home.board.agentFallback');
  // 물어볼 수 없을 때의 안내 한 줄. Mac 에서만 할 수 있는 일이라 단추는 두지 않아요. Mac 이 꺼져 메시지를 뺀 때만 결과 아래에, 나머지는 처음 화면에만 두어요(D-39).
  // Mac 앱을 쓴 적이 없는 사람에게는 꺼졌다고 하지 않아요(ui/macWhy.js 와 같은 구분).
  const note = state === 'macoff' ? (c.room?.remote?.macs?.length ? t('mobile.search.noteMacoff') : '')
    : state === 'noagent' ? t(status?.connected ? 'mobile.search.noteDefault' : 'mobile.search.noteConnect')
      : state === 'check' ? t('mobile.search.noteCheck')
        : state === 'blocked' ? t('mobile.search.noteBlocked') : '';
  const idle = !query && !filtered;
  const noteLine = note && idle === (state !== 'macoff') ? <section className="ms-group"><p className="ms-note"><Icon.Info size={15} /><span>{note}</span></p></section> : null;
  const line = searchLine({ query, filtered, rows: rows.length + tasks.length + bots.length, hits: hits.length, note, phase });
  return (
    <div ref={box} className="search-screen" role="search">
      <header className="ms-bar">
        <label className={`ms-field${query ? ' has' : ''}`}>
          <Icon.Search size={16} />
          <input ref={input} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && query && state === 'on') ask(query); }} placeholder={t('mobile.search.placeholder')} aria-label={t('nav.topBar.placeholder')} autoCapitalize="none" autoCorrect="off" />
          {q ? <button type="button" className="search-clear" onClick={() => { setQ(''); input.current?.focus(); }} aria-label={t('mobile.search.clear')}><Icon.Close size={14} /></button> : null}
        </label>
        <button type="button" className="ms-cancel" data-close onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
      </header>
      <div className="scroll list-scroll">
        {/* 처음 화면은 최근 검색이 맨 위(B9), Mac 안내는 그 아래 한 줄 */}
        {idle ? <RecentSearches uid={uid} recent={recent} setRecent={setRecent} onPick={(text) => { setQ(text); input.current?.focus(); }} /> : null}
        {idle ? <RecentPlaces list={places} onOpen={(id) => c.openRoom(id)} /> : null}
        {idle ? noteLine : null}
        {asks.length ? (
          <section className="ms-group">
            <ul className="ms-actions">{asks.map((text) => <li key={text}><button type="button" className="ms-act" onClick={() => ask(text)}><span className="ms-tile ask" aria-hidden="true"><Icon.Sparkle size={17} /></span><span className="ms-act-text two"><b>{t('nav.search.askQuery', { text })}</b><small>{agentName}</small></span><Icon.Right size={16} /></button></li>)}</ul>
          </section>
        ) : null}
        {showFilters ? (
          <div ref={chipRow} className={`room-find-filters ms-filters${chipEdges}`} role="group" aria-label={t('nav.search.filters')}>
            <select aria-label={t('nav.search.sender')} value={authorId || ''} onChange={(e) => { haptic('select'); setAuthorId(Number(e.target.value) || 0); }}>
              <option value="">{t('nav.search.sender')}</option>
              {senders.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            {SEARCH_PERIODS.map((p) => <button type="button" key={p.id} aria-pressed={period === p.id} onClick={(e) => { haptic('select'); showChip(e); setPeriod(period === p.id ? '' : p.id); }}>{p.label}</button>)}
            {HOME_KINDS.map((k) => <button type="button" key={k.id} aria-pressed={kind === k.id} onClick={(e) => { haptic('select'); showChip(e); setKind(kind === k.id ? '' : k.id); }}>{k.label}</button>)}
          </div>
        ) : null}
        {query && rows.length && !filtered ? (
          <section className="ms-group">
            <h2>{t('misc.work.kindChat')}</h2>
            <ul className="ms-slim"><SlimContext.Provider value>{rows.map((r) => <RoomRow key={r.id} r={r} onOpen={(id, at) => { remember(); c.openRoom(id, at); }} />)}</SlimContext.Provider></ul>
          </section>
        ) : null}
        {!filtered ? <TaskHits list={tasks} query={query} onOpen={(r) => { remember(); c.go(...taskPlace(r)); }} /> : null}
        {bots.length && !filtered ? (
          <section className="ms-group">
            <h2>{t('nav.lists.svcbot')}</h2>
            <ul className="ms-slim">{bots.map((b) => <BotRow key={b.id} bot={b} asks={[]} still={!mac || off} now={Date.now()} onOpen={() => { remember(); c.go('svcBot.chat', { botId: b.id, name: b.name }); }} />)}</ul>
          </section>
        ) : null}
        <MessageHits hits={hits} more={more} query={query} c={c} onOpen={remember} />
        {line === 'failed' ? <ErrorLine className="ms-line" text={t('nav.search.failed')} onRetry={retry} /> : null}
        {line === 'finding' ? <p className="sec-empty ms-line loading-line" role="status"><LoadingLine active text={t('nav.search.searching')} /></p> : null}
        {line === 'names' ? <div role="status"><Empty icon="Search" title={t('mobile.search.noPlaces', { q: query })} /></div> : null}
        {line === 'none' ? <div role="status"><Empty icon="Search" title={t('nav.search.noResult', { q: [query, filterLabel({ person: authorId ? { name: senderNames.get(authorId) } : null, period, kind })].filter(Boolean).join(' · ') })} /></div> : null}
        {idle ? null : noteLine}
      </div>
    </div>
  );
}
