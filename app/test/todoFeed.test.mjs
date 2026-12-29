// 할 일 목록이 플랫폼에서 화면까지: Claude 새 할 일 도구의 번호·하는 말·맡은 이, 차례를 넘어 이어지는 목록, ACP 새 표준(plan_update·plan_removed)과 Cursor, Codex 자식의 상태
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeTurn, startTodos } from '../electron/ai/claude.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { slimPart } from '../electron/remoteAi.mjs';
import { codexChildren } from '../electron/ai/codex.mjs';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { finalParts } from '../electron/ai/feed.mjs';
import { agentView } from '../src/lib/agentDetail.js';
import { boardOf, partTaskState } from '../src/lib/aiTasks.js';

const todoOf = (turn) => turn.feed.parts().find((p) => p.kind === 'todo');
const call = (turn, id, name, input) => turn.handle({ type: 'assistant', session_id: 's1', message: { content: [{ type: 'tool_use', id, name, input }] } });
const answer = (turn, id, result, text = '') => turn.handle({ type: 'user', session_id: 's1', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] }, tool_use_result: result });
const line = (todo) => todo.items.map((x) => `${x.status}/${x.text}${x.doing ? `(${x.doing})` : ''}${x.owner ? `@${x.owner}` : ''}`);

test('Claude 할 일: 결과가 알려 준 번호로 맞추고, 하는 말(activeForm)과 맡은 이(owner)를 넘김', () => {
  const turn = claudeTurn({ mode: 'chat' });
  // 세션에 이미 4개가 있었으면 새 번호는 5부터예요
  call(turn, 'c1', 'TaskCreate', { subject: '기록 읽기', description: '', activeForm: '기록을 읽는 중' });
  answer(turn, 'c1', { task: { id: '5', subject: '기록 읽기' } });
  call(turn, 'c2', 'TaskCreate', { subject: '합계 견주기', description: '', activeForm: '합계를 견주는 중' });
  answer(turn, 'c2', null, 'Task #6 created successfully: 합계 견주기');
  call(turn, 'u1', 'TaskUpdate', { taskId: '5', status: 'completed' });
  call(turn, 'u2', 'TaskUpdate', { taskId: '6', status: 'in_progress', owner: 'explorer' });
  assert.deepEqual(line(todoOf(turn)), ['done/기록 읽기(기록을 읽는 중)', 'running/합계 견주기(합계를 견주는 중)@explorer']);
  call(turn, 'u3', 'TaskUpdate', { taskId: '5', status: 'deleted' });
  assert.deepEqual(line(todoOf(turn)), ['running/합계 견주기(합계를 견주는 중)@explorer']);
});

test('Claude 할 일: 다음 차례에도 이어지고, 앞 차례에 끝난 것은 다시 보이지 않음', () => {
  const todos = [];
  const one = claudeTurn({ mode: 'chat', todos });
  for (const [i, subject] of ['가', '나'].entries()) { call(one, `c${i}`, 'TaskCreate', { subject, description: '' }); answer(one, `c${i}`, { task: { id: String(i + 1), subject } }); }
  call(one, 'u', 'TaskUpdate', { taskId: '1', status: 'completed' });
  startTodos(todos);
  const two = claudeTurn({ mode: 'chat', todos });
  assert.equal(todoOf(two), undefined, '건드리기 전에는 카드가 없음');
  call(two, 'u2', 'TaskUpdate', { taskId: '2', status: 'in_progress' });
  assert.deepEqual(line(todoOf(two)), ['running/나']);
});

