// 앱이 적으라고 시킨 기억 파일(서비스 봇의 MEMORY.md, 채널 작업의 진입 파일·WORK.md)은 어느 승인 방식에서도 묻지 않아요(S2B-14·S2B-20, ai/memoryFile.mjs).
// 보호를 푸는 일이라 그 파일 하나에만 통하는지(링크·하드 링크·대소문자·'..'·다른 방·다른 봇·저장소의 CLAUDE.md·셸 명령은 그대로 물음)를 세 실행부에서 봐요.
// 가짜 SDK·가짜 app-server·가짜 ACP 에이전트로 돌려요. 실제 AI 는 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codexMemoryWrite, memoryFileWrite } from '../electron/ai/memoryFile.mjs';
import { chatPreToolUse, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { acpAutoAnswer, planningNow } from '../electron/ai/acpOptions.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';

function place(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'memory-file-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const home = join(root, 'room-3'), repo = join(home, 'app'), other = join(root, 'room-33');
  mkdirSync(repo, { recursive: true });
  mkdirSync(other);
  const file = join(home, 'CLAUDE.md');
  writeFileSync(file, '기억');
  writeFileSync(join(repo, 'CLAUDE.md'), '저장소 지침');
  return { root, home, repo, other, file };
}

test('그 파일 하나만: 다른 방·다른 봇·저장소의 CLAUDE.md·대소문자·..·섞인 고침은 아니에요', (t) => {
  const { root, home, repo, other, file } = place(t);
  const ok = memoryFileWrite(file);
  assert.equal(ok([file]), true);
  assert.equal(ok(['CLAUDE.md'], home), true, '작업 폴더 기준 경로');
  for (const [what, paths, cwd] of [
    ['저장소의 CLAUDE.md', [join(repo, 'CLAUDE.md')]], ['저장소의 CLAUDE.md(상대)', ['CLAUDE.md'], repo], ['다른 방', [join(other, 'CLAUDE.md')]],
    ['대소문자', [join(home, 'claude.md')]], ['폴더의 대소문자', [join(root, 'Room-3', 'CLAUDE.md')]], ['..', [`${repo}/../CLAUDE.md`]], ['..(상대)', ['../CLAUDE.md'], repo],
    ['같은 폴더의 다른 파일', [join(home, 'WORK.md')]], ['.claude', [join(home, '.claude/settings.json')]], ['다른 파일과 함께', [file, join(repo, 'a.js')]], ['없음', []], ['빈 글자', ['']], ['글자가 아님', [null]], ['상대인데 폴더를 모름', ['CLAUDE.md']],
  ]) assert.equal(ok(paths, cwd), false, what);
  for (const bad of ['', undefined, 'CLAUDE.md', join(root, '없는-방', 'CLAUDE.md')]) assert.equal(memoryFileWrite(bad)([bad]), false, String(bad));
  assert.equal(memoryFileWrite(join(other, 'MEMORY.md'))([join(other, 'MEMORY.md')]), true, '아직 없는 파일을 새로 만듦');
  let now = file;
  const live = memoryFileWrite(() => now);
  assert.equal(live([file]), true, '함수로 알려 줌');
  now = '';
  assert.equal(live([file]), false, '하는 중에 묻기로 바뀜(정함 155)');
  now = join(home, 'WORK.md');
  assert.equal(live([now]), false, '하는 중에 다른 파일로 바뀜');
  now = '';
  const late = memoryFileWrite(() => now);
  now = file;
  assert.equal(late([file]), false, '묻는 차례로 시작했으면 그대로 물음');
});

test('링크는 안 돼요: 심볼릭 링크 파일, 하드 링크, 링크로 바뀐 폴더, 처음부터 링크인 폴더, 폴더인 것', (t) => {
  const { root, home, other, file } = place(t);
  const secret = join(root, 'secret');
  writeFileSync(secret, 's');
  const ok = memoryFileWrite(file);
  rmSync(file);
  symlinkSync(secret, file);
  assert.equal(ok([file]), false, '심볼릭 링크');
  rmSync(file);
  linkSync(secret, file);
  assert.equal(ok([file]), false, '하드 링크');
  rmSync(file);
  mkdirSync(file);
  assert.equal(ok([file]), false, '폴더');
  rmSync(file, { recursive: true });
  assert.equal(ok([file]), true);
  renameSync(home, join(root, 'moved'));
  symlinkSync(other, home);
  assert.equal(ok([file]), false, '하는 중에 폴더가 다른 방을 가리키는 링크로 바뀜');
  assert.equal(memoryFileWrite(file)([file]), false, '처음부터 링크인 폴더');
});

test('위 폴더가 링크인 자리(/var → /private/var)는 두 글자 모두 같은 파일이에요', (t) => {
  const { root, home, file } = place(t);
  symlinkSync(root, `${root}-link`);
  t.after(() => rmSync(`${root}-link`));
  const via = join(`${root}-link`, 'room-3', 'CLAUDE.md');
  assert.equal(memoryFileWrite(via)([via]), true);
  assert.equal(memoryFileWrite(via)([file]), true, '도구가 링크를 푼 경로로 적음');
  assert.equal(memoryFileWrite(file)([via]), false, '앱이 알려 주지 않은 길');
  assert.equal(realpathSync(via), file);
  assert.ok(home);
});

const SIG = () => ({ signal: new AbortController().signal });
test('Claude 훅: 어느 승인 방식에서도 그 파일을 쓰고 고칠 때 묻지 않고, 셸·다른 보호 파일·바깥 쓰기·계획 모드는 그대로 물어요', async (t) => {
  const { repo, file } = place(t);
  const asked = [], kept = [];
  const hook = (more = {}) => chatPreToolUse({ cwd: repo, onEdit: (p) => kept.push(p), approve: async (name, input, s, server, outside, source) => { asked.push([name, source]); return false; }, memory: memoryFileWrite(file), ...more });
  const call = (h, name, input, mode = 'default') => h({ tool_name: name, tool_input: input, permission_mode: mode, tool_use_id: 't' }, 't', SIG()).then((r) => r.hookSpecificOutput?.permissionDecision || 'go');
  for (const mode of ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions']) {
    for (const [name, input] of [['Write', { file_path: file, content: 'x' }], ['Edit', { file_path: file, old_string: 'a', new_string: 'b' }], ['MultiEdit', { file_path: file, edits: [] }]]) assert.equal(await call(hook(), name, input, mode), 'allow', `${mode} ${name}`);
  }
  assert.deepEqual(asked, []);
  assert.equal(kept.length, 15, '되돌리기 보관은 그대로');
  for (const [name, input, mode] of [
    ['Bash', { command: 'cat >> ../CLAUDE.md <<EOF\n- 결정\nEOF' }], ['Write', { file_path: join(repo, 'CLAUDE.md'), content: 'x' }], ['Edit', { file_path: join(repo, '.git/config') }],
    ['NotebookEdit', { notebook_path: file }], ['mcp__fs__write_file', { path: file }], ['Write', { file_path: file, content: 'x' }, 'plan'],
  ]) assert.equal(await call(hook(), name, input, mode), 'deny', `${name} ${mode || ''}`);
  assert.deepEqual(asked.map((a) => a[1]), Array(6).fill('guard'));
  assert.equal(await call(hook({ force: () => ({ what: '보내기', reason: '밖' }) }), 'Write', { file_path: file }), 'deny', '바깥 쓰기로 본 것은 먼저 물음');
  assert.equal(await call(hook({ memory: null, guard: false }), 'Write', { file_path: file }), 'go', '기억 파일을 알려 주지 않은 실행은 전과 같음');
});

test('Claude 실행: 알려 준 기억 파일이 한 번 실행의 훅까지 가고, 격리 실행에는 가지 않아요', async (t) => {
  const { root, repo, file } = place(t);
  const seen = [];
  const restore = setClaudeDepsForTest({ locate: async () => '/bin/echo', userMode: () => '', query: ({ options }) => {
    seen.push(options);
    return (async function* run() { yield { type: 'result', subtype: 'success', result: '끝', session_id: 's' }; })();
  } });
  t.after(restore);
  const say = (options) => options.hooks.PreToolUse[0].hooks[0]({ tool_name: 'Write', tool_input: { file_path: file }, permission_mode: 'default' }, 't', SIG()).then((r) => r.hookSpecificOutput?.permissionDecision || 'go');
  const o = { mode: 'chat', cwd: repo, prompt: 'x', system: '', noRecord: true, askApproval: async () => 'deny' };
  await runClaude({ ...o, botRun: true, memoryFile: file });
  await runClaude({ ...o, work: true, memoryFile: file });
  await runClaude({ ...o, botRun: true });
  assert.deepEqual(await Promise.all(seen.map(say)), ['allow', 'allow', 'deny']);
  assert.ok(root);
});

test('Codex: 만들기·고치기만, 지우기·옮기기·다른 파일이 섞인 고침은 물어요', (t) => {
  const { home, repo, file } = place(t);
  const ok = memoryFileWrite(file), one = (type, more = {}) => [{ path: file, kind: { type, ...more } }];
  assert.equal(codexMemoryWrite(ok, one('update', { move_path: null }), repo), true);
  assert.equal(codexMemoryWrite(ok, one('add'), repo), true);
  assert.equal(codexMemoryWrite(ok, [{ path: 'CLAUDE.md', kind: { type: 'update' } }], home), true);
  for (const [what, changes] of [['지우기', one('delete')], ['옮기기', one('update', { move_path: join(repo, 'b.md') })], ['모르는 종류', one('x')], ['다른 파일', [...one('update'), { path: join(repo, 'a.js'), kind: { type: 'update' } }]], ['비었음', []], ['모름', undefined]]) assert.equal(codexMemoryWrite(ok, changes, repo), false, what);
  assert.equal(codexMemoryWrite(null, one('update'), repo), false);
});

for (const [what, ask] of [['새 요청', { method: 'item/fileChange/requestApproval', params: { itemId: 'f1' } }], ['옛 요청', { method: 'applyPatchApproval', params: { callId: 'f1', fileChanges: { 'a.txt': { type: 'update', unified_diff: '@@\n-old\n+new', move_path: null } } } }],
  ['쓸 곳을 넓히는 요청', { method: 'item/fileChange/requestApproval', params: { itemId: 'f1', grantRoot: '/' } }]]) {
  test(`Codex ${what}: 그 파일이면 승인 카드 없이 허용하고, 아니면 물어요`, (t) => {
    const { root, repo } = place(t);
    writeFileSync(join(repo, 'a.txt'), 'old');
    const bin = join(root, '.local', 'bin'), fake = join(bin, 'codex');
    mkdirSync(bin, { recursive: true });
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    const app = fileURLToPath(new URL('../electron/', import.meta.url)), s = JSON.stringify;
    const go = (memoryFile, more = {}) => {
      writeFileSync(join(repo, 'a.txt'), 'old');
      const script = `
        const { setLocation } = await import(${s(`${app}ai/locate.mjs`)});
        setLocation('codex', ${s(fake)});
        const { runCodex } = await import(${s(`${app}ai/codex.mjs`)});
        let asked = 0;
        await runCodex({ mode: 'chat', cwd: ${s(repo)}, prompt: 'x', system: '', memoryFile: ${s(memoryFile)}, ${more.now ? `approvalNow: () => (${s(more.now)}),` : ''} askApproval: async () => { asked += 1; return 'deny'; }, onPart() {} });
        console.log(JSON.stringify({ asked }));
        process.exit(0);`;
      const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: root, FAKE_CWD: repo, FAKE_CODEX_MODE: 'edit-finish', FAKE_CODEX_ASKS: s([ask]) }, encoding: 'utf8', timeout: 20000 });
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout.trim().split('\n').at(-1)).asked;
    };
    assert.equal(go(join(repo, 'a.txt')), ask.params.grantRoot ? 1 : 0);
    assert.equal(go(join(repo, 'b.txt')), 1);
    assert.equal(go(join(repo, 'a.txt'), { now: { approval: '', collab: 'plan' } }), 1, '하는 중에 계획 모드로 바꿨으면 기억 파일도 물음');
    assert.equal(go(join(repo, 'a.txt'), { now: { approval: '', collab: '' } }), ask.params.grantRoot ? 1 : 0);
  });
}

