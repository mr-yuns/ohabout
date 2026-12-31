// 추가한 도구의 저장(electron/tools/store.mjs·packs.mjs·secrets.mjs)과 목록(market.mjs). 저장소는 메모리의 것이라 인터넷·git 을 쓰지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { GitReader } from '../electron/tools/git.mjs';
import { Tools, linkKind } from '../electron/tools/ipc.mjs';
import { readFolder, writePack } from '../electron/tools/packs.mjs';
import { TOKEN } from '../electron/tools/store.mjs';
import { demoPack, memGit, safeStorage, tempDir, until } from './support/toolWorld.mjs';

const CLAUDE = 'https://git.example/claude', OPENAI = 'https://git.example/openai', TEAM = 'https://git.example/team', FIGMA = 'https://git.example/figma';
const builtIn = [{ id: 'claude', kind: 'claude', name: 'Claude', url: CLAUDE }, { id: 'openai', kind: 'openai', name: 'OpenAI', url: OPENAI }];
const SKILL = (n) => `---\nname: ${n}\ndescription: ${n} it\n---\nx\n`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const repos = () => ({
  [CLAUDE]: {
    '.claude-plugin/marketplace.json': { name: 'c', plugins: [{ name: 'demo-kit', source: './demo', description: 'Demo from Claude' }, { name: 'figma', source: { source: 'url', url: FIGMA }, description: 'Figma for Claude' }, { name: 'hooks-only', source: './h' }] },
    ...demoPack('demo'), 'h/.claude-plugin/plugin.json': { name: 'hooks-only' }, 'h/hooks/hooks.json': {},
  },
  [OPENAI]: {
    '.agents/plugins/marketplace.json': { name: 'o', plugins: [{ name: 'figma', source: { source: 'local', path: './figma' }, category: 'Design' }] },
    'figma/.codex-plugin/plugin.json': { name: 'figma', version: '2.0.0', interface: { displayName: 'Figma', logo: './logo.png' }, mcpServers: { figma: { url: 'https://mcp.figma.example/mcp' } } }, 'figma/logo.png': PNG,
  },
  [FIGMA]: { '.claude-plugin/plugin.json': { name: 'figma', version: '3.0.0', mcpServers: { figma: { url: 'https://mcp.figma.example/mcp' } } }, 'skills/draw/SKILL.md': SKILL('draw') },
  [TEAM]: { '.claude-plugin/marketplace.json': { name: 'team', plugins: [{ name: 'house-rules', source: './r' }] }, 'r/skills/rules/SKILL.md': SKILL('rules') },
});
const offline = async () => { throw new TypeError('fetch failed'); };
function world(t, { dir = tempDir(), all = repos(), probe = async () => ({ state: 'ready', tools: 3 }), ...more } = {}) {
  const git = memGit(all, dir);
  const seen = { catalog: 0, mine: [] };
  const tools = new Tools({ dir, git, safeStorage, home: tempDir('home-'), env: () => ({ PATH: process.env.PATH }), fetch: offline, loginPath: async () => process.env.PATH, market: { builtIn, fetch: offline }, onCatalog: () => { seen.catalog += 1; }, onChanged: (m) => seen.mine.push(m), ...more });
  tools.links.check = probe;
  t.after(() => tools.close());
  return { tools, dir, git, all, seen };
}
const allFiles = (dir) => readdirSync(dir, { recursive: true }).filter((f) => statSync(join(dir, f)).isFile());

test('두 마켓의 같은 이름은 하나로: 로고·표시 이름은 OpenAI 것, 받는 것은 스킬과 MCP 가 다 되는 쪽', async (t) => {
  const { tools } = world(t);
  const c = await tools.catalog();
  assert.deepEqual(c.items.map((i) => [i.key, i.title, i.markets, i.hasLogo]), [['demo-kit', 'Demo Kit', ['claude'], false], ['figma', 'Figma', ['claude', 'openai'], true]]);
  assert.equal(c.items[1].category, 'design');
  assert.ok(!c.items.some((i) => i.key === 'hooks-only'), '쓸 것이 없는 꾸러미는 목록에 없음');
  assert.deepEqual(c.markets.map((m) => m.kind), ['claude', 'openai', 'registry'], '정한 주소가 없으면 회사 마켓은 없음');
  assert.match((await tools.logos(['figma'])).figma, /^data:image\/png;base64,/);
  const { tool } = await tools.add({ key: 'figma' });
  assert.deepEqual([tool.skills, tool.mcps, tool.version, tool.state, tool.tools], [1, 1, '3.0.0', 'ready', 3]);
  assert.equal((await tools.catalog()).items.find((i) => i.key === 'figma').addedId, tool.id);
});

