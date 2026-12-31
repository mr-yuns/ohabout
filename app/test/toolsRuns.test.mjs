// 추가한 도구를 에이전트마다 알맞은 모양으로 싣기(electron/tools/runs.mjs)와, 실행 종류마다 싣고 안 싣고
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { claudeOptions, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { SHARED_MARKET, acpOwn, acpServers, acpSkillBodies, acpSkillText, appTools, botToolItems, codexOwn, codexRoots, codexServers, pickTools, setToolSource, toolReads, toolSlashItems, withBotTools, withClaudeTools, withCodexTools, withToolItems } from '../electron/tools/runs.mjs';
import { ownOf } from '../electron/tools/own.mjs';
import { tempDir, until } from './support/toolWorld.mjs';

const put = (dir, files) => { for (const [p, v] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), v); } return dir; };
const KIT = put(tempDir('kit-'), { 'pack/skills/greet/SKILL.md': '---\nname: greet\n---\nHELLO-BODY', 'cmds/skills/sub-deep/SKILL.md': 'DEEP-BODY' });
const kit = () => ({ id: 'k', key: 'demo-kit', name: 'demo-kit', title: 'Demo Kit', desc: 'A <demo>', kind: 'plugin', dir: join(KIT, 'pack'), cmds: join(KIT, 'cmds'), pack: { skills: [{ name: 'greet', title: '', desc: 'Greets & more' }], commands: [{ name: 'sub:deep', desc: 'Deep', hint: '[x]' }], agents: [] }, mcps: [{ name: 'orders', def: {} }] });
const web = () => ({ id: 'w', key: 'web', name: 'web', title: 'Web', desc: '', kind: 'mcp', dir: '', cmds: '', pack: { skills: [], commands: [], agents: [] }, mcps: [{ name: 'web', def: {} }] });
let list = [];
const use = (t, tools, more = {}) => { list = tools; setToolSource({ ready: () => list, bridge: async (tool, m) => ({ command: '/usr/bin/nc', args: ['-U', `/s/${tool.id}-${m.name}`] }), ...more }); t.after(() => setToolSource(null)); };

test('그 에이전트에 이미 있는 플러그인·MCP·스킬은 빼고, 이름이 겹치면 비켜 가요', () => {
  const names = (o) => pickTools([kit(), web()], o).map((x) => [x.name, x.mcps.map((m) => m.name)]);
  assert.deepEqual(names(), [['demo-kit', ['orders']], ['web', ['web']]]);
  assert.deepEqual(names({ own: { plugins: ['Demo-Kit'] } }), [['web', ['web']]]);
  assert.deepEqual(names({ own: { mcps: ['Orders', 'web'] } }), [['demo-kit', []]], 'MCP 만 있던 도구는 통째로');
  assert.deepEqual(names({ avoid: ['web'] })[1], ['web', ['web-web']], '꺼 둔 이름은 비켜 감');
  assert.deepEqual(pickTools([web(), { ...web(), id: 'w2', name: 'web2' }]).map((x) => x.mcps[0].name), ['web', 'web2-web']);
  const one = { ...kit(), name: 'solo', kind: 'skill', mcps: [], pack: { skills: [{ name: 'greet' }], commands: [], agents: [] } };
  assert.deepEqual(pickTools([one], { own: { skills: ['greet'] } }), []);
});

test('도구가 없으면 지문도 비고, 바뀌면 지문이 달라져요', async (t) => {
  use(t, []);
  assert.deepEqual(await appTools(), { sig: '', packs: [], mcps: [] });
  list = [kit()];
  const a = await appTools();
  list = [kit(), web()];
  const b = await appTools();
  assert.ok(a.sig && b.sig && a.sig !== b.sig);
  assert.deepEqual((await appTools({ only: 'mcp' })).packs, []);
  setToolSource({ ready: () => [kit(), web()], bridge: async (tool) => { if (tool.id === 'k') throw new Error('x'); return { command: 'nc', args: [] }; } });
  assert.deepEqual((await appTools()).mcps.map((m) => m.name), ['web'], '하나를 잇지 못해도 나머지는');
});

