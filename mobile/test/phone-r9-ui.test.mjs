// 2026-12 r9(소유자 결정): 폰 화면 두 곳이 다시 어긋나지 않게 지키는 검사예요.
//   1. 이모지 판의 "자주 사용" 줄: 8개가 7칸 판에 놓여 한 개만 다음 줄로 넘어갔어요. 폰은 최대 7개(소유자 결정)이고,
//      판의 한 줄 칸 수가 더 적은 좁은 폰(375 는 6칸, 320 은 5칸)은 그 칸 수만큼만 보여 언제나 한 줄을 채워요.
//      단추는 손가락 크기(44) 아래로 줄이지 않아요(칸 수는 폭에 따라). Mac 이모지 판(8개)은 그대로예요.
//   2. 처음 설정 1~4단계: 내용이 짧은 단계(프로필·알림)만 세로 가운데로 내려와 단계마다 제목이 튀었어요.
//      단계 표시(.step)가 로그인 화면의 flex: 1 을 이어받아 세로로 늘어났기 때문이에요. 모든 단계가 위에서 시작해요.
//      짧은 폰(320×568)에서 [다음]까지 내려 누르면 다음 단계가 내려간 채로 열려 제목이 가려졌어요: 단계마다 맨 위부터 열어요.
//   3. 처음 설정의 카드: 설정 단계(화면·알림)는 회색 카드, 동의 단계는 폰의 다른 묶음과 같은 흰 유리 카드(.section-body)였어요.
//      모든 단계가 같은 카드(밝게는 흰 바탕 위 흰 카드·가는 선, 어둡게는 진한 유리)를 써요.
//      짧은 폰(320×568)의 알림 단계에서는 카드가 세로로 눌려 줄이 잘렸어요: 카드는 제 높이를 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');
const setupCss = read('../src/ui/setupm.css');
const authCss = read('../src/ui/authm.css');
const settingsCss = read('../src/ui/settingsm.css').replace(/\/\*[\s\S]*?\*\//g, '');

let vite;
let picker;
let parts;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  picker = await vite.ssrLoadModule('/@fs' + new URL('../../app/src/components/EmojiPicker.jsx', import.meta.url).pathname);
  parts = await vite.ssrLoadModule('/src/ui/parts.jsx');
});
test.after(() => vite?.close());

