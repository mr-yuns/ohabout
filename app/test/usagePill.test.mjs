// 위 막대 사용 한도 알약(2026-12-15 소유자 결정 A): 종 바로 왼쪽, 기본 플랫폼(2026-12-18)에서 가장 많이 쓴 한도의 % 와 고리, 누르면 플랫폼별 사용 한도 창.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('알약: 기본 플랫폼에서 가장 많이 쓴 한도(usageFor) 하나, 없으면 숨김, 다 쓰면 "다 씀", 단계 색은 한도 칸과 같은 LEVEL_CLASS', () => {
  const src = read('src/components/AgentLimits.jsx');
  assert.match(src, /export function UsagePill\(\{ platform = '' \}\) \{/);
  assert.match(src, /const peak = usageFor\(data, platform\);\n\s*if \(!peak\) return null;/);
  assert.match(src, /const level = LEVEL_CLASS\[peak\.level\];/);
  assert.match(src, /const value = peak\.level === 'none' \? '–' : peak\.level === 'full' \? '다 씀' : `\$\{peak\.used\}%`;/);
  assert.match(src, /className=\{`tb-usage glass chrome\$\{level\}\$\{anchor \? ' open' : ''\}`\} aria-label=\{label\}/);
  assert.match(src, /<svg className="tb-usage-ring" width="20" height="20"/);
});

test('창: 알약 아래 오른쪽 맞춤 320, 머리(사용 한도 · ↻) → 플랫폼별 묶음(읽을 수 없는 플랫폼도 하나씩) → 흐린 안내 한 줄', () => {
  const src = read('src/components/AgentLimits.jsx');
  assert.match(src, /<Menu anchor=\{anchor\} align="right" width=\{320\} className="usage-pop tb-usage-pop"/);
  assert.match(src, /<UsageHead title="사용 한도" busy=\{busy\} onRefresh=\{refreshAgentLimits\} \/>/);
  assert.match(src, /<UsagePlatforms data=\{data\} \/>/);
  assert.match(src, /<p className="usage-foot">\{peak\.mine \? '위 막대 숫자는 기본 플랫폼\(\{name\}\)에서 가장 많이 쓴 한도예요\.' : '위 막대 숫자는 가장 많이 쓴 한도예요\.'\}<\/p>/);
  assert.match(src, /data\.platforms\.map\(\(p\) => \(\n\s*<LimitGroup key=\{p\.id\} id=\{p\.id\} name=\{p\.name\}>/, '플랫폼을 하나로 합치지 않고 하나씩, 머리에 아이콘');
  assert.match(src, /empty=\{p\.limits\.length \? '' : limitStateKey\(p, true\)\}/);
  // 값 받기는 한 곳(useAgentLimits): 보이는 동안만 60초(확인 중이면 15초), 목록 당기기(refreshAgentLimits)가 새로 받은 값도 함께 받음
  assert.match(src, /export function useAgentLimits\(\) \{/);
  assert.match(src, /subs\.add\(keep\);/);
  assert.match(src, /CHECKING_MS : REFRESH_MS/);
});

test('위 막대 조립·모양: 입력창 칸과 종 사이, 종과 같은 높이의 둥근 알약', () => {
  const bar = read('src/components/TopBar.jsx');
  assert.match(bar, /<UsagePill platform=\{defaultAi\} \/>\n\s*<AlertsBell /);
  // 기본 플랫폼을 바꾸면 알약도 따라가요(App 이 prefs.defaultAi 를 넘김)
  assert.match(read('src/App.jsx'), /<TopBar sideW=\{sideColW\} winW=\{winW\} onSearch=\{\(\) => setOverlay\(\{ type: 'search' \}\)\} defaultAi=\{prefs\.defaultAi\}/);
  const css = read('src/shell.css');
  assert.match(css, /\.tb-usage \{ flex: none; height: 46px;[^}]*border-radius: var\(--r-chrome\);[^}]*font-variant-numeric: tabular-nums;/);
  assert.match(css, /\.tb-usage\.warn \{[^}]*background: color-mix\(in srgb, var\(--warn\)/);
  assert.match(css, /\.tb-usage\.danger \.tb-usage-fill \{ stroke: var\(--danger\); \}/);
});
