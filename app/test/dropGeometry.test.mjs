// 끌어 놓기의 칸 계산 = 화면에 그린 칸(MSP-11): 칸마다 최소 너비(본문 + 열어 둔 옆 칸)를 준 책상에서 가리킨 칸에 놓여야 해요.
// 예전에는 끌 때만 최소 너비 없이(250) 계산해, 세 칸이면 둘째 칸을 가리켜도 첫 칸에 놓이고 미리 보기도 다른 곳에 그려졌어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useSessionDrag } from '../src/lib/useSessionDrag.js';
import { chatDesk, chatDropPreview, chatDropZone, chatGeometry, chatLeaves, chatMinsOf, chatPaneOf, initialChatDesk } from '../src/lib/chatDesk.js';
import { deskGeometry } from '../src/lib/sessionGeometry.js';
import { sessionDesk } from '../src/lib/sessionDesk.js';
import { chatPaneMin } from '../src/lib/layout.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const row = (n) => { let s = initialChatDesk(); for (let i = 1; i <= n; i++) s = i === 1 ? chatDesk(s, { type: 'open', room: 1 }) : chatDesk(s, { type: 'drop', room: i, target: { pane: i - 2, zone: 'right' } }); return s; };

// 끌기 훅을 진짜로 돌려요: 책상 자리(왼쪽 위 0,0)와 탭 하나만 흉내 낸 문서 대역.
async function dragRig(props, width, height, body) {
  const noop = () => {};
  const box = { left: 0, top: 0, right: width, bottom: height, width, height };
  const el = (extra = {}) => ({ style: {}, dataset: {}, classList: { add: noop, remove: noop, contains: () => false }, append: noop, remove: noop, setAttribute: noop, offsetWidth: 80, offsetHeight: 30, ...extra });
  const on = {};
  const listen = (type, fn) => { (on[type] ||= []).push(fn); };
  const unlisten = (type, fn) => { on[type] = (on[type] || []).filter((f) => f !== fn); };
  const canvas = el();
  let shown = null;
  canvas.append = (node) => { shown = node; };
  const content = el({ clientWidth: width, clientHeight: height, scrollLeft: 0, scrollTop: 0, scrollBy: noop, getBoundingClientRect: () => box, querySelectorAll: () => [], querySelector: () => canvas });
  const root = el({ addEventListener: listen, removeEventListener: unlisten, contains: () => true, querySelector: () => content, hasPointerCapture: () => false, setPointerCapture: noop, releasePointerCapture: noop });
  const doc = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop, querySelectorAll: () => [], createElement: () => el(), body: el() };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener: listen, removeEventListener: unlisten, innerWidth: width, innerHeight: height };
  doc.defaultView = view;
  const frames = [];
  const before = {};
  const put = { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (f) => frames.push(f), cancelAnimationFrame: noop };
  for (const [k, v] of Object.entries(put)) { before[k] = globalThis[k]; globalThis[k] = v; }
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener: noop, removeEventListener: noop };
  const react = createRoot(container);
  const Probe = () => { useSessionDrag({ rootRef: { current: root }, ...props }); return null; };
  await act(async () => react.render(React.createElement(Probe)));
  const fire = (type, e) => [...(on[type] || [])].forEach((f) => f({ pointerId: 1, isPrimary: true, button: 0, preventDefault: noop, stopImmediatePropagation: noop, ...e }));
  // id 를 (x, y) 에 놓아요. 돌려주는 값: 끄는 동안 그린 미리 보기 상자.
  const drop = (id, x, y) => {
    const source = el({ dataset: { dragSource: 'tab', dragId: String(id), dragLabel: 'x' }, closest: () => null });
    source.closest = (s) => (s === '[data-drag-source]' ? source : null);
    fire('pointerdown', { target: source, clientX: 1, clientY: 1 });
    fire('pointermove', { clientX: x, clientY: y });
    frames.splice(0).forEach((f) => f());
    const px = (v) => Number.parseFloat(v);
    const drawn = shown?.dataset.zone ? { x: px(shown.style.left), y: px(shown.style.top), width: px(shown.style.width), height: px(shown.style.height) } : null;
    fire('pointerup', { clientX: x, clientY: y });
    return drawn;
  };
  try { body(drop); } finally {
    await act(async () => react.unmount());
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  }
}
const rectOf = ({ x, y, width, height }) => ({ x, y, width, height });

