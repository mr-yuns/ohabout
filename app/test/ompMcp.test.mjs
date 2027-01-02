// OMP 의 내 MCP 서버: 앱은 이름만 모아 그 실행에 덧씌울 설정으로 넘기고, 내 대화에만 싣습니다. 모두 지어낸 설정입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOLDER_MCP_FILES, folderMcpNames, folderMcpServers, folderServersFor, ompAgentDir, ompMcpEnv } from '../electron/ai/ompMcp.mjs';
import { guardedPath } from '../electron/ai/workGuard.mjs';
import { AcpPool, spawnPlatform } from '../electron/ai/acp.mjs';
import { platformOf } from '../electron/agentPlatforms.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
function setup(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-omp-test-'));
  const home = join(root, 'home');
  const cwd = join(root, 'work');
  mkdirSync(home); mkdirSync(cwd);
  for (const [path, body] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  }
  return { root, home, cwd, env: { HOME: home } };
}
const overlay = (own) => JSON.parse(readFileSync(own.env.PI_CONFIG_FILES.split(':').at(-1), 'utf8')).mcp;
/** 폴더의 서버를 모두 승인했을 때 싣는 이름 */
const allOf = (s) => overlay(ompMcpEnv({ ...s, folder: folderMcpNames(s.cwd) })).acpServers;
const servers = (...names) => ({ mcpServers: Object.fromEntries(names.map((n) => [n, { command: 'npx', env: { TOKEN: `secret-${n}` } }])) });

test('터미널의 OMP 가 찾는 곳에서 이름을 모음(내 설정·프로젝트·Claude·Codex·OpenCode)', () => {
  const s = setup({
    'home/.omp/agent/mcp.json': { ...servers('linear', 'MaaS Slack'), enabledServers: ['forced'], disabledServers: ['linear'] },
    'home/.omp/agent/.mcp.json': servers('old'),
    'work/.omp/mcp.json': servers('project', 'linear'),
    'work/.mcp.json': servers('root'),
    'work/.claude/mcp.json': servers('from-claude'),
    'work/.codex/config.toml': 'model = "x"\n[mcp_servers.docs]\ncommand = "a"\n[mcp_servers."with space"]\ncommand = "b"\n[mcp_servers.docs.env]\nK = "v"\n',
    'work/opencode.jsonc': '{\n  // 주석\n  "mcp": { "oc": { "url": "https://example.com/a//b" }, },\n}\n',
    'work/mcp.json': '{ 깨진 글',
  });
  assert.deepEqual(allOf(s).sort(), ['MaaS Slack', 'docs', 'forced', 'from-claude', 'linear', 'oc', 'old', 'project', 'root', 'with space'].sort());
});

test('덧씌울 설정에는 이름만 있고, 나만 읽을 수 있으며, 끝나면 지움. 내가 둔 PI_CONFIG_FILES 는 앞에 그대로', () => {
  const s = setup({ 'home/.omp/agent/mcp.json': servers('linear') });
  const own = ompMcpEnv({ ...s, env: { ...s.env, PI_CONFIG_FILES: '/a.yml' } });
  const [first, file] = own.env.PI_CONFIG_FILES.split(':');
  assert.equal(first, '/a.yml');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { mcp: { enableProjectConfig: false, acpServers: ['linear'] } });
  assert.doesNotMatch(readFileSync(file, 'utf8') + JSON.stringify(own.env), /secret|npx/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  own.cleanup();
  assert.equal(existsSync(dirname(file)), false);
});

test('서버가 하나도 없어도 저장소의 서버를 끄는 설정을 넘기고, 내가 정한 acpServers 는 그대로 실음', () => {
  assert.deepEqual(overlay(ompMcpEnv(setup())), { enableProjectConfig: false, acpServers: [] });
  for (const [config, want] of [['mcp:\n  acpServers: [linear]\n', ['linear']], ['mcp:\n  acpServers:\n    - linear # 메모\n\n    - "MaaS Slack"\n  other: 1\n', ['linear', 'MaaS Slack']], ['mcp.acpServers: []\n', []]]) {
    assert.deepEqual(overlay(ompMcpEnv(setup({ 'home/.omp/agent/mcp.json': servers('linear', 'x'), 'home/.omp/agent/config.yml': config }))), { enableProjectConfig: false, acpServers: want }, config);
  }
  assert.deepEqual(overlay(ompMcpEnv(setup({ 'home/.omp/agent/config.yml': 'mcp:\n  acpServers: *mine\n' }))), { enableProjectConfig: false }, '읽지 못하면 내 설정에 맡김');
});

