import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { shortWhen } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { filterRoomHits, findRoomMessageBatch, refreshRoomSearchHit, sentBy } from './roomSearch.js';
import { useBotAliases } from '@app/lib/useBotAliases.js';
import { readBotAliases } from '@core/botAliases.mjs';
import { SEARCH_KINDS, SEARCH_PERIODS, filterLabel, periodStart } from '@app/lib/searchFilters.js';
import { contentQuery as usable } from '../../../app/electron/choseong.mjs'; // 검색어는 한 글자부터(Mac 찾기 창과 같음)
import './search.css';
import { Empty, ErrorLine, Icon, LoadingLine, errorText, haptic, usePull } from './parts.jsx';
import { useFadeEdges } from './ChatGroups.jsx';
import { keyboardFollows } from './keyboard.js';

const inaccessible = (error) => [401, 403, 404].includes(error?.status)
  || ['not_member', 'private_room', 'session_changed'].includes(error?.code);

// 찾은 글자 강조(Mac 과 같은 --found-bg): 검색어를 대소문자 구분 없이 <mark> 로
// '@김하늘' 이 '@' 뒤에서 줄이 바뀌지 않게 '@' 와 이름 사이에 줄 안 바꿈 표시(U+2060)를 넣어요. 찾기 맞춤은 원문으로 하고 보이는 조각에만(r5)
const glueAt = (part) => part.replace(/@(?=\S)/g, '@\u2060');
export function markHits(text, query) {
  const q = String(query || '').trim();
  const s = String(text ?? '');
  if (!q) return glueAt(s);
  const out = [];
  const low = s.toLowerCase(); const ql = q.toLowerCase();
  let at = 0;
  for (let i = low.indexOf(ql); i >= 0; i = low.indexOf(ql, at)) {
    if (i > at) out.push(glueAt(s.slice(at, i)));
    out.push(<mark key={i} className="found">{glueAt(s.slice(i, i + q.length))}</mark>);
    at = i + q.length;
  }
  if (at < s.length) out.push(glueAt(s.slice(at)));
  return out;
}

