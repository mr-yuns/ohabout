// 6차 다듬기 지킴(Mac): 아이콘 메뉴의 글 자리, 화면 밝기 타일 한 줄, 내 자료 삭제 단추의 처리 중 표시, 차단 목록 설명 끝 마침표.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('아이콘 항목이 섞인 메뉴는 아이콘 없는 항목의 글도 아이콘 항목 글과 같은 세로선에서 시작해요', () => {
  const css = src('src/styles.css');
  // 아이콘 칸은 16(14·15px 아이콘도 같은 폭), 아이콘 없는 항목은 그만큼(16 + 사이 8) 들여요
  assert.match(css, /\.mi-icon \{ display: inline-flex; justify-content: center; min-width: 16px;/);
  assert.match(css, /\.menu:has\(\.menu-item > \.mi-icon\) \.menu-item:not\(:has\(> \.mi-icon\)\) \{ padding-left: calc\(var\(--sp-2\) \+ 16px \+ 8px\); \}/);
  assert.match(css, /\.menu-item \{ display: flex; align-items: center; gap: 8px;[^}]*padding: 0 var\(--sp-2\);/, '항목 사이(8)·안쪽(8)이 위 계산과 같아야 해요');
  // 보기 방식 구획만 따로 맞추던 33px 규칙은 공통 규칙으로 바뀌었어요
  assert.doesNotMatch(css, /padding-left: 33px/);
  // 정렬 메뉴: 최근순·이름순(아이콘 없음)과 채널 둘러보기·모두 읽음(아이콘)이 한 메뉴
  const side = src('src/components/Sidebar.jsx');
  assert.match(side, /ROOM_SORTS\.map\(\(o\) => <MenuItem key=\{o\.value\} radio/);
  assert.match(side, /<MenuItem icon=\{<Icon\.CheckAll size=\{16\} \/>\}/);
});

test('설정 › 화면 › 밝기 타일은 960px 창에서도 한 줄(글자 길이만큼 칸을 잡고 남는 폭을 나눔)', () => {
  assert.match(src('src/dialogs/Settings.jsx'), /<SlideGroup className="set-ttiles set-modes" variant="ring" role="radiogroup" aria-label=\{t\('settings\.appearance\.mode'\)\}>/);
  const css = src('src/settingsPage.css');
  assert.match(css, /\.set-ttiles\.set-modes \{ grid-template-columns: repeat\(3, minmax\(max-content, 1fr\)\); \}/);
  assert.match(css, /\.set-ttiles\.set-modes \.set-ttile \{ white-space: nowrap; \}/);
});
