// react-dom 이 그릴 수 있을 만큼만 흉내 낸 작은 문서(실제 DOM 도구 없이 '같은 요소가 남는지·포커스가 그대로인지'를 볼 때).
// 요소 만들기·붙이기·떼기·속성·글자·포커스·이벤트 듣기, 간단한 선택자 찾기만 있어요. 화면 위치·스타일 계산은 없어요.
export function miniDom() {
  const doc = {
    nodeType: 9, nodeName: '#document', activeElement: null, hidden: false,
    addEventListener() {}, removeEventListener() {},
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: (text) => makeText(text),
    createComment: (text) => ({ ...base(8, '#comment'), nodeValue: text }),
  };
  function base(nodeType, nodeName) {
    return { nodeType, nodeName, parentNode: null, ownerDocument: doc, get nextSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] || null : null; } };
  }
  function makeText(text) {
    const n = base(3, '#text');
    n.nodeValue = String(text);
    Object.defineProperty(n, 'textContent', { get() { return this.nodeValue; }, set(v) { this.nodeValue = String(v); } });
    return n;
  }
  function makeEl(tag) {
    const n = base(1, tag.toUpperCase());
    Object.defineProperties(n, Object.getOwnPropertyDescriptors({
      tagName: tag.toUpperCase(), namespaceURI: 'http://www.w3.org/1999/xhtml', childNodes: [], attrs: {}, style: {}, listeners: {},
      get firstChild() { return this.childNodes[0] || null; },
      get lastChild() { return this.childNodes.at(-1) || null; },
      get children() { return this.childNodes.filter((c) => c.nodeType === 1); },
      appendChild(c) { c.parentNode?.removeChild(c); c.parentNode = this; this.childNodes.push(c); return c; },
      insertBefore(c, ref) { if (!ref) return this.appendChild(c); c.parentNode?.removeChild(c); c.parentNode = this; this.childNodes.splice(this.childNodes.indexOf(ref), 0, c); return c; },
      removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; if (doc.activeElement && (doc.activeElement === c || c.contains?.(doc.activeElement))) doc.activeElement = doc.body; return c; },
      setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, hasAttribute(k) { return k in this.attrs; },
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }, removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); },
      contains(o) { for (let x = o; x; x = x.parentNode) if (x === this) return true; return false; },
      focus() { doc.activeElement = this; }, blur() { if (doc.activeElement === this) doc.activeElement = doc.body; },
      get textContent() { return this.childNodes.map((c) => c.textContent ?? '').join(''); },
      set textContent(v) { for (const c of [...this.childNodes]) this.removeChild(c); if (v !== '' && v != null) this.appendChild(makeText(v)); },
      get className() { return this.attrs.class || ''; }, set className(v) { this.attrs.class = String(v); },
      get classList() { const self = this; return { contains: (c) => String(self.attrs.class || '').split(/\s+/).includes(c) }; },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) { const out = []; const walk = (n) => { for (const c of n.childNodes || []) { if (c.nodeType === 1 && matches(c, sel)) out.push(c); walk(c); } }; walk(this); return out; },
      get isConnected() { for (let x = this; x; x = x.parentNode) if (x === doc.body) return true; return false; },
    }));
    return n;
  }
  // 시험에 쓰는 선택자만: tag, .class, [a], [a="v"], :not([a]) / :not([a="v"]), 쉼표 묶음
  function matches(node, sel) {
    return sel.split(',').some((one) => {
      const str = one.trim();
      const tag = str.match(/^[a-z]+/)?.[0];
      if (tag && node.tagName !== tag.toUpperCase()) return false;
      const rest = str.slice(tag ? tag.length : 0);
      for (const [, cls] of rest.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)) if (!String(node.attrs.class || '').split(/\s+/).includes(cls)) return false;
      for (const [, not, k, v] of rest.matchAll(/(:not\()?\[([\w-]+)(?:="([^"]*)")?\]\)?/g)) {
        const has = k in node.attrs && (v === undefined || String(node.attrs[k]) === v);
        if (not ? has : !has) return false;
      }
      return true;
    });
  }
  doc.querySelectorAll = (sel) => doc.body.querySelectorAll(sel);
  doc.querySelector = (sel) => doc.body.querySelectorAll(sel)[0] || null;
  doc.body = makeEl('body');
  doc.documentElement = makeEl('html');
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, getComputedStyle: () => ({}) };
  doc.defaultView = view;
  return { doc, view, container: () => { const c = makeEl('div'); doc.body.appendChild(c); return c; } };
}

/** 이 문서를 전역 window·document 로 두고 react-dom 으로 그려요. 끝나면 t.after 가 내리고 되돌려요. */
export async function mountMini(t, act) {
  const { createRoot } = await import('react-dom/client');
  const dom = miniDom();
  const before = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.view, document: dom.doc, IS_REACT_ACT_ENVIRONMENT: true });
  const container = dom.container();
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries({ window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  return { ...dom, container, render: (el) => act(async () => root.render(el)) };
}
