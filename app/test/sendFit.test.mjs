// 큰 사진·동영상·파일을 줄여 보내는 규칙(core/sendFit.mjs), zip 만들기(core/zipOne.mjs), 일꾼이 사진을 다시 그리는 차례(lib/photoFitHere.js). Mac 과 폰이 같은 것을 써요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILM, FIT_MOST, PHOTO, fitPlan, mayFit, moves, photoSize, renamed } from '../core/sendFit.mjs';
import { zipOne } from '../core/zipOne.mjs';
import { shrinkPhoto } from '../src/lib/photoFitHere.js';
import { gif, heic, jpeg, movie, png, webp } from './support/pictures.mjs';

const MB = 1024 * 1024;
const max = 20 * MB;
const plan = (name, bytes, o = {}) => fitPlan({ name, type: '', size: o.size ?? bytes.length, seconds: o.seconds }, async (from, count) => new Uint8Array(bytes.subarray(from, from + count)), { max, original: o.original });
const way = async (...x) => (await plan(...x))?.way ?? null;

test('사진: 1.5MB 를 넘거나 긴 변이 2560 을 넘을 때만 줄임(딱 그만큼이면 그대로). 이름이 아니라 내용으로 봄', async () => {
  assert.deepEqual([await way('a.jpg', jpeg(2560, 1920, PHOTO.bytes)), await way('a.jpg', jpeg(2560, 1920, PHOTO.bytes + 1)), await way('a.jpg', jpeg(2561, 10, 1000)), await way('a.jpg', jpeg(10, 2561, 1000))], [null, 'photo', 'photo', 'photo']);
  assert.deepEqual(await plan('a.jpg', jpeg(4032, 3024, 3 * MB, { turn: 6 })), { way: 'photo', mime: 'image/jpeg', w: 3024, h: 4032 }, '적힌 방향대로 세운 가로세로');
  assert.deepEqual([(await plan('a.png', png(5120, 2880, 5 * MB))).mime, (await plan('a.webp', webp(4000, 3000, 2 * MB))).mime, (await plan('a.heic', heic(2 * MB))).mime], ['image/png', 'image/webp', 'image/heic']);
  assert.equal(await way('a.jpg', Buffer.alloc(3 * MB, 65)), null, '사진이 아닌 내용');
});

test('움직이는 그림은 손대지 않음(20MB 를 넘으면 묶어도 작아지지 않아 보낼 수 없음)', async () => {
  const all = [['a.gif', gif(3000, 3000, 3 * MB)], ['a.png', png(3000, 3000, 3 * MB, { moving: true })], ['a.webp', webp(3000, 3000, 3 * MB, { moving: true })], ['a.heic', heic(3 * MB, 'hevc')]];
  for (const [name, bytes] of all) assert.deepEqual([name, moves(new Uint8Array(bytes)), await way(name, bytes)], [name, true, null]);
  assert.equal(await way('a.gif', gif(3000, 3000, 21 * MB)), null);
  for (const bytes of [png(9, 9, 99), webp(9, 9, 99), heic(99), jpeg(9, 9, 99)]) assert.equal(moves(new Uint8Array(bytes)), false);
});

test('크기: 긴 변 2560. 이어 찍은 화면처럼 긴 그림은 글자가 읽히게 짧은 변 1280 까지만, 어느 것도 iPhone 이 그릴 수 있는 넓이 안', () => {
  assert.deepEqual([photoSize(4032, 3024), photoSize(3024, 4032), photoSize(800, 600), photoSize(8064, 6048)], [{ w: 2560, h: 1920 }, { w: 1920, h: 2560 }, { w: 800, h: 600 }, { w: 2560, h: 1920 }]);
  assert.deepEqual([photoSize(1170, 9000), photoSize(2340, 9000)], [{ w: 1170, h: 9000 }, { w: 1280, h: 4923 }]);
  for (const [w, h] of [[1290, 40000], [16000, 4000], [30000, 30000]]) { const to = photoSize(w, h); assert.ok(to.w * to.h <= 16_777_216, `${to.w}x${to.h}`); }
});

