import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBytes, formatSpeed, formatRemaining, updateLine } from '../src/lib/updateProgress.js';
import * as updater from '../electron/update.mjs';
const { readCapped } = updater;

const MB = 1024 * 1024;

test('진행 줄 글: 크기 단위(KB·MB·GB), 속도, 남은 시간', () => {
  assert.equal(formatBytes(512 * 1024), '512KB');
  assert.equal(formatBytes(41.2 * MB), '41.2MB');
  assert.equal(formatBytes(1.5 * 1024 * MB), '1.50GB');
  assert.equal(formatSpeed(4.2 * MB), '4.2MB/s');
  assert.equal(formatSpeed(0), '');
  assert.equal(formatRemaining(40 * MB, 120 * MB, 4 * MB), '약 20초 남음');
  assert.equal(formatRemaining(0, 600 * MB, 1 * MB), '약 10분 남음');
  assert.equal(formatRemaining(0, 61 * MB, MB), '약 1분 남음');
  assert.equal(formatRemaining(10, 0, 5), ''); // 크기를 모름
  assert.equal(formatRemaining(10, 100, 0), ''); // 속도를 아직 모름
});

test('진행 줄: 단계마다 한두 줄', () => {
  assert.deepEqual(updateLine({ stage: 'prepare' }), { title: '업데이트를 준비하고 있어요', detail: '', pct: null, busy: true });
  const d = updateLine({ stage: 'download', received: 41.2 * MB, total: 121.6 * MB, bytesPerSec: 4.2 * MB });
  assert.equal(d.title, '다운로드 중 33% · 약 20초 남음'); // 받는 양·속도는 보이지 않음
  assert.equal(d.detail, '');
  assert.equal(d.pct, 33);
  // 크기를 모르면 퍼센트·남은 시간 없이 "받는 중"만(움직이는 막대)
  const u = updateLine({ stage: 'download', received: 3 * MB, total: 0, bytesPerSec: 1 * MB });
  assert.deepEqual([u.title, u.detail, u.pct, u.busy], ['다운로드 중', '', null, true]);
  assert.equal(updateLine({ stage: 'verify' }).title, '받은 파일을 확인하고 있어요');
  assert.equal(updateLine({ stage: 'install' }).title, '설치하고 있어요');
  for (const stage of ['verify', 'install']) assert.equal(updateLine({stage}).pct, null);
  assert.deepEqual([updateLine({ stage: 'restart', seconds: 3 }).title, updateLine({ stage: 'restart', seconds: 3 }).detail], ['다시 시작을 준비하고 있어요', '3초 뒤 다시 시작해요.']);
  const f = updateLine({ stage: 'failed', reason: '내려받은 파일이 서명된 것과 달라요. 업데이트하지 않았어요.' });
  assert.deepEqual([f.title, f.detail, f.retry], ['업데이트하지 못했어요.', '내려받은 파일이 서명된 것과 달라요.', true]);
  assert.equal(updateLine({ stage: 'failed' }).detail, '연결을 확인하고 다시 시도해 주세요.');
  assert.equal(updateLine(null), null);
});

// 가짜 응답: 정해진 크기의 묶음을 차례로 흘려보냅니다.
const fakeRes = (chunks, length = null) => ({
  headers: new Headers(length ? { 'content-length': String(length) } : {}),
  body: new ReadableStream({ start(c) { for (const n of chunks) c.enqueue(new Uint8Array(n)); c.close(); } }),
});

test('내려받기 진행: 받을 때마다 누적 양을 알리고, 상한·결과는 그대로', async () => {
  const seen = [];
  const buf = await readCapped(fakeRes([100, 200, 300], 600), 1000, (n) => seen.push(n));
  assert.equal(buf.length, 600);
  assert.deepEqual(seen, [100, 300, 600]);
  // 진행 콜백이 있어도 상한을 넘으면 끊음(보안 확인은 그대로)
  const over = [];
  await assert.rejects(readCapped(fakeRes([600, 600]), 1000, (n) => over.push(n)), (e) => e.code === 'too_big');
  assert.deepEqual(over, [600]);
});

test('받은 바이트를 정수 퍼센트로 내림하고 끝나기 전에는 100%가 되지 않는다', () => {
  const pct = received => updateLine({stage:'download', received, total:100}).pct;
  assert.deepEqual([0, 29, 57, 99, 100].map(pct), [0, 29, 57, 99, 100]);
});

