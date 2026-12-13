// HTML 을 그대로 넣지 않기: 폰 화면 코드와 다시 쓰는 데스크톱 부품에 HTML 을 문자열로 넣는 곳이 없고,
// 본문 표시(Markdown)는 받은 글의 태그를 글자로만 그리며 http·https 가 아닌 링크는 만들지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { roomShim } from '../src/bridge/shim.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const appSrc = resolve(here, '../app/src');
const SINKS = /dangerouslySetInnerHTML|\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write|\beval\(|new Function\(|srcdoc/;

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(m?js|jsx)$/.test(f) ? [p] : [];
  });
}

// 폰 화면이 쓰는 데스크톱 파일: '@app/…' 로 부른 파일과, 그 파일들이 상대 경로로 부르는 파일을 모두 모읍니다.
function reusedAppFiles() {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)) {
      const next = resolve(dirname(file), m[1]);
      if (next.startsWith(resolve(here, '..', 'app'))) visit(next);
    }
  };
  for (const file of walk(join(here, 'src'))) {
    for (const m of readFileSync(file, 'utf8').matchAll(/from\s+'@app\/([^']+)'/g)) visit(join(appSrc, m[1].replace(/\?.*$/, ''))); // '?raw'(Vite 글 그대로 읽기)는 파일 이름이 아님
  }
  return [...seen];
}

test('폰 화면 코드에 HTML 을 문자열로 넣는 곳이 없습니다', () => {
  const files = walk(join(here, 'src'));
  assert.ok(files.length > 5);
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), SINKS, f);
});

test('다시 쓰는 데스크톱 부품(Markdown 등)에도 HTML 을 넣는 곳이 없습니다', () => {
  const files = reusedAppFiles();
  assert.ok(files.some((f) => f.endsWith('markdown.jsx')), 'Markdown 부품을 씁니다');
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), SINKS, f);
});

test('Markdown 은 받은 글의 태그를 글자로 그리고, http·https 가 아닌 링크는 링크로 만들지 않습니다', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { Markdown } = await server.ssrLoadModule('@app/lib/markdown.jsx');
    const text = [
      '<img src=x onerror=alert(1)> <script>alert(2)</script>',
      '[누르기](javascript:alert(3)) [자료](https://example.com/doc)',
      '<a href="javascript:alert(4)">x</a> data:text/html,<b>y</b>',
      '```html\n<iframe src="https://evil.example"></iframe>\n```',
    ].join('\n\n');
    const html = renderToStaticMarkup(React.createElement(Markdown, { text, names: ['밥'], me: '밥' }));
    assert.doesNotMatch(html, /<script|<img|<iframe|<b>/i, '받은 글의 태그가 요소가 되지 않습니다');
    assert.doesNotMatch(html, /<[^>]*\son[a-z]+=/i, '요소에 이벤트 처리기 속성이 붙지 않습니다');
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/, '태그는 글자로 보입니다');
    assert.doesNotMatch(html, /href="(javascript|data):/i, 'javascript:·data: 링크 없음');
    assert.match(html, /href="https:\/\/example\.com\/doc"/, 'https 링크는 그대로');
  } finally {
    await server.close();
  }
});

test('링크 열기(window.room 폰판)는 http·https 와 주소 하나인 mailto 만 앱 밖으로 엽니다', async () => {
  const opened = [];
  const room = roomShim({ openUrl: (u) => opened.push(u), copy: () => {} });
  assert.equal(await room.openExternal('javascript:alert(1)'), false);
  assert.equal(await room.openExternal('file:///etc/passwd'), false);
  assert.equal(await room.openExternal('https://example.com/a'), true);
  assert.deepEqual(opened, ['https://example.com/a']);
  const mails = [];
  const withMail = roomShim({ openUrl: (u) => opened.push(u), openMail: (u) => mails.push(u), copy: () => {} });
  assert.equal(await withMail.openExternal('mailto:support@ohabout.com'), true);
  assert.equal(await withMail.openExternal('mailto:a@b.com?bcc=c@d.com'), false);
  assert.equal(await withMail.openExternal('mailto:a@b.com,c@d.com'), false);
  assert.equal(await room.openExternal('mailto:support@ohabout.com'), false, 'openMail 이 없으면 열지 않음');
  assert.deepEqual(mails, ['mailto:support@ohabout.com']);
  assert.deepEqual(opened, ['https://example.com/a']);
  assert.deepEqual(room.capabilities, { ai: false, terminal: false, folders: false, localFiles: false });
  assert.ok(Object.isFrozen(room));
});