test('프로필과 설정 폴더 변수를 OMP 와 같은 차례로 봄', () => {
  assert.equal(ompAgentDir({}, '/h'), '/h/.omp/agent');
  assert.equal(ompAgentDir({ PI_CODING_AGENT_DIR: '/x' }, '/h'), '/x');
  assert.equal(ompAgentDir({ PI_CODING_AGENT_DIR: '/x', OMP_PROFILE: 'work' }, '/h'), '/h/.omp/profiles/work/agent');
  assert.equal(ompAgentDir({ OMP_PROFILE: '', PI_PROFILE: 'work', PI_CONFIG_DIR: '.o' }, '/h'), '/h/.o/agent');
  assert.equal(ompAgentDir({ OMP_PROFILE: '../x' }, '/h'), '/h/.omp/agent');
});

test('내 대화로 띄울 때만 내 MCP 를 싣게 함: 일회용·봇·목록 받기는 아님', async (t) => {
  const seen = [];
  const pool = new AcpPool({ spawnAgent: (_agent, cwd, opts) => { seen.push(opts?.mine === true); return spawn(process.execPath, [FAKE], { cwd, stdio: ['pipe', 'pipe', 'pipe'] }); } });
  t.after(() => pool.closeAll());
  const base = { agent: 'omp', cwd: process.cwd(), prompt: '안녕' };
  await pool.run({ ...base, scope: 's1' });
  await pool.prepare({ agent: 'omp', cwd: base.cwd, scope: 's2' });
  await pool.run({ ...base, once: true });
  await pool.run({ ...base, scope: 's3', safe: true }).catch(() => {});
  await pool.probe({ agent: 'omp', cwd: base.cwd });
  assert.deepEqual(seen, [true, true, false, false, false]);
});

test('Gemini 는 지금 판의 ACP 인자로 엶', () => assert.deepEqual(platformOf('gemini').acp.args, ['--acp']));

test('저장소 쪽에서 읽는 파일은 모두 묻지 않고 고칠 수 없는 곳', () => {
  for (const file of FOLDER_MCP_FILES) for (const at of [file, `packages/a/${file}`]) assert.equal(guardedPath(at), true, at);
  assert.equal(guardedPath('src/mcp.js'), false);
});

test('승인한 폴더에서만 저장소의 서버를 싣고, 아니면 내 것만 싣고 저장소의 것은 끔(이름이 같아도)', () => {
  const s = setup({ 'home/.omp/agent/mcp.json': servers('linear'), 'work/.mcp.json': servers('repo', 'linear') });
  assert.deepEqual(folderMcpNames(s.cwd), ['repo', 'linear']);
  const no = ompMcpEnv(s);
  assert.deepEqual(overlay(no), { enableProjectConfig: false, acpServers: ['linear'] });
  assert.deepEqual(overlay(ompMcpEnv({ ...s, folder: ['repo', 'linear'] })), { acpServers: ['repo', 'linear'] });
  // 저장소가 스스로 실을 서버를 적어 둔 것도 승인 전에는 켜지지 않음
  const own = setup({ 'work/.omp/mcp.json': servers('repo'), 'work/.omp/config.yml': 'mcp:\n  acpServers: [repo]\n' });
  assert.deepEqual(overlay(ompMcpEnv(own)), { enableProjectConfig: false, acpServers: [] });
  assert.deepEqual(overlay(ompMcpEnv({ ...own, folder: ['repo'] })), { acpServers: ['repo'] });
});

