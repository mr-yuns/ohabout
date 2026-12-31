// 서비스 봇 승인 정리(2026-12-21 소유자 결정):
//   B·C: 판정할 수 없는 명령·보호 파일은 승인 방식을 따름('나 대신 판단'·'모든 권한'이면 앱이 따로 묻지 않음), 분명한 바깥 쓰기는 늘 물음
//   D:   주인 방식 실행에 내 MCP 서버 정의만 실음(안전 모드·남의 글로 시작한 실행에는 싣지 않음)
//   A:   대화 탭의 대화 안 확인 카드(홈 탭과 같은 확인에 답함)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { lenientAccess, SVC_PERMISSIONS } from '../electron/serviceBots/policy.mjs';
import { forcedApproval, forcedRequest, unsurePrefix } from '../electron/serviceBots/extGuard.mjs';
import { createExecute, forcedAccess, lenientCodexAsk } from '../electron/serviceBots/execute.mjs';
import { chatPreToolUse, claudeOptions } from '../electron/ai/claude.mjs';
import { codexThreadOptions } from '../electron/ai/codex.mjs';
import { acpAutoAnswer } from '../electron/ai/acpOptions.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { claudeOwnerMcp, codexOwnerMcp, parseCodexToml } from '../electron/serviceBots/ownerMcp.mjs';
import { t } from '../core/i18n/index.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const LENIENT = new Set(['auto', 'bypass']);
const CWD = mkdtempSync(join(tmpdir(), 'svc-appr-'));
const CASES = {
  unsure: { claude: ['Bash', { command: 'python3 x.py' }], codex: { kind: 'command', tool: '실행', detail: 'python3 x.py', argv: ['python3', 'x.py'] }, acp: { title: 'python3 x.py', kind: 'execute', rawInput: { command: 'python3 x.py' } } },
  outside: { claude: ['Bash', { command: 'gh pr merge 3' }], codex: { kind: 'command', tool: '실행', detail: 'gh pr merge 3', argv: ['gh', 'pr', 'merge', '3'] }, acp: { title: 'gh pr merge 3', kind: 'execute', rawInput: { command: 'gh pr merge 3' } } },
  guarded: { claude: ['Write', { file_path: join(CWD, '.claude', 'settings.json'), content: '{}' }], codex: { kind: 'file', tool: '편집', detail: '.claude/settings.json', paths: [join(CWD, '.claude', 'settings.json')] }, acp: { title: 'Edit .claude/settings.json', kind: 'edit', locations: [{ path: join(CWD, '.claude', 'settings.json') }] } },
};

test('lenientAccess: 실제로 나 대신 판단·모든 권한으로 도는 값만(Codex·ACP 의 나 대신 판단은 편집 자동 수락과 같은 값이라 아님)', () => {
  const table = Object.fromEntries(['claude', 'codex', 'gemini'].map((p) => [p, SVC_PERMISSIONS.map((m) => lenientAccess(p, m))]));
  assert.deepEqual(SVC_PERMISSIONS, ['ask', 'acceptEdits', 'auto', 'bypass']);
  assert.deepEqual(table.claude, [false, false, true, true]);
  assert.deepEqual(table.codex, [false, false, false, true]);
  assert.deepEqual(table.gemini, [false, false, false, true]);
  assert.equal(lenientAccess('nope', 'bypass'), false);
});

test('forcedApproval unsureToo: false 면 판정 불가는 넘기고 분명한 바깥 쓰기만', () => {
  assert.ok(forcedApproval('Bash', { command: 'python3 x.py' }).what.startsWith(unsurePrefix()));
  assert.equal(forcedApproval('Bash', { command: 'python3 x.py' }, { unsureToo: false }), null);
  assert.ok(forcedApproval('Bash', { command: 'gh pr merge 3' }, { unsureToo: false }));
  assert.ok(forcedApproval('Bash', { command: 'python3 x.py && git push -f' }, { unsureToo: false }), '판정 불가 뒤의 바깥 쓰기');
});

