// 통합 검색창 막대(lib/busyBar.js) 검토 뒤 고친 것을 실제 React 로 그려 확인해요(작은 가짜 DOM, agentPaneRace.test.mjs 와 같은 틀).
// - 숨은 채 마운트된 에이전트 목록은 목록을 읽지 않으니 위 막대에 표를 올리지 않아요(막대가 멈추지 않고 흐르던 결함).
// - 위 막대가 없는 창(따로 띄운 창)은 목록 머리 아래 예전 막대를 그려요.
// - ⌘K 에서 늦게 온 작업 기록 결과가 고른 줄 위에 끼어도 고른 줄은 그대로예요(기록으로만 맞은 작업은 이름으로 맞은 작업 뒤, 서비스 봇 묶음 위에 붙어요).
// - 따로 띄운 창에서도 ⌘K 로 작업을 찾아 열 수 있고, Home 이 아직 없을 때 맡긴 자리 옮김은 Home 이 마운트될 때 가져가요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JUMP_KEEP_MS, jumpBox, openAgentTask } from '../src/lib/agentJump.js';
import { contentSearchOn, pickAt } from '../src/lib/paletteGroups.js';
import { listReadWanted } from '../src/lib/loadPhase.js';

const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-refresh-bar-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

class El {
  constructor(tag, doc) { this.tagName = String(tag).toUpperCase(); this.nodeName = this.tagName; this.nodeType = 1; this.namespaceURI = 'http://www.w3.org/1999/xhtml'; this.ownerDocument = doc; this.childNodes = []; this.parentNode = null; this.attrs = {}; this.dataset = {}; this.style = { setProperty() {}, removeProperty() {} }; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; this.offsetWidth = 0; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes.at(-1) || null; }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get nextElementSibling() { const s = this.parentNode?.childNodes || []; return s.slice(s.indexOf(this) + 1).find((c) => c.nodeType === 1) || null; }
  get classList() { const el = this; return { contains: (c) => String(el.className || el.attrs.class || '').split(/\s+/).includes(c), add() {}, remove() {}, toggle() {} }; }
  appendChild(c) { c.parentNode?.removeChild(c); this.childNodes.push(c); c.parentNode = this; return c; }
  insertBefore(c, ref) { c.parentNode?.removeChild(c); const i = this.childNodes.indexOf(ref); this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c); c.parentNode = this; return c; }
  removeChild(c) { this.childNodes = this.childNodes.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener() {}
  removeEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest() { return null; }
  contains(x) { for (let n = x; n; n = n.parentNode) if (n === this) return true; return false; }
  remove() { this.parentNode?.removeChild(this); }
  focus() {}
  blur() {}
  scrollIntoView() {}
  scrollTo() {}
  getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  animate() { return { finished: Promise.resolve(), cancel() {}, onfinish: null }; }
  getAnimations() { return []; }
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(this.ownerDocument.createTextNode(String(v))); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
}
const find = (node, ok) => { if (ok(node)) return node; for (const c of node.childNodes || []) { const hit = find(c, ok); if (hit) return hit; } return null; };
const findAll = (node, ok, out = []) => { if (ok(node)) out.push(node); for (const c of node.childNodes || []) findAll(c, ok, out); return out; };
const cls = (el) => String(el?.className ?? el?.attrs?.class ?? '');
const hasClass = (c) => (x) => x.nodeType === 1 && cls(x).split(/\s+/).includes(c);
const propsOf = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let mod; // 한 묶음으로 만들어 막대 모듈(busyBar)을 화면과 시험이 같이 써요
let React; let act; let createRoot; let doc;
let restore = () => {};
after(() => restore());
await (async () => {
  doc = { nodeType: 9, visibilityState: 'visible', activeElement: null, body: null, addEventListener() {}, removeEventListener() {}, hasFocus: () => true, querySelector: () => null, querySelectorAll: () => [] };
  doc.createElement = (tag) => new El(tag, doc);
  doc.createElementNS = (ns, tag) => Object.assign(new El(tag, doc), { namespaceURI: ns });
  doc.createTextNode = (text) => ({ nodeType: 3, nodeName: '#text', nodeValue: text, parentNode: null, get textContent() { return this.nodeValue; } });
  doc.documentElement = new El('html', doc);
  doc.body = new El('body', doc);
  const store = new Map();
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: (id) => clearTimeout(id), getComputedStyle: () => ({ getPropertyValue: () => '' }), innerWidth: 1280, innerHeight: 800,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }, room: {} };
  doc.defaultView = view;
  class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  Object.assign(view, { ResizeObserver: Observer, MutationObserver: Observer, IntersectionObserver: Observer, HTMLElement: El, Element: El, Node: El, setTimeout, clearTimeout, setInterval, clearInterval });
  const globals = { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: view.requestAnimationFrame, cancelAnimationFrame: view.cancelAnimationFrame, localStorage: view.localStorage,
    getComputedStyle: view.getComputedStyle, matchMedia: view.matchMedia, ResizeObserver: Observer, MutationObserver: Observer, IntersectionObserver: Observer, HTMLElement: El, Element: El, innerWidth: 1280, innerHeight: 800 };
  const keep = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  restore = () => {
    for (const [k, d] of Object.entries(keep)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  };
  const src = (p) => JSON.stringify(fileURLToPath(new URL(`../src/${p}`, import.meta.url)));
  const entry = join(workDir, 'entry.jsx');
  writeFileSync(entry, [
    `export { SessionList } from ${src('components/Home.jsx')};`,
    `export { default as SearchPalette } from ${src('dialogs/SearchPalette.jsx')};`,
    `export { busyCount, hostBar, resetBusyBar } from ${src('lib/busyBar.js')};`,
  ].join('\n'));
  const outfile = join(workDir, 'bundle.mjs');
  await build({ entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl', '.css': 'empty', '.woff2': 'dataurl' } });
  mod = await import(pathToFileURL(outfile).href);
  ({ default: React, act } = await import('react'));
  ({ createRoot } = await import('react-dom/client'));
})();

const mount = async (el) => {
  const container = new El('div', doc);
  doc.body.appendChild(container);
  const root = createRoot(container);
  try { await act(async () => root.render(el)); } catch (e) { if (process.env.REFBAR_DEBUG) console.error(e.errors || e); throw e; }
  return { container, root, render: (next) => act(async () => root.render(next)), unmount: () => act(async () => root.unmount()) };
};

test('숨은 채 마운트된 에이전트 목록(읽지 않는 화면)은 data 가 없어도 위 막대에 표를 올리지 않아요', async () => {
  mod.resetBusyBar();
  const unhost = mod.hostBar(); // 주 창: 위 막대가 있음
  const base = { data: null, reading: false, onPick() {}, onJump() {}, onNew() {}, onRefresh: async () => {}, onToast() {} };
  const view = await mount(React.createElement(mod.SessionList, { ...base, wanted: false }));
  assert.equal(mod.busyCount(), 0, '다른 화면을 보는 동안 마운트된 목록: 표 없음');
  await view.render(React.createElement(mod.SessionList, { ...base, wanted: true }));
  assert.equal(mod.busyCount(), 1, '목록을 읽는 화면이 되면 처음 불러오기 표 하나');
  await view.render(React.createElement(mod.SessionList, { ...base, wanted: true, data: { rows: [] } }));
  assert.equal(mod.busyCount(), 0, '받으면 표를 내림');
  await view.render(React.createElement(mod.SessionList, { ...base, wanted: false, data: { rows: [] }, reading: true }));
  assert.equal(mod.busyCount(), 1, '실제로 다시 읽는 중(reading)이면 표');
  await view.unmount();
  assert.equal(mod.busyCount(), 0);
  unhost();
  // Home 의 목록 읽기 효과와 표가 같은 조건을 써요
  assert.equal(listReadWanted({ deskVisible: false, listSlot: true, listShown: false }), false);
  assert.equal(listReadWanted({ deskVisible: false, listSlot: true, listShown: true }), true);
  assert.equal(listReadWanted({ deskVisible: true }), true);
});

test('위 막대가 없는 창(따로 띄운 창): 표를 올리지 않고 목록 머리 아래 예전 막대가 다시 읽는 동안 켜져요', async () => {
  mod.resetBusyBar(); // 막대 자리 없음
  const base = { data: { rows: [] }, wanted: true, onPick() {}, onJump() {}, onNew() {}, onRefresh: async () => {}, onToast() {} };
  const view = await mount(React.createElement(mod.SessionList, { ...base, reading: false }));
  const bar = () => find(view.container, hasClass('load-bar'));
  assert.ok(bar(), '머리 아래 막대 자리가 있음');
  assert.ok(!hasClass('on')(bar()));
  await view.render(React.createElement(mod.SessionList, { ...base, reading: true }));
  await act(async () => { await sleep(380); }); // 저절로 하는 읽기: 300ms 뒤 보임
  assert.ok(hasClass('on')(bar()), '다시 읽는 동안 머리 아래 막대가 흘러요');
  assert.equal(mod.busyCount(), 0, '위 막대 표는 올리지 않음');
  await view.unmount();
  // 주 창(막대 자리 있음)에는 머리 아래 막대가 없어요
  const unhost = mod.hostBar();
  const main = await mount(React.createElement(mod.SessionList, { ...base, reading: true }));
  assert.equal(find(main.container, hasClass('load-bar')), null);
  assert.equal(mod.busyCount(), 1);
  await main.unmount();
  unhost();
});

test('⌘K: 늦게 온 작업 기록 결과가 끼어도 ↓ 로 고른 줄이 그대로예요(기록으로만 맞은 작업은 이름으로 맞은 작업 뒤에)', async () => {
  mod.resetBusyBar();
  const rows = [
    { key: 'k-a', name: '배포 체크리스트', cwd: '/w/shop', ai: 'claude', at: Date.now() },
    { key: 'k-b', name: '결제 정리 1', cwd: '/w/shop', ai: 'claude', at: Date.now() },
    { key: 'k-c', name: '결제 정리 2', cwd: '/w/shop', ai: 'claude', at: Date.now() },
  ];
  let answer = null;
  window.room = {
    soloList: async () => ({ rows }),
    soloContentSearch: (q) => new Promise((resolve) => { answer = () => resolve({ hits: [{ key: 'k-a', entryId: 'e1', snippet: `${q} 재시도` }], busy: false, done: true }); }),
    askStatus: async () => null, searchStatus: async () => null, onEvent: () => () => {}, searchMessages: async () => ({ hits: [] }),
  };
  const picked = [];
  const view = await mount(React.createElement(mod.SearchPalette, { rooms: [], space: null, onClose() {}, onOpen() {}, agentScope: true, onAgent: (row) => picked.push(row.key) }));
  await act(async () => { await sleep(0); });
  const input = find(view.container, (x) => x.tagName === 'INPUT');
  await act(async () => propsOf(input).onChange({ target: { value: '결제' } }));
  const on = () => find(view.container, (x) => x.tagName === 'BUTTON' && hasClass('palette-item')(x) && hasClass('on')(x))?.textContent || '';
  assert.match(on(), /결제 정리 1/, '처음에는 맨 위 줄');
  await act(async () => propsOf(input).onKeyDown({ key: 'ArrowDown', preventDefault() {}, nativeEvent: {} }));
  assert.match(on(), /결제 정리 2/);
  await act(async () => { await sleep(300); }); // 기록 찾기(250ms 뒤 부름)
  assert.ok(answer, '작업 범위에서는 작업 기록을 찾아요');
  await act(async () => { answer(); await sleep(0); });
  const titles = findAll(view.container, (x) => x.tagName === 'BUTTON' && hasClass('palette-item')(x)).map((x) => x.textContent);
  assert.equal(titles.length, 3, '기록으로 맞은 작업이 끼었어요');
  assert.match(titles.at(-1), /배포 체크리스트/, '기록으로만 맞은 작업은 이름으로 맞은 작업 뒤에');
  assert.match(on(), /결제 정리 2/, '고른 줄은 그대로');
  await act(async () => propsOf(input).onKeyDown({ key: 'Enter', preventDefault() {}, nativeEvent: {} }));
  assert.deepEqual(picked, ['k-c']);
  await view.unmount();
});

test('⌘K 전체: 늦게 온 작업 기록 결과가 고른 줄(아래 서비스 봇 줄) 위에 끼어도 고른 줄이 그대로예요', async () => {
  mod.resetBusyBar();
  const rows = [
    { key: 'k-a', name: '배포 체크리스트', cwd: '/w/shop', ai: 'claude', at: Date.now() },
    { key: 'k-b', name: '결제 정리', cwd: '/w/shop', ai: 'claude', at: Date.now() },
  ];
  let answer = null;
  window.room = {
    soloList: async () => ({ rows }),
    soloContentSearch: (q) => new Promise((resolve) => { answer = () => resolve({ hits: [{ key: 'k-a', entryId: 'e1', snippet: `${q} 재시도` }], busy: false, done: true }); }),
    askStatus: async () => null, searchStatus: async () => null, onEvent: () => () => {}, searchMessages: async () => ({ hits: [] }),
  };
  const bots = [{ id: 7, name: '결제 봇', handle: 'pay' }];
  const picked = [];
  const view = await mount(React.createElement(mod.SearchPalette, { rooms: [], space: null, onClose() {}, onOpen() {}, onAgent: (row) => picked.push(row.key), bots, onBot: (id) => picked.push(`bot:${id}`) }));
  await act(async () => { await sleep(0); });
  const input = find(view.container, (x) => x.tagName === 'INPUT');
  await act(async () => propsOf(input).onChange({ target: { value: '결제' } }));
  const on = () => find(view.container, (x) => x.tagName === 'BUTTON' && hasClass('palette-item')(x) && hasClass('on')(x))?.textContent || '';
  for (let i = 0; i < 6 && !/결제 봇/.test(on()); i += 1) await act(async () => propsOf(input).onKeyDown({ key: 'ArrowDown', preventDefault() {}, nativeEvent: {} }));
  assert.match(on(), /결제 봇/, '아래 서비스 봇 줄을 골랐어요');
  const before = findAll(view.container, (x) => x.tagName === 'BUTTON' && hasClass('palette-item')(x)).map((x) => x.textContent);
  await act(async () => { await sleep(300); }); // 기록 찾기(250ms 뒤 부름)
  assert.ok(answer, '이름으로 맞는 작업이 있으면 작업 기록도 찾아요');
  await act(async () => { answer(); await sleep(0); });
  const titles = findAll(view.container, (x) => x.tagName === 'BUTTON' && hasClass('palette-item')(x)).map((x) => x.textContent);
  const at = (list) => list.findIndex((x) => /결제 봇/.test(x));
  assert.ok(titles.some((x) => /배포 체크리스트/.test(x)), '기록으로 맞은 작업이 끼었어요');
  assert.ok(titles.findIndex((x) => /배포 체크리스트/.test(x)) < at(titles), '고른 줄 위에');
  assert.equal(at(titles), at(before) + 1, '고른 줄의 자리가 한 칸 밀렸어요');
  assert.match(on(), /결제 봇/, '고른 줄은 그대로');
  await act(async () => propsOf(input).onKeyDown({ key: 'Enter', preventDefault() {}, nativeEvent: {} }));
  assert.deepEqual(picked, ['bot:7']);
  await view.unmount();
});

test('⌘K 전체: 이름으로 맞는 작업이 없으면 기록을 찾지 않고 \'작업 기록에서 찾기\' 줄로 범위 칩을 켜요', async () => {
  mod.resetBusyBar();
  let calls = 0;
  window.room = {
    soloList: async () => ({ rows: [{ key: 'k-a', name: '배포 체크리스트', cwd: '/w/shop', ai: 'claude' }] }),
    soloContentSearch: async () => { calls += 1; return { hits: [], busy: false, done: true }; },
    askStatus: async () => null, searchStatus: async () => null, onEvent: () => () => {}, searchMessages: async () => ({ hits: [] }),
  };
  const view = await mount(React.createElement(mod.SearchPalette, { rooms: [], space: null, onClose() {}, onOpen() {}, onAgent() {} }));
  await act(async () => { await sleep(0); });
  const input = find(view.container, (x) => x.tagName === 'INPUT');
  await act(async () => propsOf(input).onChange({ target: { value: '재시도' } }));
  await act(async () => { await sleep(300); });
  assert.equal(calls, 0, '채널·메시지만 찾는 입력에는 기록 색인을 깨우지 않음');
  const row = find(view.container, (x) => x.tagName === 'BUTTON' && /작업 기록에서 ‘재시도’ 찾기/.test(x.textContent));
  assert.ok(row, '작업 기록에서 찾기 줄');
  assert.equal(find(view.container, hasClass('agent-scope')), null);
  await act(async () => propsOf(row).onClick());
  assert.ok(find(view.container, hasClass('agent-scope')), '같은 검색어로 에이전트 작업 범위 칩');
  assert.equal(propsOf(input).value, '재시도');
  await act(async () => { await sleep(300); });
  assert.equal(calls, 1, '범위 칩을 켜면 기록을 찾아요');
  await view.unmount();
  // 순수 조건
  assert.equal(contentSearchOn({ inAgents: false, query: '재시도', nameHits: 0 }), false);
  assert.equal(contentSearchOn({ inAgents: false, query: '결제', nameHits: 2 }), true);
  assert.equal(contentSearchOn({ inAgents: false, query: '결', nameHits: 2 }), false, '전체에서는 두 글자부터');
  assert.equal(contentSearchOn({ inAgents: true, query: '결' }), true, '작업 범위에서는 한 글자부터');
  assert.equal(contentSearchOn({ inAgents: true, query: 'ㄱ' }), false, '치는 중인 낱자 하나는 아님');
});

test('⌘K: 받지 않은 채널 찾기가 실패하면 "결과가 없어요" 대신 실패 하나와 다시 시도를 보이고, 다시 하면 그 채널이 나와요', async () => {
  mod.resetBusyBar();
  window.room = {
    soloList: async () => ({ rows: [] }), soloContentSearch: async () => ({ hits: [], busy: false, done: true }),
    askStatus: async () => null, searchStatus: async () => null, onEvent: () => () => {}, searchMessages: async () => [],
  };
  let down = true; let calls = 0;
  const findRooms = async () => { calls += 1; await sleep(60); if (down) throw new Error('offline'); return [{ id: 77, title: '전사 공지', memberCount: 3 }]; };
  const quiet = console.error; console.error = () => {};
  const view = await mount(React.createElement(mod.SearchPalette, { rooms: [], space: null, onClose() {}, onOpen() {}, onAgent() {}, findRooms }));
  const none = () => find(view.container, hasClass('none'));
  try {
    const input = find(view.container, (x) => x.tagName === 'INPUT');
    await act(async () => propsOf(input).onChange({ target: { value: '전사' } }));
    await act(async () => { await sleep(230); });
    assert.ok(!none(), '채널을 아직 찾는 중에는 없다고 하지 않음');
    await act(async () => { await sleep(150); });
    assert.match(view.container.textContent, /채널을 검색하지 못했어요/);
    assert.ok(!none());
    assert.equal(findAll(view.container, hasClass('palette-fail')).length, 1);
    down = false;
    const retry = find(find(view.container, hasClass('palette-fail')), (x) => x.tagName === 'BUTTON');
    await act(async () => { propsOf(retry).onClick({}); });
    await act(async () => { await sleep(700); });
    assert.equal(calls, 2);
    assert.match(view.container.textContent, /전사 공지/);
    assert.ok(!find(view.container, hasClass('palette-fail')));
  } finally { console.error = quiet; await view.unmount(); }
});

test('따로 띄운 창도 ⌘K 로 작업을 열어요: 그 창의 작업 화면으로, 주 창은 작업 책상으로', async () => {
  const calls = [];
  const deps = (popout) => ({ popout, openAi: () => calls.push('ai'), allowHome: async () => {}, notify: () => {}, showDesk: () => calls.push('desk'), goHome: () => calls.push('home'), setKey: (k) => calls.push(`key:${k}`), jumps: jumpBox() });
  await openAgentTask({ key: 'k1' }, null, deps(true));
  assert.deepEqual(calls, ['desk', 'key:k1'], '따로 띄운 창: goHome(주 창 전용)을 부르지 않고 그 창의 작업 화면을 엶');
  calls.length = 0;
  await openAgentTask({ key: 'k2' }, undefined, deps(false));
  assert.deepEqual(calls, ['home', 'key:k2']);
});

test('Home 이 아직 없을 때 보낸 자리 옮김은 맡겨 두었다가 Home 이 마운트될 때 가져가요', () => {
  const box = jumpBox();
  const jump = { key: 'k1', entryId: 'e1', query: '결제', n: 1 };
  box.send(jump);
  assert.deepEqual(box.pending, jump);
  const got = [];
  const detach = box.attach((j) => got.push(j));
  assert.deepEqual(got, [jump], '마운트할 때 맡겨 둔 것을 받음');
  assert.equal(box.pending, null);
  box.send(null);
  assert.deepEqual(got, [jump, null], '마운트된 뒤에는 바로 넘김');
  detach();
  box.send(jump);
  assert.deepEqual(got.length, 2, '떼어 낸 뒤에는 다시 맡겨 둠');
  assert.deepEqual(box.pending, jump);
});

test('사람이 시킨 읽기(당기기·⌘R)만 막대를 바로 보이고 화면 읽기에 알려요, 저절로 하는 읽기는 300ms 뒤·조용히', async () => {
  const { busyFlags, holdBusy, resetBusyBar } = await import('../src/lib/busyBar.js');
  const { shownWhile, SHOWN_IDLE } = await import('../src/lib/loadPhase.js');
  resetBusyBar();
  const auto = holdBusy();
  assert.equal(busyFlags(), 1, '읽는 중만');
  const human = holdBusy({ announce: true, now: true });
  assert.equal(busyFlags(), 7, '읽는 중 + 알림 + 바로');
  human();
  assert.equal(busyFlags(), 1);
  auto();
  assert.equal(busyFlags(), 0);
  // 바로(delay 0)는 그 자리에서 보이고, 저절로(300ms)는 아직 안 보여요. 보이면 둘 다 500ms 는 남아요.
  assert.equal(shownWhile(SHOWN_IDLE, { active: true, now: 1000, delay: 0 }).shown, true);
  assert.equal(shownWhile(SHOWN_IDLE, { active: true, now: 1000 }).shown, false);
  const on = shownWhile(SHOWN_IDLE, { active: true, now: 1000, delay: 0 });
  assert.equal(shownWhile(on, { active: false, now: 1100, delay: 0 }).shown, true, '최소 500ms');
  assert.equal(shownWhile(on, { active: false, now: 1600, delay: 0 }).shown, false);
});

test('⌘K 고른 줄이 다음 결과에서 빠지면: 같은 묶음의 첫 줄, 묶음도 없으면 전 번호에 가장 가까운 줄(맨 위 AI에게 묻기로 튀지 않게)', () => {
  const items = [{ key: 'a1', type: 'ask' }, { key: 'rX', type: 'room' }, { key: 'g1', type: 'agent' }, { key: 'g2', type: 'agent' }, { key: 'h', type: 'history' }, { key: 'xA', type: 'act' }];
  assert.equal(pickAt(items, null), 0, '고른 적이 없으면 맨 위');
  assert.equal(pickAt(items, { key: 'g2', type: 'agent', index: 1 }), 3, '그 줄이 있으면 열쇠로');
  assert.equal(pickAt(items, { key: 'g9', type: 'agent', index: 5 }), 2, '빠졌으면 같은 묶음의 첫 줄');
  assert.equal(pickAt(items.filter((it) => it.type !== 'agent'), { key: 'g9', type: 'agent', index: 5 }), 2, "'작업 기록에서 찾기' 줄도 에이전트 작업 묶음");
  const noGroup = [{ key: 'a1', type: 'ask' }, { key: 'm1', type: 'msg' }, { key: 'm2', type: 'msg' }, { key: 'xA', type: 'act' }];
  assert.equal(pickAt(noGroup, { key: 'b1', type: 'bot', index: 2 }), 2, '묶음이 없으면 전 번호 그 자리');
  assert.equal(pickAt(noGroup, { key: 'b1', type: 'bot', index: 9 }), 3, '전 번호가 넘치면 마지막 줄');
  assert.equal(pickAt([], { key: 'b1', type: 'bot', index: 2 }), 0);
  // [n개 더 보기]를 누르면 그 줄이 사라지고 그 자리에 펼친 첫 줄이 와요. 같은 종류(다른 묶음의 더 보기)로 건너뛰지 않아요
  const open = [{ key: 'r8', type: 'room' }, { key: 'r9', type: 'room' }, { key: 'd8', type: 'room' }, { key: '+dm', type: 'more' }];
  assert.equal(pickAt(open, { key: '+channel', type: 'more', index: 1 }), 1);
});

test('맡겨 둔 자리 옮김은 5초가 지나면 버려요(한참 뒤 다른 길로 연 작업이 엉뚱하게 옮겨 가지 않게)', () => {
  let t = 1000;
  const box = jumpBox({ now: () => t });
  box.send({ key: 'k1', entryId: 'e1', query: '결제', n: 1 });
  t += JUMP_KEEP_MS + 1;
  assert.equal(box.pending, null);
  const got = [];
  box.attach((j) => got.push(j));
  assert.deepEqual(got, [], '오래된 것은 넘기지 않음');
  const box2 = jumpBox({ now: () => t });
  box2.send({ key: 'k2', n: 2 });
  t += JUMP_KEEP_MS - 1;
  const got2 = [];
  box2.attach((j) => got2.push(j));
  assert.deepEqual(got2, [{ key: 'k2', n: 2 }], '5초 안이면 넘김');
});

test('작업 공간 탭·채널 작업 공간 패널도 보이는 칸만 처음 기록 받기를 위 막대에 올려요', () => {
  const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  assert.match(read('components/WorkspaceTab.jsx'), /<AiChat holdBar=\{visible\}/);
  assert.match(read('components/WorkspacePanel.jsx'), /<AiChat holdBar=\{visible\}/);
  const home = read('components/Home.jsx');
  assert.match(home, /workspaceTab\(tab, rows\.find\(r => r\.key === tab\.id\)\.channel, focused, shown && !deskCovered\)/);
  assert.match(home, /renderWorkspace=\{\(channel\) => workspaceTab\(tab, channel, focused, shown && !deskCovered\)\}/);
  const app = read('App.jsx');
  assert.match(app, /<AiPanel visible=\{!homeShown\}/);
  assert.match(app, /<PreviewAiPanel visible=\{!!view\.chat\}/);
});
