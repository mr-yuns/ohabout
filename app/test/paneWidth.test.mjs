// 대화 오른쪽 칸(보조 에이전트·파일·작업 정보)의 너비: 기억한 값, 끌 때 지키는 범위, 세 칸 모두 경계를 끌 수 있는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PANE_W, fitPaneWidth, readPaneWidth, writePaneWidth } from '../src/lib/paneWidth.js';
import { SOLO_MIN } from '../src/lib/sessionInfo.js';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('너비를 이 Mac 에 기억하고, 없거나 범위를 벗어난 값은 처음 크기', () => {
  const kept = new Map(), storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  assert.equal(readPaneWidth(storage, 'detail'), PANE_W.detail.def);
  writePaneWidth(storage, 'detail', 612.4);
  assert.deepEqual([readPaneWidth(storage, 'detail'), readPaneWidth(storage, 'info')], [612, PANE_W.info.def], '칸 종류마다 따로');
  for (const bad of ['5000', '10', 'x']) { kept.set('solo.paneWidth.detail', bad); assert.equal(readPaneWidth(storage, 'detail'), PANE_W.detail.def, bad); }
  assert.equal(readPaneWidth({ getItem() { throw new Error('막힘'); } }, 'info'), PANE_W.info.def);
});

test('끌 때: 최소와 최대 사이, 나란히 놓이면 대화가 360 아래로 좁아지지 않고, 겹쳐 뜨면 뒤가 조금 보여요', () => {
  assert.equal(fitPaneWidth('detail', 100, 1400), PANE_W.detail.min);
  assert.equal(fitPaneWidth('detail', 5000, 3000), PANE_W.detail.max);
  assert.equal(fitPaneWidth('detail', 5000, 1000), 1000 - SOLO_MIN);
  assert.equal(fitPaneWidth('detail', 5000, 700, 'overlay'), 644);
  assert.equal(fitPaneWidth('info', 420, 1000), 420);
});

test('보조 에이전트·파일·작업 정보 칸 모두 경계를 끌어 너비를 바꿔요', () => {
  for (const [file, kind] of [['AgentPane', 'detail'], ['FilePane', 'detail'], ['SessionInfo', 'info']]) {
    const code = src(`components/${file}.jsx`);
    assert.match(code, new RegExp(`usePaneWidth\\('${kind}', box, mode, `), file);
    assert.match(code, /<Leave boxRef=\{box\}[^\n]* style=\{pane\.style\}[^\n]*>\n\s+\{pane\.handle\}/, file);
  }
  assert.match(src('home.css'), /\.sinfo \{ position: relative; width: var\(--pane-w, 300px\);/);
  assert.match(src('home.css'), /\.side-panel\.info-cover \.sinfo > \.split-handle \{ display: none; \}/, '창 전체를 덮은 칸에는 경계가 없음');
});

test('경계를 누르기만 하면 기억한 너비가 그대로이고, 두 번 누르면 창에 맞춘 값이 아니라 처음 크기를 기억해요', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const handle = read('src/ui.jsx').split('export function SplitHandle')[1].split('\nexport ')[0];
  assert.match(handle, /let last = null;/);
  assert.match(handle, /if \(last !== null\) onCommit\(last\);/);
  assert.match(read('src/components/PaneHandle.jsx'), /onReset=\{\(\) => \{ resize\(spec\.def\); commit\(spec\.def\); \}\}/);
  assert.match(read('src/styles.css'), /\n\.split-handle \{[^}]*-webkit-app-region: no-drag;/, '머리 줄 높이에서 창이 끌리지 않음');
});
