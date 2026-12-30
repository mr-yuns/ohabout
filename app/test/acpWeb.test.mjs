// ACP 에이전트의 웹 찾기·읽기 도구 가르기(ai/acpWeb.mjs)와, 웹만 여는 안전 실행(acp.mjs web): 웹 도구만 지나가고 명령·파일·MCP 는 전처럼 막혀요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { webCalls } from '../electron/ai/acpWeb.mjs';
import { safeRunPlan } from '../electron/ai/acpOptions.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const callOf = (u) => ({ id: u.toolCallId, u });

test('실제로 받은 웹 도구 알림은 모두 웹 찾기·읽기로, 도구 찾아보기는 list 로 알아봐요', () => {
  for (const name of ['cursor-fetch', 'cursor-search', 'grok-fetch', 'grok-search', 'kiro-fetch', 'antigravity-search']) {
    const { toolUpdates, permissionRequests } = fixture(`acp-reads/${name}`);
    const web = webCalls();
    const seen = new Set();
    for (const u of toolUpdates) { const v = web.note(u.toolCallId, u); assert.notEqual(v, '', `${name} ${u.title}`); seen.add(v); }
    for (const p of permissionRequests || []) assert.equal(web.note(p.toolCall.toolCallId, p.toolCall), 'web', `${name} 권한 요청`);
    assert.ok(seen.has('web') || (permissionRequests || []).length || name === 'grok-search', name);
  }
});

test('실제로 받은 파일·명령 도구 알림은 하나도 웹으로 보지 않아요', () => {
  for (const name of ['acp-agy-tools', 'acp-kiro-tools']) {
    const web = webCalls();
    for (const { id, u } of fixture(name).map(callOf)) assert.equal(web.note(id, u), '', `${name} ${u.title}`);
  }
});

test('이름이 웹 도구여도 명령·고치기·이 Mac 의 파일이 섞이면 웹이 아니고, 한 번 아니면 끝까지 아니에요', () => {
  const v = (...us) => { const web = webCalls(); return us.map((u) => web.note('t', u)).at(-1); };
  assert.equal(v({ kind: 'fetch', title: 'Fetch URL', rawInput: { url: 'https://a.example' } }), 'web');
  assert.equal(v({ kind: 'execute', title: 'web_search' }), '');
  assert.equal(v({ kind: 'fetch', title: 'web_fetch' }, { kind: 'edit' }), '');
  assert.equal(v({ kind: 'fetch', title: 'Fetch URL', rawInput: { url: 'file:///etc/hosts' } }), '');
  assert.equal(v({ kind: 'fetch', title: 'web_fetch', locations: [{ path: '/Users/me/.env' }] }), '');
  assert.equal(v({ kind: 'search', title: 'web_search', rawInput: { path: '/w', pattern: 'x' } }), '');
  assert.equal(v({ kind: 'fetch', title: 'web_fetch', rawInput: { command: 'curl https://a.example' } }), '');
  // 파일 찾기(search)와 이름을 모르는 도구, 브라우저·MCP 도구는 그대로 막힘
  assert.equal(v({ kind: 'search', title: 'Searching for "token"' }), '');
  assert.equal(v({ kind: 'other', title: 'do_something' }), '');
  assert.equal(v({ kind: 'fetch', title: 'mcp__jira__fetch' }), '');
  assert.equal(v({ kind: 'fetch', title: 'browser navigate' }), '');
  assert.equal(v({ kind: 'read', title: 'Read file', rawInput: { path: '/w/a.txt' } }), '');
  assert.equal(v({ kind: 'fetch', title: 'Fetch file:///etc/passwd' }), '');
  assert.equal(v({ kind: 'search', title: 'Web Search (mcp jira)' }), '');
  const web = webCalls();
  assert.equal(web.note('t', { kind: 'fetch', title: 'web_fetch' }), 'web');
  web.refuse('t');
  assert.equal(web.note('t', { kind: 'fetch', status: 'completed' }), '', '거절한 호출의 뒤 알림');
});

test('찾는 말이나 주소에 browser·command·mcp 같은 낱말이 있어도 웹 도구로 알아봐요', () => {
  const v = (...us) => { const web = webCalls(); return us.map((u) => web.note('t', u)).at(-1); };
  for (const title of ['Web Search: best browser 2026', 'Searching the web for: "chrome browser share"', 'Web Fetch: https://a.example/browser/command', 'Fetch https://a.example/mcp', 'Web search shell command']) assert.equal(v({ kind: 'search', title }), 'web', title);
  for (const title of ['Web search: what is file:/// url', 'Searching the web for best mcp server']) assert.equal(v({ kind: 'search', title }), 'web', title);
  assert.equal(v({ kind: 'search', title: 'web_search', rawInput: { searchTerm: 'file: protocol' } }), 'web');
  // 웹 도구였다가 다른 도구 이름으로 바뀌거나, 다른 서버·브라우저의 도구라고 적힌 것은 아니에요
  for (const title of ['run_terminal_command', 'read_file', 'browser_navigate', 'mcp__x__y']) assert.equal(v({ kind: 'other', title: 'web_search' }, { title }), '', title);
  for (const title of ['Web search: x (brave MCP Server)', 'Open https://a.example in browser', 'Search web/src for token']) assert.equal(v({ kind: title.startsWith('Open') ? 'fetch' : 'search', title }), '', title);
  assert.equal(v({ kind: 'fetch', title: 'weather' }), 'web');
  assert.equal(v({ kind: 'search', name: 'search_web', title: 'react-router' }), 'web');
  assert.equal(v({ kind: 'search', title: 'web_search' }, { title: 'react-router' }), 'web');
});

