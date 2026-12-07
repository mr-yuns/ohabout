// 묻기 연결: Claude(Task 7)·Codex(Task 8)가 앱 안 ohabout 도구만 쓰게 이어지는지 시험해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeOptions, judgeTool, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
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
