// 대화 목록이 한 프레임에 튀지 않게(2026-12-23 QA): 새 글이 오거나(MO-13) 글 아래에 반응 줄이 붙고 없어질 때 움직인 줄만 움직인 만큼 미끄러짐.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const TOKENS = { '--dur': '220ms', '--ease-out': 'ease-out' };
let still = false;
let anchors = true; // 브라우저가 스크롤 자리를 스스로 맞추는지(Chromium 은 예, iOS 26 까지 아니요)
const heard = {};
const fire = (type, n) => heard[type]?.({ touches: { length: n } });
const watching = [];
Object.assign(globalThis, {
  CSS: { supports: () => anchors },
  addEventListener: (type, fn) => { heard[type] = fn; },
  document: { hidden: false, documentElement: { root: true } },
  matchMedia: () => ({ matches: still }),
  getComputedStyle: (e) => (e.root ? { getPropertyValue: (k) => TOKENS[k] } : { marginTop: '0px', transform: e.y ? `matrix(1, 0, 0, 1, 0, ${e.y})` : 'none', opacity: '1' }),
  DOMMatrixReadOnly: class { constructor(s) { this.m42 = Number(s.match(/-?[\d.]+/g).at(-1)); this.m41 = 0; this.m11 = 1; } },
  ResizeObserver: class { constructor(fn) { this.fn = fn; } observe() { watching.push(this); } disconnect() { this.off = true; } },
});
const { slideUp, slidesOf } = await import('../src/lib/glide.js');
const { RowShift, STILL_MS, look, settle, shifts } = await import('../src/lib/rowShift.js');
const paint = () => { for (const w of watching.splice(0)) if (!w.off) w.fn(); };

/** 줄 높이를 받아 맨 아래를 보는 대화를 흉내 내요. inner: Mac 처럼 안쪽 칸이 있음 */
function thread(heights, { inner = true, view = 300 } = {}) {
  const list = { style: {}, children: [] };
  const box = { clientHeight: view, scrollTop: 0, querySelector: () => (inner ? list : null), getBoundingClientRect: () => ({ top: 0, bottom: view }), get scrollHeight() { return end() + view; }, get firstElementChild() { return list.children[0]; }, isConnected: true };
  if (!inner) { box.children = list.children; box.style = list.style; }
  const topOf = (row) => list.children.slice(0, list.children.indexOf(row)).reduce((n, r) => n + r.offsetHeight, margin()) - box.scrollTop;
  const margin = () => parseFloat(list.children[0]?.style.marginTop) || 0;
  for (const h of heights) {
    const row = {
      offsetHeight: h, y: 0, style: { marginTop: '' }, moves: [], isConnected: true, parentNode: inner ? list : box, parts: [],
      closest: () => box, contains: (e) => row.parts.includes(e),
      getBoundingClientRect: () => ({ top: topOf(row), bottom: topOf(row) + row.offsetHeight }),
      animate(frames, opts) { const m = { from: frames[0].transform, to: frames[1].transform, ms: opts.duration, cancel() {} }; row.moves.push(m); return m; },
    };
    list.children.push(row);
  }
  const end = () => list.children.reduce((n, r) => n + r.offsetHeight, margin()) - view;
  box.scrollTop = end();
  return { box, list, rows: list.children, end, from: () => list.children.map((r) => r.moves.at(-1)?.from ?? null) };
}
const y = (n) => `translate(0px, ${n}px)`;

test('새 글(Mac): 밀려 올라간 만큼 아래에서 미끄러지고, 그동안 스크롤 길이가 늘지 않게 안쪽 칸을 자르고, 끝나면 풂', () => {
  const v = thread([100, 100, 100, 100]);
  slideUp(v.box, 60);
  assert.deepEqual(v.from(), [y(60), y(60), y(60), y(60)]); // 첫 줄은 바로 위에 있어 들어오는 줄
  assert.equal(v.list.style.overflow, 'clip');
  // 옮기는 도중 한 번 더 오면 보이던 자리에서 이어 가고, 앞 움직임이 끝나도 아직 자른 채
  const first = v.rows[0].moves[0];
  v.rows.forEach((r) => { r.y = 25; });
  slideUp(v.box, 40);
  assert.equal(v.from()[3], y(65));
  first.onfinish();
  assert.equal(v.list.style.overflow, 'clip');
  v.rows[0].moves[1].onfinish();
  assert.equal(v.list.style.overflow, '');
});

