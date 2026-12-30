// Codex 가 답을 기다리지 않고 묻는 질문(request_user_input_async, S2A-37). 실제 runCodex·조정부를 가짜 app-server(fake-codex.cjs async-ask)에 이어 봅니다. 실제 AI 는 돌지 않아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { handoffPrints } from '../electron/workspaceHandoff.mjs';
import { setLocation } from '../electron/ai/locate.mjs';
import { runCodex, setCodexThreadName, setCodexTimeouts, stopCodex } from '../electron/ai/codex.mjs';
import { SessionSource, codexHistory } from '../electron/soloSessions.mjs';
import * as steerOrder from '../src/lib/steerOrder.js';
import { messageNo } from '../electron/ai/codexAsk.mjs';
import { entryFlags, entryParts } from '../src/lib/aiParts.js';
import { flowTurn } from '../src/lib/turnProgress.js';
import { slimEntry, slimPage, slimTurnParts } from '../electron/remoteAi.mjs';
import { exportEntries } from '../electron/exportChat.mjs';
import { QueueKeep } from '../electron/queueKeep.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = mkdtempSync(join(tmpdir(), 'ohabout-async-'));
const fake = join(home, 'codex');
writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
chmodSync(fake, 0o755);
setLocation('codex', fake);
setCodexTimeouts({ infoMs: 400 });
after(() => { stopCodex(); rmSync(home, { recursive: true, force: true }); });

const NAME = [{ title: '파일 이름을 무엇으로 할까요?', options: ['plan1.txt', 'plan2.txt'] }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
async function start(t, ask, { room = false, handoff = false } = {}) {
  stopCodex();
  const dir = join(home, `t${++seq}`), work = join(dir, 'work'), log = join(dir, 'log');
  mkdirSync(work, { recursive: true });
  writeFileSync(log, ''); writeFileSync(join(dir, 'thread'), '');
  Object.assign(process.env, { FAKE_CODEX_MODE: 'async-ask', FAKE_CODEX_ASYNC: JSON.stringify(ask), FAKE_CODEX_LOG: log, FAKE_CODEX_THREAD: join(dir, 'thread'), FAKE_CODEX_TID: 't', FAKE_CWD: work });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'codex' }], flow: false, title: '주문' });
  const disk = fakeDisk({ room: { folder: work } });
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const cards = [], names = new Map(), platform = { fails: false, wait: 30, threads: () => [] }; // platform: 가짜 Codex 의 이름 저장(fails: 실패, wait: 걸리는 ms)과 스레드 목록
  // 동료가 내 봇을 부른 글과 넘기기 카드(handoff): 작업 공간·확인·줄 서기는 모두 실제 코드로 지나가요
  const workspaces = handoff ? new Workspaces({ root: () => join(dir, 'workspaces'), server: () => 'http://test.local', userId: () => me.id }) : null;
  let card = null;
  if (handoff) {
    server.members.push({ ...server.members[0], userId: 2, name: '박동료', ai: 'codex' });
    const source = server.post(2, { kind: 'chat', body: '@윤시험님의 봇 파일을 만들어 줘', meta: { aiMentions: [me.id] } }).messages[0];
    card = server.post(me.id, { kind: 'chat', asAi: true, body: '확인이 필요해요.', meta: { aiMentionReplyTo: source.id, replyTo: source.id, botRequestBy: 2, botHandoff: { open: true, title: '파일 만들기', summary: '파일 하나', prints: handoffPrints(source, null) } } }).messages[0];
  }
  const orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(dir, 'undo'), askApproval: async () => 'deny',
    askChoice: (req) => new Promise((done) => {
      const card = { req, open: true, answer: (x) => { card.open = false; done(x); } };
      cards.push(card);
      req.signal?.addEventListener('abort', () => card.answer(null), { once: true });
    }),
    deps: {
      store: disk.store, logs: disk.logs, ...(workspaces ? { workspaces, ownAccess: { codex: async () => ({}) } } : {}), runners: { codex: runCodex }, codexApi: { terminals: async () => [] },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async (id, name) => { await sleep(platform.wait); await setCodexThreadName(id, name); if (platform.fails) throw new Error('이름을 저장하지 못함'); names.set(id, name); appendFileSync(log, `name:${name}\nnamed:${id}\n`); } },
      solo: { store, api: { listClaude: async () => [], listCodex: async () => platform.threads(), claudeElsewhere: async () => [], codexDelete: async () => {}, codexArchive: async () => {} }, home: dir, confirm: async () => ({ ok: true }) },
    },
  });
  orch.on('error', () => {});
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  t.after(() => { orch.stop(); stopCodex(); });
  if (handoff) {
    orch.setUser({ ...me, features: { botHandoff: true, agentFlag: true } });
    orch.localAgentAllowed = () => true;
    orch.roomAi.set(1, 'codex');
    const api = orch.conn.api.bind(orch.conn);
    orch.conn.api = async (method, path, body) => (/ai-consents/.test(path) ? { authors: [1, 2], callers: [1, 2] } : api(method, path, body));
    server.attach(me.id, orch);
    server.member(me.id).online = true;
  }
  const key = room ? 1 : await orch.solo.create('codex', work);
  const logs = room ? disk.logs : orch.solo.logs;
  return {
    orch, key, cards, names, platform, metaDir: join(dir, 'solo-meta'), accept: () => orch.acceptHandoff(1, card.id),
    say: async (text) => (room ? orch.chat(key, text) : orch.solo.chat(await orch.solo.prepare(key), text)),
    log: () => readFileSync(log, 'utf8'),
    codexTurns: () => { // Codex 가 스스로 남긴 대화(앱을 다시 켜면 이것만 읽어요)
      const turns = [];
      for (const { turn, item } of readFileSync(join(dir, 'thread'), 'utf8').split('\n').filter(Boolean).map(JSON.parse)) {
        if (turns.at(-1)?.id !== turn) turns.push({ id: turn, status: 'completed', items: [] });
        turns.at(-1).items.push(item);
      }
      return turns;
    },
    entries: () => logs.readLog(key),
    answer: (n, text) => cards[n].answer({ [cards[n].req.questions[0].id]: text }),
    question: () => logs.readLog(key).flatMap((e) => e.parts || []).find((p) => p.kind === 'question'),
  };
}

for (const room of [false, true]) {
  const where = room ? '채널의 작업 공간' : '홈 작업';
  test(`${where}: 질문 카드로 묻고, 차례가 도는 중에 답하면 그 차례에 이어 보냄`, async (t) => {
    const x = await start(t, { questions: NAME, wait: 60e3 }, { room });
    const said = x.say('파일 이름을 물어봐');
    await until(() => x.cards.length === 1, 4000);
    const q = x.cards[0].req.questions;
    assert.deepEqual([x.cards[0].req.roomId, q.length, q[0].question, q[0].options.map((o) => o.label)], [x.key, 1, NAME[0].title, NAME[0].options]);
    await until(() => x.orch.live.parts(x.key).some((p) => p.kind === 'question'));
    assert.equal(x.orch.live.parts(x.key).find((p) => p.kind === 'question').state, 'asking', '상태는 답 기다림(aiDoing.js waitsForMe)');
    assert.equal(x.orch.live.parts(x.key).some((p) => p.kind === 'text' && p.text.includes('plan1.txt')), false, '같은 질문을 글로 또 보이지 않음');
    x.cards[0].answer({ [q[0].id]: 'plan2.txt' });
    await said;
    assert.match(x.log(), /steer:plan2\.txt/);
    assert.deepEqual([x.question().state, Object.values(x.question().answers)], ['answered', ['plan2.txt']]);
    assert.equal(x.entries().filter((e) => e.type === 'ai').at(-1).text, '받았어요');
  });

  test(`${where}: 차례가 먼저 끝나도 카드가 남고, 답하면 다음 말로 보냄`, async (t) => {
    const x = await start(t, { questions: NAME }, { room });
    await x.say('파일 이름을 물어봐');
    assert.equal(x.orch.running.has(x.key), false);
    assert.equal(x.cards[0]?.open, true, '차례가 끝났다고 닫지 않음');
    assert.equal(x.entries().find((e) => e.type === 'ai').text, '파일 이름 선택을 기다리고 있습니다.');
    x.cards[0].answer({ [x.cards[0].req.questions[0].id]: 'plan1.txt' });
    await until(() => x.entries().filter((e) => e.type === 'ai').length === 2, 4000);
    assert.match(x.log(), /said:plan1\.txt/);
    assert.equal(x.entries().filter((e) => e.type === 'me').at(-1).text, 'plan1.txt');
    assert.deepEqual([x.question().state, Object.values(x.question().answers)], ['answered', ['plan1.txt']]);
  });
}

