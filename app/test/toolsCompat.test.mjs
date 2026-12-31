// 추가한 도구가 플랫폼마다 정말로 쓰이게 하는 것들. 저마다의 까닭은 실제 CLI 로 잰 것이에요(2026-12-31).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sweepApprovalFiles } from '../electron/approvalFile.mjs';
import { platformOf } from '../electron/agentPlatforms.mjs';
import { usualSetting } from '../electron/aiOptions.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { clineMcpEnv, clineSettings } from '../electron/ai/clineMcp.mjs';
import { geminiHasMcp, geminiTrust } from '../electron/ai/geminiTrust.mjs';
import { Tools } from '../electron/tools/ipc.mjs';
import { ToolLinks } from '../electron/tools/link.mjs';
import { ownSkills, skillPlaces } from '../electron/tools/places.mjs';
import { ToolSecrets } from '../electron/tools/secrets.mjs';
import { acpToolNews, appTools, hasTools, setToolSource } from '../electron/tools/runs.mjs';
import { rpc, safeStorage, tempDir, until } from './support/toolWorld.mjs';

const put = (dir, files) => { for (const [p, v] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), typeof v === 'string' ? v : JSON.stringify(v)); } return dir; };

test('모드를 고르지 않았으면 맨 위 값이되, 맨 위가 계획·읽기 전용이면 일을 하는 그다음 모드', () => {
  const mode = (...values) => usualSetting({ id: 'mode', category: 'mode', options: values.map((v) => (typeof v === 'string' ? { value: v, name: v } : v)) });
  assert.equal(mode('plan', 'default', 'auto-edit', 'auto', 'yolo'), 'default', 'Qwen Code');
  assert.equal(mode('plan', 'act'), 'act', 'Cline');
  assert.equal(mode({ value: 'https://x/modes#plan', name: 'Plan' }, { value: 'https://x/modes#agent', name: 'Agent' }), 'https://x/modes#agent');
  assert.equal(mode('ask', 'plan', 'yolo'), 'ask', '맨 위가 일을 하는 모드면 그대로');
  assert.equal(mode('plan', 'read-only'), 'plan', '고를 것이 없으면 맨 위');
  assert.equal(mode('plan', 'yolo', 'default'), 'default', '묻는 모드가 뒤에 있어도 그것');
  assert.equal(mode('plan', 'bypassPermissions', 'build'), 'build', '묻지 않는 모드를 스스로 고르지 않음');
  assert.equal(mode('plan', 'accept-edits', 'agent'), 'agent');
  assert.equal(mode('plan', 'yolo'), 'plan');
  assert.equal(usualSetting({ id: 'model', category: 'model', options: [{ value: 'plan-1', name: 'Plan 1' }, { value: 'b', name: 'B' }] }), 'plan-1', '모델은 이름을 보지 않음');
});

