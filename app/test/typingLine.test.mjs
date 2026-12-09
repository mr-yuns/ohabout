// 입력 중 표시가 메시지 목록을 움직이지 않는지: 표시는 목록 안의 줄이 아니라 입력칸 위에 떠 있는 자리(.dock > .typing-line)에 글만 바꿔 넣어요.
// 예전에는 목록 끝(.thread-inner)에 줄이 생겼다 없어져 목록 높이가 바뀌고, 맨 아래를 보던 중이면 목록이 위로 올라갔다 내려왔어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { typingNames } from '../src/lib/typing.js';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-typing-line-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(rel, import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.png': 'empty' } });
  return import(pathToFileURL(out).href);
}

test('입력 중인 사람 이름은 구성원 목록의 이름이고, 나와 구성원이 아닌 사람은 빼요', () => {
  const members = [{ userId: 1, name: '나' }, { userId: 2, name: '이동료' }, { userId: 3, name: 'Kim' }];
  assert.deepEqual(typingNames([{ userId: 1 }, { userId: 2, name: '가짜 이름' }, { userId: 9, name: '밖' }, { userId: 3 }], members, 1), ['이동료', 'Kim']);
  assert.deepEqual(typingNames(undefined, members, 1), []);
  assert.deepEqual(typingNames([{ userId: 2 }], undefined, 1), []);
});

test('입력 중 자리는 아무도 없을 때도 같은 상자로 그려 두고 글만 바꿔요(생기고 없어질 때 다른 요소가 밀리지 않게)', async () => {
  const { default: TypingLine } = await load('../src/components/TypingLine.jsx', 'typing-line');
  const empty = renderToStaticMarkup(React.createElement(TypingLine, { names: [] }));
  const one = renderToStaticMarkup(React.createElement(TypingLine, { names: ['이동료'] }));
  const two = renderToStaticMarkup(React.createElement(TypingLine, { names: ['이동료', 'Kim'] }));
  const box = '<div class="typing-line" role="status" aria-live="polite">';
  assert.equal(empty, `${box}</div>`);
  assert.ok(one.startsWith(box) && one.includes('이동료'), one);
  assert.ok(two.startsWith(box) && two.includes('이동료, Kim'), two);
});

test('입력 중 표시는 목록 밖 입력칸 위(.dock)에만 있고, 목록 끝에는 줄을 넣지 않아요', () => {
  const room = src('src/components/Room.jsx');
  const listStart = room.indexOf('<div className="thread-inner">');
  const dockStart = room.indexOf('<div className="dock">\n', listStart);
  assert.ok(listStart > 0 && dockStart > listStart);
  const list = room.slice(listStart, dockStart);
  assert.doesNotMatch(list, /chat\.room\.typing|TypingLine|typers/, '목록 안에는 입력 중 줄이 없음');
  assert.match(room.slice(dockStart, dockStart + 400), /<TypingLine names=\{typers\} \/>/, '입력칸 묶음(.dock) 맨 앞의 떠 있는 자리');
  // 입력 중 표시가 바뀌어도 맨 아래로 다시 내리지 않아요(목록 높이가 그대로라 내릴 일이 없음).
  const follow = room.match(/if \(el && stick\.current\) el\.scrollTop = el\.scrollHeight;\n {2}\}, \[([^\]]*)\]\);/);
  assert.ok(follow, '맨 아래 따라가기 효과');
  assert.doesNotMatch(follow[1], /typing/);
});

test('떠 있는 자리는 흐름 밖(absolute)이고, 목록 아래 여백이 그 높이보다 커서 마지막 글을 가리지 않아요', () => {
  const css = src('src/styles.css');
  const fidelity = src('src/chatFidelity.css');
  const rule = css.match(/\.dock > \.typing-line \{([^}]*)\}/);
  assert.ok(rule, '.dock > .typing-line 규칙');
  assert.match(rule[1], /position: absolute;/);
  assert.match(rule[1], /bottom: 100%;/);
  assert.match(rule[1], /height: var\(--typing-h\);/);
  assert.match(rule[1], /pointer-events: none;/);
  const h = Number(css.match(/\.dock \{ --typing-h: (\d+)px;/)?.[1]);
  const pad = Number(fidelity.match(/\.thread-inner \{[^}]*padding: \d+px \d+px (\d+)px;/)?.[1]);
  assert.ok(h > 0 && pad >= h, `목록 아래 여백 ${pad}px ≥ 입력 중 자리 ${h}px`);
  assert.match(css, /\.dock \{[^}]*position: relative;/, '자리의 기준은 입력칸 묶음');
});
