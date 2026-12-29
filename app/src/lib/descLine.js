// 설정 줄·묶음 설명은 흐린 한 줄까지(점검 Mac 설정 001~021): 첫 문장만 보이고, 남은 설명은 ? 말풍선으로 옮겨요.
// line: 보이는 첫 문장, more: 첫 문장 뒤에 남은 설명(말풍선에 넣음, 보이는 문장을 되풀이하지 않아요). 글이 아닌 것(JSX)은 그대로 둬요.
export function splitDesc(text) {
  if (typeof text !== 'string') return { line: text, more: '' };
  const flat = text.replace(/(?<!\s)\s*\n\s*/g, ' ').trim();
  const m = flat.match(/^.*?[.!?。](?=\s|$)/);
  const line = m ? m[0] : flat;
  return { line, more: flat.slice(line.length).trim() };
}
