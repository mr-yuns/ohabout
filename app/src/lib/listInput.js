// 입력칸의 목록 자동 서식(Claude 앱 입력칸과 같게, 순수 함수. 시험: test/listInput.test.mjs)
// - 줄 맨 앞에서 "- " 를 치면 글머리표 "• " 로 바꿉니다. "1. " 은 그대로 번호 목록으로 봅니다.
// - 목록 줄에서 줄을 바꾸면 다음 줄에 "• " 나 다음 번호("2. ")를 이어 붙입니다.
// - 표시만 있는 빈 목록 줄에서 줄을 바꾸거나 Backspace 를 누르면 표시를 지우고 보통 줄로 돌아갑니다.
// - 보낼 때는 "• " 줄을 마크다운 "- " 로 바꿉니다(toWire). 번호 줄은 이미 마크다운입니다.
// 고칠 내용은 { start, end, text }(value 의 [start, end) 를 text 로 바꿈)로 돌려주고, 입력칸에 넣는 일은 useListInput.js 가 합니다.
// 키 이름(keydown)이 아니라 입력 종류(beforeinput·input 의 inputType)로 봅니다. 한글 입력기가 켜져 있으면 keydown 이 229 로 와서
// 키로는 알 수 없고, 폰 키보드도 글자를 입력 이벤트로만 넣기 때문입니다.

export const BULLET = '• ';

// 목록 줄의 앞부분: 들여쓰기 + "• " 또는 "1. "(세 자리까지, 연도 같은 숫자는 목록으로 보지 않음)
const ITEM = /^([ \t]*)(?:(•) |(\d{1,3})\. )/;

/** 줄의 목록 표시 → { indent, prefix(들여쓰기 포함 길이), number(번호 목록이면 번호) } 또는 null */
export function listMarker(line) {
  const m = ITEM.exec(line);
  if (!m) return null;
  return { indent: m[1], prefix: m[0].length, number: m[3] ? Number(m[3]) : null };
}

const lineStartAt = (value, pos) => value.lastIndexOf('\n', pos - 1) + 1;
const lineEndAt = (value, pos) => { const i = value.indexOf('\n', pos); return i < 0 ? value.length : i; };
// 코드 블록(```) 안이면 서식을 바꾸지 않습니다.
const inFence = (value, pos) => (value.slice(0, lineStartAt(value, pos)).match(/^[ \t]*```/gm) || []).length % 2 === 1;

/** 스페이스를 친 직후 바꿀 내용: 줄 앞이 "-" 뿐이면 그 "- " 를 "• " 로. 범위는 스페이스가 들어간 뒤의 값 기준입니다. */
export function convertOnSpace(value, start, end) {
  if (start !== end || inFence(value, start)) return null;
  const from = lineStartAt(value, start);
  const m = /^([ \t]*)-$/.exec(value.slice(from, start));
  if (!m) return null;
  return { start: from + m[1].length, end: start + 1, text: BULLET };
}

/** 줄을 바꿀 때: 목록 줄이면 다음 항목 표시를 잇고, 빈 항목이면 표시를 지워 목록을 끝냅니다. 목록이 아니면 null */
export function continueOnNewline(value, start, end) {
  if (start !== end || inFence(value, start)) return null;
  const from = lineStartAt(value, start);
  const to = lineEndAt(value, start);
  const line = value.slice(from, to);
  const m = listMarker(line);
  if (!m || start < from + m.prefix) return null;
  if (!line.slice(m.prefix).trim()) return { start: from, end: to, text: '' };
  const next = m.number == null ? BULLET : `${m.number + 1}. `;
  return { start, end, text: `\n${m.indent}${next}` };
}

/** Backspace: 커서가 목록 표시 바로 뒤에 있으면 표시를 지워 보통 줄로 돌립니다(들여쓰기는 남김). 아니면 null */
export function endOnBackspace(value, start, end) {
  if (start !== end) return null;
  const from = lineStartAt(value, start);
  const m = listMarker(value.slice(from, lineEndAt(value, start)));
  if (!m || start !== from + m.prefix) return null;
  return { start: from + m.indent.length, end: start, text: '' };
}

/** 보낼 글: "• " 줄은 마크다운 "- " 로, 표시만 남은 빈 "•" 줄은 빈 줄로 바꿉니다. */
export function toWire(text) {
  return String(text || '').replace(/^([ \t]*)•[ \t]*$/gm, '').replace(/^([ \t]*)•[ \t]/gm, '$1- ');
}

const LINE_BREAK = new Set(['insertLineBreak', 'insertParagraph']);

/** beforeinput(들어가기 전, 막을 수 있을 때): 차례대로 넣을 고침 목록 또는 null. 스페이스는 따로 넣고 바꿔 ⌘Z 한 번이면 "- " 로 돌아갑니다. */
export function listBeforeInput(value, start, end, inputType, data) {
  if (inputType === 'insertText' && data === ' ') {
    const edit = convertOnSpace(value, start, end);
    return edit && [{ start, end, text: ' ' }, edit];
  }
  if (LINE_BREAK.has(inputType) || (inputType === 'insertText' && data === '\n')) {
    const edit = continueOnNewline(value, start, end);
    return edit && [edit];
  }
  if (inputType === 'deleteContentBackward') {
    const edit = endOnBackspace(value, start, end);
    return edit && [edit];
  }
  return null;
}

// 들어간 뒤에 볼 입력 종류: 한글 조합 확정(compositionend)과 막지 못한 글자 입력. 붙여넣기·되돌리기는 보지 않습니다.
const TYPED = new Set(['insertText', 'insertCompositionText', 'insertReplacementText', 'compositionend']);

/** input·compositionend(이미 들어간 뒤): beforeinput 에서 막지 못한 입력(조합 확정, "- " 를 한 번에 넣는 키보드)을 고칠 내용 또는 null */
export function listAfterInput(value, start, end, inputType) {
  if (start !== end || start < 1) return null;
  const typed = TYPED.has(inputType);
  if (typed && value[start - 1] === ' ') return convertOnSpace(value, start - 1, start - 1);
  if ((typed || LINE_BREAK.has(inputType)) && value[start - 1] === '\n') {
    const before = value.slice(0, start - 1) + value.slice(start);
    const edit = continueOnNewline(before, start - 1, start - 1);
    if (!edit) return null;
    // 다음 항목: 이미 들어간 줄 바꿈 뒤에 표시만 넣고, 빈 항목: 표시와 들어간 줄 바꿈을 함께 지웁니다.
    return edit.text ? { start, end: start, text: edit.text.slice(1) } : { start: edit.start, end: edit.end + 1, text: '' };
  }
  return null;
}
