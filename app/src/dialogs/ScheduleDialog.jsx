import React, { useState } from 'react';
import { BusyButton, Confirm, Field, Modal, Seg } from '../ui.jsx';
import { inputValue, remindFromInput, remindWhen } from '../lib/reminders.js';
import { scheduleChoices } from '../lib/scheduled.js';

// 예약 전송 시각 고르기: 다시 알림의 시각 고르기(RemindDialog)와 같은 모양입니다. 고른 시각에 이 Mac 의 앱이 대신 보냅니다.
export default function ScheduleDialog({ onClose, onSave }) {
  const [now] = useState(() => new Date());
  const choices = scheduleChoices(now);
  const [pick, setPick] = useState('tomorrow');
  const [custom, setCustom] = useState('');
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
      setError(e?.message || '예약하지 못했어요. 다시 시도해 주세요.');
      setBusy(false);
    }
  };
  return (
    <Modal size="sm" title="예약 전송" desc="선택한 시각에 이 Mac의 앱이 보내요. 앱이 닫혀 있으면 다음에 열 때 보내요." onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="예약하는 중" disabled={!at} onClick={save}>예약하기</BusyButton>
      </>
    )}>
      <Seg cols={2} aria-label="보낼 시각" value={pick} onChange={setPick}
        options={[...choices.map(({ value, label }) => ({ value, label })), { value: 'custom', label: '직접 선택' }]} />
      {pick === 'custom' && (
        <Field label="날짜와 시각" htmlFor="schedule-at" hint={custom && !at ? '지금보다 뒤의 시각을 선택해 주세요.' : undefined}>
          <input id="schedule-at" type="datetime-local" className="input" min={inputValue(now)} value={custom} onChange={(e) => setCustom(e.target.value)} />
        </Field>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

// 이 채널에 예약한 메시지 목록: 시각·내용을 보고 지금 보내기(보내지 못한 것은 다시 보내기)·입력칸으로 되돌리기·삭제를 합니다.
// 수정은 입력칸으로 되돌려 고쳐 쓴 뒤 다시 예약합니다.
export function ScheduledListDialog({ items, onClose, onSendNow, onBack, onDelete }) {
  const [dropAsk, setDropAsk] = useState(null);
  const now = new Date();
  return (
    <Modal title="예약한 메시지" desc="보내기 전까지 이 Mac에만 있어요." size="lg" onClose={onClose}>
      {!items.length && <p className="hint">예약한 메시지가 없어요.</p>}
      {items.length > 0 && (
        <ul className="bookmark-list">
          {items.map((item) => {
            const sending = item.state === 'sending';
            return (
              <li key={item.id} className="bookmark-row">
                <div className="grow">
                  <span className="bookmark-head">
                    <b>{remindWhen(item.at, now)}</b>
                    <span>{sending ? '보내는 중' : item.state === 'failed' ? '보내지 못함' : '보낼 예정'}</span>
                  </span>
                  <span className="bookmark-body">{item.text}</span>
                  {item.state === 'failed' && item.error && <span className="error-text">{item.error}</span>}
                </div>
                <BusyButton className="btn sm" disabled={sending} onClick={() => onSendNow(item)}>{item.state === 'failed' ? '다시 보내기' : '지금 보내기'}</BusyButton>
                <BusyButton className="btn sm text" disabled={sending} onClick={() => onBack(item)}>입력칸으로 되돌리기</BusyButton>
                <button type="button" className="btn sm text" disabled={sending} onClick={() => setDropAsk(item)}>삭제</button>
              </li>
            );
          })}
        </ul>
      )}
      {dropAsk && (
        <Confirm title={'이 예약 메시지를 삭제할까요?\n되돌릴 수 없어요.'} onClose={() => setDropAsk(null)} onConfirm={async () => { await onDelete(dropAsk); setDropAsk(null); }} />
      )}
    </Modal>
  );
}
