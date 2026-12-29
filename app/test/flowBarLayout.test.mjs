// 머리글 아래 진행 줄(FlowBar): 공지 줄과 같은 가운데 열 안에 [단계 ›] [● 상태 글 · 할 일] [바로 가기 단추] 차례.
// 예전에는 단추가 열 밖 오른쪽 끝에 떨어져 있어 어느 글의 동작인지, 단계 열기(›)와 무엇이 다른지 헷갈렸어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-flow-bar-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

test('flow bar keeps the action next to its status text inside the centered column', async () => {
  const out = path.join(dir, 'bar.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/components/FlowBar.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.png': 'empty' } });
  const { default: FlowBar } = await import(pathToFileURL(out).href);
  const line = { n: '④', label: 'Build', text: 'Owner has not replied. You can move it on', tone: 'warn', countText: 'To-dos 3/5', checks: 0, aria: 'x', cta: { kind: 'advance', label: 'Move on' } };
  const html = renderToStaticMarkup(React.createElement(FlowBar, { line, open: false, onToggle() {}, onCta() {} }));
  const inner = html.indexOf('class="flow-bar-in"');
  const btn = html.indexOf('class="flow-bar-btn"');
  const chev = html.indexOf('class="flow-bar-chev"');
  const text = html.indexOf('class="flow-bar-text"');
  const act = html.indexOf('class="flow-bar-actions"');
  assert.ok(inner > 0 && inner < btn && btn < chev && chev < text && text < act, html);
  // ›(진행 현황 열기)는 단계 이름 묶음 안, 단추는 같은 열 안에서 글 바로 뒤
  assert.match(html, /class="flow-bar-stage">.*class="flow-bar-chev"/);
  assert.ok(html.slice(act).includes('Move on'));
  assert.ok(!renderToStaticMarkup(React.createElement(FlowBar, { line: { ...line, cta: null }, open: true, onToggle() {}, onCta() {} })).includes('flow-bar-actions'));
  const css = src('src/flow.css');
  assert.match(css, /\.flow-bar-in \{[^}]*max-width: calc\(var\(--col\) \+ 48px\);[^}]*margin: 0 auto; padding: 0 var\(--cmp-gutter\);/);
  assert.match(css, /\.flow-bar-btn \{[^}]*flex: 0 1 auto;/);
  assert.doesNotMatch(css, /\.flow-bar-cta \{[^}]*margin-right: var\(--cmp-gutter\)/);
});
