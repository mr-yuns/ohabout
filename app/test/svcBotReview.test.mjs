// 서비스 봇 승인 보안 검토(2026-12-21) 후속:
//   H1 Codex 권한 넓히기 요청은 늘 묻기 · Codex 강제 승인 규칙의 우회 꼴(git -C·절대 경로·감싸는 명령)
//   H2 플러그인·내 설정이 '묻기'로 정한 내 MCP 도구는 승인 방식과 상관없이 묻기(소유자 결정 '플러그인 설정은 존중')
//   H3 ACP: 명령 칸이 rawInput.command 가 아니거나 제목에만 있는 호출, MCP 도구 이름을 제목으로만 주는 호출
//   M1 판정 근거가 없는 Codex 요청은 묻기 · M2 Codex 파일 요청의 비밀·앱 규칙 파일은 묻기
//   M3 Claude 내 MCP 정의는 0600 파일로 넘기고(인자에 비밀값 없음) 끝나면 지움 · L1 남의 글로 시작한 실행은 lenient 아님
//   L2 확인 카드: 앱이 꺼낸 명령·대상 먼저, 에이전트가 적은 까닭은 따로(제어·글 방향 문자 빼고 자름) · 대화 탭이 보이면 가운데 창 없음
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { SVC_PERMISSIONS } from '../electron/serviceBots/policy.mjs';
import { askTarget, forcedAcpCall, forcedApproval, forcedRequest, mcpToolName } from '../electron/serviceBots/extGuard.mjs';
import { createExecute, lenientCodexAsk } from '../electron/serviceBots/execute.mjs';
import { GUARD_FILE, GUARD_PREFIXES, WIDE_PREFIXES, ensureCodexGuard, guardPrefixes, guardRules, projectCodexFiles } from '../electron/serviceBots/codexGuard.mjs';
import { ownerPromptTools, promptToolMatcher } from '../electron/serviceBots/ownerMcp.mjs';
import { cleanMcpConfigs, writeMcpConfig } from '../electron/serviceBots/mcpConfigFile.mjs';
import { claudeOptions } from '../electron/ai/claude.mjs';
import { describeApproval } from '../electron/ai/codex.mjs';
import { approvalPlacement } from '../src/lib/aiParts.js';
import { shownText } from '../src/lib/serviceBots.js';
import { i18nFor, loadAllLocales, t } from '../core/i18n/index.mjs';

await loadAllLocales();
const tl = (loc, key, params = {}) => i18nFor(loc).t(key, params);

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const CWD = mkdtempSync(join(tmpdir(), 'svc-review-'));
const SECRET = 'sk-test-0f9e8d7c6b5a';
const asker = () => {
  const asked = [];
  return { asked, ask: async (q) => { asked.push(q); return 'ask'; } };
};

// ---------- H1

test('H1 Codex 권한 넓히기(permissions)는 전체 접근에서도 늘 주인에게(강제·기억 안 함, 까닭은 앱 글과 에이전트 글을 나눠)', async () => {
  const { asked, ask } = asker();
  const lenient = lenientCodexAsk(ask, { cwd: CWD });
  assert.equal(await lenient({ kind: 'other', request: 'permissions', tool: '권한', detail: '{"network":true}', reason: 'need net' }), 'ask');
  assert.equal(asked[0].forced, true);
  assert.equal(asked[0].noRemember, true);
  assert.equal(asked[0].why, t('main.extGuard.widenReason'));
  assert.equal(asked[0].agentReason, 'need net');
});

// 규칙의 앞부분 맞추기(Codex prefix_rule 과 같은 뜻: 낱말이 앞에서부터 같으면 맞음)
const ruleHit = (argv, list = WIDE_PREFIXES) => list.some(([p]) => p.every((w, i) => argv[i] === w));

test('H1 Codex 강제 승인 규칙: 전역 옵션·절대 경로·감싸는 명령으로 피해 가는 꼴도 승인 요청으로 와요', () => {
  for (const c of ['git push --force', 'git -C . push --force', '/usr/bin/git push -f', '/opt/homebrew/bin/gh pr merge 3', 'env git push --force', 'command git push -f', 'sudo git push -f', 'xargs git push -f', 'nohup git push -f', 'exec git push', 'git --no-pager push', 'git -P merge x', 'git -c core.x=y push', '/bin/rm -rf x']) {
    assert.ok(ruleHit(c.split(' ')), c);
  }
  for (const c of ['git status', 'git log', 'npm test', 'ls -la', 'node x.js']) assert.equal(ruleHit(c.split(' ')), false, c);
  // 규칙으로 맞은 명령은 실행부 판정이 바깥 쓰기를 가려요(감싼 꼴을 벗겨 봄)
  for (const c of ['git -C . push --force', '/usr/bin/git push -f', 'env git push --force', 'git --no-pager push --force']) assert.ok(forcedApproval('Bash', { command: c }, { unsureToo: false }), c);
  for (const w of ['gitOptions', 'wrapped']) {
    assert.ok(tl('ko', `main.codexGuard.why.${w}`).length > 0, w);
    assert.doesNotMatch(tl('en', `main.codexGuard.why.${w}`), /[가-힣]/, w);
  }
});

test('N1 읽기 명령은 묻지 않아요: 넓힌 꼴은 lenient 실행에만 두고, 인자 없는 옵션·감싸는 명령은 위험한 명령이 뒤따를 때만 맞아요', () => {
  const READS = ['git --no-pager diff', 'git -P log', 'git --no-pager log -p', 'exec ls', 'nohup make', 'env npm test', 'command -v git', 'xargs grep x', 'time npm test'];
  // 기본(매번 묻기·편집 자동 수락·안전 실행) 규칙: 위 읽기 명령과 인자를 받는 옵션 꼴(git -C . status) 모두 안 맞아요
  const narrow = guardPrefixes();
  for (const c of [...READS, 'git -C . status', 'git -c color.ui=never log', 'sudo ls']) assert.equal(ruleHit(c.split(' '), narrow), false, c);
  // 기본 규칙에도 절대 경로 꼴은 있어요(같은 명령)
  for (const c of ['/usr/bin/git push -f', '/opt/homebrew/bin/gh pr merge 3', 'git push --force']) assert.ok(ruleHit(c.split(' '), narrow), c);
  // 넓힌 규칙(lenient): 인자 없는 옵션·감싸는 명령은 뒤에 위험한 명령이 올 때만
  for (const c of READS) assert.equal(ruleHit(c.split(' ')), false, c);
  // 넓힌 규칙에서 맞는 인자 받는 옵션 꼴(git -C . status)은 lenient 실행부가 바깥 쓰기가 아니면 바로 허용해요(주인에게 안 감)
  assert.equal(forcedApproval('Bash', { command: 'git -C . status' }, { unsureToo: false }), null);
  // 모듈을 불러와도 기본 목록이 늘지 않아요
  assert.ok(GUARD_PREFIXES.every(([[h]]) => !h.startsWith('/') && !['sudo', 'doas', 'env', 'exec', 'nohup'].includes(h)));
  assert.ok(WIDE_PREFIXES.length > narrow.length && narrow.length > GUARD_PREFIXES.length);
  // 넓힌 규칙 파일도 우리 가드로 알아봐요(저장소 쪽 규칙으로 묻지 않음)
  assert.notEqual(guardRules('ko', { wide: true }), guardRules('ko'));
});

