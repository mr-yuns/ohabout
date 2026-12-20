import React, { useState } from 'react';
import { BusyButton, Icon, Menu, MenuItem } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { externalLinkProps } from '../lib/externalLink.js';
import { outcomeLabel, whenText } from '../lib/format.js';
import { taskCounts, TASK_STATUS } from '../lib/flow.js';
import { handoffSummary, newerAssignment, nominateBody, stageAssignmentView } from '../lib/stageAssignment.js';
import { stageLabelOf } from '../lib/stages.js';
import { quoteWho } from '../../core/quotes.mjs';
import './stageAssignment.css';

function HandoffSummary({ snap, onJump }) {
  const { t } = useT();
  const { tasks, decisions, artifacts, files, shared, prior } = handoffSummary(snap);
  const decisionRows = rows => rows.map(d => <li key={'d' + d.id}><button className="link-btn" type="button" onClick={() => onJump(d.requestId)}>{d.title}</button>
    {' · '}{outcomeLabel(d.decisionKind, d.outcome, d.choice)}{d.answerEdited && ` · ${t('chat.msg.answerEditedAfter')}`}</li>);
  const sharedRows = rows => rows.map(x => <li key={'s' + x.id}><button type="button" className="link-btn" onClick={() => onJump(x.id)}>{x.title}</button>
    <p className="hint">{[quoteWho(x.who, t), whenText(x.at), '#' + x.id].filter(Boolean).join(' · ')}</p></li>);
  const fileRows = rows => rows.map(f => <li key={`${f.messageId}:${f.id}`}><button type="button" className="link-btn" onClick={() => onJump(f.messageId)}>{f.name}</button>
    <p className="hint">{[f.author, whenText(f.at), '#' + f.messageId].filter(Boolean).join(' · ')}</p></li>);
  const priorStage = prior && (snap.room.stages?.find(s => s.id === prior.stageId) || (prior.label ? { label: prior.label } : null));
  return <details className="stage-handoff" open>
    <summary>{t('flow.assignment.summary')}</summary>
    <p className="hint">{t('flow.assignment.scope')}</p>
    {tasks.length > 0 && <><strong>{t('flow.assignment.progress', taskCounts(tasks))}</strong>
      <ul>{tasks.map(x => <li key={x.id}>{TASK_STATUS[x.status]} · {x.ownerName && x.ownerName + ' · '}{x.title}
        {(x.handoff || x.waitReason || (x.status === 'done' && x.note)) && <p className="hint selectable">{x.handoff || x.waitReason || x.note}</p>}</li>)}</ul></>}
    {decisions.length > 0 && <><strong>{t('room.info.decisionLog')}</strong><ul>{decisionRows(decisions)}</ul></>}
    {(artifacts.length > 0 || files.length > 0) && <><strong>{t('room.info.materials')}</strong>
      <ul>{artifacts.map(a => <li key={a.id}>{a.url ? <a className="link" {...externalLinkProps(a.url, url => window.room.openExternal(url))}>{a.title}</a> : a.title}</li>)}
        {fileRows(files)}</ul></>}
    {shared.length > 0 && <><strong>{t('flow.assignment.shared')}</strong><ul>{sharedRows(shared)}</ul></>}
    {prior && <><strong>{priorStage ? t('flow.assignment.prior', { label: stageLabelOf(priorStage, t) }) : t('flow.assignment.priorPlain')}</strong>
      <ul>{decisionRows(prior.decisions)}{sharedRows(prior.shared)}{fileRows(prior.files)}</ul></>}
    {!tasks.length && !decisions.length && !artifacts.length && !files.length && !shared.length && !prior && <p className="section-empty">{t('flow.assignment.empty')}</p>}
  </details>;
}

