// 폰의 언어: 설정(auto 또는 등록된 언어 팩 코드)을 이 기기 언어로 풀어 번역기(core/i18n)에 적고, 마지막으로 쓴 언어를 기기에 남깁니다.
// 테마(ui/theme.js 의 ohabout.theme.last)와 같은 방식: 켤 때 로그인·계정 설정을 받기 전부터 마지막 언어로 그려 다른 언어가 번쩍이지 않게 합니다.
import { resolveLocale, isLocale } from '@core/i18n/locale.mjs';
import { setLocale, getLocale } from '@core/i18n/index.mjs';
import { applyHtmlLang } from '@app/lib/i18n.jsx';

export const LAST_LOCALE_KEY = 'ohabout.locale.last';

/** auto 는 기기 언어·지역으로, 등록된 언어 코드는 그대로. device: () => ({ languages, region }) */
export function resolvePhoneLocale(setting, device) {
  return resolveLocale({ setting, ...(typeof device === 'function' ? device() : {}) });
}

/** 마지막으로 쓴 언어. 없거나 등록되지 않은 값(지운 언어 팩 등)이면 기기 언어(자동)로 정합니다. */
export function lastLocale(device, storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem(LAST_LOCALE_KEY);
    if (isLocale(saved)) return saved;
  } catch { /* 읽지 못하면 기기 언어 */ }
  return resolvePhoneLocale('auto', device);
}

/** 번역기에 적고(등록되지 않은 값은 기준 언어 en) 기기에 남기고 돌려줍니다. */
export function applyLocale(locale, storage = globalThis.localStorage) {
  setLocale(locale);
  const next = getLocale();
  if (globalThis.document?.documentElement) applyHtmlLang(next, globalThis.document); // 첫 그리기 전에 <html lang·dir> 도 맞춤(index.html 은 인라인 스크립트를 두지 않아요: CSP)
  try { storage?.setItem(LAST_LOCALE_KEY, next); } catch { /* 남기지 못해도 이번 실행은 그대로 */ }
  return next;
}
