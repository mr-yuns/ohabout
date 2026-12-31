// 다른 에이전트 앱에 이미 연결해 둔 도구를 찾아 가져오기(electron/tools/found.mjs·ipc.mjs). 가짜 홈 폴더만 써요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Tools } from '../electron/tools/ipc.mjs';
import { defOf, lockDef, sameAs, scan } from '../electron/tools/found.mjs';
import { ownOf } from '../electron/tools/own.mjs';
import { ownSkills, readConf, serversIn } from '../electron/tools/places.mjs';
import { pickTools } from '../electron/tools/runs.mjs';
import { createRemoteTools } from '../electron/remoteTools.mjs';

const SECRET = 'sk-Fake0123456789abcdefFAKE';
const put = (home, files) => { for (const [p, v] of Object.entries(files)) { mkdirSync(dirname(join(home, p)), { recursive: true }); writeFileSync(join(home, p), typeof v === 'string' ? v : JSON.stringify(v)); } };
const skill = (name, desc = `${name} skill`) => `---\nname: ${name}\ndescription: ${desc}\n---\nDo it.\n`;
const box = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(Buffer.from(s).map((b) => b ^ 0x5a)), decryptString: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString() };
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => join(d.parentPath, d.name));

async function setup(t, tree, { env = {}, items = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'found-'));
  const home = join(root, 'home');
  mkdirSync(home);
  put(home, tree(home));
  const tools = new Tools({ dir: join(root, 'app'), home, env: () => ({ PATH: '/usr/bin:/bin', HOME: home, ...env }), safeStorage: box, fetch: async () => { throw new Error('offline'); }, market: { builtIn: [] } });
  tools.links.check = async (tool, mcp) => (mcp.def.type === 'stdio' ? { state: 'ready', tools: 2 } : { state: Object.keys(mcp.def.headers || {}).length ? 'ready' : 'login' });
  if (items) tools.foundTools.items = () => items;
  t.after(() => { tools.close(); rmSync(root, { recursive: true, force: true }); });
  return { root, home, tools };
}

const HOME = (home) => ({
  '.claude.json': { mcpServers: { tracker: { type: 'http', url: 'https://mcp.tracker.test/mcp', headers: { Authorization: `Bearer ${SECRET}` } }, db1: { command: 'npx', args: ['-y', '@x/pg', 'one'], env: { PATH: '/opt/db/bin', DB_PASSWORD: SECRET } }, off: { command: 'x', disabled: true } } },
  '.codex/config.toml': `[mcp_servers.tracker]\nurl = "https://mcp.tracker.test/mcp/"\nbearer_token_env_var = "TRACKER"\n\n[mcp_servers.db2]\ncommand = "npx"\nargs = ["-y", "@x/pg@1.2.0", "two"]\n\n[mcp_servers.inapp]\ncommand = "/Applications/Codex.app/Contents/Resources/node"\n`,
  '.cursor/mcp.json': { mcpServers: { notes: { url: 'https://mcp.notes.test/sse' } } },
  '.config/opencode/opencode.jsonc': `{ // 내 설정\n "mcp": { "local": { "type": "local", "command": ["uvx", "mcp-local"], "environment": { "A": "{env:LOCAL_A}" } } } }`,
  '.claude/settings.json': { enabledPlugins: { 'review@team': true, 'old@team': false, 'shared@ohabout': true } },
  '.claude/plugins/installed_plugins.json': { version: 2, plugins: { 'review@team': [{ scope: 'user', installPath: join(home, '.claude/plugins/cache/team/review/1.0.0') }], 'old@team': [{ scope: 'user', installPath: home }], 'shared@ohabout': [{ scope: 'user', installPath: join(home, '.claude/plugins/cache/ohabout/shared/1') }] } },
  '.claude/plugins/cache/ohabout/shared/1/skills/ours/SKILL.md': skill('ours'),
  '.claude/plugins/cache/team/review/1.0.0/.claude-plugin/plugin.json': { name: 'review', version: '1.0.0', description: 'Review things' },
  '.claude/plugins/cache/team/review/1.0.0/skills/deep/SKILL.md': skill('deep'),
  '.claude/plugins/cache/team/review/1.0.0/.mcp.json': { mcpServers: { notes: { type: 'http', url: 'https://mcp.notes.test/sse' } } },
  '.claude/skills/deep/SKILL.md': skill('deep', 'my own deep'),
  '.agents/skills/report/SKILL.md': skill('report'),
  '.agents/skills/report/run.sh': 'echo hi\n',
  '.codex/skills/.system/hidden/SKILL.md': skill('hidden'),
  '.gemini/extensions/maps/gemini-extension.json': { name: 'maps', version: '1', mcpServers: { maps: { command: 'node', args: ['${extensionPath}${/}server.js'], env: { MAPS_KEY: '$MAPS_KEY' } } } },
  '.gemini/extensions/maps/server.js': '// server\n',
});

