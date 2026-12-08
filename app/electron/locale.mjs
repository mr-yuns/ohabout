// 앱 언어 정하기(메인 프로세스). 설정(auto 또는 등록된 언어 팩 코드)과 기기 언어·지역으로 실제 언어를 정해 번역기에 적고, 바뀌었을 때만 알립니다.
// electron 을 직접 가져오지 않고 app 을 인자로 받아서 시험에서 가짜 app 으로 돌릴 수 있어요. 시험: test/languageSetting.test.mjs
import { setLocale, getLocale } from '../core/i18n/index.mjs';
import { cleanLanguage, resolveLocale } from '../core/i18n/locale.mjs';

/** 자동일 때 보는 기기 정보: 선호 언어 목록과 지역. systemLang(개발 전용 시뮬레이터 훅)이 있으면 그 언어를 기기 언어로 씁니다. */
export function systemLocaleInput(app, systemLang = '') {
  if (systemLang) return { languages: [systemLang], region: '' };
  return { languages: app.getPreferredSystemLanguages(), region: app.getLocaleCountryCode() };
}

/**
 * 설정에 맞는 실제 언어를 정해 적습니다. 실제로 바뀐 때만 onChange(locale) 를 부르고 모든 창에 'locale:changed' 를 보내요.
 * onChange: 메뉴를 다시 만드는 등 바뀐 뒤에 할 일. windows: 열린 창 목록을 주는 함수(없으면 알릴 창이 없음).
 * @returns {string} 지금 실제 언어(등록된 언어 팩 코드)
 */
export function applyLocale({ setting, app, systemLang = '', onChange = () => {}, windows = () => [] }) {
  const before = getLocale();
  const next = resolveLocale({ setting: cleanLanguage(setting), ...systemLocaleInput(app, systemLang) });
  setLocale(next);
  if (next !== before) {
    onChange(next);
    for (const w of windows()) if (w && !w.isDestroyed()) w.webContents.send('locale:changed', next);
  }
  return next;
}
