// 폰에 보낼 도구 결과 이미지(electron/remoteImage.mjs·remoteAi.mjs 의 'ai.image'): 작은 그림과 선명한 그림의 크기 상한, 풀기 전 크기 거름,
// 종류마다 따로 기억, 한 번에 하나씩, 조각 나누기, 참조·조각 번호 확인, 잠근 조각이 서버 한도(256K 글자) 안에 드는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { REMOTE_BODY_MAX, openSigned as openFromSelf, sealSigned as sealToSelf } from '../core/remote.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';
import { AI_FULL, AI_FULL_PART, AI_FULL_PARTS_MAX, AI_THUMB, fullOf, fullPart, remoteImages, thumbOf } from '../electron/remoteImage.mjs';

const REF = `${'a'.repeat(64)}.png`;
const REF2 = `${'b'.repeat(64)}.jpg`;

// 가짜 nativeImage: 크기·만든 판을 기록하고, 압축 결과 크기는 픽셀 수와 품질로 정해요(bytesPer 로 조절).
function fakeImage(width, height, { alpha = false, bytesPer = 0.3, log = [] } = {}) {
  const img = {
    getSize: () => ({ width, height }),
    resize: ({ width: w, height: h }) => { log.push(['resize', w, h]); return fakeImage(w, h, { alpha, bytesPer, log }); },
    toJPEG: (q) => { log.push(['jpeg', width, q]); return Buffer.alloc(Math.round(width * height * bytesPer * (q / 90))); },
    toPNG: () => { log.push(['png', width]); return Buffer.alloc(Math.round(width * height * bytesPer * 1.5)); },
    toBitmap: () => { const b = Buffer.alloc(Math.min(64, width * height) * 4, 255); if (alpha) b[3] = 0; return b; },
  };
  return img;
}
const pngBytes = (n = 64) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n)]);

test('작은 그림: 긴 변 640px 부터, 180K 글자 안에 드는 첫 판(JPEG 70)', async () => {
  const log = [];
  const out = await thumbOf(fakeImage(4000, 3000, { log }));
  assert.match(out, /^data:image\/jpeg;base64,/);
  assert.ok(out.length <= AI_THUMB.maxChars);
  assert.deepEqual(log[0], ['resize', 640, 480]);
  await assert.rejects(thumbOf(fakeImage(4000, 3000, { bytesPer: 100 })), /너무 커서/);
});

test('선명한 그림: 2560px 이하이고 작은 원본은 그대로(PNG 투명·종류 유지), 큰 그림은 2560px 부터 줄여 1M 글자 안에', async () => {
  const small = { bytes: pngBytes(1000), mime: 'image/png' };
  let decoded = 0;
  const same = await fullOf(small, { width: 1200, height: 800 }, () => { decoded += 1; return fakeImage(1200, 800); });
  assert.equal(same, `data:image/png;base64,${small.bytes.toString('base64')}`);
  assert.equal(decoded, 0, '원본을 그대로 보낼 때는 풀지 않음');

  // 4000×3000 JPEG: 2560 의 90·80 은 넘고 2048 의 85 가 들어감(가짜 압축 크기 = 픽셀 × 0.2 × q/90)
  const log = [];
  const out = await fullOf({ bytes: Buffer.alloc(10), mime: 'image/jpeg' }, { width: 4000, height: 3000 }, () => fakeImage(4000, 3000, { bytesPer: 0.2, log }));
  assert.match(out, /^data:image\/jpeg;base64,/);
  assert.ok(out.length <= AI_FULL.maxChars);
  assert.deepEqual(log.filter((x) => x[0] === 'jpeg'), [['jpeg', 2560, 90], ['jpeg', 2560, 80], ['jpeg', 2048, 85]]);
  assert.ok(!log.some((x) => x[0] === 'png'), 'JPEG 원본은 투명 확인·PNG 없이');
  // 메인을 덜 멈추게: 같은 크기(2560)는 한 번만 줄이고, 다음 단계는 앞 판에서 줄여요(4000 → 2560 → 2048)
  assert.deepEqual(log.filter((x) => x[0] === 'resize'), [['resize', 2560, 1920], ['resize', 2048, 1536]]);

  // 원본이 2560px 보다 크면 상한 안이어도 줄임
  const big = await fullOf({ bytes: pngBytes(10), mime: 'image/png' }, { width: 3000, height: 1000 }, () => fakeImage(3000, 1000, { bytesPer: 0.05 }));
  assert.match(big, /^data:image\/jpeg;base64,/, '투명하지 않은 PNG 는 JPEG 로');
});

