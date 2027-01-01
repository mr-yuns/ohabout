// ＋ 단추의 사진 판(D-13, LEAD-UI-03·04·05): 최근 사진을 보이는 만큼만 읽고, 고른 것만 가져와 채널은 바로 보내고 에이전트는 입력칸에 담아요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const server = await createServer({ root: root.pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { photoList, picks, thumbs, windowOf } = await server.ssrLoadModule('/src/ui/photoStore.js');
const { photoLibrary, canListPhotos } = await server.ssrLoadModule('/src/bridge/recentPhotos.js');
const { photoItem, uploadItem } = await server.ssrLoadModule('/src/ui/photoPost.js');
const { VideoCard } = await server.ssrLoadModule('/src/ui/FileList.jsx');
const { videoAttachment, videoTime, readLook, renameLook } = await server.ssrLoadModule('/src/ui/videoLook.js');
const { clearPictures, keepPicture, pictureOf, renamePicture } = await server.ssrLoadModule('/src/ui/pictureCache.js');
const { default: FileList } = await server.ssrLoadModule('/src/ui/FileList.jsx');
const { viewKind, default: FileViewer } = await server.ssrLoadModule('/src/ui/FileViewer.jsx');
const rest = () => new Promise((r) => { setTimeout(r, 0); });
const swift = read('ios/App/App/OhaboutPhotosPlugin.swift');

test('보이는 만큼만: 사진이 5만 장이어도 그리는 칸 수는 같고, 목록은 쪽으로만 읽음', async () => {
  const at = (offset, count) => windowOf({ offset, view: 700, step: 136, lanes: 3, count });
  assert.deepEqual(at(0, 50000), [0, 33]);
  const [a, b] = at(136 * 9000, 50000);
  assert.ok(a <= 27000 && b > 27015 && b - a <= 60, `${a}~${b}`);
  assert.deepEqual(at(136 * 16666, 50000).at(-1), 50000);
  assert.deepEqual(windowOf({ offset: 0, view: 0, step: 10, count: 9 }), [0, 0]);
  const calls = [];
  const list = photoList({ list: async (album, from, count) => { calls.push([album, from, count]); return { total: 50000, items: Array.from({ length: count }, (_, i) => ({ id: `p${from + i}` })) }; } });
  list.open('');
  await rest();
  assert.equal(list.total(), 50000);
  list.want(27000, 27060);
  list.want(27000, 27060);
  await rest();
  assert.deepEqual(calls, [['', 0, 120], ['', 27000, 120]]);
  assert.equal(list.at(27059).id, 'p27059');
  assert.equal(list.at(500), null, '보지 않은 쪽은 받지 않음');
});

test('목록: 앨범을 바꾼 뒤 늦게 온 옛 답은 버리고, 사진이 바뀌면 보던 칸을 비우지 않고 갈아 끼움', async () => {
  let give;
  const slow = photoList({ list: (album, from) => (album === 'a' ? new Promise((r) => { give = r; }) : Promise.resolve({ total: 1, items: [{ id: `${album}${from}` }] })) });
  slow.open('a');
  slow.open('b');
  await rest();
  give({ total: 9, items: [{ id: 'old' }] });
  await rest();
  assert.deepEqual([slow.total(), slow.at(0).id], [1, 'b0']);
  let n = 1;
  const list = photoList({ list: async () => ({ total: n, items: Array.from({ length: n }, (_, i) => ({ id: `v${n}-${i}` })) }) });
  list.open('');
  await rest();
  n = 2;
  const again = list.refresh(0, 60);
  assert.equal(list.at(0).id, 'v1-0', '새 목록이 올 때까지 그대로');
  await again;
  assert.deepEqual([list.total(), list.at(0).id], [2, 'v2-0']);
  const bad = photoList({ list: async () => { throw new Error('x'); } });
  bad.open('');
  await rest();
  assert.deepEqual([bad.total(), bad.failed()], [0, true]);
});

