// 방 목록 쪽 받기(P6, 설계 H4c·6장·7장): Mac App.jsx·폰 MobileApp.jsx 가 함께 쓰는 lib/roomFeed.js.
// - 첫 쪽(30 + 함께 실은 방)과 counts, 스크롤할 때만 다음 쪽 하나, 실패하면 [다시 시도]용 failed, 옛 서버는 한 번에 전체.
// - 받은 범위 밖 방은 ids= 로(100개씩, 겹쳐 묻지 않음), 늦게 온 답·첫 쪽부터 다시 받은 사이의 답은 목록을 지우지 않음.
// - 배지는 서버 counts + 이 화면이 바꾼 차이(받은 범위 밖 방은 서버 값 그대로).
// 끝의 시험은 실제 방 서버로 방 600개가 넘는 사람의 목록·배지·사건을 끝까지 따라가요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomFeed, lastIdNewer, nearListEnd, roomContrib } from '../src/lib/roomFeed.js';
import { readFileSync } from 'node:fs';
import { applyMessageCreated, byRecent } from '../src/lib/roomListEvents.js';
import { railCounts } from '../src/lib/navLists.js';
import { elsewhereBadge, elsewhereFromCounts, spaceBadges } from '../src/lib/spaces.js';
import { liveGroupUnread, spaceGroups } from '../src/lib/spaceGroups.js';

const tick = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };

// 손으로 끝내는 가짜 서버: 부를 때마다 기다리는 요청 하나를 쌓아요.
function fakeServer() {
  const calls = [];
  const request = (path) => new Promise((resolve, reject) => calls.push({ path, resolve, reject }));
  return { calls, request, take: (re) => { const i = calls.findIndex((c) => re.test(c.path)); assert.ok(i >= 0, `요청 없음: ${re}`); return calls.splice(i, 1)[0]; } };
}
// 방 줄: 시각이 클수록 최근(목록 위)
const at = (n) => new Date(Date.UTC(2026, 0, 1) + n * 60000).toISOString();
const room = (id, t, extra = {}) => ({ id, title: `방${id}`, joined: true, archived: false, spaceId: 1, activeAt: at(t), updatedAt: at(t), unread: 0, openRequests: 0, last: { id: t * 10 }, ...extra });
const ids = (feed) => feed.rooms.map((r) => r.id);

function start(opts = {}) {
  const s = fakeServer();
  let changes = 0;
  const feed = createRoomFeed({ request: s.request, limit: 3, onChange: () => { changes += 1; }, ...opts });
  return { feed, s, changes: () => changes };
}

test('첫 쪽은 counts 와 함께, 함께 실은 방은 정렬 자리에, 다음 쪽은 커서 자리(맨 앞 limit 개의 끝)부터', async () => {
  const { feed, s } = start();
  const w = feed.reset();
  const c = s.take(/counts=1/);
  assert.equal(c.path, '/api/rooms?dmSpaces=1&limit=3&counts=1');
  // 맨 앞 3개(100·90·80) + 함께 실은 방(안 읽은 20, 즐겨찾기 10)
  c.resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80), room(9, 20, { unread: 2 }), room(10, 10, { favorite: true })], next: 'c3', hasMore: true, counts: { home: 7, channel: 7, dm: 0, bySpace: { 1: { unread: 7, waiting: 0 } } } });
  await w;
  assert.deepEqual(ids(feed), [1, 2, 3, 9, 10]);
  assert.equal(feed.mode, 'paged');
  assert.equal(feed.partial, true);
  assert.deepEqual(feed.live(1), { home: 7, channel: 7, dm: 0, bySpace: { 1: { unread: 7, waiting: 0, fav: 0, dmUnread: 0, dmWaiting: 0 } } });
  // 다음 쪽: 커서는 3(80) 뒤. 함께 실은 9 가 제자리에 다시 와도 한 줄
  const m = feed.more();
  assert.equal(feed.more(), m, '받는 중이면 같은 요청');
  const n = s.take(/cursor=/);
  assert.equal(n.path, '/api/rooms?dmSpaces=1&limit=3&cursor=c3');
  n.resolve({ rooms: [room(4, 70), room(5, 60), room(9, 20, { unread: 2 })], next: 'c5', hasMore: true });
  await m;
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 9, 10]);
  // 끝 쪽: (60, …] 구간의 정답. 함께 실은 10 은 이번 차례에 쪽으로 받은 줄이라 지우지 않아요
  const e = feed.more();
  s.take(/cursor=c5/).resolve({ rooms: [room(6, 50), room(9, 20, { unread: 2 })], next: null, hasMore: false });
  await e;
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 6, 9, 10]);
  assert.equal(feed.done, true);
  assert.equal(feed.partial, false);
  assert.equal(await feed.more(), false, '끝까지 받았으면 더 부르지 않음');
  assert.equal(s.calls.length, 0);
});

