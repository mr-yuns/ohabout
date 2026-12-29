// V8 의 결함(node 26·앱에 든 Electron 45 에서 확인, 2026-12-24): u 정규식이 `^` 없이 되풀이 없는 대괄호와 `$` 로 끝나고 그 대괄호에 큰 글자(U+10000 위, 이모지 등)가 들면
// 글 끝의 큰 글자를 놓쳐요. /[\p{Extended_Pictographic}]$/u.test('👩') 이 false 예요. 대괄호를 (?:…|…) 로 풀면 맞아요.
// 승인 카드가 👩‍💻 를 "보이지 않는 글자"로 센 까닭이라, 같은 모양이 다시 생기지 않게 앱 소스를 훑어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hasUnseen, showUnseen } from '../core/askParts.mjs';

const root = new URL('../../', import.meta.url);
const SKIP = new Set(['node_modules', 'dist', 'build', 'release', 'ios', 'android', 'public']);
const walk = (dir) => fs.readdirSync(new URL(`${dir}/`, root), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (SKIP.has(e.name) ? [] : walk(`${dir}/${e.name}`)) : /\.(?:[cm]?js|jsx)$/.test(e.name) ? [`${dir}/${e.name}`] : []));

const LITERAL = /\/((?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+)\/([a-z]*)/g;
const CLASS_END = /(?<!\\)\[((?:[^\]\\]|\\.)*)\]\)*\$/gu;
const BIG = /^\^|\\[pPSWD]|\\u\{[0-9a-f]{5,}\}|[\u{10000}-\u{10ffff}]/iu;
/** 한 줄에서 걸리는 정규식들 */
const risky = (line) => [...line.matchAll(LITERAL)].filter(([, body, flags]) => flags.includes('u') && !body.startsWith('^') && [...body.matchAll(CLASS_END)].some(([, inside]) => BIG.test(inside))).map(([all]) => all);

test('훑기가 걸러야 할 모양과 아닌 모양', () => {
  for (const s of ['/[\\p{Extended_Pictographic}#]$/u', '/(?:[\\p{Emoji}])$/gu', '/[^a]$/u', '/[\u{1f469}x]$/u', '/[\\u{1f469}]$/u']) assert.equal(risky(`x = ${s};`).length, 1, s);
  for (const s of ['/^[\\p{Emoji}]$/u', '/[\\p{Emoji}]+$/u', '/(?:\\p{Emoji}|[#*0-9])$/u', '/[a-z]$/u', '/[^a]$/', '/[\\p{L}]/u', '/^[^a]$/u']) assert.deepEqual(risky(`x = ${s};`), [], s);
});

test('앱 소스에 큰 글자를 놓치는 정규식이 없음', () => {
  const files = ['app/core', 'app/electron', 'app/src', 'mobile/src', 'server/src'].flatMap(walk);
  assert.ok(files.length > 300, String(files.length));
  const found = files.flatMap((f) => fs.readFileSync(new URL(f, root), 'utf8').split('\n').flatMap((line, i) => risky(line).map((r) => `${f}:${i + 1} ${r}`)));
  assert.deepEqual(found, []);
});

test('이어 붙인 이모지는 보이지 않는 글자로 세지 않고, 글자 뒤에 숨긴 것은 셈', () => {
  for (const s of ['👩‍💻', '👩🏽‍💻 일', '❤️', '1️⃣', '👨‍👩‍👧', '✅']) { assert.equal(hasUnseen(s), false, s); assert.equal(showUnseen(s), s); }
  assert.equal(showUnseen('rm\u200d x'), 'rm⟨U+200D⟩ x');
  assert.equal(showUnseen('👩\u200drm'), '👩⟨U+200D⟩rm', '뒤가 그림 글자가 아니면 표시');
});

test('보이지 않는 글자는 숫자·#·* 뒤에서도, 겹쳐 있어도 표시해요. 그림 글자를 만드는 것만 봐줘요', () => {
  for (const s of ['1️⃣ #️⃣ *️⃣', '🏳️‍🌈', '👁️‍🗨️', '🧑🏽‍❤️‍💋‍🧑🏻', '☎︎', '🇰🇷', '‼️ ™️ ㊗️ 🅰️']) assert.equal(showUnseen(s), s);
  const hidden = [];
  for (let c = 0; c <= 0x10ffff; c += 1) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const s = String.fromCodePoint(c);
    if (/^[\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800\ufffc\u{1d159}\u{13441}\u{16fe4}]$/u.test(s) || (/^\p{Zs}$/u.test(s) && s !== ' ' && s !== '\u3000')) hidden.push(s);
  }
  assert.ok(hidden.length > 4000, String(hidden.length));
  for (const s of hidden) for (const at of ['a', '1', '#', '*', '가', '❤\ufe0f', '\u20e3']) assert.ok(showUnseen(`${at}${s}b`).includes(`⟨U+${s.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`), `${at} ${s.codePointAt(0).toString(16)}`);
  for (const s of hidden) assert.ok(showUnseen(`❤${s}${s}`).includes('⟨U+'), '같은 것이 두 번');
});
