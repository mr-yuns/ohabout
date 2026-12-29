// 답의 토큰·비용은 그 답의 값만(S2A-14): 공급자가 주는 값은 세션을 열어 둔 동안의 누적이라, 앞 차례까지의 값을 뺍니다. 모두 지어낸 자료입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ClaudeLive } from '../electron/ai/claudeLive.mjs';
import { runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { claudeMeter } from '../electron/ai/usageMeter.mjs';

const model = (input, output, cacheRead = 0, contextWindow = 200000) => ({ inputTokens: input, outputTokens: output, cacheReadInputTokens: cacheRead, cacheCreationInputTokens: 0, costUSD: 0, contextWindow });
const main = (input, output, cacheRead = 0) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0 });
const tokens = (u) => ({ input: u.input, output: u.output, cacheRead: u.cacheRead, cost: u.cost });
let sid = 0;

/** 정해 둔 result 를 차례로 답하는 가짜 Claude. runs: 프로세스마다 [차례마다 보낼 메시지 만들기(m)] */
function fake(...runs) {
  const made = [];
  const query = ({ prompt, options }) => {
    const turns = [...(runs[made.length] || [])];
    const out = [];
    let wake = null;
    let ended = false;
    const end = () => { ended = true; wake?.(); };
    const q = {
      async *[Symbol.asyncIterator]() { for (;;) { if (out.length) yield out.shift(); else if (ended) return; else await new Promise((r) => { wake = r; }); } },
      close: end, setModel: async () => {}, setPermissionMode: async () => {}, interrupt: async () => {},
    };
    const send = (m) => { for (const msg of [turns.shift()?.(m) || []].flat()) out.push(msg); wake?.(); };
    if (typeof prompt === 'string') { send({}); end(); } else (async () => { for await (const m of prompt) send(m); end(); })();
    made.push({ options, emit: (...list) => { out.push(...list); wake?.(); } });
    return q;
  };
  return { made, restore: setClaudeDepsForTest({ query, locate: async () => '/fake/claude', userMode: () => '' }) };
}
const answer = (id, modelUsage, cost, { usage = main(1, 1), more = {}, by = 'claude-main' } = {}) => (m) => [
  { type: 'assistant', session_id: id, message: { model: by, content: [{ type: 'text', text: '답' }], usage: main(10, 5) } },
  { type: 'result', subtype: 'success', result: '답', user_message_uuids: m.uuid ? [m.uuid] : [], queued_turn_count: 0, session_id: id, modelUsage, total_cost_usd: cost, usage, ...more },
];
function live(t, ...runs) {
  const sdk = fake(...runs);
  const pool = new ClaudeLive({ idleMs: 0 });
  t.after(() => { pool.closeAll('test'); sdk.restore(); });
  const run = (o = {}) => runClaude({ mode: 'chat', cwd: '/tmp', prompt: '안녕', system: '', live: pool, scope: 7, askApproval: async () => 'deny', ...o });
  return { ...sdk, pool, run };
}

test('열어 둔 세션: 답마다 그 답의 토큰·비용만(모델이 여럿이고 보조 에이전트가 있어도)', async (t) => {
  const id = `s${++sid}`;
  const { run } = live(t, [
    answer(id, { a: model(100, 20, 900) }, 0.01),
    answer(id, { a: model(130, 25, 1900), b: model(7, 3) }, 0.015),
    answer(id, { a: model(130, 25, 1900), b: model(17, 9) }, 0.016),
  ]);
  assert.deepEqual(tokens((await run()).usage), { input: 100, output: 20, cacheRead: 900, cost: 0.01 });
  assert.deepEqual(tokens((await run({ sessionId: id })).usage), { input: 37, output: 8, cacheRead: 1000, cost: 0.005 });
  assert.deepEqual(tokens((await run({ sessionId: id })).usage), { input: 10, output: 6, cacheRead: 0, cost: 0.001 });
});

test('세션을 닫았다 이어 열면 되살아난 앞 차례 값을 빼고, 0부터 다시 세는 판이면 그대로', async (t) => {
  for (const restored of [true, false]) {
    const id = `s${++sid}`;
    const { run, pool, made } = live(t, [answer(id, { a: model(100, 20) }, 0.01)], [answer(id, { a: restored ? model(140, 32) : model(40, 12) }, restored ? 0.014 : 0.004, { usage: main(40, 12) })]);
    await run();
    pool.closeAll('test');
    assert.deepEqual(tokens((await run({ sessionId: id })).usage), { input: 40, output: 12, cacheRead: 0, cost: 0.004 });
    assert.equal(made[1].options.resume, id);
  }
});

test('앱을 다시 켜 앞 차례 값을 모르는 채 이어 열면 이 차례의 토큰만 보이고, 비용은 지어내지 않는다', async (t) => {
  const id = `s${++sid}`;
  const { run } = live(t, [answer(id, { a: model(9000, 800) }, 1.5, { usage: main(40, 12) }), answer(id, { a: model(9050, 820) }, 1.52)]);
  assert.deepEqual(tokens((await run({ sessionId: id })).usage), { input: 40, output: 12, cacheRead: 0, cost: undefined });
  assert.deepEqual(tokens((await run({ sessionId: id })).usage), { input: 50, output: 20, cacheRead: 0, cost: 0.02 });
});

