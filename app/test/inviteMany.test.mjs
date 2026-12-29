// 여러 명을 골라 한 번에 초대·추가하기와 초대 링크 공유(2026-12-26 소유자 결정 25번). 창을 작은 문서 흉내 위에 실제로 띄워 눌러 봐요.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';
import { makeInviteLink } from '../core/inviteLinks.mjs';

const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-invite-many-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = []; // 묶음 안의 React act 가 연 통로는 마지막에 닫아요(homeReview.test.mjs 와 같음)
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: {
    contents: `
export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client';
export { InviteDialog, NewRoomDialog, DmDialog, RoleField } from './src/dialogs/RoomDialogs.jsx';
export { SpaceSettingsDialog } from './src/dialogs/SpaceDialogs.jsx';
export { default as InviteLinkForm } from './src/dialogs/InviteLinkForm.jsx';`, resolveDir: app, loader: 'jsx',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { value: '', setSelectionRange() {}, scrollIntoView() {}, getBoundingClientRect: () => ({ left: 40, top: 20, right: 60, bottom: 50, width: 20, height: 30 }), animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
const nothing = class { observe() {} disconnect() {} unobserve() {} };
const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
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
const all = (sel) => sel.split(' ').reduce((from, one) => from.flatMap((el) => [...el.querySelectorAll(one)]), [dom.doc.body]); // 흉내 문서는 'a b' 선택자를 몰라요
const text = () => dom.doc.body.textContent;
const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const shown = new Set();
async function mount(el) {
  const root = createRoot(dom.container());
  shown.add(() => act(async () => root.unmount()));
  await act(async () => root.render(el));
  await wait(5);
}
afterEach(async () => { for (const end of shown) await end(); shown.clear(); });

const refuse = (message, status) => Object.assign(new Error(message), { status });
const people = [[2, '나래'], [3, '다온'], [4, '라미'], [5, '마루']].map(([id, name]) => ({ id, name, email: `p${id}@example.com` }));
/** answer(방법, 주소, 본문): 정하지 않은 주소는 사람 목록·빈 답 */
function serve(answer = () => undefined) {
  const posts = [];
  dom.view.room = new Proxy({ api: async (method, url, body) => {
    if (method !== 'GET') posts.push([url, body]);
    const own = await answer(method, url, body);
    if (own !== undefined) return own;
    const q = decodeURIComponent(/[?&]q=([^&]*)/.exec(url)?.[1] || '');
    return { users: people.filter((u) => u.name.includes(q)), members: [], rooms: [], presets: [], invites: [] };
  } }, { get: (o, k) => (k in o ? o[k] : String(k).startsWith('on') ? () => () => {} : async () => []) });
  return posts;
}
const row = (name) => all('.pick-row').find((li) => li.textContent.includes(name));
const pick = (name) => act(async () => props(row(name)).onClick({}));
const button = (label) => all('button').find((b) => b.textContent.replace(/[⌘↵]/g, '') === label || b.attrs['aria-label'] === label);
const press = (label) => act(async () => { const b = button(label); props(b).onClick({ preventDefault() {}, currentTarget: b }); });
const search = (value) => act(async () => props(all('input').find((x) => x.attrs.role === 'combobox')).onChange({ target: { value } }));
const key = async (init) => { const target = all('input').find((x) => x.attrs.role === 'combobox'); const e = { nativeEvent: {}, preventDefault() {}, stopped: false, stopPropagation() { e.stopped = true; }, target, ...init }; await act(async () => props(all('.pick')[0]).onKeyDown(e)); return e; };
const snap = { room: { id: 5, spaceId: 1, kind: 'feature', title: '배포 준비', historyVisible: true }, members: [{ userId: 1 }, { userId: 5 }] };
const inviteDialog = (own = {}) => h(ui.InviteDialog, { snap, user: { id: 1, name: '가람' }, onClose() {}, ...own });
const pickedNames = () => all('.room-invitees .member-name').map((x) => x.textContent);

test('Mac 채널 초대: 여러 명을 고르고 역할도 정해 한 번에 초대하면 창이 닫혀요. 다시 누르거나 ×로 빼고, 검색을 바꿔도 남아요', async () => {
  const posts = serve();
  let closed = 0;
  await mount(inviteDialog({ onClose: () => { closed += 1; } }));
  assert.equal(props(button('사람 초대')).disabled, true);
  await pick('나래'); await pick('다온'); await pick('라미');
  assert.deepEqual(pickedNames(), ['나래', '다온', '라미']);
  await pick('라미');
  await search('다');
  assert.equal(row('나래'), undefined);
  assert.deepEqual(pickedNames(), ['나래', '다온'], '검색에 없는 사람도 고른 채로');
  await search('');
  await pick('라미');
  await press('다온 빼기');
  await act(async () => props(all('input').find((x) => x.attrs['aria-label'] === '라미 담당 역할')).onChange({ target: { value: '안내' } }));
  await press('2명 초대');
  await wait(5);
  assert.deepEqual(posts, [['/api/rooms/5/members', { userId: 2, role: '' }], ['/api/rooms/5/members', { userId: 4, role: '안내' }]]);
  assert.equal(closed, 1);
});

test('Mac 채널 초대: 일부만 되면 창을 닫지 않고, 안 된 사람만 고른 채 까닭을 보여요', async () => {
  const posts = serve((method, url, body) => { if (method === 'POST' && body.userId === 3) throw refuse('같은 워크스페이스 구성원만 초대할 수 있어요.', 400); });
  let closed = 0;
  await mount(inviteDialog({ onClose: () => { closed += 1; } }));
  await pick('나래'); await pick('다온'); await pick('라미');
  await press('3명 초대');
  await wait(5);
  assert.deepEqual(posts.map(([, b]) => b.userId), [2, 3, 4], '한 사람이 안 돼도 다음 사람을 이어 초대');
  assert.equal(closed, 0);
  assert.deepEqual(pickedNames(), ['다온']);
  assert.match(text(), /같은 워크스페이스 구성원만 초대할 수 있어요/);
  assert.ok(button('1명 초대'));
  assert.equal(row('나래'), undefined, '초대한 사람은 더 고를 수 없음');
  assert.match(text(), /참여 중 3명/);
});

test('Mac 채널 초대: 보내는 동안에는 두 번 눌리지 않고 고른 사람도 바뀌지 않아요', async () => {
  let go;
  const posts = serve((method) => (method === 'POST' ? new Promise((r) => { go = () => r({ members: [] }); }) : undefined));
  let closed = 0;
  await mount(inviteDialog({ onClose: () => { closed += 1; } }));
  await pick('나래');
  const click = props(button('1명 초대')).onClick;
  await act(async () => { click({ preventDefault() {} }); click({ preventDefault() {} }); });
  await key({ key: 'Enter', metaKey: true });
  await pick('다온');
  assert.deepEqual(pickedNames(), ['나래']);
  await act(async () => go());
  await wait(5);
  assert.equal(posts.length, 1);
  assert.equal(closed, 1);
});

test('Mac 채널 초대: 글쇠만으로 고르고(한글 조합 중 Enter 는 넘김) ⌘↵ 는 고르기를 풀지 않고 창의 주 단추로 가요', async () => {
  serve();
  await mount(inviteDialog());
  await key({ key: 'ArrowDown' });
  await key({ key: 'Enter', nativeEvent: { isComposing: true } });
  assert.deepEqual(pickedNames(), []);
  await key({ key: 'Enter' });
  await key({ key: 'ArrowDown' });
  await key({ key: 'Enter' });
  assert.deepEqual(pickedNames(), ['나래', '다온']);
  const e = await key({ key: 'Enter', metaKey: true });
  assert.deepEqual(pickedNames(), ['나래', '다온']);
  assert.equal(e.stopped, false);
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /const onModEnter = modEnterHandler\(invite\);/);
});

test('Mac 채널 초대: 이미 있는 사람은 고를 수 없고, 고른 사람이 있을 때 닫으면 먼저 물어요', async () => {
  serve();
  let closed = 0;
  await mount(inviteDialog({ onClose: () => { closed += 1; } }));
  assert.equal(row('마루'), undefined);
  await search('마루');
  assert.equal(props(row('마루')).onClick, undefined);
  assert.match(row('마루').textContent, /참여 중/);
  await search('');
  await pick('나래');
  await press('취소');
  assert.equal(closed, 0);
  assert.match(text(), /닫을까요/);
});

test('사람 찾기를 서버에 물어야 하는데 실패하면 "없어요"라고 하지 않고 다시 시도를 줘요. 메일 주소 전체는 늘 서버에서 찾아요', async () => {
  let on = false;
  serve((method, url) => { if (url.includes('q=new%40example.com')) { if (!on) throw refuse('끊겼어요', 0); return { users: [{ id: 9, name: '새별', email: 'new@example.com' }] }; } return undefined; });
  await mount(inviteDialog());
  await search('new@example.com');
  await wait(270);
  assert.doesNotMatch(text(), /맞는 사람이 없어요/);
  on = true;
  await act(async () => { props(all('.fail-row')[0]).onClick({ preventDefault() {} }); });
  await wait(300);
  assert.ok(row('새별'));
});

const space = { id: 3, name: '가나다 팀', description: '', canManage: true, isAdmin: true, canStages: false, supportsSettingsPatch: true, memberCount: 1, memberIds: [1], org: '', defaultStages: [] };
test('Mac 워크스페이스 구성원 추가: 여러 명을 골라 한 번에 넣고, 일부만 되면 안 된 사람만 남아요', async () => {
  const inside = [{ id: 1, name: '가람', email: 'me@example.com', spaceAdmin: true }];
  let bad = 3;
  const posts = serve((method, url, body) => {
    if (method === 'GET' && url === '/api/spaces/3/members') return { members: [...inside] };
    if (method !== 'POST') return undefined;
    if (body.userId === bad) throw refuse('이 워크스페이스에 넣을 수 없는 사람이에요.', 403);
    inside.push(people.find((u) => u.id === body.userId));
    return { members: [...inside] };
  });
  await mount(h(ui.SpaceSettingsDialog, { space, user: { id: 1, email: 'me@example.com' }, online: new Set(), fresh: true, onClose() {}, onToast() {}, onChanged() {} }));
  const chips = () => all('.person-chip').map((x) => x.textContent.replace(/^./, ''));
  await pick('나래'); await pick('다온');
  await press('2명 추가');
  await wait(5);
  assert.deepEqual(posts.map(([url, b]) => [url, b.userId]), [['/api/spaces/3/members', 2], ['/api/spaces/3/members', 3]]);
  assert.equal(chips().length, 1);
  assert.match(chips()[0], /다온/);
  assert.match(text(), /넣을 수 없는 사람이에요/);
  assert.equal(row('나래'), undefined, '넣은 사람은 후보에서 빠짐');
  bad = 0;
  await wait(600); // 처리 중 표시가 거둬진 뒤
  await press('1명 추가');
  await wait(5);
  assert.equal(all('.pick').length, 0, '모두 넣었으면 고르는 칸을 닫음');
  assert.ok(all('.space-members .member-name').some((x) => x.textContent.includes('다온')));
});

test('Mac 워크스페이스 구성원 추가: 추가하는 동안에는 창이 닫히지 않고, 관리 권한을 잃으면 바닥이 [닫기]로 돌아와요', async () => {
  let go; let closed = 0;
  serve((method, url) => (method === 'GET' && url === '/api/spaces/3/members' ? { members: [{ id: 1, name: '가람', email: 'me@example.com', spaceAdmin: true }] } : method === 'POST' ? new Promise((r) => { go = () => r({}); }) : undefined));
  const own = { user: { id: 1, email: 'me@example.com' }, online: new Set(), fresh: true, onClose() { closed += 1; }, onToast() {}, onChanged() {} };
  await mount(h(ui.SpaceSettingsDialog, { space, ...own }));
  await pick('나래');
  await press('1명 추가');
  assert.equal(all('.modal-x').length, 0, '보내는 동안에는 × 가 없음(사람 초대 창과 같음)');
  await act(async () => go());
  await wait(5);
  assert.equal(closed, 0);
  for (const end of shown) await end();
  shown.clear();
  await mount(h(ui.SpaceSettingsDialog, { space: { ...space, isAdmin: false }, ...own }));
  assert.equal(all('.pick').length, 0);
  assert.ok(button('닫기'));
  assert.equal(button('취소'), undefined);
});

test('Mac 채널 초대: 보내는 동안 창이 사라졌으면 끝난 뒤에 닫기를 부르지 않아요', async () => {
  let go; let closed = 0;
  serve((method) => (method === 'POST' ? new Promise((r) => { go = () => r({}); }) : undefined));
  await mount(inviteDialog({ onClose: () => { closed += 1; } }));
  await pick('나래');
  await press('1명 초대');
  for (const end of shown) await end();
  shown.clear();
  await act(async () => go());
  await wait(5);
  assert.equal(closed, 0);
});

test('사람 고르기: 단추(↻)의 Enter 는 그 단추로 가고, 관리자에게 부탁할 때는 메일로 찾아도 관리자만 나와요', async () => {
  serve((method, url) => { if (url.includes('q=p3')) throw refuse('끊겼어요', 0); return undefined; });
  const opened = [];
  await mount(h(ui.DmDialog, { user: { id: 1 }, online: null, onClose() {}, onPick: (id) => opened.push(id) }));
  await search('p3@example.com');
  await wait(300);
  assert.ok(all('.fail-row')[0]);
  let taken = false;
  await key({ key: 'Enter', target: { closest: (sel) => (sel === 'button' ? {} : null) }, preventDefault() { taken = true; } });
  assert.deepEqual([taken, opened], [false, []]);
  for (const end of shown) await end();
  shown.clear();
  serve((method, url) => ({ users: url.startsWith('/api/users?q=&') ? [{ id: 2, name: '관리', email: 'adm@example.com', isAdmin: true }, people[1]] : [people[1]] }));
  await mount(h(ui.DmDialog, { user: { id: 1 }, online: null, admins: true, onClose() {}, onPick() {} }));
  await search('p3@example.com');
  await wait(300);
  assert.equal(all('.pick-row').length, 0);
});

test('역할 칸: 가리킨 역할에서 ⌘↵ 는 고르기만 하고(그 역할이 빠진 채 초대되지 않게) 창으로 넘기지 않아요. 아래에 자리가 없으면 목록을 위로 열어요', async () => {
  const got = [];
  await mount(h(ui.RoleField, { label: '역할', value: '', options: ['기획', '디자인'], onChange: (v) => got.push(v) }));
  const input = all('.room-role-input')[0];
  const rect = (el, top, bottom) => { el.getBoundingClientRect = () => ({ left: 0, right: 100, top, bottom, width: 100, height: bottom - top }); };
  rect(all('.role-combo')[0], 760, 790); // 창 높이 800
  await act(async () => props(input).onFocus({}));
  const list = all('.role-combo-list')[0];
  assert.ok(list);
  const press1 = async (init) => { let stopped = false; await act(async () => props(input).onKeyDown({ preventDefault() {}, stopPropagation() { stopped = true; }, ...init })); return stopped; };
  await press1({ key: 'ArrowDown' });
  assert.equal(await press1({ key: 'Enter', metaKey: true }), true);
  assert.deepEqual(got, ['기획']);
  assert.match(read('src/styles.css'), /\.role-combo-list\.up \{ top: auto; bottom: calc\(100% \+ 4px\); \}/);
});

test('addEach: 그 사람만 안 되는 답이면 이어 하고, 끊겼으면 멈춰 남은 사람을 모두 돌려줘요', async () => {
  const { addEach, whyText } = await import('../src/lib/addEach.js');
  const run = async (status) => { const tried = []; const r = await addEach([1, 2, 3], async (n) => { tried.push(n); if (n === 2) throw refuse('까닭', status); }); return [tried, r.left]; };
  const who = (...names) => names.map((name) => ({ name }));
  assert.deepEqual(await run(403), [[1, 2, 3], [2]]);
  assert.deepEqual(await run(undefined), [[1, 2], [2, 3]]);
  assert.deepEqual(await run(429), [[1, 2], [2, 3]]);
  assert.equal(whyText({ left: who('나래', '다온'), why: [refuse('가'), refuse('가')] }), '가', '까닭이 하나면 그 글만');
  assert.equal(whyText({ left: who('나래', '다온', '라미', '마루'), why: [refuse('가'), refuse('나'), refuse('가')] }), '나래, 라미: 가\n다온: 나', '둘 이상이면 누구의 까닭인지');
});

test('까닭 글: 안 된 사람이 화면에 남지 않는 자리는 늘 이름을 붙이고, 멈춰서 해 보지 못한 사람도 적어요', async () => {
  const { whyText } = await import('../src/lib/addEach.js');
  const who = (...names) => names.map((name) => ({ name }));
  const say = (left, why) => whyText({ left, why }, undefined, { named: true });
  assert.equal(say(who('나래'), [refuse('가')]), '나래: 가');
  assert.equal(say(who('나래', '다온', '라미'), [refuse('가'), refuse('나'), refuse('가')]), '나래, 라미: 가\n다온: 나');
  assert.equal(say(who('나래', '다온', '라미'), [refuse('가'), refuse('끊겼어요')]), '나래: 가\n다온, 라미: 끊겼어요');
  // 많으면 앞의 두 사람과 나머지 수만(알림 한 줄이 길어지지 않게)
  const many = Array.from({ length: 80 }, (_, i) => `사람${i + 1}`);
  assert.equal(say(who(...many), many.map(() => refuse('가'))), '사람1, 사람2 외 78명: 가');
  assert.equal(say(who('나래', '다온', '라미'), [refuse('가')]), '나래, 다온 외 1명: 가');
  assert.equal(whyText({ left: who(...many), why: many.map((_, i) => refuse(i % 2 ? '나' : '가')) }), '사람1, 사람3 외 38명: 가\n사람2, 사람4 외 38명: 나', '창 안의 까닭 글도');
});

/** 새 채널 창을 띄워 이름을 적고 사람을 골라 [만들기] → { posts, made: onCreated 가 받은 것 } */
async function createRoom(names, answer) {
  const posts = serve(answer);
  const made = [];
  const space = { id: 1, name: '우리 팀', isDefault: true, memberIds: [1, 2, 3, 4, 5] };
  await mount(h(ui.NewRoomDialog, { user: { id: 1, name: '가람' }, space, spaces: [space], rooms: [], onClose() {}, onCreated: async (...a) => { made.push(a); } }));
  for (const name of names) await pick(name);
  await press('만들기');
  await wait(20);
  return { posts, made };
}
const created = (ids) => ({ room: { id: 9, title: '새 채널' }, members: [1, ...ids].map((userId) => ({ userId })) });
test('Mac 새 채널: 고르는 사이 워크스페이스에서 빠진 사람이 있으면 다른 사람은 그대로 초대되고, 누구를 왜 초대하지 못했는지 알려요', async () => {
  const { posts, made } = await createRoom(['나래', '다온', '라미'], (method, url, body) => {
    if (url === '/api/rooms' && method === 'POST') return created([2, 4]); // 서버는 받지 못한 사람을 말없이 건너뛰어요
    if (url === '/api/rooms/9/members' && body.userId === 3) throw refuse('이 워크스페이스의 구성원만 초대할 수 있어요.', 400);
  });
  assert.deepEqual(posts.map(([url, b]) => [url, b.userId ?? b.invite.map((x) => x.userId)]), [['/api/rooms', [2, 3, 4]], ['/api/rooms/9/members', 3]], '들어간 사람은 다시 초대하지 않아요');
  assert.equal(made.length, 1);
  assert.equal(made[0][1].notInvited, '다온: 이 워크스페이스의 구성원만 초대할 수 있어요.');
});
test('Mac 새 채널: 한 번에 받는 수를 넘어 빠진 사람은 이어서 초대하고, 모두 들어갔으면 아무것도 알리지 않아요', async () => {
  const late = await createRoom(['나래', '다온'], (method, url) => (url === '/api/rooms' && method === 'POST' ? created([2]) : undefined));
  assert.deepEqual([late.posts.length, late.posts[1], late.made[0][1].notInvited], [2, ['/api/rooms/9/members', { userId: 3, role: '' }], '']);
});
test('Mac 새 채널: 고른 사람이 모두 들어갔으면(구성원을 주지 않는 답도) 더 묻지 않아요', async () => {
  const all = await createRoom(['나래'], (method, url) => (url === '/api/rooms' && method === 'POST' ? created([2]) : undefined));
  assert.deepEqual([all.posts.length, all.made[0][1].notInvited], [1, '']);
  for (const end of shown) await end();
  shown.clear();
  const old = await createRoom(['나래'], (method, url) => (url === '/api/rooms' && method === 'POST' ? { room: { id: 9 } } : undefined));
  assert.deepEqual([old.posts.length, old.made[0][1].notInvited], [1, '']);
});
test('Mac 새 채널: 초대하지 못한 사람과 넣지 못한 링크를 알림 줄 하나에 함께 보여요', () => {
  const src = read('src/App.jsx');
  const line = /^\s*notify\(\[notInvited.*$/m.exec(src)?.[0];
  assert.ok(line, '알림 자리');
  const say = (notInvited, linkFailed) => { const got = []; new Function('notify', 'tNow', 's', 'notInvited', 'linkFailed', line)((...a) => got.push(a), (k) => k, { room: { id: 9 } }, notInvited, linkFailed); return got[0]; };
  assert.deepEqual(say('다온: 까닭', ''), ['다온: 까닭', 9, 'error']);
  assert.deepEqual(say('다온: 까닭', 'failed'), ['다온: 까닭\nnav.app.linkFailed', 9, 'error']);
  assert.equal(say('', '')[0], '', '빈 글은 뜨지 않아요(notify 의 첫 줄)');
  assert.match(src, /const notify = useCallback\(\(text, [^\n]*\n\s*if \(!text\) return;/);
});

const TOKEN = 'T'.repeat(43);
const link = (id, own = {}) => ({ id, email: `p${id}@example.com`, role: '', createdAt: '2026-12-01T00:00:00.000Z', expiresAt: new Date(Date.now() + 86400000).toISOString(), revokedAt: null, acceptedAt: null, status: 'active', canReissue: true, ...own });
test('Mac 초대 링크: ⋯ 의 [공유…]가 초대한 말과 주소를 메인으로 넘기고, 메뉴를 열지 못하면 복사해요', async () => {
  serve((method, url, body) => (url.endsWith('/invite-links') ? (method === 'GET' ? { invites: [link(1), link(2, { canReissue: false })] } : { invite: link(7, { email: body.email }), token: TOKEN }) : undefined));
  const shared = []; const copied = [];
  let opens = true;
  const room = dom.view.room;
  dom.view.room = new Proxy(room, { get: (o, k) => (k === 'shareInvite' ? async (x) => { shared.push(x); return opens; } : k === 'copyText' ? async (x) => { copied.push(x); return true; } : o[k]) });
  await mount(h(ui.InviteLinkForm, { roomId: 5, active: true, owner: 'A', from: '가람', title: '배포 준비' }));
  await press('p2@example.com 링크 메뉴');
  assert.equal(button('p2@example.com 링크 공유'), undefined, '주소를 만들 수 없는 줄에는 없음');
  await press('p2@example.com 링크 메뉴');
  await press('p1@example.com 링크 메뉴');
  await press('p1@example.com 링크 공유');
  await wait(20);
  assert.deepEqual(shared, [{ url: makeInviteLink(TOKEN), line: '가람 님이 Oh! About ‘배포 준비’ 채널에 초대했어요.', x: 40, y: 50 }]);
  assert.deepEqual(copied, []);
  opens = false;
  await press('p1@example.com 링크 메뉴');
  await press('p1@example.com 링크 공유');
  await wait(20);
  assert.deepEqual(copied, [makeInviteLink(TOKEN)]);
});

test('메인: 우리 초대 주소일 때만 공유 메뉴를 열고, 자리는 화면 배율에 맞춰요', async () => {
  const { popupInviteShare } = await import('../electron/inviteShare.mjs');
  const made = [];
  class ShareMenu { constructor(item) { this.item = item; } popup(at) { made.push([this.item, at]); } }
  const window = {};
  const open = (own, zoom) => popupInviteShare({ ShareMenu, window, zoom }, { url: makeInviteLink(TOKEN), line: '초대했어요.', x: 10, y: 20, ...own });
  assert.equal(open({}, 1.5), true);
  assert.deepEqual(made, [[{ texts: [`초대했어요.\n${makeInviteLink(TOKEN)}`] }, { window, x: 15, y: 30 }]]);
  made.length = 0;
  for (const url of ['https://example.com/invite#' + TOKEN, `${makeInviteLink(TOKEN)}x`, `ohabout://invite/${TOKEN}`, 'file:///etc/passwd', '', null, {}]) assert.equal(open({ url }), false, String(url));
  assert.equal(popupInviteShare({ ShareMenu, window }, undefined), false);
  assert.deepEqual(made, []);
  open({ x: 'a', y: -1 });
  assert.deepEqual(made[0][1], { window }, '자리가 이상하면 마우스 자리에');
  // 자체 서버에 연결했으면 그 서버의 링크만 열어요
  made.length = 0;
  const server = 'https://chat.example.com';
  const share = (url) => popupInviteShare({ ShareMenu, window, server }, { url });
  assert.equal(share(`${server}/invite#${TOKEN}`), true);
  assert.deepEqual(made[0][0], { texts: [`${server}/invite#${TOKEN}`] });
  for (const url of [makeInviteLink(TOKEN), `http://chat.example.com/invite#${TOKEN}`, `https://CHAT.example.com/invite#${TOKEN}`]) assert.equal(share(url), false, url);
  assert.equal(made.length, 1);
  assert.match(read('electron/main.mjs'), /handle\('invite:share', \(e, link\) => popupInviteShare\(\{ ShareMenu, window: BrowserWindow\.fromWebContents\(e\.sender\), zoom: e\.sender\.getZoomFactor\(\), server: store\.get\('serverUrl'\) \}, link\), \{ sender: true \}\);/);
  assert.match(read('electron/preload.cjs'), /shareInvite: \(link\) => call\('invite:share', link\)/);
});
