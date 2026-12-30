// 화면 쌓기·시트를 되돌려도 지금 보이는 자리에서 이어 가는지(2026-12-22 QA MO-04~07). 요소를 흉내 내어 어디서 어디로 얹는지를 봐요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { el, html, mount, px, read, server } from './support/stage.mjs';

after(() => server.close());

// 움직임 줄이기: motion.js 가 읽을 때 붙드는 값이라 먼저 흉내 내요
const media = { matches: false, addEventListener() {} };
globalThis.window = { matchMedia: () => media };
await server.ssrLoadModule('/src/ui/motion.js');
delete globalThis.window;
const glideLib = await server.ssrLoadModule('/src/ui/glide.js');

test('glide: 가만히 있던 것은 정한 자리에서, 움직이던 것은 지금 보이는 자리에서 시작하고, 끝나면 떼고 한 번만 알림', async () => {
  const { glide, gliding, letGo } = glideLib;
  const a = el('a');
  const b = el('b');
  let done = 0;
  const run = glide([{ el: a, from: { x: '100%' }, to: { x: 0 } }, { el: null, to: { x: 0 } }, { el: b, from: { opacity: 0 }, to: { opacity: 1 }, ms: 50 }], { ms: 300, ease: 'linear', done: () => { done += 1; } });
  assert.deepEqual([px(a.move.from), px(a.move.to), a.move.ms, a.move.ease], ['translate(100%, 0px)', 'translate(0px, 0px)', 300, 'linear']);
  assert.deepEqual([b.move.from, b.move.to, b.move.ms], [{ opacity: 0 }, { opacity: 1 }, 50]);
  run.stop();
  assert.ok(gliding(a) && !a.move.cancelled, '멈춰도 보이는 모습은 이어짐');
  a.at = 140;
  const first = a.move;
  glide([{ el: a, from: { x: 0 }, to: { x: '100%' } }], { ms: 200, done: () => { done += 1; } });
  assert.equal(px(a.move.from), 'translate(140px, 0px)', '정한 처음 자리가 아니라 보이는 자리');
  assert.ok(first.cancelled);
  a.move.onfinish(); a.move.onfinish?.();
  assert.equal(done, 1, '되돌린 움직임의 끝은 알리지 않음');
  assert.ok(!gliding(a) && a.move.cancelled);
  glide([{ el: a, to: { x: '100%' }, hold: true }], { ms: 1 });
  a.move.onfinish();
  assert.ok(gliding(a) && !a.move.cancelled, 'hold: 지워질 때까지 끝 모습');
  letGo(a, null, undefined);
  assert.ok(!gliding(a));
  // 끝 신호가 오지 않아도(숨은 화면) 여유를 더한 시각에 끝남
  await new Promise((ok) => { glide([{ el: b, to: { x: 0 } }], { ms: 1, done: ok }); });
});

test('화면 쌓기: 들어오고 빠질 때 아래 화면·덮개가 함께, 도중에 되돌리거나 손가락으로 잡아도 보이는 자리에서 이어짐', async (t) => {
  const { default: Nav } = await server.ssrLoadModule('/src/ui/Nav.jsx');
  const home = el('home', { dim: el('home-dim') });
  const room = el('room', { dim: el('room-dim') });
  const at = { top: home, under: null, leave: null };
  const nav = { contains: () => true, querySelector: (s) => at[s.split('.').at(-1)] ?? null };
  const H = { key: 'home' };
  const R = { key: 'room' };
  let stack = [H];
  let tree = null;
  let backs = 0;
  const draw = await mount(t, () => { tree = Nav({ stack, render: () => null, onBack: () => { backs += 1; } }); tree.props.ref.current = nav; return null; });
  const go = async (next, layers) => { stack = next; Object.assign(at, { top: null, under: null, leave: null }, layers); await draw(); };
  const finger = (type, x, timeStamp = 0) => tree.props[type]({ target: room, timeStamp, touches: type === 'onTouchEnd' ? [] : [{ clientX: x, clientY: 300 }] });

  await go([H, R], { top: room, under: home });
  assert.deepEqual([px(room.move.from), px(room.move.to), room.move.ms], ['translate(100%, 0px)', 'translate(0px, 0px)', 340]);
  assert.deepEqual([px(home.move.from), px(home.move.to), home.move.ms], ['translate(0px, 0px)', 'translate(-28%, 0px)', 340]);
  assert.deepEqual([home.dim.move.from, home.dim.move.to], [{ opacity: 0 }, { opacity: 1 }], '덮개도 서서히(MO-07)');

  // 들어오는 중(120px 남음)에 손가락으로 잡기(MO-04)
  Object.assign(room, { at: 120 }); home.at = -33; home.dim.op = 0.7;
  finger('onTouchStart', 5);
  finger('onTouchMove', 13, 10);
  assert.equal(room.style.transform, 'translateX(120px)', '잡은 순간 그대로');
  assert.ok(room.move.cancelled && home.move.cancelled, '들어오던 움직임은 뗌');
  finger('onTouchMove', 63, 60);
  assert.equal(room.style.transform, 'translateX(170px)', '손가락이 간 만큼');
  room.at = 170;
  finger('onTouchEnd');
  assert.deepEqual([px(room.move.from), px(room.move.to)], ['translate(170px, 0px)', 'translate(100%, 0px)'], '빠르게 쓸었으니 놓은 자리에서 밖으로');
  // 다 나가기 전에 다시 잡으면 뒤로 가지 않고 그 자리에서(MO-04)
  room.at = 260;
  finger('onTouchStart', 5);
  finger('onTouchMove', 15, 100);
  assert.equal(room.style.transform, 'translateX(260px)');
  finger('onTouchMove', -100, 400);
  assert.equal(room.style.transform, 'translateX(250px)', '왼쪽으로는 처음 짚은 자리까지');
  room.at = 250;
  finger('onTouchEnd');
  assert.deepEqual([px(room.move.from), px(room.move.to)], ['translate(250px, 0px)', 'translate(0px, 0px)']);
  await act(async () => room.move.onfinish());
  assert.deepEqual([backs, room.style.transform, home.style.transform], [0, '', ''], '끝나면 인라인 자리를 비움');

  // 뒤로 단추: 들어오던 중이 아니면 제자리에서, 아래 화면은 물러난 자리에서
  room.at = 0;
  await go([H], { top: home, leave: room });
  assert.deepEqual([px(room.move.from), px(room.move.to), room.move.ms], ['translate(0px, 0px)', 'translate(100%, 0px)', 260]);
  assert.deepEqual([px(home.move.from), px(home.move.to)], ['translate(-28%, 0px)', 'translate(0px, 0px)']);
  assert.deepEqual([home.dim.move.from, home.dim.move.to], [{ opacity: 1 }, { opacity: 0 }]);
  // 빠지는 중에 같은 방을 다시 열기
  room.at = 200;
  await go([H, R], { top: room, under: home });
  assert.equal(px(room.move.from), 'translate(200px, 0px)');
  // 들어오는 중(150px 남음)에 뒤로 단추: 보이는 자리에서, 남은 만큼만
  room.at = 150; home.at = -60;
  await go([H], { top: home, leave: room });
  assert.deepEqual([px(room.move.from), px(home.move.from)], ['translate(150px, 0px)', 'translate(-60px, 0px)']);
  assert.ok(room.move.ms < 260 && room.move.ms >= 130, String(room.move.ms));
  await act(async () => room.move.onfinish());
  assert.ok(!room.move.cancelled, '빠진 화면은 지워질 때까지 바깥에');
  assert.ok(home.move.cancelled);
});

