// 이미지 보기(src/ui/ImageViewer.jsx)의 확대·이동 계산(src/ui/zoomMath.js)과 선명한 그림 받기(src/bridge/remote.js 의 ai.full),
// 모든 이미지 미리보기가 같은 보기를 쓰는지, 앱 화면이 핀치로 키워지지 않는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { RemoteAi, imageData } from '../src/bridge/remote.js';
import { ZOOM_MAX, ZOOM_TAP, atEdges, clampPan, clampZoom, doubleTap, fitSize, isDoubleTap, pinch, rubber, shouldDismiss, spotView, stepBy, zoomAt } from '../src/ui/zoomMath.js';
import { ko } from './support/dict.mjs';
import { fakePage, findAll, propsOf } from './support/dom.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('배율은 1배~5배, 숫자가 아니면 1배', () => {
  assert.equal(clampZoom(0.4), 1);
  assert.equal(clampZoom(3), 3);
  assert.equal(clampZoom(9), ZOOM_MAX);
  assert.equal(clampZoom(NaN), 1);
});

test('맞춤 크기: 비율을 지켜 칸 안에 꼭 맞게, 크기를 모르면 0', () => {
  assert.deepEqual(fitSize(400, 800, 2000, 1000), { width: 400, height: 200 });
  assert.deepEqual(fitSize(400, 800, 500, 2000), { width: 200, height: 800 });
  assert.deepEqual(fitSize(400, 800, 0, 100), { width: 0, height: 0 });
});

test('이동은 그림 가장자리 안으로: 칸보다 작으면 가운데, 크면 남는 만큼만', () => {
  const fit = { width: 400, height: 200 };
  assert.deepEqual(clampPan({ x: 50, y: 50 }, 1, fit, 400, 800), { x: 0, y: 0 }, '1배는 움직이지 않음');
  // 3배: 1200×600 → 가로로 (1200-400)/2=400, 세로는 600<800 이라 가운데
  assert.deepEqual(clampPan({ x: 999, y: 300 }, 3, fit, 400, 800), { x: 400, y: 0 });
  assert.deepEqual(clampPan({ x: -999, y: 0 }, 3, fit, 400, 800), { x: -400, y: 0 });
  assert.deepEqual(clampPan({ x: 120, y: 0 }, 3, fit, 400, 800), { x: 120, y: 0 });
});

test('한 점을 중심으로 키우면 그 점 아래의 그림 자리가 그대로', () => {
  const p = { x: 80, y: -40 };
  const t = zoomAt(p, { x: 0, y: 0 }, 1, 2);
  // 그림 위 자리 (p - t) / s 가 키우기 전후로 같아야 함
  assert.deepEqual({ x: (p.x - t.x) / 2, y: (p.y - t.y) / 2 }, p);
});

test('두 번 누름: 누른 자리를 중심으로 2.5배(가장자리 안), 키워져 있으면 맞춤으로', () => {
  const fit = { width: 400, height: 300 };
  const z = doubleTap({ x: 100, y: 50 }, { s: 1, t: { x: 0, y: 0 } }, fit, 400, 800);
  assert.equal(z.s, ZOOM_TAP);
  assert.deepEqual(z.t, { x: -150, y: 0 }, '가로는 100×(1-2.5), 세로는 750<800 이라 가운데');
  const edge = doubleTap({ x: 250, y: 0 }, { s: 1, t: { x: 0, y: 0 } }, fit, 400, 800);
  assert.equal(edge.t.x, -300, '가장자리 너머로는 가지 않음((1000-400)/2)');
  assert.deepEqual(doubleTap({ x: 0, y: 0 }, z, fit, 400, 800), { s: 1, t: { x: 0, y: 0 } });
  assert.equal(isDoubleTap({ x: 0, y: 0, at: 0 }, { x: 10, y: 10, at: 250 }), true);
  assert.equal(isDoubleTap({ x: 0, y: 0, at: 0 }, { x: 10, y: 10, at: 400 }), false, '느리면 아님');
  assert.equal(isDoubleTap({ x: 0, y: 0, at: 0 }, { x: 60, y: 0, at: 100 }), false, '멀면 아님');
  assert.equal(isDoubleTap(null, { x: 0, y: 0, at: 0 }), false);
});