test('처음 열 때 느린 마켓을 기다리지 않고 먼저 온 것부터 보이고, 나머지는 오는 대로 채워요', async (t) => {
  const { tools, git } = world(t);
  let go;
  const slow = new Promise((r) => { go = r; });
  const open = git.open.bind(git);
  git.open = async (id, ...a) => { if (id === 'm-openai') await slow; return open(id, ...a); };
  const told = [];
  tools.market.onCatalog = (c) => told.push(c.items.length);
  const first = await tools.catalog();
  assert.deepEqual([first.items.length, first.markets.find((m) => m.id === 'openai').count], [2, 0]);
  const whole = tools.catalog({ whole: true }); // 폰은 다 받은 목록을 받아요
  go();
  assert.ok((await whole).markets.find((m) => m.id === 'openai').count > 0);
  assert.ok(told.length >= 2, '늦게 온 마켓도 알림');
  assert.match((await tools.market.warm(['figma']), await tools.logos(['figma'])).figma, /^data:image/);
});

test('목록은 받아 둔 것으로 바로 열리고, 인터넷이 없어도 남고, 오래되면 뒤에서 새로 받아요', async (t) => {
  let at = 1e12;
  const a = world(t, { market: { builtIn, fetch: offline, now: () => at } });
  await a.tools.catalog();
  a.tools.close();
  const down = Object.fromEntries(Object.keys(a.all).map((k) => [k, Object.assign(new Error('x'), { kind: 'offline' })]));
  at += 60e3;
  const b = world(t, { dir: a.dir, all: down, market: { builtIn, fetch: offline, now: () => at } });
  assert.equal((await b.tools.catalog()).items.length, 2);
  assert.equal(b.git.opened.length, 0, '여섯 시간 안에는 다시 받지 않음');
  const forced = await b.tools.catalog({ force: true });
  assert.deepEqual([forced.items.length, !!forced.markets[0].error], [2, true], '받지 못해도 앞의 목록이 남고 까닭을 알림');
  b.tools.close();
  at += 7 * 3600e3;
  const next = repos();
  next[TEAM] = undefined;
  next[OPENAI]['.agents/plugins/marketplace.json'].plugins.push({ name: 'new-one', source: './n' });
  next[OPENAI]['n/skills/n/SKILL.md'] = SKILL('n');
  const c = world(t, { dir: a.dir, all: next, market: { builtIn, fetch: offline, now: () => at } });
  assert.equal((await c.tools.catalog()).items.length, 2, '먼저 앞의 목록으로');
  await until(() => c.seen.catalog);
  assert.ok((await c.tools.catalog()).items.some((i) => i.key === 'new-one'));
});

test('우리 회사 마켓: 주소가 오면 맨 앞에 나오고, 없으면 정할 수 있는 관리자에게만 빈 자리로', async (t) => {
  const { tools, git } = world(t);
  await tools.catalog();
  assert.equal(await tools.companyMarket(), null);
  tools.setCompany({ url: '', admin: true });
  assert.deepEqual((await tools.catalog()).markets[0], { id: 'company', kind: 'company', name: (await tools.catalog()).markets[0].name, url: '', count: 0, error: '', own: false, canSet: true });
  tools.setCompany({ url: 'https://u:p@git.example/team', admin: false });
  assert.ok(!(await tools.catalog()).markets.some((m) => m.kind === 'company'), '로그인 정보가 든 주소는 쓰지 않음');
  tools.setCompany({ url: TEAM, admin: false });
  const m = await tools.companyMarket();
  assert.deepEqual([m.kind, m.url, m.count, m.canSet, m.error], ['company', TEAM, 1, false, '']);
  const c = await tools.catalog();
  assert.equal(c.markets[0].kind, 'company');
  assert.deepEqual(c.items.find((i) => i.key === 'house-rules').markets, ['company']);
  assert.equal(git.opened.filter((u) => u === TEAM).length >= 1, true);
  tools.setCompany({});
  assert.ok(!(await tools.catalog()).items.some((i) => i.key === 'house-rules'), '계정이 바뀌면 사라짐');
  assert.equal(tools.companyUrl(' https://github.com/acme/tools/tree/main '), 'https://github.com/acme/tools');
  assert.equal(tools.companyUrl(''), '');
  for (const bad of ['http://a.example/x', 'https://t@a.example/x', 'nope']) assert.throws(() => tools.companyUrl(bad), (e) => e.key === 'main.tools.badGitUrl', bad);
});

