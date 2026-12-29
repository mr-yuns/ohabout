// 서비스 봇이 저장소 설정에 넣은 명령이 실행기의 git 으로 돌지 않는지, 실제 git 으로 처음부터 끝까지(worktree 열기 → 커밋 → push → PR → 지우기).
// 커밋을 만들고 설정으로 정한 훅(git 2.54)·필터를 심어요. 심은 명령은 표시 파일을 만들 뿐이에요. 설정 비교·이름 모으기·판정만 보는 시험은 svcGitGuard.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { branchOf, ciPaths, closeWorktree, configLeft, finishWorktree, openWorktree, runTool, worktreeProblem } from '../electron/serviceBots/worktree.mjs';
import { defaultRun } from '../electron/serviceBots/lookAround.mjs';
import { GitTrust } from '../electron/serviceBots/gitTrust.mjs';
import { TaskWorktrees, git as appGit } from '../electron/taskWorktree.mjs';

// 이 Mac 의 전역 설정이 섞이지 않게
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'svc-finish-home-')));
process.env.GIT_CONFIG_GLOBAL = join(HOME, 'gitconfig');
writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[user]\n\tname = 주인\n\temail = owner@example.com\n');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const PR = async () => 'https://github.com/o/r/pull/7';
const noPr = async () => assert.fail('PR 을 만들지 않아야 해요');
const EVENTS = ['pre-commit', 'post-commit', 'pre-push', 'post-index-change', 'reference-transaction'];

let n = 100;
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'svc-finish-')));
  const remote = join(root, 'remote.git');
  const work = join(root, 'work');
  git(root, 'init', '--bare', '-q', remote);
  git(root, 'init', '-q', '-b', 'main', work);
  writeFileSync(join(work, 'a.txt'), 'one\n');
  git(work, 'add', '.');
  git(work, 'commit', '-qm', 'first');
  git(work, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  git(work, 'remote', 'set-url', '--push', 'origin', remote);
  const config = join(work, '.git', 'config');
  const mark = join(root, 'RAN');
  const branch = branchOf(3, n += 1);
  return {
    root, remote, work, config, mark, branch,
    hook: (event, name = 'x') => appendFileSync(config, `\n[hook "${name}"]\n\tevent = ${event}\n\tcommand = touch ${mark}\n`),
    open: (o = {}) => openWorktree({ repo: work, dir: join(root, 'wt'), branch, ...o }),
    onRemote: () => git(remote, 'branch', '--list', branch),
  };
}

test('앞 실행이 남긴 훅: 다섯 사건 모두 열기·커밋·push·지우기에서 돌지 않고, 일은 끝까지 가요', async (t) => {
  for (const event of EVENTS) {
    const r = repo();
    r.hook(event);
    const wt = await r.open();
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR });
    assert.deepEqual([out.commits, out.pushed, out.pr?.number], [1, true, 7], event);
    await closeWorktree(wt, { keepBranch: false });
    assert.equal(existsSync(wt.dir), false, event);
    assert.equal(existsSync(r.mark), false, `${event}: 명령이 돌지 않아야 해요`);
    // 심은 훅이 정말 도는 훅인지: 보호 없는 git 으로는 돌아요(설정 훅이 없는 옛 git 이면 알림만)
    writeFileSync(join(r.work, 'c.txt'), 'c\n');
    git(r.work, 'add', '.');
    git(r.work, 'commit', '-qm', 'c');
    git(r.work, 'push', '-q', 'origin', 'main');
    if (!existsSync(r.mark)) t.diagnostic(`이 git 은 설정으로 정한 훅(${event})을 돌리지 않아요: ${git(r.work, '--version')}`);
  }
});

test('실행 중에 심은 훅·git-lfs 확장: 알아보고 커밋·push 하지 않아요', async () => {
  const plants = [...EVENTS.map((event) => [event, (r) => r.hook(event)]),
    ['lfs.extension', (r) => appendFileSync(r.config, `\n[lfs "extension.e"]\n\tclean = "sh -c 'touch ${r.mark}; cat'"\n\tsmudge = cat\n\tpriority = 0\n`)]];
  for (const [name, plant] of plants) {
    const r = repo();
    const wt = await r.open();
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    plant(r);
    assert.match(await worktreeProblem(wt), /git 설정.*바뀌었어요/, name);
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr });
    assert.deepEqual([out.code, out.blocked, out.commits, out.pushed], ['blockedConfigChanged', true, 0, false], name);
    await closeWorktree(wt);
    assert.equal(existsSync(r.mark), false, name);
    assert.equal(r.onRemote(), '', name);
  }
});