test('채팅 칸: 그린 칸 어디를 가리켜도 그 칸에 놓이고, 미리 보기 = 놓은 뒤 그 대화가 놓일 칸', async () => {
  const state = row(3); // [1 | 2 | 3], 셋째에 포커스
  // 2번 대화는 옆 칸(정보)을 열어 둠
  const minsOf = (s) => chatMinsOf(s, (st, pid) => chatPaneMin({ side: st.panes[pid].active === 2 }), chatPaneMin());
  for (const width of [1128, 1400, 1800]) {
    const drawn = chatGeometry(state, width, 700, minsOf(state)).panes;
    const drops = [];
    await dragRig({
      desk: { ...state, visible: true, zoomedId: null }, geometry: chatGeometry, mins: minsOf, zoneOf: chatDropZone, anyTabBar: true,
      preview: (desk, id, type, target, w, h, mins) => chatDropPreview(desk, Number(id), target, w, h, mins),
      onDrop: (id, source, target) => drops.push(target), onReorder: () => {},
    }, width, 700, (drop) => drawn.forEach((pane, i) => {
      for (const f of [0.02, 0.3, 0.5, 0.7, 0.98]) {
        const x = pane.x + pane.width * f;
        if (x >= width) continue; // 캔버스가 넓어 굴려야 보이는 자리
        const moved = i === 2 ? 1 : 3;
        const shown = drop(moved, x, 350);
        const target = drops.pop();
        assert.equal(target?.pane, i, `너비 ${width}: x=${Math.round(x)} 는 ${i}번 칸`);
        const next = chatDesk(state, { type: 'drop', room: moved, target });
        assert.deepEqual(shown, rectOf(chatGeometry(next, width, 700, minsOf(next)).panes[chatLeaves(next).indexOf(chatPaneOf(next, moved))]));
      }
    }));
  }
});

test('에이전트 칸: 책상이 적어 둔 최소 너비(geometryOpts)로 같은 칸에 놓임', async () => {
  let state = { tabs: [], panes: [null], activePane: 0, direction: 'columns', ratio: 0.5 };
  for (const [i, id] of ['a', 'b', 'c'].entries()) {
    state = sessionDesk(state, { type: 'open', tab: { id, kind: 'chat' }, pane: i });
    if (i < 2) state = sessionDesk(state, { type: 'split', direction: 'columns' });
  }
  assert.deepEqual(state.panes, ['a', 'b', 'c']);
  const minsOf = (s) => ({ minWidths: s.panes.map((id) => (id === 'b' ? 660 : id ? 360 : 0)), baseWidths: s.panes.map((id) => (id ? 360 : 0)), prefer: s.activePane });
  const drawn = deskGeometry(state, 1100, 700, minsOf(state)).panes;
  assert.notDeepEqual(drawn, deskGeometry(state, 1100, 700).panes); // 최소 너비가 없으면 다른 칸
  const drops = [];
  await dragRig({ desk: { ...state, visible: true, zoomedId: null }, mins: minsOf, onDrop: (id, source, target) => drops.push(target), onReorder: () => {} }, 1100, 700, (drop) => drawn.forEach((pane, i) => {
    for (const f of [0.02, 0.5, 0.98]) {
      const x = pane.x + pane.width * f;
      if (x >= 1100) continue;
      const id = i === 2 ? 'a' : 'c';
      const shown = drop(id, x, 350);
      const target = drops.pop();
      if (id === 'c' && i === 1 && f === 0.98) { assert.deepEqual([shown, target], [null, undefined]); continue; } // c 는 이미 b 의 오른쪽: 바뀌는 것이 없는 자리
      assert.equal(target?.pane, i, `x=${Math.round(x)} 는 ${i}번 칸`);
      const next = sessionDesk(state, { type: 'drop', id, source: 'tab', target });
      assert.deepEqual(shown, rectOf(deskGeometry(next, 1100, 700, minsOf(next)).panes[next.panes.indexOf(id)]));
    }
  }));
});