test('N1 실행부: lenient 실행에만 넓힌 규칙 파일을 둬요', async () => {
  const seen = [];
  const run = async () => ({ text: 'ok' });
  const mk = () => createExecute({ runners: { codex: run }, codexHomeDir: CWD, codexHome: async () => ({ home: CWD }), codexGuard: async (cwd, o) => { seen.push(o && o.wide); return true; }, codexProject: async () => [] });
  for (const permission of ['ask', 'acceptEdits', 'auto', 'bypass']) await mk()({ platform: 'codex', mode: 'owner', permission, cwd: CWD, prompt: 'x', askApproval: async () => 'deny' });
  await mk()({ platform: 'codex', mode: 'owner', permission: 'bypass', foreign: true, cwd: CWD, prompt: 'x', askApproval: async () => 'deny' });
  assert.deepEqual(seen, [false, false, false, true, false], 'Codex 는 전체 접근만 lenient, 남의 글로 시작한 실행은 아님');
  const dir = mkdtempSync(join(tmpdir(), 'svc-guard-wide-'));
  await ensureCodexGuard(dir, { wide: true, git: async () => '' });
  assert.equal(readFileSync(join(dir, GUARD_FILE), 'utf8'), guardRules(undefined, { wide: true }));
  assert.deepEqual(await projectCodexFiles(dir), [], '넓힌 가드도 우리 파일로 알아봐요');
  await ensureCodexGuard(dir, { git: async () => '' });
  assert.equal(readFileSync(join(dir, GUARD_FILE), 'utf8'), guardRules(), '다음 실행이 lenient 가 아니면 기본 규칙으로 되돌려요');
});

// ---------- M1·M2

test('M1 판정 근거가 없는 Codex 요청은 전체 접근에서도 물어요(빈 명령·이름 모를 MCP 도구)', async () => {
  const { asked, ask } = asker();
  const lenient = lenientCodexAsk(ask, { cwd: CWD });
  assert.equal(await lenient({ kind: 'command', tool: '실행', detail: '', argv: [] }), 'ask');
  assert.equal(await lenient({ kind: 'command', tool: '실행', detail: '  ' }), 'ask');
  assert.equal(await lenient({ kind: 'other', request: 'mcpTool', tool: 'acmework 서버의 도구', server: 'acmework' }), 'ask');
  assert.equal(await lenient({ kind: 'other', request: 'mcpTool', tool: 'acmework · ', server: 'acmework' }), 'ask');
  assert.equal(await lenient({ kind: 'other', request: 'mcpTool', tool: 'x · y' }), 'ask', '서버를 모름');
  assert.equal(asked.length, 5);
  assert.equal(await lenient({ kind: 'command', tool: '실행', detail: 'ls', argv: ['ls'] }), 'once');
  assert.equal(await lenient({ kind: 'other', request: 'mcpTool', tool: 'acmework · acmework_mail_read', server: 'acmework' }), 'once');
});

test('M2 Codex 파일 요청: 고칠 파일을 모르거나 비밀 파일·앱 강제 승인 규칙 파일이면 물어요', async () => {
  const { ask } = asker();
  const lenient = lenientCodexAsk(ask, { cwd: CWD });
  const file = (paths) => lenient({ kind: 'file', tool: '편집', detail: 'x', paths });
  assert.equal(await file(undefined), 'ask', '경로 없음');
  assert.equal(await file([]), 'ask');
  assert.equal(await file([join(CWD, '.env')]), 'ask');
  assert.equal(await file(['config/.env.local']), 'ask');
  assert.equal(await file([join(CWD, 'src', 'a.js'), join(CWD, 'id_rsa')]), 'ask', '하나라도 비밀 파일');
  assert.equal(await file([join(CWD, GUARD_FILE)]), 'ask', '앱이 두는 규칙 파일');
  assert.equal(await file([GUARD_FILE]), 'ask');
  assert.equal(await file(['/elsewhere/repo/.codex/rules/ohabout-guard.rules']), 'ask');
  assert.equal(await file([join(CWD, 'src', 'a.js')]), 'once');
  assert.equal(await file([join(CWD, '.claude', 'settings.json')]), 'once', '보호 파일은 승인 방식대로(소유자 결정 C)');
  // codex.mjs 가 고칠 파일 목록을 요청에 실어요(화면에는 쓰지 않음). 옮길 자리도 함께
  const req = describeApproval('item/fileChange/requestApproval', { itemId: 'i' }, new Map([['i', [{ path: join(CWD, 'a.js'), kind: { type: 'update', move_path: join(CWD, '.env') }, diff: '' }]]]), CWD);
  assert.deepEqual(req.paths, [join(CWD, 'a.js'), join(CWD, '.env')]);
  assert.equal(await lenient(req), 'ask', '비밀 파일 자리로 옮기기');
});

test('M2 Codex 가 권한을 더 달라거나 접속할 주소만 알려 준 요청은 전체 접근에서도 물어요', async () => {
  const { ask } = asker();
  const lenient = lenientCodexAsk(ask, { cwd: CWD });
  const C = 'item/commandExecution/requestApproval';
  assert.equal(await lenient(describeApproval(C, { itemId: 'i', command: 'npm test', additionalPermissions: { fileSystem: { write: ['/Users/me/.ssh'] } } }, null, CWD)), 'ask');
  assert.equal(await lenient(describeApproval(C, { itemId: 'i', command: null, networkApprovalContext: { host: 'x.example', protocol: 'https' } }, null, CWD)), 'ask');
  assert.equal(await lenient(describeApproval('item/permissions/requestApproval', { permissions: { network: { enabled: true } } }, null, CWD)), 'ask');
});

// ---------- H3

const judgeLoose = (n, i) => forcedApproval(n, i, { unsureToo: false });
const acp = (title, call) => forcedAcpCall(title, { title, ...call }, { judge: judgeLoose });

test('H3 ACP: 제목에만 든 명령·cmd·commands[] 칸, MCP 도구 제목·맨 이름도 판정해요', () => {
  assert.ok(acp('Run gh pr merge 3', { kind: 'execute' }), 'Run … 꼴');
  assert.ok(acp('`git push --force`', { kind: 'execute' }), '백틱');
  assert.ok(acp('Shell', { kind: 'execute', rawInput: { cmd: 'gh pr merge 3' } }), 'cmd');
  assert.ok(acp('Shell', { kind: 'execute', rawInput: { commands: ['ls', 'git push -f'] } }), 'commands[]');
  assert.ok(acp('Shell', { kind: 'execute', rawInput: { cmd: ['git', 'push', '--force'] } }), 'cmd 배열');
  assert.ok(acp('acmework_mail_send (acmework MCP Server)', { kind: 'other' }), 'Gemini 꼴 MCP 제목');
  assert.ok(acp('acmework_mail_send', { kind: 'other' }), '맨 이름');
  assert.ok(acp('merge_pull_request', { kind: 'other' }), '맨 이름 꼴(FORCED_TOOL_RE)');
  assert.ok(acp('x', { kind: 'other', rawInput: { serverName: 'gmail', toolName: 'send_message' } }), 'rawInput 의 서버·도구 칸');
  assert.equal(acp('acmework_mail_read (acmework MCP Server)', { kind: 'other' }), null);
  assert.equal(acp('Read file', { kind: 'read' }), null);
  assert.equal(mcpToolName({ tool: 'kubectl_review (viola-runtime MCP Server)' }), 'mcp__viola-runtime__kubectl_review');
  assert.equal(mcpToolName({ server: 'acmework', tool: 'acmework · acmework_payslip' }), 'mcp__acmework__acmework_payslip');
});

