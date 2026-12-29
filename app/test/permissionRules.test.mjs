// 승인을 규칙으로 저장(#7): Claude 제안(PermissionUpdate[]) → "다시 묻지 않기" 선택지·updatedPermissions, Codex 실행 정책 제안 → 결정, 승인 답 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ruleText, claudeRuleChoice, claudeRuleUpdates, codexRuleChoice, codexRuleDecision, parseRuleAnswer, DEST_LABEL } from '../electron/ai/permissionRules.mjs';

const bash = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' };

test('규칙 하나를 읽을 수 있는 말로', () => {
  assert.equal(ruleText({ toolName: 'Bash', ruleContent: 'npm test:*' }), '‘npm test’로 시작하는 명령 모두');
  assert.equal(ruleText({ toolName: 'Bash', ruleContent: 'git status' }), '명령 ‘git status’');
  assert.equal(ruleText({ toolName: 'Read', ruleContent: '//Users/me/docs/**' }), '‘//Users/me/docs/**’ 읽기');
  assert.equal(ruleText({ toolName: 'Edit' }), '파일 수정');
  assert.equal(ruleText({ toolName: 'WebFetch', ruleContent: 'domain:example.com' }), 'example.com 웹 페이지 읽기');
  assert.equal(ruleText({ toolName: 'mcp__jira__search' }), 'jira의 search 도구');
});

test('Claude 제안 → 선택지: 처음 저장 위치는 Claude Code 가 준 곳, 고를 수 있는 곳은 이 세션만·이 프로젝트·내 설정', () => {
  const c = claudeRuleChoice([bash]);
  assert.deepEqual(c, { label: '‘npm test’로 시작하는 명령 모두', raw: 'Bash(npm test:*)', code: true, dests: ['session', 'localSettings', 'userSettings'], dest: 'localSettings' });
  assert.deepEqual(['session', 'localSettings', 'userSettings'].map((d) => DEST_LABEL[d]), ['이 작업만', '이 프로젝트', '내 설정']);
  // 승인 방식 바꾸기(편집 자동 수락)만 있으면 저장 위치는 고르지 않음
  assert.deepEqual(claudeRuleChoice([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]), { label: '파일 편집', raw: '', code: false, dests: [], dest: '' });
  // 보일 수 없는 것: 없음, suppressAlwaysAllowRule, 거절 규칙만, 모든 권한 건너뛰기
  assert.equal(claudeRuleChoice([]), null);
  assert.equal(claudeRuleChoice(undefined), null);
  assert.equal(claudeRuleChoice([bash], { suppress: true }), null);
  assert.equal(claudeRuleChoice([{ ...bash, behavior: 'deny' }]), null);
  assert.equal(claudeRuleChoice([bash, { type: 'setMode', mode: 'bypassPermissions', destination: 'session' }]), null);
});

test('Claude updatedPermissions: 고른 저장 위치로 규칙·폴더 더하기만 바꾸고 나머지는 그대로', () => {
  const mode = { type: 'setMode', mode: 'acceptEdits', destination: 'session' };
  const dirs = { type: 'addDirectories', directories: ['/tmp/x'], destination: 'session' };
  assert.deepEqual(claudeRuleUpdates([bash, mode, dirs], 'userSettings'), [{ ...bash, destination: 'userSettings' }, mode, { ...dirs, destination: 'userSettings' }]);
  assert.deepEqual(claudeRuleUpdates([bash], 'nowhere'), [bash]); // 모르는 위치면 제안 그대로
});

