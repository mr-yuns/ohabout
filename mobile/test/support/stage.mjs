// 움직임 시험의 무대: 화면 없이 요소를 흉내 내어, 부품이 어디서 어디로 움직임을 얹는지 봐요(glide.test.mjs·leave.test.mjs).
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createServer } from 'vite';

export const server = await createServer({ root: new URL('../..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
export const read = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');

// 흉내 낸 화면: at(보이는 자리 px)·op(보이는 투명도)를 시험이 정하고, 얹은 움직임은 moves 에 모아요.
const TOKENS = Object.fromEntries([...`${read('mobile.css')}${read('ui/motion.css')}${readFileSync(new URL('../../../app/src/theme/tokens.css', import.meta.url), 'utf8')}`.matchAll(/(--(?:dur|ease)[\w-]*):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
export const html = { html: true };
export function el(name, extra = {}) {
  const names = new Set();
  return {
    name, at: 0, y: 0, op: 1, style: {}, moves: [], clientWidth: 400, offsetHeight: 400, isConnected: true, on: {},
    classList: { add: (...c) => c.forEach((x) => names.add(x)), remove: (...c) => c.forEach((x) => names.delete(x)), contains: (c) => names.has(c) },
    animate(frames, opts) { const move = { from: frames[0], to: frames[1], ms: opts.duration, ease: opts.easing, cancelled: false, cancel() { move.cancelled = true; }, onfinish: null }; this.moves.push(move); return move; },
    get move() { return this.moves.at(-1); },
    querySelector() { return this.dim || null; },
    addEventListener(type, fn) { this.on[type] = fn; }, removeEventListener() {},
    contains() { return true; }, focus() {}, closest(sel) { return sel.includes('.sheet-grip') ? this : null; },
    ...extra,
  };
}
Object.assign(globalThis, {
  DOMMatrixReadOnly: class { constructor(s) { const n = s.match(/-?[\d.]+/g).map(Number); this.m11 = n[0]; this.m41 = n[4]; this.m42 = n[5]; } },
  getComputedStyle: (e) => (e.html ? { getPropertyValue: (k) => TOKENS[k] || '' } : { transform: e.at || e.y ? `matrix(1, 0, 0, 1, ${e.at}, ${e.y})` : 'none', opacity: String(e.op) }),
});
export async function mount(t, Probe) {
  const { createRoot } = await import('react-dom/client');
  const doc = { nodeType: 9, hidden: false, activeElement: null, documentElement: html, addEventListener() {}, removeEventListener() {} };
  const node = (tagName) => ({ nodeType: 1, tagName, namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} });
  doc.body = node('BODY');
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const now = { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout };
  const before = Object.fromEntries(Object.keys(now).map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, now);
  const root = createRoot(node('DIV'));
  const draw = () => act(async () => root.render(React.createElement(Probe)));
  await draw();
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  return draw;
}
export const px = (m) => m.transform ?? m.opacity;

