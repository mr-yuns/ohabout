// 언어 팩: 등록표, 기기 언어 맞추기, 빠진 키 대신 보여 주기, 고르기 화면, 설정값 검사, 기여 도구(ci/i18n-new·i18n-status).
// 셋째 언어는 앱에 등록하지 않고 시험용 팩(test/fixtures/i18nPacks: pt 일부 번역 beta, ar 오른쪽→왼쪽 beta)이나 메모리 속 사전으로 봐요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { PACKS, LOCALES, DEFAULT_LOCALE, isLocale, packMeta } from '../core/i18n/packs.mjs';
import { cleanLanguage, matchLocale, resolveLocale } from '../core/i18n/locale.mjs';
import { createI18n, getLocale, setLocale } from '../core/i18n/index.mjs';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';
import { packReport, collectStatus, paramsRead } from '../../ci/i18n-status.mjs';
import { codeProblem, registerInPacks, repointFallback } from '../../ci/i18n-new.mjs';
import { esbuildSwapPacks } from './fixtures/i18nPacks/swap.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..', '..');
const I18N = path.join(REPO, 'app', 'core', 'i18n');
const HANGUL = /[가-힣]/;

// 화면·설정 코드는 시험용 등록표(pt·ar)로 묶어요(시험을 정의하기 전에 묶음). 아래 '화면·설정 코드' 시험들이 씀.
const dir = fs.mkdtempSync(path.join(here, '.tmp-i18n-packs-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => path.join(here, '..', p);
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider, languageChoices, languageName, applyHtmlLang, pickLocale } from ${JSON.stringify(src('src/lib/i18n.jsx'))};`,
  `export { default as Settings } from ${JSON.stringify(src('src/dialogs/Settings.jsx'))};`,
  `export { setLocale, getLocale, t } from ${JSON.stringify(src('core/i18n/index.mjs'))};`,
  `export { LOCALES, LANGUAGE_SETTINGS } from ${JSON.stringify(src('core/i18n/locale.mjs'))};`,
  `export { cleanSetting } from ${JSON.stringify(src('core/settings.mjs'))};`,
  `export { isDefaultSetting } from ${JSON.stringify(src('core/settingsSync.mjs'))};`,
  `export { cleanPrefs } from ${JSON.stringify(src('electron/ipcGuard.mjs'))};`,
  `export { applyLocale } from ${JSON.stringify(src('electron/locale.mjs'))};`,
  `export { clock, num, deletedLine } from ${JSON.stringify(src('src/lib/format.js'))};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', packages: 'external', jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' }, plugins: [esbuildSwapPacks()] });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');


// ── 등록표 ──
test('등록표: index.mjs 가 있는 폴더는 모두 등록되고 meta.code 가 폴더 이름과 같아요', () => {
  const folders = fs.readdirSync(I18N, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(I18N, e.name, 'index.mjs'))).map((e) => e.name).sort();
  assert.deepEqual([...LOCALES].sort(), folders);
  for (const code of LOCALES) assert.equal(PACKS[code].meta.code, code);
  assert.equal(DEFAULT_LOCALE, 'en');
  assert.equal(LOCALES[0], 'en', 'en 먼저');
});

test('등록표: ko·en 의 meta 와 사전', () => {
  assert.deepEqual({ ...packMeta('ko') }, { code: 'ko', name: '한국어', englishName: 'Korean', dir: 'ltr', fallback: 'en', status: 'complete' });
  assert.deepEqual({ ...packMeta('en') }, { code: 'en', name: 'English', englishName: 'English', dir: 'ltr', fallback: null, status: 'complete' });
  assert.equal(PACKS.ko.dict, ko);
  assert.equal(PACKS.en.dict, en);
  assert.equal(isLocale('ko'), true);
  assert.equal(isLocale('KO'), false);
  assert.equal(isLocale('constructor'), false);
  assert.equal(packMeta('fr'), null);
});

