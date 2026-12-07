// 언어 설정과 실제 언어(로케일) 정하기. 앱 언어는 'ko'·'en' 둘뿐이에요.
export const LOCALES = ['ko', 'en'];
export const LANGUAGE_SETTINGS = ['auto', 'ko', 'en'];

/** 설정값을 'auto'|'ko'|'en' 으로 다듬어요. 모르는 값은 'auto'. */
export function cleanLanguage(v) {
  return LANGUAGE_SETTINGS.includes(v) ? v : 'auto';
}

/** 설정이 ko/en 이면 그대로, auto 면 기기 언어가 ko 로 시작하거나 지역이 KR 일 때 ko, 아니면 en. */
export function resolveLocale({ setting = 'auto', languages = [], region = '' } = {}) {
  if (setting === 'ko' || setting === 'en') return setting;
  const langs = Array.isArray(languages) ? languages : [];
  if (langs.some((l) => /^ko(?:[-_]|$)/i.test(String(l || '')))) return 'ko';
  if (String(region || '').toUpperCase() === 'KR') return 'ko';
  return 'en';
}
