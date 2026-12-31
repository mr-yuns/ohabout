// 창 머리 더블클릭(사용자 점검: 숨긴 제목 줄의 끌기 영역을 더블클릭해도 최대화가 안 됐음)
// 메인: macOS "제목 막대를 이중 클릭하면" 설정대로 · 화면: 누른 곳이 끌기 영역(app-region: drag)일 때만 알림
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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

// 끌기 영역은 화면에 보이는 위아래와 상관없이 나중에 그린 것이 이겨요. 위에 덮은 층이 no-drag 가 아니면, 아래 화면의 끌기 자리에 겹친 단추는 눌러도 창만 끌려요
// (설정의 [모두 허용]이 뒤에 열린 에이전트 작업의 머리글에 겹쳐 눌리지 않던 것, 2026-12-31).
test('앱 화면을 덮는 층은 모두 창 끌기를 막는다(그 안에서 끄는 자리만 따로 엶)', () => {
  const root = new URL('../src/', import.meta.url);
  const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.css'));
  const css = files.map((f) => readFileSync(new URL(f, root), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sels: sel.split(/,(?![^(]*\))/).map((x) => x.trim().split(/\) > /).at(-1)), body }));
  const noDrag = new Set(rules.filter((r) => /-webkit-app-region: no-drag/.test(r.body)).flatMap((r) => r.sels));
  // 누를 것이 없는 층: 끄는 중인 것·나가는 화면의 잔상·글자 크기 표시·미리 그리는 자리·풍선 도움말, 멈춘 화면(창을 옮길 수 있게 drag)
  const still = new Set(['.session-drag-ghost', '.tip', '.chat-font-status', '.ghost-page', '.draw-ahead', '.app-crash']);
  const layers = rules.filter((r) => /position: fixed/.test(r.body) && !/pointer-events: none/.test(r.body)).flatMap((r) => r.sels).filter((x) => !still.has(x));
  assert.ok(layers.includes('.page') && layers.includes('.overlay') && layers.includes('.menu'), layers.join(' '));
  assert.deepEqual(layers.filter((x) => !noDrag.has(x)), []);
  // 본문 위에 뜨는 목록과 책상을 덮는 화면은 뒤 본문의 끌기 자리를 꺼요
  for (const back of ['.app > .sidebar[data-float]:not(.ghost) ~ :is(main, .chat-desk, .home-workarea) *', '.chat-desk-cover ~ .desk-content *']) assert.ok(css.includes(`${back} { -webkit-app-region: none !important; }`), back);
  // 앱 위에 여는 계정 화면은 화면 전체가 끌기 자리(drag)이고 카드만 no-drag 라, 덮는 층의 no-drag 가 그것을 이기면 안 돼요
  assert.ok(!noDrag.has('.au-over'));
  assert.match(readFileSync(new URL('components/Auth.jsx', root), 'utf8'), /auth au-shell drag/);
  // 처음 설정·설정 화면은 맨 위 띠로 창을 옮겨요
  for (const top of ['.ob::before', '.page.settings::before']) assert.ok(rules.some((r) => r.sels.includes(top) && /-webkit-app-region: drag/.test(r.body)), top);
  assert.ok(noDrag.has('.ob-sheet') && !rules.some((r) => r.sels.includes('.ob::after') && /app-region/.test(r.body)), '낮은 창에서 띠와 겹쳐도 닫기 단추가 눌려요');
});