test('서버 사본: 서버 파일만으로 등록표·사전·설정값 검사를 불러와요(사전은 서버에도 있는 파일만 import)', async () => {
  const server = (p) => pathToFileURL(path.join(REPO, 'server', 'src', p)).href;
  const packs = await import(server('i18n/packs.mjs'));
  assert.deepEqual([...packs.LOCALES], [...LOCALES]);
  const { createI18n: make } = await import(server('i18n/index.mjs'));
  assert.equal(make('ko').t('common.cancel'), '취소');
  const { cleanSetting } = await import(server('userSettings.mjs'));
  assert.deepEqual(cleanSetting('language', 'en'), { ok: true, value: 'en' });
  assert.equal(cleanSetting('language', 'xx').value, 'auto');
});

// ── 기기 언어 맞추기(메모리 속 등록 목록으로) ──
const MORE = ['en', 'ko', 'pt', 'pt-BR', 'zh-Hant', 'ar'];

test('matchLocale: 정확한 코드 → 기본 언어, 대소문자·밑줄 무시', () => {
  assert.equal(matchLocale('pt-BR', MORE), 'pt-BR');
  assert.equal(matchLocale('pt_br', MORE), 'pt-BR');
  assert.equal(matchLocale('pt-PT', MORE), 'pt');
  assert.equal(matchLocale('zh-Hant-TW', MORE), 'zh-Hant');
  assert.equal(matchLocale('zh-CN', MORE), '');
  assert.equal(matchLocale('kok-IN', MORE), '');
  assert.equal(matchLocale('', MORE), '');
});

test('matchLocale: 같은 언어의 다른 지역 팩, 중국어 지역 → 글자 체계', () => {
  const L = ['en', 'ko', 'pt-BR', 'zh-Hans', 'zh-Hant', 'sr-Latn'];
  assert.equal(matchLocale('pt-PT', L), 'pt-BR', '같은 언어의 다른 지역');
  assert.equal(matchLocale('pt', L), 'pt-BR');
  assert.equal(matchLocale('zh-TW', L), 'zh-Hant');
  assert.equal(matchLocale('zh_HK', L), 'zh-Hant');
  assert.equal(matchLocale('zh-MO', L), 'zh-Hant');
  assert.equal(matchLocale('zh-CN', L), 'zh-Hans');
  assert.equal(matchLocale('zh-SG', L), 'zh-Hans');
  assert.equal(matchLocale('zh-Hant-CN', L), 'zh-Hant', '체계를 직접 주면 그 체계');
  assert.equal(matchLocale('zh-CN', ['en', 'zh-Hant']), '', '간체 기기에 번체 팩을 고르지 않음');
  assert.equal(matchLocale('zh', ['en', 'zh-Hant']), '', '체계를 모르면 체계가 정해진 팩은 고르지 않음');
  assert.equal(matchLocale('sr-Cyrl-RS', L), '', '다른 체계');
  assert.equal(matchLocale('sr-RS', ['en', 'sr']), 'sr');
  assert.equal(matchLocale('en-GB', L), 'en');
  assert.equal(matchLocale('kok-IN', L), '', '언어 경계(ko 아님)');
  assert.equal(resolveLocale({ languages: ['pt-PT'], region: 'PT', locales: L }), 'pt-BR');
  assert.equal(resolveLocale({ languages: ['zh-TW'], region: 'TW', locales: L }), 'zh-Hant');
  assert.equal(resolveLocale({ languages: ['en-US', 'pt-PT'], region: 'KR', locales: L }), 'ko', '영어가 먼저면 예전 한국어 규칙');
});

