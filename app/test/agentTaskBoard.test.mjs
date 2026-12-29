// 에이전트 진행 표시 PR 1(설계 agent-visibility): 작업판 리듀서·하위 에이전트 한도·is_error 한도 결과·시간대가 있는 한도 시각·Codex codexErrorInfo.
// 가짜 SDK 스트림(test/fixtures/claude-bg-limit.jsonl: 실제 세션 72879d37 모양 — 백그라운드 보조 AI 3개 → 진행 → 2개 rate_limit 실패 → 본 차례 is_error 결과)으로만 돌립니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { taskBoard, boardView, trimBoard, markWaiting, BOARD_ENDED_MAX, STEPS_MAX } from '../electron/ai/taskBoard.mjs';
import { ClaudeLive } from '../electron/ai/claudeLive.mjs';
import { claudeTurn, claudeErrorResult, claudeLimitInfo, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { aiErrorL10n, friendlyAiError, nextAt, resetTime, codexLimitKind } from '../electron/aiError.mjs';
import { codexResetAt } from '../electron/ai/codex.mjs';
import { aiLimitOf } from '../electron/soloRunner.mjs';

const fixture = readFileSync(new URL('./fixtures/claude-bg-limit.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('작업판: 백그라운드 보조 AI 3개의 시작·진행·단계·한도 실패가 칸 모델로 모임', () => {
  let board = [];
  let now = 1000;
  for (const msg of fixture) { board = taskBoard(board, msg, now); now += 1000; }
  const view = boardView(board);
  assert.deepEqual(view.map((x) => [x.id, x.kind, x.state]), [['a1', 'agent', 'running'], ['a2', 'agent', 'limit'], ['a3', 'agent', 'limit']]);
  const a1 = view[0];
  assert.equal(a1.title, '기준 측정 비교');
  assert.equal(a1.agent, 'general-purpose');
  assert.equal(a1.summary, '로그 파일을 비교하는 중');
  assert.equal(a1.tools, 7);
  assert.equal(a1.tokens, 5400);
  assert.equal(a1.toolUseId, 'tu1');
  assert.equal(a1.steps.length, 1);
  assert.equal(a1.steps[0].group, 'command');
  assert.equal(a1.steps[0].status, 'done');
  assert.ok(a1.lastAt > a1.startedAt, 'heartbeat·진행이 마지막 활동을 갱신');
  const a2 = view[1];
  assert.ok(a2.endedAt);
  assert.equal(a2.output, '/tmp/a2.output');
  assert.equal(a2.error, 'rate_limit');
  assert.ok(!('seen' in a2) && !('limitHit' in a2), '속 칸은 화면에 보내지 않음');
});

test('작업판: 앞에서 돈 보조 AI 는 fg, 뒤로 가면 풀림 · 멈춤(killed)·끝남 · 목록에서 빠지면 끝남 · 다시 이어 돌면 running', () => {
  let b = taskBoard([], { type: 'system', subtype: 'task_started', task_id: 'f1', tool_use_id: 't1', description: '앞', task_type: 'local_agent', is_backgrounded: false }, 1);
  assert.equal(b[0].fg, true);
  b = taskBoard(b, { type: 'system', subtype: 'task_updated', task_id: 'f1', patch: { is_backgrounded: true } }, 2);
  assert.equal(b[0].fg, undefined);
  b = taskBoard(b, { type: 'system', subtype: 'task_updated', task_id: 'f1', patch: { status: 'paused' } }, 3);
  assert.equal(b[0].state, 'paused');
  b = taskBoard(b, { type: 'system', subtype: 'task_updated', task_id: 'f1', patch: { status: 'killed' } }, 4);
  assert.equal(b[0].state, 'stopped');
  assert.equal(b[0].endedAt, 4);
  // 실패 뒤 늦게 온 끝남 알림은 상태를 덮지 않음
  let c = taskBoard([], { type: 'system', subtype: 'task_started', task_id: 'x', description: 'x', task_type: 'local_bash' }, 1);
  c = taskBoard(c, { type: 'system', subtype: 'task_notification', task_id: 'x', status: 'failed', summary: 'exit 1', output_file: '' }, 2);
  c = taskBoard(c, { type: 'system', subtype: 'task_updated', task_id: 'x', patch: { status: 'completed' } }, 3);
  assert.equal(c[0].state, 'failed');
  // 목록(level)에만 있던 작업이 빠지면 끝남
  let d = taskBoard([], { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'm', task_type: 'monitor_mcp', description: '감시' }, { task_id: 'amb', task_type: 'monitor_ws', ambient: true }] }, 1);
  assert.deepEqual(d.map((x) => [x.id, x.kind]), [['m', 'monitor']]);
  d = taskBoard(d, { type: 'system', subtype: 'background_tasks_changed', tasks: [] }, 5);
  assert.equal(d[0].state, 'done');
  assert.equal(d[0].endedAt, 5);
  // 같은 번호로 다시 시작(resume): 앞 회차의 시각·진행 글·결과·단계를 물려받지 않음. 아직 도는 것의 늦은 시작 알림은 그대로 이어 감
  const again = { type: 'system', subtype: 'task_started', task_id: 'a', tool_use_id: 't9', description: '가 담당', subagent_type: 'general-purpose', task_type: 'local_agent', is_backgrounded: true };
  let rerun = taskBoard([], again, 1000);
  rerun = taskBoard(rerun, { type: 'assistant', parent_tool_use_id: 't9', message: { content: [{ type: 'tool_use', id: 's1', name: 'Bash', input: { command: 'sleep 50' } }] } }, 2000);
  rerun = taskBoard(rerun, { type: 'system', subtype: 'task_progress', task_id: 'a', summary: '두 번째를 기다림', usage: { total_tokens: 900, tool_uses: 3 } }, 3000);
  assert.deepEqual([taskBoard(rerun, again, 4000)[0].startedAt, taskBoard(rerun, again, 4000)[0].summary], [1000, '두 번째를 기다림']);
  rerun = taskBoard(rerun, { type: 'system', subtype: 'task_notification', task_id: 'a', status: 'completed', summary: '끝' }, 5000);
  rerun = taskBoard(rerun, again, 300000);
  assert.deepEqual(boardView(rerun), [{ id: 'a', kind: 'agent', title: '가 담당', state: 'running', startedAt: 300000, lastAt: 300000, steps: [], agent: 'general-purpose', toolUseId: 't9' }]);
  d = taskBoard(d, { type: 'system', subtype: 'task_started', task_id: 'm', description: '감시', task_type: 'monitor_mcp' }, 9);
  assert.equal(d[0].state, 'running');
  assert.equal(d[0].endedAt, undefined);
  // 하위 에이전트 안의 부모 번호
  const e = taskBoard([], { type: 'system', subtype: 'task_started', task_id: 'k', parent_task_id: 'a1', description: '촬영 묶음', task_type: 'local_bash' }, 1);
  assert.equal(e[0].parent, 'a1');
  // 재시도 표시: tool_progress.subagent_retry
  let r = taskBoard([], { type: 'system', subtype: 'task_started', task_id: 'r', tool_use_id: 'tr', description: 'r', task_type: 'local_agent' }, 1);
  r = taskBoard(r, { type: 'tool_progress', tool_use_id: 'tr', parent_tool_use_id: null, task_id: 'r', tool_name: 'Agent', elapsed_time_seconds: 3, subagent_retry: { agent_id: 'r', attempt: 2, max_retries: 10, retry_delay_ms: 1000, error_status: 529, error_category: 'overloaded' } }, 2);
  assert.deepEqual(r[0].retry, { n: 2, max: 10 });
  r = taskBoard(r, { type: 'system', subtype: 'task_progress', task_id: 'r', description: 'r', usage: { total_tokens: 1, tool_uses: 1, duration_ms: 1 } }, 3);
  assert.equal(r[0].retry, undefined, '진행이 오면 재시도 표시를 지움');
  // 모르는 메시지는 같은 배열
  assert.equal(taskBoard(r, { type: 'assistant', message: { content: [] } }, 4), r);
  // 활동이 아닌 작업은 넣지 않음
  assert.deepEqual(taskBoard([], { type: 'system', subtype: 'task_started', task_id: 'z', ambient: true }, 1), []);
});

