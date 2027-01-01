// 에이전트와 MCP 사이의 이음(electron/tools/link.mjs)과 앱에서 한 번 하는 로그인(auth.mjs). 서버는 모두 시험이 띄운 로컬 서버예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sweepLeftovers } from '../electron/procs.mjs';
import { ToolLinks, sameOriginHeaders } from '../electron/tools/link.mjs';
import { ToolSecrets } from '../electron/tools/secrets.mjs';
import { needsOf } from '../electron/tools/format.mjs';
import { SERVICES, reachable, serviceOf } from '../electron/tools/services.mjs';
import { TOKEN } from '../electron/tools/store.mjs';
import { createI18n } from '../core/i18n/index.mjs';
import { listen, mcpServer, rpc, safeStorage, tempDir, until } from './support/toolWorld.mjs';

// 받은 줄에 답하는 가장 작은 stdio MCP 서버. env·cwd·인자를 도구 이름으로 알려요
const STDIO = `import { createInterface } from 'node:readline'; import { writeFileSync } from 'node:fs';
writeFileSync(process.env.PID_FILE || '/dev/null', String(process.pid));
const say = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l);
  if (m.method === 'initialize') say(m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 's', version: '1' } });
  else if (m.method === 'tools/list') say(m.id, { tools: [{ name: 'info', description: JSON.stringify({ cwd: process.cwd(), arg: process.argv[2], key: process.env.MY_KEY, leak: process.env.OPENAI_API_KEY || process.env.GITHUB_TOKEN || '' }), inputSchema: { type: 'object' } }] }); });
setInterval(() => {}, 1000);`;

const INIT_MS = 2500; // 첫 답을 기다리는 시간을 보는 시험: 바쁜 기계에서 프로세스가 늦게 떠도 이 안에는 답해요

function world(t, o = {}) {
  const dir = tempDir();
  const secrets = new ToolSecrets({ file: join(dir, 's.bin'), safeStorage });
  const notes = [];
  const opened = [];
  const links = new ToolLinks({
    secrets, env: () => ({ PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir, OPENAI_API_KEY: 'sk-x', GITHUB_TOKEN: 'gh-x' }), loginPath: async () => dirname(process.execPath),
    needs: (tool) => tool.mcps.flatMap((m) => needsOf(m.def)).concat(tool.mcps.filter((m) => m.token).map((m) => ({ key: `${TOKEN}${m.name}` }))), rootOf: (tool) => tool.root || '', dataOf: () => dir,
    noticed: (id, mcp, p) => notes.push([id, mcp, p.state, p.error?.key || '']), openExternal: (u) => { opened.push(String(u)); return o.open?.(String(u)); }, ...o,
  });
  t.after(() => links.close());
  const tool = (def, more = {}) => ({ id: 't1', key: 't', title: 'Box', on: true, mcps: [{ name: 'box', def }], ...more });
  return { dir, secrets, links, notes, opened, tool };
}

test('에이전트에는 nc 와 소켓 경로만 가고, 소켓은 나만 여는 폴더의 짐작할 수 없는 이름이에요', async (t) => {
  const { links, tool, secrets } = world(t);
  await secrets.update('t1', () => ({ fields: { KEY: 'secret-value' } }));
  const x = tool({ type: 'http', url: 'https://a.example/mcp', headers: { 'X-Key': '${KEY}' } });
  const b = await links.bridge(x, x.mcps[0]);
  assert.equal(b.command, '/usr/bin/nc');
  assert.equal(b.args[0], '-U');
  assert.ok(!/secret|example/.test(JSON.stringify(b)));
  assert.match(b.args[1], /\/[0-9a-f]{24}\.s$/);
  assert.equal(statSync(dirname(b.args[1])).mode & 0o777, 0o700);
  assert.deepEqual(await links.bridge(x, x.mcps[0]), b, '같은 정의와 값이면 같은 소켓');
  await secrets.update('t1', () => ({ fields: { KEY: 'other' } }));
  assert.notDeepEqual(await links.bridge(x, x.mcps[0]), b, '값이 바뀌면 새 소켓(에이전트가 다시 이어짐)');
  links.moved('t1', { ...x, on: false });
  assert.ok(!existsSync(b.args[1]));
});