test('작은 그림: 한 번에 몇 개씩만, 지나간 것은 만들지 않고, 오래 안 본 것부터 버림', async () => {
  const asked = [];
  const wait = new Map();
  const t = thumbs({ thumb: (id) => { asked.push(id); return new Promise((r) => wait.set(id, r)); } }, { jobs: 2, keep: 3 });
  t.want(['a', 'b', 'c', 'd']);
  assert.deepEqual(asked, ['a', 'b']);
  t.want(['x', 'y']); // 그사이 지나감
  let told = 0;
  t.on('a', () => { told += 1; });
  wait.get('a')('A');
  await rest();
  assert.deepEqual([asked, t.get('a'), told], [['a', 'b', 'x'], 'A', 1]);
  for (const id of ['b', 'x', 'y']) { wait.get(id)?.(id); await rest(); }
  assert.ok(!asked.includes('c') && !asked.includes('d'));
  t.want(['z', 'w']);
  for (const id of ['z', 'w']) { wait.get(id)(id); await rest(); }
  assert.equal(t.size(), 3);
  assert.equal(t.get('a'), 'A', '화면에 있는 것(구독 중)은 남김');
  t.stop();
  assert.equal(t.size(), 0);
});

const shot = (name) => ({ name });
const gate = () => { const jobs = new Map(); const dropped = []; return { jobs, dropped, source: { bring: (id, o) => new Promise((done, fail) => jobs.set(id, { done, fail, ...o })), drop: (id) => dropped.push(id) } }; };

test('고르기: 고른 차례 번호, 5개까지, 빼면 번호가 당겨지고 가져오던 것을 그침', async () => {
  const { jobs, dropped, source } = gate();
  const said = [];
  const p = picks(source, { limit: () => 2, max: 10, problem: (...a) => said.push(a) });
  p.toggle('a');
  p.toggle('b');
  assert.equal(p.toggle('c'), false);
  assert.deepEqual(said, [['limit', 'c']]);
  assert.deepEqual([p.of('a').n, p.of('b').n, p.of('c').n], [1, 2, 0]);
  jobs.get('b').onPart(0.5);
  assert.equal(p.of('b').part, 0.5);
  const same = p.of('b');
  jobs.get('a').onPart(0.4);
  assert.equal(p.of('b'), same, '다른 사진의 진행으로 이 칸을 다시 그리지 않음');
  p.toggle('a');
  assert.deepEqual([p.of('b').n, dropped, jobs.get('a').stopped()], [1, ['a'], true]);
  jobs.get('b').done(shot('B'));
  await rest();
  assert.deepEqual(await p.take(), [shot('B')]);
});

test('보내기를 누른 뒤에도 가져오는 중이면 기다렸다 보내고, 받지 못한 것은 그 사진에 남아 다시 받음', async () => {
  const { jobs, source } = gate();
  const said = [];
  const p = picks(source, { limit: () => 5, max: 10, problem: (code) => said.push(code) });
  p.toggle('a');
  p.toggle('b');
  const going = p.take();
  assert.equal(p.waiting(), true);
  jobs.get('a').done(shot('A'));
  jobs.get('b').fail(Object.assign(new Error('x'), { code: 'offline' }));
  assert.equal(await going, null, '하나라도 못 받으면 반만 보내지 않음');
  assert.deepEqual([p.of('b').state, p.waiting(), p.failed()], ['failed', false, true]);
  p.retry('b');
  assert.equal(p.of('b').state, 'getting');
  jobs.get('b').done(shot('B'));
  await rest();
  assert.deepEqual(await p.take(), [shot('A'), shot('B')]);
  p.toggle('big');
  jobs.get('big').fail(Object.assign(new Error('x'), { code: 'too_large' }));
  await rest();
  assert.deepEqual([said, p.of('big').n, p.count()], [['too_large'], 0, 2], '너무 큰 것은 고르기에서 빼고 알림');
});

