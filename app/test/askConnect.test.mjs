// 묻기 연결: Claude(Task 7)·Codex(Task 8)가 앱 안 ohabout 도구만 쓰게 이어지는지 시험해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeOptions, judgeTool, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { codexThreadOptions, assertOnlyMcp, runCodex, codexDeps } from '../electron/ai/codex.mjs';
import { locate } from '../electron/ai/locate.mjs';
import { ASK_TOOL_NAMES } from '../electron/askTools.mjs';

// ── Claude 연결 ──
test('Claude 묻기(ask): ohabout 도구 11개만 허용, 내장 도구·내 설정·다른 MCP 없음, 기록 없음', () => {
  const mcp = { ohabout: { type: 'sdk', name: 'ohabout', instance: {} } };
  const o = claudeOptions({ mode: 'ask', cwd: '/tmp/e', system: 'S', mcp, noRecord: true });
  assert.deepEqual(o.tools, []);
  assert.deepEqual(o.allowedTools, ASK_TOOL_NAMES.map((n) => `mcp__ohabout__${n}`));
  assert.deepEqual(Object.keys(o.mcpServers), ['ohabout']);
  assert.equal(o.strictMcpConfig, true);
  assert.deepEqual(o.settingSources, []);
  assert.deepEqual(o.plugins, []);
  for (const n of ['Bash', 'WebFetch', 'Read', 'Task']) assert.ok(o.disallowedTools.includes(n), n);
  assert.equal(o.maxTurns, 18);
  assert.equal(o.persistSession, false);
  assert.equal(o.permissionMode, 'default');
  assert.equal(o.systemPrompt, 'S');
});

test('Claude 묻기 판단: mcp__ohabout__ 도구만 허용, 다른 MCP·내장 도구·없는 이름은 거절', () => {
  assert.equal(judgeTool('ask', { cwd: '/x', toolName: 'mcp__ohabout__propose', input: {} }).decision, 'allow');
  for (const n of ['mcp__other__propose', 'mcp__ohabout__delete_room', 'Bash', 'Read', 'WebFetch']) assert.equal(judgeTool('ask', { cwd: '/x', toolName: n, input: {} }).decision, 'deny', n);
});

test('요약(summary)은 그대로: mcp 를 줘도 MCP 서버를 붙이지 않아요', () => {
  const o = claudeOptions({ mode: 'summary', cwd: '/x', system: '', mcp: { ohabout: {} } });
  assert.deepEqual(o.mcpServers, {});
  assert.deepEqual(o.allowedTools, []);
});

test('runClaude(ask): 안전 실행 안에서 돌고 query 에 앱 안 서버가 실려요', async () => {
  let seen = null;
  const restore = setClaudeDepsForTest({ locate: async () => '/bin/claude', isolate: async () => ({ work: '/tmp/w', env: {}, wrap: (a) => ({ command: 'x', args: a }), cleanup: async () => {}, addGroup: () => {} }),
    query: ({ options }) => { seen = options; return (async function* () { yield { type: 'result', subtype: 'success', result: '답', is_error: false }; })(); } });
  try {
    await runClaude({ mode: 'ask', cwd: '/tmp/e', prompt: 'p', system: 's', isolation: {}, mcp: { ohabout: { type: 'sdk', name: 'ohabout', instance: {} } }, askApproval: async () => 'deny', noRecord: true });
  } finally { restore(); }
  assert.deepEqual(Object.keys(seen.mcpServers), ['ohabout']);
  assert.equal(seen.cwd, '/tmp/w');
});

// ── Codex 연결 ──
const SOCK = `/private/tmp/oha-Ab12Cd/${'b'.repeat(48)}.s`;
test('Codex 묻기: 요약 스레드에 ohabout MCP 하나만 붙이고 셸·파일·웹은 그대로 꺼요', () => {
  const o = codexThreadOptions({ mode: 'summary', cwd: '/x', system: 'S', askMcp: { sock: SOCK } });
  assert.deepEqual(o.config.mcp_servers.ohabout, { command: '/usr/bin/nc', args: ['-U', SOCK], startup_timeout_sec: 10, tool_timeout_sec: 30 });
  assert.equal(o.config.features.shell_tool, false);
  assert.equal(o.config.web_search, 'disabled');
  assert.equal(o.config.include_apply_patch_tool, false);
  assert.equal(o.config.sandbox_mode, 'read-only');
  assert.equal(o.approvalPolicy, 'never');
  assert.equal(o.ephemeral, true);
});

test('Codex: askMcp 없는 요약·질문 조사에는 ohabout 을 붙이지 않아요', () => {
  assert.equal(codexThreadOptions({ mode: 'summary', cwd: '/x', system: '' }).config.mcp_servers?.ohabout, undefined);
  assert.equal(codexThreadOptions({ mode: 'question', cwd: '/x', system: '', askMcp: { sock: SOCK } }).config.mcp_servers?.ohabout, undefined);
});

test('assertOnlyMcp: 허용한 것만 살아 있어야 하고, 살아 있는 허용 이름을 돌려줘요', async () => {
  const s = (data) => ({ request: async () => ({ data }) });
  assert.deepEqual(await assertOnlyMcp(s([{ name: 'ohabout', status: 'ready' }]), 't', null, ['ohabout']), ['ohabout']);
  assert.deepEqual(await assertOnlyMcp(s([{ name: 'ohabout', status: 'failed' }]), 't', null, ['ohabout']), []);
  await assert.rejects(assertOnlyMcp(s([{ name: 'github', status: 'ready' }]), 't', null, ['ohabout']), /끄지 못했어요/);
  await assert.rejects(assertOnlyMcp(s([{ name: 'ohabout', status: 'ready' }]), 't', null, []), /끄지 못했어요/);
});

test('Codex 안전 실행: 묻기면 격리에 nc 실행과 그 소켓만 더해요', async (t) => {
  if (!(await locate('codex'))) return t.skip('Codex 가 없어요');
  let opts = null;
  const prev = codexDeps.isolate;
  codexDeps.isolate = async (_p, o) => { opts = o; throw new Error('stop'); };
  try { await runCodex({ mode: 'summary', cwd: '/x', prompt: 'p', system: '', isolation: { extraExec: ['/usr/bin/nc'], sockets: [SOCK] }, askMcp: { sock: SOCK }, signal: new AbortController().signal }).catch(() => {}); }
  finally { codexDeps.isolate = prev; }
  assert.deepEqual(opts.extraExec, ['/usr/bin/nc']);
  assert.deepEqual(opts.sockets, [SOCK]);
});
