// 목록 위에 끼어드는 실패 줄(FailRow above, 낮음 13번): 나타나고 사라질 때 읽던 줄이 화면에서 움직이지 않아요. 그리고 새 답글을 못 받은 것을 "없음"으로 바꾸지 않아요(9번).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { useHoldPlace } = await server.ssrLoadModule('/src/ui/parts.jsx');
const { useUnreadThreads } = await server.ssrLoadModule('/src/ui/Activity.jsx');
const h = React.createElement;

/** 줄 높이 100, 실패 줄 48, 위 제목 60, 화면 400 인 스크롤 칸을 흉내 내요(작은 문서에는 자리 계산이 없어요). */
function layout(scroll, rows) {
  const here = () => scroll.childNodes.filter((n) => n.nodeType === 1);
  const high = (el) => (el.style?.display === 'none' ? 0 : el.className.includes('head') ? 60 : el.className.includes('fail-row-box') ? 48 : 100);
  let at = 0;
  const end = () => here().reduce((n, el) => n + high(el), 0) + (parseFloat(scroll.style.paddingBottom) || 0);
  Object.defineProperties(scroll, {
    clientHeight: { get: () => 400 }, scrollHeight: { get: () => Math.max(400, end()) },
    scrollTop: { get: () => (at = Math.min(at, Math.max(0, Math.max(400, end()) - 400))), set: (v) => { at = Math.max(0, Math.min(v, Math.max(400, end()) - 400)); } },
  });
  const topOf = (el) => { let y = 0; for (const x of here()) { if (x === el) break; y += high(x); } return y - scroll.scrollTop; };
  for (const el of rows()) el.getBoundingClientRect = () => ({ top: topOf(el), bottom: topOf(el) + high(el) });
  scroll.getBoundingClientRect = () => ({ top: 0, bottom: 400 });
  scroll.scrolls = new Set();
  scroll.addEventListener = (type, fn) => { if (type === 'scroll') scroll.scrolls.add(fn); };
  scroll.removeEventListener = (type, fn) => { scroll.scrolls.delete(fn); };
  return topOf;
}

async function stage(t, count, run) {
  function Row({ on }) { const ref = useHoldPlace(on); return on ? h('span', { ref, className: 'fail-row-box' }) : null; }
  const m = await mountMini(t, act);
  const before = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (el) => ({ paddingBottom: el.style.paddingBottom || '0px' });
  try {
    const screen = (on) => h('div', { className: 'scroll' }, h('header', { className: 'head' }), h(Row, { on }), Array.from({ length: count }, (_, i) => h('p', { key: i, className: 'row' })));
    await m.render(screen(false));
    const scroll = m.container.querySelector('.scroll');
    const topOf = layout(scroll, () => m.container.querySelectorAll('.row'));
    await run({ scroll, first: m.container.querySelector('.row'), topOf, show: (on) => m.render(screen(on)) });
    await m.render(null);
  } finally { globalThis.getComputedStyle = before; }
}

test('긴 목록: 읽던 자리에서도, 맨 위에서도 줄들이 움직이지 않음', async (t) => {
  await stage(t, 20, async ({ scroll, first, topOf, show }) => {
    for (const from of [0, 730]) {
      scroll.scrollTop = from;
      const y = topOf(first);
      await show(true);
      assert.equal(topOf(first), y, `나타날 때 ${from}`);
      await show(false);
      assert.equal(topOf(first), y, `사라질 때 ${from}`);
      assert.equal(scroll.scrollTop, from);
    }
  });
});

test('맨 끝을 보던 중에 줄이 사라져도: 문서가 짧아지며 스크롤이 먼저 당겨진 만큼 두 번 옮기지 않음', async (t) => {
  await stage(t, 20, async ({ scroll, first, topOf, show }) => {
    await show(true);
    scroll.scrollTop = 1e6;
    for (const fn of scroll.scrolls) fn();
    const y = topOf(first);
    await show(false);
    assert.equal(topOf(first), y);
    assert.equal(scroll.scrollTop, 60 + 20 * 100 - 400, '여전히 맨 끝');
  });
});

test('브라우저가 스스로 하는 자리 지킴은 줄을 재기 전에 끄고(끝에서 가까운 자리에서 함께 움직여 어긋났음), 줄이 사라지면 되돌림(새 줄이 위에 끼어들 때의 자리 지킴은 그대로)', async (t) => {
  await stage(t, 20, async ({ scroll, first, show }) => {
    scroll.style.overflowAnchor = 'auto';
    const seen = [];
    const rect = first.getBoundingClientRect;
    first.getBoundingClientRect = () => { seen.push(scroll.style.overflowAnchor); return rect(); };
    await show(true);
    assert.ok(seen.length && seen.every((v) => v === 'none'), `처음 재기 전에 꺼 둠: ${seen}`);
    assert.equal(scroll.style.overflowAnchor, 'none', '줄이 있는 동안 스스로 또 옮기지 않게');
    await show(false);
    assert.equal(scroll.style.overflowAnchor, 'auto');
  });
});

test('짧아서 옮길 데가 없는 목록: 끝에 빈 자리를 두어 움직이지 않고, 사라지면 빈 자리도 없앰', async (t) => {
  await stage(t, 2, async ({ scroll, first, topOf, show }) => {
    const y = topOf(first);
    await show(true);
    assert.equal(topOf(first), y);
    await show(false);
    assert.equal(topOf(first), y);
    assert.equal(scroll.style.paddingBottom || '', '');
  });
});

test('목록 위에 끼어드는 실패 줄은 모두 자리를 지킴(above)', () => {
  for (const f of ['Chats', 'Activity', 'Notices', 'RoomDetails', 'ReportsBlocks']) {
    const src = readFileSync(new URL(`../src/ui/${f}.jsx`, import.meta.url), 'utf8');
    for (const [line] of src.matchAll(/<FailRow[^\n]* later[^\n]*/g)) assert.match(line, /<FailRow above later/, f);
  }
});

test('새 답글을 못 받으면 빈 목록이라고 하지 않고 실패로 알리며, 다시 받으면 실패를 지움(기능이 없는 옛 서버는 없는 것과 같음)', async (t) => {
  let answer = () => { throw Object.assign(new Error('fetch failed'), { code: 'offline' }); };
  const room = { api: async () => answer(), on() {}, off() {} };
  let now;
  function Probe() { now = useUnreadThreads(room, true); return null; }
  const m = await mountMini(t, act);
  const load = () => act(async () => { await now.load(); });
  await m.render(h(Probe));
  await act(async () => {});
  assert.equal(now.items, null, '없다고 하지 않음');
  assert.ok(now.failed);
  answer = () => ({ threads: [] });
  await load();
  assert.deepEqual([now.items, now.failed], [[], null]);
  answer = () => { throw new Error('fetch failed'); };
  await load();
  assert.deepEqual(now.items, [], '받아 둔 목록은 그대로');
  assert.ok(now.failed);
  await m.render(null);
  const old = { ...room, api: async () => { throw Object.assign(new Error('Not found'), { status: 404 }); } };
  function Old() { now = useUnreadThreads(old, true); return null; }
  await m.render(h(Old));
  await act(async () => {});
  assert.deepEqual([now.items, now.failed], [[], null], '옛 서버');
  await m.render(null);
});