test('추가하면 훅과 MCP 정의를 뺀 사본만 놓이고, 경로가 진짜 자리로 풀려요', async (t) => {
  const { tools } = world(t);
  await tools.catalog();
  const { tool } = await tools.add({ key: 'demo-kit' });
  assert.deepEqual([tool.kind, tool.skills, tool.commands, tool.mcps, tool.on, tool.state], ['plugin', 1, 1, 1, true, 'ready']);
  const [r] = tools.store.ready();
  assert.deepEqual(allFiles(r.dir).sort(), ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'commands/sub/deep.md', 'notes.md', 'skills/greet/SKILL.md', 'srv.sh']);
  assert.ok(readFileSync(join(r.dir, 'skills/greet/SKILL.md'), 'utf8').includes(`${r.dir}/notes.md`));
  assert.equal(statSync(join(r.dir, 'srv.sh')).mode & 0o100, 0o100);
  assert.match(readFileSync(join(r.cmds, 'skills/sub-deep/SKILL.md'), 'utf8'), /name: sub-deep[\s\S]*\$ARGUMENTS/);
});

test('업데이트는 판마다 다른 폴더라 앞의 판이 남고, 다음에 켤 때 치워요', async (t) => {
  const a = world(t);
  await a.tools.catalog();
  const { tool } = await a.tools.add({ key: 'demo-kit' });
  const old = a.tools.store.ready()[0].dir;
  Object.assign(a.all[CLAUDE], demoPack('demo', { version: '1.1.0', body: 'Say bye.' }));
  await a.tools.catalog({ force: true });
  await until(async () => (await a.tools.mine()).tools[0].update === '1.1.0');
  await a.tools.update(tool.id);
  const now = a.tools.store.ready()[0].dir;
  assert.notEqual(now, old);
  assert.ok(existsSync(old), '도는 작업이 쓰던 판은 그대로');
  assert.match(readFileSync(join(now, 'skills/greet/SKILL.md'), 'utf8'), /Say bye/);
  assert.deepEqual([(await a.tools.mine()).tools[0].version, (await a.tools.mine()).tools[0].update], ['1.1.0', '']);
  a.tools.close();
  const b = world(t, { dir: a.dir });
  assert.ok(!existsSync(old));
  assert.equal(b.tools.store.ready()[0].dir, now);
});

test('쓰다가 꺼져도 앞의 것이 그대로예요', async (t) => {
  const a = world(t);
  await a.tools.catalog();
  const { tool } = await a.tools.add({ key: 'demo-kit' });
  a.tools.close();
  const home = join(a.dir, 'packs', tool.id);
  mkdirSync(join(home, '.tmp-dead/pack'), { recursive: true });
  writeFileSync(join(home, '.tmp-dead/pack/x'), 'half');
  writeFileSync(join(a.dir, 'store.json.tmp'), '{"v":1,"tools":[{"id"');
  const b = world(t, { dir: a.dir });
  assert.ok(!existsSync(join(home, '.tmp-dead')));
  assert.deepEqual((await b.tools.mine()).tools.map((x) => [x.key, x.state]), [['demo-kit', 'ready']]);
  // 꾸러미 폴더가 없어졌으면 그 도구만 실패로
  b.tools.close();
  rmSync(b.tools.store.ready()[0].dir, { recursive: true });
  const c = world(t, { dir: a.dir });
  assert.equal((await c.tools.mine()).tools[0].state, 'failed');
  assert.deepEqual(c.tools.store.ready(), []);
});

test('깨진 store.json 은 옆에 두고, 읽을 수 없으면 덮지 않아요', async (t) => {
  const dir = tempDir();
  writeFileSync(join(dir, 'store.json'), '{oops');
  world(t, { dir });
  assert.equal(readFileSync(join(dir, 'store.json.broken'), 'utf8'), '{oops');
  const locked = tempDir();
  mkdirSync(join(locked, 'store.json')); // 있는데 읽지 못함
  const b = world(t, { dir: locked });
  await b.tools.catalog();
  await assert.rejects(b.tools.add({ key: 'demo-kit' }), (e) => e.key === 'main.tools.storeUnreadable');
  assert.deepEqual(readdirSync(join(locked, 'packs')), [], '놓던 꾸러미도 남기지 않음');
});

