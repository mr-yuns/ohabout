// 나눠 그리는 동안의 스크롤 자리: 덜 그린 끝에서 스크롤이 잘려도 방을 연 자리(보던 글과 떨어진 거리)를 잃지 않아요.
// 큰 창에서 위로 올려 읽던 방을 다시 열 때마다 자리가 위로 밀려 쌓였어요(2026-12-23). 줄마다 높이가 있는 가짜 목록에 실제 훅을 돌려 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { buildItems, firstFill } from '../src/lib/roomItems.js';
import { viewportAnchor } from '../src/lib/threadAnchor.js';
import { useItemFill } from '../src/lib/useItemFill.js';

const HEAD = 60; // 목록 위쪽 여백
const msgs = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'chat', authorId: Math.floor(i / 3) % 3, body: String(i), createdAt: new Date(Date.UTC(2026, 10, 15, 0, 0, i * 30)).toISOString() }));
const tall = (it) => (it.type === 'msg' ? (it.grouped ? 21.4 : 52.6) : 40);

/** 줄 높이대로 자리를 돌려주는 글 목록. scrollTop 은 실제 화면처럼 끝에서 잘리고 화면 배율(dpr)에 맞춰 떨어져요. */
function list(height, dpr = 1) {
  let top = 0;
  const el = {
    rows: [], clientHeight: height, jumps: 0,
    get scrollHeight() { return Math.max(height, Math.round(HEAD + el.rows.reduce((sum, it) => sum + tall(it), 0))); },
    get scrollTop() { return Math.min(top, el.scrollHeight - height); },
    set scrollTop(v) { top = Math.max(0, Math.min(Math.round(v * dpr) / dpr, el.scrollHeight - height)); },
    getBoundingClientRect: () => ({ top: 0, bottom: height }),
    nodes() {
      let y = HEAD - el.scrollTop;
      return el.rows.map((it) => { const at = y; y += tall(it); return { type: it.type, dataset: it.m ? { mid: String(it.m.id) } : {}, classList: { contains: () => false }, offsetTop: at + el.scrollTop, getBoundingClientRect: () => ({ top: at, bottom: at + tall(it) }) }; });
    },
    querySelector: (sel) => (sel === '.thread-inner' ? { children: el.nodes() } : sel === '.new-line' ? el.nodes().find((n) => n.type === 'new') : el.nodes().find((n) => n.dataset.mid === /data-mid="(\d+)"/.exec(sel)[1])) || null,
  };
  return el;
}

