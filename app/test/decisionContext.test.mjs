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
    { answer: { roomId, kind: 'chat', body: 'different current draft', deleted: true } },
    { question: { id: 8, deleted: true } }, { question: { id: 8, locked: true } },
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

test('a long approval can use unused detail space without losing its middle condition', async () => {
  const body = 'a'.repeat(3000) + '<middle condition>' + 'b'.repeat(3000);
  const text = await approvedDecisionContext(async () => ({
    decisions: [detail(1, { answer: { roomId, kind: 'chat', body } }), detail(2)],
  }), roomId, summaries(1, 2));
  assert.match(text, /#1.*full approved answer/);
  assert.match(text, /&lt;middle condition&gt;/);
  assert.doesNotMatch(text, /excerpt/);
});

test('a later turn backfills deferred answers and retries a transient error once without resending completed details', async () => {
  const calls = [];
  const read = async path => {
    const id = Number(path.split('=').pop());
    calls.push(id);
    if (id === 2) throw new Error('offline');
    return { decisions: [detail(id)] };
  };
  let prior = [];
  for (let i = 0; i < 3; i++) {
    const rows = summaries(1, 2, 3, 4);
    const text = await approvedDecisionContext(read, roomId, rows, prior);
    if (i === 2) assert.equal(text, '');
    prior = rows;
  }
  assert.deepEqual(calls, [1, 2, 3, 4, 2]);
});

test('retry waiting details while leaving blocked records unavailable', async () => {
  const reads = [];
  let prior = [];
  for (let i = 0; i < 4; i++) {
    const rows = summaries(1, 2);
    const text = await approvedDecisionContext(async path => {
      const id = Number(path.split('=').pop());
      reads.push(id);
      const locked = id === 2 ? 'blocked' : i < 2 ? 'waiting' : null;
      return { decisions: [detail(id, { answer: { roomId, kind: 'chat', body: 'approved text ' + id, locked } })] };
    }, roomId, rows, prior);
    if (i === 2) assert.match(text, /approved text 1/);
    else assert.doesNotMatch(text, /approved text/);
    assert.doesNotMatch(text, /approved text 2/);
    prior = rows;
  }
  assert.deepEqual(reads, [1, 2, 1, 1]);
});

test('fresh session shares the current turn request budget but never inherits old delivery status', async () => {
  const reads = [], turnReads = new Map();
  const read = async path => {
    const id = Number(path.split('=').pop());
    reads.push(id);
    return { decisions: [detail(id)] };
  };
  const previous = summaries(4, 3, 2).map(row => ({ ...row, detail: 'done' }));
  const current = summaries(4, 3, 2, 1), fresh = summaries(4, 3, 2, 1);
  await approvedDecisionContext(read, roomId, current, previous, turnReads);
  assert.deepEqual(reads, [1]);
  const text = await approvedDecisionContext(read, roomId, fresh, [], turnReads);
  assert.deepEqual(reads, [1, 4, 3]);
  assert.match(text, /#2: summary only/);
  await approvedDecisionContext(read, roomId, summaries(4, 3, 2, 1), fresh);
  assert.deepEqual(reads, [1, 4, 3, 2]);
});
