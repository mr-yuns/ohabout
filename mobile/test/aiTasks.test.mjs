// 폰의 백그라운드 작업판·한도 기다림(설계 agent-visibility PR 4): Mac 이 보낸 범위 상태(extra)를 받아 들고(처음 볼 때·이벤트),
// 작업 줄·작업 시트·기다림 카드를 Mac 과 같은 말로 그리며, 옛 Mac(extra 없음·bad_op)이면 숨깁니다. 가짜 remote 로만 돌립니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Emitter } from '@core/index.mjs';
import { ScopeFeed, extraOf } from '../src/ui/aiFeed.js';
import { tick } from './support/fakes.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };
const err = (code) => Object.assign(new Error(code), { code });

function fakeRemote() {
  const r = new Emitter();
  r.macs = [{ sid: 'a'.repeat(24), device: 'MacBook', online: true }];
  Object.defineProperty(r, 'mac', { get() { return r.macs[0]; } });
  r.calls = [];
  r.replies = {};
  const call = (op, args = {}) => { r.calls.push({ op, args }); const v = r.replies[op]; try { return Promise.resolve(typeof v === 'function' ? v(args) : v); } catch (e) { return Promise.reject(e); } };
  r.solo = { history: (key, cursor) => call('solo.history', { key, cursor }), watch: (key) => call('solo.watch', { key }), unwatch: (key) => call('unwatch', { key }), send: () => call('solo.send'), stop: () => call('solo.stop') };
  r.room = { log: () => call('room.log'), watch: (roomId) => call('room.watch', { roomId }), unwatch: () => call('unwatch'), ask: () => call('room.ask'), stop: () => call('room.stop') };
  r.tasks = { stop: (scope, taskId) => call('task.stop', { scope, taskId }) };
  r.wait = { action: (scope, action) => call(`wait.${action}`, { scope }) };
  return r;
}
const timers = { set: () => 1, clear: () => {} };
const BOARD = [
  { id: 'a1', kind: 'agent', title: '기준 측정 비교', state: 'running', startedAt: 1000, lastAt: 9000, tools: 23, summary: '로그 파일을 비교하는 중', steps: [{ id: 'x', label: '명령 실행', target: 'node bench.mjs', group: 'command', status: 'running' }] },
  { id: 'a2', kind: 'agent', title: '폰 점검', state: 'waiting', startedAt: 2000, lastAt: 9000, steps: [] },
  { id: 's1', kind: 'shell', title: '촬영 묶음 실행', parent: 'a1', state: 'running', startedAt: 3000, lastAt: 9500, steps: [] },
];

test('처음 볼 때(watch) extra 를 받고, extra 이벤트로 바꿔 끼우며, 옛 Mac(extra 없음)은 빈 작업판', async () => {
  const remote = fakeRemote();
  remote.replies['solo.watch'] = { scope: { kind: 'solo', key: 'k' }, live: null, queued: 0, activity: null, extra: { tasks: BOARD, wait: null, at: Date.now() - 2000 } };
  remote.replies['solo.history'] = { entries: [], cursor: null };
  const feed = new ScopeFeed({ remote, room: new Emitter(), scope: { kind: 'solo', key: 'k' }, timers });
  feed.start();
  await settle();
  assert.deepEqual(feed.state.extra.tasks.map((x) => x.id), ['a1', 'a2', 's1']);
  assert.ok(feed.state.skew >= 1900 && feed.state.skew < 4000, '폰 시계 − Mac 시계');
  remote.emit('extra', { scope: { kind: 'solo', key: 'k' }, extra: { tasks: [], wait: { state: 'scheduled', resetAt: Date.now() + 3600e3, n: 0, kind: 'five_hour', platform: 'claude', sub: 2 }, at: Date.now() } });
  assert.deepEqual(feed.state.extra.tasks, []);
  assert.equal(feed.state.extra.wait.state, 'scheduled');
  remote.emit('extra', { scope: { kind: 'solo', key: 'other' }, extra: { tasks: BOARD } });
  assert.deepEqual(feed.state.extra.tasks, [], '다른 범위의 것은 무시');
  assert.deepEqual(extraOf(undefined), { extra: { tasks: [], wait: null }, skew: 0 });
  // 멈추기·기다림 단추는 Mac 의 같은 길로, 옛 Mac 이면(bad_op) 단추를 숨김
  remote.replies['task.stop'] = { stopped: true };
  assert.deepEqual(await feed.stopTask('a1'), { stopped: true });
  assert.deepEqual(remote.calls.find((c) => c.op === 'task.stop').args, { scope: { kind: 'solo', key: 'k' }, taskId: 'a1' });
  remote.replies['wait.cancel'] = () => { throw err('bad_op'); };
  await assert.rejects(feed.limitAction('cancel'));
  assert.equal(feed.state.noLimitAction, true);
  feed.stop();
});

async function withVite(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}

