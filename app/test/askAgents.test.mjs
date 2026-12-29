// 보조 에이전트 안에서 물은 요청: 그 칸에서 승인 글에 닿고(agentDetail.js·askRows.js moveAsks), 다른 세션의 같은 번호와 섞이지 않아요(acp.mjs).
// ACP 에이전트는 도구 번호를 세션마다 따로 세서 부모와 보조 에이전트가 둘 다 call_1 을 쓸 수 있어요. 실제 AI 는 띄우지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { agentView, childParts } from '../src/lib/agentDetail.js';
import { joinAsks, moveAsks, toldAsks } from '../src/lib/askRows.js';
import { stepRows } from '../src/lib/turnProgress.js';
import { slimAgentLog, slimTurnParts } from '../electron/remoteAi.mjs';
import { AcpPool, updateTranslator } from '../electron/ai/acp.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { shownStatus } from '../electron/ai/denyText.mjs';

const agent = { id: 'g1', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '점검', input: '점검해 줘', output: '', status: 'done' };
const work = (id, x = {}) => ({ id, kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: `run ${id}`, input: `run ${id}`, output: 'OK', status: 'done', ...x });
const kid = (id, x = {}) => work(id, { parent: 'g1', sub: true, ...x });
const ask = (n, call, state = 'once', x = {}) => ({ id: `a${n}`, kind: 'approval', approvalId: n, tool: 'Bash', summary: `run ${call}`, state, expiresAt: null, call, ...x });
const told = (items) => items.map((p) => (p.kind === 'approval' ? p.id : [p.id, ...(p.asked || []).map((a) => a.id)].join('+')));
const view = (parts, log = null) => agentView({ log, hit: { part: parts.find((p) => p.group === 'agent'), parts }, ref: {} }).items;

test('대화의 조각으로 그린 칸: 승인·거절이 그 도구에 붙어 와요. 다른 도구의 승인은 섞이지 않아요', () => {
  const parts = [work('t0'), ask(9, 't0'), agent, kid('k1'), ask(1, 'k1', 'rule', { ruleLabel: 'npm test', undo: 'u1' }), kid('k2', { status: 'denied' }), ask(2, 'k2', 'deny')];
  assert.deepEqual(told(view(parts)), ['k1+a1', 'k2+a2']);
  assert.equal(view(parts)[0].asked[0].undo, 'u1');
  assert.deepEqual(stepRows(view(parts)).map((r) => r.name), ['run k1', '거절함 · run k2']);
  assert.deepEqual(childParts(parts, 'g1').map((p) => [p.parent, p.sub]), [[undefined, undefined], [undefined, undefined]]);
});

