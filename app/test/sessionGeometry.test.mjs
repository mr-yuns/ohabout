import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjacentPane, deskGeometry, GAP } from '../src/lib/sessionGeometry.js';
import { branch } from '../src/lib/sessionTree.js';

const layout = branch('columns', 0.55, 'a', branch('rows', 0.5, 'b', 'c'));
test('세 번째 칸은 그 부모 안에서만 나뉘며 포커스는 맞닿은 칸으로 이동한다', () => {
  const geometry = deskGeometry({ layout }, 1206, 806);
  const [a,b,c] = geometry.panes;
  // 2026-11: 칸 사이 6px 틈 → 1px 선(GAP), 칸 크기는 정수 px(나눔선이 흐려지지 않게)
  assert.equal(GAP, 1);
  assert.equal(a.width, Math.round((1206 - GAP) * 0.55));
  assert.equal(b.x, a.width + GAP);
  assert.equal(c.x, b.x);
  assert.equal(c.y, b.height + GAP);
  assert.equal(c.height + c.y, 806);
  assert.deepEqual(geometry.panes.map(r=>r.path), ['0','10','11']);
  assert.equal(adjacentPane(geometry.panes, 1, 'down'), 2);
  assert.equal(adjacentPane(geometry.panes, 2, 'left'), 0);
  assert.equal(adjacentPane(geometry.panes, 1, 'up'), 1);
  assert.equal(adjacentPane(geometry.panes, 0, 'right'), 1);
});
test('좁은 화면은 칸을 숨기지 않고 세로로 배열하고, 칸이 많으면 스크롤할 높이를 확보한다', () => {
  const { panes, height, width, dividers } = deskGeometry({layout}, 410, 500);
  assert.ok(height > 500);
  assert.equal(width, 410);
  for (const [i,p] of panes.entries()) {
    assert.equal(p.x, 0);
    assert.equal(p.width, 410);
    if (i) assert.equal(p.y, panes[i-1].y + panes[i-1].height + GAP); // 2026-11: 6px 틈 → 1px 선
  }
  for (const d of dividers) {
    assert.equal(d.direction, 'rows');
    assert.ok(d.minRatio <= d.ratio && d.ratio <= d.maxRatio);
  }
});
