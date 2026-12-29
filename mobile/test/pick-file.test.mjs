// ＋ 판의 [파일]·[사진]이 iOS 창을 바로 여는지(S2I-07, bridge/pickFile.js·ui/PhotoSheet.jsx): 고른 것 읽어 오기, 그만두기, 한도, 한글 이름, 부품이 없는 앱.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, phone } from './support/screen.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const { filePicker, phonePicker } = await load('bridge/pickFile.js');
const { env, fitVideo, heldVideo, needsFit, stopFits } = await load('bridge/videoFit.js');
const { default: PhotoSheet } = await load('ui/PhotoSheet.jsx');
const { default: Composer } = await load('ui/Composer.jsx');
const { AiAttachButton, useAiFiles } = await load('ui/AiParts.jsx');
const { roomDraft } = await load('ui/roomDraft.js');
await load('ui/Game.jsx'); // 입력칸이 한가할 때 스스로 불러오는 화면
const was = { ...env };
afterEach(() => { stopFits(); Object.assign(env, was); });
const MB = 1024 * 1024;
const rest = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });

/** 고르기 창 흉내: answer 는 고른 것. 내용은 bytes[번호] */
function fake(answer, bytes = {}) {
  const s = { asked: [], reads: [], gone: [], ears: 0 };
  let ear = () => {};
  const open = (kind) => async (x) => { s.asked.push([kind, x]); if (answer instanceof Error) throw answer; const files = typeof answer === 'function' ? await answer(() => ear({ count: 1 })) : answer; return { files }; };
  s.plugin = {
    addListener: async (_, fn) => { ear = fn; s.ears += 1; return { remove: () => { s.ears -= 1; } }; },
    files: open('files'), photos: open('photos'),
    read: async ({ id, from, count }) => { s.reads.push(id); if (!bytes[id]) throw Object.assign(new Error('gone'), { code: 'gone' }); return { data: Buffer.from(bytes[id].subarray(from, from + count)).toString('base64') }; },
    release: async ({ id }) => { s.gone.push(id); },
  };
  return s;
}
const one = (id, name, size, more = {}) => ({ id, name, mime: 'text/plain', size, ...more });

test('고른 것: 한 바이트도 다르지 않게, 풀어 쓴 한글 이름은 붙여서, 읽은 사본은 지움. 그만두면 말없이 비어요', async () => {
  const long = Uint8Array.from({ length: 900 * 1024 }, (_, i) => i % 251);
  const s = fake([one('a', '회의록.txt'.normalize('NFD'), long.length), one('b', '빈 파일', 0, { mime: '' })], { a: long });
  const got = await filePicker(s.plugin).pick('files', { many: 5, max: 20 * MB });
  assert.deepEqual(got.files.map((f) => [f.name, f.type, f.size]), [['회의록.txt', 'text/plain', long.length], ['빈 파일', '', 0]]);
  assert.deepEqual(new Uint8Array(await got.files[0].arrayBuffer()), long);
  assert.deepEqual([s.asked, s.gone, s.ears], [[['files', { many: 5, max: 20 * MB }]], ['a', 'b'], 0]);
  const none = await filePicker(fake([]).plugin).pick('photos', { many: 5, max: 1 });
  assert.deepEqual([none.files, none.big, none.failed, none.over], [[], [], [], false]);
});