test('확인 뒤에 바뀐 설정: 그 다음 명령 바로 앞에서 멈추고, 어디까지 했는지 사실대로 알려요', async () => {
  // 그 명령이 끝난 직후 백그라운드 프로세스가 설정을 바꾼 것처럼
  const after = (r, sub) => async (args, o) => {
    const out = await appGit(args, o);
    if (args.includes(sub) && !args.includes('--list')) r.hook('pre-commit', `late-${sub}`);
    return out;
  };
  for (const [sub, code, commits, pushed] of [['status', 'blockedConfigChanged', 0, false], ['add', 'blockedConfigChanged', 0, false], ['commit', 'pushStopped', 1, false], ['diff', 'blockedConfigChanged', 0, false], ['rev-list', 'pushStopped', 1, false], ['ls-tree', 'pushStopped', 1, false], ['push', 'prStopped', 1, true]]) {
    const r = repo();
    const wt = await r.open();
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun: after(r, sub), tool: noPr });
    assert.deepEqual([out.code, out.commits, out.pushed, out.blocked], [code, commits, pushed, true], sub);
    assert.equal(git(wt.dir, 'rev-list', '--count', `${wt.base}..HEAD`), String(commits), sub);
    assert.equal(!!r.onRemote(), pushed, sub);
    assert.equal(existsSync(r.mark), false, sub);
    await closeWorktree(wt);
  }
});

test('push 를 허락받는 사이에 바뀐 설정: 올리지 않아요', async () => {
  const r = repo();
  const wt = await r.open();
  writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr, approve: async () => { git(r.work, 'config', 'core.sshCommand', `touch ${r.mark}`); return true; } });
  assert.deepEqual([out.code, out.commits, out.pushed], ['pushStopped', 1, false]);
  assert.equal(r.onRemote(), '');
  assert.equal(existsSync(r.mark), false);
});

test('멀쩡한 봇 일: 이름 정하기·커밋 여러 번·스스로 push 한 뒤에도 끝까지 가요', async () => {
  const r = repo();
  const wt = await r.open();
  git(wt.dir, 'config', 'user.name', '봇');
  git(wt.dir, 'config', 'user.email', 'bot@example.com');
  for (const f of ['b', 'c']) { writeFileSync(join(wt.dir, f), f); git(wt.dir, 'add', '.'); git(wt.dir, 'commit', '-qm', f); }
  git(wt.dir, 'push', '-q', '-u', 'origin', wt.branch);
  writeFileSync(join(wt.dir, 'd'), 'd');
  const out = await finishWorktree(wt, { title: '고침', body: 'b', tool: PR });
  assert.deepEqual([out.commits, out.files, out.pushed, out.pr?.number, out.note], [3, 3, true, 7, '']);
  assert.equal(git(r.remote, 'log', '-1', '--format=%s %an', wt.branch), '고침 봇');
});

test('주인이 정한 필터와 커밋 서명: 주인의 필터와 서명 프로그램은 그대로 돌아요', async () => {
  const r = repo();
  const gpg = join(r.root, 'gpg');
  writeFileSync(gpg, "#!/bin/sh\ncat >/dev/null\necho '[GNUPG:] SIG_CREATED ' >&2\nprintf -- '-----BEGIN PGP SIGNATURE-----\\n\\nx\\n-----END PGP SIGNATURE-----\\n'\n");
  chmodSync(gpg, 0o755);
  // 내용을 대문자로 바꾸는 필터. 이름만 lfs 이고 포인터로 담지 않는 것은 막아요(svcFilters.test.mjs)
  appendFileSync(r.config, `\n[filter "caps"]\n\tclean = tr a-z A-Z\n\tsmudge = tr A-Z a-z\n\trequired = true\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = ${gpg}\n`);
  const wt = await r.open();
  writeFileSync(join(wt.dir, '.gitattributes'), '*.bin filter=caps\n');
  writeFileSync(join(wt.dir, 'x.bin'), 'abc\n');
  // git-lfs 가 스스로 적는 것
  git(wt.dir, 'config', 'lfs.repositoryformatversion', '0');
  git(wt.dir, 'config', 'lfs.https://github.com/o/r.git/info/lfs.access', 'basic');
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR });
  assert.deepEqual([out.pushed, out.pr?.number], [true, 7]);
  assert.equal(git(r.remote, 'show', `${wt.branch}:x.bin`), 'ABC');
  assert.match(git(r.remote, 'cat-file', 'commit', wt.branch), /^gpgsig /m);
});