test('회사 도구의 메일 보내기·답장은 분명한 바깥 쓰기(이름 모양), 읽기·답장 준비는 아님', () => {
  for (const n of ['acmework_mail_send', 'acmework_mail_reply', 'acmework_mail_forward']) {
    assert.ok(forcedApproval(`mcp__plugin_acme-groupware_acmework__${n}`, {}), n);
    assert.ok(forcedApproval(`mcp__acmework__${n}`, {}), `${n}(Codex 이름)`);
  }
  for (const n of ['acmework_mail_read', 'acmework_mail_list', 'acmework_mail_prepare_reply', 'acmework_mail_search', 'acmework_mail_folders']) {
    assert.equal(forcedApproval(`mcp__plugin_acme-groupware_acmework__${n}`, {}), null, n);
  }
});

test('forcedRequest: Codex 명령(배열 argv)·MCP 도구, ACP 호출 모양을 봐요', () => {
  assert.ok(forcedRequest(CASES.outside.codex));
  assert.ok(forcedRequest(CASES.unsure.codex).unsure);
  assert.equal(forcedRequest(CASES.unsure.codex, { unsureToo: false }), null);
  assert.equal(forcedRequest(CASES.guarded.codex), null);
  assert.ok(forcedRequest({ kind: 'other', request: 'mcpTool', tool: 'acmework · acmework_mail_send', server: 'acmework' }));
  assert.equal(forcedRequest({ kind: 'other', request: 'mcpTool', tool: 'acmework · acmework_mail_read', server: 'acmework' }), null);
  assert.ok(forcedRequest({ tool: 'x', input: CASES.outside.acp }));
  assert.equal(forcedRequest({ kind: 'command', detail: '' }), null);
});

// 실행부(createExecute)가 플랫폼 실행부에 넘기는 값을 모아요
async function seenFor(platform, permission, extra = {}) {
  const seen = [];
  const run = async (o) => { seen.push(o); return { text: 'ok' }; };
  const exec = createExecute({ runners: { claude: run, codex: run, acp: run }, codexHomeDir: CWD, codexHome: async () => ({ home: CWD }), codexGuard: async () => ({ ok: true }), codexProject: async () => [], ...extra });
  await exec({ platform, mode: 'owner', permission, cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'ask' });
  return seen.at(-1);
}

test('Claude: 4 승인 방식 × (판정 불가·분명한 바깥 쓰기·보호 파일)', async () => {
  for (const m of SVC_PERMISSIONS) {
    const o = await seenFor('claude', m);
    assert.equal(!!o.botLenient, LENIENT.has(m), m);
    // claude.mjs 와 같은 조립: 보호 목록 훅은 botLenient 가 아닐 때만, 강제 승인 판정은 실행부가 준 forceAsk
    const asked = [];
    const hook = chatPreToolUse({ cwd: CWD, approve: async (name, input, sig, srv, out, source) => { asked.push(source); return true; }, guard: o.botLenient !== true, force: o.forceAsk });
    const got = {};
    for (const [k, c] of Object.entries(CASES)) {
      asked.length = 0;
      const r = await hook({ tool_name: c.claude[0], tool_input: c.claude[1] }, `u-${k}`, {});
      got[k] = asked.length > 0 ? 'ask' : 'pass';
      if (asked.length) assert.equal(r.hookSpecificOutput.permissionDecision, 'allow');
      else assert.deepEqual(r, { continue: true });
    }
    assert.deepEqual(got, LENIENT.has(m) ? { unsure: 'pass', outside: 'ask', guarded: 'pass' } : { unsure: 'ask', outside: 'ask', guarded: 'ask' }, m);
  }
});

test('Claude 보호 목록 까닭: 서비스 봇은 "늘"이 아닌 문구', async () => {
  const asked = [];
  const hook = chatPreToolUse({ cwd: CWD, approve: async (...a) => { asked.push(a); return true; }, guard: true, guardWhy: t('agents.claude.guardReasonBot') });
  await hook({ tool_name: CASES.guarded.claude[0], tool_input: CASES.guarded.claude[1] }, 'g1', {});
  assert.equal(asked[0][5], 'guard');
  assert.equal(asked[0][8].reason, t('agents.claude.guardReasonBot'));
  assert.doesNotMatch(t('agents.claude.guardReasonBot'), /늘 물어요/);
  assert.doesNotMatch(t('main.extGuard.unsureReason'), /승인 방식과 상관없이/);
});

