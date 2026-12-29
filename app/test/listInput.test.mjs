// 입력칸의 목록 자동 서식
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BULLET, continueOnNewline, convertOnSpace, endOnBackspace, listAfterInput, listBeforeInput, listMarker, toWire } from '../src/lib/listInput.js';

// 고침을 값에 적용해 본 결과
const apply = (value, edit) => value.slice(0, edit.start) + edit.text + value.slice(edit.end);
// 스페이스를 친 뒤 바꾸기까지 적용한 값
const typeSpace = (value, caret) => {
  const edit = convertOnSpace(value, caret, caret);
  const spaced = value.slice(0, caret) + ' ' + value.slice(caret);
  return edit ? apply(spaced, edit) : spaced;
};

test('목록 표시: "• "·"1. " 과 들여쓰기를 알아보고, 연도 같은 숫자·"- "·글머리표만은 목록이 아님', () => {
  assert.deepEqual(listMarker('• 할 일'), { indent: '', prefix: 2, number: null });
  assert.deepEqual(listMarker('  12. 항목'), { indent: '  ', prefix: 6, number: 12 });
  assert.equal(listMarker('2024. 회고'), null);
  assert.equal(listMarker('- 그대로'), null);
  assert.equal(listMarker('•붙은 글'), null);
  assert.equal(listMarker('보통 줄'), null);
});

test('스페이스: 줄 맨 앞 "-" 뒤에서만 "• " 로 바꿈(들여쓰기 유지, 중간·코드 블록·선택 중에는 그대로)', () => {
  assert.equal(typeSpace('-', 1), BULLET);
  assert.equal(typeSpace('첫 줄\n-', 6), '첫 줄\n• ');
  assert.equal(typeSpace('  -', 3), '  • ');
  assert.equal(typeSpace('a -', 3), 'a - ');
  assert.equal(typeSpace('--', 2), '-- ');
  assert.equal(typeSpace('1.', 2), '1. '); // 번호 목록은 친 그대로 둠
  assert.equal(typeSpace('```\n-', 5), '```\n- ');
  assert.equal(convertOnSpace('-', 0, 1), null);
  // 바꾸기 범위는 스페이스가 들어간 뒤 값 기준: "- " 두 글자
  assert.deepEqual(convertOnSpace('x\n-', 3, 3), { start: 2, end: 4, text: BULLET });
});

test('줄 바꿈: 글머리표·번호를 다음 줄에 잇고, 커서 뒤 글은 새 항목으로 옮김', () => {
  const v = '• 사과';
  assert.equal(apply(v, continueOnNewline(v, v.length, v.length)), '• 사과\n• ');
  const n = '1. 하나';
  assert.equal(apply(n, continueOnNewline(n, n.length, n.length)), '1. 하나\n2. ');
  const n9 = '앞 글\n9. 아홉';
  assert.equal(apply(n9, continueOnNewline(n9, n9.length, n9.length)), '앞 글\n9. 아홉\n10. ');
  const nested = '  • 안쪽';
  assert.equal(apply(nested, continueOnNewline(nested, nested.length, nested.length)), '  • 안쪽\n  • ');
  assert.equal(apply('• 사과배', continueOnNewline('• 사과배', 4, 4)), '• 사과\n• 배');
});

test('줄 바꿈: 목록이 아니거나 커서가 표시 안쪽·선택 중·코드 블록이면 null', () => {
  assert.equal(continueOnNewline('보통 줄', 4, 4), null);
  assert.equal(continueOnNewline('- 그대로', 5, 5), null);
  assert.equal(continueOnNewline('• 사과', 1, 1), null);
  assert.equal(continueOnNewline('• 사과', 2, 4), null);
  assert.equal(continueOnNewline('```\n• 사과', 8, 8), null);
});

test('빈 항목에서 줄 바꿈: 표시를 지우고 보통 줄로 돌아감(새 줄은 만들지 않음)', () => {
  const v = '• 사과\n• ';
  assert.equal(apply(v, continueOnNewline(v, v.length, v.length)), '• 사과\n');
  const n = '1. 하나\n2. ';
  assert.equal(apply(n, continueOnNewline(n, n.length, n.length)), '1. 하나\n');
});

test('Backspace: 커서가 표시 바로 뒤면 표시를 지움(들여쓰기는 남김), 그 밖에는 null', () => {
  const v = '• 사과\n• ';
  assert.equal(apply(v, endOnBackspace(v, v.length, v.length)), '• 사과\n');
  assert.equal(apply('  2. ', endOnBackspace('  2. ', 5, 5)), '  ');
  assert.equal(apply('• 글', endOnBackspace('• 글', 2, 2)), '글');
  assert.equal(endOnBackspace('• 글', 3, 3), null);
  assert.equal(endOnBackspace('• 글', 0, 2), null);
  assert.equal(endOnBackspace('보통', 2, 2), null);
});

test('보낼 글: "• " 줄은 마크다운 "- " 로, 표시만 남은 빈 항목은 빈 줄로, 그 밖은 그대로', () => {
  assert.equal(toWire('• 사과\n  • 안쪽\n1. 하나\n보통 • 글'), '- 사과\n  - 안쪽\n1. 하나\n보통 • 글');
  assert.equal(toWire('• 사과\n• ').trim(), '- 사과');
  assert.equal(toWire('• 사과\n•').trim(), '- 사과');
  assert.equal(toWire('- 이미 마크다운'), '- 이미 마크다운');
  assert.equal(toWire(''), '');
  assert.equal(toWire(null), '');
});