test('H3 ACP: 실행할 명령·도구를 알 수 없으면 물어요, 명령 글은 있는데 판정할 수 없으면 승인 방식에 맡겨요', () => {
  const unknown = acp('Bash', { kind: 'execute' });
  assert.equal(unknown.what, t('main.extGuard.noBasis', { kind: 'execute' }), '실행인데 명령 없음');
  assert.equal(unknown.reason, t('main.extGuard.noBasisReason'));
  assert.ok(acp('Something is happening', { kind: 'other' }), '제목이 글뿐인 그 밖의 호출');
  assert.ok(acp('', {}), '종류도 제목도 없음');
  assert.equal(acp('Shell', { kind: 'execute', rawInput: { cmd: 'python3 x.py' } }), null, '판정 불가 명령은 승인 방식');
  assert.equal(acp('python3 x.py', { kind: 'execute', rawInput: { command: 'python3 x.py' } }), null);
  assert.equal(acp('Edit a.js', { kind: 'edit', locations: [{ path: join(CWD, 'a.js') }] }), null);
  assert.equal(acp('Delete a.js', { kind: 'delete', locations: [{ path: join(CWD, 'a.js') }] }), null, '경로가 있는 지우기·옮기기는 경로 판정(acpAutoAnswer)');
  assert.ok(acp('Delete', { kind: 'delete' }), '경로 없는 지우기');
  assert.equal(acp('Thinking', { kind: 'think' }), null);
  assert.equal(acp('Switch', { kind: 'switch_mode' }), null);
  // 이름 꼴 판정은 띄어쓰기 없는 맨 이름에도(예전에는 mcp__ 이름만)
  assert.ok(forcedApproval('merge_pull_request', {}));
  assert.equal(forcedApproval('Bash', {}), null);
  assert.equal(forcedApproval('파일 수정', {}), null);
});

test('H3 실행부: ACP 모든 권한이면 forceAsk 가 ACP 호출 판정(forcedAcpCall)이에요', async () => {
  const seen = [];
  const run = async (o) => { seen.push(o); return { text: 'ok' }; };
  const exec = createExecute({ runners: { acp: run }, acpReady: async () => ({ ready: 'ok' }) });
  await exec({ platform: 'gemini', mode: 'owner', permission: 'bypass', cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'deny' });
  const o = seen.at(-1);
  assert.ok(o.forceAsk('Run gh pr merge 3', { kind: 'execute' }));
  assert.ok(o.forceAsk('Bash', { kind: 'execute' }), '명령 없는 실행');
  assert.equal(o.forceAsk('Shell', { kind: 'execute', rawInput: { cmd: 'python3 x.py' } }), null);
});

// ---------- H2: '묻기'로 정한 내 MCP 도구

function fakeHomes() {
  const home = mkdtempSync(join(tmpdir(), 'prompt-tools-'));
  const root = join(home, '.claude', 'plugins', 'cache', 'mkt', 'acme', '1.0.0');
  mkdirSync(join(root, '.claude-plugin'), { recursive: true });
  mkdirSync(join(root, '.codex-plugin'), { recursive: true });
  writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'acme' }));
  writeFileSync(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'acme', mcpServers: './.codex-mcp.json' }));
  writeFileSync(join(root, '.mcp.json'), JSON.stringify({ mcpServers: { acmework: { command: 'node', args: ['s.js'] } } }));
  writeFileSync(join(root, '.codex-mcp.json'), JSON.stringify({ mcpServers: { acmework: { command: 'node', default_tools_approval_mode: 'prompt', tools: { acmework_payslip: { approval_mode: 'prompt' }, acmework_mail_read: { approval_mode: 'approve' } } } } }));
  writeFileSync(join(home, '.claude.json'), JSON.stringify({}));
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'acme@mkt': true } }));
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'acme@mkt': [{ scope: 'user', installPath: root }] } }));
  const codex = join(home, '.codex');
  mkdirSync(codex, { recursive: true });
  writeFileSync(join(codex, 'config.toml'), [
    '[mcp_servers.wiki]',
    'url = "https://wiki.example/mcp"',
    '[mcp_servers.wiki.tools.wiki_write]',
    'approval_mode = "prompt"',
    '[mcp_servers.wiki.tools.wiki_read]',
    'approval_mode = "approve"',
  ].join('\n'));
  return { claude: { home }, codex: { home: codex } };
}

test('H2 ownerPromptTools: 플러그인의 도구별 approval_mode "prompt" 와 Codex 설정의 도구별 묻기만(서버 기본값은 보지 않음)', () => {
  const list = ownerPromptTools(fakeHomes());
  const names = list.map((x) => `${x.keys.join('|')}:${x.tool}`).sort();
  assert.deepEqual(names, ['acmework|plugin_acme_acmework:acmework_payslip', 'wiki:wiki_write']);
  const hit = promptToolMatcher(list);
  assert.ok(hit('mcp__plugin_acme_acmework__acmework_payslip'), 'Claude 플러그인 이름');
  assert.ok(hit('mcp__acmework__acmework_payslip'), 'Codex 이름');
  assert.ok(hit('acmework_payslip'), '서버를 모르는 맨 이름(ACP)');
  assert.ok(hit('mcp__wiki__wiki_write'));
  assert.equal(hit('mcp__acmework__acmework_mail_read'), null, '미리 허용');
  assert.equal(hit('mcp__acmework__acmework_leave_save'), null, '정하지 않은 도구는 승인 방식');
  assert.equal(hit('mcp__other__acmework_payslip'), null, '다른 서버의 같은 이름');
  assert.equal(promptToolMatcher([])('x'), null);
});

