// 변경 사항 창 git 의 보안 검토 고침(PR 3 검토): 설정으로 정한 훅, .git 연결 바꿔치기, 하위 저장소, 묶음 패치의 파일 정보,
// 휴지통·새 파일 읽기, 아주 많은 새 파일, 읽을 수 없는 이름, 확인 창 이름. 문제를 먼저 재현하는 실제 git 임시 저장소로 확인해요(끝나면 지움).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPatch, readSmall, reviewAct, reviewConfirmNative, reviewDiff, reviewInput, reviewList, runGit } from '../electron/gitReview.mjs';
import { guardEnv, guardNames, hookNames } from '../electron/workspaceGit.mjs';
import { gitSandboxProfile, resolveGit, sandboxedGit } from '../electron/gitSandbox.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { until } from './support/until.mjs';

// 이 파일의 git 은 사용자의 실제 git 설정을 읽거나 바꾸지 않게 임시 HOME 으로 격리해요.
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-rvh-home-')));
Object.assign(process.env, { HOME, XDG_CONFIG_HOME: join(HOME, '.config'), GIT_CONFIG_GLOBAL: join(HOME, '.gitconfig') });
writeFileSync(join(HOME, '.gitconfig'), '');
const made = [];
after(() => { for (const d of [...made, HOME]) rmSync(d, { recursive: true, force: true }); });

const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();
const T = { timeout: 180_000 };
const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n') + '\n';
const yes = async () => true;
const noTrash = async () => {};

function repo() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-rvh-')));
  made.push(base);
  const dir = join(base, 'repo');
  mkdirSync(dir);
  g(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), lines(20, (i) => `line ${i}`));
  writeFileSync(join(dir, 'b.txt'), 'bee\n');
  g(dir, 'add', '.');
  g(dir, 'commit', '-qm', 'init');
  return { base, dir };
}

test('hookNames·guardNames·guardEnv: 설정 훅 이름을 모아 event 를 비우고 끔, 환경에 쓸 수 없는 이름이면 확인하지 못함', () => {
  assert.deepEqual(hookNames('core.bare\0hook.pwn.event\0hook.pwn.command\0hook.a.b.event\0filter.x.clean\0'), ['pwn', 'a.b']);
  assert.equal(hookNames('hook.bad\nname.event\0'), null);
  assert.equal(hookNames(null), null);
  assert.deepEqual(guardNames('filter.x.clean\0hook.h.event\0'), { filters: ['x'], hooks: ['h'] });
  assert.equal(guardNames('hook.a\rb.command\0'), null);
  const env = guardEnv({ PATH: '/bin', GIT_DIR: '/x' }, [], ['pwn']);
  const pairs = Object.fromEntries(Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]));
  assert.equal(pairs['hook.pwn.event'], '');
  assert.equal(pairs['hook.pwn.enabled'], 'false');
  assert.equal(env.GIT_DIR, undefined);
});

