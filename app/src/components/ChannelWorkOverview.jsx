import React, { useEffect, useState } from 'react';
import { readPendingDecisions } from '../lib/pendingDecisions.js';
import { pendingDecisionQuestions } from '../lib/infoPanel.js';
import { useT } from '../lib/i18n.jsx';
import { roleLabel, roomStages, stageAssignees, stageLabelOf, stageRoles } from '../lib/stages.js';

// pendingOnly: 답·판정을 기다리는 것만(단계와 하는 일은 바로 위 작업 흐름 칸이 보여 줘요)
export default function ChannelWorkOverview({ snap, waiting, onJump, connected = true, pendingOnly = false }) {
  const { t } = useT();
  const { room, members, tasks = [] } = snap;
  const stage = roomStages(room).find((item) => item.id === room.stage);
  const owners = new Set(stageAssignees(stage, members));
  const names = members.filter((m) => owners.has(m.userId)).map((m) => m.name);
  const roles = stageRoles(stage).map((r) => roleLabel(r, t));
  const viewer = snap.me?.userId;
  const [pending, setPending] = useState(null);
  useEffect(() => {
    if (!connected || !viewer) { setPending(null); return; }
    return readPendingDecisions(window.room, room.id, result => setPending({ roomId: room.id, viewer, ...result }));
  }, [room.id, viewer, connected]);
  const current = connected && pending && pending.roomId === room.id && pending.viewer === viewer ? pending : null;
  const questions = current?.questions?.map(q => ({
    id: q.id, title: q.title, names: members.filter(member => q.awaitingUserIds.includes(member.userId)).map(member => member.name),
  })) ?? pendingDecisionQuestions(snap);
  const heading = current?.questions ? (current.hasMore ? 'room.info.latestQuestionsAwaitingReply' : 'room.info.allQuestionsAwaitingReply') : 'room.info.questionsAwaitingReply';
  const active = tasks.filter((task) => !task.locked && ['doing', 'waiting'].includes(task.status));
  if (pendingOnly && !questions.length && !waiting.length) return null;
  return (
    <section className="channel-work-overview" aria-label={t('room.info.sharedWork')}>
      {/* 작업 공간으로 가는 단추는 두지 않아요: 옆 칸 위의 작업 공간 탭이 같은 일을 해요 */}
      {!pendingOnly && <div className="section-head"><h3>{t('room.info.sharedWork')}</h3></div>}
      {!pendingOnly && stage && <p className="channel-stage"><strong>{stageLabelOf(stage, t)}</strong>
        <span>{names.length ? names.join(', ') : roles.length ? t('room.info.unfilledRoles', { roles: roles.join(', ') }) : t('room.info.allRoles')}</span>
      </p>}
      {!pendingOnly && active.length > 0 && <ul className="channel-work-items">{active.map((task) => {
        const owner = members.find((m) => m.userId === task.ownerId);
        return <li key={task.id}><strong>{task.title}</strong><small>{[owner?.name, owner?.role && roleLabel(owner.role, t), task.status === 'waiting' && t('room.info.awaitingReply')].filter(Boolean).join(' · ')}</small></li>;
      })}</ul>}
      {questions.length > 0 && <div className="channel-work-pending"><h4>{t(heading)}</h4>
        <ul className="decision-list">{questions.map(q => <li key={q.id}>
          <button type="button" onClick={() => onJump(q.id)}><span className="decision-list-title">{q.title}</span>
            <span className="decision-list-sub">{q.names.join(', ')}</span></button>
        </li>)}</ul>
      </div>}
      {waiting.length > 0 && <div className="channel-work-pending"><h4>{t('room.info.awaitingDecision')}</h4>
        <ul className="decision-list">{waiting.map((m) => <li key={m.id}>
          <button type="button" onClick={() => onJump(m.id)}><span className="decision-list-title">{m.meta?.title || m.body}</span>
            <span className="decision-list-sub">{m.targetName || t('home.myTurn.owner')}</span></button>
        </li>)}</ul>
      </div>}
    </section>
  );
}
