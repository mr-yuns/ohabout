import React, { useState } from 'react';
import { BusyButton, Field, Modal } from '../ui.jsx';
import { remindFromInput } from '../lib/reminders.js';
import WhenFields from '../components/WhenFields.jsx';
import { tomorrowNine } from '../lib/whenDays.js';
import { useT } from '../lib/i18n.jsx';

// 다시 알림 › 직접 선택: 날짜와 시각만 고르는 작은 창. 20분 뒤·1시간 뒤 같은 것은 메시지 ⋯ › 다시 알림의 옆 메뉴에서 바로 걸어요(Message.jsx ActionMenu).
// 고른 시각에 이 Mac 이 알리고, 그 글은 "내 차례"의 다시 볼 것에 남습니다(나만 봄, 서버에 올리지 않음).
export default function RemindDialog({ onClose, onSave }) {
  const { t } = useT();
  const [now] = useState(() => new Date());
  const [custom, setCustom] = useState(() => tomorrowNine(now));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const at = remindFromInput(custom, now);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await onSave(remindFromInput(custom, new Date()));
    } catch (e) {
      setError(e?.message || t('chat.remind.fail'));
      setBusy(false);
    }
  };
  return (
    <Modal size="sm" title={t('chat.remind.title')} onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('chat.remind.saving')} disabled={!at} why={t(custom ? 'chat.schedule.future' : 'common.need.time')} onClick={save}>{t('chat.remind.save')}</BusyButton>
      </>
    )}>
      <Field label={t('chat.schedule.dateTime')} hint={custom && !at ? t('chat.schedule.future') : undefined}>
        <WhenFields value={custom} now={now} disabled={busy} onChange={setCustom} />
      </Field>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}