test('Claude 할 일: 만들지 못한 것은 빼고, 전체 목록(TaskList)이 오면 그대로 맞춤', () => {
  const turn = claudeTurn({ mode: 'chat' });
  call(turn, 'c1', 'TaskCreate', { subject: '가', description: '' });
  turn.handle({ type: 'user', session_id: 's1', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', is_error: true, content: 'no' }] } });
  assert.deepEqual(todoOf(turn).items, []);
  call(turn, 'l', 'TaskList', {});
  answer(turn, 'l', { tasks: [{ id: '3', subject: '앞에서 하던 일', status: 'in_progress', blockedBy: [] }, { id: '1', subject: '옛 일', status: 'completed', blockedBy: [] }] });
  assert.deepEqual(line(todoOf(turn)), ['running/앞에서 하던 일'], '이미 끝난 옛 일은 새로 보이지 않음');
  call(turn, 'u', 'TaskUpdate', { taskId: '3', status: 'completed' });
  assert.deepEqual(line(todoOf(turn)), ['done/앞에서 하던 일']);
});

test('ACP: 새 표준 plan_update·plan_removed 도 같은 할 일 칸으로, 여러 계획은 이어서', () => {
  const feed = liveFeed(null);
  const route = updateTranslator(feed);
  const items = () => feed.parts().find((p) => p.kind === 'todo')?.items.map((x) => `${x.status}/${x.text}`);
  route({ sessionUpdate: 'plan_update', plan: { type: 'items', planId: 'a', entries: [{ content: '하나', status: 'in_progress', priority: 'high' }, { content: '둘', status: 'pending', priority: 'low' }] } });
  assert.deepEqual(items(), ['running/하나', 'pending/둘']);
  route({ sessionUpdate: 'plan_update', plan: { type: 'markdown', planId: 'b', content: '# 배포\n- [x] 읽기\n- [ ] 고치기\n글' } });
  assert.deepEqual(items(), ['running/하나', 'pending/둘', 'done/읽기', 'pending/고치기']);
  route({ sessionUpdate: 'plan_removed', planId: 'a' });
  assert.deepEqual(items(), ['done/읽기', 'pending/고치기']);
  route({ sessionUpdate: 'plan', entries: [{ content: '옛 표준', status: 'completed' }] });
  assert.deepEqual(items(), ['done/옛 표준', 'done/읽기', 'pending/고치기']);
  // 글을 묶음({ type: 'text', text })으로 주면 글자를 꺼내고, 글이 없는 줄은 뺌
  route({ sessionUpdate: 'plan', entries: [{ content: { type: 'text', text: '묶음으로 온 글' }, status: 'in_progress' }, { content: { type: 'image' }, status: 'pending' }, { status: 'pending' }] });
  assert.deepEqual(items(), ['running/묶음으로 온 글', 'done/읽기', 'pending/고치기']);
});

test('Cursor 의 할 일 알림(cursor/update_todos): 전체 바꾸기와 덧대기(merge)', () => {
  const feed = liveFeed(null);
  const route = updateTranslator(feed);
  const items = () => feed.parts().find((p) => p.kind === 'todo')?.items.map((x) => `${x.status}/${x.text}`);
  route.todos({ todos: [{ id: '1', content: '하나', status: 'in_progress' }, { id: '2', content: '둘', status: 'pending' }], merge: false });
  route.todos({ todos: [{ id: '1', content: '하나', status: 'completed' }], merge: true });
  assert.deepEqual(items(), ['done/하나', 'pending/둘']);
  route.todos({ todos: 'x' });
  assert.deepEqual(items(), ['done/하나', 'pending/둘'], '모르는 모양은 버림');
});

test('폰에 보내는 할 일에도 하는 말과 맡은 이', () => {
  assert.deepEqual(slimPart({ id: 'todo', kind: 'todo', items: [{ text: '가', status: 'running', doing: '가는 중', owner: 'x' }, { text: '나', status: 'pending' }] }).items,
    [{ text: '가', status: 'running', doing: '가는 중', owner: 'x' }, { text: '나', status: 'pending' }]);
});

test('ACP 보조 에이전트: 표준 알림으로 줄을 만들고, 자식 세션의 일은 그 줄 아래로, 상태가 바뀌면 끝남', () => {
  const feed = liveFeed(null);
  const route = updateTranslator(feed);
  assert.equal(route.child('kid', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } }), false, '알리지 않은 세션은 받지 않음');
  route({ sessionUpdate: 'subagent_update', sessionId: 'kid', title: '시험 조사', description: '…', capabilities: { cancel: {} }, state: { state: 'running' } });
  assert.equal(route.child('kid', { sessionUpdate: 'tool_call', toolCallId: 'c1', title: '돌리기', kind: 'execute', status: 'pending', rawInput: { command: 'npm test' } }), true);
  route.child('kid', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '봤어요' } });
  let [agent, tool, text] = feed.parts();
  assert.deepEqual([agent.id, agent.group, agent.target, agent.status, agent.task], ['agent:kid', 'agent', '시험 조사', 'running', { id: 'kid', state: 'running', stop: true }]);
  assert.deepEqual([tool.parent, tool.target, tool.sub], ['agent:kid', 'npm test', true]);
  assert.deepEqual([text.kind, text.parent, text.text], ['text', 'agent:kid', '봤어요']);
  route.child('kid', { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' });
  route({ sessionUpdate: 'subagent_update', sessionId: 'kid', state: { state: 'idle', stopReason: 'error', error: { message: '권한이 없어요' } } });
  [agent, tool] = feed.parts();
  assert.deepEqual([tool.status, agent.status, agent.task.state, agent.output], ['done', 'error', 'failed', '권한이 없어요']);
});