test('동영상: 8MB 를 넘고 720 으로 30% 이상 작아질 때만. 이미 눌린 것은 그대로, 20MB 를 넘으면 지금 규칙대로', async () => {
  assert.equal(await way('a.mp4', movie(4, FILM.bytes)), null);
  const small = await plan('a.mp4', movie(8, 16 * MB));
  assert.deepEqual([small.way, small.side, small.seconds, small.max, small.target < small.max], ['film', 720, 8, Math.floor(16 * MB * 0.7), true]);
  assert.equal(await way('a.mp4', movie(25, 11 * MB)), null, '1초에 3.6Mb: 줄여도 별로 작아지지 않음');
  assert.equal(await way('a.mp4', Buffer.alloc(10 * MB)), null, '길이를 읽을 수 없음');
  assert.deepEqual([(await plan('a.mov', movie(30, 21 * MB))).max, (await plan('a.mov', movie(30, 21 * MB))).side, await way('a.mov', movie(900, 21 * MB))], [max, 1080, null]);
});

test('다른 파일: 20MB 를 넘을 때만 묶고, 이미 눌러 담은 형식이거나 300MB 를 넘으면 시도하지 않음', async () => {
  const text = Buffer.alloc(100, 65);
  assert.deepEqual([await way('a.csv', text, { size: max }), await way('a.csv', text, { size: max + 1 }), await way('이름 없음', text, { size: max + 1 }), await way('a.csv', text, { size: FIT_MOST }), await way('a.csv', text, { size: FIT_MOST + 1 })], [null, 'pack', 'pack', 'pack', null]);
  for (const name of ['a.zip', 'a.docx.7z', 'a.MP3', 'a.dmg']) assert.equal(await way(name, text, { size: 30 * MB }), null, name);
});

test('원본으로 보내기: 20MB 이하는 읽지도 않고 그대로, 넘는 것만 줄임', async () => {
  const original = true;
  assert.deepEqual([mayFit({ name: 'a.jpg', size: 9 * MB }, { max, original }), mayFit({ name: 'a.jpg', size: 9 * MB }, { max }), mayFit({ name: 'a.txt', size: 9 * MB }, { max })], [false, true, false]);
  assert.deepEqual([await way('a.jpg', jpeg(8064, 6048, max), { original }), await way('a.jpg', jpeg(8064, 6048, max + 1), { original }), await way('a.mp4', movie(8, 16 * MB), { original }), await way('a.mov', movie(30, 21 * MB), { original })], [null, 'photo', null, 'film']);
});

test('형식이 바뀌면 이름의 끝도 바뀜', () => {
  assert.deepEqual([renamed('화면 1.png', 'image/jpeg'), renamed('IMG.HEIC', 'image/jpeg'), renamed('a.JPEG', 'image/jpeg'), renamed('a.webp', 'image/png'), renamed('사진', 'image/jpeg'), renamed('도면.psd', 'application/zip'), renamed('a.mov', 'video/quicktime')], ['화면 1.jpg', 'IMG.jpg', 'a.JPEG', 'a.png', '사진.jpg', '도면.psd.zip', 'a.mov']);
});

// ---------- zip

