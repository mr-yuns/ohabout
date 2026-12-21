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

test('접속 집합을 통째로 다시 받으면 그 전에 온 사건은 버림(하나씩 고칠 때도 다시 받은 값이 덮음)', () => {
  const tasks = [];
  let applied = 0;
  const q = createPresenceQueue(() => { applied += 1; }, (fn) => tasks.push(fn));
  q.push(5, true);
  q.clear();
  tasks.shift()();
  assert.equal(applied, 0);
  q.push(6, true);
  tasks.shift()();
  assert.equal(applied, 1, '그 뒤 사건은 그대로');
});
