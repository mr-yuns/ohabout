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

test('진행 단계 카드: 단추는 한 줄(줄바꿈 없음), 드문 동작은 ⋯ 메뉴, [다음 단계로 넘기기]는 줄 끝', () => {
  const css = read('src/flow.css');
  assert.match(css, /\.flow-action-row \{ display: flex; flex-wrap: nowrap;/);
  assert.match(css, /\.flow-action-row > \.flow-advance \{ flex: none; margin: 0 0 0 auto; \}/);
  // 좁은 옆 칸에서는 글을 자르지 않고 보조 단추를 아이콘만으로(이름은 title·aria-label)
  assert.match(css, /@container stage-actions \(max-width: 360px\) \{ \.flow-action-row > \.flow-ask > \.btn-label \{ display: none; \} \}/);
  assert.match(css, /@container stage-actions \(max-width: 300px\) \{ \.flow-action-row:has\(\.flow-action-more\) > \.btn:not\(\.flow-advance\) > \.btn-label \{ display: none; \} \}/);
  assert.doesNotMatch(css, /\.flow-action-row > \.btn \{[^}]*text-overflow/);
  assert.match(read('src/components/FlowPanel.jsx'), /<IconButton className="flow-action-more" label=\{t\('flow\.panel\.stage\.more'\)\} aria-haspopup="menu"/);
});

test('작업 현황: 같은 입구 두 개를 두지 않음(내 작업 공간 보기 단추·진행 줄 단추 없음), 빈 구역은 구분선을 그리지 않음', () => {
  assert.doesNotMatch(read('src/components/ChannelWorkOverview.jsx'), /viewWorkArea|onOpen/);
  assert.doesNotMatch(read('src/lib/flow.js'), /kind: 'workspace', label: t\('room\.info\.viewWorkArea'\)/);
  assert.match(read('src/flow.css'), /\.channel-work-details > section:empty \{ display: none; \}/);
});

test('머리 줄: 제목 줄이 넘치면 칩 글이 중간에서 잘리지 않게 단계 이름 → 할 일 수 순서로 줄임', () => {
  const room = read('src/components/Room.jsx');
  assert.match(room, /if \(row && level < 2 && \(over\(row\) \|\| over\(row\.querySelector\(':scope > \.stage-chip'\)\)\)\) setTight\(\{ key: fitKey, level: level \+ 1 \}\);/);
  assert.match(room, /const fit = \{ \.\.\.base, stageLabel: base\.stageLabel && level < 1, count: base\.count && level < 2 \};/);
  assert.match(room, /<span className="room-nrow" ref=\{nrow\}>/);
  // 넘친 칩에 포커스가 가도 제목 줄이 옆으로 밀리지 않게(hidden 은 스크롤되어 '배포 준비'가 '준비'로 보였음)
  const shell = read('src/shell.css');
  assert.match(shell, /\.room-nrow \{ overflow: clip; \}/);
  assert.match(shell, /\.room-nrow > \.stage-chip \{ min-width: 0; overflow: clip; \}/);
  assert.match(room, /h1\.style\.minWidth = `min\(\$\{Math\.ceil\(h1\.scrollWidth\)\}px, 6em, 45%\)`;/);
});
