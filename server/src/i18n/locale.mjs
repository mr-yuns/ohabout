// 언어 설정과 실제 언어(로케일) 정하기. 고를 수 있는 언어는 등록표(packs.mjs)에 있는 언어 팩이에요.
import { DEFAULT_LOCALE, LOCALES, isLocale } from './packs.mjs';

export { LOCALES, DEFAULT_LOCALE, isLocale };
/** 설정값: 'auto'(기기 따름) + 등록된 언어 코드 */
export const LANGUAGE_SETTINGS = Object.freeze(['auto', ...LOCALES]);

/** 설정값을 'auto' 나 등록된 언어 코드로 다듬어요. 모르는 값은 'auto'. locales 는 시험용. */
export function cleanLanguage(v, locales = LOCALES) {
  return typeof v === 'string' && locales.includes(v) ? v : 'auto';
}

const isKoTag = (l) => /^ko(?:[-_]|$)/i.test(String(l || ''));

// 중국어 기기 언어는 글자 체계 없이 지역만 줄 때가 많아요(zh-TW): 지역으로 체계를 짐작해요.
const ZH_SCRIPT = { tw: 'hant', hk: 'hant', mo: 'hant', cn: 'hans', sg: 'hans', my: 'hans' };
const isScript = (s) => /^[a-z]{4}$/.test(s || '');

// 글자 체계: 조각에 직접 있으면 그것, 중국어는 지역으로 짐작(zh-TW → hant, zh-CN → hans), 모르면 ''.
const scriptOf = (parts) => (isScript(parts[1]) ? parts[1] : (parts[0] === 'zh' && ZH_SCRIPT[parts[1]]) || '');

/**
 * 기기 언어 하나(예: 'pt_BR', 'zh-Hant-TW')에 맞는 등록된 언어 코드. 대소문자는 보지 않고 '_' 는 '-' 로 읽어요.
 * 1) 기기 언어 그대로의 정확한 코드(zh-TW 기기 → zh-TW 팩).
 * 2) 중국어 지역만 주면 체계를 채워 뒤 조각을 하나씩 떼어 봐요(zh-TW → zh-Hant-TW → zh-Hant → zh).
 *    지역 없는 zh 기기는 간체(Hans)로 봐요. 글자 체계를 아는 중국어 기기는 기본 zh 팩보다 같은 체계의 지역 팩(zh-HK → zh-TW)이 먼저예요.
 * 3) 기기 언어 그대로 뒤 조각을 하나씩 떼어 기본 언어로(pt-BR → pt, zh-Hant-TW → zh-Hant → zh).
 * 4) 그래도 없으면 같은 언어의 다른 지역 팩 중 등록 순서로 처음 것(pt-PT → pt-BR). 글자 체계가 있는(또는 지역으로 짐작되는) 팩은
 *    기기와 체계가 같을 때만 골라요(zh-CN 기기는 zh-Hant 나 zh-TW 팩을 고르지 않음).
 * 없으면 ''.
 */
export function matchLocale(tag, locales = LOCALES) {
  const byLower = new Map(locales.map((c) => [c.toLowerCase(), c]));
  const parts = String(tag || '').trim().replace(/_/g, '-').toLowerCase().split('-').filter(Boolean);
  if (!parts.length) return '';
  const trim = (p, min = 1) => {
    for (let n = p.length; n >= min; n -= 1) {
      const hit = byLower.get(p.slice(0, n).join('-'));
      if (hit) return hit;
    }
    return '';
  };
  const exact = byLower.get(parts.join('-'));
  if (exact) return exact;
  // 지역 없는 zh 기기는 간체로 봐요(기본 zh 팩도 간체로 보는 것과 같아요).
  const script = parts.length === 1 && parts[0] === 'zh' ? 'hans' : scriptOf(parts);
  if (script && parts[0] === 'zh') {
    // 글자 체계를 채워(이미 있으면 그대로) 체계 단계까지만 떼어 봐요. 기본 zh 로는 내려가지 않아요.
    const filled = isScript(parts[1]) ? parts : [parts[0], script, ...parts.slice(1)];
    const region = parts.slice(1).find((x) => !isScript(x));
    // 기기 지역 그대로의 지역 팩이 체계 팩보다 먼저예요(zh-Hant-TW 기기 + zh-Hant, zh-TW 팩 → zh-TW). 체계가 같을 때만이에요.
    const own = region && byLower.get(`zh-${region}`);
    if (own && scriptOf(own.toLowerCase().split('-')) === script) return own;
    const hit = trim(filled, 2);
    if (hit) return hit;
    // 기본 zh 팩보다 같은 글자 체계의 지역 팩이 먼저예요(zh-HK·zh-Hant 기기 + zh, zh-TW 팩 → zh-TW). 기기 지역과 같은 팩이 먼저, 없으면 등록 순서.
    // 번체 기기에 같은 체계 팩이 없고 zh 만 있으면 예전처럼 zh 로 가요.
    let first = '';
    for (const code of locales) {
      const own = code.toLowerCase().split('-');
      if (own[0] !== 'zh' || !own[1] || isScript(own[1]) || scriptOf(own) !== script) continue;
      if (own[1] === region) return code;
      first = first || code;
    }
    if (first) return first;
  }
  const base = trim(parts);
  if (base) return base;
  for (const code of locales) {
    const own = code.toLowerCase().split('-');
    if (own[0] !== parts[0]) continue;
    const ownScript = scriptOf(own);
    if (ownScript && ownScript !== script) continue;
    return code;
  }
  return '';
}

/**
 * 실제 언어. 설정이 등록된 언어면 그대로 써요. auto(나 모르는 값)면 기기 언어를 앞에서부터 보며 등록된 팩을 찾아요(정확한 코드 → 기본 언어).
 * 처음 맞은 팩이 기준 언어(en)가 아니면 그 팩이에요. en 이 먼저 맞거나 맞는 것이 없으면 예전 규칙대로
 * 기기 언어 가운데 ko 가 있거나 지역이 KR 일 때 ko, 그 밖에는 en 이에요. locales 는 시험용.
 */
export function resolveLocale({ setting = 'auto', languages = [], region = '', locales = LOCALES } = {}) {
  if (setting !== 'auto' && cleanLanguage(setting, locales) === setting) return setting;
  const langs = Array.isArray(languages) ? languages : [];
  for (const l of langs) {
    const hit = matchLocale(l, locales);
    if (!hit) continue;
    if (hit !== DEFAULT_LOCALE) return hit;
    break; // en 이 먼저 맞음: 아래 한국어 규칙만 이보다 앞서요(예전 규칙)
  }
  if (locales.includes('ko') && (langs.some(isKoTag) || String(region || '').toUpperCase() === 'KR')) return 'ko';
  return DEFAULT_LOCALE;
}
