// 도는 표시 멈추기(lib/motionPause.js): 숨으면 html[data-page-hidden], 화면 밖이면 그 요소에 data-offscreen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diffTargets, installMotionPause, MOTION_SELECTOR, SCAN_MS } from '../src/lib/motionPause.js';

// 아주 작은 가짜 요소: matches 는 class 이름 하나로만 봐요.
function el(cls, kids = []) {
  const attrs = new Map();
  const node = {
    nodeType: 1, cls, kids,
    matches: (sel) => sel.split(',').map((x) => x.trim().slice(1)).includes(node.cls),
    querySelectorAll: (sel) => kids.flatMap((k) => [...(k.matches(sel) ? [k] : []), ...k.querySelectorAll(sel)]),
    toggleAttribute: (n, on) => { if (on) attrs.set(n, ''); else attrs.delete(n); return on; },
    hasAttribute: (n) => attrs.has(n),
    removeAttribute: (n) => attrs.delete(n),
  };
  return node;
}

test('diffTargets: 새로 지켜볼 것과 놓을 것을 골라요', () => {
  const a = {}, b = {}, c = {};
  assert.deepEqual(diffTargets(new Set([a, b]), new Set([b, c])), { add: [c], drop: [a] });
  assert.deepEqual(diffTargets(new Set(), new Set()), { add: [], drop: [] });
  assert.match(MOTION_SELECTOR, /\.spin/);
  assert.match(MOTION_SELECTOR, /\.ai-shimmer/);
});

test('installMotionPause: 숨음은 html 표시, 화면 밖은 요소 표시, DOM 이 바뀌면 모아서 한 번 훑어요', () => {
  const spin = el('spin'), later = el('sk');
  const body = el('body', [el('row', [spin])]);
  const root = el('html');
  const listeners = {};
  const doc = { documentElement: root, body, hidden: false, addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: (n) => { delete listeners[n]; } };
  const observed = new Set();
  let ioCb, moCb, moOpts;
  const timers = [];
  class IO { constructor(cb) { ioCb = cb; } observe(x) { observed.add(x); } unobserve(x) { observed.delete(x); } disconnect() { observed.clear(); } }
  class MO { constructor(cb) { moCb = cb; } observe(_t, o) { moOpts = o; } disconnect() {} }
  const stop = installMotionPause({ doc, IO, MO, later: (f, ms) => { timers.push({ f, ms }); return timers.length; }, cancel: () => {} });
  assert.ok(observed.has(spin), '처음 있던 스피너를 지켜봐요');
  assert.deepEqual(moOpts, { childList: true, subtree: true }, 'class 바뀜은 지켜보지 않아요(바뀔 때마다 부르면 비쌈)');
  assert.equal(root.hasAttribute('data-page-hidden'), false);
  doc.hidden = true; listeners.visibilitychange();
  assert.equal(root.hasAttribute('data-page-hidden'), true, '창이 숨으면 html 에 표시');
  doc.hidden = false; listeners.visibilitychange();
  assert.equal(root.hasAttribute('data-page-hidden'), false);
  ioCb([{ target: spin, isIntersecting: false }]);
  assert.equal(spin.hasAttribute('data-offscreen'), true, '화면 밖이면 멈춤 표시');
  ioCb([{ target: spin, isIntersecting: true }]);
  assert.equal(spin.hasAttribute('data-offscreen'), false, '다시 보이면 표시를 뗌');
  // 새 뼈대가 붙고 스피너가 떨어짐: 바뀔 때마다가 아니라 한 번만 훑기를 예약해요.
  body.kids.splice(0, 1, el('wrap', [later]));
  moCb([]); moCb([]); moCb([]);
  assert.equal(timers.length, 1, '여러 번 바뀌어도 훑기는 한 번');
  assert.equal(timers[0].ms, SCAN_MS);
  assert.ok(observed.has(spin) && !observed.has(later), '훑기 전에는 그대로');
  timers[0].f();
  assert.ok(observed.has(later), '새로 붙은 뼈대도 지켜봐요');
  assert.equal(observed.has(spin), false, '떨어진 요소는 놓아요');
  moCb([]);
  assert.equal(timers.length, 2, '훑은 뒤에 또 바뀌면 다시 예약');
  stop();
  assert.equal(listeners.visibilitychange, undefined);
});

test('loading.css: 멈춤은 play-state 만 바꿔요(모양·속도 그대로), 뼈대 빛 띠·반짝 글씨는 transform 으로', () => {
  const css = readFileSync(new URL('../src/loading.css', import.meta.url), 'utf8');
  // 가상 요소는 :is() 안에서 무시되므로 따로 적어요(반짝 글씨는 띠와 그 안의 글 둘 다 멈춰야 제자리).
  assert.match(css, /html\[data-page-hidden\] :is\(\.spin, \.ai-shimmer-band\), html\[data-page-hidden\] \.ai-shimmer-band::before,\nhtml\[data-page-hidden\] \.sk::after, html\[data-page-hidden\] \.load-bar::after,/);
  assert.match(css, /\.ai-shimmer\[data-offscreen\] > \.ai-shimmer-band, \.ai-shimmer\[data-offscreen\] > \.ai-shimmer-band::before,/);
  assert.doesNotMatch(css, /:is\([^)]*::(before|after)/, ':is() 안에 가상 요소 없음');
  assert.match(css, /\[data-offscreen\][^{]*\{ animation-play-state: paused !important; \}/);
  assert.match(css, /@keyframes sk-sheen \{ from \{ transform: translateX\(-54\.545%\); \} to \{ transform: translateX\(0\); \} \}/);
  assert.doesNotMatch(css.match(/@keyframes sk-sheen[^}]*}[^}]*}/)[0], /background-position/);
  assert.match(css, /\.spin \{[^}]*will-change: transform;/);
  // 반짝 글씨: 띠(오른쪽으로 글 폭 2배)와 그 안의 글(왼쪽으로 같은 만큼)이 서로 반대로 움직여 글은 제자리, 다시 칠하는 background-position 없음
  assert.match(css, /@keyframes ai-shimmer \{ from \{ transform: translateX\(0\); \} to \{ transform: translateX\(50%\); \} \}/);
  assert.match(css, /@keyframes ai-shimmer-text \{ from \{ transform: translateX\(0\); \} to \{ transform: translateX\(-200%\); \} \}/);
  assert.match(css, /\.ai-shimmer-band \{[^}]*left: -300%; width: 400%;[^}]*animation: ai-shimmer 1\.6s linear infinite;/);
  assert.match(css, /\.ai-shimmer-band::before \{[^}]*content: attr\(data-text\);[^}]*left: 75%; width: 25%;[^}]*animation: ai-shimmer-text 1\.6s linear infinite;/);
  assert.doesNotMatch(css, /background-position|background-clip: text/);
});