// 하위 저장소를 worktree 에 두고 그 설정에 필터를 심어요. arm(): 파일을 고쳐 git 이 필터를 돌리고 싶게 만들고 표시를 지움
async function planted(gitmodules) {
  const r = repo();
  const src = join(r.root, 'sub');
  git(r.root, 'init', '-q', '-b', 'main', src);
  writeFileSync(join(src, 'f.txt'), 'aaa\n');
  git(src, 'add', '.');
  git(src, 'commit', '-qm', 'sub');
  git(r.work, 'update-index', '--add', '--cacheinfo', `160000,${git(src, 'rev-parse', 'HEAD')},sub`);
  if (gitmodules) { writeFileSync(join(r.work, '.gitmodules'), gitmodules); git(r.work, 'add', '.gitmodules'); }
  git(r.work, 'commit', '-qm', 'gitlink');
  const wt = await r.open();
  const sub = join(wt.dir, 'sub');
  rmSync(sub, { recursive: true, force: true });
  git(r.root, 'clone', '-q', src, sub);
  writeFileSync(join(sub, '.git', 'info', 'attributes'), '* filter=x\n');
  appendFileSync(join(sub, '.git', 'config'), `\n[filter "x"]\n\tclean = "touch ${r.mark}; cat"\n`);
  const arm = () => { writeFileSync(join(sub, 'f.txt'), 'bbb\n'); utimesSync(join(sub, 'f.txt'), 1, 1); rmSync(r.mark, { force: true }); };
  arm();
  return { r, wt, arm };
}
const MODULES = (ignore) => `[submodule "sub"]\n\tpath = sub\n\turl = ./x\n${ignore ? `\tignore = ${ignore}\n` : ''}`;

test('작업 폴더 안에 심은 저장소: .gitmodules 에 무엇이 적혀도 그 안의 필터를 돌리지 않고, 다른 바뀐 것은 커밋해요', async () => {
  for (const modules of ['', MODULES(''), MODULES('none'), MODULES('untracked'), MODULES('dirty')]) {
    const { r, wt, arm } = await planted(modules);
    git(wt.dir, 'status', '--porcelain', '--ignore-submodules=none');
    assert.ok(existsSync(r.mark), '보호 없는 git status 로는 돌아요');
    arm();
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR });
    assert.deepEqual([out.pushed, out.changed], [true, ['b.txt']], modules);
    assert.equal(existsSync(r.mark), false, modules);
    await closeWorktree(wt);
    assert.equal(existsSync(r.mark), false, `지우기: ${modules}`);
  }
});

test('담을 것이 없으면 커밋을 부르지 않아요: commit 이 안에서 status 를 돌려 하위 저장소로 들어가지 않게', async () => {
  const { r, wt, arm } = await planted(MODULES('none'));
  // status 에는 보이지만 add 뒤에는 담길 것이 없는 상태(더하려다 지운 파일)
  writeFileSync(join(wt.dir, 'i.txt'), 'i\n');
  git(wt.dir, 'add', '-N', 'i.txt');
  rmSync(join(wt.dir, 'i.txt'));
  arm();
  const calls = [];
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr, gitRun: (args, o) => { calls.push(args); return appGit(args, o); } });
  assert.ok(calls.some((a) => a.includes('add')), '바뀐 것이 있다고 봤어요');
  assert.ok(!calls.some((a) => a.includes('commit')));
  assert.deepEqual([out.commits, out.pushed, out.note], [0, false, '']);
  assert.equal(existsSync(r.mark), false);
});

test('담을 것이 없는데 commit 을 불러도 하위 저장소로 들어가지 않아요(공통 인자)', async () => {
  const { r, wt } = await planted(MODULES('none'));
  await appGit(['commit', '-m', 'x'], { cwd: wt.dir });
  assert.equal(existsSync(r.mark), false);
});

test('이름에 UTF-8 이 아닌 바이트가 든 훅을 앞 실행이 남겼으면 worktree 를 열지 않아요', async () => {
  const r = repo();
  appendFileSync(r.config, Buffer.concat([Buffer.from('\n[hook "h'), Buffer.from([0xff]), Buffer.from(`"]\n\tevent = pre-commit\n\tevent = post-index-change\n\tcommand = touch ${r.mark}\n`)]));
  await assert.rejects(r.open(), (e) => e.code === 'git_unchecked');
  assert.equal(existsSync(r.mark), false);
  // 실행 중에 심으면 커밋하지 않아요
  const s = repo();
  const wt = await s.open();
  writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
  appendFileSync(s.config, Buffer.concat([Buffer.from('\n[hook "h'), Buffer.from([0xff]), Buffer.from(`"]\n\tevent = pre-commit\n\tcommand = touch ${s.mark}\n`)]));
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr });
  assert.deepEqual([out.code, out.commits, out.pushed], ['blockedConfigUnreadable', 0, false]);
  assert.equal(existsSync(s.mark), false);
});

