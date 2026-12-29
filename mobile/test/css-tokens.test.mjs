// 폰 CSS 토큰(docs/design/principles.md 5장 휴대폰 표): 글자 굵기는 네 단계, 둥글기는 토큰으로.
// 2026년 11월 실기기 점검에서 둥글기 9가지·굵기 9가지가 화면마다 흩어져 같은 부품이 다르게 보였음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = (p) => fileURLToPath(new URL(p, import.meta.url));
const files = [dir('../src/mobile.css'), ...readdirSync(dir('../src/ui')).filter((f) => f.endsWith('.css')).map((f) => dir(`../src/ui/${f}`))];
const css = files.map((f) => [f, readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')]);

test('글자 굵기는 400·500·600 세 가지만(600 이하)', () => {
  for (const [f, src] of css) {
    const bad = [...src.matchAll(/font-weight:\s*(\d+)/g)].map((m) => m[1]).filter((w) => !['400', '500', '600'].includes(w));
    assert.deepEqual(bad, [], f);
  }
});

test('카드·단추·칩의 둥글기는 토큰으로(원·0·아주 작은 장식만 직접 값)', () => {
  for (const [f, src] of css) {
    const bad = [...src.matchAll(/border-radius:\s*([^;}]+)/g)].map((m) => m[1].trim())
      .filter((v) => v.split(/\s+/).some((x) => /^\d+(\.\d+)?(px|rem)$/.test(x) && !/^([0-6])px$/.test(x)));
    assert.deepEqual(bad, [], f);
  }
});

test('폰 CSS 의 :root 에는 색 값(#hex·rgb)을 직접 쓰지 않음: 공용 토큰만 쓰고, 폰 고유 파생값(color-mix·아이콘 data URI)은 mobile.css 의 :root 에만 둘 수 있음', () => {
  const COLORISH = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
  const tokens = readFileSync(dir('../../app/src/theme/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(tokens, /light-dark\(/);
  for (const [f, src] of css) {
    assert.doesNotMatch(src, /light-dark\(/, f);
    const outside = src.replace(/@supports not \(color: color-mix[\s\S]*?\n\}\n/, ''); // @supports 안은 고정색을 일부러 적는 자리
    for (const m of outside.matchAll(/(:root[^{]*)\{([^{}]*)\}/g)) {
      if (/\s/.test(m[1].trim())) continue;
      for (const d of m[2].matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
        const own = f.endsWith('/mobile.css'); // 폰 고유 파생값은 mobile.css 에만(color-mix 로 만든 값은 @supports 블록에서 고정색을 한 번 더 정함)
        if (/color-mix\(|data:image\/svg/.test(d[2])) { assert.ok(own, `${f}: ${d[1]} 는 mobile.css 에서만`); continue; }
        assert.doesNotMatch(d[2], COLORISH, `${f}: ${m[1].trim()} ${d[1]}`);
      }
    }
  }
});

test('mobile.css 는 color-mix 로 만든 폰 고유 변수의 고정색을 @supports not (color-mix) 안에 한 번 더 정함(iOS 16.0·16.1)', () => {
  const src = readFileSync(dir('../src/mobile.css'), 'utf8');
  const at = src.indexOf('@supports not (color: color-mix');
  assert.ok(at > 0);
  const sup = src.slice(at, src.indexOf('@media (min-width: 414px)'));
  for (const v of ['--fill', '--field', '--sep', '--bar-bg', '--bar-bg-grouped', '--press']) assert.match(sup, new RegExp(`${v}:`), v);
});

test('폰이 공용 토큰을 mobile.css 보다 먼저 읽음(글꼴은 기기 기본 글꼴이라 글꼴 파일을 읽지 않음)', () => {
  const main = readFileSync(dir('../src/main.jsx'), 'utf8');
  const at = (k) => main.indexOf(k);
  assert.ok(at("@app/theme/tokens.css") >= 0 && at("./mobile.css") > at("@app/theme/tokens.css"));
  assert.equal(at("fonts.css"), -1);
});
