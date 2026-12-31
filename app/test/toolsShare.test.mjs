// 다른 앱에서도 사용(electron/tools/share.mjs): 앱 폴더의 마켓플레이스를 공식 명령으로만 등록하고, 끄면 되돌려요. 명령은 가짜, 홈은 임시 폴더예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Tools } from '../electron/tools/ipc.mjs';
import { sharedMcp } from '../electron/tools/share.mjs';
import { demoPack, memGit, safeStorage, tempDir } from './support/toolWorld.mjs';

const REPO = 'https://git.example/claude';
function world(t, { missing = [], fail = () => false, listed = {}, markets = '[]', ...more } = {}) {
  const dir = tempDir(), home = tempDir('home-');
  const calls = [];
  const run = async (bin, args, o) => {
    const app = bin.split('/').pop();
    if (args.includes('list')) return args.includes('marketplace') ? markets : JSON.stringify(app === 'claude' ? (listed[app] || []).map((id) => ({ id })) : { installed: (listed[app] || []).map((pluginId) => ({ pluginId })) });
    calls.push([app, ...args].join(' ').replaceAll(dir, '<dir>'));
    assert.equal(args[0], 'plugin');
    assert.ok(o.cwd.startsWith(dir));
    if (fail(calls.at(-1))) throw new Error('refused');
    return '{}';
  };
  const repos = { [REPO]: { '.claude-plugin/marketplace.json': { name: 'c', plugins: [{ name: 'demo-kit', source: './demo' }] }, ...demoPack('demo') } };
  const tools = new Tools({ dir, home, git: memGit(repos, dir), safeStorage, env: () => ({ PATH: '/usr/bin:/bin', HOME: home }), fetch: async () => { throw new Error('offline'); }, market: { builtIn: [{ id: 'claude', kind: 'claude', name: 'Claude', url: REPO }] }, share: { home, run, locate: async (n) => (missing.includes(n) ? null : `/bin/${n}`) }, ...more });
  tools.links.check = async () => ({ state: 'ready', tools: 1 });
  t.after(() => tools.close());
  const settle = async () => { await tools.sharer.turn; await tools.sharer.turn; };
  const take = async () => { await settle(); return calls.splice(0); };
  const file = (rel) => JSON.parse(readFileSync(join(dir, 'share', rel), 'utf8'));
  return { tools, dir, home, calls, take, file, repos };
}
const files = (dir) => readdirSync(dir, { recursive: true }).filter((f) => statSync(join(dir, f)).isFile()).sort();

test('켜면 두 형식의 마켓플레이스를 만들어 등록·설치하고, 도구가 바뀌면 맞추고, 끄면 모두 되돌려요', async (t) => {
  const w = world(t);
  await w.tools.catalog();
  const { tool } = await w.tools.add({ key: 'demo-kit' });
  assert.deepEqual(await w.take(), [], '켜기 전에는 아무 명령도 부르지 않음');
  const m = await w.tools.share('claude', true);
  assert.deepEqual(m.share, [{ app: 'claude', on: true, able: true }, { app: 'codex', on: false, able: true }]);
  assert.deepEqual(await w.take(), ['claude plugin marketplace add <dir>/share/claude', 'claude plugin install demo-kit@ohabout']);
  await w.tools.share('codex', true);
  assert.deepEqual(await w.take(), ['codex plugin marketplace add <dir>/share/codex', 'codex plugin add demo-kit@ohabout']);

  assert.equal(w.file('claude/.claude-plugin/marketplace.json').plugins[0].source, './plugins/demo-kit');
  assert.deepEqual(w.file('codex/.agents/plugins/marketplace.json').plugins[0].source, { source: 'local', path: './plugins/demo-kit' });
  const at = join(w.dir, 'share/claude/plugins/demo-kit');
  assert.deepEqual(files(at), ['.claude-plugin/plugin.json', '.mcp.json', 'commands/sub/deep.md', 'notes.md', 'skills/greet/SKILL.md', 'srv.sh'], '훅은 없음');
  assert.deepEqual(files(join(w.dir, 'share/codex/plugins/demo-kit')), ['.codex-plugin/plugin.json', '.mcp.json', 'notes.md', 'skills/greet/SKILL.md', 'skills/sub-deep/SKILL.md', 'srv.sh'], '명령은 스킬로');
  assert.ok(readFileSync(join(at, 'skills/greet/SKILL.md'), 'utf8').includes(`${at}/notes.md`), '판이 바뀌어도 남는 자리를 가리킴');
  assert.deepEqual(w.file('claude/plugins/demo-kit/.mcp.json').mcpServers.orders, { command: `${at}/srv.sh`, args: ['--at', at] });
  assert.deepEqual(w.tools.shared('claude'), { plugins: ['demo-kit'], mcps: ['orders'] });

  await w.tools.retry(tool.id);
  w.tools.shareLater();
  assert.deepEqual(await w.take(), [], '바뀐 것이 없으면 다시 설치하지 않음');
  await w.tools.addDirect({ how: 'command', name: 'db', command: 'run-db' });
  assert.deepEqual(await w.take(), ['claude plugin marketplace update ohabout', 'claude plugin install db@ohabout', 'codex plugin add db@ohabout']);
  Object.assign(w.repos[REPO], demoPack('demo', { version: '1.1.0', body: 'New.' }));
  await w.tools.catalog({ force: true });
  await w.tools.update(tool.id);
  assert.deepEqual(await w.take(), ['claude plugin marketplace update ohabout', 'claude plugin update demo-kit@ohabout', 'codex plugin add demo-kit@ohabout']);
  await w.tools.setOn(tool.id, false);
  assert.deepEqual((await w.take()).filter((c) => /demo-kit/.test(c)), ['claude plugin uninstall demo-kit@ohabout', 'codex plugin remove demo-kit@ohabout']);

  await w.tools.share('claude', false);
  assert.deepEqual(await w.take(), ['claude plugin uninstall db@ohabout', 'claude plugin marketplace remove ohabout']);
  assert.ok(!existsSync(join(w.dir, 'share/claude')));
  assert.deepEqual(w.tools.shared('claude'), { plugins: [], mcps: [] });
  assert.deepEqual((await w.tools.mine()).share.map((x) => x.on), [false, true]);
});