test('다음 쪽 실패: failed 가 참이고 스스로 다시 받지 않음, more() 로 다시 받으면 이어짐. 첫 쪽 실패는 reset 이 던지고 목록은 그대로', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  w = feed.more();
  s.take(/cursor/).reject(new Error('net'));
  await w;
  assert.equal(feed.failed, true);
  await tick();
  assert.equal(s.calls.length, 0, '실패해도 스스로 다시 받지 않음');
  w = feed.more();
  assert.equal(feed.failed, false);
  s.take(/cursor=c3/).resolve({ rooms: [room(4, 70)], next: null, hasMore: false });
  await w;
  assert.deepEqual(ids(feed), [1, 2, 3, 4]);
  w = feed.reset();
  s.take(/counts=1/).reject(Object.assign(new Error('down'), { code: 'offline' }));
  await assert.rejects(w, /down/);
  assert.deepEqual(ids(feed), [1, 2, 3, 4], '받지 못하면 지난 목록 그대로');
});

test('옛 서버(hasMore 없음): 받은 전체를 쓰고 끝까지 받은 것으로, counts·ids= 를 쓰지 않음', async () => {
  const { feed, s } = start();
  const w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80), room(4, 70), room(5, 60)], pendingUsers: 2 });
  await w;
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5]);
  assert.deepEqual([feed.mode, feed.done, feed.partial, feed.live(1)], ['full', true, false, null]);
  const got = await feed.lookup([3, 99]);
  assert.equal(s.calls.length, 0, '옛 서버에는 ids= 를 묻지 않음(옛 서버는 ids 를 모르고 전체를 줌)');
  assert.deepEqual([got.get(3)?.id, got.get(99)], [3, null]);
  // 사건으로 고침: 목록 아래쪽 방에 새 글이 오면 위로
  feed.edit((list) => applyMessageCreated(list, 5, { id: 999, kind: 'chat', authorId: 2, createdAt: at(200) }, 1));
  assert.deepEqual(ids(feed), [5, 1, 2, 3, 4]);
});

test('받는 동안 온 고침(새 글·읽음·나감)은 받은 결과 위에 얹고, 마지막 글 번호가 더 새 줄은 늦게 온 서버 줄로 덮지 않음', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  w = feed.reset();
  // 받는 중: 3 에 새 글(맨 위로), 2 를 나감
  feed.edit((list) => applyMessageCreated(list, 3, { id: 2000, kind: 'chat', authorId: 2, createdAt: at(300) }, 1));
  feed.edit((list) => list.filter((r) => r.id !== 2));
  assert.deepEqual(ids(feed), [3, 1]);
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  assert.deepEqual(ids(feed), [3, 1], '받는 동안 온 고침이 이김');
  assert.equal(feed.rooms[0].unread, 1);
  // ids= 로 늦게 온 서버 줄: 이미 더 새 글(2000)을 반영한 줄은 덮지 않음
  const got = feed.lookup([3]);
  await tick();
  s.take(/ids=3/).resolve({ rooms: [room(3, 80)] });
  await got;
  assert.equal(feed.rooms[0].last.id, 2000);
  assert.ok(lastIdNewer({ last: { id: 5 } }, { last: { id: 4 } }));
  assert.ok(!lastIdNewer({ last: { id: 4 } }, { last: { id: 4 } }), '같으면 서버 줄을 씀');
  assert.ok(!lastIdNewer({ last: null }, { last: { id: 1 } }));
});