test('화면 쌓기: 뒤로 끄는 중이나 놓은 뒤 나가는 중에 새 화면이 쌓여도, 돌아온 화면은 제자리', async (t) => {
  const { default: Nav } = await server.ssrLoadModule('/src/ui/Nav.jsx');
  const [home, room, thread] = ['home', 'room', 'thread'].map((name) => el(name, { dim: el(`${name}-dim`) }));
  const at = { top: room, under: home, leave: null };
  const nav = { contains: () => true, querySelector: (s) => at[s.split('.').at(-1)] ?? null };
  const [H, R, T] = [{ key: 'home' }, { key: 'room' }, { key: 'thread' }];
  let stack = [H, R];
  let tree = null;
  const draw = await mount(t, () => { tree = Nav({ stack, render: () => null, onBack() {} }); tree.props.ref.current = nav; return null; });
  const go = async (next, layers) => { stack = next; Object.assign(at, { top: null, under: null, leave: null }, layers); await draw(); };
  const finger = (type, x, timeStamp = 0) => tree.props[type]({ target: room, timeStamp, touches: type === 'onTouchEnd' ? [] : [{ clientX: x, clientY: 300 }] });
  for (const release of [false, true]) {
    finger('onTouchStart', 5);
    finger('onTouchMove', 15, 10);
    finger('onTouchMove', 205, 60);
    assert.equal(room.style.transform, 'translateX(190px)');
    room.at = 190;
    if (release) finger('onTouchEnd');
    await go([H, R, T], { top: thread, under: room });
    if (!release) { finger('onTouchMove', 215, 80); finger('onTouchEnd'); }
    assert.deepEqual([room.style.transform, home.style.transform], ['', ''], release ? '놓은 뒤' : '끄는 중');
    assert.deepEqual([px(room.move.from), px(room.move.to)], ['translate(190px, 0px)', 'translate(-28%, 0px)'], '보이던 자리에서 물러남');
    if (release) assert.ok(home.move.cancelled && home.dim.move.cancelled, '더 아래로 묻힌 화면은 움직임을 떼어 물러난 자리로');
    room.at = 0;
    await go([H, R], { top: room, under: home, leave: thread });
    await act(async () => thread.move.onfinish());
    await go(stack, { top: room, under: home });
  }
});

test('화면 쌓기: 빠르게 끌던 중이라도 시스템이 손가락을 가져가면(touchcancel) 뒤로 가지 않고 제자리로', async (t) => {
  const { default: Nav } = await server.ssrLoadModule('/src/ui/Nav.jsx');
  const [home, room] = ['home', 'room'].map((name) => el(name, { dim: el(`${name}-dim`) }));
  const nav = { contains: () => true, querySelector: (s) => ({ top: room, under: home })[s.split('.').at(-1)] ?? null };
  const stack = [{ key: 'home' }, { key: 'room' }];
  let tree = null;
  let backs = 0;
  await mount(t, () => { tree = Nav({ stack, render: () => null, onBack() { backs += 1; } }); tree.props.ref.current = nav; return null; });
  const finger = (prop, x, timeStamp = 0, type = '') => tree.props[prop]({ type, target: room, timeStamp, touches: x === null ? [] : [{ clientX: x, clientY: 300 }] });
  finger('onTouchStart', 5);
  finger('onTouchMove', 15, 10);
  finger('onTouchMove', 305, 60);
  room.at = 290;
  finger('onTouchCancel', null, 61, 'touchcancel');
  assert.deepEqual([px(room.move.from), px(room.move.to)], ['translate(290px, 0px)', 'translate(0px, 0px)']);
  await act(async () => room.move.onfinish());
  assert.deepEqual([backs, room.style.transform], [0, '']);
});

