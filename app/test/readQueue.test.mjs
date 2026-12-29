// 여러 파일을 읽는 줄(lib/readQueue.js): 한 번에 몇 개씩, 화면에 보이는 것부터.
import test from 'node:test';
import assert from 'node:assert/strict';
import { farFrom, readQueue } from '../src/lib/readQueue.js';

const tick = () => new Promise((r) => { setTimeout(r, 0); });

test('한 번에 넷까지만 읽고, 하나가 끝나면 다음을 읽어요. 실패해도 멈추지 않음', async () => {
  const started = [];
  const ends = new Map();
  let most = 0;
  const q = readQueue((k) => { started.push(k); most = Math.max(most, started.length - (10 - left())); return new Promise((ok, no) => ends.set(k, k === 'f2' ? no : ok)); });
  let done = 0;
  const left = () => 10 - done;
  q.add(Array.from({ length: 10 }, (_, i) => `f${i}`));
  await tick();
  assert.deepEqual(started, ['f0', 'f1', 'f2', 'f3']);
  while (ends.size) { const [k, end] = [...ends][0]; ends.delete(k); done += 1; end(new Error('x')); await tick(); }
  assert.equal(started.length, 10);
  assert.ok(most <= 4, `한때 ${most}개`);
  assert.equal(q.size, 0);
});

test('고를 때마다 화면을 다시 재서 보이는 파일부터 읽어요(굴리면 그 자리부터)', async () => {
  const started = [];
  const ends = [];
  let view = { top: 300, bottom: 500 };
  const box = (k) => { const n = Number(k.slice(1)); return n > 7 ? null : { top: n * 100, bottom: n * 100 + 100 }; };
  const q = readQueue((k) => { started.push(k); return new Promise((r) => ends.push(r)); }, { limit: 1, near: () => (k) => farFrom(box(k), view) });
  q.add(['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']);
  const next = async () => { ends.shift()(); await tick(); };
  await tick();
  await next();
  assert.deepEqual(started, ['f2', 'f3'], '경계에 닿은 것부터 보이는 차례로');
  view = { top: 610, bottom: 700 };
  await next();
  assert.equal(started.at(-1), 'f6', '굴린 자리부터');
  q.drop('f7');
  while (ends.length) await next();
  assert.equal(started.at(-1), 'f8', '아직 그려지지 않은 것은 맨 뒤');
  assert.ok(!started.includes('f7'), '접은 파일은 읽지 않음');
});

test('같은 파일은 줄에 한 번만 서고, 비우면 더 읽지 않아요', async () => {
  const started = [];
  const ends = [];
  const q = readQueue((k) => { started.push(k); return new Promise((r) => ends.push(r)); }, { limit: 1 });
  q.add(['a', 'b', 'b', 'c']);
  q.add(['b', 'c']);
  assert.equal(q.size, 3);
  q.clear();
  await tick();
  ends[0]();
  await tick();
  assert.deepEqual(started, ['a']);
});
