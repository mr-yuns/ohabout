// 큰 사진·동영상·파일을 Mac 입력칸에 붙여 보내기(lib/videoFit.js·sendFit.js·draftUploads.js). 줄이는 부품만 흉내 내고, 규칙은 sendFit.test.mjs 가 봐요.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDraftFiles, finishUpload } from '../src/lib/draftUploads.js';
import { roomFiles } from '../src/lib/fileSource.js';
import { NEW } from '../src/lib/outbox.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { parts } from '../src/lib/sendFit.js';
import { canFit, closeFits, fitPart, mayFit, setOriginal, stopFit } from '../src/lib/videoFit.js';
import { cleanPrefs } from '../electron/ipcGuard.mjs';
import { gif, heic, jpeg, movie, png } from './support/pictures.mjs';
import { until } from './support/until.mjs';

const MB = 1024 * 1024;
const file = (name, bytes, type = '') => new File([bytes], name, { type });
const no = (code) => Object.assign(new Error(code), { code });
const wasParts = { ...parts }; const wasWindow = globalThis.window;
let s;
beforeEach(() => {
  s = { photos: [], peeks: [], zips: [], films: [], heics: 0, kept: [], byId: new Map(), ups: 0, dropped: [], asked: [], photo: async () => new Blob([new Uint8Array(9000)], { type: 'image/jpeg' }), film: async () => new Uint8Array(3 * MB) };
  Object.assign(parts, {
    photos: () => true, zips: () => true,
    photo: (x) => { s.photos.push(x); return s.photo(x); },
    peek: async (x) => { s.peeks.push(x); return new Blob(['작은 그림'], { type: 'image/jpeg' }); },
    zip: async (x, read) => { s.zips.push(x); await read(0, 10); return s.zip === undefined ? [new Uint8Array(5000)] : s.zip; },
  });
  globalThis.window = { room: {
    videoFitOpen: async (_id, f) => { s.films.push(f); }, videoFitWrite: async () => {}, videoFit: () => s.film(), videoFitStop: async () => {}, onVideoFit: () => () => {},
    heicPhoto: async (bytes) => { s.heics += 1; assert.ok(bytes instanceof Uint8Array); return new Uint8Array(8000); },
    keepFile: async (_, f) => { if (s.keepFails) throw s.keepFails; s.kept.push([f.name, f.mime, f.bytes.byteLength]); s.byId.set(f.uploadId, s.kept.at(-1)); return true; },
    uploadKeptFile: async (_, uploadId) => { const [name, , size] = s.byId.get(uploadId); s.ups += 1; return { id: `srv-${s.ups}`, name, size, image: true }; },
    cancelFileDraft: async (_, id) => { s.dropped.push(id); }, askPlaces: async (ids) => { s.asked.push(ids); return []; }, fileLook: async () => null,
  } };
  s.source = roomFiles(7); s.memo = createDraftMemo();
  s.add = async (...files) => { const said = await addDraftFiles(s.memo, '채널', s.source, files, (x) => { s.late = x; }); return said; };
  s.settled = () => until(() => s.memo.pending('채널') === 0, '붙이기');
  s.names = () => s.memo.take('채널').files.map((f) => [f.name, f.size]);
});
afterEach(() => { closeFits(); setOriginal(false); });
after(() => { Object.assign(parts, wasParts); globalThis.window = wasWindow; });

test('큰 사진: 미리보기가 줄이기보다 먼저 보이고, 줄인 것이 새 이름·형식으로 올라감. 작은 사진과 글은 그대로', async () => {
  let go; s.photo = () => new Promise((ok) => { go = () => ok(new Blob([new Uint8Array(9000)], { type: 'image/jpeg' })); });
  await s.add(file('화면 1.png', png(5120, 2880, 5 * MB), 'image/png'), file('a.txt', '글', 'text/plain'), file('작은.jpg', jpeg(800, 600, 4000), 'image/jpeg'));
  await until(() => go, '줄이기');
  const [up] = s.memo.uploads('채널');
  assert.deepEqual([up.name, up.fit.image, fitPart([up.uploadId]) != null], ['화면 1.png', true, true]);
  assert.match(await s.source.thumb({ id: NEW + up.uploadId }), /^data:image\/jpeg;base64,./, '줄이는 동안의 그림');
  const { blob, ...asked } = s.photos[0];
  assert.deepEqual([asked, blob.size], [{ mime: 'image/png', w: 5120, h: 2880, max: Math.floor(5 * MB * 0.9), again: false }, 5 * MB]);
  go(); await s.settled();
  assert.deepEqual(s.names(), [['화면 1.jpg', 9000], ['a.txt', 3], ['작은.jpg', 4000]], '고른 자리 그대로');
  assert.deepEqual(s.kept.find(([n]) => n.startsWith('화면')), ['화면 1.jpg', 'image/jpeg', 9000]);
  assert.equal(s.photos.length, 1);
});