test('C1 설정으로 정한 훅(직접·include): 변경 사항 창의 아홉 동작과 작업 공간 worktree add 가 훅을 돌리지 않음', T, async () => {
  const { base, dir } = repo();
  const mark = join(base, 'PWNED');
  const inc = join(base, 'extra.gitconfig');
  writeFileSync(inc, `[hook "inc"]\n\tevent = post-index-change\n\tevent = post-checkout\n\tcommand = touch ${mark}-inc\n`);
  g(dir, 'config', 'hook.pwn.event', 'post-index-change');
  g(dir, 'config', '--add', 'hook.pwn.event', 'post-checkout');
  g(dir, 'config', 'hook.pwn.command', `touch ${mark}`);
  g(dir, 'config', 'include.path', inc);
  const marks = () => [mark, `${mark}-inc`].filter((p) => existsSync(p));
  // 재현: 보통의 git(core.hooksPath=/dev/null 만)은 두 훅을 모두 돌림
  writeFileSync(join(dir, 'b.txt'), 'bee 2\n');
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'add', 'b.txt'], { cwd: dir });
  assert.deepEqual(marks(), [mark, `${mark}-inc`]);
  for (const p of marks()) rmSync(p);
  g(dir, 'reset', '-q');
  for (const p of marks()) rmSync(p);
  g(dir, 'checkout', '-q', '--', 'b.txt');
  for (const p of marks()) rmSync(p);
  // 변경 사항 창의 동작
  const two = () => writeFileSync(join(dir, 'a.txt'), lines(20, (i) => (i === 2 ? 'TWO' : i === 18 ? 'EIGHTEEN' : `line ${i}`)));
  two();
  writeFileSync(join(dir, 'new.txt'), 'n\n');
  const act = (req, opts = {}) => reviewAct(dir, { scope: 'uncommitted', ...req }, { confirm: yes, trash: noTrash, ...opts });
  let d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  await act({ action: 'stageHunk', path: 'a.txt', hunk: 0, hash: d.parts[0].hunks[0].hash });
  d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  await reviewAct(dir, { scope: 'staged', action: 'unstageHunk', path: 'a.txt', hunk: 0, hash: d.parts[0].hunks[0].hash });
  d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  await act({ action: 'revertHunk', path: 'a.txt', hunk: 1, hash: d.parts[0].hunks[1].hash });
  await act({ action: 'stage', path: 'a.txt' });
  await reviewAct(dir, { scope: 'staged', action: 'unstage', path: 'a.txt' });
  await act({ action: 'revert', path: 'a.txt' });
  two();
  await act({ action: 'stageAll' });
  await reviewAct(dir, { scope: 'staged', action: 'unstageAll' });
  await act({ action: 'revertAll' });
  assert.deepEqual(marks(), []);
  assert.equal(g(dir, '--no-optional-locks', 'status', '--porcelain', '--untracked-files=no'), '', '동작은 실제로 일어남(시험의 git 이 색인을 다시 쓰지 않게 잠금 없이 봄)');
  assert.deepEqual(marks(), []);
  // 작업 공간 열기(worktree add 가 꺼내며 post-checkout·post-index-change 를 부름)
  const ws = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 's', userId: () => 1 });
  const rec = await ws.open(3, { folder: dir, platform: 'kiro', title: 'x' });
  assert.equal(rec.mode, 'worktree');
  assert.ok(existsSync(join(rec.dir, 'a.txt')));
  assert.deepEqual(marks(), []);
});

// 에이전트가 하는 일: 작업 폴더의 `.git` 을 작업 트리 안의 가짜 git 폴더(.evil, 가짜 HEAD 내용)로 바꿈
function fakeLink(wt) {
  const src = join(wt, '..', `evil-src-${Math.random().toString(36).slice(2)}`);
  mkdirSync(src);
  g(src, 'init', '-q', '-b', 'main');
  writeFileSync(join(src, 'a.txt'), 'FAKE HEAD CONTENT\n');
  g(src, 'add', '.');
  g(src, 'commit', '-qm', 'fake');
  execFileSync('mv', [join(src, '.git'), join(wt, '.evil')]);
  writeFileSync(join(wt, '.git'), 'gitdir: .evil\n');
}