test('작업판: 단계는 최근 STEPS_MAX 개, 끝난 작업은 BOARD_ENDED_MAX 개만', () => {
  let b = taskBoard([], { type: 'system', subtype: 'task_started', task_id: 'a', tool_use_id: 'ta', description: 'a', task_type: 'local_agent' }, 1);
  for (let i = 0; i < STEPS_MAX + 5; i++) b = taskBoard(b, { type: 'assistant', parent_tool_use_id: 'ta', message: { content: [{ type: 'tool_use', id: `u${i}`, name: 'Read', input: { file_path: `/x/f${i}.js` } }] } }, 2 + i);
  assert.equal(b[0].steps.length, STEPS_MAX);
  assert.equal(b[0].steps.at(-1).target, `f${STEPS_MAX + 4}.js`);
  let many = [];
  for (let i = 0; i < BOARD_ENDED_MAX + 6; i++) many.push({ id: `d${i}`, state: 'done', endedAt: i, steps: [] });
  many.push({ id: 'run', state: 'running', steps: [] });
  many = trimBoard(many);
  assert.equal(many.filter((x) => x.state === 'done').length, BOARD_ENDED_MAX);
  assert.ok(many.some((x) => x.id === 'run'));
  assert.ok(!many.some((x) => x.id === 'd0'), '오래된 끝난 작업부터 뺌');
});