// 고침 목록을 차례대로 적용
const applyAll = (value, edits) => edits.reduce(apply, value);

test('beforeinput: 스페이스는 " " 를 넣은 뒤 "• " 로 바꾸는 두 고침(⌘Z 한 번이면 "- "), 줄 바꿈·Backspace 는 목록 규칙', () => {
  const edits = listBeforeInput('-', 1, 1, 'insertText', ' ');
  assert.equal(edits.length, 2);
  assert.equal(apply('-', edits[0]), '- '); // 첫 고침만 되돌리면 친 그대로
  assert.equal(applyAll('-', edits), BULLET);
  assert.equal(listBeforeInput('a -', 3, 3, 'insertText', ' '), null);
  assert.equal(listBeforeInput('-', 1, 1, 'insertText', 'x'), null);
  for (const type of ['insertLineBreak', 'insertParagraph']) {
    assert.equal(applyAll('• 사과', listBeforeInput('• 사과', 4, 4, type, null)), '• 사과\n• ');
  }
  assert.equal(applyAll('1. 하나', listBeforeInput('1. 하나', 5, 5, 'insertText', '\n')), '1. 하나\n2. ');
  assert.equal(applyAll('• 사과\n• ', listBeforeInput('• 사과\n• ', 7, 7, 'insertLineBreak', null)), '• 사과\n');
  assert.equal(listBeforeInput('보통', 2, 2, 'insertLineBreak', null), null);
  assert.equal(applyAll('• ', listBeforeInput('• ', 2, 2, 'deleteContentBackward', null)), '');
  assert.equal(listBeforeInput('• ', 2, 2, 'deleteWordBackward', null), null);
  assert.equal(listBeforeInput('-', 1, 1, 'insertFromPaste', ' '), null);
});

test('input 뒤: 한글 조합 확정·한 번에 들어온 "- " 는 바꾸고, 붙여넣기·되돌리기는 그대로', () => {
  assert.equal(apply('- ', listAfterInput('- ', 2, 2, 'compositionend')), BULLET);
  assert.equal(apply('앞\n  - ', listAfterInput('앞\n  - ', 6, 6, 'insertText')), '앞\n  • ');
  assert.equal(listAfterInput('- ', 2, 2, 'insertFromPaste'), null);
  assert.equal(listAfterInput('- ', 2, 2, 'historyUndo'), null);
  assert.equal(listAfterInput('- ', 2, 2, 'historyRedo'), null);
  assert.equal(listAfterInput('a - ', 4, 4, 'insertText'), null);
  assert.equal(listAfterInput('• ', 2, 2, 'insertText'), null); // 이미 바꾼 뒤 다시 와도 그대로
  assert.equal(listAfterInput('- ', 1, 2, 'insertText'), null);
});

test('input 뒤: 이미 들어간 줄 바꿈은 다음 항목 표시를 잇거나, 빈 항목이면 표시와 줄 바꿈을 함께 지움', () => {
  assert.equal(apply('• 사과\n', listAfterInput('• 사과\n', 5, 5, 'insertLineBreak')), '• 사과\n• ');
  assert.equal(apply('1. 하나\n', listAfterInput('1. 하나\n', 6, 6, 'insertText')), '1. 하나\n2. ');
  assert.equal(apply('• 사과\n• \n', listAfterInput('• 사과\n• \n', 8, 8, 'insertParagraph')), '• 사과\n');
  assert.equal(apply('• 사과\n배', listAfterInput('• 사과\n배', 5, 5, 'insertLineBreak')), '• 사과\n• 배'); // 커서 뒤 글은 새 항목으로
  assert.equal(listAfterInput('보통\n', 3, 3, 'insertLineBreak'), null);
  assert.equal(listAfterInput('• 사과\n', 5, 5, 'insertFromPaste'), null);
});

test('입력칸 연결: 메시지·AI 요청 입력칸만 목록 서식을 켜고, 보낼 때 toWire 를 거침', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const ui = read('../src/ui.jsx');
  assert.match(ui, /list = false/); // 기본은 꺼짐(한 줄·설정 칸은 그대로)
  assert.match(ui, /useListInput\(list\)/);
  const composer = read('../src/components/Composer.jsx');
  assert.match(composer, /<AutoTextarea ref=\{input\} className="composer-input"[^\n]* list /);
  assert.match(composer, /const wireBody = toWire\(text\)\.trim\(\)/);
  assert.match(composer, /kind: 'chat', body: wireBody/);
  assert.match(composer, /kind: 'question', body: wireBody/);
  const chat = read('../src/components/AiChat.jsx');
  assert.match(chat, /list=\{ready && !shellMode\}/); // 셸 명령과, 이어 갈 수 없어 읽기만 하는 초안에는 끔
  assert.match(chat, /const body = toWire\(text\)\.trim\(\)/);
  const message = read('../src/components/Message.jsx');
  assert.match(message, /<AutoTextarea ref=\{input\} list /);
  assert.match(message, /const body = toWire\(text\)\.trim\(\)/);
  const share = read('../src/components/ShareBox.jsx');
  assert.match(share, /<AutoTextarea autoFocus list /);
  assert.match(share, /onSubmit\(toWire\(text\)\.trim\(\), opts\)/);
  const hook = read('../src/lib/useListInput.js');
  assert.match(hook, /'beforeinput'/);
  assert.match(hook, /'compositionend'/);
  assert.match(hook, /document\.execCommand\('insertText'/);
  assert.match(hook, /e\.isComposing/);
});
