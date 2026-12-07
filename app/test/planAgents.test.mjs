// 계획 승인 카드(Claude ExitPlanMode)와 보조 AI(하위 에이전트) 펼쳐 보기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { planText, planReply, PLAN_KEEP_MESSAGE, showTool } from '../electron/ai/claude.mjs';
import { liveFeed, subFeed, finalParts } from '../electron/ai/feed.mjs';
import { showCodexEvent } from '../electron/ai/codex.mjs';
import { nestParts, agentStats, planStateLabel, APPROVAL_STATE } from '../src/lib/aiParts.js';

test('계획 글: plan 글, 없으면 설정 폴더의 plans/ 안 .md 파일만(크기 제한)', () => {
  assert.equal(planText({ plan: '# 계획\n1. 고치기' }), '# 계획\n1. 고치기');
  const fs = { read: (p) => `읽음:${p}`, size: () => 10, home: '/h', env: {} };
  assert.equal(planText({ planFilePath: '/h/.claude/plans/a.md' }, fs), '읽음:/h/.claude/plans/a.md');
  assert.equal(planText({ planFilePath: '/h/.claude/plans/../../.ssh/id_rsa.md' }, fs), '');
  assert.equal(planText({ planFilePath: '/etc/passwd' }, fs), '');
  assert.equal(planText({ planFilePath: '/h/.claude/plans/a.txt' }, fs), '');
  assert.equal(planText({ planFilePath: '/h/.claude/plans/a.md' }, { ...fs, size: () => 999999 }), '');
  assert.equal(planText({ planFilePath: '/c/plans/b.md' }, { ...fs, env: { CLAUDE_CONFIG_DIR: '/c' } }), '읽음:/c/plans/b.md');
});

test('계획 카드의 답: 승인하고 매번 묻기·편집 자동 수락만 허용, 그 밖은 계속 계획', () => {
  assert.deepEqual(planReply('plan-acceptEdits', { a: 1 }), { mode: 'acceptEdits', result: { behavior: 'allow', updatedInput: { a: 1 } } });
  assert.equal(planReply('plan-default').mode, 'default');
  for (const a of ['deny', 'once', 'room', 'plan-bypassPermissions', 'plan-auto', 'toString', undefined]) assert.deepEqual(planReply(a), { mode: '', result: { behavior: 'deny', message: PLAN_KEEP_MESSAGE } }, String(a));
  assert.equal(planStateLabel('deny'), '계속 계획하기로 했어요');
  assert.equal(planStateLabel('plan-acceptEdits'), APPROVAL_STATE['plan-acceptEdits']);
  // 메인: 계획 카드의 답은 정해진 두 값만, 승인 창의 [승인]은 매번 묻기
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /pending\.item\.kind === 'plan'\n\s*\? \(\['plan-default', 'plan-acceptEdits'\]\.includes\(answer\) \? answer : answer === 'once' \|\| answer === 'room' \? 'plan-default' : 'deny'\)/);
  // 계획 승인은 내 비공개 대화(흐름 작업이 아닌 것)에서만, 질문 조사에서는 막는 도구 그대로
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /if \(toolName === 'ExitPlanMode' && mode === 'chat' && !work\) \{/);
  assert.match(claude, /export const BLOCKED_TOOLS = \[[^\]]*'ExitPlanMode'\]/);
});

