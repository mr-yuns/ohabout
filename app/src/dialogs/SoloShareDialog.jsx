import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon, LoadingText, Modal, Seg } from '../ui.jsx';
import ShareBox from '../components/ShareBox.jsx';
import { loadShareMembers, replyFingerprint, sendReviewedQuestion, sendReviewedReply, shareDestinations, shareReceiptKey } from '../lib/soloShare.js';

// initialRoom: 작업 공간에 나란히 보이는 채팅(한 작업 공간). 보낼 곳으로 미리 골라 둬요(목록으로 돌아가 바꿀 수 있음).
export default function SoloShareDialog({ initialRoom = null, source, rooms, spaces, server, userId, onClose, onSent, onViewSent }) {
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
    }).catch(() => { if (active) setError('이 답변의 전송 기록을 열 수 없어요. 창을 다시 열어 주세요.'); });
    return () => { active = false; };
  }, [source]);

  const options = useMemo(() => shareDestinations(rooms, spaces, query), [rooms, spaces, query]);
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
      if (active) setMembersError(error?.message || '담당자 목록을 불러오지 못했어요.');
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
  return <Modal title="에이전트 답변 공유" size="md" containFocus onClose={busy ? undefined : onClose} lockEscape={busy || edited} lockOutside={busy || edited}>
    {!destination ? <>
      <label className="field-label" htmlFor={id}>보낼 곳</label>
      <input ref={input} className="input" id={id} data-autofocus role="combobox" aria-expanded="true" aria-autocomplete="list"
        aria-controls={id + '-rooms'} aria-activedescendant={selected ? id + '-' + selected.id : undefined}
        placeholder="채널이나 사람 검색" value={query}
        onChange={e => { setQuery(e.target.value); setPointed(null); setVisibleCount(40); }} onKeyDown={keys} />
      <div className="solo-share-rooms" ref={list} role="listbox" id={id + '-rooms'} aria-label="보낼 곳 목록">
        {options.slice(0, visibleCount).map(room => <button type="button" role="option" key={room.id} id={id + '-' + room.id}
          aria-label={room.label} aria-selected={selected?.id === room.id} tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => choose(room)}
          className={`palette-item${selected?.id === room.id ? ' on' : ''}`}>
          {room.dm ? <Icon.Person size={16} /> : <Icon.Chat size={16} />}
          <span className="palette-main"><b>{room.name}</b><span className="hint">{room.audience}</span></span>
          {pending(room.id) && <span className="palette-meta">전송 확인 필요</span>}
        </button>)}
      </div>
      {!options.length && <p className="hint" role="status">{query ? `‘${query}’에 맞는 채널이나 사람이 없어요.` : '공유할 수 있는 채널이나 다이렉트 메시지가 없어요.'}</p>}
      {options.length > visibleCount && <button className="link-btn" onClick={() => setVisibleCount(n => n + 40)}>더 보기</button>}
    </> : <>
      <button className="link-btn" disabled={busy || locked} onClick={back}>보낼 곳 변경</button>
      {target && source.refs?.length > 0 && (() => {
        const names = [...new Set(source.refs.map((r) => r.roomTitle))];
        const outside = [...new Set(source.refs.filter((r) => r.roomId !== target.id).map((r) => r.roomTitle))];
        return <p className="hint" role="note">{`이 답은 ${names.join(', ')}의 메시지를 읽고 만들었어요.${outside.length ? ` ‘${target.name}’ 밖의 메시지(${outside.join(', ')})에서 가져온 내용이 들어 있을 수 있어요. 비공개 채널이나 다이렉트 메시지일 수도 있으니 보내기 전에 확인해 주세요.` : ''}`}</p>;
      })()}
      {!target ? <p className="hint" role="status">여기에는 보낼 수 없어요. 다른 곳을 선택해 주세요.</p> :
        fingerprint ? <>
          <Seg value={mode} onChange={setMode} cols={2} aria-label="보낼 방식" options={[
            { value: 'message', label: '메시지', disabled: busy || locked },
            { value: 'question', label: '담당자에게 질문', disabled: busy || locked },
          ]} />
          {mode === 'question' && membersError && <div className="error-text" role="alert">{membersError} <button type="button" className="link-btn" onClick={() => { setMembersError(''); setMemberRevision(revision => revision + 1); }}>다시 시도</button></div>}
          {mode === 'question' && !members && !membersError && <p role="status" className="hint"><LoadingText text="담당자를 불러오는 중" /></p>}
          {mode === 'question' && members && !members.length && <p role="status" className="hint">질문을 받을 수 있는 다른 구성원이 없어요. 메시지로 보낼 수 있어요.</p>}
          <ShareBox key={target.id} initial={draft} mode={mode === 'question' ? 'question' : 'share'} members={mode === 'question' ? (members || []) : []} roomId={target.id} room={target} intentKey={keyFor(target.id)}
            recipientLabel={target.label} keepEdits={edited} onEdit={setDraft} onReviewLock={setLocked} onBusyChange={setBusy}
            onSubmit={(text, opts) => mode === 'question' ? sendReviewedQuestion(target.id, text, opts) : sendReviewedReply(target.id, text, opts)} onCancel={onClose} onViewSent={message => onViewSent(target.id, message.id)} onComplete={(_, message) => onSent(target, message)} />
        </>
        : !error && <p role="status"><LoadingText text="전송 기록을 확인하는 중" /></p>}
    </>}
    {error && <p role="alert" className="error-text">{error}</p>}
  </Modal>;
}
