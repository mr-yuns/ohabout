// 입력칸에 글자를 칠 때 방 전체가 다시 그려지지 않게(2026-12 최적화 2차, 폰 #1·#12)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roomDraft } from '../src/ui/roomDraft.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('글자를 쳐도 보낼 글 상자(outbox)는 같은 값이라 outbox 만 고른 구독은 다시 그리지 않아요', () => {
  const draft = roomDraft({ epoch: 1 }, 1, 9);
  const before = draft.snapshot().outbox;
  let calls = 0;
  const off = draft.subscribe(() => { calls++; });
  draft.edit({ text: 'h' });
  draft.edit({ text: 'he' });
  draft.update({ error: '' });
  assert.equal(calls, 3, '초안 구독은 그대로 알림');
  assert.equal(draft.snapshot().outbox, before, 'outbox 는 같은 정체(Object.is)');
  off();
});

test('RoomScreen: outbox 만 구독하고, 글 줄에 넘기는 값·처리 함수는 늘 같은 정체', () => {
  const src = read('../src/ui/RoomScreen.jsx');
  assert.match(src, /const outboxOf = useCallback\(\(\) => draft\.snapshot\(\)\.outbox, \[draft\]\);/);
  assert.match(src, /useSyncExternalStore\(draft\.subscribe, outboxOf, outboxOf\)/);
  assert.doesNotMatch(src, /useSyncExternalStore\(draft\.subscribe, draft\.snapshot/);
  const row = src.slice(src.indexOf('<Message\n'), src.indexOf('/>', src.indexOf('<Message\n')));
  assert.doesNotMatch(row, /mine=\{\{/, 'mine 을 그릴 때마다 새 객체로 만들지 않아요');
  assert.doesNotMatch(row, /on[A-Z]\w*=\{\(/, '처리 함수를 그 자리에서 만들지 않아요');
  assert.match(src, /const MINE = \[/);
});

test('RoomScreen: 돌아올 자리는 스크롤이 멈춘 뒤에만 재요(스크롤마다 elementFromPoint 하지 않음)', () => {
  const src = read('../src/ui/RoomScreen.jsx');
  const onScroll = src.slice(src.indexOf('const onScroll = (e) => {'), src.indexOf('const toBottom'));
  assert.doesNotMatch(onScroll, /document\.elementFromPoint/);
  assert.match(onScroll, /setTimeout\(\(\) => savePosition\(el\), SAVE_POS_MS\)/);
});

test('Markdown 은 memo 라 같은 글은 다시 나누지 않아요(Mac·폰 공용)', () => {
  const src = read('../../app/src/lib/markdown.jsx');
  assert.match(src, /export const Markdown = memo\(MarkdownBody\);/);
});
