// 작업 공간에서 말로 바꾼 내 할 일(core/taskChange.mjs): 답 아래 한 줄. 바꿨으면 [되돌리기], 물어볼 것이면 [바꾸기]. 폰(mobile/src/ui/TaskChangeNote.jsx)과 같은 글·같은 단추예요.
import React, { useState } from 'react';
import { BusyButton, Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { sentenceLines } from '../lib/lines.js';
import { taskChangeView } from '../../core/taskChange.mjs';
import './taskChange.css';

export default function TaskChangeNote({ e, roomId, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const view = taskChangeView(e.taskChange, t);
  if (!view) return null;
  const act = async () => {
    setBusy(true);
    try { await window.room.wsTaskChange(roomId, e.id, view.action); } catch (err) { onToast(err.message, null, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className={`task-change${view.action === 'apply' ? ' ask' : ''}`} role="status">
      {view.warn || view.action === 'apply' ? <Icon.Info size={14} /> : <Icon.Check size={14} />}
      <div className="task-change-text">
        <span>{sentenceLines(view.text)}</span>
        {view.rows.length > 0 && <ul>{view.rows.map((r) => <li key={r.id}><span>{r.title}</span><em>{r.to}</em></li>)}</ul>}
        {view.note && <span className="hint">{sentenceLines(view.note)}</span>}
      </div>
      {view.action && <BusyButton className={view.action === 'apply' ? 'btn sm primary' : 'link-btn'} busy={busy} busyText={t(`flow.taskChange.${view.action}`)} onClick={act}>{t(`flow.taskChange.${view.action}`)}</BusyButton>}
    </div>
  );
}
