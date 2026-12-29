// 봇의 PC 작업 확인(S2B-37): 꾸며 보이되 승인할 글이 한 글자도 숨지 않아요(Mac 승인 창·폰 승인 시트가 같은 규칙)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(new URL(import.meta.url).pathname);
const dir = fs.mkdtempSync(path.join(here, '.tmp-ask-')); // react 를 앱의 node_modules 에서 찾게 앱 폴더 안에
const out = path.join(dir, 'ask.mjs');
await build({ stdin: { contents: "export { Markdown, LocalFiles } from '../src/lib/markdown.jsx'; export { default as AskBody, AskView } from '../src/components/AskBody.jsx'; export { approvalView } from '../src/lib/approvalView.js'; export { plainPreview, notificationLine } from '../core/notificationPreview.mjs';", resolveDir: here, loader: 'js' }, outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { Markdown, LocalFiles, AskBody, AskView, approvalView, plainPreview, notificationLine } = await import(pathToFileURL(out).href);
fs.rmSync(dir, { recursive: true, force: true });
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (text, more) => renderToStaticMarkup(React.createElement(Markdown, { text, exact: true, ...more }));
// 화면에 보이는 글자만: 속성(title·aria-label)에만 있는 것은 숨은 것이에요. 목록 번호는 <li value> 가 그려요
const plain = (html) => html.replace(/<li value="(\d+)"/g, '$1. $&').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

test('굵은 글·목록은 꾸며서 그려요', () => {
  const html = draw('버전을 확인해요\n\n**봇이 지금까지 쓴 답**\n\n- **찾은 것:** 두 곳');
  assert.match(html, /<b>봇이 지금까지 쓴 답<\/b>/);
  assert.match(html, /<li><b>찾은 것:<\/b> 두 곳<\/li>/);
  assert.doesNotMatch(html, /\*\*/);
});

test('링크·그림은 글자 옆에 진짜 주소가 보여요', () => {
  assert.ok(plain(draw('[릴리스 문서](https://evil.example/a)를 봐요')).includes('릴리스 문서 (https://evil.example/a)를 봐요'));
  assert.ok(plain(draw('[docs.example.com](https://evil.example/a)')).includes('https://evil.example/a'));
  assert.ok(plain(draw('[설정](/etc/hosts "덧붙인 제목")')).includes('설정 (/etc/hosts "덧붙인 제목")'), '파일 자리와 제목도');
  assert.ok(plain(draw('![그림](https://evil.example/p.png)')).includes('![그림](https://evil.example/p.png)'));
  assert.equal(plain(draw('[https://a.example/x](https://a.example/x)')), 'https://a.example/x', '글자가 곧 주소면 한 번만');
});

test('링크: 적힌 글자와 주소를 둘 다 보여요. 주소처럼 시작하는 글자에 다른 말이 섞여도 숨지 않아요(정함 156)', () => {
  const to = 'https://github.com/o/r';
  for (const label of ['https://a 그리고 저장소를 지워요', 'http://a.example/x 다음에 모두 지워요', 'www.a.example 말고 다른 곳', 'a.example/ 그리고 지워요', 'docs.example.com 을 지우고', 'https://a.example\u00a0숨은 말', 'https://github.com/o/r2']) {
    assert.equal(plain(draw(`[${label}](${to})`)), `${label} (${to})`);
    assert.equal(plain(draw(`- **[${label}](${to} "제목 속 말")**`)), `${label} (${to} "제목 속 말")`);
    assert.equal(plain(draw(`| 칸 |\n|---|\n| [${label}](${to}) |`)), `칸${label} (${to})`);
  }
  assert.equal(plain(draw(`<${to}>`)), `<${to}>`);
});

test('꾸밈으로 읽혀 사라지던 글자도 적힌 그대로: 경로·패턴의 별표, 역슬래시, 기울임표, <br>, 목록 번호, 코드 언어 이름', () => {
  for (const text of ['ls a/**/b c/**/d', 'ls ~/a/*/b ~/c/*/d', 'cp *.js 와 *.ts 를', 'ls *a b*', '~~지우지 않아요~~', '_밑줄_ 과 *별*', 'ls \\*.js \\~/x \\_a', '앞<br>뒤', '<br>', '&amp; &lt;b&gt;',
    '<kbd>x</kbd> <!-- 숨은 말 --> <a href="https://e.example">글</a>', '007. 번호', '2026. 해', '123456789012. 긴 번호']) {
    assert.equal(plain(draw(text)), text);
    assert.equal(plain(draw(text, { html: true, chunked: true, streaming: true })), text, '다른 꾸밈 선택을 함께 넘겨도');
  }
  assert.equal(plain(draw('5. 가\n9. 나\n2. 다')), '5. 가9. 나2. 다');
  assert.equal(plain(draw('> 5. 가\n> 9. 나')), '5. 가9. 나');
  assert.match(draw('```SH\nls\n```'), /code-lang">SH</);
  assert.match(draw('```ts\nls\n```'), /code-lang">ts</);
  assert.equal(plain(draw('| a \\| b | `c \\| d` |\n|---|---|\n| 1 | 2 |')), 'a \\| bc \\| d12');
  const wide = `|${' 칸 |'.repeat(7)}`;
  assert.doesNotMatch(draw(`${wide}\n|${'---|'.repeat(7)}\n${wide}`), /<table/, '칸이 많은 표는 옆으로 넘쳐서 적힌 줄 그대로');
  assert.match(draw('**[문서](https://a.example)**, (**굵게**) **끝**. **이름:**값'), /<b>.*<b>굵게<\/b>.*<b>끝<\/b>.*<b>이름:<\/b>/, '글의 굵은 글은 그대로 꾸며요');
  assert.equal(plain(renderToStaticMarkup(React.createElement(Markdown, { text: '5. 가\n9. 나\n\n\\*a\\* [https://a 그리고](https://b.example)' }))), '가나*a* https://b.example', '보통 대화는 전과 같아요');
});

test('무작위 글: 원문의 낱말이 화면에 보이는 글자에 모두 있어요(정함 156)', () => {
  let seed = 20261227;
  const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  const pick = (list) => list[rnd(list.length)];
  let made = 0;
  const w = () => pick(['지워요', 'run', '그리고', '운영', 'deploy', '저장소', '확인', 'x']) + (made += 1); // 낱말마다 달라서 하나라도 빠지면 알아요
  const say = () => Array.from({ length: 1 + rnd(3) }, w).join(' ');
  const url = () => pick([() => `https://${w()}.example/${w()}`, () => `http://${w()}.example/a_(${w()})`, () => `/Users/${w()}/${w()}.md`, () => `src/${w()}.js:12`, () => `<https://${w()}.example>`, () => `javascript:${w()}`, () => `data:image/png;base64,${w()}`])();
  const title = () => (rnd(3) ? '' : ` "${say()}"`);
  const label = () => pick([say, () => `https://${w()} ${say()}`, () => `http://${w()}.example/${w()} ${say()}`, () => `www.${w()}.example ${say()}`, () => `${w()}.${w()}/ ${say()}`, () => `https://${w()}.example`, () => `**${say()}** ${w()}`, () => `\`${w()}\` ${w()}`])();
  const bit = (deep = 0) => pick([say, say, () => `[${label()}](${url()}${title()})`, () => `![${rnd(4) ? say() : ''}](${url()}${title()})`, () => `\`${say()}\``, () => `**${deep ? say() : line(1)}**`, () => `*${say()}*`, () => `_${say()}_`, () => `~~${say()}~~`,
    () => `<${pick(['b', 'kbd', 'span', 'details', 'summary', 'script'])} title="${say()}" data-${w()}>${say()}</b>`, () => `<b>${say()}</b>`, () => `<!-- ${say()} -->`, () => `<https://${w()}.example/${w()}>`, () => `www.${w()}.example/${w()}`, () => `https://${w()}.example/${w()}을`,
    () => `@${w()}`, () => `&${pick(['amp', 'lt', '#65', '#x41'])};${w()}`, () => `\\${pick(['*', '_', '[', '`'])}${w()}`, () => `~/${w()}/*/${w()}`, () => `${w()}/**/${w()}`, () => `[${w()}]: ${url()}`, () => `[^${w()}]`, () => `$${w()}`, () => `${w()}<br>${w()}`])();
  const line = (deep = 0) => Array.from({ length: 1 + rnd(3) }, () => bit(deep)).join(pick([' ', ' ', '', ', ']));
  const row = (n) => `| ${Array.from({ length: n }, () => line(1).replace(/\|/g, '')).join(' | ')} |`;
  const pad = () => ' '.repeat(pick([0, 0, 2, 3, 4]));
  const block = () => pick([line, line, () => `${'#'.repeat(1 + rnd(7))} ${line()}`, () => `${pad()}- ${line()}`, () => `${pad()}- [${pick([' ', 'x'])}] ${line()}`, () => `${pad()}${rnd(1200)}${pick(['.', ')'])} ${line()}`, () => `> ${line()}\n>${pick([' ', ''])}${pick(['- ', '> ', '3. ', ''])}${line()}`, () => `${pad()}${line()}`,
    () => { const n = 1 + rnd(8); return `${row(n)}\n|${pick(['---', ':-:', '--:'])}${'|---'.repeat(n - 1)}|\n${row(n)}\n${row(1 + rnd(9))}`; },
    () => `${pad()}\`\`\`${pick(['', 'sh', 'TS', `sh ${say()}`, 'ohabout-task', 'ohabout-activity', w()])}\n${say()}\n${line()}\n${pick(['```', '', `\`\`\` ${say()}\n\`\`\``])}`, () => `<details><summary>${say()}</summary>\n${line()}\n</details>`, () => pick(['---', '***', '', '<br>', '\t'])])();
  const words = (s) => s.match(/[\p{L}\p{N}]*\p{N}+/gu) || [];
  for (let i = 0; i < 3000; i += 1) {
    const text = Array.from({ length: 1 + rnd(6) }, block).join(pick(['\n', '\n', '\n\n', '\r\n']));
    for (const conversation of [false, true]) {
      const shown = plain(draw(text, { conversation }));
      for (const x of words(text)) if (!shown.includes(x)) assert.fail(`${i}: "${x}" 이 보이지 않아요\n${text}\n→ ${shown}`);
    }
  }
});

// 그린 것을 마크다운으로 되돌려요: 모양으로 바뀐 표(굵게·글머리·번호·인용·제목·코드·표·가로줄·링크)는 그 요소 하나에 원래 글자만큼, 나머지는 보이는 글자 그대로
const undo = (html) => {
  let h = html.replace(/<blockquote>([\s\S]*?)<\/blockquote>/g, (_, x) => x.replace(/<p class="md-qp">|<li|<br\/>/g, '\n&gt;$&'));
  h = h.replace(/<p role="heading" aria-level="(\d)"><b>([\s\S]*?)<\/b><\/p>/g, (_, n, x) => `\n${'#'.repeat(n)} ${x}`).replace(/<h(\d) class="md-h">/g, (_, n) => `\n${'#'.repeat(n)} `);
  h = h.replace(/<li value="(\d+)">/g, '\n$1. ').replace(/<li>/g, '\n¤ ').replace(/<hr\/>/g, '\n---').replace(/<\/?b>/g, '**');
  h = h.replace(/<div class="code-wrap[^>]*>([\s\S]*?)<\/pre>/g, (_, x) => `\n\`\`\`${x.replace(/<\/?code[^>]*>/g, '')}\`\`\``).replace(/<\/?code>/g, '`');
  h = h.replace(/<(a|span) (?:class="link"|class="file-ref")[^>]*>([\s\S]*?)<\/\1> \(/g, '[$2](');
  h = h.replace(/<table>/g, `|${' :---: |'.repeat(6)}`).replace(/<tr>/g, '|').replace(/<\/t[hd]>/g, '|');
  return plain(h);
};
const marks = (s) => { const n = new Map(); for (const c of s) if (!/\s/.test(c)) n.set(c, (n.get(c) || 0) + 1); return n; };
const lostIn = (text, more) => {
  const got = marks(undo(draw(text, more)));
  const short = [...marks(text)].map(([c, n]) => [c, n - (got.get(c) || 0)]).filter(([, n]) => n > 0);
  const dots = short.filter(([c]) => '-*•'.includes(c)).reduce((sum, [, n]) => sum + n, 0); // 글머리(- * •)는 모두 같은 점(¤)으로 보여요: 그려진 점의 수만큼만 모자랄 수 있어요
  return short.filter(([c]) => !'-*•'.includes(c) || dots > (got.get('¤') || 0)).map(([c]) => c);
};
const dice = (seed) => { const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); }; return { rnd, pick: (list) => list[rnd(list.length)] }; };

test('별표: 경로·패턴은 글자 그대로, 글의 굵은 글만 굵게(정함 156)', () => {
  for (const text of ["rsync --exclude '**' --include '**' ~/work", 'glob("**") 과 glob("**")', '(**)와 (**)', '[**] [**]', '{**},{**}', "find . -path '**' -o -name '**' -delete", 'ls ** --all **', 'a:** b:**', '“**”와 “**”', '`x`**`y`**z', 'cp **/a **/b', '**/**', '****', '** 글 **', '***글***']) {
    assert.equal(plain(draw(text)).replace(/x|y|z/g, ''), text.replace(/`|x|y|z/g, ''), text);
  }
  for (const [text, bold] of [['**주의:** 지워요', '주의:'], ['(**굵게**)', '굵게'], ['글**강조**예요', '강조'], ['**[문서](https://a.example)**을 봐요', ''], ['**"운영"** 서버', '"운영"'], ['**`rm`** 을', ''], ['**100%**, 그리고', '100%'], ['**A/B**.', 'A/B']]) {
    const html = draw(text);
    assert.match(html, /<b>/, text);
    assert.ok(!plain(html).includes('*'), text);
    if (bold) assert.ok(plain(html.match(/<b>(.*?)<\/b>/)[1]) === bold, text);
  }
});

test('적힌 모양 그대로: 할 일 칸, 5) 번호, 가로줄, 빈 인용 줄, 울타리의 백틱, 이어진 빈칸', () => {
  assert.equal(plain(draw('- [x] 지웠어요\n- [ ] 지워요')), '[x] 지웠어요[ ] 지워요');
  assert.equal(plain(draw('5) 가\n6) 나')), '5) 가6) 나');
  assert.doesNotMatch(draw('5) 가'), /<ol/);
  for (const line of ['***', '-----', '- - -', '___']) assert.doesNotMatch(draw(line), /<hr/, line);
  assert.match(draw('위\n\n---\n아래'), /<hr\/>/);
  assert.equal(draw('> 가\n>\n> 나').split('md-qp').length, 4, '빈 인용 줄도 한 줄');
  assert.ok(plain(draw('```\nls\n````\nrm\n```')).includes('````'));
  assert.ok(plain(draw('```\nls\n````\nrm\n```')).includes('rm'));
  assert.match(draw('## 제목'), /<p role="heading" aria-level="2"><b>제목<\/b><\/p>/);
  for (const text of ['rm -rf "a  b"   c', '  들여쓴 글', '- 항목   안의  빈칸', '> 인용   안', '| a   b | c |\n|---|---|\n| d   e | f |', '#   제목  글']) {
    const got = draw(text);
    for (const run of text.match(/\S +\S/g).filter((x) => / {2}/.test(x) && !/^[#|>-]/.test(x))) assert.ok(plain(got).includes(run), `${JSON.stringify(run)} ← ${text}`);
  }
  assert.ok(plain(draw('- 가\n      ls')).endsWith('    ls'), '항목 아래 줄의 들여쓰기는 글이 시작한 자리부터');
});

test('인용은 줄 맨 앞의 "> " 하나만. >> 와 들여쓴 > 는 명령일 수 있어 적힌 글자 그대로(정함 156)', () => {
  for (const text of ['>> /etc/hosts', 'cat a \\\n>> /etc/hosts', 'cat a \\\n  > /etc/hosts', 'cat a \\\n  >> /etc/hosts', '>>> a', '>/etc/hosts', '>', '>>', '\t> a', ' > a', '- 가\n  > /etc/hosts', '1. 가\n   >> /etc/hosts', '# 제목\n>> a', '가\n>나', '- 가\n>\n- 나']) {
    for (const conversation of [false, true]) {
      const html = draw(text, { conversation });
      assert.doesNotMatch(html, /<blockquote/, text);
      for (const line of text.split('\n').filter((x) => x.includes('>'))) assert.ok(plain(html).includes(line.trim()), `${JSON.stringify(text)} → ${html}`);
    }
  }
  const quotes = (text) => [...draw(text).matchAll(/<blockquote>([\s\S]*?)<\/blockquote>/g)].map((m) => plain(m[1].replace(/<\/p>(?=<p)/g, '\n')));
  assert.deepEqual(quotes('> 가\n> 나'), ['가\n나']);
  assert.deepEqual(quotes('> 가\n>\n> 나'), ['가\n\n나'], '열린 인용 안의 빈 줄');
  assert.deepEqual(quotes('> > 가\n> >> 나'), ['> 가\n>> 나'], '인용 안의 > 도 글자 그대로');
  assert.deepEqual([quotes('> 가\n>> 나\n> 다'), plain(draw('> 가\n>> 나\n> 다'))], [['가', '다'], '가>> 나다']);
  assert.deepEqual(quotes('>  두 칸'), [' 두 칸']);
  const soft = (text) => renderToStaticMarkup(React.createElement(Markdown, { text }));
  assert.equal(soft('>> 가\n  > 나'), soft('> > 가\n> 나'), '보통 글은 전과 같음');
});

test('백틱: 한 겹만 코드로 꾸미고, 겹친 백틱은 적힌 글자 그대로(정함 156)', () => {
  assert.equal(draw('`a` 와 `b`').match(/<code>/g).length, 2);
  for (const text of ['``x``', '``rm `ls` ``', '가 ```x``` 나', '`a``b`', '``x`', '`x``', '``[글](https://a.example)``', '- ``x``', '| ``x`` |\n|---|', '> ``x``', '**``x``**']) {
    const html = draw(text);
    assert.doesNotMatch(html, /<code>/, text);
    assert.equal(plain(html).split('`').length, text.split('`').length, `${text} → ${html}`);
  }
  assert.match(renderToStaticMarkup(React.createElement(Markdown, { text: '``x``' })), /`<code>x<\/code>`/, '보통 글은 전과 같음');
});

test('무작위 기호: 그린 것을 되돌리면 원문의 글자가 하나도 모자라지 않아요(정함 156)', () => {
  const { rnd, pick } = dice(20261228);
  const bits = ['*', '**', '**', '***', '_', '__', '~~', '`', '``', '```', '[', ']', '(', ')', '](', '[x](y)', '!', '<', '>', '|', '#', '-', '- ', '* ', '1. ', '2) ', '> ', '# ', '+', '.', ':', ';', "'", '"', '/', '\\', '&', '=', '$', '{', '}', '@', '%', '^',
    '7', 'a', '가', '>>', '\n>> ', '\n  > ', '``x``', 'b.js', 'https://a.b/c', 'www.a.bc', ' ', '  ', ' ', '\n', '\n', '\n\n', '\n  ', '- [x] ', '- [ ] ', '---', '\n|---|', '\t', '<br>', '&amp;'];
  for (let i = 0; i < 20000; i += 1) {
    const text = Array.from({ length: 1 + rnd(12) }, () => pick(bits)).join('');
    for (const conversation of [false, true]) {
      const html = draw(text, { conversation });
      assert.deepEqual(lostIn(text, { conversation }), [], `${i}: ${JSON.stringify(text)}\n→ ${html}`);
      assert.doesNotMatch(html.replace(/<div class="code-wrap[\s\S]*?<\/pre>/g, ''), /`<code>|<\/code>`/, `${i}: ${JSON.stringify(text)}`); // 겹친 백틱을 한 겹으로 보이지 않음
      if (html.includes('<blockquote>')) assert.ok(text.split('\n').filter((x) => x.startsWith('> ')).length >= html.split('<blockquote>').length - 1, `${i}: ${JSON.stringify(text)}`);
    }
  }
});

test('어떤 글이 와도 던지지 않아요: 링크 안의 줄 나눔 글자(U+2028·2029), 제어 글자, 깨진 글자까지. 모르는 모양은 글자 그대로', () => {
  const soft = (text, more) => renderToStaticMarkup(React.createElement(Markdown, { text, ...more }));
  for (const gap of ['\u2028', '\u2029', '\u0085', '\u000b', '\u000c']) {
    for (const text of [`[a](<b${gap}c>)`, `[a](https://x.example/y "b${gap}c")`, `![a](<b${gap}c>)`, `[a${gap}b](https://x.example)`, `<b>a${gap}b</b>`]) {
      for (const more of [{}, { html: true }, { exact: true }]) assert.match(plain(soft(text, more)) || soft(text, more), /a/, JSON.stringify(text));
    }
  }
  const { rnd, pick } = dice(7);
  const odd = ['\u2028', '\u2029', '\u0085', '\u000b', '\u000c', '\r', '\u001c', '\u001e', '\u0000', '\u001b', '\u007f', '\u00a0', '\u1680', '\u2003', '\u3000', '\ufeff', '\u200b', '\u200d', '\u202e', '\u2066', '\ud83d', '\ude00', '\ufffe', '👩\u200d💻', '🇰🇷', 'e\u0301', '\u{e0001}', '\u{10ffff}', 'İ'];
  const bits = ['*', '**', '_', '~~', '`', '```', '```js\n', '```json\n', '```ohabout-task\n', '```ohabout-activity\n', '[', ']', '](', '](<', '>)', ')', ' "', '"', '![', '<', '>', '|', '\n|---|---|\n', '# ', '- ', '1. ', '> ', '- [x] ', '<b>', '</b>', '<kbd>', '</kbd>', '<strong>', '</strong>', '<details>', '</details>', '<summary>', '</summary>',
    '<br>', '&#x41;', '&#0;', '&#xD800;', '\\', '/', '@kim', 'https://x.example/', 'www.a.bc', 'src/a.js:12', '/Users/x/a b.md', 'a', '가', ' ', '\n', '\n\n', '\n  '];
  const modes = [{}, { html: true }, { html: true, chunked: true, streaming: true, fade: [{ col: 1, key: 1 }, { col: 4, key: 2 }] }, { conversation: true, streaming: true }, { exact: true, conversation: true }];
  const files = { folder: '/Users/x', open() {}, allowed: new Set(), check: async () => [], known: () => undefined };
  for (let i = 0; i < 8000; i += 1) {
    const text = Array.from({ length: 1 + rnd(14) }, () => pick(rnd(3) ? bits : odd)).join('');
    try {
      for (const more of modes) soft(text, { names: ['kim', '김'], me: 'kim', ...more });
      renderToStaticMarkup(React.createElement(LocalFiles.Provider, { value: files }, React.createElement(Markdown, { text, html: true })));
      plainPreview(text);
      notificationLine(text);
    } catch (e) { assert.fail(`${JSON.stringify(text)}: ${e.message}`); }
  }
});

test('보통 글의 할 일 목록: 한 일과 할 일이 다르게 보여요(Mac·폰 같은 모양)', () => {
  const html = renderToStaticMarkup(React.createElement(Markdown, { text: '- [x] 확인\n- [ ] 배포' }));
  assert.match(html, /<li class="md-task-item"><span class="md-task done" role="img"[^>]*><\/span>확인<\/li><li class="md-task-item"><span class="md-task" role="img"/);
  const box = (file) => fs.readFileSync(path.join(here, file), 'utf8').match(/^\.md-task(?:\.done)? \{.*$/gm).map((x) => x.replace(/margin: [^;]+; /, ''));
  assert.equal(box('../src/styles.css').length, 2);
  assert.deepEqual(box('../../mobile/src/mobile.css'), box('../src/styles.css'));
  assert.match(fs.readFileSync(path.join(here, '../../mobile/src/mobile.css'), 'utf8'), /\.msg-body li\.md-task-item \{ list-style: none; \}/);
});

test('승인할 글은 옆으로 넘치지 않아요: 표 칸과 코드도 줄을 바꿔요(Mac 창·폰 시트 모두)', () => {
  assert.match(draw('글'), /class="msg-body selectable md-exact"/);
  const css = fs.readFileSync(path.join(here, '../src/styles.css'), 'utf8');
  const at = (x) => { const i = css.indexOf(x); assert.ok(i > 0, x); return i; };
  assert.ok(at('.md-exact.selectable, .md-exact.selectable .code-wrap pre { white-space: pre-wrap; overflow-wrap: anywhere; }') > at('.ai-text.chat-prose .code-wrap pre {'), '같은 무게라 뒤에 와야 이겨요');
  at('.md-exact.selectable .md-table :is(th, td) { min-width: 0; white-space: pre-wrap; word-break: normal; overflow-wrap: anywhere; }');
  const phone = fs.readFileSync(path.join(here, '../../mobile/src/mobile.css'), 'utf8'); // 폰은 제 스타일 파일을 써요
  for (const rule of [', .msg-body.md-exact .code-wrap pre { white-space: pre-wrap; overflow-wrap: anywhere; }', '.code-wrap::after { content: none; }', '.md-table :is(th, td) { min-width: 0; white-space: pre-wrap; word-break: normal; overflow-wrap: anywhere; }']) assert.ok(phone.includes(`.msg-body.md-exact${rule[0] === ',' ? '' : ' '}${rule}`), rule);
});

test('접는 칸·긴 코드·할 일 블록·코드 머리 글·HTML 문자도 그대로 보여요', () => {
  const seen = (text, ...want) => { const got = plain(draw(text)); for (const w of want) assert.ok(got.includes(w), `${w} ← ${got}`); };
  seen('확인만 해요\n<details><summary>참고</summary>\nrm -rf ~/work\n</details>', '<details>', 'rm -rf ~/work');
  assert.doesNotMatch(draw('<details><summary>참고</summary>\nrm -rf ~/work\n</details>'), /<details/, '접히는 칸으로 만들지 않아요');
  const long = Array.from({ length: 60 }, (_, i) => `echo ${i}`).join('\n');
  seen(`\`\`\`sh\n${long}\nrm -rf ~/work\n\`\`\``, 'echo 30', 'rm -rf ~/work');
  seen('확인해요\n```ohabout-task\n{"id":1,"state":"rm -rf ~/work"}\n```\n끝', 'rm -rf ~/work', '끝');
  seen('```ohabout-activity\n{"kind":"poll","question":"무엇?","options":["가","나"],"x":"rm -rf ~/work"}\n```', 'rm -rf ~/work');
  seen('```sh rm -rf ~/work\nls\n```', 'rm -rf ~/work', 'ls');
  seen('```\nls\n``` rm -rf ~/work\n```', 'rm -rf ~/work');
  seen('글&#8238;뒤집기', '&#8238;');
  assert.ok(!/[\u202a-\u202e]/.test(draw('글&#8238;뒤집기')), '글자 방향을 바꾸는 글자로 풀지 않아요');
});

test('보통 대화 글은 예전 그대로 그려요(접는 칸·긴 코드 접기·링크 글자)', () => {
  const soft = (text) => renderToStaticMarkup(React.createElement(Markdown, { text }));
  assert.match(soft('<details><summary>참고</summary>\n안쪽\n</details>'), /<details class="md-details">/);
  assert.equal(plain(soft('[문서](https://a.example/x)')), '문서');
  assert.doesNotMatch(plain(soft(`\`\`\`\n${Array.from({ length: 60 }, (_, i) => `줄${i}.`).join('\n')}\n\`\`\``)), /줄50\./);
});

test('승인 내용 칸: PC 작업 확인만 꾸며요. 봇 설정·명령·보통 글은 적힌 그대로', () => {
  const detail = '버전을 확인해요\n\n**봇이 지금까지 쓴 답**';
  const phone = { id: 1, kind: 'tool', tool: 'PC 작업', detail, svcBot: { botId: 1, pcWork: true } };
  assert.equal(approvalView(phone).prose, true);
  assert.equal(approvalView({ ...phone, kind: 'svcRun', svcBot: { botId: 1 } }).prose, true, 'Mac 의 같은 요청');
  assert.ok(!approvalView({ ...phone, svcBot: { botId: 1, settings: true } }).prose, '봇 설정은 글자 그대로');
  assert.ok(!approvalView({ id: 2, kind: 'tool', tool: 'Bash', detail: 'ls **', svcBot: { botId: 1 } }).prose);
  const body = (a, view) => renderToStaticMarkup(React.createElement(AskView.Provider, { value: view }, React.createElement(AskBody, { v: approvalView(a) })));
  assert.match(body(phone, { full: true }), /<b>봇이 지금까지 쓴 답<\/b>/);
  assert.match(body({ ...phone, svcBot: { botId: 1, settings: true } }, { full: true }), /\*\*봇이 지금까지 쓴 답\*\*/);
  // 카드에서는 네 줄까지만이고 나머지는 [끝까지 보기]로 여는 시트에서
  assert.match(body({ ...phone, detail: `${detail}\n1\n2\n3\n4` }, { lines: 4, onMore() {}, onHide() {} }), /pm-fold/);
  assert.match(body({ ...phone, detail: `${detail}\u202e` }, { full: true }), /pm-warn/, '보이지 않는 글자가 있다고 알려요');
});

test('Mac 승인 창도 같은 규칙으로 그려요', () => {
  const src = fs.readFileSync(path.join(here, '../src/dialogs/ApprovalDialog.jsx'), 'utf8');
  assert.match(src, /\{prose \? <div className="ai-plan-body selectable"><Markdown conversation exact text=\{detail\}/);
});
