// 글라스 개편 2단계 · 로그인 전 화면(design/glass-redesign MacLogin·MacSignupCode).
// 오로라 바탕은 한 번, 왼쪽 소개 판·오른쪽 폼 판은 유리, 예시 장면 글씨는 사전에서(언어를 바꾸면 모두 바뀜),
// 가입은 단계 표시, 표지는 검은 칸 흰 표지예요.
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
  `export { default as Auth, BootScreen, AccountsScreen } from ${JSON.stringify(src('components/Auth.jsx'))};`,
  `export { Mark, StepBar } from ${JSON.stringify(src('components/authParts.jsx'))};`,
  `export { accountTone, toneOf } from ${JSON.stringify(src('lib/format.js'))};`,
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

test('로그인 틀: 오로라 없이 단색 바탕, 소개 판은 중간 유리·폼 판은 진한 유리, 아래 링크 세 칸과 렌즈', () => {
  const html = draw('ko', m.Auth, props);
  assert.equal(count(html, /class="aurora/g), 0);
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

test('예전 자료 안내는 없어요(소유자 결정: 예전 이름의 자료를 가져오지 않음), 카드가 판의 첫 내용', () => {
  const html = draw('ko', m.Auth, props);
  assert.doesNotMatch(html, /old-data-note|au-under|예전 자료/);
  assert.ok(html.indexOf('class="au-card') > 0);
});

test('가입 단계 표시: ko·en 문구와 채운 막대 수', () => {
  const ko = draw('ko', m.StepBar, { n: 1, total: 2 });
  assert.match(ko, /가입 1\/2/);
  assert.equal(count(ko, /<i class="on">/g), 1);
  const en = draw('en', m.StepBar, { n: 2, total: 2 });
  assert.match(en, /Sign-up 2 of 2/);
  assert.equal(count(en, /<i class="on">/g), 2);
});

test('표지: 고른 아이콘 색의 둥근 칸, 가장자리 선, 화면 읽기에서는 숨김', () => {
  const html = draw('ko', m.Mark, { size: 30 });
  assert.match(html, /<svg class="au-mark" width="30" height="30"[^>]*aria-hidden="true"/);
  assert.match(html, /data-icon="sea"/);
  assert.match(html, /class="au-mark-tile"/);
  assert.match(html, /class="au-mark-edge"/);
  assert.equal(count(html, /--on-light:#[0-9A-F]{6};--on-dark:#[0-9A-F]{6}/g), 4);
  assert.match(draw('ko', m.Mark, { icon: 'candy' }), /data-icon="candy"/);
});

test('시작 화면도 단색 바탕 위 유리 카드이고 영어에는 한글이 없어요', () => {
  const en = draw('en', m.BootScreen);
  assert.doesNotMatch(en, /class="aurora/);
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

test('저장된 계정과 본인 확인 화면은 앱 위를 모두 덮고, 로그인한 사람에게 앱 소개를 다시 보여 주지 않아요', () => {
  const css = fs.readFileSync(src('auth.css'), 'utf8'), auth = fs.readFileSync(src('components/Auth.jsx'), 'utf8');
  // .au-shell 의 position: relative 가 파일 뒤쪽에 있어서, 한 클래스로만 적으면 져서 채널 옆 칸으로 끼어들었어요.
  assert.match(css, /\.auth\.au-shell\.au-over \{ position: absolute; inset: 0; z-index: 60; \}/);
  assert.doesNotMatch(css, /\n\.auth\.au-over \{/);
  assert.match(auth, /\{!over && <Brand /);
  assert.match(auth, /<Shell over scene="intro" serverUrl=\{serverUrl\} links=\{false\} onClose=\{onClose\}>/);
});

test('저장된 계정의 동그라미는 앱 안의 아바타와 같은 색이에요(고른 색, 없으면 계정 번호)', () => {
  assert.equal(m.accountTone({ userId: 14, tone: 5 }), 5);
  assert.equal(m.accountTone({ userId: 14, tone: 0 }), 0);
  assert.equal(`tone-${m.accountTone({ userId: 14, tone: null })}`, m.toneOf(14));
  assert.equal(m.accountTone({ userId: 14 }), 2);
  const mac = fs.readFileSync(src('components/Auth.jsx'), 'utf8'), phone = fs.readFileSync(new URL('../../mobile/src/ui/Auth.jsx', import.meta.url), 'utf8');
  assert.equal(count(mac, /`tone\$\{accountTone\(a\)\}`/g), 1);
  assert.equal(count(mac, /<AccountFace a=\{a\}/g), 2);
  assert.equal(count(phone, /`tone\$\{accountTone\(a\)\}`/g), 1);
});

test('계정 바꾸기와 계정 추가는 제목과 줄만 보여요(누르면 아는 일을 글로 설명하지 않음)', () => {
  for (const locale of ['ko', 'en']) {
    assert.doesNotMatch(draw(locale, m.AccountsScreen, { serverUrl: 'https://example.test', onClose() {}, onSwitch() {}, onAdd() {} }), /<(p|small)[ >]/);
    assert.doesNotMatch(draw(locale, m.Auth, { ...props, adding: { id: 'x', add: true }, onCancelAdd() {} }), /class="au-head"><h1>[^<]*<\/h1><p[ >]/);
  }
});
