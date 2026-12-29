// 설정 검색에서 '언어' 줄을 어느 언어로도 찾게 하는 낱말(모든 언어로 쓴 "언어"). Mac 설정과 폰 설정이 함께 써요.
import { LOCALES } from '../../core/i18n/locale.mjs';
import { createI18n, packsVersion } from '../../core/i18n/index.mjs';

let cache = null;
let at = -1; // 언어 팩을 나중에 받으면 다시 만들어요
export function languageKeys() {
  if (at !== packsVersion() || !cache) {
    at = packsVersion();
    cache = [...new Set(LOCALES.map((code) => createI18n(code).t('settings.language.title')))].join(' ');
  }
  return cache;
}