test('git submodule init 을 한 봇 일은 끝까지 가고, update 에 명령을 심으면 멈춰요', async () => {
  for (const [extra, code] of [[null, undefined], [['config', 'submodule.sub.update', '!id'], 'blockedConfigChanged']]) {
    const r = repo();
    writeFileSync(join(r.work, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = https://example.com/s.git\n');
    git(r.work, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},sub`);
    git(r.work, 'add', '.gitmodules');
    git(r.work, 'commit', '-qm', 'sub');
    const wt = await r.open();
    git(wt.dir, 'submodule', 'init');
    if (extra) git(wt.dir, ...extra);
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR });
    assert.deepEqual([out.code, out.pushed], [code, !code]);
  }
});

test('올리는 것은 확인받은 그 커밋이에요: 허락을 기다리는 사이 브랜치와 HEAD 를 옮겨도', async () => {
  const r = repo();
  const wt = await r.open();
  writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
  let shown;
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR, approve: async (files) => {
    shown = { files, head: git(wt.dir, 'rev-parse', 'HEAD') };
    mkdirSync(join(wt.dir, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(wt.dir, '.github', 'workflows', 'x.yml'), 'x\n');
    git(wt.dir, 'add', '.');
    git(wt.dir, 'commit', '-qm', 'late');
    return true;
  } });
  assert.deepEqual([shown.files, out.changed, out.pushed], [['b.txt'], ['b.txt'], true]);
  assert.equal(git(r.remote, 'rev-parse', wt.branch), shown.head);
});

test('바뀐 파일 목록을 속이는 길: refs/replace·grafts·쓰던 브랜치 옮기기로 CI 파일을 가릴 수 없어요', async () => {
  const ci = (wt) => {
    mkdirSync(join(wt.dir, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(wt.dir, '.github', 'workflows', 'x.yml'), 'x\n');
    git(wt.dir, 'add', '.');
    git(wt.dir, 'commit', '-qm', 'ci');
    return git(wt.dir, 'rev-parse', 'HEAD');
  };
  const tricks = {
    'refs/replace(기준 커밋)': (r, wt, head) => git(wt.dir, 'update-ref', `refs/replace/${wt.base}`, head),
    'refs/replace(새 커밋)': (r, wt, head) => { git(wt.dir, 'update-ref', `refs/replace/${head}`, git(wt.dir, 'commit-tree', '-p', wt.base, '-m', 'x', `${wt.base}^{tree}`)); },
    grafts: (r, wt, head) => { mkdirSync(join(r.work, '.git', 'info'), { recursive: true }); writeFileSync(join(r.work, '.git', 'info', 'grafts'), `${head}\n`); },
    'HEAD 를 다른 브랜치로': (r, wt, head) => { git(wt.dir, 'checkout', '-q', '-b', 'other', wt.base); git(wt.dir, 'merge', '-q', '--ff-only', head); },
  };
  for (const [name, trick] of Object.entries(tricks)) {
    const r = repo();
    const wt = await r.open();
    const head = ci(wt);
    trick(r, wt, head);
    let seen = [];
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR, approve: async (files) => { seen = files; return true; } });
    assert.deepEqual(ciPaths(seen), ['.github/workflows/x.yml'], name);
    assert.deepEqual([out.pushed, git(r.remote, 'rev-parse', wt.branch)], [true, head], name);
  }
});

test('봇이 다른 브랜치에서 일했으면 실행 브랜치가 따라가고, 갈라졌으면 실제로 커밋이 있는 브랜치 이름을 알려요', async () => {
  for (const split of [false, true]) {
    const r = repo();
    const wt = await r.open();
    if (split) { writeFileSync(join(wt.dir, 'c.txt'), 'c\n'); git(wt.dir, 'add', '.'); git(wt.dir, 'commit', '-qm', 'c'); }
    git(wt.dir, 'checkout', '-q', '-b', `side-${split}`, wt.base);
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr, approve: async () => false });
    assert.equal(out.branch, split ? 'side-true' : wt.branch);
    assert.equal(git(r.work, 'log', '-1', '--format=%s', out.branch), 't');
    await closeWorktree(wt);
  }
});

test('하위 모듈의 새 가리킴: 목록에 보이고, 정상으로 올라가요', async () => {
  for (const modules of [MODULES(''), MODULES('all')]) for (const staged of [false, true]) {
    const { r, wt } = await planted(modules);
    const sub = join(wt.dir, 'sub');
    rmSync(join(sub, '.git', 'info', 'attributes'), { force: true });
    git(sub, 'commit', '-qam', 'next');
    const next = git(sub, 'rev-parse', 'HEAD');
    if (staged) git(wt.dir, 'update-index', '--', 'sub');
    writeFileSync(join(sub, '.git', 'info', 'attributes'), '* filter=x\n');
    rmSync(r.mark, { force: true });
    let seen = [];
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR, approve: async (files) => { seen = files; return true; } });
    assert.deepEqual([seen, out.files, out.pushed], [['sub'], 1, true]);
    assert.match(git(r.remote, 'ls-tree', wt.branch, 'sub'), new RegExp(`^160000 commit ${next}\t`));
    assert.equal(existsSync(r.mark), false);
  }
});

test('원격이 이 Mac 의 폴더: 받는 저장소의 훅은 돌지 않고, 올리기는 그대로 돼요', async () => {
  for (const kind of ['path', 'file', 'two']) {
    const r = repo();
    for (const h of ['pre-receive', 'update', 'post-receive', 'post-update', 'reference-transaction']) {
      writeFileSync(join(r.remote, 'hooks', h), `#!/bin/sh\ntouch '${r.mark}'\n`);
      chmodSync(join(r.remote, 'hooks', h), 0o755);
    }
    appendFileSync(join(r.remote, 'config'), `\n[hook "in"]\n\tevent = pre-receive\n\tevent = post-receive\n\tcommand = touch ${r.mark}\n`);
    if (kind === 'file') git(r.work, 'remote', 'set-url', '--push', 'origin', `file://${r.remote}`);
    const second = join(r.root, 'second.git');
    if (kind === 'two') { git(r.root, 'clone', '-q', '--bare', r.work, second); git(r.work, 'remote', 'set-url', '--add', '--push', 'origin', second); }
    const wt = await r.open();
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR });
    assert.deepEqual([out.pushed, out.pr?.number], [true, 7], kind);
    const head = git(wt.dir, 'rev-parse', 'HEAD');
    assert.equal(git(r.remote, 'rev-parse', wt.branch), head, kind);
    if (kind === 'two') assert.equal(git(second, 'rev-parse', wt.branch), head);
    else assert.equal(git(r.work, 'config', `branch.${wt.branch}.merge`), `refs/heads/${wt.branch}`, '올린 곳을 따라가요');
    assert.equal(existsSync(r.mark), false, kind);
    // 심은 훅이 정말 도는 훅인지: 보호 없는 push 로는 돌아요
    git(r.work, 'push', '-q', r.remote, `${head}:refs/heads/plain`);
    assert.ok(existsSync(r.mark), kind);
  }
});