test('[항상 승인]의 범위는 자르지 않아요: 다 적지 못하거나 말로 옮기지 못한 제안이 섞이면 그 선택을 두지 않아요', () => {
  const bash = (...rules) => [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: rules.map((ruleContent) => ({ toolName: 'Bash', ruleContent })) }];
  const long = `npm run build -- --config ${'a'.repeat(120)}.js --mode production`;
  const c = claudeRuleChoice(bash(long, 'rm:*'));
  assert.ok(c.label.includes(long) && c.label.includes('rm'), c.label);
  assert.equal(claudeRuleChoice(bash('x'.repeat(400))), null, '300자를 넘으면 다 보이지 않음');
  assert.equal(claudeRuleChoice(bash('npm test', 'ls\u202e -al')), null, '보이지 않는 글자');
  assert.equal(claudeRuleChoice([...bash('ls'), { type: 'setMode', mode: 'dontAsk', destination: 'session' }]), null, '승인 방식까지 바꾸는 제안');
  assert.equal(claudeRuleChoice([...bash('ls'), { type: 'removeRules', rules: [] }]), null);
  // 말로 옮기면 조건이 빠지는 규칙은 원문대로
  assert.ok(claudeRuleChoice([{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'mcp__a__b', ruleContent: 'x:1' }] }]).label.includes('mcp__a__b(x:1)'));
  assert.equal(codexRuleChoice({ proposedExecpolicyAmendment: ['node', 'x'.repeat(400)] }), null);
  assert.ok(codexRuleChoice({ proposedExecpolicyAmendment: ['node', 'my file.js'] }).label.includes("node 'my file.js'"), '빈칸이 든 낱말은 하나로 보임');
});

test('Codex 실행 정책 제안 → 선택지와 결정', () => {
  const params = { proposedExecpolicyAmendment: ['npm', 'test'] };
  assert.deepEqual(codexRuleChoice(params), { label: '‘npm test’로 시작하는 명령 모두', raw: 'npm test', dests: [], dest: '' });
  assert.deepEqual(codexRuleDecision(params), { acceptWithExecpolicyAmendment: { execpolicy_amendment: ['npm', 'test'] } });
  assert.equal(codexRuleChoice({}), null);
  assert.equal(codexRuleChoice({ proposedExecpolicyAmendment: [] }), null);
});

test('승인 답 확인: 제안이 있고 고를 수 있는 위치일 때만', () => {
  const claude = { dests: ['session', 'localSettings', 'userSettings'] };
  assert.equal(parseRuleAnswer('rule:userSettings', claude), 'userSettings');
  assert.equal(parseRuleAnswer('rule:projectSettings', claude), null);
  assert.equal(parseRuleAnswer('rule:userSettings', null), null);
  assert.equal(parseRuleAnswer('once', claude), null);
  assert.equal(parseRuleAnswer('rule:', { dests: [] }), '');
  assert.equal(parseRuleAnswer('rule:session', { dests: [] }), null);
});

test('연결: Claude canUseTool 이 updatedPermissions 로 돌려주고, Codex 는 실행 정책 결정, 메인은 사람이 누른 답만, 카드·창에 선택지', () => {
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /suggestions, suppressAlwaysAllowRule \} = \{\}\) => \{/);
  assert.match(claude, /const updates = \[[^\n]*\.\.\.\(saved \|\| \[\]\)\];/);
  assert.match(claude, /updatedPermissions: updates/);
  const codex = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(codex, /answer === 'rule' && mode === 'chat' && method === 'item\/commandExecution\/requestApproval'\) return \{ decision: codexRuleDecision\(params\) \}/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const dest = pending\.item\.kind === 'plan' \|\| pending\.item\.kind === 'flowForeign' \? null : parseRuleAnswer\(answer, pending\.item\.rule\);/);
  assert.match(main, /if \(final === 'rule'\) \{ try \{ req\.onRule\(dest\); \}/);
  // 카드와 가운데 창은 같은 부품(ApprovalAsk)이라 [항상 승인 ⌄]의 규칙 줄도 같음
  for (const f of ['../src/components/AiParts.jsx', '../src/dialogs/ApprovalDialog.jsx']) assert.match(readFileSync(new URL(f, import.meta.url), 'utf8'), /<ApprovalAsk key=\{req\.id\}[^\n]* req=\{req\}/);
  assert.match(readFileSync(new URL('../src/components/ApprovalAsk.jsx', import.meta.url), 'utf8'), /approvalScopes\(req, dest, \{ danger \}\)/);
  // Codex 의 "다시 묻지 않기"가 승인 카드에 보이려면 onRule 을 넘겨야 함(메인은 onRule 이 없으면 선택지를 뺌)
  assert.match(codex, /d\.rule \? \{ onRule: \(\) => \{\} \} : \{\}/);
});

