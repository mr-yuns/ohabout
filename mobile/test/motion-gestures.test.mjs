// 폰 움직임 2차(2026-12-17): 손가락을 따라가는 제스처와 움직임 길이 맞추기.
// 뒤로 끌기·시트 끌기·당겨서 새로 고침·큰 제목 접힘·키보드와 함께 움직이는 시트에서 계산만 떼어 낸 작은 함수를 시험해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
async function withServer(fn) {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
}

test('뒤로 끌기: 놓을 때 속도로 남은 거리를 이어 가는 시간(120~320ms), 빠르게 쓸면 짧게', async () => {
  await withServer(async (server) => {
    const { settleMs, releaseSpeed, swipeGoes } = await server.ssrLoadModule('/src/ui/Nav.jsx');
    // 남은 200px 를 1px/ms 로 놓으면 1.7×200 = 340 → 320 으로 묶임, 2px/ms 면 170ms
    assert.equal(settleMs(200, 1), 320);
    assert.equal(settleMs(200, 2), 170);
    assert.equal(settleMs(30, 3), 120, '아주 짧으면 최소 120ms');
    assert.equal(settleMs(200, 0), 320, '멈춘 채 놓으면 최대');
    assert.equal(settleMs(200, -1), 320, '반대로 움직이던 중이면 최대');
    assert.equal(settleMs(0, 1), 120);
    // 속도는 마지막 100ms 만 봐요(처음에 빨랐다가 멈추면 느림)
    assert.equal(releaseSpeed([{ t: 0, x: 0 }, { t: 50, x: 100 }, { t: 300, x: 150 }, { t: 400, x: 150 }]), 0);
    assert.equal(releaseSpeed([{ t: 0, x: 0 }, { t: 40, x: 40 }, { t: 80, x: 100 }]), 1.25);
    assert.equal(releaseSpeed([{ t: 0, x: 10 }]), 0);
    assert.equal(releaseSpeed([]), 0);
    // 뒤로 갈지: 빠르게 쓸었거나(40px 넘게), 35% 넘게 끌고 되돌리던 중이 아니면
    assert.equal(swipeGoes(50, 390, 0.8), true);
    assert.equal(swipeGoes(30, 390, 2), false, '너무 짧은 튕김');
    assert.equal(swipeGoes(150, 390, 0), true);
    assert.equal(swipeGoes(150, 390, -0.6), false, '왼쪽으로 되돌리며 놓으면 취소');
    assert.equal(swipeGoes(100, 390, 0.2), false);
  });
});

