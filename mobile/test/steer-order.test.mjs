// 일하는 중에 끼워 넣은 내 말(steered)을 보낸 자리에(Mac 과 같은 규칙, @app/lib/steerOrder.js): 끝난 차례·일하는 중 진행 칸·옛 Mac 자료.
// Mac 이 보내는 모양(폰 쪽 조각 번호 p1…·답 줄의 steers·내 말의 streamId·afterPart)을 직접 만들어 씁니다(app/electron 을 가져오지 않음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Emitter } from '@core/index.mjs';
import { ScopeFeed } from '../src/ui/aiFeed.js';
import { placeSteers, liveSegments } from '@app/lib/steerOrder.js';
import { foldBgEdits } from '@app/lib/aiTasks.js';
import { tick } from './support/fakes.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };
const tool = (id, target) => ({ id, kind: 'tool', tool: 'Read', label: '읽기', target, group: 'read', status: 'done' });
const types = (rows) => rows.map((e) => `${e.type}:${e.id}`);

const FIRST = { id: 'm1', type: 'me', text: '첫 요청', at: '2026-12-21T03:00:00Z' };
const STEER = { id: 's1', type: 'me', text: '테스트도 돌려 줘', steered: true, streamId: 'c1', afterPart: 'x2', at: '2026-12-21T03:00:20Z' };
// Mac 이 보낸 답 줄: 조각 번호는 이 차례 안에서 새로 매김(p1…), 자리는 그 번호로(steers)
const ANSWER = { id: 'a1', type: 'ai', text: '다 했어요', at: '2026-12-21T03:01:00Z', took: 60e3, steers: [{ id: 's1', after: 'p2' }],
  parts: [tool('p1', 'a.js'), { id: 'p2', kind: 'text', text: '먼저 읽었어요' }, tool('p3', 'test.js')] };

test('끝난 차례: 그때까지 한 일 → 끼워 넣은 말 → 그 뒤의 일·답(폰 쪽 번호의 steers), 옛 Mac 자료는 예전처럼', () => {
  const { rows } = placeSteers(foldBgEdits([FIRST, STEER, ANSWER]));
  assert.deepEqual(types(rows), ['me:m1', 'aiSteps:a1~0', 'me:s1', 'ai:a1']);
  assert.deepEqual(rows[1].parts.map((p) => p.id), ['p1', 'p2']);
  assert.deepEqual(rows[3].parts.map((p) => p.id), ['p3']);
  assert.equal(rows[1].took, 20e3);
  assert.equal(rows[3].took, 40e3);
  // 여러 번 끼워 넣기
  const two = placeSteers([FIRST, STEER, { ...STEER, id: 's2', text: '하나 더' }, { ...ANSWER, steers: [{ id: 's1', after: 'p1' }, { id: 's2', after: 'p2' }] }]).rows;
  assert.deepEqual(types(two), ['me:m1', 'aiSteps:a1~0', 'me:s1', 'aiSteps:a1~1', 'me:s2', 'ai:a1']);
  // 조각이 하나도 없을 때 끼워 넣음(after '')
  assert.deepEqual(types(placeSteers([FIRST, STEER, { ...ANSWER, steers: [{ id: 's1', after: '' }] }]).rows), ['me:m1', 'me:s1', 'ai:a1']);
  // 옛 Mac(자리 칸 없음): 같은 배열 그대로
  const old = [FIRST, { id: 's1', type: 'me', text: '덧붙임', steered: true }, { id: 'a1', type: 'ai', text: '답', parts: ANSWER.parts }];
  assert.equal(placeSteers(old).rows, old);
});

async function withVite(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}

