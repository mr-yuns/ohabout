// 에이전트 작업 화면 후속: 입력칸 제안 줄·기본값 칩, 승인 카드(부제·두 체크), 진행 표시(할 일 막대·바뀐 파일 머리) 규칙을 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('승인 카드: Bash 부제는 도구가 준 설명, 다시 묻지 않기 규칙은 코드로, 같은 요청 계속 승인 칸은 규칙이 있어도 함께', () => {
  assert.match(read('electron/main.mjs'), /if \(req\.tool === 'Bash'\) return typeof input\.description === 'string' && input\.description\.trim\(\)/);
  const dialog = read('src/dialogs/ApprovalDialog.jsx');
  assert.match(dialog, /const box = !req\.outside && !req\.noRemember;/);
  assert.match(dialog, /\^\\w\+\\\(\.\*\\\)\$\/\.test\(rule\.raw/);
});

test('진행 표시: 할 일은 막대가 있는 카드, 바뀐 파일은 펼침 표시가 앞에, 되돌리기 줄은 아이콘과 글 단추', () => {
  const parts = read('src/components/AiParts.jsx');
  assert.match(parts, /className="part-todo-bar"/);
  assert.match(parts, /className="part part-files"|className="part-files" caretFirst/);
  assert.match(parts, /<Icon\.Bulb size=\{14\}/);
  const chat = read('src/components/AiChat.jsx');
  assert.match(chat, /<Icon\.Undo size=\{13\} \/>고친 파일/);
  assert.match(chat, /const text = v \? cfgName\(s, v\) : '기본값';/);
});

test('에이전트 작업 화면 칸: 기록 열과 입력칸이 같은 700, 둘째 칸 슬롯의 목록은 슬롯 여백만큼 줄임', () => {
  assert.match(read('src/styles.css'), /\.solo-chat \{ --ai-column: 700px;/);
  assert.match(read('src/shell.css'), /\.solo-body \.solo-chat \.ai-composer-wrap \{ max-width: calc\(var\(--ai-column\) \+ 2 \* var\(--cmp-gutter\)\); \}/);
  assert.match(read('src/workspace-layout.css'), /\.solo-list \{ height: 100%; width: calc\(var\(--side-w\) - 10px\); \}/);
});
