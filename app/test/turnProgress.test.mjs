// 답을 조용히 보이는 계산(lib/turnProgress.js): 쓴 글은 그대로·글 사이의 일 한 줄·펼친 목록·할 일 카드와 보조 에이전트 잇기·맨 아래 한 줄
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_ROWS, cardItems, cardRows, didSummary, flowTurn, joinAuto, keepBlocks, keepCard, keepRows, liveCarry, nowDoing, nowList, nowSteps, nowTail, freshParts, sawParts, progressCard, rowIdOf, stepRows, stepsLine, waitingParts } from '../src/lib/turnProgress.js';
import { lineCells } from '../src/lib/aiParts.js';
import { foldOf } from '../src/lib/steerOrder.js';
import { statusPieces, statusView, troubleLine } from '../src/lib/aiTasks.js';
import { setLocale } from '../core/i18n/index.mjs';

setLocale('ko');
const inEn = (fn) => { setLocale('en'); try { return fn(); } finally { setLocale('ko'); } };
let seq = 0;
const tool = (group, target = '', extra = {}) => ({ id: `t${++seq}`, kind: 'tool', tool: group, label: group, group, target, status: 'done', sub: false, ...extra });
const say = (text, extra = {}) => ({ id: `x${++seq}`, kind: 'text', text, ...extra });
const diff = (file, extra = {}) => ({ id: `d${++seq}`, kind: 'diff', file, path: `/w/${file}`, added: 1, removed: 0, status: 'done', sub: false, ...extra });
const todo = (...items) => ({ id: 'todo', kind: 'todo', items: items.map(([text, status, more]) => ({ text, status, ...more })) });
const row = (id, extra = {}) => ({ id, kind: 'agent', title: id, state: 'running', startedAt: 1000, lastAt: 1000, steps: [], ...extra });

// 흐름을 읽기 좋게: 글 조각은 글, 일 묶음은 그 줄의 이름
const flow = (list, o) => flowTurn(list, o).map((b) => (b.kind === 'show' ? b.parts.map((p) => p.text ?? p.id) : b.label));

test('답의 흐름: AI 가 쓴 글은 도는 중에도 끝난 뒤에도 모두 그대로, 글 사이에 한 일만 한 줄', () => {
  const list = [say('볼게요'), tool('read', 'a.md'), tool('read', 'b.md'), tool('command', 'npm test'), say('둘이 맞는지 보고 있어요.'), tool('command', 'x', { status: 'running' })];
  assert.deepEqual(flow(list, { live: true }), [['볼게요'], '파일 2개 읽음, 명령 1개 실행', ['둘이 맞는지 보고 있어요.']], '도는 일뿐인 묶음은 아직 줄이 없음');
  assert.deepEqual(inEn(() => flow(list, { live: true })[1]), 'Read 2 files, ran 1 command');
  const done = flow(list.map((p) => (p.status === 'running' ? { ...p, status: 'done' } : p)));
  assert.deepEqual(done.slice(0, 3), flow(list, { live: true }), '끝난 뒤에도 앞의 모양이 그대로');
  assert.equal(done.length, 4);
});

test('답의 흐름: 생각·잘 끝난 훅·참고 알림은 숨기고, 경고·오류 알림·기다리는 승인·질문은 그 자리에', () => {
  const think = { id: 'k', kind: 'thinking', text: '흠', done: true, ms: 4000 };
  const hook = tool('hook', 'fmt');
  const info = { id: 'i', kind: 'notice', tone: 'info', text: '대화를 줄였어요' };
  const warn = { id: 'w', kind: 'notice', tone: 'warn', text: '한도' };
  const wait = { id: 'a', kind: 'approval', state: 'pending' };
  const ask = { id: 'q', kind: 'question', state: 'asking' };
  const read = tool('read', 'a.md');
  assert.deepEqual(flow([think, say('가'), think, hook, info, say('나'), warn, read, wait, ask]), [['가', '나', '한도'], 'a.md 읽음', ['a', 'q']]);
  assert.deepEqual(flow([think, info]), [['대화를 줄였어요']], '알림뿐인 차례는 알림을 보임');
  assert.deepEqual(flow([think, info], { live: true }), []);
  assert.deepEqual([flow([]), flow(null), flow([say('  ')])], [[], [], []]);
});

test('하는 중 줄이 맡는 일(now): 마지막 말 뒤의 묶음만 흐름에서 빼고, 눌러 보면 그 일(없으면 바로 앞의 일)', () => {
  const a = tool('read', 'a.md');
  const b = tool('command', 'npm test', { status: 'running' });
  const c = tool('command', 'ls');
  const list = [say('볼게요'), a, say('시험해요'), c, b];
  assert.deepEqual(flow(list, { live: true, now: true }).map((x) => x.length), [1, flow([a])[0].length, 1]);
  assert.deepEqual(nowSteps(list).map((p) => p.id), [c.id, b.id]);
  assert.deepEqual(nowSteps([say('볼게요'), a, say('다음은')]).map((p) => p.id), [a.id], '마지막 말 뒤에 아직 없으면 바로 앞에 한 것');
  assert.deepEqual(nowSteps([say('안녕'), { id: 'k', kind: 'thinking', text: '흠', done: true }]), []);
});