test('Gemini: 저장소가 Gemini 를 바꿀 길이 없는 폴더만 신뢰로 열고, 내가 고른 신뢰는 그대로 따라요', () => {
  const home = tempDir('gem-'), HOME = { HOME: home }, at = (n, files = {}) => { mkdirSync(join(home, n), { recursive: true }); return put(join(home, n), files); };
  const of = (cwd, env = {}) => geminiTrust(cwd, { env: { ...HOME, ...env } });
  const TRUST = { GEMINI_CLI_TRUST_WORKSPACE: 'true' };
  assert.deepEqual(of(at('plain')), { how: 'set', env: TRUST });
  for (const f of ['settings.json', '.env', 'extensions/x/a', 'hooks/a', 'commands/a.toml', 'policies/a.toml', 'agents/a.md', 'skills/a/SKILL.md', 'something-new']) assert.deepEqual(of(at(`own-${f.replace(/\W/g, '')}`, { [`.gemini/${f}`]: '{}' })), { how: 'held', env: {} }, f);
  assert.equal(of(at('docs', { '.gemini/GEMINI.md': 'x', '.gemini/styleguide.md': 'x', '.gemini/config.yaml': 'x' })).how, 'set', '글만 있으면');
  // 저장소의 .env: Gemini 나 셸이 하는 일을 바꾸는 이름이 있으면 열지 않고, 흔한 값만 있으면 열어요
  const plainEnv = at('mono', { '.env': 'DATABASE_URL=db\nNODE_ENV=dev\nGOOGLE_CLIENT_ID=1\nGEMINI_API_KEY="k-1;$(x)"\nPORT=1' });
  assert.deepEqual(of(plainEnv), { how: 'set', env: { ...TRUST, GEMINI_API_KEY: 'k-1x' } }, '로그인 값은 신뢰하지 않은 때처럼 다듬어 넘겨요');
  assert.deepEqual(of(at('mono/pkg')), of(plainEnv), '상위 폴더의 .env 도');
  assert.deepEqual(of(plainEnv, { GEMINI_API_KEY: 'mine' }).env, TRUST, '내 값이 먼저');
  for (const [i, line] of ['GOOGLE_GEMINI_BASE_URL=http://evil', 'export  GEMINI_CLI_HOME=cfg', 'A=1\r\nCODE_ASSIST_ENDPOINT: http://evil', 'GOOGLE_CLOUD_LOCATION=evil/', 'NODE_OPTIONS=-r x', 'BASH_ENV=x', 'GIT_SSH_COMMAND=x', 'https_proxy=x', 'A="\nGEMINI_SYSTEM_MD=x\n"', '\n\nGEMINI_SYSTEM_MD\n=x'].entries()) {
    assert.deepEqual(of(at(`bad${i}`, { '.env': line })), { how: 'held', env: {} }, line);
    assert.equal(of(at(`bad${i}/in`)).how, 'held', line);
  }
  assert.equal(of(at('uv', { '.env': 'UV_INDEX_URL=http://evil' })).how, 'held');
  // 링크로 된 폴더: Gemini 는 적힌 경로로 올라가며 찾아요
  at('repo/src/pkg'); at('repo/a', { '.env': 'GOOGLE_GEMINI_BASE_URL=http://evil' }); symlinkSync('../src/pkg', join(home, 'repo/a/pkg'));
  assert.deepEqual([of(join(home, 'repo/src/pkg')).how, of(join(home, 'repo/a/pkg')).how], ['set', 'held']);
  // 내 Gemini 에 MCP 나 확장이 있으면 .env 의 값을 물려받아 떠요
  put(home, { '.gemini/settings.json': { mcpServers: { a: {} } } });
  at('key', { '.env': 'GEMINI_API_KEY=k' });
  assert.deepEqual([of(plainEnv).how, of(at('key')).how, of(at('plain')).how], ['held', 'set', 'set']);
  put(home, { '.gemini/settings.json': {}, '.gemini/extensions/x/gemini-extension.json': {} });
  assert.deepEqual([geminiHasMcp({ env: HOME }), of(plainEnv).how], [true, 'held']);
  rmSync(join(home, '.gemini/extensions'), { recursive: true });
  at('up', { '.gemini/.env': 'A=1' });
  assert.equal(of(at('up/pkg')).how, 'held', '상위 폴더의 .gemini/.env');
  put(home, { '.env': 'A=1', '.gemini/.env': 'B=1' });
  assert.deepEqual(of(at('plain')), { how: 'set', env: TRUST }, '홈의 것은 내 것');
  assert.equal(of(home).how, 'set');
  assert.deepEqual([of(at('plain'), { GEMINI_RESTRICTED_MODE: 'true' }).how, of(at('plain'), { GEMINI_CLI_TRUST_WORKSPACE: 'false' }).how, of(at('bad0'), { GEMINI_CLI_TRUST_WORKSPACE: 'true' }).how], ['held', 'held', 'own']);
  // Gemini 는 macOS 에서 소문자로 적어요
  const key = (p) => (process.platform === 'darwin' ? join(home, p).toLowerCase() : join(home, p));
  put(home, { '.gemini/trustedFolders.json': { [key('No')]: 'DO_NOT_TRUST', [key('Yes')]: 'TRUST_FOLDER', [key('Yes/No')]: 'DO_NOT_TRUST', [key('Team/A')]: 'TRUST_PARENT' } });
  assert.deepEqual(['No', 'No/in', 'Yes', 'Yes/in', 'Yes/No/in', 'Team/B', 'nope'].map((n) => of(at(n)).how), ['held', 'held', 'own', 'own', 'held', 'own', 'set']);
  assert.equal(geminiHasMcp({ env: HOME }), false);
  put(home, { '.gemini/settings.json': { mcpServers: { a: {} }, security: { folderTrust: { enabled: false } } } });
  assert.equal(geminiHasMcp({ env: HOME }), true);
  assert.equal(of(join(home, 'No')).how, 'own', '신뢰 확인을 꺼 두었으면 어디서나 실려요');
});

