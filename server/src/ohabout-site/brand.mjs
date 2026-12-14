import { DEFAULT_SITE_LANG } from './routes.mjs';

export const SITE_NAME = 'Oh! About';
export const PUBLIC_REPOSITORY = 'https://github.com/mr-yuns/ohabout';
export const SITE_SLOGAN = 'Start with a conversation. Take it further together.';

// 앱 아이콘(app/build/icon.svg)과 같은 그림이에요. 바깥 여백 100을 잘라 타일만 쓰고, 테두리 색은 토큰 --tile-edge 로 바꿔요.
// 움직임은 바깥 <g> 에만 걸어요(path 의 transform 속성을 CSS transform 이 덮어쓰기 때문이에요).
const MARK_A = 'M28 272C31 201 79 122 155 73C220 31 289 17 347 33C378 42 397 58 413 82Q417 88 412 93C347 146 265 189 164 229C116 247 69 261 34 275Q28 277 28 272Z';
const MARK_B = 'M87 306Q86 301 92 298C156 274 216 252 276 224C348 192 408 158 450 129Q455 126 457 133C476 200 455 273 407 329C358 388 287 419 222 415C159 412 104 375 87 306Z';
export const tile = `<svg class="tile" viewBox="100 100 824 824" aria-hidden="true" focusable="false"><rect class="t-bg" x="100" y="100" width="824" height="824" rx="185"/><svg x="191" y="191" width="642" height="642" viewBox="2 5 483 435" overflow="visible"><g class="mk-a"><path class="mk" transform="translate(-2,-1)" d="${MARK_A}"/></g><g class="mk-b"><path class="mk" transform="translate(2,1)" d="${MARK_B}"/></g></svg><rect class="t-edge" x="100" y="100" width="824" height="824" rx="185"/></svg>`;

export const wordmark = tile + '<span>' + SITE_NAME + '</span>';
const HOME = { en: ' home', ko: ' 홈' };
export const homeLabel = lang => SITE_NAME + (HOME[lang] ?? HOME[DEFAULT_SITE_LANG]);