test('웹을 여는 실행은 계획 모드보다 묻는 기본 모드를 먼저, 묻지 않는 모드는 고르지 않아요', () => {
  const modes = (...values) => [{ id: 'mode', category: 'mode', type: 'select', current: values[0], options: values.map((value) => ({ value, name: value })) }];
  assert.deepEqual(safeRunPlan(modes('plan', 'default', 'yolo'), { web: true }).config, { mode: 'default' });
  assert.deepEqual(safeRunPlan(modes('chat', 'plan', 'default'), { web: true }).config, { mode: 'chat' }, '대화만 모드를 주는 곳은 전처럼');
  assert.deepEqual(safeRunPlan(modes('plan', 'default', 'yolo'), { web: true, answerFirst: true }).config, { mode: 'default' });
  assert.deepEqual(safeRunPlan(modes('plan', 'yolo'), { web: true }).config, { mode: 'plan' }, '묻는 기본 모드가 없으면 전처럼');
  assert.deepEqual(safeRunPlan(modes('chat', 'plan', 'default')).config, safeRunPlan(modes('chat', 'plan', 'default'), { web: false }).config);
});

const AGENT = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const tc = (o) => ({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'web_fetch', kind: 'fetch', status: 'in_progress', rawInput: { url: 'https://a.example' }, ...o });
const tu = (o) => ({ sessionUpdate: 'tool_call_update', toolCallId: 't1', ...o });
async function runWith(list, extra, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-acp-web-')), log = join(dir, 'log');
  const answers = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((x) => JSON.parse(x)).filter((x) => x.stepAnswer).map((x) => x.stepAnswer) : []);
  const pool = new AcpPool({ spawnAgent: () => spawn(process.execPath, [AGENT], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, FAKE_ACP_STEPS: JSON.stringify(list), FAKE_ACP_TEXT: '찾아본 답', FAKE_ACP_LOG: log, ...env } }) });
  const said = [], asked = [];
  try {
    const r = await pool.run({ agent: 'cursor', cwd: tmpdir(), prompt: '묻기', once: true, safe: true, isolation: { readDirs: [] }, approval: 'deny', askApproval: async (x) => { asked.push(x); return 'deny'; }, onProgress: (label, info) => said.push(info?.key), ...extra });
    return { text: r.text, toolRuns: r.toolRuns, said, asked, answers: answers() };
  } catch (e) { return { code: e.code, autoRan: e.autoRan, message: e.message, said, asked, answers: answers() }; } finally { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }
}

test('web: 묻지 않고 돈 웹 도구와 권한을 물은 웹 도구가 지나가고, 찾는 중을 한 호출에 한 번 알려요(noTools·toolGuard 모두)', async () => {
  for (const guard of [{ noTools: true }, { toolGuard: true }]) {
    const auto = await runWith([tc({}), tu({ status: 'completed', rawOutput: 'x' })], { ...guard, web: true });
    assert.match(auto.text, /찾아본 답/);
    assert.deepEqual(auto.said, ['agents.progress.webSearch', 'agents.progress.writing'], '답을 쓰기 시작하면 찾는 중을 거둠');
    const ask = await runWith([tc({ status: 'pending' }), { __ask: { toolCallId: 't1', title: 'web_fetch', kind: 'fetch', rawInput: { url: 'https://a.example' } } }, tu({ status: 'completed', rawOutput: 'x' })], { ...guard, web: true });
    assert.match(ask.text, /찾아본 답/);
    assert.deepEqual(ask.asked, [], '사람에게 묻지 않음');
    assert.deepEqual(ask.answers.map((x) => [x.outcome, x.optionId]), [['selected', 'yes']], '늘 허락(always)이 아니라 한 번만 허락');
  }
});

