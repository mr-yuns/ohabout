// 흐름의 생각하는 일(기준 문서·방향 줄 고치기·할 일 제안·다시 검토·받은 질문 조사)은 작업 공간 에이전트의 플랫폼·모델·작업 폴더로 돌고,
// 봇의 일(봇 호출·요약)은 봇 플랫폼·봇 모델 칸에 남는지(작업 공간 에이전트와 채널 봇 나누기 Task 3, R1·R2·R5).
// 실제 조정부(Orchestrator)·흐름 실행부에 가짜 방 서버와 가짜 AI 를 꽂아 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BRIEF, FakeServer, fakeDisk, isBrief, settle, startApp, until } from './support/flowHarness.mjs';
import { t as tr } from '../core/i18n/index.mjs';
import { roomKind } from '../core/roomTerms.mjs';
import { saveMine } from '../src/lib/roomAi.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const json = (value) => '\n```json\n' + JSON.stringify(value) + '\n```';
const ME = { id: 1, name: '김기획', email: 'kim@example.com' };
const PARK = { id: 2, name: '박디자인', email: 'park@example.com' };
const STAGES = () => [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '디자인', roles: ['디자인'] }];
const GUIDE = '주문을 취소하면 환불 안내를 보여 준다.';
const PLAN = '[판단] 있음 — 지침의 미완료 문구\n[할 일]\n- 환불 안내 문구 | 지침 | 문구 1개\n[질문] 없음';
const isReview = (call) => String(call?.prompt || '').includes('지난 기준 문서에서 바뀐 입력만 반영해 고칩니다');
const REVIEW = BRIEF + json({ summary: { goal: '환불 안내', scope: [], decided: [], open: [] }, review: { none: true, changes: [] } });
const POSTED = () => [
  { stageId: 's1', produce: '환불 안내 문구', decider: { role: '기획' }, done: '문구 확정', quotes: [], certainty: 'guess', since: 1 },
  { stageId: 's2', produce: '안내 화면 시안', decider: { role: '디자인' }, done: '시안 선택', quotes: [], certainty: 'guess', since: 1 },
];

/**
 * bot: 이 채널의 내 봇 플랫폼(서버 구성원 줄 ai), prefs: 이 Mac 의 설정(defaultWorkspaceAi 등), room: 이 방의 로컬 값(aiOptions·botOptions).
 * 실행부를 플랫폼마다 감싸 어느 플랫폼으로 어떤 인자를 받았는지 runs 에 적어요(ACP 는 agent 이름).
 */
function setup(t, { bot = 'claude', prefs = {}, room = {}, flow = false, acp = false, ai = null } = {}) {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, flow, members: [{ userId: ME.id, name: ME.name, role: '기획', ai: bot }, { userId: PARK.id, name: PARK.name, role: '디자인', ai: 'none' }] });
  const disk = fakeDisk({ prefs: { aiAutoAnswer: true, ...prefs }, room });
  const app = startApp(server, ME, { disk, acp, ai: ai || (async (call) => (isBrief(call) ? BRIEF : isReview(call) ? REVIEW : call.mode === 'summary' ? '요약' : PLAN)) });
  t.after(() => app.orch.stop());
  const runs = [];
  for (const kind of Object.keys(app.orch.runners)) {
    const run = app.orch.runners[kind];
    if (typeof run !== 'function') continue;
    app.orch.runners[kind] = (args) => { runs.push({ platform: kind === 'acp' ? args.agent : kind, args }); return run(args); };
  }
  return { server, app, disk, runs, folder: disk.store.room(1).folder };
}

test('brief, plan and review run on the agent platform', async (t) => {
  const { server, app, runs, folder } = setup(t, { bot: 'claude', prefs: { defaultWorkspaceAi: 'codex' } });
  await app.orch.flowPlan(1); await settle(app);
  assert.ok(runs.some((r) => isBrief(r.args)), '기준 문서 정리가 돎');
  assert.ok(runs.some((r) => !isBrief(r.args) && !isReview(r.args)), '할 일 제안이 돎');
  server.room.flow = true;
  const m1 = server.humanPost(PARK.id, '환불은 앱에서만 받아요.').messages[0];
  await app.orch.flowReview(1, [m1.id]); await settle(app);
  assert.ok(runs.some((r) => isReview(r.args)), '다시 검토가 돎');
  assert.deepEqual([...new Set(runs.map((r) => r.platform))], ['codex'], '봇이 Claude 여도 생각하는 일은 모두 작업 공간 플랫폼');
  assert.deepEqual([...new Set(runs.map((r) => r.args.cwd))], [folder], '작업 폴더(R1)');
  assert.ok(runs.every((r) => r.args.mode === 'question' || r.args.mode === 'question-own'), '실행 종류는 그대로 question');
});

