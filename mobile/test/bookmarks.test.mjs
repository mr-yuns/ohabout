import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBookmarks } from '../src/bridge/bookmarks.js';
import { load, phone, quietRoom } from './support/screen.mjs';
import { onFakeTime } from '../../app/test/support/fakeTime.mjs';

function fixture({ messages = {}, rooms = [{ id: 1, title: '배포 준비', joined: true }], scope = 'https://s#7' } = {}) {
  const store = new Map();
  const calls = [];
  const state = { scope };
  const api = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path === '/api/rooms') return { rooms };
    if (path === '/api/rooms?archived=1') return { rooms: [] };
    if (path === '/api/me/bookmarks') throw Object.assign(new Error('옛 서버'), { status: 404 });
    const hit = /^\/api\/rooms\/(\d+)\/messages\/(\d+)$/.exec(path);
    if (hit) {
      const message = messages[`${hit[1]}:${hit[2]}`];
      if (message === 'fail') throw Object.assign(new Error('x'), { status: 500 });
      return { message };
    }
    throw new Error(`뜻밖의 요청 ${path}`);
  };
  const prefs = { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) };
  return { b: createBookmarks({ prefs, api, scope: () => state.scope }), store, calls, state };
}

test('북마크는 글 번호만 저장하고 본문은 저장하지 않아요', async () => {
  const { b, store } = fixture({ messages: { '1:5': { id: 5, body: '비밀 본문', threadId: null } } });
  await b.set(1, 5, true);
  assert.deepEqual(b.refs(), [{ roomId: 1, messageId: 5, threadId: null }]);
  assert.ok(![...store.values()].some((v) => v.includes('비밀 본문')));
  assert.equal(b.has(1, 5), true);
  await b.set(1, 5, false);
  assert.deepEqual(b.refs(), []);
});

test('지워졌거나 잠긴 글은 북마크할 수 없어요', async () => {
  const { b } = fixture({ messages: { '1:5': { id: 5, deleted: true }, '1:6': { id: 6, locked: 'pending' } } });
  await assert.rejects(b.set(1, 5, true), /북마크할 수 없어요/);
  await assert.rejects(b.set(1, 6, true), /북마크할 수 없어요/);
  assert.deepEqual(b.refs(), []);
});

test('북마크는 서버·계정마다 따로이고 새로 넣은 글이 맨 앞이에요', async () => {
  const { b, state } = fixture({ messages: { '1:5': { id: 5, body: 'a' }, '1:6': { id: 6, body: 'b', threadId: 5 } } });
  await b.set(1, 5, true);
  await b.set(1, 6, true);
  assert.deepEqual(b.refs().map((r) => r.messageId), [6, 5]);
  assert.equal(b.refs()[0].threadId, 5);
  state.scope = 'https://s#8';
  assert.deepEqual(b.refs(), []);
  state.scope = '';
  assert.deepEqual(b.refs(), [], '로그인 전 읽기는 예외 없이 빈 목록');
  assert.equal(b.has(1, 5), false);
  await assert.rejects(b.set(1, 5, true), /로그인한 뒤/);
});

test('목록은 본문·방 이름을 채우고 나간 방·못 읽는 글은 unavailable 로 보여요', async () => {
  // 저장소에 번호만 직접 넣어 목록 읽기만 시험
  const store = new Map([['bookmarks:https://s#7', JSON.stringify([{ roomId: 1, messageId: 5 }, { roomId: 1, messageId: 6 }, { roomId: 2, messageId: 9 }])]]);
  const list = await createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set: () => {} }, scope: () => 'https://s#7', api: async (method, path) => {
    if (path === '/api/rooms') return { rooms: [{ id: 1, title: '배포 준비', joined: true }, { id: 2, title: '떠난 방', joined: false }] };
    if (path === '/api/rooms?archived=1') return { rooms: [] };
    if (path === '/api/rooms/1/quote-originals?ids=5,6') return { messages: [{ id: 5, body: '확인했어요', authorName: '이동료', createdAt: '2026-12-06T01:00:00Z' }] };
    throw new Error(`뜻밖의 요청 ${path}`);
  } }).list();
  assert.equal(list[0].body, '확인했어요');
  assert.equal(list[0].roomTitle, '배포 준비');
  assert.equal(list[0].authorName, '이동료');
  assert.equal(list[1].unavailable, true);
  assert.equal(list[2].unavailable, true);
  assert.equal(list[2].roomTitle, '떠난 방');
});

