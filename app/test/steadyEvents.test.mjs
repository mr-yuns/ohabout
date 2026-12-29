// 알림이 쉬지 않고 이어져도 목록을 제때 다시 읽는지(core/gather.mjs, src/lib/useGather.js). 화면·메인의 실제 코드 조각을 가짜 시계로 돌려요.
// 알림마다 타이머만 다시 걸면 조용해질 때까지 한 번도 읽지 않아요. 폰은 mobile/test/steady-events.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mountMini } from './support/miniDom.mjs';
import { listFailed, listLoading } from '../src/lib/soloList.js';

const { gather } = await import('../core/gather.mjs').catch(() => ({})); // 옛 코드에는 없어요: 아래 자리 시험이 까닭(한 번도 읽지 않음)으로 떨어지게
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const cut = (src, from, to) => {
  const a = src.indexOf(from); const b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `코드 조각을 찾지 못함: ${from}`);
  return src.slice(a, b);
};
/** 조각을 주어진 이름들로 돌려 out 을 돌려받아요 */
const run = (code, names, out) => new Function(...Object.keys(names), `${code}\nreturn ${out};`)(...Object.values(names)); // eslint-disable-line no-new-func
const hooks = {
  useRef: (v) => ({ current: v }), useCallback: (f) => f, useMemo: (f) => f(), useState: (v) => [v, () => {}], useEffect: (f) => { f(); },
  useGather: (fn, quiet) => gather(fn, quiet), gather,
};
const STEP = 100;
/** 0.1초마다 쉬지 않고 seconds 초 동안 알려요 */
const storm = (t, tell, seconds) => { for (let i = 0; i < seconds * 1000 / STEP; i += 1) { tell(i); t.mock.timers.tick(STEP); } };
const clock = (t) => t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1e12 });

test('gather: 조용해지면 한 번, 쉬지 않고 이어져도 처음 알림부터 most 안에 한 번', (t) => {
  clock(t);
  let n = 0;
  const box = gather(() => { n += 1; }, 250, { most: 3000 });
  box.run(); t.mock.timers.tick(200); box.run(); t.mock.timers.tick(249);
  assert.equal(n, 0, '이어지는 동안은 모아요');
  t.mock.timers.tick(1);
  assert.equal(n, 1);
  t.mock.timers.tick(10e3);
  assert.equal(n, 1, '알림이 없으면 다시 부르지 않아요');
  storm(t, box.run, 2.9);
  assert.equal(n, 1);
  t.mock.timers.tick(100);
  assert.equal(n, 2);
  storm(t, box.run, 9);
  assert.equal(n, 5, '이어지는 동안 3초마다 한 번');
  box.run(); box.cancel(); t.mock.timers.tick(10e3);
  assert.equal(n, 5, '그만둔 것은 부르지 않아요');
});

test('gather: 모으는 사이 이 기기의 시계를 뒤로 맞춰도 most 넘게 기다리지 않아요', () => {
  let at = 1e6; const waits = [];
  const box = gather(() => {}, 5000, { most: 3000, now: () => at, set: (f, ms) => { waits.push(ms); return 1; }, clear() {} });
  box.run(); at -= 600e3; box.run(); at += 1000; box.run();
  assert.deepEqual(waits, [3000, 3000, 2000]);
});

test('useGather: 화면을 다시 그려도 모으던 것을 잇고 마지막에 그린 일을 부르며, 화면이 닫히면 부르지 않아요', async (t) => {
  const { act, createElement } = await import('react');
  const { useGather } = await import('../src/lib/useGather.js');
  const { render } = await mountMini(t, act);
  const hits = [], boxes = [], wait = () => new Promise((r) => { setTimeout(r, 60); });
  const View = ({ name }) => { boxes.push(useGather(() => { hits.push(name); }, 30)); return null; };
  await render(createElement(View, { name: '처음' }));
  boxes.at(-1).run();
  await render(createElement(View, { name: '나중' }));
  assert.equal(new Set(boxes).size, 1, '그릴 때마다 새로 만들면 모으던 것을 잃어요');
  await wait();
  assert.deepEqual(hits, ['나중']);
  boxes.at(-1).run();
  await render(null);
  await wait();
  assert.deepEqual(hits, ['나중'], '닫힌 화면의 일은 부르지 않아요');
});