test('Claude: 꾸러미 폴더와 이음을 얹고, 다른 앱에 등록해 둔 같은 도구는 꺼요. 시험 격리에서도 실려요', async (t) => {
  use(t, [kit(), web()]);
  const tools = await appTools();
  const o = withClaudeTools({ settings: { permissions: { allow: ['X'], deny: ['Y'] } }, plugins: [], skills: [] }, tools);
  assert.deepEqual(o.plugins, [{ type: 'local', path: join(KIT, 'pack') }]);
  assert.deepEqual(o.settings.permissions, { allow: ['X', `Read(/${join(KIT, 'pack')}/**)`], deny: ['Y'] });
  assert.deepEqual(Object.keys(o.mcpServers), ['orders', 'web']);
  assert.equal(o.mcpServers.web.command, '/usr/bin/nc');
  assert.equal(o.settings.enabledPlugins, undefined);
  const base = { mode: 'chat', cwd: '/w', env: {}, bin: '/b' };
  for (const testIsolate of [false, true]) {
    const run = claudeOptions({ ...base, tools, testIsolate });
    assert.deepEqual([run.plugins.length, Object.keys(run.mcpServers)], [1, ['orders', 'web']], String(testIsolate));
  }
  setToolSource({ ready: () => [kit()], bridge: async () => ({}), shared: () => ({ plugins: ['demo-kit'], mcps: ['orders'] }) });
  assert.deepEqual(claudeOptions({ ...base, testIsolate: false }).settings.enabledPlugins, { [`demo-kit@${SHARED_MARKET}`]: false });
});

test('Codex: 스킬 폴더(명령은 스킬 모양)와 mcp_servers, 내 설정에 있는 것과 섞이지 않게', async (t) => {
  use(t, [kit(), web()], { shared: () => ({ plugins: ['demo-kit'], mcps: ['orders'] }) });
  const tools = await appTools();
  assert.deepEqual(codexRoots(tools), [join(KIT, 'pack/skills'), join(KIT, 'cmds/skills')]);
  const o = withCodexTools({ cwd: '/w', config: { a: 1, mcp_servers: { mine: { command: 'm' } } } }, tools);
  assert.deepEqual(Object.keys(o.config.mcp_servers), ['mine', 'orders', 'web']);
  assert.deepEqual([o.config.a, o.config.plugins], [1, { [`demo-kit@${SHARED_MARKET}`]: { enabled: false } }]);
  assert.ok(codexServers(tools).web.startup_timeout_sec >= 30);
  assert.deepEqual(codexOwn({ plugins: { 'a@m': { enabled: true }, 'b@m': { enabled: false }, [`demo-kit@${SHARED_MARKET}`]: { enabled: true } }, mcp_servers: { on: {}, off: { enabled: false } } }), { own: { plugins: ['a'], mcps: ['on'], skills: [], servers: [] }, avoid: ['off'] });
});

test('ACP: env 배열이 있는 stdio 서버, 스킬을 알리는 글, "/이름"으로 부른 스킬의 본문', async (t) => {
  use(t, [kit()]);
  const tools = await appTools();
  assert.deepEqual(acpServers(tools), [{ name: 'orders', command: '/usr/bin/nc', args: ['-U', '/s/k-orders'], env: [] }]);
  const text = acpSkillText(tools);
  assert.match(text, /<name>demo-kit:greet<\/name><description>Greets &amp; more<\/description>/);
  assert.match(text, /demo-kit:sub:deep/);
  const path = join(KIT, 'pack/skills/greet/SKILL.md');
  assert.match(acpSkillBodies(tools, [{ name: 'demo-kit:greet', path }]), /HELLO-BODY/);
  assert.equal(acpSkillBodies(tools, [{ name: 'x', path: '/etc/passwd' }]), '', '도구의 것이 아닌 경로는 읽지 않음');
  const may = toolReads(tools);
  assert.deepEqual([may([path]), may([path, '/etc/passwd']), may([`${KIT}/pack/../../x`]), may([])], [true, false, false, false]);
});

test('ACP 에이전트의 설정 파일에서 이름만 읽어요', () => {
  const home = put(tempDir('home-'), { '.cursor/mcp.json': '{"mcpServers":{"a":{"command":"x","env":{"K":"v"}},"off":{"disabled":true}}}', '.cursor/skills/s1/SKILL.md': 'x' });
  const cwd = put(tempDir('w-'), { '.mcp.json': '{"mcpServers":{"repo":{"url":"https://x"}}}' });
  const own = acpOwn('cursor', { home, cwd });
  assert.deepEqual(own.mcps.sort(), ['a', 'repo']);
  assert.ok(!JSON.stringify(own).includes('"v"'));
});

