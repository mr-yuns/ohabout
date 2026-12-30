// 켜 둔 Claude 세션(/loop 포함)이 고른 승인 방식·모델과 연결 끊기를 바로 따르는지, 남은 되풀이가 보이고 멈춰지는지. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as claudeLive from '../electron/ai/claudeLive.mjs';
import { CodexLate } from '../electron/ai/codexLate.mjs';
import { runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { LOOP, fakeLoop, startLoop, tick } from './support/loopHarness.mjs';
import { onFakeTime } from './support/fakeTime.mjs';
import { until } from './support/until.mjs';

const { ClaudeLive, cronRow, firedTexts, liveCrons, widerMode } = claudeLive;
const live = (name, opts, fn) => test(name, async () => { const s = startLoop(opts); try { await fn(s); } finally { s.done(); } });

test('승인 방식의 넓이: 좁은 것부터 차례로, 모르는 방식은 가장 넓은 것으로 봄', () => {
  const order = ['plan', 'dontAsk', 'default', 'acceptEdits', 'auto', 'bypassPermissions', '새 방식'];
  for (let i = 1; i < order.length; i += 1) assert.deepEqual([widerMode(order[i], order[i - 1]), widerMode(order[i - 1], order[i])], [true, false], order[i]);
});

live('승인 방식을 바꾸면 /loop 로 켜 둔 세션에 바로 적용돼, 다음에 울린 차례가 그 방식으로 돎', {}, async ({ made, talk, pick }) => {
  const key = await talk({ permission: 'bypassPermissions' });
  assert.equal(made[0].mode, 'bypassPermissions');
  await pick(key, { permission: 'default' });
  assert.equal(made[0].mode, 'default');
  assert.equal(await made[0].fire(), 'ran');
  await pick(key, { permission: 'acceptEdits' }); // 쉬는 중이면 넓히는 것도 바로
  assert.deepEqual([made[0].mode, made.length], ['acceptEdits', 1]);
});

live('따로 고르지 않은 채널은 기억한 값을 따르므로 그 값이 바뀌면 그 세션도 함께 바뀜', { prefs: { aiOptions: { claude: { permission: 'acceptEdits' } } } }, async ({ made, orch, prefs }) => {
  await orch.chat(1, '반복해 줘');
  assert.equal(made[0].mode, 'acceptEdits');
  prefs.aiOptions.claude.permission = 'default';
  await orch.applyOptions('claude');
  assert.equal(made[0].mode, 'default');
  prefs.aiOptions.claude.permission = 'acceptEdits';
  await orch.applyOptions('claude');
  assert.equal(made[0].mode, 'acceptEdits');
});

live('참고 링크가 든 채널은 열려 있는 동안 저절로 넓히지 않고, 확인 카드를 거치는 다음 요청에서 넓힘', { prefs: { aiOptions: { claude: { permission: 'acceptEdits' } } } }, async ({ made, orch, prefs, server }) => {
  server.room.link = 'https://example.com/spec';
  await orch.chat(1, '반복해 줘');
  prefs.aiOptions.claude.permission = 'default';
  await orch.applyOptions('claude');
  prefs.aiOptions.claude.permission = 'bypassPermissions';
  await orch.applyOptions('claude');
  assert.equal(made[0].mode, 'default');
});

live('승인 방식은 도는 차례에도 바로 닿고(좁히기·넓히기), 모델·생각 강도는 그 차례가 끝난 뒤 적용함', {}, async ({ made, state, talk, pick }) => {
  state.hold = true;
  const key = await talk({ permission: 'acceptEdits', effort: 'high' }, { wait: false });
  const q = made[0];
  await pick(key, { permission: 'default', model: 'claude-opus-x', effort: 'low' });
  assert.deepEqual([q.mode, q.model, q.effort], ['default', undefined, 'high']);
  await pick(key, { permission: 'acceptEdits', model: 'claude-opus-x', effort: 'low' });
  assert.deepEqual([q.mode, q.model, q.effort], ['acceptEdits', undefined, 'high'], '넓히는 것도 바로');
  await q.finish();
  await until(() => q.model && q.effort === 'low', '차례가 끝난 뒤 적용함');
  assert.deepEqual([q.mode, q.model, q.effort, made.length], ['acceptEdits', 'claude-opus-x', 'low', 1]);
});

live('생각 강도까지 적용한 세션은 다음 요청에서 다시 열지 않음', {}, async ({ made, say, talk, pick }) => {
  const key = await talk({ effort: 'high' });
  await pick(key, { effort: 'low' });
  await say(key, '이어서');
  assert.deepEqual([made.length, made[0].effort, made[0].prompts], [1, 'low', 2]);
});

live('좁히지 못하면 그 세션을 닫음(쉬는 중에도, 차례가 도는 중에도)', { refuse: (m) => m === 'default' }, async ({ made, state, talk, pick }) => {
  await pick(await talk({ permission: 'bypassPermissions' }), { permission: 'default' });
  assert.equal(made[0].closed, true);
  state.hold = true;
  await pick(await talk({ permission: 'bypassPermissions' }, { wait: false }), { permission: 'default' });
  assert.equal(made[1].closed, true);
});

live('좁혀 달라는 말에 답이 없어도 그 세션을 닫음', { live: { modeMs: 20 } }, async ({ made, talk, pick }) => {
  const key = await talk({ permission: 'bypassPermissions' });
  made[0].setPermissionMode = () => new Promise(() => {});
  await pick(key, { permission: 'default' });
  assert.equal(made[0].closed, true);
});

live('넓히지 못하면 좁은 채로 두고 다음 내 요청에서 다시 엶', { refuse: (m) => m === 'bypassPermissions' }, async ({ made, say, talk, pick }) => {
  const key = await talk({ permission: 'default' });
  await pick(key, { permission: 'bypassPermissions' });
  assert.deepEqual([made[0].closed, made[0].mode], [false, 'default']);
  await say(key, '이어서');
  assert.deepEqual([made.length, made[1].options.permissionMode, made[1].options.resume], [2, 'bypassPermissions', made[0].sid]);
});

live('계획을 승인하고 도는 차례는 다른 대화의 설정을 바꿔도 되돌아가지 않고, 이 대화에서 다시 고르면 그때 따름', {}, async ({ made, state, orch, store, talk, pick }) => {
  orch.askApproval = async () => 'plan-acceptEdits';
  const other = await talk({ permission: 'default' });
  state.hold = true;
  const key = await talk({ permission: 'plan' }, { wait: false });
  const q = made[1];
  assert.equal((await q.options.canUseTool('ExitPlanMode', { plan: '1. 고치기' }, { signal: new AbortController().signal, toolUseID: 't1' })).behavior, 'allow');
  assert.deepEqual([q.mode, store.get(key).options.permission], ['acceptEdits', 'acceptEdits'], '승인한 순간에 적음');
  await pick(other, { permission: 'default', effort: 'low' });
  assert.equal(q.mode, 'acceptEdits');
  await pick(key, { permission: 'default' });
  assert.equal(q.mode, 'default');
  await q.finish();
  await tick(60);
  assert.deepEqual([q.mode, store.get(key).options.permission], ['default', 'default'], '승인한 뒤에 고른 것을 차례 끝에서 덮지 않음');
});

live('넓혀 달라는 말의 답이 늦으면 실제 방식을 모르는 것으로 보고, 다시 좁히면 꼭 보냄', { live: { modeMs: 20 } }, async ({ made, talk, pick }) => {
  const key = await talk({ permission: 'default' });
  const q = made[0];
  const slow = (m) => new Promise((r) => setTimeout(() => { q.mode = m; r({ mode: m }); }, m === 'default' ? 0 : 60));
  q.setPermissionMode = slow;
  await pick(key, { permission: 'bypassPermissions' });
  await tick(80);
  assert.equal(q.mode, 'bypassPermissions', '늦게 넓어짐');
  await pick(key, { permission: 'default' });
  assert.equal(q.closed || q.mode === 'default', true);
});

for (const open of [false, true]) live(`보낸 말이 준비되는 사이 고른 좁은 방식으로 시작함(${open ? '열린 세션' : '새로 여는 세션'})`, {}, async ({ made, orch, talk, pick, say }) => {
  const key = await talk({ permission: 'bypassPermissions' });
  if (!open) orch.claudeLive.close(key, 'idle');
  let go;
  const gate = new Promise((r) => { go = r; });
  const back = setClaudeDepsForTest({ locate: async () => { await gate; return '/fake/claude'; } });
  try {
    const said = say(key, '이어서');
    await tick(60);
    await pick(key, { permission: 'default', model: 'claude-opus-x' });
    go();
    await said;
    await until(() => made.at(-1).mode === 'default' && (!open || made.at(-1).model === 'claude-opus-x'), '고른 값이 닿음');
    assert.deepEqual([made.at(-1).mode, made.at(-1).closed], ['default', false]);
    if (open) assert.equal(made.at(-1).model, 'claude-opus-x', '그사이 고른 모델도 남음');
  } finally { back(); }
});

live('Claude 연결을 끊으면 열린 세션과 예약이 모두 끝나고, 뒤늦게 울려도 차례가 시작되지 않음', {}, async ({ made, orch, talk, allowed, logs }) => {
  await talk();
  await talk();
  allowed.delete('claude');
  const before = logs.length;
  orch.disconnectPlatform('claude');
  assert.deepEqual(made.map((q) => q.closed), [true, true]);
  assert.deepEqual(await Promise.all(made.map((q) => q.fire())), ['closed', 'closed']);
  await tick(60);
  assert.equal(logs.slice(before).filter(([, e]) => e.type === 'ai').length, 0);
});

live('Claude 연결 끊기: 한 곳을 멈추지 못해도 나머지 일과 세션은 모두 멈춤', {}, async ({ made, orch, talk }) => {
  await talk();
  await talk();
  const boom = () => { throw new Error('못 멈춤'); };
  const stopped = [];
  orch.sending = new Set([{ grants: [{ provider: 'claude' }], stop: boom }, { grants: [{ provider: 'claude' }], stop: () => stopped.push('보내기') }]);
  for (const key of ['solo:claude:x1', 'solo:claude:x2']) orch.jobs.set(key, { abort: key.endsWith('1') ? boom : () => stopped.push(key) });
  orch.runsOn = (key) => orch.jobs.has(key);
  const [first] = orch.claudeLive.hosts.values(), close = first.close.bind(first);
  first.close = (why) => { close(why); boom(); };
  orch.disconnectPlatform('claude');
  assert.deepEqual([stopped, made.map((q) => q.closed), orch.claudeLive.hosts.size], [['보내기', 'solo:claude:x2'], [true, true], 0]);
  // [멈추기]: 줄을 다시 보이지 못해도 도는 일은 멈춤
  orch.waiting.set('solo:claude:x2', [{ kind: 'chat' }]);
  orch.showQueue = boom;
  assert.equal(orch.cancel('solo:claude:x2'), true);
  assert.deepEqual(stopped, ['보내기', 'solo:claude:x2', 'solo:claude:x2']);
  // Codex 의 보조 에이전트도 한 곳이 실패해도 나머지를 멈춤
  const late = [];
  await CodexLate.prototype.closeAll.call({ scopes: new Map([['a', 1], ['b', 1]]), asks: new Map(), close: (scope) => { if (scope === 'a') boom(); late.push(scope); } });
  assert.deepEqual(late, ['b']);
  orch.waiting.clear(); orch.jobs.clear(); orch.sending.clear();
});

live('저절로 시작되는 차례는 연결이 끊겼거나 세션을 연 계정이 바뀌었으면 시작하지 않고 세션을 닫음', {}, async ({ made, orch, talk, allowed, logs }) => {
  const key = await talk();
  allowed.delete('claude');
  await made[0].fire();
  await until(() => made[0].closed, '연결이 끊긴 세션을 닫음');
  allowed.add('claude');
  await talk();
  orch.claudeLive.owner = () => '다른 계정';
  await made[1].fire();
  await until(() => made[1].closed, '계정이 바뀐 세션을 닫음');
  await tick(60);
  assert.equal(logs.filter(([, e]) => e.type === 'ai' && e.auto).length, 0);
  assert.equal(orch.claudeLive.get(key), null);
});

live('Codex 연결을 끊으면 백그라운드 터미널을 멈추고 Claude 세션은 그대로임', {}, async ({ made, orch, talk, store, cleaned }) => {
  await talk();
  store.put('solo:codex:t9', { ai: 'codex', cwd: '/tmp', sessionId: 't9' });
  orch.useSession('solo:codex:t9', 'codex', 't9');
  orch.codexApi.running = () => ['t9'];
  orch.disconnectPlatform('codex');
  await until(() => cleaned.length, '터미널을 멈춤');
  assert.deepEqual([cleaned, made[0].closed], [['t9'], false]);
});

test('한 번 실행으로 도는 흐름 작업도 도는 중에 승인 방식을 좁히면 바로 닿고, 좁히지 못하면 끊음(넓히기는 다음 실행부터)', async () => {
  for (const refuse of [false, true]) {
    const sdk = fakeLoop({ refuse: () => refuse });
    const restore = setClaudeDepsForTest({ query: sdk.query, locate: async () => '/fake/claude', userMode: () => '', chrome: () => false, summariesUnset: () => false });
    try {
      sdk.state.hold = true;
      let handle = null;
      const go = runClaude({ mode: 'chat', work: true, cwd: '/tmp', prompt: '할 일', system: '', aiOptions: { permission: 'acceptEdits' }, askApproval: async () => 'deny', onSteer: (h) => { handle = h; } });
      go.catch(() => {});
      for (let i = 0; i < 100 && !sdk.made[0]?.prompts; i += 1) await tick();
      const q = sdk.made[0];
      q.options.abortController.signal.addEventListener('abort', () => q.close());
      await handle.narrow({ permission: 'bypassPermissions' });
      assert.deepEqual(q.asked, []);
      await handle.narrow({ permission: 'default' });
      assert.deepEqual(q.asked, ['default']);
      assert.equal(q.closed, refuse);
      if (refuse) { await assert.rejects(go); continue; }
      await q.finish();
      assert.equal((await go).text, '답');
    } finally { restore(); }
  }
});

test('한 번 실행: 계획을 승인하며 고른 방식이 늦게 적용돼도, 그사이 좁혔으면 다시 좁히거나 끊음', async () => {
  for (const later of ['ok', 'no']) {
    const sdk = fakeLoop();
    const restore = setClaudeDepsForTest({ query: sdk.query, locate: async () => '/fake/claude', userMode: () => '', chrome: () => false, summariesUnset: () => false, modeMs: 20 });
    try {
      sdk.state.hold = true;
      let handle = null;
      const go = runClaude({ mode: 'chat', cwd: '/tmp', prompt: '할 일', system: '', aiOptions: { permission: 'plan' }, askApproval: async () => 'plan-acceptEdits', onSteer: (h) => { handle = h; } });
      go.catch(() => {});
      for (let i = 0; i < 100 && !sdk.made[0]?.prompts; i += 1) await tick();
      const q = sdk.made[0];
      q.options.abortController.signal.addEventListener('abort', () => q.close());
      let n = 0;
      q.setPermissionMode = async (m) => { q.asked.push(m); n += 1; if (n === 1) await tick(80); else if (n > 2 && later === 'no') throw new Error('refused'); q.mode = m; };
      await q.options.canUseTool('ExitPlanMode', { plan: '1' }, { signal: new AbortController().signal, toolUseID: 't1' });
      await handle.narrow({ permission: 'default' }); // 이미 매번 묻기로 돎. 첫 말이 뒤늦게 적용되면 그때 다시 좁혀요
      assert.deepEqual(q.asked, ['acceptEdits', 'default']);
      await until(() => q.asked.length > 2 && (later === 'ok' ? q.mode === 'default' : q.closed), '뒤늦게 적용된 뒤 다시 좁히거나 끊음');
      assert.deepEqual([q.mode, q.closed], later === 'ok' ? ['default', false] : ['acceptEdits', true]);
      if (later === 'no') { await assert.rejects(go); continue; }
      await q.finish();
      await go;
    } finally { restore(); }
  }
});

// ---------- 남은 되풀이가 보이고 멈춰짐
const repeats = (rows) => (rows || []).filter((x) => x.kind === 'repeat').map((x) => [x.id, x.title, x.state]);
const ROW = ['c1', LOOP.prompt, 'running'];

test('예약 하나의 줄: /loop 는 할 말만, 스스로 정하는 되풀이는 이름만, 한 번만 도는 예약은 그 시각을 함께', () => {
  const row = (prompt, extra) => cronRow(liveCrons([{ id: 'x', schedule: '30 9 * * *', recurring: false, prompt, ...extra }], [], new Date(2026, 11, 24, 8).getTime())[0]);
  assert.equal(row('/loop 5m 배포를\n확인해', { recurring: true }).title, '배포를 확인해');
  assert.deepEqual([row('<<autonomous-loop-dynamic>>').title, row('<<autonomous-loop-dynamic>>').at], ['', undefined]);
  assert.equal(row('회의 준비').at, new Date(2026, 11, 24, 9, 30).getTime());
});

live('남은 되풀이가 작업판에 한 줄로 보이고, [중지]로 차례를 멈춰도 그 줄은 남음', {}, async ({ made, state, orch, talk, say }) => {
  const key = await talk();
  await until(() => repeats(orch.live.extra(key).tasks).length, '되풀이가 줄에 보임');
  assert.deepEqual(repeats(orch.claudeLive.board(key)), [ROW]);
  assert.deepEqual(repeats(orch.live.extra(key).tasks), [ROW]);
  assert.equal(orch.claudeLive.busy(key), false, '일하는 중으로 세지 않음');
  state.hold = true;
  const said = say(key, '오래 걸리는 일').catch(() => {});
  for (let i = 0; i < 100 && made[0].prompts < 2; i += 1) await tick();
  orch.cancel(key);
  await said;
  assert.deepEqual(repeats(orch.claudeLive.board(key)), [ROW]);
});

live('줄의 [멈추기]를 누르면 줄이 사라지고, 울려도 차례가 시작되지 않으며, 세션을 다시 열어도 멈춘 채임', {}, async ({ made, orch, talk, say }) => {
  const key = await talk();
  assert.equal(await orch.stopTask(key, 'c1'), true);
  await until(() => made[0].closed, '남은 되풀이도 도는 일도 없으면 바로 닫음');
  assert.deepEqual([repeats(orch.claudeLive.board(key)), repeats(orch.live.extra(key).tasks), made[0].stopped], [[], [], []]);
  await say(key, '이어서');
  assert.deepEqual([made.length, made[1].options.resume, made[1].closed], [2, made[0].sid, false]);
  assert.deepEqual(repeats(orch.claudeLive.board(key)), []);
  assert.equal(await made[1].fire(), 'blocked');
  await until(() => made[1].closed, '막힌 예약이 울린 뒤에도 닫음');
});

live('백그라운드 작업이나 승인 대기가 있으면 되풀이를 멈춰도 닫지 않고, 그것이 끝나면 닫음', {}, async ({ made, orch, talk }) => {
  const key = await talk();
  const host = orch.claudeLive.get(key);
  made[0].emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: '빌드' }] });
  await tick();
  await orch.stopTask(key, 'c1');
  assert.deepEqual([await made[0].fire(), made[0].closed], ['blocked', false]);
  await tick(20);
  let answer;
  const asking = host.hold(new Promise((r) => { answer = r; }));
  made[0].emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
  await tick(20);
  assert.equal(made[0].closed, false, '승인을 기다림');
  answer();
  await asking;
  assert.equal(made[0].closed, true);
});