// 메인 프로세스의 타이머와 청크 수신 시각을 함께 움직입니다.
function downloadClock(t, total) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0, chunk, finish;
  const states = [];
  const pending = updater.downloadWithProgress(total, onBytes => {
    chunk = onBytes;
    return new Promise(resolve => { finish = resolve; });
  }, state => states.push(state), () => now);
  return {
    states, pending, finish,
    advance(ms, bytes) {
      now += ms;
      if (bytes !== undefined) chunk(bytes);
      t.mock.timers.tick(ms);
      return states.at(-1);
    },
  };
}

test('첫 패킷만 작거나 첫 응답이 늦어도 긴 ETA를 표시하지 않고 실제 퍼센트는 즉시 갱신한다', async t => {
  const clock = downloadClock(t, 128 * MB);
  clock.advance(1500, 512);
  for (let n = 1; n <= 4; n++) clock.advance(1000, 512 + 512 * n);
  assert.ok(clock.states.every(s => !s.bytesPerSec));
  assert.match(updateLine(clock.states.at(-1)).title, /시간 계산 중/);
  assert.equal(updateLine(clock.advance(250, 32 * MB)).pct, 25);
  assert.ok(!clock.states.at(-1).bytesPerSec);
  clock.advance(750, 128 * MB - 1);
  assert.equal(updateLine(clock.states.at(-1)).pct, 99);
  assert.equal(updateLine(clock.advance(0, 128 * MB)).pct, 100);
  assert.doesNotMatch(updateLine(clock.states.at(-1)).title, /남음|계산 중/);
  clock.finish();
  await clock.pending;
});

test('고른 전송 속도에서 ETA를 표시하고 정체·급변·재시도 때에는 다시 측정한다', async t => {
  const clock = downloadClock(t, 100 * MB);
  for (let n = 1; n <= 6; n++) clock.advance(1000, n * MB);
  assert.equal(clock.states.at(-1).bytesPerSec, MB);
  assert.match(updateLine(clock.states.at(-1)).title, /약 2분 남음/);
  clock.advance(1000, 26 * MB);
  assert.equal(clock.states.at(-1).bytesPerSec, 0);
  const stalled = clock.advance(3500);
  assert.equal(updateLine(stalled).title, '다운로드 중 26% · 수신 대기 중');
  clock.advance(250, 27 * MB);
  assert.equal(clock.states.at(-1).bytesPerSec, 0);
  for (let n = 1; n <= 4; n++) clock.advance(1000, (27 + 3 * n) * MB);
  assert.equal(clock.states.at(-1).bytesPerSec, 3 * MB);
  clock.advance(250, 100 * MB);
  clock.finish();
  await clock.pending;
  const count = clock.states.length;
  clock.advance(5000);
  assert.equal(clock.states.length, count);
});

test('실패 후 타이머를 정리하고 재시도는 이전 전송량과 ETA를 이어받지 않는다', async t => {
  t.mock.timers.enable({apis:['setInterval']});
  let now = 0;
  const states = [];
  const track = read => updater.downloadWithProgress(100, read, p => states.push(p), () => now);
  await assert.rejects(track(async chunk => {
    now += 1200;
    chunk(80);
    t.mock.timers.tick(1200);
    throw new Error('전송 중단');
  }), /전송 중단/);
  assert.equal(states.at(-1).received, 80);
  const count = states.length;
  now += 4000;
  t.mock.timers.tick(4000);
  assert.equal(states.length, count);
  await track(async chunk => {
    assert.deepEqual([states.at(-1).received, states.at(-1).bytesPerSec], [0, 0]);
    chunk(100);
  });
});

test('재시작 시각을 기준으로 지연된 타이머의 지난 숫자를 건너뛴다', async () => {
  let now = 0;
  const shown = [], waits = [];
  await updater.restartCountdown(seconds => shown.push(seconds), () => now, async ms => {
    waits.push(ms);
    now += waits.length === 1 ? 2400 : ms;
  });
  assert.deepEqual(shown, [3, 1, 0]);
  assert.deepEqual(waits, [1000, 600]);
  assert.equal(updateLine({stage:'restart', seconds:0}).title, '앱을 다시 시작하고 있어요');
});

test('타이머가 경계보다 일찍 깨어나도 같은 초를 두 번 전송하지 않는다', async () => {
  let now = 0;
  const shown = [];
  await updater.restartCountdown(seconds => shown.push(seconds), () => now, async ms => {
    now += now === 0 ? ms - 0.5 : ms;
  });
  assert.deepEqual(shown, [3, 2, 1, 0]);
});
