// 앱 켜기·홈·메모·찾기·알림 검토(2026-12-23)에서 나온 것. 화면 부품을 작은 문서 흉내 위에 실제로 띄워 봐요(창 없이).
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { heldTimers, later } from './support/heldTimers.mjs';
import { miniDom } from './support/miniDom.mjs';

const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-home-review-'));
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
export { default as SearchPalette } from './src/dialogs/SearchPalette.jsx';
export { default as WhenFields } from './src/components/WhenFields.jsx';
export { UpdateNeed } from './src/components/UpdateNeed.jsx';
export { default as Auth, ConnectScreen, IdentityScreen } from './src/components/Auth.jsx';
export { SpaceSettingsDialog } from './src/dialogs/SpaceDialogs.jsx';
export { default as Onboarding, StartList } from './src/components/Onboarding.jsx';
export { default as Settings } from './src/dialogs/Settings.jsx';
export { default as DeleteAccount } from './src/dialogs/AccountDelete.jsx'; export { noteConn } from './src/lib/appNotice.js'; export { useWait } from './src/lib/useRecovery.js';`, resolveDir: app, loader: 'jsx',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
const inOrder = (n) => [n, ...[...(n.childNodes || [])].flatMap(inOrder)];
function compareDocumentPosition(o) { const list = inOrder(dom.doc.body); return list.indexOf(o) > list.indexOf(this) ? 4 : 2; }
dom.doc.createElement = (tag) => Object.assign(make(tag), { compareDocumentPosition, style: { setProperty() {}, removeProperty() {} }, dataset: {}, value: '', setSelectionRange() {}, scrollIntoView() {}, getClientRects: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }), animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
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
  getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '' }), ResizeObserver: nothing, MutationObserver: nothing, HTMLElement: class {}, Element: class {}, Node: class { static DOCUMENT_POSITION_FOLLOWING = 4; },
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
/** 시험마다 필요한 통로만 넣고, 나머지는 빈 목록을 줘요 */
const roomOf = (own) => { dom.view.room = new Proxy(own, { get: (o, k) => (k in o ? o[k] : String(k).startsWith('on') ? () => () => {} : async () => []) }); };

test('보통 2: 워크스페이스 설정에서 글을 고치고 바로 [닫기]나 ×를 눌러도 첫 클릭이 사라지지 않고, 하던 저장을 마친 뒤 닫혀요', async () => {
  for (const how of ['닫기', '×']) {
    let release; let closed = 0; let patches = 0;
    roomOf({ api: (method) => { if (method !== 'PATCH') return Promise.resolve({ members: [], rooms: [] }); patches += 1; return new Promise((ok, no) => { release = { ok, no }; }); } });
    const space = { id: 3, name: '가나다 팀', description: '', canManage: true, canStages: false, supportsSettingsPatch: true, memberCount: 1, org: '', defaultStages: [] };
    const dlg = await mount(h(ui.SpaceSettingsDialog, { space, user: { id: 1, email: 'a@b.c' }, online: new Set(), onClose: () => { closed += 1; }, onToast() {}, onChanged() {} }));
    const desc = all('input').find((x) => x.attrs.id === 'space-edit-desc');
    await act(async () => props(desc).onChange({ target: { value: '새 설명' } }));
    const btn = () => all('button').find((x) => (how === '×' ? String(x.attrs.class).includes('modal-x') : x.textContent === '닫기' && String(x.attrs.class) === 'btn'));
    const box = all('.space-save-box')[0];
    // 마우스를 누르는 순간 포커스가 단추로 옮겨 가며 칸 묶음의 blur 가 먼저 일어나 저장이 시작돼요
    await act(async () => props(box).onBlur({ currentTarget: box, relatedTarget: btn() }));
    assert.equal(patches, 1);
    assert.ok(btn() && !props(btn()).disabled, `${how}: 저장하는 동안에도 누를 수 있어요`);
    await act(async () => props(btn()).onClick({}));
    assert.equal(closed, 0, '저장이 끝나기 전에는 닫지 않아요');
    await act(async () => release.ok({ space: { ...space, description: '새 설명' } }));
    await wait(5);
    assert.equal(closed, 1, `${how}: 저장이 끝나면 닫혀요`);
    assert.equal(patches, 1, '한 번만 저장해요');
    await dlg.end();
  }
});

test('보통 2: 하던 저장이 실패하면 닫지 않고 까닭을 보여요', async () => {
  let release; let closed = 0;
  roomOf({ api: (method) => (method !== 'PATCH' ? Promise.resolve({ members: [], rooms: [] }) : new Promise((ok, no) => { release = { ok, no }; })) });
  const space = { id: 3, name: '가나다 팀', description: '', canManage: true, canStages: false, supportsSettingsPatch: true, memberCount: 1, org: '', defaultStages: [] };
  const dlg = await mount(h(ui.SpaceSettingsDialog, { space, user: { id: 1, email: 'a@b.c' }, online: new Set(), onClose: () => { closed += 1; }, onToast() {}, onChanged() {} }));
  await act(async () => props(all('input').find((x) => x.attrs.id === 'space-edit-desc')).onChange({ target: { value: '새 설명' } }));
  const box = all('.space-save-box')[0];
  const btn = all('button').find((x) => x.textContent === '닫기' && String(x.attrs.class) === 'btn');
  await act(async () => props(box).onBlur({ currentTarget: box, relatedTarget: btn }));
  await act(async () => props(btn).onClick({}));
  await act(async () => release.no(new Error('서버에 닿지 못했어요')));
  await wait(5);
  assert.equal(closed, 0);
  assert.match(dom.doc.body.textContent, /서버에 닿지 못했어요/);
  await dlg.end();
});

const typeIn = (el, value) => act(async () => props(el).onChange({ target: { value }, currentTarget: el }));
const BASE = 'draft:https://a.example:7:memo:';

test('보통 4: 메모에 쓰던 글은 로그아웃하거나 계정을 뺄 때 그 계정 것만 지워져요', async () => {
  const { sessionKeys, strayDrafts } = await import('../src/lib/draftKey.js');
  const { memoDraftBase } = await import('../src/lib/memoDraft.js');
  assert.equal(memoDraftBase('https://a.example', 7), BASE);
  const keys = [`${BASE}new:N1`, `${BASE}5`, 'draft:https://a.example:8:memo:new:N2'];
  assert.deepEqual(sessionKeys(keys, { owner: { serverUrl: 'https://a.example', userId: 7 } }), keys.slice(0, 2));
  assert.deepEqual(sessionKeys(keys, { holdDrafts: true }), [], '로그인이 만료된 것이면 남겨요');
  assert.deepEqual(strayDrafts(keys, [{ serverUrl: 'https://a.example', userId: 7 }]), keys.slice(2));
  assert.match(read('src/App.jsx'), /<HomeBook key=\{sessionGen\.current\}[^>]*draftBase=\{memoDraftBase\(config\.serverUrl, user\.id\)\}/);
});

const channel = (id, title) => ({ id, title, joined: true, memberCount: 3, spaceId: 1 });
const person = (id, name) => ({ id, title: name, joined: true, memberCount: 2, dm: { userId: id, name } });
const words = (b) => (b.querySelector('.palette-name') || b.querySelector('.palette-snippet') || b.querySelector('.palette-title')).textContent;
const rowsShown = () => all('.palette-item').map(words);
const onRow = () => all('.palette-item.on').map(words).join('|');
const search = (value) => typeIn(all('input').find((x) => x.attrs.role === 'combobox'), value);
const enter = () => act(async () => props(all('input').find((x) => x.attrs.role === 'combobox')).onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} }));
const palette = (own = {}) => h(ui.SearchPalette, { rooms: [], space: { id: 1, isDefault: true }, spaces: [], onClose() {}, onOpen() {}, onAgent() {}, bots: [], onBot() {}, ...own });

test('보통 3: 이름이 똑같은 채널은 맞는 채널이 많아도 맨 위에 보여요("n개 더" 뒤에 숨지 않음)', async () => {
  roomOf({ askStatus: async () => ({ on: true }) });
  const opened = [];
  const rooms = [...Array.from({ length: 9 }, (_, i) => channel(i + 1, `프로젝트 ${i + 1} 공지`)), channel(99, '공지'), channel(98, '공지 모음')];
  const win = await mount(palette({ rooms, onOpen: (id) => opened.push(id) }));
  await search('공지');
  assert.deepEqual(rowsShown().slice(0, 2), ['공지', '공지 모음']);
  await enter();
  assert.deepEqual(opened, [99]);
  await win.end();
});

test('보통 3: 작업·서비스 봇·받지 않은 방도 자르기 전에 이름이 맞는 것부터', async () => {
  const { agentGroup, botGroup, leadGroup } = await import('../src/lib/paletteGroups.js');
  const rows = [...Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, name: `결제 ${i} 배포` })), { key: 'me', name: '배포' }];
  assert.equal(agentGroup(rows, { query: '배포' }).hits[0].row.key, 'me');
  assert.equal(botGroup([...Array.from({ length: 9 }, (_, i) => ({ id: i, name: `팀 ${i} 요약` })), { id: 99, name: '요약' }], { query: '요약' }).hits[0].id, 99);
  const long = [{ id: 'channel', hits: [{ t: '주간 회의 자료 모음' }], nameOf: (x) => x.t }];
  assert.equal(leadGroup(long, '주간 회의 자료 모음').lead, 'channel', '이름과 똑같이 치면 낱말이 많아도 그곳이 먼저');
  assert.equal(leadGroup(long, '주간 회의 자료').lead, '');
  assert.match(read('electron/main.mjs'), /return bestFirst\(hits, q, \(\[, r\]\) => r\.title\)\.slice\(0, 100\)/);
});

test('낮음 1: #점심 은 채널만, @김하늘 은 사람·봇만 이름으로 찾아요', async () => {
  roomOf({});
  const rooms = [channel(1, '점심'), channel(2, '김하늘 환영'), person(3, '김하늘'), person(4, '점심봇담당')];
  const win = await mount(palette({ rooms, bots: [{ id: 7, name: '김하늘 비서', handle: 'sky' }] }));
  await search('#점심');
  assert.deepEqual(rowsShown(), ['점심']);
  await search('@김하늘');
  assert.deepEqual(rowsShown(), ['김하늘', '김하늘 비서']);
  await win.end();
});

test('낮음 5: 늦게 온 결과가 처음 고른 줄을 바꾸거나 그 위에 끼지 않아요', async () => {
  const asked = []; const opened = [];
  let far;
  roomOf({ askStatus: async () => ({ enabled: true, agent: { name: 'Claude Code' } }), searchMessages: async () => [] });
  const win = await mount(palette({ onAsk: (text) => asked.push(text), onOpen: (id) => opened.push(id), findRooms: () => new Promise((ok) => { far = ok; }) }));
  await search('공지');
  const before = onRow();
  assert.match(before, /공지/);
  await wait(230);
  await act(async () => far([channel(50, '공지')]));
  assert.equal(rowsShown()[1], '공지', '받지 않았던 채널은 그 아래에 나와요');
  assert.equal(onRow(), before);
  assert.equal(rowsShown()[0], before, '맨 위도 그대로');
  await enter();
  assert.deepEqual([asked, opened], [['공지'], []]);
  await win.end();
});

test('낮음 5: 메시지를 찾는 동안 누른 ↵ 가 "할 수 있는 일"을 하지 않아요', async () => {
  const did = []; const opened = [];
  let found;
  roomOf({ searchMessages: () => new Promise((ok) => { found = ok; }) });
  const win = await mount(palette({ rooms: [channel(1, '점심')], onAction: { newRoom: () => did.push('newRoom'), newChannel: () => did.push('newChannel') }, onOpen: (...x) => opened.push(x) }));
  await search('새 채널');
  assert.ok(rowsShown().length >= 1, '할 수 있는 일은 보여요');
  await enter();
  assert.deepEqual(did, []);
  await wait(230);
  await act(async () => found([{ id: 9, roomId: 1, authorId: 3, authorName: '김하늘', roomTitle: '점심', body: '새 채널 만들까요', createdAt: '2026-12-01T00:00:00Z' }]));
  assert.match(onRow(), /새 채널 만들까요/);
  await enter();
  assert.deepEqual(opened, [[1, 9, undefined]]);
  assert.deepEqual(did, []);
  await win.end();
});

test('낮음 2: 연결한 에이전트가 있으면 "연결하세요"가 아니라 기본 에이전트를 정하라고 안내해요', async () => {
  for (const [connected, line, button] of [[true, '기본 에이전트를 정하면 AI에게 물어볼 수 있어요', '기본 에이전트 정하기'], [false, '에이전트를 연결하면 AI에게 물어볼 수 있어요', '에이전트 연결'], [undefined, '에이전트를 연결하면 AI에게 물어볼 수 있어요', '에이전트 연결']]) {
    roomOf({ askStatus: async () => ({ enabled: true, agent: null, connected }) });
    let opened = 0;
    const win = await mount(palette({ onAsk() {}, onAgents: () => { opened += 1; } }));
    const box = all('.palette-askno')[0];
    assert.equal(box.textContent, line + button);
    await act(async () => props(box.querySelector('button')).onClick());
    assert.equal(opened, 1);
    await win.end();
  }
});

test('낮음 3: 플랫폼 이름 뒤 조사는 읽는 소리에 맞춰요', async () => {
  const { withJosa, subjectJosa } = await import('../core/i18n/josa.mjs');
  for (const [name, is, topic, to] of [['GitHub Copilot', '이', '은', '으로'], ['Devin', '이', '은', '으로'], ['Grok', '이', '은', '으로'], ['Cline', '이', '은', '으로'], ['Claude', '가', '는', '로'], ['Codex', '가', '는', '로'], ['OpenCode 2', '가', '는', '로']]) {
    assert.equal(subjectJosa(name), is, name);
    assert.equal(withJosa(name, '은는'), name + topic);
    assert.equal(withJosa(name, '으로로'), name + to);
  }
  assert.equal(withJosa('(이름)', '이가'), '(이름)가', '끝소리를 모르면 받침 없는 쪽');
});

test('낮음 3: 플랫폼 이름 바로 뒤에 굳은 조사를 적지 않아요(ko 사전)', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../core/i18n/ko/', import.meta.url);
  const bad = [];
  for (const f of readdirSync(dir)) read(`core/i18n/ko/${f}`).split('\n').forEach((line, i) => {
    if (/^\s*\/\//.test(line)) return;
    if (/\{(p\.)?(platformName2?|cliName|agent|ai|platform)( \|\| '[^']*')?\}(가|는|를|로|와|은|이|을|과|으로)(?=[ ,.)?!'`])/.test(line)) bad.push(`${f}:${i + 1}`);
  });
  assert.deepEqual(bad, []);
});