const items = (list) => ({ source: 'claude', items: list, state: 'done' });
test('기록에서 읽은 칸: 도구 번호로 옮겨 붙여요(번호 앞의 e0:, 고친 파일의 몇째)', () => {
  const diff = (id, x = {}) => ({ id, kind: 'diff', file: 'a.js', path: '/w/a.js', added: 1, removed: 0, diff: '+a', status: 'done', ...x });
  const parts = [agent, kid('k1'), ask(1, 'k1'), diff('f1', { parent: 'g1', sub: true }), ask(2, 'f1')];
  const log = items([{ id: 'e0:x', kind: 'text', text: '볼게요' }, work('e0:k1'), diff('e12:f1'), work('e3:k9')]);
  assert.deepEqual(told(view(parts, log)), ['e0:x', 'e0:k1+a1', 'e12:f1+a2', 'e3:k9']);
  const plain = [agent, kid('k1')], bare = items([work('e0:k1')]);
  assert.equal(view(plain, bare)[0], bare.items[0], '승인이 없으면 읽은 조각 그대로');
});
test('Codex: 대화 쪽 번호 앞에만 그 에이전트 칸의 번호가 붙어요', () => {
  const parts = [{ ...agent, id: 'sub/start' }, kid('sub/start/i1', { parent: 'sub/start' }), ask(1, 'sub/start/i1')];
  assert.deepEqual(told(view(parts, items([work('i1'), work('i2')]))), ['i1+a1', 'i2']);
});
test('기록의 앞부분이 잘려 그 도구가 없으면 승인 줄이 맨 앞에 남아 되돌리기에 닿아요. 잘리지 않았으면 만들지 않아요', () => {
  const parts = [agent, kid('k1'), kid('k2'), ask(1, 'k1', 'once', { undo: 'u1' }), ask(2, 'k2')];
  assert.deepEqual(told(view(parts, { ...items([work('e4:k2')]), more: true })), ['a1', 'e4:k2+a2']);
  assert.deepEqual(told(view(parts, items([work('e4:k2')]))), ['e4:k2+a2']);
});
test('옮길 때: 돌았거나 멈춘 일에는 거절을 붙이지 않고, 이미 붙어 있으면 그대로 둬요', () => {
  const kids = joinAsks([kid('k1', { status: 'denied' }), ask(1, 'k1', 'once'), ask(2, 'k1', 'deny')]);
  const to = (x) => moveAsks([work('e0:k1', x)], kids)[0];
  for (const x of [{ status: 'done' }, { status: 'error', exit: 126 }, { status: 'stopped' }]) { assert.deepEqual(to(x).asked.map((a) => a.id), ['a1'], JSON.stringify(x)); assert.equal(to(x).status, x.status); }
  assert.equal(to({ status: 'error' }).status, 'denied');
  const only = moveAsks([work('e0:k1')], joinAsks([kid('k1', { status: 'denied' }), ask(2, 'k1', 'deny')]))[0];
  assert.equal(only.asked, undefined, '붙일 것이 없으면 조각 그대로');
  const own = work('k1', { asked: [ask(7, 'k1')] });
  assert.equal(moveAsks([own], kids)[0], own);
});
test('기록에서 읽은 칸: 자동 검토가 막은 일은 기록에 거절로만 남아도 막힘이에요. 돌았거나 사람이 거절한 일에는 옮기지 않아요(Mac·폰)', () => {
  const kids = [kid('g1/c1', { status: 'denied', output: '', blocked: 'review' }), kid('g1/c2', { status: 'denied', output: '' }), ask(1, 'g1/c2', 'deny'), kid('g1/m3', { tool: 'mcp', group: 'mcp', status: 'error', output: '', blocked: 'review' })];
  const log = (x = {}) => items([work('e0:c1', { status: 'denied', output: '', ...x }), work('e0:c2', { status: 'denied', output: '' }), work('e0:m3', { tool: 'mcp', group: 'mcp', status: 'error', output: '' }), work('e0:c4', { status: 'denied', output: '' })]);
  const want = ['blocked', 'denied', 'blocked', 'denied'];
  const seen = view([agent, ...kids], log());
  assert.deepEqual(seen.map(shownStatus), want);
  assert.deepEqual(stepRows(seen).map((r) => r.name.split(' · ')[0]), ['막힘', '거절함', '막힘', '거절함']);
  for (const x of [{ status: 'done' }, { status: 'stopped' }, { status: 'error', exit: 1 }]) assert.equal(shownStatus(view([agent, ...kids], log(x))[0]), x.status, JSON.stringify(x));
  const { parts } = slimTurnParts({ type: 'ai', text: '끝', parts: [agent, ...kids] });
  assert.deepEqual(view(parts, slimAgentLog(log())).map(shownStatus), want, '폰');
  const same = log();
  assert.equal(view([agent, ...kids], same)[0], view([agent, ...kids], same)[0], '바뀐 것이 없으면 같은 객체(다시 그리지 않아요)');
});
test('폰: 대화 기록의 번호는 p1… 이지만 원래 번호(ref)로 보조 에이전트의 기록과 이어져요', () => {
  const read = kid('toolu_9', { tool: 'Read', group: 'read', target: '/etc/hosts', input: '' });
  const { parts } = slimTurnParts({ type: 'ai', text: '끝', parts: [agent, kid('k1'), ask(1, 'k1'), read, ask(2, 'toolu_9'), kid('k3', { tool: 'Read', group: 'read' })] });
  assert.deepEqual(parts.map((p) => p.ref), ['g1', 'k1', undefined, 'toolu_9', undefined, undefined], '명령·보조 에이전트와 승인한 도구만');
  assert.deepEqual(told(view(parts)), ['p2+p3', 'p4+p5', 'p6']);
  const log = slimAgentLog(items([work('e0:k1'), { ...read, id: 'e0:toolu_9', parent: undefined }]));
  const seen = view(parts, log);
  assert.deepEqual(seen.map((p) => toldAsks(p).length), [1, 1], JSON.stringify(seen));
});

// ---- ACP: 도구 번호는 세션마다 따로
const LS = { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'ls', kind: 'execute', status: 'completed', rawInput: { command: 'ls' } };
const RM = { ...LS, title: 'rm -rf dist', status: 'pending', rawInput: { command: 'rm -rf dist' } };
const KID = { sessionUpdate: 'subagent_update', sessionId: 'kid', title: '점검', state: { state: 'running' } };
const made = (...ups) => { const feed = liveFeed(), route = updateTranslator(feed, { cwd: '/w' }); for (const u of ups) route(u); return { feed, route, rows: () => feed.parts().filter((p) => p.group !== 'agent').map((p) => [p.target, p.status]) }; };

