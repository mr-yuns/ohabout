// 주격 조사 '이'·'가': 한글은 받침으로, 영문 이름은 끝소리로(Cursor·Codex→가, Copilot·Grok·Devin→이), 숫자는 읽는 소리로(2→가, 3→이) 정해요.
// subjectJosa 는 원래 app/src/lib/format.js, withJosa 는 core/botName.mjs 에 있던 것을 그대로 옮겼어요(원본은 app/core/i18n 에 있고 server/src/i18n 은 똑같은 사본이에요. 폰은 @core 별칭으로 원본을 가져다 써요).
export function subjectJosa(word) {
  const last = String(word || '').trim().slice(-2);
  const ch = last.slice(-1);
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 ? '이' : '가';
  if (/[a-z]/i.test(ch)) return /[lmnkt]$|ng$/i.test(last) ? '이' : '가';
  if (/[0-9]/.test(ch)) return '2459'.includes(ch) ? '가' : '이';
  return '이(가)';
}

/**
 * 이름 뒤에 조사를 받침에 맞춰 붙여요(별칭은 받침이 있을 수도 없을 수도 있어서). pair 는 '이가'·'은는'·'을를'·'과와'·'으로로'.
 * 한글로 끝나지 않는 이름(영문 등)은 받침 없는 쪽을 써요.
 */
export function withJosa(word, pair) {
  const w = String(word || '');
  const code = w.charCodeAt(w.length - 1) - 0xac00;
  const batchim = code >= 0 && code <= 11171 ? code % 28 : 0;
  const [a, b] = pair === '으로로' ? ['으로', '로'] : [pair[0], pair[1]];
  if (pair === '으로로') return w + (batchim && batchim !== 8 ? a : b); // ㄹ 받침은 '로'
  return w + (batchim ? a : b);
}
