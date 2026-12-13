// 마우스를 올렸을 때 강조가 카드 일부에서 끊기거나, 구분선 밖으로 넘치거나, 글자에 붙지 않게 지킵니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('진행 단계 카드: 접힌 카드의 담당자 줄도 단계 단추 안에 있어 강조가 카드 전체를 덮음', () => {
  const panel = read('src/components/FlowPanel.jsx');
  assert.match(panel, /<span className="flow-stage-chev" aria-hidden="true"><Icon\.Down size=\{14\} \/><\/span>\n        \{!open && subNames && <span className="flow-stage-sub">\{subNames\}<\/span>\}\n      <\/button>/);
  assert.ok(!/<p className="flow-stage-sub">/.test(panel), '담당자 줄이 단추 밖에 남아 있음');
  const css = read('src/flow.css');
  assert.match(css, /\.flow-stage-head\.has-sub \{ flex-wrap: wrap; row-gap: 0; padding: 8px 12px 8px; \}/);
  assert.ok(!/\.flow-stage-sub \{ margin: -4px/.test(css), '음수 여백으로 강조 위에 걸치는 줄이 남아 있음');
});

test('채널 정보의 접기 단추: 강조가 위·아래 구분선 폭 안, 겹친 사람 동그라미 둘레와 접속 표시는 강조 배경과 같은 색', () => {
  const css = read('src/flow.css');
  assert.match(css, /\.fold-btn \{ display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; min-height: 40px; margin: 0; padding: 0 8px;/);
  assert.match(css, /\.fold-btn:hover \{ background: var\(--hover-soft\); color: var\(--ink\); --stack-ring: var\(--panel-hover-soft\); \}/);
  assert.match(css, /\.fold-stack \.avatar \{ box-shadow: 0 0 0 2px var\(--stack-ring, var\(--panel\)\); \}/);
  assert.match(css, /\.fold-stack \.presence \{ z-index: 1;[^}]*border-color: var\(--stack-ring, var\(--panel\)\);/);
  const styles = read('src/styles.css');
  const tokens = read('src/theme/tokens.css');
  assert.match(tokens, /--panel-hover-soft: color-mix\(in srgb, var\(--panel\), var\(--ink\) 2\.8%\);/);
  assert.match(tokens, /--panel-hover-soft: color-mix\(in srgb, var\(--panel\), var\(--ink\) 3%\);/);
  assert.match(styles, /\.avatar-stack:hover \{ background: var\(--hover\); --stack-ring: var\(--bg-hover\); \}/);
});

test('홈 대화 목록 제목: 강조가 글자에 붙지 않고(양옆 8px) 대화 칸 제목과 같은 자리에서 시작', () => {
  const css = read('src/home.css');
  assert.match(css, /\.solo-list-title \{ font: inherit; color: inherit; border-radius: var\(--r-chip\); min-height: var\(--h-xs\); padding: 0 8px; margin: 0 -8px; \}/);
  // 제목 왼쪽에 단추가 없음: 제목은 대화 칸 제목과 같은 자리(왼쪽 14px)·같은 머리 여백에서 시작
  assert.match(css, /\.solo-list-head \{ height: 38px;[^}]*padding: 0 44px 0 14px;/);
  assert.match(read('src/styles.css'), /\.sidebar-top \{ position: relative; height: 38px;[^}]*padding: 0 8px 0 14px;/);
});
