// [스레드] 목록의 자료(Mac·폰이 함께 씀, src/lib/myThreads.js): 이어 받기, 옛 서버, 새로 읽어 합치기, 보던 차례 지키기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { addThreads, firstThreads, holdOrder, joinThreads, loadThreadPage, orderOf, refreshLimit, reloadThreads, restAfter, threadFrom, threadsChange } from '../src/lib/myThreads.js';

const row = (threadId, lastId, more = {}) => ({ roomId: 1, threadId, lastId, unread: 0, ...more });
const ids = (list) => list.map((x) => x.threadId);

test('한 쪽: 새 주소에 커서로 묻고, 지운 원글은 글 없이, 빈 쪽이면 이어 물어요', async () => {
  const asked = [];
  const pages = [{ threads: [], next: 500 }, { threads: [row(5, 90, { root: { id: 5, body: '배포', thread: { count: 3 } } }), row(4, 80, { root: { id: 4, body: '', deleted: true, thread: { count: 1 } } })], next: 80 }];
  const api = async (method, path) => { asked.push(`${method} ${path}`); return pages.shift(); };
  const page = await loadThreadPage(api, { before: 900 });
  assert.deepEqual(asked, ['GET /api/my-threads?limit=30&before=900', 'GET /api/my-threads?limit=30&before=500']);
  assert.deepEqual([page.next, page.all, ids(page.items)], [80, true, [5, 4]]);
  assert.deepEqual(page.items.map((x) => [x.count, x.gone, !!x.root]), [[3, false, true], [1, true, false]]);
  // 끝까지 빈 쪽이면 거기서 멈추고, 계속 비어도 끝없이 묻지 않아요
  assert.deepEqual(await loadThreadPage(async () => ({ threads: [], next: null })), { items: [], next: null, all: true });
  let n = 0;
  assert.equal((await loadThreadPage(async () => ({ threads: [], next: 1000 - ++n }))).items.length, 0);
  assert.equal(n, 5);
});

test('옛 서버(404): 새 답글이 있는 스레드만 지금처럼, 다른 실패는 그대로 알려요', async () => {
  const asked = [];
  const api = async (method, path) => {
    asked.push(path);
    if (path.startsWith('/api/my-threads?')) throw Object.assign(new Error('없음'), { status: 404, code: 'not_found' });
    return { threads: [row(5, 9, { unread: 2, root: { id: 5, kind: 'chat', body: '배포' } })] };
  };
  const page = await loadThreadPage(api);
  assert.deepEqual([page.all, page.next, ids(page.items)], [false, null, [5]]);
  await loadThreadPage(api, { old: true });
  assert.deepEqual(asked, ['/api/my-threads?limit=30', '/api/my-threads/unread', '/api/my-threads/unread'], '옛 서버인 것을 알면 새 주소를 다시 묻지 않음');
  await assert.rejects(loadThreadPage(async () => { throw Object.assign(new Error('offline'), { status: 0 }); }), /offline/);
});

test('새로 읽기: 첫 쪽은 새것으로, 더 지난 줄은 그대로 이어지고, 빠지거나 겹치지 않아요', () => {
  const cur = { items: [row(1, 100), row(2, 90), row(3, 80), row(4, 70)], next: 70, all: true };
  // 4번에 새 답글: 맨 위로 가고 아래 줄은 빠짐
  const moved = joinThreads(cur, { items: [row(4, 110), row(1, 100)], next: 100, all: true });
  assert.deepEqual([ids(moved.items), moved.next], [[4, 1, 2, 3], 70]);
  // 첫 쪽 범위에서 사라진 줄(숨겨지거나 나간 채널)은 빠져요
  assert.deepEqual(ids(joinThreads(cur, { items: [row(1, 100), row(3, 80)], next: 80, all: true }).items), [1, 3, 4]);
  // 첫 쪽이 받아 둔 것보다 깊으면 그쪽 커서
  assert.equal(joinThreads(cur, { items: [row(1, 100), row(2, 90), row(3, 80), row(4, 70), row(5, 60)], next: 60, all: true }).next, 60);
  // 다 받아 둔 목록은 끝(null)이 그대로, 다 온 첫 쪽이면 그것뿐
  assert.equal(joinThreads({ ...cur, next: null }, { items: [row(1, 100)], next: 100, all: true }).next, null);
  assert.deepEqual(ids(joinThreads(cur, { items: [row(9, 5)], next: null, all: true }).items), [9]);
  // 그사이 한 쪽보다 많이 바뀜: 사이에 빈 곳이 생기지 않게 처음부터
  const far = { items: [row(8, 300), row(9, 290)], next: 290, all: true };
  assert.equal(joinThreads(cur, far), far);
  assert.deepEqual([refreshLimit(0), refreshLimit(45), refreshLimit(900)], [30, 45, 100]);
});