test('판을 닫음: 기다리던 보내기가 그 자리에서 끝나고(뒤늦게 받아져도 보내지 않음) 받던 것도 멈춤. 내려가는 동안 고른 표시는 그대로', async () => {
  const { jobs, dropped, source } = gate();
  const p = picks(source, { limit: () => 5, max: 10 });
  p.toggle('a');
  p.toggle('b');
  jobs.get('a').done(shot('A'));
  await rest();
  let sent = 'waiting';
  const going = p.take().then((x) => { sent = x; });
  p.stop();
  await going;
  assert.equal(sent, null);
  jobs.get('b').done(shot('B'));
  await rest();
  assert.deepEqual([dropped, jobs.get('b').stopped(), p.of('a').n, p.of('b').n], [['b'], true, 1, 2]);
  assert.deepEqual([await p.take(), p.toggle('c'), p.count()], [null, false, 2], '내려가는 판을 눌러도 고르거나 보내지 않음');
  p.clear();
  assert.deepEqual([p.count(), dropped], [0, ['b']], '이미 멈춘 것을 뒤늦게 또 지우지 않음(그사이 연 판이 같은 사진을 받고 있을 수 있음)');
});

test('이미 담은 사진: 판을 다시 열면 골라진 것으로 보이고, 다시 누르면 바로 빠지며, 새로 고른 것만 담음', async () => {
  const { jobs, dropped, source } = gate();
  const first = picks(source, { limit: () => 5, max: 10 });
  first.toggle('a');
  first.toggle('b');
  jobs.get('a').done(shot('A'));
  jobs.get('b').done(shot('B'));
  await rest();
  const [A, B] = await first.take();
  first.clear();
  // 입력칸: 판에서 담은 둘과, 파일에서 고른 하나(어느 사진인지 몰라 표시하지 않음)
  let tiles = [{ key: 'k1', blob: A }, { key: 'k2', blob: B }, { key: 'k3', blob: shot('문서') }];
  const said = [];
  const p = picks(source, { limit: () => 4 - tiles.length, max: 10, added: tiles, remove: (key) => { tiles = tiles.filter((x) => x.key !== key); }, problem: (code) => said.push(code) });
  assert.deepEqual([p.of('a').n, p.of('b').n, p.count()], [1, 2, 0], '더 담을 것은 아직 없음');
  assert.equal(await p.take(), null);
  p.toggle('c');
  assert.deepEqual([p.of('c').n, p.count(), p.toggle('d'), said], [3, 1, false, ['limit']]);
  assert.equal(p.toggle('a'), true);
  assert.deepEqual([tiles.map((x) => x.key), p.of('a').n, p.of('b').n, p.of('c').n, dropped], [['k2', 'k3'], 0, 1, 2, []]);
  assert.equal(p.toggle('d'), true, '뺀 만큼 더 고를 수 있음');
  jobs.get('c').done(shot('C'));
  jobs.get('d').done(shot('D'));
  await rest();
  assert.deepEqual(await p.take(), [shot('C'), shot('D')]);
  const sheet = read('src/ui/PhotoSheet.jsx');
  assert.match(sheet, /added: how\.current\.added, remove: \(key\) => how\.current\.onRemove\(key\)/);
  assert.match(read('src/ui/Composer.jsx'), /added=\{files\} onRemove=\{removeFile\}/);
  assert.match(read('src/ui/HomeAi.jsx'), /added: attach\.files, onRemove: attach\.remove/);
});