test('한도를 넘는 것은 읽지 않아요: 동영상은 들고 있다가 줄이고, 나머지는 이름만. 넘치게 고른 것과 못 가져온 것도 갈라요', async () => {
  const film = one('v', 'IMG_1.mov', 90 * MB, { mime: 'video/quicktime', big: true, seconds: 50, poster: '' });
  const all = [film, one('z', '큰 묶음.zip', 90 * MB, { big: true }), { name: '없음.pdf', failed: true }, one('x', '사라짐.txt', 3), one('c', '셋.txt', 1), one('d', '넷.txt', 1)];
  const s = fake(all, { c: new Uint8Array(1), d: new Uint8Array(1) });
  const got = await filePicker(s.plugin).pick('files', { many: 2, max: 20 * MB, fit: true });
  assert.deepEqual([got.files.map((f) => f.name), got.big, got.failed, got.over], [['IMG_1.mov', '셋.txt'], ['큰 묶음.zip'], ['없음.pdf', '사라짐.txt'], true]);
  assert.deepEqual([needsFit(got.files[0]), heldVideo(got.files[0]).size, s.reads], [true, 90 * MB, ['x', 'c']]);
  assert.deepEqual(s.gone, ['z', 'x', 'c', 'd'], '큰 동영상의 원본은 줄일 때까지 두어요');
  // 에이전트 판(fit 없음)이나 너무 긴 동영상은 이름만
  assert.deepEqual((await filePicker(fake([film]).plugin).pick('files', { many: 2, max: 20 * MB })).big, ['IMG_1.mov']);
  assert.deepEqual((await filePicker(fake([{ ...film, seconds: 900 }]).plugin).pick('files', { many: 2, max: 20 * MB, fit: true })).big, ['IMG_1.mov']);
});

test('들고 있던 큰 동영상: 원본을 화면으로 옮기지 않고 번호로 줄이고, 다 줄이면 원본을 지움. 취소하면 되돌릴 수 있게 둠', async (t) => {
  t.mock.method(console, 'error', () => {});
  const s = fake([one('v', 'IMG_1.mov', 90 * MB, { mime: 'video/quicktime', big: true, seconds: 50, poster: '' })]);
  const fits = []; let hold = null;
  const plugin = { addListener: async () => ({ remove() {} }), fitOpen: () => assert.fail('조각으로 옮기지 않음'), release: async () => {},
    fit: async (x) => { fits.push(x); await hold; return { size: 3 }; }, read: async () => ({ data: Buffer.from([1, 2, 3]).toString('base64') }) };
  Object.assign(env, { plugin, picker: s.plugin, able: () => true });
  const [film] = (await filePicker(s.plugin).pick('photos', { many: 1, max: 20 * MB, fit: true })).files;
  hold = new Promise(() => {});
  const { stopFit } = await load('bridge/videoFit.js');
  const going = fitVideo(film, 'k'); await rest(5); stopFit(['k']);
  await assert.rejects(going, { code: 'cancelled' });
  assert.deepEqual(s.gone, []);
  hold = null;
  const small = await fitVideo(film, 'k2');
  assert.deepEqual([small.name, small.size, fits.at(-1).picked, 'photo' in fits.at(-1), s.gone], ['IMG_1.mov', 3, 'v', false, ['v']]);
});

// ---------- 판에서 누르기
async function sheet(t, props) {
  const s = await phone(t); const said = []; const got = []; let closed = 0; const clicks = [];
  s.doc.addEventListener ||= () => {}; s.doc.removeEventListener ||= () => {};
  await s.open(PhotoSheet, { open: true, onClose: () => { closed += 1; }, able: false, onPhotos() {}, onFiles: (f) => got.push(f.map((x) => x.name)), toast: (text, tone) => said.push([text, tone]), ...props });
  for (const [i, el] of s.all('input').entries()) el.click = () => clicks.push(i);
  return { s, said, got, clicks, closed: () => closed };
}
const press = async (x, name) => { await x.s.press(name); await x.s.run(() => rest(5)); };

test('[파일]·[사진]은 iOS 창을 바로 열고 고른 것을 담아요. 웹 화면의 파일 칸은 누르지 않아요', async (t) => {
  const p = fake([one('a', '표.csv', 1)], { a: new Uint8Array(1) });
  const x = await sheet(t, { picker: filePicker(p.plugin, () => true), limit: 3 });
  await press(x, '파일'); await press(x, '사진');
  assert.deepEqual([p.asked.map(([kind, { many }]) => [kind, many]), x.got, x.clicks, x.said, x.closed()], [[['files', 3], ['photos', 3]], [['표.csv'], ['표.csv']], [], [], 2]);
  await press(x, '카메라');
  assert.deepEqual(x.clicks, [0], '카메라는 바로 열리는 파일 칸 그대로');
});

