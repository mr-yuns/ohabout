// 훅·도구·명령 "실패" 표시: 실제 실패만 실패로 세고, 허용을 기다리는 훅·거절·사람이 멈춘 것은 따로 보입니다.
// 문구는 실제 기록에서 본 것(ohabout 개발 앱에서 Codex 0.172 로 받은 훅 결과, ~/.claude/projects 의 도구 결과 문구)을 그대로 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { claudeResultStatus } from '../electron/ai/claude.mjs';
import { showCodexEvent } from '../electron/ai/codex.mjs';
import { runSummary } from '../src/lib/aiParts.js';

test('Codex 훅: 허용을 기다려 돌지 않은 훅(plugin contents changed; hook approval required)은 실패가 아니라 안내 한 줄', () => {
  const feed = liveFeed();
  showCodexEvent(feed, 'hook/started', { run: { id: 'h1', eventName: 'sessionStart', statusMessage: 'Acme Tools 스킬 경로 불러오기', status: 'running' } });
  showCodexEvent(feed, 'hook/completed', { run: { id: 'h1', eventName: 'sessionStart', statusMessage: 'Acme Tools 스킬 경로 불러오기', status: 'failed', entries: [{ kind: 'error', text: 'plugin contents changed; hook approval required' }] } });
  const parts = feed.parts();
  assert.equal(parts.length, 1);
  assert.equal(parts[0].kind, 'notice');
  assert.match(parts[0].text, /Acme Tools 스킬 경로 불러오기/);
  assert.match(parts[0].text, /\/hooks/);
  assert.equal(runSummary(parts).tail.length, 0, '실패로 세지 않음');
  // 실제로 실패한 훅은 그대로 실패
  showCodexEvent(feed, 'hook/completed', { run: { id: 'h2', eventName: 'stop', status: 'failed', entries: [{ kind: 'error', text: 'exit status 1' }] } });
  assert.equal(feed.parts().at(-1).status, 'error');
  // 보안 훅이 'untrusted' 같은 말로 막거나 실패한 것은 안내로 숨기지 않아요(검토 지적).
  showCodexEvent(feed, 'hook/completed', { run: { id: 'h3', eventName: 'preToolUse', status: 'failed', entries: [{ kind: 'error', text: 'untrusted path: blocked by policy' }] } });
  assert.notEqual(feed.parts().at(-1).kind, 'notice', "'untrusted' 실패는 안내가 아니에요");
  showCodexEvent(feed, 'hook/completed', { run: { id: 'h4', eventName: 'preToolUse', status: 'blocked', entries: [{ kind: 'error', text: 'hook approval required' }] } });
  assert.notEqual(feed.parts().at(-1).kind, 'notice', 'blocked 는 안내가 아니라 막힘으로 남아요');
});

test('Codex 명령: 사람이 멈춘 뒤 신호로 끊긴 명령은 멈춤, 그 밖의 0 아닌 종료는 실패(지난 기록도 같은 규칙)', () => {
  const run = (exitCode, stopping) => {
    const feed = liveFeed();
    const item = { type: 'commandExecution', id: 'c1', command: 'npm test', status: 'failed', exitCode, aggregatedOutput: '' };
    showCodexEvent(feed, 'item/started', { item: { ...item, status: 'inProgress' } });
    showCodexEvent(feed, 'item/completed', { item }, { stopping: () => stopping });
    return feed.parts()[0].status;
  };
  assert.equal(run(143, true), 'stopped');
  assert.equal(run(130, true), 'stopped');
  assert.equal(run(-1, true), 'stopped');
  assert.equal(run(1, true), 'error', '멈춘 차례라도 스스로 실패한 명령은 실패');
  assert.equal(run(143, false), 'error', '멈추지 않았는데 끊긴 명령(시간 초과 등)은 실패');
  // 성공·거절은 그대로
  const feed = liveFeed();
  showCodexEvent(feed, 'item/started', { item: { type: 'commandExecution', id: 'c2', command: 'ls', status: 'inProgress' } });
  showCodexEvent(feed, 'item/completed', { item: { type: 'commandExecution', id: 'c2', command: 'ls', status: 'declined' } });
  assert.equal(feed.parts()[0].status, 'denied');
});

