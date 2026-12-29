// 구성원 줄의 agent 칸('on'|'off')을 작업 공간 플랫폼·작업 공간 기본 플랫폼이 바뀔 때 다시 보내요(agent-bot-split 후속 1·5).
// saveMine 만 보내면 설정·작업 공간 머리줄에서 플랫폼을 바꾼 뒤에도 서버가 옛 값을 들고 있어, 흐름 참여 판정(서버 agentOn)이 틀려요.
// 다시 보낼 때는 같은 join 길로, 서버의 지금 역할·봇 플랫폼을 그대로 실어요(역할이 지워지지 않게, "정했음" 표시도 올리지 않게 chosen:false).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const ME = { id: 1, name: 'Test Me', email: 'me@example.com', features: { agentFlag: true } };
const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();

function harness({ bot = 'none', role = 'Backend', agent, prefs = {} } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-agentflag-')));
  const folder = join(base, 'ref');
  mkdirSync(folder);
  g(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'a\n');
  g(folder, 'add', '.');
  g(folder, 'commit', '-qm', 'i');
  const members = [{ userId: ME.id, name: ME.name, role, ai: bot, ...(agent ? { agent } : {}) }];
  const server = new FakeServer({ stages: [{ id: 's', label: 'Dev' }], members, flow: true, title: 'Login' });
  const disk = fakeDisk({ folder, prefs: { aiAutoAnswer: true, ...prefs } });
  const workspaces = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => ME.id });
  const runner = () => async () => ({ text: 'ok', parts: [], refs: [] });
  const orch = new Orchestrator({
    connection: server.connect(ME), deviceId: 'dev-1', liveDelay: 5, flowDelay: 1,
    deps: { codexOwn: async () => '', store: disk.store, logs: disk.logs, workspaces, claudeUserMode: () => '', ownAccess: { codex: async () => ({}) }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} }, runners: { claude: runner(), codex: runner(), acp: runner() } },
  });
  orch.on('error', () => {});
  orch.setUser(ME);
  orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true, login: 'local' }])));
  orch.localAgentAllowed = () => true;
  if (bot !== 'none') orch.roomAi.set(1, bot);
  orch.joinedRooms = new Set([1]);
  // 가짜 서버에 없는 두 길만 여기서 받아요: 가벼운 스냅숏(?limit=1)과 join(받은 본문을 적고 내 구성원 줄을 바꿈).
  const joins = [];
  const api = orch.conn.api.bind(orch.conn);
  orch.conn.api = async (method, path, body) => {
    if (method === 'POST' && path === '/api/rooms/1/join') {
      joins.push(structuredClone(body));
      const me = server.member(ME.id);
      Object.assign(me, { role: body.role, ai: body.ai, ...(body.agent ? { agent: body.agent } : {}) });
      return { me, members: server.members };
    }
    return api(method, path.replace(/\?limit=1$/, ''), body);
  };
  const locals = [];
  orch.on('local', (id) => locals.push(id));
  return { orch, server, disk, joins, locals, workspaces, done: () => { orch.stop(); rmSync(base, { recursive: true, force: true }); } };
}

test("workspace platform none -> codex with the bot off sends agent 'on' with the same role and bot", async () => {
  const h = harness({ bot: 'none', role: 'Backend', agent: 'off' });
  try {
    await h.orch.openWorkspace(1);
    assert.equal(h.orch.agentAi(1), null, 'no agent before the switch');
    const r = await h.orch.wsSetPlatform(1, 'codex');
    assert.equal(r.changed, true);
    await until(() => h.joins.length === 1, 'join with the agent flag');
    assert.deepEqual(h.joins[0], { role: 'Backend', ai: 'none', agent: 'on', chosen: false });
    assert.equal(h.server.member(ME.id).role, 'Backend', 'role kept');
  } finally { h.done(); }
});

test('the flag is not resent when the server already has the same value', async () => {
  const h = harness({ bot: 'claude', role: 'QA', agent: 'on' });
  try {
    await h.orch.openWorkspace(1);
    await h.orch.wsSetPlatform(1, 'codex');
    await h.orch.syncAgentFlag([1]);
    assert.deepEqual(h.joins, [], 'agent was on and stays on');
  } finally { h.done(); }
});

test("default platform none -> codex resends agent 'on' for joined rooms and refreshes the room state", async () => {
  const h = harness({ bot: 'none', role: 'Design', agent: 'off' });
  try {
    assert.equal(h.orch.agentAi(1), null);
    h.disk.store.set('prefs', { ...(h.disk.store.get('prefs') || {}), defaultAi: 'codex' });
    await h.orch.defaultAgentChanged();
    assert.deepEqual(h.joins, [{ role: 'Design', ai: 'none', agent: 'on', chosen: false }]);
    assert.ok(h.locals.includes(1), 'room state (local.agentAi) is sent again');
  } finally { h.done(); }
});