test('시트: 올라오는 중 닫기·내려가는 중 다시 열기·끌다 놓기가 모두 보이는 자리에서(MO-05·06)', async (t) => {
  const { Sheet, sheetLeaveMs } = await server.ssrLoadModule('/src/ui/parts.jsx');
  assert.deepEqual([sheetLeaveMs(300, 0.1, 190), sheetLeaveMs(300, 3, 190), sheetLeaveMs(300, 2, 190), sheetLeaveMs(300, 9, 190)], [190, 100, 150, 100]);
  const panel = el('panel', { offsetHeight: 400 });
  const back = el('back');
  const scrim = el('scrim');
  let open = true;
  let closed = 0;
  let tree = null;
  const draw = await mount(t, () => {
    tree = Sheet({ open, title: 'x', onClose: () => { closed += 1; }, children: null });
    if (tree) {
      const box = tree.children;
      const [bg, sheet] = box.props.children;
      box.props.ref.current = back; bg.props.ref.current = scrim; sheet.props.ref.current = panel;
    }
    return null;
  });
  // 첫 그림에서 흉내 낸 요소가 이미 꽂혀 있어 올라오기가 얹힘
  assert.deepEqual([px(panel.move.from), px(panel.move.to), panel.move.ms], ['translate(0px, 100%)', 'translate(0px, 0px)', 320]);
  assert.deepEqual([scrim.move.from, scrim.move.to, scrim.move.ms], [{ opacity: 0 }, { opacity: 1 }, 220]);
  assert.equal(back.moves.length, 0, '판은 처음부터 불투명: 뒤의 글이 비치지 않고 배경만 어두워짐');
  const touch = (type, y, timeStamp = 0) => panel.on[type]({ type, target: panel, timeStamp, cancelable: false, touches: type === 'touchend' ? [] : [{ clientX: 100, clientY: y }] });
  // 올라오는 중(150px 남음)에 끌기
  panel.y = 150; scrim.op = 0.8;
  touch('touchstart', 500);
  touch('touchmove', 508, 10);
  assert.equal(panel.style.transform, 'translateY(150px)', '잡은 순간 그대로');
  assert.equal(scrim.style.opacity, '0.8', '덮개도 튀지 않음');
  touch('touchmove', 520, 200);
  assert.equal(panel.style.transform, 'translateY(162px)');
  panel.y = 30;
  touch('touchmove', 388, 400);
  panel.y = 30;
  touch('touchend');
  assert.deepEqual([px(panel.move.from), px(panel.move.to), panel.style.transform], ['translate(0px, 30px)', 'translate(0px, 0px)', '']);
  // 돌아가는 중에 닫기
  panel.y = 20; scrim.op = 0.9;
  open = false; await draw();
  assert.deepEqual([px(panel.move.from), px(panel.move.to), panel.move.ms], ['translate(0px, 20px)', 'translate(0px, 100%)', 190]);
  assert.deepEqual([scrim.move.from, scrim.move.to], [{ opacity: 0.9 }, { opacity: 0 }]);
  const leaving = panel.move;
  // 내려가는 중에 다시 열기
  panel.y = 260; scrim.op = 0.4;
  open = true; await draw();
  assert.deepEqual([px(panel.move.from), px(panel.move.to)], ['translate(0px, 260px)', 'translate(0px, 0px)']);
  assert.deepEqual([scrim.move.from, scrim.move.to], [{ opacity: 0.4 }, { opacity: 1 }]);
  await act(async () => leaving.onfinish());
  assert.ok(tree, '되돌린 닫힘의 끝 신호로 사라지지 않음');
  assert.equal(closed, 0);
  // 다 내려간 뒤: 지워질 때까지 아래에
  open = false; await draw();
  await act(async () => panel.move.onfinish());
  assert.equal(tree, null);
  assert.ok(!panel.move.cancelled);
});

// 시트를 흉내 낸 무대에 올려요. touch(type, [[id, y]…]): 화면에 닿아 있는 손가락
async function sheetOn(t, props = {}, more = null) {
  const { Sheet } = await server.ssrLoadModule('/src/ui/parts.jsx');
  const s = { panel: el('panel', { offsetHeight: 400, querySelector: () => more, offsetTop: 100, contains: () => true }), back: el('back'), scrim: el('scrim'), open: true, closed: 0, tree: null, props };
  s.draw = await mount(t, () => {
    s.tree = Sheet({ open: s.open, title: 'x', onClose: () => { s.closed += 1; }, children: null, ...s.props });
    if (s.tree) {
      const [bg, sheet] = s.tree.children.props.children;
      s.tree.children.props.ref.current = s.back; bg.props.ref.current = s.scrim; sheet.props.ref.current = s.panel;
    }
    return null;
  });
  s.touch = (type, fingers, timeStamp = 0) => s.panel.on[type]({ type, target: s.panel, timeStamp, cancelable: false, touches: fingers.map(([identifier, clientY]) => ({ identifier, clientX: 100, clientY })) });
  return s;
}

test('시트: 닫히는 중에는 끌기가 이어받지 않아, 다 내려간 뒤 지워짐(투명한 막이 남지 않음)', async (t) => {
  const s = await sheetOn(t);
  s.touch('touchstart', [[1, 500]]);
  s.open = false; await s.draw();
  let leaving = s.panel.move;
  s.touch('touchmove', [[1, 520]], 20);
  s.touch('touchmove', [[1, 560]], 40);
  s.touch('touchend', []);
  assert.deepEqual([s.panel.move === leaving, leaving.cancelled], [true, false], '손을 댄 채 닫힌 뒤 움직임');
  // 끌던 중에 바깥에서 닫힘
  s.open = true; await s.draw();
  s.touch('touchstart', [[1, 500]]);
  s.touch('touchmove', [[1, 520]], 20);
  s.touch('touchmove', [[1, 560]], 40);
  s.open = false; await s.draw();
  leaving = s.panel.move;
  s.touch('touchmove', [[1, 600]], 60);
  s.touch('touchend', []);
  assert.deepEqual([s.panel.move === leaving, leaving.cancelled, s.panel.style.transform], [true, false, ''], '끌던 중에 닫힌 뒤 움직임');
  await act(async () => leaving.onfinish());
  assert.equal(s.tree, null);
});

