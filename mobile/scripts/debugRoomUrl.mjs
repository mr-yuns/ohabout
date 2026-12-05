// 디버그 빌드(vite --mode debug)에서만 VITE_ROOM_URL 을 빌드 상수로 넣습니다. 다른 모드(production = Release·TestFlight)에서는 환경 변수가 있어도 늘 ''.
export function debugRoomUrl(mode, env = {}) {
  return mode === 'debug' && typeof env.VITE_ROOM_URL === 'string' ? env.VITE_ROOM_URL.trim() : '';
}
