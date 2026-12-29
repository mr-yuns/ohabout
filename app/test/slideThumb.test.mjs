// 고른 표시 옮기기(lib/slideThumb.js, 2026-12 부품 반응): 고른 항목이 바뀌면 표시 하나가 미끄러지고, 처음·크기 바뀜·글꼴에는 움직이지 않음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIZE_PROP, lineRect, sameRect, thumbStep } from '../src/lib/slideThumb.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const A = { id: 'a' };
const B = { id: 'b' };
const r = (x, y, w = 100, h = 28) => ({ x, y, w, h });

test('표시 옮기는 방식: 처음은 그 자리에, 고른 항목이 바뀌면 미끄러짐, 같은 항목 자리만 바뀌면 바로', () => {
  assert.equal(thumbStep(null, { el: A, rect: r(0, 0) }), 'still', '처음 그릴 때는 움직이지 않음');
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, { el: B, rect: r(0, 30) }), 'slide');
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, { el: A, rect: r(0, 0) }), 'none');
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, { el: A, rect: r(0, 0, 120) }), 'still', '창·글꼴로 크기만 바뀜');
  // 창 크기가 바뀐 때(ResizeObserver)는 고른 항목이 달라 보여도 미끄러지지 않음
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, { el: B, rect: r(0, 30) }, { cause: 'resize' }), 'still');
  // 고른 항목이 없으면 숨기고, 숨은 뒤 다시 생기면 그 자리에 바로
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, null), 'hide');
  assert.equal(thumbStep({ el: A, rect: r(0, 0), hidden: true }, null), 'none');
  assert.equal(thumbStep({ el: A, rect: r(0, 0), hidden: true }, { el: B, rect: r(0, 90) }), 'still');
});

test('표시 옮기는 방식: 고른 줄이 자리 옮김·등장 움직임 중이면 따라가고, 움직임 줄이기면 늘 바로', () => {
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, { el: A, rect: r(0, 60) }, { animating: true }), 'follow');
  assert.equal(thumbStep(null, { el: A, rect: r(0, 0) }, { animating: true }), 'follow', '새로 떠오르는 고른 줄');
  // 다른 항목을 고르면 그 항목이 움직이는 중이어도 최종 자리로 미끄러짐(따라가면 스프링 없이 툭 옮겨 감)
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, { el: B, rect: r(0, 30) }, { animating: true }), 'slide');
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, { el: B, rect: r(0, 30) }, { reduce: true }), 'still');
  assert.equal(thumbStep({ el: A, rect: r(0, 0) }, { el: A, rect: r(0, 60) }, { animating: true, reduce: true }), 'still');
});

// 소유자 화면(2026-12): 에이전트 목록에서 칩으로 '작업 없는' 플랫폼을 고르면 빈 화면 아이콘·제목 뒤 첫 줄 자리에 어두운 띠가 남았어요.
// 목록이 숨은 동안(display: none) 표시는 옛 고른 줄 자리에 켜진 채였고, 돌아와 고른 줄이 없으면 'none' 이라 그대로 남았음.
test('숨은 화면에서 돌아왔을 때: 고른 항목이 없으면 켜진 채 남은 표시를 숨기고, 있으면 그 자리에 바로', () => {
  const stale = { el: A, rect: r(0, 0), stale: true };
  assert.equal(thumbStep(stale, null), 'hide', '옛 자리에 켜진 채 남은 표시(빈 목록 위의 어두운 띠)');
  assert.equal(thumbStep(stale, { el: A, rect: r(0, 0) }), 'still', '같은 줄이어도 자리를 다시 맞춤');
  assert.equal(thumbStep(stale, { el: B, rect: r(0, 30) }), 'still', '숨은 동안 바뀐 고른 줄로는 미끄러지지 않고 바로');
  // 숨겨 둔 표시(hidden)는 그대로 숨김
  assert.equal(thumbStep({ ...stale, hidden: true }, null), 'none');
  const lib = read('src/lib/slideThumb.js');
  assert.match(lib, /if \(!box\.getClientRects\(\)\.length\) \{ if \(prev && !prev\.hidden\) prev = \{ \.\.\.prev, stale: true \}; return; \}/);
});

