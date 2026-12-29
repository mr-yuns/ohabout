// 대화의 사진 묶음과 넘겨 보는 차례(소유자 결정 D-27). 두 앱이 함께 쓰는 규칙(src/lib/shots.js, src/ui/shots.css)과 Mac 의 모양.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { around, groupShots, shotsOf, videoTime } = await server.ssrLoadModule('/src/lib/shots.js');
const { MessageFiles } = await server.ssrLoadModule('/src/components/Attach.jsx');
const { readFileView } = await server.ssrLoadModule('/src/components/FilePreview.jsx');
const { roomFiles } = await server.ssrLoadModule('/src/lib/fileSource.js');
const { threadFileBook } = await server.ssrLoadModule('/src/lib/threadFiles.js');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const pic = (id, more) => ({ id, name: `${id}.jpg`, image: true, w: 40, h: 30, size: 10, ...more });
const film = (id) => ({ id, name: `${id}.mp4`, mime: 'video/mp4', size: 10 });
const doc = (id) => ({ id, name: `${id}.pdf`, mime: 'application/pdf', size: 10 });

test('묶음: 사진·동영상이 둘 이상일 때만, 다른 파일은 따로, 칸의 모양은 장수로만', () => {
  assert.equal(groupShots([pic('a'), doc('b')]).shots, null);
  assert.deepEqual(groupShots([pic('a'), doc('b')]).rest.map((f) => f.id), ['a', 'b']);
  const mixed = groupShots([doc('b'), pic('a'), film('v')]);
  assert.deepEqual([mixed.name, mixed.shots.map((f) => f.id), mixed.rest.map((f) => f.id)], ['shots n2', ['a', 'v'], ['b']]);
  assert.equal(groupShots(Array.from({ length: 9 }, (_, i) => pic(`p${i}`))).name, 'shots n6');
  assert.deepEqual([videoTime(33), videoTime(3723), videoTime(0)], ['0:33', '1:02:03', '0:00']);
  // 배치 규칙은 한 파일에만
  assert.match(read('../src/ui/shots.css'), /\.shots\.n5 > div:nth-child\(-n \+ 2\) \{ grid-column: span 3; \}/);
  for (const other of ['../src/styles.css', '../../mobile/src/ui/fileList.css', '../../mobile/src/mobile.css']) assert.doesNotMatch(read(other), /\.shots\.n\d/);
});

test('넘겨 보는 차례: 대화에 보이는 차례 그대로, 지운 글·볼 수 없는 글·열쇠가 오지 않은 글·보내는 중인 글은 건너뜀', () => {
  const room = { api: () => new Promise(() => {}), onEvent: (fn) => { room.hear = fn; } };
  const copy = { id: 9, roomId: 7, authorId: 1, createdAt: 'x', body: '파일 1개', meta: { fromThread: 3, threadFiles: { reply: 8, files: [pic('t')] } } };
  const list = [
    { id: 1, meta: { files: [pic('a'), doc('d'), film('v')] } },
    { id: 2, deleted: true, meta: { files: [pic('x')] } },
    { id: 3, locked: 'pending', meta: {} },
    { id: 4, concealed: true, blockedByViewer: true, meta: { files: [pic('x')] } },
    { id: 6, meta: { files: [pic('b')] } },
    { id: 5, meta: { files: [pic('c')] } }, // 답장은 원문 아래에 보여 번호 차례와 다를 수 있음
    copy,
    { cid: 'c', pending: 'sending', meta: { files: [pic('x')] } },
  ];
  const keys = () => shotsOf(list, { room }).map((x) => x.key);
  assert.deepEqual(keys(), ['1:a', '1:v', '6:b', '5:c', '9:t']);
  threadFileBook(room).ask(copy);
  room.hear({ type: 'event', roomId: 7, event: 'message.updated', data: { id: 8, deleted: true } });
  assert.deepEqual(keys(), ['1:a', '1:v', '6:b', '5:c'], '답글이 지워진 사본의 사진');
});

