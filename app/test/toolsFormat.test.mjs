// 도구 꾸러미·마켓 목록·MCP 정의 읽기(electron/tools/format.mjs, 순수 함수)
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanRel, fill, frontMatter, gitUrl, mcpDef, mcpList, needsOf, packRoots, parseMarket, readPack, registryServer, repoId, splitCommand } from '../electron/tools/format.mjs';
import { toolMarketUrl } from '../../server/src/toolMarket.mjs';
import { linkKind } from '../electron/tools/ipc.mjs';

const pack = (files, o = {}) => { const text = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])); return readPack({ files: new Set(Object.keys(text)), text: (p) => text[p] ?? null, ...o }); };
const SKILL = (name, desc = 'd') => `---\nname: ${name}\ndescription: ${desc}\n---\nbody\n`;

test('세 가지 꾸러미 형식(plugin.json · .claude-plugin · .codex-plugin)이 한 모양으로 읽혀요', () => {
  for (const at of ['plugin.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json']) {
    const p = pack({ [at]: { name: 'kit', version: '1.2.0', description: 'Kit', mcpServers: { box: { command: 'node', args: ['a.js'] } } }, 'skills/one/SKILL.md': SKILL('one', 'First'), 'commands/go.md': '---\ndescription: Go\n---\nx' });
    assert.deepEqual([p.name, p.version, p.desc, p.usable], ['kit', '1.2.0', 'Kit', true], at);
    assert.deepEqual(p.skills.map((s) => [s.name, s.desc, s.dir]), [['one', 'First', 'skills/one']], at);
    assert.deepEqual(p.commands.map((c) => [c.name, c.path]), [['go', 'commands/go.md']], at);
    assert.deepEqual(p.mcps, [{ name: 'box', def: { type: 'stdio', command: 'node', args: ['a.js'], env: {}, cwd: '' } }], at);
  }
});

test('MCP 는 표·파일·파일 배열·기본 파일 어디에 적혀도 읽혀요', () => {
  const srv = { mcpServers: { a: { url: 'https://a.example/mcp' } } };
  const names = (files) => pack({ 'skills/x/SKILL.md': SKILL('x'), ...files }).mcps.map((m) => `${m.name}:${m.def.type}`);
  assert.deepEqual(names({ '.claude-plugin/plugin.json': { name: 'k', mcpServers: './servers.json' }, 'servers.json': srv }), ['a:http']);
  assert.deepEqual(names({ '.claude-plugin/plugin.json': { name: 'k', mcpServers: ['./one.json', { b: { command: 'b' } }] }, 'one.json': srv }), ['a:http', 'b:stdio']);
  assert.deepEqual(names({ '.claude-plugin/plugin.json': { name: 'k' }, '.mcp.json': { a: { type: 'sse', url: 'https://a.example/sse' } } }), ['a:sse']);
  assert.deepEqual(names({ '.codex-plugin/plugin.json': { name: 'k' }, 'mcp.json': srv }), ['a:http']);
});

test('꾸러미 밖을 가리키는 경로는 받지 않아요', () => {
  for (const bad of ['../x', '/etc/passwd', 'a/../../x', '~/x', 'a\\..\\b', 'a\0b']) assert.equal(cleanRel(bad), null, JSON.stringify(bad));
  assert.equal(cleanRel('./a/./b/'), 'a/b');
  assert.equal(cleanRel('a/../b'), 'b');
  const p = pack({ '.claude-plugin/plugin.json': { name: 'k', skills: ['../../outside', './mine'], mcpServers: '../../secrets.json', logo: '/etc/logo.png' }, 'mine/a/SKILL.md': SKILL('a') });
  assert.deepEqual([p.skills.map((s) => s.name), p.mcps, p.logo], [['a'], [], '']);
  const m = parseMarket({ name: 'm', plugins: [{ name: 'out', source: '../../x' }, { name: 'abs', source: '/x' }, { name: 'ok', source: './plugins/ok' }, { name: 'sub', source: { source: 'git-subdir', url: 'https://github.com/a/b', path: '../x' } }] });
  assert.deepEqual(m.plugins.map((x) => x.name), ['ok']);
});

