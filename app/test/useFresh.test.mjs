// 게임 결과 움직임(lib/useFresh.js): 새로 생긴 것은 움직임이 끝날 때까지 새것이고, 이어서 다시 그려져도 풀리지 않아요(PF-11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useFresh } from '../src/lib/useFresh.js';

async function mount(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const seen = [];
  const Probe = ({ keys, on = true }) => { seen.push([...useFresh(keys, on, () => 600)].join()); return null; };
  // DOM 을 그리지 않는 부품이라 빈 컨테이너와 문서 대역만 둬요.
  const doc = { nodeType: 9, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const before = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  const draw = async (props) => { await act(async () => root.render(React.createElement(Probe, props))); return seen.at(-1); };
  const pass = async (ms) => { await act(async () => t.mock.timers.tick(ms)); return seen.at(-1); };
  return { draw, pass, seen };
}

test('처음 그린 것은 움직이지 않고, 새로 생긴 것은 이어서 다시 그려져도 끝날 때까지 새것, 끝나면 저절로 풀림', async (t) => {
  const { draw, pass } = await mount(t);
  assert.equal(await draw({ keys: ['a'] }), '');
  assert.equal(await draw({ keys: ['a', 'b'] }), 'b');
  for (const ms of [4, 5, 240]) { await pass(ms); assert.equal(await draw({ keys: ['a', 'b'] }), 'b', `${ms}ms 뒤 다시 그려도`); }
  await pass(300); // 549ms
  assert.equal(await draw({ keys: ['a', 'b', 'c'] }), 'b,c', '다른 것이 끼어도 앞 것은 그대로');
  assert.equal(await pass(140), 'c', '앞 것은 제 길이가 지나면 풀림(다시 그려 클래스를 뺌)');
  assert.equal(await pass(600), '');
  assert.equal(await draw({ keys: ['a', 'b', 'c'] }), '', '다시 움직이지 않음');
});

test('꺼져 있을 때(움직임 줄이기·지난 카드) 생긴 것은 나중에 켜져도 움직이지 않음', async (t) => {
  const { draw } = await mount(t);
  await draw({ keys: [], on: false });
  assert.equal(await draw({ keys: ['a'], on: false }), '');
  assert.equal(await draw({ keys: ['a'] }), '');
  assert.equal(await draw({ keys: ['a', 'b'] }), 'b');
});

test('주사위·제비뽑기·가위바위보가 이 훅에 제 움직임 길이를 넘김(Mac·폰 같은 파일)', () => {
  const src = readFileSync(new URL('../src/components/GameBodies.jsx', import.meta.url), 'utf8');
  assert.match(src, /const rollMs = \(\) => tokenMs\('--dur-roll', 600\);/);
  assert.match(src, /const popMs = \(\) => tokenMs\('--dur-slow', 320\);/);
  assert.match(src, /map\(rollKey\), live && !reducedMotion\(\), rollMs\)/);
  assert.equal(src.match(/, live && !reducedMotion\(\), popMs\)/g)?.length, 2);
  assert.match(readFileSync(new URL('../../mobile/src/ui/Game.jsx', import.meta.url), 'utf8'), /@app\/components\/GameBodies\.jsx/);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.die\.rolled \{ animation: die-roll var\(--dur-roll\)/);
  assert.match(css, /\.lots-cell\.fresh \{ animation: m-pop var\(--dur-slow\)/);
  assert.match(css, /\.game-row\.flip \{ animation: rps-flip var\(--dur-slow\)/);
});