test('더 놓을 자리가 없으면 가장자리에 놓아도 나누지 않고 그 칸의 가운데로(칸이 화면 밖으로 밀리지 않게, MSP-05)', async () => {
  const minsOf = (s) => chatMinsOf(s, () => chatPaneMin(), chatPaneMin());
  const zones = async (state, room, points, width, height, most = null) => {
    const drops = [];
    await dragRig({
      desk: { ...state, visible: true, zoomedId: null, mostOf: { current: () => most } }, geometry: chatGeometry, mins: minsOf, zoneOf: chatDropZone, anyTabBar: true,
      preview: (desk, id, type, target, w, h, mins) => chatDropPreview(desk, Number(id), target, w, h, mins, most),
      onDrop: (id, source, target) => drops.push(target), onReorder: () => {},
    }, width, height, (drop) => points.forEach(([x, y]) => drop(room, x, y)));
    return drops.map((d) => d.zone);
  };
  // 1280 창(책상 958): 두 칸이 이미 꽉 참. 새 대화(9)를 가장자리에 놓으면 그 칸의 탭, 위아래는 자리가 있어 나눔
  assert.deepEqual(await zones(row(2), 9, [[8, 350], [950, 350], [240, 20], [240, 690]], 958, 700), ['join', 'join', 'top', 'bottom']);
  // 옮기기(칸 수가 늘지 않음)는 예전 그대로: 하나뿐인 탭을 다른 칸 옆으로
  assert.deepEqual(await zones(row(2), 2, [[8, 350]], 958, 700), ['left']);
  // 넓은 창이면 나눔, 낮은 책상은 위아래로 더 못 나눔
  assert.deepEqual(await zones(row(2), 9, [[8, 350]], 1200, 700), ['left']);
  assert.deepEqual(await zones(row(1), 9, [[300, 10], [300, 480]], 700, 500), ['join', 'join']);
  // 창을 넓히거나 목록을 접으면 들어갈 때(most: 책상이 가질 수 있는 가장 큰 크기)는 나눔. 좁아서(540 미만) 위아래로만 놓던 책상도 좌우 자리를 냄
  assert.deepEqual(await zones(row(1), 9, [[8, 350]], 640, 700), ['join']);
  assert.deepEqual(await zones(row(1), 9, [[8, 350]], 640, 700, { width: 876, height: 700 }), ['left']);
  assert.deepEqual(await zones(row(1), 9, [[8, 350], [470, 350]], 480, 700, { width: 876, height: 700 }), ['left', 'right']);
  assert.deepEqual(await zones(row(1), 9, [[300, 10]], 700, 500, { width: 700, height: 545 }), ['top']);
  // 그때의 미리 보기는 넓어진 뒤(두 칸 741)의 자리를 지금 책상 안에 비율대로 보임
  const place = (zone, x = 0) => chatDropPreview(row(1), 9, { pane: x, zone }, 640, 700, minsOf, { width: 876, height: 700 });
  assert.deepEqual(rectOf(place('right')), { x: 320, y: 0, width: 320, height: 700 });
  assert.deepEqual(rectOf(place('left')), { x: 0, y: 0, width: 320, height: 700 });
});

