import React, { useState } from 'react';
import { BusyButton, Field, Modal, Seg } from '../ui.jsx';
import { inputValue, remindChoices, remindFromInput } from '../lib/reminders.js';
import { useT } from '../lib/i18n.jsx';

// 다시 알림 시각 고르기: 고른 시각에 이 Mac 이 알리고, 그 글은 "내 차례"의 다시 볼 것에 남습니다(나만 봄, 서버에 올리지 않음).
export default function RemindDialog({ onClose, onSave }) {
  const { t } = useT();
  const [now] = useState(() => new Date());
  const choices = remindChoices(now);
  const [pick, setPick] = useState('1h');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 20분 뒤·1시간 뒤 같은 것은 누른 때 기준입니다(창을 오래 열어 두어도 밀리지 않게).
  const atFrom = (base) => (pick === 'custom' ? remindFromInput(custom, base) : remindChoices(base).find((c) => c.value === pick)?.at.toISOString() || null);
  const at = atFrom(now);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await onSave(atFrom(new Date()));
    } catch (e) {
      setError(e?.message || t('chat.remind.fail'));
      setBusy(false);
    }
  };
  return (
    <Modal size="sm" title={t('chat.remind.title')} desc={t('chat.remind.desc')} onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('chat.remind.saving')} disabled={!at} onClick={save}>{t('chat.remind.save')}</BusyButton>
      </>
    )}>
      <Seg cols={2} aria-label={t('chat.remind.when')} value={pick} onChange={setPick}
        options={[...choices.map(({ value, label }) => ({ value, label })), { value: 'custom', label: t('chat.schedule.custom') }]} />
      {pick === 'custom' && (
        <Field label={t('chat.schedule.dateTime')} htmlFor="remind-at" hint={custom && !at ? t('chat.schedule.future') : undefined}>
          <input id="remind-at" type="datetime-local" className="input" min={inputValue(now)} value={custom} onChange={(e) => setCustom(e.target.value)} />
        </Field>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}
