// 앱을 다시 켜거나 지난 대화를 열어도 계획 글이 남는지(S2A-57): 승인한 계획, 고칠 점을 주고받은 앞 판, 답을 받지 못하고 멈춘 계획. 실제 AI 를 부르지 않아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { claudeHistory, codexHistory, withCuts } from '../electron/soloSessions.mjs';
import { PLAN_EDIT_MESSAGE, PLAN_KEEP_MESSAGE } from '../electron/ai/claude.mjs';
import { CODEX_PLAN_GO } from '../electron/ai/codex.mjs';
import { slimEntry } from '../electron/remoteAi.mjs';
import { entryFlags, keptPlan } from '../src/lib/aiParts.js';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = mkdtempSync(join(tmpdir(), 'ohabout-plans-'));
after(() => rmSync(home, { recursive: true, force: true }));

const T = Date.parse('2026-12-26T00:00:00Z');
let clock = 0;
const line = (uuid, type, content, extra = {}) => ({ uuid, type, timestamp: new Date(T + (clock += 1000)).toISOString(), message: { role: type, content }, ...extra });
const say = (text) => ({ type: 'text', text });
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (id, content, extra = {}) => ({ type: 'tool_result', tool_use_id: id, content, ...extra });
const FILE = '/Users/me/.claude/plans/greedy-peach.md';
const plansOf = (rows) => rows.flatMap((e) => (e.parts || []).filter(keptPlan).map((p) => [e.type, p.state, p.planText]));

test('Claude: 고칠 점을 주고받은 앞 판과 승인한 계획이 순서대로 보임(입력의 글, 없으면 결과의 글, 없으면 계획 파일에 쓴 글)', () => {
  const rows = claudeHistory([
    line('u1', 'user', '계획을 세워 줘'),
    line('a1', 'assistant', [use('w1', 'Write', { file_path: FILE, content: '# 첫 판\n1. 고치기' })]),
    line('r1', 'user', [result('w1', 'ok')]),
    line('a2', 'assistant', [say('계획을 올려요.'), use('p1', 'ExitPlanMode', { planFilePath: FILE })]),
    line('r2', 'user', [result('p1', PLAN_EDIT_MESSAGE, { is_error: true })]),
    line('u2', 'user', '시험도 넣어 줘'),
    line('a3', 'assistant', [use('e1', 'Edit', { file_path: FILE, old_string: '첫 판\n1. 고치기', new_string: '둘째 판\n1. 고치기\n2. $& 시험' })]),
    line('r3', 'user', [result('e1', 'ok')]),
    line('a4', 'assistant', [use('p2', 'ExitPlanMode', {})]),
    line('r4', 'user', [result('p2', PLAN_KEEP_MESSAGE, { is_error: true })]),
    line('a5', 'assistant', [use('p3', 'ExitPlanMode', { plan: '# 셋째 판' })]),
    line('r5', 'user', [result('p3', 'approved')], { toolUseResult: { plan: '# 셋째 판', isAgent: false } }),
    line('a6', 'assistant', [say('다 고쳤어요.')]),
  ]);
  assert.deepEqual(plansOf(rows), [['ai', 'deny', '# 첫 판\n1. 고치기'], ['ai', 'deny', '# 둘째 판\n1. 고치기\n2. $& 시험'], ['ai', 'once', '# 셋째 판']]);
  assert.deepEqual(rows.map((e) => [e.type, e.text]), [['me', '계획을 세워 줘'], ['ai', ''], ['me', '시험도 넣어 줘'], ['ai', '다 고쳤어요.']]);
  assert.deepEqual(rows[1].parts.filter((p) => p.kind !== 'diff').map((p) => p.text || p.planText), ['계획을 올려요.', '# 첫 판\n1. 고치기'], '계획 앞의 말은 계획 앞에');
  const edited = claudeHistory([line('u1', 'user', 'x'), line('a', 'assistant', [use('p', 'ExitPlanMode', { plan: '원래' })]), line('r', 'user', [result('p', 'ok')], { toolUseResult: { plan: '사람이 고친 글', planWasEdited: true } })]);
  assert.deepEqual(plansOf(edited), [['ai', 'once', '사람이 고친 글']]);
});

