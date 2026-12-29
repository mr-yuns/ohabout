// 글을 왼쪽으로 밀어 답장하기(lib/swipeReply.js): 밀기로 볼지, 얼마나 움직일지, 놓으면 답장인지, 트랙패드 쓸기, 줄에 붙인 처리의 시작·취소·정리
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SWIPE, attachSwipeReply, swipeArmed, swipeIntent, swipeOffset, swipeProgress, swipeRelease, wheelStep } from '../src/lib/swipeReply.js';

test('swipeIntent: 왼쪽으로 가로가 뚜렷할 때만 밀기, 세로·오른쪽은 밀기가 아님', () => {
  assert.equal(swipeIntent(0, 0), 'wait');
  assert.equal(swipeIntent(-10, 3), 'wait', '움직임이 slop 안이면 아직 모름');
  assert.equal(swipeIntent(-11, 2), 'swipe');
  assert.equal(swipeIntent(-30, 19), 'swipe', '가로가 세로의 1.5배를 넘음');
  assert.equal(swipeIntent(-30, 20), 'none', '딱 1.5배는 밀기가 아니고 세로가 slop 을 넘었으니 스크롤');
  assert.equal(swipeIntent(-11, 8), 'wait', '왼쪽으로 넘었지만 가로가 뚜렷하지 않고 세로도 slop 안');
  assert.equal(swipeIntent(2, 14), 'none', '세로 스크롤');
  assert.equal(swipeIntent(-4, -12), 'none', '위로 스크롤');
  assert.equal(swipeIntent(11, 0), 'none', '오른쪽 끌기(뒤로 가기·글자 고르기)는 하지 않음');
  assert.equal(swipeIntent(40, 1), 'none');
});

test('swipeOffset: knee 까지는 그대로 따라가고 그 뒤는 무거워지며 max 를 넘지 않음', () => {
  assert.equal(swipeOffset(0), 0);
  assert.equal(swipeOffset(-20), 0, '오른쪽으로 당긴 값은 0');
  assert.equal(swipeOffset(Number.NaN), 0);
  assert.equal(swipeOffset(25), 25);
  assert.equal(swipeOffset(SWIPE.knee), SWIPE.knee);
  const a = swipeOffset(60);
  const b = swipeOffset(80);
  const c = swipeOffset(400);
  assert.ok(a > SWIPE.knee && a < 60, '넘친 만큼 덜 움직임');
  assert.ok(b > a && c > b, '계속 끌면 조금씩 더 감');
  assert.ok(b - a < 20, '같은 20px 이라도 덜 움직임');
  assert.ok(c < SWIPE.max && swipeOffset(1e6) <= SWIPE.max, '아무리 끌어도 max 를 넘지 않음');
});

test('swipeArmed·swipeRelease·swipeProgress: 56px 밀린 채 놓으면 답장, 덜 밀면 취소', () => {
  assert.equal(SWIPE.threshold, 56);
  assert.equal(swipeArmed(55.9), false);
  assert.equal(swipeArmed(56), true);
  assert.equal(swipeRelease(swipeOffset(80)), 'reply', '80px 끌면 답장');
  assert.equal(swipeRelease(swipeOffset(30)), 'cancel', '30px 은 취소');
  assert.equal(swipeRelease(swipeOffset(60)), 'cancel', '60px 끈 자리는 고무줄 때문에 아직 56px 이 안 됨');
  assert.equal(swipeRelease(swipeOffset(70)), 'reply');
  assert.equal(swipeProgress(0), 0);
  assert.equal(swipeProgress(28), 0.5);
  assert.equal(swipeProgress(70), 1);
});

test('wheelStep: deltaX + 쪽(손가락을 왼쪽으로)을 모아 밀기로, 처음 세로가 뚜렷하면 끝날 때까지 밀기가 아님', () => {
  let s = null;
  s = wheelStep(s, 4, 0);
  assert.equal(s.mode, 'wait');
  s = wheelStep(s, 4, 1);
  assert.equal(s.mode, 'wait');
  s = wheelStep(s, 5, 0);
  assert.equal(s.mode, 'swipe');
  assert.equal(s.pull, 13);
  s = wheelStep(s, 60, 3);
  assert.equal(s.pull, 73);
  assert.equal(swipeRelease(swipeOffset(s.pull)), 'reply');
  s = wheelStep(s, -100, 0);
  assert.equal(s.pull, 0, '되돌리면 0 아래로는 가지 않음');
  assert.equal(s.mode, 'swipe');

  let v = wheelStep(null, 1, 6);
  v = wheelStep(v, 1, 6);
  assert.equal(v.mode, 'none', '세로 스크롤');
  v = wheelStep(v, 80, 0);
  assert.equal(v.mode, 'none', '스크롤 중에 가로가 섞여도 밀기가 아님');
  assert.equal(v.pull, 0);

  let r = wheelStep(null, -6, 0);
  r = wheelStep(r, -6, 0);
  assert.equal(r.mode, 'none', '손가락을 오른쪽으로 쓸면 밀기가 아님');
});

