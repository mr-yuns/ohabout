import { questionBasisPreview } from '@core/quotes.mjs';

export const decisionRecipients = (members, meId) => (members || []).filter((person) =>
  Number.isSafeInteger(person.userId) && person.userId !== meId && !person.disabled);

const isRecipient = (question, meId) => question.targetUserId === meId || question.meta?.targets?.some((target) => target.userId === meId);

// Load the current channel copy before publishing a private review. The server
// checks the revision again when the encrypted message is submitted.
export async function postWorkspaceDecision({ room, roomId, meId, epoch, review, recipient, text, clientId, t, beforeSend, confirmDecision = false }) {
  const body = text.trim();
  if (!body || body.length > 20000) throw new Error(t('mobile.wsScreen.invalidText'));
  if (room.epoch !== epoch) throw new Error(t('mobile.wsScreen.accountChanged'));
  let message;
  let path = `/api/rooms/${roomId}/messages`;
  if (review) {
    const { message: question } = await room.api('GET', `/api/rooms/${roomId}/messages/${review.questionId}`);
    if (!question || question.roomId !== roomId || question.id !== review.questionId || !question.body?.trim() || question.kind !== 'question' || !question.meta?.needsDecision || question.meta.consult || question.meta.closed || question.meta.closedByServer
      || question.deleted || question.locked || question.concealed || question.blockedByViewer || !isRecipient(question, meId)
      || !Number.isSafeInteger(review.questionRev) || question.bodyRev !== review.questionRev) throw new Error(t('flow.consult.changed'));
    const reply = { expectedQuestionRev: question.bodyRev, questionBasis: questionBasisPreview(question.body), body, clientId };
    if (confirmDecision) {
      path = `/api/rooms/${roomId}/questions/${question.id}/decision-reply`;
      message = reply;
    } else message = { ...reply, kind: 'chat', threadId: question.id };
  } else {
    const { members } = await room.api('GET', `/api/rooms/${roomId}`);
    if (!decisionRecipients(members, meId).some((m) => m.userId === recipient)) throw new Error(t('mobile.wsScreen.chooseRecipient'));
    message = { kind: 'question', body, clientId, targetUserId: recipient, meta: { needsDecision: true, decisionKind: 'review', workspaceReview: true } };
  }
  if (room.epoch !== epoch) throw new Error(t('mobile.wsScreen.accountChanged'));
  beforeSend?.();
  return (await room.api('POST', path, message)).messages?.[0];
}