test('서비스 봇 글은 봇 이름으로, 사람 글은 표지가 있어도 사람 이름으로(S5P-49)', async (t) => {
  const store = new Map([['bookmarks:https://s#7', JSON.stringify([5, 6, 7, 8, 9].map((messageId) => ({ roomId: 1, messageId })))]]);
  const bot = { authorName: '이동료', createdAt: '2026-12-06T01:00:00Z', body: '배포했어요', meta: { svcBot: { id: 3, name: '배포  알리미' } } };
  const messages = [{ ...bot, id: 5, authorIsAi: true }, { ...bot, id: 6, authorIsAi: false }, { id: 7, authorName: '이동료', body: '네' }, { id: 8, authorName: '이동료', body: '네', authorIsAi: true, authorBotAlias: '동료봇' }, { id: 9, authorName: '이동료', body: '네', authorIsAi: true }];
  const list = await createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set: () => {} }, scope: () => 'https://s#7', api: async (method, path) => {
    if (path.startsWith('/api/rooms/1/quote-originals')) return { messages };
    return { rooms: path === '/api/rooms' ? [{ id: 1, title: '배포 준비', joined: true }] : [] };
  } }).list();
  assert.deepEqual(list.map((x) => [x.messageId, x.svcName, x.authorName]), [[5, '배포 알리미', '이동료'], [6, undefined, '이동료'], [7, undefined, '이동료'], [8, undefined, '이동료'], [9, undefined, '이동료']]);
  // 그린 목록의 이름: 사람의 봇 글도 주인 이름이 아니라 별칭이나 "○○님의 봇"(정함 187)
  const { BookmarkList } = await load('ui/Notices.jsx');
  const s = await phone(t);
  await s.open(BookmarkList, { c: { room: { ...quietRoom(), bookmarks: { refs: () => list, list: async () => list } }, rooms: [], back() {}, toast() {}, openRoom() {} } }); await s.settle();
  assert.deepEqual(s.all('.bookmark-head').map((x) => x.textContent.split(' · ')[1]), ['배포 알리미', '이동료', '이동료', '동료봇', '이동료님의 봇']);
});

test('서버 오류·끊김으로 못 받은 글은 지워진 글이 아니라 failed 로 갈라요(PA2-01)', async () => {
  const store = new Map([['bookmarks:s', JSON.stringify([{ roomId: 1, messageId: 5 }, { roomId: 2, messageId: 6 }, { roomId: 3, messageId: 7 }])]]);
  const answers = { 1: { status: 500 }, 2: { status: 0, code: 'offline' }, 3: { status: 404, code: 'no_room' } };
  const list = await createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set: () => {} }, scope: () => 's', api: async (method, path) => {
    if (path === '/api/rooms') return { rooms: [1, 2, 3].map((id) => ({ id, title: '배포 준비', joined: true })) };
    if (path === '/api/rooms?archived=1') return { rooms: [] };
    throw Object.assign(new Error('x'), answers[Number(path.split('/')[3])]);
  } }).list();
  assert.deepEqual(list.map((x) => [!!x.failed, !!x.unavailable]), [[true, false], [true, false], [false, true]]);
  assert.equal(list[0].roomTitle, '배포 준비');
  const src = readFileSync(new URL('../src/ui/Notices.jsx', import.meta.url), 'utf8');
  assert.match(src, /problem \|\| shown\.some\(\(x\) => x\.failed\) \? \(shown\.length \? <FailRow above later onRetry=\{load\} \/> : <LoadFail className="whole" onRetry=\{load\} \/>\) : null/, '하나라도 못 받으면 스스로 다시 읽고, 그래도 안 되면 목록 위 한 줄');
  assert.match(src, /disabled=\{item\.unavailable\}/, '못 받은 글은 눌러 채널에서 열 수 있음');
  const when = /\[item\.authorName && authorLabelOf\(item, \{ botAlias: item\.authorBotAlias \}, t\), shortWhen\(item\.createdAt\)\]\.filter\(Boolean\)/;
  assert.match(src, when, '지난 글은 시각만이 아니라 날짜로(S5P-34)');
  assert.match(readFileSync(new URL('../../app/src/dialogs/BookmarksDialog.jsx', import.meta.url), 'utf8'), when, 'Mac 과 같은 규칙');
});

test('깨진 저장값은 빈 목록으로 읽어요', async () => {
  const store = new Map([['bookmarks:s', '{깨짐']]);
  const b = createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) }, scope: () => 's', api: async () => ({}) });
  assert.deepEqual(b.refs(), []);
  assert.deepEqual(await b.set(1, 1, false), []);
  assert.equal(b.onlyHere(), false);
});

