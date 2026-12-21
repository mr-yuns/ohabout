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
  r.queue = { steer: (scope, id) => call('queue.steer', { scope, id }) };
  return r;
}

test('범위 상태의 steer 와 대기 요청 수(queue 이벤트·watch)를 받아 들고, 첫 대기 요청 지금 보내기는 queue.steer 로', async () => {
  const remote = fakeRemote();
  remote.replies['solo.watch'] = { scope: { kind: 'solo', key: 'k' }, live: null, queued: 2, queueSteer: true, queueNext: 'q1', activity: null, extra: { steer: 'now', at: Date.now() } };
  remote.replies['solo.history'] = { entries: [], cursor: null };
  const feed = new ScopeFeed({ remote, room: new Emitter(), scope: { kind: 'solo', key: 'k' }, timers });
  feed.start();
  await settle();
  assert.deepEqual([feed.state.queued, feed.state.queueSteer, feed.state.queueNext, feed.state.extra.steer], [2, true, 'q1', 'now']);
  // 첫 대기 요청 지금 보내기는 본 첫 요청 번호를 실어 보냄
  remote.replies['queue.steer'] = { steered: true };
  assert.deepEqual(await feed.steerQueued(), { steered: true, changed: false });
  remote.replies['queue.steer'] = { steered: false, changed: true };
  assert.deepEqual(await feed.steerQueued(), { steered: false, changed: true }, '그사이 첫 요청이 바뀜(알리지 않음)');
  assert.deepEqual(remote.calls.filter((c) => c.op === 'queue.steer').map((c) => c.args.id), ['q1', 'q1']);
  remote.calls.length = 0;
  remote.emit('queue', { scope: { kind: 'solo', key: 'k' }, queued: 1 });
  assert.deepEqual([feed.state.queued, feed.state.queueSteer, feed.state.queueNext], [1, false, '']);
  remote.emit('queue', { scope: { kind: 'solo', key: 'other' }, queued: 9, queueSteer: true });
  assert.equal(feed.state.queued, 1, '다른 범위의 것은 무시');
  remote.emit('extra', { scope: { kind: 'solo', key: 'k' }, extra: { steer: 'plan' } });
  assert.equal(feed.state.extra.steer, 'plan');
  remote.emit('extra', { scope: { kind: 'solo', key: 'k' }, extra: {} });
  assert.equal(feed.state.extra.steer, undefined, '통로가 닫히면 끝난 뒤 보내기로');
  // 옛 Mac(steer·queueSteer 없음)
  assert.deepEqual(extraOf({ steer: 'x' }).extra, { tasks: [], wait: null });
  assert.deepEqual(queueOf({ queued: 3 }), { queued: 3, queueSteer: false, queueNext: '', queueAi: '' });
  remote.replies['queue.steer'] = { steered: false };
  assert.deepEqual(await feed.steerQueued(), { steered: false, changed: false });
  // 번호를 모르면(옛 Mac 의 대기 줄) 번호 없이 보내 Mac 이 지금의 첫 요청을 넣어요
  assert.deepEqual(remote.calls.filter((c) => c.op === 'queue.steer').map((c) => [c.args.scope, c.args.id]), [[{ kind: 'solo', key: 'k' }, '']]);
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
  assert.match(bridge, /this\.queue = \{ steer: \(scope, id = ''\) => this\.request\('queue\.steer', \{ \.\.\.scopeArgs\(scope\), \.\.\.\(id \? \{ id \} : \{\}\) \}\) \};/);
  assert.equal(remoteAiScope('queue.steer', { key: 'claude:k' }), 'private');
  assert.equal(remoteAiScope('queue.steer', { roomId: 3 }), 'workspace');
});

