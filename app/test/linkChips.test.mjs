// 참고 링크 입력칸의 카드(칩) 로직: 글자 → 카드 쪼개기, 붙여넣기, 상한, 되돌리기. 저장 값(한 줄에 주소 하나)은 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LINKS_MAX, cleanLinks } from '../src/lib/roomLink.js';
import { linksFull, addLinks, chipsOf, chipsValue, draftProblem, editChip, isChipKey, popChip, splitLinks } from '../src/lib/linkChips.js';

const A = 'https://jira.example.com/browse/ABC-1';
const B = 'https://wiki.example.com/x';
const C = 'https://gitlab.example.com/a/b/-/issues/3';

test('카드로 만드는 키: 띄어쓰기·Enter·쉼표', () => {
  for (const k of [' ', 'Enter', ',']) assert.equal(isChipKey(k), true);
  for (const k of ['Tab', 'a', 'Backspace', '.']) assert.equal(isChipKey(k), false);
});

test('나누기: 공백·줄바꿈으로 나누고, 쉼표는 구분자로 쓰였을 때만(주소 안의 쉼표는 그대로)', () => {
  assert.deepEqual(splitLinks(` ${A}\n${B}\t${C}  `), [A, B, C]);
  assert.deepEqual(splitLinks(`${A}, ${B},${C},`), [A, B, C]);
  assert.deepEqual(splitLinks('https://a.example.com/x?ids=1,2,3'), ['https://a.example.com/x?ids=1,2,3']);
  assert.deepEqual(splitLinks(''), []);
  assert.deepEqual(splitLinks(' , '), []);
});

test('더하기: 올바른 주소는 카드로, 같은 주소는 조용히 합치고, 틀린 것은 카드로 만들지 않고 글자로 남겨 까닭을 알림', () => {
  assert.deepEqual(addLinks([], A), { chips: [A], rest: '', problem: '' });
  assert.deepEqual(addLinks([A], `${A} ${B}`), { chips: [A, B], rest: '', problem: '' }); // 중복은 조용히
  const bad = addLinks([A], 'jira.example.com/x');
  assert.deepEqual(bad.chips, [A]);
  assert.equal(bad.rest, 'jira.example.com/x');
  assert.match(bad.problem, /^링크는 http:\/\/ 나 https:\/\/ 로 시작하는 주소로/);
  assert.doesNotMatch(bad.problem, /번째 줄/); // 줄 기준 문구는 쓰지 않음
  assert.match(addLinks([], 'https://user:pw@example.com/x').problem, /아이디·비밀번호/);
  assert.match(addLinks([], 'javascript:alert(1)').problem, /^링크는 http/);
});

test('붙여넣기: 여러 주소는 각각 카드로, 틀린 것만 글자로 남음', () => {
  const r = addLinks([], `${A}\n${B}\nftp://x ${C}`);
  assert.deepEqual(r.chips, [A, B, C]);
  assert.equal(r.rest, 'ftp://x');
  assert.match(r.problem, /^링크는 http/);
});

test('상한: 5개가 차면 더 넣지 않고 알림, 합계 4,000자를 넘는 주소도 넣지 않음', () => {
  const five = Array.from({ length: LINKS_MAX }, (_, i) => `https://e.example.com/${i}`);
  const over = addLinks(five, 'https://e.example.com/more');
  assert.deepEqual(over.chips, five);
  assert.equal(over.rest, '');
  assert.equal(over.problem, linksFull());
  assert.equal(addLinks(five, five[0]).problem, ''); // 이미 있는 주소는 상한 안내 없이 합침
  const many = addLinks([], Array.from({ length: LINKS_MAX + 2 }, (_, i) => `https://e.example.com/${i}`).join(' '));
  assert.equal(many.chips.length, LINKS_MAX);
  assert.equal(many.problem, linksFull());
  const long = (i) => `https://e.example.com/${i}${'a'.repeat(1500)}`;
  const big = addLinks([long(0), long(1)], long(2));
  assert.equal(big.chips.length, 2);
  assert.equal(big.rest, long(2));
  assert.match(big.problem, /모두 합쳐 4,000자/);
});

