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
    const { TaskStrip, LimitCard } = await load('/src/ui/AiTasks.jsx');
    const { TaskBoard, TurnParts } = await load('/src/ui/AiSteps.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    const now = Date.now();
    const live = BOARD.map((x) => ({ ...x, startedAt: now - 60e3, lastAt: now - 8e3 }));
    const strip = draw('ko', React.createElement(TaskStrip, { tasks: live, skew: 0 }));
    assert.match(strip, /class="ai-task-strip"/);
    assert.match(strip, /백그라운드 작업 3개 · 보조 에이전트 2 · 명령 1 · 마지막 활동 8초 전/);
    assert.match(strip, /ai-task-dot wait/, '사람 기다림이 있으면 경고색 점');
    assert.match(draw('en', React.createElement(TaskStrip, { tasks: live })), /3 background tasks · 2 agents · 1 command · Last activity 8s ago/);
    assert.equal(draw('ko', React.createElement(TaskStrip, { tasks: [] })), '');
    const wait = { state: 'scheduled', resetAt: now + 2 * 3600e3 + 13 * 60e3, n: 0, kind: 'five_hour', platform: 'claude', sub: 3 };
    const card = draw('ko', React.createElement(LimitCard, { wait, onAction: () => {} }));
    assert.match(card, /Claude 사용 한도에 닿았어요/);
    assert.match(card, /에 이어서 진행해요 · 2시간 13분 남음/);
    assert.match(card, /보조 에이전트 3개도 한도로 멈췄어요/);
    assert.match(card, /지금 취소/);
    assert.match(card, /지금 다시 시도/);
    const old = draw('ko', React.createElement(LimitCard, { wait, onAction: null }));
    assert.doesNotMatch(old, /지금 취소/, '옛 Mac(bad_op)이면 단추 없이 글만');
    assert.match(draw('en', React.createElement(LimitCard, { wait: { ...wait, state: 'confirm' }, onAction: () => {} })), /The limit has reset. We didn&#x27;t continue while you were away/);
    assert.match(draw('ko', React.createElement(LimitCard, { wait: { ...wait, state: 'cancelled' } })), /자동으로 이어 가지 않아요/);
    assert.equal(draw('ko', React.createElement(LimitCard, { wait: { ...wait, state: 'running' } })), '');
    // 끝난 차례의 보조 AI 줄: 작업판이 돌고 있다고 하면 "돌고 있음 · 경과"와 접은 줄 꼬리
    const parts = [{ id: 'p1', kind: 'tool', tool: 'Agent', label: '보조 에이전트', target: '기준 측정 비교', group: 'agent', status: 'done', startedAt: now - 130e3, task: { id: 'a1', state: 'running' } }, { id: 'p2', kind: 'text', text: '답' }];
    const turn = draw('ko', React.createElement(TaskBoard, { tasks: [{ ...live[0], startedAt: now - 130e3 }], skew: 0 }, React.createElement(TurnParts, { id: 'e1', parts, took: 40e3, answer: true, mode: 'compact' })));
    assert.match(turn, /보조 에이전트 1개 도는 중/);
  });
});
