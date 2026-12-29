// 위쪽 줄이 늘고 주는 목록(ui/StillRows.jsx): 아래를 읽던 중에 위에 새 줄이 생겨도 보던 줄이 화면에서 움직이지 않고, 맨 위를 보고 있으면 새 줄이 바로 보여요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { StillRows } = await server.ssrLoadModule('/src/ui/StillRows.jsx');
const h = React.createElement;
globalThis.getComputedStyle ??= () => ({ marginTop: '0px', getPropertyValue: () => '' });

/** 묶음 제목 40 · 줄 68 · 화면 300. 첫 자식(머리)의 여백까지 셈해요.  bar: 목록 위에 떠 있는 머리 줄 높이 */
async function board(t, { bar = 0 } = {}) {
  const m = await mountMini(t, act);
  const make = m.doc.createElement;
  let at = 0;
  const scroll = () => m.container.querySelector('.scroll');
  const flow = () => scroll().querySelectorAll('.head, .name, .line');
  const high = (el) => (el.classList.contains('head') ? 100 : el.classList.contains('name') ? 40 : 68);
  const topOf = (el) => { let y = parseFloat(scroll().querySelector('.head').style.marginTop) || 0; for (const x of flow()) { if (x === el) break; y += high(x); } return y - at; };
  m.doc.createElement = (tag) => {
    const el = make(tag);
    Object.defineProperty(el, 'firstElementChild', { get: () => el.children[0] || null });
    el.getBoundingClientRect = () => {
      if (el.classList.contains('side-parts')) return { top: 0, bottom: bar };
      if (el === scroll()) return { top: 0, bottom: 300 };
      const first = el.classList.contains('line') || el.classList.contains('name') ? el : el.querySelectorAll('.name, .line')[0];
      const last = el.querySelectorAll('.name, .line').at(-1) || first;
      return first ? { top: topOf(first), bottom: topOf(last) + high(last) } : { top: 0, bottom: 0 };
    };
    return el;
  };
  const show = async (unread, recent) => {
    await m.render(h('div', { className: 'screen list-root' }, bar ? h('div', { className: 'side-parts' }) : null, h('div', { className: 'scroll' }, h('div', { className: 'head' }),
      h(StillRows, { sig: `${unread}|${recent}`, line: '.line' }, [['u', unread], ['r', recent]].map(([key, list]) => h('section', { key, className: 'group' }, h('h2', { className: 'name' }, key), h('ul', null, list.map((x) => h('li', { key: x, className: 'row' }, h('button', { className: 'line' }, x))))))))));
    if (Object.getOwnPropertyDescriptor(scroll(), 'scrollTop')?.get) return;
    Object.defineProperty(scroll(), 'scrollTop', { configurable: true, get: () => at, set: (v) => { at = Math.max(0, v); } });
    Object.defineProperty(scroll(), 'clientHeight', { configurable: true, get: () => 300 });
  };
  const line = (name) => scroll().querySelectorAll('.line').find((el) => el.textContent === name);
  return { m, show, scroll, line, y: (name) => topOf(line(name)), to: (v) => { at = v; } };
}
const R = Array.from({ length: 5 }, (_, i) => `최근${i}`);

test('아래를 읽던 중에 새 글이 와도 보던 줄은 그 자리에 있어요', async (t) => {
  const b = await board(t);
  await b.show(['가'], R); b.to(280);
  const was = b.y('최근2');
  await b.show(['새', '가'], R);
  assert.deepEqual([b.y('최근2'), b.scroll().scrollTop], [was, 348]);
  // 보던 묶음의 한 줄이 새 글로 위 묶음에 올라가도 그 앞의 줄은 그대로
  const next = b.y('최근1');
  await b.show(['최근2', '새', '가'], R.filter((x) => x !== '최근2'));
  assert.equal(b.y('최근1'), next);
  await b.m.render(null);
});

test('첫 줄이 떠 있는 머리 줄 뒤로 들어갔으면 아래를 읽던 중이에요', async (t) => {
  const b = await board(t, { bar: 90 });
  await b.show(['가', '나'], R); b.to(110);
  assert.equal(b.y('가'), 30, '머리 줄(90) 뒤');
  const was = b.y('나');
  await b.show(['가', '새', '나'], R);
  assert.equal(b.y('나'), was);
  await b.m.render(null);
});

test('같은 묶음 안에서 보던 줄이 맨 위로 올라가도 그 줄을 따라가지 않아요', async (t) => {
  const b = await board(t);
  await b.show([], R); b.to(280);
  const was = b.y('최근2');
  assert.ok(b.y('최근1') < 0 && b.y('최근1') > -68, '화면에 보이는 첫 줄');
  await b.show([], ['최근1', '최근0', '최근2', '최근3', '최근4']);
  assert.equal(b.y('최근2'), was);
  await b.m.render(null);
});

test('같은 묶음 안에서 보던 첫 줄이 맨 아래로 내려가도 그 줄을 따라가지 않아요', async (t) => {
  const b = await board(t);
  await b.show([], R); b.to(280);
  const was = b.y('최근2');
  await b.show([], ['최근0', '최근2', '최근3', '최근4', '최근1']);
  assert.equal(b.y('최근2'), was);
  await b.m.render(null);
});

test('맨 위를 보고 있으면 스크롤은 그대로이고 새 줄이 바로 보여요', async (t) => {
  const b = await board(t);
  await b.show(['가'], R);
  await b.show(['새', '가'], R);
  assert.deepEqual([b.scroll().scrollTop, b.y('새')], [0, 140]);
  await b.m.render(null);
});
