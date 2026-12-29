// 폰의 메모·의견 보내기·봇 기억·내 역할·찾기 검토(2026-12-23)에서 나온 것. 화면 부품을 작은 문서 흉내 위에 실제로 띄워 봐요.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { heldTimers, later as held } from '../../app/test/support/heldTimers.mjs';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const h = React.createElement;
const src = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
let server;
let load;
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  load = (p) => server.ssrLoadModule(p);
});
after(() => server.close());

const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
async function mount(t, el) {
  const m = await mountMini(t, act);
  Object.assign(m.view, { setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), navigator: {} });
  for (const e of [m.doc.documentElement, m.doc.body]) e.style = { getPropertyValue: () => '', setProperty() {}, removeProperty() {} };
  const make = m.doc.createElement;
  const more = { style: { setProperty() {}, removeProperty() {} }, value: '', setSelectionRange() {}, scrollIntoView() {}, animate: () => ({ cancel() {}, finish() {}, finished: Promise.resolve() }), getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }), getClientRects: () => [] };
  m.doc.createElement = (tag) => {
    const el = Object.assign(make(tag), more);
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') });
    return el;
  };
  m.doc.createElementNS = (_ns, tag) => m.doc.createElement(tag);
  await m.render(el);
  const all = (sel) => m.doc.body.querySelectorAll(sel);
  return { ...m, all, type: (box, value) => act(async () => props(box).onChange({ target: { value }, currentTarget: box })), press: (b) => act(async () => { await props(b).onClick({ currentTarget: b, preventDefault() {} }); }) };
}
const keep = new Map();
Object.assign(globalThis, {
  requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '' }),
  ResizeObserver: class { observe() {} disconnect() {} unobserve() {} }, MutationObserver: class { observe() {} disconnect() {} },
});
globalThis.localStorage ??= { getItem: (k) => keep.get(k) ?? null, setItem: (k, v) => keep.set(k, v), removeItem: (k) => keep.delete(k) };
const roomWith = (own = {}) => ({ epoch: 1, on() {}, off() {}, user: { id: 1 }, drafts: null, memoList: async () => [], api: async () => ({}), ...own });

test('보통 4: 새 메모에 쓰던 글은 화면을 떠났다 와도 남고, 저장하면 지워져요', async (t) => {
  const { default: MemoScreen } = await load('/src/ui/HomeMemo.jsx');
  const { memoDraft } = await load('/src/ui/memoDraft.js');
  const added = [];
  const room = roomWith({ memoAdd: async (text) => { added.push(text); return {}; } });
  const c = { room, toast() {}, back() {} };
  const m = await mount(t, h(MemoScreen, { c }));
  await m.type(m.all('textarea')[0], '회의 전에 확인할 것');
  await m.render(h('div'));
  await m.render(h(MemoScreen, { c }));
  assert.equal(props(m.all('textarea')[0]).value, '회의 전에 확인할 것');
  await m.press(m.all('button').find((b) => String(b.attrs.class).includes('memo-save')));
  assert.deepEqual(added, ['회의 전에 확인할 것']);
  assert.equal(props(m.all('textarea')[0]).value, '');
  assert.equal(memoDraft(room).text, '');
});

test('보통 4: 쓰던 메모는 이 폰의 잠긴 보관에 계정별로 남고(껐다 켜도), 로그인이 바뀌면 다른 사람 것이 보이지 않아요', async () => {
  const { memoDraft } = await load('/src/ui/memoDraft.js');
  const { DraftStore } = await load('/src/bridge/draftStore.js');
  const disk = new Map();
  const backend = { entries: async () => [...disk], set: async (k, v) => { disk.set(k, v); }, delete: async (k) => { disk.delete(k); } };
  const key = new Uint8Array(32).fill(7);
  const first = new DraftStore({ backend, key, userId: 1 });
  await first.open();
  const room = { epoch: 1, drafts: first };
  memoDraft(room).set('쓰던 메모');
  await first.flush();
  assert.equal([...disk.keys()].join(), 'draft:memo:new');
  assert.doesNotMatch(Buffer.from([...disk.values()][0]).toString('utf8'), /쓰던 메모/, '평문으로 두지 않아요');
  const again = new DraftStore({ backend, key, userId: 1 });
  await again.open();
  assert.equal(memoDraft({ epoch: 1, drafts: again }).text, '쓰던 메모');
  Object.assign(room, { epoch: 2, drafts: null }); // 로그아웃
  assert.equal(memoDraft(room).text, '');
  memoDraft({ epoch: 1, drafts: again }).set('');
  await again.flush();
  assert.equal(disk.size, 0);
});

test('보통 4: 의견 보내기에 글을 적고 떠나면 묻고, 보낸 뒤에는 묻지 않아요', async (t) => {
  const { FeedbackPage } = await load('/src/ui/SettingsApp.jsx');
  const { leaveAsks } = await load('/src/ui/leaveThen.js');
  let left = null;
  const room = roomWith({ api: async () => ({ id: 1 }) });
  const m = await mount(t, h(FeedbackPage, { room, toast() {}, onBack: () => { left = leaveAsks(); } }));
  assert.equal(leaveAsks(), false);
  await m.type(m.all('textarea')[0], '길게 적은 의견');
  assert.equal(leaveAsks(), true);
  await m.type(m.all('input')[0], '제목');
  await m.press(m.all('button').find((b) => b.textContent === '보내기'));
  assert.equal(left, false);
});

test('보통 4: 봇 기억을 고치다 떠나려 하면 물어요', async (t) => {
  const { BotMemoryPage } = await load('/src/ui/BotMemory.jsx');
  const { leaveAsks, leaveThen } = await load('/src/ui/leaveThen.js');
  const lines = [{ id: 'a', text: '배포는 목요일', by: 'me', at: '2026-12-01T00:00:00Z' }, { id: 'b', text: '회의는 월요일', by: 'me', at: '2026-12-01T00:00:00Z' }];
  const room = roomWith({ botMemory: async () => ({ lines }) });
  const m = await mount(t, h(BotMemoryPage, { room, roomId: 3, initial: { lines }, toast() {}, onBack() {} }));
  await m.press(m.all('.bot-memory-row')[0]);
  assert.equal(leaveAsks(), false, '열기만 하고 바꾸지 않았으면 묻지 않아요');
  await m.type(m.all('textarea')[0], '배포는 금요일');
  assert.equal(leaveAsks(), true);
  let left = false;
  await act(async () => { leaveThen(() => { left = true; }); });
  assert.equal(left, false);
  assert.equal(props(m.all('textarea')[0]).value, '배포는 금요일', '묻는 동안 쓰던 글은 그대로');
});

test('보통 2: 역할을 직접 적다 다른 칩을 누르면 첫 누름이 사라지지 않고, 마지막에 고른 것이 남아요', async (t) => {
  const { default: MyRole } = await load('/src/ui/MyRole.jsx');
  const sent = []; const waits = [];
  const room = { api: (_m, _p, body) => { sent.push(body.role); return new Promise((ok, no) => waits.push({ ok, no })); } };
  const m = await mount(t, h(MyRole, { room, roomId: 3, mine: { role: '', ai: 'none' } }));
  const chips = () => m.all('button');
  await m.press(chips().at(-1)); // 직접 입력
  await m.type(m.all('input')[0], '총무');
  await act(async () => { props(m.all('input')[0]).onBlur(); }); // 다른 칩을 누르는 순간
  assert.deepEqual(sent, ['총무']);
  assert.ok(!props(chips()[0]).disabled, '저장하는 동안에도 칩을 누를 수 있어요');
  await m.press(chips()[0]);
  await act(async () => { waits[0].ok(); });
  await act(async () => { waits[1].ok(); });
  assert.equal(sent.length, 2);
  assert.equal(props(chips()[0])['aria-pressed'], true);
});

test('낮음 1·보통 3: 폰 찾기도 #점심 은 채널만, @김하늘 은 다이렉트 메시지만, 이름이 똑같은 곳이 맨 위', () => {
  const search = src('ui/Search.jsx');
  assert.match(search, /const \{ text, only \} = nameNeedle\(query\);/);
  assert.match(search, /return bestFirst\(joined\.filter\(\(r\) => \(!only \|\| \(only === 'channel'\) === !r\.dm\) && \(!text \|\| matchesQuery\(r\.title, text\)\)\), text, \(r\) => r\.title\);/);
});

test('북마크 목록을 연 채 다른 기기에서 빼면 그 줄만 사라지고(다시 받지 않음), 넣으면 다시 받아요', async (t) => {
  const { BookmarkList } = await load('/src/ui/Notices.jsx');
  let refs = [{ roomId: 1, messageId: 5 }, { roomId: 1, messageId: 6 }], reads = 0;
  const heard = new Set();
  const room = roomWith({ on: (type, fn) => { if (type === 'bookmarks') heard.add(fn); }, off: (type, fn) => heard.delete(fn), bookmarks: {
    refs: () => refs,
    list: async () => { reads += 1; return refs.map((r) => ({ ...r, roomTitle: '점심방', authorName: '이동료', kind: 'chat', body: `글 ${r.messageId}` })); },
    set: async (roomId, messageId) => { refs = refs.filter((r) => r.messageId !== messageId); for (const fn of heard) fn(); },
  } });
  const m = await mount(t, h(BookmarkList, { c: { room, rooms: [], back() {}, toast() {}, openRoom() {} } }));
  const rows = () => m.all('.bookmark-card').map((e) => e.textContent.match(/글 \d+/)[0]);
  const change = (next) => act(async () => { refs = next; for (const fn of heard) fn(); });
  assert.deepEqual([rows(), reads], [['글 5', '글 6'], 1]);
  await change([{ roomId: 1, messageId: 6 }]);
  assert.deepEqual([rows(), reads], [['글 6'], 1]);
  await change([{ roomId: 1, messageId: 7 }, { roomId: 1, messageId: 6 }]);
  assert.deepEqual([rows(), reads], [['글 7', '글 6'], 2]);
  await m.press(m.all('.bookmark-off')[0]);
  assert.deepEqual([rows(), reads], [['글 6'], 2]);
});

