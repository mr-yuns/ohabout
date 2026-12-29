// Git LFS 저장소의 작업 공간: 열기·채우기, 그리고 앱이 "바뀐 파일"을 보는 네 곳(닫기 전 확인·세션 정보·변경 사항 창·폴더 견줌). 저장소에 커밋이 필요한 시험이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { folderChanges, snapshotFolder } from '../electron/folderChanges.mjs';
import { gitInfo } from '../electron/gitInfo.mjs';
import { reviewDiff, reviewList } from '../electron/gitReview.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { BASE, LFS_LOG, SYSTEM_LFS, bytes, g, lfsRepo, lfsSetup, objectAt, pointer, write } from './fixtures/lfsRepo.mjs';

const T = { timeout: 120_000 };
let made = 0;
const spaces = () => { const root = join(BASE, `app data ${made += 1}`, 'workspaces'); return new Workspaces({ root: () => root, server: () => 's', userId: () => 1 }); };
const open = (ws, room, folder) => ws.open(room, { folder, platform: 'kiro', title: 'x' });
const has = (dir, name, body) => readFileSync(join(dir, name)).equals(Buffer.from(body));
/** 네 곳이 보는 바뀐 파일 이름들 */
async function seen(ws, room, rec) {
  const check = await ws.closeCheck(room);
  assert.equal(check.unknown, undefined);
  const names = (list) => list.map((f) => f.path).sort();
  return { close: [...check.files].sort(), info: names((await gitInfo(rec.dir)).files), review: names((await reviewList({ path: rec.dir, rec }, { scope: 'uncommitted' })).files), scan: [...(await snapshotFolder(rec.dir, { gitArgs: ['--git-dir', rec.gitdir, '--work-tree', rec.dir] })).files.keys()].sort() };
}
const all = (list) => ({ close: list, info: list, review: list, scan: list });

test('git lfs install 의 모습과 git-lfs 가 있고 없음에 상관없이 열리고, 받아 둔 파일은 진짜 내용(lfs 설정이 없으면 포인터), 바로 뒤에 바뀐 파일이 없음', T, async () => {
  const big = { 'a.bin': bytes(300_000), '한글 폴더/그림 파일.bin': bytes(5000), 'gone.bin': bytes(6000), 'bad.bin': bytes(7000) };
  const repo = lfsRepo({ big, plain: { 'sub/.gitattributes': '*.dat filter=lfs -text\n' }, commit: true });
  rmSync(objectAt(join(repo, '.git', 'lfs'), big['gone.bin']));
  writeFileSync(objectAt(join(repo, '.git', 'lfs'), big['bad.bin']), bytes(7000));
  const ws = spaces();
  let room = 0;
  for (const setup of [{ config: 'required', program: true }, { config: 'required' }, { config: 'optional', program: true }, { config: 'optional' }, ...(SYSTEM_LFS ? [] : [{}])]) {
    lfsSetup(setup);
    writeFileSync(LFS_LOG, '');
    const what = JSON.stringify(setup);
    const rec = await open(ws, room += 1, repo);
    assert.equal(rec.mode, 'worktree', what);
    for (const [name, body] of Object.entries(big)) assert.ok(has(rec.dir, name, !setup.config || ['gone.bin', 'bad.bin'].includes(name) ? pointer(body) : body), `${what} ${name}`);
    assert.deepEqual(await seen(ws, room, rec), all([]), what);
    assert.equal(readFileSync(LFS_LOG, 'utf8'), '', '앱은 git-lfs 를 부르지 않음');
    // 에이전트의 git 도 그대로로 봄: git-lfs 가 없어도 실패하지 않고, 있어도 부를 일이 없음
    assert.equal(g(rec.dir, 'status', '--porcelain'), '', what);
    g(rec.dir, 'add', '-A');
    assert.equal(g(rec.dir, 'status', '--porcelain'), '', `${what} git add -A`);
    assert.equal(readFileSync(LFS_LOG, 'utf8'), '', what);
    assert.equal((await ws.close(room, { confirm: async (c) => c.dirty === 0 && c.ahead === 0 })).closed, true, what);
  }
});

