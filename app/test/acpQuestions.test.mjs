// ACP 에이전트의 질문(OpenCode 2·OMP·Kimi 의 폼, Cursor cursor/ask_question, Grok x.ai/ask_user_question)을 Claude·Codex 와 같은 질문 카드로 묻고,
// 고른 답을 그 에이전트의 모양으로 돌려줘요. 요청 모양은 공개 소스·문서와 설치된 grok 2.0.25 에서 확인한 것이에요(docs/ACP.md "질문").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { askOf } from '../electron/ai/acpAsk.mjs';
import { platformOf } from '../electron/agentPlatforms.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const spawnAgent = (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });

// 하나 고르기(DB)와 여러 개 고르기(목표). 뒤 질문에는 이름에 쉼표가 든 보기가 있어요.
const opts = (...labels) => labels.map((l) => ({ const: l, title: l, description: `${l} 설명` }));
const OPENCODE = { method: 'elicitation/create', params: { mode: 'form', toolCallId: 'call_q', message: 'Questions', requestedSchema: { type: 'object', required: [], properties: {
  q0: { type: 'string', title: 'DB', description: '어느 DB를 쓸까요?', oneOf: opts('Postgres', 'SQLite') },
  q0_custom: { type: 'string', title: 'DB (other)', description: 'Type your own answer' },
  q1: { type: 'array', title: '목표', description: '무엇이 중요한가요?', items: { anyOf: opts('빠르게', '작게, 가볍게') } },
  q1_custom: { type: 'string', title: '목표 (other)', description: 'Add your own answer' } } } } };
const OMP = { method: 'elicitation/create', params: { mode: 'form', message: 'Answer 2 questions', requestedSchema: { type: 'object', properties: {
  q0: { type: 'string', title: '어느 DB를 쓸까요?', description: 'DB', oneOf: opts('Postgres', 'SQLite'), default: 'Postgres' },
  q0__other: { type: 'string', title: 'Other (type your own)' },
  q1: { type: 'array', title: '무엇이 중요한가요?', items: { anyOf: opts('빠르게', '작게, 가볍게') } },
  q1__other: { type: 'string', title: 'Other (type your own)' } } } } };
const KIMI = { method: 'elicitation/create', params: { mode: 'form', toolCallId: 'call_q', message: '어느 DB를 쓸까요?\n무엇이 중요한가요?', requestedSchema: { type: 'object', required: ['q0', 'q1'], properties: {
  q0: { type: 'string', title: 'DB', oneOf: opts('Postgres', 'SQLite') },
  q1: { type: 'array', title: '목표', minItems: 1, items: { anyOf: opts('빠르게', '작게, 가볍게') } } } } } };
const CURSOR = { method: 'cursor/ask_question', sessionless: true, params: { toolCallId: 'call_q', title: '정할 것', questions: [
  { id: 'db', prompt: '어느 DB를 쓸까요?', options: [{ id: 'pg', label: 'Postgres' }, { id: 'lite', label: 'SQLite' }] },
  { id: 'goal', prompt: '무엇이 중요한가요?', allowMultiple: true, options: [{ id: 'fast', label: '빠르게' }, { id: 'small', label: '작게, 가볍게' }] }] } };
const GROK_ASK = { toolCallId: 'call_q', mode: 'default', questions: [
  { question: '어느 DB를 쓸까요?', options: [{ label: 'Postgres', description: '서버', preview: 'pg://' }, { label: 'SQLite', description: '파일' }] },
  { question: '무엇이 중요한가요?', multiSelect: true, options: [{ label: '빠르게', description: '' }, { label: '작게, 가볍게', description: '' }] }] };
const GROK = { method: '_x.ai/ask_user_question', params: GROK_ASK };
const ALL = { OPENCODE, OMP, KIMI, CURSOR, GROK };
const say = (q, more = {}) => `질문 요청:${JSON.stringify({ ...q, ...more })}`;

// 화면처럼 답해요: picks 는 질문마다 고른 보기의 자리(여러 개면 카드처럼 ', '로 이음) 또는 직접 쓴 글
const answerLike = (questions, picks) => Object.fromEntries(questions.map((q, i) => [q.id, typeof picks[i] === 'string' ? picks[i] : picks[i].map((n) => q.options[n].label).join(', ')]));
const answered = (r) => JSON.parse(r.text.replace('질문 답: ', ''));

async function runWith(q, askUser, more = {}) {
  const pool = new AcpPool({ spawnAgent });
  try { return await pool.run({ agent: 'opencode2', cwd: process.cwd(), prompt: say(q, more.fake), scope: 'q', askUser, ...more.run }); } finally { pool.closeAll(); }
}

