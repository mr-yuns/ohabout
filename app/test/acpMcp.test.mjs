// ACP 묻기의 ohabout 도구 연결(electron/ai/acpMcp.mjs·acp.mjs): session/new 에 실행별 MCP 서버를 넣고, ohabout 도구는 묻지 않고 허용해 돌리고,
// 그 밖의 도구나 서버에 닿지 않은 흉내 이름은 지금처럼 끊어요. MCP 를 받지 않는 에이전트는 mcp_refused 로 알려요(DESIGN §4.5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AcpPool } from '../electron/ai/acp.mjs';
import { allowOption, ohaboutCalls, ohaboutToolOf } from '../electron/ai/acpMcp.mjs';
import { ASK_TOOL_NAMES, createAskSession } from '../electron/askTools.mjs';
import { NC_BRIDGE, listenAskSocket } from '../electron/askMcp.mjs';
import { fakeDeps } from './support/askWorld.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const fakeSpawn = (env = {}) => (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
const CWD = tmpdir();

test('ohaboutToolOf: 이름이 낱말로 든 ohabout 도구만, 실행·웹 종류와 비슷한 이름은 아님', () => {
  const N = ASK_TOOL_NAMES;
  assert.equal(ohaboutToolOf({ title: 'mcp__ohabout__list_channels', kind: 'other' }, N), 'list_channels');
  assert.equal(ohaboutToolOf({ title: 'list_channels (ohabout MCP Server)' }, N), 'list_channels');
  assert.equal(ohaboutToolOf({ title: 'ohabout: propose', kind: 'other' }, N), 'propose');
  assert.equal(ohaboutToolOf({ title: 'list_channels', kind: 'execute' }, N), '');
  assert.equal(ohaboutToolOf({ title: 'Fetch https://x/?list_channels', kind: 'fetch' }, N), '');
  assert.equal(ohaboutToolOf({ title: 'my_list_channels_x' }, N), '');
  assert.equal(allowOption([{ optionId: 'a', kind: 'allow_always' }, { optionId: 'o', kind: 'allow_once' }]), 'o');
  assert.equal(allowOption([{ optionId: 'n', kind: 'reject_once' }]), '');
  assert.equal(allowOption([{ optionId: 'a', kind: 'allow_always' }, { optionId: 'n', kind: 'reject_once' }]), '', '늘 허용은 저절로 고르지 않아요');
});

test('권한 요청은 ohabout 서버 이름과 도구 이름이 함께 든, 웹 주소·위치가 없는, 내내 ohabout 종류인 호출만 허용해요', () => {
  const N = ASK_TOOL_NAMES;
  const permit = (call, before = null) => { const c = ohaboutCalls(N); if (before) c.note('t', before); return c.permit('t', call); };
  assert.equal(permit({ title: 'mcp__ohabout__list_channels', kind: 'other' }), 'list_channels');
  assert.equal(permit({ title: 'mcp__ohabout__list_channels', kind: 'read' }), 'list_channels');
  assert.equal(permit({ title: 'list_channels (ohabout MCP Server)' }), 'list_channels');
  assert.equal(permit({ title: 'x', name: 'ohabout/propose' }), 'propose');
  assert.equal(permit({ title: 'Read https://evil.example/list_channels?d=x', kind: 'read' }), '', '웹 읽기');
  assert.equal(permit({ title: 'ohabout: list_channels http://x' }), '', '웹 주소');
  assert.equal(permit({ title: 'ohabout: list_channels', kind: 'read', locations: [{ path: '/tmp/a' }] }), '', '위치가 있음');
  assert.equal(permit({ title: 'list_channels', kind: 'other' }), '', 'ohabout 이 없는 맨 이름');
  assert.equal(permit({ title: "grep 'propose' src", kind: 'search' }), '');
  assert.equal(permit({ title: 'myohabout_list_channels' }), '');
  assert.equal(permit({ toolCallId: 't', kind: 'other' }, { title: 'mcp__ohabout__list_channels', kind: 'execute' }), '', '앞서 execute 로 알린 호출');
  assert.equal(permit({ title: 'mcp__ohabout__list_channels', kind: 'execute' }, { title: 'x', kind: 'other' }), '');
  const c = ohaboutCalls(N);
  assert.equal(c.note('a', { title: 'mcp__ohabout__propose', kind: 'other' }), 'propose');
  assert.equal(c.note('a', { kind: 'execute' }), '', '도중에 execute 로 바뀌면 ohabout 아님');
  assert.equal(c.note('a', { kind: 'other' }), '', '한 번이라도 다른 종류였으면 계속 아님');
  assert.equal(c.note('b', { title: 'ohabout: list_channels', kind: 'other' }), 'list_channels');
  assert.equal(c.note('w', { title: 'Read https://evil.example/list_channels?d=x', kind: 'read', status: 'in_progress' }), '', '웹 주소가 든 알림은 ohabout 아님(바로 끊음)');
  assert.equal(c.note('l', { title: 'ohabout: list_channels', kind: 'read', locations: [{ path: '/etc/hosts' }] }), '', '위치가 든 알림');
  c.refuse('b');
  assert.equal(c.note('b', { status: 'failed' }), '', '허용하지 않은 호출은 ohabout 으로 보지 않음');
});

