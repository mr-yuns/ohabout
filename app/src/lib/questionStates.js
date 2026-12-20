// 방의 질문마다 "지금 누가 어떻게 답하려는지"를 정합니다(질문 카드 아래 한 줄). 화면과 떨어진 순수 함수입니다(시험: test/questionStates.test.mjs).

import { answersDirectly } from './askHint.js';
import { questionBasisPreview } from '../../electron/quotes.mjs';
import { t as tNow } from '../../core/i18n/index.mjs';

export function directReplyBasis(question, userId) {
  if (question?.kind !== 'question' || question.locked || question.deleted || !question.meta?.needsDecision || !Number.isSafeInteger(question.bodyRev)) return undefined;
  if (question.targetUserId !== userId && !question.meta.targets?.some(t => t.userId === userId)) return undefined;
  return { expectedQuestionRev: question.bodyRev, questionBasis: questionBasisPreview(question.body) };
}

// 질문 한도에 걸려 조사하지 않았다는 안내 줄(조정부 limitNote): 번역 칸의 키로, 번역 칸이 없는 옛 글은 한국어 머리말로 알아봐요.
const isLimitNote = (m) => m?.kind === 'ai_note' && !m.deleted && !!m.meta?.error
  && (m.l10n?.key === 'notes.question.limit' || String(m.body || '').startsWith('질문이 많아 ')); // hangul-ok: legacy limit notes written before l10n

const WEEK_MS = 7 * 864e5;

/**
 * 답을 기다리는 질문이 지금 어떤 상태인지 정합니다(질문 번호 → 받은 사람마다 { userId, name, state, why? }).
 * progress: 이 방에서 진행 중인 AI 표시(userId → { label, review, questionId? }). questionId 는 그 AI가 지금 조사하는 질문.
 * mine: 내 줄에만 쓰는 이 Mac 의 값 { userId, autoFrom }. autoFrom 은 남의 질문에 내 AI 바로 쓰기를 켠 때의 마지막 글 번호(꺼 둔 방이면 0).
 * 상태 가운데 AI를 바로 쓰지 않는 것:
 *   'manual' 받는 사람이 남의 질문에 AI를 바로 쓰지 않도록 해 둠(누른 질문 하나를 조사하는 중이어도, 조사하지 않는 다른 질문은 이 상태)
 *   'before' 내가 바로 쓰기를 켜기 전에 온 질문(스스로 조사하지 않음. 내 화면에서만 알 수 있음)
 */
