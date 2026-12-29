// ＋ 판에서 고른 사진·동영상을 보낼 파일로 바꾸기(ios/App/App/OhaboutPhotoFile.swift)를 Mac 에서 실제 파일로 돌려요.
// 소스 글자만 보던 시험은 "위치를 빼라"는 말이 PNG 에 듣지 않는 것을 놓쳤어요(2026-12-23 검토).
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachmentIssue } from '@core/moderation.mjs';
import { clearPlace } from '@core/placeless.mjs';

// Pillow 로 만든 320x240 WebP(EXIF 에 위치)
const WEBP = Buffer.from([
  'UklGRn4BAABXRUJQVlA4WAoAAAAIAAAAPwEA7wAAVlA4IMwAAADQEwCdASpAAfAAPm02mUmkIyKhICgAgA2JaW7hd2Ee3AfgAAAT2Ae+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D3',
  '2ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtkxAAD+/6OM///ziWOp3ekH//87B7Lv',
  '3qzI2nBUoEAAAAAAAAAAAABFWElGjAAAAE1NACoAAAAIAAIBEgADAAAAAQAGAACIJQAEAAAAAQAAACYAAAAAAAQAAQACAAAAAk4AAAAAAgAFAAAAAwAAAFwAAwACAAAAAkUAAAAABAAFAAAAAwAAAH',
  'QAAAAAAAAAJQAAAAEAAAAhAAAAAQAABdYAAAAZAAAAfgAAAAEAAAA6AAAAAQAAA+oAAAAZ',
].join(''), 'base64');
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const chunk = (id, body) => Buffer.concat([Buffer.from(id), u32(body.length), body, Buffer.alloc(body.length % 2)]);
const webp = (...parts) => { const body = Buffer.concat([Buffer.from('WEBP'), ...parts]); return Buffer.concat([Buffer.from('RIFF'), u32(body.length), body]); };
/** 바탕이 비치는 1x1 WebP 에 위치를 붙인 것 */
function clearWebp() {
  const pixel = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64').subarray(12);
  const exif = WEBP.subarray(WEBP.indexOf('EXIF'));
  return webp(chunk('VP8X', Buffer.from([0x18, 0, 0, 0, 0, 0, 0, 0, 0, 0])), pixel, exif);
}
/** 두 장면 GIF. place 면 XMP 칸에 위치 */
function gif(place) {
  const frame = Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0]);
  const loop = Buffer.concat([Buffer.from([0x21, 0xff, 11]), Buffer.from('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0])]);
  const text = Buffer.from('<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="37,33.9960N" exif:GPSLongitude="126,58.6680E"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>');
  const xmp = Buffer.concat([Buffer.from([0x21, 0xff, 11]), Buffer.from('XMP DataXMP'), text, Buffer.from([1]), Buffer.from(Array.from({ length: 255 }, (_, i) => 255 - i)), Buffer.from([0, 0])]);
  return Buffer.concat([Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]), loop, ...(place ? [xmp] : []), frame, frame, Buffer.from([0x3b])]);
}

const skip = process.platform !== 'darwin';
let temp = ''; let binary = ''; let all = {};
before(() => {
  if (skip) return;
  temp = mkdtempSync(join(tmpdir(), 'ohabout-photo-native-'));
  for (const dir of ['in', 'out', 'plain', 'clear']) mkdirSync(join(temp, dir));
  for (const [name, bytes] of [['webp-exif', WEBP], ['webp-clear', clearWebp()], ['gif-xmp', gif(true)], ['gif-none', gif(false)], ['broken', Buffer.from('사진이 아님')]]) writeFileSync(join(temp, 'in', name), bytes);
  const main = join(temp, 'main.swift');
  copyFileSync(fileURLToPath(new URL('./native/PhotoFileMain.swift', import.meta.url)), main);
  binary = join(temp, 'photo-test');
  execFileSync('xcrun', ['--sdk', 'macosx', 'swiftc', '-suppress-warnings', '-target', process.arch === 'arm64' ? 'arm64-apple-macos13.0' : 'x86_64-apple-macos13.0',
    '-module-cache-path', join(temp, 'cache'), fileURLToPath(new URL('../ios/App/App/OhaboutPhotoFile.swift', import.meta.url)), main, '-o', binary], { timeout: 180000 });
  all = JSON.parse(execFileSync(binary, [temp], { encoding: 'utf8', timeout: 120000 }));
});

