// 사라지는 움직임(2026-12-22 QA MO-14·17), 덮은 창을 끌다 놓기, 새 반응에만 톡(MO-18), 시트와 함께 끝나는 줄(MO-19).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import React, { act } from 'react';
import { el, mount, px, read, server } from './support/stage.mjs';

after(() => server.close());
const { Cover, Fold, fades } = await server.ssrLoadModule('/src/ui/leave.jsx');

test('화면을 덮는 창: 닫으면 다 사라질 때까지 남기고(누를 수 없음), 그사이 다시 열면 보이는 모습에서 이어 나타남', async (t) => {
  const box = el('viewer', { getBoundingClientRect: () => ({ left: box.at }) });
  let value = { name: 'a.txt' };
  let shown = null;
  const draw = await mount(t, () => {
    shown = Cover({ value, children: (v, root) => { root.ref.current = box; return { v, inert: root.inert }; } });
    return null;
  });
  globalThis.innerWidth = 400;
  t.after(() => { delete globalThis.innerWidth; });
  assert.deepEqual(shown, { v: { name: 'a.txt' }, inert: undefined });
  assert.equal(box.moves.length, 0, '나타남은 CSS(viewer-in)');
  value = null; await draw();
  assert.deepEqual(shown, { v: { name: 'a.txt' }, inert: true }, '마지막 모습으로 남음');
  assert.deepEqual([box.move.to, box.move.ms], [{ transform: 'translate(0px, 0px) scale(0.98)', opacity: 0 }, 190]);
  // 사라지다 다시 열기
  box.op = 0.4;
  value = { name: 'b.txt' }; await draw();
  assert.deepEqual([box.move.from.opacity, box.move.to.opacity, shown.v.name, shown.inert], [0.4, 1, 'b.txt', undefined]);
  await act(async () => box.move.onfinish());
  assert.equal(shown.v.name, 'b.txt');
  value = null; await draw();
  await act(async () => box.move.onfinish());
  assert.equal(shown, null, '다 사라지면 지움');
  // 옆으로 끌어 이미 화면 밖으로 나간 창은 바로
  value = { name: 'c.txt' }; await draw();
  const n = box.moves.length;
  box.at = 400; value = null; await draw();
  assert.deepEqual([shown, box.moves.length], [null, n]);
});

test('작은 것: 지워지기 직전 모습을 보이던 자리에 두고 흐려 없앰. 빠지는 화면 안에서는 하지 않음', async (t) => {
  await mount(t, () => null);
  const put = [];
  const rect = (left, bottom) => ({ left, bottom, width: 300, height: 40 });
  const ghost = el('ghost', { getBoundingClientRect: () => rect(10, 800), setAttribute() {}, removeAttribute() {}, querySelectorAll: () => [], remove() { put.splice(put.indexOf(ghost), 1); } });
  const card = { appendChild: (n) => put.push(n) };
  let inside = null;
  const row = el('row', { getBoundingClientRect: () => rect(24, 690), querySelectorAll: () => [], cloneNode: () => ghost, parentNode: null, closest: (s) => (s === '.composer-card' ? card : s.includes('.leave') ? inside : null) });
  fades(row)();
  assert.deepEqual(put, [ghost], '모양 규칙이 듣는 입력칸 안에');
  assert.deepEqual([ghost.style.left, ghost.style.bottom, ghost.style.position, ghost.inert], ['14px', '110px', 'absolute', true], '보이던 자리(아래쪽 끝 기준)');
  assert.deepEqual([ghost.move.from.opacity, ghost.move.to.opacity, ghost.move.ms], [1, 0, 140]);
  ghost.move.onfinish();
  assert.equal(put.length, 0);
  inside = {};
  fades(row)();
  assert.equal(put.length, 0, '화면째 빠질 때는 하나씩 남기지 않음');
  row.isConnected = false; inside = null;
  assert.doesNotThrow(fades(row));
});