test('다섯 모양의 질문이 모두 같은 질문 카드로: 질문 글·보기·여러 개 고르기', async () => {
  for (const [name, q] of Object.entries(ALL)) {
    let seen = null;
    const r = await runWith(q, async (questions) => { seen = questions; return answerLike(questions, [[1], [0, 1]]); });
    assert.deepEqual(seen.map((x) => [x.question, !!x.multiSelect]), [['어느 DB를 쓸까요?', false], ['무엇이 중요한가요?', true]], name);
    assert.deepEqual(seen[0].options.map((o) => o.label), ['Postgres', 'SQLite'], name);
    assert.equal(seen[1].options[1].label.replace(/\u00a0/g, ' '), '작게, 가볍게', name);
    const card = r.parts.find((p) => p.kind === 'question');
    assert.equal(card.state, 'answered', name);
    assert.deepEqual(Object.values(card.answers).map((v) => [].concat(v).length), [1, 2], name);
  }
});

test('고른 답이 에이전트마다의 모양으로 돌아감(쉼표가 든 보기도 나뉘지 않음)', async () => {
  const pick = (questions) => answerLike(questions, [[1], [0, 1]]);
  const form = { action: 'accept', content: { q0: 'SQLite', q1: ['빠르게', '작게, 가볍게'] } };
  for (const q of [OPENCODE, OMP, KIMI]) assert.deepEqual(answered(await runWith(q, async (x) => pick(x))), form);
  assert.deepEqual(answered(await runWith(CURSOR, async (x) => pick(x))), { outcome: { outcome: 'answered', answers: [{ questionId: 'db', selectedOptionIds: ['lite'] }, { questionId: 'goal', selectedOptionIds: ['fast', 'small'] }] } });
  assert.deepEqual(answered(await runWith(GROK, async (x) => pick(x))), { outcome: 'accepted', answers: { '어느 DB를 쓸까요?': ['SQLite'], '무엇이 중요한가요?': ['빠르게', '작게, 가볍게'] } });
  // 하나 고르기의 미리보기는 고른 것만 함께
  assert.deepEqual(answered(await runWith(GROK, async (x) => answerLike(x, [[0], [0]]))).annotations, { '어느 DB를 쓸까요?': { preview: 'pg://' } });
  // Grok 의 중계 서비스가 한 겹 싸서 보내는 모양과 앞 밑줄이 없는 이름
  const wrapped = { method: 'x.ai/ask_user_question', params: { method: 'x.ai/ask_user_question', params: GROK_ASK } };
  assert.equal(answered(await runWith(wrapped, async (x) => pick(x))).outcome, 'accepted');
});

test('직접 쓴 답: 받을 자리가 있는 에이전트에는 그 자리로, 없는 에이전트(Cursor·Kimi)의 카드에는 입력칸이 없음', async () => {
  const typed = async (questions) => { assert.ok(questions.every((q) => q.own !== false)); return answerLike(questions, ['MySQL, 8판', '싸게']); };
  assert.deepEqual(answered(await runWith(OPENCODE, typed)), { action: 'accept', content: { q0_custom: 'MySQL, 8판', q1_custom: '싸게' } });
  assert.deepEqual(answered(await runWith(OMP, typed)), { action: 'accept', content: { q0__other: 'MySQL, 8판', q1__other: '싸게' } });
  assert.deepEqual(answered(await runWith(GROK, typed)), { outcome: 'accepted', answers: { '어느 DB를 쓸까요?': ['Other'], '무엇이 중요한가요?': ['Other'] }, annotations: { '어느 DB를 쓸까요?': { notes: 'MySQL, 8판' }, '무엇이 중요한가요?': { notes: '싸게' } } });
  for (const q of [CURSOR, KIMI]) assert.ok(askOf(q.method, q.params).questions.every((x) => x.own === false));
  // 그래도 온 직접 쓴 답은 다른 보기로 바꾸지 않고 답하지 않은 것으로
  assert.equal(answered(await runWith(CURSOR, async (x) => answerLike(x, ['MySQL', [0]]))).outcome.outcome, 'skipped');
  assert.equal(answered(await runWith(KIMI, async (x) => answerLike(x, ['MySQL', [0]]))).action, 'decline');
});

