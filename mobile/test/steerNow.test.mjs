// 폰의 일하는 중 지금 보내기(끼워 넣기): Mac 의 info.steer 일 때만 입력칸의 보내기가 now 로 가고, 대기 줄에 [지금 보내기],
// 승인을 기다리는 동안 끼워 넣으면 승인 칸 밑 한 줄. 옛 Mac(info.steer 없음)은 예전처럼 늘 대기열. 가짜 remote·소스로 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Emitter } from '@core/index.mjs';
import { remoteAiScope } from '@core/remote.mjs';
import { ScopeFeed, extraOf, queueOf } from '../src/ui/aiFeed.js';
import { tick } from './support/fakes.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };
const timers = { set: () => 1, clear: () => {} };

function fakeRemote() {
  const r = new Emitter();
  r.macs = [{ sid: 'a'.repeat(24), device: 'MacBook', online: true }];
  Object.defineProperty(r, 'mac', { get() { return r.macs[0]; } });
  r.calls = [];
  r.replies = {};
  const call = (op, args = {}) => { r.calls.push({ op, args }); const v = r.replies[op]; return Promise.resolve(typeof v === 'function' ? v(args) : v); };
  r.solo = { history: () => call('solo.history'), watch: (key) => call('solo.watch', { key }), unwatch: () => call('unwatch'), send: (key, text, o) => call('solo.send', { key, text, o }), stop: () => call('solo.stop') };
  r.room = { log: () => call('room.log'), watch: () => call('room.watch'), unwatch: () => call('unwatch'), ask: (roomId, text, o) => call('room.ask', { roomId, text, o }), stop: () => call('room.stop') };
  r.tasks = { stop: () => call('task.stop') };
  r.wait = { action: () => call('wait.x') };
  r.queue = { steer: (scope) => call('queue.steer', { scope }) };
  return r;
}

test('범위 상태의 steer 와 대기 요청 수(queue 이벤트·watch)를 받아 들고, 첫 대기 요청 지금 보내기는 queue.steer 로', async () => {
  const remote = fakeRemote();
  remote.replies['solo.watch'] = { scope: { kind: 'solo', key: 'k' }, live: null, queued: 2, queueSteer: true, activity: null, extra: { steer: 'now', at: Date.now() } };
  remote.replies['solo.history'] = { entries: [], cursor: null };
  const feed = new ScopeFeed({ remote, room: new Emitter(), scope: { kind: 'solo', key: 'k' }, timers });
  feed.start();
  await settle();
  assert.deepEqual([feed.state.queued, feed.state.queueSteer, feed.state.extra.steer], [2, true, 'now']);
  remote.emit('queue', { scope: { kind: 'solo', key: 'k' }, queued: 1 });
  assert.deepEqual([feed.state.queued, feed.state.queueSteer], [1, false]);
  remote.emit('queue', { scope: { kind: 'solo', key: 'other' }, queued: 9, queueSteer: true });
  assert.equal(feed.state.queued, 1, '다른 범위의 것은 무시');
  remote.emit('extra', { scope: { kind: 'solo', key: 'k' }, extra: { steer: 'plan' } });
  assert.equal(feed.state.extra.steer, 'plan');
  remote.emit('extra', { scope: { kind: 'solo', key: 'k' }, extra: {} });
  assert.equal(feed.state.extra.steer, undefined, '통로가 닫히면 끝난 뒤 보내기로');
  // 옛 Mac(steer·queueSteer 없음)
  assert.deepEqual(extraOf({ steer: 'x' }).extra, { tasks: [], wait: null });
  assert.deepEqual(queueOf({ queued: 3 }), { queued: 3, queueSteer: false });
  remote.replies['queue.steer'] = { steered: true };
  assert.equal(await feed.steerQueued(), true);
  remote.replies['queue.steer'] = { steered: false };
  assert.equal(await feed.steerQueued(), false);
  assert.deepEqual(remote.calls.filter((c) => c.op === 'queue.steer').map((c) => c.args.scope), [{ kind: 'solo', key: 'k' }, { kind: 'solo', key: 'k' }]);
  // 보내기는 Mac 의 답({ steered }·{ queued })을 돌려줘 화면이 알릴 수 있게
  remote.replies['solo.send'] = { steered: true };
  assert.deepEqual(await feed.send('이것도', { now: true }), { steered: true });
  assert.deepEqual(remote.calls.find((c) => c.op === 'solo.send').args.o, { now: true });
  feed.stop();
});