test('시트: 끄는 중 둘째 손가락이 닿아도 첫 손가락을 따라가고, 첫 손가락을 떼면 제자리로', async (t) => {
  const s = await sheetOn(t);
  s.touch('touchstart', [[1, 500]]);
  s.touch('touchmove', [[1, 510]], 200);
  s.touch('touchmove', [[1, 540]], 400);
  s.touch('touchstart', [[1, 540], [2, 700]]);
  s.touch('touchmove', [[1, 550], [2, 700]], 600);
  assert.equal(s.panel.style.transform, 'translateY(40px)');
  s.panel.y = 40;
  s.touch('touchend', [[2, 700]]); // 끌던 손가락만 뗌
  assert.deepEqual([px(s.panel.move.from), px(s.panel.move.to), s.panel.style.transform], ['translate(0px, 40px)', 'translate(0px, 0px)', '']);
  const back = s.panel.move;
  s.touch('touchmove', [[2, 760]], 700);
  s.touch('touchend', []);
  assert.equal(s.panel.move, back, '남은 손가락은 끌기가 아님');
  assert.equal(s.closed, 0);
});

// 높이 700 인 시트에서 나머지가 위에서 200 부터: 작을 때는 480 내려가 있어요(아래 여백 20)
async function smallSheet(t) {
  const list = { scrollTop: 0, scrollTo() { list.scrollTop = 0; } };
  const more = el('more', { closest: () => list });
  more.top = 200;
  Object.defineProperty(more, 'offsetTop', { get: () => 100 + more.top });
  const s = await sheetOn(t, { peek: true }, more);
  const had = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (e) => ({ ...had(e), paddingBottom: '20px' });
  t.after(() => { globalThis.getComputedStyle = had; });
  s.open = false; await s.draw(); await act(async () => s.panel.move?.onfinish());
  Object.assign(s.panel, { offsetHeight: 700 });
  s.open = true; await s.draw(); await s.draw();
  const grip = () => s.tree.children.props.children[1].props.children[0];
  const drag = async (from, by, ms) => {
    s.panel.y = from; s.scrim.op = 1; more.op = from ? 0 : 1;
    s.touch('touchstart', [[1, 500]]);
    s.touch('touchmove', [[1, 500 + Math.sign(by) * 6]], 1);
    const held = Number(/-?[\d.]+/.exec(s.panel.style.transform)?.[0] ?? 0);
    s.touch('touchmove', [[1, 500 + by]], ms);
    s.touch('touchmove', [[1, 500 + by]], ms + 1);
    const mid = [s.panel.style.transform, Number(Number(more.style.opacity || 1).toFixed(4)), Number(s.scrim.style.opacity)];
    await act(async () => { s.touch('touchend', []); });
    await s.draw();
    return { held, mid };
  };
  return { s, more, list, grip, drag, at: () => [s.panel.style.transform, more.style.opacity, more.inert, grip().props['aria-expanded']] };
}
const LOW = ['translateY(480px)', '0', true, false];
const TALL = ['', '', false, true];

test('작게 여는 시트: 앞부분만 올라오고, 올리면 손가락을 따라 커지고, 머리를 내리면 작아졌다가 닫혀요', async (t) => {
  const w = await smallSheet(t);
  assert.equal(px(w.s.panel.move.to), 'translate(0px, 480px)');
  assert.deepEqual(w.at(), LOW);
  const up = await w.drag(480, -120, 400);
  assert.equal(up.held, 480, '잡은 자리에서 그대로');
  assert.deepEqual(up.mid, ['translateY(366px)', 0.2375, 1], '커지는 만큼 나머지가 또렷해지고 뒤 배경은 그대로');
  assert.deepEqual(w.at(), LOW, '조금만 올리고 천천히 놓으면 다시 작게');
  await w.drag(480, -300, 900);
  assert.deepEqual(w.at(), TALL, '반 넘게 올리면 전체');
  assert.equal(px(w.s.panel.move.to), 'translate(0px, 0px)');
  await w.drag(0, 60, 400);
  assert.deepEqual(w.at(), TALL, '조금 내리고 놓으면 그대로 전체');
  await w.drag(0, 300, 900);
  assert.deepEqual([w.at(), w.s.closed], [LOW, 0], '전체에서 내리면 닫히지 않고 먼저 작게');
});

test('작게 여는 시트: 작을 때 아래로 끌면 닫히고, 손잡이를 누르면 커지고 다시 누르면 맨 위부터 작게', async (t) => {
  const w = await smallSheet(t);
  await act(async () => { w.grip().props.onClick(); }); await w.s.draw();
  assert.deepEqual(w.at(), TALL);
  w.list.scrollTop = 90;
  await act(async () => { w.grip().props.onClick(); }); await w.s.draw();
  assert.deepEqual([w.at(), w.list.scrollTop], [LOW, 0]);
  await w.drag(480, 100, 300);
  assert.equal(w.s.closed, 1);
});

test('작게 여는 시트: 줄일 것이 없으면 처음부터 전체이고, 값이 새로 와 길이가 바뀌면 작은 높이를 다시 맞춰요', async (t) => {
  const w = await smallSheet(t);
  w.more.top = 260; await w.s.draw();
  assert.equal(w.at()[0], 'translateY(420px)');
  w.more.top = 650; await w.s.draw(); await w.s.draw();
  assert.deepEqual(w.at(), TALL);
});

