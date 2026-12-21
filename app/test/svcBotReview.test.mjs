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
import { askTarget, forcedAcpCall, forcedApproval, mcpToolName } from '../electron/serviceBots/extGuard.mjs';
import { createExecute, lenientCodexAsk } from '../electron/serviceBots/execute.mjs';
import { GUARD_FILE, GUARD_PREFIXES } from '../electron/serviceBots/codexGuard.mjs';
import { ownerPromptTools, promptToolMatcher } from '../electron/serviceBots/ownerMcp.mjs';
import { cleanMcpConfigs, writeMcpConfig } from '../electron/serviceBots/mcpConfigFile.mjs';
import { claudeOptions } from '../electron/ai/claude.mjs';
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
const ruleHit = (argv) => GUARD_PREFIXES.some(([p]) => p.every((w, i) => argv[i] === w));

test('H1 Codex 강제 승인 규칙: 전역 옵션·절대 경로·감싸는 명령으로 피해 가는 꼴도 승인 요청으로 와요', () => {
  for (const c of ['git push --force', 'git -C . push --force', '/usr/bin/git push -f', '/opt/homebrew/bin/gh pr merge 3', 'env git push --force', 'command git push -f', 'sudo git push -f', 'xargs git push -f', 'nohup git push -f', 'git --no-pager push', 'git -c core.x=y push', '/bin/rm -rf x']) {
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

// ---------- M1·M2

test('M1 판정 근거가 없는 Codex 요청은 전체 접근에서도 물어요(빈 명령·이름 모를 MCP 도구)', async () => {
  const { asked, ask } = asker();
  const lenient = lenientCodexAsk(ask, { cwd: CWD });
  assert.equal(await lenient({ kind: 'command', tool: '실행', detail: '', argv: [] }), 'ask');
  assert.equal(await lenient({ kind: 'command', tool: '실행', detail: '  ' }), 'ask');
  assert.equal(await lenient({ kind: 'other', request: 'mcpTool', tool: 'amaranth 서버의 도구', server: 'amaranth' }), 'ask');
  assert.equal(await lenient({ kind: 'other', request: 'mcpTool', tool: 'amaranth · ', server: 'amaranth' }), 'ask');
  assert.equal(await lenient({ kind: 'other', request: 'mcpTool', tool: 'x · y' }), 'ask', '서버를 모름');
  assert.equal(asked.length, 5);
  assert.equal(await lenient({ kind: 'command', tool: '실행', detail: 'ls', argv: ['ls'] }), 'once');
  assert.equal(await lenient({ kind: 'other', request: 'mcpTool', tool: 'amaranth · amaranth_mail_read', server: 'amaranth' }), 'once');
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
  // codex.mjs 가 고칠 파일 목록을 요청에 실어요(화면에는 쓰지 않음)
  assert.match(read('electron/ai/codex.mjs'), /paths: changes\.map\(\(c\) => String\(c\.path \|\| ''\)\)\.filter\(Boolean\)/);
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
  assert.ok(acp('amaranth_mail_send (amaranth MCP Server)', { kind: 'other' }), 'Gemini 꼴 MCP 제목');
  assert.ok(acp('amaranth_mail_send', { kind: 'other' }), '맨 이름');
  assert.ok(acp('merge_pull_request', { kind: 'other' }), '맨 이름 꼴(FORCED_TOOL_RE)');
  assert.ok(acp('x', { kind: 'other', rawInput: { serverName: 'gmail', toolName: 'send_message' } }), 'rawInput 의 서버·도구 칸');
  assert.equal(acp('amaranth_mail_read (amaranth MCP Server)', { kind: 'other' }), null);
  assert.equal(acp('Read file', { kind: 'read' }), null);
  assert.equal(mcpToolName({ tool: 'kubectl_review (viola-runtime MCP Server)' }), 'mcp__viola-runtime__kubectl_review');
  assert.equal(mcpToolName({ server: 'amaranth', tool: 'amaranth · amaranth_payslip' }), 'mcp__amaranth__amaranth_payslip');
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
  const root = join(home, '.claude', 'plugins', 'cache', 'mkt', 'amar', '1.0.0');
  mkdirSync(join(root, '.claude-plugin'), { recursive: true });
  mkdirSync(join(root, '.codex-plugin'), { recursive: true });
  writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'amar' }));
  writeFileSync(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'amar', mcpServers: './.codex-mcp.json' }));
  writeFileSync(join(root, '.mcp.json'), JSON.stringify({ mcpServers: { amaranth: { command: 'node', args: ['s.js'] } } }));
  writeFileSync(join(root, '.codex-mcp.json'), JSON.stringify({ mcpServers: { amaranth: { command: 'node', default_tools_approval_mode: 'prompt', tools: { amaranth_payslip: { approval_mode: 'prompt' }, amaranth_mail_read: { approval_mode: 'approve' } } } } }));
  writeFileSync(join(home, '.claude.json'), JSON.stringify({}));
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'amar@mkt': true } }));
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'amar@mkt': [{ scope: 'user', installPath: root }] } }));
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
  assert.deepEqual(names, ['amaranth|plugin_amar_amaranth:amaranth_payslip', 'wiki:wiki_write']);
  const hit = promptToolMatcher(list);
  assert.ok(hit('mcp__plugin_amar_amaranth__amaranth_payslip'), 'Claude 플러그인 이름');
  assert.ok(hit('mcp__amaranth__amaranth_payslip'), 'Codex 이름');
  assert.ok(hit('amaranth_payslip'), '서버를 모르는 맨 이름(ACP)');
  assert.ok(hit('mcp__wiki__wiki_write'));
  assert.equal(hit('mcp__amaranth__amaranth_mail_read'), null, '미리 허용');
  assert.equal(hit('mcp__amaranth__amaranth_leave_save'), null, '정하지 않은 도구는 승인 방식');
  assert.equal(hit('mcp__other__amaranth_payslip'), null, '다른 서버의 같은 이름');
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
    const f = seen.at(-1).forceAsk('mcp__plugin_amar_amaranth__amaranth_payslip', {});
    assert.equal(f.what, t('main.extGuard.promptTool', { tool: 'amaranth_payslip' }), `claude ${m}`);
    assert.equal(seen.at(-1).forceAsk('mcp__plugin_amar_amaranth__amaranth_leave_save', {}), null, `claude ${m}: 정하지 않은 도구`);

    await exec({ platform: 'codex', mode: 'owner', permission: m, cwd: CWD, prompt: 'p', system: 's', askApproval: ask });
    const req = { kind: 'other', request: 'mcpTool', tool: 'amaranth · amaranth_payslip', server: 'amaranth', rememberLabel: '이 세션 동안', rule: { label: 'x' }, reason: 'agent says' };
    assert.equal(await seen.at(-1).askApproval(req), 'ask', `codex ${m}`);
    const q = asked.at(-1);
    assert.equal(q.forced, true);
    assert.equal(q.noRemember, true);
    assert.equal(q.rememberLabel, undefined, '기억 선택지 없음');
    assert.equal(q.rule, undefined);
    assert.equal(q.agentReason, 'agent says');
    if (m === 'bypass') assert.equal(await seen.at(-1).askApproval({ ...req, tool: 'amaranth · amaranth_leave_save' }), 'once', 'codex 전체 접근: 정하지 않은 도구는 실행부가 허용');

    await exec({ platform: 'gemini', mode: 'owner', permission: m, cwd: CWD, prompt: 'p', system: 's', askApproval: ask });
    const o = seen.at(-1);
    assert.equal(await o.askApproval({ kind: 'other', tool: 'amaranth_payslip (amaranth MCP Server)' }), 'ask');
    assert.equal(asked.at(-1).forced, true, `acp ${m}: 승인 요청에 표시`);
    if (m === 'bypass') assert.ok(o.forceAsk('amaranth_payslip (amaranth MCP Server)', { kind: 'other' }), 'acp 모든 권한: 저절로 답하기 전에');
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
  const app = read('src/App.jsx');
  assert.match(app, /const svcChatOn = svc\.enabled && list === 'svcbot' && svcView\.tab === 'chat' && svcView\.botId != null;/);
  assert.match(app, /dismissed: dismissedApprovals, svcChat \};/);
});