test('다리: now 는 줄 때만 실어 보내고(옛 화면·첨부 보내기는 그대로), queue.steer 는 홈 대화 private·채널 workspace 동의를 받아요', () => {
  const bridge = read('src/bridge/remote.js');
  assert.match(bridge, /this\.request\('solo\.send', \{ key, text, \.\.\.attachArgs\(o\), \.\.\.\(o\.now === true \? \{ now: true \} : \{\}\) \}\)/);
  assert.match(bridge, /this\.request\('room\.ask', \{ roomId, text, \.\.\.attachArgs\(o\), \.\.\.\(o\.now === true \? \{ now: true \} : \{\}\) \}\)/);
  assert.match(bridge, /this\.queue = \{ steer: \(scope\) => this\.request\('queue\.steer', scopeArgs\(scope\)\) \};/);
  assert.equal(remoteAiScope('queue.steer', { key: 'claude:k' }), 'private');
  assert.equal(remoteAiScope('queue.steer', { roomId: 3 }), 'workspace');
});

test('화면: Mac 의 info.steer 이고 일하는 중일 때만 지금 끼워 넣고(첨부 없는 글), 끼워 넣을 수 없으면 안내 글이 "끝난 뒤 보내요"', () => {
  const ui = read('src/ui/AiParts.jsx');
  assert.match(ui, /return \{ limits, sid: shown\.sid, steer: shown\.info\?\.steer === true \};/);
  assert.match(ui, /const steerMode = attach\.steer && s\.busy \? s\.extra\.steer \|\| '' : '';/);
  assert.match(ui, /const now = !!steerMode && !att;/);
  assert.match(ui, /else toast\(t\('ai\.steerFallback'\)\);/);
  assert.match(ui, /const shownPlaceholder = !s\.busy \? placeholder : steerMode === 'plan' \? t\('mobile\.aiParts\.planFeedback'\) : steerMode \? placeholder : t\('ai\.chat\.busyAfter'\);/);
  assert.match(ui, /const queueAction = steerMode && s\.queueSteer \?/);
  // 실패 줄 다시 보내기·변경 사항 시트의 보내기는 예전처럼(입력칸의 보내기만 지금 보내기)
  assert.match(ui, /onSend=\{composerSend\}/);
  assert.match(ui, /send\(e\.text\)\.catch/);
  assert.match(ui, /e\.steered \? \[t\('ai\.chat\.steered'\), when\]\.filter\(Boolean\)\.join\(' · '\) : when/);
  assert.match(read('src/ui/AiSteps.jsx'), /\{note \? <p className="ai-queued" role="status">\{note\}<\/p> : null\}/);
});

test('대기 줄의 [지금 보내기]: 있는 부품(글자 단추)으로 그리고 ko·en 글', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { AiComposer } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
    const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
    const { setLocale, t } = await server.ssrLoadModule('@core/i18n/index.mjs');
    const draw = (locale, props) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(AiComposer, { busy: true, queued: 1, onSend() {}, onStop() {}, toast() {}, ...props }))); } finally { setLocale('ko'); } };
    setLocale('ko');
    const ko = draw('ko', { queueAction: { label: t('mobile.aiParts.sendQueuedNow'), run() {} } });
    assert.match(ko, /보낸 요청 1개가 차례를 기다려요 · <button type="button" class="link-btn">지금 보내기<\/button>/);
    setLocale('en');
    const en = draw('en', { queueAction: { label: t('mobile.aiParts.sendQueuedNow'), run() {} } });
    assert.match(en, /waiting its turn · <button type="button" class="link-btn">Send now<\/button>/);
    setLocale('ko');
    assert.doesNotMatch(draw('ko', {}), /link-btn/, '옛 Mac·끼워 넣을 수 없으면 단추 없음');
  } finally { await server.close(); }
});
