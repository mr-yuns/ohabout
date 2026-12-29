// 앱과 AI 플랫폼이 AI 에게 하는 고정 글은 화면의 결과·까닭·찾기·폰 요약에 보이지 않아요(electron/ai/denyText.mjs shownOutput). 도구가 정말로 돌려준 글은 남아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockedBy, shownOutput, shownStatus, isDenial, DENY_MESSAGE, TIMEOUT_MESSAGE, PLAN_EDIT_MESSAGE, PLAN_KEEP_MESSAGE, RULE_MESSAGES, loopLimitMessage } from '../electron/ai/denyText.mjs';
import { claudeResultStatus, denyMessage, judgeTool, planReply } from '../electron/ai/claude.mjs';
import { commandIO } from '../electron/remoteAi.mjs';
import { partMatches } from '../src/lib/chatFind.js';
import { taskCommand } from '../src/lib/aiParts.js';
import { agentView } from '../src/lib/agentDetail.js';
import { nowList } from '../src/lib/turnProgress.js';

const REJECTED = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
const NOTE = "\n\nNote: The user's next message may contain a correction or preference. Pay close attention — if they explain what went wrong or how they'd prefer you to work, consider saving that to memory for future sessions.";
const of = (output, status = 'denied') => shownOutput({ kind: 'tool', status, output });
const FIXED = {
  '앱: 거절': DENY_MESSAGE, '앱: 시간 지남': TIMEOUT_MESSAGE, '앱: 계획 고칠 점': PLAN_EDIT_MESSAGE, '앱: 계획 계속': PLAN_KEEP_MESSAGE,
  '옛 판: 10분': '담당자가 10분 안에 답하지 않았습니다. 필요하면 다시 요청하세요.',
  '옛 판: 계획 10분': '담당자가 10분 안에 계획에 답하지 않았습니다. 계획 모드를 그대로 두고 파일을 고치지 마세요. 필요하면 다시 승인을 요청하세요.',
  ...Object.fromEntries(Object.entries(RULE_MESSAGES).map(([k, v]) => [`앱 규칙: ${k}`, v])),
  '앱 규칙: 되풀이 한도': loopLimitMessage(5), '훅이 돌려준 되풀이 한도': `PreToolUse:CronCreate hook error: ${loopLimitMessage(12)}`,
  'Claude: 물을 곳 없음': 'Permission for this tool use was denied: it requires interactive approval',
  'Claude: No': `${REJECTED} STOP what you are doing and wait for the user to tell you how to proceed.`,
  'Claude: No + 알림': `${REJECTED} STOP what you are doing and wait for the user to tell you how to proceed.${NOTE}`,
  'Claude: 보조 에이전트': 'Permission for this tool use was denied. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). Try a different approach or report the limitation to complete your task.',
  'Claude: 규칙': 'Permission to use Bash has been denied. IMPORTANT: You *may* attempt to accomplish this action using other tools that might naturally be used to accomplish this goal.',
  'Claude: 안전 검사': 'Permission for this command was denied by a built-in Claude Code safety check.',
  'Claude: 묻지 못함': "Claude requested permissions to use Bash, but you haven't granted it yet.",
  'Claude: 훅': 'Hook PreToolUse:Bash denied this tool',
  'Codex: MCP': 'user rejected MCP tool call', 'Kiro': 'The user rejected this tool call.', 'Grok': 'User rejected the execution for tool `web_fetch`', 'Cursor': 'User rejected',
  '감싼 글': `<tool_use_error>${DENY_MESSAGE}</tool_use_error>`,
  '훅이 돌려준 앱의 글': `PreToolUse:Write hook error: ${TIMEOUT_MESSAGE}`,
};
for (const [name, text] of Object.entries(FIXED)) test(`AI 에게 하는 고정 글은 보이지 않아요 · ${name}`, () => {
  for (const status of ['denied', 'error', 'stopped']) assert.equal(of(text, status), '', status);
});

test('멈춘 호출의 고정 글도', () => {
  assert.equal(of('[Request interrupted by user for tool use]', 'stopped'), '');
  assert.equal(of("The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed.", 'stopped'), '');
  assert.equal(of('1번 끝\n2번 끝\n[Request interrupted by user for tool use]', 'stopped'), '1번 끝\n2번 끝', '멈추기 전에 나온 출력은 남아요');
});

test('사람이 적은 까닭·분류기의 까닭·훅이 한 말은 남아요', () => {
  assert.equal(of(`${REJECTED} To tell you how to proceed, the user said:\nnpm 말고 pnpm 으로 해 줘\n두 번째 줄`), 'npm 말고 pnpm 으로 해 줘\n두 번째 줄');
  assert.equal(of('Permission for this tool use was denied. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). The user said:\nuse pnpm'), 'use pnpm');
  assert.equal(of("Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Unauthorized Access] reads a key file. If you have other tasks that don't depend on this action, continue working on those."), '[Unauthorized Access] reads a key file');
  assert.equal(of('PreToolUse:Bash hook error: [./guard.sh]: 이 폴더에서는 쓰지 않아요'), '이 폴더에서는 쓰지 않아요');
});

