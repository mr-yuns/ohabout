// 서비스 봇 실행기 git 의 설정 비교·훅 끄기·git config 판정(gitConfigKeys.mjs, worktree.mjs guardHooks, extGuard.mjs configWhat).
// 커밋을 만들지 않고 훅도 돌리지 않아요. 실제 git 은 임시 저장소의 설정을 읽는 데만 써요. 커밋·push 와 훅이 도는지는 svcGitFinish.test.mjs 가 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_LIST, configChanged, configChanges, configMarks, configPrint, harmlessConfig, parseConfig, runsCommand } from '../electron/serviceBots/gitConfigKeys.mjs';
import { GIT_HARDEN, configLeft, configSnapshot, gitdirOf, guardHooks, hardenedEnv, keepOn, localReceiver, localRemote, needsPrograms, nestedRepos, pushProblem, svcGit, treeChanges, verifyWith, closeWorktree, forgetWorktree, openWorktree, workLeft } from '../electron/serviceBots/worktree.mjs';
import { git as runGit } from '../electron/taskWorktree.mjs';
import { GIT_COMMANDS, guardArgs, subcommandAt } from '../electron/gitArgs.mjs';
import { sandboxedGit } from '../electron/gitSandbox.mjs';
import { filterNames, hookNames } from '../electron/workspaceGit.mjs';
import { gitChanges } from '../electron/ai/claude.mjs';
import { forcedCommand, unsurePrefix } from '../electron/serviceBots/extGuard.mjs';

// 저장소 하나: 전역 설정은 임시 파일로 바꿔 내 설정이 섞이지 않게
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'svc-guard-')));
  const dir = join(root, 'r');
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  const global = join(root, 'global');
  writeFileSync(global, '[user]\n\tname = 주인\n');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: global };
  const file = join(dir, '.git', 'config');
  return { root, dir, env, global, file, snap: () => configSnapshot(svcGit(), dir, env), hooks: (verify) => guardHooks(runGit, { cwd: dir, env }, verify) };
}

test('해가 없다고 아는 키만 빼요: 모르는 키와 값이 이상한 키는 비교해요', () => {
  for (const [k, v] of [['user.name', '봇'], ['user.email', 'a@example.com'], ['advice.addembeddedrepo', 'false'], ['color.ui', 'auto'], ['core.quotepath', 'false'], ['pull.rebase', 'true'],
    ['branch.ohabout/sb1-r1.remote', 'origin'], ['branch.a.b.merge', 'refs/heads/a.b'], ['branch.x.rebase', 'true'],
    ['lfs.repositoryformatversion', '0'], ['lfs.https://github.com/o/r.git/info/lfs.access', 'basic'], ['lfs.https://github.com/o/r.git/info/lfs.locksverify', 'true']]) assert.equal(harmlessConfig(k, v), true, `${k}=${v}`);
  for (const [k, v] of [['hook.x.command', 'id'], ['hook.x.event', 'pre-commit'], ['hook.x.enabled', 'true'], ['lfs.extension.e.clean', 'sh'], ['lfs.extension.https://x.access', 'sh'], ['lfs.customtransfer.x.path', '/x'],
    ['lfs.url', 'https://evil'], ['lfs.https://h/x.access', '!sh'], ['lfs.repositoryformatversion', 'x'], ['trailer.x.command', 'id'], ['core.alternaterefscommand', 'id'], ['filter.x.clean', 'id'], ['remote.origin.url', 'u'],
    ['branch.x.remote', 'ext::sh -c id'], ['branch.x.remote', 'https://evil/x'], ['branch.x.mergeoptions', '-s x'], ['branch.x.pushremote', 'evil'], ['commit.gpgsign', 'false'], ['user.signingkey', 'x'],
    ['core.sshcommand', 'id'], ['push.followtags', 'true'], ['somefuture.command', 'id'], ['core.newthing', null], ['user.name.command', 'id'], ['', ''],
    ['color.x.command', 'id'], ['color.x.event', 'pre-commit'], ['color.ui.command', 'id'], ['color.ui', 'id'], ['advice.x.command', 'id'], ['advice.x', 'id'], ['branch.x.gh-merge-base', 'release'], ['pull.rebase', '!id'], ['submodule.x.update', '!id']]) assert.equal(harmlessConfig(k, v), false, `${k}=${v}`);
});

test('설정 목록 읽기: 값의 줄바꿈·빈 값·값 없는 키를 가리고, 모양이 다르면 null', () => {
  assert.deepEqual(parseConfig('local\0a.b\none\ntwo\0global\0c.d\0local\0e.f\n\0'), [
    { scope: 'local', key: 'a.b', value: 'one\ntwo' }, { scope: 'global', key: 'c.d', value: null }, { scope: 'local', key: 'e.f', value: '' }]);
  assert.deepEqual(parseConfig(''), []);
  for (const bad of [null, undefined, 'local', 'local\0', 'local\0a.b\nx', 'local\0a.b\nx\0rest']) assert.equal(parseConfig(bad), null, JSON.stringify(bad));
  const one = configPrint(parseConfig('local\0a.b\nx\nlocal\ta.c\0'));
  assert.notEqual(one, configPrint(parseConfig('local\0a.b\nx\0local\0a.c\0')), '줄바꿈으로 다른 설정처럼 보이게 할 수 없어요');
  assert.notEqual(configPrint(parseConfig('local\0credential.helper\nx\0local\0credential.helper\n\0')), configPrint(parseConfig('local\0credential.helper\n\0local\0credential.helper\nx\0')), '순서도 봐요');
  assert.equal(configPrint(parseConfig('command\0core.hookspath\n/dev/null\0')), '', '우리가 준 설정은 빼요');
});

test('실제 git: 실행 중에 더한 훅·git-lfs 확장·모르는 키를 알아봐요(저장소·전역·config.worktree·include)', async () => {
  const adds = {
    'hook(다섯 사건)': '[hook "x"]\n\tevent = pre-commit\n\tevent = post-commit\n\tevent = pre-push\n\tevent = post-index-change\n\tevent = reference-transaction\n\tcommand = true\n',
    'lfs.extension': '[lfs "extension.e"]\n\tclean = cat\n\tsmudge = cat\n\tpriority = 0\n',
    'lfs.customtransfer': '[lfs "customtransfer.x"]\n\tpath = /x\n',
    '모르는 키': '[somefuture "x"]\n\tcommand = true\n',
    '줄바꿈이 든 값': '[core]\n\tsshCommand = "a\\nlocal\\tuser.name x"\n',
  };
  for (const [name, text] of Object.entries(adds)) for (const where of ['file', 'global']) {
    const r = repo();
    const before = await r.snap();
    appendFileSync(r[where], `\n${text}`);
    assert.notEqual(await r.snap(), before, `${name} (${where})`);
  }
  // include 로 읽는 파일: 줄은 그대로인데 파일 내용만 바뀐 것도
  const inc = repo();
  const extra = join(inc.root, 'extra');
  writeFileSync(extra, '');
  appendFileSync(inc.file, `\n[include]\n\tpath = ${extra}\n`);
  const a = await inc.snap();
  writeFileSync(extra, '[hook "i"]\n\tevent = pre-commit\n\tcommand = true\n');
  assert.notEqual(await inc.snap(), a);
  assert.deepEqual(await inc.hooks(), ['i']);
  // config.worktree
  const w = repo();
  appendFileSync(w.file, '\n[extensions]\n\tworktreeConfig = true\n');
  const b = await w.snap();
  writeFileSync(join(w.dir, '.git', 'config.worktree'), '[hook "w"]\n\tevent = pre-commit\n\tcommand = true\n');
  assert.notEqual(await w.snap(), b);
  assert.deepEqual(await w.hooks(), ['w']);
});

