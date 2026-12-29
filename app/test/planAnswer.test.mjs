// 계획 카드가 답을 기다리는 동안 입력칸에서 보낸 글은 늘 그 카드의 답(S2A-43): 줄을 세워 서로 기다리지 않게, 붙인 파일과 함께 사라지지 않게.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { approvalAbortHow, PLAN_FEEDBACK } from '../electron/ai/codex.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

/** 채널 하나. 카드는 메인처럼 사람이 답하거나 신호가 닫을 때 끝나요 */
function start(runner) {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({});
  const cards = [], logs = [];
  let id = 0;
  const askApproval = (req) => new Promise((resolve) => {
    const card = { id: ++id, req, open: true };
    card.answer = (answer, how = 'user') => { if (!card.open) return; card.open = false; card.how = how; req.onSettled?.(how); resolve(answer); };
    if (req.signal?.aborted) return void card.answer('deny', 'abort');
    req.signal?.addEventListener('abort', () => card.answer('deny', approvalAbortHow(req.signal)), { once: true });
    cards.push(card);
    req.onRequest?.({ id: card.id, kind: req.kind, tool: req.tool, summary: '', detail: req.detail });
  });
  const orch = new Orchestrator({ connection: server.connect(me), askApproval, deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} } } });
  orch.on('log', (_room, e) => logs.push(e));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, cards, logs };
}
/** 첫 말에 계획 카드를 띄우는 실행부. steer: 지금 하는 일에 끼워 넣을 수 있는 플랫폼인지 · more: 카드의 다른 값 */
const planner = (heard, { steer = true, more = { kind: 'plan' } } = {}) => async (args) => {
  heard.push(args.prompt);
  if (heard.length > 1) return { text: '다시 세움', sessionId: 'S1', blocked: [] };
  const said = [];
  if (steer) args.onSteer({ send: async (text) => { said.push(text); return true; } });
  const answer = await args.askApproval({ ai: 'claude', tool: 'ExitPlanMode', detail: '1. 고치기', ...more, onFeedback: () => said.push('(고칠 점)') });
  if (steer) args.onSteer(null);
  return { text: [answer, ...said].join(' / '), sessionId: 'S1', blocked: [] };
};
const answers = (logs) => logs.filter((e) => e.type === 'ai').map((e) => e.text);

test('계획 카드: 끼워 넣을 수 있는 플랫폼(Claude)에서 보낸 말은 바로 전하고 카드를 "계속 계획"으로 닫음', async () => {
  const heard = [];
  const { orch, cards, logs } = start(planner(heard));
  const first = orch.chat(1, '계획 세워 줘');
  await until(() => cards.length, '계획 카드');
  assert.equal(orch.live.extra(1).steer, 'plan', '화면이 고칠 점으로 보낸다고 말함');
  assert.equal((await orch.steer(1, '2번은 빼 줘')).ok, true);
  await until(() => !cards[0].open, '카드가 닫힘');
  assert.equal(cards[0].how, 'feedback', '멈춤이 아님');
  await first;
  assert.deepEqual(answers(logs), ['deny / 2번은 빼 줘 / (고칠 점)'], '말이 먼저 가고 카드가 닫힘');
  assert.equal(logs.filter((e) => e.type === 'me' && e.text === '2번은 빼 줘').length, 1);
  assert.equal(orch.live.extra(1).steer, undefined);
});

test('계획 카드: 보통 승인 카드에 끼워 넣은 말은 카드를 닫지 않음', async () => {
  const { orch, cards } = start(planner([], { more: { kind: undefined, tool: 'Bash' } }));
  const first = orch.chat(1, '일해 줘');
  await until(() => cards.length, '승인 카드');
  assert.equal(orch.live.extra(1).steer, 'now');
  assert.equal((await orch.steer(1, '덧붙임')).ok, true);
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(cards[0].open, true);
  cards[0].answer('once');
  await first;
});

for (const [name, opts, send] of [
  ['끼워 넣을 수 없는 플랫폼(ACP 의 모드 바꾸기 카드)', { steer: false, more: { refine: true } }, (o) => o.chat(1, '2번은 빼 줘')],
  ['붙인 파일이 있는 말', {}, (o) => o.chat(1, '2번은 빼 줘', { dir: '/tmp', batch: 'b1', saved: [{ name: '참고.md', file: '01.md', size: 1, mime: 'text/markdown' }] })],
  ['고른 글이 있는 말', {}, (o) => o.chat(1, '2번은 빼 줘', null, null, [{ id: 12, authorId: 2, who: '동료', kind: 'chat', text: '인용문' }])],
]) {
  test(`계획 카드: ${name}은 카드를 닫고 바로 다음 차례로 감(서로 기다리지 않음)`, async () => {
    const heard = [];
    const { orch, cards, logs } = start(planner(heard, opts));
    const first = orch.chat(1, '계획 세워 줘');
    await until(() => cards.length, '계획 카드');
    assert.equal(orch.live.extra(1).steer, 'plan');
    const second = send(orch);
    await until(() => !cards[0].open, '카드가 닫힘');
    assert.equal(cards[0].how, 'feedback');
    await Promise.all([first, second]);
    assert.equal(heard.length, 2);
    assert.match(heard[1], /2번은 빼 줘/);
    if (name.startsWith('붙인')) assert.match(heard[1], /참고\.md|01\.md/);
    assert.equal(logs.filter((e) => e.type === 'me' && e.text === '2번은 빼 줘').length, 1);
  });
}