test('모든 앱의 MCP·스킬·플러그인을 찾아 같은 것은 하나로 합쳐요', async (t) => {
  const { home, tools } = await setup(t, HOME);
  symlinkSync(join(home, '.agents/skills/report'), join(home, '.claude/skills/report'));
  const rows = await tools.found();
  const by = Object.fromEntries(rows.map((r) => [`${r.kind}:${r.title}`, r]));
  assert.deepEqual(Object.keys(by).sort(), ['mcp:Db1', 'mcp:Db2', 'mcp:Local', 'mcp:Maps', 'mcp:Tracker', 'plugin:Review', 'skill:Deep', 'skill:Report']);
  assert.deepEqual(by['mcp:Tracker'].from, ['claude', 'codex']);
  assert.deepEqual(by['plugin:Review'].from, ['claude', 'cursor'], '플러그인에 든 MCP 를 따로 세지 않아요');
  assert.equal(by['skill:Report'].from[0], 'claude');
  assert.ok(by['skill:Report'].from.includes('codex'));
  assert.ok(!JSON.stringify(rows).includes(SECRET), '값은 화면으로 가지 않아요');
  assert.ok(!JSON.stringify(rows).includes(home), '경로도 가지 않아요');
});

test('가져오면 값은 잠근 자리에만 있고, 실행할 때 채워지고, 원래 설정은 그대로예요', async (t) => {
  const { root, home, tools } = await setup(t, HOME, { env: { LOCAL_A: 'from-env' } });
  const before = files(home).map((f) => [f, readFileSync(f, 'utf8'), statSync(f).mtimeMs]);
  const rows = await tools.found();
  const mine = await tools.importFound(rows.map((r) => r.id));
  assert.equal(mine.notice, '');
  assert.equal(mine.tools.length, rows.length);
  assert.deepEqual(files(home).map((f) => [f, readFileSync(f, 'utf8'), statSync(f).mtimeMs]), before);
  for (const f of files(join(root, 'app'))) assert.ok(!readFileSync(f, 'latin1').includes(SECRET), `${f} 에 값이 그대로 있어요`);
  assert.ok(!JSON.stringify(mine).includes(SECRET));
  const of = (title) => tools.store.tools.find((x) => x.title === title);
  const kept = async (title) => (await tools.secrets.get(of(title).id)).fields;
  assert.equal((await kept('Tracker')).Authorization, `Bearer ${SECRET}`);
  assert.equal((await kept('Db1')).DB_PASSWORD, SECRET);
  assert.equal(of('Db1').mcps[0].def.env.PATH, '/opt/db/bin', '앱이 채우는 이름은 적힌 그대로');
  assert.equal((await kept('Local')).LOCAL_A, 'from-env');
  assert.equal(mine.tools.find((x) => x.title === 'Tracker').state, 'ready', '값을 다시 묻지 않아요');
  assert.equal(mine.tools.find((x) => x.title === 'Maps').state, 'fields', '알 수 없는 값만 물어요');
  assert.deepEqual(await tools.found(), [], '추가한 것은 다시 나오지 않아요');
  await tools.remove(of('Db1').id);
  const again = await tools.found();
  assert.deepEqual(again.map((r) => [r.title, r.hidden]), [['Db1', true]], '지운 것은 저절로 권하지 않고 가져오기 창에만');
});