test('핀치: 손가락 거리 비율로 키우고(1~5배), 처음 가운데의 그림 자리가 지금 가운데를 따라와요', () => {
  const fit = { width: 400, height: 300 };
  const start = { d: 100, m: { x: 50, y: 0 }, s: 1, t: { x: 0, y: 0 } };
  const two = pinch(start, { d: 200, m: { x: 50, y: 0 } }, fit, 400, 800);
  assert.equal(two.s, 2);
  assert.deepEqual(two.t, { x: -50, y: 0 });
  assert.equal(pinch(start, { d: 10, m: { x: 50, y: 0 } }, fit, 400, 800).s, 1, '1배 아래로는 줄지 않음');
  assert.equal(pinch(start, { d: 1000, m: { x: 50, y: 0 } }, fit, 400, 800).s, ZOOM_MAX, '5배 위로는 키우지 않음');
  const moved = pinch(start, { d: 200, m: { x: 80, y: 0 } }, fit, 400, 800);
  assert.deepEqual(moved.t, { x: -20, y: 0 }, '두 손가락으로 옮기면 함께 따라옴');
});

test('아래로 끌어 닫기: 120px 넘게, 또는 40px 넘게 빠르게', () => {
  assert.equal(shouldDismiss(130, 1000), true);
  assert.equal(shouldDismiss(60, 60), true);
  assert.equal(shouldDismiss(60, 500), false);
  assert.equal(shouldDismiss(-200, 10), false);
});

// 선명한 그림 받기
const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = '1'.repeat(24);
function fakeMac(answer, opts = {}) {
  const asked = [];
  let remote;
  remote = new RemoteAi({
    me: () => ME, timeoutMs: 2000, ...opts,
    send: (m) => {
      const { op, args } = openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
      asked.push({ op, ...args });
      const [ok, value] = answer(args);
      queueMicrotask(() => {
        const s = sealToSelf(ok ? { t: 'result', re: m.id, ok: true, value } : { t: 'result', re: m.id, ok: false, error: value }, ME, { dir: 'm2p' });
        remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body });
      });
    },
  });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: '2026-12-01T00:00:00Z' }] });
  return { remote, asked };
}
const REF = `${'c'.repeat(64)}.png`;

test('선명한 그림: 0번 조각의 조각 수만큼 차례로 받아 이어 붙이고, data URL 모양을 확인해요', async () => {
  const full = `data:image/jpeg;base64,${'Q'.repeat(500)}`;
  const size = 200;
  const parts = Math.ceil(full.length / size);
  const { remote, asked } = fakeMac(({ part }) => [true, { src: full.slice(part * size, (part + 1) * size), part, parts, total: full.length }]);
  assert.equal(await remote.ai.full(REF), full);
  assert.deepEqual(asked.map((a) => a.part), [0, 1, 2]);
  assert.ok(asked.every((a) => a.op === 'ai.image' && a.ref === REF && a.size === 'full'));
});

test('선명한 그림: 옛 Mac(조각을 모름)은 작은 그림을 그대로, 조각이 어긋나거나 그림이 아니면 bad_image', async () => {
  const old = fakeMac(() => [true, { src: 'data:image/jpeg;base64,AAAA' }]);
  assert.equal(await old.remote.ai.full(REF), 'data:image/jpeg;base64,AAAA');
  assert.equal(old.asked.length, 1);
  const lying = fakeMac(({ part }) => [true, { src: 'data:image/png;base64,AA', part, parts: 2, total: part === 0 ? 30 : 31 }]);
  await assert.rejects(lying.remote.ai.full(REF), (e) => e.code === 'bad_image');
  const tooMany = fakeMac(({ part }) => [true, { src: 'x', part, parts: 99, total: 99 }]);
  await assert.rejects(tooMany.remote.ai.full(REF), (e) => e.code === 'bad_image');
  const script = fakeMac(() => [true, { src: 'javascript:alert(1)' }]);
  await assert.rejects(script.remote.ai.full(REF), (e) => e.code === 'bad_image');
  const refused = fakeMac(() => [false, { code: 'bad_request', message: '이미지 참조가 맞지 않아요.' }]);
  await assert.rejects(refused.remote.ai.full(REF), (e) => e.code === 'bad_request');
  assert.throws(() => imageData('data:image/svg+xml;base64,AAAA'), (e) => e.code === 'bad_image', 'SVG 는 받지 않음');
});