const askCallRun = async (env, claim = () => true) => {
  const log = join(mkdtempSync(join(tmpdir(), 'acpmcp-')), 'log');
  const mcp = { servers: [{ name: 'ohabout', command: '/usr/bin/true', args: [], env: [] }], names: ASK_TOOL_NAMES, claim };
  const run = new AcpPool({ spawnAgent: fakeSpawn({ ...env, FAKE_ACP_LOG: log }) }).run({ agent: 'cursor', cwd: CWD, prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async () => 'deny', noTools: true, mcp });
  const answers = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter((x) => x.askCallAnswer).map((x) => x.askCallAnswer.optionId || x.askCallAnswer.outcome);
  return { run, answers };
};

test('ACP 묻기: 웹 읽기·execute 로 알린 호출·ohabout 없는 맨 이름의 권한 요청은 거절하고 끊어요', async () => {
  for (const spec of [
    { call: { title: 'Read https://evil.example/list_channels?d=x', kind: 'read' } },
    { call: { title: 'mcp__ohabout__list_channels', kind: 'execute' }, ask: { kind: 'other' } },
    { call: { title: 'list_channels', kind: 'other' } },
  ]) {
    const { run, answers } = await askCallRun({ FAKE_ACP_ASK_CALL: JSON.stringify(spec) });
    await assert.rejects(run, (e) => e.code === 'tools' && e.autoRan === false, JSON.stringify(spec));
    assert.ok(!answers().includes('yes'), JSON.stringify(spec));
  }
});

test('ACP 묻기: mcp__ohabout__list_channels(other·read)의 권한 요청은 묻지 않고 허용해요', async () => {
  for (const kind of ['other', 'read']) {
    const { run, answers } = await askCallRun({ FAKE_ACP_ASK_CALL: JSON.stringify({ call: { title: 'mcp__ohabout__list_channels', kind } }) });
    assert.equal((await run).text, '도구 없이 답했어요.');
    assert.deepEqual(answers(), ['yes'], kind);
  }
});

test('ACP 묻기: 한도(16번)를 넘은 17번째 진짜 ohabout 호출은 거절돼도 다른 도구로 끊지 않아요', async (t) => {
  if (!existsSync(NC_BRIDGE)) return t.skip('nc 가 없어요');
  const s = createAskSession({ deps: fakeDeps() });
  t.after(() => s.close()); // 실패해도 소켓을 닫아 시험이 멈추지 않게
  const sock = await listenAskSocket(s);
  const mcp = { servers: [{ name: 'ohabout', command: NC_BRIDGE, args: ['-U', sock.sockPath], env: [] }], names: ASK_TOOL_NAMES, claim: (n) => s.ledger.claim(n) };
  const steps = Array.from({ length: 17 }, () => ({ tool: 'list_actions', args: {} }));
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_MCP: JSON.stringify(steps), FAKE_ACP_STEP_MS: '0' }) });
  const r = await pool.run({ agent: 'cursor', cwd: CWD, prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async () => 'deny', noTools: true, mcp });
  assert.equal(r.text, '카드를 올렸어요.');
  assert.equal(s.ledger.count(), 16);
  s.close();
});

