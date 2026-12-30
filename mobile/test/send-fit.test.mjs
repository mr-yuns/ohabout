// 큰 사진·동영상·파일을 줄여 보내기의 폰 쪽(bridge/videoFit.js): 사진·zip 은 일꾼, 동영상은 부품. 둘 다 흉내 내고 차례와 결과를 봐요. 규칙은 app/test/sendFit.test.mjs, 20MB 넘는 동영상은 video-fit.test.mjs.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { load, loadApp, phone } from './support/screen.mjs';
import { until } from '../../app/test/support/until.mjs';
import { gif, jpeg, movie, png } from '../../app/test/support/pictures.mjs';

const { canFit, env, fitFile, heldVideo, keepOriginal, needsFit, stopFits } = await load('bridge/videoFit.js');
const { parts } = await loadApp('src/lib/sendFit.js');
const { filePicker } = await load('bridge/pickFile.js');
const { photoLibrary } = await load('bridge/recentPhotos.js');
const { readMediaQuality, saveMediaQuality } = await load('bridge/mediaQuality.js');
const { keepFile } = await load('ui/keptFile.js');
const { photoItem, sendWithFiles } = await load('ui/photoPost.js');
const { roomDraft, messageRequest } = await load('ui/roomDraft.js');
const { outItem, pendingFor } = await loadApp('src/lib/outbox.js');
const { default: Composer } = await load('ui/Composer.jsx');
const { DisplayPage } = await load('ui/Me.jsx');
await load('ui/Game.jsx'); // 입력칸이 한가할 때 스스로 불러오는 화면

const MB = 1024 * 1024;
const me = { id: 1, name: '나' };
const rest = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const file = (name, bytes, type = '') => new File([bytes], name, { type });
const big = (name = 'IMG_1.jpeg', size = 3 * MB) => file(name, jpeg(4032, 3024, size), 'image/jpeg');
const small = jpeg(2560, 1920, 9000); // 줄인 것도 진짜 앞머리라 가로세로를 다시 읽어요
const wasParts = { ...parts }; const wasEnv = { ...env };
let s;
beforeEach(() => {
  s = { photos: [], zips: [], fits: [], reads: [], gone: [], photo: async () => new Blob([small], { type: 'image/jpeg' }) };
  Object.assign(parts, {
    photos: () => true, zips: () => true, photo: (x) => { s.photos.push(x); return s.photo(x); }, peek: async () => null,
    zip: async (x, read) => { const got = []; for (let at = 0; at < x.size; at += MB) got.push(await read(at, Math.min(MB, x.size - at))); s.zips.push([x.name, x.size, Buffer.concat(got)]); return [new Uint8Array(5000)]; },
  });
  const plugin = {
    addListener: async () => ({ remove() {} }), fitOpen: async () => {}, fitWrite: async () => {}, release: async () => {}, clear: async () => {},
    fit: async (x) => { s.fits.push(x); if (s.fitFails) throw s.fitFails; return { size: 3 * MB }; }, read: async ({ from, count }) => ({ data: Buffer.alloc(Math.min(count, 3 * MB - from)).toString('base64') }),
  };
  Object.assign(env, { plugin, able: () => true, awake: async () => { s.awake = (s.awake || 0) + 1; }, picker: { release: async ({ id }) => { s.gone.push(id); }, clear: async () => {} } });
});
afterEach(() => { stopFits(); saveMediaQuality('normal'); });
after(() => { Object.assign(parts, wasParts); Object.assign(env, wasEnv); });
const quiet = (t) => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'warn', () => {}); };