test('ids=: 같은 차례에 부른 것을 모아 100개씩, 묻는 중인 방은 다시 묻지 않음, 받은 범위 밖 방은 정렬 자리에 끼움', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  const many = Array.from({ length: 150 }, (_, i) => 1000 + i);
  const a = feed.lookup(many.slice(0, 120));
  const b = feed.lookup([1100, 1149, 1149]);
  await tick();
  const asks = s.calls.filter((c) => c.path.startsWith('/api/rooms?ids='));
  assert.equal(asks.length, 2, '121개 → 100 + 21 두 번');
  const asked = asks.flatMap((c) => c.path.slice('/api/rooms?ids='.length).split(',').map(Number));
  assert.deepEqual([...asked].sort((x, y) => x - y), [...many.slice(0, 120), 1149], '겹쳐 묻지 않음(1100 은 앞에서 묻는 중)');
  for (const c of asks) {
    const list = c.path.slice('/api/rooms?ids='.length).split(',').map(Number);
    s.calls.splice(s.calls.indexOf(c), 1);
    // 1000 만 구성원(오래된 방), 1001 은 보관한 방, 나머지는 구성원이 아님
    c.resolve({ rooms: list.filter((id) => id <= 1001).map((id) => room(id, 5, { archived: id === 1001 })) });
  }
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(ra.get(1000).id, 1000);
  assert.equal(ra.get(1001).archived, true);
  assert.equal(rb.get(1100), null);
  assert.deepEqual(ids(feed), [1, 2, 3, 1000], '받은 범위 밖 방은 정렬 자리(맨 뒤)에, 보관한 방은 목록에 넣지 않음');
  assert.deepEqual([feed.looked(1000), feed.looked(1001), feed.looked(1100), feed.looked(5)], ['room', 'archived', 'gone', undefined]);
  // 다음 쪽이 그 방을 제자리에 주면 한 줄
  w = feed.more();
  s.take(/cursor=c3/).resolve({ rooms: [room(4, 70), room(1000, 5)], next: null, hasMore: false });
  await w;
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 1000]);
});

test('ids= 답이 늦게 옴: 그사이 첫 쪽부터 다시 받았으면 "구성원이 아님"으로 목록에서 빼지 않음(P5 sim4 와 같은 경우)', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  const asked = feed.lookup([2]);
  await tick();
  const late = s.take(/ids=2/);
  // 그사이 다시 받은 첫 쪽에 2 가 있음(다시 들어옴)
  w = feed.reset({ touch: [] });
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 95), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  late.resolve({ rooms: [] });
  await asked;
  assert.deepEqual(ids(feed), [1, 2, 3], '늦게 온 "없음"으로 지우지 않음');
  // 같은 차례의 "없음"은 뺌
  const now = feed.lookup([3]);
  await tick();
  s.take(/ids=3/).resolve({ rooms: [] });
  await now;
  assert.deepEqual(ids(feed), [1, 2]);
});

test('첫 쪽부터 다시 받으면 남겨 둔 뒤쪽 줄을 ids= 로 다시 물어 맞춤(다른 기기에서 읽음·보관), touch 를 주면 그 방만', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 3, channel: 3, dm: 0, bySpace: { 1: { unread: 3, waiting: 0 } } } });
  await w;
  w = feed.more();
  s.take(/cursor=c3/).resolve({ rooms: [room(4, 70, { unread: 3 }), room(5, 60), room(6, 50)], next: 'c6', hasMore: true });
  await w;
  // 다른 기기에서 4 를 읽고 6 을 보관한 뒤 첫 쪽부터 다시: 첫 쪽에는 4·5·6 이 없음(뒤쪽 줄은 남김)
  w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: { 1: { unread: 0, waiting: 0 } } } });
  await w;
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 6], '받는 동안·받은 뒤에도 뒤쪽 줄은 남음(스크롤이 튀지 않게)');
  assert.equal(feed.live(1).home, 0, '숫자는 새 counts');
  await tick();
  const ask = s.take(/ids=/);
  assert.deepEqual(ask.path, '/api/rooms?ids=4,5,6');
  ask.resolve({ rooms: [room(4, 70), room(5, 60), room(6, 50, { archived: true })] });
  await tick();
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5]);
  assert.equal(feed.rooms.find((r) => r.id === 4).unread, 0);
  assert.equal(feed.live(1).home, 0, '다시 물은 줄은 숫자에 두 번 들지 않음');
  // touch: 그 방만
  w = feed.reset({ touch: [5] });
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  await tick();
  assert.equal(s.take(/ids=/).path, '/api/rooms?ids=5');
});