test('ACP: 사람이 고르는 어느 방식에서도 한 번만 허용하고, 명령·지우기·묻지 않는 실행은 전과 같아요', (t) => {
  const { home, repo, file } = place(t);
  const options = [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }, { optionId: 'n', kind: 'reject_once' }];
  const memory = memoryFileWrite(file);
  const ans = (policy, call, opts = options) => acpAutoAnswer(policy, call, opts, { cwd: repo, memory });
  const write = { kind: 'edit', locations: [{ path: file }], content: [{ type: 'diff', path: file, oldText: '', newText: 'x' }], rawInput: { file_path: file, content: '- 결정' } };
  for (const policy of ['', 'acceptEdits', 'bypassPermissions']) assert.deepEqual(ans(policy, write), { optionId: 'y' }, policy);
  assert.deepEqual(ans('', { ...write, rawInput: { command: 'create', path: file } }), { optionId: 'y' }, 'Kiro 의 쓰기 도구');
  const only = { kind: 'edit', locations: [{ path: file }] }, raw = (rawInput, more = {}) => ({ ...only, rawInput, ...more });
  const diffOf = (...paths) => paths.map((p) => `Index: ${p}\n${'='.repeat(20)}\n--- ${p}\n+++ ${p}\n@@ -1 +1 @@\n-기억\n+결정\n`).join('');
  for (const [what, call] of [
    ['Kiro 의 고치기 도구', raw({ command: 'strReplace', path: file, oldStr: '기억', newStr: '결정', __tool_use_purpose: '결정을 적어요' }, { content: [{ type: 'diff', path: '', oldText: '', newText: '' }] })],
    ['Antigravity 의 고치기 도구', raw({ Path: file, Replacement: '결정', Target: '기억' }, { title: 'File CLAUDE.md', name: 'edit_file' })],
    ['한 파일의 비교 글(OpenCode)', raw({ filepath: file, diff: diffOf(file) })],
    ['여러 곳 고치기', raw({ path: file, edits: [{ oldText: '가', newText: '나' }, { oldText: '다', newText: '' }], replace_all: true })],
    ['비교만 알림(Gemini)', { ...write, rawInput: undefined, title: 'CLAUDE.md: 기억 => run npm test' }],
    ['글로 된 설명이 함께', { ...write, content: [...write.content, { type: 'content', content: { type: 'text', text: '결정을 적어요' } }] }],
  ]) assert.deepEqual(ans('', call), { optionId: 'y' }, what);
  // 고칠 경로를 덜 알리거나 여럿이거나 모르는 모양이면 물어요(L2)
  const patch = '*** Begin Patch\n*** Update File: src/a.js\n@@\n-a\n+b\n*** End Patch';
  const deep = (n) => (n ? { edits: [deep(n - 1)] } : { path: join(repo, 'a.js'), newText: 'x' });
  for (const [what, call] of [
    ['자리만 알림', only], ['경로만 알림', raw({ path: file })], ['여러 줄 패치 글', raw({ input: patch })], ['패치 글(아는 칸)', raw({ path: file, content: patch })], ['패치 글(비교 칸)', raw({ filepath: file, patch })], ['패치 글(글 내용)', { ...write, content: [...write.content, { type: 'content', content: { type: 'text', text: patch } }] }],
    ['두 파일의 비교 글', raw({ filepath: file, diff: diffOf(file, 'src/a.js') })], ['파일을 지우는 비교 글', raw({ filepath: file, diff: `--- ${file}\n+++ /dev/null\n@@ -1 +0,0 @@\n-기억\n` })], ['이름을 바꾸는 비교 글', raw({ filepath: file, diff: `${diffOf(file)}rename to b.md\n` })],
    ['빈칸이 든 상대 경로', raw({ path: file, content: 'x', output_path: 'my notes/a.md' })], ['빈칸이 든 경로 둘', raw({ path: file, content: 'x', edits: [{ path: 'my notes/a.md', newText: 'x' }] })],
    ['200개 뒤의 경로', raw({ path: file, edits: [...Array.from({ length: 250 }, () => ({ newText: 'x' })), { path: 'a.js', newText: 'x' }] })], ['깊은 칸의 경로', raw({ path: file, content: 'x', ...deep(6) })], ['모르는 깊은 칸', raw({ path: file, content: 'x', delete: { path: file } })],
    ['지우기 일', raw({ operation: 'delete', path: file, content: 'x' })], ['지우기 표시', raw({ path: file, content: 'x', delete: true })], ['새 이름', raw({ path: file, content: 'x', new_name: 'b.md' })], ['옮길 곳', raw({ path: file, content: 'x', destination: file })],
    ['지우는 비교', { ...write, content: [{ type: 'diff', path: file, oldText: '기억', newText: '' }] }], ['비교가 다른 파일도', { ...write, content: [...write.content, { type: 'diff', path: join(repo, 'a.js'), oldText: '', newText: 'x' }] }], ['비운 글', raw({ path: file, content: '' })],
    ['지우기라는 제목', { ...write, title: 'Delete CLAUDE.md' }], ['옮기기라는 이름', { ...write, name: 'move_file' }], ['터미널', { ...write, content: [...write.content, { type: 'terminal', terminalId: 't' }] }], ['글자로 온 입력', raw(JSON.stringify({ path: file, content: 'x' }))], ['목록이 아닌 자리', { ...write, locations: { path: file } }], ['경로 없는 자리', { ...write, locations: [{ path: file }, {}] }],
    ['바꿀 글이 아닌 target', raw({ path: file, content: 'x', target: 'src/a.js' })],
    ['명령', { ...write, kind: 'execute' }], ['지우기', { ...write, kind: 'delete' }], ['옮기기', { ...write, kind: 'move' }], ['명령 글이 든 고침', { ...write, rawInput: { command: `cat >> ${file}` } }],
    ['다른 파일도', { ...write, locations: [{ path: file }, { path: join(repo, 'a.js') }] }], ['저장소의 CLAUDE.md', { kind: 'edit', locations: [{ path: join(repo, 'CLAUDE.md') }] }], ['경로를 모름', { kind: 'edit' }], ['다른 이름', { kind: 'edit', locations: [{ path: join(home, 'claude.md') }] }],
  ]) assert.equal(ans('', call), null, what);
  assert.equal(ans('', write, options.filter((o) => o.kind !== 'allow_once')), null, '한 번 허용이 없으면 물음');
  for (const policy of ['deny', 'readOnly', 'readAsk']) assert.deepEqual(ans(policy, write), { optionId: 'n' }, policy);
  assert.equal(acpAutoAnswer('', write, options, { cwd: repo }), null, '기억 파일을 알려 주지 않은 실행');
});