test('matchLocale: 지역 코드 중국어 팩(zh-CN·zh-TW)도 기기 그대로 먼저, 다른 지역은 같은 글자 체계만', () => {
  const Z = ['en', 'ko', 'zh-CN', 'zh-TW'];
  assert.equal(matchLocale('zh-TW', Z), 'zh-TW', '정확한 코드가 먼저');
  assert.equal(matchLocale('zh-CN', Z), 'zh-CN');
  assert.equal(matchLocale('zh-Hant-TW', Z), 'zh-TW', '번체 기기 → 번체 지역 팩');
  assert.equal(matchLocale('zh-HK', Z), 'zh-TW');
  assert.equal(matchLocale('zh-MO', Z), 'zh-TW');
  assert.equal(matchLocale('zh-SG', Z), 'zh-CN');
  assert.equal(matchLocale('zh-Hans', Z), 'zh-CN');
  assert.equal(matchLocale('zh-CN', ['en', 'zh-TW']), '', '간체 기기에 번체 지역 팩을 고르지 않음');
  assert.equal(matchLocale('zh-TW', ['en', 'zh-CN']), '', '번체 기기에 간체 지역 팩을 고르지 않음');
  assert.equal(matchLocale('zh-Hant-TW', ['en', 'zh-CN']), '');
  assert.equal(resolveLocale({ languages: ['zh-HK'], region: 'HK', locales: Z }), 'zh-TW');
  // 체계가 붙은 팩과 기본 팩이 함께 있으면 지역으로 채운 체계가 기본 팩보다 먼저
  assert.equal(matchLocale('zh-TW', ['en', 'zh', 'zh-Hant']), 'zh-Hant');
  assert.equal(matchLocale('zh-CN', ['en', 'zh', 'zh-Hant']), 'zh', '간체 기기는 체계 없는 기본 팩');
  // 같은 언어의 다른 지역이 여럿이면 등록 순서(LOCALES 는 en 뒤 코드순)로 처음 것
  assert.equal(matchLocale('pt-PT', ['en', 'pt-AO', 'pt-BR']), 'pt-AO');
  // 번체 기기는 기본 zh 팩보다 같은 체계 지역 팩이 먼저, 간체 기기는 기본 zh 팩, 지역 없는 zh 는 간체
  const ZT = ['en', 'zh', 'zh-TW'];
  for (const d of ['zh-HK', 'zh-Hant-HK', 'zh-MO', 'zh-Hant']) assert.equal(matchLocale(d, ZT), 'zh-TW', d);
  assert.equal(matchLocale('zh-CN', ZT), 'zh');
  assert.equal(matchLocale('zh-HK', ['en', 'zh']), 'zh', '같은 체계 팩이 없으면 예전처럼 zh');
  assert.equal(matchLocale('zh', ['en', 'zh-CN', 'zh-TW']), 'zh-CN');
  // 체계 팩(zh-Hant)은 체계가 있는 기기 태그에서도 같은 체계 지역 팩보다 먼저
  for (const d of ['zh-Hant-HK', 'zh-Hant-MO', 'zh-HK']) assert.equal(matchLocale(d, ['en', 'zh-Hant', 'zh-TW']), 'zh-Hant', d);
  assert.equal(matchLocale('zh-Hant-TW', ['en', 'zh-Hant', 'zh-TW']), 'zh-TW', '기기 지역 팩이 체계 팩보다 먼저');
  assert.equal(matchLocale('zh-Hant-HK', ['en', 'zh-Hant', 'zh-HK']), 'zh-HK');
  // 같은 체계 지역 팩이 여럿이면 기기 지역과 같은 것이 먼저
  assert.equal(matchLocale('zh-Hant-TW', ['en', 'zh-HK', 'zh-TW']), 'zh-TW');
  assert.equal(matchLocale('zh-Hans-SG', ['en', 'zh-CN', 'zh-SG']), 'zh-SG');
  assert.equal(matchLocale('zh-MO', ['en', 'zh-HK', 'zh-TW']), 'zh-HK', '같은 지역이 없으면 등록 순서');
});

test('resolveLocale: 셋째 언어 팩도 고르고, 한국어 규칙과 예전 결과는 그대로', () => {
  const r = (o) => resolveLocale({ ...o, locales: MORE });
  assert.equal(r({ setting: 'pt' }), 'pt', '등록된 설정은 그대로');
  assert.equal(r({ setting: 'pt-BR', languages: ['ko-KR'], region: 'KR' }), 'pt-BR');
  assert.equal(r({ languages: ['pt-BR'], region: 'BR' }), 'pt-BR');
  assert.equal(r({ languages: ['pt-PT'] }), 'pt', 'pt-PT 기기 → 기본 언어 pt 팩');
  assert.equal(r({ languages: ['zh-Hant-TW'] }), 'zh-Hant');
  assert.equal(r({ languages: ['ja-JP', 'pt-BR'] }), 'pt-BR', '맞는 팩이 나올 때까지 다음 기기 언어를 봄');
  assert.equal(r({ languages: ['en-US', 'pt-BR'] }), 'en', '영어를 먼저 고른 기기');
  assert.equal(r({ languages: ['pt-BR', 'ko-KR'] }), 'pt-BR');
  assert.equal(r({ languages: ['ja-JP'], region: 'KR' }), 'ko', '맞는 팩이 없고 지역이 KR');
  assert.equal(r({ setting: 'xx', languages: ['pt-BR'] }), 'pt-BR', '모르는 설정은 auto');
  // 예전 결과(ko·en 만 있을 때와 같음)
  assert.equal(r({ languages: ['en-US'], region: 'KR' }), 'ko');
  assert.equal(r({ languages: ['en-US', 'ko'] }), 'ko');
  assert.equal(r({ languages: ['en-GB', 'ja'], region: 'JP' }), 'en');
  assert.equal(r({}), 'en');
  // ko·en 만 있을 때
  assert.equal(resolveLocale({ languages: ['pt-BR'], region: 'BR', locales: ['en', 'ko'] }), 'en', 'pt 팩이 없으면 en');
  assert.equal(resolveLocale({ languages: ['ja-JP'], region: 'KR', locales: ['en', 'ko'] }), 'ko');
});