test('판을 닫고 곧 다른 판을 열면 앞 판의 뒷정리가 새 판이 쓰는 목록·받기를 지우지 않음', () => {
  const src = read('src/ui/PhotoSheet.jsx');
  assert.match(src, /return \(\) => \{\n\s*mine\.picks\.stop\(\);/, '닫는 순간');
  assert.match(src, /^const using = new WeakMap\(\);/m, '판마다가 아니라 앱에서 하나');
  assert.match(src, /using\.set\(source, mine\);/);
  assert.match(src, /if \(using\.get\(source\) === mine\) \{ using\.delete\(source\); source\.close\(\); \}/);
});

test('가져오기: 조각으로 이어 받은 바이트 그대로, 그만두면 멈추고 다시 고른 것을 지우지 않음', async () => {
  const bytes = Uint8Array.from({ length: 900 * 1024 }, (_, i) => i % 251);
  const calls = [];
  const plugin = {
    addListener: async () => ({ remove() { calls.push('off'); } }),
    prepare: async (x) => { calls.push(['prepare', x.max]); return { name: 'IMG_1.jpeg', mime: 'image/jpeg', size: bytes.length }; },
    read: async ({ from, count }) => ({ data: Buffer.from(bytes.subarray(from, from + count)).toString('base64') }),
    release: async () => { calls.push('release'); },
  };
  const lib = photoLibrary(plugin);
  const file = await lib.bring('a', { max: 77 });
  assert.deepEqual([file.name, file.type, file.size], ['IMG_1.jpeg', 'image/jpeg', bytes.length]);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  assert.deepEqual(calls, [['prepare', 77], 'off', 'release'], '다 읽으면 임시 파일을 지움');
  calls.length = 0;
  await assert.rejects(lib.bring('a', { max: 1, stopped: () => true }), { code: 'cancelled' });
  assert.ok(!calls.includes('release'));
  assert.ok(!calls.some((c) => c[0] === 'prepare'), '이미 그만둔 것은 꺼내기를 시작하지 않음');
  assert.equal(canListPhotos(), false, '부품이 없는 곳에서는 사진 줄 없이');
});

test('보낼 줄의 사진: 누르자마자 그림이 보이는 줄, 올린 것은 다시 올리지 않고, 서버 번호로 바뀌어도 같은 그림', async () => {
  const png = new Uint8Array(33); // 가로 640 세로 480 PNG 머리
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 128, 0, 0, 1, 224]);
  const files = [new File([png], 'a.png', { type: 'image/png' }), new File([new Uint8Array(4)], 'b.mov', { type: 'video/quicktime' })];
  const request = ({ text, files: up, replyTo, clientId }) => ({ kind: 'chat', body: text, clientId, ...(up.length ? { files: up.map((x) => x.id) } : {}), ...(replyTo ? { meta: { replyTo: replyTo.id } } : {}) });
  const item = await photoItem({ files, request, roomId: 3, me: { id: 1, name: '나' }, replyTo: { id: 9 } });
  assert.equal(item.text, '파일 2개');
  assert.deepEqual([item.body.meta.replyTo, item.body.clientId], [9, item.cid], '실시간 글과 짝을 맞출 값');
  assert.deepEqual([item.files[0].w, item.files[0].h, item.files[0].image, item.files[1].image], [640, 480, true, false]);
  const url = pictureOf(item.files[0].id).url;
  const sent = [];
  let bad = true;
  const room = { epoch: 1, uploadFile: async (roomId, bytes, { name }) => { if (name === 'b.mov' && bad) throw new Error('끊김'); sent.push(name); return { id: `s-${name}` }; } };
  await assert.rejects(uploadItem(item, { room }), /끊김/);
  bad = false;
  let shown;
  const ready = await uploadItem(item, { room, onUp: (x) => { shown = x; } });
  assert.deepEqual(sent, ['a.png', 'b.mov'], '이미 올린 사진은 한 번만');
  assert.deepEqual(ready.body.files, ['s-a.png', 's-b.mov']);
  assert.deepEqual(shown.map((x) => x.id), ['s-a.png', 's-b.mov']);
  assert.equal(pictureOf('s-a.png').url, url);
  const { withoutLostReply } = await server.ssrLoadModule('@app/lib/outbox.js');
  const alone = await uploadItem(withoutLostReply({ ...item, code: 'reply_unavailable' }), { room });
  assert.deepEqual([alone.body.meta.replyTo, alone.body.files], [undefined, ['s-a.png', 's-b.mov']], '답장할 원문이 없어졌으면 원문 없이');
  clearPictures();
});