test('작업 줄·기다림 카드·기록 속 보조 AI 줄을 Mac 과 같은 말로 그림(ko·en)', async () => {
  await withVite(async (load) => {
    const { StatusStrip, LimitCard } = await load('/src/ui/AiTasks.jsx');
    const { TaskBoard, TurnParts } = await load('/src/ui/AiSteps.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    const now = Date.now();
    const live = BOARD.map((x) => ({ ...x, startedAt: now - 60e3, lastAt: now - 8e3 }));
    // 입력칸 위 상태 줄 하나(설계 agent-activity P2): 지금 차례가 없으면 작업판 글, 사람 기다림이면 경고색
    const strip = draw('ko', React.createElement(StatusStrip, { tasks: live, skew: 0, scope: 's', onOpen() {} }));
    assert.match(strip, /class="ai-task-strip wait"/);
    assert.match(strip, /<span class="ai-task-piece">승인 기다리는 중<\/span><span class="ai-task-piece"> · 백그라운드 작업 3개<\/span><span class="ai-task-piece"> · 마지막 활동 방금/);
    assert.match(strip, /ai-task-dot wait/, '사람 기다림이 있으면 경고색 점');
    assert.match(strip, /aria-haspopup="dialog"/);
    assert.match(draw('en', React.createElement(StatusStrip, { tasks: live, scope: 's' })), /3 background tasks/);
    assert.equal(draw('ko', React.createElement(StatusStrip, { tasks: [] })), '');
    // 지금 차례가 돌면 그 글이 앞에(보조 에이전트 수는 그 꼬리), 점 없음
    const turnStrip = draw('ko', React.createElement(StatusStrip, { live: React.createElement('span', { className: 'live-time' }, '작업 중 · 5초'), tasks: live, scope: 's', onOpen() {} }));
    assert.match(turnStrip, /<span class="ai-task-strip-text"><span class="live-time">작업 중 · 5초<\/span><\/span>/);
    assert.doesNotMatch(turnStrip, /ai-task-dot/);
    assert.equal([...turnStrip.matchAll(/class="spin md work"/g)].length, 1, '일하는 내내 맨 앞에 O 고리');
    const alone = (waiting) => draw('ko', React.createElement(StatusStrip, { live: React.createElement('span', null, 'x'), waiting, tasks: [], scope: 's5' }));
    assert.match(alone(false), /<div class="ai-task-strip-btn"><i class="spin md work"/, '1초마다 바뀌는 글은 화면 읽기 알림 자리가 아님');
    assert.match(alone(true), /<div class="ai-task-strip-btn" role="status"><span class="ai-task-strip-text">/, '기다리는 동안은 고리 없음');
    // 차례가 끝난 뒤 백그라운드 작업이 도는 중도 점 대신 고리
    const bg = draw('ko', React.createElement(StatusStrip, { tasks: [{ ...live[0], state: 'running' }], scope: 's6', onOpen() {} }));
    assert.match(bg, /<i class="spin md work"/);
    assert.doesNotMatch(bg, /ai-task-dot/);
    // 보조 에이전트만 돌면 앞 글이 수를 말하고 꼬리는 빠짐, 다른 도구와 함께면 꼬리에
    const { LiveText } = await load('/src/ui/AiSteps.jsx');
    // toolUseId: 그 일을 맡긴 도구 호출(Mac 이 늘 실어 보냄). 첫째가 아래 조각 'a' 와 같은 일
    const agents = [1, 2, 3].map((n) => ({ id: `g${n}`, kind: 'agent', state: 'running', fg: true, title: `일 ${n}`, toolUseId: n === 1 ? 'a' : `u${n}`, startedAt: now, lastAt: now, steps: [] }));
    const tool = (id, group) => ({ id, kind: 'tool', tool: 'x', group, status: 'running' });
    const said = (locale, parts) => draw(locale, React.createElement(TaskBoard, { tasks: agents, heardAt: now }, React.createElement(LiveText, { since: now - 80e3, parts }))).replace(/<[^>]+>/g, '');
    assert.equal(said('ko', [tool('a', 'agent')]), '보조 에이전트 3개가 일하는 중 · 1분 20초');
    assert.equal(said('ko', [tool('a', 'agent'), tool('b', 'command'), tool('c', 'command')]), '명령 2개를 실행하는 중 · 1분 20초 · 보조 에이전트 3개');
    assert.equal(said('en', [tool('a', 'agent')]), '3 sub-agents working · 1m 20s');
    // 다 끝나면 흐린 "끝남" 줄과 닫기, 내 다음 말 뒤에는 사라짐
    const done = [{ ...live[0], state: 'done', endedAt: now - 30e3 }];
    const dim = draw('ko', React.createElement(StatusStrip, { tasks: done, since: now - 600e3, scope: 's2', onOpen() {} }));
    assert.match(dim, /class="ai-task-strip done"/);
    assert.match(dim, /보조 에이전트 1개 끝남/);
    assert.match(dim, /class="ai-task-close"/);
    assert.equal(draw('ko', React.createElement(StatusStrip, { tasks: done, since: now, scope: 's3' })), '');
    const wait = { state: 'scheduled', resetAt: now + 2 * 3600e3 + 13 * 60e3, n: 0, kind: 'five_hour', platform: 'claude', sub: 3 };
    const card = draw('ko', React.createElement(LimitCard, { wait, onAction: () => {} }));
    assert.match(card, /Claude Code 사용 한도에 닿았어요/);
    assert.match(card, /에 이어서 진행해요 · 2시간 13분 남음/);
    assert.match(card, /보조 에이전트 3개도 한도로 멈췄어요/);
    assert.match(card, /이어 가지 않기/);
    assert.match(card, /지금 다시 시도/);
    const old = draw('ko', React.createElement(LimitCard, { wait, onAction: null }));
    assert.doesNotMatch(old, /이어 가지 않기/, '옛 Mac(bad_op)이면 단추 없이 글만');
    assert.match(draw('en', React.createElement(LimitCard, { wait: { ...wait, state: 'confirm' }, onAction: () => {} })), /The limit has reset/);
    assert.match(draw('ko', React.createElement(LimitCard, { wait: { ...wait, state: 'cancelled' } })), /자동으로 이어 가지 않아요/);
    assert.equal(draw('ko', React.createElement(LimitCard, { wait: { ...wait, state: 'running' } })), '');
    // 끝난 차례의 접은 줄에는 꼬리를 두지 않음(도는지는 상태 줄 하나가 알림)
    const parts = [{ id: 'p1', kind: 'tool', tool: 'Agent', label: '보조 에이전트', target: '기준 측정 비교', group: 'agent', status: 'done', startedAt: now - 130e3, task: { id: 'a1', state: 'running' } }, { id: 'p2', kind: 'text', text: '답' }];
    const turn = draw('ko', React.createElement(TaskBoard, { tasks: [{ ...live[0], startedAt: now - 130e3 }], skew: 0 }, React.createElement(TurnParts, { foldKey: 'e1', parts, mode: 'compact' })));
    assert.match(turn, /class="turn-fold-label">기준 측정 비교<\/span>/);
    assert.doesNotMatch(turn, /보조 에이전트 1개 일하는 중/);
  });
});

test('기록 줄(설계 agent-activity P3·P5·D2): 답에 이름 줄 없음, 차례 사이 편집은 다음 답의 바뀐 파일 줄에 합치거나 회색 한 줄, 스스로 이어 답한 차례는 "끝남" 줄', async () => {
  await withVite(async (load) => {
    const { AiEntry } = await load('/src/ui/AiParts.jsx');
    const { TasksOpen } = await load('/src/ui/AiTasks.jsx');
    const { foldBgEdits } = await load('@app/lib/aiTasks.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    const row = (e, locale = 'ko') => draw(locale, React.createElement(TasksOpen.Provider, { value: () => {} }, React.createElement(AiEntry, { e, ai: 'claude', me: { name: '나' } })));
    const edit = (id, files, task) => ({ id, type: 'ai', auto: 'edit', at: '2026-12-20T00:00:00Z', text: 'x', bg: { task, n: files.length, files } });
    const answer = { id: 'a1', type: 'ai', text: '다 고쳤어요', at: '2026-12-20T00:01:00Z', changed: 2, parts: [] };
    // 다음 답에 합침: 바뀐 파일 수에 더하고, 펼치면 "차례 사이에 바뀜"과 묶음 글
    const merged = foldBgEdits([edit('b1', ['a.mjs', 'b.mjs', 'c.mjs'], '폰 점검'), edit('b2', ['d.mjs', 'e.mjs'], '기준 측정'), answer]);
    assert.equal(merged.length, 1);
    const html = row(merged[0]);
    assert.doesNotMatch(html, /ai-head|class="ai-mark"/, '답에는 이름·로고·시각 줄 없음');
    assert.match(html, /class="part-files" aria-label="바뀐 파일 7개"/);
    assert.match(html, /class="part-between"><p>차례 사이에 바뀜<\/p>/);
    assert.doesNotMatch(html, /class="ai-bg-edits"/, '편집 줄은 따로 그리지 않고 카드 안에');
    // 답 없이 남으면(내 말이 먼저) 회색 한 줄
    const grey = foldBgEdits([edit('b1', ['a.mjs', 'b.mjs'], '폰 점검'), { id: 'm', type: 'me', text: '다음' }]);
    assert.equal(grey[0].type, 'bgEdits');
    assert.match(row(grey[0]), /class="ai-bg-edits"[\s\S]*파일 2개가 바뀌었어요<\/span><span> · 폰 점검/);
    assert.match(row(grey[0], 'en'), /2 files changed/);
    // 스스로 이어 답한 차례: 조용한 "끝남" 줄(누르면 작업 시트)
    const auto = row({ id: 'r', type: 'ai', auto: true, autoTask: '폰 점검', text: '이어서 답해요', parts: [] });
    assert.match(auto, /<button type="button" class="ai-auto-note link">[\s\S]*‘폰 점검’ 끝남/);
  });
});