live('도는 중에 멈추면 그 차례가 같은 글로 다시 정한 예약도 멈춘 것으로 봄', { crons: [{ id: 'w1', schedule: '30 9 * * *', recurring: false, prompt: '/loop 배포를 확인해' }] }, async ({ made, state, orch, talk }) => {
  const key = await talk();
  await made[0].fire({ half: true });
  await tick(20);
  await orch.stopTask(key, 'w1');
  assert.equal(made[0].closed, false, '도는 차례는 끊지 않음');
  state.crons = [{ ...state.crons[0], id: 'w2' }];
  await made[0].hook('Stop', { session_crons: state.crons });
  assert.deepEqual(repeats(orch.claudeLive.board(key)), []);
  made[0].emit({ type: 'result', subtype: 'success', result: '확인했어요', queued_turn_count: 0, user_message_uuids: [] });
  await until(() => made[0].closed, '스스로 시작한 차례를 받아 간 뒤 닫음');
});

const B = { id: 'b1', schedule: '*/7 * * * *', recurring: true, prompt: '로그를 살펴봐' };
const again = (q, prompt = LOOP.prompt) => q.hook('PreToolUse', { tool_name: 'CronCreate', tool_input: { cron: LOOP.schedule, prompt, recurring: true } });
const left = (orch, key) => (orch.claudeLive.get(key)?.crons || []).map((c) => c.id);
/** 되풀이가 남은 대화에서 답하지 않는 차례를 하나 더 시작함 */
const turning = async ({ made, state, talk, say }, text = '계속해') => {
  const key = await talk();
  state.hold = true;
  const said = say(key, text).catch(() => {});
  for (let i = 0; i < 100 && made[0].prompts < 2; i += 1) await tick();
  return { key, said, q: made[0] };
};