test('cleanLanguage: 등록된 코드는 받고 모르는 값은 auto', () => {
  assert.equal(cleanLanguage('pt', MORE), 'pt');
  assert.equal(cleanLanguage('pt', ['en', 'ko']), 'auto');
  assert.equal(cleanLanguage('ko'), 'ko', '앱의 등록표');
  assert.equal(cleanLanguage('PT', MORE), 'auto');
  assert.equal(cleanLanguage({}, MORE), 'auto');
});

// ── 번역기: 빠진 키 대신 보여 주기, Intl, 복수형 ──
const memDicts = {
  ko, en,
  pt: { common: { cancel: 'Cancelar' }, test: { n: (p, h) => h.plural(p.n, { one: '# item', many: '# itens (muitos)', other: '# itens' }) } },
  'pt-BR': { common: { ok: 'Beleza' } },
  pl: { test: { n: (p, h) => h.plural(p.n, { one: '# plik', few: '# pliki', many: '# plików', other: '# pliku' }) } },
  de: {},
};
const memMetas = { ko: packMeta('ko'), en: packMeta('en'), pt: { fallback: 'en' }, 'pt-BR': { fallback: 'pt' }, pl: { fallback: 'en' }, de: { fallback: 'en' } };

test('빠진 키: 그 언어 → meta.fallback(이어서) → en → ko', () => {
  const br = createI18n('pt-BR', memDicts, memMetas);
  assert.equal(br.locale, 'pt-BR');
  assert.equal(br.t('common.ok'), 'Beleza');
  assert.equal(br.t('common.cancel'), 'Cancelar', 'pt-BR → pt');
  assert.equal(br.t('common.save'), 'Save', '→ en');
  assert.equal(br.t('time.deletedBy', { name: 'Ana' }), 'Ana deleted this message.');
  const warns = [];
  const orig = console.warn; console.warn = (m) => warns.push(m);
  try {
    assert.equal(br.t('nope.key'), 'nope.key');
    br.t('nope.key');
    createI18n('pt', memDicts, memMetas).t('nope.key');
  } finally { console.warn = orig; }
  assert.equal(warns.length, 2, '언어마다 키 하나에 한 번');
});

test('등록되지 않은 코드는 en, 시작 언어는 ko', () => {
  assert.equal(createI18n('qaa').locale, 'en');
  assert.equal(createI18n(undefined).locale, 'en');
  assert.equal(createI18n('xx', memDicts, memMetas).t('common.cancel'), 'Cancel');
  assert.equal(getLocale(), 'ko');
  try {
    setLocale('qaa');
    assert.equal(getLocale(), 'en');
  } finally { setLocale('ko'); }
});

test('Intl 과 복수형은 팩 코드로(few·many 포함)', () => {
  const de = createI18n('de', memDicts, memMetas);
  assert.equal(de.number(1234.5), '1.234,5');
  assert.equal(de.list(['a', 'b', 'c']), 'a, b und c');
  const pl = createI18n('pl', memDicts, memMetas);
  assert.equal(pl.t('test.n', { n: 1 }), '1 plik');
  assert.equal(pl.t('test.n', { n: 3 }), '3 pliki');
  assert.equal(pl.t('test.n', { n: 5 }), '5 plików');
  assert.equal(pl.t('test.n', { n: 1.5 }), '1,5 pliku');
  assert.equal(createI18n('pt', memDicts, memMetas).t('test.n', { n: 1000000 }), '1.000.000 itens (muitos)');
  // ko·en 은 예전 그대로
  assert.equal(createI18n('en').number(1234.5), '1,234.5');
  assert.equal(createI18n('ko').number(1234.5), '1,234.5');
});