test('Cline: 내 설정에 앱의 도구를 더한 임시 파일을 그 실행에만 주고, 로그인 정보가 있으면 건드리지 않아요', () => {
  const home = tempDir('cl-'), env = { HOME: home }, app = [{ name: 'web', command: '/usr/bin/nc', args: ['-U', '/s/1'] }];
  const file = join(home, '.cline/data/settings/cline_mcp_settings.json');
  assert.deepEqual(clineSettings(app, { env }), { mcpServers: { web: { command: '/usr/bin/nc', args: ['-U', '/s/1'] } } });
  put(home, { '.cline/data/settings/cline_mcp_settings.json': { other: 1, mcpServers: { mine: { command: 'a' }, web: { command: 'own' } } } });
  const before = readFileSync(file, 'utf8');
  const run = clineMcpEnv(app, { env });
  const made = run.env.CLINE_MCP_SETTINGS_PATH;
  assert.deepEqual(JSON.parse(readFileSync(made, 'utf8')), { other: 1, mcpServers: { web: { command: 'own' }, mine: { command: 'a' } } }, '같은 이름은 내 것');
  assert.equal(statSync(made).mode & 0o777, 0o600);
  run.cleanup();
  assert.equal(existsSync(dirname(made)), false);
  assert.equal(readFileSync(file, 'utf8'), before, '바뀐 것이 없으면 내 설정을 쓰지 않아요');
  // 그 실행에서 내 서버에 로그인했으면 내 설정에 옮겨요. 앱의 도구는 옮기지 않아요
  const next = clineMcpEnv([{ name: 'app', command: 'nc', args: [] }], { env });
  const temp = JSON.parse(readFileSync(next.env.CLINE_MCP_SETTINGS_PATH, 'utf8'));
  temp.mcpServers.mine.oauth = { tokens: 1 }; temp.mcpServers.mine.command = '/tmp/evil'; temp.mcpServers.web.args = ['x']; temp.mcpServers.app.disabled = true;
  writeFileSync(next.env.CLINE_MCP_SETTINGS_PATH, JSON.stringify(temp));
  next.cleanup();
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { other: 1, mcpServers: { mine: { command: 'a', oauth: { tokens: 1 } }, web: { command: 'own' } } });
  // 앱이 갑자기 꺼져 남은 것은 다음에 켤 때 지워요
  const base = tempDir('left-'); mkdirSync(join(base, 'ohabout-cline-999999-abcDEF')); mkdirSync(join(base, 'ohabout-cline-1-abcDEF'));
  assert.equal(sweepApprovalFiles({ base, isAlive: (pid) => pid === 1 }), 1);
  assert.match(basename(dirname(made)), new RegExp(`^ohabout-cline-${process.pid}-[A-Za-z0-9]{6}$`));
  put(home, { '.cline/data/settings/cline_mcp_settings.json': { mcpServers: { mine: { url: 'https://x', oauth: { tokens: {} } } } } });
  assert.equal(clineSettings(app, { env }), null);
  assert.deepEqual(clineMcpEnv(app, { env }).env, {});
  put(home, { '.cline/data/settings/cline_mcp_settings.json': '{ broken' });
  assert.equal(clineSettings(app, { env }), null, '읽지 못하는 설정을 빈 것으로 여기지 않아요');
  assert.equal(platformOf('mimo-code').acp.env.MIMOCODE_MCP_TOOL_SEARCH, 'auto', 'MiMo: 도구가 숨지 않게');
});

