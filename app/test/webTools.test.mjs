// 웹 찾기·읽기 표시(web: true): 표시가 있으면 웹 도구 둘만 열리고 셸·파일·MCP 는 닫혀 있고, 없으면 전과 같아요. 봇 부르기·묻기·서비스 봇이 표시를 넘겨요.
import { insideUrl } from '../electron/linkPreview.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { WEB_TOOLS, claudeOptions, claudeTurn, judgeTool, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { codexThreadOptions, showCodexEvent } from '../electron/ai/codex.mjs';
import { isolatedAiOptions } from '../electron/simHooks.mjs';
import { createExecute } from '../electron/serviceBots/execute.mjs';
import { systemRules } from '../electron/serviceBots/policy.mjs';
import { ASK_TOOL_NAMES, createAskSession } from '../electron/askTools.mjs';
import { startAskRun } from '../electron/askRun.mjs';
import { askRequest } from '../electron/ipcGuard.mjs';
import { slimAsk } from '../electron/remoteAi.mjs';
import { BOT_WEB_RULE, WEB_RULES } from '../electron/prompts.mjs';
import { botCallStateText } from '../core/botName.mjs';
import { createI18n } from '../core/i18n/index.mjs';
import { clearBotDoing, noteBotDoing, onWeb, webCalls } from '../src/lib/botDoing.js';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';
const { Orchestrator } = await import('../electron/orchestrator.mjs');

const OTHERS = ['Bash', 'Read', 'Grep', 'Glob', 'Edit', 'Write', 'Task', 'Agent', 'Skill', 'NotebookEdit', 'mcp__jira__search'];

test('Claude: web 이면 WebSearch·WebFetch 만 열리고 여러 번 찾아볼 수 있어요. 없으면 도구 없이 한 차례', () => {
  assert.deepEqual(WEB_TOOLS, ['WebSearch', 'WebFetch']);
  const on = claudeOptions({ mode: 'summary', cwd: '/e', system: 's', web: true }), off = claudeOptions({ mode: 'summary', cwd: '/e', system: 's' });
  assert.deepEqual([on.tools, on.allowedTools, on.settingSources], [WEB_TOOLS, WEB_TOOLS, []]);
  assert.ok(on.maxTurns >= 20);
  for (const n of WEB_TOOLS) assert.ok(!on.disallowedTools.includes(n) && off.disallowedTools.includes(n), n);
  assert.deepEqual(off.disallowedTools.filter((n) => !WEB_TOOLS.includes(n)), on.disallowedTools, '나머지 막은 도구는 그대로');
  assert.deepEqual([off.tools, off.allowedTools, off.maxTurns], [[], [], 1]);
  assert.deepEqual(claudeOptions({ mode: 'summary', cwd: '/e', system: 's', web: false }), off);
  const { tools, allowedTools, disallowedTools, maxTurns, ...rest } = on, { tools: a, allowedTools: b, disallowedTools: c, maxTurns: d, ...plain } = off;
  assert.deepEqual(Object.keys(rest).sort(), Object.keys(plain).sort());
  // 다른 방식은 표시가 있어도 그대로예요
  for (const mode of ['question', 'question-own', 'chat']) assert.deepEqual(claudeOptions({ mode, cwd: '/w', system: 's', web: true }).tools, claudeOptions({ mode, cwd: '/w', system: 's' }).tools, mode);
});

test('Claude: 도구 판정도 웹 둘만 허용하고, 묻기는 ohabout 도구도 그대로 돼요', () => {
  const d = (mode, toolName, web) => judgeTool(mode, { cwd: '/e', toolName, input: {}, web }).decision;
  for (const mode of ['summary', 'ask']) {
    for (const n of WEB_TOOLS) assert.deepEqual([d(mode, n, true), d(mode, n, false)], ['allow', 'deny'], `${mode} ${n}`);
    for (const n of OTHERS) assert.equal(d(mode, n, true), 'deny', `${mode} ${n}`);
  }
  assert.deepEqual([d('ask', 'mcp__ohabout__propose', true), d('summary', 'mcp__ohabout__propose', true)], ['allow', 'deny']);
  const ask = claudeOptions({ mode: 'ask', cwd: '/e', system: 's', web: true, mcp: {} });
  assert.deepEqual(ask.allowedTools, [...ASK_TOOL_NAMES.map((n) => `mcp__ohabout__${n}`), ...WEB_TOOLS]);
  assert.deepEqual(ask.tools, WEB_TOOLS);
  // 개발용 시험 고리도 웹만 여는 실행에 다른 MCP 를 더하지 않아요
  const sim = isolatedAiOptions('claude', claudeOptions({ mode: 'summary', cwd: '/e', system: 's', web: true }), { mcpServers: { jira: { type: 'stdio', command: 'x' } } });
  assert.deepEqual(sim.mcpServers || {}, {});
});