test('끊긴 동안에도 넣고 뺄 수 있고, 이어지면 서버로 맞춤. 서버가 모르는 것이 있을 때만 로그아웃하면 사라진다고 봄', async () => {
  const store = new Map(), sent = [], changes = [];
  let online = false, listed = [];
  const b = createBookmarks({
    prefs: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) }, scope: () => 's', online: () => online, onChange: () => changes.push(1),
    api: async (method, path, body) => {
      if (!online) throw Object.assign(new Error('끊김'), { status: 0, code: 'offline' });
      if (path !== '/api/me/bookmarks') throw new Error(`뜻밖의 요청 ${path}`);
      if (method === 'GET') return { items: listed };
      sent.push(...body.items);
      return { items: body.items.map((x) => ({ roomId: x.roomId, messageId: x.messageId, on: x.on, at: 500 })) };
    },
  });
  await b.set(1, 5, true, 3);
  assert.deepEqual([b.refs(), b.has(1, 5), b.onlyHere()], [[{ roomId: 1, messageId: 5, threadId: 3 }], true, true]);
  online = true; listed = [[1, 9, 400]];
  await b.connected();
  assert.deepEqual([sent.map((x) => [x.messageId, x.on]), b.refs().map((r) => r.messageId), b.onlyHere(), changes.length], [[[5, true]], [5, 9], false, 2]);
  b.heard([{ roomId: 1, messageId: 5, on: false, at: 900 }]);
  assert.deepEqual([b.has(1, 5), b.refs().map((r) => r.messageId), changes.length], [false, [9], 3]);
  online = false;
  await b.set(1, 9, false);
  assert.deepEqual([b.refs(), b.onlyHere()], [[], false], '아직 올리지 못한 해제만 남았으면 잃을 북마크가 없음');
});

test('느린 인터넷에서 넣고 바로 뺀 뒤 답을 잃어도, 다시 이어지면 되살아나지 않음(누른 때를 서버 시계로 보냄)', async () => {
  const store = new Map(), posts = [], held = [];
  let online = true, row = null, slow = false;
  const offline = () => Object.assign(new Error('끊김'), { status: 0, code: 'offline' });
  const until = async (ok) => { while (!ok()) await new Promise((r) => { setTimeout(r, 1); }); };
  const b = createBookmarks({
    prefs: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) }, scope: () => 's', online: () => online, waits: [1],
    api: async (method, path, body) => {
      if (!online) throw offline();
      if (path.startsWith('/api/rooms/')) return { message: {} };
      if (method === 'GET') return { items: row?.on ? [[1, 5, row.at]] : [], now: new Date().toISOString() };
      if (slow) await new Promise((r) => { held.push(r); });
      const [x] = body.items, at = Date.parse(x.chosenAt); posts.push(x);
      if (!row || at > row.at || x.base === row.at) row = { on: x.on, at: Math.max(at, (row?.at || 0) + 1) };
      if (!online) throw offline(); // 닿았지만 답을 잃음
      return { items: [{ roomId: 1, messageId: 5, ...row }] };
    },
  });
  await b.connected(); slow = true;
  await b.set(1, 5, true); await until(() => held.length); await new Promise((r) => { setTimeout(r, 20); });
  await b.set(1, 5, false); online = false; held[0]();
  await until(() => row?.on);
  online = true; slow = false;
  await b.connected();
  assert.deepEqual([b.refs(), row.on, posts.every((x) => Math.abs(Date.parse(x.chosenAt) - Date.now()) < 5000)], [[], false, true]);
});

test('넣은 때는 글을 확인한 때가 아니라 누른 때예요', () => onFakeTime(async () => {
  const store = new Map(), at = Date.now();
  const b = createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) }, scope: () => 's', waits: [1e6],
    api: async (method, path) => { if (path.startsWith('/api/me/')) throw Object.assign(new Error('끊김'), { status: 0, code: 'offline' }); await new Promise((r) => { setTimeout(r, 3000); }); return { message: {} }; } });
  await b.set(1, 5, true);
  assert.deepEqual([JSON.parse(store.get('bookmarks:s')).map((r) => [r.messageId, r.up - at]), Date.now() - at >= 3000], [[[5, 0]], true]);
}));

test('연결된 것으로 보여도 요청이 끊기면 그대로 넣고, 서버가 안 된다고 한 글은 넣지 않아요', async () => {
  const errors = { 5: { status: 0, code: 'offline' }, 6: { status: 404, code: 'no_message' } }, store = new Map();
  const b = createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) }, scope: () => 's', waits: [1e6],
    api: async (method, path) => { throw Object.assign(new Error('x'), path.startsWith('/api/me/') ? { status: 503 } : errors[path.split('/').pop()]); } });
  await b.set(1, 5, true);
  await assert.rejects(b.set(1, 6, true));
  assert.deepEqual(b.refs().map((r) => r.messageId), [5]);
});

