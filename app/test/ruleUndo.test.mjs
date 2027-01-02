// [항상 승인] 뒤의 [되돌리기]: 앱이 기억한 것과 Claude 규칙을 실제로 지우고, 지울 수 없는 것에는 단추가 없어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asksAgain, claudeRuleUndo, dropAllow, projectRoots, regrant, ruleHits, ruleNames, undoableUpdates } from '../electron/ai/ruleUndo.mjs';
import { ApprovalUndo } from '../electron/approvalUndo.mjs';
import { chatPreToolUse } from '../electron/ai/claude.mjs';
import { Orchestrator } from '../electron/orchestrator.mjs';

const root = mkdtempSync(join(tmpdir(), 'rule-undo-'));
after(() => rmSync(root, { recursive: true, force: true }));
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
let seq = 0;
const project = (allow, file = 'settings.local.json', extra = {}) => {
  const cwd = join(root, `p${++seq}`);
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  const at = join(cwd, '.claude', file);
  if (allow) writeFileSync(at, JSON.stringify({ ...extra, permissions: { ...extra.permissions, allow } }));
  return { cwd, at, configDir: join(cwd, 'home') };
};
const add = (rules, destination = 'localSettings') => [{ type: 'addRules', behavior: 'allow', destination, rules }];
const npm = { toolName: 'Bash', ruleContent: 'npm test:*' };

test('이 폴더에 저장한 규칙: 그때 더한 것만 빼고 다른 설정과 전부터 있던 규칙은 그대로', () => {
  const { cwd, at, configDir } = project(['Read(~/x)'], 'settings.local.json', { env: { A: '1' }, permissions: { deny: ['Bash(rm:*)'] } });
  const memory = new Set();
  const undo = claudeRuleUndo({ memory, updates: add([npm, { toolName: 'Read', ruleContent: '~/x' }]), cwd, configDir });
  // Claude Code 가 저장한 뒤
  writeFileSync(at, JSON.stringify({ env: { A: '1' }, permissions: { deny: ['Bash(rm:*)'], allow: ['Read(~/x)', 'Bash(npm test:*)', 'WebSearch'] } }), { mode: 0o600 });
  undo();
  assert.deepEqual(JSON.parse(readFileSync(at, 'utf8')), { env: { A: '1' }, permissions: { deny: ['Bash(rm:*)'], allow: ['Read(~/x)', 'WebSearch'] } });
  assert.equal(asksAgain(memory, 'Bash', { command: 'npm test -- a' }, { cwd }), true, '열린 세션에서도 바로 다시 물음');
  assert.throws(undo, (e) => e.code === 'rule_undo', '더 지울 것이 없으면 지웠다고 하지 않음');
});

test('내 설정·worktree 의 본 저장소·링크된 설정 파일도 찾아 지우고, 링크와 권한은 그대로', () => {
  const user = project(null);
  mkdirSync(user.configDir, { recursive: true });
  const target = join(user.cwd, 'dotfiles.json');
  writeFileSync(target, JSON.stringify({ permissions: { allow: [] } }), { mode: 0o600 });
  symlinkSync(target, join(user.configDir, 'settings.json'));
  const undoUser = claudeRuleUndo({ memory: new Set(), updates: add([npm], 'userSettings'), cwd: user.cwd, configDir: user.configDir });
  writeFileSync(target, JSON.stringify({ permissions: { allow: ['Bash(npm test *)'] } }));
  undoUser();
  assert.deepEqual(JSON.parse(readFileSync(target, 'utf8')).permissions.allow, [], '"npm test *" 로 적혀도 같은 규칙');
  assert.ok(lstatSync(join(user.configDir, 'settings.json')).isSymbolicLink());
  assert.equal(statSync(target).mode & 0o777, 0o600);

  const main = project([]);
  mkdirSync(join(main.cwd, '.git', 'worktrees', 'w'), { recursive: true });
  const tree = join(root, 'tree');
  mkdirSync(join(tree, 'src'), { recursive: true });
  writeFileSync(join(tree, '.git'), `gitdir: ${join(main.cwd, '.git', 'worktrees', 'w')}\n`);
  assert.deepEqual(projectRoots(join(tree, 'src')), [join(tree, 'src'), tree, main.cwd]);
  const undoTree = claudeRuleUndo({ memory: new Set(), updates: add([npm]), cwd: join(tree, 'src'), configDir: main.configDir });
  writeFileSync(main.at, JSON.stringify({ permissions: { allow: ['Bash(npm test:*)'] } }));
  undoTree();
  assert.deepEqual(JSON.parse(readFileSync(main.at, 'utf8')).permissions.allow, []);
});