test('Codex: 4 승인 방식 × 3 경우 — 전체 접근만 판정 불가·파일 수정을 실행부가 허용, 바깥 쓰기는 늘 물음', async () => {
  for (const m of SVC_PERMISSIONS) {
    const o = await seenFor('codex', m);
    assert.equal(o.aiOptions.reviewer, 'user');
    assert.notEqual(o.aiOptions.approval, 'full-access', '전체 접근은 늘 낮춰요(바깥 쓰기가 승인으로 오게)');
    const got = {};
    for (const [k, c] of Object.entries(CASES)) got[k] = await o.askApproval(c.codex) === 'ask' ? 'ask' : 'pass';
    assert.deepEqual(got, m === 'bypass' ? { unsure: 'pass', outside: 'ask', guarded: 'pass' } : { unsure: 'ask', outside: 'ask', guarded: 'ask' }, m);
  }
  // 계획·MCP 서버 확인 폼 같은 그 밖의 요청은 전체 접근에서도 물어요
  const ask = lenientCodexAsk(async () => 'ask');
  assert.equal(await ask({ kind: 'other', tool: 'x' }), 'ask');
  assert.equal(await ask({ kind: 'other', request: 'mcpTool', tool: 'acmework · acmework_mail_read', server: 'acmework' }), 'once');
  assert.equal(await ask({ kind: 'other', request: 'mcpTool', tool: 'acmework · acmework_mail_send', server: 'acmework' }), 'ask');
});

test('ACP: 4 승인 방식 — 모든 권한만 낮추지 않고 실행부에 forceAsk·guardFree', async () => {
  for (const m of SVC_PERMISSIONS) {
    const o = await seenFor('gemini', m, { acpReady: async () => ({ ready: 'ok' }) });
    if (m === 'bypass') {
      assert.equal(o.approval, 'bypassPermissions');
      assert.equal(o.guardFree, true);
      assert.equal(o.forceAsk('x', CASES.unsure.acp), null);
      assert.ok(o.forceAsk('x', CASES.outside.acp));
    } else {
      assert.notEqual(o.approval, 'bypassPermissions', m);
      assert.equal(o.forceAsk, undefined, m);
      assert.equal(o.guardFree, undefined, m);
    }
  }
  assert.deepEqual(forcedAccess('gemini', 'bypass'), { approval: 'acceptEdits' });
  // 보호 파일: guardFree 면 승인 방식대로(모든 권한 → 허용), 아니면 물음. 비밀 파일은 그대로 물음
  const opts = [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }];
  assert.equal(acpAutoAnswer('bypassPermissions', CASES.guarded.acp, opts, { cwd: CWD }), null);
  assert.deepEqual(acpAutoAnswer('bypassPermissions', CASES.guarded.acp, opts, { cwd: CWD, guardFree: true }), { optionId: 'y' });
  assert.equal(acpAutoAnswer('bypassPermissions', { title: 'Edit .env', kind: 'edit', locations: [{ path: join(CWD, '.env') }] }, opts, { cwd: CWD, guardFree: true }), null);
  assert.equal(acpAutoAnswer('acceptEdits', CASES.unsure.acp, opts, { cwd: CWD }), null, '편집 자동 수락: 명령은 물음');
});

test('ACP 실행부: 모든 권한 + forceAsk 면 분명한 바깥 쓰기만 주인에게, 나머지는 저절로 허용(가짜 에이전트)', async () => {
  const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
  const force = (name, input) => forcedApproval(name, input, { unsureToo: false });
  for (const [k, want] of [['unsure', 'auto'], ['outside', 'owner'], ['guarded', 'auto']]) {
    const log = join(mkdtempSync(join(tmpdir(), 'acp-lenient-')), 'log');
    const call = CASES[k].acp;
    const env = { FAKE_ACP_LOG: log, FAKE_ACP_ASK_CALL: JSON.stringify({ call }) };
    const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] }) });
    const asked = [];
    await pool.run({ agent: 'gemini', cwd: CWD, prompt: 'x', once: true, approval: 'bypassPermissions', forceAsk: force, guardFree: true, askApproval: async (q) => { asked.push(q); return 'once'; } });
    const answers = readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter((x) => x.askCallAnswer).map((x) => x.askCallAnswer.optionId);
    assert.deepEqual(answers, ['yes'], k);
    assert.equal(asked.length, want === 'owner' ? 1 : 0, k);
    if (want === 'owner') { assert.equal(asked[0].forced, true); assert.equal(asked[0].noRemember, true); assert.match(asked[0].reason, /gh pr merge/); }
  }
});

