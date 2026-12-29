// 아이폰 사진(HEIC): Mac 화면은 HEIC 를 그리지 못해, 메인이 JPEG 로 바꿔 대화·미리보기에 그림으로 보여요(S2M-14). AI 에게는 지금처럼 파일로 건네요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { buildPreview, heicPicture } from '../electron/preview.mjs';
import { imageSize } from '../electron/ai/aiStore.mjs';
import { collectAttachments } from '../electron/attachments.mjs';
import { shelf } from '../electron/roomShelf.mjs';
import { settled } from '../src/lib/failure.js';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ FilePreview: 'src/components/FilePreview.jsx', AttachChips: 'src/components/Attach.jsx#AttachChips' });

// 64x32 로 찍고 옆으로 세운(방향 6) 빨간 그림
const HEIC = Buffer.from('AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABw21ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAAA5mlwcnAAAADFaXBjbwAAABNjb2xybmNseAACAAIABoAAAAAMY2xsaQDLAEAAAAAUaXNwZQAAAAAAAABAAAAAIAAAAAlpcm90AwAAABBwaXhpAAAAAAMICAgAAABxaHZjQwEDcAAAALAAAAAAAB7wAPz9+PgAAAsDoAABABdAAQwB//8DcAAAAwCwAAADAAADAB5wJKEAAQAjQgEBA3AAAAMAsAAAAwAAAwAeoBQgQcGMI4h7kWVTcCAgYAiiAAEACUQBwGHiyEBTJAAAABlpcG1hAAAAAAAAAAEAAQaBAgMFhoQAAAAsaWxvYwAAAABEAAACAAEAAAABAAACGwAAAC0AAgAAAAEAAAH3AAAAJAAAAAFtZGF0AAAAAAAAAGEAAAAGRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAAAAAApKAGvotb5Q+/4rD5JQJ/4u4GpVtOA6/LLbvFAoa9kTa+awepJ94l1YqY=', 'base64');
const jpegOf = (src) => { assert.match(src, /^data:image\/jpeg;base64,/); return imageSize(Buffer.from(src.slice(src.indexOf(',') + 1), 'base64')); };
const inTmp = async (work) => { const root = mkdtempSync(join(tmpdir(), 'room-heic-')); try { await work(join(root, 'preview-tmp')); } finally { rmSync(root, { recursive: true, force: true }); } };

test('HEIC 를 JPEG 로: 찍은 방향대로 세우고, 긴 변만 줄이고(늘리지 않음), 임시 파일을 남기지 않음', { skip: process.platform !== 'darwin' }, () => inTmp(async (tmp) => {
  const { width, height } = jpegOf(await heicPicture(HEIC, tmp, 1280));
  assert.deepEqual([width, height], [32, 64]);
  const [a, b] = await Promise.all([heicPicture(HEIC, tmp, 16), heicPicture(HEIC, tmp)]);
  assert.deepEqual([jpegOf(a).height, jpegOf(b).height], [16, 64]);
  assert.deepEqual(readdirSync(tmp), []);
}));

test('열 수 없는 HEIC 는 다시 해도 같은 실패라 ↻ 를 두지 않고, 다음 그림은 그대로 바꿈', { skip: process.platform !== 'darwin' }, () => inTmp(async (tmp) => {
  const bad = heicPicture(HEIC.subarray(0, 300), tmp);
  const good = heicPicture(HEIC, tmp);
  await assert.rejects(bad, (e) => e.local === true && settled(e));
  await assert.rejects(heicPicture(Buffer.from('<script>'), tmp), (e) => settled(e));
  assert.equal(jpegOf(await good).height, 64);
  assert.deepEqual(readdirSync(tmp), []);
}));

test('미리보기: 이름이나 종류가 무엇이든 내용이 HEIC 면 그림으로, 깨졌으면 이름·크기만', { skip: process.platform !== 'darwin' }, () => inTmp(async (tmp) => {
  for (const file of [{ name: 'IMG_1.HEIC', mime: 'image/heic' }, { name: 'IMG_1.HEIC', mime: '' }, { name: 'a.jpg', mime: 'image/jpeg' }]) {
    const r = await buildPreview({ ...file, bytes: HEIC }, tmp);
    assert.equal(r.kind, 'image');
    assert.equal(jpegOf(r.src).height, 64);
  }
  const { kind, note } = await buildPreview({ name: 'a.heic', mime: 'image/heic', bytes: HEIC.subarray(0, 300) }, tmp);
  assert.deepEqual([kind, note], ['none', '열 수 없는 이미지예요.']);
}));

test('메인 file:image: 대화의 작은 그림은 1280, 크게 보기는 4096 까지로 바꿔 넘김', async () => {
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const from = src.indexOf("handle('file:image'");
  const code = src.slice(from, src.indexOf('\n});', from) + 4);
  for (const mime of ['image/heic', 'image/heif']) {
    let run; const asked = [];
    new Function('handle', 'roomFileBytes', 'roomNo', 'fileNo', 'localError', 't', 'heicPicture', 'previewTmp', 'FULL_EDGE', 'THUMB_EDGE', code)( // eslint-disable-line no-new-func
      (_name, fn) => { run = fn; }, async () => ({ bytes: HEIC, mime }), Number, String, (m) => new Error(m), (k) => k, async (b, tmp, edge) => { asked.push([b === HEIC, tmp, edge]); return 'data:jpeg'; }, 'tmp', 4096, 1280);
    assert.deepEqual([await run(1, 'f'), await run(1, 'f', true)], ['data:jpeg', 'data:jpeg']);
    assert.deepEqual(asked, [[true, 'tmp', 1280], [true, 'tmp', 4096]]);
  }
});