test('Claude 도구 결과: 승인 거절·권한 규칙·자동 모드·훅이 막은 것은 거절함, 사람이 끊은 것은 멈춤, 나머지만 실패', () => {
  assert.equal(claudeResultStatus(false, 'ok'), 'done');
  assert.equal(claudeResultStatus(true, '담당자가 허용하지 않았습니다. 다른 방법으로 이어 가거나, 필요한 것을 담당자에게 알려 주세요.'), 'denied');
  assert.equal(claudeResultStatus(true, '담당자가 10분 안에 답하지 않았습니다. 필요하면 다시 요청하세요.'), 'denied');
  assert.equal(claudeResultStatus(true, "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."), 'denied');
  assert.equal(claudeResultStatus(true, 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Unauthorized Access].'), 'denied');
  assert.equal(claudeResultStatus(true, 'Permission for this command was denied by a built-in Claude Code rule.'), 'denied');
  assert.equal(claudeResultStatus(true, 'Permission to use Bash has been denied.'), 'denied');
  assert.equal(claudeResultStatus(true, 'PreToolUse:Bash hook error: 막았어요'), 'denied');
  assert.equal(claudeResultStatus(true, '[Request interrupted by user for tool use]'), 'stopped');
  assert.equal(claudeResultStatus(true, 'Exit code 1\nnpm ERR! missing script: test'), 'error');
  assert.equal(claudeResultStatus(true, '<tool_use_error>File has not been read yet. Read it first before writing to it.</tool_use_error>'), 'error');
});

test('자식 환경: 상위 Claude 세션이 하위 실행에만 넣는 표지(마칠 도구·메모 폴더·계정 표지 등)는 빼고, 사용자 설정 변수는 남김', async () => {
  const { cleanChildEnv } = await import('../electron/ai/locate.mjs');
  const env = cleanChildEnv({
    PATH: '/usr/bin', CLAUDE_CODE_TERMINAL_MCP_TOOLS: 'mcp__ccd_turn__wrap_up', CLAUDE_CODE_CHILD_NOTES_DIR: '/tmp/x', CLAUDE_CODE_REPORT_FINDINGS: '1',
    CLAUDE_CODE_USER_EMAIL: 'a@b', CLAUDE_EFFORT: 'high', AI_AGENT: 'claude-code', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '9', ANTHROPIC_BASE_URL: 'https://gw',
  }, '/Users/me');
  for (const k of ['CLAUDE_CODE_TERMINAL_MCP_TOOLS', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_REPORT_FINDINGS', 'CLAUDE_CODE_USER_EMAIL', 'CLAUDE_EFFORT', 'AI_AGENT']) assert.equal(env[k], undefined, k);
  for (const k of ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS', 'ANTHROPIC_BASE_URL']) assert.ok(env[k], k);
});

// ACP 에이전트도 같은 규칙: tool_call_update 의 status failed·cancelled 는 거절(route.deny)이면 거절함, 사람이 멈춘 차례면 멈춤, 그 밖은 실패.
test('ACP 도구: 권한 거절은 거절함, 사람이 멈춘 차례는 멈춤, 그 밖의 failed·cancelled 는 실패(지난 기록은 cancelled 만 멈춤)', async () => {
  const { acpEndStatus, updateTranslator } = await import('../electron/ai/acp.mjs');
  assert.equal(acpEndStatus('completed'), 'done');
  assert.equal(acpEndStatus('in_progress'), 'running');
  for (const st of ['failed', 'cancelled']) {
    assert.equal(acpEndStatus(st, { denied: true }), 'denied', st);
    assert.equal(acpEndStatus(st, { stopping: () => true }), 'stopped', st);
    assert.equal(acpEndStatus(st), 'error', st);
    assert.equal(acpEndStatus(st, { denied: true, stopping: () => true }), 'denied', '거절이 먼저');
  }
  assert.equal(acpEndStatus('completed', { denied: true }), 'done', '거절 뒤에도 끝내 완료면 완료');
  const run = (status, { deny = false, stop = false, history = false } = {}) => {
    const feed = liveFeed();
    const route = updateTranslator(feed, { stopping: history ? (s) => s === 'cancelled' : () => stop });
    route({ sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'execute', title: 'npm test', rawInput: { command: 'npm test' }, status: 'pending' });
    if (deny) route.deny('t1');
    route({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status });
    return feed.parts()[0].status;
  };
  assert.equal(run('failed'), 'error');
  assert.equal(run('cancelled'), 'error', '거절도 멈춤도 아니면 실패');
  assert.equal(run('failed', { deny: true }), 'denied');
  assert.equal(run('cancelled', { deny: true }), 'denied');
  assert.equal(run('cancelled', { stop: true }), 'stopped');
  assert.equal(run('failed', { stop: true }), 'stopped');
  assert.equal(run('completed', { stop: true }), 'done');
  // 지난 기록 불러오기(readSession): 거절 기록이 없어 failed 는 실패, cancelled(클라이언트가 멈춘 차례의 값)는 멈춤
  assert.equal(run('failed', { history: true }), 'error');
  assert.equal(run('cancelled', { history: true }), 'stopped');
  // 화면 요약도 실패로 세는 것은 실패만
  const feed = liveFeed();
  const route = updateTranslator(feed, { stopping: () => false });
  for (const [id, deny] of [['a', true], ['b', false]]) {
    route({ sessionUpdate: 'tool_call', toolCallId: id, kind: 'execute', title: 'x', status: 'pending' });
    if (deny) route.deny(id);
    route({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed' });
  }
  assert.deepEqual(feed.parts().map((p) => p.status), ['denied', 'error']);
  // 승인을 기다리는 동안 사람이 멈춘 것은 거절로 표시하지 않음(실제 Kiro 로 확인: 전에는 "거절함"으로 보였음)
  const acpSrc = readFileSync(new URL('../electron/ai/acp.mjs', import.meta.url), 'utf8');
  assert.match(acpSrc, /if \(signal\?\.aborted\) return res;\n\s+if \(!String\(picked\?\.kind \|\| ''\)\.startsWith\('allow'\)\) a\.route\?\.deny\?\./);
});

test('Claude 제어 세션: 작업 폴더가 없으면 설치 안내(missing)가 아니라 폴더 안내(folder_missing), 실행 파일이 없을 때만 missing', async () => {
  const { claudeMcp } = await import('../electron/ai/claude.mjs');
  const { setLocation, forgetLocations } = await import('../electron/ai/locate.mjs');
  try {
    setLocation('claude', process.execPath);
    await assert.rejects(claudeMcp(''), (e) => e.code === 'folder_missing' && /작업 폴더/.test(e.message) && !/설치/.test(e.message));
    setLocation('claude', null);
    await assert.rejects(claudeMcp('/tmp'), (e) => e.code === 'missing' && /설치/.test(e.message));
  } finally { forgetLocations(); }
});
