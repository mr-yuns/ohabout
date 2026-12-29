// 목록 새로 고침은 위로 당겨서(docs/features.md "목록 새로 고침은 위로 당겨서"): lib/usePullRefresh.js 의 당기기 판정·진행·조용한 새로 읽기와
// components/PullRefresh.jsx 표시, 그리고 목록 화면에서 새로 고침 단추를 없앴는지를 확인합니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { readKoSource } from './koSource.mjs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import {
  PULL_IDLE_MS, PULL_MIN_BUSY_MS, PULL_MIN_PULLED_MS, PULL_WHEEL_AT, attachPull, pickVisiblePulls, pullAcc, pullGap, pullRefresher, refreshVisible, refreshVisibleJobs, registerPull, watchStale, wheelDelta, wheelPull,
} from '../src/lib/usePullRefresh.js';
import { PULL_CLOSE_MS, PULL_HOLD, iconShown, pullRows, pullView } from '../src/lib/pullView.js';

const src = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// 휠 입력 묶음을 차례로 넣어 본 결과(마지막 당긴 거리·불렀는지)
function roll(steps, start = null) {
  let state = start;
  let fired = 0;
  let acc = 0;
  for (const step of steps) {
    const r = wheelPull(state, step);
    state = r.state;
    acc = r.state.acc;
    if (r.fire) fired += 1;
  }
  return { state, fired, acc };
}

test('휠: 맨 위에서 시작한 당기기만 세고, 임계값을 넘는 순간 한 번 새로 읽음', () => {
  const steps = Array.from({ length: 10 }, (_, i) => ({ dy: -20, atTop: true, now: i * 16 }));
  const r = roll(steps);
  assert.equal(r.fired, 1, '140px 를 넘으면 한 번(같은 묶음의 나머지 관성 입력으로 또 부르지 않음)');
  const half = roll(steps.slice(0, 3));
  assert.equal(half.fired, 0);
  assert.equal(half.acc, 60);
});

test('휠: 아래에서 위로 굴려 맨 위에 닿은 뒤 이어지는 관성 입력으로는 새로 읽지 않음', () => {
  const steps = [
    { dy: -40, atTop: false, now: 0 }, { dy: -40, atTop: false, now: 16 },
    ...Array.from({ length: 20 }, (_, i) => ({ dy: -30, atTop: true, now: 32 + i * 16 })),
  ];
  assert.equal(roll(steps).fired, 0);
  // 입력이 끊긴 뒤(손을 뗐다가) 맨 위에서 다시 당기면 셈
  const again = roll(Array.from({ length: 8 }, (_, i) => ({ dy: -30, atTop: true, now: 1000 + i * 16 })), roll(steps).state);
  assert.equal(again.fired, 1);
});

test('휠: 아래로 굴리면 줄고, 맨 위를 벗어나면 그 묶음은 세지 않으며, 끊기면 새 묶음', () => {
  const back = roll([{ dy: -100, atTop: true, now: 0 }, { dy: 60, atTop: true, now: 16 }]);
  assert.equal(back.acc, 40);
  const left = roll([{ dy: -100, atTop: true, now: 0 }, { dy: 50, atTop: false, now: 16 }, { dy: -200, atTop: true, now: 32 }]);
  assert.equal(left.fired, 0, '같은 묶음에서 맨 위를 벗어났다 돌아온 것은 세지 않음');
  const gap = roll([{ dy: -100, atTop: true, now: 0 }, { dy: -100, atTop: true, now: PULL_IDLE_MS + 50 }]);
  assert.equal(gap.fired, 0, '손을 뗐다 다시 당기면 처음부터 셈');
});

test('휠 거리: 줄 단위 마우스도 px 로 맞춤', () => {
  assert.equal(wheelDelta({ deltaY: -3, deltaMode: 1 }), -48);
  assert.equal(wheelDelta({ deltaY: -1, deltaMode: 2 }, 600), -600);
  assert.equal(wheelDelta({ deltaY: -7, deltaMode: 0 }), -7);
});

