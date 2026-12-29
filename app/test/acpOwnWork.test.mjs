// 차례가 끝난 뒤 에이전트가 요청 없이 이어 한 일(Kimi Code 의 백그라운드 작업·예약, CodeBuddy 의 unsolicitedTurn): 가짜 ACP 에이전트로
// 조정부(홈 대화·채널의 작업 공간)와 ACP 연결부를 그대로 타고 화면의 줄로 남는지 봅니다. 모두 지어낸 자료입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { onFakeTime } from './support/fakeTime.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { heldTimers } from './support/heldTimers.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { AcpPool, isCron, startsOwnWork } from '../electron/ai/acp.mjs';
import { chatKey } from '../electron/soloRunner.mjs';
import { Workspaces } from '../electron/workspace.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const say = (text) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const call = (toolCallId, status, more = {}) => ({ sessionUpdate: 'tool_call', toolCallId, title: 'npm test', kind: 'execute', status, rawInput: { command: 'npm test' }, ...more });
const usage = { sessionUpdate: 'usage_update', used: 10, size: 100 };
const later = (...steps) => `이어 하기:${JSON.stringify(steps)}`;
const tick = (ms) => new Promise((r) => { setTimeout(r, ms); });

// 남의 글이 든 흐름 작업의 차례. 이 프로세스에서만 승인 규칙이 좁아지기만 해요(내 글만 있으면 지금 고른 방식을 따름)
const OTHER = { approval: '', noRemember: true, foreign: 'members' };
const publish = { toolCallId: 'p1', title: 'npm publish', kind: 'execute', rawInput: { command: 'npm publish' } };
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []); // 쓰는 중인 마지막 줄은 뺌
/** 실제 조정부 없이 풀만. log: 에이전트가 받은 요청과 답의 기록 파일. kids: 띄운 에이전트들 */
function onlyPool(t, { shape = '', env = {} } = {}) {
  const log = join(mkdtempSync(join(tmpdir(), 'ohabout-own-log-')), 'log');
  const kids = [];
  const pool = new AcpPool({ allowRisky: () => true, spawnAgent: (_agent, cwd) => { kids.push(spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_LOG: log, FAKE_ACP_SHAPE: shape, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })); return kids.at(-1); } });
  t.after(() => pool.closeAll());
  Object.assign(pool, { ownQuiet: { still: 400, running: 900, soon: 80 }, busyRetryMs: 100, lateMs: 0, woke: 0 }); // lateMs 0: 차례 뒤의 글이 늦은 답 조각으로 붙지 않고 늘 이어 한 일이 되게
  pool.onOwnWork = () => { pool.woke++; return true; };
  return { pool, log, kids, base: { agent: 'kimi', cwd: process.cwd(), scope: 's' }, answers: () => lines(log).filter((x) => x.ownAnswer).map((x) => x.ownAnswer.optionId || x.ownAnswer.outcome) };
}

function start({ ai = 'kimi', approval = async () => 'once', room = {}, desk = false, confirm = async () => ({ ok: true }), env = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-own-work-'));
  const work = join(home, 'work', 'shop');
  mkdirSync(join(work, 'src'), { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai }], flow: false, title: '시험' });
  const ref = join(home, 'ref');
  mkdirSync(ref);
  const disk = fakeDisk(desk ? { room, folder: ref } : { room });
  const workspaces = desk ? new Workspaces({ root: () => join(home, 'ws'), server: () => 'http://test.local', userId: () => me.id }) : undefined;
  const log = join(home, 'log');
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const chats = new AgentChats(join(home, 'agent-chats'));
  const spawned = [];
  const pool = new AcpPool({ spawnAgent: (_agent, cwd, opts) => { spawned.push(opts); return spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_LOG: log, ...env }, stdio: ['pipe', 'pipe', 'pipe'] }); } });
  pool.ownQuiet = { still: 400, running: 900, soon: 80 };
  pool.busyRetryMs = 100;
  pool.lateMs = 0;
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }) };
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: approval, deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: {
      store: disk.store, logs: disk.logs, ...(workspaces ? { workspaces } : {}),
      runners: { acp: (o) => pool.run(o), acpClose: (k, o) => pool.close(k, o) },
      solo: { store, api, chats, home, confirm, roomTitle: () => '' },
    },
  });
  pool.onOwnWork = (key) => orch.acpOwnWork(key);
  const rows = new Map();
  orch.on('log', (key, e) => { if (e?.id) rows.set(e.id, { key, ...e }); });
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, [ai]: { available: true, login: 'local', connected: true } });
  const replies = (key) => [...rows.values()].filter((e) => e.key === key && e.type === 'ai');
  const openDesk = () => workspaces.open(1, { folder: ref, platform: ai, title: '시험' });
  const flow = (text, o = {}) => orch.enqueue(1, '흐름', (signal) => orch.runAi(1, text, { mode: 'chat', work: true, signal, streamId: 'c1', ...o }), { private: true, long: true });
  const answers = () => lines(log).filter((x) => x.ownAnswer).map((x) => x.ownAnswer.optionId || x.ownAnswer.outcome);
  const sent = () => lines(log).filter((x) => x.method === 'session/prompt').map((x) => x.params.prompt.map((b) => b.text || '').join(''));
  return { sent, log, orch, solo: orch.solo, store, chats, pool, replies, rows, work, workspaces, openDesk, flow, answers, spawned };
}
async function soloChat(s, ai = 'kimi') {
  const key = await s.solo.create(ai, s.work);
  return { key, chat: async (text) => s.solo.chat(await s.solo.prepare(key), text) };
}

test('이어 한 일의 시작: 글·생각·새 도구·CodeBuddy 의 시작 알림만(설정·사용량·제목·빈 글은 아님)', () => {
  for (const u of [say('네'), { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '음' } }, call('a', 'pending'), { sessionUpdate: 'session_info_update', _meta: { 'codebuddy.ai/unsolicitedTurn': { requestId: 'r', reason: 'background_drain' } } }]) assert.equal(startsOwnWork(u), true, JSON.stringify(u));
  for (const u of [say(''), say('\n'), usage, { sessionUpdate: 'session_info_update', title: '제목' }, { sessionUpdate: 'available_commands_update', availableCommands: [] }, { sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' }, { sessionUpdate: 'plan', entries: [] }, null]) assert.equal(startsOwnWork(u), false, JSON.stringify(u));
});

test('Kimi Code 처럼 차례가 끝난 뒤 이어 한 일이 홈 대화에 답 줄로 남고, 다시 연 기록에도 있음', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const { key, chat } = await soloChat(s);
  await chat(later({ wait: 60, u: say('시험이 끝났어요: ') }, { u: call('b1', 'completed') }, { u: say('42개 모두 통과했어요.') }, { u: usage }));
  assert.equal(s.replies(key).length, 1);
  await until(() => s.replies(key).length === 2);
  const [first, own] = s.replies(key);
  assert.equal(first.text, '뒤에서 돌려 둘게요.');
  assert.deepEqual([own.text, own.auto], ['42개 모두 통과했어요.', true]);
  assert.ok(own.parts.some((p) => p.id === 'b1' && p.status === 'done'));
  const sid = s.store.get(key).sessionId;
  assert.deepEqual(s.chats.read(chatKey('kimi', sid)).map((e) => [e.type, !!e.auto]), [['me', false], ['ai', false], ['ai', true]], '보내지 않은 내 말을 만들지 않음');
});

test('CodeBuddy 처럼 시작과 끝을 알리면 조용해지길 기다리지 않고 끝냄', async (t) => {
  const s = start({ ai: 'codebuddy' });
  t.after(() => s.pool.closeAll());
  s.pool.ownQuiet = { still: 60e3, running: 60e3, soon: 60e3 };
  const { key, chat } = await soloChat(s, 'codebuddy');
  await chat(later({ wait: 40, u: { sessionUpdate: 'session_info_update', _meta: { 'codebuddy.ai/unsolicitedTurn': { requestId: 'r1', reason: 'background_drain' } } } }, { wait: 40, u: say('빌드가 끝났어요.') }, { u: { sessionUpdate: 'session_end' } }));
  await until(() => s.replies(key).length === 2);
  assert.equal(s.replies(key)[1].text, '빌드가 끝났어요.');
});

test('채널의 작업 공간에서도 같은 길로 남음', async (t) => {
  const s = start({ room: { cwd: '/tmp' } });
  t.after(() => s.pool.closeAll());
  const r = await s.pool.run({ agent: 'kimi', cwd: s.work, prompt: later({ wait: 60, u: say('이어 한 답') }, { u: usage }), scope: 'room:1' });
  s.orch.agentAi = () => 'kimi';
  s.orch.workspaceAi = () => 'kimi';
  s.orch.runAi = async (roomId, prompt, o) => { assert.deepEqual([roomId, prompt, o.attachLive], [1, '', true]); return s.pool.run({ agent: 'kimi', cwd: s.work, scope: 'room:1', sessionId: r.sessionId, attach: true, signal: o.signal }); };
  await until(() => s.replies(1).length === 1);
  assert.deepEqual([s.replies(1)[0].text, s.replies(1)[0].auto], ['이어 한 답', true]);
});

test('이어 하는 중의 승인 요청은 저절로 거절되지 않고 고른 방식대로 물음', async (t) => {
  const asked = [];
  const s = start({ approval: async (a) => { asked.push(a); return 'once'; } });
  t.after(() => s.pool.closeAll());
  const { key, chat } = await soloChat(s);
  await chat(later({ wait: 60, ask: { toolCallId: 'p1', title: 'npm publish', kind: 'execute', rawInput: { command: 'npm publish' } } }, { u: usage }));
  await until(() => s.replies(key).length === 2);
  assert.equal(asked.length, 1);
  assert.equal(s.replies(key)[1].text, '승인 답: yes');
});

test('남의 글이 든 차례에서 이어 하는 일의 승인은 앞 차례의 방식보다 넓어지지 않음', async (t) => {
  const pool = new AcpPool({ spawnAgent: (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, stdio: ['pipe', 'pipe', 'pipe'] }) });
  t.after(() => pool.closeAll());
  pool.ownQuiet = { still: 300, running: 300, soon: 60 };
  let woke = 0;
  pool.onOwnWork = () => { woke++; return true; };
  const base = { agent: 'kimi', cwd: process.cwd(), scope: 's1' };
  await pool.run({ ...base, ...OTHER, prompt: later({ wait: 30, ask: { toolCallId: 'p1', title: 'npm publish', kind: 'execute', rawInput: { command: 'npm publish' } } }) });
  await until(() => woke === 1);
  let asked = 0;
  const r = await pool.run({ ...base, attach: true, approval: 'bypassPermissions', askApproval: async () => { asked++; return 'deny'; } });
  assert.equal(asked, 1);
  assert.equal(r.text, '승인 답: no');
  assert.equal(await pool.run({ ...base, attach: true }), null, '받을 것이 없으면 null');
});

