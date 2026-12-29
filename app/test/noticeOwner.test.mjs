// 앱 맨 위 안내 띠와 aria-modal 창(lib/noticeOwner.js, ui.jsx useFocusTrap): 설정·시트 같은 창이 떠 있어도 띠의 [다시 시도]를
// 키보드(Tab)·화면 낭독기(aria-owns)로 누를 수 있고, 창의 포커스 가둠·Esc·닫을 때 포커스 돌려주기는 그대로인지 봐요.
// 실제 DOM 없이 이 시험에 필요한 만큼만 흉내 낸 작은 문서(요소·속성·차례·포커스·키 듣기)를 써요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = new URL('../../', import.meta.url);
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-notice-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const bundle = async (entry, name) => {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, root).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
  return import(pathToFileURL(out).href);
};
const owner = await bundle('app/src/lib/noticeOwner.js', 'owner.mjs');
const ui = await bundle('app/src/ui.jsx', 'ui.mjs');
const { default: AppNotice } = await bundle('app/src/components/AppNotice.jsx', 'notice.mjs');
const React = (await import('react')).default;
const { act } = await import('react');
const h = React.createElement;

// ---------- 작은 문서
function makeDoc() {
  const listeners = {};
  const winListeners = {};
  const doc = {
    nodeType: 9, hidden: false, activeElement: null,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
    getElementById(id) { return all().find((el) => el.attrs.id === id) || null; },
    querySelectorAll(sel) { return all().filter((el) => matches(el, sel)); },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    contains(el) { return all().includes(el); },
  };
  const all = () => doc.body.descendants();
  function el(tag, attrs = {}, ...kids) {
    const node = {
      nodeType: 1, tagName: tag.toUpperCase(), attrs: { ...attrs }, children: [], parentNode: null, offsetParent: {},
      getAttribute(k) { return k in this.attrs ? String(this.attrs[k]) : null; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      removeAttribute(k) { delete this.attrs[k]; },
      hasAttribute(k) { return k in this.attrs; },
      append(...cs) { for (const c of cs) { c.parentNode = this; this.children.push(c); } },
      remove() { const p = this.parentNode; if (p) { p.children.splice(p.children.indexOf(this), 1); this.parentNode = null; } },
      descendants() { return this.children.flatMap((c) => [c, ...c.descendants()]); },
      contains(o) { return o === this || this.descendants().includes(o); },
      closest(sel) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (matches(n, sel)) return n; return null; },
      querySelectorAll(sel) { return this.descendants().filter((d) => matches(d, sel)); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      focus() { doc.activeElement = this; },
      compareDocumentPosition(o) { const list = all(); return list.indexOf(o) > list.indexOf(this) ? 4 : 2; },
    };
    node.append(...kids);
    return node;
  }
  // 이 시험에 쓰는 선택자만: tag, .class, [a], [a="v"], :not([a]) / :not([a="v"]), 쉼표 묶음
  function matches(node, sel) {
    return sel.split(',').some((one) => {
      const s = one.trim();
      const tag = s.match(/^[a-z]+/)?.[0];
      if (tag && node.tagName !== tag.toUpperCase()) return false;
      const rest = s.slice(tag ? tag.length : 0);
      for (const [, cls] of rest.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)) if (!String(node.attrs.class || '').split(/\s+/).includes(cls)) return false;
      for (const [, not, k, v] of rest.matchAll(/(:not\()?\[([\w-]+)(?:="([^"]*)")?\]\)?/g)) {
        const has = k in node.attrs && (v === undefined || String(node.attrs[k]) === v);
        if (not ? has : !has) return false;
      }
      return true;
    });
  }
  doc.body = el('body');
  doc.body.parentNode = doc;
  const view = {
    document: doc, HTMLIFrameElement: class {},
    addEventListener(type, fn) { (winListeners[type] ??= []).push(fn); },
    removeEventListener(type, fn) { winListeners[type] = (winListeners[type] || []).filter((f) => f !== fn); },
  };
  doc.defaultView = view;
  doc.fire = (type, e = {}) => { for (const fn of [...(listeners[type] || [])]) fn(e); };
  const key = (k, shift = false) => {
    const e = { key: k, shiftKey: shift, prevented: false, preventDefault() { this.prevented = true; } };
    for (const fn of [...(listeners.keydown || [])]) fn(e);
    for (const fn of [...(winListeners.keydown || [])]) fn(e);
    return e;
  };
  return { doc, view, el, key };
}

test('띠를 품을 창: 맨 위 aria-modal 창 하나만 aria-owns 로 띠를 품고, 띠·창이 바뀌면 다시 정함', () => {
  const { doc, el } = makeDoc();
  const band = el('div', { id: owner.NOTICE_ID }, el('button', {}));
  const under = el('div', { role: 'dialog', 'aria-modal': 'true' });
  const top = el('div', { role: 'dialog', 'aria-modal': 'true', 'aria-owns': 'other' });
  doc.body.append(band, under, top);
  assert.equal(owner.syncNoticeOwner(doc), top);
  assert.equal(top.getAttribute('aria-owns'), 'other app-notice', '원래 있던 aria-owns 는 그대로 두고 덧붙임');
  assert.equal(under.getAttribute('aria-owns'), null, '아래 창은 품지 않음');
  assert.equal(owner.ownedNotice(top, doc), band);
  assert.equal(owner.ownedNotice(under, doc), null);
  top.setAttribute('inert', '');
  assert.equal(owner.syncNoticeOwner(doc), under, '닫히는 중(inert) 창은 건너뜀');
  assert.equal(top.getAttribute('aria-owns'), 'other');
  band.remove();
  assert.equal(owner.syncNoticeOwner(doc), null, '띠가 없으면 아무도 품지 않음');
  assert.equal(under.getAttribute('aria-owns'), null);
  under.append(band);
  assert.equal(owner.syncNoticeOwner(doc), null, '띠가 이미 창 안이면 품지 않음');
});

test('띠 지켜보기: 문서 전체가 아니라 body 바로 아래 넣고 빼기·aria-modal/inert·포커스 옮김만 보고, 창이 열리고 닫히면 다시 정함', () => {
  const { doc, view, el } = makeDoc();
  const observers = [];
  view.MutationObserver = class { constructor(fn) { this.fn = fn; this.opts = null; observers.push(this); } observe(target, opts) { this.target = target; this.opts = opts; } disconnect() { this.off = true; } };
  view.requestAnimationFrame = (fn) => { fn(); return 0; }; // 바로 그려요(시험)
  const band = el('div', { id: owner.NOTICE_ID }, el('button', {}));
  doc.body.append(band);
  const stop = owner.watchNoticeOwner(doc);
  const children = observers.find((o) => o.opts.childList);
  const attrs = observers.find((o) => o.opts.attributes);
  assert.deepEqual(children.opts, { childList: true }, '넣고 빼기는 body 바로 아래만(subtree 없음)');
  assert.equal(children.target, doc.body);
  assert.deepEqual(attrs.opts, { subtree: true, attributes: true, attributeFilter: ['aria-modal', 'inert'] }, '속성은 창 여닫기에 쓰는 둘만');
  // body 바로 아래에 붙는 창(Mac Modal·폰 Sheet): 붙으면 품고, 떨어지면 지움
  const sheet = el('div', { role: 'dialog', 'aria-modal': 'true' });
  doc.body.append(sheet);
  children.fn([{ type: 'childList' }]);
  assert.equal(sheet.getAttribute('aria-owns'), 'app-notice', 'body 에 붙은 창이 띠를 품음');
  sheet.setAttribute('inert', '');
  attrs.fn([{ type: 'attributes' }]);
  assert.equal(sheet.getAttribute('aria-owns'), null, '닫히는 중(inert)이면 놓음');
  sheet.remove();
  children.fn([{ type: 'childList' }]);
  // 앱 안 깊은 곳에 그리는 창(폰 밀려 들어온 화면): 열리면 포커스가 창 안으로 가니 focusin 으로 잡음
  const page = el('div', { role: 'dialog', 'aria-modal': 'true' }, el('input', {}));
  doc.body.append(el('div', { class: 'app' }, el('div', {}, page)));
  doc.fire('focusin');
  assert.equal(page.getAttribute('aria-owns'), 'app-notice', '앱 안 창이 열려 포커스가 들어가면 품음');
  stop();
  assert.ok(children.off && attrs.off, '멈추면 지켜보기를 끊음');
  assert.equal(page.getAttribute('aria-owns'), null);
  doc.fire('focusin');
  assert.equal(page.getAttribute('aria-owns'), null, '멈춘 뒤의 포커스 옮김은 무시');
});

test('띠 지켜보기: 멈추면 품은 표시를 지우고, DOM 없는 곳에서는 아무것도 하지 않음', () => {
  const { doc, el } = makeDoc();
  const modal = el('div', { role: 'dialog', 'aria-modal': 'true' });
  doc.body.append(el('div', { id: owner.NOTICE_ID }), modal);
  const stop = owner.watchNoticeOwner(doc);
  assert.equal(modal.getAttribute('aria-owns'), 'app-notice');
  stop();
  assert.equal(modal.getAttribute('aria-owns'), null);
  assert.doesNotThrow(() => owner.watchNoticeOwner({ nodeType: 9 })());
});

// 창(box)에 포커스 가둠·Esc 를 걸고 Tab 을 눌러 봐요.
async function withTrap(t, { band: withBand = true, shut = false, list = 0, x = false } = {}) {
  const { createRoot } = await import('react-dom/client');
  const { doc, view, el, key } = makeDoc();
  const before = { window: globalThis.window, document: globalThis.document, Node: globalThis.Node, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, IS_REACT_ACT_ENVIRONMENT: true });
  const opener = el('button', { id: 'opener' });
  const bandBtn = el('button', { class: 'app-notice-refresh' });
  const band = el('div', { id: owner.NOTICE_ID }, bandBtn);
  const a = el('input', {});
  const b = el('button', {});
  const off = el('button', { disabled: '' });
  const box = el('div', { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }, ...(shut ? [el('div', { inert: '' }, el('button', {}))] : []), a, off, b, ...(shut ? [el('div', { inert: '' }, el('button', {}))] : []));
  if (x) box.children.unshift(Object.assign(el('button', { class: 'modal-x', tabindex: '-1' }), { parentNode: box, classList: { contains: (c) => c === 'modal-x' } }));
  if (list) box.children = []; // 단축키 창처럼 닫기 하나와 스크롤되는 본문뿐인 창
  const text = Object.assign(el('div', { class: 'modal-body' }), { scrollHeight: list, clientHeight: 100 });
  if (list) box.append(el('div', {}, b), text);
  doc.body.append(opener, ...(withBand ? [band] : []), box);
  opener.focus();
  let closed = 0;
  function Trap() { ui.useFocusTrap({ current: box }); ui.useEscape(() => { closed += 1; }); return null; }
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const r = createRoot(container);
  await act(async () => r.render(h(Trap)));
  if (withBand) owner.syncNoticeOwner(doc);
  t.after(() => { for (const [k, v] of Object.entries({ window: before.window, document: before.document, Node: before.Node, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } });
  return { doc, el, key, opener, bandBtn, a, b, box, text, closed: () => closed, unmount: () => act(async () => r.unmount()) };
}

test('Mac 포커스 가둠: 창이 품은 띠의 [다시 시도]가 Tab 차례 맨 뒤(창 안 → 띠 → 창 안 처음, 낭독 순서와 같음)에 들고, Esc·닫을 때 돌려주기는 그대로', async (t) => {
  const w = await withTrap(t);
  assert.equal(w.doc.activeElement, w.a, '열면 처음 포커스는 창 안 첫 칸(띠가 아님)');
  w.doc.activeElement = w.b;
  let e = w.key('Tab');
  assert.ok(e.prevented);
  assert.equal(w.doc.activeElement, w.bandBtn, '창 안 마지막 → 띠 단추');
  e = w.key('Tab');
  assert.equal(w.doc.activeElement, w.a, '띠 단추 → 창 안 첫 칸(문서 순서의 창 밖 칸으로 새지 않음)');
  e = w.key('Tab', true);
  assert.equal(w.doc.activeElement, w.bandBtn, '창 안 첫 칸에서 Shift+Tab → 띠 단추');
  e = w.key('Tab', true);
  assert.equal(w.doc.activeElement, w.b, '띠 단추에서 Shift+Tab → 창 안 마지막');
  w.doc.activeElement = w.a;
  e = w.key('Tab');
  assert.ok(!e.prevented, '창 안 칸 사이는 브라우저 차례 그대로');
  w.doc.activeElement = w.opener;
  w.key('Tab');
  assert.equal(w.doc.activeElement, w.a, '창·띠 밖에 있던 포커스는 차례의 처음(창 안 첫 칸, 띠가 아님)으로');
  w.bandBtn.focus();
  w.key('Escape');
  assert.equal(w.closed(), 1, '띠 단추에 있어도 Esc 는 맨 위 창을 닫음');
  await w.unmount();
  assert.equal(w.doc.activeElement, w.opener, '닫히면 연 곳으로 포커스를 돌려줌');
});

test('Mac 포커스 가둠: 띠가 없으면(품지 않으면) 예전과 같이 창 안에서만 돎', async (t) => {
  const w = await withTrap(t, { band: false });
  assert.equal(w.box.getAttribute('aria-owns'), null);
  w.doc.activeElement = w.b;
  w.key('Tab');
  assert.equal(w.doc.activeElement, w.a, '마지막 → 처음');
  w.key('Tab', true);
  assert.equal(w.doc.activeElement, w.b, '처음 → 마지막');
  w.key('Escape');
  assert.equal(w.closed(), 1);
  await w.unmount();
  assert.equal(w.doc.activeElement, w.opener);
});

test('Mac 포커스 가둠: 확인 창의 첫 단추에서 Shift+Tab 은 Tab 이 서지 않는 닫기(×)로 새지 않고 끝 단추로', async (t) => {
  const w = await withTrap(t, { band: false, x: true });
  assert.equal(w.doc.activeElement, w.a);
  assert.ok(w.key('Tab', true).prevented, '창 밖으로 나가지 않음');
  assert.equal(w.doc.activeElement, w.b);
  w.key('Tab');
  assert.equal(w.doc.activeElement, w.a);
  await w.unmount();
});

test('Mac 포커스 가둠: 못 누르게 둔 칸(inert)의 단추는 처음 초점에도 Tab 차례에도 없음', async (t) => {
  const { el, doc } = makeDoc();
  const [x, y, z] = [el('button', {}), el('button', {}), el('input', {})];
  const box = el('div', {}, el('div', { inert: '' }, x), y, z, el('div', { inert: '' }, el('button', {})));
  doc.body.append(box);
  assert.deepEqual(owner.focusables(box), [y, z]);
  const w = await withTrap(t, { band: false, shut: true });
  assert.equal(w.doc.activeElement, w.a);
  w.doc.activeElement = w.b;
  w.key('Tab');
  assert.equal(w.doc.activeElement, w.a, '마지막 → 처음');
  w.key('Tab', true);
  assert.equal(w.doc.activeElement, w.b, '처음 → 마지막');
  await w.unmount();
});

test('띠가 사라질 때: 포커스가 띠 단추에 있었으면 품던 창의 첫 칸으로, 품은 창이 없으면 예전 그대로(body)', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const m = await mountMini(t, act);
  const notice = { kind: 'fail', tone: 'warn', text: '' };
  const make = (tag, attrs = {}) => { const n = m.doc.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const modal = make('div', { role: 'dialog', 'aria-modal': 'true', 'aria-owns': 'app-notice' });
  const close = make('button', { disabled: '' });
  const first = make('input');
  modal.appendChild(close);
  modal.appendChild(first);
  m.doc.body.appendChild(modal);
  await m.render(h(AppNotice, { notice, onRefresh() {} }));
  const refresh = m.container.querySelector('button');
  refresh.focus();
  await m.render(h(AppNotice, { notice: null, onRefresh() {} }));
  assert.equal(m.container.querySelector('button'), null, '띠가 사라짐');
  assert.equal(m.doc.activeElement, first, '품던 창의 첫 칸(꺼진 단추는 건너뜀)으로');

  // 품은 창이 없으면 옮기지 않음
  modal.removeAttribute('aria-owns');
  await m.render(h(AppNotice, { notice, onRefresh() {} }));
  m.container.querySelector('button').focus();
  await m.render(h(AppNotice, { notice: null, onRefresh() {} }));
  assert.equal(m.doc.activeElement, m.doc.body, '품은 창이 없으면 예전 그대로');

  // 포커스가 띠 밖이었으면 건드리지 않음
  modal.setAttribute('aria-owns', 'app-notice');
  await m.render(h(AppNotice, { notice, onRefresh() {} }));
  const other = make('button');
  m.doc.body.appendChild(other);
  other.focus();
  await m.render(h(AppNotice, { notice: null, onRefresh() {} }));
  assert.equal(m.doc.activeElement, other);
});

test('띠가 사라질 때 옮기는 첫 칸은 창이 열릴 때와 같은 규칙: 닫기(×)·도움말(?) 아이콘은 건너뛰고, data-autofocus 가 있으면 그곳', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const m = await mountMini(t, act);
  const notice = { kind: 'fail', tone: 'warn', text: '' };
  const make = (tag, attrs = {}) => { const n = m.doc.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const modal = make('div', { role: 'dialog', 'aria-modal': 'true', 'aria-owns': 'app-notice' });
  const x = make('button', { class: 'modal-x' });
  const help = make('button', { class: 'help-icon' });
  const first = make('input');
  const auto = make('button', { 'data-autofocus': '' });
  modal.appendChild(x);
  modal.appendChild(help);
  modal.appendChild(first);
  m.doc.body.appendChild(modal);
  await m.render(h(AppNotice, { notice, onRefresh() {} }));
  m.container.querySelector('button').focus();
  await m.render(h(AppNotice, { notice: null, onRefresh() {} }));
  assert.equal(m.doc.activeElement, first, '× 닫기·도움말 아이콘이 아니라 첫 입력칸으로');

  modal.appendChild(auto);
  await m.render(h(AppNotice, { notice, onRefresh() {} }));
  m.container.querySelector('button').focus();
  await m.render(h(AppNotice, { notice: null, onRefresh() {} }));
  assert.equal(m.doc.activeElement, auto, 'data-autofocus 가 있으면 그곳으로');
});

test('띠는 Mac·폰이 같은 부품(AppNotice)으로 그리고, 띠에 id 를 주어 창이 품을 수 있게 함', () => {
  const src = fs.readFileSync(new URL('app/src/components/AppNotice.jsx', root), 'utf8');
  assert.match(src, /<div ref=\{band\} id=\{NOTICE_ID\} className=\{`app-notice /);
  assert.match(src, /watchNoticeOwner\(document\)/);
  assert.match(fs.readFileSync(new URL('mobile/src/ui/MobileApp.jsx', root), 'utf8'), /import AppNotice from '@app\/components\/AppNotice\.jsx'/);
});

test('Mac 포커스 가둠: 스크롤되는 본문(단축키 창)이나 창 자체에 초점이 있어도 Tab 이 창 밖으로 나가지 않음', async (t) => {
  const w = await withTrap(t, { band: false, list: 900 });
  w.text.focus();
  let e = w.key('Tab');
  assert.ok(e.prevented);
  assert.equal(w.doc.activeElement, w.b, '본문 → 닫기');
  e = w.key('Tab');
  assert.ok(!e.prevented, '닫기 → 본문은 브라우저 차례 그대로(글쇠로 끝까지 읽게)');
  e = w.key('Tab', true);
  assert.equal(w.doc.activeElement, w.text, '닫기에서 Shift+Tab → 본문');
  w.box.focus();
  e = w.key('Tab', true);
  assert.ok(e.prevented);
  assert.equal(w.doc.activeElement, w.text, '창 자체에서 Shift+Tab → 끝');
  w.box.focus();
  assert.ok(!w.key('Tab').prevented, '창 자체에서 Tab 은 안의 첫 칸으로 저절로 감');
  await w.unmount();
  // 본문이 다 보이면(스크롤 없음) 차례는 닫기 하나뿐
  const short = await withTrap(t, { band: false, list: 100 });
  short.text.focus();
  short.key('Tab');
  assert.equal(short.doc.activeElement, short.b);
  assert.ok(short.key('Tab').prevented);
  assert.equal(short.doc.activeElement, short.b);
  await short.unmount();
});

test('맨 위 창: 나중에 붙은 설정이 사진 위, 먼저 떠 있던 확인 창은 늘 맨 위', async (t) => {
  const { doc, el } = makeDoc();
  const win = () => el('div', { role: 'dialog', 'aria-modal': 'true' });
  const [ask, photo, page] = [win(), win(), win()];
  doc.body.append(el('div', { class: 'overlay confirm' }, ask), el('div', { class: 'overlay' }, photo));
  assert.equal(owner.topModal(doc), ask);
  doc.body.append(page);
  assert.equal(owner.topModal(doc), ask);
  ask.parentNode.remove();
  assert.equal(owner.topModal(doc), page);
  // 가둠도 같은 규칙: 확인 창 안에서는 뒤에 붙은 설정이 Tab 을 데려가지 않음
  const w = await withTrap(t, { band: false });
  const wrap = w.el('div', { class: 'overlay confirm' });
  w.box.remove();
  wrap.append(w.box);
  const later = w.el('div', { role: 'dialog' }, w.el('button', {}));
  w.doc.body.append(wrap, later);
  assert.equal(owner.topBox([later, w.box]), w.box);
  assert.equal(owner.topBox([w.box, later]), w.box);
  await w.unmount();
});