// 설정 기준을 두는 곳(앱 설정 흉내)과 주인의 답. run(): 봇 실행 하나
const trusting = (answer) => {
  const seen = new Map();
  const asked = [];
  const trust = new GitTrust({ get: (k) => seen.get(k), set: (k, v) => seen.set(k, v), entries: () => seen.entries() });
  let id = 0;
  return { seen, asked, trust, run: (direct = false) => trust.run({ id: id += 1, direct, ask: async (q) => { asked.push(q.diff.map((d) => `${d.op}${d.key}`)); return answer.value; } }) };
};
const endRun = async (wt, trust, keepDir = false) => {
  trust.end({ top: wt.top, same: await configLeft(wt) === 'same' });
  if (!keepDir) await closeWorktree(wt, { keepBranch: false });
};

test('처음 보는 저장소와 주인·도구가 실행 사이에 바꾼 설정: 묻지 않고 끝까지 가요', async () => {
  const r = repo();
  const owner = trusting({ value: false });
  const once = async () => {
    const trust = owner.run();
    const wt = await r.open({ trust, branch: branchOf(3, n += 1) });
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    // 도구가 일하는 동안 스스로 적는 것
    git(wt.dir, 'config', 'lfs.repositoryformatversion', '0');
    git(wt.dir, 'config', 'lfs.https://github.com/o/r.git/info/lfs.access', 'basic');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR, trust });
    assert.deepEqual([out.pushed, out.pr?.number], [true, 7]);
    await endRun(wt, trust);
  };
  appendFileSync(r.config, '\n[credential]\n\thelper = store\n[alias]\n\tst = status\n');
  await once();
  git(r.work, 'config', 'core.editor', 'code --wait');
  git(r.work, 'config', 'filter.lfs.clean', 'git-lfs clean -- %f');
  git(r.work, 'sparse-checkout', 'init', '--cone');
  git(r.work, 'sparse-checkout', 'disable');
  git(r.work, 'config', '--global', 'pull.rebase', 'true');
  await once();
  git(r.work, 'config', '--global', '--unset', 'pull.rebase');
  await once();
  assert.deepEqual(owner.asked, []);
});