test('쓰는 곳: 파일·오목·구슬 경주는 덮는 창으로, 입력칸 둘레·맨 아래로 단추는 흐려지며', () => {
  assert.match(read('ui/RoomScreen.jsx'), /<Cover value=\{file\}>/);
  const game = read('ui/Game.jsx');
  assert.match(game, /<Cover value=\{full && game\?\.type === 'omok' \? game : null\}>/);
  assert.match(game, /<Cover value=\{game \? watch : null\}>/);
  assert.match(game, /<MarbleFull game=\{lastGame\.current\}/, '사라지는 동안 게임 정보가 비어도 마지막 모습');
  for (const [f, cls] of [['FileViewer.jsx', '{`viewer'], ['OmokFull.jsx', '"omok-full"'], ['MarbleFull.jsx', '{`mfull']]) assert.ok(read(`ui/${f}`).includes(`<div {...root} className=${cls}`), f);
  const composer = read('ui/Composer.jsx');
  for (const cls of ['"mention-picks"', '"mention-picks macro-picks"', '"composer-error"', '"composer-reply"', '"composer-reply composer-ask"', '{`up-tile']) assert.ok(composer.includes(`ref={fades} className=${cls}`), cls);
  for (const f of ['RoomScreen.jsx', 'AiParts.jsx']) assert.match(read(`ui/${f}`), /<button ref=\{fades\} type="button" className=[{"`]+to-bottom/, f);
  // 나타남도 같은 모습·길이로
  for (const f of ['games.css', 'marble.css']) assert.match(read(`ui/${f}`), /animation: viewer-in var\(--dur\) var\(--ease-out\) backwards/, f);
});

test('덮은 창 끌기: 들어오는 중에 잡아도 보이는 자리에서, 놓아 닫으면 그 자리에서 이어 빠짐', async (t) => {
  const { default: Nav } = await server.ssrLoadModule('/src/ui/Nav.jsx');
  const { PushedScreen } = await server.ssrLoadModule('/src/ui/parts.jsx');
  let open = true;
  const box = el('pushed', { matches: () => false });
  box.classList.add('pushed');
  box.closest = (s) => (s === '[inert]' ? (open ? null : box) : s.includes('dialog') ? box : null);
  box.querySelector = () => ({ click: () => { open = false; } });
  const nav = el('nav', { querySelector: () => null });
  const stack = [{ key: 'home' }];
  let tree = null;
  let page = null;
  const Probe = () => {
    tree = Nav({ stack, render: () => null, onBack() {} });
    page = PushedScreen({ open, title: 'x', onBack() {}, children: null });
    if (page) page.props.ref.current = box;
    return null;
  };
  const draw = await mount(t, Probe);
  tree.props.ref.current = nav;
  assert.deepEqual([px(box.move.from), px(box.move.to), box.move.ms], ['translate(100%, 0px)', 'translate(0px, 0px)', 340]);
  const finger = (type, x, timeStamp = 0) => tree.props[type]({ target: box, timeStamp, touches: type === 'onTouchEnd' ? [] : [{ clientX: x, clientY: 300 }] });
  box.at = 120; // 아직 120px 남음
  finger('onTouchStart', 5);
  finger('onTouchMove', 25, 20);
  assert.equal(px(box.move.to), 'translate(120px, 0px)', '잡은 순간 그대로');
  finger('onTouchMove', 205, 300);
  assert.equal(px(box.move.to), 'translate(300px, 0px)');
  // 들어오기가 끝날 시각이 지나도 손가락 자리는 그대로
  await new Promise((ok) => setTimeout(ok, 480));
  assert.ok(!box.move.cancelled);
  box.at = 300;
  finger('onTouchEnd');
  assert.equal(open, false);
  await draw();
  assert.deepEqual([px(box.move.from), px(box.move.to)], ['translate(300px, 0px)', 'translate(100%, 0px)']);
  const last = box.move;
  await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(box.move, last, '끌기 쪽이 다시 얹지 않음');
  await act(async () => box.move.onfinish());
  assert.equal(page, null);
});

test('덮은 창을 끄는 중 바깥에서 닫히면 닫힘이 끝까지 가고, 그 위에 새 화면이 쌓이면 제자리로', async (t) => {
  const { default: Nav } = await server.ssrLoadModule('/src/ui/Nav.jsx');
  const { PushedScreen } = await server.ssrLoadModule('/src/ui/parts.jsx');
  let open = true;
  let under = false; // 그 화면이 다른 화면 밑으로 들어감
  let clicks = 0;
  const stack = [{ key: 'home' }];
  const box = el('pushed');
  box.classList.add('pushed');
  box.matches = (s) => s === '[inert]' && !open;
  box.closest = (s) => (s === '[inert]' ? (open && !under ? null : box) : s.includes('dialog') ? box : null);
  box.querySelector = () => ({ click: () => { clicks += 1; } });
  const nav = el('nav', { querySelector: () => null });
  let tree = null;
  let page = null;
  const draw = await mount(t, () => {
    tree = Nav({ stack, render: () => null, onBack() {} });
    page = PushedScreen({ open, title: 'x', onBack() {}, children: null });
    if (page) page.props.ref.current = box;
    return null;
  });
  tree.props.ref.current = nav;
  const finger = (type, x, timeStamp = 0) => tree.props[type]({ target: box, timeStamp, touches: type === 'onTouchEnd' ? [] : [{ clientX: x, clientY: 300 }] });
  const drag = () => { finger('onTouchStart', 5); finger('onTouchMove', 15, 20); finger('onTouchMove', 205, 60); box.at = 200; };
  drag();
  under = true;
  finger('onTouchEnd');
  assert.deepEqual([px(box.move.from), px(box.move.to), clicks], ['translate(200px, 0px)', 'translate(0px, 0px)', 0], '가려진 창은 닫지 않고 제자리로');
  under = false; box.at = 0;
  await act(async () => box.move.onfinish());
  drag();
  open = false; await draw();
  const leaving = box.move;
  assert.deepEqual([px(leaving.from), px(leaving.to)], ['translate(200px, 0px)', 'translate(100%, 0px)']);
  finger('onTouchMove', 260, 80);
  finger('onTouchEnd');
  assert.deepEqual([box.move === leaving, leaving.cancelled, clicks], [true, false, 0]);
  await act(async () => leaving.onfinish());
  assert.equal(page, null);
});

test('반응: 처음부터 있던 것은 그대로, 그린 뒤에 새로 붙은 것만 톡 나타남', async (t) => {
  const { Reactions } = await server.ssrLoadModule('/src/ui/Message.jsx');
  const r = (emoji) => ({ emoji, users: [{ id: 2, name: '이동료' }] });
  let m = { id: 1, reactions: [r('👍')] };
  let row = null;
  const draw = await mount(t, () => { row = Reactions({ m, me: { id: 1 }, onReact() {}, onReactors() {} }); return null; });
  const fresh = () => row.props.children.map((c) => [c.key, c.props.fresh]);
  assert.deepEqual(fresh(), [['👍', false]]);
  m = { ...m, reactions: [r('👍'), r('🎉')] }; await draw();
  assert.deepEqual(fresh(), [['👍', false], ['🎉', true]]);
  m = { ...m, reactions: [] }; await draw();
  assert.equal(row, null);
  const css = read('ui/motion.css');
  assert.match(css, /\n\.reaction\.enter \{ animation: m-pop/);
  assert.doesNotMatch(css, /\n\.reaction \{ animation/);
});

test('시트 안 줄: 가장 늦은 줄도 시트가 다 올라오는 320ms 에 함께 끝남', () => {
  const css = read('ui/room.css');
  assert.match(css, /\n\.sheet-item \{ animation: g-rise calc\(var\(--dur-slow\) - 120ms\) var\(--ease-out\) both; \}/);
  const delays = [...css.matchAll(/\.sheet-item:nth-child\([^)]*\) \{ animation-delay: (\d+)ms; \}/g)].map((x) => Number(x[1]));
  assert.equal(Math.max(...delays), 120);
  assert.match(read('ui/motion.css'), /\.sheet-items > \* \{ animation: m-swap calc\(var\(--dur-slow\) - 40ms\) var\(--ease-out\) 40ms both; \}/);
});

test('접기·펼치기(MO-20): 높이가 이어서 바뀌고, 도중에 되돌리면 그 높이에서, 다 접히면 안을 그리지 않음', async (t) => {
  const ended = [];
  const box = el('fold', { offsetHeight: 90, dataset: {}, getBoundingClientRect: () => ({ top: 100 }), dispatchEvent: (e) => ended.push(e.type) });
  globalThis.innerHeight = 800;
  t.after(() => { delete globalThis.innerHeight; });
  let open = false;
  let node = null;
  const draw = await mount(t, () => { node = Fold({ open, children: 'x' }); if (node) node.props.ref.current = box; return null; });
  assert.equal(node, null);
  open = true; await draw();
  assert.deepEqual([box.move.from, box.move.to, box.move.ms, box.style.overflow], [{ height: '0px' }, { height: '90px' }, 220, 'hidden']);
  assert.equal(box.dataset.run, '', '움직이는 동안 밀리는 것이 따라오게 적어 둠');
  box.offsetHeight = 40; // 40px 까지 펼쳐진 때 다시 누름
  open = false; await draw();
  assert.deepEqual([box.move.from, box.move.to, node.props.children, node.props.inert], [{ height: '40px' }, { height: '0px' }, 'x', true]);
  await act(async () => box.move.onfinish());
  assert.deepEqual([node, 'run' in box.dataset, ended], [null, false, ['foldend']]);
  // 화면 아래로 넘어간 만큼은 움직이지 않음: 5000px 목록도 보이는 700px 안에서만
  box.offsetHeight = 5000; open = true; await draw();
  assert.deepEqual(box.move.to, { height: '700px' });
});

test('접기·펼치기: 칸 사이를 띄우는 목록에서는 간격까지 함께 줄어, 다 접힌 뒤 아래 줄이 튀지 않음', async (t) => {
  const parent = {};
  const box = el('fold3', { offsetHeight: 90, dataset: {}, parentElement: parent, getBoundingClientRect: () => ({ top: 100 }), dispatchEvent() {} });
  globalThis.innerHeight = 800;
  const was = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (n) => (n === parent ? { rowGap: '1px' } : was(n));
  t.after(() => { delete globalThis.innerHeight; globalThis.getComputedStyle = was; });
  let open = true;
  const draw = await mount(t, () => { const n = Fold({ open, children: 'x' }); if (n) n.props.ref.current = box; return null; });
  open = false; await draw();
  assert.deepEqual([box.move.from, box.move.to], [{ height: '90px', marginTop: '0px' }, { height: '0px', marginTop: '-1px' }]);
});

test('접기·펼치기: 처음부터 펼쳐진 것은 움직이지 않음', async (t) => {
  const again = el('fold2', { offsetHeight: 90 });
  await mount(t, () => { const n = Fold({ open: true, children: 'x' }); n.props.ref.current = again; return null; });
  assert.equal(again.moves.length, 0);
});

test('빠지는 화면의 승인 띠: 맨 위가 아니게 되어도 마지막 모습을 그대로 둬 글이 튀지 않음', async (t) => {
  const { LayerStatus } = await server.ssrLoadModule('/src/ui/parts.jsx');
  let props = { active: true, status: '승인 4건' };
  let node = null;
  const draw = await mount(t, () => { node = LayerStatus(props); return null; });
  assert.equal(node.props.value, '승인 4건');
  props = { active: false, status: null }; await draw();
  assert.equal(node.props.value, '승인 4건', '빠지는 중');
  props = { active: true, status: null }; await draw();
  assert.equal(node.props.value, null, '다시 맨 위면 지금 값');
});

test('길이와 곡선은 한곳에서(MO-22): 폰 CSS 의 움직임은 초·곡선을 직접 적지 않음', () => {
  const dir = new URL('../src/', import.meta.url);
  const allowed = /linear|\bfound\b|bubble-found|m-pushdemo|row-in|var\(--k\)|1ms !important|ap-glow|cubic-bezier\(\.34, 1\.56, \.64, 1\)|calc\(var\(--dur-slow\) - |width \.5s|m-drop \.5s/; // 남은 시간·강조가 옅어지는 시간·시안 연출처럼 부품 하나만의 값
  const bad = [];
  for (const f of ['mobile.css', ...readdirSync(new URL('ui/', dir)).filter((x) => x.endsWith('.css')).map((x) => `ui/${x}`)]) {
    readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((line, i) => {
      for (const [decl] of line.replace(/\/\*.*?\*\//g, '').matchAll(/(?:animation|transition): [^;}]*/g)) {
        if (!allowed.test(decl) && /(?<![\w-])[\d.]*\d(?:ms|s)\b|cubic-bezier|var\(--ease\)/.test(decl.replace(/ \d+ms both$/, ' both'))) bad.push(`${f}:${i + 1} ${decl}`);
      }
    });
  }
  assert.deepEqual(bad, []);
});

test('상태 막대: 까만 보기 화면이 떠 있는 동안만 밝은 글자, 겹쳐 떠도 마지막이 닫힐 때 앱 밝기대로', async (t) => {
  const { barsOnDark, useDarkBars } = await server.ssrLoadModule('/src/ui/theme.js');
  let on = [false, false];
  const draw = await mount(t, () => { useDarkBars(on[0]); useDarkBars(on[1]); return null; });
  assert.equal(barsOnDark(), false);
  on = [true, false]; await draw();
  assert.equal(barsOnDark(), true);
  on = [true, true]; await draw();
  on = [false, true]; await draw();
  assert.equal(barsOnDark(), true);
  on = [false, false]; await draw();
  assert.equal(barsOnDark(), false);
  const read = (p) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8');
  assert.match(read('ImageViewer.jsx'), /useDarkBars\(\);/);
  assert.match(read('FileViewer.jsx'), /useDarkBars\(kind === 'video'\);/);
});