test('그린 순서: 끝난 차례와 일하는 중 진행 칸 모두 끼워 넣은 말이 그 자리에(ko·en)', async () => {
  await withVite(async (load) => {
    const { AiEntry, LiveCard } = await load('/src/ui/AiParts.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const steer = await load('@app/lib/steerOrder.js');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    const me = { name: '나' };
    const list = (rows, locale = 'ko') => draw(locale, React.createElement(React.Fragment, null, rows.map((e) => React.createElement(AiEntry, { key: e.id, e, ai: 'claude', me }))));
    const before = (html, a, b) => { const i = html.indexOf(a); const j = html.indexOf(b); assert.ok(i >= 0 && j >= 0 && i < j, `${a} 가 ${b} 보다 위`); };
    // 간단히 보기: 묶음마다 쓴 글은 그대로, 일은 한 줄. 걸린 시간은 답 아래에
    const done = list(steer.placeSteers([FIRST, STEER, ANSWER]).rows);
    before(done, '첫 요청', 'a.js');
    before(done, 'a.js', '먼저 읽었어요');
    before(done, '먼저 읽었어요', '테스트도 돌려 줘');
    before(done, '테스트도 돌려 줘', 'test.js');
    before(done, 'test.js', '다 했어요');
    before(done, '다 했어요', '40초');
    assert.match(done, /<time class="ai-when">[^<]+<\/time><div class="ai-bubble selectable"><span class="ai-bubble-text">테스트도 돌려 줘/); // 시각은 말풍선 왼쪽 아래
    assert.match(done, /<span class="ai-meta">진행 중에 보냄<\/span>/);
    assert.equal((done.match(/class="turn-fold"/g) || []).length, 2);
    assert.match(list(steer.placeSteers([FIRST, STEER, ANSWER]).rows, 'en'), /Sent while working/);
    // 일하는 중: 진행 칸이 그 말 앞뒤로 나뉨
    const live = { on: true, streamId: 'c1', since: Date.now() - 5000, dropped: 0, parts: [tool('x1', 'a.js'), tool('x2', 'b.js'), tool('x3', 'c.js')] };
    const placed = steer.placeSteers([FIRST, STEER], { liveStreamId: live.streamId });
    assert.deepEqual(types(placed.rows), ['me:m1']);
    const card = draw('ko', React.createElement(LiveCard, { ai: 'claude', live, activity: null, me, steered: placed.live }));
    before(card, '파일 2개 읽음', '테스트도 돌려 줘');
    before(card, '테스트도 돌려 줘', 'c.js');
    assert.equal((card.match(/ai-row ai live/g) || []).length, 2);
    // 끼워 넣은 말이 없으면 예전 그대로(카드 하나)
    const plain = draw('ko', React.createElement(LiveCard, { ai: 'claude', live, activity: null, me }));
    assert.equal((plain.match(/ai-row ai live/g) || []).length, 1);
    assert.doesNotMatch(plain, /테스트도/);
    assert.deepEqual(liveSegments(live.parts, null).length, 1);
    // 자리 조각이 폰이 받지 않은(앞에서 뺀) 조각이면 맨 앞(끝난 줄의 규칙과 같게), "앞의 N단계 생략"은 말풍선 위
    const cut = { ...live, dropped: 70, droppedIds: new Set(['x0']) };
    const early = steer.placeSteers([FIRST, { ...STEER, afterPart: 'x0' }], { liveStreamId: 'c1' });
    const cutCard = draw('ko', React.createElement(LiveCard, { ai: 'claude', live: cut, activity: null, me, steered: early.live }));
    before(cutCard, '앞의 단계 70개는 숨겼어요', '테스트도 돌려 줘');
    before(cutCard, '테스트도 돌려 줘', '파일 3개 읽음');
    // 끝난 줄: 첫 자리가 뺀 단계 안이면 일 없이 생략 줄만 말풍선 위에
    const doneCut = steer.placeSteers([FIRST, STEER, { ...ANSWER, partsDropped: 70, counts: { read: 70 }, steers: [{ id: 's1', after: '' }] }]).rows;
    assert.deepEqual(types(doneCut), ['me:m1', 'aiSteps:a1~0', 'me:s1', 'ai:a1']);
    const cutHtml = list(doneCut);
    before(cutHtml, '앞의 단계 70개는 숨겼어요', '테스트도 돌려 줘');
    before(cutHtml, '테스트도 돌려 줘', 'test.js');
    // 답이 여럿(Mac 이 판단한 shownFrom): 앞 묶음에 보인 첫 답은 마지막 줄에 다시 그리지 않음, 복사는 원래 글(copyRow(e.text))
    const A = '먼저 읽었어요';
    const multi = list(steer.placeSteers([FIRST, STEER, { ...ANSWER, text: `${A}\n\n다 했어요`, shownFrom: A.length + 2 }]).rows);
    assert.equal((multi.match(/먼저 읽었어요/g) || []).length, 1);
    before(multi, '테스트도 돌려 줘', '다 했어요');
    // 잘린 첫 답(hideParts): 앞 묶음에서 빼고 마지막 줄에 전체
    const hid = list(steer.placeSteers([FIRST, STEER, { ...ANSWER, text: `${A} 전체 글\n\n다 했어요`, hideParts: ['p2'] }]).rows);
    before(hid, '테스트도 돌려 줘', '먼저 읽었어요 전체 글');
    assert.equal((hid.match(/먼저 읽었어요/g) || []).length, 1);
  });
});

test('진행 모양에 그 차례(streamId)를 실어 화면이 끼워 넣은 말의 자리를 찾음', async () => {
  const remote = new Emitter();
  remote.macs = [{ sid: 'a'.repeat(24), device: 'MacBook', online: true }];
  Object.defineProperty(remote, 'mac', { get() { return remote.macs[0]; } });
  const replies = {
    'solo.watch': { scope: { kind: 'solo', key: 'k' }, live: { streamId: 'c1', parts: [tool('x1', 'a.js')], startedAt: Date.now(), partsDropped: 1, droppedIds: ['x0'] }, queued: 0, activity: null },
    'solo.history': { entries: [FIRST, STEER], cursor: null },
  };
  remote.solo = { history: () => Promise.resolve(replies['solo.history']), watch: () => Promise.resolve(replies['solo.watch']), unwatch: () => Promise.resolve(), send: () => Promise.resolve(), stop: () => Promise.resolve() };
  const feed = new ScopeFeed({ remote, room: new Emitter(), scope: { kind: 'solo', key: 'k' }, timers: { set: () => 1, clear: () => {} } });
  feed.start();
  await settle();
  assert.equal(feed.state.live.streamId, 'c1');
  assert.ok(feed.state.live.droppedIds.has('x0'), '앞에서 뺀 조각 번호도 진행 모양에');
  const placed = placeSteers(feed.state.entries, { liveStreamId: feed.state.live.on ? feed.state.live.streamId : null });
  assert.deepEqual(types(placed.rows), ['me:m1']);
  assert.equal(placed.live[0].entry.id, 's1');
  feed.stop();
});
