// 열어 둔 Claude 세션(#4): 요청을 같은 query 의 입력으로 넣기·닫기·유휴 종료·백그라운드 작업 남음·멈추기·앱 끄기·스스로 시작한 차례
// 가짜 SDK query(입력을 읽어 정해 둔 메시지를 내보냄)로 돌립니다. 실제 Claude 는 부르지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ClaudeLive, inputChannel, readMarks, turnTracker, liveTasks, nextCron } from '../electron/ai/claudeLive.mjs';
import { runClaude, setClaudeDepsForTest, liveSig, userMessage, liveQueryOptions } from '../electron/ai/claude.mjs';
import { onFakeTime } from './support/fakeTime.mjs';
import { withoutWaiting } from './support/heldTimers.mjs';
import { until } from './support/until.mjs';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/**
 * 가짜 SDK: query({ prompt, options }) 가 입력(prompt)을 읽어 script(사용자 메시지, ctl) 를 부릅니다.
 * ctl.emit(msg) 로 메시지를 내보내고, 입력이 닫히면 끝납니다(실제 Claude Code 처럼). ctl.die(err) 는 프로세스가 죽은 것.
 */
function fakeSdk(script, { onInterrupt, cancelAsync } = {}) {
  const made = [];
  const query = ({ prompt, options }) => {
    const out = [];
    let wake = null;
    let ended = false;
    let error = null;
    const q = {
      options, interrupted: 0, stopped: [], backgrounded: 0, closed: false, model: undefined, mode: undefined,
      async *[Symbol.asyncIterator]() {
        for (;;) {
          if (out.length) { yield out.shift(); continue; }
          if (ended) { if (error) throw error; return; }
          await new Promise((r) => { wake = r; });
          wake = null;
        }
      },
      interrupt: async () => { q.interrupted += 1; return onInterrupt?.(ctl); },
      ...(cancelAsync ? { cancelAsyncMessage: async (id) => cancelAsync(id, ctl) } : {}),
      stopTask: async (id) => { q.stopped.push(id); ctl.emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [], session_id: 's1' }); },
      backgroundTasks: async () => { q.backgrounded += 1; return true; },
      setModel: async (m) => { q.model = m; },
      setPermissionMode: async (m) => { q.mode = m; },
      close: () => { q.closed = true; ctl.die(); },
    };
    const ctl = {
      q,
      emit: (m) => { out.push(m); wake?.(); },
      die: (e = null) => { if (ended) return; error = e; ended = true; wake?.(); },
    };
    (async () => { for await (const m of prompt) await script(m, ctl); ctl.die(); })();
    made.push(q);
    return q;
  };
  return { query, made };
}

const result = (uuid, text, extra = {}) => ({ type: 'result', subtype: 'success', result: text, user_message_uuids: uuid ? [uuid] : [], queued_turn_count: 0, session_id: 's1', ...extra });
const say = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, session_id: 's1' });
const bgList = (...ids) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: ids.map((id) => ({ task_id: id, task_type: 'local_bash', description: `명령 ${id}` })), session_id: 's1' });

test('상위 답이 끝난 뒤 온 보조 작업의 내용과 중지 상태를 원래 요청으로 돌려준다', async () => {
  const tool = 'owned-agent';
  let emit;
  const { run, pool, events, restore } = setup(async (m, ctl) => {
    emit = ctl.emit;
    emit({ ...say(''), message: { content: [{ type: 'tool_use', id: tool, name: 'Agent', input: { description: '보조 조사', run_in_background: true } }] } });
    emit({ type: 'system', subtype: 'task_started', task_id: 'agent-task', tool_use_id: tool });
    emit(result(m.uuid, '상위 답변'));
  });
  try {
    const updates = [];
    assert.equal((await run({ onBackgroundParts: (parts) => updates.push(parts) })).text, '상위 답변');
    emit({ ...say('별개 작업'), parent_tool_use_id: 'unknown-agent' });
    emit({ ...say('보조 자료'), parent_tool_use_id: tool });
    emit({ type: 'system', subtype: 'task_notification', task_id: 'agent-task', tool_use_id: tool, status: 'stopped' });
    await until(() => updates.length);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].find((part) => part.id === tool).task.state, 'stopped');
    assert.deepEqual(updates[0].filter((part) => part.parent === tool).map((part) => part.text), ['보조 자료']);
    assert.doesNotMatch(JSON.stringify(updates), /별개 작업|상위 답변/);
    assert.deepEqual(events.unprompted, []);
  } finally { pool.closeAll('test'); restore(); }
});

test('백그라운드 결과는 원래 답을 저장한 뒤 합치고 계정이 바뀌면 받지 않는다', async () => {
  await import('./support/flowHarness.mjs');
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const scope = 'solo:claude:original';
  const rows = [
    { id: 'original', type: 'ai', text: '상위 답변', parts: [{ id: 'tool', kind: 'tool', status: 'done' }] },
    { id: 'later', type: 'ai', text: '다음 답변', parts: [] },
  ];
  const emitted = [];
  const logs = {
    readLog: () => rows,
    updateLog(_scope, id, patch) {
      const row = rows.find((entry) => entry.id === id);
      Object.assign(row, patch);
      return row;
    },
  };
  const orch = { epoch: 5, solo: { gen: 7 }, logOf: () => logs, emit: (...args) => emitted.push(args) };
  const reply = Orchestrator.prototype.claudeBackgroundReply.call(orch, scope);
  reply.record([{ id: 'tool', kind: 'tool', status: 'done', task: { state: 'stopped' } }, { id: 'child', parent: 'tool', kind: 'text', text: '중지 전 기록' }]);
  assert.equal(emitted.length, 0);
  reply.bind(rows[0]);
  assert.deepEqual(rows[0].parts.map((p) => p.id), ['tool', 'child']);
  assert.equal(rows[0].parts[0].task.state, 'stopped');
  assert.equal(rows[1].parts.length, 0);
  assert.deepEqual(emitted[0].slice(0, 2), ['log', scope]);
  orch.epoch++;
  reply.record([{ id: 'after-logout', kind: 'text', text: '늦은 답변' }]);
  assert.equal(emitted.length, 1);
});

function setup(script, opts = {}) {
  const sdk = fakeSdk(script, opts);
  const restore = setClaudeDepsForTest({ query: sdk.query, locate: async () => '/fake/claude', userMode: () => '' });
  const events = { tasks: [], unprompted: [], suggestions: [], closed: [] };
  const pool = new ClaudeLive({ idleMs: opts.idleMs ?? 0, onTasks: (s, l) => events.tasks.push([s, l]), onUnprompted: (s) => events.unprompted.push(s), onIdleCompact: opts.onIdleCompact, onSuggestion: (s, t) => events.suggestions.push([s, t]), onClosed: (s, why) => events.closed.push([s, why]), ...(opts.now ? { now: opts.now } : {}), ...(opts.maxOpen ? { maxOpen: opts.maxOpen } : {}) });
  const run = (args = {}) => runClaude({ mode: 'chat', cwd: '/tmp', prompt: '안녕', system: '', live: pool, scope: 7, askApproval: async () => 'deny', ...args });
  return { sdk, pool, run, events, restore };
}

test('입력 통로·차례 끝 판정·작업 목록(순수): uuid 를 돌려받으면 끝, 활동이 아닌 작업은 뺌', async () => {
  const ch = inputChannel();
  ch.push('a');
  const it = ch.messages[Symbol.asyncIterator]();
  assert.equal((await it.next()).value, 'a');
  ch.close();
  assert.equal((await it.next()).done, true);
  assert.equal(ch.push('b'), false);
  const t = turnTracker();
  t.add('u1');
  t.add('u2');
  assert.deepEqual(t.onResult({ user_message_uuids: ['u1'], queued_turn_count: 1 }), { mine: true, done: false });
  assert.deepEqual(t.onResult({ user_message_uuids: ['u2'], queued_turn_count: 0 }), { mine: true, done: true });
  const list = liveTasks([{ task_id: 'a', task_type: 'local_bash', description: 'npm run dev' }, { task_id: 'b', task_type: 'monitor_ws', ambient: true }, { task_id: 'c', task_type: 'local_agent', subagent_type: 'Explore', description: '조사' }], [{ id: 'a', startedAt: 5 }], 9);
  assert.deepEqual(list.map((x) => [x.id, x.kind, x.startedAt]), [['a', 'shell', 5], ['c', 'agent', 9]]);
});