// ── 사전 검사(ci/i18n-status.mjs 의 packReport) ──
test('packReport: 일부만 번역한 팩은 오류 없이 빠진 키만 세요', async () => {
  const { default: dict } = await import('./fixtures/i18nPacks/pt/index.mjs');
  const r = packReport({ code: 'pt', dict, en, i18n: createI18n('pt', { ...memDicts, pt: dict }, memMetas) });
  assert.deepEqual(r.errors, []);
  assert.equal(r.translated, 5);
  assert.equal(r.missing.length, r.total - 5);
});

test('packReport: en 에 없는 키·자리표시자 불일치·한글·고장 난 함수를 잡아요', () => {
  const dict = {
    common: { cancel: '취소', nope: 'x' },
    time: { deletedBy: '{who} apagou.' },
    account: { saved: { unread: () => undefined } },
  };
  const r = packReport({ code: 'pt', dict, en, i18n: createI18n('pt', { ...memDicts, pt: dict }, memMetas) });
  const all = r.errors.join('\n');
  assert.match(all, /common\.nope: en has no such key/);
  assert.match(all, /placeholder mismatch time\.deletedBy/);
  assert.match(all, /common\.cancel: Hangul/);
  assert.match(all, /account\.saved\.unread: returns undefined/);
});

test('packReport: en 이 함수인 키를 문자열로 옮기면 자리표시자는 en 함수가 읽는 값이어야 해요', () => {
  const check = (unread) => {
    const dict = { account: { saved: { unread } } };
    return packReport({ code: 'ja', dict, en, i18n: createI18n('ja', { ...memDicts, ja: dict }, { ...memMetas, ja: { fallback: 'en' } }) });
  };
  const typo = check('未読 {nn} 件');
  assert.match(typo.errors.join('\n'), /placeholder mismatch account\.saved\.unread: \{nn\} is not a value the en function reads \(it reads \{n\}\)/);
  const good = check('未読 {n} 件');
  assert.deepEqual(good.errors, []);
  assert.deepEqual(good.warnings, []);
  const dropped = check('未読あり');
  assert.deepEqual(dropped.errors, []);
  assert.deepEqual(dropped.warnings, ['account.saved.unread: leaves out {n}, which the en text always shows']);
  // 화면에서도: 문자열 값은 en 함수가 받는 값으로 채워져요
  assert.equal(createI18n('ja', { ...memDicts, ja: { account: { saved: { unread: '未読 {n} 件' } } } }, { ...memMetas, ja: { fallback: 'en' } }).t('account.saved.unread', { n: 3 }), '未読 3 件');
});

test('paramsRead: 삼항의 양쪽에서 읽는 값을 모두 모아요', () => {
  const r = paramsRead((p, h) => `${p.raw ? p.preset : h.plural(p.n, { one: '#', other: '#' })}`);
  assert.deepEqual([...r.all].sort(), ['n', 'preset', 'raw']);
  assert.deepEqual([...r.always], ['raw']);
});

// ── 화면·설정 코드: 시험용 등록표(pt·ar)로 묶은 것 ──
const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const sProps = { user: { id: 1, name: 'Mina', email: 'mina@example.test', role: 'member', features: {}, orgRole: 'member' }, serverUrl: 'https://example.test', prefs: { language: 'pt' }, initialTab: 'appearance', onClose() {}, onToast() {}, onPrefs() {}, onUser() {}, onSwitchAccount() {}, onLogout() {} };
// 언어 고르기 줄(radiogroup) 안의 단추들: [값, 글]
const pickerTiles = (html) => [...html.matchAll(/<button[^>]*data-lang="([^"]+)"[^>]*>(.*?)<\/button>/g)].map(([, v, inner]) => [v, inner.replace(/<[^>]*>/g, '|').replace(/\|+/g, '|').replace(/^\||\|$/g, '')]);