test('하나가 안 되어도 나머지는 추가하고 이름을 알려요. 모두 안 되면 까닭을 던져요', async (t) => {
  const { tools } = await setup(t, HOME);
  const rows = await tools.found();
  const add = tools.store.add.bind(tools.store);
  tools.store.add = async (o) => { if (o.title === 'Db2') throw new Error('x'); return add(o); };
  const mine = await tools.importFound(rows.map((r) => r.id));
  assert.equal(mine.tools.length, rows.length - 1);
  assert.match(mine.notice, /Db2/);
  await assert.rejects(tools.importFound((await tools.found()).map((r) => r.id)));
  await assert.rejects(tools.importFound(['../x', 3]), '모르는 번호');
});

test('겹쳐 가져와도 하나씩만 생기고, 이미 추가한 것만 고르면 오류 없이 지금 목록이에요', async (t) => {
  const { tools } = await setup(t, HOME);
  const ids = (await tools.found()).map((r) => r.id);
  const got = await Promise.all([tools.importFound(ids), tools.importFound(ids), tools.importFound(ids.slice(0, 2))]);
  assert.equal(tools.store.tools.length, ids.length);
  assert.deepEqual(got.map((m) => [m.tools.length, m.notice]), [[ids.length, ''], [ids.length, ''], [ids.length, '']]);
  assert.ok(!tools.store.tools.some((x) => /-2$/.test(x.key)), tools.store.tools.map((x) => x.key).join());
});

test('이름만 다른 두 연결(계정이 다름)은 함께 골라도 둘 다 가져와요', async (t) => {
  const http = (v) => ({ type: 'http', url: 'https://m.test/mcp', headers: { Authorization: v } });
  const { tools } = await setup(t, () => ({ '.claude.json': { mcpServers: { work: http('Bearer a') } }, '.cursor/mcp.json': { mcpServers: { work: http('Bearer a'), home: http('Bearer b') } } }));
  assert.equal((await tools.importFound((await tools.found()).map((r) => r.id))).tools.length, 2);
});

test('그만 보기는 앱을 다시 열어도 남고, 새로 연결한 것만 다시 권해요', async (t) => {
  const { home, tools } = await setup(t, HOME);
  tools.foundHide((await tools.found()).map((r) => r.id));
  assert.ok((await tools.found()).every((r) => r.hidden));
  put(home, { '.kiro/settings/mcp.json': { mcpServers: { fresh: { command: 'fresh-mcp' } } } });
  const next = new Tools({ dir: tools.dir, home, safeStorage: box, market: { builtIn: [] } });
  assert.deepEqual((await next.found()).filter((r) => !r.hidden).map((r) => r.title), ['Fresh']);
  next.close();
});

test('명령의 인자와 주소에 적힌 열쇠도 잠근 칸으로 빼요', () => {
  const one = lockDef(defOf({ command: 'npx', args: ['srv', '--api-key', SECRET, '--token=abc', '--author', 'me', '--header', `X-Auth-Token: ${SECRET}`, 'postgres://me:pw1@db.test/x'] }));
  assert.ok(!JSON.stringify(one.def).includes(SECRET) && !/abc|pw1/.test(JSON.stringify(one.def)));
  assert.ok(one.def.args.includes('me'));
  assert.ok(one.needs.every((n) => n.secret && one.fields[n.key]));
  const two = lockDef(defOf({ url: `https://hub.test/s/a1b2c3d4e5f6a7b8c9d0e1f2a3/mcp?apiKey=${SECRET}&mode=fast`, headers: { Authorization: 'Bearer ${T}' } }), { T: 'tok' });
  assert.match(two.def.url, /^https:\/\/hub\.test\/s\/\$\{URL_KEY\}\/mcp\?apiKey=\$\{apiKey\}&mode=fast$/);
  assert.equal(two.fields.T, 'tok');
  assert.equal(lockDef(defOf({ command: 'x', env: { DATABASE_URL: 'postgres://a:b@c/d' } })).needs[0].secret, true);
  const auth = lockDef(defOf({ command: 'x', args: ['--header', `Authorization: Bearer ${SECRET}`] }));
  assert.ok(!JSON.stringify(auth.def).includes(SECRET));
});

