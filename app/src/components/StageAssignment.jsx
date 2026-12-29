import React, { useState } from 'react';
import { Avatar, BusyButton, Icon, Menu, MenuItem, Toggle } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { externalLinkProps } from '../lib/externalLink.js';
import { outcomeLabel, whenText } from '../lib/format.js';
import { handoffSummary, newerAssignment, useAssign } from '../lib/stageAssignment.js';
import { roleLabel, stageLabelOf } from '../lib/stages.js';
import { quoteWho } from '../../core/quotes.mjs';
import { plainPreview } from '../../core/notificationPreview.mjs';
import './stageAssignment.css';

/** 앞 단계에서 받은 것: 접혀 있고, 누르면 판정·자료·공유한 결과가 펼쳐져요(할 일은 바로 아래 목록에). 받은 것이 없으면 그리지 않아요(iPhone 진행 단계와 같음) */
function HandoffSummary({ snap, onJump }) {
  const { t } = useT();
  const { decisions, artifacts, files, shared, prior } = handoffSummary(snap);
  const decisionRows = rows => rows.map(d => <li key={'d' + d.id}><button className="link-btn" type="button" onClick={() => onJump(d.requestId)}>{plainPreview(d.title)}</button>
    {' · '}{outcomeLabel(d.decisionKind, d.outcome, d.choice)}{d.answerEdited && ` · ${t('chat.msg.answerEditedAfter')}`}</li>);
  const sharedRows = rows => rows.map(x => <li key={'s' + x.id}><button type="button" className="link-btn" onClick={() => onJump(x.id)}>{x.title}</button>
    <p className="hint">{[quoteWho(x.who, t, snap.members), whenText(x.at), '#' + x.id].filter(Boolean).join(' · ')}</p></li>);
  const fileRows = rows => rows.map(f => <li key={`${f.messageId}:${f.id}`}><button type="button" className="link-btn" onClick={() => onJump(f.messageId)}>{f.name}</button>
    <p className="hint">{[f.author, whenText(f.at), '#' + f.messageId].filter(Boolean).join(' · ')}</p></li>);
  const priorStage = prior && (snap.room.stages?.find(s => s.id === prior.stageId) || (prior.label ? { label: prior.label } : null));
  if (!decisions.length && !artifacts.length && !files.length && !shared.length && !prior) return null;
  return <details className="stage-handoff">
    <summary>{t('flow.assignment.handed')}<Icon.Down size={14} /></summary>
    {decisions.length > 0 && <><strong>{t('room.info.decisionLog')}</strong><ul>{decisionRows(decisions)}</ul></>}
    {(artifacts.length > 0 || files.length > 0) && <><strong>{t('room.info.materials')}</strong>
      <ul>{artifacts.map(a => <li key={a.id}>{a.url ? <a className="link" {...externalLinkProps(a.url, url => window.room.openExternal(url))}>{a.title}</a> : a.title}</li>)}
        {fileRows(files)}</ul></>}
    {shared.length > 0 && <><strong>{t('flow.assignment.shared')}</strong><ul>{sharedRows(shared)}</ul></>}
    {prior && <><strong>{priorStage ? t('flow.assignment.prior', { label: stageLabelOf(priorStage, t) }) : t('flow.assignment.priorPlain')}</strong>
      <ul>{decisionRows(prior.decisions)}{sharedRows(prior.shared)}{fileRows(prior.files)}</ul></>}
  </details>;
}

const useMacAssign = ({ snap, stage, user, onRoomPatch, onToast }) => {
  const { t } = useT();
  return useAssign({ snap, stage, user, t, api: (...a) => window.room.api(...a), onRoom: room => onRoomPatch(s => (newerAssignment(s.room, room) ? { room } : null)), onFail: e => onToast(e.message, null, 'error') });
};