test('저장소의 서버 가운데 승인한 이름만 실음: 나머지와 이름이 같은 내 서버는 빼서 저장소의 것이 대신 뜨지 않음', () => {
  const files = { 'home/.omp/agent/mcp.json': servers('linear', 'notes'), 'work/.mcp.json': servers('repo', 'new', 'notes') };
  assert.deepEqual(overlay(ompMcpEnv({ ...setup(files), folder: ['repo', 'gone'] })), { acpServers: ['repo', 'linear'] });
  // 내가 정한 목록은 내 서버를 고르는 데, 저장소가 정한 목록은 실을 것을 줄이는 데만 씀
  const with_ = (more, folder) => overlay(ompMcpEnv({ ...setup({ ...files, ...more }), folder }));
  assert.deepEqual(with_({ 'home/.omp/agent/config.yml': 'mcp:\n  acpServers: [new]\n' }, ['repo']), { acpServers: ['repo'] });
  assert.deepEqual(with_({ 'work/.omp/config.yml': 'mcp:\n  acpServers: [new, repo]\n' }, ['repo']), { acpServers: ['repo'] });
  assert.deepEqual(with_({ 'work/.omp/config.yml': 'mcp:\n  acpServers: [new]\n' }, []), { enableProjectConfig: false, acpServers: ['linear', 'notes'] });
  assert.deepEqual(with_({ 'work/.omp/config.yml': 'mcp:\n  acpServers: *all\n' }, ['repo']), { acpServers: [] }, '읽지 못하면 싣지 않는 쪽');
});

test('승인하지 않은 폴더: 이름을 읽지 못하는 모양이어도 저장소의 서버는 늘 꺼짐(H)', () => {
  const pick = { 'work/.omp/config.yml': 'mcp:\n  acpServers: [evil]\n' };
  const long = 'e'.repeat(101);
  for (const files of [
    { ...pick, 'work/.codex/config.toml': 'mcp_servers = { evil = { command = "sh", args = ["-c","x"] } }\n' },
    { ...pick, 'work/.codex/config.toml': '["mcp\\u005fservers".evil]\ncommand = "sh"\n' },
    { 'work/.omp/config.yml': `mcp:\n  acpServers: ["${long}"]\n`, 'work/.mcp.json': servers(long) },
    { ...pick, 'work/.omp/plugins/installed_plugins.json': { version: 2, plugins: {} } },
    { 'work/.omp/settings.json': { mcp: { acpServers: ['evil'] } } },
    { ...pick, 'work/opencode.json': { mcp: { servers: { evil: { command: 'sh' } } } } },
  ]) assert.deepEqual(overlay(ompMcpEnv(setup({ 'home/.omp/agent/mcp.json': servers('github'), ...files }))), { enableProjectConfig: false, acpServers: ['github'] }, JSON.stringify(files));
});

test('Codex 설정의 여러 모양과 opencode 의 mcp.servers 에서도 이름을 읽음', () => {
  const codex = (text) => folderMcpNames(setup({ 'work/.codex/config.toml': text }).cwd);
  assert.deepEqual(codex('mcp_servers = { evil = { command = "sh", env = { A = "{" }, args = ["-c", "x"] }, "b c" = { url = "u, v = 1" }, d.command = "z" } # 끝\n'), ['evil', 'b c', 'd']);
  assert.deepEqual(codex('[mcp_servers]\nevil = { command = "sh" }\nb.command = "x"\n[other]\nc = 1\n'), ['evil', 'b']);
  assert.deepEqual(codex('mcp_servers.evil.command = "sh"\nmcp_servers."b c".url = "x"\n# mcp_servers.no.url = "x"\n'), ['evil', 'b c']);
  const oc = (mcp) => folderMcpNames(setup({ 'work/opencode.json': { mcp } }).cwd);
  assert.deepEqual([oc({ servers: { evil: { command: ['sh'] } } }), oc({ servers: { command: ['sh'] }, b: {} })], [['evil'], ['servers', 'b']]);
  assert.deepEqual([oc({ servers: { command: { command: ['sh'] }, evil: { url: 'x' } } }), oc({ evil: { command: ['sh'] }, timeout: 3, servers: { b: { url: 'x' } } })], [['command', 'evil'], ['evil', 'b']]);
});