// ---------- 줄 요소에 붙인 처리(작은 가짜 DOM)

function fakeEnv() {
  const listeners = new Map();
  const on = (target) => {
    const map = new Map();
    listeners.set(target, map);
    target.addEventListener = (type, fn) => { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); };
    target.removeEventListener = (type, fn) => map.get(type)?.delete(fn);
    target.count = () => [...map.values()].reduce((n, set) => n + set.size, 0);
    target.has = (type) => map.get(type)?.size || 0;
    target.fire = (type, ev) => { for (const fn of [...(map.get(type) || [])]) fn(ev); };
    return target;
  };
  const veils = [];
  let ranges = 1;
  globalThis.window = on({ getSelection: () => ({ removeAllRanges: () => { ranges = 0; } }) });
  // html·body 에는 class 를 붙이지 않아요(붙이면 화면 전체를 다시 계산): documentElement 가 없어 건드리면 시험이 실패해요
  globalThis.document = on({ createElement: () => { const el = { remove: () => veils.splice(veils.indexOf(el), 1) }; return el; }, body: { appendChild: (el) => veils.push(el) } });
  globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.getComputedStyle = () => ({ overflowX: 'visible' });
  const text = { nodeType: 1, closest: () => null, matches: () => false, scrollWidth: 0, clientWidth: 0, parentElement: null };
  const style = new Map();
  const row = on({
    nodeType: 1, dataset: {}, scrollWidth: 0, clientWidth: 0, parentElement: null,
    style: { setProperty: (k, v) => style.set(k, v), removeProperty: (k) => style.delete(k) },
    contains: (n) => n === row || n === text || !!n?.inRow,
    captured: null,
    setPointerCapture(id) { this.captured = id; },
    hasPointerCapture(id) { return this.captured === id; },
    releasePointerCapture() { this.captured = null; },
  });
  text.parentElement = row;
  const pointer = (type, x, y, extra = {}) => ({ type, pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse', clientX: x, clientY: y, target: text, ...extra });
  const drag = (path, end = 'pointerup', extra) => {
    row.fire('pointerdown', pointer('pointerdown', 200, 100, extra));
    for (const [x, y] of path) window.fire('pointermove', pointer('pointermove', x, y, extra));
    if (end) window.fire(end, pointer(end, path.at(-1)[0], path.at(-1)[1], extra));
  };
  return { row, text, style, veils, drag, ranges: () => ranges };
}

test('attachSwipeReply: 80px 왼쪽으로 끌면 답장 한 번, 지나는 길에 강조 한 번, 끝나면 듣던 것을 모두 풂', () => {
  const env = fakeEnv();
  let replied = 0;
  let armed = 0;
  const h = attachSwipeReply(env.row, () => ({ onReply: () => { replied += 1; }, onArm: () => { armed += 1; } }));
  const base = env.row.count();
  env.drag([[195, 101], [180, 102], [150, 103], [120, 103], [125, 103]]);
  assert.equal(replied, 1);
  assert.equal(armed, 1, '강조 지점을 넘을 때 한 번만');
  assert.equal(env.row.dataset.swipe, 'back', '놓으면 제자리로 돌아가는 중');
  assert.equal(env.style.get('--swipe-x'), '0px');
  assert.equal(window.count(), 1, '창에는 민 뒤 따라오는 click 막기만 잠깐 남음(움직임·놓기·취소는 뗌)');
  assert.equal(env.row.count(), base, '줄에는 누르기·휠만 남음');
  assert.equal(env.row.dataset.swipeGrab, undefined, '글자 고르기 막기를 풂');
  assert.deepEqual(env.veils, [], '투명한 막을 걷음');
  assert.equal(env.ranges(), 0, '밀기를 시작하면 고르던 글자를 지움');
  h.detach();
  assert.equal(env.row.count(), 0);
  assert.equal(window.count(), 0, '떼면 click 막기도 풂');
  assert.equal(env.row.dataset.swipe, undefined);
});

test('attachSwipeReply: 마우스로 미는 동안 글자 고르기 막기·잡은 손은 미는 줄의 표시와 투명한 막 하나로, 손가락이면 둘 다 없음', () => {
  const env = fakeEnv();
  const h = attachSwipeReply(env.row, () => ({ onReply: () => {} }));
  env.drag([[196, 100]], null);
  assert.equal(env.row.dataset.swipeGrab, undefined, '아직 밀기로 정하지 않음');
  assert.equal(env.veils.length, 0);
  window.fire('pointermove', { pointerId: 1, clientX: 150, clientY: 100 });
  window.fire('pointermove', { pointerId: 1, clientX: 130, clientY: 100 });
  assert.equal(env.row.dataset.swipeGrab, '');
  assert.deepEqual(env.veils.map((v) => v.className), ['drag-veil grab'], '막은 하나만');
  h.cancel();
  assert.equal(env.row.dataset.swipeGrab, undefined);
  assert.deepEqual(env.veils, []);
  env.drag([[150, 100], [130, 100]], null, { pointerType: 'touch' });
  assert.equal(env.row.dataset.swipe, 'armed');
  assert.equal(env.row.dataset.swipeGrab, undefined);
  assert.deepEqual(env.veils, []);
  h.detach();
});

test('밀어서 답장 CSS: Mac·폰 모두 미는 줄만 고르고, 막에 잡은 손 커서', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  for (const css of [read('../src/styles.css'), read('../../mobile/src/ui/conversations.css')]) {
    assert.match(css, /\.msg\[data-swipe-grab\], \.msg\[data-swipe-grab\] \* \{ -webkit-user-select: none !important; user-select: none !important;/);
    assert.match(css, /\.drag-veil \{ position: fixed; inset: 0;/);
    assert.doesNotMatch(css, /swipe-reply-dragging/);
  }
  assert.match(read('../src/styles.css'), /\.drag-veil\.grab \{ cursor: grabbing; \}/);
});

test('attachSwipeReply: 세로·오른쪽 끌기는 손대지 않고, 30px 만 민 것은 답장하지 않음', () => {
  const env = fakeEnv();
  let replied = 0;
  attachSwipeReply(env.row, () => ({ onReply: () => { replied += 1; } }));
  env.drag([[199, 115], [140, 160]]);
  assert.equal(replied, 0, '세로로 시작하면 밀기가 아님(뒤에 가로로 가도)');
  env.drag([[215, 100], [100, 100]]);
  assert.equal(replied, 0, '오른쪽으로 시작하면 밀기가 아님(글자 고르기 그대로)');
  assert.equal(env.row.dataset.swipe, undefined, '모양을 바꾸지 않음');
  assert.equal(env.ranges(), 1, '고른 글자를 지우지 않음');
  assert.equal(window.count(), 0, 'click 도 막지 않음');
  env.drag([[185, 100], [170, 101]]);
  assert.equal(replied, 0, '30px 은 취소');
  assert.equal(env.row.dataset.swipe, 'back', '취소해도 제자리로 돌아감');
  for (const type of ['pointermove', 'pointerup', 'pointercancel']) assert.equal(window.has(type), 0, type);
});

test('attachSwipeReply: 끄는 중 취소(길게 누름·pointercancel)는 답장하지 않음, 밀 수 없는 글·단추 위는 시작하지 않음', () => {
  const env = fakeEnv();
  let replied = 0;
  let enabled = true;
  const h = attachSwipeReply(env.row, () => (enabled ? { onReply: () => { replied += 1; } } : null));
  env.drag([[150, 100], [110, 100]], null);
  h.cancel();
  assert.equal(env.row.dataset.swipe, 'back');
  window.fire('pointerup', { pointerId: 1, clientX: 110, clientY: 100 });
  assert.equal(replied, 0, '길게 눌러 메뉴가 열리면 밀기를 취소');
  assert.equal(window.count(), 0);

  env.drag([[150, 100], [110, 100]], 'pointercancel');
  assert.equal(replied, 0, '스크롤이 가져가면(pointercancel) 취소');

  env.drag([[150, 100], [110, 100]], null);
  env.row.fire('lostpointercapture', { pointerId: 1, target: env.text });
  assert.equal(env.row.dataset.swipe, 'armed', '터치에서 누른 글자 요소가 포인터를 줄에 넘겨줄 때 올라오는 lostpointercapture 는 취소가 아님');
  window.fire('pointermove', { pointerId: 1, clientX: 100, clientY: 100 });
  window.fire('pointerup', { pointerId: 1, clientX: 100, clientY: 100 });
  assert.equal(replied, 1, '그대로 밀어 놓으면 답장');

  env.drag([[150, 100], [110, 100]], null);
  env.row.fire('lostpointercapture', { pointerId: 1, target: env.row });
  assert.equal(env.row.dataset.swipe, 'back', '줄이 쥔 포인터를 놓치면 취소');
  assert.equal(replied, 1);

  env.drag([[150, 100], [110, 100]], null);
  window.fire('blur', {});
  assert.equal(replied, 1, '끄는 중 창이 포커스를 잃으면 취소(답장 수 그대로)');
  for (const type of ['pointermove', 'pointerup', 'pointercancel', 'blur']) assert.equal(window.has(type), 0, type);
  assert.equal(env.veils.length, 0);

  enabled = false;
  env.drag([[150, 100], [110, 100]]);
  assert.equal(replied, 1, '답장할 수 없는 글(답장 수 그대로)');
  enabled = true;
  env.text.closest = (sel) => (sel.includes('button') ? { inRow: true, matches: () => false } : null);
  env.drag([[150, 100], [110, 100]]);
  assert.equal(replied, 1, '단추·링크 위에서는 시작하지 않음');
  env.text.closest = (sel) => (sel.includes('button') ? { inRow: true, matches: (s) => s.includes('.quote') } : null);
  env.drag([[150, 100], [110, 100]]);
  assert.equal(replied, 2, '말풍선 안 답장 머리는 말풍선의 일부');
});

test('폰 손가락용 기준(SWIPE_TOUCH): 조금 비스듬해도·덜 밀어도·짧게 튕겨도 답장, Mac 기준은 그대로', async () => {
  const { SWIPE, SWIPE_TOUCH, swipeIntent, swipeOffset, swipeRelease, swipeVelocity } = await import('../src/lib/swipeReply.js');
  // Mac 기준은 바뀌지 않음
  assert.equal(SWIPE.threshold, 56);
  assert.equal(SWIPE.ratio, 1.5);
  assert.equal(SWIPE.flick, 0);
  // 비스듬한 손가락: 가로 20·세로 16 은 Mac 에서는 밀기가 아니지만 폰에서는 밀기
  assert.equal(swipeIntent(-20, 16, SWIPE), 'none');
  assert.equal(swipeIntent(-20, 16, SWIPE_TOUCH), 'swipe');
  assert.equal(swipeIntent(-5, 1, SWIPE_TOUCH), 'wait');
  assert.equal(swipeIntent(20, 2, SWIPE_TOUCH), 'none'); // 오른쪽은 여전히 무시
  assert.equal(swipeIntent(-10, 14, SWIPE_TOUCH), 'none'); // 세로가 더 크면 스크롤
  // 손가락을 56px 까지 그대로 따라가고, 48px 밀면 답장. 무거워지기 시작하는 자리에서도 따라가는 빠르기가 끊기지 않음(soft = max − knee)
  assert.equal(swipeOffset(56, SWIPE_TOUCH), 56);
  assert.equal(SWIPE_TOUCH.soft, SWIPE_TOUCH.max - SWIPE_TOUCH.knee);
  assert.ok(Math.abs(swipeOffset(57, SWIPE_TOUCH) - 57) < 0.01);
  assert.equal(SWIPE_TOUCH.fromSlop, true);
  assert.equal(SWIPE.fromSlop, false);
  assert.ok(swipeOffset(400, SWIPE_TOUCH) < SWIPE_TOUCH.max);
  assert.equal(swipeRelease(48, SWIPE_TOUCH), 'reply');
  assert.equal(swipeRelease(40, SWIPE_TOUCH), 'cancel');
  // 튕기기: 30px 만 밀었어도 왼쪽으로 빠르면 답장, 느리거나 너무 짧으면 취소. Mac 기준에서는 튕기기 없음
  assert.equal(swipeRelease(30, SWIPE_TOUCH, -0.8), 'reply');
  assert.equal(swipeRelease(30, SWIPE_TOUCH, -0.2), 'cancel');
  assert.equal(swipeRelease(15, SWIPE_TOUCH, -2), 'cancel');
  assert.equal(swipeRelease(30, SWIPE, -2), 'cancel');
  // 빠르기: 마지막 80ms 안의 표본만
  assert.equal(swipeVelocity([{ t: 0, x: 300 }, { t: 100, x: 290 }, { t: 140, x: 250 }, { t: 160, x: 230 }]), -1);
  assert.equal(swipeVelocity([{ t: 0, x: 10 }]), 0);
  assert.equal(swipeVelocity([]), 0);
});

test('폰은 손가락용 기준으로 밀기를 붙임', () => {
  const src = readFileSync(new URL('../../mobile/src/ui/Message.jsx', import.meta.url), 'utf8');
  assert.match(src, /useSwipeReply\(swipe, SWIPE_TOUCH\)/);
  const mac = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.match(mac, /useSwipeReply\(swipe\);/);
});
