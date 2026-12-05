import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityShelfItems, activityShelfPage } from '../src/lib/roomActivity.js';

const poll = (id, extra = {}) => ({ id, meta: { poll: { question: '점심 투표', options: ['비빔밥', '수프'] } }, ...extra });
const game = (id, extra = {}) => ({ id, meta: { ladder: { title: '당번', players: ['가', '나'], results: ['월', '화'] } }, ...extra });

test('모아보기는 원문 번호와 스레드 번호를 보존하고 잠기거나 삭제·차단된 항목을 제외한다', () => {
  const messages = [poll(10, { locked: true }), game(11, { deleted: true }), poll(12, { blockedByViewer: true }),
    game(13, { concealed: true }), poll(14, { threadId: 5 }), game(15)];
  assert.deepEqual(activityShelfItems(messages).map(({ id, threadId, kind }) => [id, threadId, kind]),
    [[15, null, 'ladder'], [14, 5, 'poll']]);
});

test('투표 상태는 실제 마감 정보와 정해진 시각을 반영한다', () => {
  const base = Date.parse('2026-11-28T16:00:00Z');
  const scheduled = poll(1, { meta: { poll: { question: '순서', options: ['가', '나'], closesAt: '2026-11-28T16:00:00Z' } } });
  const manuallyClosed = poll(2, { poll: { closedAt: '2026-11-28T15:59:00Z' } });
  assert.equal(activityShelfItems([scheduled], base - 1)[0].closed, false);
  assert.equal(activityShelfItems([scheduled], base)[0].closed, true);
  assert.equal(activityShelfItems([manuallyClosed], base)[0].closed, true);
});

test('투표나 게임이 없는 페이지도 메시지 번호로 커서를 앞으로 이동한다', () => {
  assert.deepEqual(activityShelfPage({ messages: [{ id: 90 }, { id: 91 }], hasMore: true }, 92),
    { messages: [{ id: 90 }, { id: 91 }], before: 90, hasMore: true });
  assert.equal(activityShelfPage({ messages: [{ id: 90 }], hasMore: true }, 90).hasMore, false);
  assert.equal(activityShelfPage({ messages: [], hasMore: true }, 90).hasMore, false);
});

test('대화방 게임 카드도 모아 보기에 들어가고, 제목이 없으면 게임 이름', () => {
  const card = (id, title) => ({ id, meta: { game: { type: 'dice', title } }, game: { id, v: 3, status: 'running' } });
  const items = activityShelfItems([card(20, '커피 내기'), card(21, ''), poll(19)]);
  assert.deepEqual(items.map(({ id, kind, title }) => [id, kind, title]), [[21, 'game', '주사위'], [20, 'game', '커피 내기'], [19, 'poll', '점심 투표']]);
  assert.equal(items[0].game.status, 'running');
});