// 대화에 접지 않고 보이는 조각(turnProgress.js flowTurn)
const talk = (parts) => flowTurn(parts).filter((b) => b.kind === 'show').flatMap((b) => b.parts);

test('넘긴 요청이 도는 중에 답하면 그 차례에 끼워 넣지 않고, 끝난 뒤 내 말로 보냄', async (t) => {
  const x = await start(t, { questions: NAME, wait: 1200 }, { room: true, handoff: true });
  assert.deepEqual(await x.accept(), { started: true });
  await until(() => x.cards.length === 1, 4000);
  assert.equal(x.entries().find((e) => e.handoff)?.handoff.state, 'running', '넘긴 차례가 도는 중');
  assert.equal(x.orch.steers.has(1), true, '끼워 넣을 통로는 열려 있음');
  x.cards[0].answer({ [x.cards[0].req.questions[0].id]: 'plan2.txt' });
  await until(() => x.entries().filter((e) => e.type === 'ai').length === 2, 6000);
  assert.doesNotMatch(x.log(), /steer:/);
  const said = x.log().split('said:');
  assert.equal(said.length, 3, '넘긴 차례 하나, 내 답 하나');
  assert.match(said[1], /파일을 만들어 줘/);
  assert.doesNotMatch(said[1], /plan2\.txt/);
  assert.match(said[2], /plan2\.txt/);
  assert.equal(x.entries().filter((e) => e.type === 'me').at(-1).text, 'plan2.txt');
  assert.deepEqual([x.question().state, Object.values(x.question().answers)], ['answered', ['plan2.txt']]);
});

test('카드로 답하지 않고 말을 보내면 카드를 닫고, 질문은 접히지 않고 남음', async (t) => {
  const x = await start(t, { questions: NAME });
  await x.say('파일 이름을 물어봐');
  await x.say('plan3.txt 로 해');
  assert.equal(x.cards[0].open, false);
  await until(() => x.question().state === 'skipped', 2000);
  const e = x.entries().find((y) => y.type === 'ai');
  assert.ok(talk(entryParts(e)).some((p) => p.kind === 'question' && p.questions[0].question === NAME[0].title));
  assert.equal(x.log().match(/said:/g).length, 2, '카드 때문에 또 보내지 않음');
});

test('카드를 닫으면(답하지 않음) 아무것도 보내지 않음', async (t) => {
  const x = await start(t, { questions: NAME });
  await x.say('파일 이름을 물어봐');
  x.cards[0].answer(null);
  await until(() => x.question().state === 'skipped', 2000);
  assert.equal(x.log().match(/said:/g).length, 1);
});

test('질문이 여럿이면 번호로 답을 가르고, 따로 온 두 질문은 하나에 답해도 나머지가 남음', async (t) => {
  const x = await start(t, { asks: [[...NAME, { title: '줄 수는?', options: null }], [{ title: '색은?', options: ['빨강'] }]], wait: 60e3 });
  const said = x.say('물어봐');
  await until(() => x.cards.length === 2, 4000);
  const [a, b] = x.cards[0].req.questions;
  x.cards[0].answer({ [a.id]: 'plan1.txt', [b.id]: '세 줄' });
  await until(() => /steer:1\. plan1\.txt/.test(x.log()), 3000);
  assert.match(x.log(), /steer:1\. plan1\.txt\n2\. 세 줄/);
  assert.equal(x.cards[1].open, true);
  await said;
  x.cards[1].answer(null);
});

test('멈추거나 실패한 차례의 질문은 카드가 남지 않음', async (t) => {
  const x = await start(t, { questions: NAME, wait: 60e3 });
  const said = x.say('물어봐').catch(() => {});
  await until(() => x.cards.length === 1, 4000);
  x.orch.cancel(x.key);
  await said;
  assert.equal(x.cards[0].open, false);
  const y = await start(t, { questions: NAME, end: 'failed' });
  await y.say('물어봐').catch(() => {});
  await until(() => y.cards[0]?.open === false, 3000);
});

test('대화를 지우거나 로그아웃하면 남은 카드를 닫고 보내지 않음', async (t) => {
  const x = await start(t, { questions: NAME });
  await x.say('물어봐');
  x.orch.setUser(null);
  await until(() => !x.cards[0].open, 2000);
  assert.equal(x.log().match(/said:/g).length, 1);
});

test('모르는 모양으로 오면 글로 보이고 접지 않음(폰도)', async (t) => {
  for (const questions of [null, [{ prompt: '다른 모양' }], [{ title: '이름?', options: [{ value: 1 }] }]]) {
    const x = await start(t, { questions, text: '파일 이름은 무엇으로 할까요? plan1 / plan2' });
    await x.say('물어봐');
    assert.equal(x.cards.length, 0);
    const e = x.entries().find((y) => y.type === 'ai');
    assert.equal(e.text, '파일 이름 선택을 기다리고 있습니다.');
    const shown = (parts) => talk([{ id: 'c', kind: 'tool', status: 'done', group: 'command' }, ...parts]).some((p) => p.kind === 'text' && p.text.includes('plan1 / plan2'));
    assert.ok(shown(entryParts(e)));
    assert.ok(shown(slimTurnParts(e).parts), '폰에 보낸 조각도');
  }
});

test('물을 곳이 없는 실행(봇 등)은 답 글에 질문을 넣음', async (t) => {
  await start(t, { questions: NAME });
  const r = await runCodex({ mode: 'chat', cwd: process.env.FAKE_CWD, prompt: '물어봐', aiOptions: {}, askApproval: async () => 'deny', signal: new AbortController().signal });
  assert.match(r.text, /파일 이름을 무엇으로 할까요\?[\s\S]*plan1\.txt[\s\S]*기다리고 있습니다/);
});

const SECRET = [{ title: 'DB 비밀번호를 알려 주세요', options: ['환경 변수'] }], ODD = '붉은 말 열두 마리'; // ODD: 모양으로는 비밀인지 알 수 없는 값
for (const room of [false, true]) for (const wait of [true, false]) {
  test(`${room ? '채널의 작업 공간' : '홈 작업'}, 차례가 ${wait ? '도는 중' : '끝난 뒤'}: 직접 쓴 비밀번호는 에이전트에게만 가고 내 말풍선에도 가려서 남음`, async (t) => {
    const x = await start(t, { questions: SECRET, ...(wait ? { wait: 60e3 } : {}) }, { room });
    const queues = [];
    x.orch.on('live', (key, state) => { if (state?.queue) queues.push(state.queue); });
    const said = x.say('물어봐');
    await until(() => x.cards.length === 1, 4000);
    if (!wait) await said;
    x.cards[0].answer({ [x.cards[0].req.questions[0].id]: 'hunter2' });
    if (wait) await said;
    await until(() => x.entries().filter((e) => e.type === 'ai').length === (wait ? 1 : 2), 4000);
    assert.match(x.log(), wait ? /steer:hunter2/ : /said:hunter2/, '보내는 글은 그대로');
    const mine = x.entries().filter((e) => e.type === 'me');
    assert.deepEqual(mine.map((e) => [e.text, !!e.masked]), [['물어봐', false], ['••••••', true]], '내 말은 한 번만');
    assert.deepEqual([x.question().state, Object.values(x.question().answers)], ['answered', ['••••••']]);
    assert.doesNotMatch(JSON.stringify([x.entries(), queues, x.entries().map((e) => slimEntry(e))]), /hunter2/, '기록·대기 줄·폰');
    assert.equal(slimEntry(mine[1]).aside, true, '폰의 [다시 하기]가 가린 글을 보내지 않음');
    assert.deepEqual([entryFlags(x.entries()).lastMe, entryFlags(x.entries()).lastAi], wait ? [0, 2] : [-1, -1], '가린 글을 고쳐 보내거나 다시 보내지 않음');
  });
}

