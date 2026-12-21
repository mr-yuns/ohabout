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
import { createRoomFeed, lastIdNewer, nearListEnd, roomContrib, wheelGesture } from '../src/lib/roomFeed.js';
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

// 설계 8.6 'P6 검토 뒤': 서버 줄은 그대로 쓰고, 요청을 보낸 뒤 화면이 고친 방만 ids= 로 한 번 더 물어 서버 값으로 맞춰요.
const NO_COUNTS = { home: 0, channel: 0, dm: 0, bySpace: {} };
const cnt = (n) => ({ home: n, channel: n, dm: 0, bySpace: { 1: { unread: n, waiting: 0 } } });

test('받는 동안 온 고침(새 글·읽음·나감)은 받는 동안 화면 줄로 보이고, 받은 뒤 그 방만 ids= 로 다시 물어 서버 값이 됨', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: NO_COUNTS });
  await w;
  w = feed.reset();
  // 받는 중: 3 에 새 글(맨 위로), 2 를 나감
  feed.edit((list) => applyMessageCreated(list, 3, { id: 2000, kind: 'chat', authorId: 2, createdAt: at(300) }, 1));
  feed.edit((list) => list.filter((r) => r.id !== 2));
  assert.deepEqual(ids(feed), [3, 1]);
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: NO_COUNTS });
  await w;
  assert.deepEqual(ids(feed), [3, 1], '받는 동안 온 고침이 보임(새 글이 사라졌다 다시 나타나지 않게)');
  assert.equal(feed.rooms[0].unread, 1);
  await tick();
  // 서버 줄이 그 사건 앞인지 뒤인지 모르는 두 방(2·3)만 다시 물어요(1 은 묻지 않음)
  const ask = s.take(/ids=/);
  assert.equal(ask.path, '/api/rooms?ids=2,3');
  // 서버: 3 은 새 글을 담음(안 읽음 1), 2 는 나감(구성원이 아님)
  ask.resolve({ rooms: [room(3, 300, { unread: 1, last: { id: 2000 } })] });
  await tick();
  assert.deepEqual(ids(feed), [3, 1]);
  assert.deepEqual(feed.rooms[0], room(3, 300, { unread: 1, last: { id: 2000 } }), '서버 값 그대로');
  assert.equal(s.calls.length, 0);
  assert.ok(lastIdNewer({ last: { id: 5 } }, { last: { id: 4 } }));
  assert.ok(!lastIdNewer({ last: { id: 4 } }, { last: { id: 4 } }));
  assert.ok(!lastIdNewer({ last: null }, { last: { id: 1 } }));
});

test('받는 동안 다른 기기의 읽음 뒤 새 글이 옴: 서버 줄(읽음만 반영)도 화면 줄(새 글을 지난 수에 더함)도 아닌 다시 물은 서버 값(검토 heard.mjs)', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 3, last: { id: 1000 } }), room(2, 90)], next: 'c', hasMore: true, counts: cnt(3) });
  await w;
  w = feed.reset({ touch: [1] });
  feed.edit((l) => applyMessageCreated(l, 1, { id: 1010, kind: 'chat', authorId: 5, createdAt: at(101) }, 9));
  s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 0, last: { id: 1000 } }), room(2, 90)], next: 'c', hasMore: true, counts: cnt(0) });
  await w;
  await tick();
  s.take(/ids=1$/).resolve({ rooms: [room(1, 101, { unread: 1, last: { id: 1010 } })] });
  await tick();
  assert.equal(feed.rooms.find((r) => r.id === 1).unread, 1);
  assert.equal(feed.live(1).home, 1, '숫자 기준은 counts 와 같은 응답의 줄(0), 지금 값 1');
});

