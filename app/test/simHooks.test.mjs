// Dev-only simulator hooks (electron/simHooks.mjs): ROOM_TEST_AI_ISOLATE, ROOM_TEST_READ_DOCS, ROOM_TEST_FLOW_FAST.
// No Electron, no real agents, no keychain: option builders are pure, ACP runs against the fake agent (test/fixtures/fake-acp-agent.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tapRunners, readSimHooks, isolatedAiOptions, testDocumentReader, acpMcpProblems, ACP_MCP_PATHS, ACP_INSTRUCTION_PATHS, FLOW_FAST, FLOW_FAST_SERVER, setTestIsolation, testIsolation, SIM_ISOLATION_LOG, simIsolationLogged } from '../electron/simHooks.mjs';
import { claudeOptions, followedClaudeUserMode } from '../electron/ai/claude.mjs';
import { codexThreadOptions, followedCodexAccess, CODEX_SIM_ACCESS } from '../electron/ai/codex.mjs';
import { wideTurn } from '../electron/flowGate.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { CHAT_PLATFORM_IDS, isAcpPlatform } from '../electron/agentPlatforms.mjs';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';

const ENV = { ROOM_TEST_AI_ISOLATE: '/sim/mcp.json', ROOM_TEST_READ_DOCS: '/sim/docs', ROOM_TEST_FLOW_FAST: '1' };
const FILE = JSON.stringify({ mcpServers: { intranet: { command: '/usr/local/bin/node', args: ['/sim/intranet.mjs'], env: { SIM_DOCS: '/sim/docs' } } } });
const ISO = readSimHooks({ packaged: false, env: { ROOM_TEST_AI_ISOLATE: '/sim/mcp.json' }, readFile: () => FILE }).isolate;
const OFF = { isolate: null, readDocs: '', flowFast: false, quiet: false, systemLang: '', promptTap: '' };

test('(a) packaged builds ignore every ROOM_TEST_* sim hook and never read the isolate file', () => {
  let reads = 0;
  const hooks = readSimHooks({ packaged: true, env: ENV, readFile: () => { reads++; return FILE; } });
  assert.deepEqual(hooks, OFF);
  assert.equal(reads, 0);
});

test('(a) dev builds read the three hooks; with none set everything stays off', () => {
  assert.deepEqual(readSimHooks({ packaged: false, env: {} }), OFF);
  const hooks = readSimHooks({ packaged: false, env: ENV, readFile: (p) => { assert.equal(p, '/sim/mcp.json'); return FILE; } });
  assert.deepEqual(hooks.isolate, { file: '/sim/mcp.json', mcpServers: { intranet: { type: 'stdio', command: '/usr/local/bin/node', args: ['/sim/intranet.mjs'], env: { SIM_DOCS: '/sim/docs' } } } });
  assert.equal(hooks.readDocs, '/sim/docs');
  assert.equal(hooks.flowFast, true);
  assert.equal(hooks.quiet, true, 'any sim hook turns macOS notifications off');
  assert.equal(readSimHooks({ packaged: false, env: { ROOM_TEST_FLOW_FAST: '1' } }).quiet, true);
  assert.equal(readSimHooks({ packaged: false, env: { ROOM_TEST_READ_DOCS: '/d' } }).quiet, true);
  // A broken isolate file never falls back to the real settings: it throws.
  assert.throws(() => readSimHooks({ packaged: false, env: { ROOM_TEST_AI_ISOLATE: '/x' }, readFile: () => '{nope' }), /ROOM_TEST_AI_ISOLATE/);
  assert.throws(() => readSimHooks({ packaged: false, env: { ROOM_TEST_AI_ISOLATE: '/x' }, readFile: () => '{"mcpServers":{"a":{}}}' }), /ROOM_TEST_AI_ISOLATE/);
  assert.throws(() => readSimHooks({ packaged: false, env: { ROOM_TEST_AI_ISOLATE: '/x' }, readFile: () => { throw new Error('ENOENT'); } }), /ROOM_TEST_AI_ISOLATE/);
});

test('no hook: isolatedAiOptions returns the base untouched, and the option builders match the explicit no-hook call', () => {
  const base = { a: 1 };
  for (const p of CHAT_PLATFORM_IDS) assert.equal(isolatedAiOptions(p, base, null), base);
  assert.equal(testIsolation(), null, 'nothing set unless main.mjs sets it');
  const args = { cwd: '/w', system: 'S', readDirs: ['/x'], bin: '/b', env: { PATH: '/usr/bin' }, userMode: 'default' };
  for (const mode of ['chat', 'question', 'question-own', 'summary', 'ask']) {
    assert.deepEqual(claudeOptions({ mode, ...args }), claudeOptions({ mode, ...args, testIsolate: null }), mode);
    if (mode !== 'ask') assert.deepEqual(codexThreadOptions({ mode, cwd: '/w', system: 'S', extras: { mcpServers: ['jira'] } }), codexThreadOptions({ mode, cwd: '/w', system: 'S', extras: { mcpServers: ['jira'] }, testIsolate: null }), mode);
  }
  // Unchanged behaviour: the person's own settings still load in chat / question-own when no hook is set.
  assert.deepEqual(claudeOptions({ mode: 'chat', ...args }).settingSources, ['user', 'project', 'local']);
  assert.equal(claudeOptions({ mode: 'chat', ...args }).strictMcpConfig, undefined);
  assert.equal(codexThreadOptions({ mode: 'chat', cwd: '/w', system: 'S' }).config.mcp_servers, undefined);
});