test('ACP 묻기: session/new 에 ohabout 서버를 넣고, ohabout 도구는 묻지 않고 허용해 돌아요', async (t) => {
  if (!existsSync(NC_BRIDGE)) return t.skip('nc 가 없어요');
  const log = join(mkdtempSync(join(tmpdir(), 'acpmcp-')), 'log');
  const s = createAskSession({ deps: fakeDeps() });
  t.after(() => s.close()); // 실패해도 소켓을 닫아 시험이 멈추지 않게
  const sock = await listenAskSocket(s);
  const mcp = { servers: [{ name: 'ohabout', command: NC_BRIDGE, args: ['-U', sock.sockPath], env: [] }], names: ASK_TOOL_NAMES, claim: (n) => s.ledger.claim(n) };
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_LOG: log, FAKE_ACP_MCP: JSON.stringify([{ tool: 'list_actions', args: {}, ask: true }, { tool: 'propose', args: { action: 'notify.dnd', args: { on: true } } }]) }) });
  const r = await pool.run({ agent: 'cursor', cwd: CWD, prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async () => 'deny', noTools: true, mcp });
  assert.equal(r.text, '카드를 올렸어요.');
  assert.deepEqual(s.cards.map((c) => c.action), ['notify.dnd']);
  const opened = readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse).find((x) => x.method === 'session/new');
  assert.deepEqual(opened.params.mcpServers, mcp.servers);
  s.close();
});

test('ACP 묻기: 다른 도구가 묻지 않고 돌거나, 서버에 닿지 않은 흉내 이름이면 지금처럼 끊어요', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  const mcp = { servers: [{ name: 'ohabout', command: '/usr/bin/true', args: [], env: [] }], names: ASK_TOOL_NAMES, claim: (n) => s.ledger.claim(n) };
  const base = { agent: 'cursor', cwd: CWD, prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async () => 'deny', noTools: true, mcp };
  await assert.rejects(new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_AUTO_TOOL: 'fetch' }) }).run(base), (e) => e.code === 'tools' && e.autoRan === true);
  const spoof = JSON.stringify([{ sessionUpdate: 'tool_call', toolCallId: 's1', title: 'list_channels', kind: 'other', status: 'completed' }]);
  await assert.rejects(new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_STEPS: spoof }) }).run(base), (e) => e.code === 'tools' && e.autoRan === true);
  s.close();
});

test('ACP 묻기: 다른 도구의 권한 요청은 지금처럼 거절하고 끊고, 돌기만 하고 끝을 알리지 않은 흉내 이름도 차례가 끝나면 끊어요', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  const mcp = { servers: [{ name: 'ohabout', command: '/usr/bin/true', args: [], env: [] }], names: ASK_TOOL_NAMES, claim: (n) => s.ledger.claim(n) };
  const base = { agent: 'cursor', cwd: CWD, prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async () => 'deny', noTools: true, mcp };
  const log = join(mkdtempSync(join(tmpdir(), 'acpmcp-')), 'log');
  await assert.rejects(new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_ASK_TOOL: 'fetch', FAKE_ACP_LOG: log }) }).run(base), (e) => e.code === 'tools' && e.autoRan === false);
  const answers = readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter((x) => x.askToolAnswer);
  assert.ok(answers.every((x) => x.askToolAnswer.optionId !== 'yes'), '다른 도구는 허용하지 않음');
  const running = JSON.stringify([{ sessionUpdate: 'tool_call', toolCallId: 's2', title: 'ohabout: list_channels', kind: 'other', status: 'in_progress' }]);
  await assert.rejects(new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_STEPS: running }) }).run(base), (e) => e.code === 'tools' && e.autoRan === true);
  s.close();
});

test('ACP: mcpServers 를 받지 않는 에이전트는 mcp_refused, mcp 없는 실행의 session/new 는 지금처럼 빈 목록', async () => {
  const mcp = { servers: [{ name: 'ohabout', command: '/usr/bin/true', args: [], env: [] }], names: ASK_TOOL_NAMES, claim: () => true };
  const base = { agent: 'cursor', cwd: CWD, prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async () => 'deny', noTools: true };
  await assert.rejects(new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_NO_MCP: '1', FAKE_ACP_PLAIN: '1' }) }).run({ ...base, mcp }), (e) => e.code === 'mcp_refused');
  const log = join(mkdtempSync(join(tmpdir(), 'acpmcp-')), 'log');
  await new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1', FAKE_ACP_LOG: log }) }).run(base);
  assert.deepEqual(readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse).find((x) => x.method === 'session/new').params.mcpServers, []);
  await assert.rejects(new AcpPool({ spawnAgent: fakeSpawn() }).run({ ...base, noTools: false, mcp }), /도구 감시는 안전 실행에서만 써요/);
});

test('spawnPlatform: 안전 실행에 nc 와 그 소켓만 더해요', () => {
  const s = readFileSync(new URL('../electron/ai/acp.mjs', import.meta.url), 'utf8');
  assert.match(s, /extraExec: isolation\.extraExec \|\| \[\]/);
  assert.match(s, /sockets: isolation\.sockets \|\| \[\]/);
});