test('접은 한 줄: 일이 하나면 목록 없이 그 일의 이름(only), 여럿이면 셈', () => {
  const one = stepsLine([tool('read', 'src/a.md')]);
  assert.deepEqual([one.label, one.only.kind, one.only.parts.length], ['a.md 읽음', 'parts', 1]);
  assert.equal(stepsLine([tool('command', 'npm test')]).label, 'npm test');
  assert.equal(stepsLine([tool('mcp', 'kubectl')]).label, 'kubectl 사용함');
  const d = stepsLine([diff('cart.js', { added: 6, removed: 2 })]);
  assert.deepEqual([d.label, d.added, d.removed, d.only.kind], ['cart.js 고침', 6, 2, 'file']);
  const many = stepsLine([tool('read'), tool('command', 'ls')]);
  assert.deepEqual([many.label, many.only], ['파일 1개 읽음, 명령 1개 실행', null]);
  assert.equal(stepsLine([tool('command', 'x', { status: 'running' })], { live: true }), null, '아직 도는 일뿐');
  assert.equal(stepsLine([{ id: 'k', kind: 'thinking', text: '흠', done: true }]), null);
});

test('끝난 차례의 할 일은 마지막 줄에, 도는 중에는 카드가 맡아 흐름에 없음', () => {
  const list = [todo(['하나', 'done']), say('했어요'), tool('read', 'a'), say('끝')];
  assert.deepEqual(flow(list, { live: true }).length, 3);
  const last = flowTurn(list)[1];
  assert.deepEqual([last.kind, last.parts.map((p) => p.kind), last.only], ['steps', ['tool', 'todo'], null]);
});

test('keepBlocks: 글이 이어 와도 바뀌지 않은 덩어리는 같은 객체(다시 그리지 않게)', () => {
  const keep = new Map();
  const list = [say('볼게요'), tool('read', 'a'), tool('read', 'b'), say('하는 중')];
  const one = keepBlocks(flowTurn(list, { live: true }), keep);
  const two = keepBlocks(flowTurn([...list.slice(0, 3), { ...list[3], text: '하는 중이에요' }], { live: true }), keep);
  assert.equal(two[0], one[0]);
  assert.equal(two[1], one[1]);
  assert.notEqual(two[2], one[2]);
  const three = keepBlocks(flowTurn([list[0], list[1], { ...list[2], status: 'error' }, list[3]], { live: true }), keep);
  assert.equal(three[0], two[0]);
  assert.notEqual(three[1], two[1]);
  assert.equal(keep.size, 3);
});

test('지난 일의 셈: 보조 에이전트 안에서 한 일은 세지 않고, 끝내 실패한 것만 꼬리에', () => {
  const agent = tool('agent', '로그 조사');
  const inner = tool('read', 'z', { parent: agent.id, sub: true });
  assert.equal(didSummary([agent, inner, tool('read', 'a')]), '보조 에이전트 1개가 일함, 파일 1개 읽음');
  assert.equal(didSummary([tool('command', 'npm test', { status: 'error' }), tool('command', 'npm test')]), '명령 2개 실행', '다시 해서 통과한 실패는 말하지 않음');
  assert.equal(didSummary([tool('command', 'npm test', { status: 'error' }), tool('command', 'ls')]), '명령 2개 실행, 1개 실패');
  assert.equal(didSummary([diff('a.js'), diff('a.js'), diff('b.js')]), '파일 2개 고침');
  assert.equal(didSummary([tool('read'), tool('agent', 'x', { task: { id: 'b', state: 'running' } })]), '파일 1개 읽음', '맡기는 호출이 끝났어도 아직 도는 보조 에이전트');
});

test('펼친 목록: 한 일마다 한 줄(차례대로), 생각은 넣지 않고 명령은 설명이 이름', () => {
  const rows = stepRows([tool('read', 'a'), tool('command', '결제 회귀 시험 돌리기'), { id: 'k', kind: 'thinking', text: '흠', done: true, ms: 2000 }, diff('배포-체크리스트.md'), tool('web', '환율')]);
  assert.deepEqual(rows.map((r) => [r.name, r.kind, r.parts.length]), [['a', 'parts', 1], ['결제 회귀 시험 돌리기', 'parts', 1], ['배포-체크리스트.md', 'file', 1], ['환율', 'parts', 1]]);
  assert.equal(rows[2].part.file, '배포-체크리스트.md');
});

test('펼친 목록: 보조 에이전트는 제 줄(걸린 시간), 실패했다가 다시 해서 통과한 일은 그 까닭', () => {
  const agent = tool('agent', '결제 회귀 시험', { task: { id: 'k1', state: 'completed' }, startedAt: 1000, endedAt: 193000 });
  const bad = tool('command', 'sum', { status: 'error' });
  const rows = stepRows([agent, bad, tool('command', 'sum'), tool('command', 'zzz', { status: 'error' })]);
  assert.deepEqual(rows.map((r) => [r.kind, r.name, r.end, !!r.failed]), [
    ['agent', '결제 회귀 시험', '3분 12초', false], ['parts', 'sum', '다시 해서 통과', true], ['parts', 'sum', '', false], ['parts', 'zzz', '', true],
  ]);
  const board = new Map([['k1', row('k1', { state: 'failed', startedAt: 1000, endedAt: 6000, error: '한도' })]]);
  const live = stepRows([agent], { boardById: board })[0];
  assert.deepEqual([live.failed, live.end, live.state], [true, '5초', 'failed']);
});

