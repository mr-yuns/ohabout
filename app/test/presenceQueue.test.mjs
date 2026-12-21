// 접속 사건 모으기(src/lib/presenceQueue.js): 같은 차례의 사건은 한 번에, 결과는 하나씩 고칠 때와 같음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPresence, createPresenceQueue } from '../src/lib/presenceQueue.js';

const oneByOne = (start, events) => events.reduce((cur, [id, on]) => applyPresence(cur, [[id, on]]), new Set(start));

test('같은 차례의 사건은 한 번에 반영하고, 결과는 하나씩 고칠 때와 같음', () => {
  const tasks = [];
  let online = new Set([1, 2]);
  let applied = 0;
  const q = createPresenceQueue((changes) => { applied += 1; online = applyPresence(online, changes); }, (fn) => tasks.push(fn));
  const events = [[3, true], [1, false], [3, false], [4, true], [3, true], [2, false], [1, true]];
  for (const [id, on] of events) q.push(id, on);
  assert.equal(tasks.length, 1, '차례는 한 번만 잡음');
  assert.equal(applied, 0, '차례 전에는 반영하지 않음');
  tasks.shift()();
  assert.equal(applied, 1, '한 번에 반영');
  assert.deepEqual([...online].sort(), [...oneByOne([1, 2], events)].sort());
  // 다음 차례는 새로
  q.push(2, true);
  assert.equal(tasks.length, 1);
  tasks.shift()();
  assert.equal(applied, 2);
  assert.ok(online.has(2));
});

test('접속 집합을 통째로 다시 받거나 계정이 바뀌면(clear) 그 전에 온 사건과 잡아 둔 차례를 버림', () => {
  const tasks = new Map();
  let next = 0;
  let applied = 0;
  const q = createPresenceQueue(() => { applied += 1; }, (fn) => { next += 1; tasks.set(next, fn); return next; }, (id) => tasks.delete(id));
  q.push(5, true);
  assert.equal(tasks.size, 1);
  q.clear();
  assert.equal(tasks.size, 0, '잡아 둔 차례(setTimeout)도 거둠');
  assert.equal(applied, 0);
  q.push(6, true);
  assert.equal(tasks.size, 1, '그 뒤 사건은 새 차례로');
  [...tasks.values()][0]();
  assert.equal(applied, 1, '그 뒤 사건은 그대로');
  q.clear();
  q.clear(); // 잡은 차례가 없어도 괜찮음
});

test('기본 차례는 setTimeout: clear 하면 실제로 부르지 않음', async () => {
  let applied = 0;
  const q = createPresenceQueue(() => { applied += 1; });
  q.push(1, true);
  q.clear();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(applied, 0);
  q.push(1, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(applied, 1);
});
