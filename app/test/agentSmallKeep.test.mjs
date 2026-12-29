// 작은 불편(MA5c-21·22·24·26): 방식 물음 카드에서 고치던 글, 자주 쓰는 방식의 이름·지침, 가져오지 못한 작업을 그 줄에서 다시.
// 화면은 작은 문서 흉내 위에 실제로 그려요(agentKeepText.test.mjs 와 같은 틀). 모든 시험은 준비 뒤에 둬요.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';
import { createI18n, setLocale } from '../core/i18n/index.mjs';

setLocale('ko');
const ko = createI18n('ko').t;
const en = createI18n('en').t;
const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-agent-small-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = [];
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: {
    contents: `
export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client';
export { clearAiDrafts } from './src/components/AiChat.jsx';
export { default as MyStyleAsk, styleLine } from './src/components/MyStyleAsk.jsx';
export { default as MyStyleSettings } from './src/components/MyStyleSettings.jsx';
export { PresetCards, PresetSaveForm } from './src/components/Presets.jsx';
export { default as AgentImport } from './src/components/AgentImport.jsx';`, resolveDir: app, loader: 'jsx',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { value: '', setSelectionRange() {}, scrollIntoView() {}, getClientRects: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }), animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
const nothing = class { observe() {} disconnect() {} unobserve() {} };
const kept = new Map();
const localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } };
Object.assign(dom.view, {
  setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, dispatchEvent() {}, localStorage,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), innerWidth: 1280, innerHeight: 800, location: { href: 'http://localhost/' }, navigator: {},
});
dom.view.window = dom.view;
for (const [k, v] of Object.entries({
  window: dom.view, document: dom.doc, localStorage, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.view.requestAnimationFrame, cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '' }), ResizeObserver: nothing, MutationObserver: nothing, HTMLElement: class {}, Element: class {}, Node: class {},
})) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { React, act, createRoot, ...ui } = await import(pathToFileURL(out).href);
const h = React.createElement;
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
// 흉내 낸 문서는 '부모 자식' 고르기를 모르므로 한 단계씩 찾아요.
const find = (root, sel) => sel.split(' ').reduce((at, one) => at.flatMap((x) => [...x.querySelectorAll(one)]), [root]);
const all = (sel) => find(dom.doc.body, sel);
const text = () => dom.doc.body.textContent;
const wait = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const shown = new Set();
async function mount(el) {
  const root = createRoot(dom.container());
  const end = () => (shown.delete(end) ? act(async () => root.unmount()) : undefined);
  shown.add(end);
  await act(async () => root.render(el));
  await wait();
  return { draw: (next) => act(async () => root.render(next)), end };
}
const room = {};
dom.view.room = new Proxy(room, { get: (o, k) => (k in o ? o[k] : String(k).startsWith('on') ? () => () => {} : async () => []) });
afterEach(async () => { for (const end of [...shown]) await end(); ui.clearAiDrafts(); for (const k of Object.keys(room)) delete room[k]; });
const press = async (el) => { await act(async () => { await props(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el, nativeEvent: {} }); }); await wait(); };
const button = (label) => all('button').find((b) => b.textContent.startsWith(label));
const type = (el, value) => act(async () => props(el).onChange({ target: { value }, currentTarget: { value } }));

// ── 21 방식 물음 카드 ──
const item = (extra = {}) => ({ when: { stageRole: '', position: 'first' }, produceKind: '시안', deciderRole: '디자인', doneKind: '', ...extra });
const ask = (id = 'a1') => ({ id, rows: [{ fp: 'f1', item: item() }] });
const card = (o = {}) => h(ui.MyStyleAsk, { roomId: 7, flow: { myStyle: { ask: ask() } }, ...o });
const fields = () => [...all('.my-style-form input'), ...all('.my-style-edit input')];
const edit = () => all('button').find((b) => /수정$/.test(props(b)['aria-label'] || ''));

test('21 고치던 글은 다른 탭에 다녀와도 남고, 다른 물음과 다음 계정에는 보이지 않아요', async () => {
  let m = await mount(card());
  await press(edit());
  await type(fields()[1], '시안 두 개');
  await m.end();
  m = await mount(card());
  assert.equal(props(fields()[1]).value, '시안 두 개');
  await m.end();
  m = await mount(card({ flow: { myStyle: { ask: ask('a2') } } }));
  assert.equal(fields().length, 0, '다른 물음은 처음 모습');
  await m.end();
  m = await mount(card({ roomId: 8 }));
  assert.equal(fields().length, 0, '다른 채널에는 보이지 않아요');
  await m.end();
  await act(async () => ui.clearAiDrafts());
  await mount(card());
  assert.equal(fields().length, 0, '로그아웃·계정 바꾸기로 비워요');
});