for (const next of ['지금 보내기', '중지 뒤 다음 말']) {
  live(`도는 중에 멈추고 ${next}: 그 차례가 새 번호로 다시 정한 되풀이는 되살아나지 않음`, { crons: [LOOP, B] }, async (s) => {
    let now = new Date(2026, 11, 24, 10, 2).getTime();
    s.orch.claudeLive.now = () => now;
    const { key, said, q } = await turning(s);
    await s.orch.stopTask(key, 'c1');
    if (next === '지금 보내기') { await s.orch.solo.steer(key, '이것도 봐 줘'); await tick(); }
    await again(q);
    s.state.crons = [{ ...LOOP, id: 'c2' }, B];
    if (next === '지금 보내기') await q.finish();
    else { s.orch.cancel(key); await said; s.state.hold = false; await s.say(key, '다음 말'); }
    await tick(40);
    assert.deepEqual(left(s.orch, key), ['b1']);
    now += 10 * 60e3;
    assert.deepEqual([await q.fire({ cron: s.state.crons[0] }), await q.fire({ cron: B })], ['blocked', 'ran']);
  });
}

live('도는 중에 멈춘 뒤 세션을 다시 열어도 그 차례가 새 번호로 정한 것은 되살아나지 않음', { crons: [LOOP, B] }, async (s) => {
  const { key, said } = await turning(s);
  await s.orch.stopTask(key, 'c1');
  s.orch.cancel(key);
  await said;
  s.orch.claudeLive.close(key, 'idle');
  await tick();
  Object.assign(s.state, { hold: false, crons: [{ ...LOOP, id: 'c2' }, B] });
  await s.say(key, '다음 말');
  assert.deepEqual([s.made.length, left(s.orch, key)], [2, ['b1']]);
});