test('북마크 목록을 받는 사이(열 때·다시 받을 때) 다른 기기에서 빼면, 늦게 온 답에 그 줄이 있어도 보이지 않아요', async (t) => {
  const { BookmarkList } = await load('/src/ui/Notices.jsx');
  let refs = [{ roomId: 1, messageId: 5 }], go;
  const heard = new Set();
  const room = roomWith({ on: (type, fn) => { if (type === 'bookmarks') heard.add(fn); }, off: (type, fn) => heard.delete(fn), bookmarks: {
    refs: () => refs,
    list: () => { const asked = refs.map((r) => ({ ...r, roomTitle: '점심방', authorName: '이동료', kind: 'chat', body: `글 ${r.messageId}` })); return new Promise((r) => { go = () => r(asked); }); },
  } });
  const m = await mount(t, h(BookmarkList, { c: { room, rooms: [], back() {}, toast() {}, openRoom() {} } }));
  const rows = () => m.all('.bookmark-card').map((e) => e.textContent.match(/글 \d+/)[0]);
  const change = (next) => act(async () => { refs = next; for (const fn of heard) fn(); }), answer = () => act(async () => { go(); });
  await change([]);
  await answer();
  assert.deepEqual([rows(), m.all('.empty').length > 0], [[], true], '하나뿐인 것을 여는 사이 뺌');
  await change([{ roomId: 1, messageId: 6 }, { roomId: 1, messageId: 7 }]);
  await change([{ roomId: 1, messageId: 7 }]);
  await answer();
  assert.deepEqual(rows(), ['글 7'], '다시 받는 사이 뺌');
});

