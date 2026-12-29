// 메인 프로세스가 화면으로 돌려주는 오류에 사전 열쇠(key·params)를 싣는 규칙. 코어가 던지는 열쇠만 안전한 모양일 때 보냅니다
// (오류 객체에 우연히 붙은 key 가 파일·방 열쇠 바이트 같은 값일 수 있어서, 문자열 모양과 단순한 params 만 통과시켜요).
import { spaceKey } from './localError.mjs';

const KEY = /^[\w.]{1,80}$/;

export function ipcErrorKey(error) {
  const key = error?.key ?? spaceKey(error).key;
  if (typeof key !== 'string' || !KEY.test(key)) return {};
  const out = { key };
  const params = error.params;
  if (params && typeof params === 'object' && !Array.isArray(params) && Object.getPrototypeOf(params) === Object.prototype) {
    const clean = {};
    for (const [name, value] of Object.entries(params).slice(0, 12)) {
      if (typeof value === 'number' && Number.isFinite(value)) clean[name] = value;
      else if (typeof value === 'string') clean[name] = value.slice(0, 300);
    }
    if (Object.keys(clean).length) out.params = clean;
  }
  return out;
}
