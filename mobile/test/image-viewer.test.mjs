// 이미지 보기(src/ui/ImageViewer.jsx)의 확대·이동 계산(src/ui/zoomMath.js)과 선명한 그림 받기(src/bridge/remote.js 의 ai.full),
// 모든 이미지 미리보기가 같은 보기를 쓰는지, 앱 화면이 핀치로 키워지지 않는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { RemoteAi, imageData } from '../src/bridge/remote.js';
import { ZOOM_MAX, ZOOM_TAP, clampPan, clampZoom, doubleTap, fitSize, isDoubleTap, pinch, shouldDismiss, zoomAt } from '../src/ui/zoomMath.js';
import { ko } from './support/dict.mjs';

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
  assert.match(ai, /<ImageViewer src=\{src\} alt=\{t\('mobile\.aiParts\.imgAlt'\)\}[^>]*loadFull=/);
  assert.doesNotMatch(ai, /ai-image-big/);
  const app = read('src/ui/MobileApp.jsx');
  assert.match(app, /<ImageOpener\.Provider value=\{openImage\}>/);
  assert.match(app, /<ImageViewer src=\{mdImage\.src\}/);
  const md = read('../app/src/lib/markdown.jsx');
  assert.match(md, /const open = files\?\.dataImage \|\| openImage;/);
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

test('그리기: 대화 상자 이름·대체 글·[닫기] 이름을 지키고, 받는 중·선명한 그림 받는 중을 알려요', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: ImageViewer } = await server.ssrLoadModule('/src/ui/ImageViewer.jsx');
    const html = renderToStaticMarkup(React.createElement(ImageViewer, { src: 'data:image/png;base64,AAAA', alt: '도구 결과 이미지', title: '결과 이미지', loadFull: () => new Promise(() => {}), onClose: () => {} }));
    assert.match(html, /role="dialog" aria-modal="true" aria-label="결과 이미지"/);
    assert.match(html, /<img[^>]*alt="도구 결과 이미지"/);
    assert.match(html, /aria-label="닫기"/);
    assert.match(html, /선명한 이미지를 받는 중/);
    const wait = renderToStaticMarkup(React.createElement(ImageViewer, { src: '', alt: 'a.png', waitText: '받아서 푸는 중', onClose: () => {} }));
    assert.match(wait, /받아서 푸는 중/);
    assert.doesNotMatch(wait, /<img/);
  } finally { await server.close(); }
});