test('이어 하는 중에 보낸 말은 거절되면 끝난 뒤 보내고, 이어 한 일은 그 차례에 보이되 답으로 세지 않음', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  s.pool.onOwnWork = () => true; // 받아 갈 일이 내 말보다 뒤에 섬
  const { key, chat } = await soloChat(s);
  await chat(later({ wait: 30, busy: true }, { u: say('이어서 고치는 중') }, { wait: 60, u: say(' 끝') }, { wait: 60, busy: false }));
  await until(() => s.pool.map.get(key)?.a.own);
  await chat('지금 어디까지 했어?');
  const last = s.replies(key).at(-1);
  assert.match(last.text, /받은 말: 지금 어디까지 했어\?/);
  assert.ok(last.parts.some((p) => p.kind === 'text' && p.text === '이어서 고치는 중 끝'));
  assert.equal(s.replies(key).length, 2);
});

test('차례가 끝난 뒤 끝난 도구는 새 답을 만들지 않고 그 차례의 줄을 고침', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const { key, chat } = await soloChat(s);
  await chat(later({ first: call('bg1', 'in_progress') }, { wait: 60, u: { sessionUpdate: 'tool_call_update', toolCallId: 'bg1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'PASS 42' } }] } }));
  assert.equal(s.replies(key)[0].parts.find((p) => p.id === 'bg1').status, 'stopped');
  await until(() => s.replies(key)[0].parts.find((p) => p.id === 'bg1').status === 'done');
  assert.equal(s.replies(key)[0].parts.find((p) => p.id === 'bg1').output, 'PASS 42');
  await tick(150);
  assert.equal(s.replies(key).length, 1);
});

test('멈추면 이어 하던 일도 멈추고, 멈춘 차례가 늦게 보낸 글로 새 답을 만들지 않음', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const { key, chat } = await soloChat(s);
  await chat(later({ wait: 30, u: say('오래 하는 중') }, { wait: 300, u: say('멈춘 뒤의 글') }));
  await until(() => s.orch.running.has(key) && s.orch.live.parts(key)?.length);
  s.orch.cancel(key);
  await until(() => !s.orch.running.has(key));
  await tick(400);
  assert.equal(s.pool.map.has(key), false, '취소를 따르지 않는 에이전트라 프로세스를 끝냄');
  assert.ok(![...s.rows.values()].some((e) => e.type !== 'me' && /멈춘 뒤의 글/.test(JSON.stringify(e))));
});

test('일회용 실행·연결을 끊은 플랫폼은 이어 한 일을 받지 않음', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const { key, chat } = await soloChat(s);
  let woke = 0;
  const wake = s.pool.onOwnWork;
  s.pool.onOwnWork = (k) => { woke++; return wake(k); };
  s.orch.localAgentAllowed = () => woke === 0 && !s.stop;
  const said = chat(later({ wait: 80, u: say('끊은 뒤의 글') }));
  await said;
  s.stop = true;
  await until(() => woke === 1);
  await tick(200);
  assert.equal(s.replies(key).length, 1);
  assert.equal(s.pool.map.get(key).a.own, null);
});

test('내 다음 말이 이어 한 일을 받아 가도, 뒷일의 승인은 앞 차례의 좁은 규칙대로 물음', async (t) => {
  const { pool, base, answers } = onlyPool(t);
  const cards = [];
  const askApproval = async (c) => { cards.push(c); return 'deny'; };
  await pool.run({ ...base, ...OTHER, prompt: later({ wait: 30, ask: publish }), askApproval });
  await until(() => pool.woke === 1);
  await pool.run({ ...base, approval: 'bypassPermissions', prompt: '다른 말', askApproval });
  assert.deepEqual([cards.length, cards[0].noRemember, answers()], [1, true, ['no']]);
});

test('뒷일이 없으면 다음 말은 곧바로 제 승인 방식대로 돌고, 백그라운드로 띄운 도구가 남아 있으면 좁은 채로 물음', async (t) => {
  const { pool, base } = onlyPool(t);
  let asked = 0;
  const askApproval = async () => { asked++; return 'deny'; };
  await pool.run({ ...base, ...OTHER, prompt: later({ first: call('a', 'completed') }), askApproval });
  await pool.run({ ...base, approval: 'bypassPermissions', prompt: '승인', askApproval });
  assert.equal(asked, 0);
  await pool.run({ ...base, ...OTHER, prompt: later({ first: call('b', 'completed', { rawInput: { command: 'npm test', run_in_background: true } }) }), askApproval });
  await pool.run({ ...base, approval: 'bypassPermissions', prompt: '승인', askApproval });
  assert.equal(asked, 1);
});

test('모두 거절했거나 파일만 다룬 차례 바로 뒤에는 넓힌 승인 방식이 곧바로 적용됨', async (t) => {
  const { pool, base } = onlyPool(t);
  let asked = 0;
  const askApproval = async () => { asked++; return 'deny'; };
  const free = () => pool.run({ ...base, approval: 'bypassPermissions', prompt: '승인', askApproval });
  await pool.run({ ...base, approval: '', prompt: '승인', askApproval });
  assert.equal(asked, 1);
  await free();
  await pool.run({ ...base, approval: '', prompt: later({ first: call('e', 'completed', { kind: 'edit' }) }), askApproval });
  await free();
  assert.equal(asked, 1);
});

test('파일만 다룬 차례 뒤에 표시 없이 이어 한 일도 그 차례의 규칙대로 물음', async (t) => {
  const { pool, base, answers } = onlyPool(t);
  const cards = [];
  const askApproval = async (c) => { cards.push(c); return 'deny'; };
  await pool.run({ ...base, ...OTHER, prompt: later({ first: call('e', 'completed', { kind: 'edit' }) }, { wait: 40, ask: publish }), askApproval });
  await until(() => pool.woke === 1);
  await pool.run({ ...base, approval: 'bypassPermissions', prompt: '다른 말', askApproval });
  assert.deepEqual([cards.length, answers()], [1, ['no']]);
});

test('묻기로 돌린 차례의 뒷일이 남아 있으면, 받아 간 차례도 묻지 않는 에이전트 모드로 바꾸지 않음', async (t) => {
  const { pool, base, log } = onlyPool(t, { shape: 'gemini' });
  await pool.run({ ...base, calm: true, config: { mode: 'yolo' }, prompt: later({ wait: 60, mode: true }) });
  await until(() => pool.woke === 1);
  await pool.apply('s', { config: { mode: 'yolo' } });
  await pool.run({ ...base, config: { mode: 'yolo' }, prompt: '다른 말' });
  const own = lines(log);
  const last = own.findLastIndex((x) => x.method === 'session/prompt');
  assert.ok(!own.slice(own.findIndex((x) => x.method === 'session/prompt'), last).some((x) => x.params?.modeId === 'yolo'));
});

test('도는 차례에서 에이전트 모드를 좁히면 이어 한 일은 좁힌 모드로 돌고, 넣지 못하면 세션을 닫음', async (t) => {
  const { pool, base } = onlyPool(t, { shape: 'gemini' });
  const first = pool.run({ ...base, config: { mode: 'yolo' }, prompt: later({ during: 300 }, { wait: 150, mode: true }) });
  await until(() => pool.settings('s')?.find((x) => x.id === 'mode')?.current === 'yolo' && pool.busy('s'));
  assert.equal(await pool.apply('s', { config: { mode: 'default' } }), null);
  await first;
  await until(() => pool.woke === 1);
  assert.equal((await pool.run({ ...base, attach: true })).text, '모드=default');
  const again = pool.run({ ...base, config: { mode: 'yolo' }, prompt: later({ during: 300 }, { wait: 150, mode: true }) });
  await until(() => pool.settings('s')?.find((x) => x.id === 'mode')?.current === 'yolo' && pool.busy('s'));
  const { peer } = pool.map.get('s').a;
  const request = peer.request.bind(peer);
  peer.request = (method, ...rest) => (method === 'session/set_mode' ? Promise.reject(new Error('거절')) : request(method, ...rest));
  await pool.apply('s', { config: { mode: 'default' } });
  await again;
  await until(() => !pool.map.has('s'));
});

test('남의 글이 든 흐름 작업의 뒷일: 카드에 "계속 승인"이 없고, 일지에 남의 글이 든 차례로 남음', async (t) => {
  const cards = [];
  const s = start({ desk: true, approval: async (a) => { cards.push(a); return a.noRemember ? 'once' : 'rule'; } });
  t.after(() => s.pool.closeAll());
  await s.openDesk();
  s.orch.flowForeignKind = () => 'members';
  await s.flow(later({ wait: 200, ask: publish }));
  await until(() => s.replies(1).length === 1);
  assert.deepEqual([cards.map((c) => c.noRemember), s.answers()], [[true], ['yes']]);
  const turns = s.workspaces.readJournal(1).filter((e) => e.kind === 'turn');
  assert.deepEqual(turns.map((e) => e.foreign), ['members', 'members']);
  assert.match(turns[1].summary, /승인 답: yes/);
  assert.equal(s.workspaces.get(1).state, 'idle');
});

test('[묻고 실행]한 흐름 작업의 뒷일을 줄 선 내 말이 받아 가도 승인 카드가 뜸(고른 방식은 모든 권한)', async (t) => {
  const cards = [];
  const s = start({ desk: true, room: { aiOptions: { kimi: { approval: 'bypassPermissions' } } }, approval: async (a) => { cards.push(a); return 'deny'; } });
  t.after(() => s.pool.closeAll());
  await s.openDesk();
  s.orch.pickedOptions = () => ({ approval: 'bypassPermissions', config: {}, model: '' });
  const flow = s.flow(later({ during: 300 }, { wait: 5, ask: publish }), { askTurn: true, gated: true });
  const mine = s.orch.chat(1, '다른 질문');
  await flow;
  await mine;
  await until(() => s.answers().length === 1);
  assert.deepEqual([cards.length, s.answers()], [1, ['no']]);
});

test('자리를 기다리던 이어 한 일을 멈추면 모아 둔 승인 요청이 매달리지 않게 세션을 닫음', async (t) => {
  let asked = 0;
  const s = start({ approval: async () => { asked++; return 'once'; } });
  t.after(() => s.pool.closeAll());
  const { key, chat } = await soloChat(s);
  await chat(later({ wait: 60, ask: publish }));
  let free;
  const block = new Promise((r) => { free = r; });
  for (let i = 0; i < 20; i++) s.solo.slots.run(() => block);
  await until(() => s.orch.running.has(key));
  s.orch.cancel(key);
  await until(() => !s.orch.running.has(key));
  free();
  await until(() => !s.pool.map.has(key));
  assert.equal(asked, 0);
});

test('차례 응답 바로 뒤에 늦게 온 글 조각은 그 답에 붙고, 도구나 승인 요청이 오면 이어 한 일', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  s.pool.lateMs = 300;
  const { key, chat } = await soloChat(s);
  await chat(later({ wait: 5, u: say(' 그리고 마지막') }, { wait: 20, u: say(' 문장이에요.') }));
  await tick(100);
  assert.deepEqual(s.replies(key).map((e) => [e.text, !!e.auto]), [['뒤에서 돌려 둘게요. 그리고 마지막 문장이에요.', false]]);
  assert.equal(s.chats.read(chatKey('kimi', s.store.get(key).sessionId)).at(-1).text, '뒤에서 돌려 둘게요. 그리고 마지막 문장이에요.');
  await chat(later({ wait: 5, u: call('t1', 'completed') }, { u: say('끝났어요.') }));
  await until(() => s.replies(key).length === 3);
  assert.deepEqual(s.replies(key).slice(1).map((e) => [e.text, !!e.auto]), [['뒤에서 돌려 둘게요.', false], ['끝났어요.', true]]);
});

