// headersHelper: 이어질 때마다 로그인 머리글을 만들어 주는 명령(electron/tools/helper.mjs)과, 그 머리글로 잇는 원격 MCP(link.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { helperHeaders, runHelper } from '../electron/tools/helper.mjs';
import { ToolLinks } from '../electron/tools/link.mjs';
import { ToolSecrets } from '../electron/tools/secrets.mjs';
import { mcpDef, needsOf } from '../electron/tools/format.mjs';
import { sharedMcp } from '../electron/tools/share.mjs';
import { usesFiles } from '../electron/tools/store.mjs';
import { mcpServer, rpc, safeStorage, tempDir, until } from './support/toolWorld.mjs';

function world(t) {
  const dir = realpathSync(tempDir());
  const notes = [];
  const links = new ToolLinks({
    secrets: new ToolSecrets({ file: join(dir, 's.bin'), safeStorage }), env: () => ({ PATH: '/usr/bin:/bin', HOME: dir, GITHUB_TOKEN: 'gh-x' }), loginPath: async () => dirname(process.execPath),
    needs: () => [], rootOf: (tool) => tool.root || '', dataOf: () => dir, noticed: (id, mcp, p) => notes.push([mcp, p.state]), openExternal: () => {},
  });
  t.after(() => links.close());
  const tool = (def, root = '') => ({ id: 't1', key: 't', title: 'Box', on: true, root, mcps: [{ name: 'box', def }] });
  return { dir, links, notes, tool };
}
const runs = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').length : 0);

test('정의: 명령은 그대로 두고, 그 속의 ${…} 를 사람에게 묻지 않고, 플러그인 파일을 함께 놓아요. 다른 앱에 직접 등록하지는 않아요', () => {
  const def = mcpDef({ type: 'http', url: 'https://a.example/mcp', headers: { 'X-Key': '${KEY}' }, headersHelper: ' sh "${CLAUDE_PLUGIN_ROOT}/bin/h.sh" "${WHO}" ' });
  assert.equal(def.helper, 'sh "${CLAUDE_PLUGIN_ROOT}/bin/h.sh" "${WHO}"');
  assert.deepEqual(needsOf(def).map((n) => n.key), ['KEY']);
  assert.ok(usesFiles({ mcps: [{ def }] }));
  assert.equal(sharedMcp('claude', { name: 'a', def: { ...def, headers: {} } }), null);
  assert.ok(!('helper' in mcpDef({ url: 'https://a.example/mcp' })));
  // Codex 의 이름. 환경 변수 목록이 함께 있으면 셸 글이 아니라 실행 파일의 경로예요
  const codex = (o) => mcpDef({ url: 'https://a.example/mcp', http_headers_helper: "/opt/it's here/h", ...o }).helper;
  assert.equal(codex({}), "/opt/it's here/h");
  assert.equal(codex({ http_headers_helper_env_vars: [] }), "'/opt/it'\\''s here/h'");
});

test('나온 글: JSON 객체의 글자 값만 머리글로 쓰고, 머리글이 될 수 없는 것은 빼요', () => {
  assert.deepEqual(helperHeaders('{"Authorization":"Bearer a","n":1,"나쁜 이름":"x","X-Two":"a\\nb"}\n'), { Authorization: 'Bearer a' });
  for (const bad of ['', 'hello', '[1]', 'null']) assert.equal(helperHeaders(bad), null);
});

test('실행: 플러그인 폴더에서 돌고 이름과 주소를 받아요. 실패하거나 오래 걸리면 null, 뒤에 남긴 일은 기다리지 않아요', async () => {
  const root = realpathSync(tempDir('pack with space-'));
  const env = { PATH: '/usr/bin:/bin', HOME: root };
  const o = { root, env, name: 'box', url: 'https://u:pw@a.example/mcp?key=secret' };
  assert.deepEqual(await runHelper('printf \'{"A":"%s","B":"%s","C":"%s","D":"%s"}\' "$PWD" "$CLAUDE_PLUGIN_ROOT" "$CLAUDE_CODE_MCP_SERVER_NAME" "$CLAUDE_CODE_MCP_SERVER_URL"', o), { A: root, B: root, C: 'box', D: 'https://a.example/mcp' });
  assert.equal(await runHelper('echo \'{"A":"b"}\'; exit 1', o), null);
  assert.equal(await runHelper('no-such-command', o), null);
  let at = Date.now();
  assert.equal(await runHelper('sleep 20', { ...o, ms: 200 }), null);
  assert.ok(Date.now() - at < 5000);
  at = Date.now();
  assert.deepEqual(await runHelper('echo \'{"A":"b"}\'; sleep 8 &', o), { A: 'b' });
  assert.ok(Date.now() - at < 5000, '브라우저 로그인을 기다리는 뒤의 일');
});