test('Claude: 묻지 못한 계획(계획 모드가 아님)과 보조 에이전트의 것은 카드를 만들지 않고, 끊긴 계획은 멈춘 것으로', () => {
  const ask = [line('u1', 'user', 'x'), line('a', 'assistant', [use('p', 'ExitPlanMode', { plan: '계획' })])];
  assert.deepEqual(plansOf(claudeHistory([...ask, line('r', 'user', [result('p', 'You are not in plan mode.', { is_error: true })])])), []);
  assert.deepEqual(plansOf(claudeHistory([ask[0], { ...ask[1], parent_tool_use_id: 't' }])), []);
  assert.deepEqual(plansOf(claudeHistory(ask)), [['ai', 'stopped', '계획']]);
  const cut = line('s', 'user', [say('[Request interrupted by user for tool use]')]);
  assert.deepEqual(plansOf(claudeHistory([...ask, line('r', 'user', [result('p', PLAN_KEEP_MESSAGE, { is_error: true })]), cut])), [['ai', 'stopped', '계획']], '이 앱에서 Esc 로 멈춤');
  assert.deepEqual(plansOf(claudeHistory([...ask, line('r', 'user', [result('p', "The user doesn't want to proceed with this tool use.", { is_error: true })]), cut])), [['ai', 'deny', '계획']], 'Claude Code 에서 거절');
});

const mine = (id, text) => ({ type: 'userMessage', id, content: [{ type: 'text', text }] });
const planned = (id, text) => ({ type: 'plan', id, text });
const turn = (id, sec, items, extra = {}) => ({ id, status: 'completed', startedAt: T / 1000 + sec, completedAt: T / 1000 + sec + 5, items, ...extra });

test('Codex: 앞 판·승인한 계획이 순서대로 보이고, [진행하기]가 보낸 말은 내 말로 보이지 않음', () => {
  const turns = [
    turn('t1', 0, [mine('m1', '계획을 세워 줘'), planned('p1', '# 첫 판')]),
    turn('t2', 10, [mine('m2', '시험도 넣어 줘'), planned('p2', '# 둘째 판')]),
    turn('t3', 20, [mine('m3', CODEX_PLAN_GO), { type: 'agentMessage', id: 'a', text: '다 고쳤어요.' }]),
  ];
  const rows = codexHistory(turns);
  assert.deepEqual(plansOf(rows), [['ai', 'deny', '# 첫 판'], ['ai', 'once', '# 둘째 판']]);
  assert.deepEqual(rows.filter((e) => e.type === 'me').map((e) => e.text), ['계획을 세워 줘', '시험도 넣어 줘']);
  assert.equal(rows.at(-1).text, '다 고쳤어요.');
  assert.deepEqual(plansOf(codexHistory([turns[1], turn('t3', 20, [mine('m3', 'Implement the plan.')])])), [['ai', 'once', '# 둘째 판']], 'Codex 에서 승인');
  assert.deepEqual(plansOf(codexHistory([{ ...turns[0], status: 'interrupted' }])), [['ai', 'stopped', '# 첫 판']]);
});

test('Codex: 아직 답하지 않은 마지막 계획은 그 차례의 답(실시간의 [그대로 더 세우기]와 같음)', () => {
  const rows = codexHistory([turn('t1', 0, [mine('m1', '계획을 세워 줘'), planned('p1', '# 계획\n1. 고치기\n')])]);
  assert.deepEqual(rows.map((e) => [e.type, e.text]), [['me', '계획을 세워 줘'], ['ai', '# 계획\n1. 고치기']]);
});