test('채널 정보의 파일에서도 그림이고, AI 에게는 그림이 아니라 파일로 건넴', () => {
  const file = { id: 'a1', name: 'IMG_1.HEIC', mime: 'image/heic', size: 10 };
  const { rows } = shelf([{ id: 1, threadId: null, authorName: '가', createdAt: '2026-12-27' }], () => ({ text: '', files: [file] }));
  assert.equal(rows[0].files[0].image, true);
  const { files } = collectAttachments({ meta: { files: [{ ...file, image: true }, { ...file, id: 'a2', mime: 'image/png', image: true }] } });
  assert.deepEqual(files.map((f) => f.image), [false, true]);
});

for (const [name, code, again] of [['열 수 없는 사진에는 까닭만', 'unreadable', false], ['잠깐 받지 못한 사진에는 [다시 시도]', 'timeout', true]]) {
  test(`크게 보기: ${name}`, async (t) => {
    const v = await mac(t, mods);
    const why = '열 수 없는 이미지예요.';
    const fail = async () => { throw Object.assign(new Error(why), { code }); };
    await v.open(mods.FilePreview, { file: { id: code, name: 'IMG_1.HEIC', image: true }, source: { key: 'room:1', full: fail, thumb: fail, preview: fail }, onClose() {} });
    await v.settle();
    assert.equal(!!v.button('다시 시도'), again);
    if (!again) assert.ok(v.text().includes(why));
  });
}

// 재검토(4dbf5337b) 4~7번
test('크게 보는 그림은 대화의 작은 그림들을 기다리지 않아요', { skip: process.platform !== 'darwin' }, () => inTmp(async (tmp) => {
  const done = [];
  await Promise.all([...[1, 2, 3, 4, 5].map((n) => heicPicture(HEIC, tmp, 16).then(() => done.push(n))), heicPicture(HEIC, tmp).then(() => done.push('큰 그림'))]);
  assert.ok(done.indexOf('큰 그림') < 3, done.join(' '));
}));
test('넘겨 보는 동안 HEIC 는 하나씩, 지금 보는 장부터 바꾸고 지나간 장은 하지 않아요', async () => {
  const asked = []; let open;
  globalThis.window = { room: { fileImage: (_r, id, full) => { asked.push([id, full]); return new Promise((r) => { open = () => r(`data:${id}`); }); } } };
  const { fullOf, forgetFulls, leaveFull, roomFiles } = await import('../src/lib/fileSource.js');
  const source = roomFiles(1); const f = (id) => ({ id, mime: 'image/heic' }); const tick = () => new Promise((r) => setTimeout(r, 0));
  const first = fullOf(source, f('a'), { here: false }); await tick();
  const passed = { here: false }; const gone = fullOf(source, f('b'), passed).catch((e) => e.code);
  const beside = fullOf(source, f('c'), { here: false }); const here = fullOf(source, f('d'), { here: true });
  assert.deepEqual(asked, [['a', true]], '하나씩');
  leaveFull(source, f('b'), passed);
  open(); await first; await tick();
  assert.deepEqual(asked.at(-1), ['d', true], '지금 보는 장 먼저');
  open(); assert.equal(await here, 'data:d'); await tick();
  assert.deepEqual(asked.at(-1), ['c', true]);
  open(); await beside;
  assert.equal(await gone, 'not_needed');
  assert.equal(asked.length, 3);
  forgetFulls();
});
test('시간 초과나 디스크 사정으로 못 바꾼 것은 "열 수 없는 이미지"라고 하지 않고, 다음에 열면 다시 바꿔요', { skip: process.platform !== 'darwin' }, () => inTmp(async (tmp) => {
  writeFileSync(tmp, ''); // 임시 폴더를 만들 수 없음
  const file = { name: 'IMG_1.HEIC', mime: 'image/heic', bytes: HEIC };
  await assert.rejects(buildPreview(file, tmp), (e) => !settled(e));
  await assert.rejects(buildPreview({ name: 'a.pdf', mime: 'application/pdf', bytes: Buffer.from('%PDF-1.4') }, tmp), (e) => !settled(e), 'PDF 도');
  rmSync(tmp);
  assert.equal((await buildPreview(file, tmp)).kind, 'image');
}));
test('입력칸: 그릴 수 없는 사진의 칸에는 파일 이름과 크기가 보여요', async (t) => {
  const v = await mac(t, mods);
  const good = { id: 'g', name: 'good.png', image: true, size: 10 }; const bad = { id: 'x', name: 'IMG_9.HEIC', image: true, size: 2048 };
  const source = { key: 'solo:tile', thumb: async (f) => { if (f.id === 'x') throw new Error('x'); return 'data:image/png;base64,AA=='; } };
  await v.open(mods.AttachChips, { attach: { files: [good, bad], failures: [], uploads: [], uploading: 0, source, remove() {} }, onToast() {} });
  await v.settle();
  assert.match(v.text(), /IMG_9\.HEIC/);
  assert.match(v.text(), /HEIC · 2/);
  assert.doesNotMatch(v.text(), /good\.png/, '그림으로 보이는 것에는 이름을 겹치지 않음');
});
test('공유 상자에서 올린 HEIC·HEIF 도 사진으로 적혀요', () => {
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const MIME = new Function(`${/^const MIME = \{.*\};$/m.exec(src)[0]} return MIME;`)(); // eslint-disable-line no-new-func
  assert.deepEqual(['IMG_1.HEIC', 'b.heif', 'c.JPG'].map((x) => MIME[extname(x).toLowerCase()]), ['image/heic', 'image/heif', 'image/jpeg']);
});