const temp = mkdtempSync(join(tmpdir(), 'ohabout-zip-'));
after(() => rmSync(temp, { recursive: true, force: true }));
test('zip: 진짜 unzip 으로 풀어 한 바이트도 다르지 않고, 풀어 쓴 한글 이름도 붙은 한글로 나옴. 넘치면 끝까지 하지 않고 null', { skip: process.platform === 'win32' }, async () => {
  const body = Buffer.from(Array.from({ length: 60_000 }, (_, i) => `${i},줄 ${i * 7919 % 1000},값\n`).join(''));
  let reads = 0;
  const read = async (from, count) => { reads += 1; return new Uint8Array(body.subarray(from, from + count)); };
  const parts = await zipOne({ name: '회의 자료.csv'.normalize('NFD'), size: body.length, at: Date.UTC(2026, 0, 2) }, read, max);
  const made = Buffer.concat(parts);
  assert.ok(made.length < body.length / 2 && reads === Math.ceil(body.length / MB));
  writeFileSync(join(temp, 'a.zip'), made);
  execFileSync('unzip', ['-tqq', join(temp, 'a.zip')]);
  const [names, tools] = [[], process.platform === 'darwin' ? [['unzip', '-qq', join(temp, 'a.zip'), '-d'], ['ditto', '-x', '-k', join(temp, 'a.zip')]] : [['unzip', '-qq', join(temp, 'a.zip'), '-d']]];
  for (const [i, [tool, ...args]] of tools.entries()) {
    const out = join(temp, `out${i}`);
    execFileSync(tool, [...args, out], { env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
    const [name, ...more] = readdirSync(out);
    names.push([name.normalize('NFC'), more.length]);
    assert.ok(readFileSync(join(out, name)).equals(body), tool);
  }
  assert.deepEqual(names, tools.map(() => ['회의 자료.csv', 0]));
  const noise = new Uint8Array(3 * MB).map(() => Math.random() * 256);
  let asked = 0;
  assert.equal(await zipOne({ name: 'a.bin', size: 30 * MB }, async (_, count) => { asked += count; return noise.subarray(0, count); }, 4 * MB), null);
  assert.ok(asked < 10 * MB, `${asked}`);
  assert.equal(await zipOne({ name: 'a.bin', size: 100 }, async () => new Uint8Array(100), 100), null, '머리까지 더하면 넘침');
  await assert.rejects(zipOne({ name: 'a.bin', size: 100 }, async () => new Uint8Array(9), max), /short/);
});

// ---------- 일꾼의 그리기. 풀기와 만들기만 흉내 내요(진짜 그림은 브라우저에서만 돌아요)

/** sizes(종류, 품질, 가로) → 만든 것의 바이트 수, alpha: 비치는 점의 값 */
function drawing(t, { size, alpha = 255, sizes }) {
  const s = { opened: [], made: [], closed: 0 };
  const put = (name, value) => { const was = globalThis[name]; globalThis[name] = value; t.after(() => { globalThis[name] = was; }); };
  put('createImageBitmap', async (_, o) => { s.opened.push(o); return { width: o.resizeWidth || size[0], height: o.resizeHeight || size[1], close: () => { s.closed += 1; } }; });
  put('OffscreenCanvas', class {
    constructor(w, h) { this.w = w; this.h = h; }
    getContext() { return { drawImage() {}, getImageData: (_x, _y, w, h) => ({ data: new Uint8Array(w * h * 4).fill(alpha) }) }; }
    async convertToBlob({ type, quality }) { s.made.push([type, quality, this.w, this.h]); return { type, size: sizes(type, quality, this.w) }; }
  });
  return s;
}
const blob = {};
test('다시 그리기: JPEG 는 0.85, 화면 캡처(PNG)는 0.92 와 PNG 가운데 작은 쪽, 비치는 그림은 PNG. 처음부터 줄인 크기로 풂', async (t) => {
  const s = drawing(t, { size: [0, 0], sizes: (type) => (type === 'image/png' ? 300 : 200) });
  const photo = await shrinkPhoto({ blob, mime: 'image/jpeg', w: 4032, h: 3024, max: 1000 });
  assert.deepEqual([photo.type, s.opened, s.made, s.closed], ['image/jpeg', [{ resizeWidth: 2560, resizeHeight: 1920, resizeQuality: 'high' }], [['image/jpeg', 0.85, 2560, 1920]], 1]);
  assert.equal((await shrinkPhoto({ blob, mime: 'image/png', w: 5120, h: 2880, max: 1000 })).type, 'image/jpeg');
  assert.deepEqual(s.made.slice(1), [['image/png', undefined, 2560, 1440], ['image/jpeg', 0.92, 2560, 1440]]);
  drawing(t, { size: [0, 0], sizes: (type) => (type === 'image/png' ? 100 : 200) });
  assert.equal((await shrinkPhoto({ blob, mime: 'image/png', w: 5120, h: 2880, max: 1000 })).type, 'image/png', '단순한 화면');
  const clear = drawing(t, { size: [0, 0], alpha: 254, sizes: () => 100 });
  for (const mime of ['image/png', 'image/webp', 'image/heic']) assert.equal((await shrinkPhoto({ blob, mime, w: 3000, h: 3000, max: 1000 })).type, 'image/png');
  assert.equal(clear.made.length, 3);
});

test('작아지지 않으면 null, 20MB 를 넘던 것은 들 때까지 더 작게', async (t) => {
  const s = drawing(t, { size: [6000, 4000], sizes: (_type, _q, w) => w * 10 });
  assert.equal(await shrinkPhoto({ blob, mime: 'image/jpeg', w: 6000, h: 4000, max: 20_000 }), null);
  assert.equal(s.made.length, 1);
  assert.equal((await shrinkPhoto({ blob, mime: 'image/heic', max: 13_000, again: true })).size, 12_800, '가로세로를 몰라도');
  assert.deepEqual(s.made.slice(1).map(([, , w]) => w), [2560, 1920, 1280]);
  assert.equal(await shrinkPhoto({ blob, mime: 'image/jpeg', w: 6000, h: 4000, max: 100, again: true }), null);
  assert.equal(s.closed, 3);
});