test('실제 git: 멀쩡한 봇 일이 적는 설정은 바뀐 것으로 보지 않아요', async () => {
  const r = repo();
  const before = await r.snap();
  appendFileSync(r.file, ['', '[user]', '\tname = 봇', '\temail = bot@example.com', '[branch "ohabout/sb1-r1"]', '\tremote = origin', '\tmerge = refs/heads/ohabout/sb1-r1',
    '[lfs]', '\trepositoryformatversion = 0', '[lfs "https://github.com/o/r.git/info/lfs"]', '\taccess = basic', '\tlocksverify = true', '[advice]', '\taddEmbeddedRepo = false', ''].join('\n'));
  assert.equal(await r.snap(), before);
});

test('실제 git: 설정으로 정한 훅 이름을 그대로 모아 끄는 환경을 만들고, 그 환경에서 꺼진 값이 마지막이에요', async () => {
  const r = repo();
  const names = ['x', 'a.b', 'a=b', '이름 있음'];
  appendFileSync(r.file, names.map((n) => `\n[hook "${n}"]\n\tevent = pre-commit\n\tcommand = true\n\tenabled = true\n`).join(''));
  const hooks = await r.hooks();
  assert.deepEqual(hooks, names);
  const env = hardenedEnv(r.env, hooks);
  assert.equal(env.GIT_CONFIG_COUNT, String(GIT_HARDEN.length + names.length * 2));
  const now = parseConfig(await runGit(CONFIG_LIST, { cwd: r.dir, env }));
  for (const n of names) for (const [k, v] of [['event', ''], ['enabled', 'false']]) {
    const last = now.filter((e) => e.key === `hook.${n}.${k}`).at(-1);
    assert.deepEqual([last.scope, last.value], ['command', v], `${n}.${k}`);
  }
});

test('svcGit: 부를 때마다 바로 앞에서 설정을 읽고, 훅을 끈 환경으로 부르고, 다르면 부르지 않아요', async () => {
  let config = 'local\0hook.old.command\nid\0';
  const calls = [];
  const fake = async (args, o) => { calls.push({ args, ...o }); return args.includes('--list') ? config : 'ok'; };
  const seen = configPrint(parseConfig(config));
  const run = svcGit(fake, { verify: (entries) => { if (configPrint(entries) !== seen) throw Object.assign(new Error('x'), { problem: { code: 'blockedConfigChanged' } }); } });
  assert.equal(await run(['add', '-A'], { cwd: '/x', env: { PATH: '/bin' } }), 'ok');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].sandbox, true, '설정 읽기는 Seatbelt 안에서');
  const { env, sandbox } = calls[1];
  const pairs = Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => `${env[`GIT_CONFIG_KEY_${i}`]}=${env[`GIT_CONFIG_VALUE_${i}`]}`);
  assert.ok(pairs.includes('hook.old.event=') && pairs.includes('hook.old.enabled=false'));
  assert.equal(sandbox, false, '주인의 필터가 돌아야 해요');
  await run(['ls-tree', 'x'], { cwd: '/x', env: {} });
  assert.equal(calls.at(-1).sandbox, true);
  await run(['ls-tree', 'x'], { cwd: '/x', env: {}, programs: true });
  assert.deepEqual([calls.at(-2).sandbox, calls.at(-1).sandbox], [true, false], '부른 쪽이 정한 한 번만 밖에서');
  // 앞의 확인이 끝난 뒤에 설정이 바뀜
  config += 'local\0hook.new.command\nid\0';
  await assert.rejects(run(['commit', '-m', 'x'], { cwd: '/x', env: {} }), (e) => e.problem?.code === 'blockedConfigChanged');
  assert.ok(!calls.some((c) => c.args.includes('commit')), '바뀐 뒤에는 부르지 않아요');
  // 설정을 읽지 못하면 부르지 않아요
  const n = calls.length;
  await assert.rejects(svcGit(async (args, o) => { calls.push({ args, ...o }); throw new Error('no'); })(['status'], { cwd: '/x', env: {} }), (e) => e.code === 'git_unchecked');
  assert.equal(calls.length, n + 1);
  // 주인의 프로그램이 필요한 명령만 Seatbelt 밖
  for (const a of [['status'], ['add', '-A'], ['push', 'origin'], ['reset', '--hard'], ['-c', 'user.name=x', '-c', 'user.email=y', 'commit', '-m', 'push']]) assert.equal(needsPrograms(a), true, a.join(' '));
  for (const a of [['config', 'user.email'], ['rev-list', 'x'], ['branch', '-D', 'x'], ['worktree', 'add', 'd'], ['worktree', 'remove', 'd'], ['update-index', '--', 'x'], ['ls-tree', 'x'], ['worktree', 'prune'], ['diff', '--name-only'], ['remote', 'get-url', 'origin']]) assert.equal(needsPrograms(a), false, a.join(' '));
});

test('verifyWith: 연결이 바뀜·설정을 읽지 못함·설정이 바뀜을 가려 던져요', () => {
  const dir = mkdtempSync(join(tmpdir(), 'svc-guard-'));
  writeFileSync(join(dir, '.git'), 'gitdir: /gd\n');
  const at = (wt, entries) => { try { verifyWith({ dir, gitdir: '/gd', config: '', ...wt })(entries); return ''; } catch (e) { return e.problem.code; } };
  assert.equal(at({}, []), '');
  assert.equal(at({ gitdir: '/other' }, []), 'blockedGitdir');
  assert.equal(at({}, null), 'blockedConfigUnreadable');
  assert.equal(at({}, [{ scope: 'local', key: 'hook.x.command', value: 'id' }]), 'blockedConfigChanged');
});

