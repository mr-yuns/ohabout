// 도는 차례를 조용히 보이는 계산(lib/turnProgress.js): 지난 일 한 줄·펼친 목록·할 일 카드와 보조 에이전트 잇기·맨 아래 한 줄
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_ROWS, cardItems, cardRows, didSummary, doneLabel, joinAuto, keepCard, keepRows, liveCarry, nowDoing, nowList, progressCard, quietTurn, rowIdOf, stepRows, waitingParts } from '../src/lib/turnProgress.js';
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

test('도는 차례: 지난 일은 한 줄로 모으고 마지막 말 하나만 남김, 할 일은 카드가 보이므로 뺌', () => {
  const list = [say('볼게요'), tool('read', 'a.md'), tool('read', 'b.md'), todo(['하나', 'running']), tool('command', 'npm test'), say('둘이 맞는지 보고 있어요.'), tool('command', 'x', { status: 'running' })];
  const q = quietTurn(list);
  assert.deepEqual(q.shown.map((p) => p.text), ['둘이 맞는지 보고 있어요.']);
  assert.deepEqual(q.past.map((p) => p.kind), ['text', 'tool', 'tool', 'tool', 'tool'], '도는 일도 펼친 목록에는 있음');
  assert.equal(q.label, '파일 2개 읽음, 명령 1개 실행', '도는 일은 아직 세지 않음');
  assert.equal(inEn(() => quietTurn(list).label), 'Read 2 files, ran 1 command');
});

test('승인·질문·오류는 늘 보이고 차례가 그대로, 끝난 승인은 지난 일로', () => {
  const ask = { id: 'q', kind: 'question', state: 'asking' };
  const wait = { id: 'a', kind: 'approval', state: 'pending' };
  const err = { id: 'n', kind: 'notice', tone: 'error', text: '끊김' };
  const q = quietTurn([tool('read'), err, say('이어서'), { id: 'b', kind: 'approval', state: 'once' }, wait, ask]);
  assert.deepEqual(q.shown.map((p) => p.id), ['n', q.shown[1].id, 'a', 'q']);
  assert.deepEqual(q.past.map((p) => p.kind), ['tool', 'approval']);
});

test('막 시작한 차례: 접을 것이 없으면 줄이 없음', () => {
  assert.deepEqual(quietTurn([]), { past: [], shown: [], label: '' });
  assert.deepEqual(quietTurn(null).past, []);
  assert.deepEqual(quietTurn([{ id: 'k', kind: 'thinking', text: '', done: false }]).past, [], '생각을 막 시작함: 맨 아래 줄이 말함');
  assert.deepEqual(quietTurn([say('  ')]).past, []);
  const one = quietTurn([tool('command', 'npm test', { status: 'running' })]);
  assert.equal(one.past.length, 1);
  assert.equal(one.label, '작업 과정', '도는 일뿐이면 아직 셀 것이 없음');
  assert.equal(quietTurn([{ id: 'k', kind: 'thinking', text: '음', done: true, ms: 4000 }]).label, '생각함 · 4초');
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

test('펼친 목록: 말 하나와 그 뒤의 일이 한 줄, 이름은 말의 첫 줄', () => {
  const rows = stepRows([say('**지난 배포 기록 읽기**\n자세히는…'), tool('read', 'a'), tool('read', 'b'), tool('read', 'c'), say('체크리스트 고치기'), diff('배포-체크리스트.md')]);
  assert.deepEqual(rows.map((r) => [r.name, r.sub, r.end, r.kind]), [['지난 배포 기록 읽기', '', '파일 3개', 'parts'], ['체크리스트 고치기', '배포-체크리스트.md', '', 'file']]);
  assert.equal(rows[0].parts.length, 4, '펼치면 말 전체와 한 일');
  assert.equal(rows[1].part.file, '배포-체크리스트.md');
});

test('펼친 목록: 말 없이 이어진 일은 종류로 묶고, 명령 하나는 설명이 이름', () => {
  const rows = stepRows([tool('read', 'a'), tool('read', 'b'), tool('command', '결제 회귀 시험 돌리기'), { id: 'k', kind: 'thinking', text: '흠', done: true, ms: 2000 }, tool('web', '환율')]);
  assert.deepEqual(rows.map((r) => r.name), ['파일 2개 읽음', '결제 회귀 시험 돌리기', '생각함 · 2초', '환율']);
});

test('펼친 목록: 보조 에이전트는 제 줄(걸린 시간), 실패했다가 다시 해서 통과한 일은 그 까닭', () => {
  const agent = tool('agent', '결제 회귀 시험', { task: { id: 'k1', state: 'completed' }, startedAt: 1000, endedAt: 193000 });
  const bad = tool('command', 'sum', { status: 'error' });
  const rows = stepRows([say('맡길게요'), agent, say('장바구니 합계 계산'), bad, tool('command', 'sum'), say('또 계산'), tool('command', 'zzz', { status: 'error' })]);
  assert.deepEqual(rows.map((r) => [r.kind, r.name, r.end, !!r.failed]), [
    ['parts', '맡길게요', '', false], ['agent', '결제 회귀 시험', '3분 12초', false],
    ['parts', '장바구니 합계 계산', '다시 해서 통과', true], ['parts', '또 계산', '', true],
  ]);
  const board = new Map([['k1', row('k1', { state: 'failed', startedAt: 1000, endedAt: 6000, error: '한도' })]]);
  const live = stepRows([agent], { boardById: board })[0];
  assert.deepEqual([live.failed, live.end, live.state], [true, '5초', 'failed']);
});

test('펼친 목록: 도는 일은 하는 중으로, 끝난 뒤에는 할 일도 한 줄로', () => {
  const rows = stepRows([say('지금 이걸'), tool('command', 'a', { status: 'running' })]);
  assert.equal(rows[0].running, true);
  const list = [todo(['하나', 'done'], ['둘', 'pending']), say('했어요'), tool('read', 'a')];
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

test('끝난 뒤 한 줄: "6분 24초 동안 작업함", 걸린 시간을 모르면 "작업 과정"', () => {
  assert.equal(doneLabel(384000), '6분 24초 동안 작업함');
  assert.equal(doneLabel(0), '작업 과정');
  assert.equal(inEn(() => doneLabel(384000)), 'Worked for 6m 24s');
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
  const list = [say('기록 읽기'), tool('read', 'a.md'), say('시험'), tool('command', 'npm test', { status: 'running' })];
  const one = keepRows(stepRows(list), keep);
  const two = keepRows(stepRows([...list.slice(0, 3), { ...list[3], status: 'done' }]), keep);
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
