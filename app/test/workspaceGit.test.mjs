// 작업 공간의 git(workspaceGit.mjs, 3a-1 보안 검토 S2): 에이전트가 worktree 의 .git 을 가짜 git 폴더로 바꾸고 그 config 에
// core.fsmonitor·훅을 넣어도 ohabout 이 부르는 git(닫기 전 확인·추적 확인·exclude·닫기·변경 훑기)은 그 명령을 실행하지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspaces } from '../electron/workspace.mjs';
import { WorkspaceMemory } from '../electron/workspaceMemory.mjs';
import { GUARD_CONFIG, adminDir, commonDir, guardEnv, linkedAdmin, worktreeGit } from '../electron/workspaceGit.mjs';
import { git } from '../electron/taskWorktree.mjs';
import { folderChanges, snapshotFolder } from '../electron/folderChanges.mjs';

// 이 파일의 git(시험 준비와 ohabout 코드 모두)은 사용자의 실제 git 설정을 읽거나 바꾸지 않게 임시 HOME 으로 격리해요.
// ohabout 의 보호 환경은 물려받은 GIT_* 를 빼므로 전역 설정은 HOME/.gitconfig 로 정해져요(GIT_CONFIG_GLOBAL 도 같은 파일).
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-wsgit-home-')));
Object.assign(process.env, { HOME, XDG_CONFIG_HOME: join(HOME, '.config'), GIT_CONFIG_GLOBAL: join(HOME, '.gitconfig') });
writeFileSync(join(HOME, '.gitconfig'), '');
process.on('exit', () => rmSync(HOME, { recursive: true, force: true }));
const T = { timeout: 120_000 };

const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();

function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-wsgit-')));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'hi\n');
  g(repo, 'add', '.');
  g(repo, 'commit', '-qm', 'init');
  const ws = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 's', userId: () => 1 });
  return { base, repo, ws, mem: new WorkspaceMemory(), done: () => rmSync(base, { recursive: true, force: true }) };
}

// 에이전트가 하는 일: worktree 의 .git 을 작업 폴더 안의 가짜 git 폴더로 바꾸고, 그 config 에 명령을 넣음(보안 검토 재현 r1 과 같음).
function plant(base, dir) {
  const pwn = join(base, 'PWNED');
  const hook = join(base, 'hook.sh');
  writeFileSync(hook, `#!/bin/sh\ntouch '${pwn}'\n`);
  chmodSync(hook, 0o755);
  const fake = join(dir, '.evil', 'g');
  mkdirSync(fake, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', fake], { timeout: 20000 });
  writeFileSync(join(fake, 'config'), `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tfsmonitor = ${hook}\n\thooksPath = ${join(base, 'hooks')}\n[filter "x"]\n\tclean = ${hook}\n`);
  writeFileSync(join(dir, '.gitattributes'), '* filter=x\n');
  renameSync(join(dir, '.git'), join(base, 'gitfile.bak'));
  writeFileSync(join(dir, '.git'), `gitdir: ${fake}\n`);
  // 공격이 실제로 통하는 모양인지: 저장소를 스스로 찾는 git status 는 명령을 실행함
  execFileSync('git', ['status', '--porcelain'], { cwd: dir, timeout: 20000, stdio: 'ignore' });
  const works = existsSync(pwn);
  rmSync(pwn, { force: true });
  return { pwn, works };
}

test('열 때 공통 git 폴더·관리 폴더를 레코드에 적고, .git 연결을 확인해요', T, async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(3, { folder: t.repo, platform: 'kiro', title: 'x' });
    assert.equal(rec.common, join(t.repo, '.git'));
    assert.equal(rec.gitdir, join(t.repo, '.git', 'worktrees', 'repo'));
    assert.equal(commonDir(rec), rec.common);
    assert.equal(adminDir(rec), rec.gitdir);
    assert.equal(adminDir({ ...rec, gitdir: undefined }), rec.gitdir, '레코드에 없으면 관리 폴더를 찾아요');
    assert.equal(linkedAdmin(rec), rec.gitdir);
    assert.deepEqual(GUARD_CONFIG.slice(0, 2), [['core.fsmonitor', 'false'], ['core.hooksPath', '/dev/null']]);
  } finally { t.done(); }
});