test('도커·셸·이름 없는 열쇠처럼 섞어 적은 비밀값도 남지 않아요', () => {
  const raw = { command: 'docker', args: ['run', '-e', `GH_PAT=${SECRET}`, '-e', 'MODE=fast', `--header=X-Key: ${SECRET}`, SECRET, 'img/name:1.2'] };
  const { def, fields } = lockDef(defOf(raw));
  assert.ok(!JSON.stringify(def).includes(SECRET), JSON.stringify(def));
  assert.deepEqual([def.args[2 + 2], def.args.at(-1)], ['MODE=fast', 'img/name:1.2']);
  const back = (v) => v.replace(/\$\{(\w+)\}/g, (m, k) => fields[k]);
  assert.deepEqual(def.args.map(back), raw.args, '채우면 원래 명령과 같아요');
  for (const line of [`API_KEY=${SECRET} npx srv --port 3000`, `export T="${SECRET}"; npx srv`, `curl -H "Authorization: Bearer ${SECRET}" https://x.test`, `npx srv --token ${SECRET}`, `npx srv 'https://x.test/?key=${SECRET}'`]) {
    const sh = lockDef(defOf({ command: 'sh', args: ['-c', line] }));
    assert.ok(!JSON.stringify(sh.def).includes(SECRET), line);
    assert.equal(sh.def.args[1].replace(/\$\{(\w+)\}/g, (m, k) => sh.fields[k]), line);
  }
  assert.ok(!lockDef(defOf({ url: 'https://x.test/mcp?code=short1' })).def.url.includes('short1'));
  assert.equal(lockDef(defOf({ command: 'x', env: { SMTP_PASS: 'hunter2' } })).needs[0].secret, true);
});

test('설정을 통째로 넘긴 인자와 이름:비밀번호도 잠그고, 평범한 값은 그대로 둬요', () => {
  const back = (d, f) => d.args.map((v) => v.replace(/\$\{(\w+)\}/g, (m, k) => f[k] ?? m));
  const args = ['--config', '{"apiKey":"abc","deep":{"password":"p w"}}', '--user', 'admin:hunter2', '--user=root:hunter3', '-e', 'PWD=hunter4'];
  const { def, fields, needs } = lockDef(defOf({ command: 'x', args }));
  for (const s of ['abc', 'p w', 'hunter2', 'hunter3', 'hunter4']) assert.ok(!JSON.stringify(def).includes(s), `${s} ${JSON.stringify(def.args)}`);
  assert.deepEqual(back(def, fields), args);
  assert.ok(needs.length >= 4 && needs.every((n) => n.secret), JSON.stringify(needs));
  assert.equal(lockDef(defOf({ url: 'https://x.test/mcp?code=a%3D%3D' })).needs[0].secret, true);
  const plain = ['--config', '{"mode":"fast","port":3000}', '--token', '', '-u', '1000:1000', 'my-long-package-name-server2/dist/v2/index', '@scope/a-really-long-package-name-2', '--dir', 'packages/server3/build/output-files'];
  assert.deepEqual(lockDef(defOf({ command: 'x', args: plain })).def.args, plain);
  const sh = `curl -u admin:hunter2 https://x.test`;
  const one = lockDef(defOf({ command: 'sh', args: ['-c', sh] }));
  assert.ok(!one.def.args[1].includes('hunter2'));
  assert.equal(back(one.def, one.fields)[1], sh);
});

