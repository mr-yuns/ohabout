// 직접 고른 강조색: 색 고르개(네이티브 색 패널)를 연 채로, 또는 16진 값을 쓰다가 확정(change·Enter·blur) 없이 메뉴·설정을 닫으면
// 화면에는 새 색이 남는데 저장되지 않아, 앱을 다시 켜면 이전 색이 골라져 있었어요(소유자 보고 2026-12-18, Mac 1.0.89).
// 고르개가 닫힐 때(부품이 사라질 때) 화면에 보이던 미리보기를 저장해요. 실제 React 로 그리고 지워 봅니다(작은 가짜 DOM).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-accent-commit-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

// React DOM 이 그리고 지우는 데 쓰는 만큼만 흉내 낸 요소
class El {
  constructor(tag, doc) { this.tagName = String(tag).toUpperCase(); this.nodeName = this.tagName; this.nodeType = 1; this.namespaceURI = 'http://www.w3.org/1999/xhtml'; this.ownerDocument = doc; this.childNodes = []; this.parentNode = null; this.attrs = {}; this.listeners = {}; this.dataset = {}; this.style = { setProperty() {}, removeProperty() {} }; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes.at(-1) || null; }
  appendChild(c) { c.parentNode?.removeChild(c); this.childNodes.push(c); c.parentNode = this; return c; }
  insertBefore(c, ref) { c.parentNode?.removeChild(c); const i = this.childNodes.indexOf(ref); this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c); c.parentNode = this; return c; }
  removeChild(c) { this.childNodes = this.childNodes.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(type, fn) { (this.listeners[type] ||= new Set()).add(fn); }
  removeEventListener(type, fn) { this.listeners[type]?.delete(fn); }
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(this.ownerDocument.createTextNode(String(v))); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
}
const find = (node, test) => { if (test(node)) return node; for (const c of node.childNodes || []) { const hit = find(c, test); if (hit) return hit; } return null; };
const propsOf = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];