test('차례 사이의 결과·오류로 비어 온 값·대화 비우기에도 어긋나지 않는다', async (t) => {
  const id = `s${++sid}`;
  const { run, made } = live(t, [
    answer(id, { a: model(100, 20) }, 0.01),
    answer(id, { a: model(160, 45) }, 0.016),
    (m) => [{ type: 'conversation_reset', trigger: 'clear', session_id: id, new_conversation_id: 'n' }, ...answer(id, { a: model(500, 90) }, 0.05)(m)],
  ]);
  await run();
  // 스스로 시작한 차례가 쓴 값과, 죽으며 0 으로 온 값은 다음 답의 몫이 아니에요
  made[0].emit({ type: 'result', subtype: 'success', result: '', num_turns: 0, origin: { kind: 'task' }, session_id: id, modelUsage: { a: model(130, 30) }, total_cost_usd: 0.013 });
  made[0].emit({ type: 'result', subtype: 'success', result: '', num_turns: 0, origin: { kind: 'task' }, session_id: id, modelUsage: {}, total_cost_usd: 0 });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(tokens((await run({ sessionId: id })).usage), { input: 30, output: 15, cacheRead: 0, cost: 0.003 });
  assert.deepEqual(tokens((await run({ sessionId: id })).usage), { input: 500, output: 90, cacheRead: 0, cost: 0.05 });
});

test('요청마다 여는 실행도 이어 연 세션의 앞 차례 값을 빼고, 창 크기는 지금 쓰는 모델의 것', async (t) => {
  const id = `s${++sid}`;
  const big = { 'claude-old[1m]': model(100, 20, 0, 1000000) };
  const { restore } = fake([answer(id, big, 0.01, { by: 'claude-old' })], [answer(id, { ...big, 'claude-new': model(30, 6) }, 0.012, { by: 'claude-new', usage: main(30, 6) })]);
  t.after(restore);
  const run = (o) => runClaude({ mode: 'chat', cwd: '/tmp', prompt: '안녕', system: '', askApproval: async () => 'deny', ...o });
  assert.equal((await run({})).usage.window, 1000000);
  const { usage } = await run({ sessionId: id });
  assert.deepEqual(tokens(usage), { input: 30, output: 6, cacheRead: 0, cost: 0.002 });
  assert.equal(usage.window, 200000);
});

test('ACP 에이전트: usage_update 의 비용도 세션 누적이라 답마다 그 답의 비용만', async (t) => {
  const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
  const open = () => new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [FAKE], { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] }) });
  const at = (amount) => `사용량:${JSON.stringify({ sessionUpdate: 'usage_update', used: 10, size: 100, cost: { amount, currency: 'USD' } })}`;
  const pool = open();
  t.after(() => pool.closeAll());
  const ask = (amount, sessionId) => pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 'cost', prompt: at(amount), sessionId, askApproval: async () => 'deny' });
  const first = await ask(0.01);
  assert.deepEqual(first.usage, { used: 10, window: 100, cost: 0.01 });
  assert.equal((await ask(0.015, first.sessionId)).usage.cost, 0.005);
  pool.close('cost');
  assert.equal((await ask(0.018, first.sessionId)).usage.cost, 0.003, '닫았다 이어 열어도 앞 차례 값을 뺌');
  pool.close('cost');
  assert.equal((await ask(0.9, 'before-app-start')).usage.cost, undefined, '앞 차례 값을 모르면 비용을 말하지 않음');
});

test('ACP 에이전트: 멈추거나 오류로 끝난 차례의 비용은 이어 연 다음 답에 얹히지 않는다', async (t) => {
  const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
  let child = null;
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => (child = spawn(process.execPath, [FAKE], { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] })) });
  t.after(() => pool.closeAll());
  const at = (amount) => `사용량:${JSON.stringify({ sessionUpdate: 'usage_update', used: 10, size: 100, cost: { amount, currency: 'USD' } })}`;
  const ask = (prompt, sessionId, o = {}) => pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 'cut', prompt, sessionId, askApproval: async () => 'deny', ...o });
  const { sessionId } = await ask(at(0.01));
  let total = 0.01;
  for (const how of ['멈춤', '프로세스가 죽음']) {
    const spent = Math.round((total + 0.01) * 1000) / 1000;
    const stop = new AbortController();
    const cut = ask(`느리게 먼저 ${at(spent)}`, sessionId, { signal: stop.signal });
    cut.catch(() => {});
    const a = pool.map.get('cut').a;
    for (let i = 0; i < 250 && a.cost !== spent; i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.equal(a.cost, spent, '멈추기 전에 비용이 왔음');
    if (how === '멈춤') stop.abort(); else child.kill('SIGKILL');
    await assert.rejects(cut);
    pool.close('cut');
    total = Math.round((spent + 0.005) * 1000) / 1000;
    assert.equal((await ask(at(total), sessionId)).usage.cost, 0.005, how);
  }
});

test('멈춘 차례의 결과를 버려도 그 비용이 다음 답에 얹히지 않는다', () => {
  const m = claudeMeter('');
  const id = `s${++sid}`;
  const r = (input, output, cost) => ({ type: 'result', session_id: id, modelUsage: { a: { inputTokens: input, outputTokens: output } }, total_cost_usd: cost, usage: main(1, 1) });
  m.see(r(10, 5, 0.01)); // 보인 답
  m.see(r(30, 9, 0.02)); // 버린 답
  assert.deepEqual(m.see(r(35, 10, 0.021)), { input: 5, output: 1, cacheRead: 0, cacheWrite: 0, cost: 0.001 });
});