for (const how of ['새 말로', '지금 보내기로']) {
  live(`도는 중에 멈춘 같은 되풀이를 사람이 ${how} 다시 켜면 그것만 남아 돎`, { crons: [LOOP, B] }, async (s) => {
    let now = new Date(2026, 11, 24, 10, 2).getTime();
    s.orch.claudeLive.now = () => now;
    const { key, said, q } = await turning(s);
    await s.orch.stopTask(key, 'c1');
    await again(q); // 멈춘 차례가 다시 정함
    const text = `/loop 5m ${LOOP.prompt}`;
    if (how === '새 말로') { s.orch.cancel(key); await said; s.say(key, text).catch(() => {}); for (let i = 0; i < 100 && q.prompts < 3; i += 1) await tick(); } else { await s.orch.solo.steer(key, text); await tick(); }
    await again(q);
    s.state.crons = [{ ...LOOP, id: 'c2' }, B, { ...LOOP, id: 'c3' }];
    await q.finish();
    await tick(40);
    assert.deepEqual(left(s.orch, key), ['b1', 'c3']);
    now += 10 * 60e3;
    assert.equal(await q.fire({ cron: s.state.crons[2] }), 'ran');
  });
}

live('목록을 모를 때 멈춘 것이 울려도 살아 있는 다른 되풀이까지 닫지 않음', { crons: [LOOP, B] }, async ({ made, state, orch, talk, say }) => {
  const key = await talk();
  await orch.stopTask(key, 'c1');
  orch.claudeLive.close(key, 'test');
  await tick();
  state.hold = true;
  const said = say(key, '이어서').catch(() => {});
  for (let i = 0; i < 100 && !made[1]?.prompts; i += 1) await tick();
  orch.cancel(key);
  await said;
  assert.equal(await made[1].fire({ cron: LOOP }), 'blocked');
  await tick(40);
  assert.equal(await made[1].fire({ cron: B }), 'ran');
});

