// 번역 모듈(app/core/i18n). 서버(server/src/i18n 이 이 폴더의 같은 사본)와 Mac, 폰이 같은 규칙으로 문구를 찾습니다.
// 이 폴더를 고치면 server/src/i18n 도 같이 바꿉니다(app/test/i18nShare.test.mjs 가 두 폴더가 같은지 봄).
// 번역 모듈: 키로 문구를 찾고, 자리표시자·복수형·날짜·숫자를 로케일에 맞춰 채워요.
// 언어 팩은 packs.mjs 의 등록표에서 읽어요. 빠진 키는 그 언어 → meta.fallback(이어서) → en → ko 순서로 찾아요.
import { PACKS, DEFAULT_LOCALE } from './packs.mjs';
import { subjectJosa } from './josa.mjs';

const BUILTIN = Object.fromEntries(Object.entries(PACKS).map(([code, p]) => [code, p.dict]));
const BUILTIN_META = Object.fromEntries(Object.entries(PACKS).map(([code, p]) => [code, p.meta]));
const warned = new Set();

function lookup(dict, key) {
  let cur = dict;
  for (const part of String(key).split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

// 개발 중에만, 언어마다 키 하나에 한 번 경고해요.
function warnMissing(locale, key) {
  const id = `${locale}:${key}`;
  if (globalThis.__OHABOUT_PROD__ || warned.has(id)) return;
  warned.add(id);
  console.warn(`[i18n] missing key: ${key}`);
}

/** 찾는 순서: 그 언어 → meta.fallback 을 따라가며(예: pt-BR → pt) → en → ko. 사전이 없는 코드는 건너뛰어요. */
function chainOf(locale, dicts, metas) {
  const chain = [];
  for (let c = locale; c && Object.hasOwn(dicts, c) && !chain.includes(c); c = metas[c]?.fallback) chain.push(c);
  for (const c of [DEFAULT_LOCALE, 'ko']) if (Object.hasOwn(dicts, c) && !chain.includes(c)) chain.push(c);
  return chain;
}

const toDate = (v) => (v instanceof Date ? v : new Date(v));

/**
 * 로케일 하나에 묶인 번역기. 등록되지 않은 코드는 기준 언어(en)가 돼요.
 * dicts(코드 → 사전)·metas(코드 → meta)를 주면 등록표 대신 그것을 써요(시험용).
 */
export function createI18n(locale, dicts = BUILTIN, metas = dicts === BUILTIN ? BUILTIN_META : {}) {
  const loc = typeof locale === 'string' && Object.hasOwn(dicts, locale) ? locale : DEFAULT_LOCALE;
  const chain = chainOf(loc, dicts, metas);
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
  const helpers = { josa: subjectJosa, plural, number, date, list };

  const t = (key, params = {}) => {
    let v;
    for (const c of chain) {
      v = lookup(dicts[c], key);
      if (v !== undefined) break;
    }
    if (v === undefined || v === null || typeof v === 'object') {
      warnMissing(loc, key);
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

/** 현재 언어를 바꿔요. 등록되지 않은 코드는 기준 언어(en)예요. */
export function setLocale(locale) {
  const next = Object.hasOwn(BUILTIN, locale) ? locale : DEFAULT_LOCALE;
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

let koI18n = null;
/** 화면 언어와 상관없이 한국어로 풀어요(AI 로 가는 글·옛 앱이 읽는 글·잠긴 본문처럼 기기를 떠나는 글은 한국어를 지켜요). 처음 쓸 때 만들어요(불러올 때 t 를 부르지 않음). */
export const koT = (key, params) => (koI18n ||= createI18n('ko')).t(key, params);