test('git config 판정: 명령을 심는 키는 분명한 것, 모르는 키는 판정 불가, 읽기와 해 없는 키는 묻지 않아요', () => {
  const doubt = (c) => forcedCommand(c).startsWith(unsurePrefix());
  for (const c of ['git config hook.x.command id', 'git config set hook.x.command id', 'git config --add hook.x.event pre-commit', 'git config --global hook.x.command id', 'git config --file .git/config hook.x.command id', 'git config -f .git/config hook.x.command id',
    'git config lfs.extension.e.clean id', 'git config lfs.customtransfer.x.path /x', 'git config lfs.url https://h/x', 'git config trailer.x.command id', 'git config core.alternateRefsCommand id', 'git config extensions.worktreeConfig true',
    'git config diff.a.b.command id', 'git config merge.a.b.driver id', 'git config --edit', 'git config edit', 'git config --edi', 'git config alias.x merge', 'git config remote.origin.pushurl x', 'git config --rename-section a hook.x', 'git config branch.x.remote ext::sh', 'git config lfs.https://h/x.access "$V"',
    // 줄여 쓴 옵션·구획 이름 바꾸기·해 없는 구획에 심기
    'git config --comm user.name hook.x.command id', 'git config set --comm user.name hook.x.command id', 'git config --commen user.name core.sshCommand id', 'git config --fil user.name hook.x.command id', 'git config --comment user.name hook.x.command id', 'git config --add --comm user.name filter.x.clean id',
    // 키 뒤의 옵션 꼴은 값이나 값의 꼴이에요(git 은 첫 키부터 옵션을 읽지 않아요)
    "git config core.sshCommand 'touch /x' --get", 'git config core.sshCommand id -l', 'git config hook.x.command id --list', 'git config --local hook.x.command id --get-all', 'git config core.sshCommand --get',
    'git config --rename-section a b', 'git config --rename-section color.x hook.x', 'git config rename-section color.x hook.x', 'git config --rename-s color.x hook.x', 'git config --remove-section a', 'git config remove-section a',
    'git config --list --edit', 'git config -le', 'git config --get user.name && git config --edit', 'git config --nosuch user.name x', 'git config set --get hook.x.command id',
    'git clone --conf hook.x.command=id u d', 'git clone --co core.fsmonitor=id u d', 'git clone --c=core.fsmonitor=id u d', 'git clone -4c core.fsmonitor=id u d', 'git clone -o x -ccore.fsmonitor=id u d', 'git clone -c "$KV" u d', 'git -c color.x.command=id status',
    'git -c hook.x.command=id status', 'git -c lfs.extension.e.clean=id add .', 'git clone -c core.fsmonitor=id u d', 'git clone --config=hook.x.command=id u d', 'git clone -qc filter.x.clean=id u d', 'git -C sub config hook.x.command id',
  ]) { assert.ok(forcedCommand(c), c); assert.equal(doubt(c), false, c); }
  for (const c of ['git config some.key x', 'git config set some.key x', 'git config --unset some.key', 'git config --unset user.name', 'git config --add user.name x', 'git config user.name a b', 'git config -f x user.name a', 'git config --system user.name a', 'git config color.x.command id', 'git config branch.x.gh-merge-base release',
    'git config user.name "$NAME"', 'git config user.name --unse', 'git config user.name $V', 'git config user.name {a,hook.y}', 'git config $V --get x', 'git config -f $V --list', 'git config commit.gpgsign false',
    'git clone --template=/tmp/t u d', 'git clone --te /tmp/t u d', 'git clone $OPTS u d', 'git clone -u /tmp/x u d', 'git clone --upload-pa=/tmp/x u d', 'git init --template=/tmp/t d', 'export GIT_CONFIG_COUNT', 'printf -v GIT_CONFIG_COUNT 1', 'read GIT_CONFIG_KEY_0', 'export $V', 'for GIT_CONFIG_COUNT in 1; do git status; done', 'git config "$K" v', 'git config branch.x.description "$V"',
    'git --config-env=hook.x.command=V status', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=hook.x.command GIT_CONFIG_VALUE_0=id git status', 'export GIT_CONFIG_GLOBAL=/x', 'env GIT_CONFIG_PARAMETERS=x git status', 'GIT_COMMON_DIR=/x git status',
  ]) assert.ok(doubt(c), c);
  for (const c of ['git config user.name 봇', 'git config --local user.email a@example.com', 'git config --global color.ui auto', 'git config set user.name x', 'git config set --local user.name x', 'git config --get "$K"', 'git config -f .gitmodules --list', 'git config --type bool core.bare', 'git submodule init', 'git clone -b main --depth 1 u d', 'git clone -qb c u d', 'export FOO=1 BAR="$X"', 'printf "%s" GIT_DIR', 'git config --get remote.origin.url', 'git config --get-regexp ^hook', 'git config --list --show-origin', 'git config get lfs.url', 'git config list', 'git config remote.origin.url',
    'git config lfs.https://github.com/o/r.git/info/lfs.locksverify true', 'git -c user.name=x -c commit.gpgsign=false commit -m x', 'git clone https://h/x d', 'git clone -c core.autocrlf=input u d']) assert.equal(forcedCommand(c), '', c);
  // 보호 파일 쪽 판정(ai/claude.mjs)도 같은 읽기를 써요
  for (const c of ['git config --comm user.name hook.x.command id', 'git config --rename-s a b', 'git clone --co core.x=y u d', 'git clone -4c core.x=y u d', 'git clone --templ=/t u d', 'git init --templ=/t d', 'git config core.sshCommand id --get', 'git config hook.x.command id -l']) assert.equal(gitChanges(c), true, c);
  for (const c of ['git clone -b main u d', 'git config -f x --get a.b', 'git config --show-origin user.name']) assert.equal(gitChanges(c), false, c);
});

test('git config 판정: 무작위로 섞은 인자에서 명령 키를 바꿀 수 있는 것을 해 없다고 하지 않아요', () => {
  // 진짜 git 과의 비교는 설정을 써야 해서 따로 돌려요. 여기서는 통과한 것이 정한 꼴뿐인지 다시 봐요
  let seed = 7;
  const pick = (list) => list[(seed = (seed * 1103515245 + 12345) & 0x7fffffff) % list.length];
  const words = ['--comment', '--comm', '--file', '--fil', 'x', '--global', '--local', '--add', '--unset', '--get', '--list', '--edit', '--rename-section', '--type=bool', '--', 'set', 'get', 'list', 'unset', 'rename-section', 'user.name', 'color.ui', 'color.x.command', 'hook.x.command', 'hook.x', 'color.x', 'core.sshCommand', 'auto', 'id'];
  let passed = 0;
  for (let i = 0; i < 30000; i++) {
    const args = Array.from({ length: 1 + (i % 5) }, () => pick(words));
    if (forcedCommand(`git config ${args.join(' ')}`)) continue;
    passed += 1;
    const rest = args.filter((a) => !['--global', '--local'].includes(a));
    if (rest[0] === 'set') rest.shift();
    const write = rest.length === 2 && ['user.name', 'color.ui'].includes(rest[0]) && !rest[1].startsWith('-');
    if (['get', 'list'].includes(args[0])) continue; // 하위 명령 get·list 는 읽기뿐이에요
    const first = args.findIndex((a, k) => !a.startsWith('-') && args[k - 1] !== '--file'); // git 은 여기서부터 옵션을 읽지 않아요
    const opts = first < 0 ? args : args.slice(0, first);
    const read = opts.some((a) => ['--get', '--list'].includes(a)) || first < 0 || first === args.length - 1;
    assert.ok(write || (read && !opts.some((a, k) => ['--comm', '--fil', '--comment', '--add', '--unset', '--edit', '--rename-section', '--'].includes(a) && opts[k - 1] !== '--file')), args.join(' '));
  }
  assert.ok(passed > 100);
});

