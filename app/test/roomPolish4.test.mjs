// round 4 다듬기(홈·채널·옆 칸·작업 탭)가 되돌아가지 않게 지키는 시험. 화면 모양 규칙 중 코드로 볼 수 있는 것만 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('작업 탭: 플랫폼을 고른 새 작업 탭은 + 대신 그 플랫폼 아이콘(D12)', () => {
  const desk = read('src/components/SessionDesk.jsx');
  assert.match(desk, /tab\.kind === 'new' \|\| \(startTab\(tab\) && !tabAgent\(tab\)\) \? <Icon\.Plus size=\{16\} \/> : tabAgent\(tab\)\n\s*\? <AgentIcon icon=\{agentIconOf\(tabAgent\(tab\)\)\}/);
});

test('홈 내 메모: 카드 너비를 채우는 입력 틀(다른 입력칸과 같은 선·둥글기·포커스 고리), 크기 손잡이 없음, 키 안내는 말풍선', () => {
  const css = read('src/homeBoard.css');
  assert.match(css, /\.memo-field \{ display: flex;[^}]*border: 1px solid var\(--field-line\); border-radius: var\(--r-ctl\);/);
  assert.match(css, /\.memo-field:focus-within \{ border-color: var\(--focus-line\); box-shadow: var\(--ring\); \}/);
  assert.match(css, /\.memo-input \{ display: block; flex: 1;[^}]*resize: none;/);
  const memo = read('src/components/HomeMemo.jsx');
  assert.match(memo, /<Tip text=\{offline \? t\('misc\.conn\.needed'\) : t\('home\.memo\.saveTip'\)\}/);
  assert.doesNotMatch(memo, /<small>\{t\('home\.memo\.hint'\)\}<\/small>/);
});

test('진행 단계 카드: 단추는 한 줄(다 들어가지 않을 때만 다음 줄로), 드문 동작은 ⋯ 메뉴, [다음 단계로 넘기기]는 줄 끝', () => {
  const css = read('src/flow.css');
  assert.match(css, /\.flow-action-row \{ display: flex; flex-wrap: wrap;/);
  assert.match(css, /\.flow-action-row \{[^}]*justify-content: flex-end;/);
  assert.match(css, /\.flow-action-row > \.btn \{ flex: none; margin: 0; white-space: nowrap; \}/);
  // 좁은 옆 칸에서도 글을 자르지 않음: 드문 동작이 하나면 글자 단추, 둘부터는 ⋯ 메뉴
  assert.doesNotMatch(css, /@container stage-actions/);
  assert.match(read('src/components/FlowPanel.jsx'), /\{more\.length === 1 && <button [\s\S]*\{more\.length > 1 && <IconButton className="flow-action-more"/);
  assert.doesNotMatch(css, /\.flow-action-row > \.btn \{[^}]*text-overflow/);
  assert.match(read('src/components/FlowPanel.jsx'), /<IconButton className="flow-action-more" label=\{t\('flow\.panel\.stage\.more'\)\} aria-haspopup="menu"/);
});

test('작업 현황: 같은 입구 두 개를 두지 않음(내 작업 공간 보기 단추·진행 줄 단추 없음), 빈 구역은 구분선을 그리지 않음', () => {
  assert.doesNotMatch(read('src/components/ChannelWorkOverview.jsx'), /viewWorkArea|onOpen/);
  assert.doesNotMatch(read('src/lib/flow.js'), /kind: 'workspace', label: t\('room\.info\.viewWorkArea'\)/);
  assert.match(read('src/flow.css'), /\.channel-work-details > section:empty \{ display: none; \}/);
});

test('머리 줄: 제목 줄이 넘치면 칩 글이 중간에서 잘리지 않게 단계 이름 → 할 일 수 → 이름 바꾸기 → 찾기 → 칩의 ∨ → 표시 → 칩의 점 → 숨긴 공지 칩 순서로 줄임', () => {
  const room = read('src/components/Room.jsx');
  assert.match(room, /return !!row && \(overflows\(row\) \|\| overflows\(chip\) \|\| overflows\(chip\?\.querySelector\('\.stage-label'\)\)\);/);
  assert.match(room, /if \(!row \|\| level >= HEAD_STEPS\) return undefined;\n\s+const shrink = \(\) => setTight\(\{ key: fitKey, level: level \+ 1 \}\);/);
  // 그린 자리에서 바로 재지 않고, 배치가 끝난 뒤 그리기 전에 재서 같은 장면에서 끝까지 줄여요
  assert.match(room, /if \(shrinking\.current \|\| typeof ResizeObserver === 'undefined'\) \{ if \(headOver\(row\)\) shrink\(\); return undefined; \}/);
  assert.match(room, /if \(!headOver\(row\)\) return;\n\s+shrinking\.current = true;\n\s+try \{ flushSync\(shrink\); \} finally \{ shrinking\.current = false; \}/);
  assert.match(room, /const fit = \{ \.\.\.base, stageLabel: base\.stageLabel && level < 1, count: base\.count && level < 2, rename: base\.rename && level < 3, search: base\.search && level < 4, more: level < 5, marks: level < 6, bare: level >= 7, notice: level < 8 \};/);
  assert.match(room, /<span className="room-nrow" ref=\{nrow\}>/);
  // 넘친 칩에 포커스가 가도 제목 줄이 옆으로 밀리지 않게(hidden 은 스크롤되어 '배포 준비'가 '준비'로 보였음)
  const shell = read('src/shell.css');
  assert.match(shell, /\.room-nrow \{ overflow: clip; \}/);
  assert.match(shell, /\.room-nrow > \.stage-chip \{ flex: none; min-width: 0; overflow: clip; \}/);
  assert.match(room, /h1\.style\.minWidth = 'max-content';\n\s+const \{ width \} = h1\.getBoundingClientRect\(\);\n\s+h1\.style\.minWidth = width \? `min\(\$\{width\}px, 6em, 45%\)` : '';/); // 소수까지(scrollWidth 는 반올림해 이름이나 단계 이름이 잘림)
});
