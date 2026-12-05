// 폰 CSS 토큰(docs/design/principles.md 5장 휴대폰 표): 글자 굵기는 네 단계, 둥글기는 토큰으로.
// 2026년 11월 실기기 점검에서 둥글기 9가지·굵기 9가지가 화면마다 흩어져 같은 부품이 다르게 보였음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = (p) => fileURLToPath(new URL(p, import.meta.url));
const files = [dir('../src/mobile.css'), ...readdirSync(dir('../src/ui')).filter((f) => f.endsWith('.css')).map((f) => dir(`../src/ui/${f}`))];
const css = files.map((f) => [f, readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')]);

test('글자 굵기는 400·500·600 세 가지만(warm-float: 600 이하)', () => {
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

test('색 토큰은 공용 app/src/theme/tokens.css 에서만 정의: 폰 CSS 의 :root 에는 색 값을 가진 변수가 없고 light-dark( 도 없음', () => {
  const COLORISH = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
  const tokens = readFileSync(dir('../../app/src/theme/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(tokens, /light-dark\(/);
  for (const [f, src] of css) {
    assert.doesNotMatch(src, /light-dark\(/, f);
    for (const m of src.matchAll(/(:root[^{]*)\{([^{}]*)\}/g)) {
      if (/\s/.test(m[1].trim())) continue;
      for (const d of m[2].matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
        assert.doesNotMatch(d[2], COLORISH, `${f}: ${m[1].trim()} ${d[1]}`);
      }
    }
  }
});

test('폰이 공용 토큰·글꼴을 mobile.css 보다 먼저 읽음', () => {
  const main = readFileSync(dir('../src/main.jsx'), 'utf8');
  const at = (k) => main.indexOf(k);
  assert.ok(at("@app/theme/fonts.css") >= 0 && at("@app/theme/tokens.css") > at("@app/theme/fonts.css") && at("./mobile.css") > at("@app/theme/tokens.css"));
});
