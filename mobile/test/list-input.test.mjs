// 폰 입력칸의 목록 자동 서식: 규칙은 app 과 같은 @app/lib/listInput.js, 폰 키보드는 입력 이벤트로 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BULLET, listAfterInput, listBeforeInput, toWire } from '../../app/src/lib/listInput.js';

const apply = (value, edit) => value.slice(0, edit.start) + edit.text + value.slice(edit.end);
const applyAll = (value, edits) => edits.reduce(apply, value);
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('폰 키보드: 스페이스·줄 바꿈(insertText "\\n"·insertLineBreak)·지우기를 입력 종류로 처리', () => {
  assert.equal(applyAll('-', listBeforeInput('-', 1, 1, 'insertText', ' ')), BULLET);
  assert.equal(applyAll('• 사과', listBeforeInput('• 사과', 4, 4, 'insertText', '\n')), '• 사과\n• ');
  assert.equal(applyAll('1. 하나', listBeforeInput('1. 하나', 5, 5, 'insertLineBreak', null)), '1. 하나\n2. ');
  assert.equal(applyAll('• 사과\n• ', listBeforeInput('• 사과\n• ', 7, 7, 'insertParagraph', null)), '• 사과\n');
  assert.equal(applyAll('• 사과\n• ', listBeforeInput('• 사과\n• ', 7, 7, 'deleteContentBackward', null)), '• 사과\n');
});

test('막지 못한 입력(조합 확정·한 번에 들어온 글): 들어간 뒤 고침', () => {
  assert.equal(apply('- ', listAfterInput('- ', 2, 2, 'compositionend')), BULLET);
  assert.equal(apply('• 사과\n', listAfterInput('• 사과\n', 5, 5, 'insertText')), '• 사과\n• ');
  assert.equal(listAfterInput('- ', 2, 2, 'insertFromPaste'), null);
});

test('보낼 글은 마크다운 "- " 로', () => {
  assert.equal(toWire('• 사과\n• 배\n• '), '- 사과\n- 배\n');
});

test('입력칸 연결: 채널 입력칸·내 AI 입력칸·새 작업 칸이 목록 서식을 쓰고 toWire 로 보냄', () => {
  const composer = read('../src/ui/Composer.jsx');
  assert.match(composer, /useListInput\(\)/);
  assert.match(composer, /ref=\{setInput\}/);
  assert.match(read('../src/ui/roomDraft.js'), /text: toWire\(text\)\.trim\(\)/);
  const ai = read('../src/ui/AiParts.jsx');
  assert.match(ai, /useListInput\(\)/);
  assert.match(ai, /ref=\{setInput\}/);
  assert.match(ai, /body: toWire\(text\)\.trim\(\)/); // 내 AI 입력칸도 body(보낼 내용 묶음 c 의 글, 실패 줄 다시 보내기가 같이 씀, 2026-12-20)
  const home = read('../src/ui/HomeAi.jsx');
  assert.match(home, /listRef\(el\); \}, \[listRef\]\);[\s\S]*<AutoTextarea ref=\{setField\}/);
  assert.match(home, /const body = toWire\(text\)\.trim\(\)/);
  // 입력칸 글자는 목록 이름 줄과 같은 단계(글씨 크기 설정·iOS 기본 글씨를 함께 따름)
  assert.match(read('../src/mobile.css'), /\.composer textarea \{[^}]*font-size: var\(--fs-input\);/);
});
