// 앱을 끄며 멈춘 백그라운드 작업이 다시 켠 뒤에도 "‘…’ 멈춤" 한 줄로 남는지(S2A-32). 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SessionSource, withCuts, withStops } from '../electron/soloSessions.mjs';
import { startLoop, tick } from './support/loopHarness.mjs';

const live = (name, opts, fn) => test(name, async () => { const s = startLoop(opts); try { await fn(s); } finally { s.done(); } });
const task = (id, title, extra = {}) => ({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: `tool-${id}`, description: title, task_type: 'local_bash', is_backgrounded: true, ...extra });
const running = (q, rows) => { for (const x of rows) q.emit(x); q.emit({ type: 'system', subtype: 'background_tasks_changed', tasks: rows.map((x) => ({ task_id: x.task_id, task_type: x.task_type, description: x.description })) }); };
const ended = (id) => ({ type: 'system', subtype: 'task_notification', task_id: id, tool_use_id: `tool-${id}`, status: 'completed', summary: '끝남' });
const stops = (rows) => rows.filter((e) => e.type === 'error').map((e) => [e.text, e.stopped]);

live('홈 작업·채널: 끄면 돌던 백그라운드 작업마다 멈춤 한 줄, 끝난 것과 되풀이는 남기지 않음', { crons: [], desk: true }, async ({ orch, talk, made, store, disk, openDesk }) => {
  const key = await talk();
  await openDesk();
  await orch.chat(1, '띄워 줘');
  for (const q of made) { running(q, [task('b1', 'Sleep 300'), task('b2', '빨리 끝남'), task('b3', '가 담당', { task_type: 'local_agent' })]); q.emit(ended('b2')); }
  await tick(60);
  await orch.stopForQuit(500);
  const want = [['‘Sleep 300’ 멈춤', true], ['‘가 담당’ 멈춤', true]];
  assert.deepEqual(stops(disk.logs.readLog(1)), want, '채널의 기록은 이 Mac 에 남아 다시 켜도 그대로');
  assert.deepEqual(stops(orch.solo.log(key)), want, '끄기를 그만뒀을 때도 보임');
  assert.deepEqual(store.get(key).stops.map((x) => x.title), ['Sleep 300', '가 담당']);
  await orch.stopForQuit(500);
  assert.equal(stops(disk.logs.readLog(1)).length, 2, '두 번 남기지 않음');
});

live('Codex 의 백그라운드 명령: 끄면서 실제로 끝내고, 끝낸 것만 멈춤이라고 함', { crons: [] }, async ({ orch, logs }) => {
  const cleaned = [];
  for (const n of [1, 2, 3]) orch.useSession(n, 'codex', `th-${n}`);
  // 화면의 작업판이 아니라 실제로 띄운 대화가 기준: th-2 는 끝내지 못함, th-9 는 어느 대화의 것인지 모르지만 끝냄
  orch.codexApi = { ...orch.codexApi, running: () => ['th-1', 'th-2', 'th-9'], clean: async (id) => { cleaned.push(id); return { ended: id === 'th-1' ? [{ id: 'th-1.7', kind: 'shell', title: 'npm run running' }] : [], all: id !== 'th-2' }; } };
  await orch.stopForQuit(500);
  assert.deepEqual(cleaned, ['th-1', 'th-2', 'th-9']);
  assert.deepEqual(logs.map(([scope, e]) => [scope, e.text]), [[1, '‘npm run running’ 멈춤']]);
});

live('Codex 의 차례가 도는 중에 끄면: 그 차례가 돌리던 명령은 줄을 따로 남기지 않고, 앞 차례가 띄워 둔 것만 띄운 작업에 남김', { crons: [] }, async ({ orch, logs }) => {
  orch.useSession(1, 'codex', 'th-1');
  const row = (n, turn, scope) => ({ id: `th-1.${n}`, kind: 'shell', title: `일 ${n}`, turn, scope: orch.codexBy(scope) });
  orch.codexApi = { ...orch.codexApi, running: () => ['th-1'], turns: () => ['th-1:u2'] };
  orch.codexApi.clean = ((once) => async () => (once ? (once = false, { ended: [row(1, 'th-1:u1', 1), row(2, 'th-1:u2', 1), row(3, 'th-1:u0', 2)], all: true }) : { ended: [], all: true }))(true);
  await orch.stopForQuit(500);
  assert.deepEqual(logs.map(([scope, e]) => [scope, e.text]), [[1, '‘일 1’ 멈춤'], [2, '‘일 3’ 멈춤']]);
});