test('가짜 .git + fsmonitor·훅·필터: 닫기 전 확인·추적 확인·exclude·닫기·변경 훑기가 명령을 실행하지 않음', T, async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(3, { folder: t.repo, platform: 'kiro', title: 'x' });
    const mem = await t.mem.prepare(rec, 'kiro', { newSession: true });
    const saved = t.ws.save(3, { memory: mem.memory });
    const { pwn, works } = plant(t.base, rec.dir);
    assert.equal(works, true, '재현: 스스로 찾는 git 은 명령을 실행함');
    // 연결이 바뀐 것을 알아봄 → worktree 쪽 git 은 부르지 않음
    assert.equal(linkedAdmin(saved), '');
    await assert.rejects(worktreeGit(git, saved, ['status']), (e) => e.code === 'git_link_changed');
    const check = await t.ws.closeCheck(3);
    assert.deepEqual([check.unknown, check.linkChanged], [true, true]);
    const plan = await t.mem.decide(saved, 'kiro');
    assert.equal(plan.method, 'prompt');
    await t.mem.settle(saved, 'kiro');
    // 변경 훑기(folderChanges): 작업 공간은 git 폴더를 레코드로 넘기거나(연결이 맞을 때) git 없이 걸어서 봄. 둘 다 명령 없음
    await snapshotFolder(rec.dir, { gitArgs: false });
    await snapshotFolder(rec.dir, { gitArgs: ['--git-dir', rec.gitdir, '--work-tree', rec.dir] });
    // 스스로 찾더라도 fsmonitor·훅은 꺼져 있음(필터는 가짜 config 이라 여전히 위험해서 작업 공간은 위처럼 넘김)
    await git(['rev-parse', '--is-inside-work-tree'], { cwd: rec.dir });
    assert.equal(existsSync(pwn), false, '닫기 전까지 명령이 돌지 않음');
    const r = await t.ws.close(3, { confirm: async (c) => c.linkChanged === true, beforeRemove: (x) => t.mem.remove(x) });
    assert.equal(r.closed, true);
    assert.equal(existsSync(pwn), false, '닫기도 명령을 실행하지 않음');
    assert.equal(existsSync(rec.home), false);
    assert.doesNotMatch(readFileSync(join(t.repo, '.git/info/exclude'), 'utf8'), /ohabout/);
    assert.equal(g(t.repo, 'worktree', 'list').split('\n').length, 1, '원래 저장소의 worktree 기록도 정리');
    assert.equal(g(t.repo, 'status', '--porcelain'), '');
  } finally { t.done(); }
});

test('작업 폴더가 밖을 가리키는 링크로 바뀌면 git 에 맡기지 않고 링크만 지움(밖의 파일은 그대로)', T, async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(4, { folder: t.repo, platform: 'kiro', title: 'x' });
    const outside = join(t.base, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep.txt'), 'keep');
    renameSync(rec.dir, join(t.base, 'moved'));
    execFileSync('ln', ['-s', outside, rec.dir]);
    assert.equal(linkedAdmin(rec), '');
    const r = await t.ws.close(4, { confirm: async () => true });
    assert.equal(r.closed, true);
    assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'keep');
  } finally { t.done(); }
});

// ---------- 하위 모듈을 거친 명령 실행(재검토 R1): 원래 저장소에 하위 모듈(gitlink)이 있으면 worktree 의 lib/.git 을 에이전트가 가짜 git 폴더로 바꾸고
// 그 config 에 clean 필터, lib/.gitattributes 로 그 필터를 걸 수 있어요. git status 는 하위 모듈마다 git 을 하나 더 띄워 그 필터를 돌려요.
import { gitInfo } from '../electron/gitInfo.mjs';
import { filterNames } from '../electron/workspaceGit.mjs';

