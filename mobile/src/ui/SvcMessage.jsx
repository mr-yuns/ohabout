// 채널·다이렉트 메시지의 서비스 봇 글(설계안 2.3 가·7.6, Mac Message.jsx 와 같은 규칙).
// 폰에는 서비스 봇 화면이 없어요(결정 D2). 채널에 올라온 봇 글만 그려요: 봇 얼굴·이름 줄, 진행 카드(상태만 보여 줌).
import React from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { cardOf, chipOf } from '@app/lib/serviceBots.js';
import { clock, initial } from '@app/lib/format.js';
import { failText } from '@app/lib/svcText.js';
import { Icon, Spinner } from './parts.jsx';
import './svcMessage.css';

/** 봇 얼굴: 둥근 네모 + 첫 글자 + 오른쪽 아래 번개(Mac SvcAvatar 와 같은 모양) */
export function SvcFace({ bot, size = 40 }) {
  const { t } = useT();
  const tone = (Number(bot?.id) || 0) % 6;
  return (
    <span className={`svc-face t${tone}`} style={{ '--sz': `${size}px` }} aria-hidden="true">
      {initial(bot?.name || bot?.botName || t('mobile.svc.botFallback'))}
      <i className="svc-face-bolt"><Icon.Bolt size={Math.max(9, Math.round(size * 0.28))} /></i>
    </span>
  );
}

/** 서비스 봇 글의 이름 줄(Mac 과 같은 순서): 봇 이름 · "서비스 봇" · ○○님 · △△님의 요청 · 시각 */
export function SvcHead({ m, people }) {
  const { t } = useT();
  const asked = Number.isSafeInteger(m.meta?.svcAskedBy) && m.meta.svcAskedBy !== m.authorId ? people?.get(m.meta.svcAskedBy)?.name || '' : null;
  return (
    <div className="msg-head svc-head">
      <span className="msg-author">{m.meta.svcBot.name || t('chat.msg.svcBot')}</span>
      <span className="msg-role svc-tag">{t('chat.msg.svcBot')}</span>
      <span className="msg-role">{t('mobile.svc.ownerSuffix', { name: m.authorName })}</span>
      {asked !== null ? <span className="msg-role msg-request">{t('mobile.svc.requestBy', { name: asked.trim() || t('mobile.svc.otherMember') })}</span> : null}
      <time className="msg-time">{clock(m.createdAt)}</time>
    </div>
  );
}

/**
 * 서비스 봇 진행 카드(설계안 7.6): 실행 Mac 이 쓰고 고쳐 가는 글을 상태로 읽어 보여 줘요.
 * 확인 기다림은 상태 한 줄만(허용·거절은 Mac 에서, 결정 D2·D3).
 */
export function SvcRunCard({ m, names, me }) {
  const { t } = useT();
  const card = cardOf(m.body, null, m.l10n);
  const state = card.state === 'plain' ? 'done' : card.state;
  return (
    <div className={`svc-card ${state}`}>
      {state === 'running' ? (
        <>
          <p className="svc-card-h acc"><Spinner small accent /><b>{card.step || t('home.board.working')}</b></p>
          {card.steps.length ? <ul className="svc-steps">{card.steps.map((st, i) => <li key={i}><Icon.Check size={12} />{st}</li>)}</ul> : null}
        </>
      ) : null}
      {state === 'needs_owner' ? (
        <>
          <p className="svc-card-h warn"><Icon.Shield size={15} /><b>{t('chat.msg.waitingOwnerOk')}</b><span>{t('chat.msg.noDeadline')}</span></p>
          {card.step ? <p className="svc-card-p">{card.step}</p> : null}
        </>
      ) : null}
      {state === 'waiting' || state === 'requeued' ? <p className="svc-card-h"><Icon.Clock size={15} /><span>{t('mobile.svc.cardWaitMac')}</span></p> : null}
      {state === 'cancelled' ? <p className="svc-card-h"><Icon.Pause size={15} /><span>{t('chat.msg.runStopped')}</span></p> : null}
      {state === 'failed' ? <p className="svc-card-h bad"><Icon.Close size={15} /><span>{t('mobile.svc.cardFailed', { why: card.error || failText('run_error') })}</span></p> : null}
      {state === 'done' ? (
        <>
          {card.text ? <Markdown text={card.text} names={names} me={me?.name} /> : null}
          {card.chips.length ? (
            <div className="svc-chips">
              {card.chips.map((c, i) => { const x = chipOf(c); return x.url ? <a key={i} className="svc-chip acc" href={x.url} target="_blank" rel="noreferrer">{x.label}</a> : <span key={i} className="svc-chip">{x.label}</span>; })}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
