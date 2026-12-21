// 방 목록의 새 글 반영(src/lib/roomListEvents.js)이 Mac 의 옛 인라인 로직(App.jsx 에서 옮기기 전)과 같은 결과를 내는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMessageCreated, byRecent, recentAt, updateNeedsList } from '../src/lib/roomListEvents.js';
import { bumpsRoom, liveLast } from '../src/lib/roomItems.js';
import { mentionsMe } from '../src/lib/mentions.js';

// 옮기기 전 App.jsx 의 message.created 목록 반영(그대로 복사한 기준). 서버와 어긋나던 두 곳만 일부러 고쳤어요:
// 들어가지 않은 방은 서버처럼 마지막 글이 없고(joined), 이미 판정이 끝난 요청 글(data.decision)은 열린 요청 수에 넣지 않아요.
const oldRecentAt = (r) => String(r.activeAt ?? r.updatedAt ?? '');
const oldByRecent = (a, b) => oldRecentAt(b).localeCompare(oldRecentAt(a));
const oldApply = (list, roomId, data, userId) => list.map((r) => {
  if (r.id !== roomId) return r;
  const mine = data.authorId === userId;
  const counts = r.joined && !mine && !['decision', 'system'].includes(data.kind);
  return {
    ...r,
    updatedAt: bumpsRoom(data.kind) ? data.createdAt : r.updatedAt,
    ...(bumpsRoom(data.kind) && r.activeAt !== undefined ? { activeAt: data.createdAt } : {}),
    unread: counts ? (r.unread || 0) + 1 : r.unread,
    mentions: counts && mentionsMe(data.meta, userId, data.authorId) ? (r.mentions || 0) + 1 : r.mentions,
    openRequests: data.kind === 'decision_request' && data.targetUserId === userId && !data.decision ? (r.openRequests || 0) + 1 : r.openRequests,
    last: r.joined && ['chat', 'question', 'ai_draft', 'ai_note', 'decision'].includes(data.kind) ? liveLast(data) : r.last,
  };
}).sort(oldByRecent);

const ME = 7;
const day = (n) => `2026-12-${String(n).padStart(2, '0')}T09:00:00.000Z`;
const rooms = () => [
  { id: 1, joined: true, title: 'a', unread: 2, mentions: 1, openRequests: 0, activeAt: day(3), updatedAt: day(3), last: { kind: 'chat', body: '옛 글', createdAt: day(3) } },
  { id: 2, joined: true, title: 'b', unread: 0, activeAt: day(5), updatedAt: day(5), last: null },
  { id: 3, joined: false, title: 'c', unread: 0, activeAt: day(4), updatedAt: day(4), last: null },
  { id: 4, joined: true, title: 'd', unread: 1, mentions: 0, openRequests: 1, updatedAt: day(2), last: null }, // activeAt 없는 옛 서버
];
const msg = (extra = {}) => ({ id: 90, kind: 'chat', authorId: 3, authorName: '나래', authorIsAi: false, body: '**안녕** 하세요', createdAt: day(9), meta: {}, ...extra });

test('Mac 의 옛 인라인 로직과 같은 결과(종류·글쓴이·멘션·요청·방 조합 전부)', () => {
  const kinds = ['chat', 'question', 'ai_draft', 'ai_note', 'decision', 'decision_request', 'system', 'game'];
  const metas = [{}, { mentions: [ME] }, { mentionAll: true }, { mentions: [3] }];
  let n = 0;
  for (const kind of kinds) for (const authorId of [ME, 3]) for (const meta of metas) for (const targetUserId of [undefined, ME, 3]) for (const decision of [undefined, { outcome: 'approve' }]) for (const roomId of [1, 2, 3, 4, 99]) {
    const data = msg({ kind, authorId, meta, targetUserId, decision });
    assert.equal(JSON.stringify(applyMessageCreated(rooms(), roomId, data, ME)), JSON.stringify(oldApply(rooms(), roomId, data, ME)), `${kind} ${authorId} ${JSON.stringify(meta)} ${targetUserId} ${roomId}`);
    n += 1;
  }
  assert.equal(n, 1920);
  assert.deepEqual([...rooms()].sort(byRecent).map((r) => r.id), [...rooms()].sort(oldByRecent).map((r) => r.id));
  assert.equal(recentAt({ updatedAt: 'u' }), 'u');
  // 같은 시각이면 서버(active_at DESC, id DESC)처럼 방 번호가 큰 방이 위
  assert.deepEqual([{ id: 1, activeAt: 'x' }, { id: 3, activeAt: 'x' }, { id: 2, activeAt: 'x' }].sort(byRecent).map((r) => r.id), [3, 2, 1]);
});