test('낮음 4: 업데이트 화면에서도 다른 계정으로 로그인하거나 로그아웃해 나갈 수 있어요', async () => {
  roomOf({});
  const did = [];
  const need = (own) => h(ui.UpdateNeed, { update: { required: 1 }, progress: null, onRecheck() {}, onOther: () => did.push('other'), ...own });
  const win = await mount(need({ onSignOut: async () => { did.push('out'); } }));
  const links = () => all('.au-need-out')[0].querySelectorAll('button');
  assert.deepEqual([...links()].map((b) => b.textContent), ['계정 바꾸기', '로그아웃']);
  for (const b of links()) await act(async () => props(b).onClick({}));
  assert.deepEqual(did, ['other', 'out']);
  await win.draw(need({ onSignOut: null }));
  assert.deepEqual([...links()].map((b) => b.textContent), ['계정 바꾸기'], '저장된 로그인이 없으면 로그아웃은 없어요');
  await win.end();
});

test('낮음 11: 쓰는 중에 서버가 옛 앱을 더 받지 않아도(4401 update_required) 저장된 로그인을 지우지 않고, 천천히 다시 붙어요', async () => {
  const { Connection } = await import('../core/connection.mjs');
  const { connText } = await import('../src/lib/appNotice.js');
  const socks = [];
  class FakeSocket extends EventTarget { constructor(url) { super(); this.url = url; this.readyState = 1; socks.push(this); } send() {} close() {} end(code, reason) { this.dispatchEvent(Object.assign(new Event('close'), { code, reason })); } }
  const conn = new Connection({ WebSocket: FakeSocket, fetch: async () => new Response(JSON.stringify({ ok: true, wsAuth: 'message' }), { status: 200 }) });
  conn.socketImpl = FakeSocket;
  conn.configure({ serverUrl: 'http://127.0.0.1:1', token: 'keep' });
  const seen = [];
  for (const ev of ['outdated', 'unauthorized']) conn.on(ev, (r) => seen.push(r ? `${ev}:${r}` : ev));
  try {
    await conn.connect();
    socks[0].end(4401, 'update_required');
    assert.deepEqual(seen, ['outdated'], '로그인이 끝났다고 알리지 않아요');
    assert.equal(conn.token, 'keep');
    assert.deepEqual([conn.state.status, conn.state.reason], ['waiting', 'outdated']);
    assert.equal(connText(conn.state), '새 버전으로 업데이트하면 다시 연결돼요.');
    conn.reconnectNow(); // [다시 확인]·앱이 앞에 옴: 기다리지 않고 바로 다시 해 봐요
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(socks.length, 2);
    socks[1].end(4401, 'expired');
    assert.deepEqual(seen, ['outdated', 'unauthorized:expired'], '정말 끝난 로그인은 그대로 알려요');
  } finally { conn.disconnect(); }
  const main = read('electron/main.mjs');
  assert.match(main, /if \(status === 'connected'\) \{\n\s+setOutdated\(false\);/);
  assert.match(main, /if \(on \? outdated && orchestrator\.me : !outdated\) return;/);
});

test('낮음 8: [다른 날짜]는 목록 안에서 바로 보이고, 달력은 앱 언어로 나와요', async () => {
  const { monthGrid, dayLabel } = await import('../src/lib/whenDays.js');
  const now = new Date(2026, 11, 23, 17, 10);
  roomOf({});
  let value = '2026-12-24T09:00';
  const el = () => h(ui.WhenFields, { value, now, onChange: (v) => { value = v; } });
  const win = await mount(el());
  const trigger = () => win.c.querySelectorAll('button')[0];
  // 고르기 칸(Select)에 넘긴 값: 메뉴를 띄우는 자리 계산은 창이 있어야 해서 여기서는 부품이 받은 줄로 봐요
  const select = () => { let f = trigger()[Object.keys(trigger()).find((k) => k.startsWith('__reactFiber$'))]; while (!f.memoizedProps?.options) f = f.return; return f.memoizedProps; };
  assert.equal(select().options.length, 8, '한 주 + 다른 날짜: 내리지 않아도 보여요');
  assert.equal(select().options.at(-1).label, '다른 날짜');
  await act(async () => select().onChange('far'));
  assert.equal(win.c.querySelectorAll('input').length, 0, '기기 언어로 나오는 날짜 칸을 쓰지 않아요');
  const cal = () => win.c.querySelector('.when-cal');
  assert.match(cal().textContent, /^2026년 12월일월화수목금토/);
  const nav = () => cal().querySelectorAll('.icon-btn');
  assert.equal(props(nav()[0]).disabled, true, '지난달로는 갈 수 없어요');
  await act(async () => props(nav()[1]).onClick({}));
  const day = cal().querySelectorAll('.when-cal-d').find((b) => b.textContent === '20');
  assert.equal(day.attrs['aria-label'], '2027년 1월 20일 (수)');
  await act(async () => props(day).onClick({}));
  assert.equal(value, '2027-01-20T09:00');
  await win.draw(el());
  assert.equal(cal(), null, '고르면 접혀요');
  assert.match(trigger().textContent, /2027년 1월 20일 \(수\)/);
  await win.end();
  const { setLocale } = await import('../core/i18n/index.mjs');
  setLocale('en');
  try {
    const m = monthGrid('2027-01', now);
    assert.equal(m.title, 'January 2027');
    assert.deepEqual(m.week, ['S', 'M', 'T', 'W', 'T', 'F', 'S']);
    assert.equal(dayLabel('2027-01-20', now), 'Wed, Jan 20, 2027');
  } finally { setLocale('ko'); }
  const dec = monthGrid('2026-12', now);
  assert.equal(dec.cells.length, 35);
  assert.deepEqual([dec.cells[0].value, dec.cells[0].out, dec.cells.find((c) => c.value === '2026-12-22').off, dec.cells.find((c) => c.value === '2026-12-23').off], ['2026-11-29', true, true, false]);
});

test('낮음 12: 나갔던 방에 다시 들어오면 다음에 빠질 때 까닭을 알려요', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const openRoom = useCallback\([^\n]*\n\s+if \(leavingRoom\.current === id\) leavingRoom\.current = null;/);
  assert.match(app, /sessionGen\.current \+= 1;\n\s+leavingRoom\.current = null;/);
});

// ---------- 로그인·가입 화면(DM-32~38, MA1-04·07·08·19~21, MR-24)
const auth = (own = {}) => h(ui.Auth, { serverUrl: 'https://a.example', lastEmail: '', notice: '', onLoggedIn() {}, onSwitchAccount() {}, ...own });
const byText = (sel, text) => all(sel).find((x) => x.textContent.trim() === text);
const title = () => all('.au-head')[0].childNodes[0].textContent;
const field = (id) => all('input').find((x) => x.attrs.id === id);
const type = (el, value) => act(async () => props(el).onChange({ target: { value }, currentTarget: el }));
const click = (el) => act(async () => { await props(el).onClick({ currentTarget: el, preventDefault() {}, stopPropagation() {} }); });
const submit = () => act(async () => { await props(all('form')[0]).onSubmit({ preventDefault() {} }); });
const info = { signupApproval: true, signupCode: true, accountRecovery: true, trustedDeviceRecovery: true, passwordMin: 6 };

test('MA1-07: 계정을 더하는 로그인 화면은 제목이 계정 추가이고 이메일이 비어 있으며, [취소]로 쓰던 계정에 바로 돌아가요', async () => {
  roomOf({ serverInfo: async () => info, accounts: async () => [] });
  let back = 0;
  await mount(auth({ adding: { id: 'x', add: true }, onCancelAdd: async () => { back += 1; } }));
  assert.equal(title(), '계정 추가');
  assert.equal(props(field('email')).value, '');
  await click(byText('.au-back', '취소'));
  assert.equal(back, 1);
  const app = read('src/App.jsx');
  assert.match(app, /setAddFrom\(from && r\.status === 'none' \? \{ id: from, add: !r\.email \} : null\);[^\n]*\n\s+setConfig\(\(c\) => \(\{ \.\.\.c, serverUrl: r\.serverUrl \|\| c\.serverUrl, lastEmail: r\.email \|\| '' \}\)\);/);
  assert.match(app, /onClick=\{\(\) => logout\(true\)\}>\{tNow\('nav\.app\.otherAccount'\)\}/, 'MA1-19: 맞지 않던 계정의 이메일을 채워 두지 않아요');
});

test('로그인이 만료된 계정의 줄: 이름 아래 이메일, 오른쪽에 다시 로그인. 누르면 이메일을 채우고 비밀번호를 비움', async () => {
  const row = (own) => ({ userId: 1, title: '', tone: 1, serverUrl: 'https://a.example', current: false, ...own });
  let changed; const picked = [], focused = [];
  dom.doc.getElementById = (id) => ({ focus: () => focused.push(id) });
  let list = [row({ id: 'a', name: '하나', email: 'a@x.test', ended: true }), row({ id: 'b', name: '둘', email: 'b@x.test' }), row({ id: 'c', name: '셋', email: 'c@x.test' })];
  roomOf({ serverInfo: async () => info, accounts: async () => list, accountsExpired: async () => ({ c: true }), onAccountsChanged: (f) => { changed = f; return () => {}; } });
  await mount(auth({ lastEmail: 'a@x.test', onSwitchAccount: async (id) => { picked.push(id); return list.find((a) => a.id === id).email; } }));
  const view = () => all('.saved-account-pick').map((x) => [x.textContent, props(x)['aria-label']]);
  assert.deepEqual(view(), [['하하나a@x.test다시 로그인', '하나, a@x.test, 다시 로그인'], ['둘둘b@x.test', '둘로 전환'], ['셋셋c@x.test다시 로그인', '셋, c@x.test, 다시 로그인']]);
  await type(field('password'), '앞서 친 것');
  await click(all('.saved-account-pick')[0]); // 이미 그 이메일이 채워져 있어도
  await wait(5);
  assert.deepEqual([picked, props(field('email')).value, props(field('password')).value, focused], [['a'], 'a@x.test', '', ['password']]);
  await click(all('.saved-account-pick')[2]);
  await wait(5);
  assert.deepEqual([picked, props(field('email')).value], [['a', 'c'], 'c@x.test']);
  await click(all('.saved-account-pick')[1]);
  await wait(5);
  assert.deepEqual([props(field('email')).value, focused.length], ['b@x.test', 3], '표시가 없던 줄도 비밀번호를 받아야 하면 그 칸으로');
  list = list.slice(1); await act(async () => { await changed(); });
  assert.equal(all('.saved-account-pick').length, 2, '그 뒤에 삭제된 계정의 줄은 바로 빠짐');
  assert.equal(all('.au-srv').length, 0, '서버가 하나면 주소를 보이지 않아요');
  list = [list[0], row({ id: 'd', name: '둘', email: 'b@x.test', serverUrl: 'https://b.example' })]; await act(async () => { await changed(); });
  assert.deepEqual(all('.au-srv').map((x) => x.textContent), ['a.example', 'b.example'], '이메일이 같은 두 회사를 가려요');
  delete dom.doc.getElementById;
});