test('배지 수(live): 서버 counts + 이 화면이 바꾼 차이. 알림 끈 방·기다리는 요청·1:1 대화(전체 워크스페이스)·나감·새 방', async () => {
  assert.equal(roomContrib({ joined: false, unread: 3 }), null);
  assert.equal(roomContrib({ joined: true, archived: true, unread: 3 }), null);
  assert.deepEqual(roomContrib({ joined: true, dm: { userId: 2 }, unread: 2, muted: true, openRequests: 1 }), { kind: 'dm', space: 'home', unread: 0, waiting: 1, mentions: 0, fav: false, dmSpaces: '' });
  assert.equal(roomContrib({ joined: true, dm: { userId: 2, spaceIds: [1, 7] }, unread: 2 }).dmSpaces, '1,7', '1:1 대화가 보이는 공간(dm.spaceIds)');
  assert.equal(roomContrib({ joined: true, spaceId: 7, favorite: true, unread: 2 }).fav, true);
  assert.deepEqual(roomContrib({ joined: true, spaceId: 7, unread: 2, mentions: 1, muted: true }), { kind: 'channel', space: 7, unread: 0, waiting: 0, mentions: 1, fav: false, dmSpaces: '' }, '채널 멘션은 알림 끈 방도 셈(폰 채널 탭)');
  const { feed, s } = start();
  const w = feed.reset();
  const rows = [room(1, 100, { unread: 2 }), room(2, 90, { spaceId: 7, unread: 1 }), room(3, 80, { dm: { userId: 9 }, unread: 4 })];
  // 서버 counts 는 받지 않은 방(안 읽음 10, 공간 7)까지 셈
  s.take(/counts=1/).resolve({ rooms: rows, next: 'c3', hasMore: true, counts: { home: 17, channel: 13, dm: 4, bySpace: { 1: { unread: 6, waiting: 0 }, 7: { unread: 11, waiting: 0 } } } });
  await w;
  // 1 을 읽음, 2 에 새 글, 3(1:1) 을 알림 끔, 4 가 새로 생김(요청 하나)
  feed.edit((list) => list.map((r) => (r.id === 1 ? { ...r, unread: 0 } : r)));
  feed.edit((list) => applyMessageCreated(list, 2, { id: 5000, kind: 'decision_request', targetUserId: 1, authorId: 3, createdAt: at(400) }, 1));
  feed.edit((list) => list.map((r) => (r.id === 3 ? { ...r, muted: true } : r)));
  feed.edit((list) => [...list, room(4, 500, { openRequests: 1 })]);
  const live = feed.live(1);
  // home: 17 - 2(읽음) + 1(새 글) + 1(요청) - 4(알림 끔) + 1(새 방 요청) = 14
  const zero = { fav: 0, dmUnread: 0, dmWaiting: 0 };
  assert.deepEqual(live, { home: 14, channel: 14, dm: 0, bySpace: { 1: { unread: 0, waiting: 1, ...zero }, 7: { unread: 12, waiting: 1, ...zero } } });
  // 나감: 그 방 몫이 빠짐
  feed.edit((list) => list.filter((r) => r.id !== 2));
  assert.deepEqual(feed.live(1).bySpace[7], { unread: 10, waiting: 0, ...zero });
  assert.equal(feed.live(1).home, 11);
});

test('계정이 바뀌어 닫은 목록은 늦게 온 답으로 바뀌지 않음', async () => {
  const { feed, s, changes } = start();
  const w = feed.reset();
  feed.close();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100)], next: null, hasMore: false, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  assert.deepEqual(ids(feed), []);
  const before = changes();
  feed.edit(() => [room(2, 1)]);
  assert.equal(changes(), before);
});

