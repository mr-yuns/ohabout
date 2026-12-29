// 빈 화면 부품(ui.jsx 의 Empty): 아이콘 32, 제목 끝 마침표 없음, 단추는 주 1 + 보조 1 까지. 폰 parts.jsx 의 Empty 도 같은 규칙입니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-empty-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const read = (rel) => fs.readFileSync(path.join(here, rel), 'utf8');
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [path.join(here, rel)], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty' } });
  return import(pathToFileURL(out).href);
}
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

test('Empty: 제목 끝 마침표를 그리지 않고, 설명·단추는 있을 때만', async () => {
  const { Empty } = await load('../src/ui.jsx', 'ui');
  const html = renderToStaticMarkup(React.createElement(Empty, { title: '참여한 채널이 없어요.', desc: '새 채널을 만들어 보세요' }));
  assert.match(html, /<h2>참여한 채널이 없어요<\/h2>/);
  assert.match(html, /<p>새 채널을 만들어 보세요<\/p>/);
  assert.doesNotMatch(html, /<button/);
  assert.doesNotMatch(html, /empty-actions/);
});

test('Empty: 단추는 주 단추 1 + 보조 단추 1 까지, 주 단추가 먼저', async () => {
  const { Empty } = await load('../src/ui.jsx', 'ui2');
  const html = renderToStaticMarkup(React.createElement(Empty, { title: '아직 에이전트가 없어요', primary: { label: '에이전트 연결', onClick() {} }, secondary: { label: '다시 확인', onClick() {} } }));
  assert.equal((html.match(/<button/g) || []).length, 2);
  assert.match(html, /class="btn primary"[^>]*>에이전트 연결<\/button><button[^>]*class="btn"[^>]*>다시 확인<\/button>/);
  const one = renderToStaticMarkup(React.createElement(Empty, { title: '없어요', secondary: { label: '닫기' } }));
  assert.equal((one.match(/<button/g) || []).length, 1);
  assert.doesNotMatch(one, /primary/);
});

test('빈 화면 제목에 쓴 글자(Mac EmptyState·Empty, 폰 Empty)는 마침표로 끝나지 않음', () => {
  const bad = [];
  for (const rel of ['../src', '../../mobile/src']) {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.jsx') ? [path.join(d, e.name)] : []));
    for (const file of walk(path.join(here, rel))) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/<(?:EmptyState|Empty)\b[^>]*?\btitle="([^"]*)"/g)) if (/[.。]$/.test(m[1])) bad.push(`${path.basename(file)}: ${m[1]}`);
      // title={T.none} 처럼 상수를 넘기는 곳: 같은 파일(또는 import 한 글 상수 파일)에서 그 이름의 글을 찾아 봅니다.
      for (const m of src.matchAll(/<(?:EmptyState|Empty)\b[^>]*?\btitle=\{(\w+)\.(\w+)\}/g)) {
        const texts = [src, ...fs.readdirSync(path.dirname(file)).filter((f) => /^(?:.*[tT]ext|.*strings?)\.(?:js|mjs)$/.test(f)).map((f) => fs.readFileSync(path.join(path.dirname(file), f), 'utf8'))];
        for (const t of texts) for (const k of t.matchAll(new RegExp(`\\b${m[2]}:\\s*(['"])([^'"\\n]*)\\1`, 'g'))) if (/[.。]$/.test(k[2])) bad.push(`${path.basename(file)}: ${m[1]}.${m[2]} = ${k[2]}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('모양: 아이콘 32 · 바탕 타일 없음(Mac·폰), 단추 줄은 가운데 정렬 간격 8', () => {
  const mac = read('../src/styles.css');
  assert.match(mac, /\.empty-icon \{[^}]*min-width: 32px; height: 32px;[^}]*\}/);
  assert.match(mac, /\.empty-icon > svg \{ width: 32px; height: 32px; \}/);
  assert.doesNotMatch(mac.match(/\.empty-icon \{[^}]*\}/)[0], /background/);
  const phone = read('../../mobile/src/mobile.css');
  assert.match(phone, /\.empty-icon \{[^}]*width: 2rem; height: 2rem;[^}]*\}/);
  assert.doesNotMatch(phone.match(/\.empty-icon \{[^}]*\}/)[0], /background/);
  assert.match(read('../../mobile/src/ui/parts.jsx'), /<Glyph size=\{32\} \/>/);
});
