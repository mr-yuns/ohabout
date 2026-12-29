// 대화의 사진·동영상을 크게 본 채 넘기기(src/ui/ShotViewer.jsx, 소유자 결정 D-27): 앞뒤 한 장만 미리 받기, 동영상 멈춤, 지워진 글, 옛 글 이어 부르기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { fakePage, findAll, propsOf } from './support/dom.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const at = '2026-12-24T01:00:00Z';
const pic = (n, more) => ({ id: n, authorName: '지영', createdAt: at, meta: { files: [{ id: `f${n}`, name: `${n}.png`, image: true, size: 2048 }] }, ...more });
const film = (n) => ({ id: n, authorName: '지영', createdAt: at, meta: { files: [{ id: `v${n}`, name: `${n}.mp4`, mime: 'video/mp4', size: 4096 }] } });

async function viewer(t, { messages, open, fail = () => null, gate = null, ends = {} }) {
  let end = async () => {};
  t.after(() => end());
  const doc = fakePage(t);
  const on = new Map();
  doc.addEventListener = (type, f) => on.set(type, f);
  const urls = { made: 0, gone: 0 };
  const was = [URL.createObjectURL, URL.revokeObjectURL];
  URL.createObjectURL = () => `blob:${++urls.made}`;
  URL.revokeObjectURL = () => { urls.gone += 1; };
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  end = () => server.close();
  const { default: ShotViewer } = await server.ssrLoadModule('/src/ui/ShotViewer.jsx');
  const { clearPictures, pictureStats } = await server.ssrLoadModule('/src/ui/pictureCache.js');
  const { shotsOf } = await server.ssrLoadModule('/@fs' + fileURLToPath(new URL('../../app/src/lib/shots.js', import.meta.url)));
  const { createRoot } = await import('react-dom/client');
  const asked = [];
  const room = { on() {}, off() {}, content: {}, downloadFile: async (_r, id) => { asked.push(id); await gate?.(id); const e = fail(id, asked); if (e) throw e; return { bytes: PNG, name: id, mime: id[0] === 'v' ? 'video/mp4' : 'image/png' }; } };
  const root = createRoot(doc.createElement('div'));
  const calls = [];
  const keyOf = (m) => shotsOf([m])[0];
  const start = keyOf(open);
  const draw = (list, more = ends) => act(async () => { root.render(React.createElement(ShotViewer, { room, roomId: 7, start, play: true, list: shotsOf(list), ends: more, onClose: () => calls.push('닫음') })); });
  await draw(messages);
  end = async () => { await act(async () => root.unmount()); clearPictures(); [URL.createObjectURL, URL.revokeObjectURL] = was; await server.close(); };
  const by = (ok) => findAll(doc.body, (n) => n.nodeType === 1 && ok(n));
  const cls = (c) => by((n) => String(n.attrs.class || '').split(' ').includes(c));
  const here = () => cls('iv-page').find((n) => !n.hasAttribute('inert'));
  return {
    asked, calls, draw, cls, by, here, stats: pictureStats, urls,
    title: () => by((n) => n.tagName === 'H1')[0].textContent,
    sub: () => by((n) => n.tagName === 'P' && n.parentNode.matches('.bar-title'))[0]?.textContent || '',
    inHere: (tag) => findAll(here(), (n) => n.tagName === tag),
    click: (el) => act(async () => { await propsOf(el).onClick({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} }); }),
    key: (k) => act(async () => { on.get('keydown')({ key: k, preventDefault() {}, stopPropagation() {} }); }),
    wait: (ms = 0) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); }),
  };
}

test('사진은 앞뒤 한 장만 미리 받고, 지나간 것은 놓아요. 제목은 이름, 아래에 몇 번째·보낸 사람·크기', async (t) => {
  const list = [1, 2, 3, 4, 5].map((n) => pic(n));
  const v = await viewer(t, { messages: list, open: list[1] });
  assert.deepEqual(v.asked.sort(), ['f1', 'f2', 'f3']);
  assert.equal(v.title(), '2.png');
  assert.match(v.sub(), /^2 \/ 5 · 지영 · .* · 2 ?KB$/);
  await v.key('ArrowRight');
  assert.deepEqual(v.asked.slice(3), ['f4']);
  assert.equal(v.title(), '3.png');
  assert.equal(v.cls('iv-page').length, 3);
  // 앞으로 돌아가도 다시 받지 않음(보관함)
  await v.key('ArrowLeft');
  assert.equal(v.asked.length, 4);
});

