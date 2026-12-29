import test from 'node:test';
import assert from 'node:assert/strict';
import { emojiSearchText, isEmoji } from '../core/emoji.mjs';

test('RGI 이모지 한 글자·조합을 허용하고 일반 글자는 거절한다', () => {
  for (const value of ['💩', '👨‍👩‍👧‍👦', '👍🏽', '🏳️‍🌈', '1️⃣', '🫨']) assert.equal(isEmoji(value), true, value);
  for (const value of ['', 'hello', '👍👍', '👍 text', '1']) assert.equal(isEmoji(value), false, value);
});

test('이모지 검색은 유니코드 이름과 입력을 안정적으로 비교한다', () => {
  assert.equal(emojiSearchText('  👍 '), '  👍 ');
  assert.equal(emojiSearchText('ＡＢＣ'), 'abc');
});