test('새 글: 밀리지 않았거나, 한 화면 넘게 밀렸거나, 움직임 줄이기면 그대로', () => {
  for (const [n, reduce] of [[0, false], [-20, false], [300, false], [60, true]]) {
    const v = thread([100, 100, 100, 100]);
    still = reduce;
    slideUp(v.box, n);
    assert.deepEqual(v.from(), [null, null, null, null], `${n} ${reduce}`);
  }
  still = false;
});

test('줄마다 밀린 양: 바뀐 줄까지는 스크롤만큼, 그 아래는 늘어난 만큼 뺌', () => {
  const [a, b, c] = [{}, {}, {}];
  assert.deepEqual([...shifts([a, b, c], 34, new Map([[b, 34]])).values()], [34, 34, 0]);
  assert.deepEqual([...shifts([a, b, c], 0, new Map([[a, 34]])).values()], [0, -34, -34]);
  assert.deepEqual([...shifts([a, b, c], -34, new Map([[c, -34]])).values()], [-34, -34, -34]);
});

test('맨 아래를 보다 마지막 글에 반응이 붙음: 위 글이 밀려 올라간 만큼 미끄러지고, 반응은 제자리에서 나타남', () => {
  const v = thread([100, 100, 100, 100]);
  const last = v.rows[3];
  const chips = { moves: [], animate(f, o) { const m = { from: f[0].transform, ms: o.duration, cancel() {} }; this.moves.push(m); return m; }, nextElementSibling: null };
  const was = look(last);
  last.offsetHeight = 134; last.parts.push(chips); v.box.scrollTop = v.end();
  settle(was, chips);
  assert.deepEqual(v.from(), [null, null, null, null], '대화가 맨 아래로 맞춘 뒤에 봐요');
  paint();
  assert.deepEqual(v.from(), [null, y(34), y(34), y(34)]); // 첫 줄은 내내 화면 위
  assert.equal(chips.moves[0].from, y(-34));
  assert.equal(last.moves[0].ms, 220);
});

test('가운데 글에 반응이 붙음: 맨 아래를 보던 중이면 위쪽만, 올려 읽던 중이면 아래쪽만 옮김. 없어질 때도 같음', () => {
  const near = thread([100, 100, 100, 100]);
  let was = look(near.rows[2]);
  near.rows[2].offsetHeight = 134; near.box.scrollTop = near.end();
  settle(was); paint();
  assert.deepEqual(near.from(), [null, y(34), y(34), null]);

  const up = thread([100, 100, 100, 100, 100, 100], { view: 320 });
  up.box.scrollTop = 0;
  was = look(up.rows[1]);
  up.rows[1].offsetHeight = 134;
  settle(was); paint();
  assert.deepEqual(up.from().slice(0, 4), [null, null, y(-34), y(-34)]);

  const gone = thread([100, 100, 100, 134]);
  was = look(gone.rows[3]);
  gone.rows[3].offsetHeight = 100; gone.box.scrollTop = gone.end();
  settle(was); paint();
  assert.deepEqual(gone.from(), [y(-34), y(-34), y(-34), y(-34)]);
});