test('ACP 번역기: 같은 번호라도 물은 세션의 도구에서만 찾고, 승인은 그 세션의 줄에 붙어요', () => {
  const { feed, route, rows } = made(LS, KID);
  assert.equal(route.known('call_1', 'kid'), null, '아직 도구 알림이 없으면 부모의 명령으로 채우지 않아요');
  const early = route.partOf('call_1', 'kid');
  route.child('kid', RM);
  assert.equal(route.known('call_1', 'kid').title, 'rm -rf dist');
  assert.equal(route.known('call_1').title, 'ls');
  const call = route.partOf('call_1', 'kid');
  assert.equal(early, call, '도구 알림이 뒤에 와도 올 자리를 알아요');
  assert.deepEqual(joinAsks([...feed.parts(), ask(1, call)]).filter((p) => p.asked).map((p) => p.target), ['rm -rf dist']);
  assert.deepEqual([route.partOf('call_1'), route.partOf('call_1', '모르는 세션'), route.known('call_1', '모르는 세션')], ['call_1', '', null]);
  route.deny('call_1', { kind: 'execute', title: 'rm -rf dist' }, 'kid');
  route.child('kid', { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'failed' });
  assert.deepEqual(rows(), [['ls', 'done'], ['rm -rf dist', 'denied']]);
  assert.equal(route.denied().length, 1, '차례의 거절로도 세요');
});
test('ACP 번역기: 보조 에이전트가 부모와 같은 번호를 쓰기 전에 부모의 것을 거절해도 보조의 것은 그대로', () => {
  const { route, rows } = made({ ...LS, status: 'pending' }, KID);
  route.child('kid', RM);
  route.deny('call_1', { kind: 'execute', title: 'ls' });
  route({ sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'failed' });
  route.child('kid', { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed' });
  assert.deepEqual(rows(), [['ls', 'denied'], ['rm -rf dist', 'done']]);
});

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
async function live(steps, answer = 'once', x = {}) {
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_STEPS: JSON.stringify(steps) }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  const asked = [];
  try { return { asked, parts: (await pool.run({ agent: 'cursor', cwd: process.cwd(), prompt: '해 줘', scope: 'kids', ...x, askApproval: async (q) => { asked.push(q); return answer; } })).parts }; } finally { pool.closeAll(); }
}
const inKid = (u) => ({ __sid: 'kid', ...u });
const BARE = { __ask: { toolCallId: 'call_1' } }; // 이름만 보내는 에이전트: 빠진 칸을 앱이 앞선 알림에서 채워요
test('ACP 실제 길: 보조 에이전트가 이름 없이 물어도 승인 카드에 부모의 명령이 보이지 않아요', async () => {
  const { asked, parts } = await live([LS, KID, inKid(BARE), inKid(RM), inKid(BARE), inKid({ sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'failed' })], 'deny');
  assert.equal(asked.length, 2);
  assert.doesNotMatch(JSON.stringify(asked.map(({ signal, ...q }) => q)), /"ls"|\bls\b/, '다른 세션의 명령');
  assert.match(JSON.stringify(asked[1]), /rm -rf dist/, '알림이 온 뒤에는 제 명령');
  const row = parts.find((p) => p.target === 'rm -rf dist');
  assert.ok(row?.parent, JSON.stringify(parts));
  assert.deepEqual(asked.map((q) => q.call), [row.id, row.id]);
  assert.deepEqual([row.status, parts.find((p) => p.target === 'ls').status], ['denied', 'done'], '거절은 물은 쪽에만');
});
test('ACP 실제 길: 부모의 도구가 아직 도는 때 보조 에이전트의 같은 번호를 거절해도, 부모의 실패는 실패예요', async () => {
  const fail = { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'failed' };
  const { parts } = await live([{ ...LS, status: 'in_progress' }, KID, inKid(RM), inKid(BARE), inKid(fail), fail], 'deny');
  assert.deepEqual(['ls', 'rm -rf dist'].map((x) => parts.find((p) => p.target === x).status), ['error', 'denied']);
});
test('ACP 실제 길: 알리지 않은 세션이 물으면 부모의 명령도 번호도 쓰지 않아요', async () => {
  const { asked } = await live([LS, { __sid: 'nobody', ...BARE }], 'deny');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].call, undefined);
  assert.doesNotMatch(JSON.stringify({ ...asked[0], signal: null }), /\bls\b/);
});