test('값 주고받기: 저장 형식(한 줄에 주소 하나)은 그대로, 쓰던 글자는 마지막 줄로 올려 저장할 때 같이 검사', () => {
  assert.deepEqual(chipsOf(`${A}\n${B}`), { chips: [A, B], draft: '' });
  assert.deepEqual(chipsOf(''), { chips: [], draft: '' });
  assert.deepEqual(chipsOf(`${A}\nabc`), { chips: [A], draft: 'abc' }); // 틀린 줄은 글자로
  assert.equal(chipsValue([A, B]), `${A}\n${B}`);
  assert.equal(chipsValue([A], ` ${B} `), `${A}\n${B}`);
  assert.equal(chipsValue([], ''), '');
  // 카드만 있으면 cleanLinks 가 그대로 받는 값
  assert.deepEqual(cleanLinks(chipsValue([A, B])), { value: `${A}\n${B}`, list: [A, B], problem: '' });
  // 쓰던 글자가 틀렸으면 저장 검사에 걸림(주소 기준 문구)
  assert.match(cleanLinks(chipsValue([A], 'abc')).problem, /^2번째 주소: 링크는 http/);
  // 쓰던 글자가 올바른 주소면 카드로 만들지 않고 저장해도 함께 저장됨
  assert.equal(cleanLinks(chipsValue([A], B)).value, `${A}\n${B}`);
});

test('되돌리기: 빈 칸의 Backspace 는 마지막 카드를 글자로, 카드를 누르면 그 카드를 글자로 풀고 쓰던 올바른 주소는 카드로', () => {
  assert.deepEqual(popChip([A, B]), { chips: [A], draft: B });
  assert.deepEqual(popChip([]), { chips: [], draft: '' });
  assert.deepEqual(editChip([A, B], 0, ''), { chips: [B], draft: A, problem: '' });
  assert.deepEqual(editChip([A, B], 0, C), { chips: [B, C], draft: A, problem: '' });
  const keep = editChip([A, B], 0, 'abc'); // 쓰던 글자가 틀리면 잃지 않게 그대로 두고 알림
  assert.deepEqual(keep.chips, [A, B]);
  assert.equal(keep.draft, 'abc');
  assert.match(keep.problem, /^링크는 http/);
  assert.deepEqual(editChip([A], 5, 'x'), { chips: [A], draft: 'x', problem: '' });
});

test('쓰던 글자의 문제: 올바르거나 비었으면 없음', () => {
  assert.equal(draftProblem(''), '');
  assert.equal(draftProblem(A), '');
  assert.match(draftProblem('abc'), /^링크는 http/);
});

test('화면: 입력칸은 카드 방식(한글 조합 중 키 무시, 포커스를 잃으면 남은 글자를 카드로, 5개가 차면 입력 막고 안내), 방 정보 줄의 ⌘Enter·Esc 유지', () => {
  const line = readFileSync(new URL('../src/components/RoomLink.jsx', import.meta.url), 'utf8');
  assert.match(line, /if \(e\.nativeEvent\.isComposing\) return;[^\n]*\n\s*onKeyDown\?\.\(e\);/);
  assert.ok(line.includes("if (draft.trim() && !event.relatedTarget?.closest?.('button')) commit(draft)"));
  assert.match(line, /readOnly=\{full\}/);
  assert.match(line, /<span id=\{noteId\} className="hint" role="status">\{linksFull\(\)\}<\/span>/);
  assert.match(line, /if \(e\.key === 'Enter' && \(e\.metaKey \|\| e\.ctrlKey\)\) \{ e\.preventDefault\(\); save\(\); \}/);
  assert.match(line, /if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); finish\(\); \}/); // 끝낼 때 연필 단추로 포커스를 돌려줌(sidebarInfoFixes11)
  assert.doesNotMatch(line, /한 줄에 하나씩|번째 줄/);
  assert.match(readFileSync(new URL('../core/i18n/ko/chat.mjs', import.meta.url), 'utf8'), /placeholder: 'https:\/\/ 주소',\n    keysTip: '띄어쓰기·Enter·쉼표를 누르면 링크 카드가 돼요\.',/); // 키 안내는 자리 글이 아니라 말풍선(title)에
});
