// 눌러 보는 시험용 가짜 화면(app/test/agentPaneTidy.test.mjs 와 같은 방식)
export class El {
  constructor(tag, doc) { this.tagName = String(tag).toUpperCase(); this.nodeName = this.tagName; this.nodeType = 1; this.namespaceURI = 'http://www.w3.org/1999/xhtml'; this.ownerDocument = doc; this.childNodes = []; this.parentNode = null; this.attrs = {}; this.dataset = {}; this.style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes.at(-1) || null; }
  appendChild(c) { c.parentNode?.removeChild(c); this.childNodes.push(c); c.parentNode = this; return c; }
  insertBefore(c, ref) { c.parentNode?.removeChild(c); const i = this.childNodes.indexOf(ref); this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c); c.parentNode = this; return c; }
  removeChild(c) { this.childNodes = this.childNodes.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  closest(sel) { for (let n = this; n?.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  get children() { return this.childNodes.filter((x) => x.nodeType === 1); }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get isConnected() { return true; }
  contains(x) { for (let n = x; n; n = n.parentNode) if (n === this) return true; return false; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  /** 태그·.class·[속성]·[속성="값"] 을 붙여 쓴 것과 쉼표만(안쪽 자리 같은 것은 늘 아님) */
  matches(sel) {
    return String(sel).split(',').map((x) => x.trim()).some((x) => {
      if (!/^[\w-]*(\.[\w-]+|\[[\w-]+(="[^"]*")?\])*$/.test(x) || !x) return false;
      const tag = /^[\w-]+/.exec(x)?.[0];
      if (tag && tag.toUpperCase() !== this.tagName) return false;
      const classes = String(this.attrs.class || '').split(/\s+/);
      return [...x.matchAll(/\.([\w-]+)/g)].every((m) => classes.includes(m[1])) && [...x.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every((m) => (m[2] === undefined ? m[1] in this.attrs : this.attrs[m[1]] === m[2]));
    });
  }
  focus() { this.ownerDocument.activeElement = this; }
  blur() {}
  animate() { return { finished: Promise.resolve(), cancel() {}, finish() {}, commitStyles() {}, addEventListener() {}, removeEventListener() {} }; }
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; }
  addEventListener() {}
  removeEventListener() {}
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(this.ownerDocument.createTextNode(String(v))); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
}
export const findAll = (node, ok, out = []) => { if (ok(node)) out.push(node); for (const c of node.childNodes || []) findAll(c, ok, out); return out; };
/** 그려진 요소의 React 속성(onClick 등을 바로 부르게) */
export const propsOf = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];

/** 시험 하나 동안 쓸 가짜 화면을 전역에 두고 document 를 돌려줘요 */
export function fakePage(t) {
  const doc = { nodeType: 9, visibilityState: 'visible', hidden: false, activeElement: null, body: null, addEventListener() {}, removeEventListener() {} };
  doc.createElement = (tag) => new El(tag, doc);
  doc.createElementNS = (ns, tag) => Object.assign(new El(tag, doc), { namespaceURI: ns });
  doc.querySelector = () => null;
  doc.querySelectorAll = () => [];
  doc.contains = () => true;
  doc.createTextNode = (text) => ({ nodeType: 3, nodeName: '#text', nodeValue: text, parentNode: null, get textContent() { return this.nodeValue; } });
  doc.documentElement = new El('html', doc);
  doc.body = new El('body', doc);
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), navigator: {} };
  doc.defaultView = view;
  const frames = new Set(); // 남은 그리기 차례(시험이 끝나면 거둠)
  const later = (fn) => { const id = setTimeout(() => { frames.delete(id); fn(Date.now()); }, 0); frames.add(id); return id; };
  const more = { getComputedStyle: () => ({ getPropertyValue: () => '' }), requestAnimationFrame: later, cancelAnimationFrame: clearTimeout };
  Object.assign(view, more);
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', ...Object.keys(more)];
  const before = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true, ...more });
  t.after(() => { for (const id of frames) clearTimeout(id); for (const k of keys) { if (before[k] !== undefined) globalThis[k] = before[k]; else if (k.endsWith('AnimationFrame')) globalThis[k] = () => 0; else delete globalThis[k]; } }); // 거둔 화면의 늦은 타이머가 그리기를 청해도 조용히
  return doc;
}
