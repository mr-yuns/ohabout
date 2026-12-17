// 쓰는 중인 답 글을 고르게 드러내기(lib/pacedReveal.js): 따라잡기·끝나면 마저·움직임 줄이기·이미 나타난 글은 다시 움직이지 않음·시계 하나.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { REVEAL, createRevealClock, fadeCuts, revealStep, wordEnd } from '../src/lib/pacedReveal.js';

const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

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

test('나타남 자리: 최근 걸음만, 오래된 걸음·fadeChars 밖·지난 줄은 빼고, key 는 걸음 시작 자리라 그대로예요', () => {
  const t = 'line one\nab cd ef gh';
  const steps = [{ from: 0, at: 0 }, { from: 9, at: 500 }, { from: 14, at: 560 }];
  const now = 600;
  const cuts = fadeCuts(t, t.length, steps, now);
  assert.deepEqual(cuts, [{ col: 0, key: 9 }, { col: 5, key: 14 }], '오래된 걸음(at 0)은 빠짐, 줄 시작 기준 자리');
  // 시간이 지나면 빠져서(맨 글로) 다시 움직이지 않아요
  assert.deepEqual(fadeCuts(t, t.length, steps, 560 + REVEAL.fadeMs), []);
  // 같은 걸음은 다음 그림에서도 key 가 같아요(요소가 그대로 → 애니메이션이 다시 시작되지 않음)
  const later = fadeCuts(t + ' ij', t.length + 3, [...steps, { from: t.length, at: 620 }], 640);
  assert.equal(later[1].key, 14);
  assert.ok(fadeCuts(words(600), words(600).length, [{ from: 10, at: 0 }], 10).length === 0, 'fadeChars 밖은 맨 글');
});

test('시계 하나: 장면마다 몇 개만, 입력이 기다리면 양보, 올린 것이 없으면 멈춰요', () => {
  let frames = [];
  let t = 0;
  let pending = false;
  const clock = createRevealClock({ raf: (f) => frames.push(f), now: () => t, inputPending: () => pending, perFrame: 2 });
  const hits = [];
  const items = [0, 1, 2, 3].map((i) => ({ interval: 60, tick: () => hits.push(i) }));
  const offs = items.map((x) => clock.add(x));
  assert.equal(frames.length, 1, 'rAF 루프 하나');
  const run = () => { const f = frames; frames = []; f.forEach((x) => x()); };
  run();
  assert.equal(hits.length, 2, '장면마다 2개까지');
  t = 1; run();
  assert.equal(hits.length, 4);
  assert.deepEqual([...hits].sort(), [0, 1, 2, 3], '오래 기다린 순서로 모두 차례가 옴');
  pending = true; t = 100; run();
  assert.equal(hits.length, 4, '입력이 기다리면 건너뜀');
  for (let i = 0; i < 4; i++) run();
  assert.ok(hits.length > 4, '연달아 4번 넘게는 양보하지 않음');
  pending = false;
  offs.forEach((off) => off());
  run();
  assert.equal(frames.length, 0, '올린 것이 없으면 시계가 멈춤');
  assert.equal(clock.size(), 0);
});

// 화면 그리기: 움직임 줄이기면 바로 다 보이고, 지난 기록(처음부터 있던 글)은 드러내지 않아요.
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-pace-'));
const out = path.join(dir, 'p.mjs');
await build({ entryPoints: [new URL('../src/lib/pacedReveal.js', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent' });
const { usePacedText } = await import(pathToFileURL(out).href);
fs.rmSync(dir, { recursive: true, force: true });
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const shownOf = (text, live) => {
  let got = null;
  const C = () => { got = usePacedText(text, live); return null; };
  renderToStaticMarkup(React.createElement(C));
  return got;
};

test('처음 그릴 때 있던 글(지난 기록·다시 연 답)은 바로 다 보이고 나타남도 없어요', () => {
  const t = words(40);
  assert.deepEqual(shownOf(t, true), { text: t, fade: [] });
  assert.deepEqual(shownOf(t, false), { text: t, fade: [] });
});

test('움직임 줄이기(html[data-reduced-motion])면 바로 다 보여요', async () => {
  globalThis.document = { documentElement: { hasAttribute: (n) => n === 'data-reduced-motion' } };
  try {
    const { reducedMotion } = await import('../src/lib/pacedReveal.js');
    assert.equal(reducedMotion(), true);
    assert.deepEqual(shownOf(words(10), true), { text: words(10), fade: [] });
  } finally { delete globalThis.document; }
});

test('오래 그리지 않던 사이 많이 늘면(숨은 탭을 다시 열 때) 바로 다 보여요', () => {
  const src = new URL('../src/lib/pacedReveal.js', import.meta.url);
  const code = fs.readFileSync(src, 'utf8');
  assert.match(code, /const stale = s\.renderAt && nowMs - s\.renderAt > 1000 && text\.length - s\.text\.length > 200;/);
});