test('펼친 목록: 도는 일은 하는 중으로, 끝난 뒤에는 할 일도 한 줄로', () => {
  const rows = stepRows([tool('command', 'a', { status: 'running' })]);
  assert.equal(rows[0].running, true);
  const list = [todo(['하나', 'done'], ['둘', 'pending']), tool('read', 'a')];
  assert.equal(stepRows(list).some((r) => r.kind === 'todo'), false);
  const last = stepRows(list, { withTodo: true }).at(-1);
  assert.deepEqual([last.kind, last.name, last.end], ['todo', '할 일', '1/2']);
});

test('할 일 카드: 맡은 이를 알면 그 항목, 하는 중이 하나뿐이면 그 아래, 아니면 카드 아래', () => {
  const board = [row('조사', { fg: true, agent: 'explorer', lastTool: '파일 읽기' }), row('시험')];
  const one = progressCard([todo(['가', 'done'], ['나', 'running'], ['다', 'pending'])], { board });
  assert.deepEqual([one.done, one.total], [1, 3]);
  assert.deepEqual(one.items.map((x) => x.rows.length), [0, 2, 0]);
  assert.equal(one.rows.length, 0);
  assert.deepEqual(one.stoppable, ['조사', '시험']);
  const owned = progressCard([todo(['가', 'running', { owner: 'explorer' }], ['나', 'running', { owner: '시험' }])], { board });
  assert.deepEqual(owned.items.map((x) => x.rows.map((r) => r.id)), [['조사'], ['시험']]);
  const many = progressCard([todo(['가', 'running'], ['나', 'running'])], { board });
  assert.deepEqual([many.items.every((x) => !x.rows.length), many.rows.length], [true, 2]);
});

test('할 일 카드: 할 일을 안 주는 플랫폼은 보조 에이전트 줄만, 아무것도 없으면 카드 없음', () => {
  assert.equal(progressCard([], { board: [] }), null);
  // 보조 에이전트가 앞에서 돌리는 명령은 따로 한 줄이 되지 않음(멈춰도). 뒤로 보낸 명령은 그 아래에 보임
  const shell = { id: 'sh', kind: 'shell', title: 'Sleep 50 seconds', parent: 'ag', state: 'running', startedAt: 1, steps: [] };
  const agent = { id: 'ag', kind: 'agent', title: '가 담당', fg: true, state: 'running', startedAt: 1, steps: [], lastTool: '명령 실행' };
  const rowsOf = (board) => { const c = progressCard([], { board }); return [...c.rows, ...c.bg, ...c.trouble].map((r) => [r.title, r.note]); };
  assert.deepEqual(rowsOf([agent, { ...shell, fg: true }]), [['가 담당', '명령 실행']]);
  assert.deepEqual(rowsOf([{ ...agent, state: 'stopped', endedAt: 5, result: '가 담당' }, { ...shell, fg: true, state: 'stopped', endedAt: 5 }]), [['가 담당', '']]);
  assert.deepEqual(rowsOf([agent, shell]).map((r) => r[0]), ['가 담당', 'Sleep 50 seconds']);
  assert.equal(progressCard([tool('read')], {}), null);
  const p = tool('agent', '자료 찾기', { status: 'running', thread: 'th1', startedAt: 500 });
  const c = progressCard([p], {});
  assert.deepEqual([c.total, c.rows.length, c.title], [0, 1, '보조 에이전트']);
  assert.deepEqual([c.rows[0].title, c.rows[0].stop, c.rows[0].ref.thread], ['자료 찾기', '', 'th1'], '멈추는 길이 없으면 멈추기를 보이지 않음');
  assert.equal(progressCard([], { board: [row('s', { kind: 'shell' })] }).title, '백그라운드 작업');
});

test('할 일 카드: 대화 조각과 작업판의 같은 일은 한 줄(둘 다 있으면 작업판), 끝난 것은 뺌', () => {
  const p = tool('agent', '자료 찾기', { status: 'running', task: { id: 'k', state: 'running' } });
  const c = progressCard([p, tool('agent', '끝난 것'), tool('agent', '도구 번호로', { id: 'tu1', status: 'running' })], { board: [row('k'), row('z', { toolUseId: 'tu1' })] });
  assert.deepEqual(c.rows.map((r) => r.id), ['k', 'z']);
  // 백그라운드로 띄운 보조 에이전트는 도구 호출이 바로 끝나요: 판을 아직 못 받았어도 도는 것
  const bg = tool('agent', '뒤에서', { status: 'done', task: { id: 'b', state: 'running' } });
  assert.equal(progressCard([bg], {}).rows.length, 1);
  assert.equal(progressCard([bg], { board: [], boardKnown: true }), null, '앱을 다시 켠 뒤: 판을 아는데 없으면 끝난 것');
});

