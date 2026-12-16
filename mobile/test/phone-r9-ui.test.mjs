// 2026-12 r9(소유자 결정): 폰 화면 두 곳이 다시 어긋나지 않게 지키는 검사예요.
//   1. 이모지 판의 "자주 사용" 줄: 8개가 7칸 판에 놓여 한 개만 다음 줄로 넘어갔어요. 폰은 한 줄 칸 수(7)만큼만 보이고,
//      판은 폭과 관계없이 7칸이라 375·320 폭에서도 한 줄을 꽉 채워요. Mac 이모지 판(8칸)은 그대로예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');

let vite;
let picker;
let parts;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  picker = await vite.ssrLoadModule('/@fs' + new URL('../../app/src/components/EmojiPicker.jsx', import.meta.url).pathname);
  parts = await vite.ssrLoadModule('/src/ui/parts.jsx');
});
test.after(() => vite?.close());

const frequentRow = (props) => {
  const html = renderToStaticMarkup(React.createElement(picker.default, { onPick() {}, ...props }));
  const grid = html.match(/<div class="emoji-grid">(.*?)<\/div>/);
  assert.ok(grid, 'frequent row rendered');
  return [...grid[1].matchAll(/class="emoji-btn/g)].length;
};

test('phone emoji picker shows one full row of frequent emoji; the Mac keeps all of them', () => {
  assert.equal(parts.EMOJI_COLUMNS, 7);
  assert.equal(frequentRow({ quickCount: parts.EMOJI_COLUMNS }), 7, 'phone: one full row');
  assert.equal(frequentRow({}), picker.QUICK_EMOJI.length, 'Mac default: every frequent emoji');
  assert.equal(picker.QUICK_EMOJI.length, 8, 'the shared list is unchanged');
});

test('both phone emoji sheets cap the frequent row at the grid column count', () => {
  for (const file of ['../src/ui/Composer.jsx', '../src/ui/RoomScreen.jsx']) {
    const src = read(file);
    const uses = [...src.matchAll(/<EmojiPicker\b[^>]*/g)].map((m) => m[0]);
    assert.ok(uses.length > 0, file);
    for (const use of uses) assert.match(use, /quickCount=\{EMOJI_COLUMNS\}/, file);
  }
});

test('phone emoji grids have a fixed 7-column row at every width', () => {
  const rule = css.match(/\.emoji-row, \.emoji-grid \{([^}]*)\}/);
  assert.ok(rule);
  assert.match(rule[1], /grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/);
  assert.doesNotMatch(rule[1], /auto-fit|auto-fill/, 'column count must not depend on the phone width');
  const btn = css.match(/\.emoji-btn \{([^}]*)\}/)[1];
  assert.match(btn, /min-height: 44px/, 'tap height stays 44');
  assert.match(btn, /min-width: 0/, 'a 44px minimum width would overflow 7 columns on a 320 phone');
});
