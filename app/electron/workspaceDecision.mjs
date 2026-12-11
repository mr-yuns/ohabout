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
