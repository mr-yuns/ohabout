// 막힘(정함 189): 사람이 거절하지 않았는데 막힌 일은 "거절함"이 아니라 "막힘"으로 보이고, 펼치면 무엇이 막았는지 한 줄이에요. 줄 이름·셈·폰 자료·내보내기가 같은 뜻인지 봐요.
// 무엇이 막았는지 읽는 법은 denyText.test.mjs, 폰 화면은 mobile/test/ask-rows.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockedText, groupLabel, groupStatus, runCounts, runSummary, toolMeta } from '../src/lib/aiParts.js';
import { didSummary, quietTurn, stepRows } from '../src/lib/turnProgress.js';
import { joinAsks } from '../src/lib/askRows.js';
import { chatMarkdown } from '../electron/exportChat.mjs';
import { slimPart, slimTurnParts } from '../electron/remoteAi.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { showCodexEvent } from '../electron/ai/codex.mjs';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { RULE_MESSAGES, DENY_MESSAGE, shownStatus } from '../electron/ai/denyText.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const tool = (id, x = {}) => ({ id, kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: `run ${id}`, input: `run ${id}`, status: 'done', ...x });
const read = (id, x = {}) => tool(id, { tool: 'Read', group: 'read', label: '파일 읽기', target: '.env', input: '', status: 'denied', output: RULE_MESSAGES.secret, ...x });
const push = tool('p', { status: 'denied', output: 'Permission to use Bash with command git push has been denied.', target: 'git push', ms: 40 });
const no = [tool('n', { status: 'denied', output: DENY_MESSAGE }), { id: 'a1', kind: 'approval', approvalId: 1, tool: 'Bash', state: 'deny', call: 'n' }];
const names = (parts) => stepRows(parts).map((r) => r.name);
const inEn = (fn) => { setLocale('en'); try { return fn(); } finally { setLocale('ko'); } };

test('줄 이름과 펼친 한 줄: 막힘과 거절함이 갈려요(ko·en). 막힌 일에는 걸린 시간도 실패 표시도 없어요', () => {
  const parts = [tool('t1'), read('r1'), push, ...no];
  assert.deepEqual(names(parts), ['run t1', '막힘 · .env', '막힘 · git push', '거절함 · run n']);
  assert.deepEqual([read('r1'), push, no[0]].map(blockedText), ['앱의 보호 규칙이 막았어요', 'Claude Code 설정이 막았어요', '']);
  assert.deepEqual([stepRows(parts).some((r) => r.failed), toolMeta(push)], [false, '']);
  inEn(() => {
    assert.deepEqual(names(parts), ['run t1', 'Blocked · .env', 'Blocked · git push', 'Declined · run n']);
    assert.deepEqual([read('r1'), push].map(blockedText), ["The app's protection rules blocked this", 'Your Claude Code settings blocked this']);
  });
});

test('셈: 막힌 일은 한 일로도 거절로도 세지 않고 따로 말해요', () => {
  const parts = [tool('t1'), tool('t2'), push, ...no];
  assert.equal(didSummary(parts), '명령 2개 실행, 1개 거절함, 1개 막힘');
  assert.deepEqual((({ kinds, error, denied, blocked, stopped }) => ({ kinds, error, denied, blocked, stopped }))(runCounts(parts)), { kinds: [['command', 2]], error: 0, denied: 1, blocked: 1, stopped: 0 });
  assert.equal(quietTurn(parts).label, didSummary(parts), '도는 중의 한 줄(승인을 묶은 목록)도 거절 하나를 한 번만 세요');
  const g = { kind: 'group', group: 'command', items: [tool('t1'), push] };
  assert.match(groupLabel(g), /1개 막힘/);
  assert.doesNotMatch(groupLabel(g), /거절/);
  assert.deepEqual([groupStatus(g), runSummary([push]).status, runSummary([push]).tail.map((x) => x.text)], ['blocked', 'blocked', ['1개 막힘']]);
  inEn(() => { assert.match(didSummary(parts), /1 blocked/); assert.match(groupLabel(g), /1 blocked/); });
});