// 당겨서 새로고침과 다음 쪽 받기는 자리를 나눠요(설계 8.6): 새로고침은 맨 위에서 당길 때, 다음 쪽은 아래로 내려 끝에서 한 화면 앞일 때만.
test('짧은 목록에서 당겨서 새로고침해도 다음 쪽을 부르지 않음(맨 위·iOS 튕김·새로고침 뒤 맨 위로 되돌림), 아래로 내려 끝에 다가갈 때만 부름', async () => {
  const box = (top, height = 400, client = 600) => ({ scrollTop: top, scrollHeight: height, clientHeight: client });
  // 짧은 목록(내용 400 < 칸 600): 끝이 늘 보이지만 맨 위의 사건은 모두 아님
  assert.equal(nearListEnd(box(0), 0), false, '맨 위에서 당김');
  assert.equal(nearListEnd(box(-40), 0), false, 'iOS 튕김(음수)');
  assert.equal(nearListEnd(box(0), -40), false, '튕김에서 돌아옴');
  assert.equal(nearListEnd(box(0, 1400), 300), false, '새로고침 뒤 맨 위로 되돌림(usePullRefresh)');
  // 긴 목록: 아래로 내려 끝에서 한 화면 앞이면 부르고, 위로 올리거나 멀면 부르지 않음
  assert.equal(nearListEnd(box(900, 2000, 600), 800), true);
  assert.equal(nearListEnd(box(900, 2000, 600), 1000), false, '위로 올리는 중');
  assert.equal(nearListEnd(box(100, 2000, 600), 50), false, '아직 멂');

  // 실제 목록 받기로: 짧은 목록을 받은 뒤 맨 위에서 당김(스크롤 사건 여럿) + 새로고침 → 다음 쪽 요청 0
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  let prev = 0;
  const onScroll = (el) => { const p = prev; prev = el.scrollTop; if (nearListEnd(el, p)) feed.more(); };
  for (const top of [0, -20, -60, -30, 0]) onScroll(box(top));
  w = feed.reset();
  for (const top of [0, -10, 0]) onScroll(box(top));
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  await tick();
  assert.equal(s.calls.length, 0);
  assert.ok(!s.calls.some((c) => /cursor=/.test(c.path)), '다음 쪽 요청 0');
  // 소스: Mac 사이드바·폰 목록이 같은 판정을 쓰고, Mac 굴림은 아래로 굴릴 때만(위로 굴림 = 당겨서 새로고침)
  const side = readFileSync(new URL('../src/components/Sidebar.jsx', import.meta.url), 'utf8');
  assert.match(side, /if \(moreReady && nearListEnd\(el, prev\)\) moreRows\(\);/);
  assert.match(side, /if \(moreReady && event\.deltaY > 0 && !event\.ctrlKey && /);
  const chats = readFileSync(new URL('../../mobile/src/ui/Chats.jsx', import.meta.url), 'utf8');
  assert.match(chats, /if \(more && !more\.loading && !more\.failed && nearListEnd\(el, prev\)\) moreRows\(\);/);
  // 폰 짧은 목록: 끝에서 손가락을 위로 밀 때(y 가 줄어듦)만, 아래로 당김(새로고침, y 가 늚)은 부르지 않음
  assert.match(chats, /if \(pushY\.current == null \|\| y == null \|\| pushY\.current - y <= 24\) return;/);
  assert.match(chats, /onTouchStart=\{pushStart\} onTouchMove=\{pushMove\} onScroll=\{nearEnd\}/);
});

test('당겨서 새로고침(첫 쪽부터 다시) 뒤에도 내려 받아 둔 줄이 남고, 새로고침과 겹친 다음 쪽의 늦은 결과는 버림', async () => {
  const { feed, s } = start();
  const counts = { home: 0, channel: 0, dm: 0, bySpace: {} };
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts });
  await w;
  w = feed.more();
  s.take(/cursor=c3/).resolve({ rooms: [room(4, 70), room(5, 60), room(6, 50)], next: 'c6', hasMore: true });
  await w;
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 6]);
  // 다음 쪽을 받는 중에 새로고침이 시작됨
  const late = feed.more();
  const stale = s.take(/cursor=c6/);
  w = feed.reset();
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 6], '받는 동안 지난 목록 그대로(깜빡이지 않음)');
  stale.resolve({ rooms: [room(7, 40), room(8, 30)], next: 'c8', hasMore: true });
  await late;
  assert.equal(feed.failed, false, '버린 쪽은 실패로도 보이지 않음');
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts });
  await w;
  await tick();
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 6], '새로고침 뒤에도 내려 받아 둔 줄(4·5·6)이 남고, 겹친 옛 쪽(7·8)은 버림');
  // 남겨 둔 줄은 ids= 로 다시 물어 맞춰요(목록 끝 위치는 그대로)
  const ask = s.take(/ids=/);
  assert.equal(ask.path, '/api/rooms?ids=4,5,6');
  ask.resolve({ rooms: [room(4, 70), room(5, 60), room(6, 50)] });
  await tick();
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 6]);
});

test('more({ want, max }): 보고 있는 목록에 보일 줄이 늘 때까지 차례로 이어 받고(최대 max 쪽), 늘면 멈춤', async () => {
  const { feed, s } = start();
  const dm = (id, last) => ({ ...room(id, last), dm: { userId: id } });
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), dm(2, 90), dm(3, 80)], next: 'c3', hasMore: true, counts: { home: 0, channel: 0, dm: 0, bySpace: {} } });
  await w;
  const channels = (r) => !r.dm;
  w = feed.more({ want: channels, max: 5 });
  s.take(/cursor=c3/).resolve({ rooms: [dm(4, 70), dm(5, 60)], next: 'c5', hasMore: true });
  await tick();
  assert.equal(s.calls.length, 1, 'DM 만 온 쪽이면 다음 쪽을 바로 이어서(하나씩)');
  s.take(/cursor=c5/).resolve({ rooms: [room(6, 50), dm(7, 40)], next: 'c7', hasMore: true });
  assert.equal(await w, true);
  await tick();
  assert.equal(s.calls.length, 0, '채널이 늘었으면 멈춤');
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 6, 7]);
  // 최대 max 쪽에서 멈추고, 거르개 없이 부르면 한 쪽만
  w = feed.more({ want: channels, max: 2 });
  s.take(/cursor=c7/).resolve({ rooms: [dm(8, 30)], next: 'c8', hasMore: true });
  await tick();
  s.take(/cursor=c8/).resolve({ rooms: [dm(9, 20)], next: 'c9', hasMore: true });
  await w;
  await tick();
  assert.equal(s.calls.length, 0, 'max 2 쪽에서 멈춤');
  w = feed.more();
  s.take(/cursor=c9/).resolve({ rooms: [dm(10, 10)], next: 'c10', hasMore: true });
  await w;
  await tick();
  assert.equal(s.calls.length, 0, '거르개가 없으면 한 쪽만');
});