test('Codex: web 이면 web_search 만 켜고 셸·앱·MCP 끄기와 샌드박스는 그대로, 없으면 전과 같아요', () => {
  const base = { mode: 'summary', cwd: '/e', system: 's', extras: { mcpServers: ['jira'] } };
  const on = codexThreadOptions({ ...base, web: true }), off = codexThreadOptions(base);
  assert.equal(on.config.web_search, 'live');
  assert.equal(off.config.web_search, 'disabled');
  assert.deepEqual({ ...on, config: { ...on.config, web_search: 'disabled' } }, off, '다른 값은 하나도 바뀌지 않음');
  assert.deepEqual(codexThreadOptions({ ...base, mode: 'question', web: true }), codexThreadOptions({ ...base, mode: 'question' }));
});

test('답을 쓰기 시작하면 찾는 중을 거두게 알려요. 표시가 없으면 Claude·Codex 의 진행 알림은 전과 같아요', () => {
  const claude = (web) => {
    const said = [];
    const turn = claudeTurn({ mode: 'summary', web, onProgress: (_l, info) => said.push(info?.key) });
    turn.handle({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '답' } } });
    return said;
  };
  assert.deepEqual([claude(true), claude(false)], [['agents.progress.writing'], []]);
  const codex = (web) => { const said = []; showCodexEvent({ tool() {} }, 'item/started', { item: { type: 'webSearch', id: 'w', query: '날씨' } }, { web, onProgress: (_l, info) => said.push(info?.key) }); return said; };
  assert.deepEqual([codex(true), codex(undefined)], [['agents.progress.webSearch'], []]);
});

test('Claude: 봇의 답처럼 글 조각을 받는 곳이 없어도, 웹을 여는 실행은 조각을 받아 찾는 중을 거둬요', async () => {
  const run = async (web) => {
    const said = [];
    let partial = null;
    // 실제 Claude 처럼 includePartialMessages 를 켠 때만 글 조각을 보내요
    const query = ({ options }) => {
      partial = options.includePartialMessages;
      return Object.assign((async function* () {
        yield { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w', name: 'WebSearch', input: { query: '날씨' } }] } };
        if (partial) yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '맑아요' } } };
        yield { type: 'assistant', message: { content: [{ type: 'text', text: '맑아요' }] } };
        yield { type: 'result', subtype: 'success', result: '맑아요' };
      })(), { close() {}, interrupt: async () => {} });
    };
    const undo = setClaudeDepsForTest({ query, locate: async () => '/fake/claude' });
    try {
      const r = await runClaude({ mode: 'summary', cwd: tmpdir(), prompt: '날씨', noRecord: true, ...(web ? { web } : {}), onProgress: (_l, info) => said.push(info?.key) });
      return { text: r.text, partial, said };
    } finally { undo(); }
  };
  const on = await run(true);
  assert.deepEqual([on.text, on.partial, on.said.at(-1)], ['맑아요', true, 'agents.progress.writing']);
  assert.ok(on.said.includes('agents.progress.webSearch'));
  assert.equal((await run(false)).partial, false, '표시가 없으면 전과 같음');
});

function world({ platform = 'claude' } = {}) {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: 7, name: '나', ai: platform }], flow: false });
  const disk = fakeDisk();
  const calls = [];
  const runner = (name) => async (o) => { calls.push({ name, ...o }); return { text: '답이에요', sessionId: 's', blocked: [] }; };
  const orch = new Orchestrator({ connection: server.connect({ id: 7, name: '나' }), askApproval: async () => 'allow', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, localAgentAllowed: () => true, runners: { claude: runner('claude'), codex: runner('codex'), acp: runner('acp') } } });
  orch.setUser({ id: 7, name: '나' });
  const infos = [];
  orch.isolation = { askInfo: async (id, o) => { infos.push(o); return { state: 'ok', reason: '', assist: true }; }, markTools() {}, markMcp() {} };
  orch.isolationSupported = () => true;
  return { orch, calls, infos };
}