async function setup(t) {
  const doc = { nodeType: 9, activeElement: null, body: null, addEventListener() {}, removeEventListener() {} };
  doc.createElement = (tag) => new El(tag, doc);
  doc.createTextNode = (text) => ({ nodeType: 3, nodeName: '#text', nodeValue: text, parentNode: null, get textContent() { return this.nodeValue; } });
  doc.documentElement = new El('html', doc);
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
  doc.defaultView = view;
  const before = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => { for (const [k, v] of Object.entries({ window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } });
  const outfile = join(workDir, `ThemePicker-${Math.random().toString(36).slice(2)}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL('../src/components/ThemePicker.jsx', import.meta.url))], outfile, bundle: true, format: 'esm', platform: 'node',
    external: ['react', 'react-dom'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  const { AccentPicker } = await import(pathToFileURL(outfile).href);
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const container = new El('div', doc);
  const root = createRoot(container);
  return { React, act, root, container, AccentPicker };
}

test('색 고르개로 미리 본 색은 확정(change) 없이 고르개를 닫아도 저장됨', async (t) => {
  const { React, act, root, container, AccentPicker } = await setup(t);
  const saved = [];
  await act(async () => root.render(React.createElement(AccentPicker, { value: 'custom', custom: '#8a5a2b', onChange: (p) => saved.push(p) })));
  const picker = find(container, (n) => n.tagName === 'INPUT' && n.type === 'color');
  assert.ok(picker, '직접 선택면 색 고르개가 보임');
  // 색 패널에서 끄는 동안(input 이벤트): 화면에만 미리 보이고 아직 저장하지 않음
  await act(async () => { for (const c of ['#2255aa', '#3366ff']) propsOf(picker).onChange({ target: { value: c } }); });
  assert.deepEqual(saved, [], '끄는 동안에는 저장하지 않음(서버 설정 저장에 분당 한도)');
  // 색 패널을 닫기 전에 메뉴·설정을 닫음 → change 가 오지 않음
  await act(async () => root.render(null));
  assert.deepEqual(saved, [{ accent: 'custom', custom: '#3366ff' }], '닫힐 때 화면에 보이던 색을 저장');
});

test('16진 값을 쓰다가 Enter·칸 벗어나기 없이 닫아도 저장되고, 이미 확정했거나 미리보기가 없으면 다시 저장하지 않음', async (t) => {
  const { React, act, root, container, AccentPicker } = await setup(t);
  const saved = [];
  const draw = () => React.createElement(AccentPicker, { value: 'custom', custom: '#8a5a2b', onChange: (p) => saved.push(p) });
  await act(async () => root.render(draw()));
  const hex = () => find(container, (n) => n.tagName === 'INPUT' && (n.attrs.class || '').includes('accent-hex'));
  await act(async () => propsOf(hex()).onChange({ target: { value: '3366ff' } }));
  assert.deepEqual(saved, []);
  await act(async () => root.render(null));
  assert.deepEqual(saved, [{ accent: 'custom', custom: '#3366ff' }]);

  // 미리보기 없이 열었다 닫기: 저장하지 않음
  saved.length = 0;
  await act(async () => root.render(draw()));
  await act(async () => root.render(null));
  assert.deepEqual(saved, [], '고르지 않았으면 저장하지 않음');

  // 세 자리로 적음: 미리 보이지는 않지만 칸을 떠날 때처럼 저장. 색이 아닌 글이면 저장하지 않음
  for (const [text, want] of [['e0b', [{ accent: 'custom', custom: '#ee00bb' }]], ['e0', []], ['zzz', []]]) {
    saved.length = 0;
    await act(async () => root.render(draw()));
    await act(async () => propsOf(hex()).onChange({ target: { value: text } }));
    await act(async () => root.render(null));
    assert.deepEqual(saved, want, text);
  }
  saved.length = 0;

  // Enter 로 확정한 뒤 닫기: 한 번만 저장
  await act(async () => root.render(draw()));
  await act(async () => propsOf(hex()).onChange({ target: { value: '22aa55' } }));
  await act(async () => propsOf(hex()).onKeyDown({ key: 'Enter', preventDefault() {} }));
  await act(async () => root.render(null));
  assert.deepEqual(saved, [{ accent: 'custom', custom: '#22aa55' }], '확정한 값은 닫을 때 다시 저장하지 않음');
});

// 미리 본 뒤 기본 색을 고르고 닫으면 미리보기가 방금 고른 기본 색을 덮었어요.
test('미리 본 뒤 기본 색을 고르면 닫을 때 미리보기를 저장하지 않음', async (t) => {
  const { React, act, root, container, AccentPicker } = await setup(t);
  const saved = [];
  let value = 'custom';
  const draw = () => React.createElement(AccentPicker, { value, custom: '#8a5a2b', onChange: (p) => { saved.push(p); value = p.accent; } });
  await act(async () => root.render(draw()));
  const picker = find(container, (n) => n.tagName === 'INPUT' && n.type === 'color');
  await act(async () => propsOf(picker).onChange({ target: { value: '#3366ff' } }));
  const preset = find(container, (n) => n.tagName === 'BUTTON' && n.attrs.role === 'radio' && !(n.attrs.class || '').includes('accent-custom'));
  await act(async () => propsOf(preset).onClick());
  await act(async () => root.render(draw()));
  await act(async () => root.render(null));
  assert.equal(saved.length, 1, JSON.stringify(saved));
  assert.notEqual(saved[0].accent, 'custom');
});

// 한 번 눌러도 무지개만 있던 칸이 갈색이 되고, 고르기는 그 아래 작은 칸을 다시 눌러야 열렸어요(S2M-11).
test('[직접 선택]은 그 자리의 색 칸이 바로 받고, 고르기 전에는 앱 색이 그대로', async (t) => {
  const { React, act, root, container, AccentPicker } = await setup(t);
  const saved = [];
  const draw = (p) => React.createElement(AccentPicker, { value: 'blue', custom: '', onChange: (x) => saved.push(x), ...p });
  await act(async () => root.render(draw()));
  const well = () => find(container, (n) => n.tagName === 'INPUT' && n.type === 'color');
  assert.equal(well().attrs.role, 'radio');
  assert.match(well().parentNode.attrs.class, /accent-swatch accent-custom/, '견본에 겹친 칸');
  await act(async () => propsOf(well()).onClick({ preventDefault() {} }));
  assert.deepEqual(saved, [], '누르기만 해서는 저장하지 않음');
  const change = async (hex) => { well().value = hex; await act(async () => { for (const fn of well().listeners.change) fn(); }); };
  await change(propsOf(well()).value);
  assert.deepEqual(saved, [], '고르지 않고 닫음');
  await change('#3366FF');
  assert.deepEqual(saved, [{ accent: 'custom', custom: '#3366ff' }]);
  // 전에 고른 색이 있으면 누를 때 그 색으로 돌아가요. 방향키로 지나갈 때는 고르기를 열지 않아요.
  saved.length = 0;
  await act(async () => root.render(draw({ custom: '#3366ff' })));
  let stopped = 0;
  await act(async () => propsOf(well()).onClick({ preventDefault() { stopped += 1; } }));
  assert.deepEqual([saved, stopped], [[{ accent: 'custom', custom: '#3366ff' }], 0]);
  // 고르다가 확정 없이 닫아도 보이던 색을 저장
  saved.length = 0;
  await act(async () => propsOf(well()).onChange({ target: { value: '#22aa55' } }));
  await act(async () => root.render(null));
  assert.deepEqual(saved, [{ accent: 'custom', custom: '#22aa55' }]);
});

// 색 고르기 창이 하는 일 그대로: 끌면 칸의 값이 바뀌며 input 이 오고(그 뒤 React 는 부르는 쪽이 준 값으로 되돌려요), 닫으면 change 가 와요.
const dragger = (act, well) => ({
  drag: async (hex) => { well().value = hex; await act(async () => propsOf(well()).onChange({ target: { value: hex } })); well().value = propsOf(well()).value; },
  close: () => act(async () => { for (const fn of well().listeners.change) fn(); }),
});
test('끌고 닫은 색이 저장돼요: 전에 고른 색이 없을 때·있을 때, 마침 기본색일 때도. 도로 처음 색으로 돌리고(Esc) 닫으면 고른 것이 아님', async (t) => {
  const { React, act, root, container, AccentPicker } = await setup(t);
  const well = () => find(container, (n) => n.tagName === 'INPUT' && n.type === 'color');
  const { drag, close } = dragger(act, well);
  const saved = [];
  const draw = (p) => act(async () => root.render(React.createElement(AccentPicker, { key: JSON.stringify(p), onChange: (x) => saved.push(x), ...p })));
  for (const from of [{ value: 'blue', custom: '' }, { value: 'custom', custom: '#336699' }, { value: 'blue', custom: '#336699' }]) for (const hex of ['#22aa55', '#8a5a2b']) {
    await draw(from);
    saved.length = 0;
    await drag('#aa2266');
    await drag(hex);
    await close();
    assert.deepEqual(saved, [{ accent: 'custom', custom: hex }], JSON.stringify([from, hex]));
  }
  await draw({ value: 'blue', custom: '' });
  saved.length = 0;
  const opened = propsOf(well()).value;
  await drag('#aa2266');
  await drag(opened);
  await close();
  await act(async () => root.render(null));
  assert.deepEqual(saved, [], '고르지 않고 닫음');
});

test('폰 화면 설정도 같은 규칙: 고르개가 닫힐 때 미리보기를 저장함', () => {
  const me = readFileSync(new URL('../../mobile/src/ui/Me.jsx', import.meta.url), 'utf8');
  const page = me.slice(me.indexOf('export function DisplayPage'));
  // 적던 채로 나가는 것은 mobile/test/accent-leave.test.mjs 에서 화면을 그려 봐요
  assert.match(page, /const rest = live \|\| \(typed !== given\.current && typed\);\n\s*unsaved\.current = rest \? \(\) => pickCustom\(rest\) : null;\n\s*useEffect\(\(\) => \(\) => unsaved\.current\?\.\(\), \[\]\);/);
});