test('열어 둔 세션: 작업판을 onTasks 로 알리고(진행만 바뀌면 묶음), 한도 알림의 풀리는 시각을 기억함', async () => {
  const events = [];
  const pool = new ClaudeLive({ idleMs: 0, boardMs: 30, onTasks: (s, l) => events.push(l) });
  const msgs = [];
  let wake = null;
  const q = { async *[Symbol.asyncIterator]() { for (;;) { if (msgs.length) { yield msgs.shift(); continue; } await new Promise((r) => { wake = r; }); } }, close() {} };
  const { host } = await pool.ensure(1, { sig: 'x', start: () => q });
  const push = (m) => { msgs.push(m); wake?.(); };
  for (const m of fixture.slice(0, 17)) push(m); // 시작 3개·첫 답·첫 진행까지
  await new Promise((r) => setTimeout(r, 10));
  const shapeEvents = events.length;
  assert.ok(shapeEvents >= 3, '줄이 생길 때마다 곧바로 알림');
  assert.deepEqual(events.at(-1).map((x) => x.id), ['a1', 'a2', 'a3']);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(events.at(-1)[0].summary, '로그 파일을 비교하는 중', '진행만 바뀐 것은 묶어서 알림');
  push(fixture.find((m) => m.type === 'rate_limit_event'));
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(pool.limitOf(1), { resetAt: 2000000000 * 1000, kind: 'five_hour', at: pool.limitOf(1).at });
  assert.equal(pool.board(1).length, 3);
  pool.closeAll();
  assert.ok(host.closed);
});

