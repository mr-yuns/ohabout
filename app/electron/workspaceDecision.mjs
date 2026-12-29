// Only pass channel content read from the current account and room into a private session.
// A reply to a reviewed question must still refer to the same public revision when it is sent.
import { t } from '../core/i18n/index.mjs';
import { fence, REPLY_DRAFT_RULE } from './prompts.mjs';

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
    return { text: t('chat.shareBox.reviewRequest'), context: `${fence(m.body)}\n\n${REPLY_DRAFT_RULE}`, reply: { questionId: m.id, questionRev: m.bodyRev ?? 0 } };
  }
  if (m.kind !== 'decision_request' || m.meta?.askerId !== meId || m.meta.outdatedQuestion || !m.decision?.outcome || ['closed', 'superseded'].includes(m.decision.outcome)) fail('no_request');
  const { decisions } = await read(`/api/rooms/${roomId}/decisions/export?requestId=${m.id}`);
  const d = decisions?.find(d => d.requestId === m.id);
  if (!d || d.locked || !d.question || d.question.locked || d.question.id !== m.meta.questionId || d.outcome !== m.decision.outcome) fail('no_request');
  const oldQuestion = (d.question.bodyRev ?? 0) !== (m.meta.questionRev ?? 0);
  const facts = {
    question: oldQuestion ? m.meta.questionBasis : d.question.body,
    answer: d.answer?.locked ? undefined : d.answerChanged ? d.approvedAnswerText : d.answer?.body,
    // A reply recorded without a verdict is stored as 'approve'; the answer itself is the decision.
    outcome: d.choice === 'reply' ? undefined : d.outcome, choice: d.choice, note: d.note, decidedBy: d.decidedByName,
  };
  return { text: t('chat.shareBox.resumeRequest'), context: fence(JSON.stringify(facts)) };
}

// Decision summaries are available to the room, but full answers can have
// stricter history or block visibility. Read each decided answer as the viewer.
// A reply is recorded with any of these outcomes, so the text for the agent says "decided", never "approved": the summary row with the same number tells which one.
const REPLY_OUTCOMES = ['approve', 'conditional', 'reject'];
const MAX_DETAIL_REQUESTS = 3;
const MAX_DETAIL_CHARS = 12000;
export function carryDecisionDetails(rows, previousRows) {
  // Only retain delivery state on this turn's rows, never the exported answers.
  // The caller remembers these rows only when the platform accepts the turn.
  const previous = new Map(previousRows.map(row => [row.requestId, row]));
  for (const row of rows) {
    if (!row.replyTruncated || !validId(row.requestId)) continue;
    const old = previous.get(row.requestId);
    if (old?.detail && old.text === row.text && old.decisionId === row.decisionId) row.detail = old.detail;
  }
}
export async function approvedDecisionContext(read, roomId, rows, previousRows = [], turnReads = new Map()) {
  carryDecisionDetails(rows, previousRows);
  const long = rows.filter(row => row.replyTruncated && validId(row.requestId) && row.detail !== 'done');
  if (!long.length) return '';
  // Fetch new or deferred answers before retrying a failed read once.
  // A fallback runs in the same turn. Reuse this turn's lookups first to stay within the request cap.
  const priority = row => turnReads.has(row.requestId) ? 0 : row.detail ? 2 : 1;
  long.sort((a, b) => priority(a) - priority(b));
  const answers = await Promise.all(long.slice(0, MAX_DETAIL_REQUESTS).map(async row => {
    const { requestId } = row;
    let record;
    try {
      if (!turnReads.has(requestId)) turnReads.set(requestId, read(`/api/rooms/${roomId}/decisions/export?requestId=${requestId}`));
      const result = await turnReads.get(requestId);
      record = result.decisions?.find(d => d.requestId === requestId && d.roomId === roomId);
    } catch {
      row.detail = row.detail === 'retry' ? 'done' : 'retry';
      return '';
    }
    const answer = record?.answer;
    row.detail = [record, record?.question, answer].some(item => item?.locked === 'waiting') ? 'waiting' : 'done';
    const visible = REPLY_OUTCOMES.includes(record?.outcome) && record.replyTruncated && !record.locked && record.question && !record.question.locked && !record.question.deleted
      && answer?.kind === 'chat' && answer.roomId === roomId && !answer.locked && !answer.deleted;
    const text = visible && (record.answerChanged ? record.approvedAnswerText : answer.body);
    return typeof text === 'string' && text.trim() ? text : '';
  }));
  // Share the same total budget. Short answers leave room for longer ones.
  let remaining = MAX_DETAIL_CHARS;
  const sizes = answers.map(text => text.length).sort((a, b) => a - b);
  let limit = remaining;
  for (const [i, size] of sizes.entries()) {
    limit = Math.floor(remaining / (sizes.length - i));
    if (size >= limit) break;
    remaining -= size;
  }
  const details = answers.map((text, i) => {
    const id = long[i].requestId;
    if (!text) return `#${id}: decided answer unavailable`;
    if (text.length <= limit) return `#${id}: full decided answer\n${text}`;
    const half = Math.floor(limit / 2);
    return `#${id}: decided answer excerpt\n${text.slice(0, half)}\n[…]\n${text.slice(-half)}`;
  });
  for (const row of long.slice(MAX_DETAIL_REQUESTS)) details.push(`#${row.requestId}: summary only`);
  return fence(details.join('\n\n'));
}
