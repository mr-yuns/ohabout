// ci/check-hangul.mjs: 번역하지 않은 한글 줄 세기(주석·마커·허용 글로 건너뛰기)
import test from 'node:test';
import assert from 'node:assert/strict';
import { countHangul, globToRegExp, parseAllow } from '../../ci/check-hangul.mjs';

test('주석 줄과 마커로 감싼 줄은 세지 않고 코드의 한글 줄만 센다', () => {
  const src = [
    '// 주석은 안 셈',
    '/* 블록 주석 */',
    ' * 블록 안 줄',
    "const a = '한글';",
    "const b = '건너뜀'; // hangul-ok",
    '// hangul-ok-start',
    "const c = '여기도 건너뜀';",
    '// hangul-ok-end',
    "const d = 'english';",
    "const e = `두 번째 ${1}`;",
  ].join('\n');
  assert.equal(countHangul(src), 2);
});

test('허용 글로: ** 는 하위 폴더 전체, * 는 한 단계', () => {
  const allow = parseAllow('# 주석\napp/electron/prompts.mjs\napp/electron/ai/**\n');
  const hit = (p) => allow.some((re) => re.test(p));
  assert.ok(hit('app/electron/prompts.mjs'));
  assert.ok(hit('app/electron/ai/x/y.mjs'));
  assert.ok(!hit('app/electron/main.mjs'));
  assert.ok(globToRegExp('a/*.js').test('a/b.js'));
  assert.ok(!globToRegExp('a/*.js').test('a/b/c.js'));
});