const app = read('src/App.jsx');
const none = { catch() {} };
const PLACES = {
  'Mac 채널 목록': (hit) => run(cut(app, '  const refreshTouch = useRef(null)', '  // around: 그 메시지 앞뒤부터'), { ...hooks, timers: { current: {} }, loadRooms: () => { hit(); return none; } }, 'refreshRooms'),
  'Mac 워크스페이스 목록': (hit) => run(cut(app, '  // 여러 이벤트가 몰려도 공간 목록은', '  // 현재 접속자(막대'), { ...hooks, timers: { current: {} }, loadSpaces: () => { hit(); return none; } }, 'refreshSpaces'),
  'Mac 내 차례': (hit) => run(cut(app, '  // "내 차례" 창을 열 때는', '  // 기다리는 시간이 지나야'),
    { ...hooks, timers: { current: {} }, sessionGen: { current: 1 }, turnListRead: () => { hit(); return none; }, tNow: String }, 'refreshTurn'),
  'Mac 읽음 표시': (hit) => run(cut(app, '  // 방이 보이고 창이 앞에 있을 때만', '  // 스레드 열기: 원글과'), { ...hooks, timers: { current: {} }, refreshRooms() {}, snapRef: { get current() { hit(); return null; } } }, 'markRead'),
  'Mac 홈의 에이전트 줄': (hit) => {
    let tell; let first = true;
    run(cut(read('src/components/HomeBoard.jsx'), 'function useAgentRows() {', '/** 홈을 당겨'), { ...hooks, listFailed, listLoading,
      window: { addEventListener() {}, room: { onSoloList: (f) => { tell = f; }, soloList: async () => { if (first) first = false; else hit(); return { rows: [] }; } } } }, 'useAgentRows()');
    return tell;
  },
  'Mac 에이전트 목록': (hit) => {
    let tell;
    run(cut(read('src/components/Home.jsx'), '    const timer = setInterval(() => { if (document.hasFocus())', '    return () => { active = false;'),
      { ...hooks, LIST_EVERY_MS: 1e9, load: hit, readCheck() {}, window: { room: { onSoloList: (f) => { tell = f; } } } }, 'null');
    return () => tell({ cached: true });
  },
  'Mac 열쇠 도착': (hit) => {
    let tell; let v = 0;
    run(cut(read('electron/main.mjs'), '// 열쇠 보관소는 서버와 맞출 때마다 알리므로', '// 방에서 받아 풀어 둔 파일이').replace(/^let keysSeen/m, 'let keysChangedTimer = null;\nlet keysSeen'),
      { ...hooks, vault: { unlocked: false, get roomKeys() { v += 1; return new Map([[v, new Map()]]); }, keyNote: () => '', on: (_, f) => { tell = f; } }, send: hit }, 'null');
    return tell;
  },
};
for (const [name, open] of Object.entries(PLACES)) {
  test(`${name}: 알림이 0.1초마다 이어져도 몇 초 안에 읽고, 멎으면 마지막으로 한 번 더 읽어요`, (t) => {
    clock(t);
    let hits = 0;
    const tell = open(() => { hits += 1; });
    storm(t, () => tell(), 4);
    assert.ok(hits >= 1, '이어지는 동안 한 번도 읽지 않았어요');
    storm(t, () => tell(), 6);
    assert.ok(hits <= 6, `너무 자주 읽어요(${hits}번)`);
    const before = hits;
    tell(); t.mock.timers.tick(2000);
    assert.equal(hits, before + 1);
    t.mock.timers.tick(20e3);
    assert.equal(hits, before + 1);
  });
}

test('Mac 채널 목록: 이어지는 동안 모은 채널과 첫 쪽 끝부터 다시(full)를 빠뜨리지 않아요', (t) => {
  clock(t);
  const calls = [];
  const tell = PLACES['Mac 채널 목록'];
  assert.ok(tell);
  const refreshRooms = run(cut(app, '  const refreshTouch = useRef(null)', '  // around: 그 메시지 앞뒤부터'), { ...hooks, timers: { current: {} }, loadRooms: (touch, full) => { calls.push([touch, full]); return none; } }, 'refreshRooms');
  storm(t, (i) => refreshRooms([i % 3 + 1]), 3.1);
  assert.deepEqual(calls.map(([a, b]) => [[...a].sort(), b]), [[[1, 2, 3], false]]);
  refreshRooms([9]); refreshRooms(undefined, true); refreshRooms([1]);
  t.mock.timers.tick(250);
  assert.deepEqual(calls[1], [undefined, true]);
});
