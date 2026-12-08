import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCALES, LANGUAGE_SETTINGS, cleanLanguage, resolveLocale } from '../core/i18n/locale.mjs';
import { createI18n, setLocale, getLocale, onLocaleChange, t } from '../core/i18n/index.mjs';
import { subjectJosa } from '../core/i18n/josa.mjs';
import { subjectJosa as fromFormat } from '../src/lib/format.js';

test('언어 상수(등록표에서: en 먼저, 나머지는 코드 순. 기여자가 팩을 더해도 맞게)', () => {
  assert.equal(LOCALES[0], 'en');
  assert.ok(LOCALES.includes('ko'));
  assert.deepEqual(LOCALES.slice(1), [...LOCALES.slice(1)].sort());
  assert.deepEqual(LANGUAGE_SETTINGS, ['auto', ...LOCALES]);
});

test('resolveLocale', () => {
  assert.equal(resolveLocale({ setting: 'ko' }), 'ko');
  assert.equal(resolveLocale({ setting: 'en', languages: ['ko-KR'] }), 'en');
  assert.equal(resolveLocale({ languages: ['en-US'], region: 'KR' }), 'ko');
  assert.equal(resolveLocale({ languages: ['ko'] }), 'ko');
  assert.equal(resolveLocale({ languages: ['en-GB', 'ja'], region: 'JP' }), 'en');
  assert.equal(resolveLocale({}), 'en');
});

test('cleanLanguage', () => {
  assert.equal(cleanLanguage('fr'), 'auto');
  assert.equal(cleanLanguage('en'), 'en');
  assert.equal(cleanLanguage(undefined), 'auto');
});

test('기본 로케일은 ko', () => {
  assert.equal(getLocale(), 'ko');
  assert.equal(t('common.cancel'), '취소');
});

test('시드 사전', () => {
  assert.equal(createI18n('en').t('common.cancel'), 'Cancel');
  assert.equal(createI18n('ko').t('common.cancel'), '취소');
  assert.equal(createI18n('en').t('common.languageAuto'), 'Automatic (device)');
  assert.equal(createI18n('ko').t('common.languageAuto'), '자동(기기 따름)');
});

test('자리표시자와 함수 값', () => {
  const dicts = {
    ko: { test: { hello: '안녕, {name}', fn: (p, h) => `${p.n}${h.josa(p.name)} ${h.plural(p.n, { other: '#개' })}`, only: '한글만' } },
    en: { test: { hello: 'Hello, {name}' } },
  };
  const en = createI18n('en', dicts);
  assert.equal(en.t('test.hello', { name: 'Ann' }), 'Hello, Ann');
  assert.equal(createI18n('ko', dicts).t('test.hello', { name: '민' }), '안녕, 민');
  assert.equal(createI18n('ko', dicts).t('test.fn', { n: 2, name: '봇' }), '2이 2개');
  // 누락 키: en -> ko -> 키
  const warns = [];
  const orig = console.warn; console.warn = (m) => warns.push(m);
  try {
    assert.equal(en.t('test.only'), '한글만');
    assert.equal(en.t('test.nothing'), 'test.nothing');
    en.t('test.nothing');
  } finally { console.warn = orig; }
  assert.equal(warns.filter((w) => String(w).includes('test.nothing')).length, 1);
});

test('plural', () => {
  const en = createI18n('en');
  assert.equal(en.plural(1, { one: '# message', other: '# messages' }), '1 message');
  assert.equal(en.plural(2, { one: '# message', other: '# messages' }), '2 messages');
  assert.equal(createI18n('ko').plural(1, { one: 'x', other: '#개' }), '1개');
});

test('onLocaleChange', () => {
  let n = 0;
  const off = onLocaleChange(() => { n += 1; });
  try {
    setLocale('en');
    setLocale('en');
    assert.equal(n, 1);
    assert.equal(getLocale(), 'en');
    assert.equal(t('common.ok'), 'OK');
    off();
    setLocale('ko');
    assert.equal(n, 1);
    assert.equal(getLocale(), 'ko');
  } finally { off(); setLocale('ko'); }
});

test('ko 판정은 언어 경계 기준', () => {
  assert.equal(resolveLocale({ languages: ['kok-IN'] }), 'en');
  assert.equal(resolveLocale({ languages: ['ko_KR'] }), 'ko');
  assert.equal(resolveLocale({ languages: ['ko-KR'] }), 'ko');
});

test('기본 옵션 포매터는 한 번만 만들어요', () => {
  const origs = ['NumberFormat', 'DateTimeFormat', 'ListFormat', 'Collator'].map((k) => [k, Intl[k]]);
  const made = {};
  for (const [k, C] of origs) Intl[k] = class extends C { constructor(...a) { super(...a); made[k] = (made[k] || 0) + 1; } };
  try {
    const i = createI18n('en');
    const base = { ...made };
    for (let n = 0; n < 5; n++) { i.number(n); i.date(0); i.time(0); i.list(['a', 'b']); i.compare('a', 'b'); }
    assert.deepEqual(made, base);
    i.number(1, { style: 'percent' });
    assert.equal(made.NumberFormat, base.NumberFormat + 1);
  } finally { for (const [k, C] of origs) Intl[k] = C; }
});

test('잘못되거나 없는 날짜는 빈 문자열', () => {
  const i = createI18n('ko');
  for (const bad of [undefined, null, '', 'nope', NaN, new Date('x')]) {
    assert.equal(i.date(bad), '');
    assert.equal(i.time(bad), '');
  }
  assert.notEqual(i.date(0), '');
});

test('josa 이동: format.js 가 같은 함수를 내보냄', () => {
  assert.equal(fromFormat, subjectJosa);
  assert.equal(subjectJosa('봇'), '이');
  assert.equal(subjectJosa('Cursor'), '가');
});
