import React, { useEffect, useRef, useState } from 'react';
import { shortWhen } from '@app/lib/format.js';
import { findRoomMessageBatch, refreshRoomSearchHit } from './roomSearch.js';
import { Field, Icon, LoadingLine, Sheet, errorText, haptic } from './parts.jsx';

const inaccessible = (error) => [401, 403, 404].includes(error?.status)
  || ['not_member', 'private_room', 'session_changed'].includes(error?.code);

export default function RoomMessageSearch({ room, roomId, threadId, spaceId, userId, dm = false, open, onClose, onSelect }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  const changes = useRef(new Map());
  const title = threadId ? '스레드에서 찾기' : '메시지 찾기';

  function cancel() {
    request.current?.abort();
    request.current = null;
  }

  useEffect(() => {
    if (!open) {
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
        setError(`${dm ? '이 다이렉트 메시지' : '이 채널'}의 메시지를 볼 수 없어요.`);
        return;
      }
      if (event.type !== 'event' || event.event !== 'message.updated') return;
      const change = event.data;
      if (!Number.isSafeInteger(change?.id)) return;
      changes.current.set(change.id, change);
      setResult((current) => current && {
        ...current,
        hits: current.hits.map((hit) => hit.id === change.id ? refreshRoomSearchHit(hit, change, current.query) : hit).filter(Boolean),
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

  async function search(before = null) {
    if (!query.trim() || request.current) return;
    if (before === null) {
      setResult(null);
      changes.current.clear();
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const out = await findRoomMessageBatch(room, { roomId, threadId, query, before, signal: controller.signal });
      if (controller.signal.aborted) return;
      const hits = out.hits.map((hit) => refreshRoomSearchHit(hit, changes.current.get(hit.id), query)).filter(Boolean);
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

  function select(id) {
    haptic('tap');
    cancel();
    onClose();
    onSelect(id);
  }

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <form className="room-search-form" onSubmit={(event) => {
        event.preventDefault();
        event.currentTarget.closest('[role="dialog"]')?.focus({ preventScroll: true });
        void search();
      }}>
        <Field label="메시지 검색어">
          <input type="search" enterKeyHint="search" value={query} maxLength={200}
            onChange={(event) => reset(event.target.value)} autoComplete="off" />
        </Field>
        <button className="btn primary" type="submit" disabled={!query.trim() || busy}>찾기</button>
      </form>
      {error ? <p className="room-search-note" role="alert">{error}</p> : null}
      {result?.hits.length ? (
        <ul className="room-search-hits" aria-label="메시지 검색 결과">
          {result.hits.map((hit) => (
            <li key={hit.id}>
              <button type="button" onClick={() => select(hit.id)}>
                <small>{[hit.author, hit.createdAt && shortWhen(hit.createdAt)].filter(Boolean).join(' · ')}</small>
                <span>{hit.snippet}</span>
                <Icon.Right size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="room-search-note" role="status">
        {/* 찾는 동안: 300ms 가 지나면 스피너 + "검색하는 중"(빨리 끝나면 표시 없음) */}
        {busy ? <span className="loading-line"><LoadingLine active text="검색하는 중" /></span> : result && !result.hits.length
          ? result.before ? '지금까지 읽은 메시지에서 찾지 못했어요.' : '검색어가 들어 있는 메시지를 찾지 못했어요.' : null}
        {!busy && result?.partial ? <p>아직 열 수 없는 메시지가 있어요.</p> : null}
      </div>
      {result?.before ? (
        <button className="btn room-search-more" type="button" disabled={busy} onClick={() => { void search(result.before); }}>
          이전 메시지 더 찾기
        </button>
      ) : null}
    </Sheet>
  );
}