test('무게: 당길수록 덜 따라오고, 새로 읽는 거리에서 꼭 머무는 자리(40px)에 닿음', () => {
  assert.deepEqual([pullGap(0), pullGap(PULL_WHEEL_AT), pullGap(900)].map(Math.round), [0, PULL_HOLD, PULL_HOLD]);
  const steps = [20, 40, 60, 80, 100, 120, 140].map((x, i, all) => pullGap(x) - pullGap(all[i - 1] || 0));
  for (let i = 1; i < steps.length; i += 1) assert.ok(steps[i] < steps[i - 1], '뒤로 갈수록 무거움');
  for (const gap of [5, 20, 39]) assert.ok(Math.abs(pullGap(pullAcc(gap)) - gap) < 1e-9);
  assert.equal(iconShown(6), 0, '줄과 겹치는 동안은 보이지 않음');
  assert.equal(iconShown(PULL_HOLD), 1);
});

test('관성: 읽는 중·접히는 중에 이어진 굴림은 끝난 뒤에도 세지 않고, 손을 뗐다 다시 당겨야 셈', () => {
  const flick = (from, n, extra = {}) => Array.from({ length: n }, (_, i) => ({ dy: -30, atTop: true, now: from + i * 16, ...extra }));
  const a = roll(flick(0, 5));
  assert.equal(a.fired, 1);
  const b = roll([...flick(80, 60, { held: true }), ...flick(1040, 40)], a.state);
  assert.equal(b.fired, 0, '읽기가 끝난 뒤까지 이어진 관성');
  assert.equal(roll([...flick(500, 20, { held: true }), ...flick(820, 20)], { ...a.state, last: 0 }).fired, 0, '읽는 중에 새로 굴리기 시작한 것도');
  assert.equal(roll(flick(3000, 5), b.state).fired, 1);
});

function harness(call, opts = {}) {
  const states = [];
  const errors = [];
  let t = 0;
  const ctl = pullRefresher({ call, setState: (s) => states.push(s), onFail: (e) => errors.push(e), now: () => t, minBusyMs: 0, minPulledMs: 0, doneMs: 0, ...opts });
  return { ctl, states, errors, advance: (ms) => { t += ms; } };
}

test('진행: 직접 당기면 busy → done → idle, 겹쳐 당겨도 한 번만 읽음', async () => {
  let calls = 0;
  let release;
  const h = harness(() => { calls += 1; return new Promise((resolve) => { release = resolve; }); });
  const a = h.ctl.refresh();
  const b = h.ctl.refresh();
  assert.equal(calls, 1);
  assert.equal(h.ctl.shown, true);
  release();
  assert.equal(await a, true);
  assert.equal(await b, true);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(h.states, ['busy', 'done', 'idle']);
  assert.deepEqual(h.errors, [false], '성공하면 안내 띠의 실패를 내림');
});

test('진행: 직접 당겨 실패하면 앱 맨 위 안내 띠에 올리고(화면 안 줄 없음), 조용히 읽다 실패하면 알리지 않음', async () => {
  const h = harness(async () => { throw new Error('서버가 답하지 않아요.'); });
  assert.equal(await h.ctl.refresh(), false);
  assert.deepEqual(h.errors, [true]);
  const q = harness(async () => { throw new Error('x'); });
  assert.equal(await q.ctl.refresh({ silent: true }), false);
  assert.deepEqual(q.errors, []);
  assert.deepEqual(q.states, [], '조용히 읽을 때는 진행 표시도 없음');
});

test('최소로 도는 시간: 당겨서 읽으면 0.7초, 당기지 않으면 0.5초', async () => {
  for (const [o, ms] of [[{ pulled: true }, PULL_MIN_PULLED_MS], [{}, PULL_MIN_BUSY_MS]]) {
    const at = performance.now();
    const ctl = pullRefresher({ call: async () => {}, setState: () => {}, doneMs: 0 });
    await ctl.refresh(o);
    const took = performance.now() - at;
    assert.ok(took >= ms - 5 && took < ms + 150, `${took}`);
  }
});

