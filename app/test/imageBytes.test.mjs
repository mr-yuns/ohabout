// 그림 머리에서 가로·세로 읽기(core/imageBytes.mjs): 글에 실어, 받는 앱이 그림을 받기 전에 자리를 잡아요(2026-12-22 QA MO-08·10).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanDims, imageDims } from '../core/imageBytes.mjs';

const png = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const segment = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
const sof = (w, h, marker = 0xc0) => { const b = Buffer.alloc(15); b[0] = 8; b.writeUInt16BE(h, 1); b.writeUInt16BE(w, 3); b[5] = 3; return segment(marker, b); };
function exif(orientation, little) {
  const b = Buffer.alloc(6 + 8 + 2 + 24);
  b.write('Exif\0\0', 0, 'latin1');
  b.write(little ? 'II' : 'MM', 6, 'latin1');
  const u16 = (v, at) => (little ? b.writeUInt16LE(v, at) : b.writeUInt16BE(v, at));
  const u32 = (v, at) => (little ? b.writeUInt32LE(v, at) : b.writeUInt32BE(v, at));
  u16(42, 8); u32(8, 10); u16(2, 14);
  u16(0x010f, 16); u16(2, 18); u32(4, 20);
  u16(0x0112, 28); u16(3, 30); u32(1, 32); u16(orientation, 36);
  return segment(0xe1, b);
}
const jpeg = (...parts) => Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from('JFIF\0')), ...parts, Buffer.from([0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0])]);

test('그림 머리에서 가로·세로: PNG·GIF·WebP·JPEG, 모르거나 깨졌으면 null', () => {
  assert.deepEqual(imageDims(png(3000, 2000)), { w: 3000, h: 2000 });
  assert.deepEqual(imageDims(new Uint8Array(png(1, 65535))), { w: 1, h: 65535 });
  assert.deepEqual(imageDims(Buffer.from('GIF89a\x10\x00\x20\x01', 'latin1')), { w: 16, h: 288 });
  const vp8x = Buffer.alloc(30);
  vp8x.write('RIFF', 0, 'latin1'); vp8x.write('WEBPVP8X', 8, 'latin1'); vp8x.writeUIntLE(8999, 24, 3); vp8x.writeUIntLE(49, 27, 3);
  assert.deepEqual(imageDims(vp8x), { w: 9000, h: 50 });
  assert.deepEqual(imageDims(jpeg(sof(1600, 1200))), { w: 1600, h: 1200 });
  assert.deepEqual(imageDims(jpeg(sof(1600, 1200, 0xc2))), { w: 1600, h: 1200 });
  for (const bad of [png(0, 10), png(70000, 10), png(5, 5).subarray(0, 20), jpeg(), Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('글'), Buffer.alloc(0), null]) assert.equal(imageDims(bad), null);
});

test('JPEG 는 화면에 보이는 방향(EXIF)의 가로·세로', () => {
  for (const little of [true, false]) {
    for (const o of [1, 3]) assert.deepEqual(imageDims(jpeg(exif(o, little), sof(4032, 3024))), { w: 4032, h: 3024 }, `방향 ${o}`);
    for (const o of [6, 8]) assert.deepEqual(imageDims(jpeg(exif(o, little), sof(4032, 3024))), { w: 3024, h: 4032 }, `방향 ${o}`);
  }
});

test('받은 가로·세로는 1~65535 정수만 믿음', () => {
  assert.deepEqual(cleanDims(10, 20), { w: 10, h: 20 });
  for (const [w, h] of [[0, 1], [1, 0], [-3, 4], [1.5, 2], ['10', 20], [10, undefined], [NaN, 1], [65536, 1], [Infinity, 1]]) assert.equal(cleanDims(w, h), null);
});