test('선명한 그림: 잦다고 거절되면(rate_limited) 쉬는 시간을 늘려 가며 다시 청하고, 끝내 안 되면 rate_limited 로 알려요', async () => {
  let n = 0;
  const busy = fakeMac(() => (++n <= 3 ? [false, { code: 'rate_limited', message: '잦아요' }] : [true, { src: 'data:image/jpeg;base64,AAAA' }]), { retryMs: 5 });
  const t0 = Date.now();
  assert.equal(await busy.remote.ai.full(REF), 'data:image/jpeg;base64,AAAA');
  assert.equal(busy.asked.length, 4, '세 번 거절 뒤 넷째에 받음');
  assert.ok(Date.now() - t0 >= (5 + 10 + 20) * 0.85, '쉬는 시간이 두 배씩');
  const never = fakeMac(() => [false, { code: 'rate_limited', message: '잦아요' }], { retryMs: 1 });
  await assert.rejects(never.remote.ai.full(REF), (e) => e.code === 'rate_limited');
  assert.equal(never.asked.length, 5, '처음 + 네 번 다시');
  const other = fakeMac(() => [false, { code: 'bad_request', message: 'x' }], { retryMs: 1 });
  await assert.rejects(other.remote.ai.full(REF), (e) => e.code === 'bad_request');
  assert.equal(other.asked.length, 1, '다른 오류는 다시 청하지 않음');
});

test('선명한 그림: 받는 사이 Mac 이 바뀌면 새 Mac 에 나머지를 청하지 않아요(거절된 뒤 다시 청할 때도)', async () => {
  const OTHER = '2'.repeat(24);
  for (const [name, busy, parts] of [['조각 사이', false, 2], ['잦다고 거절된 뒤', true, 1]]) {
    let remote;
    const { remote: r, asked } = fakeMac(({ part }) => {
      if (part !== undefined) queueMicrotask(() => queueMicrotask(() => remote.pickMac(OTHER)));
      return busy ? [false, { code: 'rate_limited', message: 'x' }] : [true, { src: 'data:image/jpeg;base64,AAAA'.slice(part * 20, (part + 1) * 20), part, parts, total: 27 }];
    }, { retryMs: 1 });
    remote = r;
    r.onMessage({ type: 'mac_status', macs: [MAC, OTHER].map((sid) => ({ sid, device: sid[0], online: true, lastSeen: '2026-12-01T00:00:00Z' })) });
    r.pickMac(MAC);
    await assert.rejects(r.ai.full(REF), (e) => e.code === 'mac_changed', name);
    assert.equal(asked.filter((a) => a.op === 'ai.image').length, 1, name);
  }
});

test('이미지 보기: 손가락을 놓치면(lostpointercapture) 뗀 것처럼 지우고, 열린 동안 바깥은 inert, decode() 만 실패해도 선명한 그림으로 바꿔 끼워요', () => {
  const v = read('src/ui/ImageViewer.jsx');
  assert.match(v, /onPointerCancel=\{onPointerEnd\} onLostPointerCapture=\{onPointerEnd\}>/);
  assert.match(v, /e\.type === 'pointercancel' \|\| e\.type === 'lostpointercapture'/);
  assert.match(v, /const outside = \[\.\.\.document\.body\.children\]\.filter\(\(el\) => el !== root\.current && !el\.inert\);/);
  assert.match(v, /for \(const el of outside\) el\.inert = true;/);
  assert.match(v, /for \(const el of outside\) el\.inert = false;/);
  assert.match(read('src/ui/imagePreview.js'), /try \{ await image\.decode\?\.\(\); \} catch \{/);
});

test('모든 이미지 미리보기가 같은 이미지 보기를 써요: 채널 첨부·붙여 둔 파일(FileViewer), 도구 결과 이미지, Markdown 그림', () => {
  const fileViewer = read('src/ui/FileViewer.jsx');
  assert.match(fileViewer, /if \(kind === 'image'\) return <ImageViewer /);
  assert.doesNotMatch(fileViewer, /onDoubleClick|setZoom/);
  const ai = read('src/ui/AiParts.jsx');
  assert.match(ai, /<ImageViewer src=\{src\} alt=\{name \|\| t\('mobile\.aiParts\.imgAlt'\)\}[^>]*loadFull=/);
  assert.doesNotMatch(ai, /ai-image-big/);
  const app = read('src/ui/MobileApp.jsx');
  assert.match(app, /<ImageOpener\.Provider value=\{openImage\}>/);
  assert.match(app, /<BigImage \{\.\.\.mdImage\}/);
  const md = read('../app/src/lib/markdown.jsx');
  assert.match(md, /const open = files\?\.dataImage \|\| openImage;/);
});

test('채널의 모아보기에서 연 사진·파일은 보기 화면에 [메시지로 가기]가 하나 있고, 대화에서 연 것에는 없어요', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: FileViewer } = await server.ssrLoadModule('/src/ui/FileViewer.jsx');
    const draw = (file, extra = {}) => renderToStaticMarkup(React.createElement(FileViewer, { file, onClose: () => {}, ...extra }));
    const photo = { name: 'a.png', mime: 'image/png', loading: true };
    const doc = { name: 'a.zip', mime: 'application/zip', bytes: new Uint8Array([1]) };
    for (const file of [photo, doc]) {
      assert.equal(draw(file, { onMessage: () => {} }).split('메시지로 가기').length, 2, file.name);
      assert.ok(!draw(file).includes('메시지로 가기'), file.name);
    }
  } finally { await server.close(); }
  const shelf = read('src/ui/RoomShelf.jsx');
  assert.match(shelf, /onMessage=\{onJump && f\.from \? \(\) => \{ setFile\(null\); onJump\(f\.from\); \} : null\}/);
  // 정보 첫 화면의 사진도 같은 화면으로 열려요
  const details = read('src/ui/RoomDetails.jsx');
  assert.match(details, /useShelfFile\(room, roomId, toast, onJump \? jumpTo : null, \{ messages: collectionMessages, more: \{ prev: coll\.more, next: false \}, userId, dm: isDm \}, people\)/);
  assert.match(details, /photos=\{\{ list: shelf\.photo, room, roomId, onOpen: openFile \}\}/);
});

