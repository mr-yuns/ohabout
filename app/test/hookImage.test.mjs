// 훅 실행 표시(#22)와 Codex 이미지 보기·만들기 항목(#16): 도구 칸처럼 접힌 한 줄
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { showHookEvent } from '../electron/ai/claude.mjs';
import { showCodexEvent } from '../electron/ai/codex.mjs';
import { groupLabel } from '../src/lib/aiParts.js';

test('Claude 훅: 잘 끝난 훅은 남기지 않고(도는 동안 진행 줄만), 실패한 훅만 접힌 한 줄, 이름 없는 훅은 숨김', () => {
  const feed = liveFeed();
  const said = [];
  assert.equal(showHookEvent(feed, { type: 'system', subtype: 'hook_started', hook_id: 'h1', hook_name: 'lint.sh', hook_event: 'PostToolUse' }, (t) => said.push(t)), true);
  // 훅 진행 글은 '~하는 중'(G4)
  assert.deepEqual(said, ['훅 실행하는 중']);
  showHookEvent(feed, { type: 'system', subtype: 'hook_response', hook_id: 'h1', hook_name: 'lint.sh', hook_event: 'PostToolUse', stdout: 'ok', stderr: '', output: '', outcome: 'success' });
  showHookEvent(feed, { type: 'system', subtype: 'hook_response', hook_id: 'h4', hook_name: 'slow.sh', hook_event: 'Stop', outcome: 'cancelled' });
  assert.equal(feed.parts().length, 0);
  showHookEvent(feed, { type: 'system', subtype: 'hook_response', hook_id: 'h2', hook_name: 'guard', hook_event: 'PreToolUse', stderr: 'blocked', outcome: 'error' });
  assert.deepEqual((({ label, target, group, status, output }) => ({ label, target, group, status, output }))(feed.parts()[0]), { label: '훅 실행', target: 'PreToolUse · guard', group: 'hook', status: 'error', output: 'blocked' });
  assert.equal(showHookEvent(feed, { type: 'system', subtype: 'hook_started', hook_id: 'h3', hook_name: '', hook_event: 'PreToolUse' }), false);
  assert.equal(showHookEvent(feed, { type: 'assistant' }), false);
  assert.equal(feed.parts().length, 1);
  assert.equal(groupLabel({ group: 'hook', items: feed.parts() }), '훅 1개 실행함 · 1개 실패');
});

test('Codex 훅: 잘 끝난 훅·맥락만 덧붙인 훅은 남기지 않고, 차단·실패·경고만 접힌 한 줄', () => {
  const feed = liveFeed();
  const said = [];
  showCodexEvent(feed, 'hook/started', { run: { id: 'r0', eventName: 'sessionStart', status: 'running' } }, { onProgress: (t) => said.push(t) });
  showCodexEvent(feed, 'hook/completed', { run: { id: 'r0', eventName: 'sessionStart', status: 'completed', entries: [{ kind: 'context', text: '개인 위키 안내' }] } });
  showCodexEvent(feed, 'hook/completed', { run: { id: 'r9', eventName: 'stop', status: 'completed', entries: [] } });
  // 훅 진행 글은 '~하는 중'(G4)
  assert.deepEqual(said, ['훅 실행하는 중']);
  assert.equal(feed.parts().length, 0);
  showCodexEvent(feed, 'hook/started', { run: { id: 'r1', eventName: 'stop', status: 'running' } });
  showCodexEvent(feed, 'hook/completed', { run: { id: 'r1', eventName: 'stop', status: 'blocked', entries: [{ kind: 'feedback', text: '시험이 실패해요' }] } });
  showCodexEvent(feed, 'hook/completed', { run: { id: 'r2', eventName: 'preToolUse', status: 'completed', entries: [{ kind: 'context', text: '참고' }, { kind: 'warning', text: '설정을 확인해요' }] } });
  showCodexEvent(feed, 'hook/completed', { run: { id: 'r3', eventName: 'postToolUse', status: 'failed', entries: [] } });
  const [blocked, warned, failed] = feed.parts();
  assert.equal(feed.parts().length, 3);
  assert.deepEqual([blocked.group, blocked.status, blocked.output], ['hook', 'denied', '시험이 실패해요']);
  assert.deepEqual([warned.status, warned.output], ['done', '설정을 확인해요']);
  assert.deepEqual([failed.target, failed.status], ['postToolUse', 'error']);
});

test('Codex 이미지 보기·만들기: 접힌 한 줄, 만든 그림은 저장한 곳', () => {
  const feed = liveFeed();
  showCodexEvent(feed, 'item/started', { item: { type: 'imageView', id: 'i1', path: '/w/shot.png' } });
  showCodexEvent(feed, 'item/completed', { item: { type: 'imageView', id: 'i1', path: '/w/shot.png' } });
  showCodexEvent(feed, 'item/started', { item: { type: 'imageGeneration', id: 'g1', status: 'inProgress', revisedPrompt: '파란 아이콘' } });
  showCodexEvent(feed, 'item/completed', { item: { type: 'imageGeneration', id: 'g1', status: 'completed', revisedPrompt: '파란 아이콘', savedPath: '/w/icon.png' } });
  const [view, gen] = feed.parts();
  assert.deepEqual([view.label, view.target, view.status], ['이미지 보기', 'shot.png', 'done']);
  assert.deepEqual([gen.label, gen.target, gen.status, gen.output], ['이미지 만들기', '파란 아이콘', 'done', '저장한 곳: /w/icon.png']);
  // 지난 대화(완료 항목만 오는 경우)도 칸이 생김
  const past = liveFeed();
  showCodexEvent(past, 'item/completed', { item: { type: 'imageGeneration', id: 'g2', status: 'failed', failure: { message: 'x' } } });
  assert.equal(past.parts()[0].status, 'error');
});

test('연결: Claude 내 대화에서만 includeHookEvents', () => {
  const src = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(mode === 'chat' && onPart\) options\.includeHookEvents = true;/);
  assert.match(src, /if \(mode === 'chat'\) showHookEvent\(feed, msg, onProgress\);/);
});
