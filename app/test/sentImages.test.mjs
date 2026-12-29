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
  assert.deepEqual(out.files, [{ name: '화면.png', image: true, pic: true }, { name: '메모.txt', image: false }]);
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
