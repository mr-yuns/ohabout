// 알림 목록의 새 답글 스레드(Mac·폰이 함께 씀, src/lib/unreadThreads.js): 한 번 묻기, 숨긴 것 거르기, 보이는 방의 사건만, 간격 제한.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadUnreadThreads, threadsEvent, throttle } from '../src/lib/unreadThreads.js';
import { threadTitle } from '../src/lib/myThreads.js';
import { t } from '../core/i18n/index.mjs';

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

test('지운 원글은 본문 대신 지웠다고 알려요: 스레드 목록과 같은 말', async () => {
  const rows = await loadUnreadThreads(async () => ({ threads: [
    { roomId: 1, threadId: 5, unread: 2, root: { id: 5, deleted: true, body: '' } }, { roomId: 1, threadId: 6, unread: 1, root: { id: 6, kind: 'chat', body: '안녕' } }, { roomId: 1, threadId: 7, unread: 1, root: { id: 7, concealed: true, body: '' } },
  ] }));
  assert.deepEqual(rows.map((r) => threadTitle(r, t)), ['삭제된 메시지', '안녕', t('chat.msg.blocked')]);
  for (const p of ['../src/components/AlertsList.jsx', '../../mobile/src/ui/Activity.jsx']) assert.match(readFileSync(new URL(p, import.meta.url), 'utf8'), /threadTitle\((item|th), t\)/, p);
});

test('다시 읽을 사건: 읽음·새 답글·지움·구성원·방 목록, 방이 있는 것은 내가 볼 수 있는 방만', () => {
  const mine = (id) => id === 1;
  assert.equal(threadsEvent({ type: 'read', roomId: 1, threadId: 5 }, mine), true);
  assert.equal(threadsEvent({ type: 'read', roomId: 9 }, mine), false, '볼 수 없는 방');
  assert.equal(threadsEvent({ type: 'event', event: 'message.created', roomId: 1, data: { threadId: 5 } }, mine), true);
  assert.equal(threadsEvent({ type: 'event', event: 'message.created', roomId: 1, data: {} }, mine), false, '스레드 답글이 아님');
  // 서버는 지운 것도 고친 것도 message.updated 로 알려요
  const updated = (data, roomId = 1) => threadsEvent({ type: 'event', event: 'message.updated', roomId, data }, mine);
  assert.equal(updated({ id: 5, deleted: true, thread: { count: 2 } }), true, '답글이 달린 원글을 지움');
  assert.equal(updated({ id: 9, deleted: true, threadId: 5 }), true, '답글을 지움(새 답글 수가 줆)');
  assert.equal(updated({ id: 5, body: '고친 글', editedAt: '2026-12-26T00:00:00Z', thread: { count: 2 } }), true, '답글이 달린 원글을 고침');
  assert.equal(updated({ id: 9, body: '고친 답글', editedAt: '2026-12-26T00:00:00Z', threadId: 5 }), false, '답글을 고친 것은 목록에 보이지 않음');
  assert.equal(updated({ id: 8, deleted: true }), false, '스레드가 없는 글');
  assert.equal(updated({ id: 5, deleted: true, thread: { count: 2 } }, 9), false, '볼 수 없는 방');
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