test('같은 서버인지: 판과 끝 빗금은 보지 않고, 주소로 잇는 명령은 그 주소로 봐요', () => {
  const s = (raw) => sameAs(defOf(raw));
  assert.equal(s({ command: 'npx', args: ['-y', '@x/a@1.0.0'] }), s({ command: '/usr/local/bin/npx', args: ['@x/a'] }));
  assert.notEqual(s({ command: 'npx', args: ['@x/a'] }), s({ command: 'npx', args: ['@x/b'] }));
  assert.notEqual(s({ url: 'https://a.test/mcp?project_ref=one' }), s({ url: 'https://a.test/mcp?project_ref=two' }), '? 뒤가 다르면 다른 것');
  assert.equal(s({ url: 'https://A.test/mcp/' }), s({ command: 'npx', args: ['mcp-remote', 'https://a.test/mcp'] }));
});

test('이름만 같고 값이 다른 것은 따로 가져와요', async (t) => {
  const { tools } = await setup(t, () => ({ '.claude.json': { mcpServers: { work: { type: 'http', url: 'https://m.test/mcp', headers: { Authorization: 'Bearer a' } }, home: { type: 'http', url: 'https://m.test/mcp', headers: { Authorization: 'Bearer b' } } } } }));
  const first = (await tools.found())[0];
  await tools.importFound([first.id]);
  assert.equal((await tools.found()).length, 1);
});

test('로고와 제목은 마켓의 같은 서비스에서', async (t) => {
  const { tools } = await setup(t, () => ({ '.claude.json': { mcpServers: { 'linear-server': { type: 'http', url: 'https://mcp.linear.app/mcp' } } } }), { items: [{ key: 'linear', title: 'Linear', desc: 'Issues', hasLogo: true, markets: [] }] });
  const [r] = await tools.found();
  assert.deepEqual([r.key, r.title, r.hasLogo], ['linear', 'Linear Server', true]);
});

test('홈이 비었거나 설정이 깨졌어도 조용히 비워요', async (t) => {
  const { home } = await setup(t, () => ({ '.claude.json': '{ broken', '.codex/config.toml': '[[[', '.cursor/mcp.json': '[]', '.claude/settings.json': { enabledPlugins: 'x' } }));
  assert.deepEqual(await scan({ home }), []);
  assert.deepEqual(await scan({ home: join(home, 'none') }), []);
});

test('원래 앱이 스스로 읽는 스킬은 그 앱에 다시 싣지 않아요', async (t) => {
  const { home, tools } = await setup(t, HOME);
  await tools.importFound((await tools.found()).filter((r) => r.kind === 'skill').map((r) => r.id));
  const ready = tools.store.ready();
  const names = (skills) => pickTools(ready, { own: { skills } }).map((x) => x.name).sort();
  assert.deepEqual(names(ownSkills('claude', { home })), ['report']);
  assert.deepEqual(names(ownSkills('codex', { home })), ['deep']);
  assert.deepEqual(names(ownSkills('kiro', { home })), ['deep', 'report']);
});

test('폰에는 이름만 가고, 모두 추가할 수 있어요', async (t) => {
  const { home, tools } = await setup(t, HOME);
  const phone = createRemoteTools({ tools, bad: () => new Error('bad') });
  const rows = await phone.run('found', {});
  assert.ok(rows.length && !JSON.stringify(rows).includes(SECRET) && !JSON.stringify(rows).includes(home));
  await assert.rejects(phone.run('import', { ids: [] }));
  const r = await phone.run('import', { ids: rows.map((x) => x.id) });
  assert.equal(r.tools.length, rows.length);
  assert.ok(!JSON.stringify(r).includes(SECRET));
});