test('stdio: 진짜 nc 로 이으면 그 작업의 폴더에서 새로 뜨고, 끊기면 끝나고, AI 로그인 변수는 넘기지 않아요', async (t) => {
  const { links, tool, dir } = world(t);
  const js = join(dir, 'srv.mjs'), pid = join(dir, 'pid'), work = tempDir('work-');
  writeFileSync(js, STDIO);
  const x = tool({ type: 'stdio', command: 'node', args: [js, '${CLAUDE_PROJECT_DIR}'], env: { MY_KEY: '${MY_KEY}', PID_FILE: pid }, cwd: '' });
  await links.secrets.update('t1', () => ({ fields: { MY_KEY: 'mine' } }));
  const b = await links.bridge(x, x.mcps[0], { cwd: work });
  const nc = spawn(b.command, b.args, { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => nc.kill());
  let out = '';
  nc.stdout.on('data', (d) => { out += d; });
  nc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  await until(() => out.split('\n').length > 2);
  const info = JSON.parse(JSON.parse(out.split('\n')[1]).result.tools[0].description);
  assert.deepEqual(info, { cwd: work, arg: work, key: 'mine', leak: '' });
  const p = Number(readFileSync(pid, 'utf8'));
  process.kill(p, 0);
  nc.stdin.end();
  nc.kill();
  await until(() => { try { process.kill(p, 0); return false; } catch { return true; } });
});

test('없는 명령·바로 멈추는 명령은 까닭과 함께 실패로 알려요', async (t) => {
  const { links, tool } = world(t);
  const at = (command, args = []) => { const x = tool({ type: 'stdio', command, args, env: {}, cwd: '' }); return links.check(x, x.mcps[0]); };
  assert.deepEqual(await at('no-such-command-xyz').then((r) => [r.state, r.error]), ['failed', { key: 'commandMissing', params: { name: 'no-such-command-xyz' } }]);
  assert.deepEqual(await at('sh', ['-c', 'exit 3']).then((r) => [r.state, r.error.key]), ['failed', 'stopped']);
});

test('http: 세션과 버전 머리글을 붙여 그대로 옮기고, 세션이 만료되면 다시 열어 이어 가고, 끊으면 세션을 끝내요', async (t) => {
  const { links, tool, notes } = world(t);
  const s = await mcpServer(t);
  const x = tool({ type: 'http', url: s.url, headers: {} });
  assert.deepEqual(await links.check(x, x.mcps[0]).then((r) => [r.state, r.tools]), ['ready', 2], '쪽을 넘겨 가며 셈');
  const a = rpc((await links.bridge(x, x.mcps[0])).args[1]);
  assert.equal((await a.ask('server/discover')).error.code, -32601, 'initialize 앞의 물음은 모르는 것으로');
  assert.equal((await a.hello()).result.serverInfo.name, 'box');
  assert.equal((await a.ask('tools/call', { name: 'look' })).result.content[0].text, 'did look');
  const call = s.seen.filter((r) => r.rpc === 'tools/call').at(-1);
  assert.equal(call.headers['mcp-protocol-version'], '2025-06-18');
  assert.ok(call.headers['mcp-session-id']);
  s.sessions.clear();
  assert.equal((await a.ask('tools/call', { name: 'find' })).result.content[0].text, 'did find', '만료된 세션');
  assert.equal(s.sessions.size, 1);
  a.end();
  await until(() => s.sessions.size === 0);
  assert.deepEqual(notes, []);
});

test('Streamable HTTP 를 모르는 서버는 SSE 로 이어요', async (t) => {
  const { links, tool } = world(t);
  const s = await mcpServer(t, { kind: 'sse' });
  for (const type of ['http', 'sse']) {
    const x = tool({ type, url: s.url, headers: {} });
    assert.deepEqual(await links.check(x, x.mcps[0]).then((r) => [r.state, r.tools]), ['ready', 2], type);
  }
});

test('서버가 잠깐 아프면 그 요청만 실패하고 도구 상태는 그대로예요. 넣은 값이 틀리면 값 넣기로', async (t) => {
  const { links, tool, notes, secrets } = world(t);
  const s = await mcpServer(t, { header: ['x-key', 'right'] });
  const x = tool({ type: 'http', url: s.url, headers: { 'X-Key': '${KEY}', Authorization: 'Bearer ${T}' } });
  await secrets.update('t1', () => ({ fields: { KEY: 'right', T: 'x' } }));
  const a = rpc((await links.bridge(x, x.mcps[0])).args[1]);
  await a.hello();
  s.status = 503;
  assert.equal((await a.ask('tools/call', { name: 'look' })).error.code, -32000);
  s.status = 0;
  assert.ok((await a.ask('tools/call', { name: 'look' })).result);
  assert.deepEqual(notes, []);
  await secrets.update('t1', () => ({ fields: { KEY: 'wrong', T: 'x' } }));
  assert.deepEqual(await links.check(x, x.mcps[0]).then((r) => [r.state, r.error.key]), ['fields', 'badToken']);
});

test('로그인: 등록·PKCE·state 를 거쳐 한 번만 하고, 토큰은 앱에만 있고, 만료되면 하나만 갱신해요', async (t) => {
  const s = await mcpServer(t, { oauth: { expires: 3600 } });
  const w = world(t, { open: (u) => { void s.approve(u); } });
  const x = w.tool({ type: 'http', url: s.url, headers: {} });
  assert.equal((await w.links.check(x, x.mcps[0])).state, 'login');
  assert.deepEqual(await w.links.login(x, x.mcps[0]), { ok: true });
  const q = new URL(w.opened[0]).searchParams;
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.match(q.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.equal((await w.links.check(x, x.mcps[0])).state, 'ready');
  const b = await w.links.bridge(x, x.mcps[0]);
  const token = [...s.tokens][0];
  assert.ok(!JSON.stringify(b).includes(token));
  assert.ok(!readFileSync(join(w.dir, 's.bin'), 'latin1').includes(token));
  // 서버가 토큰을 버림: 세 작업이 함께 와도 갱신은 한 번
  const agents = [rpc(b.args[1]), rpc(b.args[1]), rpc(b.args[1])];
  for (const a of agents) assert.ok((await a.hello()).result);
  s.tokens.clear();
  assert.ok((await Promise.all(agents.map((a) => a.ask('tools/call', { name: 'look' })))).every((r) => r.result));
  assert.equal(s.seen.filter((r) => r.grant === 'refresh_token').length, 1);
  // 갱신도 안 됨: 로그인 필요로 바뀌고 에이전트에는 까닭이 가요
  s.tokens.clear();
  s.refresh.clear();
  assert.match((await agents[0].ask('tools/call', { name: 'look' })).error.message, /Box/);
  assert.deepEqual(w.notes.at(-1), ['t1', 'box', 'login', '']);
  assert.equal(w.opened.length, 1, '작업 중에는 브라우저를 열지 않음');
});

test('로그인: state 가 다른 답은 받지 않고, 취소·거절·시간 지남은 까닭을 알려요', async (t) => {
  const s = await mcpServer(t, { oauth: {} });
  const w = world(t);
  const x = w.tool({ type: 'http', url: s.url, headers: {} });
  const go = async (then) => { const n = w.opened.length; const p = w.links.login(x, x.mcps[0]); p.catch(() => {}); await until(() => w.opened.length > n); await then(w.opened.at(-1)); return p; };
  let bad = 0;
  await go(async (u) => { bad = (await s.approve(u, (q) => ({ ...q, state: 'other' }))).status; await s.approve(u); });
  assert.equal(bad, 404);
  await assert.rejects(go(() => w.links.loginCancel('t1')), (e) => e.code === 'cancelled');
  await assert.rejects(go((u) => s.approve(u, ({ state }) => ({ state, error: 'access_denied' }))), (e) => e.key === 'main.tools.loginDenied');
  const late = world(t, { loginMs: 60 });
  await assert.rejects(late.links.login(x, x.mcps[0]), (e) => e.key === 'main.tools.loginTimeout');
});

test('앱 등록을 받지 않는 서비스는 토큰을 넣는 길로, 넣은 토큰으로 이어져요', async (t) => {
  const s = await mcpServer(t, { oauth: { register: false } });
  const w = world(t);
  const x = w.tool({ type: 'http', url: s.url, headers: {} });
  assert.deepEqual(await w.links.login(x, x.mcps[0]), { token: true });
  assert.deepEqual(w.opened, []);
  s.tokens.add('pasted');
  x.mcps[0].token = true;
  await w.secrets.update('t1', () => ({ fields: { [`${TOKEN}box`]: 'pasted' } }));
  assert.equal((await w.links.check(x, x.mcps[0])).state, 'ready');
  await w.secrets.update('t1', () => ({ fields: { [`${TOKEN}box`]: 'nope' } }));
  assert.equal((await w.links.check(x, x.mcps[0])).state, 'fields');
});

test('토큰은 그 서버의 주소로 가는 요청에만 붙고, 도구를 지우면 이어진 것도 끊어요', async (t) => {
  const s = await mcpServer(t);
  const w = world(t);
  await w.secrets.update('t1', () => ({ auth: { box: { origin: s.base, tokens: { access_token: 'mine' } } } }));
  const sent = [];
  w.links.auth.fetch = async (u, init) => { sent.push([String(u), new Headers(init.headers).get('authorization')]); return new Response('{}'); };
  const f = w.links.auth.fetcher('t1', 'box', s.url);
  await f(s.url, {});
  await f('https://other.example/x', {});
  assert.deepEqual(sent.map(([, a]) => a), ['Bearer mine', null]);
  const x = w.tool({ type: 'http', url: s.url, headers: { Authorization: 'x' } });
  const a = rpc((await w.links.bridge(x, x.mcps[0])).args[1]);
  await a.hello();
  w.links.moved('t1', { ...x, on: false });
  assert.ok((await a.ask('tools/call', { name: 'look' })).result, '끄면 이어진 작업은 끝까지');
  const y = rpc((await w.links.bridge(x, x.mcps[0])).args[1]);
  await y.hello();
  await w.links.forget('t1');
  await y.ended;
  await a.ended; // 껐을 때 남겨 둔 것도
});

test('토큰은 받은 서버의 출처와 함께 적고, 정의의 출처가 달라지면 쓰지 않고 지워 다시 로그인하게 해요', async (t) => {
  const a = await mcpServer(t, { oauth: {} }), b = await mcpServer(t, { oauth: {} });
  const w = world(t, { open: (u) => { void (u.startsWith(a.base) ? a : b).approve(u); } });
  const at = (s) => w.tool({ type: 'http', url: s.url, headers: {} });
  await w.links.login(at(a), at(a).mcps[0]);
  const slot = async () => (await w.secrets.get('t1')).auth?.box;
  assert.equal((await slot()).origin, a.base);
  assert.equal((await w.links.check(at(a), at(a).mcps[0])).state, 'ready');
  const live = rpc((await w.links.bridge(at(a), at(a).mcps[0])).args[1]);
  await live.hello();
  const [token] = a.tokens, refresh = [...a.refresh][0], client = (await slot()).client.client_id;
  assert.equal((await w.links.check(at(b), at(b).mcps[0])).state, 'login');
  assert.ok(!(await slot())?.tokens && !(await slot())?.client, '앞 서버의 것은 지움');
  await w.links.login(at(b), at(b).mcps[0]);
  assert.equal((await w.links.check(at(b), at(b).mcps[0])).state, 'ready');
  const sent = JSON.stringify([b.seen, w.opened.filter((u) => u.startsWith(b.base))]);
  for (const x of [token, refresh, client]) assert.ok(!sent.includes(x));
  // 앞 판으로 이어져 있던 작업도 새 서버의 토큰을 쓰거나 지우지 않아요
  const [mine] = b.tokens;
  assert.ok((await live.ask('tools/call', { name: 'look' })).error);
  assert.ok(!JSON.stringify(a.seen).includes(mine));
  assert.equal((await slot()).tokens.access_token, mine);
  // 출처가 적히지 않은 옛 칸은 쓰지 않아요
  await w.secrets.update('t1', (s) => ({ auth: { box: { ...s.auth.box, origin: undefined } } }));
  assert.equal((await w.links.check(at(b), at(b).mcps[0])).state, 'login');
});

test('로그인: 브라우저에서 돌아온 뒤 서비스가 답하지 않아도 취소와 시간 제한이 들어요', async (t) => {
  const s = await mcpServer(t, { oauth: {} });
  const hang = () => { let hit; const asked = new Promise((ok) => { hit = ok; }); let open = () => {}; return { asked, open: () => open(), fetch: (u, init) => { if (!String(u).endsWith('/token')) return fetch(u, init); hit(); return new Promise((ok, no) => { open = () => ok(fetch(u, { ...init, signal: undefined })); init?.signal?.addEventListener('abort', () => no(init.signal.reason)); }); } }; };
  const h = hang();
  const w = world(t, { open: (u) => { void s.approve(u); }, fetch: h.fetch });
  const x = w.tool({ type: 'http', url: s.url, headers: {} });
  const p = w.links.login(x, x.mcps[0]);
  p.catch(() => {});
  await h.asked;
  w.links.loginCancel('t1');
  await assert.rejects(p, (e) => e.code === 'cancelled');
  h.open();
  await new Promise((r) => { setTimeout(r, 60); });
  assert.ok(!(await w.secrets.get('t1')).auth?.box?.tokens, '취소한 뒤에 온 토큰은 적지 않음');
  const late = world(t, { open: (u) => { void s.approve(u); }, fetch: hang().fetch, loginMs: 150 });
  await assert.rejects(late.links.login(x, x.mcps[0]), (e) => e.key === 'main.tools.tooSlow');
});

test('다른 출처로 리디렉션되면 넣은 값과 토큰을 모두 떼고, 같은 출처면 그대로 보내요', async (t) => {
  const other = await mcpServer(t);
  const seen = [];
  let to = '';
  const door = createServer((req, res) => { seen.push([req.url, req.headers]); req.resume(); if (req.url === '/mcp') res.writeHead(307, { location: to }).end(); else res.writeHead(500).end(); });
  const base = await listen(door);
  t.after(() => { door.closeAllConnections(); door.close(); });
  const w = world(t);
  await w.secrets.update('t1', () => ({ fields: { KEY: 'my-key', T: 'my-token' }, auth: { box: { origin: base, tokens: { access_token: 'my-login' } } } }));
  const go = async (headers) => { const x = w.tool({ type: 'http', url: `${base}/mcp`, headers }); return w.links.check(x, x.mcps[0]); };
  to = other.url;
  assert.equal((await go({ 'X-API-Key': '${KEY}', Authorization: 'Bearer ${T}' })).state, 'ready', '리디렉션한 서버로 이어지기는 함');
  assert.equal((await go({ 'X-API-Key': '${KEY}' })).state, 'ready');
  assert.ok(other.seen.length > 4 && !/my-key|my-token|my-login/.test(JSON.stringify(other.seen)));
  assert.ok(other.seen.some((r) => r.headers['mcp-session-id']), '세션은 이어짐');
  to = '/inner';
  await go({ 'X-API-Key': '${KEY}' });
  const inner = seen.find(([u]) => u === '/inner')[1];
  assert.deepEqual([inner['x-api-key'], inner.authorization], ['my-key', 'Bearer my-login']);
  // 로그인 요청처럼 따라가지 말라고 한 것은 받은 답 그대로
  assert.equal((await sameOriginHeaders(fetch)(`${base}/mcp`, { method: 'POST', body: 'x', redirect: 'manual' })).status, 307);
});

test('도구가 답하지 않으면 정한 시간 안에 그 도구만 오류로 답하고, 연결 실패로 적고, 띄운 프로세스를 끝내요', async (t) => {
  const pid = join(tempDir(), 'pid'), js = join(dirname(pid), 'mute.mjs');
  writeFileSync(js, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(pid)}, String(process.pid)); process.stdin.resume(); setInterval(() => {}, 1000);`);
  const mute = createServer((req) => { req.resume(); });
  const base = await listen(mute);
  t.after(() => { mute.closeAllConnections(); mute.close(); });
  await Promise.all([{ type: 'stdio', command: 'node', args: [js], env: {}, cwd: '' }, { type: 'http', url: `${base}/mcp`, headers: {} }, { type: 'sse', url: `${base}/mcp`, headers: {} }].map(async (def) => {
    const w = world(t, { initMs: INIT_MS });
    const x = w.tool(def);
    const a = rpc((await w.links.bridge(x, x.mcps[0])).args[1]);
    const r = await Promise.race([a.hello(), new Promise((ok) => { setTimeout(() => ok('none'), 15000).unref(); })]);
    assert.match(r.error?.message || JSON.stringify(r), /Box/, def.type);
    assert.deepEqual(w.notes, [['t1', 'box', 'failed', 'tooSlow']], def.type);
    a.end();
  }));
  const p = Number(readFileSync(pid, 'utf8'));
  await until(() => { try { process.kill(p, 0); return false; } catch { return true; } });
});

test('추가할 때 오래 걸린 도구는 그만큼 더 기다려 줘요. 답한 뒤에는 시간 제한이 없어요', async (t) => {
  const w = world(t, { initMs: 300 });
  const js = join(w.dir, 'slow.mjs');
  writeFileSync(js, STDIO.replace("if (m.method === 'initialize') say(", "if (m.method === 'initialize') setTimeout(say, 500, ").replace("else if (m.method === 'tools/list') say(", "else if (m.method === 'tools/list') setTimeout(say, 500, "));
  const x = w.tool({ type: 'stdio', command: 'node', args: [js], env: {}, cwd: '' });
  const r = await w.links.check(x, x.mcps[0]);
  assert.equal(r.state, 'ready', '추가할 때의 확인은 짧게 끊지 않음');
  assert.ok(r.took >= 1 && r.took <= 3, String(r.took));
  x.mcps[0].took = r.took;
  const a = rpc((await w.links.bridge(x, x.mcps[0])).args[1]);
  assert.ok((await a.hello()).result);
  assert.ok((await a.ask('tools/list')).result);
  assert.deepEqual(w.notes, []);
  w.links.slow.set('t1/box', Date.now()); // 방금 답하지 않았던 도구도 다시 확인해 되면 평소처럼 기다려 줘요
  await w.links.check(x, x.mcps[0]);
  assert.equal(w.links.slow.size, 0);
});

test('앱이 강제로 꺼진 뒤 남은 도구 프로세스는 다음에 켤 때 끝내고, 이 앱이 띄운 것이 확실하지 않으면 두어요', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = tempDir('procs-'), list = join(dir, 'children.json');
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  // 앱처럼 띄우고 적은 뒤 강제로 꺼져요. 입력이 닫혀도 끝나지 않는 프로세스 하나와 그 자식 하나
  const app = join(dir, 'app.mjs');
  writeFileSync(app, `import { spawn } from 'node:child_process'; import { sweepLeftovers, track } from ${JSON.stringify(new URL('../electron/procs.mjs', import.meta.url).href)};
    sweepLeftovers(${JSON.stringify(list)}); const c = spawn('/bin/sh', ['-c', 'sleep 300 & echo $!; wait'], { detached: true, stdio: ['pipe', 'pipe', 'ignore'] }); track(c, 'mcp');
    c.stdout.once('data', (d) => { console.log(c.pid + ' ' + String(d).trim()); setTimeout(() => process.kill(process.pid, 'SIGKILL'), 50); });`);
  const run = spawn(process.execPath, [app], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  run.stdout.on('data', (d) => { out += d; });
  await until(() => run.signalCode);
  const [pid, kid] = out.trim().split(' ').map(Number);
  t.after(() => { try { process.kill(-pid, 'SIGKILL'); } catch { /* 이미 끝남 */ } });
  assert.ok(alive(pid) && alive(kid));
  const [row] = JSON.parse(readFileSync(list, 'utf8'));
  // 지금 살아 있는 다른 앱(시험)이 띄운 것과, 시작 시각이 다른 것은 끝내지 않아요
  const mine = spawn('/bin/sleep', ['300'], { detached: true, stdio: 'ignore' });
  t.after(() => mine.kill('SIGKILL'));
  const started = spawnSync('/bin/ps', ['-o', 'lstart=', '-p', String(mine.pid)], { env: { LC_ALL: 'C' }, encoding: 'utf8' }).stdout.trim();
  writeFileSync(list, JSON.stringify([{ ...row, started: 'Thu Jan  1 00:00:00 1970' }, { pid: mine.pid, name: 'mcp', started }]));
  assert.deepEqual(sweepLeftovers(list), []);
  writeFileSync(list, JSON.stringify([row]));
  assert.deepEqual(sweepLeftovers(list), [{ pid, name: 'mcp' }]);
  await until(() => !alive(pid) && !alive(kid));
  assert.ok(alive(mine.pid));
});

test('도는 확인은 끊을 수 있어요: 띄운 프로세스를 바로 끝내고, 새 확인이 앞의 것을 대신해요', async (t) => {
  const w = world(t);
  const pid = join(w.dir, 'pid'), js = join(w.dir, 'mute2.mjs');
  writeFileSync(js, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(pid)}, String(process.pid)); process.stdin.resume(); setInterval(() => {}, 1000);`);
  const x = w.tool({ type: 'stdio', command: 'node', args: [js], env: {}, cwd: '' });
  const born = () => { try { return Number(readFileSync(pid, 'utf8')); } catch { return 0; } };
  const gone = (p) => until(() => { try { process.kill(p, 0); return false; } catch { return true; } });
  const first = w.links.check(x, x.mcps[0]);
  const p1 = await until(born);
  const second = w.links.check(x, x.mcps[0]);
  assert.equal(await first, null);
  await gone(p1);
  const p2 = await until(() => born() !== p1 && born());
  await w.links.forget('t1');
  assert.equal(await second, null);
  await gone(p2);
});

