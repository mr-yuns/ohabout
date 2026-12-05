// 위 막대: 두 칸의 자리(lib/topBar.js)와 조립(components/TopBar.jsx)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { topBarCols, paletteBox, PALETTE_MAX, PALETTE_TOP, TB_CMD_MIN } from '../src/lib/topBar.js';
import { SIDEBAR_W, RAIL_W, TOP_H } from '../src/lib/layout.js';
import { canPair } from '../src/lib/workspace.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('칸 자리(1176 창): 워크스페이스 칸 96~304, 입력창 칸 312~1168', () => {
  const c = topBarCols(SIDEBAR_W, 1176);
  assert.deepEqual(c, { wsLeft: 96, wsWidth: 208, cmdLeft: 312, cmdWidth: 856 });
  assert.equal(c.cmdLeft, RAIL_W + SIDEBAR_W); // 입력창 칸 왼쪽 = 본문 카드 왼쪽
  assert.equal(c.cmdLeft + c.cmdWidth, 1176 - 8); // 오른쪽 끝 = 창 오른쪽 여백 8
});

test('목록을 넓히면 따라가고(344 → 96~412 | 420), 접히거나 없는 화면도 같은 너비라서 그 값 그대로', () => {
  const c = topBarCols(344, 1176);
  assert.deepEqual([c.wsLeft, c.wsLeft + c.wsWidth, c.cmdLeft], [96, 412, 420]);
});

test('최소 창(960)과 아주 좁은 창: 입력창 칸이 240 아래로 줄지 않게 워크스페이스 칸을 줄임', () => {
  const narrow = topBarCols(SIDEBAR_W, 960);
  assert.equal(narrow.wsWidth, 208);
  assert.ok(narrow.cmdWidth >= TB_CMD_MIN);
  const wide = topBarCols(420, 700);
  assert.equal(wide.cmdWidth, TB_CMD_MIN);
  assert.equal(wide.cmdLeft + wide.cmdWidth, 700 - 8);
  assert.ok(topBarCols(220, 300).wsWidth >= 120); // 워크스페이스 칸은 최소 너비 아래로 줄지 않음
});

test('조립: 위 막대는 창 끄는 영역, 워크스페이스 칸(SpaceSwitcher) + 입력창 칸(⌘K 찾기 창), 별도 창에는 없음', () => {
  const bar = read('src/components/TopBar.jsx');
  assert.match(bar, /<header className="topbar drag" aria-label="위 막대" style=\{\{ '--tb-ws': `\$\{cols\.wsWidth\}px` \}\}>/);
  assert.match(bar, /<SpaceSwitcher \{\.\.\.space\} \/>/);
  assert.match(bar, /무엇이든 묻거나 찾기/);
  assert.match(bar, /<Kbd keys="⌘K" \/>/);
  const app = read('src/App.jsx');
  assert.match(app, /\{!config\.windowRoomId && <ErrorBoundary where="topbar" className="sidebar-error"><TopBar sideW=\{sideColW\} winW=\{winW\} onSearch=\{\(\) => setOverlay\(\{ type: 'search' \}\)\}/);
  const sw = read('src/components/SpaceSwitcher.jsx');
  assert.match(sw, /className=\{`space-switch tb-ws glass chrome\$\{anchor \? ' open' : ''\}`\} aria-haspopup="menu" aria-expanded=\{!!anchor\}/);
  assert.match(sw, /<Icon\.Down size=\{14\} \/>/);
  const css = read('src/shell.css');
  assert.match(css, /\.tb-ws \{ flex: none; width: var\(--tb-ws\);/);
  assert.match(css, /\.tb-ws, \.tb-cmd \{ height: 46px;/);
  assert.match(css, /\.topbar \{ position: absolute; top: 0; left: 0; right: 0;[^}]*padding: 8px 8px 0 96px; \}/);
  assert.match(css, /\.app \{ box-sizing: border-box; padding-top: var\(--top-h\); \}/);
  assert.match(css, /\.app\.popout \{ isolation: isolate; padding: calc\(var\(--gap-card\) \+ 1px\); \}/); // 별도 창은 이 padding 이 이겨 위 막대 자리가 없음
  assert.match(css, /\.app\.popout \.home-workarea \.session-desk \{ margin-top: var\(--gap-card\); \}/);
});

test('칸이 놓이는 높이는 위 막대 자리를 뺀 값: 창 높이 820 에서는 상하 배치를 허용하지 않음', () => {
  const winH = 820;
  assert.equal(canPair('rows', 1000, winH), true); // 위 막대 자리를 빼지 않으면 잘못 허용됨
  assert.equal(canPair('rows', 1000, winH - TOP_H), false);
  assert.equal(canPair('rows', 1000, 862 - TOP_H), true); // 칸 높이가 800 이 되는 창 높이부터
  const app = read('src/App.jsx');
  assert.match(app, /setAppH\(Math\.round\(entries\[0\]\?\.contentRect\.height \?\? 0\)\)/);
  assert.match(app, /const workH = appH \|\| winH - TOP_H;/);
});

test('찾기 창 자리: 입력창 칸의 왼쪽·위에서 이어 펼치고 너비는 칸 너비(최대 900)', () => {
  const c = topBarCols(SIDEBAR_W, 1176);
  assert.deepEqual(paletteBox(c.cmdLeft, c.cmdWidth), { left: 312, top: PALETTE_TOP, width: 856 });
  assert.equal(PALETTE_TOP, 8);
  const wide = topBarCols(SIDEBAR_W, 1600); // 칸이 900 보다 넓으면 900 에서 멈춤
  assert.ok(wide.cmdWidth > PALETTE_MAX);
  assert.deepEqual(paletteBox(wide.cmdLeft, wide.cmdWidth), { left: wide.cmdLeft, top: 8, width: 900 });
  const drag = topBarCols(344, 1176); // 목록을 끌어 넓히면 찾기 창도 따라 움직임
  assert.equal(paletteBox(drag.cmdLeft, drag.cmdWidth).left, 420);
  const narrow = topBarCols(420, 700);
  assert.equal(paletteBox(narrow.cmdLeft, narrow.cmdWidth).width, TB_CMD_MIN);
});

test('찾기 창 조립: 입력창 칸 자리에서 펼침·AI 줄은 askAvailable 이 참일 때만·할 수 있는 일은 맨 아래·App 은 칸 정보와 동작만 넘김', () => {
  const pal = read('src/dialogs/SearchPalette.jsx');
  assert.match(pal, /paletteBox\(c\.cmdLeft, c\.cmdWidth\)/);
  assert.match(pal, /const asks = global && askAvailable\(\)/);
  assert.match(pal, /placeholder=\{threadScope \? '이 스레드에서 원문 또는 답글 검색' : inRoom \? '메시지 검색' : '무엇이든 묻거나 찾기'\}/);
  assert.ok(pal.indexOf('>할 수 있는 일<') > pal.indexOf('{hits.map('), '할 수 있는 일 묶음이 메시지 묶음 뒤에 와요');
  assert.match(read('src/lib/askAvailable.js'), /export const askAvailable = \(\) => false;/); // 답을 만드는 쪽이 생기기 전까지 줄을 숨김
  const app = read('src/App.jsx');
  assert.match(app, /<SearchPalette [^\n]*onOpen=\{openSearchResult\}\n\s+sideW=\{config\.windowRoomId \? 0 : sideColW\} winW=\{winW\} onAction=\{searchActions\} \/>/);
  assert.match(read('src/shell.css'), /\.overlay\.top\.pinned > \.palette \{ position: absolute;/);
});
