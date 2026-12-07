// Mac 화면(설정·계정·로그인·첫 설정): 영어로 그리면 영어 글이 나오고 한글이 남지 않으며, 한국어로 그리면 그대로다.
// i18nNavUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup). 사용자·봇이 쓴 글(메시지 본문, 이름)은 번역하지 않으므로 견본 자료는 영어로 둔다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-settings-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as Auth, BootScreen, ConnectScreen } from ${JSON.stringify(src('components/Auth.jsx'))};`,
  `export { default as Onboarding, ResumeCard, StartList } from ${JSON.stringify(src('components/Onboarding.jsx'))};`,
  `export { default as WhatsNewDialog } from ${JSON.stringify(src('dialogs/WhatsNewDialog.jsx'))};`,
  `export { default as DeleteAccount } from ${JSON.stringify(src('dialogs/AccountDelete.jsx'))};`,
  `export { GuideText } from ${JSON.stringify(src('components/Guide.jsx'))};`,
  `export { THEME_MODE_OPTIONS, ACCENT_OPTIONS } from ${JSON.stringify(src('components/ThemePicker.jsx'))};`,
  `export { FEEDBACK_KINDS, FEEDBACK_STATUSES } from ${JSON.stringify(src('lib/feedback.js'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const HANGUL = /[가-힣]/;
// 모듈 단계의 t(core)도 같은 언어를 따르도록 core 언어를 함께 맞춘다.
const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const noHangul = (html, what) => assert.deepEqual(html.match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

test('로그인 화면: 영어로는 영어 글, 한국어로는 그대로', () => {
  const props = { serverUrl: 'https://example.test', lastEmail: '', notice: '', onLoggedIn() {}, onSwitchAccount() {}, onDeletionCheck() {} };
  const en = draw('en', m.Auth, props);
  assert.match(en, /Log in|Sign in/i);
  noHangul(en, 'auth en');
  assert.match(draw('ko', m.Auth, props), /로그인/);
  noHangul(draw('en', m.BootScreen), 'boot en');
  const conn = draw('en', m.ConnectScreen, { serverUrl: 'https://example.test', tries: 2, onRetry() {}, onOtherAccount() {} });
  noHangul(conn, 'connect en');
  assert.match(draw('ko', m.ConnectScreen, { serverUrl: 'https://example.test', tries: 2, onRetry() {}, onOtherAccount() {} }), /[가-힣]/);
});

test('첫 설정: 단계 화면·이어 하기 카드·시작 목록(줄 목록)', () => {
  const user = { id: 1, name: 'Mina', email: 'mina@example.test' };
  const en = draw('en', m.Onboarding, { flow: 'full', step: '', user, prefs: {}, onPrefs() {}, onUser() {}, onProgress() {}, onFinish() {}, onQuit() {}, onToast() {} });
  noHangul(en, 'onboarding en');
  assert.match(draw('ko', m.Onboarding, { flow: 'full', step: '', user, prefs: {}, onPrefs() {}, onUser() {}, onProgress() {}, onFinish() {}, onQuit() {}, onToast() {} }), /[가-힣]/);
  const resume = draw('en', m.ResumeCard, { progress: { total: 5, done: 2, next: 'look' }, onGo() {}, onLater() {}, onClose() {} });
  noHangul(resume, 'resume en');
  const list = draw('en', m.StartList, { done: [0, 2], folded: false, onToggle() {}, onDo() {}, onFold() {}, onClose() {} });
  assert.match(list, /2 \/ 4/);
  noHangul(list, 'start list en');
  assert.match(draw('ko', m.StartList, { done: [0], folded: false, onToggle() {}, onDo() {}, onFold() {}, onClose() {} }), /[가-힣]/);
});

test('새 소식 창: 영어로는 한글 없음(릴리스 본문은 자료라 영어 견본)', () => {
  const releases = [
    { id: '1.2.0', date: '2026-12-01', features: [{ name: 'Faster search', body: 'Search is quicker.' }], fixes: ['Fixed a crash'] },
    { id: '1.1.0', date: '2026-11-01', features: [{ name: 'Themes', body: 'New colors.' }], fixes: [] },
  ];
  const en = draw('en', m.WhatsNewDialog, { releases, onClose() {} });
  assert.match(en, /Faster search/);
  noHangul(en, 'whatsnew en');
  assert.match(draw('ko', m.WhatsNewDialog, { releases, onClose() {} }), /[가-힣]/);
});

test('계정 삭제 창·테마 선택지·의견 종류 이름표', () => {
  noHangul(draw('en', m.DeleteAccount), 'delete account en');
  m.setLocale('en');
  try {
    const labels = [...m.THEME_MODE_OPTIONS, ...m.ACCENT_OPTIONS, ...m.FEEDBACK_KINDS, ...m.FEEDBACK_STATUSES].map((o) => o.label).filter((s) => typeof s === 'string');
    assert.ok(labels.length > 6);
    for (const s of labels) assert.doesNotMatch(s, HANGUL, s);
  } finally { m.setLocale('ko'); }
  m.setLocale('ko');
  assert.ok(m.THEME_MODE_OPTIONS.some((o) => HANGUL.test(o.label)));
});
