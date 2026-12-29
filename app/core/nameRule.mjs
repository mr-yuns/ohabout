// 이름 규칙: Mac·폰 앱과 서버가 같은 값을 써요. 이 파일의 사본이 server/src/nameRule.mjs 에 있어요(app/test/nameRule.test.mjs 가 같은지 봐요). 고치면 함께 맞춰요.

// 눈에 보이는 글자가 하나라도 있는지. 빈칸, 제어·서식 문자, 폭 없는 글자, 한글 채움 글자(U+3164·U+115F·U+1160·U+FFA0), 빈 점자(U+2800)는 보이지 않아요.
const SEEN = /[^\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** 적은 이름(앞뒤 빈칸을 뺌). 보이는 글자가 하나도 없으면 '' 라서 빈 이름과 같아요 */
export function seenName(v) {
  const name = String(v ?? '').trim();
  return SEEN.test(name) ? name : '';
}