test('도구가 정말로 돌려준 글은 남아요', () => {
  // 안내문은 결과의 맨 앞에 있을 때만 거절이에요. 가운데 있으면 그 글이 든 파일을 읽거나 시험을 돌린 진짜 출력이라 한 줄도 지우지 않아요
  for (const told of Object.values(FIXED)) for (const status of ['denied', 'error', 'stopped']) assert.equal(of(`앞에 나온 출력\n${told}`, status), `앞에 나온 출력\n${told}`);
  const grep = `app/x.mjs:3: '${DENY_MESSAGE}'\nUser rejected\n[Request interrupted by user]\n끝`;
  for (const [body, status] of [[grep, 'error'], [`Exit code 1\n${grep}`, 'error'], [grep, 'stopped']]) { assert.equal(of(body, status), body); assert.equal(isDenial(body), false); assert.equal(claudeResultStatus(true, body), 'error'); }
  assert.equal(shownOutput({ kind: 'tool', status: 'error', exit: 1, output: DENY_MESSAGE }), DENY_MESSAGE, '종료 코드가 있으면 정말로 돈 명령의 출력');
  assert.equal(of('Permission to use sudo has been denied for this account, contact ops', 'error'), 'Permission to use sudo has been denied for this account, contact ops');
  assert.equal(of(`${DENY_MESSAGE}\n뒤에 나온 출력`, 'error'), '뒤에 나온 출력');
  const real = '  Exit code 1\n\nnpm ERR! missing script: test\n';
  for (const status of ['error', 'denied', 'done', 'running']) assert.equal(of(real, status), real, status);
  // 실패한 명령이 찍은 글 가운데 있으면 진짜 출력이에요. 잘 끝난 도구는 이 글이 든 파일을 읽은 것일 수 있어요
  const log = `Exit code 1\n${DENY_MESSAGE}`;
  assert.equal(of(log, 'error'), log);
  assert.equal(of(DENY_MESSAGE, 'done'), DENY_MESSAGE);
  for (const p of [null, {}, { status: 'denied' }, { status: 'denied', output: 3 }]) assert.equal(shownOutput(p), '');
});

test('앱이 도구를 막으며 돌려주는 글은 모두 여기 있어서 가려지고 거절로 세요', () => {
  const judged = [judgeTool('ask', { toolName: 'Bash' }), judgeTool('summary', { toolName: 'Read' }),
    ...[['question', 'Bash', {}], ['question', 'Read', { file_path: '/etc/hosts' }], ['question', 'Read', { file_path: '/w/.env' }], ['question-own', 'Edit', { file_path: '/w/a.js' }]].map(([mode, toolName, input]) => judgeTool(mode, { cwd: '/w', toolName, input, mine: true }))];
  const told = [denyMessage(), denyMessage('timeout'), planReply('deny').result.message, ...judged.map((x) => { assert.equal(x.decision, 'deny'); return x.reason; })];
  assert.equal(new Set(told).size, 9);
  for (const m of told) { assert.ok(m); assert.equal(of(m), '', m); assert.ok(isDenial(m)); assert.equal(claudeResultStatus(true, m), 'denied'); }
});

test('찾기·폰으로 보내는 명령 출력·백그라운드 명령·보조 에이전트의 까닭도 같은 글을 봐요', () => {
  const p = { id: 't1', kind: 'tool', tool: 'Bash', group: 'command', input: 'rm -rf dist', target: '묶음 지우기', status: 'denied', output: DENY_MESSAGE };
  assert.deepEqual(commandIO(p), { input: 'rm -rf dist', output: '' });
  assert.equal(partMatches(p, '담당자'), false);
  assert.equal(partMatches(p, 'dist'), true);
  assert.deepEqual(taskCommand({ id: 'b1', kind: 'shell', toolUseId: 't1' }, { live: [p] }), { input: 'rm -rf dist', output: '' });
  const agent = { id: 'g1', kind: 'tool', tool: 'Agent', group: 'agent', target: '조사', input: '조사해 줘', status: 'error', output: DENY_MESSAGE };
  assert.equal(agentView({ hit: { part: agent, parts: [agent] } }).result, '');
  assert.equal(nowList([agent]).done[0].note, '');
  assert.equal(nowList([{ ...agent, output: '한도에 닿았어요' }]).done[0].note, '한도에 닿았어요');
});

