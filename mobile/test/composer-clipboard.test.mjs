import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('입력창 클립보드는 이미지 파일과 GIF만 첨부 대상으로 고르고 일반 텍스트는 건드리지 않는다', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { clipboardImageFiles } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    const png = { type: 'image/png', name: '붙인 이미지.png' };
    const text = { type: 'text/plain', name: '메모.txt' };
    assert.deepEqual(clipboardImageFiles({ clipboardData: { files: [png, text] } }), [png]);
    const gif = { type: 'image/gif', name: '움직이는.gif' };
    assert.deepEqual(clipboardImageFiles({ clipboardData: { files: [], items: [{ kind: 'file', type: 'image/gif', getAsFile: () => gif }] } }), [gif]);
    assert.deepEqual(clipboardImageFiles({ clipboardData: { files: [text], items: [] } }), []);
  } finally {
    await server.close();
  }
});
