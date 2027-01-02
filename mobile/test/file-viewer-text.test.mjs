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

// Mac 파일 칸(FilePane.jsx)과 같은 보기 고르기: Markdown 은 [문서|원문], 고친 내용을 함께 받은 파일은 [바뀐 곳|전체](WP11)
test('보기 고르기: Markdown 은 [문서|원문](처음은 문서, 줄을 가리키면 원문), 고친 내용이 있으면 [바뀐 곳|전체], 그 밖의 글은 고르기 없음', async () => {
  const { I18nProvider } = await server.ssrLoadModule('/@fs/' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
  const core = await server.ssrLoadModule('@core/i18n/index.mjs');
  const draw = (file, lang = 'ko') => { core.setLocale(lang); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale: lang }, React.createElement(FileViewer, { file: { mime: 'text/plain', ...file }, onClose() {} }))); } finally { core.setLocale('ko'); } };
  const bytes = (s) => new TextEncoder().encode(s);
  // 다른 고르기처럼 미끄러지는 SlideGroup(라디오 단추)
  const seg = (html) => [...html.matchAll(/<button type="button" role="radio" class="(on|)" aria-checked="(true|false)"><span>([^<]+)<\/span><\/button>/g)].map((m) => `${m[3]}${m[2] === 'true' ? '*' : ''}`);
  const md = draw({ name: '안내.md', bytes: bytes('# 제목\n\n본문') });
  assert.deepEqual(seg(md), ['문서*', '원문']);
  assert.match(md, /class="viewer-doc selectable"><div class="ai-text chat-prose[^"]*"[^>]*>[\s\S]*<h1/, '문서로 그림');
  assert.deepEqual(seg(draw({ name: 'a.md', bytes: bytes('x\ny'), line: 2, end: 2 })), ['문서', '원문*'], '줄을 가리켜 열면 원문');
  assert.deepEqual(seg(draw({ name: 'guide.md', bytes: bytes('x') }, 'en')), ['Document*', 'Source']);
  const diff = '@@ -1,2 +1,3 @@\n one\n-two\n+2\n+three';
  const code = draw({ name: 'a.js', bytes: bytes('one\n2\nthree\n'), diff });
  assert.deepEqual(seg(code), ['바뀐 곳*', '전체']);
  assert.match(code, /class="viewer-diff selectable numbered"/);
  assert.match(code, /<button type="button" class="viewer-diff-row add" role="row">/, '더한 줄은 눌러 전체에서 그 줄로');
  assert.match(code, /<div class="viewer-diff-row del" role="row">/, '지운 줄은 지금 파일에 없어 누르지 않음');
  assert.deepEqual(seg(draw({ name: 'a.js', bytes: bytes('x') })), [], '고친 내용이 없는 글은 고르기 없음');
  assert.deepEqual(seg(draw({ name: 'a.js', bytes: bytes('one\n2\nthree\n'), diff, line: 2 })), ['바뀐 곳', '전체*'], '줄을 가리켜 열면 전체');
  // 전체: 새로 바뀐 줄은 초록 바탕(Mac .pv-row.fresh 와 같은 색), 줄을 가리키면 그 줄 표시(WP2b)가 먼저
  const { FreshText } = await server.ssrLoadModule('/src/ui/FileViewer.jsx');
  const fresh = renderToStaticMarkup(React.createElement(FreshText, { text: 'one\n2\nthree\n', fresh: new Set([2, 3]) }));
  assert.equal(fresh, '<pre class="viewer-text"><span class="viewer-chunk">one\n</span><span class="viewer-chunk viewer-fresh">2\nthree\n</span><span class="viewer-chunk"></span></pre>');
  assert.match(draw({ name: 'a.js', bytes: bytes('one\n2\nthree\n'), diff, line: 2, end: 2 }), /viewer-mark">2\n</);
});
