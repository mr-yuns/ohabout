// 작은 칸에 그릴 그림을 미리 줄이는 크기(lib/tinyPic.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { clearTiny, tinyPic, tinySize } from '../src/lib/tinyPic.js';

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
  assert.equal(await tinyPic('broken', 'data:broken', { w: 34, h: 26 }), 'data:broken');
});

test('같은 그림은 한 번만 줄이고, 실패한 그림과 비운 뒤에는 다시 줄여 봐요', async (t) => {
  const kept = [globalThis.window, globalThis.Image];
  t.after(() => { [globalThis.window, globalThis.Image] = kept; clearTiny(); });
  let tries = 0, ok = true;
  globalThis.window = { devicePixelRatio: 2 };
  globalThis.Image = class { naturalWidth = 10; naturalHeight = 10; decode() { tries += 1; return ok ? Promise.resolve() : Promise.reject(new Error('broken')); } };
  const box = { w: 34, h: 26 };
  await Promise.all([tinyPic('a', 'data:a', box), tinyPic('a', 'data:a', box)]);
  assert.equal(tries, 1);
  clearTiny(); // 계정을 바꾸면 앞 계정의 그림이 남지 않아요
  await tinyPic('a', 'data:a', box);
  assert.equal(tries, 2);
  ok = false;
  await tinyPic('b', 'data:b', box);
  await tinyPic('b', 'data:b', box);
  assert.equal(tries, 4);
});
