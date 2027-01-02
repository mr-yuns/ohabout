// 폰: 알림이 쉬지 않고 이어져도 채널 목록과 내 차례가 제때 바뀌는지(MobileApp.jsx 의 실제 코드 조각을 가짜 시계로). Mac 은 app/test/steadyEvents.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { throttle } from '../../app/src/lib/unreadThreads.js';

const { gather } = await import('../../app/core/gather.mjs').catch(() => ({})); // 옛 코드에는 없어요
const src = fs.readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
const cut = (from, to) => {
  const a = src.indexOf(from); const b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `코드 조각을 찾지 못함: ${from}`);
  return src.slice(a, b);
};
const run = (code, names, out) => new Function(...Object.keys(names), `${code}\nreturn ${out};`)(...Object.values(names)); // eslint-disable-line no-new-func

test('채널 목록: 알림이 0.1초마다 이어져도 몇 초 안에 읽고, 모은 채널을 빠뜨리지 않아요', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const listTouch = { current: null }; const listFull = { current: false };
  const reads = [];
  const soon = run(cut('    refreshAll(true);\n    setAsks(room.keyAsks());', '    const onEvent = (m) => {'), {
    gather, listTouch, listFull, missedRooms: { current: new Set() }, refreshAll() {}, setAsks() {}, room: { keyAsks: () => [] },
    loadList: () => { reads.push([listTouch.current && [...listTouch.current].sort(), listFull.current]); listTouch.current = null; listFull.current = false; },
  }, 'soon');
  for (let i = 0; i < 40; i += 1) { soon([i % 3 + 1]); t.mock.timers.tick(100); }
  assert.deepEqual(reads, [[[1, 2, 3], false]], '4초 안에 한 번');
  soon(undefined, true); soon([7]);
  t.mock.timers.tick(600);
  assert.deepEqual(reads[1], [null, true], '멎으면 한 번 더');
  t.mock.timers.tick(20e3);
  assert.equal(reads.length, 2);
});

test('알림이 몰리면 내 차례만 모아 읽고, 알림 자체는 바로 보여 주며 화면 정리 뒤에는 읽지 않아요', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  let reads = 0;
  const shown = [];
  let onNotify;
  const effect = cut('    refreshAll(true);\n    setAsks(room.keyAsks());', '  }, [phase, room, refreshAll');
  const cleanup = run(effect, {
    gather, throttle, loadTurn: () => { reads += 1; }, stackRef: { current: [] },
    messageAlert: () => null, tNow() {}, notifyText: (m) => m.text, notificationToast: (s) => s, toast: (s) => shown.push(s),
    refreshAll() {}, setAsks() {}, missedRooms: { current: new Set() }, onReadDone: () => () => {}, onReadStale: () => () => {}, clearReadSent() {},
    room: { keyAsks: () => [], on(key, fn) { if (key === 'notify') onNotify = fn; }, off() {} },
  }, 'null');
  onNotify({ text: '첫 알림' });
  assert.equal(reads, 1);
  for (let n = 1; n < 40; n += 1) {
    t.mock.timers.tick(100);
    onNotify({ text: String(n) });
  }
  assert.equal(shown.length, 40);
  assert.equal(shown.at(-1), '39');
  assert.equal(reads, 4);
  t.mock.timers.tick(1000);
  assert.equal(reads, 5);
  onNotify({ text: '마지막 알림' });
  cleanup();
  t.mock.timers.tick(2000);
  assert.equal(reads, 5);
});

/** 내 차례 읽기: 답을 손으로 줘요 */
function turnReader() {
  const asks = []; const shown = [];
  const refs = { turnRequest: { current: 0 }, turnShown: { current: 0 } };
  const load = run(cut('  const loadTurn = useCallback(async () => {', '  const loadOrg = useCallback('), {
    ...refs, useCallback: (f) => f, readTurn: (f) => f(), turnAsks: (x) => ({ n: x.n, decisions: [], questions: [] }),
    room: { api: () => new Promise((ok, no) => asks.push({ ok, no })) }, setTurn: (v) => shown.push(typeof v === 'function' ? v({}).status : v.list.n),
  }, 'loadTurn');
  const tick = () => new Promise((r) => setImmediate(r));
  return { asks, shown, load, refs, answer: async (i, n) => { asks[i].ok({ n }); await tick(); }, fail: async (i) => { asks[i].no(new Error('x')); await tick(); } };
}
test('내 차례: 답을 기다리는 사이 알림이 또 와도 온 답을 보여 주고, 더 앞선 답이 늦게 오면 버려요', async () => {
  const a = turnReader();
  for (let i = 0; i < 4; i += 1) void a.load();
  await a.answer(0, 10); // 뒤에 물은 것이 셋이나 남았어도
  assert.deepEqual(a.shown, [10]);
  await a.answer(2, 30); await a.answer(1, 20);
  assert.deepEqual(a.shown, [10, 30], '더 앞에서 물은 답이 새 답을 덮지 않아요');
  await a.fail(3);
  assert.deepEqual(a.shown, [10, 30, 'error']);
});
test('내 차례: 로그아웃하거나 계정을 바꾸기 전에 물은 답은 보여 주지 않아요', async () => {
  const a = turnReader();
  void a.load(); void a.load();
  run(/[^\n]*turnRequest\.current;\n|[^\n]*turnRequest\.current \+= 1;\n/.exec(cut('      setOrg(null);\n', '      setTurn(NO_TURN);'))[0], a.refs, 'null');
  await a.answer(0, 1); await a.answer(1, 2);
  assert.deepEqual(a.shown, []);
  void a.load(); await a.answer(2, 3);
  assert.deepEqual(a.shown, [3]);
});
