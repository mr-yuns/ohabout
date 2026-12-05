// 창 머리 더블클릭(사용자 점검: 숨긴 제목 줄의 끌기 영역을 더블클릭해도 최대화가 안 됐음)
// 메인: macOS "제목 막대를 이중 클릭하면" 설정대로 · 화면: 누른 곳이 끌기 영역(app-region: drag)일 때만 알림
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleDoubleClickAction, applyTitleDoubleClick } from '../electron/titleBar.mjs';
import { inDragRegion } from '../src/lib/titleDrag.js';

test('설정 값 → 확대/축소·최소화·아무것도 안 함(없으면 확대/축소)', () => {
  assert.equal(titleDoubleClickAction('Maximize'), 'maximize');
  assert.equal(titleDoubleClickAction('Minimize'), 'minimize');
  assert.equal(titleDoubleClickAction('None'), 'none');
  assert.equal(titleDoubleClickAction(undefined), 'maximize');
  const calls = [];
  const win = { max: false, isDestroyed: () => false, isFullScreen: () => false, isMaximized() { return this.max; }, maximize() { this.max = true; calls.push('max'); }, unmaximize() { this.max = false; calls.push('unmax'); }, minimize() { calls.push('min'); } };
  applyTitleDoubleClick(win, '');
  applyTitleDoubleClick(win, 'Maximize');
  applyTitleDoubleClick(win, 'Minimize');
  applyTitleDoubleClick(win, 'None');
  assert.deepEqual(calls, ['max', 'unmax', 'min']);
  assert.equal(applyTitleDoubleClick({ ...win, isFullScreen: () => true }, ''), 'none', '전체 화면에서는 그대로');
});

test('끌기 영역 판단: 가장 가까운 조상의 drag/no-drag 를 따름', () => {
  const node = (region, parent = null) => ({ nodeType: 1, region, parentElement: parent });
  const style = (n) => ({ getPropertyValue: (k) => (k === 'app-region' ? n.region : '') });
  const bar = node('drag');
  const empty = node('', bar);
  const button = node('no-drag', bar);
  const icon = node('', button);
  assert.equal(inDragRegion(empty, style), true, '탭 줄의 빈 곳');
  assert.equal(inDragRegion(icon, style), false, '탭·단추 위');
  assert.equal(inDragRegion(node('', node('')), style), false, '끌기 영역 밖');
});