test('두 가지 마켓 목록이 한 모양으로 읽혀요', () => {
  const claude = parseMarket({ name: 'c', metadata: { pluginRoot: './plugins' }, plugins: [
    { name: 'A', source: 'a', description: 'x', author: { name: 'N' } }, { name: 'gh', source: { source: 'github', repo: 'o/r', ref: 'main' } },
    { name: 'npm', source: { source: 'npm', package: 'x' } }, { name: 'lsp', source: './lsp', strict: false, lspServers: {} }, { name: 'a', source: 'dup' }, { name: 'creds', source: { source: 'url', url: 'https://u:p@h.example/r' } }] });
  assert.deepEqual(claude.plugins.map((p) => [p.key, p.source.type, p.source.path ?? '', p.source.url ?? '', !!p.none]), [['a', 'path', 'plugins/a', '', false], ['gh', 'git', '', 'https://github.com/o/r', false], ['lsp', 'path', 'plugins/lsp', '', true]]);
  const codex = parseMarket({ name: 'o', interface: { displayName: 'Open' }, plugins: [{ name: 'fig', source: { source: 'local', path: './plugins/fig' }, category: 'Design' }, { name: 'off', source: { source: 'local', path: './x' }, policy: { installation: 'NOT_AVAILABLE' } }] });
  assert.deepEqual([codex.title, codex.plugins.map((p) => [p.name, p.source.path])], ['Open', [['fig', 'plugins/fig']]]);
  assert.equal(parseMarket({ plugins: 'x' }), null);
});

test('훅·LSP 만 든 꾸러미는 쓸 수 없는 것으로 봐요', () => {
  assert.equal(pack({ '.claude-plugin/plugin.json': { name: 'h' }, 'hooks/hooks.json': { hooks: {} }, '.lsp.json': {} }).usable, false);
});

test('환경 변수와 물어보는 값은 넣을 값(needs)이 되고, 비밀로 보이는 것은 가려요', () => {
  const p = pack({ '.claude-plugin/plugin.json': { name: 'k', userConfig: { region: { title: 'Region', description: 'Where', default: 'kr' } }, mcpServers: { a: { url: 'https://a.example/${user_config.region}', headers: { Authorization: 'Bearer ${API_TOKEN}' } }, b: { command: '${CLAUDE_PLUGIN_ROOT}/x', args: ['${HOME}', '${MODE:-fast}'] } } } });
  assert.deepEqual(p.needs.map((n) => [n.key, n.label, n.secret, n.value]), [['user_config.region', 'Region', false, 'kr'], ['API_TOKEN', 'API token', true, ''], ['MODE', 'Mode', false, 'fast']]);
  assert.equal(p.needs.find((n) => n.key === 'API_TOKEN').required, true);
  assert.deepEqual(needsOf({ command: '${PLUGIN_DATA}/x', env: { A: '${PATH}' } }), [], '앱이 채우는 이름은 묻지 않음');
  assert.equal(fill('${A}-${B:-b}-${C}', { A: 'a' }), 'a-b-${C}');
});

test('MCP 정의: 모르는 모양·꺼 둔 것·로그인 정보가 든 주소는 받지 않아요', () => {
  assert.equal(mcpDef({ command: 'x', disabled: true }), null);
  assert.equal(mcpDef({ url: 'https://u:p@a.example' }), null);
  assert.equal(mcpDef({ url: 'file:///x' }), null);
  assert.equal(mcpDef({ command: 'x', args: [{}] }), null);
  assert.deepEqual(mcpDef({ url: 'https://a.example', bearer_token_env_var: 'TOK' }).headers, { Authorization: 'Bearer ${TOK}' });
  assert.deepEqual(mcpList({ mcp_servers: { 'a b': { command: ['node', 'x.js'], args: ['y'] } } }), [{ name: 'a b', def: { type: 'stdio', command: 'node', args: ['x.js', 'y'], env: {}, cwd: '' } }]);
});

test('SKILL.md 앞머리: 여러 줄 설명과 따옴표를 읽고, 없으면 빈 값', () => {
  const { data, body } = frontMatter('---\nname: "a b"\ndescription: >\n  one\n  two\n---\nHi\n');
  assert.equal(data.name, 'a b');
  assert.match(data.description, /one two/);
  assert.equal(body.trim(), 'Hi');
  assert.deepEqual(frontMatter('no head').data, {});
});

test('표시 파일이 없는 저장소는 스킬 폴더를 꾸러미 하나로 봐요', () => {
  const files = { 'README.md': 'x', '.claude/skills/a/SKILL.md': SKILL('a'), '.claude/skills/a/examples/z/SKILL.md': SKILL('z') };
  assert.deepEqual(packRoots(Object.keys(files)), ['']);
  assert.deepEqual(pack(files, { fallbackName: 'repo' }).skills.map((s) => s.name), ['a']);
  assert.deepEqual(packRoots(['x/plugin.json', 'y/.codex-plugin/plugin.json', 'y/deep/plugin.json']), ['x', 'y']);
});

