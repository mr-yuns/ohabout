// 초대 링크를 iOS 공유 창으로(2026-12-26 소유자 결정 25번)와 여러 명 초대의 일부 실패. 초대 시트를 작은 문서 흉내 위에 띄워 눌러 봐요.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { miniDom } from '../../app/test/support/miniDom.mjs';
import { inviteTokenFromUrl, makeInviteLink } from '../../app/core/inviteLinks.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { shareText, canShareText } = await server.ssrLoadModule('/src/bridge/shareFile.js');

const TOKEN = 'T'.repeat(43);
const LINE = '가람 님이 Oh! About ‘배포 준비’ 채널에 초대했어요.';
const env = (share) => ({ native: true, available: () => true, share: { share } });

const dom = miniDom();
dom.doc.contains = (el) => !!el;
const make = dom.doc.createElement;
dom.doc.createElement = (tag) => Object.assign(make(tag), { value: '', setSelectionRange() {}, scrollIntoView() {}, scrollTo() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 20, bottom: 30, width: 20, height: 30 }), getAnimations: () => [], animate: () => ({ cancel() {}, finished: Promise.resolve() }) });
const nothing = class { observe() {} disconnect() {} unobserve() {} };
const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.assign(dom.view, { setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, dispatchEvent() {}, localStorage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), innerWidth: 390, innerHeight: 844, location: { href: 'http://localhost/' } });
dom.view.window = dom.view;
for (const [k, v] of Object.entries({
  window: dom.view, document: dom.doc, localStorage, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.view.requestAnimationFrame, cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '', transform: 'none', opacity: '1' }), ResizeObserver: nothing, MutationObserver: nothing, IntersectionObserver: nothing, HTMLElement: class {}, Element: class {}, Node: class {},
})) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { default: React, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { default: RoomInvite } = await server.ssrLoadModule('/src/ui/RoomInvite.jsx');
const { Capacitor } = await server.ssrLoadModule('@capacitor/core');

test('공유 창: 닫기만 한 것은 오류가 아니고, 열지 못했으면 false. 까닭은 돌려주거나 기록하지 않아요', async (t) => {
  const seen = [];
  for (const name of ['log', 'warn', 'error', 'info', 'debug']) t.mock.method(console, name, (...a) => seen.push(a));
  const gave = [];
  assert.equal(await shareText({ title: '제목', text: '글' }, env(async (o) => { gave.push(o); return {}; })), true);
  assert.deepEqual(gave, [{ title: '제목', text: '글' }]);
  assert.equal(await shareText({ text: '글' }, env(async () => { throw new Error('Share canceled'); })), true);
  assert.equal(await shareText({ text: '글' }, env(async () => { throw new Error(`Error sharing item ${makeInviteLink(TOKEN)}`); })), false);
  assert.deepEqual(seen, []);
  assert.equal(canShareText({ native: false, available: () => true }), false, '웹 화면');
  assert.equal(canShareText({ native: true, available: () => false }), false, '플러그인이 없는 앱');
  assert.equal(canShareText(env()), true);
});

const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const buttons = () => [...dom.doc.body.querySelectorAll('button')];
const button = (label) => buttons().find((b) => b.textContent === label || b.attrs['aria-label'] === label);
const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (label) => { const b = button(label); assert.ok(b, label); await act(async () => { props(b).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: b, target: b }); }); await wait(20); };
const shown = [];
afterEach(async () => { for (const end of shown.splice(0)) await end(); });
async function open(own = {}) {
  const posts = []; const toasts = []; const did = [];
  const room = { serverUrl: 'https://a.example', user: { id: 1, name: '가람' }, on() {}, off() {}, api: async (method, url, body) => {
    if (method !== 'GET') posts.push([method, url, body]);
    const given = await own.answer?.(method, url, body);
    if (given !== undefined) return given;
    if (url.endsWith('/invite-links')) return method === 'GET' ? { invites: [] } : { invite: { id: posts.length, email: body.email, role: '', expiresAt: new Date(Date.now() + 86400000).toISOString(), revokedAt: null, acceptedAt: null, status: 'active', canReissue: true }, token: TOKEN };
    return { users: [[2, '나래'], [3, '다온'], [4, '라미']].map(([id, name]) => ({ id, name, email: `p${id}@example.com` })), members: [] };
  } };
  const root = createRoot(dom.container());
  shown.push(() => act(async () => root.unmount()));
  await act(async () => root.render(React.createElement(RoomInvite, { room, roomId: 5, info: { spaceId: 1, title: '배포 준비', historyVisible: true }, members: [{ userId: 1 }], user: { id: 1 }, open: true, onClose: () => did.push('닫음'), onDone: () => did.push('다시 읽음'), toast: (text) => toasts.push(text) })));
  await wait(20);
  return { posts, toasts, did };
}
// 폰 앱인 것처럼. 화면 없는 시험에서 @capacitor/share 는 navigator.share 를 불러요
const asPhone = (t, share) => {
  const was = [Capacitor.isNativePlatform, Capacitor.getPlatform, Capacitor.isPluginAvailable];
  Object.assign(Capacitor, { isNativePlatform: () => true, getPlatform: () => 'ios', isPluginAvailable: () => true });
  Object.defineProperty(navigator, 'share', { value: ({ title, text }) => share({ title, text }), configurable: true });
  t.after(() => Object.assign(Capacitor, { isNativePlatform: was[0], getPlatform: was[1], isPluginAvailable: was[2] }));
  t.after(() => { delete navigator.share; });
};
const makeLink = async (email) => {
  await press('초대 링크');
  const field = [...dom.doc.body.querySelectorAll('input')].find((x) => (x.type || x.attrs.type) === 'email');
  await act(async () => props(field).onChange({ target: { value: email } }));
  await press('초대 링크 만들기');
};