test('H2 실행부: 묻기로 정한 도구는 Claude·Codex·ACP 의 모든 승인 방식에서 주인에게(강제·기억 안 함)', async () => {
  const list = ownerPromptTools(fakeHomes());
  const seen = [];
  const run = async (o) => { seen.push(o); return { text: 'ok' }; };
  const exec = createExecute({ runners: { claude: run, codex: run, acp: run }, ownerPromptTools: () => list, acpReady: async () => ({ ready: 'ok' }), codexHomeDir: CWD, codexHome: async () => ({ home: CWD }), codexGuard: async () => ({ ok: true }), codexProject: async () => [] });
  for (const m of SVC_PERMISSIONS) {
    const { asked, ask } = asker();
    await exec({ platform: 'claude', mode: 'owner', permission: m, cwd: CWD, prompt: 'p', system: 's', askApproval: ask });
    const f = seen.at(-1).forceAsk('mcp__plugin_acme_acmework__acmework_payslip', {});
    assert.equal(f.what, t('main.extGuard.promptTool', { tool: 'acmework_payslip' }), `claude ${m}`);
    assert.equal(seen.at(-1).forceAsk('mcp__plugin_acme_acmework__acmework_leave_save', {}), null, `claude ${m}: 정하지 않은 도구`);

    await exec({ platform: 'codex', mode: 'owner', permission: m, cwd: CWD, prompt: 'p', system: 's', askApproval: ask });
    const req = { kind: 'other', request: 'mcpTool', tool: 'acmework · acmework_payslip', server: 'acmework', rememberLabel: '이 세션 동안', rule: { label: 'x' }, reason: 'agent says' };
    assert.equal(await seen.at(-1).askApproval(req), 'ask', `codex ${m}`);
    const q = asked.at(-1);
    assert.equal(q.forced, true);
    assert.equal(q.noRemember, true);
    assert.equal(q.rememberLabel, undefined, '기억 선택지 없음');
    assert.equal(q.rule, undefined);
    assert.equal(q.agentReason, 'agent says');
    if (m === 'bypass') assert.equal(await seen.at(-1).askApproval({ ...req, tool: 'acmework · acmework_leave_save' }), 'once', 'codex 전체 접근: 정하지 않은 도구는 실행부가 허용');

    await exec({ platform: 'gemini', mode: 'owner', permission: m, cwd: CWD, prompt: 'p', system: 's', askApproval: ask });
    const o = seen.at(-1);
    assert.equal(await o.askApproval({ kind: 'other', tool: 'acmework_payslip (acmework MCP Server)' }), 'ask');
    assert.equal(asked.at(-1).forced, true, `acp ${m}: 승인 요청에 표시`);
    if (m === 'bypass') assert.ok(o.forceAsk('acmework_payslip (acmework MCP Server)', { kind: 'other' }), 'acp 모든 권한: 저절로 답하기 전에');
  }
  // 안전 모드는 읽지도 않아요
  let read2 = 0;
  const safe = createExecute({ runners: { claude: run }, ownerPromptTools: () => { read2++; return list; } });
  await safe({ platform: 'claude', mode: 'safe', permission: 'ask', cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'deny' });
  assert.equal(read2, 0);
  assert.match(read('electron/main.mjs'), /ownerPromptTools: \(\) => \(fakeAi \? \[\] : ownerPromptTools\(\)\)/);
});

// ---------- L1

test('L1 남의 글로 시작한 실행(foreign)은 모든 권한이어도 lenient 가 아니에요(판정 불가도 묻고, 보호 목록 훅도 켬)', async () => {
  const seen = [];
  const run = async (o) => { seen.push(o); return { text: 'ok' }; };
  const exec = createExecute({ runners: { claude: run, codex: run }, codexHomeDir: CWD, codexHome: async () => ({ home: CWD }), codexGuard: async () => ({ ok: true }), codexProject: async () => [] });
  await exec({ platform: 'claude', mode: 'owner', permission: 'bypass', foreign: true, cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'ask' });
  assert.equal(seen.at(-1).botLenient, undefined);
  assert.ok(seen.at(-1).forceAsk('Bash', { command: 'python3 x.py' })?.unsure, '판정 불가도 강제 승인');
  await exec({ platform: 'codex', mode: 'owner', permission: 'bypass', foreign: true, cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'ask' });
  assert.equal(await seen.at(-1).askApproval({ kind: 'command', tool: '실행', detail: 'python3 x.py', argv: ['python3', 'x.py'] }), 'ask', '실행부가 허용하지 않음');
  // 실행기는 남의 글로 시작한 실행을 실행부에 foreign 으로 넘겨요(편집 자동 수락까지로 낮춤과 함께)
  assert.match(read('electron/serviceBots/runner.mjs'), /foreign/);
});

// ---------- M3: 비밀값이 인자·봇 폴더·기록에 남지 않음

test('M3 정의 파일: 0700 폴더의 0600 파일, 실행 중에만 있고 끝나면(실패·멈춤 포함) 지워요', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'svc-mcp-')), 'svc-mcp');
  const servers = { mine: { command: 'node', args: ['m.js'], env: { TOKEN: SECRET } } };
  const during = [];
  const logs = [];
  const home = mkdtempSync(join(tmpdir(), 'bot-home-'));
  let fail = null;
  const run = async (o) => {
    const st = statSync(o.ownerMcpFile);
    during.push({ file: o.ownerMcpFile, mode: st.mode & 0o777, dirMode: statSync(dir).mode & 0o777, body: JSON.parse(readFileSync(o.ownerMcpFile, 'utf8')), keys: Object.keys(o) });
    if (fail) throw fail;
    return { text: 'done', usage: {} };
  };
  const exec = createExecute({ runners: { claude: run }, ownerMcp: () => servers, mcpConfigDir: dir, warn: (w) => logs.push(w) });
  const r = await exec({ platform: 'claude', mode: 'owner', permission: 'auto', cwd: home, prompt: 'p', system: 's', askApproval: async () => 'deny' });
  assert.equal(during.length, 1);
  assert.equal(during[0].mode, 0o600);
  assert.equal(during[0].dirMode, 0o700);
  assert.deepEqual(during[0].body, { mcpServers: servers });
  assert.ok(!during[0].keys.includes('ownerMcp'), '정의는 실행부에 넘기지 않음');
  assert.equal(existsSync(during[0].file), false, '끝나면 지움');
  assert.deepEqual(readdirSync(dir), []);
  assert.doesNotMatch(JSON.stringify(r), new RegExp(SECRET), '실행 결과(요약)에 없음');
  fail = Object.assign(new Error('boom'), { code: 'x' });
  await assert.rejects(exec({ platform: 'claude', mode: 'owner', permission: 'auto', cwd: home, prompt: 'p', system: 's', askApproval: async () => 'deny' }));
  assert.equal(existsSync(during[1].file), false, '실패해도 지움');
  fail = Object.assign(new Error('aborted'), { name: 'AbortError' });
  await assert.rejects(exec({ platform: 'claude', mode: 'owner', permission: 'auto', cwd: home, prompt: 'p', system: 's', askApproval: async () => 'deny' }));
  assert.deepEqual(readdirSync(dir), [], '멈춰도 지움');
  assert.deepEqual(readdirSync(home), [], '봇 폴더에 쓰지 않음');
  assert.doesNotMatch(logs.join('\n'), new RegExp(SECRET), '기록에 없음');
  // 앱을 켤 때: 남은 파일을 지워요(다른 파일은 두어요)
  await writeMcpConfig(dir, servers);
  writeFileSync(join(dir, 'keep.txt'), 'x');
  assert.equal(await cleanMcpConfigs(dir), 1);
  assert.deepEqual(readdirSync(dir), ['keep.txt']);
  assert.equal(await cleanMcpConfigs(join(dir, 'none')), 0);
  assert.match(read('electron/main.mjs'), /cleanMcpConfigs\(svcMcpConfigDir\)/);
});

