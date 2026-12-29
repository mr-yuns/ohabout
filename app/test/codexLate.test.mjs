// Codex: 앞 차례가 끝난 뒤에도 도는 보조 에이전트(S2A-26·27). 실제 runCodex·조정부를 가짜 app-server(support/fake-codex.cjs 의 late-child)에 이어 봅니다. 실제 AI 는 돌지 않아요.
// 작업판의 도는 줄 · 끝난 결과와 고친 파일(되돌리기) · 뒤늦은 승인 카드 · 하나만 멈추기 · 앱 끄기·로그아웃·동의 철회·삭제 때 남지 않음
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { heldTimers } from './support/heldTimers.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { setLocation } from '../electron/ai/locate.mjs';
import { codexState, runCodex, setCodexTimeouts, stopCodex } from '../electron/ai/codex.mjs';
import { ChildOrigins } from '../electron/ai/codexOrigin.mjs';
import { CodexCommands, commandCut } from '../electron/ai/codexCommands.mjs';
import { undoRestore } from '../electron/undo.mjs';
import { autoNote, boardOf, partTaskState } from '../src/lib/aiTasks.js';
import { slimEntry, slimPart, slimRow } from '../electron/remoteAi.mjs';
import { t as tr } from '../core/i18n/index.mjs';
import { liveAgents } from '../src/lib/turnProgress.js';
import { askHomes } from '../src/lib/askRows.js';
import { sessionSlot } from '../electron/aiSession.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = mkdtempSync(join(tmpdir(), 'ohabout-late-'));
const fake = join(home, 'codex');
writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
chmodSync(fake, 0o755);
setLocation('codex', fake);
const INFO_MS = 20e3; // 앱의 조회 제한 시간 그대로(시험이 이만큼 기다리는 일은 없음: rewound 가 그 타이머를 붙잡아 직접 지나게 함)
setCodexTimeouts({ infoMs: INFO_MS });
after(() => { stopCodex(); rmSync(home, { recursive: true, force: true }); });

let seq = 0;
/** late: FAKE_CODEX_LATE(때에 'go' 같은 이름을 주면 now(이름) 을 부를 때 함) · ask: 승인 창의 답을 정하는 함수(카드가 닫히는 signal 을 함께 받음) */
async function start(t, late, { ask = async () => 'deny', options = null, codexApi = { terminals: async () => [] } } = {}) {
  stopCodex();
  const dir = join(home, `t${++seq}`), work = join(dir, 'work'), log = join(dir, 'log');
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'a.txt'), 'old');
  writeFileSync(log, '');
  Object.assign(process.env, { FAKE_CODEX_MODE: 'late-child', FAKE_CODEX_LATE: JSON.stringify(late), FAKE_CODEX_LOG: log, FAKE_CWD: work });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'codex' }], flow: false, title: '주문' });
  const disk = fakeDisk({});
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const cards = [];
  const orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(dir, 'undo'),
    askApproval: (req) => {
      const card = { req, open: true };
      cards.push(card);
      const closed = new Promise((done) => { if (req.signal?.aborted) done('deny'); else req.signal?.addEventListener('abort', () => done('deny'), { once: true }); });
      return Promise.race([ask(req, cards.length), closed]).finally(() => { card.open = false; });
    },
    deps: {
      store: disk.store, logs: disk.logs, runners: { codex: runCodex }, codexApi,
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [], codexDelete: async () => {}, codexArchive: async () => {} }, home: dir, confirm: async () => ({ ok: true }) },
    },
  });
  orch.on('error', () => {});
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  t.after(() => { orch.stop(); stopCodex(); });
  const key = await orch.solo.create('codex', work);
  if (options) store.put(key, { options });
  const say = async (text) => orch.solo.chat(await orch.solo.prepare(key), text);
  return {
    pick: async (next) => { store.put(key, { options: next }); await orch.applyOptions('codex'); },
    orch, key, work, cards, say, store, server, undo: join(dir, 'undo'), file: join(work, 'b.txt'),
    rows: (scope = key) => (orch.live.extra(scope).tasks || []).filter((x) => x.kind === 'agent'),
    entries: () => orch.solo.logs.readLog(key),
    reply: () => orch.solo.logs.readLog(key).find((e) => e.type === 'ai' && e.text === '띄움'),
    log: () => readFileSync(log, 'utf8'),
    now: (name) => writeFileSync(`${log}.${name}`, ''), // 가짜에게 지금 하라는 신호
    // 채널들이 함께 쓰는 app-server 에서 채널 하나의 차례(실행부를 바로 부름)
    run: (scope, more = {}, lateOpts = {}) => {
      const parts = [];
      const p = runCodex({ mode: 'chat', cwd: work, prompt: '일', aiOptions: {}, askApproval: async () => 'deny', signal: new AbortController().signal, late: orch.codexLateFor(scope, { parts: (x) => parts.push(...x), ...lateOpts }), ...more });
      return Object.assign(p, { parts });
    },
  };
}
const never = () => new Promise(() => {});
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

