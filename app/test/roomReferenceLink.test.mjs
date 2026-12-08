// 근거 출처 줄(RoomReferenceLink): http·https 주소만 누를 수 있는 링크로, 도구로 이어 읽은 문서(tool:…)는 누를 수 없는 글로 그려요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-room-ref-link-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const out = path.join(dir, 'link.mjs');
await build({ entryPoints: [fileURLToPath(new URL('../src/components/RoomLink.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty' } });
const { RoomReferenceLink } = await import(pathToFileURL(out).href);
const html = url => renderToStaticMarkup(React.createElement(RoomReferenceLink, { url }));

test('http 주소는 누르면 열리는 링크로 그린다', () => {
  const a = html('https://design.example.test/policy');
  assert.match(a, /^<a [^>]*href="https:\/\/design\.example\.test\/policy"/);
});

test('도구로 이어 읽은 문서(tool:…)는 링크 모양·역할 없이 글로만 그린다', () => {
  const s = html('tool:getPage {"pageId":"42"}');
  assert.doesNotMatch(s, /<a[\s>]/);
  assert.doesNotMatch(s, /role="link"|tabindex/i);
  assert.match(s, /getPage \{&quot;pageId&quot;:&quot;42&quot;\}/);
});
