import React, { useEffect, useRef, useState } from 'react';
import { shortWhen } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { filterRoomHits, findRoomMessageBatch, refreshRoomSearchHit } from './roomSearch.js';
import { SEARCH_KINDS, SEARCH_PERIODS, filterLabel } from '@app/lib/searchFilters.js';
import './search.css';
import { Icon, LoadingLine, errorText, haptic, usePull } from './parts.jsx';
import { thisRoom } from '@core/roomTerms.mjs';
import { useFadeEdges } from './ChatGroups.jsx';

const usable = (q) => (String(q || '').trim().length >= 2 ? q : ''); // 검색어는 두 글자부터(Mac 찾기 창과 같음), 그보다 짧으면 칩만으로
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
  const filtered = !!(authorId || period || kind); // 칩만 골라도(검색어 없이) 찾아요. 검색어는 두 글자부터(Mac 찾기 창과 같음)
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  const changes = useRef(new Map());
  const title = threadId ? t('mobile.search.inThread') : t('mobile.search.inRoom');

  function cancel() {
    request.current?.abort();
    request.current = null;
  }

  useEffect(() => {
    if (!open) {
      setAuthorId(null);
      setPeriod('');
      setKind('');
      setQuery('');
      setResult(null);
      setError('');
      setBusy(false);
      return undefined;
    }
    const onEvent = (event) => {
      const spaceLost = event?.type === 'spaces.changed' && event.removed === true && Number(event.spaceId) === spaceId;
      if (!spaceLost && Number(event?.roomId ?? event?.removed) !== roomId) return;
      const lost = spaceLost || event.type === 'room.accessLost' || event.deleted
        || (event.type === 'event' && (event.event === 'room.deleted' || (event.event === 'member.changed' && event.data?.left === userId)));
      if (lost) {
        cancel();
        setResult(null);
        setBusy(false);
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
  }, [open, room, roomId, threadId, spaceId, userId]);

  const reset = (value) => {
    cancel();
    setQuery(value);
    setResult(null);
    setError('');
    setBusy(false);
  };

  // 치는 대로: 멈추고 300ms 뒤 처음부터 검색(같은 검색어 결과가 있으면 다시 하지 않음). 검색어 없이 칩만 골라도 찾아요.
  useEffect(() => {
    if (!open || (query.trim().length < 2 && !filtered) || result?.query === query) return undefined;
    const timer = setTimeout(() => { void search(); }, 300);
    return () => clearTimeout(timer);
  }, [open, query, filtered]); // eslint-disable-line react-hooks/exhaustive-deps

  async function search(before = null) {
    if ((query.trim().length < 2 && !filtered) || request.current) return;
    if (before === null) {
      setResult(null);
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
        partial: !!(out.partial || (before !== null && previous?.partial)),
      }));
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (inaccessible(cause)) setResult(null);
        setError(errorText(cause));
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  // 당겨서 다시 찾기(U-095): 지금 검색어·칩으로 처음부터 다시 찾아요. 보이던 결과는 새 결과가 올 때까지 그대로, 실패는 앱 맨 위 안내 띠로(던져요).
  const pull = usePull(async () => {
    if ((query.trim().length < 2 && !filtered) || request.current) return;
    const out = await findRoomMessageBatch(room, { roomId, threadId, query: usable(query), before: null, filtered });
    const hits = out.hits.map((hit) => refreshRoomSearchHit(hit, changes.current.get(hit.id), usable(query))).filter(Boolean);
    setError('');
    setResult({ query, hits, before: out.before, partial: !!out.partial });
  });

  const [chipRow, chipEdges] = useFadeEdges([open]); // 칩 줄이 넘치면 끝을 흐리게(U-108)

  function select(id) {
    haptic('tap');
    cancel();
    onClose();
    onSelect(id);
  }

  if (!open) return null;
  const hintPlace = thisRoom(dm ? 'dm' : 'channel', '의', t); // hangul-ok: phase 4.4 (josa arg of the core helper)
  const hits = filterRoomHits(result?.hits || [], authorId, period, new Date(), kind);
  const senders = new Map(members.map((member) => [member.userId, member.name]));
  for (const hit of result?.hits || []) {
    if (hit.authorId && hit.author && !senders.has(hit.authorId)) senders.set(hit.authorId, hit.author);
  }
  return (
    <div className="search-screen room-find" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); cancel(); onClose(); } }}>
      <header className="ms-bar">
        <form role="search" className="room-search-form" onSubmit={(event) => { event.preventDefault(); void search(); }}>
          <label className={`ms-field${query ? ' has' : ''}`}>
            <Icon.Search size={16} />
            {roomTitle ? <span className="room-find-chip">{roomTitle}</span> : null}
            <input type="search" enterKeyHint="search" value={query} maxLength={200} autoFocus aria-label={t('nav.search.input.label.room')} placeholder={title}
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
        {error ? <p className="room-search-note" role="alert">{error}</p> : null}
        {hits.length ? (
          <section className="room-find-card">
            <h2>{t(result.before ? 'mobile.search.hitsMore' : 'mobile.search.hits', { n: hits.length })}</h2>
            <ul className="room-search-hits" aria-label={t('mobile.roomSearch.results')}>
              {hits.map((hit) => (
                <li key={hit.id}>
                  <button type="button" onClick={() => select(hit.id)}>
                    <small>{[hit.author, hit.createdAt && shortWhen(hit.createdAt)].filter(Boolean).join(' · ')}</small>
                    <span>{markHits(hit.snippet, usable(result.query))}</span>
                    <Icon.Right size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <div className="room-search-note" role="status">
          {/* 찾는 동안: 300ms 가 지나면 스피너 + "검색하는 중"(빨리 끝나면 표시 없음) */}
          {busy ? <span className="loading-line"><LoadingLine active text={t('nav.search.searching')} /></span> : result && !hits.length
            ? result.before ? t('mobile.roomSearch.noneSoFar') : filtered ? t('nav.search.noResult', { q: [query.trim(), filterLabel({ person: authorId ? { name: senders.get(authorId) } : null, period, kind })].filter(Boolean).join(' · ') }) : t('mobile.roomSearch.none')
            // 빈 칸: 무엇을 하면 되는지 한 줄(Mac 찾기 창과 같은 글, 점검 PX-020)
            : !result && !filtered && query.trim().length < 2 && !error ? <span className="room-search-hint"><Icon.Info size={14} />{t('nav.search.hintRoom', { room: hintPlace })}</span> : null}
          {!busy && result?.partial ? <p>{t('mobile.roomSearch.partial')}</p> : null}
        </div>
        {result?.before ? (
          <button className="btn room-search-more" type="button" disabled={busy} onClick={() => { void search(result.before); }}>
            {t('mobile.roomSearch.more')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