const local = (n) => ({ command: 'npx', args: ['-y', `pkg-${n}`] });
const http = (url, headers) => ({ type: 'http', url, ...(headers ? { headers } : {}) });
const OPEN = (n) => `{\n // 내 서버\n "mcp": { "${n}": { "type": "local", "command": ["npx", "-y", "pkg-${n}"] }, }\n}`;
const EXT = { name: 'maps', version: '1', mcpServers: { roads: { command: 'node', args: ['${extensionPath}${/}srv.js'] } } };
for (const [label, agent, tree] of [
  ['OpenCode 의 opencode.jsonc', 'opencode', { '.config/opencode/opencode.jsonc': OPEN('srv') }],
  ['OpenCode 의 config.json', 'opencode', { '.config/opencode/config.json': OPEN('srv') }],
  ['OpenCode 의 주석이 든 opencode.json', 'opencode', { '.config/opencode/opencode.json': OPEN('srv') }],
  ['Kilo 의 kilo.json', 'kilo', { '.config/kilo/kilo.json': OPEN('srv') }],
  ['Kilo 의 kilo.jsonc', 'kilo', { '.config/kilo/kilo.jsonc': OPEN('srv') }],
  ['Gemini 의 확장', 'gemini', { '.gemini/extensions/maps-ext/gemini-extension.json': EXT }],
  ['Qwen 의 확장', 'qwen-code', { '.qwen/extensions/maps/qwen-extension.json': EXT }],
  ['폴더와 머리글의 이름이 다른 Claude 스킬', 'claude', { '.claude/skills/pdf-v2/SKILL.md': skill('pdf') }],
  ['앱마다 이름이 다른 같은 주소', 'cursor', { '.claude.json': { mcpServers: { 'linear-server': http('https://mcp.linear.test/mcp') } }, '.cursor/mcp.json': { mcpServers: { linear: { url: 'https://mcp.linear.test/mcp/' } } } }],
  ['앱마다 이름이 다른 같은 주소와 같은 값', 'claude', { '.cursor/mcp.json': { mcpServers: { a: http('https://k.test/mcp', { 'X-Key': SECRET }) } }, '.claude.json': { mcpServers: { b: http('https://k.test/mcp', { 'X-Key': SECRET }) } } }],
  ['Cursor 의 설정도 읽는 Grok', 'grok', { '.cursor/mcp.json': { mcpServers: { srv: local('srv') } } }],
  ['Codex', 'codex', { '.codex/config.toml': '[mcp_servers.srv]\nurl = "https://s.test/mcp"\n', '.claude.json': { mcpServers: { other: http('https://s.test/mcp') } } }],
]) test(`원래 앱에는 원래 것 하나만: ${label}`, async (t) => {
  const { home, tools } = await setup(t, () => tree);
  const rows = await tools.found();
  assert.ok(rows.length);
  await tools.importFound(rows.map((r) => r.id));
  tools.store.tools = tools.store.tools.map((x) => ({ ...x, mcps: x.mcps.map((m) => ({ ...m, state: 'ready' })) }));
  const load = (a) => pickTools(tools.store.ready(), { own: ownOf(a, { home, env: {} }) }).map((x) => x.name);
  assert.deepEqual(load(agent), []);
  assert.equal(load('kimi').length, rows.length, '다른 앱에는 실려요');
});

test('주소나 명령이 같아도 계정이나 자료가 다르면 원래 것이 있어도 실어요', async (t) => {
  const pg = (n, v) => ({ command: 'npx', args: ['-y', '@x/pg@1.0.0', n], env: { PASS: v } });
  const { home, tools } = await setup(t, () => ({
    '.claude.json': { mcpServers: { one: pg('one', 'a'), two: pg('two', 'b'), work: http('https://m.test/mcp', { Authorization: 'Bearer a' }) } },
    '.kiro/settings/mcp.json': { mcpServers: { db: pg('one', 'z'), home: http('https://m.test/mcp', { Authorization: 'Bearer z' }), off: { ...local('gone'), disabled: true } } },
    '.cursor/mcp.json': { mcpServers: { gone: local('gone') } },
  }));
  const rows = await tools.found();
  await tools.importFound(rows.map((r) => r.id));
  const names = pickTools(tools.store.ready(), { own: ownOf('kiro', { home, env: {} }) }).map((x) => x.mcps[0].name).sort();
  assert.deepEqual(names, ['gone', 'one', 'two', 'work'], '꺼 둔 것은 그 앱에 없는 것이에요');
});

