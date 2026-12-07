// 번역 모듈(app/core/i18n). 서버(server/src/i18n 이 이 폴더의 같은 사본)와 Mac, 폰이 같은 규칙으로 문구를 찾습니다.
// 이 폴더를 고치면 server/src/i18n 도 같이 바꿉니다(app/test/i18nShare.test.mjs 가 두 폴더가 같은지 봄).
// 번역 모듈: 키로 문구를 찾고, 자리표시자·복수형·날짜·숫자를 로케일에 맞춰 채워요.
import ko from './ko/index.mjs';
import en from './en/index.mjs';
import { subjectJosa } from './josa.mjs';

const BUILTIN = { ko, en };
const warned = new Set();

function lookup(dict, key) {
  let cur = dict;
  for (const part of String(key).split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function warnMissing(key) {
  if (globalThis.__OHABOUT_PROD__ || warned.has(key)) return;
  warned.add(key);
  console.warn(`[i18n] missing key: ${key}`);
}

const toDate = (v) => (v instanceof Date ? v : new Date(v));

/** 로케일 하나에 묶인 번역기. dicts 를 주면 내장 사전 대신 그것을 써요(테스트용). */
export function createI18n(locale, dicts = BUILTIN) {
  const loc = locale === 'en' ? 'en' : 'ko';
  // 기본 옵션 포매터는 한 번만 만들고, 옵션을 직접 준 호출만 새로 만들어요.
  const defNumber = new Intl.NumberFormat(loc);
  const defDate = new Intl.DateTimeFormat(loc, { dateStyle: 'medium' });
  const defTime = new Intl.DateTimeFormat(loc, { timeStyle: 'short' });
  const defList = new Intl.ListFormat(loc, { style: 'long', type: 'conjunction' });
  const defCollator = new Intl.Collator(loc);
  const number = (n, opts) => (opts ? new Intl.NumberFormat(loc, opts) : defNumber).format(n);
  // 없거나 잘못된 날짜는 던지지 않고 빈 문자열이에요.
  const fmtDate = (fmt, v) => {
    if (v == null || v === '') return '';
    const d = toDate(v);
    return Number.isNaN(d.getTime()) ? '' : fmt.format(d);
  };
  const date = (v, opts) => fmtDate(opts ? new Intl.DateTimeFormat(loc, opts) : defDate, v);
  const time = (v, opts) => fmtDate(opts ? new Intl.DateTimeFormat(loc, opts) : defTime, v);
  const list = (items, opts) => (opts ? new Intl.ListFormat(loc, opts) : defList).format(items);
  const compare = (a, b, opts) => (opts ? new Intl.Collator(loc, opts) : defCollator).compare(a, b);
  const rules = new Intl.PluralRules(loc);
  const plural = (n, forms) => {
    const form = forms[rules.select(n)] ?? forms.other;
    return String(form).replace(/#/g, number(n));
  };
  const helpers = { josa: subjectJosa, plural, number, date };

  const t = (key, params = {}) => {
    let v = lookup(dicts[loc], key);
    if (v === undefined && loc !== 'ko') v = lookup(dicts.ko, key);
    if (v === undefined || v === null || typeof v === 'object') {
      warnMissing(key);
      return key;
    }
    if (typeof v === 'function') return v(params, helpers);
    return String(v).replace(/\{(\w+)\}/g, (m, name) => (params && params[name] != null ? String(params[name]) : m));
  };

  return { locale: loc, t, plural, date, time, number, list, compare };
}

// 현재 로케일: 시작할 때는 'ko' 이고, 시작 코드가 진짜 언어로 바꿔요.
let current = createI18n('ko');
const listeners = new Set();

export function setLocale(locale) {
  const next = locale === 'en' ? 'en' : 'ko';
  if (next === current.locale) return;
  current = createI18n(next);
  for (const fn of [...listeners]) fn(next);
}

export const getLocale = () => current.locale;

/** 언어가 바뀔 때 부를 함수를 등록해요. 돌려주는 함수로 해제합니다. */
export function onLocaleChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const t = (key, params) => current.t(key, params);