test('question research runs on the agent with the room options', async (t) => {
  const { server, app, runs } = setup(t, {
    bot: 'claude', prefs: { defaultWorkspaceAi: 'codex', models: { codex: 'global-model' } },
    room: { aiOptions: { codex: { model: 'room-model' } }, botOptions: { codex: { model: 'bot-model' }, claude: { model: 'bot-claude' } } },
  });
  await app.orch.sync();
  server.post(PARK.id, { kind: 'question', targetUserId: ME.id, body: '환불 안내는 어디에 보여요?' });
  await until(() => runs.length > 0, '받은 질문 조사');
  await settle(app);
  const research = runs.filter((r) => r.args.mode === 'question');
  assert.equal(research.length, 1);
  assert.equal(research[0].platform, 'codex');
  assert.equal(research[0].args.model, 'room-model', '방의 작업 공간 모델 칸(aiOptions.codex)');
  assert.equal(research[0].args.aiOptions.model, 'room-model');
});

test('redo passes model and effort', async (t) => {
  const { server, app, runs } = setup(t, { bot: 'claude', prefs: { defaultWorkspaceAi: 'codex' }, room: { aiOptions: { codex: { model: 'm1', effort: 'high' } } } });
  server.setDirection(POSTED(), { by: ME.id });
  await settle(app);
  const asks = [];
  const real = app.orch.runAsk.bind(app.orch);
  app.orch.runAsk = (platform, args) => { asks.push({ platform, args }); return real(platform, args); };
  app.orch.runners.codex = async (args) => { runs.push({ platform: 'codex', args }); return { text: json({ row: { produce: '화면 시안 2안', decider: '디자인', done: '한 안 선택', quotes: [], certainty: 'guess' } }) }; };
  await app.orch.flowDirectionRevise(1, 's2', null, '시안을 두 안으로 해 주세요');
  assert.equal(asks.length, 1);
  assert.equal(asks[0].platform, 'codex');
  assert.equal(asks[0].args.purpose, 'redo');
  assert.deepEqual([asks[0].args.aiOptions.model, asks[0].args.aiOptions.effort], ['m1', 'high']);
  const ran = runs.at(-1).args;
  assert.deepEqual([ran.mode, ran.model, ran.aiOptions.model, ran.aiOptions.effort, ran.noRecord], ['summary', 'm1', 'm1', 'high', true], '러너에 모델·추론 강도가 감(도구 없는 일회용 실행은 그대로)');
});

test('runAsk: Claude·Codex get model and effort but not the approval mode; ACP gets the model only', async (t) => {
  const { app, runs } = setup(t, { bot: 'claude', acp: true });
  app.orch.askReady = async () => ({ ready: 'ok' });
  await app.orch.runAsk('codex', { prompt: 'p', aiOptions: { model: 'm1', effort: 'high', approval: 'full-access', collab: 'plan' } });
  const codex = runs.at(-1).args;
  assert.deepEqual([codex.mode, codex.model, codex.aiOptions.model, codex.aiOptions.effort], ['summary', 'm1', 'm1', 'high']);
  assert.equal(codex.aiOptions.approval, undefined, '승인 방식은 넘기지 않음');
  assert.equal(codex.aiOptions.collab, undefined);
  await app.orch.runAsk('claude', { prompt: 'p', aiOptions: { model: 'c1', permission: 'bypassPermissions' } });
  const claude = runs.at(-1).args;
  assert.deepEqual([claude.mode, claude.model, claude.aiOptions.permission], ['summary', 'c1', undefined]);
  await app.orch.runAsk('kiro', { prompt: 'p', aiOptions: { model: 'k1', config: { mode: 'yolo' } } });
  const acp = runs.at(-1).args;
  assert.deepEqual([acp.agent, acp.model, acp.config, acp.once, acp.safe, acp.noTools, acp.approval], ['kiro', 'k1', undefined, true, true, true, 'deny'], 'ACP 는 모델만, 안전 실행 그대로');
  await app.orch.runAsk('codex', { prompt: 'p' });
  assert.deepEqual(runs.at(-1).args.aiOptions, {}, '옵션 없이 부르면 예전처럼 빈 값');
});

