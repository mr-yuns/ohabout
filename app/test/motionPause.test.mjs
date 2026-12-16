// 도는 표시 멈추기(lib/motionPause.js): 숨으면 html[data-page-hidden], 화면 밖이면 그 요소에 data-offscreen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collectTargets, installMotionPause, MOTION_SELECTOR } from '../src/lib/motionPause.js';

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

test('collectTargets: 노드 자신과 안쪽의 도는 표시만 모아요(글자 노드는 건너뜀)', () => {
  const spin = el('spin'), sk = el('sk'), plain = el('row', [spin, el('x', [sk])]);
  assert.deepEqual(collectTargets([plain, { nodeType: 3 }, null]), [spin, sk]);
  assert.deepEqual(collectTargets([spin]), [spin]);
  assert.match(MOTION_SELECTOR, /\.spin/);
  assert.match(MOTION_SELECTOR, /\.ai-shimmer/);
});

test('installMotionPause: 숨음은 html 표시, 화면 밖은 요소 표시, 새로 붙은 표시도 지켜보고 떨어진 것은 놓아요', () => {
  const spin = el('spin'), later = el('sk');
  const body = el('body', [el('row', [spin])]);
  const root = el('html');
  const listeners = {};
  const doc = { documentElement: root, body, hidden: false, addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: (n) => { delete listeners[n]; } };
  const observed = new Set();
  let ioCb, moCb;
  class IO { constructor(cb) { ioCb = cb; } observe(x) { observed.add(x); } unobserve(x) { observed.delete(x); } disconnect() { observed.clear(); } }
  class MO { constructor(cb) { moCb = cb; } observe() {} disconnect() {} }
  const stop = installMotionPause({ doc, IO, MO });
  assert.ok(observed.has(spin), '처음 있던 스피너를 지켜봐요');
  assert.equal(root.hasAttribute('data-page-hidden'), false);
  doc.hidden = true; listeners.visibilitychange();
  assert.equal(root.hasAttribute('data-page-hidden'), true, '창이 숨으면 html 에 표시');
  doc.hidden = false; listeners.visibilitychange();
  assert.equal(root.hasAttribute('data-page-hidden'), false);
  ioCb([{ target: spin, isIntersecting: false }]);
  assert.equal(spin.hasAttribute('data-offscreen'), true, '화면 밖이면 멈춤 표시');
  ioCb([{ target: spin, isIntersecting: true }]);
  assert.equal(spin.hasAttribute('data-offscreen'), false, '다시 보이면 표시를 뗌');
  moCb([{ type: 'childList', addedNodes: [el('wrap', [later])], removedNodes: [] }]);
  assert.ok(observed.has(later), '새로 붙은 뼈대도 지켜봐요');
  moCb([{ type: 'childList', addedNodes: [], removedNodes: [body.kids[0]] }]);
  assert.equal(observed.has(spin), false, '떨어진 요소는 놓아요');
  const label = el('part-label');
  moCb([{ type: 'attributes', target: label }]);
  assert.equal(observed.has(label), false, '표시가 아닌 class 바뀜은 무시');
  label.cls = 'ai-shimmer';
  moCb([{ type: 'attributes', target: label }]);
  assert.ok(observed.has(label), 'class 가 바뀌어 반짝 글씨가 되면 지켜봐요');
  stop();
  assert.equal(listeners.visibilitychange, undefined);
});

test('loading.css: 멈춤은 play-state 만 바꿔요(모양·속도 그대로), 뼈대 빛 띠는 transform 으로', () => {
  const css = readFileSync(new URL('../src/loading.css', import.meta.url), 'utf8');
  assert.match(css, /html\[data-page-hidden\] :is\(\.spin, \.ai-shimmer, \.sk::after, \.load-bar::after\)/);
  assert.match(css, /\[data-offscreen\][^{]*\{ animation-play-state: paused !important; \}/);
  assert.match(css, /@keyframes sk-sheen \{ from \{ transform: translateX\(-54\.545%\); \} to \{ transform: translateX\(0\); \} \}/);
  assert.doesNotMatch(css.match(/@keyframes sk-sheen[^}]*}[^}]*}/)[0], /background-position/);
  assert.match(css, /\.spin \{[^}]*will-change: transform;/);
});
