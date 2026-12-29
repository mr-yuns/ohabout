// 폭이 바뀌는 움직임(목록 여닫기·경계 끌기·창 크기)이 끊기지 않게 지키는 것들(PF-03)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HEAD_STEPS, headerFit, headerRefit } from '../src/lib/layout.js';
import { dragVeil } from '../src/lib/dragVeil.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('머리글은 폭이 바뀔 때마다가 아니라 모양이 달라질 때만 다시 그려요', () => {
  // 1200 → 900 으로 1px 씩 줄여도 줄일 것이 같으면 한 번도 다시 그리지 않음
  let drawn = 0;
  for (let w = 1200; w >= 900; w--) if (headerRefit({ shown: 1200, width: w, level: 0, over: false })) drawn++;
  assert.equal(drawn, 0);
  // 1200 → 320: 줄일 것이 달라지는 문턱에서만 다시 그림
  const marks = [];
  let shown = 1200;
  for (let w = 1200; w >= 320; w--) if (headerRefit({ shown, width: w, level: 0, over: false }) === 'now') { marks.push(w); shown = w; }
  assert.ok(marks.length > 0 && marks.length <= 6, marks.join(','));
  // 다시 그리지 않은 폭에서도 지금 모양이 그 폭의 모양과 늘 같음
  shown = 1200;
  for (let w = 1200; w >= 320; w--) {
    if (headerRefit({ shown, width: w, level: 0, over: false }) === 'now') shown = w;
    assert.deepEqual(headerFit(shown), headerFit(w), `${w}px`);
  }
});

test('제목 줄이 넘치면 바로, 더 줄인 뒤 넓어지면 멈춘 뒤에 다시 맞춰요', () => {
  assert.equal(headerRefit({ shown: 900, width: 890, level: 0, over: true }), 'now');
  assert.equal(headerRefit({ shown: 900, width: 890, level: HEAD_STEPS - 1, over: true }), 'now'); // 마지막 걸음: 숨긴 공지 칩을 더 보기로
  assert.equal(headerRefit({ shown: 900, width: 890, level: HEAD_STEPS, over: true }), ''); // 더 줄일 것이 없음
  assert.equal(headerRefit({ shown: 900, width: 910, level: 1, over: false }), 'later');
  assert.equal(headerRefit({ shown: 900, width: 890, level: 1, over: false }), '');
  assert.equal(headerRefit({ shown: 900, width: 900, level: 1, over: false }), '');
  assert.equal(headerRefit({ shown: null, width: 900, level: 0, over: false }), 'now'); // 아직 재기 전
});

test('폭이 움직이는 동안의 CSS 변수는 물려주지 않아요(쓰는 요소까지만 이어 줌)', () => {
  const css = read('src/workspace-layout.css');
  for (const name of ['--side-w', '--pane-w', '--pane-x', '--work-a', '--work-b', '--work-min-a', '--work-min-b', '--work-rows']) {
    const rule = css.match(new RegExp(`@property ${name} \\{([^}]*)\\}`))?.[1] || '';
    assert.match(rule, /inherits: false/, name);
  }
  // 등록한 변수를 읽는 곳은 값이 닿아야 해요: 선언한 요소의 바로 아래까지 inherit 로 이어 줌
  assert.match(css, /\.chat-pane > \.pane\.float \{ --pane-w: inherit; --pane-x: inherit; \}/);
  assert.match(css, /\.app\.work-both > :is\(\.chat-desk, \.home-workarea\) \{ --work-a: inherit; --work-b: inherit; --work-min-a: inherit; --work-min-b: inherit; \}/);
});

test('끌 때 덮는 막: 조금 움직인 뒤에 하나만, 놓으면 없어져요', () => {
  const put = [];
  const before = globalThis.document;
  globalThis.document = { createElement: () => ({ className: '', remove() { put.splice(put.indexOf(this), 1); } }), body: { appendChild: (el) => put.push(el) } };
  try {
    const veil = dragVeil({ x: 100, y: 50 });
    veil.move({ clientX: 102, clientY: 51 }); // 두 번 누르기에 섞인 손떨림: 덮지 않아야 두 번 누르기가 경계에 떨어짐
    assert.equal(put.length, 0);
    veil.move({ clientX: 104, clientY: 50 });
    veil.move({ clientX: 160, clientY: 50 });
    assert.deepEqual(put.map((el) => el.className), ['drag-veil']);
    veil.lift();
    assert.equal(put.length, 0);
    veil.lift(); // 두 번 불러도 괜찮음
    const rows = dragVeil({ x: 0, y: 0, rows: true });
    rows.move({ clientX: 0, clientY: 9 });
    assert.equal(put[0].className, 'drag-veil rows');
    rows.lift();
  } finally { globalThis.document = before; }
});