// 예전 폰 사건 기록 다시 적용 시험(mobile room-list-events '읽은 자리보다 뒤의 글'·'스레드 댓글·판정 요청')을 옮겼어요.
test('받는 동안 온 사건: 읽은 자리(lastId)가 응답의 마지막 글보다 앞·응답이 이미 담은 글·스레드 댓글·판정 요청 모두 다시 물어 서버 값으로, 두 번 세지 않음', async () => {
  const ME = 7;
  const msg = (id, extra = {}) => ({ id, kind: 'chat', authorId: 3, createdAt: at(150), meta: {}, ...extra });
  const cases = [
    // 응답: A(10)·B(11)를 셌고 마지막 글은 11. 받는 동안 A 까지 읽음(lastId 10)이 닿고 B 가 새 글로 옴 → 화면 줄은 1, 서버 답 1
    { name: '읽은 자리가 응답의 마지막 글보다 앞', during: (l) => applyMessageCreated(l.map((r) => (r.id === 1 ? { ...r, unread: 0, mentions: 0 } : r)), 1, msg(11), ME),
      resp: { unread: 2, last: { id: 11 } }, answer: { unread: 1, last: { id: 11 } } },
    { name: '응답이 이미 담은 글', during: (l) => applyMessageCreated(l, 1, msg(30), ME), resp: { unread: 1, last: { id: 30 } }, answer: { unread: 1, last: { id: 30 } } },
    { name: '스레드 댓글', during: (l) => applyMessageCreated(l, 1, msg(32, { threadId: 5, followers: [ME] }), ME), resp: { unread: 0, last: { id: 10 } }, answer: { unread: 1, last: { id: 10 } } },
    { name: '판정 요청', during: (l) => applyMessageCreated(l, 1, msg(33, { kind: 'decision_request', targetUserId: ME }), ME), resp: { unread: 0, last: { id: 10 } }, answer: { unread: 1, openRequests: 1, last: { id: 10 } } },
  ];
  for (const c of cases) {
    const { feed, s } = start();
    let w = feed.reset();
    s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 1, last: { id: 10 } }), room(2, 90)], next: 'c', hasMore: true, counts: cnt(1) });
    await w;
    w = feed.reset({ touch: [1] });
    feed.edit(c.during);
    s.take(/counts=1/).resolve({ rooms: [room(1, 100, c.resp), room(2, 90)], next: 'c', hasMore: true, counts: cnt(c.resp.unread) });
    await w;
    await tick();
    s.take(/ids=1$/).resolve({ rooms: [room(1, 150, c.answer)] });
    await tick();
    const r1 = feed.rooms.find((r) => r.id === 1);
    assert.equal(r1.unread, c.answer.unread, c.name);
    assert.equal(r1.openRequests, c.answer.openRequests || 0, c.name);
    // 숫자: 응답 counts + (서버 답 - 응답 줄)
    assert.equal(feed.live(1).home, c.answer.unread + (c.answer.openRequests || 0), c.name);
    assert.equal(s.calls.length, 0, c.name);
  }
  // 받기 전에 온 사건은 다시 묻지 않음(서버 줄이 이미 담고 있음)
  const { feed, s } = start();
  feed.edit(() => [room(1, 100, { unread: 9 })]);
  const w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 1 })], next: null, hasMore: false, counts: cnt(1) });
  await w;
  await tick();
  assert.equal(s.calls.length, 0);
  assert.equal(feed.rooms[0].unread, 1);
});

test('다시 묻는 사이 또 고치면 다시 물음(방마다 3번까지), 옛 서버는 목록 전체를 한 번만 더 받음', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c', hasMore: true, counts: NO_COUNTS });
  await w;
  w = feed.reset({ touch: [] });
  const bump = (n) => feed.edit((l) => applyMessageCreated(l, 1, { id: n, kind: 'chat', authorId: 5, createdAt: at(n) }, 9));
  bump(200);
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c', hasMore: true, counts: NO_COUNTS });
  await w;
  for (let n = 1; n <= 3; n += 1) {
    await tick();
    const ask = s.take(/ids=1$/);
    bump(200 + n); // 묻는 사이 또 새 글
    ask.resolve({ rooms: [room(1, 200, { unread: 1, last: { id: 200 } })] });
    await tick();
  }
  await tick();
  assert.equal(s.calls.length, 0, '3번 넘게 묻지 않음');
  assert.equal(feed.rooms[0].last.id, 203, '넘으면 화면 줄 그대로');

  // 옛 서버(ids= 없음): 받는 동안 고친 방이 있으면 전체를 한 번 더 받아 서버 값으로
  const old = start();
  w = old.feed.reset();
  old.s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 2 }), room(2, 90)] });
  await w;
  w = old.feed.reset();
  old.feed.edit((l) => l.map((r) => (r.id === 1 ? { ...r, unread: 0 } : r)));
  old.s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 2 }), room(2, 90)] });
  await w;
  await tick();
  old.s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 0 }), room(2, 90)] });
  await tick();
  assert.equal(old.feed.rooms[0].unread, 0);
  assert.ok(!old.s.calls.some((c) => /ids=/.test(c.path)));
  assert.equal(old.s.calls.length, 0);
  // 한 번 더 받는 동안 또 고쳐도 세 번째로 받지 않음(화면 줄 그대로)
  w = old.feed.reset();
  old.feed.edit((l) => l.map((r) => (r.id === 1 ? { ...r, unread: 4 } : r)));
  old.s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 2 }), room(2, 90)] });
  await w;
  await tick();
  const again = old.s.take(/counts=1/);
  old.feed.edit((l) => l.map((r) => (r.id === 1 ? { ...r, unread: 5 } : r)));
  again.resolve({ rooms: [room(1, 100, { unread: 2 }), room(2, 90)] });
  await tick();
  assert.equal(old.s.calls.length, 0, '옛 서버는 한 번만 더 받음');
  assert.equal(old.feed.rooms[0].unread, 5);
});

