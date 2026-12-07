import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathParts } from '../src/lib/pathParts.js';

test('경로를 앞쪽 경로와 마지막 폴더 이름으로 나눔', () => {
  assert.deepEqual(pathParts('/Users/me/docs'), { dir: '/Users/me/', base: 'docs' });
  assert.deepEqual(pathParts('/Users/me/docs/'), { dir: '/Users/me/', base: 'docs' });
  assert.deepEqual(pathParts('C:\\work\\a'), { dir: 'C:\\work\\', base: 'a' });
  assert.deepEqual(pathParts('/'), { dir: '/', base: '' });
  assert.deepEqual(pathParts('docs'), { dir: '', base: 'docs' });
  assert.deepEqual(pathParts(null), { dir: '', base: '' });
});