test('낮음 4·11: 폰의 업데이트 화면은 쓰는 중에도 나오고(로그인은 그대로), 로그아웃으로 나갈 수 있어요', async (t) => {
  const { UpdateNeed } = await load('/src/ui/UpdateNeed.jsx');
  let out = 0;
  const m = await mount(t, h(UpdateNeed, { room: { onlyHere: () => ({ drafts: true, bookmarks: false }) }, onRecheck() {}, onLogout: async () => { out += 1; } }));
  const button = (text) => m.all('button').filter((b) => b.textContent === text);
  await m.press(button('로그아웃')[0]);
  assert.equal(out, 0, '한 번 물어요');
  assert.match(m.doc.body.textContent, /이 폰에서 쓰던 글은 삭제돼요\./, '잃는 것이 있을 때만 말해요');
  await m.press(button('로그아웃').at(-1));
  assert.equal(out, 1);
  const app = src('ui/MobileApp.jsx');
  assert.match(app, /if \(s\?\.reason === 'outdated'\) setOutdated\(true\);/);
  assert.match(app, /if \(outdated && \(phase === 'offline' \|\| \(phase === 'main' && user\)\)\) \{/);
});

test('결정 61: 새 기기 로그인은 보던 화면 위에 시트로 묻고(쓰던 것은 그대로), 거절하면 이메일을 지키라고 한 문장으로 알려요', async (t) => {
  const { default: NewDeviceSheet } = await load('/src/ui/NewDeviceSheet.jsx');
  const { DeviceAsk } = await import('../../app/core/deviceAsk.mjs');
  const said = []; let on = () => {};
  const deviceAsk = new DeviceAsk({ view: async () => ({ requests: [{ requestId: 'r1', device: '새 iPhone', carry: 'all' }], approved: [] }), approve: async () => ({ approved: true }), reject: async (id) => { said.push(id); }, push: (ask, end) => on({ ask, end }), newId: () => 'w1' });
  const room = roomWith({ deviceAsk, on: (type, fn) => { if (type === 'deviceAsk') on = fn; } });
  const m = await mount(t, h(NewDeviceSheet, { room, toast() {} }));
  assert.doesNotMatch(m.doc.body.textContent, /내가 한 건가요/);
  await act(async () => { await deviceAsk.show(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  for (const line of ['이 로그인, 내가 한 건가요?', '새 iPhone', '새 기기가 알려 준 이름', '승인하면 새 기기에서 정한 비밀번호로 바뀌고, 이 기기에서 로그아웃돼요.']) assert.ok(m.doc.body.textContent.includes(line), line);
  await m.press(m.all('button').find((b) => b.textContent.trim() === '거절'));
  assert.deepEqual(said, ['r1']);
  assert.match(m.doc.body.textContent, /거절했어요/);
  assert.match(m.doc.body.textContent, /내가 한 일이 아니면 이메일 비밀번호를 바꿔 주세요\./);
  await later(700); // 단추의 도는 표시가 끝난 뒤에 거둬요(끝나지 않은 채 두면 화면이 사라진 뒤에 그리려고 해요)
  await m.render(h('div'));
});

test('낮음 12: 영어 밀기 칸은 무엇을 하는지 말해요', async () => {
  const en = (await import('../../app/core/i18n/en/mobile.mjs')).default;
  assert.equal(en.rows.read, 'Mark read');
});

// ---------- 로그인·가입 화면(PA1-01·02·05·08, DP-17~19, MA1-04·08)
const prefsOf = (own = {}) => ({ get: (k) => own[k] ?? '', set() {} });
const authRoom = (own = {}) => ({ ...roomWith(), serverUrl: 'https://a.example', health: async () => ({ signupApproval: true, signupCode: true, accountRecovery: true, trustedDeviceRecovery: true, passwordMin: 6 }),
  accounts: async () => [], accountsExpired: async () => ({}), switchTo: async () => ({ status: 'ok' }), forgetParked: async () => {}, ...own });
const later = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const find = (m, sel, text) => m.all(sel).find((x) => x.textContent.trim() === text);
const typeAt = async (m, i, v) => m.type(m.all('input')[i], v);
const send = (m) => act(async () => { await props(m.all('form')[0]).onSubmit({ preventDefault() {}, currentTarget: m.all('form')[0] }); });

test('PA1-01·DP-17: 승인 대기는 기다린다는 말을 한 번만 하고, 이메일은 낱말 가운데서 끊기지 않아요', async (t) => {
  const { Pending } = await load('/src/ui/Auth.jsx');
  const m = await mount(t, h(Pending, { room: authRoom(), who: { email: 'new@example.com', name: '정새봄', title: '기획', password: 'pw', approvalBy: 'app', at: Date.now(), code: true }, onBack() {} }));
  const text = m.doc.body.textContent;
  assert.match(text, /승인을 기다리고 있어요앱 관리자가 승인하면 자동으로 로그인돼요\./);
  assert.doesNotMatch(text, /5초|승인 대기|승인되면 자동으로|열려요/);
  assert.deepEqual(m.all('small').map((x) => x.textContent).filter((x) => x.includes('@')), ['new@example.com'], '이메일은 직함과 줄을 나눠 한 번만');
  assert.equal(text.match(/승인/g).length, 2, '신청한 때·승인 방식·다음 할 일을 다시 늘어놓지 않아요');
  const css = src('ui/authm.css');
  assert.match(css, /\.m-person \.tx small \{[^}]*text-overflow: ellipsis/);
});

test('PA1-02: 메일로 재설정하지 않는 서버는 안내를 제목 바로 아래 글로 보여요', async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  const m = await mount(t, h(Auth, { room: authRoom({ health: async () => ({ accountRecovery: false }) }), prefs: prefsOf(), notice: '' }));
  await later(5);
  await m.press(find(m, 'button', '비밀번호를 잊었나요?'));
  assert.equal(m.all('.m-authinfo').length, 0);
  assert.match(m.all('.lead')[0].textContent, /^앱 관리자에게 임시 비밀번호를 받아 주세요\.$/);
});

const typeCode = (m, v) => m.type(m.all('input')[0], v);
const pick = (m, text) => m.all('.rec-pick').find((x) => x.textContent.startsWith(text));
/** 재설정 화면을 열어 이메일 → 번호 → 새 비밀번호까지 */
async function toDevice(t, own = {}) {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  const room = authRoom({ requestPasswordRecovery: async () => ({}), checkRecoveryCode: async () => ({ ok: true }), deviceRecoveryStart: async () => ({ state: 'waiting', expiresAt: new Date(Date.now() + 9 * 60e3 + 41500).toISOString() }),
    deviceRecoveryStatus: async () => ({ state: 'waiting' }), deviceRecoveryCancel: async () => {}, ...own });
  const m = await mount(t, h(Auth, { room, prefs: prefsOf({ lastEmail: `na${(toDevice.n = (toDevice.n || 0) + 1)}@example.com` }), notice: '' }));
  await later(5);
  await m.press(find(m, 'button', '비밀번호를 잊었나요?'));
  assert.equal(m.all('input').length, 1, '첫 화면은 이메일만 물어요');
  assert.doesNotMatch(m.doc.body.textContent, /로그인된 기기가 없어요|보내 드려요|접근할 수 있어야/);
  await send(m);
  assert.match(m.doc.body.textContent, /새 비밀번호 2\/4인증번호 8자리를 입력해 주세요na\d+@example\.com/);
  await typeCode(m, '12345678');
  assert.match(m.doc.body.textContent, /새 비밀번호 3\/4새 비밀번호 정하기/);
  assert.equal(m.all('input').length, 1, '비밀번호는 한 번만 적어요(결정 48)');
  assert.doesNotMatch(m.doc.body.textContent, /로그아웃돼요/, '기기를 고르는 화면에서 한 번만 말해요');
  await m.type(m.all('input')[0], 'abcdef1');
  await send(m);
  assert.match(m.doc.body.textContent, /새 비밀번호 4\/4로그인된 Mac이나 폰이 있나요\?.*다른 기기에서는 로그아웃돼요\./);
  return m;
}

test('PA1-05·DP-18·시안 34: 로그인된 기기에 부탁하면 기다리는 화면 하나만 보이고, 승인되면 저절로 로그인돼요', async (t) => {
  let state = 'waiting'; let carried = true; let cancelled = 0; let finished = 0;
  const m = await toDevice(t, { deviceRecoveryStatus: async () => (state === 'approved' ? { state, carried } : { state }), deviceRecoveryCancel: async () => { cancelled += 1; }, deviceRecoveryFinish: async () => { finished += 1; } });
  await m.press(pick(m, '네, 있어요'));
  let text = m.doc.body.textContent;
  assert.match(text, /로그인된 기기에서 승인해 주세요/);
  assert.match(text, /승인을 기다리는 중10분 남음/);
  assert.doesNotMatch(text, /8자리|스팸함|이메일 바꾸기/);
  assert.equal(m.all('input').length, 0);
  await m.press(m.all('.m-backb')[0]);
  assert.equal(cancelled, 1, '돌아가면 그 요청을 거둬요');
  // 승인되면 다시 누르지 않아도 로그인돼요(D-24)
  await m.press(pick(m, '네, 있어요'));
  state = 'approved';
  await later(1100);
  assert.equal(finished, 1);
});

test('[다시 알리기]와 상태 확인이 겹쳐도 요청이 끊기지 않고, 보내지 못했으면 기기를 고르는 화면에서 까닭을 말해요', async (t) => {
  const polls = heldTimers(t, /^check\d*$/), live = { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() };
  for (const when of ['묻기 전', '만드는 동안', '만든 뒤']) await t.test(when, async (t) => {
    let starting = null; let asked = null; let asks = 0; let cancels = 0; let down = false;
    const m = await toDevice(t, { deviceRecoveryStart: async () => { if (down) throw Object.assign(new Error('연결할 수 없어요.'), { code: 'offline' }); if (starting) await starting; return live; },
      deviceRecoveryStatus: () => { asks += 1; const slow = asks === 1 && asked; return slow || Promise.resolve(live); }, deviceRecoveryCancel: async () => { cancels += 1; } });
    await m.press(pick(m, '네, 있어요'));
    assert.equal(polls.size, 1);
    const ended = async () => act(async () => { asked.go({ state: 'expired' }); }); // 앱은 앞 요청을 이미 거둬서 끝났다고 답해요
    if (when !== '묻기 전') { asked = held(); await act(async () => polls.fire()); assert.equal(asks, 1); }
    starting = held();
    const pressed = m.press(find(m, 'button', '다시 알리기'));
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
    await act(async () => polls.fire());
    assert.match(m.doc.body.textContent, /로그인된 기기에서 승인해 주세요/, when);
    assert.equal(cancels, 0, when);
    down = true;
    await m.press(find(m, 'button', '다시 알리기'));
    assert.equal(polls.size, 0, '앞 요청은 끝나서 더 묻지 않아요');
    assert.match(m.doc.body.textContent, /로그인된 Mac이나 폰이 있나요\?.*로그아웃돼요\.연결할 수 없어요\.$/);
    down = false;
    await m.press(pick(m, '네, 있어요'));
    assert.match(m.doc.body.textContent, /로그인된 기기에서 승인해 주세요/, '번호와 비밀번호는 그대로라 바로 다시 부탁해요');
  });
});

test('승인한 바로 뒤 [다시 알리기]를 누르면 새로 부탁하지 않고 그 승인으로 로그인하고, 묻다가 끊기면 그대로 기다려요', async (t) => {
  heldTimers(t, /^check\d*$/);
  for (const down of [false, true]) await t.test(down ? '끊김' : '승인', async (t) => {
    let starts = 0; let finished = 0;
    const m = await toDevice(t, { deviceRecoveryStart: async () => { starts += 1; return { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() }; }, deviceRecoveryFinish: async () => { finished += 1; },
      deviceRecoveryStatus: async () => { if (down) throw Object.assign(new Error('연결할 수 없어요.'), { code: 'offline' }); return { state: 'approved', carried: true }; } });
    await m.press(pick(m, '네, 있어요'));
    await m.press(find(m, 'button', '다시 알리기'));
    await act(async () => {});
    assert.deepEqual([starts, finished], [1, down ? 0 : 1]);
    if (down) assert.match(m.doc.body.textContent, /로그인된 기기에서 승인해 주세요/);
  });
});

test('상태 확인이 승인을 먼저 알았으면, [다시 알리기]가 먼저 물은 "기다리는 중" 답이 늦게 와도 새로 부탁하지 않고 로그인해요', async (t) => {
  const polls = heldTimers(t, /^check\d*$/);
  let starts = 0; let finished = 0; const asked = [];
  const m = await toDevice(t, { deviceRecoveryStart: async () => { starts += 1; return { state: 'waiting', expiresAt: new Date(Date.now() + 6e5).toISOString() }; }, deviceRecoveryFinish: async () => { finished += 1; },
    deviceRecoveryStatus: () => { asked.push(held()); return asked.at(-1); } });
  await m.press(pick(m, '네, 있어요'));
  const pressed = m.press(find(m, 'button', '다시 알리기'));
  await act(async () => {});
  await act(async () => polls.fire());
  assert.equal(asked.length, 2);
  await act(async () => { asked[1].go({ state: 'approved', carried: true }); });
  await act(async () => { asked[0].go({ state: 'waiting' }); });
  await pressed;
  await act(async () => {});
  assert.deepEqual([starts, finished], [1, 1]);
});

test('시안 34: 메모와 봇 기억이 함께 오지 않았으면 저절로 넘어가지 않고, 잃는 것을 먼저 물어요', async (t) => {
  let state = 'waiting'; let finished = 0;
  const m = await toDevice(t, { deviceRecoveryStatus: async () => ({ state, carried: false }), deviceRecoveryFinish: async () => { finished += 1; } });
  await m.press(pick(m, '네, 있어요'));
  state = 'approved';
  await later(1100);
  await send(m);
  assert.equal(finished, 0);
  const text = m.doc.body.textContent;
  assert.match(text, /옮기지 않고 로그인할까요/);
  assert.equal(text.match(/다시 볼 수 없어요/g).length, 1, '잃는 것은 한 번만 말해요');
  assert.match(src('ui/authm.css'), /\.m-auth \.m-note \+ \.flds \{ margin-top: 24px; \}/);
});

test('시안 34·결정 60: 거절되면 까닭과 번호를 다시 받는 단추만 남아요', async (t) => {
  const m = await toDevice(t, { deviceRecoveryStatus: async () => ({ state: 'rejected' }) });
  await m.press(pick(m, '네, 있어요'));
  await later(1100);
  assert.match(m.doc.body.textContent, /로그인된 기기에서 거절했어요인증번호 다시 받기 \(\d+초\)/);
});

test('재설정하다 이메일을 바꾸면 앞에서 정한 비밀번호가 다음 계정으로 넘어가지 않고, 끝난 요청의 비밀번호도 비워요', async (t) => {
  let fail = true; let cancelled = 0;
  const m = await toDevice(t, { deviceRecoveryStart: async () => { if (fail) throw Object.assign(new Error('번호가 맞지 않아요.'), { code: 'bad_recovery_code' }); return { state: 'waiting' }; },
    deviceRecoveryStatus: async () => ({ state: 'expired' }), deviceRecoveryCancel: async () => { cancelled += 1; } });
  await m.press(pick(m, '네, 있어요'));
  assert.match(m.doc.body.textContent, /인증번호 8자리를 입력해 주세요/, '번호가 끝나면 번호 화면으로');
  fail = false;
  await m.press(m.all('.m-backb')[0]);
  await typeAt(m, 0, 'second@example.com');
  await send(m);
  await typeCode(m, '87654321');
  assert.match(m.doc.body.textContent, /새 비밀번호 정하기/, '비밀번호를 건너뛰지 않아요');
  assert.equal(props(m.all('input')[0]).value, '');
  await typeAt(m, 0, 'second-pw');
  await send(m);
  cancelled = 0;
  await m.press(pick(m, '네, 있어요'));
  await later(1100);
  assert.match(m.doc.body.textContent, /승인 시간이 지났어요/);
  assert.equal(cancelled, 1, '앱이 들고 있던 새 열쇠도 바로 비워요');
});

test('결정 50: 로그인된 기기가 없으면 잃는 것을 확인해야 재설정해요', async (t) => {
  let done = null;
  const n = await toDevice(t, { finishPasswordRecovery: async (data) => { done = data; } });
  await n.press(pick(n, '아니요, 없어요'));
  const go = () => n.all('.danger-solid')[0];
  assert.equal(go().textContent.trim(), '재설정하기');
  assert.ok(props(go()).disabled);
  assert.doesNotMatch(n.all('.sheet')[0].textContent, /로그아웃/);
  await act(async () => props(n.all('.m-ack')[0].querySelectorAll('input')[0]).onChange({ target: { checked: true } }));
  await n.press(go());
  assert.equal(done?.newPassword, 'abcdef1');
});

test('기기에서 거절해 막힌 하루에도 임시 비밀번호로 온 폰은 번호 걸음을 지나 마칠 수 있고, 그래도 막히면 언제부터 되는지만 말해요', async (t) => {
  const { Reset } = await load('/src/ui/Auth.jsx');
  let org = false;
  const blocked = () => { throw Object.assign(new Error('막힘'), { code: 'recovery_rejected', detail: { until: new Date(Date.now() + 5 * 3600e3).toISOString(), ...(org ? { orgCanReset: true } : {}) } }); };
  for (const how of ['마칠 수 있음', '그래도 막힘', '그래도 막힘(회사 계정)']) await t.test(how, async (t) => {
    const open = how === '마칠 수 있음'; org = /회사/.test(how);
    let done = 0; const sent = [];
    const room = authRoom({ requestPasswordRecovery: async () => ({}), checkRecoveryCode: async () => blocked(), finishReset: async (...a) => { if (!open) blocked(); sent.push(a); } });
    const Page = () => { const [problem, setProblem] = React.useState(''); return h(Reset, { room, email: `temp${open}@example.com`, temp: 'temp-pass', health: { resetCode: 'mail', passwordMin: 6 }, problem, setProblem, onBack() {}, onDone: () => { done += 1; } }); };
    const m = await mount(t, h(Page));
    await later(5);
    await typeCode(m, '12345678');
    assert.match(m.doc.body.textContent, /새 비밀번호 정하기/);
    for (const i of [0, 1]) await typeAt(m, i, 'abcdef1');
    await send(m);
    if (open) { assert.equal(done, 1); assert.deepEqual(sent, [[`temp${open}@example.com`, 'temp-pass', 'abcdef1', '12345678']]); } else {
      assert.match(m.doc.body.textContent, /(오늘|내일)\u00a0오[전후]\u00a0\d+:\d\d부터 비밀번호를 새로 정할 수 있어요\./);
      (org ? assert.match : assert.doesNotMatch)(m.doc.body.textContent, /회사 관리자에게 임시 비밀번호를 새로 받으면 바로 정할 수 있어요\./);
      assert.doesNotMatch(m.doc.body.textContent, /로그인된 기기에서 승인/, '모든 기기가 로그아웃돼 승인할 기기가 없어요');
      assert.equal(m.all('.m-in.bad').length, 0, '두 칸은 맞으니 칸을 붉히지 않아요');
      await typeAt(m, 1, 'abcdef2'); await send(m);
      assert.equal(m.all('.m-in.bad').length, 1, '두 칸이 다르면 확인 칸을 붉혀요');
    }
    await later(700); // 단추의 도는 표시가 거둬질 때까지
  });
});

test('결정 62: 비밀번호가 바뀌어 로그아웃된 폰에는 [내가 한 일이 아니에요]가 있고, 누르면 비밀번호를 새로 정해요', async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  const m = await mount(t, h(Auth, { room: authRoom(), prefs: prefsOf({ lastEmail: 'na@example.com' }), notice: '비밀번호를 새로 정해서 로그아웃됐어요.' }));
  await later(5);
  await m.press(find(m, 'button', '내가 한 일이 아니에요'));
  assert.match(m.doc.body.textContent, /비밀번호 재설정이메일 비밀번호도 함께 바꿔 주세요\./);
  await m.render(h(Auth, { key: 2, room: authRoom(), prefs: prefsOf(), notice: '로그인한 지 오래되어 로그아웃됐어요.' }));
  await later(5);
  assert.equal(find(m, 'button', '내가 한 일이 아니에요'), undefined);
});

test('[내가 한 일이 아니에요]로 온 폰은 로그인된 기기에 부탁하지 않고, 막혀 있으면 언제부터 되는지만 알려요', async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  let asked = 0; let blocked = true; let done = null; const until = new Date(Date.now() + 5 * 3600e3).toISOString();
  const m = await mount(t, h(Auth, { room: authRoom({ requestPasswordRecovery: async () => ({}), deviceRecoveryCancel: async () => {}, deviceRecoveryStart: async () => { asked += 1; return { state: 'waiting' }; }, finishPasswordRecovery: async (data) => { done = data; },
    checkRecoveryCode: async () => { if (blocked) throw Object.assign(new Error('막힘'), { code: 'recovery_rejected', detail: { until } }); return { ok: true }; } }),
  prefs: prefsOf({ lastEmail: 'victim@example.com' }), notice: '비밀번호를 새로 정해서 로그아웃됐어요.' }));
  await later(5);
  await m.press(find(m, 'button', '내가 한 일이 아니에요'));
  await send(m);
  await typeCode(m, '12345678');
  assert.match(m.doc.body.textContent, /새 비밀번호 2\/3인증번호 8자리를.+부터 비밀번호를 새로 정할 수 있어요\./);
  assert.doesNotMatch(m.doc.body.textContent, /로그인된 기기/);
  blocked = false;
  await send(m);
  await typeAt(m, 0, 'abcdef1');
  assert.match(m.doc.body.textContent, /새 비밀번호 3\/3.+다른 기기에서는 로그아웃돼요\.재설정하기/);
  await send(m);
  assert.equal(m.all('.rec-pick').length, 0);
  assert.match(m.all('.sheet')[0].textContent, /비밀번호를 재설정할까요\?.*다시 볼 수 없어요/);
  await act(async () => props(m.all('.m-ack')[0].querySelectorAll('input')[0]).onChange({ target: { checked: true } }));
  await m.press(m.all('.danger-solid')[0]);
  assert.deepEqual([asked, done?.email, done?.newPassword], [0, 'victim@example.com', 'abcdef1']);
});

const health = { passwordMin: 6, resetCode: 'mail' };
test('본인 확인은 메모와 봇 기억을 옮기므로 다른 기기의 로그아웃만 말해요', async (t) => {
  const { IdentityScreen } = await load('/src/ui/Auth.jsx');
  const m = await mount(t, h(IdentityScreen, { room: authRoom({ health: async () => health, identityStart: async () => ({}), identityCheck: async () => ({}) }), email: 'me@example.com', onBack() {} }));
  await later(5);
  await send(m);
  await typeCode(m, '12345678');
  assert.match(m.doc.body.textContent, /다른 기기에서는 로그아웃돼요\./);
  assert.doesNotMatch(m.doc.body.textContent, /다시 볼 수 없어요/);
});

test('임시 비밀번호로 들어온 사람에게는 잃는 것을 말해요', async (t) => {
  const { Reset } = await load('/src/ui/Auth.jsx');
  const n = await mount(t, h(Reset, { room: authRoom({ requestPasswordRecovery: async () => ({}), checkRecoveryCode: async () => ({}) }), email: 'new@example.com', temp: 'abc', health, problem: '', setProblem() {}, onBack() {} }));
  await later(5);
  await typeCode(n, '12345678');
  assert.match(n.doc.body.textContent, /다시 볼 수 없어요/);
  assert.doesNotMatch(n.doc.body.textContent, /다른 기기에서는/);
});

test('PA1-08: 저장된 계정을 길게 누르면 그 계정으로 바뀌지 않고, 이 폰에서 뺄지 물어요', async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  const went = []; const gone = [];
  const room = authRoom({ accounts: async () => [{ key: 'k1', userId: 2, name: '이동료', email: 'lee@example.com' }], switchTo: async (k) => { went.push(k); return { status: 'ok' }; }, forgetParked: async (k) => { gone.push(k); } });
  const m = await mount(t, h(Auth, { room, prefs: prefsOf(), notice: '' }));
  await later(5);
  const row = () => m.all('.saved-account-pick')[0];
  const touch = { touches: [{ clientX: 5, clientY: 5 }], preventDefault() {}, target: row(), currentTarget: row() };
  await act(async () => props(row()).onTouchStart(touch));
  await later(500);
  await act(async () => props(row()).onTouchEnd(touch));
  await m.press(row());
  assert.deepEqual(went, []);
  await m.press(find(m, 'button', '이 기기에서 빼기'));
  assert.deepEqual(gone, ['k1']);
  await m.press(row());
  assert.deepEqual(went, ['k1'], '짧게 누르면 바로 바꿔요');
});

