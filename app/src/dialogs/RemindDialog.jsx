import React, { useState } from 'react';
import { BusyButton, Field, Modal, Seg } from '../ui.jsx';
import { inputValue, remindChoices, remindFromInput } from '../lib/reminders.js';

// 다시 알림 시각 고르기: 고른 시각에 이 Mac 이 알리고, 그 글은 "내 차례"의 다시 볼 것에 남습니다(나만 봄, 서버에 올리지 않음).
export default function RemindDialog({ onClose, onSave }) {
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
      setError(e?.message || '다시 알림을 걸지 못했어요. 다시 시도해 주세요.');
      setBusy(false);
    }
  };
  return (
    <Modal size="sm" title="다시 알림" desc="선택한 시각에 이 Mac에서 알려 드려요. 나만 볼 수 있어요." onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="거는 중" disabled={!at} onClick={save}>알림 걸기</BusyButton>
      </>
    )}>
      <Seg cols={2} aria-label="알릴 시각" value={pick} onChange={setPick}
        options={[...choices.map(({ value, label }) => ({ value, label })), { value: 'custom', label: '직접 선택' }]} />
      {pick === 'custom' && (
        <Field label="날짜와 시각" htmlFor="remind-at" hint={custom && !at ? '지금보다 뒤의 시각을 선택해 주세요.' : undefined}>
          <input id="remind-at" type="datetime-local" className="input" min={inputValue(now)} value={custom} onChange={(e) => setCustom(e.target.value)} />
        </Field>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}
