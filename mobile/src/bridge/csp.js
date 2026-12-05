// 화면의 콘텐츠 보안 정책(CSP). 폰의 웹 화면에 스크립트가 끼어들면 그 기기의 열쇠까지 털린다고 보고(docs/mobile-design.md 4.4),
// 앱에 넣은 스크립트만 돌게 합니다.
//   · 기본 정책(BASE_CSP): 빌드할 때 index.html 의 <meta> 로 넣습니다. 외부·인라인 스크립트와 eval 을 막고, 통신은 https·wss 로만 엽니다.
//   · 서버 정책(serverCsp): 앱을 열 때 첫 스크립트가 설정한 서버 한 곳만 남기는 <meta> 를 하나 더 넣습니다. 정책이 두 개면 둘 다 지켜야 하므로
//     통신은 그 서버로만 됩니다. 서버 주소를 바꾸면 앱을 다시 엽니다(줄인 정책은 넓힐 수 없음).

import { PUBLIC_SITE_ORIGIN } from '../../../app/core/brand.mjs';
import { Capacitor } from '@capacitor/core';
import { browserDebugServer, pickServer } from './debugServer.js';

// __DEBUG_ROOM_URL__: 디버그 빌드(--mode debug)에서만 값이 들어가는 빌드 상수(vite.config.js). 그 밖에는 ''.
const DEBUG_URL = typeof __DEBUG_ROOM_URL__ === 'string' ? __DEBUG_ROOM_URL__ : '';
const NATIVE = Capacitor.isNativePlatform() !== false; // 확실히 브라우저일 때만 false
const PAGE_ORIGIN = globalThis.location?.origin ?? '';
export const DEFAULT_SERVER = pickServer({ debugUrl: DEBUG_URL, nativeDebug: globalThis.Capacitor?.DEBUG === true, native: NATIVE, pageOrigin: PAGE_ORIGIN, fallback: PUBLIC_SITE_ORIGIN });
/** 브라우저에서 촬영용 임시 서버로 연 화면인지(scripts/ui-shot.mjs). 일반 빌드에서는 늘 false. */
export const BROWSER_SHOT = DEBUG_URL !== '' && browserDebugServer({ debugUrl: DEBUG_URL, native: NATIVE, pageOrigin: PAGE_ORIGIN }) !== '';

export const BASE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src https: wss:",
  // 받은 첨부(PDF)를 앱 안에서 보여 주는 틀. 풀어 둔 blob: 주소만 엽니다.
  'frame-src blob:',
  "media-src 'self' blob:",
  // 게임 계산 일꾼(@app/lib/gameWork.worker.js)만: 앱에 넣은 파일에서 띄워요(blob:·data: 는 막음).
  "worker-src 'self'",
  // blob: 문서는 이 정책을 물려받습니다. WebKit 의 PDF 보기는 플러그인으로 치므로 앱이 풀어 만든 blob: 만 허용합니다.
  'object-src blob:',
  "base-uri 'none'",
  "form-action 'none'",
  "manifest-src 'none'",
  // innerHTML 같은 곳에 글자를 HTML 로 넣지 못하게 합니다(지원하는 웹 화면에서).
  "require-trusted-types-for 'script'",
  // 정책은 하나만: 게임 계산 일꾼 주소를 감싸는 ohabout-worker(@app/lib/gameWork.js 가 일꾼 파일 주소만 통과시킴).
  "trusted-types ohabout-worker",
].join('; ');

/** 서버 주소 확인: https 만(개발용 localhost 는 http 도). 맞으면 끝의 / 를 뗀 출처를 돌려줍니다. */
export function cleanServerUrl(input) {
  let u;
  try { u = new URL(String(input || '').trim()); } catch { return ''; }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return '';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return '';
  return u.origin;
}

/** 이 서버로만 통신하게 하는 두 번째 정책. */
export function serverCsp(serverUrl) {
  const origin = cleanServerUrl(serverUrl);
  if (!origin) return "connect-src 'none'";
  const ws = origin.replace(/^http/, 'ws');
  return `connect-src ${origin} ${ws}`;
}

/** 첫 스크립트가 서버 정책을 문서에 넣습니다. */
export function applyServerCsp(doc, serverUrl) {
  const meta = doc.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = serverCsp(serverUrl);
  doc.head.appendChild(meta);
  return meta.content;
}
