// 화면을 작은 문서(miniDom)에 그려 놓고 사람처럼 누르고 적어 보는 시험 도구(Mac·폰 공용).
// 부품을 읽어 오는 일(esbuild·vite)은 시험마다 다르니 여기서는 하지 않아요.
import { mountMini } from './miniDom.mjs';

const propsOf = (el) => { const k = Object.keys(el).find((x) => x.startsWith('__reactProps$')); return k ? el[k] : {}; };
// 창의 확정 단추: ⌘↵ 는 말풍선(title)에만 있어요. 같은 이름의 다른 단추와 가리려고 이름 뒤에 붙여 찾아요
const nameOf = (el) => el.getAttribute('aria-label') || (el.getAttribute('title') === '⌘↵' && !el.textContent.endsWith('⌘↵') ? `${el.textContent}⌘↵` : el.textContent);

/** 그린 화면: text() 보이는 글 · button(이름)·press(이름) · type(선택자, 글) · draw(다시 그리기) */
export async function openScreen(t, { React, act }) {
  // 그린 뒤 자리를 재는 부품(머리 줄·시트·움직이는 표시)이 물어보는 값들. 화면이 없으니 모두 0 이에요.
  const globals = {
    requestAnimationFrame: (fn) => setTimeout(() => fn(0), 0), cancelAnimationFrame: (id) => clearTimeout(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
  };
  const before = Object.fromEntries(Object.keys(globals).map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, globals);
  const dom = await mountMini(t, act);
  t.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } }); // 화면을 내린 다음에
  Object.assign(dom.view, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), innerWidth: 390, innerHeight: 844 });
  const { createElement, createElementNS } = dom.doc;
  const box = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  const is = (el, sel) => !!el.parentNode?.querySelectorAll?.(sel).includes(el);
  const fit = (el) => Object.assign(el.style, { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }) && Object.assign(el, {
    matches: (sel) => is(el, sel), closest: (sel) => { for (let n = el; n?.nodeType === 1; n = n.parentNode) if (is(n, sel)) return n; return null; },
    remove: () => el.parentNode?.removeChild(el), append: (...c) => c.forEach((x) => el.appendChild(x)), prepend: (...c) => c.forEach((x) => el.insertBefore(x, el.firstChild)),
    getBoundingClientRect: box, getClientRects: () => [], scrollIntoView() {}, scrollTo() {}, animate: () => ({ cancel() {}, finished: Promise.resolve() }), select() {}, setSelectionRange() {}, offsetWidth: 0, offsetHeight: 0, clientWidth: 0, scrollWidth: 0, scrollHeight: 0, scrollTop: 0, dataset: {} });
  dom.doc.createElement = (tag) => fit(createElement(tag));
  dom.doc.createElementNS = (ns, tag) => fit(createElementNS(ns, tag));
  fit(dom.doc.body); fit(dom.doc.documentElement); fit(dom.container);
  Object.assign(dom.doc, { contains: (el) => { for (let n = el; n; n = n.parentNode) if (n === dom.doc.body) return true; return false; }, getElementById: (id) => dom.doc.querySelectorAll(`[id="${id}"]`)[0] || null });
  const all = (sel) => dom.doc.querySelectorAll(sel.replace(/#([\w-]+)/g, '[id="$1"]')); // 작은 문서는 #이름 을 몰라요
  const event = (el, extra = {}) => ({ target: el, currentTarget: el, key: '', preventDefault() {}, stopPropagation() {}, nativeEvent: {}, ...extra });
  const button = (name) => all('button').find((b) => (typeof name === 'string' ? nameOf(b).trim() === name : name.test(nameOf(b)))) || null;
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return {
    ...dom, all, button, settle, propsOf, h: React.createElement,
    draw: async (el) => { await dom.render(el); await settle(); },
    text: () => dom.doc.body.textContent,
    /** 단추를 눌러요. 없거나 흐린 단추면 시험이 그 자리에서 멈춰요. */
    press: async (name) => {
      const b = button(name);
      if (!b) throw new Error(`단추 없음: ${name} · ${all('button').map((x) => nameOf(x)).join(' | ')}`);
      if (propsOf(b).disabled) throw new Error(`흐린 단추: ${name}`);
      await act(async () => { await propsOf(b).onClick?.(event(b)); });
      await settle();
      return b;
    },
    on: async (sel, type, extra) => {
      const el = typeof sel === 'string' ? all(sel)[0] : sel;
      if (!el) throw new Error(`없음: ${sel}`);
      await act(async () => { await propsOf(el)[type]?.(event(el, extra)); });
      await settle();
    },
    run: async (fn) => { await act(async () => { await fn(); }); await settle(); },
    type: async (sel, value) => {
      const el = typeof sel === 'string' ? all(sel)[0] : sel;
      if (!el) throw new Error(`칸 없음: ${sel}`);
      el.value = value;
      await act(async () => { propsOf(el).onChange?.(event(el)); });
    },
  };
}
