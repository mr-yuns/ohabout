// 폰의 언어 팩: 등록된 모든 팩이 언어 화면에 보이고, 셋째 팩을 고르면 그 언어로(빠진 글은 영어로) 그려지며, 마지막 언어로 남아요.
// 셋째·넷째 언어는 앱에 등록하지 않고 시험용 등록표(app/test/fixtures/i18nPacks: pt 일부 번역 beta, ar 오른쪽→왼쪽 beta)로 바꿔 넣어 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { viteSwapPacks } from '../../app/test/fixtures/i18nPacks/swap.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const appPath = (p) => '/@fs' + new URL(`../../app/${p}`, import.meta.url).pathname;
const withServer = async (fn) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, plugins: [viteSwapPacks()] }); // 미리 묶기는 쓰지 않아요(다른 시험과 겹치면 닫히지 않고 멈춰요)
  try { await fn(server); } finally { await server.close(); }
};
const store = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };
// 고르기 줄: [언어 이름, 작은 표시]
const rows = (html) => [...html.matchAll(/<label class="switch-row[^"]*">(.*?)<\/label>/g)].map(([, row]) => {
  const text = (cls) => (row.split(`<span class="${cls}">`)[1] || '').replace(/<[^>]*>/g, ' ').trim().split(/\s{2,}/)[0] || '';
  return [text('nav-title'), text('nav-sub')];
});

test('언어 화면: 자동 + 등록된 모든 팩을 그 언어 이름으로, beta 팩에는 작은 표시', async () => {
  await withServer(async (server) => {
    const { LanguagePage } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const { I18nProvider } = await server.ssrLoadModule(appPath('src/lib/i18n.jsx'));
    const draw = (locale, language) => renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(LanguagePage, { language, onLanguage() {}, onBack() {} })));
    assert.deepEqual(rows(draw('ko', 'pt')), [['시스템 설정 따르기', ''], ['English', ''], ['العربية', '베타'], ['한국어', ''], ['Português', '베타']]);
    assert.deepEqual(rows(draw('en', 'auto')), [['Match system', ''], ['English', ''], ['العربية', 'Beta'], ['한국어', ''], ['Português', 'Beta']]);
    const pt = draw('pt', 'pt');
    assert.match(pt, /Idioma/, '번역한 키는 그 언어');
    assert.match(pt, />Sistema</);
    assert.match(pt, /aria-label="Back"/, '빠진 키는 영어');
    assert.match(pt, /<span lang="ar" dir="rtl">العربية<\/span>/);
  });
});

test('기기 언어·마지막 언어: 셋째 팩을 고르고 남겨요', async () => {
  await withServer(async (server) => {
    const { resolvePhoneLocale, lastLocale, applyLocale, LAST_LOCALE_KEY } = await server.ssrLoadModule('/src/ui/locale.js');
    const { getLocale, setLocale, t } = await server.ssrLoadModule(appPath('core/i18n/index.mjs'));
    try {
      assert.equal(resolvePhoneLocale('auto', () => ({ languages: ['pt-BR'], region: 'BR' })), 'pt', '기기 pt-BR → pt 팩');
      assert.equal(resolvePhoneLocale('ar', () => ({ languages: ['ko-KR'], region: 'KR' })), 'ar');
      assert.equal(lastLocale(() => ({ languages: ['ko-KR'] }), store({ [LAST_LOCALE_KEY]: 'pt' })), 'pt');
      assert.equal(lastLocale(() => ({ languages: ['ko-KR'] }), store({ [LAST_LOCALE_KEY]: 'fr' })), 'ko', '지운 팩·모르는 값은 기기 언어');
      const s = store();
      assert.equal(applyLocale('pt', s), 'pt');
      assert.equal(getLocale(), 'pt');
      assert.equal(t('common.cancel'), 'Cancelar');
      assert.equal(t('common.ok'), 'OK', '빠진 키는 영어');
      assert.equal(s.m.get(LAST_LOCALE_KEY), 'pt');
      assert.equal(applyLocale('fr', s), 'en', '등록되지 않은 값은 en');
    } finally { setLocale('ko'); }
  });
});
