// Mac 에서 크게 본 채 앞뒤 사진·동영상으로 넘기기(소유자 결정 D-27): components/FilePreview.jsx ShotPreview, ShotWindow.jsx, lib/shotStrip.js
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { useShotWindow } = await server.ssrLoadModule('/src/components/ShotWindow.jsx');
const { slotAt } = await server.ssrLoadModule('/src/lib/shotStrip.js');
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const h = React.createElement;
const W = 1000;
const GAP = 24;

const pic = (id) => ({ id, name: `${id}.jpg`, image: true, size: 2048 });
const film = (id) => ({ id, name: `${id}.mp4`, mime: 'video/mp4', size: 4096 });
const msg = (id, ...files) => ({ id, authorName: '이동료', createdAt: '2026-12-05T03:00:00Z', meta: { files } });

const NO_MORE = { prev: false, next: false };
async function opened(t, messages, first, { more: has = NO_MORE, api = async () => ({ messages: [] }), source: more = {} } = {}) {
  const heard = {};
  const asked = [];
  const calls = [];
  const kept = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame, url: URL.createObjectURL, size: globalThis.ResizeObserver, image: globalThis.Image };
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  let resized = [];
  globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe() { resized.push(this.fn); } unobserve() {} disconnect() { resized = resized.filter((x) => x !== this.fn); } };
  const m = await mountMini(t, act);
  t.after(() => { globalThis.requestAnimationFrame = kept.raf; globalThis.cancelAnimationFrame = kept.caf; URL.createObjectURL = kept.url; globalThis.ResizeObserver = kept.size; globalThis.Image = kept.image; });
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  URL.createObjectURL = () => 'blob:film';
  m.doc.addEventListener = (type, fn) => { (heard[type] ??= []).push(fn); };
  m.doc.removeEventListener = (type, fn) => { heard[type] = (heard[type] || []).filter((x) => x !== fn); };
  m.view.innerWidth = 1200;
  m.doc.contains = (x) => m.doc.body.contains(x);
  const ears = new Set();
  m.view.room = { api: async (...a) => { calls.push(a[1]); return api(...a); }, onEvent: (fn) => { ears.add(fn); return () => ears.delete(fn); } };
  const toasts = [];
  const source = {
    key: `room:${Math.random()}`, shots: true,
    thumb: async (f) => `data:thumb-${f.id}`, full: async (f) => { asked.push(f.id); return `data:full-${f.id}`; }, look: async () => null,
    video: async (f) => { asked.push(f.id); return { bytes: new Uint8Array(3), mime: 'video/mp4' }; }, ...more,
  };
  const out = {};
  const at = { place: 'room:1' };
  // 대화: 연 사진의 칸(단추)과 창. 창은 대화의 글 목록을 읽기만 해요
  const Chat = ({ list, place }) => { Object.assign(out, useShotWindow({ place, chat: { messages: list, more: has, roomId: 1, userId: 1 }, source, onToast: (...a) => toasts.push(a) })); return h(React.Fragment, null, h('button', { className: 'cell' }), out.shotWindow); };
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 95)); }); // 옆 장은 조금 뒤에 받아요(FilePreview.jsx BESIDE_MS)
  const draw = async (list) => { await m.render(h(Chat, { list, place: at.place })); await settle(); };
  await draw(messages);
  m.doc.querySelector('.cell').focus();
  await act(async () => out.onShot(...first));
  await settle();
  const one = (css) => m.doc.querySelector(css);
  const strip = one('.shot-strip');
  strip.clientWidth = W;
  strip.scrollLeft = 0;
  const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
  await act(async () => { for (const fn of resized) fn([]); }); // 창 크기를 알게 됨
  const pages = () => m.doc.querySelectorAll('.shot-page');
  const fire = (type, e = {}) => act(async () => { for (const fn of strip.listeners[type] || []) fn(e); });
  return {
    m, asked, calls, toasts, tell: async (x) => { await act(async () => { for (const fn of [...ears]) fn(x); }); await settle(); }, draw, move: async (place, list) => { at.place = place; await draw(list); }, open: async (...x) => { await act(async () => out.onShot(...x)); await settle(); }, focused: () => m.doc.activeElement?.className, settle, strip, fire, one, props,
    name: () => one('.image-name').textContent, isOpen: () => !!one('.modal'),
    pages: () => pages().map((p) => { const i = p.querySelector('img')?.getAttribute('src'); return `${i || (p.querySelector('video') ? 'video' : p.querySelector('.video-play') ? '▶' : '')}${props(p).inert ? '' : '*'}`; }),
    scroll: async (left) => { strip.scrollLeft = left; await fire('scroll'); },
    rest: () => fire('scrollend'),
    wheel: (deltaX) => fire('wheel', { deltaX, deltaY: 0 }),
    wait: (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); }),
    key: async (key, more = {}) => { let kept = false; await act(async () => { for (const fn of heard.keydown || []) fn({ key, preventDefault: () => { kept = true; }, stopPropagation() {}, ...more }); }); await settle(); return kept; },
    down: (target, clientY) => { for (const fn of heard.pointerdown || []) fn({ target, clientY }); },
    press: async (el) => { await act(async () => props(el).onClick({ detail: 1 })); await settle(); },
  };
}

