// AI에게 묻기의 대신 해 주기 실행(orchestrator.runAskAssist): 에이전트 종류마다 ohabout 도구를 어떻게 붙이는지,
// 붙일 수 없으면 설명만 하는 묻기(runAsk)로 돌아가는지, 실행이 끝나면(오류·멈춤 포함) 소켓을 지우는지,
// 그리고 에이전트를 막아 두는(markTools) 것은 묻지 않고 다른 도구를 쓴 것이 드러났을 때뿐인지를 고정해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { existsSync } from 'node:fs';
import { ASK_TOOL_LIMITS, ASK_TOOL_NAMES, createAskSession } from '../electron/askTools.mjs';
import { NC_BRIDGE } from '../electron/askMcp.mjs';
import { accountMark, createAskNotice } from '../electron/askNotice.mjs';
import { askSystemAssist, beginAsk, buildAskPrompt } from '../electron/askRun.mjs';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';

/**
 * 가짜 실행기를 단 Orchestrator. 실행기는 받은 인자를 calls 에 남기고 { text } 를 돌려줘요.
 * ready: 플랫폼별 이 Mac 연결 여부(없으면 모두 연결), acpAssist: ACP 의 ④ 시험 통과 여부,
 * acpFailOnce·codexFailOnce: 첫 실행만 그 code 의 오류로 끝남, acp·codex: 실행기를 통째로 바꿈.
 */
async function world({ ready = null, acpAssist = false, acpFailOnce = '', codexFailOnce = '', markMcp = () => {}, markTools = () => {}, text = '답이에요', acp = null, codex = null, claude = null } = {}) {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: 7, name: '나', ai: 'claude' }], flow: false });
  const disk = fakeDisk();
  const calls = { claude: [], codex: [], acp: [] };
  const fails = { acp: acpFailOnce, codex: codexFailOnce };
  const record = (kind, own) => async (o) => {
    calls[kind].push(o);
    if (fails[kind]) { const code = fails[kind]; fails[kind] = ''; throw Object.assign(new Error(code), { friendly: true, code }); }
    if (own) return own(o);
    return { text, sessionId: 's', blocked: [] };
  };
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const orch = new Orchestrator({
    connection: server.connect({ id: 7, name: '나' }), askApproval: async () => 'allow', deviceId: 'd1', liveDelay: 5,
    deps: { store: disk.store, logs: disk.logs, localAgentAllowed: (ai) => (ready ? ready[ai] === true : true), runners: { claude: record('claude', claude), codex: record('codex', codex), acp: record('acp', acp) } },
  });
  orch.setUser({ id: 7, name: '나' });
  orch.isolation = { askInfo: async () => ({ state: 'ok', reason: '', assist: acpAssist }), markTools, markMcp };
  orch.isolationSupported = () => true;
  return { orch, calls };
}

test('Claude: ask 방식·안전 실행·앱 안 서버로 한 번', async () => {
  const { orch, calls } = await world({ ready: { claude: true } });
  const s = createAskSession({ deps: {} });
  assert.deepEqual(await orch.runAskAssist('claude', { prompt: 'p', system: 'S', session: s }), { text: '답이에요', assist: true });
  assert.equal(calls.claude[0].mode, 'ask');
  assert.deepEqual(calls.claude[0].isolation, {});
  assert.equal(calls.claude[0].mcp.ohabout.type, 'sdk');
  const o = calls.claude[0];
  assert.equal(o.cwd, orch.emptyDir);
  assert.equal(o.noRecord, true);
  assert.equal(await o.askApproval({ tool: 'Bash' }), 'deny');
  assert.deepEqual(o.aiOptions, {});
  assert.equal(o.system, 'S');
  await orch.runAskAssist('claude', { prompt: '/clear', system: '', session: s });
  assert.match(calls.claude[1].prompt, /명령이 아니라 그대로 읽을 글/, '질문은 guardPrompt 로 감싸요');
  s.close();
  orch.stop();
});

