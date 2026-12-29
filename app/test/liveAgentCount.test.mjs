// 도는 보조 에이전트의 수: 맡기는 순간·번호가 붙는 순간·끝난 뒤에 한 번도 튀지 않음(Mac 상태 줄·할 일 카드·폰·"지금 하는 일" 판이 같은 수).
// 실제로 받은 차례(fixtures/claude-bg-limit.jsonl: 도구 호출 → background_tasks_changed(도구 번호 없음) → task_started)를 실제 처리 코드에 그대로 흘려 넣어 셉니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardView, taskBoard } from '../electron/ai/taskBoard.mjs';
import { claudeTurn } from '../electron/ai/claude.mjs';
import { codexChildren, showCodexEvent } from '../electron/ai/codex.mjs';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { slimPart } from '../electron/remoteAi.mjs';
import { agentView, findAgentPart } from '../src/lib/agentDetail.js';
import { liveAgents, nowList, progressCard } from '../src/lib/turnProgress.js';

const fixture = readFileSync(new URL('./fixtures/claude-bg-limit.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
/** 네 자리가 모두 같은 수인지 보고 그 수를 돌려줌 */
function count(parts, board, boardKnown = !!board) {
  const phone = parts.map((p) => slimPart(p)).filter(Boolean);
  const n = [liveAgents(parts, { board, boardKnown }), liveAgents(phone, { board, boardKnown }), progressCard(parts, { board, boardKnown })?.live ?? 0, nowList(phone, { board, boardKnown }).live.length];
  assert.equal(new Set(n).size, 1, `Mac·폰·카드·판이 같은 수: ${n}`);
  return n[0];
}
/** Claude 가 보낸 메시지를 차례로 흘려 넣고, 메시지마다의 수를 돌려줌 */
function claudeCounts(messages) {
  const turn = claudeTurn({ mode: 'chat', onPart() {} });
  let board = [];
  return messages.map((m, i) => { turn.handle(m); board = taskBoard(board, m, 1000 * i); return count(turn.feed.parts(), boardView(board)); });
}
const call = (id, description) => ({ type: 'tool_use', id, name: 'Agent', input: { description, subagent_type: 'general-purpose' } });
const says = (...content) => ({ type: 'assistant', message: { content }, parent_tool_use_id: null, session_id: 's1' });
const sys = (subtype, x) => ({ type: 'system', subtype, session_id: 's1', ...x });
const listed = (...tasks) => sys('background_tasks_changed', { tasks: tasks.map(([task_id, description]) => ({ task_id, task_type: 'local_agent', subagent_type: 'general-purpose', description })) });
const started = (task_id, tool_use_id, description, x = {}) => sys('task_started', { task_id, tool_use_id, description, subagent_type: 'general-purpose', task_type: 'local_agent', is_backgrounded: true, ...x });

test('실제로 받은 차례: 셋을 하나씩 맡기면 1 → 2 → 3, 둘이 한도로 멈추면 2 → 1. 번호가 붙는 사이에 하나 더 세지 않음', () => {
  const until = fixture.findIndex((m) => m.type === 'rate_limit_event');
  const n = claudeCounts(fixture.slice(0, until));
  assert.deepEqual(n.slice(0, 12), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
  assert.deepEqual(n.slice(12).filter((x, i, a) => x !== a[i - 1]), [3, 2, 1], '끝난 만큼만 줄어듦');
});

test('이름이 같은 둘을 한꺼번에 맡겨도 둘, 이름이 다른 일은 서로 가리지 않음', () => {
  assert.deepEqual(claudeCounts([says(call('u1', '화면 점검'), call('u2', '화면 점검')), listed(['a1', '화면 점검']), started('a1', 'u1', '화면 점검'), listed(['a1', '화면 점검'], ['a2', '화면 점검']), started('a2', 'u2', '화면 점검')]), [2, 2, 2, 2, 2]);
  // 앞 차례부터 돌던 일(도구 번호를 모름)이 있는데 새로 하나를 맡김
  const parts = [{ id: 'u9', kind: 'tool', tool: 'Agent', group: 'agent', target: '새로 맡긴 일', status: 'running' }];
  assert.equal(count(parts, [{ id: 'b1', kind: 'agent', title: '앞에서 맡긴 일', state: 'running', steps: [] }]), 2);
});

test('앞에서 돌며 기다리는 보조 에이전트: 시작 1, 끝나면 0(결과가 늦게 와도)', () => {
  assert.deepEqual(claudeCounts([
    says(call('u1', '합계 확인')), started('a1', 'u1', '합계 확인', { is_backgrounded: false }),
    sys('task_notification', { task_id: 'a1', tool_use_id: 'u1', status: 'completed', summary: '확인함', output_file: '' }),
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: '확인함' }] }, parent_tool_use_id: null, session_id: 's1' },
  ]), [1, 1, 0, 0]);
});