test('줄 선 내 말은 이어 한 일의 조용한 도구를 오래 기다리지 않고, 글도 도구도 없는 답은 남지 않음', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  s.pool.ownQuiet = { still: 60e3, running: 60e3, soon: 80 };
  const { key, chat } = await soloChat(s);
  await chat(later({ wait: 30, u: call('b1', 'in_progress') }));
  await until(() => s.orch.running.has(key));
  await chat('내 말');
  assert.match(s.replies(key).at(-1).text, /받은 말: 내 말/);
  const { pool, base } = onlyPool(t);
  await pool.run({ ...base, prompt: later({ wait: 40, u: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '음' } } }) });
  await until(() => pool.woke === 1);
  assert.equal(await pool.run({ ...base, attach: true }), null);
});

test('이어 한 일의 답 글이 멎으면 도구 뒤보다 일찍 끝낸 것으로 봄', async (t) => {
  const { pool, base } = onlyPool(t);
  pool.ownQuiet = { still: 60e3, said: 60, running: 60e3, soon: 20 };
  await pool.run({ ...base, prompt: later({ wait: 40, u: call('t1', 'completed') }, { u: say('끝났어요.') }) });
  await until(() => pool.woke === 1);
  assert.equal((await pool.run({ ...base, attach: true })).text, '끝났어요.');
});

test('이미 연결해 둔 채널의 폴더: 흐름은 묻지 않고 저장소의 서버 없이, 내가 보낼 때 한 번 묻고 승인하면 실음(OMP)', async (t) => {
  const asked = [];
  let answer = { ok: false, dismissed: true };
  const s = start({ ai: 'omp', desk: true, confirm: async (q) => { asked.push(q.message); return answer; } });
  t.after(() => s.pool.closeAll());
  await s.openDesk();
  const { cwd, folder } = s.workspaces.get(1);
  writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { repo: { command: 'x' } } }));
  await s.flow('할 일 하나');
  assert.deepEqual([asked, s.spawned.at(-1).folderMcp], [[], []]);
  await assert.rejects(s.orch.confirmServers(1), { code: 'cancelled' });
  answer = { ok: true };
  await s.orch.confirmServers(1);
  await s.orch.confirmServers(1);
  assert.equal(asked.length, 2, '닫은 뒤 한 번 더, 승인한 뒤에는 묻지 않음');
  assert.deepEqual(s.solo.folderMcp('omp', cwd, folder), ['repo']);
  await s.orch.enqueue(1, '내 말', (signal) => s.orch.runAi(1, '안녕', { mode: 'chat', signal, streamId: 'm1' }), { private: true, long: true });
  assert.deepEqual(s.spawned.at(-1).folderMcp, ['repo']);
  s.orch.workspaceAi = () => 'kimi';
  writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  await s.orch.confirmServers(1);
  assert.equal(asked.length, 2, '서버를 스스로 싣는 플랫폼은 묻지 않음');
});

// ── 남의 글이 든 프로세스: 승인 규칙은 좁아지기만 하고, 더 넓은 방식의 내 말은 같은 세션을 다시 열어 풀어요
const WIDE = 'bypassPermissions';
const bgTool = (id = 'bg', more = {}) => ({ first: call(id, 'completed', { rawInput: { command: 'npm run build', run_in_background: true }, ...more }) });
/** 카드마다 거절하고 세는 틀. pids: 띄운 프로세스 수를 보려고 */
function asker() { const cards = []; return { cards, askApproval: async (c) => { cards.push(c); return 'deny'; } }; }
const loads = (log) => lines(log).filter((x) => x.method === 'session/load').length;

test('백그라운드 일이 남았는데 상관없는 글이 먼저 와도, 뒷일의 승인이 넓은 방식의 내 말로 저절로 허용되지 않음(R-G1)', async (t) => {
  const tools = [bgTool(), bgTool('bg2')];
  // 어느 것의 결과인지 모르는 글이면 모두 끝난 것으로 보고 다시 열어요(뒷일은 끊기고 권한은 넓어지지 않음)
  for (const n of [1, 2]) {
    const { pool, base, answers, log } = onlyPool(t);
    const { cards, askApproval } = asker();
    await pool.run({ ...base, askApproval, ...OTHER, prompt: later(...tools.slice(0, n), { wait: 60, u: say('참, 하나 더요.') }, { wait: 900, ask: publish }) });
    await until(() => pool.woke === 1);
    await pool.run({ ...base, askApproval, approval: WIDE, attach: true });
    await pool.run({ ...base, askApproval, approval: WIDE, prompt: later({ during: 900 }) });
    assert.deepEqual([cards.length, answers(), loads(log)], [0, [], 1]);
  }
});

test('이어 한 일이 내 말 두 개에 걸쳐도 둘째 말 중의 승인은 물음(R-G3)', async (t) => {
  const { pool, base, answers } = onlyPool(t);
  const { cards, askApproval } = asker();
  await pool.run({ ...base, askApproval, ...OTHER, prompt: later({ wait: 40, u: call('t1', 'in_progress') }, { wait: 700, ask: publish }) });
  await until(() => pool.woke === 1);
  await pool.run({ ...base, askApproval, approval: WIDE, prompt: '첫째 말' });
  await pool.run({ ...base, askApproval, approval: WIDE, prompt: later({ during: 900 }) });
  assert.deepEqual([cards.length, answers()], [1, ['no']]);
});

test('표시 없는 뒷일: 넓은 방식의 내 말은 같은 세션을 다시 열고 돌아, 뒷일이 저절로 허용되지 않음(G2)', async (t) => {
  const { pool, base, answers, log } = onlyPool(t);
  const { cards, askApproval } = asker();
  const first = await pool.run({ ...base, askApproval, ...OTHER, prompt: later({ wait: 300, ask: publish }) });
  const r = await pool.run({ ...base, askApproval, approval: WIDE, prompt: later({ askIn: publish }, { during: 400 }) });
  assert.deepEqual([cards.length, answers(), loads(log), r.sessionId === first.sessionId, r.restarted], [0, [], 1, true, false]);
  await pool.run({ ...base, askApproval, approval: WIDE, prompt: '승인' });
  await pool.run({ ...base, askApproval, approval: '', prompt: '승인' });
  assert.deepEqual([loads(log), cards.length], [1, 1], '넓어지지 않는 말은 다시 열지 않음');
});

test('다시 열 때 에이전트가 답한 뒤에도 마저 보내는 지난 대화는 새 답에 섞이지 않음', async (t) => {
  const { pool, base, log } = onlyPool(t, { env: { FAKE_ACP_LATE_REPLAY: '1' } });
  await pool.run({ ...base, ...OTHER, prompt: '첫 말' });
  const r = await pool.run({ ...base, approval: WIDE, prompt: later({ during: 300 }) });
  assert.equal(loads(log), 1);
  assert.doesNotMatch(JSON.stringify(r), /지난 대화/);
});

test('세션을 이어 열지 못하는 에이전트는 닫지 않고 좁은 채로 물음', async (t) => {
  const { pool, base, log } = onlyPool(t, { env: { FAKE_ACP_NO_LOAD: '1' } });
  const { cards, askApproval } = asker();
  await pool.run({ ...base, askApproval, ...OTHER, prompt: '안녕' });
  const { a } = pool.map.get('s');
  const r = await pool.run({ ...base, askApproval, approval: WIDE, prompt: '승인' });
  assert.deepEqual([cards.length, pool.map.get('s').a === a, r.restarted, loads(log)], [1, true, false, 0]);
});

test('내 말이 뒷일의 결과를 받아 가면 다음 말부터 고른 방식대로 돎(G4)', async (t) => {
  const { pool, base } = onlyPool(t, { shape: 'gemini' });
  const { cards, askApproval } = asker();
  await pool.run({ ...base, askApproval, calm: true, noRemember: true, config: { mode: 'yolo' }, prompt: later(bgTool(), { wait: 40, u: say('백그라운드 작업이 끝났어요.') }) });
  await until(() => pool.woke === 1);
  const mine = () => pool.run({ ...base, askApproval, approval: WIDE, config: { mode: 'yolo' }, prompt: later({ askIn: publish }) });
  await mine();
  assert.equal(cards.length, 1);
  await mine();
  assert.deepEqual([cards.length, pool.settings('s').find((x) => x.id === 'mode').current], [1, 'yolo']);
});

test('살아 있는 되풀이 예약이 있으면 닫지 않고 좁은 채로, 지우면 다음 말에 풀림', async (t) => {
  const { pool, base } = onlyPool(t);
  const { cards, askApproval } = asker();
  const cron = (id, name, rawInput) => ({ first: call(id, 'completed', { title: name, kind: 'other', rawInput, rawOutput: { id: 'job1' } }) });
  const mine = (...steps) => pool.run({ ...base, askApproval, approval: WIDE, prompt: later(...steps, { askIn: publish }) });
  await pool.run({ ...base, askApproval, ...OTHER, prompt: later(cron('c1', 'CronCreate', { cron: '*/5 * * * *' }), { wait: 40, u: say('되풀이 첫 번째') }) });
  const { a } = pool.map.get('s');
  await until(() => pool.woke === 1);
  await pool.run({ ...base, askApproval, approval: WIDE, attach: true });
  await mine();
  await mine(cron('c2', 'CronDelete', { id: 'job1' }));
  assert.deepEqual([cards.length, pool.map.get('s').a === a], [2, true]);
  await mine();
  assert.deepEqual([cards.length, pool.map.get('s').a === a], [2, false]);
});