test('마지막 글이 지워져 서버의 마지막 글 번호가 줄어도 다시 받으면 미리보기·안 읽음·배지가 서버 값(쪽·옛 서버, 첫 쪽·뒤쪽 줄, 검토 del.mjs)', async () => {
  for (const full of [false, true]) {
    const { feed, s } = start();
    const page = (rows, n) => (full ? { rooms: rows } : { rooms: rows, next: 'c', hasMore: true, counts: cnt(n) });
    let w = feed.reset();
    s.take(/counts=1/).resolve(page([room(1, 100, { unread: 2, last: { id: 1001 } }), room(2, 90)], 2));
    await w;
    // 이 화면이 사건 전에 올려 둔 값(예: 받기 전에 반영한 새 글)도 다시 받은 서버 줄이 이김
    feed.edit((l) => l.map((r) => (r.id === 2 ? { ...r, unread: 5, last: { id: 950 } } : r)));
    w = feed.reset({ touch: [1] });
    const server = [room(1, 100, { unread: 1, last: { id: 1000 } }), room(2, 90)];
    s.take(/counts=1/).resolve(page(server, 1));
    await w;
    await tick();
    assert.deepEqual(feed.rooms, server, `${full ? '옛 서버' : '쪽'}: 다시 받으면 서버 줄 그대로`);
    if (!full) assert.equal(feed.live(1).home, 1);
    assert.equal(s.calls.length, 0);
  }
  // 뒤쪽 줄(첫 쪽 밖)은 사건이 가리켜 ids= 로 다시 물을 때 서버 값
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: cnt(2) });
  await w;
  w = feed.more();
  s.take(/cursor=c3/).resolve({ rooms: [room(4, 70, { unread: 2, last: { id: 701 } })], next: 'c4', hasMore: true });
  await w;
  w = feed.reset({ touch: [4] });
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: cnt(1) });
  await w;
  await tick();
  s.take(/ids=4$/).resolve({ rooms: [room(4, 70, { unread: 1, last: { id: 700 } })] });
  await tick();
  assert.deepEqual(feed.rooms.find((r) => r.id === 4), room(4, 70, { unread: 1, last: { id: 700 } }));
  assert.equal(feed.live(1).home, 1);
});

test('늦게 온 ids= 답은 그사이 받은 더 새(같은) 첫 쪽 줄을 덮지 않고 숫자 기준도 그대로, 없는 줄만 넣음(검토 late.mjs)', async () => {
  const { feed, s } = start({ limit: 2 });
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c', hasMore: true, counts: NO_COUNTS });
  await w;
  const asked = feed.lookup([5, 6]);
  await tick();
  const late = s.take(/ids=5,6/);
  w = feed.reset({ touch: [] });
  // 그사이 5 를 다른 기기에서 읽고 즐겨찾기로: 첫 쪽에 함께 실림
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90), room(5, 50, { favorite: true })], next: 'c', hasMore: true, counts: NO_COUNTS });
  await w;
  late.resolve({ rooms: [room(5, 50, { unread: 2 }), room(6, 40, { unread: 1 })] });
  await asked;
  await tick();
  const r5 = feed.rooms.find((r) => r.id === 5);
  assert.deepEqual([r5.favorite, r5.unread], [true, 0], '마지막 글 번호가 같으면 첫 쪽 줄');
  assert.equal(feed.rooms.find((r) => r.id === 6).unread, 1, '없는 줄은 넣음');
  assert.equal(feed.live(1).home, 0, '넣은 줄은 새 counts 에 이미 들어 있다고 봄(두 번 세지 않음)');
  // 마지막 글 번호가 더 새 답은 바꿈
  const again = feed.lookup([2]);
  await tick();
  const slow = s.take(/ids=2$/);
  w = feed.reset({ touch: [] });
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c', hasMore: true, counts: NO_COUNTS });
  await w;
  slow.resolve({ rooms: [room(2, 95, { unread: 1, last: { id: 951 } })] });
  await again;
  await tick();
  assert.equal(feed.rooms.find((r) => r.id === 2).last.id, 951);
});

test('새로고침 뒤 다음 쪽은 지난번 가장 깊은 커서부터(같은 쪽을 다시 받지 않음), 끝까지 받았었으면 끝까지 받은 채로(검토 cursor.mjs)', async () => {
  const { feed, s } = start({ limit: 2 });
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  for (const [cur, rows, next] of [['c1', [room(3, 80), room(4, 70)], 'c2'], ['c2', [room(5, 60), room(6, 50)], 'c3']]) {
    w = feed.more();
    s.take(new RegExp(`cursor=${cur}$`)).resolve({ rooms: rows, next, hasMore: true });
    await w;
  }
  w = feed.reset({ touch: [] });
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  w = feed.more();
  const n = s.take(/cursor=/);
  assert.equal(n.path, '/api/rooms?dmSpaces=1&limit=2&cursor=c3');
  n.resolve({ rooms: [room(7, 40)], next: null, hasMore: false });
  await w;
  assert.deepEqual(ids(feed), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(feed.done, true);
  // 끝까지 받은 뒤 새로고침: 남긴 줄이 끝까지이므로 끝까지 받은 채(다음 쪽을 다시 부르지 않음)
  w = feed.reset({ touch: [] });
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  assert.deepEqual([feed.done, feed.partial], [true, false]);
  assert.equal(await feed.more(), false);
  assert.equal(s.calls.length, 0);
});

test('첫 쪽부터 다시 받는 중의 more()([더 불러오기]): 받는 중으로 보이고 다시 받기가 끝난 뒤 한 번만 이어 받음(요청이 겹치지 않음), 다시 받기가 실패하면 이어 받지 않고 "더 불러오지 못함"으로도 보이지 않음(검토 cursor2.mjs)', async () => {
  const { feed, s } = start({ limit: 2 });
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  w = feed.reset({ touch: [] });
  assert.equal(feed.resetting, true);
  const m1 = feed.more();
  const m2 = feed.more();
  assert.equal(feed.loadingMore, true, '누른 것이 받는 중으로 보임');
  await tick();
  assert.ok(!s.calls.some((c) => /cursor=/.test(c.path)), '다시 받는 동안 다음 쪽을 부르지 않음');
  s.take(/counts=1/).reject(new Error('down'));
  await assert.rejects(w);
  await tick();
  assert.deepEqual([await m1, await m2], [false, false], '다시 받기가 실패하면 기다린 [더 불러오기]도 false');
  assert.deepEqual([feed.failed, feed.resetting, feed.loadingMore], [false, false, false]);
  assert.equal(s.calls.length, 0, '실패한 뒤 다음 쪽을 보내지 않음');
  // 다시 받기가 되면 기다린 누름을 한 번 이어 받아요
  w = feed.reset({ touch: [] });
  const m4 = feed.more();
  const m5 = feed.more();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  await tick();
  const next = s.take(/cursor=c1/);
  assert.equal(s.calls.length, 0, '두 번 눌러도 한 번만');
  next.resolve({ rooms: [room(3, 80)], next: 'c2', hasMore: true });
  assert.deepEqual([await m4, await m5], [true, true]);
  assert.deepEqual([feed.failed, feed.resetting, feed.loadingMore], [false, false, false]);
  assert.deepEqual(ids(feed), [1, 2, 3]);
  // 다시 받기가 끝까지 받은 목록이면 이어 받지 않고 받는 중 표시도 내려요
  w = feed.reset({ touch: [] });
  const m3 = feed.more();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: null, hasMore: false, counts: NO_COUNTS });
  await w;
  assert.equal(await m3, false);
  assert.equal(feed.loadingMore, false);
  await tick();
  assert.ok(!s.calls.some((c) => /cursor=/.test(c.path)));
  for (const c of s.calls.splice(0)) c.resolve({ rooms: [] });
  await tick();
  // 다음 쪽을 받는 중에 새로고침이 시작되고 그 새로고침이 실패해도 다음 쪽 실패로 보이지 않음
  const { feed: f2, s: s2 } = start({ limit: 2 });
  w = f2.reset();
  s2.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  const m = f2.more();
  const page = s2.take(/cursor=c1/);
  w = f2.reset({ touch: [] });
  page.resolve({ rooms: [room(3, 80)], next: 'c2', hasMore: true });
  s2.take(/counts=1/).reject(new Error('down'));
  await m;
  await assert.rejects(w);
  assert.equal(f2.failed, false);
});