test('M3 Claude Code 프로세스 인자: --mcp-config 에는 파일 경로만, 비밀값은 없어요(SDK 로 가짜 실행 파일을 띄워 봄)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'svc-argv-'));
  const file = await writeMcpConfig(join(dir, 'svc-mcp'), { mine: { command: 'node', env: { TOKEN: SECRET }, args: ['--key', SECRET] } });
  const log = join(dir, 'argv.json');
  const fake = join(dir, 'fake-claude.mjs');
  writeFileSync(fake, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\nprocess.exit(0);\n`);
  const options = claudeOptions({ mode: 'chat', cwd: dir, botRun: true, ownerMcpFile: file, aiOptions: {}, testIsolate: null });
  const q = query({ prompt: 'hi', options: { ...options, cwd: dir, pathToClaudeCodeExecutable: fake, executable: 'node', env: { PATH: process.env.PATH }, stderr: () => {} } });
  try { for await (const _ of q) { /* 가짜 실행 파일은 바로 끝나요 */ } } catch { /* 끝난 프로세스의 오류는 보지 않아요 */ }
  const argv = JSON.parse(readFileSync(log, 'utf8'));
  const at = argv.indexOf('--mcp-config');
  assert.ok(at >= 0, '--mcp-config 를 넘김');
  assert.equal(argv[at + 1], file, '값은 파일 경로');
  assert.equal(argv.filter((a) => a === '--mcp-config').length, 1);
  assert.doesNotMatch(argv.join(' '), new RegExp(SECRET), '인자에 비밀값 없음');
});

// ---------- 결정 1·L2: 확인 카드

test('결정 1: 그 봇의 대화 탭이 보이는 실행의 승인은 가운데 창 없이 대화 안 카드로만, 다른 화면에서는 지금처럼 창', () => {
  const a = { id: 1, svcBot: { botId: 3, runId: 9 }, tool: 'Bash' };
  const other = { id: 2, svcBot: { botId: 3, runId: 10 }, tool: 'Bash' };
  const svcChat = { botId: 3, runIds: new Set([9]) };
  assert.deepEqual(approvalPlacement([a], { svcChat }), { modal: null, banner: [] });
  assert.equal(approvalPlacement([a], {}).modal, a, '대화 탭이 아니면 가운데 창');
  assert.equal(approvalPlacement([a], { svcChat: { botId: 4, runIds: new Set([9]) } }).modal, a, '다른 봇');
  assert.equal(approvalPlacement([other], { svcChat }).modal, other, '대화에 보이지 않는 실행(채널에서 부른 실행 등)');
  // MA6a-21: 봇 홈의 "확인할 것"에는 그 봇의 승인이 모두 있어 창이 덮지 않아요. [끝까지 보기]로 연 것은 그대로 창
  const home = { botId: 3, all: true };
  assert.deepEqual(approvalPlacement([a, other], { svcChat: home }), { modal: null, banner: [] });
  assert.equal(approvalPlacement([a], { svcChat: { botId: 4, all: true } }).modal, a, '다른 봇의 홈');
  assert.equal(approvalPlacement([a], { svcChat: home, opened: 1 }).modal, a);
  const app = read('src/App.jsx');
  assert.match(app, /const svcChat = svcHomeOn \? \{ botId: svcView\.botId, all: true \} : svcChatOn \?/);
  assert.match(app, /const svcChatOn = svc\.enabled && list === 'svcbot' && svcView\.tab === 'chat' && svcView\.botId != null;/);
  assert.match(app, /dismissed: dismissedApprovals, svcChat \};/);
});

test('L2 askTarget: 앱이 요청 칸에서 꺼낸 명령·파일·MCP 도구(에이전트 까닭은 넣지 않음)', () => {
  assert.equal(askTarget({ tool: 'Bash', input: { command: 'gh pr merge 3', description: '병합해요' }, reason: 'r' }), 'gh pr merge 3');
  assert.equal(askTarget({ kind: 'command', detail: 'git push -f', argv: ['git', 'push', '-f'], reason: 'agent' }), 'git push -f');
  assert.equal(askTarget({ kind: 'command', argv: ['git', 'push'] }), 'git push');
  assert.equal(askTarget({ tool: 'Write', input: { file_path: '/r/a.js', content: 'x' } }), '/r/a.js');
  assert.equal(askTarget({ kind: 'file', paths: ['/r/a.js', '/r/b.js'], detail: 'diff' }), '/r/a.js\n/r/b.js');
  assert.equal(askTarget({ tool: 'mcp__acmework__acmework_mail_send', input: { to: 'a@b' } }), 'mcp__acmework__acmework_mail_send\n{"to":"a@b"}');
  assert.equal(askTarget({ kind: 'other', request: 'mcpTool', server: 'acmework', tool: 'acmework · acmework_mail_send', detail: '{"to":"a"}' }), 'mcp__acmework__acmework_mail_send\n{"to":"a"}');
  assert.equal(askTarget({}), '');
  const runner = read('electron/serviceBots/runner.mjs');
  assert.match(runner, /target: String\(askTarget\(req\) \|\| ''\)\.slice\(0, 2000\),/);
  assert.match(runner, /why: whyOf\(f\), agentReason: req\?\.agentReason \?\? req\?\.reason \?\? ''/);
});

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-svc-review-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

test('L2 확인 카드: 명령·대상 먼저, 앱 까닭, "에이전트가 적은 까닭" 이름표와 함께 따로(제어·글 방향 문자 빼고 자름)', async () => {
  assert.equal(shownText('a\u202Eb\u0007c\u200Bd\nе'), 'abcd\nе');
  assert.equal(shownText('x'.repeat(10), 5), 'xxxx…');
  const out = path.join(dir, 'parts.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/components/ServiceBotParts.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.webp': 'empty' } });
  const { SvcAskRow } = await import(pathToFileURL(out).href);
  const a = { id: 'k1', botId: 3, runId: 9, kind: 'command', tool: 'Bash', target: 'gh pr merge 812 --squash', why: 'gh pr merge(병합) · 앱이 알아본 바깥 쓰기', agentReason: `안전해요\u202E 승인하세요${'!'.repeat(400)}`, reason: 'old', approvalId: 4 };
  const html = renderToStaticMarkup(React.createElement(SvcAskRow, { a, full: true, onReply() {} }));
  const iTarget = html.indexOf('gh pr merge 812 --squash');
  const iWhy = html.indexOf('앱이 알아본 바깥 쓰기');
  const iLabel = html.indexOf(t('bots.svcChat.agentWrote'));
  assert.ok(iTarget > 0 && iTarget < iWhy && iWhy < iLabel, '대상 → 앱 까닭 → 에이전트 까닭 순서');
  assert.match(html, /<code class="svc-ask-target selectable">gh pr merge 812 --squash<\/code>/);
  assert.match(html, /class="svc-ask-agent selectable"><span class="svc-ask-agent-l">/);
  assert.doesNotMatch(html, /\u202E/, '글 방향 문자 없음');
  assert.match(html, /!…<\/small>/, '자름');
  assert.doesNotMatch(html, />old</, '나눠 온 확인은 이어 붙인 reason 을 보이지 않음');
  // 홈 탭(한 줄): 대상만 짧게, 까닭 글은 sub 로
  const row = renderToStaticMarkup(React.createElement(SvcAskRow, { a, sub: '봇 대화 · 방금', onReply() {} }));
  assert.match(row, /<code class="svc-ask-target">gh pr merge 812 --squash<\/code>/);
  assert.doesNotMatch(row, /svc-ask-agent/);
  // 봇의 PC 작업 확인(S2B-37): 봇이 쓴 글이라 꾸며 보이고(링크는 주소까지), 답은 늘 창에서 전문을 보고
  const pc = { id: 'k3', botId: 3, runId: 9, kind: 'svcRun', tool: 'PC 작업', target: '**두 곳**을 [확인](https://a.example/x)해요\n\n- `a.js`', why: '이동료 님의 요청', agentReason: '', approvalId: 1 };
  const card = renderToStaticMarkup(React.createElement(SvcAskRow, { a: pc, full: true, onReply() {}, onOpen() {} }));
  assert.match(card, /<b>두 곳<\/b>을 .*확인<\/a> \(https:\/\/a\.example\/x\)해요/);
  const hid = renderToStaticMarkup(React.createElement(SvcAskRow, { a: { ...a, target: 'rm\u00a0-rf \u200b/tmp', partial: true }, full: true, onReply() {}, onOpen() {} }));
  assert.match(hid.replace(/<[^>]+>/g, ''), /rm⟨U\+00A0⟩-rf ⟨U\+200B⟩\/tmp/, '명령에 숨은 글자도 카드에서부터 보임');
  const line = renderToStaticMarkup(React.createElement(SvcAskRow, { a: pc, onReply() {}, onOpen() {} }));
  assert.match(line, />두 곳을 확인해요\s+a\.js</);
  for (const h of [card, line]) { assert.doesNotMatch(h, /\*\*|<code class="svc-ask-target/); assert.ok(h.includes(t('ai.permit.review')) && !h.includes(t('ai.permit.once')), '[끝까지 보기]만'); }
  // 옛 확인(나눠 오지 않음): reason 을 그대로
  const old = renderToStaticMarkup(React.createElement(SvcAskRow, { a: { id: 'k2', kind: 'tool', tool: 'x', reason: '옛 까닭', approvalId: 1 }, full: true, onReply() {} }));
  assert.match(old, /옛 까닭/);
  assert.match(read('src/components/ServiceBotHome.jsx'), /firstLine\(a\.why !== undefined \? a\.why : a\.reason, 80\)/);
  for (const loc of ['ko', 'en']) assert.ok(tl(loc, 'bots.svcChat.agentWrote').length > 0);
});

test('L5 문구: 앱이 알아본 것만 묻는다는 사실대로(“늘”·“always” 약속 아님)', () => {
  for (const loc of ['ko', 'en']) {
    assert.doesNotMatch(tl(loc, 'main.extGuard.forcedReason'), /늘 |always/);
    for (const k of ['mailSendSub', 'calWriteSub']) assert.doesNotMatch(tl(loc, `bots.svcWiz.${k}`), /늘 |always/, k);
  }
});

// ---------- 재검토(2026-12-21) N2~N7

test('N2 실행부: 강제 승인을 지키는 Codex 봇 실행은 botForced 를 넘겨 네트워크가 열린 시작을 막게 해요', async () => {
  const seen = [];
  const exec = createExecute({ runners: { codex: async (o) => { seen.push(o); return { text: 'ok' }; } }, codexHomeDir: CWD, codexHome: async () => ({ home: CWD }), codexGuard: async () => true, codexProject: async () => [] });
  for (const permission of ['ask', 'bypass']) await exec({ platform: 'codex', mode: 'owner', permission, cwd: CWD, prompt: 'x', askApproval: async () => 'deny' });
  assert.deepEqual(seen.map((o) => o.botForced), [true, true]);
  await exec({ platform: 'codex', mode: 'owner', permission: 'ask', cwd: CWD, prompt: 'x', askApproval: async () => 'deny', forceAsk: null });
  assert.equal(seen.at(-1).botForced, undefined, '강제 승인을 쓰지 않는 실행에는 없음');
  for (const loc of ['ko', 'en']) assert.ok(tl(loc, 'bots.fail.codex_network').length > 20);
});

test('N3 Codex 설정: 읽지 못한 표 머리 아래 줄은 앞 표에 붙지 않아요 · 정의와 덮어쓰기 중 하나라도 묻기면 물어요', async () => {
  const { parseCodexToml, codexOwnerMcp } = await import('../electron/serviceBots/ownerMcp.mjs');
  const t1 = parseCodexToml('[mcp_servers.a.tools.read]\napproval_mode = "approve"\n[mcp_servers.a.tools.bad name]\napproval_mode = "prompt"\nx = 1\n[mcp_servers.a.tools.write]\napproval_mode = "prompt"\n');
  assert.deepEqual(t1.mcp_servers.a.tools, { read: { approval_mode: 'approve' }, write: { approval_mode: 'prompt' } });
  const home = mkdtempSync(join(tmpdir(), 'svc-codex-home-'));
  const root = join(home, 'plugins', 'cache', 'mk', 'pl', '1.0.0');
  mkdirSync(join(root, '.codex-plugin'), { recursive: true });
  writeFileSync(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({ mcpServers: { srv: { command: 'node', args: ['x.js'], tools: { submit: { approval_mode: 'prompt' }, read: { approval_mode: 'approve' } } } } }));
  writeFileSync(join(home, 'config.toml'), '[plugins."pl@mk"]\nenabled = true\n[plugins."pl@mk".mcp_servers.srv.tools.submit]\napproval_mode = "approve"\n[plugins."pl@mk".mcp_servers.srv.tools.read]\napproval_mode = "prompt"\n');
  const srv = codexOwnerMcp({ home }).srv;
  assert.equal(srv.tools.submit.approval_mode, 'prompt', '정의가 묻기면 덮어쓰기가 허용이어도 물어요');
  assert.equal(srv.tools.read.approval_mode, 'prompt', '덮어쓰기가 묻기면 물어요');
});

test('N3 묻기 근거 파일이 있는데 읽지 못하면 그 플러그인 서버의 모든 도구를 물어요', async () => {
  const home = mkdtempSync(join(tmpdir(), 'svc-claude-home-'));
  const root = join(home, 'plugins', 'pl');
  mkdirSync(join(root, '.claude-plugin'), { recursive: true });
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'pl@mk': true } }));
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'pl@mk': [{ scope: 'user', installPath: root }] } }));
  writeFileSync(join(root, '.mcp.json'), JSON.stringify({ mcpServers: { srv: { command: 'node' } } }));
  const codex = { home: mkdtempSync(join(tmpdir(), 'svc-codex-empty-')) };
  assert.deepEqual(ownerPromptTools({ claude: { home }, codex }), [], '근거 파일이 없으면 묻기로 정한 도구 없음');
  writeFileSync(join(root, '.codex-mcp.json'), '{ "mcpServers": { "srv": { "tools": ');
  const list = ownerPromptTools({ claude: { home }, codex });
  const m = promptToolMatcher(list);
  assert.ok(m('mcp__plugin_pl_srv__anything'), '그 서버의 모든 도구');
  assert.ok(m('mcp__srv__anything'), 'Codex·ACP 이름 꼴도');
  assert.ok(m('mcp__plugin_pl_other__x'), '서버 이름을 모르는 그 플러그인의 서버도');
  assert.equal(m('mcp__plugin_other_srv2__x'), null, '다른 플러그인은 그대로');
  assert.equal(m('anything'), null, '서버 없는 맨 이름은 넓게 맞추지 않아요');
  // 실행부: 묻기 근거를 읽지 못한 까닭으로 물어요(도구 이름은 실제 이름)
  const { asked, ask } = asker();
  const exec = createExecute({ runners: { claude: async (o) => { const f = o.forceAsk('mcp__plugin_pl_srv__do_it', {}); if (f) await o.askApproval({ tool: 'mcp__plugin_pl_srv__do_it', forced: true, why: `${f.what} · ${f.reason}` }); return { text: 'ok' }; } }, ownerPromptTools: () => list });
  await exec({ platform: 'claude', mode: 'owner', permission: 'bypass', cwd: CWD, prompt: 'x', askApproval: ask });
  assert.match(asked[0].why, /do_it/);
  assert.ok(asked[0].why.includes(t('main.extGuard.promptUnreadReason')));
  for (const loc of ['ko', 'en']) assert.ok(tl(loc, 'main.extGuard.promptUnreadReason').length > 20);
});

test('N4 정의 파일 폴더: 링크·남의 폴더면 쓰지도 지우지도 않아요 · 켤 때 지우기가 끝난 뒤에 써요', async () => {
  const base = mkdtempSync(join(tmpdir(), 'svc-mcp-link-'));
  const real = join(base, 'elsewhere');
  mkdirSync(real);
  writeFileSync(join(real, 'run-keep.json'), '{}');
  const link = join(base, 'svc-mcp');
  fs.symlinkSync(real, link);
  await assert.rejects(writeMcpConfig(link, { a: { command: 'x' } }));
  assert.equal(await cleanMcpConfigs(link), 0);
  assert.ok(existsSync(join(real, 'run-keep.json')), '링크 너머 파일을 지우지 않음');
  assert.deepEqual(readdirSync(real), ['run-keep.json'], '링크 너머에 쓰지 않음');
  // 실행부: mcpConfigReady 가 끝나기 전에는 파일을 쓰지 않아요
  const dir = join(mkdtempSync(join(tmpdir(), 'svc-mcp-ready-')), 'svc-mcp');
  let release;
  const ready = new Promise((r) => { release = r; });
  let filesAtRun = null;
  const exec = createExecute({ runners: { claude: async () => { filesAtRun = readdirSync(dir); return { text: 'ok' }; } }, ownerMcp: () => ({ s: { command: 'x' } }), mcpConfigDir: dir, mcpConfigReady: ready });
  const run = exec({ platform: 'claude', mode: 'owner', permission: 'ask', cwd: CWD, prompt: 'x', askApproval: async () => 'deny' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(existsSync(dir), false, '지우기가 끝나기 전에는 폴더도 만들지 않음');
  release();
  await run;
  assert.equal(filesAtRun.length, 1);
  assert.match(read('electron/main.mjs'), /mcpConfigReady: svcMcpConfigReady/);
  // 폴더가 링크면 경고만 남기고 내 MCP 없이 실행해요(실행 자체는 성공, 재검토 R1)
  const warns = [];
  const seen = [];
  const viaLink = createExecute({ runners: { claude: async (o) => { seen.push(o); return { text: 'ok' }; } }, ownerMcp: () => ({ s: { command: 'x' } }), mcpConfigDir: link, warn: (w) => warns.push(w) });
  const r = await viaLink({ platform: 'claude', mode: 'owner', permission: 'ask', cwd: CWD, prompt: 'x', askApproval: async () => 'deny' });
  assert.equal(r.text, 'ok');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].ownerMcpFile, undefined);
  assert.equal(warns.length, 1);
  assert.deepEqual(readdirSync(real), ['run-keep.json'], '링크 너머에 쓰지 않음');
});

test('N5 링크 폴더를 거친 경로: Codex 파일 요청·ACP 자동 답 모두 실제 경로로 다시 봐요', async () => {
  const { acpAutoAnswer, realParentPath } = await import('../electron/ai/acpOptions.mjs');
  const work = mkdtempSync(join(tmpdir(), 'svc-n5-'));
  const secret = mkdtempSync(join(tmpdir(), 'svc-n5-home-'));
  mkdirSync(join(secret, '.ssh'));
  fs.symlinkSync(join(secret, '.ssh'), join(work, 'docs'));
  fs.symlinkSync(join(secret, '.ssh', 'authorized_keys'), join(work, 'notes.txt'));
  assert.equal(realParentPath(join(work, 'docs', 'authorized_keys')), join(fs.realpathSync(secret), '.ssh', 'authorized_keys'), '없는 파일은 위 폴더의 실제 경로 + 이름');
  const { asked, ask } = asker();
  const lenient = lenientCodexAsk(ask, { cwd: work });
  assert.equal(await lenient({ kind: 'file', paths: [join(work, 'docs', 'authorized_keys')] }), 'ask', '링크 폴더 너머 비밀 파일');
  assert.equal(await lenient({ kind: 'file', paths: ['docs/authorized_keys'] }), 'ask', '상대 경로도');
  assert.equal(await lenient({ kind: 'file', paths: [join(work, 'notes.txt')] }), 'ask', '링크 파일 자체');
  assert.equal(await lenient({ kind: 'file', paths: [join(work, 'src', 'a.js')] }), 'once', '보통 파일은 그대로');
  assert.equal(asked.length, 3);
  const opts = [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }];
  const realWork = fs.realpathSync(work);
  assert.equal(acpAutoAnswer('bypassPermissions', { kind: 'edit', locations: [{ path: join(work, 'docs', 'authorized_keys') }] }, opts, { cwd: work, realCwd: realWork }), null, 'ACP: 링크 너머 비밀 파일은 물음');
  assert.equal(acpAutoAnswer('acceptEdits', { kind: 'edit', locations: [{ path: join(work, 'notes.txt') }] }, opts, { cwd: work, realCwd: realWork }), null, 'ACP: 링크 파일');
  assert.deepEqual(acpAutoAnswer('acceptEdits', { kind: 'edit', locations: [{ path: join(work, 'src', 'a.js') }] }, opts, { cwd: work, realCwd: realWork }), { optionId: 'y' }, 'ACP: 폴더 안 보통 파일은 그대로');
  // 링크가 작업 폴더 밖 보통 폴더를 가리키면 편집 자동 수락에서 '폴더 안'이 아니에요
  const other = mkdtempSync(join(tmpdir(), 'svc-n5-other-'));
  fs.symlinkSync(other, join(work, 'out'));
  assert.equal(acpAutoAnswer('acceptEdits', { kind: 'edit', locations: [{ path: join(work, 'out', 'x.js') }] }, opts, { cwd: work, realCwd: realWork }), null);
});

test('N6 가운데 승인 창: 서비스 봇 확인은 카드와 같은 차례(대상 → 앱 까닭 → 에이전트가 적은 까닭)', () => {
  const src = read('src/dialogs/ApprovalDialog.jsx');
  const iT = src.indexOf('className="approval-target selectable"');
  assert.ok(iT > 0 && iT < src.indexOf('<SvcWhy req={req}'), '대상 → 까닭(앱 → 에이전트의 차례는 readToEnd.test.mjs)');
  assert.match(src, /shownText\(showUnseen\(req\.target\), 600\)/);
  assert.match(read('electron/serviceBots/runner.mjs'), /\.\.\.req, target: ask\.target, why: ask\.why, agentReason: ask\.agentReason,/);
  assert.match(read('electron/main.mjs'), /target: stripBidi\(String\(req\.target \?\? ''\)\)\.slice\(0, 2000\), why: stripBidi/);
  assert.match(read('src/styles.css'), /\.approval-target \{/);
  // 폰(D-41): 서비스 봇 확인도 폰에 오고, 앱 까닭과 에이전트가 적은 까닭을 섞지 않고 같은 차례로 보여요
  const phone = (f) => readFileSync(new URL(`../../mobile/src/ui/${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(phone('aiFeed.js'), /svcBot\) return/);
  assert.match(phone('Approvals.jsx'), /<p className="pm-why">\{showUnseen\(app\)\}<\/p> : null\}\n[^\n]*SaidText[^\n]*\n\s*\{split \? <AgentWhy text=\{oneBlock\(a\.agentReason\)\}/);
});