test('initialize 에는 답하고 도구 목록에서 멈춘 도구도 정한 시간 안에 오류로 답하고, 연결 실패로 적어요', async (t) => {
  const js = join(tempDir(), 'half.mjs');
  writeFileSync(js, STDIO.replace("else if (m.method === 'tools/list') say(", "else if (m.method === 'never') say("));
  const half = createServer(async (req, res) => {
    let s = ''; for await (const d of req) s += d;
    const m = s ? JSON.parse(s) : {};
    if (m.method === 'initialize') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'h', version: '1' } } })); }
    else if (m.method === 'notifications/initialized') res.writeHead(202).end();
    else if (req.method !== 'POST') res.writeHead(405).end();
  });
  const base = await listen(half);
  t.after(() => { half.closeAllConnections(); half.close(); });
  await Promise.all([{ type: 'stdio', command: 'node', args: [js], env: {}, cwd: '' }, { type: 'http', url: `${base}/mcp`, headers: {} }].map(async (def) => {
    const w = world(t, { initMs: INIT_MS });
    const x = w.tool(def);
    const a = rpc((await w.links.bridge(x, x.mcps[0])).args[1]);
    assert.ok((await a.hello()).result, def.type);
    const r = await Promise.race([a.ask('tools/list'), new Promise((ok) => { setTimeout(() => ok('none'), 15000).unref(); })]);
    assert.match(r.error?.message || JSON.stringify(r), /Box/, def.type);
    assert.deepEqual(w.notes, [['t1', 'box', 'failed', 'tooSlow']], def.type);
    a.end();
  }));
});

