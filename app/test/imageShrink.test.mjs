// 아주 큰 그림 크게 보기(2026-12-24 검토 M1): 메인은 원본을 넘기기만 하고, 화면의 일꾼이 줄이고, 줄인 몇 장을 창이 열린 동안 기억함
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forgetFulls, fullOf, fullReady, leaveFull } from '../src/lib/fileSource.js';
import { FULL_EDGE, THUMB_EDGE } from '../electron/fileKinds.mjs';
import { imageSize } from '../electron/ai/aiStore.mjs';

const png = (w, h) => { const b = Buffer.alloc(33); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };

test('메인: 크게 보기에서는 어떤 그림도 풀거나 줄이지 않음. 4,096px 을 넘으면 원본 바이트를 넘기고, 목록의 작은 그림은 지금처럼', async () => {
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const from = src.indexOf("handle('file:image'");
  const code = src.slice(from, src.indexOf('\n});', from) + 4);
  const shrunk = []; let file; let run;
  new Function('handle', 'roomFileBytes', 'roomNo', 'fileNo', 'localError', 't', 'imageSize', 'thumbnail', 'FULL_EDGE', 'THUMB_EDGE', code)( // eslint-disable-line no-new-func
    (_name, fn) => { run = fn; }, async () => file, Number, String, (m) => new Error(m), (k) => k, imageSize, (_b, _m, edge) => { shrunk.push(edge); return 'data:small'; }, FULL_EDGE, THUMB_EDGE);
  file = { bytes: png(5120, 2880), mime: 'image/png' };
  assert.deepEqual(await run(1, 'f', true), { bytes: file.bytes, mime: 'image/png', edge: 4096 });
  file = { bytes: png(4096, 2880), mime: 'image/png' };
  assert.equal(await run(1, 'f', true), `data:image/png;base64,${file.bytes.toString('base64')}`);
  assert.deepEqual(shrunk, []);
  assert.equal(await run(1, 'f'), 'data:small');
});

test('줄인 큰 그림은 일곱 장까지 기억하고(오래 보지 않은 것부터 놓음), 실패는 기억하지 않으며, 창을 닫으면 모두 버림', async (t) => {
  t.after(forgetFulls);
  const asked = []; let down = false;
  const source = { key: 'room:1', full: async (f) => { asked.push(f.id); if (down) throw new Error('끊김'); return `data:${f.id}`; } };
  const get = (id) => fullOf(source, { id });
  const both = await Promise.all([get(1), get(1)]);
  assert.deepEqual([both, asked, fullReady(source, { id: 1 })], [['data:1', 'data:1'], [1], 'data:1']);
  for (const id of [2, 3, 4, 5, 6, 7]) await get(id);
  await get(1);
  await get(8);
  assert.deepEqual([1, 2, 8].map((id) => fullReady(source, { id })), ['data:1', null, 'data:8']);
  down = true;
  await assert.rejects(get(9), /끊김/);
  down = false;
  assert.equal(await get(9), 'data:9');
  forgetFulls();
  assert.equal(fullReady(source, { id: 9 }), null);
});