test('단발 Claude 실행은 컨텍스트 압축 콜백이 없어도 실제 차례를 시작한다', async () => {
  const query = () => ({
    async *[Symbol.asyncIterator]() {
      yield { type: 'system', subtype: 'init', mcp_servers: [], session_id: 's1' };
      yield say('답');
      yield result(null, '답');
    },
  });
  const restore = setClaudeDepsForTest({ query, locate: async () => '/fake/claude', userMode: () => '' });
  try {
    const out = await runClaude({ mode: 'summary', cwd: '/tmp', prompt: '합성 질문', system: '', askApproval: async () => 'deny' });
    assert.equal(out.text, '답');
  } finally { restore(); }
});

test('열어 둔 세션: 같은 범위의 두 요청이 query 하나를 함께 쓰고, 두 번째 요청은 입력으로 들어감', async () => {
  const { sdk, pool, run, restore } = setup(async (m, ctl) => {
    ctl.emit({ type: 'system', subtype: 'init', mcp_servers: [], session_id: 's1' });
    ctl.emit(say(`답: ${m.message.content[0].text}`));
    ctl.emit(result(m.uuid, `답: ${m.message.content[0].text}`));
  });
  try {
    const a = await run({ prompt: '첫 요청', promptUuid: 'p1' });
    assert.equal(a.text, '답: 첫 요청');
    assert.equal(a.sessionId, 's1');
    const b = await run({ prompt: '둘째 요청', sessionId: 's1', promptUuid: 'p2' });
    assert.equal(b.text, '답: 둘째 요청');
    assert.equal(sdk.made.length, 1); // 새로 띄우지 않음
    assert.equal(sdk.made[0].options.perTaskStopAffordance, true);
    assert.equal(sdk.made[0].options.promptSuggestions, true);
    assert.equal(pool.get(7).closed, false);
  } finally { pool.closeAll(); restore(); }
});

test('백그라운드 작업은 답이 끝나도 남고, 유휴 종료는 작업이 없을 때만; 작업이 끝나면 그때부터 셈', async () => {
  const { sdk, pool, run, events, restore } = setup(async (m, ctl) => {
    ctl.emit(bgList('b1'));
    ctl.emit(result(m.uuid, '띄웠어요'));
  }, { idleMs: 40 });
  try {
    await run({ promptUuid: 'p1' });
    assert.deepEqual(pool.tasks(7).map((t) => t.id), ['b1']);
    assert.deepEqual(events.tasks.at(-1)[1].map((t) => t.title), ['명령 b1']);
    await tick(90);
    assert.equal(sdk.made[0].closed, false); // 작업이 남아 있으면 닫지 않음
    sdk.made[0].stopTask('b1'); // 멈추면 목록이 비고(task_notification·background_tasks_changed) 그때부터 유휴 시간을 셈
    await until(() => sdk.made[0].closed);
    assert.deepEqual(events.closed.at(-1), [7, 'idle']);
    assert.equal(pool.get(7), null);
  } finally { pool.closeAll(); restore(); }
});

// ---------- 반복·예약(/loop, CronCreate, ScheduleWakeup): Claude Code 는 켜져 있는 동안에만 예약을 실행합니다.
// 차례가 끝날 때 Stop 훅이 그 세션의 예약 목록(session_crons)을 줍니다(sdk.d.ts StopHookInput).
const stopHook = (ctl, crons) => ctl.q.options.hooks.Stop[0].hooks[0]({ hook_event_name: 'Stop', session_id: 's1', stop_hook_active: false, session_crons: crons }, undefined, { signal: new AbortController().signal });
const every = (id = 'c1') => ({ id, schedule: '*/5 * * * *', recurring: true, prompt: '배포 확인' });

test('다음 예약 시각(순수): 고정 시각·간격·요일·날짜, 읽지 못하는 글은 null', () => {
  const at = (...a) => new Date(...a).getTime();
  const now = at(2026, 11, 24, 10, 7, 30); // 목요일
  assert.equal(nextCron('12 10 * * *', now), at(2026, 11, 24, 10, 12));
  assert.equal(nextCron('7 10 * * *', now), at(2026, 11, 25, 10, 7)); // 이미 지난 분은 다음 날
  assert.equal(nextCron('*/15 * * * *', now), at(2026, 11, 24, 10, 15));
  assert.equal(nextCron('0 9 1 1 *', now), at(2027, 0, 1, 9, 0));
  assert.equal(nextCron('30 9 * * 1-5', at(2026, 11, 25, 12, 0)), at(2026, 11, 28, 9, 30)); // 금요일 낮 → 월요일
  assert.equal(nextCron('0 0 * * 7', now), at(2026, 11, 27)); // 7 도 일요일
  assert.equal(nextCron('0 0 26 * 5', now), at(2026, 11, 25)); // 날짜와 요일을 함께 적으면 둘 중 하나
  for (const bad of ['', '* * *', 'a b c d e', '99 * * * *', '*/0 * * * *', '0 0 31 2 *', null]) assert.equal(nextCron(bad, now), null, String(bad));
});

test('예약이 남은 세션은 쉬어도 닫지 않고, 예약이 끝나면 그때부터 유휴 시간을 세어 닫음. "일하는 중"으로는 보이지 않음', async () => {
  let crons = [every()];
  const { sdk, pool, run, events, restore } = setup(async (m, ctl) => { await stopHook(ctl, crons); ctl.emit(result(m.uuid, 'ok')); }, { idleMs: 40 });
  try {
    await run({ promptUuid: 'p1' });
    await tick(120);
    assert.equal(sdk.made[0].closed, false, '예약이 있는 동안');
    assert.equal(pool.busy(7), false);
    assert.deepEqual(pool.busyScopes(), []);
    crons = []; // 사람이 "반복 그만"이라고 해 Claude 가 지웠거나, 예약이 스스로 끝남
    await run({ promptUuid: 'p2', sessionId: 's1' });
    assert.equal(sdk.made.length, 1);
    await until(() => sdk.made[0].closed);
    assert.deepEqual(events.closed.at(-1), [7, 'idle']);
  } finally { pool.closeAll(); restore(); }
});

test('예약 목록을 주지 않는 옛 Claude Code 는 예전처럼 쉬면 닫음', async () => {
  const { sdk, pool, run, restore } = setup(async (m, ctl) => { await stopHook(ctl, undefined); ctl.emit(result(m.uuid, 'ok')); }, { idleMs: 30 });
  try {
    await run({ promptUuid: 'p1' });
    await until(() => sdk.made[0].closed);
  } finally { pool.closeAll(); restore(); }
});

test('한 번짜리 예약의 차례를 사람이 멈춰 목록이 다시 오지 않아도, 정한 시각이 지나면 유휴 시간을 세어 닫음', () => onFakeTime(async () => {
  const start = Date.now();
  const base = new Date(2026, 11, 24, 10, 7, 59, 850).getTime();
  const now = () => base + (Date.now() - start);
  const { sdk, pool, run, restore } = setup(async (m, ctl) => { await stopHook(ctl, [{ id: 'w1', schedule: '8 10 * * *', recurring: false, prompt: '/loop' }]); ctl.emit(result(m.uuid, 'ok')); }, { idleMs: 20, now });
  try {
    await run({ promptUuid: 'p1' });
    await tick(60);
    assert.equal(sdk.made[0].closed, false, '정한 시각 전');
    await until(() => sdk.made[0].closed);
    assert.ok(now() >= new Date(2026, 11, 24, 10, 8).getTime() + 20);
  } finally { pool.closeAll(); restore(); }
}));

test('열어 둔 세션이 상한을 넘어도 예약이 남은 것은 닫지 않고 쉬는 다른 세션을 닫음', async () => {
  const { pool, run, restore } = setup(async (m, ctl) => { await stopHook(ctl, m.message.content[0].text === '반복' ? [every()] : []); ctl.emit(result(m.uuid, 'ok')); }, { maxOpen: 2 });
  try {
    await run({ scope: 1, prompt: '반복' });
    await tick(2);
    await run({ scope: 2 });
    await tick(2);
    await run({ scope: 3 });
    assert.deepEqual([...pool.hosts.keys()], [1, 3]);
  } finally { pool.closeAll(); restore(); }
});