test('ACP 실제 주고받기: 매번 묻기에서도 그 파일 고침은 카드 없이 돌아요', async (t) => {
  const { repo } = place(t);
  mkdirSync(join(repo, 'src'));
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url))], { cwd, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  t.after(() => pool.closeAll());
  let asked = 0;
  const go = (more) => pool.run({ agent: 'kiro', cwd: repo, prompt: '내용 수정 승인', approval: '', askApproval: async () => { asked += 1; return 'deny'; }, ...more });
  assert.match((await go({ scope: 'a', memoryFile: join(repo, 'src/app.js') })).text, /수정 답: yes/);
  assert.equal(asked, 0);
  assert.match((await go({ scope: 'b' })).text, /수정 답: no/);
  assert.equal(asked, 1);
  const file = join(repo, 'src/app.js');
  assert.match((await go({ scope: 'c', memoryFile: file, prompt: '수정 승인' })).text, /수정 답: no/, '무엇을 적는지 알리지 않으면 물음');
  assert.equal(asked, 2);
  // 다른 구성원의 지침이 든 차례가 돈 프로세스는 그 뒤에도 물어요(뒷일의 요청이 어느 차례의 것인지 가를 수 없음, 정함 155)
  let given = file;
  assert.match((await go({ scope: 'd', memoryFile: () => given })).text, /수정 답: yes/);
  given = '';
  assert.match((await go({ scope: 'd', memoryFile: () => given, prompt: '말만' })).text, /./);
  given = file;
  assert.match((await go({ scope: 'd', memoryFile: () => given })).text, /수정 답: no/);
  assert.equal(asked, 3);
  assert.match((await go({ scope: 'e', memoryFile: () => given })).text, /수정 답: yes/, '새 프로세스');
});

