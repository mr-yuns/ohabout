// 앱 본체가 창의 최소 크기를 지키는 규칙(D-21, electron/windowFit.mjs): 작은 모니터, 지난번 크기 되살리기, 창 정렬·전체 화면, 넓어지는 움직임
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { grownBounds, insideBounds, looksTiled, minSize, restoredBounds, watchWindowFit } from '../electron/windowFit.mjs';
import { POPOUT_MIN, WINDOW_FIRST, WINDOW_MIN } from '../core/windowSize.mjs';

const MAIN = { x: 0, y: 33, width: 1512, height: 879 }; // 14인치 MacBook 의 쓸 수 있는 자리
const SMALL = { x: 0, y: 25, width: 1024, height: 640 }; // 글자를 크게 보는 설정(1024×665)
const SIDE = { x: 1512, y: 0, width: 1920, height: 1055 }; // 오른쪽 바깥 모니터

test('최소 크기: 기본 최소와 연 칸에 필요한 크기 가운데 큰 쪽, 모니터를 넘지 않음', () => {
  assert.deepEqual(minSize(WINDOW_MIN, null, MAIN), WINDOW_MIN);
  assert.deepEqual(minSize(WINDOW_MIN, { width: 1424, height: 0 }, MAIN), { width: 1424, height: WINDOW_MIN.height });
  assert.deepEqual(minSize(WINDOW_MIN, { width: 1424, height: 950 }, MAIN), { width: 1424, height: 879 });
  assert.deepEqual(minSize(WINDOW_MIN, { width: 1424, height: 0 }, SMALL), { width: 1024, height: 640 });
});

test('넓히기: 오른쪽으로 넓히고 화면 밖으로 나가는 만큼만 왼쪽으로 옮김, 이미 넉넉하면 그대로', () => {
  assert.deepEqual(grownBounds({ x: 50, y: 60, width: 1080, height: 700 }, { width: 1424, height: 640 }, MAIN), { x: 50, y: 60, width: 1424, height: 700 });
  assert.deepEqual(grownBounds({ x: 400, y: 60, width: 1080, height: 700 }, { width: 1424, height: 640 }, MAIN), { x: 88, y: 60, width: 1424, height: 700 });
  assert.equal(grownBounds({ x: 50, y: 60, width: 1424, height: 700 }, { width: 1424, height: 640 }, MAIN), null);
  // 바깥 모니터에서도 그 모니터 안에서만 옮김
  assert.deepEqual(grownBounds({ x: 2300, y: 60, width: 1080, height: 700 }, { width: 1424, height: 640 }, SIDE), { x: 2008, y: 60, width: 1424, height: 700 });
});

test('되살리기: 최소보다 작게 저장된 크기는 최소로, 작은 모니터·없어진 모니터면 화면 안으로', () => {
  // 예전 최소(960)로 저장된 창
  assert.deepEqual(restoredBounds({ x: 40, y: 50, width: 960, height: 640 }, [MAIN], WINDOW_MIN), { x: 40, y: 50, ...WINDOW_MIN });
  assert.deepEqual(restoredBounds({ x: 100, y: 60, width: 1400, height: 800 }, [MAIN], WINDOW_MIN), { x: 100, y: 60, width: 1400, height: 800 });
  // 작은 모니터: 모니터 크기까지 줄이고 왼쪽 위부터 보이게
  assert.deepEqual(restoredBounds({ x: 100, y: 60, width: 1400, height: 800 }, [SMALL], WINDOW_MIN), { x: 0, y: 25, width: 1024, height: 640 });
  // 오른쪽 끝에 걸친 창은 안으로
  assert.deepEqual(restoredBounds({ x: 900, y: 60, width: 1100, height: 700 }, [MAIN], WINDOW_MIN), { x: 412, y: 60, width: 1100, height: 700 });
  // 바깥 모니터에 있던 창: 있으면 거기에, 뺐으면 크기만 살리고 자리는 macOS 에 맡김
  const far = { x: 1700, y: 40, width: 1700, height: 1000 };
  assert.deepEqual(restoredBounds(far, [MAIN, SIDE], WINDOW_MIN), far);
  assert.deepEqual(restoredBounds(far, [MAIN], WINDOW_MIN), { width: 1512, height: 879 });
  // 처음 켬·깨진 값
  assert.deepEqual(restoredBounds(undefined, [MAIN], WINDOW_MIN), WINDOW_FIRST);
  assert.deepEqual(restoredBounds({ width: 'x' }, [SMALL], WINDOW_MIN), { width: 1024, height: 640 });
  assert.deepEqual(insideBounds({ x: -300, y: 0, width: 1200, height: 700 }, WINDOW_MIN, MAIN), { x: 0, y: 33, width: 1200, height: 700 });
});