test('비밀값이 있어야 하는 MCP 는 빼고, 넣은 값은 파일에 적지 않아요', async (t) => {
  const w = world(t);
  const { tools: [db] } = await w.tools.addDirect({ how: 'command', name: 'db', command: 'run-db --region ${REGION}', env: [{ key: 'DB_TOKEN', value: 'sk-very-secret' }] });
  await w.tools.setFields(db.id, { REGION: 'kr' });
  await w.tools.addDirect({ how: 'command', name: 'open', command: 'run-open' });
  await w.tools.share('claude', true);
  assert.deepEqual(w.file('claude/.claude-plugin/marketplace.json').plugins.map((p) => p.name), ['open']);
  for (const f of files(w.dir)) assert.ok(!readFileSync(join(w.dir, f)).includes('sk-very-secret'), f);
  const def = (d, more) => sharedMcp('codex', { name: 'x', def: d, ...more }, { env: { HOME: '/h' } });
  assert.deepEqual(def({ type: 'http', url: 'https://a.example/mcp', headers: { 'X-A': '1' } }), { url: 'https://a.example/mcp', http_headers: { 'X-A': '1' } });
  assert.equal(def({ type: 'http', url: 'https://a.example/mcp', headers: {} }, { token: true }), null);
  assert.equal(def({ type: 'sse', url: 'https://a.example/sse', headers: {} }), null, 'Codex 는 SSE 를 열지 못함');
  assert.deepEqual(def({ type: 'stdio', command: 'x', args: ['${HOME}/a', '${M:-b}'], env: { E: '${E:-}' }, cwd: '' }), { command: 'x', args: ['/h/a', 'b'] });
  const here = { name: 'x', def: { type: 'stdio', command: 'x', args: ['${CLAUDE_PROJECT_DIR}'], env: {}, cwd: '' } };
  assert.equal(sharedMcp('codex', here), null);
  assert.deepEqual(sharedMcp('claude', here).args, ['${CLAUDE_PROJECT_DIR}'], 'Claude Code 가 스스로 채움');
});