test('Codex MCP 도구 승인: 이 세션 동안 허용·다시 묻지 않기를 _meta.persist 로 돌려주고, 요청이 허용한 범위만', async () => {
  const { mcpToolApproval, mcpToolAnswer } = await import('../electron/ai/codex.mjs');
  const req = { serverName: 'cua_repl', message: 'Allow cua_repl to run js?', _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_name: 'js', tool_params: { code: '1+1' } } };
  assert.deepEqual(mcpToolApproval(req), { server: 'cua_repl', name: 'js', params: { code: '1+1' }, persist: ['session', 'always'] });
  assert.deepEqual(mcpToolAnswer('room', req), { action: 'accept', content: {}, _meta: { persist: 'session' } });
  assert.deepEqual(mcpToolAnswer('rule', req), { action: 'accept', content: {}, _meta: { persist: 'always' } });
  assert.deepEqual(mcpToolAnswer('once', req), { action: 'accept', content: {} });
  assert.deepEqual(mcpToolAnswer('deny', req), { action: 'decline' });
  // codex 0.165 실측 요청(도구 이름은 메시지에만, 보낼 내용은 이름·값 목록)
  const real = { serverName: 'ohabout_test_stub', mode: 'form', message: 'Allow the ohabout_test_stub MCP server to run tool "stamp_note"?', _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_params: { text: '첫째' }, tool_params_display: [{ name: 'text', value: '첫째', display_name: 'text' }] } };
  assert.deepEqual(mcpToolApproval(real), { server: 'ohabout_test_stub', name: 'stamp_note', params: 'text: 첫째', persist: ['session', 'always'] });
  // 세션 기억만 허용한 요청에 "항상"을 돌려주지 않음, MCP 서버가 직접 묻는 확인에는 기억을 싣지 않음
  const sessionOnly = { ...req, _meta: { ...req._meta, persist: 'session' } };
  assert.deepEqual(mcpToolAnswer('rule', sessionOnly), { action: 'accept', content: {} });
  assert.equal(mcpToolApproval({ serverName: 'x', _meta: { foo: 1 } }), null);
  assert.deepEqual(mcpToolAnswer('room', { serverName: 'x' }), { action: 'accept', content: {} });
});

test('Claude MCP 도구의 계속 승인은 입력이 달라도 그 도구 단위, 그 밖의 도구는 같은 입력만', async () => {
  const { allowKey, isMcpTool } = await import('../electron/ai/claude.mjs');
  assert.equal(allowKey('mcp__cua__js', { code: 'a' }), allowKey('mcp__cua__js', { code: 'b' }));
  assert.notEqual(allowKey('Bash', { command: 'ls' }), allowKey('Bash', { command: 'rm' }));
  assert.equal(isMcpTool('mcp__plugin_x_y__tool'), true);
  assert.equal(isMcpTool('Bash'), false);
});

test('Codex 의 항상 승인: 셸 껍데기를 떼고, 실제로 허락되는 범위대로 말함', () => {
  const label = (...words) => codexRuleChoice({ proposedExecpolicyAmendment: words })?.label;
  assert.equal(label('/bin/zsh', '-lc', 'echo ws3 > ws3.txt'), '명령 ‘echo ws3 > ws3.txt’', '그 명령 하나만');
  assert.equal(codexRuleChoice({ proposedExecpolicyAmendment: ['/bin/zsh', '-lc', 'echo ws3 > ws3.txt'] }).raw, "/bin/zsh -lc 'echo ws3 > ws3.txt'", '원래 규칙은 그대로');
  assert.equal(label('/bin/zsh', '-lc'), '‘/bin/zsh -lc’로 시작하는 명령 모두', '무엇이든 돌릴 수 있는 허락은 숨기지 않음');
  assert.equal(label('git', 'commit', '-m', 'a b'), "‘git commit -m 'a b'’처럼 시작하는 명령 모두", '(으)로가 남지 않음');
});
