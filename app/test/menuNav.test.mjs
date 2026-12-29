import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextMenuIndex } from '../src/lib/menuNav.js';

test('메뉴 키 이동: 아래·위는 돌아가고, Home·End 는 양 끝', () => {
  assert.equal(nextMenuIndex(3, -1, 'ArrowDown'), 0);
  assert.equal(nextMenuIndex(3, 0, 'ArrowDown'), 1);
  assert.equal(nextMenuIndex(3, 2, 'ArrowDown'), 0);
  assert.equal(nextMenuIndex(3, -1, 'ArrowUp'), 2);
  assert.equal(nextMenuIndex(3, 0, 'ArrowUp'), 2);
  assert.equal(nextMenuIndex(3, 1, 'ArrowUp'), 0);
  assert.equal(nextMenuIndex(3, 1, 'Home'), 0);
  assert.equal(nextMenuIndex(3, 1, 'End'), 2);
  assert.equal(nextMenuIndex(0, -1, 'ArrowDown'), -1);
  assert.equal(nextMenuIndex(3, 1, 'x'), 1);
});