test('ACP 보조 에이전트: 설치된 Cursor 의 앞선 모양(subagent_spawned)도 받고, 그 호출의 도구 줄을 함께 씀', () => {
  const feed = liveFeed(null);
  const route = updateTranslator(feed);
  route({ sessionUpdate: 'tool_call', toolCallId: 'call1', title: 'Task: 로그', kind: 'other', status: 'pending' });
  route({ sessionUpdate: 'subagent_spawned', subagentSessionId: 'k2', name: 'explore', task: '로그를 찾아요', capabilities: {}, _meta: { cursor: { toolCallId: 'call1' } } });
  const parts = feed.parts();
  assert.deepEqual([parts.length, parts[0].group, parts[0].target, parts[0].task], [1, 'agent', '로그를 찾아요', { id: 'k2', state: 'running' }]);
  route.child('k2', { sessionUpdate: 'tool_call', toolCallId: 'z', kind: 'read', title: 'a.md', status: 'in_progress' });
  assert.equal(feed.parts()[1].parent, 'call1');
  route({ sessionUpdate: 'subagent_state_update', subagentSessionId: 'k2', state: 'cancelled' });
  assert.deepEqual([feed.parts()[0].status, feed.parts()[0].task.state], ['stopped', 'stopped']);
  // 끝난 뒤에 온 자식의 일은 받되 다시 도는 것으로 바꾸지 않음
  route.settle();
  assert.equal(feed.parts()[0].task.state, 'stopped');
});

test('ACP: 차례가 끝나면 아직 도는 것으로 남은 보조 에이전트를 끝난 것으로', () => {
  const feed = liveFeed(null);
  const route = updateTranslator(feed);
  route({ sessionUpdate: 'subagent_update', sessionId: 'kid', title: '조사', state: { state: 'running' } });
  route.settle();
  assert.deepEqual([feed.parts()[0].status, feed.parts()[0].task.state], ['done', 'completed']);
});

test('Codex 보조 에이전트: 맡기는 호출이 끝나도 자식 차례가 도는 동안은 도는 것, 끝나면 끝남', () => {
  const feed = liveFeed(null);
  const kids = codexChildren(feed);
  const state = (id) => { const p = feed.parts().find((x) => x.id === id); return [p.status, p.task?.state]; };
  feed.tool('c1', { tool: 'agent', label: 'x', target: '조사', group: 'agent' });
  kids.link('T2', 'c1', { running: true });
  feed.toolDone('c1', { status: 'done' });
  assert.deepEqual(state('c1'), ['done', 'running']);
  kids.event('T2', 'turn/completed', { turn: { status: 'failed' } });
  assert.deepEqual(state('c1'), ['error', 'failed']);
  kids.event('T2', 'turn/started');
  assert.equal(state('c1')[1], 'running', '다시 맡기면 다시 도는 것');
  kids.states({ T2: { status: 'completed' }, 모름: { status: 'completed' } });
  assert.deepEqual(state('c1'), ['done', 'completed']);
  // 기다리기 칸에는 상태를 붙이지 않아요
  feed.tool('w1', { tool: 'agent', label: 'x', group: 'other' });
  kids.link('T3', 'w1', { quiet: true });
  kids.event('T3', 'turn/started');
  assert.equal(state('w1')[1], undefined);
  feed.tool('c4', { tool: 'agent', label: 'x', group: 'agent' });
  kids.link('T4', 'c4', { running: true });
  kids.settle('stopped');
  assert.deepEqual([state('c4'), state('c1')], [['stopped', 'stopped'], ['done', 'completed']], '멈춘 차례: 남은 자식만 멈춤');
});

