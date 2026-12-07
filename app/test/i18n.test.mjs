import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCALES, LANGUAGE_SETTINGS, cleanLanguage, resolveLocale } from '../core/i18n/locale.mjs';
import { createI18n, setLocale, getLocale, onLocaleChange, t } from '../core/i18n/index.mjs';
import { subjectJosa } from '../core/i18n/josa.mjs';
import { subjectJosa as fromFormat } from '../src/lib/format.js';

test('언어 상수', () => {
  assert.deepEqual(LOCALES, ['ko', 'en']);
  assert.deepEqual(LANGUAGE_SETTINGS, ['auto', 'ko', 'en']);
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
  setLocale('en');
  setLocale('en');
  assert.equal(n, 1);
  assert.equal(getLocale(), 'en');
  assert.equal(t('common.ok'), 'OK');
  off();
  setLocale('ko');
  assert.equal(n, 1);
  assert.equal(getLocale(), 'ko');
});

test('josa 이동: format.js 가 같은 함수를 내보냄', () => {
  assert.equal(fromFormat, subjectJosa);
  assert.equal(subjectJosa('봇'), '이');
  assert.equal(subjectJosa('Cursor'), '가');
});
