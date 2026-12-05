import test from 'node:test';
import assert from 'node:assert/strict';
import { createBookmarks } from '../src/bridge/bookmarks.js';

function fixture({ messages = {}, rooms = [{ id: 1, title: '배포 준비', joined: true }], scope = 'https://s#7' } = {}) {
  const store = new Map();
  const calls = [];
  const state = { scope };
  const api = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path === '/api/rooms') return { rooms };
    if (path === '/api/rooms?archived=1') return { rooms: [] };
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
    if (path === '/api/rooms/1/messages/5') return { message: { id: 5, body: '확인했어요', authorName: '이동료', createdAt: '2026-12-06T01:00:00Z' } };
    throw Object.assign(new Error('x'), { status: 500 });
  } }).list();
  assert.equal(list[0].body, '확인했어요');
  assert.equal(list[0].roomTitle, '배포 준비');
  assert.equal(list[0].authorName, '이동료');
  assert.equal(list[1].unavailable, true);
  assert.equal(list[2].unavailable, true);
  assert.equal(list[2].roomTitle, '떠난 방');
});

test('깨진 저장값은 빈 목록으로 읽어요', () => {
  const store = new Map([['bookmarks:s', '{깨짐']]);
  const b = createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) }, scope: () => 's', api: async () => ({}) });
  assert.deepEqual(b.refs(), []);
  b.drop(1, 1);
  b.clear();
  assert.equal(store.get('bookmarks:s'), '[]');
});
