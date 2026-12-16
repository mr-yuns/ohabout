import test from 'node:test';
import assert from 'node:assert/strict';
import { messageActions } from '../src/lib/msgActions.js';

test('채널 본문 메시지는 스레드 답글과 별도로 일반 답장을 제공한다', () => {
  const actions = messageActions({ canPost: true, inThread: false, pickable: true });
  assert.ok(actions.bar.some(item => item.id === 'reply'));
  assert.ok(actions.bar.some(item => item.id === 'thread'));
});

test('스레드 안에서는 일반 답장과 스레드 재진입을 제공하지 않는다', () => {
  const actions = messageActions({ canPost: true, inThread: true });
  assert.ok(!actions.list.some(item => item.id === 'reply' || item.id === 'thread'));
});