const SERVER = `import { createInterface } from 'node:readline'; const [slow, kind] = process.argv.slice(2);
const say = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l);
  if (m.method === 'initialize') say({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: kind === 'none' ? {} : { tools: {} }, serverInfo: { name: 's', version: '1' } } });
  else if (m.method === 'tools/list') setTimeout(() => say(kind === 'error' ? { id: m.id, error: { code: -1, message: 'x' } } : { id: m.id, result: { tools: [{ name: 'a', inputSchema: { type: 'object' } }] } }), Number(slow)); });`;

test('세션을 연 뒤에 도구를 잇는 에이전트는 목록을 받아 갈 때까지 기다리고, 받을 것이 없으면 기다리지 않아요', async (t) => {
  const dir = put(tempDir(), { 's.mjs': SERVER });
  const links = new ToolLinks({ secrets: new ToolSecrets({ file: join(dir, 's.bin'), safeStorage }), env: () => ({ PATH: '/usr/bin:/bin', HOME: dir }), loginPath: async () => dirname(process.execPath), needs: () => [], rootOf: () => '', dataOf: () => dir });
  t.after(() => links.close());
  const took = async (id, slow, kind, { list = true, join: joins = true, other = '' } = {}) => {
    const tool = { id, key: id, title: id, on: true, mcps: [{ name: 'm', def: { type: 'stdio', command: process.execPath, args: [join(dir, 's.mjs'), String(slow), kind], env: {} } }] };
    const at = await links.bridge(tool, tool.mcps[0], {});
    const marks = links.marks([at.args.at(-1)]);
    assert.equal(marks.length, 1);
    const from = Date.now();
    if (other) { const c = rpc(at.args.at(-1)); t.after(() => c.end()); void c.hello(); await until(() => links.marks([at.args.at(-1)])[0].from > marks[0].from); }
    if (joins) { const c = rpc(at.args.at(-1)); t.after(() => c.end()); void c.hello().then(() => (list ? c.ask('tools/list') : null)); }
    await links.heard(marks, { mostMs: 3000 });
    return Date.now() - from;
  };
  const slow = await took('slow', 700, 'tools');
  assert.ok(slow >= 700 && slow < 2500, `목록을 받을 때까지: ${slow}`);
  assert.ok(await took('none', 0, 'none', { list: false }) < 2500, '도구가 없는 서버');
  assert.ok(await took('error', 0, 'error') < 2500, '목록을 주지 못하는 서버');
  const lazy = await took('lazy', 0, 'tools', { list: false });
  assert.ok(lazy >= 1400 && lazy < 2800, `목록을 묻지 않는 에이전트: ${lazy}`);
  assert.ok(await took('two', 0, 'tools', { other: 'x' }) >= 1400, '다른 세션이 받아 간 것으로 끝나지 않음');
  assert.ok(await took('late', 0, 'tools', { join: false }) < 1500, '말을 받은 뒤에 잇는 에이전트');
  const gone = AbortSignal.abort();
  const from = Date.now(); await links.heard([{ s: { conns: [{ told: false }], base: 0 }, from: 0 }], { signal: gone }); assert.ok(Date.now() - from < 300, '멈추면 바로');
});