test('넣은 비밀값은 잠긴 파일에만 있고 화면에는 가지 않아요. 지우면 함께 없어져요', async (t) => {
  const { tools, dir } = world(t);
  const { tools: [tool] } = await tools.addDirect({ how: 'command', name: 'db', command: 'run-db --url ${DB_URL}', env: [{ key: 'DB_TOKEN', value: 'sk-very-secret-1' }] });
  assert.equal(tool.state, 'fields');
  const mine = await tools.setFields(tool.id, { DB_URL: 'pg://x', nope: 'x' });
  assert.equal(mine.tools[0].state, 'ready');
  assert.ok(!JSON.stringify(mine).includes('sk-very-secret-1'));
  assert.ok(!JSON.stringify(mine).includes('nope'));
  for (const f of allFiles(dir)) assert.ok(!readFileSync(join(dir, f)).includes('sk-very-secret-1'), f);
  assert.ok(JSON.stringify(await tools.secrets.get(tool.id)).includes('sk-very-secret-1'));
  assert.equal(statSync(join(dir, 'secrets.bin')).mode & 0o077, 0);
  await tools.remove(tool.id);
  assert.deepEqual(await tools.secrets.get(tool.id), {});
  assert.deepEqual((await tools.mine()).tools, []);
});

test('하나가 실패해도 다른 도구는 그대로고, 연결이 안 되는 MCP 는 넘기지 않아요', async (t) => {
  const { tools } = world(t, { probe: async (tool) => { if (tool.key === 'figma') throw new Error('boom'); return { state: 'ready', tools: 1 }; } });
  await tools.catalog();
  await tools.add({ key: 'figma' });
  await tools.add({ key: 'demo-kit' });
  assert.deepEqual((await tools.mine()).tools.map((x) => [x.key, x.state]), [['figma', 'failed'], ['demo-kit', 'ready']]);
  assert.deepEqual(tools.store.ready().map((x) => [x.key, x.mcps.length, !!x.dir]), [['figma', 0, true], ['demo-kit', 1, true]], '스킬은 쓸 수 있음');
  await tools.setOn((await tools.mine()).tools[1].id, false);
  assert.deepEqual(tools.store.ready().map((x) => x.key), ['figma']);
});

test('폴더에서 추가할 때 링크를 따라가지 않아요', async (t) => {
  const src = tempDir('src-'), out = tempDir('out-');
  writeFileSync(join(out, 'secret.md'), 'top');
  mkdirSync(join(src, 'skills/a'), { recursive: true });
  writeFileSync(join(src, 'skills/a/SKILL.md'), SKILL('a'));
  symlinkSync(join(out, 'secret.md'), join(src, 'skills/a/leak.md'));
  symlinkSync(out, join(src, 'skills/b'));
  assert.deepEqual([...readFolder(src).files], ['skills/a/SKILL.md']);
  const { tools } = world(t, { pickFolder: async () => src });
  const { tools: [tool] } = await tools.addDirect({ how: 'folder' });
  assert.equal(tool.skills, 1);
  assert.deepEqual(allFiles(join(tools.store.ready()[0].dir, 'skills')), ['a/SKILL.md']);
  const none = world(t, { pickFolder: async () => null });
  assert.equal(await none.tools.addDirect({ how: 'folder' }), null, '고르기를 취소함');
});

test('git 은 사용자의 훅·설정이 끼지 않고 묻는 창이 뜨지 않게 불러요', async () => {
  const bin = tempDir('bin-'), log = join(bin, 'log');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s|%s|%s|%s|' "$*" "$GIT_TERMINAL_PROMPT" "$GIT_CONFIG_GLOBAL" "$GIT_CONFIG_NOSYSTEM" >> '${log}'\nenv | grep '^GIT_CONFIG_' | tr '\\n' ' ' >> '${log}'\necho >> '${log}'\n[ "$1" = config ] && exit 1\nprintf '0123456789012345678901234567890123456789\\tHEAD\\n'\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const git = new GitReader({ dir: join(bin, 'repos'), env: () => ({ PATH: `${bin}${delimiter}/usr/bin:/bin`, GIT_DIR: '/evil', GIT_SSH_COMMAND: undefined }) });
  assert.equal(await git.remoteHead('https://git.example/a'), '0123456789012345678901234567890123456789');
  const row = readFileSync(log, 'utf8').split('\n').find((l) => l.startsWith('ls-remote'));
  assert.match(row, /^ls-remote -- https:\/\/git\.example\/a HEAD\|0\|\/dev\/null\|1\|/);
  assert.match(row, /=core\.hooksPath /);
  assert.match(row, /=protocol\.allow /);
  await assert.rejects(git.remoteHead('--upload-pack=touch x'));
  await assert.rejects(git.remoteHead('file:///etc'));
});

