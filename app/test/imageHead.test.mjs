// 이 Mac 의 그림 크기를 파일 머리에서만 읽기(electron/imageHead.mjs)와 경로 확인(folder:exists·solo:folderExists)이 그 크기를 함께 주는 것
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, openSync, ftruncateSync, closeSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HEAD_BYTES, filesThere, imageHead } from '../electron/imageHead.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ohabout-head-'));
const file = (name, bytes) => { const p = join(dir, name); writeFileSync(p, bytes); return p; };
const png = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
// JPEG: 찍은 정보(APP2) pad 바이트 뒤에 크기(SOF0)
const jpeg = (w, h, pad) => {
  const parts = [Buffer.from([0xff, 0xd8])];
  for (let left = pad; left > 0; left -= 60000) { const n = Math.min(left, 60000); const seg = Buffer.alloc(n + 4); seg.writeUInt16BE(0xffe2, 0); seg.writeUInt16BE(n + 2, 2); parts.push(seg); }
  const sof = Buffer.alloc(19); sof.writeUInt16BE(0xffc0, 0); sof.writeUInt16BE(17, 2); sof[4] = 8; sof.writeUInt16BE(h, 5); sof.writeUInt16BE(w, 7);
  return Buffer.concat([...parts, sof, Buffer.alloc(16)]);
};

test('그림 머리에서만 크기를 읽음: 아주 큰 파일도 통째로 읽지 않고, 모르면 null', async () => {
  const big = file('big.png', png(4000, 3000));
  const fd = openSync(big, 'r+'); ftruncateSync(fd, 8 * 1024 ** 3); closeSync(fd); // 빈 자리로 늘린 8GB: 통째로 읽으면 실패해요
  assert.deepEqual(await imageHead(big), { w: 4000, h: 3000 });
  assert.deepEqual(await imageHead(file('a.jpg', jpeg(1600, 900, 120000))), { w: 1600, h: 900 }, '찍은 정보가 긴 사진');
  assert.equal(await imageHead(file('far.jpg', jpeg(1600, 900, HEAD_BYTES))), null, '머리 안에 크기가 없음');
  assert.equal(await imageHead(file('a.svg', '<svg/>')), null);
  assert.equal(await imageHead(file('empty.png', '')), null);
  assert.equal(await imageHead(join(dir, 'none.png')), null);
});

test('경로 확인: 그림으로 그릴 경로만 크기를 주고, 열 수 없는 파일은 크기도 주지 않음', async () => {
  const a = file('x.png', png(20, 10));
  const svg = file('x.svg', '<svg/>');
  const find = (p) => { if (p === 'secret.png') throw new Error('열 수 없음'); return p === 'quiet.png' ? false : { abs: p }; };
  assert.deepEqual(await filesThere([a, a, svg, 'secret.png', 'quiet.png', ''], [a, svg, 'secret.png', 'quiet.png'], find), [{ w: 20, h: 10 }, { w: 20, h: 10 }, true, false, false, false]);
  assert.deepEqual(await filesThere([a], [], find), [true], '링크만 확인할 때는 내용을 읽지 않음');
});