test('보이는 칸 등록부(⌘R·F5): 보이는 칸만 새로 읽고, 맨 위 창 안에 칸이 있으면 그 창 것만, 아무 칸도 없으면 false', () => {
  const calls = [];
  const box = (name, shown, el = null) => ({ visible: () => shown, refresh: async () => { calls.push(name); }, el });
  const inDialog = { id: 'in' };
  const dialog = { contains: (el) => el === inDialog };
  const list = [box('home', true), box('hidden', false), box('settings', true, inDialog)];
  assert.deepEqual(pickVisiblePulls(list).map((c) => c.visible() && list.indexOf(c)), [0, 2]);
  assert.deepEqual(pickVisiblePulls(list, dialog).map((c) => list.indexOf(c)), [2], '설정 창이 떠 있으면 그 안의 칸만');
  assert.deepEqual(pickVisiblePulls(list.slice(0, 2), dialog).map((c) => list.indexOf(c)), [0], '창 안에 칸이 없으면(확인 창) 뒤의 보이는 칸');
  assert.deepEqual(pickVisiblePulls([{ visible: () => { throw new Error('x'); } }]), []);
  assert.equal(refreshVisible({ doc: null }), false, '등록된 칸이 없으면 false');
  const off = [registerPull(list[0]), registerPull(list[1])];
  assert.equal(refreshVisible({ doc: null }), true);
  assert.deepEqual(calls, ['home']);
  off.forEach((f) => f());
  assert.equal(refreshVisible({ doc: null }), false, '빼면 다시 없음');
  const asked = [];
  const off2 = registerPull({ visible: () => true, refresh: (o) => { asked.push(o?.silent === true); } });
  refreshVisible({ doc: null, silent: true });
  refreshVisible({ doc: null });
  assert.deepEqual(asked, [true, false], '다시 붙은 뒤에는 조용히, ⌘R 은 보이게');
  off2();
});

test('보이는 칸 새로고침(refreshVisibleJobs): 보이는 칸마다 당긴 것처럼 읽는 Promise, reveal 이면 칸을 맨 위로 올린 뒤 읽음', async () => {
  const seen = [];
  const box = (name, shown) => ({ visible: () => shown, refresh: async () => { seen.push(name); return true; }, reveal: () => seen.push(`reveal:${name}`) });
  const off = [registerPull(box('list', true)), registerPull(box('hidden', false))];
  const jobs = refreshVisibleJobs({ doc: null, reveal: true });
  assert.equal(jobs.length, 1);
  assert.deepEqual(await Promise.all(jobs), [true]);
  assert.deepEqual(seen, ['reveal:list', 'list'], '먼저 맨 위로 올려 당기는 표시가 보이게');
  seen.length = 0;
  await Promise.all(refreshVisibleJobs({ doc: null }));
  assert.deepEqual(seen, ['list'], 'reveal 없이 부르면(⌘R) 자리는 그대로');
  off.forEach((f) => f());
  assert.deepEqual(refreshVisibleJobs({ doc: null }), []);
});

test('오래됨: 마지막으로 읽은 뒤 staleMs 가 지나야 오래된 것, markFresh 로 다시 셈', async () => {
  const h = harness(async () => {});
  assert.equal(h.ctl.stale(1000), false);
  h.advance(1500);
  assert.equal(h.ctl.stale(1000), true);
  h.ctl.markFresh();
  assert.equal(h.ctl.stale(1000), false);
  h.advance(2000);
  await h.ctl.refresh({ silent: true });
  assert.equal(h.ctl.stale(1000), false, '읽기에 성공하면 새것');
});

