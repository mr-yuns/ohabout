import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AutoTextarea, FailRow, Icon, LoadingText, Modal, ModalCancel, Toggle, useEscape, useModalClose } from '../ui.jsx';
import { useReread } from '../lib/useReread.js';
import ShareBox, { SHARE_MAX, SHARE_MIN } from '../components/ShareBox.jsx';
import { useT } from '../lib/i18n.jsx';
import { failure, failureText } from '../lib/failure.js';
import { loadShareMembers, replyFingerprint, sendReviewedQuestion, sendReviewedReply, shareDestinations, shareReceiptKey } from '../lib/soloShare.js';

// 보낼 곳·글·보내는 방식이 한 창에 있어요(메일의 받는 사람 칸과 같게): 고른 곳은 알약으로 보이고, 누르면 다시 골라요.
// initialRoom: 작업 공간에 나란히 보이는 채팅(한 작업 공간). 보낼 곳으로 미리 골라 둬요(바꿀 수 있음).
// [취소]도 창의 ×·Esc 처럼 고친 글이 있으면 먼저 묻게
const AskingShareBox = (props) => <ShareBox {...props} onCancel={useModalClose()} />;

export default function SoloShareDialog({ initialRoom = null, source, rooms, spaces, server, userId, onClose, onSent, onViewSent }) {
  const { t, locale } = useT();
  const [query, setQuery] = useState('');
  const [pointed, setPointed] = useState(initialRoom);
  const [destination, setDestination] = useState(() => (initialRoom == null ? null : shareDestinations(rooms, spaces).find((room) => room.id === initialRoom) || null)); // 보낼 수 없는 대화(나감·보관)면 고르지 않음
  const [mode, setMode] = useState('message');
  const [members, setMembers] = useState(null);
  const [membersError, setMembersError] = useState('');
  const read = useReread();
  const [draft, setDraft] = useState(source.initial);
  const [fingerprint, setFingerprint] = useState('');
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [sent, setSent] = useState(false); // 이미 보낸 글이면 닫을 때 묻지 않아요
  const lock = useCallback((on, done) => { setLocked(on); setSent(done); }, []);
  const [busy, setBusy] = useState(false);
  const [visibleCount, setVisibleCount] = useState(40);
  const [open, setOpen] = useState(!destination); // 보낼 곳 목록: 칸에 초점이 오면(창을 열 때도) 최근 대화부터 보이고, Esc 나 글 칸으로 가면 닫혀요
  useEscape(() => setOpen(false), open && !destination);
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
    if (!destination && open) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index, destination, open]);

  useEffect(() => {
    if (!destination || mode !== 'question') return undefined;
    let active = true;
    if (!read.again.current) { setMembers(null); setMembersError(''); }
    loadShareMembers(destination.id, userId).then(list => {
      if (active) { setMembers(Array.isArray(list) ? list : []); setMembersError(''); }
    }).catch(error => {
      if (active) setMembersError(failure(error, 'chat.soloShare.membersFail'));
    }).finally(() => { if (active) read.done(); });
    return () => { active = false; };
  }, [destination, mode, userId, read.tick]);

  function choose(room) {
    if (!room) return;
    setDestination(room);
    setQuery('');
    setOpen(false);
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
    setOpen(true);
    setVisibleCount(n => Math.max(n, options.findIndex(room => room.id === destination.id) + 1));
    requestAnimationFrame(() => input.current?.focus());
  }
  function keys(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || !options.length || e.metaKey || e.altKey || e.ctrlKey) return;
    if (e.key === 'Enter') { e.preventDefault(); if (e.repeat) return; if (open) choose(selected); else setOpen(true); return; }
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (!step) return;
    e.preventDefault();
    if (!open) { setOpen(true); return; }
    const next = Math.max(0, Math.min(options.length - 1, index + step));
    setVisibleCount(n => Math.max(n, next + 1));
    setPointed(options[next].id);
  }
  // 고친 글이 있으면 어느 길로 닫든(바깥 클릭·Esc·×·[취소]) 한 번 묻습니다.
  const edited = draft !== source.initial;
  const sending = busy || locked;
  const outside = target && source.refs?.length > 0 ? [...new Set(source.refs.filter((r) => r.roomId !== target.id).map((r) => r.roomTitle))] : [];
  const readRooms = target && source.refs?.length > 0 ? [...new Set(source.refs.map((r) => r.roomTitle))] : [];
  // 질문으로 보낼 때 담당자 자리에 대신 보일 것: 못 불러옴 · 불러오는 중 · 물을 사람 없음
  const askNote = mode !== 'question' ? null : membersError ? <FailRow error={membersError} text={t('chat.soloShare.membersFail')} onRetry={read.reread} />
    : !members ? <p role="status" className="hint"><LoadingText text={t('chat.soloShare.membersLoading')} /></p>
      : !members.length ? <p role="status" className="hint">{t('chat.soloShare.noMembers')}</p> : null;
  const askSwitch = <label className="bar-check solo-ask"><Toggle checked={mode === 'question'} disabled={sending || !target} onChange={(on) => setMode(on ? 'question' : 'message')} label={t('chat.soloShare.asQuestion')} /><span>{t('chat.soloShare.asQuestion')}</span></label>;
  return <Modal title={t('chat.soloShare.title')} size="solo-share" containFocus onClose={busy ? undefined : onClose} dirty={sent ? false : edited || undefined} lockEscape={busy || edited} lockOutside={busy || edited}>
    <div className="share-dest">
      <label className="field-label" htmlFor={destination ? undefined : id}>{t('chat.soloShare.to')}</label>
      <div className="share-to">
        {destination ? <div className="share-to-field">
          <button type="button" className="share-to-chip" disabled={sending} aria-label={`${destination.name}, ${t('chat.soloShare.change')}`} onClick={back}>
            {destination.dm ? <Icon.Person size={14} /> : <Icon.Chat size={14} />}<b>{target?.name || destination.name}</b>{!sending && <Icon.Close size={12} />}
          </button>
          <span className="share-to-sub" title={target?.audience || destination.audience}>{target?.audience || destination.audience}</span>
        </div> : <input ref={input} className="input" id={id} data-autofocus role="combobox" aria-expanded={open} aria-autocomplete="list"
          aria-controls={id + '-rooms'} aria-activedescendant={open && selected ? id + '-' + selected.id : undefined}
          placeholder={t('chat.soloShare.search')} value={query} autoComplete="off" onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => setOpen(false)}
          onChange={e => { setQuery(e.target.value); setPointed(null); setVisibleCount(40); setOpen(true); }} onKeyDown={keys} />}
        {!destination && open && <div className="solo-share-rooms" ref={list} role="listbox" id={id + '-rooms'} aria-label={t('chat.soloShare.toList')} onMouseDown={e => e.preventDefault()}>
          {options.slice(0, visibleCount).map(room => <button type="button" role="option" key={room.id} id={id + '-' + room.id}
            aria-label={room.label} aria-selected={selected?.id === room.id} tabIndex={-1} onClick={() => choose(room)}
            className={`palette-item${selected?.id === room.id ? ' on' : ''}`}>
            {room.dm ? <Icon.Person size={16} /> : <Icon.Chat size={16} />}
            <span className="palette-main"><b>{room.name}</b><span className="hint">{room.audience}</span></span>
          </button>)}
          {!options.length && <p className="user-empty" role="status">{query ? t('chat.soloShare.noMatch', { query }) : t('chat.soloShare.noDest')}</p>}
          {options.length > visibleCount && <button type="button" className="link-btn" tabIndex={-1} onClick={() => setVisibleCount(n => n + 40)}>{t('chat.soloShare.more')}</button>}
        </div>}
      </div>
    </div>
    {readRooms.length > 0 && <p className="hint" role="note">{t('chat.soloShare.basedOn', { names: readRooms.join(', ') })}{outside.length ? ` ${t('chat.soloShare.outside', { outside: outside.join(', ') })}` : ''}</p>}
    {destination && !target && <p className="hint" role="status">{t('chat.soloShare.cantSend')}</p>}
    {target && fingerprint
      ? <AskingShareBox key={target.id} initial={draft} original={source.initial} mode={mode === 'question' ? 'question' : 'share'} members={mode === 'question' ? (members || []) : []} roomId={target.id} room={target} intentKey={keyFor(target.id)}
        recipientLabel={target.label} keepEdits={edited} onEdit={setDraft} onReviewLock={lock} onBusyChange={setBusy} askNote={askNote}
        askSwitch={askSwitch}
        onSubmit={(text, opts) => mode === 'question' ? sendReviewedQuestion(target.id, text, opts) : sendReviewedReply(target.id, text, opts)} onViewSent={message => onViewSent(target.id, message.id)} onComplete={(_, message) => onSent(target, message)} />
      // 보낼 곳을 고르기 전에도 같은 자리에서 글을 읽고 고칠 수 있어요. 고르면 고친 그대로 이어져요
      : <div className="share-box">
        <AutoTextarea list className="share-input" aria-label={t('chat.shareBox.ariaContent')} value={draft} min={SHARE_MIN} max={SHARE_MAX} onChange={e => setDraft(e.target.value)} />
        <div className="share-opts">{askSwitch}</div>
        <div className="share-actions"><ModalCancel className="btn text sm" /><button type="button" className="btn primary sm" disabled>{t('chat.shareBox.sendMessage')}</button></div>
      </div>}
    {error && <p role="alert" className="error-text">{failureText(t, error)}</p>}
  </Modal>;
}