test('예약이 남은 세션이 상한만큼이면 새 예약은 받지 않고(다른 도구는 그대로), 이미 예약이 있는 세션은 이어 감', async () => {
  const { sdk, pool, run, restore } = setup(async (m, ctl) => { await stopHook(ctl, m.message.content[0].text === '반복' ? [every()] : []); ctl.emit(result(m.uuid, 'ok')); }, { maxOpen: 2 });
  const asks = async (i, tool_name) => (await sdk.made[i].options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name, tool_input: {} }, 't', { signal: new AbortController().signal }))?.hookSpecificOutput?.permissionDecision === 'deny';
  try {
    await run({ scope: 1, prompt: '반복' });
    await run({ scope: 2 });
    assert.equal(await asks(1, 'CronCreate'), false);
    await run({ scope: 2, prompt: '반복' });
    await run({ scope: 3 });
    const at = sdk.made.length - 1;
    assert.deepEqual([await asks(at, 'CronCreate'), await asks(at, 'ScheduleWakeup'), await asks(at, 'Read'), await asks(0, 'ScheduleWakeup')], [true, true, false, false]);
    pool.stopCron(1, 'c1');
    assert.equal(await asks(at, 'CronCreate'), false);
  } finally { pool.closeAll(); restore(); }
});

test('예약이 있어도 사람이 세션을 정리하거나 앱을 끄면 닫고, 실행 옵션을 바꾸면 같은 세션으로 다시 열어 예약을 이어 붙듦', async () => {
  let first = true;
  const { sdk, pool, run, events, restore } = setup(async (m, ctl) => { if (first) await stopHook(ctl, [every()]); first = false; ctl.emit(result(m.uuid, 'ok')); }, { idleMs: 30 });
  try {
    await run({ promptUuid: 'p1' });
    await run({ promptUuid: 'p2', sessionId: 's1', aiOptions: { effort: 'high' } });
    assert.equal(sdk.made.length, 2);
    assert.equal(sdk.made[1].options.resume, 's1'); // Claude Code 가 이어 열며 예약을 되살림
    await tick(90);
    assert.equal(sdk.made[1].closed, false, '새 목록이 오기 전에도 붙듦');
    assert.equal(pool.closeSession('s1', 'manage'), 1);
    assert.equal(sdk.made[1].closed, true);
    await until(() => events.closed.at(-1)?.[1] === 'manage');
    first = true;
    await run({ promptUuid: 'p3', sessionId: 's1' });
    pool.closeAll('quit');
    assert.equal(sdk.made[2].closed, true);
  } finally { pool.closeAll(); restore(); }
});

test('요청 없이 Claude Code 가 시작한 차례: 모아 두었다가 알리고, attach 로 받아 가면 그 답을 돌려줌', async () => {
  let ctl0 = null;
  const { pool, run, events, restore } = setup(async (m, ctl) => { ctl0 = ctl; ctl.emit(bgList('b1')); ctl.emit(result(m.uuid, '띄웠어요')); });
  try {
    await run({ promptUuid: 'p1' });
    // 차례 밖의 시스템 메시지(상태·훅 등)만으로는 스스로 시작한 차례로 보지 않음
    ctl0.emit({ type: 'system', subtype: 'status', status: null, session_id: 's1' });
    // Claude Code 2.1.308 실측: 답이 끝난 뒤 명령 진행 알림(command_lifecycle)이 옴. 이것으로 차례를 시작했다고 보면 result 가 오지 않아
    // 세션이 끝없이 "일하는 중"(받아 갈 차례)으로 남아 정리·새 요청이 막혔습니다. 모르는 종류의 알림도 같게 봄.
    ctl0.emit({ type: 'command_lifecycle', session_id: 's1' });
    ctl0.emit({ type: 'tool_progress', session_id: 's1' });
    await tick(10);
    assert.equal(events.unprompted.length, 0);
    assert.equal(pool.get(7).pendingTurn, false, '알림만 와서는 받아 갈 차례가 생기지 않음');
    // 백그라운드 명령이 끝나 Claude Code 가 스스로 답함(알림 차례)
    ctl0.emit(bgList());
    ctl0.emit(say('명령이 끝났어요'));
    ctl0.emit(result(null, '명령이 끝났어요'));
    await until(() => events.unprompted.length === 1);
    assert.equal(pool.get(7).pendingTurn, true);
    const r = await run({ attach: true, prompt: '' });
    assert.equal(r.text, '명령이 끝났어요');
    assert.equal(pool.get(7).pendingTurn, false);
    assert.equal(await run({ attach: true, prompt: '' }), null); // 받을 것이 없으면 null
  } finally { pool.closeAll(); restore(); }
});

test('스스로 이어 답하는 차례(attach)의 할 일은 앞에서 끝낸 것까지 이어짐: 2/5 다음은 1/3 이 아니라 3/5, 내 새 요청이면 끝낸 것은 빠짐', async () => {
  const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] }, session_id: 's1' });
  const made = (id, n, subject) => ({ type: 'user', session_id: 's1', message: { content: [{ type: 'tool_result', tool_use_id: id, content: '' }] }, tool_use_result: { task: { id: String(n), subject } } });
  const move = (id, n, status) => use(id, 'TaskUpdate', { taskId: String(n), status });
  let ctl0 = null, turns = 0;
  const { pool, run, events, restore } = setup(async (m, ctl) => {
    ctl0 = ctl;
    turns += 1;
    if (turns === 1) {
      for (const [i, x] of ['가', '나', '다', '라', '마'].entries()) { ctl.emit(use(`c${i}`, 'TaskCreate', { subject: x, description: '' })); ctl.emit(made(`c${i}`, i + 1, x)); }
      ctl.emit(move('u1', 1, 'completed')); ctl.emit(move('u2', 2, 'completed')); ctl.emit(bgList('b1'));
    } else ctl.emit(move('w1', 4, 'in_progress'));
    ctl.emit(result(m.uuid, '했어요'));
  });
  const turn = async (args) => { let t = null; await run({ ...args, onPart: (p) => { if (p.kind === 'todo') t = structuredClone(p); } }); return `${t.items.filter((x) => x.status === 'done').length}/${t.items.length}`; };
  try {
    assert.equal(await turn({ promptUuid: 'p1' }), '2/5');
    ctl0.emit(bgList()); ctl0.emit(move('v1', 3, 'completed')); ctl0.emit(say('셋째도 끝났어요')); ctl0.emit(result(null, '셋째도 끝났어요'));
    await until(() => events.unprompted.length === 1);
    assert.equal(await turn({ attach: true, prompt: '' }), '3/5');
    assert.equal(await turn({ promptUuid: 'p2', sessionId: 's1' }), '0/2', '내 새 요청에서는 이미 끝낸 것을 다시 보이지 않음');
  } finally { pool.closeAll(); restore(); }
});

test('스스로 시작한 차례가 도는 사이 온 내 요청은 그 차례를 함께 받아 가고(같은 말풍선), 자기 result 에서 끝남', async () => {
  let ctl0 = null;
  let release = null;
  const gate = new Promise((r) => { release = r; }); // Claude Code 는 알림 차례가 끝난 뒤에 줄 선 내 말을 처리함
  const { pool, run, restore } = setup(async (m, ctl) => {
    ctl0 = ctl;
    if (m.message.content[0].text === '둘째') { await gate; ctl.emit(say('둘째 답')); ctl.emit(result(m.uuid, '둘째 답')); return; }
    ctl.emit(result(m.uuid, '첫 답'));
  });
  try {
    await run({ prompt: '첫', promptUuid: 'p1' });
    ctl0.emit(say('알림에 답하는 중')); // 알림 차례가 시작됨(아직 result 전)
    await tick(10);
    const second = run({ prompt: '둘째', sessionId: 's1', promptUuid: 'p2' });
    await tick(10);
    ctl0.emit(result(null, '알림 답')); // 알림 차례의 result(내 요청의 것이 아님)
    release();
    const r = await second;
    assert.deepEqual(r.texts, ['알림 답', '둘째 답']);
    assert.equal(r.text, '둘째 답');
    assert.equal(await run({ attach: true }), null); // 알림 차례는 이미 함께 받아 감
  } finally { pool.closeAll(); restore(); }
});

