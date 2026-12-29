// 20MB 넘는 동영상을 Mac 입력칸에 붙여 보내기: 줄이는 동안 다른 글이 먼저 가고, 보내면 이어받고, 그만둘 수 있음(lib/videoFit.js·draftUploads.js·outbox.js)
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDraftFiles, finishUpload, retryDraftFile } from '../src/lib/draftUploads.js';
import { roomFiles } from '../src/lib/fileSource.js';
import { NEW, cutFiles, matchPending, newFiles, outItem, unsentRecords, unsentRows, uploaded, withUploads } from '../src/lib/outbox.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { canFit, closeFits, fitPart, noteOwed, openFitNote, takeFitNames } from '../src/lib/videoFit.js';
import { until } from './support/until.mjs';

const MB = 1024 * 1024;
const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
function movie(name, seconds, size = 21 * MB) {
  const m = Buffer.alloc(100); m.writeUInt32BE(1000, 12); m.writeUInt32BE(seconds * 1000, 16);
  const head = Buffer.concat([box('ftyp', Buffer.from('qt  ')), box('moov', box('mvhd', m))]);
  return new File([head, box('mdat', Buffer.alloc(size - head.length - 8, 7))], name, { type: 'video/quicktime' });
}
const text = (name) => new File(['글'], name, { type: 'text/plain' });
const rest = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const no = (code, message = '') => Object.assign(new Error(message), { code });

