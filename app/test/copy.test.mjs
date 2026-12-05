// 복사 공통 함수: 메인 프로세스 복사 결과가 true 일 때만 성공으로 알림
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyText, copyLabel } from '../src/lib/copy.js';

test('copyText: 성공하면 true, 거절·오류·true 가 아닌 답은 false', async () => {
  const sent = [];
  globalThis.window = { room: { copyText: async (t) => { sent.push(t); return true; } } };
  assert.equal(await copyText('abc'), true);
  assert.deepEqual(sent, ['abc']);
  globalThis.window.room.copyText = async () => { throw new Error('막힘'); };
  assert.equal(await copyText('x'), false);
  globalThis.window.room.copyText = async () => undefined;
  assert.equal(await copyText('x'), false);
  globalThis.window = {};
  assert.equal(await copyText('x'), false);
});

test('copyLabel: 성공·실패·기본 문구', () => {
  assert.equal(copyLabel(null), '복사');
  assert.equal(copyLabel('ok'), '복사했어요');
  assert.equal(copyLabel('fail'), '복사하지 못했어요');
});
