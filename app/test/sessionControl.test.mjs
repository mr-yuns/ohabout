// 세션 정보 칸의 커넥터(#8)와 컨텍스트 분류(#12)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { claudeMcpRows, codexMcpRows, contextBreakdown, CODEX_MCP_NAME } from '../electron/sessionControl.mjs';
import { mcpLoginCommand } from '../electron/resume.mjs';

test('Claude MCP: 로그인 필요·연결 안 됨을 앞에, 꺼진 것을 뒤에, SDK 호스트가 넣은 서버는 켜고 끄지 않음', () => {
  const rows = claudeMcpRows([
    { name: 'off', status: 'disabled', scope: 'user' },
    { name: 'gh', status: 'connected', scope: 'user', source: 'user' },
    { name: 'jira', status: 'needs-auth', scope: 'claudeai' },
    { name: 'host', status: 'connected', source: 'sdk' },
    { name: 'bad', status: 'failed' },
    { name: '', status: 'connected' },
  ]);
  assert.deepEqual(rows.map((r) => r.name), ['jira', 'bad', 'gh', 'host', 'off']);
  assert.deepEqual(rows.find((r) => r.name === 'off'), { name: 'off', status: 'disabled', desc: '꺼짐', enabled: false, canToggle: true, login: false, bad: false });
  assert.equal(rows.find((r) => r.name === 'jira').login, true);
  // 말씨 기준(docs/glossary.md): 짧은 상태 표시는 명사형('로그인이 필요해요' → '로그인 필요')
  assert.equal(rows.find((r) => r.name === 'jira').desc, '로그인 필요');
  assert.equal(rows.find((r) => r.name === 'host').canToggle, false);
});

test('Codex MCP: 설정에서 끈 서버(enabled = false)도 꺼짐으로, 켜고 끄기는 설정에 있는 서버만(플러그인 서버·키 경로에 못 넣는 이름 제외)', () => {
  const rows = codexMcpRows([
    { name: 'docs', runtimeStatus: 'ready', authStatus: 'unsupported', tools: { a: {} } },
    { name: 'linear', authStatus: 'notLoggedIn', tools: {} },
    { name: 'plug', pluginId: 'p@m', tools: { x: {} } },
    { name: 'a.b', tools: { y: {} } },
  ], { mcp_servers: { docs: {}, linear: {}, 'a.b': {}, sleepy: { enabled: false } } });
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(rows[0].name, 'linear');
  assert.equal(by.linear.login, true);
  assert.equal(by.docs.desc, '연결됨');
  assert.equal(by.docs.canToggle, true);
  assert.equal(by.plug.canToggle, false);
  assert.equal(by['a.b'].canToggle, false);
  assert.deepEqual({ status: by.sleepy.status, enabled: by.sleepy.enabled, canToggle: by.sleepy.canToggle }, { status: 'disabled', enabled: false, canToggle: true });
  assert.equal(rows.at(-1).name, 'sleepy');
  assert.ok(!CODEX_MCP_NAME.test('a.b') && !CODEX_MCP_NAME.test('x y') && CODEX_MCP_NAME.test('my_server-2'));
});

test('컨텍스트 분류: 창 밖 도구(deferred)·0 토큰은 빼고, id 로 이름을 붙이고, 창 크기에 견준 비율', () => {
  const r = contextBreakdown({
    categories: [
      { id: 'system_prompt', name: 'System prompt', tokens: 3000, color: 'x', kind: 'used' },
      { id: 'system_tools', name: 'System tools', tokens: 12000, kind: 'used' },
      { id: 'mcp_tools_deferred', name: 'MCP tools (deferred)', tokens: 9000, kind: 'deferred', isDeferred: true },
      { id: 'memory_files', name: 'Memory files', tokens: 0, kind: 'used' },
      { id: 'messages', name: 'Messages', tokens: 45000, kind: 'used' },
      { name: 'New thing', tokens: 100, kind: 'used' },
      { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: 33000, kind: 'buffer' },
      { id: 'free_space', name: 'Free space', tokens: 107000, kind: 'free' },
    ],
    totalTokens: 60100, maxTokens: 200000, rawMaxTokens: 200000, percentage: 30.05, gridRows: [], model: 'opus', memoryFiles: [],
  });
  assert.equal(r.total, 60100);
  assert.equal(r.max, 200000);
  assert.equal(r.pct, 30);
  assert.deepEqual(r.rows.map((x) => x.label), ['시스템 프롬프트', '시스템 도구', '메시지', 'New thing', '자동 압축 여유', '남은 공간']);
  assert.equal(r.rows.find((x) => x.id === 'messages').pct, 22.5);
  assert.equal(r.rows.at(-1).kind, 'free');
  assert.equal(contextBreakdown(null), null);
  assert.equal(contextBreakdown({ categories: [], rawMaxTokens: 0 }), null);
});

test('MCP 로그인은 터미널에서: Claude 는 /mcp 화면, Codex 는 codex mcp login(이름·폴더는 따옴표로 감쌈)', () => {
  assert.equal(mcpLoginCommand({ ai: 'claude', cwd: '/w/a b' }), "cd '/w/a b' && claude '/mcp'");
  assert.equal(mcpLoginCommand({ ai: 'codex', cwd: '/w', name: 'linear', bin: '/opt/codex' }), "cd '/w' && '/opt/codex' mcp login 'linear'");
  assert.throws(() => mcpLoginCommand({ ai: 'codex', cwd: '/w', name: '--x' }));
  assert.throws(() => mcpLoginCommand({ ai: 'codex', cwd: '/w', name: 'a;rm' }));
  assert.throws(() => mcpLoginCommand({ ai: 'claude', cwd: 'rel' }));
});

test('실행부: MCP 는 SDK reconnectMcpServer·toggleMcpServer, 컨텍스트는 getContextUsage(summary), Codex 는 reload·config/value/write', () => {
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /q\.reconnectMcpServer\(name\)/);
  assert.match(claude, /q\.toggleMcpServer\(name, enabled === true\)/);
  assert.match(claude, /getContextUsage\(\{ detail: 'summary' \}\)/);
  const codex = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(codex, /'config\/mcpServer\/reload', null/);
  assert.match(codex, /keyPath: `mcp_servers\.\$\{name\}\.enabled`, value: enabled === true, mergeStrategy: 'upsert'/);
});