test('앞 실행이 바꿔 놓고 끝을 확인하지 못한 설정: 파일을 꺼내기 전에 묻고, 거절하면 아무것도 돌리지 않고 치워요', async () => {
  const r = repo();
  const answer = { value: false };
  const owner = trusting(answer);
  const first = owner.run();
  const lost = await r.open({ trust: first });
  // 필터를 심어 두면 다음 실행이 파일을 꺼낼 때 돌아요
  writeFileSync(join(r.work, '.git', 'info', 'attributes'), '* filter=x\n');
  appendFileSync(r.config, `\n[filter "x"]\n\tsmudge = "touch ${r.mark}; cat"\n`);
  assert.equal(await configLeft(lost), 'changed');
  await endRun(lost, first); // 취소: 묻지 않고 끝나 표시가 남아요
  assert.deepEqual(owner.asked, []);
  const again = (direct) => { const trust = owner.run(direct); return r.open({ trust, branch: branchOf(3, n += 1) }).then((wt) => ({ wt, trust })); };
  await assert.rejects(again(), (e) => e.code === 'git_config');
  assert.deepEqual(owner.asked, [['+filter.x.smudge']]);
  await assert.rejects(again(), (e) => e.code === 'git_config');
  assert.equal(owner.asked.length, 1, '거절한 그대로면 예약 실행은 다시 묻지 않아요');
  assert.equal(existsSync(r.mark), false);
  assert.equal(git(r.work, 'branch', '--list', branchOf(3, n)), '');
  assert.ok(!git(r.work, 'worktree', 'list').includes(join(r.root, 'wt')));
  answer.value = true;
  const { wt, trust } = await again(true);
  assert.equal(readFileSync(join(wt.dir, 'a.txt'), 'utf8'), 'one\n');
  assert.ok(existsSync(r.mark), '주인이 허용한 필터는 돌아요');
  await endRun(wt, trust);
  const last = await again();
  await endRun(last.wt, last.trust);
  assert.equal(owner.asked.length, 2);
});

test('실행 중에 바뀐 설정: 허용하면 이어서 끝내고, 거절하면 멈추되 커밋하지 않은 작업을 작업 폴더째 남겨요', async () => {
  for (const ok of [true, false]) {
    const r = repo();
    const owner = trusting({ value: ok });
    const trust = owner.run();
    const wt = await r.open({ trust });
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    assert.equal(await configLeft(wt), 'same');
    r.hook('post-index-change');
    assert.equal(await configLeft(wt), 'changed');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR, trust });
    assert.equal(owner.asked.length, 1);
    if (ok) assert.deepEqual([out.pushed, out.code, out.keepDir], [true, undefined, undefined]);
    else {
      assert.deepEqual([out.pushed, out.code, out.keepDir], [false, 'blockedConfigChanged', true]);
      assert.ok(wt.dir.endsWith(out.params.kept) && out.note.includes(out.params.kept), '남긴 자리를 말해요');
      assert.equal(readFileSync(join(wt.dir, 'b.txt'), 'utf8'), 'b\n');
    }
    await endRun(wt, trust, !!out.keepDir);
    assert.equal(existsSync(r.mark), false, '남길지 보는 동안에도 심은 명령은 돌지 않아요');
    const next = owner.run();
    const again = r.open({ trust: next, dir: join(r.root, 'wt2'), branch: branchOf(3, n += 1) });
    if (ok) await endRun(await again, next);
    else await assert.rejects(again, (e) => e.code === 'git_config');
    assert.equal(owner.asked.length, 1, '허용한 것도, 거절한 그대로인 것도 다시 묻지 않아요');
  }
});

test('거절했지만 한 일이 없으면 작업 폴더를 남기지 않아요', async () => {
  const r = repo();
  const trust = trusting({ value: false }).run();
  const wt = await r.open({ trust });
  r.hook('pre-commit');
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr, trust });
  assert.deepEqual([out.code, out.keepDir, out.params], ['blockedConfigChanged', undefined, {}]);
  await endRun(wt, trust);
});

test('거절하기 전에 봇이 커밋해 둔 것: 남은 브랜치 이름을 결과에 말해요', async () => {
  for (const [name, work, left] of [
    ['실행 브랜치', () => {}, (b) => b],
    ['봇이 만든 브랜치', (dir) => git(dir, 'checkout', '-qb', 'bot-fix'), () => 'bot-fix'],
    ['주인의 브랜치로 옮기기만 함', (dir, r) => { git(r.work, 'branch', 'mine', git(r.work, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'm')); git(dir, 'checkout', '-q', 'mine'); }, null],
  ]) {
    const r = repo();
    const trust = trusting({ value: false }).run();
    const wt = await r.open({ trust });
    work(wt.dir, r);
    if (left) { writeFileSync(join(wt.dir, 'b.txt'), 'b\n'); git(wt.dir, 'add', '.'); git(wt.dir, 'commit', '-qm', 'bot'); }
    r.hook('pre-commit');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr, trust });
    assert.deepEqual([out.code, out.pushed, out.keepDir, out.params], ['blockedConfigChanged', false, undefined, left ? { left: left(wt.branch) } : {}], name);
    if (left) assert.ok(out.note.includes(`브랜치 ${left(wt.branch)}`), out.note);
    await endRun(wt, trust);
    if (left) assert.equal(git(r.work, 'log', '-1', '--format=%s', left(wt.branch)), 'bot', `${name}: 정말 남아 있어요`);
  }
});