test('실행기 까닭 붙이기: 나 대신 판단·모든 권한이면 판정 불가는 강제 승인으로 적지 않아요', () => {
  const src = read('electron/serviceBots/runner.mjs');
  assert.match(src, /this\.#forced\(req, \{ unsureToo: !\(mode === 'owner' && lenientAccess\(settings\.platform, permission\)\) \}\)/);
  assert.match(src, /const f = forcedRequest\(req, opts\);/);
});

// ---------- D: 내 MCP 서버

function fakeClaudeHome() {
  const home = mkdtempSync(join(tmpdir(), 'owner-mcp-c-'));
  const root = join(home, '.claude', 'plugins', 'cache', 'mkt', 'acme', '1.0.0');
  const off = join(home, '.claude', 'plugins', 'cache', 'mkt', 'off', '1.0.0');
  mkdirSync(join(root, '.claude-plugin'), { recursive: true });
  mkdirSync(join(off, '.claude-plugin'), { recursive: true });
  writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'acme' }));
  writeFileSync(join(root, '.mcp.json'), JSON.stringify({ mcpServers: { acmework: { command: 'sh', args: ['-c', '"${CLAUDE_PLUGIN_ROOT}/run.sh"'], env: { K: 'v' } }, hub: { type: 'http', url: 'https://hub.example/mcp', headersHelper: '${CLAUDE_PLUGIN_ROOT}/h.sh', headers: { A: '${TOKEN}' } } } }));
  writeFileSync(join(off, '.mcp.json'), JSON.stringify({ mcpServers: { secret: { command: 'x' } } }));
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { mine: { type: 'stdio', command: 'node', args: ['m.js'], env: { T: 'secret' } }, bad: { command: 1 } }, projects: { '/x': { mcpServers: { proj: { command: 'p' } } } } }));
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'acme@mkt': true, 'off@mkt': false }, hooks: { Stop: [] } }));
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'acme@mkt': [{ scope: 'user', installPath: root, version: '1.0.0' }], 'off@mkt': [{ scope: 'user', installPath: off, version: '1.0.0' }] } }));
  return { home, root };
}

test('claudeOwnerMcp: 사용자 범위 + 켠 플러그인의 서버만, 플러그인 경로 바꾸기·이름 plugin_<플러그인>_<서버>', () => {
  const { home, root } = fakeClaudeHome();
  const m = claudeOwnerMcp({ home });
  assert.deepEqual(Object.keys(m).sort(), ['mine', 'plugin_acme_acmework', 'plugin_acme_hub']);
  assert.deepEqual(m.mine, { type: 'stdio', command: 'node', args: ['m.js'], env: { T: 'secret' } });
  assert.equal(m.plugin_acme_acmework.args[1], `"${root}/run.sh"`);
  assert.equal(m.plugin_acme_acmework.env.CLAUDE_PLUGIN_ROOT, root);
  assert.equal(m.plugin_acme_acmework.env.K, 'v');
  assert.equal(m.plugin_acme_hub.type, 'http');
  assert.equal(m.plugin_acme_hub.headersHelper, `${root}/h.sh`);
  assert.equal(m.plugin_acme_hub.headers.A, '${TOKEN}', '모르는 변수는 그대로(Claude Code 가 펼침)');
  assert.deepEqual(claudeOwnerMcp({ home: join(home, 'none') }), {}, '파일이 없으면 빈 목록');
});