test('첫 쪽에 있던 방이 아래로 내려간 뒤 다시 받기(사건 하나, touch): 이어 받아 건너뛴 구간의 그 방을 ids= 로 물어 정렬 자리에 넣음(검토 resume.mjs)', async () => {
  const counts = { home: 1, channel: 1, dm: 0, bySpace: { 1: { unread: 1, waiting: 0 } } };
  for (const endDone of [false, true]) {
    const { feed, s } = start({ limit: 2 });
    let w = feed.reset();
    s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 1 }), room(2, 90)], next: 'c1', hasMore: true, counts });
    await w;
    w = feed.more();
    s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(4, 70)], next: 'c2', hasMore: true });
    await w;
    w = feed.more();
    s.take(/cursor=c2$/).resolve({ rooms: [room(5, 60), room(6, 50)], next: endDone ? null : 'c3', hasMore: !endDone });
    await w;
    // 방 1 의 마지막 글(100)이 지워져 서버 순서로 3·4 사이(75)로 내려감
    w = feed.reset({ touch: [1] });
    s.take(/counts=1/).resolve({ rooms: [room(2, 90), room(3, 80)], next: 'c1b', hasMore: true, counts });
    await w;
    await tick();
    assert.equal(feed.left(1), false, '다시 묻는 동안은 빠진 방으로 보지 않음(기억해 둔 방 모습을 버리지 않게)');
    const ask = s.take(/ids=/);
    assert.equal(ask.path, '/api/rooms?ids=1');
    ask.resolve({ rooms: [room(1, 75, { unread: 1 })] });
    await tick();
    assert.deepEqual(ids(feed), [2, 3, 1, 4, 5, 6], endDone ? '끝까지 받았던 목록' : '덜 받은 목록');
    assert.equal(feed.rooms.find((r) => r.id === 1).unread, 1);
    assert.deepEqual([feed.done, feed.partial], endDone ? [true, false] : [false, true]);
    if (endDone) {
      assert.equal(await feed.more(), false);
      assert.equal(s.calls.length, 0);
    } else {
      assert.equal(feed.live(1).home, 1, '배지는 서버 counts 그대로(방 1 을 두 번 세거나 빼지 않음)');
      w = feed.more();
      const n = s.take(/cursor=/);
      assert.equal(n.path, '/api/rooms?dmSpaces=1&limit=2&cursor=c3');
      n.resolve({ rooms: [room(7, 40)], next: null, hasMore: false });
      await w;
      assert.deepEqual(ids(feed), [2, 3, 1, 4, 5, 6, 7]);
    }
  }
});