test("로그인 화면의 계정 줄: 이름과 이메일, 끝난 계정에만 '다시 로그인' 표시. 누르면 이메일이 채워지고 비밀번호 칸으로 가며, 다른 계정이면 적던 비밀번호를 비움", async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  const went = []; const on = {}; const lee = { key: 'k1', userId: 2, name: '이동료', email: 'lee@example.com', ended: true };
  let list = [lee, { key: 'k2', userId: 3, name: '박서준', email: 'park@example.com' }, { key: 'k3', userId: 4, name: '최가을', email: 'choi@example.com' }, { key: 'k4', userId: 5, name: '한겨울', email: 'han@example.com' }];
  const room = authRoom({ accounts: async () => list, accountsExpired: async () => ({ k2: true }), on: (k, fn) => { on[k] = fn; }, switchTo: async (k) => { went.push(k); return { status: k === 'k4' ? 'offline' : 'expired' }; } });
  const m = await mount(t, h(Auth, { room, prefs: prefsOf({ lastEmail: 'lee@example.com' }), notice: '' }));
  let focused = 0; m.doc.getElementById = (id) => (id === 'm-login-pw' ? { focus() { focused += props(m.all('input')[1]).disabled ? 0 : 1; } } : null);
  await later(5);
  const rows = m.all('.saved-account'); const row = (i) => m.all('.saved-account-pick')[i]; const now = () => [props(m.all('input')[0]).value, props(m.all('input')[1]).value, focused];
  assert.deepEqual(rows.map((r) => [r.querySelectorAll('.saved-account-name')[0].textContent, r.querySelectorAll('.saved-account-sub')[0].textContent, r.querySelectorAll('.chip').map((c) => c.textContent).join()]),
    [['이동료', 'lee@example.com', '다시 로그인'], ['박서준', 'park@example.com', '다시 로그인'], ['최가을', 'choi@example.com', ''], ['한겨울', 'han@example.com', '']]);
  await typeAt(m, 1, '적던 것');
  await m.press(row(0)); assert.deepEqual(now(), ['lee@example.com', '적던 것', 1], '이미 채워진 이메일이어도 비밀번호 칸으로');
  await m.press(row(1)); assert.deepEqual(now(), ['park@example.com', '', 2]);
  assert.deepEqual(went, ['k2'], '저장된 만료만 바로 보내고, 물어서 안 것은 까닭을 먼저 봐요'); assert.doesNotMatch(m.doc.body.textContent, /다시 로그인해/);
  await typeAt(m, 1, '적던 것'); await m.press(row(2)); assert.deepEqual([now(), went], [['choi@example.com', '', 3], ['k2', 'k3']], '눌러 보고서야 끝난 것을 안 때');
  await typeAt(m, 1, '적던 것'); await m.press(row(3)); assert.deepEqual(now(), ['han@example.com', '', 3], '연결되지 않은 때는 키보드를 올리지 않음');
  list = []; await act(async () => on.accounts()); await later(5);
  assert.equal(m.all('.saved-account-pick').length, 0);
});

