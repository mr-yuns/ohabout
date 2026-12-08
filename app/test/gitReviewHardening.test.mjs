// 변경 사항 창 git 의 보안 검토 고침(PR 3 검토): 설정으로 정한 훅, .git 연결 바꿔치기, 하위 저장소, 묶음 패치의 파일 정보,
// 휴지통·새 파일 읽기, 아주 많은 새 파일, 읽을 수 없는 이름, 확인 창 이름. 문제를 먼저 재현하는 실제 git 임시 저장소로 확인해요(끝나면 지움).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewAct, reviewDiff, reviewList } from '../electron/gitReview.mjs';
import { guardEnv, guardNames, hookNames } from '../electron/workspaceGit.mjs';
import { Workspaces } from '../electron/workspace.mjs';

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
