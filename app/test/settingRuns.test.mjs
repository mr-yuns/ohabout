// 대화의 설정 바꿈 줄 묶기(DM-131): 같은 사람이 5분 안에 이어서 바꾼 채널 설정은 한 줄, 공개 범위는 늘 따로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingRuns } from '../src/lib/settingRuns.js';

const at = (min) => new Date(Date.UTC(2026, 11, 23, 5, min)).toISOString();
const line = (id, event, min = 0, authorId = 1, meta = {}) => ({ id, kind: 'system', authorId, authorName: '나주인', createdAt: at(min), meta: { event, ...meta } });
const chat = (id, min = 0) => ({ id, kind: 'chat', authorId: 1, createdAt: at(min) });
const heads = (list) => [...settingRuns(list).heads].map(([id, r]) => [id, r.list.map((m) => m.id), r.count]);

test('이어서 바꾼 설정은 한 묶음, 하나뿐이면 그대로', () => {
  assert.deepEqual(heads([chat(1), line(2, 'flow', 1), line(3, 'link', 2), line(4, 'history_visible', 6), chat(5, 7)]), [[2, [2, 3, 4], 3]]);
  assert.deepEqual(heads([line(2, 'flow'), chat(3), line(4, 'link')]), []);
});

test('같은 설정을 껐다 켠 것은 하나로 세요', () => {
  assert.deepEqual(heads([line(1, 'flow'), line(2, 'flow', 1), line(3, 'link', 1)]), [[1, [1, 2, 3], 2]]);
});

test('다른 사람·5분 넘음·날짜 줄(null)·관리자 줄에서 끊겨요', () => {
  assert.deepEqual(heads([line(1, 'flow'), line(2, 'link', 0, 2)]), []);
  assert.deepEqual(heads([line(1, 'flow'), line(2, 'link', 6)]), []);
  assert.deepEqual(heads([line(1, 'flow'), null, line(2, 'link')]), []);
  assert.deepEqual(heads([line(1, 'flow'), line(2, 'question_context', 0, 1, { by: 'admin' }), line(3, 'link')]), []);
});

test('공개 범위는 묶지 않고, 앞뒤 설정이 이어지는 것도 끊지 않아요', () => {
  const r = settingRuns([line(1, 'question_context'), line(2, 'visibility'), line(3, 'history_visible')]);
  assert.deepEqual([...r.inside], [[1, 1], [3, 1]]);
  assert.equal(r.inside.has(2), false);
});

test('들어옴·나감, 단계, 합의 줄은 설정이 아니에요', () => {
  assert.deepEqual(heads([line(1, 'member_join'), line(2, 'member_leave'), line(3, 'stage'), line(4, 'direction')]), []);
});