test('전체 수를 모르면(더 불러올 글이 있으면) 몇 번째인지 적지 않아요', async (t) => {
  const list = [1, 2, 3, 4, 5, 6].map((n) => pic(n));
  const v = await viewer(t, { messages: list, open: list[3], ends: { prev: async () => false } });
  assert.match(v.sub(), /^지영/);
});

test('동영상: ▶ 를 눌러 연 것은 바로 틀고, 넘기면 멈추고, 돌아와도 저절로 틀지 않아요. 넘겨서 온 것은 누를 때까지 받지도 않아요', async (t) => {
  const list = [film(1), pic(2), film(3)];
  const v = await viewer(t, { messages: list, open: list[0] });
  await v.wait();
  assert.ok(v.asked.includes('v1'));
  const [video] = v.inHere('VIDEO');
  assert.equal(propsOf(video).autoPlay, true);
  let paused = 0;
  video.pause = () => { paused += 1; };
  await v.key('ArrowRight');
  assert.equal(paused, 1);
  assert.ok(!v.asked.includes('v3'), '옆의 동영상은 받지 않음');
  await v.key('ArrowLeft');
  assert.equal(propsOf(v.inHere('VIDEO')[0]).autoPlay, false);
  await v.key('ArrowRight'); await v.key('ArrowRight');
  await v.wait();
  assert.ok(!v.asked.includes('v3'));
  assert.equal(v.inHere('VIDEO').length, 0);
  assert.equal(v.cls('iv-page').length, 2, '두 장 지난 동영상은 놓음');
  await v.click(v.inHere('BUTTON').find((b) => b.matches('.video-play')));
  await v.wait();
  assert.equal(propsOf(v.inHere('VIDEO')[0]).autoPlay, true);
  assert.ok(v.urls.gone >= 1, '놓은 동영상의 주소를 지움');
});

test('받는 사이 다른 장으로 넘기면 다 받아도 틀지 않아요', async (t) => {
  const list = [film(1), pic(2)];
  let open;
  const wait = new Promise((r) => { open = r; });
  const v = await viewer(t, { messages: list, open: list[0], gate: (id) => (id === 'v1' ? wait : null) });
  assert.equal(v.inHere('VIDEO').length, 0);
  await v.key('ArrowRight');
  open();
  await v.wait();
  await v.key('ArrowLeft');
  assert.equal(propsOf(v.inHere('VIDEO')[0]).autoPlay, false);
});

