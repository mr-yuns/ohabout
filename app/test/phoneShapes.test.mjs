// 폰 모양(2026-12-16 소유자): 분할 고르기는 Mac 의 LiquidSeg 처럼 알약, 하단 탭의 고른 알약은 빛을 전체 폭에 고르게(모서리가 비어 보이지 않게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../mobile/src/mobile.css', import.meta.url), 'utf8');

test('분할 고르기(.seg): 바탕·칸·받침 모두 알약', () => {
  assert.match(css, /\n\.seg \{[^}]*border-radius: var\(--r-chrome\)/);
  assert.match(css, /\n\.seg button \{[^}]*border-radius: var\(--r-chrome\)/);
  assert.match(css, /\.seg > \.slide-thumb\.seat \{ border-radius: var\(--r-chrome\); \}/);
});

test('하단 탭 고른 알약: 빛은 알약 전체(원뿔로 자르지 않음)', () => {
  const rule = css.match(/\.tab-pill > i \{[^}]*\}/)[0];
  assert.match(rule, /inset: 0/);
  assert.doesNotMatch(rule, /clip-path/);
});