test('(b) Claude: every mode drops user/project settings, plugins and memory and loads only the file\'s MCP servers', () => {
  const env = { PATH: '/usr/bin' };
  const args = { cwd: '/w', system: 'S', readDirs: ['/x'], bin: '/b', env, userMode: 'default', testIsolate: ISO };
  const cases = [
    ['chat', {}], ['chat', { work: true }], ['question', {}], ['question-own', { mine: true }], ['question-own', {}],
    ['chat', { botRun: true, readOnlyDirs: ['/r'] }],
  ];
  for (const [mode, extra] of cases) {
    const o = claudeOptions({ mode, ...args, ...extra });
    const k = `${mode} ${JSON.stringify(extra)}`;
    assert.deepEqual(o.settingSources, [], k);
    assert.equal(o.strictMcpConfig, true, k);
    assert.deepEqual(o.mcpServers, ISO.mcpServers, k);
    assert.deepEqual(o.plugins, [], k);
    assert.deepEqual(o.skills, [], k);
    assert.equal(o.settings.autoMemoryEnabled, false, k);
    assert.equal(o.env.ENABLE_CLAUDEAI_MCP_SERVERS, 'false', k);
    assert.equal(o.env.PATH, '/usr/bin', k);
  }
  // What the run itself decides stays: approval mode, resume, system prompt, deny rules and turn limit, bot read-only rules.
  const work = claudeOptions({ mode: 'chat', ...args, work: true, sessionId: 'sid' });
  assert.equal(work.resume, 'sid');
  assert.deepEqual(work.systemPrompt, { type: 'preset', preset: 'claude_code', append: 'S' });
  const own = claudeOptions({ mode: 'question-own', ...args, mine: true });
  assert.deepEqual([own.settings.permissions.deny, own.maxTurns, own.persistSession], [claudeOptions({ mode: 'question-own', ...args, mine: true, testIsolate: null }).settings.permissions.deny, claudeOptions({ mode: 'question-own', ...args, testIsolate: null }).maxTurns, false]);
  assert.ok(claudeOptions({ mode: 'chat', ...args, botRun: true, readOnlyDirs: ['/r'] }).settings.permissions.deny.includes('Edit(//r/**)'));
  // Tool-less runs (summary, ask) get no new servers: summary stays with none, ask keeps only the app's own ohabout server.
  assert.deepEqual(claudeOptions({ mode: 'summary', ...args }).mcpServers, {});
  const ohabout = { type: 'sdk', name: 'ohabout' };
  assert.deepEqual(claudeOptions({ mode: 'ask', ...args, mcp: { ohabout } }).mcpServers, { ohabout });
  assert.deepEqual(claudeOptions({ mode: 'ask', ...args, mcp: { ohabout } }).settingSources, []);
});

test('(c) Codex: question-own, chat and work runs turn the person\'s MCP/plugins/apps/hooks/memory/AGENTS.md off and add only the file\'s servers', () => {
  const extras = { mcpServers: ['atlassian-rovo-mcp', 'mysql-toolbox'], plugins: ['github@openai'] };
  const base = { cwd: '/w', system: 'S', readDirs: ['/x'], extras, own: { approvalPolicy: 'on-request' }, testIsolate: ISO };
  for (const extra of [{ mode: 'chat' }, { mode: 'chat', work: true }, { mode: 'question-own' }, { mode: 'question-own', mine: true }, { mode: 'chat', botRun: true }]) {
    const { config } = codexThreadOptions({ ...base, ...extra });
    const k = JSON.stringify(extra);
    assert.deepEqual(config.mcp_servers, {
      'atlassian-rovo-mcp': { enabled: false }, 'mysql-toolbox': { enabled: false },
      intranet: { command: '/usr/local/bin/node', args: ['/sim/intranet.mjs'], env: { SIM_DOCS: '/sim/docs' } },
    }, k);
    assert.deepEqual(config.plugins, { 'github@openai': { enabled: false } }, k);
    for (const f of ['apps', 'plugins', 'hooks', 'memories', 'multi_agent', 'tool_suggest', 'remote_plugin']) assert.equal(config.features[f], false, `${k} ${f}`);
    assert.equal(config.project_doc_max_bytes, 0, `${k}: project AGENTS.md off`);
    assert.equal(config.web_search, 'disabled', k);
  }
  // The work run keeps the app's write profile; the chat run keeps its chosen access.
  const work = codexThreadOptions({ ...base, mode: 'chat', work: true });
  assert.equal(work.config.permissions.ohabout.filesystem[':project_roots']['.'], 'write');
  assert.equal(codexThreadOptions({ ...base, mode: 'chat', aiOptions: { approval: 'read-only' } }).sandbox, 'read-only');
  // Summary is already isolated (and tool-less): the hook adds nothing.
  // Summary: unchanged apart from notify being turned off under the hook.
  const sumOff = codexThreadOptions({ ...base, mode: 'summary' }), sumPlain = codexThreadOptions({ ...base, mode: 'summary', testIsolate: null });
  assert.deepEqual(sumOff.config.notify, []);
  assert.deepEqual({ ...sumOff, config: { ...sumOff.config, notify: undefined } }, { ...sumPlain, config: { ...sumPlain.config, notify: undefined } });
  // The codex branch never runs without the "turn off" config built from the installed extras.
  assert.throws(() => isolatedAiOptions('codex', { config: {} }, ISO), /installed/);
});

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const fakeSpawn = (env = {}, seen = null) => (agent, cwd) => { seen?.push(agent); return spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] }); };
const opened = (log, method = 'session/new') => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse).find((x) => x.method === method);

