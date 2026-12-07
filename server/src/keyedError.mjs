// 사전 키가 붙은 오류. message 는 한국어(로그·옛 경로가 읽음), key·params 는 HTTP 층이 요청의 언어로 다시 그릴 때 써요.
// 사용: throw keyedError('errors.slack_unreachable', undefined, { status: 502 })
import { koT } from './i18n/index.mjs';

export function keyedError(key, params, extra) {
  const e = new Error(koT(key, params));
  e.key = key;
  if (params) e.params = params;
  return extra ? Object.assign(e, extra) : e;
}
