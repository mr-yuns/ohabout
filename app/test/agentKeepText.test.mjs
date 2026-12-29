// 에이전트 화면에서 쓰던 글과 도는 일을 묻지 않고 버리지 않아요(MA5c-05·11·12): 곁 질문 칸, 명령이 도는 터미널 닫기, 되풀이·답변 공유 창의 [취소].
// 화면은 작은 문서 흉내 위에 실제로 그려요(창 없이, agentReadFail.test.mjs 와 같은 틀).
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';
import { setLocale } from '../core/i18n/index.mjs';

setLocale('ko');
const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-agent-keep-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = [];
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: {
    contents: `
export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client';
export { AiChat, SidePanel, clearAiDrafts, carryAiDraft } from './src/components/AiChat.jsx';
export { AgentFiles } from './src/components/AgentFiles.jsx'; export { ToolOutput } from './src/components/AiParts.jsx';
export { useSideMoved } from './src/lib/sideNotes.js';
export { useCloseTerminal } from './src/components/TerminalWorkspace.jsx';
export { default as RoutineDialog } from './src/dialogs/RoutineDialog.jsx';
export { default as ChatGroupDialog } from './src/dialogs/ChatGroupDialog.jsx';
export { default as SoloShareDialog } from './src/dialogs/SoloShareDialog.jsx';`, resolveDir: app, loader: 'jsx',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { matches(sel) { return this.closest(sel) === this; }, scrollTo() {}, getContext: () => ({ measureText: () => ({ width: 10 }) }), value: '', setSelectionRange() {}, scrollIntoView() {}, getClientRects: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }), animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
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
const all = (sel) => [...dom.doc.body.querySelectorAll(sel)];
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
afterEach(async () => { for (const end of [...shown]) await end(); ui.clearAiDrafts(); });
dom.view.room = new Proxy({}, { get: (o, k) => (k in o ? o[k] : String(k).startsWith('on') ? () => () => {} : async () => []) });
const press = async (el) => { await act(async () => { await props(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); }); await wait(); };
const button = (label) => all('button').find((b) => b.textContent.startsWith(label));
const type = (el, value) => act(async () => props(el).onChange({ target: { value }, currentTarget: { value } }));
const enter = async (el) => { await act(async () => props(el).onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {}, stopPropagation() {} })); await wait(); };

// ── 05 곁 질문 ──
function sideApi(key) {
  const asked = [];
  let stops = 0;
  return { key, asked, get stops() { return stops; }, side: (q, ask) => new Promise((ok, no) => asked.push({ q, ask, ok, no })), sideStop: async (ask) => { stops += 1; asked.find((x) => x.ask === ask).no(Object.assign(new Error('x'), { code: 'cancelled' })); } };
}
const side = (api) => h(ui.SidePanel, { api, ai: 'claude', onClose() {}, onToast() {} });
const box = () => all('.ai-side-input')[0];
const land = async (fn) => { await act(async () => fn()); await wait(); };

test('05 곁 질문: 칸을 닫았다 열어도 쓰던 글이 남고, 닫힌 동안 온 답도 그대로 보여요. 닫기는 답을 멈추지 않아요', async () => {
  const api = sideApi('t1');
  let m = await mount(side(api));
  await type(box(), '왜 느려?');
  await enter(box());
  assert.equal(api.asked[0].q, '왜 느려?');
  assert.equal(props(box()).value, '');
  await type(box(), '다음에 물을 글');
  await m.end();
  assert.equal(api.stops, 0);
  await land(() => api.asked[0].ok({ text: '색인이 없어요' }));
  m = await mount(side(api));
  assert.match(text(), /왜 느려\?/);
  assert.match(text(), /색인이 없어요/);
  assert.equal(props(box()).value, '다음에 물을 글');
  await m.end();
  await mount(side(sideApi('t2')));
  assert.doesNotMatch(text(), /왜 느려/, '다른 작업에는 보이지 않아요');
  assert.equal(props(box()).value, '');
});

