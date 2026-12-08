// 사전 글을 쓰는 안내 오류: message 는 한국어(기기를 떠나는 글), key·params 는 화면(Mac 창·폰)이 자기 언어로 다시 그려요(ipcErrorKey).
// make 는 번역기를 받아 글을 돌려주는 함수이고, 마지막으로 부른 사전 키와 params 를 오류에 실어요(core 의 wsText(t)·switchText(t) 같은 글 모음을 그대로 써요).
import { koT } from '../core/i18n/index.mjs';

/** 화면에 그대로 보여 줘도 되는 안내 오류. props 가 글자면 code 로 봐요. */
export function keyedFriendly(make, props = {}) {
  let key = '';
  let params = {};
  const message = make((k, p = {}) => { key = k; params = p; return koT(k, p); });
  const extra = typeof props === 'string' ? { code: props } : props;
  return Object.assign(new Error(message), { friendly: true, local: true }, key ? { key, params } : {}, extra);
}