test('다시 해서 된 일은 실패에서 빠지지만, 막힌 일은 빠지지 않아요(실패로 센 적이 없음)', () => {
  const old = { ...push, status: 'error' }; // 예전 기록
  assert.equal(didSummary([old, { ...push, id: 'q', status: 'done', output: 'ok' }]), '명령 1개 실행, 1개 막힘');
});

test('결과를 줄인 큰 기록에서도: 끝날 때 무엇이 막았는지 조각에 적어 둬요. 사람이 거절한 것에는 적지 않아요', () => {
  const feed = liveFeed();
  for (const [id, body] of [['r1', RULE_MESSAGES.secret], ['n1', DENY_MESSAGE]]) { feed.tool(id, { tool: 'Read', group: 'read', target: '.env' }); feed.toolDone(id, { status: 'denied', output: body }); }
  assert.deepEqual(feed.parts().map((p) => p.blocked), ['app', undefined]);
  assert.deepEqual(feed.parts().map(({ output, ...p }) => shownStatus(p)), ['blocked', 'denied']);
});

test('폰 자료: 상태는 옛 폰이 아는 거절 그대로, 막은 것과 까닭을 따로. 폰은 받은 것만으로 막힘이라고 그려요', () => {
  const why = tool('h', { status: 'denied', tool: 'mcp__x__do', group: 'mcp', target: 'do', input: '', output: 'PreToolUse:mcp__x__do hook error: [./g.sh]: 이 폴더에서는 쓰지 않아요' });
  const diff = { id: 'd', kind: 'diff', file: 'a.js', path: '/w/a.js', added: 1, removed: 0, diff: '+a', status: 'denied', output: 'Permission to edit /w/a.js has been denied.' };
  const parts = [read('r1'), push, why, diff, no[0]];
  for (const got of [parts.map((p) => slimPart(p)), slimTurnParts({ type: 'ai', text: '끝', parts }).parts]) {
    assert.deepEqual(got.map((p) => [p.status, p.blocked, p.blockedWhy]), [['denied', 'app', undefined], ['denied', 'settings', undefined], ['denied', 'hook', '이 폴더에서는 쓰지 않아요'], ['denied', 'settings', undefined], ['denied', undefined, undefined]]);
    assert.deepEqual(got.map(shownStatus), ['blocked', 'blocked', 'blocked', 'blocked', 'denied']);
    assert.doesNotMatch(JSON.stringify(got), /has been denied|비밀값|담당자/);
  }
  const many = slimTurnParts({ type: 'ai', text: '끝', parts: [push, ...no, ...Array.from({ length: 90 }, (_, i) => tool(`t${i}`))] });
  assert.deepEqual([many.counts.denied, many.counts.blocked], [2, undefined], '줄인 기록의 셈은 막힘을 모르는 옛 폰이 읽어요');
});

test('내보내기: 막힘과 거절함을 갈라 적어요', () => {
  const md = (lang) => { setLocale(lang); try { return chatMarkdown([{ id: 'e1', type: 'ai', at: '2026-12-27T00:00:00.000Z', text: '끝', parts: [push, ...no] }], { title: 'x' }); } finally { setLocale('ko'); } };
  assert.match(md('ko'), /git push.*\(막힘\)/);
  assert.match(md('ko'), /run n.*\(거절함\)/);
  assert.match(md('en'), /git push.*\(blocked\)/i);
});

