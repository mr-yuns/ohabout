// 시뮬레이터에서 로컬 임시 서버로 로그인해 화면을 찍기 위한 길. 세 겹으로 막혀 있어요.
//  1) 빌드: `vite build --mode debug` 로 만든 묶음에만 주소가 들어갑니다(scripts/debugRoomUrl.mjs). 일반 빌드(Release·TestFlight)에는 늘 빈 값이라 코드째 사라져요.
//  2) 실행: 앱이 네이티브 Debug 구성일 때만(Capacitor.DEBUG, Release 에서는 false) 씁니다.
//  3) 주소: https 이고 localhost·127.0.0.1·[::1] 만. 로컬 서버는 시뮬레이터가 믿는 인증서로 https 를 켭니다(앱의 http 허용·ATS 예외 없음).
/** debugUrl: 빌드에 넣은 주소(없으면 ''), nativeDebug: 네이티브 Debug 구성인지, fallback: 평소 서버 */
export function pickServer({ debugUrl, nativeDebug, fallback }) {
  if (typeof debugUrl !== 'string' || !debugUrl || nativeDebug !== true) return fallback;
  let u;
  try { u = new URL(debugUrl.trim()); } catch { return fallback; }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  const plain = local && u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && (u.pathname === '/' || u.pathname === '');
  return plain ? u.origin : fallback;
}