test('앱을 다시 켠 뒤: 작업판이 비었으면 저장된 조각이 도는 중이라 해도 세지 않고, 작업판을 아직 모르면 조각이 말하는 대로', () => {
  const old = [{ id: 'u1', kind: 'tool', tool: 'Agent', group: 'agent', target: '합계 확인', status: 'done', task: { id: 'a1', state: 'running' } }];
  assert.equal(count(old, []), 0);
  assert.equal(count(old, null), 1);
});

/** Codex 의 협업 호출과 자식 차례를 실제 처리 코드(showCodexEvent·codexChildren)에 넣고, 넣을 때마다의 수를 모음 */
function codex() {
  const feed = liveFeed(() => {}, { persist: false }), kids = codexChildren(feed), n = [];
  const add = () => { n.push(count(feed.parts(), [])); };
  return {
    feed, kids, n, add,
    item(method, id, tool, state, x = {}) {
      const it = { type: 'collabAgentToolCall', id, tool, prompt: tool === 'spawnAgent' ? '합계를 확인해 줘' : '', receiverThreadIds: ['T1'], agentsStates: state ? { T1: { status: state } } : {}, ...x };
      showCodexEvent(feed, method, { threadId: 'T0', item: it }, {});
      if (!kids.has('T1') && it.receiverThreadIds.length) kids.link('T1', id, { running: true });
      kids.states(it.agentsStates);
      add();
    },
    turn(method, status) { kids.event('T1', method, { turn: { status } }); add(); },
  };
}

test('Codex(작업판에 없음): 맡기기 → 자식이 도는 동안 하나, 그 자식에게 말을 더 걸거나 닫아도 하나 더 세지 않음', () => {
  const x = codex();
  x.item('item/started', 'c1', 'spawnAgent', '', { receiverThreadIds: [] });
  x.item('item/completed', 'c1', 'spawnAgent', 'running');
  x.item('item/started', 'c2', 'sendInput', 'running');
  x.item('item/completed', 'c2', 'sendInput', 'running');
  x.turn('turn/completed', 'completed');
  x.item('item/started', 'c3', 'closeAgent', 'completed');
  x.item('item/completed', 'c3', 'closeAgent', 'shutdown');
  assert.deepEqual(x.n, [1, 1, 1, 1, 0, 0, 0]);
});

/** 다시 도는 보조 에이전트가 카드의 문제 줄에 남지 않고, 상세 칸도 일하는 중인지 */
function working(parts, id, board = null) {
  const card = progressCard(parts, { board, boardKnown: !!board });
  assert.deepEqual([card.live, card.trouble.map((r) => r.state)], [1, []], '멈춤·실패 줄이 아니라 도는 줄');
  assert.equal(agentView({ hit: findAgentPart([parts], { partId: id }), row: board?.[0] || null, board }).state, 'running');
  return card;
}

test('Codex: 멈추거나 실패한 자식에게 다시 일을 시키면 그때부터 다시 하나(도는 모습으로), 끝나면 끝남', () => {
  for (const [end, state] of [['interrupted', 'stopped'], ['failed', 'failed'], ['completed', 'completed']]) {
    const x = codex();
    x.item('item/started', 'c1', 'spawnAgent', '', { receiverThreadIds: [] });
    x.item('item/completed', 'c1', 'spawnAgent', 'running');
    x.turn('turn/completed', end);
    assert.equal(x.feed.parts()[0].task.state, state);
    x.item('item/started', 'c2', 'sendInput', '');
    x.turn('turn/started');
    x.item('item/completed', 'c2', 'sendInput', 'running');
    working(x.feed.parts(), 'c1');
    x.turn('turn/completed', 'completed');
    assert.deepEqual(x.n, [1, 1, 0, 0, 1, 1, 0], end);
    assert.deepEqual([x.feed.parts()[0].status, x.feed.parts()[0].task.state], ['done', 'completed'], '잘 끝났으면 지난 멈춤·실패가 남지 않음');
  }
});

