// 작은 칸에 그릴 그림을 미리 줄이는 크기(lib/tinyPic.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { tinyPic, tinySize } from '../src/lib/tinyPic.js';

test('칸을 꽉 채우는 가장 작은 크기로 줄이고, 칸보다 작은 그림은 그대로', () => {
  const cell = { w: 68, h: 52 };
  assert.deepEqual(tinySize({ w: 1206, h: 2622 }, cell), { w: 68, h: 148 }, '세로로 긴 화면은 너비에 맞춤');
  assert.deepEqual(tinySize({ w: 2560, h: 800 }, cell), { w: 166, h: 52 }, '가로로 긴 화면은 높이에 맞춤');
  assert.equal(tinySize({ w: 60, h: 40 }, cell), null);
  assert.equal(tinySize({ w: 0, h: 0 }, cell), null, '크기를 모르는 그림');
});

test('줄이지 못하면 원본을 그대로 씀', async (t) => {
  const kept = [globalThis.window, globalThis.Image];
  t.after(() => { [globalThis.window, globalThis.Image] = kept; });
  globalThis.window = { devicePixelRatio: 2 };
  globalThis.Image = class { decode() { return Promise.reject(new Error('broken')); } };
  assert.equal(await tinyPic('data:broken', { w: 34, h: 26 }), 'data:broken');
});