test('is_error 결과: 열어 둔 세션의 한도 글이 답이 아니라 ai_limit 오류가 되고, 풀리는 시각은 rate_limit_event 의 것', () => {
  const turn = claudeTurn({ mode: 'chat' });
  const tail = fixture.slice(-3); // rate_limit_event → assistant.error → result is_error
  let err = null;
  try { for (const m of tail) turn.handle(m); } catch (e) { err = e; }
  assert.ok(err, '오류로 던짐');
  assert.deepEqual(err.limit, { resetAt: 2000000000 * 1000, kind: 'five_hour' });
  assert.match(err.providerMessage, /5-hour limit resets 3:40am/);
  assert.equal(turn.result().text, '', '영어 한도 글이 답으로 남지 않음');
  const said = aiErrorL10n(err, 'claude');
  assert.equal(said.key, 'agents.aiError.limitAt');
  assert.equal(err.code, 'ai_limit');
  assert.equal(err.resetAt, 2000000000 * 1000);
  assert.equal(err.limitKind, 'five_hour');
  const limit = aiLimitOf(err, err);
  assert.equal(limit.aiLimit, true);
  assert.equal(limit.limitUntil, 2000000000 * 1000 + 60e3);
  // 함께 받아 간 남의 차례의 is_error 는 이 요청을 실패시키지 않고 글도 남기지 않음
  const other = claudeTurn({ mode: 'chat' });
  other.handle(tail[2], { foreign: true });
  assert.equal(other.result().text, '');
  // 한도가 아닌 오류 결과도 답으로 받지 않음
  const plain = claudeErrorResult('API Error: 500 Internal server error');
  assert.equal(plain.limit, undefined);
  assert.equal(plain.own, true);
});

test('열어 둔 세션의 스스로 시작한 차례가 한도로 끝나면 attach 가 오류로 끝남(00:25 사례)', async () => {
  const msgs = [];
  let wake = null;
  const query = () => ({ async *[Symbol.asyncIterator]() { for (;;) { if (msgs.length) { yield msgs.shift(); continue; } await new Promise((r) => { wake = r; }); } }, close() {}, interrupt: async () => {} });
  const restore = setClaudeDepsForTest({ query, locate: async () => '/fake/claude', userMode: () => '', summariesUnset: () => false });
  const pool = new ClaudeLive({ idleMs: 0, onUnprompted: () => {} });
  try {
    await pool.ensure(7, { sig: 'x', start: (h) => query({ prompt: h.chan.messages }) }).catch(() => {});
    // ensure 는 runClaude 가 정한 모양으로 다시 열므로 runClaude 로 첫 요청을 보냅니다.
    pool.closeAll();
    const first = runClaude({ mode: 'chat', cwd: '/tmp', prompt: '시작', system: '', live: pool, scope: 7, promptUuid: 'p1', askApproval: async () => 'deny' });
    await new Promise((r) => setTimeout(r, 20));
    msgs.push(...fixture.slice(0, 17)); wake?.();
    const a = await first;
    assert.equal(a.text, '보조 에이전트 3개를 띄웠어요.');
    // 차례 사이: 하위 에이전트 한도·본 세션 한도 → 스스로 시작한 차례가 is_error 로 끝남
    msgs.push(...fixture.slice(17)); wake?.();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(pool.get(7).pendingTurn);
    await assert.rejects(runClaude({ mode: 'chat', cwd: '/tmp', live: pool, scope: 7, attach: true, askApproval: async () => 'deny' }), (e) => e.limit?.kind === 'five_hour');
    assert.deepEqual(pool.board(7).map((x) => x.state), ['running', 'limit', 'limit']);
  } finally { pool.closeAll(); restore(); }
});