test('파일에서 찾지 못하면 까닭을 말하고, 그래도 이 대화에서는 다시 물어요. 깨진 설정 파일은 건드리지 않아요', () => {
  const { cwd, at, configDir } = project(null);
  writeFileSync(at, '{ "permissions": { "allow": ["Bash(npm test:*)"] } // 메모\n}');
  const memory = new Set();
  const undo = claudeRuleUndo({ memory, updates: add([npm]), cwd, configDir });
  assert.throws(undo, (e) => e.code === 'rule_undo' && e.local === true && /설정 파일에서 삭제해 주세요/.test(e.message));
  assert.match(readFileSync(at, 'utf8'), /메모/);
  assert.equal(asksAgain(memory, 'Bash', { command: 'npm test' }, { cwd }), true);
  assert.equal(dropAllow(join(cwd, 'none.json'), () => true), 0);
  assert.equal(existsSync(join(cwd, 'none.json')), false);
});

test('이 작업만(session): 파일 없이 바로 되돌리고, 다시 [항상 승인]하면 되돌린 표시가 풀려요', () => {
  const { cwd, configDir } = project(null);
  const memory = new Set();
  const updates = add([npm], 'session');
  claudeRuleUndo({ memory, updates, cwd, configDir })();
  assert.equal(asksAgain(memory, 'Bash', { command: 'cd a && npm test' }, { cwd }), true);
  assert.equal(asksAgain(memory, 'Bash', { command: 'npm run build' }, { cwd }), false);
  assert.equal(asksAgain(memory, 'Bash', { command: 'npm test' }, { cwd, mode: 'bypassPermissions' }), false, '묻지 않기로 바꿨으면 그 방식대로');
  assert.equal(asksAgain(new Set(), 'Bash', { command: 'npm test' }, { cwd }), false, '다른 대화');
  regrant(memory, updates);
  assert.equal(asksAgain(memory, 'Bash', { command: 'npm test' }, { cwd }), false);
});

test('되돌릴 수 없는 저장에는 [되돌리기]를 주지 않아요', () => {
  const memory = new Set();
  assert.equal(undoableUpdates([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]), false);
  assert.equal(undoableUpdates([...add([npm]), { type: 'addDirectories', directories: ['/x'], destination: 'session' }]), false);
  assert.equal(undoableUpdates(add([npm], 'cliArg')), false);
  assert.equal(claudeRuleUndo({ memory, updates: [], cwd: root }), null);
  assert.equal(claudeRuleUndo({ memory, updates: [{ type: 'addRules', behavior: 'deny', rules: [npm], destination: 'session' }], cwd: root }), null);
  // Codex 의 세션 승인·규칙과 ACP 의 [계속 허락]은 플랫폼이 기억해 지울 길이 없음
  assert.doesNotMatch(read('electron/ai/codex.mjs'), /undoFor/);
  assert.match(read('electron/ai/acp.mjs'), /undoFor: \(x\) => \(x === 'room' \? \(\) => \{ a\.sameOk\?\.delete\(same\); \} : null\)/);
});