test('화면: Mac 의 info.steer 이고 일하는 중일 때만 지금 끼워 넣고(첨부 없는 글), 끼워 넣을 수 없으면 안내 글이 "끝난 뒤 보내요"', () => {
  const ui = read('src/ui/AiParts.jsx');
  assert.match(ui, /return \{ limits, sid: shown\.sid, steer: shown\.info\?\.steer === true \};/);
  assert.match(ui, /const steerMode = attach\.steer && s\.busy \? s\.extra\.steer \|\| '' : '';/);
  assert.match(ui, /const now = !!steerMode && !att;/);
  assert.match(ui, /else if \(!r\?\.idle\) toast\(t\('ai\.steerFallback'\)\);/); // 차례가 막 끝나 Mac 이 바로 보냈으면(idle) 알리지 않음
  assert.match(ui, /if \(promotingRef\.current\) return;/); // [지금 보내기]는 보내는 동안 한 번만
  assert.match(ui, /const shownPlaceholder = !s\.busy \? placeholder : steerMode === 'plan' \? t\('mobile\.aiParts\.planFeedback'\) : steerMode \? placeholder : t\('ai\.chat\.busyAfter'\);/);
  assert.match(ui, /const queueFits = s\.queueSteer && steerFits\(\{ canSteer: true, steerAi: s\.queueAi \}, s\.extra\);/);
  assert.match(ui, /const queueAction = steerMode && queueFits \?/);
  // 실패 줄 다시 보내기·변경 사항 시트의 보내기는 예전처럼(입력칸의 보내기만 지금 보내기)
  assert.match(ui, /onSend=\{composerSend\}/);
  assert.match(ui, /send\(e\.text\)\.catch/);
  assert.match(ui, /\[e\.steered && t\('ai\.chat\.steered'\), e\.scheduled && t\('ai\.chat\.scheduledRun'\), when\]\.filter\(Boolean\)\.join\(' · '\)/);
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

test('대기 줄의 [지금 보내기]는 보내는 동안 눌리지 않음(pending)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { AiComposer } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
    const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
    const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AiComposer, { busy: true, queued: 1, onSend() {}, onStop() {}, toast() {}, queueAction: { label: '지금 보내기', pending: true, run() {} } })));
    assert.match(html, /<button type="button" class="link-btn" disabled="">지금 보내기<\/button>/);
  } finally { await server.close(); }
});

test('대기 요청의 플랫폼이 지금 통로와 다르면 처음부터 [지금 보내기] 없이(Mac 대기 줄과 같은 공용 steerFits)', async () => {
  const { steerFits } = await import('../../app/src/lib/aiParts.js');
  const remote = fakeRemote();
  remote.replies['solo.watch'] = { scope: { kind: 'solo', key: 'k' }, live: null, queued: 1, queueSteer: true, queueNext: 'q1', queueAi: 'claude', activity: null, extra: { steer: 'now', steerAi: 'codex', at: Date.now() } };
  remote.replies['solo.history'] = { entries: [], cursor: null };
  const feed = new ScopeFeed({ remote, room: new Emitter(), scope: { kind: 'solo', key: 'k' }, timers });
  feed.start();
  await settle();
  const fits = () => feed.state.queueSteer && steerFits({ canSteer: true, steerAi: feed.state.queueAi }, feed.state.extra);
  assert.deepEqual([feed.state.queueAi, feed.state.extra.steerAi], ['claude', 'codex']);
  assert.equal(fits(), false, '플랫폼이 다르면 끝난 뒤 보내요');
  remote.emit('extra', { scope: { kind: 'solo', key: 'k' }, extra: { steer: 'now', steerAi: 'claude' } });
  assert.equal(fits(), true, '같은 플랫폼이면 지금 보내기');
  remote.emit('queue', { scope: { kind: 'solo', key: 'k' }, queued: 1, queueSteer: true, queueNext: 'q2', queueAi: 'codex' });
  assert.equal(fits(), false, '새 첫 요청의 플랫폼으로 다시 견줘요');
  // 옛 Mac(플랫폼을 보내지 않음)은 예전처럼 queueSteer 만 봐요
  remote.emit('queue', { scope: { kind: 'solo', key: 'k' }, queued: 1, queueSteer: true, queueNext: 'q3' });
  remote.emit('extra', { scope: { kind: 'solo', key: 'k' }, extra: { steer: 'now' } });
  assert.equal(fits(), true);
  // 지금 하는 일이 받지 않으면(steer 없음) steerAi 도 싣지 않아요
  assert.deepEqual(extraOf({ steerAi: 'codex' }).extra, { tasks: [], wait: null });
  feed.stop();
});