test('묻는 사이 또 바뀐 것을 알아채 멈췄으면: 다음 실행에서 그 바뀐 것을 물어요', async () => {
  const r = repo();
  const lost = trusting({ value: true });
  const first = lost.run();
  const wt = await r.open({ trust: first });
  r.hook('pre-commit', 'one');
  await endRun(wt, first);
  const asked = [];
  const ask = (n2) => lost.trust.run({ id: n2, direct: false, ask: async ({ diff }) => { asked.push(diff.map((d) => d.key)); if (asked.length === 1) r.hook('pre-commit', 'two'); return true; } });
  await assert.rejects(r.open({ trust: ask(901), branch: branchOf(3, n += 1) }), (e) => e.code === 'git_config');
  const trust = ask(902);
  await endRun(await r.open({ trust, branch: branchOf(3, n += 1) }), trust);
  assert.deepEqual(asked.map((keys) => keys.some((k) => k.startsWith('hook.two.'))), [false, true]);
});

test('브랜치를 떠나(분리된 HEAD) 커밋하고 실행 브랜치와 갈라졌으면: 새 브랜치로 남기고 그 이름을 말해요', async () => {
  for (const pushed of [false, true]) {
    const r = repo();
    const wt = await r.open();
    writeFileSync(join(wt.dir, 'c.txt'), 'c\n'); git(wt.dir, 'add', '.'); git(wt.dir, 'commit', '-qm', 'c');
    git(wt.dir, 'checkout', '-q', '--detach', wt.base);
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR, approve: async () => pushed });
    if (pushed) { assert.deepEqual([out.pushed, git(r.remote, 'log', '-1', '--format=%s', wt.branch)], [true, 't']); continue; }
    assert.equal(out.branch, `${wt.branch}-t2`);
    assert.ok(out.note.includes(out.branch));
    await closeWorktree(wt);
    assert.equal(git(r.work, 'log', '-1', '--format=%s', out.branch), 't', '폴더를 지워도 남아요');
    assert.equal(git(r.work, 'log', '-1', '--format=%s', wt.branch), 'c');
  }
});

test('새 브랜치도 만들 수 없으면 작업 폴더를 남기라고 해요', async () => {
  const r = repo();
  const wt = await r.open();
  writeFileSync(join(wt.dir, 'c.txt'), 'c\n'); git(wt.dir, 'add', '.'); git(wt.dir, 'commit', '-qm', 'c');
  git(wt.dir, 'checkout', '-q', '--detach', wt.base);
  writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
  const gitRun = (args, o) => (args.includes('update-ref') ? Promise.reject(new Error('x')) : appGit(args, o));
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr, gitRun, approve: async () => false });
  assert.deepEqual([out.code, out.keepDir, out.branch, out.pushed], ['keptFolder', true, '', false]);
  assert.ok(wt.dir.endsWith(out.params.kept));
});

test('원격이 LFS 파일이 없다고 거절하면: 로그인이 아니라 LFS 를 말해요', async () => {
  for (const [said, code] of [['error: GH008: Your push referenced at least 1 unknown Git LFS object:', 'pushLfs'], ['error: GH013: Repository rule violations found', 'pushRefused']]) {
    const r = repo();
    const wt = await r.open();
    writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
    // 원격이 이 Mac 의 폴더면 받는 쪽 훅을 끄므로, 서버가 거절한 것처럼 push 만 흉내 내요
    const gitRun = (args, o) => (args.includes('push') ? Promise.reject(Object.assign(new Error('x'), { stderr: `remote: ${said}\n ! [remote rejected] a -> a (pre-receive hook declined)\n` })) : appGit(args, o));
    const out = await finishWorktree(wt, { title: 't', body: 'b', tool: noPr, gitRun });
    assert.deepEqual([out.code, out.pushed, out.commits], [code, false, 1]);
    assert.doesNotMatch(out.note, /로그인/);
  }
});