test('이어 받기: 그사이 자리가 바뀐 스레드는 두 번 나오지 않아요', () => {
  const out = addThreads({ items: [row(1, 100), row(2, 90)], next: 90, all: true }, { items: [row(2, 85), row(3, 80)], next: null });
  assert.deepEqual([ids(out.items), out.next, out.all], [[1, 2, 3], null, true]);
});

test('보던 차례: 아래를 보는 동안에는 새 답글이 와도 줄이 움직이지 않고, 맨 위로 오면 지금 차례', () => {
  const first = [row(1, 100), row(2, 90), row(3, 80)];
  let was = orderOf(first);
  const later = [row(3, 120, { unread: 1 }), row(9, 110), row(1, 100), row(2, 90)];
  const held = holdOrder(was, later, true);
  assert.deepEqual(ids(held), [1, 2, 3], '새로 낀 스레드(9)는 맨 위로 돌아왔을 때');
  assert.equal(held[2].unread, 1, '제자리에서 굵어짐');
  was = orderOf(held, was, true);
  assert.deepEqual(ids(holdOrder(was, [...later, row(4, 70)], true)), [1, 2, 3, 4], '이어 받은 줄은 끝에');
  assert.deepEqual(ids(holdOrder(was, later.filter((x) => x.threadId !== 1), true)), [2, 3], '없어진 줄은 빠짐');
  assert.deepEqual(ids(holdOrder(was, later, false)), [3, 9, 1, 2]);
  assert.deepEqual(ids(holdOrder(null, later, true)), [3, 9, 1, 2]);
});

test('처음부터 다시 받기: 보이던 만큼 통째로 새로 받아, 나간 채널의 줄이 남거나 마지막 답글을 지운 스레드가 사라지지 않아요', async () => {
  const pageOf = (srv) => async (method, path) => {
    const q = new URL(path, 'http://x').searchParams; const before = Number(q.get('before')) || Infinity; const limit = Number(q.get('limit'));
    const all = [...srv].sort((a, b) => b.lastId - a.lastId).filter((x) => x.lastId < before);
    return { threads: all.slice(0, limit), next: all.length > limit ? all[limit - 1].lastId : null };
  };
  const srv = Array.from({ length: 400 }, (_, i) => row(i + 1, 10000 - i * 10, { roomId: i % 2 ? 2 : 1 }));
  const left = await reloadThreads(pageOf(srv.filter((x) => x.roomId !== 2)), { count: 400 });
  assert.deepEqual([left.items.length, left.items.some((x) => x.roomId === 2), left.next], [200, false, null]);
  const moved = await reloadThreads(pageOf(srv.map((x) => (x.threadId === 1 ? { ...x, lastId: 8501 } : x))), { count: 400 });
  assert.deepEqual([moved.items.length, moved.items.findIndex((x) => x.threadId === 1), moved.next], [400, 149, null]);
  const part = await reloadThreads(pageOf(srv), { count: 150 });
  assert.deepEqual([part.items.length, part.next], [200, 8010], '보이던 만큼을 채우고, 나머지는 이어 받을 자리로');
  assert.equal((await reloadThreads(pageOf(srv), {})).items.length, 30);
});

test('버릴 답이면 이어 묻지 않고, 다시 받는 사이 더 받아 둔 줄까지 받으며, 빈 쪽이 이어져도 끝없이 묻지 않아요', async () => {
  let n = 0; let live = true;
  const deep = async (method, path) => { n += 1; if (n === 3) live = false; const before = Number(new URL(path, 'http://x').searchParams.get('before')) || 100000; return { threads: Array.from({ length: 100 }, (_, i) => row(before - i, before - 1 - i)), next: before - 100 }; };
  await reloadThreads(deep, { count: 1000, live: () => live });
  assert.equal(n, 3);
  n = 10; live = true;
  assert.equal((await reloadThreads(deep, { count: () => (n < 11 ? 100 : 400) })).items.length, 400, '받는 사이 목록이 길어짐');
  n = 0; live = true;
  assert.deepEqual((await loadThreadPage(async () => { n += 1; live = false; return { threads: [], next: 9 }; }, { live: () => live })).items, []);
  assert.equal(n, 1);
  n = 0;
  const empty = async () => ({ threads: [], next: 100000 - ++n });
  assert.equal((await reloadThreads(empty, { count: 500 })).items.length, 0);
  assert.ok(n <= 100, `${n}번`);
});