// 끼워 넣지 못하는 차례(남의 요청을 받아 도는 차례 등)라 대기 줄에 선 가린 답
async function queuedSecret(t, room) {
  const x = await start(t, { questions: SECRET, wait: 60e3 }, { room });
  const dir = join(home, `keep${seq}`);
  mkdirSync(dir);
  const keep = () => { const k = new QueueKeep({ dir: () => dir, seal: (b) => b, open: (b) => b }); k.load(); return k; };
  x.orch.queueKeep = keep();
  const said = x.say('물어봐').catch(() => {});
  await until(() => x.cards.length === 1, 4000);
  const turn = x.orch.steers.get(x.key);
  turn.others = true;
  x.answer(0, 'hunter2');
  const waits = () => (x.orch.waiting.get(x.key) || []).find((q) => q.kind === 'chat');
  await until(waits, 4000);
  turn.others = false;
  const mine = () => x.entries().filter((e) => e.type === 'me').map((e) => [e.text, !!e.masked]);
  return { x, said, item: waits(), mine, keep, file: () => { try { return readFileSync(join(dir, 'queue.bin'), 'utf8'); } catch { return ''; } } };
}
for (const room of [false, true]) {
  const where = room ? '채널의 작업 공간' : '홈 작업';
  test(`${where}: 대기 줄에 선 가린 답은 끼워 넣거나 차례가 와도 에이전트에 원래 값으로 감`, async (t) => {
    const a = await queuedSecret(t, room);
    assert.equal(a.x.orch.live.queue(a.x.key)[0].text, '••••••');
    assert.deepEqual(await a.x.orch.queueAction(a.x.key, a.item.id, 'steer'), { ok: true });
    await a.said;
    assert.match(a.x.log(), /steer:hunter2\n/);
    assert.deepEqual(a.mine(), [['물어봐', false], ['••••••', true]]);
    const b = await queuedSecret(t, room);
    b.x.orch.cancel(b.x.key); // 멈추면 남은 요청은 보류
    await b.said;
    await until(() => b.item.held && b.item.open, 4000);
    b.x.orch.queueAction(b.x.key, b.item.id, 'send');
    await until(() => /^(?:said:)?hunter2$/m.test(b.x.log()), 4000); // 멈춘 뒤의 채널 말에는 앞에 채널 정보가 붙어요
    assert.deepEqual(b.mine(), [['물어봐', false], ['••••••', true]]);
    for (const { x } of [a, b]) assert.doesNotMatch(x.log(), /•/, '가린 글이 에이전트에 가지 않음');
  });

  test(`${where}: 가린 답을 줄에서 취소하면 값을 돌려주지 않고 같은 질문을 카드로 다시 물음`, async (t) => {
    const { x, item, mine, file } = await queuedSecret(t, room);
    assert.equal(x.orch.live.parts(x.key).find((p) => p.kind === 'question').state, 'answered');
    const back = x.orch.queueAction(x.key, item.id, 'cancel');
    assert.doesNotMatch(JSON.stringify(back), /hunter2/);
    assert.equal(back.text, '', '입력칸에 둘 글이 없음');
    await until(() => x.cards.length === 2, 4000);
    assert.deepEqual([x.cards[1].open, x.cards[1].req.questions], [true, x.cards[0].req.questions]);
    assert.equal(x.orch.live.parts(x.key).find((p) => p.kind === 'question').state, 'asking', '답을 기다리는 것으로');
    x.answer(1, 'swordfish7');
    await until(() => /steer:swordfish7\n/.test(x.log()), 4000);
    await until(() => x.entries().some((e) => e.type === 'ai'), 4000);
    assert.doesNotMatch(x.log(), /hunter2/, '취소한 값은 보내지 않음');
    assert.deepEqual(mine(), [['물어봐', false], ['••••••', true]]);
    assert.deepEqual([x.question().state, Object.values(x.question().answers), file()], ['answered', ['••••••'], '']);
  });

  test(`${where}: 가린 답이 줄에 선 채로 앱을 끄면 값은 남기지 않고, 다시 켜면 질문 카드로 다시 물음`, async (t) => {
    const { x, said, keep, file } = await queuedSecret(t, room);
    x.orch.queueKeep.hold();
    assert.match(file(), /DB 비밀번호를 알려 주세요/);
    assert.doesNotMatch(file(), /hunter2|•/);
    x.orch.cancel(x.key); // 꺼짐
    await said;
    for (const it of x.orch.waiting.get(x.key) || []) it.drop();
    const next = x.orch.queueKeep = keep();
    assert.deepEqual(next.take(), [], '입력칸으로 돌려놓지 않음');
    x.orch.askAgain(next.asks());
    await until(() => x.cards.length === 2, 4000);
    assert.equal(x.cards[1].req.questions[0].question, SECRET[0].title);
    assert.deepEqual(next.asks(), [], '이번 실행에 한 번만');
    assert.match(file(), /DB 비밀번호/, '답하기 전에 또 꺼지면 다음에 다시 물음');
    x.answer(1, 'swordfish7');
    await until(() => /^(?:said:)?swordfish7$/m.test(x.log()), 4000);
    await until(() => file() === '', 4000);
    assert.doesNotMatch(x.log(), /hunter2/);
    assert.equal(x.entries().findLast((e) => e.type === 'me').text, '••••••');
  });
}
for (const room of [false, true]) {
  const where = room ? '채널의 작업 공간' : '홈 작업', open = (x) => x.cards.map((c) => c.open);
  test(`${where}: 업데이트를 그만둘 때마다 다시 물은 카드가 돌아오고, 답하면 보냄`, async (t) => {
    const { x, file } = await queuedSecret(t, room);
    x.orch.steers.get(x.key).others = true;
    x.orch.on('queueKept', () => x.orch.askAgain(x.orch.queueKeep.asks()));
    for (const n of [2, 3]) {
      await x.orch.stopForQuit(1500);
      assert.match(file(), /DB 비밀번호/);
      x.orch.resumeAfterQuit();
      await until(() => x.cards.length === n, 4000);
      assert.deepEqual(open(x), Array.from({ length: n }, (_, i) => i === n - 1), '카드는 하나만 떠 있음');
    }
    x.answer(2, 'swordfish7');
    await until(() => /^(?:said:)?swordfish7$/m.test(x.log()), 4000);
    await until(() => file() === '', 4000);
    assert.doesNotMatch(x.log(), /hunter2/);
  });

  test(`${where}: 가린 답을 취소해 다시 뜬 카드를 둔 채 앱을 꺼도 다음에 또 물음`, async (t) => {
    const { x, item, keep, file } = await queuedSecret(t, room);
    x.orch.queueAction(x.key, item.id, 'cancel');
    await until(() => x.cards.length === 2, 4000);
    assert.doesNotMatch(file(), /hunter2/);
    await x.orch.stopForQuit(1500);
    assert.deepEqual(open(x), [false, false]);
    assert.deepEqual(keep().asks().map((r) => [r.scope, r.ask[0].question]), [[x.key, SECRET[0].title]]);
  });
}
test('채널의 AI 를 바꿔 답할 곳이 없으면: 다시 묻지 않고, 떠 있던 카드는 닫고, 줄에 선 가린 답은 다른 AI 에 보내지 않음', async (t) => {
  const seen = [];
  const toClaude = (x) => {
    x.orch.runners.claude = async ({ prompt }) => { seen.push(prompt); return { text: '네', sessionId: 'C1', blocked: [] }; };
    x.orch.joinedRooms = new Set([1]);
    x.orch.workspaceDefault = () => 'claude';
  };
  const errors = (x) => x.entries().filter((e) => e.type === 'error').map((e) => e.text);
  // 앱을 다시 켰을 때 이미 바뀌어 있음
  const a = await queuedSecret(t, true);
  a.x.orch.queueKeep.hold();
  a.x.orch.cancel(1);
  await a.said;
  const next = a.x.orch.queueKeep = a.keep();
  toClaude(a.x);
  a.x.orch.askAgain(next.asks());
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([a.x.cards.length, a.file()], [1, '']);
  // 카드가 떠 있고 답이 줄에 서 있는 동안 기본 플랫폼을 바꿈
  const b = await queuedSecret(t, true);
  toClaude(b.x);
  b.x.orch.askAgain([{ id: 'x', scope: 1, ask: NAME.map((q) => ({ id: 'n', question: q.title, options: [] })) }]);
  assert.equal(b.x.cards.length, 1, '모르는 사이 바뀐 것도 묻지 않음');
  b.x.orch.workspaceDefault = () => 'codex';
  b.x.orch.askAgain([{ id: 'x', scope: 1, ask: NAME.map((q) => ({ id: 'n', question: q.title, options: [] })) }]);
  await until(() => b.x.cards.length === 2, 4000);
  toClaude(b.x);
  await b.x.orch.defaultAgentChanged();
  await until(() => !b.x.cards[1].open, 4000);
  b.x.orch.cancel(1);
  await b.said;
  await until(() => b.item.held && b.item.open, 4000);
  b.x.orch.queueAction(1, b.item.id, 'send');
  await until(() => !b.x.orch.running.has(1) && b.mine().length === 2, 4000);
  assert.deepEqual(b.mine().at(-1), ['••••••', true]);
  assert.match(errors(b.x).at(-1), /요청을 멈췄어요\.$/);
  // 바뀐 것을 알기 전에 답함: 까닭이 남음
  const c = await start(t, { questions: SECRET }, { room: true });
  await c.say('물어봐');
  toClaude(c);
  c.answer(0, 'hunter2');
  await until(() => errors(c).length === 1, 4000);
  assert.deepEqual(errors(c), ['요청을 멈췄어요.']);
  const said = c.entries().filter((e) => e.type === 'me').at(-1);
  assert.deepEqual([said.text, said.masked, c.entries().at(-1).userEntryId], ['••••••', true, said.id], '무엇을 보내지 못했는지 답 아래에 까닭');
  for (const x of [a.x, b.x, c]) assert.doesNotMatch(x.log(), /hunter2/);
  assert.doesNotMatch(seen.join('\n'), /hunter2/);
  // 보통 답은 줄에 선 답처럼 바뀐 AI 로
  const d = await start(t, { questions: NAME }, { room: true });
  await d.say('물어봐');
  toClaude(d);
  seen.length = 0;
  d.answer(0, 'plan1.txt');
  await until(() => d.entries().filter((e) => e.type === 'ai').length === 2, 4000);
  assert.deepEqual([seen.length, /plan1\.txt/.test(seen[0]), errors(d), d.entries().filter((e) => e.type === 'me').at(-1).text], [1, true, [], 'plan1.txt']);
  assert.doesNotMatch(d.log(), /plan1\.txt/, '떠난 Codex 에는 가지 않음');
});