/** 재설정 화면을 여는 데 필요한 통로. 넘긴 것만 바꿔요 */
const recoveryRoom = (own = {}) => roomOf({ serverInfo: async () => info, accounts: async () => [], recoveryStart: async () => ({}), recoveryCheck: async () => ({ ok: true }),
  deviceRecoveryStart: async () => ({ state: 'waiting', expiresAt: new Date(Date.now() + 9 * 60e3 + 41500).toISOString() }), deviceRecoveryStatus: async () => ({ state: 'waiting' }), deviceRecoveryCancel: async () => {}, ...own });
const openRecovery = async (own = {}) => { const m = await mount(auth({ lastEmail: `na${(openRecovery.n = (openRecovery.n || 0) + 1)}@example.com`, ...own })); await click(byText('.au-link', '비밀번호를 잊었나요?')); return m; };
/** 이메일 → 번호 → 새 비밀번호까지 */
const toDevice = async (own) => { const m = await openRecovery(own); await submit(); await type(field('recovery-code'), '12345678'); await type(field('recovery-password'), 'abcdef1'); await submit(); return m; };
const pick = (text) => all('.rec-pick').find((x) => x.textContent.startsWith(text));
const stepText = () => all('.au-stepbar')[0]?.textContent;

test('DM-34·35·MR-07·시안 34: 비밀번호를 잊었을 때는 한 화면에 할 일 하나씩, 이메일 → 번호 → 새 비밀번호 → 로그인된 기기 차례예요', async () => {
  const asked = []; const checked = [];
  recoveryRoom({ recoveryCheck: async (_url, _email, code) => { checked.push(code); return { ok: true }; },
    deviceRecoveryStart: async (_url, data) => { asked.push(data); return { state: 'waiting', expiresAt: new Date(Date.now() + 9 * 60e3 + 41500).toISOString() }; } });
  await openRecovery({ lastEmail: 'na@example.com' });
  assert.equal(stepText(), '새 비밀번호 1/4');
  assert.deepEqual(all('input').map((x) => x.attrs.id), ['recovery-email']);
  await submit();
  assert.equal(all('.au-head')[0].textContent, '인증번호 8자리를 입력해 주세요na@example.com', '어디로 보냈는지는 부제로 한 번만');
  assert.deepEqual(all('input').map((x) => x.attrs.id), ['recovery-code']);
  assert.equal(all('.au-ro').length + all('.au-fixed').length, 0);
  assert.doesNotMatch(page(), /스팸함/);
  assert.equal(all('.au-resend')[0].querySelectorAll('svg').length, 0, 'D-23: 다시 받기는 글자만');
  await type(field('recovery-code'), '12345678');
  assert.deepEqual(checked, ['12345678'], '다 넣는 대로 확인해요');
  assert.equal(title(), '새 비밀번호 정하기');
  assert.deepEqual(all('input').map((x) => x.attrs.id), ['recovery-password'], '비밀번호는 한 번만 적고 눈으로 확인해요(결정 48)');
  assert.doesNotMatch(page(), /로그아웃돼요/, '기기를 고르는 화면에서 한 번만 말해요');
  await type(field('recovery-password'), 'abcdef1');
  await submit();
  assert.equal(title(), '로그인된 Mac이나 폰이 있나요?');
  assert.equal(page().match(/다른 기기에서는 로그아웃돼요\./g).length, 1, '승인해 준 기기도 로그아웃된다는 것을 고르기 전에 알려요');
  assert.equal(stepText(), '새 비밀번호 4/4');
  assert.match(pick('네, 있어요').textContent, /그대로 남아요/);
  assert.match(pick('아니요, 없어요').textContent, /다시 볼 수 없어요/);
  assert.equal(asked.length, 0);
  await click(pick('네, 있어요'));
  assert.deepEqual(asked, [{ email: 'na@example.com', code: '12345678', newPassword: 'abcdef1' }]);
  assert.equal(all('.au-head')[0].textContent, '로그인된 기기에서 승인해 주세요');
  assert.match(page(), /승인을 기다리는 중10분 남음/);
  assert.equal(all('input').length, 0);
  assert.doesNotMatch(page(), /••••|abcdef1/);
});

test('시안 34: 뒤로는 한 걸음씩, 적은 것은 그대로예요', async () => {
  let cancelled = 0;
  recoveryRoom({ deviceRecoveryCancel: async () => { cancelled += 1; } });
  await toDevice();
  await click(pick('네, 있어요'));
  await click(all('.au-back')[0]);
  assert.equal(cancelled, 1, '기다리다 돌아가면 그 요청을 거둬요');
  assert.equal(title(), '로그인된 Mac이나 폰이 있나요?');
  await click(all('.au-back')[0]);
  assert.equal(props(field('recovery-password')).value, 'abcdef1');
  await click(all('.au-back')[0]);
  assert.equal(title(), '인증번호 8자리를 입력해 주세요');
  await submit();
  assert.equal(title(), '새 비밀번호 정하기', '맞는 번호가 그대로 있어 다시 적지 않아요');
  await click(all('.au-back')[0]);
  await click(byText('.au-back', '이메일 바꾸기'));
  assert.equal(title(), '비밀번호 재설정');
  await click(byText('.au-back', '로그인'));
  assert.equal(title(), '로그인');
});

test('시안 34: 번호가 틀리면 그 칸에서 말하고, 확인하지 못한 것이면 번호를 지우지 않아요. 확인하는 길이 없는 옛 서버는 그냥 넘어가요', async () => {
  let fail = { code: 'bad_recovery_code' };
  recoveryRoom({ recoveryCheck: async () => { if (fail) throw Object.assign(new Error('번호가 맞지 않아요.'), fail); return { ok: true }; } });
  await openRecovery();
  await submit();
  await type(field('recovery-code'), '11111111');
  assert.equal(title(), '인증번호 8자리를 입력해 주세요');
  assert.equal(all('.au-err')[0].textContent, '번호가 맞지 않아요.');
  assert.equal(props(field('recovery-code')).value, '');
  fail = { code: 'offline' };
  await type(field('recovery-code'), '12345678');
  assert.equal(props(field('recovery-code')).value, '12345678');
  fail = null;
  await submit();
  assert.equal(title(), '새 비밀번호 정하기');
  await click(all('.au-back')[0]);
  fail = { code: 'not_found' };
  await submit();
  assert.equal(title(), '새 비밀번호 정하기');
});

for (const org of [false, true]) test(`시안 34·결정 60: 거절되거나 시간이 지나면 번호부터 다시 받고, 정했던 비밀번호는 바로 비워요. 거절된 뒤에는 로그인된 기기의 승인${org ? '이나 회사 관리자의 임시 비밀번호' : ''}로만 돼요`, async () => {
  const real = Date.now; let skip = 0; Date.now = () => real() + skip;
  try {
    let state = 'rejected'; let blocked = false; let asks = 0; const until = new Date(real() + 864e5).toISOString();
    recoveryRoom({ deviceRecoveryStart: async () => { asks += 1; return { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() }; }, deviceRecoveryStatus: async () => ({ state }),
      recoveryCheck: async () => { if (blocked) throw Object.assign(new Error('막힘'), { code: 'recovery_rejected', detail: { until, ...(org ? { orgCanReset: true } : {}) } }); return { ok: true }; } });
    await toDevice();
    await click(pick('네, 있어요'));
    await wait(1100);
    assert.equal(title(), '로그인된 기기에서 거절했어요');
    assert.ok(props(all('.au-resend')[0]).disabled, '방금 보냈으면 1분은 기다려요');
    skip = 61e3;
    await wait(1100);
    state = 'waiting'; blocked = true;
    await click(byText('button', '인증번호 다시 받기'));
    assert.equal(title(), '인증번호 8자리를 입력해 주세요');
    await type(field('recovery-code'), '87654321');
    assert.equal(title(), '새 비밀번호 정하기');
    assert.match(page(), /다른 기기에서는 로그아웃돼요\./, '기기를 고르는 걸음이 없으면 여기서 말해요');
    assert.equal(props(field('recovery-password')).value, '', '끝난 요청에 쓴 비밀번호는 바로 비워요');
    await type(field('recovery-password'), 'abcdef1');
    await submit();
    assert.equal(asks, 2);
    assert.equal(title(), '로그인된 기기에서 승인해 주세요');
    assert.equal(byText('button', '로그인된 기기가 없어요'), undefined);
    assert.match(page(), org ? /로그인된 기기가 없으면 회사 관리자에게 임시 비밀번호를 받거나 [^ ]+까지 기다려 주세요\./ : /로그인된 기기가 없으면 [^ ]+부터 새로 정할 수 있어요\./, '때는 줄 사이에서 갈라지지 않아요');
    state = 'expired';
    await wait(4100);
    assert.equal(title(), '승인 시간이 지났어요');
  } finally { Date.now = real; }
});

test('재설정하다 이메일을 바꾸면 앞에서 정한 비밀번호가 다음 계정으로 넘어가지 않아요', async () => {
  let fail = true; const done = [];
  recoveryRoom({ deviceRecoveryStart: async () => { if (fail) throw Object.assign(new Error('번호가 맞지 않아요.'), { code: 'bad_recovery_code' }); return { state: 'waiting' }; },
    recoveryFinish: async (_url, email, _code, password) => { done.push([email, password]); return { id: 2, email }; } });
  await toDevice({ lastEmail: 'first@example.com' });
  await click(pick('네, 있어요'));
  assert.equal(title(), '인증번호 8자리를 입력해 주세요', '번호가 끝나면 번호 화면으로');
  fail = false;
  await click(all('.au-back')[0]);
  await type(field('recovery-email'), 'second@example.com');
  await submit();
  await type(field('recovery-code'), '87654321');
  assert.equal(title(), '새 비밀번호 정하기', '비밀번호를 건너뛰지 않아요');
  assert.equal(props(field('recovery-password')).value, '');
  await type(field('recovery-password'), 'second-pw');
  await submit();
  await click(pick('아니요, 없어요')); await click(all('.au-ack')[0]); await click(all('.danger-solid')[0]);
  assert.deepEqual(done, [['second@example.com', 'second-pw']]);
});

test('번호가 중간에 끝나도 같은 이메일이면 정해 둔 비밀번호로 이어 가요', async () => {
  let fail = true;
  recoveryRoom({ deviceRecoveryStart: async () => { if (fail) throw Object.assign(new Error('번호가 맞지 않아요.'), { code: 'bad_recovery_code' }); return { state: 'waiting' }; } });
  await toDevice();
  await click(pick('네, 있어요'));
  fail = false;
  await type(field('recovery-code'), '87654321');
  assert.equal(title(), '로그인된 Mac이나 폰이 있나요?');
});

test('[내가 한 일이 아니에요]로 왔으면 로그인된 기기에 부탁하지 않고, 잃는 것을 확인한 뒤 바로 정해요', async () => {
  let asked = 0; let blocked = false; const done = []; const until = new Date(Date.now() + 5 * 3600e3).toISOString();
  recoveryRoom({ deviceRecoveryStart: async () => { asked += 1; return { state: 'waiting' }; }, recoveryFinish: async (_url, email, _code, password) => { done.push([email, password]); return { id: 2, email }; },
    recoveryCheck: async () => { if (blocked) throw Object.assign(new Error('막힘'), { code: 'recovery_rejected', detail: { until } }); return { ok: true }; } });
  const { expiredNotice } = await import('../src/lib/notices.js');
  const m = await mount(auth({ lastEmail: 'victim@example.com', notice: expiredNotice('password_recovered') }));
  await click(all('.au-notme')[0]);
  await submit();
  assert.equal(stepText(), '새 비밀번호 2/3');
  await type(field('recovery-code'), '12345678');
  assert.equal(stepText(), '새 비밀번호 3/3');
  await type(field('recovery-password'), 'abcdef1');
  assert.ok(byText('button', '재설정하기'), '다음 걸음이 없으니 단추가 무엇을 하는지 말해요');
  assert.match(page(), /다른 기기에서는 로그아웃돼요\./);
  await submit();
  assert.equal(all('.rec-pick').length, 0, '로그인된 기기는 그 사람 것일 수 있어 묻지 않아요');
  assert.match(page(), /비밀번호를 재설정할까요\?/);
  assert.match(page(), /다시 볼 수 없어요/);
  assert.doesNotMatch(page(), /로그인된 기기/);
  await click(all('.au-ack')[0]); await click(all('.danger-solid')[0]);
  assert.deepEqual([asked, done], [0, [['victim@example.com', 'abcdef1']]]);
  await m.end();
  // 그 사람이 이미 거절해 막아 둔 때: 그 기기에 부탁하지 않고 언제부터 되는지만 알려요
  blocked = true;
  await mount(auth({ lastEmail: 'victim2@example.com', notice: expiredNotice('password_recovered') }));
  await click(all('.au-notme')[0]);
  await submit();
  await type(field('recovery-code'), '12345678');
  assert.equal(title(), '인증번호 8자리를 입력해 주세요');
  assert.match(all('.au-err')[0].textContent, /^[^ ]+부터 비밀번호를 새로 정할 수 있어요\.$/);
  assert.equal(props(field('recovery-code')).value, '12345678');
  blocked = false;
  await submit();
  assert.equal(title(), '새 비밀번호 정하기', '그때가 되면 이어서 정해요');
  assert.equal(asked, 0);
});