test('21 저장하면 어디에 저장했는지 짧게 알리고 고치던 글을 비워요. 실패하면 카드와 글이 그대로예요', async () => {
  const told = [];
  let fail = true;
  const api = { myStyleAnswer: async (r) => { if (fail) throw new Error('저장하지 못했어요'); told.push(['sent', r.choice]); return { ok: true }; } };
  const onToast = (s, _r, tone) => told.push([s, tone]);
  let m = await mount(card({ api, onToast }));
  await press(edit());
  await type(fields()[1], '고친 글');
  await press(button('내 방식에 저장'));
  assert.deepEqual(told.splice(0), [['저장하지 못했어요', 'error']]);
  assert.equal(props(fields()[1]).value, '고친 글');
  fail = false;
  await wait(700); // 바쁨 표시가 풀릴 때까지
  await press(button('내 방식에 저장'));
  assert.deepEqual(told.splice(0), [['sent', 'editSave'], ['내 방식에 저장했어요.', undefined]]);
  await m.end();
  m = await mount(card({ api, onToast }));
  assert.equal(fields().length, 0);
  await press(button('이건 묻지 않기'));
  assert.deepEqual(told, [['sent', 'never']], '묻지 않기는 카드가 사라지는 것으로 충분해요');
});

test('21 끝 기준이 없으면 그 말을 빼고, 자리로 정한 단계는 칸에 그 자리를 보여요(설정의 고치기도 같음)', async () => {
  assert.equal(ui.styleLine(item(), ko), '첫 단계 · 만들 것: 시안 · 정할 사람: 디자인');
  assert.equal(ui.styleLine(item({ doneKind: '한 안 선택' }), ko), '첫 단계 · 만들 것: 시안 · 정할 사람: 디자인 · 끝: 한 안 선택');
  assert.equal(ui.styleLine(item(), en), 'First stage · Makes: 시안 · Decided by: 디자인');
  const m = await mount(card());
  await press(edit());
  assert.equal(props(fields()[0]).placeholder, '첫 단계');
  assert.ok(fields().slice(1).every((x) => !props(x).placeholder));
  await m.end();
  const state = { items: [{ id: 'i1', ...item({ when: { stageRole: '', position: 'last' } }) }], mutedCount: 0, learn: true };
  await mount(h(ui.MyStyleSettings, { api: { myStyle: async () => state }, initial: { state, editing: 'i1', draft: { stageRole: '', produceKind: '시안', deciderRole: '디자인', doneKind: '' } } }));
  assert.equal(props(fields()[0]).placeholder, '마지막 단계');
});

test('21 접힌 단계별 작업 관리의 머리 줄은 방식 물음과 시작할 일도 세요', async () => {
  const { waitingInFold } = await import('../src/lib/flow.js');
  assert.equal(waitingInFold(null), 0);
  assert.equal(waitingInFold({ incoming: [], myStyle: { ask: null } }), 0);
  assert.equal(waitingInFold({ myStyle: { ask: ask() } }), 1);
  const incoming = [{ taskId: 3, title: '할 일' }, { taskId: 4, title: '둘째' }];
  assert.equal(waitingInFold({ incoming }), 1, '줄 하나로 보이니 하나로 세요');
  assert.equal(waitingInFold({ incoming, running: { kind: 'work', taskId: 3 } }), 0, '도는 중에는 기다리는 일이 없어요');
  assert.equal(waitingInFold({ incoming, myStyle: { ask: ask() } }), 2);
  assert.equal(waitingInFold({ incoming }, { archived: true }), 0, '보관한 채널에는 [시작]이 없어요');
  assert.match(read('src/components/InfoPanel.jsx'), /const foldChecks = feature \? checks \+ cardsForMe\(flow, \{ directionRows \}\) \+ waitingInFold\(flow, room\) : 0;/);
  assert.match(read('src/components/InfoPanel.jsx'), /\{foldChecks > 0 && <span className="fold-count">\{t\('room\.info\.toCheck', \{ n: foldChecks \}\)\}<\/span>\}/);
});

