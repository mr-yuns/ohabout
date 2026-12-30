// 화면 층과 그 위에 뜨는 것(ui/Nav.jsx LayerShown): 알림을 눌러 다른 탭이 열리면 앞 화면의 시트는 비키고, 층은 탭을 바꿔도 옮겨 심지 않아요(스크롤 자리를 잃지 않게).
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { useState } from 'react';
import { load, phone } from './support/screen.mjs';

const { default: Nav } = await load('ui/Nav.jsx');
const { Sheet } = await load('ui/parts.jsx');
const e = (key) => ({ key, kind: 'room', params: {} });
const [HOME, A, B] = [{ key: 'home', kind: 'home', params: {} }, e('room:1'), e('room:2')];

async function world(t, props = {}) {
  const s = await phone(t);
  const closed = [];
  let nav;
  function Page() {
    const [at, set] = useState({ stack: [HOME, A], parked: [] });
    nav = set;
    return React.createElement(Nav, { ...at, onBack() {}, render: (x) => React.createElement('div', { className: `page ${x.key}` },
      x.key === 'room:1' ? React.createElement(Sheet, { open: true, title: '메뉴', onClose: () => closed.push(1), ...props }, '내용') : null) });
  }
  await s.open(Page, {});
  const settle = async () => { for (let i = 0; i < 4; i += 1) await s.settle(); };
  await settle();
  const sheet = () => s.all('.sheet-back')[0];
  return {
    s, closed, sheet,
    go: async (stack, parked = []) => { await s.run(() => nav({ stack, parked })); await settle(); },
    hidden: () => [sheet().getAttribute('class').includes('covered'), sheet().hasAttribute('inert')],
    order: () => s.all('.page').map((x) => x.getAttribute('class').split(' ')[1]),
  };
}

test('다른 탭의 화면이 열리면 앞 화면의 시트는 숨고 닫혀요', async (t) => {
  const v = await world(t);
  assert.deepEqual([v.hidden(), v.closed.length], [[false, false], 0]);
  await v.go([HOME, B], [A]);
  assert.deepEqual([v.hidden(), v.closed.length], [[true, true], 1]);
});

test('쓰던 글이 있는 시트와 화면을 채운 시트는 숨겨만 두었다가, 돌아오면 그대로 보여요', async (t) => {
  const v = await world(t, { dirty: true, full: true });
  await v.go([HOME, B], [A]);
  assert.deepEqual([v.hidden(), v.closed.length], [[true, true], 0]);
  await v.go([HOME, A], [B]);
  assert.deepEqual([v.hidden(), v.closed.length], [[false, false], 0]);
});

test('탭을 오가도 층의 차례는 처음 생긴 그대로', async (t) => {
  const v = await world(t);
  await v.go([HOME, B], [A]);
  assert.deepEqual(v.order(), ['home', 'room:1', 'room:2']);
  await v.go([HOME, A], [B]);
  assert.deepEqual(v.order(), ['home', 'room:1', 'room:2']);
});

test('덮여도 남는 시트(stay)는 그 화면 층 안에 그려져, 위 화면이 열려도 닫히지 않고 돌아오면 그대로예요', async (t) => {
  const v = await world(t, { stay: true });
  const at = v.sheet();
  const inLayer = () => at.parentNode.getAttribute('class').split(' ').slice(0, 2).join(' ');
  assert.equal(inLayer(), 'layer top');
  await v.go([HOME, A, B]);
  assert.deepEqual([v.hidden(), v.closed.length, inLayer(), at.getAttribute('class').includes('stay')], [[true, true], 0, 'layer under', true]);
  await v.go([HOME, A]);
  assert.deepEqual([v.hidden(), v.closed.length, v.sheet() === at], [[false, false], 0, true], '같은 시트라 보던 자리도 그대로');
});