test('줄일 것만 표시함: 큰 사진·동영상. 작은 것·움직이는 그림·이미 눌린 동영상은 그대로 보낼 수 있음', async () => {
  const all = [big(), file('a.mp4', movie(8, 16 * MB), 'video/mp4'), big('작은.jpg', 90_000 * 10), file('a.gif', gif(3000, 3000, 3 * MB), 'image/gif'), file('b.mp4', movie(25, 11 * MB), 'video/mp4'), file('a.txt', '글')];
  assert.deepEqual(all.map(needsFit), all.map(() => false), '살펴보기 전');
  assert.deepEqual(await Promise.all(all.map(canFit)), all.map(() => true));
  assert.deepEqual(all.map(needsFit), [true, true, true, false, false, false], '가로가 2560 을 넘으면 가벼워도 해 봄');
});

test('원본: [파일]로 고른 것과 화질을 원본으로 둔 것은 20MB 를 넘을 때만 줄임. 화질은 이 기기에 남음', async () => {
  const [chosen, huge] = [big(), big('b.jpg', 25 * MB)];
  keepOriginal([chosen, huge]);
  assert.deepEqual([await canFit(chosen), needsFit(chosen), await canFit(huge), needsFit(huge)], [true, false, true, true]);
  const saved = new Map(); const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  assert.deepEqual([readMediaQuality(), saveMediaQuality('original', storage), [...saved]], ['normal', 'original', [['ohabout.mediaQuality', 'original']]]);
  const [one, film] = [big(), file('a.mp4', movie(8, 16 * MB), 'video/mp4')];
  assert.deepEqual([await canFit(one), await canFit(film), needsFit(one), needsFit(film)], [true, true, false, false]);
});

test('줄이지 못하면 원본, 원본이 20MB 를 넘으면 지금 말로 거절. 뒤로 가 일꾼이 멈춘 것일 수 있어 한 번 더 해 봄', async (t) => {
  quiet(t);
  let n = 0; s.photo = async () => { n += 1; if (n === 1) throw new Error('stopped'); return new Blob([small], { type: 'image/jpeg' }); };
  const a = big(); await canFit(a);
  assert.deepEqual([(await fitFile(a, 'a')).size, s.awake], [9000, 1]);
  s.photo = async () => { throw new Error('x'); };
  const b = big(); await canFit(b);
  assert.deepEqual([await fitFile(b, 'b') === b, needsFit(b), await fitFile(b, 'b') === b, s.photos.length], [true, false, true, 4], '원본으로 정한 것은 다시 하지 않음');
  s.photo = async () => null;
  const c = big('큰.jpg', 25 * MB); assert.equal(await canFit(c), true);
  await assert.rejects(fitFile(c, 'c'), { code: 'file_too_large', message: '큰.jpg 파일은 20MB가 넘어 보낼 수 없어요.' });
  s.fitFails = Object.assign(new Error('x'), { code: 'too_large' });
  const film = file('a.mp4', movie(8, 16 * MB), 'video/mp4'); await canFit(film);
  assert.equal(await fitFile(film, 'd'), film);
  assert.deepEqual([s.fits[0].side, s.fits[0].max, s.fits[0].target < s.fits[0].max], [720, Math.floor(16 * MB * 0.7), true]);
});

test('부품이 없는 곳(Android)도 사진과 zip 은 됨. 에이전트 입력칸처럼 살펴보지 않은 파일은 손대지 않음', async () => {
  env.able = () => false;
  const a = big(); const film = file('a.mp4', movie(8, 16 * MB), 'video/mp4');
  assert.deepEqual([await canFit(a), needsFit(a), await canFit(film), needsFit(film)], [true, true, true, false]);
  const plain = { key: 'p', name: 'IMG_1.jpeg', mime: 'image/jpeg', blob: big() };
  await keepFile({ place: async (bytes) => ({ bytes }) }, plain);
  assert.deepEqual([plain.blob.size, s.photos.length], [3 * MB, 0]);
});

