// 백그라운드 작업판(설계 agent-visibility PR 2): 순수 계산(lib/aiTasks.js) + 그린 모양(BackgroundTray·기록 속 보조 AI 줄, ko·en) + 편집 줄의 "누가"
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { trayView, statusView, statusPieces, foldBgEdits, bgSummary, bgEntryText, autoNote, taskTail, taskNote, quietFor, hasRunningCommand, bgEditText, agentRunCounts, partTaskState, QUIET_MS, DONE_SHOW_MS } from '../src/lib/aiTasks.js';
import { agoText } from '../src/lib/format.js';
import { taskTurn } from '../src/lib/aiParts.js';
import { setLocale, t } from '../core/i18n/index.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-ai-tasks-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { AgentStatus } from ${JSON.stringify(src('components/AgentStatus.jsx'))};`,
  `export { PartList, PartsView, TaskBoardCtx, TurnParts } from ${JSON.stringify(src('components/AiParts.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (locale, node) => { m.setLocale(locale); try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, node)); } finally { m.setLocale('ko'); } };

const NOW = 1_000_000;
const task = (id, extra = {}) => ({ id, kind: 'agent', title: `작업 ${id}`, state: 'running', startedAt: NOW - 252e3, lastAt: NOW - 8e3, steps: [], ...extra });
const BOARD = [
  task('a1', { tools: 23, summary: '로그 파일을 비교하는 중', agent: 'general-purpose' }),
  task('s1', { kind: 'shell', title: '촬영 묶음 실행', parent: 'a1', startedAt: NOW - 123e3 }),
  task('a2', { state: 'waiting', title: '폰 점검' }),
  task('a3', { state: 'limit', title: '문서 확인', endedAt: NOW - 60e3, error: 'rate_limit' }),
  task('d1', { kind: 'shell', title: 'npm test', state: 'done', endedAt: NOW - 10e3, startedAt: NOW - 110e3 }),
  task('d0', { kind: 'shell', title: '옛 명령', state: 'done', endedAt: NOW - DONE_SHOW_MS - 1 }),
  task('fg', { fg: true, title: '앞에서 도는 것' }),
];

test('trayView: 사람 기다림 → 일하는 중, 자식은 부모 아래, 한도·실패는 남기고, 끝난 것은 30초 뒤 접음, 앞에서 도는 것은 뺌', () => {
  const v = trayView(BOARD, { now: NOW });
  assert.deepEqual(v.live.map((x) => [x.id, x.depth]), [['a2', 0], ['a1', 0], ['s1', 1]]);
  assert.deepEqual(v.trouble.map((x) => x.id), ['a3']);
  assert.deepEqual(v.recent.map((x) => x.id), ['d1']);
  assert.deepEqual(v.ended.map((x) => x.id), ['d0']);
  assert.equal(v.agents, 2);
  assert.equal(v.shells, 1);
  const closed = trayView(BOARD, { now: NOW, dismissed: new Set(['a3']) });
  assert.equal(closed.trouble.length, 0, '닫은(×) 줄은 다시 뜨지 않음');
  assert.deepEqual(trayView([{ nope: 1 }, null, { id: 'x', kind: 'weird', state: 'odd' }], { now: NOW }).live.map((x) => [x.kind, x.state]), [['other', 'running']]);
});

test('상태 줄 조각·줄 꼬리·둘째 줄 글(ko·en)', () => {
  setLocale('ko');
  try {
    const v = statusView(BOARD, { now: NOW });
    assert.deepEqual(statusPieces(v, NOW), { tone: 'wait', pieces: ['승인 기다리는 중', '백그라운드 작업 3개', '마지막 활동 방금'] }, '내가 할 일이 앞(좁으면 뒤부터 통째로 뺌)');
    const agents = statusView([task('x1'), task('x2', { lastAt: NOW - 3e3 })], { now: NOW });
    assert.deepEqual(statusPieces(agents, NOW), { tone: 'run', pieces: ['보조 에이전트 2개 일하는 중', '마지막 활동 방금'] });
    assert.equal(taskTail(BOARD[0], { now: NOW, brief: true }), '일하는 중 · 4분 12초', '목록 줄은 상태 · 경과만');
    assert.equal(taskTail(BOARD[0], { now: NOW }), '일하는 중 · 4분 12초 · 도구 23개 · 방금');
    assert.equal(taskTail(BOARD[0], { now: NOW, compact: true }), '일하는 중 · 4분 12초 · 방금');
    assert.equal(taskTail(BOARD[3], { now: NOW, resetAt: NOW + 3600e3 }).startsWith('한도로 멈춤 · '), true);
    assert.equal(taskTail(task('r', { retry: { n: 2, max: 10 } }), { now: NOW }), '다시 시도 중 2/10 · 4분 12초 · 방금');
    assert.equal(taskNote(BOARD[0]), '로그 파일을 비교하는 중');
    assert.equal(taskNote(task('x', { lastTool: 'Bash' })), 'Bash');
    assert.equal(taskNote(BOARD[3]), '', 'rate_limit 같은 코드는 둘째 줄에 쓰지 않음');
    assert.equal(taskNote(task('x', { state: 'done', summary: '합계를 견주는 중' })), '', '끝난 줄에 일하는 동안의 말을 남기지 않음');
    assert.equal(taskNote(task('x', { state: 'done', summary: '합계를 견주는 중', result: '두 곳을 고쳤어요' })), '두 곳을 고쳤어요');
    const onlyEnded = statusView([BOARD[3], BOARD[4]], { now: NOW });
    assert.deepEqual(statusPieces(onlyEnded, NOW), { tone: 'limit', pieces: ['1개가 실패했어요', '백그라운드 작업 1개 끝남'] }, '실패한 것을 끝난 것으로 또 세지 않음');
    // 내가 멈춘 것은 멈춤으로 세되 문제(빨간 점)로 하지 않음(MA5c-19). 실패가 섞이면 빨강
    const halted = task('h1', { state: 'stopped', endedAt: NOW - 5e3 });
    assert.deepEqual(statusPieces(statusView([halted], { now: NOW }), NOW), { tone: 'done', pieces: ['1개가 멈췄어요'] });
    assert.deepEqual(statusPieces(statusView([halted, task('h2', { state: 'failed', endedAt: NOW - 4e3 })], { now: NOW }), NOW), { tone: 'bad', pieces: ['1개가 실패하고 1개가 멈췄어요'] });
    assert.equal(taskNote(task('h3', { state: 'stopped', title: '나 담당', result: '나 담당' })), '', '이름과 같은 말은 또 하지 않음');
    // 끝남 줄은 30초가 지나도 남고(내 다음 말 전까지), 내 말 뒤에 끝난 것만 셈
    const done = [task('e1', { state: 'done', endedAt: NOW - 600e3 }), task('e2', { state: 'done', endedAt: NOW - 5e3 })];
    assert.deepEqual(statusPieces(statusView(done, { now: NOW }), NOW).pieces, ['보조 에이전트 2개 끝남']);
    assert.deepEqual(statusPieces(statusView(done, { now: NOW, since: NOW - 60e3 }), NOW).pieces, ['보조 에이전트 1개 끝남']);
    assert.deepEqual(statusPieces(statusView(done, { now: NOW, since: NOW }), NOW).pieces, [], '다음 요청을 보내면 사라짐');
    assert.deepEqual(statusPieces(statusView(done, { now: NOW, dismissed: new Set(['e1', 'e2']) }), NOW).pieces, [], '닫으면 사라짐');
    assert.equal(agoText(NOW - 2e3, NOW), '방금');
    setLocale('en');
    assert.deepEqual(statusPieces(v, NOW).pieces, ['Waiting for approval', '3 background tasks', 'Last activity just now']);
    assert.deepEqual(statusPieces(statusView(done, { now: NOW }), NOW).pieces, ['2 agents finished']);
    assert.equal(taskTail(BOARD[0], { now: NOW }), 'Running · 4m 12s · 23 tools · Just now');
  } finally { setLocale('ko'); }
});

test('소식 없음: 3분 넘게 아무 소식이 없을 때만, 사람 기다림·한도 대기·도는 명령은 빼고', () => {
  assert.equal(quietFor({ working: true, lastAt: NOW - QUIET_MS + 1, now: NOW }), 0);
  assert.equal(quietFor({ working: true, lastAt: NOW - QUIET_MS, now: NOW }), QUIET_MS);
  assert.equal(quietFor({ working: true, lastAt: NOW - 600e3, now: NOW, waiting: true }), 0);
  assert.equal(quietFor({ working: true, lastAt: NOW - 600e3, now: NOW, limitWait: true }), 0);
  assert.equal(quietFor({ working: true, lastAt: NOW - 600e3, now: NOW, runningCommand: true }), 0);
  assert.equal(quietFor({ working: false, lastAt: NOW - 600e3, now: NOW }), 0);
  assert.equal(hasRunningCommand([{ kind: 'tool', status: 'running', group: 'command' }]), true);
  assert.equal(hasRunningCommand([{ kind: 'tool', status: 'done', group: 'command' }]), false);
});

test('편집 줄·보조 AI 상태 셈: 작업 이름·파일 이름, 판이 모르는 running 은 끝난 것으로', () => {
  assert.equal(bgEditText({ task: '기준 측정 비교', n: 3, files: ['a.mjs', 'b.mjs', 'c.mjs'] }), '‘기준 측정 비교’가 파일 3개를 고쳤어요 · a.mjs, b.mjs, c.mjs');
  assert.equal(bgEditText({ agents: 2, n: 5, files: ['a', 'b', 'c', 'd', 'e'] }), '보조 에이전트 2개가 도는 동안 파일 5개가 바뀌었어요 · a, b, c 외 2개');
  assert.equal(bgEditText({ n: 1, files: ['x.md'] }), '백그라운드 작업이 파일 1개를 고쳤어요 · x.md');
  const parts = [
    { kind: 'tool', group: 'agent', id: 't1', task: { id: 'a1', state: 'running' } },
    { kind: 'tool', group: 'agent', id: 't2', task: { id: 'a2', state: 'running' } },
    { kind: 'tool', group: 'agent', id: 't3', task: { id: 'gone', state: 'running' } },
  ];
  const board = new Map([['a1', { state: 'running' }], ['a2', { state: 'limit' }]]);
  assert.deepEqual(agentRunCounts(parts, board), { total: 3, running: 1, failed: 1, done: 1 });
  assert.equal(partTaskState(parts[2], null), 'running', '판을 모르면(옛 기록·Codex) 조각의 상태');
  assert.equal(partTaskState({ task: { id: 'z', state: 'completed' } }, null), 'done');
  // Codex: 자식 대화(thread)는 작업판에 오르지 않아, 개발 서버만 있는 판이 와도 조각이 말하는 대로
  const kid = { kind: 'tool', group: 'agent', id: 'c1', status: 'done', thread: 'T2', task: { id: 'T2', state: 'running' } };
  const servers = new Map([['term1', { id: 'term1', kind: 'terminal', state: 'running' }]]);
  assert.equal(partTaskState(kid, servers), 'running');
  assert.equal(partTaskState({ ...kid, task: { id: 'T2', state: 'completed' } }, servers), 'done');
  assert.deepEqual(agentRunCounts([kid], servers), { total: 1, running: 1, failed: 0, done: 0 });
});

test('누가 고쳤는지(bgEditBy): 훅의 하위 에이전트 번호 → 그 이름, 없으면 돌던 작업이 하나면 그 이름, 여럿이면 수', async () => {
  await import('./support/flowHarness.mjs');
  const { bgEditBy } = await import('../electron/orchestrator.mjs');
  const board = [{ id: 'a1', title: '기준 측정 비교' }, { id: 'a2', title: '폰 점검' }];
  assert.deepEqual(bgEditBy(board, { by: new Set(['a2']), running: new Set(['a1', 'a2']) }, ['x.mjs']), { task: '폰 점검', n: 1, files: ['x.mjs'] });
  assert.deepEqual(bgEditBy(board, { by: new Set(), running: new Set(['a1']) }, ['x', 'y']), { task: '기준 측정 비교', n: 2, files: ['x', 'y'] });
  assert.deepEqual(bgEditBy(board, { by: new Set(), running: new Set(['a1', 'a2']) }, ['1', '2', '3', '4', '5', '6']), { agents: 2, n: 6, files: ['1', '2', '3', '4', '5'] });
  assert.deepEqual(bgEditBy(board, {}, ['x']), { n: 1, files: ['x'] });
});

test('AgentStatus: 입력칸 위 한 줄(누르면 목록 팝오버), 끝나면 흐린 끝남 줄과 닫기, 보일 것이 없으면 알림 칸만', () => {
  const now = Date.now();
  const live = [{ ...task('a1'), startedAt: now - 60e3, lastAt: now - 3e3 }];
  const html = draw('ko', React.createElement(m.AgentStatus, { tasks: live, scope: 'k', canStop: true, onOpen() {} }));
  assert.match(html, /class="ai-status run"/);
  assert.match(html, /aria-expanded="false" aria-haspopup="dialog"/);
  assert.match(html, /<i class="spin sm work" aria-hidden="true">[\s\S]*<\/i><span class="ai-status-text">/, '도는 백그라운드 작업도 O 고리(점 대신)');
  assert.doesNotMatch(html, /ai-status-dot/);
  assert.match(html, /보조 에이전트 1개 일하는 중<\/span><span class="ai-status-piece"> · 마지막 활동 방금/);
  assert.match(html, /aria-live="polite"/);
  assert.doesNotMatch(html, /ai-status-pop/, '목록은 눌러야 떠요');
  const open = draw('ko', React.createElement(m.AgentStatus, { tasks: live, scope: 'k', canStop: true, open: true, onOpen() {} }));
  assert.match(open, /class="ai-status-pop" role="dialog"/);
  assert.match(open, /일하는 중 · 1분 0초/, '목록 줄 꼬리는 상태 · 경과만');
  assert.doesNotMatch(open, /도구 23개/);
  const en = draw('en', React.createElement(m.AgentStatus, { tasks: live, scope: 'k', onOpen() {} }));
  assert.match(en, /1 agent running/);
  const done = [{ ...task('d'), state: 'done', startedAt: now - 120e3, endedAt: now - 60e3 }];
  const dim = draw('ko', React.createElement(m.AgentStatus, { tasks: done, scope: 'k2', since: now - 600e3, onOpen() {} }));
  assert.match(dim, /class="ai-status done"/);
  assert.match(dim, /보조 에이전트 1개 끝남/);
  assert.match(dim, /ai-status-dot done"/, '끝남·실패·기다림은 멈춘 점 그대로');
  assert.doesNotMatch(dim, /class="spin/);
  const need = draw('ko', React.createElement(m.AgentStatus, { tasks: [{ ...live[0], state: 'waiting' }], scope: 'k4', onOpen() {} }));
  assert.match(need, /ai-status-dot wait"/);
  assert.doesNotMatch(need, /class="spin/);
  assert.match(dim, /aria-label="닫기"/);
  assert.doesNotMatch(draw('ko', React.createElement(m.AgentStatus, { tasks: done, scope: 'k3', since: now, onOpen() {} })), /ai-status"/, '내 다음 말 뒤에는 사라짐');
  // 지금 차례가 돌면 그 글이 앞에 서요(보조 에이전트 수는 그 꼬리)
  const turn = draw('ko', React.createElement(m.AgentStatus, { live: React.createElement('span', { className: 'live-time' }, '작업 중 · 5초'), tasks: live, scope: 'k', onOpen() {} }));
  assert.match(turn, /<span class="ai-status-text"><span class="live-time">작업 중 · 5초<\/span><\/span>/);
  assert.doesNotMatch(turn, /ai-status-dot/);
  assert.equal((turn.match(/class="spin sm work"/g) || []).length, 1, '일하는 내내 맨 앞에 O 고리');
  // 1초마다 바뀌는 글은 화면 읽기 알림 자리(role=status)가 아님, 기다림 글은 멈춘 글이라 그대로 알림
  const alone = (waiting) => draw('ko', React.createElement(m.AgentStatus, { live: React.createElement('span', null, 'x'), waiting, tasks: [], scope: 'k5' }));
  assert.match(alone(false), /<div class="ai-status-line static"><i class="spin sm work"/);
  assert.match(alone(true), /<div class="ai-status-line static" role="status"><span class="ai-status-text">/, '기다리는 동안은 고리 없음');
});

test('기록 속 보조 AI 줄: 차례가 끝나도 작업판이 돌고 있다고 하면 "일하는 중 · 경과"와 점, 한도면 "한도로 멈춤"', () => {
  const now = Date.now();
  const part = { id: 'tu1', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '기준 측정 비교', status: 'done', startedAt: now - 130e3, task: { id: 'a1', state: 'running' } };
  const board = new Map([['a1', { id: 'a1', state: 'running', startedAt: now - 130e3, summary: '로그 파일을 비교하는 중', tools: 4 }]]);
  const html = draw('ko', React.createElement(m.TaskBoardCtx.Provider, { value: board }, React.createElement(m.PartList, { parts: [part], sid: 's' })));
  assert.match(html, /일하는 중 · 2분 10초/);
  assert.match(html, /part-live-dot/);
  const limited = new Map([['a1', { id: 'a1', state: 'limit', startedAt: now - 130e3 }]]);
  const h2 = draw('en', React.createElement(m.TaskBoardCtx.Provider, { value: limited }, React.createElement(m.PartList, { parts: [part], sid: 's' })));
  assert.match(h2, /Stopped at the limit/);
  assert.doesNotMatch(h2, /part-live-dot/);
  // 끝난 차례의 접은 줄에는 꼬리를 두지 않아요(도는지는 입력칸 위 상태 줄 하나가 알림, 설계 agent-activity P2)
  const fold = draw('ko', React.createElement(m.PartsView.Provider, { value: 'compact' }, React.createElement(m.TaskBoardCtx.Provider, { value: board }, React.createElement(m.TurnParts, { parts: [part, { id: 'x', kind: 'text', text: '답' }], sid: 's2' }))));
  assert.match(fold, /class="turn-fold-label" title="기준 측정 비교"/);
  assert.doesNotMatch(fold, /보조 에이전트 1개 일하는 중/);
});

test('사전: 새 낱말이 ko·en 모두에 있음', () => {
  for (const k of ['ai.tasks.head', 'ai.tasks.runAgents', 'ai.tasks.doneAgents', 'ai.tasks.filesChanged', 'ai.tasks.taskDone', 'ai.tasks.state.limit', 'ai.limitWait.at', 'ai.live.quiet']) {
    setLocale('en'); const en = t(k, { n: 1, time: 'x', t: 'y', ago: 'z' }); setLocale('ko'); const ko = t(k, { n: 1, time: 'x', t: 'y', ago: 'z' });
    assert.ok(en && ko && en !== k && ko !== k, k);
  }
});

test('차례 사이 편집 줄 묶기(D2): 다음 답에 합치고, 내 말이 먼저 오거나 답이 없으면 회색 줄 하나', () => {
  const edit = (id, files, extra = {}) => ({ id, type: 'ai', auto: 'edit', text: 'x', at: id, undo: { version: 2, id: `u${id}`, files }, bg: { n: files.length, files: files.slice(0, 5), ...extra } });
  const plain = [{ id: 'm1', type: 'me' }, { id: 'a1', type: 'ai', text: '답' }];
  assert.equal(foldBgEdits(plain), plain, '편집 줄이 없으면 같은 배열');
  const list = [
    { id: 'm1', type: 'me' }, { id: 'a1', type: 'ai', text: '세 작업을 돌릴게요' },
    edit('e1', ['content.mjs'], { task: '12번 수정' }), edit('e2', ['roomCache.js', 'quickDecision.test.mjs'], { agents: 2 }),
    edit('e3', ['chat.mjs', 'chat.mjs', 'messageFixes11.test.mjs', 'x.js']), edit('e4', ['InfoPanel.jsx'], { task: '12번 수정' }), edit('e5', ['Message.jsx'], { task: '12번 수정' }),
    { id: 'a2', type: 'ai', auto: true, autoTask: '12번 수정', text: '다 끝났어요' },
    edit('e6', ['a.mjs']), { id: 'm2', type: 'me' },
    edit('e7', ['b.mjs']),
  ];
  const out = foldBgEdits(list);
  assert.deepEqual(out.map((e) => e.type === 'bgEdits' ? e.id : e.id), ['m1', 'a1', 'a2', 'bg:e6', 'm2', 'bg:e7']);
  const a2 = out[2];
  assert.deepEqual(a2.bgEdits.map((e) => e.id), ['e1', 'e2', 'e3', 'e4', 'e5'], '다섯 줄이 다음 답 카드로');
  assert.equal(list[7].bgEdits, undefined, '받은 줄은 바꾸지 않음');
  const sum = bgSummary(a2.bgEdits);
  assert.equal(sum.n, 9);
  assert.deepEqual(sum.tasks, ['12번 수정']);
  assert.equal(bgSummary(a2.bgEdits, ['content.mjs']).n, 8, '답 카드가 이미 센 파일은 빼요');
  assert.equal(bgSummary([edit('z', ['a', 'b', 'c', 'd', 'e', 'f', 'g'])]).n, 7);
  assert.equal(bgSummary([{ id: 'old', type: 'ai', auto: 'edit', bg: { n: 7, files: ['a', 'b', 'c', 'd', 'e'] } }]).n, 7, '되돌리기 보관이 없는(폰) 줄은 bg.n');
  assert.equal(bgSummary([edit('y', ['a']), edit('w', ['a'])]).n, 1, '묶음 사이 같은 이름은 한 파일');
  assert.equal(bgEntryText({ undo: { files: ['a.mjs'] } }), '백그라운드 작업이 파일 1개를 고쳤어요 · a.mjs', 'bg 가 없는 옛 줄');
  assert.equal(foldBgEdits([edit('f1', ['a']), { id: 'flow', type: 'ai', flowWork: true }]).map((e) => e.id).join(), 'bg:f1,flow', '흐름 작업 줄에는 붙이지 않음');
});

test('스스로 이어 답한 차례의 끝남 줄: 이름과 걸린 시간(작업판에 있으면)', () => {
  setLocale('ko');
  try {
    assert.equal(autoNote({ autoTask: '폰 화면 점검' }, [task('p', { title: '폰 화면 점검', state: 'done', startedAt: NOW - 252e3, endedAt: NOW })]), '‘폰 화면 점검’ 끝남 · 4분 12초');
    assert.equal(autoNote({ autoTask: '폰 화면 점검' }, []), '‘폰 화면 점검’ 끝남');
    assert.equal(autoNote({}), '백그라운드 작업 끝남');
    setLocale('en');
    assert.equal(autoNote({ autoTask: 'Phone check' }), '“Phone check” finished');
  } finally { setLocale('ko'); }
});

test('한도가 풀리는 때: 다른 화면과 같은 글(오늘 오후 3:00, 12월 28일 오후 3:00), 목록의 짧은 자리는 시각이나 날짜만(카드·보조 에이전트 줄·목록 꼬리, ko·en)', async () => {
  const { limitWaitText, resetWhen } = await import('../src/lib/aiTasks.js');
  const { sessionStatus } = await import('../src/lib/soloList.js');
  const now = new Date(2026, 11, 23, 9, 0).getTime(), today = new Date(2026, 11, 23, 15, 0).getTime(), far = new Date(2026, 11, 28, 15, 0).getTime();
  assert.deepEqual([resetWhen(today, now), resetWhen(far, now), resetWhen(today, now, { brief: true }), resetWhen(far, now, { brief: true })], ['오늘 오후 3:00', '12월 28일 오후 3:00', '오후 3:00', '12월 28일']);
  assert.equal(limitWaitText({ state: 'offer', platform: 'claude', resetAt: far }, now).line, '12월 28일 오후 3:00에 풀려요');
  assert.equal(limitWaitText({ state: 'offer', platform: 'claude', resetAt: today }, now).line, '오늘 오후 3:00에 풀려요');
  assert.match(limitWaitText({ state: 'scheduled', platform: 'claude', resetAt: far }, now).line, /^12월 28일 오후 3:00에 이어서 진행해요 · /);
  assert.equal(taskTail(task('a', { state: 'limit', endedAt: now }), { now, resetAt: far, brief: true }), `${t('ai.tasks.state.limit')} · 12월 28일 오후 3:00에 풀려요`);
  // 저절로 이어 가지 않는 것(offer)을 이어 간다고 말하지 않아요
  const days = Date.now() + 4 * 864e5, at = resetWhen(days);
  assert.deepEqual(sessionStatus({ limit: { state: 'offer', resetAt: days } }), { state: 'limit', text: '한도 대기', tip: `${at}에 풀려요` });
  assert.deepEqual(sessionStatus({ limit: { state: 'scheduled', resetAt: days } }), { state: 'limit', text: `${resetWhen(days, Date.now(), { brief: true })} 이어서`, tip: `${at}에 이어서 진행해요` });
  setLocale('en');
  try { assert.equal(limitWaitText({ state: 'offer', platform: 'claude', resetAt: far }, now).line, 'Resets Dec 28, 3:00 PM'); } finally { setLocale('ko'); }
});

test('남은 되풀이는 목록 줄에 이름과 [멈추기]만: 상태·경과·단계를 말하지 않음', () => {
  const loop = [{ id: 'c1', kind: 'repeat', title: '배포를 확인해', state: 'running', steps: [] }];
  const html = draw('ko', React.createElement(m.AgentStatus, { tasks: loop, scope: 'k9', canStop: true, open: true, onOpen() {}, onStop() {} }));
  assert.match(html, /되풀이 1개/);
  assert.match(html, /배포를 확인해/);
  assert.match(html, /aria-label="멈추기"/);
  assert.doesNotMatch(html, /일하는 중|아직 단계|work-spin/);
});

test('한 번 도는 예약의 시각: 다른 화면과 같은 글(오늘·내일·날짜)', () => {
  const at = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 5, 0, 0); return d.getTime(); };
  const tail = (days) => taskTail({ id: 'c1', kind: 'repeat', title: '배포를 확인해', state: 'running', at: at(days), steps: [] });
  try {
    setLocale('ko');
    assert.deepEqual([tail(0), tail(1)], ['오늘 오전 9:05', '내일 오전 9:05']);
    assert.match(tail(5), /^(\d{4}년 )?\d+월 \d+일 오전 9:05$/);
    setLocale('en');
    assert.match(tail(1), /^Tomorrow\b.*9:05/i);
    assert.match(tail(5), /^[A-Z][a-z]{2} \d+.*9:05/);
  } finally { setLocale('ko'); }
});

test('[시작한 차례로 가기](MA5b-32): 대화에 제 줄이 없는 작업은 그것을 맡긴 보조 에이전트의 줄로, 갈 곳이 없으면 단추를 두지 않음', () => {
  const board = [task('a1', { toolUseId: 'tu-a1' }), task('s1', { kind: 'shell', parent: 'a1', toolUseId: 'tu-s1' }), task('x', { kind: 'shell' }), task('p1', { parent: 'p2' }), task('p2', { parent: 'p1' })];
  const entries = [{ id: 'e1', type: 'ai', parts: [{ id: 'tu-a1', kind: 'tool' }] }, { id: 'e2', type: 'ai', parts: [{ id: 'z', kind: 'tool' }] }];
  const at = (id, more = {}) => taskTurn(board.find((x) => x.id === id), { entries, board, ...more });
  assert.equal(at('a1').entry.id, 'e1');
  assert.equal(at('s1').entry.id, 'e1');
  assert.deepEqual(at('s1', { entries: [], live: [{ id: 'tu-a1' }] }), { live: true }, '지금 도는 차례');
  assert.equal(at('x'), null);
  assert.equal(at('p1'), null, '서로 부모여도 끝남');
  assert.equal(taskTurn({ taskId: 's1' }, { entries, board }).entry.id, 'e1', '상세 칸이 주는 값');
  const src = fs.readFileSync(new URL('../src/components/AgentStatus.jsx', import.meta.url), 'utf8');
  assert.match(src, /const canGo = !!onGoTurn && x\.kind !== 'repeat' && !!hasTurn\?\.\(x\);/);
  assert.match(src, /\{canGo && <button/);
});