// 에이전트 목록의 플랫폼 칩: 고른 칩만 넓어지며 수를 보여요. 표시가 미끄러지는 동안 그 칩이 넓어지면(ResizeObserver) 툭 맞추지 않고 이어 미끄러져요.
test('미끄러지는 중에 고른 항목의 크기가 바뀌면 새 목표로 이어 미끄러지고, 멈춰 있을 때·움직임 줄이기면 바로', () => {
  assert.equal(thumbStep({ el: A, rect: r(40, 0, 28) }, { el: A, rect: r(40, 0, 60) }, { sliding: true, cause: 'resize' }), 'slide');
  assert.equal(thumbStep({ el: A, rect: r(40, 0, 28) }, { el: A, rect: r(40, 0, 60) }, { cause: 'resize' }), 'still');
  assert.equal(thumbStep({ el: A, rect: r(40, 0, 28) }, { el: A, rect: r(40, 0, 60) }, { sliding: true, reduce: true }), 'still');
  assert.equal(thumbStep({ el: A, rect: r(40, 0, 28) }, { el: A, rect: r(40, 0, 28) }, { sliding: true }), 'none');
  assert.match(read('src/lib/slideThumb.js'), /a\.playState === 'running' && a\.transitionProperty !== 'opacity'/);
  // 다른 항목의 크기 전환이 끝나도 다시 재요(앞 칩이 좁아지며 고른 칩을 밂). 색·그림자 전환은 무시
  for (const p of ['max-width', 'width', 'padding-left', 'padding', 'gap', 'margin-inline-start', 'flex-basis']) assert.ok(SIZE_PROP.test(p), p);
  for (const p of ['color', 'background-color', 'box-shadow', 'opacity', 'transform', 'border-color']) assert.ok(!SIZE_PROP.test(p), p);
});

test('밑줄 표시는 항목 맨 아래의 가는 막대, 0.1px 안의 차이는 같은 자리', () => {
  assert.deepEqual(lineRect(r(10, 0, 120, 40), 2), { x: 10, y: 38, w: 120, h: 2 });
  assert.deepEqual(lineRect(r(10, 0, 120, 40), 0), r(10, 0, 120, 40));
  assert.ok(sameRect(r(0, 0), r(0.05, 0.05)));
  assert.ok(!sameRect(r(0, 0, 75), r(0, 0, 74.66)), '소수점 너비 차이도 다시 맞춤');
  assert.ok(!sameRect(r(0, 0), r(0, 1)));
});