test('full 다시 받기(다시 연결·당겨서 새로고침·↻)는 이어 받지 않고 첫 쪽 끝부터 다시 내려감, 목록에 없는 touch 방(다른 기기에서 보관을 풂)은 ids= 로 물어 넣음', async () => {
  const { feed, s } = start({ limit: 2 });
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  w = feed.more();
  s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(4, 70)], next: null, hasMore: false });
  await w;
  assert.equal(feed.done, true);
  // 끊긴 사이 방 9(시각 75)가 3·4 사이에 들어감: 다시 연결 뒤 첫 쪽 끝부터 다시 내려가 받아요
  w = feed.reset({ full: true });
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  assert.deepEqual([feed.done, feed.partial], [false, true]);
  await tick();
  s.take(/ids=3,4$/).resolve({ rooms: [room(3, 80), room(4, 70)] });
  await tick();
  w = feed.more();
  s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(9, 75), room(4, 70)], next: null, hasMore: false });
  await w;
  assert.deepEqual(ids(feed), [1, 2, 3, 9, 4]);
  assert.equal(feed.done, true);
  // 다른 기기에서 보관을 푼 방 8(시각 72): 그 방 사건으로 다시 받으면(touch) 이어 받되 목록에 없는 그 방을 물어 넣어요
  w = feed.reset({ touch: [8] });
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: NO_COUNTS });
  await w;
  await tick();
  s.take(/ids=8$/).resolve({ rooms: [room(8, 72)] });
  await tick();
  assert.deepEqual(ids(feed), [1, 2, 3, 9, 8, 4]);
  assert.deepEqual([feed.done, feed.partial], [true, false]);
  assert.equal(s.calls.length, 0);
});

test('사건에서 온 touch 없는 다시 받기(알림·워크스페이스 바뀜·열쇠·폰 화면 복귀)는 이어 받아 끝까지 받은 목록이 끝까지 받은 채, "불러오는 중"·[더 불러오기]가 다시 나오지 않음', async () => {
  const { feed, s } = start({ limit: 2 });
  const shots = [];
  const counts = { home: 0, channel: 0, dm: 0, bySpace: {} };
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts });
  await w;
  w = feed.more();
  s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(4, 70)], next: null, hasMore: false });
  await w;
  assert.deepEqual([feed.done, feed.partial], [true, false]);
  const { feed: f2 } = { feed };
  // 그리는 때마다 상태를 남겨 깜빡임(덜 받음·받는 중)이 한 번이라도 보였는지 봐요
  const look = () => shots.push([feed.partial, feed.loadingMore]);
  w = f2.reset();
  look();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts });
  await w;
  look();
  await tick();
  look();
  s.take(/ids=3,4$/).resolve({ rooms: [room(3, 80), room(4, 70)] });
  await tick();
  look();
  assert.deepEqual([feed.done, feed.partial], [true, false]);
  assert.ok(shots.every(([partial, loading]) => !partial && !loading), JSON.stringify(shots));
  assert.deepEqual(ids(feed), [1, 2, 3, 4]);
  assert.equal(await feed.more(), false, '이미 있는 쪽을 다시 받지 않음');
  assert.equal(s.calls.length, 0);
});

test('첫 쪽 구간 정리로 빠진 방을 묻지 못하면 지난 줄을 그대로 두고(조용히 빠지지 않음) 잠시 뒤 그 방만 다시 물어 서버 값으로, 빠졌거나 보관한 touch 방은 묻지 않음', async () => {
  const counts = { home: 1, channel: 1, dm: 0, bySpace: { 1: { unread: 1, waiting: 0 } } };
  const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms));
  const { feed, s } = start({ limit: 2, recheckDelay: 5 });
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 1 }), room(2, 90)], next: 'c1', hasMore: true, counts });
  await w;
  w = feed.more();
  s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(4, 70)], next: 'c2', hasMore: true });
  await w;
  w = feed.reset({ touch: [1] });
  s.take(/counts=1/).resolve({ rooms: [room(2, 90), room(3, 80)], next: 'c1b', hasMore: true, counts });
  await w;
  await tick();
  s.take(/ids=1$/).reject(new Error('down'));
  await tick();
  assert.ok(ids(feed).includes(1), '묻지 못해도 방 1 이 남음');
  assert.equal(feed.rooms.find((r) => r.id === 1).unread, 1);
  assert.equal(feed.left(1), false);
  assert.equal(feed.live(1).home, 1, '서버 counts 에 이미 든 방이라 두 번 세지 않음');
  // 잠시 뒤 그 방만 한 번 더 물어 지난 모습(맨 위)이 서버 자리로 맞춰져요(다음 다시 받기를 기다리지 않음)
  await wait();
  s.take(/ids=1$/).resolve({ rooms: [room(1, 75, { unread: 1 })] });
  await tick();
  assert.deepEqual(ids(feed), [2, 3, 1, 4]);
  assert.equal(feed.live(1).home, 1);
  // 보관했다고 들은 방·목록에서 빠진 방은 touch 로 와도 묻지 않아요(예: 방 접근을 거둔 뒤 refreshRooms([roomId]))
  w = feed.lookup([4]);
  await tick();
  s.take(/ids=4$/).resolve({ rooms: [room(4, 70, { archived: true })] });
  await w;
  await tick();
  assert.equal(feed.left(4), true);
  w = feed.reset({ touch: [4] });
  s.take(/counts=1/).resolve({ rooms: [room(2, 90), room(3, 80)], next: 'c1b', hasMore: true, counts });
  await w;
  await tick();
  assert.ok(!s.calls.some((c) => /ids=[\d,]*\b4\b/.test(c.path)), JSON.stringify(s.calls.map((c) => c.path)));
  for (const c of s.calls.splice(0)) c.resolve({ rooms: [] });
  feed.close();
});