test('이어질 때 만든 머리글을 붙이고(적힌 것보다 먼저), 로그인이 끝나 값이 바뀌면 다시 실행해 같은 요청을 다시 보내요', async (t) => {
  const { dir, links, notes, tool } = world(t);
  const root = join(dir, 'pack');
  mkdirSync(join(root, 'bin'), { recursive: true });
  writeFileSync(join(root, 'bin', 'h.sh'), 'echo run >> "$HOME/runs"; printf \'{"Authorization":"%s"}\' "$(cat "$HOME/login")"\n');
  const login = (v) => writeFileSync(join(dir, 'login'), v);
  const count = () => runs(join(dir, 'runs'));
  const want = ['authorization', 'Bearer one'];
  const s = await mcpServer(t, { header: want });
  login('Bearer one');
  const x = tool({ type: 'http', url: s.url, headers: { authorization: 'placeholder', 'X-Static': 'yes' }, helper: 'sh ./bin/h.sh' }, root);
  const r = await links.check(x, x.mcps[0]);
  assert.deepEqual([r.state, r.tools], ['ready', 2]);
  assert.equal(count(), 1, '한 연결에 한 번');
  assert.equal(s.seen.find((q) => q.rpc === 'initialize').headers['x-static'], 'yes');
  const a = rpc((await links.bridge(x, x.mcps[0])).args[1]);
  await a.hello();
  assert.equal(count(), 2, '새 연결은 새로');
  want[1] = 'Bearer two';
  login('Bearer two');
  const both = await Promise.all([a.ask('tools/call', { name: 'look' }), a.ask('tools/call', { name: 'find' })]);
  assert.ok(both.every((m) => m.result));
  assert.equal(count(), 3, '함께 실패한 요청은 한 번만 다시 실행');
  want[1] = 'Bearer three';
  const no = await a.ask('tools/call', { name: 'look' });
  assert.match(no.error.message, /Box에 로그인하지 못했어요/);
  assert.deepEqual(notes, [], '로그인을 마치면 바로 쓸 수 있게 도구는 그대로 둬요');
  login('Bearer three');
  assert.ok((await a.ask('tools/call', { name: 'look' })).result);
  a.end?.();
});

test('명령이 실패하면 적힌 머리글로 잇고, 그것도 안 되면 값 넣기가 아니라 로그인하지 못했다고 알려요. 로그인을 만들지 않는 명령이면 앱의 로그인을 써요', async (t) => {
  const { links, tool } = world(t);
  const s = await mcpServer(t, { header: ['authorization', 'Bearer kept'] });
  const ok = tool({ type: 'http', url: s.url, headers: { Authorization: 'Bearer kept' }, helper: 'exit 1' });
  assert.equal((await links.check(ok, ok.mcps[0])).state, 'ready');
  const no = tool({ type: 'http', url: s.url, headers: { Authorization: 'Bearer old' }, helper: 'exit 1' });
  assert.deepEqual(await links.check(no, no.mcps[0]).then((r) => [r.state, r.error.key]), ['failed', 'helperLogin']);
  const o = await mcpServer(t, { oauth: {} });
  const gate = tool({ type: 'http', url: o.url, headers: {}, helper: 'echo \'{"X-Gate":"g"}\'' });
  assert.equal((await links.check(gate, gate.mcps[0])).state, 'login');
  await until(() => o.seen.some((q) => q.headers?.['x-gate'] === 'g'));
});

test('명령이 로그인을 만들지 않고 사람이 넣은 값이 틀리면 값 넣기로 안내해요', async (t) => {
  const dir = realpathSync(tempDir());
  const links = new ToolLinks({
    secrets: new ToolSecrets({ file: join(dir, 's.bin'), safeStorage }), env: () => ({ PATH: '/usr/bin:/bin', HOME: dir }), loginPath: async () => dirname(process.execPath),
    needs: () => [{ key: 'API_KEY', value: 'wrong' }], rootOf: () => '', dataOf: () => dir, noticed: () => {}, openExternal: () => {},
  });
  t.after(() => links.close());
  const s = await mcpServer(t, { header: ['authorization', 'Bearer right'] });
  const x = { id: 't2', key: 't', title: 'Box', on: true, root: '', mcps: [{ name: 'box', def: { type: 'http', url: s.url, headers: { Authorization: 'Bearer ${API_KEY}' }, helper: 'echo \'{"X-Tenant":"a"}\'' } }] };
  assert.deepEqual(await links.check(x, x.mcps[0]).then((r) => [r.state, r.error?.key]), ['fields', 'badToken']);
});

test('꾸러미 파일은 명령이 플러그인 폴더를 쓸 때만, 도구 화면에는 이 Mac 에서 도는 명령을, 이 Mac 의 서버로 바꿔 이을 때는 명령을 넘기지 않아요', async () => {
  const { commandText } = await import('../electron/tools/market.mjs');
  const { reachable } = await import('../electron/tools/services.mjs');
  const http = (helper) => ({ mcps: [{ def: { type: 'http', url: 'https://a.example/mcp', headers: {}, helper } }] });
  assert.ok(usesFiles(http('sh "${CLAUDE_PLUGIN_ROOT}/bin/h.sh"')));
  assert.ok(usesFiles(http('sh ./bin/h.sh')));
  assert.ok(!usesFiles(http('gcloud auth print-access-token')));
  assert.equal(commandText({ type: 'http', url: 'https://a.example/mcp', helper: 'sh ./h.sh' }), 'sh ./h.sh');
  assert.equal(commandText({ type: 'http', url: 'https://a.example/mcp' }), '');
  const local = reachable({ type: 'http', url: 'https://mcp.figma.com/mcp', headers: { A: 'b' }, helper: 'sh ./h.sh' });
  assert.equal(local.helper, undefined);
  assert.deepEqual(local.headers, {});
});