test('작게 여는 시트: 열어 둔 동안 작게 볼 것이 없어지면 전체로 돌아오고, 닫히는 중에 다시 열면 또 작게', async (t) => {
  const w = await smallSheet(t);
  w.s.props.peek = false; await w.s.draw();
  assert.deepEqual([w.s.panel.style.transform, w.more.inert], ['', false], '내려간 채 멈추지 않아요');
  w.s.props.peek = true;
  w.s.open = false; await w.s.draw(); await act(async () => w.s.panel.move?.onfinish());
  w.s.open = true; await w.s.draw(); await w.s.draw();
  await act(async () => { w.grip().props.onClick(); }); await w.s.draw();
  assert.deepEqual(w.at(), TALL);
  w.s.open = false; await w.s.draw();
  w.s.open = true; await w.s.draw(); await w.s.draw();
  assert.deepEqual(w.at(), LOW);
});

test('놓은 자리: 쓸어 놓은 쪽으로, 천천히면 가까운 쪽으로', async () => {
  const { sheetGoesLow } = await server.ssrLoadModule('/src/ui/parts.jsx');
  assert.deepEqual([sheetGoesLow(400, -1, 480), sheetGoesLow(40, 1, 480), sheetGoesLow(200, 0, 480), sheetGoesLow(300, 0.1, 480)], [false, true, false, true]);
});

test('시트: 움직임 줄이기에서는 끌다 놓아도 미끄러지지 않고 바로 제자리', async (t) => {
  media.matches = true;
  t.after(() => { media.matches = false; });
  const s = await sheetOn(t);
  s.touch('touchstart', [[1, 500]]);
  s.touch('touchmove', [[1, 510]], 200);
  s.touch('touchmove', [[1, 540]], 400);
  assert.equal(s.panel.style.transform, 'translateY(30px)', '끄는 동안은 손가락을 따라감');
  s.panel.y = 30;
  s.touch('touchend', []);
  assert.deepEqual([s.panel.moves.length, s.scrim.moves.length, s.panel.style.transform, s.scrim.style.opacity], [0, 0, '', '']);
});

test('시트: 시트째 굴러갈 때(큰 글씨의 승인 화면) 위로 밀거나 이미 내려온 동안에는 끌지 않고, 맨 위에서 아래로 끌면 닫는 끌기', async (t) => {
  const s = await sheetOn(t);
  const had = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (e) => ({ ...had(e), overflowY: 'auto' });
  t.after(() => { globalThis.getComputedStyle = had; });
  const pull = (top, to) => {
    Object.assign(s.panel, { scrollHeight: 900, clientHeight: 400, scrollTop: top });
    let held = 0;
    const touch = (type, y, timeStamp) => s.panel.on[type]({ type, target: s.panel, timeStamp, cancelable: true, preventDefault: () => { held += 1; }, touches: y === null ? [] : [{ identifier: 1, clientX: 100, clientY: y }] });
    touch('touchstart', 500, 0); touch('touchmove', 500 + to / 4, 200); touch('touchmove', 500 + to, 400);
    const at = s.panel.style.transform || '';
    touch('touchend', null, 600);
    return [held > 0, at !== ''];
  };
  assert.deepEqual([pull(0, -80), pull(60, 80), pull(0, 80)], [[false, false], [false, false], [true, true]]);
});

test('당겨서 새로 고침(MO-12): 높이는 한 번에, 목록은 보이던 자리에서 제자리로 미끄러지고, 읽던 글은 움직이지 않음', async (t) => {
  const { usePull, PULL_MIN_MS } = await server.ssrLoadModule('/src/ui/parts.jsx');
  const pull = el('pull', { offsetHeight: 52, closest: () => null });
  pull.style.setProperty = (k, v) => { pull.style[k] = v; };
  const row = el('row', { getBoundingClientRect: () => ({ top: 100, bottom: 160 }) });
  const far = el('far', { getBoundingClientRect: () => ({ top: 5000, bottom: 5060 }) });
  const list = el('list', { getBoundingClientRect: () => ({ top: 0, bottom: 600 }), children: [row, far], scrollTop: 0, clientHeight: 600, scrollHeight: 900, contains: () => true, closest: () => null });
  let seen = null;
  const draw = await mount(t, () => { seen = usePull(async () => {}); return null; });
  seen.indicator.props.ref(pull);
  await draw();
  const drag = async (dist) => {
    const at = (y) => ({ currentTarget: list, target: list, touches: [{ clientX: 100, clientY: y }] });
    await act(async () => { seen.bind.onTouchStart(at(300)); });
    await act(async () => { seen.bind.onTouchMove(at(300 + dist)); });
    const shown = row.style.transform;
    await act(async () => { seen.bind.onTouchEnd({}); });
    return shown;
  };
  assert.equal(await drag(60), 'translateY(27px)', '당기는 동안 배치를 바꾸지 않음');
  assert.deepEqual([px(row.move.from), px(row.move.to), row.style.transform, pull.style.height], ['translate(0px, 27px)', 'translate(0px, 0px)', '', undefined], '조금 당기면 제자리로');
  await act(async () => row.move.onfinish());
  const close = async (scrollTop) => {
    list.scrollTop = scrollTop;
    await act(async () => { await new Promise((ok) => setTimeout(ok, PULL_MIN_MS + 60)); });
    return [px(row.move.from), list.scrollTop, pull.style.height, pull.style['--g']];
  };
  assert.equal(await drag(200), 'translateY(90px)');
  assert.deepEqual([pull.style.height, px(row.move.from), row.move.ms], ['52px', 'translate(0px, 38px)', 280], '도는 칸 자리로');
  await act(async () => row.move.onfinish());
  assert.deepEqual(await close(0), ['translate(0px, 52px)', 0, '0px', '52px'], '닫힘: 높이는 한 번에');
  await act(async () => row.move.onfinish());
  assert.equal(pull.style['--g'], '0px');
  await drag(200);
  await act(async () => row.move.onfinish());
  assert.deepEqual(await close(30), ['translate(0px, 22px)', 0, '0px', '22px'], '조금 내려 읽던 중: 보이던 만큼만');
  await act(async () => row.move.onfinish());
  list.scrollTop = 0;
  await drag(200);
  await act(async () => row.move.onfinish());
  const before = row.moves.length;
  await close(200);
  assert.deepEqual([row.moves.length, list.scrollTop, pull.style.height], [before, 148, '0px'], '내려 읽던 중: 글이 밀려 올라가지 않음');
  assert.equal(far.moves.length, 0, '안 보이는 줄은 그대로');
  assert.equal(list.style.transform, undefined, '칸째 옮기면 도는 아이콘이 칸 밖으로 잘려요');
});