test('예약이 울린 뒤 오래 아무것도 오지 않으면 일하는 중이 풀리고, 도구가 도는 동안은 조용해도 이어짐', () => onFakeTime(async () => {
  const pool = new ClaudeLive({ idleMs: 60 });
  const { host } = await pool.ensure(1, { sig: 'x', start: () => ({ async *[Symbol.asyncIterator]() { await new Promise(() => {}); }, close() {} }) });
  host.setCrons([LOOP]);
  assert.equal(host.promptBlock({ prompt: LOOP.prompt, source: 'loop_wakeup' }), false);
  assert.equal(host.busy, true);
  for (let i = 0; i < 4; i += 1) { await tick(30); host.dispatch({ type: 'system', subtype: 'status' }); }
  assert.equal(host.busy, true, '무엇이든 오고 있으면 이어짐');
  await tick(150);
  assert.deepEqual([host.busy, host.closed], [false, false]);
  const quiet = async (content, type = 'assistant') => { host.dispatch({ type, message: { content } }); host.buffer = []; host.abandonTurn(); await tick(150); return host.busy; };
  assert.equal(await quiet([{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }]), true);
  assert.equal(await quiet([{ type: 'tool_result', tool_use_id: 't1', content: '끝' }], 'user'), false);
  pool.closeAll();
}));

live('다음 요청을 준비하다 실패해도 시작하는 중으로 남지 않음', {}, async ({ orch, talk }) => {
  const key = await talk();
  const host = orch.claudeLive.get(key);
  await assert.rejects(orch.claudeLive.ensure(key, { sig: host.sig, sessionId: host.sessionId, tune: () => { throw new Error('tune'); } }));
  assert.deepEqual([host.starting, host.running], [false, false]);
});

live('멈춘 뒤 사람이 다시 켠 같은 되풀이는 새것으로 돌고, 멈춘 것의 울림까지 더해 두 배로 돌지 않음', { crons: [LOOP, { ...LOOP, id: 'keep', prompt: '기록을 확인해' }] }, async ({ made, state, orch, talk, say }) => {
  let now = new Date(2026, 11, 24, 10, 2).getTime();
  orch.claudeLive.now = () => now;
  const key = await talk();
  await orch.stopTask(key, 'c1');
  state.crons = [...state.crons, { ...LOOP, id: 'c2' }];
  await say(key, '/loop 5m 배포를 확인해');
  assert.deepEqual(repeats(orch.claudeLive.board(key)).map(([id]) => id), ['keep', 'c2']);
  for (const minute of [5, 10]) {
    now = new Date(2026, 11, 24, 10, minute, 5).getTime();
    assert.equal(await made[0].fire({ cron: LOOP }), 'ran', `${minute}분`);
    await tick(40);
    now += 20e3;
    assert.equal(await made[0].fire({ cron: LOOP }), 'blocked', `${minute}분의 두 번째`);
    await tick(10);
  }
  await orch.stopTask(key, 'c2');
  now = new Date(2026, 11, 24, 10, 15, 5).getTime();
  assert.equal(await made[0].fire({ cron: LOOP }), 'blocked');
});

live('새 되풀이를 켜는 차례를 [중지]해 목록이 오지 않아도 그 되풀이는 막히지 않고 줄에 나타남', {}, async ({ made, state, orch, talk, say }) => {
  const key = await talk();
  await orch.stopTask(key, 'c1');
  state.hold = true;
  for (const prompt of ['새 일', LOOP.prompt]) {
    const at = made.length - 1;
    const count = made[at].prompts;
    const said = say(key, `/loop ${prompt}`).catch(() => {});
    for (let i = 0; i < 100 && !(made.at(-1).prompts > (made.length - 1 === at ? count : 0)); i += 1) await tick();
    const q = made.at(-1);
    await q.hook('PreToolUse', { tool_name: 'CronCreate', tool_input: { cron: '*/5 * * * *', prompt, recurring: true } });
    orch.cancel(key);
    await said;
    state.crons = [LOOP, { ...LOOP, id: `n-${prompt}`, prompt }];
    assert.equal(await q.fire({ cron: state.crons[1] }), 'ran', prompt);
    await tick(40);
    assert.deepEqual(repeats(orch.claudeLive.board(key)).map(([id]) => id), [`n-${prompt}`]);
    await orch.stopTask(key, `n-${prompt}`);
  }
});

live('막힌 예약이 남기는 알림과 결과는 대화에 줄을 만들지 않고, 그 뒤의 진짜 차례는 그대로 받음', { crons: [LOOP, { ...LOOP, id: 'c2', prompt: '기록을 확인해' }] }, async ({ made, state, orch, talk, say, logs }) => {
  const key = await talk();
  await orch.stopTask(key, 'c1');
  const at = logs.length;
  const end = { type: 'result', subtype: 'success', result: 'UserPromptSubmit operation blocked by hook: 사용자가 멈춘 예약입니다.', user_message_uuids: [], queued_turn_count: 0 };
  for (const before of [[], [{ type: 'system', subtype: 'hook_response', hook_event: 'UserPromptSubmit' }], [{ type: 'command_lifecycle', state: 'started' }], [{ type: 'user', message: { content: 'operation blocked by hook' } }]]) {
    assert.equal(await made[0].fire({ cron: LOOP, blocked: [...before, end] }), 'blocked');
    await tick(40);
  }
  assert.deepEqual(logs.slice(at).filter(([, e]) => e.type !== 'session').map(([, e]) => e.text || e.error), []);
  state.hold = true;
  const said = say(key, '이어서');
  for (let i = 0; i < 100 && made[0].prompts < 2; i += 1) await tick();
  await made[0].fire({ cron: LOOP, blocked: [end] });
  await tick(40);
  assert.equal(orch.claudeLive.get(key).running, true, '막힌 예약의 결과로 내 요청을 끝내지 않음');
  await made[0].finish();
  await said;
  assert.deepEqual(logs.slice(at).filter(([, e]) => e.type === 'ai').map(([, e]) => e.text), ['답']);
  logs.length = at;
  assert.equal(await made[0].fire({ cron: state.crons[1] }), 'ran');
  for (let i = 0; i < 200 && !logs.slice(at).some(([, e]) => e.type === 'ai'); i += 1) await tick();
  await tick(60);
  assert.deepEqual(logs.slice(at).filter(([, e]) => e.type === 'ai').map(([, e]) => e.text), ['확인했어요']);
});

