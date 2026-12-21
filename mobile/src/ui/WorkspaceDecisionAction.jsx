import React, { useEffect, useRef, useState } from 'react';
import { decisionRequestDraft } from '@core/decisionRequest.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { shareAttempt } from '@app/lib/shareAttempt.js';
import { uncertainPost } from '../../../app/electron/postReceipt.mjs';
import { Busy, FailRetry, Sheet, errorText } from './parts.jsx';
import { decisionRecipients, postWorkspaceDecision } from './workspaceDecision.js';

export function WorkspaceDecisionAction({ room, roomId, entry, me, toast, onView }) {
  const { t } = useT();
  const review = entry.decisionReview;
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(null);
  if (sent) return <button type="button" className="link-btn" onClick={() => onView?.(review?.questionId || sent.id)}>{t('mobile.wsScreen.viewInChannel')}</button>;
  return <>
    <button type="button" className="link-btn" onClick={() => setOpen(true)}>{t(review ? 'mobile.wsScreen.reply' : 'mobile.wsScreen.ask')}</button>
    {open ? <DecisionSheet room={room} roomId={roomId} entry={entry} me={me} onClose={() => setOpen(false)} onSent={(message, decided) => {
      setSent(message); setOpen(false); toast?.(t(decided ? 'chat.shareBox.decisionRecorded' : review ? 'mobile.wsScreen.replySent' : 'mobile.wsScreen.askSent'));
    }} /> : null}
  </>;
}

function DecisionSheet({ room, roomId, entry, me, onClose, onSent }) {
  const { t } = useT();
  const review = entry.decisionReview;
  const [epoch] = useState(room.epoch);
  const busy = useRef(false);
  const canDecideReply = !!review && !!me.features?.decisionReply;
  const [attempt] = useState(() => shareAttempt(roomId, `workspace-decision:${room.serverUrl}:${me.id}:${roomId}:${entry.id}`, room));
  const [text, setText] = useState(() => attempt.pending || entry.cut ? '' : review ? entry.text : decisionRequestDraft(entry.text));
  const [people, setPeople] = useState(null);
  const [to, setTo] = useState('');
  const [sending, setSending] = useState(false);
  const [issue, setIssue] = useState('');
  const [retry, setRetry] = useState(0);
  const [uncertain, setUncertain] = useState(attempt.pending);
  useEffect(() => {
    if (review) return;
    let active = true;
    room.api('GET', `/api/rooms/${roomId}`).then(({ members }) => {
      if (active) { setPeople(decisionRecipients(members, me.id)); setIssue(''); }
    }).catch((e) => { if (active) setIssue(errorText(e)); });
    return () => { active = false; };
  }, [room, roomId, me.id, review, retry]);
  const send = async (confirmDecision = false) => {
    if (room.epoch !== epoch || busy.current) return;
    busy.current = true;
    setSending(true); setIssue('');
    try {
      if (attempt.pending) {
        const found = await attempt.lookup();
        if (room.epoch !== epoch) return;
        if (found) { attempt.complete(found); onSent(found); return; }
        attempt.remember(false); setUncertain(false);
        // Require a fresh explicit send after checking a lost response.
        return;
      }
      const message = await postWorkspaceDecision({ room, roomId, meId: me.id, epoch, review, confirmDecision: canDecideReply && confirmDecision === true, recipient: Number(to), text, clientId: attempt.id, t, beforeSend: () => attempt.remember(true) });
      if (!message?.id) throw new Error(t('mobile.wsScreen.checkSent'));
      if (room.epoch !== epoch) return;
      attempt.complete(message); onSent(message, confirmDecision === true);
    } catch (e) {
      if (room.epoch !== epoch) return;
      if (attempt.pending && uncertainPost(e)) setUncertain(true);
      else { attempt.remember(false); setUncertain(false); }
      setIssue(errorText(e));
    } finally { busy.current = false; setSending(false); }
  };
  const title = t(review ? 'mobile.wsScreen.reply' : 'mobile.wsScreen.ask');
  return <Sheet open onClose={() => { if (!sending) onClose(); }} title={title}>
    <div className="ws-decision-form">
      <p className="hint">{t('mobile.wsScreen.visibleToChannel')}</p>
      {!review && !uncertain ? <label>{t('chat.shareBox.owner')}
        <select disabled={sending || !people?.length} value={to} onChange={(ev) => setTo(ev.target.value)}>
          <option value="">{t(people && !people.length ? 'mobile.wsScreen.noRecipient' : 'mobile.wsScreen.chooseRecipient')}</option>
          {people?.map((person) => <option key={person.userId} value={person.userId}>{person.name}</option>)}
        </select>
      </label> : null}
      {!uncertain ? <><label>{title}<textarea rows={5} value={text} maxLength={20000} disabled={sending} onChange={(ev) => setText(ev.target.value)} /></label>
        {!text && !entry.cut ? <button type="button" className="link-btn" disabled={sending || entry.text.length > 20000} onClick={() => setText(entry.text)}>{t('mobile.wsScreen.useAnswer')}</button> : null}</> : null}
      {/* 받는 사람 목록을 읽지 못함: 실패 글 옆 ↻ 로 다시 받아요(2026-12-21 소유자: 글자 다시 시도 단추 없이 아이콘) */}
      {issue ? <p className="hint" role="alert">{!review && !people && !uncertain ? <FailRetry text={issue} onClick={() => setRetry(n => n + 1)} /> : issue}</p> : null}
      {canDecideReply && !uncertain && <Busy className="btn" disabled={sending || !text.trim() || text.length > 20000} onClick={() => send(false)}>{t('chat.shareBox.replyOnly')}</Busy>}
      <Busy className="btn primary" disabled={sending || (!uncertain && (!text.trim() || text.length > 20000 || (!review && !to)))} onClick={() => send(canDecideReply)}>{t(uncertain ? 'mobile.wsScreen.checkSent' : canDecideReply ? 'chat.shareBox.finalizeReply' : 'mobile.wsScreen.sendToChannel')}</Busy>
    </div>
  </Sheet>;
}
