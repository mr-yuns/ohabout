// 폰 맨 아래로 단추: 유리(반투명·흐림) 없이 불투명(2026-12-18 소유자 사진: 뒤 글이 비쳐 단추를 가렸음)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');

test('맨 아래로 단추는 불투명 바탕이고 흐림이 없다', () => {
  const rule = css.match(/\n\.to-bottom \{[^}]*\}/)[0];
  assert.match(rule, /background: var\(--surface\);/);
  assert.doesNotMatch(rule, /backdrop-filter|transparent/);
  assert.doesNotMatch(css, /:is\([^)]*\.to-bottom[^)]*\)[^{]*\{[^}]*backdrop-filter/, '움직이는 동안 흐림 끄기 목록에서도 빠짐');
});