test('시험용 등록표: 언어 목록·설정값에 셋째·넷째 팩이 보여요', () => {
  assert.deepEqual([...m.LOCALES], ['en', 'ar', 'ko', 'pt']);
  assert.deepEqual([...m.LANGUAGE_SETTINGS], ['auto', 'en', 'ar', 'ko', 'pt']);
  assert.deepEqual(m.languageChoices(), [
    { value: 'auto', name: '', dir: 'ltr', beta: false },
    { value: 'en', name: 'English', dir: 'ltr', beta: false },
    { value: 'ar', name: 'العربية', dir: 'rtl', beta: true },
    { value: 'ko', name: '한국어', dir: 'ltr', beta: false },
    { value: 'pt', name: 'Português', dir: 'ltr', beta: true },
  ]);
});

test('Mac 설정 › 화면: 자동 + 모든 팩을 그 언어 이름으로, beta 팩에는 작은 표시', () => {
  const ko = pickerTiles(draw('ko', m.Settings, sProps));
  assert.deepEqual(ko, [['auto', '자동(기기 따름)'], ['en', 'English'], ['ar', 'العربية|베타'], ['ko', '한국어'], ['pt', 'Português|베타']]);
  const en = pickerTiles(draw('en', m.Settings, sProps));
  assert.deepEqual(en, [['auto', 'Automatic (device)'], ['en', 'English'], ['ar', 'العربية|Beta'], ['ko', '한국어'], ['pt', 'Português|Beta']]);
  const html = draw('en', m.Settings, sProps);
  assert.match(html, /aria-checked="true"[^>]*data-lang="pt"/, '고른 값(pt)이 표시됨');
  assert.match(html, /<span lang="ar" dir="rtl">العربية<\/span>/);
});