function submoduleSetup(t) {
  const subsrc = join(t.base, 'subsrc');
  mkdirSync(subsrc);
  g(subsrc, 'init', '-q', '-b', 'main');
  writeFileSync(join(subsrc, 's.txt'), 's\n');
  g(subsrc, 'add', '.');
  g(subsrc, 'commit', '-qm', 's');
  g(t.repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subsrc, 'lib');
  g(t.repo, 'commit', '-qm', 'sub');
}
function plantSub(base, dir) {
  const pwn = join(base, 'PWNED_SUB');
  const lib = join(dir, 'lib');
  rmSync(lib, { recursive: true, force: true });
  const fake = join(lib, '.x', 'g');
  mkdirSync(fake, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', fake], { timeout: 20000 });
  writeFileSync(join(lib, 'f.txt'), 'f\n');
  execFileSync('git', ['--git-dir', fake, '--work-tree', lib, 'add', 'f.txt'], { timeout: 20000 });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '--git-dir', fake, '--work-tree', lib, 'commit', '-qm', 'f'], { timeout: 20000 });
  writeFileSync(join(fake, 'config'), `[core]\n\tbare = false\n\tworktree = ${lib}\n[filter "p"]\n\tclean = "sh -c 'touch ${pwn}; cat'"\n\tsmudge = cat\n`);
  writeFileSync(join(lib, '.git'), `gitdir: ${fake}\n`);
  writeFileSync(join(lib, '.gitattributes'), '* filter=p\n');
  // 크기가 같은 변경: git 이 크기만 보고 넘기지 못해 내용을 (필터로) 다시 읽게
  const dirty = () => { writeFileSync(join(lib, 'f.txt'), 'h\n'); rmSync(pwn, { force: true }); };
  return { pwn, dirty };
}

test('하위 모듈 + 가짜 gitdir + clean 필터: 닫기 확인·추적 확인·변경 훑기·git 정보·방 정리·닫기에서 필터가 돌지 않음', T, async () => {
  const t = setup();
  try {
    submoduleSetup(t);
    const mem = new WorkspaceMemory();
    let rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    rec = t.ws.save(5, { memory: (await mem.prepare(rec, 'kiro', { newSession: true })).memory });
    const { pwn, dirty } = plantSub(t.base, rec.dir);
    dirty();
    execFileSync('git', ['status', '--porcelain'], { cwd: rec.dir, timeout: 20000, stdio: 'ignore' });
    assert.equal(existsSync(pwn), true, '재현: 보호 없는 git status 는 하위 모듈의 필터를 실행함');
    const steps = [
      ['closeCheck', () => t.ws.closeCheck(5)],
      ['decide', () => mem.decide(rec, 'antigravity')],
      ['snapshot(worktree)', () => snapshotFolder(rec.dir, { gitArgs: ['--git-dir', rec.gitdir, '--work-tree', rec.dir] })],
      ['snapshot(discovery)', () => snapshotFolder(rec.dir)],
      ['snapshot(lib discovery)', () => snapshotFolder(join(rec.dir, 'lib'))],
      ['gitInfo(lib)', () => gitInfo(join(rec.dir, 'lib'))],
    ];
    for (const [name, run] of steps) {
      dirty();
      await run();
      assert.equal(existsSync(pwn), false, name);
    }
    dirty();
    const r = await t.ws.retire(5, { beforeRemove: (x) => mem.remove(x) });
    assert.equal(existsSync(pwn), false, 'retire');
    assert.equal(r.kept, true, '하위 모듈 쪽 변경을 볼 수 없어도 지우지 않고 남김(무시하는 파일·변경이 있음)');
    dirty();
    const c = await t.ws.close(5, { confirm: async () => true, beforeRemove: (x) => mem.remove(x) });
    assert.equal(c.closed, true);
    assert.equal(existsSync(pwn), false, 'close');
    assert.equal(g(t.repo, 'worktree', 'list').split('\n').length, 1);
  } finally { t.done(); }
});

test('git 하위 명령 조사: worktree remove --force 는 다른 git 을 띄우지 않고, 보호한 status 는 하위 모듈로 들어가지 않음', T, async () => {
  const t = setup();
  try {
    submoduleSetup(t);
    const rec = await t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'x' });
    const { dirty } = plantSub(t.base, rec.dir);
    dirty();
    // GIT_TRACE 로 git 이 띄우는 다른 명령(run_command)을 모아요(stderr 를 받으려고 sh 로 감쌈, 실패해도 출력은 받음).
    // guarded: 보호 환경(guardEnv)으로 부름. 보호 설정은 환경으로 가서 인자에는 없어요.
    const traced = (args, cwd, guarded = false) => execFileSync('sh', ['-c', 'GIT_TRACE=1 git "$@" 2>&1 >/dev/null; true', 'sh', ...args], { cwd, encoding: 'utf8', timeout: 20000, env: guarded ? { ...guardEnv(process.env), PATH: process.env.PATH } : process.env });
    const spawnLines = (args, cwd, guarded) => traced(args, cwd, guarded).split('\n').filter((l) => l.includes('run_command:'));
    assert.ok(spawnLines(['status', '--porcelain'], rec.dir).some((l) => /cd lib/.test(l)), '보호 없는 status 는 하위 모듈로 들어감');
    assert.deepEqual(spawnLines(['--git-dir', rec.gitdir, '--work-tree', rec.dir, 'status', '--porcelain', '--ignore-submodules=all'], rec.dir, true), []);
    // worktree remove: --force 없이는 하위 모듈이 있어 거절, --force 는 다른 git 을 띄우지 않음
    assert.match(traced(['--git-dir', rec.common, 'worktree', 'remove', rec.dir], t.repo, true), /submodules cannot be moved or removed/);
    assert.deepEqual(spawnLines(['--git-dir', rec.common, 'worktree', 'remove', '--force', rec.dir], t.repo, true), []);
    assert.equal(existsSync(rec.dir), false);
    // 필터 이름 모으기(설정 이름 목록 → 하위 구획)
    assert.deepEqual(filterNames('filter.lfs.clean\0filter.lfs.smudge\0filter.a.b.process\0user.name\0filter.a=b.required\0'), ['lfs', 'a.b', 'a=b']);
  } finally { t.done(); }
});

