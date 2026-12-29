// 번역 모듈(app/core/i18n). 서버(server/src/i18n 이 이 폴더의 같은 사본)와 Mac, 폰이 같은 규칙으로 문구를 찾습니다.
// 이 폴더를 고치면 server/src/i18n 도 같이 바꿉니다(app/test/i18nShare.test.mjs 가 두 폴더가 같은지 봄).
// 번역 모듈: 키로 문구를 찾고, 자리표시자·복수형·날짜·숫자를 로케일에 맞춰 채워요.
// 언어 팩은 packs.mjs 의 등록표에서 읽어요. 빠진 키는 그 언어 → meta.fallback(이어서) → en → ko 순서로 찾아요.
// Node(서버·Electron 메인·시험)는 packs.mjs 가 사전을 모두 바로 실어 와요. 화면 빌드(Vite)는 app/scripts/i18nPacks.mjs 가 packs.mjs 를
// 사전 없이 meta 만 든 판으로 바꾸고, 사전은 loadLocale 로 필요한 팩만 따로 받아요(받기 전 t 는 받은 팩에서만 찾음).
import { PACKS, DEFAULT_LOCALE, LOCALES, isLocale, loadPackDict } from './packs.mjs';

export { LOCALES } from './packs.mjs';
import { subjectJosa } from './josa.mjs';

const BUILTIN = Object.fromEntries(Object.entries(PACKS).filter(([, p]) => p.dict).map(([code, p]) => [code, p.dict]));
const BUILTIN_META = Object.fromEntries(Object.entries(PACKS).map(([code, p]) => [code, p.meta]));
const warned = new Set();
// 받은 팩이 늘 때마다 1씩 커져요. 미리 만든 번역기는 이 값이 바뀌면 찾는 순서를 다시 짜요.
let version = 0;
const pending = new Map();

// 사전에 직접 적힌 칸만 따라가요(constructor·toString 같은 물려받은 이름은 없는 키). 다른 기기가 보낸 키(l10n.mjs)도 이 길로 찾아요.
/**
 * 수를 세는 자리표시자 이름. 글자로 쓴 사전({n})은 천이 넘으면 쉼표를 붙이고, 함수로 쓴 사전은 h.number(p.n) 으로 직접 붙여요(시험: i18nCounts.test.mjs).
 * 줄 번호·쪽 번호처럼 가리키는 번호는 세는 수가 아니라 쉼표가 없어요: 그 문구는 함수로 쓰고 값을 그대로 넣어요(정함 128).
 */
export const COUNTED = new Set(['n', 'total', 'count', 'min', 'max', 'done', 'left', 'more', 'length', 'limit', 'tasks',
  'added', 'removed', 'alone', 'ask', 'asks', 'wait', 'channels', 'msgs', 'dms', 'decisions', 'questions', 'failed', 'files', 'links', 'polls', 'games', 'lines',
  'ok', 'rest', 'read', 'partial', 'yes', 'no', 'points', 'used', 'rooms', 'lives', 'readFilesMax', 'scheduleMax', 'k', 'cur', 'patch']);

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
  const seen = new Set();
  // 아직 받지 않은 팩(meta 만 있음)은 건너뛰고 그 팩의 fallback 을 이어서 봐요.
  for (let c = locale; c && !seen.has(c) && (Object.hasOwn(dicts, c) || Object.hasOwn(metas, c)); c = metas[c]?.fallback) {
    seen.add(c);
    if (Object.hasOwn(dicts, c)) chain.push(c);
  }
  for (const c of [DEFAULT_LOCALE, 'ko']) if (Object.hasOwn(dicts, c) && !chain.includes(c)) chain.push(c);
  return chain;
}

const toDate = (v) => (v instanceof Date ? v : new Date(v));