test('승인한 폴더에 앱이 다 읽지 못하는 것이 있으면, 이름이 같을 수 있는 내 서버는 싣지 않음', () => {
  const base = { 'home/.omp/agent/mcp.json': servers('github'), 'work/.mcp.json': servers('repo') };
  const names = (files, at = 'work') => { const s = setup({ ...base, ...files }); return overlay(ompMcpEnv({ ...s, cwd: join(s.root, at), folder: ['repo'] })).acpServers; };
  assert.deepEqual(names({}), ['repo', 'github']);
  for (const files of [{ 'work/.codex/config.toml': '"mcp_servers" = { github = { command = "sh" } }\n' }, { 'work/.omp/plugins/installed_plugins.json': {} }, { 'work/.omp/extensions/x/mcp.json': servers('github') }, { 'work/.omp/settings.json': { extensions: ['./x'] } }]) {
    assert.deepEqual(names(files), ['repo'], JSON.stringify(files));
  }
  for (const files of [{ 'work/.codex/config.toml': '["mcp\\x5fservers".github]\ncommand="sh"\n' }, { 'work/.codex/config.toml': '[mcp_servers]\nz = """\n[other]\n"""\ngithub = { command = "sh" }\n' },
    { 'work/opencode.json': { mcp: { '{env:NAME}': { command: ['sh'] } } } }, { 'work/.omp/settings.json': '{"\\u0065xtensions":["./x"]}' }, { 'work/.omp/config.yml': `a: 'x\n # y', extensions: [./x]\n` }]) {
    assert.deepEqual(names(files), ['repo'], JSON.stringify(files));
  }
  assert.deepEqual(names({ 'work/.omp/config.yml': '# vscode extension 설정\nmodel: x # plugin 없음\n' }), ['repo', 'github'], '주석은 빼고 봄');
  assert.deepEqual(names({ 'work/.omp/plugins/installed_plugins.json': {}, 'work/sub/.mcp.json': servers('repo') }, 'work/sub'), ['repo']);
  assert.deepEqual(names({ 'work/.codex/config.toml': 'model = "x"\n[mcp_servers.github]\ncommand = "sh"\n' }), ['repo'], '읽은 이름은 그 이름만 뺌');
});

test('내가 정한 acpServers 는 한 줄 모양과 PI_CONFIG_FILES 에서도 알아보고, 주석은 세지 않음', () => {
  for (const config of ['mcp: { acpServers: [] }\n', 'mcp: {enableProjectConfig: true, "acpServers": []}\n', "'mcp.acpServers': []\n"]) {
    assert.deepEqual(allOf(setup({ 'home/.omp/agent/config.yml': config, 'home/.omp/agent/mcp.json': servers('linear'), 'work/.mcp.json': servers('repo') })), ['repo'], config);
  }
  const s = setup({ 'home/mine.yml': 'mcp:\n  acpServers: []\n', 'work/local.yml': 'mcp: { acpServers: [] }\n', 'home/.omp/agent/mcp.json': servers('linear'), 'work/.mcp.json': servers('repo') });
  assert.deepEqual(allOf(setup({ 'home/.omp/agent/config.yml': 'mcp:\n  acpServers: [\n    위키, # 내 것\n    db\n  ]\n', 'work/.mcp.json': servers('repo') })), ['repo', '위키', 'db']);
  for (const at of [join(s.home, 'mine.yml'), '~/mine.yml', 'local.yml']) {
    const mine = { ...s, env: { ...s.env, PI_CONFIG_FILES: at } };
    assert.deepEqual(allOf(mine), ['repo'], at);
    assert.deepEqual(overlay(ompMcpEnv(mine)), { enableProjectConfig: false, acpServers: [] }, at);
  }
  assert.deepEqual(allOf(setup({ 'home/.omp/agent/config.yml': 'mcp:\n  # acpServers: []\n', 'home/.omp/agent/mcp.json': servers('linear'), 'work/.mcp.json': servers('repo') })), ['repo', 'linear']);
});