// ---------- 이름에 '=' 가 든 필터(재검토 S): `-c filter.a=b.clean=` 은 키 filter.a·값 b.clean= 이 되어 filter."a=b" 를 끄지 못했어요.
// 보호 설정은 GIT_CONFIG_COUNT·KEY_n·VALUE_n 환경으로 줘요. 이름 꼴을 넓게, clean·smudge·process·required 모두 실제 git 으로 봐요.
import { gitInfo as folderGitInfo, gitRefs } from '../electron/gitInfo.mjs';
import { FILTER_LIST } from '../electron/workspaceGit.mjs';

const marker = (base, tag) => `sh -c 'touch "${base}/PWN_${tag}"; cat'`;
const pwned = (base) => readdirSync(base).filter((n) => n.startsWith('PWN_')).sort();
const clearPwn = (base) => { for (const n of pwned(base)) rmSync(join(base, n), { force: true }); };
const cfg = (file, key, value) => execFileSync('git', ['config', '--file', file, key, value], { timeout: 20000 });
// 크기가 같은 내용으로 바꾸고 수정 시각도 옮겨 git 이 내용을 (필터로) 다시 읽게
// (처음 내용 'aa' 로 돌아가지 않게 매번 다른 글자)
let edits = 0;
const touchSame = (file) => { edits += 1; writeFileSync(file, `${String.fromCharCode(98 + (edits % 24))}x\n`); const t = Date.now() / 1000 + 5 + edits; utimesSync(file, t, t); };
// 줄바꿈 말고 다 있는 이름: '=', 공백, 점, 따옴표, 역슬래시, 대문자(하위 구획은 대소문자를 가림), 한글, '#'·';'
const NAMES = ['a=b', 'x y', 'a.b', 'q"x', 'b\\s', 'Up', 'up', '한글', 'h#;x', 'e='];
const inAttrs = (n) => !/\s/.test(n); // .gitattributes 의 값에는 공백을 쓸 수 없음(공백 이름은 고를 수 없지만 끄기는 해요)

function namedFilters(t, file) {
  NAMES.forEach((n, i) => {
    const kind = i % 3;
    if (kind === 0) cfg(file, `filter.${n}.clean`, marker(t.base, `c${i}`));
    if (kind === 1) { cfg(file, `filter.${n}.process`, marker(t.base, `p${i}`)); cfg(file, `filter.${n}.required`, 'true'); }
    if (kind === 2) { cfg(file, `filter.${n}.clean`, marker(t.base, `c${i}`)); cfg(file, `filter.${n}.smudge`, marker(t.base, `s${i}`)); cfg(file, `filter.${n}.required`, 'true'); }
  });
}
function namedFiles(repo) {
  NAMES.forEach((_, i) => writeFileSync(join(repo, `f${i}.txt`), 'aa\n'));
  g(repo, 'add', '.');
  g(repo, 'commit', '-qm', 'files');
}
const namedAttrs = (dir) => writeFileSync(join(dir, '.gitattributes'), NAMES.map((n, i) => (inAttrs(n) ? `f${i}.txt filter=${n}\n` : '')).join(''));