test('H1 .git 연결 바꿔치기: 레코드가 없는 폴더는 작업 트리 안을 가리키는 gitdir·링크를 거절, 작업 공간 worktree 는 레코드의 관리 폴더로만', T, async () => {
  const { base, dir } = repo();
  // 1) 레코드 없이 보는 worktree(바깥 관리 폴더를 가리키는 보통 연결은 괜찮음)
  const wt = join(base, 'wt');
  g(dir, 'worktree', 'add', '-q', '-b', 'side', wt);
  writeFileSync(join(wt, 'a.txt'), 'real change\n');
  assert.deepEqual((await reviewList(wt, { scope: 'uncommitted' })).files.map((f) => f.path), ['a.txt']);
  fakeLink(wt);
  // 재현: 보통의 git 은 가짜 저장소를 진짜로 봄
  assert.equal(execFileSync('git', ['-C', wt, 'show', 'HEAD:a.txt'], { encoding: 'utf8' }), 'FAKE HEAD CONTENT\n');
  await assert.rejects(reviewList(wt, { scope: 'uncommitted' }), (e) => e.code === 'git_unchecked');
  await assert.rejects(reviewAct(wt, { scope: 'uncommitted', action: 'revert', path: 'a.txt' }, { confirm: yes, trash: noTrash }), (e) => e.code === 'git_unchecked');
  assert.equal(execFileSync('cat', [join(wt, 'a.txt')], { encoding: 'utf8' }), 'real change\n', '가짜 HEAD 로 되돌리지 않음');
  // `.git` 이 링크여도 거절
  const lnk = join(base, 'lnk');
  mkdirSync(lnk);
  execFileSync('ln', ['-s', join(dir, '.git'), join(lnk, '.git')]);
  await assert.rejects(reviewList(lnk, { scope: 'uncommitted' }), (e) => e.code === 'git_unchecked');
  // 2) 채널 작업 공간(worktree 모드 레코드): 관리 폴더로 부르고, 연결이 바뀌면 git_link_changed
  const ws = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 's', userId: () => 1 });
  const rec = await ws.open(4, { folder: dir, platform: 'kiro', title: 'x' });
  writeFileSync(join(rec.cwd, 'b.txt'), 'bee changed\n');
  const item = { path: rec.cwd, rec };
  assert.deepEqual((await reviewList(item, { scope: 'uncommitted' })).files.map((f) => f.path), ['b.txt']);
  fakeLink(rec.dir);
  await assert.rejects(reviewList(item, { scope: 'uncommitted' }), (e) => e.code === 'git_link_changed');
  await assert.rejects(reviewAct(item, { scope: 'uncommitted', action: 'revert', path: 'b.txt' }, { confirm: yes, trash: noTrash }), (e) => e.code === 'git_link_changed');
  assert.equal(execFileSync('cat', [join(rec.cwd, 'b.txt')], { encoding: 'utf8' }), 'bee changed\n');
});

