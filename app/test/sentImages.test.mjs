// 폰에 보일 "내가 에이전트에 보낸 사진"(electron/sentImages.mjs·remoteAi.mjs 의 'ai.sent'): 그 범위의 그 말에 붙은 그림만, 경로는 받지 않음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned as openFromSelf, sealSigned as sealToSelf } from '../core/remote.mjs';
import { RemoteAi, slimEntry } from '../electron/remoteAi.mjs';
import { SENT_KEEP_CHARS, sentImages } from '../electron/sentImages.mjs';

const img = { getSize: () => ({ width: 800, height: 600 }), resize() { return this; }, toJPEG: () => Buffer.from('작은 그림'), toPNG: () => Buffer.from('p'), toBitmap: () => Buffer.alloc(4, 255) };
const BATCH = 'b'.repeat(8);
function setup({ size = { width: 800, height: 600 } } = {}) {
  const reads = [];
  const logs = { 'claude:k1': [
    { id: 'm1', type: 'me', batch: BATCH, files: [{ name: '메모.txt', file: '1-메모.txt', image: false }, { name: '화면.png', file: '2-화면.png', image: true, mime: 'image/png' }] },
    { id: 'a1', type: 'ai', batch: BATCH, files: [{ name: 'x.png', file: 'x.png', image: true }] },
  ], 3: [{ id: 'r1', type: 'me', batch: BATCH, files: [{ name: '방.png', file: '1-방.png', image: true, mime: 'image/png' }] }] };
  const s = { user: true };
  const pics = sentImages({ log: (scope) => logs[scope], read: (scope, ref) => { reads.push([scope, ref]); return Buffer.from(`${scope}/${ref.file}`); }, sizeOf: () => size, decode: () => img, check: () => { if (!s.user) throw new Error('로그아웃'); } });
  return { pics, reads, s, logs };
}

test('그 범위의 그 말에 붙은 그림만 읽음: 글 파일·답 줄·다른 범위·없는 차례는 거절', async () => {
  const { pics, reads, s } = setup();
  assert.match(await pics.thumb('claude:k1', 'm1', 1), /^data:image\/jpeg;base64,/);
  assert.deepEqual(reads, [['claude:k1', { batch: BATCH, file: '2-화면.png' }]]);
  await pics.thumb('claude:k1', 'm1', 1);
  assert.equal(reads.length, 1, '만든 것은 기억');
  for (const [scope, id, i] of [['claude:k1', 'm1', 0], ['claude:k1', 'm1', 9], ['claude:k1', 'a1', 0], ['claude:k1', 'r1', 0], ['claude:k2', 'm1', 1], [3, 'm1', 1]]) await assert.rejects(pics.thumb(scope, id, i), undefined, `${scope} ${id} ${i}`);
  assert.equal(reads.length, 1, '거절한 것은 파일을 읽지 않음');
  assert.match(await pics.full(3, 'r1', 0), /^data:image\/png;base64,/, '작은 원본은 그대로');
  s.user = false;
  assert.throws(() => pics.thumb('claude:k1', 'm1', 1), /로그아웃/, '기억한 것도 로그인한 동안만');
});

test('앱을 다시 켠 뒤의 지난 말: 보낸 쪽의 그림만 기억하고, 넘치면 오래된 것부터, 계정이 바뀌면 모두 잊음', async () => {
  const { pics, reads } = setup();
  const src = `data:image/png;base64,${Buffer.from('지난 사진').toString('base64')}`;
  await assert.rejects(pics.thumb('claude:k1', 'h-1', 0));
  pics.remember('claude:k1', [{ id: 'h-1', type: 'me', files: [{ name: 'a.png', image: true, src }, { name: 'b.html', image: true, src: 'data:text/html;base64,AAAA' }] }, { id: 'h-2', type: 'ai', files: [{ name: 'c.png', image: true, src }] }]);
  assert.deepEqual(pics.size(), { kept: 1, chars: src.length });
  assert.equal(await pics.full('claude:k1', 'h-1', 0), src);
  await assert.rejects(pics.full('claude:k2', 'h-1', 0), undefined, '다른 작업에서는 못 읽음');
  assert.equal(reads.length, 0);
  const big = `data:image/png;base64,${'A'.repeat(SENT_KEEP_CHARS / 2)}`;
  pics.remember('claude:k1', [1, 2, 3].map((n) => ({ id: `h-b${n}`, type: 'me', files: [{ name: 'x.png', image: true, src: big }] })));
  assert.ok(pics.size().chars <= SENT_KEEP_CHARS && pics.size().kept === 1, JSON.stringify(pics.size()));
  pics.clear();
  assert.deepEqual(pics.size(), { kept: 0, chars: 0 });
  await assert.rejects(pics.full('claude:k1', 'h-1', 0));
});