// 시험용 스크롤 칸·표시 움직임(Node 의 EventTarget 에 필요한 것만)
function fakeScroller(scrollTop = 0) {
  const el = new EventTarget();
  Object.assign(el, { scrollTop, clientHeight: 600 });
  return el;
}
function fakeView() {
  return { log: [], gap: 0, phase: '', seen() { return this.gap; }, grab() { this.log.push('grab'); this.phase = 'pull'; },
    show(px) { this.gap = px; this.phase = 'pull'; }, hold() { this.log.push('hold'); this.phase = 'hold'; this.gap = PULL_HOLD; }, close() { if (this.phase && this.phase !== 'close') { this.log.push('close'); this.phase = 'close'; } } };
}
const ev = (type, props) => Object.assign(new Event(type, { cancelable: true }), props);
const wheel = (el, deltaY, more = {}) => el.dispatchEvent(ev('wheel', { deltaY, deltaX: 0, deltaMode: 0, ...more }));
// 장면을 손으로 넘기는 시계
function frames() {
  let t = 0; let next = null;
  return { raf: (fn) => { next = fn; return 1; }, caf: () => { next = null; }, clock: () => t, at: (ms) => { t = ms; }, waiting: () => !!next,
    run(n) { for (let i = 0; i < n && next; i += 1) { const fn = next; next = null; t += 16; fn(t); } } };
}
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('당기기: 큰 휠 한 칸도 한 번에 튀지 않고 여러 장면에 걸쳐 내려오며, 떼면 접고 읽지 않음', async () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const el = fakeScroller(0); const view = fakeView(); const f = frames();
  const off = attachPull({ el, view, ctl: h.ctl, idleMs: 5, ...f });
  wheel(el, -100);
  assert.equal(view.gap, 0, '입력이 온 순간이 아니라 장면마다');
  const seen = [];
  for (let i = 0; i < 40; i += 1) { f.run(1); seen.push(view.gap); }
  assert.ok(seen[0] > 0 && seen[0] < 12, `첫 장면 ${seen[0]}`);
  assert.ok(seen.every((x, i) => !i || x >= seen[i - 1]));
  assert.ok(Math.abs(seen.at(-1) - pullGap(100)) < 0.01);
  assert.equal(f.waiting(), false, '다 따라오면 장면을 더 쓰지 않음');
  await later(20);
  assert.deepEqual([view.log, calls], [['close'], 0]);
  off();
});

test('당기기: 다 당기면 머물며 한 번만 읽고, 이어진 관성·접히는 동안의 굴림으로 또 읽지 않음', async () => {
  let calls = 0; let release;
  const h = harness(() => { calls += 1; return new Promise((ok) => { release = ok; }); });
  const el = fakeScroller(0); const view = fakeView(); const f = frames();
  const off = attachPull({ el, view, ctl: h.ctl, idleMs: 5, ...f });
  for (let i = 0; i < 40; i += 1) { f.at(i * 16); wheel(el, -50); }
  assert.deepEqual([calls, view.log], [1, ['hold']]);
  release(); await later(10);
  view.close(); // 읽기가 끝나 훅이 접음
  for (let i = 40; i < 60; i += 1) { f.at(i * 16); wheel(el, -50); }
  view.phase = ''; view.gap = 0; // 다 접힘
  for (let i = 60; i < 80; i += 1) { f.at(i * 16); wheel(el, -50); }
  assert.deepEqual([calls, view.log], [1, ['hold', 'close']]);
  f.at(9000); wheel(el, -200);
  assert.equal(calls, 2, '손을 뗐다 다시 당기면 읽음');
  release(); await later(10); off();
});

test('당기기: 모자라게 당겨 돌아가던 중에 다시 당기면 그 자리에서 이어 가고, 내리면 마저 돌아감', async () => {
  const h = harness(async () => {});
  const el = fakeScroller(0); const view = fakeView(); const f = frames();
  const off = attachPull({ el, view, ctl: h.ctl, idleMs: 5, ...f });
  wheel(el, -60); f.run(40); await later(20);
  assert.deepEqual(view.log, ['close']);
  const gap = view.gap;
  f.at(5000); wheel(el, 20);
  assert.deepEqual(view.log, ['close'], '아래로 굴리면 접히던 그대로');
  f.at(6000); wheel(el, -10);
  assert.deepEqual(view.log, ['close', 'grab']);
  f.run(1);
  assert.ok(view.gap >= gap, '보이던 자리에서 이어 감');
  off();
});