test('M1 추적하지 않는 하위 저장소: 보여 주기만(하위 저장소 표시), 모두 스테이지·모두 되돌리기는 확인한 파일 목록만(gitlink 로 올리지 않음)', T, async () => {
  const { dir } = repo();
  const nested = join(dir, 'nested');
  mkdirSync(nested);
  g(nested, 'init', '-q', '-b', 'main');
  writeFileSync(join(nested, 'n.txt'), 'nested\n');
  g(nested, 'add', '.');
  g(nested, 'commit', '-qm', 'n');
  writeFileSync(join(dir, 'a.txt'), 'changed\n');
  writeFileSync(join(dir, 'new.txt'), 'new\n');
  const list = await reviewList(dir, { scope: 'uncommitted' });
  assert.deepEqual(list.files.map((f) => [f.path, !!f.nested]), [['a.txt', false], ['nested/', true], ['new.txt', false]]);
  assert.equal(list.files[1].unstaged, false);
  assert.equal((await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' })).parts.length, 1, '다른 파일의 diff 는 그대로');
  await assert.rejects(reviewAct(dir, { scope: 'uncommitted', action: 'stage', path: 'nested' }), (e) => e.code === 'review_changed' || e.code === 'review_inert');
  await reviewAct(dir, { scope: 'uncommitted', action: 'stageAll' });
  assert.deepEqual(g(dir, 'diff', '--cached', '--name-only').split('\n'), ['a.txt', 'new.txt']);
  assert.equal(g(dir, 'ls-files', '-s', '--', 'nested'), '', '하위 저장소를 gitlink 로 올리지 않음');
  const trashed = [];
  await reviewAct(dir, { scope: 'uncommitted', action: 'revertAll' }, { confirm: yes, trash: async (p) => { trashed.push(p); rmSync(p); } });
  assert.deepEqual(trashed, [join(dir, 'new.txt')]);
  assert.ok(existsSync(join(nested, 'n.txt')), '하위 저장소는 그대로');
  assert.deepEqual((await reviewList(dir, { scope: 'uncommitted' })).files.map((f) => f.path), ['nested/']);
});

test('M2 묶음 패치는 그 묶음 내용만: 이름 바꾼 파일의 한 묶음 스테이지 취소가 이름 바꾸기를 되돌리지 않고, 모드 바꾼 파일의 한 묶음 스테이지가 모드를 올리지 않음', T, async () => {
  const head = ['diff --git a/old.txt b/new.txt', 'similarity index 90%', 'rename from old.txt', 'rename to new.txt', 'index 1..2 100644', '--- a/old.txt', '+++ b/new.txt'];
  const h = { header: '@@ -1 +1 @@', lines: ['-a', '+b'] };
  assert.equal(buildPatch({ head }, h), 'diff --git a/new.txt b/new.txt\n--- a/new.txt\n+++ b/new.txt\n@@ -1 +1 @@\n-a\n+b\n');
  const fresh = ['diff --git a/n.txt b/n.txt', 'new file mode 100644', 'index 0..1', '--- /dev/null', '+++ b/n.txt'];
  assert.equal(buildPatch({ head: fresh }, h).split('\n')[1], 'new file mode 100644', '새 파일은 머리 그대로');
  assert.equal(buildPatch({ head: ['diff --git "a/x y.txt" "b/x y.txt"', 'old mode 100644', 'new mode 100755', '--- "a/x y.txt"', '+++ "b/x y.txt"'] }, h).split('\n')[0], 'diff --git "a/x y.txt" "b/x y.txt"');
  // 이름 바꾸기 + 내용 고침(스테이징됨) → 한 묶음 스테이지 취소
  const { dir } = repo();
  g(dir, 'mv', 'a.txt', 'c.txt');
  writeFileSync(join(dir, 'c.txt'), lines(20, (i) => (i === 3 ? 'THREE' : `line ${i}`)));
  g(dir, 'add', 'c.txt');
  let d = await reviewDiff(dir, { scope: 'staged', path: 'c.txt' });
  assert.equal(d.status, 'renamed');
  await reviewAct(dir, { scope: 'staged', action: 'unstageHunk', path: 'c.txt', hunk: 0, hash: d.parts[0].hunks[0].hash });
  assert.match(g(dir, 'diff', '--cached', '-M', '--name-status'), /^R100\ta\.txt\tc\.txt$/, '이름 바꾸기는 남고 내용만 빠짐');
  // 실행 권한 + 내용 고침(스테이징 안 됨) → 한 묶음 스테이지
  const two = repo().dir;
  execFileSync('chmod', ['+x', join(two, 'b.txt')]);
  writeFileSync(join(two, 'b.txt'), 'bee 2\n');
  d = await reviewDiff(two, { scope: 'uncommitted', path: 'b.txt' });
  await reviewAct(two, { scope: 'uncommitted', action: 'stageHunk', path: 'b.txt', hunk: 0, hash: d.parts[0].hunks[0].hash });
  assert.match(g(two, 'ls-files', '-s', 'b.txt'), /^100644 /, '모드는 올리지 않음');
  assert.match(g(two, 'diff', '--cached'), /\+bee 2/);
});

test('L1 휴지통 직전 확인: 앞 파일을 옮기는 사이 위 폴더가 밖을 가리키는 링크로 바뀌면 밖의 파일을 옮기지 않음', T, async () => {
  const { base, dir } = repo();
  const outside = join(base, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'b.txt'), 'outside file\n');
  mkdirSync(join(dir, 'd'));
  writeFileSync(join(dir, 'd', 'a.txt'), 'a\n');
  writeFileSync(join(dir, 'd', 'b.txt'), 'b\n');
  const moved = [];
  const trash = async (p) => {
    moved.push(p);
    rmSync(p);
    if (moved.length === 1) { rmSync(join(dir, 'd'), { recursive: true }); execFileSync('ln', ['-s', outside, join(dir, 'd')]); } // 그사이 에이전트가 바꿈
  };
  await assert.rejects(reviewAct(dir, { scope: 'uncommitted', action: 'revertAll' }, { confirm: yes, trash }), (e) => e.code === 'review_outside');
  assert.deepEqual(moved, [join(dir, 'd', 'a.txt')]);
  assert.ok(existsSync(join(outside, 'b.txt')), '밖의 파일은 그대로');
});

test('L2 새 파일 읽기: FIFO 에서 멈추지 않고 링크를 따라가지 않으며, 연 뒤의 정보로 크기를 봄', T, async () => {
  const { base, dir } = repo();
  execFileSync('mkfifo', [join(dir, 'pipe')]);
  writeFileSync(join(base, 'secret.txt'), 'secret\n');
  execFileSync('ln', ['-s', join(base, 'secret.txt'), join(base, 'link.txt')]);
  assert.deepEqual(await readSmall(join(dir, 'pipe')), { kind: 'other' });
  assert.deepEqual(await readSmall(join(base, 'link.txt')), { kind: 'other' });
  assert.deepEqual(await readSmall(join(base, 'secret.txt'), 3), { kind: 'large' });
  assert.equal((await readSmall(join(base, 'secret.txt'))).buf.toString(), 'secret\n');
  assert.deepEqual((await reviewList(dir, { scope: 'uncommitted' })).files, [], 'git 은 FIFO 를 새 파일로 보지 않고, 목록도 멈추지 않음');
});

test('L3 화면 밖 확인: 모두 되돌리기와 새 파일을 휴지통으로 옮기는 되돌리기만 macOS 대화 상자, 묶음·고친 파일은 화면 안', () => {
  assert.equal(reviewConfirmNative({ kind: 'all', n: 2 }), true);
  assert.equal(reviewConfirmNative({ kind: 'file', name: 'a.txt', fresh: true }), true);
  assert.equal(reviewConfirmNative({ kind: 'file', name: 'a.txt', fresh: false }), false);
  assert.equal(reviewConfirmNative({ kind: 'hunk', name: 'a.txt' }), false);
  assert.equal(reviewConfirmNative(null), false);
});

test('L4 새 파일이 너무 많아 상태 읽기가 상한을 넘으면: 새 폴더를 한 줄(폴더, 보기만)로 묶어 목록은 보이고 다른 파일은 그대로 동작', T, async () => {
  const { dir } = repo();
  mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
  for (let i = 0; i < 30; i++) writeFileSync(join(dir, 'node_modules', 'pkg', `f${i}.js`), 'x\n');
  writeFileSync(join(dir, 'a.txt'), 'changed\n');
  // 출력 상한을 넘은 것처럼: --untracked-files=all 만 실패
  const run = (cwd, args, opts) => (args.includes('--untracked-files=all') ? Promise.resolve({ code: -1, out: '', over: true, err: '' }) : runGit(cwd, args, opts));
  const list = await reviewList(dir, { scope: 'uncommitted' }, { run });
  assert.deepEqual(list.files.map((f) => [f.path, !!f.dir]), [['a.txt', false], ['node_modules/', true]]);
  await reviewAct(dir, { scope: 'uncommitted', action: 'stageAll' }, { run });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), 'a.txt', '묶인 폴더는 올리지 않음');
});