// ---- 막힘(정함 189): 사람이 거절하지 않은 것. 무엇이 막았는지와 남길 까닭
const by = (output, x = {}) => blockedBy({ kind: 'tool', status: 'denied', output, ...x });
const RULE = {
  '명령': 'Permission to use Bash with command git push --force has been denied.',
  '줄이 여럿인 명령': 'Permission to use Bash with command cat <<EOF > a\n\n줄 하나\nEOF has been denied.',
  '같은 말이 든 명령': 'Permission to use Bash with command echo "x has been denied." && ls\nrm a has been denied.',
  '이름만': 'Permission to use Bash has been denied.',
  '묻지 않는 모드': "Permission to use Bash has been denied because Claude Code is running in don't ask mode. IMPORTANT: You *may* attempt to accomplish this action using other tools",
  '주소': 'Permission to use WebFetch with domain:x.com has been denied.',
  '읽기 경로': 'Permission to read /w/.env has been denied.',
  '고치기 경로': 'Permission to edit /w/a b.txt has been denied.',
  '폴더': 'File is in a directory that is denied by your permission settings.',
};
for (const [name, text] of Object.entries(RULE)) test(`Claude Code 설정이 막은 일: ${name}`, () => {
  assert.equal(claudeResultStatus(true, text), 'denied');
  assert.deepEqual([by(text), of(text), by(text, { status: 'error' })], ['settings', '', 'settings'], '예전 기록에는 실패로 남아 있어요');
  assert.equal(by(`Exit code 1\n${text}`, { status: 'error' }), '');
});
test('무엇이 막았는지: 앱의 규칙·훅·플러그인·자동 검토. 훅과 플러그인이 적은 까닭은 남아요', () => {
  for (const m of Object.values(RULE_MESSAGES)) assert.deepEqual([by(m), of(m)], ['app', '']);
  for (const m of [loopLimitMessage(5), `PreToolUse:CronCreate hook error: ${loopLimitMessage(12)}`]) assert.deepEqual([claudeResultStatus(true, m), by(m), of(m)], ['denied', 'app', ''], '훅으로 돌려줘도 앱의 규칙');
  assert.equal(by('Permission for this tool use was denied: it requires interactive approval'), 'settings');
  assert.equal(by('Permission for this tool use was denied. The tool use was rejected (eg. x).'), '', '사람의 거절은 그대로');
  const plugin = 'Permission to use Bash denied by plugin guard: no push, this has been denied. ask ops';
  assert.deepEqual([claudeResultStatus(true, plugin), by(plugin), of(plugin)], ['denied', 'plugin', 'no push, this has been denied. ask ops']);
  const hook = 'PreToolUse:Bash hook error: [./guard.sh]: 이 폴더에서는 쓰지 않아요';
  assert.deepEqual([by(hook), of(hook)], ['hook', '이 폴더에서는 쓰지 않아요']);
  assert.equal(by('Permission for this action was denied by the Claude Code auto mode classifier. Reason: reads a key file'), 'review');
  assert.equal(by('', { blocked: 'review' }), 'review', '실행부가 적어 둔 표시');
  assert.equal(by('', { blocked: 'someone' }), '', '모르는 표시');
});
test('사람이 거절했거나 오래 답하지 않은 것은 막힘이 아니라 거절함 그대로. 우리 훅을 거쳐 거절한 것도', () => {
  for (const m of [DENY_MESSAGE, TIMEOUT_MESSAGE, PLAN_KEEP_MESSAGE, `${REJECTED} STOP what you are doing`, `PreToolUse:Write hook error: ${DENY_MESSAGE}`, `PreToolUse:Write hook error: [guard]: ${TIMEOUT_MESSAGE}`, '']) assert.deepEqual([by(m), shownStatus({ kind: 'tool', status: 'denied', output: m })], ['', 'denied'], m);
  assert.equal(by(RULE['명령'], { asked: [{ kind: 'approval', state: 'deny' }] }), '');
  for (const status of ['done', 'running', 'stopped']) assert.equal(by(RULE['명령'], { status }), '', status);
  assert.equal(shownStatus({ kind: 'tool', status: 'error', exit: 1, blocked: 'app' }), 'error', '종료 코드가 있으면 돈 것');
});
test('긴 글에서도 빨라요', () => {
  for (const s of [`Permission to use Bash with command ${' '.repeat(1e6)}x`, `Permission to use Bash with command ${' has been denied'.repeat(6e4)}`, `${DENY_MESSAGE}\nq${' '.repeat(1e6)}x`, `Permission for this action has been denied by ${'a'.repeat(1e6)}`]) {
    const at = performance.now(); of(s); isDenial(s); by(s);
    const ms = performance.now() - at;
    assert.ok(ms < 1000, `${Math.round(ms)}ms · ${s.slice(0, 40)}`);
  }
});