// ---- 이 세션의 이름으로 온, 번호뿐인 요청(보조 에이전트의 도구를 묻는 에이전트)
const seenIn = (q) => JSON.stringify({ ...q, signal: null });
const end = (toolCallId, status = 'failed') => ({ sessionUpdate: 'tool_call_update', toolCallId, status });
test('ACP: 이 세션에 없는 번호가 보조 에이전트 하나에만 있으면 그 명령으로 카드를 채우고, 거절도 그 줄에 붙어요', async () => {
  const { asked, parts } = await live([KID, inKid(RM), BARE, inKid(end('call_1'))], 'deny');
  const row = parts.find((p) => p.target === 'rm -rf dist');
  assert.match(asked[0].parts.command, /^rm -rf dist$/);
  assert.deepEqual([asked[0].call, row.status, asked[0].noRemember], [row.id, 'denied', true], '짐작한 것이라 이번만 물어요');
});
test('ACP: 누구의 것인지 모르면 비워 둬요(둘 이상, 이미 끝난 일, 끝난 보조 에이전트, 적힌 것이 다른 일)', async () => {
  const two = { ...KID, sessionId: 'kid2' };
  const cases = {
    '둘 이상': [KID, two, inKid(RM), { __sid: 'kid2', ...RM, title: 'rm -rf src', rawInput: { command: 'rm -rf src' } }, BARE],
    '하나는 이미 끝남': [KID, two, inKid(RM), { __sid: 'kid2', ...LS }, BARE],
    '이미 끝난 일': [KID, inKid({ ...RM, status: 'completed' }), BARE],
    '끝난 보조 에이전트': [KID, inKid(RM), { ...KID, state: { state: 'idle' } }, BARE],
    '적힌 것이 다름': [KID, inKid(RM), { __ask: { toolCallId: 'call_1', title: 'make', kind: 'execute' } }],
  };
  for (const [name, steps] of Object.entries(cases)) {
    const { asked } = await live(steps, 'deny');
    assert.equal(asked.length, 1, name);
    assert.doesNotMatch(seenIn(asked[0]), /rm -rf|\bls\b/, name);
    assert.equal(asked[0].call, 'call_1', name);
  }
  const { asked } = await live([LS, KID, inKid(RM), BARE], 'deny');
  assert.match(seenIn(asked[0]), /\bls\b/, '이 세션에 있으면 이 세션의 것');
  assert.doesNotMatch(seenIn(asked[0]), /rm -rf/);
});
test('ACP: 번호로 짐작한 내용으로는 저절로 허용하지 않아요(편집 자동 수락, 읽기만, 같은 요청 기억)', async () => {
  const read = { ...RM, title: 'Read a.txt', kind: 'read', rawInput: { path: 'a.txt' }, locations: [{ path: `${process.cwd()}/a.txt` }] };
  const own = await live([KID, inKid(read), inKid(BARE)], 'deny', { approval: 'acceptEdits' });
  assert.equal(own.asked.length, 0, '제 이름으로 물으면 승인 방식대로');
  const auto = await live([KID, inKid(read), BARE], 'deny', { approval: 'acceptEdits' });
  assert.equal(auto.asked.length, 1);
  assert.match(seenIn(auto.asked[0]), /a\.txt/);
  const only = await live([KID, inKid(read), BARE, inKid(end('call_1'))], 'once', { approval: 'readOnly' });
  assert.deepEqual([only.asked.length, only.parts.find((p) => p.parent).status], [0, 'denied'], '묻지 않는 실행은 거절');
  const again = await live([KID, inKid(RM), inKid(BARE), inKid(end('call_1', 'completed')), inKid({ ...RM, toolCallId: 'call_2' }), { __ask: { toolCallId: 'call_2' } }], 'room');
  assert.equal(again.asked.length, 2, '같은 명령을 기억해 둔 때에도 물어요');
  const env = { ...read, title: 'Read .env', rawInput: { path: '.env' }, locations: [{ path: `${process.cwd()}/.env` }] };
  assert.equal((await live([KID, inKid(env), BARE], 'deny', { approval: 'bypassPermissions' })).asked.length, 1, '비밀 파일은 모두 허용에서도 물어요');
});
test('ACP 번역기: 짐작은 이 세션이 그 번호를 아는지에 섞이지 않아요(늦게 온 알림이 새 줄이 되지 않게)', () => {
  const { route } = made(KID);
  route.child('kid', RM);
  assert.deepEqual([route.kidAsking({ toolCallId: 'call_1' }), route.known('call_1'), route.partOf('call_1')], ['kid', null, '']);
  assert.deepEqual([route.kidAsking({ toolCallId: 'x' }), route.kidAsking({}), route.kidAsking(null)], ['', '', '']);
});