test('L2 askTarget: 앱이 요청 칸에서 꺼낸 명령·파일·MCP 도구(에이전트 까닭은 넣지 않음)', () => {
  assert.equal(askTarget({ tool: 'Bash', input: { command: 'gh pr merge 3', description: '병합해요' }, reason: 'r' }), 'gh pr merge 3');
  assert.equal(askTarget({ kind: 'command', detail: 'git push -f', argv: ['git', 'push', '-f'], reason: 'agent' }), 'git push -f');
  assert.equal(askTarget({ kind: 'command', argv: ['git', 'push'] }), 'git push');
  assert.equal(askTarget({ tool: 'Write', input: { file_path: '/r/a.js', content: 'x' } }), '/r/a.js');
  assert.equal(askTarget({ kind: 'file', paths: ['/r/a.js', '/r/b.js'], detail: 'diff' }), '/r/a.js\n/r/b.js');
  assert.equal(askTarget({ tool: 'mcp__amaranth__amaranth_mail_send', input: { to: 'a@b' } }), 'mcp__amaranth__amaranth_mail_send\n{"to":"a@b"}');
  assert.equal(askTarget({ kind: 'other', request: 'mcpTool', server: 'amaranth', tool: 'amaranth · amaranth_mail_send', detail: '{"to":"a"}' }), 'mcp__amaranth__amaranth_mail_send\n{"to":"a"}');
  assert.equal(askTarget({}), '');
  const runner = read('electron/serviceBots/runner.mjs');
  assert.match(runner, /target: String\(askTarget\(req\) \|\| ''\)\.slice\(0, 2000\),/);
  assert.match(runner, /why: `\$\{f\.what\} · \$\{f\.reason\}`, agentReason: req\?\.agentReason \?\? req\?\.reason \?\? ''/);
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
  // 옛 확인(나눠 오지 않음): reason 을 그대로
  const old = renderToStaticMarkup(React.createElement(SvcAskRow, { a: { id: 'k2', kind: 'tool', tool: 'x', reason: '옛 까닭', approvalId: 1 }, full: true, onReply() {} }));
  assert.match(old, /옛 까닭/);
  assert.match(read('src/components/ServiceBotHome.jsx'), /firstLine\(a\.why !== undefined \? a\.why : a\.reason, 80\)/);
  for (const loc of ['ko', 'en']) assert.ok(tl(loc, 'bots.svcChat.agentWrote').length > 0);
});

test('L5 문구: 앱이 알아본 것만 묻는다는 사실대로(“늘”·“always” 약속 아님)', () => {
  for (const loc of ['ko', 'en']) {
    assert.doesNotMatch(tl(loc, 'main.extGuard.forcedReason'), /늘 |always/);
    assert.doesNotMatch(tl(loc, 'bots.svcJr.tokenHelpTail'), /늘 내 승인|always needs/);
  }
});