test('멈추기: 사용자 멈춤은 interrupt 만(세션·백그라운드 작업은 남음), 앱 끄기·시간 제한은 세션을 닫음', async () => {
  let long = 0; // 받아서 하는 중인 '길게'
  const { sdk, pool, run, restore } = setup(async (m, ctl) => {
    if (m.message.content[0].text === '길게') { long += 1; ctl.emit(bgList('b1')); ctl.emit(say('하는 중')); return; } // result 없이 일하는 중
    ctl.emit(result(m.uuid, '짧은 답'));
  }, { onInterrupt: (ctl) => ctl.emit({ type: 'result', subtype: 'error_during_execution', errors: [], session_id: 's1' }) });
  try {
    const ac = new AbortController();
    const p = run({ prompt: '길게', signal: ac.signal, promptUuid: 'p1' });
    await until(() => pool.get(7)?.tasks.length === 1);
    ac.abort('user');
    await assert.rejects(p, /멈췄어요/);
    assert.equal(sdk.made[0].interrupted, 1);
    assert.equal(pool.get(7).closed, false);
    assert.deepEqual(pool.tasks(7).map((t) => t.id), ['b1']); // 백그라운드 작업은 남음
    // 같은 세션으로 다음 요청은 그대로 이어짐
    assert.equal((await run({ prompt: '다음', sessionId: 's1', promptUuid: 'p2' })).text, '짧은 답');
    const quit = new AbortController();
    const q2 = run({ prompt: '길게', sessionId: 's1', signal: quit.signal, promptUuid: 'p3' });
    await until(() => long === 2);
    quit.abort('quit');
    await assert.rejects(q2);
    assert.equal(sdk.made[0].closed, true);
    assert.equal(pool.get(7), null);
  } finally { pool.closeAll(); restore(); }
});

test('실행 설정이 바뀌면 다시 열되 백그라운드 작업이 돌면 쉴 때로 미룸, 모델·승인 방식만 바뀌면 열린 채로 바꿈, 세션이 바뀌면 새로 엶', async () => {
  let withTask = true;
  const { sdk, pool, run, restore } = setup(async (m, ctl) => { ctl.emit(bgList(...(withTask ? ['b1'] : []))); ctl.emit(result(m.uuid, 'ok')); });
  try {
    await run({ promptUuid: 'p1' });
    await run({ promptUuid: 'p2', sessionId: 's1', model: 'claude-opus-x', aiOptions: { permission: 'acceptEdits' } });
    assert.equal(sdk.made.length, 1);
    assert.equal(sdk.made[0].model, 'claude-opus-x');
    assert.equal(sdk.made[0].mode, 'acceptEdits');
    // 추론 강도는 열린 채로 바꿀 수 없음. 백그라운드 작업이 돌면 닫지 않고 미룸(작업을 잃지 않게)
    const r = await run({ promptUuid: 'p3', sessionId: 's1', aiOptions: { effort: 'high' } });
    assert.equal(sdk.made.length, 1);
    assert.ok(r.parts.some((x) => x.kind === 'notice' && /백그라운드 작업이 끝난 뒤 적용돼요/.test(x.text)));
    // 작업이 끝난 뒤(목록이 비면) 다음 요청에서 다시 엶
    withTask = false;
    sdk.made[0].stopTask('b1');
    await until(() => !pool.tasks(7).length);
    const r2 = await run({ promptUuid: 'p3b', sessionId: 's1', aiOptions: { effort: 'high' } });
    assert.equal(sdk.made.length, 2);
    assert.equal(sdk.made[0].closed, true);
    assert.ok(!r2.parts.some((x) => x.kind === 'notice' && /멈췄어요/.test(x.text)));
    await run({ promptUuid: 'p4', sessionId: 'other' , aiOptions: { effort: 'high' } });
    assert.equal(sdk.made.length, 3); // 다른 세션
    assert.equal(sdk.made[2].options.resume, 'other');
  } finally { pool.closeAll(); restore(); }
});

test('프로세스가 죽으면 도는 요청은 오류로 끝나고 세션은 목록에서 빠짐(다음 요청은 새로 띄움), 정리·로그아웃은 모두 닫음', async () => {
  const { sdk, pool, run, events, restore } = setup(async (m, ctl) => {
    if (m.message.content[0].text === '죽음') return void ctl.die(new Error('Claude Code process exited with code 1'));
    ctl.emit(bgList('b1'));
    ctl.emit(result(m.uuid, 'ok'));
  });
  try {
    await assert.rejects(run({ prompt: '죽음', promptUuid: 'p1' }), /exited/);
    assert.equal(pool.get(7), null);
    await run({ prompt: '다시', promptUuid: 'p2' });
    assert.equal(sdk.made.length, 2);
    assert.equal(pool.holder('s1'), 7);
    assert.equal(pool.closeSession('s1'), 1); // 홈에서 보관·삭제
    assert.equal(sdk.made[1].closed, true);
    await until(() => events.tasks.at(-1)[1].length === 0); // 닫히면 작업 목록도 비움
    assert.equal(events.tasks.at(-1)[0], 7);
    await run({ prompt: '또', promptUuid: 'p3' });
    await run({ prompt: '또', promptUuid: 'p4', scope: 8 });
    pool.closeAll('logout');
    assert.ok(sdk.made.slice(2).every((q) => q.closed));
  } finally { pool.closeAll(); restore(); }
});

test('일하는 중에 보낸 말은 priority next 로 같은 입력에 넣고, 그 말까지 처리된 result 에서 끝남; 제안은 따로 알림', async () => {
  const seen = [];
  let steer = null;
  const { pool, run, events, restore } = setup(async (m, ctl) => {
    seen.push(m);
    // 끼워 넣은 말은 같은 차례에 접혀 들어가 result 가 두 uuid 를 함께 돌려줌
    if (m.priority === 'next') { ctl.emit(result(null, '덧붙인 것까지 반영', { user_message_uuids: seen.map((x) => x.uuid) })); ctl.emit({ type: 'prompt_suggestion', suggestion: '시험도 돌려 줘', session_id: 's1' }); return; }
    ctl.emit(say('하는 중'));
  });
  try {
    const p = run({ promptUuid: 'p1', onSteer: (h) => { if (h) steer = h; } });
    await until(() => steer);
    assert.equal(await steer.send('이것도'), true);
    const r = await p;
    assert.equal(r.text, '덧붙인 것까지 반영');
    assert.equal(seen[1].priority, 'next');
    await until(() => events.suggestions.length === 1);
    assert.deepEqual(events.suggestions[0], [7, '시험도 돌려 줘']);
  } finally { pool.closeAll(); restore(); }
});

// ---------- 끼워 넣은 말을 에이전트가 읽었는지(정함 146). 되돌리는 쪽은 unreadSteer.test.mjs

const life = (uuid, state) => ({ type: 'command_lifecycle', command_uuid: uuid, state, session_id: 's1' });
const cut = { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], session_id: 's1' };
test('끼워 넣은 말의 읽음(순수): 줄에 넣었다는 소식은 읽음이 아니고, 말마다 처음 정해진 것 하나만 알림', () => {
  const marks = readMarks(), got = [];
  for (const id of ['a', 'b', 'c', 'd', 'e']) marks.add(id, (fate) => got.push([id, fate]));
  marks.add('조용히', null);
  for (const m of [life('a', 'queued'), life('a', 'started'), life('a', 'completed'), life('b', 'cancelled'), life('b', 'started'), life('c', 'discarded'), life('남의 것', 'started'), { type: 'result', user_message_uuids: ['a', 'd'] }, { type: 'assistant' }]) marks.see(m);
  marks.tell(undefined, 'unread');
  marks.tell(marks.ids, 'unknown');
  marks.tell(['a', 'e'], 'read');
  assert.deepEqual(got, [['a', 'read'], ['b', 'unread'], ['c', 'unread'], ['d', 'read'], ['e', 'unknown']]);
});

