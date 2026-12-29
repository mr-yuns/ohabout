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

const room = { rem: 0, kb: 0 };
/**
 * 큰 글씨인지, 그 글씨로 화면(키보드를 뺀 높이)이 얼마나 낮은지를 html 에 알려요. rem: 1rem 의 크기(MobileApp.jsx 가 잼), kb: 키보드 높이(keyboard.js)
 * large-text: 22px 부터 · text-snug·text-tight: 높이가 30rem·24rem 이 안 되는 것. 답할 카드와 입력칸이 함께 들어오게 띠를 접어요(permit.css).
 * 접는 것은 iPhone 글자 크기 xL(19px)부터예요. 보통 글씨(17px)는 보통 폰에서 접지 않아도 들어와요.
 */
export function tellTextRoom(change) {
  Object.assign(room, change);
  const { classList } = document.documentElement;
  const folds = room.rem > 18;
  const rows = (window.innerHeight - room.kb) / room.rem;
  classList.toggle('large-text', room.rem >= 22);
  classList.toggle('text-snug', folds && rows < 30);
  classList.toggle('text-tight', folds && rows < 24);
}

/** 이름들 가운데 가장 긴 낱말의 너비(글자 크기의 배수, 어림). 한글·한자는 한 글자에 1, 라틴 글자는 .5. 이름이 꺾이거나 겹치지 않을 칸 너비를 정할 때 써요 */
export const longestWord = (names) => Math.max(...names.flatMap((x) => x.split(/\s+/)).map((w) => [...w].reduce((n, c) => n + (c.codePointAt(0) > 0x2e80 ? 1 : 0.5), 0)));
