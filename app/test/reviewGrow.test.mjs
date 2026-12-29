// 바뀐 파일이 많은 변경 검토(PF-05): 앞쪽 파일부터 장면마다 나눠 그리고(lib/useGrow.js), 입력칸 칩 폭은 그릴 때마다가 아니라 도구 줄이 바뀔 때만 재요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { GROW_FIRST, GROW_STEP, growSplit, useGrow } from '../src/lib/useGrow.js';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('묶음마다 그릴 줄 수: 앞 폴더부터 채우고 모자라면 뒤 폴더는 다음 장면에', () => {
  assert.deepEqual(growSplit([20, 0, 50], 30), [20, 0, 10]);
  assert.deepEqual(growSplit([20, 0, 50], 90), [20, 0, 50]);
  assert.deepEqual(growSplit([], 30), []);
});

test('파일 200개: 처음 몇 줄만 그리고 장면마다 늘려 모두 그림, 다른 범위로 바꾸면 처음부터, 적으면 장면을 부르지 않음', async (t) => {
  const seen = [];
  const Probe = ({ total, id }) => { seen.push(Math.min(useGrow(total, id), total)); return null; };
  const doc = { nodeType: 9, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  let frames = new Map(), seq = 0;
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const before = keys.map((k) => [k, globalThis[k]]);
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (fn) => { frames.set(++seq, fn); return seq; }, cancelAnimationFrame: (n) => frames.delete(n) });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of before) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  const draw = async (props) => { await act(async () => root.render(React.createElement(Probe, props))); return seen.at(-1); };
  const run = async () => { const out = []; while (frames.size) { const now = frames; frames = new Map(); await act(async () => { for (const fn of now.values()) fn(); }); out.push(seen.at(-1)); } return out; };
  assert.equal(await draw({ total: 0, id: 'a' }), 0); // 아직 읽는 중
  assert.equal(frames.size, 0);
  assert.equal(await draw({ total: 200, id: 'a' }), GROW_FIRST);
  const steps = await run();
  assert.equal(steps.at(-1), 200);
  steps.reduce((a, b) => { assert.ok(b - a <= GROW_STEP && b > a, steps.join()); return b; }, GROW_FIRST);
  assert.equal(await draw({ total: 210, id: 'a' }), 210, '다시 읽어 조금 늘어도 줄이지 않음');
  assert.equal(await draw({ total: 200, id: 'b' }), GROW_FIRST);
  await run();
  assert.equal(await draw({ total: 5, id: 'c' }), 5);
  assert.equal(frames.size, 0);
});

test('변경 검토는 파일 줄을 나눠 그리고, 합계·남은 개수 글은 모두 센 값 그대로', () => {
  const src = read('components/ReviewPane.jsx');
  assert.match(src, /const drawn = growSplit\(groups\.map\(\(g\) => g\.res\?\.files\?\.length \|\| 0\), useGrow\(files\.length, `\$\{scope\}:\$\{folder\}:\$\{base\}`\)\);/);
  assert.match(src, /g\.res\.files\.slice\(0, drawn\[gi\]\)\.map\(/);
  // 칸 폭만 바뀔 때는 목록을 통째로 기억한 것을 쓰고, 목록이 쓰는 값이 바뀌면 다시 만들어요
  assert.match(src, /const fileList = useMemo\(\(\) => groups\.map\([\s\S]{0,1600}\), \[data, drawn\.join\(\), scope, multi, open, diffs, seen, comments, drafts, api\.folder, scopeKey, t\]\);/);
  assert.match(src, /const total = \{ n: files\.length \+ gitGroups\.reduce\(/);
});

test('칩 폭: 그릴 때마다 재지 않고, 도구 줄 폭이나 칩이 아닌 단추가 바뀔 때 그 장면을 그리기 전에 다시 잼', () => {
  const src = read('components/AiChat.jsx');
  assert.doesNotMatch(src, /useLayoutEffect\(measure\)/);
  const hook = src.slice(src.indexOf('const CHIP_SPOTS'), src.indexOf('export function AiMeter'));
  const watch = read('lib/toolFold.js');
  assert.match(hook, /if \(watch\.current\?\.row === row && watch\.current\?\.measure === measure\) return;/);
  assert.match(hook, /watchRow\(row, \(\) => measure\(flushSync\), CHIP_SPOTS\)/);
  // 폭이 움직이는 동안 잰 값은 장면마다 다르지만, 칩에 보일 것이 달라질 때만 다시 그려요
  assert.match(hook, /if \(drawn\.current === null \|\| lookNow\.current\(next\) !== drawn\.current\) put\(\(\) => redraw\(next\)\);/);
  assert.match(watch, /kids\.observe\(row, \{ childList: true \}\);/);
  assert.match(watch, /filter\(\(c\) => !c\.matches\(skip\)\)/); // 칩 자신을 지켜보면 재고 → 바뀌고 → 다시 재요
  assert.match(hook, /useLayoutEffect\(\(\) => \(\) => \{ watch\.current\?\.stop\(\); watch\.current = null; \}, \[\]\);/);
});