test('←·→ 와 양옆 단추로 넘기고, 첫 장·끝 장에는 그쪽 단추가 없으며, 앞뒤 한 장만 받아 둠', async (t) => {
  const list = [msg(1, pic('a')), msg(2, pic('b'), pic('c')), msg(3, pic('d')), msg(4, pic('e'))];
  const v = await opened(t, list, [list[0], list[0].meta.files[0]]);
  assert.match(v.name(), /^a\.jpg · 1 \/ 5 · 이동료 · .* · 2KB$/);
  assert.deepEqual(v.pages(), ['data:full-a*', 'data:full-b']);
  assert.deepEqual([v.one('.shot-turn.prev'), !!v.one('.shot-turn.next')], [null, true]);
  assert.deepEqual(v.asked, ['a', 'b']);
  assert.equal(await v.key('ArrowRight'), true);
  assert.match(v.name(), /^b\.jpg · 2 \/ 5/);
  assert.deepEqual(v.pages(), ['data:full-a', 'data:full-b*', 'data:full-c']);
  assert.equal(v.strip.scrollLeft, W + GAP, '지금 장이 가운데');
  await v.press(v.one('.shot-turn.next'));
  await v.key('ArrowRight');
  await v.key('ArrowRight');
  assert.match(v.name(), /^e\.jpg · 5 \/ 5/);
  assert.equal(v.one('.shot-turn.next'), null);
  await v.key('ArrowRight');
  assert.match(v.name(), /^e\.jpg/);
  assert.deepEqual(v.pages(), ['data:full-d', 'data:full-e*'], '지나간 것은 놓음');
  assert.equal(await v.key('ArrowLeft', { metaKey: true }), false);
});

test('트랙패드: 반을 넘으면 이름이 바뀌고 되돌리면 돌아오며, 멈춘 뒤에 다음 칸을 놓아 한 번에 한 장만', async (t) => {
  assert.deepEqual([slotAt(0, W, 3), slotAt(511, W, 3), slotAt(513, W, 3), slotAt(9999, W, 3)], [0, 0, 1, 2]);
  const list = [1, 2, 3, 4].map((i) => msg(i, pic(`p${i}`)));
  const v = await opened(t, list, [list[1], list[1].meta.files[0]]);
  assert.equal(v.strip.scrollLeft, W + GAP);
  await v.scroll(W + GAP + 300);
  assert.match(v.name(), /^p2/);
  await v.scroll(W + GAP + 700);
  assert.match(v.name(), /^p3/);
  await v.scroll(W + GAP + 200);
  assert.match(v.name(), /^p2/, '도로 밀면 제자리');
  await v.scroll(2 * (W + GAP));
  assert.match(v.name(), /^p3/);
  assert.deepEqual(v.pages(), ['data:full-p1', 'data:full-p2', 'data:full-p3*'], '밀고 있는 동안에는 칸이 그대로');
  await v.rest();
  await v.settle();
  assert.deepEqual(v.pages(), ['data:full-p2', 'data:full-p3*', 'data:full-p4']);
  assert.equal(v.strip.scrollLeft, W + GAP, '칸이 바뀌어도 보던 그림이 같은 자리');
});