test('앞뒤 찾기: 보는 사이 그 글이 지워지거나 목록에서 밀려나도 바로 앞뒤로 이어짐', () => {
  const list = shotsOf([1, 2, 3, 4].map((id) => ({ id, meta: { files: [pic(`p${id}`)] } })));
  const pick = (r) => [r.at, r.prev?.key ?? null, r.next?.key ?? null];
  assert.deepEqual(pick(around(list, '2:p2')), [1, '1:p1', '3:p3']);
  assert.deepEqual(pick(around(list, '1:p1')), [0, null, '2:p2']);
  const left = list.filter((x) => x.key !== '2:p2');
  assert.deepEqual(pick(around(left, '2:p2')), [-1, '1:p1', '3:p3']);
  assert.deepEqual(pick(around(left, '9:zz')), [-1, '4:p4', null]);
  assert.deepEqual(pick(around([], '2:p2')), [-1, null, null]);
  // 모아보기는 새것부터
  const down = [...list].reverse();
  assert.deepEqual(pick(around(down, '3:p3', true)), [1, '4:p4', '2:p2']);
  assert.deepEqual(pick(around(down.filter((x) => x.key !== '3:p3'), '3:p3', true)), [-1, '4:p4', '2:p2']);
  // 한 장만 남아 차례를 목록에서 알 수 없어도 앞뒤가 바뀌지 않음
  assert.deepEqual(pick(around(down.slice(3), '3:p3', true)), [-1, null, '1:p1']);
  assert.deepEqual(pick(around(list.slice(0, 1), '3:p3')), [-1, '1:p1', null]);
});

/** 넘겨 보기 훅을 그려 놓고 지금 값을 봐요 */
async function turning(t, first) {
  const { fakePage } = await import('../../mobile/test/support/dom.mjs');
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useShotTurn } = await server.ssrLoadModule('/src/lib/useShotTurn.js');
  let end = () => {};
  t.after(() => end()); // 가짜 화면을 거두기 전에
  const doc = fakePage(t);
  const root = createRoot(doc.createElement('div'));
  end = () => act(async () => root.unmount());
  const out = {};
  const Probe = (p) => { Object.assign(out, useShotTurn(p)); return null; };
  const draw = (p) => act(async () => root.render(React.createElement(Probe, p)));
  await draw(first);
  return { out, draw, act, keys: () => [out.prev?.key ?? null, out.now.key, out.next?.key ?? null] };
}
const shots = (...ids) => shotsOf(ids.map((id) => ({ id, meta: { files: [pic(`p${id}`)] } })));

test('넘겨 보기: 앞뒤로 옮기고, 전체 수는 양쪽 끝을 다 받았을 때만 적어요', async (t) => {
  const list = shots(1, 2, 3);
  const v = await turning(t, { start: list[1], list, ends: {} });
  assert.deepEqual([v.keys(), v.out.nth], [['1:p1', '2:p2', '3:p3'], '2 / 3']);
  await v.act(async () => v.out.go(1));
  assert.deepEqual([v.keys(), v.out.nth], [['2:p2', '3:p3', null], '3 / 3']);
  await v.act(async () => v.out.go(1));
  assert.equal(v.out.now.key, '3:p3', '끝에서는 그대로');
  await v.draw({ start: list[1], list, ends: { prev: async () => false } });
  assert.equal(v.out.nth, '', '앞에 더 있을 수 있으면 적지 않음');
  // 목록에서 밀려나기만 했으면 보던 것은 그대로이고 앞뒤로 이어져요
  await v.draw({ start: list[1], list: shots(1, 2), ends: {} });
  assert.deepEqual([v.keys(), v.out.nth], [['2:p2', '3:p3', null], '']);
});

test('넘겨 보기: 끝이 가까워지면 장마다 한 쪽만, 끝에서 더 넘기려 하면 사진이 나올 때까지 다섯 쪽, 못 받으면 바로 멈춰요', async (t) => {
  const settle = (v) => v.act(async () => { for (let i = 0; i < 30; i++) await null; });
  let calls = 0;
  const none = async () => { calls += 1; return true; };
  const list = shots(5, 6, 7, 8);
  const v = await turning(t, { start: list[3], list, ends: { prev: none } });
  await settle(v);
  assert.equal(calls, 0, '끝이 멀면 부르지 않음');
  await v.act(async () => v.out.go(-1));
  await v.act(async () => v.out.go(-1));
  await settle(v);
  assert.deepEqual([calls, v.out.can.prev], [1, true]);
  await v.act(async () => v.out.go(-1));
  await settle(v);
  assert.deepEqual([v.keys()[1], calls], ['5:p5', 2]);
  await v.act(async () => v.out.more(-1));
  await settle(v);
  assert.equal(calls, 7, '끝을 한 번 더 끌면 다섯 쪽까지');
  let fails = 0;
  const told = [];
  const onFail = (e) => told.push(e.message);
  await v.draw({ start: list[3], list, onFail, ends: { prev: async () => { fails += 1; throw new Error(`끊김 ${fails}`); } } });
  await v.act(async () => v.out.go(-1));
  await settle(v);
  assert.deepEqual([fails, v.out.seeking, told], [1, 0, ['끊김 1']], '못 받으면 되풀이하지 않고 한 번 알림');
  await v.act(async () => v.out.more(-1));
  await settle(v);
  assert.deepEqual(told, ['끊김 1', '끊김 2'], '끌어서 넘기려 한 것도');
  await v.draw({ start: list[3], list, onFail, ends: { prev: async () => false } });
  await v.act(async () => v.out.go(-1));
  await settle(v);
  assert.equal(told.length, 2, '늦은 답을 버린 것은 오류가 아님');
  // 끌었으면 받아 두기만, 단추로 넘기려 했으면 나온 사진으로 바로
  for (const [ask, now] of [['more', '5:p5'], ['go', '3:p3']]) {
    let came;
    await v.draw({ start: list[3], list, ends: { prev: () => new Promise((r) => { came = r; }) } });
    await v.act(async () => { v.out[ask](-1); v.out[ask](-1); });
    assert.equal(v.out.seeking, -1);
    await v.draw({ start: list[3], list: [...shots(3), ...list], ends: {} });
    await v.act(async () => came(true));
    await settle(v);
    assert.deepEqual([v.keys()[1], v.out.seeking], [now, 0], ask);
  }
});

