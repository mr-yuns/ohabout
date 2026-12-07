import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBlockReason } from '../src/lib/createBlock.js';

test('새 방 [만들기]가 막힌 이유: 이름이 비면 안내, 단계 오류는 그대로, 문제 없으면 빈 문자열', () => {
  assert.equal(createBlockReason({ title: '  ', stagesError: '' }), '채널 이름을 입력해 주세요.');
  assert.equal(createBlockReason({ title: '방', stagesError: '단계 이름이 겹쳐요.' }), '단계 이름이 겹쳐요.');
  assert.equal(createBlockReason({ title: '방', stagesError: '' }), '');
});