test('당겨서 새로 고침: iOS 가 튕김을 늦게 알려 주면 옮겨 둔 줄을 놓아주고 튕김만 따라감. 놓는 순간 튀지 않음(S5P-60)', async (t) => {
  const { Capacitor } = await server.ssrLoadModule('@capacitor/core'); t.mock.method(Capacitor, 'getPlatform', () => 'ios');
  const { usePull } = await server.ssrLoadModule('/src/ui/parts.jsx');
  const pull = el('pull', { offsetHeight: 0, closest: () => null }); pull.style.setProperty = (k, v) => { pull.style[k] = v; };
  const row = el('row', { getBoundingClientRect: () => ({ top: 100, bottom: 160 }) });
  const list = el('list', { getBoundingClientRect: () => ({ top: 0, bottom: 600 }), children: [row], scrollTop: 0, clientHeight: 600, scrollHeight: 900, contains: () => true, closest: () => null });
  let seen = null, read = 0; const draw = await mount(t, () => { seen = usePull(async () => { read += 1; }); return null; });
  seen.indicator.props.ref(pull); await draw();
  const send = (type, y, top = list.scrollTop) => act(async () => { list.scrollTop = top; seen.bind[type]({ currentTarget: list, target: list, touches: y === undefined ? [] : [{ clientX: 100, clientY: y }] }); });
  let now = 5000; t.mock.method(performance, 'now', () => now);
  await send('onTouchStart', 100); await send('onTouchMove', 200); assert.ok(!row.style.transform, '화면이 바빠 튕김이 손가락보다 늦게 옴'); now += 60; await send('onTouchMove', 205, -30); assert.ok(!row.style.transform); await send('onTouchMove', 200, 0); now += 200;
  await send('onTouchMove', 200); assert.equal(row.style.transform, 'translateY(45px)', '끝내 튕기지 않으면 줄을 옮김');
  await send('onTouchMove', 220, -40); assert.equal(row.style.transform, '', '튕긴 만큼 또 밀려 있음'); assert.equal(pull.style['--g'], '40px');
  await send('onTouchMove', 300, -75); assert.equal(row.style.transform, ''); assert.equal(pull.style['--g'], '75px');
  await send('onTouchEnd'); assert.equal(read, 1); assert.equal(row.moves.length, 0, '놓는 순간 줄을 또 옮김'); assert.equal(list.scrollTop, -75, '놓는 순간 튕김이 끊김'); assert.equal(pull.style.height, undefined, '튕김이 돌아오기 전에 칸이 열림');
});

test('당겨서 새로 고침: 시스템이 손가락을 가져가면(touchcancel) 읽지 않고 제자리로, 둘째 손가락은 무시', async (t) => {
  const { usePull } = await server.ssrLoadModule('/src/ui/parts.jsx');
  const pull = el('pull', { closest: () => null });
  pull.style.setProperty = (k, v) => { pull.style[k] = v; };
  const row = el('row', { getBoundingClientRect: () => ({ top: 100, bottom: 160 }) });
  const list = el('list', { getBoundingClientRect: () => ({ top: 0, bottom: 600 }), children: [row], scrollTop: 0, clientHeight: 600, scrollHeight: 900, closest: () => null });
  let read = 0;
  let pulled = null;
  const draw = await mount(t, () => { pulled = usePull(async () => { read += 1; }); return null; });
  pulled.indicator.props.ref(pull);
  await draw();
  const send = (type, ...ys) => act(async () => { pulled.bind[type]({ currentTarget: list, target: list, touches: ys.map((clientY) => ({ clientX: 100, clientY })) }); });
  await send('onTouchStart', 300);
  await send('onTouchMove', 500);
  await send('onTouchStart', 500, 200);
  await send('onTouchMove', 480, 200);
  assert.equal(row.style.transform, 'translateY(81px)', '첫 손가락을 그대로 따라감');
  await send('onTouchCancel');
  assert.deepEqual([read, px(row.move.from), px(row.move.to), row.style.transform, pulled.busy], [0, 'translate(0px, 81px)', 'translate(0px, 0px)', '', false]);
});