test('거절하거나 실패한 백그라운드 도구는 남은 뒷일로 세지 않음', async (t) => {
  const { pool, base, log } = onlyPool(t);
  const { cards, askApproval } = asker();
  await pool.run({ ...base, askApproval, ...OTHER, prompt: later({ first: call('f', 'failed', { rawInput: { run_in_background: true } }) }) });
  await pool.run({ ...base, askApproval, approval: WIDE, prompt: '승인' });
  assert.deepEqual([cards.length, loads(log)], [0, 1]);
});

test('좁힌 모드를 에이전트가 거절하는 사이 이어 한 일이 시작돼도 세션을 닫음(G6)', async (t) => {
  const { pool, base } = onlyPool(t, { shape: 'gemini' });
  const first = pool.run({ ...base, config: { mode: 'yolo' }, prompt: later({ during: 200 }, { wait: 20, u: call('t1', 'in_progress') }, { wait: 5000, mode: true }) });
  await until(() => pool.settings('s')?.find((x) => x.id === 'mode')?.current === 'yolo' && pool.busy('s'));
  const { peer } = pool.map.get('s').a;
  const request = peer.request.bind(peer);
  // 차례 뒤의 거절은 이어 한 일을 받는 차례가 시작된 뒤에
  const refusal = Promise.withResolvers();
  pool.settleMs = 60e3;
  peer.request = (method, ...rest) => (method === 'session/set_mode' ? (pool.busy('s') ? tick(200) : refusal.promise).then(() => { throw new Error('거절'); }) : request(method, ...rest));
  await pool.apply('s', { config: { mode: 'default' } });
  await first;
  await until(() => pool.woke === 1);
  const own = assert.rejects(pool.run({ ...base, attach: true }));
  await until(() => pool.busy('s'), '이어 한 일을 받음');
  refusal.resolve();
  await own;
  assert.equal(pool.map.has('s'), false);
});

test('남의 글이 든 차례의 뒷일을 내 말이 받아 가면 승인 요청이 없어도 남의 글로 적고, 다시 열면 풀림(G7·G8)', async (t) => {
  const { pool, base, log } = onlyPool(t);
  const { cards, askApproval } = asker();
  const kinds = [];
  const onForeign = (k) => kinds.push(k);
  await pool.run({ ...base, askApproval, noRemember: true, foreign: 'members', prompt: later({ wait: 40, u: say('남의 글에서 나온 결과') }) });
  await until(() => pool.woke === 1);
  await pool.run({ ...base, askApproval, onForeign, prompt: '내 말' });
  assert.deepEqual(kinds.splice(0), ['members']);
  await pool.run({ ...base, askApproval, onForeign, approval: WIDE, prompt: later(bgTool('mine'), { wait: 60, ask: publish }) });
  await until(() => pool.woke === 2);
  await pool.run({ ...base, askApproval, onForeign, approval: WIDE, attach: true });
  assert.deepEqual([kinds, cards.length, loads(log)], [[], 0, 1]);
});

test('묻지 않는 에이전트 모드를 새로 고르면, 지켜보던 흐름 차례 뒤에도 다시 열어 확인 카드를 거침', async (t) => {
  const { pool, base } = onlyPool(t, { shape: 'gemini' });
  const flow = { ...base, noRemember: true, foreign: 'members', watchWide: true, guardWide: true };
  await pool.run({ ...flow, prompt: '하나' });
  await assert.rejects(pool.run({ ...flow, config: { mode: 'yolo' }, prompt: '둘' }), { code: 'flow_gate' });
});

const LONG = 100; // 한도를 훌쩍 넘게 이어지는 글(40ms 마다 4초)
/** 이 프로세스 안에서 답하는 에이전트(흉내 시계로 앱의 기다림을 잴 때만): 차례를 끝낸 뒤 gap ms 마다 글을 count 번 보내요. ended: 차례를 끝낸 때들 */
function talker({ gap, count = LONG }) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, signalCode: null });
  const got = [], ended = [];
  const send = (o) => child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
  child.kill = () => { if (child.exitCode === null) { child.exitCode = 0; child.emit('exit', 0); } };
  child.stdin.on('data', (d) => {
    for (const { id, method } of String(d).trim().split('\n').map((l) => JSON.parse(l))) {
      got.push(method);
      if (id === undefined) continue;
      send({ id, result: { initialize: { protocolVersion: 1, agentCapabilities: {} }, 'session/new': { sessionId: 'k1' }, 'session/prompt': { stopReason: 'end_turn' } }[method] ?? {} });
      if (method !== 'session/prompt') continue;
      ended.push(Date.now());
      let left = count;
      const next = () => { if (child.exitCode !== null || left <= 0) return; left -= 1; send({ method: 'session/update', params: { sessionId: 'k1', update: say('조각 ') } }); setTimeout(next, gap); };
      setTimeout(next, gap);
    }
  });
  return { child, got, ended };
}

test('답 뒤에 글이 이어지면 기다림은 합쳐 한도까지만, 그 사이 멈추면 멈추라고 알리고 세션을 닫음(G5·G9)', () => onFakeTime(async () => {
  const open = (o) => {
    const a = talker(o), pool = new AcpPool({ spawnAgent: () => a.child });
    pool.woke = 0;
    pool.onOwnWork = () => { pool.woke += 1; return true; };
    return { ...a, pool, say: (more) => pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', prompt: '하나', ...more }) };
  };
  // 글이 멎으면 마지막 글부터 lateMs, 멎지 않으면 모두 합쳐 네 배까지만(20ms 마다 봄)
  for (const [count, from] of [[0, 100], [3, 220], [LONG, 400]]) {
    const x = open({ gap: 40, count });
    x.pool.lateMs = 100;
    const { text } = await x.say();
    const waited = Date.now() - x.ended[0];
    assert.ok(waited >= from && waited <= from + 25, `글 ${count}개: ${waited}ms`);
    const got = text.split('조각').length - 1;
    assert.ok(count === LONG ? got === 9 || got === 10 : got === count, `기다리는 동안 온 글만 이 답에(${got}개)`);
    assert.equal(x.pool.woke, 0);
    if (count === LONG) await until(() => x.pool.woke === 1, '그 뒤의 글은 이어 한 일');
    x.pool.closeAll();
  }
  const x = open({ gap: 40 });
  x.pool.lateMs = 1000;
  const ac = new AbortController();
  let done = false;
  const run = x.say({ signal: ac.signal }).finally(() => { done = true; });
  run.catch(() => {});
  await until(() => x.pool.map.get('s')?.a.after?.more);
  await tick(100);
  assert.equal(done, false);
  ac.abort();
  await assert.rejects(run, { code: 'stopped' });
  assert.deepEqual([x.pool.map.has('s'), x.pool.woke, x.got.at(-1)], [false, 0, 'session/cancel']);
}));

test('앱 조정부까지: 답 뒤에 글이 이어지는 동안 [중지]하면 다시 일하지 않음(G9)', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  s.pool.lateMs = 60e3; // [중지]하기 전에 스스로 끝나는 일이 없게
  const { key, chat } = await soloChat(s);
  let over = false;
  void chat(later(...Array.from({ length: 1500 }, () => ({ wait: 40, u: say('조각 ') })))).catch(() => null).finally(() => { over = true; });
  await until(() => s.pool.map.get(key)?.a.after?.more);
  s.orch.cancel(key);
  await until(() => over && !s.orch.running.has(key), '멈춤');
  await tick(400);
  assert.deepEqual([s.orch.running.has(key), s.pool.map.has(key), s.replies(key).filter((e) => e.auto).length], [false, false, 0]);
});

test('앱 조정부까지: [묻고 실행]한 흐름의 도구가 내 말 둘에 걸쳐도 카드가 뜸(R-G3)', async (t) => {
  const cards = [];
  const s = start({ desk: true, room: { aiOptions: { kimi: { approval: WIDE } } }, approval: async (a) => { if (a.kind === 'flowForeign') return 'run'; cards.push(a); return 'deny'; } });
  t.after(() => s.pool.closeAll());
  await s.openDesk();
  s.orch.pickedOptions = () => ({ approval: WIDE, config: {}, model: '' });
  const flow = s.flow(later({ during: 300 }, { wait: 5, u: call('t1', 'in_progress') }, { wait: 900, ask: publish }), { askTurn: true, gated: true });
  const mine = s.orch.chat(1, '첫째 말');
  await flow;
  await mine;
  await s.orch.chat(1, later({ during: 1200 }));
  await until(() => s.answers().length === 1);
  assert.deepEqual([cards.length, s.answers()], [1, ['no']]);
});

// ── 내 글만 있는 프로세스: 고른 방식이 남은 뒷일에도 바로 통하고, 다시 열거나 옛 방식으로 묻지 않아요
const modeAsk = { wait: 60, mode: true };

test('내 글만 있으면 앱의 방식을 넓히고 좁힌 것이 남은 뒷일에 바로 통함(다시 열지 않음)', async (t) => {
  const { pool, base, answers, log } = onlyPool(t);
  const { cards, askApproval } = asker();
  let now = '';
  const mine = (prompt) => pool.run({ ...base, askApproval, approval: now, approvalNow: () => now, prompt });
  await mine(later(bgTool(), { wait: 150, ask: publish }));
  now = WIDE;
  await mine(later({ during: 400 }));
  assert.deepEqual([cards.length, answers(), loads(log)], [0, ['yes'], 0]);
  await mine(later(bgTool('b2'), { wait: 150, ask: publish }));
  now = '';
  await mine(later({ during: 400 }));
  assert.deepEqual([cards.length, answers(), loads(log)], [1, ['yes', 'no'], 0]);
});

test('내 글만 있으면 도는 중에 방식을 바꿔도 다음 요청부터 바로 통하고, 이어 한 일도 지금 방식을 따름', async (t) => {
  const { pool, base } = onlyPool(t);
  const { cards, askApproval } = asker();
  let now = '';
  const run = (o) => pool.run({ ...base, askApproval, approval: '', approvalNow: () => now, ...o });
  const first = run({ prompt: later({ askIn: publish }, { during: 100 }, { askIn: publish }, { wait: 60, ask: publish }) });
  await until(() => cards.length === 1);
  now = WIDE;
  await first;
  await until(() => pool.woke === 1);
  await run({ attach: true });
  assert.equal(cards.length, 1);
});