test('답하지 않고 닫으면(건너뛰기) 에이전트가 이어 가고, 카드는 답하지 않음으로 남음', async () => {
  const want = { OPENCODE: (a) => a.action, OMP: (a) => a.action, KIMI: (a) => a.action, CURSOR: (a) => a.outcome.outcome, GROK: (a) => a.outcome };
  const said = { OPENCODE: 'decline', OMP: 'decline', KIMI: 'decline', CURSOR: 'skipped', GROK: 'cancelled' };
  for (const [name, q] of Object.entries(ALL)) {
    const r = await runWith(q, async () => null);
    assert.equal(want[name](answered(r)), said[name], name);
    assert.equal(r.parts.find((p) => p.kind === 'question').state, 'skipped', name);
    assert.equal(r.stopReason, 'end_turn', name);
  }
});

test('안전 실행·일회용(서비스 봇·남의 글)에서는 묻지 않고 바로 거절해 멈추지 않음', async () => {
  const never = async () => { throw new Error('물으면 안 됨'); };
  for (const [name, q] of Object.entries(ALL)) {
    for (const run of [{ askUser: undefined }, { askUser: never, once: true, scope: '' }]) {
      const r = await runWith(q, never, { run });
      assert.ok(!r.parts.some((p) => p.kind === 'question'), name);
      assert.doesNotMatch(r.text, /accept|answered|"error"/, name);
    }
  }
});

test('[중지]: 카드의 기다림이 끊기고 차례가 멈춤', async () => {
  for (const [name, q] of Object.entries(ALL)) {
    const stop = new AbortController();
    const parts = new Map();
    let closed = false;
    const askUser = (_questions, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => { closed = true; resolve(null); }, { once: true }); setTimeout(() => stop.abort(), 10); });
    await assert.rejects(runWith(q, askUser, { run: { signal: stop.signal, onPart: (p) => parts.set(p.id, { ...parts.get(p.id), ...p }) } }), { code: 'stopped' }, name);
    assert.ok(closed, name);
    assert.equal([...parts.values()].find((p) => p.kind === 'question').state, 'stopped', name);
  }
});

test('에이전트가 질문을 거두면(시간이 지남·도구가 끝남·차례가 끝남·프로세스가 끝남) 답할 수 없는 카드가 남지 않음', async () => {
  const cases = [[OPENCODE, 'cancel'], [KIMI, 'cancel'], [CURSOR, 'tool'], [GROK, 'tool'], [GROK, 'resolved'], [CURSOR, 'end'], [OMP, 'end'], [GROK, 'exit']];
  for (const [q, withdraw] of cases) {
    let closed = false;
    const askUser = (_questions, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => { closed = true; resolve(null); }, { once: true }); });
    const run = runWith(q, askUser, { fake: { withdraw } });
    if (withdraw === 'exit') await assert.rejects(run); else assert.equal((await run).parts.find((p) => p.kind === 'question').state, 'skipped', `${q.method} ${withdraw}`);
    assert.ok(closed, `${q.method} ${withdraw}`);
  }
});

test('보조 에이전트(다른 세션)의 같은 번호 도구가 끝나도 기다리던 질문은 닫히지 않고 답할 수 있음', async () => {
  for (const q of [CURSOR, GROK]) {
    let closed = false;
    const askUser = (questions, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => { closed = true; resolve(null); }, { once: true }); setTimeout(() => resolve(answerLike(questions, [[0], [0]])), 200); });
    const card = (await runWith(q, askUser, { fake: { withdraw: 'kid' } })).parts.find((p) => p.kind === 'question');
    assert.deepEqual([card.state, closed], ['answered', false], q.method);
  }
});

test('앱을 껐다 켬: 기다리던 카드는 닫히고, 같은 세션을 다시 열어 말하면 새로 묻고 답할 수 있음', async () => {
  const before = new AcpPool({ spawnAgent });
  let sid = '';
  let closed = false;
  const first = before.run({ agent: 'grok', cwd: process.cwd(), prompt: say(GROK), scope: 'q', onSession: (id) => { sid = id; },
    askUser: (_questions, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => { closed = true; resolve(null); }, { once: true }); setTimeout(() => before.closeAll(), 10); }) });
  await assert.rejects(first);
  assert.ok(closed);
  const after = new AcpPool({ spawnAgent });
  try {
    const r = await after.run({ agent: 'grok', cwd: process.cwd(), prompt: say(GROK), scope: 'q', sessionId: sid, askUser: async (x) => answerLike(x, [[0], [0]]) });
    assert.deepEqual([r.sessionId, answered(r).outcome], [sid, 'accepted']);
  } finally { after.closeAll(); }
});

