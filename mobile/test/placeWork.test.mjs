// 사진·동영상의 찍은 위치 빼기는 화면 밖 일꾼(bridge/placeWork.js)만 해요: 20MB 동영상이면 1초쯤 걸려, 화면에서 하면 그동안 멈춰요.
// 여기서는 새는 곳이 없는지, 붙일 때 한 것을 보낼 때 다시 하지 않는지, 그러면서도 모르는 내용은 꼭 다시 보는지를 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { cleaned } from '@core/placeless.mjs';
import { e2ee, openSigned, sealSigned } from '@core/index.mjs';

const done = []; // 일꾼이 한 일마다 받은 바이트 수
let hung = false; let ended = 0;
globalThis.Worker = class {
  postMessage({ id, bytes }) {
    done.push(bytes.length);
    if (hung) return;
    setTimeout(() => { const { bytes: out, left } = cleaned(bytes); this.onmessage({ data: { id, bytes: out, left } }); });
  }
  terminate() { ended += 1; }
};
const { QUIET_S, cleanPlace, isClean, readBlob } = await import('../src/bridge/placeWork.js');
const { keepFile } = await import('../src/ui/keptFile.js');
const { RemoteAi } = await import('../src/bridge/remote.js');

const src = new URL('../src/', import.meta.url);
const read = (f) => readFileSync(new URL(f, src), 'utf8');
const xmp = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><rdf:Description exif:GPSLatitude="37,33.9960N"/></x:xmpmeta>');
const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, xmp.length + 2]), xmp, new Uint8Array([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 0xff, 0xd9])], '위치.jpg', { type: 'image/jpeg' });
const placed = (b) => Buffer.from(b).includes('GPSLatitude');
const jobs = async (fn) => { done.length = 0; const out = await fn(); return [out, done.length]; };

test('위치 빼기를 화면에서 바로 부르는 곳이 없음: placeless.mjs 는 placeWork* 만 불러요', () => {
  const all = readdirSync(src, { recursive: true }).map(String).filter((f) => /\.(m?js|jsx)$/.test(f) && !/(^|\/)placeWork(\.worker)?\.js$/.test(f));
  assert.ok(all.length > 100);
  const bad = all.filter((f) => /(from|import)\s*\(?\s*['"][^'"]*(placeless|pictureData)\.mjs['"]|\b(clearPlace|placelessBlob|placeStays|placeLeft)\s*\(/.test(read(f)));
  assert.deepEqual(bad, [], 'cleanPlace(bridge/placeWork.js)를 불러 주세요');
  // 올리는 자리는 붙일 때 만든 파일에서 바로 읽어 넘겨요(다시 하지 않게)
  for (const f of ['ui/Composer.jsx', 'ui/photoPost.js', 'ui/aiDraft.js', 'bridge/remote.js']) assert.match(read(f), /await readBlob\(/, f);
});

test('붙일 때 뺀 것은 보낼 때 다시 하지 않고, 바뀌었거나 모르는 내용이면 다시 함', async () => {
  const f = { key: 'k', name: '위치.jpg', mime: 'image/jpeg', blob: photo() };
  const [, once] = await jobs(() => keepFile(null, f));
  assert.deepEqual([once, isClean(f.blob), placed(await f.blob.arrayBuffer())], [1, true, false]);
  const [[bytes, now], again] = await jobs(async () => { const b = await readBlob(f.blob); return [b, await cleanPlace(b)]; });
  assert.deepEqual([again, now.bytes === bytes, now.left], [0, true, false]);
  // 같은 내용이라도 사본, 새로 만든 파일(앱을 껐다 켠 뒤 돌아온 것), 고른 원본은 모르는 것
  for (const other of [() => cleanPlace(bytes.slice()), async () => cleanPlace(await readBlob(new File([bytes], 'a.jpg'))), async () => cleanPlace(await readBlob(photo()))]) {
    const [out, n] = await jobs(other);
    assert.deepEqual([n, placed(out.bytes)], [1, false]);
  }
});

test('위치가 남아도 두겠다고 한 파일은 다시 하지 않아도 남았다고 답해, 표시가 없으면 여전히 물음', async () => {
  const f = { key: 'k', name: 'b.jpg', mime: 'image/jpeg', blob: photo() };
  await keepFile({ place: async (b) => ({ bytes: new Uint8Array(b), placeOk: 'a'.repeat(64) }) }, f);
  const [now, n] = await jobs(async () => cleanPlace(await readBlob(f.blob)));
  assert.deepEqual([n, now.left, isClean(f.blob)], [0, true, false]);
});

test('에이전트에 보낼 때: 파일도 작은 그림 한 장도 일꾼을 거치고, 붙일 때 뺀 것이면 거치지 않음', async () => {
  const me = { userId: 4, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() }; const mac = '1'.repeat(24);
  const go = async (o) => {
    const got = [];
    const remote = new RemoteAi({ me: () => me, filePaceMs: 0, authorizeAi: async () => true, send: (m) => setTimeout(() => {
      const { op, args } = openSigned(m.body, me, { id: m.id, dir: 'p2m' }).value;
      if (args.data || args.image) got.push(Buffer.from(args.data || args.image.data, 'base64url'));
      const value = op === 'solo.file' ? { id: '00000000-0000-4000-8000-000000000001', name: 'a.jpg', size: args.size, image: true } : { provider: 'claude' };
      const s = sealSigned({ t: 'result', re: m.id, ok: true, value }, me, { dir: 'm2p', from: 'mac-dev' });
      remote.onMessage({ type: 'remote', id: s.id, fromSid: mac, body: s.body });
    }) });
    remote.onMessage({ type: 'mac_status', macs: [{ sid: mac, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
    await remote.solo.send('claude:k1', '봐 주세요', o);
    return got.map(placed);
  };
  const f = { key: 'k', name: '위치.jpg', mime: 'image/jpeg', blob: photo() }; await keepFile(null, f);
  const file = (blob) => ({ files: [{ name: 'a.jpg', blob, image: true }] });
  const image = async (blob) => ({ image: { name: 'a.jpg', bytes: await readBlob(blob) } });
  assert.deepEqual(await jobs(() => go(file(photo()))), [[false], 1]);
  assert.deepEqual(await jobs(() => go(file(f.blob))), [[false], 0]);
  assert.deepEqual(await jobs(async () => go(await image(photo()))), [[false], 1]);
  assert.deepEqual(await jobs(async () => go(await image(f.blob))), [[false], 0]);
});

test('일꾼이 멈추면 끝없이 기다리지 않고 그 파일을 읽을 수 없다고 하며, 다음 파일은 새 일꾼이 함', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const file = () => ({ key: 'k', name: '위치.jpg', mime: 'image/jpeg', blob: photo() });
  hung = true; ended = 0;
  const [, n] = await jobs(async () => {
    const f = file(); const seen = assert.rejects(keepFile(null, f), { code: 'unreadable', message: '위치.jpg 파일을 읽을 수 없어요.' });
    while (!done.length) await new Promise((r) => { setImmediate(r); });
    for (let i = 1; i < QUIET_S; i += 1) t.mock.timers.tick(1000);
    assert.equal(ended, 0);
    t.mock.timers.tick(1000);
    await seen;
    assert.ok(!f.kept);
  });
  hung = false;
  assert.deepEqual([n, ended], [1, 1]);
  const f = file(); await keepFile(null, f);
  assert.ok(!placed(await f.blob.arrayBuffer()));
});
