// 창 왼쪽 위 신호등(닫기·최소화·확대)의 자리.
// 신호등은 macOS 가 그리고, 크기가 OS 버전에 따라 달라요. 화면(src/shell.css)은 신호등이 어디서 끝나는지 알아야
// 목록을 접었을 때 왼쪽 막대 너비, 접기 단추 자리, 별도 창의 머리 줄 여백을 신호등과 겹치지 않게 잡을 수 있어요.
//  - macOS 15 까지: 지름 12px, 간격 8px (x 16 에서 시작하면 68 에서 끝남)
//  - macOS 26 부터: 지름 14px, 간격 9px (x 16 에서 시작하면 76 에서 끝남). macOS 27.2 실제 창을 찍어 잰 값이에요.
export const LIGHTS_X = 16;
const TAB_ROW_CENTER = 29; // 카드(창 위 8px + 테두리 1px) 안 40px 탭 줄의 가운데

/** OS 버전 문자열('27.2.0', '15.5')로 신호등의 크기와 자리를 돌려줍니다. 버전을 읽지 못하면 예전 크기로 봅니다. */
export function trafficLights(systemVersion) {
  const major = Number.parseInt(String(systemVersion ?? ''), 10);
  const big = Number.isFinite(major) && major >= 26;
  const size = big ? 14 : 12;
  const gap = big ? 9 : 8;
  return {
    size,
    start: LIGHTS_X,
    end: LIGHTS_X + size * 3 + gap * 2,
    position: { x: LIGHTS_X, y: TAB_ROW_CENTER - size / 2 }, // BrowserWindow 의 trafficLightPosition
  };
}

/** 화면에 알려 줄 값(:root 의 --lights-start, --lights-end). 창이 화면을 불러올 때마다 넣습니다. */
export function trafficLightsCss(systemVersion) {
  const { start, end } = trafficLights(systemVersion);
  return `:root { --lights-start: ${start}px; --lights-end: ${end}px; }`;
}

/**
 * 창을 만들 때 화면 준비 코드(preload.cjs)에 넘길 인자. preload 가 화면을 그리기 전에 같은 값(--lights-start/end)을 넣어,
 * 처음 그린 뒤에 값이 바뀌며 막대·접기 단추가 미끄러지지 않게 합니다(그 뒤 dom-ready 의 insertCSS 는 다시 불러올 때를 위한 것).
 */
export const LIGHTS_ARG = '--ohabout-lights=';
export function trafficLightsArg(systemVersion) {
  const { start, end } = trafficLights(systemVersion);
  return `${LIGHTS_ARG}${start},${end}`;
}
