import { answerableQuestion, waitingQuestion } from '@core/decisionRequest.mjs';
import { questionBasisPreview } from '@core/quotes.mjs';

export const decisionRecipients = (members, meId) => (members || []).filter((person) =>
  Number.isSafeInteger(person.userId) && person.userId !== meId && !person.disabled);

// A question that was edited, closed or removed after the review cannot take this answer. Reading again gives the same result, so the sheet shows the reason and a way to the channel.
const changed = (t) => Object.assign(new Error(t('chat.shareBox.questionChanged')), { code: 'question_changed' });

/** The question this answer replies to. Throws code 'question_changed' when it can no longer be answered; any other error means it could not be read. */
export async function readDecisionQuestion({ room, roomId, meId, review, t }) {
  const { message: question } = await room.api('GET', `/api/rooms/${roomId}/messages/${review.questionId}`).catch((e) => { throw e?.status === 404 ? changed(t) : e; });
  if (waitingQuestion(question, { roomId, meId, review })) {
    throw Object.assign(new Error(t('mobile.wsScreen.questionFailed')), { code: 'question_waiting' });
  }
  if (!answerableQuestion(question, { roomId, meId, review })) throw changed(t);
  return question;
}

// My name as this question shows it: the asked people's names are the ones of its channel, which can differ from my account name.
export const askedNameOf = (question, me) => (question?.meta?.targets || []).find((x) => x.userId === me.id)?.name
  || (question?.targetUserId === me.id && question.targetName) || me.name;

// The account changed while this was running: that screen is already gone, so nothing is said.
const leftAccount = () => Object.assign(new Error(''), { code: 'session_changed', quiet: true });

// Load the current channel copy before publishing a private review. The server
// checks the revision again when the encrypted message is submitted.
export async function postWorkspaceDecision({ room, roomId, meId, epoch, review, recipient, text, clientId, t, beforeSend, confirmDecision = false, outcome = '' }) {
  const body = text.trim();
  if (!body || body.length > 20000) throw new Error(t('mobile.wsScreen.invalidText'));
  if (room.epoch !== epoch) throw leftAccount();
  let message;
  let path = `/api/rooms/${roomId}/messages`;
  if (review) {
    const question = await readDecisionQuestion({ room, roomId, meId, review, t });
    const reply = { expectedQuestionRev: question.bodyRev, questionBasis: questionBasisPreview(question.body), body, clientId };
    if (confirmDecision) {
      path = `/api/rooms/${roomId}/questions/${question.id}/decision-reply`;
      message = { ...reply, outcome };
    } else message = { ...reply, kind: 'chat', threadId: question.id };
  } else {
    const { members } = await room.api('GET', `/api/rooms/${roomId}`);
    if (!decisionRecipients(members, meId).some((m) => m.userId === recipient)) throw new Error(t('mobile.wsScreen.chooseRecipient'));
    message = { kind: 'question', body, clientId, targetUserId: recipient, meta: { needsDecision: true, decisionKind: 'review', workspaceReview: true } };
  }
  if (room.epoch !== epoch) throw leftAccount();
  beforeSend?.();
  return (await room.api('POST', path, message)).messages?.[0];
}