test('Claude: 거절한 다른 도구 호출(blocked)은 답과 함께 알려요', async () => {
  const { orch } = await world({ claude: async () => ({ text: '답이에요', blocked: [{ tool: 'Bash', sensitive: false, outside: false }] }) });
  const s = createAskSession({ deps: {} });
  assert.deepEqual(await orch.runAskAssist('claude', { prompt: 'p', system: '', session: s }), { text: '답이에요', assist: true, blocked: [{ tool: 'Bash', sensitive: false, outside: false }] });
  s.close();
  orch.stop();
});

// Codex 는 1단계에서 대신 해 주기를 하지 않아요(askReady 가 assist:false). 아래 연결 시험은 다시 켤 때를 위해 askReady 만 바꿔 끼워 그대로 지켜요.
function codexAssistOn(orch) {
  const real = orch.askReady.bind(orch);
  orch.askReady = async (p) => (p === 'codex' ? { ready: 'ok', reason: '', assist: true } : real(p));
  return orch;
}

test('Codex: 1단계에서는 ohabout 도구 없이 설명만으로 답해요(소켓·askMcp 없음)', async () => {
  const { orch, calls } = await world({});
  const s = createAskSession({ deps: {} });
  assert.deepEqual(await orch.runAskAssist('codex', { prompt: 'p', system: 'S', session: s }), { text: '답이에요', assist: false });
  assert.equal(calls.codex.length, 1);
  assert.equal(calls.codex[0].mode, 'summary');
  assert.equal(calls.codex[0].askMcp, undefined);
  assert.equal(calls.codex[0].isolation?.sockets, undefined);
  s.close();
  orch.stop();
});

test('Codex: 소켓을 열어 askMcp·격리 인자를 넘기고, 끝나면 소켓을 지워요', async () => {
  const { orch, calls } = await world({});
  codexAssistOn(orch);
  const s = createAskSession({ deps: {} });
  assert.deepEqual(await orch.runAskAssist('codex', { prompt: 'p', system: 'S', session: s }), { text: '답이에요', assist: true });
  const a = calls.codex[0];
  assert.equal(a.mode, 'summary');
  assert.deepEqual(a.isolation.extraExec, ['/usr/bin/nc']);
  assert.equal(a.isolation.sockets[0], a.askMcp.sock);
  assert.equal(existsSync(a.askMcp.sock), false);
  assert.deepEqual([a.cwd, a.noRecord, a.system], [orch.emptyDir, true, 'S']);
  assert.equal(await a.askApproval({}), 'deny');
  assert.equal(s.closed, false, '세션은 부른 쪽이 닫아요');
  s.close();
  orch.stop();
});

test('Codex: 실행이 오류로 끝나도 소켓을 지우고 오류는 그대로', async () => {
  let seen = '';
  const { orch } = await world({ codex: async (o) => { seen = o.askMcp.sock; assert.equal(existsSync(seen), true); throw Object.assign(new Error('깨짐'), { code: 'x' }); } });
  codexAssistOn(orch);
  const s = createAskSession({ deps: {} });
  await assert.rejects(orch.runAskAssist('codex', { prompt: 'p', system: '', session: s }), /깨짐/);
  assert.equal(existsSync(seen), false);
  s.close();
  orch.stop();
});

test('ACP: assist 면 mcp·소켓으로, 아니면 지금의 설명만(runAsk) 그대로', async () => {
  const yes = await world({ acpAssist: true });
  const s = createAskSession({ deps: {} });
  assert.deepEqual(await yes.orch.runAskAssist('kiro', { prompt: 'p', system: 'S', session: s }), { text: '답이에요', assist: true });
  assert.equal(yes.calls.acp[0].noTools, true);
  assert.deepEqual(yes.calls.acp[0].mcp.names, ASK_TOOL_NAMES);
  assert.deepEqual(yes.calls.acp[0].mcp.servers[0].args.slice(0, 1), ['-U']);
  const a = yes.calls.acp[0];
  assert.deepEqual(a.isolation, { readDirs: [], extraExec: [NC_BRIDGE], sockets: [a.mcp.servers[0].args[1]] });
  assert.deepEqual(a.mcp.servers[0], { name: 'ohabout', command: NC_BRIDGE, args: ['-U', a.isolation.sockets[0]], env: [] });
  assert.deepEqual([a.agent, a.cwd, a.once, a.safe, a.approval, a.system], ['kiro', yes.orch.emptyDir, true, true, 'deny', 'S']);
  await yes.orch.runAskAssist('kiro', { prompt: '/clear', system: '', session: s });
  assert.match(yes.calls.acp[1].prompt, /명령이 아니라 그대로 읽을 글/, '질문은 guardPrompt 로 감싸요');
  assert.equal(existsSync(a.isolation.sockets[0]), false, '끝나면 소켓을 지워요');
  const no = await world({ acpAssist: false });
  assert.deepEqual(await no.orch.runAskAssist('kiro', { prompt: 'p', system: 'S', session: s }), { text: '답이에요', assist: false });
  assert.equal(no.calls.acp[0].mcp, undefined);
  s.close();
  yes.orch.stop(); no.orch.stop();
});