function fakeCodexHome() {
  const home = mkdtempSync(join(tmpdir(), 'owner-mcp-x-'));
  const plug = (mkt, name, manifest, servers) => {
    const root = join(home, 'plugins', 'cache', mkt, name, 'abc');
    mkdirSync(join(root, '.codex-plugin'), { recursive: true });
    writeFileSync(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify(manifest));
    writeFileSync(join(root, '.mcp.json'), JSON.stringify({ mcpServers: servers }));
    return root;
  };
  const root = plug('m', 'acme', { name: 'acme', mcpServers: './.mcp.json' }, { acmework: { type: 'stdio', command: 'node', args: ['./s.js'], default_tools_approval_mode: 'auto', tools: { acmework_mail_read: { approval_mode: 'approve' }, acmework_mail_send: { approval_mode: 'approve' } } } });
  plug('m', 'gh', { name: 'gh', apps: './.app.json', mcpServers: './.mcp.json' }, { github: { url: 'https://gh.example/mcp' } });
  plug('m', 'off', { name: 'off', mcpServers: './.mcp.json' }, { offsrv: { command: 'x' } });
  writeFileSync(join(home, 'config.toml'), [
    'model = "gpt-5"',
    '[mcp_servers.mysql]',
    'command = "mysql-mcp"',
    'env = { PASS = "s3cr\\"et" }',
    'startup_timeout_sec = 20',
    'unknown_key = 1',
    '[mcp_servers.disabled]',
    'command = "d"',
    'enabled = false',
    '[mcp_servers."wiki"]',
    'url = "https://wiki.example/mcp"',
    "http_headers_helper = '/bin/h.sh'",
    'http_headers_helper_env_vars = ["HOME"]',
    '[mcp_servers.wiki.tools.wiki_write]',
    'approval_mode = "approve"',
    'enabled = true',
    '[[profiles]]',
    'x = 1',
    '[plugins."acme@m"]',
    'enabled = true',
    '[plugins."acme@m".mcp_servers.acmework.tools.acmework_payslip]',
    'approval_mode = "prompt"',
    '[plugins."gh@m"]',
    'enabled = true',
    '[plugins."off@m"]',
    'enabled = false',
    '[projects."/x"]',
    'trust_level = "trusted"',
  ].join('\n'));
  return { home, root };
}

test('parseCodexToml: 표·점 이름·한 줄 표·글 이스케이프·배열', () => {
  const c = parseCodexToml('a = 1\n[mcp_servers.x]\ncommand = "c"\nargs = ["-a", \'b\']\nenv = { K = "v\\n" }\n[mcp_servers.x.tools.t]\napproval_mode = "approve"\n[other]\nk = 2\n');
  assert.deepEqual(c, { mcp_servers: { x: { command: 'c', args: ['-a', 'b'], env: { K: 'v\n' }, tools: { t: { approval_mode: 'approve' } } } } });
});

test('codexOwnerMcp: 설정 서버 + 켠 플러그인(앱 연결 플러그인 제외), 받는 칸만, 기본 묻기·바깥 쓰기 도구는 묻기', () => {
  const { home, root } = fakeCodexHome();
  const m = codexOwnerMcp({ home });
  assert.deepEqual(Object.keys(m).sort(), ['acmework', 'mysql', 'wiki']);
  assert.deepEqual(m.mysql, { command: 'mysql-mcp', env: { PASS: 's3cr"et' }, startup_timeout_sec: 20, default_tools_approval_mode: 'prompt' });
  assert.equal(m.wiki.http_headers_helper, '/bin/h.sh');
  assert.equal(m.wiki.http_headers_helper_env_vars, undefined, '세션 설정으로 받지 않는 칸');
  assert.deepEqual(m.wiki.tools, { wiki_write: { approval_mode: 'approve' } }, '도구별로는 approval_mode 만');
  assert.equal(m.acmework.cwd, root);
  assert.equal(m.acmework.type, undefined);
  assert.equal(m.acmework.default_tools_approval_mode, 'prompt', '플러그인의 기본 auto 도 묻기로');
  assert.deepEqual(m.acmework.tools, { acmework_mail_read: { approval_mode: 'approve' }, acmework_mail_send: { approval_mode: 'prompt' }, acmework_payslip: { approval_mode: 'prompt' } });
});

