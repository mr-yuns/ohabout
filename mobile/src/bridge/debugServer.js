// 폰 화면을 찍기 위해 로컬 임시 서버로 로그인하는 길. 모두 `vite build --mode debug` 로 만든 묶음에서만 열리고, 일반 빌드(Release·TestFlight)에는 코드째 값이 비어 있어요.
//  1) 빌드: --mode debug 로 만든 묶음에만 주소가 들어갑니다(scripts/debugRoomUrl.mjs). 그 묶음은 check-release-bundle.mjs 가 Release 에 못 들어가게 막아요.
//  2) 주소: https 이고 localhost·127.0.0.1·[::1] 만.
//  3) 실행 자리, 둘 중 하나:
//     · 시뮬레이터: 앱이 네이티브 Debug 구성일 때만(Capacitor.DEBUG, Release 에서는 false).
//     · 브라우저(scripts/ui-shot.mjs): 네이티브가 아니고, 화면을 연 주소(출처)가 그 임시 서버의 출처(포트까지 같음)일 때만.
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

function localHttps(debugUrl) {
  if (typeof debugUrl !== 'string' || !debugUrl) return null;
  let u;
  try { u = new URL(debugUrl.trim()); } catch { return null; }
  const plain = LOCAL_HOSTS.includes(u.hostname) && u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && (u.pathname === '/' || u.pathname === '');
  return plain ? u : null;
}

/**
 * 브라우저에서 디버그 서버를 쓸 수 있으면 그 출처, 아니면 ''.
 * native: 폰 앱 안에서 도는지(아니라고 확실할 때만 false), pageOrigin: 이 화면을 연 출처(location.origin)
 */
export function browserDebugServer({ debugUrl, native, pageOrigin }) {
  const u = localHttps(debugUrl);
  if (!u || native !== false || !u.port || pageOrigin !== u.origin) return '';
  return u.origin;
}

/** debugUrl: 빌드에 넣은 주소(없으면 ''), nativeDebug: 네이티브 Debug 구성인지, native·pageOrigin: 브라우저 길(browserDebugServer), fallback: 평소 서버 */
export function pickServer({ debugUrl, nativeDebug, native = true, pageOrigin = '', fallback }) {
  const u = localHttps(debugUrl);
  if (!u) return fallback;
  if (nativeDebug === true) return u.origin;
  return browserDebugServer({ debugUrl, native, pageOrigin }) || fallback;
}
