import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// markdown.jsx 를 한 파일로 묶어 서버 쪽 렌더로 확인합니다(react 는 앱의 것을 그대로 씀).
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-md-')); // react 를 앱의 node_modules 에서 찾게 앱 폴더 안에 둡니다.
const out = path.join(dir, 'md.mjs');
await build({ entryPoints: [new URL('../src/lib/markdown.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { Markdown } = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const html = (text) => renderToStaticMarkup(React.createElement(Markdown, { text })).replace(/^<div[^>]*>|<\/div>$/g, '');
const agentHtml = (text) => renderToStaticMarkup(React.createElement(Markdown, { text, html: true })).replace(/^<div[^>]*>|<\/div>$/g, '');
const conversationHtml = (text) => renderToStaticMarkup(React.createElement(Markdown, { text, conversation: true })).replace(/^<div[^>]*>|<\/div>$/g, '');

test('#61 줄바꿈만 한 글은 한 문단(줄 간격만), 빈 줄이 문단을 나눔', () => {
  assert.equal(html('첫째 줄\n둘째 줄'), '<p>첫째 줄<br/>둘째 줄</p>');
  assert.equal(html('가\n나\n\n다'), '<p>가<br/>나</p><p>다</p>');
  assert.equal(html('가\n- 항목\n나'), '<p>가</p><ul><li>항목</li></ul><p>나</p>');
  assert.equal(html('# 제목\n본문'), '<p><b>제목</b></p><p>본문</p>');
});

test('AI 대화 모드는 제목을 의미 구조로 보존하고 기존 메시지 모드는 계속 단순 제목으로 렌더링한다', () => {
  const rendered = conversationHtml('# 큰 제목\n\n## 진행 상황\n- 첫 단계\n  - 하위 단계\n\n### 결과\n완료');
  assert.match(rendered, /^<h1 class="md-h">큰 제목<\/h1><h2 class="md-h">진행 상황<\/h2>/);
  assert.match(rendered, /<h3 class="md-h">결과<\/h3><p>완료<\/p>$/);
  assert.equal((rendered.match(/<h[1-6]/g) || []).length, 3);
  assert.doesNotMatch(rendered, /<p><b>큰 제목<\/b><\/p>/);
  assert.match(html('# 제목'), /^<p><b>제목<\/b><\/p>$/);
});

test('AI 대화 모드의 깊은 제목과 순서 목록 시작 번호를 보존한다', () => {
  const rendered = conversationHtml('#### 세부 단계\n\n3. 첫 항목\n\n4. 다음 항목\n\n- 참고');
  assert.match(rendered, /^<h4 class="md-h">세부 단계<\/h4>/);
  assert.match(rendered, /<ol start="3"><li>첫 항목<\/li><li>다음 항목<\/li><\/ol><ul><li>참고<\/li><\/ul>$/);
});

test('AI 대화 모드의 혼합 중첩 목록은 실제 부모 목록과 자식 목록으로 렌더링한다', () => {
  const rendered = conversationHtml('2. 상위\n   - 하위 글머리\n     1. 더 깊은 순서\n   - 두 번째 하위\n4. 다음 상위\n\n일반 문단\n\n```js\nconst answer = 42;\n```');
  assert.match(rendered, /^<ol start="2"><li>상위<ul><li>하위 글머리<ol><li>더 깊은 순서<\/li><\/ol><\/li><li>두 번째 하위<\/li><\/ul><\/li><li>다음 상위<\/li><\/ol>/);
  assert.match(rendered, /<p>일반 문단<\/p><div class="code-wrap/);
  assert.ok(rendered.includes('tok-kw">const') && rendered.includes('answer =') && rendered.includes('tok-num">42'));
  assert.equal((rendered.match(/<ol/g) || []).length, 2);
  assert.equal((rendered.match(/<ul/g) || []).length, 1);
});

test('들여쓴 첫 항목, 종류가 바뀌는 하위 목록, 자식 목록 뒤 부모 설명을 순서대로 표시한다', () => {
  assert.equal(conversationHtml('  - 첫 항목'), '<ul><li>첫 항목</li></ul>');
  const html = conversationHtml('1. 상위\n  3. 세 번째\n  - 별도 항목\n  7. 일곱 번째\n\n  부모 설명\n2. 다음');
  assert.match(html, /<ol start="3"><li>세 번째<\/li><\/ol><ul><li>별도 항목<\/li><\/ul><ol start="7"><li>일곱 번째<\/li><\/ol><p class="li-more">부모 설명<\/p><\/li><li>다음/);
});

test('5 번호 목록: 빈 줄로 떨어진 항목도 한 목록(모두 "1."이 되지 않게), 시작 번호를 지키고, 들여쓴 줄·코드 블록은 그 항목에', () => {
  const h = html('1. 첫째\n\n2. 둘째\n\n3. 셋째');
  assert.equal((h.match(/<ol/g) || []).length, 1);
  assert.equal((h.match(/<li/g) || []).length, 3);
  assert.ok(!h.includes('start='));
  assert.ok(html('3. 셋째\n4. 넷째').startsWith('<ol start="3">'));
  // 글머리표도 같게
  assert.equal((html('- 가\n\n- 나').match(/<ul/g) || []).length, 1);
  // 항목 아래 들여쓴 줄(빈 줄 뒤면 새 문단)과 코드 블록은 그 항목 안
  const nested = html('1. 고치기\n   src/a.js 를 엽니다\n\n   이어서 저장\n\n   ```js\n   const a = 1;\n   ```\n2. 확인');
  assert.equal((nested.match(/<ol/g) || []).length, 1);
  const first = nested.slice(nested.indexOf('<li>'), nested.indexOf('</li>'));
  assert.ok(first.includes('<br/>src/a.js 를 엽니다'));
  assert.ok(first.includes('<p class="li-more">이어서 저장</p>'));
  assert.ok(first.includes('code-wrap') && first.includes('const'));
  assert.ok(!first.includes('   const')); // 들여쓰기는 코드에서 뺌
  // 목록 뒤 들여쓰지 않은 글은 목록을 닫음
  assert.equal(html('1. 가\n\n끝'), '<ol><li>가</li></ol><p>끝</p>');
});

test('14 답 표시: 로컬 파일 링크는 글자만(열지 않음), 웹 링크는 그대로, 쓰는 중인 미완성 꼬리는 그리지 않음', async () => {
  const h = html('[src/avg.js](/Users/me/p/src/avg.js) 를 고쳤어요');
  assert.ok(h.includes('<span class="file-ref" title="/Users/me/p/src/avg.js">src/avg.js</span>'));
  assert.ok(!h.includes('](/Users'));
  assert.ok(html('[문서](https://example.com/a)').includes('<a class="link"'));
  const { trimOpenTail } = await import(pathToFileURL(out).href);
  assert.equal(trimOpenTail('고친 곳은 **avg'), '고친 곳은 ');
  assert.equal(trimOpenTail('명령은 `npm te'), '명령은 ');
  assert.equal(trimOpenTail('완성된 **굵게** 와 `코드`'), '완성된 **굵게** 와 `코드`');
  assert.equal(trimOpenTail('파일 [src/a.js](/Users/x'), '파일 ');
  assert.equal(trimOpenTail('첫 줄 **열림\n둘째 줄'), '첫 줄 **열림\n둘째 줄'); // 끝난 줄은 그대로
  assert.equal(trimOpenTail('```js\nconst s = `a'), '```js\nconst s = `a'); // 코드 블록 안은 그대로
  const streaming = renderToStaticMarkup(React.createElement(Markdown, { text: '이건 **중요', streaming: true }));
  assert.ok(!streaming.includes('**'));
});

fs.rmSync(dir, { recursive: true, force: true });

test('본문과 강조 구문에 있는 사람 멘션은 파란색 프로필 버튼으로 표시하고 코드는 보존한다', () => {
  const rendered = renderToStaticMarkup(React.createElement(Markdown, {
    names:['가','가나'], text:'안녕 @가나 **@가나** *또 @가* ~~@가~~ `@가` info@가나.org', onMention:()=>{},
  }));
  assert.equal((rendered.match(/class="mention"/g) || []).length, 4);
  assert.match(rendered, /<b><button[^>]+>@가나<\/button><\/b>/);
  assert.match(rendered, /<code>@가<\/code> info@가나.org/);
  assert.ok(!renderToStaticMarkup(React.createElement(Markdown, {text:'@ALL', includeAll:false})).includes('class="mention'));
});

test('에이전트 답의 HTML 세부: 끝의 <br>·<br>만 있는 줄은 그리지 않고, HTML 문자와 짧은 꾸밈 태그는 요소·글자로', () => {
  assert.equal(html('끝났어요.\n\n<br>'), '<p>끝났어요.</p>');
  assert.equal(html('첫 줄<br>둘째 줄'), '<p>첫 줄<br/>둘째 줄</p>');
  assert.equal(html('A&nbsp;B &amp; C &lt;div&gt; &#39;x&#39; &#x2014;'), '<p>A B &amp; C &lt;div&gt; &#x27;x&#x27; —</p>');
  assert.equal(agentHtml('<kbd>⌘</kbd> + <kbd>K</kbd>, H<sub>2</sub>O, x<sup>2</sup>, <u>밑줄</u>, <strong>굵게</strong>'), '<p><kbd>⌘</kbd> + <kbd>K</kbd>, H<sub>2</sub>O, x<sup>2</sup>, <u>밑줄</u>, <b>굵게</b></p>');
  // 받은 채널 글(html 꺼짐)의 태그는 글자 그대로
  assert.equal(html('<b>굵게</b>'), '<p>&lt;b&gt;굵게&lt;/b&gt;</p>');
  // 속성이 있거나 모르는 태그는 요소로 만들지 않아요(글자로 보임)
  assert.equal(agentHtml('<b onclick="x">a</b> <script>b</script>'), '<p>&lt;b onclick=&quot;x&quot;&gt;a&lt;/b&gt; &lt;script&gt;b&lt;/script&gt;</p>');
  // 코드 안의 HTML 문자는 그대로
  assert.equal(html('`&nbsp;`'), '<p><code>&amp;nbsp;</code></p>');
});