test('26 카드의 제목과 "나만 보여요" 표시는 자리가 모자라면 다음 줄로 내려가고 닫기는 오른쪽 위에 있어요', async () => {
  await mount(card());
  const head = all('.my-style-ask .flow-card-head')[0];
  assert.deepEqual(head.childNodes.map((x) => x.className.split(' ')[0]), ['my-style-title', 'tip-wrap']);
  assert.match(all('.my-style-title')[0].textContent, /다음에도 이렇게 할까요\?나만 보여요/);
  const css = read('src/flow.css');
  assert.match(css, /\.my-style-title \{[^}]*flex: 1;[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.my-style-title > \.flow-card-kind \{[^}]*flex: 0 1 auto;/);
});

// ── 22 자주 쓰는 방식 ──
const stages = [{ label: '가', roles: [] }, { label: '나', roles: [] }];
const form = (o = {}) => h(ui.PresetSaveForm, { mine: [], stages, flow: true, guide: '', withGuideChoice: true, onClose() {}, onSaved() {}, ...o });

test('22 봇 지침이 없는 채널에는 지침을 담는 칸이 없고, 있으면 고른 대로 담아요', async () => {
  let m = await mount(form());
  assert.equal(all('.preset-save-check').length, 0);
  await m.end();
  m = await mount(form({ guide: '  \n' }));
  assert.equal(all('.preset-save-check').length, 0, '빈칸뿐인 지침도 없는 것과 같아요');
  await m.end();
  const sent = [];
  room.api = async (method, _p, body) => { sent.push(body.guide); return { preset: { id: 1 } }; };
  await mount(form({ guide: '지침 글' }));
  await type(all('.preset-save input')[0], '새 방식');
  const box = all('.preset-save-check input')[0];
  await act(async () => props(box).onChange({ target: { checked: true } }));
  await press(button('저장'));
  assert.deepEqual(sent, ['지침 글']);
});

test('22 기본 방식과 같은 이름으로는 저장하지 못해요(어느 언어의 이름이든). 이미 그런 이름이면 그대로 둘 수 있어요', async () => {
  const { presetNameProblem } = await import('../src/lib/presets.js');
  for (const name of ['기능 개발', ' 기능  개발 ', en('presets.builtin.feature'), en('presets.builtin.issue').toUpperCase(), '단계 없이']) assert.equal(presetNameProblem(name, []), '기본 방식과 같은 이름이에요.', name);
  assert.equal(presetNameProblem('기능 개발 2', []), '');
  const old = [{ id: 4, name: '기능 개발' }];
  assert.equal(presetNameProblem('기능 개발', old, 4), '', '예전에 저장한 자기 이름');
  assert.equal(presetNameProblem('이슈 처리', old, 4), '기본 방식과 같은 이름이에요.');
});

const mine = [{ id: 4, name: '우리 방식', stages, flow: true, guide: '' }];
const cards = () => h(ui.PresetCards, { value: 'mine:4', onPick() {}, mine, onMine() {}, space: null, current: { stages, flow: true, guide: '' } });
async function menu(label) { await press(all('.preset-card-more')[0]); await press(all('[role="menuitem"]').find((x) => x.textContent.startsWith(label))); }

test('22 덮어쓰기 확인은 되돌릴 수 없다고 알려요', async () => {
  await mount(cards());
  await menu('지금 내용으로 덮어쓰기');
  assert.match(text(), /‘우리 방식’ 방식을 지금 내용으로 덮어쓸까요\?\s*되돌릴 수 없고, 이미 만든 채널은 그대로예요\./);
  assert.match(en('presets.card.askOverwrite', { name: 'x' }), /\?\nThis can't be undone\./);
});

test('22 이름 바꾸기의 [취소]는 고친 이름이 있으면 묻고, 고치지 않았으면 바로 닫아요', async () => {
  await mount(cards());
  await menu('이름 바꾸기');
  const input = () => all('.modal-body input')[0];
  assert.ok(input());
  await press(button('취소'));
  assert.equal(input(), undefined);
  await menu('이름 바꾸기');
  await type(input(), '새 이름');
  await press(button('취소'));
  assert.ok(input(), '창이 남아 있어요');
  assert.match(text(), new RegExp(ko('ui.discardAsk').split('\n')[0].replace(/[?]/g, '\\?')));
});

// ── 24 가져오기 ──
const row = (n) => ({ id: `s${n}`, title: `작업 ${n}`, cwd: '/w/a', at: 0 });

test('24 가져오지 못한 작업은 그 줄 아래에서 까닭과 [다시 시도]를 보이고, 다시 해서 되면 열어요', async () => {
  const opened = [];
  const toasts = [];
  let fail = true;
  const tried = [];
  room.soloImportList = async () => ({ supported: true, sessions: [row(1), row(2)] });
  room.soloImport = async (_ai, id) => { tried.push(id); if (fail) throw new Error('Kiro에서 이전 글을 읽지 못했어요.'); return `solo:${id}`; };
  await mount(h(ui.AgentImport, { ai: 'kiro', onClose() {}, onOpen: (k) => opened.push(k), onToast: (...a) => toasts.push(a) }));
  await press(all('.agent-import-row')[1]);
  const lines = all('[role="listitem"]');
  assert.equal(lines[0].querySelectorAll('.fail-row').length, 0);
  const line = lines[1].querySelectorAll('.fail-row')[0];
  assert.match(line.textContent, /Kiro에서 이전 글을 읽지 못했어요\./);
  assert.deepEqual(toasts, [], '실패를 알리는 곳은 한 곳');
  fail = false;
  await press(line);
  await wait(600);
  assert.deepEqual(tried, ['s2', 's2']);
  assert.deepEqual(opened, ['solo:s2']);
});

test('24 확인 창에서 취소하면 아무 말도 하지 않고, 다른 줄을 누르면 앞 실패는 사라져요', async () => {
  let e = new Error('실패');
  room.soloImportList = async () => ({ supported: true, sessions: [row(1), row(2)] });
  room.soloImport = async () => { throw e; };
  await mount(h(ui.AgentImport, { ai: 'kiro', onClose() {}, onOpen() {}, onToast() {} }));
  await press(all('.agent-import-row')[0]);
  assert.equal(all('.fail-row').length, 1);
  e = Object.assign(new Error('x'), { code: 'cancelled' });
  await press(all('.agent-import-row')[1]);
  assert.equal(all('.fail-row').length, 0);
});