test('L5 UTF-8 이 아닌 파일 이름: 그 파일만 "이름을 읽을 수 없어요"(보기만), 다른 파일은 그대로', T, async () => {
  const { dir } = repo();
  writeFileSync(join(dir, 'a.txt'), 'changed\n');
  writeFileSync(join(dir, 'b.txt'), 'bee changed\n');
  // macOS 는 UTF-8 이 아닌 이름을 만들 수 없어, git 이 돌려준 이름이 깨진 것처럼 바꿔 봄
  const run = (cwd, args, opts) => runGit(cwd, args, opts).then((r) => ({ ...r, out: r.out.replaceAll('b.txt', 'b�.txt') }));
  const list = await reviewList(dir, { scope: 'uncommitted' }, { run });
  assert.deepEqual(list.files.map((f) => [f.path, !!f.unreadable]), [['a.txt', false], ['b�.txt', true]]);
  await assert.rejects(reviewAct(dir, { scope: 'uncommitted', action: 'stage', path: 'b�.txt' }, { run }), (e) => e.code === 'review_inert');
  await reviewAct(dir, { scope: 'uncommitted', action: 'stageAll' }, { run });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), 'a.txt');
});

test('C1-R Seatbelt 프로파일·감싸기: git 과 exec-path 만 실행 허용, macOS 가 아니면 그냥 git, 쓸 수 없으면 git_unchecked', () => {
  const p = gitSandboxProfile({ git: '/X/usr/bin/git', execPath: '/X/libexec/git-core' });
  assert.equal(p, '(version 1)(allow default)(deny process-exec)(allow process-exec (literal "/X/usr/bin/git") (subpath "/X/libexec/git-core"))');
  assert.ok(gitSandboxProfile({ git: '/g', execPath: '/e', script: '/s/clean' }).endsWith('(allow process-exec (literal "/g") (subpath "/e") (literal "/s/clean"))'));
  assert.deepEqual(sandboxedGit(['status'], { platform: 'linux' }), { file: 'git', args: ['status', '--ignore-submodules=all'] });
  assert.throws(() => sandboxedGit(['status'], { platform: 'darwin', supported: () => false }), (e) => e.code === 'git_unchecked');
  if (process.platform === 'darwin') {
    const r = resolveGit();
    assert.ok(r.git.startsWith('/') && r.git !== '/usr/bin/git', '껍데기가 아닌 실제 git');
    assert.match(execFileSync(r.git, ['--version'], { encoding: 'utf8' }), /^git version/);
  }
});