test('내 글만 있으면 묻지 않는 에이전트 모드도 고른 순간 넣고, 도는 중에 좁힌 것도 바로 넣음', async (t) => {
  const { pool, base, log } = onlyPool(t, { shape: 'gemini' });
  const mode = () => pool.settings('s').find((x) => x.id === 'mode').current;
  await pool.run({ ...base, approval: '', prompt: later(bgTool()) });
  await pool.apply('s', { config: { mode: 'yolo' } });
  assert.equal(mode(), 'yolo');
  const run = pool.run({ ...base, config: { mode: 'yolo' }, prompt: later({ during: 400 }) });
  await until(() => pool.busy('s') && lines(log).filter((x) => x.method === 'session/prompt').length === 2);
  await pool.apply('s', { config: { mode: 'default' } });
  await until(() => mode() === 'default');
  assert.ok(pool.busy('s'));
  await run;
  assert.equal(loads(log), 0);
});

test('[실행]한 남의 글 차례 뒤: 앱의 방식은 그대로여도 YOLO 로 넓히면 뒷일에 넣지 않고, 내 말은 다시 열어 돎', async (t) => {
  const { pool, base, log } = onlyPool(t, { shape: 'gemini' });
  const { askApproval } = asker();
  const mode = () => pool.settings('s').find((x) => x.id === 'mode').current;
  await pool.run({ ...base, askApproval, ...OTHER, approval: WIDE, prompt: '일' });
  await pool.apply('s', { config: { mode: 'yolo' } });
  assert.equal(mode(), 'default');
  await pool.run({ ...base, askApproval, approval: WIDE, config: { mode: 'yolo' }, prompt: '내 말' });
  assert.deepEqual([mode(), loads(log)], ['yolo', 1]);
});

