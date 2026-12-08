// 방 서버로 보내는 요청 주소의 확인(순수 함수). 연결(connection.mjs)과 화면 요청 통로가 함께 씁니다.
// Mac 에서는 ipcGuard.mjs 가 이 함수들을 다시 내보냅니다(화면에서 온 값을 메인 프로세스가 확인하는 곳).
import { koT } from './i18n/index.mjs';

// message 는 한국어 그대로, key 로 화면이 보는 사람의 언어로 그려요(core.api.*).
const bad = (key) => {
  const e = new Error(koT(key));
  e.code = 'bad_input';
  e.key = key;
  return e;
};

const METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);
// 방 서버 API 경로의 모양: /api/ 로 시작하고, 주소를 바꿔치기할 수 있는 글자(@, \, #, 빈칸, 제어 문자)와 "..", "//" 가 없어야 합니다.
const API_PATH = /^\/api\/[A-Za-z0-9\-._~%!$&'()*+,;=:/?]*$/;

/** 화면이 부르는 API 통로: 정해진 메서드와 /api/ 경로 모양만 받습니다. */
export function checkApi(method, path) {
  const m = String(method || '').toUpperCase();
  if (!METHODS.has(m)) throw bad('core.api.badMethod');
  if (typeof path !== 'string' || path.length > 2000 || !API_PATH.test(path)) throw bad('core.api.badPath');
  const [pathname] = path.split('?');
  // 서버가 같은 주소로 보는 다른 표기(./, %2e 같은 인코딩, 끝의 /)는 받지 않습니다. 내용을 잠그는 규칙(content.mjs)이 주소 모양으로
  // 요청을 알아보므로, 표기를 바꿔 그 규칙을 비켜 가지 못하게 합니다.
  if (pathname.includes('..') || pathname.includes('//') || pathname.includes('%') || /\/\.(\/|$)/.test(pathname) || (pathname.length > 5 && pathname.endsWith('/'))) throw bad('core.api.badPath');
  // 본문을 싣는 요청(GET 이 아닌 것)의 주소에는 ? 를 붙일 수 없습니다(조건은 본문에 싣습니다).
  if (m !== 'GET' && path.includes('?')) throw bad('core.api.badPath');
  return { method: m, path };
}

/** 주소 두 개를 이어 붙인 결과가 방 서버와 같은 곳(프로토콜·호스트·포트)인지 봅니다. */
export function sameOrigin(base, full) {
  try {
    return new URL(full).origin === new URL(base).origin;
  } catch {
    return false;
  }
}
