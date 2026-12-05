import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampCrop, cropArea } from '../src/lib/profiles.js';

const V = 240;

test('처음에는 짧은 변이 틀에 맞고, 가운데 정사각형이 잘립니다', () => {
  const dims = { w: 1200, h: 800 }; // 가로 사진
  const s = V / 800;
  const pos = clampCrop(dims, 1, (V - 1200 * s) / 2, 0, V);
  assert.deepEqual(cropArea(pos, V), { sx: 200, sy: 0, side: 800 });
});

test('사진이 틀을 늘 덮도록 끄는 범위를 막습니다', () => {
  const dims = { w: 1200, h: 800 };
  const left = clampCrop(dims, 1, 500, 500, V); // 오른쪽·아래로 너무 끔
  assert.deepEqual(cropArea(left, V), { sx: 0, sy: 0, side: 800 });
  const right = clampCrop(dims, 1, -5000, -5000, V); // 왼쪽·위로 너무 끔
  assert.deepEqual(cropArea(right, V), { sx: 400, sy: 0, side: 800 });
});

test('키우면 더 작은 영역을 고르고, 그 영역도 사진 안에 있습니다', () => {
  const dims = { w: 800, h: 800 };
  const a = cropArea(clampCrop(dims, 2, -9999, -9999, V), V);
  assert.equal(a.side, 400);
  assert.equal(a.sx + a.side, 800);
  assert.equal(a.sy + a.side, 800);
});