/** 첫 말로 일하는 중에 말 하나를 끼워 넣은 세션. after(ctl, 말의 번호): 그 말이 닿은 뒤 Claude Code 가 하는 일 */
async function steering({ after: then = () => {}, stop = null, live = true, ...opts } = {}) {
  const fates = [], ac = new AbortController();
  let steer = null, ctl = null;
  const world = setup(async (m, c) => { ctl = c; if (m.priority === 'next') { c.emit(life(m.uuid, 'queued')); await then(c, m.uuid); } else if (m.message.content[0].text === '안녕') c.emit(say('하는 중')); else c.emit(result(m.uuid, '둘째 답')); }, opts);
  const p = world.run({ promptUuid: 'p1', signal: ac.signal, onSteer: (h) => { if (h) steer = h; }, ...(live ? {} : { live: null }) }).then((r) => ['답', r.text, [...fates]], (e) => ['오류', e.code || e.message, [...fates]]); // 셋째: 차례가 끝났다고 알리기 전에 알린 것
  await until(() => steer && ctl);
  assert.equal(steer.tells, true);
  assert.equal(await steer.send('덧붙임', 'w1', { onFate: (fate) => fates.push(fate) }), true);
  await tick(5);
  const before = [...fates];
  if (stop) ac.abort(stop);
  return { ...world, fates, before, ctl, p, ac };
}
for (const live of [true, false]) {
  const where = live ? '열어 둔 세션' : '한 번 도는 실행';
  test(`끼워 넣은 말(${where}): 읽기 전에 멈추면 읽지 않음, 읽은 뒤면 읽음, 거뒀다는 답이 없으면 모름`, async () => {
    for (const [name, opts, fate] of [
      ['거둠', { onInterrupt: (c) => { c.emit(cut); return { cancelled: ['w1'] }; } }, 'unread'],
      ['거둔 소식만 옴', { onInterrupt: (c) => { c.emit(life('w1', 'cancelled')); c.emit(cut); return {}; } }, 'unread'],
      ['이미 읽음', { after: (c, id) => c.emit(life(id, 'started')), onInterrupt: (c) => { c.emit(cut); return { cancelled: [] }; } }, 'read'],
      ['옛 판', { onInterrupt: (c) => { c.emit(cut); } }, 'unknown'],
    ]) {
      const x = await steering({ ...opts, live, stop: 'user' });
      assert.deepEqual([(await x.p)[1], x.fates, x.before], ['stopped', [fate], fate === 'read' ? ['read'] : []], name);
      x.pool.closeAll(); x.restore();
    }
  });
  test(`끼워 넣은 말(${where}): 차례가 그 말까지 처리하면 읽음(번호를 돌려주지 않는 판도), 프로세스가 끝나면 모름`, async () => {
    for (const [name, then, fate] of [
      ['번호를 돌려줌', (c, id) => c.emit(result(null, '함께 답', { user_message_uuids: ['p1', id] })), 'read'],
      ['번호가 없는 판', (c) => { c.emit(result(null, '첫 답', { queued_turn_count: 1 })); c.emit(result(null, '함께 답')); }, 'read'],
      ['프로세스가 죽음', (c) => c.die(new Error('끝남')), 'unknown'],
    ]) {
      const x = await steering({ after: then, live });
      await x.p;
      assert.deepEqual(x.fates, [fate], name);
      x.pool.closeAll(); x.restore();
    }
  });
}

test('끼워 넣은 말: 한도·오류로 끝난 차례에 남으면 세션에서 거둬 읽지 않음으로 알린 뒤에 차례를 끝냄. 거두지 못하면 읽음 소식을 잠깐 기다리고, 그래도 모르면 모름', async () => {
  const limit = { type: 'result', subtype: 'success', is_error: true, result: '한도에 닿았어요', user_message_uuids: ['p1'], queued_turn_count: 0, session_id: 's1' };
  const asked = [];
  for (const [name, cancelAsync, fate] of [
    ['거둠', (id) => { asked.push(id); return true; }, 'unread'],
    ['막 읽음', (id, c) => { setTimeout(() => c.emit(life(id, 'started')), 20); return false; }, 'read'],
    ['모름', () => false, 'unknown'],
    ['거두는 길이 없는 판', null, 'unknown'],
    ['거두다 오류', () => { throw new Error('안 됨'); }, 'unknown'],
  ]) {
    const x = await steering({ after: (c) => c.emit(limit), ...(cancelAsync ? { cancelAsync } : {}) });
    assert.deepEqual([(await x.p)[2], x.fates], [[fate], [fate]], name);
    x.pool.closeAll(); x.restore();
  }
  assert.deepEqual(asked, ['w1']);
});

test('끼워 넣은 말: 아직 세션이 읽어 가지 않은 말은 입력 통로에서 바로 빼 다음 차례에 섞여 가지 않음', async () => {
  const ch = inputChannel();
  ch.push({ uuid: 'x' }); ch.push({ uuid: 'y' });
  assert.deepEqual([ch.take('x'), ch.take('x')], [true, false]);
  assert.equal((await ch.messages[Symbol.asyncIterator]().next()).value.uuid, 'y');
});

test('열린 query 의 승인·훅은 그때 받는 곳의 것을 쓰고, 받을 곳이 없으면 기다리지 않고 범위 단위 함수(승인 카드·되돌리기 보관)로', async (t) => {
  const sdk = fakeSdk(async (m, ctl) => { ctl.emit(result(m.uuid, 'ok')); });
  const restore = setClaudeDepsForTest({ query: sdk.query, locate: async () => '/fake/claude', userMode: () => '' });
  const idleAsked = [];
  const idleEdits = [];
  const completedEdits = [];
  const pool = new ClaudeLive({ idleMs: 0, idle: () => ({ askApproval: async (req) => { idleAsked.push(req.tool); return 'once'; }, onEdit: (p) => idleEdits.push(p), onEditDone: (p) => completedEdits.push(p), roomAllowed: new Set() }) });
  const run = (args = {}) => runClaude({ mode: 'chat', cwd: '/tmp', prompt: '안녕', system: '', live: pool, scope: 7, askApproval: async () => 'deny', ...args });
  try {
    const turnAsked = [];
    // 요청이 도는 동안: 그 요청의 승인 함수
    let opts = null;
    const p = run({ promptUuid: 'p1', askApproval: async (req) => { turnAsked.push(req.tool); return 'once'; }, onSteer: () => { opts = pool.get(7).q.options; } });
    await p;
    // 차례 사이: 기다리지 않고 범위 단위 함수로(보조 AI 의 도구 호출)
    opts ||= pool.get(7).q.options;
    await withoutWaiting(t, 100, async () => {
      assert.equal((await opts.canUseTool('Bash', { command: 'ls' }, {})).behavior, 'allow');
      const hook = await opts.hooks.PreToolUse[0].hooks[0]({ tool_name: 'Edit', tool_input: { file_path: 'a.txt' } }, 'id', {});
      assert.deepEqual(hook, { continue: true });
      const post = await opts.hooks.PostToolUse[0].hooks[0]({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: 'a.txt' }, tool_response: { ok: true } }, 'id-post', {});
      assert.deepEqual(post, {});
    });
    assert.deepEqual(idleAsked, ['Bash']);
    assert.deepEqual(idleEdits, ['/tmp/a.txt']);
    assert.deepEqual(completedEdits, ['/tmp/a.txt']);
    // 범위 함수가 없으면 묻지 않고 거절
    const bare = new ClaudeLive({ idleMs: 0 });
    const { host } = await bare.ensure(1, { sig: 'x', start: () => ({ async *[Symbol.asyncIterator]() { await new Promise(() => {}); }, close() {} }) });
    const o2 = liveQueryOptions(host, { cwd: '/tmp' }, { spawn: () => null });
    assert.equal((await o2.canUseTool('Bash', { command: 'ls' }, {})).behavior, 'deny');
    bare.closeAll();
  } finally { pool.closeAll(); restore(); }
});

