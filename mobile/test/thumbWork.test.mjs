// 붙인 사진 타일과 동영상 첫 장면은 화면 밖 일꾼(bridge/thumbWork.js)이 만들어요. 일꾼이 멈추거나 못 해도 타일이 비지 않고, 동영상은 멈추지 않을 때만 그리는지 봐요.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const jobs = []; let answer = null; let ended = 0; let last = null;
globalThis.Worker = class {
  constructor() { last = this; }
  postMessage(job, give) { jobs.push([job, give]); const out = answer?.(job); if (out) queueMicrotask(() => this.onmessage({ data: out })); }
  terminate() { ended += 1; }
};
globalThis.createImageBitmap = async (from) => ({ from, close() {} });
const settle = async () => { for (let i = 0; i < 20; i += 1) await null; };
const fresh = (n) => import(`../src/bridge/thumbWork.js?${n}`);
const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('사진 줄이기: 줄인 그림을 받고, 못 줄이거나 멈추면 null(원본을 그림). 다음 사진은 새 일꾼으로 다시', async () => {
  const { thumbOf } = await fresh('a');
  answer = () => ({ bitmap: 'small' });
  assert.equal(await thumbOf('p1'), 'small');
  assert.equal(jobs.at(-1)[0].blob, 'p1');
  answer = () => ({ error: 'broken picture' });
  assert.equal(await thumbOf('p2'), null);
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    answer = null; // 답이 없음
    let needed = true;
    const [one, two, off] = [thumbOf('p3'), thumbOf('p4'), thumbOf('빼 버린 타일', () => needed)];
    await settle();
    assert.equal(jobs.at(-1)[0].blob, 'p3', '한 번에 하나씩');
    needed = false;
    mock.timers.tick(9999);
    assert.equal(ended, 0);
    answer = () => ({ bitmap: 'next' });
    mock.timers.tick(1);
    assert.deepEqual([await one, await two, await off, ended], [null, 'next', null, 1], '멈춘 한 장만 원본으로, 뒤의 것은 새 일꾼이 이어서');
    assert.ok(!jobs.some(([job]) => job.blob === '빼 버린 타일'));
    answer = () => ({ bitmap: 'again' });
    assert.equal(await thumbOf('p5'), 'again', '한 번 멈췄어도 다음 것은 다시 맡겨요');
    mock.timers.tick(30e3);
    assert.equal(ended, 2, '쉬면 일꾼을 닫아요');
  } finally { mock.timers.reset(); }
});

test('타일을 빼면 아직 줄이지 않은 그 사진은 풀지 않음', () => {
  assert.match(read('ui/TileThumb.jsx'), /thumbOf\(blob, \(\) => !gone\)/);
});

test('일꾼을 켤 수 없으면(파일을 못 읽음) 기다리던 것도 그 뒤의 것도 바로 null', async () => {
  const { thumbOf } = await fresh('b');
  answer = null;
  const one = thumbOf('p1');
  await settle();
  last.onerror({ preventDefault() {} });
  assert.equal(await one, null);
  const n = jobs.length;
  assert.equal(await thumbOf('p2'), null);
  assert.equal(jobs.length, n);
});

test('동영상 첫 장면: 그 자리로 옮긴 뒤에만 그리고, JPEG 는 일꾼이. 일꾼이 못 하면 화면에서 만들어 글에 담을 크기까지 줄임', async () => {
  const log = []; let video = null; let moving = true; const small = ['x'.repeat(12001), '/9j/AAAA'];
  globalThis.document = { createElement: (what) => {
    if (what === 'canvas') return { getContext: () => ({ drawImage: (from) => log.push(from === video ? 'video' : 'again') }), toBlob: (done) => { log.push('toBlob'); done(new Blob(['here'])); }, toDataURL: () => `data:image/jpeg;base64,${small.shift()}` };
    video = { videoWidth: 1920, videoHeight: 1080, duration: 12.4, removeAttribute() {}, load() { if (this.src && !this.asked) { this.asked = true; setTimeout(() => { this.seeking = moving; this.onloadeddata(); if (moving) setTimeout(() => { log.push('seeked'); this.seeking = false; this.onseeked(); }, 5); }); } } };
    return video;
  } };
  try {
    const { firstScene } = await import('../src/ui/videoLook.js');
    answer = (job) => { assert.deepEqual([job.frame.from.width, job.frame.from.height, job.poster, job.max], [480, 270, [480, 0.8], 12000]); return { poster: 'by worker', small: '/9j/BBBB' }; };
    assert.deepEqual(await firstScene(new Blob(['v'])), { poster: 'by worker', small: '/9j/BBBB', seconds: 12.4 });
    assert.deepEqual(log, ['seeked', 'video'], '화면은 한 번만 그리고 JPEG 는 만들지 않음');
    assert.equal(jobs.at(-1)[1][0], jobs.at(-1)[0].frame, '떼어 낸 장면은 베끼지 않고 넘김');
    log.length = 0; moving = false;
    answer = () => ({ error: 'OffscreenCanvas is not defined' });
    const out = await firstScene(new Blob(['v']));
    assert.deepEqual([await out.poster.text(), out.small, log], ['here', '/9j/AAAA', ['video', 'toBlob', 'again', 'again']]);
  } finally { delete globalThis.document; }
});

test('처음 여는 동영상 준비는 고르는 창이 화면을 덮었을 때와 사진 판에서 동영상을 골랐을 때 한 번만', () => {
  const sheet = read('ui/PhotoSheet.jsx');
  assert.match(sheet, /input\.current\?\.click\(\); wakeVideo\(\);/);
  assert.match(sheet, /if \(item\.seconds != null\) wakeVideo\(\);/);
  assert.match(read('ui/videoLook.js'), /if \(woke\) return;\n  woke = true;/);
});

test('일꾼: 줄인 그림을 넘기고, 못 풀면 까닭을 답함(다음 것은 thumbWork 가 이어서 맡김)', async (t) => {
  const kept = globalThis.createImageBitmap;
  t.after(() => { globalThis.createImageBitmap = kept; delete globalThis.self; });
  const said = [];
  globalThis.self = { postMessage: (x) => said.push([!!x.bitmap, x.error]) };
  globalThis.createImageBitmap = async (blob) => { if (blob === 'bad') throw new Error('못 풂'); return {}; };
  await import('../src/bridge/thumbWork.worker.js');
  for (const blob of ['bad', 'c']) await globalThis.self.onmessage({ data: { blob, height: 400 } });
  assert.deepEqual(said, [[false, '못 풂'], [true, undefined]]);
});