test('아이폰의 큰 사진(긴 변 8064)은 되고, 압축 폭탄 같은 크기는 풀지 않음', async () => {
  assert.ok(await setup({ size: { width: 8064, height: 6048 } }).pics.thumb('claude:k1', 'm1', 1));
  await assert.rejects(setup({ size: { width: 40000, height: 40000 } }).pics.thumb('claude:k1', 'm1', 1));
});

test('기록 줄: 청할 수 있는 그림에만 pic 을 붙이고, 경로·첨부 번호·그림 자료는 싣지 않음', () => {
  const out = slimEntry({ id: 'm1', type: 'me', text: '봐 줘', batch: BATCH, files: [{ name: '화면.png', file: '2-화면.png', path: '/Users/x/2-화면.png', image: true }, { name: '메모.txt', file: 'm.txt', image: false }] });
  assert.deepEqual(out.files, [{ name: '화면.png', image: true, pic: true }, { name: '메모.txt', image: false, doc: true }]); // 글 파일은 ai.sentFile 로(remoteFile.test.mjs)
  assert.ok(!JSON.stringify(out).includes(BATCH));
  const past = slimEntry({ id: 'h', type: 'me', text: '', files: [{ name: 'a.png', image: true, src: 'data:image/png;base64,AAAA' }, { name: 'b.png', imported: true }] });
  assert.deepEqual(past.files, [{ name: 'a.png', image: true, pic: true }, { name: 'b.png', image: false }]);
});

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
test("ai.sent 요청: 범위는 하나만, 번호 모양을 보고, 크게 볼 때는 조각으로. 꺼 둔 Mac 은 거절", async () => {
  const sent = []; const calls = []; const prefs = { remoteAi: true, remoteApprovals: true };
  const deps = { sentThumb: async (...a) => { calls.push(['thumb', ...a]); return 'data:image/jpeg;base64,AAAA'; }, sentFull: async (...a) => { calls.push(['full', ...a]); return `data:image/jpeg;base64,${'B'.repeat(200 * 1024)}`; } };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => prefs, deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (args) => {
    const { id, body } = sealToSelf({ op: 'ai.sent', args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: 'a'.repeat(24), body });
    return sent.map((x) => openFromSelf(x.body, ME, { id: x.id, dir: 'm2p' }).value).find((v) => v.re === id);
  };
  for (const args of [{ entryId: 'm1', i: 0 }, { key: 'claude:k1', roomId: 3, entryId: 'm1', i: 0 }, { key: '../x', entryId: 'm1', i: 0 }, { key: 'claude:k1', entryId: 'm 1', i: 0 }, { key: 'claude:k1', entryId: 'm1', i: 20 }, { key: 'claude:k1', entryId: 'm1', i: '0' }, { key: 'claude:k1', entryId: 'm1', i: 0, size: 'full', part: 99 }]) {
    const res = await ask(args);
    assert.equal(res.error?.code, 'bad_request', JSON.stringify(args));
  }
  assert.equal(calls.length, 0);
  assert.equal((await ask({ key: 'claude:k1', entryId: 'm1', i: 1 })).value.src, 'data:image/jpeg;base64,AAAA');
  const first = (await ask({ roomId: 3, entryId: 'r1', i: 0, size: 'full', part: 0 })).value;
  assert.equal(first.parts, 2);
  assert.deepEqual(calls, [['thumb', 'claude:k1', 'm1', 1], ['full', 3, 'r1', 0]]);
  prefs.remoteAi = false;
  assert.equal((await ask({ key: 'claude:k1', entryId: 'm1', i: 1 })).ok, false);
});

test('계정이 바뀌는 자리마다 함께 비움', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.equal(main.match(/aiImages\.clear\(\);\n {2}sentPics\.clear\(\);/g)?.length, main.match(/aiImages\.clear\(\)/g).length);
});

test('앱을 다시 켠 뒤의 ACP 지난 말: 기록 옆 사본을 그 말의 것으로만 읽고, 계정이 바뀌면 잊음', async () => {
  const { pics, reads } = setup();
  pics.remember('cursor:k1', [{ id: 'h-1', type: 'me', batch: BATCH, files: [{ name: 'a.txt', file: '1-a.txt' }, { name: 'b.png', file: '2-b.png', image: true, mime: 'image/png' }] }]);
  await pics.thumb('cursor:k1', 'h-1', 1);
  assert.deepEqual(reads, [['cursor:k1', { batch: BATCH, file: '2-b.png' }]]);
  await assert.rejects(pics.thumb('cursor:k1', 'h-1', 0), undefined, '그림이 아닌 파일');
  await assert.rejects(pics.thumb('cursor:k2', 'h-1', 1), undefined, '다른 작업');
  pics.clear();
  await assert.rejects(pics.thumb('cursor:k1', 'h-1', 1));
});