test('접힌 차례: 스스로 시작한 차례가 줄 선 내 요청을 접어 처리하고 그 result 로 내 uuid 를 돌려주면 내 요청도 끝남', async () => {
  let ctl0 = null;
  const { pool, run, events, restore } = setup(async (m, ctl) => {
    ctl0 = ctl;
    if (m.message.content[0].text === '둘째') { ctl.emit(say('알림 + 둘째 답')); ctl.emit(result(m.uuid, '알림 + 둘째 답')); return; }
    ctl.emit(result(m.uuid, '첫 답'));
  });
  try {
    await run({ prompt: '첫', promptUuid: 'p1' });
    ctl0.emit(say('백그라운드 작업이 끝났어요')); // 알림 차례 시작(아직 result 전)
    await until(() => events.unprompted.length === 1);
    const r = await run({ prompt: '둘째', sessionId: 's1', promptUuid: 'p2' });
    assert.equal(r.texts.at(-1), '알림 + 둘째 답');
    assert.equal(pool.get(7).pendingTurn, false);
  } finally { pool.closeAll(); restore(); }
});

test('보조 AI 의 메시지만으로는 스스로 시작한 차례로 보지 않고, 받아 가는 일은 조용하면 끝내며, result 뒤 기다리는 중의 Esc 는 세션을 닫지 않음', async () => {
  let ctl0 = null;
  const { sdk, pool, run, events, restore } = setup(async (m, ctl) => {
    ctl0 = ctl;
    if (m.message.content[0].text === '기다림') return; // 덧붙인 말을 받은 뒤에 result 하나(uuid 를 돌려주지 않는 판): 말 하나만 처리된 것으로 봄
    if (m.priority === 'next') { ctl.emit({ type: 'result', subtype: 'success', result: '반쯤', user_message_uuids: [], session_id: 's1' }); return; }
    ctl.emit(result(m.uuid, 'ok'));
  });
  const keep = setInterval(() => {}, 20); // 실행부의 시간 감시는 unref 라 시험이 끝나지 않게 붙듦
  try {
    await run({ promptUuid: 'p1' });
    ctl0.emit({ type: 'assistant', parent_tool_use_id: 'tu1', message: { content: [{ type: 'text', text: '보조 AI 글' }] }, session_id: 's1' });
    await tick(10);
    assert.equal(events.unprompted.length, 0);
    assert.equal(pool.get(7).pendingTurn, false);
    // 메인 차례 조각은 오지만 result 가 오지 않음 → 받아 가는 일은 조용함 상한 뒤 끝냄
    ctl0.emit(say('알림 조각'));
    await until(() => events.unprompted.length === 1);
    const got = await run({ attach: true, quietMs: 50 });
    assert.ok(got);
    assert.equal(pool.get(7).pendingTurn, false);
    // result 뒤 처리됐다는 말을 기다리는 중(uuid 를 돌려주지 않는 판에서 두 말)의 Esc: 기다림만 끝내고 세션은 그대로
    const ac = new AbortController();
    let steer = null;
    const p = run({ prompt: '기다림', sessionId: 's1', promptUuid: 'p3', signal: ac.signal, onSteer: (h) => { if (h) steer = h; } });
    await until(() => steer);
    await steer.send('덧붙임');
    await tick(20);
    ac.abort('user'); // 이때는 result 뒤 기다림(grace) 중
    assert.equal((await p).text, '반쯤');
    await tick(5);
    assert.equal(sdk.made[0].interrupted, 1); // 줄 선 이어 넣은 말이 곧 돌지 않게 취소(cancelQueued)만, 세션은 닫지 않음
    assert.equal(pool.get(7).closed, false);
  } finally { clearInterval(keep); pool.closeAll(); restore(); }
});

test('모양 비교와 사용자 메시지(순수): 모델·승인 방식·세션 번호는 빼고 견줌', () => {
  assert.equal(liveSig({ cwd: '/a', model: 'x', permissionMode: 'plan', resume: 's' }), liveSig({ cwd: '/a', model: 'y', permissionMode: 'default' }));
  assert.notEqual(liveSig({ cwd: '/a', effort: 'high' }), liveSig({ cwd: '/a' }));
  assert.deepEqual(userMessage('a', { uuid: 'u', priority: 'next' }), { type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: 'a' }] }, parent_tool_use_id: null, uuid: 'u', priority: 'next' });
});

test('연결: 조정부·홈이 내 대화(흐름 작업 아님)에만 열어 둔 세션을 넘기고, 끄기·로그아웃·새 세션·되감기·채널 삭제에서 닫음', () => {
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  // 흐름 작업과 남의 글이 든 그사이 한 일을 받는 내 대화(4단계, claudeWork)는 한 번 실행으로
  assert.match(orch, /const claudeWork = mode === 'chat' && \(work === true \|\| workspaceOpening \|\| decisionTurn \|\| !!deltaKind\);/);
  assert.match(orch, /const liveArgs = slot && !claudeWork \? \{ live: this\.claudeLive, scope: roomId, keepDirs: extraDirs/);
  for (const why of ['quit', 'logout', 'session']) assert.match(orch, new RegExp(`claudeLive\\.(close|closeAll)\\([^)]*'${why}'`));
  assert.match(orch, /this\.managing = new Set\(\);/);
  // 정리할 때는 닫은 뒤 끝날 때까지 기다린 다음 처리(끝나던 프로세스가 지운 세션 파일을 다시 쓰지 않게)
  assert.match(readFileSync(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8'), /o\.claudeLive\.closeAndWait\(\{ sessionId: c\.sessionId \}, 'manage'\)[\s\S]{0,400}await this\.manageDo/);
  const solo = readFileSync(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8');
  assert.match(solo, /live: o\.claudeLive, scope: key, keepDirs: \[\], attach/);
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /const live = !!args\?\.live && args\.scope !== undefined && \(args\.mode \|\| 'chat'\) === 'chat' && !args\.work && !args\.noRecord;/);
});

test('조정부: 내 대화에 열어 둔 세션을 넘기고, 스스로 시작한 차례를 줄에 세워 답으로 남기고, 실행이 없어도 작업을 멈춤', async () => {
  const { FakeServer, fakeDisk, until: waitFor } = await import('./support/flowHarness.mjs');
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({});
  const calls = [];
  const runner = async (args) => {
    calls.push(args);
    const auto = '명령이 끝났어요\n\n```ohabout-task\n{"id":7,"status":"done"}\n```';
    if (args.attach) return { text: auto, texts: [auto], sessionId: 's1', parts: [{ id: 't0', kind: 'text', text: auto.replace('명령이 끝났어요', '결과를 볼게요') }, { id: 't1', kind: 'text', text: auto }] };
    return { text: '답', texts: ['답'], sessionId: 's1', parts: [] };
  };
  const stopped = [];
  const host = { closed: false, tasks: [{ id: 'b1', kind: 'shell', title: 'npm run dev', startedAt: 1 }], q: { stopTask: async (id) => stopped.push(id) } };
  const fakeLive = { get: (s) => (s === 1 ? host : null), tasks: (s) => (s === 1 ? host.tasks : []), holder: () => undefined, close: () => {}, closeAll: () => {}, closeSession: () => 0 };
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner }, claudeLive: fakeLive, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} } } });
  const logs = [];
  orch.on('log', (roomId, e) => logs.push(e));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  const roomId = 1;
  try {
    await orch.chat(roomId, '개발 서버 띄워 줘');
    assert.equal(calls[0].live, fakeLive);
    assert.equal(calls[0].scope, roomId);
    assert.equal(calls[0].attach, false);
    orch.liveTurn(roomId);
    await waitFor(() => logs.some((e) => e.type === 'ai' && e.auto), '스스로 시작한 차례의 답');
    assert.equal(calls[1].attach, true);
    assert.equal(calls[1].prompt, '');
    const own = logs.find((e) => e.type === 'ai' && e.auto);
    assert.deepEqual([own.text.trim(), own.parts.map((p) => p.text.trim())], ['명령이 끝났어요', ['결과를 볼게요']], '스스로 이어 간 답의 할 일 블록은 기록에 남기지 않음');
    // 도는 실행이 없어도 열어 둔 세션의 작업은 멈출 수 있음(방 번호가 7 이 아니면 그 방의 것이 아님)
    await orch.stopTask(1, 'b1');
    assert.deepEqual(stopped, ['b1']);
    await assert.rejects(orch.stopTask(999, 'b1'), /지금은 멈출 수 없어요/);
    // SDK 가 오류를 내면 우리 글로, 그사이 끝난 일이면(작업판이 말함) 멈춘 것과 같아 조용히
    host.q.stopTask = async () => { throw new Error('No task found with ID: b1'); };
    await assert.rejects(orch.stopTask(1, 'b1'), /지금은 멈출 수 없어요/);
    const going = { id: 'b1', kind: 'shell', title: 'npm run dev', state: 'running', startedAt: 1 };
    orch.live.setExtra(1, { tasks: [going] });
    const late = orch.stopTask(1, 'b1');
    orch.live.setExtra(1, { tasks: [{ ...going, state: 'done', endedAt: 2 }] });
    assert.equal(await late, true, '끝났다는 소식이 바로 뒤따라옴');
    stopped.length = 0;
    assert.equal(await orch.stopTask(1, 'b1'), true);
    assert.deepEqual(stopped, [], '이미 끝난 일은 멈추라고 하지 않음');
    // 작업판이 없는 플랫폼(ACP): 그 조각이 이미 끝났으면 조용히, 모르는 일이면 우리 글
    orch.live.parts = () => [{ id: 'agent:kid', kind: 'tool', group: 'agent', status: 'done', task: { id: 'kid', state: 'completed' } }, { id: 'agent:two', kind: 'tool', group: 'agent', status: 'running', task: { id: 'two', state: 'running' } }];
    assert.equal(await orch.stopTask(2, 'kid'), true);
    await assert.rejects(orch.stopTask(2, 'two'), /지금은 멈출 수 없어요/);
  } finally { orch.stop(); }
});

