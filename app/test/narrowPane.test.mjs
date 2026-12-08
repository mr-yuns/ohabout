import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('좁은 창: 본문 카드 700px 이하면 옆 칸이 카드 전체를 덮고 머리에 ‹ 채널 이름 뒤로 단추', async () => {
  const { NARROW_CARD } = await import('../src/lib/layout.js');
  assert.equal(NARROW_CARD, 700);
  const desk = read('../src/components/ChatDesk.jsx');
  assert.match(desk, /data-narrow=\{inner <= NARROW_CARD \|\| undefined\}/);
  for (const f of ['ThreadPanel', 'InfoPanel']) {
    const src = read(`../src/components/${f}.jsx`);
    assert.match(src, /<PaneBack title=\{room\.title\} onClick=\{onClose\} \/>/, f); // 뒤로 단추는 옆 칸 닫기(esc 와 같은 동작)
  }
  const back = read('../src/components/PaneBack.jsx');
  assert.match(back, /aria-label=\{t\('misc\.pane\.back', \{ title \}\)\}/);
  const css = read('../src/chatFidelity.css');
  assert.match(css, /\.c-pback \{ display: none;/); // 넓을 때는 숨김
  assert.match(css, /\.chat-pane\[data-narrow\] \.c-pback \{ display: inline-flex; \}/);
  assert.match(css, /\.chat-pane\[data-narrow\] > \.pane, \.chat-pane\[data-narrow\] > \.pane\.float \{ position: absolute;/);
});

test('스레드 옆 칸은 혼자 놓일 때 기본 너비 320, 끌어 바꾼 너비가 있으면 그 값', async () => {
  const { computeLayout, THREAD_DEFAULT } = await import('../src/lib/layout.js');
  assert.equal(THREAD_DEFAULT, 320);
  assert.equal(computeLayout({ width: 1000, thread: true }).threadWidth, 320);
  assert.equal(computeLayout({ width: 1000, thread: true, aiWidth: 400 }).threadWidth, 400);
});
