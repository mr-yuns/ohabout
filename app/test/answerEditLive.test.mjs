// 폰에서 고친 답 글(room.answerEdit)이 이미 열린 Mac 답 카드에 바로 보여요(WP3b). Mac 에서 치고 있는 칸은 내 글을 지키고, 칸을 떠날 때 얹어요.
// 나중에 친 쪽이 보관소(ReviewDraftMemory)에도 남으니 화면도 같은 글로 맞춰요. 화면은 작은 문서 흉내 위에 실제로 그려요(agentKeepText.test.mjs 와 같은 틀).
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { putReviewDraft, remoteReviewDraft, withReviewField } from '../electron/answerReviewDrafts.mjs';

setLocale('en');
const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');

const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-answer-edit-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = [];
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: { contents: "export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client'; export { AnswerEntry } from './src/components/WorkspacePanel.jsx';", resolveDir: app, loader: 'jsx' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { matches(sel) { return this.closest(sel) === this; }, scrollTo() {}, value: '', setSelectionRange() {}, scrollIntoView() {}, getClientRects: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }) });
const nothing = class { observe() {} disconnect() {} unobserve() {} };
const kept = new Map();
const localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } };
Object.assign(dom.view, { setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, dispatchEvent() {}, localStorage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), innerWidth: 1280, innerHeight: 800, location: { href: 'http://localhost/' }, navigator: {} });
dom.view.window = dom.view;
for (const [k, v] of Object.entries({
  window: dom.view, document: dom.doc, localStorage, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.view.requestAnimationFrame, cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '' }), ResizeObserver: nothing, MutationObserver: nothing, HTMLElement: class {}, Element: class {}, Node: class {},
})) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { React, act, createRoot, AnswerEntry } = await import(pathToFileURL(out).href);
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const wait = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
let root = null;
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; });

test('보관소 도우미: 폰 글을 창의 맵에 옮기고(비면 지움), 치고 있는 칸은 내 글을 두고 그 칸의 폰 글은 나중으로', () => {
  const rooms = new Map();
  putReviewDraft(rooms, 1, 'r1', { share: 'phone' });
  assert.deepEqual(rooms.get(1).get('r1'), { share: 'phone' });
  putReviewDraft(rooms, 1, 'r1', null);
  assert.equal(rooms.has(1), false);
  assert.deepEqual(remoteReviewDraft({ share: 'mine' }, { share: 'phone', sources: 'src' }, ''), { draft: { share: 'phone', sources: 'src' }, later: null });
  assert.deepEqual(remoteReviewDraft({ share: 'mine' }, { share: 'phone', sources: 'src' }, 'share'), { draft: { share: 'mine', sources: 'src' }, later: { field: 'share', value: 'phone' } });
  assert.deepEqual(remoteReviewDraft({ share: 'same' }, { share: 'same' }, 'share').later, null);
  assert.deepEqual(remoteReviewDraft(undefined, null, ''), { draft: undefined, later: null });
  assert.deepEqual(withReviewField({ share: 'a' }, 'sources', 'b'), { share: 'a', sources: 'b' });
  assert.equal(withReviewField({ share: 'a' }, 'share', undefined), undefined, '폰이 원안으로 되돌린 칸');
});

test('연결: 폰이 담으면 메인이 주 창에만 ai:reviewDraft 를 보내고, preload·App 이 받아 맵을 고쳐요', () => {
  const main = read('electron/main.mjs');
  assert.match(main, /reviewDrafts\.edit\(null, id, entry, field, cleanText\(value, field === 'share' \? 20000 : 2000\)\);[\s\S]{0,200}const draft = reviewDrafts\.main\.get\(id\)\?\.get\(entry\.id\) \|\| null;\s*if \(win && !win\.isDestroyed\(\)\) win\.webContents\.send\('ai:reviewDraft', \{ roomId: id, entryId: entry\.id, draft \}\);/);
  assert.match(read('electron/preload.cjs'), /onAiReviewDraft: \(fn\) => on\('ai:reviewDraft', fn\)/);
  assert.match(read('src/App.jsx'), /window\.room\.onAiReviewDraft\?\.\(\(d\) => putReviewDraft\(answerReviewEdits\.current, d\.roomId, d\.entryId, d\.draft\)\)/);
});

test('Mac 답 카드: 폰 글이 바로 보이고, 치고 있는 칸은 내 글을 지켜 칸을 떠날 때 얹고, 그사이 내가 더 치면 내 글이 남아요', async () => {
  const listeners = new Set();
  const saved = [];
  dom.view.room = { onAiReviewDraft: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, aiReviewEdit: async (...a) => { saved.push(a); }, aiReview: async () => {} };
  const push = (d) => act(async () => { for (const fn of listeners) fn(d); });
  root = createRoot(dom.container());
  await act(async () => root.render(React.createElement(AnswerEntry, { e: { id: 'r1', type: 'answer', status: 'pending', title: 'Q', share: 'AI draft', sources: 'docs' }, roomId: 1, reviewEdits: new Map(), onToast() {} })));
  await wait();
  const area = () => dom.doc.body.querySelectorAll('textarea')[0];
  const input = () => dom.doc.body.querySelectorAll('input')[0];
  assert.equal(props(area()).value, 'AI draft');
  await push({ roomId: 1, entryId: 'r1', draft: { share: 'from phone' } });
  assert.equal(props(area()).value, 'from phone', '치고 있지 않으면 바로');
  await push({ roomId: 1, entryId: 'other', draft: { share: 'not me' } });
  await push({ roomId: 2, entryId: 'r1', draft: { share: 'other room' } });
  assert.equal(props(area()).value, 'from phone', '다른 답·다른 방의 알림은 무시');
  // 치는 중에 온 폰 글: 내 칸은 그대로, 다른 칸(조사한 곳)은 바로, 칸을 떠나면(그사이 더 치지 않았으니) 폰 글
  await act(async () => { props(area()).onFocus(); props(area()).onChange({ target: { value: 'mac typing' } }); });
  await push({ roomId: 1, entryId: 'r1', draft: { share: 'phone 2', sources: 'phone src' } });
  assert.equal(props(area()).value, 'mac typing');
  assert.equal(props(input()).value, 'phone src');
  await act(async () => props(area()).onBlur());
  assert.equal(props(area()).value, 'phone 2');
  // 치는 중에 폰 글이 온 뒤 내가 더 치면 내 글이 남아요(보관소에도 내 글이 나중)
  await act(async () => props(area()).onFocus());
  await push({ roomId: 1, entryId: 'r1', draft: { share: 'phone 3', sources: 'phone src' } });
  await act(async () => props(area()).onChange({ target: { value: 'mac wins' } }));
  await act(async () => props(area()).onBlur());
  assert.equal(props(area()).value, 'mac wins');
  assert.deepEqual(saved.map((a) => a[3]), ['mac typing', 'mac wins'], '폰 글은 Mac 이 다시 보내지 않아요');
});
