// 폰 글씨 크기(이 기기에만 저장): 레이아웃은 그대로 두고 글자만 줄이거나 키웁니다.
// iOS WebKit 의 -webkit-text-size-adjust 퍼센트(Capacitor 공식 text-zoom 이 iOS 에서 쓰는 방식)를 CSS 변수로 html 에 겁니다(mobile.css).
// 기기마다 화면 크기가 달라 계정 설정(맥과 함께 쓰는 값)이 아니라 이 기기 저장소(localStorage)에 둡니다.
export const TEXT_SIZES = [{ value: 'small', percent: 90 }, { value: 'normal', percent: 100 }, { value: 'large', percent: 110 }];
export const DEFAULT_TEXT_SIZE = 'normal'; // 기본은 보통(100%). 작게는 가장 작은 글이 iOS 권장 11pt 아래로 내려가요(점검 P-03).
const KEY = 'ohabout.textSize';

export const cleanTextSize = (value) => (TEXT_SIZES.some((s) => s.value === value) ? value : DEFAULT_TEXT_SIZE);

export function readTextSize(storage = globalThis.localStorage) {
  try { return cleanTextSize(storage?.getItem(KEY)); } catch { return DEFAULT_TEXT_SIZE; }
}

/** 고른 글씨 크기를 <html> 에 적습니다(첫 그림 전에 부르면 깜박임이 없어요). 적용한 퍼센트를 돌려줍니다. */
export function applyTextSize(value, doc = globalThis.document) {
  const percent = TEXT_SIZES.find((s) => s.value === cleanTextSize(value)).percent;
  doc?.documentElement?.style.setProperty('--text-adjust', `${percent}%`);
  return percent;
}

/** 이 기기에 남기고 바로 적용합니다. */
export function saveTextSize(value, storage = globalThis.localStorage, doc = globalThis.document) {
  const v = cleanTextSize(value);
  try { storage?.setItem(KEY, v); } catch { /* 남기지 못해도 이번 실행은 그대로 */ }
  applyTextSize(v, doc);
  return v;
}