test('bot off: the flow still runs', async (t) => {
  const { server, app, runs } = setup(t, { bot: 'none', prefs: { defaultWorkspaceAi: 'codex' } });
  await app.orch.flowPlan(1); await settle(app);
  assert.ok(runs.length >= 2, '기준 문서·할 일 제안이 돎');
  assert.deepEqual([...new Set(runs.map((r) => r.platform))], ['codex']);
  assert.ok(app.state().plans.length >= 1, '제안이 나옴');
  assert.equal(app.orch.agentAi(1), 'codex');
  // 자동 진행: 봇이 꺼져 있어도 흐름 확인이 멈추지 않고 할 일 제안까지 가요.
  const { server: s2, app: a2, runs: r2 } = setup(t, { bot: 'none', prefs: { defaultWorkspaceAi: 'codex' }, flow: true });
  await a2.orch.flow.checkOnce(1); await settle(a2);
  assert.ok(r2.length >= 1, '자동 진행이 생각하는 일을 시작함');
  assert.deepEqual([...new Set(r2.map((r) => r.platform))], ['codex']);
  await a2.orch.sync(); await settle(a2);
  assert.ok(a2.orch.flowRooms().has(1), '봇이 꺼져도 에이전트로 참여하는 방은 흐름 감시 대상');
  // R6: 흐름 판정용 ai_status 는 에이전트 플랫폼의 준비(봇이 꺼져도 online), 에이전트 플랫폼을 못 쓰면 offline
  assert.equal(s2.member(ME.id).aiStatus, 'online');
  a2.orch.setAiAvailability({ codex: { available: false }, claude: { available: true, connected: true, login: 'ok' } });
  assert.equal(s2.member(ME.id).aiStatus, 'offline');
  // 자동 진행을 끈 방은 감시 대상에서 빠져요
  a2.disk.store.setRoom(1, { flowAuto: false });
  assert.equal(a2.orch.flowRooms().has(1), false);
  void server;
});

test('no agent: friendly error with the new text', async (t) => {
  const { server, app, runs } = setup(t, { bot: 'none' });
  const text = tr('notes.local.orch.agentOff', { room: roomKind(server.room) || '' });
  assert.notEqual(text, 'notes.local.orch.agentOff', '새 문구가 사전에 있음');
  await assert.rejects(app.orch.flowPlan(1), (e) => e.message === text);
  server.setDirection(POSTED(), { by: ME.id });
  await assert.rejects(app.orch.flowDirectionRevise(1, 's2', null, '두 안으로'), (e) => e.message === text);
  await assert.rejects(app.orch.runAi(1, '조사', { mode: 'question', noSession: true }), (e) => e.message === text);
  assert.equal(runs.length, 0, '아무 실행도 없음');
  await app.orch.sync();
  assert.equal(app.orch.flowRooms().has(1), false, '에이전트도 봇도 없으면 흐름 감시 대상 아님');
  // 봇의 일은 지금처럼 봇이 쉰다는 문구
  await assert.rejects(app.orch.runAi(1, '요약', { mode: 'summary' }), (e) => e.message === tr('notes.local.orch.botOff', { room: roomKind(server.room) || '' }));
  // 옛 흐름 문구는 쓰는 곳이 없어 사전에서 빠짐
  assert.equal(tr('notes.local.flowRun.botOff'), 'notes.local.flowRun.botOff');
});

test('bot work stays on the bot', async (t) => {
  const { server, app, runs } = setup(t, {
    bot: 'claude', prefs: { defaultWorkspaceAi: 'codex' },
    room: { aiOptions: { claude: { model: 'room-claude' }, codex: { model: 'room-codex' } }, botOptions: { claude: { model: 'bot-claude' } } },
  });
  server.humanPost(PARK.id, '오늘 회의는 3시예요.');
  const api = app.orch.conn.api.bind(app.orch.conn);
  app.orch.conn.api = async (m, p, b) => p === '/api/rooms/1/ai-consents?provider=claude' ? { authors: [PARK.id], callers: [ME.id] } : api(m, p, b);
  await app.orch.summarize(1, 0);
  await app.orch.runAi(1, '봇 호출', { mode: 'summary', noRecord: true }); // answerMention 이 부르는 모양
  const bot = runs.filter((r) => r.args.mode === 'summary');
  assert.equal(bot.length, 2);
  assert.deepEqual(bot.map((r) => r.platform), ['claude', 'claude'], '봇 플랫폼');
  assert.deepEqual(bot.map((r) => r.args.model), ['bot-claude', 'bot-claude'], '봇 모델 칸(botOptions)');
  // 봇 호출·요약·다듬기는 runAi 의 summary 모드로만 돌아요(생각하는 일의 question 모드와 섞이지 않게).
  const src = read('electron/orchestrator.mjs');
  for (const fn of ['answerMention', 'summarize', 'rewrite']) {
    const body = src.slice(src.indexOf(`  async ${fn}(`), src.indexOf('\n  }\n', src.indexOf(`  async ${fn}(`)));
    assert.match(body, /this\.runAi\([^)]*mode: 'summary'/, `${fn} 는 봇의 일`);
  }
});