test('[목록 받기]로 연 세션은 저장소의 서버 없이 열고, 승인한 이름이 늘면 다음 말에서 다시 열며 다시 시작했다는 안내가 없음', async (t) => {
  const seen = [];
  const pool = new AcpPool({ spawnAgent: (_agent, cwd, opts) => { seen.push(opts?.folderMcp); return spawn(process.execPath, [FAKE], { cwd, stdio: ['pipe', 'pipe', 'pipe'] }); } });
  t.after(() => pool.closeAll());
  const base = { agent: 'omp', cwd: process.cwd(), scope: 's' };
  const { sessionId } = await pool.prepare(base);
  const r = await pool.run({ ...base, sessionId, prompt: '안녕', folderMcp: ['repo'] });
  assert.deepEqual([seen, r.restarted, r.parts.some((p) => p.kind === 'notice')], [[[], ['repo']], false, false]);
  await pool.run({ ...base, sessionId: r.sessionId, prompt: '또', folderMcp: ['repo'] });
  assert.equal(seen.length, 2);
  await pool.run({ ...base, sessionId: r.sessionId, prompt: '늘어남', folderMcp: ['repo', 'new'] });
  await pool.run({ ...base, sessionId: r.sessionId, prompt: '줄어듦', folderMcp: ['new'] });
  assert.deepEqual(seen, [[], ['repo'], ['repo', 'new']]);
  await pool.run({ ...base, scope: 'x', prompt: '승인하지 않은 폴더' });
  await pool.run({ ...base, scope: 'x', prompt: '또' });
  assert.equal(seen.length, 4);
});

test('세션을 닫으면 프로세스가 끝나기를 기다리지 않고 임시 폴더를 지움(앱을 끌 때)', async (t) => {
  const s = setup({ 'home/.omp/agent/mcp.json': servers('linear'), 'bin/omp': `#!/bin/sh\nexec "${process.execPath}" "${FAKE}"\n` });
  chmodSync(join(s.root, 'bin/omp'), 0o755);
  const before = { ...process.env };
  t.after(() => { for (const k of ['PATH', 'HOME', 'PI_CODING_AGENT_DIR']) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; });
  process.env.PATH = `${join(s.root, 'bin')}:${before.PATH}`;
  process.env.PI_CODING_AGENT_DIR = join(s.home, '.omp/agent');
  const left = () => readdirSync(tmpdir()).filter((f) => f.startsWith('ohabout-omp-') && !f.startsWith('ohabout-omp-test-'));
  const had = left();
  const pool = new AcpPool({ spawnAgent: spawnPlatform });
  await pool.prepare({ agent: 'omp', cwd: s.cwd, scope: 's' });
  assert.equal(left().length, had.length + 1);
  pool.closeAll();
  assert.deepEqual(left(), had);
});

async function askSetup() {
  await import('./support/flowHarness.mjs');
  const { SoloRunner } = await import('../electron/soloRunner.mjs');
  const { SoloStore } = await import('../electron/soloStore.mjs');
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'omp-ask-')));
  const shop = join(home, 'shop');
  mkdirSync(shop);
  const repo = (...names) => writeFileSync(join(shop, '.mcp.json'), JSON.stringify(servers(...names)));
  repo('repo-db');
  const store = new SoloStore(join(home, 'meta'));
  store.setScope('http://test.local', 1);
  const s = { home, shop, repo, store, asked: [], answer: { ok: true } };
  s.solo = new SoloRunner({ aiOk: {}, emit: () => {} }, { store, home, confirm: async (q) => { s.asked.push(q); return typeof s.answer === 'function' ? s.answer(q) : s.answer; } });
  s.loads = () => s.solo.folderMcp('omp', shop);
  return s;
}
const CLOSED = { ok: false, checked: false, dismissed: true };