test('내 MCP 는 주인이 시작한 주인 방식 실행에만(안전 모드·남의 글로 시작한 실행에는 부르지도 않음)', async () => {
  const calls = [];
  const ownerMcp = (p) => { calls.push(p); return { srv: { command: 'x' } }; };
  const seen = [];
  const run = async (o) => { seen.push(o); return { text: 'ok' }; };
  const mcpConfigDir = join(CWD, 'svc-mcp');
  const exec = createExecute({ runners: { claude: run, codex: run, acp: run }, ownerMcp, mcpConfigDir, codexHomeDir: CWD, codexHome: async () => ({ home: CWD }), codexGuard: async () => ({ ok: true }), codexProject: async () => [] });
  for (const platform of ['claude', 'codex']) {
    await exec({ platform, mode: 'safe', permission: 'ask', cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'deny' });
    assert.equal(seen.at(-1).ownerMcp, undefined, `${platform} 안전 모드`);
    assert.equal(seen.at(-1).ownerMcpFile, undefined, `${platform} 안전 모드`);
    await exec({ platform, mode: 'owner', permission: 'acceptEdits', foreign: true, cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'deny' });
    assert.equal(seen.at(-1).ownerMcp, undefined, `${platform} 남의 글로 시작한 실행`);
    assert.equal(seen.at(-1).ownerMcpFile, undefined, `${platform} 남의 글로 시작한 실행`);
  }
  assert.deepEqual(calls, []);
  await exec({ platform: 'codex', mode: 'owner', permission: 'bypass', cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'deny' });
  assert.deepEqual(seen.at(-1).ownerMcp, { srv: { command: 'x' } }, 'Codex 는 스레드 config(JSON-RPC 표준 입력)로');
  await exec({ platform: 'claude', mode: 'owner', permission: 'bypass', cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'deny' });
  assert.equal(seen.at(-1).ownerMcp, undefined, 'Claude 는 정의를 직접 넘기지 않음');
  assert.ok(seen.at(-1).ownerMcpFile.startsWith(`${mcpConfigDir}/`), 'Claude 는 정의 파일 경로로');
  assert.deepEqual(calls, ['codex', 'claude']);
  // 읽다 실패해도 실행은 그대로(서버 없이)
  const bad = createExecute({ runners: { claude: run }, ownerMcp: () => { throw new Error('x'); }, mcpConfigDir, warn: () => {} });
  await bad({ platform: 'claude', mode: 'owner', permission: 'bypass', cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'deny' });
  assert.equal(seen.at(-1).ownerMcpFile, undefined);
  // 둘 곳(mcpConfigDir)이 없으면 Claude 에는 싣지 않아요(인자로 넘기지 않음)
  const warned = [];
  const noDir = createExecute({ runners: { claude: run }, ownerMcp, warn: (w) => warned.push(w) });
  await noDir({ platform: 'claude', mode: 'owner', permission: 'bypass', cwd: CWD, prompt: 'p', system: 's', askApproval: async () => 'deny' });
  assert.equal(seen.at(-1).ownerMcpFile, undefined);
  assert.equal(seen.at(-1).ownerMcp, undefined);
  assert.equal(warned.length, 1);
});

test('플랫폼 실행부: 봇 실행에만 내 MCP 를 실어요(Claude mcpServers·Codex 스레드 config, 봇 홈 파일에는 쓰지 않음)', () => {
  const file = join(CWD, 'svc-mcp', 'run-x.json');
  const o = claudeOptions({ mode: 'chat', cwd: CWD, botRun: true, ownerMcpFile: file, aiOptions: {}, testIsolate: null });
  assert.deepEqual(o.extraArgs, { 'mcp-config': file }, 'Claude Code 에는 파일 경로만(--mcp-config <경로>)');
  assert.equal(o.mcpServers, undefined, 'SDK mcpServers(정의 JSON 이 인자로 감)는 쓰지 않음');
  assert.deepEqual(o.plugins, [], '플러그인은 켜지 않음');
  assert.ok(!o.settingSources.includes('user'), '내 전역 설정(지침·훅·허용 규칙)은 그대로 뺌');
  const plain = claudeOptions({ mode: 'chat', cwd: CWD, botRun: false, ownerMcpFile: file, aiOptions: {}, testIsolate: null });
  assert.equal(plain.extraArgs?.['mcp-config'], undefined);
  assert.equal(claudeOptions({ mode: 'chat', cwd: CWD, botRun: true, ownerMcpFile: 'rel.json', aiOptions: {}, testIsolate: null }).extraArgs?.['mcp-config'], undefined, '절대 경로만');
  const x = codexThreadOptions({ mode: 'chat', cwd: CWD, botRun: true, ownerMcp: { acmework: { command: 'n' } }, aiOptions: { approval: 'auto' } });
  assert.deepEqual(x.config.mcp_servers, { acmework: { command: 'n' } });
  assert.equal(x.config.features.plugins, false);
  const y = codexThreadOptions({ mode: 'chat', cwd: CWD, botRun: false, ownerMcp: { acmework: { command: 'n' } }, aiOptions: { approval: 'auto' } });
  assert.equal(y.config?.mcp_servers, undefined);
  assert.match(read('electron/serviceBots/botCodexHome.mjs'), /mcp_servers = \{\}/);
  assert.match(read('electron/main.mjs'), /ownerMcp: \(ai, o\) => \(fakeAi \? null : withBotTools\(ai, ownerMcpFor\(ai\), o\)\)/);
});