test('답을 받지 못한 계획: 플랫폼 기록이 어떤 모양이든 멈춘 줄 하나에 계획 글·까닭·[다시 하기]가 있음', () => {
  const at = T + 60e3, cut = (turnId, more = {}) => [{ turn: turnId, plan: true, text: '# 계획', at, stopped: true, ...more }];
  const ask = [line('u1', 'user', '계획을 세워 줘'), line('a', 'assistant', [say('올려요.'), use('p', 'ExitPlanMode', { plan: '# 계획' })])].map((m, i) => ({ ...m, timestamp: new Date(T + i * 1000).toISOString() }));
  const stop = { ...line('s', 'user', [say('[Request interrupted by user]')]), timestamp: new Date(at + 5000).toISOString() };
  const codex = codexHistory([turn('t1', 0, [mine('m1', '계획을 세워 줘'), planned('p1', '# 계획')])]);
  const cases = {
    'Claude 결과 없음': [claudeHistory(ask), 'u1'], 'Claude 기록에도 멈춤': [claudeHistory([...ask, stop]), 'u1'], 'Claude 계획이 아직 안 적힘': [claudeHistory(ask.slice(0, 1)), 'u1'],
    Codex: [codex, 't1'], 'Codex 계획이 아직 안 적힘': [codex.slice(0, 1), 't1'],
  };
  for (const [name, [rows, id]] of Object.entries(cases)) {
    for (const quit of [true, false]) {
      const out = withCuts(rows, cut(id, quit ? { quit } : {}));
      assert.deepEqual(plansOf(out).map((x) => x.slice(1)), [['stopped', '# 계획']], name);
      assert.equal(JSON.stringify(out).split('# 계획').length, 2, `${name}: 두 번 보이지 않음`);
      const end = out.at(-1);
      assert.deepEqual([end.type, end.stopped, end.text], ['error', true, quit ? '앱을 끄면서 작업을 멈췄어요.' : '작업을 멈췄어요.'], name);
      assert.equal(entryFlags(out).lastAi, out.length - 1, `${name}: [다시 하기]`);
      assert.equal(new Set(out.map((e) => e.id)).size, out.length);
    }
  }
  assert.deepEqual(withCuts(cases['Claude 결과 없음'][0], cut('u1')).at(-1).parts.map((p) => p.text || p.planText), ['올려요.', '# 계획']);
  assert.match(JSON.stringify(slimEntry(withCuts(codex, cut('t1')).at(-1))), /"state":"stopped"[^}]*"planText":"# 계획"/, '폰에도');
});

let seq = 0;
function open(t, { ai, run, api = {}, dir }) {
  const work = join(dir, 'work');
  mkdirSync(work, { recursive: true });
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const chats = new AgentChats(join(dir, 'chats'));
  const disk = fakeDisk({ room: { folder: work } });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문' });
  const cards = [];
  const askApproval = (req) => new Promise((resolve) => {
    const finish = (answer, how = 'user') => { req.onSettled?.(how); resolve(answer); };
    cards.push({ req, finish });
    req.signal?.addEventListener('abort', () => finish('deny', 'abort'), { once: true });
    req.onRequest?.({ id: cards.length, kind: req.kind, tool: req.tool, detail: req.detail });
  });
  const orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, stuckGraceMs: 2000, undoDir: join(dir, 'undo'), askApproval,
    deps: {
      store: disk.store, logs: disk.logs, runners: { claude: run, codex: run, acp: run }, codexOwn: async () => '', codexApi: { terminals: async () => [], running: () => [], clean: async () => ({ ended: [], all: true }) }, ownAccess: { codex: async () => ({}) },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, chats, api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [], ...api }, home: dir, confirm: async () => ({ ok: true }) },
    },
  });
  orch.on('error', () => {});
  orch.prefs = () => ({});
  orch.checkConsent = async () => {};
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, [ai]: { available: true } });
  t.after(() => orch.stop());
  return { orch, store, work, cards };
}
/** 계획을 묻고, 멈추면 멈췄다고 하고 답을 받으면 끝내는 가짜 실행 */
const planner = (sid) => async (o) => {
  o.onSession?.(sid);
  o.onTurnStarted?.({ threadId: sid, turnId: 't1' });
  o.onTurn?.('t1');
  const answer = await o.askApproval({ ai: 'x', kind: 'plan', tool: '계획', detail: '# 계획', ...(sid === 'acp-1' ? { kind: undefined, refine: true, planText: '# 계획' } : {}) });
  if (o.signal.aborted) throw Object.assign(new Error('stopped'), { code: 'stopped' });
  return { text: answer === 'deny' ? '# 계획' : '다 했어요.', threadId: sid, sessionId: sid, turnId: 't1', parts: [] };
};
const codexApi = { codexTurns: async () => ({ turns: [turn('t1', 0, [mine('m1', '세워 줘'), planned('p1', '# 계획')])], cursor: null }) };