test('사진 묶음: 둘 이상이면 한 묶음, 하나나 파일은 지금처럼. 동영상은 재생 표시와 크기', () => {
  const card = (f, tile) => React.createElement('b', { className: tile ? 'tile' : '' }, f.name);
  const html = (files) => renderToStaticMarkup(React.createElement(FileList, { files, card }));
  const pic = (id) => ({ id, name: `${id}.png`, image: true });
  assert.match(html([pic(1), { id: 2, name: 'a.mp4' }, { id: 3, name: 'a.pdf' }]), /<div class="shots n2">.*<\/div><\/li><li><b class="">a\.pdf<\/b>/);
  assert.doesNotMatch(html([pic(1), { id: 3, name: 'a.pdf' }]), /shots/);
  assert.deepEqual([{ mime: 'video/quicktime' }, { name: 'IMG_1.MOV' }, { name: 'a.png' }].map(videoAttachment), [true, true, false]);
  assert.deepEqual([33, 62, 3723].map(videoTime), ['0:33', '1:02', '1:02:03']);
});

test('동영상(LEAD-UI-03): 보기 화면에서 틀고, 보내는 기기는 파일에서 첫 장면을 읽음', async () => {
  assert.deepEqual([viewKind('video/mp4', 'a.mp4'), viewKind('', 'IMG_1.MOV'), viewKind('video/quicktime')], ['video', 'video', 'video']);
  const html = renderToStaticMarkup(React.createElement(FileViewer, { file: { name: 'a.mp4', mime: 'video/mp4', loading: true }, onClose() {} }));
  assert.match(html, /class="viewer dark".*viewer-body video/);
  const src = read('src/ui/FileViewer.jsx');
  assert.match(src, /<video src=.* controls autoPlay playsInline/);
  assert.match(read('src/bridge/csp.js'), /media-src 'self' blob:/);
  let give;
  const reading = readLook('new-1', new Blob([]), () => new Promise((r) => { give = r; }));
  renameLook('new-1', 'real-1'); // 첫 장면을 읽는 사이에 다 올라감
  give({ poster: new Blob(['x']), seconds: 33 });
  await reading;
  assert.equal(pictureOf('look-real-1').seconds, 33);
  keepPicture('t', new Blob(['1']));
  renamePicture('t', 'u');
  assert.deepEqual([pictureOf('t'), pictureOf('u').id], [null, 'u']);
  clearPictures();
});

test('받은 동영상: 글에 담겨 온 첫 장면과 길이를 앱을 다시 켠 뒤에도 첫 장면부터 그리고, 없으면 재생 표시와 크기만', async () => {
  const saved = { p: '/9j/4AAQ', s: 33 };
  const card = (given) => renderToStaticMarkup(React.createElement(VideoCard, { f: { id: 'got-1', name: 'a.mp4', size: 2048 }, saved: given }));
  assert.match(card(null), /<em aria-hidden="true">2(\.0)? ?KB<\/em>/);
  assert.doesNotMatch(card(null), /<img/);
  clearPictures(); // 앱을 다시 켬
  assert.match(card(saved), /<img src="blob:[^"]*"[^>]*>.*<em aria-hidden="true">0:33<\/em>/);
  // 이 기기가 읽어 둔 더 또렷한 것이 있으면 그것을 두고, 올릴 때는 읽는 중인 것을 함께 기다림
  clearPictures();
  let give; let reads = 0;
  const slow = () => { reads += 1; return new Promise((r) => { give = r; }); };
  const [one, two] = [readLook('up-1', new Blob([]), slow), readLook('up-1', new Blob([]), slow)];
  give({ poster: new Blob(['또렷함']), seconds: 5, small: '/9j/AAAA' });
  assert.deepEqual([await one, await two, reads], [{ p: '/9j/AAAA', s: 5 }, { p: '/9j/AAAA', s: 5 }, 1]);
  assert.deepEqual(await readLook('up-1', new Blob([]), slow), { p: '/9j/AAAA', s: 5 });
  renameLook('up-1', 'got-1');
  const { url } = pictureOf('look-got-1');
  assert.ok(card(saved).includes(url));
  assert.equal(await readLook('up-2', new Blob([]), async () => null), null, '읽지 못하면 파일만');
  clearPictures();
  assert.match(read('src/ui/Message.jsx'), /<VideoCard f=\{f\} saved=\{room\.content\?\.lookOf\?\.\(f\.id\)\}/);
  assert.match(read('src/ui/Composer.jsx'), /look: videoAttachment\(f\.blob\) \? readLook\(f\.key, f\.blob\) : null/);
  assert.match(read('src/bridge/session.js'), /this\.content\.uploadFile\(roomId, bytes, \{ name, mime, look, seal, placeOk \}\)/);
});

