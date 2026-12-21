// 폰 방 목록: 새 글(message.created)마다 목록을 다시 받지 않고 사건 내용으로 바로 고쳐요(P3, 설계 H4b).
// 서버 방 목록과 같은 값인지 견주는 시험은 server 의존성이 필요해 test/integration/room-list-server.test.mjs 에 있어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { listAction } from '../src/ui/roomListSync.js';
import { clearReadSent, readDone, readKey, readSentOf, sendRead, onReadDone, onReadStale, setThreadView, threadViewNow } from '../src/ui/roomRead.js';
import { applyMessageCreated } from '../../app/src/lib/roomListEvents.js';

const rooms = () => [{ id: 1, joined: true, unread: 0, last: { id: 10 } }, { id: 2, joined: true, unread: 3, last: { id: 20 } }];
const ctx = (extra = {}) => ({ rooms: rooms(), view: null, backgrounded: false, missed: new Set(), ...extra });
const created = (roomId, data = {}) => ({ type: 'event', event: 'message.created', roomId, data: { id: 99, roomId, kind: 'chat', authorId: 5, createdAt: '2026-12-01T00:00:00.000Z', ...data } });

test('새 글: 다시 받지 않고 바로 고치고, 목록에 없는 방은 한 번만 다시 받음(보관한 방은 글마다 받지 않음)', () => {
  const c = ctx();
  const hit = listAction(created(1), c);
  assert.equal(hit.soon, false);
  assert.deepEqual([hit.apply.rid, hit.apply.watching], [1, false]);
  const miss = ctx();
  assert.equal(listAction(created(7), miss).soon, true);
  assert.equal(listAction(created(7), miss).soon, false); // 계속 없는 방
  assert.equal(listAction(created(7), miss).apply, null);
  assert.equal(listAction({ type: 'event', event: 'member.changed', roomId: 7, data: {} }, miss).soon, true); // 목록이 바뀔 만한 사건이면 다시 받고 기억을 지움
  assert.equal(listAction(created(7), miss).soon, true);
});

test('고침·판정·읽음: message.updated 는 안 읽은 방이나 미리보기 글일 때만, decision.created 는 늘, 내가 보낸 읽음은 건너뜀', () => {
  const upd = (roomId, id, extra = {}) => ({ type: 'event', event: 'message.updated', roomId, data: { id, ...extra } });
  const revRooms = () => [{ id: 1, joined: true, unread: 0, last: { id: 10, bodyRev: 2 } }, { id: 2, joined: true, unread: 3, last: { id: 20, bodyRev: 0 } }];
  assert.equal(listAction(upd(1, 5), ctx()).soon, false); // 읽은 방의 다른 글
  assert.equal(listAction(upd(2, 5), ctx()).soon, true); // 안 읽은 글이 있는 방
  assert.equal(listAction(upd(1, 10), ctx()).soon, true); // 판 번호를 모르는 옛 목록·옛 서버는 안전하게 다시 받음
  assert.equal(listAction(upd(1, 10, { bodyRev: 2 }), ctx({ rooms: revRooms() })).soon, false); // 투표·봇 상태처럼 내용이 그대로인 고침
  assert.equal(listAction(upd(1, 10, { bodyRev: 3 }), ctx({ rooms: revRooms() })).soon, true); // 본문 고침
  assert.equal(listAction(upd(1, 10, { bodyRev: 2, deleted: true }), ctx({ rooms: revRooms() })).soon, true); // 삭제
  assert.equal(listAction({ type: 'event', event: 'decision.created', roomId: 1, data: {} }, ctx()).soon, true);
  clearReadSent();
  const read = (roomId, lastId, extra = {}) => ({ type: 'read', roomId, lastId, ...extra });
  assert.equal(listAction(read(1, 50), ctx()).soon, true); // 다른 기기에서 읽음
  sendRead(readKey(1), 50, async () => {}, () => {});
  assert.equal(listAction(read(1, 50), ctx()).soon, false); // 이 폰이 보낸 읽음
  assert.equal(listAction(read(1, 60), ctx()).soon, true);
  assert.equal(listAction(read(1, 50, { all: true }), ctx()).soon, true);
  assert.equal(listAction(read(2, 5, { threadId: 9 }), ctx()).soon, true);
  sendRead(readKey(2, 9), 5, async () => {}, () => {});
  assert.equal(listAction(read(2, 5, { threadId: 9 }), ctx()).soon, true); // 방에 안 읽음이 남아 있으면 스레드 읽음은 다시 받음
  assert.equal(listAction(read(1, 5, { threadId: 10 }), ctx()).soon, true); // 이 폰이 안 보낸 스레드 읽음
  clearReadSent();
});