test('한도 시각: 괄호의 시간대로 계산하고, 날짜가 있으면 그날, 실행부가 준 시각을 먼저 씀', () => {
  assert.deepEqual(resetTime("You've hit your limit · resets 3:40am (Asia/Seoul)"), { hour: 3, minute: '40', ap: 'am', zone: 'Asia/Seoul' });
  const now = Date.parse('2026-12-12T15:25:00Z'); // 서울 2026-12-13 00:25
  assert.equal(new Date(nextAt(resetTime('resets 3:40am (Asia/Seoul)'), now)).toISOString(), '2026-12-12T18:40:00.000Z');
  assert.equal(new Date(nextAt(resetTime('resets 9am (America/New_York)'), now)).toISOString(), '2026-12-13T14:00:00.000Z');
  assert.equal(new Date(nextAt(resetTime('resets Dec 16, 9am (Asia/Seoul)'), now)).toISOString(), '2026-12-16T00:00:00.000Z');
  assert.equal(resetTime('resets 3:40am (Not/AZone)').zone, undefined, '모르는 시간대는 버림');
  const e = Object.assign(new Error('x'), { own: true, providerMessage: 'usage limit · resets 3:40am', limit: { resetAt: Date.now() + 3600e3, kind: 'five_hour' } });
  friendlyAiError(e, 'claude');
  assert.equal(e.resetAt, e.limit.resetAt, '실행부가 준 시각이 글보다 앞섬');
  const stale = Object.assign(new Error('x'), { own: true, providerMessage: 'rate limit', limit: { resetAt: 5, kind: '' } });
  friendlyAiError(stale, 'claude');
  assert.equal(stale.code, 'ai_limit');
  assert.equal(stale.resetAt, undefined, '지난 시각은 쓰지 않음(시각 모름)');
});

test('Codex: codexErrorInfo 로 한도를 알아보고, 받아 둔 계정 한도의 다 쓴 창에서 시각을 읽음', () => {
  assert.equal(codexLimitKind('usageLimitExceeded'), 'usage');
  assert.equal(codexLimitKind('organizationSpendLimitExceeded'), 'spend');
  assert.equal(codexLimitKind({ httpConnectionFailed: { httpStatusCode: 502 } }), '');
  const now = Date.now();
  const rl = { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: Math.round(now / 1000) + 7200 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: Math.round(now / 1000) + 90000 } };
  assert.equal(codexResetAt(rl, now), Math.round(now / 1000 + 7200) * 1000);
  assert.equal(codexResetAt({ primary: { usedPercent: 90, resetsAt: 1 } }, now), null, '다 쓴 창이 없으면 시각을 짐작하지 않음');
  const e = Object.assign(new Error('Codex couldn’t finish'), { own: true, code: 'codex_turn', providerMessage: 'Something went wrong', codexErrorInfo: 'usageLimitExceeded', limit: { resetAt: codexResetAt(rl, now), kind: 'usage' } });
  const said = aiErrorL10n(e, 'codex');
  assert.equal(said.key, 'agents.aiError.limitAt');
  assert.equal(e.code, 'ai_limit');
  assert.equal(e.kind, 'codex_turn');
  assert.equal(e.limitKind, 'usage');
  assert.deepEqual(claudeLimitInfo({ status: 'rejected', resetsAt: 10, rateLimitType: 'seven_day', overageDisabledReason: 'org_level_disabled' }), { resetAt: 10000, kind: 'seven_day', overage: 'org_level_disabled' });
});

test('작업판: 하위 에이전트가 승인을 묻는 동안 "승인 기다리는 중", 답이 나면 다시 돌고 있음(agentID·toolUseID)', () => {
  let b = taskBoard([], { type: 'system', subtype: 'task_started', task_id: 'a9', tool_use_id: 'tu9', description: '폰 점검', task_type: 'local_agent' }, 1);
  b = taskBoard(b, { type: 'assistant', parent_tool_use_id: 'tu9', message: { content: [{ type: 'tool_use', id: 'call1', name: 'Bash', input: { command: 'npm test' } }] } }, 2);
  const w = markWaiting(b, { agentId: 'other', toolUseId: 'call1' }, true, 3);
  assert.equal(w[0].state, 'waiting', '단계 번호로도 찾음');
  assert.equal(markWaiting(w, { agentId: 'a9' }, false, 4)[0].state, 'running');
  assert.equal(markWaiting(b, { agentId: 'nope' }, true, 3), b, '모르면 그대로');
});