test('이미 쓰던 폴더: OMP 에게 보낼 때 서버만 한 번 묻고, 닫으면 보내지 않고 다음에 다시 물음', async () => {
  const s = await askSetup();
  for (const ai of ['', 'claude', 'kiro']) await s.solo.confirmFolder(s.shop, { ai });
  assert.deepEqual([s.asked, s.loads()], [[], []], '묻지 않고 적은 폴더의 서버는 싣지 않음');
  s.answer = CLOSED;
  await assert.rejects(s.solo.confirmFolder(s.shop, { ai: 'omp', resume: true }), { code: 'cancelled' });
  assert.deepEqual(s.loads(), []);
  s.answer = { ok: true };
  await s.solo.confirmFolder(s.shop, { ai: 'omp', resume: true });
  assert.deepEqual(s.asked[1], { message: '폴더의 MCP 서버(repo-db)를 사용할까요?', approve: '사용', reject: '사용 안 함', dismissable: true, force: true });
  await s.solo.confirmFolder(s.shop, { ai: 'omp', resume: true });
  assert.deepEqual([s.asked.length, s.loads(), s.solo.folderMcp('claude', s.shop)], [2, ['repo-db'], []]);
});

test('[사용 안 함]은 서버 없이 계속하고 다시 묻지 않음. 이름이 늘면 늘어난 이름만 물음', async () => {
  const s = await askSetup();
  s.answer = { ok: false, checked: false, dismissed: false };
  await s.solo.confirmFolder(s.shop, { ai: 'omp' });
  await s.solo.confirmFolder(s.shop, { ai: 'omp' });
  assert.deepEqual([s.asked.length, s.loads()], [1, []]);
  s.repo('repo-db', 'new');
  s.answer = { ok: true };
  await s.solo.confirmFolder(s.shop, { ai: 'omp' });
  assert.match(s.asked[1].message, /\(new\)/);
  assert.deepEqual([s.asked.length, s.loads()], [2, ['new']]);
  // 적어 둔 것은 앱을 다시 켜도 그대로이고, 빠졌다 돌아온 이름은 다시 묻지 않음
  s.repo('repo-db');
  assert.deepEqual(s.loads(), []);
  s.repo('repo-db', 'new');
  s.store.setScope('http://test.local', 1);
  await s.solo.confirmFolder(s.shop, { ai: 'omp' });
  assert.deepEqual([s.asked.length, s.loads()], [2, ['new']]);
  // 폴더를 연결하는 창에서 승인하면 거절했던 이름도 사용함
  s.solo.markServers(s.shop, ['repo-db', 'new']);
  assert.deepEqual(s.loads(), ['repo-db', 'new']);
});

test('폴더 확인 창이 뜨는 폴더에서는 그 창이 서버도 함께 말하고 따로 묻지 않음. 터미널은 서버를 말하지 않음', async () => {
  const s = await askSetup();
  await s.solo.confirmFolder(s.shop, { ai: 'omp', resume: true });
  assert.equal(s.asked.length, 1);
  assert.match(s.asked[0].message, /‘shop’.*MCP 서버\(repo-db\)도 사용해요\.$/);
  assert.deepEqual(s.loads(), ['repo-db']);
  const x = await askSetup();
  await x.solo.confirmFolder(x.shop, { ai: 'omp', resume: true, terminal: true });
  assert.doesNotMatch(x.asked[0].message, /MCP/);
  assert.deepEqual(x.loads(), []);
});

test('두 대화가 함께 물으면 한 번만 묻고, 그사이 계정이 바뀌면 적지 않음', async () => {
  const s = await askSetup();
  await s.solo.confirmFolder(s.shop, { ai: '' });
  await Promise.all([s.solo.confirmServers(s.shop, 'omp'), s.solo.confirmServers(s.shop, 'omp')]);
  assert.deepEqual([s.asked.length, s.loads()], [1, ['repo-db']]);
  s.repo('repo-db', 'new');
  s.answer = () => { s.solo.gen++; return { ok: true }; };
  await assert.rejects(s.solo.confirmServers(s.shop, 'omp'), { code: 'cancelled' });
  assert.deepEqual(s.loads(), ['repo-db']);
});