test('할 일 카드: 실패한 일은 까닭과 함께, 내 마지막 말보다 앞이거나 닫은 것은 뺌', () => {
  const board = [row('a'), row('f', { state: 'failed', endedAt: 9000, error: '권한이 없어요' }), row('old', { state: 'failed', endedAt: 100, error: 'x' }), row('shut', { state: 'stopped', endedAt: 9000 })];
  const c = progressCard([], { board, since: 5000, dismissed: new Set(['shut']) });
  assert.deepEqual(c.trouble.map((x) => [x.id, x.note]), [['f', '권한이 없어요']]);
  assert.equal(troubleLine(c.trouble), '1개가 실패했어요');
  assert.equal(inEn(() => troubleLine([{ state: 'failed' }, { state: 'failed' }, { state: 'stopped' }])), '2 failed, 1 stopped');
  assert.equal(troubleLine([]), '');
});

test('보조 에이전트 20개: 5줄 + 나머지 수, 사람을 기다리는 줄이 먼저', () => {
  const board = Array.from({ length: 20 }, (_, i) => row(`a${i}`, { startedAt: i, ...(i === 19 ? { state: 'waiting' } : {}) }));
  const c = progressCard([todo(['나', 'running'])], { board });
  const v = cardRows(c.items[0].rows, false);
  assert.equal(CARD_ROWS, 5);
  assert.deepEqual([v.rows.length, v.more, v.rows[0].id], [5, 15, 'a19']);
  assert.deepEqual(cardRows(c.items[0].rows, true).more, 0);
  assert.equal(cardRows(c.items[0].rows.slice(0, 6), false).more, 0, '하나를 숨기려고 줄을 하나 쓰지 않음');
});

test('맨 아래 한 줄: 하는 중인 할 일의 하는 말이 먼저, 생각·승인 기다림·끝난 할 일은 그대로', () => {
  assert.equal(nowDoing([todo(['견주기', 'running', { doing: '장바구니 합계를 견주는 중' }])], '명령을 실행하는 중'), '장바구니 합계를 견주는 중');
  assert.equal(nowDoing([todo(['견주기', 'running'])], '명령을 실행하는 중'), '명령을 실행하는 중', '하는 말을 안 주는 플랫폼');
  assert.equal(nowDoing([todo(['견주기', 'done', { doing: 'x' }])], '생각하는 중'), '생각하는 중');
  assert.equal(nowDoing([todo(['가', 'running', { doing: '가 하는 중' }]), { id: 'a', kind: 'approval', state: 'pending' }], ''), '', '내 답을 기다리는 동안은 그 말이 먼저');
});

const said = (id, text, parts, extra = {}) => ({ id, type: 'ai', at: '2026-12-23T00:00:10.000Z', took: 4000, text, parts, ...extra });
const bg = { id: 'toolu_1', kind: 'tool', group: 'agent', tool: 'Agent', label: '보조 AI', target: '결제 회귀 시험', status: 'done', task: { id: 'a1', state: 'running' } };

test('joinAuto: 짧은 중간 안내 뒤에 스스로 이어 답한 차례는 한 답으로, 안내와 앞 일은 접은 줄 안으로', () => {
  const me = { id: 'm', type: 'me', at: '2026-12-23T00:00:06.000Z', text: '나눠서 확인해 줘' };
  const a = said('a', '세 작업을 백그라운드에서 돌리고 있어요.', [{ id: 'th', kind: 'thinking', text: '생각', done: true }, bg]);
  const b = said('b', '세 가지를 모두 확인했어요.', [{ id: 'th', kind: 'thinking', text: '정리', done: true }, { id: 'toolu_2', kind: 'tool', group: 'read', status: 'done' }], { at: '2026-12-23T00:06:30.000Z', auto: true });
  const rows = joinAuto([me, a, b]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].id, 'b', '되돌리기·공유는 마지막 줄의 번호로 이어져요');
  assert.equal(rows[1].auto, false);
  assert.equal(rows[1].took, 8000, '두 차례의 일한 시간(4초 + 4초): 기다리며 쉰 6분은 세지 않음');
  assert.deepEqual(rows[1].parts.map((p) => p.id), ['a/th', 'toolu_1', 'a/said', 'th', 'toolu_2'], '겹치는 번호만 바꾸고 보조 에이전트 번호는 그대로');
  assert.equal(new Set(rows[1].parts.map((p) => p.id)).size, 5);
  assert.equal(foldOf(rows[1]), foldOf(a), '안내의 일을 펼쳐 두었으면 이어 답한 뒤에도 펼친 채');
  assert.equal(joinAuto([me, a, b])[1], rows[1], '기록이 다시 와도 같은 객체라 다시 그리지 않음');
  assert.equal(rowIdOf(rows, 'a'), 'b', '앞 줄을 찾아가면 합친 줄로');
  assert.equal(rowIdOf(rows, 'zz'), 'zz');
  // 이어진 안내가 또 있으면 모두 하나로
  const c = said('c', '둘이 끝났어요. 하나를 기다려요.', [], { auto: true });
  assert.deepEqual(joinAuto([me, a, c, b])[1].joined, ['a', 'c']);
});