test('05 곁 질문: 실패한 줄에서 같은 질문을 그 자리에서 다시 묻고, 쓰던 글은 그대로예요', async () => {
  const api = sideApi('t1');
  await mount(side(api));
  await type(box(), '첫 질문');
  await enter(box());
  await type(box(), '쓰던 글');
  await land(() => api.asked[0].no(new Error('답을 받지 못했어요')));
  const [row] = all('.fail-row');
  assert.match(row.textContent, /답을 받지 못했어요/);
  await press(row);
  assert.deepEqual(api.asked.map((x) => x.q), ['첫 질문', '첫 질문']);
  assert.equal(all('.ai-side-item').length, 1);
  assert.equal(props(box()).value, '쓰던 글');
  await land(() => api.asked[1].ok({ text: '이번엔 답' }));
  assert.match(text(), /이번엔 답/);
  assert.equal(all('.fail-row').length, 0);
});

test('05 곁 질문: 답하는 줄의 [멈추기]로만 멈추고, 멈춘 줄에서 다시 물을 수 있어요', async () => {
  const api = sideApi('t1');
  await mount(side(api));
  await type(box(), '긴 질문');
  await enter(box());
  await press(all('.pane-stop')[0]);
  assert.equal(api.stops, 1);
  assert.equal(all('.pane-stop').length, 0);
  assert.match(all('.fail-row')[0].textContent, /멈춤/);
  assert.match(text(), /긴 질문/);
});

test('05 곁 질문: 여러 개를 물었을 때 [멈추기]는 그 질문만 멈춰요', async () => {
  const api = sideApi('t1');
  await mount(side(api));
  for (const q of ['첫째', '둘째']) { await type(box(), q); await enter(box()); }
  assert.notEqual(api.asked[0].ask, api.asked[1].ask);
  await press(all('.pane-stop')[1]);
  assert.equal(all('.pane-stop').length, 1, '첫째는 계속 답하는 중');
  await land(() => api.asked[0].ok({ text: '첫째 답' }));
  assert.match(text(), /첫째 답/);
  assert.match(all('.fail-row')[0].textContent, /멈춤/);
});

test('05 곁 질문: 로그아웃·계정 바꾸기로 비운 뒤 늦게 온 답은 보이지 않고, 에이전트를 바꾸면 새 작업으로 옮겨져요', async () => {
  const api = sideApi('t1');
  let m = await mount(side(api));
  await type(box(), '앞 계정의 질문');
  await enter(box());
  await m.end();
  await act(async () => ui.clearAiDrafts());
  await land(() => api.asked[0].ok({ text: '앞 계정의 답' }));
  m = await mount(side(api));
  assert.doesNotMatch(text(), /앞 계정/);
  await type(box(), '옮길 글');
  await m.end();
  await ui.carryAiDraft('d1', 'd9', 't1', 't9');
  m = await mount(side(sideApi('t9')));
  assert.equal(props(box()).value, '옮길 글');
  await m.end();
  await mount(side(api));
  assert.equal(props(box()).value, '');
});

test('출력에 파일이 아주 많아도 메인이 보는 만큼씩 나눠 물어, 뒤의 파일도 링크가 돼요', async () => {
  const asked = [];
  const files = { key: 'w', exists: async (list) => { asked.push(list.length); return list.slice(0, 100).map((p) => p.endsWith('.js')); } };
  const lines = Array.from({ length: 120 }, (_, i) => `src/f${i}.js에서는`).join('\n');
  await mount(h(ui.AgentFiles, { files, folder: '/w', entries: [], paneKey: 1 }, h(ui.ToolOutput, { text: lines, paths: true })));
  for (let i = 0; i < 40 && all('.file-ref').length < 120; i++) await wait(50);
  assert.ok(asked.length > 1 && asked.every((n) => n <= 100), asked.join());
  assert.deepEqual([all('.file-ref').length, all('.file-ref').at(-1).textContent], [120, 'src/f119.js']);
  assert.equal(text(), lines);
});

