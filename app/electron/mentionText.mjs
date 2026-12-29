// @파일 멘션의 입력칸 글 다루기(순수 함수). 화면(AiChat)과 메인 프로세스가 함께 씁니다(Node 모듈을 가져오지 않음).

/** 입력칸에서 커서 바로 앞의 "@글자" 를 찾습니다(순수 함수). 맨 앞이나 빈칸 뒤의 @ 만. → { start, query } 또는 null */
export function mentionAt(text, caret = String(text || '').length) {
  const before = String(text || '').slice(0, caret);
  const m = /(^|\s)@([^\s@]{0,200})$/.exec(before);
  return m ? { start: before.length - m[2].length - 1, query: m[2] } : null;
}

/** 고른 후보를 넣은 글과 커서 자리(순수 함수). 빈칸이 든 경로는 따옴표로 감쌉니다(Claude Code 와 같게). */
export function insertMention(text, at, caret, path) {
  const s = String(text || '');
  const ref = /\s/.test(path) ? `@"${path}"` : `@${path}`;
  const tail = s.slice(caret);
  const value = `${s.slice(0, at.start)}${ref}${tail.startsWith(' ') ? '' : ' '}${tail}`;
  return { value, caret: at.start + ref.length + 1 };
}