for (const [status, why] of [['expired', '로그인이 끝나 있으면: 그 계정의 비밀번호 칸으로'], ['offline', '연결되지 않았으면: 키보드는 올리지 않고']]) test(`계정 추가를 취소했는데 ${why}, 적던 비밀번호·잠김은 비움`, async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx'); const { markAdding } = await import('../src/ui/addAccount.js');
  markAdding('k1'); t.after(() => localStorage.removeItem('ohabout.addingFrom'));
  const room = authRoom({ accounts: async () => [{ key: 'k1', userId: 2, name: '이동료', email: 'lee@example.com' }], login: async () => { throw Object.assign(new Error('x'), { code: 'locked', detail: { retryAfter: 60 } }); }, switchTo: async () => ({ status, email: 'lee@example.com' }) });
  const m = await mount(t, h(Auth, { room, prefs: prefsOf({ lastEmail: 'new@example.com' }), notice: '' })); await later(5);
  const [mail, pw] = [() => props(m.all('input')[0]), () => props(m.all('input')[1])]; let focused = 0; m.doc.getElementById = () => ({ focus() { focused += pw().disabled ? 0 : 1; } });
  await typeAt(m, 1, '적던 것'); await send(m); assert.equal(pw().disabled, true);
  await m.press(m.all('.m-link').find((x) => x.textContent === '취소')); await later(5);
  assert.deepEqual([mail().value, pw().value, pw().disabled, m.all('.m-lockbox').length, focused], ['lee@example.com', '', false, 0, status === 'expired' ? 1 : 0], status);
});

test('로그인이 잠긴 이메일에서 다른 계정 줄을 누르면 잠김이 풀리고 비밀번호 칸으로 가요', async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  const room = authRoom({ accounts: async () => [{ key: 'k1', userId: 2, name: '이동료', email: 'lee@example.com', ended: true }], login: async () => { throw Object.assign(new Error('x'), { code: 'locked', detail: { retryAfter: 60 } }); } });
  const m = await mount(t, h(Auth, { room, prefs: prefsOf({ lastEmail: 'me@example.com' }), notice: '' })); await later(5);
  const pw = () => props(m.all('input')[1]); let open = null; m.doc.getElementById = () => ({ focus() { open = !pw().disabled; } });
  await typeAt(m, 1, 'pw'); await send(m); assert.equal(pw().disabled, true);
  await m.press(m.all('.saved-account-pick')[0]); assert.equal(open, true);
});

test("설정의 '다시 로그인' 줄을 누르면 지금 계정을 세워 두고 이메일이 채워진 로그인 화면으로 가요", async (t) => {
  const { default: Settings } = await load('/src/ui/Me.jsx');
  const parked = []; const room = authRoom({ accounts: async () => [{ key: 'k0', current: true }, { key: 'k1', userId: 2, name: '이동료', email: 'lee@example.com', ended: true }], park: async (o) => { parked.push(o); }, switchTo: async () => { throw new Error('묻지 않음'); }, api: async () => ({}) });
  const m = await mount(t, h(Settings, { room, user: { id: 1, name: '나', email: 'me@example.com' }, org: null, onGo() {}, toast(x) { throw new Error(x); } }));
  await later(5);
  const row = m.all('.nav-row').find((b) => b.textContent.includes('이동료'));
  assert.match(row.textContent, /다시 로그인/);
  await m.press(row);
  assert.deepEqual(parked, [{ email: 'lee@example.com' }]);
  localStorage.removeItem('ohabout.addingFrom');
});

test("설정에서 서버에 물어 '다시 로그인'이 붙은 줄도 바로 로그인 화면으로 가고, 표시가 없던 줄은 알림으로, 닿지 못하면 그대로예요", async (t) => {
  const { default: Settings } = await load('/src/ui/Me.jsx');
  const press = (name, asked, status, check, reason) => t.test(name, async (t) => {
    const parked = []; const toasts = [];
    const room = authRoom({ accounts: async () => [{ key: 'k0', current: true }, { key: 'k1', userId: 2, name: '이동료', email: 'lee@example.com' }], accountsExpired: async () => asked, park: async (o) => { parked.push(o); }, switchTo: async () => ({ status, reason, email: 'lee@example.com', stayed: true }) });
    const m = await mount(t, h(Settings, { room, user: { id: 1, name: '나', email: 'me@example.com' }, org: null, onGo() {}, toast: (text, _tone, o) => toasts.push([text, !!o?.action]) }));
    await later(5);
    const row = m.all('.nav-row').find((b) => b.textContent.includes('이동료'));
    assert.equal(/다시 로그인/.test(row.textContent), !!asked.k1);
    await m.press(row);
    await later(5);
    localStorage.removeItem('ohabout.addingFrom');
    check(parked, toasts);
  });
  await press('표시가 있던 줄', { k1: true }, 'expired', (parked, toasts) => assert.deepEqual([parked, toasts], [[{ email: 'lee@example.com' }], []]));
  await press('표시가 없던 줄', {}, 'expired', (parked, toasts) => assert.deepEqual([parked, toasts], [[], [['다시 로그인해 주세요.', true]]]));
  await press('닿지 못함', { k1: true }, 'offline', (parked, toasts) => assert.deepEqual([parked, toasts.map((x) => x[1])], [[], [false]]));
  await press('삭제된 계정', { k1: true }, 'expired', (parked, toasts) => assert.deepEqual([parked, toasts], [[], [['이동료 계정은 삭제됐어요.', false]]], '다시 들어갈 수 없으니 쓰던 계정에 두고 까닭만'), 'account_deleted');
  await press('사용 중지된 계정', {}, 'expired', (parked, toasts) => assert.deepEqual([parked, toasts], [[], [['이동료 계정은 관리자가 사용을 중지했어요.', false]]]), 'disabled');
});

for (const asked of [{}, { k1: true }]) test(`로그인 화면에서 고른 계정이 삭제됐으면 그 이메일을 채우지 않고 까닭만 알려요(${asked.k1 ? "'다시 로그인'이 붙은 줄" : '표시가 없던 줄'})`, async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  const m = await mount(t, h(Auth, { room: authRoom({ accounts: async () => [{ key: 'k1', userId: 2, name: '이동료', email: 'lee@example.com' }], accountsExpired: async () => asked, switchTo: async () => ({ status: 'expired', reason: 'account_deleted', email: 'lee@example.com', stayed: false }) }), prefs: prefsOf({ lastEmail: 'me@example.com' }), notice: '' }));
  await later(5);
  await m.press(m.all('.saved-account-pick')[0]); await later(5);
  assert.equal(props(m.all('input')[0]).value, 'me@example.com');
  assert.match(m.doc.body.textContent, /이동료 계정은 삭제됐어요\./);
});

test('MA1-04·DP-19: 첫 계정의 번호는 서버 로그에 있다고 알리고, 단계 글은 처음 설정처럼 막대 아래에 있어요', async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  const m = await mount(t, h(Auth, { room: authRoom({ signupCode: async () => ({ ok: true, by: 'operator' }) }), prefs: prefsOf(), notice: '' }));
  await later(5);
  await m.press(find(m, 'button', '가입 신청'));
  const step = m.all('.step')[0];
  assert.equal(step.textContent, '가입 1/2');
  assert.equal(String(step.childNodes[0].attrs.class), 'bars');
  for (const [i, v] of [[0, 'na@example.com'], [1, '나주인'], [3, 'abcdef1'], [4, 'abcdef1']]) await typeAt(m, i, v);
  await send(m);
  assert.match(m.doc.body.textContent, /인증번호를 확인해 주세요서버 로그에 있는 번호를/);
  assert.doesNotMatch(m.doc.body.textContent, /스팸함|이메일로 보낸/);
});

test('MA1-08: 삭제 요청이 닿지 않은 채 로그인이 끝났으면 그 결과를 로그인 화면에서 말해요(다시 묻는 단추는 없이)', () => {
  const app = src('ui/MobileApp.jsx');
  assert.match(app, /deletion_not_received: 'alerts\.notice\.deletionNotReceived'/);
  assert.match(app, /const deletionOpen = phase === 'auth' && \['deletion_processing', 'deletion_unconfirmed'\]\.includes\(deletionStatus\);/, '아직 모르는 결과는 저절로 확인해요');
  assert.match(app, /watchDeletion\(\{ check: \(\) => room\.checkAccountDeletion\(\), onResult: setDeletionStatus \}\)/);
  assert.doesNotMatch(src('ui/Auth.jsx'), /onDeletionCheck|checkResult/);
});

test('로그인 전 화면은 작은 폰에서도 맨 위까지 볼 수 있고, 그림이 눌리지 않아요', () => {
  const css = src('ui/authm.css');
  const center = css.match(/\n\.m-center \{([^}]*)\}/)[1];
  assert.doesNotMatch(center, /justify-content: center/, '넘치면 윗부분이 잘려 볼 수 없음');
  assert.match(center, /overflow-y: auto/);
  assert.match(css, /\.m-center::before, \.m-center::after \{ content: ''; flex: 1 0 0; \}/);
  assert.match(css, /\.m-center > \* \{ flex-shrink: 0; \}/);
  assert.match(css, /\.m-auth h1 \{[^}]*text-wrap: balance/);
});

test('찾기 화면은 쌓인 화면이라 왼쪽 가장자리에서 끌면 그 화면째 한 번에 닫혀요', async () => {
  const { swipeCover } = await load('/src/ui/Nav.jsx');
  const nav = { contains: () => true };
  const find = { matches: () => false };
  assert.equal(swipeCover({ closest: (q) => (q.includes('.search-screen') ? find : null) }, nav), null, '내용만 먼저 빠지지 않음');
  assert.match(src('ui/Search.jsx'), /className="ms-cancel" data-close/, '닫을 때 누르는 단추');
});

// ---------- 필요 없는 안내 문구 없애기(D-24)
test('D-24: 로그인·가입 화면은 당연한 말과 같은 말을 되풀이하지 않고, 스팸함 이야기는 다시 받은 사람에게만 해요', async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  let sent = 0; let now = Date.now();
  const real = Date.now; Date.now = () => now; t.after(() => { Date.now = real; });
  const m = await mount(t, h(Auth, { room: authRoom({ signupCode: async () => { sent += 1; return { ok: true }; } }), prefs: prefsOf(), notice: '' }));
  await later(5);
  await m.press(find(m, 'button', '가입 신청'));
  assert.equal(m.all('.lead').length, 0, '제목이 이미 말해요');
  assert.doesNotMatch(m.doc.body.textContent, /다음 단계|승인하면/);
  for (const [i, v] of [[0, 'na@example.com'], [1, '나주인'], [3, 'abcdef1'], [4, 'abcdef1']]) await typeAt(m, i, v);
  await send(m);
  assert.equal(sent, 1);
  assert.match(m.doc.body.textContent, /na@example\.com으로 보낸 번호를 입력해 주세요\./);
  assert.doesNotMatch(m.doc.body.textContent, /스팸함|붙여 넣/);
  now += 61e3;
  await later(1100);
  const again = find(m, 'button', '인증번호 다시 받기');
  assert.equal(again.querySelectorAll('svg').length, 0, '그림 없이 글자만(D-23)');
  await m.press(again);
  assert.equal(sent, 2);
  assert.match(m.doc.body.textContent, /이메일이 안 보이면 스팸함도 확인해 주세요\./);
});