test('고르기 창에 둔 큰 파일: 화면으로 다 옮기지 않고 조각으로 읽어 묶고, 다 묶으면 원본을 지움. 사진은 읽어 와 줄임. 옛 앱은 지금처럼 이름만', async () => {
  const [csv, jpg] = [Buffer.alloc(21 * MB, 65), jpeg(8064, 6048, 21 * MB)];
  const box = { v: csv, p: jpg };
  const picker = { addListener: async () => ({ remove() {} }), release: async ({ id }) => { s.gone.push(id); }, clear: async () => {},
    files: async (x) => { s.asked = x; return { files: s.answer }; },
    read: async ({ id, from, count }) => { assert.ok(count <= 384 * 1024); return { data: box[id].subarray(from, from + count).toString('base64') }; } };
  env.picker = picker;
  const row = (id, name, mime, more) => ({ id, name, mime, size: 21 * MB, big: true, ...more });
  s.answer = [row('v', '자료.csv', 'text/csv', { held: true }), row('p', '큰.jpg', 'image/jpeg', { held: true })];
  const pick = (o) => filePicker(picker).pick('files', { many: 5, max: 20 * MB, ...o });
  const got = await pick({ fit: true });
  assert.deepEqual([s.asked, got.files.map((f) => [f.name, f.size, !!heldVideo(f)]), got.big, s.gone], [{ many: 5, max: 20 * MB, keepMax: 300 * MB }, [['자료.csv', 0, true], ['큰.jpg', 21 * MB, false]], [], ['p']]);
  assert.deepEqual([await canFit(got.files[0]), await canFit(got.files[1])], [true, true]);
  const zip = await fitFile(got.files[0], 'v');
  assert.deepEqual([zip.name, zip.type, zip.size, s.zips[0][0], s.zips[0][2].equals(csv), s.gone], ['자료.csv.zip', 'application/zip', 5000, '자료.csv', true, ['p', 'v']]);
  s.answer = [row('x', '영상 모음.zip', 'application/zip', { held: true })];
  assert.equal(await canFit((await pick({ fit: true })).files[0]), false, '이미 묶인 것');
  assert.deepEqual([(await pick({})).big, s.asked], [['영상 모음.zip'], { many: 5, max: 20 * MB }], '에이전트 판');
  s.answer = [row('y', '자료.csv', 'text/csv', {})];
  assert.deepEqual([(await pick({ fit: true })).big, s.gone.at(-1)], [['자료.csv'], 'y'], '옛 앱');
});

test('사진 판: 20MB 넘는 사진도 가져와 줄일 수 있고, 줄일 수 없으면 지금처럼 알림', async () => {
  const asked = []; let bytes = jpeg(8064, 6048, 21 * MB);
  const lib = photoLibrary({ addListener: async () => ({ remove() {} }), release: async () => {}, prepare: async (x) => { asked.push(x); return { name: 'IMG_9.jpeg', mime: 'image/jpeg', size: bytes.length }; }, read: async ({ from, count }) => ({ data: bytes.subarray(from, from + count).toString('base64') }) });
  const got = await lib.bring('사진/1', { max: 20 * MB, fit: true });
  assert.deepEqual([asked[0], got.size, needsFit(got)], [{ id: '사진/1', max: 20 * MB, keepMax: 300 * MB }, 21 * MB, true]);
  bytes = gif(3000, 3000, 21 * MB);
  await assert.rejects(lib.bring('a', { max: 20 * MB, fit: true }), { code: 'too_large' });
});

test('찍은 위치: 위치 빼기에는 원본이 아니라 줄인 것이 가고, 이름·크기·가로세로도 줄인 것으로', async () => {
  const seen = [];
  const f = { key: 'k', name: '화면.png', mime: 'image/png', blob: file('화면.png', png(5120, 2880, 5 * MB), 'image/png') };
  await canFit(f.blob);
  await keepFile({ place: async (bytes) => { seen.push(bytes.byteLength); return { bytes }; } }, f);
  assert.deepEqual([seen, f.name, f.mime, f.size, f.w, f.h, f.blob.name], [[9000], '화면.jpg', 'image/jpeg', 9000, 2560, 1920, '화면.jpg']);
});

