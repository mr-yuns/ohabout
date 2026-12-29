// 작업 공간에서 말로 바꾼 내 할 일(Mac 의 app/src/components/TaskChangeNote.jsx 와 같은 글·같은 단추): 답 아래 한 줄. 바꾸는 것은 Mac 이 해요(ws.taskChange).
import React, { useState } from 'react';
import { taskChangeView } from '@core/taskChange.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { Busy, Icon, errorText, haptic } from './parts.jsx';
import './taskChange.css';

export default function TaskChangeNote({ e, roomId, remote, toast }) {
  const { t } = useT();
  const [now, setNow] = useState(null); // 막 누른 결과. Mac 의 기록 줄이 다시 오기 전까지
  const [from, setFrom] = useState(e.taskChange);
  if (from !== e.taskChange) { setFrom(e.taskChange); setNow(null); } // 기록 줄이 새로 오면 그것이 기준
  const view = taskChangeView(now || e.taskChange, t);
  if (!view) return null;
  const act = async () => {
    try { setNow(await remote.ws.taskChange(roomId, e.id, view.action)); haptic('ok'); }
    catch (err) { haptic('bad'); toast?.(errorText(err), 'bad'); }
  };
  return (
    <div className={`task-change${view.action === 'apply' ? ' ask' : ''}`} role="status">
      {view.warn || view.action === 'apply' ? <Icon.Info size={18} /> : <Icon.Check size={18} />}
      <div className="task-change-text">
        <span>{view.text}</span>
        {view.rows.length ? <ul>{view.rows.map((r) => <li key={r.id}><span>{r.title}</span><em>{r.to}</em></li>)}</ul> : null}
        {view.note ? <span className="hint">{view.note}</span> : null}
      </div>
      {view.action && remote?.ws?.taskChange ? <Busy className={view.action === 'apply' ? 'btn sm primary' : 'link-btn'} onClick={act}>{t(`flow.taskChange.${view.action}`)}</Busy> : null}
    </div>
  );
}
