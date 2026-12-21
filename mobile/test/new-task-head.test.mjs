// 폰 새 작업 시트(ui/HomeAi.jsx StartBox): 제목 줄이 플랫폼을 말하므로(아이콘 · "새 작업 · 플랫폼") 입력칸 아래 플랫폼 칩은 이름 없이 마크 · 모델 · 강도예요.
// Mac 새 작업 화면(히어로 마크·문구 + 이름 없는 칩)과 같은 규칙이에요. 칩에서 플랫폼을 바꾸면 제목도 따라 바뀌어요(connection).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko, en } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const noop = () => {};

let vite;
let chip;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  chip = await vite.ssrLoadModule('/src/ui/AiChip.jsx');
});
test.after(() => vite?.close());

test('이름을 숨긴 칩: 칩 글에는 이름이 없고 마크·모델만, 화면 읽기에는 이름까지', () => {
  const html = renderToStaticMarkup(React.createElement(chip.AiChip, { icon: 'claude', name: 'Claude Code', detail: 'Opus · 높음', hideName: true, onOpen: noop }));
  assert.doesNotMatch(html, /ai-chip-name/);
  assert.match(html, /class="agent-icon"/);
  assert.match(html, /<span class="ai-chip-model">Opus · 높음<\/span>/);
  assert.match(html, /aria-label="Claude Code · Opus · 높음"/);
  // 이름을 숨기지 않은 칩(작업 공간·봇 칩)은 예전 그대로
  const shown = renderToStaticMarkup(React.createElement(chip.AiChip, { icon: 'claude', name: 'Claude Code', detail: 'Opus', onOpen: noop }));
  assert.match(shown, /<b class="ai-chip-name">Claude Code<\/b>/);
});

test('새 작업 시트: 제목 줄에 플랫폼 아이콘과 "새 작업 · 플랫폼", 칩은 이름 없이', () => {
  const src = read('../src/ui/HomeAi.jsx');
  assert.match(src, /title=\{connection \? t\('mobile\.aiHome\.newTaskWith', \{ name: label \}\) : t\('solo\.newTask'\)\} titleLead=\{connection \? <PlatformIcon id=\{connection\} label=\{label\} size=\{20\} \/> : null\}/);
  assert.match(src, /<AiChip icon=\{connection \|\| 'none'\} name=\{label\} hideName=\{!!connection\} detail=/);
  // 칩에서 플랫폼을 고르면 connection 이 바뀌어 제목·칩이 함께 바뀌어요
  assert.match(src, /const changeAgent = id => \{ setConnection\(id\);/);
  assert.match(src, /onAgent=\{changeAgent\}/);
  assert.equal(ko('mobile.aiHome.newTaskWith', { name: 'Codex' }), '새 작업 · Codex');
  assert.equal(en('mobile.aiHome.newTaskWith', { name: 'Codex' }), 'New task · Codex');
});

test('시트 제목의 앞 아이콘은 내 봇 시트와 같은 자리·같은 모양(Sheet titleLead)', () => {
  assert.match(read('../src/ui/parts.jsx'), /className=\{`sheet-title\$\{titleLead \? ' has-lead' : ''\}`\}>\{titleLead\}\{title/);
  assert.match(read('../src/mobile.css'), /\.sheet-title\.has-lead \{ display: flex; align-items: center; gap: var\(--sp-2\); \}/);
});