// ---------- 실제 방 서버: 방 600개가 넘는 사람(설계 3장 P6 '방 600개 상황 시험')
test('방 600개 상황: 첫 쪽·counts·스크롤로 끝까지·사건·ids= 를 실제 서버로 따라가면 전체 목록·배지와 같음', async () => {
  const { openDb, sessionKey } = await import('../../server/src/db.js');
  const { createRoomServer } = await import('../../server/src/server.js');
  const { fillRooms } = await import('../../server/scripts/rooms-fixture.mjs');
  const { sessionsFor } = await import('../../server/scripts/scale-fixture.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-room-feed-'));
  const path = join(dir, 'rooms.db');
  const db = openDb(path);
  fillRooms(db, { seed: 61, users: 3, rooms: 780, messages: 15000, memberRate: 0.95, realistic: false });
  // 1번: 모든 공간에 들어 있고, 즐겨찾기 = 번호 % 7, 알림 끔 = 번호 % 5, 기다리는 요청 = 번호 % 11(오래된 시각이라 목록 아래쪽)
  db.exec(`INSERT OR IGNORE INTO space_members (space_id, user_id, joined_at) SELECT id, 1, '2026-01-01T00:00:00.000Z' FROM spaces;
    DELETE FROM room_prefs WHERE user_id = 1;
    INSERT INTO room_prefs (user_id, room_id, favorite, muted) SELECT 1, room_id, room_id % 7 = 0, room_id % 5 = 0 FROM members WHERE user_id = 1;
    INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at, thread_id)
      SELECT room_id, 'decision_request', 2, 1, 'x', '{}', 0, '2025-06-01T00:00:00.000Z', NULL FROM members WHERE user_id = 1 AND room_id % 11 = 0 ORDER BY room_id`);
  // 1:1 대화: 2번은 모든 공간, 3번은 전체 워크스페이스에만(dm.spaceIds 가 다름). 상대가 쓴 안 읽은 글, 2번 대화에는 기다리는 요청도
  {
    const t = '2026-12-20T00:00:00.000Z';
    db.exec(`INSERT OR IGNORE INTO space_members (space_id, user_id, joined_at) SELECT id, 2, '${t}' FROM spaces;
      DELETE FROM space_members WHERE user_id = 3 AND space_id != (SELECT id FROM spaces WHERE is_default = 1);
      INSERT OR IGNORE INTO space_members (space_id, user_id, joined_at) SELECT id, 3, '${t}' FROM spaces WHERE is_default = 1`);
    const home = db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
    for (const peer of [2, 3]) {
      const id = Number(db.prepare("INSERT INTO rooms (title, kind, visibility, archived, created_by, created_at, updated_at, space_id, dm_key) VALUES ('', 'dm', 'private', 0, 1, ?, ?, ?, ?)").run(t, t, home, `1:${peer}`).lastInsertRowid);
      for (const u of [1, peer]) db.prepare('INSERT INTO members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, u, t);
      for (let k = 0; k < peer; k += 1) db.prepare("INSERT INTO messages (room_id, kind, author_id, body, meta, deleted, created_at) VALUES (?, 'chat', ?, 'x', '{}', 0, ?)").run(id, peer, `2025-0${k + 1}-01T00:00:00.000Z`);
      if (peer === 2) db.prepare("INSERT INTO messages (room_id, kind, author_id, target_user_id, body, meta, deleted, created_at) VALUES (?, 'decision_request', 2, 1, 'x', '{}', 0, '2025-05-01T00:00:00.000Z')").run(id);
    }
  }
  const tokens = sessionsFor(db, [1], sessionKey);
  db.close();
  const srv = createRoomServer({ dbPath: path, rateLimit: false, backupDir: '', purgeEmptyRooms: false, requestLog: 'off' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const paths = [];
  const request = async (p) => {
    paths.push(p);
    const res = await fetch(base + p, { headers: { 'X-Room-Proto': '3', Authorization: `Bearer ${tokens.get(1)}` } });
    const body = await res.json();
    if (res.status !== 200) throw Object.assign(new Error(body.error || 'http'), { status: res.status });
    return body;
  };
  try {
    const full = (await request('/api/rooms?dmSpaces=1')).rooms;
    const spaces = (await request('/api/spaces?members=0')).spaces;
    const homeId = spaces.find((x) => x.isDefault).id;
    assert.ok(full.length >= 600, `방 ${full.length}개`);
    // 폰 아래 탭 숫자(mobile navLists.js tabCounts 와 같은 규칙: 알림 끈 방을 뺀 안 읽은 글만)
    const tab = (list, kind) => list.filter((r) => r.joined && !r.archived && !r.muted && (kind === 'dm' ? !!r.dm : !r.dm)).reduce((n, r) => n + (r.unread || 0), 0);
    const want = (list) => ({ ...railCounts(list), bySpace: spaceBadges(list, spaces), unread: { channel: tab(list, 'channel'), dm: tab(list, 'dm') }, mentions: list.filter((r) => r.joined && !r.archived && !r.dm).reduce((n, r) => n + (r.mentions || 0), 0) });
    const liveOf = (f) => { const l = f.live(homeId); return { home: l.home, channel: l.channel, dm: l.dm, bySpace: Object.fromEntries(spaces.map((x) => [x.id, { unread: l.bySpace[x.id].unread, waiting: l.bySpace[x.id].waiting }])), unread: l.unread, mentions: l.mentions }; };
    // 접힌 묶음 배지(전체 워크스페이스 채널 목록: 즐겨찾기가 아닌 채널을 공간별로)와 팀 공간에서 본 '다른 곳' 표시가 전체 목록으로 센 값과 같은지
    const sideOf = (f, list) => {
      const l = f.live(homeId);
      const plain = list.filter((r) => r.joined && !r.archived && !r.dm && !r.favorite);
      const groups = spaceGroups(plain, spaces).groups.map((g) => [g.space?.id, liveGroupUnread({ space: g.space, unread: 0 }, l), g.unread]);
      const elsewhere = spaces.filter((x) => !x.isDefault).map((x) => [x.id, elsewhereFromCounts(l, f.rooms, x), elsewhereBadge(list, x)]);
      return { groups, elsewhere };
    };
    const sameSide = (f, list, label) => {
      const { groups, elsewhere } = sideOf(f, list);
      assert.ok(groups.length > 1 && elsewhere.length > 0, label);
      for (const [id, got, wantN] of groups) assert.equal(got, wantN, `${label}: 접힌 묶음 ${id}`);
      for (const [id, got, wantE] of elsewhere) assert.deepEqual(got, wantE, `${label}: 공간 ${id} 의 다른 곳`);
    };

    let changes = 0;
    const feed = createRoomFeed({ request, onChange: () => { changes += 1; } });
    await feed.reset();
    const first = feed.rooms.length;
    assert.ok(first > 30 && first <= 30 + 90, `첫 쪽 ${first}줄(30 + 묶음마다 최대 30)`);
    assert.equal(feed.partial, true);
    assert.deepEqual(liveOf(feed), want(full), '첫 쪽만 받아도 배지는 전체와 같음');
    assert.ok(full.filter((r) => r.dm && r.unread > 0).length === 2, '1:1 대화 둘(안 읽음)');
    sameSide(feed, full, '첫 쪽');
    const unreadAll = full.filter((r) => !r.muted && r.unread > 0).length;
    assert.ok(unreadAll > 30, `안 읽은 방 ${unreadAll}개(30개 상한을 넘는 경우)`);
    assert.ok(feed.rooms.filter((r) => !r.muted && r.unread > 0).length < unreadAll, '첫 쪽에는 안 읽은 방이 일부만');

    // 사건: 받지 않은 오래된 방에 새 글 → ids= 로 끼우고 숫자는 첫 쪽부터 다시 받아 맞춤(화면이 하는 순서)
    const old = full.at(-1);
    assert.ok(!feed.rooms.some((r) => r.id === old.id));
    // 다른 사람(2번)이 그 방에 쓴 글(서버 DB 에 바로 넣어요. 트리거가 마지막 글을 적어요)
    srv.db.prepare(`INSERT INTO messages (room_id, kind, author_id, body, meta, deleted, created_at) VALUES (?, 'chat', 2, 'x', '{}', 0, ?)`).run(old.id, new Date().toISOString());
    const got = await feed.lookup([old.id]);
    assert.equal(got.get(old.id).id, old.id);
    assert.equal(feed.rooms[0].id, old.id, '새 글이 온 방이 맨 위로');
    await feed.reset({ touch: [old.id] });
    await new Promise((r) => setTimeout(r, 50));
    const full2 = (await request('/api/rooms?dmSpaces=1')).rooms;
    assert.deepEqual(liveOf(feed), want(full2), '새 글이 온 뒤에도 배지가 전체와 같음');
    sameSide(feed, full2, '새 글 뒤');

    // 이 화면의 고침: 받은 방 하나 읽음, 하나 알림 끔 → 배지가 전체 목록에 같은 고침을 한 것과 같음
    const readOne = feed.rooms.find((r) => !r.muted && r.unread > 0);
    const muteOne = feed.rooms.find((r) => !r.muted && r.unread > 0 && r.id !== readOne.id && !r.dm);
    const favOne = feed.rooms.find((r) => !r.muted && r.unread > 0 && !r.dm && r.favorite && r.id !== muteOne.id && r.id !== readOne.id);
    // 2번과의 1:1 대화는 글이 오래돼 첫 쪽(안 읽은 방 30개 상한)에 없을 수 있어요: 화면처럼 ids= 로 받아 둔 뒤 고쳐요
    const dmId = full2.find((r) => r.dm?.userId === 2).id;
    if (!feed.rooms.some((r) => r.id === dmId)) await feed.lookup([dmId]);
    assert.deepEqual(liveOf(feed), want(full2), 'ids= 로 받은 줄은 배지에 두 번 들지 않음');
    const dmOne = feed.rooms.find((r) => r.id === dmId);
    assert.ok(favOne && dmOne, `즐겨찾기 안 읽은 채널 ${favOne?.id}, 1:1 대화 ${dmOne?.id}`);
    const fix = (list) => list.map((r) => (r.id === readOne.id || r.id === dmOne.id ? { ...r, unread: 0, mentions: 0 } : r.id === muteOne.id ? { ...r, muted: true } : r.id === favOne.id ? { ...r, favorite: false } : r));
    feed.edit(fix);
    assert.deepEqual(liveOf(feed), want(fix(full2)));
    // 화면은 같은 고침을 서버에도 보내요(읽음·알림 끔·즐겨찾기). 뒤 쪽이 그 방을 다시 실어 와도 같은 값이 되게 서버 DB 에도 적어요.
    srv.db.prepare('UPDATE members SET last_read_id = 1000000000, thread_floor = 1000000000 WHERE user_id = 1 AND room_id IN (?, ?)').run(readOne.id, dmOne.id);
    srv.db.prepare('UPDATE room_prefs SET muted = 1 WHERE user_id = 1 AND room_id = ?').run(muteOne.id);
    srv.db.prepare('UPDATE room_prefs SET favorite = 0 WHERE user_id = 1 AND room_id = ?').run(favOne.id);
    sameSide(feed, fix(full2), '이 화면의 고침 뒤(읽음·알림 끔·즐겨찾기 풂·1:1 대화 읽음)');

    // 스크롤로 끝까지: 요청은 한 번에 하나, 끝까지 이으면 전체와 같은 방·같은 순서
    let pages = 0;
    while (!feed.done) {
      const a = feed.more();
      assert.equal(feed.more(), a, '동시에 하나만');
      await a;
      pages += 1;
      assert.ok(pages < 60);
    }
    assert.ok(pages >= 15, `다음 쪽 ${pages}번`);
    const end = (await request('/api/rooms?dmSpaces=1')).rooms;
    assert.deepEqual(end.map((r) => [r.id, r.unread, !!r.muted, !!r.favorite]), fix(full2).map((r) => [r.id, r.unread, !!r.muted, !!r.favorite]), '서버도 같은 고침');
    assert.deepEqual(ids(feed), [...end].sort(byRecent).map((r) => r.id), '끝까지 받으면 전체와 같은 방·순서');
    assert.equal(feed.partial, false);
    for (const r of feed.rooms) {
      const s = end.find((x) => x.id === r.id);
      assert.equal(r.unread, s.unread, `방 ${r.id} 안 읽음`);
      assert.equal(!!r.muted, !!s.muted, `방 ${r.id} 알림 끔`);
    }
    assert.ok(paths.filter((p) => p.includes('cursor=')).length === pages);
    assert.ok(paths.every((p) => !/limit=([0-9]{3,})/.test(p)), '한 번에 수백 개씩 받지 않음');
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
