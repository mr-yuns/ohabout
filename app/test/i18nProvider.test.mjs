// I18nProvider: locale 값이 바뀌면 아래 화면의 t 결과가 바뀌고, <html lang> 을 맞추며, 그리는 동안 core 의 언어를 건드리지 않는다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { getLocale, setLocale } from '../core/i18n/index.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'provider.mjs');
await build({ entryPoints: [new URL('../src/lib/i18n.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { I18nProvider, useT, pickLocale, applyHtmlLang } = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const Probe = () => { const { t, locale } = useT(); return React.createElement('span', null, `${locale}:${t('common.languageAuto')}`); };
const draw = (locale) => renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(Probe)));

test('locale 가 바뀌면 아래 화면의 t 결과가 바뀐다', () => {
  assert.match(draw('ko'), /ko:자동\(기기 따름\)/);
  assert.match(draw('en'), /en:Automatic \(device\)/);
  assert.match(draw('ko'), /ko:자동/);
});

test('모르는 값·auto 는 기준 언어 en 으로 둔다(core 의 createI18n·setLocale 과 같음)', () => {
  assert.equal(pickLocale('auto'), 'en');
  assert.equal(pickLocale(undefined), 'en');
  assert.equal(pickLocale('en'), 'en');
  assert.match(draw('auto'), /en:Automatic/);
});

test('그리는 동안 core 의 언어를 바꾸지 않는다(받는 자리에서 맞춤)', () => {
  setLocale('ko');
  draw('en');
  assert.equal(getLocale(), 'ko');
});

test('applyHtmlLang 은 <html lang> 을 적는다', () => {
  const doc = { documentElement: { lang: '' } };
  applyHtmlLang('en', doc);
  assert.equal(doc.documentElement.lang, 'en');
  applyHtmlLang('ko', doc);
  assert.equal(doc.documentElement.lang, 'ko');
});