live('시각이 지난 한 번짜리는 줄에서 빠지고 남은 되풀이로 세지 않음', { crons: [{ id: 'w1', schedule: '30 9 * * *', recurring: false, prompt: '/loop 확인' }] }, async ({ orch, talk }) => {
  const key = await talk();
  const host = orch.claudeLive.get(key);
  assert.deepEqual([orch.claudeLive.repeats(key), repeats(orch.claudeLive.board(key)).length], [1, 1]);
  const at = host.heldUntil;
  orch.claudeLive.now = () => at + 1000;
  assert.deepEqual([orch.claudeLive.repeats(key), orch.claudeLive.holdsWork(host.sessionId), orch.claudeLive.board(key)], [0, false, []]);
});

live('멈춘 기록은 세션 번호로 남아, 홈에서 멈춘 세션을 채널로 옮겨도 막히고 세션을 지우면 함께 지워짐', {}, async ({ made, orch, talk, store }) => {
  const key = await talk();
  const sid = orch.claudeLive.get(key).sessionId;
  await orch.stopTask(key, 'c1');
  orch.store.setRoom(1, { claudeSessionId: sid });
  await orch.chat(1, '이어서');
  assert.deepEqual([made[1].options.resume, await made[1].fire()], [sid, 'blocked']);
  store.forget('claude', sid);
  assert.deepEqual(store.stoppedRepeats(sid), []);
});

live('채널에서 멈춘 되풀이도 다시 연 세션에서 멈춘 채임', {}, async ({ made, orch }) => {
  await orch.chat(1, '반복해 줘');
  await orch.stopTask(1, 'c1');
  await orch.chat(1, '이어서');
  assert.deepEqual([made.length, await made[1].fire()], [2, 'blocked']);
});

live('하나를 멈춰도 다른 되풀이는 그대로 돎', { crons: [LOOP, { ...LOOP, id: 'c2', prompt: '기록을 확인해' }] }, async ({ made, state, orch, talk }) => {
  const key = await talk();
  await orch.stopTask(key, 'c1');
  assert.deepEqual(repeats(orch.claudeLive.board(key)), [['c2', '기록을 확인해', 'running']]);
  assert.equal(await made[0].fire({ cron: state.crons[1] }), 'ran');
  assert.equal(await made[0].fire({ cron: state.crons[0] }), 'blocked');
});

live('연결이 허용되지 않으면 예약이 울려도 차례가 시작되지 않음', {}, async ({ made, allowed, talk }) => {
  await talk();
  allowed.delete('claude');
  assert.notEqual(await made[0].fire(), 'ran');
});

live('끄기·업데이트 확인, 세션 옮기기·다른 앱으로 넘기기는 남은 되풀이를 도는 일로 셈', {}, async ({ orch, talk }) => {
  const key = await talk();
  const sid = orch.claudeLive.get(key).sessionId;
  assert.deepEqual(orch.busyRooms().map((r) => [r.roomId, r.tasks, r.repeats, r.jobs]), [[key, 0, 1, []]]);
  assert.equal(orch.claudeLive.holdsWork(sid), true);
  assert.equal(orch.sessionUser('claude', sid, 1), key);
  assert.equal(orch.useSession(1, 'claude', sid), false);
  await orch.stopTask(key, 'c1');
  assert.deepEqual([orch.busyRooms(), orch.claudeLive.holdsWork(sid)], [[], false]);
});

live('되풀이만 남았으면 물은 뒤 멈추고 이어 감: 물을 사람이 없거나 취소하면 되풀이가 그대로, 백그라운드 작업이 있으면 묻지 않음', {}, async ({ made, orch, talk }) => {
  const key = await talk();
  const sid = orch.claudeLive.get(key).sessionId;
  const asked = [];
  const ask = (ok) => async (n) => { asked.push(n); return ok; };
  await assert.rejects(orch.askRepeats(key), (e) => e.code === 'repeats_left' && e.params.n === 1);
  assert.equal(await orch.askRepeats(key, ask(false)), null);
  const stop = await orch.askRepeats(key, ask(true));
  assert.deepEqual([asked, orch.claudeLive.repeats(key), made[0].closed], [[1, 1], 1, false], '묻기만 하고 아직 멈추지 않음');
  stop();
  assert.deepEqual([orch.claudeLive.repeats(key), orch.claudeLive.holdsWork(sid), orch.useSession(1, 'claude', sid)], [0, false, true]);
  assert.equal(typeof await orch.askRepeats(key, ask(false)), 'function', '남은 것이 없으면 묻지 않음');
  orch.claudeLive.repeats = () => 1;
  orch.claudeLive.tasks = () => [{ id: 'b1' }];
  assert.equal(typeof await orch.askRepeats(key, ask(false)), 'function');
  assert.equal(asked.length, 2);
});

live('여러 작업을 함께 보관하면 남은 되풀이를 더한 수로 한 번만 묻고, 취소하면 그대로, 계속하면 꺼내서 이어도 멈춘 채임', { crons: [LOOP, B] }, async ({ made, orch, talk, store, say }) => {
  const keys = [await talk(), await talk(), await talk()];
  await orch.stopTask(keys[2], 'c1');
  await orch.stopTask(keys[2], 'b1');
  const asked = [];
  const ask = (ok) => async (n) => { asked.push(n); return ok; };
  await assert.rejects(orch.solo.manage('archive', keys), { code: 'repeats_left' });
  assert.equal((await orch.solo.manage('archive', keys, { confirmRepeats: ask(false) })).cancelled, true);
  assert.deepEqual([asked, keys.map((k) => orch.claudeLive.repeats(k))], [[4], [2, 2, 0]]);
  const sid = orch.claudeLive.get(keys[0]).sessionId;
  assert.equal((await orch.solo.manage('archive', keys, { confirmRepeats: ask(true) })).ok, 3);
  assert.deepEqual([asked, made.map((q) => q.closed), store.isArchived('claude', sid)], [[4, 4], [true, true, true], true]);
  await orch.solo.manage('unarchive', [keys[0]]);
  await say(keys[0], '이어서');
  assert.deepEqual([made.at(-1).options.resume, left(orch, keys[0])], [sid, []]);
});