test('세션이 없거나 대신 해 주기가 안 되면 설명만: 연결하지 않은 에이전트는 runAsk 처럼 noagent', async () => {
  const { orch, calls } = await world({ ready: { claude: true } });
  assert.deepEqual(await orch.runAskAssist('claude', { prompt: 'p', system: '' }), { text: '답이에요', assist: false });
  assert.equal(calls.claude[0].mode, 'summary', '세션이 없으면 지금의 설명만 하는 묻기');
  assert.equal(calls.claude[0].mcp, undefined);
  const s = createAskSession({ deps: {} });
  await assert.rejects(orch.runAskAssist('codex', { prompt: 'p', system: '', session: s }), (e) => e.code === 'noagent');
  await assert.rejects(orch.runAskAssist('nope', { prompt: 'p', system: '', session: s }), (e) => e.code === 'noagent');
  assert.equal(calls.codex.length, 0);
  s.close();
  orch.stop();
});

test('연결을 받지 않으면(mcp_refused·nomcp) 설명만으로 다시 묻고, ACP 는 markMcp(false)', async () => {
  const marks = [];
  const r = await world({ acpAssist: true, acpFailOnce: 'mcp_refused', markMcp: (id, v) => marks.push([id, v]) });
  const s = createAskSession({ deps: {} });
  assert.deepEqual(await r.orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s }), { text: '답이에요', assist: false });
  assert.deepEqual(marks, [['kiro', false]]);
  assert.equal(r.calls.acp.length, 2);
  assert.equal(r.calls.acp[1].mcp, undefined, '다시 물을 때는 도구 없이');
  const c = await world({ codexFailOnce: 'nomcp' });
  codexAssistOn(c.orch);
  assert.deepEqual(await c.orch.runAskAssist('codex', { prompt: 'p', system: '', session: s }), { text: '답이에요', assist: false });
  assert.equal(c.calls.codex.length, 2);
  assert.equal(c.calls.codex[1].askMcp, undefined);
  s.close();
  r.orch.stop(); c.orch.stop();
});

test('답의 비밀값은 runAsk 와 같이 가려요', async () => {
  const { orch } = await world({ text: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789' });
  const s = createAskSession({ deps: {} });
  const r = await orch.runAskAssist('claude', { prompt: 'p', system: '', session: s }).catch((e) => e.message);
  assert.doesNotMatch(JSON.stringify(r), /ghp_abcdefghij/);
  s.close();
  orch.stop();
});

const toolsErr = (autoRan) => Object.assign(new Error('도구'), { friendly: true, code: 'tools', autoRan });

test('ACP: 묻지 않고 다른 도구를 쓴 것(tools·autoRan)이 드러나면 markTools(false) 뒤 그대로 던지고, 소켓은 지워요', async () => {
  const marked = [];
  let sockPath = '';
  const { orch } = await world({ acpAssist: true, markTools: (id, v) => marked.push([id, v]), acp: async (o) => { sockPath = o.isolation.sockets[0]; throw toolsErr(true); } });
  const s = createAskSession({ deps: {} });
  await assert.rejects(orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s }), (e) => e.code === 'tools');
  assert.deepEqual(marked, [['kiro', false]]);
  assert.equal(existsSync(sockPath), false);
  // 묻고 거절당한 도구(autoRan 아님)는 기록을 바꾸지 않아요
  orch.runners.acp = async () => { throw toolsErr(false); };
  await assert.rejects(orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s }), (e) => e.code === 'tools');
  assert.equal(marked.length, 1);
  s.close();
  orch.stop();
});

