import { useRef, useState } from 'react';
import { hasFlow } from './flow.js';
import { dupNameSet, nameHint } from './format.js';
import { authorLabelIn } from '../../core/botName.mjs';
import { shownName } from '../../core/displayNames.mjs';
import { t as tNow } from '../../core/i18n/index.mjs';
import { roomStages, stageOf } from './stages.js';
import { quoteOf } from '../../core/quotes.mjs';
import { firstLine, handoverSpan, isSharedResult, priorVisit } from '../../core/stageHandover.mjs';

const HANDOFF_SHOWN = 8; // newest rows kept per list

// A reply to my own action may arrive after a newer room.changed from someone
// else. Apply it only when it is ahead of what the screen already has (same rule on the phone).
const revisionOf = room => stageOf(room).assignment?.revision ?? 0;
export const newerAssignment = (current, updated) => !!current && !!updated && current.id === updated.id
  && current.stageSeq === updated.stageSeq && revisionOf(current) < revisionOf(updated);

export function stageAssignmentView(snap, stage, user, t) {
  const { room, me, members } = snap;
  if (user?.features?.stageAssignment !== true || !hasFlow(room) || room.archived || stage.id !== room.stage
    || me?.userId !== user.id || me.disabled || !members.some(m => m.userId === user.id && !m.disabled)) return null;

  const { ownerId, nextId, byId, mode, revision = 0, suggest: suggested } = stage.assignment || {};
  const mine = nextId === user.id;
  const canCancel = nextId != null && (mine || byId === user.id);
  const choices = members.filter(m => !m.disabled && m.userId !== ownerId && m.userId !== nextId);
  const dups = dupNameSet(members);
  const name = id => {
    const member = members.find(m => m.userId === id);
    return [shownName(member?.name, t) || t('flow.panel.someone'), nameHint(member, dups)].filter(Boolean).join(' · ');
  };
  const label = t(ownerId || nextId ? 'flow.assignment.change' : 'flow.assignment.assign');
  // suggest: what the nominator recommended ('fresh' | 'handoff'). The nominee still picks either one.
  const suggest = nextId != null && byId !== nextId && ['fresh', 'handoff'].includes(suggested) ? suggested : '';
  // The line a pending nomination shows: to the nominee (who asked; what they suggested is marked on the button) or to everyone else.
  const status = nextId == null ? '' : !mine ? t('flow.assignment.waiting', { name: name(nextId) })
    : byId === user.id ? t('flow.assignment.self')
      : t('flow.assignment.asked', { name: name(byId) });
  return { ownerId, nextId, byId, mode, revision, mine, canCancel, choices, name, label, suggest, status };
}

// Who led a finished stage when it was left (server: stage.pastOwnerId). '' when unknown or the person is no longer in the room.
export function pastOwnerName(stage, members, t) {
  const member = Number.isSafeInteger(stage?.pastOwnerId) ? (members || []).find(m => m && m.userId === stage.pastOwnerId) : null;
  return member ? [shownName(member.name, t) || t('flow.panel.someone'), nameHint(member, dupNameSet(members))].filter(Boolean).join(' · ') : '';
}

// Who can be nominated for the next stage while advancing (the advance confirm). Empty when stage assignment is not available here.
export function nextOwnerChoices({ room, members, user }, t) {
  if (user?.features?.stageAssignment !== true || !hasFlow(room) || room.archived) return [];
  const active = (members || []).filter(m => m && !m.disabled);
  const dups = dupNameSet(active);
  return active.map(m => ({
    value: m.userId,
    label: [shownName(m.name, t) || t('flow.panel.someone'), nameHint(m, dups)].filter(Boolean).join(' · '),
    ...(m.userId === user.id ? { hint: t('flow.panel.me') } : {}),
  }));
}

// The body of a nomination: ask someone else with a suggested start, or take it myself right away (`take`, no question to myself).
export const nominateBody = (targetId, way, meId) => ({ targetId, ...(['fresh', 'handoff'].includes(way) ? { [targetId === meId ? 'take' : 'suggest']: way } : {}) });

// Set, ask, accept and decline the lead of the current stage (Mac panel and iPhone sheets share it). One request at a time: a second press is ignored.
// carry: continue what the previous stage left. The first stage has nothing before it. onFail gets the error; the screen keeps what the server has.
export function useAssign({ snap, stage, user, t, api, onRoom, onFail }) {
  const [busy, setBusy] = useState('');
  const going = useRef(false);
  const { room } = snap;
  const view = stage ? stageAssignmentView(snap, stage, user, t) : null;
  const first = roomStages(room)[0]?.id === stage?.id;
  // → true when the server took it
  async function submit(action, { targetId, carry = true } = {}) {
    if (going.current) return false;
    going.current = true;
    setBusy(action);
    const way = carry && !first ? 'handoff' : 'fresh';
    try {
      const { room: updated } = await api('POST', `/api/rooms/${room.id}/stage/assignment`, {
        stageId: stage.id, stageSeq: room.stageSeq, revision: view.revision,
        ...(action === 'nominate' ? { action, ...nominateBody(targetId, way, user.id) } : { action: action === 'accept' ? way : 'cancel' }),
      });
      if (updated?.id === room.id) onRoom(updated);
      return true;
    } catch (e) {
      onFail(e);
      return false;
    } finally {
      going.current = false;
      setBusy('');
    }
  }
  return { view, first, busy, submit };
}