test('위로 올려 읽는 중 화면 위로 지나간 글이 바뀜: 그만큼 스크롤을 옮겨 보이는 글은 그대로(움직임 줄이기에서도)', () => {
  for (const reduce of [false, true]) {
    still = reduce;
    const v = thread([100, 100, 100, 100, 100, 100, 100, 100]);
    v.box.scrollTop = 250;
    const seen = () => v.rows.slice(3, 5).map((r) => r.getBoundingClientRect().top);
    const before = seen();
    let was = look(v.rows[1]);
    v.rows[1].offsetHeight = 136;
    settle(was); paint();
    assert.deepEqual([v.box.scrollTop, seen(), v.from().every((m) => !m)], [286, before, true]);
    was = look(v.rows[1]); // 반응이 없어질 때도
    v.rows[1].offsetHeight = 100;
    settle(was); paint();
    assert.deepEqual([v.box.scrollTop, seen()], [250, before]);
    // 브라우저가 스스로 맞추는 곳(Mac)에서는 또 옮기지 않음
    was = look(v.rows[0]);
    v.rows[0].offsetHeight = 136; v.box.scrollTop = 286;
    settle(was); paint();
    assert.deepEqual([v.box.scrollTop, seen()], [286, before]);
  }
  still = false;
  // 지나간 글과 보이는 글이 함께: 지나간 만큼만 옮기고, 보이는 글 아래는 미끄러짐
  const v = thread([100, 100, 100, 100, 100, 100, 100, 100]);
  v.box.scrollTop = 250;
  const was = look(v.rows[1]); look(v.rows[3]);
  v.rows[1].offsetHeight = 136; v.rows[3].offsetHeight = 134;
  settle(was); paint();
  assert.equal(v.box.scrollTop, 286);
  assert.deepEqual(v.from().slice(2, 6), [null, null, y(-34), y(-34)]);
  // 맨 아래를 보던 중이면 대화가 이미 끝까지 내려가 있음
  const near = thread([100, 100, 100, 100, 100, 100]);
  const low = look(near.rows[0]);
  near.rows[0].offsetHeight = 136; near.box.scrollTop = near.end();
  settle(low); paint();
  assert.deepEqual([near.box.scrollTop, near.from().every((m) => !m)], [near.end(), true]);
});

// iOS 는 스크롤 자리를 스스로 맞추지 않고, 손을 뗀 뒤 미끄러지는 동안 scrollTop 을 바꾸면 그 자리에서 뚝 멈춰요(시뮬레이터: 728px 갈 것이 220px 에서 끝남).
test('iPhone: 미끄러지는 동안 화면 위 글이 바뀌면 여백으로 먼저 맞추고, 멈추고 손을 뗀 뒤에 스크롤로 바꿈(보이는 글은 내내 제자리)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  anchors = false;
  try {
    const v = thread([100, 100, 100, 100, 100, 100, 100, 100], { inner: false });
    const seen = () => v.rows[4].getBoundingClientRect().top + v.box.scrollTop; // 스크롤을 뺀, 목록 안의 자리
    v.box.scrollTop = 250;
    const before = seen();
    const was = look(v.rows[1]);
    v.rows[1].offsetHeight = 136; v.box.scrollTop = 236; // 그사이에도 미끄러짐
    settle(was); paint();
    assert.deepEqual([v.box.scrollTop, seen(), v.from().every((m) => !m)], [236, before, true], '스크롤은 건드리지 않음');
    for (const at of [222, 210, 204]) { v.box.scrollTop = at; t.mock.timers.tick(STILL_MS); assert.deepEqual([v.box.scrollTop, seen()], [at, before]); }
    // 미끄러지는 동안 하나 더
    const more = look(v.rows[0]);
    v.rows[0].offsetHeight = 134;
    settle(more); paint();
    assert.equal(seen(), before);
    fire('touchstart', 1); // 손가락이 닿아 멈춤: 아직 끌고 있을 수 있음
    for (let i = 0; i < 4; i += 1) t.mock.timers.tick(STILL_MS);
    assert.equal(v.box.scrollTop, 204);
    fire('touchend', 0);
    for (let i = 0; i < 2; i += 1) t.mock.timers.tick(STILL_MS);
    assert.deepEqual([v.box.scrollTop, seen(), v.rows[0].style.marginTop], [274, before + 70, ''], '여백 70 이 스크롤 70 으로');
    // 멈춰 있을 때도 같은 길. 여백을 둔 줄이 사라졌으면 더 옮기지 않음
    const last = look(v.rows[1]);
    v.rows[1].offsetHeight = 100;
    settle(last); paint();
    assert.equal(v.rows[0].style.marginTop, '36px');
    v.rows[0].isConnected = false;
    for (let i = 0; i < 3; i += 1) t.mock.timers.tick(STILL_MS);
    assert.equal(v.box.scrollTop, 274);
    // 맨 위까지 미끄러지면 여백을 그만큼 돌려놓아 첫 줄이 잘리거나 비어 보이지 않음
    for (const [to, half] of [[136, 14], [64, 14]]) {
      const top = thread([100, 100, 100, 100, 100, 100], { inner: false });
      let heard = null;
      top.box.addEventListener = (type, fn) => { heard = fn; };
      top.box.removeEventListener = (type, fn) => { if (fn === heard) heard = null; };
      top.box.scrollTop = 150;
      const up = look(top.rows[0]);
      top.rows[0].offsetHeight = to;
      settle(up); paint();
      const by = to - 100;
      assert.equal(top.rows[0].style.marginTop, `${-by}px`);
      for (const at of [90, half]) { top.box.scrollTop = at; heard(); }
      assert.equal(top.rows[0].style.marginTop, `${-Math.sign(by) * half}px`);
      top.box.scrollTop = -20; heard(); // 끝에서 튕기는 중
      assert.deepEqual([Math.abs(parseFloat(top.rows[0].style.marginTop)), top.rows[0].getBoundingClientRect().top], [0, 20]);
      top.box.scrollTop = 0; heard();
      for (let i = 0; i < 3; i += 1) t.mock.timers.tick(STILL_MS);
      assert.deepEqual([top.box.scrollTop, top.rows[0].style.marginTop, heard], [0, '', null]);
    }
    // 맨 아래를 보던 중이면 대화가 이미 따라 내려갔으니 여백을 두지 않음
    const near = thread([100, 100, 100, 100, 100, 100], { inner: false });
    const low = look(near.rows[0]);
    near.rows[0].offsetHeight = 136; near.box.scrollTop = near.end();
    settle(low); paint();
    assert.equal(near.rows[0].style.marginTop, '');
  } finally { anchors = true; }
});