live('삭제는 있던 확인 창에 멈추는 되풀이 수를 함께 말하고 따로 묻지 않음', { crons: [LOOP, B] }, async ({ orch, talk }) => {
  const keys = [await talk(), await talk()];
  const said = [];
  orch.solo.confirm = async ({ message }) => { said.push(message); return { ok: false }; };
  assert.equal((await orch.solo.manage('delete', keys)).cancelled, true);
  assert.deepEqual(said, ['작업 2개를 삭제할까요? 되돌릴 수 없어요. 되풀이 4개가 멈춰요.']);
  assert.deepEqual(keys.map((k) => orch.claudeLive.repeats(k)), [2, 2]);
});

live('옮겨 오는 작업과 채널이 쓰던 작업의 되풀이를 더해 한 번 묻고, 마지막 확인에서 막히면 되풀이는 그대로', { crons: [LOOP, B] }, async ({ orch, talk }) => {
  await orch.chat(1, '반복해 줘');
  const key = await talk();
  const sid = orch.claudeLive.get(key).sessionId;
  const asked = [];
  const stopRepeats = await orch.askAllRepeats([key, 1], async (n) => { asked.push(n); return true; });
  orch.useSession(key, 'claude', sid);
  assert.throws(() => orch.adoptSession(1, { ai: 'claude', sessionId: sid, stopRepeats }));
  assert.deepEqual([asked, orch.claudeLive.repeats(key), orch.claudeLive.repeats(1)], [[4], 2, 2]);
  orch.releaseSession(key, 'claude', sid);
  orch.adoptSession(1, { ai: 'claude', sessionId: sid, stopRepeats });
  assert.deepEqual([orch.claudeLive.openScopes(), orch.store.room(1).claudeSessionId], [[], sid]);
});

live('흐름 작업은 되풀이가 남은 세션을 말없이 닫지 않고, 멈춘 뒤에는 같은 대화를 한 번 실행으로 이어 감(그 안에서 예약이 울려도 막음)', {}, async ({ made, orch }) => {
  await orch.chat(1, '반복해 줘');
  const work = () => orch.runAi(1, '일해 줘', { mode: 'chat', work: true });
  await assert.rejects(work(), /되풀이 1개가 남아 있어요/);
  assert.deepEqual([made.length, made[0].closed, orch.claudeLive.repeats(1)], [1, false, 1]);
  (await orch.askRepeats(1, async () => true))();
  await work();
  assert.deepEqual([made.length, made[0].closed], [2, true]);
  const hook = made[1].options.hooks.UserPromptSubmit[0].hooks[0];
  const says = async (source) => (await hook({ prompt: '아무 말', source })).decision;
  assert.deepEqual([await says('loop_wakeup'), await says('schedule_wakeup'), await says('sdk'), await says(undefined)], ['block', 'block', undefined, undefined]);
});

const CARS = [{ id: 'a1', schedule: '*/5 * * * *', recurring: true, prompt: '"차"라고만 답해 줘' }, { id: 'a2', schedule: '*/5 * * * *', recurring: true, prompt: '"카"라고만 답해 줘' }, { id: 'a3', schedule: '*/10 * * * *', recurring: true, prompt: '"타"라고만 답해 줘' }];
live('멈춘 되풀이 여럿이 겹쳐 한 말로 이어 와도 막음. 남은 것과 함께 오면 남은 것은 돌고, 멈춘 글은 따르지 말라고 알림', { crons: CARS }, async ({ made, state, orch, talk }) => {
  const key = await talk();
  await orch.stopTask(key, 'a1');
  await orch.stopTask(key, 'a2');
  assert.equal(await made[0].fire({ cron: [CARS[0], CARS[1]] }), 'blocked');
  assert.equal(await made[0].fire({ cron: [CARS[1], CARS[2], CARS[0]] }), 'ran');
  assert.ok(made[0].told.includes('"차"') && made[0].told.includes('"카"') && !made[0].told.includes('"타"'), made[0].told);
  assert.equal(await made[0].fire({ cron: state.crons[2] }), 'ran');
  assert.equal(made[0].told, '');
});

const LINES = { id: 'm1', schedule: '*/5 * * * *', recurring: true, prompt: '배포를 확인해\n\n실패했으면 까닭을 적어' };
live('여러 줄짜리 되풀이의 글도 하나로 봄: 그 가운데 한 줄과 같은 되풀이를 멈춰도 돎', { crons: [LINES, LOOP] }, async ({ made, orch, talk }) => {
  const key = await talk();
  await orch.stopTask(key, 'c1');
  assert.deepEqual([await made[0].fire({ cron: LINES }), made[0].told], ['ran', '']);
  assert.deepEqual([await made[0].fire({ cron: [LOOP, LINES] }), made[0].told.includes('실패했으면')], ['ran', false]);
  await orch.stopTask(key, 'm1');
  assert.equal(await made[0].fire({ cron: [LINES, LOOP] }), 'blocked');
});

live('같은 글의 되풀이 둘 가운데 하나만 멈추면 겹쳐 울려도 남은 것이 돌고, 둘 다 멈추면 막음', { crons: [LOOP, { ...LOOP, id: 'c2' }] }, async ({ made, orch, talk }) => {
  let now = new Date(2026, 11, 24, 10, 2).getTime();
  orch.claudeLive.now = () => now;
  const key = await talk();
  await orch.stopTask(key, 'c1');
  now += 4 * 60e3;
  assert.equal(await made[0].fire({ cron: [LOOP, LOOP] }), 'ran');
  await orch.stopTask(key, 'c2');
  now += 5 * 60e3;
  assert.notEqual(await made[0].fire({ cron: [LOOP, LOOP] }), 'ran');
});

