// 서비스 봇 화면 부품을 실제 React 로 그리고 눌러 보는 시험 도우미(작은 가짜 DOM). 새 패키지 없이 그리기·지우기·입력·누르기에 필요한 만큼만 흉내 내요.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

class El {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase(); this.nodeName = this.tagName; this.nodeType = 1; this.namespaceURI = 'http://www.w3.org/1999/xhtml';
    this.ownerDocument = doc; this.childNodes = []; this.parentNode = null; this.attrs = {}; this.listeners = {}; this.dataset = {}; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0;
    this.style = { setProperty() {}, removeProperty() {} };
    this.classList = { add() {}, remove() {}, contains: (c) => String(this.attrs.class || '').split(' ').includes(c), toggle() {} };
  }
  [Symbol.for('nodejs.util.inspect.custom')]() { return `<${this.tagName.toLowerCase()}>`; } // assert 가 실패를 적을 때 React 나무 전체를 펼치지 않게
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes.at(-1) || null; }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get children() { return this.childNodes.filter((x) => x.nodeType === 1); }
  get nextSibling() { const l = this.parentNode?.childNodes || []; return l[l.indexOf(this) + 1] || null; }
  appendChild(c) { c.parentNode?.removeChild(c); this.childNodes.push(c); c.parentNode = this; return c; }
  insertBefore(c, ref) { c.parentNode?.removeChild(c); const i = this.childNodes.indexOf(ref); this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c); c.parentNode = this; return c; }
  removeChild(c) { this.childNodes = this.childNodes.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(type, fn) { (this.listeners[type] ||= new Set()).add(fn); }
  removeEventListener(type, fn) { this.listeners[type]?.delete(fn); }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  closest() { return null; }
  matches() { return false; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getClientRects() { return []; }
  getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() { this.ownerDocument.activeElement = this; }
  blur() {}
  select() {}
  setSelectionRange() {}
  scrollTo() {}
  scrollIntoView() {}
  cloneNode() { return new El(this.tagName, this.ownerDocument); }
  animate() { return { finished: Promise.resolve(), cancel() {}, addEventListener() {} }; }
  remove() { this.parentNode?.removeChild(this); }
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(this.ownerDocument.createTextNode(String(v))); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
}

/** exports: { 이름: 'components/파일.jsx' 또는 ['components/파일.jsx', '내보낸 이름'] } → 묶은 모듈(lib 의 상태도 같은 모듈 안) */
export async function bundle(exports) {
  const dir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-bot-'));
  try {
    const at = (p) => fileURLToPath(new URL(`../src/${p}`, import.meta.url));
    writeFileSync(join(dir, 'entry.jsx'), Object.entries(exports).map(([name, v]) => { const [file, from] = Array.isArray(v) ? v : [v, name]; return `export { ${from} as ${name} } from '${at(file)}';`; }).join('\n'));
    await build({ entryPoints: [join(dir, 'entry.jsx')], outfile: join(dir, 'out.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom', 'react-dom/client'], logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.md': 'text' } });
    return await import(pathToFileURL(join(dir, 'out.mjs')).href);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** 화면 하나를 띄워요. room: window.room 에 넣을 함수들(없는 이름은 null 을 돌려줘요) */
export async function screen(t, room = {}) {
  const doc = { nodeType: 9, activeElement: null, hidden: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, getSelection: () => null };
  doc.createElement = (tag) => new El(tag, doc);
  doc.createElementNS = (ns, tag) => { const el = new El(tag, doc); el.namespaceURI = ns; return el; };
  doc.createTextNode = (text) => ({ nodeType: 3, nodeName: '#text', nodeValue: text, parentNode: null, get textContent() { return this.nodeValue; } });
  doc.createComment = () => ({ nodeType: 8, nodeName: '#comment', nodeValue: '', parentNode: null, textContent: '' });
  doc.contains = (n) => { for (let x = n; x; x = x.parentNode) if (x === doc.documentElement) return true; return false; };
  doc.documentElement = new El('html', doc);
  doc.body = new El('body', doc);
  doc.documentElement.appendChild(doc.body);
  const calls = [];
  const api = new Proxy({}, { get: (_, name) => (typeof name === 'symbol' || name === 'then' ? undefined : (...args) => { calls.push([name, ...args]); return room[name] ? room[name](...args) : /^on[A-Z]/.test(name) ? () => {} : Promise.resolve(null); }) });
  class Watcher { observe() {} unobserve() {} disconnect() {} }
  const view = {
    document: doc, HTMLIFrameElement: class {}, HTMLElement: El, Element: El, Node: El, room: api, innerWidth: 1200, innerHeight: 800, devicePixelRatio: 2,
    addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => '' }), getSelection: () => null,
    ResizeObserver: Watcher, IntersectionObserver: Watcher, MutationObserver: Watcher, requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  doc.defaultView = view;
  const names = { window: view, document: doc, HTMLElement: El, Element: El, Node: El, ResizeObserver: Watcher, IntersectionObserver: Watcher, MutationObserver: Watcher, requestAnimationFrame: view.requestAnimationFrame, cancelAnimationFrame: clearTimeout, getComputedStyle: view.getComputedStyle, localStorage: view.localStorage, IS_REACT_ACT_ENVIRONMENT: true };
  const before = Object.fromEntries(Object.keys(names).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(names)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  const timers = new Set();
  const later = globalThis.setTimeout;
  before.setTimeout = Object.getOwnPropertyDescriptor(globalThis, 'setTimeout');
  globalThis.setTimeout = Object.assign((...a) => { const timer = later(...a); timers.add(timer); return timer; }, later);
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  let box = null;
  let root = null;
  const all = (test, node = doc.body) => [...(node.nodeType === 1 && test(node) ? [node] : []), ...(node.childNodes || []).flatMap((c) => all(test, c))];
  const propsOf = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))] || {};
  const keyOf = (n) => (n.attrs.title === '⌘↵' && !n.textContent.endsWith('⌘↵') ? '⌘↵' : ''); // 창의 확정 단추: 키는 말풍선에만 있어요. 같은 이름의 다른 단추와 가리려고 이름 뒤에 붙여 찾아요
  const ui = {
    calls, React, doc,
    show: async (Component, props) => { if (!root) { box = new El('div', doc); doc.body.appendChild(box); root = createRoot(box); } await act(async () => root.render(React.createElement(Component, props))); await ui.settle(); },
    hide: async () => { await act(async () => root.unmount()); box.remove(); root = null; },
    settle: async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setImmediate(r)); }); },
    all, text: (node) => (node || doc.body).textContent,
    /** 보이는 글(또는 aria-label)로 단추를 찾아요 */
    button: (label) => all((n) => ['BUTTON', 'A'].includes(n.tagName) || n.attrs.role === 'button').find((n) => n.textContent.trim() === label || n.attrs['aria-label'] === label || (label instanceof RegExp && label.test(n.textContent + keyOf(n)))) || null,
    press: async (label) => {
      const el = typeof label === 'string' || label instanceof RegExp ? ui.button(label) : label;
      if (!el) throw new Error(`단추 없음: ${label} (화면: ${doc.body.textContent.slice(0, 600)})`);
      const p = propsOf(el);
      if (p.disabled) throw new Error(`꺼진 단추: ${label}`);
      const ev = { currentTarget: el, target: el, preventDefault() {}, stopPropagation() {}, nativeEvent: {}, detail: 1 };
      await act(async () => { await p.onClick?.(ev); });
      await ui.settle();
    },
    field: (test) => all((n) => ['INPUT', 'TEXTAREA'].includes(n.tagName)).find(typeof test === 'function' ? test : (n) => n.attrs.id === test || n.attrs['aria-label'] === test || n.attrs.placeholder === test) || null,
    props: propsOf,
    type: async (el, value) => { const node = typeof el === 'string' || typeof el === 'function' ? ui.field(el) : el; if (!node) throw new Error(`입력칸 없음: ${el}`); node.value = value; await act(async () => propsOf(node).onChange({ target: { value }, currentTarget: node })); await ui.settle(); },
    blur: async (el, value) => { const node = typeof el === 'string' ? ui.field(el) : el; await act(async () => propsOf(node).onBlur?.({ target: { value: value ?? node.value }, currentTarget: node })); await ui.settle(); },
    act,
  };
  t.after(async () => {
    if (root) await act(async () => root.unmount());
    for (let i = 0; i < 3; i += 1) await new Promise((r) => setImmediate(r)); // 막 끝난 단추의 그리기가 남았으면 window 가 있는 동안 끝나게
    for (const timer of timers) clearTimeout(timer); // 사라진 화면의 타이머가 window 없는 다음 시험에서 돌지 않게
    for (const [k, d] of Object.entries(before)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  });
  return ui;
}
