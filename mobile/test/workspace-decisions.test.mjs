import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionRecipients, postWorkspaceDecision } from '../src/ui/workspaceDecision.js';
import { slimEntry } from '../../app/electron/remoteAi.mjs';

const t = (k) => k;
const question = { id: 13, roomId: 7, kind: 'question', meta: { needsDecision: true }, targetUserId: 2, bodyRev: 2, body: 'Which policy should we publish?' };
const review = { questionId: 13, questionRev: 2 };
function context(memberMessage = question) {
  const sent = [];
  const room = { epoch: 5, api: async (method, path, value) => {
    if (method === 'GET' && path.endsWith('/messages/13')) return { message: memberMessage };
    if (method === 'GET') return { members: [{ userId: 2 }, { userId: 3 }, { userId: 9, disabled: true }] };
    sent.push(value); return { messages: [{ ...value, id: 14 }] };
  } };
  return { room, sent, meId: 2, roomId: 7, epoch: room.epoch, text: '  Edited before sending  ', clientId: 'abc', t };
}

test('send only the reviewed text to one active colleague, or reply to the original revision', async () => {
  const c = context();
  assert.deepEqual(decisionRecipients([{ userId: 2 }, { userId: 3 }, { userId: 9, disabled: true }], 2), [{ userId: 3 }]);
  await postWorkspaceDecision({ ...c, recipient: 3 });
  await postWorkspaceDecision({ ...c, review });
  assert.deepEqual(c.sent[0], { kind: 'question', body: 'Edited before sending', clientId: 'abc', targetUserId: 3, meta: { needsDecision: true, decisionKind: 'review', workspaceReview: true } });
  assert.deepEqual(c.sent[1], { kind: 'chat', threadId: 13, expectedQuestionRev: 2, questionBasis: question.body, body: 'Edited before sending', clientId: 'abc' });
});

test('explicitly recording a reviewed reply calls the atomic endpoint', async () => {
  const c = context();
  let recorded;
  const api = c.room.api;
  c.room.api = (method, path, value) => {
    if (method === 'GET') return api(method,path,value);
    recorded = { method, path, value };
    return { messages: [{id:40,kind:'chat'}, {id:41,kind:'decision_request'}, {id:42,kind:'decision'}] };
  };
  const result = await postWorkspaceDecision({ ...c, review, confirmDecision: true });
  assert.equal(result.id, 40);
  assert.equal(recorded.path, '/api/rooms/7/questions/13/decision-reply');
  assert.equal(recorded.value.expectedQuestionRev, 2);
  assert.equal(recorded.value.body, 'Edited before sending');
});

test('inactive or different recipient, closed, stale, unreadable, and changed account cannot post', async () => {
  const c = context();
  for (const id of [2, 9, 999]) await assert.rejects(postWorkspaceDecision({ ...c, recipient: id }), /chooseRecipient/);
  await assert.rejects(postWorkspaceDecision({ ...c, epoch: 4, recipient: 3 }), /accountChanged/);
  assert.equal(c.sent.length, 0);
  for (const m of [{ ...question, bodyRev: 3 }, { ...question, targetUserId: 9 }, { ...question, locked: true }, { ...question, deleted: true },
    { ...question, meta: { needsDecision: true, consult: { v: 1 } } }, { ...question, meta: { needsDecision: true, closed: true } }]) {
    const x = context(m);
    await assert.rejects(postWorkspaceDecision({ ...x, review }), /consult.changed/);
    assert.equal(x.sent.length, 0);
  }
});

test('review records send only the question id and viewed revision to the same account phone', () => {
  const yes = slimEntry({ type: 'ai', text: 'draft', decisionReview: { ...review, privateExtra: 'no' } });
  assert.deepEqual(yes.decisionReview, review);
  assert.ok(!slimEntry({ type: 'ai', text: 'other', decisionReview: { questionId: -1, questionRev: 1 } }).decisionReview);
});
