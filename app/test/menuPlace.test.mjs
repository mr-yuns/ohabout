// 메뉴 자리(U-006): 아래가 모자라면 위로, 둘 다 모자라면 넓은 쪽 + 최대 높이, 위 막대·왼쪽 막대는 덮지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MENU_EDGE, MENU_GAP, MENU_MIN_H, menuAvoid, menuPlace, scrollMore } from '../src/lib/menuPlace.js';

const view = { width: 1000, height: 600 };
const btn = (left, top, w = 28, h = 28) => ({ left, top, right: left + w, bottom: top + h });

test('자리가 있으면 단추 아래, align right 는 단추 오른쪽 끝에 맞춤', () => {
  const p = menuPlace(btn(500, 100), { width: 200, height: 300 }, view, { align: 'right' });
  assert.deepEqual([p.top, p.left, p.up, p.maxHeight], [128 + MENU_GAP, 528 - 200, false, null]);
  assert.equal(p.originX, 528 - 14 - 328);
});

test('아래가 모자라면 위로 뒤집음(단추를 덮지 않음)', () => {
  const p = menuPlace(btn(500, 450), { width: 200, height: 300 }, view);
  assert.equal(p.up, true);
  assert.equal(p.top, 450 - MENU_GAP - 300);
  assert.equal(p.maxHeight, null);
});

test('양쪽 다 모자라면 넓은 쪽에 최대 높이 + 안쪽 굴림', () => {
  const p = menuPlace(btn(500, 200), { width: 200, height: 560 }, view);
  const below = 600 - MENU_EDGE - (228 + MENU_GAP);
  assert.deepEqual([p.up, p.maxHeight, p.top], [false, below, 228 + MENU_GAP]);
  const q = menuPlace(btn(500, 420), { width: 200, height: 560 }, view);
  assert.deepEqual([q.up, q.maxHeight, q.top], [true, 420 - MENU_GAP - MENU_EDGE, MENU_EDGE]);
  assert.ok(q.top + q.maxHeight <= 420 - MENU_GAP, '단추 위에서 끝남');
});

test('위 막대(.topbar) 아래로만: 위로 뒤집을 때 막대를 덮지 않음', () => {
  const avoid = { top: 52 };
  const p = menuPlace(btn(500, 400), { width: 200, height: 360 }, view, { avoid });
  // 아래 166, 위(막대 아래부터) 400-6-60=334 → 위로 열되 334 로 줄임
  assert.equal(p.up, true);
  assert.equal(p.maxHeight, 400 - MENU_GAP - (52 + MENU_EDGE));
  assert.equal(p.top, 52 + MENU_EDGE);
  // 막대 안의 단추(막대의 메뉴)는 막대를 피하지 않음
  const inBar = menuPlace(btn(500, 10), { width: 200, height: 100 }, view, { avoid });
  assert.equal(inBar.top, 38 + MENU_GAP);
});

test('왼쪽 막대(.rail)를 덮지 않음, 창이 좁으면 창 안이 먼저', () => {
  const p = menuPlace(btn(80, 100), { width: 200, height: 100 }, view, { align: 'right', avoid: { left: 72 } });
  assert.equal(p.left, 72 + MENU_EDGE);
  const narrow = menuPlace(btn(980, 100, 16), { width: 200, height: 100 }, { width: 300, height: 600 }, { avoid: { left: 72 } });
  assert.equal(narrow.left, 300 - 200 - MENU_EDGE);
  const rail = menuPlace(btn(20, 100), { width: 200, height: 100 }, view, { avoid: { left: 72 } });
  assert.equal(rail.left, 20, '막대 안의 단추는 막대를 피하지 않음');
});

test('up: 위가 먼저, 위가 모자라고 아래가 넓으면 아래로', () => {
  assert.equal(menuPlace(btn(500, 400), { width: 200, height: 200 }, view, { up: true }).up, true);
  assert.equal(menuPlace(btn(500, 100), { width: 200, height: 200 }, view, { up: true }).up, false);
});

test('아주 낮은 창: 최소 높이 아래로는 줄이지 않음', () => {
  const p = menuPlace(btn(500, 60), { width: 200, height: 400 }, { width: 1000, height: 160 });
  assert.equal(p.maxHeight, MENU_MIN_H);
});

test('막대 자리 읽기 · 끝 그림자 판정', () => {
  const doc = { querySelector: (s) => ({ '.topbar': { getBoundingClientRect: () => ({ bottom: 52, height: 52 }) }, '.rail': { getBoundingClientRect: () => ({ right: 72, width: 72 }) } })[s] || null };
  assert.deepEqual(menuAvoid(doc), { top: 52, left: 72 });
  assert.deepEqual(menuAvoid({ querySelector: () => null }), {});
  assert.deepEqual(menuAvoid(null), {});
  assert.equal(scrollMore({ scrollTop: 0, scrollHeight: 500, clientHeight: 200 }), 'end');
  assert.equal(scrollMore({ scrollTop: 100, scrollHeight: 500, clientHeight: 200 }), 'both');
  assert.equal(scrollMore({ scrollTop: 300, scrollHeight: 500, clientHeight: 200 }), 'start');
  assert.equal(scrollMore({ scrollTop: 0, scrollHeight: 200, clientHeight: 200 }), '');
});

test('Menu 가 menuPlace 로 자리를 정하고 굴림 끝 그림자를 붙임', () => {
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(ui, /const p = menuPlace\(r, \{ width: box\.width, height: natural \}, \{ width: window\.innerWidth, height: window\.innerHeight \}, \{ align, up, avoid: menuAvoid\(\) \}\);/);
  assert.match(ui, /onScroll=\{markMore\}/);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.menu\[data-more="end"\]::after/);
});
