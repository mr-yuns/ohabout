// 20MB 넘는 동영상을 줄일 수 있는지와 어느 크기부터 줄일지(core/videoFit.mjs). Mac·폰이 같은 값을 써요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILE_MAX } from '../core/content.mjs';
import { fitSide, fitTarget, fittable, movieSeconds } from '../core/videoFit.mjs';

const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
const mvhd = (scale, length) => { const b = Buffer.alloc(100); b.writeUInt32BE(scale, 12); b.writeUInt32BE(length, 16); return box('mvhd', b); };
const long = (scale, length) => { const b = Buffer.alloc(112); b[0] = 1; b.writeUInt32BE(scale, 20); b.writeBigUInt64BE(BigInt(length), 24); return box('mvhd', b); };
/** 읽은 양을 세는 파일 */
const file = (bytes, size = bytes.length) => { const f = { size, read: 0, at: async (from, count) => { f.read += count; return bytes.subarray(from, from + count); } }; return f; };
const seconds = (f) => movieSeconds(f.size, f.at);

test('길이에 맞는 크기: 짧으면 1080, 길어질수록 720·540, 3분쯤을 넘으면 줄이지 않음', () => {
  assert.deepEqual([10, 40, 43, 80, 85, 180].map((s) => fitSide(s, FILE_MAX)), [1080, 1080, 720, 720, 540, 540]);
  for (const s of [190, 3600, 0, -1, NaN, Infinity, null, undefined]) assert.equal(fitSide(s, FILE_MAX), null, String(s));
  assert.ok(fitTarget(FILE_MAX) < FILE_MAX * 0.9, '부품이 정한 크기를 10%쯤 넘길 수 있어 낮춰 잡음');
});

test('동영상 길이는 머리만 읽어 앎: 머리가 뒤에 있어도, 내용이 커도 조금만 읽음', async () => {
  const head = box('ftyp', Buffer.from('qt  '));
  const moov = box('moov', mvhd(600, 600 * 42), Buffer.alloc(64));
  assert.equal(await seconds(file(Buffer.concat([head, moov, box('mdat', Buffer.alloc(9))]))), 42);
  const late = file(Buffer.concat([head, box('mdat', Buffer.alloc(3 * 1024 * 1024)), moov]));
  assert.equal(await seconds(late), 42);
  assert.ok(late.read < 4096, `${late.read}바이트를 읽음`);
  assert.equal(await seconds(file(Buffer.concat([head, box('moov', long(1000, 61500))]))), 61.5);
  // 4GB 를 넘을 수 있는 칸(64비트 길이)
  const wide = Buffer.alloc(16 + 40); wide.writeUInt32BE(1); wide.write('mdat', 4); wide.writeBigUInt64BE(BigInt(wide.length), 8);
  assert.equal(await seconds(file(Buffer.concat([head, wide, moov]))), 42);
});

test('동영상이 아니거나 상한 파일은 길이가 없음(끝없이 읽지 않음)', async () => {
  const head = box('ftyp', Buffer.from('qt  '));
  const zero = Buffer.alloc(64);
  for (const bytes of [Buffer.alloc(0), Buffer.from('글'), zero, Buffer.concat([head, zero]), Buffer.concat([head, box('moov', mvhd(0, 5))]), Buffer.concat([head, box('moov', mvhd(600, 0))]), Buffer.concat([head, box('moov', Buffer.alloc(3))]), Buffer.concat([head, box('mdat', Buffer.alloc(40))])]) {
    assert.equal(await seconds(file(bytes)), null);
  }
  const many = file(Buffer.concat(Array.from({ length: 5000 }, () => box('free'))));
  assert.equal(await seconds(many), null);
  assert.ok(many.read < 4096);
});

test('줄일 수 있는 이름: macOS·iOS 가 여는 동영상만(이름이 그대로 남게 같은 형식으로 만듦)', () => {
  assert.deepEqual(['a.MOV', 'a.mp4', 'b.c.m4v', 'a.avi', 'a.mkv', 'a.webm', 'mov', 'a.zip', ''].map(fittable), [true, true, true, false, false, false, false, false, false]);
});
