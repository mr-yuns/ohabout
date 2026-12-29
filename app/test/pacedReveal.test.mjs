// 쓰는 중인 답 글을 고르게 드러내기(lib/pacedReveal.js): 따라잡기·끝나면 마저·움직임 줄이기·이미 나타난 글은 다시 움직이지 않음·시계 하나.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { REVEAL, createRevealClock, fadeCuts, onRevealSettled, revealItem, revealStep, wordEnd } from '../src/lib/pacedReveal.js';

const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

// 첫 시험보다 먼저 준비해요: 시험 사이에서 기다리면 앞의 시험이 끝난 것을 파일의 끝으로 볼 때가 있어요
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-pace-'));
const out = path.join(dir, 'p.mjs');
await build({ entryPoints: [new URL('../src/lib/pacedReveal.js', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent' });
const { usePacedText } = await import(pathToFileURL(out).href);
fs.rmSync(dir, { recursive: true, force: true });
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('단어 끝에서만 멈춰요', () => {
  assert.equal(wordEnd('ab cd ef', 1), 2);
  assert.equal(wordEnd('ab cd ef', 3), 5);
  assert.equal(wordEnd('ab cd ef', 3 + 100), 8);
  assert.equal(wordEnd('ab cd', 3), 5);
  const t = words(50);
  let shown = 0;
  for (let i = 0; i < 10; i++) { shown = revealStep(t, shown, 60, null); assert.ok(shown === t.length || /\s/.test(t[shown]), `${shown}`); }
});

test('고른 흐름이면 늦음 목표(lagMs) 근처로 고르게 따라가고, 크게 뒤처지면 바로 따라잡아요', () => {
  const full = words(600);
  const cps = 0.4; // 글자/ms(초당 400자, 빠른 모델)
  let shown = 0;
  let maxLagMs = 0;
  const deltas = [];
  for (let t = 60; t <= 3000; t += 60) {
    const text = full.slice(0, Math.floor(t * cps));
    const next = revealStep(text, shown, 60, null);
    deltas.push(next - shown);
    shown = next;
    if (t > 600) maxLagMs = Math.max(maxLagMs, (text.length - shown) / cps);
  }
  assert.ok(maxLagMs <= REVEAL.lagMs + 60, `늦음 ${maxLagMs}ms`);
  const steady = deltas.slice(15);
  assert.ok(Math.max(...steady) - Math.min(...steady) <= 12, `걸음 크기가 고름: ${steady}`);
  // maxLag 보다 많이 뒤처지면 한 걸음에 거의 끝까지
  const long = words(1000);
  const next = revealStep(long, 0, 60, null);
  assert.ok(long.length - next <= REVEAL.maxLag / 4 + 6, `${long.length - next}`);
});

test('흐름이 끝나면 endMs 안에 마저 드러나요', () => {
  const t = words(200);
  let shown = 100;
  let left = REVEAL.endMs;
  let ms = 0;
  while (shown < t.length) { shown = revealStep(t, shown, 60, Math.max(0, left)); left -= 60; ms += 60; }
  assert.ok(ms <= REVEAL.endMs + 60, `${ms}ms`);
});

test('나타남 자리: 최근 걸음만(두 단계), 오래된 걸음·fadeChars 밖은 빼고, key 는 걸음 시작 자리라 그대로예요(다시 움직이지 않음)', () => {
  const t = 'line one\nab cd ef gh';
  const steps = [{ from: 0, at: 0 }, { from: 9, at: 500 }, { from: 14, at: 560 }];
  const cuts = fadeCuts(t, t.length, steps, 560);
  assert.deepEqual(cuts, [{ col: 0, key: 9, level: 2 }, { col: 5, key: 14, level: 1 }], '오래된 걸음(at 0)은 빠짐, 줄 시작 기준 자리, 나이로 단계');
  // 시간이 지나면 빠져서(맨 글로) 다시 움직이지 않아요
  assert.deepEqual(fadeCuts(t, t.length, steps, 560 + REVEAL.fadeMs), []);
  // 같은 걸음은 다음 그림에서도 key 가 같고 단계만 나아가요(앞 걸음 글은 다시 옅어지지 않음)
  const later = fadeCuts(t + ' ij', t.length + 3, [...steps, { from: t.length, at: 620 }], 620);
  assert.deepEqual(later.map((c) => [c.key, c.level]), [[14, 2], [t.length, 1]]);
  assert.ok(fadeCuts(words(600), words(600).length, [{ from: 10, at: 0 }], 10).length === 0, 'fadeChars 밖은 맨 글');
});

test('시계 하나: 다음 걸음 때 타이머 하나로 깨어 한 장면에서 같이 진행, 입력이 기다리면 양보, 올린 것이 없으면 아무것도 걸지 않아요', () => {
  let frames = [];
  let timers = [];
  let t = 0;
  let pending = false;
  const clock = createRevealClock({ raf: (f) => frames.push(f), later: (f, ms) => timers.push({ f, ms }), now: () => t, inputPending: () => pending, perFrame: 4 });
  const hits = [];
  const items = [0, 1, 2, 3].map((i) => ({ interval: 60, tick: () => hits.push(i) }));
  const offs = items.map((x) => clock.add(x));
  assert.equal(frames.length, 1, '처음엔 바로 한 장면');
  const run = () => { const f = frames; frames = []; f.forEach((x) => x()); };
  run();
  assert.equal(hits.length, 4, '때가 된 답 넷을 한 장면에서');
  assert.equal(frames.length, 0, '장면마다 rAF 를 걸어 두지 않음');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 60, '다음 걸음 때까지 타이머 하나');
  t = 60; timers.shift().f();
  pending = true; run();
  assert.equal(hits.length, 4, '입력이 기다리면 건너뜀');
  for (let i = 0; i < 4; i++) run();
  assert.equal(hits.length, 8, '연달아 4번 넘게는 양보하지 않음');
  pending = false;
  offs.forEach((off) => off());
  frames = []; timers = [];
  clock.add({ interval: 60, tick: () => {} })();
  run();
  assert.equal(clock.size(), 0);
  assert.equal(frames.length + timers.length, 0, '올린 것이 없으면 아무것도 걸지 않음');
});

// 화면 그리기: 움직임 줄이기면 바로 다 보이고, 지난 기록(처음부터 있던 글)은 드러내지 않아요.
const shownOf = (text, live) => {
  let got = null;
  const C = () => { got = usePacedText(text, live); return null; };
  renderToStaticMarkup(React.createElement(C));
  return got;
};

test('걸음 간격이 다른 답(비싼 답)도 다음 걸음은 같은 박자 격자 위라 함께 나아가요(장면이 늘지 않음)', () => {
  let frames = [];
  let t = 5;
  const timers = [];
  const clock = createRevealClock({ raf: (f) => frames.push(f), later: (f, ms) => timers.push({ f, ms }), now: () => t, inputPending: () => false, perFrame: 4 });
  const a = { interval: 60, tick: () => {} };
  const b = { interval: 130, tick: () => {} };
  clock.add(a); clock.add(b);
  assert.equal(frames.length, 0, '새 답도 다음 격자 때(60ms)에 시작');
  assert.deepEqual(timers.map((x) => x.ms), [55]);
  t = 60; timers.shift().f();
  frames.splice(0).forEach((f) => f());
  assert.equal(a.due % REVEAL.stepMs, 0);
  assert.equal(b.due % REVEAL.stepMs, 0);
  assert.ok(a.due >= 120 && b.due >= 190);
});

test('처음 그릴 때 있던 글(지난 기록·다시 연 답)은 바로 다 보이고 나타남도 없어요', () => {
  const t = words(40);
  assert.equal(shownOf(t, true).text, t);
  assert.equal(shownOf(t, false).text, t);
});

test('움직임 줄이기(html[data-reduced-motion])면 바로 다 보여요', async () => {
  globalThis.document = { documentElement: { hasAttribute: (n) => n === 'data-reduced-motion' } };
  try {
    const { reducedMotion } = await import('../src/lib/pacedReveal.js');
    assert.equal(reducedMotion(), true);
    assert.equal(shownOf(words(10), true).text, words(10));
  } finally { delete globalThis.document; }
});

test('오래 그리지 않던 사이 많이 늘면(숨은 탭을 다시 열 때) 바로 다 보여요', () => {
  const src = new URL('../src/lib/pacedReveal.js', import.meta.url);
  const code = fs.readFileSync(src, 'utf8');
  assert.match(code, /const stale = s\.renderAt && nowMs - s\.renderAt > 1000 && text\.length - s\.text\.length > 200;/);
});

test('막 드러난 단어의 두 단계 불투명도는 디자인 토큰(--reveal-dim-1·2)이에요', () => {
  const tokens = fs.readFileSync(new URL('../src/theme/tokens.css', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(tokens, /--reveal-dim-1: \.35;/);
  assert.match(tokens, /--reveal-dim-2: \.7;/);
  assert.match(css, /\.ai-word-in\[data-l="1"\] \{ opacity: var\(--reveal-dim-1\); \}/);
  assert.match(css, /\.ai-word-in\[data-l="2"\] \{ opacity: var\(--reveal-dim-2\); \}/);
});

test('시계: 기다리는 타이머보다 이른 답이 올라오면 그 답 때에 맞춰 다시 걸어요', () => {
  let t = 0;
  let frames = [];
  const timers = new Map();
  let id = 0;
  const clock = createRevealClock({ raf: (f) => frames.push(f), later: (f, ms) => { timers.set(++id, { f, ms }); return id; }, cancel: (x) => timers.delete(x), now: () => t, inputPending: () => false });
  const hits = [];
  clock.add({ interval: 400, due: 400, tick: () => hits.push('slow') });
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, 400);
  t = 10;
  clock.add({ interval: 60, tick: () => hits.push('new') }); // 다음 격자 때(60)
  assert.equal(timers.size, 1, '늦은 타이머는 거두고 새로 하나');
  assert.equal([...timers.values()][0].ms, 50);
  t = 60; [...timers.values()][0].f(); timers.clear();
  assert.equal(frames.length, 1, '새 답은 그 때의 장면에서');
  frames.splice(0).forEach((f) => f());
  assert.deepEqual(hits, ['new']);
  assert.equal(timers.size, 1, '다시 가장 이른 걸음 때까지 타이머 하나');
});

test('드러내기가 끝나면(다 드러나고 나타남도 끝) 알려서, 열린 찾기가 마지막 단어까지 다시 훑어요', () => {
  const text = words(40);
  const s = { shown: 0, at: 0, endAt: 0, now: 0, steps: [], interval: 60, text, live: false, item: null, off: null };
  let bumps = 0;
  let settled = 0;
  const stop = onRevealSettled(() => settled++);
  const item = revealItem(s, () => bumps++);
  s.item = item;
  for (let t = 60; t <= 2000 && s.item; t += 60) { item.tick(t); if (s.shown < text.length) assert.equal(settled, 0); }
  stop();
  assert.equal(s.shown, text.length);
  assert.equal(s.item, null);
  assert.equal(settled, 1, '끝날 때 한 번');
  assert.ok(bumps > 0);
  const chat = fs.readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /onRevealSettled\(bumpRevealDone\)/);
  assert.match(chat, /highlightNames, revealDone\]\)/);
});
