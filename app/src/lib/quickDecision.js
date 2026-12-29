// 질문 카드에서 바로 판정하기: 판정(동의·조건부·반대 등)과 사유 한 줄을 한 번에 보냅니다. 화면과 떨어진 순수 함수입니다(시험: test/quickDecision.test.mjs).
// 서버에 새 길을 만들지 않고 지금의 긴 길(스레드 답글 → 서버가 만든 판정 요청 → 판정)과 같은 요청을 차례로 보냅니다.
// 사유는 그 질문의 스레드 답글 본문이 되고(서버가 이 답글로 판정 요청을 만듦), 판정은 그 요청에 남습니다. 그래서 남는 기록이 긴 길과 같습니다.
// 중간에 끊겨도 답글이 두 번 올라가지 않게, 한 번의 시도(attempt)를 질문마다 기억합니다:
//  - 답글을 보낼 때 같은 clientId 를 다시 씁니다(서버가 먼저 받은 답글과 요청을 그대로 돌려줌). 그래서 답글 응답을 받지 못한 동안에는
//    사유를 고칠 수 없어요(고친 사유를 보내도 서버는 먼저 올라간 옛 답글을 돌려주고 그 글로 판정됨): 처음 보낸 사유 그대로 다시 보냅니다.
//  - 답글이 올라간 뒤 판정만 실패했으면 다시 보낼 때 판정만 보냅니다.

import { t as tNow } from '../../core/i18n/index.mjs';

export const QUICK_OUTCOMES = ['approve', 'conditional', 'reject'];

// 질문 카드 아래 상태 가운데 이미 답했거나(판정 요청이 있음) 더 판정할 수 없는 것(lib/questionStates.js)
const NOT_OPEN = new Set(['answered', 'decision', 'decided', 'decisionClosed', 'outdatedDecision', 'left', 'disabled']);
// 판정 메모의 상한: 판정 카드의 메모 칸과 같은 글자 수(Mac Message.jsx DecisionCard·폰 DecisionForm 의 maxLength).
const NOTE_MAX = 500;
// 질문 카드의 내 상태 가운데 그 판정이 끝난 것(판정함·요청이 닫힘)
const SETTLED = new Set(['decided', 'decisionClosed']);

/** 이 질문을 받은 사람(판정할 사람)이 카드에서 바로 판정할 수 있는 질문인지(질문 자체만 봄). 상담 요청은 자기 화면(ConsultAnswer)이 있어 뺍니다. */
export function quickDecisionFor(question, userId) {
  if (question?.kind !== 'question' || question.locked || question.deleted || !question.meta?.needsDecision) return false;
  if (question.meta.consult || question.meta.closed || question.meta.closedByServer || !Number.isSafeInteger(question.bodyRev)) return false;
  const targets = question.meta.targets?.length ? question.meta.targets.map(t => t.userId) : [question.targetUserId];
  return targets.includes(userId);
}

/** Mac 질문 카드: 받은 사람별 상태(row)가 아직 답하지 않은 상태일 때만 엽니다. 상태를 모르면(row 없음) 열지 않습니다. */
export function quickDecisionOpen(question, userId, row) {
  return quickDecisionFor(question, userId) && !!row && row.userId === userId && !NOT_OPEN.has(row.state);
}

const attempts = new Map();
const keyOf = (roomId, questionId) => `${roomId}:${questionId}`;
const newClientId = () => `quick-${globalThis.crypto.randomUUID()}`;

/** 이 질문의 진행 중인 시도(없으면 null). 화면이 다시 그려져도 같은 시도를 이어 갑니다. */
export const quickAttemptOf = (roomId, questionId) => attempts.get(keyOf(roomId, questionId)) || null;

/** 사유 칸을 고칠 수 없는 시도인지: 답글이 이미 올라갔거나(request), 답글을 보냈는데 응답을 받지 못함(unconfirmed). 다시 보내기·취소만 할 수 있어요. */
export const quickReasonLocked = (attempt) => !!(attempt?.request || attempt?.unconfirmed);

/**
 * 시도에 든 판정 요청이 이미 판정됐는지(판정 카드에서 판정함, 다른 기기에서 판정함 등). 그러면 질문 카드의 빠른 판정 칸을 거두고 시도를 버립니다.
 * request: 화면이 가진 그 요청 글(판정이 있으면 decision 이 붙음), decided: 그 요청의 판정 글이 화면에 있는지, row: 질문 카드의 내 상태.
 */
export function quickAttemptSettled(attempt, { request = null, decided = false, row = null } = {}) {
  if (!attempt?.request) return false;
  return !!request?.decision || decided || SETTLED.has(row?.state);
}

/**
 * 스레드의 "답글만으로는 판정이 끝나지 않아요" 줄을 띄울 내 판정 요청(Mac ThreadPanel): 내가 직접 쓴 답글에서 생긴 요청(서버 meta.direct)만.
 * 내 AI 초안에서 생긴 요청은 내가 답글을 쓴 것이 아니라 이 안내가 맞지 않아요(판정 카드가 초안과 함께 판정으로 이어 줌).
 */