test('일꾼이 줄이고, 그림 하나를 못 풀면 그것만 실패. 일꾼이 멎으면 기다리던 것부터 이 자리에서 줄임', async (t) => {
  const kept = { Worker: globalThis.Worker, bitmap: globalThis.createImageBitmap, canvas: globalThis.OffscreenCanvas, reader: globalThis.FileReader };
  t.after(() => { for (const [k, v] of [['Worker', kept.Worker], ['createImageBitmap', kept.bitmap], ['OffscreenCanvas', kept.canvas], ['FileReader', kept.reader]]) if (v === undefined) delete globalThis[k]; else globalThis[k] = v; });
  let worker; const made = [];
  globalThis.Worker = class { constructor(url) { assert.match(String(url), /imageShrink\.worker\.js$/); worker = this; this.got = []; } postMessage(m) { this.got.push(m); } terminate() { this.ended = true; } };
  const { shrinkImage } = await import('../src/lib/imageShrink.js');
  const image = { bytes: new Uint8Array(3), mime: 'image/png', edge: 4096 };
  const settle = async () => { for (let i = 0; i < 20; i += 1) await null; };
  const ranks = { a: 0, b: 1, c: 0, d: 1 };
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((n) => shrinkImage({ ...image, n }, () => ranks[n]));
  await settle();
  assert.deepEqual(worker.got.map((x) => x.n), ['a'], '일꾼에는 하나씩만 맡김');
  worker.onmessage({ data: { error: '못 풂' } });
  await assert.rejects(a, /못 풂/);
  await settle();
  assert.equal(worker.got.at(-1).n, 'c', '지금 보는 장 먼저');
  ranks.b = -1;
  worker.onmessage({ data: { src: 'data:c' } });
  assert.equal(await c, 'data:c');
  await assert.rejects(b, { code: 'not_needed' });
  await settle();
  assert.equal(worker.got.at(-1).n, 'd', '지나간 장은 맡기지 않음');
  globalThis.createImageBitmap = async () => ({ width: 5120, height: 2880, close() { made.push('놓음'); } });
  globalThis.OffscreenCanvas = class { constructor(w, h) { made.push([w, h]); } getContext() { return { drawImage() {} }; } async convertToBlob({ type }) { return { type }; } };
  globalThis.FileReader = class { readAsDataURL(x) { this.result = `data:${x.type}`; queueMicrotask(() => this.onload()); } };
  worker.onerror({ preventDefault() {} });
  assert.equal(await d, 'data:image/png');
  assert.equal(await shrinkImage({ ...image, mime: 'image/jpeg' }), 'data:image/jpeg', '그 뒤로도');
  assert.deepEqual([made.slice(0, 1), made.includes('놓음'), worker.ended], [[[4096, 2304]], true, true]);
});

test('아주 큰 그림은 한 번에 하나씩 풀고, 하나를 못 풀어도 다음 것이 이어짐(일꾼도 이 함수로 줄임)', async (t) => {
  const kept = { bitmap: globalThis.createImageBitmap, canvas: globalThis.OffscreenCanvas, reader: globalThis.FileReader };
  t.after(() => { for (const [k, v] of [['createImageBitmap', kept.bitmap], ['OffscreenCanvas', kept.canvas], ['FileReader', kept.reader]]) if (v === undefined) delete globalThis[k]; else globalThis[k] = v; });
  const { shrinkImage } = await import('../src/lib/imageShrink.js'); // 앞 시험에서 일꾼이 멎어 이 자리에서 줄임
  let live = 0; let most = 0; let nth = 0;
  globalThis.createImageBitmap = async () => { live += 1; most = Math.max(most, live); nth += 1; const bad = nth === 2; await new Promise((r) => setTimeout(r, 5)); if (bad) { live -= 1; throw new Error('못 풂'); } return { width: 12000, height: 12000, close() { live -= 1; } }; };
  globalThis.OffscreenCanvas = class { getContext() { return { drawImage() {} }; } async convertToBlob({ type }) { return { type }; } };
  globalThis.FileReader = class { readAsDataURL(x) { this.result = `data:${x.type}`; queueMicrotask(() => this.onload()); } };
  const image = { bytes: new Uint8Array(3), mime: 'image/png', edge: 4096 };
  const out = await Promise.allSettled([1, 2, 3].map(() => shrinkImage(image)));
  assert.deepEqual([out.map((x) => x.status), most, live], [['fulfilled', 'rejected', 'fulfilled'], 1, 0]);
  assert.match(readFileSync(new URL('../src/lib/imageShrink.worker.js', import.meta.url), 'utf8'), /await shrinkHere\(data\)/);
});

test('큰 그림의 차례: 보고 있는 칸이 있는 동안만 받고, 지금 보는 장이 먼저. 칸이 사라지면 버리되 복사하려고 받는 것은 끝까지', async (t) => {
  t.after(forgetFulls);
  const ranks = {};
  const source = { key: 'room:2', full: (f, rank) => { ranks[f.id] = rank; return new Promise(() => {}); } };
  const [here, beside] = [{ here: true }, { here: false }];
  void fullOf(source, { id: 1 }, here); void fullOf(source, { id: 2 }, beside); void fullOf(source, { id: 3 });
  assert.deepEqual([ranks[1](), ranks[2](), ranks[3]()], [0, 1, 0]);
  here.here = false; beside.here = true;
  assert.deepEqual([ranks[1](), ranks[2]()], [1, 0]);
  leaveFull(source, { id: 1 }, here); leaveFull(source, { id: 3 }, here);
  assert.deepEqual([ranks[1](), ranks[3]()], [-1, 0]);
  void fullOf(source, { id: 1 }, beside);
  assert.equal(ranks[1](), 0, '돌아오면 다시');
});