test('joinAuto: 긴 답·목록이 든 답·되돌리기가 있는 답·백그라운드 일이 없는 답은 접지 않음', () => {
  const b = said('b', '끝났어요.', [], { auto: true });
  for (const [why, a] of [
    ['긴 답', said('a', '가'.repeat(201), [bg])],
    ['목록', said('a', '찾은 것:\n- 하나\n- 둘', [bg])],
    ['문단 둘', said('a', '결과예요.\n\n나머지는 돌고 있어요.', [bg])],
    ['되돌리기', said('a', '돌리고 있어요.', [bg], { undo: { files: ['a'] } })],
    ['바뀐 파일', said('a', '돌리고 있어요.', [bg], { changed: [{ id: 'scan:1' }] })],
    ['맡긴 일 없음', said('a', '돌리고 있어요.', [])],
    ['되감긴 답', said('a', '돌리고 있어요.', [bg], { rewound: true })],
  ]) assert.equal(joinAuto([a, b]).length, 2, why);
  assert.equal(joinAuto([said('a', '돌리고 있어요.', [bg]), said('b', '끝', [], {})]).length, 2, '내 요청의 답은 합치지 않음');
  assert.equal(joinAuto([said('a', '돌리고 있어요.', [bg]), { id: 'm', type: 'me' }, b]).length, 3, '사이에 내 말이 있으면 따로');
});

test('liveCarry: 이어 답하는 중이면 앞 안내를 도는 답의 접은 줄로', () => {
  const a = said('a', '돌리고 있어요.', [bg]);
  assert.equal(liveCarry([{ id: 'm', type: 'me' }, a], true), a);
  assert.equal(liveCarry([{ id: 'm', type: 'me' }, a], false), null, '이어 답하는 차례가 아니면(다른 곳에서 보낸 말로 도는 차례) 앞 답은 그대로');
  assert.equal(liveCarry([{ id: 'm', type: 'me' }, a]), null, '이어 답하는지 모르면 숨기지 않음(옛 Mac)');
  assert.equal(liveCarry([a, { id: 'm', type: 'me' }], true), null);
  assert.equal(liveCarry([], true), null);
});

test('joinAuto·liveCarry: 보조 에이전트를 기다린 답만 합치고, 개발 서버만 도는 짧은 진짜 답과 맡긴 뒤 더 일한 답은 그대로 보임', () => {
  const server = { id: 'b1', kind: 'tool', group: 'command', target: 'npm run dev', status: 'done', task: { id: 'sh1', state: 'running' } };
  const over = { ...bg, task: { id: 'a1', state: 'done', endedAt: Date.parse('2026-12-23T00:00:05.000Z') } };
  const later = { ...bg, task: { id: 'a1', state: 'done', endedAt: Date.parse('2026-12-23T00:06:00.000Z') } };
  const next = said('b', '끝났어요.', [], { auto: true, at: '2026-12-23T03:12:20.000Z' });
  for (const [why, a] of [
    ['개발 서버', said('a', '개발 서버를 띄웠어요. http://localhost:3000 에서 보세요.', [server])],
    ['맡긴 뒤 더 일함', said('a', '합계가 두 군데 달라요.', [bg, tool('read', 'a.md')])],
    ['보조 에이전트가 답보다 먼저 끝남', said('a', '확인했어요. 맞아요.', [over])],
  ]) {
    assert.equal(joinAuto([a, next]).length, 2, why);
    assert.equal(liveCarry([a], true), null, why);
  }
  const rows = joinAuto([said('a', '돌리고 있어요.', [later]), next]);
  assert.deepEqual([rows.length, rows[0].took], [1, 8000], '답한 뒤에 끝난 보조 에이전트는 기다린 것, 쉰 3시간은 세지 않음');
});

test('할 일 카드: 보조 에이전트를 기다리며 쉬는 동안과 이어 답하는 첫머리에도 남은 할 일이 이어짐', () => {
  const todo = { id: 'td', kind: 'todo', items: [{ text: '읽기', status: 'done' }, { text: '회귀 시험', status: 'running' }] };
  const a = said('a', '돌리고 있어요.', [todo, bg]);
  const board = [row('결제 회귀 시험', { id: 'a1', toolUseId: 'toolu_1' })];
  const card = (on, auto, parts = []) => progressCard(parts, { board, boardKnown: true, now: 200_000, last: waitingParts([a], { on, auto }) });
  assert.deepEqual([card(false, false).done, card(false, false).total, card(false, false).items[1].rows.length], [1, 2, 1]);
  assert.equal(card(true, true).total, 2);
  assert.equal(card(true, false).total, 0, '새 요청이면 앞 할 일을 이어 보이지 않음');
  assert.equal(card(true, true, [{ ...todo, id: 'td2', items: todo.items.map((x) => ({ ...x, status: 'done' })) }]).done, 2, '새 할 일이 오면 그것');
  assert.equal(waitingParts([a, { id: 'm', type: 'me' }]), null);
});

test('keepRows: 내용이 같은 줄은 지난번 객체, 바뀐 줄만 새 객체', () => {
  const keep = new Map();
  const list = [tool('read', 'a.md'), tool('command', 'npm test', { status: 'running' })];
  const one = keepRows(stepRows(list), keep);
  const two = keepRows(stepRows([list[0], { ...list[1], status: 'done' }]), keep);
  assert.equal(two[0], one[0]);
  assert.notEqual(two[1], one[1]);
});