test('셋째 팩으로 바꾸면 번역한 글은 그 언어로, 빠진 글은 영어로 그려요', () => {
  const html = draw('pt', m.Settings, sProps);
  const text = html.replace(/<[^>]*>/g, ' ');
  assert.match(text, /Idioma/, '번역한 키');
  assert.match(text, /Automático \(dispositivo\)/);
  assert.match(text, /Automatic follows your Mac&#x27;s language and region\./, '빠진 키는 en');
  // 한국어로 떨어지지 않음. '한국어'는 언어 이름(그 언어 글자), 'Mina님의 봇'은 core/botName.mjs 가 아직 한국어로 줌(Phase 4.4, i18nSettingsUi 와 같은 예외)
  assert.doesNotMatch(['한국어', 'Mina님의 봇'].reduce((x, k) => x.split(k).join(' '), text), HANGUL);
  m.setLocale('pt');
  try {
    assert.equal(m.t('common.cancel'), 'Cancelar');
    assert.equal(m.t('common.ok'), 'OK');
    assert.equal(m.t('account.saved.unread', { n: 1 }), '1 mensagem não lida');
    assert.equal(m.t('account.saved.unread', { n: 3 }), '3 mensagens não lidas');
    assert.equal(m.deletedLine('Ana', false), 'Ana apagou esta mensagem.');
    assert.equal(m.num(1234567), '1.234.567', 'Intl 은 팩 코드(pt)');
    assert.equal(m.clock(new Date(2026, 10, 21, 15, 20).toISOString()), '15:20');
  } finally { m.setLocale('ko'); }
});

test('<html lang·dir> 은 팩의 meta 에서(오른쪽→왼쪽 언어는 rtl)', () => {
  const doc = { documentElement: { lang: '', dir: '' } };
  m.applyHtmlLang('ar', doc);
  assert.deepEqual(doc.documentElement, { lang: 'ar', dir: 'rtl' });
  m.applyHtmlLang('pt', doc);
  assert.deepEqual(doc.documentElement, { lang: 'pt', dir: 'ltr' });
  assert.equal(m.pickLocale('pt'), 'pt');
  assert.equal(m.pickLocale('auto'), 'en', '모르는 값은 기준 언어');
  assert.equal(m.languageName('pt', m.t), 'Português');
});

test('설정값 검사: 등록된 셋째 코드는 받고(계정·Mac 저장·맞추기), 모르는 값은 auto', () => {
  assert.deepEqual(m.cleanSetting('language', 'pt'), { ok: true, value: 'pt' });
  assert.equal(m.cleanSetting('language', 'fr').value, 'auto');
  assert.equal(m.isDefaultSetting('language', 'pt'), false);
  assert.equal(m.isDefaultSetting('language', 'fr'), true);
  assert.equal(m.cleanPrefs({ language: 'ar' }).language, 'ar');
  assert.equal('language' in m.cleanPrefs({ language: 'fr' }), false);
  const fakeApp = (languages, region) => ({ getPreferredSystemLanguages: () => languages, getLocaleCountryCode: () => region });
  try {
    assert.equal(m.applyLocale({ setting: 'auto', app: fakeApp(['pt-BR'], 'BR') }), 'pt', 'Mac 기기 언어 pt-BR → pt 팩');
    assert.equal(m.applyLocale({ setting: 'ar', app: fakeApp(['ko-KR'], 'KR') }), 'ar');
    assert.equal(m.applyLocale({ setting: 'fr', app: fakeApp(['ko-KR'], 'KR') }), 'ko');
  } finally { m.setLocale('ko'); }
});

// ── 기여 도구: 임시 사본에서 새 팩을 만들고 바로 쓰이는지 ──
test('i18n-new: 코드 검사와 등록표 고치기', () => {
  assert.equal(codeProblem('pt-BR'), '');
  assert.equal(codeProblem('zh-Hant'), '');
  assert.equal(codeProblem('es-419'), '');
  assert.match(codeProblem('pt_BR'), /not a language code/);
  assert.match(codeProblem('PT'), /not a language code/);
  assert.match(codeProblem('iw'), /canonical form 'he'/);
  const src = "import * as pack_en from './en/index.mjs';\nimport * as pack_ko from './ko/index.mjs';\n\nconst ALL = [pack_en, pack_ko];\n";
  assert.equal(registerInPacks(src, 'pt-BR'), "import * as pack_en from './en/index.mjs';\nimport * as pack_ko from './ko/index.mjs';\nimport * as pack_pt_BR from './pt-BR/index.mjs';\n\nconst ALL = [pack_en, pack_ko, pack_pt_BR];\n");
  assert.throws(() => registerInPacks(src, 'ko'), /already registers/);
});

// 새 팩 코드는 사용자 정의용 언어 코드(qaa·qab: BCP 47 의 개인 사용 범위)라 기여자가 어떤 팩을 더해도 겹치지 않아요.
test('i18n-new → i18n-status: 새 팩이 등록되고 0% beta 로 보이며, 서버 사본도 같아요', async () => {
  const tmp = fs.mkdtempSync(path.join(dir, 'repo-'));
  fs.cpSync(path.join(REPO, 'app', 'core'), path.join(tmp, 'app', 'core'), { recursive: true });
  fs.cpSync(path.join(REPO, 'server', 'src', 'i18n'), path.join(tmp, 'server', 'src', 'i18n'), { recursive: true });
  const run = (script, args) => spawnSync(process.execPath, [path.join(REPO, 'ci', script), ...args, '--root', tmp], { encoding: 'utf8' });
  const made = run('i18n-new.mjs', ['qaa', '--name', 'Ñandé', '--english', 'Test language']);
  assert.equal(made.status, 0, made.stderr);
  assert.equal(run('i18n-new.mjs', ['qaa', '--name', 'Ñandé', '--english', 'Test language']).status, 1, '두 번은 안 됨');
  assert.equal(run('i18n-new.mjs', ['qab', '--name', 'עברית', '--english', 'Test right-to-left', '--rtl']).status, 0);
  const packs = await import(pathToFileURL(path.join(tmp, 'app', 'core', 'i18n', 'packs.mjs')).href);
  assert.deepEqual([...packs.LOCALES], ['en', ...[...LOCALES.slice(1), 'qaa', 'qab'].sort()]);
  assert.deepEqual({ ...packs.packMeta('qaa') }, { code: 'qaa', name: 'Ñandé', englishName: 'Test language', dir: 'ltr', fallback: 'en', status: 'beta' });
  assert.equal(packs.packMeta('qab').dir, 'rtl');
  assert.deepEqual(Object.keys(packs.PACKS.qaa.dict), Object.keys(en), '빈 영역이 en 의 모든 영역만큼');
  // 서버 사본도 같음
  for (const f of ['packs.mjs', 'qaa/index.mjs', 'qaa/common.mjs']) {
    assert.equal(fs.readFileSync(path.join(tmp, 'server', 'src', 'i18n', f), 'utf8'), fs.readFileSync(path.join(tmp, 'app', 'core', 'i18n', f), 'utf8'), f);
  }
  // 새 팩의 번역기는 영어로 보여 주고, 기기 언어 qaa 로 골라져요
  const { createI18n: make } = await import(pathToFileURL(path.join(tmp, 'app', 'core', 'i18n', 'index.mjs')).href);
  assert.equal(make('qaa').t('common.cancel'), 'Cancel');
  const loc = await import(pathToFileURL(path.join(tmp, 'app', 'core', 'i18n', 'locale.mjs')).href);
  assert.equal(loc.resolveLocale({ languages: ['qaa-BR'], region: 'BR' }), 'qaa');
  assert.equal(loc.cleanLanguage('qaa'), 'qaa');
  const status = await collectStatus({ root: tmp });
  assert.deepEqual(status.errors, []);
  const qaa = status.packs.find((p) => p.code === 'qaa');
  assert.equal(qaa.translated, 0);
  assert.equal(qaa.missing.length, qaa.total);
  const cli = run('i18n-status.mjs', ['qaa', '--json']);
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).packs[0].percent, 0);
  // 등록을 빼면 오류
  const packsPath = path.join(tmp, 'app', 'core', 'i18n', 'packs.mjs');
  fs.writeFileSync(packsPath, fs.readFileSync(packsPath, 'utf8').replace(/^import \* as pack_qaa .*\n/m, '').replace(', pack_qaa', ''));
  const broken = run('i18n-status.mjs', []);
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /qaa: folder has index\.mjs but app\/core\/i18n\/packs\.mjs doesn't register it/);
});