// 보낸 동영상(카카오톡처럼 첫 장면·재생 표시·길이): 폰이 'ai.sentLook'·'ai.sentVideo' 로 청하는 것
const VIDEO = Buffer.alloc(300 * 1024, 7); // 128KB 조각 셋
function filmSetup() {
  const reads = []; const looks = []; const parts = [];
  const logs = { 'claude:k1': [{ id: 'm1', type: 'me', batch: BATCH, files: [{ name: '영상.mp4', file: '1-영상.mp4', image: false, size: VIDEO.length, mime: 'application/octet-stream' }, { name: '메모.txt', file: '2-메모.txt', image: false }, { name: '화면.png', file: '3-화면.png', image: true, mime: 'image/png' }] }] };
  const s = { user: true };
  const pics = sentImages({ log: (scope) => logs[scope], read: (scope, ref) => { reads.push([scope, ref]); return ref.file.endsWith('.mp4') ? VIDEO : Buffer.from('x'); }, sizeOf: () => ({ width: 10, height: 10 }), decode: () => img, check: () => { if (!s.user) throw new Error('로그아웃'); }, look: async (scope, ref) => { looks.push(ref.file); return s.slow ? null : { p: 'QUFB', s: 7.2 }; },
    readPart: (scope, ref, at, length) => { parts.push([ref.file, at]); return { bytes: VIDEO.subarray(at, at + length), size: VIDEO.length }; } });
  return { pics, reads, looks, parts, s };
}

test('보낸 동영상: 첫 장면은 한 번만 읽어 기억하고, 동영상이 아닌 파일·없는 차례는 거절', async () => {
  const { pics, reads, looks, s } = filmSetup();
  assert.deepEqual(await pics.look('claude:k1', 'm1', 0), { p: 'QUFB', s: 7.2 });
  await pics.look('claude:k1', 'm1', 0);
  assert.deepEqual(looks, ['1-영상.mp4'], '기억한 것은 다시 읽지 않음');
  for (const i of [1, 2, 9]) assert.throws(() => pics.look('claude:k1', 'm1', i), undefined, `${i}`);
  assert.throws(() => pics.look('claude:k2', 'm1', 0), undefined, '다른 작업');
  assert.equal(reads.length, 0, '파일은 자리로만 넘김(읽는 것은 첫 장면을 만드는 쪽)');
  s.user = false;
  assert.throws(() => pics.look('claude:k1', 'm1', 0), /로그아웃/);
});

test('첫 장면을 만들지 못했으면(오래 걸림) 기억하지 않고 다음에 다시, 여럿이 와도 한 번에 하나씩', async () => {
  const { pics, looks, s } = filmSetup();
  s.slow = true;
  assert.equal(await pics.look('claude:k1', 'm1', 0), null);
  s.slow = false;
  assert.deepEqual(await pics.look('claude:k1', 'm1', 0), { p: 'QUFB', s: 7.2 });
  assert.equal(looks.length, 2);
});

test('보낸 동영상의 내용: 128KB 조각으로, 0번에만 종류, 다 이으면 원본과 같음. 없는 조각은 null', () => {
  const { pics, parts } = filmSetup();
  const first = pics.video('claude:k1', 'm1', 0, 0);
  assert.equal(first.parts, 3);
  assert.equal(first.size, VIDEO.length);
  assert.equal(first.mime, 'video/mp4');
  const rest = [1, 2].map((n) => pics.video('claude:k1', 'm1', 0, n));
  assert.ok(rest.every((x) => !('mime' in x)));
  assert.ok(Buffer.concat([first, ...rest].map((x) => Buffer.from(x.data, 'base64'))).equals(VIDEO));
  assert.deepEqual(parts, [['1-영상.mp4', 0], ['1-영상.mp4', 131072], ['1-영상.mp4', 262144]], '조각마다 그 부분만 읽음');
  assert.equal(pics.video('claude:k1', 'm1', 0, 3), null);
  assert.throws(() => pics.video('claude:k1', 'm1', 1, 0), undefined, '동영상이 아닌 파일');
});

test('앱을 다시 켠 뒤의 ACP 지난 말의 동영상도 기억한 사본으로, 계정이 바뀌면 잊음', async () => {
  const { pics } = filmSetup();
  pics.remember('cursor:k1', [{ id: 'h-1', type: 'me', batch: BATCH, files: [{ name: 'a.mov', file: '1-a.mov' }] }]);
  assert.equal(pics.video('cursor:k1', 'h-1', 0, 0).mime, 'video/quicktime');
  assert.ok(await pics.look('cursor:k1', 'h-1', 0));
  pics.clear();
  assert.throws(() => pics.video('cursor:k1', 'h-1', 0, 0));
});