test('도구가 없는 서버나 목록을 묻지 않는 에이전트는 기다리지 않아요. 첫 목록 뒤의 느린 일도 끊지 않아요', async (t) => {
  const late = INIT_MS + 400;
  const run = async (name, src, steps) => {
    const w = world(t, { initMs: INIT_MS });
    const js = join(w.dir, name);
    writeFileSync(js, src);
    const x = w.tool({ type: 'stdio', command: 'node', args: [js], env: {}, cwd: '' });
    const a = rpc((await w.links.bridge(x, x.mcps[0])).args[1]);
    assert.ok((await a.hello()).result);
    await steps(a);
    a.end();
    assert.deepEqual(w.notes, [], name);
  };
  const rest = () => new Promise((ok) => { setTimeout(ok, late); });
  await Promise.all([
    run('none.mjs', STDIO.replace('capabilities: { tools: {} }', 'capabilities: { prompts: {} }'), rest),
    run('quiet.mjs', STDIO, rest),
    run('later.mjs', STDIO.replace("else if (m.method === 'tools/list') say(", `else if (m.method === 'slow') setTimeout(say, ${late}, m.id, {}); else if (m.method === 'tools/list') say(`), async (a) => { assert.ok((await a.ask('tools/list')).result); assert.ok((await a.ask('slow')).result); }),
  ]);
});