test('보조 AI(Claude Task/Agent): 안에서 한 일은 그 칸(parent) 아래로, 글은 답에 섞지 않음, 할 일은 내 목록에 섞지 않음', () => {
  const feed = liveFeed();
  showTool(feed, 'task1', 'Task', { description: '로그 찾기', prompt: '...' }, false, []);
  showTool(feed, 'r1', 'Read', { file_path: '/w/a.js' }, true, [], 'task1');
  showTool(feed, 't1', 'TodoWrite', { todos: [{ content: '보조 할 일', status: 'pending' }] }, true, [], 'task1');
  feed.subText('task1', '찾았어요.', { fresh: true });
  feed.note('task1', '로그를 훑는 중', { tokens: 100, tools: 2, ms: 65000 });
  showTool(feed, 'e1', 'Edit', { file_path: '/w/b.js', old_string: 'a', new_string: 'b' }, true, [], 'task1');
  feed.text('답이에요.');
  const parts = feed.parts();
  assert.deepEqual(parts.map((p) => [p.kind, p.parent || '']), [['tool', ''], ['tool', 'task1'], ['text', 'task1'], ['diff', 'task1'], ['text', '']]);
  assert.equal(parts[0].note, '로그를 훑는 중');
  const { top, kids } = nestParts(parts);
  assert.deepEqual(top.map((p) => p.id), ['task1', parts[4].id]);
  assert.equal(kids.get('task1').length, 3);
  assert.equal(agentStats(kids.get('task1'), parts[0].stats), '도구 2번 · 1분 5초');
  assert.equal(agentStats(kids.get('task1')), '도구 2번');
  // 기록에 남길 때 보조 AI 의 글이 답 글로 잘려 나가지 않음
  assert.equal(finalParts(parts, '답이에요.').filter((p) => p.parent).length, 3);
  // 보조 AI 칸이 없으면(잘림) 맨 위에 그대로
  assert.equal(nestParts([{ id: 'x', kind: 'tool', parent: 'gone' }]).top.length, 1);
});

test('보조 AI(Codex 협업 에이전트): 그 스레드의 알림은 보조 AI 칸 아래로', () => {
  const feed = liveFeed();
  showCodexEvent(feed, 'item/started', { item: { type: 'collabAgentToolCall', id: 'c1', prompt: '테스트 돌려 줘', receiverThreadIds: ['T2'] } });
  const sub = subFeed(feed, 'c1');
  showCodexEvent(sub, 'item/started', { item: { type: 'commandExecution', id: 'x1', command: ['npm', 'test'] } });
  showCodexEvent(sub, 'item/commandExecution/outputDelta', { itemId: 'x1', delta: 'ok' });
  showCodexEvent(sub, 'item/completed', { item: { type: 'commandExecution', id: 'x1', status: 'completed', exitCode: 0 } });
  showCodexEvent(sub, 'item/agentMessage/delta', { delta: '다 ' });
  showCodexEvent(sub, 'item/agentMessage/delta', { delta: '통과했어요.' });
  showCodexEvent(sub, 'item/reasoning/summaryTextDelta', { delta: '생각' });
  const parts = feed.parts();
  assert.deepEqual(parts.map((p) => [p.kind, p.id, p.parent || '']), [['tool', 'c1', ''], ['tool', 'c1/x1', 'c1'], ['text', parts[2].id, 'c1']]);
  assert.equal(parts[1].status, 'done');
  assert.equal(parts[1].output, 'ok');
  assert.equal(parts[2].text, '다 통과했어요.');
  // 실행부: 보조 AI 스레드의 알림은 끝남 판정·답 글에 쓰지 않음
  const codex = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(codex, /if \(params\.threadId && children\.has\(params\.threadId\)\) \{\n\s*if \(method !== 'turn\/completed' && method !== 'turn\/started'\) showCodexEvent\(subFeed\(feed, children\.get\(params\.threadId\)\), method, params, \{ stopping: \(\) => stoppedBy\(signal\) \}\);\n\s*return;/);
});

test('긴 계획(2만 자 넘음)도 계획 글 상한(200KB)까지 실어 승인이 거절로 바뀌지 않고, 카드는 접었다 펼침', async () => {
  const { PLAN_MAX } = await import('../electron/ai/claude.mjs');
  assert.equal(PLAN_MAX, 200 * 1024);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /detail: full\.slice\(0, req\.kind === 'plan' \? PLAN_MAX : DETAIL_LIMIT\), truncated: full\.length > \(req\.kind === 'plan' \? PLAN_MAX : DETAIL_LIMIT\),/);
  const parts = readFileSync(new URL('../src/components/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(parts, /export const PLAN_FOLD_LINES = 40;/);
  assert.match(parts, /\{long && <button type="button" className="link-btn ai-plan-more" aria-expanded=\{all\}/);
  // 잘린 채 막을 때는 그 까닭을 카드에 보임
  assert.match(parts, /\{req\.truncated && <p className="approval-reason warn">\{sentenceLines\('계획이 200KB를 넘어/);
  assert.match(parts, /disabled=\{busy \|\| req\.truncated\} onClick=\{\(\) => answer\(next\)\}>승인하고 진행/);
});
