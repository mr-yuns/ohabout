// 넘겨받은 요청 줄(type 'me' + handoff)은 그 줄의 상태 줄이 따로 있어 "답을 받지 못했어요"를 붙이지 않아요(확인 카드로 이어 가는 중 등).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryFlags } from '../src/lib/aiParts.js';

test('답 없음 표시: 보통 내 말에는 붙고, 넘겨받은 요청 줄·흐름 작업 차례 줄에는 붙지 않음', () => {
  const { flags } = entryFlags([{ type: 'me', text: '물어봄' }, { type: 'me', text: '「할인」 넘겨받은 요청', handoff: { state: 'queued' } }, { type: 'me', text: '「로그인」 할 일을 진행해 주세요.', flowTaskId: 10 }]);
  assert.deepEqual(flags.map((f) => f.unanswered), [true, false, false]);
});