test('(c) ACP: with the hook, session/new carries only the file\'s servers (flow work in the real home and safe runs)', async () => {
  assert.deepEqual(isolatedAiOptions('kiro', { mcpServers: [] }, ISO).mcpServers, [{ name: 'intranet', command: '/usr/local/bin/node', args: ['/sim/intranet.mjs'], env: [{ name: 'SIM_DOCS', value: '/sim/docs' }] }]);
  const http = readSimHooks({ packaged: false, env: { ROOM_TEST_AI_ISOLATE: '/f' }, readFile: () => '{"mcpServers":{"web":{"type":"http","url":"http://127.0.0.1:9/mcp","headers":{"X":"1"}}}}' }).isolate;
  assert.deepEqual(isolatedAiOptions('cursor', { mcpServers: [] }, http).mcpServers, [{ type: 'http', name: 'web', url: 'http://127.0.0.1:9/mcp', headers: [{ name: 'X', value: '1' }] }]);
  assert.deepEqual(isolatedAiOptions('codex', { config: {} }, { ...http, off: {} }).config.mcp_servers, { web: { url: 'http://127.0.0.1:9/mcp', http_headers: { X: '1' } } });
  assert.deepEqual(isolatedAiOptions('claude', { tools: ['Read'] }, http).mcpServers, { web: { type: 'http', url: 'http://127.0.0.1:9/mcp', headers: { X: '1' } } });

  const dir = mkdtempSync(join(tmpdir(), 'simhooks-acp-'));
  const log = join(dir, 'flow.log');
  const flow = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1', FAKE_ACP_LOG: log }), testIsolation: ISO, mcpCheck: () => [] });
  await flow.run({ agent: 'kiro', cwd: process.cwd(), prompt: 'x', scope: 'room:1', approval: 'deny', askApproval: async () => 'deny' });
  flow.closeAll();
  assert.deepEqual(opened(log).params.mcpServers, isolatedAiOptions('kiro', { mcpServers: [] }, ISO).mcpServers);
  // Safe runs (brief, plan, question) keep their sandbox and also get only the file's servers.
  const safeLog = join(dir, 'safe.log');
  await new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1', FAKE_ACP_LOG: safeLog }), testIsolation: ISO, mcpCheck: () => [] })
    .run({ agent: 'kiro', cwd: process.cwd(), prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'readOnly', askApproval: async () => 'deny' });
  assert.deepEqual(opened(safeLog).params.mcpServers.map((x) => x.name), ['intranet']);
  // Tool-less runs (noTools: summaries, ask) get nothing new.
  const quietLog = join(dir, 'quiet.log');
  await new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1', FAKE_ACP_LOG: quietLog }), testIsolation: ISO, mcpCheck: () => [] })
    .run({ agent: 'kiro', cwd: process.cwd(), prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async () => 'deny', noTools: true });
  assert.deepEqual(opened(quietLog).params.mcpServers, []);

  // Without the hook nothing changes: session/new still gets the empty list.
  const plainLog = join(dir, 'plain.log');
  const plain = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1', FAKE_ACP_LOG: plainLog }) });
  await plain.run({ agent: 'kiro', cwd: process.cwd(), prompt: 'x', scope: 'room:1', approval: 'deny', askApproval: async () => 'deny' });
  plain.closeAll();
  assert.deepEqual(opened(plainLog).params.mcpServers, []);
});

test('(c) ACP: the preflight fails closed before spawning when the agent\'s own MCP config would load; unknown agents fail closed too', async () => {
  const home = mkdtempSync(join(tmpdir(), 'simhooks-home-'));
  assert.deepEqual(acpMcpProblems('kiro', { home }), [], 'absent files are fine');
  mkdirSync(join(home, '.kiro', 'settings'), { recursive: true });
  writeFileSync(join(home, '.kiro', 'settings', 'mcp.json'), '');
  assert.deepEqual(acpMcpProblems('kiro', { home }), [], 'empty file is fine');
  writeFileSync(join(home, '.kiro', 'settings', 'mcp.json'), JSON.stringify({ mcpServers: { jira: { command: 'x' } } }));
  assert.deepEqual(acpMcpProblems('kiro', { home }), ['~/.kiro/settings/mcp.json (1 MCP server)']);
  mkdirSync(join(home, '.grok'), { recursive: true });
  writeFileSync(join(home, '.grok', 'config.toml'), 'model = "x"\n[mcp_servers.mail]\ncommand = "m"\n');
  assert.deepEqual(acpMcpProblems('grok', { home }), ['~/.grok/config.toml (has MCP tables)']);
  assert.equal(acpMcpProblems('copilot', { home }).length, 1, 'no known config paths: cannot prove it is clean');
  for (const id of CHAT_PLATFORM_IDS.filter(isAcpPlatform)) assert.ok(Array.isArray(acpMcpProblems(id, { home })), id);
  assert.deepEqual(Object.keys(ACP_MCP_PATHS).sort(), ['antigravity', 'cursor', 'grok', 'kiro']);

  const spawned = [];
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1' }, spawned), testIsolation: ISO, mcpCheck: (agent) => acpMcpProblems(agent, { home }) });
  await assert.rejects(pool.run({ agent: 'kiro', cwd: process.cwd(), prompt: 'x', scope: 'room:2', approval: 'deny', askApproval: async () => 'deny' }), (e) => e.code === 'sim_isolation' && /kiro/.test(e.message) && /~\/\.kiro\/settings\/mcp\.json/.test(e.message));
  await assert.rejects(pool.run({ agent: 'kiro', cwd: process.cwd(), prompt: 'x', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async () => 'deny' }), (e) => e.code === 'sim_isolation');
  assert.deepEqual(spawned, [], 'never spawned');
  // The check only runs with the hook on.
  const off = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1' }, spawned), mcpCheck: () => { throw new Error('must not run'); } });
  await off.run({ agent: 'kiro', cwd: process.cwd(), prompt: 'x', scope: 'room:3', approval: 'deny', askApproval: async () => 'deny' });
  off.closeAll();
  assert.deepEqual(spawned, ['kiro']);
});

