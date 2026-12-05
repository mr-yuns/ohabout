import test from 'node:test';
import assert from 'node:assert/strict';
import { imageAttachment, preloadImage, sniffImageBytes } from '../src/ui/imagePreview.js';

test('이미지 첨부는 MIME 플래그가 빠진 예전 파일도 이름으로 찾습니다', () => {
  assert.equal(imageAttachment({ name: '사진', image: true }), true);
  assert.equal(imageAttachment({ name: 'photo.JPG', mime: 'application/octet-stream' }), true);
  assert.equal(imageAttachment({ name: 'animation.gif', mime: '' }), true);
  assert.equal(imageAttachment({ name: 'notes.pdf', mime: 'application/pdf' }), false);
});

test('이미지 미리보기는 복호화한 바이트의 실제 시그니처만 blob으로 그립니다', () => {
  assert.equal(sniffImageBytes(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(sniffImageBytes(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), 'image/gif');
  assert.equal(sniffImageBytes(Uint8Array.from([0x25, 0x50, 0x44, 0x46])), null);
});

test('원본이 비었거나 읽지 못하면 미리보기 교체가 실패하고, 읽은 뒤 decode() 만 실패하면 그대로 바꿔 끼워요(fix-review)', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Image', previous);
    else delete globalThis.Image;
  });
  class LoadedImage {
    set src(value) { queueMicrotask(() => value === 'unreadable' ? this.onerror() : this.onload()); }
  }
  globalThis.Image = class extends LoadedImage {
    async decode() { throw new Error('decode failed'); }
  };
  await preloadImage('broken'); // onload 는 됐고 decode() 만 실패: <img> 가 그릴 수 있어 바꿔 끼워요
  await assert.rejects(preloadImage(''));
  globalThis.Image = LoadedImage;
  await assert.rejects(preloadImage('unreadable'));
  await preloadImage('valid');
});