test('새로 읽은 첫 쪽이 시간이 다 되어 짧게 끊기면, 보이던 줄을 지우지 않게 그 줄에 닿을 때까지 이어 받아요', async () => {
  const cur = { items: [row(1, 100), row(2, 90)], next: 90, all: true };
  const pages = [{ threads: [], next: 900 }, { threads: [row(7, 850)], next: 800 }, { threads: [], next: 300 }, { threads: [row(1, 100)], next: 95 }];
  let n = 0;
  const api = async () => pages[n++];
  const got = await firstThreads(api, { cur });
  assert.equal(n, 4);
  assert.deepEqual(ids(joinThreads(cur, got).items), [7, 1, 2]);
  n = 0;
  await firstThreads(async () => { n += 1; return { threads: Array.from({ length: 30 }, (_, i) => row(500 + i, 999 - i)), next: 970 }; }, { cur });
  assert.equal(n, 1, '꽉 찬 쪽이면 그것만');
  n = 0;
  await firstThreads(async () => ({ threads: [], next: 100000 - ++n }), { cur });
  assert.ok(n <= 100, `${n}번`);
  assert.deepEqual([restAfter(1), restAfter(10), restAfter(0)], [1500, 3000, 1500], '많이 물었으면 더 쉼');
});

test('서버 알림: 나감·내보냄·차단·지움은 처음부터, 새 답글은 첫 쪽만, 상관없는 것은 그대로', () => {
  const ev = (event, data = {}, roomId = 7) => ({ type: 'event', event, roomId, data });
  const rows = [row(1, 9, { roomId: 7, root: { authorId: 3 } }), row(2, 8, { roomId: 8, root: { authorId: 4 } }), row(3, 7, { roomId: 8, root: { authorId: 4, concealed: true } })];
  const gone = (m) => rows.filter(threadsChange(m, 1).gone).map((x) => x.threadId);
  for (const m of [{ type: 'room.cleared', roomId: 7 }, { type: 'room.accessLost', roomId: 7 }, ev('room.deleted'), { type: 'rooms.changed', removed: 7, deleted: true }, ev('member.changed', { left: 1, removed: true })]) {
    assert.equal(threadsChange(m, 1).again, true, JSON.stringify(m));
    assert.deepEqual(gone(m), [1], JSON.stringify(m));
  }
  assert.deepEqual(gone({ type: 'blocks.changed', targetId: 4, blocked: true, blockedUserIds: [4] }), [2], '이미 가려진 줄은 서버의 답을 기다려요');
  assert.deepEqual(gone({ type: 'blocks.changed', targetId: 4, blocked: false, blockedUserIds: [] }), []);
  assert.deepEqual(threadsChange({ type: 'hello' }, 1), { again: true, back: true });
  for (const m of [{ type: 'rooms.changed' }, { type: 'spaces.changed', removed: true, spaceId: 2 }, ev('message.updated', { id: 5, deleted: true, threadId: 1 }), ev('message.updated', { id: 1, deleted: true, thread: { count: 2 } })]) assert.deepEqual(threadsChange(m, 1), { again: true }, JSON.stringify(m));
  for (const m of [ev('message.created', { threadId: 1 }), { type: 'read', roomId: 7, threadId: 1 }, ev('member.changed', { left: 2 }), { type: 'rooms.changed', room: { id: 7 } }]) assert.deepEqual(threadsChange(m, 1), {}, JSON.stringify(m));
  for (const m of [{ type: 'presence', userId: 2 }, ev('message.created', { id: 5 }), ev('message.updated', { id: 5, body: '고침', threadId: 1 }), ev('message.updated', { id: 6, deleted: true }), { type: 'spaces.changed' }]) assert.equal(threadsChange(m, 1), null, JSON.stringify(m));
});

test('아랫줄: 원글을 쓴 사람이 먼저, 봇 글은 봇 이름, 지운 글과 차단한 사람은 이름 없이', () => {
  const { t } = createI18n('ko');
  assert.equal(threadFrom(row(1, 9, { root: { authorName: '김하늘' } }), '배포', t), '김하늘 · 배포');
  assert.equal(threadFrom(row(1, 9, { root: { authorName: '김하늘', authorIsAi: true, authorBotAlias: '하늘봇' } }), '배포', t), '하늘봇 · 배포');
  assert.equal(threadFrom(row(1, 9, { root: { authorName: '김하늘' } }), '김하늘', t), '김하늘');
  assert.equal(threadFrom(row(1, 9, { root: null, gone: true }), '배포', t), '배포');
  assert.equal(threadFrom(row(1, 9, { root: { authorName: '김하늘', concealed: true } }), '배포', t), '배포');
});