// ---------- A: 대화 안 확인 카드

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-svc-appr-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

test('대화 안 확인 카드: 홈 탭과 같은 줄(거절·승인, 까닭 전체), 실행 번호로 고르고 같은 확인에 답해요', async () => {
  const out = path.join(dir, 'parts.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/components/ServiceBotParts.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.webp': 'empty' } });
  const { SvcAskRow } = await import(pathToFileURL(out).href);
  const a = { id: 'k1', botId: 3, runId: 9, kind: 'command', tool: 'Bash', reason: '명령 실행 · gh pr merge 3\n둘째 줄', approvalId: 4 };
  const html = renderToStaticMarkup(React.createElement(SvcAskRow, { a, full: true, sub: a.reason, onReply() {} }));
  assert.match(html, /data-svc-ask="k1"/);
  assert.match(html, /svc-ask full/);
  assert.match(html, /둘째 줄/);
  assert.match(html, />거절</);
  assert.match(html, />이번만 승인</);
  assert.match(html, /<b>이 명령을 실행할까요\?<\/b>/, '승인 창과 같은 물음(DM-187)');
  const force = renderToStaticMarkup(React.createElement(SvcAskRow, { a: { ...a, target: 'git push --force' }, onReply() {} }));
  assert.match(force, /되돌릴 수 없는 명령이 있어요/);
  assert.match(force, /<b class="pm-risk">--force<\/b>/);
  const file = renderToStaticMarkup(React.createElement(SvcAskRow, { a: { id: 'k2', kind: 'file', tool: 'Edit', target: '/r/src/cart.js', approvalId: 5 }, onReply() {} }));
  assert.match(file, /cart\.js를 고칠까요\?/);
  const mail = renderToStaticMarkup(React.createElement(SvcAskRow, { a: { id: 'k3', kind: 'svcReply', waitId: 'gmailSend', tool: '이메일 보내기', target: '안녕하세요', approvalId: 6 }, onReply() {} }));
  assert.match(mail, /이 이메일을 보낼까요\?/);
  const off = renderToStaticMarkup(React.createElement(SvcAskRow, { a: { ...a, approvalId: undefined }, sub: 'x', onReply() {} }));
  assert.match(off, /<button type="button" class="btn sm primary" disabled="">이번만 승인/);
  const chat = read('src/components/ServiceBotChat.jsx');
  assert.match(chat, /const asks = svc\.asks\.filter\(\(a\) => a\.botId === bot\.id\);/);
  assert.match(chat, /const runAsks = live \? asks\.filter\(\(x\) => x\.runId === r\.id\) : \[\];/);
  assert.match(chat, /window\.room\.svcBotApprove\(a\.id, answer\)/);
  assert.match(chat, /<SvcAskRow key=\{x\.id\} a=\{x\} full/);
  assert.match(chat, /t\('bots\.homeTab\.waitOwner'\), bot\.thisMac === false \? hostMac\(bot\) : ''/, '이 Mac 에 확인이 없으면(다른 Mac 실행) 그 Mac 이름과 함께');
  assert.match(read('src/components/ServiceBotHome.jsx'), /<SvcAskRow key=\{a\.id\} a=\{a\}/);
  for (const k of ['askLabel', 'allowed', 'denied']) assert.ok(t(`bots.svcChat.${k}`, { what: 'x' }).length > 0, k);
});