test('CLI 가 죽거나 오류·시간 초과로 끝난 차례: 돌던 보조 에이전트는 "끝남"이 아니라 실패, 사람이 멈췄으면 멈춤', async () => {
  const agent = fileURLToPath(new URL('./fixtures/broken-acp-agent.mjs', import.meta.url));
  const turn = async (MODE, reason = '') => {
    const last = new Map();
    const stop = new AbortController();
    const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [agent], { cwd, env: { ...process.env, MODE }, stdio: ['pipe', 'pipe', 'pipe'] }) });
    try { await pool.run({ agent: 'gemini', cwd: process.cwd(), prompt: 'x', scope: MODE, signal: stop.signal, onPart: (p) => { last.set(p.id, structuredClone(p)); if (reason && p.id === 'agent:kid') stop.abort(reason); } }); } catch { /* 오류로 끝나는 것이 이 시험의 자리 */ }
    pool.closeAll();
    const p = last.get('agent:kid');
    return [p.status, p.task.state];
  };
  assert.deepEqual(await turn('crash'), ['error', 'failed'], '프로세스가 죽음');
  assert.deepEqual(await turn('error'), ['error', 'failed'], '차례가 오류로 끝남');
  assert.deepEqual(await turn('ok'), ['done', 'completed'], '제대로 끝남');
  assert.deepEqual(await turn('wait', 'user'), ['stopped', 'stopped'], '사람이 멈춤');
  assert.deepEqual(await turn('wait', 'timeout'), ['error', 'failed'], '시간이 넘음');
  // Codex: 연결이 끊기면(onExit → cleanup) 실패, 제대로 끝난 차례만 끝남
  const feed = liveFeed(null);
  const kids = codexChildren(feed);
  feed.tool('c1', { tool: 'agent', label: 'x', target: '조사', group: 'agent' });
  kids.link('T2', 'c1', { running: true });
  kids.settle('failed');
  assert.deepEqual([feed.parts()[0].status, feed.parts()[0].task.state], ['error', 'failed']);
  const src = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(src, /const cleanup = \(state = 'failed'\) => \{[^}]*if \(!finished && state !== 'completed'\) void haltAll\(stoppedBy\(signal\) \? 'stopped' : state\);/);
  assert.match(src, /cleanup\(CHILD_END\[status\] \|\| 'failed'\)/, '차례가 끝난 모습 그대로');
});

test('멈추거나 시간이 넘은 차례의 보조 에이전트: 저장할 때 작업 상태도 같이 닫아, 다시 켠 뒤에도 멈춤·실패', () => {
  for (const [ended, want] of [['stopped', 'stopped'], ['timeout', 'failed']]) {
    const feed = liveFeed(null);
    feed.tool('t1', { tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '시험 조사' });
    feed.task('t1', { id: 'a1', state: 'running' });
    const parts = finalParts(feed.parts(), '', { ended });
    assert.equal(parts[0].task.state, want);
    assert.ok(parts[0].task.endedAt > 0);
    const old = [{ ...parts[0], task: { id: 'a1', state: 'running' } }]; // 예전 판이 저장한 기록
    for (const list of [parts, old]) for (const board of [null, boardOf({ streamId: null, extra: {} })]) {
      assert.equal(partTaskState(list[0], board), want);
      assert.equal(agentView({ hit: { part: list[0], parts: list }, board }).state, want);
    }
  }
  // 백그라운드로 넘긴 일(칸은 끝나고 작업만 돎)은 그대로
  const feed = liveFeed(null);
  feed.tool('b1', { tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '긴 조사' });
  feed.task('b1', { id: 'b', state: 'running' });
  feed.toolDone('b1', { status: 'done' });
  assert.equal(finalParts(feed.parts(), '')[0].task.state, 'running');
});