test('목록에서 밀려나기만 한 사진은 그대로 보이고 앞뒤로 이어져요', async (t) => {
  const list = [1, 2, 3, 4].map((n) => pic(n));
  const v = await viewer(t, { messages: list, open: list[1] });
  await v.draw([list[0], list[2], list[3]]);
  assert.equal(v.title(), '2.png');
  assert.equal(v.inHere('IMG').length, 1);
  assert.doesNotMatch(v.sub(), /\//);
  await v.key('ArrowRight');
  assert.equal(v.title(), '3.png');
  await v.key('ArrowLeft');
  assert.equal(v.title(), '1.png');
});

test('받지 못한 사진은 그 자리에 ↻ 를 두고 계속 넘길 수 있어요. 지워진 파일은 까닭만 보여요', async (t) => {
  const list = [1, 2, 3].map((n) => pic(n));
  let broken = true;
  const v = await viewer(t, { messages: list, open: list[0], fail: (id) => (id === 'f2' && broken ? new Error('net') : id === 'f3' ? Object.assign(new Error('지워진 파일이에요'), { code: 'gone' }) : null) });
  await v.key('ArrowRight');
  await v.wait();
  const [again] = v.inHere('BUTTON').filter((b) => b.matches('.picture-retry'));
  assert.ok(again);
  broken = false;
  await v.click(again);
  await v.wait(20);
  assert.equal(v.inHere('IMG').length, 1);
  await v.key('ArrowRight');
  await v.wait();
  assert.equal(v.inHere('BUTTON').length, 0);
  assert.match(v.here().textContent, /지워진 파일/);
});

test('대화·스레드·모아보기가 모두 이 화면으로 열려요: 스레드는 그 스레드의 것만, 모아보기는 그 목록의 차례', () => {
  const room = read('src/ui/RoomScreen.jsx');
  assert.match(room, /shotsOf\(threadId \? list : list\.filter\(\(m\) => !m\.threadId\), \{ room, isShot: isVisual \}\)/);
  assert.match(room, /<ChatShots [^>]*chat=\{shotChat\} rows=\{shotRows\}/);
  assert.equal(room.match(/setShot\(null\);/g).length, 1, '볼 수 없게 된 방만 닫음. 차단·계정 지움은 보기 화면이 옆 장으로');
  assert.match(read('src/ui/RoomShelf.jsx'), /<ChatShots [^>]*chat=\{chat\} rows=\{rows\} newest/);
  assert.match(read('src/ui/Message.jsx'), /shot=\{`\$\{m\.id\}:\$\{f\.id\}`\}/);
});

/** 대화가 글을 들고 있는 채로 연 보기 화면(ChatShots). 요청은 calls 에 */
async function chatShots(t, { all, held, open, newest = false, before = null, down = null }) {
  let end = async () => {};
  t.after(() => end());
  const doc = fakePage(t);
  if (before) { doc.activeElement = before(doc); innerFind(t, doc); }
  const on = new Map();
  doc.addEventListener = (type, f) => on.set(type, f);
  const was = [URL.createObjectURL, URL.revokeObjectURL];
  URL.createObjectURL = () => 'blob:1';
  URL.revokeObjectURL = () => {};
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  end = () => server.close();
  const { default: ChatShots, shotCell } = await server.ssrLoadModule('/src/ui/ChatShots.jsx');
  const { clearPictures } = await server.ssrLoadModule('/src/ui/pictureCache.js');
  const { shotsOf } = await server.ssrLoadModule('/@fs' + fileURLToPath(new URL('../../app/src/lib/shots.js', import.meta.url)));
  const { createRoot } = await import('react-dom/client');
  const calls = [];
  const ears = new Set();
  let closed = 0;
  const room = { on: (_, fn) => ears.add(fn), off: (_, fn) => ears.delete(fn), content: {}, downloadFile: async () => ({ bytes: PNG, mime: 'image/png' }),
    api: async (_m, path) => { calls.push(path); if (down) throw down; const before = Number(/before=(\d+)/.exec(path)[1]); const page = all.filter((x) => x.id < before).slice(-100); return { messages: page, hasMore: page.length > 0 && page[0].id > 1 }; } };
  const rows = (list) => (newest ? shotsOf(list).reverse() : shotsOf(list));
  const root = createRoot(doc.createElement('div'));
  const draw = (messages) => act(async () => { root.render(React.createElement(ChatShots, { room, roomId: 7, start: shotsOf([open])[0], chat: { messages, more: { prev: true, next: false }, userId: 1 }, rows, newest, onClose() { closed += 1; } })); });
  await draw(held);
  end = async () => { await act(async () => root.unmount()); clearPictures(); [URL.createObjectURL, URL.revokeObjectURL] = was; await server.close(); };
  const by = (ok) => findAll(doc.body, (n) => n.nodeType === 1 && ok(n));
  return {
    calls, doc, draw, shotCell, by, closed: () => closed, tell: (x) => act(async () => { for (const fn of [...ears]) fn(x); }), close: () => act(async () => root.unmount()), title: () => by((n) => n.tagName === 'H1')[0].textContent,
    key: async (k) => { await act(async () => { on.get('keydown')({ key: k, preventDefault() {}, stopPropagation() {} }); }); await act(async () => { await new Promise((r) => { setTimeout(r, 0); }); }); },
    steps: () => by((n) => n.tagName === 'BUTTON' && n.matches('.sr-only')).map((n) => n.textContent),
    press: (name) => act(async () => { const el = by((n) => n.tagName === 'BUTTON' && n.textContent === name)[0]; el.focus(); await propsOf(el).onClick({}); }),
  };
}
/** 받침의 가짜 요소는 안쪽 찾기를 하지 않아, 부른 시험에서만 넣어요 */
function innerFind(t, doc) {
  const El = Object.getPrototypeOf(doc.body);
  const plain = El.querySelector;
  El.querySelector = function find(sel) { return findAll(this, (n) => n !== this && n.nodeType === 1 && n.matches(sel))[0] || null; };
  t.after(() => { El.querySelector = plain; });
}
const many = Array.from({ length: 600 }, (_, i) => (i % 10 ? { id: i + 1, meta: {} } : pic(i + 1)));

test('사진을 연 것만으로 옛 글을 여러 쪽 부르지 않고, 끝에 가까워질 때 한 쪽씩. 대화의 글 목록은 그대로', async (t) => {
  const held = Object.freeze(many.slice(560));
  const v = await chatShots(t, { all: many, held, open: held.at(-10) });
  assert.deepEqual(v.calls, [], '끝이 멀면 부르지 않음');
  for (let i = 0; i < 6; i += 1) await v.key('ArrowLeft');
  assert.deepEqual([v.title(), v.calls], ['531.png', ['/api/rooms/7?before=561&limit=100']]);
});

test('모아보기(새것부터)의 끝 사진: 한 쪽만 부르고 옛 사진은 [다음]으로 이어짐', async (t) => {
  const held = many.slice(560);
  const v = await chatShots(t, { all: many, held, open: held[0], newest: true });
  assert.equal(v.calls.length, 1);
  await v.key('ArrowRight');
  assert.equal(v.title(), '551.png');
  assert.equal(v.calls.length, 1);
});

test('화면 읽기: 끝에 닿아 누르던 [이전]·[다음]이 사라지면 초점이 [닫기]로 가고, 화면 밖의 작은 칸으로는 돌아가지 않음', async (t) => {
  const held = [pic(1), pic(2)];
  const v = await chatShots(t, { all: held, held, open: held[1] });
  innerFind(t, v.doc);
  // 앞에 더 있을 수 있어 [이전]이 있고, 누르면 첫 장. 한 쪽을 받아 보니 없음
  await v.press(v.steps()[0]);
  await v.key('ArrowLeft');
  assert.equal(v.title(), '1.png');
  assert.deepEqual([v.steps(), v.calls], [['다음'], ['/api/rooms/7?before=1&limit=100']], '없다고 안 쪽은 다시 부르지 않음');
  assert.match(v.doc.activeElement.attrs.class, /iv-close/);
  const box = { getBoundingClientRect: () => ({ top: 0, bottom: 600 }) };
  const cell = (top) => ({ getBoundingClientRect: () => ({ top, bottom: top + 100 }) });
  const at = (top, closing) => { const c = cell(top); return v.shotCell({ ...box, querySelector: () => c }, '1:f1', closing) === c; };
  assert.deepEqual([at(100, true), at(900, true), at(900, false), v.shotCell({ ...box, querySelector: () => null }, 'x', true)], [true, false, true, null]);
});

test('어디까지 넘겨 봤든 닫으면 초점이 연 사진의 칸으로 돌아옴', async (t) => {
  let cell;
  const held = many.slice(560);
  const v = await chatShots(t, { all: many, held, open: held.at(-10), before: (doc) => { cell = doc.createElement('button'); return cell; } });
  assert.match(v.doc.activeElement.attrs.class, /iv-close/);
  for (let i = 0; i < 5; i += 1) await v.key('ArrowLeft');
  await v.close();
  assert.equal(v.doc.activeElement, cell);
});

test('보던 사진이 지워지거나 그 사람을 차단하면 바로 옆 장으로, 옆 장이 없거나 다른 기기에서 대화를 나갔으면 닫혀요', async (t) => {
  const held = [pic(1, { authorId: 5 }), pic(2, { authorId: 6 }), pic(3, { authorId: 6 }), pic(4, { authorId: 5 })];
  const v = await chatShots(t, { all: held, held, open: held[2] });
  const hidden = held.map((m) => (m.authorId === 6 ? { ...m, blockedByViewer: true, meta: {} } : m)); // 대화도 같은 알림으로 가려요
  await v.draw(hidden);
  assert.deepEqual([v.title(), v.closed()], ['1.png', 0]);
  await v.draw([{ ...held[0], deleted: true, meta: {} }, ...hidden.slice(1)]);
  assert.deepEqual([v.title(), v.closed()], ['4.png', 0]);
  await v.tell({ type: 'room.cleared', roomId: 7, fromId: 4 });
  assert.equal(v.closed(), 1);
});

test('끝에서 받지 못하면 보기 화면 안에 짧은 알림 줄. 미리 받다 실패한 것은 조용해요', async (t) => {
  const held = many.slice(560);
  const v = await chatShots(t, { all: many, held, open: held[0], down: new Error('연결하지 못했어요.') });
  const line = () => v.by((n) => n.matches('.toast')).map((n) => [n.textContent, !!n.closest('.viewer')]);
  assert.deepEqual([v.calls.length, line()], [1, []]);
  await v.key('ArrowLeft');
  assert.deepEqual([v.calls.length, line().length, line()[0]?.[1]], [2, 1, true]);
});
