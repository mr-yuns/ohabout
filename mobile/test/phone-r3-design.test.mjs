// 2026-12 폰 개편(Claude·Codex 모바일 앱처럼 깔끔하게): 글자 단계·칩·시트·큰 제목 아래 한 줄(B0).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');
const root = /:root \{([\s\S]*?)\n\}/.exec(css)[1];
const rem = (name) => Number(new RegExp(`--${name}: ([.0-9]+)rem;`).exec(root)?.[1]);

test('B0 글자 단계: 본문 16 · 보조 14 · 캡션 12(이보다 작은 글자 없음) · 큰 제목 30', () => {
  assert.equal(rem('fs-body'), 1);
  assert.equal(rem('fs-sub'), 0.875);
  assert.equal(rem('fs-caption'), 0.75);
  assert.equal(rem('fs-hero'), 1.875);
  for (const [, v] of root.matchAll(/--fs-[a-z0-9-]+: ([.0-9]+)rem;/g)) assert.ok(Number(v) >= 0.75, `${v}rem 은 12 보다 작아요`);
});

test('B0 칩: 거르기 칩 32(누르는 자리 44), 상태 칩은 24(--h-tag), 칩 줄은 상자 없이', () => {
  assert.match(root, /--h-chip: 32px;/);
  assert.match(root, /--h-tag: 24px;/);
  assert.match(css, /\.chat-chip \{[^}]*height: var\(--h-chip\);/);
  assert.match(css, /\.chat-chip::after \{ content: ''; position: absolute; inset: -6px -2px; \}/);
  assert.doesNotMatch(/\.chat-chips \{[^}]*\}/.exec(css)[0], /background|box-shadow/);
  assert.match(css, /\n\.chip \{[^}]*height: var\(--h-tag\);/);
});

test('B0 시트 한 모양: 줄 높이 48, ✕ 는 full 시트에서만 보임, 묶음 사이 가는 선', () => {
  const parts = read('../src/ui/parts.jsx');
  assert.match(parts, /export function Sheet\(\{ open, onClose, title, children, head, onPull = null, replace = false, full = false \}\)/);
  assert.match(parts, /className=\{`sheet\$\{full \? ' full' : ''\}`\}/);
  assert.match(css, /\.sheet-item \{[^}]*min-height: max\(var\(--row-1\), var\(--tap\)\);/);
  assert.match(root, /--row-1: 48px; --row-2: 64px; --row-face: 68px;/);
  assert.match(css, /\.sheet-group \+ \.sheet-group \{/);
});

test('B0 큰 제목 아래 한 줄(sub)은 하나만', () => {
  const tab = read('../src/ui/tabParts.jsx');
  assert.match(tab, /export function BigTitle\(\{ title, sub = null \}\)/);
  assert.match(tab, /<div className="big-sub">\{sub\}<\/div>/);
  assert.match(css, /\.big-sub-btn \{[^}]*min-height: var\(--tap\);/);
});
