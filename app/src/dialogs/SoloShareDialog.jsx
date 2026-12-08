import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon, LoadingText, Modal, Seg } from '../ui.jsx';
import ShareBox from '../components/ShareBox.jsx';
import { useT } from '../lib/i18n.jsx';
import { failure, failureText } from '../lib/failure.js';
import { loadShareMembers, replyFingerprint, sendReviewedQuestion, sendReviewedReply, shareDestinations, shareReceiptKey } from '../lib/soloShare.js';

// initialRoom: 작업 공간에 나란히 보이는 채팅(한 작업 공간). 보낼 곳으로 미리 골라 둬요(목록으로 돌아가 바꿀 수 있음).
export default function SoloShareDialog({ initialRoom = null, source, rooms, spaces, server, userId, onClose, onSent, onViewSent }) {
  const { t, locale } = useT();
  const [query, setQuery] = useState('');
  const [pointed, setPointed] = useState(initialRoom);
  const [destination, setDestination] = useState(() => (initialRoom == null ? null : shareDestinations(rooms, spaces).find((room) => room.id === initialRoom) || null)); // 보낼 수 없는 대화(나감·보관)면 고르지 않음
  const [mode, setMode] = useState('message');
  const [members, setMembers] = useState(null);
  const [membersError, setMembersError] = useState('');
  const [memberRevision, setMemberRevision] = useState(0);
  const [draft, setDraft] = useState(source.initial);
  const [fingerprint, setFingerprint] = useState('');
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [visibleCount, setVisibleCount] = useState(40);
  const id = useId();
  const input = useRef(null);
  const list = useRef(null);
  useEffect(() => {
    let active = true;
    replyFingerprint(source.scope, source.original, source.turnRef).then(key => {
      if (active) setFingerprint(key);
    }).catch(() => { if (active) setError(failure(null, 'chat.soloShare.noReceipt')); });
    return () => { active = false; };
  }, [source]);

  const options = useMemo(() => shareDestinations(rooms, spaces, query), [rooms, spaces, query, locale]); // 이름·글이 현재 언어로 만들어져서 언어가 바뀌면 다시
  const target = destination && options.find(room => room.id === destination.id);
  const keyFor = roomId => shareReceiptKey(server, userId, roomId, fingerprint);
  const index = Math.max(0, options.findIndex(room => room.id === pointed));
  const selected = options[index];
  useEffect(() => {
    if (!destination) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index, destination]);

  useEffect(() => {
    if (!destination || mode !== 'question') return undefined;
    let active = true;
    setMembers(null);
    setMembersError('');
    loadShareMembers(destination.id, userId).then(list => {
      if (active) setMembers(Array.isArray(list) ? list : []);
    }).catch(error => {
      if (active) setMembersError(failure(error, 'chat.soloShare.membersFail'));
    });
    return () => { active = false; };
  }, [destination, mode, userId, memberRevision]);

  function choose(room) {
    if (!room) return;
    setDestination(room);
    setQuery('');
    setLocked(false);
    setMode('message');
    setMembers(null);
    setMembersError('');
  }
  function back() {
    setDestination(null);
    setMode('message');
    setMembers(null);
    setMembersError('');
    setPointed(destination.id);
    setVisibleCount(n => Math.max(n, options.findIndex(room => room.id === destination.id) + 1));
    requestAnimationFrame(() => input.current?.focus());
  }
  function keys(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || !options.length || e.metaKey || e.altKey || e.ctrlKey) return;
    if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) choose(selected); return; }
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = Math.max(0, Math.min(options.length - 1, index + step));
    setVisibleCount(n => Math.max(n, next + 1));
    setPointed(options[next].id);
  }
  function pending(roomId) {
    try { return fingerprint && !!localStorage.getItem(keyFor(roomId)); } catch { return false; }
  }
  // 고친 글이 있으면 바깥 클릭·Esc 로 닫지 않습니다(×·[취소]로 닫음).
  const edited = draft !== source.initial;
  return <Modal title={t('chat.soloShare.title')} size="md" containFocus onClose={busy ? undefined : onClose} lockEscape={busy || edited} lockOutside={busy || edited}>
    {!destination ? <>
      <label className="field-label" htmlFor={id}>{t('chat.soloShare.to')}</label>
      <input ref={input} className="input" id={id} data-autofocus role="combobox" aria-expanded="true" aria-autocomplete="list"
        aria-controls={id + '-rooms'} aria-activedescendant={selected ? id + '-' + selected.id : undefined}
        placeholder={t('chat.soloShare.search')} value={query}
        onChange={e => { setQuery(e.target.value); setPointed(null); setVisibleCount(40); }} onKeyDown={keys} />
      <div className="solo-share-rooms" ref={list} role="listbox" id={id + '-rooms'} aria-label={t('chat.soloShare.toList')}>
        {options.slice(0, visibleCount).map(room => <button type="button" role="option" key={room.id} id={id + '-' + room.id}
          aria-label={room.label} aria-selected={selected?.id === room.id} tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => choose(room)}
          className={`palette-item${selected?.id === room.id ? ' on' : ''}`}>
          {room.dm ? <Icon.Person size={16} /> : <Icon.Chat size={16} />}
          <span className="palette-main"><b>{room.name}</b><span className="hint">{room.audience}</span></span>
          {pending(room.id) && <span className="palette-meta">{t('chat.soloShare.needsCheck')}</span>}
        </button>)}
      </div>
      {!options.length && <p className="hint" role="status">{query ? t('chat.soloShare.noMatch', { query }) : t('chat.soloShare.noDest')}</p>}
      {options.length > visibleCount && <button className="link-btn" onClick={() => setVisibleCount(n => n + 40)}>{t('chat.soloShare.more')}</button>}
    </> : <>
      <button className="link-btn" disabled={busy || locked} onClick={back}>{t('chat.soloShare.change')}</button>
      {target && source.refs?.length > 0 && (() => {
        const names = [...new Set(source.refs.map((r) => r.roomTitle))];
        const outside = [...new Set(source.refs.filter((r) => r.roomId !== target.id).map((r) => r.roomTitle))];
        return <p className="hint" role="note">{t('chat.soloShare.basedOn', { names: names.join(', ') })}{outside.length ? t('chat.soloShare.outside', { target: target.name, outside: outside.join(', ') }) : ''}</p>;
      })()}
      {!target ? <p className="hint" role="status">{t('chat.soloShare.cantSend')}</p> :
        fingerprint ? <>
          <Seg value={mode} onChange={setMode} cols={2} aria-label={t('chat.soloShare.how')} options={[
            { value: 'message', label: t('chat.soloShare.message'), disabled: busy || locked },
            { value: 'question', label: t('chat.soloShare.askOwner'), disabled: busy || locked },
          ]} />
          {mode === 'question' && membersError && <div className="error-text" role="alert">{failureText(t, membersError)} <button type="button" className="link-btn" onClick={() => { setMembersError(''); setMemberRevision(revision => revision + 1); }}>{t('common.retry')}</button></div>}
          {mode === 'question' && !members && !membersError && <p role="status" className="hint"><LoadingText text={t('chat.soloShare.membersLoading')} /></p>}
          {mode === 'question' && members && !members.length && <p role="status" className="hint">{t('chat.soloShare.noMembers')}</p>}
          <ShareBox key={target.id} initial={draft} mode={mode === 'question' ? 'question' : 'share'} members={mode === 'question' ? (members || []) : []} roomId={target.id} room={target} intentKey={keyFor(target.id)}
            recipientLabel={target.label} keepEdits={edited} onEdit={setDraft} onReviewLock={setLocked} onBusyChange={setBusy}
            onSubmit={(text, opts) => mode === 'question' ? sendReviewedQuestion(target.id, text, opts) : sendReviewedReply(target.id, text, opts)} onCancel={onClose} onViewSent={message => onViewSent(target.id, message.id)} onComplete={(_, message) => onSent(target, message)} />
        </>
        : !error && <p role="status"><LoadingText text={t('chat.soloShare.checking')} /></p>}
    </>}
    {error && <p role="alert" className="error-text">{failureText(t, error)}</p>}
  </Modal>;
}