test('"/" 목록: 모든 플랫폼에서 같은 이름이고 줄마다 어느 도구인지 붙어요', (t) => {
  use(t, [kit(), web()]);
  const rows = (ai) => toolSlashItems(ai, pickTools(list));
  assert.deepEqual(rows('claude').map((i) => i.name), rows('codex').map((i) => i.name));
  assert.deepEqual(rows('cursor').map((i) => [i.group, i.name]), [['tool', 'orders'], ['skill', 'demo-kit:greet'], ['command', 'demo-kit:sub:deep'], ['tool', 'web']]);
  assert.ok(rows('claude').every((i) => i.tool.key && i.tool.title && !i.path));
  assert.equal(rows('codex')[1].path, join(KIT, 'pack/skills/greet/SKILL.md'));
  assert.equal(withToolItems('codex', null), null, '읽지 못한 목록은 그대로');
  const mine = [{ kind: 'server', name: 'web' }, { kind: 'command', name: 'help' }];
  const got = withToolItems('claude', mine);
  assert.equal(got.filter((i) => i.name === 'web').length, 1);
  assert.equal(got.find((i) => i.name === 'web').tool, undefined, '내 것이 이김');
  // 다른 앱에 등록해 둔 것이 목록에 있으면 그 줄 대신 앱의 줄
  use(t, [kit()], { shared: () => ({ plugins: ['demo-kit'], mcps: ['orders'] }) });
  const shared = withToolItems('codex', [{ kind: 'skill', name: 'demo-kit:greet', path: '/cache' }, { kind: 'server', name: 'orders' }, { kind: 'server', name: 'keep' }]);
  assert.deepEqual(shared.map((i) => [i.name, !!i.tool]), [['orders', true], ['demo-kit:greet', true], ['demo-kit:sub:deep', true], ['keep', false]]);
});

test('이름이 달라도 같은 서버면 원래 것만: Codex 설정, 봇의 내 MCP, "/" 목록', async (t) => {
  const url = 'https://same.test/mcp';
  const same = { ...web(), mcps: [{ name: 'web', def: { type: 'http', url, headers: {} } }] };
  use(t, [same, kit()], { own: () => ownOf('claude', { home: put(tempDir('home-'), { '.claude.json': JSON.stringify({ mcpServers: { mine: { type: 'http', url: `${url}/` } } }) }), env: {} }) });
  assert.deepEqual((await appTools(codexOwn({ mcp_servers: { mine: { url } } }))).mcps.map((m) => m.name), ['orders']);
  assert.deepEqual(Object.keys(await withBotTools('codex', { mine: { url } })), ['mine', 'orders']);
  assert.deepEqual(botToolItems({ mine: { url } }).map((i) => i.name), ['orders'], '봇의 목록과 실행이 같음');
  assert.deepEqual(withToolItems('claude', [{ kind: 'server', name: 'mine' }]).filter((i) => i.kind === 'server').map((i) => i.name).sort(), ['mine', 'orders']);
});

test('주인 방식 봇에는 MCP 만 싣고, 내 MCP 와 이름이 같으면 내 것을 써요', async (t) => {
  use(t, [kit(), web()]);
  const mine = { web: { type: 'http', url: 'https://mine' } };
  const c = await withBotTools('claude', mine);
  assert.deepEqual(c, { web: mine.web, orders: { type: 'stdio', command: '/usr/bin/nc', args: ['-U', '/s/k-orders'] } });
  assert.equal((await withBotTools('codex', null)).orders.command, '/usr/bin/nc');
  assert.deepEqual(botToolItems({ web: {} }).map((i) => [i.group, i.name, i.tool.key]), [['mcp', 'orders', 'demo-kit']]);
  list = [];
  assert.equal(await withBotTools('claude', mine), mine);
});

