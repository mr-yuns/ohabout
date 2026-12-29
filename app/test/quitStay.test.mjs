// 업데이트가 실패해 앱이 꺼지지 않으면 "앱을 끄면서 멈췄어요"라고 하지 않음(Claude·Codex·ACP, 지금 대화와 다시 읽는 기록). 답 뒤에 끝난 Codex 명령의 끝남 줄. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentChats } from '../electron/agentChats.mjs';
import { withCuts, withStops } from '../electron/soloSessions.mjs';
import { startLoop, tick } from './support/loopHarness.mjs';

const live = (name, fn) => test(name, async () => { const s = startLoop({ crons: [] }); try { await fn(s); } finally { s.done(); } });
const QUIT = '앱을 끄면서 작업을 멈췄어요.', STOPPED = '작업을 멈췄어요.';
const errors = (rows) => rows.filter((e) => e.type === 'error').map((e) => [e.text, !!e.quit, !!e.userEntryId]);

live('끄기를 그만두면: 앱을 끄며 멈췄다는 줄이 보통 멈춤 줄로 바뀌고 [다시 하기]는 그대로', async ({ orch, talk, logs }) => {
  const key = await talk(undefined, { wait: false, hold: true });
  await orch.stopForQuit(500);
  assert.deepEqual(errors(orch.solo.log(key)), [[QUIT, true, true]]);
  logs.length = 0;
  orch.resumeAfterQuit();
  assert.deepEqual(errors(orch.solo.log(key)), [[STOPPED, false, true]]);
  assert.equal(logs.filter(([scope, e]) => scope === key && e.text === STOPPED).length, 1, '켜 둔 화면에도 바뀐 줄을 보냄');
  orch.resumeAfterQuit();
  assert.equal(logs.length, 1, '한 번만');
});

live('Codex 의 계획 카드를 기다리다 멈춘 것도 같음: 줄에 까닭과 요청 번호가 있고, 다시 읽을 기록에서도 까닭을 걷음', async ({ orch, store }) => {
  let asked;
  const waiting = new Promise((ok) => { asked = ok; });
  // 답하지 않은 카드: 작업이 멈추면 거둠(main.mjs askApproval 과 같음)
  orch.askApproval = (req) => new Promise((ok) => { req.signal.addEventListener('abort', () => { req.onSettled?.('abort'); ok('deny'); }, { once: true }); asked(); });
  orch.runners.codex = async ({ askApproval, onSession, onTurn, signal }) => {
    onSession('T1'); onTurn('u1');
    await askApproval({ kind: 'plan', tool: '계획', detail: '# 할 일' });
    assert.ok(signal.aborted);
    throw Object.assign(new Error('stopped'), { code: 'stopped' });
  };
  const key = await orch.solo.create('codex', mkdtempSync(join(tmpdir(), 'stay-')));
  orch.solo.chat(await orch.solo.prepare(key), '계획해 줘').catch(() => {});
  await waiting;
  await tick(20);
  await orch.stopForQuit(500);
  assert.deepEqual(errors(orch.solo.log(key)), [[QUIT, true, true]]);
  const before = store.get(key).cuts;
  orch.resumeAfterQuit();
  assert.deepEqual(errors(orch.solo.log(key)), [[STOPPED, false, true]]);
  assert.equal(before[0].quit, true);
  assert.ok(!store.get(key).cuts.some((x) => x.quit), '다시 켰을 때 앱을 껐다고 하지 않음');
});

live('끄기를 그만둔 뒤에야 멈춘 일은 처음부터 앱을 껐다고 하지 않음', async ({ orch }) => {
  let end;
  let began;
  const started = new Promise((ok) => { began = ok; });
  orch.runners.codex = async ({ signal }) => { await new Promise((ok) => { end = ok; began(); }); throw Object.assign(new Error('stopped'), { code: 'stopped', signal }); };
  const key = await orch.solo.create('codex', mkdtempSync(join(tmpdir(), 'stay-')));
  orch.stuckGraceMs = 5000;
  const said = orch.solo.chat(await orch.solo.prepare(key), '해 줘').catch(() => {});
  await started;
  await tick(20);
  await orch.stopForQuit(30);
  orch.resumeAfterQuit();
  end();
  await said;
  await tick(20);
  assert.deepEqual(errors(orch.solo.log(key)), [[STOPPED, false, true]]);
});