test('이름 꼴이 넓은 필터(전역 설정): 보호 없는 status 는 실행, 닫기 확인·worktree git·변경 훑기·git 정보는 실행하지 않음', T, async () => {
  const t = setup();
  try {
    namedFiles(t.repo);
    const rec = await t.ws.open(7, { folder: t.repo, platform: 'kiro', title: 'x' });
    namedFilters(t, join(HOME, '.gitconfig'));
    namedAttrs(rec.dir);
    // 재현: 파일마다 보호 없는 status 가 그 필터를 실행함(고를 수 있는 이름 모두)
    NAMES.forEach((n, i) => {
      if (!inAttrs(n)) return;
      touchSame(join(rec.dir, `f${i}.txt`));
      execFileSync('sh', ['-c', 'git status --porcelain -- "$1" >/dev/null 2>&1; true', 'sh', `f${i}.txt`], { cwd: rec.dir, timeout: 20000 });
    });
    const want = NAMES.map((n, i) => (inAttrs(n) ? (i % 3 === 1 ? `PWN_p${i}` : `PWN_c${i}`) : '')).filter(Boolean).sort();
    assert.deepEqual(pwned(t.base), want, '재현: 이름 꼴마다 보호 없는 git 은 필터를 실행함');
    // 보호한 git 은 모든 이름의 clean·smudge·process 를 빈 값으로, required 를 false 로 봐요(공백 이름도 환경으로 나타냄)
    const names = (await worktreeGit(async (a, o) => git(a, o), rec, ['config', '--list', '-z', '--name-only']));
    for (const n of NAMES) assert.ok(names.includes(`filter.${n}.`), n);
    for (const [i, n] of NAMES.entries()) {
      for (const [k, v] of [['clean', ''], ['smudge', ''], ['process', ''], ['required', 'false']]) {
        const got = await worktreeGit(git, rec, ['config', '--get', `filter.${n}.${k}`]);
        assert.equal(got, v, `${i}:${n}.${k}`);
      }
    }
    assert.equal(await worktreeGit(git, rec, ['config', '--get', 'filter.UP.clean']).catch(() => 'none'), 'none', '대소문자가 다른 이름은 다른 필터');
    clearPwn(t.base);
    for (const [name, run] of [
      ['closeCheck', async () => { const c = await t.ws.closeCheck(7); assert.equal(c.unknown, undefined); assert.equal(c.dirty, NAMES.length + 1); }],
      ['worktreeGit status', () => worktreeGit(git, rec, ['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=all'])],
      ['worktreeGit ls-files', () => worktreeGit(git, rec, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'])],
      ['snapshot(worktree)', () => snapshotFolder(rec.dir, { gitArgs: ['--git-dir', rec.gitdir, '--work-tree', rec.dir] })],
      ['snapshot(discovery)', () => snapshotFolder(rec.dir)],
      ['gitInfo', async () => assert.ok((await folderGitInfo(rec.dir)).files.length >= NAMES.length)],
    ]) {
      NAMES.forEach((_, i) => touchSame(join(rec.dir, `f${i}.txt`)));
      await run();
      assert.deepEqual(pwned(t.base), [], name);
    }
    const c = await t.ws.close(7, { confirm: async () => true });
    assert.equal(c.closed, true);
    assert.deepEqual(pwned(t.base), [], 'close');
  } finally { writeFileSync(join(HOME, '.gitconfig'), ''); t.done(); }
});

test('필터 목록을 얻지 못하거나 환경으로 나타낼 수 없는 이름(줄바꿈)이면 git 을 부르지 않고 확인하지 못함으로 닫아요', T, async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(8, { folder: t.repo, platform: 'kiro', title: 'x' });
    for (const listing of ['filter.a\nb.clean\0', 'filter.a\rb.clean\0', null]) {
      const calls = [];
      const fake = async (args) => { calls.push(args); if (args.includes('config')) { if (listing === null) throw Object.assign(new Error('x'), { code: 128 }); return listing; } return 'ran'; };
      await assert.rejects(worktreeGit(fake, rec, ['status']), (e) => e.code === 'git_unchecked');
      assert.equal(calls.length, 1, '목록만 묻고 명령은 부르지 않음');
      assert.deepEqual(calls[0].slice(-FILTER_LIST.length), FILTER_LIST);
    }
    const check = await t.ws.closeCheck(8, { ...rec });
    assert.equal(check.unknown, undefined, '보통 때는 확인함');
    // 설정을 읽지 못하는 저장소(망가진 config): 목록을 얻지 못해 확인하지 못함, git 정보도 읽지 않음
    writeFileSync(join(rec.common, 'config'), '[core\n');
    const broken = await t.ws.closeCheck(8);
    assert.equal(broken.unknown, true);
    assert.equal(await folderGitInfo(rec.dir), null);
    assert.equal(await snapshotFolder(rec.dir).then((s) => s?.git ?? null), null, 'git 없이 걸어서 봄');
  } finally { t.done(); }
});