const frequentRow = (props) => {
  const html = renderToStaticMarkup(React.createElement(picker.default, { onPick() {}, ...props }));
  const grid = html.match(/<div class="emoji-grid">(.*?)<\/div>/);
  assert.ok(grid, 'frequent row rendered');
  return [...grid[1].matchAll(/class="emoji-btn/g)].length;
};

test('phone emoji picker shows at most 7 frequent emoji; the Mac keeps all of them', () => {
  assert.equal(parts.EMOJI_QUICK_MAX, 7);
  // 칸 수를 재기 전(서버 그리기)에는 최대 개수 그대로
  assert.equal(frequentRow({ quickCount: parts.EMOJI_QUICK_MAX, quickFit: true }), 7, 'phone: seven');
  assert.equal(frequentRow({}), picker.QUICK_EMOJI.length, 'Mac default: every frequent emoji');
  assert.equal(picker.QUICK_EMOJI.length, 8, 'the shared list is unchanged');
});

test('both phone emoji sheets cap the frequent row at 7 and fit it to one grid row', () => {
  for (const file of ['../src/ui/Composer.jsx', '../src/ui/RoomScreen.jsx']) {
    const src = read(file);
    const uses = [...src.matchAll(/<EmojiPicker\b[^>]*/g)].map((m) => m[0]);
    assert.ok(uses.length > 0, file);
    for (const use of uses) assert.match(use, /quickCount=\{EMOJI_QUICK_MAX\} quickFit\b/, file);
  }
  // Mac 은 quickFit 없이 그대로
  for (const file of ['../../app/src/components/Composer.jsx', '../../app/src/components/Message.jsx']) {
    const src = read(file);
    assert.match(src, /<EmojiPicker menu/, file);
    assert.doesNotMatch(src, /<EmojiPicker\b[^>]*quick(Count|Fit)/, file);
  }
});

test('the frequent row is cut to the measured column count', () => {
  const src = read('../../app/src/components/EmojiPicker.jsx');
  assert.match(src, /const quickShown = quickFit && quickCols > 0 \? Math\.min\(quickCount, quickCols\) : quickCount;/);
  assert.match(src, /linesOf\('quick', QUICK_EMOJI\.slice\(0, quickShown\), cols\)/);
  assert.match(src, /<div className="emoji-grid" ref=\{quickRef\}>\{quick\.map\(/);
  // 계산된 값의 칸 수: auto-fit 으로 접힌 빈 칸(0px)도 한 칸(그 폭에 들어가는 칸 수)
  const { gridColumnCount } = picker;
  assert.equal(gridColumnCount('49.4px 49.4px 49.4px 49.4px 49.4px 49.4px 49.4px'), 7);
  assert.equal(gridColumnCount('48px 48px 48px 48px 48px 0px'), 6);
  assert.equal(gridColumnCount(' 50px 50px 50px 50px 50px '), 5);
  assert.equal(gridColumnCount('none'), 0);
  assert.equal(gridColumnCount(''), 0);
  assert.equal(gridColumnCount(undefined), 0);
});

// 훅만 돌려 보는 자리(pull-fail.test.mjs 와 같은 방식): 화면 없이 ref 에 가짜 판을 붙여 칸 수가 따라오는지 봐요.
test('useGridColumns follows the grid width and stops when the row goes away', async (t) => {
  const { createRoot } = await import('react-dom/client');
  const doc = { nodeType: 9, hidden: false, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  let cols = '48px 48px 48px 48px 48px';
  const observers = [];
  class FakeResizeObserver { constructor(cb) { this.cb = cb; this.on = false; observers.push(this); } observe() { this.on = true; } disconnect() { this.on = false; } }
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'getComputedStyle', 'ResizeObserver'];
  const before = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true, getComputedStyle: () => ({ gridTemplateColumns: cols }), ResizeObserver: FakeResizeObserver });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const k of keys) { if (before[k] === undefined) delete globalThis[k]; else globalThis[k] = before[k]; }
  });
  let seen;
  const Probe = ({ on }) => { seen = picker.useGridColumns(on); return null; };
  await act(async () => root.render(React.createElement(Probe, { on: true })));
  const grid = {};
  await act(async () => seen[1](grid));
  assert.equal(seen[0], 5, '320 phone: five columns');
  cols = '48px 48px 48px 48px 48px 48px 48px';
  await act(async () => observers.at(-1).cb());
  assert.equal(seen[0], 7, 'wider sheet: seven columns');
  await act(async () => seen[1](null));
  assert.equal(observers.at(-1).on, false, 'stops watching when the row unmounts');
  // Mac(quickFit 없음): 재지 않아요
  await act(async () => root.render(React.createElement(Probe, { on: false })));
  const count = observers.length;
  await act(async () => seen[1](grid));
  assert.equal(observers.length, count);
});

test('emoji groups run as one list: a title row, then rows of the current column count, with running offsets', () => {
  const { rows, height } = picker.emojiRows([{ id: 'smileys', list: [1, 2, 3, 4, 5] }, { id: 'food', list: [] }, { id: 'flags', list: [6] }], 4, { title: 28, pitch: 38 });
  assert.deepEqual(rows.map((r) => [r.key, r.y, r.list || null]), [['smileys', 0, null], ['smileys-0', 28, [1, 2, 3, 4]], ['smileys-4', 66, [5]], ['flags', 104, null], ['flags-0', 132, [6]]]);
  assert.equal(height, 170);
});

test('emoji groups are one row of ten named icons, 44px high on the phone', () => {
  const html = renderToStaticMarkup(React.createElement(picker.default, { onPick() {} }));
  const tabs = [...html.matchAll(/<button type="button" class="emoji-tab" aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(tabs.length, 10);
  assert.equal(new Set(tabs).size, 10);
  assert.match(css, /\n\.emoji-tab \{[^}]*height: 44px;/);
});

test('phone emoji grids keep 44px buttons and a width-dependent column count', () => {
  const rule = css.match(/\n\.emoji-grid \{([^}]*)\}/);
  assert.ok(rule);
  assert.match(rule[1], /grid-template-columns: repeat\(auto-fill, minmax\(44px, 1fr\)\)/);
  const btn = css.match(/\.emoji-btn \{([^}]*)\}/)[1];
  assert.match(btn, /min-width: 44px/, 'tap width stays 44');
  assert.match(btn, /min-height: 44px/, 'tap height stays 44');
});