test('조정부: 백그라운드 작업만 도는 범위도 끄기 확인에 보이고, 차례 사이에 고친 파일은 되돌리기 줄로 남고, 열어만 둔 다른 범위의 세션은 닫고 씀(일하는 중이면 막음)', async () => {
  const { FakeServer, fakeDisk, until: waitFor } = await import('./support/flowHarness.mjs');
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const { busyQuitText } = await import('../electron/dialogText.mjs');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '결제 개선' });
  const disk = fakeDisk({});
  const undoDir = mkdtempSync(join(tmpdir(), 'undo-'));
  const pool = new ClaudeLive({ idleMs: 0 });
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, undoDir, deps: { store: disk.store, logs: disk.logs, runners: { claude: async () => ({ text: 'x', sessionId: 's1', parts: [] }), codex: async () => ({}) }, claudeLive: pool } });
  const logs = [];
  orch.on('log', (roomId, e) => logs.push(e));
  orch.setUser(me);
  try {
    // 범위 1 에 열어만 둔 세션(백그라운드 작업 있음)
    const never = () => ({ async *[Symbol.asyncIterator]() { await new Promise(() => {}); }, close() {} });
    const { host } = await pool.ensure(1, { sig: 'x', sessionId: 's1', start: never });
    host.setTasks([{ id: 'b1', kind: 'shell', title: 'npm run dev', startedAt: 1 }]);
    const busy = orch.busyRooms();
    assert.deepEqual(busy.map((b) => [b.roomId, b.tasks, b.jobs.length]), [[1, 1, 0]]);
    assert.match(busyQuitText(busy, 'quit').detail, /백그라운드 작업 1개[\s\S]*백그라운드 작업은 기다리지 않고 멈춰요/);
    // 다른 범위가 이 세션을 쓰려 하면: 작업이 있으면 막고, 없으면 닫고 씀
    assert.equal(orch.useSession('solo:claude:x', 'claude', 's1'), false);
    assert.equal(orch.sessionUser('claude', 's1', 'solo:claude:x'), 1);
    host.setTasks([]);
    assert.equal(orch.useSession('solo:claude:x', 'claude', 's1'), true);
    assert.equal(pool.get(1), null);
    // 차례 사이에 고친 파일: 범위 단위로 보관했다가 잠잠해지면 되돌리기 줄
    const f = join(undoDir, 'a.txt');
    writeFileSync(f, 'old');
    orch.bgEdit(1, f, { quietMs: 20 });
    writeFileSync(f, 'new');
    await waitFor(() => logs.some((e) => e.auto === 'edit'), '되돌리기 줄');
    const e = logs.find((x) => x.auto === 'edit');
    assert.match(e.text, /파일 1개를 고쳤어요/);
    assert.deepEqual(e.undo.files, ['a.txt']);
  } finally { orch.stop(); }
});