test('화면 확대는 이미지 보기가 열린 동안만 막아요: 평소 viewport·문서는 두 손가락 확대를 받고(PDF·표·코드), 보기가 열리면 막았다가 닫으면 되돌려요', async () => {
  const html = read('index.html');
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" \/>/);
  assert.doesNotMatch(html, /user-scalable=no|maximum-scale/);
  const main = read('src/main.jsx');
  assert.doesNotMatch(main, /gesturestart/);
  const viewer = read('src/ui/ImageViewer.jsx');
  assert.match(viewer, /const unlockZoom = lockPageZoom\(\);/);
  assert.match(viewer, /for \(const type of GESTURES\) document\.addEventListener\(type, stop, \{ passive: false \}\);/);
  assert.match(viewer, /unlockZoom\(\);/);
  // lockPageZoom: 더했다가 되돌림(DOM 흉내)
  const src = viewer.slice(viewer.indexOf('export function lockPageZoom'), viewer.indexOf('const TAP_MOVE'));
  const ZOOM_LOCK = 'maximum-scale=1, user-scalable=no';
  const lockPageZoom = new Function('ZOOM_LOCK', `${src.replace('export function', 'return function')}`)(ZOOM_LOCK);
  let content = 'width=device-width, initial-scale=1, viewport-fit=cover';
  const meta = { getAttribute: () => content, setAttribute: (_k, v) => { content = v; } };
  const doc = { querySelector: () => meta };
  const undo = lockPageZoom(doc);
  assert.equal(content, 'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no');
  assert.equal(typeof lockPageZoom(doc), 'function', '겹쳐 열어도 한 번만 더함');
  assert.equal(content, 'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no');
  undo();
  assert.equal(content, 'width=device-width, initial-scale=1, viewport-fit=cover');
  const css = read('src/mobile.css') + read('src/ui/conversations.css');
  assert.match(css, /\.msg\.swipeable \{ touch-action: pan-y pinch-zoom; \}/, '방의 메시지(코드·표) 위에서도 두 손가락 확대');
  assert.match(css, /\.chat-chips \{ touch-action: pan-x pinch-zoom;/);
  assert.match(css, /\.viewer\.iv \{[^}]*touch-action: none/);
  assert.match(css, /\.iv-stage \{[^}]*margin: 0 var\(--right\) var\(--bottom\) var\(--left\)/, '안전 영역');
});

test('옆으로 넘기기: 칸의 1/4 을 넘게 끌거나 빠르게 쓸면 넘기고, 되돌리거나 그쪽이 없으면 제자리', () => {
  const both = { prev: true, next: true };
  assert.equal(stepBy(-120, -120, 0, 390, both), 1, '왼쪽으로 끌면 다음');
  assert.equal(stepBy(120, 120, 0, 390, both), -1, '오른쪽으로 끌면 앞');
  assert.equal(stepBy(-60, -60, -0.6, 390, both), 1, '짧아도 빠르면');
  assert.equal(stepBy(-60, -60, -0.1, 390, both), 0);
  assert.equal(stepBy(-200, -200, 0.8, 390, both), 0, '끌다가 반대로 쓸면 제자리');
  assert.equal(stepBy(-200, -200, -2, 390, { prev: true, next: false }), 0, '마지막에서는 다음이 없음');
  assert.equal(stepBy(200, 200, 2, 390, { prev: false, next: true }), 0, '처음에서는 앞이 없음');
  // 미끄러지는 중(오른쪽에서 들어오는 중, x 200)에 잡았을 때
  assert.equal(stepBy(200, 0, 0, 390, both), 0, '그냥 놓으면 가던 대로');
  assert.equal(stepBy(140, -60, -1, 390, both), 1, '같은 쪽으로 또 쓸면 한 장 더');
  assert.equal(stepBy(260, 60, 1, 390, both), -1, '반대로 쓸면 돌아감');
});

test('끝에서는 끌수록 무겁게 늘어나고, 키운 그림은 그쪽 끝에 닿아 있을 때만 옆으로 넘어가요', () => {
  assert.ok(rubber(100, 390) > 40 && rubber(100, 390) < 60);
  assert.equal(rubber(-100, 390), -rubber(100, 390));
  assert.ok(rubber(5000, 390) < 390);
  assert.equal(rubber(100, 0), 0);
  const fit = { width: 400, height: 300 };
  assert.deepEqual(atEdges({ s: 1, t: { x: 0, y: 0 } }, fit, 400), { prev: true, next: true });
  assert.deepEqual(atEdges({ s: 3, t: { x: 0, y: 0 } }, fit, 400), { prev: false, next: false });
  assert.deepEqual(atEdges({ s: 3, t: { x: 400, y: 0 } }, fit, 400), { prev: true, next: false });
  assert.deepEqual(atEdges({ s: 3, t: { x: -400, y: 0 } }, fit, 400), { prev: false, next: true });
});

test('눌린 자리에서 커짐: 작은 그림을 채우는 배율과 넘치는 쪽을 가릴 비율, 크기를 모르면 움직이지 않아요', () => {
  assert.deepEqual(spotView({ width: 100, height: 50, x: -80, y: 200 }, { width: 400, height: 400 }), { s: 0.25, x: -80, y: 200, cx: 0, cy: 25 });
  assert.deepEqual(spotView({ width: 50, height: 100, x: 0, y: 0 }, { width: 400, height: 200 }), { s: 0.5, x: 0, y: 0, cx: 37.5, cy: 0 });
  assert.equal(spotView(null, { width: 1, height: 1 }), null);
  assert.equal(spotView({ width: 0, height: 0 }, { width: 1, height: 1 }), null);
});

test('눌린 자리에서 커지기 전에 큰 그림이 한 번 비치지 않아요: 크기를 재는 일은 그림을 보이지 않고, 자리를 정한 onLoad 만 보여요', () => {
  const src = read('src/ui/ImageViewer.jsx');
  const measure = src.slice(src.indexOf('const measure = '), src.indexOf('const onLoad = '));
  assert.ok(measure.indexOf('if (intro.current && el) return;') > 0 && measure.indexOf('if (intro.current && el) return;') < measure.indexOf('setFit('), '처음 그림은 재기만 하고 돌아감');
  const load = src.slice(src.indexOf('const onLoad = '), src.indexOf('const onBad = '));
  assert.ok(load.indexOf('intro.current = false;') < load.indexOf('measure();'), '보이기로 한 뒤에 크기를 넣음');
  assert.match(load, /if \(v\) \{ toSpot\(el, v, false\); veil\(CLEAR, false\); \}/);
});

test('그리기: 대화 상자 이름·대체 글·[닫기] 이름을 지키고, 받는 동안은 글 없이 스피너만(이름은 화면 읽기용)', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: ImageViewer } = await server.ssrLoadModule('/src/ui/ImageViewer.jsx');
    const html = renderToStaticMarkup(React.createElement(ImageViewer, { src: 'data:image/png;base64,AAAA', alt: '도구 결과 이미지', title: '결과 이미지', loadFull: () => new Promise(() => {}), onClose: () => {} }));
    assert.match(html, /role="dialog" aria-modal="true" aria-label="결과 이미지"/);
    assert.match(html, /<img[^>]*alt="도구 결과 이미지"/);
    assert.match(html, /aria-label="닫기"/);
    assert.match(html, /<p class="iv-note"><span class="spin md" role="status" aria-label="불러오는 중"><\/span><\/p>/);
    assert.doesNotMatch(html, /번째/, '한 장이면 몇 번째인지 적지 않음');
    const many = renderToStaticMarkup(React.createElement(ImageViewer, { src: 'data:image/png;base64,AAAA', alt: '도구 결과 이미지', index: 0, count: 2, onStep() {}, onClose: () => {} }));
    assert.match(many, /<p aria-live="polite">2개 중 1번째<\/p>/);
    const failed = renderToStaticMarkup(React.createElement(ImageViewer, { src: '', alt: 'a.png', waitText: 'Mac에서 볼 수 있어요', onClose: () => {} }));
    assert.match(failed, /<div class="viewer-wait">Mac에서 볼 수 있어요<\/div>/, '받지 못한 그림은 까닭을 보임');
    const wait = renderToStaticMarkup(React.createElement(ImageViewer, { src: '', alt: 'a.png', onClose: () => {} }));
    assert.match(wait, /<div class="viewer-wait"><span class="spin lg" role="status" aria-label="불러오는 중"><\/span><\/div>/);
    assert.doesNotMatch(wait, /<img/);
  } finally { await server.close(); }
});

