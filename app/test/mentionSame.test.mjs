// 모두 부르기(meta.mentionAll)와 말풍선 색은 같은 판단이에요: 실제로 그린 말풍선에서 모두 표기에 색이 있으면 부르고, 없으면 부르지 않아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { callsEveryone, draftMentionRanges, mentionSource, showsMentionAll } from '../src/lib/mentions.js';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-mention-')); // react 를 앱의 node_modules 에서 찾게 앱 폴더 안에 둬요
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'md.mjs');
await build({ entryPoints: [new URL('../src/lib/markdown.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { Markdown } = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const coloured = (text) => /class="mention me">@(?:all|everyone|전체|모두)</i.test(renderToStaticMarkup(React.createElement(Markdown, { text, names: [], me: '나' })));

const CALL = ['@Everyone', '@전체에게 알려요', '줄\n@all\n줄', '**@everyone** 확인', '~~@all~~', '*@all*', '_@all_ 봐 주세요', '**굵게 *@all* 기울임**', '> @everyone 인용', '- @all 목록', '# @모두', '| a | b |\n|---|---|\n| @all | 1 |',
  '`코드` 뒤 @all', '```\n코드\n```\n@everyone', '[글](https://x.io) @all', 'https://x.io @all', '\\`@all\\`', '<b>@all</b>', '`` 한 줄에 @all', '@everyone/README.md'];
const NOT = ['`@everyone`', '앞 `x @all y` 뒤', '```\n@everyone\n```', '```js\n@all', '  ```\n  @전체\n  ```', 'https://x.io/@everyone', '<https://x.io/@all>', 'www.x.io/@all', '[@all](https://x.io)', '[문서](/@everyone)', '![@all](https://x.io/a.png)', 'a@all.com', '@allen', '`a` `@all`', '**`@all`**'];

test('색이 있으면 부르고, 색이 없으면 부르지 않아요', () => {
  for (const text of CALL) assert.deepEqual([coloured(text), callsEveryone(text)], [true, true], text);
  for (const text of NOT) assert.deepEqual([coloured(text), callsEveryone(text)], [false, false], text);
});

test('스레드에서 채널에도 보낸 사본은 표시가 없어도 색이 있고, 부르지 않은 글과 1:1 은 색이 없어요', () => {
  assert.deepEqual([{ mentionAll: true }, { fromThread: 7 }, {}, undefined].map((m) => showsMentionAll(m)), [true, true, false, false]);
  assert.deepEqual([{ mentionAll: true }, { fromThread: 7 }].map((m) => showsMentionAll(m, true)), [false, false]);
});

test('모두를 부르지 않은 글의 "@Everyone" 은 Eve 가 있어도 "@Eve" 까지만 칠하지 않아요', () => {
  const marks = (text, names) => draftMentionRanges(text, mentionSource(names, false)).map(([a, b]) => text.slice(a, b));
  assert.deepEqual(marks('@Everyone 과 @Eve, @전체에게 @전하나', ['Eve', '전', '전하나']), ['@Eve', '@전하나']);
  assert.deepEqual(marks('@Everyone Kim 과 @all', ['Everyone Kim', 'Eve']), ['@Everyone Kim']);
  assert.equal(mentionSource([], false), '');
});

test('입력칸도 같은 자리만 칠해요', () => {
  const marks = (text) => draftMentionRanges(text, mentionSource(['가나'])).map(([a, b]) => text.slice(a, b));
  assert.deepEqual(marks('`@all` [@가나](https://x.io) https://x.io/@all **@가나** @Everyone'), ['@가나', '@Everyone']);
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  // 부르지 않은 글(봇·옛 앱이 쓴 글, 1:1)의 "@all" 에는 색이 없어요: Mac·iPhone 모두 표시(meta.mentionAll)를 봐요
  assert.match(read('src/components/Message.jsx'), /includeAll=\{showsMentionAll\(m\.meta, ctx\.dm\)\}/);
  assert.equal(read('../mobile/src/ui/Message.jsx').match(/includeAll=\{showsMentionAll\(m\.meta, place === 'dm'\)\}/g)?.length, 6);
});
