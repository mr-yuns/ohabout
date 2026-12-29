// 스피너 박자 맞춤(lib/spinSync.js)과 motionPause 의 다시 보임 알림(PERF-w7: 세션 여럿이 일할 때 스피너가 엇갈려 창을 초당 120번 다시 냄)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alignSpins, alignedStart, installSpinSync, SPIN_MS, SPIN_STEPS, SPIN_STEP_MS } from '../src/lib/spinSync.js';
import { installMotionPause } from '../src/lib/motionPause.js';

const anim = (startTime, { name = 'spin', state = 'running', duration = SPIN_MS } = {}) => ({ animationName: name, playState: state, startTime, effect: { getComputedTiming: () => ({ duration }) } });

test('spinSync: loading.css 의 .spin 과 같은 길이·칸 수를 써요', () => {
  const css = readFileSync(new URL('../src/loading.css', import.meta.url), 'utf8');
  assert.match(css, new RegExp(`animation: spin \\.${SPIN_MS / 100}s steps\\(${SPIN_STEPS}\\) infinite`));
  assert.ok(Math.abs(SPIN_STEP_MS - 16.667) < 0.001);
});

test('spinSync: 시작 시각을 칸 경계로 반 칸 안쪽만 옮기고, 도는 .spin 만 맞춰요', () => {
  assert.equal(alignedStart(0), 0);
  assert.ok(Math.abs(alignedStart(1008) - 1000) < 1e-9); // 1000 = 60칸
  assert.ok(Math.abs(alignedStart(1009) - 1016.6667) < 1e-3);
  const a = anim(1008), b = anim(1013.5), c = anim(500, { state: 'paused' }), d = anim(null), e = anim(1008, { name: 'g-spin' }), f = anim(1008, { duration: 2400 });
  assert.equal(alignSpins([a, b, c, d, e, f]), 2);
  for (const x of [a, b]) {
    assert.ok(Math.abs(x.startTime / SPIN_STEP_MS - Math.round(x.startTime / SPIN_STEP_MS)) < 1e-9, '칸 경계');
  }
  assert.ok(Math.abs(a.startTime - 1008) <= SPIN_STEP_MS / 2 && Math.abs(b.startTime - 1013.5) <= SPIN_STEP_MS / 2, '반 칸 안쪽');
  assert.deepEqual([c.startTime, d.startTime, e.startTime, f.startTime], [500, null, 1008, 1008], '멈춘 것·시작 전·다른 움직임은 그대로');
  assert.equal(alignSpins([a, b]), 0, '이미 맞으면 건드리지 않아요');
});

test('spinSync: 새로 돌기 시작한 스피너와 창이 다시 보일 때 두 장면 뒤에 맞춰요', () => {
  const listeners = {};
  const frames = [];
  const one = anim(1003), all = [one, anim(1020)];
  const doc = { hidden: false, addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: (n) => { delete listeners[n]; }, getAnimations: () => all };
  const target = { getAnimations: () => [one] };
  const sync = installSpinSync({ doc, raf: (f) => frames.push(f) });
  listeners.animationstart({ animationName: 'fade', target });
  assert.equal(frames.length, 0, '다른 움직임은 보지 않아요');
  listeners.animationstart({ animationName: 'spin', target });
  frames.shift()(); assert.equal(one.startTime, 1003, '첫 장면에는 아직');
  frames.shift()(); assert.ok(Math.abs(one.startTime - 1000) < 1e-9);
  // 한 바퀴마다: 어긋난 것만 바로 맞춤
  one.startTime = 1009;
  listeners.animationiteration({ animationName: 'spin', target });
  assert.ok(Math.abs(one.startTime - 1016.6667) < 1e-3);
  listeners.visibilitychange();
  frames.shift()(); frames.shift()();
  assert.ok(Math.abs(all[1].startTime - 1016.6667) < 1e-3, '다시 보이면 문서 전체');
  sync.stop();
  assert.deepEqual(Object.keys(listeners), []);
});

test('motionPause: 화면 밖에서 멈췄던 표시가 다시 보일 때만 onShown 을 불러요(처음 보일 때·계속 보일 때는 아님)', () => {
  const attrs = new Map();
  const spin = { matches: () => true, querySelectorAll: () => [], toggleAttribute: (n, on) => (on ? attrs.set(n, '') : attrs.delete(n), on), hasAttribute: (n) => attrs.has(n), removeAttribute: (n) => attrs.delete(n) };
  const body = { querySelectorAll: () => [spin] };
  const doc = { documentElement: { toggleAttribute: () => {}, removeAttribute: () => {} }, body, hidden: false, addEventListener: () => {}, removeEventListener: () => {} };
  let ioCb;
  class IO { constructor(cb) { ioCb = cb; } observe() {} unobserve() {} disconnect() {} }
  class MO { observe() {} disconnect() {} }
  const shown = [];
  installMotionPause({ doc, IO, MO, onShown: (el) => shown.push(el) });
  ioCb([{ target: spin, isIntersecting: true }]);
  assert.equal(shown.length, 0);
  ioCb([{ target: spin, isIntersecting: false }]);
  ioCb([{ target: spin, isIntersecting: true }]);
  assert.deepEqual(shown, [spin]);
  // 폰은 onShown 없이 부르고 그대로 동작해요
  assert.doesNotThrow(() => installMotionPause({ doc, IO, MO }));
});

test('spinSync: Mac 시작점에서 설치하고 motionPause 에 이어요', () => {
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /installMotionPause\(\{ onShown: spinSync\.realign \}\)/);
});

test('spinSync: 일하는 중 O 고리(work-o, 2초)도 같은 16.7ms 칸 경계로 맞추고, 점은 가상 요소라 subtree 로 읽어요', () => {
  const css = readFileSync(new URL('../src/loading.css', import.meta.url), 'utf8');
  assert.match(css, /animation: work-o 2s steps\(6\) infinite;/);
  const stops = [...css.match(/@keyframes work-o \{[\s\S]*?\n\}/)[0].matchAll(/^\s+([\d%, ]+) \{/gm)].map((m) => m[1]);
  assert.deepEqual(stops, ['0%, 20%, 80%, 100%', '25%', '30%', '35%', '40%', '45%', '50%', '55%', '60%', '65%', '70%', '75%'], '5% 마디(100ms)마다 steps(6) → 16.7ms 칸');
  const w = anim(1008, { name: 'work-o', duration: 2000 }), other = anim(1008, { name: 'work-o', duration: 900 });
  assert.equal(alignSpins([w, other]), 1);
  assert.ok(Math.abs(w.startTime - 1000) < 1e-9, '칸 경계');
  assert.equal(other.startTime, 1008, '길이가 다르면 그대로');
  const src = readFileSync(new URL('../src/lib/spinSync.js', import.meta.url), 'utf8');
  assert.match(src, /getAnimations\?\.\(\{ subtree: true \}\)/);
});