/** 방 하나를 열어요: 첫 그림(paint)과, 장면을 하나씩 넘기는 step, 끝까지 붙이는 finish */
async function open(t, el, items, view, goal) {
  const frames = new Map();
  let n = 0;
  const saved = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame, window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  const doc = { nodeType: 9, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const view0 = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view0;
  Object.assign(globalThis, { window: view0, document: doc, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (f) => { frames.set(++n, f); return n; }, cancelAnimationFrame: (id) => frames.delete(id) });
  const root = createRoot({ nodeType: 1, tagName: 'DIV', nodeName: 'DIV', ownerDocument: doc, namespaceURI: 'http://www.w3.org/1999/xhtml', addEventListener() {}, removeEventListener() {}, childNodes: [], set textContent(v) {}, appendChild() {}, removeChild() {} });
  let hook;
  const ref = { current: el };
  function Page() {
    hook = useItemFill(items, ref, () => firstFill(items, { view }));
    el.rows = items.slice(hook.from, hook.to); // 그린 줄은 레이아웃 효과보다 먼저 화면에 있어요
    useLayoutEffect(() => { hook.settle(goal); }, []);
    return null;
  }
  await act(async () => { root.render(React.createElement(Page)); });
  const page = {
    get hook() { return hook; },
    at: () => viewportAnchor(el),
    async step() { const run = [...frames.values()]; frames.clear(); await act(async () => { for (const f of run) f(); }); },
    async finish(check) { for (let i = 0; hook.fill && i < 99; i++) { await page.step(); check?.(); } assert.equal(hook.fill, null); },
    act: (fn) => act(async () => { fn(); }),
    async close() { await act(async () => root.unmount()); },
  };
  t.after(async () => {
    await page.close();
    for (const [k, v] of Object.entries({ requestAnimationFrame: saved.raf, cancelAnimationFrame: saved.caf, window: saved.window, document: saved.document, IS_REACT_ACT_ENVIRONMENT: saved.IS_REACT_ACT_ENVIRONMENT })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  return page;
}
const near = (a, b, dpr) => Math.abs(a - b) <= 1 / dpr;

for (const dpr of [1, 2]) {
  test(`위로 올려 읽던 방: 키 큰 창(1210)에서도 첫 그림부터 보던 글이 같은 높이에, 다섯 번 다시 열어도 그대로(배율 ${dpr})`, async (t) => {
    const items = buildItems(msgs(480));
    let view = { stick: false, anchorId: 200, anchorOff: -5, lastId: 480 };
    for (let i = 0; i < 5; i++) {
      const el = list(1210, dpr);
      const page = await open(t, el, items, view, { anchorId: view.anchorId, anchorOff: view.anchorOff });
      const same = (when) => { const a = page.at(); assert.equal(a.anchorId, 200, `${i + 1}번째 ${when}: ${a.anchorId}`); assert.ok(near(a.anchorOff, -5, dpr), `${i + 1}번째 ${when}: ${a.anchorOff}`); };
      same('첫 그림');
      assert.equal(page.hook.held(), true, '다 붙이기 전에는 자리를 적지 않음');
      await page.finish(() => same('채우는 중'));
      assert.equal(page.hook.held(), false);
      view = { ...view, ...page.at() };
      await page.close();
    }
  });
}

test('새 메시지 줄·맨 아래로 여는 방도 다 붙일 때까지 그 자리', async (t) => {
  const items = buildItems(msgs(480), 180);
  const line = (el) => el.querySelector('.new-line').getBoundingClientRect().top;
  let el = list(1210);
  let page = await open(t, el, items, null, 'new');
  assert.ok(near(line(el), 120, 1), String(line(el)));
  await page.finish(() => assert.ok(near(line(el), 120, 1), String(line(el))));
  await page.close();
  const plain = buildItems(msgs(480));
  el = list(1210);
  page = await open(t, el, plain, null, 'bottom');
  const gap = () => el.scrollHeight - el.scrollTop - el.clientHeight;
  assert.equal(gap(), 0);
  await page.finish(() => assert.equal(gap(), 0));
});

test('채우는 중에 사람이 스크롤하면 여는 자리를 놓고, 옮긴 자리를 지켜요', async (t) => {
  const items = buildItems(msgs(480));
  const view = { stick: false, anchorId: 200, anchorOff: -5, lastId: 480 };
  const el = list(900);
  const page = await open(t, el, items, view, { anchorId: 200, anchorOff: -5 });
  await page.step();
  el.scrollTop += 150;
  assert.equal(page.hook.held(), false); // 이때부터는 보던 자리로 적어도 돼요
  const moved = page.at();
  await page.finish(() => { const a = page.at(); assert.equal(a.anchorId, moved.anchorId); assert.ok(near(a.anchorOff, moved.anchorOff, 1), `${a.anchorOff} ${moved.anchorOff}`); });
});

test('채우는 중에 맨 아래로: 끝쪽부터 다시 그려 그 자리에서 진짜 끝으로', async (t) => {
  const items = buildItems(msgs(480), 180);
  const el = list(900);
  const page = await open(t, el, items, { stick: false, anchorId: 200, anchorOff: 0, lastId: 480 }, { anchorId: 200, anchorOff: 0 });
  assert.ok(page.hook.to < items.length);
  await page.act(() => page.hook.toEnd());
  const end = () => { assert.equal(el.rows.at(-1).m.id, 480); assert.equal(el.scrollHeight - el.scrollTop - el.clientHeight, 0); };
  end();
  assert.ok(el.rows.length < 60, `한 번에 ${el.rows.length}줄`); // 남은 글을 한꺼번에 그리지 않음
  await page.finish(end);
  assert.equal(el.rows.length, items.length);
});

test('화면 위쪽 글 찾기: 줄(바로 아래 자식)만 반씩 좁히고, 날짜 줄은 건너뛰며, 묶은 줄은 안의 첫 자리표로', () => {
  let read = 0;
  const box = (top, bottom) => () => { read += 1; return { top, bottom }; };
  const row = (id, i) => ({ dataset: id ? { mid: String(id) } : {}, classList: { contains: () => false }, getBoundingClientRect: box(i * 20, i * 20 + 20) });
  const el = (children, top) => ({ getBoundingClientRect: () => ({ top }), querySelector: (sel) => { assert.equal(sel, '.thread-inner'); return children && { children }; }, querySelectorAll: () => assert.fail('안쪽 요소를 모두 훑지 않아요') });
  // 열 줄마다 날짜 줄(번호 없음)
  const rows = Array.from({ length: 480 }, (_, i) => row(i % 10 ? i : 0, i));
  for (const top of [0, 19, 20, 199, 200, 201, 4333, 9579]) {
    read = 0;
    const want = rows.findIndex((r, i) => r.dataset.mid && i * 20 + 20 > top);
    assert.deepEqual(viewportAnchor(el(rows, top)), { anchorId: want, anchorOff: want * 20 - top }, `위 ${top}`);
    assert.ok(read <= 12, `자리를 ${read}번 읽음`);
  }
  assert.deepEqual(viewportAnchor(el(rows, 9600)), { anchorId: null, anchorOff: 0 }, '모두 위로 지나감');
  assert.deepEqual(viewportAnchor(el(null, 0)), { anchorId: null, anchorOff: 0 }, '글 목록이 아직 없음');
  const spot = { dataset: { mid: '7' }, getBoundingClientRect: box(8, 8) };
  const locked = { dataset: {}, classList: { contains: (c) => c === 'locked-run' }, querySelector: () => spot };
  assert.deepEqual(viewportAnchor(el([row(0, 0), locked, row(9, 1)], 0)), { anchorId: 7, anchorOff: 8 });
});