test('i18n-new: 기본 언어 팩을 나중에 만들면 그 언어의 지역 팩이 새 팩을 거쳐 영어로 가요(qaa-BR: en → qaa)', async () => {
  const tmp = fs.mkdtempSync(path.join(dir, 'repo-'));
  fs.cpSync(path.join(REPO, 'app', 'core'), path.join(tmp, 'app', 'core'), { recursive: true });
  fs.cpSync(path.join(REPO, 'server', 'src', 'i18n'), path.join(tmp, 'server', 'src', 'i18n'), { recursive: true });
  const run = (args) => spawnSync(process.execPath, [path.join(REPO, 'ci', 'i18n-new.mjs'), ...args, '--root', tmp], { encoding: 'utf8' });
  const meta = (code, side = ['app', 'core']) => fs.readFileSync(path.join(tmp, ...side, 'i18n', code, 'index.mjs'), 'utf8').match(/^export const meta = .*$/m)[0];
  assert.equal(run(['qaa-BR', '--name', 'Ñandé BR', '--english', 'Test regional']).status, 0);
  assert.match(meta('qaa-BR'), /fallback: 'en'/, '기본 팩이 없을 땐 영어');
  const base = run(['qaa', '--name', 'Ñandé', '--english', 'Test language']);
  assert.equal(base.status, 0, base.stderr);
  assert.match(base.stdout, /qaa-BR\/index\.mjs \(fallback → qaa\)/);
  assert.match(meta('qaa-BR'), /fallback: 'qaa'/);
  assert.equal(meta('qaa-BR', ['server', 'src']), meta('qaa-BR'), '서버 사본도 같이');
  // 이미 다른 팩을 가리키는 지역 팩은 그대로
  assert.equal(repointFallback("export const meta = { code: 'x-Y', fallback: 'z', status: 'beta' };\n", 'x'), "export const meta = { code: 'x-Y', fallback: 'z', status: 'beta' };\n");
  const status = await collectStatus({ root: tmp });
  assert.deepEqual(status.errors, []);
});

test('i18n-status: 이 저장소의 ko·en 은 100%, 오류 없음', () => {
  const outText = execFileSync(process.execPath, [path.join(REPO, 'ci', 'i18n-status.mjs'), '--json'], { encoding: 'utf8' });
  const { packs, errors } = JSON.parse(outText);
  assert.deepEqual(errors, []);
  for (const code of ['ko', 'en']) assert.equal(packs.find((p) => p.code === code).percent, 100, code);
});
