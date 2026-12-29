// 폰에는 마우스가 없어서, iOS 는 짚은 단추의 :hover 를 다음에 다른 곳을 누를 때까지 남겨요. 질문 카드를 짚고 굴리면 보기가 회색으로 남아 고른 것처럼 보였어요(S5P-14).
// 폰이 불러오는 스타일(Mac 과 함께 쓰는 것 포함)의 :hover 는 마우스가 있는 곳에서만 듣는 @media (hover: hover) 안에 둬요. 새로 불러오는 파일도 저절로 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const ALIAS = { '@app/': 'app/src/', '@core/': 'app/core/' };

/** 폰의 첫 파일에서 따라가며 불러오는 스타일 파일 모두 */
function phoneStyles() {
  const seen = new Set(), todo = [resolve(root, 'mobile/src/main.jsx')];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const css = file.endsWith('.css'), src = readFileSync(file, 'utf8');
    for (const [, a, b] of src.matchAll(css ? /@import\s+(?:url\()?['"]([^'"]+)['"]/g : /(?:\bfrom|\bimport)\s*['"]([^'"]+)['"]|\bimport\(\s*(?:\/\*[^*]*\*\/\s*)?['"]([^'"]+)['"]/g)) {
      const name = (a || b).split('?')[0], alias = Object.keys(ALIAS).find((k) => name.startsWith(k));
      const to = alias ? resolve(root, ALIAS[alias] + name.slice(alias.length)) : name.startsWith('.') ? resolve(dirname(file), name) : null;
      if (to && /\.(?:css|jsx?|mjs)$/.test(to) && existsSync(to)) todo.push(to);
    }
  }
  return [...seen].filter((f) => f.endsWith('.css'));
}

/** @media (hover: hover) 밖에 있는 :hover 선택자 */
function looseHover(css) {
  const bad = [], stack = [];
  let head = '';
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') {
      const sel = head.trim().replace(/\s+/g, ' ');
      if (sel.includes(':hover') && !stack.some((s) => /^@media\b[^{]*\(hover:\s*hover\)/.test(s))) bad.push(sel);
      stack.push(sel); head = '';
    } else if (ch === '}') { stack.pop(); head = ''; } else if (ch === ';') head = ''; else head += ch;
  }
  return bad;
}

test('폰이 불러오는 스타일의 :hover 는 모두 @media (hover: hover) 안에 있어요', () => {
  const files = phoneStyles().map((f) => relative(root, f));
  for (const f of ['app/src/permit.css', 'app/src/ui/glass.css', 'mobile/src/mobile.css', 'mobile/src/ui/room.css', 'mobile/src/ui/games.css']) assert.ok(files.includes(f), `${f} 를 찾지 못했어요`);
  const bad = files.flatMap((f) => looseHover(readFileSync(resolve(root, f), 'utf8')).map((sel) => `${f}: ${sel}`));
  assert.deepEqual(bad, []);
});

test('찾는 셈: 밖에 있는 것과 목록 가운데 섞인 것은 잡고, 안에 있는 것은 두어요', () => {
  assert.deepEqual(looseHover('.a:hover { color: red } @media (hover: hover) { .b:hover { color: red } @supports (x: y) { .c:hover { a: b } } } .d, .e:hover .f { a: b } @media (hover: none) { .g:hover { a: b } }'), ['.a:hover', '.d, .e:hover .f', '.g:hover']);
});
