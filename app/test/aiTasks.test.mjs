// 백그라운드 작업판(설계 agent-visibility PR 2): 순수 계산(lib/aiTasks.js) + 그린 모양(BackgroundTray·기록 속 보조 AI 줄, ko·en) + 편집 줄의 "누가"
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { trayView, trayHead, taskTail, taskNote, quietFor, hasRunningCommand, bgEditText, agentRunCounts, partTaskState, ago, QUIET_MS, DONE_SHOW_MS } from '../src/lib/aiTasks.js';
import { setLocale, t } from '../core/i18n/index.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-ai-tasks-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { BackgroundTray } from ${JSON.stringify(src('components/BackgroundTray.jsx'))};`,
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

test('trayView: 사람 기다림 → 돌고 있음, 자식은 부모 아래, 한도·실패는 남기고, 끝난 것은 30초 뒤 접음, 앞에서 도는 것은 뺌', () => {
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

test('접힌 한 줄·줄 꼬리·둘째 줄 글(ko·en)', () => {
  setLocale('ko');
  try {
    const v = trayView(BOARD, { now: NOW });
    assert.equal(trayHead(v, NOW), '백그라운드 작업 3개 · 보조 에이전트 2 · 명령 1 · 마지막 활동 8초 전');
    assert.equal(taskTail(BOARD[0], { now: NOW }), '돌고 있음 · 4분 12초 · 도구 23개 · 8초 전');
    assert.equal(taskTail(BOARD[0], { now: NOW, compact: true }), '돌고 있음 · 4분 12초 · 8초 전');
    assert.equal(taskTail(BOARD[3], { now: NOW, resetAt: NOW + 3600e3 }).startsWith('한도로 멈춤 · '), true);
    assert.equal(taskTail(task('r', { retry: { n: 2, max: 10 } }), { now: NOW }), '다시 시도 중 2/10 · 4분 12초 · 8초 전');
    assert.equal(taskNote(BOARD[0]), '로그 파일을 비교하는 중');
    assert.equal(taskNote(task('x', { lastTool: 'Bash' })), 'Bash');
    assert.equal(taskNote(BOARD[3]), '', 'rate_limit 같은 코드는 둘째 줄에 쓰지 않음');
    const onlyEnded = trayView([BOARD[3], BOARD[4]], { now: NOW });
    assert.equal(trayHead(onlyEnded, NOW), '백그라운드 작업 끝남 · 2개 중 1개 문제');
    assert.equal(trayHead(trayView([BOARD[5]], { now: NOW }), NOW), '', '30초 지난 끝난 작업만 있으면 줄을 숨김');
    assert.equal(ago(NOW - 2e3, NOW), '방금');
    setLocale('en');
    assert.equal(trayHead(v, NOW), '3 background tasks · 2 agents · 1 command · Last activity 8s ago');
    assert.equal(taskTail(BOARD[0], { now: NOW }), 'Running · 4m 12s · 23 tools · 8s ago');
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

test('BackgroundTray: 접힌 한 줄(펼치기 단추·점), 보일 것이 없으면 알림 칸만', () => {
  const now = Date.now();
  const live = [{ ...task('a1'), startedAt: now - 60e3, lastAt: now - 3e3 }];
  const html = draw('ko', React.createElement(m.BackgroundTray, { tasks: live, scope: 'k', canStop: true }));
  assert.match(html, /class="ai-tray"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /ai-tray-dot run/);
  assert.match(html, /백그라운드 작업 1개 · 마지막 활동 방금/);
  assert.match(html, /aria-live="polite"/);
  const en = draw('en', React.createElement(m.BackgroundTray, { tasks: live, scope: 'k' }));
  assert.match(en, /1 background task · Last activity just now/);
  const none = draw('ko', React.createElement(m.BackgroundTray, { tasks: [{ ...task('old'), state: 'done', endedAt: now - 120e3 }], scope: 'k' }));
  assert.doesNotMatch(none, /ai-tray"/);
});

test('기록 속 보조 AI 줄: 차례가 끝나도 작업판이 돌고 있다고 하면 "돌고 있음 · 경과"와 점, 한도면 "한도로 멈춤"', () => {
  const now = Date.now();
  const part = { id: 'tu1', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '기준 측정 비교', status: 'done', startedAt: now - 130e3, task: { id: 'a1', state: 'running' } };
  const board = new Map([['a1', { id: 'a1', state: 'running', startedAt: now - 130e3, summary: '로그 파일을 비교하는 중', tools: 4 }]]);
  const html = draw('ko', React.createElement(m.TaskBoardCtx.Provider, { value: board }, React.createElement(m.PartList, { parts: [part], sid: 's' })));
  assert.match(html, /돌고 있음 · 2분 10초/);
  assert.match(html, /part-live-dot/);
  const limited = new Map([['a1', { id: 'a1', state: 'limit', startedAt: now - 130e3 }]]);
  const h2 = draw('en', React.createElement(m.TaskBoardCtx.Provider, { value: limited }, React.createElement(m.PartList, { parts: [part], sid: 's' })));
  assert.match(h2, /Stopped at the limit/);
  assert.doesNotMatch(h2, /part-live-dot/);
  // 끝난 차례의 접은 줄: 보조 에이전트가 아직 돌면 "보조 에이전트 1개 도는 중"
  const fold = draw('ko', React.createElement(m.PartsView.Provider, { value: 'compact' }, React.createElement(m.TaskBoardCtx.Provider, { value: board }, React.createElement(m.TurnParts, { parts: [part, { id: 'x', kind: 'text', text: '답' }], sid: 's2', took: 40e3, answer: true }))));
  assert.match(fold, /보조 에이전트 1개 도는 중/);
});

test('사전: 새 낱말이 ko·en 모두에 있음', () => {
  for (const k of ['ai.tasks.head', 'ai.tasks.state.limit', 'ai.limitWait.at', 'ai.live.quiet']) {
    setLocale('en'); const en = t(k, { n: 1, time: 'x', t: 'y', ago: 'z' }); setLocale('ko'); const ko = t(k, { n: 1, time: 'x', t: 'y', ago: 'z' });
    assert.ok(en && ko && en !== k && ko !== k, k);
  }
});
