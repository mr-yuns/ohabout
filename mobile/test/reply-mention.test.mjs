// 답장할 때 답한 사람·봇을 입력칸 앞에 @로 넣기(Mac 과 같은 replyMentionOf, 2026-12-13 소유자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replyCancelPatch, replyMentionPatch } from '../src/ui/roomDraft.js';

const members = [
  { userId: 1, name: '나주인', ai: 'claude', aiMentionStatus: 'online' },
  { userId: 2, name: '이동료', ai: 'codex', aiMentionStatus: 'online' },
];

test('채널: 사람 글 답장은 @이름, 봇 글 답장은 @봇 이름과 고른 봇 자리', () => {
  const pp = replyMentionPatch({ text: '', aiPicks: [] }, { authorId: 2 }, members, 1);
  assert.deepEqual([pp.text, pp.aiPicks, pp.autoMention.token], ['@이동료 ', [], '이동료']);
  const p = replyMentionPatch({ text: '', aiPicks: [] }, { authorId: 2, authorIsAi: true }, members, 1);
  assert.equal(p.text, '@이동료님의 봇 ');
  assert.deepEqual(p.aiPicks, [{ userId: 2, name: '이동료', start: 0, end: 8 }]);
  assert.deepEqual(replyMentionPatch({ text: '@이동료 안녕', aiPicks: [] }, { authorId: 2 }, members, 1), {});
});

test('다이렉트 메시지는 사람을 넣지 않고 봇만, 내 글이면 없음', () => {
  assert.deepEqual(replyMentionPatch({ text: '', aiPicks: [] }, { authorId: 2 }, members, 1, { dm: true }), {});
  assert.equal(replyMentionPatch({ text: '', aiPicks: [] }, { authorId: 1, authorIsAi: true }, members, 1, { dm: true }).text, '@나주인님의 봇 ');
  assert.deepEqual(replyMentionPatch({ text: '', aiPicks: [] }, { authorId: 1 }, members, 1), {});
});

test('방 화면: 답장에서만 넣고 스레드를 열 때는 넣지 않음(2026-12-14 소유자 결정)', () => {
  const src = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(src, /draft\.edit\(\{ replyTo: x, askTo: null, \.\.\.replyMentionPatch\(/);
  assert.doesNotMatch(src, /threadMentioned/);
  assert.equal(src.match(/replyMentionPatch\(/g).length, 1);
});

test('손대지 않은 자동 @: 다른 글에 답하면 바뀌고, 답장을 취소하면 지워짐(Mac 과 같음)', () => {
  const a = replyMentionPatch({ text: '', aiPicks: [] }, { authorId: 2 }, members, 1);
  const b = replyMentionPatch(a, { authorId: 2, authorIsAi: true }, members, 1);
  assert.equal(b.text, '@이동료님의 봇 ');
  assert.deepEqual(replyCancelPatch(b), { replyTo: null, autoMention: null, text: '', aiPicks: [] });
  assert.deepEqual(replyCancelPatch({ ...b, text: '@이동료님의 봇 고마워요' }), { replyTo: null, autoMention: null });
  assert.match(readFileSync(new URL('../src/ui/Composer.jsx', import.meta.url), 'utf8'), /draft\.edit\(replyCancelPatch\(draft\.snapshot\(\)\)\)/);
});
