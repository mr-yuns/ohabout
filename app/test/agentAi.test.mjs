// 작업 공간 에이전트 플랫폼(agentAi)과 봇 전용 모델 칸(botOptions)을 봇 플랫폼과 따로 두는 규칙(R2·R5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { roomOptionsOf, roomOptionsPatch } from '../electron/aiOptions.mjs';
import { aiOptionScope, cleanPrefs } from '../electron/ipcGuard.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const ME = { id: 1, name: 'Test Me', email: 'me@example.com', features: { agentFlag: true } };

function harness({ bot = 'claude', fallback = 'kiro', prefs = {}, record = '', me = ME } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-agentai-')));
  const members = [{ userId: ME.id, name: ME.name, ai: bot }];
  const server = new FakeServer({ stages: [{ id: 's', label: 'Dev' }], members, flow: false, title: 'Login' });
  const disk = fakeDisk({ folder: base, prefs: { aiAutoAnswer: true, ...prefs } });
  const workspaces = new Workspaces({ root: () => join(base, 'ws'), server: () => 'http://test.local', userId: () => ME.id });
  if (record) workspaces.get = (roomId) => (roomId === 1 ? { platform: record, folder: base, cwd: base } : null);
  const orch = new Orchestrator({ connection: server.connect(ME), deviceId: 'dev-1', deps: { store: disk.store, logs: disk.logs, workspaces } });
  orch.on('error', () => {});
  orch.setUser(me);
  orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true, login: 'local' }])));
  if (bot !== 'none') orch.roomAi.set(1, bot);
  return { orch, disk, done: () => { orch.stop(); rmSync(base, { recursive: true, force: true }); }, fallback };
}

test('agentAi: workspace record platform wins', () => {
  const h = harness({ bot: 'claude', record: 'codex', prefs: { defaultWorkspaceAi: 'kiro' } });
  try { assert.equal(h.orch.agentAi(1), 'codex'); } finally { h.done(); }
});

test('agentAi: no workspace uses defaultWorkspaceAi', () => {
  const h = harness({ bot: 'claude', prefs: { defaultWorkspaceAi: 'kiro' } });
  try { assert.equal(h.orch.agentAi(1), 'kiro'); assert.equal(h.orch.workspaceAi(1), 'kiro'); } finally { h.done(); }
});

test("agentAi: falls back to the bot, never 'none'", () => {
  const h = harness({ bot: 'claude' });
  try { assert.equal(h.orch.agentAi(1), 'claude'); } finally { h.done(); }
  const n = harness({ bot: 'none' });
  try { assert.equal(n.orch.agentAi(1), null); } finally { n.done(); }
});

test('openWorkspace: a new record takes agentAi, not the bot', async () => {
  const h = harness({ bot: 'claude', prefs: { defaultWorkspaceAi: 'codex' } });
  try {
    const opened = [];
    h.orch.workspaces.open = async (roomId, o) => { opened.push(o); return { platform: o.platform, mode: 'direct', folder: o.folder, cwd: o.folder }; };
    h.orch.workspaces.isBusy = () => false;
    h.orch.workspaces.has = () => false;
    await h.orch.openWorkspace(1);
    assert.equal(opened[0].platform, 'codex');
  } finally { h.done(); }
});

test('bot options live apart from the room aiOptions', () => {
  const rooms = { 1: { aiOptions: { claude: { model: 'room' } } } };
  const scope = aiOptionScope('claude', { roomId: 1, use: 'bot' }, { get: () => null }, new Set([1]));
  assert.deepEqual(scope, { roomId: 1, use: 'bot' });
  assert.deepEqual(aiOptionScope('claude', { roomId: 1 }, { get: () => null }, new Set([1])), { roomId: 1 });
  const patch = roomOptionsPatch(rooms[1], 'claude', { model: 'x' }, 'bot');
  rooms[1] = { ...rooms[1], ...patch };
  assert.equal(rooms[1].botOptions.claude.model, 'x');
  assert.equal(rooms[1].aiOptions.claude.model, 'room');
  assert.equal(roomOptionsOf(rooms[1], 'claude', 'bot').model, 'x');
  assert.equal(roomOptionsOf(rooms[1], 'claude').model, 'room');
  assert.equal(roomOptionsOf(rooms[1], 'codex', 'bot'), undefined);
});

test('botOptions: falls back to the global options when the room has none', () => {
  const h = harness({ bot: 'claude', prefs: { models: { claude: 'g' } } });
  try {
    assert.equal(h.orch.botOptions(1, 'claude').model, 'g');
    h.disk.store.setRoom(1, { botOptions: { claude: { model: 'b' } } });
    assert.equal(h.orch.botOptions(1, 'claude').model, 'b');
  } finally { h.done(); }
});

test('cleanPrefs: defaultWorkspaceAi takes a chat platform or empty', () => {
  assert.equal(cleanPrefs({ defaultWorkspaceAi: 'codex' }).defaultWorkspaceAi, 'codex');
  assert.equal(cleanPrefs({ defaultWorkspaceAi: '' }).defaultWorkspaceAi, '');
  assert.equal('defaultWorkspaceAi' in cleanPrefs({ defaultWorkspaceAi: 'nope' }), false);
});

test('agentAi: a server without the agent rule (no features.agentFlag) keeps the old rule: bot off → no agent', () => {
  const old = { ...ME, features: { flowStart: true } };
  const off = harness({ bot: 'none', prefs: { defaultWorkspaceAi: 'codex' }, me: old });
  try { assert.equal(off.orch.agentAi(1), null, 'bot off on an old server: not taking part'); } finally { off.done(); }
  const on = harness({ bot: 'claude', prefs: { defaultWorkspaceAi: 'codex' }, me: old });
  try { assert.equal(on.orch.agentAi(1), 'codex', 'bot on: the agent platform as before'); } finally { on.done(); }
  const now = harness({ bot: 'none', prefs: { defaultWorkspaceAi: 'codex' } });
  try { assert.equal(now.orch.agentAi(1), 'codex', 'a server with the agent rule: bot off still takes part'); } finally { now.done(); }
});