test('창 정렬 알아보기: 절반·귀퉁이·가장자리에 붙은 꽉 찬 높이(틈 8 포함), 보통 창은 아님', () => {
  const half = { x: 0, y: 33, width: 756, height: 879 };
  for (const b of [half, { ...half, x: 756 }, { x: 8, y: 41, width: 744, height: 863 }, { x: 0, y: 33, width: 1008, height: 879 }, { x: 0, y: 33, width: 756, height: 440 }]) assert.equal(looksTiled(b, MAIN), true, JSON.stringify(b));
  for (const b of [{ x: 100, y: 80, width: 1080, height: 700 }, MAIN, { x: 0, y: 33, width: 1080, height: 640 }]) assert.equal(looksTiled(b, MAIN), false, JSON.stringify(b));
});

/** 가짜 창·화면·시계. setBounds 는 Electron 처럼 최소 크기를 지키고, 때는 tick 으로만 흘러요. */
function rig({ bounds = { x: 100, y: 60, width: 1080, height: 700 }, area = MAIN, base = WINDOW_MIN, calm = false, zoom = 1 } = {}) {
  let time = 0; const queue = []; const moves = [], sent = [], mins = [];
  const window = Object.assign(new EventEmitter(), {
    b: { ...bounds }, min: { width: 0, height: 0 }, full: false, dead: false,
    isDestroyed() { return this.dead; }, isVisible: () => true, isFullScreen() { return this.full; },
    getBounds() { return { ...this.b }; },
    setMinimumSize(width, height) { this.min = { width, height }; mins.push([width, height]); },
    // macOS 의 Electron 처럼 자리가 바뀌면 'moved' 를 setBounds 안에서 바로 내요(크기는 'resize', 'resized' 는 사람이 끌어 놓은 때만)
    setBounds(to) {
      const was = this.b;
      this.b = { ...was, ...to, width: Math.max(to.width ?? was.width, this.min.width), height: Math.max(to.height ?? was.height, this.min.height) };
      moves.push({ ...this.b });
      if (this.b.width !== was.width || this.b.height !== was.height) this.emit('resize');
      if (this.b.x !== was.x || this.b.y !== was.y) this.emit('moved');
    },
  });
  const screen = Object.assign(new EventEmitter(), { area, getDisplayMatching() { return { workArea: this.area }; } });
  const later = (fn, ms) => { const job = { at: time + ms, fn }; queue.push(job); return job; };
  const real = globalThis.clearTimeout;
  const fit = watchWindowFit(window, { base, screen, send: (r) => sent.push(r), calm: () => calm, zoom: () => zoom, now: () => time, later });
  const tick = (ms) => { const end = time + ms; for (;;) { const i = queue.findIndex((j) => j.at <= end); if (i < 0) break; const [job] = queue.splice(i, 1); time = Math.max(time, job.at); job.fn(); } time = end; };
  return { window, screen, fit, tick, moves, sent, mins, real };
}

test('칸을 열면 필요한 만큼만 부드럽게 넓어지고, 닫으면 최소 크기만 작아짐(창은 그대로)', () => {
  const r = rig();
  assert.deepEqual(r.window.min, WINDOW_MIN);
  assert.equal(r.moves.length, 0);
  r.fit.need({ width: 1424, height: 0 });
  r.tick(300);
  assert.deepEqual(r.window.b, { x: 88, y: 60, width: 1424, height: 700 });
  assert.deepEqual(r.window.min, { width: 1424, height: WINDOW_MIN.height });
  r.fit.need({ width: 682, height: 0 });
  r.tick(300);
  assert.equal(r.window.b.width, 1424);
  assert.deepEqual(r.window.min, WINDOW_MIN);
});

test('넓어지는 동안 뒤로 가거나 건너뛰지 않음, 움직임 줄이기면 한 번에', () => {
  const r = rig();
  r.fit.need({ width: 1424, height: 0 });
  r.tick(300);
  const widths = r.moves.map((m) => m.width);
  assert.ok(new Set(widths).size > 10, '첫 장면부터 끝 크기로 튀지 않음: ' + widths.join());
  assert.ok(widths[1] < 1200, String(widths[1]));
  assert.equal(r.mins.at(-1)[0], 1424, '최소 크기는 다 넓어진 뒤에');
  for (let i = 1; i < widths.length; i++) assert.ok(widths[i] >= widths[i - 1], widths.join());
  assert.equal(widths.at(-1), 1424);
  const calm = rig({ calm: true });
  calm.fit.need({ width: 1424, height: 0 });
  assert.equal(calm.moves.length, 1);
});

test('자리도 함께 옮기며 넓어질 때(화면 끝에 닿음) 움직임이 하나로 끝남: 창이 낸 이벤트로 다시 시작하지 않음', () => {
  for (const [bounds, need] of [
    [{ x: 100, y: 260, width: 1080, height: 640 }, { width: 0, height: 800 }],
    [{ x: 432, y: 60, width: 1080, height: 700 }, { width: 1424, height: 0 }],
    [{ x: 432, y: 260, width: 1080, height: 640 }, { width: 1424, height: 800 }],
  ]) {
    const r = rig({ bounds });
    r.fit.need(need);
    r.tick(208);
    const label = JSON.stringify({ bounds, need, n: r.moves.length });
    assert.ok(r.moves.length <= 27, label);
    assert.deepEqual([r.window.b.width, r.window.b.height], [Math.max(bounds.width, need.width), Math.max(bounds.height, need.height)], label);
    const n = r.moves.length;
    r.tick(600);
    assert.equal(r.moves.length, n, '끝난 뒤에는 움직이지 않음');
    assert.deepEqual(r.window.min, { width: Math.max(WINDOW_MIN.width, need.width), height: Math.max(WINDOW_MIN.height, need.height) });
  }
});