test('시안 34: 끊기면 그렇게 말하고 이어지면 저절로 계속해요. 다시 알리기는 서버가 알려 주는 만큼만 있어요', async () => {
  let down = true; let asks = 0;
  recoveryRoom({ deviceRecoveryStart: async () => { asks += 1; return { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() }; },
    deviceRecoveryStatus: async () => { if (down) throw Object.assign(new Error('끊김'), { code: 'offline' }); return { state: 'waiting' }; } });
  await toDevice();
  await click(pick('네, 있어요'));
  await wait(1100);
  assert.match(page(), /다시 연결하는 중/);
  assert.doesNotMatch(page(), /승인을 기다리는 중/);
  down = false;
  await wait(4100);
  assert.match(page(), /승인을 기다리는 중/);
  for (const n of [2, 3]) { await click(byText('button', '다시 알리기')); await wait(1000); assert.equal(asks, n); }
  assert.equal(byText('button', '다시 알리기'), undefined, '번호 하나에 세 번까지만 알려요');
});

test('[다시 알리기]와 상태 확인이 겹쳐도 요청이 끊기지 않아요: 누를 때 한 번만 묻고, 새로 만드는 동안에는 묻지 않고, 앞 요청에 대한 답은 언제 와도 버려요', async (t) => {
  const polls = heldTimers(t, /^check\d*$/), live = { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() };
  for (const when of ['묻기 전', '만드는 동안', '만든 뒤']) {
    let starting = null; let asked = null; let asks = 0; let cancels = 0;
    recoveryRoom({ deviceRecoveryStart: async () => { if (starting) await starting; return live; }, deviceRecoveryStatus: () => { asks += 1; const slow = asks === 1 && asked; return slow || Promise.resolve(live); }, deviceRecoveryCancel: async () => { cancels += 1; } });
    const m = await toDevice();
    await click(pick('네, 있어요'));
    assert.equal(polls.size, 1);
    const ended = async () => act(async () => { asked.go({ state: 'expired' }); }); // 앱은 앞 요청을 이미 거둬서 끝났다고 답해요
    if (when !== '묻기 전') { asked = later(); await act(async () => polls.fire()); assert.equal(asks, 1); }
    starting = later();
    const pressed = click(byText('button', '다시 알리기'));
    await act(async () => {});
    if (when === '묻기 전') await act(async () => polls.fire());
    assert.equal(asks, when === '묻기 전' ? 1 : 2, '새로 만드는 동안에는 묻지 않아요(1번은 누를 때 물은 것)');
    if (when === '만드는 동안') await ended();
    assert.equal(polls.size, 0, when);
    starting.go();
    await pressed;
    if (when === '만든 뒤') await ended();
    asked = null;
    assert.equal(polls.size, 1, `${when}: 새 요청의 상태를 이어서 물어요`);
    const before = asks;
    await act(async () => polls.fire());
    assert.equal(asks, before + 1);
    assert.equal(title(), '로그인된 기기에서 승인해 주세요', when);
    assert.equal(cancels, 0, when);
    await m.end();
  }
});

test('승인한 바로 뒤 [다시 알리기]를 누르면 새로 부탁하지 않고 그 승인으로 로그인해요', async (t) => {
  heldTimers(t, /^check\d*$/); // 4초마다의 확인보다 먼저 누른 때
  for (const [name, answer] of Object.entries({ 승인: { state: 'approved', carried: true }, 거절: { state: 'rejected' }, 끊김: null })) {
    let starts = 0; let cancels = 0; let finished = 0;
    recoveryRoom({ deviceRecoveryStart: async () => { starts += 1; return { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() }; }, deviceRecoveryFinish: async () => { finished += 1; return { id: 1 }; }, deviceRecoveryCancel: async () => { cancels += 1; },
      deviceRecoveryStatus: async () => { if (!answer) throw Object.assign(new Error('연결할 수 없어요.'), { code: 'offline' }); return answer; } });
    const m = await toDevice();
    await click(pick('네, 있어요'));
    await click(byText('button', '다시 알리기'));
    await act(async () => {});
    assert.equal(starts, 1, name);
    assert.equal(finished, name === '승인' ? 1 : 0, name);
    if (name === '거절') assert.match(page(), /거절/);
    if (name === '끊김') { assert.equal(title(), '로그인된 기기에서 승인해 주세요'); assert.equal(cancels, 0); assert.doesNotMatch(page(), /연결할 수 없어요\./); }
    await m.end();
  }
});

test('상태 확인이 승인을 먼저 알았으면, [다시 알리기]가 먼저 물은 "기다리는 중" 답이 늦게 와도 새로 부탁하지 않고 로그인해요', async (t) => {
  const polls = heldTimers(t, /^check\d*$/);
  let starts = 0; let finished = 0; const asked = [];
  recoveryRoom({ deviceRecoveryStart: async () => { starts += 1; return { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() }; }, deviceRecoveryFinish: async () => { finished += 1; return { id: 1 }; },
    deviceRecoveryStatus: () => { asked.push(later()); return asked.at(-1); } });
  await toDevice();
  await click(pick('네, 있어요'));
  const pressed = click(byText('button', '다시 알리기'));
  await act(async () => {});
  await act(async () => polls.fire());
  assert.equal(asked.length, 2);
  await act(async () => { asked[1].go({ state: 'approved', carried: true }); });
  await act(async () => { asked[0].go({ state: 'waiting' }); });
  await pressed;
  await act(async () => {});
  assert.deepEqual([starts, finished], [1, 1]);
});

test('남은 시간을 세다가 그 찰나에 끝나도 0까지 세요(시계를 한 번만 읽어요)', async (t) => {
  const was = { now: Date.now, set: globalThis.setInterval, clear: globalThis.clearInterval };
  t.after(() => { Date.now = was.now; globalThis.setInterval = was.set; globalThis.clearInterval = was.clear; });
  let at = 1e6; const once = []; const ticks = new Set();
  Date.now = () => once.shift() ?? at;
  globalThis.setInterval = (fn) => { ticks.add(fn); return fn; };
  globalThis.clearInterval = (fn) => { ticks.delete(fn); };
  const Left = () => h('b', null, String(ui.useWait(1e6 + 60e3)));
  await mount(h(Left));
  assert.equal(page(), '60');
  const tick = () => act(async () => { for (const fn of [...ticks]) fn(); });
  at = 1e6 + 60e3;
  once.push(at - 1); // 첫 읽기는 끝나기 바로 앞, 그다음 읽기는 끝난 때
  await tick();
  await tick();
  assert.equal(page(), '0');
  assert.equal(ticks.size, 0);
});

test('재설정 화면 왼쪽 그림은 로그인된 기기에 실제로 뜨는 물음과 같은 글이에요', async () => {
  recoveryRoom({});
  await toDevice();
  assert.equal(all('.au-dev')[0].textContent, 'Oh! About이 로그인, 내가 한 건가요?새 기기에서 비밀번호를 새로 정하고 있어요.거절승인');
});

test('[다시 알리기]를 보내지 못하면 기기를 고르는 화면에서 까닭을 말하고, 번호와 비밀번호는 그대로예요', async (t) => {
  const polls = heldTimers(t, /^check\d*$/);
  let down = false; const sent = [];
  recoveryRoom({ deviceRecoveryStart: async (_url, data) => { if (down) throw Object.assign(new Error('연결할 수 없어요.'), { code: 'offline' }); sent.push(data); return { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() }; },
    deviceRecoveryStatus: async () => ({ state: 'waiting' }) });
  await toDevice();
  await click(pick('네, 있어요'));
  down = true;
  await click(byText('button', '다시 알리기'));
  assert.equal(polls.size, 0, '앞 요청은 끝나서 더 묻지 않아요');
  assert.equal(title(), '로그인된 Mac이나 폰이 있나요?');
  assert.match(page(), /연결할 수 없어요\./);
  down = false;
  await click(pick('네, 있어요'));
  assert.equal(title(), '로그인된 기기에서 승인해 주세요');
  assert.deepEqual(sent[1], sent[0]);
});

test('DM-33: 가입 신청이 받아들여지지 않으면 옆 그림이 승인 대기로 남지 않아요', async () => {
  const src = read('src/components/Auth.jsx');
  assert.match(src, /scene=\{rejected \? 'intro' : 'admin'\}/);
});

test('MA1-04·MR-24: 첫 계정의 번호는 서버 로그에 있다고 알리고, 견본 메일의 번호는 가려요', async () => {
  let by = 'operator';
  roomOf({ serverInfo: async () => info, accounts: async () => [], signupCode: async () => ({ ok: true, expiresInSec: 600, ...(by ? { by } : {}) }) });
  for (const mailed of [false, true]) {
    by = mailed ? '' : 'operator';
    const one = await mount(auth());
    await click(byText('.au-link', '가입 신청'));
    for (const [id, v] of [['name', '나주인'], ['email', 'na@example.com'], ['password', 'abcdef1'], ['password2', 'abcdef1']]) await type(field(id), v);
    await submit();
    const text = dom.doc.body.textContent;
    if (mailed) { assert.match(text, /이메일을 확인해 주세요/); assert.match(text, /••• •••/); } else assert.match(text, /인증번호를 확인해 주세요서버 로그에 있는 번호를/);
    assert.doesNotMatch(text, /581|820/);
    assert.match(text, /가입 2\/2/);
    await one.end();
  }
});

test('MA1-21: 처음 넣은 번호가 시간이 지난 것이면 너무 많이 틀렸다고 하지 않아요', async () => {
  const { signupCodeError } = await import('../src/lib/org.js');
  assert.equal(signupCodeError({ code: 'bad_code', detail: { left: 0 } }), '인증번호가 맞지 않거나 시간이 지났어요. 번호를 다시 받아 주세요.');
  assert.match(signupCodeError({ code: 'bad_code', detail: { left: 3 } }), /3번 더/);
});

test('MA1-08: 삭제 요청이 닿지 않았으면 그 결과를 로그인 화면에서 말해요', async () => {
  const { expiredNotice } = await import('../src/lib/notices.js');
  assert.equal(expiredNotice('deletion_not_received'), '계정 삭제 요청이 접수되지 않았어요. 삭제하려면 로그인한 뒤 다시 요청해 주세요.');
  assert.match(read('electron/main.mjs'), /if \(!store\.get\('token'\)\) return \{ status: 'deletion_not_received' \};/);
});

test('DM-32·37·38·DP-19: 제목은 늘 같은 자리이고, 비밀번호 조건은 한 번만 보여요', async () => {
  const css = read('src/auth.css');
  assert.match(css, /\.au-scroll > \.au-card \{ margin-block: max\(72px, calc\(18vh - 52px\)\) auto; \}/);
  assert.match(css, /\.au-lead \{ position: absolute;[^}]*bottom: calc\(100% \+ 10px\);/, '단계 막대와 ‹ 는 제목을 밀지 않아요');
  assert.match(css, /\.pv-msg \.avatar\.au-av \{ width: 30px; height: 30px; font-size: var\(--fs-ui\); \}/, "사람은 앱 안처럼 동그라미");
  roomOf({ serverInfo: async () => info, accounts: async () => [] });
  await mount(auth());
  await click(byText('.au-link', '가입 신청'));
  assert.equal(all('.au-meter')[0].textContent, '', '적기 전에는 칸 안의 글만');
  await type(field('password'), 'abc');
  assert.equal(all('.au-meter')[0].textContent, '3자 더 필요해요');
});

// ---------- 필요 없는 안내 문구 없애기(D-24): 글을 다듬지 않고, 그 글이 필요 없게 앱이 알아서 해요
const page = () => dom.doc.body.textContent;

test('D-24: 로그인 화면은 소개·당연한 말·같은 말을 되풀이하지 않아요', async () => {
  roomOf({ serverInfo: async () => info, accounts: async () => [], login: async () => { throw Object.assign(new Error('잠김'), { code: 'locked', detail: { retryAfter: 90 } }); } });
  const one = await mount(auth({ lastEmail: 'na@example.com' }));
  assert.equal(all('.au-head')[0].childNodes.length, 1, '제목만(앱 소개는 왼쪽 판에 있어요)');
  assert.doesNotMatch(all('.au-keep')[0].parentNode.textContent, /열려요|로그아웃돼요/);
  await type(field('password'), 'abcdef1');
  await submit();
  assert.match(page(), /로그인 시도가 많아 잠시 막았어요/);
  assert.doesNotMatch(page(), /잠시 기다린 뒤/, '언제 다시 되는지는 남은 시간이 말해요');
  assert.equal((page().match(/1:[23]\d 뒤에 다시 시도할 수 있어요/g) || []).length, 1, '남은 시간은 한 곳에만');
  assert.equal(all('.au-go')[0].textContent, '로그인');
  await one.end();
  await mount(auth({ adding: { id: 'x', add: true }, onCancelAdd() {} }));
  assert.equal(all('.au-head')[0].childNodes.length, 1, '계정 추가도 제목만');
});

