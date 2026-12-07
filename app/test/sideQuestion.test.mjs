// 곁 질문(#10, Claude /btw·Codex /side): 실행 옵션(기록을 남기지 않는 갈래, 도구 없음), 조정부(일하는 중에도, 기록에 넣지 않음, 닫으면 멈춤), 명령·화면 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { claudeSideOptions, SIDE_SYSTEM } from '../electron/ai/claude.mjs';
import { codexSideFork } from '../electron/ai/codex.mjs';
import { appSlashItems, findAppCommand } from '../electron/aiCommands.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

test('Claude 곁 질문 옵션: 그 세션을 이어 읽되 새 번호로 갈라지고 기록을 남기지 않으며 도구 없이 한 번만', () => {
  const o = claudeSideOptions({ cwd: '/w', sessionId: 's1', model: 'opus', bin: '/bin/claude', env: {} });
  assert.equal(o.resume, 's1');
  assert.equal(o.forkSession, true);
  assert.equal(o.persistSession, false);
  assert.deepEqual(o.tools, []);
  assert.deepEqual(o.mcpServers, {});
  assert.equal(o.strictMcpConfig, true);
  assert.equal(o.maxTurns, 1);
  assert.equal(o.permissionMode, 'default');
  assert.equal(o.model, 'opus');
  assert.equal(o.systemPrompt.append, SIDE_SYSTEM);
  // 아직 보내지 않은 대화: 이을 세션 없이 한 번
  const fresh = claudeSideOptions({ cwd: '/w', bin: '/bin/claude', env: {} });
  assert.equal(fresh.resume, undefined);
  assert.equal(fresh.forkSession, undefined);
  assert.equal(fresh.persistSession, false);
});

test('Codex 곁 질문 갈래: 기록을 남기지 않는 갈래(ephemeral), 읽기 전용·묻지 않음', () => {
  assert.deepEqual(codexSideFork('t1', { model: 'gpt' }), { threadId: 't1', ephemeral: true, excludeTurns: true, approvalPolicy: 'never', sandbox: 'read-only', developerInstructions: codexSideFork('t1').developerInstructions, model: 'gpt' });
});

test('명령: Claude /btw, Codex /side(다른 이름 btw), 인자는 질문', () => {
  assert.equal(findAppCommand(appSlashItems('claude'), 'btw')?.act, 'side');
  assert.equal(findAppCommand(appSlashItems('codex'), 'side')?.act, 'side');
  assert.equal(findAppCommand(appSlashItems('codex'), 'btw')?.act, 'side');
});

function startOrch(runners) {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({});
  const logs = [];
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} } } });
  orch.on('log', (roomId, e) => logs.push(e));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, logs, disk };
}

test('조정부: 본 작업이 도는 중에도 곁 질문을 하고, 답은 돌려주기만(기록에 넣지 않음)', async () => {
  let release;
  const seen = [];
  const { orch, logs, disk } = startOrch({
    claude: () => new Promise((r) => { release = () => r({ text: '본 답', sessionId: 's1', parts: [] }); }),
    claudeSide: async (a) => { seen.push(a); return { text: '곁 답' }; },
  });
  orch.chat(1, '긴 일을 해 줘');
  await until(() => typeof release === 'function');
  const before = logs.length;
  const r = await orch.side(1, '지금 어디까지 했어?', async () => ({ ai: 'claude', cwd: disk.store.room(1).folder, sessionId: 's1' }));
  assert.deepEqual(r, { text: '곁 답', context: true });
  assert.equal(seen[0].sessionId, 's1');
  assert.equal(seen[0].question, '지금 어디까지 했어?');
  assert.equal(logs.length, before); // 기록에 남지 않음
  assert.ok(orch.running.has(1)); // 본 작업은 그대로
  release();
  await until(() => !orch.running.has(1));
});

test('조정부: 곁 질문 칸을 닫으면 도는 곁 질문을 멈추고, Codex 는 스레드 번호로 묻는다', async () => {
  const codexSeen = [];
  const { orch, disk } = startOrch({
    claudeSide: ({ signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('멈췄어요.')))),
    codexSide: async (a) => { codexSeen.push(a); return { text: 'Codex 곁 답' }; },
  });
  const cwd = disk.store.room(1).folder;
  const p = orch.side(1, '질문', async () => ({ ai: 'claude', cwd, sessionId: '' }));
  await until(() => orch.sides.get(1)?.size === 1);
  orch.stopSide(1);
  await assert.rejects(p, (e) => e.code === 'cancelled');
  assert.equal((await orch.side(1, '질문', async () => ({ ai: 'codex', cwd, sessionId: 't9' }))).text, 'Codex 곁 답');
  assert.equal(codexSeen[0].threadId, 't9');
  await assert.rejects(orch.side(1, '  ', async () => ({})), /물어볼 내용/);
});

test('화면·IPC 연결: 곁 질문 칸, 채널·홈 통로', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /function SidePanel\(/);
  assert.match(chat, /if \(item\.act === 'side'\)/);
  assert.match(chat, /api\.sideStop\?\.\(\)/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  for (const ch of ['ai:side', 'ai:sideStop', 'solo:side', 'solo:sideStop']) assert.ok(main.includes(`handle('${ch}'`), ch);
});