test('cardItems: 할 일이 많으면 끝난 것은 마지막 하나만 남기고 8줄', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ text: `${i}`, status: i < 10 ? 'done' : i === 10 ? 'running' : 'todo' }));
  const c = cardItems(many);
  assert.deepEqual([c.items[0].text, c.items.length, c.more], ['9', 8, 12]);
  assert.equal(cardItems(many, true).items.length, 20);
  assert.equal(cardItems(many.slice(0, 9)).more, 0);
  assert.deepEqual(cardItems(many.map((x) => ({ ...x, status: 'done' }))).items.at(-1).text, '19');
});

test('상태 줄: 실패가 있으면 그것 먼저', () => {
  const board = [{ id: 'a', kind: 'agent', state: 'done', startedAt: 1, endedAt: 10 }, { id: 'b', kind: 'shell', state: 'failed', startedAt: 1, endedAt: 10 }];
  assert.equal(statusPieces(statusView(board, { now: 20 }), 20).pieces[0], '1개가 실패했어요');
});

test('지금 하는 일(폰의 판): 도는 일과 끝난 일로 나누고, 실패·멈춤은 까닭과 함께 끝난 일의 맨 위', () => {
  const board = [row('도는 일', { toolUseId: 'u1', summary: '비교하는 중' }), row('끝난 일', { state: 'done', endedAt: 193_000, summary: '시험 42개 통과' }), row('깨진 일', { state: 'failed', endedAt: 3000, error: '포트가 이미 쓰이고 있어요' })];
  const parts = [tool('agent', '도는 일', { id: 'u1', status: 'running' }), tool('agent', '판에 없는 일', { status: 'running', startedAt: 2000 }), tool('agent', '판에 없는 끝난 일')];
  const n = nowList(parts, { board, boardKnown: true, now: 200_000 });
  assert.deepEqual(n.live.map((r) => r.title), ['도는 일', '판에 없는 일'], '작업판과 조각에 같이 있는 일은 한 줄');
  assert.equal(n.live[0].stop, '도는 일', '작업판의 줄은 멈출 수 있음');
  assert.deepEqual(n.done.map((r) => r.title), ['깨진 일', '끝난 일', '판에 없는 끝난 일']);
  assert.equal(n.done[1].took, 192_000);
  assert.deepEqual(nowList(parts, { board, boardKnown: true, now: 200_000, dismissed: new Set(['깨진 일']) }).done.map((r) => r.title), ['끝난 일', '판에 없는 끝난 일'], '닫은 줄은 빠짐');
  assert.deepEqual(nowList([], { board: [] }), { live: [], bg: [], done: [] });
});

test('joinAuto: 폰의 줄인 기록에서 앞에 뺀 단계 수와 결과 그림도 이어 붙임', () => {
  const bg = tool('agent', '비교', { task: { id: 'a1', state: 'running' } });
  const rows = joinAuto([
    { id: 'm', type: 'me', text: '고쳐 줘', at: '2026-12-23T00:00:00Z' },
    { id: 'a', type: 'ai', text: '맡겨 두었어요.', at: '2026-12-23T00:00:10Z', took: 8000, parts: [bg], partsDropped: 3, changed: 0, images: [{ ref: 'x' }] },
    { id: 'b', type: 'ai', auto: true, text: '다 끝났어요.', at: '2026-12-23T00:01:00Z', took: 5000, parts: [tool('read', 'r.md')], partsDropped: 2, changed: 1 },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].partsDropped, 5);
  assert.deepEqual(rows[1].images, [{ ref: 'x' }]);
});

test('할 일 카드: 개발 서버 같은 백그라운드 명령은 할 일에 붙이지 않고 따로, [모두 멈추기]는 보조 에이전트만', () => {
  const board = [row('조사'), row('서버', { kind: 'shell' }), row('조사의 명령', { kind: 'shell', parent: '조사' }), row('시험')];
  const c = progressCard([todo(['가', 'running'], ['나', 'pending'])], { board, boardKnown: true });
  assert.deepEqual(c.items[0].rows.map((r) => r.id), ['조사', '조사의 명령', '시험'], '보조 에이전트가 띄운 명령은 그 아래');
  assert.deepEqual(c.bg.map((r) => [r.id, r.stop]), [['서버', '서버']], '하나씩은 멈출 수 있음');
  assert.deepEqual(c.stoppable, ['조사', '시험']);
  const only = progressCard([], { board: [row('서버', { kind: 'shell' })], boardKnown: true });
  assert.deepEqual([only.title, only.rows.length, only.bg.length, only.live], ['백그라운드 작업', 0, 1, 1]);
  const n = nowList([], { board, boardKnown: true });
  assert.deepEqual([n.live.map((r) => r.id), n.bg.map((r) => r.id)], [['조사', '조사의 명령', '시험'], ['서버']]);
});

