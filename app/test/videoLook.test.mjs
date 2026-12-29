// Mac 이 올리는 동영상의 첫 장면과 길이(electron/videoLook.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOOK_MAX } from '../core/content.mjs';
import { movieSeconds, videoLook } from '../electron/videoLook.mjs';

const be = (n, size = 4) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
const box = (kind, ...body) => { const all = Buffer.concat(body); return Buffer.concat([be(all.length + 8), Buffer.from(kind), all]); };
const film = (mvhd) => Buffer.concat([box('ftyp', Buffer.from('isom')), box('free'), box('mdat', Buffer.from('VIDEO')), box('moov', mvhd, box('trak'))]);
const short = film(box('mvhd', be(0), be(0), be(0), be(600), be(7500)));

test('길이는 동영상 머리에서 읽고, 모르거나 잘렸으면 없음', () => {
  assert.equal(movieSeconds(short), 12.5);
  assert.equal(movieSeconds(film(box('mvhd', be(0x01000000), be(0, 6), be(0, 6), be(0), be(1000), be(0), be(90500)))), 90.5);
  for (const b of [Buffer.from('글'), film(box('free')), short.subarray(0, short.length - 20), film(box('mvhd', be(0), be(0), be(0), be(0), be(5)))]) assert.equal(movieSeconds(b), undefined);
});

test('첫 장면: 상한에 들 때까지 줄이고, 잠깐 적은 파일은 늘 지우며, 읽지 못하면 없음', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'video-look-')), 'tmp');
  const asked = []; const tried = [];
  const make = (w, h) => ({ isEmpty: () => false, getSize: () => ({ width: w, height: h }), resize: ({ width, height }) => make(width || Math.round((w * height) / h), height || Math.round((h * width) / w)), toJPEG: (q) => { tried.push([w, h, q]); return Buffer.alloc(w > 200 ? LOOK_MAX : 300, 1); } });
  // macOS 의 미리보기는 픽셀은 원본 비율인데 크기는 부탁한 정사각으로 말해요: 픽셀로 다시 열어 재야 눌리지 않음
  const image = { isEmpty: () => false, getSize: () => ({ width: 360, height: 360 }), toPNG: () => 'png' };
  const open = (png) => { assert.equal(png, 'png'); return make(405, 720); };
  const thumb = async (path, size) => { asked.push([path.slice(-4), size.width, readFileSync(path).equals(short)]); return image; };
  assert.deepEqual(await videoLook({ name: '현장.MOV', bytes: short }, { dir, thumb, open }), { p: Buffer.alloc(300, 1).toString('base64'), s: 12.5 });
  assert.deepEqual([asked, tried], [[['.MOV', 360, true]], [[203, 360, 60], [180, 320, 50]]]);
  await videoLook({ name: '../../x.sh', bytes: short }, { dir, thumb, open });
  assert.equal(asked[1][0], '.mp4', '이름은 끝만, 동영상 끝만 씀');
  for (const bad of [async () => { throw new Error('못 읽음'); }, async () => ({ isEmpty: () => true }), () => new Promise(() => {}), async () => ({ ...image, toPNG: () => 'big' })]) {
    assert.equal(await videoLook({ name: 'a.mp4', bytes: short }, { dir, thumb: bad, open: () => ({ ...make(180, 100), toJPEG: () => Buffer.alloc(LOOK_MAX) }), wait: 20 }), null);
  }
  assert.ok(existsSync(dir));
  assert.deepEqual(readdirSync(dir), []);
});

test('Mac 이 올리는 길 모두(붙이기·끌어다 놓기·고르기 창·작업 폴더)가 같은 부품을 거침', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /new Content\(\{\n(?:  askPlace.*\n)?  videoLook: \(file\) => videoLook\(file, \{ dir: previewTmp, \.\.\.videoShot \}\),/);
  assert.match(main, /const videoShot = \{ thumb: \(path, size\) => nativeImage\.createThumbnailFromPath\(path, size\), open: \(png\) => nativeImage\.createFromBuffer\(png\) \};/);
});
