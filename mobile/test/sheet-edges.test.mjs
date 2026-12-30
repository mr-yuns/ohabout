// 시트의 왼쪽 선은 하나: 카드 밖의 줄은 제목과 같은 자리, 카드 안의 줄은 카드 여백 그대로(공통 규칙이 카드 안까지 번져 투표·워크스페이스 시트의 글이 카드 끝에 붙었어요)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

test('시트의 줄은 제목과 같은 왼쪽 선에서 시작하고, 카드 안의 줄은 카드 여백을 지켜요', () => {
  const css = read('mobile.css');
  const row = css.match(/\.sheet-items :is\(\.sheet-item, \.sheet-person\):not\(([^)]*)\) \{ ([^}]*)\}/);
  assert.ok(row, '줄 규칙');
  for (const card of ['.section-body *', '.ws-group *', '.ps *', '.workspace-candidates *']) assert.ok(row[1].split(', ').includes(card), card);
  assert.match(row[2], /margin-inline: calc\(-1 \* var\(--sp-2\)\); padding-inline: var\(--sp-2\);/);
  // 스위치 줄은 카드 밖에 바로 놓인 것만
  assert.match(css, /:is\(\.sheet-items, \.sheet-items > \[role="radiogroup"\], \.sheet-items \.pick-sheet-list\) > \.switch-row \{ padding-inline: 0; \}/);
  assert.doesNotMatch(css, /\.sheet-items \.switch-row/);
  // 투표 시트의 스위치도 카드 밖이라 제목과 같은 선에서
  assert.match(read('ui/poll.css'), /\.poll-form \.switch-row \{ padding-inline: 0; \}/);
});

test('시트의 아래 단추는 스크롤 밖(SheetFooter)에. 단추가 없을 때만 목록이 화면 끝까지 이어져요', () => {
  assert.match(read('mobile.css'), /\.sheet-items \{[^}]*margin-inline: calc\(-1 \* var\(--sp-2\)\); padding: 0 var\(--sp-2\); \}/);
  assert.match(read('mobile.css'), /\.sheet-items:has\(\+ \.sheet-footer:empty\) \{ margin-bottom: calc\(-1 \* var\(--sheet-end\)\); padding-bottom: var\(--sheet-end\);/);
  // 목록 안에 붙박이(sticky)로 두면 단추 밑으로 줄이 비쳐요
  for (const f of ['ui/Workspace.jsx', 'ui/RoomInvite.jsx']) assert.match(read(f), /<SheetFooter>/, f);
  for (const f of ['ui/workspaceSheet.css', 'ui/roomDetails.css']) assert.doesNotMatch(read(f), /position: sticky; bottom/, f);
});