test('(d) testDocumentReader reads <dir>/<host>/<path> and refuses anything outside the folder', async () => {
  const root = mkdtempSync(join(tmpdir(), 'simhooks-docs-'));
  const docs = join(root, 'docs');
  mkdirSync(join(docs, 'wiki.intra.example', 'team'), { recursive: true });
  writeFileSync(join(docs, 'wiki.intra.example', 'team', 'plan.md'), '# Plan\n\nShip the lunch board.\n');
  writeFileSync(join(root, 'secret.md'), 'TOKEN');
  const read = testDocumentReader(docs);
  assert.deepEqual(await read('https://wiki.intra.example/team/plan.md'), { url: 'https://wiki.intra.example/team/plan.md', text: '# Plan\n\nShip the lunch board.' });
  assert.equal(await read('https://wiki.intra.example/team/missing.md'), null);
  assert.equal(await read('https://wiki.intra.example/team/a%2F..%2F..%2F..%2Fsecret.md'), null, 'encoded .. is refused');
  assert.equal(await read('https://wiki.intra.example/%2e%2e/%2e%2e/secret.md'), null);
  assert.equal(await read('https://../secret.md'), null);
  assert.equal(await read('file:///etc/hosts'), null);
  assert.equal(await read('not a url'), null);
  assert.equal(await read('https://wiki.intra.example/team'), null, 'a folder is not a document');
});

test('ROOM_TEST_FLOW_FAST: short human waits reach the flow runner, the server gets the same waits', async () => {
  for (const [k, v] of Object.entries(FLOW_FAST)) assert.ok(v > 0 && v <= 3 * 60e3, k);
  assert.deepEqual(FLOW_FAST_SERVER, { waitMs: FLOW_FAST.flowWaitMs, openMs: FLOW_FAST.flowOpenMs, graceMs: FLOW_FAST.flowGraceMs, firstMs: FLOW_FAST.flowFirstMs });
  const me = { id: 7, name: 'me' };
  const server = new FakeServer({ stages: [{ id: 's', label: 'dev' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false });
  const disk = fakeDisk();
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, ...FLOW_FAST, deps: { store: disk.store, logs: disk.logs, runners: {} } });
  const f = orch.flow;
  assert.deepEqual([f.waitMs, f.openMs, f.turnMs, f.graceMs, f.remindMs, f.planTurnMs, f.planBusyMs, f.firstMs],
    [FLOW_FAST.flowWaitMs, FLOW_FAST.flowOpenMs, FLOW_FAST.flowTurnMs, FLOW_FAST.flowGraceMs, FLOW_FAST.flowRemindMs, FLOW_FAST.flowPlanTurnMs, FLOW_FAST.flowPlanBusyMs, FLOW_FAST.flowFirstMs]);
  const plain = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: {} } });
  assert.equal(plain.flow.firstMs, 2 * 60e3, 'default unchanged');
});

test('main.mjs wires the hooks through devEnv rules only (packaged = off) and turns notifications off', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const simHooks = readSimHooks\(\{ packaged: app\.isPackaged, env: process\.env \}\);/);
  assert.match(main, /setTestIsolation\(simHooks\.isolate\);/);
  assert.match(main, /testIsolation: simHooks\.isolate/, 'ACP pool gets the hook');
  assert.match(main, /\.\.\.\(simHooks\.flowFast \? FLOW_FAST : \{\}\)/);
  assert.match(main, /readDocument: simHooks\.readDocs \? testDocumentReader\(simHooks\.readDocs\) : undefined/);
  assert.equal((main.match(/Notification\.isSupported\(\)/g) || []).length, 1, 'only the gate itself asks Electron');
  assert.match(main, /const notifySupported = \(\) => !simHooks\.quiet && Notification\.isSupported\(\);/);
});

test('setTestIsolation keeps one value for the runners (claude default param reads it)', () => {
  try {
    setTestIsolation(ISO);
    assert.equal(testIsolation(), ISO);
    assert.deepEqual(claudeOptions({ mode: 'chat', cwd: '/w', system: '', env: {} }).settingSources, []);
  } finally {
    setTestIsolation(null);
  }
  assert.deepEqual(claudeOptions({ mode: 'chat', cwd: '/w', system: '', env: {} }).settingSources, ['user', 'project', 'local']);
});

test('Codex runner: with the hook it reads the installed extras for every mode, checks only the file\'s servers are live, and adds no config developer_instructions', () => {
  const src = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(src, /const testIso = testIsolation\(\);\n  const extras = isolated \|\| testIso \? await installedExtras\(s, signal\) : \{\};/);
  assert.equal((src.match(/testIsolate: testIso \}\)/g) || []).length, 1, 'start/resume');
  assert.match(src, /narrowOptions = \{ \.\.\.threadOptions, \.\.\.over \};/, 'the narrowed resume keeps the same options');
  assert.match(src, /if \(isolated \|\| testIso\) \{\n    const live = await assertOnlyMcp\(s, tid, signal, \[\.\.\.\(askMcp && mode === 'summary' \? \['ohabout'\] : \[\]\), \.\.\.\(testIso && mode !== 'summary' && mode !== 'question' \? \[\.\.\.Object\.keys\(testIso\.mcpServers \|\| \{\}\), \.\.\.\(tools\?\.mcps \|\| \[\]\)\.map\(\(m\) => m\.name\)\] : \[\]\)\]\);/);
  assert.match(src, /channelChat && mode === 'chat' && !work && system && !testIso\) \{\n    threadSystem = await projectInstructions/);
});