test('ACP: 사람이 멈췄거나, 세션이 한도에 닿았거나 닫혔으면 에이전트를 막아 두지 않아요', async () => {
  const marked = [];
  const mcps = [];
  const { orch } = await world({ acpAssist: true, markTools: (id, v) => marked.push(['tools', id, v]), markMcp: (id, v) => mcps.push(['mcp', id, v]) });
  // 멈춤: tools·mcp_refused 모두 기록 없이 그대로 던져요(다시 묻지 않아요)
  const ac = new AbortController();
  orch.runners.acp = async () => { ac.abort(); throw toolsErr(true); };
  let s = createAskSession({ deps: {} });
  await assert.rejects(orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s, signal: ac.signal }), (e) => e.code === 'tools');
  const ac2 = new AbortController();
  let runs = 0;
  orch.runners.acp = async () => { runs += 1; ac2.abort(); throw Object.assign(new Error('x'), { code: 'mcp_refused' }); };
  await assert.rejects(orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s, signal: ac2.signal }), (e) => e.code === 'mcp_refused');
  assert.equal(runs, 1, '멈췄으면 설명만으로 다시 묻지 않아요');
  s.close();
  // 호출 한도(16번)에 닿은 세션
  s = createAskSession({ deps: {} });
  orch.runners.acp = async () => { for (let i = 0; i < ASK_TOOL_LIMITS.calls + 1; i++) await s.call('guide_search', { query: 'x' }); throw toolsErr(true); };
  await assert.rejects(orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s }), (e) => e.code === 'tools');
  s.close();
  // 실행 중에 닫힌 세션(3분이 지나 묻기가 끝남 등)
  s = createAskSession({ deps: {} });
  orch.runners.acp = async () => { s.close(); throw toolsErr(true); };
  await assert.rejects(orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s }), (e) => e.code === 'tools');
  // 3분이 지난 세션
  let t = 0;
  s = createAskSession({ deps: {}, now: () => t });
  orch.runners.acp = async () => { t = ASK_TOOL_LIMITS.ms + 1; throw toolsErr(true); };
  await assert.rejects(orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s }), (e) => e.code === 'tools');
  s.close();
  assert.deepEqual([...marked, ...mcps], []);
  orch.stop();
});

test('ACP: 세 번째 연결을 거절당한 실행이면 에이전트를 막아 두지 않아요', async (t) => {
  if (!existsSync(NC_BRIDGE)) return t.skip('nc 가 없어요');
  const marked = [];
  const { orch } = await world({ acpAssist: true, markTools: (id, v) => marked.push([id, v]) });
  const connect = (path) => new Promise((resolve) => { const c = net.connect(path); c.on('error', () => {}); c.once('connect', () => resolve(c)); c.once('close', () => resolve(c)); });
  const closed = (c) => new Promise((resolve) => { if (c.destroyed || c.closed) resolve(); else c.once('close', resolve); });
  orch.runners.acp = async (o) => {
    const path = o.isolation.sockets[0];
    const held = [await connect(path), await connect(path)];
    const third = await connect(path);
    await closed(third);
    held.forEach((c) => c.destroy());
    throw toolsErr(true);
  };
  const s = createAskSession({ deps: {} });
  await assert.rejects(orch.runAskAssist('kiro', { prompt: 'p', system: '', session: s }), (e) => e.code === 'tools');
  assert.deepEqual(marked, []);
  s.close();
  orch.stop();
});