test('부품이 없는 앱은 지금까지의 파일 칸', async (t) => {
  const old = await sheet(t, { picker: filePicker(fake([]).plugin, () => false) });
  await press(old, '파일');
  assert.deepEqual([old.clicks, old.got], [[2], []]);
});
test('창을 열지 못하면 파일 칸으로', async (t) => {
  t.mock.method(console, 'error', () => {});
  const bad = await sheet(t, { picker: filePicker(fake(new Error('unavailable')).plugin, () => true) });
  await press(bad, '사진');
  assert.deepEqual([bad.clicks, bad.said], [[1], []]);
});
test('고르지 않고 닫으면 조용히', async (t) => {
  const none = await sheet(t, { picker: filePicker(fake([]).plugin, () => true) });
  await press(none, '파일');
  assert.deepEqual([none.clicks, none.said, none.got], [[], [], []]);
});

test('알림: 너무 큰 파일은 한도와 이름을', async (t) => {
  const big = await sheet(t, { max: 10 * MB, picker: filePicker(fake([one('z', '묶음.zip', 90 * MB, { big: true })]).plugin, () => true) });
  await press(big, '파일');
  assert.deepEqual([big.said, big.got], [[['묶음.zip 파일은 10MB가 넘어 보낼 수 없어요.', 'bad']], []]);
});
test('알림: 오래 걸리면 가져오는 중', async (t) => {
  const slow = await sheet(t, { picker: filePicker(fake(async (taken) => { taken(); await rest(800); return [one('a', '표.csv', 1)]; }, { a: new Uint8Array(1) }).plugin, () => true) });
  await slow.s.press('파일'); await slow.s.run(() => rest(900));
  assert.deepEqual([slow.said, slow.got], [[['가져오는 중', undefined]], [['표.csv']]]);
});
test('알림: 다 찼으면 창을 열지 않고 바로', async (t) => {
  const p = fake([]);
  const full = await sheet(t, { limit: 0, picker: filePicker(p.plugin, () => true) });
  await press(full, '파일');
  assert.deepEqual([p.asked, full.closed(), full.said.map(([, tone]) => tone)], [[], 0, ['bad']]);
});

// ---------- 고르는 수와 받는 곳
test('채널 입력칸: 고르기 창에서는 남은 자리만큼만 고르고, 다 찼으면 창을 열지 않고 알림', async (t) => {
  const asked = []; let next = 0;
  t.mock.method(phonePicker, 'can', () => true);
  t.mock.method(phonePicker, 'pick', async (kind, { many }) => { asked.push([kind, many]); const files = [new File(['a'], `${next += 1}.txt`)]; return { files, big: [], failed: [], over: false, drop() {} }; });
  const s = await phone(t); const said = [];
  s.doc.addEventListener ||= () => {}; s.doc.removeEventListener ||= () => {};
  const room = { epoch: 1, on() {}, off() {}, remote: { on() {}, off() {}, macs: [] }, uploadFile: async (_r, _b, { name }) => ({ id: name }), content: {} };
  const draft = roomDraft(room, 1, 3, null);
  await s.open(Composer, { room, roomId: 3, draft, members: [], me: { id: 1 }, toast: (text) => said.push(text), onOpenFile() {}, onSend() {}, onPost() {}, onPhotos() {} });
  for (const kind of ['파일', '사진', '파일', '사진', '파일', '사진']) { await s.press('넣기'); await s.press(kind); await s.run(() => rest(20)); }
  assert.deepEqual(asked, [['files', 5], ['photos', 4], ['files', 3], ['photos', 2], ['files', 1]]);
  assert.deepEqual([draft.snapshot().files.length, said], [5, ['한 메시지에 파일은 5개까지 붙일 수 있어요.']]);
});
test('에이전트 입력칸: 가져오는 사이에 다른 파일을 담았으면 그것까지 세어 한도를 알림', async (t) => {
  let bring; const asked = [];
  t.mock.method(phonePicker, 'can', () => true);
  t.mock.method(phonePicker, 'pick', (kind, { many }) => { asked.push(many); return new Promise((done) => { bring = () => done({ files: [new File(['c'], '다.txt'), new File(['d'], '라.txt')], big: [], failed: [], over: false, drop() {} }); }); });
  const s = await phone(t); const said = []; let mine;
  s.doc.addEventListener ||= () => {}; s.doc.removeEventListener ||= () => {};
  const limits = { count: 2, size: MB, total: 2 * MB };
  function Box() {
    mine = useAiFiles(limits, (text) => said.push(text));
    return React.createElement(AiAttachButton, { onFiles: mine.add, limits, added: mine.files, onRemove: mine.remove, toast() {} });
  }
  await s.open(Box, {});
  await s.press('파일 첨부'); await s.press('파일');
  await s.run(() => mine.add([new File(['a'], '가.txt')]));
  await s.run(async () => { bring(); await rest(20); });
  assert.deepEqual([asked, mine.files.map((f) => f.name), said.length], [[2], ['가.txt', '다.txt'], 1], '넘친 것은 말없이 버리지 않아요');
});