test('앞 차례가 끝나도 도는 줄이 작업판에 남고, 끝나면 결과와 고친 파일(되돌리기)이 대화에 나옴', async (t) => {
  const x = await start(t, { delay: 'go' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  assert.equal(x.orch.running.has(x.key), false, '차례는 끝남');
  const [row] = x.rows();
  assert.deepEqual([row?.kind, row?.state, row?.title], ['agent', 'running', 'writer']);
  const part = x.reply().parts.find((p) => p.group === 'agent');
  assert.equal(row.toolUseId, part.id, '작업판 줄과 대화의 줄이 같은 것');
  assert.deepEqual([part.status, part.task.state], ['done', 'running'], '맡기기는 끝났고 일은 도는 중');
  assert.equal(liveAgents(x.reply().parts, { board: x.rows(), boardKnown: true }), 1, '하나로 셈');
  assert.equal(x.orch.busyRooms().find((r) => r.roomId === x.key)?.tasks, 1, '끄기 전에 알림');
  assert.ok(x.orch.solo.busyKeys().has(x.key), '목록에서도 일하는 중');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  assert.equal(readFileSync(x.file, 'utf8'), '하나\n');
  const kids = x.reply().parts.filter((p) => p.parent === part.id);
  assert.ok(kids.some((p) => p.kind === 'diff' && p.status === 'done'), '고친 파일이 그 줄 아래에');
  assert.ok(kids.some((p) => p.kind === 'text' && p.text === 'b.txt 에 썼어요.'));
  assert.equal(x.rows()[0].result, 'b.txt 에 썼어요.');
  await until(() => x.entries().some((e) => e.autoTask === 'writer'), 2000);
  const said = x.entries().find((e) => e.autoTask === 'writer');
  assert.deepEqual([said.auto, said.text], [true, 'b.txt 에 썼어요.'], 'Claude 의 백그라운드 결과와 같은 모양의 답');
  await until(() => x.entries().some((e) => e.auto === 'edit'), 9000);
  const edit = x.entries().find((e) => e.auto === 'edit');
  assert.deepEqual([edit.bg.task, edit.bg.files], ['writer', ['b.txt']]);
  undoRestore(x.undo, edit.undo.id);
  assert.equal(existsSync(x.file), false, '되돌리면 만든 파일이 없어짐');
  assert.equal(x.orch.solo.busyKeys().has(x.key), false);
});

test('뒤늦은 승인 요청은 카드로 묻고, 답대로 함. 기다리는 동안 그 줄은 승인 기다리는 중', async (t) => {
  let answer;
  const x = await start(t, { ask: true, delay: 'go' }, { ask: () => new Promise((done) => { answer = done; }) });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.cards.length === 1, 4000);
  assert.match(JSON.stringify(x.cards[0].req), /b\.txt/, '무엇을 쓰는지 보임');
  assert.equal(x.cards[0].req.roomId, x.key);
  await until(() => x.rows()[0]?.state === 'waiting');
  answer('once');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  assert.match(x.log(), /answer:\{"decision":"accept"\}/);
  assert.equal(readFileSync(x.file, 'utf8'), '하나\n');
});

test('카드가 떠 있는 사이 앞 차례가 끝나도 거절로 답하지 않고 이어서 물음', async (t) => {
  const x = await start(t, { ask: true, early: 'end' }, { ask: (_req, n) => (n === 1 ? never() : new Promise((done) => { setTimeout(done, 50, 'once'); })) });
  const said = x.say('보조 에이전트를 띄우고 기다리지 마');
  await until(() => x.cards.length === 1, '첫 카드');
  x.now('end');
  await said;
  await until(() => x.rows()[0]?.state === 'done', 4000);
  assert.equal(x.cards.length, 2);
  assert.equal(x.cards[0].open, false);
  assert.match(x.log(), /answer:\{"decision":"accept"\}/);
  assert.doesNotMatch(x.log(), /decline/);
  await until(() => x.entries().some((e) => e.auto === 'edit'), 9000);
  undoRestore(x.undo, x.entries().find((e) => e.auto === 'edit').undo.id);
  assert.equal(existsSync(x.file), false, '차례에 걸친 고침도 되돌려짐');
});

test('보조 에이전트가 맡긴 보조 에이전트의 물음도 그 대화의 카드로', async (t) => {
  const x = await start(t, { ask: true, nested: true, delay: 'go' }, { ask: async () => 'once' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => /answer:/.test(x.log()), 4000);
  assert.match(x.log(), /answer:\{"decision":"accept"\}/);
  assert.match(JSON.stringify(x.cards[0].req), /b\.txt/);
});

test('맡긴 보조 에이전트가 먼저 끝나도 그 아래에서 도는 것이 있으면 줄은 계속 도는 중. 아래가 끝나면 끝남', async (t) => {
  const x = await start(t, { deep: true, delay: 'go' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await new Promise((done) => { setTimeout(done, 200); });
  assert.deepEqual(x.rows().map((r) => r.state), ['running'], '자식은 끝났지만 손자가 도는 중');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  assert.equal(existsSync(x.file), true);
  assert.equal(codexState().late, 0);
});

for (const [name, end] of [['멈추기', (x) => x.orch.stopTask(x.key, x.rows()[0].id)], ['로그아웃', (x) => x.orch.setUser(null)]]) {
  test(`${name}: 보조 에이전트가 맡긴 보조 에이전트도 함께 멈춤`, async (t) => {
    const x = await start(t, { deep: true, hold: true, ask: true, delay: 'go' }, { ask: never });
    await x.say('보조 에이전트를 띄우고 기다리지 마');
    x.now('go');
    await until(() => x.cards.length === 1, 4000);
    await new Promise((done) => { setTimeout(done, 100); });
    await end(x);
    await until(() => /interrupt:t1-child-child:deep-turn/.test(x.log()), 4000);
    await until(() => !x.cards[0].open);
    assert.equal(x.rows().some((r) => ['running', 'waiting'].includes(r.state)), false);
    assert.equal(codexState().late, 0);
    assert.equal(existsSync(x.file), false);
  });
}

test('물을 곳을 끝내 모르는 요청: 거절한 것처럼 조용히 넘기지 않고 묻지 못했다고 알림', async (t) => {
  const x = await start(t, { ask: true, stray: true, delay: 'go' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  const said = tr('agents.codex.askMissed');
  await until(() => x.reply().parts.some((p) => p.kind === 'notice' && p.text === said), 4000);
  assert.equal(x.cards.length, 0);
});

test('차례 안에서 보조 에이전트가 고친 파일도 승인 카드에 내용이 보이고 그 답에서 되돌려짐', async (t) => {
  const x = await start(t, { ask: true, early: 'end' }, { ask: async () => 'once' });
  const said = x.say('보조 에이전트를 띄워 줘');
  await until(() => existsSync(x.file), '파일을 씀');
  x.now('end');
  await said;
  assert.match(JSON.stringify(x.cards[0].req), /b\.txt/);
  // 승인은 그 보조 에이전트가 고친 파일의 줄로 들어가요: 번호 앞에 그 에이전트 칸의 번호가 붙어요(정함 151)
  const parts = x.reply().parts, edit = parts.find((p) => p.kind === 'diff');
  assert.ok(edit.parent, JSON.stringify(edit));
  assert.deepEqual([...askHomes([...parts, { id: 'a1', kind: 'approval', tool: 'x', state: 'once', call: x.cards[0].req.call }]).values()], [[edit.id]]);
  const undo = x.reply().undo;
  assert.deepEqual(undo?.files, ['b.txt']);
  undoRestore(x.undo, undo.id);
  assert.equal(existsSync(x.file), false);
});

test('채널의 내 작업에서도 같음: 도는 줄·카드·결과·되돌리기', async (t) => {
  const x = await start(t, { ask: true, delay: 'go' }, { ask: async () => 'once' });
  const room = 1, logs = () => x.orch.logs.readLog(room);
  x.orch.store.setRoom(room, { folder: x.work });
  await x.orch.chat(room, '보조 에이전트를 띄우고 기다리지 마');
  const rows = () => (x.orch.live.extra(room).tasks || []).filter((r) => r.kind === 'agent');
  assert.equal(rows()[0]?.state, 'running');
  x.now('go');
  await until(() => rows()[0]?.state === 'done', 4000);
  assert.equal(x.cards[0].req.roomId, room);
  await until(() => logs().some((e) => e.autoTask === 'writer') && logs().some((e) => e.auto === 'edit'), 9000);
  undoRestore(x.undo, logs().find((e) => e.auto === 'edit').undo.id);
  assert.equal(existsSync(x.file), false);
});

test('다른 사람의 글이 든 차례가 남긴 보조 에이전트의 물음에는 오래 남는 허락을 두지 않음', async (t) => {
  const x = await start(t, {}, { ask: async () => 'once' });
  for (const noRemember of [true, false]) {
    const slot = x.orch.codexLateFor(x.key, { noRemember })({ threadId: 'p', agents: [], stop: async () => {}, close: async () => {} });
    assert.equal(await slot.ports.askApproval({ ai: 'codex', tool: '명령', kind: 'command', command: 'ls', signal: new AbortController().signal }), 'once');
  }
  assert.deepEqual(x.cards.map((c) => !!c.req.noRemember), [true, false]);
});

test('작업판의 [멈추기]: 그 보조 에이전트에만 interrupt 를 보내고 멈춤으로 닫음. 기다리던 카드도 닫힘', async (t) => {
  const x = await start(t, { ask: true, hold: true, delay: 'go' }, { ask: never });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.cards.length === 1, 4000);
  assert.equal(await x.orch.stopTask(x.key, x.rows()[0].id), true);
  await until(() => x.rows()[0]?.state === 'stopped', 4000);
  assert.match(x.log(), /interrupt:t1-child:sub-turn/);
  await until(() => !x.cards[0].open);
  assert.equal(x.reply().parts.find((p) => p.group === 'agent').task.state, 'stopped');
  assert.equal(await x.orch.stopTask(x.key, x.rows()[0].id), true, '이미 멈춘 것은 조용히');
  assert.equal(existsSync(x.file), false);
});

test('다음 말을 하는 동안에도 앞에서 띄운 것이 이어서 돌고, 그 결과는 처음 답의 줄에', async (t) => {
  const x = await start(t, { delay: 'go' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await x.say('다른 이야기');
  assert.equal(x.rows()[0]?.state, 'running');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  const part = x.reply().parts.find((p) => p.group === 'agent');
  assert.equal(part.task.state, 'completed');
  assert.ok(x.reply().parts.some((p) => p.parent === part.id && p.kind === 'diff'));
});

test('새 차례가 그 보조 에이전트에게 일을 더 맡기면 새 차례의 줄이 이어 맡고, 둘로 세지 않음', async (t) => {
  const x = await start(t, { delay: 'go', again: true }); // 앞서 맡긴 일이 둘째 말보다 먼저 끝나면 다른 경우예요(바로 아래 시험)
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await x.say('하나 더 시켜 줘');
  const next = x.entries().findLast((e) => e.type === 'ai');
  const part = next.parts.find((p) => p.group === 'agent');
  assert.equal(next.text, '더 시킴');
  assert.deepEqual([x.rows().length, x.rows()[0]?.toolUseId, x.rows()[0]?.state], [1, part.id, 'running']);
  assert.equal(x.reply().parts.find((p) => p.group === 'agent').task.state, 'completed', '앞의 줄은 닫힘');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  assert.equal(x.entries().filter((e) => e.autoTask).length, 1, '결과도 한 번만');
});

test('이미 끝난 보조 에이전트에게 다음 차례가 일을 더 시키면 그 차례의 줄로 다시 보이고 멈출 수 있음', async (t) => {
  const x = await start(t, { delay: 'go', poke: true });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  await x.say('하나 더 시켜 줘');
  const part = x.entries().findLast((e) => e.type === 'ai' && e.text === '더 시킴').parts.find((p) => p.group === 'agent');
  assert.deepEqual([x.rows().length, x.rows()[0]?.state, x.rows()[0]?.toolUseId], [1, 'running', part?.id]);
  await x.orch.stopTask(x.key, x.rows()[0].id);
  await until(() => x.rows()[0]?.state === 'stopped', 4000);
  assert.match(x.log(), /interrupt:t1-child:sub-turn-2/);
});

test('끝났다는 소식 없이 쉬는 보조 에이전트는 계속 도는 것으로 남지 않음', async (t) => {
  setCodexTimeouts({ lateCheckMs: 300 });
  t.after(() => setCodexTimeouts({ lateCheckMs: 60e3 }));
  const x = await start(t, { delay: 'go', silent: true });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  assert.equal(x.rows()[0]?.state, 'running');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
});

for (const [name, end] of [
  ['앱 끄기', (x) => x.orch.stopForQuit(30e3)],
  ['로그아웃', (x) => x.orch.setUser(null)],
  ['동의 철회', (x) => x.orch.withdraw({ grants: [], off: [{ provider: 'codex', scope: 'private', roomId: null, version: 1 }] })],
  ['연결 끊기', (x) => x.orch.disconnectPlatform('codex')],
  ['작업 삭제', (x) => x.orch.solo.manageOne('delete', x.key)],
  ['작업 보관', (x) => x.orch.solo.manageOne('archive', x.key)],
]) test(`${name}: 뒤에서 돌던 보조 에이전트를 실제로 멈추고 도는 줄을 남기지 않음`, async (t) => {
  const x = await start(t, { ask: true, hold: true, delay: 'go' }, { ask: never });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.cards.length === 1, 4000);
  const reply = x.reply();
  await end(x);
  await until(() => /interrupt:t1-child:sub-turn/.test(x.log()), 4000);
  await until(() => !x.cards[0].open);
  assert.equal(x.rows().some((r) => ['running', 'waiting'].includes(r.state)), false);
  assert.equal(existsSync(x.file), false);
  assert.equal(x.orch.busyRooms().length, 0);
  assert.equal(codexState().late, 0, '듣는 것도 남지 않음');
  if (name === '동의 철회') assert.ok(x.entries().some((e) => e.type === 'error' && e.stopped), '까닭을 남김');
  if (name === '앱 끄기' || name === '동의 철회') assert.equal(x.reply().parts.find((p) => p.group === 'agent').task.state, 'stopped', '기록에도 멈춤');
  assert.ok(reply);
});

test('차례가 오류로 끝나면 돌던 보조 에이전트도 실제로 멈춤(보이지 않게 남지 않음)', async (t) => {
  const x = await start(t, { hold: true, end: 'failed', delay: 5000 });
  await x.say('보조 에이전트를 띄워 줘').catch(() => {});
  await until(() => /interrupt:t1-child:sub-turn/.test(x.log()), 4000);
  assert.equal(x.rows().length, 0);
  assert.equal(codexState().late, 0);
});

test('Codex 가 꺼지면 도는 줄을 실패로 닫음', async (t) => {
  const x = await start(t, { hold: true, delay: 5000 });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  assert.equal(x.rows()[0]?.state, 'running');
  stopCodex();
  await until(() => x.rows()[0]?.state === 'failed', 2000);
  assert.equal(x.reply().parts.find((p) => p.group === 'agent').task.state, 'failed');
});

test('앱을 다시 켠 뒤: 끝을 못 본 Codex 보조 에이전트가 영원히 도는 것으로 보이지 않음. 도는 차례의 것은 조각대로', () => {
  const part = (task) => ({ id: 'agent:c', kind: 'tool', group: 'agent', status: 'done', thread: 'c', task: { id: 'c', state: 'running', ...task } });
  assert.equal(partTaskState(part({ bg: true }), boardOf({ extra: {} })), 'done');
  assert.equal(partTaskState(part({}), new Map()), 'running');
  assert.equal(partTaskState(slimPart(part({ bg: true })), new Map()), 'done', '폰도 같게');
});

// ---------- 26·27 검토 뒤 보강: 어떤 차례에서 나왔는지를 따라가는 한 규칙(codexOrigin.mjs)
const FOREIGN = [{ work: true, noRemember: true }, { noRemember: true }];
const SAME = JSON.stringify({ approval_policy: 'on-request', sandbox_mode: 'workspace-write' }); // 흐름 작업과 같은 넓이. 내 설정이 더 좁으면 내 말은 그 보조 에이전트에게 일을 더 시키지 못해요

test('남의 글이 든 차례가 남긴 보조 에이전트를 내 다음 차례가 데려가도, 컴퓨터 사용은 저절로 허용하지 않고 카드로 물음', async (t) => {
  process.env.FAKE_CODEX_CONFIG = JSON.stringify({ approvals_reviewer: 'auto_review', approval_policy: 'on-request', sandbox_mode: 'workspace-write' });
  t.after(() => { delete process.env.FAKE_CODEX_CONFIG; });
  const x = await start(t, { cua: true, delay: 'go', again: true }, { ask: never });
  const r = await x.run(1, ...FOREIGN);
  await x.run(1, { threadId: r.threadId, threadAccess: r.access });
  assert.equal(x.rows(1)[0]?.state, 'running', '새 차례가 이어 맡음');
  x.now('go');
  await until(() => x.cards.length === 1, 3000);
  assert.doesNotMatch(x.log(), /cua:/);
});

test('남의 글이 든 차례가 남긴 보조 에이전트를 내 다음 차례가 데려가도 오래 남는 허락을 두지 않음. 그렇게 답해도 이번만', async (t) => {
  let answer;
  process.env.FAKE_CODEX_CONFIG = SAME;
  t.after(() => { delete process.env.FAKE_CODEX_CONFIG; });
  const x = await start(t, { cmd: true, delay: 'go', again: true }, { ask: () => new Promise((done) => { answer = done; }) });
  const r = await x.run(1, ...FOREIGN);
  await x.run(1, { threadId: r.threadId, threadAccess: r.access }, { noRemember: false });
  x.now('go');
  await until(() => x.cards.length === 1, 3000);
  assert.deepEqual([x.cards[0].req.noRemember, x.cards[0].req.rule], [true, undefined]);
  answer('rule');
  await until(() => /cmd:/.test(x.log()), 3000);
  assert.match(x.log(), /cmd:\{"decision":"accept"\}/);
});

test('끝난 보조 에이전트에게 일을 더 시켜도 처음 어떤 차례에서 나왔는지를 따라감', async (t) => {
  process.env.FAKE_CODEX_CONFIG = SAME;
  t.after(() => { delete process.env.FAKE_CODEX_CONFIG; });
  const x = await start(t, { delay: 'go', poke: true, pokeAsk: true }, { ask: never });
  const r = await x.run(1, ...FOREIGN);
  x.now('go');
  await until(() => x.rows(1)[0]?.state === 'done', 3000);
  await x.run(1, { threadId: r.threadId, threadAccess: r.access }, { noRemember: false });
  await until(() => x.cards.length === 1, 3000);
  assert.equal(x.cards[0].req.noRemember, true);
});

test('흐름 작업이 남긴 보조 에이전트가 도는 동안 한 내 말은 내 설정이 여는 읽기 전용으로 돌고, 그 보조 에이전트는 끊기지 않고 끝까지 함', async (t) => {
  const turns = process.env.FAKE_CODEX_TURNS = join(home, `turns${seq + 1}`);
  writeFileSync(turns, '');
  t.after(() => { delete process.env.FAKE_CODEX_TURNS; });
  const x = await start(t, { delay: 'go' });
  const r = await x.run(1, ...FOREIGN);
  await x.run(1, { threadId: r.threadId, threadAccess: r.access });
  assert.deepEqual(readFileSync(turns, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).sandboxPolicy?.type), [undefined, 'readOnly']);
  assert.doesNotMatch(x.log(), /unsubscribe/);
  x.now('go');
  await until(() => x.rows(1)[0]?.state === 'done', 4000);
  assert.equal(readFileSync(x.file, 'utf8'), '하나\n');
});

test('내 글만 있는 차례에서 나온 보조 에이전트에는 오래 남는 허락을 그대로 둠', async (t) => {
  const x = await start(t, { cmd: true, delay: 'go', again: true }, { ask: never });
  const r = await x.run(1);
  await x.run(1, { threadId: r.threadId, threadAccess: r.access });
  x.now('go');
  await until(() => x.cards.length === 1, 3000);
  assert.deepEqual([x.cards[0].req.noRemember, !!x.cards[0].req.rule], [false, true]);
});

for (const [name, late, first] of [['도는', { delay: 'go', again: true }, 'running'], ['끝난', { delay: 'go', poke: true }, 'done']]) {
  test(`이 차례보다 넓게 열린 ${name} 보조 에이전트에게 일을 시키면 돌리지 않고 멈춤`, async (t) => {
    const x = await start(t, late);
    x.orch.prefs = () => ({ aiOptions: { codex: { approval: 'full-access' } } });
    const r = await x.run(1, { aiOptions: { approval: 'full-access' } });
    if (first === 'done') x.now('go');
    await until(() => x.rows(1)[0]?.state === first, 3000);
    assert.equal((await x.run(1, { work: true, noRemember: true, aiOptions: { approval: 'auto' }, threadId: r.threadId, threadAccess: r.access }, { noRemember: true })).threadId, r.threadId);
    await until(() => /interrupt:t1-child/.test(x.log()), 3000);
    await until(() => x.rows(1)[0]?.state === 'stopped', 3000);
    if (first !== 'running') return;
    x.now('go');
    await wait(100);
    assert.equal(existsSync(x.file), false);
  });
}

test('흐름 작업처럼 남의 글이 든 차례는 보조 에이전트가 도는 동안 시작하지 않음(Claude 와 같음)', async (t) => {
  const x = await start(t, { hold: true, delay: 5000 });
  x.orch.store.setRoom(1, { folder: x.work });
  await x.orch.chat(1, '보조 에이전트를 띄우고 기다리지 마');
  assert.equal(x.rows(1)[0]?.state, 'running');
  const turns = x.log();
  await assert.rejects(x.orch.runAi(1, '할 일', { mode: 'chat', work: true, streamId: 'w1' }), (e) => e.message === tr('notes.local.orch.backgroundBusy'));
  assert.equal(x.log(), turns, 'Codex 에 아무것도 보내지 않음');
  assert.equal(x.rows(1)[0]?.state, 'running');
});

test('[묻고 실행]으로 좁힌 차례도 그보다 넓게 도는 보조 에이전트가 있으면 시작하지 않음', async (t) => {
  const x = await start(t, { hold: true, delay: 5000 }, { ask: async (req) => (req.kind === 'flowForeign' ? 'ask' : 'deny') });
  x.orch.prefs = () => ({ aiOptions: { codex: { approval: 'full-access' } } });
  x.orch.store.setRoom(1, { folder: x.work });
  await x.orch.chat(1, '보조 에이전트를 띄우고 기다리지 마');
  x.server.room.link = 'https://example.com/spec';
  await x.orch.chat(1, '이어서 해 줘');
  const last = x.orch.logs.readLog(1).at(-1);
  assert.equal(last.type, 'error');
  assert.ok(last.text.includes(tr('notes.local.orch.backgroundBusy')));
  assert.deepEqual([x.cards.length, x.rows(1)[0]?.state], [1, 'running']);
});

test('나온 차례의 표시: 모르면 남의 글로 보고, 물려받고 합쳐져도 넓어지지 않음', () => {
  const run = (more = {}) => ({ root: 'p', foreign: false, work: false, access: { sandbox: 'workspace-write', approvalPolicy: 'on-request' }, plan: false, auto: false, cwd: '/w', ...more });
  const o = new ChildOrigins();
  assert.equal(o.given('x', run()), true);
  assert.deepEqual([o.of('x').foreign, o.of('x').work], [true, true]);
  o.made('a', run({ foreign: true }));
  o.made('b', run(), 'a');
  assert.equal(o.of('b').foreign, true, '맡긴 쪽의 표시를 물려받음');
  o.made('c', run({ auto: true }));
  assert.equal(o.given('c', run({ foreign: true })), false, '자동 검토로 답하던 것');
  assert.equal(o.given('c', run({ auto: true })), true);
  assert.equal(o.of('c').foreign, true, '내 차례가 다시 데려가도 그대로');
  assert.deepEqual([o.elsewhere('c', 'p'), o.elsewhere('c', 'q'), o.elsewhere('?', 'q')], [false, true, false]);
});

test('승인 방식을 좁히면 넓게 돌던 남은 보조 에이전트를 멈추고 줄을 멈춤으로 보임. 같거나 넓히면 그대로', async (t) => {
  const x = await start(t, { hold: true, delay: 5000 });
  const pick = (options) => { x.store.put(x.key, { options }); return x.orch.applyOptions('codex'); };
  await pick({ approval: 'auto' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await pick({ approval: 'full-access' });
  await pick({ approval: 'auto' });
  assert.equal(x.rows()[0]?.state, 'running');
  await pick({ approval: 'read-only' });
  assert.equal(x.rows()[0]?.state, 'stopped');
  assert.match(x.log(), /interrupt:t1-child:sub-turn/);
  assert.equal(x.orch.live.extra(x.key).modeLater, undefined, '멈췄으니 "다음 답부터"가 남지 않음');
  assert.equal(x.reply().parts.find((p) => p.group === 'agent').task.state, 'stopped');
  assert.equal(x.cards.length, 0, '묻는 창을 만들지 않음');
});

test('도는 답 중에 좁혔으면 "다음 답부터"로 알리고, 답이 끝나며 남은 보조 에이전트는 이어 돌지 않음', async (t) => {
  const x = await start(t, { hold: true, delay: 5000, early: 'end' });
  x.store.put(x.key, { options: { approval: 'auto' } });
  const said = x.say('보조 에이전트를 띄우고 기다리지 마');
  await until(() => x.orch.codexRuns?.has(x.key), 3000);
  x.store.put(x.key, { options: { approval: 'read-only' } });
  await x.orch.applyOptions('codex');
  assert.equal(x.orch.live.extra(x.key).modeLater, true);
  x.now('end');
  await said;
  await until(() => x.rows()[0]?.state === 'stopped', 3000);
  assert.equal(x.orch.live.extra(x.key).modeLater, undefined);
});

test('다른 대화가 그 번호를 대며 일을 맡겨도 남은 보조 에이전트의 줄과 카드는 처음 대화에', async (t) => {
  const x = await start(t, { cmd: true, delay: 'go', again: true, receiver: 't1-child' }, { ask: never });
  await x.run(1);
  await x.run(2);
  assert.deepEqual([x.rows(1)[0]?.state, x.rows(2).length], ['running', 0]);
  x.now('go');
  await until(() => x.cards.length === 1, 3000);
  assert.equal(x.cards[0].req.roomId, 1);
});

test('멈추라는 말에 답이 없어도 다른 채널이 막 시작한 차례는 죽지 않고, 못 멈춘 줄은 남아 다시 멈출 수 있음', async (t) => {
  setCodexTimeouts({ haltMs: 300 });
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  const x = await start(t, { hold: true, delay: 5000, deaf: 1, slowStart: 'open' });
  await x.run(1);
  const closing = x.orch.codexLate.close(1);
  assert.equal(x.rows(1).length, 0, '닫을 때는 바로 비움');
  const other = x.run(2); // 막 여는 중
  await closing;
  setCodexTimeouts({ haltMs: 10e3 });
  x.now('open');
  assert.equal((await other).text, '진짜 답');
  assert.equal(x.rows(1)[0]?.state, 'running', '못 멈춘 것이 다시 보임');
  assert.equal(await x.orch.stopTask(1, x.rows(1)[0].id), true);
  assert.equal(x.rows(1)[0]?.state, 'stopped');
  assert.equal(codexState().late, 0);
});

test('멈추라는 말에 답이 없고 다른 일도 없으면 그 app-server 를 내림', async (t) => {
  setCodexTimeouts({ haltMs: 200 });
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  const x = await start(t, { hold: true, delay: 5000, deaf: 9 });
  await x.run(1);
  await x.orch.codexLate.close(1);
  assert.deepEqual([codexState().alive, codexState().late, x.rows(1).length], [false, 0, 0]);
});

test('로그아웃 뒤에는 못 멈춘 것도 줄로 되살리지 않음', async (t) => {
  setCodexTimeouts({ haltMs: 200 });
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  const x = await start(t, { hold: true, delay: 5000, deaf: 1, slowStart: 'open' });
  await x.run(1);
  const other = x.run(2);
  x.orch.setUser(null);
  await wait(450);
  assert.equal(x.rows(1).length, 0);
  x.now('open');
  await other;
});

test('멈추는 순간의 물음은 조용히 거절하고, 상관없는 대화에 안내를 남기지 않음', async (t) => {
  const x = await start(t, { hold: true, delay: 5000, askOnStop: true, slow2: true });
  await x.run(1);
  const other = x.run(2);
  await until(() => codexState().runs === 1);
  await wait(100);
  x.orch.codexLate.close(1);
  await until(() => /stop-answer/.test(x.log()), 3000);
  assert.doesNotMatch(x.log(), /stop-answer:.*accept/);
  const said = tr('agents.codex.askMissed');
  assert.equal([...other.parts, ...(await other).parts].some((p) => p.text === said), false);
  assert.equal(x.cards.length, 0);
});

test('보조 에이전트가 맡긴 보조 에이전트가 묻지 않고 고친 파일도 되돌리기에 남고 줄 아래에 보임', async (t) => {
  const x = await start(t, { deep: true, delay: 'go' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  await until(() => x.entries().some((e) => e.auto === 'edit'), 9000);
  const edit = x.entries().find((e) => e.auto === 'edit');
  assert.deepEqual([edit.bg.task, edit.bg.files], ['writer', ['b.txt']], '맡긴 쪽의 일로');
  const part = x.reply().parts.find((p) => p.group === 'agent');
  assert.ok(x.reply().parts.some((p) => p.parent === part.id && p.kind === 'diff' && p.status === 'done'));
  undoRestore(x.undo, edit.undo.id);
  assert.equal(existsSync(x.file), false);
});

test('보조 에이전트가 맡긴 보조 에이전트의 고침을 승인하면: 차례 뒤에는 곧 되돌리기 줄이 나오고, 차례 안에서는 그 답에서 되돌려짐', async (t) => {
  const x = await start(t, { ask: true, nested: true, delay: 'go' }, { ask: async () => 'once' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.entries().some((e) => e.auto === 'edit'), 9000);
  assert.ok(!x.entries().find((e) => e.auto === 'edit').undo.unsure);
  const y = await start(t, { ask: true, nested: true, early: 'end' }, { ask: async () => 'once' });
  const said = y.say('보조 에이전트를 띄워 줘');
  await until(() => existsSync(y.file), '파일을 씀');
  y.now('end');
  await said;
  assert.deepEqual([y.reply().undo?.files, y.reply().undo?.unsure], [['b.txt'], undefined]);
  undoRestore(y.undo, y.reply().undo.id);
  assert.equal(existsSync(y.file), false);
});

test('카드 두 장 가운데 하나에 답해도 나머지가 떠 있으면 계속 승인 기다리는 중', async (t) => {
  const answers = [];
  const x = await start(t, { two: true, hold: true, delay: 'go' }, { ask: () => new Promise((done) => { answers.push(done); }) });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.cards.length === 2, 3000);
  answers[0]('once');
  await until(() => /two-1:/.test(x.log()), 3000);
  assert.deepEqual([x.cards[1].open, x.rows()[0].state], [true, 'waiting']);
  answers[1]('once');
  await until(() => x.rows()[0].state === 'running', 3000);
});

test('끝을 모르고 사라진 보조 에이전트는 잘 끝난 것이 아니라 멈춘 것으로', async (t) => {
  setCodexTimeouts({ lateCheckMs: 100 });
  t.after(() => setCodexTimeouts({ lateCheckMs: 60e3 }));
  const x = await start(t, { hold: true, delay: 5000, gone: true });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await until(() => x.rows()[0]?.state !== 'running', 3000);
  assert.equal(x.rows()[0].state, 'stopped');
  assert.equal(x.entries().some((e) => e.autoTask), false);
});

test('다음 차례가 기다렸다가 결과를 말했으면 같은 결과를 또 붙이지 않음', async (t) => {
  const x = await start(t, { delay: 'go', wait2: true });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  const second = x.say('끝나면 알려 줘');
  await until(() => /wait2/.test(x.log()), '둘째 차례가 기다리기 시작함');
  x.now('go');
  await second;
  await until(() => x.rows()[0]?.state === 'done', '줄이 닫힘');
  await wait(200);
  assert.deepEqual(x.entries().filter((e) => e.type === 'ai' && e.auto !== 'edit').map((e) => e.text), ['띄움', '보조 에이전트가 b.txt 에 썼어요.']);
  assert.equal(x.rows()[0]?.state, 'done');
});

test('차례에 걸쳐 다시 물은 카드: 앞 답에 멈춘 것으로 남지 않음', async (t) => {
  const x = await start(t, { ask: true, early: 'end' }, { ask: (_req, n) => (n === 1 ? never() : new Promise((done) => { setTimeout(done, 50, 'once'); })) });
  const ask = x.orch.askApproval; // 메인(waitForApproval)처럼 승인 칸을 만들고 끝난 방식을 알림
  let n = 0;
  x.orch.askApproval = (req) => {
    req.onRequest?.({ id: ++n, tool: '파일', kind: 'edit', summary: 'b.txt' });
    return ask(req).then((a) => { req.onSettled?.(req.signal?.aborted ? 'abort' : 'user'); return a; });
  };
  const said = x.say('보조 에이전트를 띄우고 기다리지 마');
  await until(() => x.cards.length === 1, '첫 카드');
  x.now('end');
  await said;
  await until(() => x.rows()[0]?.state === 'done', 4000);
  assert.deepEqual([n, x.reply().parts.filter((p) => p.kind === 'approval')], [2, []]);
});

test('차례에 걸친 카드에서 사람이 거절하면 다시 묻지 않음', async (t) => {
  const x = await start(t, { ask: true, early: 'end' }, { ask: async () => 'deny' });
  const said = x.say('보조 에이전트를 띄우고 기다리지 마');
  await until(() => /answer:/.test(x.log()), 3000);
  x.now('end');
  await said;
  await wait(200);
  assert.equal(x.cards.length, 1);
  assert.match(x.log(), /"decline"/);
});

test('되감기: 남은 보조 에이전트가 실제로 멈춘 뒤에 대화와 파일을 되돌림. 못 멈추면 되감지 않음', async (t) => {
  setCodexTimeouts({ haltMs: 200 });
  t.after(() => setCodexTimeouts({ haltMs: 10e3 }));
  const x = await start(t, { hold: true, delay: 5000, deaf: 1, slowStart: 'open' });
  x.orch.store.setRoom(1, { folder: x.work });
  await x.orch.chat(1, '보조 에이전트를 띄우고 기다리지 마');
  const order = [], entry = x.orch.logs.readLog(1).find((e) => e.type === 'me');
  x.orch.sessionApi.codexRevert = async () => { order.push(x.log().match(/interrupt:t1-child/g)?.length || 0, codexState().late); };
  const other = x.run(7); // 다른 채널이 일하는 중이라 app-server 를 내릴 수 없음
  await assert.rejects(x.orch.rewind(1, entry.id, { files: true }), (e) => e.message === tr('notes.local.orch.rewindStuck'));
  assert.deepEqual([order, x.rows(1)[0]?.state], [[], 'running']);
  setCodexTimeouts({ haltMs: 10e3 });
  x.now('open');
  await other;
  await x.orch.rewind(1, entry.id, { files: true });
  assert.deepEqual(order, [2, 0], '멈춘 뒤에 되감음');
});

test('묻지 못했다는 안내는 한 답에 한 번만', async (t) => {
  const x = await start(t, { ask: true, stray: true, strays: 3, delay: 'go' });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  const said = () => x.reply().parts.filter((p) => p.kind === 'notice' && p.text === tr('agents.codex.askMissed')).length;
  await until(() => (x.log().match(/answer:/g) || []).length === 3, 4000);
  await wait(50);
  assert.equal(said(), 1);
});

test('채널에서 나가면(또는 내보내지면) 그 채널에서 뒤에 돌던 보조 에이전트를 멈춤', async (t) => {
  const x = await start(t, { ask: true, hold: true, delay: 'go' }, { ask: never });
  x.orch.store.setRoom(1, { folder: x.work });
  await x.orch.chat(1, '보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.cards.length === 1, 4000);
  assert.ok(x.orch.workRoomIds().has(1), '방이 아직 있는지 확인하는 목록에도 듦');
  await x.orch.onEvent(1, 'member.changed', { left: 2, member: null });
  assert.equal(x.rows(1)[0]?.state, 'waiting', '다른 사람이 나가면 그대로');
  await x.orch.onEvent(1, 'member.changed', { left: me.id });
  await until(() => /interrupt:t1-child:sub-turn/.test(x.log()), 4000);
  await until(() => !x.cards[0].open);
  assert.deepEqual([x.rows(1).length, codexState().late], [0, 0]);
});

// ---------- 다시 검토 뒤 보강(넷째)
test('흐름 작업이 일을 시켰다가 멈춘 내 보조 에이전트를 내 다음 차례가 다시 시켜도, 컴퓨터 사용은 카드로 물음', async (t) => {
  process.env.FAKE_CODEX_CONFIG = JSON.stringify({ approvals_reviewer: 'auto_review', approval_policy: 'on-request', sandbox_mode: 'workspace-write' });
  t.after(() => { delete process.env.FAKE_CODEX_CONFIG; });
  const x = await start(t, { delay: 'go', cua3: true }, { ask: never });
  x.orch.prefs = () => ({ aiOptions: { codex: { approval: 'auto' } } });
  const o = { aiOptions: { approval: 'auto' } };
  const r = await x.run(1, o);
  x.now('go');
  await until(() => x.rows(1)[0]?.state === 'done', 3000);
  const r2 = await x.run(1, { ...o, work: true, noRemember: true, threadId: r.threadId, threadAccess: r.access }, { noRemember: true });
  await until(() => x.rows(1)[0]?.state !== 'running', 3000);
  await x.run(1, { ...o, threadId: r2.threadId, threadAccess: r2.access });
  await until(() => x.cards.length || /cua:/.test(x.log()), 3000);
  assert.doesNotMatch(x.log(), /cua:/, '카드 없이 컴퓨터 사용을 허용하지 않음');
  assert.equal(x.cards.length, 1);
});

for (const [name, cousin] of [['답하는 중에', 'in'], ['답이 끝난 뒤에', 'after']]) {
  test(`좁은 차례의 보조 에이전트가 앞의 넓은 보조 에이전트에게 ${name} 일을 시켜도 넓은 채로 돌지 않고, 까닭이 한 번 보임`, async (t) => {
    const x = await start(t, { delay: 'go', cousin }, { options: { approval: 'full-access' } });
    await x.say('띄워');
    x.now('go');
    await until(() => x.rows()[0]?.state === 'done', 3000);
    rmSync(x.file, { force: true });
    await x.pick({ approval: 'read-only' });
    await x.say('둘째');
    await until(() => /interrupt:t1-child/.test(x.log()), 3000);
    await wait(700);
    assert.equal(existsSync(x.file), false, '읽기 전용 차례가 시킨 일을 전체 접근으로 쓰지 않음');
    assert.doesNotMatch(x.log(), /cousin-wrote/);
    assert.equal(whys(x).length, 1);
  });
}

/** 앱이 멈춘 까닭이 붙은 줄(대화의 조각) */
const whys = (x) => x.entries().flatMap((e) => e.parts || []).filter((p) => p.group === 'agent' && p.status === 'stopped' && p.note === tr('agents.codex.agentTooWide'));

test('이 차례보다 넓은 끝난 보조 에이전트에게 다시 시켜 앱이 멈췄으면 까닭이 그 답에 한 번 보임', async (t) => {
  const x = await start(t, { delay: 'go', poke: true }, { options: { approval: 'auto' } });
  await x.say('띄워');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 3000);
  await x.pick({ approval: 'read-only' });
  await x.say('더 시켜');
  await until(() => whys(x).length, 3000);
  await wait(200);
  assert.equal(whys(x).length, 1);
  assert.ok(x.entries().find((e) => e.text === '더 시킴')?.parts.some((p) => p.note), '시킨 답에');
});

test('시작한 소식을 놓쳐 누가 띄웠는지 모르는 보조 에이전트가 뒤늦게 물으면 남의 글로 보고, 넓힌 방식으로 저절로 답하지 않음', async (t) => {
  const x = await start(t, { hold: true, delay: 5000, lost: true, parents: { 'lost-kid': 't1' } }, { options: { approval: 'read-only' }, ask: never });
  await x.say('띄워');
  await x.pick({ approval: 'full-access' });
  await until(() => /lost:/.test(x.log()) || x.cards.length, 3000);
  await wait(100);
  assert.doesNotMatch(x.log(), /lost:/);
  assert.deepEqual([x.cards.length, x.cards[0]?.req.noRemember, x.cards[0]?.req.rule], [1, true, undefined]);
});

test('"계획만 세우기"로 바꿔도 뒤에서 도는 보조 에이전트는 계속 돎. 읽기 전용으로 좁히면 멈추고 까닭이 한 번 보임', async (t) => {
  const x = await start(t, { hold: true, delay: 5000 }, { options: { approval: 'auto' } });
  await x.say('띄워');
  await x.pick({ approval: 'auto', collab: 'plan' });
  assert.equal(x.rows()[0].state, 'running');
  assert.equal(whys(x).length, 0);
  await x.pick({ approval: 'read-only', collab: 'plan' });
  assert.equal(x.rows()[0].state, 'stopped');
  assert.equal(x.rows()[0].error, tr('agents.codex.agentTooWide'), '작업판의 줄에도');
  await until(() => whys(x).length, 3000);
  await x.pick({ approval: 'read-only' });
  assert.equal(whys(x).length, 1);
});

test('전체 접근으로 도는 보조 에이전트가 있는데 값이 없는 "내 Codex 설정 따르기"로 바꾸면 좁힌 것으로 보고 멈춤', async (t) => {
  const x = await start(t, { delay: 'go' }, { options: { approval: 'full-access' } });
  await x.say('띄워');
  await x.pick({ approval: '' });
  x.now('go');
  await wait(200);
  assert.equal(existsSync(x.file), false);
  assert.equal(x.rows()[0].state, 'stopped');
});

test('처음부터 내 Codex 설정대로 도는 것은, 그대로 두면 좁힌 것으로 보지 않음', async (t) => {
  process.env.FAKE_CODEX_CONFIG = JSON.stringify({ default_permissions: 'mine', approval_policy: 'never' });
  t.after(() => { delete process.env.FAKE_CODEX_CONFIG; });
  const x = await start(t, { delay: 'go' }, { options: { approval: '' } });
  await x.say('띄워');
  await x.pick({ approval: '', model: 'gpt-6' });
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 3000);
  assert.equal(existsSync(x.file), true);
});

// S2A-35: 보조 에이전트가 띄운 명령은 차례를 멈춰도 따로 돌아요(Codex 의 백그라운드 터미널). 목록과 끝내기는 스레드마다예요
const shells = (x, scope = x.key) => (x.orch.live.extra(scope).tasks || []).filter((r) => r.kind === 'terminal');
/** 끝나지 않고 남은 명령이 있으면 지금 파일을 쓰게 함 → 생겼는지 */
const wrote = async (x) => { x.now('sh'); await wait(200); return existsSync(join(x.work, 'shell.txt')); };

test('보조 에이전트를 멈추면 그것이 띄운 명령도 끝남', async (t) => {
  const x = await start(t, { hold: true, delay: 5000, shell: true, shellMs: 'sh' }, { codexApi: {} });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  const seen = [];
  x.orch.on('tasks', (_scope, rows) => { seen.push(...rows.filter((r) => r.kind === 'terminal').map((r) => r.state)); });
  // 멈추는 것과 겹친 목록 읽기: 목록과 "차례가 끝남"이 한꺼번에 와도, 곧 함께 끝낼 명령을 남은 명령으로 보이지 않아요
  void x.orch.terminals(x.key);
  const stopped = x.orch.stopTask(x.key, x.rows()[0].id);
  for (let i = 0; i < 20; i += 1) await null; // 두 부탁이 모두 나간 뒤
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150); // 앱이 바빠 두 답을 한 번에 읽음
  assert.equal(await stopped, true);
  assert.equal(x.rows()[0].state, 'stopped');
  assert.match(x.log(), /terminate:t1-child:77/);
  assert.equal(await wrote(x), false, '멈춘 뒤에 파일이 생기지 않음');
  assert.deepEqual([shells(x), seen], [[], []], '남은 명령이 없음');
});

test('앞 차례가 띄워 이미 보이던 명령: 그 보조 에이전트를 멈추는 사이 목록을 읽어도 끝났다고 적지 않음. 멈췄으면 멈춤, 못 멈췄으면 도는 중', async (t) => {
  for (const stubborn of [0, 1]) for (const first of ['읽기', '멈추기']) {
    const why = `${stubborn ? '명령이 남음' : '모두 끝남'} / ${first} 먼저`;
    const x = await start(t, { delay: 'go', shell: true, shellMs: 60e3, poke: true, ...(stubborn ? { stubborn } : {}) }, { codexApi: {} });
    await x.say('보조 에이전트를 띄우고 기다리지 마');
    x.now('go');
    await until(() => x.rows()[0]?.state === 'done' && shells(x).length === 1, 4000);
    await x.say('더 시켜');
    await until(() => x.rows().some((r) => r.state === 'running'), 3000);
    await x.orch.terminals(x.key);
    assert.deepEqual(shells(x).map((r) => r.state), ['running'], why);
    const seen = [];
    x.orch.on('tasks', (_scope, rows) => { seen.push(...rows.filter((r) => r.kind === 'terminal').map((r) => r.state)); });
    const id = x.rows().find((r) => r.state === 'running').id;
    if (first === '읽기') void x.orch.terminals(x.key);
    const stopped = x.orch.stopTask(x.key, id).then(() => true, () => false);
    if (first === '멈추기') void x.orch.terminals(x.key);
    for (let i = 0; i < 20; i += 1) await null;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
    assert.equal(await stopped, !stubborn, why);
    await x.orch.terminals(x.key);
    assert.deepEqual([shells(x).map((r) => r.state), seen.includes('done')], [[stubborn ? 'running' : 'stopped'], false], why);
    assert.equal(x.entries().some((e) => /끝남/.test(e.text || '')), false, `${why}: 대화에 끝났다고 적지 않음`);
  }
});

test('승인 방식을 좁혀 멈출 때도, 그 아래 보조 에이전트가 띄운 명령까지 끝남', async (t) => {
  for (const late of [{ hold: true, delay: 5000, shell: true, shellMs: 'sh' }, { deep: true, hold: true, delay: 5000, shell: true, shellMs: 'sh', shellBy: 'deep' }]) {
    const x = await start(t, late, { codexApi: {}, options: { approval: 'full-access' } });
    await x.say('보조 에이전트를 띄우고 기다리지 마');
    await x.pick({ approval: 'read-only' });
    await until(() => x.rows()[0]?.state === 'stopped', 3000);
    assert.equal(x.rows()[0].error, tr('agents.codex.agentTooWide'));
    assert.equal(await wrote(x), false);
  }
});

test('명령을 끝내지 못하면 멈췄다고 하지 않고, 남은 명령을 보이며 다시 멈출 수 있음', async (t) => {
  const x = await start(t, { hold: true, delay: 5000, shell: true, shellMs: 60e3, stubborn: 1 }, { codexApi: {} });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  const id = x.rows()[0].id;
  await assert.rejects(x.orch.stopTask(x.key, id));
  assert.equal(x.rows()[0].state, 'running');
  await until(() => shells(x).length === 1, 3000);
  assert.deepEqual([shells(x)[0].state, shells(x)[0].title], ['running', 'sleep 20; echo 하나 > shell.txt']);
  assert.match(shells(x)[0].id, /^[\w.-]{1,120}$/, '화면이 멈출 때 대는 번호 모양(main.mjs taskNo)');
  assert.equal(await x.orch.stopTask(x.key, shells(x)[0].id), true);
  await x.orch.terminals(x.key);
  await until(() => x.rows()[0].state === 'stopped', 3000);
  assert.equal(shells(x).some((r) => r.state === 'running'), false);
});

test('제 일을 마친 보조 에이전트가 남긴 명령은 백그라운드 명령으로 보이고, 하나씩·모두 멈출 수 있음', async (t) => {
  for (const all of [false, true]) {
    const x = await start(t, { delay: 'go', shell: true, shellMs: 60e3 }, { codexApi: {} });
    await x.say('보조 에이전트를 띄우고 기다리지 마');
    x.now('go');
    await until(() => x.rows()[0]?.state === 'done', 4000);
    await until(() => shells(x).length, 1000); // 따로 읽지 않아도
    assert.deepEqual(shells(x).map((r) => r.state), ['running']);
    if (all) assert.deepEqual(await x.orch.stopTerminals(x.key), { ok: true });
    else assert.equal(await x.orch.stopTask(x.key, shells(x)[0].id), true);
    await x.orch.terminals(x.key);
    assert.equal(shells(x).some((r) => r.state === 'running'), false);
    assert.match(x.log(), /terminate:t1-child:77/);
  }
});

test('도는 보조 에이전트가 쓰는 명령은 따로 세지 않음(그 줄이 이미 보임)', async (t) => {
  const x = await start(t, { hold: true, delay: 5000, shell: true, shellMs: 60e3 }, { codexApi: {} });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await x.orch.terminals(x.key);
  assert.deepEqual([x.rows().length, shells(x).length], [1, 0]);
});

test('본 작업이 넓은 방식으로 띄워 둔 명령도 좁히면 끝나고 까닭이 보임. 같거나 넓히거나 계획만 세우기면 그대로', async (t) => {
  const x = await start(t, { delay: 'go', shell: true, shellBy: 'main', shellMs: 60e3 }, { codexApi: {}, options: { approval: 'auto' } });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  for (const next of [{ approval: 'full-access' }, { approval: 'auto' }, { approval: 'auto', collab: 'plan' }]) await x.pick(next);
  await x.orch.terminals(x.key);
  assert.deepEqual(shells(x).map((r) => r.state), ['running']);
  await x.pick({ approval: 'read-only' });
  assert.deepEqual(shells(x).map((r) => [r.state, r.error]), [['stopped', tr('agents.codex.agentTooWide')]]);
  assert.match(x.log(), /terminate:t1:77/);
});

test('도는 답 중에 좁혔으면 그 답이 끝날 때 남은 명령을 끝냄. 도는 동안은 끊지 않음', async (t) => {
  const x = await start(t, { delay: 100, early: 'end', shell: true, shellBy: 'main', shellMs: 60e3 }, { codexApi: {}, options: { approval: 'auto' } });
  const said = x.say('보조 에이전트를 띄우고 기다리지 마');
  await until(() => x.orch.codexRuns?.has(x.key), 3000);
  await x.pick({ approval: 'read-only' });
  assert.doesNotMatch(x.log(), /terminate/);
  x.now('end');
  await said;
  await until(() => /terminate:t1:77/.test(x.log()), 3000);
});

test('차례가 실패로 끝나거나 멈춰도 돌던 보조 에이전트의 명령이 남지 않음', async (t) => {
  const x = await start(t, { hold: true, delay: 5000, shell: true, shellMs: 60e3, end: 'failed' }, { codexApi: {} });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await until(() => /terminate:t1-child:77/.test(x.log()), 3000);
});

test('모두 멈추기(되감기·로그아웃)에서 명령이 남으면 줄이 다시 생기고, 그 명령이 끝나면 줄도 닫힘', async (t) => {
  setCodexTimeouts({ lateCheckMs: 200 });
  t.after(() => setCodexTimeouts({ lateCheckMs: 60e3 }));
  const x = await start(t, { hold: true, delay: 5000, shell: true, shellMs: 'sh', stubborn: 1 }, { codexApi: {} });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await x.orch.codexLate.close(x.key);
  assert.equal(x.orch.codexLate.busy(x.key), true, '되감기는 이것을 보고 멈춤');
  x.now('sh'); // 명령이 저절로 끝남
  await until(() => x.rows()[0]?.state === 'stopped', 5000);
});

// 명령의 기준은 화면의 작업판이 아니라 실제로 띄운 대화예요: 답이 어떻게 끝나든 보이고, 좁히면 끝나고, 앱을 끄면 끝나요
const LEFTOVER = { delay: 100, shell: true, shellBy: 'main', shellMs: 60e3 };
const ENDINGS = {
  '실패': async (t, late, opts) => { const x = await start(t, { ...late, end: 'failed' }, opts); await x.say('띄워').catch(() => {}); return x; },
  '멈춤': async (t, late, opts) => {
    const x = await start(t, { ...late, early: 'end', ask: true, hold: true }, { ...opts, ask: never });
    const said = x.say('띄워').catch(() => {});
    await until(() => x.orch.codexRuns?.has(x.key) && x.cards.length, 3000);
    x.orch.cancel(x.key);
    await said;
    await until(() => !x.orch.codexApi.turns().some((id) => id.startsWith('t1:')), '차례가 멈춤'); // 도는 채로 끄면 명령은 답의 멈춤 줄로 충분해 따로 적히지 않음
    return x;
  },
};
for (const [how, run] of Object.entries(ENDINGS)) {
  test(`${how}(으)로 끝난 답이 띄워 둔 명령도 작업판에 보이고, 좁히면 끝남`, async (t) => {
    const x = await run(t, LEFTOVER, { codexApi: {}, options: { approval: 'full-access' } });
    await until(() => shells(x).some((r) => r.state === 'running'), 3000);
    await x.pick({ approval: 'read-only' });
    assert.deepEqual(shells(x).map((r) => [r.state, r.error]), [['stopped', tr('agents.codex.agentTooWide')]]);
    assert.match(x.log(), /terminate:t1:77/);
  });
  test(`${how}(으)로 끝난 답이 띄워 둔 명령도 앱을 끄면 끝나고 멈춤으로 남음`, async (t) => {
    const x = await run(t, LEFTOVER, { codexApi: {} });
    await x.orch.stopForQuit(30e3);
    assert.match(x.log(), /terminate:t1:77/);
    assert.equal(x.store.get(x.key).stops.filter((s) => s.title.startsWith('sleep 20')).length, 1);
  });
}

test('답이 끝난 직후 목록을 못 읽어도, 좁히면 그 명령이 끝나고 다시 읽어 작업판에 보임', async (t) => {
  const x = await start(t, LEFTOVER, { codexApi: {}, options: { approval: 'full-access' } });
  const real = x.orch.codexApi.terminals;
  let fails = 0;
  x.orch.codexApi.terminals = async () => { fails += 1; return null; };
  await x.say('띄워');
  await until(() => fails > 0, 1000);
  assert.equal(shells(x).length, 0);
  assert.equal(x.orch.termTimers.has(x.key), true, '다시 읽기를 걸어 둠');
  x.orch.codexApi.terminals = real;
  await x.pick({ approval: 'read-only' });
  assert.match(x.log(), /terminate:t1:77/);
  assert.equal(shells(x)[0].state, 'stopped');
});

test('계속 못 읽어도 그 명령을 띄운 Codex 가 있으면 끝났다고 하지 않음', async (t) => {
  const x = await start(t, LEFTOVER, { codexApi: {} });
  await x.say('띄워');
  await until(() => shells(x).length === 1, 3000);
  for (let n = 0; n < 8; n += 1) x.orch.terminalBoard(x.key, null);
  assert.equal(shells(x)[0].state, 'running');
});

test('명령 둘 가운데 하나를 못 끝내고 끄면, 끝낸 것만 멈춤으로 남음', async (t) => {
  const x = await start(t, { ...LEFTOVER, shell2: true }, { codexApi: {} });
  await x.say('띄워');
  await until(() => shells(x).length === 2, 3000);
  const clean = x.orch.codexApi.clean;
  x.orch.codexApi.clean = async (id) => { const r = await clean(id); return { ended: r.ended.filter((y) => y.title === 'sleep 30'), all: false }; }; // 하나는 끝내지 못했다고 답함
  await x.orch.stopForQuit(30e3);
  assert.deepEqual(x.store.get(x.key).stops.map((s) => s.title).filter((s) => s.startsWith('sleep')), ['sleep 30']);
});

test('한 번에 못 끝낸 명령: 끝낸 것과 남은 것을 따로 알려 줌', async (t) => {
  const x = await start(t, { ...LEFTOVER, shell2: true, stubborn: 1 }, { codexApi: {} });
  await x.say('띄워');
  await until(() => shells(x).length === 2, 3000);
  const r = await x.orch.codexApi.clean('t1');
  assert.deepEqual([r.ended.map((y) => [y.id, y.title]), r.all], [[['t1.78', 'sleep 30']], false]);
  assert.deepEqual((await x.orch.codexApi.clean('t1')).all, true);
});

test('[새 대화로 시작]: 옛 대화의 명령도 Claude 처럼 끝내고, 못 끝낸 것은 끝났다고 하지 않고 보이며 멈출 수 있음', async (t) => {
  for (const stubborn of [0, 1]) {
    const x = await start(t, { ...LEFTOVER, stubborn }, { codexApi: {} });
    await x.orch.chat(1, '띄워');
    await until(() => shells(x, 1).length === 1, 3000);
    x.orch.newSession(1, 'codex');
    assert.equal(x.orch.codexThreadOf(1), '');
    if (!stubborn) { await until(() => /terminate:t1:77/.test(x.log()) && !shells(x, 1).length, '명령이 끝나고 줄이 빠짐'); continue; }
    await wait(100);
    assert.deepEqual(shells(x, 1).map((r) => r.state), ['running']);
    await x.orch.terminals(1);
    assert.deepEqual(shells(x, 1).map((r) => r.state), ['running'], '다시 읽어도 그대로');
    assert.equal(await x.orch.stopTask(1, shells(x, 1)[0].id), true);
    assert.match(x.log(), /terminate:t1:77/);
  }
});

test('로그아웃·연결 끊기·방을 떠남: 도는 명령이 남지 않음', async (t) => {
  for (const leave of [(o) => o.stop(), (o) => o.disconnectPlatform('codex'), (o) => o.dropRoom(1)]) {
    const x = await start(t, { ...LEFTOVER, end: 'failed' }, { codexApi: {} });
    await x.orch.chat(1, '띄워').catch(() => {});
    await wait(50);
    leave(x.orch);
    await until(() => /terminate:t1:77/.test(x.log()), 3000);
  }
});

// 명령의 주인은 그 명령을 띄운 작업이에요. 앱 터미널로 열거나 다른 곳이 그 대화를 써도 바뀌지 않아요
const TERMINAL = (x) => { assert.equal(x.orch.useSession('terminal:abc', 'codex', 't1'), true); x.orch.releaseSession('terminal:abc', 'codex', 't1'); }; // main.mjs 의 터미널 열기·닫기
const launched = async (t, scope = null) => {
  const x = await start(t, LEFTOVER, { codexApi: {}, options: { approval: 'full-access' } });
  await (scope ? x.orch.chat(scope, '띄워') : x.say('띄워'));
  await until(() => shells(x, scope || x.key).length === 1, 3000);
  await until(() => !x.orch.codexLate.tasks(scope || x.key).length, 5000);
  return x;
};
const roomPick = (x, options) => x.orch.chatSet(1, { aiOptions: { codex: options } }); // 채널 1 에서 고른 방식
const sleeps = (rows) => rows.map((e) => e.text || '').filter((s) => s.includes('sleep 20'));

test('앱 터미널로 한 번 연 대화의 명령: 어디서든 방식을 바꿔도 시키지 않은 끝내기가 없음', async (t) => {
  const x = await launched(t);
  TERMINAL(x);
  await x.orch.applyOptions('codex'); // 다른 작업의 방식을 바꿀 때도 불려요
  assert.doesNotMatch(x.log(), /terminate/);
  assert.deepEqual(shells(x).map((r) => r.state), ['running']);
  await x.pick({ approval: 'read-only' }); // 이 작업을 좁히면 끝나요
  assert.deepEqual(shells(x).map((r) => [r.state, r.error]), [['stopped', tr('agents.codex.agentTooWide')]]);
});

test('앱 터미널로 연 뒤 그 대화를 떠나거나 앱을 꺼도 명령이 끝나고, 줄은 그 작업에 남음', async (t) => {
  const x = await launched(t);
  TERMINAL(x);
  assert.equal(await x.orch.closeCodex(x.key), true);
  assert.match(x.log(), /terminate:t1:77/);
  const y = await launched(t);
  TERMINAL(y);
  await y.orch.stopForQuit(30e3);
  assert.match(y.log(), /terminate:t1:77/);
  assert.equal(sleeps(y.entries()).length, 1);
});

test('주인을 모르는 명령: 방식을 좁힐 때는 짐작해 끝내지 않고, 떠날 때·끌 때는 끝나며, 남았으면 다 끝났다고 하지 않음', async (t) => {
  const x = await launched(t);
  const real = x.orch.codexApi.running;
  x.orch.codexScopes.clear();
  x.orch.codexApi.owners = () => [undefined];
  const narrowed = [], cleaned = [];
  x.orch.codexApi.narrow = async (tid, pick) => { narrowed.push(pick({ access: { sandbox: 'danger-full-access', approvalPolicy: 'never' } })); return []; };
  await x.pick({ approval: 'read-only' });
  assert.deepEqual(narrowed.map((r) => r.access.sandbox).filter((s) => s !== 'danger-full-access'), []);
  x.orch.codexApi.clean = async (tid) => { cleaned.push(tid); return { ended: [], all: false }; };
  assert.equal(await x.orch.closeCodex(x.key), false, '지금 세션의 것은 주인을 몰라도 끝내 보고, 못 끝냈으면 그렇게 답함');
  assert.deepEqual(cleaned, real());
});

test('홈의 대화를 채널로 이어 쓰면 띄워 둔 명령도 채널의 것이 됨: 홈의 방식은 닿지 않고, 채널을 떠나면 끝남', async (t) => {
  for (const [end, stops] of [[(x) => x.orch.newSession(1, 'codex'), 0], [(x) => x.orch.stopForQuit(30e3), 1]]) {
    const x = await launched(t);
    roomPick(x, { approval: 'full-access' });
    x.orch.adoptSession(1, { ai: 'codex', sessionId: 't1' });
    await until(() => shells(x, 1).some((r) => r.state === 'running'), 3000);
    assert.doesNotMatch(x.log(), /terminate/, '옮겨 온 대화의 명령은 옛 세션과 함께 끝내지 않음');
    x.store.put(x.key, { options: { approval: 'read-only' } });
    await end(x);
    await until(() => /terminate:t1:77/.test(x.log()), 3000);
    assert.equal(sleeps(x.orch.logs.readLog(1)).length, stops);
    assert.equal(sleeps(x.entries()).length, 0);
  }
});

test('앱을 끄며 멈춘 차례가 돌리던 명령은 그 차례의 멈춤 줄 하나로 충분함. 앞서 따로 떠 있던 것만 제 줄이 남음', async (t) => {
  const x = await start(t, { ...LEFTOVER, early: 'end', ask: true, hold: true }, { codexApi: {}, options: { approval: 'full-access' }, ask: never });
  const said = x.say('띄워').catch(() => {});
  await until(() => x.orch.codexRuns?.has(x.key) && x.cards.length, 3000);
  await x.orch.stopForQuit(30e3);
  await said;
  assert.match(x.log(), /terminate:t1:77/, '명령은 끝남');
  assert.deepEqual(sleeps(x.entries()), []);
});

test('줄 이름이 바뀌어 옛 세션이 다른 줄로 열려도(own-<세션>), 명령은 띄운 줄의 것: 새 줄의 방식은 닿지 않고 띄운 줄을 떠나면 끝남', async (t) => {
  const x = await launched(t), own = 'solo:codex:own-t1';
  x.store.put(own, { ...x.store.get(x.key), sessionId: 't1', options: { approval: 'read-only' } });
  x.store.put(x.key, { sessionId: 't2' }); // 처음부터·갈래로 새 세션
  assert.equal(x.orch.useSession(own, 'codex', 't1'), true);
  x.orch.releaseSession(own, 'codex', 't1');
  await x.orch.applyOptions('codex');
  assert.doesNotMatch(x.log(), /terminate/);
  await x.orch.terminals(x.key);
  assert.deepEqual(shells(x).map((r) => r.state), ['running'], '띄운 줄의 작업판에 그대로');
  await x.orch.stopForQuit(30e3);
  assert.deepEqual([sleeps(x.entries()).length, sleeps(x.orch.solo.logs.readLog(own)).length], [1, 0]);
});

test('한 대화에 두 작업이 띄운 명령이 섞여도 저마다의 것만 좁히고 끝냄. 이어받으면 주인이 옮겨 가고, 끝난 명령은 잊음', async () => {
  const run = (scope) => ({ access: { sandbox: 'danger-full-access', approvalPolicy: 'never' }, scope });
  const make = () => {
    let rows = [{ itemId: 'a', processId: '1' }, { itemId: 'b', processId: '2' }, { itemId: 'c', processId: '3' }];
    const c = new CodexCommands(async (method, { processId }) => { if (method.endsWith('/list')) return { data: rows }; rows = rows.filter((r) => r.processId !== processId); return { terminated: true }; });
    c.note('turn/started', { threadId: 't', turn: { id: 'u1' } });
    for (const id of ['a', 'b', 'c']) c.note('item/started', { threadId: 't', item: { type: 'commandExecution', id } });
    c.from('t', 'a', run(1)); c.from('t', 'b', run(2)); // c: 누가 띄웠는지 모름
    c.note('turn/completed', { threadId: 't' });
    return { c, left: () => rows.map((r) => r.itemId) };
  };
  const narrow = (scope) => (r) => (r.scope === scope ? { ...r, access: { sandbox: 'read-only', approvalPolicy: 'on-request' } } : r);
  const x = make();
  assert.deepEqual((await x.c.narrow(['t'], narrow(2))).map((e) => e.row.itemId), ['b']);
  assert.deepEqual(x.left(), ['a', 'c']);
  await x.c.list('t');
  assert.deepEqual(x.c.owners('t'), [1, undefined]);
  const y = make(), ended = [];
  assert.equal(await y.c.endAll('t', { mine: (by) => by === 1, ended }), true);
  assert.deepEqual([ended.map((r) => [r.itemId, r.scope, r.turn]), y.left()], [[['a', 1, 't:u1']], ['b', 'c']]);
  y.c.give('t', 3);
  assert.deepEqual(y.c.owners('t'), [3, undefined]);
  assert.equal(await y.c.endAll('t'), true);
  assert.deepEqual([y.left(), y.c.threads.size], [[], 0], '떠날 때·끌 때는 모르는 것까지');
});

test('한 명령을 두 곳이 함께 끝내면(하나씩 멈추기와 모두 멈추기) 늦은 쪽이 없다는 답을 받아도 앱이 끝낸 것으로 남음. 둘 다 못 끝냈으면 표시도 남지 않음', async () => {
  for (const works of [true, false]) {
    const answers = [], c = new CodexCommands((_method, _params) => new Promise((done) => { answers.push(done); })), item = `twice-${works}`;
    const both = Promise.all([c.end('t', { itemId: item, processId: '1' }), c.end('t', { itemId: item, processId: '1' })]);
    answers[1]({ terminated: false }); await null;
    answers[0]({ terminated: works });
    assert.deepEqual([await both, commandCut(item)], [[works, false], works ? 'ended' : undefined]);
  }
});

// 되감기: 띄운 것을 본 적 없는 대화는 목록을 읽지 못해도 막지 않아요
// silent: 목록에 답이 없는 Codex 면 조회의 제한 시간을 한 번만 지나게 해요(또 기다리면 끝나지 않음). 아니면 제한 시간 없이 끝나야 해요
const rewound = async (t, x, silent = false) => {
  const reverted = [];
  x.orch.sessionApi.codexRevert = async (sid) => { reverted.push(sid); };
  await until(() => !x.orch.codexLate.tasks(x.key).length, 5000);
  x.orch.rewindWait ??= 60e3; // 또 기다리는 것을 바깥 한도(12초)가 대신 끝내 주지 않게
  const limits = heldTimers(t, INFO_MS);
  let said = '';
  void x.orch.rewind(x.key, x.entries().find((e) => e.type === 'me').id, {}).then(() => 'ok', (e) => e.message).then((v) => { said = v; });
  if (silent) { await until(() => limits.size, '목록을 조회함'); assert.equal(said, ''); limits.fire(); }
  await until(() => said, silent ? '한 번만 기다리고 되감기가 끝남' : '기다리지 않고 되감기가 끝남');
  limits.stop();
  return { said, reverted };
};
for (const list of ['unknown', 'error', 'silent']) test(`되감기: 명령을 띄운 적 없는 대화는 명령 목록을 읽지 못해도(${list}) 기다리지 않고 되감음`, async (t) => {
  const x = await start(t, { delay: 10, list }, { codexApi: {} });
  await x.say('첫 말');
  const r = await rewound(t, x);
  assert.deepEqual([r.said, r.reverted], ['ok', ['t1']]);
});

test('되감기: 띄운 명령이 있는데 목록을 읽지 못하면 확인하지 못했다고 알리고, 한 번만 기다림. 그런 기능이 없는 Codex 는 막지 않음', async (t) => {
  for (const [list, said] of [['silent', tr('notes.local.orch.rewindUnchecked')], ['error', tr('notes.local.orch.rewindUnchecked')], ['unknown', 'ok']]) {
    const x = await start(t, { ...LEFTOVER, list }, { codexApi: {}, options: { approval: 'full-access' } });
    await x.say('띄워');
    const r = await rewound(t, x, list === 'silent');
    assert.deepEqual([r.said, r.reverted.length], [said, said === 'ok' ? 1 : 0], list);
  }
  const x = await launched(t);
  x.orch.codexApi.clean = never;
  x.orch.rewindWait = 100;
  assert.equal((await rewound(t, x)).said, tr('notes.local.orch.rewindUnchecked'), '끝내라는 말에 답이 없어도 오래 붙잡지 않음');
});

test('로그아웃 때 못 끝낸 명령: 다음 계정에는 보이지도 걸리지도 않고, 앱을 끌 때 끝남. 같은 계정이 돌아오면 다시 제 것', async (t) => {
  for (const next of [{ id: 2, name: '김시험', email: 'b@test.local' }, me]) {
    const x = await start(t, { ...LEFTOVER, stubborn: 2 }, { codexApi: {} });
    await x.orch.chat(1, '띄워');
    await until(() => shells(x, 1).length === 1 && !x.orch.codexLate.tasks(1).length, 5000);
    x.orch.setUser(null);
    await until(() => /terminate:t1:77/.test(x.log()), 3000);
    await wait(100);
    assert.deepEqual(x.orch.codexApi.running(), ['t1']);
    const told = sleeps(x.orch.logs.readLog(1)).length; // 떠난 계정의 기록에 남은 줄(시험의 기록은 계정을 가르지 않음)
    x.orch.setUser(next);
    const same = next === me;
    if (!same) x.orch.store.setRoom(1, { [sessionSlot('codex')]: undefined }); // 실제 저장은 계정마다 따로
    assert.equal((await x.orch.terminals(1)).length, same ? 1 : 0);
    assert.deepEqual(x.orch.codexCommandsOf(1), same ? ['t1'] : []);
    if (same) continue;
    roomPick(x, { approval: 'read-only' });
    await x.orch.applyOptions('codex', null, 1);
    assert.equal(x.log().match(/terminate:t1:77/g).length, 1, '다음 계정의 방식에 걸리지 않음');
    await x.orch.stopForQuit(30e3);
    assert.equal(sleeps(x.orch.logs.readLog(1)).length, told, '다음 계정의 기록에 줄을 남기지 않음');
    await x.orch.stopForQuit(30e3);
    assert.deepEqual(x.orch.codexApi.running(), []);
  }
});

test('채널로 이어 쓰면 바로 그때 채널의 방식으로 좁힘: 까닭이 채널에 남고, 홈에는 줄이 남지 않으며, 다른 작업의 설정은 닿지 않음', async (t) => {
  for (const wide of [false, true]) {
    const x = await launched(t);
    if (wide) roomPick(x, { approval: 'full-access' });
    x.orch.adoptSession(1, { ai: 'codex', sessionId: 't1' });
    assert.deepEqual(shells(x), [], '이어 쓴 대화의 줄은 홈에서 바로 사라짐');
    const said = [[wide ? 'running' : 'stopped', wide ? undefined : tr('agents.codex.agentTooWide')]];
    await until(() => shells(x, 1)[0]?.state === said[0][0], '채널의 줄');
    await wait(150);
    assert.deepEqual(shells(x, 1).map((r) => [r.state, r.error]), said);
    const ends = x.log().match(/terminate/g)?.length || 0;
    const other = await x.orch.solo.create('codex', x.work);
    x.store.put(other, { options: { approval: 'full-access', effort: 'high' } });
    await x.orch.applyOptions('codex', null, other);
    assert.equal(x.log().match(/terminate/g)?.length || 0, ends);
    assert.deepEqual(shells(x, 1).map((r) => [r.state, r.error]), said);
  }
});

test('홈 작업을 지우면 그 작업이 띄운 명령은 앞 세션의 것까지 끝남', async (t) => {
  const x = await launched(t);
  x.store.put(x.key, { sessionId: 't9' }); // 이어 갈 세션을 찾지 못해 새 번호로 이어 감
  const r = await x.orch.solo.manageOne('delete', x.key, { ai: 'codex', sessionId: 't9', cwd: x.work });
  assert.equal(r, '');
  assert.match(x.log(), /terminate:t1:77/);
  assert.deepEqual(x.orch.codexApi.running(), []);
});

test('한 세션을 두 줄이 가리켜도 명령은 띄운 줄의 것 하나로만 보임. 정보 없는 own-<세션> 줄도 제 세션을 알고, 띄운 줄이 없어지면 그 세션의 줄이 맡음', async (t) => {
  const x = await launched(t), own = 'solo:codex:own-t1';
  assert.equal(x.orch.codexThreadOf(own), 't1');
  await x.orch.terminals(own);
  await x.orch.terminals(x.key);
  assert.deepEqual([shells(x).length, shells(x, own).length], [1, 0]);
  assert.equal(await x.orch.closeCodex(own), true);
  assert.doesNotMatch(x.log(), /terminate/, '다른 줄을 떠나도 띄운 줄의 것은 그대로');
  x.store.remove(x.key);
  await x.orch.terminals(own);
  assert.equal(shells(x, own).length, 1);
  assert.equal(await x.orch.closeCodex(own), true);
  assert.match(x.log(), /terminate:t1:77/);
});

test('되감기는 그 세션의 명령을 띄운 줄과 상관없이 모두 끝낸 뒤에 함', async (t) => {
  const x = await launched(t), own = 'solo:codex:own-t1';
  x.store.put(own, { ...x.store.get(x.key), sessionId: 't1' });
  assert.equal(await x.orch.closeCodex(own, { whole: true }), true);
  assert.match(x.log(), /terminate:t1:77/);
});

// S2A-48: 스레드를 내려놓고 다시 이으면 뒤에서 도는 것이 함께 끝나요. 넓힌 것은 내려놓지 않고 다음 차례에 실어 보내고, 좁힌 것은 지금처럼 내려놓아요.
const wired = (t) => {
  const file = join(home, `wire${seq + 1}`);
  process.env.FAKE_CODEX_WIRE = file;
  t.after(() => { delete process.env.FAKE_CODEX_WIRE; });
  return () => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.method === 'turn/start').map((m) => m.params);
};
test('넓힌 뒤 말을 보내도 띄워 둔 명령이 끊기지 않고, 그 차례부터 새 방식으로 돎', async (t) => {
  const turns = wired(t);
  const x = await start(t, { delay: 'go', shell: true, shellBy: 'main', shellMs: 60e3 }, { codexApi: {}, options: { approval: 'auto' } });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  await x.pick({ approval: 'full-access' });
  await x.say('3+2는?');
  await x.orch.terminals(x.key);
  assert.doesNotMatch(x.log(), /unsubscribe|terminate/);
  assert.deepEqual(shells(x).map((r) => r.state), ['running']);
  assert.deepEqual([turns()[1].sandboxPolicy, turns()[1].approvalPolicy], [{ type: 'dangerFullAccess' }, 'never']);
  await x.say('또');
  assert.equal(turns()[2].sandboxPolicy, undefined, '이미 바뀌어 다시 싣지 않음');
});

test('넓힌 뒤 말을 보내도 뒤에서 도는 보조 에이전트가 끊기지 않음', async (t) => {
  const x = await start(t, { delay: 'go' }, { options: { approval: 'read-only' } });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await x.pick({ approval: 'auto' });
  await x.say('3+2는?');
  assert.doesNotMatch(x.log(), /unsubscribe/);
  assert.equal(x.rows()[0]?.state, 'running');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  assert.equal(readFileSync(x.file, 'utf8'), '하나\n');
});

test('뒤에서 도는 것이 없거나 좁힌 것이면 지금처럼 내려놓고 다시 이음', async (t) => {
  const x = await start(t, { delay: 'go' }, { options: { approval: 'auto' } });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  x.now('go');
  await until(() => x.rows()[0]?.state === 'done', 4000);
  await x.pick({ approval: 'full-access' });
  await x.say('하나');
  assert.equal(x.log().match(/unsubscribe:t1/g)?.length, 1);
  await x.pick({ approval: 'read-only' });
  await x.say('둘');
  assert.equal(x.log().match(/unsubscribe:t1/g)?.length, 2);
});

// 작은 것 3: 사람이나 앱이 멈춘 명령은 "끝남"이 아니라 "멈춤"
test('멈추기를 누른 명령은 멈춤으로, 저절로 끝난 명령은 끝남으로. 좁히며 함께 끊긴 명령도 멈춤', async (t) => {
  const run = async (late) => {
    const x = await start(t, { delay: 100, shell: true, shellBy: 'main', shellMs: 60e3, ...late }, { codexApi: {}, options: { approval: 'auto' } });
    await x.say('보조 에이전트를 띄우고 기다리지 마');
    await until(() => shells(x).some((r) => r.state === 'running'), 3000);
    return x;
  };
  const x = await run({});
  const told = [];
  x.orch.on('log', (scope, e) => { if (scope === x.key) told.push([e.type, !!e.stopped, e.text]); });
  await x.orch.stopTask(x.key, shells(x)[0].id);
  assert.deepEqual(shells(x).map((r) => r.state), ['stopped'], '다시 읽지 않아도');
  await x.orch.terminals(x.key);
  assert.deepEqual(told, [['error', true, `‘${shells(x)[0].title}’ 멈춤`]], '멈춘 줄이 대화에도 하나 남음(Claude 와 같게)');
  const y = await run({ shellMs: 'sh' });
  y.now('sh');
  await until(() => shells(y)[0].state !== 'running', '명령이 끝남');
  await y.orch.terminals(y.key);
  assert.deepEqual(shells(y).map((r) => r.state), ['done']);
  const over = y.orch.logOf(y.key).readLog(y.key).find((e) => e.type === 'session' && e.auto === true);
  assert.match(autoNote(over, []), /^‘.+’ 끝남 · \d+초$/, '작업판에서 줄이 사라진 뒤에도 걸린 시간이 남음');
  assert.equal(autoNote(slimEntry(over), []), autoNote(over, []), '폰도 같음');
  const s = await run({ shellMs: 'sh', stubborn: 9 });
  await assert.rejects(s.orch.stopTask(s.key, shells(s)[0].id));
  assert.deepEqual(shells(s).map((r) => r.state), ['running'], '멈추지 못함');
  s.now('sh');
  await until(() => shells(s)[0].state !== 'running', '명령이 끝남');
  await s.orch.terminals(s.key);
  assert.deepEqual(shells(s).map((r) => r.state), ['done'], '멈추지 못한 명령이 저절로 끝남');
  const z = await run({});
  z.orch.codexApi.narrow = async () => []; // 띄운 방식이 넓지 않아 미리 끝내지 않은 명령
  await z.pick({ approval: 'read-only' });
  await z.say('3+2는?');
  await z.orch.terminals(z.key);
  assert.match(z.log(), /unsubscribe:t1/);
  assert.deepEqual(shells(z).map((r) => r.state), ['stopped']);
});

test('내 설정 따르기로 쓰다 설정에서 값을 지워 다음 말이 좁아질 때 함께 끊긴 명령도 끝남이 아니라 멈춤', async (t) => {
  const file = join(home, `config${seq + 1}`);
  writeFileSync(file, JSON.stringify({ sandbox_mode: 'workspace-write', approval_policy: 'on-request' }));
  process.env.FAKE_CODEX_CONFIG_FILE = file;
  t.after(() => { delete process.env.FAKE_CODEX_CONFIG_FILE; });
  const x = await start(t, { delay: 100, shell: true, shellBy: 'main', shellMs: 60e3 }, { codexApi: {} });
  await x.say('보조 에이전트를 띄우고 기다리지 마');
  await until(() => shells(x).some((r) => r.state === 'running'), 3000);
  await x.say('그대로');
  assert.doesNotMatch(x.log(), /unsubscribe/, '달라진 것이 없으면 내려놓지 않음');
  x.orch.codexApi.narrow = async () => [];
  writeFileSync(file, '{}');
  await x.say('3+2는?');
  await x.orch.terminals(x.key);
  assert.match(x.log(), /unsubscribe:t1/);
  assert.deepEqual(shells(x).map((r) => r.state), ['stopped']);
});

test('Codex 가 갑자기 죽으면 돌던 명령은 끝남이 아니라 멈춤으로 남음. 죽기 전에 끝난 명령은 끝남', async (t) => {
  const run = async (late) => {
    const x = await start(t, { delay: 100, shell: true, shellBy: 'main', ...late }, { codexApi: {}, options: { approval: 'auto' } });
    await x.say('보조 에이전트를 띄우고 기다리지 마');
    await until(() => shells(x).some((r) => r.state === 'running'), 3000);
    await x.orch.terminals(x.key); // 답이 끝난 뒤에도 돌던 것을 봄
    if (late.shellMs === 'sh') { x.now('sh'); await until(() => shells(x)[0].state !== 'running', '명령이 끝남'); }
    x.now('die');
    await until(() => !codexState().alive, 'Codex 가 죽음');
    await x.orch.terminals(x.key);
    return x;
  };
  const ended = (x) => x.entries().filter((e) => e.type === 'session' && e.auto).length;
  const x = await run({ shellMs: 60e3, dieMs: 'die' });
  assert.deepEqual(shells(x).map((r) => r.state), ['stopped']);
  assert.equal(ended(x), 0, '끝났다고 하지 않음');
  assert.equal(x.entries().filter((e) => e.type === 'error' && e.stopped).length, 1, '말없이 사라지지 않음');
  assert.deepEqual((x.store.get(x.key).stops || []).map((s) => !!s.done), [false], '다시 켠 뒤에도 멈춤');
  await x.orch.terminals(x.key);
  assert.equal((x.store.get(x.key).stops || []).length, 1, '한 번만');
  const y = await run({ shellMs: 'sh', dieMs: 'die' });
  assert.deepEqual(shells(y).map((r) => r.state), ['done']);
  assert.equal(ended(y), 1);
});

// S2A-50: 로그아웃도 앱을 끈 것처럼 멈춘 명령마다 한 줄(홈은 지난 기록에 되살릴 이름, 채널은 이 Mac 의 기록)
test('로그아웃으로 멈춘 명령도 멈춤 한 줄이 남음(홈·채널). 다른 계정이 드나들어도 늘지 않고, 도는 차례의 것은 그 차례의 멈춤으로 충분함', async (t) => {
  for (const scope of [null, 1]) {
    const x = await launched(t, scope), stops = () => (scope ? sleeps(x.orch.logs.readLog(1)) : (x.store.get(x.key).stops || []).map((s) => s.title)).length;
    x.orch.setUser(null);
    assert.equal(stops(), 1);
    await until(() => /terminate:t1:77/.test(x.log()), 3000);
    x.orch.setUser({ ...me, id: 2 });
    x.orch.setUser(null);
    assert.equal(stops(), 1);
  }
  const y = await start(t, { ...LEFTOVER, early: 'end', ask: true, hold: true }, { codexApi: {}, options: { approval: 'full-access' }, ask: never });
  const said = y.say('띄워').catch(() => {});
  await until(() => y.orch.codexRuns?.has(y.key) && y.cards.length, 3000);
  await y.orch.terminals(y.key);
  assert.equal(shells(y).length, 1);
  y.orch.setUser(null);
  await said;
  assert.equal(y.store.get(y.key).stops, undefined);
});

// 작은 것 4: 도는 명령이 있는 작업을 삭제하거나 더 좁은 채널로 옮기기 전에, 보관 창과 같은 말로 백그라운드 작업이 멈춘다고 말함
test('도는 명령이 있는 작업: 삭제 창이 백그라운드 작업이 멈춘다고 말하고, 옮기면 멈추는지는 채널의 방식에 따라 미리 앎', async (t) => {
  const x = await launched(t), asked = [];
  x.orch.solo.source = { api: {}, refresh: async () => ({ claude: [], codex: [{ id: 't1', name: '작업', cwd: x.work, at: 1 }], codexArchived: [], elsewhere: new Set(), errors: {}, partial: false, waiting: [] }), latest() { return this.refresh(); }, snapshot() { return this.refresh(); }, reread: async () => false, find: () => null, reset() {} };
  x.orch.solo.confirm = async (a) => { asked.push(a.message); return { ok: false }; };
  await x.orch.solo.manage('delete', [x.key]);
  assert.match(asked[0], /되돌릴 수 없어요\. 백그라운드 작업 1개가 멈춰요\.$/);
  roomPick(x, { approval: 'auto' });
  assert.deepEqual(await x.orch.moveStops(1, x.key), { jobs: 1 }, '묻지 않기로 띄운 명령을 알아서 판단 채널로');
  roomPick(x, { approval: 'full-access' });
  assert.deepEqual(await x.orch.moveStops(1, x.key), { jobs: 0 }, '같은 방식이면 이어 돎');
  // 앞서 가져온 작업 때문에 지금 달라진 방식이 아니라, 옮긴 뒤 쓸 방식(채널의 원래 방식)으로 봐요
  x.orch.holdRoomMode(1, 'codex', { approval: 'read-only' });
  assert.equal(x.orch.pickedOptions(1, 'codex').approval, 'read-only');
  assert.deepEqual(await x.orch.moveStops(1, x.key), { jobs: 0 }, '앞 작업만 좁은 채널: 멈추지 않는데 멈춘다고 하지 않음');
  x.orch.restoreModes(1, ['codex']);
  roomPick(x, { approval: 'read-only' });
  x.orch.holdRoomMode(1, 'codex', { approval: 'full-access' });
  assert.equal(x.orch.pickedOptions(1, 'codex').approval, 'full-access');
  assert.deepEqual(await x.orch.moveStops(1, x.key), { jobs: 1 }, '앞 작업의 계획만 넓게 승인한 채널: 멈추는데 말하지 않는 일이 없음');
  x.orch.restoreModes(1, ['codex']);
  roomPick(x, { approval: 'full-access' });
  assert.doesNotMatch(x.log(), /terminate/, '보기만 함');
  assert.equal(slimRow((await x.orch.solo.list()).rows.find((r) => r.key === x.key)).commands, true, '폰의 확인 시트도');
  await x.orch.stopTerminals(x.key);
  assert.deepEqual(shells(x).map((r) => r.state), ['stopped'], '모두 멈춘 것도 바로 멈춤으로');
  await x.orch.solo.manage('delete', [x.key]);
  assert.doesNotMatch(asked[1], /멈/);
});