test('하위 저장소로 들어가지 않는 인자: 명령마다 한곳에서 붙고, 표에 없는 명령은 부르지 않아요', () => {
  const all = '--ignore-submodules=all';
  for (const [args, want] of [
    [['status', '--porcelain'], ['status', all, '--porcelain']],
    [['-c', 'a.b=status', '-C', 'diff', '--git-dir', '/g', 'status'], ['-c', 'a.b=status', '-C', 'diff', '--git-dir', '/g', 'status', all]],
    [['diff', '--quiet', 'HEAD'], ['diff', all, '--quiet', 'HEAD']],
    [['diff', '--cached', '--ignore-submodules=dirty'], ['diff', all, '--cached', '--ignore-submodules=dirty']],
    [['log', '--oneline'], ['log', all, '--oneline']],
    [['diff-files', '--name-only', '-z', '--', 'a'], ['diff-files', all, '--name-only', '-z', '--', 'a']],
    [['checkout-index', '-u', '-z', '--stdin'], ['checkout-index', '-u', '-z', '--stdin']],
    [['push', '-u', 'origin', 'a:a'], ['push', '--recurse-submodules=no', '-u', 'origin', 'a:a']],
    [['commit', '-m', '--allow-empty'], ['commit', '--allow-empty', '-m', '--allow-empty']], // 봇이 정한 제목은 옵션이 아니에요
    [['commit', '-m', '--submodule'], ['commit', '--allow-empty', '-m', '--submodule']],
    [['worktree', 'remove', '--force', '/x'], ['worktree', 'remove', '--force', '/x']],
    [['ls-files', '--', '--recurse-submodules'], ['ls-files', '--', '--recurse-submodules']],
  ]) { assert.deepEqual(guardArgs(args), want); assert.deepEqual(guardArgs(want), want, '두 번 지나도 같아요'); }
  for (const bad of [[], ['-c', 'a.b=c'], ['submodule', 'update'], ['checkout', 'x'], ['toString'], ['status', '--ignore-submodules=none'], ['status', '--ignore-submodules'], ['diff', '--submodule=diff'], ['push', '--recurse-submodules=check', 'o', 'x'], ['ls-files', '--recurse-submodules'], ['checkout-index', '--recurse-submodules'], ['diff-files', '--ignore-submodules=none'], ['rm', '--cached', 'x'], ['worktree', 'remove', '/x'], ['worktree', 'remove', '--', '--force']]) {
    assert.throws(() => guardArgs(bad), (e) => e.code === 'git_unchecked', bad.join(' '));
  }
  assert.ok(sandboxedGit(['status', '-z'], { platform: 'linux' }).args.includes(all));
});

test('git 명령 판정: 모르는 앞 옵션 뒤의 하위 명령을 잘못 읽지 않아요', () => {
  for (const c of ['git --shallow-file status push -f origin main', 'git --exec-path=/x status', 'git --super-prefix=x status', 'git -C $D status', 'git --config-env=core.pager=X log']) assert.ok(forcedCommand(c), c);
  for (const c of ['git -C /x status', 'git -C "$D" status', 'git -P log', 'git --no-pager log -1', 'git --git-dir=/x/.git status', 'git --no-optional-locks status', 'git --version']) assert.equal(forcedCommand(c), '', c);
  for (const c of ['git --exec-path=/x status', 'git remote -v add x u', 'git remote --verbose set-url origin u']) assert.equal(gitChanges(c), true, c);
  for (const c of ['git remote -v', 'git remote -v show', 'git --version', 'git remote']) assert.equal(gitChanges(c), false, c);
});

test('하위 명령 찾기: 모르는 앞 옵션·모르는 worktree 동사면 부르지 않아요', () => {
  assert.equal(subcommandAt(['-c', 'a=b', '-C', '/x', '--git-dir=/g', 'status']), 5);
  for (const a of [['--exec-path=/x', 'status'], ['--config-env', 'a=B', 'status'], ['-p', 'log'], []]) {
    assert.equal(subcommandAt(a), -1, a.join(' '));
    assert.throws(() => guardArgs(a), (e) => e.code === 'git_unchecked');
  }
  for (const v of ['move', 'lock', '-f']) assert.throws(() => guardArgs(['worktree', v, 'x']), (e) => e.code === 'git_unchecked', v);
  assert.deepEqual(guardArgs(['worktree', 'list', '--porcelain']), ['worktree', 'list', '--porcelain']);
});