test('D-24: 스팸함 이야기는 번호를 다시 받은 사람에게만 해요', async () => {
  const real = Date.now; let skip = 0;
  Date.now = () => real() + skip;
  try {
    roomOf({ serverInfo: async () => info, accounts: async () => [], signupCode: async () => ({ ok: true, expiresInSec: 600 }) });
    await mount(auth());
    await click(byText('.au-link', '가입 신청'));
    for (const [id, v] of [['name', '나주인'], ['email', 'na@example.com'], ['password', 'abcdef1'], ['password2', 'abcdef1']]) await type(field(id), v);
    await submit();
    assert.equal(all('.au-head')[0].textContent, '이메일을 확인해 주세요na@example.com으로 보낸 번호를 입력해 주세요.');
    assert.doesNotMatch(page(), /붙여 넣어|스팸함/);
    skip = 61e3;
    await wait(1100);
    assert.equal(all('.au-resend')[0].textContent, '인증번호 다시 받기');
    assert.equal(all('.au-resend')[0].querySelectorAll('svg').length, 0, '그림 없이 글자만(D-23)');
    await click(all('.au-resend')[0]);
    assert.match(page(), /스팸함도 확인해 주세요/);
  } finally { Date.now = real; }
});

test('D-24: 로그인된 기기에서 승인하면 다시 누르지 않아도 새 비밀번호로 로그인돼요', async () => {
  let finished = 0; let user = null; let state = 'waiting'; let carried = true;
  recoveryRoom({ deviceRecoveryStatus: async () => ({ state, carried }), deviceRecoveryFinish: async () => { finished += 1; return { id: 1, email: 'na@example.com' }; } });
  const one = await toDevice({ onLoggedIn: (u) => { user = u; } });
  await click(pick('네, 있어요'));
  state = 'approved';
  await wait(1100);
  assert.equal(finished, 1);
  assert.equal(user?.id, 1);
  await one.end();
  // 메모와 봇 기억이 함께 오지 않았을 때는 저절로 넘어가지 않고, 잃는 것을 한 번 물어요
  state = 'waiting'; carried = false; user = null;
  await toDevice({ onLoggedIn: (u) => { user = u; } });
  await click(pick('네, 있어요'));
  state = 'approved';
  await wait(1100);
  assert.equal(finished, 1);
  await submit();
  assert.equal(finished, 1);
  assert.match(page(), /옮기지 않고 로그인할까요/);
  await click(all('.au-ack')[0]);
  await click(all('.danger-solid')[0]);
  assert.equal(finished, 2);
  assert.equal(user?.id, 1);
});

test('D-24·결정 50: 로그인된 기기 없이 재설정하면 잃는 것을 확인 창에서 한 번 묻고, ⌘↵ 로는 되지 않아요', async () => {
  const LOST = /다시 볼 수 없어요/g; let done = 0;
  recoveryRoom({ recoveryFinish: async () => { done += 1; return { id: 1 }; } });
  await openRecovery();
  assert.doesNotMatch(page(), LOST);
  await submit();
  await type(field('recovery-code'), '12345678');
  await type(field('recovery-password'), 'abcdef1');
  assert.doesNotMatch(page(), LOST, '아직 잃는지 모르는 사람에게 겁주지 않아요');
  await submit();
  await click(pick('아니요, 없어요'));
  assert.equal(done, 0);
  assert.equal(all('.modal')[0].textContent.match(LOST).length, 1);
  assert.doesNotMatch(all('.modal')[0].textContent, /⌘|↵|로그아웃/);
  assert.ok(props(all('.danger-solid')[0]).disabled);
  await click(all('.au-ack')[0]);
  await click(byText('.danger-solid', '재설정하기'));
  assert.equal(done, 1);
});

test('시안 34: 기기 승인을 모르는 서버는 세 걸음이고, 마지막에 같은 확인 창을 거쳐요', async () => {
  let done = 0;
  recoveryRoom({ serverInfo: async () => ({ ...info, trustedDeviceRecovery: false }), recoveryFinish: async () => { done += 1; return { id: 1 }; } });
  await openRecovery();
  assert.equal(stepText(), '새 비밀번호 1/3');
  await submit();
  await type(field('recovery-code'), '12345678');
  await type(field('recovery-password'), 'abcdef1');
  await click(byText('button', '재설정하기') || all('.au-go')[0]);
  await submit();
  assert.equal(done, 0);
  await click(all('.au-ack')[0]);
  await click(all('.danger-solid')[0]);
  assert.equal(done, 1);
});

test('결정 62: 비밀번호가 바뀌어 로그아웃된 기기에는 [내가 한 일이 아니에요]가 있고, 누르면 비밀번호를 새로 정해요', async () => {
  const { expiredNotice } = await import('../src/lib/notices.js');
  recoveryRoom();
  for (const reason of ['password_recovered', 'password_changed', 'device_removed', 'expired', '']) {
    const m = await mount(auth({ lastEmail: 'na@example.com', notice: reason && expiredNotice(reason) }));
    const link = byText('.au-link', '내가 한 일이 아니에요');
    assert.equal(!!link, reason.startsWith('password_'), reason);
    if (link) {
      await click(link);
      assert.equal(all('.au-head')[0].textContent, '비밀번호 재설정이메일 비밀번호도 함께 바꿔 주세요.');
      assert.equal(props(field('recovery-email')).value, 'na@example.com');
    }
    await m.end();
  }
  assert.equal(expiredNotice('password_recovered'), '비밀번호를 새로 정해서 로그아웃됐어요.');
});

test('본인 확인은 메모와 봇 기억을 옮기므로 다른 기기의 로그아웃만 말하고, 하던 작업은 있을 때만 말해요', async () => {
  for (const working of [false, true]) {
    roomOf({ serverInfo: async () => info, identityStart: async () => ({}), identityCheck: async () => ({ working }) });
    const m = await mount(h(ui.IdentityScreen, { serverUrl: 'https://a.example', email: `me${working}@example.com`, place: '공지', roomId: 1, onClose() {} }));
    await submit();
    await type(field('temp-code'), '12345678');
    assert.equal(all('.au-hint')[0].textContent, `다른 기기에서는 로그아웃돼요.${working ? ' 하던 에이전트 작업도 멈춰요.' : ''}`);
    assert.doesNotMatch(page(), /다시 볼 수 없어요/);
    await m.end();
  }
});

test('기기에서 거절해 막힌 하루에도 임시 비밀번호로 온 사람은 번호 걸음을 지나 마칠 수 있고, 그래도 막히면 언제부터 되는지만 말해요', async () => {
  let org = false;
  const blocked = () => { throw Object.assign(new Error('막힘'), { code: 'recovery_rejected', detail: { until: new Date(Date.now() + 5 * 3600e3).toISOString(), ...(org ? { orgCanReset: true } : {}) } }); };
  for (const how of ['open', 'closed', 'org']) {
    const open = how === 'open'; org = how === 'org';
    const done = []; let user = null;
    roomOf({ serverInfo: async () => ({ ...info, resetCode: 'mail' }), accounts: async () => [], login: async () => { throw Object.assign(new Error('새로 정해 주세요'), { code: 'must_change' }); },
      recoveryStart: async () => ({}), recoveryCheck: async () => blocked(), resetFinish: async (...a) => { if (!open) blocked(); done.push(a.slice(2, 4)); return { id: 1 }; } });
    const m = await mount(auth({ lastEmail: `temp${how}@example.com`, onLoggedIn: (u) => { user = u; } }));
    await type(field('password'), 'temp-pass');
    await submit();
    await type(field('temp-code'), '12345678');
    assert.equal(title(), '새 비밀번호 정하기');
    for (const id of ['new-pw', 'new-pw2']) await type(field(id), 'abcdef1');
    await submit();
    if (open) { assert.deepEqual(done, [['abcdef1', '12345678']]); assert.deepEqual(user, { id: 1 }); } else {
      assert.match(page(), org ? /부터 비밀번호를 새로 정할 수 있어요\. ?회사 관리자에게 임시 비밀번호를 새로 받으면 바로 정할 수 있어요\./ : /부터 비밀번호를 새로 정할 수 있어요\./);
      if (!org) assert.doesNotMatch(page(), /회사 관리자/);
      assert.doesNotMatch(page(), /로그인된 기기에서 승인/, '모든 기기가 로그아웃돼 승인할 기기가 없어요');
    }
    await m.end();
  }
});

test('D-24: 연결하지 못했을 때 앱 속사정(몇 번째·점검) 대신 인터넷이 끊겼는지만 말해요', async () => {
  roomOf({});
  const screen = (tries) => h(ui.ConnectScreen, { serverUrl: 'https://a.example', tries, onRetry() {}, onSignOut() {} });
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const line = (onLine) => Object.defineProperty(globalThis, 'navigator', { value: { onLine }, configurable: true });
  line(true);
  const one = await mount(screen(1));
  assert.equal(all('.au-head')[0].textContent, '서버에 연결하고 있어요');
  assert.doesNotMatch(page(), /확인해 주세요|번째|초마다/);
  await one.draw(screen(5));
  assert.equal(all('.au-head')[0].textContent, '서버에 연결할 수 없어요');
  assert.doesNotMatch(page(), /번 시도|점검|물어봐|저장된 로그인/);
  line(false);
  await one.draw(screen(6));
  assert.equal(all('.au-head')[0].textContent, '인터넷에 연결되지 않았어요');
  if (real) Object.defineProperty(globalThis, 'navigator', real); else delete globalThis.navigator;
});

test('D-24: 새 버전이 아직 없으면 다시 눌러 보라고 하지 않고 앱이 스스로 찾아요', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  roomOf({});
  let looked = 0; let rechecked = 0;
  const need = (update) => h(ui.UpdateNeed, { update, progress: null, onLook: async () => { looked += 1; }, onRecheck: async () => { rechecked += 1; }, onOther() {} });
  const win = await mount(need({ required: 1 }));
  assert.match(page(), /새 버전을 찾고 있어요\./, '아직 읽지 못했을 수도 있으니 준비하고 있다고 하지 않아요');
  assert.doesNotMatch(page(), /잠시 뒤|관리자에게/);
  await act(async () => t.mock.timers.tick(60_000));
  assert.equal(looked, 1);
  assert.equal(rechecked, 0, '저절로 하는 것은 버전 읽기뿐이라 로그인 화면으로 바뀌지 않아요');
  await click(byText('button', '다시 확인'));
  assert.equal(rechecked, 1, '막힌 것을 푸는 일은 눌렀을 때만');
  await win.draw(need({ required: 1, version: '2.0.0', canInstall: true }));
  assert.equal(all('.btn.primary')[0].textContent, '업데이트');
  assert.doesNotMatch(page(), /이어서 사용할 수 있어요/);
  await act(async () => t.mock.timers.tick(120_000));
  assert.equal(looked, 1, '받을 것이 있으면 더 찾지 않아요');
  // 저절로 하는 확인은 메인에서도 막힘을 풀지 않아요(풀면 로그인 화면으로 바뀌고, 로그인하면 또 막혀요)
  assert.match(read('src/App.jsx'), /onLook=\{\(\) => window\.room\.updateCheck\(true\)\}/);
  assert.match(read('electron/preload.cjs'), /updateCheck: \(look = false\) => call\('update:check', look === true\)/);
  assert.match(read('electron/main.mjs'), /if \(!look && !store\.get\('token'\) && !updateVersion\) setOutdated\(false\);/);
});

test('업데이트 화면의 [명령 복사]는 잠시 "복사했어요"였다가 돌아와요', async (t) => {
  const copied = [];
  roomOf({ copyText: async (v) => { copied.push(v); return true; } });
  await mount(h(ui.UpdateNeed, { update: { required: 1, version: '2.0.0', canInstall: false, command: 'curl x' }, progress: null, onLook() {}, onRecheck() {}, onOther() {} }));
  const main = () => all('.btn.primary')[0];
  const before = main().textContent;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await click(main());
  assert.deepEqual(copied, ['curl x']);
  assert.notEqual(main().textContent, before);
  await act(async () => t.mock.timers.tick(5000));
  assert.equal(main().textContent, before);
});