test('ACP 계획 모드: 그 파일 고침도 물어요(Claude 와 같음). 보통 모드로 돌아오면 그 차례부터 묻지 않아요', async (t) => {
  const { repo } = place(t);
  mkdirSync(join(repo, 'src'));
  const file = join(repo, 'src/app.js');
  for (const [shape, plan, normal] of [['antigravity', { mode: 'plan' }, { mode: 'default' }], ['gemini', null, { mode: 'default' }], ['opencode2', { mode: 'plan' }, { mode: 'build' }], ['goose', { mode: 'chat' }, { mode: 'approve' }]]) {
    const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url))], { cwd, env: { ...process.env, FAKE_ACP_SHAPE: shape }, stdio: ['pipe', 'pipe', 'pipe'] }) });
    t.after(() => pool.closeAll());
    let asked = 0;
    const go = (config) => pool.run({ agent: 'kiro', cwd: repo, scope: 'a', prompt: '내용 수정 승인', approval: '', config, memoryFile: file, askApproval: async () => { asked += 1; return 'deny'; } });
    if (plan) { assert.match((await go(plan)).text, /수정 답: no/, shape); assert.equal(asked, 1, shape); }
    assert.match((await go(normal)).text, /수정 답: yes/, shape);
    assert.equal(asked, plan ? 1 : 0, shape);
  }
  const mode = (current, name = current) => [{ id: 'mode', category: 'mode', kind: 'mode', current, options: [{ value: current, name }] }];
  for (const [settings, want] of [[mode('plan'), true], [mode('x', 'Plan mode'), true], [mode('read-only'), true], [mode('chat'), true], [mode('default'), false], [mode('planner-off', 'x'), true], [[{ id: 'model', category: 'model', kind: 'model', current: 'plan-1', options: [] }], false], [[], false], [null, false]]) {
    assert.equal(planningNow(settings), want, JSON.stringify(settings));
  }
});

test('이 길로 넘겨요: 채널 작업은 그 플랫폼의 진입 파일(없으면 WORK.md), 작업 공간이 없으면 없음', async () => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const of = (ws, ai) => Orchestrator.prototype.memoryFileOf.call({ workspaces: { get: () => ws }, workspaceMemory: { workPath: (w) => `${w.home}/WORK.md` } }, 3, ai);
  const ws = { home: '/a/room-3', memory: { entries: { claude: { method: 'parent', path: '/a/room-3/CLAUDE.md' }, amp: { method: 'prompt', path: '' } } } };
  assert.deepEqual([of(ws, 'claude'), of(ws, 'amp'), of(ws, 'codex'), of(null, 'claude'), of({ home: '/a' }, 'claude')], ['/a/room-3/CLAUDE.md', '/a/room-3/WORK.md', '', '', '']);
  const src = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.equal(src.split("...(mode === 'chat' ? { memoryFile } : {})").length, 4, '세 실행부에 고칠 때마다 다시 보는 함수로(정함 155, 실제 흐름은 flowWorkspaceReview.test.mjs)');
});
