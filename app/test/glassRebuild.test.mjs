// 밝기·강조색·창 뒤 비침이 바뀌면 유리 흐림을 두 프레임 껐다 켜서 흐림 층을 새로 만들어요(src/lib/glassRebuild.js, 2026-12-16 소유자: 어둡게로 바꾸면 판이 비어 보임).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { watchGlassRebuild, GLASS_RESET_ATTRS } from '../src/lib/glassRebuild.js';

function fakeRoot(attrs = {}) {
  const a = { ...attrs };
  return { dataset: {}, getAttribute: (k) => (k in a ? a[k] : null), set: (k, v) => { a[k] = v; } };
}

test('지켜보는 값이 바뀌면 한 번만 흐림을 빼고 두 프레임 뒤 되돌림, 같은 값이면 그대로', () => {
  let fire = null;
  globalThis.MutationObserver = class { constructor(fn) { fire = fn; } observe(_r, o) { assert.deepEqual(o.attributeFilter, GLASS_RESET_ATTRS); } disconnect() {} };
  const frames = [];
  const root = fakeRoot({ 'data-theme': 'light' });
  watchGlassRebuild(root, (fn) => frames.push(fn));
  fire();
  assert.equal(root.dataset.glassReset, undefined, '값이 그대로면 건드리지 않음');
  root.set('data-theme', 'dark');
  fire(); fire();
  assert.equal(root.dataset.glassReset, '1');
  assert.equal(frames.length, 1, '겹쳐 바뀌어도 한 번');
  frames.shift()();
  assert.equal(root.dataset.glassReset, '1', '한 프레임 뒤에도 아직');
  frames.shift()();
  assert.equal(root.dataset.glassReset, undefined, '두 프레임 뒤 원래 흐림');
  root.set('data-accent', 'red');
  fire();
  assert.equal(root.dataset.glassReset, '1', '강조색도');
  delete globalThis.MutationObserver;
});

test('화면이 켜질 때 지켜보기 시작하고, 유리 CSS 가 그 동안 흐림을 모두 뺌', () => {
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /import \{ watchGlassRebuild \} from '\.\/lib\/glassRebuild\.js';/);
  assert.match(main, /\nwatchGlassRebuild\(\);/);
  const css = readFileSync(new URL('../src/ui/glass.css', import.meta.url), 'utf8');
  assert.match(css, /:root\[data-glass-reset\] \*, :root\[data-glass-reset\] \*::before, :root\[data-glass-reset\] \*::after \{ -webkit-backdrop-filter: none !important; backdrop-filter: none !important; \}/);
});
