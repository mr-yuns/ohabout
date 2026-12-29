import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentenceLines } from '../src/lib/lines.js';

test('알림·확인 글: 긴 글은 문장마다 한 줄, 짧은 글은 한 줄, 끝 부호는 그대로', () => {
  assert.equal(sentenceLines('다솜 님의 열쇠가 바뀌었어요. 설정 › 계정에서 확인해 주세요.'), '다솜 님의 열쇠가 바뀌었어요.\n설정 › 계정에서 확인해 주세요.');
  assert.equal(sentenceLines('이 Mac의 대화를 지울까요? 되돌릴 수 없어요.'), '이 Mac의 대화를 지울까요?\n되돌릴 수 없어요.');
  assert.equal(sentenceLines('저장했어요. 다시 열어 보세요.'), '저장했어요. 다시 열어 보세요.');
  assert.equal(sentenceLines('첫 줄.\n둘째 줄.'), '첫 줄.\n둘째 줄.');
  assert.equal(sentenceLines('버전 0.5.0으로 업데이트할까요?'), '버전 0.5.0으로 업데이트할까요?');
  assert.equal(sentenceLines(null), '');
});