test('할 일 카드: 작업판이 없는 플랫폼(Codex·ACP)에서 실패한 보조 에이전트도 실패 줄에, 다시 시켜 잘 끝나거나 닫으면 빠짐', () => {
  const bad = tool('agent', '서버 확인', { id: 'g1', status: 'error', output: '연결할 수 없어요\n자세한 기록', task: { id: 'x1', state: 'failed' } });
  const c = progressCard([bad, tool('agent', '화면 확인', { status: 'running' })], {});
  assert.deepEqual(c.trouble.map((r) => [r.title, r.state, r.note, r.ref.taskId]), [['서버 확인', 'failed', '연결할 수 없어요', 'x1']]);
  assert.equal(progressCard([bad], {}).title, '보조 에이전트', '도는 것이 없어도 실패 줄은 보임');
  assert.equal(progressCard([bad], { dismissed: new Set(['x1']) }), null);
  assert.equal(progressCard([bad, tool('agent', '서버 확인', { task: { id: 'x2', state: 'done' } })], {}), null);
  assert.equal(progressCard([tool('agent', '잘 끝남', { task: { id: 'x3', state: 'done' } })], {}), null);
});

test('keepCard: 글이 한 조각씩 와도 바뀌지 않은 줄·할 일·카드는 같은 객체, 바뀐 줄만 새 객체', () => {
  const board = (note) => [row('조사', { summary: note, steps: [] }), row('서버', { kind: 'shell' })];
  const parts = (text) => [todo(['가', 'done'], ['나', 'running']), { id: 't', kind: 'text', text }];
  const steps = [];
  const b1 = board('읽는 중').map((x) => ({ ...x, steps }));
  const one = keepCard(progressCard(parts('안'), { board: b1, boardKnown: true, now: 5000 }), null);
  const two = keepCard(progressCard(parts('안녕'), { board: b1, boardKnown: true, now: 6000 }), one);
  assert.equal(two, one, '글만 늘면 카드가 그대로');
  const three = keepCard(progressCard(parts('안녕'), { board: board('고치는 중').map((x) => ({ ...x, steps })), boardKnown: true, now: 7000 }), two);
  assert.notEqual(three, two);
  assert.equal(three.items[0], two.items[0]);
  assert.equal(three.bg, two.bg);
  assert.deepEqual([three.items[1].rows[0].note, three.items[1] === two.items[1]], ['고치는 중', false]);
  assert.equal(keepCard(null, one), null);
});

test('남은 되풀이(/loop): 카드의 백그라운드 구획에 다른 일처럼 [멈추기]와 함께 보이고, 상태 줄은 도는 일로 세지 않음', () => {
  const loop = { id: 'c1', kind: 'repeat', title: '배포를 확인해', state: 'running', steps: [] };
  const pieces = (board) => { const s = statusPieces(statusView(board, { now: 2000 }), 2000); return [s.tone, s.pieces]; };
  assert.deepEqual(progressCard([], { board: [loop], boardKnown: true }).bg.map((r) => [r.kind, r.title, r.note, r.stop, r.startedAt]), [['repeat', '배포를 확인해', '되풀이', 'c1', 0]]);
  assert.deepEqual(nowList([], { board: [loop], boardKnown: true }).bg.map((r) => r.title), ['배포를 확인해']);
  assert.deepEqual(progressCard([], { board: [{ ...loop, title: '' }], boardKnown: true }).bg.map((r) => [r.title, r.note]), [['되풀이', '']]);
  assert.deepEqual(pieces([loop]), ['', ['되풀이 1개']]);
  assert.deepEqual(inEn(() => pieces([loop, { ...loop, id: 'c2' }])), ['', ['2 repeats']]);
  const [tone, list] = pieces([loop, row('a')]);
  assert.deepEqual([tone, list[0], list.at(-1)], ['run', '보조 에이전트 1개 일하는 중', '되풀이 1개']);
});

test('펼침 순번(n): 아직 보이지 않는 묶음도 세어 도는 중과 끝난 뒤가 같음, nowTail 도 같은 순번', () => {
  const run = tool('command', 'npm test', { status: 'running' });
  const b = tool('read', 'b.md');
  const list = [run, say('그동안 볼게요'), b];
  assert.deepEqual(flowTurn(list, { live: true }).filter((x) => x.kind === 'steps').map((x) => x.n), [1], '도는 명령만 든 첫 묶음은 줄이 없어도 셈');
  assert.deepEqual(flowTurn([{ ...run, status: 'done' }, ...list.slice(1)], { live: true }).filter((x) => x.kind === 'steps').map((x) => x.n), [0, 1]);
  assert.deepEqual(flowTurn([{ ...run, status: 'done' }, ...list.slice(1)]).filter((x) => x.kind === 'steps').map((x) => x.n), [0, 1]);
  assert.deepEqual([nowTail(list).n, nowTail(list).last, nowTail([...list, say('끝')]).n, nowTail([...list, say('끝')]).last, nowTail([say('네')])], [1, true, 1, false, null]);
});

