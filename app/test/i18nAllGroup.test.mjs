// ALL_GROUP(Task 4.4a): 저장되는 값은 '전체' 그대로이고, 화면 이름은 사전 키(nav.allGroups)로 보는 사람의 언어로 나와요.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_GROUP, cleanChatGroups } from '../core/settings.mjs';
import { groupNameProblem } from '../src/lib/chatGroups.js';
import { createI18n, getLocale, setLocale } from '../core/i18n/index.mjs';

const before = getLocale();
afterEach(() => setLocale(before));

test("저장되는 값은 '전체' 그대로이고, 같은 번호의 그룹은 저장하지 않아요", () => {
  assert.equal(ALL_GROUP, '전체');
  assert.deepEqual(cleanChatGroups([{ id: ALL_GROUP, name: 'x', roomIds: [] }, { id: 'g1', name: 'Team', roomIds: [] }]).map((g) => g.id), ['g1']);
});

test('화면 이름: ko 는 전체, en 은 All (사전 키)', () => {
  assert.equal(createI18n('ko').t('nav.allGroups'), '전체');
  assert.equal(createI18n('en').t('nav.allGroups'), 'All');
});

test('그룹 이름으로 쓸 수 없는 말: 저장 id 와 지금 언어의 [전체] 칩 이름', () => {
  setLocale('ko');
  assert.notEqual(groupNameProblem([], '전체'), '');
  setLocale('en');
  assert.notEqual(groupNameProblem([], 'All'), '');
  assert.equal(groupNameProblem([], 'Team'), '');
});
