import React, { useState } from 'react';
import { useRowGuard } from '../lib/rowGuard.js';
import { BusyButton, Confirm, Field, Modal, RetryButton, Seg, Tip } from '../ui.jsx';
import { remindFromInput } from '../lib/reminders.js';
import { scheduleChoices } from '../lib/scheduled.js';
import WhenFields from '../components/WhenFields.jsx';
import { tomorrowNine } from '../lib/whenDays.js';
import { useT } from '../lib/i18n.jsx';
import { whenText } from '../lib/format.js';

// 예약 전송 시각 고르기: 다시 알림의 시각 고르기(RemindDialog)와 같은 모양입니다. 고른 시각에 이 Mac 의 앱이 대신 보냅니다.
export default function ScheduleDialog({ onClose, onSave }) {
  const { t } = useT();
  const [now] = useState(() => new Date());
  const choices = scheduleChoices(now);
  const [pick, setPick] = useState('tomorrow');
  const [custom, setCustom] = useState(() => tomorrowNine(now));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 20분 뒤는 누른 때 기준입니다(창을 오래 열어 두어도 밀리지 않게).
  const atFrom = (base) => (pick === 'custom' ? remindFromInput(custom, base) : scheduleChoices(base).find((c) => c.value === pick)?.at.toISOString() || null);
  const at = atFrom(now);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await onSave(atFrom(new Date()));
    } catch (e) {
      setError(e?.message || t('chat.schedule.fail'));
      setBusy(false);
    }
  };
  // 꺼진 [예약]에는 까닭 말풍선
  const saveBtn = (why) => <BusyButton className="btn primary" busy={busy} busyText={t('chat.schedule.saving')} disabled={!at} aria-describedby={why} onClick={save}>{t('chat.schedule.save')}</BusyButton>;
  return (
    <Modal size="sm" title={t('chat.schedule.title')} desc={t('chat.schedule.desc')} onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        {at ? saveBtn() : <Tip text={t('chat.schedule.future')}>{saveBtn}</Tip>}
      </>
    )}>
      <Seg cols={2} aria-label={t('chat.schedule.when')} value={pick} onChange={setPick}
        options={[...choices.map(({ value, label }) => ({ value, label })), { value: 'custom', label: t('chat.schedule.custom') }]} />
      {pick === 'custom' && (
        <Field label={t('chat.schedule.dateTime')} hint={custom && !at ? t('chat.schedule.future') : undefined}>
          <WhenFields value={custom} now={now} disabled={busy} onChange={setCustom} />
        </Field>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

// 이 채널에 예약한 메시지 목록: 시각·내용을 보고 지금 보내기(보내지 못한 것은 다시 보내기)·입력칸으로 되돌리기·삭제를 합니다.
// 수정은 입력칸으로 되돌려 고쳐 쓴 뒤 다시 예약합니다.
export function ScheduledListDialog({ items, onClose, onSendNow, onBack, onDelete }) {
  const { t } = useT();
  const [dropAsk, setDropAsk] = useState(null);
  const guard = useRowGuard(items.map((x) => x.id).join(' ')); // 보낸 줄이 사라져 올라온 다음 예약 글까지 이어서 보내지 않게(MR-29)
  const now = new Date();
  return (
    <Modal title={t('chat.schedule.listTitle')} size="lg" onClose={onClose}>
      {!items.length && <p className="hint">{t('chat.schedule.none')}</p>}
      {items.length > 0 && (
        <ul className="bookmark-list" {...guard}>
          {items.map((item) => {
            const sending = item.state === 'sending';
            return (
              <li key={item.id} className="bookmark-row">
                <div className="grow">
                  <span className="bookmark-head">
                    <b>{whenText(item.at, now)}</b>
                    <span>{sending ? t('chat.schedule.sending') : item.state === 'failed' ? t('chat.schedule.failed') : t('chat.schedule.pending')}</span>
                  </span>
                  <span className="bookmark-body">{item.text}</span>
                  {item.state === 'failed' && item.error && <span className="error-text">{item.error}</span>}
                </div>
                {item.state === 'failed'
                  ? <RetryButton disabled={sending} onClick={() => onSendNow(item)}>{t('chat.schedule.resend')}</RetryButton>
                  : <BusyButton className="btn sm" disabled={sending} onClick={() => onSendNow(item)}>{t('chat.schedule.sendNow')}</BusyButton>}
                <BusyButton className="btn sm text" disabled={sending} onClick={() => onBack(item)}>{t('chat.schedule.back')}</BusyButton>
                <button type="button" className="btn sm text" disabled={sending} onClick={() => setDropAsk(item)}>{t('common.delete')}</button>
              </li>
            );
          })}
        </ul>
      )}
      {dropAsk && (
        <Confirm title={t('chat.schedule.dropAsk')} onClose={() => setDropAsk(null)} onConfirm={async () => { await onDelete(dropAsk); setDropAsk(null); }} />
      )}
    </Modal>
  );
}