// 방 안 검색(글라스 시안 제안 승인): 아래 시트 대신 방 위를 덮는 위쪽 검색 칸(전체 검색과 같은 모양) + [취소].
// 칸 안에 이 방 이름 칩, 치는 대로(멈춘 뒤 300ms) 결과가 나오고 찾은 글자는 강조돼요. Enter 로 바로 검색해도 돼요.
export default function RoomMessageSearch({ room, roomId, threadId, spaceId, userId, dm = false, open, onClose, onSelect, roomTitle = '', members = [] }) {
  const { t } = useT();
  const tRef = useRef(t); // 볼 수 없게 된 때(이벤트)에 그때의 언어로 글을 만들어요
  tRef.current = t;
  const [query, setQuery] = useState('');
  const [authorId, setAuthorId] = useState(null);
  const [period, setPeriod] = useState('');
  const [kind, setKind] = useState(''); // 종류 칩(질문·판정·파일·AI, Mac 찾기 창과 같음)
  const filtered = !!(authorId || period || kind); // 칩만 골라도(검색어 없이) 찾아요
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pulling, setPulling] = useState(false); // 당겨서 다시 찾는 중: 보이던 결과는 그대로, 이어 찾기는 끝난 뒤에
  const [error, setError] = useState('');
  const [lost, setLost] = useState(false); // 볼 수 없게 된 채널: 다시 찾아도 소용없어요
  const request = useRef(null);
  const changes = useRef(new Map());
  const title = threadId ? t('mobile.search.inThread') : t('mobile.search.inRoom');

  function cancel() {
    request.current?.abort();
    request.current = null;
    setPulling(false);
  }

  useEffect(() => {
    if (!open) {
      setAuthorId(null);
      setPeriod('');
      setKind('');
      setQuery('');
      setResult(null);
      setError('');
      setLost(false);
      setBusy(false);
      return undefined;
    }
    const onEvent = (event) => {
      // 다이렉트 메시지는 다른 워크스페이스로 옮겨 이어질 수 있어 화면(RoomScreen)이 볼 수 있는지 물어 닫아요
      const spaceLost = !dm && event?.type === 'spaces.changed' && event.removed === true && Number(event.spaceId) === spaceId;
      if (!spaceLost && Number(event?.roomId ?? event?.removed) !== roomId) return;
      const lost = spaceLost || event.type === 'room.accessLost' || event.deleted
        || (event.type === 'event' && (event.event === 'room.deleted' || (event.event === 'member.changed' && event.data?.left === userId)));
      if (lost) {
        cancel();
        setResult(null);
        setBusy(false);
        setLost(true);
        setError(tRef.current(dm ? 'mobile.roomSearch.lostDm' : 'mobile.roomSearch.lostChannel'));
        return;
      }
      if (event.type !== 'event' || event.event !== 'message.updated') return;
      const change = event.data;
      if (!Number.isSafeInteger(change?.id)) return;
      changes.current.set(change.id, change);
      setResult((current) => current && {
        ...current,
        hits: current.hits.map((hit) => hit.id === change.id ? refreshRoomSearchHit(hit, change, usable(current.query)) : hit).filter(Boolean),
      });
    };
    room.on('event', onEvent);
    return () => {
      room.off('event', onEvent);
      cancel();
      changes.current.clear();
    };
  }, [open, room, roomId, threadId, spaceId, userId, dm]);

  const reset = (value) => {
    cancel();
    setQuery(value);
    setResult(null);
    setError('');
    setBusy(false);
    setAtEnd(true);
  };

  // 치는 대로: 멈추고 300ms 뒤 처음부터 검색(같은 검색어 결과가 있으면 다시 하지 않음). 검색어 없이 칩만 골라도 찾아요.
  useEffect(() => {
    if (!open || (!usable(query) && !filtered) || result?.query === query) return undefined;
    const timer = setTimeout(() => { void search(); }, 300);
    return () => clearTimeout(timer);
  }, [open, query, filtered]); // eslint-disable-line react-hooks/exhaustive-deps

  async function search(before = null) {
    if ((!usable(query) && !filtered) || request.current) return;
    if (before === null) {
      setResult(null);
      setAtEnd(true);
      changes.current.clear();
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const out = await findRoomMessageBatch(room, { roomId, threadId, query: usable(query), before, signal: controller.signal, filtered });
      if (controller.signal.aborted) return;
      const hits = out.hits.map((hit) => refreshRoomSearchHit(hit, changes.current.get(hit.id), usable(query))).filter(Boolean);
      setResult((previous) => ({
        query,
        hits: before === null ? hits : [...(previous?.hits || []), ...hits],
        before: out.before,
        oldestAt: out.oldestAt,
        partial: !!(out.partial || (before !== null && previous?.partial)),
      }));
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (inaccessible(cause)) { setResult(null); setLost(true); }
        setError(errorText(cause));
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  // 당겨서 다시 찾기(U-095): 지금 검색어·칩으로 처음부터 다시 찾아요. 보이던 결과는 새 결과가 올 때까지 그대로, 실패는 짧은 알림 줄로(던져요).
  // 이것도 하나뿐인 찾기(request)라 그동안 이어 찾기를 겹쳐 하지 않고(가운데가 빠져요), 검색어를 바꾸거나 닫으면 멈추고 버려요.
  const pull = usePull(async () => {
    if ((!usable(query) && !filtered) || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPulling(true);
    try {
      const out = await findRoomMessageBatch(room, { roomId, threadId, query: usable(query), before: null, signal: controller.signal, filtered });
      if (controller.signal.aborted) return;
      const hits = out.hits.map((hit) => refreshRoomSearchHit(hit, changes.current.get(hit.id), usable(query))).filter(Boolean);
      setError('');
      setResult({ query, hits, before: out.before, oldestAt: out.oldestAt, partial: !!out.partial });
    } catch (cause) {
      if (!controller.signal.aborted) throw cause;
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPulling(false);
      }
    }
  });

  const [chipRow, chipEdges] = useFadeEdges([open]); // 칩 줄이 넘치면 끝을 흐리게(U-108)
  useLayoutEffect(() => (open ? keyboardFollows : undefined), [open]); // 닫히면 아래 대화의 입력칸이 바로 보여요

  function select(id) {
    haptic('tap');
    cancel();
    onClose();
    onSelect(id);
  }

  const hits = filterRoomHits(result?.hits || [], authorId, period, new Date(), kind);
  const aliasOf = useBotAliases(hits, (id, owners) => readBotAliases((m, p) => room.api(m, p), id, owners), { room, roomId, members });
  // 아직 안 읽은 이전 메시지가 있는지. 기간 칩보다 앞까지 읽었으면 더 읽어도 나오지 않아요.
  const since = periodStart(period, new Date());
  const next = result && (!since || !(new Date(result.oldestAt).getTime() < since)) ? result.before : null;
  // 목록 끝이 화면에 보이면 이전 메시지에서 이어서 찾아요: 나온 것이 없거나 적으면 저절로 이어지고, 화면을 채우면 멈췄다가 내리면 더 찾아요.
  const end = useRef(null);
  const [atEnd, setAtEnd] = useState(true); // 끝이 보이면 저절로 이어 찾아요: 묶음 사이에도 "검색하는 중"을 그대로 둬요(화면을 채운 것을 알 때까지는 이어 찾는 것으로 봐요)
  const more = useRef(null);
  more.current = () => { if (next && !busy && !error && result.query === query) void search(next); };
  useEffect(() => {
    if (!open || !next || busy || pulling || error || !end.current || typeof IntersectionObserver !== 'function') return undefined;
    const io = new IntersectionObserver((entries) => { const seen = !!entries.at(-1)?.isIntersecting; setAtEnd(seen); if (seen) more.current(); }, { rootMargin: '200px 0px' });
    io.observe(end.current);
    return () => io.disconnect();
  }, [open, next, busy, pulling, error, hits.length]);

  if (!open) return null;
  const senders = new Map(members.map((member) => [member.userId, member.name]));
  for (const hit of result?.hits || []) {
    if (hit.authorId && hit.authorName && !senders.has(hit.authorId) && sentBy(hit, hit.authorId, kind)) senders.set(hit.authorId, hit.authorName);
  }
  return (
    <div className="search-screen room-find" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); cancel(); onClose(); } }}>
      <header className="ms-bar">
        <form role="search" className="room-search-form" onSubmit={(event) => { event.preventDefault(); void search(); }}>
          <label className={`ms-field${query ? ' has' : ''}`}>
            <Icon.Search size={16} />
            {roomTitle ? <span className="room-find-chip">{roomTitle}</span> : null}
            <input type="search" enterKeyHint="search" value={query} maxLength={200} autoFocus aria-label={t('nav.search.input.label.room')} placeholder={t('mobile.search.field')}
              onChange={(event) => reset(event.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" />
            {query ? <button type="button" className="search-clear" onClick={() => reset('')} aria-label={t('mobile.search.clear')}><Icon.Close size={14} /></button> : null}
          </label>
        </form>
        <button type="button" className="ms-cancel" data-close onClick={() => { haptic('tap'); cancel(); onClose(); }}>{t('common.cancel')}</button>
      </header>
      <div ref={chipRow} className={`room-find-filters${chipEdges}`} role="group" aria-label={t('nav.search.filters')}>
        <select aria-label={t('nav.search.sender')} value={authorId ?? ''} onChange={(event) => setAuthorId(Number(event.target.value) || null)}>
          <option value="">{t('nav.search.sender')}</option>
          {[...senders].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        {SEARCH_PERIODS.map((p) => <button type="button" key={p.id} aria-pressed={period === p.id} onClick={() => { haptic('select'); setPeriod(period === p.id ? '' : p.id); }}>{p.label}</button>)}
        {SEARCH_KINDS.map((k) => <button type="button" key={k.id} aria-pressed={kind === k.id} onClick={() => { haptic('select'); setKind(kind === k.id ? '' : k.id); }}>{k.label}</button>)}
      </div>
      <div className="scroll list-scroll" {...pull.bind}>
        {pull.indicator}
        {hits.length ? (
          <section className="room-find-card">
            <h2>{t(next ? 'mobile.search.hitsMore' : 'mobile.search.hits', { n: hits.length })}</h2>
            <ul className="room-search-hits" aria-label={t('mobile.roomSearch.results')}>
              {hits.map((hit) => (
                <li key={hit.id}>
                  <button type="button" onClick={() => select(hit.id)}>
                    <small>{[aliasOf(hit) || hit.author, hit.createdAt && shortWhen(hit.createdAt)].filter(Boolean).join(' · ')}</small>
                    <span>{markHits(hit.snippet, usable(result.query))}</span>
                    <Icon.Right size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {error ? <ErrorLine beside={!!hits.length} className="ms-line" text={error} onRetry={lost ? undefined : () => { void search(result?.query === query ? result.before : null); }} /> : null}
        <div className="room-search-note" role="status">
          {/* 찾는 동안: 300ms 가 지나면 스피너 + "검색하는 중"(빨리 끝나면 표시 없음). 없다는 말은 끝까지 찾은 뒤에만 해요 */}
          {busy || (next && !error && atEnd) ? <span className="loading-line"><LoadingLine active text={t('nav.search.searching')} /></span> : null}
          {result && !busy && !next && !error && !hits.length ? <Empty icon="Search" title={t('nav.search.noResult', { q: [query.trim(), filterLabel({ person: authorId ? { name: senders.get(authorId) } : null, period, kind })].filter(Boolean).join(' · ') })} desc={result.partial ? t('nav.search.partial') : ''} /> : null}
        </div>
        {next ? <div ref={end} className="room-search-end" aria-hidden="true" /> : null}
      </div>
    </div>
  );
}