test('뒤로 끌기: 아래 화면 덮개는 실제 요소의 투명도만 바꾸고(이어받는 --dim 없음), 끝은 transitionend + 여유 시각', () => {
  const nav = read('ui/Nav.jsx');
  const css = read('mobile.css');
  assert.doesNotMatch(nav, /setProperty\('--dim'/);
  assert.doesNotMatch(css, /var\(--dim/);
  assert.doesNotMatch(css, /\.layer\.under::after/);
  assert.match(nav, /<i className="layer-dim" aria-hidden="true" \/>/);
  assert.match(nav, /s\.dim\.style\.opacity = String\(1 - s\.dx \/ w\)/);
  assert.match(css, /\.layer > \.layer-dim \{ position: absolute; inset: 0; background: rgba\(0, 0, 0, \.1\); opacity: 0; pointer-events: none; \}/);
  assert.match(css, /\.layer\.under > \.layer-dim \{ opacity: 1; \}/);
  assert.match(nav, /s\.top\.addEventListener\('transitionend', finish\)/);
  assert.match(nav, /timer = setTimeout\(finish, ms \+ SLACK_MS\)/);
});

test('화면 쌓기: 들어오기·빠지기 표시는 움직임이 끝난 신호(animationend)에서 거두고, 시각은 움직임 길이 + 여유', () => {
  const nav = read('ui/Nav.jsx');
  const css = read('mobile.css');
  assert.match(nav, /const ENTER_MS = 340;/);
  assert.match(nav, /const LEAVE_MS = 260;/);
  assert.match(css, /\.layer\.enter \{ animation: push-in \.34s /);
  assert.match(css, /\.layer\.leave \{ z-index: 2; animation: pop-out \.26s /);
  assert.match(nav, /ev\.animationName === 'push-in'/);
  assert.match(nav, /ev\.animationName === 'pop-out'/);
  assert.match(nav, /ENTER_MS \+ SLACK_MS/);
});

test('움직이는 층 안의 흐림은 움직이는 동안만 꺼요(바탕색은 그대로)', () => {
  const css = read('mobile.css');
  assert.match(css, /\.nav:has\(> \.layer:is\(\.enter, \.leave, \.dragging, \.settling\)\) \.room-screen > \.bar::before \{ -webkit-backdrop-filter: none; backdrop-filter: none; \}/);
});

test('고무줄 튕김은 목록 칸 안에서만(contain), 바깥 본문·웹뷰는 그대로 막음', () => {
  const css = read('mobile.css');
  assert.match(css, /\.scroll \{ [^}]*overscroll-behavior-y: contain;/);
  assert.match(css, /body \{ [^}]*overscroll-behavior: none;/);
  assert.match(css, /:is\(\.ai-dock, [^)]*\.pick-box, \.macro-picks[^)]*\) \{ overscroll-behavior: contain; \}/);
  const cap = JSON.parse(readFileSync(new URL('../capacitor.config.json', import.meta.url), 'utf8'));
  assert.equal(cap.ios.scrollEnabled, false, '웹뷰 전체는 끌리지 않음');
});

test('긴 목록 줄(채널·작업·알림 줄)과 대화 글에는 그리기 건너뛰기(content-visibility)를 넣지 않음', () => {
  // 2026-12 움직임 2차에 넣었다가 뺐어요: 칠할 범위를 줄 하나로 묶으면(paint containment) 소수점 자리에 선 줄의 글이 1px 옮겨 그려졌고(가만히 있는 모양이 달라짐),
  // 처음 높이 어림도 실제와 달라 돌아온 자리가 어긋날 수 있었어요. 대화 글(.msg)은 WebKit 에 스크롤 고정이 없어 처음부터 넣지 않아요.
  const css = read('mobile.css');
  for (const line of css.split('\n').filter((l) => /content-visibility: auto/.test(l) && !l.startsWith('/*') && !l.startsWith('   '))) {
    assert.doesNotMatch(line.split('{')[0], /\.(msg|room-row|task-line|note-row)\b/, line);
  }
});

test('큰 제목 접힘: 스크롤한 만큼 0~1 로 이어서(24~48px), 끝 모양은 예전 두 모양과 같음', async () => {
  await withServer(async (server) => {
    const { collapseOf, COLLAPSE_FROM, COLLAPSE_TO } = await server.ssrLoadModule('/src/ui/tabParts.jsx');
    assert.equal(COLLAPSE_FROM, 24);
    assert.equal(COLLAPSE_TO, 48);
    assert.equal(collapseOf(-30), 0, '튕겨 올라간 음수 위치도 펼침');
    assert.equal(collapseOf(0), 0);
    assert.equal(collapseOf(24), 0);
    assert.equal(collapseOf(36), 0.5, '예전 기준선(36px)이 가운데');
    assert.equal(collapseOf(30), 0.25);
    assert.equal(collapseOf(48), 1);
    assert.equal(collapseOf(500), 1);
  });
  const tab = read('ui/tabParts.jsx');
  const css = read('mobile.css');
  const motion = read('ui/motion.css');
  assert.match(tab, /head\.style\.setProperty\('--collapse', String\(c\)\)/, '머리줄 요소 하나에만');
  assert.match(tab, /setCollapsed\(c >= 0\.5\)/, '상태는 반을 넘을 때만');
  assert.match(tab, /requestAnimationFrame\(apply\)/);
  assert.doesNotMatch(tab, /scrollTop > 36/);
  // 다 펼친 모양: 판 0·왼쪽 1·작은 제목 0(아래로 6px), 다 접힌 모양: 판 1·왼쪽 0·작은 제목 1(제자리)
  assert.match(css, /\.tab-top \.toolbar-lead \{ opacity: calc\(1 - var\(--collapse\)\); \}/);
  assert.match(css, /\.tab-top \.toolbar-title \{ opacity: var\(--collapse\); \}/);
  assert.match(motion, /\.toolbar-title \{ transform: translate\(-50%, calc\(\(1 - var\(--collapse, 1\)\) \* 6px\)\); \}/);
  assert.doesNotMatch(motion, /\.tab-top\.collapsed \.toolbar-title/);
});

test('시트 끌기: 세로로 움직일 때만 시작(본문은 아래로만), 빠르게 쓸거나 70px 넘게 끌면 닫기, 놓은 자리에서 이어 닫기', async () => {
  await withServer(async (server) => {
    const { sheetDragStart, sheetShouldClose } = await server.ssrLoadModule('/src/ui/parts.jsx');
    assert.equal(sheetDragStart(2, 3, 'head'), 'wait');
    assert.equal(sheetDragStart(20, 6, 'head'), 'cancel', '가로(줄 밀기)는 시트 끌기 아님');
    assert.equal(sheetDragStart(1, 8, 'head'), 'drag');
    assert.equal(sheetDragStart(1, -8, 'head'), 'drag', '머리는 위아래 모두 잡음(위로는 0 에서 멈춤)');
    assert.equal(sheetDragStart(1, 8, 'body'), 'drag');
    assert.equal(sheetDragStart(1, -8, 'body'), 'cancel', '본문을 위로 밀면 목록 스크롤');
    assert.equal(sheetShouldClose(80, 0), true);
    assert.equal(sheetShouldClose(80, -0.5), false, '위로 되돌리며 놓으면 제자리');
    assert.equal(sheetShouldClose(30, 0.8), true, '빠르게 쓸면 짧아도 닫힘');
    assert.equal(sheetShouldClose(8, 2), false, '거의 안 움직인 튕김은 아님');
    assert.equal(sheetShouldClose(40, 0.2), false);
  });
  const parts = read('ui/parts.jsx');
  const css = read('mobile.css');
  const motion = read('ui/motion.css');
  // 끄는 동안 상태를 바꾸지 않고 transform·배경 판 투명도만, 목록 스크롤은 막음(직접 단 touchmove)
  assert.match(parts, /el\.addEventListener\('touchmove', move, \{ passive: false \}\)/);
  assert.match(parts, /el\.style\.transform = `translateY\(\$\{d\.off\}px\)`/);
  assert.match(parts, /scrim\.current\.style\.opacity = String\(Math\.max\(0, 1 - d\.off \/ d\.h\)\)/);
  assert.doesNotMatch(parts, /panel\.current\.style\.transform = '';\n\s*if \(dy > 70\)/, '닫기 전에 0 으로 되돌리지 않음');
  assert.match(parts, /<i ref=\{scrim\} className="sheet-scrim" aria-hidden="true" \/>/);
  assert.match(css, /\.sheet-scrim \{ position: absolute; inset: 0; z-index: -1; background: var\(--scrim\); pointer-events: none; \}/);
  assert.doesNotMatch(/\.sheet-back \{[^}]*\}/.exec(css)[0], /background/, '배경색은 판으로 옮김');
  // 제자리로 돌아갈 때는 올라올 때와 같은 곡선
  assert.match(parts, /el\.style\.transition = 'transform var\(--dur\) var\(--ease-out\)'/);
  assert.match(motion, /\.sheet \{ animation: sheet-up var\(--dur-slow\) var\(--ease-out\) both; \}/);
  assert.match(motion, /\.sheet\.settled \{ animation: none; \}/);
  // 시트 목록은 튕기지 않고(끌기와 겹치지 않게), 당겨서 새로 고침이 있는 시트만 튕김
  assert.match(css, /\.sheet-items \{ [^}]*overscroll-behavior: none;/);
  assert.match(css, /\.sheet-items:has\(> \.pull\) \{ overscroll-behavior-y: contain; \}/);
});

test('시트 닫힘: 닫힘 움직임이 끝난 신호(sheet-down)에서 지우고, 시각은 --dur-leave(190ms) + 여유', () => {
  const parts = read('ui/parts.jsx');
  assert.match(parts, /const SHEET_LEAVE_MS = 190;/);
  assert.match(read('ui/motion.css'), /--dur-leave: 190ms;/);
  assert.match(parts, /if \(e\.animationName === 'sheet-down' && !open\) setShown\(false\);/);
  assert.match(parts, /setTimeout\(\(\) => setShown\(false\), SHEET_LEAVE_MS \+ 80\)/);
  assert.doesNotMatch(parts, /setTimeout\(\(\) => setShown\(false\), 180\)/);
});

test('키보드와 시트: 높이가 그대로인 시트는 transform 으로 함께(move), 높이 한도에 걸리거나 full 이면 아래 끝을 같은 곡선으로(resize)', async () => {
  await withServer(async (server) => {
    const { sheetKeyboardPlan, KEYBOARD_MS, KEYBOARD_EASE } = await server.ssrLoadModule('/src/ui/keyboard.js');
    assert.equal(KEYBOARD_MS, 260);
    assert.match(KEYBOARD_EASE, /^cubic-bezier/);
    // 844 화면에 키보드 336: 300px 시트는 줄어든 판(508)의 92%(467) 안 → 그대로 옮김
    assert.equal(sheetKeyboardPlan({ sheetHeight: 300, area: 844, from: 0, to: 336 }), 'move');
    // 600px 시트는 줄어든 판에 들어가지 않아 높이가 바뀜
    assert.equal(sheetKeyboardPlan({ sheetHeight: 600, area: 844, from: 0, to: 336 }), 'resize');
    assert.equal(sheetKeyboardPlan({ sheetHeight: 300, area: 844, full: true, from: 0, to: 336 }), 'resize');
    // 내려갈 때: 지금 한도(92%)에 걸려 있던 시트만 커져요
    assert.equal(sheetKeyboardPlan({ sheetHeight: 300, area: 508, from: 336, to: 0 }), 'move');
    assert.equal(sheetKeyboardPlan({ sheetHeight: 467, area: 508, from: 336, to: 0 }), 'resize');
  });
  const kb = read('ui/keyboard.js');
  const css = read('mobile.css');
  // 판의 아래 끝은 --kb 가 바뀌기 전에 지금 자리에 묶고(순간 이동 없음), 키보드 곡선으로 옮긴 뒤 인라인을 지워 --kb 배치로 돌아가요.
  assert.match(kb, /const sheets = prefersReducedMotion\(\) \? \[\] : sheetsOf\(from, to\);\n\s*root\.style\.setProperty\('--kb'/);
  assert.match(kb, /back\.style\.transition = `transform \$\{ease\}`;/);
  assert.match(kb, /back\.style\.transition = `bottom \$\{ease\}`;/);
  assert.match(kb, /sheetTimer = setTimeout\(\(\) => \{ finishSheets\?\.\(\); finishSheets = null; \}, KEYBOARD_MS\)/);
  assert.match(css, /\.sheet-back \{ position: fixed; inset: 0 0 var\(--kb, 0px\);/, '다 움직인 뒤의 자리는 그대로 --kb');
});

test('당겨서 새로 고침: 튕김 위에서 손가락을 따라가요(튕긴 틈 읽기·고무줄 어림·보이는 높이로 모양), 끄는 동안은 다시 그리지 않음', async () => {
  await withServer(async (server) => {
    const { rubberBand, pullLook, bounceOf, pullIconStyle } = await server.ssrLoadModule('/src/ui/parts.jsx');
    assert.equal(rubberBand(0, 700), 0);
    assert.equal(rubberBand(-10, 700), 0);
    const a = rubberBand(100, 700);
    const b = rubberBand(200, 700);
    assert.ok(a > 40 && a < 55, `100px 당김 → ${a}`);
    assert.ok(b > a && b < 200 * 0.55, '당길수록 덜 따라와요');
    assert.deepEqual(pullLook(0, 4), { show: false, progress: 4 / 64, armed: false });
    assert.equal(pullLook(0, 40).show, true);
    assert.equal(pullLook(0, 64).armed, true);
    assert.equal(pullLook(30, 40).armed, true, '칸 + 틈이 보이는 높이');
    assert.equal(pullLook(0, 200).progress, 1);
    assert.equal(bounceOf({ scrollTop: -30, clientHeight: 500, scrollHeight: 900 }), 30);
    assert.equal(bounceOf({ scrollTop: 10, clientHeight: 500, scrollHeight: 900 }), 0);
    assert.equal(bounceOf({ scrollTop: 420, clientHeight: 500, scrollHeight: 900 }, 'bottom'), 20);
    assert.equal(bounceOf({ scrollTop: 380, clientHeight: 500, scrollHeight: 900 }, 'bottom'), 0);
    assert.deepEqual(pullIconStyle(0.5), { transform: 'rotate(135deg)', opacity: 0.675 });
  });
  const parts = read('ui/parts.jsx');
  const css = read('mobile.css');
  const pull = parts.slice(parts.indexOf('export function usePull'), parts.indexOf('/** 길게 누르기'));
  // 끄는 동안의 값(당긴 높이·진행)은 React 상태가 아니에요: 상태는 끌기 시작·놓기·기준선에서만
  assert.doesNotMatch(pull, /useState\(0\)/);
  assert.doesNotMatch(pull, /setPull\(/);
  assert.match(pull, /pullEl\.current\?\.style\.setProperty\('--g'/);
  assert.match(pull, /if \(look\.armed && !armed\.current\) \{ armed\.current = true; haptic\('select'\); \}/);
  // 놓은 뒤 튕김이 돌아오다 도는 칸 높이에 닿으면 칸을 열고 스크롤을 끝으로(그 자리에 멈춤), 닿지 않으면 220ms 에 열기
  assert.match(pull, /else if \(g <= PULL_HOLD\) settle\(true\);/);
  assert.match(pull, /p\.style\.height = `\$\{PULL_HOLD\}px`;\n\s*el\.scrollTop = bottom \? el\.scrollHeight : 0;/);
  assert.match(css, /\.pull \{ [^}]*--g: 0px; clip-path: inset\(calc\(-1 \* var\(--g\)\) 0 0 0\); \}/);
  assert.match(css, /\.pull-mark \{ [^}]*transform: translate\(-50%, calc\(-50% - var\(--g\) \/ 2\)\); \}/);
  assert.doesNotMatch(css, /\.pull \{[^}]*overflow: hidden/, '틈까지 보여야 해서 clip-path 로 잘라요');
});
