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

/**
 * 기기 언어 하나(예: 'pt_BR', 'zh-Hant-TW')에 맞는 등록된 언어 코드. 대소문자는 보지 않고 '_' 는 '-' 로 읽어요.
 * 1) 정확한 코드, 없으면 뒤 조각을 하나씩 떼어 기본 언어로(zh-Hant-TW → zh-Hant → zh). 중국어는 지역으로 체계를 채워요(zh-TW → zh-Hant-TW).
 * 2) 그래도 없으면 같은 언어의 다른 지역 팩(pt-PT → pt-BR). 글자 체계가 정해진 팩은 체계가 같을 때만(zh-CN 은 zh-Hant 가 아님).
 * 없으면 ''.
 */
export function matchLocale(tag, locales = LOCALES) {
  const byLower = new Map(locales.map((c) => [c.toLowerCase(), c]));
  let parts = String(tag || '').trim().replace(/_/g, '-').toLowerCase().split('-').filter(Boolean);
  if (!parts.length) return '';
  if (parts[0] === 'zh' && !isScript(parts[1]) && ZH_SCRIPT[parts[1]]) parts = ['zh', ZH_SCRIPT[parts[1]], ...parts.slice(1)];
  for (let n = parts.length; n > 0; n -= 1) {
    const hit = byLower.get(parts.slice(0, n).join('-'));
    if (hit) return hit;
  }
  const script = isScript(parts[1]) ? parts[1] : '';
  for (const code of locales) {
    const [lang, second] = code.toLowerCase().split('-');
    if (lang !== parts[0]) continue;
    if (isScript(second) && second !== script) continue;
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