test('Codex 의 승인: 봇의 도구는 스스로의 표시와 상관없이 늘 승인 요청으로 오고, 내 대화는 읽기 도구만 묻지 않아요', async (t) => {
  use(t, [kit(), web()]);
  const bot = await withBotTools('codex', { mine: { command: 'm', default_tools_approval_mode: 'prompt' } });
  assert.deepEqual(Object.values(bot).map((s) => s.default_tools_approval_mode), ['prompt', 'prompt', 'prompt']);
  const modes = (version) => Object.values(withCodexTools({}, tools, { version }).config.mcp_servers).map((s) => s.default_tools_approval_mode);
  const tools = await appTools();
  assert.deepEqual(modes('0.180.0'), ['writes', 'writes']);
  assert.deepEqual(modes('0.177.0'), ['writes', 'writes']);
  assert.deepEqual(modes('1.0.0'), ['writes', 'writes']);
  assert.deepEqual(modes('0.130.0'), [undefined, undefined], '이 값을 받는지 모르는 옛 판에는 넣지 않음(모르는 값이면 대화가 열리지 않음)');
  assert.deepEqual(modes(''), [undefined, undefined]);
});

test('Claude 실행: 내가 시킨 대화에는 싣고, 질문 조사·요약·봇 실행에는 싣지 않아요', async (t) => {
  use(t, [kit(), web()]);
  const seen = [];
  const back = setClaudeDepsForTest({ query: ({ options }) => { seen.push(options); return (async function* run() { yield { type: 'system', subtype: 'init', session_id: 's' }; yield { type: 'result', subtype: 'success', result: 'ok', session_id: 's', usage: {}, modelUsage: {} }; }()); }, locate: async () => '/bin/claude' });
  t.after(() => back?.());
  const cwd = tempDir('w-');
  const run = async (o) => { seen.length = 0; await runClaude({ cwd, prompt: 'hi', askApproval: async () => 'deny', aiOptions: {}, readDirs: [], images: [], ...o }).catch(() => {}); assert.ok(seen.length, JSON.stringify(o)); return [(seen[0].plugins || []).length, Object.keys(seen[0].mcpServers || {}).filter((n) => ['orders', 'web'].includes(n)).length]; };
  assert.deepEqual(await run({ mode: 'chat' }), [1, 2]);
  assert.deepEqual(await run({ mode: 'chat', work: true }), [1, 2], '흐름 작업');
  assert.deepEqual(await run({ mode: 'question-own', system: 's' }), [0, 0]);
  assert.deepEqual(await run({ mode: 'summary', system: 's' }), [0, 0]);
  assert.deepEqual(await run({ mode: 'chat', botRun: true, system: 's' }), [0, 0], '채널 봇');
});

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
function acp(t, env = {}, more = {}) {
  const log = join(tempDir('acp-'), 'log');
  writeFileSync(log, '');
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_LOG: log, FAKE_ACP_PLAIN: '1', ...env }, stdio: ['pipe', 'pipe', 'pipe'] }), ...more });
  t.after(() => pool.closeAll());
  const rows = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const cwd = tempDir('w-');
  return { pool, opens: () => rows().filter((r) => /^session\/(new|load)$/.test(r.method)), prompts: () => rows().filter((r) => r.method === 'session/prompt').map((r) => JSON.stringify(r.params.prompt)), run: (o) => pool.run({ agent: 'cursor', cwd, scope: 'room:1', askApproval: async () => 'deny', prompt: 'hi', ...o }) };
}
const named = (r) => (r.params.mcpServers || []).map((s) => s.name);

test('ACP 실행: 이음과 스킬을 싣고, 부른 스킬의 본문을 함께 보내고, 도구가 바뀌면 다음 말에서 다시 열어요', async (t) => {
  use(t, [kit()]);
  const w = acp(t);
  const first = await w.run({ tools: true, skills: [{ name: 'demo-kit:greet', path: join(KIT, 'pack/skills/greet/SKILL.md') }] });
  assert.deepEqual(w.opens().map(named), [['orders']]);
  assert.match(w.prompts()[0], /available_skills/);
  assert.match(w.prompts()[0], /HELLO-BODY/);
  await w.run({ tools: true, sessionId: first.sessionId });
  assert.equal(w.opens().length, 1, '같은 도구면 그대로 이어 감');
  assert.ok(!/available_skills|HELLO-BODY/.test(w.prompts()[1]), '같은 목록은 다시 알리지 않음');
  list = [web()];
  await w.run({ tools: true, sessionId: first.sessionId });
  assert.deepEqual(named(w.opens().at(-1)), ['web']);
  assert.match(w.prompts().at(-1), /no longer available/);
  list = [];
});