test('빠진 방을 묻는 사이 새 첫 쪽을 받고 그 묻기가 실패해도 방이 빠지지 않음: 잠시 뒤 다시 물어 넣고, 계속 실패하면 지난 줄, 다시 묻기는 방마다 2번까지(검토 restore.mjs C)', async () => {
  const counts = { home: 0, channel: 0, dm: 0, bySpace: {} };
  const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms));
  for (const answer of [true, false]) {
    const { feed, s } = start({ limit: 2, recheckDelay: 5 });
    let w = feed.reset();
    s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts });
    await w;
    w = feed.more();
    s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(4, 70)], next: null, hasMore: false });
    await w;
    w = feed.reset({ touch: [1] });
    s.take(/counts=1/).resolve({ rooms: [room(2, 90), room(3, 80)], next: 'c1b', hasMore: true, counts });
    await w;
    await tick();
    const ask = s.take(/ids=1$/);
    // 묻는 사이 다른 사건으로 첫 쪽을 새로 받음
    w = feed.reset({ touch: [2] });
    s.take(/counts=1/).resolve({ rooms: [room(2, 90), room(3, 80)], next: 'c1b', hasMore: true, counts });
    await w;
    await tick();
    ask.reject(new Error('down'));
    await tick();
    assert.ok(!ids(feed).includes(1), '새 첫 쪽 뒤라 지난 줄은 바로 넣지 않음');
    await wait();
    const again = s.take(/ids=1$/);
    if (answer) {
      again.resolve({ rooms: [room(1, 75)] });
      await tick();
      assert.deepEqual(ids(feed), [2, 3, 1, 4], '잠시 뒤 다시 물어 제자리에');
      assert.equal(feed.done, true);
    } else {
      again.reject(new Error('down'));
      await tick();
      assert.ok(ids(feed).includes(1), '다시 묻기도 실패하면 지난 줄을 넣음');
      await wait();
      s.take(/ids=1$/).reject(new Error('down'));
      await tick();
      await wait();
      assert.ok(!s.calls.some((c) => /ids=/.test(c.path)), '방마다 2번까지만 다시 물음');
      assert.ok(ids(feed).includes(1));
    }
    for (const c of s.calls.splice(0)) c.resolve({ rooms: [] });
    feed.close();
  }
});

test('늦게 온 ids= 답으로 처음 넣은 방은 숫자 기준을 굳히지 않음: 다시 물은 답이나 그 뒤 쪽으로 온 줄로 맞춰 배지가 한 줄 더 세지 않음(검토 overlap.mjs [1])', async () => {
  const cnt = (h) => ({ home: h, channel: h, dm: 0, bySpace: {} });
  for (const via of ['ask', 'page']) {
    const { feed, s } = start({ limit: 2 });
    let w = feed.reset({ full: true });
    s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: cnt(0) });
    await w;
    w = feed.more();
    s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(4, 70)], next: 'c2', hasMore: true });
    await w;
    // 방 9 를 묻는 사이 첫 쪽부터 다시 받음: 새 counts 는 방 9 의 안 읽음 2 를 이미 셈
    const lk = feed.lookup([9]).catch(() => {});
    await tick();
    const ask = s.take(/ids=9$/);
    w = feed.reset({ full: true });
    s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts: cnt(2) });
    await w;
    await tick();
    for (const c of s.calls.filter((c) => /ids=/.test(c.path) && !/ids=9$/.test(c.path))) { s.calls.splice(s.calls.indexOf(c), 1); c.resolve({ rooms: [room(3, 80), room(4, 70)] }); }
    await tick();
    // 늦은 답은 그 전 값(안 읽음 1)
    ask.resolve({ rooms: [room(9, 65, { unread: 1 })] });
    await lk;
    await tick();
    assert.ok(ids(feed).includes(9));
    assert.equal(feed.live(1).home, 2, '늦은 답의 값을 기준으로 굳히지 않음');
    if (via === 'ask') {
      s.take(/ids=9$/).resolve({ rooms: [room(9, 65, { unread: 2 })] });
      await tick();
    } else {
      for (const c of s.calls.filter((c) => /ids=9$/.test(c.path))) { s.calls.splice(s.calls.indexOf(c), 1); c.reject(new Error('down')); }
      await tick();
      for (const [k, rows, nx] of [['c1', [room(3, 80), room(4, 70)], 'c2'], ['c2', [room(9, 65, { unread: 2 }), room(5, 60)], null]]) {
        if (feed.done) break;
        const m = feed.more();
        s.take(new RegExp(`cursor=${k}$`)).resolve({ rooms: rows, next: nx, hasMore: !!nx });
        await m;
        await tick();
      }
    }
    assert.equal(feed.rooms.filter((r) => r.id === 9).length, 1);
    assert.equal(feed.rooms.find((r) => r.id === 9).unread, 2);
    assert.equal(feed.live(1).home, 2, `${via}: 서버 값으로 맞춘 뒤에도 배지 2`);
    for (const c of s.calls.splice(0)) c.resolve({ rooms: [] });
    feed.close();
  }
});