for (const [why, end] of [['access', 'completed'], ['missing', 'completed'], ['access', 'failed']]) {
  test(`홈 작업: 새 세션으로 열리며(${why}) 가린 답이 첫 말이 되어도(${end}) 작업 이름은 그대로이고, 값은 목록·저장 파일에 잠깐도 보이지 않음`, async (t) => {
    const x = await start(t, { questions: SECRET }), solo = x.orch.solo, NAMED = '로그인 화면 고쳐 줘', seen = [];
    await x.say(NAMED);
    const meta = () => solo.store.get(x.key), was = meta().sessionId;
    // 첫 세션의 이름 저장이 끝난 뒤에 답해요: 새 세션이 열리면 앞 세션의 이름은 다른 app-server 로 가서(codexHosts.mjs forThread) 새 세션의 말보다 늦게 적힐 수 있어요
    await until(() => x.names.has(was), 4000);
    const before = x.log().length;
    // 진짜 Codex 처럼: 첫 말을 받은 뒤부터 목록에 있고, 이름이 없으면 그 말이 미리보기
    x.platform.threads = () => (/said:hunter2/.test(x.log()) ? [{ id: meta().sessionId, name: x.names.get(meta().sessionId) || null, preview: 'hunter2', updatedAt: Date.now() / 1000, cwd: meta().cwd }] : []);
    const disk = () => readdirSync(x.metaDir).map((f) => readFileSync(join(x.metaDir, f), 'utf8')).join('');
    const look = async () => { seen.push(...(await solo.list()).rows.map((r) => r.name)); assert.doesNotMatch(disk(), /hunter2/); };
    x.orch.on('soloList', look);
    if (why === 'access') solo.store.put(x.key, { access: 'full-access' }); else stopCodex();
    Object.assign(process.env, { FAKE_CODEX_ASYNC: JSON.stringify({ questions: SECRET, end }), FAKE_CODEX_TID: 'n' });
    if (end === 'failed') stopCodex();
    x.answer(0, 'hunter2');
    await until(() => /said:hunter2/.test(x.log()), 4000);
    await look();
    await until(() => !x.orch.running.has(x.key), 4000);
    await sleep(60);
    await look();
    assert.notEqual(meta().sessionId, was, '새 세션으로 열림');
    assert.deepEqual([[...new Set(seen)], meta().name, meta().pending], [[NAMED], NAMED, undefined]);
    // 새 세션의 것만: 앞 세션의 이름 저장은 기다리지 않는 일이라 바쁘면 이 사이에 끼어요
    const lines = x.log().slice(before).split('\n').filter((l) => l === `named:${meta().sessionId}` || /hunter2/.test(l));
    assert.deepEqual([lines, x.names.get(meta().sessionId)], [[`named:${meta().sessionId}`, 'said:hunter2'], NAMED], '이름을 붙인 뒤에 보내고, 이름은 한 번만');
    assert.equal((await solo.info(x.key)).name, NAMED);
  });
}

test('홈 작업: 새 세션의 이름을 Codex 에 저장하지 못해도 목록에는 원래 이름이 보이고, 다음 차례에 저장함', async (t) => {
  const x = await start(t, { questions: SECRET }), solo = x.orch.solo;
  await x.say('로그인 화면 고쳐 줘');
  solo.store.put(x.key, { access: 'full-access' });
  x.platform.threads = () => [{ id: solo.store.get(x.key).sessionId, name: x.names.get(solo.store.get(x.key).sessionId) || null, preview: 'hunter2', updatedAt: Date.now() / 1000, cwd: solo.store.get(x.key).cwd }];
  x.platform.fails = true;
  x.answer(0, 'hunter2');
  await until(() => /said:hunter2/.test(x.log()) && !x.orch.running.has(x.key), 4000);
  await sleep(60);
  const shown = async () => [(await solo.list()).rows.map((r) => r.name), (await solo.info(x.key)).name];
  assert.deepEqual(await shown(), [['로그인 화면 고쳐 줘'], '로그인 화면 고쳐 줘']);
  x.platform.fails = false;
  await x.say('이어서');
  await until(() => !solo.store.get(x.key).pending, 4000);
  assert.deepEqual([x.names.get(solo.store.get(x.key).sessionId), await shown()], ['로그인 화면 고쳐 줘', [['로그인 화면 고쳐 줘'], '로그인 화면 고쳐 줘']]);
});

