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
  for (const accent of ['violet', 'green', 'teal', 'mono']) {
    for (const [name, base, own] of [['밝게', light, block(`:root[data-accent="${accent}"]`)], ['어둡게', dark, block(`:root[data-theme="dark"][data-accent="${accent}"]`)]]) {
      const t = { ...base, ...own };
      assert.ok(ratio(t['--on-accent'], t['--accent']) >= 4.5, `${accent} ${name} 채움 위 글자`);
      assert.ok(ratio(t['--accent-ink'], t['--bg']) >= 4.5, `${accent} ${name} 글자색`);
    }
  }
});