test('당기기: 맨 위가 아니거나 확대·가로 스크롤, 안쪽 칸을 올리는 중이면 아무것도 하지 않음', () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const el = fakeScroller(120); const view = fakeView(); const f = frames();
  const off = attachPull({ el, view, ctl: h.ctl, ...f });
  wheel(el, -500);
  el.scrollTop = 0; f.at(1000);
  wheel(el, -500, { ctrlKey: true });
  wheel(el, -5, { deltaX: -80 });
  const inner = { scrollTop: 40, parentElement: el };
  const e = ev('wheel', { deltaY: -500, deltaX: 0, deltaMode: 0 });
  Object.defineProperty(e, 'target', { value: inner });
  el.dispatchEvent(e);
  assert.deepEqual([calls, view.gap, view.log], [0, 0, []]);
  off();
});

test('대화 칸(edge bottom): 굴리거나 끌어도 새로 읽지 않고, F5·⌘R 같은 바깥 부르기는 그대로(2026-12-28 소유자)', async () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const el = fakeScroller(400); el.scrollHeight = 1000;
  const off = attachPull({ el, ctl: h.ctl, edge: 'bottom' });
  for (const dy of [900, -900]) wheel(el, dy);
  for (const [type, y] of [['touchstart', 500], ['touchmove', 10], ['touchend']]) el.dispatchEvent(ev(type, { touches: y === undefined ? [] : [{ clientY: y }] }));
  assert.equal(calls, 0);
  assert.equal(el.scrollTop, 400);
  el.dispatchEvent(ev('keydown', { key: 'F5' }));
  await tick();
  assert.equal(calls, 1);
  off();
  for (const f of ['Room.jsx', 'ThreadPanel.jsx', 'AiChat.jsx', 'ServiceBots.jsx']) assert.match(src(`components/${f}`), /edge: (tab === 'chat' \? )?'bottom'/, `${f} 는 대화 칸`);
});

test('당기기: 목록 칸에서 F5 로도 새로 읽음(당기기를 못 하는 사람도)', async () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const el = fakeScroller(300);
  const off = attachPull({ el, view: fakeView(), ctl: h.ctl, ...frames() });
  const key = ev('keydown', { key: 'F5' });
  el.dispatchEvent(key);
  assert.equal(calls, 1);
  assert.equal(key.defaultPrevented, true);
  el.dispatchEvent(ev('keydown', { key: 'F5', metaKey: true }));
  el.dispatchEvent(ev('keydown', { key: 'r' }));
  await tick();
  assert.equal(calls, 1);
  off();
});

// 표시와 줄의 움직임(lib/pullView.js)
function stage(t, { scrollTop = 0 } = {}) {
  const box = (top, bottom) => () => ({ top, bottom, width: 100, height: bottom - top });
  const node = (rect) => ({ style: {}, runs: [], getBoundingClientRect: rect, animate(keys, how) { const a = { keys, how, cancel: () => { a.off = true; } }; this.runs.push(a); return a; } });
  const slot = node(box(0, 16));
  const attrs = new Map();
  const [row, next, far] = [node(box(0, 40)), node(box(40, 80)), node(box(5000, 5040))];
  row.nextElementSibling = next; next.nextElementSibling = far; far.nextElementSibling = null;
  const el = { ...node(box(0, 600)), scrollTop, clientHeight: 600, scrollHeight: 5040 };
  const anchor = { style: { setProperty(k, v) { this[k] = v; } }, attrs, nextElementSibling: row, parentElement: el, querySelector: () => slot,
    setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k) };
  const had = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (x) => ({ display: 'block', translate: x.now || x.style.translate || 'none' });
  t.after(() => { globalThis.getComputedStyle = had; });
  return { anchor, el, slot, row, next, far };
}