test('홈 작업: 승인 방식을 바꿔 새 세션으로 열려도 다음 말이 작업 이름이 되지 않음', async (t) => {
  const x = await start(t, { questions: NAME });
  await x.say('로그인 화면 고쳐 줘');
  x.orch.solo.store.put(x.key, { access: 'full-access' });
  await x.say('응, 계속');
  await until(() => x.names.get(x.orch.solo.store.get(x.key).sessionId), 4000);
  await sleep(60);
  const meta = x.orch.solo.store.get(x.key);
  assert.deepEqual([meta.name, x.names.get(meta.sessionId), !!meta.custom], ['로그인 화면 고쳐 줘', '로그인 화면 고쳐 줘', false]);
});

test('가린 답이 아닌 첫 말은 Codex 의 이름 저장이 늦어도 기다리지 않음(홈·채널)', async (t) => {
  for (const room of [false, true]) {
    const x = await start(t, { questions: NAME }, { room });
    x.platform.wait = 1500;
    const said = x.say('물어봐');
    await until(() => /said:[^\n]*물어봐|물어봐/.test(x.log()), 1200);
    assert.doesNotMatch(x.log(), /^named:/m);
    await said;
    await until(() => /^named:/m.test(x.log()), 4000);
  }
});

test('채널의 작업 공간: 새 세션은 채널 이름을 붙인 뒤에 첫 말을 보냄(가린 답이 이름처럼 보이는 틈이 없음)', async (t) => {
  const x = await start(t, { questions: SECRET }, { room: true });
  await x.say('물어봐');
  await until(() => x.log().split('name:주문').length === 3, 4000); // 첫 세션: 번호를 알자마자, 차례가 끝난 뒤
  const was = x.log().length;
  stopCodex();
  process.env.FAKE_CODEX_TID = 'n';
  x.platform.wait = 500;
  x.answer(0, 'hunter2');
  await until(() => /hunter2/.test(x.log()), 4000);
  const lines = x.log().slice(was).split('\n').filter((l) => /^name:|hunter2/.test(l));
  assert.deepEqual([lines.length, lines[0], /hunter2/.test(lines[1])], [2, 'name:주문', true]);
});

for (const room of [false, true]) for (const [first, value] of [[SECRET, 'hunter2'], [NAME, 'plan1.txt']]) {
  test(`${room ? '채널의 작업 공간' : '홈 작업'}: 질문 카드가 둘일 때 줄에 선 답(${value})을 [지금 보내기] 해도 다른 카드는 그대로`, async (t) => {
    const x = await start(t, { asks: [first, [{ title: '색은 무엇으로 할까요?', options: ['파랑'] }]], wait: 60e3 }, { room });
    const said = x.say('물어봐').catch(() => {});
    await until(() => x.cards.length === 2, 4000);
    const turn = x.orch.steers.get(x.key);
    turn.others = true;
    x.answer(0, value);
    const item = () => (x.orch.waiting.get(x.key) || []).find((q) => q.kind === 'chat');
    await until(item, 4000);
    turn.others = false;
    assert.deepEqual(await x.orch.queueAction(x.key, item().id, 'steer'), { ok: true });
    assert.deepEqual([x.cards[1].open, x.log().includes(`steer:${value}\n`)], [true, true]);
    x.answer(1, '파랑');
    await said;
    await until(() => /파랑$/m.test(x.log()), 4000);
  });
}

for (const room of [false, true]) {
  test(`${room ? '채널의 작업 공간' : '홈 작업'}: 앱을 끄는 사이 줄에 선 가린 답을 취소해도 질문을 잃지 않음. 끄기를 그만두면 카드 하나로 다시 묻고, 그대로 꺼지면 다음에 물음`, async (t) => {
    for (const how of ['그만둠', '꺼짐']) {
      const { x, item, keep, file } = await queuedSecret(t, room);
      x.orch.on('queueKept', () => x.orch.askAgain(x.orch.queueKeep.asks()));
      const quit = x.orch.stopForQuit(1500);
      assert.deepEqual(x.orch.queueAction(x.key, item.id, 'cancel'), { text: '', batch: null });
      await quit;
      assert.deepEqual([x.cards.map((c) => c.open), /DB 비밀번호/.test(file()), /hunter2/.test(file())], [[false], true, false]);
      if (how === '꺼짐') { assert.deepEqual(keep().asks().map((r) => r.ask[0].question), [SECRET[0].title]); continue; }
      x.orch.resumeAfterQuit();
      await until(() => x.cards.length === 2, 4000);
      x.answer(1, 'swordfish7');
      await until(() => /swordfish7$/m.test(x.log()), 4000);
      await until(() => file() === '', 4000);
      assert.deepEqual([x.cards.map((c) => c.open), /hunter2/.test(x.log())], [[false, false], false]);
    }
  });
}

test('다시 물은 카드에 답한 뒤 그 답이 줄에 서기 전에 앱이 갑자기 꺼져도, 다음에 켜면 질문을 다시 물음', async (t) => {
  const { x, item, keep, file } = await queuedSecret(t, false);
  x.orch.queueAction(x.key, item.id, 'cancel');
  await until(() => x.cards.length === 2, 4000);
  const go = Promise.withResolvers(), send = x.orch.codexAnswer.bind(x.orch);
  x.orch.codexAnswer = async (...a) => { await go.promise; return send(...a); };
  x.answer(1, 'swordfish7');
  await sleep(20);
  assert.deepEqual([keep().asks().map((r) => r.ask[0].question), /swordfish7/.test(file())], [[SECRET[0].title], false]);
  go.resolve();
  await until(() => /steer:swordfish7\n/.test(x.log()), 4000);
  await until(() => file() === '', 4000);
});

test('로그인이 만료되거나, 일을 멈추는 단계 없이 앱이 바로 끝나도(main.mjs expireSession·finishQuit 의 순서) 떠 있던 카드의 질문은 남음', async (t) => {
  for (const leave of [(o) => { o.queueKeep.close(); o.setUser(null); }, (o) => { o.queueKeep.hold(); o.stop(); }]) {
    const { x, item, keep } = await queuedSecret(t, false);
    x.orch.queueAction(x.key, item.id, 'cancel');
    await until(() => x.cards.length === 2, 4000);
    leave(x.orch);
    await until(() => !x.cards[1].open, 4000);
    await sleep(20);
    assert.deepEqual(keep().asks().map((r) => r.ask[0].question), [SECRET[0].title]);
  }
});

test('남의 글이 든 차례(work)로 나간 가린 답도 다시 연 대화에서 가려짐', async (t) => {
  const x = await start(t, { questions: NAME });
  await runCodex({ mode: 'chat', work: true, masked: true, cwd: process.env.FAKE_CWD, prompt: ODD, aiOptions: { approval: 'read-only' }, askApproval: async () => 'deny', signal: new AbortController().signal });
  assert.deepEqual(codexHistory(x.codexTurns()).filter((e) => e.type === 'me').map((e) => [e.text, !!e.masked]), [['••••••', true]]);
});
test('멈춘 차례의 질문이면, 보류된 가린 답을 취소해도 카드를 다시 띄우지 않음', async (t) => {
  const { x, said, item } = await queuedSecret(t, false);
  x.orch.cancel(x.key);
  await said;
  await until(() => item.held && item.open, 4000);
  assert.deepEqual(x.orch.queueAction(x.key, item.id, 'cancel'), { text: '', batch: null });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(x.cards.length, 1);
});

