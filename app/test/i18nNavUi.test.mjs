// Mac 화면(셸·탐색): 영어로 그리면 영어 글이 나오고 한글이 남지 않으며, 한국어로 그리면 그대로다.
// i18nProvider.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-nav-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { AppCrash } from ${JSON.stringify(src('ErrorBoundary.jsx'))};`,
  `export { default as TopBar } from ${JSON.stringify(src('components/TopBar.jsx'))};`,
  `export { HelpIcon } from ${JSON.stringify(src('ui.jsx'))};`,
  `export { default as Rail } from ${JSON.stringify(src('components/Rail.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const draw = (locale, Comp, props = {}) => renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props)));
const HANGUL = /[가-힣]/;

test('앱 오류 화면: 영어로는 영어 안내, 한국어로는 그대로', () => {
  const en = draw('en', m.AppCrash);
  assert.match(en, /Something went wrong/);
  assert.doesNotMatch(en, HANGUL);
  assert.match(draw('ko', m.AppCrash), /문제가 생겼어요|다시 시도/);
});

test('도움말 아이콘: 영어로는 영어 이름표', () => {
  const en = draw('en', m.HelpIcon, { label: 'Name' });
  assert.match(en, /Help for Name|Name help/i);
  assert.doesNotMatch(en, HANGUL);
});

test('위 막대: 검색 자리 글이 영어로 나오고 한글이 없음', () => {
  const props = { sideW: 280, winW: 1200, onSearch() {}, spaces: [], selected: null, user: { id: 1, name: 'Mina' } };
  const en = draw('en', m.TopBar, props);
  assert.match(en, /Ask or search anything/);
  assert.doesNotMatch(en, HANGUL);
});

test('왼쪽 막대: 목록 단추 이름이 영어로 나오고 한글이 없음(모듈 단계 t 는 core 언어를 따름)', () => {
  m.setLocale('en');
  try {
    const en = draw('en', m.Rail, { user: { id: 1, name: 'Mina' }, space: { id: 1, name: 'Team' }, counts: {}, onList() {}, onSettings() {}, onProfile() {} });
    for (const label of ['Home', 'Channels', 'Direct messages', 'Agents']) assert.ok(en.includes(label), label);
    assert.doesNotMatch(en.replace(/Mina|Team/g, ''), HANGUL);
  } finally { m.setLocale('ko'); }
  const ko = draw('ko', m.Rail, { user: { id: 1, name: 'Mina' }, space: { id: 1, name: 'Team' }, counts: {}, onList() {}, onSettings() {}, onProfile() {} });
  for (const label of ['홈', '채널', '다이렉트 메시지', '에이전트']) assert.ok(ko.includes(label), label);
});
