// 실제 AI 확인 도구(scripts/sim/spike.mjs)의 순수 함수. 실제 앱·에이전트는 띄우지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefTools, briefWithAnswer, continuationCount } from '../scripts/sim/spike.mjs';
import { CONTINUATION_LOG } from '../electron/ai/acp.mjs';

test('harness 기록: 기준 문서 답 원문은 가리고 4000자로 자르며, 기다리다 시간이 다 돼 brief 가 없어도 남긴다', () => {
  const done = briefWithAnswer({ status: 'failed' }, ['[요구사항]\n- a', 'Done. mail me at someone@example.com']);
  assert.deepEqual(done, { status: 'failed', answer: '[요구사항]\n- a\n\nDone. mail me at <email>' });
  const late = briefWithAnswer(null, ['half written answer']);
  assert.deepEqual(late, { status: 'timeout', answer: 'half written answer' }, '시간 초과에도 답 원문을 남김');
  assert.equal(briefWithAnswer(null, ['x'.repeat(5000)]).answer.length, 4000);
  assert.deepEqual(briefWithAnswer(null, []), { status: 'timeout', answer: '' });
});

test('P5 harness 기록: 기준 문서의 도구 조각은 이름·종류·무리·상태만 남기고(입력·출력 없음) 가려요', () => {
  const parts = [
    { kind: 'text', text: 'hi' },
    { kind: 'tool', tool: 'Read', toolName: 'read_file', toolKind: 'read', group: 'read', status: 'done', input: '/Users/someone/secret.txt', output: 'TOKEN=abc', target: '/Users/someone/secret.txt' },
    { kind: 'tool', tool: 'Fetch someone@example.com', toolName: 'fetch someone@example.com', toolKind: 'fetch', group: 'web', status: 'denied', input: 'https://x', output: '' },
    { kind: 'tool', tool: 'Search https://example.com/private', status: 'running' },
  ];
  const out = briefTools(parts);
  assert.deepEqual(out, [
    { name: 'read_file', kind: 'read', group: 'read', status: 'done' },
    { name: 'fetch <email>', kind: 'fetch', group: 'web', status: 'denied' },
    { name: '', kind: '', group: '', status: 'running' },
  ], 'P5 고침 M5: 이름은 toolName 만(ACP 제목으로 물러나지 않음)');
  assert.ok(!JSON.stringify(out).includes('secret') && !JSON.stringify(out).includes('TOKEN'));
  assert.deepEqual(briefTools(undefined), []);
});

test('P5 harness 기록: 이어 가기는 앱 기록(main.log)의 표지 줄 수로 세요', () => {
  const log = ['2026-12-08T10:00:00.000+09:00 INFO  [acp] ' + CONTINUATION_LOG + ' (grok)', '2026-12-08T10:00:01.000+09:00 WARN  [flow] other'].join('\n');
  assert.equal(continuationCount(log), 1);
  assert.equal(continuationCount(''), 0);
  assert.equal(continuationCount(undefined), 0);
});