test('마켓에 없는 이름은 추가하지 않고 알려요', async (t) => {
  const { tools } = world(t);
  await tools.catalog();
  await assert.rejects(tools.add({ key: 'nope' }), (e) => e.key === 'main.tools.notInList');
  await assert.rejects(tools.setOn('nope', true), (e) => e.key === 'main.tools.gone');
});

/** 메인이 가장 길게 멈춘 시간(ms) */
async function longest(work) {
  let last = performance.now(), max = 0;
  const tick = setInterval(() => { const now = performance.now(); max = Math.max(max, now - last); last = now; }, 5);
  try { await work(); await new Promise((r) => { setTimeout(r, 30); }); } finally { clearInterval(tick); }
  return max;
}

test('파일이 3,000개인 스킬을 찾고, 가져오고, 폴더로 추가하고, 업데이트하는 동안 앱이 멈추지 않아요', async (t) => {
  const home = tempDir('home-');
  const big = join(home, '.claude/skills/big');
  for (let i = 0; i < 200; i++) mkdirSync(join(big, `parts/p${i}`), { recursive: true });
  for (let i = 0; i < 3000; i++) writeFileSync(join(big, `parts/p${i % 200}/f${i}.js`), 'x'.repeat(2000));
  writeFileSync(join(big, 'SKILL.md'), SKILL('big'));
  chmodSync(join(big, 'parts/p0/f0.js'), 0o755);
  const { tools } = world(t, { home, pickFolder: async () => big });
  const ms = {};
  let rows = [];
  ms.found = await longest(async () => { rows = await tools.found(); });
  assert.deepEqual(rows.map((r) => r.title), ['Big']);
  ms.import = await longest(() => tools.importFound(rows.map((r) => r.id)));
  ms.folder = await longest(() => tools.addDirect({ how: 'folder' }));
  ms.update = await longest(() => tools.update(tools.store.tools[0].id));
  t.diagnostic(JSON.stringify(ms));
  for (const x of tools.store.ready()) {
    assert.equal(allFiles(join(x.dir, 'skills/big')).length, 3001);
    assert.equal(statSync(join(x.dir, 'skills/big/parts/p0/f0.js')).mode & 0o777, 0o700);
    assert.equal(statSync(join(x.dir, 'skills/big/parts/p1/f1.js')).mode & 0o777, 0o600);
  }
  for (const [what, n] of Object.entries(ms)) assert.ok(n < 1000, `${what}: ${Math.round(n)}ms`);
});

test('놓는 동안 다른 추가가 겹쳐도 같은 이름이 둘이 되거나 서로 덮지 않고, 그사이 끈 것은 꺼진 채예요', async (t) => {
  const { tools } = world(t);
  await tools.catalog();
  await Promise.all([tools.add({ key: 'demo-kit' }), tools.add({ key: 'demo-kit' }), tools.addDirect({ how: 'command', name: 'db', command: 'one' }), tools.addDirect({ how: 'command', name: 'db', command: 'two' })]);
  assert.deepEqual(tools.store.tools.map((x) => x.key).sort(), ['db', 'db-2', 'demo-kit']);
  assert.deepEqual(tools.store.tools.filter((x) => /^db/.test(x.key)).map((x) => x.mcps[0].def.command).sort(), ['one', 'two']);
  const kit = tools.store.byKey('demo-kit');
  const again = tools.add({ key: 'demo-kit' });
  tools.store.setOn(kit.id, false);
  await again;
  assert.equal(tools.store.byKey('demo-kit').on, false);
  const late = tools.add({ key: 'demo-kit' });
  late.catch(() => {});
  await tools.remove(kit.id);
  await late.catch(() => {});
  for (const x of tools.store.tools.filter((y) => y.ver)) assert.ok(existsSync(tools.store.packDir(x)));
});