/** 계획 카드가 뜬 뒤 end 를 하고, 껐다 켜서 지난 대화를 읽음 */
async function planAndReopen(t, { ai, sid, api, end }) {
  const dir = join(home, `t${++seq}`);
  const a = open(t, { ai, run: planner(sid), dir });
  const key = await a.orch.solo.create(ai, a.work);
  const said = (async () => a.orch.solo.chat(await a.orch.solo.prepare(key), '세워 줘'))();
  said.catch(() => {});
  await until(() => a.cards.length === 1, 4000);
  const asked = structuredClone(a.store.get(key).cuts || null);
  await end(a, key);
  const log = a.orch.logOf(key).readLog(key);
  a.orch.stop();
  const b = open(t, { ai, run: planner(sid), api, dir });
  return { asked, log, meta: b.store.get(key), rows: (await b.orch.solo.history(key)).entries };
}

test('앱을 끄며 답을 받지 못한 계획: 다시 켠 뒤 멈춘 줄에 남고, 새 답변으로 세지 않음', async (t) => {
  for (const [ai, sid] of [['codex', 'th-1'], ['cursor', 'acp-1']]) {
    const { rows, meta, log } = await planAndReopen(t, { ai, sid, api: codexApi, end: (a) => a.orch.stopForQuit(1000) });
    assert.deepEqual(plansOf(rows), [['error', 'stopped', '# 계획']], ai);
    assert.deepEqual([rows.at(-1).text, meta.unreadReply], ['앱을 끄면서 작업을 멈췄어요.', undefined], ai);
    assert.deepEqual(log.at(-1).parts.filter(keptPlan).map((p) => p.state), ['stopped'], `${ai}: 끄기 전의 줄과 같은 모양`);
  }
});

test('말없이 꺼져도(강제 종료) 물을 때 적어 두어 남고, Esc 로 멈춘 것은 앱을 껐다고 하지 않으며, 답을 받으면 적어 둔 것을 지움', async (t) => {
  const crash = await planAndReopen(t, { ai: 'codex', sid: 'th-1', api: codexApi, end: () => {} });
  assert.deepEqual([plansOf(crash.rows), crash.rows.at(-1).text], [[['error', 'stopped', '# 계획']], '작업을 멈췄어요.']);
  const esc = await planAndReopen(t, { ai: 'codex', sid: 'th-1', api: codexApi, end: async (a, key) => { await a.orch.cancel(key); await until(() => a.orch.logOf(key).readLog(key).some((e) => e.stopped), 4000); } });
  assert.deepEqual([plansOf(esc.rows), esc.rows.at(-1).text], [[['error', 'stopped', '# 계획']], '작업을 멈췄어요.']);
  for (const answer of ['deny', 'plan-default']) {
    const done = await planAndReopen(t, { ai: 'codex', sid: 'th-1', api: codexApi, end: async (a, key) => { a.cards[0].finish(answer); await until(() => a.orch.logOf(key).readLog(key).some((e) => e.type === 'ai'), 4000); } });
    assert.deepEqual([done.asked.length, done.meta.cuts, done.rows.at(-1).type], [1, undefined, 'ai'], answer);
  }
});

test('계획을 거친 답(Codex)의 새 답변 표시: 승인한 계획이 앞에 붙은 답과 고칠 점 뒤의 마지막 계획도 그 줄을 찾음', async (t) => {
  const { createHash } = await import('node:crypto');
  const all = [turn('t1', 0, [mine('m1', '세워 줘'), planned('p1', '# 첫 판')]), turn('t2', 10, [mine('m2', '고쳐 줘'), planned('p2', '# 둘째 판')]), turn('t3', 20, [mine('m3', CODEX_PLAN_GO), { type: 'agentMessage', id: 'a', text: '다 고쳤어요.' }])];
  for (const [turns, reply, last] of [[all, '# 둘째 판\n\n다 고쳤어요.', '다 고쳤어요.'], [all.slice(0, 2), '# 둘째 판', '# 둘째 판'], [all, '다른 답', null]]) {
    const { orch, store, work } = open(t, { ai: 'codex', run: planner('th-1'), dir: join(home, `t${++seq}`), api: { codexTurns: async () => ({ turns, cursor: null }) } });
    const key = await orch.solo.create('codex', work);
    store.put(key, { sessionId: 'th-1', unreadReply: 'r1', unreadTurn: 't1', unreadDigest: createHash('sha256').update(reply).digest('hex') });
    const marked = (await orch.solo.history(key)).entries.filter((e) => e.unreadReply);
    assert.deepEqual(marked.map((e) => e.text), last ? [last] : []);
  }
});