test('room 없는 rooms.changed(다른 기기에서 보관을 풂)는 full 로: 끝까지 받은 목록·덜 받은 목록 모두 보관이 풀린 오래된 방이 제자리에 들어옴(검토 unarch.mjs)', async () => {
  const counts = { home: 0, channel: 0, dm: 0, bySpace: {} };
  for (const endDone of [false, true]) {
    const { feed, s } = start({ limit: 2 });
    let w = feed.reset({ full: true });
    s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts });
    await w;
    w = feed.more();
    s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(4, 70)], next: 'c2', hasMore: true });
    await w;
    w = feed.more();
    s.take(/cursor=c2$/).resolve({ rooms: [room(5, 60), room(6, 50)], next: endDone ? null : 'c3', hasMore: !endDone });
    await w;
    // 방 9(시각 65)의 보관이 풀림 → 서버 rooms.changed(room 없음) → 앱은 full 로 다시 받아요(Mac App.jsx·폰 roomListSync full)
    w = feed.reset({ full: true });
    s.take(/counts=1/).resolve({ rooms: [room(1, 100), room(2, 90)], next: 'c1', hasMore: true, counts });
    await w;
    await tick();
    for (const c of s.calls.splice(0)) c.resolve({ rooms: [room(3, 80), room(4, 70), room(5, 60), room(6, 50)].filter((r) => new RegExp(`\\b${r.id}\\b`).test(c.path.split('ids=')[1] || '')) });
    await tick();
    assert.deepEqual([feed.done, feed.partial], [false, true], '첫 쪽 끝부터 다시 내려감');
    w = feed.more();
    s.take(/cursor=c1$/).resolve({ rooms: [room(3, 80), room(4, 70)], next: 'c2b', hasMore: true });
    await w;
    w = feed.more();
    s.take(/cursor=c2b$/).resolve({ rooms: [room(9, 65), room(5, 60)], next: 'c3b', hasMore: true });
    await w;
    w = feed.more();
    s.take(/cursor=c3b$/).resolve({ rooms: [room(6, 50)], next: endDone ? null : 'c4', hasMore: !endDone });
    await w;
    assert.deepEqual(ids(feed), [1, 2, 3, 4, 9, 5, 6], endDone ? '끝까지 받았던 목록' : '덜 받은 목록');
    assert.equal(feed.done, endDone);
  }
});