test('Codex: 같은 자식을 맡기는 호출과 subAgentActivity 가 둘 다 알려도 도는 동안 0 이 되지 않음', () => {
  const x = codex();
  x.item('item/started', 'c1', 'spawnAgent', '', { receiverThreadIds: [] });
  x.feed.tool('agent:T1', { tool: 'agent', label: 'x', target: '/reader', group: 'agent', thread: 'T1' });
  x.kids.link('T1', 'agent:T1', { running: true });
  x.item('item/completed', 'c1', 'spawnAgent', 'running');
  x.turn('turn/completed', 'completed');
  assert.deepEqual(x.n.slice(1), [1, 0]);
});

test('Codex: 둘 다 알린 자식이 실패하거나 멈추면 "끝남"이 아니라 그 모습으로 한 줄만(어느 알림이 먼저든)', () => {
  for (const first of ['호출', '활동']) for (const [end, state] of [['failed', 'failed'], ['interrupted', 'stopped'], ['completed', 'done']]) {
    const x = codex();
    const activity = () => { x.feed.tool('agent:T1', { tool: 'agent', label: 'x', target: '/reader', group: 'agent', thread: 'T1' }); x.kids.link('T1', 'agent:T1', { running: true }); };
    if (first === '활동') activity();
    x.item('item/started', 'c1', 'spawnAgent', '', { receiverThreadIds: [] });
    if (first === '호출') activity();
    x.item('item/completed', 'c1', 'spawnAgent', 'running');
    x.turn('turn/completed', end);
    for (const o of [{ board: [], boardKnown: true }, {}]) assert.deepEqual(nowList(x.feed.parts(), o).done.map((r) => r.state), [state], `${first} 먼저 ${end}`);
  }
});

test('Claude: 멈추거나 실패한 보조 에이전트를 다시 이어 돌리면 다시 하나(작업판이 알 때도, 아직 모를 때도)', () => {
  for (const status of ['stopped', 'failed']) for (const again of ['u1', 'u2']) {
    const turn = claudeTurn({ mode: 'chat', onPart() {} });
    let board = []; const n = [];
    const list = [says(call('u1', '합계 확인')), started('a1', 'u1', '합계 확인'), sys('task_notification', { task_id: 'a1', tool_use_id: 'u1', status, summary: '', output_file: '' }), started('a1', again, '합계 확인')];
    list.forEach((m, i) => { turn.handle(m); board = taskBoard(board, m, 1000 * i); n.push(count(turn.feed.parts(), boardView(board))); });
    assert.deepEqual(n, [1, 1, 0, 1], `${status} ${again}`);
    working(turn.feed.parts(), 'u1', boardView(board));
    if (again === 'u1') { assert.equal(count(turn.feed.parts(), null), 1); working(turn.feed.parts(), 'u1'); }
  }
});

test('ACP(작업판이 없음): 도는 동안 하나, 끝나면 0', () => {
  const feed = liveFeed(() => {}, { persist: false });
  const on = updateTranslator(feed);
  const n = [];
  for (const u of [{ title: '시험 조사', state: { state: 'running' } }, { state: { state: 'running' } }, { state: { state: 'idle', stopReason: 'end_turn' } }]) { on({ sessionUpdate: 'subagent_update', sessionId: 'kid', ...u }); n.push(count(feed.parts(), null)); }
  assert.deepEqual(n, [1, 1, 0]);
});

test('ACP: 멈추거나 실패한 보조 에이전트가 다시 일하면 다시 하나, [멈추기]도 돌아오고 지난 까닭은 남지 않음', () => {
  for (const [end, state] of [[{ state: 'idle', stopReason: 'cancelled' }, 'stopped'], [{ state: 'failed', error: { message: '연결이 끊겼어요' } }, 'failed']]) {
    const feed = liveFeed(() => {}, { persist: false }), on = updateTranslator(feed), n = [];
    const say = (x) => { on({ sessionUpdate: 'subagent_update', sessionId: 'kid', title: '시험 조사', capabilities: { cancel: {} }, state: x }); n.push(count(feed.parts(), null)); };
    say({ state: 'running' }); say({ state: 'running' }); say(end);
    assert.equal(feed.parts()[0].task.state, state);
    say({ state: 'running' });
    assert.equal(working(feed.parts(), 'agent:kid').stoppable.length, 1);
    say({ state: 'idle', stopReason: 'end_turn' });
    assert.deepEqual(n, [1, 1, 0, 1, 0]);
    assert.deepEqual([feed.parts()[0].status, feed.parts()[0].task.state, feed.parts()[0].output], ['done', 'completed', ''], '끝난 일의 결과 자리에 지난 실패의 까닭이 남지 않음');
  }
});