test('계획을 멈추고 곧바로 다음 말을 보내도, 다시 켠 뒤 다 끝난 답이 멈춘 것으로 바뀌지 않음(Codex 의 때는 초로 내려 적힘)', () => {
  const S = 1_800_000_000;
  for (const [gap, took] of [[0, 1], [0.3, 1], [0.9, 1], [1.6, 1], [0.9, 30]]) { // 멈춘 뒤 다음 말까지 · 그 답에 걸린 초
    const from = Math.floor(S + 20.7 + gap);
    const rows = codexHistory([
      { id: 't1', status: 'completed', startedAt: S, completedAt: S + 10, items: [mine('m1', '계획해 줘'), planned('p1', '# 계획')] },
      { id: 't2', status: 'completed', startedAt: from, completedAt: from + took, items: [mine('m2', '다른 일 해 줘'), { type: 'agentMessage', id: 'a2', text: '다 했어요' }] },
    ]);
    for (const extra of [{ plan: true, text: '# 계획' }, { text: '쓰던 글' }]) {
      const out = withCuts(rows, [{ turn: 't1', stopped: true, at: S * 1000 + 20_700, ...extra }], { ai: 'codex' });
      assert.deepEqual([out.at(-2).type, out.at(-1).type, out.at(-1).text, out.at(-1).parts], ['me', 'ai', '다 했어요', undefined], `${gap}초`);
      assert.equal(out.filter((e) => e.type === 'error').length, 1);
    }
  }
  // Claude: 멈춘 때까지 끼워 넣은 말은 그 차례, 멈춘 바로 뒤에 보낸 말은 다음 차례
  const row = (id, type, ms, extra = {}) => ({ id, type, text: id, turnRef: type === 'me' ? id : undefined, at: new Date(T + ms).toISOString(), ...extra });
  const rows = [row('u1', 'me', 0), row('a1', 'ai', 100, { turnRef: 'u1' }), row('u2', 'me', 900), row('a2', 'ai', 950, { turnRef: 'u2' }), row('u3', 'me', 1300), row('a3', 'ai', 1350, { turnRef: 'u3' })];
  assert.deepEqual(withCuts(rows, [{ turn: 'u1', plan: true, text: '# 계획', at: T + 1000, stopped: true }], { ai: 'claude' }).map((e) => [e.id, e.type]), [['u1', 'me'], ['a1', 'ai'], ['u2', 'me'], ['a2', 'error'], ['u3', 'me'], ['a3', 'ai']]);
});

test('앱에서 실제로: Codex 계획을 멈추자마자 다음 말을 보내고 껐다 켜도 그 답은 답', async (t) => {
  const dir = join(home, `t${++seq}`), turns = [];
  let n = 0;
  const run = async (o) => {
    const id = `t${++n}`, now = Math.floor(Date.now() / 1000);
    o.onSession?.('th-1'); o.onTurn?.(id);
    turns.push({ id, status: 'completed', startedAt: now, completedAt: now + 1, items: [mine(`m${n}`, o.prompt), n === 1 ? planned('p1', '# 계획') : { type: 'agentMessage', id: `a${n}`, text: '다 했어요' }] });
    if (n === 1) await o.askApproval({ ai: 'codex', kind: 'plan', tool: '계획', detail: '# 계획' });
    if (o.signal.aborted) throw Object.assign(new Error('stopped'), { code: 'stopped' });
    return { text: '다 했어요', threadId: 'th-1', turnId: id, parts: [] };
  };
  const api = { codexTurns: async () => ({ turns: structuredClone(turns), cursor: null }) };
  const a = open(t, { ai: 'codex', run, api, dir });
  const key = await a.orch.solo.create('codex', a.work);
  const say = async (text) => a.orch.solo.chat(await a.orch.solo.prepare(key), text);
  await new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 600)); // 초의 뒤쪽
  say('세워 줘').catch(() => {});
  await until(() => a.cards.length === 1, 4000);
  await a.orch.cancel(key);
  await until(() => a.orch.solo.log(key).some((e) => e.type === 'error'), 4000);
  await say('다른 일 해 줘');
  a.orch.stop();
  const b = open(t, { ai: 'codex', run, api, dir });
  assert.deepEqual((await b.orch.solo.history(key)).entries.map((e) => [e.type, e.text]), [['me', '세워 줘'], ['error', '작업을 멈췄어요.'], ['me', '다른 일 해 줘'], ['ai', '다 했어요']]);
});

