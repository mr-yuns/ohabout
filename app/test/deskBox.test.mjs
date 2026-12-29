// 책상 칸(.desk-content, overflow:auto) 안 캔버스 크기(lib/sessionGeometry.js deskBox): 칸 너비가 소수 px 여도 캔버스가 넘치지 않아
// 스크롤 막대가 생겼다 없어졌다 하며 나란히 놓인 책상이 떨리지 않게(2026-12-10 화면 기록: 에이전트 작업 + 채널을 나란히 두면 매 화면 떨림).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canvasStyle, deskBox } from '../src/lib/sessionGeometry.js';

// clientWidth·clientHeight 는 반올림한 정수(700.6 → 701), getBoundingClientRect 는 소수 그대로인 가짜 요소
const box = (width, height, bar = 0) => ({
  clientWidth: Math.round(width - bar), clientHeight: Math.round(height - bar),
  getBoundingClientRect: () => ({ width, height }),
});
const entry = (inlineSize, blockSize) => ({ contentBoxSize: [{ inlineSize, blockSize }] });

test('ResizeObserver 가 알려 준 소수 크기는 내림해요(반올림한 clientWidth 로 캔버스를 그리면 0.x px 넘쳐요)', () => {
  assert.deepEqual(deskBox(box(700.6, 1038.5), entry(700.6, 1038.5)), { width: 700, height: 1038 });
  assert.deepEqual(deskBox(box(825.57, 1038), entry(825.57, 1038)), { width: 825, height: 1038 });
});

test('스크롤 막대가 있을 때는 막대를 뺀 안쪽 크기(contentBoxSize)를 내림해요', () => {
  assert.deepEqual(deskBox(box(700.6, 1038, 6), entry(694.6, 1032)), { width: 694, height: 1032 });
});

test('처음 한 번(알림 없음)도 보이는 너비를 넘지 않아요', () => {
  assert.deepEqual(deskBox(box(700.6, 1038.5)), { width: 700, height: 1038 });
  assert.deepEqual(deskBox(box(800, 1138)), { width: 800, height: 1138 });
  // 막대가 이미 있으면 막대를 뺀 clientWidth 가 더 작아 그 값을 써요(다음 알림에서 소수 크기로 맞춰짐)
  assert.deepEqual(deskBox(box(700.6, 1038, 6)), { width: 695, height: 1032 });
});

test('옛 브라우저 모양(contentBoxSize 가 배열이 아님)도 읽어요', () => {
  assert.deepEqual(deskBox(box(700.6, 500), { contentBoxSize: { inlineSize: 700.6, blockSize: 500 } }), { width: 700, height: 500 });
});

test('되먹임: 막대가 생긴 크기로 그린 캔버스는 막대가 없어져도 넘치지 않고, 막대 없는 크기로 그린 캔버스도 넘치지 않아요', () => {
  // 칸 바깥 너비 700.6, 막대 6px. 캔버스(정수 px)가 칸 안쪽보다 크면 막대가 생겨요.
  const outer = 700.6, bar = 6;
  let bars = false, flips = 0;
  for (let i = 0; i < 20; i++) {
    const inner = outer - (bars ? bar : 0);
    const { width } = deskBox(box(outer, 500, bars ? bar : 0), entry(inner, 500));
    const next = width > outer; // 막대 없이 넣었을 때 넘치면 막대가 생김(넘침은 캔버스 너비 기준)
    if (next !== bars) flips++;
    bars = next;
  }
  assert.equal(flips, 0);
});

test('두 책상(에이전트·채팅)이 모두 deskBox 로 재요(clientWidth 를 그대로 캔버스 크기로 쓰지 않게)', () => {
  for (const file of ['SessionDesk.jsx', 'ChatDesk.jsx']) {
    const src = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
    assert.match(src, /deskBox\(el, entries\?\.\[entries\.length - 1\]\)/, file);
    assert.doesNotMatch(src, /const width = el\.clientWidth, height = el\.clientHeight/, file);
  }
});

test('캔버스는 책상에 들어가면 책상을 그대로 채우고(100%), 넘칠 때만 px: 좁아지는 동안 앞 장면의 캔버스가 넘쳐 스크롤 막대가 깜빡이지 않게', () => {
  assert.deepEqual(canvasStyle({ width: 768, height: 578 }, { width: 768, height: 578 }), { width: '100%', height: '100%' });
  assert.deepEqual(canvasStyle({ width: 1112, height: 578 }, { width: 768, height: 578 }), { width: 1112, height: '100%' });
  assert.deepEqual(canvasStyle({ width: 768, height: 818 }, { width: 768, height: 578 }), { width: '100%', height: 818 });
  for (const file of ['src/components/ChatDesk.jsx', 'src/components/SessionDesk.jsx']) assert.match(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /= canvasStyle\((zoomedPid \? size : geometry, size|desk\.zoomedId \? contentSize : geometry, contentSize)\);/, file);
});