test('규칙에 맞는 호출 가리기: 파일은 같은 갈래의 도구와 경로로, 웹은 도메인으로, MCP 는 서버 전체도', () => {
  const cwd = '/w/proj';
  const hit = (toolName, ruleContent, tool, input) => ruleHits({ toolName, ruleContent }, tool, input, cwd);
  assert.equal(hit('Edit', '/src/**', 'Write', { file_path: '/w/proj/src/a.js' }), true);
  assert.equal(hit('Edit', '/src/**', 'Write', { file_path: '/w/proj/docs/a.md' }), false);
  assert.equal(hit('Read', '//etc/**', 'Read', { file_path: '/etc/hosts' }), true);
  assert.equal(hit('Read', '//etc/**', 'Read', { file_path: '/w/proj/a.js' }), false, '되돌린 뒤 폴더 안 읽기까지 묻지 않게');
  assert.equal(hit('Read', '//etc/**', 'Grep', { pattern: 'x' }), false);
  assert.equal(hit('Edit', undefined, 'MultiEdit', { file_path: 'a' }), true);
  assert.equal(hit('WebFetch', 'domain:example.com', 'WebFetch', { url: 'https://api.example.com/x' }), true);
  assert.equal(hit('WebFetch', 'domain:example.com', 'WebFetch', { url: 'https://notexample.com' }), false);
  assert.equal(hit('mcp__linear', undefined, 'mcp__linear__list', {}), true);
  assert.equal(hit('mcp__linear__list', undefined, 'mcp__linear__delete', {}), false);
  assert.equal(hit('Bash', '*', 'Bash', { command: 'ls' }), true);
  assert.ok(ruleNames({ toolName: 'Bash', ruleContent: 'echo (a)' }).includes('Bash(echo \\(a\\))'));
});

test('훅: 되돌린 규칙에 맞는 호출은 열린 세션이 허용하더라도 도구가 돌기 전에 묻고, 오류가 나면 거절', async () => {
  const asked = [];
  const hook = (answer, again) => chatPreToolUse({ cwd: root, guard: false, again, approve: async (name, input, s, server, outside, source) => { asked.push([name, source]); if (answer === 'throw') throw new Error('x'); return answer; } });
  const call = { tool_name: 'Bash', tool_input: { command: 'npm test' }, permission_mode: 'default' };
  const decision = (r) => r.hookSpecificOutput?.permissionDecision || (r.continue ? 'continue' : '');
  assert.equal(decision(await hook(true, () => false)(call, 'a', {})), 'continue');
  assert.equal(asked.length, 0);
  assert.equal(decision(await hook(true, () => true)(call, 'b', {})), 'allow');
  assert.equal(decision(await hook(false, () => true)(call, 'c', {})), 'deny');
  assert.equal(decision(await hook('throw', () => true)(call, 'd', {})), 'deny');
  assert.deepEqual(asked[0], ['Bash', 'claude'], '보호 목록이 아니라 보통 승인으로');
  const src = read('electron/ai/claude.mjs');
  assert.equal((src.match(/again: askAgainOf\(roomAllowed, cwd\)/g) || []).length, 3, '한 번 도는 실행·열어 둔 세션·차례 사이 모두');
});

test('목록: 되돌리면 단추가 사라지고 기록은 앱을 다시 켜도 남아요. 못 지우면 단추를 남김', async () => {
  let saved = [];
  let changes = 0;
  let n = 0;
  const make = () => new ApprovalUndo({ load: () => saved, save: (x) => { saved = x; }, changed: () => { changes++; }, token: () => `t${++n}` });
  const list = make();
  const ran = [];
  const a = list.add(7, () => ran.push('a'));
  const b = list.add(8, () => { throw new Error('못 지움'); });
  assert.deepEqual(list.view(), { live: [{ token: a, approvalId: 7, scope: null }, { token: b, approvalId: 8, scope: null }], undone: [] });
  assert.equal(await list.undo(a), true);
  assert.equal(await list.undo(a), false, '두 번 누르기');
  await assert.rejects(list.undo(b), /못 지움/);
  assert.deepEqual([ran, list.view().live.map((x) => x.token), saved], [['a'], [b], [a]]);
  assert.deepEqual(make().view(), { live: [], undone: [a] });
  list.clear();
  assert.deepEqual(list.view(), { live: [], undone: [a] });
  assert.equal(changes, 4);
});

