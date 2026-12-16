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

test('긴 목록 줄은 화면에서 멀면 그리기를 건너뛰고(content-visibility), 대화 글은 넣지 않음', () => {
  const css = read('mobile.css');
  assert.match(css, /:is\(\.room-row, \.task-line, \.note-row\) \{ content-visibility: auto; \}/);
  assert.match(css, /\.room-row \{ contain-intrinsic-size: auto 4\.2rem; \}/);
  for (const line of css.split('\n').filter((l) => /content-visibility: auto/.test(l) && !l.startsWith('/*') && !l.startsWith('   '))) assert.doesNotMatch(line.split('{')[0], /\.msg\b/, line);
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