test('D-24: 계정 삭제 결과는 단추를 누르지 않아도 저절로 확인돼요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { watchDeletion, DELETION_SLOWEST_MS } = await import('../src/lib/deletionWatch.js');
  const said = []; const answers = [new Error('끊김'), { state: 'processing' }, { state: 'server_removed' }];
  let asked = 0;
  const stop = watchDeletion({ check: async () => { const a = answers[asked]; asked += 1; if (a instanceof Error) throw a; return a; }, onResult: (r) => said.push(r) });
  const step = async () => { t.mock.timers.tick(DELETION_SLOWEST_MS); for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
  await step();
  assert.deepEqual(said, [], '아직 모르면 화면을 바꾸지 않아요');
  await step();
  assert.deepEqual(said, ['deletion_processing']);
  await step();
  assert.deepEqual(said, ['deletion_processing', 'deletion_removed']);
  await step();
  assert.equal(asked, 3, '결과를 알면 그만 물어요');
  stop();
  const src = read('src/App.jsx');
  assert.match(src, /watchDeletion\(\{ check: \(\) => window\.room\.checkAccountDeletion\(\)/);
  assert.doesNotMatch(read('src/components/Auth.jsx'), /onDeletionCheck/);
  // 방금 이 Mac 에서 삭제를 요청해 로그인 화면으로 온 때도 결과를 알 때까지 확인해요(앱을 다시 켤 때까지 "삭제하고 있어요"로 남지 않게)
  assert.match(src, /setAuthNotice\(expiredNotice\(reason\)\);\n\s*setDeletionOpen\(reason === 'deletion_processing'\);/);
  const { expiredNotice } = await import('../src/lib/notices.js');
  assert.equal(expiredNotice('deletion_unconfirmed'), '계정 삭제 결과를 확인하고 있어요.');
});

test('D-24: 가입한 뒤 저절로 로그인하지 못했을 때만 로그인하라고 하고, 승인 대기를 떠나면 비밀번호를 지워요', async () => {
  let status = 'active';
  roomOf({ serverInfo: async () => ({ ...info, signupCode: false }), accounts: async () => [], signup: async () => ({ user: { status, approvalBy: 'app', orgAdminCandidate: true } }), login: async () => { throw Object.assign(new Error('끊김'), { code: 'x' }); } });
  const fill = async () => { await click(byText('.au-link', '가입 신청')); for (const [id, v] of [['name', '나주인'], ['email', 'na@example.com'], ['password', 'abcdef1'], ['password2', 'abcdef1']]) await type(field(id), v); await submit(); };
  const one = await mount(auth());
  await fill();
  assert.equal(title(), '로그인');
  assert.equal(all('.au-err')[0].textContent, '가입은 됐어요. 로그인해 주세요.');
  await one.end();
  status = 'pending';
  await mount(auth());
  await fill();
  assert.equal(all('.au-head')[0].textContent, '승인을 기다리고 있어요');
  assert.equal(all('.au-autolog')[0].textContent, '앱 관리자가 승인하면 자동으로 로그인돼요.', '폰과 같은 말');
  assert.doesNotMatch(page(), /회사 관리자가 돼요|가입 방식/);
  await click(byText('button', '로그인 화면으로'));
  assert.equal(props(field('password')).value, '');
});

test('계정 삭제의 답을 받지 못하면 앱이 스스로 결과만 확인하고, 그래도 모를 때만 말해요(삭제 요청은 다시 보내지 않아요)', async () => {
  const asked = []; let sent = 0;
  let answer = async () => { throw Object.assign(new Error('offline'), { code: 'offline' }); };
  let pending = false;
  roomOf({
    serverInfo: async () => ({ accountDeletion: true }), accountDeletionPending: async () => pending,
    api: async () => ({ handoffs: [] }),
    deleteAccount: async () => { sent += 1; pending = true; throw Object.assign(new Error('offline'), { code: 'offline' }); },
    checkAccountDeletion: async () => { asked.push(1); return answer(); },
  });
  await mount(h(ui.DeleteAccount, {}));
  await wait(5);
  await click(byText('button', '삭제…'));
  await wait(5);
  assert.equal((page().match(/되돌릴 수 없/g) || []).length, 1, '되돌릴 수 없다는 말은 한 번만');
  const boxes = all('input');
  await type(boxes[0], 'pw');
  await act(async () => props(all('input')[1]).onChange({ target: { checked: true } }));
  await act(async () => props(all('form')[0]).onSubmit({ preventDefault() {} }));
  await wait(30);
  assert.equal(asked.length, 1, '바로 확인해요');
  assert.match(page(), /삭제됐는지 확인하는 중/);
  assert.doesNotMatch(page(), /확인하지 못했어요/);
  await wait(7300);
  assert.equal(asked.length, 3);
  assert.match(page(), /삭제됐는지 확인하지 못했어요\..*다시 확인/);
  assert.ok(!byText('button', '삭제…'), '결과를 모르는 동안에는 다시 삭제할 수 없어요');
  await act(async () => { ui.noteConn(false); });
  assert.match(page(), /삭제됐는지 확인하지 못했어요/, '끊긴 동안에도 무엇을 모르는지 그대로 말해요');
  assert.doesNotMatch(page(), /연결되면 보여 드려요/);
  await act(async () => { ui.noteConn(true); });
  await wait(5);
  assert.equal(asked.length, 4, '다시 연결되면 바로 확인해요');
  answer = async () => { pending = false; return { state: 'not_received' }; };
  await click(all('.fail-row')[0]); // 줄 전체가 [다시 확인] 단추예요
  await wait(20);
  assert.match(page(), /삭제 요청이 접수되지 않았어요\. 다시 시도해 주세요\./);
  assert.ok(byText('button', '삭제…'));
  assert.equal(sent, 1);
});

// ---------- 처음 설정(D-24)
const me = { id: 1, name: '나주인', email: 'na@example.com', title: '', tone: null, photoV: 0 };
const setup = (own = {}) => h(ui.Onboarding, { flow: 'full', user: me, prefs: {}, onPrefs() {}, onUser() {}, onProgress() {}, onFinish() {}, onQuit() {}, onToast() {}, ...own });
/** 이 Mac 에서 찾은 에이전트. have: { 번호: 로그인 상태 }, 나머지는 설치 안 됨 */
const agentsOf = (have, ids = null) => Object.fromEntries([...new Set([...Object.keys(have), 'claude', 'codex', 'gemini'])].filter((id) => !ids || ids.includes(id)).map((id) => [id, { connected: have[id] === 'on', available: id in have, login: have[id] === 'on' ? 'local' : have[id] || 'missing' }]));
/** 창으로 돌아오는 일을 흉내 내요 */
const hearFocus = () => {
  const list = new Set(); const was = [dom.view.addEventListener, dom.view.removeEventListener];
  dom.view.addEventListener = (type, fn) => { if (type === 'focus') list.add(fn); };
  dom.view.removeEventListener = (type, fn) => { list.delete(fn); };
  return { back: () => act(async () => { for (const fn of [...list]) await fn(); }), end() { [dom.view.addEventListener, dom.view.removeEventListener] = was; } };
};
const scanned = async () => { for (let i = 0; i < 80 && !all('.ob-agtool').length && !all('.ob-agemp').length; i += 1) await wait(50); };

test('D-24: 처음 설정은 단계마다 제목과 고르는 것만 보이고, 미리보기 풀이·당연한 말·같은 말을 되풀이하지 않아요', async () => {
  roomOf({ detectLocalAgents: async () => agentsOf({ claude: 'local' }) });
  const seen = [];
  for (const step of ['welcome', 'profile', 'look', 'agents', 'bot', 'notify', 'done']) {
    const m = await mount(setup({ step }));
    if (step === 'agents') { await wait(400); assert.match(page(), /이 Mac에서 찾는 중/); seen.push(page()); await scanned(); }
    assert.equal(all('.cap').length, 0, `${step}: 미리보기 위아래 풀이말`);
    assert.ok(all('.ob-sub').every((x) => x.textContent.trim()), `${step}: 빈 설명 줄`);
    seen.push(page());
    await m.end();
  }
  const text = seen.join('\n');
  for (const no of [/2분이면/, /내 모습이에요/, /첫 글자와 선택한 색/, /뒤의 앱까지/, /ACP/, /한 번 물어요/, /조용히 쌓아/, /숫자가 붙어요/, /언제든/, /비워 두면/, /미리보기/, /가운데서 선택/, /눌러 보세요/, /이렇게 보여요/, /사람이 내려요/, /살펴보고 있어요/, / 확인 중 · /]) assert.doesNotMatch(text, no);
  assert.match(text, /다른 에이전트는 설정 › 에이전트에서 추가해요\./, '목록에 없는 에이전트를 연결하는 길은 한 줄 남겨요');
  assert.equal(text.match(/나중에 설정에서 바꿀 수 있어요/g).length, 1);
});

test('D-24: 처음 설정을 닫으면 묻지 않고 바로 닫혀요. [계속]을 누르지 않은 이름·사진·별칭은 저장하지 않아요', async () => {
  const calls = []; const quits = [];
  roomOf({ api: async (method, url, body) => { if (method === 'GET') return {}; calls.push([method, url, body]); return { user: { ...me, ...body, photoV: 0 } }; } });
  const close = () => click(all('.ob-x')[0]);
  const profile = await mount(setup({ step: 'profile', onQuit: (k) => quits.push(k) }));
  await type(field('obName'), '새 이름');
  await close();
  assert.deepEqual(quits, ['profile']);
  assert.deepEqual(calls, [], '남에게 보이는 이름이 말없이 바뀌지 않아요');
  assert.doesNotMatch(page(), /그만둘까요/);
  await profile.end();
  const bot = await mount(setup({ step: 'bot', onQuit: (k) => quits.push(k) }));
  await type(field('obAlias'), '일꾼');
  await close();
  assert.deepEqual(calls, []);
  assert.deepEqual(quits, ['profile', 'bot']);
  await bot.end();
  // [계속]을 누른 단계는 저장돼 있고, 다음 단계에서 닫아도 그대로예요
  const kept = await mount(setup({ step: 'profile', onQuit: (k) => quits.push(k) }));
  await type(field('obName'), '또 다른 이름');
  await click(all('.btn.primary').find((b) => b.textContent.startsWith('계속')));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2].name, '또 다른 이름');
  await close();
  assert.equal(calls.length, 1);
  assert.equal(quits.length, 3);
  await kept.end();
  // 고르는 즉시 저장하는 단계는 고른 그대로예요
  const saved = [];
  const look = await mount(setup({ step: 'look', onPrefs: (p) => saved.push(p), onQuit: (k) => quits.push(k) }));
  await click(byText('button', '촘촘하게'));
  await close();
  assert.deepEqual(saved, [{ compactChat: true }]);
  assert.equal(quits.at(-1), 'look');
  await look.end();
  // 마지막 단계에서 닫으면 끝낸 것이에요(이어 하기를 다시 권하지 않음)
  let finished = 0;
  await mount(setup({ step: 'done', onFinish: () => { finished += 1; }, onQuit: (k) => quits.push(k) }));
  await close();
  assert.equal(finished, 1);
  assert.equal(quits.length, 4);
});