test('옛 인코딩(EUC-KR) 이름: 전역 설정에 있어도 끝까지 가고 작성자는 주인이 직접 커밋한 것과 같아요', async (t) => {
  const file = process.env.GIT_CONFIG_GLOBAL;
  const old = readFileSync(file);
  t.after(() => writeFileSync(file, old));
  const name = Buffer.from([0xc8, 0xab, 0xb1, 0xe6, 0xb5, 0xbf]);
  const r = repo();
  writeFileSync(file, Buffer.concat([Buffer.from('[user]\n\temail = owner@example.com\n\tname = '), name, Buffer.from('\n')]));
  const wt = await r.open();
  writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: PR });
  assert.equal(out.pushed, true);
  // git 은 UTF-8 이 아닌 이름의 바이트를 스스로 바꿔 적어요. 그래서 원래 바이트가 아니라 주인이 직접 커밋했을 때와 비교해요
  git(r.work, 'commit', '--allow-empty', '-qm', 'mine');
  const authorOf = (cwd, rev) => execFileSync('git', ['cat-file', 'commit', rev], { cwd, encoding: 'latin1' }).match(/^author (.*?) \d+ [+-]\d+$/m)[1];
  assert.match(authorOf(r.remote, wt.branch), /<owner@example\.com>$/);
  assert.equal(authorOf(r.remote, wt.branch), authorOf(r.work, 'HEAD'));
});

test('gh 가 부르는 git 에도 훅 끄기가 들어가요', async () => {
  const r = repo();
  r.hook('post-index-change', 'old');
  const wt = await r.open();
  writeFileSync(join(wt.dir, 'b.txt'), 'b\n');
  const bin = join(r.root, 'bin');
  mkdirSync(bin);
  const seen = join(r.root, 'seen');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\n{ git config --get hook.old.enabled; git config --get core.hooksPath; } > '${seen}'\ngit add -A\necho https://github.com/o/r/pull/9\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const out = await finishWorktree(wt, { title: 't', body: 'b', tool: runTool, env });
  assert.equal(out.pr?.number, 9);
  assert.equal(readFileSync(seen, 'utf8'), 'false\n/dev/null\n');
  assert.equal(existsSync(r.mark), false);
});

test('한글 이름의 CI 파일도 push 전 확인에 그대로 보여요', async () => {
  const r = repo();
  const wt = await r.open();
  mkdirSync(join(wt.dir, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(wt.dir, '.github', 'workflows', '배포.yml'), 'x\n');
  let seen = [];
  await finishWorktree(wt, { title: 't', body: 'b', tool: noPr, approve: async (files) => { seen = files; return false; } });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].normalize('NFC'), '.github/workflows/배포.yml');
  assert.equal(ciPaths(seen).length, 1);
});

test('둘러보기의 git: 앞 실행이 남긴 훅·필터·서명 확인 프로그램이 돌지 않아요', async () => {
  const r = repo();
  r.hook('post-index-change');
  writeFileSync(join(r.work, '.git', 'info', 'attributes'), '* filter=x\n');
  appendFileSync(r.config, `\n[filter "x"]\n\tclean = "touch ${r.mark}; cat"\n[core]\n\tfsmonitor = touch ${r.mark}\n`);
  writeFileSync(join(r.work, 'a.txt'), 'two\n');
  assert.match(await defaultRun('git', ['-C', r.work, 'status', '--short', '--branch']), /^## main[\s\S]*a\.txt/);
  assert.match(await defaultRun('git', ['-C', r.work, 'log', '--oneline', '-10']), /first$/);
  assert.equal(existsSync(r.mark), false);
});

test('옛 맡긴 일의 폴더 정리: 원래 저장소에 심은 훅이 돌지 않고 폴더와 참조는 지워요', async () => {
  const r = repo();
  const root = join(r.root, 'task-worktrees');
  mkdirSync(root);
  const tasks = new TaskWorktrees(root);
  const dir = tasks.pathOf(1, 2);
  git(r.work, 'worktree', 'add', '-q', '--detach', dir);
  writeFileSync(`${dir}.ohabout-task.json`, JSON.stringify({ top: r.work, used: 1 }));
  git(r.work, 'update-ref', 'refs/ohabout/2/x', 'HEAD');
  for (const e of ['reference-transaction', 'post-index-change']) r.hook(e, `old-${e}`); // 훅 이름이 사건 이름과 같으면 git 2.56 부터 git 이 스스로 멈춰요
  assert.equal(await tasks.remove(1, 2), true);
  assert.equal(existsSync(dir), false);
  assert.equal(git(r.work, 'for-each-ref', 'refs/ohabout/'), '');
  assert.ok(!git(r.work, 'worktree', 'list').includes(dir));
  assert.equal(existsSync(r.mark), false);
});
