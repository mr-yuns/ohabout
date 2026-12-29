// 쓰던 Mac 에 뜨는 새 기기 로그인 물음(소유자 결정 61번): 창을 작은 문서 흉내 위에 실제로 띄워 봐요(창 없이). 순서 규칙은 deviceAsk.test.mjs.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';
import { DeviceAsk } from '../core/deviceAsk.mjs';

const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-device-ask-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
// 묶음 안의 React act 는 부를 때마다 MessageChannel 을 새로 열고 닫지 않아요. 열어 둔 채면 시험이 다 지나가도 프로세스가 끝나지 않아서, 연 것을 모아 두었다가 마지막에 닫아요.
const channels = [];
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: {
    contents: `
export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client';
export { default as NewDeviceDialog } from './src/components/NewDeviceDialog.jsx'; export { ViewRequestConfirm } from './src/components/ViewRequests.jsx';`, resolveDir: app, loader: 'jsx',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { style: { setProperty() {}, removeProperty() {} }, dataset: {}, value: '', setSelectionRange() {}, scrollIntoView() {}, getClientRects: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }), animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
const nothing = class { observe() {} disconnect() {} unobserve() {} };
const kept = new Map();
const localStorage = new Proxy({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } }, {
  ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (o, k) => (kept.has(k) ? { enumerable: true, configurable: true, value: kept.get(k) } : undefined),
});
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
const all = (sel) => [...dom.doc.body.querySelectorAll(sel)];
const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const shown = new Set();
async function mount(el) {
  const c = dom.container();
  const root = createRoot(c);
  const end = () => (shown.delete(end) ? act(async () => root.unmount()) : undefined);
  shown.add(end);
  await act(async () => root.render(el));
  return { c, draw: (next) => act(async () => root.render(next)), end };
}
afterEach(async () => { for (const end of [...shown]) await end(); }); // 시험이 중간에 멈춰도 창의 타이머가 남지 않게

const text = () => dom.doc.body.textContent;
const button = (label) => all('button').find((b) => b.textContent.trim() === label);
const press = (label) => act(async () => { await props(button(label)).onClick({ currentTarget: button(label), preventDefault() {}, stopPropagation() {} }); });
/** 메인 프로세스 대신: 같은 순서(core/deviceAsk.mjs)를 화면의 통로에 이어요 */
async function dialog({ requests = [{ requestId: 'r1', device: '새 Mac', carry: 'all' }], approved = [], approve = async () => ({ approved: true }), reject = async () => ({ ok: true }), open = true, restUntil } = {}) {
  let draw = () => {}; const toasts = [];
  const flow = new DeviceAsk({ view: async () => ({ requests, approved }), approve, reject, push: (ask, end) => draw({ ask, end }), newId: () => 'w1', restUntil });
  dom.view.room = { onDeviceAsk: (fn) => { draw = fn; return () => { draw = () => {}; }; }, keyReplacementAnswer: ({ id, action, password }) => flow.answer(id, action, password) };
  await mount(h(ui.NewDeviceDialog, { onToast: (line) => toasts.push(line) }));
  if (open) await act(async () => { await flow.show(); });
  return { flow, toasts };
}

test('무엇을 묻는지와 누르면 어떻게 되는지만 말하고, 잃는 것은 있을 때만 말해요', async () => {
  await dialog();
  for (const line of ['이 로그인, 내가 한 건가요?', '새 기기에서 비밀번호를 새로 정하고 있어요.', '새 Mac', '새 기기가 알려 준 이름', '승인하면 새 기기에서 정한 비밀번호로 바뀌고, 이 기기에서 로그아웃돼요.']) assert.ok(text().includes(line), line);
  assert.doesNotMatch(text(), /다시 볼 수 없어요|구성원이 접속|하루 동안|⌘/);
});

test('옮기지 못하는 것이 있으면 승인하기 전에 한 문장으로 알려요', async () => {
  await dialog({ requests: [{ requestId: 'r1', device: '', carry: 'none' }] });
  assert.match(text(), /알 수 없는 기기/);
  assert.doesNotMatch(text(), /새 기기가 알려 준 이름/);
  assert.match(text(), /로그아웃돼요\. 내 메모와 봇 기억, 설정의 내 방식, 서비스 봇의 지시문, 혼자 쓰던 채널의 이전 메시지는 다시 볼 수 없어요\./);
});

test('화면 읽기로 두 번 취소해 쉬는 동안에는 승인 단추만 꺼져 있다가 저절로 켜져요', async () => {
  let asked = '';
  await dialog({ restUntil: (id) => { asked = id; return Date.now() + 300; } });
  assert.equal(asked, 'r1');
  assert.equal(props(button('승인')).disabled, true);
  assert.equal(!!props(button('거절')).disabled, false);
  await wait(1100);
  assert.equal(!!props(button('승인')).disabled, false);
});