test('새 글이 붙을 때(MO-13): 밀린 만큼 아래에서 제자리로. 옮기는 중에 또 오면 그만큼 더 밀린 자리에서 이어 감', async () => {
  const { slideRows } = glideLib;
  globalThis.document = { documentElement: html };
  const rows = [80, 300, -900].map((top) => el(`row${top}`, { getBoundingClientRect: () => ({ top, bottom: top + 50 }) }));
  const box = { children: rows, getBoundingClientRect: () => ({ top: 100, bottom: 500 }) };
  slideRows(box, 79);
  assert.deepEqual(rows.map((r) => r.moves.length), [1, 1, 0], '보이는 줄과 막 올라간 줄만');
  assert.deepEqual([px(rows[1].move.from), px(rows[1].move.to), rows[1].move.ms], ['translate(0px, 79px)', 'translate(0px, 0px)', 220]);
  rows[0].y = 30; rows[1].y = 30;
  slideRows(box, 60);
  assert.equal(px(rows[1].move.from), 'translate(0px, 90px)');
  // 옮기는 동안 늘어난 스크롤 길이는 끝으로 세지 않음(보내는 중 → 보냄으로 바뀔 때 맨 아래를 다시 맞춰도 튀지 않게)
  const { endOf, fromEnd } = glideLib;
  const { toEnd } = await server.ssrLoadModule('/src/ui/setTop.js');
  const last = el('last', { y: 60, getBoundingClientRect: () => ({ top: 500, bottom: 548 }) });
  const long = { children: [el('first'), last], scrollHeight: 1048, clientHeight: 400, scrollTop: 600, getBoundingClientRect: () => ({ top: 100, bottom: 500 }) };
  assert.equal(endOf(long), 1048, '옮기지 않으면 scrollHeight 그대로');
  slideRows(long, 60, { rows: [last] });
  assert.deepEqual([endOf(long), fromEnd(long)], [988, -12]);
  toEnd(long);
  assert.equal(long.scrollTop, 588, '늘어난 길이까지 내려가지 않음');
  delete globalThis.document;
  const room = read('ui/RoomScreen.jsx');
  assert.equal(room.match(/toEnd\(el\);/g).length, 2);
  assert.match(room, /const goal = goalFromEnd\(el\);\n    const near = goal !== null \? goal < 80 :[\s\S]{0,900}else if \(!below && fromEnd\(el\) > TO_BOTTOM_PX\) setBelow\(-1\);/, '[맨 아래로]를 눌러 내려가는 동안은 끝을 보는 중이라 단추를 다시 띄우지 않음');
  assert.match(room, /if \(came && pushed > 0 && pushed < el\.clientHeight && goalFromEnd\(el\) === null && justCame\(openedAt\.current\) && !prefersReducedMotion\(\)\) slideRows\(el, pushed\);/);
});

test('맨 아래로: 보이는 줄이 하나도 없는 칸에서도 오류 없이 끝 값을 씀', () => {
  const { endOf, slideRows } = glideLib;
  const box = { children: [], scrollHeight: 90, scrollTop: 0, clientHeight: 90, getBoundingClientRect: () => ({ top: 0, bottom: 90 }) };
  slideRows(box, 20);
  assert.equal(endOf(box), 90);
});

test('움직임은 한곳에서: 화면 쌓기·시트에 정해진 자리에서 시작하는 CSS 움직임이 남지 않음', () => {
  const css = `${read('mobile.css')}${read('ui/motion.css')}`;
  assert.doesNotMatch(css, /push-in|pop-out|sheet-up|sheet-down|fade-out/);
  assert.match(css, /--dur-push: 340ms;/);
  assert.match(css, /--dur-pop-nav: 260ms;/);
  for (const sel of ['.layer', '.sheet', '.sheet-back', '.screen.pushed']) {
    const rule = css.match(new RegExp(`\\n${sel.replaceAll('.', '\\.')} \\{([^}]*)\\}`))[1];
    assert.doesNotMatch(rule, /animation|transition/, sel);
  }
});

