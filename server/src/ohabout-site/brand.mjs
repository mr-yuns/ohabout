import { DEFAULT_SITE_LANG } from './routes.mjs';

export const SITE_NAME = 'Oh! About';
export const PUBLIC_REPOSITORY = 'https://github.com/mr-yuns/ohabout';
export const SITE_SLOGAN = 'Start with a conversation. Take it further together.';

// 앱 아이콘의 기본 색과 같은 그림이에요(app/core/appIcon.mjs 의 MARK_PATHS 와 같아야 하고, 시험이 견줘요). 색은 토큰 --mk-1~4 로 정해요.
// 움직임은 바깥 <g> 에만 걸어요: mk-a 는 고리, mk-b 는 느낌표.
const RING = ['M488.3 851.2A340 340 0 0 1 216.7 680.5A101 101 0 0 0 376 603.7A164 164 0 0 0 500.6 675.6A88 88 0 0 1 488.3 851.2Z', 'M192.5 628.3A340 340 0 0 1 245.1 301.3A101 101 0 0 0 376 420.3A164 164 0 0 0 357.9 568.1A88 88 0 0 1 192.5 628.3Z', 'M284.5 259.3A340 340 0 0 1 595.9 182.5A101 101 0 0 0 540.5 350.5A164 164 0 0 0 402.3 390.1A88 88 0 0 1 284.5 259.3Z'];
const BANG = 'M650.3 201.4C709.9 232.9 758.5 281.8 788.9 339C819.3 396.1 831.5 461.2 824.8 522.9A61 61 0 0 1 702.9 518.7C699.7 480.8 685 445.3 662.5 417.9C640.1 390.5 610.2 371.3 578.7 362.2A88 88 0 0 1 650.3 201.4ZM603.7 703.6a72 72 0 1 0 144 0a72 72 0 1 0 -144 0Z';
export const tile = `<svg class="tile" viewBox="0 0 1024 1024" aria-hidden="true" focusable="false"><rect class="t-bg" width="1024" height="1024" rx="230"/><g class="mk-a">${RING.map((d, i) => `<path class="mk mk-${i + 1}" d="${d}"/>`).join('')}</g><g class="mk-b"><path class="mk mk-4" d="${BANG}"/></g><rect class="t-edge" x="16" y="16" width="992" height="992" rx="214"/></svg>`;

export const wordmark = tile + '<span>' + SITE_NAME + '</span>';
const HOME = { en: ' home', ko: ' 홈' };
export const homeLabel = lang => SITE_NAME + (HOME[lang] ?? HOME[DEFAULT_SITE_LANG]);
