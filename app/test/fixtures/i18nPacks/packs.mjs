// 시험용 등록표: 진짜 ko·en 팩에 시험용 팩 둘(pt: 일부만 번역한 beta, ar: 오른쪽에서 왼쪽 beta)을 더해요.
// 앱에는 등록하지 않아요. 시험이 묶을 때(esbuild·vite) app/core/i18n/packs.mjs 대신 이 파일을 넣어요(./swap.mjs).
// 모양은 app/core/i18n/packs.mjs 와 같아요.
import * as pack_en from '../../../core/i18n/en/index.mjs';
import * as pack_ko from '../../../core/i18n/ko/index.mjs';
import * as pack_pt from './pt/index.mjs';
import * as pack_ar from './ar/index.mjs';

const ALL = [pack_en, pack_ko, pack_pt, pack_ar];

export const DEFAULT_LOCALE = 'en';
export const PACKS = Object.freeze(Object.fromEntries(ALL.map((p) => [p.meta.code, Object.freeze({ dict: p.default, meta: Object.freeze({ ...p.meta }) })])));
export const LOCALES = Object.freeze([DEFAULT_LOCALE, ...Object.keys(PACKS).filter((c) => c !== DEFAULT_LOCALE).sort()]);
export const isLocale = (code) => typeof code === 'string' && Object.hasOwn(PACKS, code);
export const packMeta = (code) => (isLocale(code) ? PACKS[code].meta : null);
export const loadPackDict = async (code) => (isLocale(code) ? PACKS[code].dict : undefined);