test('D-24: 가입한 뒤 저절로 로그인하지 못했을 때만 로그인하라고 해요(다시 가입하게 두지 않음)', async (t) => {
  const { default: Auth } = await load('/src/ui/Auth.jsx');
  let signups = 0;
  const room = authRoom({ health: async () => ({ signupApproval: false, signupCode: false, passwordMin: 6 }), signup: async () => { signups += 1; return { user: { status: 'active' } }; }, login: async () => { throw Object.assign(new Error('끊김'), { code: 'offline' }); } });
  const m = await mount(t, h(Auth, { room, prefs: prefsOf(), notice: '' }));
  await later(5);
  await m.press(find(m, 'button', '가입하기'));
  for (const [i, v] of [[0, 'na@example.com'], [1, '나주인'], [3, 'abcdef1'], [4, 'abcdef1']]) await typeAt(m, i, v);
  await send(m);
  assert.equal(signups, 1);
  assert.equal(m.all('.m-err')[0].textContent, '가입은 됐어요. 로그인해 주세요.');
  assert.ok(find(m, 'button', '로그인'));
});

test('D-24: 연결하지 못했을 때 몇 번째인지나 점검 이야기 대신 제목 하나로 말해요', async (t) => {
  const { Offline } = await load('/src/ui/Auth.jsx');
  const m = await mount(t, h(Offline, { tries: 1, onRetry() {}, onLogout() {} }));
  assert.equal(m.doc.body.textContent, '서버에 연결하고 있어요지금 다시 시도로그아웃');
  await m.render(h(Offline, { tries: 5, onRetry() {}, onLogout() {} }));
  assert.equal(m.doc.body.textContent, '서버에 연결할 수 없어요지금 다시 시도로그아웃');
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  t.after(() => Object.defineProperty(globalThis, 'navigator', was));
  await m.render(h(Offline, { tries: 6, onRetry() {}, onLogout() {} }));
  assert.equal(m.doc.body.textContent, '인터넷에 연결되지 않았어요지금 다시 시도로그아웃');
});

test('시안 34: 열 수 없는 메모는 끝에 한 줄로 모으고, 누르면 펼쳐요', async (t) => {
  const { default: MemoScreen } = await load('/src/ui/HomeMemo.jsx');
  const lock = (id) => ({ id, text: '', locked: true, pinned: false, rev: 1, createdAt: '2026-12-01T00:00:00Z' });
  const m = await mount(t, h(MemoScreen, { c: { room: roomWith({ memoList: async () => [lock(1), { ...lock(2), locked: false, text: '회의 준비' }, lock(3)] }), toast() {}, back() {} } }));
  await later(5);
  assert.equal(m.all('.memo-row').length, 1);
  assert.equal(m.all('.memo-lockline')[0].textContent, '열 수 없는 메모 2개');
  await m.press(m.all('.memo-lockline')[0]);
  assert.equal(m.all('.memo-row').length, 3);
});

test('서버의 구성원 목록이 이 폰의 것과 다르면 Mac 과 같은 말로 묻고, 답하기 전에는 이어 가지 않아요', async (t) => {
  const { default: TrustSheet } = await load('/src/ui/TrustSheet.jsx');
  const heard = {}; let went = 0;
  const room = roomWith({ trustAsk: { local: true }, on: (name, fn) => { heard[name] = fn; }, off() {}, resumeTrust() { went += 1; room.trustAsk = null; return true; } });
  const m = await mount(t, h(TrustSheet, { room }));
  assert.match(m.doc.body.textContent, /^이 기기에 있던 구성원 목록으로 이어 갈까요\?서버의 목록이 이 기기에 있던 것과 달라요\..*나중에이어 가기/);
  await m.press(find(m, 'button', '나중에'));
  assert.equal(went, 0);
  await later(400);
  room.trustAsk = { local: false };
  await act(async () => heard['trust-broken']());
  assert.match(m.doc.body.textContent, /구성원 목록을 새로 만들까요\?.*처음 보는 기기처럼 다시 믿게 돼요\..*나중에새로 만들기/);
  await m.press(find(m, 'button', '새로 만들기'));
  assert.equal(went, 1);
});

test('계정 삭제의 답을 받지 못했던 폰은 화면을 열면 스스로 결과를 확인하고, 모를 때만 [다시 확인]을 보여요', async (t) => {
  const { AccountDeletionPage } = await load('/src/ui/Me.jsx');
  let asked = 0; let answer = async () => { throw Object.assign(new Error('offline'), { code: 'offline' }); };
  let pending = true;
  const room = roomWith({ hasPendingAccountDeletion: () => pending, checkAccountDeletion: async () => { asked += 1; return answer(); }, api: async () => ({ handoffs: [] }) });
  const m = await mount(t, h(AccountDeletionPage, { room, user: { id: 1 }, onBack() {}, active: true }));
  await later(30);
  assert.equal(asked, 1);
  assert.match(m.doc.body.textContent, /삭제됐는지 확인하는 중/);
  await later(7300);
  assert.match(m.doc.body.textContent, /삭제됐는지 확인하지 못했어요\..*다시 확인/);
  const { noteConn } = await load('/@fs' + new URL('../../app/src/lib/appNotice.js', import.meta.url).pathname);
  await act(async () => { noteConn(false); });
  assert.match(m.doc.body.textContent, /삭제됐는지 확인하지 못했어요/, '끊긴 동안에도 무엇을 모르는지 그대로 말해요');
  assert.doesNotMatch(m.doc.body.textContent, /연결되면 보여 드려요/);
  const before = asked;
  await act(async () => { noteConn(true); });
  await later(5);
  assert.equal(asked, before + 1, '다시 연결되면 바로 확인해요');
  answer = async () => { pending = false; return { state: 'not_received' }; };
  await m.press(m.all('.fail-row')[0]); // 줄 전체가 [다시 확인] 단추예요
  await later(600);
  assert.match(m.doc.body.textContent, /삭제 요청이 접수되지 않았어요\. 다시 시도해 주세요\./);
  assert.match(m.doc.body.textContent, /지금 비밀번호/);
});

test('D-24: 폰의 처음 설정은 당연한 말과 같은 말을 하지 않고, 알림을 허용하지 않은 것은 그 줄에서만 알려요', async (t) => {
  const { default: Setup } = await load('/src/ui/Setup.jsx');
  const toasts = [];
  const push = { permission: 'prompt', watch: () => () => {}, allow: async () => { push.permission = 'denied'; return 'denied'; } };
  const own = { room: roomWith({ api: async () => ({ prefs: { enabled: true, scope: 'important', deferToMac: true } }) }), rooms: [], spaces: [], spaceId: null, push, user: { id: 1, name: '나주인' }, shared: { theme: {} }, setShared() {}, onUser() {}, onProgress() {}, onFinish() {}, toast: (x) => toasts.push(x) };
  const m = await mount(t, h(Setup, { ...own, flow: 'full', step: 'push' }));
  assert.equal(m.all('.lead').length, 0);
  assert.equal(m.all('.m-bul')[0].querySelectorAll('small').length, 0);
  await m.press(find(m, 'button', '알림 켜기'));
  await later(5);
  assert.deepEqual(toasts, [], '방금 iOS 창에서 고른 것을 다시 말하지 않아요');
  assert.match(m.doc.body.textContent, /처음 설정 1\/4/);
  assert.equal(m.all('.lead').length, 0);
  await m.press(find(m, 'button', '다음'));
  assert.equal(m.all('.lead')[0].textContent, 'Mac 앱에도 같이 적용돼요.');
  assert.equal(m.all('.m-note').length, 0);
  await m.press(find(m, 'button', '다음'));
  await later(5);
  assert.equal(m.all('.lead').length, 0);
  assert.match(src('ui/Setup.jsx'), /denied: t\('mobile\.setup\.permDenied'\)/);
  assert.doesNotMatch(src('ui/Setup.jsx'), /permPrompt|permDeniedToast/);
  assert.doesNotMatch(src('ui/MobileApp.jsx'), /setupSkipped|setupSaved/);
});

// ---------- 검색(D-24)
const macRoom = (status, hits = [], own = {}) => {
  const mac = { sid: 'm1', name: '맥', online: true };
  return roomWith({ remote: { on() {}, off() {}, mac, macs: [mac], macGen: 1, picked: 'm1', ask: { status: async () => status, find: async () => hits } }, ...own });
};
let shown = 0;
const searchOf = async (t, room, m = null) => {
  const { default: Search } = await load('/src/ui/Search.jsx');
  const toasts = [];
  const c = { room, rooms: [{ id: 1, title: '점심', joined: true, memberCount: 2 }], space: null, user: { id: 1 }, toast: (x) => toasts.push(x), go() {}, openRoom() {} };
  const el = h(Search, { key: shown += 1, c, onClose() {} });
  if (m) await m.render(el); else m = await mount(t, el);
  await later(10);
  const type = async (v) => { await m.type(m.all('input')[0], v); await later(340); };
  return { m, toasts, type, text: () => m.doc.body.textContent };
};

