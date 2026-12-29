// 받은 파일을 저장하고 보내기(2026-12-22 QA DP-43): 사진·PDF·글·결과 그림 보기의 오른쪽 위에 늘 있는 [저장·공유], 긴 이름은 가운데를 줄임.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { mount, server as stage } from './support/stage.mjs';

const root = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const server = await createServer({ root: root.pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => Promise.all([server.close(), stage.close()]));
const { outName, shareBytes, shareFileOf, useShareOut } = await server.ssrLoadModule('/src/ui/shareOut.jsx');
const { fitName, splitName } = await server.ssrLoadModule('@app/ui/FileName.jsx');
const { shareFile } = await server.ssrLoadModule('/src/bridge/shareFile.js');
const { default: FileViewer } = await server.ssrLoadModule('/src/ui/FileViewer.jsx');
const { default: ImageViewer } = await server.ssrLoadModule('/src/ui/ImageViewer.jsx');
const draw = (C, props) => renderToStaticMarkup(React.createElement(C, { onClose() {}, ...props }));
const SHARE = /aria-label="저장·공유"/;

// 폰 앱인 것처럼: Capacitor 는 창의 iOS 다리로 폰 앱인지 가려요
const { Capacitor } = await server.ssrLoadModule('@capacitor/core');
const asPhone = (t) => {
  const was = [Capacitor.isNativePlatform, Capacitor.getPlatform, Capacitor.isPluginAvailable];
  Object.assign(Capacitor, { isNativePlatform: () => true, getPlatform: () => 'ios', isPluginAvailable: () => true });
  t.after(() => Object.assign(Capacitor, { isNativePlatform: was[0], getPlatform: was[1], isPluginAvailable: was[2] }));
};

test('보기 화면: 사진·PDF·글·못 여는 형식·결과 그림 모두 오른쪽 위에 [저장·공유], 받는 중에는 없음', (t) => {
  const bytes = new TextEncoder().encode('회의록');
  const pdf = { name: 'a.pdf', mime: 'application/pdf', bytes };
  assert.doesNotMatch(draw(FileViewer, { file: pdf }), SHARE, '웹 화면에서는 단추 없음');
  asPhone(t);
  for (const file of [pdf, { name: 'a.md', mime: 'text/markdown', bytes }, { name: 'a.zip', mime: 'application/zip', bytes }, { name: 'a.jpg', mime: 'image/jpeg', blob: new Blob([bytes], { type: 'image/jpeg' }) }]) assert.match(draw(FileViewer, { file }), SHARE, file.name);
  assert.doesNotMatch(draw(FileViewer, { file: { name: 'a.pdf', mime: 'application/pdf', loading: true } }), SHARE);
  assert.match(draw(ImageViewer, { src: 'data:image/png;base64,AAAA', alt: '결과 이미지' }), SHARE, '도구 결과·글 속 그림');
  assert.doesNotMatch(draw(ImageViewer, { src: '', alt: 'a.png' }), SHARE);
  // 선명한 그림을 받는 중에는 흐린 그림을 저장하지 않게
  assert.match(draw(ImageViewer, { src: 'data:image/png;base64,AAAA', alt: 'a', loadFull: () => new Promise(() => {}) }), /aria-label="저장·공유" disabled=""/);
});

test('선명한 그림을 받지 못했으면 누를 때 다시 받고, 그래도 안 되면 못 한다고 말함: 작은 그림을 원본인 것처럼 넘기지 않음', async (t) => {
  asPhone(t);
  const gave = []; let asked = 0; let on = false; let out = null;
  const file = { name: '결과 이미지', src: 'data:image/jpeg;base64,AQ==', load: async () => { asked += 1; if (!on) throw new Error('끊김'); return 'data:image/png;base64,AQID'; } };
  await mount(t, () => { out = useShareOut(file, async (o) => { gave.push([o.name, [...o.bytes]]); return { shared: true, cleanup() {} }; }); return null; });
  await act(async () => out.go());
  assert.deepEqual([asked, gave, out.failed, out.busy], [1, [], true, false]);
  on = true;
  await act(async () => out.go());
  assert.deepEqual([asked, gave, out.failed], [2, [['결과 이미지.png', [1, 2, 3]]], false], '원본의 형식과 내용');
  const viewer = read('src/ui/ImageViewer.jsx');
  assert.match(viewer, /load: full === 'failed' \? getFull : null/);
});

test('넘길 내용: 받은 원본, data: 그림은 풀어서. 이름의 끝은 형식에 맞춤', async () => {
  assert.equal(shareFileOf({ name: 'a', src: 'blob:x' }, true), null, '읽을 수 없는 주소만 있으면 없음');
  assert.deepEqual([...await shareBytes({ src: 'data:image/png;base64,AQID' })], [1, 2, 3]);
  assert.deepEqual([...await shareBytes({ src: 'data:text/plain,a%2Cb' })], [97, 44, 98]);
  for (const [name, mime, want] of [['결과 이미지', 'image/png', '결과 이미지.png'], ['IMG_1.HEIC', 'image/jpeg', 'IMG_1.jpg'], ['a.JPEG', 'image/jpeg', 'a.JPEG'], ['v1.2 정리', 'image/png', 'v1.2 정리.png'], ['a.md', 'text/markdown', 'a.md'], ['', 'application/pdf', 'attachment.pdf']]) assert.equal(outName(name, mime), want);
});

test('큰 파일은 나눠 씀: 이어 붙이면 원래 바이트 그대로', async () => {
  const parts = [];
  const fs = { readdir: async () => ({ files: [] }), rmdir: async () => {}, writeFile: async (o) => { parts.push(o.data); return { uri: 'file:///x' }; }, appendFile: async (o) => { parts.push(o.data); } };
  const bytes = Uint8Array.from({ length: 4_000_001 }, (_, i) => i % 251);
  const order = [];
  await shareFile({ name: 'a.mov', bytes, onOpen: () => order.push(`열기 전 ${parts.length}조각`) }, { fs, share: { share: async () => { order.push('공유 창'); return {}; } } });
  assert.equal(parts.length, 3);
  assert.deepEqual(order, ['열기 전 3조각', '공유 창'], '기다림 표시는 공유 창이 뜨는 순간 거둠(창 뒤에서 계속 돌지 않게)');
  assert.ok(Buffer.concat(parts.map((p) => Buffer.from(p, 'base64'))).equals(Buffer.from(bytes)));
});

test('긴 파일 이름은 가운데를 줄임: 끝(형식)은 늘 보이고, 짧은 이름과 그림 글자는 그대로', () => {
  const long = '결제 화면 회귀 시험 결과 정리 최종 검토용.md';
  const [head, tail] = splitName(long);
  assert.equal(head + tail, long);
  assert.equal(tail, ' 검토용.md');
  assert.deepEqual(splitName('짧은.md'), ['짧은.md', '']);
  assert.equal(splitName('확장자가 아주 길거나 없는 이름이에요').join(''), '확장자가 아주 길거나 없는 이름이에요');
  assert.ok(splitName(`${'😀'.repeat(20)}.png`)[1].startsWith('😀'), '글자 반쪽이 생기지 않음');
  assert.match(read('src/mobile.css'), /\.mid-name > span:first-child \{ flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
  // 칸에 맞춰 앞부분을 글자 단위로 줄여, 줄임표와 끝부분 사이가 벌어지지 않음(한 글자 10px 로 셈)
  const wide = (s) => Array.from(s).length * 10;
  assert.equal(fitName(long, 1000, wide), long, '다 들어가면 그대로');
  assert.equal(fitName(long, 160, wide), '결제 화면 회귀… 검토용.md');
  assert.equal(fitName(long, 130, wide), '결제 화면… 검토용.md', '줄임표 앞 빈칸은 남기지 않음');
  assert.equal(fitName(long, 10, wide), '결… 검토용.md');
  assert.equal(fitName('짧은.md', 10, wide), '짧은.md');
  const message = read('src/ui/Message.jsx');
  assert.equal(message.match(/<FileName className="file-name" name=\{f\.name\} \/>/g).length, 2);
  assert.doesNotMatch(message, /Icon\.Download/, '누르면 여는 줄이라 내려받기 화살표가 아니라 ›');
});

test('이름이 칸에 다 들어가면 줄이지 않음: 칸이 이름에 딱 맞게 줄어 있어도', async (t) => {
  const { default: FileName } = await server.ssrLoadModule('@app/ui/FileName.jsx');
  const name = '12월-배포-점검.pdf';
  const [head, tail] = splitName(name);
  const box = { clientWidth: 0, children: [{ scrollWidth: head.length * 10, clientWidth: 0 }, { offsetWidth: tail.length * 10 }] };
  const was = [globalThis.ResizeObserver, globalThis.getComputedStyle];
  globalThis.ResizeObserver = class { constructor(fn) { box.seen = fn; } observe() {} disconnect() {} };
  globalThis.getComputedStyle = () => ({ font: '' });
  t.after(() => { [globalThis.ResizeObserver, globalThis.getComputedStyle] = was; });
  let out = null;
  await mount(t, () => { out = FileName({ name }); out.props.ref.current = box; return null; });
  document.createElement = () => ({ getContext: () => ({ measureText: (s) => ({ width: Array.from(s).length * 11 }) }) }); // 캔버스가 더 넓게 잼
  const at = async (width) => { box.clientWidth = width; box.children[0].clientWidth = width - tail.length * 10; await act(async () => box.seen()); return out.props.children.at(-1)?.props.children || ''; };
  assert.equal(await at(name.length * 10), '', '딱 맞음');
  assert.equal(await at(name.length * 10 - 10), '12월…포-점검.pdf');
  assert.equal(await at(name.length * 10), '', '넓어지면 다시 온 이름');
});
