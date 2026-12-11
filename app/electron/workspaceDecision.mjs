// Only pass channel content read from the current account and room into a private session.
// A reply to a reviewed question must still refer to the same public revision when it is sent.
import { t } from '../core/i18n/index.mjs';
import { fence } from './prompts.mjs';

const fail = code => { throw Object.assign(new Error(t('errors.' + code)), { code, friendly: true }); };
const validId = id => Number.isSafeInteger(id) && id > 0;
async function readMessage(read, roomId, id) {
  if (!validId(roomId) || !validId(id)) fail('no_request');
  const { message } = await read(`/api/rooms/${roomId}/messages/${id}`);
  if (message?.id !== id || message.roomId !== roomId || message.deleted || message.locked) fail('question_deleted');
  return message;
}
function checkQuestion(q, meId) {
  if (q.kind !== 'question' || !q.meta?.needsDecision || q.meta.consult || q.meta.closed || q.meta.closedByServer || !q.body?.trim()) fail('no_request');
  if (q.targetUserId !== meId && !q.meta.targets?.some(m => m.userId === meId)) fail('not_target');
}
export async function readQuestionForReply(read, roomId, meId, ref) {
  const q = await readMessage(read, roomId, ref?.questionId);
  checkQuestion(q, meId);
  if (!Number.isSafeInteger(ref.questionRev) || ref.questionRev !== (q.bodyRev ?? 0)) fail('question_changed');
  return q;
}
export async function decisionReviewInput(read, roomId, messageId, meId) {
  const m = await readMessage(read, roomId, messageId);
  if (m.kind === 'question') {
    checkQuestion(m, meId);
    return { text: t('chat.shareBox.reviewRequest'), context: fence(m.body), reply: { questionId: m.id, questionRev: m.bodyRev ?? 0 } };
  }
  if (m.kind !== 'decision_request' || m.meta?.askerId !== meId || m.meta.outdatedQuestion || !m.decision?.outcome || ['closed', 'superseded'].includes(m.decision.outcome)) fail('no_request');
  const { decisions } = await read(`/api/rooms/${roomId}/decisions/export?requestId=${m.id}`);
  const d = decisions?.find(d => d.requestId === m.id);
  if (!d || d.locked || !d.question || d.question.locked || d.question.id !== m.meta.questionId || d.outcome !== m.decision.outcome) fail('no_request');
  const oldQuestion = (d.question.bodyRev ?? 0) !== (m.meta.questionRev ?? 0);
  const facts = {
    question: oldQuestion ? m.meta.questionBasis : d.question.body,
    answer: d.answer?.locked ? undefined : d.answerChanged ? d.approvedAnswerText : d.answer?.body,
    outcome: d.outcome, choice: d.choice, note: d.note, decidedBy: d.decidedByName,
  };
  return { text: t('chat.shareBox.resumeRequest'), context: fence(JSON.stringify(facts)) };
}

// Decision summaries are available to the room, but full answers can have
// stricter history or block visibility. Read each approved answer as the viewer.
const MAX_DETAIL_REQUESTS = 3;
const MAX_DETAIL_CHARS = 4000;
export async function approvedDecisionContext(read, roomId, rows) {
  const long = rows.filter(row => row.replyTruncated && validId(row.requestId));
  if (!long.length) return '';
  const details = await Promise.all(long.slice(0, MAX_DETAIL_REQUESTS).map(async ({ requestId }) => {
    let record;
    try {
      const result = await read(`/api/rooms/${roomId}/decisions/export?requestId=${requestId}`);
      record = result.decisions?.find(d => d.requestId === requestId && d.roomId === roomId);
    } catch {
      // Keep working from the short, already disclosed decision if offline.
    }
    const answer = record?.answer;
    const visible = record?.outcome === 'approve' && record.replyTruncated && !record.locked && record.question && !record.question.locked
      && answer?.kind === 'chat' && answer.roomId === roomId && !answer.locked;
    const text = visible && (record.answerChanged ? record.approvedAnswerText : answer.body);
    if (typeof text !== 'string' || !text.trim()) return `#${requestId}: approved answer unavailable`;
    if (text.length <= MAX_DETAIL_CHARS) return `#${requestId}\n${text}`;
    const half = MAX_DETAIL_CHARS / 2;
    return `#${requestId}\n${text.slice(0, half)}\n[excerpt; see the full decision]\n${text.slice(-half)}`;
  }));
  for (const row of long.slice(MAX_DETAIL_REQUESTS)) details.push(`#${row.requestId}: excerpt only; see the full decision`);
  return fence(details.join('\n\n'));
}
