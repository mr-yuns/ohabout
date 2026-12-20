import React, { useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { taskCounts, TASK_STATUS } from '@app/lib/flow.js';
import { outcomeLabel, whenText } from '@app/lib/format.js';
import { roleLabel, stageLabelOf } from '@app/lib/stages.js';
import { quoteWho } from '@core/quotes.mjs';
import { handoffSummary, nominateBody, stageAssignmentView } from '@app/lib/stageAssignment.js';
import { Avatar, Busy, Sheet, SheetAction, errorText, haptic } from './parts.jsx';

function HandoffSummary({ snap, onJump }) {
  const { t } = useT();
  const { tasks, decisions, artifacts, files, shared, prior } = handoffSummary(snap);
  const decisionRows = rows => rows.map(d => <SheetAction key={'d' + d.id} sub={[outcomeLabel(d.decisionKind, d.outcome, d.choice), d.answerEdited && t('chat.msg.answerEditedAfter')].filter(Boolean).join(' · ')} onClick={() => onJump(d.requestId)}>{d.title}</SheetAction>);
  const sharedRows = rows => rows.map(x => <SheetAction key={'s' + x.id} sub={[quoteWho(x.who, t), whenText(x.at), '#' + x.id].filter(Boolean).join(' · ')} onClick={() => onJump(x.id)}>{x.title}</SheetAction>);
  const fileRows = rows => rows.map(f => <SheetAction key={`${f.messageId}:${f.id}`} icon="Doc" sub={[f.author, whenText(f.at), '#' + f.messageId].filter(Boolean).join(' · ')} onClick={() => onJump(f.messageId)}>{f.name}</SheetAction>);
  const priorStage = prior && (snap.room.stages?.find(s => s.id === prior.stageId) || (prior.label ? { label: prior.label } : null));
  return <>
    <p className="sheet-label">{t('flow.assignment.summary')}</p>
    <p className="sheet-note confirm-note">{t('flow.assignment.scope')}</p>
    {tasks.length > 0 && <p className="sheet-label">{t('flow.assignment.progress', taskCounts(tasks))}</p>}
    {tasks.map(x => {
      const detail = x.handoff || x.waitReason || (x.status === 'done' && x.note);
      return <p className="sheet-note confirm-note" key={x.id}>{TASK_STATUS[x.status]} · {x.ownerName && x.ownerName + ' · '}{x.title}{detail && <><br />{detail}</>}</p>;
    })}
    {decisions.length > 0 && <p className="sheet-label">{t('room.info.decisionLog')}</p>}
    {decisionRows(decisions)}
    {(artifacts.length > 0 || files.length > 0) && <p className="sheet-label">{t('room.info.materials')}</p>}
    {artifacts.map(a => a.url ? <SheetAction key={a.id} icon="Out" onClick={() => window.room.openExternal(a.url)}>{a.title}</SheetAction>
      : <p key={a.id} className="sheet-note confirm-note">{a.title}</p>)}
    {fileRows(files)}
    {shared.length > 0 && <p className="sheet-label">{t('flow.assignment.shared')}</p>}
    {sharedRows(shared)}
    {prior && <p className="sheet-label">{priorStage ? t('flow.assignment.prior', { label: stageLabelOf(priorStage, t) }) : t('flow.assignment.priorPlain')}</p>}
    {prior && <>{decisionRows(prior.decisions)}{sharedRows(prior.shared)}{fileRows(prior.files)}</>}
    {!tasks.length && !decisions.length && !artifacts.length && !files.length && !shared.length && !prior && <p className="sheet-note confirm-note">{t('flow.assignment.empty')}</p>}
  </>;
}

export default function StageAssignment({ snap, user, stage, room, onUpdate, onJump, toast, refresh }) {
  const { t } = useT();
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  // 지목할 사람을 고른 뒤 권할 시작 방식을 고르는 둘째 단계(나를 고르면 건너뜀)
  const [pick, setPick] = useState(null);
  const info = snap.room;
  const view = stageAssignmentView(snap, stage, user, t);
  if (!view) return null;
  const { ownerId, nextId, byId, mode, revision, mine, canCancel, choices, name, label, suggest, status } = view;
  const picked = choices.find(m => m.userId === pick);
  const closePick = () => { setPicking(false); setPick(null); };

  async function submit(action, targetId, suggested) {
    if (busy) return;
    setBusy(true);
    try {
      const { room: updated } = await room.api('POST', `/api/rooms/${info.id}/stage/assignment`, {
        stageId: stage.id, stageSeq: info.stageSeq, revision, action, ...(action === 'nominate' ? nominateBody(targetId, suggested, user.id) : {}),
      });
      if (updated?.id === info.id) onUpdate(updated);
      haptic('ok');
    } catch (e) {
      toast(errorText(e), 'bad');
      await refresh();
    } finally {
      closePick();
      setBusy(false);
    }
  }

  return <>
    {ownerId && <p className="sheet-label">{t('flow.assignment.owner', { name: name(ownerId) })}</p>}
    {nextId && <p className="sheet-note confirm-note" role="status">{status}</p>}
    {mine && <>
      <p className="sheet-note confirm-note">{t('flow.assignment.help')}</p>
      {(suggest === 'handoff' ? ['handoff', 'fresh'] : ['fresh', 'handoff']).map(way => <Busy key={way} className="sheet-item" disabled={busy} onClick={() => submit(way)}>
        {suggest === way ? <span className="sheet-item-text"><span>{t(`flow.assignment.${way}`)}</span><small>{t('flow.assignment.suggested')}</small></span> : t(`flow.assignment.${way}`)}
      </Busy>)}
    </>}
    {canCancel && <Busy className="sheet-item" disabled={busy} onClick={() => submit('cancel')}>
      {t(mine && byId !== user.id ? 'flow.assignment.decline' : 'flow.assignment.cancel')}
    </Busy>}
    {choices.length > 0 && <SheetAction icon="People" onClick={() => setPicking(true)}>{label}</SheetAction>}
    {ownerId === user.id && mode === 'handoff' && <HandoffSummary snap={snap} onJump={onJump} />}
    <Sheet open={picking} title={picked ? t('flow.assignment.suggestFor', { name: name(picked.userId) }) : label} onClose={closePick}>
      {picked ? <>
        <Busy className="sheet-item" disabled={busy} onClick={() => submit('nominate', picked.userId, 'handoff')}>{t('flow.assignment.suggestHandoff')}</Busy>
        <Busy className="sheet-item" disabled={busy} onClick={() => submit('nominate', picked.userId, 'fresh')}>{t('flow.assignment.suggestFresh')}</Busy>
        <SheetAction onClick={() => setPick(null)}>{t('flow.assignment.pickOther')}</SheetAction>
      </> : <ul className="rows sheet-people">
        {choices.map(m => <li key={m.userId}>
          <Busy className="sheet-person" disabled={busy} onClick={() => (m.userId === user.id ? submit('nominate', m.userId) : setPick(m.userId))}>
            <Avatar id={m.userId} name={m.name} tone={m.tone} photoV={m.photoV} size="md" />
            <span className="sheet-person-text">
              <span className="sheet-person-name">{name(m.userId)}</span>
              <small>{[m.userId === user.id && t('flow.panel.me'), roleLabel(m.role, t)].filter(Boolean).join(' · ')}</small>
            </span>
          </Busy>
        </li>)}
      </ul>}
    </Sheet>
  </>;
}