test('그 앱에 이미 있는 플러그인·MCP 는 등록하지 않아요', async (t) => {
  const w = world(t, { listed: { codex: ['demo-kit@openai', 'other@ohabout'] } });
  mkdirSync(join(w.home, '.codex'));
  writeFileSync(join(w.home, '.codex/config.toml'), '[mcp_servers.db]\ncommand = "mine"\n');
  await w.tools.catalog();
  await w.tools.add({ key: 'demo-kit' });
  await w.tools.addDirect({ how: 'command', name: 'db', command: 'run-db' });
  await w.tools.addDirect({ how: 'command', name: 'fresh', command: 'run-fresh' });
  await w.tools.share('codex', true);
  assert.deepEqual(w.file('codex/.agents/plugins/marketplace.json').plugins.map((p) => p.name), ['fresh']);
  assert.equal(readFileSync(join(w.home, '.codex/config.toml'), 'utf8'), '[mcp_servers.db]\ncommand = "mine"\n', '설정 파일은 앱이 고치지 않음');
});

test('앱이 없거나 명령이 실패하면 켜지지 않고 까닭을 알려요', async (t) => {
  const none = world(t, { missing: ['codex'] });
  assert.deepEqual((await none.tools.mine()).share, [{ app: 'claude', on: false, able: true }, { app: 'codex', on: false, able: false }]);
  await assert.rejects(none.tools.share('codex', true), (e) => e.key === 'main.tools.shareUnable');
  await assert.rejects(none.tools.share('cursor', true), (e) => e.key === 'main.tools.shareUnable');
  const w = world(t, { fail: (c) => /marketplace add/.test(c) });
  await w.tools.addDirect({ how: 'command', name: 'db', command: 'run-db' });
  await assert.rejects(w.tools.share('claude', true), (e) => e.key === 'main.tools.shareFailed' && e.params.name === 'Claude Code');
  assert.equal((await w.tools.mine()).share[0].on, false);
  assert.ok(!existsSync(join(w.dir, 'share/claude')));
});

test('이름은 평범해도 값이 비밀이거나 앱이 비밀로 적어 둔 값이면 그 MCP 를 빼고, 비밀이 아닌 값은 그대로 넘겨요', async (t) => {
  const w = world(t);
  const add = (key, def, needs, fields) => w.tools.store.add({ key, kind: 'mcp', title: key, mcps: [{ name: key, def: { type: 'stdio', command: 'run', args: [], env: {}, cwd: '', ...def } }], needs, fields });
  await add('by-value', { env: { DATABASE_URL: '${DATABASE_URL}' } }, null, { DATABASE_URL: 'postgres://me:p4ss-word@db.example/x' });
  await add('by-mark', { env: { PLAIN: '${PLAIN:-}' } }, [{ key: 'PLAIN', label: 'Plain', secret: true, hint: '', value: '', required: false }], { PLAIN: 'marked-hush' });
  await add('empty-mark', { env: { PLAIN: '${PLAIN:-}' } }, [{ key: 'PLAIN', label: 'Plain', secret: true, hint: '', value: '', required: false }]);
  await add('region', { args: ['--region', '${REGION}'] }, null, { REGION: 'kr' });
  await add('written-env', { env: { SMTP_PASS: 'hush-in-def' } });
  await add('written-arg', { args: ['--token=ghp_abcdefghijklmnop1234'] });
  await add('written-pair', { args: ['--api-key', 'hush1'] });
  await add('written-url', { type: 'http', url: 'https://a.example/mcp?code=abcdefghijklmnop1234567890XYZ', headers: {} });
  await add('long-name', { command: 'uvx', args: ['awslabs.s3-tables-mcp-server', '@scope/some-quite-long-mcp-server@1.2.3'] });
  for (const app of ['claude', 'codex']) {
    await w.tools.share(app, true);
    const names = readdirSync(join(w.dir, 'share', app, 'plugins')).sort();
    assert.deepEqual(names, ['empty-mark', 'long-name', 'region'], app);
    assert.deepEqual(w.file(`${app}/plugins/region/.mcp.json`).mcpServers.region.args, ['--region', 'kr']);
    for (const f of files(join(w.dir, 'share'))) assert.doesNotMatch(readFileSync(join(w.dir, 'share', f), 'utf8'), /p4ss|hush|ghp_|abcdefgh/, f);
  }
  // 켜 둔 뒤에 비밀값을 넣어도 따라 빠져요
  await w.tools.setFields(w.tools.store.byKey('empty-mark').id, { PLAIN: 'later-hush' });
  w.tools.shareLater();
  await w.take();
  assert.ok(!existsSync(join(w.dir, 'share/claude/plugins/empty-mark')));
});