test('onboarding steps start at the top: the step indicator does not stretch', () => {
  const setup = read('../src/ui/Setup.jsx');
  // 단계 표시는 화면(main.m-setup)의 바로 아래 칸이고, 로그인 화면의 .step 은 늘어나는 칸(flex: 1)이에요.
  assert.match(setup, /const bars = \(\s*<div className="step">/);
  assert.match(setup, /\{bars\}/);
  assert.match(authCss, /\.m-auth \.step \{[^}]*flex: 1/);
  assert.match(setupCss, /\.m-setup > \.step \{[^}]*flex: none/, 'the step indicator keeps its own height');
  // 남는 자리는 단추 위의 .grow 하나만 가져가요(가운데 정렬 없음).
  assert.equal((setup.match(/<div className="grow" \/>/g) || []).length, 2, 'one spacer per screen (welcome, steps)');
  assert.doesNotMatch(setupCss, /\.m-setup[^{]*\{[^}]*justify-content: (center|space-between|space-around)/);
});

test('each onboarding step opens scrolled to the top', () => {
  const setup = read('../src/ui/Setup.jsx');
  assert.match(setup, /useLayoutEffect\(\(\) => \{ if \(stepsRef\.current\) stepsRef\.current\.scrollTop = 0; \}, \[key\]\);/);
  assert.match(setup, /<main ref=\{stepsRef\} className="m-auth m-setup" data-kb-restore aria-label=\{t\('mobile\.setup\.stepN'/);
  // 훅은 첫 화면(알림 안내)으로 먼저 돌아가는 return 보다 위에 있어야 해요.
  assert.ok(setup.indexOf('useLayoutEffect(() =>') < setup.indexOf("if (key === 'push') return"));
});

test('onboarding cards use the same card as the consent step and the rest of the phone', () => {
  // 바탕·테두리·그림자는 .section-body 와 한 규칙(투명도 줄이기 포함)이에요.
  const card = settingsCss.match(/\.section-body, \.m-setup \.m-grp \{([^}]*)\}/);
  assert.ok(card, 'one rule for both cards');
  for (const part of [/border: 1px solid var\(--rim\)/, /border-radius: var\(--r-panel\)/, /box-shadow: var\(--hi\), var\(--shadow-glass\)/, /var\(--glass-strong\)/]) assert.match(card[1], part);
  assert.match(settingsCss, /html\[data-transparency="reduce"\]\) \.m-setup \.m-grp \{ background: var\(--glass-strong-solid\)/);
  assert.match(settingsCss, /prefers-reduced-transparency: reduce\) \{ \.section-body, \.m-setup \.m-grp \{/);
  // 처음 설정 쪽에는 다른 바탕·그림자를 두지 않아요(예전 회색 카드 --m-grp-bg 없음).
  const setup = setupCss.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(setup, /--m-grp-bg/);
  for (const rule of setup.match(/[^}]*\.m-grp \{[^}]*\}/g) || []) assert.doesNotMatch(rule, /background|box-shadow|border:/, rule);
  // 고른 색 고리의 틈은 카드 바탕색이에요.
  assert.match(setup, /\.m-setup \.m-grp \{[^}]*--m-card: var\(--glass-strong-solid\)/);
});

test('onboarding cards keep their height on short phones', () => {
  const setup = setupCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = setup.match(/\.m-setup \.m-grp \{([^}]*)\}/)[1];
  // 화면은 세로 flex 줄이고 카드는 overflow: hidden 이라, flex: none 이 없으면 줄어들 수 있어요(min-height: auto 가 0 이 됨).
  assert.match(authCss, /\.m-auth \{[^}]*display: flex; flex-direction: column/);
  assert.match(rule, /overflow: hidden/);
  assert.match(rule, /flex: none/);
});