test('여러 글이 한꺼번에 바뀌면 한 번만 옮기고, 같은 때 새 글이 와서 이미 옮기고 있으면 겹치지 않음', () => {
  const v = thread([100, 100, 100, 100]);
  const a = look(v.rows[1]), b = look(v.rows[3]);
  assert.equal(a, b);
  v.rows[1].offsetHeight = 134; v.rows[3].offsetHeight = 134; v.box.scrollTop = v.end();
  settle(a); settle(b); paint();
  assert.deepEqual(v.from(), [null, y(68), y(34), y(34)]); // 첫 줄은 화면 위로 나감
  assert.equal(slidesOf(v.box), 1);

  const w = thread([100, 100, 100, 100]);
  const was = look(w.rows[3]);
  w.rows[3].offsetHeight = 134; w.box.scrollTop = w.end();
  settle(was); slideUp(w.box, 34); paint();
  assert.equal(slidesOf(w.box), 1);
});

test('감싼 줄: 보임이 바뀔 때만 재고(처음 그릴 때·대화를 나갈 때는 재지 않음), 움직임 줄이기면 옮기지 않음', () => {
  const v = thread([100, 100]);
  const part = new RowShift({ on: true, row: { current: v.rows[1] } });
  assert.equal(part.getSnapshotBeforeUpdate({ on: true }), null);
  const was = part.getSnapshotBeforeUpdate({ on: false });
  assert.equal(was.rows.get(v.rows[1]), 100);
  settle(was); paint();
  still = true;
  const quiet = part.getSnapshotBeforeUpdate({ on: false });
  v.rows[1].offsetHeight = 134;
  settle(quiet); paint();
  assert.deepEqual(v.from(), [null, null]);
  still = false;
  assert.equal(look(null), null);
});

test('대화·스레드(Mac)와 글 줄(Mac·폰)이 이 부품을 씀', () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  const room = read('app/src/components/Room.jsx');
  assert.match(room, /const from = el\.scrollTop;\n\s*el\.scrollTop = el\.scrollHeight;\n[^\n]*\n\s*slideUp\(el, el\.scrollTop - from\);/);
  assert.match(read('app/src/components/ThreadPanel.jsx'), /const follow = \(el\) => \{ const from = el\.scrollTop; el\.scrollTop = el\.scrollHeight; slideUp\(el, el\.scrollTop - from\); \};/);
  for (const p of ['app/src/components/Message.jsx', 'mobile/src/ui/Message.jsx']) {
    assert.match(read(p), /<RowShift on=\{!!m\.reactions\?\.length\} row=\{\w+\} find="\.reactions"><Reactions /, p);
    assert.match(read(p), /<RowShift on=\{[^}]+\} row=\{\w+\} find="\.thread-link">/, p);
  }
});
