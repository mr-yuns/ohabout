import test from 'node:test';
import assert from 'node:assert/strict';
import { approvedDecisionContext } from '../electron/workspaceDecision.mjs';

const roomId = 12;
const detail = (requestId, changes = {}) => ({
  roomId, requestId, outcome: 'approve', replyTruncated: true, question: { id: 8 },
  answer: { roomId, kind: 'chat', body: 'full original answer' }, ...changes,
});
const summaries = (...ids) => ids.map(requestId => ({ requestId, replyTruncated: true }));

test('short decisions never fetch; only displayed long decisions are expanded from current-room exports', async () => {
  const paths = [];
  const read = async path => { paths.push(path); return { decisions: [detail(7)] }; };
  assert.equal(await approvedDecisionContext(read, roomId, [{ requestId: 6 }]), '');
  const context = await approvedDecisionContext(read, roomId, summaries(7));
  assert.deepEqual(paths, ['/api/rooms/12/decisions/export?requestId=7']);
  assert.match(context, /full original answer/);
  assert.match(context, /<room_message_[^>]+>/);
});

test('use the decision-time answer after an edit; deleted, locked, inaccessible or unrelated answers stay unavailable', async () => {
  const read = async changes => approvedDecisionContext(async () => ({
    decisions: [detail(7, { answer: { roomId, kind: 'chat', body: 'different current draft' }, ...changes })],
  }), roomId, summaries(7));
  const restored = await read({ answerChanged: true, approvedAnswerText: 'original agreed condition' });
  assert.match(restored, /original agreed condition/);
  assert.doesNotMatch(restored, /different current draft/);
  for (const changes of [
    { answerChanged: true, approvedAnswerText: null }, { locked: 'blocked' }, { question: null },
    { answer: { roomId, kind: 'chat', body: 'different current draft', locked: 'blocked' } },
    { roomId: roomId + 1 }, { requestId: 8 }, { outcome: 'closed' },
  ]) {
    const text = await read(changes);
    assert.match(text, /#7/);
    assert.doesNotMatch(text, /different current draft/);
  }
  assert.match(await approvedDecisionContext(async () => { throw new Error('network'); }, roomId, summaries(7)), /#7/);
});

test('limit lookup count and prompt size, and identify details not included by request ID', async () => {
  const calls = [];
  const read = async path => {
    const id = Number(path.split('=').pop());
    calls.push(id);
    return { decisions: [detail(id, { answer: { roomId, kind: 'chat', body: 'x'.repeat(5000) + 'Keep the last condition.' } })] };
  };
  const text = await approvedDecisionContext(read, roomId, summaries(10, 9, 8, 7));
  assert.deepEqual(calls, [10, 9, 8]);
  assert.ok(text.length < 14000);
  assert.match(text, /#7/);
  assert.match(text, /excerpt/);
  assert.match(text, /Keep the last condition/);
});