live('멈춘 되풀이와 같은 글을 사람이 직접 보내면 막지 않음(도는 차례에 끼워 넣은 것도)', { crons: [LOOP, B] }, async (s) => {
  const key = await s.talk();
  await s.orch.stopTask(key, 'c1');
  await s.say(key, LOOP.prompt);
  assert.equal(s.made[0].blocked, false);
  s.state.hold = true;
  s.say(key, '계속해').catch(() => {});
  for (let i = 0; i < 100 && s.made[0].prompts < 3; i += 1) await tick();
  await s.orch.solo.steer(key, LOOP.prompt);
  await until(() => s.made[0].prompts > 3, '끼워 넣은 말이 닿음');
  await tick(); // 훅이 막을지 답할 틈
  assert.deepEqual([s.made[0].prompts, s.made[0].blocked], [4, false]);
  assert.equal(await s.made[0].fire({ cron: LOOP }), 'blocked', '그 뒤에 멈춘 예약이 울리면 막음');
});

live('끼워 넣은 말이 훅에 오지 않고 그 차례 안에서 읽혀도, 같은 글의 멈춘 되풀이는 그 뒤에도 막음', { crons: [LOOP, B] }, async ({ made, state, orch, talk, say }) => {
  const key = await talk();
  await orch.stopTask(key, 'c1');
  state.hold = true;
  const turn = say(key, '하나 해 줘');
  await until(() => made[0].prompts > 1, '차례가 시작됨');
  await tick(); // 훅이 막을지 답할 틈
  const [q] = made, host = orch.claudeLive.get(key);
  const push = host.chan.push;
  let folded;
  host.chan.push = (m) => { folded = m.uuid; return true; }; // Claude Code 가 도는 차례에 접어 넣음(UserPromptSubmit 이 오지 않음)
  assert.equal((await orch.solo.steer(key, LOOP.prompt)).ok, true);
  host.chan.push = push;
  await q.hook('Stop', { session_crons: state.crons });
  q.emit({ type: 'result', subtype: 'success', result: '둘 다 했어요', queued_turn_count: 0, user_message_uuids: [q.last, folded] });
  await turn;
  state.hold = false;
  assert.equal(await q.fire({ cron: LOOP }), 'blocked');
  assert.equal(await q.fire({ cron: B }), 'ran', '남은 되풀이는 그대로');
});

live('내 말 둘이 한 말로 이어 와도 내 말로 봄(둘 다 멈춘 되풀이의 글과 같아도)', { crons: [LOOP, B] }, async ({ orch, talk }) => {
  const key = await talk();
  await orch.stopTask(key, 'c1');
  const host = orch.claudeLive.get(key);
  for (const text of [LOOP.prompt, LOOP.prompt]) host.sent = [...host.sent, text];
  assert.equal(host.promptBlock({ prompt: `${LOOP.prompt}\n${LOOP.prompt}` }), false);
  assert.deepEqual(host.sent, []);
  assert.equal(host.promptBlock({ prompt: LOOP.prompt }), true, '그 뒤에 온 같은 글은 되풀이');
});

live('훅이 출처를 알려 주지 않아도 되풀이가 울려 온 답은 되풀이로 남음', {}, async ({ made, orch, talk }) => {
  const key = await talk();
  assert.equal(await made[0].fire(), 'ran');
  const rows = () => orch.solo.logs.readLog(key).filter((e) => e.type === 'ai' && e.auto);
  for (let i = 0; i < 100 && !rows().length; i += 1) await tick();
  assert.deepEqual(rows().map((e) => [e.text, e.autoBy, e.autoTask]), [['확인했어요', 'repeat', undefined]]);
});

test('이어 온 예약의 글 나누기: 아는 글만으로 되어 있을 때만. 잘려서 온 긴 글은 뒤를 모르는 채로 맞춤', () => {
  const c = (prompt) => ({ prompt });
  assert.deepEqual(firedTexts('가\n나', [c('가'), c('나')]), ['가', '나']);
  assert.deepEqual(firedTexts(' 가 \n\n나\n', [c('나'), c('가')]), ['가', '나']);
  assert.deepEqual(firedTexts('가\n나', [c('가\n나'), c('나')]), ['가\n나']);
  assert.equal(firedTexts('가\n다', [c('가'), c('나')]), null);
  assert.equal(firedTexts('가나', [c('가'), c('나')]), null);
  assert.equal(firedTexts('', [c('가')]), null);
  const long = c('긴 글의 앞부분… [+20 chars]');
  assert.deepEqual(firedTexts('긴 글의 앞부분 뒤\n둘째 줄\n나', [long, c('나')]), ['긴 글의 앞부분 뒤\n둘째 줄', '나']);
  assert.deepEqual(firedTexts('긴 글의 앞부분 뒤\n둘째 줄', [long]), ['긴 글의 앞부분 뒤\n둘째 줄']);
  assert.equal(firedTexts(`${'가\n'.repeat(3000)}나`, [c('가')]), null, '많이 이어져도 멈추지 않음');
});

test('한 번 실행: 계획 카드에서 고른 방식의 답이 없던 뒤, 다음 카드에서 고른 더 좁은 방식을 받아 주지 않으면 끊음. 넓어진 적이 없으면 끊지 않음', async () => {
  for (const first of ['late', 'no']) {
    const sdk = fakeLoop();
    const restore = setClaudeDepsForTest({ query: sdk.query, locate: async () => '/fake/claude', userMode: () => '', chrome: () => false, summariesUnset: () => false, modeMs: 20 });
    try {
      sdk.state.hold = true;
      let answer = 'plan-acceptEdits', up = false;
      const go = runClaude({ mode: 'chat', cwd: '/tmp', prompt: '할 일', system: '', aiOptions: { permission: 'plan' }, askApproval: async () => answer, onSteer: () => { up = true; } });
      go.catch(() => {});
      for (let i = 0; i < 100 && !(up && sdk.made[0]?.prompts); i += 1) await tick();
      const q = sdk.made[0];
      q.options.abortController.signal.addEventListener('abort', () => q.close());
      q.setPermissionMode = async (m) => { q.asked.push(m); if (m === 'default' || first === 'no') throw new Error('refused'); await tick(40); q.mode = m; };
      const card = (id) => q.options.canUseTool('ExitPlanMode', { plan: '1' }, { signal: new AbortController().signal, toolUseID: id });
      await card('t1');
      await tick(60);
      answer = 'plan-default';
      await card('t2');
      assert.deepEqual([q.mode, q.closed], first === 'late' ? ['acceptEdits', true] : ['plan', false]);
      if (first === 'late') { await assert.rejects(go); continue; }
      await q.finish();
      await go;
    } finally { restore(); }
  }
});