// What the advance confirm starts with. A re-ask (open to-dos) opens a new confirm, so it carries the nominee picked the first time
// (nominateBody's result): the same person and suggestion, or nobody.
export const advanceNomineeStart = nominee => ({
  targetId: Number.isSafeInteger(nominee?.targetId) ? nominee.targetId : 0,
  suggest: [nominee?.suggest, nominee?.take].find(way => ['fresh', 'handoff'].includes(way)) || 'handoff',
});

// Only records already available to the viewer. Decisions and materials normally
// have no stage ID, so use the time of this visit when no explicit link exists.
// prior: decisions, shared answers and files of the stage visit that ended right before this one.
export function handoffSummary(snap) {
  const { room, messages = [] } = snap;
  const visible = x => x?.roomId === room.id && !x.locked && !x.deleted && !x.blockedByViewer && !x.concealed && !x.pending;
  // Messages are placed by the "stage moved" notice when it is loaded (message numbers), and by the
  // stage's start time only when it is not. Same rule as the prompt (core/stageHandover.mjs).
  // Records with no message number (decisions, materials) use the notice's time as the start, because
  // the room's own start time moves when the flow is switched off and on again.
  const visit = priorVisit(room, messages);
  const span = handoverSpan(room, visit);
  const start = Date.parse(visit?.at || room.stageAt);
  const here = (x, at, stageId = x.stageId) => (x.stageSeq == null || x.stageSeq === room.stageSeq)
    && (stageId ? stageId === room.stage : Date.parse(at) >= start);
  const byId = new Map(messages.filter(m => m.roomId === room.id).map(m => [m.id, m]));
  const questionOf = d => byId.get(byId.get(d.requestId)?.meta?.questionId);
  const shown = d => visible(d) && d.title && (!byId.get(d.requestId) || visible(byId.get(d.requestId))) && (!questionOf(d) || visible(questionOf(d)));
  const decisions = (snap.decisions || []).filter(d => shown(d) && here(d, d.createdAt, d.stageId || questionOf(d)?.meta?.consult?.stageId));
  const artifacts = (snap.artifacts || []).filter(a => visible(a) && a.title && here(a, a.updatedAt));
  const fileRows = m => m.meta.files.filter(f => f?.id && f.name).map(f => ({ id: f.id, name: f.name, messageId: m.id, author: m.authorName && authorLabelIn(m, snap.members, tNow), at: m.createdAt }));
  const posted = m => visible(m) && !m.threadId;
  const current = m => here(m, m.createdAt, m.stageId || m.meta?.consult?.stageId);
  const now = m => (visit ? span(m) === 'now' : current(m));
  const files = messages.flatMap(m => (posted(m) && Array.isArray(m.meta?.files) && now(m) ? fileRows(m) : []));
  // Answers shared to the channel from a workspace are what people actually hand over.
  const sharedRow = m => ({ id: m.id, who: quoteOf(m), at: m.createdAt, title: firstLine(m.body) });
  const newest = rows => rows.sort((a, b) => a.id - b.id).slice(-HANDOFF_SHOWN);
  const sharedIn = keep => newest(messages.filter(m => posted(m) && isSharedResult(m) && firstLine(m.body) && keep(m))).map(sharedRow);
  const shared = sharedIn(now);
  // A stage that has just begun has nothing of its own yet: what the person continuing it
  // needs is what the stage before it left in the channel.
  const within = id => Number.isSafeInteger(id) && id > visit.after && id < visit.before;
  const before = visit && {
    stageId: visit.stageId, label: visit.label,
    decisions: (snap.decisions || []).filter(d => shown(d) && !decisions.includes(d) && within(d.requestId)).slice(-HANDOFF_SHOWN),
    shared: sharedIn(m => span(m) === 'prior'),
    files: newest(messages.filter(m => posted(m) && Array.isArray(m.meta?.files) && span(m) === 'prior')).flatMap(fileRows).slice(-HANDOFF_SHOWN),
  };
  const prior = before && (before.decisions.length || before.shared.length || before.files.length) ? before : null;
  return { decisions, artifacts, files, shared, prior };
}