test('다시 연 Codex 대화: 질문 뒤에 온 보통 말은 그대로 보이고, 값만 적은 말과 앱이 가려 보낸 답은 말풍선과 질문 칸에서 가림', () => {
  const ask = (id, questions) => ({ type: 'agentMessage', id, text: '…', phase: 'final_answer', delivery: 'async', questions });
  const user = (id, text, sure = false) => ({ type: 'userMessage', id, clientId: messageNo(sure), content: [{ type: 'text', text }] });
  const T = (id, ...items) => ({ id, status: 'completed', items });
  const open = [{ title: 'DB 비밀번호를 알려 주세요', options: null }], name = [{ title: '파일 이름을 무엇으로 할까요?', options: null }];
  const seen = (turns) => {
    const out = codexHistory(turns), last = out.filter((e) => e.type === 'me').at(-1);
    const card = out.flatMap((e) => e.parts || []).filter((p) => p.kind === 'question').map((p) => (p.answers ? Object.values(p.answers).join() : p.state));
    return [last.text, !!last.masked, card.join('|')];
  };
  const after = (qs, words, sure) => seen([T('T1', user('u1', '물어봐'), ask('q', qs)), T('T2', user('u2', words, sure))]);
  for (const words of ['그만', '계속해', '로그인 화면 고쳐 줘', '비밀번호 없이 진행해 줘', 'continue', 'fix the login page', 'go on', '/compact', '.env 파일 봐', 'README.md', '2번으로', 'PR-12 먼저', 'src/app.js', '비밀번호는 환경 변수에 있어', 'use sha256', 'deploy-bot', 'v1.2.3']) {
    assert.deepEqual(after(open, words), [words, false, words], words);
    assert.deepEqual(after(SECRET, words), [words, false, 'skipped'], `보기가 있는 질문: ${words}`);
  }
  for (const words of ['hunter2', 'p@ssw0rd!', '482913', 'hunter2 입니다', '비밀번호는 hunter2', 'the password is hunter2', 'hunter2 로 해 주세요', `ghp_${'a1B2'.repeat(9)}`]) {
    assert.deepEqual(after(open, words), ['••••••', true, '••••••'], words);
    assert.deepEqual(after(SECRET, words), ['••••••', true, 'skipped'], `보기가 있는 질문: ${words}`);
  }
  assert.deepEqual(after(name, 'hunter2'), ['hunter2', false, 'hunter2'], '비밀을 묻지 않은 질문');
  const both = [T('T1', user('u1', '물어봐'), ask('q1', name), ask('q2', open)), T('T2', user('u2', 'hunter2'))];
  assert.deepEqual(seen(both), ['••••••', true, '••••••|••••••'], '함께 온 다른 질문의 칸에도 남지 않음');
  // 앱이 가려 보낸 답(messageNo)은 모양이 평범해도
  assert.deepEqual(after(open, ODD, true), ['••••••', true, '••••••']);
  assert.deepEqual(after(SECRET, ODD, true), ['••••••', true, '••••••']);
  assert.deepEqual(after(open, ODD), [ODD, false, ODD], '표시가 없는 보통 말');
  const later = [T('T1', user('u1', '물어봐'), ask('q', open)), T('T2', user('u2', '계속해'), user('u3', ODD, true))];
  assert.deepEqual(codexHistory(later).filter((e) => e.type === 'me').map((e) => e.text), ['물어봐', '계속해', '••••••'], '줄에서 늦게 간 답');
  // 내보내기: 끼워 넣은 답은 이 Mac 의 기록으로 앎(글이 서로 달라도)
  const turns = [T('T1', user('u1', '물어봐'), ask('q', open), user('u2', '붉은 말 열두 마리'), { type: 'agentMessage', id: 'a', text: '받았어요' })];
  const saved = [{ id: 'm1', type: 'me', text: '물어봐', turnRef: 'T1' }, { id: 'm2', type: 'me', text: '••••••', masked: true, steered: true, turnRef: 'T1' }, { id: 'r1', type: 'ai', text: '받았어요', turnRef: 'T1', userEntryId: 'm1' }];
  assert.deepEqual(exportEntries(codexHistory(turns), saved).filter((e) => e.type === 'me').map((e) => e.text), ['물어봐', '••••••']);
});
const words = (turns) => codexHistory(turns).filter((e) => e.type === 'me').map((e) => e.text.split('\n').at(-1)); // 채널은 첫 말 앞에 채널 정보가 붙어요
for (const room of [false, true]) for (const wait of [true, false]) test(`${room ? '채널의 작업 공간' : '홈 작업'}, 차례가 ${wait ? '도는 중' : '끝난 뒤'}: 가려 보낸 답은 Codex 의 기록에서 다시 읽어도 가림(앱을 다시 켜거나 채널과 홈을 오가도)`, async (t) => {
  const x = await start(t, { questions: SECRET, ...(wait ? { wait: 60e3 } : {}) }, { room });
  const said = x.say('물어봐');
  await until(() => x.cards.length === 1, 4000);
  if (!wait) await said;
  x.answer(0, ODD);
  await until(() => x.entries().filter((e) => e.type === 'ai').length === (wait ? 1 : 2), 4000);
  await said;
  assert.match(x.log(), new RegExp(`${wait ? 'steer' : 'said'}:${ODD}\\n`), '보내는 글은 그대로');
  assert.deepEqual(words(x.codexTurns()), ['물어봐', '••••••']);
  await x.say('고마워');
  assert.deepEqual(words(x.codexTurns()), ['물어봐', '••••••', '고마워'], '보통 말은 그대로');
});

test('가린 답이 있는 홈 작업을 갈라 내도 갈래에서 가림', async (t) => {
  const x = await start(t, { questions: SECRET, wait: 60e3 }), solo = x.orch.solo;
  const said = x.say('물어봐');
  await until(() => x.cards.length === 1, 4000);
  x.answer(0, ODD);
  await said;
  solo.source.api.codexTurns = async () => ({ turns: x.codexTurns(), cursor: null });
  solo.confirmFolder = async () => {};
  x.orch.sessionApi.codexFork = async () => 'fork-1';
  const branch = await solo.fork(x.key);
  assert.notEqual(branch, x.key);
  assert.deepEqual((await solo.history(branch)).entries.filter((e) => e.type === 'me').map((e) => [e.text, !!e.masked]), [['물어봐', false], ['••••••', true]]);
});

test('계획 카드가 떠 있을 때 적은 비밀번호: 다시 계획하는 차례로 가고, 그 말만 가림', async (t) => {
  const x = await start(t, { questions: SECRET, plan: true });
  x.orch.solo.store.put(x.key, { options: { collab: 'plan', model: 'gpt-x' } });
  const plans = [];
  x.orch.askApproval = (req) => new Promise((done) => { plans.push(req); req.signal.addEventListener('abort', () => done('deny'), { once: true }); });
  const said = x.say('계획 세워 줘');
  await until(() => plans.length === 1 && x.cards.length === 1, 4000);
  x.answer(0, ODD);
  await said;
  assert.deepEqual(x.log().match(/^(?:said|steer):.*$/gm), ['said:계획 세워 줘', `said:${ODD}`]);
  assert.deepEqual(words(x.codexTurns()), ['계획 세워 줘', '••••••']);
  assert.deepEqual(x.entries().filter((e) => e.type === 'me').map((e) => e.text), ['계획 세워 줘', '••••••']);
});