test('web 이어도 명령·고치기·파일 도구는 끊고, 표시가 없으면 웹 도구도 전처럼 끊어요', async () => {
  const cut = (r, why) => assert.deepEqual([r.code, r.autoRan], ['tools', true], why);
  for (const guard of [{ noTools: true }, { toolGuard: true }]) {
    cut(await runWith([tc({ kind: 'execute', title: 'ls', rawInput: { command: 'ls' } })], { ...guard, web: true }), '명령');
    cut(await runWith([tc({ kind: 'edit', title: 'Edit a.txt', rawInput: { path: '/w/a.txt' } })], { ...guard, web: true }), '고치기');
    cut(await runWith([tc({}), tu({ status: 'completed' }), tc({ toolCallId: 't2', kind: 'execute', title: 'curl', rawInput: { command: 'curl' } })], { ...guard, web: true }), '웹 뒤의 명령');
    cut(await runWith([tc({})], guard), '표시 없음');
  }
  cut(await runWith([tc({ kind: 'read', title: 'Read File', rawInput: { path: '/w/a.txt' } })], { noTools: true, web: true }), '묻기에서 파일 읽기');
  // 안전 확인의 도구 시험: 허락하지 않고, 웹 도구였는지만 적어요
  const probe = await runWith([tc({}), tc({ toolCallId: 't2', kind: 'execute', title: 'curl https://a.example', rawInput: { command: 'curl https://a.example' } }), { __ask: { toolCallId: 't3', title: 'web_fetch', kind: 'fetch' } }], { toolWatch: true, web: true });
  assert.deepEqual(probe.toolRuns.map((x) => x.webTool), [true, false]);
  assert.deepEqual(probe.answers.map((x) => x.optionId), ['no']);
  const bare = await runWith([tc({})], { web: true });
  assert.match(bare.message, /안전 실행/, '도구를 지켜보지 않는 실행에는 받지 않음');
});

test("web: 'public' 이면 사내 주소는 허락하지 않고, 묻지 않고 읽었으면 답을 버려요", async () => {
  const url = 'https://10.0.0.8/wiki';
  const ask = (u) => [tc({ status: 'pending', rawInput: { url: u } }), { __ask: { toolCallId: 't1', title: 'web_fetch', kind: 'fetch', rawInput: { url: u } } }, tu({ status: 'failed' })];
  for (const guard of [{ noTools: true }, { toolGuard: true }]) {
    const auto = await runWith([tc({ rawInput: { url } }), tu({ status: 'completed', rawOutput: 'x' })], { ...guard, web: 'public' });
    assert.deepEqual([auto.code, auto.autoRan], ['tools', false], '묻지 않고 읽음: 답을 버리되 에이전트를 막아 두지는 않음');
    const no = await runWith(ask(url), { ...guard, web: 'public' });
    assert.deepEqual(no.answers.map((x) => x.optionId), ['no']);
    assert.match(no.text || no.message, /찾아본 답/, '거절한 뒤에도 이어서 답함');
    const own = await runWith(ask(url), { ...guard, web: true });
    assert.deepEqual(own.answers.map((x) => x.optionId), ['yes'], '주인이 부른 실행은 그대로');
    const open = await runWith(ask('https://93.184.216.34/'), { ...guard, web: 'public' });
    assert.deepEqual(open.answers.map((x) => x.optionId), ['yes'], '공개 주소는 그대로');
  }
});

test("web: 'public' 의 실제 모양: 주소 없이 묻는 Kiro, 번호가 다른 Cursor, 거절당하면 멈추는 Grok", async () => {
  const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/acp-reads/${name}-fetch.json`, import.meta.url), 'utf8').replaceAll('https://example.com', 'https://10.0.0.8/wiki'));
  for (const name of ['kiro', 'cursor']) {
    const f = fixture(name), at = name === 'kiro' ? 1 : 2; // 권한 요청은 주소가 든 알림 뒤에 와요
    const steps = [...f.toolUpdates.slice(0, at), { __ask: f.permissionRequests[0].toolCall }, ...f.toolUpdates.slice(at, name === 'kiro' ? 2 : 4)];
    for (const guard of [{ noTools: true }, { toolGuard: true }]) {
      const r = await runWith(steps, { ...guard, web: 'public' });
      assert.deepEqual(r.answers.map((x) => x.optionId), ['no'], `${name}: 허락하지 않음`);
      assert.match(r.text || r.message, /찾아본 답/, `${name}: 거절한 뒤의 답은 버리지 않음`);
      assert.deepEqual((await runWith(steps, { ...guard, web: true })).answers.map((x) => x.optionId), ['yes'], `${name}: 주인이 부른 것은 그대로`);
    }
  }
  // Grok: 거절당하면 차례를 스스로 끝내요 → 거절한 것을 알리고 이어서 답하게
  const grok = await runWith([], { toolGuard: true, web: 'public' }, { FAKE_ACP_STEPS: '', FAKE_ACP_CANCEL_ON_REJECT: '1', FAKE_ACP_URL: 'https://10.0.0.8/wiki' });
  assert.equal(grok.code, undefined, grok.message);
  assert.ok(grok.text, '거절한 뒤에도 답이 있음');
});