test('spike harness: brief-only stays the default, ROOM_TEST_AI_ISOLATE makes the run isolated (no refusal any more)', () => {
  const src = readFileSync(new URL('../scripts/sim/spike.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /isolate hook is not implemented yet/);
  assert.match(src, /const isolated = !!process\.env\.ROOM_TEST_AI_ISOLATE;/);
  assert.match(src, /import \{ ACP_MCP_PATHS, ACP_INSTRUCTION_PATHS, acpMcpProblems, SIM_ISOLATION_LOG, simIsolationLogged \} from '\.\.\/\.\.\/electron\/simHooks\.mjs';/);
});


const SIM = ISO;
test('fix 1: the ACP preflight also checks the work folder (same relative paths plus <cwd>/.mcp.json) and fails closed', async () => {
  const home = mkdtempSync(join(tmpdir(), 'simhooks-home2-'));
  const cwd = mkdtempSync(join(tmpdir(), 'simhooks-cwd-'));
  assert.deepEqual(acpMcpProblems('cursor', { home, cwd }), []);
  writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { jira: { command: 'x' }, mail: { command: 'y' } } }));
  assert.deepEqual(acpMcpProblems('cursor', { home, cwd }), ['<cwd>/.mcp.json (2 MCP servers)']);
  writeFileSync(join(cwd, '.mcp.json'), '{"mcpServers":{}}');
  mkdirSync(join(cwd, '.kiro', 'settings'), { recursive: true });
  writeFileSync(join(cwd, '.kiro', 'settings', 'mcp.json'), JSON.stringify({ mcpServers: { jira: { command: 'x' } } }));
  assert.deepEqual(acpMcpProblems('kiro', { home, cwd }), ['<cwd>/.kiro/settings/mcp.json (1 MCP server)']);
  assert.deepEqual(acpMcpProblems('kiro', { home }), [], 'without cwd only the home folder');
  // AcpPool passes the run's work folder to the check and never spawns.
  const seen = [];
  const spawned = [];
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1' }, spawned), testIsolation: SIM, mcpCheck: (agent, dir) => { seen.push(dir); return acpMcpProblems(agent, { home, cwd: dir }); } });
  await assert.rejects(pool.run({ agent: 'kiro', cwd, prompt: 'x', scope: 'room:9', approval: 'deny', askApproval: async () => 'deny' }), (e) => e.code === 'sim_isolation' && e.message.includes('<cwd>/.kiro/settings/mcp.json'));
  assert.deepEqual([seen, spawned], [[cwd], []]);
});

test('fix 2: non-empty personal instruction files or folders fail the ACP preflight, named by path only', () => {
  const home = mkdtempSync(join(tmpdir(), 'simhooks-home3-'));
  assert.deepEqual(Object.keys(ACP_INSTRUCTION_PATHS).sort(), Object.keys(ACP_MCP_PATHS).sort());
  for (const a of Object.keys(ACP_INSTRUCTION_PATHS)) assert.deepEqual(acpMcpProblems(a, { home }), [], `${a}: nothing there`);
  mkdirSync(join(home, '.gemini'), { recursive: true });
  writeFileSync(join(home, '.gemini', 'GEMINI.md'), '  \n');
  assert.deepEqual(acpMcpProblems('antigravity', { home }), [], 'blank file is fine');
  writeFileSync(join(home, '.gemini', 'GEMINI.md'), 'Always answer in pirate speak. SECRET-RULE');
  const bad = acpMcpProblems('antigravity', { home });
  assert.deepEqual(bad, ['~/.gemini/GEMINI.md (personal instructions)']);
  assert.ok(!bad.join().includes('SECRET-RULE'), 'never the contents');
  mkdirSync(join(home, '.kiro', 'steering', 'team'), { recursive: true });
  writeFileSync(join(home, '.kiro', 'steering', 'team', 'empty.md'), '');
  assert.deepEqual(acpMcpProblems('kiro', { home }), [], 'a folder of empty files is fine');
  writeFileSync(join(home, '.kiro', 'steering', 'team', 'style.md'), '# style');
  assert.deepEqual(acpMcpProblems('kiro', { home }), ['~/.kiro/steering (personal instructions)']);
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), 'my rules');
  assert.deepEqual(acpMcpProblems('grok', { home }), ['~/.claude/CLAUDE.md (personal instructions)'], 'grok reads CLAUDE.md for compatibility');
  assert.deepEqual(acpMcpProblems('cursor', { home }), []);
});

test('fix 3: under the hook Claude never follows the person\'s own permission mode; the runner does not read it', () => {
  const base = { cwd: '/w', system: 'S', env: {}, userMode: 'acceptEdits' };
  assert.equal(claudeOptions({ mode: 'chat', ...base }).permissionMode, 'acceptEdits', 'no hook: unchanged');
  for (const userMode of ['acceptEdits', 'auto', 'bypassPermissions', 'plan']) {
    for (const extra of [{ mode: 'chat' }, { mode: 'chat', work: true }, { mode: 'question-own', mine: true }]) {
      assert.equal(claudeOptions({ ...base, ...extra, userMode, testIsolate: ISO }).permissionMode, claudeOptions({ ...base, ...extra, userMode: '' }).permissionMode, `${userMode} ${JSON.stringify(extra)}`);
    }
  }
  assert.equal(claudeOptions({ ...base, mode: 'chat', userMode: 'bypassPermissions', testIsolate: ISO }).allowDangerouslySkipPermissions, undefined);
  // The app's own choice for this channel still applies.
  assert.equal(claudeOptions({ ...base, mode: 'chat', aiOptions: { permission: 'acceptEdits' }, testIsolate: ISO }).permissionMode, 'acceptEdits');
  const src = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(src, /followedClaudeUserMode = \(\) => \(testIsolation\(\) \? '' : claudeUserMode\(\)\)/);
  assert.match(src, /userMode: \(\) => followedClaudeUserMode\(\)/);
});