test('다시 연 Codex 대화에서도 질문에 적은 비밀번호가 내 말풍선에 남지 않고, 내보낼 때 한 번만 나옴', () => {
  const ask = (id, questions) => ({ type: 'agentMessage', id, text: '…', phase: 'final_answer', delivery: 'async', questions });
  const user = (id, text) => ({ type: 'userMessage', id, content: [{ type: 'text', text }] });
  const T = (id, ...items) => ({ id, status: 'completed', items });
  const mine = (turns) => codexHistory(turns).filter((e) => e.type === 'me').map((e) => [e.text, !!e.masked]);
  const free = [{ title: 'DB 비밀번호를 알려 주세요', options: null }];
  assert.deepEqual(mine([T('T1', user('u1', '물어봐'), ask('q', free)), T('T2', user('u2', 'hunter2'))]), [['물어봐', false], ['••••••', true]], '다음 차례');
  assert.deepEqual(mine([T('T1', user('u1', '물어봐'), ask('q', SECRET), user('u2', 'hunter2'))]), [['물어봐', false], ['••••••', true]], '같은 차례, 보기가 있는 질문');
  assert.deepEqual(mine([T('T1', user('u1', '물어봐'), ask('q', [...NAME, ...free])), T('T2', user('u2', '1. plan1.txt\n2. hunter2'))]).at(-1), ['1. plan1.txt\n2. ••••••', true], '질문이 여럿');
  assert.deepEqual(mine([T('T1', user('u1', '물어봐'), ask('q', SECRET)), T('T2', user('u2', '다른 방법으로 해 주세요'))]).at(-1), ['다른 방법으로 해 주세요', false], '답이 아닌 말');
  assert.deepEqual(mine([T('T1', user('u1', '물어봐'), ask('q', SECRET)), T('T2', user('u2', '환경 변수'))]).at(-1), ['환경 변수', false]);
  // 도는 중에 끼워 넣은 답: 이 Mac 의 기록과 Codex 기록을 글로 짝짓는 자리(exportChat exportEntries)
  const turns = [T('T1', user('u1', '물어봐'), ask('q', free), user('u2', 'hunter2'), { type: 'agentMessage', id: 'a', text: '받았어요' })];
  const saved = [{ id: 'm1', type: 'me', text: '물어봐', turnRef: 'T1' }, { id: 'm2', type: 'me', text: '••••••', masked: true, steered: true, turnRef: 'T1' }, { id: 'r1', type: 'ai', text: '받았어요', turnRef: 'T1', userEntryId: 'm1' }];
  assert.deepEqual(exportEntries(codexHistory(turns), saved).filter((e) => e.type === 'me').map((e) => e.text), ['물어봐', '••••••']);
});

test('지난 기록: 질문은 질문 칸으로, 이어진 말이 답. 답이 없으면 답하지 않음', () => {
  const ask = { type: 'agentMessage', id: 'q', text: '파일 이름을…', phase: 'final_answer', delivery: 'async', questions: NAME };
  const user = (id, text) => ({ type: 'userMessage', id, content: [{ type: 'text', text }] });
  const wait = { type: 'agentMessage', id: 'w', text: '기다리고 있습니다.', phase: 'final_answer' };
  const part = (turns) => codexHistory(turns).flatMap((e) => e.parts || []).find((p) => p.kind === 'question');
  const one = { id: 'T1', status: 'completed', items: [user('u1', '물어봐'), ask, wait] };
  assert.equal(part([one]).state, 'skipped');
  assert.deepEqual(Object.values(part([one, { id: 'T2', status: 'completed', items: [user('u2', 'plan1.txt')] }]).answers), ['plan1.txt']);
  assert.deepEqual(Object.values(part([{ ...one, items: [user('u1', '물어봐'), ask, user('u2', 'plan2.txt'), wait] }]).answers), ['plan2.txt']);
  assert.equal(codexHistory([one]).find((e) => e.type === 'ai').text, '기다리고 있습니다.');
});

// S2A-90·91: 직접 쓴 답은 카드에 한 번만 보이고(Claude 의 질문과 같음), 앱을 다시 켜도 그 답 그대로예요
const cardOf = (rows) => rows.flatMap((e) => e.parts || []).filter((p) => p.kind === 'question').map((p) => (p.answers ? Object.values(p.answers).join() : p.state));
const cardsIn = (rows) => (steerOrder.withCards ? steerOrder.withCards(rows) : rows); // 화면이 그리기 전에 거치는 것(AiChat.jsx·AiParts.jsx)
const bubbles = (rows) => steerOrder.placeSteers(cardsIn(rows)).rows.filter((e) => e.type === 'me' && !e.inCard).map((e) => e.text.split('\n').at(-1));
for (const room of [false, true]) for (const wait of [true, false]) test(`${room ? '채널의 작업 공간' : '홈 작업'}, 차례가 ${wait ? '도는 중' : '끝난 뒤'}: 보기에 없는 답을 직접 써도 다시 켠 뒤 "답함"이고, 말풍선으로 또 보이지 않음`, async (t) => {
  const x = await start(t, { questions: NAME, ...(wait ? { wait: 60e3 } : {}) }, { room });
  const said = x.say('물어봐');
  await until(() => x.cards.length === 1, 4000);
  if (!wait) await said;
  x.answer(0, '연두색이 좋아요');
  await until(() => x.entries().filter((e) => e.type === 'ai').length === (wait ? 1 : 2), 4000);
  await said;
  assert.match(x.log(), new RegExp(`${wait ? 'steer' : 'said'}:연두색이 좋아요\\n`));
  for (const [when, rows] of [['바로', x.entries()], ['폰', x.entries().map((e) => slimEntry(e))], ['다시 켠 뒤', codexHistory(x.codexTurns())]]) {
    if (when !== '폰') assert.deepEqual(cardOf(rows), ['연두색이 좋아요'], when);
    assert.deepEqual(bubbles(rows), ['물어봐'], when);
  }
  await x.say('고마워');
  assert.deepEqual([cardOf(codexHistory(x.codexTurns())), bubbles(codexHistory(x.codexTurns()))], [['연두색이 좋아요'], ['물어봐', '고마워']], '보통 말은 그대로 보임');
});

// 답은 카드나 말풍선 가운데 꼭 한 곳에: 차례가 어떻게 끝나든, 홈이든 채널이든, Mac 이든 폰이든, 다시 켠 뒤든, 채널로 가져오며 앞이 잘리든
const SAID = '연두색이 좋아요';
const seenAt = (rows) => {
  const cards = rows.filter((e) => ['ai', 'error'].includes(e.type)).flatMap((e) => e.questions || (e.parts || []).filter((p) => p.kind === 'question' && p.questions));
  return [...bubbles(rows).filter((x) => x === SAID).map(() => '말풍선'), ...cards.filter((p) => p.answers && Object.values(p.answers).includes(SAID)).map(() => '카드')].join();
};
const ENDS = {
  끝남: { status: 'completed' },
  오류: { ask: { end: 'failed', error: { message: '연결이 끊겼어요' } }, status: 'failed' },
  한도: { ask: { end: 'failed', error: { message: 'limit', codexErrorInfo: 'usageLimitExceeded' } }, status: 'failed' },
  멈춤: { ask: { stay: true }, act: (x) => x.orch.cancel(x.key), status: 'interrupted' },
  '앱을 끔': { ask: { stay: true }, act: (x) => x.orch.stopForQuit(1500), status: 'interrupted' },
};
for (const room of [false, true]) for (const [how, { ask = {}, act, status }] of Object.entries(ENDS)) test(`질문 카드에 쓴 답은 꼭 한 곳에 보임: ${room ? '채널의 작업 공간' : '홈 작업'}, 도는 중에 답한 차례가 ${how}`, async (t) => {
  const x = await start(t, { questions: NAME, wait: 60e3, steer: 'end', ...ask }, { room }); // steer: Codex 가 그 답을 읽음(읽지 않은 답은 아래 시험)
  const said = x.say('물어봐').catch(() => {});
  await until(() => x.cards.length === 1, 4000);
  x.answer(0, SAID);
  await until(() => x.entries().some((e) => e.type === 'me' && e.text === SAID), 4000);
  if (act) await act(x);
  await said;
  await until(() => x.entries().some((e) => ['ai', 'error'].includes(e.type)), 4000);
  const rows = x.entries(), again = codexHistory(x.codexTurns().map((y) => ({ ...y, status })));
  const mine = rows.findIndex((e) => e.type === 'me' && e.text === SAID);
  const crashed = rows.slice(0, mine + 1); // 앱이 갑자기 꺼지면 차례의 줄 없이 여기까지만 남아요(채널의 기록)
  assert.deepEqual({
    끝난뒤: seenAt(rows), 폰: seenAt(slimPage(rows)), 다시켠뒤: seenAt(again), '다시 켠 뒤 폰': seenAt(slimPage(again)),
    '갑자기 꺼짐': seenAt(crashed), '갑자기 꺼짐 폰': seenAt(slimPage(crashed)), '앞이 잘림': seenAt(rows.slice(mine, mine + 1)), '앞이 잘림 폰': seenAt(slimPage(rows.slice(mine, mine + 1))),
  }, { 끝난뒤: '카드', 폰: '카드', 다시켠뒤: '카드', '다시 켠 뒤 폰': '카드', '갑자기 꺼짐': '말풍선', '갑자기 꺼짐 폰': '말풍선', '앞이 잘림': '말풍선', '앞이 잘림 폰': '말풍선' });
});