export default function StageAssignment({ snap, stage, user, onRoomPatch, onJump, onToast }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const [busy, setBusy] = useState(null);
  // 지목할 사람을 고른 뒤 권할 시작 방식을 고르는 둘째 단계(나를 고르면 건너뜀: 내가 받을 때 직접 고르니까)
  const [pick, setPick] = useState(null);
  const { room } = snap;
  const view = stageAssignmentView(snap, stage, user, t);
  if (!view) return null;
  const { ownerId, nextId, byId, mode, revision, mine, canCancel, choices, name, label, suggest, status } = view;
  const closeMenu = () => { setAnchor(null); setPick(null); };
  const picked = choices.find(m => m.userId === pick);

  async function submit(action, targetId, suggested) {
    if (busy) return;
    closeMenu();
    setBusy(action);
    try {
      const { room: updated } = await window.room.api('POST', `/api/rooms/${room.id}/stage/assignment`, {
        stageId: stage.id, stageSeq: room.stageSeq, revision, action, ...(action === 'nominate' ? nominateBody(targetId, suggested, user.id) : {}),
      });
      if (updated?.id === room.id) onRoomPatch(s => (newerAssignment(s.room, updated) ? { room: updated } : null));
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setBusy(null);
    }
  }

  return <div className="stage-assignment">
    <div className="stage-assignment-row">
      {ownerId && <strong>{t('flow.assignment.owner', { name: name(ownerId) })}</strong>}
      {choices.length > 0 && <BusyButton className="btn sm" disabled={!!busy} busy={busy === 'nominate'} aria-haspopup="menu"
        aria-expanded={!!anchor} onClick={e => setAnchor(e.currentTarget)}>{label}<Icon.Down size={12} /></BusyButton>}
      {anchor && !picked && <Menu key="people" anchor={anchor} label={label} width={220} onClose={closeMenu}>
        {choices.map(m => <MenuItem key={m.userId} hint={m.userId === user.id ? t('flow.panel.me') : undefined}
          onClick={() => (m.userId === user.id ? submit('nominate', m.userId) : setPick(m.userId))}>{name(m.userId)}</MenuItem>)}
      </Menu>}
      {anchor && picked && <Menu key="suggest" anchor={anchor} label={t('flow.assignment.suggestFor', { name: name(picked.userId) })} width={240} focusOnOpen onClose={closeMenu}>
        <div className="menu-label">{t('flow.assignment.suggestFor', { name: name(picked.userId) })}</div>
        <MenuItem onClick={() => submit('nominate', picked.userId, 'handoff')}>{t('flow.assignment.suggestHandoff')}</MenuItem>
        <MenuItem onClick={() => submit('nominate', picked.userId, 'fresh')}>{t('flow.assignment.suggestFresh')}</MenuItem>
        {/* 사람을 잘못 골랐으면 메뉴를 닫지 않고 사람 목록으로 돌아가요(폰 시트의 [다른 사람 선택]과 같음) */}
        <div className="menu-sep" role="separator" />
        <MenuItem onClick={() => setPick(null)}>{t('flow.assignment.pickOther')}</MenuItem>
      </Menu>}
    </div>
    {nextId && <p role="status">{status}</p>}
    {mine && <p className="hint">{t('flow.assignment.help')}</p>}
    {canCancel && <div className="stage-assignment-row">
      <BusyButton className="btn sm text" busy={busy === 'cancel'} disabled={!!busy} onClick={() => submit('cancel')}>
        {t(mine && byId !== user.id ? 'flow.assignment.decline' : 'flow.assignment.cancel')}</BusyButton>
      {mine && <>
        <BusyButton className={`btn sm${suggest === 'fresh' ? ' primary' : ''}`} busy={busy === 'fresh'} disabled={!!busy} onClick={() => submit('fresh')}>{t('flow.assignment.fresh')}</BusyButton>
        <BusyButton className={`btn sm${suggest === 'handoff' ? ' primary' : ''}`} busy={busy === 'handoff'} disabled={!!busy} onClick={() => submit('handoff')}>{t('flow.assignment.handoff')}</BusyButton>
      </>}
    </div>}
    {ownerId === user.id && mode === 'handoff' && <HandoffSummary snap={snap} onJump={onJump} />}
  </div>;
}