/** 메인 흉내. 줄이기는 answers 의 차례를 기다려요 */
function mac() {
  const s = { calls: [], got: new Map(), answers: [], ears: new Set(), kept: [], ups: [], dropped: [], live: new Set(), keepFails: null };
  const small = new Uint8Array(700 * 1024).fill(9);
  globalThis.window = { room: {
    videoFitOpen: async (id, f) => { s.calls.push(['open', f.name, f.size]); s.got.set(id, 0); s.live.add(id); },
    videoFitWrite: async (id, bytes) => { assert.ok(bytes instanceof Uint8Array && bytes.length <= 4 * MB); s.got.set(id, s.got.get(id) + bytes.length); },
    videoFit: (id, side) => { s.calls.push(['fit', side]); return new Promise((ok, fail) => { s.answers.push({ id, tell: (x) => { for (const e of s.ears) e({ id, ...x }); }, ok: () => { s.live.delete(id); ok(small); }, fail: (e) => { s.live.delete(id); fail(e); } }); }); },
    videoFitStop: async (id) => { s.live.delete(id); },
    onVideoFit: (fn) => { s.ears.add(fn); return () => s.ears.delete(fn); },
    keepFile: async (_, f) => { if (s.keepFails) throw s.keepFails; s.kept.push([f.name, f.mime, f.bytes.byteLength]); return true; },
    uploadKeptFile: async (_, id) => { s.ups.push(id); return { id: `srv-${s.ups.length}`, name: s.kept.at(-1)[0], size: s.kept.at(-1)[2], image: false, keep: id }; },
    cancelFileDraft: async (_, id) => { s.dropped.push(id); }, askPlaces: async () => [], fileLook: async () => null,
  } };
  s.source = roomFiles(7); s.memo = createDraftMemo();
  return s;
}
const store = new Map();
globalThis.localStorage = new Proxy({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } }, { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
const was = globalThis.window;
afterEach(async () => { closeFits(); await rest(); globalThis.window = was; store.clear(); });

test('시작하기 전에: 줄일 수 있는 동영상만 받고, 너무 길거나 동영상이 아니거나 메인이 못 하면 지금처럼 알림', async () => {
  const s = mac();
  assert.deepEqual(await Promise.all([movie('a.mov', 30), movie('긴 것.mov', 900), new File([new Uint8Array(21 * MB)], 'a.zip'), new File([new Uint8Array(21 * MB)], '상함.mp4')].map(canFit)), [true, false, false, false]);
  assert.equal(await addDraftFiles(s.memo, '채널', s.source, [movie('긴 것.mov', 900)]), '긴 것.mov 파일은 20MB를 넘어 첨부하지 못했어요.');
  assert.deepEqual([s.memo.pending('채널'), s.calls], [0, []]);
  delete window.room.videoFitOpen;
  assert.equal(await canFit(movie('a.mov', 30)), false);
});

test('줄이는 동안 함께 고른 다른 파일은 먼저 붙고, 다 줄면 줄인 것을 고른 자리에 붙임. 한 바이트도 빠짐없이 넘김', async () => {
  const s = mac();
  assert.equal(await addDraftFiles(s.memo, '채널', s.source, [movie('a.mov', 30), text('b.txt')]), '', '줄이기를 기다리지 않음');
  await until(() => s.answers.length === 1, '줄이기');
  assert.deepEqual([s.memo.take('채널').files.map((f) => f.name), s.memo.uploads('채널').map((u) => [u.name, !!u.fit]), s.memo.occupied('채널')], [['b.txt'], [['a.mov', true]], 2]);
  assert.deepEqual([s.calls, s.got.get(s.answers[0].id)], [[['open', 'a.mov', 21 * MB], ['fit', 1080]], 21 * MB]);
  const key = s.memo.uploads('채널')[0].uploadId;
  s.answers[0].tell({ part: 0.5 });
  assert.ok(fitPart([key]) > 0.4 && fitPart([key]) < 0.6);
  s.answers[0].ok();
  await until(() => s.memo.pending('채널') === 0, '올리기');
  assert.deepEqual([s.memo.take('채널').files.map((f) => [f.name, f.size]), s.kept.at(-1)], [[['a.mov', 700 * 1024], ['b.txt', 3]], ['a.mov', 'video/quicktime', 700 * 1024]]);
  assert.equal(fitPart([key]), null);
});

test('✕ 로 빼면 바로 그만두고, 줄이지 못하면 까닭을 말함(자리가 없으면 ↻ 를 남기고, 줄여도 넘치면 빼고 알림)', async () => {
  const s = mac(); const said = [];
  await addDraftFiles(s.memo, '채널', s.source, [movie('a.mov', 30)]);
  await until(() => s.answers.length === 1, '줄이기');
  const [{ uploadId }] = s.memo.uploads('채널');
  if (s.memo.cancel('채널', uploadId)) s.source.cancelDraft(uploadId); // Attach.jsx cancelUpload
  assert.deepEqual([s.live.size, fitPart([uploadId]), s.memo.occupied('채널')], [0, null, 0]);
  await addDraftFiles(s.memo, '채널', s.source, [movie('b.mov', 30)], (x) => said.push(x));
  await until(() => s.answers.length === 2, '다음 것');
  s.answers[1].fail(no('no_space', 'Mac의 저장 공간이 부족해서 파일을 첨부하지 못했어요.'));
  await until(() => s.memo.failed('채널').length === 1, '실패');
  assert.deepEqual([s.memo.failed('채널')[0].error, s.memo.failed('채널')[0].code, said], ['Mac의 저장 공간이 부족해서 파일을 첨부하지 못했어요.', 'no_space', []]);
  const again = retryDraftFile(s.memo, '채널', s.source, s.memo.failed('채널')[0].uploadId);
  await until(() => s.answers.length === 3, '다시');
  assert.equal(s.memo.uploads('채널')[0].fit.size, 21 * MB, '다시 할 때도 고리');
  s.answers[2].fail(no('file_too_large', 'b.mov 파일은 20MB가 넘어 보낼 수 없어요.'));
  assert.equal(await again, 'b.mov 파일은 20MB가 넘어 보낼 수 없어요.');
  assert.deepEqual([s.memo.failed('채널'), s.memo.occupied('채널'), s.kept], [[], 0, []]);
});

test('줄이는 중에 보내면 보낼 줄이 그 일을 이어받아 한 번만 줄이고 올림. 그 줄은 보내기 전이라 다른 글과 짝이 되지 않음', async () => {
  const s = mac(); const late = [];
  await addDraftFiles(s.memo, '채널', s.source, [movie('a.mov', 30)], (x) => late.push(x));
  await until(() => s.answers.length === 1, '줄이기');
  const [x] = s.memo.hand('채널');
  assert.deepEqual([x.name, x.size, s.memo.occupied('채널'), fitPart([x.uploadId]) != null, s.memo.hand('채널')], ['a.mov', 21 * MB, 0, true, []]);
  let it = withUploads(outItem({ roomId: 7, body: { kind: 'chat', body: '', files: [] }, text: '', files: [{ id: NEW + x.uploadId, name: x.name, size: x.size }], me: { id: 1, name: '나' } }), [x]);
  assert.deepEqual(newFiles(it.files), [x.uploadId]);
  assert.equal(matchPending([it], { authorId: 1, kind: 'chat', roomId: 7, body: 'a.mov', meta: {} }, 1), null);
  const look = s.source.look({ id: NEW + x.uploadId });
  s.answers[0].tell({ look: 'AAAA' });
  assert.deepEqual(await look, { p: 'AAAA', s: 30 }, '올리기 전에도 첫 장면');
  const done = finishUpload(s.source, x);
  s.answers[0].ok();
  const up = await done;
  await rest(5);
  assert.deepEqual([s.answers.length, s.ups, s.dropped, late], [1, [x.uploadId], [], []], '입력칸 쪽은 손을 뗌');
  assert.equal(await finishUpload(s.source, x), up, '다시 보내도 다시 올리지 않음');
  it = uploaded(it, x.uploadId, up);
  assert.deepEqual([it.uploads, it.body.files, it.files[0].keep, it.files[0].size], [undefined, ['srv-1'], x.uploadId, 700 * 1024]);
});

test('위치가 남아 그대로 보내지 않겠다고 하면 그 파일만 빠지고, 로그인이 바뀌면 아무것도 올리지 않음', async () => {
  const s = mac();
  const x = { uploadId: 'k1', name: 'a.mov', file: movie('a.mov', 30), size: 21 * MB, small: new File(['x'], 'a.mov') };
  s.keepFails = Object.assign(no('cancelled'), { place: true, ask: 'print' });
  await assert.rejects(finishUpload(s.source, x), { place: true });
  s.keepFails = null;
  await assert.rejects(finishUpload(s.source, x, () => { throw no('session_changed'); }), { code: 'session_changed' });
  assert.deepEqual([s.kept, s.ups], [[], []]);
  const it = withUploads(outItem({ roomId: 7, body: { kind: 'chat', body: '글', files: [] }, text: '글', files: [{ id: 'f1', name: 'b.txt' }, { id: 'new-k1', name: 'a.mov' }], me: { id: 1 }, also: { rootId: 3, body: '글', files: 1 } }), [x]);
  assert.equal(it.also.files, 2);
  assert.deepEqual([uploaded(it, 'k1', null).files.map((f) => f.id), uploaded(it, 'k1', null).body.files, uploaded(it, 'k1', null).also.files], [['f1'], ['f1'], 1]);
});

test('앱이 꺼지면: 저절로 보내지 않고, 남은 글과 파일은 그 줄로 돌아오며, 빠진 동영상의 이름은 그 계정에 한 번만 알림', async () => {
  const s = mac(); const me = { serverUrl: 'https://a', userId: 1 };
  assert.deepEqual(openFitNote(me), []);
  await addDraftFiles(s.memo, '채널', s.source, [movie('여행.mov', 30)]);
  await until(() => s.answers.length === 1, '줄이기');
  const [x] = s.memo.hand('채널');
  const row = (body, files) => withUploads(outItem({ roomId: 7, body: { kind: 'chat', body, files: [] }, text: body, files: [...files, { id: NEW + x.uploadId, name: x.name }], me: { id: 1 } }), [x]);
  const back = (it) => unsentRows(JSON.stringify(unsentRecords([it], 7)));
  assert.deepEqual(back(row('', [])), [], '동영상뿐이던 줄');
  assert.deepEqual(back(row('이것 봐요', [])).map((r) => [r.lost, r.body.body]), [[true, '이것 봐요']], '글만 입력칸으로');
  assert.deepEqual(back(row('이것 봐요', [{ id: 'f1', name: 'b.txt', keep: 'k9' }])).map((r) => [r.lost, r.att, r.state]), [[undefined, ['k9'], 'failed']]);
  assert.equal(unsentRecords([row('이것 봐요', [])], 7)[0].maybe, false, '"이미 보냈을 수 있어요"를 말하지 않음');
  // 꺼짐: 적어 둔 이름이 남음. 다른 계정은 보지 못함
  closeFits();
  await rest(5);
  assert.equal(s.live.size, 0);
  assert.deepEqual([openFitNote({ ...me, userId: 2 }), openFitNote(me), openFitNote(me)], [[], ['여행.mov'], []]);
  // 끝난 것·그만둔 것은 적어 두지 않음
  await addDraftFiles(s.memo, '채널', s.source, [movie('b.mov', 30)]);
  await until(() => s.answers.length === 2, '줄이기');
  s.answers[1].ok();
  await until(() => s.memo.pending('채널') === 0, '올리기');
  assert.deepEqual([...store.keys()].filter((k) => k.includes(':names')), []);
  // 보낼 줄에 있는 것은 줄이기가 끝났어도 다 올릴 때까지 적어 둠(같은 것을 두 번 적지 않음). 다른 계정의 자리에는 적지 않음
  const waits = row('', []); const names = () => JSON.parse(store.get('draft:https://a:1:fit:unsent:names') || '[]');
  noteOwed(cutFiles([waits])); assert.deepEqual(names(), ['여행.mov']);
  noteOwed(cutFiles([uploaded(waits, x.uploadId, { id: 'srv-1' })])); assert.deepEqual(names(), []);
  noteOwed(cutFiles([waits])); closeFits(); openFitNote({ ...me, userId: 2 }); noteOwed([]);
  assert.deepEqual([[...store.keys()].filter((k) => k.includes(':2:fit')), openFitNote(me)], [[], ['여행.mov']]);
  // 닫힌 별도 창의 것은 주 창이 알림
  store.set('draft:https://a:1:fit7:unsent:names', '["c.mov"]');
  assert.deepEqual([takeFitNames({ ...me, rooms: [8] }), takeFitNames({ ...me, rooms: [7] })], [[], ['c.mov']]);
});

test('메인: 줄이기는 로그인한 화면만 부르고, 로그인이 끝나거나 앱을 끄면 그만두며, 화면이 준 경로를 받지 않음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /function clearTempFiles\(\) \{\n {2}videoFits\.stopAll\(\);/);
  for (const name of ['open', 'fit']) assert.match(main, new RegExp(`handle\\('video:${name}', async \\([^)]*\\) => \\{\\n {2}needUser\\(\\);`));
  const part = main.slice(main.indexOf("handle('video:open'"), main.indexOf("handle('video:stop'"));
  assert.match(part, /still\(\);\n {4}return bytes;/);
  assert.doesNotMatch(part, /path|readFile/i);
  const fit = readFileSync(new URL('../electron/videoFit.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(fit, /shell: true|exec\(|execSync/);
});