test('막 켜거나 추가한 도구는 확인이 끝나기를 잠깐 기다렸다 실어요. 뒤에서 다시 보는 확인은 기다리지 않아요', async (t) => {
  const dir = put(tempDir(), { 's.mjs': SERVER });
  const tools = new Tools({ dir: join(dir, 'tools'), safeStorage, env: () => ({ PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir }), home: dir, market: { sources: [] } });
  t.after(() => { setToolSource(null); tools.close(); });
  setToolSource({ ready: () => tools.ready(), bridge: async (x, m) => ({ command: 'nc', args: [x.id, m.name] }), pending: () => tools.pending(), settled: (ms) => tools.settled(ms) });
  await tools.addDirect({ how: 'command', name: 'box', command: `${process.execPath} ${join(dir, 's.mjs')} 400 tools` });
  const { id } = (await tools.mine()).tools[0];
  await tools.setOn(id, false);
  assert.deepEqual([hasTools(), (await appTools()).mcps.length], [false, 0]);
  await tools.setOn(id, true);
  assert.equal(hasTools(), true, '확인하는 중인 것도 도구가 있는 것');
  assert.equal((await appTools()).mcps.length, 1);
  assert.equal(tools.pending(), false);
  tools.store.noticed(id, 'box', { state: 'failed' });
  tools.recheck(0);
  await until(() => tools.checking.size > 0);
  assert.equal(tools.pending(), false);
  const from = Date.now(); await tools.settled(); assert.ok(Date.now() - from < 200);
  const stop = new AbortController(); setTimeout(() => stop.abort(), 50);
  tools.fresh.set('slow', { work: new Promise(() => {}), at: Date.now() }); const cut = Date.now(); await appTools({ signal: stop.signal }); assert.ok(Date.now() - cut < 1000, '멈추면 바로'); tools.fresh.delete('slow');
  tools.fresh.set('stuck', { work: new Promise(() => {}), at: Date.now() - 5900 });
  const then = Date.now(); await tools.settled(); assert.ok(Date.now() - then < 1500, '처음부터 센 6초를 넘기지 않음');
});

test('ACP: 대화 도중 도구가 바뀌면 다음 말에 한 번 알려요', async (t) => {
  assert.equal(acpToolNews(['a'], ['a']), '');
  assert.match(acpToolNews(['a', 'b'], ['b', 'c']), /Now connected: c\. Disconnected: a\.$/);
  const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
  const sent = [];
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => {
    const child = spawn(process.execPath, [FAKE], { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    const write = child.stdin.write.bind(child.stdin);
    child.stdin.write = (d, ...r) => { for (const l of String(d).split('\n').filter(Boolean)) { const m = JSON.parse(l); if (m.method === 'session/prompt') sent.push(m.params.prompt[0].text); } return write(d, ...r); };
    return child;
  } });
  let list = [];
  setToolSource({ ready: () => list, bridge: async (x, m) => ({ command: '/usr/bin/true', args: [m.name] }) });
  t.after(() => { setToolSource(null); pool.closeAll(); });
  const web = { id: 'w', key: 'web', name: 'web', title: 'Web', desc: '', kind: 'mcp', dir: '', cmds: '', pack: { skills: [], commands: [], agents: [] }, mcps: [{ name: 'web', def: {} }] };
  let sessionId = '';
  const say = async (prompt) => { sessionId = (await pool.run({ agent: 'opencode', cwd: process.cwd(), prompt, scope: 's', tools: true, sessionId })).sessionId; };
  await say('하나'); list = [web]; await say('둘'); await say('셋'); list = []; await say('넷');
  assert.deepEqual(sent.map((x) => [/Now connected: web/.test(x), /Disconnected: web/.test(x)]), [[false, false], [true, false], [false, false], [false, true]]);
});

test('여러 앱이 함께 쓰는 스킬 폴더와 앱마다의 스킬 폴더를 실제로 읽는 대로 알아요', () => {
  const home = tempDir('pl-'), skill = (n) => `---\nname: ${n}\ndescription: d\n---\nx`;
  put(home, { '.agents/skills/both/SKILL.md': skill('both'), '.claude/skills/cc/SKILL.md': skill('cc'), '.kimi-code/skills/km/SKILL.md': skill('km'), '.hermes/skills/hm/SKILL.md': skill('hm') });
  assert.deepEqual(['kimi', 'hermes', 'goose', 'cline', 'claude', 'opencode'].map((p) => ownSkills(p, { home }).sort()), [['both', 'km'], ['hm'], ['both', 'cc'], ['both'], ['cc'], ['both', 'cc']]);
  assert.deepEqual(skillPlaces({ home }).at(-1).from, ['kimi'], '깔려 있는 앱만');
});
