// 에이전트 진행 표시 PR 5(설계 agent-visibility): Claude 밖의 플랫폼. 실제 CLI 는 부르지 않습니다.
//   Codex — 백그라운드 터미널(thread/backgroundTerminals/list, 실험 API)을 작업판 칸으로, 도는 동안 다시 읽고, 사라지면 끝남, 못 읽으면(null) 그대로.
//           차례가 한도로 끝나면 codexErrorInfo 로 한도를 알아보고 받아 둔 계정 한도의 시각으로 이어 가기를 겁니다(agentTaskBoard.test 에서 판정, 여기서는 줄 세움까지).
//   ACP   — 표준에 하위 에이전트·백그라운드 작업·한도가 없어(RFD 초안) 작업판은 비고, 소식 없음은 진행 조각을 받은 때(heardAt)로만 셉니다. 한도 글은 시각을 모르는 "unknown".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { ownError } from '../electron/ai/ownError.mjs';
import { quietFor, QUIET_MS } from '../src/lib/aiTasks.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { AgentChats } from '../electron/agentChats.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

function start({ runner, acp = null, terminals = async () => [] }) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-tray-'));
  const work = join(home, 'work', 'shop');
  mkdirSync(work, { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'codex' }], flow: false, title: '주문' });
  const disk = fakeDisk({});
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: {
      store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner, ...(acp ? { acp } : {}) }, codexApi: { terminals },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [] }, home, confirm: async () => ({ ok: true }) },
    },
  });
  orch.on('error', () => {});
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, solo: orch.solo, work, store };
}

test('Codex: 차례가 남긴 백그라운드 터미널이 작업판에 생기고, 사라지면 끝남으로, 못 읽으면(실험 API 없음) 건드리지 않음', async () => {
  let list = [{ id: 'p1', kind: 'shell', title: 'npm run dev', note: 'shop' }];
  const t = start({ runner: async (args) => { args.onSession('T1'); return { text: '띄웠어요', threadId: 'T1', sessionId: 'T1', parts: [], blocked: [] }; }, terminals: async (tid) => (tid === 'T1' ? list : []) });
  const key = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(key), '개발 서버 띄워 줘');
  await until(() => (t.orch.live.extra(key).tasks || []).length === 1);
  const row = t.orch.live.extra(key).tasks[0];
  assert.deepEqual([row.id, row.kind, row.title, row.summary, row.state], ['p1', 'terminal', 'npm run dev', 'shop', 'running']);
  list = [];
  await t.orch.terminals(key);
  assert.deepEqual(t.orch.live.extra(key).tasks.map((x) => [x.id, x.state]), [['p1', 'done']]);
  t.orch.terminalBoard(key, null);
  assert.equal(t.orch.live.extra(key).tasks.length, 1, '못 읽으면 그대로');
  t.orch.terminalBoard(key, [], Date.now() + 60e3);
  assert.equal(t.orch.live.extra(key).tasks, undefined, '끝난 줄은 30초 뒤 지움');
  t.orch.stop();
});

test('Codex: codexErrorInfo 한도 실패는 한도 기다림이 됨(받아 둔 시각)', async () => {
  const resetAt = Date.now() + 2 * 3600e3;
  const t = start({ runner: async () => { throw Object.assign(ownError('Codex couldn’t finish (failed).'), { code: 'codex_turn', providerMessage: 'Something went wrong', codexErrorInfo: 'usageLimitExceeded', limit: { resetAt, kind: 'usage' } }); } });
  const key = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(key), '하나');
  await until(() => t.orch.limitWait.view(key)?.state === 'scheduled');
  const v = t.orch.limitWait.view(key);
  assert.deepEqual([v.platform, v.kind, v.resetAt], ['codex', 'usage', resetAt]);
  t.orch.stop();
});

test('ACP(가짜 ACP 에이전트 고정 자료): 작업판은 비고(표준에 없음), 진행 조각은 오며, 한도 글은 시각을 모르는 기다림', async (tt) => {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-tray-acp-'));
  const work = join(home, 'work', 'shop');
  mkdirSync(join(work, 'src'), { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '시험' });
  const disk = fakeDisk({ room: {} });
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const pool = new AcpPool({ spawnAgent: (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, stdio: ['pipe', 'pipe', 'pipe'] }) });
  tt.after(() => pool.closeAll());
  let fail = false;
  const changes = [];
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: async () => 'once', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: {
      store: disk.store, logs: disk.logs,
      runners: { acp: (o) => { if (fail) throw Object.assign(new Error('Rate limit exceeded. Please try again later.'), { rpcCode: -32000 }); /* ACP JSON-RPC 오류(acp.mjs 와 같은 모양) */ return pool.run(o); }, acpClose: (k) => pool.close(k), acpList: (o) => pool.listSessions({ ...o, cwd: work }), acpRead: (o) => pool.readSession(o) },
      solo: { store, api: { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => [] }, chats: new AgentChats(join(home, 'agent-chats')), home, confirm: async () => ({ ok: true }), roomTitle: () => '' },
    },
  });
  orch.on('error', () => {});
  orch.on('live', (k, p) => { if (p?.changes) changes.push(p.changes.length); });
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, cursor: { available: true, login: 'local', connected: true } });
  const key = await orch.solo.create('cursor', work);
  await orch.solo.chat(await orch.solo.prepare(key), '로그인 버그 고쳐 줘');
  assert.ok(changes.length > 0, '진행 조각이 와서 화면의 마지막 소식(heardAt)이 갱신됨');
  assert.equal(orch.live.extra(key).tasks, undefined, 'ACP 는 작업판이 없음(하위 에이전트·백그라운드 작업이 표준에 없음)');
  fail = true;
  await orch.solo.chat(await orch.solo.prepare(key), '다시');
  await until(() => !!orch.limitWait.view(key));
  assert.deepEqual([orch.limitWait.view(key).state, orch.limitWait.view(key).platform], ['unknown', 'cursor'], '시각을 모르면 [다시 시도]만');
  orch.stop();
});

test('소식 없음 판단은 플랫폼과 상관없이 마지막으로 받은 때만 봄', () => {
  const now = 10_000_000;
  assert.equal(quietFor({ working: true, lastAt: now - QUIET_MS - 1, now }), QUIET_MS + 1);
  assert.equal(quietFor({ working: true, lastAt: now - 1000, now }), 0);
});