test('줄이지 못하거나 작아지지 않으면 원본을 보내고, 말하지 않음. 움직이는 그림은 맡기지도 않음', async (t) => {
  t.mock.method(console, 'warn', () => {});
  s.photo = async () => null; await s.add(file('a.jpg', jpeg(4000, 3000, 3 * MB), 'image/jpeg')); await s.settled();
  s.photo = async () => { throw new Error('stuck'); }; await s.add(file('b.jpg', jpeg(4000, 3000, 3 * MB), 'image/jpeg')); await s.settled();
  s.film = async () => { throw no('file_too_large'); }; await s.add(file('c.mov', movie(8, 16 * MB), 'video/quicktime')); await s.settled();
  await s.add(file('d.gif', gif(3000, 3000, 3 * MB), 'image/gif')); await s.settled();
  assert.deepEqual([s.names(), s.late, s.photos.length, s.films.length], [[['a.jpg', 3 * MB], ['b.jpg', 3 * MB], ['c.mov', 16 * MB], ['d.gif', 3 * MB]], undefined, 2, 1]);
  parts.photos = () => false;
  assert.equal(mayFit(file('e.jpg', jpeg(4000, 3000, 3 * MB))), false, '일꾼을 쓸 수 없는 곳');
});

test('20MB 를 넘는 사진과 파일도 줄어들면 감. 줄지 않으면 지금 말로 알리고 붙이지 않음', async () => {
  assert.equal(await s.add(file('큰.jpg', jpeg(8064, 6048, 25 * MB), 'image/jpeg'), file('자료.csv', Buffer.alloc(30 * MB, 65), 'text/csv')), ''); await s.settled();
  assert.deepEqual([s.names(), s.photos[0].again, s.photos[0].max], [[['큰.jpg', 9000], ['자료.csv.zip', 5000]], true, 20 * MB]);
  assert.deepEqual([s.zips[0].name, s.zips[0].size, s.kept.map(([, mime]) => mime).sort()], ['자료.csv', 30 * MB, ['application/zip', 'image/jpeg']]);
  s.zip = null; await s.add(file('소음.bin', Buffer.alloc(30 * MB))); await s.settled();
  assert.match(s.late, /^소음\.bin 파일은 20MB가 넘어/);
  assert.equal(await s.add(file('묶음.zip', Buffer.alloc(21 * MB))), '묶음.zip 파일은 20MB를 넘어 첨부하지 못했어요.');
  parts.zips = () => false;
  assert.equal(await canFit(file('자료.csv', Buffer.alloc(30 * MB))), false);
});

test('원본으로 보내기: 20MB 이하는 손대지 않고 넘는 것만 줄임. 설정은 참·거짓만 받음', async () => {
  setOriginal(true);
  await s.add(file('a.jpg', jpeg(8064, 6048, 15 * MB), 'image/jpeg'), file('c.mov', movie(8, 16 * MB), 'video/quicktime'), file('b.jpg', jpeg(8064, 6048, 25 * MB), 'image/jpeg')); await s.settled();
  assert.deepEqual([s.names(), s.films.length], [[['a.jpg', 15 * MB], ['c.mov', 16 * MB], ['b.jpg', 9000]], 0]);
  assert.deepEqual([cleanPrefs({ mediaOriginal: true }), cleanPrefs({ mediaOriginal: 'original' })], [{ mediaOriginal: true }, {}]);
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('src/App.jsx'), /setOriginal\(prefs\.mediaOriginal === true\)/);
  assert.match(read('src/dialogs/Settings.jsx'), /onPrefs\(\{ mediaOriginal: v === 'original' \}\)/);
});

