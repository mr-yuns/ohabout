// 대화의 그림 칸(2026-12-22 QA MO-08·10): 받기 전과 뒤, 보내는 중과 보낸 뒤가 같은 크기.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { clearThumbs, imageBox, imageSizeOf, noteImageSize } from '../src/lib/fileSource.js';
import { outItem, pendingMessage } from '../src/lib/outbox.js';

const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { MessageFiles } = await server.ssrLoadModule('/src/components/Attach.jsx');
const files = await server.ssrLoadModule('/src/lib/fileSource.js');
const source = (over = {}) => ({ key: 'room:7', thumb: async () => 'data:image/png;base64,AA==', ...over });
const draw = (list, src) => renderToStaticMarkup(React.createElement(MessageFiles, { files: list, messageId: 1, source: src }));

test('그림 칸: 가장 큰 칸(358×280) 안에서 제 비율, 원래보다 크지 않게', () => {
  const box = (w, h) => imageBox(source(), { id: 'x', w, h });
  assert.deepEqual(box(3000, 2000), { width: 358, aspectRatio: '3000 / 2000' });
  assert.deepEqual(box(2000, 3000), { width: 186.67, aspectRatio: '2000 / 3000' });
  assert.deepEqual(box(40, 20), { width: 40, aspectRatio: '40 / 20' });
  assert.equal(imageBox(source(), { id: 'x' }), null);
  assert.equal(imageBox(source(), { id: 'x', w: 0, h: 3 }), null);
});

test('옛 글(값 없음): 한 번 받은 그림의 크기를 적어 두고 다음부터 같은 칸, 로그아웃하면 잊음', () => {
  const f = { id: 'old' };
  noteImageSize(source(), f, 1280, 640);
  assert.deepEqual(imageBox(source(), f), { width: 358, aspectRatio: '1280 / 640' });
  assert.equal(imageBox(source({ key: 'room:8' }), f), null, '다른 방');
  noteImageSize(source({ key: 'ai:7' }), f, 10, 10);
  assert.equal(imageBox(source({ key: 'ai:7' }), f), null, '에이전트 대화의 작은 그림은 그대로');
  noteImageSize(source({ key: 'solo-folder:k:img' }), { id: '/w/a.png' }, 1200, 600);
  assert.deepEqual(imageSizeOf(source({ key: 'solo-folder:k:img' }), { id: '/w/a.png' }), { w: 1200, h: 600 }, '답에 든 이 Mac 의 그림(MO-10)');
  clearThumbs();
  assert.equal(imageBox(source(), f), null);
  assert.equal(imageSizeOf(source({ key: 'solo-folder:k:img' }), { id: '/w/a.png' }), null);
});

test('받는 동안과 받은 뒤의 칸이 같고, 보내는 중 글도 같은 부품', async () => {
  const sent = [{ id: 'p1', name: 'a.jpg', size: 10, image: true, w: 2000, h: 3000 }];
  const waiting = draw(sent, source());
  await files.thumbOf(source(), sent[0]);
  const ready = draw(sent, source());
  const style = 'style="width:186.67px;aspect-ratio:2000 / 3000"';
  assert.match(waiting, new RegExp(`<span class="att-loading sized" ${style}>a.jpg</span>`));
  assert.match(ready, new RegExp(`<img src="data:[^"]+" alt="a.jpg" ${style}`));
  // 보내는 중 줄이 가로세로를 잃지 않음
  const pending = pendingMessage(outItem({ roomId: 7, body: { kind: 'chat', files: ['p1'] }, text: '', files: sent, me: { id: 1, name: '나' } }));
  assert.equal(draw(pending.meta.files, source()), ready);
  const message = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.match(message, /\{files\.length > 0 && \(pending\n\s*\? besideFiles\(<MessageFiles pending=\{pending\} [^\n]*\n\s*: <MessageFiles /, '보내는 중이라고 이름만 그리지 않음');
  assert.doesNotMatch(message, /pending\s*\?\s*<div className="attachments">/);
});

test('보내기를 기다리는 글: 그림을 받지 못하면(끊긴 채 다시 켬) 다시 받기 단추 없이 이름만, 보낸 뒤에는 스스로 다시 받음', async (t) => {
  const { createRoot } = await import('react-dom/client');
  const doc = { nodeType: 9, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const box = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const before = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(box);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  let online = false;
  const src = source({ thumb: async () => { if (!online) throw new Error('offline'); return 'data:image/png;base64,BB=='; } });
  const list = [{ id: 'q1', name: '끊김.png', image: true, w: 40, h: 40 }];
  let html = '';
  const Probe = ({ pending }) => {
    const image = MessageFiles({ files: list, messageId: 1, source: src, pending }).props.children.flat().find(Boolean);
    html = renderToStaticMarkup(image.type(image.props));
    return null;
  };
  const show = (pending) => act(async () => root.render(React.createElement(Probe, { pending })));
  await show('queued');
  assert.match(html, /^<span class="file-chip"><svg.*<span class="mid-name file-name"><span>끊김\.png<\/span><\/span><\/span>$/);
  await show(null);
  assert.match(html, /<button type="button" class="picture-retry att-loading sized"[^>]*aria-label="끊김\.png 다시 시도">/, '보낸 글은 그 자리 ↻ 로 다시 받기');
  await show('sending');
  online = true;
  await show(null);
  assert.match(html, /<img src="data:image\/png;base64,BB=="/);
  assert.match(readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8'), /<MessageFiles pending=\{pending\} /);
});
