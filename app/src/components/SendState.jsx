// 내 말풍선 왼쪽에 붙는 보내기 상태 하나(채널·DM·스레드가 함께 씀, D-19): 보내는 중이면 작은 도는 표시, 보내지 못했으면 ↻ | ✕ 알약,
// 연결을 기다리면 시계 | ✕ 알약. 모두 같은 자리라 상태가 바뀌어도 글이 밀리지 않아요. 까닭은 사람이 할 일이 있을 때만 말풍선 아래 한 줄로(SendNote).
// iPhone 의 mobile/src/ui/SendState.jsx 와 같은 모양이에요.
import React from 'react';
import { useT } from '../lib/i18n.jsx';
import { failReason } from '../lib/outbox.js';
import { useFit } from '../lib/videoFit.js';
import PartRing from './PartRing.jsx';
import { Icon, IconButton, Tip } from '../ui.jsx';
import './sendState.css';

const NONE = [];
/** fits: 이 글의 첨부 가운데 줄이는 중일 수 있는 것의 key. 줄이는 동안은 도는 표시 대신 어디까지 했는지(고리)와 ✕ 를 같은 알약에 보여요 · state: 'sending' | 'queued'(연결되면 보냄) | 'failed' · onRetry: 없으면 ↻ 를 두지 않아요 */
export default function SendState({ state, onRetry = null, onDiscard = null, fits = NONE }) {
  const { t } = useT();
  const part = useFit(fits);
  if (state === 'sending' && part != null) return (
    <span className="send-state">
      <span className="send-pill going">
        <Tip text={t('chat.msg.pending.sending')}>{() => <span className="send-wait" role="progressbar" aria-label={t('chat.msg.pending.sending')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><PartRing part={part} size={16} /></span>}</Tip>
        {onDiscard && <IconButton label={t('chat.msg.sendStop')} onClick={onDiscard}><Icon.Close size={13} /></IconButton>}
      </span>
    </span>
  );
  if (state === 'sending') return <span className="send-state" title={t('chat.msg.pending.sending')}><i className="spin sm" aria-hidden="true" /><span className="sr-only">{t('chat.msg.pending.sending')}</span></span>;
  const failed = state === 'failed';
  return (
    <span className="send-state" role={failed ? 'alert' : 'status'}>
      <span className="send-pill">
        {!failed ? <Tip text={t('chat.msg.pending.queued')}>{() => <span className="send-wait" role="img" aria-label={t('chat.msg.pending.queued')}><Icon.Clock size={13} /></span>}</Tip>
          : onRetry ? <IconButton label={t('chat.msg.sendRetry')} onClick={onRetry}><Icon.Refresh size={13} /></IconButton> : null}
        {onDiscard && <IconButton label={t('chat.msg.sendDrop')} onClick={onDiscard}><Icon.Close size={13} /></IconButton>}
      </span>
    </span>
  );
}

/** 보내지 못한 까닭 한 줄: 사람이 할 일이 있을 때만(연결이 끊긴 것이면 없음). */
export function SendNote({ code, error }) {
  const { t } = useT();
  const text = failReason({ code, error }, t);
  return text ? <p className="send-note">{text}</p> : null;
}