test('다른 앱만 아는 변수(홈·경로를 가르는 글자)는 값을 묻지 않고 채워요', async (t) => {
  const { tools } = await setup(t, () => ({ '.cursor/mcp.json': { mcpServers: { notes: { command: 'node', args: ['${userHome}${/}notes${pathSeparator}srv.js'], env: { DIR: '${workspaceFolder}' } } } } }));
  const mine = await tools.importFound((await tools.found()).map((r) => r.id));
  assert.deepEqual([mine.tools[0].state, mine.tools[0].needs], ['ready', []]);
  assert.deepEqual(tools.store.tools[0].mcps[0].def.args, ['${HOME}/notes/srv.js']);
});

test('그 에이전트가 싣지 않는 것 때문에 앱의 도구가 빠지지 않아요: 저장소의 .mcp.json, 꺼 둔 확장', async (t) => {
  const url = 'https://mcp.linear.test/mcp';
  const { home, root } = await setup(t, (h) => ({
    'work/.mcp.json': { mcpServers: { 'linear-server': http(url) } },
    '.gemini/extensions/c7/gemini-extension.json': { name: 'c7', mcpServers: { c7: local('c7') } },
    '.gemini/extensions/extension-enablement.json': { c7: { overrides: [`!${h}/*`, `${h}/yes/`] } },
  }));
  assert.ok(root);
  const cwd = join(home, 'work');
  const linear = { name: 'linear', kind: 'mcp', source: { type: 'market' }, dir: '', pack: { skills: [] }, mcps: [{ name: 'linear', def: { type: 'http', url, headers: {} } }] };
  const c7 = { ...linear, name: 'c7', mcps: [{ name: 'c7', def: { type: 'stdio', ...local('c7'), env: {} } }] };
  const load = (agent, at) => pickTools([linear, c7], { own: ownOf(agent, { home, cwd: at, env: {} }) }).map((x) => x.name);
  assert.deepEqual(load('gemini', cwd), ['linear', 'c7']);
  assert.deepEqual(load('claude', cwd), ['c7'], 'Claude 는 저장소의 것을 읽음');
  assert.deepEqual(load('gemini', join(home, 'yes')), ['linear'], '그 폴더에서만 다시 켠 확장');
});

test('YAML 의 빈 값은 가져오기를 막지 않아요', async (t) => {
  const { tools } = await setup(t, () => ({ '.config/goose/config.yaml': 'extensions:\n  memo: { enabled: true, type: stdio, cmd: npx, args: null, envs: { A: null } }\n', '.hermes/config.yaml': 'mcp_servers:\n  wikis: { command: uvx, args: ~, url: null, enabled: null }\n' }));
  await tools.importFound((await tools.found()).map((r) => r.id));
  assert.deepEqual(tools.store.tools.map((x) => [x.title, x.mcps[0].def.command, x.mcps[0].def.args, x.mcps[0].def.env.A || '']).sort(), [['Memo', 'npx', [], ''], ['Wikis', 'uvx', [], '']]);
});

