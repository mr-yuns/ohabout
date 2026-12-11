import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { readPendingDecisions } from '../src/lib/pendingDecisions.js';

test('the channel panel refreshes decision questions and ignores stale room reads after an edit or block', async () => {
  const requests = [], states = [];
  let onEvent;
  const room = {
    api(method, path) {
      assert.equal(method, 'GET');
      assert.equal(path, '/api/rooms/7/pending-decision-questions');
      return new Promise(resolve => requests.push(resolve));
    },
    onEvent(fn) { onEvent = fn; return () => { onEvent = null; }; },
  };
  const stop = readPendingDecisions(room, 7, state => states.push(state));
  onEvent({ type: 'event', roomId: 8, event: 'decision.created' });
  onEvent({ type: 'event', roomId: 7, event: 'message.created', data: { kind: 'chat' } });
  assert.equal(requests.length, 1);
  const answer = { id: 4, body: 'Check refund terms?', awaitingUserIds: [1, 2] };
  requests[0]({ questions: [answer, { ...answer, id: 5, locked: 'waiting' }], hasMore: true });
  await delay(0);
  assert.deepEqual(states.pop(), { questions: [{ id: 4, title: answer.body, awaitingUserIds: [1, 2] }], hasMore: true });
  onEvent({ type: 'event', roomId: 7, event: 'message.created', data: { kind: 'chat', threadId: 4 } });
  await delay(90);
  onEvent({ type: 'blocks.changed' });
  assert.deepEqual(states, [{ questions: [] }], 'previously visible results are cleared immediately');
  requests[1]({ questions: [answer], hasMore: false });
  await delay(90);
  assert.equal(states.length, 1);
  stop();
  assert.equal(onEvent, null);
  requests[2]({ questions: [answer], hasMore: false });
  await delay(0);
  assert.equal(states.length, 1);
});

test('older servers use the loaded-window fallback and an inaccessible room clears its results', async () => {
  for (const [status, expected] of [[404, null], [403, []]]) {
    const state = await new Promise(resolve => readPendingDecisions({ api: async () => { throw { status }; } }, 7, resolve));
    assert.deepEqual(state.questions, expected);
  }
});