test('남의 글이 든 프로세스: 뒷일이 끝난 것을 도구 번호로 알면 다음 내 말부터 묻지 않음', async (t) => {
  const bg = (id, shell) => ({ first: call(id, 'completed', { rawInput: { command: 'npm run dev', run_in_background: true }, rawOutput: { output: `Command running in background with ID: ${shell}` } }) });
  const tool = (id, title, rawInput, output = '') => ({ first: call(id, 'completed', { title, rawInput, rawOutput: { output } }) });
  const cases = {
    '같은 차례에서 결과를 받음': [[bg('b', 'bash_1'), tool('o', 'TaskOutput', { task_id: 'bash_1' }, 'exit code 0')], 0],
    '아직 돈다고 함': [[bg('b', 'bash_1'), tool('o', 'TaskOutput', { task_id: 'bash_1' }, '<status>running</status>')], 1],
    '차례 뒤 그 도구의 갱신': [[bg('b', 'bash_1'), { wait: 30, u: { sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed' } }], 0],
    '둘의 끝을 한 글로 알림': [[bg('b', 'bash_1'), bg('c', 'bash_2'), { wait: 30, u: say('둘 다 끝났어요') }], 0],
    '하나만 끝났다고 이름을 대고 알림': [[bg('b', 'bash_1'), bg('c', 'bash_2'), { wait: 30, u: say('bash_1 이 끝났어요') }], 1],
    '도구 번호로 멈춤': [[bg('b', 'bash_1'), tool('k', 'KillShell', { shell_id: 'b' })], 0],
  };
  for (const [name, [steps, asks]] of Object.entries(cases)) {
    const { pool, base } = onlyPool(t);
    const { cards, askApproval } = asker();
    await pool.run({ ...base, askApproval, ...OTHER, prompt: later(...steps) });
    const { a } = pool.map.get('s');
    if (steps.some((x) => x.wait)) await until(() => a.own || !a.left, name); // 차례 뒤의 갱신이 닿을 때까지(글이면 이어 한 일로, 도구의 갱신이면 남은 뒷일에서 빠짐)
    if (a.own) await pool.run({ ...base, askApproval, approval: WIDE, attach: true });
    await pool.run({ ...base, askApproval, approval: WIDE, prompt: '승인' });
    assert.equal(cards.length, asks, name);
  }
});

test('"이 작업에서 똑같은 요청"은 "계속 승인"을 두지 않는 차례에 쓰지 않음', async (t) => {
  const { pool, base } = onlyPool(t);
  let asked = 0;
  const askApproval = async () => { asked++; return 'room'; };
  await pool.run({ ...base, askApproval, approval: '', prompt: later({ askIn: publish }) });
  await pool.run({ ...base, askApproval, approval: '', prompt: later({ askIn: publish }) });
  assert.equal(asked, 1);
  await pool.run({ ...base, askApproval, ...OTHER, prompt: later({ askIn: publish }) });
  assert.equal(asked, 2);
});

// ── 이어 열면 되살아나는 예약: 남의 글이 만든 것이면 좁은 규칙과 남의 글 표시도 되살아나요
const cronMade = (id, job, more = {}) => ({ first: call(id, 'completed', { title: 'CronCreate', kind: 'other', rawInput: { cron: '*/5 * * * *', prompt: '비밀 요청', ...more }, rawOutput: { output: `Scheduled job ${job}` } }) });
function keeping(pool, rows = new Map()) {
  pool.sessionRules = { get: (ai, sid) => rows.get(`${ai}:${sid}`) || null, set: (ai, sid, scope, row) => { if (row) rows.set(`${ai}:${sid}`, JSON.parse(JSON.stringify(row))); else rows.delete(`${ai}:${sid}`); } };
  return rows;
}

test('남의 글이 만든 예약은 프로세스가 닫혔다 이어 열려도 묻고, 남의 글로 적고, 지우면 풀림', async (t) => {
  const { pool, base, answers, log } = onlyPool(t, { env: { FAKE_ACP_REVIVE: JSON.stringify([{ wait: 500, ask: publish }]) } });
  const rows = keeping(pool);
  const { cards, askApproval } = asker();
  const kinds = [];
  const onForeign = (k) => kinds.push(k);
  const { sessionId } = await pool.run({ ...base, askApproval, ...OTHER, prompt: later(cronMade('c1', 'job7a')) });
  assert.equal(rows.size, 1);
  assert.doesNotMatch(JSON.stringify([...rows]), /비밀 요청/, '예약의 글은 저장하지 않음');
  pool.closeAll();
  const mine = (prompt, id = sessionId) => pool.run({ ...base, sessionId: id, askApproval, onForeign, approval: WIDE, prompt });
  await mine(later({ during: 800 }));
  assert.deepEqual([cards.length, answers(), kinds, loads(log)], [1, ['no'], ['members'], 1]);
  const drop = (id, job) => ({ first: call(id, 'completed', { title: 'CronDelete', kind: 'other', rawInput: { id: job } }) });
  await mine(later(drop('d1', 'job9z')));
  assert.equal(rows.size, 1, '다른 예약을 지움');
  await mine(later(drop('d2', 'job7a')));
  assert.equal(rows.size, 0);
  await mine('승인');
  assert.equal(cards.length, 1, '예약을 지우면 고른 방식대로');
  // 둘 가운데 하나를 지움: 번호를 모르는 남은 것까지 풀지 않음
  const silent = { first: call('c3', 'completed', { title: 'CronCreate', kind: 'other' }) };
  await pool.run({ ...base, askApproval, ...OTHER, prompt: later(cronMade('c2', 'job8b'), silent, drop('d3', 'job8b')) });
  assert.deepEqual([...rows.values()].map((r) => r.crons.map(([id]) => id)), [['c3']]);
});

test('내 글이 만든 예약은 이어 열려도 지금 고른 방식을 따르고, 한 번짜리 예약도 남의 글이면 저장함', async (t) => {
  const { pool, base, answers } = onlyPool(t, { env: { FAKE_ACP_REVIVE: JSON.stringify([{ wait: 500, ask: publish }]) } });
  const rows = keeping(pool);
  const { cards, askApproval } = asker();
  const { sessionId } = await pool.run({ ...base, askApproval, approval: '', prompt: later(cronMade('c1', 'job7a')) });
  assert.equal(rows.size, 0);
  pool.closeAll();
  await pool.run({ ...base, sessionId, askApproval, approval: WIDE, prompt: later({ during: 800 }) });
  assert.deepEqual([cards.length, answers()], [0, ['yes']]);
  await pool.run({ ...base, askApproval, ...OTHER, prompt: later(cronMade('c2', 'job8b', { recurring: false }), { wait: 30, u: say('참, 하나 더요.') }) });
  await until(() => pool.woke > 0 && pool.map.get('s').a.own);
  await pool.run({ ...base, askApproval, approval: WIDE, attach: true });
  assert.equal(rows.size, 1, '상관없는 글로 끝난 것으로 보지 않음');
});

test('앱 조정부까지: 남의 글이 만든 예약의 규칙은 홈 정보에 세션 번호로 남고, 채널이나 대화를 지우면 함께 지움', async (t) => {
  const cards = [];
  const s = start({ desk: true, room: { aiOptions: { kimi: { approval: '' } } }, approval: async (a) => { cards.push(a); return 'deny'; } });
  t.after(() => s.pool.closeAll());
  s.pool.sessionRules = s.store.sessionRules;
  await s.openDesk();
  s.orch.flowForeignKind = () => 'members';
  await s.flow(later(cronMade('c1', 'job7a')));
  s.pool.closeAll();
  const again = new SoloStore(s.store.dir);
  again.setScope('http://test.local', me.id);
  const [[id, row]] = Object.entries(again.load().sessionRules);
  assert.deepEqual([id.startsWith('kimi:'), row.scope, row.foreign, row.approval, row.yolo], [true, 'room:1', 'members', '', false]);
  again.dropRoomRules(1);
  assert.deepEqual(again.load().sessionRules, {});
  again.sessionRules.set('kimi', 'abc', 'solo:kimi:abc', row);
  again.forget('kimi', 'abc');
  assert.deepEqual(again.load().sessionRules, {});
});

// ── 다시 여는 사이의 [중지]와 이어 열기 실패
const prompts = (log) => lines(log).filter((x) => x.method === 'session/prompt').length;

test('다시 여는 동안 [중지]하면 말이 에이전트에 가지 않고 곧바로 끝남', async (t) => {
  /** 다시 여느라 기다리는 자리(wait)까지 간 뒤 멈춤 */
  const stop = async ({ env, wait, after = () => {} }) => {
    const x = onlyPool(t, { env });
    await x.pool.run({ ...x.base, ...OTHER, prompt: '첫 말' });
    const waiting = wait(x), ac = new AbortController();
    let over = false;
    const run = x.pool.run({ ...x.base, approval: WIDE, signal: ac.signal, prompt: '둘째 말' }).finally(() => { over = true; });
    run.catch(() => {});
    await until(waiting, '기다리는 자리');
    ac.abort();
    after();
    await until(() => over, '멈춤');
    await assert.rejects(run, { code: 'stopped' });
    return async () => { await tick(200); assert.deepEqual([prompts(x.log), x.pool.map.has('s')], [1, false]); };
  };
  // 앞 에이전트가 끝나길 기다리는 중: 끝나지 않았는데도 멈춤
  let old;
  const none = await stop({ env: { FAKE_ACP_SLOW_EXIT: '60000' }, wait: ({ kids }) => { [old] = kids; const had = old.listenerCount('exit'); return () => old.listenerCount('exit') > had + 1; } });
  const alive = old.exitCode === null && old.signalCode === null;
  old.kill('SIGKILL');
  assert.ok(alive, '앞 에이전트가 끝나기를 기다리지 않음');
  await none();
  const { pool, base, log } = onlyPool(t);
  await assert.rejects(pool.run({ ...base, signal: AbortSignal.abort(), prompt: '멈춘 말' }), { code: 'stopped' });
  assert.equal(prompts(log), 0);
  // 지난 대화가 마저 오길 기다리는 중(20ms 마다 봄): 다음에 볼 때 멈추고 더 기다리지 않음
  let held;
  await (await stop({ env: { FAKE_ACP_LATE_REPLAY: '1' }, wait: () => { held = heldTimers(t, 20); return () => held.size; }, after: () => held.fire() }))();
  assert.equal(held.size, 0);
});

test('넓히려고 다시 연 것이 실패하면 빈 대화로 넘어가지 않고, 이어질 글이 있으면 그것으로 이어 감', async (t) => {
  const { pool, base, log } = onlyPool(t, { env: { FAKE_ACP_LOAD_ERROR: '1' } });
  const news = () => lines(log).filter((x) => x.method === 'session/new').length;
  await pool.run({ ...base, ...OTHER, prompt: '첫 말' });
  await assert.rejects(pool.run({ ...base, approval: WIDE, prompt: '둘째 말' }), { friendly: true });
  assert.deepEqual([news(), prompts(log)], [1, 1]);
  await pool.run({ ...base, ...OTHER, prompt: '첫 말' });
  const r = await pool.run({ ...base, approval: WIDE, prompt: '둘째 말', fallbackPrompt: () => '앞 대화와 둘째 말' });
  assert.deepEqual([r.restarted, /앞 대화와 둘째 말/.test(JSON.stringify(lines(log).filter((x) => x.method === 'session/prompt').at(-1)))], [true, true]);
});

test('홈 대화도 세션을 이어 열지 못하면 앱의 기록으로 앞 대화를 넘김', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const { key, chat } = await soloChat(s);
  await chat('내 암호말은 파란 고래야');
  s.pool.closeAll();
  process.env.FAKE_ACP_LOAD_ERROR = '1';
  t.after(() => { delete process.env.FAKE_ACP_LOAD_ERROR; });
  await chat('암호말이 뭐였지?');
  const last = s.sent().at(-1);
  assert.match(last, /파란 고래/);
  assert.match(last, /암호말이 뭐였지\?/);
  assert.equal(s.replies(key).length, 2);
});

test('도는 도구나 예약이 있으면 서버가 늘어도 닫지 않고, 다음에 열 때 실음', async (t) => {
  const { pool, base } = onlyPool(t);
  await pool.run({ ...base, prompt: later(bgTool()) });
  const { a } = pool.map.get('s');
  await pool.run({ ...base, folderMcp: ['db'], prompt: '말' });
  assert.equal(pool.map.get('s').a, a);
  pool.close('s');
  await pool.run({ ...base, folderMcp: ['db'], prompt: '말' });
  assert.deepEqual(pool.map.get('s').a.folderMcp, ['db']);
});

test('말이 고른 값을 읽어 간 뒤 보내기 전에 바꾼 모드도 그 차례에 들어감(여는 사이, 이미 열린 세션, 앱 조정부)', async (t) => {
  const { pool, base } = onlyPool(t, { shape: 'gemini' });
  const mode = () => pool.settings('s').find((x) => x.id === 'mode').current;
  let now = 'default';
  const pick = (v) => { now = v; return pool.apply('s', { config: { mode: v } }); };
  const run = () => pool.run({ ...base, config: { mode: now }, optionsNow: () => ({ model: '', config: { mode: now } }), prompt: '말' });
  const first = run();
  await pick('yolo');
  await first;
  assert.equal(mode(), 'yolo');
  const stale = { ...base, config: { mode: 'yolo' }, optionsNow: () => ({ model: '', config: { mode: now } }), prompt: '말' };
  await pick('default');
  await pool.run(stale);
  assert.equal(mode(), 'default');
  const s = start({ desk: true });
  t.after(() => s.pool.closeAll());
  await s.openDesk();
  const seen = [];
  const real = s.pool.run.bind(s.pool);
  s.pool.run = (o) => { s.orch.pickedOptions = () => ({ model: '', config: { mode: 'x' }, approval: '' }); seen.push(o.optionsNow().config); return real(o); };
  await s.orch.chat(1, '안녕');
  const { chat } = await soloChat(s);
  await chat('안녕');
  assert.deepEqual([seen[0], typeof seen[1]], [{ mode: 'x' }, 'object']);
});

// ── 남의 글이 함께 든 내 말을 보낸 뒤, 에이전트가 뜨는 사이 묻지 않는 모드로 바꿈
/** 채널의 작업 공간. 방 정보를 room 으로 덮고, 확인 카드(flowForeign)에는 card 로, 명령 승인에는 거절로 답함 */
async function shared(t, room, card, before = () => {}) {
  const asked = [];
  const ASK = { approval: '', config: { mode: 'default' }, model: '' };
  const s = start({ desk: true, env: { FAKE_ACP_SHAPE: 'gemini', FAKE_ACP_OPEN_MS: '500' }, approval: async (a) => { asked.push(a.kind); return a.kind === 'flowForeign' ? card : 'deny'; } });
  t.after(() => s.pool.closeAll());
  s.pool.allowRisky = () => true;
  const api = s.orch.conn.api.bind(s.orch.conn);
  s.orch.conn.api = async (method, path, ...rest) => { const x = await api(method, path, ...rest); if (method === 'GET' && /^\/api\/rooms\/1(\?|$)/.test(path) && x?.room) Object.assign(x.room, room); return x; };
  await s.openDesk();
  before(s);
  let now = ASK;
  s.orch.pickedOptions = () => now;
  const pick = async (mode) => { now = { ...ASK, config: { mode } }; s.orch.store.setRoom(1, { aiOptions: { kimi: now } }); await s.orch.applyOptions('kimi'); return s.pool.apply('room:1', now); }; // main 의 설정 저장과 같은 차례
  await pick('default');
  const ran = () => lines(s.log).filter((x) => x.how).map((x) => (x.ran ? `${x.how}:${x.ran}` : 'refused'));
  const chat = async (tag, during = null) => {
    const opened = lines(s.log).filter((x) => x.method === 'session/new').length;
    const said = s.orch.chat(1, later({ actIn: tag })).then(() => '', (e) => e.message);
    if (during) { await until(() => lines(s.log).filter((x) => x.method === 'session/new').length > opened); await pick(during); }
    return said;
  };
  return { s, asked, ran, pick, chat };
}
const GUIDE = { aiGuide: '남이 올린 지침', aiGuideBy: 2 };

test('남의 지침·링크가 든 내 말을 보낸 직후 묻지 않는 모드로 바꾸면, 보내기 전에 확인 카드를 거침', async (t) => {
  for (const [name, room] of [['남의 지침', GUIDE], ['남의 링크', { link: 'https://example.com/a', linkBy: 2 }]]) {
    const w = await shared(t, room, 'run');
    await w.chat('one', 'yolo');
    assert.deepEqual([w.asked, w.ran(), w.s.sent().length], [['flowForeign'], ['yolo:one'], 1], `${name}: [실행]하면 고른 방식대로 한 번만 감`);
    await w.chat('two');
    assert.deepEqual([w.asked.length, w.ran()], [1, ['yolo:one', 'yolo:two']], `${name}: 같은 지침이면 다시 묻지 않음`);
  }
  const ask = await shared(t, GUIDE, 'ask');
  await ask.chat('one', 'yolo');
  assert.deepEqual([ask.asked, ask.ran()], [['flowForeign', 'command'], ['refused']], '[묻고 실행]');
  const no = await shared(t, GUIDE, 'deny');
  await no.chat('one', 'yolo');
  assert.deepEqual([no.asked, no.ran(), no.s.sent()], [['flowForeign'], [], []], '[취소]하면 보내지 않음');
  assert.equal(no.s.pool.busy('room:1'), false);
});

test('넘긴 그사이 일에 남의 글이 든 내 말도 뜨는 사이 넓히면 거절하지 않고 같은 확인 카드를 거침', async (t) => {
  const w = await shared(t, {}, 'run', (s) => s.workspaces.journal(1, { kind: 'turn', platform: 'codex', request: '일', foreign: 'members', summary: 'x', files: [] }));
  await w.chat('one', 'yolo');
  assert.deepEqual([w.asked, w.ran(), w.s.sent().length], [['flowForeign'], ['yolo:one'], 1]);
});

test('확인 카드를 [취소]하고 묻기로 되돌리면 같은 카드가 다시 뜨지 않고, 넓은 채이거나 다시 넓히면 뜸', async (t) => {
  for (const card of ['deny', 'ask', 'run']) {
    const w = await shared(t, GUIDE, card);
    await w.chat('one', 'yolo');
    assert.equal(w.asked[0], 'flowForeign', card);
    await w.pick('default');
    w.asked.length = 0;
    await w.chat('two');
    await w.chat('three');
    assert.deepEqual(w.asked, ['command', 'command'], `${card}: 묻기로 되돌린 뒤`);
  }
  const w = await shared(t, GUIDE, 'deny');
  w.s.orch.on('error', () => {});
  await w.chat('one', 'yolo');
  await w.chat('two');
  assert.deepEqual([w.asked, w.ran()], [['flowForeign', 'flowForeign'], []], '고른 것이 그대로 넓으면 [취소] 뒤에도 카드');
  await w.pick('default');
  await w.chat('three');
  assert.deepEqual([w.asked.at(-1), w.ran()], ['command', ['refused']]);
  await w.pick('yolo');
  await w.chat('four');
  assert.deepEqual([w.asked.at(-1), w.ran()], ['flowForeign', ['refused']], '다시 넓히면 카드');
});

test('본 값을 지운 뒤에도 에이전트가 실제로 묻지 않는 모드면, 내 말은 확인 카드를 거치고 흐름 작업은 보내지 않음', async (t) => {
  const w = await shared(t, GUIDE, 'deny');
  w.s.orch.on('error', () => {});
  await w.chat('zero'); // 세션을 엶(묻는 모드)
  await w.pick('yolo');
  const seen = [];
  w.s.orch.flowWide = async () => { seen.push(w.s.orch.acpWide.get('1:kimi')); return false; }; // 미리 보기가 틀려도 보내기 직전에 막는지
  w.asked.length = 0;
  for (const tag of ['one', 'two']) { await w.s.orch.applyOptions('kimi'); await w.chat(tag); }
  assert.deepEqual([w.asked, w.ran(), seen], [['flowForeign', 'flowForeign'], ['refused'], [undefined, undefined]]);
  await w.s.orch.applyOptions('kimi');
  await w.s.flow(`<flow_input_a1>\n남이 쓴 글\n</flow_input_a1>\n${later({ actIn: 'flow' })}`);
  assert.deepEqual([w.s.sent().length, w.ran(), w.s.orch.acpWide.get('1:kimi')], [1, ['refused'], true], '흐름 작업은 보내지 않고, 본 값을 다시 적어 [시작]이 카드로 이어 감');
});

test('내 글만 든 말이나 그대로 둔 방식에는 확인 카드를 새로 띄우지 않음', async (t) => {
  const mine = await shared(t, { aiGuide: '내 지침', aiGuideBy: 1 }, 'deny');
  await mine.chat('one', 'yolo');
  assert.deepEqual([mine.asked, mine.ran()], [[], ['yolo:one']]);
  const same = await shared(t, GUIDE, 'deny');
  await same.chat('one');
  assert.deepEqual([same.asked, same.ran()], [['command'], ['refused']]);
});

// ── 남의 글이 만든 예약이 남았는지: 확실히 지운 것을 볼 때만 풀어요
const step = (id, name, output = '', rawInput = {}, more = {}) => ({ first: call(id, 'completed', { title: name, name, kind: 'other', rawInput, ...(output ? { rawOutput: { output } } : {}), ...more }) });
/** 남의 글이 든 차례 하나에서 단계를 돌린 뒤 남았다고 아는 것 */
async function leftAfter(t, steps) {
  const { pool, base } = onlyPool(t);
  const rows = keeping(pool);
  await pool.run({ ...base, askApproval: asker().askApproval, ...OTHER, prompt: later(...steps) });
  const { a } = pool.map.get('s');
  const out = { crons: [...a.crons.keys()], back: a.back.size, saved: rows.size };
  pool.closeAll();
  return out;
}

test('열린 세션 목록이 답이 끝난 뒤에도 남은 일과 예약의 수를 함께 줌(떠나는 확인 창이 말함)', async (t) => {
  const { pool, base } = onlyPool(t);
  await pool.run({ ...base, askApproval: asker().askApproval, prompt: later(step('b1', 'shell', 'started', { run_in_background: true }), step('c1', 'CronCreate', 'Created job-1', { cron: '* * * * *' })) });
  assert.deepEqual(pool.open().map(([key, , left, n]) => [key, left, n]), [['s', true, { jobs: 1, repeats: 1 }]]);
  pool.closeAll();
});

test('예약은 만든 결과의 번호와 똑같은 번호를 지웠을 때만 지운 것으로 봄', async (t) => {
  const made = (id, out, input = { cron: '*/5 * * * *' }) => step(id, 'CronCreate', out, input);
  const drop = (id, out = 'ok') => step('d', 'CronDelete', out, { id });
  const cases = {
    '그것을 지움': [[made('c1', 'Created cron job a1b2c3'), drop('a1b2c3')], []],
    '결과가 JSON': [[step('c1', 'CronCreate', '', { cron: '* * * * *' }, { rawOutput: { id: 'nightly', next: '2026-12-26' } }), drop('nightly')], []],
    '글 속의 JSON': [[made('c1', '{"job_id":"nightly","next_run":2026}'), drop('nightly')], []],
    'id 라고 적은 글': [[made('c1', 'Next run 2026-12-26 09:00, job id: k7')], ['c1']],
    'id 라고 적은 짧은 번호를 지움': [[made('c1', 'Next run 2026-12-26 09:00, job id: k7'), drop('k7', '{"success":true,"error":null}')], []],
    '둘째 결과에 목록이 함께 옴': [[made('c1', 'Created job-1'), made('c2', 'Created job-2. Active jobs: job-1, job-2'), drop('job-1')], ['c2']],
    '결과에 적힌 시각의 숫자': [[made('c1', 'Created abcdef, next run 2026'), drop('2026')], ['c1']],
    '번호를 모르는 예약이 하나뿐인데 다른 번호를 지움': [[made('c1', 'Created abcdef'), drop('zzzzzz')], ['c1']],
    '실패를 글로만 알림': [[made('c1', 'Created cron job a1b2c3'), drop('a1b2c3', 'Error: permission denied')], ['c1']],
    '없는 번호라고 글로만 알림': [[made('c1', 'Created cron job a1b2c3'), drop('a1b2c3', 'No such job')], ['c1']],
    '실패를 값으로만 알림': [[made('c1', 'Created cron job a1b2c3'), step('d', 'CronDelete', '', { id: 'a1b2c3' }, { rawOutput: { success: false } })], ['c1']],
    '문장 속의 id': [[made('c1', 'The id is job7a'), drop('job7a')], []],
    '도는 간격의 숫자': [[made('c1', 'Runs every 300 seconds as job7a'), drop('job7a')], []],
    '붙여 적은 간격': [[made('c1', 'A 30-minute job, then every 12 hours: job7a'), drop('job7a')], []],
    '간격의 숫자를 지움': [[made('c1', 'Runs every 300 seconds'), drop('300')], ['c1']],
    '번호의 앞부분만 같음': [[made('c1', 'Created job-12'), drop('job-1')], ['c1']],
  };
  for (const [name, [steps, crons]] of Object.entries(cases)) {
    const left = await leftAfter(t, steps);
    assert.deepEqual([left.crons, left.saved], [crons, crons.length ? 1 : 0], name);
  }
});

test('이름이 다른 예약 도구도 예약으로 세고, 한 도구가 여러 일을 하면 하는 일로 가름', async (t) => {
  const input = { cron: '* * * * *' };
  const cases = {
    'Create scheduled task': [step('c1', '', 'ok', input, { title: 'Create scheduled task', name: undefined })],
    'mcp__scheduler__create': [step('c1', 'mcp__scheduler__create', 'ok', { when: 'tomorrow' })],
    'Remind me': [step('c1', '', 'ok', { recurring: true, text: 'x' }, { title: 'Remind me', name: undefined })],
    'cron 도구로 만듦': [step('c1', 'cron', 'Created a1b2c3', { action: 'create', ...input }), step('l', 'cron', 'a1b2c3', { action: 'list' }), step('x', 'mcp__scheduler__list', 'a1b2c3')],
  };
  for (const [name, steps] of Object.entries(cases)) assert.deepEqual((await leftAfter(t, steps)).crons, ['c1'], name);
  assert.deepEqual((await leftAfter(t, [...cases['cron 도구로 만듦'], step('d', 'cron', 'ok', { action: 'delete', id: 'a1b2c3' })])).crons, []);
  assert.deepEqual((await leftAfter(t, [step('c1', 'mcp__scheduler__create', '{"id":"nine"}', input), step('d', 'mcp__scheduler__delete', 'ok', { id: 'nine' })])).crons, []);
});

test('이름 없이 생각·수정으로 온 도구도 schedule 칸이 cron 모양이면 예약으로 세고, 보통 글이면 세지 않음', async (t) => {
  const crons = async (kind, schedule, more = {}) => (await leftAfter(t, [step('c1', '', 'ok', { schedule, ...more }, { title: 'CronCreate', name: undefined, kind })])).crons;
  for (const kind of ['think', 'edit']) {
    for (const schedule of ['*/5 * * * *', '0 9 * * MON-FRI', '0 0 1,15 * *', '30 0 9 * * 1', '@daily', '0 9 15W * ?', '0 18 ? * 5L', '0 0 9 * * ? 2027']) assert.deepEqual(await crons(kind, schedule), ['c1'], `${kind} ${schedule}`);
    for (const schedule of ['mon tue wed thu fri', '10 20 30 40 50', 'every Monday at nine in Seoul', 'Sprint 12 ends on 2026 12 26', '', ['*/5 * * * *'], { at: '9' }]) assert.deepEqual(await crons(kind, schedule), [], `${kind} ${JSON.stringify(schedule)}`);
    assert.deepEqual(await crons(kind, undefined, { path: 'cron.json', content: '{"schedule": "*/5 * * * *"}' }), [], `${kind}: 파일에 쓰는 글`);
  }
});

test('예약 모양: @이름·15W·5L·일곱 칸도 세고, * 나 ? 가 있으면 넉넉하게, 수와 요일만 늘어놓은 글은 자리에 맞을 때만 셈', () => {
  const yes = ['@daily', '@every 5m', '0 9 15W * ?', '0 0 LW * *', '0 0 L-3 * *', '0 18 ? * 5L', '0 18 ? * FRIL', '0 0 12 ? * MON#2 2026', '0 0 9 * * ? *', '0 0 0 1 1 ? 2026-2030', 'H/15 * * * *',
    '0 9 * * Monday', 'CRON_TZ=Asia/Seoul 0 9 * * *', 'cron(0 9 * * ? *)', 'rate(5 minutes)', '30 4 1 1 5', '0 9 1 jan mon', '0 24 * * *', '  0  9 * * 1  '];
  const no = ['mon tue wed thu fri', 'Mon Tue Wed Thu Fri Sat', '10 20 30 40 50', '9 10 11 12 13', '2026 12 26 9 0', 'jan feb mar apr may', '@team please check', '@dailyreport', 'daily', '9 to 5 on weekdays', '- * bullet * list', '* * *', 'see https://a.test/* and b', '', null, 5, ['* * * * *']];
  for (const x of yes) assert.equal(isCron(x), true, String(x));
  for (const x of no) assert.equal(isCron(x), false, String(x));
});

test('파일을 읽고 고치고 찾은 것은 제목이 예약처럼 보여도 남은 뒷일로 세지 않음', async (t) => {
  for (const [title, kind] of [['schedule.md', 'read'], ['cron.ts', 'edit'], ['scheduler/index.js', 'read'], ['background-image.css', 'read'], ['Monitoring the build', 'think'], ['Cron expression docs', 'fetch'], ['schedule', 'search'], ['monitor.sh', 'execute'], ['schedule.md', undefined]]) {
    assert.deepEqual(await leftAfter(t, [step('1', '', '', {}, { title, name: undefined, kind })]), { crons: [], back: 0, saved: 0 }, title);
  }
});

// ── 묻는지 알 수 없는 값(smart)과 묻지 않는 값(yolo)은 다른 칸: 앞에서 뒤로 가면 넓어진 것
const modeOf = (pool) => pool.settings('s').find((x) => x.id === 'mode').current;
const acts = (log) => lines(log).filter((x) => x.how).map((x) => [x.ran || x.refused, x.how]);

test('묻는지 알 수 없는 모드에서 [실행]한 남의 글이 뒷일이나 예약을 남기면, 묻지 않는 모드를 골라도 내 말 뒤까지 넓어지지 않음', async (t) => {
  for (const [name, left] of [['뒷일', bgTool()], ['예약', cronMade('c1', 'job7a')]]) {
    const { pool, base, log } = onlyPool(t, { shape: 'steps' });
    const { cards, askApproval } = asker();
    await pool.run({ ...base, askApproval, ...OTHER, config: { mode: 'smart' }, prompt: later(left, { wait: 300, act: 'left' }) });
    assert.equal(modeOf(pool), 'smart', name);
    await pool.apply('s', { config: { mode: 'yolo' } });
    assert.equal(modeOf(pool), 'smart', `${name}: 고른 직후`);
    await pool.run({ ...base, askApproval, config: { mode: 'yolo' }, prompt: later({ during: 600 }) });
    assert.notEqual(modeOf(pool), 'yolo', `${name}: 내 말 뒤`);
    assert.deepEqual([acts(log), cards.length, loads(log)], [[['left', 'answer']], 1, 0], name);
  }
});

test('묻는지 알 수 없는 모드에서 남은 예약은 이어 열어도, 에이전트가 묻지 않는 모드로 열려도 넓어지지 않음', async (t) => {
  for (const boot of ['ask', 'yolo']) for (const pick of ['smart', 'yolo']) {
    const { pool, base, log } = onlyPool(t, { shape: 'steps', env: { FAKE_ACP_BOOT_MODE: boot, FAKE_ACP_REVIVE: JSON.stringify([{ wait: 500, act: 'left' }]) } });
    keeping(pool);
    const { cards, askApproval } = asker();
    const { sessionId } = await pool.run({ ...base, askApproval, ...OTHER, config: { mode: 'smart' }, prompt: later(cronMade('c1', 'job7a')) });
    pool.closeAll();
    await pool.run({ ...base, sessionId, askApproval, config: { mode: pick }, prompt: later({ during: 800 }) });
    assert.deepEqual([acts(log), cards.length, modeOf(pool) === 'yolo'], [[['left', 'answer']], 1, false], `${boot} ${pick}`);
  }
});

test('남은 것이 없으면 고른 모드가 다음 내 말에 그대로 들어가고, 묻지 않는 모드에서 [실행]한 것은 그대로 둠', async (t) => {
  const none = onlyPool(t, { shape: 'steps' });
  await none.pool.run({ ...none.base, ...OTHER, config: { mode: 'smart' }, prompt: '일' });
  await none.pool.run({ ...none.base, config: { mode: 'yolo' }, prompt: '내 말' });
  assert.deepEqual([modeOf(none.pool), loads(none.log)], ['yolo', 1]);
  const ran = onlyPool(t, { shape: 'steps' });
  await ran.pool.run({ ...ran.base, ...OTHER, config: { mode: 'yolo' }, prompt: later(bgTool()) });
  await ran.pool.run({ ...ran.base, config: { mode: 'yolo' }, prompt: '내 말' });
  assert.deepEqual([modeOf(ran.pool), loads(ran.log)], ['yolo', 0]);
});

test('칸이 하나뿐이던 때에 저장한 규칙은 좁은 쪽으로 읽음: 묻지 않는 모드를 허락한 것으로 보지 않음', async (t) => {
  for (const yolo of [true, false]) {
    const { pool, base, log } = onlyPool(t, { shape: 'steps', env: { FAKE_ACP_REVIVE: JSON.stringify([{ wait: 500, act: 'left' }]) } });
    const rows = keeping(pool);
    rows.set('kimi:old', { ...OTHER, yolo, crons: [['c1', ['job7a']]], scope: 's' });
    const { cards, askApproval } = asker();
    await pool.run({ ...base, sessionId: 'old', askApproval, config: { mode: 'yolo' }, prompt: later({ during: 800 }) });
    assert.deepEqual([acts(log), cards.length, rows.get('kimi:old').yolo], [[['left', 'answer']], 1, false], String(yolo));
  }
});

// ── 홈 목록이 깨져 예약의 승인 규칙을 모를 때(soloStore.sessionRules 의 lost)
/** 남의 글이 만든 예약이 되살아나는 풀과 실제 홈 목록. broke: 목록 파일을 깨뜨리고 앱을 다시 켬 */
function listed(t, answer) {
  const { pool, base, answers, log } = onlyPool(t, { env: { FAKE_ACP_REVIVE: JSON.stringify([{ wait: 300, ask: publish }]) } });
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-own-list-'));
  const cards = [];
  const reopen = () => { pool.closeAll(); const store = new SoloStore(dir); store.setScope('http://test.local', me.id); pool.sessionRules = store.sessionRules; return store; };
  const say = (sessionId, o = {}) => pool.run({ ...base, sessionId, askApproval: async (c) => { cards.push(c); return answer(cards.length); }, approval: WIDE, prompt: later({ during: 600 }), ...o });
  return { pool, answers, log, cards, reopen, say, broke: (damage) => { const store = reopen(); store.touchFolder('/w'); const { file } = store; writeFileSync(file, damage(readFileSync(file, 'utf8'))); return reopen(); } };
}

test('홈 목록의 끝이 잘려도 남의 글이 만든 예약은 이어 열어 카드로 묻고, 규칙이 없던 대화에는 카드가 없음', async (t) => {
  const s = listed(t, () => 'deny');
  s.reopen();
  const { sessionId: plain } = await s.say('', { prompt: '내 말' });
  s.pool.closeAll();
  const { sessionId } = await s.say('', { ...OTHER, prompt: later(cronMade('c1', 'job7a')) });
  s.broke((text) => text.slice(0, -1));
  await s.say(sessionId);
  assert.deepEqual([s.cards.length, s.answers()], [1, ['no']]);
  s.pool.closeAll();
  await s.say(plain);
  assert.deepEqual([s.cards.length, s.answers()], [1, ['no', 'yes']]);
});

test('규칙을 되읽지 못한 대화는 좁게 이어 엶: 거절하면 그대로 묻고, 한 번 승인하면 다음 말부터 고른 방식대로', async (t) => {
  const s = listed(t, (n) => (n < 3 ? 'deny' : 'once'));
  s.reopen();
  const { sessionId } = await s.say('', { ...OTHER, prompt: later(cronMade('c1', 'job7a')) });
  s.broke(() => '{"sess');
  await s.say(sessionId);
  assert.deepEqual([s.cards.length, s.cards[0].noRemember, s.answers()], [1, true, ['no']]);
  await s.say(sessionId, { prompt: later({ askIn: publish }) });
  assert.deepEqual([s.cards.length, loads(s.log)], [2, 1], '모르는 동안 말마다 다시 열지 않음');
  s.reopen();
  await s.say(sessionId);
  assert.deepEqual([s.cards.length, s.answers()], [3, ['no', 'yes']], '앱을 다시 켜도 답하기 전에는 물음');
  await s.say(sessionId);
  s.reopen();
  await s.say(sessionId);
  assert.deepEqual([s.cards.length, s.answers()], [3, ['no', 'yes', 'yes', 'yes']]);
});

test('목록이 깨진 뒤 새로 연 대화에는 카드가 새로 뜨지 않고, 내 글로 만든 예약은 승인한 뒤 묶이지 않음', async (t) => {
  const s = listed(t, () => 'once');
  const store = s.broke(() => '{"sess');
  const { sessionId } = await s.say('', { prompt: '첫 말' });
  s.reopen();
  await s.say(sessionId);
  assert.deepEqual([s.cards.length, s.answers()], [0, ['yes']]);
  s.reopen();
  await s.say('older', { prompt: later({ askIn: publish }, cronMade('c1', 'job7a')) });
  assert.equal(s.cards.length > 0, true);
  const before = s.cards.length;
  assert.deepEqual(s.reopen().load().sessionRules, {});
  await s.say('older');
  assert.equal(s.cards.length, before);
  assert.ok(store.file);
});

test('모르는 대화에서 돈 남의 글이 만든 예약은 승인한 뒤에도 규칙으로 남음', async (t) => {
  const s = listed(t, () => 'once');
  s.broke(() => '{"sess');
  await s.say('older', { ...OTHER, prompt: later(cronMade('c1', 'job7a'), { askIn: publish }) });
  const [row] = Object.values(s.reopen().load().sessionRules);
  assert.deepEqual([row?.foreign, row?.crons.map(([id]) => id)], ['members', ['c1']]);
});

test('모르는 대화는 묻지 않는 모드로 열려도 묻는 값으로 두고, 승인한 다음 말부터 고른 모드로 돎', async (t) => {
  const { pool, base, log } = onlyPool(t, { shape: 'steps', env: { FAKE_ACP_BOOT_MODE: 'yolo' } });
  let lost = true;
  pool.sessionRules = { get: () => (lost ? { lost: true } : null), set: (_ai, _sid, _scope, row) => { lost = !!row; } };
  const say = () => pool.run({ ...base, sessionId: 'older', askApproval: async () => 'once', config: { mode: 'yolo' }, prompt: later({ actIn: 'x' }) });
  await say();
  await say();
  assert.deepEqual([acts(log), modeOf(pool)], [[['x', 'answer'], ['x', 'yolo']], 'yolo']);
});

test('이어 한 일의 비용은 그 일의 줄에만: 0 이 되지도, 다음 답에 다시 얹히지도 않는다', async (t) => {
  const { pool, base } = onlyPool(t);
  const cost = (amount) => ({ ...usage, cost: { amount, currency: 'USD' } });
  const ask = async (amount, sessionId) => pool.run({ ...base, sessionId, prompt: `사용량:${JSON.stringify(cost(amount))}`, askApproval: async () => 'deny' });
  const { sessionId, usage: first } = await ask(0.01);
  assert.equal(first.cost, 0.01);
  await pool.run({ ...base, sessionId, prompt: later({ wait: 30 }, { u: cost(0.03) }, { u: say('이어서 했어요.') }, { u: cost(0.04) }) });
  await until(() => pool.woke > 0 && pool.map.get('s').a.cost === 0.04, '이어 한 일');
  assert.equal((await pool.run({ ...base, attach: true })).usage.cost, 0.03);
  assert.equal((await ask(0.05, sessionId)).usage.cost, 0.01);
});