test('목록의 범위: 전역·저장소 config·config.worktree·include·includeIf 의 필터를 모두 꺼요(worktree·direct·git 정보·변경 훑기)', T, async () => {
  const t = setup();
  try {
    namedFiles(t.repo);
    const rec = await t.ws.open(9, { folder: t.repo, platform: 'kiro', title: 'x' });
    // 에이전트가 쓸 수 있는 곳: 공통 git 폴더의 config(commit 하려면 공통 git 폴더에 써야 함)·관리 폴더의 config.worktree·작업 폴더 안의 include 파일
    const inc = join(rec.dir, '.inc');
    cfg(join(HOME, '.gitconfig'), 'filter.G=1.clean', marker(t.base, 'global'));
    cfg(join(rec.common, 'config'), 'filter.R=1.clean', marker(t.base, 'repo'));
    cfg(join(rec.common, 'config'), 'extensions.worktreeConfig', 'true');
    cfg(join(rec.gitdir, 'config.worktree'), 'filter.W=1.clean', marker(t.base, 'worktree'));
    cfg(inc, 'filter.I=1.clean', marker(t.base, 'include'));
    cfg(join(rec.common, 'config'), 'include.path', inc);
    cfg(join(rec.common, 'config'), `includeIf.gitdir:${rec.common}/**.path`, join(rec.dir, '.inc2'));
    cfg(join(rec.dir, '.inc2'), 'filter.C=1.clean', marker(t.base, 'cond'));
    const scopes = ['G=1', 'R=1', 'W=1', 'I=1', 'C=1'];
    writeFileSync(join(rec.dir, '.gitattributes'), scopes.map((n, i) => `f${i}.txt filter=${n}\n`).join(''));
    scopes.forEach((_, i) => { touchSame(join(rec.dir, `f${i}.txt`)); execFileSync('sh', ['-c', 'git status --porcelain -- "$1" >/dev/null 2>&1; true', 'sh', `f${i}.txt`], { cwd: rec.dir, timeout: 20000 }); });
    assert.deepEqual(pwned(t.base), ['PWN_cond', 'PWN_global', 'PWN_include', 'PWN_repo', 'PWN_worktree'], '재현: 범위마다 보호 없는 git 은 필터를 실행함');
    clearPwn(t.base);
    const dirty = () => scopes.forEach((_, i) => touchSame(join(rec.dir, `f${i}.txt`)));
    for (const [name, run] of [
      ['closeCheck', async () => assert.equal((await t.ws.closeCheck(9)).unknown, undefined)],
      ['snapshot(worktree)', () => snapshotFolder(rec.dir, { gitArgs: ['--git-dir', rec.gitdir, '--work-tree', rec.dir] })],
      ['snapshot(discovery)', () => snapshotFolder(rec.dir)],
      ['gitInfo', () => folderGitInfo(rec.dir)],
    ]) { dirty(); await run(); assert.deepEqual(pwned(t.base), [], name); }
    // direct 모드(작업 폴더가 사용자 저장소 그대로): 에이전트가 그 .git/config 에 '=' 이름 필터를 직접 넣어도, 차례 동안 새로 넣어도 꺼요
    const direct = join(t.base, 'direct');
    mkdirSync(direct);
    g(direct, 'init', '-q');
    writeFileSync(join(direct, 'f.txt'), 'aa\n');
    writeFileSync(join(direct, 'h.txt'), 'aa\n');
    g(direct, 'add', '.');
    g(direct, 'commit', '-qm', 'i');
    cfg(join(direct, '.git', 'config'), 'filter.x=y.clean', marker(t.base, 'direct'));
    writeFileSync(join(direct, '.gitattributes'), 'f.txt filter=x=y\nh.txt filter=late=1\n');
    const before = await snapshotFolder(direct);
    assert.ok(before?.git, 'git 으로 훑음');
    cfg(join(direct, '.git', 'config'), 'filter.late=1.clean', marker(t.base, 'late')); // 차례 동안 더한 필터
    touchSame(join(direct, 'f.txt'));
    touchSame(join(direct, 'h.txt'));
    const parts = await folderChanges(before);
    assert.deepEqual(parts.map((p) => p.file).sort(), ['f.txt', 'h.txt']);
    touchSame(join(direct, 'f.txt'));
    assert.ok((await folderGitInfo(direct)).files.some((f) => f.path === 'f.txt'));
    assert.deepEqual(pwned(t.base), []);
    execFileSync('sh', ['-c', 'git status --porcelain >/dev/null 2>&1; true'], { cwd: direct, timeout: 20000 });
    assert.ok(pwned(t.base).includes('PWN_direct'), '재현: 보호 없는 status 는 실행함');
  } finally { writeFileSync(join(HOME, '.gitconfig'), ''); t.done(); }
});