test('D-24: 폰 검색의 안내는 한 줄로 끝나고(알림만 띄우는 단추 없음), 찾는 동안에는 결과만 보여요', async (t) => {
  const cases = [
    [{ enabled: true, agent: null, connected: false }, 'Mac 앱에서 에이전트를 연결하면 AI에게 물어볼 수 있어요'],
    [{ enabled: true, agent: null, connected: true }, 'Mac 앱에서 기본 에이전트를 정하면 AI에게 물어볼 수 있어요'],
    [{ enabled: true, agent: { name: 'Grok' }, ready: 'check' }, 'Mac에서 안전 확인을 마치면 AI에게 물어볼 수 있어요'],
    [{ enabled: true, agent: { name: 'Grok' }, ready: 'blocked', reason: '긴 까닭' }, 'Mac 앱에서 기본 에이전트를 바꾸면 AI에게 물어볼 수 있어요'],
  ];
  let last = null;
  for (const [i, [status, line]] of cases.entries()) {
    const room = macRoom(status);
    room.remote.mac.sid = `m-${i}`;
    const { m, type } = await searchOf(t, room, last);
    last = m;
    assert.equal(m.all('.ms-note').length, 1);
    assert.equal(m.all('.ms-note')[0].textContent, line);
    assert.equal(m.all('.ms-note-act').length, 0);
    await type('점심');
    assert.equal(m.all('.ms-note').length, 0);
  }
});

test('D-24: 폰 검색의 AI 줄은 답하는 에이전트 이름만, Mac 이 꺼져 있으면 무엇을 할 수 없는지 한 줄', async (t) => {
  const on = await searchOf(t, macRoom({ enabled: true, agent: { name: 'Claude' }, ready: 'ok' }));
  assert.doesNotMatch(on.text(), /찾거나 AI에게/);
  await on.type('회의');
  const row = on.m.all('.ms-act').find((x) => /AI에게 묻기/.test(x.textContent));
  assert.equal(row.querySelector('small').textContent, 'Claude');
  const noMac = (macs) => roomWith({ remote: { on() {}, off() {}, mac: null, macs, macGen: 0, picked: null, ask: null } });
  const off = await searchOf(t, noMac([{ sid: 'm-old', device: 'MacBook', online: false }]), on.m);
  await off.type('없는 채널');
  assert.match(off.text(), /Mac이 꺼져 있어 메시지는 찾지 못했어요/);
  assert.doesNotMatch(off.text(), /결과가 없어요/, '메시지는 찾아보지 못했으니 없다고 하지 않아요');
  const never = await searchOf(t, noMac([]), off.m);
  await never.type('없는 채널');
  assert.doesNotMatch(never.text(), /꺼져/, 'Mac 앱을 쓴 적이 없는 사람(S2P-07)');
  assert.match(never.text(), /맞는 채널이나 다이렉트 메시지가 없어요/);
});

test('폰 검색: 찾아보지 않은 메시지를 없다고 하지 않고, 바쁜 Mac 에는 그대로 물어봐요', async (t) => {
  // 폰에서 AI 를 꺼 두면 Mac 에 묻지 않아요: 찾아본 채널·다이렉트 메시지만 없다고 해요
  const off = macRoom({ enabled: true, agent: { name: 'Claude' }, ready: 'ok' });
  off.remote.mac.sid = 'names-1'; off.remote.ask.status = async () => { throw Object.assign(new Error('꺼 둠'), { code: 'remote_off' }); };
  const one = await searchOf(t, off);
  await one.type('배포');
  assert.match(one.text(), /‘배포’에 맞는 채널이나 다이렉트 메시지가 없어요/);
  assert.doesNotMatch(one.text(), /결과가 없어요/);
  // 상태만 못 받은 바쁜 Mac 은 메시지를 찾을 수 있어요
  const busy = macRoom(null, [{ id: 9, roomId: 1, roomTitle: '점심', authorName: '김하늘', authorId: 2, preview: '배포 끝', createdAt: '2026-12-01T00:00:00Z' }]);
  busy.remote.mac.sid = 'names-2'; busy.remote.ask.status = async () => { throw Object.assign(new Error('바쁨'), { code: 'busy' }); };
  const two = await searchOf(t, busy, one.m);
  await two.type('배포');
  assert.match(two.text(), /배포 끝/);
});

test('폰 검색: Mac 이 준 결과가 한 번에 주는 수를 채우면 "20개 이상"이에요', async (t) => {
  const { MAC_FIND_MAX } = await load('/src/ui/Search.jsx');
  assert.equal(MAC_FIND_MAX, Number(/const ASK_FIND_MAX = (\d+);/.exec(fs.readFileSync(new URL('../../app/electron/remoteAi.mjs', import.meta.url), 'utf8'))[1]), 'Mac 이 자르는 수와 같아요');
  const hits = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, roomId: 1, roomTitle: '점심', authorName: '김하늘', authorId: 2, preview: `배포 ${i}`, createdAt: '2026-12-01T00:00:00Z' }));
  const status = { enabled: true, agent: { name: 'Claude' }, ready: 'ok' };
  const full = await searchOf(t, macRoom(status, hits(20)));
  await full.type('배포');
  assert.match(full.text(), /메시지 20개 이상/);
  const few = await searchOf(t, macRoom(status, hits(3)), full.m);
  await few.type('배포');
  assert.match(few.text(), /메시지 3개/);
  assert.doesNotMatch(few.text(), /이상/);
});

test('폰 설정 › 알림: 권한이 거절됐으면 [설정]으로 가는 줄 하나로 말하고, 켜려 해도 같은 말을 알림으로 되풀이하지 않아요', async (t) => {
  const { PushPage } = await load('/src/ui/Me.jsx');
  const toasts = [];
  const push = { permission: 'denied', state: 'denied', on() {}, off() {}, allow: async () => 'denied' };
  const m = await mount(t, h(PushPage, { room: roomWith({ api: async () => ({ prefs: { enabled: true, scope: 'important' } }) }), push, phoneSettings: { can: () => true, open: async () => {} }, toast: (x) => toasts.push(x), onBack() {} }));
  await later(30);
  assert.match(m.doc.body.textContent, /알림 권한이 꺼져 있어요\./);
  const sw = m.all('input').find((x) => x.attrs.role === 'switch' || x.attrs.type === 'checkbox');
  await act(async () => { await props(sw).onChange({ target: { checked: true }, currentTarget: sw }); });
  assert.deepEqual(toasts, []);
  assert.ok(!props(sw).checked, '권한이 없으면 꺼진 그대로');
});

const pagesOf = (total, body) => async (_m, path) => {
  const before = Number(new URL(path, 'https://example.invalid').searchParams.get('before')) || total + 1;
  const top = before - 1; const from = Math.max(1, top - 59);
  return { me: { userId: 1 }, messages: Array.from({ length: top - from + 1 }, (_, i) => ({ id: from + i, authorId: 2, authorName: '김하늘', body: body(from + i), createdAt: '2026-12-01T00:00:00Z' })), hasMore: from > 1 };
};
/** 목록 끝 표지가 화면 안에 있는지(seen)를 정하는 흉내 */
const watchEnd = (seen) => { globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; } observe() { this.on = true; setTimeout(() => { if (this.on) this.fn([{ isIntersecting: !!seen() }]); }, 0); } disconnect() { this.on = false; } }; };
const findIn = async (t, api, m = null) => {
  const { default: RoomMessageSearch } = await load('/src/ui/RoomMessageSearch.jsx');
  const el = h(RoomMessageSearch, { key: shown += 1, room: roomWith({ api }), roomId: 5, threadId: null, spaceId: 1, userId: 1, open: true, onClose() {}, onSelect() {}, roomTitle: '점심', members: [] });
  if (m) await m.render(el); else m = await mount(t, el);
  return { m, type: async (v) => { await m.type(m.all('input')[0], v); await later(340); }, text: () => m.doc.body.textContent };
};

test('D-24: 채널 안 찾기는 나올 때까지 이전 메시지를 이어서 찾고, 화면을 채우면 멈췄다가 내리면 더 찾아요', async (t) => {
  const calls = []; const api = pagesOf(700, (id) => (id === 20 ? '밥 먹을까요' : '다른 글'));
  watchEnd(() => true);
  const { m, type, text } = await findIn(t, async (...a) => { calls.push(a[1]); return api(...a); });
  assert.doesNotMatch(text(), /글자 이상|입력하면/);
  await type('밥');
  for (let i = 0; i < 60 && !m.all('.room-search-hits').length; i += 1) await later(10);
  assert.match(text(), /밥 먹을까요/);
  assert.equal(calls.length, 12, '누르지 않아도 끝까지');
  assert.doesNotMatch(text(), /지금까지 읽은|더 검색/);
  // 한 쪽에 여러 건 나와 끝 표지가 화면 밖이면 기다려요
  const more = [];
  watchEnd(() => false);
  const many = pagesOf(700, () => '배포');
  const two = await findIn(t, async (...a) => { more.push(a[1]); return many(...a); }, m);
  await two.type('배포');
  await later(30);
  assert.equal(more.length, 3);
  assert.match(two.text(), /메시지 180개 이상/);
  assert.equal(two.m.all('.room-search-note')[0].textContent, '', '멈춰 있으면 검색하는 중이라고 하지 않아요');
  assert.equal(two.m.all('.room-search-more').length, 0);
});

test('채널 안 찾기: 이어 찾는 동안 "검색하는 중"이 깜빡이지 않아요', async (t) => {
  watchEnd(() => true);
  let open = null; const api = pagesOf(700, (id) => (id % 60 === 0 ? '배포' : '다른 글'));
  const { m, type } = await findIn(t, async (...a) => { const out = await api(...a); if (/before=/.test(a[1])) await new Promise((r) => { open = r; }); return out; });
  await type('배포');
  await later(330);
  const seen = [];
  for (let i = 0; i < 12 && open; i += 1) {
    const go = open; open = null;
    await act(async () => { go(); await new Promise((r) => setTimeout(r, 0)); });
    seen.push(m.all('.room-search-note')[0].textContent);
    await later(5);
  }
  assert.ok(m.all('.room-search-hits').length, '결과가 있는 채로 이어 찾아요');
  assert.ok(seen.length > 6);
  assert.deepEqual([...new Set(seen.slice(0, 6))], ['검색하는 중'], JSON.stringify(seen));
});