test('대화의 승인 줄: 되돌릴 수 있는 답에만 번호가 붙고, 그 번호로 앱이 기억한 것이 지워져요', async () => {
  const patches = [];
  const allowed = new Set();
  const fake = (answer) => ({
    running: new Map(), live: { change() {}, flush() {}, patch: (s, id, part, x) => patches.push(x) }, progress() {},
    approvalUndo: new ApprovalUndo({ token: () => 'tok' }),
    askApproval: async (req) => { req.onRequest({ id: 5, tool: 'Bash' }); return answer; },
  });
  const run = async (answer) => {
    const self = fake(answer);
    const got = await Orchestrator.prototype.approvalFor.call(self, 'solo:claude:a', { streamId: 's', title: 'x', cwd: root, context: { kind: 'chat' } })({ tool: 'Bash', undoFor: (a) => (a === 'room' ? () => { allowed.delete('k'); } : null) });
    if (got === 'room') allowed.add('k');
    return self;
  };
  await run('once');
  assert.deepEqual(patches.at(-1), { state: 'once' });
  const self = await run('room');
  assert.deepEqual(patches.at(-1), { state: 'room', undo: 'tok' });
  assert.ok(allowed.has('k'));
  await self.approvalUndo.undo('tok');
  assert.equal(allowed.has('k'), false);
});

test('묻지 않게 됐다는 글: 규칙 이름의 "모두"·"All"은 문장에서 빼고 조사를 이름에 맞춰요', async () => {
  const { setLocale, t } = await import('../core/i18n/index.mjs');
  const { quietLabel } = await import('../src/lib/aiParts.js');
  const say = (locale, ruleLabel) => { setLocale(locale); try { const label = quietLabel({ state: 'rule', ruleLabel }); return [t('ai.permit.nowQuiet', { label }), t('ai.permit.askAgain', { label })]; } finally { setLocale('ko'); } };
  assert.deepEqual(say('ko', 'npm test로 시작하는 명령 모두'), ['이제 npm test로 시작하는 명령은 묻지 않아요', 'npm test로 시작하는 명령은 다시 물어봐요']);
  assert.deepEqual(say('en', 'All commands starting with npm test'), ["Won't ask about commands starting with npm test anymore", 'Will ask about commands starting with npm test again']);
  assert.equal(quietLabel({ state: 'once', ruleLabel: 'x' }), '');
});

test('이미 답한 요청: 폰이나 다른 창에서 먼저 답했으면 [항상 승인]이 먹은 것처럼 말하지 않고 "이미 답한 요청이에요"', async () => {
  const { answerApproval, sendAnswer } = await import('../src/lib/approvalUndo.js');
  const before = globalThis.window;
  const said = [];
  const toast = (text, _r, tone) => said.push([text, tone]);
  try {
    globalThis.window = { room: { respondApproval: async () => false, approvalUndos: async () => ({ live: [] }) } };
    for (const a of ['room', 'rule:session', 'once', 'deny']) await answerApproval({ id: 3, rule: { label: 'npm test' }, rememberLabel: 'x' }, a, toast);
    assert.deepEqual(said, Array(4).fill(['이미 답한 요청이에요', 'warning']));
    assert.equal(await sendAnswer(3, 'once'), false);
    said.length = 0;
    globalThis.window.room.respondApproval = async () => true;
    await answerApproval({ id: 3, rule: { label: 'npm test' } }, 'rule:session', toast);
    assert.match(said[0][0], /묻지 않아요$/);
    await answerApproval({ id: 3 }, 'once', toast);
    assert.equal(said.length, 1);
  } finally { globalThis.window = before; }
  assert.match(read('electron/main.mjs'), /if \(!pending\) return false;/);
  assert.doesNotMatch(read('src/components/AiParts.jsx'), /respondApproval\(/, '카드는 모두 sendAnswer 로 답해요');
  assert.match(read('src/lib/usePromptAnswer.js'), /respondApproval\(id, answer\) === false\) throw/);
});