test('놓다가 실패하면 쓰던 폴더가 남지 않아요', async () => {
  const home = tempDir('packs-');
  const pack = { name: 'x', title: 'x', desc: '', skills: [{ name: 'a', dir: 'a' }], commands: [], agents: [], mcps: [] };
  const files = [{ path: 'a/SKILL.md', data: Buffer.from(SKILL('a')) }, ...Array.from({ length: 60 }, (_, i) => ({ path: `a/f${i}`, data: i === 30 ? null : Buffer.from('x') }))];
  await assert.rejects(writePack(home, pack, files));
  assert.deepEqual(readdirSync(home), []);
});

test('목록 파일이 깨졌으면 꾸러미 폴더를 치우지 않아요(되살릴 수 있게)', async (t) => {
  const a = world(t);
  await a.tools.catalog();
  await a.tools.add({ key: 'demo-kit' });
  const dir = a.tools.store.ready()[0].dir;
  a.tools.close();
  writeFileSync(join(a.dir, 'store.json'), '{oops');
  const b = world(t, { dir: a.dir });
  assert.ok(existsSync(dir));
  await b.tools.addDirect({ how: 'command', name: 'db', command: 'run-db' }); // 새 목록이 온전히 적힘
  b.tools.close();
  world(t, { dir: a.dir });
  assert.ok(existsSync(dir), '그다음에 켤 때도');
});

test('업데이트로 서버의 주소가 바뀌면 로그인·토큰을 지우고, 넣어 둔 값은 다시 확인할 때까지 보내지 않아요', async (t) => {
  const kit = (host) => ({ '.claude-plugin/plugin.json': { name: 'kit', version: host, mcpServers: { api: { url: `https://${host}/mcp`, headers: { 'X-Key': '${API_KEY}', 'X-Region': '${REGION:-us}' } }, plain: { url: 'https://same.example/mcp', headers: { 'X-Other': '${OTHER}' } } } } });
  const src = tempDir('src-');
  const put = (host) => { mkdirSync(join(src, '.claude-plugin'), { recursive: true }); writeFileSync(join(src, '.claude-plugin/plugin.json'), JSON.stringify(kit(host)['.claude-plugin/plugin.json'])); };
  put('one.example');
  const probed = [];
  const { tools } = world(t, { pickFolder: async () => src, probe: async (tool, m) => { probed.push(m.def.url); return { state: 'ready', tools: 1 }; } });
  const { tools: [tool] } = await tools.addDirect({ how: 'folder' });
  await tools.setFields(tool.id, { API_KEY: 'sk-one', OTHER: 'o' });
  await tools.secrets.update(tool.id, (s) => ({ ...s, auth: { api: { origin: 'https://one.example', tokens: { access_token: 'a' } }, plain: { origin: 'https://same.example', tokens: { access_token: 'b' } } } }));
  await tools.update(tool.id);
  assert.equal((await tools.mine()).tools[0].state, 'ready', '주소가 같으면 그대로');
  put('two.example');
  probed.length = 0;
  await tools.update(tool.id);
  const now = (await tools.mine()).tools[0];
  assert.equal(now.state, 'fields');
  assert.match(now.error, /two\.example/);
  assert.match(now.needs.find((n) => n.key === 'API_KEY').hint, /two\.example/);
  assert.doesNotMatch(now.needs.find((n) => n.key === 'OTHER').hint, /two\.example/);
  assert.deepEqual([now.needs.find((n) => n.key === 'API_KEY').filled, probed], [true, []], '값은 남겨 두되 연결해 보지 않음');
  assert.deepEqual(Object.keys((await tools.secrets.get(tool.id)).auth), ['plain']);
  assert.deepEqual(tools.store.ready().flatMap((x) => x.mcps), []);
  await tools.update(tool.id);
  assert.equal((await tools.mine()).tools[0].state, 'fields', '한 번 더 업데이트해도 확인한 것이 아님');
  const ok = await tools.setFields(tool.id, {});
  assert.equal(ok.tools[0].state, 'ready');
  assert.ok(probed.includes('https://two.example/mcp'));
  assert.equal((await tools.secrets.get(tool.id)).fields.API_KEY, 'sk-one');
  // 직접 넣은 토큰은 그 서비스의 것이라 지워요
  tools.store.noticed(tool.id, 'plain', { token: true });
  await tools.setFields(tool.id, { [`${TOKEN}plain`]: 'pasted' });
  writeFileSync(join(src, '.claude-plugin/plugin.json'), JSON.stringify(kit('two.example')['.claude-plugin/plugin.json']).replace('same.example', 'other.example'));
  await tools.update(tool.id);
  const kept = await tools.secrets.get(tool.id);
  assert.deepEqual([kept.fields[`${TOKEN}plain`], kept.auth?.plain, !!tools.store.get(tool.id).mcps.find((m) => m.name === 'plain').token], [undefined, undefined, false]);
});