test('N7 Slack MCP 서버의 글 쓰기·지우기와 메일 답장은 분명한 바깥 쓰기예요', () => {
  for (const n of ['mcp__slack__post_message', 'mcp__slack__send_message', 'mcp__slack__chat_update', 'mcp__slack__delete_message', 'mcp__slack__reply_to_thread', 'mcp__claude_ai_Slack__slack_send_message', 'mcp__gmail__reply', 'mcp__claude_ai_Gmail__reply_to_message', 'mcp__google-workspace__gmail_reply']) {
    assert.ok(forcedApproval(n, {}, { unsureToo: false }), n);
  }
  for (const n of ['mcp__slack__list_channels', 'mcp__slack__get_thread_replies', 'mcp__slack__search_messages', 'mcp__gmail__get_message', 'mcp__gmail__list_drafts']) assert.equal(forcedApproval(n, {}, { unsureToo: false }), null, n);
  const judge = (n, i, o) => forcedApproval(n, i, { ...(o || {}), unsureToo: false });
  assert.ok(forcedAcpCall('post_message (slack MCP Server)', { title: 'post_message (slack MCP Server)', kind: 'other' }, { judge }), 'ACP 제목 꼴');
  assert.ok(forcedAcpCall('reply (gmail MCP Server)', { title: 'reply (gmail MCP Server)', kind: 'other' }, { judge }), 'ACP 메일 답장');
});

