// 폰 CSS 토큰(docs/design/principles.md 5장 휴대폰 표): 글자 굵기는 네 단계, 둥글기는 토큰으로.
// 2026년 11월 실기기 점검에서 둥글기 9가지·굵기 9가지가 화면마다 흩어져 같은 부품이 다르게 보였음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = (p) => fileURLToPath(new URL(p, import.meta.url));
const files = [dir('../src/mobile.css'), ...readdirSync(dir('../src/ui')).filter((f) => f.endsWith('.css')).map((f) => dir(`../src/ui/${f}`))];
const css = files.map((f) => [f, readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')]);

test('글자 굵기는 400·500·600·700 네 가지만', () => {
  for (const [f, src] of css) {
    const bad = [...src.matchAll(/font-weight:\s*(\d+)/g)].map((m) => m[1]).filter((w) => !['400', '500', '600', '700'].includes(w));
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