/** 손가락으로 당겨 다시 찾기 */
const pullDown = async (m) => {
  const box = m.all('.list-scroll')[0]; const at = (y) => ({ currentTarget: box, target: box, touches: [{ clientX: 0, clientY: y }] });
  Object.assign(box, { scrollTop: 0, clientHeight: 600, scrollHeight: 3000, closest: () => null, contains: () => true });
  for (const y of [0, 12, 80, 200, 320]) await act(async () => { props(box)[y ? 'onTouchMove' : 'onTouchStart'](at(y)); });
  await act(async () => { props(box).onTouchEnd({ currentTarget: box, touches: [] }); await new Promise((r) => setTimeout(r, 0)); });
};
/** 찾기는 서버에 고르게 물어서(searchPace) 조금 늦게 올 수 있어요: 될 때까지 기다려요 */
const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i += 1) await later(20); assert.ok(ok(), '기다려도 되지 않아요'); };
/** 두 묶음(여섯 쪽)을 찾아 화면을 채우고 멈춘 채널. slow 를 켜면 답을 붙잡아 두고 go() 로 하나씩 보내요 */
const filled = async (t, was = null) => {
  const s = { seen: false, slow: false, asked: [], held: [] };
  const watchers = new Set();
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; } observe() { watchers.add(this); setTimeout(() => this.tell(), 0); } disconnect() { watchers.delete(this); } tell() { if (watchers.has(this)) this.fn([{ isIntersecting: s.seen }]); } };
  s.look = (seen) => act(async () => { s.seen = seen; for (const w of [...watchers]) w.tell(); await new Promise((r) => setTimeout(r, 0)); });
  s.reach = () => act(async () => { for (const w of [...watchers]) w.fn([{ isIntersecting: true }]); }); // 끝까지 한 번만 내림
  s.go = async () => { await until(() => s.held.length); await act(async () => { s.held.shift()(); await new Promise((r) => setTimeout(r, 0)); }); };
  const pages = pagesOf(900, (id) => `배포 ${id}`);
  Object.assign(s, await findIn(t, async (...a) => { s.asked.push(a[1]); if (s.slow) await new Promise((r) => { s.held.push(r); }); return pages(...a); }, was));
  s.ids = () => s.m.all('li').map((li) => Number(/배포 (\d+)/.exec(li.textContent)[1]));
  await s.type('배포'); await until(() => s.ids().length === 180);
  await s.reach(); await until(() => s.ids().length === 360);
  s.slow = true;
  return s;
};
const unbroken = (ids) => ids.length > 0 && ids.every((id, i) => id === 900 - i);

test('채널 안 찾기: 당겨서 다시 찾는 동안 끝까지 내려도 가운데 결과가 빠지지 않고, 끝나면 이어서 찾아요', async (t) => {
  const s = await filled(t);
  assert.ok(unbroken(s.ids()));
  const n = s.asked.length;
  await pullDown(s.m); await until(() => s.asked.length > n);
  assert.deepEqual(s.asked.slice(n), ['/api/rooms/5?latest=1&limit=60'], '당겨서 다시 찾아요');
  await s.look(true); await later(900);
  assert.equal(s.asked.length, n + 1, '다시 찾는 동안에는 이어 찾기를 겹쳐 하지 않아요');
  for (let i = 0; i < 3; i += 1) await s.go();
  await until(() => s.asked.length > n + 3);
  assert.ok(unbroken(s.ids()) && s.ids().length === 180, `${s.ids().length}줄`);
  assert.equal(s.asked.at(-1), '/api/rooms/5?before=721&limit=60', '끝이 보이면 다시 찾은 자리부터 이어요');
  await s.look(false);
  for (let i = 0; i < 3; i += 1) await s.go();
  await until(() => s.ids().length === 360);
  assert.ok(unbroken(s.ids()));
});

test('채널 안 찾기: 당겨서 다시 찾는 동안 검색어를 지우거나 닫으면 멈추고, 늦게 온 결과를 그리지 않아요', async (t) => {
  const s = await filled(t);
  let n = s.asked.length;
  await pullDown(s.m); await until(() => s.asked.length > n);
  await s.m.type(s.m.all('input')[0], '');
  await s.go(); await later(900);
  assert.equal(s.asked.length, n + 1, '더 묻지 않아요');
  assert.equal(s.ids().length, 0, '지운 검색어의 결과가 남지 않아요');
  // 닫기
  const two = await filled(t, s.m);
  n = two.asked.length;
  await pullDown(two.m); await until(() => two.asked.length > n);
  await two.m.press(two.m.all('.ms-cancel')[0]);
  await two.go(); await later(900);
  assert.equal(two.asked.length, n + 1, '닫으면 더 묻지 않아요');
});

test('채널 안 찾기: 서버가 몇 초 넘게 막아도 "검색하는 중" 그대로 있다가, 알려 준 만큼 지나면 이어요', async (t) => {
  watchEnd(() => true);
  let block = 1; const pages = pagesOf(120, (id) => `배포 ${id}`); let blockedAt = 0; let againAt = 0;
  const { m, type } = await findIn(t, async (...a) => {
    if (/before=/.test(a[1]) && block) { block -= 1; blockedAt = Date.now(); throw Object.assign(new Error('요청이 너무 많아요.'), { status: 429, code: 'too_fast', retryAfter: 3.5 }); }
    if (/before=/.test(a[1])) againAt = Date.now();
    return pages(...a);
  });
  await type('배포');
  const note = () => m.all('.room-search-note')[0].textContent; const said = new Set();
  await until(() => note() === '검색하는 중');
  await until(() => againAt || !said.add(note()));
  assert.deepEqual([...said], ['검색하는 중'], '저절로 이어지는 일이라 까닭을 따로 말하지 않아요');
  assert.equal(m.all('.error-line').length, 0);
  assert.ok(againAt - blockedAt >= 3400, '알려 준 만큼 기다렸다 이어요');
  await until(() => m.all('li').length === 120 && note() === '');
});

test('D-24: 채널 안 찾기의 없음은 전체 검색과 같은 말, 열 수 없는 메시지는 찾지 못했을 때만, 실패는 다시 시도할 수 있어요', async (t) => {
  watchEnd(() => true);
  let fail = true; const errorsAt = [];
  const { m, type, text } = await findIn(t, async () => { if (fail) throw new Error('끊겼어요.'); errorsAt.push(1); return { me: { userId: 1 }, messages: [{ id: 3, authorId: 2, authorName: '김하늘', body: '', locked: 'waiting' }], hasMore: false }; });
  await type('밥');
  assert.equal(m.all('.error-line').length, 1);
  fail = false;
  await m.press(m.all('.error-line')[0].querySelector('button'));
  await later(20);
  assert.match(text(), /‘밥’에 맞는 결과가 없어요/);
  assert.match(text(), /아직 열 수 없는 메시지가 있어요\./);
  assert.equal(errorsAt.length, 1);
});

test('폰이 함께 쓰는 에이전트 작업 목록: Mac 이 답하지 않으면 못 받았다고 말하고, 다시 시도나 저절로 다시 받기로 나아요', async (t) => {
  const { useTasks } = await load('/src/ui/Home.jsx');
  const mac = { sid: 'silent-1', name: '맥', online: true };
  const asked = []; const logs = [];
  const error = console.error; console.error = (...a) => logs.push(a.join(' ')); t.after(() => { console.error = error; });
  let answer = async () => { throw Object.assign(new Error('Mac 이 답하지 않아요'), { code: 'timeout' }); };
  const heard = {};
  const remote = { on: (k, f) => { heard[k] = f; }, off() {}, mac, macs: [mac], macGen: 1, picked: '', solo: { list: () => { asked.push(1); return answer(); } } };
  const room = roomWith({ epoch: 77, remote });
  let fail = null; let rows = null;
  const Probe = ({ again }) => { const [bad, setBad] = React.useState(null); rows = useTasks(room, true, setBad, again); fail = bad; return null; };
  const m = await mount(t, h(Probe, { again: 400 }));
  await later(10);
  assert.equal(asked.length, 1);
  assert.equal(typeof fail?.retry, 'function', '못 받았다는 것을 화면에 알려요');
  assert.ok(logs.some((x) => x.includes('timeout')), '까닭은 속 기록에');
  await until(() => asked.length >= 2);
  assert.ok(asked.length >= 2, '조금 뒤 저절로 다시 받아요');
  answer = async () => [{ key: 'claude:1', ai: 'claude', name: '배포 점검' }];
  await act(async () => { await fail.retry(); });
  assert.equal(fail, null, '받으면 못 받았다는 말이 사라져요');
  assert.deepEqual(rows.map((r) => r.name), ['배포 점검']);
  const n = asked.length;
  await later(700);
  assert.equal(asked.length, n, '받은 뒤에는 되풀이하지 않아요');
  // 받은 것이 있으면 그 뒤의 실패는 조용히: 보던 목록 그대로
  answer = async () => { throw new Error('x'); };
  await act(async () => { await heard.solo(); });
  assert.equal(rows.length, 1);
  assert.equal(fail, null);
  // Mac 이 한 플랫폼만 읽지 못함: 보일 것은 보이고 저절로 다시 물어요
  const partly = (list, more) => async () => Object.assign([...list], more);
  answer = partly([{ key: 'claude:1', ai: 'claude', name: '배포 점검' }], { failed: ['codex'] });
  await act(async () => { await heard.solo(); });
  const k = asked.length;
  await until(() => asked.length > k);
  assert.deepEqual([rows.length, fail], [1, null]);
  // 보일 것이 하나도 없으면 "작업이 없어요"가 아니라 못 받은 것
  answer = partly([], { failed: ['codex'] });
  await act(async () => { await heard.solo(); });
  assert.equal(typeof fail?.retry, 'function');
  // 같은 Mac 이 다시 켜지면(macGen) 다시 받아요
  answer = async () => [];
  remote.macGen = 2;
  await m.render(h(Probe, { again: 400 }));
  await later(10);
  assert.deepEqual(rows, []);
  assert.match(src('ui/MobileApp.jsx'), /const taskRows = useTasks\(room, phase === 'main', setTasksFail\);\n\s*const alertTasks = useMemo\(\(\) => withRoomAsks\(taskRows, /);
});