// 읽지 않은 말은 보류로 돌아와요(정함 146). 질문 카드의 답도 같고, 다시 보낸 뒤에도 카드 한 곳에만 보여요
for (const room of [false, true]) test(`Codex 가 읽기 전에 멈춘 질문의 답: ${room ? '채널의 작업 공간' : '홈 작업'}, 보류로 돌아오고 다시 보내도 카드에 한 번만 보임`, async (t) => {
  const x = await start(t, { questions: NAME, wait: 60e3, steer: 'hold' }, { room });
  const said = x.say('물어봐').catch(() => {});
  await until(() => x.cards.length === 1, 4000);
  x.answer(0, SAID);
  await until(() => x.log().includes(`steer:${SAID}`), 4000);
  await until(() => x.entries().some((e) => e.type === 'me' && e.text === SAID && e.askRef), 4000);
  x.orch.cancel(x.key);
  await said;
  await until(() => x.orch.live.queue(x.key).some((q) => q.held), 4000);
  assert.deepEqual([x.orch.live.queue(x.key).map((q) => q.text), bubbles(x.entries()), seenAt(x.entries())], [[SAID], ['물어봐'], '카드']);
  x.orch.queueAction(x.key, x.orch.live.queue(x.key)[0].id, 'send');
  await until(() => x.log().split(SAID).length === 3, 4000); // 끼워 넣은 것 하나, 다시 보낸 것 하나(채널은 앞에 채널 정보가 붙음)
  await until(() => x.entries().some((e) => e.type === 'me' && e.text === SAID), 4000);
  const mine = x.entries().filter((e) => e.type === 'me' && e.text === SAID);
  assert.deepEqual([mine.length, !!mine[0].askRef, seenAt(x.entries()), seenAt(slimPage(x.entries())), x.orch.live.queue(x.key).length], [1, true, '카드', '카드', 0]);
  if (!room) assert.equal(seenAt(codexHistory(x.codexTurns())), '카드', '앱을 다시 켠 뒤에도'); // 채널은 앱의 기록을 읽어요
  x.orch.cancel(x.key);
});

test('다시 켠 뒤: 질문이 둘이면 답이 온 차례와 상관없이 제 질문에 붙고, 카드를 닫고 한 말은 답이 되지 않음', () => {
  const ask = (id, title) => ({ type: 'agentMessage', id, text: '…', phase: 'final_answer', delivery: 'async', questions: [{ title, options: ['A', 'B'] }] });
  const user = (id, text, no = messageNo()) => ({ type: 'userMessage', id, clientId: no, content: [{ type: 'text', text }] });
  const T = (id, ...items) => ({ id, status: 'completed', items });
  const two = [T('T1', user('u1', '물어봐'), ask('q1', '이름은?'), ask('q2', '색은?')), T('T2', user('u2', '연두', messageNo(false, 'q2:0'))), T('T3', user('u3', '다래', messageNo(false, 'q1:0')))];
  assert.deepEqual([cardOf(codexHistory(two)), bubbles(codexHistory(two))], [['다래', '연두'], ['물어봐']]);
  const one = codexHistory(two.slice(0, 2));
  assert.deepEqual(cardOf(one), ['skipped', '연두'], '다른 질문의 답을 제 답으로 보지 않음');
  const closed = codexHistory([T('T1', user('u1', '물어봐'), ask('q1', '이름은?')), T('T2', user('u2', '그냥 진행해'))]);
  assert.deepEqual([cardOf(closed), bubbles(closed)], [['skipped'], ['물어봐', '그냥 진행해']]);
});

test('다시 켠 뒤: 질문과 답이 다른 쪽에 있어도 "답하지 않음"으로 보이지 않음', async () => {
  const user = (id, text, no = messageNo()) => ({ type: 'userMessage', id, clientId: no, content: [{ type: 'text', text }] });
  const asked = { id: 'T1', status: 'completed', items: [user('u1', '물어봐'), { type: 'agentMessage', id: 'q1', text: '…', delivery: 'async', questions: [{ title: '색은?', options: ['A'] }] }] };
  const reply = { id: 'T2', status: 'completed', items: [user('u2', '연두', messageNo(false, 'q1:0'))] };
  const source = new SessionSource({ api: { codexTurns: async (_id, { cursor }) => (cursor ? { turns: [asked], cursor: null } : { turns: [reply], cursor: 'older' }) } });
  const last = await source.page('codex', 'x', { dir: '/w' });
  assert.deepEqual(last.entries.map((e) => e.text), ['연두']);
  assert.deepEqual(cardOf((await source.page('codex', 'x', { dir: '/w', cursor: last.cursor })).entries), ['연두']);
});

// ---------- 끼워 넣은 말을 Codex 가 읽었는지(정함 146). turn/steer 의 성공 답은 줄에 넣었다는 뜻일 뿐이고, 읽으면 그 번호의 userMessage 항목이 와요
for (const room of [false, true]) {
  const where = room ? '채널의 작업 공간' : '홈 작업';
  const steering = async (t, steer, wait = 60e3) => {
    const x = await start(t, { asks: [], steer, wait }, { room });
    const said = x.say('일해 줘').catch(() => {});
    await until(() => x.orch.steers.has(x.key) && x.log().includes('said:'), 4000);
    const side = room ? x.orch : x.orch.solo;
    const mine = () => x.entries().filter((e) => e.type === 'me').map((e) => `${e.steered ? '>' : ''}${e.text}`);
    const queue = () => x.orch.live.queue(x.key).map((q) => `${q.held ? '‖' : ''}${q.text}`);
    return { ...x, said, mine, queue, steer: (text, ...more) => side.steer(x.key, text, undefined, ...more), stop: async () => { x.orch.cancel(x.key); await said; await until(() => !x.orch.running.has(x.key), 4000); } };
  };
  test(`${where}: Codex 가 읽기 전에 멈춘 말은 보류로 돌아오고, 읽은 말은 남음. 받았다는 답이 늦은 것도 두 번 보내지 않음`, async (t) => {
    const a = await steering(t, 'hold');
    assert.deepEqual(await a.steer('덧붙임'), { ok: true });
    await a.stop();
    assert.deepEqual([a.mine(), a.queue()], [['일해 줘'], ['‖덧붙임']]);
    for (const how of ['read', 'late']) {
      const b = await steering(t, how);
      assert.deepEqual(await b.steer('덧붙임'), { ok: true }, how);
      await until(() => b.orch.said.size === 0, 4000);
      await b.stop();
      await sleep(50);
      assert.deepEqual([b.mine(), b.queue(), b.log().match(/덧붙임/g).length], [['일해 줘', '>덧붙임'], [], 1], how);
    }
  });
  test(`${where}: Codex 차례가 제대로 끝나면 끼워 넣은 말은 읽은 것이고, 읽었다는 소식을 주지 않는 판도 같음`, async (t) => {
    for (const how of ['end', '']) {
      const x = await steering(t, how);
      assert.deepEqual(await x.steer('덧붙임'), { ok: true });
      await x.said;
      await until(() => x.entries().some((e) => e.type === 'ai'), 4000);
      assert.deepEqual([x.mine(), x.queue()], [['일해 줘', '>덧붙임'], []], how);
    }
  });
}