test('화면이 풀 수 없는 아이폰 사진(HEIC)은 메인이 바꾸고, 미리보기도 바꾼 것으로', async () => {
  await s.add(file('IMG_1.HEIC', heic(2 * MB), 'image/heic')); await s.settled();
  assert.deepEqual([s.names(), s.heics, s.photos.length], [[['IMG_1.jpg', 8000]], 1, 0]);
  await until(() => s.peeks.length === 1, '그림');
  assert.equal(s.peeks[0].blob.type, 'image/jpeg');
});

test('찍은 위치: 남기기 전에 보는 것은 원본이 아니라 줄인 것. 그래도 남으면 물어서, 싫다고 하면 붙이지 않음', async () => {
  await s.add(file('a.jpg', jpeg(4000, 3000, 3 * MB), 'image/jpeg')); await s.settled();
  assert.deepEqual([s.kept, s.asked], [[['a.jpg', 'image/jpeg', 9000]], []], '원본은 메인에 가지 않음');
  s.keepFails = Object.assign(no('cancelled'), { place: true, ask: 'print' });
  await s.add(file('b.jpg', jpeg(4000, 3000, 3 * MB), 'image/jpeg')); await s.settled();
  assert.deepEqual([s.asked, s.names().map(([n]) => n)], [[['print']], ['a.jpg']]);
});

test('여러 장은 한 장씩 차례로, 사진은 동영상을 기다리지 않음. 뺀 사진은 시작하지 않음', async () => {
  const gates = []; s.photo = () => new Promise((ok) => { gates.push(() => ok(new Blob([new Uint8Array(9000)], { type: 'image/jpeg' }))); });
  s.film = () => new Promise(() => {});
  await s.add(file('m.mov', movie(8, 16 * MB), 'video/quicktime'), ...['a', 'b', 'c'].map((n) => file(`${n}.jpg`, jpeg(4000, 3000, 3 * MB), 'image/jpeg')));
  await until(() => gates.length === 1, '첫 사진');
  const row = (name) => s.memo.uploads('채널').find((u) => u.name === name).uploadId;
  const b = row('b.jpg'); s.memo.cancel('채널', b); stopFit([b]);
  gates[0](); await until(() => gates.length === 2, '다음 사진'); gates[1]();
  await until(() => s.names().length === 2, '붙이기');
  assert.deepEqual([s.names().map(([n]) => n), s.photos.length, s.memo.uploads('채널').map((u) => u.name)], [['a.jpg', 'c.jpg'], 2, ['m.mov']]);
});

test('줄이는 중에 보내면 보낼 줄이 이어받아 한 번만 줄이고, 새 이름으로 올림', async () => {
  let go; s.photo = () => new Promise((ok) => { go = () => ok(new Blob([new Uint8Array(9000)], { type: 'image/jpeg' })); });
  await s.add(file('화면.png', png(5120, 2880, 5 * MB), 'image/png'));
  await until(() => go, '줄이기');
  const [x] = s.memo.hand('채널');
  assert.deepEqual([x.name, x.image, x.size], ['화면.png', true, 5 * MB]);
  const done = finishUpload(s.source, x); go();
  assert.equal((await done).name, '화면.jpg');
  assert.deepEqual([s.photos.length, s.kept], [1, [['화면.jpg', 'image/jpeg', 9000]]]);
});

test('줄일 것이 없는 사진들: 앞의 큰 사진을 기다리지 않고 남기고, 찍은 위치도 한 번에 물음', async () => {
  s.photo = () => new Promise(() => {}); // 끝나지 않는 큰 사진
  window.room.keepFile = async (_, f) => { throw Object.assign(no('cancelled'), { place: true, ask: f.name }); };
  await s.add(file('큰.jpg', jpeg(4000, 3000, 3 * MB), 'image/jpeg'), ...['a', 'b'].map((n) => file(`${n}.jpg`, jpeg(800, 600, 4000), 'image/jpeg')), file('c.txt', '글', 'text/plain'));
  assert.deepEqual(s.asked.map((ids) => [...ids].sort()), [['a.jpg', 'b.jpg', 'c.txt']]);
  assert.deepEqual(s.memo.uploads('채널').map((u) => u.name), ['큰.jpg']);
});