test('Git 주소는 https·ssh 만, 앱과 서버가 똑같이 가려요', () => {
  const good = { 'https://github.com/a/b/': 'https://github.com/a/b', 'git@github.com:a/b.git': 'git@github.com:a/b.git', 'ssh://git@h.example/a/b': 'ssh://git@h.example/a/b', ' https://h.example/a/b#x ': 'https://h.example/a/b' };
  for (const [raw, want] of Object.entries(good)) assert.deepEqual([gitUrl(raw), toolMarketUrl(raw)], [want, want], raw);
  for (const raw of ['', 'http://h.example/a', 'https://u@h.example/a', 'https://u:p@h.example/a', 'ssh://u:p@h.example/a', '--upload-pack=x', 'ext::sh -c x', 'file:///x', 'https://h.example/a?t=1', 'https://h.example/a b', '-x@h.example:a', 'https://h.example', `https://h.example/${'a'.repeat(600)}`]) assert.deepEqual([gitUrl(raw), toolMarketUrl(raw)], ['', ''], raw);
  assert.equal(repoId('git@github.com:A/b.git'), repoId('https://github.com/a/B'));
});

test('넣은 링크가 저장소인지 MCP 주소인지 가려요', () => {
  assert.deepEqual(linkKind('https://github.com/a/b/tree/main/skills/pdf').git, { url: 'https://github.com/a/b', ref: 'main', path: 'skills/pdf' });
  assert.deepEqual(linkKind('a/b').git.url, 'https://github.com/a/b');
  assert.equal(linkKind('https://github.com/a/b/tree/main/%2e%2e/x'), null);
  assert.deepEqual(linkKind('https://mcp.a.example/mcp'), { both: 'https://mcp.a.example/mcp' });
  assert.deepEqual(linkKind('http://localhost:3000/mcp'), { mcp: 'http://localhost:3000/mcp' });
  for (const bad of ['http://a.example/mcp', 'https://u:p@a.example/mcp', 'javascript:x', '']) assert.equal(linkKind(bad), null, bad);
});

test('Registry 서버: 원격 주소가 먼저고, 패키지는 명령으로 바꾸고, 받을 값은 needs 로', () => {
  const remote = registryServer({ server: { name: 'io.acme/orders', description: 'Orders', version: '2.0', remotes: [{ type: 'streamable-http', url: 'https://{tenant}.acme.example/mcp', variables: { tenant: { description: 'Team' } }, headers: [{ name: 'X-Api-Key', isSecret: true, isRequired: true }] }], packages: [{ registryType: 'npm', identifier: 'x' }] } });
  assert.deepEqual([remote.mcp.name, remote.mcp.def.type, remote.mcp.def.url], ['orders', 'http', 'https://${tenant}.acme.example/mcp']);
  assert.deepEqual(remote.needs.map((n) => [n.key, n.secret]), [['tenant', false], ['X_Api_Key', true]]);
  const npm = registryServer({ server: { name: 'io.acme/files', packages: [{ registryType: 'npm', identifier: '@acme/files', version: '1.1.0', environmentVariables: [{ name: 'ACME_TOKEN', isSecret: true, isRequired: true }], packageArguments: [{ type: 'positional', value: 'serve' }] }] } });
  assert.deepEqual([npm.mcp.def.command, npm.mcp.def.args, npm.mcp.def.env], ['npx', ['-y', '@acme/files@1.1.0', 'serve'], { ACME_TOKEN: '${ACME_TOKEN:-}' }]);
  assert.deepEqual(npm.needs.map((n) => [n.key, n.secret, n.required]), [['ACME_TOKEN', true, true]]);
  assert.equal(registryServer({ server: { name: 'io.acme/x', packages: [{ registryType: 'npm', identifier: 'x; rm -rf /' }] } }), null);
  assert.equal(registryServer({ server: { name: 'io.acme/x', remotes: [{ type: 'streamable-http', url: 'https://a.example' }] }, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'deleted' } } }), null);
});

test('명령 나누기: 따옴표를 알고 셸 글자는 그대로 둬요', () => {
  assert.deepEqual(splitCommand('npx -y "a b" \'c d\' e\\ f'), ['npx', '-y', 'a b', 'c d', 'e f']);
  assert.deepEqual(splitCommand('a; b | c $(d)'), ['a;', 'b', '|', 'c', '$(d)']);
  assert.equal(splitCommand('a "b'), null);
});