test('트랙패드의 관성이 남아 있는 동안에는 다음 칸을 놓지 않고, 관성이 끝나거나 다시 밀면 놓음', async (t) => {
  const list = [1, 2, 3, 4, 5].map((i) => msg(i, pic(`p${i}`)));
  const v = await opened(t, list, [list[1], list[1].meta.files[0]]);
  await v.wheel(80);
  await v.scroll(2 * (W + GAP));
  await v.wheel(40);
  await v.rest();
  await v.wheel(30);
  await v.wheel(20);
  assert.deepEqual(v.pages(), ['data:full-p1', 'data:full-p2', 'data:full-p3*'], '한 번 민 것은 한 장까지만');
  await v.wheel(60);
  await v.settle();
  assert.deepEqual(v.pages(), ['data:full-p2', 'data:full-p3*', 'data:full-p4'], '다시 민 것');
  await v.scroll(2 * (W + GAP));
  await v.rest();
  assert.equal(v.pages().length, 3);
  await v.wait(220);
  await v.settle();
  assert.deepEqual(v.pages(), ['data:full-p3', 'data:full-p4*', 'data:full-p5']);
});

test('동영상: ▶ 를 눌러 열면 바로 틀고, 넘기면 멈추고, 넘겨 온 것은 ▶ 를 눌러야 받음. 재생 막대에 초점이 있을 때만 ←·→ 를 막대에', async (t) => {
  const list = [msg(1, film('v')), msg(2, pic('a')), msg(3, film('w'))];
  const v = await opened(t, list, [list[0], list[0].meta.files[0]]);
  const video = v.one('video');
  assert.equal(v.props(video).autoPlay, true);
  let paused = 0;
  video.pause = () => { paused += 1; };
  video.getBoundingClientRect = () => ({ bottom: 700 });
  video.focus();
  v.down(video, 690);
  assert.equal(await v.key('ArrowRight', { target: video }), false, '재생 막대가 자리를 옮김');
  v.down(video, 300);
  assert.equal(await v.key('ArrowRight', { target: video }), true);
  assert.match(v.name(), /^a\.jpg/);
  assert.equal(paused, 1);
  assert.equal(v.m.doc.activeElement, v.one('[data-autofocus]'), '가려진 동영상에 초점이 남지 않음');
  await v.key('ArrowRight');
  await v.key('ArrowLeft');
  await v.key('ArrowLeft');
  assert.deepEqual(v.pages(), ['▶*', 'data:full-a'], '돌아와도 저절로 틀지 않음');
  assert.deepEqual(v.asked.filter((x) => x === 'w'), [], '누르지 않은 동영상은 받지 않음');
  await v.press(v.one('.video-play'));
  assert.equal(v.props(v.one('video')).autoPlay, true);
});

const gone = (m) => ({ ...m, deleted: true, meta: {} });
test('보던 글이 지워지면 그 사진은 바로 빠지고 넘기던 쪽 옆 장으로, 그쪽이 없으면 반대쪽으로. 옆 장이 없으면 닫히고 연 칸으로 초점이 돌아옴', async (t) => {
  let list = [1, 2, 3, 4].map((i) => msg(i, pic(`p${i}`)));
  const v = await opened(t, list, [list[0], list[0].meta.files[0]]);
  const lose = async (id) => { list = list.map((x) => (x.id === id ? gone(x) : x)); await v.draw(list); };
  await v.key('ArrowRight');
  await lose(2);
  assert.deepEqual(v.pages(), ['data:full-p1', 'data:full-p3*', 'data:full-p4']);
  assert.match(v.name(), /^p3\.jpg · 2 \/ 3/);
  // 트랙패드로 밀던 중에 지워져도 칸이 바로 치워짐
  await v.scroll(W + GAP + 300);
  await lose(3);
  assert.deepEqual(v.pages(), ['data:full-p1', 'data:full-p4*']);
  await lose(4);
  assert.deepEqual(v.pages(), ['data:full-p1*']);
  await lose(1);
  assert.deepEqual([v.isOpen(), v.focused()], [false, 'cell']);
});

test('보던 사진의 사람을 차단하면 그 사람 것은 모두 빠지고 다른 사람의 옆 장으로. 대화에서 밀려나기만 한 사진은 남음', async (t) => {
  const by = (id, authorId) => ({ ...msg(id, pic(`p${id}`)), authorId, bodyRev: 1 });
  const list = [by(1, 5), by(2, 6), by(3, 6), by(4, 5)];
  const v = await opened(t, list, [list[2], list[2].meta.files[0]]);
  await v.draw(list.slice(3)); // 대화가 뒤로 옮김
  assert.match(v.name(), /^p3\.jpg/);
  await v.tell({ type: 'blocks.changed', userId: 1, blockedUserIds: [6] });
  assert.deepEqual(v.pages(), ['data:full-p1*', 'data:full-p4']);
});

