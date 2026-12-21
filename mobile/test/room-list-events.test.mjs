// 폰 방 목록: 새 글(message.created)마다 목록을 다시 받지 않고 사건 내용으로 바로 고쳐요(P3, 설계 H4b).
// 서버 방 목록과 같은 값인지 견주는 시험은 server 의존성이 필요해 test/integration/room-list-server.test.mjs 에 있어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { listAction, loadListGuarded, replayEvents } from '../src/ui/roomListSync.js';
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

test('목록 받는 동안 온 새 글·읽음은 응답 위에 다시 적용하고, 응답이 이미 담은 글은 두 번 세지 않음(다시 받기를 이어 가지 않음)', async () => {
  const ME = 7;
  const base = () => [{ id: 1, joined: true, unread: 0, mentions: 0, activeAt: 'a', updatedAt: 'a', last: { id: 10 } }, { id: 2, joined: true, unread: 4, mentions: 1, activeAt: 'b', updatedAt: 'b', last: { id: 20 } }];
  const msg = (rid, id, extra = {}) => ({ type: 'created', rid, watching: false, data: { id, kind: 'chat', authorId: 5, createdAt: 'z', meta: {}, ...extra } });
  const run = async (journalNow, responseRooms) => {
    const journal = [];
    let again = 0; let result;
    await loadListGuarded({
      fetchAll: async () => { journal.push(...journalNow); return responseRooms; }, journal: () => journal, shown: (r) => r,
      commit: (data, list) => { result = list; }, again: () => { again += 1; }, userId: ME,
    });
    return { result, again };
  };
  // 응답이 만들어진 뒤에 온 글: 응답 위에 더함
  let r = await run([msg(1, 30)], base());
  assert.equal(r.result.find((x) => x.id === 1).unread, 1);
  assert.equal(r.again, 0);
  // 응답이 이미 담고 있는 글(마지막 글 번호가 같거나 더 큼): 두 번 세지 않음
  r = await run([msg(1, 30)], base().map((x) => (x.id === 1 ? { ...x, unread: 1, last: { id: 30 } } : x)));
  assert.equal(r.result.find((x) => x.id === 1).unread, 1);
  // 그 뒤의 읽음도 순서대로
  r = await run([msg(2, 31), { type: 'read', roomId: 2, lastId: 31 }], base());
  assert.deepEqual([r.result.find((x) => x.id === 2).unread, r.result.find((x) => x.id === 2).mentions], [0, 0]);
  assert.equal(r.again, 0);
  // 다시 적용할 수 없는 사건(스레드 댓글·판정 요청)은 한 번 더 받게 함
  assert.equal((await run([msg(1, 32, { threadId: 5 })], base())).again, 1);
  assert.equal((await run([msg(1, 33, { kind: 'decision_request' })], base())).again, 1);
  // 받기 전에 온 사건은 쓰지 않음
  const journal = [msg(1, 40)];
  let wrote;
  await loadListGuarded({ fetchAll: async () => base(), journal: () => journal, shown: (x) => x, commit: (d, l) => { wrote = l; }, again: () => assert.fail(), userId: ME });
  assert.equal(wrote.find((x) => x.id === 1).unread, 0);
  // 받지 못하면 아무것도 쓰지 않고 던짐
  await assert.rejects(loadListGuarded({ fetchAll: async () => { throw new Error('down'); }, journal: () => [], shown: (x) => x, commit: () => assert.fail(), again: () => assert.fail(), userId: ME }));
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

test('읽음 기록을 다시 적용할 때 읽은 자리보다 뒤의 글이 응답에 이미 있으면 0 으로 지우지 않고 한 번 더 받음', () => {
  const ME = 7;
  const at = (n) => `2026-12-21T09:00:0${n}.000Z`;
  const msg = (id, n) => ({ id, roomId: 1, kind: 'chat', authorId: 3, createdAt: at(n), meta: {}, body: 'x' });
  // 응답: A(10)·B(11)를 셌고 마지막 글은 11. 받는 동안 A 까지 읽음이 닿고(lastId 10) B 가 새 글로 기록됨
  const resp = () => [{ id: 1, joined: true, unread: 2, mentions: 0, activeAt: at(1), last: { id: 11, kind: 'chat' } }];
  for (const journal of [
    [{ type: 'read', roomId: 1, lastId: 10 }, { type: 'created', rid: 1, data: msg(11, 1), watching: false }],
    [{ type: 'created', rid: 1, data: msg(11, 1), watching: false }, { type: 'read', roomId: 1, lastId: 10 }],
  ]) {
    const out = replayEvents(resp(), journal, ME);
    assert.equal(out.list[0].unread, 2, 'B 까지 지우지 않음');
    assert.equal(out.refetch, true);
  }
  // 읽은 자리가 마지막 글 이후면 0 으로
  const done = replayEvents(resp(), [{ type: 'read', roomId: 1, lastId: 11 }], ME);
  assert.deepEqual([done.list[0].unread, done.refetch], [0, false]);
});

test('겹친 목록 받기: 늦게 끝난 옛 응답이 새 응답을 덮지 않고 마지막에 시작한 받기의 응답만 씀', async () => {
  const { latestListRead } = await import('../../app/src/lib/latest.js');
  const read = latestListRead();
  const gates = []; const wrote = [];
  const start = (name) => loadListGuarded({ read, fetchAll: () => new Promise((resolve) => gates.push(() => resolve([name]))), journal: () => [], shown: (d) => d,
    commit: (d, list) => wrote.push(list[0]), again: () => {}, userId: 1 });
  const first = start('old');
  const second = start('new');
  await Promise.resolve(); await Promise.resolve();
  gates[1](); await second; // 새 받기가 먼저 끝남
  gates[0](); await first; // 옛 받기는 늦게 끝남
  assert.deepEqual(wrote, ['new']);
});