// 넘기기의 동작: 부모가 지금 장을 바꿔 주는 화면 하나를 그려 놓고, 키와 손가락을 흉내 내요
async function opened(t, { count = 3, start = 0, props = {} } = {}) {
  let end = async () => {};
  t.after(() => end());
  const doc = fakePage(t);
  const on = new Map();
  doc.addEventListener = (type, f) => on.set(type, f);
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  end = () => server.close();
  const { default: ImageViewer } = await server.ssrLoadModule('/src/ui/ImageViewer.jsx');
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(doc.createElement('div'));
  const calls = [];
  let set;
  function Host() {
    const [at, setAt] = React.useState(start);
    set = setAt;
    const page = (i) => (i >= 0 && i < count ? { id: `p${i}`, src: `data:image/png;base64,${i}`, alt: `그림 ${i}` } : null);
    return React.createElement(ImageViewer, { ...page(at), prev: page(at - 1), next: page(at + 1), onStep: (go) => { calls.push(go); setAt((n) => n + go); }, onEdge: (go) => calls.push(`끝 ${go}`), onClose: () => calls.push('닫음'), ...props });
  }
  // 손가락의 빠르기는 performance.now 로 재요: 시험이 기다린 만큼만 흐르게 해, 컴퓨터가 바빠도 같은 빠르기로 쓸어요
  let clock = performance.now();
  t.mock.method(performance, 'now', () => clock);
  await act(async () => root.render(React.createElement(Host)));
  end = async () => { await act(async () => root.unmount()); await server.close(); };
  const by = (cls) => findAll(doc.body, (n) => n.attrs?.class === cls);
  const stage = by('iv-stage')[0];
  Object.assign(stage, { clientWidth: 400, clientHeight: 800, setPointerCapture() {}, getBoundingClientRect: () => ({ top: 0, left: 0, width: 400, height: 800, right: 400, bottom: 800 }) });
  const wait = (ms) => act(async () => { clock += ms; await new Promise((r) => { setTimeout(r, ms); }); });
  const touch = (type, x, y, more = {}) => act(async () => propsOf(stage)[type]({ type: type.slice(2).toLowerCase(), pointerId: 1, clientX: x, clientY: y, target: stage, preventDefault() {}, ...more }));
  // 그림이 풀린 것처럼(칸과 같은 비율)
  const load = () => act(async () => { for (const im of by('iv-img')) { Object.assign(im, { naturalWidth: 800, naturalHeight: 1600 }); propsOf(im).onLoad(); } });
  await load();
  return {
    calls, by, wait, load, touch, act,
    set: (n) => act(async () => set(n)),
    now: () => by('iv-page').find((n) => !n.hasAttribute('inert')).childNodes[0].attrs.alt,
    key: (k) => act(async () => on.get('keydown')({ key: k, preventDefault() {}, stopPropagation() {} })),
    /** 손가락: from 에서 여러 점을 지나 떼요 */
    async swipe(points, { ms = 0, end: how = 'onPointerUp', more } = {}) {
      await touch('onPointerDown', ...points[0], more);
      for (const p of points.slice(1)) { if (ms) await wait(ms); await touch('onPointerMove', ...p, more); }
      if (how) await touch(how, ...points.at(-1), { ...more, type: how === 'onPointerUp' ? 'pointerup' : 'pointercancel' });
    },
    track: () => by('iv-track')[0].style.transform || '',
    shift: () => by('iv-img').map((n) => n.style.transform),
  };
}