test('.env 와 비밀 파일은 다른 앱의 폴더에 복사하지 않아요. 이름이 비슷한 설명서와 스크립트는 그대로', async (t) => {
  const src = tempDir('src-');
  const put = (rel, text = 'x') => { mkdirSync(join(src, rel, '..'), { recursive: true }); writeFileSync(join(src, rel), text); };
  put('skills/kit/SKILL.md', '---\nname: kit\ndescription: k\n---\nx\n');
  const kept = ['skills/kit/credentials.md', 'skills/kit/scripts/get_credentials.py', 'skills/kit/.env.example', 'skills/secrets/SKILL.md'];
  const gone = ['.env', 'skills/kit/.env', 'skills/kit/.env.local', 'skills/kit/credentials.json', 'skills/kit/id_rsa', 'skills/kit/server.pem', 'skills/kit/.npmrc', 'skills/kit/.aws/config'];
  for (const f of [...kept, ...gone]) if (!f.endsWith('SKILL.md')) put(f);
  put('skills/secrets/SKILL.md', '---\nname: secrets\ndescription: k\n---\nx\n');
  const w = world(t, { pickFolder: async () => src });
  await w.tools.addDirect({ how: 'folder' });
  await w.tools.share('claude', true);
  await w.tools.share('codex', true);
  for (const app of ['claude', 'codex']) {
    const all = files(join(w.dir, 'share', app));
    for (const f of kept) assert.ok(all.some((x) => x.endsWith(`/${f}`)), `${app} ${f}`);
    for (const f of gone) assert.ok(!all.some((x) => x.endsWith(`/${f}`)), `${app} ${f}`);
  }
});

test('끄거나 도구를 빼면 Claude 쪽에 복사된 것도 지우고, 남의 마켓 것은 두어요', async (t) => {
  const w = world(t);
  const cache = join(w.home, '.claude/plugins/cache');
  const copy = (market, name) => { mkdirSync(join(cache, market, name, '1.0.0'), { recursive: true }); writeFileSync(join(cache, market, name, '1.0.0/.mcp.json'), '{}'); };
  const { tools: [one] } = await w.tools.addDirect({ how: 'command', name: 'one', command: 'run-one' });
  await w.tools.addDirect({ how: 'command', name: 'two', command: 'run-two' });
  await w.tools.share('claude', true);
  copy('ohabout', 'one'); copy('ohabout', 'two'); copy('mine', 'one');
  await w.tools.remove(one.id);
  await w.take();
  assert.deepEqual([existsSync(join(cache, 'ohabout/one')), existsSync(join(cache, 'ohabout/two'))], [false, true]);
  await w.tools.share('claude', false);
  assert.deepEqual(readdirSync(cache), ['mine']);
  // 끄지 못했으면(아직 등록되어 있음) 그대로 두어요
  const stuck = world(t, { fail: (c) => /marketplace remove/.test(c), markets: '[{"name":"ohabout"}]' });
  await stuck.tools.addDirect({ how: 'command', name: 'one', command: 'run-one' });
  await stuck.tools.share('claude', true);
  mkdirSync(join(stuck.home, '.claude/plugins/cache/ohabout/two'), { recursive: true });
  await assert.rejects(stuck.tools.share('claude', false), (e) => e.key === 'main.tools.shareOffFailed');
  assert.ok(existsSync(join(stuck.home, '.claude/plugins/cache/ohabout/two')));
});

test('파일이 많은 도구를 등록하는 동안에도 앱이 멈추지 않아요', async (t) => {
  const src = tempDir('src-');
  for (let i = 0; i < 100; i++) mkdirSync(join(src, `skills/big/p${i}`), { recursive: true });
  for (let i = 0; i < 3000; i++) writeFileSync(join(src, `skills/big/p${i % 100}/f${i}.${i % 3 ? 'js' : 'md'}`), 'x'.repeat(2000));
  writeFileSync(join(src, 'skills/big/SKILL.md'), '---\nname: big\ndescription: b\n---\nx\n');
  const w = world(t, { pickFolder: async () => src });
  await w.tools.addDirect({ how: 'folder' });
  let last = performance.now(), max = 0;
  const tick = setInterval(() => { const now = performance.now(); max = Math.max(max, now - last); last = now; }, 5);
  await w.tools.share('claude', true);
  await new Promise((r) => { setTimeout(r, 20); });
  clearInterval(tick);
  t.diagnostic(`${Math.round(max)}ms`);
  assert.equal(files(join(w.dir, 'share/claude/plugins')).filter((f) => /\/f\d+\./.test(f)).length, 3000);
  assert.ok(max < 100, `${Math.round(max)}ms`);
});