test('iPhone 부품은 읽기만: 사진을 더하거나 고치거나 지우는 길도, 찍은 자리를 화면에 넘기는 길도 없음', () => {
  assert.doesNotMatch(swift, /performChanges|PHAssetChangeRequest|PHAssetCollectionChangeRequest|deleteAssets|CLLocation|\.location\b/);
  assert.doesNotMatch(swift + read('ios/App/App/OhaboutPhotoFile.swift') + read('ios/App/App/OhaboutVideoFit.swift'), /URLSession|print\(|NSLog|os_log|CAPLog/, '밖으로 보내거나 기록에 남기지 않음');
  assert.match(swift, /options\.isNetworkAccessAllowed = false/, '작은 그림은 기기에 있는 것으로만');
  // 위치 빼기는 OhaboutPhotoFile.swift 가 해요(실제 파일로 돌리는 시험은 photoFileNative.test.mjs): 거치지 않고 내보내는 길이 없음
  assert.match(swift, /guard let picture = PhotoFile\.picture\(data\) else \{ done\(\.failure\(\.failed\)\); return \}/);
  assert.match(swift, /session\.status == \.completed, !PhotoFile\.placed\(AVURLAsset\(url: url\)\)/);
  assert.equal(swift.match(/\.write\(to: /g).length, 1);
  assert.equal(swift.match(/if part > 0, part < 1 \{ got\.some = true \}/g).length, 2, '폰에 이미 있는 동영상이면 고리가 절반에서 시작하지 않음');
  assert.match(swift, /timeIntervalSince\(moved\.1\) > 30 \{ self\.export = nil; session\.cancelExport\(\); stuck\(\); return \}/, '바꾸기가 멈추면 [보내기]가 끝없이 돌지 않게');
  assert.doesNotMatch(swift, /copyItem|(?<!picture\.)\bdata\.write/);
  assert.match(swift, /removeItem\(at: Self\.folder\)/, '지난번에 남은 임시 파일');
  assert.match(read('ios/App/App/SceneDelegate.swift'), /registerPluginInstance\(OhaboutPhotosPlugin\(\)\)/);
  for (const file of [/OhaboutPhotosPlugin\.swift/g, /OhaboutPhotoFile\.swift/g, /OhaboutVideoFit\.swift/g]) assert.equal(read('ios/App/App.xcodeproj/project.pbxproj').match(file).length, 6);
  const plist = read('ios/App/App/Info.plist');
  assert.match(plist, /<key>PHPhotoLibraryPreventAutomaticLimitedAccessAlert<\/key>\s*<true\/>/, '일부만 허용이면 [더 선택]을 누를 때만 iOS 창');
  assert.match(plist, /<key>NSMicrophoneUsageDescription<\/key>/, 'LEAD-UI-04');
});

test('허용은 판을 열었을 때만 묻고, 앱을 켤 때나 채널에 들어갈 때는 묻지 않음', () => {
  const sheet = read('src/ui/PhotoSheet.jsx');
  assert.equal(sheet.match(/source\.ask\(\)/g).length, 1);
  assert.match(sheet, /if \(!open \|\| !able\) return undefined;\n\s*let live = true;[\s\S]{0,400}if \(s === 'ask'\) got\(await source\.ask\(\)\)/);
  for (const f of ['src/ui/MobileApp.jsx', 'src/ui/RoomScreen.jsx', 'src/ui/Composer.jsx', 'src/main.jsx']) assert.doesNotMatch(read(f), /phonePhotos|recentPhotos/, f);
  assert.doesNotMatch(sheet, /RetryButton/, '다시 받기는 그림만');
  // 어디서나 입력칸에 담기(2027-01-01 소유자 결정: 고르자마자 보내지 않음)
  assert.match(read('src/ui/Composer.jsx'), /<PhotoSheet open=\{toolMenu\}[^\n]*limit=\{left\}[^\n]*onPhotos=\{attach\} onFiles=\{attach\}/);
  assert.match(read('src/ui/AiParts.jsx'), /<PhotoSheet open=\{open\}(?![^\n]* send)/);
  assert.doesNotMatch(read('src/ui/RoomScreen.jsx'), /postPhotos|onPhotos/);
  assert.doesNotMatch(sheet, /photos\.send/);
});

test('허용을 묻는 동안에는 목록을 부르지 않음: 묻는 창 뒤에 "불러오지 못했어요"가 뜨지 않게', async () => {
  let calls = 0;
  const list = photoList({ list: async () => { calls += 1; throw Object.assign(new Error('denied'), { code: 'denied' }); } });
  list.want(0, 12); // 빈 칸을 그리며 부탁하는 것(판은 허용을 묻기 전에 먼저 떠요)
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([calls, list.total(), list.failed()], [0, null, false]);
  list.open('');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([calls, list.failed()], [1, true], '허용된 뒤 정말 실패한 것은 알림');
});

// 카메라를 거절한 채 누르면 시트만 닫히고 아무 말이 없었어요. 옛 앱은 허용을 알려 주지 않아 지금까지처럼 열어요.
test('카메라가 거절돼 있으면 판을 닫지 않고 [설정 열기]와 함께 알려요', async (t) => {
  const { load, phone } = await import('./support/screen.mjs');
  const { default: PhotoSheet } = await load('ui/PhotoSheet.jsx');
  const page = await phone(t);
  const seen = [];
  const source = (camera) => ({ status: async () => 'off', ask: async () => 'off', camera: async () => camera, openSettings: async () => { seen.push('settings'); }, close() {}, onChange: () => () => {} });
  const show = async (camera, k) => { await page.open(PhotoSheet, { key: k, open: true, able: true, source: source(camera), onClose: () => seen.push('close'), onFiles() {}, onPhotos() {}, added: new Map() }); await page.settle(); };
  const tap = async (text) => page.on(page.all('button').find((x) => x.textContent.includes(text)), 'onClick');
  await show('off', 'a');
  assert.match(page.text(), /사진을 허용하면/);
  await tap('카메라');
  assert.match(page.text(), /카메라를 허용하면 찍을 수 있어요/);
  assert.doesNotMatch(page.text(), /사진을 허용하면/, '[설정 열기]는 하나만');
  await tap('설정 열기');
  assert.deepEqual(seen, ['settings']);
  for (const camera of ['', 'ask', 'all']) { seen.length = 0; await show(camera, camera || 'old'); page.all('input').find((x) => page.propsOf(x).capture).click = () => seen.push('camera'); await tap('카메라'); assert.deepEqual(seen, ['close', 'camera'], camera); assert.doesNotMatch(page.text(), /카메라를 허용하면/); }
});

test('카메라 허용은 읽기만 해요: iOS 가 카메라를 처음 열 때 물어요', async () => {
  const lib = photoLibrary({ status: async () => ({ status: 'all', camera: 'off' }) });
  assert.equal(await lib.camera(), 'off');
  assert.equal(await photoLibrary({ status: async () => ({ status: 'all' }) }).camera(), '', '옛 앱');
  assert.match(swift, /"camera": Self\.cameraWord\(\)/);
  assert.doesNotMatch(swift, /AVCaptureDevice\.requestAccess/);
});