test('질문이 아닌 폼(MCP 서버가 값을 물음)은 지금처럼 입력 폼으로', () => {
  const form = (properties, required = []) => askOf('elicitation/create', { mode: 'form', message: 'm', requestedSchema: { type: 'object', properties, required } });
  assert.equal(form({ env: { type: 'string', enum: ['dev', 'prod'] } }, ['env']), null, '질문 도구의 칸 이름이 아님');
  assert.equal(form({ q0: { type: 'number' } }), null);
  assert.equal(form({ q0: { type: 'array', maxItems: 2, items: { anyOf: opts('a', 'b', 'c') } } }), null, '고를 수 있는 수가 정해진 것은 카드가 지키지 못함');
  assert.equal(form({ q0: { type: 'string', oneOf: opts('a') }, memo: { type: 'string' } }), null);
  assert.equal(askOf('elicitation/create', { mode: 'url', url: 'https://example.com' }), null);
  assert.equal(askOf('cursor/create_plan', {}), null);
  // 보기가 없는 열린 질문도 직접 쓰는 칸이 있으면 질문 카드로
  const open = form({ q0: { type: 'string', description: '이름은?', oneOf: [] }, q0_custom: { type: 'string' } });
  assert.deepEqual(open.reply({ q0: '새 이름' }).result, { action: 'accept', content: { q0_custom: '새 이름' } });
});

test('질문 도구는 답을 보낼 길이 있는 플랫폼만 켬', () => {
  assert.ok(!('OPENCODE_ENABLE_QUESTION_TOOL' in platformOf('opencode2').acp.env));
  // 1.x 계열(OpenCode 1·Kilo·MiMo)의 ACP 는 질문을 앱에 보내지 않아, 켜면 답을 기다리며 멈춰요. OpenCode 2 는 이 값을 읽지 않아요.
  for (const [id, key] of [['opencode', 'OPENCODE'], ['kilo', 'KILO'], ['mimo-code', 'MIMOCODE']]) assert.equal(platformOf(id).acp.env[`${key}_ENABLE_QUESTION_TOOL`], 'false', id);
});

function start(askChoice) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-acp-q-'));
  const dirs = ['left', 'right'].map((d) => { const dir = join(home, 'work', d); mkdirSync(dir, { recursive: true }); return dir; });
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '시험' });
  const disk = fakeDisk({ room: {} });
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const pool = new AcpPool({ spawnAgent });
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => [] };
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: async () => 'deny', askChoice, deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: { store: disk.store, logs: disk.logs,
      runners: { acp: (o) => pool.run(o), acpClose: (k) => pool.close(k), acpList: async () => ({ supported: false, sessions: [] }), acpRead: async () => [] },
      solo: { store, api, chats: new AgentChats(join(home, 'agent-chats')), home, confirm: async () => ({ ok: true }), roomTitle: () => '' } },
  });
  const logs = [];
  orch.on('log', (key, e) => logs.push([key, e]));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, cursor: { available: true, login: 'local', connected: true }, grok: { available: true, login: 'local', connected: true } });
  return { orch, solo: orch.solo, pool, logs, dirs, reply: (key) => logs.find(([k, e]) => k === key && e.type === 'ai')?.[1] };
}

test('답을 기다리는 동안 다른 세션은 멈추지 않고, 각자의 질문은 그 세션으로만', async (t) => {
  const waiting = new Map();
  const s = start(({ roomId, ai, questions, signal }) => new Promise((resolve) => { waiting.set(roomId, { ai, questions, resolve }); signal?.addEventListener('abort', () => { waiting.delete(roomId); resolve(null); }, { once: true }); }));
  t.after(() => s.pool.closeAll());
  const [left, right] = [await s.solo.create('cursor', s.dirs[0]), await s.solo.create('grok', s.dirs[1])];
  const chat = async (key, text) => s.solo.chat(await s.solo.prepare(key), text).catch(() => {});
  const first = chat(left, say(CURSOR));
  await until(() => waiting.has(left));
  // 왼쪽이 기다리는 동안 오른쪽은 묻고, 답을 받고, 끝까지 감
  const second = chat(right, say(GROK));
  await until(() => waiting.has(right));
  assert.deepEqual([waiting.get(left).ai, waiting.get(right).ai], ['cursor', 'grok']);
  waiting.get(right).resolve(answerLike(waiting.get(right).questions, [[0], [1]]));
  await second;
  assert.match(s.reply(right).text, /"outcome":"accepted"/);
  assert.ok(s.orch.running.has(left), '왼쪽은 그대로 기다림');
  // 왼쪽만 멈추면 왼쪽 카드만 닫힘
  assert.equal(s.orch.cancel(left), true);
  await first;
  assert.ok(!waiting.has(left));
});
