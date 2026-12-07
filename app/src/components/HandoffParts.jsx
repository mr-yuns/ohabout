// 작업 공간 기록의 넘겨받은 요청 줄과 결과의 [채널에 공유]·[다이렉트 메시지에 공유](3b, docs/ACP.md "봇 → 작업 공간 넘기기"). 폰 WorkspaceScreen.jsx 와 같은 글(core/botHandoff.mjs).
// - 내 줄(type 'me', handoff): "넘겨받은 요청 · △△님의 요청" 표시와, 끝내지 못한 차례(실패·멈춤·확인 카드가 필요함·앱을 껐음)의 [다시 하기].
// - 답 줄(type 'ai', handoff): [채널에 공유]·[다이렉트 메시지에 공유](방 종류로, core/roomTerms.mjs) → 고칠 수 있는 상자 → [올리기]. 메인이 비밀값 검사를 거쳐 넘기기 카드의 답글로 올리고 카드를 done 으로 바꿔요.
//   넘긴 차례의 답은 다른 [대화에 공유]·[질문으로 보내기] 길로 나가지 않아요(AiChat 이 그 단추를 숨김).
import React, { useState } from 'react';
import { AutoTextarea, BusyButton, Chip, Icon } from '../ui.jsx';
import { handoffErrorText, handoffRoomText, handoffRowView, handoffText, shareText } from '../../core/botHandoff.mjs';
import { activityPlainText } from '../../core/activityRequest.mjs';
import './handoff.css';
import { useT } from '../lib/i18n.jsx';

/** 내 줄 아래 한 줄: 요청한 사람·상태와 [다시 하기]. working: 그 방에서 지금 도는 일이 있는지(없는데 하는 중으로 남았으면 앱을 껐던 것). */
export function HandoffMeNote({ e, roomId, working = false, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const h = e?.handoff || {};
  const fresh = Date.now() - Date.parse(e?.at || 0) < 15e3;
  const stale = ['queued', 'running', 'accepting'].includes(h.state) && !working && !fresh;
  const view = handoffRowView(h, { stale }, t);
  const canRetry = view.retry;
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await window.room.wsHandoffRetry(roomId, e.id);
      onToast?.(r?.started ? handoffText(t).started : handoffText(t).cancelled);
    } catch (err) { onToast?.(handoffErrorText(err, t), null, 'error'); } finally { setBusy(false); }
  };
  if (!h.requester && !view.text) return null;
  return (
    <div className="ai-me-note handoff-entry">
      {h.requester && <span>{handoffText(t).entryFrom(h.requester)}</span>}
      {view.text && <span className="hint">{view.text}</span>}
      {canRetry && <BusyButton className="btn sm" busy={busy} onClick={retry}>{t('chat.handoff.retry')}</BusyButton>}
    </div>
  );
}

/** 결과의 [채널에 공유]·[다이렉트 메시지에 공유]: 올리기 전에 고칠 수 있어요. 올렸으면 "채널에 공유함"과 [올린 글 보기]. dm: 방 종류(room.dm) */
export function HandoffPost({ e, roomId, dm = null, onToast, onJump, archived = false }) {
  const { t } = useT();
  const [text, setText] = useState(null);
  const [busy, setBusy] = useState(false);
  const h = e?.handoff || {};
  if (h.posted) {
    return (
      <span className="handoff-posted">
        <Chip tone="ok">{handoffRoomText(t).postedChip(dm)}</Chip>
        {Number.isSafeInteger(h.posted) && onJump && <button type="button" className="link-btn" onClick={() => onJump(h.posted)}>{handoffText(t).resultLink}<Icon.Right size={12} /></button>}
      </span>
    );
  }
  if (archived) return null;
  if (text === null) return <button type="button" className="link-btn" onClick={() => setText(shareText(activityPlainText(String(e?.text || ''))))}><Icon.Share size={14} />{handoffRoomText(t).postButton(dm)}</button>;
  const send = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      const r = await window.room.wsHandoffPost(roomId, e.id, text);
      setText(null);
      onToast?.(r?.noCard ? handoffText(t).postedNoCard : handoffRoomText(t).posted(dm));
    } catch (err) { onToast?.(handoffErrorText(err, t), null, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="handoff-post">
      <p className="hint">{handoffText(t).postHelp}</p>
      <AutoTextarea autoFocus className="share-input" value={text} min={64} max={260} maxLength={20000} aria-label={handoffRoomText(t).postButton(dm)} disabled={busy}
        onChange={(ev) => setText(ev.target.value)} onKeyDown={(ev) => { if (ev.nativeEvent.isComposing) return; if (ev.key === 'Escape') { ev.preventDefault(); setText(null); } if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); send(); } }} />
      <div className="handoff-post-actions">
        <BusyButton className="btn sm primary" busy={busy} busyText={t('chat.poll.posting')} disabled={!text.trim()} onClick={send}>{handoffText(t).postSend}</BusyButton>
        <button type="button" className="btn sm text" disabled={busy} onClick={() => setText(null)}>{handoffText(t).postCancel}</button>
      </div>
    </div>
  );
}
