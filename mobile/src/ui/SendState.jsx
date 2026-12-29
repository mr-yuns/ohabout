// 내 말풍선 왼쪽에 붙는 보내기 상태 하나(채널·DM·스레드·에이전트 대화가 함께 씀, D-19): 보내는 중이면 작은 도는 표시, 보내지 못했으면 ↻ | ✕ 알약,
// 연결을 기다리면 시계 | ✕ 알약(채널·DM·스레드). 모두 같은 폭의 자리를 써서 보내기·기다림·실패·다시 보내기 사이에 글이 밀리지 않아요. 까닭은 사람이 할 일이 있을 때만 말풍선 아래 한 줄로(SendNote).
// Mac 의 components/SendState.jsx 와 같은 모양이에요.
import React from 'react';
import { failReason } from '@app/lib/outbox.js';
import { useT } from '@app/lib/i18n.jsx';
import { useFit } from '../bridge/videoFit.js';
import PartRing from '@app/components/PartRing.jsx';
import { Icon } from './parts.jsx';
import './sendState.css';

const NONE = [];
/** fits: 이 글의 첨부 가운데 줄이는 중일 수 있는 것의 key. 줄이는 동안은 도는 표시 대신 어디까지 했는지(고리)와 ✕ 를 같은 알약에 보여요 · failed: 보내지 못함 · queued: 연결되면 저절로 보냄 · onRetry: 없으면 ↻ 를 두지 않아요 · blocked: 지금은 다시 보낼 수 없음 */
export default function SendState({ failed = false, queued = false, onRetry = null, onDiscard = null, blocked = false, fits = NONE }) {
  const { t } = useT();
  const part = useFit(fits);
  if (!failed && !queued && part != null) return (
    <span className="send-state">
      <span className="send-pill going">
        <span className="send-part" role="progressbar" aria-label={t('chat.msg.pending.sending')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><PartRing part={part} size={18} /></span>
        {onDiscard ? <button type="button" className="send-drop" aria-label={t('chat.msg.sendStop')} onClick={onDiscard}><Icon.Close size={15} /></button> : null}
      </span>
    </span>
  );
  if (queued) return (
    <span className="send-state" role="status">
      <span className="send-pill">
        <span className="send-wait" role="img" aria-label={t('chat.msg.pending.queued')}><Icon.Clock size={15} /></span>
        {onDiscard ? <button type="button" className="send-drop" aria-label={t('chat.msg.sendDrop')} onClick={onDiscard}><Icon.Close size={15} /></button> : null}
      </span>
    </span>
  );
  if (!failed) return <span className="send-state"><i className="spin sm" aria-hidden="true" /><span className="sr-only">{t('chat.msg.pending.sending')}</span></span>;
  return (
    <span className="send-state" role="alert">
      <span className="send-pill">
        {onRetry ? <button type="button" className="send-retry" aria-label={t('chat.msg.sendRetry')} disabled={blocked} onClick={onRetry}><Icon.Refresh size={15} /></button> : null}
        {onDiscard ? <button type="button" className="send-drop" aria-label={t('chat.msg.sendDrop')} onClick={onDiscard}><Icon.Close size={15} /></button> : null}
      </span>
    </span>
  );
}

/** 보내지 못한 까닭 한 줄: 사람이 할 일이 있을 때만(연결이 끊긴 것이면 없음) */
export function SendNote({ code, error }) {
  const { t } = useT();
  const text = failReason({ code, error }, t);
  return text ? <p className="send-note" role="alert">{text}</p> : null;
}

/** 방금 보내지 못한 글(맨 아래 줄)의 ↻ | ✕ 와 까닭 한 줄이 기록 칸(scroller) 안에 다 보이는지. 까닭 줄이 없거나, 위로 올려 보는 중이거나, 다른 화면·시트에 덮였으면 false */
export function noteInView(scroller) {
  const row = [...(scroller?.querySelectorAll('.ai-row.me.failed') || [])].at(-1);
  const note = row?.querySelector('.send-note');
  if (!note) return false;
  const a = note.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  return row.querySelector('.send-state').getBoundingClientRect().top >= box.top && a.bottom <= box.bottom + 1 && note.contains(document.elementFromPoint((a.left + a.right) / 2, (a.top + a.bottom) / 2));
}

/** ✕ 를 누른 뒤의 알림(going: 보내는 중이던 것을 그만둠): 두 단추가 가까워 잘못 누르기 쉬우니 [되돌리기]를 함께 보여요. */
export const dropped = (toast, t, undo, going = false) => { if (undo) toast?.(t(going ? 'chat.msg.sendStopped' : 'chat.msg.sendDropped'), '', { action: { label: t('chat.msg.sendUndo'), onClick: undo } }); };