test('ACP: the run kind does not widen', async (t) => {
  // 같은 ACP 에이전트(kiro)가 봇으로 돌 때(바꾸기 전 길)와 작업 공간 에이전트로 돌 때(새 길)의 question 실행 표식이 같아야 해요.
  const markers = (a) => ({ agent: a.agent, once: a.once, safe: a.safe, approval: a.approval, config: a.config, answerFirst: a.answerFirst, sessionId: a.sessionId || '', model: a.model });
  const before = setup(t, { bot: 'kiro', acp: true });
  await before.app.orch.runAi(1, '조사', { mode: 'question', noSession: true, asker: '박디자인' });
  const after = setup(t, { bot: 'claude', acp: true, prefs: { defaultWorkspaceAi: 'kiro' } });
  await after.app.orch.runAi(1, '조사', { mode: 'question', noSession: true, asker: '박디자인' });
  const b = markers(before.runs.at(-1).args), a = markers(after.runs.at(-1).args);
  assert.deepEqual(a, b);
  assert.deepEqual([a.once, a.safe, a.approval, a.config, a.answerFirst], [true, true, 'readOnly', {}, true], '일회용·안전 실행·읽기 전용·모드 설정 없음');
  assert.equal(after.runs.at(-1).args.cwd, after.folder, '작업 폴더');
});

test('saveMine sends the agent flag only when this Mac knows it', async () => {
  const calls = [];
  const asked = [];
  const room = { api: async (...a) => { calls.push(a); }, markAiChosen: async () => {}, agentOn: async (roomId, ai) => { asked.push([roomId, ai]); return ai === 'none' ? 'off' : 'on'; } };
  await saveMine(room, 3, { role: '기획', ai: 'codex' });
  await saveMine(room, 3, { role: '기획', ai: 'none' });
  assert.deepEqual(asked, [[3, 'codex'], [3, 'none']]);
  assert.deepEqual(calls.map((c) => c[2].agent), ['on', 'off']);
  const old = [];
  await saveMine({ api: async (...a) => { old.push(a); } }, 3, { role: '', ai: 'claude' });
  assert.equal('agent' in old[0][2], false, '모르면 보내지 않음(서버가 옛 규칙으로 읽음)');
  const failing = [];
  await saveMine({ api: async (...a) => { failing.push(a); }, agentOn: async () => { throw new Error('x'); } }, 3, { ai: 'claude' });
  assert.equal('agent' in failing[0][2], false);
});

test('main: room:agentOn counts with the bot platform being saved', () => {
  const main = read('electron/main.mjs');
  const handler = main.slice(main.indexOf("handle('room:agentOn'")).split('\nhandle(')[0];
  assert.match(handler, /orchestrator\.agentAi\(roomId, ai\) \? 'on' : 'off'/);
  assert.match(read('electron/preload.cjs'), /agentOn: \(roomId, ai\) => call\('room:agentOn', roomId, ai\)/);
});

test('splitMates and the screen read the agent flag, old members keep the bot rule', async () => {
  const { splitMates } = await import('../electron/flow.mjs');
  const { assigneeInfo } = await import('../src/lib/flow.js');
  const snap = { room: { id: 1, kind: 'feature', flow: true, aiGuide: GUIDE, stage: 's1', stages: STAGES(), stageSeq: 1 }, tasks: [], passes: [], members: [
    { userId: 1, role: '기획', ai: 'claude', flowApp: true },
    { userId: 2, role: '기획', ai: 'none', agent: 'on', flowApp: true },
    { userId: 3, role: '기획', ai: 'claude', agent: 'off', flowApp: true },
    { userId: 4, role: '기획', ai: 'codex', flowApp: true },
    { userId: 5, role: '기획', ai: 'none', flowApp: true },
  ] };
  assert.deepEqual(splitMates(snap, 1, { forAi: true }).map((m) => m.userId), [2, 4]);
  assert.deepEqual(snap.members.map((m) => assigneeInfo(m, { meId: 99 }).usesAi), [true, true, false, true, false]);
});