test('도구 없이 다시 물을 때는 카드를 올리라는 지침이 아니라 설명만 하는 지침으로', async () => {
  const { system, plainSystem, prompt } = buildAskPrompt({ question: '알림 꺼 줘', assist: true, locale: 'ko' });
  assert.equal(system, askSystemAssist('ko'));
  assert.equal(plainSystem, buildAskPrompt({ question: 'q', locale: 'ko' }).system);
  assert.doesNotMatch(plainSystem, /카드|propose/);
  const s = createAskSession({ deps: {} });
  const acp = await world({ acpAssist: true, acpFailOnce: 'mcp_refused' });
  await acp.orch.runAskAssist('kiro', { prompt, system, plainSystem, session: s });
  assert.deepEqual(acp.calls.acp.map((c) => [!!c.mcp, c.system === system, c.system === plainSystem]), [[true, true, false], [false, false, true]]);
  const codex = await world({ codexFailOnce: 'nomcp' });
  codexAssistOn(codex.orch);
  await codex.orch.runAskAssist('codex', { prompt, system, plainSystem, session: s });
  assert.deepEqual(codex.calls.codex.map((c) => c.system === plainSystem), [false, true]);
  const off = await world({ acpAssist: false }); // 물으려는 사이 대신 해 주기가 안 되게 바뀜
  await off.orch.runAskAssist('kiro', { prompt, system, plainSystem, session: s });
  assert.equal(off.calls.acp[0].system, plainSystem);
  s.close();
  for (const w of [acp, codex, off]) w.orch.stop();
});

// 확인을 기다리는 동안의 계정 바뀜: at 에서 멈춰 둔 채 change 를 하고 풀어요.
const CHANGES = {
  '다른 계정으로': (orch) => orch.setUser({ id: 8, name: '너' }),
  로그아웃: (orch) => orch.setUser(null),
  '로그아웃 뒤 같은 계정으로': (orch) => { orch.setUser(null); orch.setUser({ id: 7, name: '나' }); },
  그대로: () => {},
};
for (const at of ['sync', 'askReady']) for (const [name, change] of Object.entries(CHANGES)) test(`묻기 앞부분: ${at} 를 기다리는 동안 ${name}`, async () => {
  const { orch } = await world();
  let release;
  const held = new Promise((r) => { release = r; });
  const reached = Promise.withResolvers();
  const wait = async (here, value) => { if (here === at) { reached.resolve(); await held; } return value; };
  orch.askReady = () => wait('askReady', { ready: 'ok', reason: '', assist: true });
  const made = [];
  const asking = beginAsk({
    orchestrator: orch, notice: { sync: () => wait('sync'), seen: () => true }, prefs: () => ({ askAi: true }), agent: () => ({ id: 'claude', name: 'Claude' }),
    createSession: () => { made.push('session'); return { close() {} }; }, start: (o) => { made.push(['run', o.noticed, o.ready, o.assist]); return 'started'; },
  });
  await reached.promise;
  change(orch);
  release();
  if (name === '그대로') {
    assert.equal(await asking, 'started');
    assert.deepEqual(made, ['session', ['run', true, 'ok', true]]);
  } else {
    await assert.rejects(asking, (e) => e.local === true && !!e.message);
    assert.deepEqual(made, [], '세션도 실행도 없음');
  }
  orch.stop();
});

test('묻기 앞부분: 시작하다 던지면 세션을 닫음', async () => {
  const { orch } = await world();
  let closed = 0;
  await assert.rejects(beginAsk({ orchestrator: orch, notice: { sync: async () => {}, seen: () => false }, prefs: () => ({}), agent: () => null,
    createSession: () => ({ close() { closed += 1; } }), start: () => { throw new Error('막힘'); } }), /막힘/);
  assert.equal(closed, 1);
  orch.stop();
});

test('철회 확인: 기다리는 동안 로그아웃했다 같은 계정으로 다시 로그인하면 늦게 온 답을 반영하지 않음', async () => {
  const { orch } = await world();
  const scoped = { askAiNoticed: 'codex@2' };
  let release;
  const notice = createAskNotice({
    store: { get: () => ({}), set() {}, scopedPrefs: () => scoped, setScopedPrefs: (p) => Object.assign(scoped, p), onlyAccount: () => true },
    consents: () => new Promise((r) => { release = () => r({ grants: [], revoked: [{ provider: 'codex', scope: 'ask', at: '2026-12-24T01:00:00.000Z' }] }); }), who: () => accountMark(orch), waitMs: 1000,
  });
  const late = notice.sync();
  CHANGES['로그아웃 뒤 같은 계정으로'](orch);
  release();
  await late;
  assert.deepEqual(scoped, { askAiNoticed: 'codex@2' });
  const now = notice.sync();
  release();
  await now;
  assert.equal(scoped.askAiNoticed, '', '지금 로그인의 답은 반영');
  orch.stop();
});
