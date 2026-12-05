// 공용 토큰(theme/tokens.css)의 글자/바탕 쌍은 밝게·어둡게 모두 4.5:1 이상.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/theme/tokens.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** 선택자 줄 `head {…}` 의 #rrggbb 선언만 모음 */
function block(head) {
  const i = css.indexOf(`${head} {`);
  assert.ok(i >= 0, `${head} 없음`);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]));
}
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const light = block(':root');
const dark = { ...light, ...block(':root[data-theme="dark"]') };
const PAIRS = [['--ink', '--bg'], ['--ink', '--panel'], ['--sub', '--bg'], ['--sub', '--panel'], ['--sub', '--surface'], ['--sub', '--side-bg'], ['--sub', '--tray'], ['--accent-ink', '--bg'], ['--on-accent', '--accent']];

for (const [name, tokens] of [['밝게', light], ['어둡게', dark]]) {
  test(`대비 ${name}: 글자/바탕 쌍이 4.5:1 이상`, () => {
    for (const [fg, bg] of PAIRS) {
      assert.ok(tokens[fg] && tokens[bg], `${fg}/${bg} 값 없음`);
      assert.ok(ratio(tokens[fg], tokens[bg]) >= 4.5, `${fg} ${tokens[fg]} / ${bg} ${tokens[bg]} = ${ratio(tokens[fg], tokens[bg]).toFixed(2)}`);
    }
  });
}

test('대비: 강조색마다 채움 위 글자 4.5:1 이상, 글자색(--accent-ink)은 카드 위 4.5:1 이상(밝게·어둡게)', () => {
  for (const accent of ['indigo', 'violet', 'pink', 'red', 'orange', 'green', 'teal', 'mono']) {
    for (const [name, base, own] of [['밝게', light, block(`:root[data-accent="${accent}"]`)], ['어둡게', dark, block(`:root[data-theme="dark"][data-accent="${accent}"]`)]]) {
      const t = { ...base, ...own };
      assert.ok(ratio(t['--on-accent'], t['--accent']) >= 4.5, `${accent} ${name} 채움 위 글자`);
      assert.ok(ratio(t['--accent-ink'], t['--bg']) >= 4.5, `${accent} ${name} 글자색`);
    }
  }
});

// ---------- color-mix 로 만든 값(sRGB 섞기)까지 계산 ----------
const hexOf = (rgb) => '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function allDecls(head) { // 선택자 줄 `head {…}` 의 모든 선언(첫 번째 블록만)
  const i = css.indexOf(`${head} {`);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
function resolve(value, decls) {
  const v = value.trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) return resolve(decls[ref[1]], decls);
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return rgbOf(v);
  if (/^#[0-9a-fA-F]{3}$/.test(v)) return rgbOf('#' + [...v.slice(1)].map((c) => c + c).join(''));
  const mix = /^color-mix\(in srgb,\s*(.+?)\s+([\d.]+)%,\s*(.+)\)$/.exec(v) || /^color-mix\(in srgb,\s*(.+?),\s*(.+?)\s+([\d.]+)%\)$/.exec(v);
  assert.ok(mix, `풀 수 없는 값: ${v}`);
  // 두 모양: (a p%, b) 또는 (a, b p%) — 뒤 모양은 b 가 p%
  const [a, pa, b] = v.match(/^color-mix\(in srgb,\s*(.+?)\s+[\d.]+%,/) ? [mix[1], Number(mix[2]), mix[3]] : [mix[1], 100 - Number(mix[3]), mix[2]];
  const A = resolve(a, decls); const B = resolve(b, decls);
  return A.map((x, i) => (x * pa) / 100 + (B[i] * (100 - pa)) / 100);
}
const lightAll = allDecls(':root');
const darkAll = { ...lightAll, ...allDecls(':root[data-theme="dark"]') };
const ratioRgb = (a, b) => ratio(hexOf(a), hexOf(b));
const get = (decls, name) => resolve(decls[name], decls);

for (const [name, decls] of [['밝게', lightAll], ['어둡게', darkAll]]) {
  test(`대비 ${name}: 강조 글자는 옅은 강조 바탕·카드 위에서, 장식 글자는 바탕 위에서 4.5:1 이상`, () => {
    for (const [fg, bg] of [['--accent-ink', '--accent-soft'], ['--accent-ink', '--surface'], ['--muted', '--bg']]) {
      const r = ratioRgb(get(decls, fg), get(decls, bg));
      assert.ok(r >= 4.5, `${fg} / ${bg} = ${r.toFixed(2)}`);
    }
  });
  test(`${name}: 옅은 강조 바탕(--accent-soft)은 바탕(--bg)과 구별됨(1.1:1 이상)`, () => {
    assert.ok(ratioRgb(get(decls, '--accent-soft'), get(decls, '--bg')) >= 1.1);
  });
}

test('어두운 화면에서 --accent 를 아이콘·표시로 쓸 때 바탕과 3:1 이상', () => {
  assert.ok(ratioRgb(get(darkAll, '--accent'), get(darkAll, '--bg')) >= 3);
});

test('채움 위 글자(--on-ok)는 --ok-ink 채움 위에서 4.5:1 이상(밝게·어둡게)', () => {
  for (const decls of [lightAll, darkAll]) assert.ok(ratioRgb(get(decls, '--on-ok'), get(decls, '--ok-ink')) >= 4.5);
});

test('@supports not (color-mix) 고정색이 color-mix 계산값과 같음(iOS 16.0·16.1 용)', () => {
  const at = css.indexOf('@supports not (color: color-mix');
  assert.ok(at > 0, '@supports 블록 없음');
  const sup = css.slice(at);
  const pick = (head) => {
    const i = sup.indexOf(`${head} {`);
    const body = sup.slice(sup.indexOf('{', i) + 1, sup.indexOf('}', i));
    return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  };
  for (const [decls, fixed] of [[lightAll, pick(':root')], [darkAll, pick(':root[data-theme="dark"]')]]) {
    for (const [k, v] of Object.entries(fixed)) {
      if (!v.startsWith('#')) { assert.match(v, /^rgba\(/, k); continue; } // 반투명은 alpha 표기만 확인
      const want = get(decls, k);
      rgbOf(v).forEach((c, i) => assert.ok(Math.abs(c - want[i]) <= 1, `${k}: ${v} ≠ ${hexOf(want)}`));
    }
  }
});