const source = () => ({ ...roomFiles(7), thumb: () => new Promise(() => {}), look: () => new Promise(() => {}) });
const draw = (files, more = {}) => renderToStaticMarkup(React.createElement(MessageFiles, { files, messageId: 1, source: source(), ...more }));

test('Mac: 사진 여러 장은 한 묶음, 받는 중에도 칸 수가 같고 이름은 화면 읽기에만', () => {
  const html = draw([pic('a'), pic('b'), pic('c'), doc('d')]);
  assert.match(html, /<div class="shots n3">/);
  assert.equal(html.match(/class="att-image tile"/g).length, 3);
  assert.match(html, /class="file-chip"[^>]*>.*d\.pdf/);
  assert.match(html, /aria-label="[^"]*a\.jpg[^"]*"/);
  assert.doesNotMatch(html, />a\.jpg</);
  assert.match(html, /<\/div><\/div><button class="file-chip"/, '다른 파일은 묶음 밖에');
  const css = read('../src/styles.css');
  assert.match(css, /\.attachments:has\(> \.shots\) \{ flex-flow: column nowrap; \}/, '다른 파일은 묶음 아래 줄에');
  assert.match(css, /\.attachments \{ --shots-w: 360px;/, '한 장·묶음·동영상의 가장 넓은 폭이 같음');
  assert.match(css, /\.att-image \{[^}]*max-width: min\(360px, 100%\);/);
  assert.doesNotMatch(css, /\.video-card \{ width/);
});

test('Mac: 보내는 중·보내지 못한 글도 같은 묶음이고 누를 수 없음', () => {
  for (const pending of ['sending', 'failed']) {
    const html = draw([pic('a'), film('v')], { pending });
    assert.match(html, /<div class="shots n2">/);
    assert.equal(html.match(/disabled=""/g).length, 2);
  }
});

test('Mac: 동영상은 재생 표시와 크기(길이를 알면 길이)가 있는 칸, 채널이 아닌 곳의 첨부는 지금처럼', () => {
  const html = draw([film('v')]);
  assert.match(html, /class="video-card"[^>]*aria-label="[^"]*v\.mp4[^"]*"/);
  assert.match(html, /class="video-play"/);
  const { shots: _s, ...agent } = source();
  const other = draw([pic('a'), pic('b'), film('v')], { source: { ...agent, key: 'ai:7' } });
  assert.doesNotMatch(other, /class="shots|video-card/);
});

test('Mac: 동영상 칸을 누르면 보기 창에서 틀 수 있는 내용으로 읽고, 동영상을 주지 않는 곳은 지금처럼 미리보기로', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const asked = [];
  const from = { ...source(), video: async (f) => { asked.push(f.id); return { bytes, mime: 'application/octet-stream' }; }, preview: async () => ({ kind: 'none' }) };
  const view = await readFileView({ id: 'v', name: 'v.mov' }, from);
  assert.deepEqual([view.kind, view.size, view.blob.type, view.blob.size, asked], ['video', 3, 'video/mp4', 3, ['v']], '종류를 모르는 옛 글의 동영상도');
  assert.equal((await readFileView(film('v'), { ...from, video: async () => ({ bytes, mime: 'video/quicktime' }) })).blob.type, 'video/quicktime');
  assert.equal((await readFileView(film('v'), { ...from, video: undefined })).kind, 'none');
  assert.equal((await readFileView(doc('d'), from)).kind, 'none');
  await assert.rejects(readFileView(film('v'), { ...from, video: async () => { throw new Error('끊김'); } }), /끊김/);
  // 화면이 만든 주소만 틀 수 있음(바깥 주소는 그대로 막힘)
  assert.match(read('../index.html'), /default-src 'self';[^"]*media-src 'self' blob:/);
});