test('승인하면 창이 닫히고, 요청이 그사이 끝났으면 닫으며 알려요', async () => {
  const a = await dialog();
  await press('승인');
  assert.equal(all('.modal').length, 0);
  assert.deepEqual(a.toasts, []);
  for (const end of [...shown]) await end();
  const b = await dialog({ approve: async () => { throw Object.assign(new Error('이미 끝났거나 바뀐 요청이에요.'), { code: 'recovery_device_expired' }); } });
  await press('승인');
  assert.equal(all('.modal').length, 0);
  assert.deepEqual(b.toasts, ['이미 끝났거나 바뀐 요청이에요.']);
});

test('거절하면 같은 창이 이메일을 지키라는 한 문장으로 바뀌고, 비밀번호가 필요하면 그 창에서 넣어요', async () => {
  const sent = [];
  await dialog({ reject: async (_id, password) => { sent.push(password); if (!password) throw Object.assign(new Error('x'), { code: 'password_required' }); } });
  await press('거절');
  assert.match(text(), /비밀번호를 입력해 주세요/);
  assert.equal(props(button('거절')).disabled, true, '비밀번호를 넣기 전에는 누를 수 없어요');
  await act(async () => props(all('input')[0]).onChange({ target: { value: 'right' } }));
  await press('거절');
  assert.deepEqual(sent, ['', 'right']);
  assert.match(text(), /거절했어요/);
  assert.match(text(), /내가 한 일이 아니면 이메일 비밀번호를 바꿔 주세요\./);
  await press('닫기');
  assert.equal(all('.modal').length, 0);
});

test('승인한 뒤 새 기기가 마치기 전이면 승인을 취소할 수 있어요', async () => {
  await dialog({ requests: [], approved: [{ requestId: 'r1', device: '새 Mac' }] });
  assert.match(text(), /승인을 취소할까요\?/);
  assert.equal(button('승인'), undefined);
  await press('승인 취소');
  assert.match(text(), /승인을 취소했어요/);
});

test('저절로 여는 창은 쓰는 중이면 뜨지 않고 띠에 남아요. 띠를 누르면 바로 떠요', async () => {
  const { flow } = await dialog({ open: false });
  const field = dom.doc.createElement('textarea');
  Object.assign(field, { tagName: 'TEXTAREA', value: '회의', closest: () => null });
  Object.defineProperty(dom.doc, 'activeElement', { value: field, configurable: true, writable: true });
  await act(async () => { await flow.show('r1', { auto: true }); });
  assert.equal(all('.da').length, 0);
  assert.equal(flow.ask, null, '물음도 거둬서 화면이 몰래 답할 것이 남지 않아요');
  await act(async () => { await flow.show(); });
  assert.equal(all('.da').length, 1);
  dom.doc.activeElement = null;
});

test('1분이 넘은 요청은 이름 아래에 때도 보여요. 방금 온 것은 말하지 않아요', async () => {
  const at = Date.now();
  await dialog({ requests: [{ requestId: 'r1', device: '새 Mac', carry: 'all', askedAt: at - 200e3 }] });
  assert.equal(all('.da-dev')[0].textContent, '새 Mac새 기기가 알려 준 이름 · 3분 전');
  for (const end of [...shown]) await end();
  await dialog({ requests: [{ requestId: 'r1', device: '새 Mac', carry: 'all', askedAt: at - 20e3 }] });
  assert.equal(all('.da-dev')[0].textContent, '새 Mac새 기기가 알려 준 이름');
});

test('메시지 보기 요청의 창은 채널을 뺀 뒤에도 묻지 않고 바로 닫혀요', async () => {
  let closed = 0; const picked = [];
  const places = [{ id: 'a', kind: 'room', target: '배포 준비' }, { id: 'b', kind: 'room', target: '운영 장애 대응' }];
  await mount(h(ui.ViewRequestConfirm, { req: { id: 'q1', message: '최유나 님이 함께 있는 2곳의 이전 메시지를 볼 수 있게 할까요?', person: { userId: 9, name: '최유나', places } }, onApprove: (ids) => picked.push(ids), onReject() {}, onClose: () => { closed += 1; } }));
  await press('2곳 모두 보기');
  const box = all('.modal')[0], first = all('.vr-list')[0].querySelectorAll('input')[0];
  first.type = 'checkbox'; first.checked = true;
  for (const fn of box.listeners.focusin || []) fn({ target: first }); // 만지기 전 값을 창이 적어 둬요
  await act(async () => props(first).onChange()); first.checked = false;
  assert.ok(button('1곳 승인'));
  const overlay = all('.overlay')[0];
  await act(async () => props(overlay).onMouseDown({ target: overlay, currentTarget: overlay, preventDefault() {}, nativeEvent: {} }));
  assert.equal(closed, 1);
  assert.doesNotMatch(text(), /저장하지 않은/);
});