test('계획 카드: 카드를 닫았는데 에이전트가 같은 카드를 또 띄우면, 기다리는 말이 갈 때까지 묻지 않고 닫음', async () => {
  const heard = [], again = [];
  const { orch, cards } = start(async (args) => {
    heard.push(args.prompt);
    if (heard.length > 1) return { text: '다시 세움', sessionId: 'S1', blocked: [] };
    for (let i = 0; i < 2; i += 1) again.push(await args.askApproval({ ai: 'claude', tool: 'x', refine: true, detail: '계획' }));
    return { text: '기다릴게요', sessionId: 'S1', blocked: [] };
  });
  const first = orch.chat(1, '계획 세워 줘');
  await until(() => cards.length, '카드');
  const second = orch.chat(1, '2번은 빼 줘');
  await Promise.all([first, second]);
  assert.deepEqual([again, cards.length, heard.length], [['deny', 'deny'], 1, 2]);
});

test('계획 카드: 보낸 말이 멈추기로 보류됐으면, 새로 시킨 계획의 카드는 다시 물음', async () => {
  const { orch, cards } = start(async (args) => {
    const answer = await args.askApproval({ ai: 'claude', kind: 'plan', tool: 'ExitPlanMode', detail: '계획' });
    return { text: answer, sessionId: 'S1', blocked: [] };
  });
  const first = orch.chat(1, '계획 세워 줘').catch(() => {});
  await until(() => cards.length, '카드');
  const second = orch.chat(1, '2번은 빼 줘', { dir: '/tmp', batch: 'b1', saved: [{ name: '참고.md', file: '01.md', size: 1, mime: 'text/markdown' }] }).catch(() => {});
  orch.cancel(1);
  await first;
  await until(() => orch.live.queue(1).some((q) => q.held), '보류');
  const third = orch.chat(1, '다시 계획 세워 줘').catch(() => {});
  await until(() => cards.length === 2, '새 계획의 카드');
  assert.equal(cards[1].open, true);
  cards[1].answer('deny');
  await third;
  for (const q of orch.live.queue(1)) orch.queueAction(1, q.id, 'cancel');
  await second;
});

test('계획 카드: /명령과 /compact 는 지금처럼 줄을 서고 카드는 그대로', async () => {
  const { orch, cards } = start(planner([]));
  const first = orch.chat(1, '계획 세워 줘');
  await until(() => cards.length, '계획 카드');
  const jobs = [orch.chat(1, '/init', null, { ai: 'claude', item: { name: 'init', kind: 'command' } }), orch.chat(1, '/compact', null, null, [], 'compact')];
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(cards[0].open, true);
  for (const q of orch.live.queue(1)) orch.queueAction(1, q.id, 'cancel');
  cards[0].answer('deny');
  await Promise.all([first, ...jobs]);
});

test('계획 카드: 카드보다 먼저 줄 선 말의 [계획에 고칠 점으로 보내기]는 끼워 넣을 수 없는 플랫폼에서도 카드를 닫고 바로 감', async () => {
  const heard = [];
  let ask;
  const ready = new Promise((ok) => { ask = ok; });
  const run = planner(heard, { steer: false, more: { refine: true } });
  const { orch, cards } = start(async (args) => { if (!heard.length) await ready; return run(args); });
  const first = orch.chat(1, '계획 세워 줘');
  await until(() => orch.running.has(1), '도는 중');
  const second = orch.chat(1, '2번은 빼 줘');
  ask();
  await until(() => cards.length, '카드');
  assert.equal(cards[0].open, true, '먼저 줄 선 말은 저절로 답이 되지 않음');
  assert.equal((await orch.queueAction(1, orch.live.queue(1)[0].id, 'steer')).ok, true);
  await Promise.all([first, second]);
  assert.match(heard[1], /2번은 빼 줘/);
});

test('실행부가 스스로 카드를 닫는 플랫폼(Codex)은 그대로: 한 번만 전함', async () => {
  const got = [];
  const { orch, cards, logs } = start(async (args) => {
    const ctrl = new AbortController();
    args.onSteer({ plan: true, send: async (text) => { got.push(text); ctrl.abort(PLAN_FEEDBACK); return true; } });
    const answer = await args.askApproval({ ai: 'codex', kind: 'plan', tool: '계획', detail: '1', signal: ctrl.signal });
    args.onSteer(null);
    return { text: answer, sessionId: 'S1', blocked: [] };
  });
  const first = orch.chat(1, '계획');
  await until(() => cards.length, '카드');
  assert.equal((await orch.steer(1, '바꿔 줘')).ok, true);
  await first;
  assert.deepEqual([got, answers(logs)], [['바꿔 줘'], ['deny']]);
});
