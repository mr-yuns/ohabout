// 답장할 때 답한 사람·봇을 입력칸 앞에 @로 넣기(Mac 과 같은 replyMentionOf, 2026-12-13 소유자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replyMentionPatch } from '../src/ui/roomDraft.js';

const members = [
  { userId: 1, name: '나주인', ai: 'claude', aiMentionStatus: 'online' },
  { userId: 2, name: '이동료', ai: 'codex', aiMentionStatus: 'online' },
];

test('채널: 사람 글 답장은 @이름, 봇 글 답장은 @봇 이름과 고른 봇 자리', () => {
  assert.deepEqual(replyMentionPatch({ text: '', aiPicks: [] }, { authorId: 2 }, members, 1), { text: '@이동료 ', aiPicks: [] });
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

test('방 화면: 답장과 스레드 열기에서 같은 함수를 씀', () => {
  const src = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(src, /draft\.edit\(\{ replyTo: x, askTo: null, \.\.\.replyMentionPatch\(/);
  assert.match(src, /threadMentioned\.current === threadId/);
});
