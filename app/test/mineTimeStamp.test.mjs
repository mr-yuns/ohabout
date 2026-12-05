// 같은 분에 이어 보낸 글 묶음은 맨 아래 글 옆에만 시각을 늘 보입니다(이슈 #7)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildItems } from '../src/lib/roomItems.js';

const at = (hh, mm, ss = 0) => new Date(2026, 10, 24, hh, mm, ss).toISOString();
let id = 0;
const msg = (createdAt, over = {}) => ({ id: ++id, kind: 'chat', authorId: 1, authorName: '나', body: 'x', createdAt, meta: {}, ...over });
const stamps = (list) => buildItems(list).filter((it) => it.type === 'msg').map((it) => it.stamp);

test('같은 분에 이어 보낸 글은 맨 아래 글에만 stamp', () => {
  assert.deepEqual(stamps([msg(at(11, 5, 1)), msg(at(11, 5, 20)), msg(at(11, 5, 59))]), [false, false, true]);
});

test('묶음 안에서 분이 바뀌면 바뀌기 직전 글과 마지막 글에 stamp', () => {
  assert.deepEqual(stamps([msg(at(11, 5)), msg(at(11, 5, 30)), msg(at(11, 6)), msg(at(11, 7))]), [false, true, true, true]);
});

test('다른 사람 글이 끼거나 날짜가 바뀌면 각자 stamp', () => {
  assert.deepEqual(stamps([msg(at(11, 5)), msg(at(11, 5, 10), { authorId: 2, authorName: '남' }), msg(at(11, 5, 20))]), [true, true, true]);
  assert.deepEqual(stamps([msg(at(23, 59, 50)), msg(new Date(2026, 10, 25, 0, 0, 5).toISOString())]), [true, true]);
});

test('한 글뿐이면 stamp', () => {
  assert.deepEqual(stamps([msg(at(9, 0))]), [true]);
});

test('내 글 시각은 stamp 줄에서 늘 보이고, 묶음 첫 글 기준(:not(.grouped))은 쓰지 않습니다', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.msg\.mine\.stamp \.msg-gutter-time \{ opacity: 1; \}/);
  assert.doesNotMatch(css, /\.msg\.mine:not\(\.grouped\) \.msg-gutter-time/);
  const src = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.match(src, /\(stamp \?\? !grouped\) \? ' stamp' : ''/);
});