/** 나에게 온 부탁: 물음 한 줄 → 이어받기 스위치 → [거절]·[수락]. 진행 단계의 맨 위에 있어요(iPhone 과 같음) */
export function StageAsk(props) {
  const { t } = useT();
  const { view, first, busy, submit } = useMacAssign(props);
  const [take, setTake] = useState(null); // 이어받을지(null = 부탁한 사람이 권한 대로)
  if (!view?.mine) return null;
  const { byId, name, suggest } = view;
  const own = byId === props.user.id;
  const title = own ? t('flow.assignment.self') : t('flow.assignment.askTitle', { name: name(byId), stage: stageLabelOf(props.stage, t) });
  const carry = take ?? suggest !== 'fresh';
  return <div className="stage-ask" role="group" aria-label={title}>
    <strong>{title}</strong>
    {!first && <div className="stage-ask-row"><span>{t('flow.assignment.carry')}</span><Toggle checked={carry} disabled={!!busy} onChange={setTake} label={t('flow.assignment.carry')} /></div>}
    <div className="stage-ask-foot">
      <BusyButton className="btn sm" busy={busy === 'cancel'} disabled={!!busy} onClick={() => submit('cancel')}>{t(own ? 'flow.assignment.cancel' : 'flow.assignment.decline')}</BusyButton>
      <BusyButton className="btn sm primary" busy={busy === 'accept'} disabled={!!busy} onClick={() => submit('accept', { carry })}>{t(own ? 'flow.assignment.takeIt' : 'flow.assignment.accept')}</BusyButton>
    </div>
  </div>;
}

/** 담당자 한 줄: 왼쪽 이름표, 오른쪽에 지금 담당자(누르면 고르기). iPhone 진행 단계와 같은 줄 */
export default function StageAssignment(props) {
  const { t } = useT();
  const { snap, stage, user, onJump } = props;
  const { view, first, busy, submit } = useMacAssign(props);
  const [anchor, setAnchor] = useState(null);
  const [carry, setCarry] = useState(true); // 앞 단계에서 한 일을 이어받게 권할지(내가 맡으면 바로 그대로, 받는 사람은 바꿀 수 있어요)
  if (!view) return null;
  const { ownerId, nextId, mode, mine, canCancel, choices, name, label, status } = view;
  const who = ownerId ? <><Avatar id={ownerId} name={name(ownerId)} size="xs" /><span>{name(ownerId)}</span></> : <span>{t('flow.assignment.none')}</span>;

  return <div className="stage-assignment">
    {(ownerId || choices.length > 0) && <div className="stage-owner">
      <span className="stage-owner-label">{t('flow.assignment.label')}</span>
      {choices.length > 0
        ? <BusyButton className="stage-owner-value" disabled={!!busy} busy={busy === 'nominate'} aria-haspopup="menu" aria-expanded={!!anchor} title={label}
          aria-label={`${ownerId ? t('flow.assignment.owner', { name: name(ownerId) }) : `${t('flow.assignment.label')} ${t('flow.assignment.none')}`}, ${label}`} onClick={e => setAnchor(e.currentTarget)}>{who}<Icon.Down size={14} /></BusyButton>
        : <span className="stage-owner-value">{who}</span>}
      {/* 한 번에 고르기: 사람을 누르면 바로 부탁해요. 멘션 목록과 같은 차례로 얼굴 · 이름 · 회색 역할(DM-95) */}
      {anchor && <Menu anchor={anchor} label={label} align="right" inside=".info-panel" width={260} onClose={() => setAnchor(null)}>
        <div className="menu-label">{t('flow.assignment.whoTitle', { stage: stageLabelOf(stage, t) })}</div>
        {choices.map(m => <MenuItem key={m.userId} icon={<Avatar id={m.userId} name={m.name} size="xs" />} hint={[m.userId === user.id && t('flow.panel.me'), roleLabel(m.role, t)].filter(Boolean).join(' · ') || undefined}
          onClick={() => { setAnchor(null); submit('nominate', { targetId: m.userId, carry }); }}>{name(m.userId)}</MenuItem>)}
        {!first && <><div className="menu-sep" role="separator" />
          <MenuItem checked={carry} onClick={() => setCarry(!carry)}>{t('flow.assignment.carry')}</MenuItem></>}
      </Menu>}
    </div>}
    {nextId && !mine && <p role="status" className="stage-assignment-row">{status}{canCancel && <BusyButton className="link-btn" busy={busy === 'cancel'} disabled={!!busy} onClick={() => submit('cancel')}>{t('flow.assignment.cancel')}</BusyButton>}</p>}
    {ownerId === user.id && mode === 'handoff' && <HandoffSummary snap={snap} onJump={onJump} />}
  </div>;
}