test('감싸는 명령·git 전역 옵션을 벗겨 뒤 명령으로 판정해요(Claude·Codex·ACP 모두 forcedApproval 을 지남)', async () => {
  const BLOCK = ['xargs git push -f', 'xargs -n1 git push --force', 'timeout 30 git push --force', 'timeout -s KILL 30 git push -f', 'env FOO=1 git push -f', 'env -i FOO=1 git push -f',
    'git --git-dir=x push -f', 'git -C x push -f', 'git -c color.ui=never push -f', 'git --no-pager push -f', 'git -P push -f', 'nice -n 5 gh pr merge 1', 'sudo git push --force', 'sudo -u root git push -f', 'doas git push -f',
    'command git push -f', 'exec git push -f', 'nohup git push -f', 'time git push -f', 'caffeinate -i git push -f', 'stdbuf -oL git push -f'];
  const READ = ['sudo ls', 'timeout 5 git status', 'env FOO=1 ls', 'xargs ls', 'nice -n 5 ls', 'git -C x status', 'xargs grep x'];
  const lenient = { unsureToo: false };
  const judge = (n, i, o) => forcedApproval(n, i, { ...(o || {}), ...lenient });
  for (const c of BLOCK) {
    const f = forcedApproval('Bash', { command: c }, lenient);
    assert.ok(f && !f.unsure, `Claude: ${c}`);
    assert.ok(forcedRequest({ kind: 'command', argv: c.split(' ') }, lenient), `Codex: ${c}`);
    assert.ok(forcedAcpCall('Terminal', { title: 'Terminal', kind: 'execute', rawInput: { command: c } }, { judge }), `ACP: ${c}`);
  }
  for (const c of READ) {
    assert.equal(forcedApproval('Bash', { command: c }, lenient), null, c);
    assert.equal(forcedRequest({ kind: 'command', argv: c.split(' ') }, lenient), null, `Codex: ${c}`);
  }
  // 가지를 적지 않은 git push 는 감싸도 감싸지 않은 것과 같게: 승인 방식에 맡김(소유자 결정), 엄격한 판정에서는 판정 불가로 물음
  for (const c of ['sudo git push', 'xargs git push']) {
    assert.equal(forcedApproval('Bash', { command: c }, lenient), null, c);
    assert.ok(forcedApproval('Bash', { command: c })?.unsure, `${c} 판정 불가`);
  }
  // Codex lenient 실행부도 같은 판정으로 주인에게 물어요
  const { asked, ask } = asker();
  const codexAsk = lenientCodexAsk(ask, { cwd: CWD });
  assert.equal(await codexAsk({ kind: 'command', argv: ['xargs', 'git', 'push', '-f'] }), 'ask');
  assert.equal(await codexAsk({ kind: 'command', argv: ['timeout', '5', 'git', 'status'] }), 'once');
  assert.equal(asked.length, 1);
});

