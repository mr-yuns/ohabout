// 입력칸의 동영상 타일: 줄이는 중에도 첫 장면 위에 고리, 다 붙으면 같은 칸에 ▶. 첫 장면은 화면이 먼저 그려 봄(lib/firstFrame.js)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { AttachChips } = await server.ssrLoadModule('/src/components/Attach.jsx');
const { lookOf, lookReady, moveLook } = await server.ssrLoadModule('/src/lib/fileSource.js');
const { firstFrame } = await server.ssrLoadModule('/src/lib/firstFrame.js');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

const draw = (source, { files = [], uploads = [] }) => renderToStaticMarkup(React.createElement(AttachChips, { attach: { files, uploads, failures: [], uploading: uploads.length, source, remove() {}, cancelUpload() {} } }));
const film = { id: 'f1', name: '여행.mov', mime: 'video/quicktime', size: 4096 };
const source = (key, p) => ({ key, look: async () => (p ? { p, s: 33 } : null) });

const NAME = /class="attach-name" role="text" aria-label="여행\.mov">여행<span style="white-space:nowrap">\.mov<\/span></; // 확장자는 갈라지지 않고, 화면 낭독은 한 이름
test('줄이는 중: 첫 장면이 오면 그 위에 고리와 길이, 오기 전에는 고리와 이름', async () => {
  const s = source('room:71', 'AAAA');
  const up = { uploadId: 'k1', name: '여행.mov', fit: { size: 9 } };
  const before = draw(s, { uploads: [up] });
  assert.match(before, /class="attach-tile\s+loading"/);
  assert.match(before, /role="progressbar"/);
  assert.match(before, NAME);
  await lookOf(s, { id: 'new-k1' });
  const now = draw(s, { uploads: [up] });
  assert.match(now, /class="attach-tile is-film loading"[^>]*><img class="attach-thumb" src="data:image\/jpeg;base64,AAAA"[^>]*\/><span class="attach-busy" role="progressbar"/);
  assert.match(now, /<em aria-hidden="true">0:33<\/em>/);
  assert.doesNotMatch(now, /attach-name|video-play/);
  // 다 올려 번호가 바뀌어도 첫 장면은 그대로, 고리 자리에 ▶
  moveLook(s, 'new-k1', 'f1');
  const done = draw(s, { files: [film] });
  assert.match(done, /class="attach-tile is-film"><button type="button" class="attach-open"[^>]*aria-label="[^"]*여행\.mov[^"]*"/);
  assert.match(done, /base64,AAAA"[^>]*\/><span class="video-play"/);
});

test('첫 장면이 없는 동영상과 첫 장면을 주지 않는 곳은 지금의 파일 타일. 크기는 모두 같음', async () => {
  const s = source('room:72', null);
  await lookOf(s, film);
  for (const from of [s, { key: 'ai:1' }]) assert.match(draw(from, { files: [film] }), new RegExp(`class="attach-tile is-file">.*${NAME.source}`));
  assert.doesNotMatch(css, /\.attach-tile\.is-film[^{]*\{[^}]*(?<!-)(?:width|height): (?!32px)/, '타일의 크기는 하나');
});

test('화면이 그린 첫 장면: 작은 크기로 그리고 쓴 것을 놓음. 풀 수 없는 형식이면 null', async (t) => {
  const kept = { document: globalThis.document, make: URL.createObjectURL, drop: URL.revokeObjectURL };
  t.after(() => { if (kept.document === undefined) delete globalThis.document; else globalThis.document = kept.document; URL.createObjectURL = kept.make; URL.revokeObjectURL = kept.drop; });
  const did = [];
  URL.createObjectURL = () => 'blob:1';
  URL.revokeObjectURL = (u) => did.push(u);
  let bad = false;
  globalThis.document = { createElement: (tag) => (tag === 'canvas'
    ? { getContext: () => ({ drawImage() {} }), toDataURL() { did.push([this.width, this.height]); return 'data:image/jpeg;base64,QUJD'; } }
    : { videoWidth: 3840, videoHeight: 2160, seeking: true, removeAttribute() {}, load() { did.push('놓음'); }, set src(v) { did.push(v); queueMicrotask(() => { if (bad) this.onerror(); else { this.onloadeddata(); this.onseeked(); } }); } }) };
  assert.equal(await firstFrame(new Blob(['x'])), 'QUJD');
  assert.deepEqual(did, ['blob:1#t=0.1', [360, 203], '놓음', 'blob:1']);
  bad = true;
  assert.equal(await firstFrame(new Blob(['x'])), null);
  assert.deepEqual(did.slice(-2), ['놓음', 'blob:1']);
  assert.equal(lookReady({ key: 'x' }, film), null);
});