test('설치하고 돌아올 때 다시 살피기는 5초에 한 번까지만(창을 자주 오가도 기록·프로그램을 계속 훑지 않게)', async (t) => {
  const asked = []; let have = {};
  roomOf({ detectLocalAgents: async (ids) => { asked.push(ids); return agentsOf(have, ids); } });
  const focus = hearFocus();
  try {
    await mount(setup({ step: 'agents' }));
    await scanned();
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    await focus.back();
    assert.equal(asked.length, 2, '처음 돌아왔을 때는 바로');
    await focus.back(); await focus.back();
    assert.equal(asked.length, 2);
    have = { claude: 'local' };
    await act(async () => { t.mock.timers.tick(5000); for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
    assert.equal(asked.length, 3, '사이에 돌아온 것도 잊지 않고 5초가 되면 한 번');
    assert.doesNotMatch(page(), /이 Mac에서 찾지 못했어요/);
  } finally { focus.end(); }
});

test('D-24: 찾지 못한 에이전트는 설치하고 앱으로 돌아오면 저절로 찾아요(다시 찾는 표시·로그인 창 없이)', async () => {
  const asked = []; let have = {}; let logins = 0;
  roomOf({ detectLocalAgents: async (ids) => { asked.push(ids); return agentsOf(have, ids); }, aiLogin: async () => { logins += 1; } });
  const focus = hearFocus();
  try {
    await mount(setup({ step: 'agents' }));
    await scanned();
    assert.match(page(), /이 Mac에서 찾지 못했어요/);
    assert.doesNotMatch(page(), /눌러 주세요/);
    assert.ok(all('.ob-agg').find((x) => /설치하지 않은 에이전트/.test(x.textContent)).attrs.class.includes('open'), '아무것도 없으면 설치 방법이 바로 보여요');
    have = { claude: 'local' };
    await focus.back();
    assert.equal(asked.length, 2);
    assert.ok(asked[1].includes('claude'), '찾지 못한 것만 다시 봐요');
    assert.equal(all('.ob-scan').length, 0, '전체를 다시 찾는 표시가 없어요');
    assert.doesNotMatch(page(), /이 Mac에서 찾지 못했어요/);
    assert.ok(byText('button', '연결'));
    // 찾은 것이 있고 설치하러 간 것도 없으면 돌아올 때마다 다시 보지 않아요
    await focus.back();
    assert.equal(asked.length, 2);
    assert.equal(logins, 0);
  } finally { focus.end(); }
});

test('D-24: 연결하지 못했을 때 설치가 안 된 것과 로그인이 안 된 것을 다른 말로 알려요', async () => {
  let have = { claude: 'local', codex: 'local' };
  roomOf({ detectLocalAgents: async (ids) => agentsOf(have, ids), connectLocalAgents: async () => ({ connected: [] }) });
  await mount(setup({ step: 'agents' }));
  await scanned();
  const row = (id) => all('.ob-ag').find((x) => x.attrs['data-ag'] === id);
  const press = (id) => click(row(id).querySelector('button'));
  await press('claude');
  assert.equal(row('claude').querySelector('.ob-agnote').textContent, 'Claude Code에 로그인되어 있지 않아요.');
  have = { claude: 'local' };
  await press('codex');
  assert.equal(row('codex').querySelector('.ob-agnote').textContent, 'Codex 설치가 필요해요.');
});

test('[모두 연결]: 연결되는 대로 그 줄부터 연결됨으로 바뀌고, 모두 끝나야 모두 연결했다고 해요', async () => {
  const waits = {}; let looks = 0;
  roomOf({
    // 처음 찾기만 답하고, 연결한 뒤 전체를 다시 살피는 것은 끝나지 않아요(느린 Mac)
    detectLocalAgents: async (ids) => { looks += 1; return looks === 1 ? agentsOf({ claude: 'local', codex: 'local', gemini: 'local' }, ids) : new Promise(() => {}); },
    connectLocalAgents: (id) => new Promise((ok, no) => { waits[id] = { ok: () => ok({ connected: [id] }), no: () => no(new Error('연결하지 못했어요.')) }; }),
  });
  await mount(setup({ step: 'agents' }));
  await scanned();
  const all3 = () => ['claude', 'codex', 'gemini'].map((id) => all('.ob-ag').find((x) => x.attrs['data-ag'] === id).querySelector('.ob-slot').textContent);
  const button = () => all('.ob-all')[0];
  const answer = (id, how = 'ok') => act(async () => { waits[id][how](); for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
  assert.equal(button().textContent, '3개 모두 연결');
  await click(button());
  assert.deepEqual([all3(), button().textContent], [Array(3).fill('연결하는 중'), '연결하는 중'], '차례를 기다리는 줄도');
  for (let i = 0; i < 100 && Object.keys(waits).length < 3; i += 1) await wait(20);
  await answer('codex');
  assert.deepEqual([all3(), button().textContent], [['연결하는 중', '연결됨', '연결하는 중'], '연결하는 중']);
  await answer('claude');
  assert.deepEqual(all3(), ['연결됨', '연결됨', '연결하는 중']);
  await answer('gemini', 'no');
  assert.deepEqual([all3(), button().textContent], [['연결됨', '연결됨', '연결'], '1개 모두 연결'], '실패한 것만 다시 누를 수 있어요');
  await click(button());
  await wait(20);
  await answer('gemini');
  assert.deepEqual([all3(), button().textContent], [Array(3).fill('연결됨'), '모두 연결했어요']);
});

test('연결 끊기: 다른 것을 연결하는 중이어도 끊은 줄이 연결됨으로 돌아오지 않고, 취소하면 그대로예요', async () => {
  let looks = 0; let answer = true;
  roomOf({
    detectLocalAgents: async (ids) => { looks += 1; return looks === 1 ? { ...agentsOf({ codex: 'local' }, ids), claude: { connected: true, available: true, login: 'local' } } : new Promise(() => {}); },
    disconnectLocalAgent: async () => answer,
    connectLocalAgents: async (id) => ({ connected: [id] }),
  });
  await mount(setup({ step: 'agents' }));
  await scanned();
  const press = (el) => act(async () => { void props(el).onClick({ currentTarget: el }); for (let i = 0; i < 10; i += 1) await Promise.resolve(); }); // 끝나지 않는 살피기를 기다리지 않게
  const slot = (id) => all('.ob-ag').find((x) => x.attrs['data-ag'] === id).querySelector('.ob-slot');
  answer = false;
  await press(slot('claude').querySelector('button'));
  assert.deepEqual([slot('claude').textContent, looks], ['연결됨', 1], '취소');
  answer = true;
  await press(slot('claude').querySelector('button'));
  assert.equal(slot('claude').textContent, '연결');
  await press(slot('codex').querySelector('button'));
  assert.deepEqual(['claude', 'codex'].map((id) => slot(id).textContent), ['연결', '연결됨']);
  // 앞의 살피기가 끝나지 않은 채 다시 연결해도 그대로 이어져요
  await press(slot('claude').querySelector('button'));
  assert.equal(slot('claude').textContent, '연결됨');
});

test('연결 끊기가 오류로 끝나면 알리고 다시 살펴서, 실제로 끊겼으면 끊긴 것으로 보여요', async () => {
  let on = true; const toasts = [];
  roomOf({
    detectLocalAgents: async () => ({ claude: { connected: on, available: true, login: 'local' } }),
    disconnectLocalAgent: async () => { on = toasts.length === 0; throw new Error('문제가 생겼어요.'); },
  });
  await mount(setup({ step: 'agents', onToast: (x) => toasts.push(x) }));
  await scanned();
  const slot = () => all('.ob-ag').find((x) => x.attrs['data-ag'] === 'claude').querySelector('.ob-slot');
  await click(slot().querySelector('button'));
  assert.deepEqual([slot().textContent, toasts.length], ['연결됨', 1], '끊기지 않았으면 그대로');
  await click(slot().querySelector('button'));
  assert.deepEqual([slot().textContent, toasts.length], ['연결', 2]);
});

test('D-24: 다시 확인하지 못한 것은 사용자가 눌렀을 때만 알려요', async () => {
  let fail = false;
  roomOf({ detectLocalAgents: async (ids) => { if (fail) throw new Error('끊김'); return agentsOf({ claude: 'local' }, ids); }, connectLocalAgents: async (id) => ({ connected: [id] }), disconnectLocalAgent: async () => true });
  const errors = []; const was = console.error; console.error = (...a) => errors.push(a.join(' '));
  try {
    const toasts = [];
    await mount(setup({ step: 'agents', onToast: (x) => toasts.push(x) }));
    await scanned();
    fail = true;
    await click(byText('button', '연결'));
    assert.ok(byText('button', '연결됨'), '연결한 것은 다시 살펴보지 못해도 연결됨으로 보여요');
    assert.equal(all('.ob-note').length, 0);
    assert.ok(errors.some((x) => x.includes('끊김')), '속 기록은 남겨요');
    await click(all('button').find((x) => x.attrs['aria-label'] === '다시 확인'));
    await wait(30);
    assert.equal(all('.ob-note')[0].textContent, '확인하지 못했어요.');
    fail = false;
    await click(byText('button', '연결됨'));
    assert.deepEqual(toasts, [], '줄이 [연결]로 돌아가 보이니 알림을 더 띄우지 않아요');
  } finally { console.error = was; }
});

test('D-24: 시작 목록은 제목으로 모르는 것에만 설명을 붙여요', async () => {
  roomOf({});
  await mount(h(ui.StartList, { onToggle() {}, onDo() {}, onFold() {}, onClose() {} }));
  assert.deepEqual(all('.ob-cht').map((x) => x.querySelectorAll('small').length), [1, 0, 0, 1]);
});

// ---------- 검색(D-24)
const message = (id, body, own = {}) => ({ id, roomId: 1, authorId: 3, authorName: '김하늘', roomTitle: '점심', body, createdAt: '2026-12-01T00:00:00Z', ...own });
const chats = (own = {}) => palette({ onAgent: null, ...own }); // 에이전트 작업 묶음 없이
const box = () => all('input').find((x) => x.attrs.role === 'combobox');

test('D-24: 검색 창은 사용법을 적어 두지 않고, 한 글자로도 메시지를 찾아요', async () => {
  const calls = [];
  roomOf({ searchMessages: async (...a) => { calls.push(a); return [message(9, '밥 먹을까요')]; } });
  const win = await mount(chats({ rooms: [channel(1, '점심')] }));
  assert.doesNotMatch(page(), /글자 이상|입력하면/);
  await search('ㅂ');
  await wait(230);
  assert.equal(calls.length, 0, '치는 중인 낱자 하나로는 찾지 않아요');
  assert.doesNotMatch(page(), /결과가 없어요/);
  await search('밥');
  await wait(230);
  assert.equal(calls[0][0], '밥');
  assert.ok(rowsShown().includes('밥 먹을까요'));
  await win.end();
  const scoped = await mount(chats({ rooms: [channel(1, '점심')], roomScope: { roomId: 1, title: '점심' } }));
  assert.doesNotMatch(page(), /글자 이상|입력하면/);
  assert.equal(box().attrs.placeholder, '메시지 검색');
  await scoped.end();
  assert.match(read('electron/searchIndex.mjs'), /const q = contentQuery\(query\);/, '색인도 같은 규칙(test/search.test.mjs)');
});

test('D-24: 더 있는 채널은 "이름을 더 입력해 주세요"가 아니라 [n개 더 보기]로 펼쳐요', async () => {
  roomOf({});
  const opened = [];
  const win = await mount(chats({ rooms: Array.from({ length: 11 }, (_, i) => channel(i + 1, `프로젝트 ${i + 1}`)), onOpen: (id) => opened.push(id) }));
  await search('프로젝트');
  assert.equal(rowsShown().length, 9);
  assert.equal(rowsShown()[8], '3개 더 보기');
  await click(all('.palette-item')[8]);
  assert.equal(rowsShown().length, 11);
  assert.equal(onRow(), '프로젝트 9', '펼친 첫 줄이 이어서 골라져요');
  assert.deepEqual(opened, []);
  await win.end();
  // 넘치는 묶음이 둘이어도 누른 묶음의 다음 줄로 이어져요(다른 묶음의 [n개 더 보기]로 건너뛰지 않음)
  const two = await mount(chats({ rooms: [...Array.from({ length: 11 }, (_, i) => channel(i + 1, `회의 ${i + 1}`)), ...Array.from({ length: 12 }, (_, i) => person(100 + i, `회의 친구 ${i + 1}`))] }));
  await search('회의');
  assert.deepEqual(rowsShown().filter((x) => /더 보기/.test(x)), ['3개 더 보기', '4개 더 보기']);
  await click(all('.palette-item').find((b) => words(b) === '3개 더 보기'));
  assert.equal(onRow(), '회의 9');
  await click(all('.palette-item').find((b) => words(b) === '4개 더 보기'));
  assert.equal(onRow(), '회의 친구 9');
  assert.equal(rowsShown().length, 23);
  await two.end();
});

test('이어서 찾다가 실패해도 보이던 메시지는 남고, 다시 시도하면 이어져요', async (t) => {
  const error = console.error; console.error = () => {}; t.after(() => { console.error = error; });
  const many = Array.from({ length: 65 }, (_, i) => message(100 - i, `배포 ${i}`)); let cut = true;
  roomOf({ searchMessages: async (_q, _s, _c, _f, limit) => { if (limit > 40 && cut) throw new Error('끊김'); return many.slice(0, limit); } });
  await mount(chats({}));
  await search('배포');
  await wait(230);
  await act(async () => props(all('.palette-list')[0]).onScroll({ currentTarget: { scrollTop: 1100, scrollHeight: 1600, clientHeight: 400 } }));
  await wait(30);
  assert.equal(rowsShown().length, 40, '보이던 결과는 그대로');
  assert.equal(all('.palette-count')[0].textContent, '메시지 40건 이상');
  const fail = all('.palette-fail')[0];
  assert.match(fail.textContent, /검색하지 못했어요/);
  const list = all('.palette-list')[0].childNodes;
  assert.ok(list.indexOf(fail) > list.indexOf(all('.palette-item.two').at(-1)), '실패는 이어질 자리(목록 끝)에서 알려요');
  cut = false;
  await click(fail.querySelector('button'));
  await wait(230);
  assert.equal(rowsShown().length, 65);
  assert.equal(all('.palette-fail').length, 0);
});

test('D-24: 메시지는 끝까지 내리면 이어서 더 나와요("더 자세히 입력해 주세요" 없음)', async () => {
  const limits = [];
  const many = Array.from({ length: 65 }, (_, i) => message(100 - i, `배포 ${i}`));
  roomOf({ searchMessages: async (_q, _s, _c, _f, limit) => { limits.push(limit); return many.slice(0, limit); } });
  const win = await mount(chats({}));
  await search('배포');
  await wait(230);
  assert.equal(rowsShown().length, 40);
  assert.equal(all('.palette-count')[0].textContent, '메시지 40건 이상');
  assert.doesNotMatch(page(), /자세히 입력/);
  const scroll = (top) => act(async () => props(all('.palette-list')[0]).onScroll({ currentTarget: { scrollTop: top, scrollHeight: 1600, clientHeight: 400 } }));
  await scroll(200);
  await wait(30);
  assert.deepEqual(limits, [40]);
  await scroll(1100);
  await wait(30);
  assert.deepEqual(limits, [40, 80]);
  assert.equal(rowsShown().length, 65);
  assert.equal(all('.palette-count')[0].textContent, '메시지 65건');
  await scroll(1150);
  await wait(30);
  assert.deepEqual(limits, [40, 80], '더 없으면 묻지 않아요');
  await win.end();
  assert.match(read('electron/main.mjs'), /handle\('search:messages', \(e, query, spaceId, rawScope, rawFilter, rawLimit\) =>/);
  assert.match(read('electron/preload.cjs'), /searchMessages: \(query, spaceId, scope, filter, limit\) => call\('search:messages', query, spaceId, scope, filter, limit\)/);
  const { searchLimit } = await import('../electron/searchIndex.mjs');
  assert.deepEqual([undefined, null, 'x', 1.5, -3, 10, 80, 5000].map(searchLimit), [40, 40, 40, 40, 40, 40, 80, 1000]);
});

test('D-24: 이전 메시지를 받는 중이면 "없어요"라고 하지 않고, 다 받으면 저절로 다시 찾아요', async () => {
  let status = { filling: true, messages: 1, saved: false }; let hits = [];
  roomOf({ searchMessages: async () => hits, searchStatus: async () => ({ ...status }) });
  const win = await mount(chats({}));
  await search('배포');
  await wait(260);
  assert.doesNotMatch(page(), /결과가 없어요/);
  assert.match(page(), /이전 메시지를 받는 중/);
  status = { filling: false, messages: 9, saved: false }; hits = [message(9, '배포했어요')];
  for (let i = 0; i < 60 && !rowsShown().includes('배포했어요'); i += 1) await wait(50);
  assert.ok(rowsShown().includes('배포했어요'));
  assert.doesNotMatch(page(), /받는 중|받은 메시지만/);
  hits = [];
  await search('없는 말');
  await wait(260);
  assert.equal(all('.palette-empty.none')[0].textContent, '‘없는 말’에 맞는 결과가 없어요.');
  await win.end();
});

test('D-24: 스레드 검색은 살피는 중·오프라인 같은 속사정을 적지 않고, 열 수 없는 메시지는 찾지 못했을 때만 알려요', async () => {
  let ready; let hits = [message(9, '배포했어요', { threadId: 5 })];
  roomOf({ prepareThreadSearch: () => new Promise((ok) => { ready = ok; }), searchMessages: async () => hits });
  const thread = { threadScope: { roomId: 1, rootId: 5 }, rooms: [channel(1, '점심')] };
  const win = await mount(chats(thread));
  assert.equal(box().attrs.placeholder, '스레드에서 검색');
  assert.equal(all('.palette-more').length, 0);
  await act(async () => ready({ partial: true }));
  await search('배포');
  await wait(230);
  assert.equal(all('.palette-more').length, 0);
  hits = [];
  await search('없는 말');
  await wait(230);
  assert.match(page(), /결과가 없어요\.[^]*아직 열 수 없는 메시지가 있어요\./);
  await win.end();
  const off = await mount(chats({ ...thread, connected: false }));
  assert.doesNotMatch(page(), /오프라인/);
  await off.end();
});

test('D-24: 메시지를 검색하지 못하면 한 문장과 다시 시도만, 까닭은 속 기록에', async () => {
  roomOf({ searchMessages: async () => { throw new Error('색인이 잠겼어요'); } });
  const errors = []; const was = console.error; console.error = (...a) => errors.push(a.join(' '));
  try {
    const win = await mount(chats({}));
    await search('배포');
    await wait(230);
    assert.match(all('.palette-fail')[0].textContent, /^메시지를 검색하지 못했어요\s*다시 시도$/);
    assert.ok(errors.some((x) => x.includes('색인이 잠겼어요')));
    await win.end();
  } finally { console.error = was; }
});

test('D-24: AI 줄은 같은 말을 두 번 하지 않고 답하는 에이전트 이름만 보여요. 쓸 수 없을 때의 안내는 입력 전에만', async () => {
  roomOf({ askStatus: async () => ({ enabled: true, agent: { id: 'claude', name: 'Claude' }, ready: 'ok' }) });
  const on = await mount(chats({ onAsk() {}, rooms: [channel(1, '점심')] }));
  assert.equal(all('.palette-label')[0].textContent, 'AI에게 묻기');
  await search('회의');
  const ask = all('.palette-item').find((x) => x.querySelector('.palette-tile.ask'));
  assert.equal(ask.querySelector('.palette-title').textContent, '회의');
  assert.equal(ask.querySelector('.palette-asksub').textContent, 'Claude');
  await on.end();
  for (const [status, line, button] of [
    [{ agent: null, connected: false }, '에이전트를 연결하면 AI에게 물어볼 수 있어요', '에이전트 연결'],
    [{ agent: { name: 'Grok' }, ready: 'check' }, '안전 확인을 마치면 AI에게 물어볼 수 있어요', '확인하러 가기'],
    [{ agent: { name: 'Grok' }, ready: 'blocked', reason: '긴 까닭' }, '기본 에이전트를 바꾸면 AI에게 물어볼 수 있어요', '기본 에이전트 바꾸기'],
  ]) {
    roomOf({ askStatus: async () => ({ enabled: true, ...status }) });
    const win = await mount(chats({ onAsk() {} }));
    assert.equal(all('.palette-askno')[0].textContent, line + button);
    await search('회의');
    assert.equal(all('.palette-askno').length, 0, '찾는 동안에는 결과 위를 차지하지 않아요');
    await win.end();
  }
});

test('D-28: 회사 관리자의 사용자 관리에는 회사 사람이 보이고, 서버가 된다고 한 사람만 비밀번호를 재설정할 수 있어요', async () => {
  const people = [
    { id: 1, name: '한지우', title: '', email: 'rep@acme.invalid', role: 'main', hidden: false, companyOnly: false, canHide: true, canResetPassword: false },
    { id: 2, name: '윤서', title: '디자이너', email: 'sub@acme.invalid', role: 'sub', hidden: false, companyOnly: false, canHide: true, canResetPassword: false },
    { id: 3, name: '박도윤', title: '', email: 'mate@acme.invalid', role: null, hidden: false, companyOnly: false, canHide: true, canResetPassword: true },
  ];
  const orgWith = (members) => ({ domain: 'acme.invalid', isPublic: false, me: { orgAdmin: true, role: 'main' }, admins: [], members, autoApprove: false });
  const sent = []; const toasts = []; let fail = null; let refreshed = 0;
  roomOf({ onEvent: () => () => {}, api: async (method, path, body) => {
    if (method === 'POST') { sent.push([path, body]); if (fail) throw Object.assign(new Error('이 계정의 비밀번호는 재설정할 수 없어요.'), fail); return { tempPassword: 'made-once-1', expiresAt: new Date(Date.now() + 864e5).toISOString(), codeBy: 'mail' }; }
    return { users: [], items: [], settings: {} };
  } });
  const view = (members, user = {}) => h(ui.Settings, { user: { id: 1, name: '한지우', email: 'rep@acme.invalid', ...user }, serverUrl: 'https://a.example', prefs: {}, initialTab: 'users', org: orgWith(members), onOrgRefresh: async () => { refreshed += 1; }, onToast: (text) => { toasts.push(text); }, onClose() {}, onChanged() {}, onUsersChanged() {} });
  const rows = () => all('.user-group').filter((g) => g.attrs['data-section'] === 'org-people').flatMap((g) => [...g.querySelectorAll('li')]);
  const items = () => all('[role="menuitem"]');
  const openMenu = (row) => act(async () => props(row.querySelectorAll('.icon-btn')[0]).onClick({ currentTarget: row }));
  let m = await mount(view(people));
  await wait(5);
  assert.equal(rows().length, 3);
  assert.equal(byText('button', '비밀번호 재설정'), undefined, '되돌릴 수 없는 일이라 줄에는 두지 않고 메뉴에만 둬요');
  assert.match(rows()[1].textContent, /윤서서브 관리자디자이너 · sub@acme\.invalid/);
  assert.equal(rows()[0].querySelectorAll('.icon-btn').length, 0, '내 줄에는 메뉴가 없어요');
  // 할 수 없는 사람의 메뉴에는 재설정이 없고, 다른 일은 그대로 있어요
  await openMenu(rows()[1]);
  assert.deepEqual(items().map((b) => b.textContent), ['프로필 보기', '이메일 복사']);
  await m.end();
  m = await mount(view(people));
  await wait(5);
  await openMenu(rows()[2]);
  assert.deepEqual(items().map((b) => b.textContent), ['프로필 보기', '이메일 복사', '비밀번호 재설정']);
  assert.match(items()[2].attrs.class, /danger/);
  await click(items()[2]);
  assert.match(page(), /박도윤님의 비밀번호를 재설정할까요\?모든 기기에서 로그아웃돼요\./);
  assert.deepEqual(sent, [], '묻기 전에는 아무것도 보내지 않아요');
  const confirm = () => all('button').find((b) => /(^| )danger-solid( |$)/.test(b.attrs.class) && b.textContent.startsWith('비밀번호 재설정'));
  await click(confirm());
  await wait(5);
  assert.deepEqual(sent, [['/api/admin/users/3/reset-password', {}]]);
  assert.match(page(), /박도윤님의 임시 비밀번호[^]*made-once-1/);
  assert.deepEqual(toasts, []);
  await m.end();
  // 그사이 역할이 바뀌어 거절되면 까닭을 알리고 회사 사람을 다시 읽어요
  fail = { code: 'org_reset_denied' };
  m = await mount(view(people));
  await wait(5);
  const before = refreshed;
  await openMenu(rows()[2]);
  await click(items()[2]);
  await click(confirm());
  await wait(5);
  assert.deepEqual(toasts, ['이 계정의 비밀번호는 재설정할 수 없어요.']);
  assert.equal(refreshed, before + 1);
  assert.doesNotMatch(page(), /임시 비밀번호를? ?만들|made-once-1/);
  await m.end();
  // 표시를 주지 않는 옛 서버에서는 목록도 단추도 없어요. 앱 관리자에게는 모든 사용자가 있는 위 목록만 보여요.
  m = await mount(view(people.map(({ canResetPassword, ...u }) => u)));
  await wait(5);
  assert.equal(rows().length, 0);
  assert.equal(byText('button', '비밀번호 재설정'), undefined);
  await m.end();
  m = await mount(view(people, { isAdmin: true }));
  await wait(5);
  assert.equal(rows().length, 0);
  await m.end();
  // 관리자는 '관리자' 묶음에만 나와요. 거기서도 같은 ⋯ 메뉴로 서브 관리자의 임시 비밀번호를 만들 수 있어요
  const admins = people.slice(0, 2).map(({ id, name, email, role }) => ({ id, name, email, role }));
  const nameOf = (r) => r.querySelectorAll('.member-name')[0].textContent;
  const list = people.map((u) => (u.id === 2 ? { ...u, canResetPassword: true } : u));
  const org = (over = {}) => ({ ...orgWith(list), admins, me: { orgAdmin: true, role: 'main', canAppoint: true }, ...over });
  const show = (o, user = {}) => h(ui.Settings, { ...view(list, user).props, org: o });
  m = await mount(show(org()));
  await wait(5);
  assert.deepEqual(rows().map(nameOf), ['박도윤']);
  const lines = () => all('.user-list').flatMap((ul) => [...ul.querySelectorAll('li')]).filter((r) => r.querySelectorAll('.member-name').length);
  for (const name of ['한지우', '윤서', '박도윤']) assert.equal(lines().filter((r) => nameOf(r).startsWith(name)).length, 1, `${name} 한 번만`);
  const sub = lines().find((r) => nameOf(r).startsWith('윤서'));
  assert.match(sub.textContent, /윤서서브 관리자디자이너 · sub@acme\.invalid/);
  assert.equal(lines().find((r) => nameOf(r).startsWith('한지우')).querySelectorAll('.icon-btn').length, 0, '내 줄에는 메뉴가 없어요');
  await openMenu(sub);
  assert.deepEqual(items().map((b) => b.textContent), ['프로필 보기', '이메일 복사', '비밀번호 재설정']);
  await m.end();
  // 회사 사람을 주지 않는 옛 서버에서도 관리자 묶음은 그대로
  m = await mount(show(org({ members: undefined })));
  await wait(5);
  assert.equal(lines().filter((r) => nameOf(r).startsWith('윤서')).length, 1);
});