test('링크를 만들면 공유 창이 바로 열리고, 닫아도 오류 없이 목록에 남아 다시 공유할 수 있어요(줄의 단추는 공유와 사용 중지 둘)', async (t) => {
  const gave = []; const copied = [];
  let end;
  asPhone(t, (o) => { gave.push(o); return new Promise((_ok, no) => { end = () => no(new Error('Share canceled')); }); });
  dom.view.room = { copyText: async (x) => { copied.push(x); return true; } };
  const { posts, toasts } = await open();
  await makeLink('a@example.com');
  const url = `https://a.example/invite#${TOKEN}`; // 연결된 서버(room.serverUrl)의 초대 페이지
  const sent = { title: LINE, text: `${LINE}\n${url}` };
  assert.deepEqual(gave, [sent]);
  assert.equal(inviteTokenFromUrl(gave[0].text.split('\n')[1], 'https://a.example'), TOKEN);
  await press('a@example.com 링크 공유');
  assert.equal(gave.length, 1, '공유 창이 떠 있는 동안에는 또 열지 않음');
  await act(async () => end());
  await wait(450);
  await press('a@example.com 링크 공유');
  assert.deepEqual(gave, [sent, sent]);
  await act(async () => end());
  assert.equal(posts.length, 1, '이 앱에 있는 링크는 새로 만들지 않음');
  assert.deepEqual([toasts, copied], [[], []]);
  assert.deepEqual([...dom.doc.body.querySelectorAll('.invite-link')].map((li) => li.querySelectorAll('button').map((b) => b.attrs['aria-label'])), [['a@example.com 링크 공유', 'a@example.com 링크 사용 중지']]);
});

test('공유할 수 없는 곳(웹 화면)이나 공유 창을 열지 못했을 때는 지금처럼 링크를 복사해요', async (t) => {
  const copied = [];
  dom.view.room = { copyText: async (x) => { copied.push(x); return true; } };
  const web = await open();
  await makeLink('b@example.com');
  assert.deepEqual([copied, web.toasts], [[`https://a.example/invite#${TOKEN}`], ['초대 링크를 복사했어요.']]);
  assert.ok(button('b@example.com 링크 복사'));
  await shown.splice(0)[0]();
  asPhone(t, async () => { throw new Error('Error sharing item'); });
  const phone = await open();
  await makeLink('c@example.com');
  assert.deepEqual([copied.length, phone.toasts], [2, ['초대 링크를 복사했어요.']]);
});

test('여러 명 초대: 한 사람이 안 돼도 나머지를 이어 초대하고, 안 된 사람만 고른 채 남아요', async () => {
  const { posts, toasts, did } = await open({ answer: (method, url, body) => { if (method === 'POST' && body.userId === 3) throw Object.assign(new Error('같은 워크스페이스 구성원만 초대할 수 있어요.'), { status: 400 }); return undefined; } });
  for (const name of ['나래', '다온', '라미']) await act(async () => props(buttons().find((b) => b.attrs.role === 'checkbox' && b.attrs['aria-label'].startsWith(name))).onClick({}));
  await press('3명 초대');
  await wait(450);
  assert.deepEqual(posts.map(([, , b]) => b.userId), [2, 3, 4]);
  assert.deepEqual(did, ['다시 읽음']);
  assert.equal(dom.doc.body.querySelectorAll('.invite-picked')[0].textContent, '다온');
  assert.match(toasts[0], /같은 워크스페이스 구성원만/);
  assert.equal(buttons().some((b) => b.attrs.role === 'checkbox' && b.attrs['aria-label'].startsWith('나래')), false, '초대한 사람은 목록에서 빠짐');
});

test('초대가 끝나면 누구를, 몇 명을 초대했는지 한 줄로 알려요', async () => {
  const pick = (name) => act(async () => props(buttons().find((b) => b.attrs.role === 'checkbox' && b.attrs['aria-label'].startsWith(name))).onClick({}));
  const one = await open();
  await pick('나래'); await press('1명 초대'); await wait(450);
  assert.deepEqual(one.toasts, ['나래 님을 초대했어요.']);
  await shown.splice(0)[0]();
  const two = await open();
  await pick('나래'); await pick('다온'); await press('2명 초대'); await wait(450);
  assert.deepEqual(two.toasts, ['2명을 초대했어요.']);
});

test('여러 명 초대: 보내는 동안에는 고른 사람이 바뀌지 않아요', async () => {
  let go;
  const { posts } = await open({ answer: (method, url, body) => (method === 'POST' && body.userId === 2 ? new Promise((r) => { go = () => r({}); }) : method === 'POST' ? Promise.reject(Object.assign(new Error('안 돼요'), { status: 400 })) : undefined) });
  const tap = (name) => act(async () => props(buttons().find((b) => b.attrs.role === 'checkbox' && b.attrs['aria-label'].startsWith(name))).onClick({}));
  const names = () => dom.doc.body.querySelectorAll('.invite-picked')[0].textContent;
  await tap('나래'); await tap('다온');
  await press('2명 초대');
  await tap('라미');
  assert.equal(names(), '나래, 다온');
  await act(async () => go());
  await wait(450);
  assert.equal(names(), '다온');
  await tap('라미');
  assert.equal(names(), '다온, 라미', '끝나면 다시 고를 수 있음');
  assert.deepEqual(posts.map(([, , b]) => b.userId), [2, 3]);
});
