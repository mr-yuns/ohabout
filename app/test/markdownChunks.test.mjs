import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// 쓰는 중인 긴 답을 빈 줄 덩어리로 나눠 그려도(chunked) 한 번에 그린 것과 HTML 이 같아야 해요(PERF-w7, 모양 그대로).
// 글이 한 글자씩 자라는 모든 순간을 쓰는 중(streaming)·끝남 둘 다 비교해요.
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-mdc-'));
const out = path.join(dir, 'md.mjs');
await build({ entryPoints: [new URL('../src/lib/markdown.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { Markdown, markdownChunks } = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
fs.rmSync(dir, { recursive: true, force: true });

const render = (text, props) => renderToStaticMarkup(React.createElement(Markdown, { text, conversation: true, html: true, ...props }));

const CORPUS = [
  '# 제목\n\n첫 문단 **굵게** 와 `코드`\n둘째 줄\n\n## 둘째\n\n- 하나\n- 둘\n\n  들여쓴 이어짐\n- 셋\n\n1. 가\n2. 나\n\n본문 [링크](https://example.invalid/a) 끝',
  '앞 글\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n뒤 글\n\n- 항목\n\n  ```sh\n  npm test\n\n  ok\n  ```\n\n다음 문단',
  '| a | b |\n|---|:-:|\n| 1 | 2 |\n\n> 인용 하나\n> 인용 둘\n\n> 다른 인용\n\n---\n\n<details><summary>접기</summary>\n\n안쪽 글\n\n- 안쪽 항목\n</details>\n\n끝 줄<br>\n\n- [ ] 할 일\n- [x] 끝난 일\n\n마지막',
  '문단\n\n\n\n여러 빈 줄 뒤\n\n  들여쓴 글 하나\n\n* 별 목록\n\n  * 하위\n\n보통 글 src/pay/checkout.ts:12 와 ~~취소~~\r\n\r\n윈도 줄바꿈',
];

test('덩어리로 나눠 그려도 한 번에 그린 것과 같아요(자라는 모든 순간, 쓰는 중·끝남)', () => {
  for (const text of CORPUS) {
    for (let n = 1; n <= text.length; n++) {
      const t = text.slice(0, n);
      for (const streaming of [true, false]) {
        assert.equal(render(t, { streaming, chunked: true }), render(t, { streaming }), `${JSON.stringify(t.slice(-40))} streaming=${streaming}`);
      }
    }
  }
});

test('덩어리는 글이 자라도 앞 덩어리가 그대로예요(끝난 덩어리는 다시 해석하지 않음)', () => {
  const text = CORPUS[0] + '\n\n' + CORPUS[1];
  let prev = [];
  for (let n = 1; n <= text.length; n++) {
    const now = markdownChunks(text.slice(0, n));
    // 마지막 하나 말고는 이전 덩어리가 시작·글 모두 그대로 남아요.
    for (const c of prev.slice(0, -1)) assert.ok(now.some((x) => x.start === c.start && x.text === c.text), `n=${n} start=${c.start}`);
    prev = now;
  }
  assert.ok(prev.length >= 6, `덩어리 ${prev.length}`);
});

test('코드 블록·접는 칸·이어지는 목록 안에서는 나누지 않아요', () => {
  assert.equal(markdownChunks('```\na\n\nb\n```\nx\n').length, 1);
  assert.equal(markdownChunks('<details>\n\na\n\nb\n</details>\n').length, 1);
  assert.equal(markdownChunks('- a\n\n- b\n\nc\n').length, 2);
  assert.deepEqual(markdownChunks('가\n\n나\n').map((c) => c.text), ['가', '나\n']);
});

test('막 드러난 단어(fade)는 마지막 줄만 감싸고, 글자는 그대로이며 꾸밈 가운데는 자르지 않아요', () => {
  const strip = (h) => h.replace(/<[^>]+>/g, '');
  const text = '첫 문단\n\n둘째 **굵은 글** 과 `코드` 그리고 끝 단어';
  const last = text.split('\n').at(-1);
  const plain = render(text, { streaming: true, chunked: true });
  assert.doesNotMatch(plain, /ai-word-in/, '나타남이 없으면 HTML 그대로');
  for (let col = 0; col < last.length; col++) {
    const faded = render(text, { streaming: true, chunked: true, fade: [{ col, key: 1000 + col, level: 1 }] });
    assert.equal(strip(faded), strip(plain), `col ${col}`);
    const spans = (faded.match(/class="ai-word-in"/g) || []).length;
    const b0 = last.indexOf('**');
    const c0 = last.indexOf('`');
    const inside = (col > b0 && col < last.indexOf('**', b0 + 2) + 2) || (col > c0 && col < last.indexOf('`', c0 + 1) + 1);
    if (inside) assert.equal(spans, 0, `굵게·코드 가운데(col ${col})는 자르지 않음`);
    else assert.equal(spans, 1, `col ${col}`);
  }
  // 목록 항목 내용도
  const list = render('- 하나\n- 둘 셋', { streaming: true, chunked: true, fade: [{ col: 4, key: 7, level: 2 }] });
  assert.match(list, /<li>둘 <span class="ai-word-in" data-l="2">셋<\/span><\/li>/);
});
