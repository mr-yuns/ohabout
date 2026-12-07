import React, { useState } from 'react';
import { BusyButton, Confirm, Field, Icon, Modal, Seg, Select } from '../ui.jsx';
import { remindWhen } from '../lib/reminders.js';
import { clock as clockText } from '../lib/format.js';
import { t } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';

// 예약 작업: 홈의 내 대화 하나에 하나, 정한 반복·시각마다 같은 요청을 이 대화의 내 AI에게 보냅니다(저장·실행은 메인 electron/soloRoutine.mjs·main.mjs).
// 대화 정보 칸의 "예약 작업" 구획(RoutineRows)과 두기·바꾸기 창(RoutineDialog)입니다. 결과는 이 대화에만 남습니다.
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const RESULT = { ok: 'ok', skipped: 'skipped', failed: 'failed', running: 'running' };
const clock = (time) => { const [h, m] = time.split(':').map(Number); return clockText(new Date(2000, 0, 1, h, m)); };
const dayName = (d) => t(`time.weekday.${d}`);
/** "평일 오전 9:00", "매주 월요일 오전 9:00" */
export const routineLabel = (r) => `${r.repeat === 'daily' ? t('session.routine.daily') : r.repeat === 'weekdays' ? t('session.routine.weekdays') : t('session.routine.weeklyOn', { day: dayName(r.day) })} ${clock(r.time)}`;

/** 대화 정보 칸의 예약 작업 구획. routine: 메인이 넘긴 모양(없으면 null). onSave(설정|null) 은 메인에 저장합니다. */
export function RoutineRows({ routine, onSave, onToast }) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const [dropAsk, setDropAsk] = useState(false);
  const save = (next) => Promise.resolve(onSave(next)).catch((e) => onToast?.(e.message, null, 'error'));
  return (
    <>
      {!routine ? <p className="hint">{t('session.routine.intro')}</p> : (
        <>
          <div className="sinfo-row">
            <Icon.Clock size={14} />
            <span className="sinfo-grow"><span className="sinfo-name">{routineLabel(routine)}</span><span className="sinfo-note">{routine.text}</span></span>
            <span className="sinfo-state">{routine.on ? t('session.routine.on') : t('session.routine.off')}</span>
          </div>
          <p className="hint">{routine.on && routine.next ? t('session.routine.next', { when: remindWhen(routine.next) }) : t('session.routine.paused')}</p>
          {routine.last && <p className="hint">{`${t('session.routine.last', { when: remindWhen(routine.last.at) })} · ${RESULT[routine.last.result] ? t(`session.routine.result.${RESULT[routine.last.result]}`) : ''}${routine.last.why ? ` · ${routine.last.why}` : ''}`}</p>}
        </>
      )}
      <div className="sinfo-row">
        <button type="button" className="btn sm" onClick={() => setEditing(true)}>{routine ? t('session.routine.change') : t('session.routine.add')}</button>
        {routine && <BusyButton className="btn sm text" onClick={() => save({ ...routine, on: !routine.on })}>{routine.on ? t('session.routine.turnOff') : t('session.routine.turnOn')}</BusyButton>}
        {routine && <button type="button" className="btn sm text" onClick={() => setDropAsk(true)}>{t('common.delete')}</button>}
      </div>
      {editing && <RoutineDialog routine={routine} onClose={() => setEditing(false)} onSave={async (next) => { await onSave(next); setEditing(false); }} />}
      {dropAsk && <Confirm title={t('session.routine.dropAsk')} onClose={() => setDropAsk(false)} onConfirm={async () => { await save(null); setDropAsk(false); }} />}
    </>
  );
}

export default function RoutineDialog({ routine, onClose, onSave }) {
  const { t } = useT();
  const [repeat, setRepeat] = useState(routine?.repeat || 'weekdays');
  const [day, setDay] = useState(routine?.day ?? 1);
  const [time, setTime] = useState(routine?.time || '09:00');
  const [text, setText] = useState(routine?.text || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await onSave({ repeat, ...(repeat === 'weekly' ? { day } : {}), time, text, on: routine ? routine.on : true });
    } catch (e) {
      setError(e?.message || t('session.routine.saveFailed'));
      setBusy(false);
    }
  };
  return (
    <Modal size="sm" title={t('session.routine.title')} desc={t('session.routine.desc')} onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('session.routine.saving')} disabled={!text.trim()} onClick={save}>{t('common.save')}</BusyButton>
      </>
    )}>
      <Seg cols={3} aria-label={t('session.routine.repeat')} value={repeat} onChange={setRepeat} options={[
        { value: 'daily', label: t('session.routine.daily') }, { value: 'weekdays', label: t('session.routine.weekdays') }, { value: 'weekly', label: t('session.routine.weekly') },
      ]} />
      {repeat === 'weekly' && (
        <Field label={t('session.routine.day')} htmlFor="routine-day">
          <Select id="routine-day" value={day} onChange={setDay} options={DAYS.map((d, i) => ({ value: i, label: dayName(d) }))} />
        </Field>
      )}
      <Field label={t('session.routine.time')} htmlFor="routine-time">
        <Select id="routine-time" value={time} onChange={setTime} options={HALF_HOURS.map((hm) => ({ value: hm, label: clock(hm) }))} />
      </Field>
      <Field label={t('session.routine.request')} htmlFor="routine-text">
        <textarea id="routine-text" className="input area" placeholder={t('session.routine.placeholder')} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}