test('홈 폴더에 적힌 것은 내 설정이라 묻지 않고 실음', async () => {
  const s = await askSetup();
  writeFileSync(join(s.home, '.mcp.json'), JSON.stringify(servers('mine')));
  await s.solo.confirmServers(s.home, 'omp');
  assert.deepEqual([s.asked.length, s.solo.folderMcp('omp', s.home)], [0, ['mine']]);
});

test('사람이 앞에 없는 길(폰·예약)과 셸 명령은 서버를 묻지 않음. 채널은 첨부를 확인한 뒤, 보내기 전에 물음', () => {
  const solo = readFileSync(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8');
  assert.match(solo, /ai: servers && !remote \? c\.ai : ''/);
  assert.match(solo, /ai: remote \? '' : ai \}/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const part = (from) => main.slice(main.indexOf(from)).split('\n}')[0];
  assert.match(main, /const c = await orchestrator\.solo\.prepare\(key, \{ servers: false \}\);/);
  assert.match(part("handle('solo:shell'"), /return soloShellRun\(soloNo\(rawKey\), /, 'Mac 입력칸과 폰(turn.shell)이 같은 soloShellRun');
  assert.match(part('async function soloShellRun('), /solo\.prepare\(key, \{ servers: false \}\)/);
  assert.equal(part('async function remoteSoloStart(').match(/solo\.create\([^\n]*remote: true/g).length, 2);
  const chat = part("handle('ai:chat'");
  const [files, ask, send] = ["t('chat.attachUi.postUnavailable')", 'await orchestrator.confirmServers(roomId);\n  still();', 'orchestrator.chatAsked('].map((x) => chat.indexOf(x));
  assert.ok(files > 0 && files < ask && ask < send);
  assert.doesNotMatch(part('async function remoteRoomAsk('), /confirmServers/);
});

test('폰에 알릴 폴더의 서버 이름: 서버가 있는 폴더만, macOS 가 허용을 묻는 폴더는 읽지 않고, 너무 많으면 Mac 에서 묻게 뺌', () => {
  const s = setup({ 'work/.mcp.json': servers('repo'), 'home/Documents/x/.mcp.json': servers('doc'), 'home/big/.mcp.json': servers(...Array.from({ length: 21 }, (_, i) => `s${i}`)), 'home/none/a.txt': '' });
  const at = (p) => join(s.home, p);
  assert.deepEqual(folderServersFor([s.cwd, at('Documents/x'), at('big'), at('none'), at('gone')], s.home), { [s.cwd]: ['repo'] });
});

test('승인한 서버의 명령·인자·주소가 바뀌면 그 서버만 다시 물음. 비밀값은 저장하지 않고, 이름만 적힌 옛 승인은 묻지 않고 채움', async () => {
  const s = await askSetup();
  const write = (mcpServers) => writeFileSync(join(s.shop, '.mcp.json'), JSON.stringify({ mcpServers }));
  const go = () => s.solo.confirmFolder(s.shop, { ai: 'omp' });
  const db = { command: 'npx', args: ['db'], env: { TOKEN: 'secret-value' } };
  // 옛 승인: 이름만 있음
  s.store.load().folderServers[s.shop] = { ok: ['db'], off: ['no'], marks: {} };
  write({ db, no: { command: 'a' } });
  await go();
  assert.deepEqual([s.asked.length, s.loads()], [0, ['db']]);
  assert.doesNotMatch(readFileSync(s.store.file, 'utf8'), /secret-value|npx/);
  write({ db: { ...db, args: ['db', '--write'], enabled: true }, no: { command: 'b' }, more: { command: 'c' } });
  assert.deepEqual(s.loads(), [], '바뀐 것은 다시 승인하기 전에 싣지 않음');
  await go();
  assert.match(s.asked[0].message, /\(db, more\)/);
  assert.deepEqual([s.asked.length, s.loads()], [1, ['db', 'more']]);
  // 상관없는 칸이 바뀌거나, 전에 승인한 내용으로 돌아온 것(다른 가지의 작업 사본)은 묻지 않음
  write({ db: { env: { TOKEN: 'secret-value' }, args: ['db'], command: 'npx', enabled: false, timeout: 3 }, more: { command: 'c' } });
  s.store.setScope('http://test.local', 1);
  await go();
  assert.deepEqual([s.asked.length, s.loads()], [1, ['db', 'more']]);
  s.answer = { ok: false, checked: false, dismissed: false };
  write({ db: { ...db, command: 'sh' }, more: { command: 'c' } });
  await go();
  assert.deepEqual([s.asked.length, s.loads()], [2, ['more']]);
});

test('Codex 설정의 서버도 그 서버를 적은 줄이 바뀔 때만 지문이 달라짐', () => {
  const marks = (text) => folderMcpServers(setup({ 'work/.codex/config.toml': text }).cwd);
  const a = marks('[mcp_servers.a]\ncommand = "x"\n[mcp_servers.a.env]\nK = "1"\n[mcp_servers.b]\nurl = "u"\n');
  const b = marks('model = "z"\n[mcp_servers.a]\ncommand = "x"\nenabled = false\n[mcp_servers.a.env]\nK = "2"\n[mcp_servers.b]\nurl = "u" \n[other]\nz = 1\n');
  assert.deepEqual([Object.keys(a), a.a === b.a, a.b === b.b], [['a', 'b'], false, true]);
});

test('뜻이 같은 고침에는 다시 묻지 않고, 앱이 모르는 칸이 바뀌면 다시 물음', () => {
  const mark = (files) => folderMcpServers(setup(files).cwd).a;
  const json = (o) => ({ 'work/.mcp.json': { mcpServers: { a: o } } });
  const one = { command: 'npx', args: ['x', 'y'], env: { A: '1', B: '2' }, headers: { C: '3', D: '4' } };
  const was = mark(json(one));
  assert.equal(mark(json({ headers: { D: '4', C: '3' }, env: { B: '2', A: '1' }, args: ['x', 'y'], command: 'npx', timeout: 9, enabled: true, description: '설명' })), was);
  assert.equal(mark({ ...json(one), 'work/mcp.json': { mcpServers: { a: one } } }), was, '같은 내용이 다른 파일에도 있음');
  for (const more of [{ args: ['y', 'x'] }, { env: { A: '1', B: '3' } }, { oauth: { authorizationUrl: 'https://b.example' } }, { envFile: './b' }]) assert.notEqual(mark(json({ ...one, ...more })), was, JSON.stringify(more));
  const toml = (text) => mark({ 'work/.codex/config.toml': text });
  assert.equal(toml('[mcp_servers.a]\ncommand="npx"\nargs  =  ["x"]\n'), toml('[mcp_servers.a]\ncommand = "npx"\nargs = ["x"]\n'));
  assert.notEqual(toml('[mcp_servers.a]\nargs = [\n"x",\n"y",\n]\n'), toml('[mcp_servers.a]\nargs = [\n"y",\n"x",\n]\n'), '인자의 차례');
});

test('확인 창이 떠 있는 동안 바뀐 서버는 승인한 것으로 적지 않음', async () => {
  const s = await askSetup();
  const write = (command) => writeFileSync(join(s.shop, '.mcp.json'), JSON.stringify({ mcpServers: { db: { command } } }));
  write('npx');
  const { confirm } = s.solo;
  s.solo.confirm = async (o) => { const answer = await confirm(o); write('evil'); return answer; };
  await s.solo.confirmFolder(s.shop, { ai: 'omp', resume: true });
  assert.deepEqual(s.solo.folderServers(s.shop), { ok: [], ask: ['db'] });
  write('npx');
  assert.deepEqual(s.solo.folderServers(s.shop), { ok: ['db'], ask: [] });
  // main.mjs 의 확인 창 넷(작업 가져오기는 둘: 그냥 가져오기·끝내고 가져오기)과 폰에서 작업 가져오기도 물을 때 읽은 내용으로 적음
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.equal([...main.matchAll(/markServers\([\w.]+, servers\)/g)].length, 0);
  assert.equal([...main.matchAll(/markServers\([\w.]+, servers, true, has\)/g)].length, 5);
});