test('연 채로 둔 판: 끝난 명령은 다음 차례가 시작돼도 다시 하는 중이 되지 않음', () => {
  const run = tool('command', 'npm test', { status: 'running', output: '' });
  const next = tool('command', 'ls', { status: 'running' });
  const me = { type: 'me' };
  let saw = sawParts(undefined, [run], [me]);
  assert.equal(freshParts(saw, [run], [me])[0].status, 'running');
  const done = { ...run, status: 'done', output: '3 passed' };
  saw = sawParts(saw, [done], [me]);
  saw = sawParts(saw, [], [me, { type: 'ai' }]);
  saw = sawParts(saw, [next], [me, { type: 'ai' }, me]);
  assert.deepEqual([freshParts(saw, [run], [me])[0].status, freshParts(saw, [run], [me])[0].output], ['done', '3 passed']);
  // 결과와 끝남이 한꺼번에 와서 도는 모습만 봤으면 기록에서 결과를 이음
  const only = sawParts(sawParts(undefined, [run], [me]), [], [me]);
  const log = [me, { type: 'ai', parts: [{ id: 'p1', ref: run.id, kind: 'tool', group: 'command', status: 'error', exit: 1, output: 'FAIL' }] }, me];
  assert.deepEqual([freshParts(only, [run], log)[0]].map((p) => [p.id, p.status, p.exit, p.output]), [[run.id, 'error', 1, 'FAIL']]);
  // 도는 채로 멈춘 명령: 멈춤으로 남고, 뒤 차례가 어떻게 끝나든 그대로
  let cut = sawParts(sawParts(undefined, [run], [me]), [], [me, { type: 'error', stopped: true }]);
  cut = sawParts(cut, [next], [me]);
  assert.equal(freshParts(cut, [run], [me, { type: 'ai' }])[0].status, 'stopped');
  // 빈 사이 없이 바로 다음 차례
  assert.equal(freshParts(sawParts(sawParts(undefined, [run], [me]), [next], [me]), [run], [me])[0].status, 'done');
});

test('답의 흐름: 찍은 화면은 낸 일의 줄 오른쪽 끝에(images), 만든 그림은 그 줄 바로 아래 제자리에 크게(Mac·폰 같음, 2027-01-01)', () => {
  const shot = (ref, extra = {}) => tool('read', `${ref}.png`, { group: 'imageView', images: [{ ref: `${ref}.png` }], ...extra });
  const made = (ref) => tool('imageGen', ref, { images: [{ ref: `${ref}.png` }] });
  const refs = (list) => list.map((x) => x.ref ?? x);
  const pic = (list, o) => flowTurn(list, o).map((b) => (b.kind === 'pics' ? { made: refs(b.images) } : b.kind === 'show' ? b.parts.map((p) => p.text ?? p.id).join() : refs(b.images)));
  const list = [say('봤어요'), tool('read', 'a.md'), shot('a'), shot('b'), say('가운데 글'), tool('command', 'npm test'), shot('c'), tool('read', 'z.md'), say('끝')];
  assert.deepEqual(pic(list), ['봤어요', ['a.png', 'b.png'], '가운데 글', ['c.png'], '끝'], '글과 글 사이의 일은 그림이 있어도 한 줄');
  assert.deepEqual(pic(list, { live: true }), pic(list), '도는 중에도 같은 자리');
  assert.deepEqual(pic([say('가'), made('x'), made('y'), tool('read', 'z.md'), shot('a'), say('나')]), ['가', [], { made: ['x.png', 'y.png'] }, ['a.png'], '나'], '만든 그림은 줄에 작게 두지 않고, 다음 일은 새 줄');
  assert.deepEqual(pic([say('가'), shot('a'), shot('a'), say('나'), made('x'), made('x')]), ['가', ['a.png'], '나', [], { made: ['x.png'] }], '같은 그림은 한 칸만');
  assert.deepEqual(flowTurn([made('x'), shot('a')]).filter((b) => b.kind === 'steps').map((b) => b.n), [0, 1], '그림 줄은 일 묶음 순번을 세지 않음');
  // 폰이 받는 조각(참조 글)도 같고, 옛 Mac 이 준 그림 수(숫자)는 그리지 않아요
  assert.deepEqual(pic([say('가'), tool('browser', 'shot', { images: ['d.png'] }), say('나')]), ['가', ['d.png'], '나']);
  assert.deepEqual(pic([say('가'), tool('browser', 'shot', { images: 2 }), say('나')]), ['가', [], '나']);
  // 보조 에이전트가 낸 그림은 그 보조 에이전트의 줄에. 아직 도는 중이어도 그림이 왔으면 줄이 보여요
  const agent = (status) => tool('agent', '조사', { group: 'agent', status });
  for (const status of ['done', 'running']) { const a = agent(status); assert.deepEqual(pic([say('가'), a, shot('e', { parent: a.id, sub: true }), say('나')], { live: true }), ['가', ['e.png'], '나'], status); }
  // 하는 중 줄이 맡는 마지막 일이 그림을 냈으면 그 줄이 흐름에 남고, 하는 중 줄은 그 줄을 가리켜요
  const tail = [say('가'), shot('f'), tool('command', 'npm test', { status: 'running' })];
  assert.deepEqual(pic(tail, { live: true, now: true }), ['가', ['f.png']]);
  assert.deepEqual([nowTail(tail).last, nowTail(tail).n, nowTail([say('가'), tool('read', 'a.md')]).last], [false, 0, true]);
});

test('줄에 둘 그림 칸: 넘치면 마지막 칸이 남은 수(+N)', () => {
  const of = (n, max) => { const r = lineCells(Array.from({ length: n }, (_, i) => i), max); return [r.shown.length, r.rest]; };
  assert.deepEqual([of(1, 4), of(4, 4), of(5, 4), of(12, 4), of(4, 3)], [[1, 0], [4, 0], [3, 2], [3, 9], [2, 2]]);
});