test('fix 4: Codex question runs under the hook get no file servers (like Claude) and the live check allows none', () => {
  const extras = { mcpServers: ['jira'], plugins: [] };
  const q = codexThreadOptions({ mode: 'question', cwd: '/w', system: 'S', extras, testIsolate: ISO });
  const qPlain = codexThreadOptions({ mode: 'question', cwd: '/w', system: 'S', extras, testIsolate: null });
  assert.deepEqual(q.config.notify, []);
  assert.deepEqual({ ...q, config: { ...q.config, notify: undefined } }, { ...qPlain, config: { ...qPlain.config, notify: undefined } });
  assert.deepEqual(q.config.mcp_servers, { jira: { enabled: false } });
  assert.ok(codexThreadOptions({ mode: 'question-own', cwd: '/w', system: 'S', extras, testIsolate: ISO }).config.mcp_servers.intranet);
  const src = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(src, /testIso && mode !== 'summary' && mode !== 'question' \? \[\.\.\.Object\.keys\(testIso\.mcpServers/);
});

test('fix 5: under the hook ACP session list/read return empty without starting the agent', async () => {
  const spawned = [];
  const pool = new AcpPool({ spawnAgent: fakeSpawn({}, spawned), testIsolation: ISO, mcpCheck: () => [] });
  assert.deepEqual(await pool.listSessions({ agent: 'cursor', cwd: process.cwd() }), { supported: false, sessions: [] });
  assert.deepEqual(await pool.readSession({ agent: 'cursor', sessionId: 's1', cwd: process.cwd() }), []);
  assert.deepEqual(spawned, []);
  const plain = await new AcpPool({ spawnAgent: fakeSpawn({}, spawned) }).listSessions({ agent: 'cursor', cwd: process.cwd() });
  assert.equal(plain.supported, true, 'no hook: unchanged');
  assert.deepEqual(spawned, ['cursor']);
});

test('fix 6: the app logs one marker line when the isolate hook is on; the spike harness refuses plan/work without it', () => {
  assert.equal(SIM_ISOLATION_LOG, 'SIM_ISOLATION on platforms=claude,codex,acp');
  assert.ok(!/[/\\]|=\S*[/\\]/.test(SIM_ISOLATION_LOG), 'no paths');
  assert.equal(simIsolationLogged(`2026-12-08T10:00:00.000+09:00 INFO  [sim] ${SIM_ISOLATION_LOG}\n`), true);
  assert.equal(simIsolationLogged('2026-12-08T10:00:00.000+09:00 INFO  [acp] SIM_ISOLATION on platforms=claude\n'), false);
  assert.equal(simIsolationLogged(''), false);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /appLog\.configure\(\{ dir: join\(app\.getPath\('userData'\), 'logs'\) \}\);\nif \(simHooks\.isolate\) appLog\.info\('sim', SIM_ISOLATION_LOG\);/);
  const spike = readFileSync(new URL('../scripts/sim/spike.mjs', import.meta.url), 'utf8');
  assert.match(spike, /if \(isolated\) \{\n\s+const marker = join\(h\.root, 'p1', 'logs', 'main\.log'\);\n\s+if \(!simIsolationLogged\(/);
  assert.ok(spike.indexOf('simIsolationLogged(existsSync(marker)') < spike.indexOf("mark('connected'"), 'checked before the channel and its stages');
});

test('re-review 1: an instruction folder deeper than the walk limit fails closed (a non-empty file 4 levels down counts)', () => {
  const home = mkdtempSync(join(tmpdir(), 'simhooks-deep-'));
  mkdirSync(join(home, '.kiro/steering/a/b/c'), { recursive: true });
  writeFileSync(join(home, '.kiro/steering/a/b/c/rule.md'), 'deep rule');
  assert.deepEqual(acpMcpProblems('kiro', { home }), ['~/.kiro/steering (personal instructions)']);
  const shallow = mkdtempSync(join(tmpdir(), 'simhooks-shallow-'));
  mkdirSync(join(shallow, '.kiro/steering/a'), { recursive: true });
  writeFileSync(join(shallow, '.kiro/steering/a/empty.md'), '');
  assert.deepEqual(acpMcpProblems('kiro', { home: shallow }), [], 'empty files within the limit stay fine');
});

test('re-review 2: when the work folder is the home folder, ~/.mcp.json is still checked', () => {
  const home = mkdtempSync(join(tmpdir(), 'simhooks-homecwd-'));
  writeFileSync(join(home, '.mcp.json'), JSON.stringify({ mcpServers: { a: {} } }));
  assert.deepEqual(acpMcpProblems('cursor', { home, cwd: home }), ['~/.mcp.json (1 MCP server)']);
  assert.deepEqual(acpMcpProblems('cursor', { home, cwd: `${home}/` }), ['~/.mcp.json (1 MCP server)']);
  assert.deepEqual(acpMcpProblems('cursor', { home }), [], 'no work folder: home MCP config paths only');
});

test('re-review 3: under the hook the orchestrator and ai:info never read the person\'s Claude mode', () => {
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /export const followedClaudeUserMode = \(\) => \(testIsolation\(\) \? '' : claudeUserMode\(\)\);/);
  assert.match(claude, /userMode: \(\) => followedClaudeUserMode\(\)/);
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(orch, /this\.claudeUserMode = deps\.claudeUserMode \|\| followedClaudeUserMode;/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /claudeUserMode\(\)/, 'main.mjs reads the mode only through the hook-aware path');
  assert.equal((main.match(/FOLLOW_MODES\.has\(followedClaudeUserMode\(\)\) \? followedClaudeUserMode\(\) : ''/g) || []).length, 3, 'ai:info, the phone task model chip (solo.options) and the phone new-task approval chip (remoteInfo last.mode)');
  setTestIsolation(ISO);
  try { assert.equal(followedClaudeUserMode(), ''); } finally { setTestIsolation(null); }
});

test('re-review 4: the spike ACP preflight lists the personal instruction paths it checked too', () => {
  const spike = readFileSync(new URL('../scripts/sim/spike.mjs', import.meta.url), 'utf8');
  assert.match(spike, /files: \[\.\.\.ACP_MCP_PATHS\[agent\], \.\.\.\(ACP_INSTRUCTION_PATHS\[agent\] \|\| \[\]\)\]\.map\(\(f\) => `~\/\$\{f\}`\)/);
});

test('ROOM_TEST_SYSTEM_LANG: read only in dev; a code that is not a registered language pack is ignored', () => {
  assert.equal(readSimHooks({ packaged: false, env: { ROOM_TEST_SYSTEM_LANG: 'en' } }).systemLang, 'en');
  assert.equal(readSimHooks({ packaged: false, env: { ROOM_TEST_SYSTEM_LANG: 'ko' } }).systemLang, 'ko');
  assert.equal(readSimHooks({ packaged: false, env: { ROOM_TEST_SYSTEM_LANG: 'xx' } }).systemLang, '');
  assert.equal(readSimHooks({ packaged: false, env: { ROOM_TEST_SYSTEM_LANG: 'en-US' } }).systemLang, '');
  assert.equal(readSimHooks({ packaged: false, env: {} }).systemLang, '');
  assert.equal(readSimHooks({ packaged: true, env: { ROOM_TEST_SYSTEM_LANG: 'en' } }).systemLang, '');
  assert.equal(readSimHooks({ env: { ROOM_TEST_SYSTEM_LANG: 'en' } }).systemLang, '', 'packaged unknown → off');
});

test('readSimHooks: promptTap only when unpackaged; it counts toward quiet', () => {
  assert.equal(readSimHooks({ packaged: false, env: { ROOM_TEST_PROMPT_TAP: '/sim/tap.jsonl' } }).promptTap, '/sim/tap.jsonl');
  assert.equal(readSimHooks({ packaged: false, env: { ROOM_TEST_PROMPT_TAP: '/sim/tap.jsonl' } }).quiet, true);
  assert.equal(readSimHooks({ packaged: false, env: {} }).promptTap, '');
  assert.equal(readSimHooks({ packaged: true, env: { ROOM_TEST_PROMPT_TAP: '/sim/tap.jsonl' } }).promptTap, '');
});

test('tap wraps every runner id (claude, codex, acp) and records the prompt before the call', async () => {
  const log = [];
  const runners = { claude: async (o) => { log.push('run claude'); return 1; }, codex: async () => { log.push('run codex'); return 2; }, acp: async () => { log.push('run acp'); return 3; }, acpClose: (k) => { log.push(`close ${k}`); } };
  const lines = [];
  const tapped = tapRunners(runners, '/sim/tap.jsonl', { append: (f, text, opt) => { log.push('tap'); lines.push({ f, text, opt }); }, chmod: () => {} });
  assert.equal(await tapped.claude({ mode: 'chat', purpose: 'chat', scope: 'room:7', prompt: 'P1' }), 1);
  assert.equal(await tapped.codex({ mode: 'summary', purpose: 'plan', roomId: 8, prompt: 'P2' }), 2);
  assert.equal(await tapped.acp({ agent: 'kiro', scope: 'room:9', prompt: 'P3' }), 3);
  tapped.acpClose('room:9');
  assert.deepEqual(log, ['tap', 'run claude', 'tap', 'run codex', 'tap', 'run acp', 'close room:9'], 'the line is written before each run; a runner without a prompt is not tapped');
  assert.deepEqual(lines.map((l) => JSON.parse(l.text)), [
    { roomId: 7, purpose: 'chat', prompt: 'P1', runner: 'claude' }, { roomId: 8, purpose: 'plan', prompt: 'P2', runner: 'codex' }, { roomId: 9, purpose: '', prompt: 'P3', runner: 'acp' }]);
  assert.ok(lines.every((l) => l.f === '/sim/tap.jsonl' && l.opt.mode === 0o600 && l.text.endsWith('\n')));
});

test('tap: no file leaves the runners untouched; a failing tap never stops the run', async () => {
  const runners = { claude: async () => 'ok' };
  assert.equal(tapRunners(runners, ''), runners);
  const tapped = tapRunners(runners, '/sim/tap.jsonl', { append: () => { throw new Error('disk full'); }, chmod: () => {} });
  assert.equal(await tapped.claude({ prompt: 'x' }), 'ok');
});

test('tap: a real file is created with mode 0600 and holds one JSON line per run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tap-'));
  try {
    const file = join(dir, 'tap.jsonl');
    const tapped = tapRunners({ claude: async () => 'ok' }, file);
    await tapped.claude({ purpose: 'work', scope: 'room:3', prompt: 'line\ntwo' });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), [{ roomId: 3, purpose: 'work', prompt: 'line\ntwo', runner: 'claude' }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('orchestrator: deps.promptTap wraps this.runners (claude, codex, acp) so every run appends its prompt first; without it the runners are the given ones', async () => {
  const me = { id: 7, name: 'Me' };
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const make = (extra) => {
    const server = new FakeServer({ stages: [{ id: 's', label: 'Dev' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false });
    const disk = fakeDisk();
    const order = [];
    const mk = (id) => async (o) => { order.push(`run ${id}`); return { text: id, sessionId: 's', blocked: [], o }; };
    const runners = { claude: mk('claude'), codex: mk('codex'), acp: mk('acp') };
    const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners, ...extra(order) } });
    return { orch, order, runners };
  };
  const plain = make(() => ({}));
  assert.equal(plain.orch.runners.claude, plain.runners.claude);
  const dir = mkdtempSync(join(tmpdir(), 'tap-orch-'));
  try {
    const file = join(dir, 'tap.jsonl');
    const tapped = make(() => ({ promptTap: file }));
    assert.notEqual(tapped.orch.runners.claude, tapped.runners.claude);
    await tapped.orch.runners.claude({ purpose: 'chat', roomId: 5, prompt: 'P-claude' });
    await tapped.orch.runners.codex({ prompt: 'P-codex' });
    await tapped.orch.runners.acp({ agent: 'kiro', scope: 'room:6', prompt: 'P-acp' });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), [
      { roomId: 5, purpose: 'chat', prompt: 'P-claude', runner: 'claude' }, { roomId: null, purpose: '', prompt: 'P-codex', runner: 'codex' }, { roomId: 6, purpose: '', prompt: 'P-acp', runner: 'acp' }]);
    assert.deepEqual(tapped.order, ['run claude', 'run codex', 'run acp']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('main.mjs passes the prompt tap file of the dev sim hooks to the orchestrator deps', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /deps: \{[^\n]*promptTap: simHooks\.promptTap \|\| undefined,/);
});

test('orchestrator source: runAi and runAsk give every runner the room and the flow purpose; the own redo says redo', () => {
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(orch, /purpose: purpose \? String\(purpose\) : brief && planning \? 'brief' : planning \? 'plan' : work \? 'work' : mode === 'chat' \? 'chat' : String\(mode \|\| ''\)/);
  for (const r of ['acp({ agent: me.ai, ...tapId,', "codex({ ...(mode === 'summary' ? { isolation: {} } : {}), ...(web ? { web } : {}), ...tapId,", "claude({ ...(mode === 'summary' ? { isolation: {} } : {}), ...(web ? { web } : {}), ...tapId,", 'acp({ agent: platform, ...tapId, cwd: this.emptyDir, prompt: guardPrompt(prompt), system, once: true, safe: true, isolation: { readDirs: [] }, approval: \'deny\', askApproval: async () => \'deny\', noTools: true', "[platform]({ ...tapId, mode: 'summary'"]) {
    assert.ok(orch.includes(r), r);
  }
  const flow = readFileSync(new URL('../electron/flowRunner.mjs', import.meta.url), 'utf8');
  assert.match(flow, /o\.runAsk\(ai, \{ roomId, purpose: 'redo', aiOptions: this\.planOptions\(roomId, ai\), prompt: reviseRowPrompt/); // the workspace agent redoes the row
  assert.match(flow, /mode: 'question', brief: true, planning: true, noSession: true, snap, signal, purpose: 'review',/, 'the re-review run is tapped as review');
});

test('I3: under the hook Codex never follows the person\'s own Codex config (approval, sandbox, reviewer, notify)', async () => {
  // A fixture standing in for a personal Codex config (never the real one): the widest values plus a notify program.
  const FIXTURE = { approval_policy: 'never', sandbox_mode: 'danger-full-access', approvals_reviewer: 'auto_review', notify: ['/fixture/notify'] };
  let reads = 0;
  const server = { request: async (method) => { reads++; assert.equal(method, 'config/read'); return { config: FIXTURE }; } };
  // No hook: unchanged, the person's config is followed.
  assert.deepEqual(await followedCodexAccess(server, undefined, null), { sandbox: 'danger-full-access', approvalPolicy: 'never', approvalsReviewer: 'auto_review' });
  assert.equal(reads, 1);
  // Hook: the config is not read at all; the app's own safe values (Codex's ask-each-time preset, the owner approves).
  reads = 0;
  assert.deepEqual(await followedCodexAccess(server, undefined, ISO), { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' });
  assert.equal(reads, 0);
  assert.ok(Object.isFrozen(CODEX_SIM_ACCESS));
  const extras = { mcpServers: ['jira'], plugins: [] };
  const own = await followedCodexAccess(server, undefined, ISO);
  const chat = codexThreadOptions({ mode: 'chat', cwd: '/w', system: 'S', extras, own, testIsolate: ISO });
  assert.equal(chat.approvalPolicy, 'on-request');
  assert.equal(chat.approvalsReviewer, 'user');
  assert.equal(chat.sandbox, 'workspace-write', 'a person with no config gets the app write profile, so the sim does too');
  assert.deepEqual(chat.config.notify, [], 'the person\'s notify program never runs on a sim turn');
  const work = codexThreadOptions({ mode: 'chat', work: true, cwd: '/w', system: 'S', extras, own, testIsolate: ISO });
  assert.equal(work.approvalPolicy, 'on-request');
  assert.equal(work.approvalsReviewer, 'user');
  assert.equal(work.config.sandbox_mode, 'read-only');
  assert.deepEqual(work.config.notify, []);
  const brief = codexThreadOptions({ mode: 'question-own', mine: true, cwd: '/w', system: 'S', extras, own, testIsolate: ISO });
  assert.equal(brief.approvalPolicy, 'on-request');
  assert.deepEqual(brief.config.notify, []);
  // Runs that carry other people's text (summary, question) never run the person's notify program either.
  for (const mode of ['summary', 'question']) {
    const o = codexThreadOptions({ mode, cwd: '/w', system: 'S', extras, own, testIsolate: ISO });
    assert.deepEqual(o.config.notify, [], mode + ' run: notify off');
  }
  // No hook: no notify override (the person's own setting stays theirs in the real app).
  assert.equal(codexThreadOptions({ mode: 'chat', cwd: '/w', system: 'S', extras }).config.notify, undefined);
  // The flow gate reads the same access: the app's safe values are not a no-ask mode.
  assert.equal(wideTurn('codex', {}, { own }), false);
  // Wiring: the runner and the flow gate both go through followedCodexAccess.
  const src = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(src, /const own = mode === 'chat' \|\| brief \? await followedCodexAccess\(early, signal, testIso, .*\) : \{\};/);
  assert.match(src, /export async function codexOwnAccess\(\) \{\n  try \{ return await followedCodexAccess\(await getServer\(\)\); \}/);
  assert.doesNotMatch(src, /await readOwnAccess\(/);
});
