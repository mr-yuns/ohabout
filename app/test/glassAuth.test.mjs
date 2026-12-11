// 글라스 개편 2단계 · 로그인 전 화면(design/glass-redesign MacLogin·MacSignupCode).
// 오로라 바탕은 한 번, 왼쪽 소개 판·오른쪽 폼 판은 유리, 예시 장면 글씨는 사전에서(언어를 바꾸면 모두 바뀜),
// 예전 자료 안내는 카드 위 띠, 가입은 단계 표시, 표지는 검은 칸 흰 표지예요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-glass-auth-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as Auth, BootScreen } from ${JSON.stringify(src('components/Auth.jsx'))};`,
  `export { Mark, StepBar } from ${JSON.stringify(src('components/authParts.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.md': 'text' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const props = { serverUrl: 'https://example.test', lastEmail: '', notice: '', onLoggedIn() {}, onSwitchAccount() {}, onDeletionCheck() {} };
const count = (html, re) => (html.match(re) || []).length;

test('로그인 틀: 오로라 한 번, 소개 판은 중간 유리·폼 판은 진한 유리, 아래 링크 세 칸과 렌즈', () => {
  const html = draw('ko', m.Auth, props);
  assert.equal(count(html, /class="aurora/g), 1);
  assert.match(html, /<aside class="glass-panel glass-mid au-brand rise"/);
  assert.match(html, /<main class="glass-panel glass-strong au-main no-drag rise"/);
  assert.match(html, /class="au-lens"/);
  assert.equal(count(html, /class="k[123]"/g), 3);
});

test('예시 장면 글씨는 사전에서 와요: 영어로 그리면 시간·이름·말풍선이 영어, 한국어는 한국어', () => {
  const en = draw('en', m.Auth, props);
  assert.match(en, /2:10 PM/);
  assert.match(en, /2:11 PM/);
  assert.deepEqual(en.match(/.{0,30}[가-힣]+.{0,20}/g), null);
  const ko = draw('ko', m.Auth, props);
  assert.match(ko, /오후 2:10/);
  assert.match(ko, /채널 · 주말 모임|주말 모임/);
});

test('예전 자료 안내는 카드 위 띠로 먼저 나와요(작은 창에서도 첫 화면에 보이게)', () => {
  const html = draw('ko', m.Auth, { ...props, oldData: true });
  const band = html.indexOf('old-data-note');
  const card = html.indexOf('class="au-card');
  assert.ok(band > 0 && card > 0 && band < card, '띠가 카드보다 앞');
});

test('가입 단계 표시: ko·en 문구와 채운 막대 수', () => {
  const ko = draw('ko', m.StepBar, { n: 1, total: 2 });
  assert.match(ko, /가입 2단계 중 1단계/);
  assert.equal(count(ko, /<i class="on">/g), 1);
  const en = draw('en', m.StepBar, { n: 2, total: 2 });
  assert.match(en, /Step 2 of 2/);
  assert.equal(count(en, /<i class="on">/g), 2);
});

test('표지: 검은 둥근 칸에 흰 표지, 어둡게용 가장자리 선, 화면 읽기에서는 숨김', () => {
  const html = draw('ko', m.Mark, { size: 30 });
  assert.match(html, /<svg class="au-mark" width="30" height="30"[^>]*aria-hidden="true"/);
  assert.match(html, /fill="#191A1C"/);
  assert.match(html, /class="au-mark-edge"/);
  assert.match(html, /fill="#FAF9F6"/);
});

test('시작 화면도 오로라 위 유리 카드이고 영어에는 한글이 없어요', () => {
  const en = draw('en', m.BootScreen);
  assert.match(en, /class="aurora/);
  assert.match(en, /glass-panel glass-strong au-bootc/);
  assert.doesNotMatch(en, /[가-힣]/);
});

test('로그인 화면 CSS: 입력칸 경계는 --field-line, 렌즈는 고른 링크로 미끄러지고 움직임 줄이기면 멈춰요', () => {
  const css = fs.readFileSync(src('auth.css'), 'utf8');
  assert.match(css, /\.auth \.au-fld \.input, \.auth \.input\.au-in \{[^}]*var\(--field-line\)/);
  assert.match(css, /\.au-links:has\(\.k3:hover, \.k3:focus-visible\) \.au-lens \{ opacity: 1; transform: translateX\(200%\); \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.au-inrow\.new, \.au-open, \.au-cn1, \.au-cn2 \{ animation: none !important; \}/);
  assert.doesNotMatch(css, /infinite/, "로그인 화면에는 계속 도는 움직임이 없어요");
});

test('인증 화면의 두 카드와 시작 화면은 운영체제 창 버튼 아래에서 시작해요', async () => {
  const { trafficLights } = await import('../electron/trafficLights.mjs');
  const css = fs.readFileSync(src('auth.css'), 'utf8');
  const top = Number(css.match(/\.auth\.au-shell, \.auth\.au-boot \{ padding-top: (\d+)px;/)?.[1]);
  for (const os of ['15.5', '27.2']) {
    const controls = trafficLights(os);
    assert.ok(top >= controls.position.y + controls.size + 8, os);
  }
  assert.match(css, /\.au-scroll \{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
});

test('가입·복구 폼은 서버 검증 전에 입력한 숫자를 성공으로 표시하지 않아요', () => {
  const auth = fs.readFileSync(src('components/Auth.jsx'), 'utf8');
  for (const id of ['signup-code', 'recovery-code']) {
    const input = auth.match(new RegExp('<CodeInput id="' + id + '"[^\\n]+'))?.[0];
    assert.ok(input);
    assert.doesNotMatch(input, /'ok'/);
  }
});

test('앱 안의 로그인과 부팅 화면은 두 언어 모두 내부 브랜드 이름을 보여요', () => {
  for (const locale of ['ko', 'en']) {
    for (const [component, input] of [[m.Auth, props], [m.BootScreen, {}]]) {
      const html = draw(locale, component, input);
      assert.ok(html.includes('Oh! About'));
      assert.doesNotMatch(html, />OhAbout</);
    }
  }
});
