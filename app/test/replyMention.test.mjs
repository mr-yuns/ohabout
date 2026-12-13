// 답장할 때 답한 사람·봇을 입력칸 앞에 @로 넣기(2026-12-13 소유자 요청). Mac·폰이 같은 함수를 써요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replyMentionInsert, replyMentionOf, resolveAiMentions } from '../electron/aiMentionText.mjs';

const members = [
  { userId: 1, name: '나주인', ai: 'claude', aiMentionStatus: 'online' },
  { userId: 2, name: '이동료', ai: 'codex', aiMentionStatus: 'online' },
  { userId: 3, name: '박서준', ai: 'none' },
  { userId: 4, name: '최유나', ai: 'claude', aiMentionStatus: 'online', botOthersOff: true },
];

test('사람 글에 답장하면 그 사람, 내 글이면 없음', () => {
  assert.deepEqual(replyMentionOf({ authorId: 2, kind: 'chat' }, members, 1), { bot: false, userId: 2, name: '이동료', token: '이동료' });
  assert.equal(replyMentionOf({ authorId: 1, kind: 'chat' }, members, 1), null);
  assert.equal(replyMentionOf({ authorId: 9, kind: 'chat' }, members, 1), null); // 나간 사람
  assert.equal(replyMentionOf({ authorId: 2, kind: 'system' }, members, 1), null);
});

test('봇 글에 답장하면 그 봇(내 봇 포함), 부를 수 없는 봇은 없음', () => {
  assert.equal(replyMentionOf({ authorId: 2, authorIsAi: true }, members, 1).token, '이동료님의 봇');
  assert.equal(replyMentionOf({ authorId: 1, authorIsAi: true }, members, 1).token, '나주인님의 봇');
  assert.equal(replyMentionOf({ authorId: 3, authorIsAi: true }, members, 1), null); // 봇을 끔
  assert.equal(replyMentionOf({ authorId: 4, authorIsAi: true }, members, 1), null); // 남이 부르기를 꺼 둠
  assert.equal(replyMentionOf({ authorId: 2, authorIsAi: true, svcName: 'CI' }, members, 1), null); // 서비스 봇 글
});

test('입력칸 앞에 넣고, 이미 있으면 두며, 봇 자리는 보낼 때 그 봇으로 읽힘', () => {
  const t = replyMentionOf({ authorId: 2, authorIsAi: true }, members, 1);
  const ins = replyMentionInsert('고마워요', [], t);
  assert.equal(ins.text, '@이동료님의 봇 고마워요');
  assert.equal(ins.caret, ins.text.length);
  assert.deepEqual(resolveAiMentions(ins.text, members, ins.picks, { meId: 1 }).ids, [2]);
  assert.equal(replyMentionInsert(ins.text, ins.picks, t), null);
  const p = replyMentionInsert('', [], replyMentionOf({ authorId: 2 }, members, 1));
  assert.deepEqual([p.text, p.picks], ['@이동료 ', []]);
});

test('Mac 화면: 방 답장은 replyTo.mention, 스레드는 열 때 한 번 mentionTo 로 입력칸에 넣음', async () => {
  const { readFileSync } = await import('node:fs');
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('src/components/Room.jsx'), /onReply: \(m\) => setReplyTo\(\{ mention: replyMentionOf\(m, members, user\.id\)/);
  const thread = src('src/components/ThreadPanel.jsx');
  assert.match(thread, /mentionedView\.current === thread\.viewId/);
  assert.match(thread, /botAsk=\{botAsk\} mentionTo=\{mentionTo\}/);
  const composer = src('src/components/Composer.jsx');
  assert.match(composer, /if \(!target \|\| \(dm && !target\.bot\)\) return false;/);
  assert.match(composer, /if \(!insertReplyMention\(replyTo\.mention\)\) input\.current\?\.focus\(\);/);
});

test('손대지 않은 자동 @는 다른 글에 답하면 바뀌고, 무언가 쓴 뒤에는 쌓임', async () => {
  const { replyMentionUntouched } = await import('../electron/aiMentionText.mjs');
  const park = replyMentionOf({ authorId: 3 }, members, 1);
  const bot = replyMentionOf({ authorId: 2, authorIsAi: true }, members, 1);
  const a = replyMentionInsert('', [], park);
  assert.equal(a.text, '@박서준 ');
  const b = replyMentionInsert(a.text, a.picks, bot, park);
  assert.equal(b.text, '@이동료님의 봇 ');
  assert.deepEqual(resolveAiMentions(b.text + '고마워요', members, b.picks, { meId: 1 }).ids, [2]);
  const c = replyMentionInsert('@박서준 확인 부탁해요', [], bot, park);
  assert.equal(c.text, '@이동료님의 봇 @박서준 확인 부탁해요');
  assert.equal(replyMentionUntouched('@박서준 ', park), true);
  assert.equal(replyMentionUntouched('@박서준 네', park), false);
  assert.equal(replyMentionUntouched('@박서준', null), false);
});
