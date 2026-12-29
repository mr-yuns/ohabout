// 나눔 단추(.seg)의 글이 큰 글씨·긴 이름으로 옆에 다 들어가지 않으면 "밝…"으로 자르지 않고 한 줄에 하나씩 쌓아요(iOS 설정과 같음).
// 들어가는 동안의 모양은 그대로이고, 실제 화면 아홉 곳은 폭 320~430 × 글씨 17·22·30 × ko·en 으로 재 봤어요(2026-12-27).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { act, createElement: h } = await import('react');
const { SlideGroup } = await server.ssrLoadModule('/src/ui/segStack.jsx');

Object.assign(globalThis, { requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout }); // 고른 표시(slideThumb.js)가 씀

const WORDS = ['시스템 설정 따르기', '밝게', '어둡게'];
/** 글씨 크기와 폭을 흉내 낸 문서: 한 줄이면 칸을 똑같이 나누고, 쌓으면 한 칸이 폭을 다 써요 */
async function stage(t, { width = 356, font = 17 } = {}) {
  const now = { width, font };
  const seen = [];
  const before = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; this.on = new Set(); seen.push(this); } observe(el) { this.on.add(el); } unobserve(el) { this.on.delete(el); } disconnect() { this.on.clear(); } };
  t.after(() => { globalThis.ResizeObserver = before; });
  const dom = await mountMini(t, act);
  const make = dom.doc.createElement;
  dom.doc.createElement = (tag) => {
    const el = make(tag);
    const group = () => el.closest('.seg');
    const room = () => { const g = group(); if (!g || el === g) return now.width; return (g.hasAttribute('data-stack') ? now.width : now.width / g.children.filter((c) => c.matches('button')).length) - (el.matches('button') ? 0 : 24); };
    Object.defineProperties(el, { clientWidth: { get: () => Math.round(room()) }, offsetHeight: { get: () => 47 }, scrollWidth: { get: () => (el.matches('span') && group() ? Math.max(Math.round(room()), Math.round(el.textContent.length * now.font * 0.9)) : Math.round(room())) }, getBoundingClientRect: { value: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) } });
    return el;
  };
  const Pick = ({ words = WORDS }) => h(SlideGroup, { variant: 'seat', className: 'seg seg-n', role: 'radiogroup' }, words.map((w, i) => h('button', { key: i, type: 'button', role: 'radio', 'aria-checked': i === 0 }, h('span', null, w))));
  await dom.render(h(Pick));
  const seg = () => dom.container.querySelector('.seg');
  return { dom, now, seg, seen, Pick, stacked: () => seg().hasAttribute('data-stack'), resize: () => act(async () => { for (const r of seen) if (r.on.size) r.fn([]); }) };
}

test('보통 글씨는 한 줄 그대로이고, 글씨를 키우면 쌓았다가 줄이면 다시 한 줄로 돌아와요', async (t) => {
  const s = await stage(t, { width: 600 });
  assert.equal(s.stacked(), false);
  s.now.font = 30; await s.resize();
  assert.equal(s.stacked(), true);
  s.now.font = 17; await s.resize();
  assert.equal(s.stacked(), false, '쌓은 채로 재면 늘 들어가 보여 돌아오지 못해요');
  s.now.width = 320; await s.resize();
  assert.equal(s.stacked(), true, '화면이 좁아짐');
  assert.equal(s.seg().style.minHeight || '', '', '재는 동안 붙든 높이는 돌려놓아요');
});

test('처음 그릴 때부터, 그리고 글이 바뀌면(언어·개수) 다시 재요', async (t) => {
  const s = await stage(t, { width: 320 });
  assert.equal(s.stacked(), true, '첫 그림에서 바로');
  await s.dom.render(h(s.Pick, { words: ['가', '나', '다'] }));
  assert.equal(s.stacked(), false);
  assert.ok(s.seen.some((r) => r.on.has(s.seg()) && s.seg().children.filter((c) => c.matches('button')).every((b) => r.on.has(b.children[0]))), '글씨 크기만 바뀌어도 알 수 있게 글도 지켜봐요');
});

test('쌓은 모양: 한 칸이 한 줄을 다 쓰고, 그래도 긴 글은 줄을 바꿔요', () => {
  const rule = (sel) => { const at = css.indexOf(`${sel} {`); assert.ok(at >= 0, sel); return css.slice(at, css.indexOf('}', at)); };
  assert.match(rule('.seg[data-stack]'), /grid-template-columns: minmax\(0, 1fr\) !important/);
  assert.match(rule('.seg[data-stack] > button span'), /white-space: normal; overflow-wrap: anywhere;/);
  const me = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(me.slice(me.indexOf('className="seg seg-n"'), me.indexOf('</SlideGroup>')), /whiteSpace: 'nowrap'/, '밝기의 첫 칸도 접을 수 있게');
});
