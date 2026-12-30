// ↑ 로 마지막 글 고치기(묶음 4)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canUpEdit, upEditKey, upEditTarget } from '../src/lib/upEdit.js';

// 수정은 보낸 뒤 5분까지만이라(core/editRule.mjs) 시험의 글은 모두 지금(NOW) 1분 전에 보낸 것으로 둡니다.
const NOW = Date.parse('2026-11-29T03:00:00.000Z');
const AT = new Date(NOW - 60e3).toISOString();
const sent = (list) => list.map((m) => ({ createdAt: AT, ...m }));

test('↑ 키: 입력칸이 비었을 때 꾸밈 키 없이만, ⌥↑(방 이동)·조합 중·목록이 열림·질문 모드는 아님', () => {
  const up = { key: 'ArrowUp' };
  assert.equal(upEditKey(up, { empty: true }), true);
  assert.equal(upEditKey(up, { empty: false }), false);
  assert.equal(upEditKey({ ...up, altKey: true }, { empty: true }), false);
  assert.equal(upEditKey({ ...up, metaKey: true }, { empty: true }), false);
  assert.equal(upEditKey({ ...up, shiftKey: true }, { empty: true }), false);
  assert.equal(upEditKey({ ...up, isComposing: true }, { empty: true }), false);
  assert.equal(upEditKey(up, { empty: true, asking: true }), false);
  assert.equal(upEditKey(up, { empty: true, listOpen: true }), false);
  assert.equal(upEditKey({ key: 'ArrowDown' }, { empty: true }), false);
});

test('고칠 글: 끝에서부터 내 일반 글·질문, 지운 글·풀지 못한 글·보내는 중·남의 글·AI 글은 건너뜀', () => {
  const list = sent([
    { id: 1, kind: 'chat', authorId: 1, body: '첫 글' },
    { id: 2, kind: 'question', authorId: 1, body: '질문' },
    { id: 3, kind: 'chat', authorId: 2, body: '남의 글' },
    { id: 4, kind: 'chat', authorId: 1, deleted: true },
    { id: 5, kind: 'chat', authorId: 1, locked: 'waiting' },
    { id: 6, kind: 'ai_draft', authorId: 1, authorIsAi: true },
    { id: null, kind: 'chat', authorId: 1, pending: 'sending' },
  ]);
  assert.equal(upEditTarget(list, 1, NOW).id, 2);
  assert.equal(upEditTarget(list, 2, NOW).id, 3);
  assert.equal(upEditTarget(list, 9, NOW), null);
  assert.equal(upEditTarget([], 1, NOW), null);
  // 의도 바뀜(메시지 수정 규칙 A): 예전에는 내가 확인해 올린 AI 노트도 ↑ 로 고쳤지만, 이제 AI 가 쓴 글은 사람이 고칠 수 없습니다(메뉴의 [수정]과 같게).
  assert.equal(canUpEdit({ id: 7, kind: 'ai_note', authorId: 1, authorIsAi: true, createdAt: AT }, 1, NOW), false);
  assert.equal(canUpEdit({ id: 8, kind: 'chat', authorId: 1, authorIsAi: true, createdAt: AT }, 1, NOW), false);
});

test('↑ 고치기: 보낸 지 5분 안의 글만(서버 시각 기준 now), 5분 지난 내 글은 열지 않음', () => {
  const older = { id: 1, kind: 'chat', authorId: 7, body: '더 예전', createdAt: new Date(NOW - 9 * 60e3).toISOString() };
  const old = { id: 2, kind: 'chat', authorId: 7, body: '예전', createdAt: new Date(NOW - 5 * 60e3).toISOString() };
  const fresh = { id: 3, kind: 'chat', authorId: 7, body: '방금', createdAt: new Date(NOW - 4 * 60e3).toISOString() };
  assert.equal(canUpEdit(fresh, 7, NOW), true);
  assert.equal(canUpEdit(old, 7, NOW), false);
  // 마지막 내 글이 5분을 넘겼으면 그 앞의(더 오래된) 글도 열지 않습니다.
  assert.equal(upEditTarget([older, old], 7, NOW), null);
  assert.equal(upEditTarget([older, old, fresh], 7, NOW), fresh);
  // 이 Mac 의 시계가 늦어도 서버 시각(now)으로 봅니다: 서버 기준 6분이 지났으면 열지 않음.
  assert.equal(canUpEdit(fresh, 7, NOW + 2 * 60e3), false);
  // 보낸 시각을 모르는 글은 열지 않습니다(서버가 거절할 글을 열지 않게).
  assert.equal(canUpEdit({ ...fresh, createdAt: undefined }, 7, NOW), false);
});

test('↑ 고치기: 투표·사다리 글은 건너뛰고 그 앞의 내 글을 엶', async () => {
  const { upEditTarget } = await import('../src/lib/upEdit.js');
  const [plain, poll, ladder] = sent([
    { id: 1, kind: 'chat', authorId: 7, body: '보통 글' },
    { id: 2, kind: 'chat', authorId: 7, body: '', meta: { poll: { question: 'q', options: ['a', 'b'] } } },
    { id: 3, kind: 'chat', authorId: 7, body: '', meta: { ladder: { players: ['가', '나'], results: ['당첨', '꽝'] } } },
  ]);
  assert.equal(upEditTarget([plain, poll, ladder], 7, NOW), plain);
});

test('고치기를 열면 커서가 글 끝에 있고, 칸보다 긴 글이면 그 끝줄이 보임(메시지·메모장). 되살린 글은 누른 자리 그대로', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/components/Message.jsx'), /placed\.current = true; e\.target\.setSelectionRange\(e\.target\.value\.length, e\.target\.value\.length\); if \(!reopened\) e\.target\.scrollTop = e\.target\.scrollHeight; \}/);
  // 메모장은 칸이 글 길이만큼 자라 안에서 구르지 않아요: 누른 자리(없으면 글 끝)에 커서
  assert.match(read('../src/components/DayBook.jsx'), /const n = at\.current \?\? box\.current\.value\.length;[\s\S]{0,80}setSelectionRange\(n, n\);/);
});
