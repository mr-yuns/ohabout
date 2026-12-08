// 실제 AI 확인 도구(scripts/sim/spike.mjs)의 순수 함수. 실제 앱·에이전트는 띄우지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefWithAnswer } from '../scripts/sim/spike.mjs';

test('harness 기록: 기준 문서 답 원문은 가리고 4000자로 자르며, 기다리다 시간이 다 돼 brief 가 없어도 남긴다', () => {
  const done = briefWithAnswer({ status: 'failed' }, ['[요구사항]\n- a', 'Done. mail me at someone@example.com']);
  assert.deepEqual(done, { status: 'failed', answer: '[요구사항]\n- a\n\nDone. mail me at <email>' });
  const late = briefWithAnswer(null, ['half written answer']);
  assert.deepEqual(late, { status: 'timeout', answer: 'half written answer' }, '시간 초과에도 답 원문을 남김');
  assert.equal(briefWithAnswer(null, ['x'.repeat(5000)]).answer.length, 4000);
  assert.deepEqual(briefWithAnswer(null, []), { status: 'timeout', answer: '' });
});
