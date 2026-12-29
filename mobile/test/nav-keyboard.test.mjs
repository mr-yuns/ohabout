// 키보드가 떠 있는 채 찾기를 닫거나 다른 화면을 열면, 키보드가 내려간다는 알림을 기다리지 않고 입력칸 자리를 바로 맞추는지(S5P-65).
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { registerPlugin } from '@capacitor/core';
import { load, phone, quietRoom } from './support/screen.mjs';

const heard = new Map();
registerPlugin('Keyboard', { web: { addListener: async (name, fn) => { heard.set(name, fn); return { remove: async () => heard.delete(name) }; } } });
const noop = () => {};
const h = React.createElement;

/** 진짜 키보드 따라가기를 켠 화면. fitted(): 앱 아래를 비운 높이 */
async function world(t, Page, props, still = true) {
  const { followKeyboard } = await load('ui/keyboard.js');
  let stop = noop;
  t.after(() => stop());
  const s = await phone(t), root = s.doc.documentElement;
  if (still) root.setAttribute('data-reduced-motion', '');
  let make = s.doc.createElement;
  const on = {}; s.doc.addEventListener = (kind, fn) => { on[kind] = fn; }; // 초점이 옮겨 간 알림(focusin)까지
  const made = make; make = (tag) => { const el = made(tag), focus = el.focus; el.focus = function go() { focus.call(this); on.focusin?.({ target: this }); }; return el; };
  s.doc.createElement = (tag) => (tag === 'select' ? Object.defineProperty(make(tag), 'options', { get() { return this.childNodes; } }) : make(tag));
  await s.open(Page, props);
  let fitted = 0, moves = 0;
  root.style.setProperty = (k, v) => { if (k === '--kb-fit') { fitted = parseInt(v, 10); moves += 1; } };
  Object.assign(s.view, { dispatchEvent: noop, scrollTo: noop });
  stop = followKeyboard();
  await s.settle();
  const kb = (px) => s.run(async () => { heard.get(px ? 'keyboardWillShow' : 'keyboardWillHide')({ keyboardHeight: px }); });
  return { s, kb, fitted: () => fitted, moves: () => moves, draw: (next) => s.open(Page, next), focus: (q) => s.run(() => s.all(q)[0].focus()) };
}

test('채널 안 찾기: 결과를 눌러 닫히는 바로 그때 앱 아래를 비우지 않음. 뒤늦은 알림은 지나가고 다시 올라오면 따라감', async (t) => {
  const { default: RoomMessageSearch } = await load('ui/RoomMessageSearch.jsx');
  const props = { room: quietRoom(), roomId: 7, userId: 1, open: true, onClose: noop, onSelect: noop };
  const w = await world(t, RoomMessageSearch, props);
  await w.focus('input'); await w.kb(336); assert.equal(w.fitted(), 336);
  await w.draw({ ...props, open: false }); assert.equal(w.fitted(), 0, '입력칸이 가운데에 떠 있음');
  const moves = w.moves(); await w.kb(0); assert.equal(w.moves(), moves);
  await w.kb(300); assert.equal(w.fitted(), 300);
});

test('글을 쓰던 화면 위에 다른 화면을 열거나 뒤로 가도 바로. 새 화면이 글 칸에 초점을 주면 그대로', async (t) => {
  const { default: Nav } = await load('ui/Nav.jsx');
  const page = (key) => ({ key }), stack = (...keys) => ({ stack: keys.map(page), onBack: noop, render: (e) => h('div', { className: 'screen' }, h('textarea', { className: `in-${e.key}`, autoFocus: e.key === 'c' || undefined })) });
  const w = await world(t, Nav, stack('a'));
  await w.focus('.in-a'); await w.kb(336); assert.equal(w.fitted(), 336);
  await w.draw(stack('a', 'b')); assert.equal(w.fitted(), 0); await w.kb(0);
  await w.focus('.in-b'); await w.kb(336); await w.draw(stack('a')); assert.equal(w.fitted(), 0, '뒤로'); await w.kb(0);
  await w.focus('.in-a'); await w.kb(336); await w.draw(stack('a', 'c'));
  assert.equal(w.s.doc.activeElement, w.s.all('.in-c')[0]); assert.equal(w.fitted(), 336);
});

test('화면을 열어 먼저 내려가던 입력칸은 뒤늦은 알림이 와도 끊기지 않고 끝까지 내려감', async (t) => {
  const { default: Nav } = await load('ui/Nav.jsx');
  const stack = (...keys) => ({ stack: keys.map((key) => ({ key })), onBack: noop, render: (e) => h('div', { className: 'screen' }, h('div', { className: `composer dock-${e.key}` }, h('textarea', { className: `in-${e.key}` }))) });
  const w = await world(t, Nav, stack('a'), false), dock = () => w.s.all('.dock-a')[0].style;
  await w.focus('.in-a'); await w.kb(336); await new Promise((r) => setTimeout(r, 450)); assert.equal(w.fitted(), 336);
  await w.draw(stack('a', 'b')); assert.equal(w.fitted(), 0); assert.match(dock().transition, /transform/, '움직이지 않고 바로 옮김');
  await w.kb(0); assert.match(dock().transition, /transform/, '내려가던 것이 끊김');
});

test('새 화면이 그린 뒤에 글 칸에 초점을 주면 앞 높이로 돌아감: 키보드는 떠 있는데 iOS 가 높이를 다시 알리지 않아도. 내려간다는 알림이 온 뒤면 그대로 아래', async (t) => {
  const { default: Nav } = await load('ui/Nav.jsx');
  const Late = ({ name, how }) => { const r = React.useRef(null); React.useEffect(() => { const go = () => r.current?.focus(); if (how === 'draw') go(); else requestAnimationFrame(go); }, []); return h('div', { className: 'screen' }, h('textarea', { className: `in-${name}`, ref: r })); };
  const stack = (how, ...keys) => ({ stack: keys.map((key) => ({ key })), onBack: noop, render: (e) => (e.key === 'c' ? h(Late, { name: 'c', how }) : h('div', { className: 'screen' }, h('textarea', { className: `in-${e.key}` }))) });
  for (const how of ['draw', 'frame']) for (const again of [false, true]) await t.test(`${how} ${again}`, async (t) => {
    const w = await world(t, Nav, stack(how, 'a')), fits = [];
    await w.focus('.in-a'); await w.kb(336); await w.draw(stack(how, 'a', 'c')); await new Promise((ok) => { setTimeout(ok, 60); }); await w.s.settle();
    assert.equal(w.s.doc.activeElement, w.s.all('.in-c')[0]); if (again) await w.kb(336); fits.push(w.fitted());
    await w.kb(0); fits.push(w.fitted()); await w.focus('.in-a'); fits.push(w.fitted()); assert.deepEqual(fits, [336, 0, 0]);
  });
});