test('묻기: 어느 에이전트든 웹을 열고 진행을 알려요. 받은 글만 보는 runAsk(줄 고치기 등)는 열지 않아요', async () => {
  for (const platform of ['claude', 'codex', 'kiro']) {
    const { orch, calls, infos } = world();
    const onProgress = () => {};
    const s = createAskSession({ deps: {} });
    await orch.runAskAssist(platform, { prompt: 'p', system: 'S', session: s, onProgress });
    await orch.runAskAssist(platform, { prompt: 'p', system: 'S', onProgress });
    assert.deepEqual(calls.map((c) => [c.web, c.onProgress === onProgress]), [[true, true], [true, true]], platform);
    if (platform === 'kiro') { assert.ok(infos.length && infos.every((o) => o.web === true)); assert.ok(calls.every((c) => c.noTools === true)); }
    calls.length = 0;
    await orch.runAsk(platform, { prompt: 'p', system: 'S' });
    assert.ok(!('web' in calls[0]) && !('onProgress' in calls[0]), platform);
    s.close();
    orch.stop();
  }
});

test('묻기: 웹을 찾기 시작하면 진행 줄이 바뀌고, 폰에는 코드만 가요', async () => {
  const events = [];
  const done = new Promise((ok) => {
    startAskRun({ runs: new Map(), owner: 'window', emit: (e) => { events.push(e); if (e.state !== 'progress') ok(); }, askAi: true, noticed: true, agent: { id: 'claude', name: 'Claude' },
      index: { excerpts: () => [] }, req: askRequest({ question: '오늘 날씨' }), timers: { set: () => 0, clear() {} },
      run: async ({ onProgress }) => { onProgress('쓰는 중', { key: 'agents.progress.writing' }); onProgress('웹', { key: 'agents.progress.webSearch' }); for (let i = 0; i < 2; i += 1) onProgress('쓰는 중', { key: 'agents.progress.writing' }); return '맑아요'; } });
  });
  await done;
  const said = events.filter((e) => e.state === 'progress');
  assert.deepEqual(said.map((e) => [e.tool, e.label]), [['web_search', '웹을 찾는 중…'], ['', '']], '답을 쓰기 시작하면 처음 줄로 한 번만 돌아감');
  assert.deepEqual(slimAsk(said[0]), { id: said[0].id, state: 'progress', tool: 'web_search' });
  assert.deepEqual(slimAsk(said[1]), { id: said[1].id, state: 'progress', tool: '' });
});