live('껐다 켠 홈 작업: 지난 대화의 그 자리에 한 줄이 있고, 다시 말을 걸어도 그 자리 그대로', { crons: [] }, async ({ orch, talk, made, store }) => {
  const key = await talk();
  running(made[0], [task('b1', 'Sleep 300')]);
  await tick(60);
  const at = Date.now();
  await orch.stopForQuit(500);
  const row = (ms, type, text, uuid) => ({ type, uuid, timestamp: new Date(ms).toISOString(), message: { role: type, content: [{ type: 'text', text }] } });
  const before = [row(at - 5000, 'user', '띄워 줘', 'u1'), row(at - 4000, 'assistant', '띄웠어요', 'a1')];
  const after = [row(at + 60e3, 'user', '이어서', 'u2'), row(at + 61e3, 'assistant', '네', 'a2')];
  let messages = before;
  orch.solo.source.api.claudeMessages = async () => messages;
  orch.solo.cuts.clear(); // 다시 켬: 이번 실행에서 주고받은 것이 없음
  assert.deepEqual((await orch.solo.history(key)).entries.map((e) => e.text), ['띄워 줘', '띄웠어요', '‘Sleep 300’ 멈춤']);
  messages = [...before, ...after];
  assert.deepEqual((await orch.solo.history(key)).entries.map((e) => e.text), ['띄워 줘', '띄웠어요', '‘Sleep 300’ 멈춤', '이어서', '네']);
  assert.ok(store.get(key).stops.length);
});

test('쪽이 나뉜 지난 대화: 어느 쪽 끊김에 걸려도 한 번만, 제자리에 보임', async () => {
  const T = Date.parse('2026-12-25T00:00:00Z');
  const list = [{ title: 'Sleep 300', at: T + 29.5 * 60e3 }];
  const claude = Array.from({ length: 60 }, (_, i) => ({ type: i % 2 ? 'assistant' : 'user', uuid: `m${i}`, timestamp: new Date(T + i * 60e3).toISOString(), message: { content: [{ type: 'text', text: `말${i}` }] } }));
  const turn = (i) => ({ id: `t${i}`, startedAt: (T + i * 60e3) / 1000, status: 'completed', items: [{ type: 'userMessage', id: `u${i}`, content: [{ type: 'text', text: `말${i}` }] }] });
  for (const cutAfter of [29, 28, 30]) {
    const pages = { null: { turns: Array.from({ length: 59 - cutAfter }, (_, i) => turn(cutAfter + 1 + i)), cursor: 'p2' }, p2: { turns: Array.from({ length: cutAfter + 1 }, (_, i) => turn(i)), cursor: null } };
    const source = new SessionSource({ api: { claudeMessages: async () => claude, codexTurns: async (_, { cursor }) => pages[cursor] } });
    for (const ai of ['claude', 'codex']) {
      let rows = [], cursor = null;
      do { const page = await source.page(ai, `${ai}-1`, { cursor, stops: list }); rows = [...page.entries, ...rows]; cursor = page.cursor; } while (cursor);
      const at = rows.findIndex((e) => e.type === 'error');
      assert.deepEqual([rows[at - 1].text, rows[at].text, rows[at + 1].text, rows.filter((e) => e.type === 'error').length], ['말29', '‘Sleep 300’ 멈춤', '말30', 1], `${ai} ${cutAfter}`);
    }
  }
});

