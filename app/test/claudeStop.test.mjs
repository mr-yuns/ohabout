// Claude 중지(#2): 사용자가 멈추면 interrupt({ cancelQueued }) 로 지금 차례만 멈추고, 실패하거나 끝나지 않으면 abort 로 끊습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gentleStop, INTERRUPT_GRACE_MS } from '../electron/ai/claude.mjs';

function clock() {
  const timers = [];
  return {
    setTimer: (fn, ms) => { const t = { fn, ms, on: true }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.on = false; },
    fire: () => timers.filter((t) => t.on).forEach((t) => { t.on = false; t.fn(); }),
    pending: () => timers.filter((t) => t.on).length,
  };
}
const tick = () => new Promise((r) => setImmediate(r));

test('interrupt 가 있으면 끊지 않고 interrupt(cancelQueued) 를 부르며, 실행이 끝나면 타이머를 거둠', async () => {
  const c = clock();
  const calls = [];
  let aborted = 0;
  const stop = gentleStop({ query: { interrupt: async (o) => { calls.push(o); return { still_queued: [] }; } }, abort: () => { aborted += 1; }, ...c });
  await tick();
  assert.deepEqual(calls, [{ cancelQueued: true }]);
  assert.equal(aborted, 0);
  assert.equal(c.pending(), 1);
  stop.done();
  assert.equal(c.pending(), 0);
  c.fire();
  assert.equal(aborted, 0);
});

test('정해진 시간 안에 끝나지 않으면 abort 로 끊음(한 번만)', async () => {
  const c = clock();
  let aborted = 0;
  gentleStop({ query: { interrupt: () => new Promise(() => {}) }, abort: () => { aborted += 1; }, graceMs: 10, ...c });
  await tick();
  c.fire();
  c.fire();
  assert.equal(aborted, 1);
  assert.ok(INTERRUPT_GRACE_MS < 10e3, '프로세스 강제 종료(10초)보다 먼저 끊어야 해요');
});

test('interrupt 가 실패하거나 없으면 바로 abort', async () => {
  let aborted = 0;
  gentleStop({ query: { interrupt: async () => { throw new Error('no'); } }, abort: () => { aborted += 1; }, ...clock() });
  await tick();
  assert.equal(aborted, 1);
  gentleStop({ query: {}, abort: () => { aborted += 1; }, ...clock() });
  assert.equal(aborted, 2);
});

test('실행부: 사용자 멈춤만 interrupt, 멈춘 차례의 result 뒤에는 입력을 닫고 "멈췄어요"로 끝냄(되돌리기 보관은 부른 쪽의 catch 가 그대로 함)', () => {
  const src = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(src, /signal\.reason === 'user' && q && input && !input\.closed\) stopping = gentleStop/);
  // 멈춘 차례의 result 는 결과로 세지 않고(skipResult) 입력을 닫음
  assert.match(src, /turn\.handle\(msg, \{ skipResult: !!stopping, foreign: !mine \}\);\n\s+if \(msg\.type === 'result' && stopping\) input\?\.close\(\);/);
  assert.match(src, /if \(stopping\) throw ownError\(t\('agents\.stoppedDot'\), \{ code: 'stopped' \}\);/);
});