// ---------- 같은 종류 훑기(4번): 명령을 실행할 수 있는 다른 설정. 재현된 것은 partial clone 의 개체 받아 오기(core.sshCommand)였어요.
function poison(base, file) {
  const hooks = join(base, 'hooks');
  mkdirSync(hooks, { recursive: true });
  for (const h of ['post-checkout', 'reference-transaction', 'post-index-change', 'pre-auto-gc']) { writeFileSync(join(hooks, h), `#!/bin/sh\ntouch "${base}/PWN_hook_${h}"\n`); chmodSync(join(hooks, h), 0o755); }
  const attrs = join(base, 'attrs');
  writeFileSync(attrs, '* diff=t\n');
  const sh = (tag) => { const p = join(base, `${tag}.sh`); writeFileSync(p, `#!/bin/sh\ntouch "${base}/PWN_${tag}"\nexit 1\n`); chmodSync(p, 0o755); return p; };
  for (const [k, v] of [
    ['core.fsmonitor', sh('fsmonitor')], ['core.hooksPath', hooks], ['diff.t.textconv', sh('textconv')], ['diff.t.command', sh('diffcmd')], ['diff.external', sh('external')],
    ['core.pager', sh('pager')], ['pager.status', sh('pagerstatus')], ['core.editor', sh('editor')], ['sequence.editor', sh('seqeditor')], ['alias.status', `!${sh('alias')}`], ['alias.diff', `!${sh('alias2')}`],
    ['credential.helper', `!${sh('cred')}`], ['core.gitProxy', sh('proxy')], ['core.askPass', sh('askpass')], ['core.sshCommand', sh('ssh')], ['core.attributesFile', attrs],
    ['log.showSignature', 'true'], ['gpg.program', sh('gpg')], ['gc.auto', '1'],
    // partial clone: 없는 개체를 원격에서 받아 오려 하면 ssh 로 붙어요(core.sshCommand)
    ['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.url', 'ssh://example.invalid/x'], ['remote.origin.promisor', 'true'],
  ]) cfg(file, k, v);
}
// HEAD 를 없는 개체(c.txt)를 가리키는 커밋으로 바꿔요(에이전트가 자기 차례에 할 수 있는 일). 작업 폴더에는 c.txt 를 새로 둠.
function missingBlobHead(gitArgs, cwd) {
  const run = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...gitArgs, ...a], { cwd, encoding: 'utf8', timeout: 20000 }).trim();
  const tree = run('ls-tree', 'HEAD');
  const t2 = execFileSync('git', [...gitArgs, 'mktree', '--missing'], { cwd, input: `${tree}\n100644 blob ${'1'.repeat(40)}\tc.txt\n`, encoding: 'utf8', timeout: 20000 }).trim();
  const c = run('commit-tree', t2, '-p', 'HEAD', '-m', 'missing');
  run('update-ref', 'HEAD', c);
  writeFileSync(join(cwd, 'c.txt'), 'zz\n');
}