test('백그라운드 되돌리기 줄: 끝난 것을 먼저 남긴 뒤의 줄은 앞 줄의 작업을 다시 세지 않아요', async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = mkdtempSync(join(tmpdir(), 'undo-by-'));
  try {
    const rows = [];
    let board = [{ id: 'b1', state: 'running', title: '첫째' }, { id: 'b2', state: 'running', title: '둘째' }];
    const o = Object.create(Orchestrator.prototype);
    Object.assign(o, { undoDir: dir, bgEdits: new Map(), me: { id: 1 }, handledKey: () => 'k:1', claudeLive: { board: () => board }, roomUnavailable: () => false, emit: () => {}, logOf: () => ({ appendLog: (_, e) => { rows.push(e); return e; } }) });
    const [a, b] = ['a.txt', 'b.txt'].map((n) => { const f = join(dir, n); writeFileSync(f, 'old'); return f; });
    o.bgEdit(1, a, { completionExpected: true, edit: 'e1' });
    writeFileSync(a, 'new'); o.bgEdit(1, a, { finished: true, edit: 'e1' });
    board = [{ id: 'b1', state: 'done', title: '첫째' }, { id: 'b2', state: 'running', title: '둘째' }];
    o.bgEdit(1, b, { completionExpected: true, edit: 'e2' });
    o.bgEdit(1, b, { edit: 'e2', asking: true }); // 승인 카드를 기다림
    t.mock.timers.tick(60 * 60e3);
    assert.deepEqual(rows.map((r) => [r.undo.files, r.bg.agents, r.bg.task]), [[['a.txt'], 2, undefined]]);
    o.bgEdit(1, b, { completionExpected: true, edit: 'e2', approved: true });
    writeFileSync(b, 'new'); o.bgEdit(1, b, { finished: true, edit: 'e2' });
    t.mock.timers.tick(60 * 60e3);
    assert.deepEqual(rows.slice(1).map((r) => [r.undo.files, r.bg.agents, r.bg.task]), [[['b.txt'], undefined, '둘째']]);
    assert.equal(o.bgEdits.size, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('열린 세션 상한은 열린 query 전체로 세고 가장 오래 쉰 것부터 닫되 일하는 중·작업 있는 것은 두기, 그 범위의 첨부 폴더는 처음부터 늘 함께 엶', async () => {
  const never = () => ({ async *[Symbol.asyncIterator]() { await new Promise(() => {}); }, close() {} });
  let t = 0;
  const pool = new ClaudeLive({ idleMs: 0, maxOpen: 2, now: () => ++t });
  const a = (await pool.ensure('a', { sig: 'x', start: never })).host;
  a.setTasks([{ id: 'b1', kind: 'shell', title: 'dev', startedAt: 1 }]); // 작업 있음
  await pool.ensure('b', { sig: 'x', start: never });
  await pool.ensure('c', { sig: 'x', start: never }); // 셋이 됨 → 가장 오래 쉰 b 를 닫음(a 는 작업이 있어 둠)
  assert.deepEqual([...pool.hosts.keys()].sort(), ['a', 'c']);
  pool.closeAll();
  // 붙인 파일 폴더: 이 요청의 폴더(…/batch)가 아니라 그 상위 폴더를 additionalDirectories 로, 다음 요청에도 유지(세션을 다시 열지 않음)
  const { mkdtempSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = mkdtempSync(join(tmpdir(), 'att-'));
  mkdirSync(join(root, 'b1'));
  const { sdk, run, pool: p2, restore } = setup(async (m, ctl) => { ctl.emit(bgList('b1')); ctl.emit(result(m.uuid, 'ok')); });
  try {
    // 첨부 폴더(attachRoot)는 처음부터 늘 넣음: 첫 요청은 첨부 없이, 두 번째 요청에 붙여도 실행 옵션이 바뀌지 않아 다시 열지 않음(작업이 도는 중이어도)
    const fresh = join(root, 'room-9'); // 아직 없는 폴더(만들어서 넣음)
    await run({ promptUuid: 'p1', readDirs: [], keepDirs: [], attachRoot: fresh });
    await run({ promptUuid: 'p2', sessionId: 's1', readDirs: [join(fresh, 'b1')], keepDirs: [], attachRoot: fresh });
    assert.equal(sdk.made.length, 1);
    assert.deepEqual(sdk.made[0].options.additionalDirectories, [fresh]);
  } finally { p2.closeAll(); restore(); }
});

test('묻는 동안은 조용함으로 끊지 않고 세션을 붙듦, 받아 가던 일이 그만둔 뒤에도 다음 result 까지는 닫지 않음, 차례 사이 되묻는 선택지는 선택 창으로', async () => {
  let ctl0 = null;
  const { pool, run, restore } = setup(async (m, ctl) => { ctl0 = ctl; ctl.emit(result(m.uuid, 'ok')); });
  const keep = setInterval(() => {}, 20);
  try {
    await run({ promptUuid: 'p1' });
    ctl0.emit(say('알림 차례: 명령을 실행할게요'));
    await tick(5);
    let answer = null;
    let out = 'pending';
    const p = run({ attach: true, quietMs: 60, askApproval: () => new Promise((r) => { answer = r; }) }).then((r) => { out = r?.text ?? r; });
    await tick(10);
    const decided = pool.get(7).q.options.canUseTool('Bash', { command: 'npm test' }, {});
    await tick(150); // 조용함 상한(60ms)을 넘겨도 묻는 중이면 끊지 않음
    assert.equal(out, 'pending');
    assert.equal(pool.busy(7), true);
    answer('once');
    assert.equal((await decided).behavior, 'allow');
    await tick(150); // 답한 뒤 다시 조용하면 끝냄, 그 뒤에도 result 전까지는 닫으면 잃는 것이 있음
    await p;
    assert.notEqual(out, 'pending');
    assert.equal(pool.busy(7), true);
    ctl0.emit(result(null, '명령 결과로 답함'));
    await tick(10);
    assert.equal(pool.busy(7), true); // 그 result 는 새 스스로 시작한 차례로 모임(받아 갈 것)
  } finally { clearInterval(keep); pool.closeAll(); restore(); }
  // 차례 사이 되묻는 선택지: 범위의 선택 창(askUser), 없으면 답 없이 허용하지 않고 거절
  const never = () => ({ async *[Symbol.asyncIterator]() { await new Promise(() => {}); }, close() {} });
  const asked = [];
  const withAsk = new ClaudeLive({ idleMs: 0, idle: () => ({ askApproval: async () => 'deny', askUser: async (qs) => { asked.push(qs.length); return { [qs[0].id]: 'A' }; } }) });
  const h1 = (await withAsk.ensure(1, { sig: 'x', start: never })).host;
  const o1 = liveQueryOptions(h1, { cwd: '/tmp' }, { spawn: () => null });
  const r1 = await o1.canUseTool('AskUserQuestion', { questions: [{ question: '어느 쪽?', options: [{ label: 'A' }] }] }, {});
  assert.deepEqual([r1.behavior, r1.updatedInput?.answers, asked], ['allow', { '어느 쪽?': 'A' }, [1]]);
  withAsk.closeAll();
  const noAsk = new ClaudeLive({ idleMs: 0, idle: () => ({ askApproval: async () => 'once' }) });
  const h2 = (await noAsk.ensure(1, { sig: 'x', start: never })).host;
  const o2 = liveQueryOptions(h2, { cwd: '/tmp' }, { spawn: () => null });
  assert.equal((await o2.canUseTool('AskUserQuestion', { questions: [{ question: 'q' }] }, {})).behavior, 'deny');
  noAsk.closeAll();
});

test('Codex 목표를 모르면(app-server 가 떠 있지 않음) 목표 줄을 지우지 않음, 로그아웃·채널 삭제는 차례 사이 되돌리기 보관 타이머를 거둠, 끄기 문구', async () => {
  const { FakeServer, fakeDisk } = await import('./support/flowHarness.mjs');
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const { busyQuitText } = await import('../electron/dialogText.mjs');
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'codex' }], flow: false, title: '결제 개선' });
  const disk = fakeDisk({ room: { codexThreadId: 't1' } });
  let goal = { objective: '시험 통과', status: 'active' };
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, undoDir: '/tmp/none', deps: { store: disk.store, logs: disk.logs, runners: {}, codexApi: { goal: async () => goal } } });
  orch.setUser(me);
  try {
    assert.deepEqual(await orch.goal(1, 'get'), goal);
    goal = undefined; // 모름
    assert.deepEqual(await orch.goal(1, 'get'), { objective: '시험 통과', status: 'active' });
    assert.deepEqual(orch.live.extra(1).goal, { objective: '시험 통과', status: 'active' });
    orch.bgEdit(1, '/tmp/none/x.txt');
    assert.equal(orch.bgEdits.size, 1);
    orch.dropRoom(1);
    assert.equal(orch.bgEdits.size, 0);
  } finally { orch.stop(); }
  assert.equal(orch.bgEdits.size, 0);
  const t = busyQuitText([{ roomId: 1, title: '결제', running: '', edits: 0, queued: 0, tasks: 2, jobs: [] }], 'update');
  assert.match(t.detail, /백그라운드 작업은 기다리지 않고 멈춰요\./);
});

test('closeAndWait: 그 세션(또는 범위)을 연 호스트를 닫고, 읽기가 끝난 뒤에 풀림(정리 전에 끝나기를 기다리는 데 씀)', async () => {
  let finish;
  const made = [];
  const pool = new ClaudeLive({ idleMs: 0 });
  // 가짜 query: close 를 받아도 바로 끝나지 않고 finish() 가 불려야 끝남(프로세스가 마무리하는 시간)
  const start = () => {
    const q = { closed: false, close() { this.closed = true; }, async *[Symbol.asyncIterator]() { await new Promise((r) => { finish = r; }); } };
    made.push(q);
    return q;
  };
  await pool.ensure(5, { sig: 'x', sessionId: 's9', start });
  let done = false;
  const p = pool.closeAndWait({ sessionId: 's9' }).then((n) => { done = n; });
  await tick(10);
  assert.equal(made[0].closed, true);
  assert.equal(done, false, '끝나기 전에는 풀리지 않음');
  let again = false;
  const p2 = pool.closeAndWait({ scope: 5 }).then(() => { again = true; });
  await tick(10);
  assert.equal(again, false, '이미 닫는 중인 것도 끝날 때까지 기다림(다시 되감기를 누름)');
  finish();
  await p;
  await p2;
  assert.equal(done, 1);
  assert.equal(await pool.closeAndWait({ sessionId: 'none' }), 0);
});

test('Claude compact_boundary는 같은 live 세션의 콜백만 호출하고 결과를 정상 완료한다', async () => {
  let ctl;
  const compacted = [], idle = [];
  const { pool, run, restore } = setup(async (m, c) => {
    ctl = c;
    c.emit({ type: 'system', subtype: 'init', session_id: 's1', mcp_servers: [] });
    c.emit({ type: 'system', subtype: 'compact_boundary', session_id: 'other-session', parent_tool_use_id:'child' });
    c.emit({ type: 'system', subtype: 'compact_boundary', session_id: 's1', uuid: 'compact-1', compact_metadata: { trigger: 'auto', pre_tokens: 210000, post_tokens: 42000 } });
    c.emit(say('압축 뒤 답'));
    c.emit(result(m.uuid, '압축 뒤 답'));
  }, { onIdleCompact: (scope,sid) => idle.push([scope,sid]) });
  try {
    const out = await run({ scope: 'compact-scope', onContextCompacted: event => compacted.push(event) });
    assert.equal(out.text, '압축 뒤 답');
    assert.deepEqual(compacted, [{ sessionId: 's1', trigger: 'auto', preTokens: 210000, postTokens: 42000 }]);
    ctl.emit({ type:'system', subtype:'compact_boundary', session_id:'s1' });
    await until(() => idle.length > 0);
    assert.deepEqual(idle, [['compact-scope','s1']]);
  } finally {
    ctl?.die();
    pool.close('compact-scope', 'test');
    restore();
  }
});