test('원격 서버가 승인한 앱만 받는 서비스는 이 Mac 의 앱이 여는 서버로 이어요: 꺼져 있으면 켜는 법을, 켜면 바로', async (t) => {
  const s = await mcpServer(t, {});
  const seen = [];
  const table = { 'https://mcp.figma.com': { local: s.url, error: 'figmaApp' } };
  const fetchFn = (u, init) => { seen.push([new URL(String(u)).origin, new Headers(init?.headers).get('authorization')]); return fetch(u, init); };
  const w = world(t, { services: table, fetch: fetchFn });
  const x = w.tool({ type: 'http', url: 'https://mcp.figma.com/mcp', headers: { Authorization: 'Bearer remote-only' } });
  const ok = await w.links.check(x, x.mcps[0]);
  assert.equal(ok.state, 'ready');
  assert.ok(ok.tools > 0);
  assert.ok(seen.length > 0 && seen.every(([origin, auth]) => origin === new URL(s.url).origin && !auth), '원격에는 아무것도 보내지 않고, 원격에 쓸 토큰을 다른 앱에 넘기지 않음');
  table['https://mcp.figma.com'].local = 'http://127.0.0.1:9/mcp';
  assert.deepEqual((({ state, error }) => [state, error.key])(await w.links.check(x, x.mcps[0])), ['failed', 'figmaApp']);
});