test('옆으로 넘긴 직후 닫아도 닫힌 뒤에 넘어가는 일이 없음', async (t) => {
  const v = await opened(t);
  await v.key('ArrowRight');
  assert.deepEqual(v.calls, [1], '기다리지 않고 바로 넘어감');
  await v.key('Escape');
  await v.wait(500);
  assert.deepEqual(v.calls, [1, '닫음']);
});

test('화살표를 빠르게 누르면 누른 만큼 넘어감: 끝을 지나지 않고, 오른쪽 뒤 왼쪽이면 제자리', async (t) => {
  const v = await opened(t, { count: 4 });
  const run = async (from, keys) => {
    await v.set(from);
    for (const k of keys) await v.key(k === '>' ? 'ArrowRight' : 'ArrowLeft');
    return v.now();
  };
  assert.equal(await run(0, '>>'), '그림 2');
  assert.equal(await run(0, '>>>'), '그림 3');
  assert.equal(await run(2, '>>>'), '그림 3', '마지막 그림을 지나지 않음');
  assert.equal(await run(3, '<<'), '그림 1');
  assert.equal(await run(1, '><'), '그림 1');
});

test('손가락을 그대로 따라오고, 놓으면 바로 다음 장이 되고, 미끄러지는 중에 또 쓸어도 놓치지 않아요', async (t) => {
  const v = await opened(t, { count: 5 });
  await v.swipe([[300, 400], [285, 400], [200, 402]], { end: '' });
  assert.equal(v.track(), 'translate(-90px, 0)', '정하는 동안의 10px 만 빼고 그대로');
  assert.equal(v.by('iv-page').length, 2, '첫 장에서는 앞 칸이 없음');
  await v.touch('onPointerUp', 150, 402);
  await v.touch('onPointerMove', 150, 402);
  // 천천히 1/4 을 넘게 끌면
  await v.wait(120);
  await v.swipe([[300, 400], [285, 400], [150, 402]], { ms: 100 });
  await v.wait(0);
  assert.ok(v.calls.length >= 1);
  const from = Number(v.now().split(' ')[1]);
  // 미끄러지는 중(기다리지 않고) 잇달아 두 번
  await v.swipe([[300, 400], [285, 400], [200, 402]], { ms: 10 });
  await v.swipe([[300, 400], [285, 400], [200, 402]], { ms: 10 });
  assert.equal(v.now(), `그림 ${from + 2}`);
  assert.equal(v.by('iv-page').length, from + 2 === 4 ? 2 : 3, '앞·지금·뒤만 들고 있음');
});