test("default platform codex -> none with the bot off turns the agent flag off", async () => {
  const h = harness({ bot: 'none', role: '', agent: 'on', prefs: { defaultAi: 'codex' } });
  try {
    h.disk.store.set('prefs', { ...(h.disk.store.get('prefs') || {}), defaultAi: 'none' });
    await h.orch.defaultAgentChanged();
    assert.deepEqual(h.joins, [{ role: '', ai: 'none', agent: 'off', chosen: false }]);
  } finally { h.done(); }
});

test('opening a work area with a platform picked on the spot refreshes the room state and turns the agent flag on (MR-18)', async () => {
  const h = harness({ bot: 'none', role: 'Backend', agent: 'off' });
  try {
    assert.equal(h.orch.agentAi(1), null);
    await h.orch.openChannelWorkspace(1, { openingPlatform: 'claude' });
    assert.equal(h.orch.agentAi(1), 'claude');
    assert.deepEqual(h.locals, [1], 'the open screen reads local.agentAi again');
    assert.deepEqual(h.joins, [{ role: 'Backend', ai: 'none', agent: 'on', chosen: false }]);
  } finally { h.done(); }
});

test('main wires the default and the workspace platform changes to the resend', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(src, /'defaultAi' in personal[^\n]*orchestrator\.defaultAgentChanged\(\)/, 'prefs:set resends after a default change');
  assert.match(src, /if \(picked\) \{ void orchestrator\.defaultAgentChanged\(\)/, 'the first connected agent becomes the default: rooms follow at once (MR-06)');
  assert.match(src, /if \(personal\.defaultAi === id\) void orchestrator\.defaultAgentChanged\(\)/, 'disconnecting the default agent too');
  // 작업 공간은 기본 플랫폼을 따라요. 기본 플랫폼은 계정별 개인 설정(store.setScopedPrefs)이라 공통 prefs 로는 orchestrator 에 닿지 않아요.
  assert.match(src, /orchestrator\.workspaceDefault = \(\) => prefsNow\(\)\.defaultAi;/);
});

test('the personal default (main workspaceDefault) decides the agent, not the shared prefs', () => {
  const h = harness({ bot: 'none' });
  try {
    assert.equal(h.orch.agentAi(1), null);
    h.orch.workspaceDefault = () => 'codex';
    assert.equal(h.orch.agentAi(1), 'codex');
    h.orch.workspaceDefault = () => '';
    h.disk.store.set('prefs', { ...(h.disk.store.get('prefs') || {}), defaultAi: 'claude' });
    assert.equal(h.orch.agentAi(1), null, 'the hook wins over the shared prefs');
  } finally { h.done(); }
});

test("closing the workspace falls back to the default and the bot, and the flag follows (codex -> none: 'off')", async () => {
  const h = harness({ bot: 'none', role: 'Ops', agent: 'on' });
  try {
    await h.orch.openWorkspace(1);
    await h.orch.wsSetPlatform(1, 'codex');
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(h.joins, [], 'already on');
    const r = await h.orch.closeWorkspace(1, { confirm: async () => true });
    assert.equal(r.closed, true);
    await until(() => h.joins.length === 1, 'join after close');
    assert.deepEqual(h.joins[0], { role: 'Ops', ai: 'none', agent: 'off', chosen: false });
  } finally { h.done(); }
});

test("room sync: an old member row (no agent) with the bot off but a default work area platform sends agent 'on' once, role kept", async () => {
  const h = harness({ bot: 'none', role: 'Backend', prefs: { defaultAi: 'codex' } });
  try {
    await h.orch.syncOnce();
    await until(() => h.joins.length === 1, 'join with the agent flag');
    assert.deepEqual(h.joins[0], { role: 'Backend', ai: 'none', agent: 'on', chosen: false });
    await h.orch.syncOnce();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.joins.length, 1, 'the server now has the same value: not sent again');
  } finally { h.done(); }
});

test('room sync: no join when the server row (or the old rule for a missing one) already matches', async () => {
  const same = harness({ bot: 'claude', role: 'QA' }); // no agent column: the old rule says on, and the bot is on
  try {
    await same.orch.syncOnce();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(same.joins, []);
  } finally { same.done(); }
  const off = harness({ bot: 'none', role: 'QA' }); // old rule off, no agent platform: off
  try {
    await off.orch.syncOnce();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(off.joins, []);
  } finally { off.done(); }
});

test('room sync: a server without the agent rule gets no agent join', async () => {
  const h = harness({ bot: 'none', role: 'Backend', prefs: { defaultAi: 'codex' } });
  try {
    h.orch.setUser({ ...ME, features: {} });
    await h.orch.syncOnce();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(h.joins, []);
  } finally { h.done(); }
});
