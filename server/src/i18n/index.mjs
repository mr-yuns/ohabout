// 번역 모듈(app/core/i18n). 서버(server/src/i18n 이 이 폴더의 같은 사본)와 Mac, 폰이 같은 규칙으로 문구를 찾습니다.
// 이 폴더를 고치면 server/src/i18n 도 같이 바꿉니다(app/test/i18nShare.test.mjs 가 두 폴더가 같은지 봄).
// 번역 모듈: 키로 문구를 찾고, 자리표시자·복수형·날짜·숫자를 로케일에 맞춰 채워요.
// 언어 팩은 packs.mjs 의 등록표에서 읽어요. 빠진 키는 그 언어 → meta.fallback(이어서) → en → ko 순서로 찾아요.
import { PACKS, DEFAULT_LOCALE, isLocale } from './packs.mjs';

export { LOCALES } from './packs.mjs';
import { subjectJosa } from './josa.mjs';

const BUILTIN = Object.fromEntries(Object.entries(PACKS).map(([code, p]) => [code, p.dict]));
const BUILTIN_META = Object.fromEntries(Object.entries(PACKS).map(([code, p]) => [code, p.meta]));
const warned = new Set();

// 사전에 직접 적힌 칸만 따라가요(constructor·toString 같은 물려받은 이름은 없는 키). 다른 기기가 보낸 키(l10n.mjs)도 이 길로 찾아요.
function lookup(dict, key) {
  let cur = dict;
  for (const part of String(key).split('.')) {
    if (cur == null || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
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

  // 찾는 순서(chain)에서 처음 적힌 값. t 와 has 가 같은 규칙을 써요(앞 팩에 묶음·null 이 있으면 그 키는 글이 없는 것).
  const resolve = (key) => {
    for (const c of chain) {
      const v = lookup(dicts[c], key);
      if (v !== undefined) return v;
    }
    return undefined;
  };
  // 그 키의 글(글자나 함수)이 있는지. 글을 만들어 키와 견주지 않아요.
  const has = (key) => {
    const v = resolve(key);
    return typeof v === 'string' || typeof v === 'function';
  };

  const t = (key, params = {}) => {
    const v = resolve(key);
    if (v === undefined || v === null || typeof v === 'object') {
      warnMissing(loc, key);
      return key;
    }
    if (typeof v === 'function') return v(params, helpers);
    // params 에 직접 적힌 값만(물려받은 toString 같은 이름을 자리표시자에 넣지 않게)
    return String(v).replace(/\{(\w+)\}/g, (m, name) => (params && Object.hasOwn(params, name) && params[name] != null ? String(params[name]) : m));
  };

  t.has = has; // t 만 받는 곳(l10n.mjs renderL10n)도 같은 순서로 키가 있는지 볼 수 있게
  return { locale: loc, t, has, plural, date, time, number, list, compare };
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
/** 지금 언어의 찾는 순서에 그 키가 있는지(l10n.mjs 가 모르는 키를 가려낼 때 씀). */
export const has = (key) => current.has(key);
t.has = has;

let koI18n = null;
/**
 * 화면 언어와 상관없이 한국어로 풀어요: AI 로 가는 프롬프트·지시 글, 코드가 글자로 다시 읽는 표시처럼 한국어로 둬야 하는 글만.
 * 다른 구성원·기기가 읽는 공유 글은 쓴 사람의 언어로 저장해요(sharedText·sharedTextIn). 처음 쓸 때 만들어요(불러올 때 t 를 부르지 않음).
 */
export const koT = (key, params) => (koI18n ||= createI18n('ko')).t(key, params);
koT.has = (key) => (koI18n ||= createI18n('ko')).has(key);

// 언어마다 한 번만 만드는 번역기(공유 글을 그 언어로 그리거나 견줄 때). 처음 쓸 때 만들어요(불러올 때 t 를 부르지 않음).
const byLang = new Map();
/** 등록된 언어 코드의 번역기(createI18n 결과, 만들어 둔 것을 다시 씀). 등록되지 않은 코드는 null. */
export function i18nFor(lang) {
  if (!isLocale(lang)) return null;
  if (!byLang.has(lang)) byLang.set(lang, createI18n(lang));
  return byLang.get(lang);
}

/**
 * 공유 글(다른 구성원·다른 기기가 읽게 저장하는 글)을 쓴 사람의 언어 lang 으로 그리고 번역 재료를 함께 돌려줘요.
 * → { text, l10n: { key, params, lang } }. 등록되지 않은 lang 은 'ko'(lang 없는 옛 자료와 같은 뜻).
 * 서버는 요청의 언어(requestLocale)를, 앱은 sharedText(지금 화면 언어)를 써요. 이 키의 글은 기기 시간대·ICU 에 기대면 안 돼요(l10n.mjs l10nMatches).
 */
export function sharedTextIn(lang, key, params = {}) {
  const tr = i18nFor(lang) || i18nFor('ko');
  return { text: tr.t(key, params), l10n: { key, params, lang: tr.locale } };
}
/** 공유 글을 이 기기의 지금 언어(쓴 사람의 언어)로: sharedTextIn(getLocale(), key, params). */
export const sharedText = (key, params = {}) => sharedTextIn(current.locale, key, params);