test('새 글이 온 방은 위로 오고 안 읽음·멘션·내게 온 요청이 서버 규칙대로 늘어남', () => {
  const next = applyMessageCreated(rooms(), 1, msg({ meta: { mentions: [ME] } }), ME);
  assert.equal(next[0].id, 1);
  assert.deepEqual([next[0].unread, next[0].mentions, next[0].activeAt], [3, 2, day(9)]);
  assert.equal(next[0].last.body, '**안녕** 하세요');
  // 내 글, 판정 결과 줄, 안내 줄은 안 읽음으로 세지 않음. 안내 줄은 순서·마지막 글도 그대로
  assert.equal(applyMessageCreated(rooms(), 1, msg({ authorId: ME }), ME).find((r) => r.id === 1).unread, 2);
  assert.equal(applyMessageCreated(rooms(), 1, msg({ kind: 'decision' }), ME).find((r) => r.id === 1).unread, 2);
  const system = applyMessageCreated(rooms(), 1, msg({ kind: 'system' }), ME);
  assert.deepEqual(system.map((r) => r.id), [2, 3, 1, 4]);
  assert.equal(system.find((r) => r.id === 1).last.body, '옛 글');
  // 들어가지 않은 방은 안 읽음 0 그대로
  assert.equal(applyMessageCreated(rooms(), 3, msg(), ME).find((r) => r.id === 3).unread, 0);
  // 내게 온 판정 요청은 열린 요청 수만 올리고 마지막 글은 그대로
  const req = applyMessageCreated(rooms(), 4, msg({ kind: 'decision_request', targetUserId: ME }), ME).find((r) => r.id === 4);
  assert.deepEqual([req.openRequests, req.unread, req.last, req.activeAt], [2, 2, null, undefined]);
});

test('차단한 사람의 글은 목록을 바꾸지 않고, 스레드 댓글은 따라가는 스레드의 남의 댓글만 안 읽음에 더함', () => {
  const base = rooms();
  assert.equal(applyMessageCreated(base, 1, msg({ blockedByViewer: true, body: '' }), ME), base);
  // 스레드 댓글: 마지막 글·순서는 그대로
  const reply = (extra) => msg({ threadId: 50, ...extra });
  const follow = applyMessageCreated(rooms(), 1, reply({ followers: [ME] }), ME);
  assert.deepEqual(follow.map((r) => r.id), rooms().map((r) => r.id));
  assert.equal(follow.find((r) => r.id === 1).unread, 3);
  assert.equal(follow.find((r) => r.id === 1).last.body, '옛 글');
  assert.equal(follow.find((r) => r.id === 1).mentions, 1);
  assert.equal(applyMessageCreated(rooms(), 1, reply({ followers: [8] }), ME).find((r) => r.id === 1).unread, 2); // 따라가지 않는 스레드
  assert.equal(applyMessageCreated(rooms(), 1, reply({ followers: [8], meta: { mentions: [ME] } }), ME).find((r) => r.id === 1).unread, 3); // 불린 댓글
  assert.equal(applyMessageCreated(rooms(), 1, reply({ followers: [ME], authorId: ME }), ME).find((r) => r.id === 1).unread, 2); // 내 댓글
  assert.equal(applyMessageCreated(rooms(), 1, reply({ followers: [ME], blockedByViewer: true }), ME).find((r) => r.id === 1).unread, 2);
  assert.equal(applyMessageCreated(rooms(), 1, reply({ followers: [ME] }), ME, { watching: true }).find((r) => r.id === 1).unread, 2); // 그 스레드를 보는 중
  assert.equal(applyMessageCreated(rooms(), 3, reply({ followers: [ME] }), ME).find((r) => r.id === 3).unread, 0); // 들어가지 않은 방
});

test('이미 판정된 요청 글·들어가지 않은 방·미리보기 글 번호(고치거나 지운 글을 알아보는 데 씀)', () => {
  const closed = applyMessageCreated(rooms(), 4, msg({ kind: 'decision_request', targetUserId: ME, decision: { outcome: 'approve' } }), ME).find((r) => r.id === 4);
  assert.equal(closed.openRequests, 1);
  assert.equal(closed.unread, 2); // 안 읽은 글로는 셈
  const notJoined = applyMessageCreated(rooms(), 3, msg(), ME).find((r) => r.id === 3);
  assert.equal(notJoined.last, null);
  assert.equal(notJoined.unread, 0);
  assert.equal(applyMessageCreated(rooms(), 1, msg(), ME).find((r) => r.id === 1).last.id, 90);
  const bot = applyMessageCreated(rooms(), 1, msg({ authorIsAi: true, authorBotAlias: '도우미', svcName: 'CI 지킴이' }), ME).find((r) => r.id === 1).last;
  assert.deepEqual([bot.authorBotAlias, bot.svcName, bot.authorIsAi], ['도우미', 'CI 지킴이', true]);
});

test('고침·삭제 알아보기: 내용이 그대로인 고침(투표·마감·봇 상태)은 다시 받지 않고, 본문 고침·삭제·판 번호를 모를 때만 받음', () => {
  const row = { unread: 0, last: { id: 9, bodyRev: 1 } };
  assert.equal(updateNeedsList(row, { id: 9, bodyRev: 1 }), false);
  assert.equal(updateNeedsList(row, { id: 9, bodyRev: 2 }), true);
  assert.equal(updateNeedsList(row, { id: 9, bodyRev: 1, deleted: true }), true);
  assert.equal(updateNeedsList(row, { id: 8, bodyRev: 5 }), false); // 미리보기가 아닌 글
  assert.equal(updateNeedsList(row, { id: 9 }), true); // 옛 서버: 판 번호가 없음
  assert.equal(updateNeedsList({ unread: 0, last: { id: 9 } }, { id: 9, bodyRev: 1 }), true); // 판 번호를 모르는 옛 목록
  assert.equal(updateNeedsList({ ...row, unread: 2 }, { id: 3, bodyRev: 0 }), true); // 안 읽은 글이 있는 방
  assert.equal(updateNeedsList(undefined, { id: 9 }), false);
  // 실시간 새 글의 미리보기도 판 번호를 실어 둬요
  assert.equal(applyMessageCreated(rooms(), 1, msg({ bodyRev: 0 }), ME).find((r) => r.id === 1).last.bodyRev, 0);
});
