// 여러 일 멈추기(lib/stopTasks.js): 안 된 것은 몇 개든 알림 한 번
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopTasks } from '../src/lib/stopTasks.js';
import { setLocale } from '../core/i18n/index.mjs';

test('여럿을 멈추다 안 된 것이 있으면 몇 개인지 한 번만 알리고, 모두 되면 조용함', async () => {
  const said = [];
  const say = (m, tone) => { said.push(m); assert.equal(tone, 'error', '못 멈춘 것은 체크 표시로 알리지 않음'); };
  assert.equal(await stopTasks(['a', 'b'], async () => ({ stopped: true }), say), 0);
  assert.deepEqual(said, []);
  assert.equal(await stopTasks(['a', 'b', 'c'], async (id) => { if (id !== 'a') throw new Error('Mac이 답하지 않아요.'); return true; }, say), 2);
  assert.deepEqual(said.splice(0), ['2개를 멈추지 못했어요. Mac이 답하지 않아요.']);
  assert.equal(await stopTasks(['a', 'b', 'c'], async () => ({ stopped: false }), say), 3);
  assert.deepEqual(said.splice(0), ['3개를 멈추지 못했어요.']);
  await stopTasks(['a'], async () => false, say);
  await stopTasks(['a'], async () => { throw new Error('지금은 멈출 수 없어요.'); }, say);
  assert.deepEqual(said.splice(0), ['멈추지 못했어요.', '지금은 멈출 수 없어요.']);
  setLocale('en');
  try { await stopTasks(['a', 'b'], async (id) => id === 'a', say); } finally { setLocale('ko'); }
  assert.deepEqual(said, ["Couldn't stop 1 task."]);
});