test('다른 기기에서 1:1 대화를 나가면 보던 사진과 창이 바로 사라짐. 다른 대화의 것이면 그대로', async (t) => {
  const list = [msg(1, pic('a')), msg(2, pic('b'))];
  const v = await opened(t, list, [list[0], list[0].meta.files[0]], { more: { prev: true, next: false } });
  await v.tell({ type: 'room.cleared', roomId: 9, fromId: 2 });
  assert.equal(v.isOpen(), true);
  await v.tell({ type: 'room.cleared', roomId: 1, fromId: 2 });
  assert.equal(v.isOpen(), false);
});

test('채널에도 올린 사본의 답글이 지워지면 그 사진도 바로 빠짐', async (t) => {
  const copy = { ...msg(2), authorId: 5, roomId: 1, meta: { fromThread: 90, fromThreadReply: 91, threadFiles: { reply: 91, files: [pic('c')] } } };
  const list = [msg(1, pic('a')), copy, msg(3, pic('b'))];
  const v = await opened(t, list, [copy, pic('c')], { api: async () => ({ message: { id: 91, authorId: 5, threadId: 90 } }) });
  assert.deepEqual([v.calls, v.pages()], [['/api/rooms/1/messages/91'], ['data:full-a', 'data:full-c*', 'data:full-b']]);
  await v.tell({ type: 'event', roomId: 1, event: 'thread.reply_deleted', data: { id: 91 } });
  assert.deepEqual(v.pages(), ['data:full-a*', 'data:full-b']);
});

test('옆 장이 동영상이어도 Tab 은 창의 단추를 차례로 돌고 Shift+Tab 은 밖으로 나가지 않음(못 누르는 옆 장의 ▶ 는 차례에 없음)', async (t) => {
  const list = [msg(1, film('v')), msg(2, pic('a')), msg(3, film('w'))];
  const v = await opened(t, list, [list[1], list[1].meta.files[0]]);
  const plays = v.m.doc.querySelectorAll('.video-play');
  assert.equal(plays.length, 2, '앞뒤가 모두 동영상');
  const next = v.one('.shot-turn.next'); // 머리 줄이 위라 넘기는 단추가 마지막
  next.focus();
  assert.equal(await v.key('Tab'), true);
  assert.equal(v.m.doc.activeElement, v.one('.preview-head').querySelector('button'), '마지막 → 처음');
  assert.equal(await v.key('Tab', { shiftKey: true }), true);
  assert.equal(v.m.doc.activeElement, next, '처음 → 마지막');
  v.one('[data-autofocus]').focus();
  assert.equal(await v.key('Tab'), false, '그 사이는 브라우저의 차례');
});

test('위에 뜬 창(설정·단축키)에 초점이 있으면 ←·→ 는 그 창의 것: 아래 사진이 넘어가지 않음', async (t) => {
  const list = [1, 2, 3].map((i) => msg(i, pic(`p${i}`)));
  const v = await opened(t, list, [list[1], list[1].meta.files[0]]);
  const other = v.m.doc.createElement('button');
  v.m.doc.body.appendChild(other);
  other.focus();
  assert.equal(await v.key('ArrowRight'), false, '글쇠를 막지도 않음');
  assert.match(v.name(), /^p2/);
  v.m.doc.activeElement = v.m.doc.body;
  await v.key('ArrowRight');
  assert.match(v.name(), /^p3/, '초점이 어디에도 없으면 이 창의 것');
});

test('끝에서 넘기려 했는데 받지 못하면 있는 오류 글로 짧게 알리고, 미리 받다 실패한 것은 조용함', async (t) => {
  const list = [msg(5, pic('a')), msg(6, pic('b'))];
  const v = await opened(t, list, [list[0], list[0].meta.files[0]], { more: { prev: true, next: false }, api: async () => { throw new Error('연결하지 못했어요.'); } });
  assert.deepEqual([v.calls.length, v.toasts], [1, []]);
  await v.key('ArrowLeft');
  assert.deepEqual([v.calls.length, v.toasts, v.isOpen()], [2, [['연결하지 못했어요.', null, 'error']], true]);
});