test('iOS 네이티브 사진·동영상: 어떤 형식이든 위치가 빠지고, 방향·찍은 때·장면은 그대로, 이름과 종류는 실제 내용과 같음', { skip }, () => {
  assert.equal(all.broken.file, undefined, '열 수 없는 것은 보내지 않음');
  const pictures = Object.entries(all).filter(([name]) => !/^26|broken/.test(name));
  assert.equal(pictures.length, 22);
  for (const [name, { before, after, file, mime }] of pictures) {
    assert.equal(before.place, !/-(?:none|city)$/.test(name), `${name}: 견본에 위치가 있어야 뜻이 있음`);
    assert.equal(after?.place, false, `${name}: 위치가 남음`);
    assert.deepEqual([after.width, after.frames, after.turn, after.taken], [before.width, before.frames, before.turn, before.taken], name);
    assert.deepEqual([before.bright, after.bright], [name.endsWith('-hdr'), name.endsWith('-hdr')], `${name}: HDR 밝기 그림은 그대로`);
    assert.equal(attachmentIssue(file, mime, readFileSync(join(temp, 'out', file))), undefined, `${name}: ${file} · ${mime}`);
  }
  for (const name of ['jpeg-none', 'png-none', 'gif-none']) assert.equal(all[name].same, true, `${name}: 뺄 것이 없으면 한 바이트도 바꾸지 않음`);
  assert.deepEqual(['heic-exif', 'png-exif', 'gif-xmp', 'webp-exif', 'webp-clear'].map((name) => all[name].file.split('.').pop()), ['jpeg', 'png', 'gif', 'jpeg', 'png']);
  assert.equal(all['webp-clear'].after.alpha, true, '비치는 바탕은 그대로');

  for (const [name, { before, after, file, seen }] of Object.entries(all).filter(([name]) => name.startsWith('26'))) {
    assert.deepEqual([before.place, seen], [!name.includes('none'), !name.includes('none')], `${name}: 위치를 알아봄`);
    assert.deepEqual([after.place, after.kept, after.h264, after.seconds, after.playable], [false, false, true, before.seconds, true], name);
    assert.equal(file, name.replace(/\.mov$|\.mp4$/, name.endsWith('.mp4') ? '.mp4' : '.mov'));
  }
});

test('iOS 네이티브 읽기: 보내기 전에 앱이 고친 것(app/core/placeless.mjs)에는 좌표도 도시·동네 이름도 없고, 그림·소리·방향·찍은 때는 그대로', { skip }, () => {
  for (const name of readdirSync(join(temp, 'plain'))) {
    const was = readFileSync(join(temp, 'plain', name));
    const now = clearPlace(new Uint8Array(was));
    writeFileSync(join(temp, 'clear', name), now);
    if (/none|broken/.test(name)) assert.ok(was.equals(Buffer.from(now)), `${name}: 뺄 것이 없으면 한 바이트도 바꾸지 않음`);
    if (!/^(png|gif)/.test(name)) assert.equal(now.length, was.length, name); // 이 둘은 위치가 든 칸을 통째로 뺌
  }
  const clear = JSON.parse(execFileSync(binary, [join(temp, 'clear'), 'read'], { encoding: 'utf8', timeout: 120000 }));
  if (process.env.PHOTO_FILE_DUMP) writeFileSync(process.env.PHOTO_FILE_DUMP, JSON.stringify([all, clear]));
  assert.equal(Object.keys(clear).length, 29);
  for (const [name, now] of Object.entries(clear)) {
    const was = all[name].before;
    if (!name.startsWith('26')) assert.equal(was.names ?? false, name.endsWith('-city'), `${name}: 견본에 이름이 있어야 뜻이 있음`);
    assert.deepEqual(now, { ...was, place: false, ...(name.startsWith('26') ? { kept: false } : name === 'broken' ? {} : { names: false }) }, name);
  }
});
