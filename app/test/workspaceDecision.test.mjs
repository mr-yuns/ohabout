import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionReviewInput, readQuestionForReply } from '../electron/workspaceDecision.mjs';

const question = { id: 10, roomId: 2, kind: 'question', authorId: 1, targetUserId: 3, bodyRev: 2, body: 'Should we keep the old policy?', meta: { needsDecision: true } };
const request = { id: 12, roomId: 2, kind: 'decision_request', meta: { askerId: 1, questionId: 10, questionRev: 2 }, decision: { outcome: 'conditional' } };
const source = (m, record = {}) => async path => path.includes('/export?') ? { decisions: [{ requestId: 12, question, answer: { body: 'Keep it.' }, outcome: 'conditional', note: 'Until June', ...record }] } : { message: m };

test('receiver reviews the verified current question; replies are revision-bound', async () => {
  const x = await decisionReviewInput(source(question), 2, 10, 3);
  assert.deepEqual(x.reply, { questionId: 10, questionRev: 2 });
  assert.match(x.context, /keep the old policy/);
  await assert.rejects(readQuestionForReply(source({...question, bodyRev: 3}), 2, 3, x.reply), { code: 'question_changed' });
  for (const m of [{...question, deleted:true}, {...question,locked:true}, {...question,roomId:7}, {...question, meta:{needsDecision:true, closed:true}}]) {
    await assert.rejects(decisionReviewInput(source(m),2,10,3));
  }
  await assert.rejects(decisionReviewInput(source(question),2,10,4));
});

test('originator resumes with chosen outcome, approved answer and note; never uses subsequently edited text', async () => {
  const {context, reply} = await decisionReviewInput(source(request,{answerChanged:true,approvedAnswerText:'Original answer',answer:{body:'Wrong new answer'}}),2,12,1);
  assert.equal(reply, undefined); assert.match(context,/Original answer/);assert.doesNotMatch(context,/Wrong new answer/);
  assert.match(context,/conditional/);assert.match(context,/Until June/);
  await assert.rejects(decisionReviewInput(source(request),2,12,3));
  await assert.rejects(decisionReviewInput(source({...request,decision:{outcome:'superseded'}}),2,12,1));
});

import { decisionRequestDraft } from '../core/decisionRequest.mjs';
test('decision drafts share only a real section, never the whole private answer', () => {
  assert.equal(decisionRequestDraft('A private investigation'), '');
  assert.equal(decisionRequestDraft('Private notes\n## 결정 요청\nShare this question.\n### 대안\nA or B?\n## 내 메모\nPrivate'), 'Share this question.\n### 대안\nA or B?');
  assert.equal(decisionRequestDraft('~~~md\n## Decision request\nexample\n~~~'), '');
  assert.equal(decisionRequestDraft('# Review\n## Decision request\nCan we approve?'), 'Can we approve?');
});