export const directOpenRequest = (requests, userId) =>
  (requests || []).find((m) => m.targetUserId === userId && m.meta?.direct && !m.decision && !m.meta?.outdatedQuestion && !m.locked && !m.deleted) || null;

/** 폰 스레드의 같은 줄: 질문의 판정 기록(questionDecisions)과 내 차례 목록의 판정 항목(/api/my-turn, 직접 답글이면 direct)으로 요청 번호를 찾아요. */
export function directOpenRequestId(records, turnDecisions, userId) {
  const direct = new Set((turnDecisions || []).filter((d) => d.direct).map((d) => d.messageId));
  return (records || []).find((r) => r.targetUserId === userId && !r.outcome && !r.outdatedQuestion && direct.has(r.requestId))?.requestId ?? null;
}

/** 시도를 버립니다(끝났거나 사용자가 취소함). */
export function forgetQuickAttempt(roomId, questionId) {
  attempts.delete(keyOf(roomId, questionId));
}

function attemptFor(roomId, questionId) {
  const key = keyOf(roomId, questionId);
  if (!attempts.has(key)) attempts.set(key, { clientId: newClientId(), request: null, answerRev: 0, outcome: '', reason: '', unconfirmed: false });
  return attempts.get(key);
}

const fail = (code, key = `errors.${code}`) => Object.assign(new Error(tNow(key)), { code });

/**
 * 판정과 사유를 한 번에 보냅니다.
 * api(method, path, body): 방 서버 요청(앱이 본문을 잠가 올림). decide(request, outcome, note, expectedAnswerRev): 판정 카드와 같은 판정 길.
 * basis: 직접 답글에 함께 보내는 질문 판·미리보기(directReplyBasis). 없으면 판정 요청이 생기지 않으므로 보내지 않습니다.
 * 판정 메모: 조건부 동의는 판정 카드에서 조건(메모)을 꼭 적어야 하므로 사유를 메모로도 넘기고(메모 칸 상한까지), 동의·반대는 비워 둡니다
 * (긴 길에서 답글만 쓰고 메모 없이 판정한 것과 같음). 사유 전체는 답글과 판정 당시 답변 기록에 남습니다.
 * 답글을 보내고 응답을 받지 못했으면(unconfirmed) 다시 보낼 때 그때의 사유를 그대로 보냅니다(새로 받은 reason 은 쓰지 않음).
 * 실패하면 오류를 던지고, 답글은 올라갔는데 판정만 못 했으면 오류에 partial: true 를 붙입니다.
 */
export async function sendQuickDecision({ api, decide, roomId, question, basis, outcome, reason }) {
  const text = String(reason || '').trim();
  if (!QUICK_OUTCOMES.includes(outcome)) throw fail('bad_outcome');
  if (!text) throw fail('empty');
  const attempt = attemptFor(roomId, question.id);
  attempt.outcome = outcome;
  if (!quickReasonLocked(attempt)) attempt.reason = text;
  if (!attempt.request) {
    if (!basis || !Number.isSafeInteger(basis.expectedQuestionRev)) throw fail('question_unavailable');
    // 응답을 받을 때까지는 서버에 올라갔는지 몰라요: 이 시도의 사유를 잠가 두고, 다시 보낼 때 같은 clientId·같은 사유로 보냅니다.
    attempt.unconfirmed = true;
    const out = await api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', threadId: question.id, body: attempt.reason, clientId: attempt.clientId, ...basis });
    attempt.unconfirmed = false;
    const [reply, ...rest] = out?.messages || [];
    const request = rest.find(m => m.kind === 'decision_request' && m.meta?.questionId === question.id && m.meta?.direct && m.meta?.draftId === reply?.id);
    if (!request) {
      // 답글은 올라갔지만 서버가 판정 요청을 만들지 않았어요(예: 내 봇의 답에서 생긴 요청이 이미 있음). 판정 카드에서 판정하게 합니다.
      forgetQuickAttempt(roomId, question.id);
      throw Object.assign(fail('no_request', 'chat.msg.quickNoRequest'), { partial: true });
    }
    attempt.request = request;
    attempt.answerRev = Number.isSafeInteger(reply.bodyRev) ? reply.bodyRev : 0;
  }
  try {
    const note = outcome === 'conditional' ? attempt.reason.slice(0, NOTE_MAX) : '';
    const result = await decide(attempt.request, outcome, note, attempt.answerRev);
    forgetQuickAttempt(roomId, question.id);
    return result;
  } catch (e) {
    // 이미 판정됐거나 질문·답글이 바뀌어 이 요청으로는 더 판정할 수 없으면 시도를 버립니다(판정 카드가 지금 상태를 보여 줌).
    if (['decided', 'question_changed', 'answer_changed', 'no_request', 'not_decider'].includes(e?.code)) forgetQuickAttempt(roomId, question.id);
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { partial: true });
  }
}
