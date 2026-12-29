import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('좁은 창(한 칸): 본문 카드 700px 이하면 옆 칸이 카드 전체를 덮고 머리에 ‹ 채널 이름 뒤로 단추', async () => {
  const { NARROW_CARD, coverMode } = await import('../src/lib/layout.js');
  assert.equal(NARROW_CARD, 700);
  assert.equal(coverMode(700, false), 'all');
  assert.equal(coverMode(701, false), undefined);
  const desk = read('../src/components/ChatDesk.jsx');
  assert.match(desk, /data-narrow=\{coverMode\(inner, split \|\| !!work\?\.both\)\}/);
  for (const f of ['ThreadPanel', 'InfoPanel']) {
    const src = read(`../src/components/${f}.jsx`);
    assert.match(src, /<PaneBack title=\{room\.title\} onClick=\{onClose\} \/>/, f); // 뒤로 단추는 옆 칸 닫기(esc 와 같은 동작)
  }
  const back = read('../src/components/PaneBack.jsx');
  assert.match(back, /aria-label=\{t\('misc\.pane\.back', \{ title \}\)\}/);
  const css = read('../src/chatFidelity.css');
  assert.match(css, /\.c-pback \{ display: none;/); // 넓을 때는 숨김
  assert.match(css, /\.chat-pane\[data-narrow="all"\] \.c-pback, \.chat-pane\[data-narrow\] > \.pane\.float \.c-pback \{ display: inline-flex; \}/);
  assert.match(css, /\.chat-pane\[data-narrow="all"\] > \.pane, \.chat-pane\[data-narrow\] > \.pane\.float \{ position: absolute; grid-row: 2;/);
});

test('나눈 칸·두 책상: 옆 칸이 나란히 들어가는 너비면 덮지 않고(MSP-10), 겹쳐 뜰 때만 덮음', async () => {
  const { chatPaneMin, computeLayout, coverMode, PANE_GAPS } = await import('../src/lib/layout.js');
  for (let inner = chatPaneMin() - PANE_GAPS; inner <= 1200; inner += 1) {
    const mode = coverMode(inner, true);
    for (const open of [{ ai: true }, { thread: true }]) {
      const lay = computeLayout({ width: inner, sidebar: 0, ...open, squeeze: false, overWidth: 1200 });
      const docked = (open.ai ? lay.aiMode : lay.threadMode) === 'dock';
      // 덮는 규칙은 'all'(늘 덮음)이 아니라 'float'(겹쳐 뜬 옆 칸만): 나란히 놓인 옆 칸은 어떤 너비에서도 본문을 덮지 않아요.
      assert.notEqual(mode, 'all');
      if (docked) assert.ok(lay.chatWidth >= 360, `${inner}: 본문 ${lay.chatWidth}`);
    }
  }
  // 칸 최소 너비(본문 + 옆 칸)가 곧 나란히 놓이는 너비
  const side = computeLayout({ width: chatPaneMin({ side: true }) - PANE_GAPS, sidebar: 0, ai: true, squeeze: false });
  assert.equal(side.aiMode, 'dock');
  const thread = computeLayout({ width: chatPaneMin({ thread: true }) - PANE_GAPS, sidebar: 0, thread: true, squeeze: false });
  assert.equal(thread.threadMode, 'dock');
});

test('덮은 옆 칸: 단추가 눌리고(덮개보다 위, MA3b-05) 되돌아가기가 있고, 탭 줄은 그대로 쓸 수 있음', () => {
  const css = read('../src/chatFidelity.css');
  const cover = css.match(/\n\.chat-pane\[data-narrow="all"\] > \.pane, \.chat-pane\[data-narrow\] > \.pane\.float \{([^}]*)\}/)[1];
  const scrim = Number(read('../src/styles.css').match(/\.pane-scrim \{[^}]*z-index: (\d+)/)[1]);
  assert.ok(Number(cover.match(/z-index: (\d+)/)[1]) > scrim, '옆 칸이 덮개보다 위');
  assert.match(css, /\.chat-pane\[data-narrow\] > \.pane-scrim \{ display: none; \}/); // 다 덮여 바깥이 없으니 덮개(탭 줄까지 막음)도 없음
  const app = read('../src/App.jsx');
  assert.match(app, /\{onClose && <PaneBack title=\{room\?\.title \|\| ''\} onClick=\{onClose\} \/>\}/); // 작업 공간·채널 정보에도 스레드처럼 ‹ 채널 이름
  const desk = read('../src/components/ChatDesk.jsx');
  assert.match(desk, /const body = paneEl\.querySelector\(':scope > \.chat-pane-main > \.chat-pane-body'\);/); // 본문만 막고 탭 줄은 막지 않음
  assert.match(desk, /body\.toggleAttribute\('inert', covered\);/);
});

test('스레드 옆 칸은 혼자 놓일 때 기본 너비 320, 끌어 바꾼 너비가 있으면 그 값', async () => {
  const { computeLayout, THREAD_DEFAULT } = await import('../src/lib/layout.js');
  assert.equal(THREAD_DEFAULT, 320);
  assert.equal(computeLayout({ width: 1000, thread: true }).threadWidth, 320);
  assert.equal(computeLayout({ width: 1000, thread: true, aiWidth: 400 }).threadWidth, 400);
});
