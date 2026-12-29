import React, { useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Confirm, Icon, Modal, Toggle } from '../ui.jsx';
import WhenPicker from '../components/WhenPicker.jsx';
import { useAgentSlash } from '../components/AgentSlash.jsx';
import { routineEnd, routineLabel, routineLine } from '../lib/routineText.js';
import { useT } from '../lib/i18n.jsx';

// 되풀이(예약 작업): 홈의 내 대화 하나에 하나, 정한 때마다 같은 요청을 이 대화의 내 AI에게 보냅니다(저장·실행은 메인 electron/soloRoutine.mjs·main.mjs).
// 만드는 곳은 작업 ⋯ 메뉴의 "정해진 시각에 되풀이하기", 만든 뒤에는 작업 정보 칸의 한 줄(RoutineRow)입니다. 결과는 이 대화에만 남습니다.
const EVERY = { daily: 'day', weekdays: 'weekdays', weekly: 'week', days: 'days' };
const REPEAT = Object.fromEntries(Object.entries(EVERY).map(([k, v]) => [v, k]));
/** 작업 정보 칸의 되풀이: 때와 다음 실행 한 줄 · 시킨 일 · (잘 끝나지 않았으면) 언제 왜 · 켜기 스위치. 누르면 고치는 창. onSave(설정|null) 은 메인에 저장합니다. task: 그 작업 { key, ai }("/" 목록) */
export function RoutineRow({ routine, task, onSave, onToast }) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const label = routineLabel(routine);
  const line = routineLine(routine);
  const end = routineEnd(routine);
  return (
    <>
      <div className="sinfo-routine">
        <button type="button" className="sinfo-line two" aria-label={[t('session.routine.editOf', { when: line }), routine.text, end?.text].filter(Boolean).join(', ')} onClick={() => setEditing(true)}>
          <Icon.Clock size={14} />
          <span className="sinfo-grow">
            <span className="sinfo-line-t" title={line}>{line}</span>
            <span className="sinfo-note"><span title={routine.text}>{routine.text}</span></span>
            {end && <span className={`sinfo-note why${end.bad ? ' bad' : ''}`}>{end.text}</span>}
          </span>
        </button>
        <Toggle checked={routine.on} label={label} onChange={() => Promise.resolve(onSave({ ...routine, on: !routine.on })).catch((e) => onToast?.(e.message, null, 'error'))} />
      </div>
      {editing && <RoutineDialog routine={routine} task={task} onClose={() => setEditing(false)} onSave={async (next) => { await onSave(next); setEditing(false); }} />}
    </>
  );
}

export default function RoutineDialog({ routine, initial = null, task = null, onClose, onSave }) {
  const { t } = useT();
  const from = routine || initial;
  const [first] = useState({ every: EVERY[from?.repeat] || 'weekdays', day: from?.day ?? 1, days: from?.days || [], time: from?.time || '09:00' });
  const [when, setWhen] = useState(first);
  const [text, setText] = useState(from?.text || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dropAsk, setDropAsk] = useState(false);
  // 적은 말은 그 작업에 그대로 보내져서, 작업 입력칸처럼 "/"로 명령·스킬·MCP 를 골라요
  const input = useRef(null);
  const slash = useAgentSlash({ ai: task?.ai || '', scope: task?.key || '', load: task ? () => window.room.soloCommands(task.key) : null, text, setText, input });
  const send = async (next) => {
    setBusy(true);
    setError('');
    try {
      await onSave(next);
    } catch (e) {
      setError(e?.message || t('session.routine.saveFailed'));
      setBusy(false);
    }
  };
  const save = () => send({ repeat: REPEAT[when.every], ...(when.every === 'week' ? { day: when.day } : when.every === 'days' ? { days: when.days } : {}), time: when.time, text: text.trim(), on: routine ? routine.on : true });
  return (
    <Modal title={t('session.routine.menu')} onClose={onClose} dirty={text !== (from?.text || '') || JSON.stringify(when) !== JSON.stringify(first) || undefined} foot={(close) => (
      <>
        {routine && <button type="button" className="btn text danger-text foot-left" disabled={busy} onClick={() => setDropAsk(true)}>{t('common.delete')}</button>}
        <button type="button" className="btn text" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('session.routine.saving')} disabled={!text.trim() || !when.time} why={t(when.time ? 'common.need.text' : 'common.need.time')} onClick={save}>{t('common.save')}</BusyButton>
      </>
    )}>
      <div className="routine-form">
        <div><label className="routine-q" htmlFor="routine-text">{t('session.routine.qWhat')}</label>
          <div className="routine-field">{slash.menu}<div className={slash.className}>{slash.layer}
            <AutoTextarea ref={input} id="routine-text" className="input area" min={92} max={220} autoFocus placeholder={t('session.routine.placeholder')} {...slash.props} onKeyDown={slash.key} onChange={(e) => slash.change(e.target)} />
          </div></div></div>
        <div><span className="routine-q">{t('session.routine.qWhen')}</span>
          <WhenPicker value={when} onChange={setWhen}><p className="when-next">{t('session.routine.macNote')}</p></WhenPicker></div>
        {error && <p className="error-text" role="alert">{error}</p>}
      </div>
      {dropAsk && <Confirm title={t('session.routine.dropAsk')} danger confirmLabel={t('common.delete')} onClose={() => setDropAsk(false)} onConfirm={async () => { setDropAsk(false); await send(null); }} />}
    </Modal>
  );
}
