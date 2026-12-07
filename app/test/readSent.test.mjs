// 읽음 보냄 기억의 되돌리기(src/lib/readSent.js): 실패하면 다시 보낼 수 있어야 하고, 그 사이 바뀐 값은 건드리지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rollbackSent } from '../src/lib/readSent.js';

test('요청이 실패하면 이전 값으로 되돌려 다시 보낼 수 있다', () => {
  const m = new Map([[1, 10]]);
  m.set(1, 20); // 보내기 전에 먼저 기억
  assert.equal(rollbackSent(m, 1, 20, 10), true);
  assert.equal(m.get(1), 10);
});

test('이전 값이 없었으면 기억을 지운다', () => {
  const m = new Map();
  m.set(5, 30);
  rollbackSent(m, 5, 30, undefined);
  assert.equal(m.has(5), false);
  m.set(5, 30);
  rollbackSent(m, 5, 30, 0);
  assert.equal(m.has(5), false);
});

test('그 사이 다른 경로가 값을 바꿨다면 되돌리지 않는다', () => {
  const m = new Map([[1, 20]]);
  m.set(1, 99); // 방을 다시 열며 서버 값으로 덮어씀
  assert.equal(rollbackSent(m, 1, 20, 10), false);
  assert.equal(m.get(1), 99);
});

test('비워진 기억(계정 바꿈)에는 옛 값을 되살리지 않는다', () => {
  const m = new Map([[1, 20]]);
  m.clear();
  assert.equal(rollbackSent(m, 1, 20, 10), false);
  assert.equal(m.has(1), false);
});

import { appendPosted, postOutcome } from '../src/lib/postSent.js';

test('보내는 중 다른 방으로 옮기면 보낸 글을 지금 방에 붙이지 않는다', () => {
  const snap = { room: { id: 2 }, hasNewer: false, messages: [{ id: 1 }] };
  assert.equal(postOutcome(snap, 1), 'ignore');
  assert.equal(appendPosted(snap, 1, [{ id: 9 }]), snap);
  assert.equal(postOutcome(null, 1), 'ignore');
});

test('같은 방이면 붙이고, 옛 글을 보던 중이면 최신으로 돌아간다', () => {
  const snap = { room: { id: 1 }, hasNewer: false, messages: [{ id: 1 }] };
  assert.equal(postOutcome(snap, 1), 'append');
  assert.deepEqual(appendPosted(snap, 1, [{ id: 1 }, { id: 2 }]).messages.map((m) => m.id), [1, 2]);
  assert.equal(postOutcome({ ...snap, hasNewer: true }, 1), 'latest');
});

test('스레드 직접 답글과 판정 카드가 한 응답으로 오면 카드만 채널에 보이고 이벤트 중복은 합쳐짐', async () => {
  const { applyThreadPost } = await import('../src/lib/postSent.js');
  const root = { id: 8, thread: { count: 0, unread: 0 } };
  const reply = { id: 12, threadId: 8, threadRoot: { id: 8, thread: { count: 1 } } };
  const decision = { id: 13, kind: 'decision_request' };
  const snap = { room: { id: 2 }, messages: [root] };
  const result = applyThreadPost(snap, 2, reply, [reply, decision]);
  assert.deepEqual(result.messages.map(m => m.id), [8, 13]);
  assert.deepEqual(result.messages[0].thread, { count: 1, unread: 0 });
  assert.deepEqual(applyThreadPost(result, 2, reply, [reply, decision]), result);
  assert.deepEqual(applyThreadPost({ ...snap, hasNewer: true }, 2, reply, [reply, decision]).messages.map(m => m.id), [8]);
});