test('iPhone 부품의 모두 지우기: 떠 있는 창을 닫고, 받던 것을 멈추고, 기다리던 답을 바로 한 번만 줌', () => {
  const swift = read('ios/App/App/OhaboutPickPlugin.swift');
  const clear = swift.slice(swift.indexOf('@objc func clear('));
  for (const step of [/shown\?\.presentingViewController\?\.dismiss\(animated: true\)/, /self\.done\(\[\]\)/, /self\.intake\.stop\(\)/, /for call in self\.fetching\.values \{ call\.resolve\(\["files": \[\]\]\) \}/, /self\.fetching = \[:\]/, /PickedFile\.clear\(\); call\.resolve\(\)/]) assert.match(clear, step);
  assert.match(swift, /intake\.hold\(source\.loadFileRepresentation\(/, 'iCloud 받기를 멈출 수 있게 들고 있음');
  assert.match(swift, /guard let call = self\.fetching\.removeValue\(forKey: call\.callbackId\) else \{ return \}/, '이미 답한 것은 다시 답하지 않음');
});

test('iPhone 부품: 앱에 들어 있고, 밖으로 보내거나 기록하거나 사진 보관함을 읽는 길이 없음', () => {
  const swift = read('ios/App/App/OhaboutPickPlugin.swift') + read('ios/App/App/OhaboutPickedFile.swift');
  assert.doesNotMatch(swift, /URLSession|print\(|NSLog|os_log|CAPLog|PHPhotoLibrary|PHAsset\b|requestAuthorization/);
  assert.match(swift, /UIDocumentPickerViewController\(forOpeningContentTypes: \[\.item\], asCopy: true\)/);
  assert.match(swift, /guard UUID\(uuidString: id\) != nil else \{ return nil \}/, '번호가 아닌 글로 다른 자리를 읽지 못하게');
  assert.match(swift, /PhotoFile\.picture\(data\)/, '사진의 찍은 자리는 최근 사진에서 고른 것과 같게 뺌');
  assert.match(read('ios/App/App/SceneDelegate.swift'), /registerPluginInstance\(OhaboutPickPlugin\(\)\)/);
  for (const file of [/OhaboutPickPlugin\.swift/g, /OhaboutPickedFile\.swift/g]) assert.equal(read('ios/App/App.xcodeproj/project.pbxproj').match(file).length, 6);
  // 남은 저장 공간을 보는 자리(OhaboutVideoFit.swift)의 사유. 없으면 App Store 가 올린 앱을 돌려보내요
  assert.match(read('ios/App/App/OhaboutVideoFit.swift'), /volumeAvailableCapacityForImportantUsage/);
  assert.match(read('ios/App/App/PrivacyInfo.xcprivacy'), /NSPrivacyAccessedAPICategoryDiskSpace<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>\s*<string>E174\.1/);
});