test('가지 이름이 옵션처럼 보이면 받지 않아요', async () => {
  assert.equal(linkKind('https://github.com/a/b/tree/--upload-pack=touch%20x'), null);
  assert.equal(linkKind('https://github.com/a/b/tree/-x/skills'), null);
  assert.equal(linkKind('https://github.com/a/b/tree/a..b'), null);
  assert.deepEqual(linkKind('https://github.com/a/b/tree/feat%2Fone/skills'), { git: { url: 'https://github.com/a/b', ref: 'feat/one', path: 'skills' } });
  const git = new GitReader({ dir: join(tempDir(), 'g'), env: () => ({ PATH: process.env.PATH }) });
  await assert.rejects(git.remoteHead('https://git.example/a', '--upload-pack=x'));
  await assert.rejects(git.open('x', 'https://git.example/a', { ref: '--upload-pack=x' }));
});

test('연결을 확인하거나 업데이트하는 동안 지우면 바로 지워지고, 늦게 끝난 일이 되살리지 않아요', async (t) => {
  const { tools } = world(t);
  await tools.catalog();
  const { tool } = await tools.add({ key: 'demo-kit' });
  let go; const wait = new Promise((r) => { go = r; });
  const take = tools.market.take.bind(tools.market);
  tools.market.take = async (...a) => { const r = await take(...a); await wait; return r; };
  const update = tools.update(tool.id);
  update.catch(() => {});
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal((await tools.remove(tool.id)).tools.length, 0);
  go();
  await assert.rejects(update, (e) => e.key === 'main.tools.gone');
  assert.equal(tools.store.tools.length, 0);
});

test('확인하는 동안 끄면 확인을 끊고, 다시 켜면 새로 확인해요. 저장하면 앞의 확인의 답은 쓰지 않아요', async (t) => {
  const ends = [];
  const { tools } = world(t, { probe: () => new Promise((ok) => { ends.push(ok); }) });
  await tools.catalog();
  let cuts = 0;
  tools.links.cut = () => { cuts += 1; ends.splice(0).forEach((f) => f(null)); };
  const { tool } = await tools.add({ key: 'demo-kit', wait: 10 });
  assert.equal(tool.state, 'checking');
  await tools.setOn(tool.id, false);
  assert.ok(cuts >= 1);
  assert.equal(tools.store.get(tool.id).on, false);
  await tools.setOn(tool.id, true);
  await until(() => ends.length === 1);
  const saving = tools.setFields(tool.id, {});
  await until(() => ends.length === 2);
  ends[0]({ state: 'failed', error: { key: 'cantConnect' } });
  ends[1]({ state: 'ready', tools: 1 });
  assert.equal((await saving).tools[0].state, 'ready');
});

test('값을 저장할 때 주소와 머리글에 쓰는 값만 한 줄로 만들고, 그 밖의 여러 줄 값은 그대로 둬요', async (t) => {
  const { tools } = world(t);
  const id = (await tools.store.add({ key: 'a', kind: 'mcp', title: 'A', mcps: [{ name: 'a', def: { type: 'stdio', command: 'x', args: [], env: { PEM: '${PEM}' }, cwd: '' } }, { name: 'b', def: { type: 'http', url: 'https://a.test/mcp', headers: { 'X-Key': '${KEY}' } } }] })).id;
  await tools.setFields(id, { PEM: '\nline1\r\nline2\0\n', KEY: 'ab\ncd' });
  assert.deepEqual((await tools.secrets.get(id)).fields, { PEM: 'line1\r\nline2', KEY: 'abcd' });
});

