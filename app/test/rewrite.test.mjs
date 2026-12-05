import test from 'node:test';
import assert from 'node:assert/strict';
import { REWRITE_STYLES, canRewrite, rewriteSourceMatches, rewriteStyle, validRewriteResult } from '../src/lib/rewrite.js';

test('문장 다듬기 방식은 세 가지로 제한한다', () => {
  assert.deepEqual(REWRITE_STYLES.map((style) => style.value), ['short', 'polite', 'question']);
  assert.equal(rewriteStyle('short'), 'short');
  assert.equal(rewriteStyle('unknown'), null);
});

test('빈 글·비활성화·진행 중에는 문장 다듬기를 시작하지 않는다', () => {
  assert.equal(canRewrite('', true, false), false);
  assert.equal(canRewrite('   ', true, false), false);
  assert.equal(canRewrite('내용', false, false), false);
  assert.equal(canRewrite('내용', true, true), false);
  assert.equal(canRewrite('내용', true, false), true);
});

test('문장 다듬기 결과는 비어 있지 않은 문자열만 적용 후보로 인정한다', () => {
  assert.equal(validRewriteResult('다듬은 문장'), true);
  assert.equal(validRewriteResult('  '), false);
  assert.equal(validRewriteResult(null), false);
  assert.equal(validRewriteResult('a'.repeat(20000)), true);
  assert.equal(validRewriteResult('a'.repeat(20001)), false);
});

test('원문이 바뀌면 이전 미리보기를 적용하지 않는다', () => {
  assert.equal(rewriteSourceMatches('  원문  ', '원문'), true);
  assert.equal(rewriteSourceMatches('바뀐 원문', '원문'), false);
});