test('읽음 보내기: 실패하면 기억을 되돌리고, 닿으면 목록에 알림', async () => {
  clearReadSent();
  await sendRead(readKey(3), 7, () => Promise.reject(new Error('x')), () => assert.fail());
  assert.equal(readSentOf(3), 0);
  const got = [];
  const off = onReadDone((...a) => got.push(a));
  await sendRead(readKey(3), 7, async () => {}, () => readDone(3, undefined, true, 7));
  off();
  assert.equal(readSentOf(3), 7);
  assert.deepEqual(got, [[3, undefined, true, 7]]);
  clearReadSent();
});

test('스레드를 맨 아래까지 보는 중(앞에 있을 때)에만 그 스레드의 새 댓글을 안 읽음으로 세지 않음', () => {
  const reply = created(1, { threadId: 40, followers: [7] });
  const view = (atEnd) => ({ roomId: 1, threadId: 40, atEnd });
  const apply = (c) => { const a = listAction(reply, c).apply; return applyMessageCreated(c.rooms, a.rid, a.data, 7, { watching: a.watching }).find((r) => r.id === 1).unread; };
  assert.equal(apply(ctx({ view: view(true) })), 0); // 보는 중
  assert.equal(apply(ctx({ view: view(false) })), 1); // 위로 올려 옛 댓글을 보는 중
  assert.equal(apply(ctx({ view: view(true), backgrounded: true })), 1); // 앱이 뒤에 있음
  assert.equal(apply(ctx({ view: { roomId: 1, threadId: 41, atEnd: true } })), 1); // 다른 스레드
  assert.equal(apply(ctx()), 1);
  const off = setThreadView(() => ({ roomId: 1, threadId: 40, atEnd: true }));
  assert.equal(threadViewNow().threadId, 40);
  off();
  assert.equal(threadViewNow(), null);
});

test('읽음 요청이 실패했는데 그 사이 다른 기기의 읽음을 보낸 것으로 알고 건너뛰었다면 한 번 다시 받게 알림', async () => {
  clearReadSent();
  let stale = 0;
  const off = onReadStale(() => { stale += 1; });
  let fail;
  const pending = sendRead(readKey(5), 90, () => new Promise((_, reject) => { fail = reject; }), () => {});
  assert.equal(listAction({ type: 'read', roomId: 5, lastId: 80 }, ctx()).soon, false); // 건너뜀
  fail(new Error('network'));
  await pending;
  assert.equal(stale, 1);
  assert.equal(readSentOf(5), 0);
  // 건너뛴 적이 없으면 알리지 않음
  const again = sendRead(readKey(5), 91, () => Promise.reject(new Error('x')), () => {});
  await again;
  assert.equal(stale, 1);
  off();
  clearReadSent();
});

