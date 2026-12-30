// 화면을 덮은 창(채널 설정의 작은 화면·게임 전체 화면·시트)과 그 아래 화면의 손가락(PA4-01·PA3c-01·PA3c-02), 작업 정보의 동작(PA5-15), 묻는 시트의 단추(DP-91).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
async function withServer(fn) {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
}

// 시험용 요소: closest·contains·matches 만
const el = (name, cls = '', parent = null) => ({
  name, cls, parent,
  closest(sel) { if (sel === '[inert]') return null; if (sel === '.sheet-back') { let b = this; while (b && !b.cls.split(' ').includes('sheet-back')) b = b.parent; return b; } let n = this; while (n && !n.cls.includes('dialog')) n = n.parent; return n; },
  matches(sel) { return sel.split(', ').some((s) => this.cls.split(' ').includes(s.slice(1))); },
  contains(x) { let n = x; while (n && n !== this) n = n.parent; return n === this; },
});

test('밀어서 뒤로: 덮은 창이 있으면 그 창을, 시트·사진 보기는 아무것도, 덮은 것이 없으면 쌓인 화면을 움직임', async () => {
  await withServer(async (server) => {
    const { swipeCover } = await server.ssrLoadModule('/src/ui/Nav.jsx');
    const body = el('body');
    const nav = el('nav', 'nav', body);
    const layer = el('layer', 'layer top', nav);
    const pushed = el('pushed', 'screen pushed dialog', layer);
    const field = el('field', 'field', pushed);
    const omok = el('omok', 'omok-full dialog', body); // createPortal: 쌓임 밖(body)에 그려져도 이벤트는 쌓임으로 올라와요
    const cell = el('cell', 'cell', omok);
    const sheet = el('sheet', 'sheet dialog', body);
    const inSheet = el('x', 'x', sheet);
    const photo = el('photo', 'viewer dark iv dialog', body);
    const toast = el('toast', 'toast', body);
    assert.equal(swipeCover(field, nav), pushed, '채널 설정의 작은 화면: 그 화면만');
    assert.equal(swipeCover(cell, nav), omok, '오목 전체 화면: 그 화면만');
    assert.equal(swipeCover(inSheet, nav), false, '시트 안: 아래 화면을 닫지 않음');
    assert.equal(swipeCover(el('dark', 'sheet-back', layer), nav), false, '화면 층 안에 그린 시트의 어두운 곳');
    assert.equal(swipeCover(photo, nav), false, '사진 보기는 옆으로 밀면 다음 사진');
    assert.equal(swipeCover(toast, nav), false, '쌓임 밖의 다른 것');
    assert.equal(swipeCover(el('msg', 'msg', layer), nav), null, '덮은 것이 없으면 쌓인 화면');
  });
  const nav = read('ui/Nav.jsx');
  // 덮은 창은 화면이 하나뿐이어도(홈 탭 위의 설정 화면 등) 밀어서 닫고, 닫기는 머리의 < 와 같은 길(물음 포함)이에요.
  assert.match(nav, /if \(cover === false \|\| \(!cover && stack\.length < 2\)\) return;/);
  assert.match(nav, /if \(s\.slide\) \{ releaseCover\(s, cancelled\); return; \}/);
  assert.match(nav, /closeModal\(el\);\n\s*after\(\(\) => \{ if \(still\(el\)\) back\(\);/, '묻느라 닫히지 않으면 제자리로');
});

// 화면 없이 훅만 돌려 보는 자리(pull-fail.test.mjs 와 같은 방식). 부품을 그대로 불러 그린 것(요소 나무)과 손가락 처리를 받아 봐요.
async function mount(t, Probe) {
  const { createRoot } = await import('react-dom/client');
  const doc = { nodeType: 9, hidden: false, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const now = { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (fn) => setTimeout(fn, 0) };
  const before = Object.fromEntries(Object.keys(now).map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, now);
  const root = createRoot(container);
  let on = true;
  const done = async () => {
    if (!on) return;
    on = false;
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  };
  t.after(done);
  await act(async () => root.render(React.createElement(Probe)));
  return done;
}

test('밀어서 뒤로(손가락으로): 덮은 창에서 밀면 그 창만 닫히고 아래 화면은 움직이지 않음, 시트에서는 아무 일도 없음', async (t) => {
  await withServer(async (server) => {
    const { default: Nav } = await server.ssrLoadModule('/src/ui/Nav.jsx');
    let closed = [];
    let backs = 0;
    const screen = (name, cls, parent) => Object.assign(el(name, cls, parent), {
      isConnected: true, clientWidth: 400, style: {}, moved: 0,
      classList: { add() {}, remove() {}, contains: (c) => cls.split(' ').includes(c) },
      animate() { this.moved += 1; return { cancel() {}, set onfinish(fn) { fn?.(); } }; },
      querySelector(sel) { return sel === '[data-close]' ? { click: () => closed.push(name) } : null; },
      addEventListener(_type, fn) { this.end = fn; }, removeEventListener() {},
    });
    const body = el('body');
    const nav = el('nav', 'nav', body);
    const under = screen('under', 'layer under', nav);
    const top = screen('top', 'layer top', nav);
    nav.querySelector = (sel) => (sel.endsWith('.top') ? top : sel.endsWith('.under') ? under : null);
    const pushed = screen('pushed', 'screen pushed dialog', top);
    const omok = screen('omok', 'omok-full dialog', body);
    const sheet = screen('sheet', 'sheet dialog', body);
    let stack = [];
    let tree = null;
    const drag = async (target, to = 205) => {
      closed = []; backs = 0; top.end = null; top.style = {};
      const Probe = () => { tree = Nav({ stack, render: () => null, onBack: () => { backs += 1; } }); return null; };
      const done = await mount(t, Probe);
      tree.props.ref.current = nav;
      const at = (x, timeStamp) => ({ target, timeStamp, touches: [{ clientX: x, clientY: 300 }] });
      tree.props.onTouchStart(at(5, 0));
      tree.props.onTouchMove(at(5 + (to - 5) / 2, 100));
      tree.props.onTouchMove(at(to, 300));
      tree.props.onTouchEnd({ target, timeStamp: 310, touches: [] });
      top.end?.({ target: top, propertyName: 'transform' });
      await new Promise((ok) => setTimeout(ok, 20));
      await done();
      return { closed, backs, stackMoved: !!top.style.transform };
    };
    for (stack of [[{ key: 'home' }], [{ key: 'home' }, { key: 'room' }]]) {
      assert.deepEqual(await drag(el('field', 'field', pushed)), { closed: ['pushed'], backs: 0, stackMoved: false }, `채널 설정의 작은 화면(${stack.length})`);
      assert.deepEqual(await drag(el('cell', 'cell', omok)), { closed: ['omok'], backs: 0, stackMoved: false }, `오목 전체 화면(${stack.length})`);
      assert.deepEqual(await drag(el('x', 'x', sheet)), { closed: [], backs: 0, stackMoved: false }, `시트(${stack.length})`);
    }
    assert.ok(pushed.moved > 0, '덮은 창이 손가락을 따라감');
    assert.equal(sheet.moved, 0);
    assert.deepEqual(await drag(el('field', 'field', pushed), 65), { closed: [], backs: 0, stackMoved: false }, '조금만 끌면 제자리');
    assert.deepEqual(await drag(el('msg', 'msg', top)), { closed: [], backs: 1, stackMoved: true }, '덮은 것이 없으면 쌓인 화면이 뒤로');
  });
});

test('밀어서 뒤로: 뒤로 단추에 할 일이 있는 화면(앞 단계·버릴지 묻기)은 끌고 가지 않고 그 단추를 누름(MR-12)', async (t) => {
  await withServer(async (server) => {
    const { default: Nav } = await server.ssrLoadModule('/src/ui/Nav.jsx');
    let pressed = 0;
    let backs = 0;
    const back = { click() { pressed += 1; } };
    let step = back;
    const top = { ...el('top', 'layer top'), clientWidth: 400, style: {}, classList: { add() {}, remove() {} } };
    const nav = { contains: () => true, querySelector: (s) => (s.includes('data-step-back') ? step : s.endsWith('.layer.top') ? top : null) };
    let tree = null;
    const done = await mount(t, () => { tree = Nav({ stack: [{ key: 'a' }, { key: 'b' }], render: () => null, onBack: () => { backs += 1; } }); tree.props.ref.current = nav; return null; });
    const drag = (to) => {
      const send = (type, x, timeStamp) => tree.props[type]({ target: top, timeStamp, touches: type === 'onTouchEnd' ? [] : [{ clientX: x, clientY: 300 }] });
      send('onTouchStart', 5, 0);
      for (const [x, ts] of [[40, 40], [to / 2, 90], [to, 140]]) send('onTouchMove', x, ts);
      assert.equal(top.style.transform, undefined, '화면은 제자리');
      send('onTouchEnd');
    };
    drag(300);
    assert.deepEqual([pressed, backs], [1, 0]);
    drag(44);
    assert.deepEqual([pressed, backs], [1, 0], '조금만 밀면 아무 일도 없음');
    await done();
  });
  const memory = read('ui/BotMemory.jsx');
  assert.match(memory, /<LeaveAsk dirty=\{line !== was\} \/>/, '고친 글이 있으면 떠나기 전에 물음(뒤로 단추·끌기·Android 뒤로 모두 leaveThen 을 거침)');
});

test('사용자 관리(폰): 목록이 바뀐 바로 뒤의 누름은 화면이 받지 않음 — 화면(Page)·묶음(Section)이 막기를 실제로 붙임', async (t) => {
  await withServer(async (server) => {
    const { UsersAdminPage } = await server.ssrLoadModule('/src/ui/OrgAdmin.jsx');
    const { Page } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const { Section } = await server.ssrLoadModule('/src/ui/parts.jsx');
    const on = { 'data-guard': 'on' };
    assert.match(renderToStaticMarkup(React.createElement(Page, { title: 'x', onBack() {}, guard: on })), /<div class="scroll grouped" data-guard="on">/);
    assert.match(renderToStaticMarkup(React.createElement(Section, { guard: on })), /<section class="section" data-guard="on">/);

    let users = [1, 2].map((id) => ({ id, name: `신청 ${id}`, email: `u${id}@corp.test`, domain: 'corp.test', status: 'pending' }));
    let reload = null;
    const room = {
      api: async (_method, path) => (path === '/api/admin/users' ? { users } : path === '/api/admin/settings' ? { settings: { signupApproval: true } } : path.startsWith('/api/admin/audit') ? { entries: [] } : null),
      on: (type, fn) => { if (type === 'notify') reload = fn; }, off() {},
    };
    let page = null;
    const me = { id: 9, isAdmin: true };
    const Probe = () => { page = UsersAdminPage({ room, me, toast() {}, onBack() {}, onProfile() {} }).props.children[0]; return null; }; // 첫 화면(뒤의 것은 안쪽 화면들)
    const done = await mount(t, Probe);
    const press = () => {
      const e = { detail: 1, clientX: 10, clientY: 10, target: {}, currentTarget: { contains: () => true }, stopped: false, preventDefault() {}, stopPropagation() { e.stopped = true; } };
      page.props.guard.onClickCapture(e);
      return e.stopped;
    };
    assert.equal(page.type, Page);
    assert.equal(press(), false, '처음 나타난 목록은 막지 않음');
    users = users.slice(1);
    await act(async () => { reload({ kind: 'pending' }); await new Promise((ok) => setTimeout(ok, 10)); });
    assert.equal(press(), true, '한 사람이 빠진 바로 뒤');
    await done();
  });
});

test('길게 누르기: 줄이 연 전체 화면·시트를 누른 것은 그 줄의 길게 누르기가 아님', async () => {
  await withServer(async (server) => {
    const { fromPortal, useLongPress } = await server.ssrLoadModule('/src/ui/parts.jsx');
    const body = el('body');
    const row = el('row', 'msg', body);
    const text = el('text', 'text', row);
    const board = el('board', 'omok-full dialog', body);
    assert.equal(fromPortal({ currentTarget: row, target: text }), false);
    assert.equal(fromPortal({ currentTarget: row, target: row }), false);
    assert.equal(fromPortal({ currentTarget: row, target: board }), true);
    let press = null;
    let opened = 0;
    let tapped = 0;
    const Probe = () => { press = useLongPress(() => { opened++; }, { ms: 5, onTap: () => { tapped++; } }); return null; };
    renderToStaticMarkup(React.createElement(Probe));
    const touch = (target) => ({ currentTarget: row, target, touches: [{ clientX: 1, clientY: 1 }], preventDefault() {} });
    const wait = () => new Promise((ok) => setTimeout(ok, 25));
    press.onTouchStart(touch(board)); await wait();
    press.onContextMenu(touch(board));
    press.onClick(touch(board));
    assert.deepEqual([opened, tapped], [0, 0], '게임 판을 길게 눌러도 메시지 메뉴가 열리지 않음');
    press.onTouchStart(touch(text)); await wait();
    assert.equal(opened, 1, '글을 길게 누르면 전처럼 열림');
  });
});

test('작업 화면의 정보 시트가 부르는 동작(이름 바꾸기·분기·삭제)이 실제로 있음', async () => {
  await withServer(async (server) => {
    const { useTaskActions } = await server.ssrLoadModule('/src/ui/RowActions.jsx');
    const { taskScreenItems } = await server.ssrLoadModule('/src/ui/rowActions.js');
    let acts = null;
    const Probe = () => { acts = useTaskActions({ remote: { solo: {} }, toast() {}, onOpen() {}, reload() {} }); return null; };
    renderToStaticMarkup(React.createElement(Probe));
    assert.equal(typeof acts.run, 'function');
    assert.ok(taskScreenItems({ key: 'k', ai: 'claude' }).length > 0);
    assert.match(read('ui/HomeAi.jsx'), /onRun=\{\(next, id\) => \{ close\(\); actions\.run\(next, id\); \}\}/);
  });
});

test('닫을지 묻는 시트: 목록뿐 아니라 아래 단추 줄도 숨김', () => {
  assert.match(read('mobile.css'), /\.sheet-items\[hidden\], \.sheet-footer\[hidden\] \{ display: none !important; \}/);
});