test('선명한 그림: 투명한 그림은 PNG 를 먼저, 들지 않으면 JPEG, 어느 판도 들지 않으면 거절', async () => {
  const log = [];
  const png = await fullOf({ bytes: pngBytes(10), mime: 'image/png' }, { width: 3000, height: 2000 }, () => fakeImage(3000, 2000, { alpha: true, bytesPer: 0.05, log }));
  assert.match(png, /^data:image\/png;base64,/);
  assert.ok(png.length <= AI_FULL.maxChars);
  const jpg = await fullOf({ bytes: pngBytes(10), mime: 'image/png' }, { width: 3000, height: 2000 }, () => fakeImage(3000, 2000, { alpha: true, bytesPer: 0.3 }));
  assert.match(jpg, /^data:image\/(png|jpeg);base64,/);
  assert.ok(jpg.length <= AI_FULL.maxChars);
  await assert.rejects(fullOf({ bytes: Buffer.alloc(10), mime: 'image/jpeg' }, { width: 4000, height: 3000 }, () => fakeImage(4000, 3000, { bytesPer: 50 })), /너무 커서/);
  // 줄이기는 'good' 품질(메인을 오래 멈추는 'best' 를 쓰지 않음)
  const src = (await import('node:fs')).readFileSync(new URL('../electron/remoteImage.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /quality: 'best'/);
  assert.match(src, /const tick = \(\) => new Promise\(\(r\) => setImmediate\(r\)\);/);
});

test('조각: 180K 글자씩 나누고 이어 붙이면 그대로, 범위 밖 번호는 null', () => {
  const src = `data:image/jpeg;base64,${'A'.repeat(AI_FULL.maxChars - 30)}`;
  const first = fullPart(src, 0);
  assert.equal(first.parts, Math.ceil(src.length / AI_FULL_PART));
  assert.ok(first.parts <= AI_FULL_PARTS_MAX);
  assert.equal(first.total, src.length);
  let joined = '';
  for (let n = 0; n < first.parts; n += 1) joined += fullPart(src, n).src;
  assert.equal(joined, src);
  for (const bad of [-1, first.parts, 1.5, '0', null]) assert.equal(fullPart(src, bad), null, String(bad));
});

test('만들기: 머리 크기가 8000px 넘으면 풀지 않고 거절, 로그인 확인이 먼저, 작은·선명한 그림은 따로 기억, 한 번에 하나씩', async () => {
  let decodes = 0;
  let running = 0;
  let most = 0;
  const sizes = { [REF]: { width: 3000, height: 2000 }, [REF2]: { width: 9000, height: 100 } };
  let user = true;
  const maker = remoteImages({
    read: (ref) => ({ bytes: Buffer.from(ref), mime: ref.endsWith('.png') ? 'image/png' : 'image/jpeg' }),
    sizeOf: (b) => sizes[b.toString()],
    decode: (b) => {
      decodes += 1;
      running += 1;
      most = Math.max(most, running);
      const s = sizes[b.toString()];
      running -= 1;
      return fakeImage(s.width, s.height, { bytesPer: 0.05 });
    },
    check: () => { if (!user) throw new Error('로그인한 뒤 사용해 주세요.'); },
  });
  await assert.rejects(maker.full(REF2), /너무 커서/);
  assert.equal(decodes, 0, '압축 폭탄은 풀기 전에');
  const [thumb, full] = await Promise.all([maker.thumb(REF), maker.full(REF)]);
  assert.notEqual(thumb, full, '작은 그림과 선명한 그림은 다른 판');
  assert.ok(thumb.length <= AI_THUMB.maxChars && full.length <= AI_FULL.maxChars);
  assert.equal(most, 1, '한 번에 하나씩');
  assert.deepEqual(maker.sizes(), { thumb: 1, full: 1 });
  assert.equal(await maker.full(REF), full);
  assert.equal(await maker.thumb(REF), thumb);
  assert.equal(decodes, 2, '기억한 것은 다시 풀지 않음');
  user = false;
  assert.throws(() => maker.full(REF), /로그인/);
  user = true;
  maker.clear();
  assert.deepEqual(maker.sizes(), { thumb: 0, full: 0 });
});

test('선명한 그림은 6개만 기억(하나가 1MB 가까이)', async () => {
  const maker = remoteImages({ read: (ref) => ({ bytes: Buffer.from(ref), mime: 'image/jpeg' }), sizeOf: () => ({ width: 4000, height: 3000 }), decode: () => fakeImage(4000, 3000, { bytesPer: 0.05 }) });
  for (let i = 0; i < 9; i += 1) await maker.full(`${String(i).repeat(64)}.jpg`);
  assert.equal(maker.sizes().full, AI_FULL.keep);
});

// 'ai.image' 요청: 원격 실행기(RemoteAi)를 거쳐 잠긴 결과까지
const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);
function setup(full) {
  const sent = [];
  const calls = [];
  const deps = {
    aiImageThumb: async (ref) => { calls.push(['thumb', ref]); return 'data:image/jpeg;base64,AAAA'; },
    aiImageFull: async (ref) => { calls.push(['full', ref]); return full; },
  };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (args) => {
    const { id, body } = sealToSelf({ op: 'ai.image', args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    const m = sent.find((x) => openFromSelf(x.body, ME, { id: x.id, dir: 'm2p' }).value.re === id);
    return { ...openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value, bodyLength: m.body.length };
  };
  return { ask, calls };
}

test("ai.image: 참조 모양·size·조각 번호를 먼저 보고, size 가 없으면 작은 그림, 'full' 이면 조각(잠근 body 는 서버 한도 안)", async () => {
  const full = `data:image/jpeg;base64,${'B'.repeat(AI_FULL.maxChars - 30)}`;
  const t = setup(full);
  for (const args of [{ ref: '../../etc/passwd', size: 'full', part: 0 }, { ref: REF, size: 'huge', part: 0 }, { ref: REF, size: 'full' }, { ref: REF, size: 'full', part: -1 }, { ref: REF, size: 'full', part: AI_FULL_PARTS_MAX }, { ref: REF, size: 'full', part: '1' }]) {
    const res = await t.ask(args);
    assert.equal(res.ok, false, JSON.stringify(args));
    assert.equal(res.error.code, 'bad_request');
  }
  assert.equal(t.calls.length, 0, '모양이 틀리면 만들지 않음');
  assert.equal((await t.ask({ ref: REF })).value.src, 'data:image/jpeg;base64,AAAA');
  const first = (await t.ask({ ref: REF, size: 'full', part: 0 }));
  assert.equal(first.ok, true);
  assert.ok(first.bodyLength <= REMOTE_BODY_MAX, `잠근 조각 ${first.bodyLength} 글자`);
  let joined = first.value.src;
  for (let n = 1; n < first.value.parts; n += 1) joined += (await t.ask({ ref: REF, size: 'full', part: n })).value.src;
  assert.equal(joined, full);
  const past = await t.ask({ ref: REF, size: 'full', part: first.value.parts });
  assert.equal(past.ok, false, '그림의 조각 수를 넘는 번호');
  assert.deepEqual(t.calls[0], ['thumb', REF]);
  assert.ok(t.calls.slice(1).every((c) => c[0] === 'full' && c[1] === REF));
});