test('기록 줄: 청할 수 있는 동영상에만 film 과 크기를 붙이고, 지난 기록에서 읽은 것(batch 없음)은 이름만', () => {
  const out = slimEntry({ id: 'm1', type: 'me', text: '', batch: BATCH, files: [{ name: '영상.mp4', file: '1-영상.mp4', path: '/Users/x/1-영상.mp4', image: false, size: 1234 }, { name: '메모.txt', file: 'm.txt', image: false }] });
  assert.deepEqual(out.files, [{ name: '영상.mp4', image: false, film: true, size: 1234 }, { name: '메모.txt', image: false, doc: true }]);
  assert.deepEqual(slimEntry({ id: 'h', type: 'me', text: '', files: [{ name: '영상.mp4', image: false }] }).files, [{ name: '영상.mp4', image: false }]);
  assert.deepEqual(slimEntry({ id: 'a', type: 'ai', text: '', batch: BATCH, files: [{ name: '영상.mp4', file: '1.mp4' }] }).files, [{ name: '영상.mp4', image: false }], '답 줄에는 붙이지 않음');
});

test('ai.sentLook·ai.sentVideo 요청: 범위는 하나만, 번호·조각 모양을 봄', async () => {
  const sent = []; const calls = [];
  const deps = { sentLook: async (...a) => { calls.push(['look', ...a]); return { p: 'QUFB', s: 3 }; }, sentVideo: async (...a) => { calls.push(['video', ...a]); return a[3] < 2 ? { data: 'AA==', part: a[3], parts: 2, size: 2 } : null; } };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (op, args) => {
    const { id, body } = sealToSelf({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: 'a'.repeat(24), body });
    return sent.map((x) => openFromSelf(x.body, ME, { id: x.id, dir: 'm2p' }).value).find((v) => v.re === id);
  };
  for (const args of [{ entryId: 'm1', i: 0, part: 0 }, { key: 'claude:k1', roomId: 3, entryId: 'm1', i: 0, part: 0 }, { key: 'claude:k1', entryId: 'm 1', i: 0, part: 0 }, { key: 'claude:k1', entryId: 'm1', i: 20, part: 0 }, { key: 'claude:k1', entryId: 'm1', i: 0, part: -1 }, { key: 'claude:k1', entryId: 'm1', i: 0, part: 200 }, { key: 'claude:k1', entryId: 'm1', i: 0, part: '0' }]) {
    assert.equal((await ask('ai.sentVideo', args)).error?.code, 'bad_request', JSON.stringify(args));
  }
  assert.equal(calls.length, 0);
  assert.deepEqual((await ask('ai.sentLook', { key: 'claude:k1', entryId: 'm1', i: 0 })).value, { look: { p: 'QUFB', s: 3 } });
  assert.deepEqual((await ask('ai.sentVideo', { roomId: 3, entryId: 'r1', i: 1, part: 1 })).value, { data: 'AA==', part: 1, parts: 2, size: 2 });
  assert.equal((await ask('ai.sentVideo', { roomId: 3, entryId: 'r1', i: 1, part: 2 })).error?.code, 'bad_request', '없는 조각');
  assert.deepEqual(calls.slice(0, 2), [['look', 'claude:k1', 'm1', 0], ['video', 3, 'r1', 1, 1]]);
});

test('WP3b 옛 맡긴 일(aitask)의 내 파일도 차례(rounds) 순서대로 ai.sentFile 조각으로 열어요(Mac 맡긴 일 카드 taskFiles 와 같은 번호)', () => {
  const reads = [];
  const logs = { 4: [{ id: 'k1', type: 'aitask', rounds: [{ note: 'a' }, { batch: 'b1', files: [{ file: 'f1', name: 'log.txt' }] }, { batch: 'b2', files: [{ file: 'f2', name: 'shot.png', mime: 'image/png' }] }] }] };
  const pics = sentImages({ log: (scope) => logs[scope], read: (scope, ref) => { reads.push([scope, ref]); return Buffer.from('hello'); }, sizeOf: () => ({ width: 1, height: 1 }), decode: () => null });
  const first = pics.file(4, 'k1', 0, 0);
  assert.deepEqual([first.name, first.parts, Buffer.from(first.data, 'base64').toString()], ['log.txt', 1, 'hello']);
  assert.equal(pics.file(4, 'k1', 1, 0).name, 'shot.png', '사진도 파일로');
  assert.deepEqual(reads.map((r) => r[1]), [{ batch: 'b1', file: 'f1' }, { batch: 'b2', file: 'f2' }]);
  assert.throws(() => pics.file(4, 'k1', 2, 0), '없는 차례');
});