test('놓아도 아무 일 없는 자리에는 미리 보기가 뜨지 않고 놓기도 없음(두 책상)', async () => {
  const run = async (props, points, id) => {
    const drops = [];
    const shown = [];
    await dragRig({ ...props, onDrop: (x, source, target) => drops.push(target.zone), onReorder: () => {} }, 1000, 700, (drop) => points.forEach(([x, y]) => shown.push(!!drop(id, x, y))));
    return { shown, drops };
  };
  // 에이전트 [a | b / c]: a 를 제 칸 가운데·가장자리에(짝이 없음)
  let agent = sessionDesk({ tabs: [], panes: [null], activePane: 0, direction: 'columns', ratio: 0.5 }, { type: 'open', tab: { id: 'a', kind: 'chat' } });
  const alone = await run({ desk: { ...agent, visible: true, zoomedId: null } }, [[500, 350], [8, 350], [500, 8]], 'a');
  assert.deepEqual(alone, { shown: [false, false, false], drops: [] });
  agent = sessionDesk(sessionDesk(agent, { type: 'split', direction: 'columns' }), { type: 'open', tab: { id: 'b', kind: 'chat' }, pane: 1 });
  // 두 칸 [a | b]: a 를 제 칸 왼쪽에 놓으면 지금 그대로, 위에 놓으면 위아래로 바뀜
  assert.deepEqual(await run({ desk: { ...agent, visible: true, zoomedId: null } }, [[250, 350], [8, 350], [250, 8]], 'a'), { shown: [false, false, true], drops: ['top'] });
  const chat = { geometry: chatGeometry, zoneOf: chatDropZone, anyTabBar: true, preview: (desk, id, type, target, w, h, mins) => chatDropPreview(desk, Number(id), target, w, h, mins), desk: { ...row(2), visible: true, zoomedId: null } };
  assert.deepEqual(await run(chat, [[250, 350], [8, 350], [250, 8]], 1), { shown: [false, false, true], drops: ['top'] });
});

test('끌 때의 테두리: 칸과 같은 둥글기로 칸 안쪽에, 자리 글은 따라다니는 이름표와 반대쪽 반에', () => {
  const css = src('src/home.css');
  assert.match(css, /\.chat-desk \.session-drop-preview::before \{ inset: 0 var\(--gap-card, 8px\) var\(--gap-card, 8px\) 0; border-radius: var\(--r-panel\); \}/);
  assert.match(css, /\.session-drop-preview::before \{[^}]*inset: 4px;[^}]*border-radius: var\(--r-in\);/);
  assert.match(css, /\.session-drop-preview\[data-label-at\] \{ grid-template-rows: minmax\(0, 1fr\) minmax\(0, 1fr\); \}/);
  assert.match(css, /\.session-drop-preview\[data-label-at="bottom"\]::after \{ grid-row: 2; \}/);
  assert.match(src('src/lib/useSessionDrag.js'), /dataset\.labelAt = y > drag\.rect\.height \/ 2 \? 'top' : 'bottom'/);
});

test('화면 연결: 그리는 칸·끌기·단축키가 같은 최소 너비 함수를 씀', () => {
  const app = src('src/App.jsx');
  const desk = src('src/components/ChatDesk.jsx');
  assert.match(app, /const chatMinsFor = \(state\) => chatMinsOf\(state, /);
  assert.match(app, /const chatMins = chatMinsFor\(chatDesk\);/);
  assert.match(app, /minsOf=\{chatMinsFor\}/);
  assert.match(desk, /geometry: chatGeometry, mins: minsOf, preview: dropPreview,/);
  const session = src('src/components/SessionDesk.jsx');
  assert.match(session, /if \(desk\.geometryOpts\) desk\.geometryOpts\.current = minsOf;/);
  assert.match(src('src/components/TerminalWorkspace.jsx'), /geometryOpts\.current\?\.\(state\)/);
  assert.match(src('src/components/Home.jsx'), /mins: \(state\) => desk\.geometryOpts\?\.current\?\.\(state\)/);
});
