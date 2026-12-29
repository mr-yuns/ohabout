// 글 파일 보기(2026-12-22 QA MO-03): 긴 글을 한 번에 배치하지 않고, 이어 붙이면 원래 글 그대로인지.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: FileViewer, firstLook, textChunks } = await server.ssrLoadModule('/src/ui/FileViewer.jsx');

test('조각: 줄 끝에서만 끊고, 이어 붙이면 원래 글 그대로(빈 줄·끝 줄바꿈·아주 긴 줄 포함)', () => {
  const long = Array.from({ length: 1500 }, (_, i) => (i % 7 ? `${i}번째 줄 결제 화면 회귀 시험 기록` : '')).join('\n');
  for (const text of [long, `${long}\n`, `${long}\n\n\n`, 'x'.repeat(20000), `${'x'.repeat(9000)}\n끝`, '짧은 글', '']) {
    const parts = textChunks(text);
    assert.equal(parts.join(''), text);
    for (const p of parts.slice(0, -1)) assert.ok(p.endsWith('\n'));
  }
  assert.ok(textChunks(long).length > 5);
  assert.ok(textChunks(long).every((p) => p.length < 4100), '한 장면에 붙이는 양');
  assert.equal(textChunks('짧은 글').length, 1);
});

test('처음 그림에는 첫 조각만: 나타나는 동안 긴 글을 배치하지 않음, 짧은 글은 바로 모두', () => {
  const draw = (text) => renderToStaticMarkup(React.createElement(FileViewer, { file: { name: 'a.txt', mime: 'text/plain', bytes: new TextEncoder().encode(text) }, onClose() {} }));
  const line = 'line of a long log file\n';
  const html = draw(line.repeat(3000));
  assert.ok(html.length < 8000, String(html.length));
  assert.equal(html.match(/class="viewer-chunk"/g).length, 1);
  assert.match(draw('one\ntwo'), /<pre class="viewer-text"><span class="viewer-chunk">one\ntwo<\/span><\/pre>/);
});

// PP-03: 문단 하나가 아주 긴 글은 줄 끝이 없어 첫 조각이 글 전체예요. 나타나는 동안은 앞부분만 두고, 다 나타난 뒤 같은 자리에 이어 붙여요.
test('줄바꿈 없는 아주 긴 문단: 나타나는 동안은 앞부분만, 없는 줄바꿈이나 반쪽 글자가 생기지 않음', () => {
  const draw = (text) => renderToStaticMarkup(React.createElement(FileViewer, { file: { name: 'a.txt', mime: 'text/plain', bytes: new TextEncoder().encode(text) }, onClose() {} }));
  const long = '결제 화면 회귀 시험을 다시 돌려요. '.repeat(3000);
  const shown = draw(long).match(/class="viewer-chunk">([\s\S]*?)<\/span>/)[1];
  assert.ok(shown.length > 2000 && shown.length < 3000, String(shown.length));
  assert.ok(long.startsWith(shown), '원래 글의 앞부분 그대로');
  assert.equal(firstLook('짧은 줄\n'.repeat(500)), '짧은 줄\n'.repeat(500), '한 조각 안의 보통 글은 그대로');
  const faces = `a${'😀'.repeat(4000)}`;
  assert.doesNotMatch(firstLook(faces), /[\uD800-\uDBFF]$/, '반쪽 글자 없음');
});
