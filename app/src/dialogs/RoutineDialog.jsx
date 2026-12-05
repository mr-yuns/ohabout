import React, { useState } from 'react';
import { BusyButton, Confirm, Field, Icon, Modal, Seg, Select } from '../ui.jsx';
import { remindWhen } from '../lib/reminders.js';

// 예약 작업: 홈의 내 대화 하나에 하나, 정한 반복·시각마다 같은 요청을 이 대화의 내 AI에게 보냅니다(저장·실행은 메인 electron/soloRoutine.mjs·main.mjs).
// 대화 정보 칸의 "예약 작업" 구획(RoutineRows)과 두기·바꾸기 창(RoutineDialog)입니다. 결과는 이 대화에만 남습니다.
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const RESULT = { ok: '성공', skipped: '건너뜀', failed: '실패', running: '도는 중' };
const clock = (time) => { const [h, m] = time.split(':').map(Number); return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(m).padStart(2, '0')}`; };
/** "평일 오전 9:00", "매주 월요일 오전 9:00" */
export const routineLabel = (r) => `${r.repeat === 'daily' ? '매일' : r.repeat === 'weekdays' ? '평일' : `매주 ${DAYS[r.day]}요일`} ${clock(r.time)}`;

/** 대화 정보 칸의 예약 작업 구획. routine: 메인이 넘긴 모양(없으면 null). onSave(설정|null) 은 메인에 저장합니다. */
export function RoutineRows({ routine, onSave, onToast }) {
  const [editing, setEditing] = useState(false);
  const [dropAsk, setDropAsk] = useState(false);
  const save = (next) => Promise.resolve(onSave(next)).catch((e) => onToast?.(e.message, null, 'error'));
  return (
    <>
      {!routine ? <p className="hint">정한 시각마다 같은 요청을 이 작업의 에이전트에게 보내요.</p> : (
        <>
          <div className="sinfo-row">
            <Icon.Clock size={14} />
            <span className="sinfo-grow"><span className="sinfo-name">{routineLabel(routine)}</span><span className="sinfo-note">{routine.text}</span></span>
            <span className="sinfo-state">{routine.on ? '켜짐' : '꺼짐'}</span>
          </div>
          <p className="hint">{routine.on && routine.next ? `다음 실행 · ${remindWhen(routine.next)}` : '꺼 두어 돌지 않아요.'}</p>
          {routine.last && <p className="hint">{`마지막 실행 · ${remindWhen(routine.last.at)} · ${RESULT[routine.last.result] || ''}${routine.last.why ? ` · ${routine.last.why}` : ''}`}</p>}
        </>
      )}
      <div className="sinfo-row">
        <button type="button" className="btn sm" onClick={() => setEditing(true)}>{routine ? '바꾸기' : '예약 실행 추가'}</button>
        {routine && <BusyButton className="btn sm text" onClick={() => save({ ...routine, on: !routine.on })}>{routine.on ? '끄기' : '켜기'}</BusyButton>}
        {routine && <button type="button" className="btn sm text" onClick={() => setDropAsk(true)}>삭제</button>}
      </div>
      {editing && <RoutineDialog routine={routine} onClose={() => setEditing(false)} onSave={async (next) => { await onSave(next); setEditing(false); }} />}
      {dropAsk && <Confirm title="이 예약 실행을 삭제할까요?" onClose={() => setDropAsk(false)} onConfirm={async () => { await save(null); setDropAsk(false); }} />}
    </>
  );
}

export default function RoutineDialog({ routine, onClose, onSave }) {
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
      setError(e?.message || '저장하지 못했어요. 다시 시도해 주세요.');
      setBusy(false);
    }
  };
  return (
    <Modal size="sm" title="예약 실행" desc="앱이 켜져 있을 때 정한 시각에 이 작업으로 보내요. 놓친 회차는 다음에 열 때 한 번만 보내요." onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="저장하는 중" disabled={!text.trim()} onClick={save}>저장</BusyButton>
      </>
    )}>
      <Seg cols={3} aria-label="반복" value={repeat} onChange={setRepeat} options={[
        { value: 'daily', label: '매일' }, { value: 'weekdays', label: '평일' }, { value: 'weekly', label: '매주' },
      ]} />
      {repeat === 'weekly' && (
        <Field label="요일" htmlFor="routine-day">
          <Select id="routine-day" value={day} onChange={setDay} options={DAYS.map((d, i) => ({ value: i, label: `${d}요일` }))} />
        </Field>
      )}
      <Field label="시각" htmlFor="routine-time">
        <Select id="routine-time" value={time} onChange={setTime} options={HALF_HOURS.map((t) => ({ value: t, label: clock(t) }))} />
      </Field>
      <Field label="보낼 요청" htmlFor="routine-text">
        <textarea id="routine-text" className="input area" placeholder="예: 작업 폴더에서 어제 바뀐 파일을 정리해 줘" value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}