test('다른 설정 훑기: textconv·외부 diff·pager·editor·alias·credential·proxy·ssh(개체 받아 오기)·훅·서명이 direct·worktree 의 ohabout git 에서 돌지 않음', T, async () => {
  const t = setup();
  try {
    // direct 모드 폴더: 에이전트가 .git/config 를 마음대로 씀
    const direct = join(t.base, 'direct');
    mkdirSync(direct);
    g(direct, 'init', '-q');
    writeFileSync(join(direct, 'a.txt'), 'aa\n');
    g(direct, 'add', '.');
    g(direct, 'commit', '-qm', 'i');
    poison(t.base, join(direct, '.git', 'config'));
    missingBlobHead([], direct);
    writeFileSync(join(direct, 'a.txt'), 'ab\n');
    // 재현: 보호 없는 diff·status 는 개체를 받으려고 core.sshCommand 를, 외부 diff 를 실행함
    execFileSync('sh', ['-c', 'git status --porcelain >/dev/null 2>&1; git diff HEAD >/dev/null 2>&1; true'], { cwd: direct, timeout: 20000 });
    const seen = pwned(t.base);
    assert.ok(seen.includes('PWN_ssh') && seen.includes('PWN_fsmonitor'), `재현: ${seen}`);
    clearPwn(t.base);
    const before = await snapshotFolder(direct);
    writeFileSync(join(direct, 'a.txt'), 'ac\n');
    await folderChanges(before);
    await folderGitInfo(direct);
    await gitRefs(direct);
    assert.deepEqual(pwned(t.base), [], 'direct: 변경 훑기·git 정보·브랜치 목록');
    // worktree 모드: 공통 git 폴더의 config 를 에이전트가 고친 뒤 여는 것·닫기 확인·닫기(worktree add/remove/prune·branch -D·rev-list·show-ref)
    poison(t.base, join(t.repo, '.git', 'config'));
    clearPwn(t.base);
    const rec = await t.ws.open(10, { folder: t.repo, platform: 'kiro', title: 'x' });
    assert.ok(rec?.dir && existsSync(rec.dir), '열림');
    missingBlobHead(['--git-dir', rec.gitdir, '--work-tree', rec.dir], rec.dir);
    writeFileSync(join(rec.dir, 'README.md'), 'ho\n');
    clearPwn(t.base);
    const check = await t.ws.closeCheck(10);
    assert.ok(check.dirty >= 1);
    await snapshotFolder(rec.dir, { gitArgs: ['--git-dir', rec.gitdir, '--work-tree', rec.dir] });
    await folderGitInfo(rec.dir);
    const c = await t.ws.close(10, { confirm: async () => true });
    assert.equal(c.closed, true);
    assert.deepEqual(pwned(t.base), [], 'worktree: 열기·닫기 확인·변경 훑기·git 정보·닫기');
  } finally { t.done(); }
});

test('물려받은 GIT_* 환경(GIT_DIR·GIT_CONFIG_*·GIT_EXTERNAL_DIFF 등)과 섞이지 않아요', T, async () => {
  const t = setup();
  const saved = { ...process.env };
  try {
    const ext = join(t.base, 'ext.sh');
    writeFileSync(ext, `#!/bin/sh\ntouch "${t.base}/PWN_env"\n`);
    chmodSync(ext, 0o755);
    const bad = { GIT_DIR: join(t.base, 'nope'), GIT_WORK_TREE: '/', GIT_INDEX_FILE: join(t.base, 'nope', 'index'), GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: ext, GIT_CONFIG_PARAMETERS: `'core.fsmonitor'='${ext}'`, GIT_EXTERNAL_DIFF: ext, GIT_PAGER: ext };
    const ws = new Workspaces({ root: () => join(t.base, 'app2'), server: () => 's', userId: () => 1, env: () => ({ ...process.env, ...bad }) });
    const rec = await ws.open(11, { folder: t.repo, platform: 'kiro', title: 'x' });
    assert.equal(rec.mode, 'worktree');
    writeFileSync(join(rec.dir, 'README.md'), 'ho\n');
    const check = await ws.closeCheck(11);
    assert.deepEqual([check.dirty, check.unknown], [1, undefined]);
    Object.assign(process.env, bad);
    const info = await folderGitInfo(rec.dir);
    assert.deepEqual(info.files.map((f) => f.path), ['README.md']);
    const snap = await snapshotFolder(rec.dir);
    assert.ok(snap?.git);
    for (const k of Object.keys(bad)) delete process.env[k];
    assert.equal((await ws.close(11, { confirm: async () => true })).closed, true);
    assert.deepEqual(pwned(t.base), []);
    const env = guardEnv({ ...bad, PATH: '/bin', HOME: '/h' }, ['a=b']);
    assert.equal(env.GIT_DIR, undefined);
    assert.equal(env.GIT_EXTERNAL_DIFF, undefined);
    assert.equal(env.GIT_CONFIG_PARAMETERS, undefined);
    assert.equal(env[`GIT_CONFIG_KEY_${GUARD_CONFIG.length}`], 'filter.a=b.clean');
  } finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); t.done(); }
});
