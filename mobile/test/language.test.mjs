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
    assert.match(ko, /시스템 설정 따르기/);
    assert.match(ko, /한국어/);
    assert.match(ko, /English/);
    const en = draw('en', 'auto');
    assert.match(en, /Match system/);
    assert.match(en, /한국어/, '언어 이름은 늘 그 언어로');
  });
});

test('연결: 설정 줄·경로·루트 제공자·기기 언어 입력이 이어져 있다', () => {
  assert.match(read('src/ui/Me.jsx'), /onGo\('settings\.language'\)/);
  assert.match(read('src/ui/routes.jsx'), /'settings\.language':[^\n]*setShared\('language'/);
  assert.match(read('src/ui/MobileApp.jsx'), /<I18nProvider locale=\{locale\}>/);
  // 기기 언어 입력은 시작부도 쓰는 가벼운 파일(deviceLocale.js)에 있고 platform.js 가 다시 내보내요. 시작부는 그 언어의 사전을 받은 뒤 번역기를 맞춰요.
  assert.match(read('src/bridge/deviceLocale.js'), /export function deviceLocaleInput\(\)/);
  assert.match(read('src/bridge/platform.js'), /export \{ deviceLocaleInput \} from '\.\/deviceLocale\.js'/);
  assert.match(read('src/main.jsx'), /const firstLocale = lastLocale\(deviceLocaleInput\);/);
  assert.match(read('src/main.jsx'), /loadLocale\(firstLocale\)[^\n]*\n[^\n]*\n?[\s\S]*applyLocale\(await packsReady\)/);
});

test('번역된 화면(탭 막대·찾기): 저장된 언어로 첫 그리기, 제공자 언어가 바뀌면 다시 로드 없이 같은 화면이 새 언어로', async () => {
  await withServer(async (server) => {
    const { lastLocale, applyLocale, LAST_LOCALE_KEY } = await server.ssrLoadModule('/src/ui/locale.js');
    const { TabBar } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    const { default: Search } = await server.ssrLoadModule('/src/ui/Search.jsx');
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const device = () => ({ languages: ['ko-KR'], region: 'KR' });
    const screen = (locale) => React.createElement(I18nProvider, { locale }, React.createElement(React.Fragment, null,
      React.createElement(TabBar, { tab: 'home', counts: {}, onTab() {} }),
      React.createElement(Search, { c: { rooms: [], space: null, go() {}, openRoom() {} }, onClose() {}, onTab() {} })));
    try {
      // 콜드 스타트: 남긴 언어(en)가 기기 언어(ko)보다 먼저라 첫 그리기부터 영어
      const saved = store({ [LAST_LOCALE_KEY]: 'en' });
      const first = applyLocale(lastLocale(device, saved), saved);
      assert.equal(first, 'en');
      const cold = renderToStaticMarkup(screen(first));
      assert.match(cold, /Channels/);
      assert.match(cold, /Ask or search anything/);
      assert.doesNotMatch(cold.replace(/<[^>]+>/g, '|'), /[가-힣]/);
      // 같은 트리를 언어만 바꿔 다시 그리면(제공자 값만 바뀜) 새 언어로
      setLocale('ko');
      const switched = renderToStaticMarkup(screen('ko'));
      assert.match(switched, /채널/);
      assert.match(switched, /무엇이든 묻거나 검색/);
      assert.doesNotMatch(switched, /Channels|Ask or search anything/);
    } finally { setLocale('ko'); }
  });
});

test('같은 화면 요소를 그대로 두고 제공자 언어만 바꾸면 새 언어로 읽힌다(마운트된 루트의 구독 경로)', async () => {
  await withServer(async (server) => {
    const { TabBar } = await server.ssrLoadModule('/src/ui/Tabs.jsx');
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    // 자식 요소를 한 번만 만들어 두 번 그려요: 새로 만들지 않은 같은 요소가 문맥(useT) 값만으로 언어를 따라가요(jsdom 이 없어 마운트 대신 이 경로를 확인)
    const child = React.createElement(TabBar, { tab: 'home', counts: {}, onTab() {} });
    try {
      assert.match(renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' }, child)), /Channels/);
      assert.match(renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, child)), /채널/);
      assert.match(renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' }, child)), /Channels/);
    } finally { setLocale('ko'); }
    // 루트(MobileApp)는 언어를 상태로 쥐고, 계정 설정이 오면 같은 상태를 바꿔 제공자에 내려요(다시 로드 없음)
    const src = read('src/ui/MobileApp.jsx');
    assert.match(src, /const \[locale, setLocale\] = useState\(\(\) => lastLocale\(deviceLocale\)\)/);
    // 새 언어 사전을 받은 뒤에 바꿔요(받는 동안은 지금 언어 그대로, 마지막 요청만)
    assert.match(src, /const next = resolvePhoneLocale\(setting, deviceLocale\), mine = \+\+langSeq\.current;/);
    assert.match(src, /loadLocale\(next\)\.then\(\(\) => \{ if \(mine === langSeq\.current\) setLocale\(applyLocale\(next\)\); \}, \(err\) => \{ if \(mine === langSeq\.current\) localeLoadFailed\(next, err\); \}\);/); // 받기 실패: 지금 언어로 두고 알림(i18nLazy.test)
    assert.match(src, /<I18nProvider locale=\{locale\}>/);
  });
});

test('설정 화면(Me): 같은 트리를 제공자 언어만 바꿔 다시 그리면 새 언어로(다시 로드 없이)', async () => {
  await withServer(async (server) => {
    const { default: Settings } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const noop = () => {};
    const room = { on: noop, off: noop, api: async () => ({}), prefs: { get: () => null, set: noop } };
    const screen = (locale) => React.createElement(I18nProvider, { locale }, React.createElement(Settings, { room, user: { id: 1, name: 'A', email: 'a@example.com' }, org: null, onGo: noop, onBack: noop, toast: noop, tab: true }));
    try {
      setLocale('en');
      const en = renderToStaticMarkup(screen('en'));
      assert.match(en, /Phone notifications/);
      assert.match(en, /Sign out/);
      assert.doesNotMatch(en.replace(/<[^>]+>/g, '|'), /[가-힣]/);
      setLocale('ko');
      const ko = renderToStaticMarkup(screen('ko'));
      assert.match(ko, /폰 알림/);
      assert.match(ko, /로그아웃/);
      assert.doesNotMatch(ko, /Phone notifications|Sign out/);
    } finally { setLocale('ko'); }
  });
});