test('글 480개가 넘는 채널: 첫 사진을 열고 옛 사진으로 넘겨 본 뒤 닫아도 대화의 글 목록과 초점이 그대로이고, 옛 글은 한 쪽씩만 부름', async (t) => {
  const all = Array.from({ length: 700 }, (_, i) => (i % 10 ? { id: i + 1, meta: {} } : msg(i + 1, pic(`p${i + 1}`))));
  const list = Object.freeze(all.slice(200)); // 대화가 500개를 들고 있음
  const api = async (_m, path) => { const before = Number(/before=(\d+)/.exec(path)[1]); const page = all.filter((x) => x.id < before).slice(-100); return { messages: page, hasMore: page[0].id > 1 }; };
  const v = await opened(t, list, [list[0], list[0].meta.files[0]], { more: { prev: true, next: false }, api });
  assert.deepEqual([v.calls, v.pages()], [['/api/rooms/1?before=201&limit=100'], ['data:full-p191', 'data:full-p201*', 'data:full-p211']], '연 것만으로는 한 쪽까지');
  for (let i = 0; i < 6; i += 1) await v.key('ArrowLeft');
  assert.deepEqual([v.name().split(' ')[0], v.calls.length, list.length], ['p141.jpg', 1, 500]);
  await v.press(v.one('[data-autofocus]'));
  assert.deepEqual([v.isOpen(), v.focused()], [false, 'cell']);
  await v.open(list[10], list[10].meta.files[0]);
  assert.equal(v.calls.length, 2, '다시 열면 그 자리의 앞만 새로');
});

test('사진을 연 채 다른 스레드로 옮겼다 돌아와도 창이 다시 뜨지 않음', async (t) => {
  const list = [msg(1, pic('a')), msg(2, pic('b'))];
  const v = await opened(t, list, [list[0], list[0].meta.files[0]]);
  await v.move('thread:2', [msg(5, pic('z'))]);
  assert.equal(v.isOpen(), false);
  await v.move('room:1', list);
  assert.equal(v.isOpen(), false);
});

test('스페이스: 틀어 둔 동영상을 멈추고 다시 틀며 창은 닫히지 않음. 아직 틀지 않은 것은 틀고, Tab 으로 고른 단추에서는 그 단추를 누름', async (t) => {
  const list = [msg(1, film('v')), msg(2, film('w')), msg(3, pic('a'))];
  const v = await opened(t, list, [list[0], list[0].meta.files[0]]);
  const video = v.one('video');
  assert.equal(v.m.doc.activeElement, video, '틀면 초점이 동영상으로');
  const did = [];
  Object.assign(video, { paused: false, pause() { this.paused = true; did.push('멈춤'); }, play() { this.paused = false; did.push('재생'); return Promise.resolve(); } });
  assert.equal(await v.key(' ', { target: video }), true, '브라우저가 한 번 더 하지 않음');
  assert.equal(await v.key(' ', { target: video, repeat: true }), true);
  v.one('[data-autofocus]').focus();
  assert.equal(await v.key(' ', { target: v.one('[data-autofocus]') }), true, '저절로 온 초점이면 [닫기]를 누르지 않음');
  assert.deepEqual([did, v.isOpen()], [['멈춤', '재생'], true]);
  await v.key('Tab');
  v.one('[data-autofocus]').focus();
  assert.equal(await v.key(' ', { target: v.one('[data-autofocus]') }), false, '고른 단추는 그 단추의 일');
  await v.key('ArrowRight');
  assert.deepEqual(v.pages()[1], '▶*');
  let clicked = 0;
  v.one('.preview-look').childNodes.find((x) => x.className === 'video-play').click = () => { clicked += 1; };
  assert.equal(await v.key(' '), true);
  assert.equal(clicked, 1);
  await v.key('ArrowRight');
  assert.equal(await v.key(' '), false, '사진에서는 지금처럼');
});