/** 방 하나. 보내기는 RoomScreen 의 deliver 와 같은 차례 */
function chat() {
  const room = { epoch: 1, on() {}, off() {}, drafts: null, sent: [], ups: [] };
  room.uploadFile = async (_r, bytes, { name, mime }) => { room.ups.push([name, mime, bytes.length ?? bytes.byteLength]); return { id: `s-${name}` }; };
  const d = roomDraft(room, 1, 3, null);
  const deliver = (item, still) => sendWithFiles(item, { room, still, onUp: (files) => d.shown(item.cid, files), post: async (body) => { if (item.uploads) d.posting(item.cid); room.sent.push(body.body || (body.files || []).join()); } });
  const request = (f) => messageRequest(f, { members: [], meId: 1 });
  return {
    room, d,
    say: (text) => { d.edit({ text }); return d.post((f, cid) => outItem({ roomId: 3, me, cid, text: f.text, files: f.files, body: request({ ...f, clientId: cid }) }), deliver); },
    photos: async (files) => { const item = await photoItem({ files, request, roomId: 3, me }); return { cid: item.cid, done: d.push(item, deliver) }; },
    shown: () => pendingFor(d.snapshot().outbox, 3, null, []).flatMap((m) => (m.meta.files || []).map((f) => [f.name, f.size, f.w, f.h])),
  };
}

test('바로 보내기: 줄이는 동안 보내는 중 줄이 보이고 다른 글이 먼저 가며, 다 줄면 새 이름과 크기로 감', async () => {
  let go; s.photo = () => new Promise((ok) => { go = () => ok(new Blob([small], { type: 'image/jpeg' })); });
  const c = chat(); let held; const hold = new Promise((ok) => { held = ok; });
  const up = c.room.uploadFile; c.room.uploadFile = async (...x) => { await hold; return up(...x); };
  const { done } = await c.photos([file('화면.png', png(5120, 2880, 5 * MB), 'image/png')]);
  await until(() => go, '줄이기');
  assert.deepEqual(c.shown(), [['화면.png', 5 * MB, 5120, 2880]]);
  await c.say('먼저 가는 글');
  assert.deepEqual(c.room.sent, ['먼저 가는 글']);
  go(); await until(() => c.shown()[0][1] === 9000, '줄이기 끝');
  assert.deepEqual(c.shown(), [['화면.jpg', 9000, 2560, 1920]]);
  held(); await done;
  assert.deepEqual([c.room.ups, c.room.sent.at(-1), s.photos.length], [[['화면.jpg', 'image/jpeg', 9000]], 's-화면.jpg', 1]);
});

test('입력칸: 큰 사진은 바로 그림이 보이고 보낼 수 있으며, 줄인 뒤 새 이름으로 올려 둠. [파일] 칸으로 고른 것은 원본', async (t) => {
  let go; s.photo = () => new Promise((ok) => { go = () => ok(new Blob([small], { type: 'image/jpeg' })); });
  const page = await phone(t); const c = chat(); const said = [];
  globalThis.ResizeObserver ||= class { observe() {} disconnect() {} };
  await page.open(Composer, { room: c.room, roomId: 3, draft: c.d, members: [], me, toast: (x) => said.push(x), onOpenFile() {}, onSend() {}, onPost() {} });
  const input = (i) => page.all('input')[i];
  const pick = (i, ...files) => page.run(async () => { const el = input(i); page.propsOf(el).onChange({ target: Object.assign(el, { files, value: '' }) }); await rest(30); });
  await pick(1, file('화면.png', png(5120, 2880, 5 * MB), 'image/png'));
  await page.run(() => until(() => go, '줄이기'));
  const [f] = c.d.snapshot().files;
  assert.deepEqual([f.name, !!f.preview, !!f.pending], ['화면.png', true, false]);
  await page.run(async () => { go(); await until(() => c.room.ups.length === 1, '올리기'); await rest(5); });
  assert.deepEqual([c.room.ups, c.d.snapshot().files.map((x) => [x.name, x.size, x.w, !!x.pending])], [[['화면.jpg', 'image/jpeg', 9000]], [['화면.jpg', 9000, 2560, false]]]);
  await pick(2, big('원본.jpg')); await page.run(() => until(() => c.room.ups.length === 2, '올리기'));
  assert.deepEqual([c.room.ups[1], s.photos.length, said], [['원본.jpg', 'image/jpeg', 3 * MB], 1, []]);
});

