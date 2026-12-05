// 끌 수 있는 목록 줄·탭의 마우스 커서: 올렸을 때는 보통 화살표(Claude 앱과 같음), 꾹 눌러 끌기 시작할 때만 손(grabbing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const home = read('home.css');

test('끌 수 있는 목록 줄·탭은 올렸을 때 화살표이고 끄는 동안만 손이다', () => {
  assert.match(home, /:is\(\.room-row, \.solo-row, \[data-drag-source\]\) \{ cursor: default; \}/);
  assert.match(home, /\.session-dragging, \.session-dragging \* \{[^}]*cursor: grabbing !important;/);
  assert.doesNotMatch(home, /\[data-drag-source\][^{]*\{[^}]*cursor: grab;/);
  // 고르기 모드(체크 상자)는 그대로 손가락, 고를 수 없는 줄은 금지 표시
  assert.match(home, /\.solo-row\.picking \{ cursor: pointer; \}/);
  assert.match(home, /\.solo-row\.pick-no \{[^}]*cursor: not-allowed;/);
});

test('목록 줄·탭과 같은 규칙: 단계 손잡이·경주 창 머리도 올렸을 때 손이 아니다', () => {
  const all = ['styles.css', 'home.css', 'flow.css', 'components/marble.css'].map(read).join('\n');
  // 올렸을 때 grab 을 쓰는 곳은 사진 자르기 틀(사진을 끌어 옮기는 칸)뿐입니다.
  const grabs = [...all.matchAll(/([^{}]+)\{[^}]*cursor: grab;/g)].map((m) => m[1].trim());
  assert.deepEqual(grabs, ['.crop-frame']);
  assert.match(all, /\.stage-grip:active \{ cursor: grabbing; \}/);
  assert.match(all, /\.marble-win-head:active \{ cursor: grabbing; \}/);
});