/**
 * 로케일 하나에 묶인 번역기. 등록되지 않은 코드는 기준 언어(en)가 돼요.
 * dicts(코드 → 사전)·metas(코드 → meta)를 주면 등록표 대신 그것을 써요(시험용).
 * comma: 사전이 쓴 수의 천 단위 쉼표를 바꿔 쓰는 함수. 이름·글 속의 쉼표와 가려 볼 때만 줘요(l10n.mjs l10nMatches).
 */
export function createI18n(locale, dicts = BUILTIN, metas = dicts === BUILTIN ? BUILTIN_META : {}, comma = null) {
  const live = dicts === BUILTIN; // 등록표의 번역기: 팩을 나중에 받아도 따라가요
  const loc = typeof locale === 'string' && (live ? isLocale(locale) : Object.hasOwn(dicts, locale)) ? locale : DEFAULT_LOCALE;
  let chain = chainOf(loc, dicts, metas);
  let chainAt = version;
  // 기본 옵션 포매터는 한 번만 만들고, 옵션을 직접 준 호출만 새로 만들어요.
  const defNumber = new Intl.NumberFormat(loc);
  const defDate = new Intl.DateTimeFormat(loc, { dateStyle: 'medium' });
  const defTime = new Intl.DateTimeFormat(loc, { timeStyle: 'short' });
  const defList = new Intl.ListFormat(loc, { style: 'long', type: 'conjunction' });
  const defCollator = new Intl.Collator(loc);
  // 이미 적은 수("99+"·"1,234")와 빈 값은 그대로 둬요. 그 밖의 글은 NaN 이에요: 수 칸에 말이나 전화번호를 심은 번역 칸이 그것을 보이지 못하게(l10n.mjs hidesParam)
  const number = (n, opts) => {
    if (n === undefined || n === '' || (typeof n === 'string' && /^\d{1,3}(?:,\d{3})*\+?$/.test(n) && /[,+]/.test(n))) return n ?? '';
    const format = opts ? new Intl.NumberFormat(loc, opts) : defNumber;
    return comma ? format.formatToParts(n).map((p) => (p.type === 'group' ? comma(p.value) : p.value)).join('') : format.format(n);
  };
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
  // 천이 넘는 수는 어디서나 그 언어의 쉼표로(plural·number 와 같게). 세는 이름만: 번호·코드·연도(id·code·y …)와 글로 준 값은 그대로예요.
  const slot = (name, v) => (Number.isInteger(v) && v >= 1000 && COUNTED.has(name) ? number(v) : String(v));

  // 찾는 순서(chain)에서 처음 적힌 값. t 와 has 가 같은 규칙을 써요(앞 팩에 묶음·null 이 있으면 그 키는 글이 없는 것).
  const resolve = (key) => {
    if (live && chainAt !== version) { chain = chainOf(loc, dicts, metas); chainAt = version; }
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
    return String(v).replace(/\{(\w+)\}/g, (m, name) => (params && Object.hasOwn(params, name) && params[name] != null ? slot(name, params[name]) : m));
  };

  t.has = has; // t 만 받는 곳(l10n.mjs renderL10n)도 같은 순서로 키가 있는지 볼 수 있게
  return { locale: loc, t, has, plural, date, time, number, list, compare };
}

// ---------- 팩 받기(화면 빌드). Node 는 모든 팩을 이미 실어 와서 바로 끝나요.

/** 팩 하나를 받아 등록표에 넣어요. 이미 있으면 바로, 받는 중이면 같은 약속을 돌려줘요. 실패하면 다음에 다시 받아요. */
function loadPack(code) {
  if (Object.hasOwn(BUILTIN, code)) return Promise.resolve();
  if (!isLocale(code)) return Promise.resolve();
  if (!pending.has(code)) {
    const job = Promise.resolve().then(() => loadPackDict(code)).then((dict) => {
      pending.delete(code);
      if (dict && !Object.hasOwn(BUILTIN, code)) { BUILTIN[code] = dict; version += 1; }
    }, (err) => { pending.delete(code); throw err; });
    pending.set(code, job);
  }
  return pending.get(code);
}