// 받는 동안 온 고침을 받은 결과 위에 다시 얹는 일·겹친 받기에서 마지막 받기만 쓰는 일은 이제 roomFeed(@app/lib/roomFeed.js, Mac 과 같음)가 해요.
// 시험은 app/test/roomFeed.test.mjs 의 '받는 동안 온 고침'·'늦게 온 답' 시험이에요.
test('쪽으로 받는 중(설계 H4c): 목록에 없는 방의 새 글은 다시 받지 않고 그 방만 ids= 로 묻고(한 번만), 방 사건은 그 방만 다시 물음', () => {
  const miss = ctx({ partial: true });
  const first = listAction(created(7), miss);
  assert.deepEqual([first.soon, first.lookup, first.apply], [false, 7, null]);
  assert.equal(listAction(created(7), miss).lookup, null, '계속 없는 방(보관한 방 등)은 글마다 묻지 않음');
  // 아는 방의 새 글은 예전처럼 바로 고침
  assert.equal(listAction(created(1), ctx({ partial: true })).apply.rid, 1);
  // 받지 않은 방에 들어감·방이 바뀜: 그 방을 묻고, 숫자를 맞추려 다시 받되 그 방만 다시 물음(rid)
  const joined = listAction({ type: 'event', event: 'member.changed', roomId: 9, data: {} }, ctx({ partial: true }));
  assert.deepEqual([joined.soon, joined.rid, joined.lookup], [true, 9, 9]);
  const known = listAction({ type: 'event', event: 'room.changed', roomId: 2, data: {} }, ctx({ partial: true }));
  assert.deepEqual([known.soon, known.rid, known.lookup], [true, 2, null]);
  // 끝까지 받았거나 옛 서버: 예전처럼 목록을 다시 받음
  assert.deepEqual([listAction(created(7), ctx()).soon, listAction(created(7), ctx()).lookup], [true, null]);
  // 목록 전체에 걸친 사건은 rid 없이(뒤쪽 줄을 모두 다시 물음)
  assert.deepEqual([listAction({ type: 'rooms.changed' }, ctx()).soon, listAction({ type: 'rooms.changed' }, ctx()).rid], [true, null]);
  // 한 방만 가리키는 목록 사건은 그 방만(검토 MEDIUM 5): 다른 기기의 즐겨찾기·알림 끄기, 바뀐 방 한 줄, 지운 방
  assert.deepEqual([listAction({ type: 'room.prefs', roomId: 4, favorite: true }, ctx()).soon, listAction({ type: 'room.prefs', roomId: 4 }, ctx()).rid], [true, 4]);
  assert.equal(listAction({ type: 'rooms.changed', room: { id: 6, archived: true } }, ctx()).rid, 6);
  assert.equal(listAction({ type: 'rooms.changed', removed: 8, deleted: true }, ctx()).rid, 8);
  assert.equal(listAction({ type: 'hello' }, ctx()).rid, null, 'hello·spaces.changed·blocks.changed 는 모두');
});

test('오래된 방이 목록에 들어올 수 있는 사건은 full(첫 쪽 끝부터 다시): hello·spaces.changed·blocks.changed·room 없는 rooms.changed, 숫자만 바뀌는 사건은 이어 받음', () => {
  const full = (m, c = ctx()) => listAction(m, c).full;
  assert.equal(full({ type: 'hello' }), true);
  assert.equal(full({ type: 'spaces.changed' }), true);
  assert.equal(full({ type: 'blocks.changed' }), true);
  assert.equal(full({ type: 'rooms.changed' }), true, '보관 바꿈·공간 되살리기·다시 열기(서버가 room 없이 보냄)');
  assert.equal(full({ type: 'rooms.changed', room: { id: 6, archived: false } }), false);
  assert.equal(full({ type: 'rooms.changed', removed: 8, deleted: true }), false);
  assert.equal(full({ type: 'room.prefs', roomId: 4 }), false);
  assert.equal(full({ type: 'read', roomId: 1, lastId: 5 }), false);
  assert.equal(full({ type: 'event', event: 'member.changed', roomId: 9, data: {} }), false);
  // 끝까지 받은 쪽 목록(paged, partial 아님)에서도 목록에 없는 방에 들어감·보관 풂은 그 방을 ids= 로 물어요
  const done = ctx({ paged: true });
  assert.equal(listAction({ type: 'event', event: 'member.changed', roomId: 9, data: {} }, done).lookup, 9);
  assert.equal(listAction({ type: 'rooms.changed', room: { id: 9, archived: false } }, done).lookup, 9);
  assert.equal(listAction({ type: 'rooms.changed', room: { id: 9, archived: true } }, done).lookup, null, '보관한 방은 묻지 않음');
  assert.equal(listAction({ type: 'rooms.changed', room: { id: 1, archived: false } }, done).lookup, null, '목록에 있는 방은 묻지 않음');
  assert.equal(listAction({ type: 'event', event: 'member.changed', roomId: 9, data: {} }, ctx()).lookup, null, '옛 서버(쪽 없음)는 묻지 않음');
});
