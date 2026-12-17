// 탭 줄 양끝 흐림(최종 디자인 검토 취향 1): 넘칠 때만, 끝에 닿은 쪽은 흐리지 않음(VS Code·Arc 방식).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { edgeFade, watchEdgeFade } from '../src/lib/edgeFade.js';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('넘치지 않으면 흐림 없음, 맨 왼쪽이면 오른쪽만, 가운데면 양쪽, 맨 오른쪽이면 왼쪽만', () => {
  assert.equal(edgeFade({ scrollLeft: 0, scrollWidth: 600, clientWidth: 600 }), '');
  assert.equal(edgeFade({ scrollLeft: 0, scrollWidth: 600.5, clientWidth: 600 }), ''); // 소수점 차이는 넘친 게 아님
  assert.equal(edgeFade({ scrollLeft: 0, scrollWidth: 1200, clientWidth: 600 }), 'end');
  assert.equal(edgeFade({ scrollLeft: 300, scrollWidth: 1200, clientWidth: 600 }), 'start end');
  assert.equal(edgeFade({ scrollLeft: 600, scrollWidth: 1200, clientWidth: 600 }), 'start');
  assert.equal(edgeFade({ scrollLeft: 599.5, scrollWidth: 1200, clientWidth: 600 }), 'start'); // 배율로 끝에서 0.5px 모자라도 끝
  assert.equal(edgeFade(), '');
});

test('오른쪽에서 왼쪽으로 쓰는 언어(dir=rtl): scrollLeft 가 0 에서 음수로 가도 시작·끝을 글 방향대로', () => {
  assert.equal(edgeFade({ scrollLeft: 0, scrollWidth: 1200, clientWidth: 600 }), 'end');
  assert.equal(edgeFade({ scrollLeft: -300, scrollWidth: 1200, clientWidth: 600 }), 'start end');
  assert.equal(edgeFade({ scrollLeft: -600, scrollWidth: 1200, clientWidth: 600 }), 'start');
  assert.equal(edgeFade({ scrollLeft: -599.5, scrollWidth: 1200, clientWidth: 600 }), 'start');
});

test('지켜보기: 넘길 때 data-fade 를 바꾸고, 떼면 더 듣지 않음', () => {
  const listeners = {};
  const el = { scrollLeft: 0, scrollWidth: 1200, clientWidth: 600, dataset: {},
    addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: (n) => { delete listeners[n]; } };
  const stop = watchEdgeFade(el);
  assert.equal(el.dataset.fade, 'end');
  el.scrollLeft = 300; listeners.scroll();
  assert.equal(el.dataset.fade, 'start end');
  el.scrollWidth = 600; listeners.scroll(); // 탭을 닫아 넘치지 않음
  assert.equal('fade' in el.dataset, false);
  stop();
  assert.equal(listeners.scroll, undefined);
  assert.doesNotThrow(() => watchEdgeFade(null)());
});

test('대화 탭 줄·에이전트 탭 줄 모두 흐림을 붙이고, 흐림은 16px mask-image', () => {
  assert.match(read('components/ChatDesk.jsx'), /<div ref=\{watchEdgeFade\} className="chat-tabs"/);
  const desk = read('components/SessionDesk.jsx');
  assert.match(desk, /const stop = watchEdgeFade\(el\);/);
  assert.match(desk, /<div ref=\{tabBarRef\} className="desk-tabs"/);
  const css = read('home.css');
  assert.match(css, /:is\(\.desk-tabs, \.chat-tabs\)\[data-fade="start"\] \{ -webkit-mask-image: linear-gradient\(to right, transparent, #000 16px\); mask-image:/);
  assert.match(css, /:is\(\.desk-tabs, \.chat-tabs\)\[data-fade="end"\] \{ -webkit-mask-image: linear-gradient\(to left, transparent, #000 16px\);/);
  assert.match(css, /\[data-fade="start end"\] \{ -webkit-mask-image: linear-gradient\(to right, transparent, #000 16px, #000 calc\(100% - 16px\), transparent\);/);
});
