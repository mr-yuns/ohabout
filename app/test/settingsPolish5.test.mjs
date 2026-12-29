// 설정·로그인 다듬기 지킴(round 5, 흰 위에 흰 전체 점검): 묶음 제목과 카드 간격, 접는 구역 한 모양, 고르기 칸 글,
// 빈 목록 줄, 받은 의견 카드, 에이전트 검색 빈 결과, 내 방식 카드, 시각 줄 '~', 안쪽 확인 단추, 메뉴 고정 줄 틈,
// 확인 창 바닥 띠 모서리, 작은 창 로그인 폼, 소개 판 카드 그림자.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// CSS 규칙 하나의 본문(선택자가 정확히 같은 마지막 규칙: 뒤 규칙이 앞 규칙을 이겨요)
const rule = (css, selector) => {
  const at = css.lastIndexOf(`${selector} {`);
  assert.ok(at >= 0, `규칙이 없어요: ${selector}`);
  return css.slice(at, css.indexOf('}', at));
};
const page = src('src/settingsPage.css');

test('group headings sit 8px above their card on the appearance and bot pages', () => {
  assert.match(rule(page, '.page.settings .set-look-c > h3'), /margin-bottom: -16px;/);
  assert.match(rule(page, '.page.settings .set-body h3 > .set-h3-right'), /height: 1lh;/);
  assert.match(rule(page, '.page.settings .set-body > h3:has(> .set-h3-right)'), /margin-bottom: -12px;/);
});

test('every folded section has one look: title, count or summary, chevron at the far right', () => {
  const adv = rule(page, '.page.settings .set-advanced');
  assert.match(adv, /border-top: 0;/);
  assert.match(rule(page, '.page.settings .set-advanced-chev'), /order: 3; margin-left: auto;/);
  assert.match(rule(page, '.page.settings .agent-group-chev'), /margin-left: auto;/);
  assert.match(rule(page, '.page.settings .agent-group-toggle[aria-expanded="true"] > .agent-group-chev'), /rotate\(90deg\)/);
  // 터미널로 여는 에이전트: 접는 단추 안에 제목 · 개수 · 설명 · › 순서(›가 맨 뒤)
  const jsx = src('src/dialogs/Settings.jsx');
  const toggle = jsx.slice(jsx.indexOf('className="agent-group-toggle"'), jsx.indexOf('</button>', jsx.indexOf('className="agent-group-toggle"')));
  const order = ['{title}', 'set-countchip', 'agent-group-hint', 'agent-group-chev'].map((k) => toggle.indexOf(k));
  assert.ok(order.every((n) => n > 0), toggle);
  assert.deepEqual([...order].sort((a, b) => a - b), order, toggle);
});

test('segmented choices keep labels on one line and centered when they have no description', () => {
  assert.match(rule(page, '.page.settings .set-row > .seg > .seg-item, .page.settings .set-row > .seg > .seg-item > *'), /white-space: nowrap;/);
  // 가운데 맞춤은 앱 전체 나눔 단추의 규칙이에요(창·설정·처음 설정이 같음)
  assert.match(rule(src('src/interact.css'), '.seg > .seg-item:not(.tall) > .seg-top:not(:has(> :nth-child(2)))'), /justify-content: center; text-align: center;/);
});

test('empty list rows start at the card edge and the feedback list sits in a card', () => {
  assert.match(rule(page, '.page.settings .set-body .user-list.set-card > li.list-empty'), /text-align: left;/);
  const fb = rule(page, '.page.settings .set-body .fb-list');
  assert.match(fb, /border: 1px solid var\(--line\);/);
  assert.match(fb, /background: var\(--glass-strong-solid\);/);
  assert.match(rule(page, '.page.settings .set-body .fb-head'), /margin-right: 0;/);
});

test('an agent search with no match shows one line instead of two empty cards', () => {
  const jsx = src('src/dialogs/Settings.jsx');
  assert.match(jsx, /\{open && agents\.length > 0 && \(/);
  assert.match(jsx, /className="set-rows agent-none"/);
  for (const lang of ['ko', 'en']) {
    const { t } = createI18n(lang);
    const line = t('settings.agents.noMatch', { query: 'zzzz' });
    assert.ok(line.includes('zzzz') && line !== 'settings.agents.noMatch', `${lang}: ${line}`);
  }
});

test('my style keeps its intro under the heading and the learn toggle as a plain row', () => {
  const jsx = src('src/components/MyStyleSettings.jsx');
  const intro = jsx.indexOf("t('settings.myStyle.intro')");
  const card = jsx.indexOf('<div className="set-card my-style-card">');
  assert.ok(intro > 0 && card > intro, '설명은 카드 앞(제목 아래)');
  const row = jsx.slice(jsx.indexOf('<div className="set-row">', card), jsx.indexOf('<Toggle', card));
  assert.match(row, /settings\.myStyle\.learnToggle/);
  assert.doesNotMatch(row, /set-row-desc/);
});

test('the time range tilde, inner confirm buttons and the sticky menu header line up', () => {
  assert.match(rule(page, '.page.settings .limit-input > .select + .hint'), /min-width: 0;/);
  assert.match(rule(page, '.page.settings .set-body .report-card .report-form .btn:not(.sm), .page.settings .set-body .block-card .block-confirm .btn'), /margin: 0;/);
  assert.match(rule(page, '.page.settings .set-body .report-card .report-form > :is(.btn, .tip-wrap)'), /justify-self: end;/);
  assert.match(rule(page, '.page.settings .set-body .block-card .block-confirm'), /minmax\(0, 1fr\) auto auto/);
  // 돌아가기 줄: 높이 40 + 위 여백 8 = 48. 프로필 줄은 그 바로 아래에 붙어요(틈으로 메뉴 글자가 비치지 않게).
  assert.match(rule(page, '.page.settings .set-back'), /height: 40px;[^}]*padding: 8px 24px 0;[^}]*box-sizing: content-box;/);
  assert.match(rule(page, '.page.settings .set-nav > .set-profile'), /top: 48px; width: auto;/);
});

test('window footers have no fill, so nothing square shows past rounded dialog corners', () => {
  const frame = src('src/dialogsFrame.css');
  assert.match(src('src/styles.css'), /\.modal\.confirm \{[^}]*overflow: visible;/);
  assert.doesNotMatch(rule(frame, '.modal-foot'), /background/);
  assert.doesNotMatch(rule(src('src/settingsPage.css'), '.set-foot-bar'), /background/);
  assert.doesNotMatch(rule(src('src/shell.css'), '.palette-foot'), /background/);
});

test('the sign-in form fits the smallest window and the example cards keep their shadow', () => {
  const css = src('src/auth.css');
  const at = css.indexOf('@container auth (max-height: 652px)');
  assert.ok(at >= 0);
  const small = css.slice(at, css.indexOf('\n}', at));
  for (const r of ['.au-pane { gap: 12px; }', '.au-form { gap: 10px; }', '.auth .au-fld .input, .auth .input.au-in { height: var(--h-input); }', '.au-accpick { min-height: 46px; }', '.au-head h1 { font-size: var(--fs-page); }']) assert.ok(small.includes(r), r);
  assert.match(rule(css, '.au-bstage'), /overflow: clip; overflow-clip-margin: 28px;/);
});