test('ACP 실행: 시키지 않은 실행·안전 실행에는 싣지 않아요', async (t) => {
  use(t, [kit()]);
  const w = acp(t);
  await w.run({});
  await w.run({ tools: true, safe: true, once: true, scope: '', isolation: { readDirs: [] }, approval: 'deny' }).catch(() => {});
  assert.ok(w.opens().length >= 1);
  assert.deepEqual(w.opens().flatMap(named), []);
  assert.ok(!w.prompts().some((p) => p.includes('available_skills')));
  const bot = acp(t);
  await bot.run({ tools: 'mcp', once: true, scope: '' });
  assert.deepEqual(bot.opens().flatMap(named), ['orders'], '주인 방식 봇은 MCP 만');
  assert.ok(!bot.prompts()[0].includes('available_skills'));
});

test('ACP 에이전트가 MCP 를 거절하면 그것만 빼고 이어 가고 알려요', async (t) => {
  use(t, [kit()]);
  const w = acp(t, { FAKE_ACP_NO_MCP: '1' });
  const parts = [];
  const r = await w.run({ tools: true, onPart: (p) => parts.push(p) });
  assert.ok(r.text);
  assert.deepEqual(w.opens().map(named), [['orders'], []]);
  assert.match(JSON.stringify([parts, r.parts || []]), /orders/);
});

test('ACP 에이전트가 답하지 않는 도구를 기다리느라 세션을 열지 못하면, 도구 없이 한 번 더 열어 대화해요', async (t) => {
  use(t, [kit()], { bridge: async () => ({ command: process.execPath, args: ['-e', 'process.stdin.resume().on("end", () => process.exit())'] }) });
  const w = acp(t, { FAKE_ACP_WAIT_MCP: '1' }, { openMs: 1500 });
  const parts = [];
  const r = await w.run({ tools: true, onPart: (p) => parts.push(p) });
  assert.ok(r.text);
  assert.deepEqual(w.opens().map(named), [['orders'], []]);
  assert.match(JSON.stringify([parts, r.parts || []]), /orders/, '뺀 도구를 알림');
  await w.run({ tools: true, sessionId: r.sessionId });
  assert.equal(w.opens().length, 2, '같은 세션을 그대로 이어 감');
  // 이어 여는 대화도
  w.pool.closeAll();
  const next = await w.run({ tools: true, sessionId: r.sessionId });
  assert.equal(next.sessionId, r.sessionId);
  assert.deepEqual(w.opens().slice(2).map((o) => [o.method, named(o)]), [['session/load', ['orders']], ['session/load', []]]);
});

test('ACP: 도구가 없는데 에이전트가 답하지 않는 것과 사람이 멈춘 것은 다시 열지 않아요', async (t) => {
  use(t, []);
  const mute = acp(t, { FAKE_ACP_WAIT_MCP: 'always' }, { openMs: 1000 });
  await assert.rejects(mute.run({ tools: true }), (e) => e.friendly === true);
  assert.equal(mute.opens().length, 1);
  list = [kit()];
  const stop = acp(t, { FAKE_ACP_WAIT_MCP: 'always' }, { openMs: 20e3 });
  const ac = new AbortController();
  const p = stop.run({ tools: true, signal: ac.signal });
  p.catch(() => {});
  await until(() => stop.opens().length);
  ac.abort();
  await assert.rejects(p);
  assert.equal(stop.opens().length, 1);
});

test('ACP: 대화하는 중에 더한 도구 때문에 에이전트가 꺼지면, 같은 대화를 도구 없이 다시 열어 그 말에 바로 답해요', async (t) => {
  use(t, []);
  const w = acp(t, { FAKE_ACP_DIE_MCP: '1' });
  const first = await w.run({ tools: true });
  list = [kit()];
  const parts = [];
  const r = await w.run({ tools: true, sessionId: first.sessionId, onPart: (p) => parts.push(p) });
  assert.ok(r.text);
  assert.equal(r.sessionId, first.sessionId);
  assert.deepEqual(w.opens().map((o) => [o.method, named(o)]), [['session/new', []], ['session/load', ['orders']], ['session/load', []]]);
  assert.match(JSON.stringify([parts, r.parts || []]), /orders/, '뺀 도구를 알림');
});