test('한 작업의 앞쪽을 더 읽는 사이 다른 작업을 열어도 멈춤 줄은 한 번만. 경계를 모르는 쪽에는 넣지 않음', async () => {
  const T = Date.parse('2026-12-25T00:00:00Z');
  const turn = (i) => ({ id: `t${i}`, startedAt: (T + i * 60e3) / 1000, status: 'completed', items: [{ type: 'userMessage', id: `u${i}`, content: [{ type: 'text', text: `말${i}` }] }] });
  const pages = { null: { turns: [turn(10), turn(11)], cursor: 'p2' }, p2: { turns: [turn(1), turn(2)], cursor: null } };
  const make = () => new SessionSource({ api: { codexTurns: async (_, { cursor }) => pages[cursor] } });
  const stops = [{ title: 'Sleep 300', at: T + 11.5 * 60e3 }, { title: '앞의 일', at: T + 2.5 * 60e3 }];
  const texts = (page) => page.entries.map((e) => e.text);
  const source = make();
  assert.deepEqual(texts(await source.page('codex', 'A', { stops })), ['말10', '말11', '‘Sleep 300’ 멈춤']);
  await source.page('codex', 'B', {});
  await source.page('codex', 'A', { stops }); // 폰이 같은 작업을 또 엶
  assert.deepEqual(texts(await source.page('codex', 'A', { cursor: 'p2', stops })), ['말1', '말2', '‘앞의 일’ 멈춤']);
  assert.deepEqual(texts(await make().page('codex', 'A', { cursor: 'p2', stops })), ['말1', '말2'], '앱을 다시 켠 뒤 남아 있던 화면이 앞쪽만 읽음');
});

test('이름이 같은 작업 둘이 함께 멈추면 줄도 둘(번호가 달라 폰에서 합쳐지지 않음), 다시 읽어도 같은 번호', () => {
  const at = Date.parse('2026-12-25T00:10:00Z'), rows = [{ id: 'a', type: 'me', text: '말', at: '2026-12-25T00:00:00Z' }];
  const long = '아주 긴 이름 '.repeat(40);
  const read = () => withStops(rows, [{ title: 'Sleep 300', at }, { title: 'Sleep 300', at }, { title: long, at }, { title: long, at }]).slice(1).map((e) => e.id);
  assert.equal(new Set(read()).size, 4);
  assert.deepEqual(read(), read());
});

test('멈춤 줄: 기록보다 앞선 것은 넣지 않고, Claude 가 그 멈춤을 이미 이어 답했으면 겹쳐 말하지 않음', () => {
  const rows = [{ id: 'a', type: 'me', text: '말', at: '2026-12-25T00:10:00Z' }, { id: 'b', type: 'ai', text: '봤어요', auto: true, autoTask: '나 담당', autoState: 'stopped', at: '2026-12-25T00:20:00Z' }];
  const at = (m) => Date.parse(`2026-12-25T00:${m}:00Z`);
  assert.deepEqual(withStops(rows, [{ title: '앞의 일', at: at('05') }, { title: '나 담당', at: at('15') }]), rows);
  assert.deepEqual(withStops(rows, [{ title: '나 담당', at: at('25') }]).at(-1).text, '‘나 담당’ 멈춤', '그 뒤에 또 멈춘 것은 다른 일');
  assert.equal(withStops(rows, undefined), rows);
});

test('답하던 차례와 백그라운드 작업이 함께 멈추면, 쓰다 만 글은 그 차례에 남고 작업의 줄은 그 뒤에 따로', () => {
  const T = Date.parse('2026-12-25T00:10:00Z');
  const rows = [{ id: 'a', type: 'me', text: '써 줘', at: '2026-12-25T00:00:00Z', turnRef: 'u1' }];
  const cuts = [{ turn: 'u1', text: '쓰던 글', at: T, stopped: true }], stops = [{ title: 'Sleep 300', at: T + 5 }];
  for (const out of [withCuts(withStops(rows, stops), cuts), withStops(withCuts(rows, cuts), stops)]) {
    assert.deepEqual(out.map((e) => [e.text, e.parts?.map((p) => p.text)]), [['써 줘', undefined], [out[1].text, ['쓰던 글']], ['‘Sleep 300’ 멈춤', undefined]]);
  }
});

test('내보내기에도 멈춤 줄이 있고, 되감으면 없앤 차례 뒤의 것은 함께 지움', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /withStops\(withCuts\(platform\.filter\([^\n]+, cuts, \{ ai \}\), stops\)/);
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(orch, /stops: keep\('stops'\)/);
});