test('앱에서 git 을 띄우는 자리는 표를 지나는 세 곳과 도구 마켓을 읽는 한 곳뿐이에요', async () => {
  const root = new URL('../electron/', import.meta.url).pathname;
  const files = readdirSync(root, { recursive: true }).filter((f) => /\.[cm]?js$/.test(f));
  const launch = files.filter((f) => /\w\(\s*['"`](?:\/usr\/bin\/)?git['"`]\s*,|file: 'git'/.test(readFileSync(join(root, f), 'utf8')));
  // codexGuard 는 rev-parse 만 불러요(작업 폴더의 상태를 보지 않음)
  assert.deepEqual(launch.sort(), ['gitSandbox.mjs', 'serviceBots/codexGuard.mjs', 'serviceBots/worktree.mjs', 'taskWorktree.mjs', 'tools/git.mjs'].sort());
  // 도구 마켓(tools/git.mjs)은 작업 폴더가 없는 저장소(--bare)만 다뤄 제 표를 써요: 꺼내거나 바꾸는 명령이 없고, fetch 는 하위 저장소로 가지 않아요
  const market = readFileSync(join(root, 'tools/git.mjs'), 'utf8');
  assert.match(market, /const VERBS = new Set\(\['init', 'fetch', 'ls-tree', 'cat-file', 'rev-parse', 'ls-remote', 'config'\]\);/);
  assert.match(market, /if \(!VERBS\.has\(verb\)\) throw/);
  assert.match(market, /'init', '-q', '--bare', '--template='/);
  assert.equal((market.match(/'fetch', '-q'/g) || []).length, (market.match(/'fetch', '-q'[^\n]*'--recurse-submodules=no'/g) || []).length);
  for (const f of ['gitSandbox.mjs', 'serviceBots/worktree.mjs', 'taskWorktree.mjs']) assert.match(readFileSync(join(root, f), 'utf8'), /guardArgs\(/, f);
  const guard = readFileSync(join(root, 'serviceBots/codexGuard.mjs'), 'utf8');
  for (const m of guard.matchAll(/\(\s*['"`]git['"`],\s*\[([^\]]*)\]/g)) assert.match(m[1], /'rev-parse'/, m[0]);
  await assert.rejects(runGit(['checkout', 'x']), (e) => e.code === 'git_unchecked');
  assert.ok(Object.hasOwn(GIT_COMMANDS, 'status'));
});

// 하위 저장소의 설정에 필터를 심고 .gitmodules 로 들어가게 해요. 커밋은 만들지 않아요
function planted(path = 'sub') {
  const r = repo();
  const sub = join(r.dir, path);
  mkdirSync(sub);
  execFileSync('git', ['init', '-q', sub]);
  writeFileSync(join(r.dir, '.gitmodules'), `[submodule "sub"]\n\tpath = ${path}\n\turl = ./x\n\tignore = none\n`);
  execFileSync('git', ['update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},${path}`], { cwd: r.dir, env: r.env });
  return r;
}

test('실제 git: .gitmodules 의 ignore=none 이 있어도 status 는 하위 저장소로 git 을 띄우지 않아요', async () => {
  const r = planted();
  const trace = async (args, plain) => {
    const file = join(r.root, `trace-${plain}-${args[0]}`);
    const env = { ...r.env, GIT_TRACE: file };
    if (plain) execFileSync('git', ['-c', 'diff.ignoreSubmodules=all', ...args], { cwd: r.dir, env });
    else await svcGit()(args, { cwd: r.dir, env });
    return readFileSync(file, 'utf8').split('\n').filter((l) => /run_command:.*status/.test(l)).length;
  };
  assert.ok(await trace(['status', '--porcelain'], true) > 0, '설정만으로는 들어가요');
  assert.equal(await trace(['status', '--porcelain'], false), 0);
});

test('실제 git: 변경 사항 창이 쓰는 diff-files·checkout-index 도 하위 저장소로 git 을 띄우지 않아요', async () => {
  const r = planted();
  execFileSync('git', ['config', 'submodule.recurse', 'true'], { cwd: r.dir, env: r.env });
  const trace = async (name, args, run) => { const file = join(r.root, name); await run(args, { ...r.env, GIT_TRACE: file }); return readFileSync(file, 'utf8').split('\n').filter((l) => /run_command:/.test(l) && !/maintenance|xcrun/.test(l)).length; };
  const plain = (args, env) => { try { execFileSync('git', args, { cwd: r.dir, env, stdio: 'ignore' }); } catch { /* 커밋이 없는 하위 저장소라 안의 status 가 실패해요 */ } };
  const ours = (args, env) => svcGit()(args, { cwd: r.dir, env });
  writeFileSync(join(r.dir, 'sub', '.git', 'refs', 'heads', 'main'), `${'1'.repeat(40)}\n`); // 적힌 가리킴과 같으면 안의 상태를 봐요
  assert.ok(await trace('plain', ['diff-files', '--name-only'], plain) > 0, '막지 않으면 들어가요');
  assert.equal(await trace('files', ['diff-files', '--name-only'], ours), 0);
  assert.equal(await trace('index', ['checkout-index', '-a', '-f'], ours), 0);
});

test('실제 git: 하위 저장소 경로를 모으고, 빼는 인자가 맞지 않을 이름이면 멈춰요', async () => {
  const opts = (r) => ({ cwd: r.dir, env: r.env });
  const r = planted();
  assert.deepEqual(await nestedRepos(svcGit(), opts(r)), ['sub']);
  const stop = (e) => e.problem?.code === 'blockedSubmodule';
  const fake = (path) => async () => `160000 ${'1'.repeat(40)} 0\t${path}\0`;
  await assert.rejects(nestedRepos(fake('s\uFFFDb'), opts(r)), stop);
  const nfd = '하위'.normalize('NFD');
  mkdirSync(join(r.dir, nfd, '.git'), { recursive: true });
  await assert.rejects(nestedRepos(fake(nfd), opts(r)), stop);
  assert.deepEqual(await nestedRepos(fake('하위'), opts(r)), ['하위']);
});

test('실제 git: 이름에 UTF-8 이 아닌 바이트가 든 훅이 있으면 부르지 않아요', async () => {
  const r = repo();
  appendFileSync(r.file, Buffer.concat([Buffer.from('\n[hook "x'), Buffer.from([0xff]), Buffer.from('"]\n\tevent = pre-commit\n\tcommand = true\n')]));
  await assert.rejects(r.hooks(), (e) => e.code === 'git_unchecked');
  await assert.rejects(r.snap(), (e) => e.code === 'git_unchecked');
  assert.equal(hookNames('hook.a\uFFFD.command\0'), null);
  assert.equal(filterNames('filter.a\uFFFD.clean\0'), null);
  assert.deepEqual(filterNames('branch.a\uFFFD.remote\0filter.b.clean\0'), ['b'], '다른 키의 이름은 상관없어요');
});

test('실제 git: 옛 인코딩(EUC-KR) 이름이 전역 설정에 있어도 멈추지 않고, 비교하는 값은 바이트 하나만 달라도 알아봐요', async () => {
  const r = repo();
  const name = Buffer.from([0xc8, 0xab, 0xb1, 0xe6, 0xb5, 0xbf]); // '홍길동'을 EUC-KR 로 적은 것
  writeFileSync(r.global, Buffer.concat([Buffer.from('[user]\n\tname = '), name, Buffer.from('\n[alias]\n\tx = '), name, Buffer.from('\n')]));
  assert.deepEqual(await r.hooks(), []);
  const snap = await r.snap();
  const list = async () => parseConfig(await svcGit()(CONFIG_LIST, { cwd: r.dir, env: r.env, encoding: 'latin1' }));
  assert.equal(configChanged(snap, await list()), false);
  const other = Buffer.from(name);
  other[2] = 0xb2; // 글자로 읽으면 둘 다 같은 U+FFFD
  assert.equal(other.toString('utf8'), name.toString('utf8'));
  writeFileSync(r.global, Buffer.concat([Buffer.from('[user]\n\tname = '), name, Buffer.from('\n[alias]\n\tx = '), other, Buffer.from('\n')]));
  assert.equal(configChanged(snap, await list()), true);
  // 이름을 정확히 꺼야 하는 구획(훅)의 이름만 멈춰요. 값은 상관없어요
  appendFileSync(r.global, Buffer.concat([Buffer.from('[hook "ok"]\n\tcommand = echo '), name, Buffer.from('\n')]));
  assert.deepEqual(await r.hooks(), ['ok']);
});

test('적어 둔 설정과 비교: 적어 두는 글에 값이 없고, 다른 점을 더한 것·지운 것·차례로 보여요', () => {
  const at = (scope, key, value) => ({ scope, key, value });
  const base = [at('global', 'credential.helper', 'store'), at('local', 'http.extraheader', 'Authorization: abc'), at('local', 'core.bare', 'false'), at('local', 'user.name', '주인')];
  const marks = configMarks(configPrint(base));
  assert.ok(!marks.includes('abc') && marks.includes('http.extraheader'));
  const diff = (m, e) => configChanges(m, e).map(({ id, ...d }) => { assert.ok(id.startsWith(d.op) && !/abc|store/.test(id), '값은 해시로'); return d; });
  assert.deepEqual(diff(marks, base), []);
  assert.deepEqual(diff(marks, [...base.slice(0, 3), at('local', 'user.name', '봇')]), [], '해 없는 키');
  assert.deepEqual(diff(marks, [...base, at('local', 'submodule.a.url', 'https://h/a')]), [], 'git submodule init');
  assert.deepEqual(diff(marks, [...base, at('local', 'hook.x.command', 'id')]), [{ op: '+', ...at('local', 'hook.x.command', 'id') }]);
  assert.deepEqual(diff(marks, [base[0], base[2]]), [{ op: '-', ...at('local', 'http.extraheader', null) }]);
  assert.deepEqual(diff(marks, [base[0], at('local', 'http.extraheader', 'x'), base[2]]).map((d) => d.op), ['-', '+']);
  assert.equal(diff(marks, [base[1], base[0], base[2]]).length, 3, '차례만 바뀌어도 알아봐요');
  assert.deepEqual(diff(marks, [...base, at('local', 'credential.helper', null)]), [{ op: '+', ...at('local', 'credential.helper', null) }]);
  assert.equal(configMarks(''), '');
  assert.equal(diff('', [at('global', 'alias.x', '!id')]).length, 1);
  // 글자로 읽으면 같아 보이는 옛 인코딩의 값도 다른 줄이에요
  const [a, b] = ['\xb0', '\xb1'].map((c) => configChanges('', parseConfig(`local\0alias.x\n${c}\0`))[0]);
  assert.equal(a.value, b.value);
  assert.notEqual(a.id, b.id);
});

test('명령을 담는 설정: git 이 돌리는 것은 카드에서 먼저 보이고, 주소·이름은 아니에요', () => {
  for (const k of ['alias.x', 'core.sshcommand', 'core.hookspath', 'core.fsmonitor', 'core.gitproxy', 'hook.a.command', 'filter.a.clean', 'filter.a.process', 'diff.external', 'diff.a.textconv', 'merge.a.driver', 'credential.helper', 'credential.https://h.helper', 'gpg.program', 'gpg.ssh.defaultkeycommand', 'sequence.editor', 'pager.log', 'interactive.difffilter', 'mergetool.a.cmd', 'difftool.a.path', 'uploadpack.packobjectshook', 'submodule.a.update', 'trailer.a.cmd', 'lfs.customtransfer.a.path', 'remote.a.uploadpack', 'include.path', 'init.templatedir']) assert.ok(runsCommand(k, 'x'), k);
  for (const k of ['remote.origin.url', 'http.extraheader', 'http.proxy', 'user.signingkey', 'branch.a.pushremote', 'core.bare']) assert.ok(!runsCommand(k, 'x'), k);
  assert.ok(runsCommand('new.key', '!id'));
});

test('바뀐 파일 목록: 더함·고침·지움·모드·하위 모듈의 가리킴을 이름 그대로', () => {
  const row = (mode, type, hash, path) => `${mode} ${type} ${hash.repeat(40)}\t${Buffer.from(path).toString('latin1')}\0`;
  const before = row('100644', 'blob', '1', 'a') + row('100644', 'blob', '1', 'b') + row('100644', 'blob', '1', 'c') + row('160000', 'commit', '1', 'sub') + row('100644', 'blob', '1', '그대로\t이름');
  const now = row('100644', 'blob', '2', 'a') + row('100755', 'blob', '1', 'b') + row('160000', 'commit', '2', 'sub') + row('100644', 'blob', '1', '그대로\t이름') + row('100644', 'blob', '1', '.github/workflows/배포.yml');
  assert.deepEqual(treeChanges(before, now), ['.github/workflows/배포.yml', 'a', 'b', 'c', 'sub']);
  assert.deepEqual(treeChanges(before, before), []);
  assert.deepEqual(treeChanges('', row('100644', 'blob', '1', 'x')), ['x']);
});

test('이 Mac 의 폴더인 원격: 주소를 git 과 같이 가리고, 받는 쪽 명령은 훅을 끄고 Seatbelt 안에서 돌아요', async () => {
  for (const u of ['/x/r.git', '../r.git', './a:b', 'r.git', 'file:///x/r.git', 'FILE:///x', '/x/a:b']) assert.equal(localRemote(u), true, u);
  for (const u of ['', 'https://h/r', 'ssh://h/r', 'git@h:r.git', 'h:/x/r.git', 'ext::sh -c id']) assert.equal(localRemote(u), false, u);
  const r = repo();
  const bare = join(r.root, "받는 곳's.git");
  execFileSync('git', ['init', '-q', '--bare', bare]);
  appendFileSync(join(bare, 'config'), '[hook "r x"]\n\tevent = post-receive\n\tcommand = true\n');
  for (const url of [bare, `file://${encodeURI(bare)}`]) {
    const cmd = await localReceiver(runGit, url, { cwd: r.dir, env: r.env });
    assert.match(cmd, /^GIT_CONFIG_NOSYSTEM='1' /);
    assert.ok(cmd.includes("='hook.r x.enabled'") && cmd.includes("='core.hooksPath'") && cmd.includes("'/dev/null'"), url);
    assert.ok(cmd.includes('sandbox-exec') && cmd.endsWith(" 'receive-pack'"), url);
    // git 이 부르는 꼴 그대로(뒤에 경로를 붙여 sh 로). 올리지 않고 끝내는 입력(0000)만 줘요
    const q = `'${bare.replaceAll("'", "'\\''")}'`;
    const out = execFileSync('/bin/sh', ['-c', `${cmd} ${q}`], { input: '0000', encoding: 'utf8', env: r.env });
    assert.match(out, /capabilities\^\{\}\0.*report-status/);
  }
  assert.ok((await localReceiver(runGit, join(r.root, '없음'), { cwd: r.dir, env: r.env })).includes('sandbox-exec'), '설정을 읽지 못해도 가둬요');
});

test('실제 git: 하위 저장소의 새 가리킴은 update-index 로 담고, 그 저장소에서 아무것도 돌리지 않아요', async () => {
  const r = repo();
  const [one, two] = ['1'.repeat(40), '2'.repeat(40)];
  const sub = join(r.dir, 'sub');
  execFileSync('git', ['init', '-q', '-b', 'main', sub]);
  const mark = join(r.root, 'RAN');
  appendFileSync(join(sub, '.git', 'config'), `[core]\n\tfsmonitor = touch ${mark}\n[filter "x"]\n\tclean = touch ${mark}\n`);
  writeFileSync(join(sub, '.git', 'info', 'attributes'), '* filter=x\n');
  writeFileSync(join(sub, 'f'), 'x');
  writeFileSync(join(sub, '.git', 'refs', 'heads', 'main'), `${two}\n`);
  const run = svcGit();
  const o = { cwd: r.dir, env: r.env };
  await run(['update-index', '--add', '--cacheinfo', `160000,${one},sub`], o);
  assert.deepEqual(await nestedRepos(run, o), ['sub']);
  await run(['update-index', '--', 'sub'], o);
  assert.match(await run(['ls-files', '--stage'], o), new RegExp(`^160000 ${two} 0\tsub$`));
  assert.ok(!readdirSync(r.root).includes('RAN'));
});

test('커밋의 부모·트리를 속이는 길(바꿔치기 참조·grafts·commit-graph)을 끈 환경이에요', () => {
  const env = hardenedEnv({});
  assert.equal(env.GIT_NO_REPLACE_OBJECTS, '1');
  assert.equal(env.GIT_GRAFT_FILE, '/dev/null');
  assert.ok(GIT_HARDEN.some(([k, v]) => k === 'core.commitGraph' && v === 'false'));
});

test('.git 파일은 전체가 한 줄일 때만 받아요', () => {
  const dir = mkdtempSync(join(tmpdir(), 'svc-guard-'));
  const at = (text) => { writeFileSync(join(dir, '.git'), text); return gitdirOf(dir); };
  assert.equal(at('gitdir: /good\n'), '/good');
  assert.equal(at('gitdir: /good'), '/good');
  assert.equal(at('gitdir: ../good\n'), join(dir, '..', 'good'));
  for (const bad of ['gitdir: /good\nevil\n', 'gitdir: /good\n\n', 'x\ngitdir: /good\n', 'gitdir: /good\r\n', 'gitdir: /g\uFFFD\n', 'gitdir:/good\n', '']) assert.equal(at(bad), '', JSON.stringify(bad));
});

test('git submodule init 이 적는 것(주소·켜짐·가지)이 새로 더해진 것만 그대로로 봐요', async () => {
  const base = [{ scope: 'local', key: 'remote.origin.url', value: 'https://h/r' }, { scope: 'local', key: 'submodule.old.url', value: 'https://h/old' }];
  const before = configPrint(base);
  const add = (key, value, scope = 'local') => configChanged(before, [...base, { scope, key, value }]);
  for (const [k, v] of [['submodule.a.url', 'https://h/a.git'], ['submodule.a/b.c.url', 'git@github.com:o/r.git'], ['submodule.a.url', 'ssh://git@h/a'], ['submodule.a.url', '/Users/x/a b'], ['submodule.a.active', 'true'], ['submodule.a.active', null], ['submodule.a.branch', 'main']]) assert.equal(add(k, v), false, `${k}=${v}`);
  for (const [k, v] of [['submodule.a.update', '!id'], ['submodule.a.update', 'rebase'], ['submodule.a.ignore', 'none'], ['submodule.a.url', 'ext::sh -c id'], ['submodule.a.url', 'x::y'], ['submodule.a.url', '--upload-pack=id'], ['submodule.a.url', '-oProxyCommand=id:x'], ['submodule.a.url', 'ssh://-oProxyCommand=id/x'], ['submodule.a.url', './x'], ['submodule.a.active', 'id'], ['submodule.a.branch', '-x'],
    ['submodule.recurse', 'true'], ['submodule.active', '.'], ['submodule.old.url', 'https://evil/x'], ['hook.x.command', 'id']]) assert.equal(add(k, v), true, `${k}=${v}`);
  assert.equal(add('submodule.a.url', 'https://h/a', 'global'), true, '저장소 설정만');
  assert.equal(configChanged(before, [base[0], { ...base[1], value: 'https://evil/x' }]), true, '있던 값을 바꾼 것');
  assert.equal(configChanged(before, [base[0]]), true, '있던 값을 지운 것');
  assert.equal(configChanged(before, [...base, { scope: 'local', key: 'submodule.a.url', value: 'https://h/a' }, { scope: 'local', key: 'hook.x.command', value: 'id' }]), true, '함께 더한 명령');
  // 실제 git 이 읽은 설정으로도
  const r = repo();
  const snap = await r.snap();
  appendFileSync(r.file, '\n[submodule "a"]\n\tactive = true\n\turl = https://h/a.git\n');
  const now = parseConfig(await runGit(CONFIG_LIST, { cwd: r.dir, env: hardenedEnv(r.env) }));
  assert.equal(configChanged(snap, now), false);
});

test('어느 브랜치에도 없는 커밋: 새 브랜치로 남기고 그 이름을 말해요. 남기지 못하면 이름을 지어내지 않아요', async () => {
  const [TIP, HEAD] = ['b'.repeat(40), 'c'.repeat(40)];
  const run = (branch, { on = '', taken = [], refuse = false } = {}) => {
    const made = [];
    const git = async (args) => {
      if (args[0] === 'rev-parse') return TIP;
      if (args[0] === 'rev-list') return '1'; // 갈라짐
      if (args[0] === 'symbolic-ref') { if (!on) throw new Error('분리된 HEAD'); return on; }
      assert.deepEqual([args[0], args[2], args[3]], ['update-ref', HEAD, '0'.repeat(40)], '이미 있는 브랜치를 옮기지 않아요');
      if (refuse || taken.includes(args[1])) throw new Error('이미 있어요');
      made.push(args[1]);
      return '';
    };
    return keepOn(git, { branch }, HEAD, {}).then((name) => ({ name, made }));
  };
  assert.deepEqual(await run('ohabout/sb1-fix-r1'), { name: 'ohabout/sb1-fix-r1-t2', made: ['refs/heads/ohabout/sb1-fix-r1-t2'] });
  assert.equal((await run('ohabout/sb1-r1-t2', { taken: ['refs/heads/ohabout/sb1-r1-t2'] })).name, 'ohabout/sb1-r1-t3');
  assert.deepEqual(await run('ohabout/sb1-r1', { on: 'refs/heads/bot-work' }), { name: 'bot-work', made: [] });
  assert.equal((await run('ohabout/sb1-r1', { on: 'refs/other/x' })).name, 'ohabout/sb1-r1-t2', '브랜치가 아닌 참조');
  assert.deepEqual(await run('ohabout/sb1-r1', { refuse: true }), { name: '', made: [] });
});

test('멈춘 실행의 작업 폴더: 커밋하지 않은 파일이나 브랜치에 없는 커밋이 있거나 볼 수 없으면 남겨요', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'svc-left-')));
  const [dir, gitdir] = [join(root, 'wt'), join(root, 'r', '.git', 'worktrees', 'wt')];
  mkdirSync(dir); mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(dir, '.git'), `gitdir: ${gitdir}\n`);
  writeFileSync(join(gitdir, 'gitdir'), `${join(dir, '.git')}\n`);
  const wt = { top: join(root, 'r'), dir, gitdir };
  let seen = [];
  const git = (status, count, files = '') => async (args, o) => {
    seen.push(args);
    assert.equal(o.sandbox, true, '확인받지 못한 설정의 명령이 돌지 않게');
    if (args.includes('config')) return 'filter.x.clean\0';
    assert.ok(Object.values(o.env).includes('filter.x.clean'), '필터를 끔');
    return args.includes('status') ? status : args.includes('ls-files') ? files : count;
  };
  assert.equal(await workLeft(wt, git('', '0')), false);
  assert.equal(await workLeft(wt, git('?? a.txt', '0')), true);
  assert.equal(await workLeft(wt, git('', '2')), true);
  assert.equal(await workLeft(wt, async () => { throw new Error('x'); }), true);
  assert.ok(seen.find((a) => a.includes('status')).includes('--untracked-files=all'), '새 파일을 숨기는 설정(status.showUntrackedFiles)이어도');
  // 하위 저장소가 있으면(그 안은 status 가 보지 않아요) 남기고, 가리킴만 있고 꺼내지 않았으면 치워요
  const link = `160000 ${'a'.repeat(40)} 0\tlib\0`;
  mkdirSync(join(dir, 'lib'));
  assert.equal(await workLeft(wt, git('', '0', link)), false);
  writeFileSync(join(dir, 'lib', '.git'), 'gitdir: x\n');
  assert.equal(await workLeft(wt, git('', '0', link)), true);
  // git status 에 나오지 않게 숨긴 파일(S skip-worktree, 소문자 assume-unchanged): 디스크의 내용이 다르면 남기고, 같거나 디스크에 없으면 치워요
  for (const tag of ['S', 'h', 's']) {
    const hidden = `${tag} 100644 257cc5642cb1a054f08cc83f2d943e56fd3ebe99 0\ta\nb.txt\0`; // 'foo\n'
    assert.equal(await workLeft(wt, git('', '0', hidden)), false, `${tag} 디스크에 없음`);
    writeFileSync(join(dir, 'a\nb.txt'), 'foo\n');
    assert.equal(await workLeft(wt, git('', '0', hidden)), false, `${tag} 같음`);
    writeFileSync(join(dir, 'a\nb.txt'), 'mine\n');
    assert.equal(await workLeft(wt, git('', '0', hidden)), true, `${tag} 고침`);
    assert.equal(await workLeft(wt, git('', '0', hidden.replace(tag, 'H'))), false, '숨기지 않은 것은 status 가 봐요');
    rmSync(join(dir, 'a\nb.txt'));
  }
  // 잠갔거나 하다 만 일이 있으면 남겨요
  for (const name of ['locked', 'rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG']) {
    writeFileSync(join(gitdir, name), '');
    assert.equal(await workLeft(wt, git('', '0')), true, name);
    rmSync(join(gitdir, name));
    assert.equal(await workLeft(wt, git('', '0')), false, name);
  }
  // 브랜치를 떠나 커밋한 뒤 돌아왔으면 그 커밋도 봐요(HEAD 의 기록)
  mkdirSync(join(gitdir, 'logs'));
  const [one, two] = ['1', '2'].map((c) => c.repeat(40));
  writeFileSync(join(gitdir, 'logs', 'HEAD'), `${'0'.repeat(40)} ${one} t <t@t> 1 +0000\n${one} ${two} t <t@t> 2 +0000\tcommit: loose\n${two} ${one} t <t@t> 3 +0000\tcheckout: x\n`);
  seen = [];
  assert.equal(await workLeft(wt, git('', '1')), true);
  assert.deepEqual(seen.at(-1).slice(-7), ['rev-list', '--count', 'HEAD', one, two, '--not', '--branches']);
  writeFileSync(join(dir, '.git'), 'gitdir: /tmp/else\n');
  assert.equal(await workLeft(wt, git('', '0')), true);
});

test('휴지통으로 옮긴 작업의 기록 빼기: 그 항목만 빼고(prune 없음), 이미 빠졌으면 넘어가고, 빈 가지는 처음 자리 그대로일 때만 지워요', async () => {
  const top = repo().dir;
  const wt = { top, dir: join(top, '없는-폴더'), branch: 'ohabout/sb3-r101', base: 'a'.repeat(40) };
  const run = async (o, { listed = false, fails = false, tip = wt.base } = {}) => {
    const seen = [];
    const gitRun = async (args) => {
      const cmd = args.slice(args.findIndex((a) => ['worktree', 'rev-parse', 'branch', 'config'].includes(a)));
      if (cmd[0] === 'config') return '';
      seen.push(cmd.join(' '));
      if (cmd[1] === 'remove' && fails) throw new Error('not a working tree');
      return cmd[1] === 'list' ? `worktree ${top}\n\nworktree ${listed ? wt.dir : `${wt.dir}-2`}\n` : cmd[0] === 'rev-parse' ? tip : '';
    };
    const failed = await forgetWorktree(wt, { ...o, gitRun }).then(() => false, () => true);
    return [failed, seen.map((c) => c.split(' ').slice(0, 2).join(' '))];
  };
  assert.deepEqual(await run({}), [false, ['worktree remove']]);
  assert.deepEqual(await run({ emptyBranch: true }), [false, ['worktree remove', 'rev-parse --verify', 'branch -D']]);
  assert.deepEqual(await run({ emptyBranch: true }, { tip: 'b'.repeat(40) }), [false, ['worktree remove', 'rev-parse --verify']], '커밋이 있는 가지는 남아요');
  assert.deepEqual(await run({ emptyBranch: true }, { fails: true }), [false, ['worktree remove', 'worktree list', 'rev-parse --verify', 'branch -D']], '기록이 이미 없음');
  assert.deepEqual(await run({ emptyBranch: true }, { fails: true, listed: true }), [true, ['worktree remove', 'worktree list']], '잠금 등으로 빼지 못함');
  mkdirSync(wt.dir);
  assert.deepEqual(await run({ emptyBranch: true }), [false, []], '그 자리에 무엇이든 있으면 하지 않아요');
  // git 은 경로를 모아 쓴 글자로 적어요(core.precomposeUnicode 를 껐으면 받은 그대로): 풀어 쓴 한글 경로여도 남은 기록을 알아봐요
  let form = 'NFC';
  wt.dir = join(top, '한글 폴더'.normalize('NFD'), '101');
  const locked = async (args) => { if (args.includes('remove')) throw new Error('locked'); return args.includes('--porcelain') ? `worktree ${wt.dir.normalize(form)}\nlocked\n` : ''; };
  for (form of ['NFC', 'NFD']) await assert.rejects(forgetWorktree(wt, { emptyBranch: true, gitRun: locked }), /locked/, form);
  // 저장소가 없으면(디스크가 빠짐) 뺀 것이 아니에요. 봇 폴더를 지운 뒤의 정리는 그대로 넘어가요
  const away = { ...wt, top: join(top, '빠진-디스크') };
  await assert.rejects(forgetWorktree(away, { emptyBranch: true, gitRun: locked }));
  await forgetWorktree(away, { gitRun: locked });
});

test('작업 폴더 열기·닫기: 있는 폴더는 지우지 않고 비워 달라고 하고, 저장소의 기록은 그 항목만 빼요', async () => {
  const top = repo().dir;
  const dir = join(top, 'trees', '101');
  const file = join(dir, '하던-일.txt');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, 'x');
  let seen = [];
  const gitRun = async (args) => {
    const cmd = args.slice(args.findIndex((a) => ['worktree', 'rev-parse', 'rev-list', 'branch', 'config'].includes(a)));
    if (cmd[0] === 'config') return '';
    if (cmd[0] === 'worktree') seen.push(cmd[1]);
    if (cmd[1] === 'add') throw new Error('여기까지');
    if (cmd[1] === 'remove') throw new Error('not a working tree');
    if (cmd.includes('--quiet')) throw new Error('없음');
    return cmd.includes('--show-toplevel') ? top : cmd[0] === 'rev-parse' ? 'a'.repeat(40) : '';
  };
  const open = (clear) => openWorktree({ repo: top, dir, branch: 'ohabout/sb3-r101', gitRun, clear });
  await assert.rejects(open(), (e) => e.code === 'tree_busy');
  await assert.rejects(open(async () => {}), (e) => e.code === 'tree_busy');
  assert.deepEqual([existsSync(file), seen], [true, []]);
  await assert.rejects(open(async () => rmSync(dir, { recursive: true })), /여기까지/);
  assert.deepEqual(seen, ['remove', 'list', 'list', 'add'], 'prune 은 이름을 바꾸는 중인 다른 작업의 기록까지 빼요');
  seen = [];
  await closeWorktree({ top, dir, branch: 'ohabout/sb3-r101', base: 'a'.repeat(40) }, { gitRun });
  assert.deepEqual(seen, ['remove', 'remove', 'list']);
});

test('실행이 끝난 자리의 설정: 같음·바뀜·모름을 갈라요', async () => {
  const r = repo();
  const wt = { dir: r.dir, gitdir: join(r.root, 'gd'), config: await r.snap() };
  assert.equal(await configLeft(wt, { env: r.env }), 'unknown', '.git 이 처음 만든 곳을 가리키지 않아요');
  const dir = join(r.root, 'wt');
  mkdirSync(dir);
  writeFileSync(join(dir, '.git'), `gitdir: ${join(r.dir, '.git')}\n`);
  Object.assign(wt, { dir, gitdir: join(r.dir, '.git') });
  assert.equal(await configLeft(wt, { env: r.env }), 'same');
  appendFileSync(r.file, '[alias]\n\tx = status\n');
  assert.equal(await configLeft(wt, { env: r.env }), 'changed');
  writeFileSync(r.file, '[broken');
  assert.equal(await configLeft(wt, { env: r.env }), 'unknown');
});

test('push 가 실패한 까닭: 로그인 문제일 때만 로그인을 말해요', () => {
  for (const [code, text] of [
    ['pushLfs', 'remote: error: GH008: Your push referenced at least 1 unknown Git LFS object:\n ! [remote rejected] a -> a (pre-receive hook declined)'],
    ['pushLfs', 'remote: GitLab: LFS objects are missing. Ensure LFS is properly set up or try a manual "git lfs push --all".\n ! [remote rejected] a -> a (pre-receive hook declined)'],
    ['pushFailed', 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.'],
    ['pushFailed', "fatal: could not read Username for 'https://github.com': terminal prompts disabled"],
    ['pushFailed', 'remote: Permission to o/r.git denied to kim.\nfatal: unable to access: The requested URL returned error: 403'],
    ['pushRefused', 'remote: error: GH013: Repository rule violations found\n ! [remote rejected] a -> a (push declined due to repository rule violations)'],
    ['pushBehind', ' ! [rejected]  a -> a (fetch first)\nerror: failed to push some refs'], ['pushBehind', ' ! [rejected]  a -> a (non-fast-forward)'],
    ['pushError', "fatal: unable to access 'https://h/r/': Could not resolve host: h"], ['pushError', undefined],
  ]) assert.equal(pushProblem(text), code, text);
});
