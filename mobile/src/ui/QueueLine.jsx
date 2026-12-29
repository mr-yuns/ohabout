// 입력칸 위의 대기 줄: 보낸 요청이 앞의 일을 기다리는 동안 "보낸 요청 N개가 차례를 기다려요  지금 보내기 · 취소".
// 둘 이상이고 Mac 이 요청마다의 글을 보내면(items) 줄을 눌러 펼치고 하나씩 취소해요. 옛 Mac 이면 첫 요청만 취소할 수 있어 그렇게 적어요.
// 멈춘 뒤 보류된 요청(held)은 저절로 가지 않으니 차례를 기다리는 것과 따로, 무엇인지와 [보내기]·[취소]를 늘 보여요(Mac 대기 줄과 같은 말).
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Busy, Icon, haptic } from './parts.jsx';

/** held: 그 가운데 보류된 수 · action: 첫 요청을 지금 보내기 { label, run, pending } 또는 null · onSend(번호): 보류된 요청 보내기 · onCancel(번호): 취소(번호 없이 부르면 첫 요청) 또는 null */
export default function QueueLine({ queued: all, held = 0, items: rows = [], action = null, onSend = null, onCancel = null, disabled = false, lineRef = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const stopped = rows.filter((q) => q.held), items = rows.filter((q) => !q.held);
  const queued = all - Math.max(held, stopped.length); // 차례를 기다리는 수
  const many = queued > 1 && items.length > 1;
  useEffect(() => { if (!many) setOpen(false); }, [many]); // 펼친 것은 그때의 대기에만
  if (!(all > 0)) return null;
  const off = disabled || !!action?.pending;
  const said = t('mobile.aiParts.queued', { n: queued });
  const filesOf = (q) => (q.files ? t('ai.chat.queuedFiles', { n: q.files }) : '');
  const nameOf = (q) => [q.text, filesOf(q)].filter(Boolean).join(' · ') || t('mobile.aiParts.queuedOther');
  const row = (q) => <><span className="ai-queue-text">{q.text || nameOf(q)}</span>{q.text && q.files ? <span className="ai-queue-files">{filesOf(q)}</span> : null}</>; // 긴 글이 잘려도 파일 수는 보이게 따로
  const cancels = !!onCancel && !many && (!rows.length || !!items[0]?.id); // 요청마다의 번호를 아는데 취소할 수 없는 일이면 보이지 않아요
  const cancelOf = (q) => (q.id && onCancel ? <Busy className="link-btn" disabled={off} aria-label={`${nameOf(q)} ${t('common.cancel')}`} onClick={() => onCancel(q.id)}>{t('common.cancel')}</Busy> : null);
  const more = (n) => (n > 0 ? <li><span className="ai-queue-text">{t('session.info.more', { n })}</span></li> : null);
  return (
    <div ref={lineRef} className="ai-queued">
      {stopped.length ? (
        <>
          <div>{t('ai.queue.held')}</div>
          <ul className="ai-queue-list" role="list">
            {stopped.map((q) => (
              <li key={q.id}>
                {row(q)}
                {onSend ? <Busy className="link-btn" disabled={off} aria-label={`${nameOf(q)} ${t('ai.ask.send')}`} onClick={() => onSend(q.id)}>{t('ai.ask.send')}</Busy> : null}
                {cancelOf(q)}
              </li>
            ))}
            {more(held - stopped.length)}
          </ul>
        </>
      ) : null}
      {queued > 0 ? (
        <div className="ai-queued-row">
          {many ? <button type="button" className="ai-queued-more" aria-expanded={open} onClick={() => { haptic('select'); setOpen(!open); }}>{said}<Icon.Chevron size={12} aria-hidden="true" /></button> : <span>{said}</span>}
          {action || cancels ? (
            <span className="ai-queued-acts">
              {action ? <button type="button" className="link-btn" disabled={off} onClick={action.run}>{action.label}</button> : null}
              {action && cancels ? ' · ' : null}
              {cancels ? <Busy className="link-btn" disabled={off} onClick={() => onCancel(items[0]?.id)}>{t(queued > 1 ? 'mobile.aiParts.cancelFirst' : 'common.cancel')}</Busy> : null}
            </span>
          ) : null}
        </div>
      ) : null}
      {many && open ? (
        <ul className="ai-queue-list" role="list">
          {items.map((q, i) => (
            <li key={q.id || `n${i}`}>
              {row(q)}
              {cancelOf(q)}
            </li>
          ))}
          {more(queued - items.length)}
        </ul>
      ) : null}
    </div>
  );
}