test('화면이 바빠 첫 움직임이 한꺼번에 와도 손가락 자리까지 따라가고, 아래로 밀면 닫혀요', async (t) => {
  const v = await opened(t, { start: 1 });
  await v.swipe([[80, 400], [216, 402]], { end: '' });
  assert.equal(v.track(), 'translate(126px, 0)');
  await v.wait(120);
  await v.touch('onPointerUp', 216, 402);
  assert.deepEqual([v.calls, v.now()], [[-1], '그림 0']);
  await v.wait(500);
  await v.swipe([[200, 300], [203, 520]], { ms: 10 });
  await v.wait(500);
  assert.deepEqual(v.calls, [-1, '닫음']);
});

test('끝에서는 덜 따라오다 돌아오고, 더 부를 것이 있는지 물어요. 놓친 손가락으로는 넘기지 않아요', async (t) => {
  const v = await opened(t);
  await v.swipe([[100, 400], [115, 400], [215, 400]], { end: '' });
  const x = Number(/translate\((\d+(?:\.\d+)?)px/.exec(v.track())[1]);
  assert.ok(x > 30 && x < 60, `100px 를 끌면 ${x}`);
  await v.touch('onPointerUp', 215, 400);
  assert.deepEqual([v.calls, v.now()], [['끝 -1'], '그림 0']);
  await v.swipe([[300, 400], [280, 400], [60, 400]], { end: 'onPointerCancel' });
  assert.deepEqual([v.calls, v.now()], [['끝 -1'], '그림 0']);
});

test('키운 동안 끌면 그림 안을 옮기고, 이미 그쪽 끝일 때 바깥으로 끈 것만 넘어가요', async (t) => {
  const v = await opened(t, { start: 1 });
  const tap = async (x) => { await v.touch('onPointerDown', x, 400); await v.touch('onPointerUp', x, 400); };
  await tap(200); await tap(200);
  assert.match(v.shift()[1], /scale\(2\.5\)/);
  await v.swipe([[200, 400], [190, 400], [100, 400]], { ms: 10 });
  assert.deepEqual(v.calls, [], '안에서 옮김');
  await v.swipe([[390, 400], [380, 400], [20, 400]], { ms: 10 }); // 오른쪽 끝에 닿음
  assert.deepEqual(v.calls, [], '닿는 그 끌기로는 넘어가지 않음');
  await v.swipe([[300, 300], [300, 330], [180, 360]], { ms: 10 });
  assert.deepEqual(v.calls, [], '위아래로 옮기던 끌기도');
  await v.swipe([[300, 400], [290, 400], [150, 400]], { ms: 10 });
  assert.deepEqual([v.calls, v.now()], [[1], '그림 2']);
  await v.key('ArrowLeft');
  assert.match(v.shift()[1], /scale\(1\)/, '돌아오면 1배');
});

test('아래로 끌면 닫히고 옆으로는 넘어가지 않아요. 얹은 것 위의 누름은 잡지 않고, 재생 막대에서 시작한 끌기는 넘기지 않아요', async (t) => {
  const v = await opened(t, { start: 1, props: { over: React.createElement('video', { className: 'film' }), still: true } });
  const film = v.by('film')[0];
  film.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 400, width: 400, height: 800 });
  const stage = v.by('iv-stage')[0];
  let grabs = 0;
  stage.setPointerCapture = () => { grabs += 1; };
  let stopped = 0;
  const more = { target: film, preventDefault: () => { stopped += 1; } };
  await v.touch('onPointerDown', 200, 400, more); await v.touch('onPointerUp', 200, 400, more);
  assert.deepEqual([grabs, stopped], [0, 0], '누름은 동영상이 받음');
  await v.swipe([[300, 780], [280, 780], [60, 780]], { ms: 10, more });
  assert.deepEqual(v.calls, [], '재생 막대');
  // 끌기로 정해지면 이 칸이 손가락을 넘겨받아요. 그때 동영상이 놓친 것(lostpointercapture)은 뗀 것이 아님
  await v.swipe([[300, 400], [280, 400]], { more, end: '' });
  await v.touch('onLostPointerCapture', 280, 400, { type: 'lostpointercapture', target: film, currentTarget: stage });
  await v.touch('onPointerMove', 60, 400);
  await v.touch('onPointerUp', 60, 400);
  assert.deepEqual([v.calls, grabs], [[1], 1]);
  await v.swipe([[200, 300], [205, 330], [205, 500]], { ms: 10, more });
  await v.wait(400);
  assert.deepEqual(v.calls, [1, '닫음']);
});

