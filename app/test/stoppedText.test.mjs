// 답을 멈추고 앱을 다시 켜도 멈추기 전까지 쓴 글과 한 일이 남는지(S2A-23). 플랫폼 기록(Claude·Codex)에는 끝맺은 글만 있고, ACP 의 기록은 앱이 들고 있어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import * as sessions from '../electron/soloSessions.mjs';
import { exportEntries, chatMarkdown } from '../electron/exportChat.mjs';
import { slimEntry } from '../electron/remoteAi.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = mkdtempSync(join(tmpdir(), 'ohabout-stopped-'));
after(() => rmSync(home, { recursive: true, force: true }));

let seq = 0;
/** 앱 한 번 켜기. dir 를 다시 주면 껐다 켠 것(이 Mac 의 파일만 남음) */
function open(t, { ai, run, api = {}, dir }) {
  const work = join(dir, 'work');
  mkdirSync(work, { recursive: true });
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const chats = new AgentChats(join(dir, 'chats'));
  const disk = fakeDisk({ room: { folder: work } });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문' });
  const orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, stuckGraceMs: 2000, undoDir: join(dir, 'undo'), askApproval: async () => 'deny',
    deps: {
      store: disk.store, logs: disk.logs, runners: { claude: run, codex: run, acp: run }, codexApi: { terminals: async () => [] }, ownAccess: { codex: async () => ({}) },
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
  return { orch, store, chats, work };
}

const text = (id, s) => ({ id, kind: 'text', text: s });
const tool = { id: 'c1', kind: 'tool', tool: 'command', title: 'ls', input: 'ls', output: 'a.txt', status: 'done' };
/** 글을 쓰다가 멈추기를 기다리는 가짜 실행. turns: 차례 번호와 그 차례에 보인 조각 */
const writing = (sessionId, turns) => async (o) => {
  o.onSession?.(sessionId);
  for (const { id, parts } of turns) {
    o.onTurnStarted?.({ threadId: sessionId, turnId: id });
    o.onTurn?.(id);
    for (const p of parts) o.onPart(p);
  }
  await new Promise((_, stop) => { const end = () => stop(Object.assign(new Error('stopped'), { code: 'stopped' })); if (o.signal.aborted) end(); else o.signal.addEventListener('abort', end, { once: true }); });
};

/** 시키고, 글이 보인 뒤 멈추고, 껐다 켜서 지난 대화를 읽음 */
async function stopAndReopen(t, { ai, run, api, last }) {
  const dir = join(home, `t${++seq}`);
  const a = open(t, { ai, run, dir });
  const key = await a.orch.solo.create(ai, a.work);
  const said = (async () => a.orch.solo.chat(await a.orch.solo.prepare(key), '써 줘'))();
  said.catch(() => {});
  await until(() => a.orch.live.parts(key)?.some((p) => p.text === last), 4000);
  await a.orch.cancel(key);
  await until(() => a.orch.logOf(key).readLog(key).some((e) => e.stopped), 4000);
  const log = a.orch.logOf(key).readLog(key);
  a.orch.stop();
  const b = open(t, { ai, run, api: typeof api === 'function' ? api(log) : api, dir });
  return { rows: (await b.orch.solo.history(key)).entries, meta: b.store.get(key) };
}
const words = (rows) => rows.flatMap((e) => (e.parts?.length ? [...e.parts.filter((p) => p.kind === 'text').map((p) => p.text), ...(e.text ? [e.text] : [])] : [e.text]));

test('Codex: 멈춘 답은 다시 켜도 쓰다 만 글이 멈춘 줄에 남음(폰·내보내기에도)', async (t) => {
  const turn = { id: 'u1', status: 'interrupted', startedAt: 100, items: [{ type: 'userMessage', id: 'm', content: [{ type: 'text', text: '써 줘' }] }, { type: 'agentMessage', id: 'a1', text: '먼저 볼게요.' }, { type: 'commandExecution', id: 'c1', command: 'ls', status: 'completed', exitCode: 0, aggregatedOutput: 'a.txt' }] };
  const { rows, meta } = await stopAndReopen(t, {
    ai: 'codex', last: '안녕하세요, 42', run: writing('th-1', [{ id: 'u1', parts: [text('p1', '먼저 볼게요.'), tool, text('p2', '안녕하세요, 42')] }]),
    api: { codexTurns: async () => ({ turns: [turn], cursor: null }) },
  });
  const end = rows.at(-1);
  assert.deepEqual([end.type, end.stopped, end.parts?.map((p) => p.text)], ['error', true, ['안녕하세요, 42']]);
  assert.equal(words(rows).filter((x) => x === '먼저 볼게요.').length, 1, '기록에 있는 글은 두 번 보이지 않음');
  assert.match(JSON.stringify(slimEntry(end)), /안녕하세요, 42/);
  const platform = sessions.codexHistory([turn], {});
  assert.match(chatMarkdown(exportEntries(sessions.withCuts(platform, meta.cuts), [], {}), { ai: 'codex' }), /안녕하세요, 42/);
});

test('Codex: 계획을 승인해 다음 차례로 넘어간 뒤 멈추면 그 차례에 남고, 아직 쓴 것이 없으면 앞 차례의 글을 옮기지 않음', async (t) => {
  const me1 = { type: 'userMessage', id: 'm', content: [{ type: 'text', text: '써 줘' }] };
  const turns = [{ id: 'u1', status: 'completed', startedAt: 100, items: [me1, { type: 'agentMessage', id: 'a1', text: '계획이에요.' }] }, { id: 'u2', status: 'interrupted', startedAt: 101, items: [{ ...me1, id: 'm2' }] }];
  const api = { codexTurns: async () => ({ turns, cursor: null }) };
  const wrote = await stopAndReopen(t, { ai: 'codex', api, last: '고치는 중', run: writing('th-2', [{ id: 'u1', parts: [text('p1', '계획이에요.')] }, { id: 'u2', parts: [text('p2', '고치는 중')] }]) });
  assert.deepEqual([wrote.rows.at(-1).turnRef, wrote.rows.at(-1).parts?.[0].text, wrote.rows.filter((e) => e.type === 'error').length], ['u2', '고치는 중', 1]);
  const none = await stopAndReopen(t, { ai: 'codex', api, last: '계획이에요.', run: writing('th-3', [{ id: 'u1', parts: [text('p1', '계획이에요.')] }, { id: 'u2', parts: [] }]) });
  assert.equal(none.rows.at(-1).parts, undefined);
});

test('Claude: 기록에 없는 쓰다 만 글은 되살리고, 이미 있으면 그대로 둠', async (t) => {
  const run = writing('0f0e0d0c-0000-4000-8000-000000000001', [{ id: '', parts: [text('p1', '하나 둘')] }]);
  const line = (uuid, type, content) => ({ uuid, type, timestamp: '2026-01-01T00:00:00.000Z', message: { role: type, content } });
  const api = (kept) => (log) => {
    const ref = log.find((e) => e.type === 'me').transcript.ref;
    return { claudeMessages: async () => [line(ref, 'user', '써 줘'), ...(kept ? [line('a1', 'assistant', [{ type: 'text', text: '하나 둘 셋' }])] : []), line('s1', 'user', [{ type: 'text', text: '[Request interrupted by user]' }])] };
  };
  const lost = await stopAndReopen(t, { ai: 'claude', run, api: api(false), last: '하나 둘' });
  assert.deepEqual([lost.rows.length, lost.rows.at(-1).stopped, lost.rows.at(-1).parts?.[0].text], [2, true, '하나 둘']);
  const kept = await stopAndReopen(t, { ai: 'claude', run, api: api(true), last: '하나 둘' });
  assert.deepEqual([kept.rows.length, kept.rows.at(-1).parts], [3, undefined]);
});

test('ACP: 멈춘 답은 다시 켜도 쓴 글과 한 일이 멈춘 줄에 남고, 어느 요청의 것인지 앎', async (t) => {
  const { rows } = await stopAndReopen(t, { ai: 'cursor', last: '안녕하세요, 42', run: writing('acp-1', [{ id: '', parts: [tool, text('p2', '안녕하세요, 42')] }]) });
  const end = rows.at(-1);
  assert.deepEqual([rows.length, end.type, end.stopped, end.userEntryId], [2, 'error', true, rows[0].id]);
  assert.deepEqual(end.parts?.map((p) => p.output || p.text), ['a.txt', '안녕하세요, 42']);
});

test('멈춘 글은 모든 작업을 합쳐 한도 안에서만 남기고, 오래된 것부터 지움(세션 정보 파일이 커져 저장이 느려지지 않게)', () => {
  const dir = mkdtempSync(join(home, 'cuts-'));
  const store = new SoloStore(dir);
  store.setScope('http://test.local', 1);
  const key = (i) => `solo:claude:00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const long = '가'.repeat(20000);
  store.put(key(999), { ai: 'claude', cwd: '/tmp', cuts: [{ turn: 'old', text: '짧은 옛 글', at: 1 }] });
  for (let i = 0; i < 60; i++) store.put(key(i), { ai: 'claude', cwd: '/tmp', cuts: [1, 2, 3].map((k) => ({ turn: `t${k}`, text: long, at: 1000 + i * 10 + k })) });
  store.flush();
  assert.ok(statSync(store.file).size < 1e6, `${statSync(store.file).size}`);
  assert.equal(store.get(key(59)).cuts.length, 3, '요즘 것은 그대로');
  assert.deepEqual([store.get(key(0)).cuts, store.get(key(999)).cuts], [undefined, undefined]);
  assert.equal(store.get(key(0)).cwd, '/tmp', '작업 자체는 그대로');
});

test('방금 멈춘 글은 한도를 넘어도 남음(시계가 뒤로 가서 예전 기록의 시각이 더 뒤여도)', () => {
  const store = new SoloStore(mkdtempSync(join(home, 'cuts-')));
  store.setScope('http://test.local', 1);
  const cut = (turn, at) => ({ turn, text: turn.padEnd(20000, '.'), at }), now = Date.now();
  const key = (i) => `solo:codex:00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  for (let i = 0; i < 4; i += 1) store.put(key(i), { ai: 'codex', cuts: [0, 1, 2].map((j) => cut(`${i}-${j}`, now + 3600e3 + i * 10 + j)) });
  store.put(key(9), { ai: 'codex', cuts: [cut('new', now)] });
  assert.deepEqual(store.get(key(9)).cuts?.map((c) => c.turn), ['new']);
});

test('Codex: 이번 실행에서 돌린 차례는 지난 대화에 또 나오지 않음(시작한 때가 초로만 적혀도). 같은 초의 앞 차례는 그대로 보임', async (t) => {
  const dir = join(home, `t${++seq}`), sec = Math.floor(Date.now() / 1000);
  const said = (id, text) => ({ id, status: 'completed', startedAt: sec, items: [{ type: 'userMessage', id: `${id}m`, content: [{ type: 'text', text }] }, { type: 'agentMessage', id: `${id}a`, text: `${text} 답` }] });
  const x = open(t, { ai: 'codex', dir, api: { codexTurns: async () => ({ turns: [said('u0', '앞 말'), said('u1', '새 말'), said('u2', '계획을 승인한 뒤')], cursor: null }) }, run: async (o) => {
    o.onSession?.('th-9');
    for (const turnId of ['u1', 'u2']) { o.onTurnStarted?.({ threadId: 'th-9', turnId }); o.onTurn?.(turnId); }
    return { text: '새 말 답', threadId: 'th-9', turnId: 'u2', texts: [], parts: [] };
  } });
  const key = await x.orch.solo.create('codex', x.work);
  x.store.put(key, { sessionId: 'th-9' });
  await x.orch.solo.chat(await x.orch.solo.prepare(key), '새 말');
  x.orch.solo.cuts.set(key, sec * 1000 + 999); // 보낸 때와 시작한 때가 같은 초
  assert.deepEqual((await x.orch.solo.history(key)).entries.map((e) => e.text), ['앞 말', '앞 말 답']);
  x.orch.stop();
});

test('앱을 끄며 멈춘 차례: 쓰다 만 글이 없어도 다시 켜면 멈춘 줄이 하나 보임(플랫폼이 이미 적었으면 겹치지 않음)', async (t) => {
  const at = new Date(Date.now() - 1000).toISOString();
  const said = { id: 'h-u1', type: 'me', text: '써 줘', at, history: true, turnRef: 'u1' };
  const did = { id: 'h-a1', type: 'ai', text: '', at, history: true, turnRef: 'u1', parts: [tool] };
  const cut = { turn: 'u1', text: '', at: Date.now(), stopped: true };
  const rows = sessions.withCuts([said, did], [cut]);
  assert.deepEqual(rows.map((e) => [e.type, !!e.stopped, e.text]), [['me', false, '써 줘'], ['ai', false, ''], ['error', true, '작업을 멈췄어요.']]);
  assert.equal(rows.at(-1).parts, undefined);
  assert.equal(sessions.withCuts([said, { ...did, text: '다 썼어요' }], [{ ...cut, text: '다 썼어요' }]).length, 3, '플랫폼이 글은 남겼어도 멈춤은 적지 못함');
  const own = { id: 'h-s', type: 'error', stopped: true, text: '작업을 멈췄어요.', at, history: true, turnRef: 'u1' };
  assert.equal(sessions.withCuts([said, did, own], [cut]).length, 3, '이미 적힌 멈춤');
  assert.equal(sessions.withCuts([said, did], [{ turn: 'u1', text: '', at: Date.now() }]).length, 2, '멈춘 것이 아니면 그대로');

  const dir = join(home, `t${++seq}`);
  const a = open(t, { ai: 'claude', run: writing('0b7c1f7e-0000-4000-8000-000000000001', [{ id: 'u1', parts: [tool] }]), dir });
  const key = await a.orch.solo.create('claude', a.work);
  (async () => a.orch.solo.chat(await a.orch.solo.prepare(key), '써 줘'))().catch(() => {});
  await until(() => a.orch.live.parts(key)?.length, 4000);
  await a.orch.stopForQuit(2000);
  await until(() => a.store.get(key)?.cuts?.length, 4000);
  assert.deepEqual(a.store.get(key).cuts.map(({ text: x, stopped }) => [x, stopped]), [['', true]]);
});

test('Claude 지난 대화를 나눠 읽어도 멈춘 줄은 맨 끝에 하나만', async () => {
  const from = Date.now() - 100_000, when = (i) => new Date(from + i * 1000).toISOString();
  const messages = Array.from({ length: 20 }, (_, i) => [
    { type: 'user', uuid: `u${i}`, timestamp: when(i * 2), message: { role: 'user', content: `말 ${i}` } },
    { type: 'assistant', uuid: `a${i}`, timestamp: when(i * 2 + 1), message: { id: `m${i}`, role: 'assistant', content: [{ type: 'text', text: `답 ${i}` }] } },
  ]).flat();
  const source = new sessions.SessionSource({ api: { claudeMessages: async () => messages } });
  const opts = { cuts: [{ turn: 'u0', text: '', at: Date.now(), stopped: true }] };
  const last = await source.page('claude', 's1', opts), first = await source.page('claude', 's1', { ...opts, cursor: last.cursor });
  assert.ok(first.entries.length > 1);
  assert.deepEqual([first, last].map((x) => x.entries.filter((e) => e.stopped).length), [0, 1]);
  assert.equal(last.entries.at(-1).stopped, true);
});

test('멈춘 것이 넘치면 글 없는 표시부터 빼고, 방금 멈춘 것은 늘 남음', () => {
  const add = (list, x) => sessions.addCut(list, x), of = (list) => list.map((x) => x.turn).join('');
  const text = ['a', 'b', 'c'].map((turn) => ({ turn, text: '글' })), mark = (turn) => ({ turn, text: '' });
  assert.equal(of(add(text, mark('d'))), 'bcd'); // 글만 셋이면 가장 오래된 글
  assert.equal(of(add([text[0], mark('m'), text[1]], text[2])), 'abc');
  assert.equal(of(add([text[0], mark('m'), text[1]], mark('n'))), 'abn');
  assert.equal(of(add(undefined, mark('a'))), 'a');
});