test('답을 받지 못한 계획이 있는 작업을 채널로 가져오면 그 차례의 글과 계획이 모두 남음(다시 켜기 전과 뒤 모두)', async (t) => {
  const said = [line('u1', 'user', '살펴보고 계획해 줘'), line('a1', 'assistant', [say('살펴본 결과: 문제는 셋이에요.'), use('b', 'Bash', { command: 'ls' })]), line('r', 'user', [result('b', 'ok')]), line('a2', 'assistant', [use('p', 'ExitPlanMode', { plan: '# 계획' })])];
  for (const [ai, sid, api, text] of [['claude', 's-1', { claudeMessages: async () => said }, '살펴본 결과: 문제는 셋이에요.'], ['codex', 'th-1', codexApi, ''], ['cursor', 'acp-1', {}, '']]) {
    for (const restart of [true, false]) {
      const dir = join(home, `t${++seq}`), run = planner(sid);
      let x = open(t, { ai, run, api: restart ? api : {}, dir }); // 이번 실행의 줄은 플랫폼 기록에서 빠져요(cutAt)
      const key = await x.orch.solo.create(ai, x.work);
      if (ai === 'claude' && restart) x.store.put(key, { sessionId: sid, submitted: true, fresh: undefined, cuts: [{ turn: 'u1', plan: true, text: '# 계획', stopped: true, quit: true, at: Date.now() }] });
      else {
        const p = (async () => x.orch.solo.chat(await x.orch.solo.prepare(key), '세워 줘'))();
        p.catch(() => {});
        await until(() => x.cards.length === 1, 4000);
        await x.orch.cancel(key);
        await until(() => x.orch.solo.log(key).some((e) => e.type === 'error'), 4000);
      }
      if (restart) { x.orch.stop(); x = open(t, { ai, run, api, dir }); }
      const entries = await x.orch.solo.adoptHistory(key);
      x.orch.adoptSession(1, { ai, sessionId: x.store.get(key).sessionId, entries, folder: x.work });
      const rows = x.orch.logOf(1).readLog(1).filter((e) => e.adopted), name = `${ai} ${restart ? '다시 켠 뒤' : '그대로'}`;
      assert.deepEqual(rows.map((e) => e.type), ['me', 'error'], name);
      const end = rows.at(-1);
      assert.equal(JSON.stringify(rows).split('# 계획').length, 2, `${name}: 계획 한 번`);
      assert.deepEqual(end.parts.filter(keptPlan).map((p) => p.state), ['stopped'], name);
      if (restart && text) assert.ok(end.parts.some((p) => p.text === text), name);
      assert.deepEqual([end.userEntryId, end.undo, end.quit, end.limit], [rows[0].id, undefined, undefined, undefined], `${name}: 채널의 그 말에 이어짐`);
    }
  }
});

test('가져올 때 남길 것이 없는 멈춤·실패 줄은 전처럼 옮기지 않음', async (t) => {
  const { orch, store, work } = open(t, { ai: 'codex', run: planner('th-1'), dir: join(home, `t${++seq}`), api: { codexTurns: async () => ({ turns: [turn('t1', 0, [mine('m1', '해 줘')], { status: 'interrupted' })], cursor: null }) } });
  const key = await orch.solo.create('codex', work);
  store.put(key, { sessionId: 'th-1' });
  assert.deepEqual((await orch.solo.adoptHistory(key)).map((e) => e.type), ['me']);
});