test('두 손가락 확대 중에는 칸을 다시 재지 않고 한 프레임에 마지막 배율만 반영해요', async (t) => {
  const v = await opened(t);
  const stage = v.by('iv-stage')[0];
  const rect = t.mock.method(stage, 'getBoundingClientRect');
  const frames = new Map();
  let id = 0;
  t.mock.method(globalThis, 'requestAnimationFrame', (fn) => { frames.set(++id, fn); return id; });
  t.mock.method(globalThis, 'cancelAnimationFrame', (n) => frames.delete(n));
  await v.touch('onPointerDown', 150, 400);
  await v.touch('onPointerDown', 250, 400, { pointerId: 2 });
  const before = rect.mock.callCount();
  for (let i = 1; i <= 50; i++) {
    await v.touch('onPointerMove', 150 - i, 400);
    await v.touch('onPointerMove', 250 + i, 400, { pointerId: 2 });
  }
  assert.equal(rect.mock.callCount() - before, 0);
  assert.equal(frames.size, 1);
  const [paint] = frames.values();
  frames.clear();
  paint();
  assert.match(v.shift()[0], /scale\(2\)/);
  await v.touch('onPointerMove', 350, 400, { pointerId: 2 });
  await v.touch('onPointerUp', 350, 400, { pointerId: 2 });
  assert.equal(frames.size, 0);
  assert.match(v.shift()[0], /scale\(2.5\)/);
});