test('여러 장을 줄이는 중에 보내면: 앞의 것을 올리는 사이 먼저 다 줄인 뒤의 것도 줄인 것으로 감', async () => {
  const gates = []; s.photo = () => new Promise((ok) => { gates.push(() => ok(new Blob([small], { type: 'image/jpeg' }))); });
  const [a, b] = [big('a.jpg'), big('b.jpg')];
  assert.deepEqual([await canFit(a), await canFit(b)], [true, true]);
  const uploads = [a, b].map((blob, i) => ({ key: `k${i}`, name: blob.name, mime: blob.type, size: blob.size, image: true, blob }));
  const first = fitFile(a, 'k0'); const second = fitFile(b, 'k1'); // 입력칸이 시작해 둔 것
  await until(() => gates.length === 1, 'a');
  const keepA = keepFile({ place: async (bytes) => { gates[1](); await second; return { bytes }; } }, uploads[0]); // a 의 위치를 빼는 사이 b 가 끝남
  gates[0](); await first; await until(() => gates.length === 2, 'b'); await keepA;
  assert.equal(needsFit(b), true);
  await keepFile({ place: async (bytes) => ({ bytes }) }, uploads[1]);
  assert.deepEqual([uploads.map((u) => u.size), s.photos.length], [[9000, 9000], 2]);
  assert.equal(needsFit(uploads[1].blob), false);
});

test('입력칸: 붙이자마자 담겨 바로 보내도 빠지지 않고, 줄일 것이 없는 사진은 고리 없이 함께 올라감', async (t) => {
  const page = await phone(t); const c = chat();
  await page.open(Composer, { room: c.room, roomId: 3, draft: c.d, members: [], me, toast() {}, onOpenFile() {}, onSend() {}, onPost() {} });
  const el = page.all('input')[1]; let now;
  await page.run(async () => { page.propsOf(el).onChange({ target: Object.assign(el, { files: [big('a.jpg'), file('b.jpg', jpeg(800, 600, 5000), 'image/jpeg')], value: '' }) }); now = c.d.snapshot().files.map((f) => f.name); await until(() => c.room.ups.length === 2, '올리기'); await rest(5); });
  assert.deepEqual([now, c.room.ups.map(([n, , size]) => [n, size]).sort(), c.d.snapshot().files.map((f) => !!f.pending)], [['a.jpg', 'b.jpg'], [['a.jpg', 9000], ['b.jpg', 5000]], [false, false]]);
  assert.equal(s.photos.length, 1);
});

test('설정 › 화면: 사진·동영상 화질을 고르면 이 기기에 남음', async (t) => {
  const page = await phone(t);
  await page.open(DisplayPage, { theme: { mode: 'light', accent: 'blue' }, onTheme() {}, onBack() {} });
  await page.press('원본');
  assert.equal(readMediaQuality(), 'original');
  const [group] = page.all('[aria-label="사진·동영상 화질"]');
  const [normal, original] = group.querySelectorAll('button');
  assert.deepEqual([normal, original].map((x) => [x.textContent, x.getAttribute('aria-checked')]), [['보통', 'false'], ['원본', 'true']]);
  await page.on(normal, 'onClick');
  assert.equal(readMediaQuality(), 'normal');
});