test('넓어지다 전체 화면으로 가면 멈추고, 나오면 다시 넓혀 끝냄', () => {
  const r = rig();
  r.fit.need({ width: 1424, height: 0 });
  r.tick(50);
  r.window.full = true; r.window.emit('enter-full-screen');
  const n = r.moves.length;
  r.tick(300);
  assert.equal(r.moves.length, n);
  r.window.full = false; r.window.emit('leave-full-screen');
  r.tick(300);
  assert.equal(r.window.b.width, 1424);
  assert.equal(r.window.min.width, 1424);
});

test('전체 화면·창 정렬이면 창을 건드리지 않고, 커질 수 있는 크기를 지금 크기로 알림', () => {
  const full = rig(); full.window.full = true;
  assert.deepEqual(full.fit.need({ width: 1424, height: 0 }), { maxWidth: 1080, maxHeight: 700 });
  assert.equal(full.moves.length, 0);
  const half = rig({ bounds: { x: 0, y: 33, width: 1008, height: 879 } });
  assert.deepEqual(half.fit.need({ width: 1424, height: 0 }), { maxWidth: 1008, maxHeight: 879 });
  half.tick(300);
  assert.equal(half.moves.length, 0);
  assert.equal(half.window.min.width, 1008, '가장자리를 잡는 순간 창이 튀지 않게');
  // 정렬을 풀면 다시 필요한 크기를 지킴
  half.window.b = { x: 200, y: 80, width: 1008, height: 700 };
  half.window.emit('moved'); half.tick(300);
  assert.equal(half.window.b.width, 1424);
});

test('모니터가 바뀜(바깥 모니터를 뺌·글자를 크게 보는 설정): 화면 안으로 들이고 최소 크기도 모니터에 맞춤', () => {
  const r = rig({ bounds: { x: 60, y: 60, width: 1424, height: 800 } });
  r.fit.need({ width: 1424, height: 0 });
  r.screen.area = SMALL;
  r.screen.emit('display-metrics-changed');
  assert.equal(r.window.b.width, 1424, 'macOS 가 창을 옮긴 뒤에');
  r.tick(400);
  assert.deepEqual(r.window.b, { x: 0, y: 25, width: 1024, height: 640 });
  assert.deepEqual(r.window.min, { width: 1024, height: 640 });
  assert.deepEqual(r.sent.at(-1), { maxWidth: 1024, maxHeight: 640 });
  // 큰 모니터로 돌아오면 다시 필요한 만큼
  r.screen.area = MAIN; r.screen.emit('display-metrics-changed'); r.tick(700);
  assert.equal(r.window.b.width, 1424);
});

test('같은 크기를 되풀이해 알려도 창이 움직이지 않고, 사람이 끄는 동안에는 손대지 않음', () => {
  const r = rig();
  for (let i = 0; i < 20; i++) r.fit.need({ width: 1053, height: 0 });
  r.window.emit('resize'); r.tick(500);
  assert.equal(r.moves.length, 0);
  assert.ok(r.sent.length <= 1);
});

test('보기 메뉴로 확대: 화면이 센 크기를 배율만큼 늘려 걸고, 커질 수 있는 크기는 나눠서 알림', () => {
  const r = rig({ zoom: 1.2 });
  assert.deepEqual(r.fit.need({ width: 1000, height: 0 }), { maxWidth: 1260, maxHeight: 732 });
  r.tick(300);
  assert.equal(r.window.b.width, 1200);
});

test('창이 닫히면 듣던 것을 모두 떼고, 그 뒤에 온 알림에도 오류가 없음', () => {
  const r = rig();
  r.window.dead = true; r.window.emit('closed');
  assert.equal(r.screen.listenerCount('display-metrics-changed') + r.screen.listenerCount('display-added') + r.screen.listenerCount('display-removed'), 0);
  assert.equal(r.fit.need({ width: 1424, height: 0 }), null);
});

test('연결: 주 창·별도 창이 같은 지킴이를 쓰고, 화면은 그 창의 크기만 알릴 수 있음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /windowFits\.set\(contents, watchWindowFit\(window, \{\n\s+base: popoutRoomId \? POPOUT_MIN : WINDOW_MIN, screen,/);
  assert.match(main, /handle\('ui:windowNeed', \(e, size\) => windowFits\.get\(e\.sender\)\?\.need\(size\) \|\| null, \{ sender: true \}\);/);
  assert.doesNotMatch(main, /minWidth:|minHeight:/);
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(preload, /windowNeed: \(size\) => call\('ui:windowNeed', size\),\n\s+onWindowRoom: \(fn\) => on\('ui:windowRoom', fn\),/);
  assert.ok(POPOUT_MIN.width < WINDOW_MIN.width);
});