test('움직임: 당기는 동안 보이는 줄만 옮기고 높이는 그대로, 다 당기면 높이를 한 번에 열고 줄은 보이던 자리에서 이어 옴', (t) => {
  const s = stage(t);
  assert.deepEqual(pullRows(s.anchor, s.el), [s.row, s.next], '안 보이는 줄은 건드리지 않음');
  const v = pullView({ anchor: s.anchor, el: s.el, still: () => false });
  v.show(30);
  assert.deepEqual([s.row.style.translate, s.next.style.translate, s.far.style.translate, s.anchor.style.height, s.anchor.attrs.get('data-pull')], ['0 30px', '0 30px', undefined, undefined, 'pull']);
  assert.equal(s.slot.style.translate, '0 15px', '아이콘은 틈의 가운데');
  v.hold();
  assert.deepEqual([s.anchor.style.height, s.row.style.translate, s.row.runs[0].keys[0].translate, s.anchor.attrs.get('data-pull')], [`${PULL_HOLD}px`, '', '0 -10px', 'hold']);
  s.row.runs[0].onfinish();
  v.close();
  assert.deepEqual([s.anchor.style.height, s.row.runs[1].keys.map((k) => k.translate), s.row.runs[1].how.duration], ['0px', ['0 40px', '0 0px'], PULL_CLOSE_MS]);
  assert.equal(s.slot.runs.at(-1).keys.at(-1).opacity, 0, '아이콘은 옅어짐');
  s.row.runs[1].onfinish();
  assert.deepEqual([s.anchor.attrs.size, s.anchor.style.height, s.row.style.translate, s.el.style.overflowAnchor, v.gap], [0, '', '', undefined, 0], '흔적 없음');
  assert.equal(s.el.scrollTop, 0);
});

test('움직임: 읽는 사이 목록을 내려 읽고 있었으면 읽던 줄은 움직이지 않음. 모자라게 당긴 것도 같은 시간에 접힘', (t) => {
  const s = stage(t);
  const v = pullView({ anchor: s.anchor, el: s.el, still: () => false });
  v.hold(); const n = s.row.runs.length;
  s.el.scrollTop = 300;
  v.close();
  assert.deepEqual([s.el.scrollTop, s.row.runs.length, v.phase], [260, n, ''], '줄어든 만큼 자리만 옮김');
  s.el.scrollTop = 0;
  v.show(12); v.close();
  assert.deepEqual([s.row.runs.at(-1).keys[0].translate, s.row.runs.at(-1).how.duration, s.el.scrollTop], ['0 12px', PULL_CLOSE_MS, 0]);
  s.row.now = '0px 7px';
  assert.equal(v.seen(), 7);
  v.grab();
  assert.deepEqual([v.gap, v.phase, s.row.style.translate], [7, 'pull', '0 7px'], '접히던 것을 그 자리에 붙듦');
});

test('움직임 줄이기: 줄을 옮기지 않고 읽는 동안 자리와 아이콘만', (t) => {
  const s = stage(t);
  const v = pullView({ anchor: s.anchor, el: s.el, still: () => true });
  v.show(30);
  assert.deepEqual([s.row.style.translate, s.anchor.attrs.size], [undefined, 0]);
  v.hold();
  assert.deepEqual([s.anchor.style.height, s.slot.style.opacity, s.row.runs.length, s.slot.runs.length], [`${PULL_HOLD}px`, '1', 0, 0]);
  v.close();
  assert.deepEqual([s.anchor.style.height, s.anchor.attrs.size, s.row.runs.length], ['', 0, 0]);
});

test('다시 보일 때: 오래된 목록만, 보이는 동안만 조용히 새로 읽음(창 포커스·앱이 앞으로·칸이 다시 보임)', async () => {
  const silents = [];
  const h = harness(async ({ silent }) => { silents.push(silent); });
  const doc = new EventTarget();
  doc.hidden = false;
  const win = new EventTarget();
  let observe;
  class Observer { constructor(cb) { observe = cb; } observe() {} disconnect() {} }
  let shown = true;
  const off = watchStale({ el: {}, ctl: h.ctl, staleMs: 1000, visible: () => shown, doc, win, Observer });
  win.dispatchEvent(new Event('focus'));
  assert.deepEqual(silents, [], '방금 읽은 목록은 그대로');
  h.advance(2000);
  shown = false;
  win.dispatchEvent(new Event('focus'));
  assert.deepEqual(silents, [], '보이지 않으면 읽지 않음');
  shown = true;
  win.dispatchEvent(new Event('focus'));
  await tick();
  assert.deepEqual(silents, [true]);
  h.advance(2000);
  doc.dispatchEvent(new Event('visibilitychange'));
  await tick();
  assert.equal(silents.length, 2);
  h.advance(2000);
  observe([{ isIntersecting: false }]);
  observe([{ isIntersecting: true }]);
  await tick();
  assert.equal(silents.length, 3, '숨겨 둔 칸이 다시 보임');
  off();
});

