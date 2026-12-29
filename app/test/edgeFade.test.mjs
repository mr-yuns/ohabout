// 탭 줄 양끝 흐림(최종 디자인 검토 취향 1): 넘칠 때만, 끝에 닿은 쪽은 흐리지 않음(VS Code·Arc 방식).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as fade from '../src/lib/edgeFade.js';

const { edgeFade, revealTab, watchEdgeFade, watchTabRoom } = fade;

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

test('고른 탭 보이게: 줄 밖에 있을 때만, 끝 흐림 16px 만큼 더 굴림', () => {
  const bar = (scrollLeft) => ({ scrollLeft, clientWidth: 300 });
  const at = (from, group) => { const b = bar(from); revealTab(b, group); return b.scrollLeft; };
  assert.equal(at(0, { offsetLeft: 100, offsetWidth: 100 }), 0, '보이면 그대로');
  assert.equal(at(0, { offsetLeft: 250, offsetWidth: 100 }), 66, '오른쪽 밖');
  assert.equal(at(400, { offsetLeft: 200, offsetWidth: 100 }), 184, '왼쪽 밖');
  assert.equal(at(50, { offsetLeft: 5, offsetWidth: 100 }), 0, '맨 처음 탭이면 0 까지');
  assert.doesNotThrow(() => { revealTab(null, null); revealTab(bar(0), null); });
});

test('탭 줄 폭이 바뀌면 배치가 끝난 뒤에만 고른 탭을 맞춤(그리는 도중 폭을 보고 읽지 않음)', () => {
  const was = globalThis.ResizeObserver;
  const made = [];
  globalThis.ResizeObserver = class { constructor(f) { this.f = f; this.on = []; made.push(this); } observe(el) { this.on.push(el); } disconnect() { this.on = []; } };
  try {
    const bar = {}, seen = [];
    const stop = watchTabRoom(bar, (b) => seen.push(b));
    assert.deepEqual(made[0].on, [bar]);
    made[0].f();
    assert.deepEqual(seen, [bar]);
    stop();
    assert.deepEqual(made[0].on, []);
    assert.doesNotThrow(() => watchTabRoom(null, () => {})());
  } finally { globalThis.ResizeObserver = was; }
  // 폭(size.width·contentSize.width)을 의존값으로 두면 목록을 여닫는 장면마다 그리는 도중 배치를 억지로 계산해요
  assert.match(read('components/ChatDesk.jsx'), /querySelectorAll\('\.chat-tabs'\)\.forEach\(revealChat\); \}, \[desk, zoomedPid\]\);/);
  assert.match(read('components/SessionDesk.jsx'), /\}, \[desk\.visible, selected, selectedIndex, tabs\.length\]\);/);
});

test('맨 오른쪽의 고른 탭이 이름이 정해져 넓어지면 넓어진 만큼 더 굴려 다 보임. 사람이 다른 곳을 보고 있으면 굴리지 않음', () => {
  const was = globalThis.ResizeObserver;
  let fire, on = 0;
  globalThis.ResizeObserver = class { constructor(f) { fire = f; } observe() { on += 1; } disconnect() { on -= 1; } };
  try {
    const bar = { scrollLeft: 116, clientWidth: 300 }, group = { offsetLeft: 300, offsetWidth: 100 }; // 줄 오른쪽 끝(416)까지 여유 16
    const stop = fade.watchTabGrow(bar, group);
    fire(); assert.equal(bar.scrollLeft, 116, '처음 알림에는 그대로');
    group.offsetWidth = 224; fire(); assert.equal(bar.scrollLeft, 300 + 224 + 16 - 300);
    group.offsetWidth = 100; fire(); assert.equal(bar.scrollLeft, 240, '좁아지면 그대로');
    bar.scrollLeft = 0; group.offsetWidth = 224; fire(); assert.equal(bar.scrollLeft, 0, '사람이 굴려 보이지 않는 탭');
    stop(); assert.equal(on, 0);
    assert.doesNotThrow(() => fade.watchTabGrow(null, null)());
  } finally { globalThis.ResizeObserver = was; }
  for (const f of ['ChatDesk', 'SessionDesk']) assert.match(read(`components/${f}.jsx`), /useLayoutEffect\([^\n]*(\n[^\n]*)?watchTabGrow\(/);
});

test('다시 켠 뒤 앞의 탭들이 넓어져 고른 탭이 밀려나도 보임(실제로 고른 탭이 줄 오른쪽 밖에 있었음). 사람이 다른 곳을 보고 있으면 그대로', () => {
  const was = globalThis.ResizeObserver;
  let fire, on = [];
  globalThis.ResizeObserver = class { constructor(f) { fire = f; } observe(el) { on.push(el); } disconnect() { on = []; } };
  try {
    const group = { offsetLeft: 180, offsetWidth: 100 }, first = {}, last = {};
    const bar = { scrollLeft: 0, clientWidth: 300, children: [first, group, last] };
    const stop = fade.watchTabGrow(bar, group);
    assert.deepEqual([on.length, new Set(on)], [3, new Set([first, group, last])], '줄의 모든 탭을 한 번씩 지켜봄');
    group.offsetLeft = 420; fire(); assert.equal(bar.scrollLeft, 420 + 100 + 16 - 300, '앞 탭이 넓어짐');
    group.offsetLeft = 200; fire(); assert.equal(bar.scrollLeft, 184, '앞 탭이 좁아짐');
    bar.scrollLeft = 600; group.offsetLeft = 260; fire(); assert.equal(bar.scrollLeft, 600, '사람이 굴려 보이지 않는 탭');
    stop(); assert.equal(on.length, 0);
  } finally { globalThis.ResizeObserver = was; }
});

test('대화 탭 줄·에이전트 탭 줄 모두 흐림을 붙이고, 흐림은 16px mask-image', () => {
  assert.match(read('components/ChatDesk.jsx'), /<div ref=\{watchTabs\} className="chat-tabs"/);
  assert.match(read('components/ChatDesk.jsx'), /const stops = \[watchEdgeFade\(bar\), watchTabRoom\(bar, revealChat\)\];/);
  const desk = read('components/SessionDesk.jsx');
  assert.match(desk, /const stop = watchEdgeFade\(el\), leave = watchTabRoom\(el, \(\) => reveal\.current\?\.\(\)\);/);
  assert.match(desk, /<div ref=\{tabBarRef\} className="desk-tabs"/);
  const css = read('home.css');
  assert.match(css, /:is\(\.desk-tabs, \.chat-tabs\)\[data-fade="start"\] \{ -webkit-mask-image: linear-gradient\(to right, transparent, #000 16px\); mask-image:/);
  assert.match(css, /:is\(\.desk-tabs, \.chat-tabs\)\[data-fade="end"\] \{ -webkit-mask-image: linear-gradient\(to left, transparent, #000 16px\);/);
  assert.match(css, /\[data-fade="start end"\] \{ -webkit-mask-image: linear-gradient\(to right, transparent, #000 16px, #000 calc\(100% - 16px\), transparent\);/);
});