test('고친 LFS 파일은 네 곳 모두 바뀐 것으로, 숫자와 본문 없이 바이너리로. 고친 때만 바뀐 것은 나오지 않음', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(4000), 'b.bin': bytes(4000), 'c.bin': bytes(4000), 'text.bin': 'one\ntwo\n' }, commit: true });
  const ws = spaces();
  const rec = await open(ws, 1, repo);
  const gitArgs = ['--git-dir', rec.gitdir, '--work-tree', rec.dir];
  const before = await snapshotFolder(rec.dir, { gitArgs });
  writeFileSync(join(rec.dir, 'a.bin'), bytes(4000));
  writeFileSync(join(rec.dir, 'text.bin'), 'one\n2\n');
  utimesSync(join(rec.dir, 'b.bin'), 1e9, 1e9);
  chmodSync(join(rec.dir, 'c.bin'), 0o755);
  writeFileSync(join(rec.dir, 'README.md'), 'hi\nho\n');
  assert.deepEqual(await seen(ws, 1, rec), all(['README.md', 'a.bin', 'c.bin', 'text.bin']));
  const item = { path: rec.dir, rec };
  for (const res of [await gitInfo(rec.dir), await reviewList(item, { scope: 'uncommitted' })]) {
    assert.deepEqual([res.added, res.removed], [1, 0]);
    assert.deepEqual(res.files.filter((f) => f.binary).map((f) => f.path).sort(), ['a.bin', 'c.bin', 'text.bin']);
  }
  const d = await reviewDiff(item, { scope: 'uncommitted', path: 'text.bin' });
  assert.deepEqual([d.binary, d.status, d.parts], [true, 'modified', []]);
  const parts = await folderChanges(before);
  assert.deepEqual(parts.map((p) => [p.file, p.added, p.removed, p.diff === '']), [['README.md', 1, 0, false], ['a.bin', 0, 0, true], ['c.bin', 0, 0, true], ['text.bin', 0, 0, true]]);
  const c = await ws.close(1, { confirm: async (x) => { assert.equal(x.dirty, 4); return false; } });
  assert.equal(c.closed, false);
});

test('LFS 파일이 다른 브랜치로 옮기고 돌아올 수 있고, 그때마다 바뀐 것이 없음', T, async () => {
  const one = bytes(4000), two = bytes(5000), kept = bytes(3000);
  const repo = lfsRepo({ big: { 'a.bin': one, 'kept.bin': kept }, commit: true });
  lfsSetup(); // 포인터를 그대로 커밋하려고
  g(repo, 'checkout', '-q', '-b', 'other');
  write(repo, 'a.bin', pointer(two));
  const object = objectAt(join(repo, '.git', 'lfs'), two);
  write(dirname(object), basename(object), two);
  g(repo, 'commit', '-qam', 'two');
  g(repo, 'checkout', '-q', 'main');
  lfsSetup({ config: 'required', program: true });
  const ws = spaces();
  const rec = await open(ws, 1, repo);
  for (const [branch, body] of [['other', two], [rec.branch, one]]) {
    g(rec.dir, 'checkout', '-q', branch);
    assert.ok(has(rec.dir, 'a.bin', body) && has(rec.dir, 'kept.bin', kept), branch);
    assert.equal(g(rec.dir, 'status', '--porcelain'), '', branch);
    assert.deepEqual(await seen(ws, 1, rec), all([]), branch);
  }
});

test('담은 LFS 파일: 포인터로 담았으면 담은 변경만, 그 뒤 또 고치면 담지 않은 변경도. 기준 브랜치와 비교에서도 바이너리', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(4000), 'b.bin': bytes(4000) }, commit: true });
  const ws = spaces();
  const rec = await open(ws, 1, repo);
  writeFileSync(join(rec.dir, 'a.bin'), bytes(5000));
  writeFileSync(join(rec.dir, 'new.bin'), bytes(5000));
  g(rec.dir, 'add', 'a.bin', 'new.bin');
  utimesSync(join(rec.dir, 'a.bin'), 1e9, 1e9);
  utimesSync(join(rec.dir, 'new.bin'), 1e9, 1e9);
  const list = async (scope) => (await reviewList({ path: rec.dir, rec }, { scope })).files.map((f) => [f.path, f.status, f.staged, f.unstaged, f.binary, f.added + f.removed]);
  const staged = [['a.bin', 'modified', true, false, true, 0], ['new.bin', 'added', true, false, true, 0]];
  assert.deepEqual(await list('uncommitted'), staged);
  assert.deepEqual(await list('staged'), staged);
  assert.deepEqual((await ws.closeCheck(1)).files.sort(), ['a.bin', 'new.bin'], '담은 변경은 닫기 전에 알려요');
  writeFileSync(join(rec.dir, 'a.bin'), bytes(5000));
  assert.deepEqual((await list('uncommitted'))[0], ['a.bin', 'modified', true, true, true, 0]);
  g(rec.dir, 'add', 'a.bin');
  g(rec.dir, 'commit', '-qm', 'change');
  const branch = (await reviewList({ path: rec.dir, rec }, { scope: 'branch', base: 'main' })).files.map((f) => [f.path, f.status, f.binary]);
  assert.deepEqual(branch, [['a.bin', 'modified', true], ['new.bin', 'added', true]]);
  assert.deepEqual(await seen(ws, 1, rec), all([]), '커밋한 뒤에는 바뀐 것이 없음');
});

