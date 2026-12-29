// 대화의 사진 자리(2026-12-22 QA MO-08·10): 보내는 중·받는 중·받은 뒤가 같은 부품·같은 크기이고, 들고 있는 사진은 다시 받지 않아요.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const revoked = [];
let seq = 0;
URL.createObjectURL = () => `blob:test-${++seq}`;
URL.revokeObjectURL = (url) => { revoked.push(url); };
const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { PICTURES_MAX, PICTURE_BYTES_MAX, clearPictures, holdPicture, keepPicture, pictureOf, pictureStats } = await server.ssrLoadModule('/src/ui/pictureCache.js');
const { clearPhotos } = await server.ssrLoadModule('/src/ui/parts.jsx');
const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
const blob = (size) => ({ size });
beforeEach(() => { clearPictures(); revoked.length = 0; });

test('사진 보관: 같은 첨부는 같은 주소, 넘치면 오래 보지 않은 것부터 버리고 그려진 것은 남김', () => {
  const first = keepPicture('a', blob(10));
  assert.equal(keepPicture('a', blob(99)), first, '이미 있으면 그대로');
  assert.equal(pictureOf('a').url, first.url);
  assert.equal(pictureOf('none'), null);
  keepPicture('b', blob(10));
  const release = holdPicture(pictureOf('b'));
  pictureOf('a');
  for (let i = 0; i < PICTURES_MAX; i++) keepPicture(`n${i}`, blob(1));
  assert.equal(pictureStats().count, PICTURES_MAX);
  assert.ok(pictureOf('b'), '그려진 사진은 오래돼도 남음');
  assert.equal(pictureOf('a'), null);
  assert.ok(revoked.includes(first.url), '버린 사진의 주소는 지움');
  release();
  keepPicture('big', blob(PICTURE_BYTES_MAX));
  assert.deepEqual(pictureStats(), { count: 1, bytes: PICTURE_BYTES_MAX }, '크기 상한');
});

test('사진 보관: 그려진 것만으로 한도가 찬 뒤에 온 사진·한도보다 큰 한 장도 보이고, 화면이 사라지면 남지 않음', async () => {
  // 받자마자 붙드는 순서(Message.jsx ImagePreview)
  const show = (id, size) => { const entry = keepPicture(id, blob(size)); return { entry, release: holdPicture(entry) }; };
  const shown = (list) => list.every(({ entry }) => pictureOf(entry.id) === entry && !revoked.includes(entry.url));
  const many = Array.from({ length: PICTURES_MAX + 5 }, (_, i) => show(`m${i}`, 1));
  assert.ok(shown(many), '장수 한도를 넘어도 그려진 것은 모두 보임');
  many.forEach((x) => x.release());
  await null;
  assert.equal(pictureStats().count, PICTURES_MAX, '사라지면 한도까지만');
  clearPictures();
  const heavy = Array.from({ length: 12 }, (_, i) => show(`h${i}`, PICTURE_BYTES_MAX / 8));
  assert.ok(shown(heavy), '크기 한도를 넘어도 그려진 것은 모두 보임');
  heavy.forEach((x) => x.release());
  await null;
  assert.equal(pictureStats().bytes, PICTURE_BYTES_MAX);
  clearPictures();
  const big = show('big', PICTURE_BYTES_MAX + 1);
  assert.ok(shown([big]), '한도보다 큰 한 장');
  big.release();
  const next = holdPicture(big.entry); // 같은 장면에서 다른 줄이 이어 붙들면(보내는 중 줄 → 진짜 글) 그대로
  await null;
  assert.ok(shown([big]));
  next();
  await null;
  assert.deepEqual([pictureStats(), revoked.includes(big.entry.url)], [{ count: 0, bytes: 0 }, true]);
});

test('사진 보관: 빠르게 훑고 지나가도 쌓이지 않고, 아직 아무도 붙들지 않은 새 사진(방금 보낸 것)은 다음 사진이 올 때까지 남음', async () => {
  const steady = Array.from({ length: PICTURES_MAX }, (_, i) => holdPicture(keepPicture(`s${i}`, blob(1))));
  for (let i = 0; i < 100; i++) { holdPicture(keepPicture(`f${i}`, blob(1)))(); await null; }
  assert.deepEqual(pictureStats(), { count: PICTURES_MAX, bytes: PICTURES_MAX });
  const sent = keepPicture('sent', blob(1));
  assert.equal(pictureOf('sent'), sent);
  keepPicture('next', blob(1));
  assert.deepEqual([pictureOf('sent'), revoked.includes(sent.url), pictureStats().count], [null, true, PICTURES_MAX + 1]);
  steady.forEach((off) => off());
  await null;
  assert.equal(pictureStats().count, PICTURES_MAX);
});