// ---------- 표시와 적용한 화면
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-pull-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('표시: 쉴 때는 숨은 자리(읽기 프로그램에도 숨김), 읽는 중에는 상태 알림, 실패 줄은 없음(안내 띠)', async () => {
  const { default: PullRefresh } = await bundle('../src/components/PullRefresh.jsx', 'pull.mjs');
  const draw = (pull) => renderToStaticMarkup(React.createElement(PullRefresh, { pull: { anchorRef: () => {}, state: 'idle', error: '', ...pull } }));
  const idle = draw({});
  assert.match(idle, /class="pull-refresh" data-state="idle" aria-hidden="true"/);
  assert.doesNotMatch(idle, /위로 당겨 새로 고침|놓으면/, '글자 안내 없이 아이콘만');
  assert.doesNotMatch(idle, /role="alert"|role="status"/);
  assert.match(draw({ state: 'busy' }), /role="status">새로고침하는 중</);
  // 2026-12-14: 당기는 동안은 새로고침 아이콘이 당긴 만큼 돌고, 놓으면 같은 아이콘이 다 읽을 때까지 돌아요(폰과 같음, 글자 없음)
  assert.match(idle, /<i class="pull-refresh-still" aria-hidden="true"><span class="pull-refresh-icon"><svg/);
  assert.doesNotMatch(idle, /class="spin/);
  assert.match(draw({ state: 'busy' }), /<i class="spin icon-spin" aria-hidden="true"><span class="pull-refresh-icon"><svg/, '당긴 각도에서 이어 돎');
  assert.doesNotMatch(draw({ state: 'busy', here: false }), /spin|role="status"/, '막대로 보이는 읽기에는 칸 안 표시가 없음');
  // 2026-12-15: 실패는 화면 안 줄로 두지 않고 앱 맨 위 안내 띠 하나(lib/appNotice.js). 표시에는 실패 줄이 없어요.
  assert.doesNotMatch(draw({ error: '신고 목록을 새로 읽지 못했어요.' }), /error|role="alert"|다시 시도/);
  const bottom = draw({ edge: 'bottom' });
  assert.match(bottom, /class="pull-refresh bottom" data-state="idle"/);
  const { ErrorLine } = await bundle('../src/ui.jsx', 'ui.mjs');
  const { createElement: h } = React;
  let retried = 0;
  const line = renderToStaticMarkup(h(ErrorLine, { text: '불러오지 못했어요.', onRetry: () => { retried += 1; } }));
  assert.match(line, /^<div class="error-line"><span class="fail-row-box" role="alert"><button type="button" class="fail-row"><span class="fail-row-text">불러오지 못했어요\.<\/span>/, '칸 안 불러오기 실패는 왼쪽 글 + 오른쪽 끝 ↻ 한 줄(줄 전체가 한 단추, 2026-12-23)');
  assert.doesNotMatch(renderToStaticMarkup(h(ErrorLine, { text: 'x' })), /<button/, '다시 할 수 없으면 글만');
  assert.equal(retried, 0);
});

test('표시 CSS: 쉴 때 자리 없음, 당긴 만큼 돎, 움직임은 lib/pullView.js 한곳, 글자·둥글기는 토큰만', () => {
  const css = src('components/pullRefresh.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.pull-refresh:not\(\.bottom, \[data-pull\]\), \.pull-refresh\.bottom\[data-state="idle"\] \{ display: none; \}/);
  assert.match(css, /margin-bottom: calc\(var\(--pull-gap, 0px\) \* -1\)/, '간격 있는 칸에서 나타날 때 튀지 않게');
  assert.match(css, /\.pull-refresh-icon \{[^}]*transform: rotate\(var\(--turn, 0deg\)\)/, '당긴 만큼 돎');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.pull-refresh\.bottom \{ transition: none; \}/);
  assert.doesNotMatch(css, /animation|@keyframes/);
  for (const m of css.matchAll(/font-size:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^var\(--fs-/);
  assert.doesNotMatch(css, /border-radius/);
});

test('적용: 목록 새로 고침 단추를 없애고 위로 당겨서 새로 고침을 씀', () => {
  const report = src('components/ReportHistory.jsx');
  assert.doesNotMatch(report, /'목록 새로 고침'|onClick=\{refresh\}/, '내 신고의 큰 [목록 새로 고침] 단추 없음(폰 설정 › 내 신고도 같은 부품)');
  assert.match(report, /<PullRefresh pull=\{pull\} \/>/);
  const home = src('components/Home.jsx');
  assert.doesNotMatch(home, /에이전트 목록 새로 고침/);
  assert.match(home, /<div className=\{`solo-rows[^\n]*ref=\{box\}[^\n]*\n\s*<PullRefresh pull=\{pull\} \/>/, '에이전트 목록 맨 위');
  const info = src('components/SessionInfo.jsx');
  assert.doesNotMatch(info, /대화 정보 새로 고침/);
  assert.match(info, /<div className="sinfo-scroll">\n\s*<PullRefresh pull=\{pull\} \/>/);
  const invite = src('dialogs/InviteLinkForm.jsx');
  assert.doesNotMatch(invite, /초대 링크 목록 새로고침|Icon\.Refresh/);
  assert.match(invite, /<PullRefresh pull=\{pull\} \/>\n\s*\{invites\.length > 0 && <Field label=\{t\('chat\.invite\.state'\)\}>/);
  assert.match(invite, /if \(loadState === 'failed'\) return <LoadFail error=\{failedWith\.current\} onRetry=\{again\.reread\} \/>;/, '처음 읽기 실패는 그 자리 가운데에 하나');
  const blocks = src('components/UserBlocks.jsx');
  assert.match(blocks, /<PullRefresh pull=\{pull\} \/>/);
  assert.match(koSrc('components/UserBlocks.jsx'), /차단 상태 다시 확인/, '한 사람의 차단 상태 재확인(목록 아님)은 단추로 둠');
  const feedback = src('dialogs/FeedbackAdmin.jsx');
  assert.match(feedback, /<h2 ref=\{headRef\} tabIndex=\{-1\}>\{t\('chat\.feedback\.title'\)\}<\/h2>\n\s*<PullRefresh pull=\{pull\} \/>/);
});

const koSrc = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8');
test('남기는 단추: 목록이 아닌 상태 재확인·동작은 그대로', () => {
  // 작은 링의 사용량 창과 바닥 사용 한도 창은 글 항목 대신 제목 옆 ↻ 그림 단추(받는 동안 돌아요, 이름은 말풍선)
  assert.doesNotMatch(koSrc('components/AiChat.jsx'), />사용량 새로고침<\/MenuItem>/);
  assert.match(koSrc('components/AgentLimits.jsx'), /<RefreshButton busy=\{busy\} onClick=\{onRefresh\} \/>/, '사용량 창 제목 옆 ↻');
  const mcp = koSrc('components/McpList.jsx');
  assert.match(mcp, /<BusyButton className="link-btn"[^\n]*>다시 연결<\/BusyButton>/, '다시 연결은 하는 일을 글자로만(D-23)');
  assert.doesNotMatch(mcp, /RetryButton|Icon\.Refresh/, '그림과 글자를 함께 쓰지 않음');
  assert.match(mcp, /working && !lost \? <LoadingText/, '끊긴 줄은 누르는 동안 까닭 글이 그대로이고 단추만 돎');
  assert.match(koSrc('components/FlowBrief.jsx'), /자료 다시 확인<\/RetryButton>/);
  // 입력칸 칩 칸의 플랫폼 머리 ↻(연결한 플랫폼 상태 다시 읽기. 이 창에서만 그림으로, 2026-12-23 소유자 확정 6번)
  assert.match(koSrc('components/AiOptionsPanel.jsx'), /\{platforms\.recheck && <HeadRefresh busy=\{platforms\.checking\} label="[^"]+" onClick=\{platforms\.recheck\} \/>\}/);
});
