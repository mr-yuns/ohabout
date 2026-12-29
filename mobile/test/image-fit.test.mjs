// 옛 Mac 은 그림을 128KB 까지만 받아요. 큰 사진을 고르면 "128KB 이하만"이라고 돌려보내지 않고 앱이 줄여서 보내요(D-24).
import assert from 'node:assert/strict';
import test from 'node:test';
import { imageWithin } from '../src/ui/imagePreview.js';

const MAX = 128 * 1024;
const photo = (size, name = 'IMG_1.HEIC', type = 'image/heic') => new File([new Uint8Array(size)], name, { type });

test('이미 작은 그림은 그대로, 큰 그림은 상한에 드는 가장 큰 JPEG 로(이름 끝도 .jpg)', async () => {
  const small = photo(MAX, 'a.png', 'image/png');
  assert.equal(await imageWithin(small, MAX, () => assert.fail('줄이지 않음')), small);
  const tried = [];
  const got = await imageWithin(photo(4_000_000), MAX, async () => async (edge) => { tried.push(edge); return new Blob([new Uint8Array(edge > 1000 ? MAX + 1 : 90_000)], { type: 'image/jpeg' }); });
  assert.deepEqual([got.name, got.type, got.size], ['IMG_1.jpg', 'image/jpeg', 90_000]);
  assert.ok(tried.length > 1 && tried.every((x, i) => !i || x < tried[i - 1]), '큰 것부터 차례로');
});

test('풀 수 없는 그림이거나 끝내 들지 않으면 null', async () => {
  assert.equal(await imageWithin(photo(4_000_000), MAX, async () => { throw new Error('decode'); }), null);
  assert.equal(await imageWithin(photo(4_000_000), MAX, async () => async () => new Blob([new Uint8Array(MAX + 1)])), null);
  assert.equal(await imageWithin(photo(4_000_000), MAX, async () => async () => null), null);
});