/**
 * 이 언어로 그리기 전에 있어야 하는 팩: 그 언어와 meta.fallback 줄(pt-BR → pt, 다 번역된 팩에서 멈춤), 끝까지 다 번역되지 않았으면 기준 언어 en,
 * 그리고 언제나 ko(koT: AI 로 가는 글·한국어로 남기는 표시가 화면 언어와 상관없이 바로 써요). ko 화면이면 ko 하나예요.
 */
export function packsFor(locale) {
  const loc = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const need = [];
  let complete = false;
  // 다 번역된 팩(status 'complete')에서 멈춰요: 빠진 키가 없으니 그 뒤 팩은 그리기 전에 필요 없어요(한가할 때 받음).
  for (let c = loc; c && isLocale(c) && !need.includes(c) && !complete; c = BUILTIN_META[c]?.fallback) {
    need.push(c);
    complete = BUILTIN_META[c]?.status === 'complete';
  }
  if (!complete && isLocale(DEFAULT_LOCALE) && !need.includes(DEFAULT_LOCALE)) need.push(DEFAULT_LOCALE);
  if (isLocale('ko') && !need.includes('ko')) need.push('ko');
  return need;
}

/** 이 언어로 그릴 팩을 모두 받았는지 */
export const localeReady = (locale) => packsFor(locale).every((c) => Object.hasOwn(BUILTIN, c));

/** 이 언어로 그릴 팩을 받아요(첫 그리기와 언어 바꾸기 전에 기다림). */
export const loadLocale = (locale) => Promise.all(packsFor(locale).map(loadPack)).then(() => undefined);

/** 나머지 팩까지 모두 받아요(첫 그리기 뒤 한가할 때: 다른 언어로 쓴 글을 알아보는 곳들이 씀). */
export const loadAllLocales = () => Promise.all(LOCALES.map(loadPack)).then(() => undefined);

/** 받은 팩이 바뀐 횟수(모든 언어로 미리 만들어 두는 값을 다시 만들 때 견줌). */
export const packsVersion = () => version;

// 현재 로케일: 시작할 때는 'ko' 이고, 시작 코드가 진짜 언어로 바꿔요.
let current = createI18n('ko');
let wanted = null;
const listeners = new Set();

/**
 * 현재 언어를 바꿔요. 등록되지 않은 코드는 기준 언어(en)예요.
 * 그 언어의 팩을 아직 받지 않았으면 받은 뒤에 바꾸고 알려요(그 사이 다른 언어를 고르면 마지막 것만). 화면은 loadLocale 을 먼저 기다리세요.
 */
export function setLocale(locale) {
  const next = isLocale(locale) ? locale : DEFAULT_LOCALE;
  wanted = next;
  if (next === current.locale) return;
  if (!localeReady(next)) {
    // 받지 못하면 지금 언어로 남기고 화면에 알려요(onLocaleLoadError).
    loadLocale(next).then(() => { if (wanted === next) setLocale(next); }, (err) => { if (wanted === next) { wanted = current.locale; localeLoadFailed(next, err); } });
    return;
  }
  current = createI18n(next);
  for (const fn of [...listeners]) fn(next);
}

export const getLocale = () => current.locale;

/** 언어가 바뀔 때 부를 함수를 등록해요. 돌려주는 함수로 해제합니다. */
export function onLocaleChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const failListeners = new Set();
/** 언어 팩을 받지 못해 언어를 바꾸지 못했을 때 부를 함수를 등록해요(화면이 알림 줄로 알림). 돌려주는 함수로 해제합니다. */
export function onLocaleLoadError(fn) {
  failListeners.add(fn);
  return () => failListeners.delete(fn);
}
/** 언어 팩을 받지 못했다고 알려요(setLocale 과, 팩을 먼저 받는 화면의 언어 바꾸기가 부름). 지금 언어는 그대로예요. */
export function localeLoadFailed(locale, err) {
  for (const fn of [...failListeners]) {
    try { fn(locale, err); } catch { /* 알리는 쪽의 오류로 다른 쪽이 멈추지 않게 */ }
  }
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
