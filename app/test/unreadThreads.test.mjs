// 알림 목록의 새 답글 스레드(Mac·폰이 함께 씀, src/lib/unreadThreads.js): 한 번 묻기, 숨긴 것 거르기, 보이는 방의 사건만, 간격 제한.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadUnreadThreads, threadsEvent, throttle } from '../src/lib/unreadThreads.js';

test('한 번만 묻고(스레드마다 묻지 않음), 실린 원글로 미리보기, 이 기기에서 숨긴 것은 빼요', async () => {
  const asked = [];
  const api = async (method, path) => {
    asked.push(`${method} ${path}`);
    return { threads: [
      { roomId: 1, threadId: 5, unread: 2, lastId: 9, lastAt: '2026-12-04T01:00:00Z', root: { id: 5, kind: 'chat', body: '**배포** 일정을 정해요', authorName: '나' } },
      { roomId: 1, threadId: 6, unread: 1, lastId: 8, root: { id: 6, kind: 'chat', body: '', locked: 'no_key' } },
      { roomId: 2, threadId: 7, unread: 1, lastId: 7, root: { id: 7, kind: 'chat', body: '숨김' } },
    ] };
  };
  const rows = await loadUnreadThreads(api, { hidden: [{ roomId: 2, threadId: 7 }] });
  assert.deepEqual(asked, ['GET /api/my-threads/unread']);
  assert.deepEqual(rows.map((r) => [r.roomId, r.threadId, r.unread, r.body]), [[1, 5, 2, '배포 일정을 정해요'], [1, 6, 1, '']]);
  assert.equal(rows[0].authorName, '나');
  await assert.rejects(loadUnreadThreads(async () => { throw new Error('offline'); }), /offline/, '실패는 그대로 던져 화면이 기억하지 않게');
});

test('다시 읽을 사건: 읽음·새 답글·지움·구성원·방 목록, 방이 있는 것은 내가 볼 수 있는 방만', () => {
  const mine = (id) => id === 1;
  assert.equal(threadsEvent({ type: 'read', roomId: 1, threadId: 5 }, mine), true);
  assert.equal(threadsEvent({ type: 'read', roomId: 9 }, mine), false, '볼 수 없는 방');
  assert.equal(threadsEvent({ type: 'event', event: 'message.created', roomId: 1, data: { threadId: 5 } }, mine), true);
  assert.equal(threadsEvent({ type: 'event', event: 'message.created', roomId: 1, data: {} }, mine), false, '스레드 답글이 아님');
  assert.equal(threadsEvent({ type: 'event', event: 'message.deleted', roomId: 1 }, mine), true);
  assert.equal(threadsEvent({ type: 'rooms.changed' }, mine), true);
  assert.equal(threadsEvent({ type: 'presence', userId: 2 }, mine), false);
});

test('간격 제한: 처음은 바로, 그 뒤 간격 안의 것은 끝에 한 번, 사건이 이어져도 간격마다 한 번', () => {
  let t = 0;
  const timers = [];
  const calls = [];
  const th = throttle(() => calls.push(t), 1000, { now: () => t, set: (fn, ms) => { const x = { fn, at: t + ms }; timers.push(x); return x; }, clear: (x) => { timers.splice(timers.indexOf(x), 1); } });
  th.run();
  assert.deepEqual(calls, [0]);
  t = 100; th.run(); t = 200; th.run();
  assert.equal(timers.length, 1, '모아서 하나');
  t = 1000; timers.shift().fn();
  assert.deepEqual(calls, [0, 1000]);
  t = 1500; th.run();
  th.cancel();
  assert.equal(timers.length, 0);
  t = 2100; th.run();
  assert.deepEqual(calls, [0, 1000, 2100]);
});