// 높이 760 인 긴 목록, 화면 874: 절반(437)만 보이게 323 내려가 있어요
test('긴 목록을 절반만 여는 시트: 올리면 전체, 내리면 다시 절반이고 작을 때 더 내리면 닫히며, 찾기 칸을 누르면 커져요', async (t) => {
  const list = { scrollTop: 0, scrollTo() { list.scrollTop = 0; } };
  let kb = 0;
  html.style = { getPropertyValue: () => (kb ? `${kb}px` : '') };
  const s = await sheetOn(t, { peek: 'half' }, null);
  t.after(() => { delete html.style; });
  s.panel.querySelector = (q) => (q === '.sheet-items' ? list : null);
  const tallWas = globalThis.innerHeight; globalThis.innerHeight = 874; t.after(() => { globalThis.innerHeight = tallWas; });
  const again = async (h) => { s.open = false; await s.draw(); await act(async () => s.panel.move?.onfinish()); s.panel.offsetHeight = h; s.open = true; await s.draw(); await s.draw(); };
  const sheet = () => s.tree.children.props.children[1];
  const at = () => [s.panel.style.transform, sheet().props.children[0].props['aria-expanded']];
  const drag = async (from, by, ms) => {
    s.panel.y = from; s.scrim.op = 1;
    s.touch('touchstart', [[1, 500]]);
    s.touch('touchmove', [[1, 500 + Math.sign(by) * 6]], 1);
    s.touch('touchmove', [[1, 500 + by]], ms);
    s.touch('touchmove', [[1, 500 + by]], ms + 1);
    await act(async () => { s.touch('touchend', []); });
    await s.draw();
  };
  await again(760);
  assert.equal(px(s.panel.move.to), 'translate(0px, 323px)');
  assert.deepEqual(at(), ['translateY(323px)', false]);
  await drag(323, -220, 900);
  assert.deepEqual(at(), ['', true], '올리면 전체');
  list.scrollTop = 40;
  await drag(0, 220, 900);
  assert.deepEqual([at(), list.scrollTop, s.closed], [['translateY(323px)', false], 0, 0], '내리면 닫히지 않고 다시 절반, 목록은 맨 위부터');
  await act(async () => { sheet().props.onFocus({ target: { nodeType: 1, tagName: 'INPUT', type: 'search' } }); }); await s.draw();
  assert.deepEqual(at(), ['', true], '찾기 칸을 누르면 키보드에 가리지 않게 전체');
  // 키보드가 떠서 시트가 낮아진 동안 내림: 닫히지 않고 키보드를 접으며, 놓은 자리에서 절반까지 이어 가요
  const { KEYBOARD_MS } = await server.ssrLoadModule('/src/ui/keyboard.js');
  s.panel.getBoundingClientRect = () => ({ top: 874 - kb - s.panel.offsetHeight + s.panel.y });
  const type = async (low, high, by, all = high) => { // 키보드가 뜬 높이 low, 접으면 high
    let blurred = 0;
    const was = document.activeElement;
    kb = 336; list.scrollHeight = all - 200; list.clientHeight = low - 200;
    Object.defineProperty(s.panel, 'offsetHeight', { configurable: true, get: () => (kb && s.back.style.bottom !== '0px' ? low : high) });
    document.activeElement = { nodeType: 1, tagName: 'INPUT', type: 'search', blur() { blurred += 1; kb = 0; } };
    s.panel.y = by;
    const moves = s.panel.moves.length;
    s.touch('touchstart', [[1, 500 - by]]); s.panel.y = 0;
    s.touch('touchmove', [[1, 506 - by]], 1); s.touch('touchmove', [[1, 500]], 900); s.touch('touchmove', [[1, 500]], 901);
    s.panel.y = by;
    await act(async () => { s.touch('touchend', []); });
    await s.draw();
    document.activeElement = was;
    Object.defineProperty(s.panel, 'offsetHeight', { configurable: true, writable: true, value: high });
    return { blurred, moves: s.panel.moves.length - moves };
  };
  assert.deepEqual([await type(464, 760, 220), at(), s.closed], [{ blurred: 1, moves: 1 }, ['translateY(323px)', false], 0], '키보드를 접고 절반');
  // 키보드 위 자리(74)에서 220 내린 294 → 키보드가 없는 높이의 윗변(114)에서 180 내린 자리
  assert.deepEqual([px(s.panel.move.from), px(s.panel.move.to), s.panel.move.ms], ['translate(0px, 180px)', 'translate(0px, 323px)', KEYBOARD_MS], '윗변이 놓은 자리에서 튀지 않음');
  s.panel.y = 0;
  assert.deepEqual([(await type(464, 760, 220, 464)).blurred, at(), s.closed], [1, ['translateY(323px)', false], 0], '찾아서 몇 명만 남아 목록이 다 보여도 절반');
  s.panel.y = 0;
  await again(400);
  assert.deepEqual([(await type(400, 400, 120)).blurred, s.closed], [0, 1], '짧은 목록은 키보드가 떠 있어도 줄이지 않고 전처럼 닫힘');
  kb = 0; s.closed = 0; s.panel.y = 0;
  // 화면 아래로 내려간 줄에 초점이 가면 커짐
  await again(760);
  await act(async () => { sheet().props.onFocus({ target: { nodeType: 1, tagName: 'BUTTON', getBoundingClientRect: () => ({ bottom: s.panel.getBoundingClientRect().top + 400 }) } }); }); await s.draw();
  s.panel.y = 700; await act(async () => { sheet().props.onFocus({ target: s.panel }); }); await s.draw(); s.panel.y = 0;
  assert.deepEqual(at(), ['translateY(323px)', false], '보이는 줄과, 열릴 때(올라오는 중) 초점을 받는 시트 자체는 그대로');
  await act(async () => { sheet().props.onFocus({ target: { nodeType: 1, tagName: 'BUTTON', getBoundingClientRect: () => ({ bottom: s.panel.getBoundingClientRect().top + 480 }) } }); }); await s.draw();
  assert.deepEqual(at(), ['', true], '가려진 줄');
  // 끄는 동안 누른 줄이 목록에서 빠져도 그 줄에서 뗀 것을 들음
  await again(760);
  const row = el('row', { removeEventListener(type) { delete this.on[type]; } });
  s.panel.y = 323;
  s.panel.on.touchstart({ type: 'touchstart', target: row, timeStamp: 0, cancelable: false, touches: [{ identifier: 1, clientX: 100, clientY: 500 }] });
  assert.deepEqual(Object.keys(row.on), [], '닿기만 했을 때는 달지 않음');
  s.touch('touchmove', [[1, 490]], 1); s.touch('touchmove', [[1, 280]], 900); s.touch('touchmove', [[1, 280]], 901);
  await act(async () => { row.on.touchend({ type: 'touchend', target: row, touches: [] }); }); await s.draw();
  assert.deepEqual([at(), Object.keys(row.on)], [['', true], []]);
  await again(760);
  await drag(323, 120, 300);
  assert.equal(s.closed, 1, '작을 때 더 내리면 닫힘');
  // 움직임 줄이기에서도 가려진 줄에 초점이 가면 커짐
  media.matches = true;
  try {
    await again(760);
    assert.deepEqual(at(), ['translateY(323px)', false]);
    await act(async () => { sheet().props.onFocus({ target: { nodeType: 1, tagName: 'BUTTON', getBoundingClientRect: () => ({ bottom: s.panel.getBoundingClientRect().top + 480 }) } }); }); await s.draw();
    assert.deepEqual(at(), ['', true]);
  } finally { media.matches = false; }
  await again(500);
  assert.equal(s.panel.style.transform, '', '한 줄쯤 더 있으면 처음부터 모두');
  assert.equal(sheet().props.children[0].type, 'div', '줄일 것이 없으면 손잡이는 누르는 단추가 아님');
  // 뼈대로 열린 뒤 목록이 옴: 윗변이 보이던 자리에서 절반까지 올라감
  s.props.peek = false; await again(300);
  s.panel.y = 0; s.panel.offsetHeight = 760; s.props.peek = 'half'; await s.draw(); await s.draw();
  assert.deepEqual([px(s.panel.move.from), px(s.panel.move.to), at()], ['translate(0px, 460px)', 'translate(0px, 323px)', ['translateY(323px)', false]]);
});