test('숨긴(skip-worktree) LFS 파일: 내용이 그대로면 세지 않고, 고쳤으면 닫기 전에 알려요', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(4000), 'b.bin': bytes(4000) }, commit: true });
  const ws = spaces();
  const rec = await open(ws, 1, repo);
  g(rec.dir, 'update-index', '--skip-worktree', 'a.bin', 'b.bin');
  assert.equal((await ws.closeCheck(1)).dirty, 0);
  writeFileSync(join(rec.dir, 'b.bin'), bytes(4000));
  assert.deepEqual((await ws.closeCheck(1)).files, ['b.bin']);
});

test('속성만 lfs 로 바꿔도 보통 파일의 변경은 숨지 않음', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(4000) }, plain: { 'code.js': '1\n' }, commit: true });
  const ws = spaces();
  const rec = await open(ws, 1, repo);
  writeFileSync(join(rec.dir, '.gitattributes'), '* filter=lfs\n');
  writeFileSync(join(rec.dir, 'code.js'), '1\nevil\n');
  assert.deepEqual(await seen(ws, 1, rec), all(['.gitattributes', 'code.js']));
  const item = { path: rec.dir, rec };
  assert.equal((await reviewList(item, { scope: 'uncommitted' })).files.find((f) => f.path === 'code.js').added, 1);
  assert.ok((await reviewDiff(item, { scope: 'uncommitted', path: 'code.js' })).parts[0].hunks[0].lines.includes('+evil'));
});

test('worktree 를 골라 열어도, 닫고 다시 열어도 채워짐', T, async () => {
  const body = bytes(4000);
  const repo = lfsRepo({ big: { 'sub/a.bin': body }, commit: true });
  const ws = spaces();
  const other = join(BASE, 'other tree');
  g(repo, 'worktree', 'add', '-q', '-b', 'side', other);
  for (const folder of [other, join(realpathSync(other), 'sub'), repo]) {
    const rec = await open(ws, 1, folder);
    assert.equal(rec.common, join(repo, '.git'));
    assert.ok(has(rec.dir, 'sub/a.bin', body));
    assert.equal((await ws.closeCheck(1)).dirty, 0);
    await ws.close(1, { confirm: async () => true });
  }
});

test('앞선 작업 공간의 에이전트가 원래 저장소의 설정·속성에 명령을 넣어도, 다시 열고 보고 닫는 동안 실행되지 않음', T, async () => {
  const body = bytes(4000);
  const pwn = join(BASE, 'PWNED');
  const sh = `sh -c 'touch ${pwn}; cat'`;
  const repo = lfsRepo({ big: { 'a.bin': body }, plain: { '.lfsconfig': `[lfs "extension.f"]\n\tsmudge = "${sh}"\n` }, commit: true });
  appendFileSync(join(repo, '.git', 'config'), `\n[filter "lfs"]\n\tclean = "${sh}"\n\tsmudge = "${sh}"\n\trequired = true\n[filter "late"]\n\tprocess = "${sh}"\n\trequired = true\n[lfs "extension.e"]\n\tclean = "${sh}"\n\tsmudge = "${sh}"\n\tpriority = 0\n[lfs "customtransfer.t"]\n\tpath = ${pwn}\n[lfs]\n\tstandalonetransferagent = t\n`);
  write(join(repo, '.git'), 'info/attributes', '*.md filter=late\n');
  const ws = spaces();
  const rec = await open(ws, 1, repo);
  assert.ok(has(rec.dir, 'a.bin', body));
  writeFileSync(join(rec.dir, 'README.md'), 'ho\n');
  utimesSync(join(rec.dir, 'a.bin'), 1e9, 1e9);
  assert.deepEqual(await seen(ws, 1, rec), all(['README.md']));
  assert.equal((await ws.close(1, { confirm: async () => true })).closed, true);
  assert.equal(existsSync(pwn), false);
  try { g(repo, 'worktree', 'add', '-q', '-b', 'control', join(BASE, 'control')); } catch { /* 필터 답이 규격과 달라 실패로 끝나요 */ }
  assert.equal(existsSync(pwn), true, '대조: 보호 없는 git 은 실행함');
});

test('git-crypt 처럼 다른 필수 필터를 쓰는 저장소도 열림: 풀리지 않은 채 그대로 꺼내고, 손대지 않으면 git add -A 에도 담기지 않음(필터를 부르면 실패할 설정)', T, async () => {
  const repo = lfsRepo({ plain: { '.gitattributes': 'secret.txt filter=crypt\n', 'secret.txt': 'LOCKED\n' }, commit: true });
  lfsSetup({ extra: '[filter "crypt"]\n\tclean = no-such-program\n\tsmudge = no-such-program\n\trequired = true\n' });
  const ws = spaces();
  const rec = await open(ws, 1, repo);
  assert.ok(has(rec.dir, 'secret.txt', 'LOCKED\n'));
  assert.deepEqual(await seen(ws, 1, rec), all([]));
  g(rec.dir, 'add', '-A');
  assert.equal(g(rec.dir, 'status', '--porcelain'), '');
});