test('곁 질문을 새 작업으로 옮기면 그 작업에서 칸이 저절로 보이고, 닫으면 다시 열리지 않아요', async () => {
  const api = sideApi('t1');
  const through = (key) => new Proxy({ ...sideApi(key), folder: '/w', home: false, scope: { kind: 'solo', key } }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
  const chat = (key, ai = 'claude') => h(ui.AiChat, { api: through(key), scopeKey: key, draftKey: `d:${key}`, ai, ready: true, working: false, activity: null, entries: [], live: { on: false, parts: [], queue: [] }, approvals: [], folder: '/w', loaded: true, onToast() {} });
  let m = await mount(side(api));
  await type(box(), '왜 느려?');
  await enter(box());
  await m.end();
  await mount(chat('t0'));
  const late = await mount(chat('t9'));
  assert.equal(all('.ai-side').length, 0);
  await act(async () => ui.carryAiDraft('d1', 'd9', 't1', 't9'));
  await wait();
  assert.equal(all('.ai-side').length, 1, '이미 열린 새 작업에만');
  assert.match(all('.ai-side')[0].textContent, /왜 느려\?/);
  await press(all('.ai-side')[0].querySelectorAll('button')[1]); // 머리의 [닫기]
  assert.equal(all('.ai-side').length, 0);
  await late.end();
  m = await mount(chat('t9'));
  assert.equal(all('.ai-side').length, 0, '닫은 뒤에는 저절로 열지 않음');
  await m.end();
  await act(async () => ui.carryAiDraft('d9', 'd8', 't9', 't8'));
  m = await mount(chat('t8'));
  assert.equal(all('.ai-side').length, 1, '옮긴 뒤에 그린 새 작업도');
  await m.end();
  // 곁 질문을 할 수 없는 에이전트: 받은 답이 있으면 보이고, 쓰던 글만 있으면 열지 않다가 돌아오면 그 글 그대로 열어요
  await act(async () => ui.carryAiDraft('d8', 'd7', 't8', 't7'));
  m = await mount(chat('t7', 'gemini'));
  assert.match(all('.ai-side')[0].textContent, /왜 느려\?/);
  await m.end();
  m = await mount(side(sideApi('s1')));
  await type(box(), '쓰던 글');
  await m.end();
  await act(async () => ui.carryAiDraft('e1', 'e2', 's1', 's2'));
  m = await mount(chat('s2', 'gemini'));
  assert.equal(all('.ai-side').length, 0, '쓰던 글만 있으면 열지 않음');
  await m.end();
  await act(async () => ui.carryAiDraft('e2', 'e3', 's2', 's3'));
  await mount(chat('s3', 'codex'));
  assert.equal(props(all('.ai-side-input')[0]).value, '쓰던 글');
});

test('곁 질문을 할 수 없는 에이전트로 옮기면 받은 답은 그대로, 입력칸과 [다시 시도] 자리에는 까닭 한 줄만. 돌아오면 쓰던 글도 그대로예요', async () => {
  const api = sideApi('t1');
  let m = await mount(side(api));
  for (const q of ['첫째', '둘째']) { await type(box(), q); await enter(box()); }
  await land(() => api.asked[0].ok({ text: '첫째 답' }));
  await land(() => api.asked[1].no(new Error('답을 받지 못했어요')));
  await type(box(), '쓰던 글');
  await m.end();
  await act(async () => ui.carryAiDraft('d1', 'd2', 't1', 't2'));
  m = await mount(h(ui.SidePanel, { api: sideApi('t2'), ai: 'gemini', onClose() {}, onToast() {} }));
  assert.match(text(), /첫째 답.*둘째.*답을 받지 못했어요/);
  assert.equal(text().split('곁 질문은 Claude Code·Codex 작업에서만 사용할 수 있어요.').length, 2, '한 줄만');
  assert.deepEqual([all('.ai-side-input').length, all('.fail-row').length], [0, 0]);
  await m.end();
  await act(async () => ui.carryAiDraft('d2', 'd3', 't2', 't3'));
  await mount(h(ui.SidePanel, { api: sideApi('t3'), ai: 'codex', onClose() {}, onToast() {} }));
  assert.equal(props(box()).value, '쓰던 글');
  assert.equal(all('.fail-row').length, 1);
  assert.doesNotMatch(text(), /작업에서만/);
});

test('옮긴 곁 질문이 그려진 직후 비워져도 오류가 나지 않아요', async () => {
  const shown = [];
  const Clears = () => { React.useEffect(() => ui.clearAiDrafts(), []); return null; };
  const Watch = () => { ui.useSideMoved('t2', () => shown.push('t2')); return null; };
  const m = await mount(side(sideApi('t1')));
  await type(box(), '글');
  await m.end();
  await act(async () => ui.carryAiDraft('d1', 'd2', 't1', 't2'));
  await mount(h(React.Fragment, null, h(Clears), h(Watch)));
  assert.deepEqual(shown, []);
});

// ── 11 명령이 도는 터미널 닫기 ──
function Closer({ out }) { const c = ui.useCloseTerminal({ onToast: (m) => out.toasts.push(m) }); Object.assign(out, c); return c.ask; }
async function closer(busy) {
  const out = { toasts: [], closed: [] };
  dom.view.room.terminalBusy = async () => { if (busy instanceof Error) throw busy; return busy; };
  dom.view.room.terminalClose = async (id) => { out.closed.push(id); };
  await mount(h(Closer, { out }));
  await act(async () => { await out.close('a'); });
  await wait();
  return out;
}

test('11 터미널 닫기: 명령이 도는 중이면 묻고 [종료]를 눌러야 끝나요. 쉬는 셸은 바로 닫혀요', async () => {
  let out = await closer(false);
  assert.deepEqual(out.closed, ['a']);
  assert.equal(all('.modal').length, 0);
  out = await closer(true);
  assert.deepEqual(out.closed, []);
  assert.match(text(), /터미널을 종료할까요\?/);
  await press(button('취소'));
  assert.deepEqual(out.closed, []);
  await act(async () => { await out.close('a'); });
  await wait();
  await press(button('종료'));
  assert.deepEqual(out.closed, ['a']);
});

test('11 터미널 닫기: 도는지 알 수 없으면 묻고, 이미 끝난 터미널은 묻지 않아요', async () => {
  const out = await closer(new Error('timeout'));
  assert.deepEqual(out.closed, []);
  assert.match(text(), /터미널을 종료할까요\?/);
  await act(async () => out.removed('b'));
  assert.match(text(), /터미널을 종료할까요\?/, '다른 터미널이 닫힌 것은 상관없어요');
  await act(async () => out.removed('a'));
  await wait();
  assert.doesNotMatch(text(), /터미널을 종료할까요\?/, '묻는 사이 메인이 닫은 터미널의 물음은 거둬요');
  const main = read('electron/main.mjs');
  assert.ok(main.includes("handle('terminal:busy', (entry) => terminalBusy(entry) || (!entry.exited && ['working', 'waiting'].includes(statusPhase(entry.status))), { terminal: true });"));
  assert.ok(read('electron/preload.cjs').includes("terminalBusy: (id) => call('terminal:busy', id)"));
});

// ── 12 [취소] ──
const DISCARD = /닫을까요\?입력한 내용이 사라져요/; // 확인 창 글은 두 줄(ui.discardAsk)
test('12 되풀이 창: 고친 것이 있으면 [취소]도 묻고, 그대로면 바로 닫혀요(때만 바꾼 것도 고친 것)', async () => {
  let closed = 0;
  const el = () => h(ui.RoutineDialog, { onClose: () => { closed += 1; }, onSave: async () => {} });
  let m = await mount(el());
  await press(button('취소'));
  assert.equal(closed, 1);
  await m.end();
  m = await mount(el());
  await type(all('textarea')[0], '정리해 줘');
  await press(button('취소'));
  assert.equal(closed, 1);
  assert.match(text(), DISCARD);
  await m.end();
  await mount(el());
  await press(all('button').find((b) => b.textContent === '매일'));
  await press(button('취소'));
  assert.equal(closed, 1);
  assert.match(text(), DISCARD);
});

test('12 답변 공유 창: 고친 글이 있으면 [취소]도 물어요', async () => {
  let closed = 0;
  const el = () => h(ui.SoloShareDialog, { initialRoom: 1, source: { scope: 's', original: '답', initial: '답', turnRef: 'r' }, rooms: [{ id: 1, name: '기획', joined: true, member: true, spaceId: 1 }], spaces: [{ id: 1, name: '팀' }], server: 'https://x', userId: 1, onClose: () => { closed += 1; }, onSent() {}, onViewSent() {} });
  let m = await mount(el());
  await wait(30);
  await press(button('취소'));
  assert.equal(closed, 1);
  await m.end();
  m = await mount(el());
  await wait(30);
  await type(all('textarea')[0], '고친 답');
  await press(button('취소'));
  assert.equal(closed, 1);
  assert.match(text(), DISCARD);
});

test('답변 공유 창: 보낼 곳을 고르기 전에 고친 글이 고른 뒤에도 그대로이고, 질문으로 보내기를 끄고 켜도 남아요', async () => {
  const rooms = [{ id: 1, title: '기획', joined: true, member: true, spaceId: 1 }, { id: 2, title: '배포', joined: true, member: true, spaceId: 1 }];
  await mount(h(ui.SoloShareDialog, { source: { scope: 's', original: '답', initial: '답', turnRef: 'r' }, rooms, spaces: [{ id: 1, name: '팀' }], server: 'https://x', userId: 1, onClose() {}, onSent() {}, onViewSent() {} }));
  await wait(30);
  const send = () => all('button').find((b) => /보내기$/.test(b.textContent));
  assert.equal(props(send()).disabled, true, '보낼 곳이 없으면 보내지 못함');
  const field = all('input').find((x) => props(x).role === 'combobox');
  const options = () => all('button').filter((b) => props(b).role === 'option').length;
  assert.equal(options(), 2, '창을 열면 대화 목록이 바로 보임');
  await act(async () => props(field).onBlur());
  assert.equal(options(), 0, '글 칸으로 가면 닫힘');
  await type(all('textarea')[0], '고친 답');
  await act(async () => props(field).onFocus());
  assert.equal(options(), 2, '칸으로 돌아오면 다시 보임');
  await type(field, '배포');
  const found = all('button').filter((b) => props(b).role === 'option');
  assert.equal(found.length, 1);
  await press(found[0]);
  assert.equal(all('.solo-share-rooms').length, 0);
  assert.match(all('.share-to-chip')[0].textContent, /배포/);
  assert.equal(props(all('textarea')[0]).value, '고친 답');
  assert.equal(!!props(send()).disabled, false);
  await press(all('.share-to-chip')[0]);
  assert.equal(all('.solo-share-rooms').length, 1, '알약을 누르면 다시 고르기');
  assert.equal(props(all('textarea')[0]).value, '고친 답');
});

test('즐겨찾는 그룹 창: 이름이나 고른 채널이 달라졌으면 [취소]도 묻고, 찾기만 했으면 바로 닫혀요', async () => {
  let closed = 0;
  const rooms = Array.from({ length: 9 }, (_, i) => ({ id: i + 1, title: `채널${i + 1}` }));
  const el = (more = {}) => h(ui.ChatGroupDialog, { groups: [], rooms, initialIds: [2], onSubmit() {}, onClose: () => { closed += 1; }, ...more });
  let m = await mount(el());
  await type(all('input').find((x) => /찾기|검색/.test(props(x)['aria-label'] || '')), '채널1');
  await press(button('취소'));
  assert.equal(closed, 1);
  await m.end();
  m = await mount(el());
  await type(all('input')[0], '급한 일');
  await press(button('취소'));
  assert.equal(closed, 1);
  assert.match(text(), DISCARD);
  await m.end();
  await mount(el({ fields: 'rooms', group: { id: 'g', name: '급한 일', roomIds: [2] } }));
  await type(all('input').find((x) => props(x).type === 'checkbox'), true);
  await press(button('취소'));
  assert.equal(closed, 1);
  assert.match(text(), DISCARD);
});

test('셸 명령을 쓰는 중 [수정해서 보내기]·채널에서 온 글: 명령 뒤에 붙지 않고 셸 모드에서 나와 그 글만, 쓰던 명령은 따로 남아요', async () => {
  const api = (key) => new Proxy({ ...sideApi(key), folder: '/w', home: false, scope: { kind: 'solo', key }, shell: async () => {} }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
  const entries = [{ id: 'm1', type: 'me', text: '배포 순서를 정리해 줘', at: '2026-12-26T01:00:00Z' }, { id: 'a1', type: 'ai', text: '이렇게 해요', at: '2026-12-26T01:00:05Z' }];
  const chat = (own = {}) => h(ui.AiChat, { api: api('s1'), scopeKey: 's1', draftKey: 'd:s1', ai: 'claude', ready: true, working: false, activity: null, entries, live: { on: false, parts: [], queue: [] }, approvals: [], folder: '/w', loaded: true, onToast() {}, ...own });
  const input = () => all('.composer-input')[0];
  for (const how of ['edit', 'prefill']) {
    kept.clear();
    kept.set('d:s1', '!npm run build');
    const m = await mount(chat());
    assert.equal(all('.composer.shell').length, 1);
    assert.equal(props(input()).value, 'npm run build');
    const said = how === 'edit' ? '배포 순서를 정리해 줘' : '이 글을 봐 줘';
    if (how === 'edit') await press(button('수정해서 보내기'));
    else { await m.draw(chat({ channel: { roomId: 3 }, prefill: { nonce: 'n-shell', roomId: 3, text: said } })); await wait(); }
    assert.equal(all('.composer.shell').length, 0, how);
    assert.equal(props(input()).value, said, how);
    assert.equal(kept.get('d:s1'), said, how);
    assert.ok([...kept.values()].some((v) => v.includes('!npm run build')), `${how}: 쓰던 명령은 목록에`);
    await m.end();
    ui.clearAiDrafts();
  }
});

test('여기서부터 다시: 말 아래 단추와 확인 창 단추의 이름이 같고, 뒤에서 도는 일이 있을 때만 멈춘다고 한 줄로 말해요(S2A-34)', async () => {
  const api = new Proxy({ ...sideApi('s1'), folder: '/w', home: false, scope: { kind: 'solo', key: 's1' }, rewind: async () => ({}) }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
  const entries = [{ id: 'm1', type: 'me', text: '시험해 줘', at: '2026-12-26T01:00:00Z' }, { id: 'a1', type: 'ai', text: '했어요', at: '2026-12-26T01:00:05Z', rewind: { ai: 'claude', sid: 'S1', ref: 'r1', me: 'm1' } }];
  const row = (id, more) => ({ id, kind: 'agent', title: id, state: 'running', startedAt: Date.now(), lastAt: Date.now(), ...more });
  const chat = (tasks) => h(ui.AiChat, { api, scopeKey: 's1', draftKey: 'd:s1', ai: 'claude', ready: true, working: false, activity: null, entries, live: { on: false, parts: [], queue: [], extra: { tasks } }, approvals: [], folder: '/w', loaded: true, onToast() {} });
  for (const [tasks, line] of [
    [[], ''], [[row('끝난 것', { state: 'done', endedAt: Date.now() }), row('앞의 것', { fg: true })], ''],
    [[row('가'), row('나', { kind: 'shell' })], '백그라운드 작업 2개가 멈춰요.'], [[row('가'), row('다', { kind: 'repeat' })], '백그라운드 작업 1개와 되풀이 1개가 멈춰요.'], [[row('다', { kind: 'repeat' })], '되풀이 1개가 멈춰요.'],
  ]) {
    const m = await mount(chat(tasks));
    await press(button('여기서부터 다시'));
    assert.equal(all('button').filter((b) => b.textContent === '여기서부터 다시').length, 2, '말 아래와 확인 창');
    assert.match(text(), /이 말부터 다시 할까요\?/);
    assert.equal(/멈춰요/.test(text()), !!line, text());
    if (line) assert.ok(text().includes(line), text());
    await m.end();
  }
});