test('YAML 로 적는 앱(Goose·Hermes)의 MCP 도 찾아 가져와요: 기본 제공과 꺼 둔 것은 빼고, 키체인에 둔 값은 물어요', async (t) => {
  const { tools } = await setup(t, () => ({
    '.config/goose/config.yaml': `GOOSE_PROVIDER: x
extensions:
  developer: { enabled: true, type: builtin, name: developer }
  off: { enabled: false, type: stdio, cmd: npx, args: [off-mcp] }
  ledger:
    enabled: true
    type: stdio
    cmd: npx
    args: ["-y", "ledger-mcp"]
    envs: { LEDGER_TOKEN: "${SECRET}" }
    env_keys: [LEDGER_KEY]
  notes:
    enabled: true
    type: streamable_http
    uri: https://notes.example/mcp
`,
    '.hermes/config.yaml': `model: x
mcp_servers:
  wikis:
    command: uvx
    args: [wikis-mcp]
  files:
    url: "https://files.example/mcp"
    headers:
      Authorization: "Bearer ${SECRET}"
`,
  }));
  const rows = await tools.found();
  assert.deepEqual(rows.map((r) => [r.title, r.from]).sort(), [['Files', ['hermes']], ['Ledger', ['goose']], ['Notes', ['goose']], ['Wikis', ['hermes']]]);
  assert.ok(!JSON.stringify(rows).includes(SECRET));
  const mine = await tools.importFound(rows.map((r) => r.id));
  const of = (title) => tools.store.tools.find((x) => x.title === title);
  assert.deepEqual([of('Ledger').mcps[0].def.command, of('Ledger').mcps[0].def.args], ['npx', ['-y', 'ledger-mcp']]);
  assert.equal((await tools.secrets.get(of('Ledger').id)).fields.LEDGER_TOKEN, SECRET);
  assert.deepEqual(mine.tools.find((x) => x.title === 'Ledger').needs.filter((n) => n.required && !n.filled).map((n) => n.key), ['LEDGER_KEY']);
  assert.equal(of('Notes').mcps[0].def.url, 'https://notes.example/mcp');
  assert.deepEqual(['a: [', '- 1', '', 'extensions: 3'].map((x) => serversIn(readConf(x, '.config/goose/config.yaml'))), [{}, {}, {}, {}], '깨진 파일은 없는 것으로');
});

test('YAML 의 값은 적힌 글 그대로 읽고, 일부만 깨졌거나 자기를 가리키는 파일은 없는 것으로 봐요', () => {
  const read = (x) => serversIn(readConf(x, '.hermes/config.yaml'));
  const { bot } = read('base: &b { command: npx }\nmcp_servers:\n  bot:\n    <<: *b\n    args: [123456789012345678]\n    env: { GUILD: 123456789012345678, PIN: 0012345, VER: 1.10 }\n    enabled: no\n');
  assert.deepEqual(bot, { command: 'npx', args: ['123456789012345678'], env: { GUILD: '123456789012345678', PIN: '0012345', VER: '1.10' }, enabled: false });
  // 따옴표 없는 null·~·빈 값은 없는 것, 따옴표 안의 "null" 은 글
  assert.deepEqual(read('mcp_servers:\n  a:\n    command: uvx\n    args: ~\n    url: null\n    enabled:\n    env: { A: null, B: "null" }\n').a, { command: 'uvx', args: null, url: null, enabled: null, env: { A: null, B: 'null' } });
  assert.deepEqual(read('mcp_servers:\n  a:\n    command: "uv\n'), {});
  assert.deepEqual(read('mcp_servers:\n  a: &a { command: npx, self: *a }\n'), {});
});

test('Figma 처럼 이 Mac 의 앱으로 잇는 도구는 앞서 로그인·토큰 상태였어도 값을 묻지 않고 바로 다시 이어요', async (t) => {
  const { tools } = await setup(t, () => ({ '.hermes/config.yaml': 'mcp_servers:\n  figma:\n    url: https://mcp.figma.com/mcp\n    headers: { Authorization: "Bearer ${FIGMA_TOKEN}" }\n' }));
  const { tools: [x] } = await tools.importFound((await tools.found()).map((r) => r.id));
  assert.deepEqual(x.needs, []);
  assert.ok(tools.store.secretNeeds(tools.store.get(x.id), {}, true).some((n) => n.key === 'FIGMA_TOKEN' && n.secret), '다른 앱에 적을 때는 비밀로 봐요');
  for (const patch of [{ state: 'login', token: undefined }, { state: 'fields', token: true }]) {
    tools.store.noticed(x.id, tools.store.get(x.id).mcps[0].name, patch);
    tools.links.auth.login = () => assert.fail('로그인을 열면 안 돼요');
    const [now] = (await tools.login(x.id)).tools;
    assert.deepEqual([now.needs, ['ready', 'failed'].includes(now.state)], [[], true]);
  }
});
