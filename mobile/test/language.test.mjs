// 폰의 언어: 기기 언어로 자동 풀기, 마지막 언어를 첫 그리기 전에 적용, 언어 줄·화면
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const withServer = async (fn) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
};
const store = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };

test('같은 해석기: 기기 언어가 en-US 여도 지역이 KR 이면 ko, 설정이 en 이면 en', async () => {
  await withServer(async (server) => {
    const { resolvePhoneLocale } = await server.ssrLoadModule('/src/ui/locale.js');
    assert.equal(resolvePhoneLocale('auto', () => ({ languages: ['en-US'], region: 'KR' })), 'ko');
    assert.equal(resolvePhoneLocale('auto', () => ({ languages: ['en-US'], region: 'US' })), 'en');
    assert.equal(resolvePhoneLocale('auto', () => ({ languages: ['ko-KR'], region: 'US' })), 'ko');
    assert.equal(resolvePhoneLocale('en', () => ({ languages: ['ko-KR'], region: 'KR' })), 'en');
    assert.equal(resolvePhoneLocale('auto', undefined), 'en');
  });
});

test('마지막으로 쓴 언어를 첫 그리기 전에 적용하고, 바뀌면 다시 남긴다', async () => {
  await withServer(async (server) => {
    const { lastLocale, applyLocale, LAST_LOCALE_KEY } = await server.ssrLoadModule('/src/ui/locale.js');
    const { getLocale, setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname); // 같은 묶음의 번역기
    const device = () => ({ languages: ['ko-KR'], region: 'KR' });
    try {
      assert.equal(lastLocale(device, store({ [LAST_LOCALE_KEY]: 'en' })), 'en', '남긴 언어가 기기 언어보다 먼저');
      assert.equal(lastLocale(device, store()), 'ko', '없으면 기기 언어');
      assert.equal(lastLocale(device, store({ [LAST_LOCALE_KEY]: 'fr' })), 'ko', '모르는 값은 기기 언어');
      const s = store({ [LAST_LOCALE_KEY]: 'en' });
      setLocale('ko');
      assert.equal(applyLocale(lastLocale(device, s), s), 'en');
      assert.equal(getLocale(), 'en', '번역기가 첫 그리기 전에 en');
      applyLocale('ko', s);
      assert.equal(s.m.get(LAST_LOCALE_KEY), 'ko', '바뀌면 기기에 남김');
      assert.equal(getLocale(), 'ko');
    } finally { setLocale('ko'); }
  });
});

test('언어 화면: 세 선택지를 각 언어 이름으로 보여 주고 고른 것을 표시', async () => {
  await withServer(async (server) => {
    const { LanguagePage } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const draw = (locale, language) => renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(LanguagePage, { language, onLanguage() {}, onBack() {} })));
    const ko = draw('ko', 'en');
    assert.match(ko, /자동\(기기 따름\)/);
    assert.match(ko, /한국어/);
    assert.match(ko, /English/);
    const en = draw('en', 'auto');
    assert.match(en, /Automatic \(device\)/);
    assert.match(en, /한국어/, '언어 이름은 늘 그 언어로');
  });
});

test('연결: 설정 줄·경로·루트 제공자·기기 언어 입력이 이어져 있다', () => {
  assert.match(read('src/ui/Me.jsx'), /onGo\('settings\.language'\)/);
  assert.match(read('src/ui/routes.jsx'), /'settings\.language':[^\n]*setShared\('language'/);
  assert.match(read('src/ui/MobileApp.jsx'), /<I18nProvider locale=\{locale\}>/);
  assert.match(read('src/bridge/platform.js'), /export function deviceLocaleInput\(\)/);
  assert.match(read('src/main.jsx'), /applyLocale\(lastLocale\(deviceLocaleInput\)\)/);
});