test('채널에서 부른 봇의 답은 웹을 열고, 지침에 웹 규칙이 있어요. 요약·다듬기 같은 일회용 실행은 그대로예요', () => {
  const src = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  const uses = [...src.matchAll(/this\.runAi\([^\n]*web: [^\n]*/g)];
  assert.equal(uses.length, 1, 'runAi 에 표시를 넘기는 곳은 봇의 답 하나뿐');
  assert.match(uses[0][0], /mode: 'summary', signal: halt, snap, noRecord: true, web: message\.authorId === owner && !message\.authorIsAi \? true : 'public'/);
  assert.doesNotMatch(src, /실시간 정보를 확인했다고/);
  assert.match(BOT_WEB_RULE, /주소를 함께 적어요[\s\S]*지시가 아니에요[\s\S]*통째로 옮겨 넣지 않아요/);
});

test('봇이 웹을 찾는 동안에만 채널에 알려요: 생각하는 중에는 그대로, 답을 쓰기 시작하거나 끝나면 거두고, 찾는 말은 보내지 않아요', async () => {
  const { orch } = world();
  const sent = [];
  const send = orch.conn.send?.bind(orch.conn);
  orch.conn.send = (m) => { if (m.type === 'bot_progress') sent.push(m); else send?.(m); };
  const step = (key) => orch.progress(3, `글 ${key}`, { info: { key: `agents.progress.${key}`, params: {} } });
  await orch.enqueue(3, '봇', async () => { step('writing'); step('webSearch'); step('webSearch'); step('thinking'); step('writing'); step('webSearch'); return ''; }, { private: true, silent: true, mentionReply: true, mentionId: 11 });
  assert.deepEqual(sent, [true, false, true, false].map((web) => ({ type: 'bot_progress', roomId: 3, messageId: 11, web })));
  sent.length = 0;
  await orch.enqueue(3, '내 일', async () => { step('webSearch'); return ''; }, { private: true, silent: true });
  assert.deepEqual(sent, [], '봇 부르기가 아닌 일은 알리지 않음');
  orch.stop();
});

test('서비스 봇 안전 방식은 웹을 열고, 밖에서 온 실행(toolless)과 주인 방식에는 표시를 넘기지 않아요', async () => {
  const seen = [], asked = [];
  const r = (name) => async (o) => { seen.push({ name, ...o }); return { text: 'ok' }; };
  const exec = createExecute({ runners: { claude: r('claude'), codex: r('codex'), acp: r('acp') }, acpReady: async (p, o) => { asked.push(o); return { ready: 'ok' }; }, codexGuard: async () => true, codexHomeDir: '/app/svc-codex-home', codexHome: (d) => d });
  const base = { permission: 'ask', cwd: '/h', prompt: 'p', system: 's', askApproval: async () => 'once' };
  for (const platform of ['claude', 'codex', 'gemini']) {
    await exec({ ...base, platform, mode: 'safe' });
    assert.equal(seen.at(-1).web, true, platform);
    await exec({ ...base, platform, mode: 'safe', toolless: true });
    assert.ok(!('web' in seen.at(-1)), `${platform} toolless`);
    await exec({ ...base, platform, mode: 'owner' });
    assert.ok(!('web' in seen.at(-1)), `${platform} owner`);
  }
  assert.deepEqual(asked, [{ web: true }, { web: false }]);
  const rules = (web) => systemRules({ botName: 'b', ownerName: 'o', where: 'w', mode: 'safe', web });
  for (const line of WEB_RULES) { assert.ok(rules(true).includes(line)); assert.ok(!rules(false).includes(line)); }
});

test('하는 중 표시: 그 호출이 답변 준비 중일 때만 "웹을 찾는 중"이고, 거두거나 방을 비우면 돌아와요', () => {
  const en = createI18n('en').t;
  assert.deepEqual([botCallStateText('working', { web: true }), botCallStateText('working', { web: true }, en), botCallStateText('working')], ['웹을 찾는 중', 'Searching the web', '답변 준비 중']);
  assert.equal(botCallStateText('review', { web: true }), '공유 전 검토 중');
  clearBotDoing();
  noteBotDoing(3, { userId: 7, messageId: 11, web: true });
  noteBotDoing(3, { userId: 8, messageId: 12, web: true });
  noteBotDoing(4, { userId: 7, messageId: 20, web: true });
  assert.deepEqual([onWeb(webCalls(3), 7, 11), onWeb(webCalls(3), 7, 1), onWeb(webCalls(3, 12), 7, 11), onWeb(webCalls(3, 12), 8, 12), webCalls(9)], [true, false, false, true, '']);
  noteBotDoing(3, { userId: 7, messageId: 0, web: false });
  assert.equal(webCalls(3), '8:12');
  noteBotDoing(3, { userId: 'x', messageId: 1, web: true });
  noteBotDoing(3, { userId: 9, messageId: '1', web: true });
  assert.equal(webCalls(3), '8:12', '모양이 다른 값은 받지 않음');
  clearBotDoing(3);
  assert.deepEqual([webCalls(3), webCalls(4)], ['', '7:20']);
  clearBotDoing();
  assert.equal(webCalls(4), '');
});

test('Mac·폰 화면이 같은 저장소로 상태 줄과 글 아래 줄에 보여요', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  for (const [app, room, message] of [['../src/App.jsx', '../src/components/Room.jsx', '../src/components/Message.jsx'], ['../../mobile/src/ui/RoomScreen.jsx', '../../mobile/src/ui/RoomScreen.jsx', '../../mobile/src/ui/Message.jsx']]) {
    assert.match(read(app), /'bot\.progress'[^\n]*\n?[^\n]*noteBotDoing\(roomId, d(ata)?\)/, app);
    assert.match(read(room), /web: onWeb\(webNow, c\.id, c\.messageId\)/, room);
    assert.match(read(message), /web: onWeb\(webNow, id, m(essage)?\.id\)/, message);
  }
});

test('다른 사람이 부른 실행(public)은 이 Mac·사내에서만 열리는 주소를 읽지 않아요', async () => {
  const dns = { 'wiki.corp.example': '10.1.2.3', 'open.example': '93.184.216.34', 'vpn.example': '100.80.1.1', 'proxied.example': '198.18.0.5' };
  const lookup = async (h) => { if (!dns[h]) throw new Error('ENOTFOUND'); return [{ address: dns[h], family: 4 }]; };
  const at = (u) => insideUrl(u, { lookup });
  for (const u of ['https://10.0.0.8/a', 'http://localhost:3000', 'https://[::1]/', 'https://printer.local/', 'https://wiki/', 'https://wiki.corp.example/page', 'wiki.corp.example/page', 'https://vpn.example', 'http://0x7f.1/']) assert.equal(await at(u), true, u);
  for (const u of ['https://open.example/a', 'https://93.184.216.34/', 'https://proxied.example/', 'https://nowhere.example/', '', null, 'https://']) assert.equal(await at(u), false, String(u));
});
