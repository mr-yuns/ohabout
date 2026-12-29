import test from 'node:test';
import assert from 'node:assert/strict';
import { authorOf, legacyBotAuthor, fetchReplySource, peekReplySource, replyable, replyHead } from '../src/ui/replyHead.js';

test('글쓴이 이름: 봇 글은 봇 이름(별칭, 없으면 "○○님의 봇")으로 씁니다', () => {
  assert.equal(authorOf({ authorName: '박밥' }), '박밥');
  assert.equal(authorOf({ authorName: '박밥', authorIsAi: true }), '박밥님의 봇');
  assert.equal(authorOf({ authorName: '박밥', authorIsAi: true }, { botAlias: '도우미' }), '도우미', '별칭이 있으면 별칭');
  assert.equal(authorOf({}), '알 수 없음');
});

test('답장 머리: "인용 답장 · ○○" 과 원문 한 줄, 받지 못한 원문은 눌러 볼 수 있고 지운 원문은 누를 수 없습니다', () => {
  assert.deepEqual(replyHead({ authorName: '박밥', body: '첫 줄\n\n둘째   줄' }), { who: '인용 답장 · 박밥', text: '첫 줄 둘째 줄', open: true });
  assert.deepEqual(replyHead({ authorName: '박밥', authorIsAi: true, body: '요약' }), { who: '인용 답장 · 박밥님의 봇', text: '요약', open: true });
  assert.deepEqual(replyHead({ authorName: '최캐롤', deleted: true, body: '' }), { who: '인용 답장 · 최캐롤', text: '삭제된 메시지예요.', open: false });
  assert.deepEqual(replyHead({ authorName: '최캐롤', locked: 'gone', body: '' }), { who: '답장', text: '삭제된 메시지예요.', open: false });
  assert.equal(replyHead({ authorName: '최캐롤', locked: 'waiting', body: '' }, '메시지를 기다리는 중').text, '메시지를 기다리는 중');
  assert.deepEqual(replyHead(null), { who: '답장', text: '답장한 원문 보기', open: true });
});

test('답장 원문은 방·글마다 한 번만 받고, 실패하면 다음에 다시 받습니다', async () => {
  const calls = [];
  let fail = true;
  const room = { api: async (method, path) => { calls.push(`${method} ${path}`); if (fail) throw new Error('끊김'); return { message: { id: 6, body: '그랬어요?' } }; } };
  await assert.rejects(fetchReplySource(room, 2, 6));
  assert.equal(peekReplySource(room, 2, 6), undefined);
  fail = false;
  const [a, b] = await Promise.all([fetchReplySource(room, 2, 6), fetchReplySource(room, 2, 6)]);
  assert.equal(a, b);
  assert.equal(a.body, '그랬어요?');
  assert.equal(peekReplySource(room, 2, 6), a);
  await fetchReplySource(room, 2, 6);
  assert.deepEqual(calls, ['GET /api/rooms/2/messages/6', 'GET /api/rooms/2/messages/6']);
  assert.equal(peekReplySource({ api: room.api }, 2, 6), undefined, '다른 로그인과는 나누지 않음');
});

test('답장할 수 있는 글: 방 본문의 지우거나 잠기지 않은 글만(메뉴와 밀어 답장하기가 같이 씀)', () => {
  assert.equal(replyable({ id: 1, kind: 'chat' }), true);
  assert.equal(replyable({ id: 1, kind: 'question' }), true);
  assert.equal(replyable({ id: 1, kind: 'chat', threadId: 9 }), false, '스레드 댓글');
  assert.equal(replyable({ id: 1, kind: 'chat', deleted: true }), false);
  assert.equal(replyable({ id: 1, kind: 'chat', locked: 'waiting' }), false);
  assert.equal(replyable({ id: 1, kind: 'system' }), false);
  assert.equal(replyable(null), false);
});

test('답장 머리: 답장을 쓴 뒤에 원문이 고쳐졌으면 "원문이 수정됨"(edited), 고친 뒤에 단 답장이면 없음', () => {
  const reply = { id: 9, createdAt: '2026-11-29T03:01:00.000Z' };
  const source = { authorName: '박밥', body: '고친 원문', editedAt: '2026-11-29T03:02:00.000Z' };
  assert.deepEqual(replyHead(source, '', reply), { who: '인용 답장 · 박밥', text: '고친 원문', open: true, edited: true });
  assert.equal(replyHead({ ...source, editedAt: '2026-11-29T03:00:30.000Z' }, '', reply).edited, undefined);
  assert.equal(replyHead({ ...source, editedAt: undefined }, '', reply).edited, undefined);
  assert.equal(replyHead(source).edited, undefined, '답장 글을 모르면 표시하지 않음');
  assert.equal(replyHead({ ...source, deleted: true }, '', reply).edited, undefined, '지운 원문은 "삭제된 메시지예요."');
});

test('답장 머리 원문 한 줄: AI 투표·사다리 블록은 JSON 대신 "[투표 제안]"으로 보입니다', () => {
  const body = '점심 투표예요.\n```ohabout-activity\n{"kind":"poll","question":"점심","options":["국밥","피자"]}\n```';
  const head = replyHead({ authorName: '박밥', authorIsAi: true, body });
  assert.equal(head.text, '점심 투표예요. [투표 제안]');
  assert.doesNotMatch(head.text, /ohabout-activity|"kind"/);
});

test('옛 서비스 봇이 쓴 옛 글: 서버의 authorBot 만 보고 "옛 서비스 봇" 표시(Mac 과 같은 규칙, 구성원 줄은 보지 않음)', () => {
  assert.equal(legacyBotAuthor({ authorBot: true }), true);
  assert.equal(legacyBotAuthor({ authorName: '알림' }), false);
  assert.equal(legacyBotAuthor({ authorName: '박밥', authorIsAi: true }), false); // 사람의 봇은 옛 서비스 봇이 아님
  assert.equal(legacyBotAuthor(null), false);
});
