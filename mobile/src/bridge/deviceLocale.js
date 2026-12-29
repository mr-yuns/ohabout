// 시작부(main.jsx)가 첫 그리기 전에 언어를 정할 때 쓰는 기기 언어 입력. 다른 모듈을 부르지 않는 가벼운 파일이에요(platform.js 가 다시 내보냄).
/** 기기의 언어 목록과 지역(자동 언어를 풀 때 쓰는 입력, app/core/i18n/locale.mjs resolveLocale). */
export function deviceLocaleInput() {
  let region = '';
  try {
    const loc = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale);
    region = loc.region || loc.maximize().region || '';
  } catch { /* 지역을 못 읽으면 비워 둠 */ }
  const languages = typeof navigator !== 'undefined' && Array.isArray(navigator.languages) ? [...navigator.languages] : [];
  return { languages, region };
}