test('사진 보관: 지워진 첨부와 로그아웃한 계정의 사진은 다시 그리지 않고, 주소는 줄이 사라질 때 지움', () => {
  const gone = keepPicture('g', blob(5));
  assert.equal(pictureOf('g', true), null);
  assert.deepEqual([revoked.includes(gone.url), pictureStats().count], [true, 0]);
  const seen = keepPicture('s', blob(5));
  const release = holdPicture(seen);
  assert.equal(pictureOf('s', true), null);
  assert.ok(!revoked.includes(seen.url), '아직 그려져 있으면 주소를 남김');
  release(); release();
  assert.deepEqual([revoked.filter((u) => u === seen.url).length, pictureStats()], [1, { count: 0, bytes: 0 }]);
  const mine = keepPicture('m', blob(5));
  const hold = holdPicture(mine);
  clearPhotos(); // 로그아웃·계정 바꿈(MobileApp)
  assert.equal(pictureOf('m'), null);
  assert.ok(!revoked.includes(mine.url));
  hold();
  assert.ok(revoked.includes(mine.url));
});

const room = { epoch: 1, on: () => () => {}, off() {}, api: async () => ({}), content: { deletedFiles: new Set() } };
const draw = (m) => renderToStaticMarkup(React.createElement(Message, { m, room, roomId: 7, me: { id: 1, name: '나주인' }, names: [], byId: new Map(), people: new Map(), onMenu() {}, onFile() {}, onReact() {}, onThread() {} }));
const base = { id: null, cid: 'c1', roomId: 7, kind: 'chat', authorId: 1, authorName: '나주인', createdAt: '2026-12-22T01:00:00.000Z', reactions: [], body: 'a.jpg' };
const files = [{ id: 'p1', name: 'a.jpg', size: 10, image: true, w: 3000, h: 2000 }, { id: 'p2', name: 'b.png', size: 10, image: true, w: 120, h: 90 }, { id: 'p3', name: 'c.pdf', size: 10, image: false }];
const list = (html) => html.match(/<ul class="files">.*?<\/ul>/)[0];

test('스레드 답글을 채널에도 올린 사본: 답글의 사진·파일을 그대로 그리고, 답글이 지워지면 함께 사라짐', async () => {
  const { threadFileBook } = await server.ssrLoadModule('@app/lib/threadFiles.js');
  let hear;
  const linked = { ...room, api: async () => ({ message: { id: 58, authorId: 1, threadId: 41 } }), on: (_name, fn) => { hear = fn; } };
  const paint = (m) => renderToStaticMarkup(React.createElement(Message, { m, room: linked, roomId: 7, me: { id: 1, name: '나주인' }, names: [], byId: new Map(), people: new Map(), onMenu() {}, onFile() {}, onReact() {}, onThread() {} }));
  for (const authorId of [1, 2]) {
    const copy = { ...base, id: 60 + authorId, authorId, body: '파일 3개', l10n: { key: 'notes.files.count', params: { n: 3 } }, meta: { fromThread: 41, fromThreadFiles: 3, threadFiles: { reply: 58, files } } };
    const words = { ...copy, id: 70 + authorId, body: '봐 주세요', l10n: undefined };
    const plain = paint({ ...base, id: 60 + authorId, authorId, body: 'a.jpg', meta: { files } });
    assert.equal(list(paint(copy)), list(plain), '제 파일을 붙인 글과 같은 모양');
    assert.doesNotMatch(paint(copy), /파일 3개/);
    for (const m of [copy, words]) threadFileBook(linked).ask(m);
    hear({ type: 'event', roomId: 7, event: 'message.updated', data: { id: 58, deleted: true } });
    assert.match(paint(copy), /삭제된 메시지/);
    assert.doesNotMatch(paint(copy), /파일 3개|class="files"/);
    assert.match(paint(words), /봐 주세요/);
    assert.doesNotMatch(paint(words), /class="files"|삭제된/);
  }
});