test('앱 등록을 받지 않는다고 아는 서비스는 로그인을 거치지 않고 바로 토큰 칸이에요', async (t) => {
  const s = await mcpServer(t, { oauth: { register: false } });
  const w = world(t, { services: { [new URL(s.url).origin]: { hint: 'slackHint' } } });
  const x = w.tool({ type: 'http', url: s.url, headers: {} });
  assert.deepEqual((({ state, token }) => [state, token])(await w.links.check(x, x.mcps[0])), ['fields', true]);
  assert.equal(w.opened.length, 0);
});

test('서비스 표: 공식 주소만 바꾸고, 비슷한 주소와 다른 서비스는 그대로 두어요', () => {
  const to = (url) => reachable({ type: 'http', url, headers: { a: '1' } });
  assert.equal(to('https://mcp.figma.com/mcp').url, 'http://127.0.0.1:3845/mcp');
  for (const url of ['https://mcp.figma.com.evil.example/mcp', 'http://mcp.figma.com/mcp', 'https://mcp.linear.app/mcp', '${URL}']) assert.deepEqual(to(url), { type: 'http', url, headers: { a: '1' } });
  assert.equal(serviceOf({ type: 'stdio', command: 'x' }), null);
  for (const lang of ['ko', 'en']) for (const s of Object.values(SERVICES)) for (const k of [s.hint, s.error].filter(Boolean)) assert.doesNotMatch(createI18n(lang).t(`main.tools.${k}`), /^main\./);
});
