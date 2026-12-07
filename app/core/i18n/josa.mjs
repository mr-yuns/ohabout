// 주격 조사 '이'·'가': 한글은 받침으로, 영문 이름은 끝소리로(Cursor·Codex→가, Copilot·Grok·Devin→이), 숫자는 읽는 소리로(2→가, 3→이) 정해요.
// 원래 app/src/lib/format.js 에 있던 것을 그대로 옮겼어요(원본은 app/core/i18n 에 있고 server/src/i18n 은 똑같은 사본이에요. 폰은 @core 별칭으로 원본을 가져다 써요).
export function subjectJosa(word) {
  const last = String(word || '').trim().slice(-2);
  const ch = last.slice(-1);
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 ? '이' : '가';
  if (/[a-z]/i.test(ch)) return /[lmnkt]$|ng$/i.test(last) ? '이' : '가';
  if (/[0-9]/.test(ch)) return '2459'.includes(ch) ? '가' : '이';
  return '이(가)';
}