test('저장소가 가득 차 적지 못해도 누른 표시는 그대로이고, 이어지면 스스로 올림. 올리지도 못한 것만 글마다 한 번 알림', async () => {
  const old = JSON.stringify([{ roomId: 1, messageId: 1, threadId: null, at: 100 }]), store = new Map([['bookmarks:s', old]]), posts = [], seen = [];
  let full = true, online = false, down = false;
  const settle = () => new Promise((r) => { setTimeout(r, 5); }), ids = (b) => b.refs().map((r) => r.messageId);
  const b = createBookmarks({ scope: () => 's', online: () => online, waits: [1e6], onLost: () => seen.push('알림'),
    prefs: { get: (k) => store.get(k) ?? null, set: (k, v) => { if (!full) store.set(k, v); } }, // platform.js 처럼 못 적어도 던지지 않음
    api: async (method, path, body) => {
      if (path.startsWith('/api/rooms/')) return { message: {} };
      if (method === 'GET') return { items: [[1, 1, 100]] };
      if (down) throw Object.assign(new Error('x'), { status: 503 });
      posts.push(...body.items.map((x) => [x.messageId, x.on]));
      return { items: body.items.map((x) => ({ roomId: x.roomId, messageId: x.messageId, on: x.on, at: 500 })) };
    } });
  await b.set(1, 5, true); seen.push('추가했어요'); await settle();
  assert.deepEqual([ids(b), b.has(1, 5), b.onlyHere(), seen], [[5, 1], true, true, ['추가했어요', '알림']], '알림이 누른 화면의 글에 덮이지 않게 뒤에');
  await b.set(1, 5, false); await b.set(1, 5, true); await settle();
  assert.equal(seen.length, 2, '같은 글로 또 알리지 않음');
  online = true; await b.connected(); await settle();
  assert.deepEqual([posts, ids(b), b.onlyHere(), store.get('bookmarks:s')], [[[5, true]], [5, 1], false, old]);
  await b.set(1, 6, true); await settle();
  assert.deepEqual([posts.length, ids(b), seen.length], [2, [6, 5, 1], 2], '올라갔으면 적지 못해도 알리지 않음');
  down = true; await b.set(1, 7, true); await settle();
  assert.deepEqual([ids(b), seen.length], [[7, 6, 5, 1], 3]);
  full = false; await b.set(1, 8, true); await settle();
  assert.deepEqual([JSON.parse(store.get('bookmarks:s')).map((r) => r.messageId), ids(b), seen.length], [[8, 7, 6, 5, 1], [8, 7, 6, 5, 1], 3], '자리가 나면 함께 적힘');
  full = true; await b.set(1, 7, false); await settle();
  assert.deepEqual([ids(b), seen.length], [[8, 6, 5, 1], 4], '적혔다가 다시 가득 차면 새로 셈');
  store.set('bookmarks:s', JSON.stringify([{ roomId: 1, messageId: 9, threadId: null }]));
  assert.deepEqual(ids(b), [9], '그 뒤에 저장소에 돌려놓은 것(session.js #backPrefs)이 있으면 그것');
});

test('500개가 넘어도 오래된 북마크를 버리지 않고, 화면이 글마다 물어도 저장값을 한 번만 읽어요', async () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({ roomId: 1, messageId: 1200 - i, threadId: null }));
  const store = new Map([['bookmarks:s', JSON.stringify(rows)]]);
  const b = createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) }, scope: () => 's', online: () => false, api: async () => ({}) });
  await b.set(1, 5000, true);
  assert.deepEqual([b.refs().length, b.refs().at(-1).messageId], [1201, 1]);
  const first = b.refs();
  for (let i = 0; i < 1000; i++) b.has(1, i);
  assert.equal(b.refs(), first);
});

test('폰 세션과 화면: 이어지면 맞추고, 다른 기기에서 바뀌면 열려 있는 목록이 다시 받고, 메뉴에서 해제하면 [되돌리기]', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8'), session = read('../src/bridge/session.js');
  assert.match(session, /if \(raw\.type === 'bookmarks\.changed'\) \{ this\.bookmarks\.heard\(raw\.items\); return; \}/);
  assert.match(session, /if \(raw\.type === 'hello' && this\.user\) void this\.bookmarks\.connected\(\);/);
  assert.match(session, /onChange: \(\) => this\.emit\('bookmarks'\)/);
  assert.match(read('../src/ui/MobileApp.jsx'), /const onNotice = \(text, tone = 'info'\) => toast\(text, tone\);/);
  assert.match(read('../src/ui/Notices.jsx'), /room\.on\('bookmarks', changed\);\n    return \(\) => room\.off\('bookmarks', changed\);/);
  assert.match(read('../src/ui/RoomScreen.jsx'), /else toast\(t\('chat\.bookmarks\.removed'\), '', 5000, \{ label: t\('chat\.msg\.sendUndo'\)/);
});