test('ids= 답이 "구성원이 아님"인 방은 서버가 알려 준 몫만큼 숫자에서 빠짐(화면이 짐작한 값뿐이면 그대로)', async () => {
  const { feed, s } = start();
  let w = feed.reset();
  s.take(/counts=1/).resolve({ rooms: [room(1, 100, { unread: 2 }), room(2, 90), room(3, 80)], next: 'c3', hasMore: true, counts: cnt(5) });
  await w;
  // 1 은 첫 쪽(counts 와 같은 응답)의 줄: 나중에 ids= 가 "없음"이라 하면 그 몫(2)을 빼요
  let a = feed.lookup([1]);
  await tick();
  s.take(/ids=1$/).resolve({ rooms: [] });
  await a;
  assert.equal(feed.live(1).home, 3);
  // 화면이 만든 줄(새 방, 서버 몫 모름)이 없음으로 빠지면 숫자는 그대로
  feed.edit((l) => [...l, room(9, 500, { unread: 1 })]);
  assert.equal(feed.live(1).home, 4);
  a = feed.lookup([9]);
  await tick();
  s.take(/ids=9$/).resolve({ rooms: [] });
  await a;
  assert.equal(feed.live(1).home, 3);
  // left(): 기억해 둔 방 모습을 버릴 방(검토 L8). 목록에 있다가 빠진 방·ids= 가 보관·없음이라 한 방만, 아직 받지 않은 방은 아님
  feed.edit((l) => l.filter((r) => r.id !== 2)); // 나감
  assert.deepEqual([feed.left(1), feed.left(2), feed.left(9), feed.left(3), feed.left(77)], [true, true, true, false, false]);
  feed.edit((l) => [...l, room(2, 90)]); // 다시 들어옴
  assert.equal(feed.left(2), false);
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
  assert.match(side, /if \(wheelOnce\.current\(event\.timeStamp, moreReady && event\.deltaY > 0 && !event\.ctrlKey && /);
  const chats = readFileSync(new URL('../../mobile/src/ui/Chats.jsx', import.meta.url), 'utf8');
  assert.match(chats, /if \(more && !more\.loading && !more\.failed && nearListEnd\(el, prev\)\) moreRows\(\);/);
  // 폰 짧은 목록: 끝에서 손가락을 위로 밀 때(y 가 줄어듦)만, 아래로 당김(새로고침, y 가 늚)은 부르지 않음
  assert.match(chats, /if \(pushY\.current == null \|\| y == null \|\| pushY\.current - y <= 24\) return;/);
  assert.match(chats, /onTouchStart=\{pushStart\} onTouchMove=\{pushMove\} onScroll=\{nearEnd\}/);
});

test('Mac 굴림: 트랙패드 관성으로 끝에서 굴림 사건이 이어져도 몸짓 하나에 한 번만 받고, 300ms 쉬면 새 몸짓', () => {
  const once = wheelGesture(300);
  // 몸짓 1: 0ms 부터 16ms 마다 관성 굴림(받는 중이라 조건이 거짓인 사건, 받은 뒤 다시 끝에 닿은 사건 포함)
  const fired = [];
  for (let t = 0; t <= 800; t += 16) if (once(t, t < 100 || t > 400)) fired.push(t);
  assert.deepEqual(fired, [0], '한 몸짓에 한 번');
  assert.equal(once(1000, true), false, '쉰 틈이 300ms 보다 짧으면 같은 몸짓');
  assert.equal(once(1400, true), true, '300ms 넘게 쉬면 새 몸짓');
  // 조건이 거짓인 사건만 있던 몸짓은 부르지 않았으니, 같은 몸짓에서 조건이 참이 되면 부름
  const late = wheelGesture(300);
  assert.equal(late(0, false), false);
  assert.equal(late(16, true), true);
  assert.equal(late(32, true), false);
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

test('첫 쪽 끝부터 다시 내려 받기(full)는 끊긴 사이 사건을 놓쳤을 수 있거나(다시 연결·당겨서 새로고침·띠 ↻·처음 받기) 오래된 방이 들어올 수 있을 때만(Mac·폰), 숫자만 바뀌는 사건·폰 화면 복귀는 이어 받음', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const phone = readFileSync(new URL('../../mobile/src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /return feed\.reset\(\{ touch, full \}\)/);
  assert.match(app, /typingStore\.clear\(\);\n\s*refreshRooms\(undefined, true\);/, '다시 연결(hello)');
  assert.match(app, /onRefreshRooms=\{\(\) => Promise\.all\(\[loadRooms\(undefined, true\), loadSpaces\(\)\]\)\}/, '사이드바 당겨서 새로고침·띠 ↻');
  assert.match(app, /const refreshHome = \(\) => Promise\.all\(\[loadRooms\(undefined, true\)/);
  assert.match(app, /roomFeed\.current\?\.resetting \? null : loadRooms\(undefined, true\)/);
  // 오래된 방이 들어올 수 있는 사건: room 없는 rooms.changed·spaces.changed·나에게 닿는 space.members·차단 풂·초대·공간에 더해짐, 채널 참여·초대 수락·설정의 사용자 바뀜·내 보관소 지움
  assert.match(app, /return refreshRooms\(undefined, msg\.kind === 'invited' \|\| msg\.kind === 'space_added'\);/, '그 밖의 알림은 숫자만 바뀌어 이어 받음');
  assert.match(app, /if \(msg\.type === 'spaces\.changed'\) \{\n\s*loadSpaces\(\)\.catch\(\(\) => \{\}\);\n\s*return refreshRooms\(undefined, true\);/);
  assert.match(app, /\/\/ room 없는 rooms\.changed[^\n]*\n\s*refreshRooms\(undefined, true\);\n\s*\};/);
  assert.match(app, /if \(membersTouchMe\(msg, userRef\.current\?\.id\)\) \{ refreshSpaces\(\); refreshRooms\(undefined, true\); \}/);
  assert.match(app, /refreshRooms\(undefined, true\); \/\/ 차단을 풀면/);
  assert.match(app, /pendingInvite\(\), loadRooms\(undefined, true\), loadSpaces\(\)\]\)/);
  assert.match(app, /onJoined=\{\(\) => loadRooms\(undefined, true\)/);
  // 숫자만 바뀌는 사건은 이어 받아요: 읽음·새 글·지운 작성자 정리·가입 신청·열쇠
  assert.match(app, /if \(msg\.kind === 'pending'\) \{ notify\(tNow\('nav\.app\.pending', \{ name: msg\.name \}\)\); refreshRooms\(\); \}/);
  assert.match(app, /setChatCover\(\(cover\) => \(cover === 'bookmarks' \? null : cover\)\);\n\s*refreshRooms\(\);\n\s*refreshTurn\(\);\n\s*return;/, '지운 작성자 정리');
  // 들어간 방·보관을 푼 방 한 줄은 끝까지 받은 쪽 목록에서도 ids= 로 끼워요(전에 빠진 방이면 touch 로는 묻지 않음)
  assert.match(app, /if \(roomFeed\.current\?\.mode === 'paged' && !roomsRef\.current\.some\(\(r\) => r\.id === roomId\)\) roomFeed\.current\.lookup\(\[roomId\]\)/);
  assert.match(phone, /if \(action\.soon\) soon\(action\.rid \? \[action\.rid\] : undefined, action\.full\);/);
  assert.match(phone, /if \(membersTouchMe\(m, room\.user\?\.id\)\) soon\(undefined, true\);/);
  assert.match(phone, /paged: feed\?\.mode === 'paged' \}\);/);
  assert.match(phone, /refreshAll\(true\); \/\/ 초대 수락/);
  assert.match(readFileSync(new URL('../../mobile/src/ui/BrowseChannels.jsx', import.meta.url), 'utf8'), /void c\.refreshAll\(true\);/);
  assert.match(phone, /const \[list, myTurn\] = await refreshAll\(true\);/, '당겨서 새로고침');
  assert.match(phone, /roomFeed\.current\?\.resetting \? null : loadList\(true\)/);
  assert.match(phone, /if \(isActive\) \{ room\.foreground\(\); if \(room\.user\) refreshAll\(\); \}/, '화면 복귀는 이어 받음(끊겼으면 다시 붙을 때 hello 가 full)');
  assert.match(phone, /feed\.reset\(\{ \.\.\.\(touch \? \{ touch: \[\.\.\.touch\] \} : \{\}\), full: whole \}\)/);
});