test('보내는 중 줄의 사진도 진짜 글과 같은 칸이고, 방금 올린 사진은 첫 장면부터 그림', () => {
  const kept = keepPicture('p1', blob(5));
  // 사진 둘은 한 묶음(FileList.jsx), 하나면 사진 모양대로 칸을 잡음
  for (const m of [{ pending: 'sending' }, { id: 11 }]) {
    const one = list(draw({ ...base, ...m, meta: { files: [files[1], files[2]] } }));
    assert.match(one, /class="image-preview sized" style="--w:120px;--h:90px;--r:1.333"/);
    assert.match(one, /aria-label="이미지 b\.png, 크게 보기"/, '이름은 화면 읽기에 그대로');
    assert.doesNotMatch(one, />b\.png</, '사진 아래에는 이름을 적지 않음(D-27)');
    assert.match(one, />c\.pdf</, '사진이 아닌 파일의 이름은 그대로');
  }
  const waiting = list(draw({ ...base, pending: 'sending', meta: { files } }));
  const real = list(draw({ ...base, id: 11, meta: { files } }));
  for (const html of [waiting, real]) {
    assert.match(html, /<div class="shots n2">/);
    assert.equal(html.match(/class="image-preview tile"/g).length, 2);
    assert.ok(html.includes(`<img src="${kept.url}"`), '들고 있는 사진은 바로');
  }
  assert.equal(waiting.match(/<button[^>]*class="image-preview tile"[^>]*disabled=""/g).length, 2, '보내는 중에는 누르지 않음');
  assert.match(waiting, /class="file-card pending"/);
  assert.doesNotMatch(real, /disabled=""|file-card pending/);
  assert.doesNotMatch(waiting, /image-preview-state sk/, '보내는 중에는 받는 중 표시를 두지 않음');
  assert.match(real, /image-preview-state sk/);
});

test('옛 글(가로세로 없음)도 받기 전과 뒤가 같은 칸', () => {
  assert.match(list(draw({ ...base, id: 12, meta: { files: [{ id: 'q', name: 'old.jpg', image: true, size: 1 }] } })), /<button type="button" class="image-preview" aria-label/);
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  const rule = css.match(/\n\.image-preview \{([^}]*)\}/)[1];
  assert.match(rule, /width: 246px; max-width: 100%;/, '내용(그림)이 아니라 정해 둔 너비, 여러 장 묶음과 같은 폭');
  assert.match(readFileSync(new URL('../../app/src/ui/shots.css', import.meta.url), 'utf8'), /\.shots \{[^}]*width: var\(--shots-w, 246px\); max-width: 100%;/);
  assert.match(css, /\.image-preview:not\(\.sized\) > img \{ object-fit: cover; \}/, '크기를 모르면 칸을 꽉 채움(받은 뒤 칸이 바뀌지 않게)');
  assert.match(css, /\.files > li \{ max-width: 100%; \}/, '좁은 말풍선에서는 그 폭만큼(시각이 밀려나지 않음)');
  assert.match(css, /\.image-preview > img, \.image-preview > \.image-preview-state \{ width: 100%; aspect-ratio: 4 \/ 3; \}/);
});

test('그림 칸: 아주 작은 그림은 칸 가운데에 원래 크기로, 아주 긴 그림은 위쪽부터, 아주 넓은 그림은 가운데를 보임', async () => {
  const { pictureBox } = await server.ssrLoadModule('/src/ui/imagePreview.js');
  assert.equal(pictureBox({ name: 'old.jpg' }), null, '크기를 모르는 옛 글은 보통 칸');
  assert.equal(pictureBox({ w: 10, h: 0 }), null);
  assert.deepEqual(pictureBox({ w: 16, h: 16 }), { cut: '', style: { '--w': '16px', '--h': '16px', '--r': 1 } });
  assert.deepEqual(pictureBox({ w: 1170, h: 2532 }), { cut: '', style: { '--w': '1170px', '--h': '2532px', '--r': 0.462 } }, '폰 화면 사진은 통째로');
  assert.deepEqual(pictureBox({ w: 1080, h: 9000 }), { cut: 'long', style: { '--w': '1080px', '--h': '9000px', '--r': 0.4 } });
  assert.equal(pictureBox({ w: 40, h: 600 }).cut, '', '좁은 그림은 늘려 자르지 않음');
  assert.equal(pictureBox({ w: 2400, h: 480 }).cut, '', '넓은 표도 끝까지(높이 48 까지)');
  assert.equal(pictureBox({ w: 4000, h: 400 }).cut, 'wide');
  assert.equal(pictureBox({ w: 900, h: 20 }).cut, '', '낮은 그림은 늘려 자르지 않음');
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /\.image-preview\.sized \{ width: clamp\(120px, min\(var\(--w\), 300px \* var\(--r\)\), 246px\); \}/);
  assert.match(css, /\.image-preview img \{ display: block; height: auto; object-fit: scale-down; \}/, '늘려 흐리게 하지 않음');
});