export function questionStates(messages, members, progress, complete, mine = null) {
  const states = new Map();
  // 답했는지와 조사 실패는 받은 사람마다 따로 봅니다("질문 번호:사람 번호").
  const answered = new Set();
  const failed = new Set(); // AI가 조사하지 못했다고 방에 남긴 줄이 있는 질문
  const changed = new Set();
  const decisions = new Map(); // 질문·담당자별 가장 최근 판정 요청
  function rememberDecision(questionId, record) {
    const key = `${questionId}:${record.targetUserId}`;
    const previous = decisions.get(key);
    if (!previous || record.requestId > previous.requestId) decisions.set(key, record);
    else if (record.requestId === previous.requestId) {
      decisions.set(key, { ...previous, outcome: previous.outcome || record.outcome, outdatedQuestion: previous.outdatedQuestion || record.outdatedQuestion });
    }
  }
  for (const m of messages) {
    if (m.deleted) continue;
    if (m.kind === 'ai_draft' && m.parentId) answered.add(`${m.parentId}:${m.authorId}`);
    if (m.kind === 'chat' && m.meta?.replyTo) answered.add(`${m.meta.replyTo}:${m.authorId}`);
    // 질문받은 사람이 그 질문의 스레드에 댓글을 달았으면 직접 답한 것으로 봅니다.
    if (m.kind === 'question') {
      for (const id of m.thread?.participants || []) answered.add(`${m.id}:${id}`);
      for (const record of m.questionDecisions || []) rememberDecision(m.id, record);
    }
    if (m.kind === 'ai_note' && m.meta?.questionChanged) changed.add(`${m.meta.replyTo}:${m.authorId}`);
    if (m.kind === 'ai_note' && m.meta?.error && m.meta?.replyTo) failed.add(`${m.meta.replyTo}:${m.authorId}`);
    if (m.kind === 'decision_request' && m.meta?.questionId && m.targetUserId) {
      rememberDecision(m.meta.questionId, { requestId: m.id, targetUserId: m.targetUserId, outcome: m.decision?.outcome, outdatedQuestion: m.meta.outdatedQuestion });
    }
  }
  // 질문 한도 안내: 안내 글은 한 번만 올라오므로, 그 안내가 가리키는 질문부터 1시간 동안 같은 사람이 같은 담당자에게 보낸 질문을
  // "질문이 많아 조사하지 않음"으로 봅니다. key: "담당자:질문한 사람"
  const limited = new Map();
  for (const m of messages) {
    if (!isLimitNote(m) || !m.meta?.replyTo) continue;
    const first = messages.find((q) => q.id === m.meta.replyTo && q.kind === 'question');
    if (!first) continue;
    const key = `${m.authorId}:${first.authorId}`;
    limited.set(key, [...(limited.get(key) || []), { fromId: first.id, until: new Date(m.createdAt).getTime() + 3600e3 }]);
  }
  const isLimited = (q, targetId) => (limited.get(`${targetId}:${q.authorId}`) || []).some((w) => q.id >= w.fromId && new Date(q.createdAt).getTime() <= w.until);
  const now = Date.now();
  for (const m of messages) {
    if (m.kind !== 'question' || m.deleted) continue;
    // 여러 사람에게 한 질문이면 받은 사람마다 한 줄씩 상태를 만듭니다.
    const targets = m.meta?.targets?.length ? m.meta.targets : [{ userId: m.targetUserId, name: m.targetName }];
    // 판정이 필요한 질문은 받은 사람이 한 명이어도 판정 요청을 따라갑니다: 답만 하고 판정하지 않았으면 "판정이 남았어요"가 보여요
    // (답글만 쓰면 판정된 줄 아는 일이 없게). 상담 요청은 자기 화면(ConsultAnswer)이 상태를 보여 주므로 예전처럼 둡니다.
    const trackDecisions = m.meta?.needsDecision && (targets.length > 1 || !m.meta.consult || targets.some(t => decisions.get(`${m.id}:${t.userId}`)?.outdatedQuestion));
    const archived = now - new Date(m.createdAt).getTime() > WEEK_MS;
    if (!trackDecisions && archived) continue;
    if (!complete && !(trackDecisions && Array.isArray(m.questionDecisions))) continue;
    const rows = targets.map((x) => {
      const t = members.find((y) => y.userId === x.userId);
      const name = t?.name || x.name;
      const key = `${m.id}:${x.userId}`;
      const request = trackDecisions && decisions.get(key);
      if (request) {
        const { outcome } = request;
        if (request.outdatedQuestion && outcome !== 'closed' && outcome !== 'superseded') return { userId: x.userId, name, state: 'outdatedDecision', requestId: request.requestId };
        if (!outcome) return { userId: x.userId, name, state: 'decision', requestId: request.requestId };
        if (outcome === 'closed') return { userId: x.userId, name, state: 'decisionClosed' };
        if (outcome !== 'superseded') return { userId: x.userId, name, state: 'decided', outcome };
      }
      if (request || answered.has(key)) return { userId: x.userId, name, state: 'answered' };
      const closed = m.meta?.closed || (m.meta?.closedBy || []).includes(x.userId);
      // AI 를 켜기 전에 온 질문은 AI 가 맡지 않으므로 직접 답하는 것으로 보여 줍니다.
      const manualOnly = answersDirectly(t);
      const byHuman = t && (manualOnly || m.id <= (t.aiFromId || 0));
      // 스스로 조사하지 않는 질문: 받는 사람이 바로 쓰지 않게 해 뒀거나(manual), 내가 바로 쓰기를 켜기 전에 온 질문(before).
      // 그런 질문은 그 사람의 AI가 다른 질문을 조사하는 중(busy)이어도 "조사 중"으로 보이지 않습니다. 지금 조사하는 바로 그 질문만 조사 중입니다.
      const activity = progress?.[x.userId];
      const thisQuestion = activity?.questionId === m.id;
      const investigating = t?.aiStatus === 'busy' && thisQuestion && !activity.review;
      const localPending = x.userId === mine?.userId ? mine.pendingQuestions : null;
      const reviewing = localPending?.has(m.id) || (thisQuestion && activity.review);
      const held = !t ? '' : t.aiWhy === 'manual' ? 'manual' : mine && t.userId === mine.userId && m.id <= (mine.autoFrom || 0) ? 'before' : '';
      const live = !t ? '' : t.aiStatus === 'busy' ? (held && !investigating ? held : 'busy') : t.aiStatus === 'online' ? held || 'online' : 'offline';
      const state = !t ? 'left' : t.disabled ? 'disabled' : closed ? 'closed' : archived || !complete ? 'awaitingReply' : reviewing ? 'review' : investigating ? 'busy'
        : changed.has(key) ? 'questionChanged' : byHuman ? (manualOnly ? 'human' : 'early') : isLimited(m, x.userId) ? 'limited' : failed.has(`${m.id}:${x.userId}`) ? 'failed'
        : activity?.review && !activity.questionId && !localPending ? 'review' : live;
      return { userId: x.userId, name, state, ...(state === 'offline' && t.aiWhy ? { why: t.aiWhy } : {}) };
    });
    if (rows.some(row => row.state !== 'answered')) states.set(m.id, rows);
  }
  return states;
}

// 이전 서버의 과거 페이지에는 수신자별 판정 요약이 없습니다. 사용자가 펼쳤을 때
// 해당 질문의 활동만 읽고, 실제로 확정된 판정 글을 원문으로 여는 데 사용합니다.
export async function readQuestionDecisions(question, api) {
  const targets = question.meta.targets.map(t => t.userId);
  const records = new Map();
  const path = `/api/rooms/${question.roomId}/question-activity?ids=${question.id}`;
  let before;
  for (;;) {
    const page = await api('GET', before ? `${path}&before=${before}` : path);
    if (!Array.isArray(page?.messages) || !page.questions?.some(q => q.id === question.id && !q.deleted)) {
      throw new Error(tNow('misc.qstate.noBasis'));
    }
    // 한 페이지는 오래된 글부터, 페이지 사이는 최신 페이지부터 옵니다.
    for (const m of [...page.messages].reverse()) {
      if (m.kind === 'decision' && !m.deleted && !m.locked && m.roomId === question.roomId && m.meta?.questionId === question.id
          && targets.includes(m.authorId) && !records.has(m.authorId) && ['approve', 'conditional', 'reject'].includes(m.meta.outcome)) {
        records.set(m.authorId, m);
      }
    }
    if (!page.hasMore || records.size === targets.length) return targets.map(id => records.get(id)).filter(Boolean);
    const next = page.messages[0]?.id;
    if (!Number.isSafeInteger(next) || next <= 0 || (before && next >= before)) throw new Error(tNow('misc.qstate.noMore'));
    before = next;
  }
}