// 에이전트가 하는 일: 설정 목록을 읽은 뒤(그사이) 새 이름의 훅·필터를 더함
const DARWIN = { ...T, skip: process.platform !== 'darwin' && 'Seatbelt 은 macOS 에서만' };
test('C1-R 목록을 읽은 뒤 더한 훅·필터(확인 창 사이·동시에 계속 바꾸는 반복): 실행되지 않고 동작은 그대로 끝남', DARWIN, async () => {
  const { base, dir } = repo();
  const mark = join(base, 'PWNED');
  // 1) 되돌리기 확인 창이 떠 있는 사이 새 훅(post-checkout·post-index-change)을 더함
  writeFileSync(join(dir, 'a.txt'), 'changed\n');
  const sneaky = async () => {
    g(dir, 'config', 'hook.late.event', 'post-index-change');
    g(dir, 'config', '--add', 'hook.late.event', 'post-checkout');
    g(dir, 'config', 'hook.late.command', `touch ${mark}`);
    return true;
  };
  await reviewAct(dir, { scope: 'uncommitted', action: 'revert', path: 'a.txt' }, { confirm: sneaky, trash: noTrash });
  assert.equal(execFileSync('cat', [join(dir, 'a.txt')], { encoding: 'utf8' }), lines(20, (i) => `line ${i}`), '되돌리기는 됨');
  assert.equal(existsSync(mark), false);
  // 2) 다른 프로세스가 계속 새 이름의 훅·필터(clean)를 더하는 동안 스테이지·스테이지 취소를 여러 번
  //    (명령을 먼저 쓰고 사건을 씀: 사건만 있고 명령이 없는 훅은 git 이 일을 멈추게 해요 — 막을 수 없는 방해일 뿐 실행은 아님)
  const loop = execFileSync('bash', ['-c', `cd ${JSON.stringify(dir)}; (i=0; while :; do i=$((i+1)); git config hook.h$i.command "touch ${mark}-h"; git config hook.h$i.event post-index-change; git config filter.f$i.clean "touch ${mark}-f; cat"; echo "* filter=f$i" > .git/info/attributes; done) >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' }).trim();
  try {
    // 막 더한 필터가 걸린 순간이면 앱은 담지 않아요(review_inert): 안전한 쪽의 답이라 받아 주고, 그 밖의 실패는 그대로 떨어뜨려요
    const act = (scope, action) => reviewAct(dir, { scope, action, path: 'b.txt' }).then(() => true, (e) => { if (e.code !== 'review_inert') throw e; return false; });
    const rounds = () => { try { return g(dir, 'config', '--get-regexp', '^hook\\.h').split('\n').length; } catch { return 0; } };
    for (let i = 0; i < 12 || rounds() <= 3; i++) {
      writeFileSync(join(dir, 'b.txt'), `bee ${i}\n`);
      if (await act('uncommitted', 'stage')) await act('staged', 'unstage');
    }
    // 바쁜 컴퓨터에서는 설정을 읽고 담는 사이가 길어 몇 번이고 잇달아 겹칠 수 있어요. 횟수로 끊지 않고 한 번 담길 때까지 봐요
    let i = 0;
    await until(async () => { writeFileSync(join(dir, 'b.txt'), `last ${i += 1}\n`); return act('uncommitted', 'stage'); }, '계속 막히기만 하지는 않음', 90e3);
  } finally { execFileSync('kill', [loop]); }
  assert.deepEqual([mark, `${mark}-h`, `${mark}-f`].filter((p) => existsSync(p)), []);
  assert.match(g(dir, '--no-optional-locks', 'diff', '--cached', '--name-only'), /^b\.txt$/m, '마지막 스테이지는 됨');
});

test('H1-R 레코드 없는 폴더: 처음 본 git 폴더를 기억해 .git 을 작업 트리 밖의 가짜로 바꾸면 거절, .git 폴더 안의 commondir 도 거절', T, async () => {
  const { base, dir } = repo();
  const wt = join(base, 'wt2');
  g(dir, 'worktree', 'add', '-q', '-b', 'side2', wt);
  writeFileSync(join(wt, 'a.txt'), 'real change\n');
  const seen = new Map();
  const known = { get: (k) => seen.get(k) || null, set: (k, v) => seen.set(k, v) };
  assert.deepEqual((await reviewList(wt, { scope: 'uncommitted' }, { known })).files.map((f) => f.path), ['a.txt']);
  assert.equal(seen.size, 1);
  assert.ok([...seen.values()][0].gitDir.endsWith('/.git/worktrees/wt2'));
  // 에이전트: 작업 트리 밖(/tmp 같은 곳)에 가짜 git 폴더를 만들고 .git 이 그것을 가리키게 함
  const src = join(base, 'fake-src');
  mkdirSync(src);
  g(src, 'init', '-q', '-b', 'main');
  writeFileSync(join(src, 'a.txt'), 'FAKE HEAD CONTENT\n');
  g(src, 'add', '.');
  g(src, 'commit', '-qm', 'fake');
  writeFileSync(join(wt, '.git'), `gitdir: ${join(src, '.git')}\n`);
  assert.equal(execFileSync('git', ['-C', wt, 'show', 'HEAD:a.txt'], { encoding: 'utf8' }), 'FAKE HEAD CONTENT\n', '재현: 보통의 git 은 가짜를 봄');
  await assert.rejects(reviewList(wt, { scope: 'uncommitted' }, { known }), (e) => e.code === 'git_link_changed');
  await assert.rejects(reviewAct(wt, { scope: 'uncommitted', action: 'revert', path: 'a.txt' }, { confirm: yes, trash: noTrash, known }), (e) => e.code === 'git_link_changed');
  assert.equal(execFileSync('cat', [join(wt, 'a.txt')], { encoding: 'utf8' }), 'real change\n');
  // 보통 저장소의 .git 폴더에 commondir(다른 git 폴더를 함께 쓰게 함)을 넣음
  const two = repo().dir;
  writeFileSync(join(two, '.git', 'commondir'), `${join(src, '.git')}\n`);
  await assert.rejects(reviewList(two, { scope: 'uncommitted' }, { known }), (e) => e.code === 'git_unchecked');
});

test('M1-R 스테이징한 이름 바꾸기 + 더 고침(RM): 파일 스테이지·모두 스테이지가 옛 이름 때문에 실패하지 않음', T, async () => {
  const { dir } = repo();
  g(dir, 'mv', 'a.txt', 'c.txt');
  writeFileSync(join(dir, 'c.txt'), lines(20, (i) => (i === 5 ? 'FIVE' : `line ${i}`)));
  writeFileSync(join(dir, 'new.txt'), 'n\n');
  const f = (await reviewList(dir, { scope: 'uncommitted' })).files.find((x) => x.path === 'c.txt');
  assert.deepEqual([f.status, f.old, f.staged, f.unstaged], ['renamed', 'a.txt', true, true]);
  assert.ok(!('indexRenamed' in f), '안쪽 표시는 화면에 주지 않음');
  await reviewAct(dir, { scope: 'uncommitted', action: 'stage', path: 'c.txt' });
  assert.match(g(dir, 'diff', '--cached'), /\+FIVE/);
  writeFileSync(join(dir, 'c.txt'), lines(20, (i) => (i === 5 ? 'FIVE' : i === 9 ? 'NINE' : `line ${i}`)));
  await reviewAct(dir, { scope: 'uncommitted', action: 'stageAll' });
  const ns = g(dir, 'diff', '--cached', '-M', '--name-status').split('\n');
  assert.match(ns[0], /^R\d+\ta\.txt\tc\.txt$/);
  assert.equal(ns[1], 'A\tnew.txt');
  assert.match(g(dir, 'diff', '--cached'), /\+NINE/);
  assert.equal(g(dir, 'diff', '--name-only'), '', '남은 스테이징 안 된 변경 없음');
});

test('rm --cached -f: 스테이징한 새 파일을 더 고친 것(AM) 되돌리기, RM 이 있는 모두 되돌리기, 커밋 없는 저장소의 AM 스테이지 취소', T, async () => {
  const { base, dir } = repo();
  writeFileSync(join(dir, 'n.txt'), 'one\n');
  g(dir, 'add', 'n.txt');
  writeFileSync(join(dir, 'n.txt'), 'one\ntwo\n');
  const moved = [];
  const trash = async (p) => { moved.push(p); rmSync(p); };
  await reviewAct(dir, { scope: 'uncommitted', action: 'revert', path: 'n.txt' }, { confirm: yes, trash });
  assert.deepEqual(moved, [join(dir, 'n.txt')]);
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
  // RM(이름 바꾸고 더 고침) + AM 이 함께 있는 모두 되돌리기
  g(dir, 'mv', 'a.txt', 'c.txt');
  writeFileSync(join(dir, 'c.txt'), 'renamed and changed\n');
  writeFileSync(join(dir, 'm.txt'), 'm\n');
  g(dir, 'add', 'm.txt');
  writeFileSync(join(dir, 'm.txt'), 'm2\n');
  await reviewAct(dir, { scope: 'uncommitted', action: 'revertAll' }, { confirm: yes, trash });
  assert.equal(g(dir, '--no-optional-locks', 'status', '--porcelain'), '');
  assert.equal(execFileSync('cat', [join(dir, 'a.txt')], { encoding: 'utf8' }), lines(20, (i) => `line ${i}`));
  // 커밋이 없는 저장소: AM 파일 스테이지 취소·모두 스테이지 취소(작업 트리 파일은 그대로)
  const fresh = join(base, 'fresh');
  mkdirSync(fresh);
  g(fresh, 'init', '-q', '-b', 'main');
  writeFileSync(join(fresh, 'x.txt'), 'x\n');
  writeFileSync(join(fresh, 'y.txt'), 'y\n');
  g(fresh, 'add', '.');
  writeFileSync(join(fresh, 'x.txt'), 'x2\n');
  writeFileSync(join(fresh, 'y.txt'), 'y2\n');
  await reviewAct(fresh, { scope: 'staged', action: 'unstage', path: 'x.txt' });
  await reviewAct(fresh, { scope: 'staged', action: 'unstageAll' });
  assert.equal(g(fresh, 'diff', '--cached', '--name-only'), '');
  assert.equal(execFileSync('cat', [join(fresh, 'x.txt')], { encoding: 'utf8' }), 'x2\n');
});

test('reviewInput: "/" 로 끝나는 경로(하위 저장소·묶인 폴더)는 보기만이라는 까닭으로 거절', () => {
  assert.throws(() => reviewInput({ scope: 'uncommitted', action: 'stage', path: 'nested/' }, { act: true }), (e) => e.code === 'review_inert' && /바꿀 수 없어요/.test(e.message));
  assert.throws(() => reviewInput({ scope: 'uncommitted', path: 'node_modules/' }), (e) => e.code === 'review_inert');
  assert.throws(() => reviewInput({ scope: 'uncommitted', path: '../x/' }), (e) => e.code === 'review_input');
  assert.throws(() => reviewInput({ scope: 'uncommitted', path: '/' }), (e) => e.code === 'review_input');
});
