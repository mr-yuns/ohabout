// 좁은 빈 칸의 단추(2026-12-23 m05-1280: 단추 셋이 칸 가장자리에 붙었어요): 한 줄에 다 놓이지 않으면 같은 너비로 세로로 쌓고, 언제나 여백이 남아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickRows } from '../src/lib/emptyPane.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('빈 화면의 단추 줄은 넘치지 않고 줄을 바꾸고, 빈 칸에서는 너비에 따라 세로로', () => {
  assert.match(src('src/styles.css'), /\.empty-actions \{ display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; max-width: 100%; \}/);
  const home = src('src/home.css');
  assert.match(home, /\.desk-empty \{ container-type: inline-size; \}/);
  assert.match(home, /@container \(max-width: 460px\) \{ \.desk-empty \.empty-actions:has\(> :nth-child\(3\)\) \{ flex-direction: column; align-items: stretch; \} \}/);
  assert.match(home, /@container \(max-width: 340px\) \{ \.desk-empty \.empty-actions \{ flex-direction: column; align-items: stretch; \} \}/);
});

test('나눈 에이전트 화면의 빈 칸: 최근 작업은 다섯 줄까지이고 낮은 칸에서는 들어가는 만큼, 새 작업·터미널·작업 찾기는 늘 남음', () => {
  assert.deepEqual([900, 373, 372, 229, 228, 0].map(pickRows), [5, 5, 4, 1, 0, 0]);
  const desk = src('src/components/SessionDesk.jsx');
  assert.match(desk, /if \(split\) return paneChooser\(height\);/);
  assert.match(desk, /recentTasks\(rows\)\.filter\(\(row\) => !panes\.includes\(row\.key\)\)\.slice\(0, pickRows\(height\)\)/, '다른 칸에 보이는 작업은 빼요');
  assert.match(src('src/components/Home.jsx'), /const recentRows = recentTasks\(memo\.list\?\.rows\);/, '시작 화면과 같은 조건');
  for (const key of ['new', 'term', 'find']) assert.ok(desk.includes(`line('${key}',`), key);
  assert.match(desk, /\{ ArrowDown: 1, ArrowUp: -1 \}\[e\.key\]/, '↑↓ 로 옮겨요');
  assert.match(src('src/home.css'), /\.desk-pick-row \{[^}]*height: 36px;/, '줄 수 셈과 같은 높이');
});