test('넘길 것이 하나도 없으면 그림에 맞춘 창, 옛 글에 더 있을 수 있으면 넓은 창과 [이전]', async (t) => {
  const list = [msg(1, pic('a'))];
  const v = await opened(t, list, [list[0], list[0].meta.files[0]]);
  assert.deepEqual([v.one('.modal').className.includes('turning'), v.one('.shot-turn')], [false, null]);
  await v.draw([...list, msg(2, pic('b'))]);
  assert.equal(v.one('.modal').className.includes('turning'), true, '보는 사이 하나 더 오면 넓힘');
  await v.draw(list);
  assert.equal(v.one('.modal').className.includes('turning'), true, '넓힌 창은 줄이지 않음');
});
test('옛 글에 더 있을 수 있으면 처음부터 넓은 창', async (t) => {
  const list = [msg(9, pic('a'))];
  const v = await opened(t, list, [list[0], list[0].meta.files[0]], { more: { prev: true, next: false }, api: async () => ({ messages: [{ id: 1, meta: {} }], hasMore: true }) });
  assert.deepEqual([v.one('.modal').className.includes('turning'), !!v.one('.shot-turn.prev'), !!v.one('.shot-turn.next')], [true, true, false]);
});

test('스타일: 창과 단추의 자리는 장마다 같고, 칸 사이와 멈추는 규칙은 넘기는 줄의 값과 같음', () => {
  const css = read('src/styles.css');
  assert.match(css, /\.modal\.preview\.turning:is\([^)]*\.k-image[^)]*\) \{ width: min\(1280px, 100%\); height: min\(960px, 100%\); \}/);
  assert.match(css, new RegExp(`\\.turning \\.shot-strip \\{ display: flex; gap: ${GAP}px;[^}]*scroll-snap-type: x mandatory;`));
  assert.match(css, /\.turning \.shot-page \{[^}]*scroll-snap-stop: always;/);
  for (const f of ['Room', 'ThreadPanel']) assert.match(read(`src/components/${f}.jsx`), /\{shotWindow\}/, '창은 메시지 줄이 아니라 대화에');
});

test('Mac 모아보기: 보던 사진이 지워지면 바로 다시 모아 옆 장으로, 읽지 못한 것과는 가림. 마지막 것이면 닫음', async (t) => {
  const { ShelfSection } = await server.ssrLoadModule('/src/components/InfoPanel.jsx');
  const m = await mountMini(t, act);
  const kept = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame, image: globalThis.Image };
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  t.after(() => { globalThis.requestAnimationFrame = kept.raf; globalThis.cancelAnimationFrame = kept.caf; globalThis.Image = kept.image; });
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  m.doc.contains = (x) => m.doc.body.contains(x);
  const ears = new Set();
  const row = (id) => ({ id, threadId: null, authorName: '이동료', createdAt: '2026-12-05T03:00:00Z', files: [pic(`s${id}`)], links: [] });
  let rows = [3, 2, 1].map(row);
  let broken = false;
  m.view.room = {
    onEvent: (fn) => { ears.add(fn); return () => ears.delete(fn); }, api: async () => ({}),
    roomShelf: async () => { if (broken) throw new Error('못 읽음'); return { rows, filling: false }; }, fileImage: async (_r, id) => `data:${id}`,
  };
  const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
  await m.render(h(ShelfSection, { room: { id: 1 }, version: '1', open: true, onToggle() {}, onOpenMessage() {}, onToast() {} }));
  await wait();
  const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
  await act(async () => props(m.doc.querySelectorAll('.shelf-open')[1]).onClick({ detail: 1 }));
  await wait();
  const name = () => m.doc.querySelector('.image-name')?.textContent.split(' · ').slice(0, 2).join(' · ');
  const lose = async (id) => { rows = rows.filter((r) => r.id !== id); await act(async () => { for (const fn of [...ears]) fn({ type: 'event', roomId: 1, event: 'message.updated', data: { id, deleted: true } }); }); await wait(); };
  assert.equal(name(), 's2.jpg · 2 / 3');
  await lose(2);
  assert.equal(name(), 's3.jpg · 1 / 2');
  broken = true;
  await lose(1);
  assert.equal(name(), 's3.jpg · 1 / 2');
  broken = false;
  await lose(3);
  assert.equal(name(), undefined);
});

test('넘기는 창의 동영상: 남는 자리는 검게(재생 막대의 어두운 바탕 반대쪽에 흰 줄이 남지 않게)', () => {
  assert.match(read('src/styles.css'), /\.turning \.shot-page :is\(\.preview-video, \.preview-look\) \{[^}]*background: #000;/);
});