test('붙인 곳: Seg·옆 칸 탭·두 탭 줄·막대·대화 목록·에이전트 목록·설정 메뉴, 원래 바탕·밑줄은 표시가 켜지면 지움', () => {
  assert.match(read('src/ui.jsx'), /useSlideThumb\(box, \{ item: '\.seg-item\.on', variant: cards \? 'ring' : 'seat' \}\);\n\s+return \(\n\s+<div ref=\{box\} className=\{`seg\$\{cards \? '-cards slide-group slide-ring' : `\$\{pill \? ' pill' : ''\}\$\{cols \? ' cols' : ''\}`\}`\}/);
  assert.match(read('src/App.jsx'), /useSlideThumb\(bar, \{ item: '\[role="tab"\]\[aria-selected="true"\]', variant: 'chip' \}\);[^\n]*\n\s+return \(\n\s+<>\n\s+<div ref=\{bar\} className="compact-pane-switch"/);
  assert.match(read('src/components/ChatDesk.jsx'), /useSlideThumb\(content, \{ box: '\.chat-tabs', item: '\.desk-tab-group\.current', variant: 'pill' \}\);/);
  assert.match(read('src/components/SessionDesk.jsx'), /useSlideThumb\(tabBar, \{ item: '\.desk-tab-group\.current', variant: 'pill' \}\);/); // 채팅 탭과 같은 알약
  assert.match(read('src/components/Rail.jsx'), /useSlideThumb\(views, \{ item: '\.rail-btn\[aria-current="page"\]', variant: 'tile' \}\);/);
  assert.match(read('src/components/Rail.jsx'), /<div ref=\{views\} className="rail-group"/);
  assert.match(read('src/components/Sidebar.jsx'), /useSlideThumb\(listRef, \{ item: '\.room-row\.active', variant: 'row' \}\);/);
  assert.match(read('src/components/Home.jsx'), /useSlideThumb\(box, \{ item: '\.solo-row\.on', variant: 'row' \}\);/);
  assert.match(read('src/dialogs/Settings.jsx'), /useSlideThumb\(nav, \{ item: '\.set-tab\.on', variant: 'nav' \}\);/);
  assert.match(read('src/dialogs/Settings.jsx'), /<nav ref=\{nav\} className="set-nav" aria-label="설정 메뉴">/);
  const css = read('src/interact.css');
  // 표시의 바탕 규칙(자리·움직임·.still)은 Mac·폰 공용 ui/slide.css 하나에만
  const shared = read('src/ui/slide.css');
  assert.match(shared, /\.slide-thumb \{[^}]*transition: transform var\(--dur-spring\) var\(--spring\), width var\(--dur-spring\) var\(--spring\), height var\(--dur-spring\) var\(--spring\)/);
  assert.match(shared, /\.slide-thumb\.still \{ transition: none; \}/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /\.slide-thumb \{/, 'Mac 묶음 파일에 바탕 규칙을 다시 두지 않음');
  // 묶음은 기준 상자(relative)이고, 줄 아래 표시가 묶음 바탕 위에 오게 isolation
  assert.match(css, /\.seg, \.compact-pane-switch, \.rail-group, \.room-list, \.solo-rows, \.set-nav \{ position: relative; isolation: isolate; \}/);
  for (const re of [
    /\.seg:has\(> \.slide-thumb\.on\) > \.seg-item\.on/,
    /\.compact-pane-switch:has\(> \.slide-thumb\.on\) > button\[aria-selected="true"\] \{ background: transparent; \}/,
    /:is\(\.chat-tabs, \.desk-tabs\):has\(> \.slide-thumb\.on\) > \.desk-tab-group\.current \{ border-bottom-color: transparent; \}/,
    /\.rail-group:has\(> \.slide-thumb\.on\) \.rail-btn\[aria-current="page"\] \{ background: transparent !important; box-shadow: none !important; \}/,
    /\.room-list:has\(> \.slide-thumb\.on\) \.room-row\.active, \.solo-rows:has\(> \.slide-thumb\.on\) \.solo-row\.on \{ background: transparent; \}/,
    /\.set-nav:has\(> \.slide-thumb\.on\) \.set-tab\.on \{ background: transparent; box-shadow: none; \}/,
  ]) assert.match(css, re);
  // 훅: 그리기 전(마이크로태스크)에 재고, 크기 바뀜·글꼴은 움직임 없이, 움직임 줄이기·숨은 창은 바로
  const lib = read('src/lib/slideThumb.js');
  assert.match(lib, /queueMicrotask\(\(\) => measure\(cause\)\)/);
  assert.match(lib, /new ResizeObserver\(\(\) => measure\('resize'\)\)/);
  assert.match(lib, /outer\?\.observe\(box, \{ box: 'border-box' \}\)/, '여백과 높이가 함께 바뀌어 안쪽 크기가 그대로여도(낮은 칸) 다시 맞춤');
  assert.match(lib, /outer\?\.disconnect\(\)/);
  assert.match(lib, /addEventListener\?\.\('loadingdone', fonts\)/);
  assert.match(lib, /reduce: reduced\(\) \|\| document\.hidden/);
  assert.match(lib, /thumb\.setAttribute\('aria-hidden', 'true'\)/);
});

test('둘 중 고르기(Seg): 바탕 --panel + 안쪽 선의 길 위로 카드 색 받침(--seg-on + --shadow-thumb)이 미끄러짐', () => {
  const css = read('src/interact.css');
  const shared = read('src/ui/slide.css'); // 받침(.seat)은 폰 .seg 도 같이 써서 공용 파일에
  assert.match(css, /\.seg \{[^}]*padding: 4px; border-radius: var\(--r-chrome\); \/\* [^*]*\*\/ background: var\(--panel\); box-shadow: inset 0 0 0 1px var\(--line\);/);
  assert.match(shared, /\.slide-thumb\.seat \{ background: var\(--seg-on\); border-radius: var\(--r-chrome\); box-shadow: var\(--shadow-thumb\), 0 0 0 1px var\(--line\); \}/);
  // 칸은 테두리·바탕이 없고 글자색만 바뀜(옛 강조색 테두리 고리는 없음)
  assert.match(css, /\.seg > \.seg-item \{[^}]*border: 0;[^}]*background: transparent; color: var\(--sub\);/);
  assert.doesNotMatch(css, /\.slide-thumb\.ring/);
  // 받침은 칸 글자 뒤(z-index -1 기본), 고리처럼 위에 얹지 않음
  assert.doesNotMatch(shared.match(/\.slide-thumb\.seat \{[^}]*\}/)[0], /z-index/);
});
