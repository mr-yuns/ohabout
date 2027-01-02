// 여러 파일을 함께 올리기(ui/atOnce.js): n 개까지 함께, 앞의 것부터, 실패하면 더 시작하지 않고 시작한 것을 기다린 뒤 첫 오류
import test from 'node:test';
import assert from 'node:assert/strict';
import { atOnce, UPLOADS_AT_ONCE } from '../src/ui/atOnce.js';

const later = () => { let ok; let no; const p = new Promise((a, b) => { ok = a; no = b; }); return { p, ok, no }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

test('n 개까지 함께 앞의 것부터 시작하고, 하나가 끝나면 다음을 시작해요', async () => {
  assert.equal(UPLOADS_AT_ONCE, 3);
  const gates = new Map();
  const started = [];
  const run = atOnce([1, 2, 3, 4, 5], 3, (x) => { started.push(x); const g = later(); gates.set(x, g); return g.p; });
  await tick();
  assert.deepEqual(started, [1, 2, 3]);
  gates.get(2).ok(); await tick();
  assert.deepEqual(started, [1, 2, 3, 4]);
  for (const x of [1, 3, 4]) gates.get(x).ok();
  await tick(); gates.get(5).ok();
  await run;
  assert.deepEqual(started, [1, 2, 3, 4, 5]);
});

test('하나가 실패하면 더 시작하지 않고, 시작한 것이 끝난 뒤에 첫 오류를 던져요', async () => {
  const gates = new Map();
  const started = [];
  let finished = false;
  const run = atOnce([1, 2, 3, 4], 2, (x) => { started.push(x); const g = later(); gates.set(x, g); return g.p; }).finally(() => { finished = true; });
  await tick();
  gates.get(1).no(new Error('첫 오류')); await tick();
  assert.deepEqual(started, [1, 2], '실패 뒤에는 시작하지 않음');
  assert.equal(finished, false, '시작한 2 를 기다림');
  gates.get(2).no(new Error('둘째 오류'));
  await assert.rejects(run, { message: '첫 오류' });
  assert.deepEqual(started, [1, 2]);
});

test('빈 목록·하나뿐이어도 그대로', async () => {
  await atOnce([], 3, () => { throw new Error('부르지 않음'); });
  const seen = [];
  await atOnce(['a'], 3, async (x) => { seen.push(x); });
  assert.deepEqual(seen, ['a']);
});