test('Codex: 자동 검토가 막은 명령과 파일 고침은 막힘, 사람이 거절한 것은 거절함', () => {
  const feed = liveFeed(), fileChanges = new Map([['f1', [{ path: '/w/a.js', kind: { type: 'update' }, diff: '+a' }]]]);
  const ev = (m, p) => showCodexEvent(feed, m, p, { cwd: '/w', fileChanges });
  const cmd = (id) => ({ type: 'commandExecution', id, command: 'npm publish', commandActions: [] });
  for (const id of ['i1', 'i2']) ev('item/started', { item: cmd(id) });
  ev('item/autoApprovalReview/completed', { targetItemId: 'i1', review: { status: 'denied' }, action: { type: 'command' } });
  for (const id of ['i1', 'i2']) ev('item/completed', { item: { ...cmd(id), status: 'declined' } });
  ev('item/started', { item: { type: 'fileChange', id: 'f1', changes: fileChanges.get('f1') } });
  ev('item/autoApprovalReview/completed', { targetItemId: 'f1', review: { status: 'timedOut' }, action: { type: 'applyPatch', files: ['/w/a.js'] } });
  ev('item/completed', { item: { type: 'fileChange', id: 'f1', status: 'declined', changes: fileChanges.get('f1') } });
  assert.deepEqual(feed.parts().map((p) => [p.id, shownStatus(p), p.blocked]), [['i1', 'blocked', 'review'], ['i2', 'denied', undefined], ['f1:0', 'blocked', 'review']]);
});

test('Codex: 자동 검토가 막았다가 다시 허용한 일은, 종료 코드 없이 실패해도 막힘이 아니라 실패예요', () => {
  const feed = liveFeed(), changes = [{ path: '/w/a.js', kind: { type: 'update' }, diff: '+a' }], fileChanges = new Map([['f1', changes]]);
  const ev = (m, p) => showCodexEvent(feed, m, p, { cwd: '/w', fileChanges });
  const review = (id, ...all) => { for (const status of all) ev('item/autoApprovalReview/completed', { targetItemId: id, review: { status }, action: { type: 'command' } }); };
  const cmd = (id) => ({ type: 'commandExecution', id, command: 'npm publish', commandActions: [] });
  for (const id of ['i1', 'i2']) ev('item/started', { item: cmd(id) });
  ev('item/started', { item: { type: 'fileChange', id: 'f1', changes } });
  review('i1', 'denied', 'approved'); review('f1', 'timedOut', 'approved'); review('i2', 'approved', 'denied');
  for (const id of ['i1', 'i2']) ev('item/completed', { item: { ...cmd(id), status: 'failed', aggregatedOutput: 'spawn ENOENT' } });
  ev('item/completed', { item: { type: 'fileChange', id: 'f1', status: 'failed', changes } });
  assert.deepEqual(feed.parts().map((p) => [p.id, shownStatus(p)]), [['i1', 'error'], ['i2', 'blocked'], ['f1:0', 'error']]);
  assert.deepEqual(feed.parts().map((p) => slimPart(p).blocked), [undefined, 'review', undefined], '폰');
});

test('ACP: 앱이 저절로 거절한 도구는 막힘, 사람이 거절한 도구는 거절함(도구 알림이 뒤에 와도)', () => {
  const feed = liveFeed(), route = updateTranslator(feed, { cwd: '/w' });
  const call = (toolCallId, x) => ({ sessionUpdate: 'tool_call', toolCallId, title: toolCallId, kind: 'execute', status: 'pending', rawInput: { command: toolCallId }, ...x });
  route(call('c1')); route.deny('c1', null, '', 'app'); route.deny('c2', null, '', 'app'); route(call('c2')); route(call('c3')); route.deny('c3');
  for (const id of ['c1', 'c2', 'c3']) route({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed' });
  assert.deepEqual(feed.parts().map((p) => [shownStatus(p), p.blocked]), [['blocked', 'app'], ['blocked', 'app'], ['denied', undefined]]);
});

test('표시가 없는 예전 기록과 사람의 거절이 붙은 일: 거절이 이겨요', () => {
  const [p] = joinAsks([{ ...push, id: 'n' }, no[1]]);
  assert.deepEqual([shownStatus(p), blockedText(p)], ['denied', '']);
});
