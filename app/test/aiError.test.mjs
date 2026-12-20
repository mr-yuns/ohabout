// AI 실행부 오류를 사용자가 할 일을 알 수 있는 우리말로 바꾸는지(electron/aiError.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyAiError, limitTime } from '../electron/aiError.mjs';

test('흔한 오류는 영어 원문 없이 할 일을 알림: 실행 못 함·사용 한도(풀리는 시각)·로그인·네트워크', () => {
  assert.equal(friendlyAiError(new Error('spawn /opt/homebrew/bin/claude ENOENT'), 'claude'), 'Claude Code를 실행하지 못했어요. 설치를 확인해 주세요.');
  assert.equal(friendlyAiError(new Error("You've hit your usage limit. resets 2:40pm"), 'codex'), 'Codex 사용 한도에 걸렸어요. 오후 2:40 이후에 다시 할 수 있어요.');
  assert.equal(friendlyAiError(new Error('rate limit exceeded'), 'claude'), 'Claude Code 사용 한도에 걸렸어요. 한도가 풀린 뒤 다시 시도해 주세요.');
  assert.equal(friendlyAiError(new Error('401 Unauthorized'), 'claude'), 'Claude Code 로그인이 필요해요. Claude 앱이나 터미널에서 로그인한 뒤 다시 시도해 주세요.');
  assert.equal(friendlyAiError(new Error('getaddrinfo ENOTFOUND api.anthropic.com'), 'claude'), 'Claude Code에 연결하지 못했어요. 인터넷 연결을 확인하고 잠시 뒤에 다시 시도해 주세요.');
});

test('모르는 오류: 우리말이면 그대로, 영어 원문이면 한 줄로 붙이고, 이미 다듬은 안내(friendly)는 건드리지 않음', () => {
  assert.equal(friendlyAiError(new Error('Codex가 답하지 않아요(thread/start). 잠시 뒤 다시 해 주세요.'), 'codex'), 'Codex가 답하지 않아요(thread/start). 잠시 뒤 다시 해 주세요.');
  assert.equal(friendlyAiError(new Error('Claude Code process exited with code 1'), 'claude'), 'Claude Code가 알려 준 오류를 그대로 옮겨요: Claude Code process exited with code 1');
  assert.equal(friendlyAiError(Object.assign(new Error('rate limit 이지만 다듬은 글'), { friendly: true }), 'claude'), 'rate limit 이지만 다듬은 글');
  assert.equal(friendlyAiError(new Error(''), 'codex'), 'Codex 작업을 끝내지 못했어요.');
});

test('한도 안내에서 풀리는 때를 읽음(지난 시각이면 다음 날)', () => {
  const now = new Date(2026, 10, 15, 15, 0).getTime();
  assert.deepEqual(limitTime('오후 2:40 이후에 다시 할 수 있어요.', now).limitWhen, '14:40');
  assert.equal(new Date(limitTime('오후 2:40 이후에', now).limitUntil).getDate(), 16);
  assert.equal(new Date(limitTime('오후 4:05 이후에', now).limitUntil).getDate(), 15);
  assert.deepEqual(limitTime('아무 말', now), {});
});

test('Codex 차례가 실패하면 앱 로그의 다른 경고와 섞지 않고 그 차례의 공급자 오류로 안내', () => {
  const turn = (providerMessage) => Object.assign(new Error('Codex가 일을 끝내지 못했어요 (failed).'), {
    code: 'codex_turn', providerMessage, detail: '과거 진단: 401 Unauthorized',
  });
  assert.match(friendlyAiError(turn('The requested model is not supported for this account.'), 'codex'), /모델.*다시 선택/);
  assert.match(friendlyAiError(turn('429 usage limit reached. resets 3pm'), 'codex'), /사용 한도.*오후 3:00/);
  assert.match(friendlyAiError(turn('503 Service Unavailable'), 'codex'), /연결하지 못했어요/);
  assert.equal(friendlyAiError(turn(''), 'codex'), 'Codex가 일을 끝내지 못했어요 (failed).');
});