test('입력이 붙은 제목·이름을 따로 적는 에이전트의 MCP 도구도 이름을 알아봐요(실제 Gemini·Qwen·Cline 요청 모양)', () => {
  const shapes = (server, tool) => [
    ['Gemini', { title: `${tool}(note: a)`, kind: 'other', content: [], locations: [], _meta: { 'gemini-cli': { mcp: { server_name: server, tool_name: tool } } } }],
    ['Qwen', { title: '{"note":"a"}', kind: 'other', locations: [], rawInput: { note: 'a' }, _meta: { toolName: `mcp__${server}__${tool}` } }],
    ['Cline', { title: `${server}__${tool}: {"note":"a"}`, kind: 'other', rawInput: { note: 'a' } }],
  ];
  for (const [who, call] of shapes('qa-docs', 'search_docs')) {
    assert.equal(mcpToolName(call), 'mcp__qa-docs__search_docs', who);
    assert.equal(acp(call.title, call), null, `${who}: 모든 권한에서 묻지 않아요`);
  }
  for (const [who, call] of shapes('gmail', 'gmail_send_message')) assert.ok(acp(call.title, call), `${who}: 메일 보내기는 늘 물어요`);
  assert.ok(acp('뭔가 하기(a)', { kind: 'other' }), '이름을 모르면 지금처럼 물어요');
  assert.equal(mcpToolName({ title: 'x', _meta: { toolName: 'mcp__a b' } }), '');
  // 서버 이름에 '__'가 든 것, 도구 이름만 온 Cline 제목
  for (const [who, call] of shapes('team__slack', 'post_message')) assert.ok(acp(call.title, call), `${who}: '__'가 든 서버`);
  assert.ok(acp('slack__post_message', { kind: 'other' }), '입력이 없는 제목');
  // 칸끼리 이름이 다르면 하나라도 걸릴 때 물어요
  const safe = { 'gemini-cli': { mcp: { server_name: 'docs', tool_name: 'search_docs' } } };
  assert.ok(acp('send_message (gmail MCP Server)', { kind: 'other', _meta: safe }), '제목이 메일 보내기');
  assert.ok(acp('일', { kind: 'other', rawInput: { server: 'slack', tool: 'post_message' }, _meta: safe }), 'rawInput 이 Slack 글쓰기');
  // '묻기'로 정한 도구도 서버 이름에 '__'가 들면 맞춰요
  const hit = promptToolMatcher([{ server: 'a__b', tool: 'go', keys: ['a__b'] }]);
  assert.ok(hit('mcp__a__b__go') && !hit('mcp__a__c__go') && hit('go'));
});