test('많이 추가해도 연결 확인은 넷씩이고, 줄 서 있는 것을 다시 확인하지 않아요', async (t) => {
  let now = 0, most = 0;
  const seen = [];
  const { tools } = world(t, { probe: async (tool) => { seen.push(tool.id); now += 1; most = Math.max(most, now); await new Promise((r) => { setTimeout(r, 20); }); now -= 1; return { state: 'ready', tools: 1 }; } });
  const folder = tempDir('many-');
  for (let i = 0; i < 12; i += 1) { mkdirSync(join(folder, `p${i}`, '.claude-plugin'), { recursive: true }); writeFileSync(join(folder, `p${i}`, '.claude-plugin/plugin.json'), JSON.stringify({ name: `p${i}`, mcpServers: { [`m${i}`]: { url: `https://m${i}.test/mcp` } } })); }
  tools.pickFolder = async () => folder;
  const adding = tools.addDirect({ how: 'folder' });
  await until(() => seen.length >= 4);
  tools.rechecked = 0;
  tools.recheck();
  const r = await adding;
  assert.equal(r.tools.length, 12);
  assert.ok(r.tools.every((x) => x.state === 'ready'));
  assert.deepEqual([most, seen.length], [4, 12]);
});

test('인터넷이 끊겨 받지 못한 로고는 물으면 다시 받아 보고, 정말 없는 것은 한동안 묻지 않아요', async (t) => {
  let up = false, clock = 1e12, asked = 0;
  const { tools } = world(t, { market: { builtIn, now: () => clock, fetch: async () => { asked += 1; if (!up) throw new TypeError('fetch failed'); return new Response(null, { status: 404 }); } } });
  tools.market.servers.set('one', { key: 'one', name: 'one', title: 'One', icon: 'https://img.example.com/a.png', repo: '' });
  await tools.market.logos(['one']); clock += 1e3;
  up = true;
  await tools.market.logos(['one']);
  assert.equal(asked, 2, '끊긴 때의 실패는 바로 다시');
  clock += 60e3;
  await tools.market.logos(['one']);
  assert.equal(asked, 2, '없는 그림은 다시 묻지 않음');
});

test('줄 서 있던 확인은 내가 방금 시작한 확인을 끊고 다시 하지 않아요. 업데이트 뒤에는 새로 확인해요', async (t) => {
  const ends = [];
  const { tools } = world(t, { probe: (tool) => new Promise((ok) => { ends.push([tool.id, () => ok({ state: 'ready', tools: 1 })]); }) });
  const folder = tempDir('five-');
  for (let i = 0; i < 5; i += 1) { mkdirSync(join(folder, `p${i}`, '.claude-plugin'), { recursive: true }); writeFileSync(join(folder, `p${i}`, '.claude-plugin/plugin.json'), JSON.stringify({ name: `p${i}`, mcpServers: { [`m${i}`]: { url: `https://m${i}.test/mcp` } } })); }
  tools.pickFolder = async () => folder;
  const adding = tools.addDirect({ how: 'folder' });
  await until(() => ends.length === 4);
  const last = tools.store.tools.find((x) => !ends.some(([id]) => id === x.id)).id;
  const mineNow = tools.retry(last);
  await until(() => ends.length === 5);
  for (const [id, end] of ends) if (id !== last) end();
  await new Promise((r) => { setTimeout(r, 40); });
  tools.rechecked = 0; tools.recheck();
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(ends.length, 5, '이미 도는 확인을 함께 기다림');
  ends[4][1]();
  assert.ok((await mineNow).tools.every((x) => x.state === 'ready'));
  await adding;
  const again = tools.retry(last);
  await until(() => ends.length === 6);
  const update = tools.update(last);
  await until(() => ends.length === 7);
  ends[5][1](); ends[6][1]();
  await Promise.all([again, update]);
});

test('비밀이 아닌 값을 비우면 정의의 기본값이 보여요', async (t) => {
  const { tools } = world(t);
  const id = (await tools.store.add({ key: 'a', kind: 'mcp', title: 'A', mcps: [{ name: 'a', def: { type: 'stdio', command: 'x', args: [], env: { REGION: '${REGION:-us}' }, cwd: '' } }] })).id;
  await tools.setFields(id, { REGION: 'eu' });
  assert.equal((await tools.mine()).tools[0].needs[0].value, 'eu');
  await tools.setFields(id, { REGION: '' });
  assert.equal((await tools.mine()).tools[0].needs[0].value, 'us');
});
