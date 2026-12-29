// 이름 뒤 조사. 받침 판단(한글은 받침, 영문·숫자는 읽는 소리)은 roomTerms.mjs 의 josa 한 곳에서 해요: Copilot이·Grok은·Cline으로, Claude가·Codex는·Cursor로.
// 원본은 app/core/i18n 에 있고 server/src/i18n 은 똑같은 사본이에요(roomTerms.mjs 도 같아요). 폰은 @core 별칭으로 원본을 가져다 써요.
import { josa } from '../roomTerms.mjs';

/** 주격 조사 '이'·'가'. 끝소리를 알 수 없으면 '이(가)' */
export const subjectJosa = (word) => josa(word, '이/가');

const PAIRS = { 이가: '이/가', 은는: '은/는', 을를: '을/를', 과와: '과/와', 으로로: '으로/로' };
/** 이름에 조사를 붙여요. pair 는 '이가'·'은는'·'을를'·'과와'·'으로로'. 끝소리를 알 수 없으면(기호 등) 받침 없는 쪽을 써요. */
export function withJosa(word, pair) {
  const w = String(word ?? '');
  const j = josa(w, PAIRS[pair]);
  return w + (j.includes('(') ? pair.slice(pair === '으로로' ? 2 : 1) : j);
}