test('ACP 의 기록: 적어 둔 그 줄의 글만 고치고 나머지는 그대로', () => {
  const chats = new AgentChats(mkdtempSync(join(tmpdir(), 'chats-')));
  chats.append('cursor:s', { type: 'me', text: '해 줘' });
  const n = chats.append('cursor:s', { type: 'error', stopped: true, text: QUIT });
  chats.append('cursor:s', { type: 'me', text: '다시' });
  chats.retext('cursor:s', n, STOPPED);
  assert.deepEqual(chats.read('cursor:s').map((e) => [e.type, e.text, !!e.stopped]), [['me', '해 줘', false], ['error', STOPPED, true], ['me', '다시', false]]);
  assert.doesNotThrow(() => chats.retext('cursor:none', 1, STOPPED));
});

const plan = { turn: 'u1', plan: true, text: '# 할 일', stopped: true, at: 2000 };
test('다시 켠 뒤의 기록: 실제로 껐을 때만 앱을 껐다고 말함', () => {
  const rows = [{ id: 'h-1', type: 'me', text: '계획해 줘', turnRef: 'u1', at: new Date(1000).toISOString() }];
  const why = (cut) => withCuts(rows, [cut]).at(-1).text;
  assert.equal(why({ ...plan, quit: true }), QUIT);
  assert.equal(why(plan), STOPPED);
});

/** 백그라운드 명령을 띄운 Codex 작업. turns: 지금 도는 차례 */
async function commands({ orch }) {
  const key = await orch.solo.create('codex', mkdtempSync(join(tmpdir(), 'ended-')));
  const st = { turns: [], cut: new Set() };
  orch.codexApi = { ...orch.codexApi, turns: () => st.turns, wasCut: (item) => st.cut.has(item), terminals: async () => null };
  const cmd = (n, turn = 'u1') => ({ id: `T1.${n}`, kind: 'shell', title: `일 ${n}`, note: 'shop', item: `i${n}`, turn });
  const notes = (rows = orch.solo.log(key)) => rows.filter((e) => e.type === 'session').map((e) => [e.auto, e.autoTask, e.text]);
  return { key, st, cmd, notes };
}

live('Codex 명령이 답 뒤에 끝나면 끝남 줄 하나. 차례 안에서 끝난 것·앱이 멈춘 것·읽지 못한 것에는 없음', async (s) => {
  const { key, st, cmd, notes } = await commands(s);
  const { orch, store } = s;
  st.turns = ['u1'];
  orch.terminalBoard(key, [cmd(1), cmd(2), cmd(3), cmd(4)]);
  assert.equal(orch.termBoards.get(key)[0].toolUseId, 'i1', '대화에 남은 그 명령의 칸과 이어짐');
  orch.terminalBoard(key, [cmd(2), cmd(3), cmd(4)]);
  assert.deepEqual(notes(), [], '차례가 도는 동안 끝난 것은 그 차례의 칸이 보임');
  st.turns = [];
  orch.terminalBoard(key, [cmd(2), cmd(3), cmd(4)]);
  st.cut.add('i3');
  orch.terminalBoard(key, [cmd(4)]);
  assert.deepEqual(notes(), [[true, '일 2', '‘일 2’ 끝남']]);
  for (let i = 0; i < 6; i += 1) orch.terminalBoard(key, null);
  assert.equal(orch.termBoards.get(key).find((x) => x.id === 'T1.4').state, 'done', '모르게 된 줄은 내림');
  assert.deepEqual(notes().length, 1, '끝난 것을 본 적이 없으면 끝났다고 남기지 않음');
  const kept = store.get(key).stops;
  assert.deepEqual(kept.map((x) => [x.title, x.done]), [['일 2', true]]);
  const at = new Date(kept[0].at - 1000).toISOString();
  assert.deepEqual(notes(withStops([{ id: 'h', type: 'ai', text: '돌리고 있어요', at }], kept)), [[true, '일 2', '‘일 2’ 끝남']], '다시 켠 뒤에도 그 자리에');
});

live('다른 차례가 도는 중에 끝나면 그 답 뒤에 남기고, 앱을 끄는 중에는 남기지 않음', async (s) => {
  const { key, cmd, notes } = await commands(s);
  const { orch } = s;
  orch.terminalBoard(key, [cmd(1), cmd(2)]);
  let end;
  orch.running.set(key, { id: 'x' });
  orch.queues.set(key, new Promise((ok) => { end = ok; }));
  orch.terminalBoard(key, [cmd(2)]);
  await tick(5);
  assert.deepEqual(notes(), []);
  orch.running.delete(key);
  end();
  await tick(5);
  assert.deepEqual(notes().map((x) => x[1]), ['일 1']);
  orch.closing = true;
  orch.terminalBoard(key, []);
  assert.equal(notes().length, 1);
  orch.closing = false;
});
