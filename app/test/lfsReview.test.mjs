// 변경 사항 창에서 LFS 파일과 다른 필터(git-crypt 등)의 파일을 담고 빼고 되돌리기. 저장소에 커밋이 필요한 시험이에요(커밋 없는 것은 lfsFiles.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { reviewAct, reviewDiff, reviewList, runGit } from '../electron/gitReview.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { BASE, SYSTEM_LFS, bytes, g, lfsRepo, lfsSetup, objectAt, pointer, write } from './fixtures/lfsRepo.mjs';

const T = { timeout: 120_000 };
let made = 0;
const openSpace = (repo) => {
  const root = join(BASE, `review data ${made += 1}`, 'workspaces');
  return new Workspaces({ root: () => root, server: () => 's', userId: () => 1 }).open(1, { folder: repo, platform: 'kiro', title: 'x' });
};
const has = (dir, name, body) => readFileSync(join(dir, name)).equals(Buffer.from(body));
const status = (dir) => g(dir, 'status', '--porcelain').split('\n').filter(Boolean).sort();
const objectOf = (repo, body) => objectAt(join(repo, '.git', 'lfs'), body);
const inert = (e) => e.code === 'review_inert';
/** 창에서 누르기. asked 에 확인 창을 띄운 것이, trashed 에 휴지통으로 옮긴 것이 쌓여요 */
function pane(item, run = runGit) {
  const asked = [], trashed = [], counts = [];
  const act = (action, path, more = {}) => reviewAct(item, { scope: 'uncommitted', action, ...(path ? { path } : {}), ...more }, { run, confirm: async (x) => { asked.push(x.kind); counts.push(x.n); return true; }, trash: async (p) => { trashed.push(p); rmSync(p); } });
  const list = async () => (await reviewList(item, { scope: 'uncommitted' })).files.map((f) => [f.path, f.status, f.staged, f.unstaged]);
  return { act, list, asked, trashed, counts };
}
const CRYPT = '[filter "crypt"]\n\tclean = no-such-program\n\tsmudge = no-such-program\n\trequired = true\n';
const secretRepo = () => {
  const repo = lfsRepo({ plain: { '.gitattributes': 'secret* filter=crypt\n', 'secret.txt': 'LOCKED\n', 'code.js': '1\n' }, commit: true });
  lfsSetup({ extra: CRYPT });
  return repo;
};

test('작업 공간의 LFS 파일: 담고 빼고 다시 담고 되돌리는 동안 git 에는 포인터만, 디스크에는 진짜 내용만', T, async () => {
  const big = { 'a.bin': bytes(4000), 'sub/run.bin': bytes(900) };
  const repo = lfsRepo({ big, commit: true });
  const rec = await openSpace(repo);
  const { act, list, asked, trashed } = pane({ path: rec.dir, rec });
  const next = bytes(6000), fresh = bytes(500);
  write(rec.dir, 'a.bin', next);
  write(rec.dir, 'new.bin', fresh);
  chmodSync(join(rec.dir, 'sub/run.bin'), 0o755);
  for (const again of [1, 2]) {
    await act('stage', 'a.bin');
    assert.equal(g(rec.dir, 'cat-file', 'blob', ':a.bin'), pointer(next));
    assert.ok(readFileSync(objectOf(repo, next)).equals(next));
    assert.deepEqual((await list()).find((f) => f[0] === 'a.bin'), ['a.bin', 'modified', true, false], `${again}`);
    await act('unstage', 'a.bin');
    assert.equal(g(rec.dir, 'cat-file', 'blob', ':a.bin'), pointer(big['a.bin']));
    assert.deepEqual((await list()).find((f) => f[0] === 'a.bin'), ['a.bin', 'modified', false, true], `${again}`);
    assert.ok(has(rec.dir, 'a.bin', next));
  }
  await act('stageAll');
  assert.deepEqual(status(rec.dir), ['A  new.bin', 'M  a.bin', 'M  sub/run.bin']);
  await act('stageAll');
  assert.deepEqual(status(rec.dir), ['A  new.bin', 'M  a.bin', 'M  sub/run.bin'], '이미 담은 것을 원본째 담지 않음');
  await act('unstageAll');
  assert.deepEqual(status(rec.dir), [' M a.bin', ' M sub/run.bin', '?? new.bin']);
  await act('stage', 'a.bin');
  await act('revert', 'a.bin');
  assert.ok(has(rec.dir, 'a.bin', big['a.bin']));
  await act('revertAll');
  assert.equal(lstatSync(join(rec.dir, 'sub/run.bin')).mode & 0o111, 0);
  assert.deepEqual([status(rec.dir), await list(), asked], [[], [], ['file', 'all']]);
  assert.deepEqual(trashed.map((p) => p.endsWith('/new.bin')), [true]);
  assert.deepEqual(readdirSync(dirname(rec.dir)).filter((n) => n.startsWith('.ohabout-lfs')), []);
});

test('사용자의 저장소에서도 지운 것·이름을 바꾼 LFS 파일을 담고 되돌림', T, async () => {
  const big = { 'a.bin': bytes(4000), 'b.bin': bytes(4000) };
  const repo = lfsRepo({ big, commit: true });
  for (const [name, body] of Object.entries(big)) write(repo, name, body);
  const { act, list, trashed } = pane(repo);
  assert.deepEqual(await list(), []);
  rmSync(join(repo, 'a.bin'));
  await act('stage', 'a.bin');
  assert.deepEqual((await list()).map((f) => f.slice(0, 3)), [['a.bin', 'deleted', true]]);
  await act('stageAll'); // 이미 담은 삭제가 있어도 실패하지 않음
  await act('revert', 'a.bin');
  assert.ok(has(repo, 'a.bin', big['a.bin']));
  g(repo, 'mv', 'b.bin', 'c.bin');
  assert.deepEqual((await list()).map((f) => f.slice(0, 2)), [['c.bin', 'renamed']]);
  await act('stage', 'c.bin');
  assert.equal(g(repo, 'cat-file', 'blob', ':c.bin'), pointer(big['b.bin']));
  await act('revert', 'c.bin');
  assert.ok(has(repo, 'b.bin', big['b.bin']) && !existsSync(join(repo, 'c.bin')));
  assert.equal(trashed.length, 1);
  assert.deepEqual([status(repo), await list()], [[], []]);
  // 앱 밖에서 이름을 바꾼 것도 담으면 한 줄. 빼면 이름을 바꾼 그대로 담지 않은 것이 됨
  renameSync(join(repo, 'b.bin'), join(repo, 'c.bin'));
  await act('stageAll');
  assert.deepEqual([await list(), status(repo)], [[['c.bin', 'renamed', true, false]], ['R  b.bin -> c.bin']]);
  await act('unstage', 'c.bin');
  assert.deepEqual(status(repo), [' D b.bin', '?? c.bin']);
  await act('stageAll');
  // 바꾼 뒤 내용까지 고치면 지운 것과 새 파일: 담기와 되돌리기가 저마다 맞음
  const next = bytes(4000);
  write(repo, 'c.bin', next);
  assert.deepEqual(await list(), [['b.bin', 'deleted', true, false], ['c.bin', 'added', true, true]]);
  await act('unstageAll');
  assert.deepEqual(status(repo), [' D b.bin', '?? c.bin']);
  await act('stageAll');
  assert.deepEqual(await list(), [['b.bin', 'deleted', true, false], ['c.bin', 'added', true, false]]);
  assert.equal(g(repo, 'cat-file', 'blob', ':c.bin'), pointer(next));
  await act('revert', 'c.bin');
  await act('revert', 'b.bin');
  assert.ok(has(repo, 'b.bin', big['b.bin']) && !existsSync(join(repo, 'c.bin')));
  assert.equal(trashed.length, 2);
  assert.deepEqual([status(repo), await list()], [[], []]);
  // 추적만 끊은 파일은 한 줄: 되돌리면 지금 내용은 휴지통으로, 받아 둔 원본이 돌아옴
  g(repo, 'rm', '--cached', '-q', 'a.bin');
  write(repo, 'a.bin', next);
  assert.deepEqual(await list(), [['a.bin', 'modified', true, true]]);
  assert.deepEqual(await reviewDiff(repo, { scope: 'uncommitted', path: 'a.bin' }), { path: 'a.bin', status: 'modified', binary: true, parts: [] });
  await act('revert', 'a.bin');
  assert.ok(has(repo, 'a.bin', big['a.bin']));
  assert.deepEqual([trashed.length, status(repo), await list()], [3, [], []]);
  // 추적만 끊은 파일을 다시 모두 담으면 원래대로
  g(repo, 'rm', '--cached', '-q', 'a.bin');
  await act('stageAll');
  assert.equal(g(repo, 'cat-file', 'blob', ':a.bin'), pointer(big['a.bin']));
  assert.deepEqual([status(repo), await list()], [[], []]);
});

test('받아 둔 원본이 없으면 바꾸지 않고 알림. 모두 되돌리기는 그 파일만 빼고 되돌린 뒤 알림', T, async () => {
  const big = { 'a.bin': bytes(4000) };
  const repo = lfsRepo({ big, commit: true });
  const rec = await openSpace(repo);
  const { act, asked, trashed, counts } = pane({ path: rec.dir, rec });
  const next = bytes(4000);
  write(rec.dir, 'a.bin', next);
  write(rec.dir, 'README.md', 'ho\n');
  rmSync(objectOf(repo, big['a.bin']));
  const none = (e) => e.code === 'review_no_original' && e.local === true && e.message.includes('a.bin');
  await assert.rejects(act('revert', 'a.bin'), none);
  assert.deepEqual(asked, []);
  const some = { ok: true, notice: '파일 1개를 되돌렸어요. a.bin은 받아 둔 원본이 없어 남겼어요.' };
  assert.deepEqual(await act('revertAll'), some);
  assert.ok(has(rec.dir, 'a.bin', next) && has(rec.dir, 'README.md', 'hi\n'), '앱이 원본으로 채웠던 파일은 포인터로 되돌리지 않음');
  await assert.rejects(act('revertAll'), none, '되돌릴 것이 그 파일뿐이면 묻지 않음');
  assert.deepEqual(asked, ['all']);
  write(rec.dir, 'README.md', 'ho\n');
  // 묻는 사이 원본이 없어져도 그 파일만 남김
  writeFileSync(objectOf(repo, big['a.bin']), big['a.bin']);
  assert.deepEqual(await reviewAct({ path: rec.dir, rec }, { scope: 'uncommitted', action: 'revertAll' }, { confirm: async (x) => { assert.equal(x.n, 2); rmSync(objectOf(repo, big['a.bin'])); return true; }, trash: async () => {} }), some);
  assert.ok(has(rec.dir, 'a.bin', next) && has(rec.dir, 'README.md', 'hi\n'));
  write(rec.dir, 'README.md', 'ho\n');
  // 크기는 같은데 내용이 깨진 원본도 없는 것과 같음: 물을 때의 수에도 넣지 않음
  writeFileSync(objectOf(repo, big['a.bin']), bytes(4000));
  await assert.rejects(act('revert', 'a.bin'), none);
  assert.deepEqual(await act('revertAll'), some);
  assert.ok(has(rec.dir, 'a.bin', next) && has(rec.dir, 'README.md', 'hi\n'));
  assert.deepEqual(counts, [1, 1]);
  // 그 자리에 폴더가 생겼으면 폴더 안의 새 파일만 휴지통으로
  rmSync(join(rec.dir, 'a.bin'));
  write(rec.dir, 'a.bin/new.txt', 'n');
  write(rec.dir, 'README.md', 'ho\n');
  trashed.length = 0;
  assert.equal((await act('revertAll')).notice, some.notice.replace('1개', '2개'));
  assert.deepEqual([trashed, existsSync(join(rec.dir, 'a.bin/new.txt')), has(rec.dir, 'README.md', 'hi\n')], [[join(rec.dir, 'a.bin/new.txt')], false, true]);
});

test('에이전트가 .gitattributes 에서 필터를 지워도 원본이나 평문을 담지 않음', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(4000) }, plain: { '.gitattributes': '*.bin filter=lfs -text\nsecret* filter=crypt\n', 'secret.txt': 'LOCKED\n' }, commit: true });
  lfsSetup({ config: 'required', extra: CRYPT });
  const rec = await openSpace(repo);
  const { act } = pane({ path: rec.dir, rec });
  const index = g(rec.dir, 'ls-files', '-s', 'a.bin', 'secret.txt');
  write(rec.dir, '.gitattributes', '\n');
  write(rec.dir, 'a.bin', bytes(5000));
  write(rec.dir, 'secret.txt', 'PLAIN\n');
  await assert.rejects(act('stage', 'a.bin'), inert);
  await assert.rejects(act('stage', 'secret.txt'), inert);
  await act('stageAll');
  assert.equal(g(rec.dir, 'ls-files', '-s', 'a.bin', 'secret.txt'), index);
  assert.equal(g(rec.dir, 'cat-file', 'blob', ':.gitattributes'), '\n');
});

test('다른 필터의 파일(git-crypt 등): 담기와 묶음은 막음. 되돌리기는 풀리지 않은 채 꺼낸 앱의 작업 공간에서만', T, async () => {
  const repo = secretRepo();
  const rec = await openSpace(repo);
  for (const [dir, item, own] of [[repo, repo, false], [rec.dir, { path: rec.dir, rec }, true]]) {
    const { act, list, asked } = pane(item);
    const index = g(dir, 'ls-files', '-s', 'secret.txt');
    write(dir, 'secret.txt', 'PLAIN\n');
    write(dir, 'code.js', '2\n');
    const d = await reviewDiff(item, { scope: 'uncommitted', path: 'secret.txt' });
    const hunk = { hunk: 0, hash: d.parts[0].hunks[0].hash };
    assert.equal(d.whole, true);
    for (const go of [['stage', 'secret.txt'], ['stageHunk', 'secret.txt', hunk], ['revertHunk', 'secret.txt', hunk]]) await assert.rejects(act(...go), inert, go[0]);
    await act('stageAll');
    assert.equal(g(dir, 'ls-files', '-s', 'secret.txt'), index);
    assert.equal(g(dir, 'cat-file', 'blob', ':code.js'), '2\n');
    if (own) {
      await act('revert', 'secret.txt');
      assert.ok(has(dir, 'secret.txt', 'LOCKED\n'));
      assert.deepEqual(await list(), [['code.js', 'modified', true, false]]);
      g(dir, 'add', '-A'); // 필터를 부르면 실패할 설정이에요
      assert.equal(g(dir, 'ls-files', '-s', 'secret.txt'), index);
    } else {
      await assert.rejects(act('revert', 'secret.txt'), inert);
      assert.deepEqual(asked, []);
      await act('revertAll');
      assert.ok(has(dir, 'secret.txt', 'PLAIN\n') && has(dir, 'code.js', '1\n'), '풀린 파일을 잠긴 내용으로 바꾸지 않음');
      await assert.rejects(act('revertAll'), inert);
    }
  }
});

const put = (repo, name, body) => { const f = objectOf(repo, body); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, body); write(repo, name, pointer(body)); };
const locked = (dir) => existsSync(join(g(dir, 'rev-parse', '--absolute-git-dir').trim(), 'index.lock'));

test('담거나 되돌리는 사이 에이전트가 고친 내용은 늘 바뀐 것으로 보임. 인덱스 잠금은 파일과 같은 초를 기다리지 않음', T, async (c) => {
  const was = process.env.TMPDIR;
  const mine = process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'ohabout-test-tmp-')); // 함께 도는 다른 시험의 스크립트를 보지 않게
  c.after(() => { if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was; rmSync(mine, { recursive: true, force: true }); });
  let wrote = 0;
  for (const action of ['stage', 'revert']) for (let i = 0; i < 6; i += 1) {
    const repo = lfsRepo({ big: { 'a.bin': bytes(4000), 'b.bin': bytes(4000) }, commit: true });
    for (const n of ['a.bin', 'b.bin']) write(repo, n, bytes(4200));
    const file = join(repo, 'a.bin'), agent = bytes(4200);
    const since = Math.floor(statSync(file).mtimeMs / 1000);
    let done = false, hit = false;
    // 인덱스의 기록을 맞추는 스크립트가 써지면(git 이 떠 있고 인덱스가 잠긴 때) 바로 고침
    const watch = (async () => {
      while (!done && !hit) {
        const dir = readdirSync(tmpdir()).find((n) => n.startsWith('ohabout-pointer-'));
        try { hit = !!dir && statSync(join(tmpdir(), dir, 'clean')).size > 40; } catch { /* 아직 없음 */ }
        if (hit) { if (action === 'stage') assert.ok(Math.floor(Date.now() / 1000) > since); writeFileSync(file, agent); } else await new Promise((next) => { setImmediate(next); });
      }
    })();
    const { act, list } = pane(repo);
    await act(`${action}All`).catch(() => {});
    done = true;
    await watch;
    if (!hit) continue;
    wrote += 1;
    assert.ok(readFileSync(file).equals(agent));
    assert.ok(status(repo).some((l) => l[1] === 'M' && l.endsWith('a.bin')), `${action} ${i}: git`);
    assert.ok((await list()).some((f) => f[0] === 'a.bin' && f[3]), `${action} ${i}: 목록`);
    assert.equal(status(repo).some((l) => l[1] === 'M' && l.endsWith('b.bin')), false);
    assert.equal(locked(repo), false);
  }
  assert.ok(wrote > 0);
});

test('되돌리기가 도중에 실패해도 나머지 LFS 파일은 모두 진짜 내용으로', T, async () => {
  const big = { 'a.bin': bytes(4000), 'b.bin': bytes(4000), 'z.bin': bytes(4000) };
  const edit = (dir) => { for (const n of Object.keys(big)) write(dir, n, bytes(4200)); };
  // Finder 에서 잠근 보통 파일
  const repo = lfsRepo({ big, plain: { 'lock/r.txt': 'one\n' }, commit: true });
  edit(repo);
  write(repo, 'lock/r.txt', 'two\n');
  const p = pane(repo);
  execFileSync('/usr/bin/chflags', ['uchg', join(repo, 'lock/r.txt')]);
  try { await assert.rejects(p.act('revertAll'), (e) => e.code === 'review_git'); } finally { execFileSync('/usr/bin/chflags', ['nouchg', join(repo, 'lock/r.txt')]); }
  for (const [n, body] of Object.entries(big)) assert.ok(has(repo, n, body), n);
  assert.deepEqual([(await p.list()).map((f) => f[0]), status(repo)], [['lock/r.txt'], [' M lock/r.txt']]);
  await p.act('revertAll');
  assert.deepEqual([await p.list(), status(repo)], [[], []]);
  // 꺼낸 포인터를 채우기 전에 에이전트가 하나를 고침
  const rec = await openSpace(repo);
  edit(rec.dir);
  const q = pane({ path: rec.dir, rec }, async (cwd, args, o) => { const out = await runGit(cwd, args, o); if (args.includes('checkout-index')) write(rec.dir, 'a.bin', 'agent'); return out; });
  await assert.rejects(q.act('revertAll'), (e) => e.code === 'review_changed');
  assert.ok(has(rec.dir, 'a.bin', 'agent') && has(rec.dir, 'b.bin', big['b.bin']) && has(rec.dir, 'z.bin', big['z.bin']));
  assert.deepEqual(status(rec.dir), [' M a.bin']);
  // 줄바꿈이 CRLF 로 바뀌어 꺼내지는 포인터
  const crlf = lfsRepo({ big: { 'a.bin': big['a.bin'] }, plain: { '.gitattributes': '*.bin filter=lfs\n* text eol=crlf\n' }, commit: true });
  write(crlf, 'a.bin', bytes(4200));
  const c = pane(crlf);
  await c.act('revert', 'a.bin');
  assert.ok(has(crlf, 'a.bin', big['a.bin']));
  assert.deepEqual(await c.list(), []);
});

test('읽을 수 없는 포인터는 되돌린 척하지 않고 멈춤. 줄바꿈이 든 이름도 되돌림', T, async () => {
  const real = bytes(4000), next = bytes(4100);
  const shapes = {
    'ext.bin': pointer(real).replace('oid ', `ext-0-foo sha256:${'a'.repeat(64)}\noid `), 'old.bin': pointer(real).replace('git-lfs.github.com', 'hawser.github.com'),
    'end.bin': pointer(real).slice(0, -1), 'crlf.bin': pointer(real).replaceAll('\n', '\r\n'),
  };
  const odd = '한글 a\nb.bin';
  const repo = lfsRepo({ big: { [odd]: real }, plain: shapes, commit: true });
  const { act, asked } = pane(repo);
  for (const n of Object.keys(shapes)) {
    write(repo, n, next);
    await assert.rejects(act('revert', n), (e) => e.code === 'review_no_original' && e.message.includes(n), n);
    assert.ok(has(repo, n, next));
  }
  assert.deepEqual(asked, []);
  write(repo, odd, next);
  await act('revert', odd);
  assert.ok(has(repo, odd, real));
  write(repo, odd, next);
  rmSync(objectOf(repo, real));
  await assert.rejects(act('revert', odd), (e) => e.code === 'review_no_original');
  assert.ok(has(repo, odd, next));
});

test('실행 권한만 바뀐 파일은 받아 둔 원본이 없어도 되돌림', T, async () => {
  const big = { 'a.bin': bytes(4000), 'sub/b.bin': bytes(4000) };
  const repo = lfsRepo({ big, commit: true });
  for (const [n, body] of Object.entries(big)) { write(repo, n, body); rmSync(objectOf(repo, body)); }
  chmodSync(join(repo, 'a.bin'), 0o755);
  const { act, list } = pane(repo);
  await act('revert', 'a.bin');
  assert.equal(lstatSync(join(repo, 'a.bin')).mode & 0o111, 0);
  assert.ok(has(repo, 'a.bin', big['a.bin']));
  assert.deepEqual(await list(), []);
});

test('되돌리다 앱이 꺼져 포인터로 남은 파일: 다음에 볼 때 채우고 남은 임시 폴더를 치움. 다른 앱이 쓰는 폴더와 받지 않은 파일은 그대로', T, async () => {
  const big = { 'a.bin': bytes(4000), 'b.bin': bytes(4000) };
  const repo = lfsRepo({ big, commit: true });
  const rec = await openSpace(repo);
  for (const [item, dir, near] of [[repo, repo, join(repo, '.git')], [{ path: rec.dir, rec }, rec.dir, dirname(rec.dir)]]) {
    for (const n of Object.keys(big)) rmSync(join(dir, n));
    lfsSetup();
    g(dir, 'checkout', '--', ...Object.keys(big)); // 포인터를 꺼낸 뒤 채우기 전에 꺼짐
    lfsSetup({ config: 'required', program: true });
    const left = join(near, '.ohabout-lfs-999999-abcDEF'), live = join(near, `.ohabout-lfs-${process.ppid}-abcDEF`);
    for (const d of [left, live]) mkdirSync(d);
    writeFileSync(join(left, objectOf(repo, big['a.bin']).split('/').at(-1)), big['a.bin']);
    assert.deepEqual(await pane(item).list(), []);
    assert.ok(has(dir, 'a.bin', big['a.bin']) && has(dir, 'b.bin', pointer(big['b.bin'])));
    assert.deepEqual([existsSync(left), existsSync(live)], [false, true]);
    assert.deepEqual(status(dir), []);
    rmSync(live, { recursive: true });
  }
});

test('부딪힌 파일은 디스크가 HEAD 와 같아도 목록에 나오고, 되돌리거나 담으면 풀림', T, async () => {
  for (const go of ['revertAll', 'stageAll']) {
    const repo = lfsRepo({ big: { 'a.bin': bytes(4000) }, plain: { 'p.txt': 'base\n' }, commit: true });
    const ours = bytes(4100), theirs = bytes(4300);
    lfsSetup();
    const save = (body, text) => { put(repo, 'a.bin', body); write(repo, 'p.txt', text); g(repo, 'commit', '-qam', text); };
    g(repo, 'checkout', '-qb', 'x');
    save(theirs, 'theirs\n');
    g(repo, 'checkout', '-q', 'main');
    save(ours, 'ours\n');
    assert.throws(() => g(repo, 'merge', 'x'));
    lfsSetup({ config: 'required', program: true });
    write(repo, 'a.bin', ours);
    write(repo, 'p.txt', 'ours\n');
    const { act, list } = pane(repo);
    assert.deepEqual((await list()).map((f) => f.slice(0, 2)), [['a.bin', 'modified'], ['p.txt', 'modified']]);
    await act(go);
    assert.ok(has(repo, 'a.bin', ours) && has(repo, 'p.txt', 'ours\n'));
    assert.equal(g(repo, 'cat-file', 'blob', ':a.bin'), pointer(ours));
    assert.deepEqual([status(repo), await list()], [[], []]);
  }
});

test('설정에 lfs 필터가 없는 Mac: HEAD 가 포인터인 파일은 원본째 담지 않음. 포인터 글과 다른 파일은 담음', T, async (t) => {
  if (SYSTEM_LFS) return t.skip('이 Mac 은 시스템 git 설정에 lfs 필터가 있어요');
  const repo = lfsRepo({ big: { 'a.bin': bytes(4000), 'b.bin': bytes(4000) }, commit: true });
  lfsSetup();
  const { act } = pane(repo);
  const text = pointer(bytes(10));
  write(repo, 'a.bin', 'plain text now\n');
  write(repo, 'b.bin', text);
  write(repo, 'README.md', 'ho\n');
  const index = g(repo, 'ls-files', '-s', 'a.bin');
  await assert.rejects(act('stage', 'a.bin'), inert);
  const d = await reviewDiff(repo, { scope: 'uncommitted', path: 'a.bin' });
  assert.equal(d.whole, true);
  await assert.rejects(act('stageHunk', 'a.bin', { hunk: 0, hash: d.parts[0].hunks[0].hash }), inert);
  await act('stageAll');
  assert.equal(g(repo, 'ls-files', '-s', 'a.bin'), index);
  assert.deepEqual([g(repo, 'cat-file', 'blob', ':b.bin'), g(repo, 'cat-file', 'blob', ':README.md')], [text, 'ho\n']);
});

test('앱의 작업 공간에서 한 번도 채워지지 않은 포인터는 포인터로 되돌림. 채운 적이 있거나 확실하지 않으면 그 파일만 남기고 알림', T, async () => {
  const names = ['edit.bin', 'gone.bin', 'pulled.bin', 'staged.bin', 'back.bin', 'ext.bin'];
  const have = bytes(4000); // 원본이 있는 파일이 섞여 있어도 같음
  const big = Object.fromEntries(names.map((n) => [n, bytes(4000)]));
  const ext = pointer(big['ext.bin']).replace('oid ', `ext-0-foo sha256:${'a'.repeat(64)}\noid `);
  const text = (n) => (n === 'ext.bin' ? ext : pointer(big[n]));
  const repo = lfsRepo({ big: { ...Object.fromEntries(names.slice(0, 5).map((n) => [n, big[n]])), 'have.bin': have }, plain: { 'ext.bin': ext }, commit: true });
  for (const n of names.slice(0, 5)) rmSync(objectOf(repo, big[n]));
  const rec = await openSpace(repo);
  for (const n of names) assert.ok(has(rec.dir, n, text(n)), n);
  const { act, list, asked } = pane({ path: rec.dir, rec });
  // pulled: 에이전트가 원본을 받아 채움(인덱스의 기록도 바뀜). 그 뒤 원본은 치워짐
  write(rec.dir, 'pulled.bin', big['pulled.bin']);
  g(rec.dir, 'add', 'pulled.bin');
  rmSync(objectOf(repo, big['pulled.bin']));
  for (const n of ['edit.bin', 'pulled.bin', 'staged.bin', 'back.bin', 'ext.bin']) write(rec.dir, n, bytes(5000));
  rmSync(join(rec.dir, 'gone.bin'));
  await act('stage', 'staged.bin');
  await act('stage', 'back.bin'); // 담았다 빼면 앱이 인덱스에 적은 크기뿐이라 확실하지 않음
  await act('unstage', 'back.bin');
  write(rec.dir, 'README.md', 'ho\n');
  await assert.rejects(act('revert', 'pulled.bin'), (e) => e.code === 'review_no_original');
  assert.deepEqual(asked, []);
  assert.match((await act('revertAll')).notice, /^파일 4개를 되돌렸어요\. (back|pulled|staged)\.bin 외 2개는 받아 둔 원본이 없어 남겼어요\.$/);
  for (const n of ['edit.bin', 'gone.bin', 'ext.bin']) assert.ok(has(rec.dir, n, text(n)), n);
  assert.ok(has(rec.dir, 'README.md', 'hi\n'));
  assert.deepEqual((await list()).map((f) => f[0]), ['back.bin', 'pulled.bin', 'staged.bin']);
  // 다시 고쳐도 하나만 되돌리기로 돌아옴
  write(rec.dir, 'edit.bin', 'x');
  await act('revert', 'edit.bin');
  assert.ok(has(rec.dir, 'edit.bin', text('edit.bin')));
  // 원본이 생겨 원본으로 되돌린 뒤에는 채워진 적이 있는 파일: 원본이 다시 없어지면 남김
  write(rec.dir, 'edit.bin', 'x');
  writeFileSync(objectOf(repo, big['edit.bin']), big['edit.bin']);
  await act('revert', 'edit.bin');
  assert.ok(has(rec.dir, 'edit.bin', big['edit.bin']));
  assert.equal(readFileSync(join(g(rec.dir, 'rev-parse', '--absolute-git-dir').trim(), 'ohabout-lfs-pointers'), 'utf8').includes('edit.bin'), false);
  rmSync(objectOf(repo, big['edit.bin']));
  write(rec.dir, 'edit.bin', 'x');
  await assert.rejects(act('revert', 'edit.bin'), (e) => e.code === 'review_no_original');
  assert.ok(has(rec.dir, 'edit.bin', 'x'));
  // 사용자의 저장소에서는 늘 남김
  write(repo, 'ext.bin', bytes(5000));
  write(repo, 'README.md', 'ho\n');
  assert.match((await pane(repo).act('revertAll')).notice, /ext\.bin은 받아/);
  assert.ok(has(repo, 'README.md', 'hi\n') && !has(repo, 'ext.bin', ext));
});

test('담거나 되돌리는 사이 에이전트가 git status 를 되풀이해도 오래 멈추거나 인덱스 잠금을 남기지 않음', T, async () => {
  for (const action of ['stageAll', 'revertAll']) for (let i = 0; i < 4; i += 1) {
    const repo = lfsRepo({ big: { 'a.bin': bytes(4000), 'b.bin': bytes(4000) }, commit: true });
    await new Promise((next) => { setTimeout(next, 1005 - (Date.now() % 1000)); });
    for (const n of ['a.bin', 'b.bin']) write(repo, n, bytes(4200));
    let stop = false;
    const agent = (async () => { while (!stop) await new Promise((next) => { execFile('git', ['status', '--porcelain'], { cwd: repo }, () => { setTimeout(next, 20); }); }); })();
    const from = Date.now();
    // 에이전트의 git status 가 인덱스를 잡은 바로 그때면 git 이 거절해요: 그때만 다시 눌러요
    for (let n = 1; ; n += 1) { try { await pane(repo).act(action); break; } catch (e) { if (e.code !== 'review_git' || n > 5) throw e; } }
    const took = Date.now() - from;
    stop = true;
    await agent;
    assert.ok(took < 20_000, `${action} ${i}: ${took}ms`);
    assert.equal(locked(repo), false);
    assert.deepEqual(status(repo), action === 'stageAll' ? ['M  a.bin', 'M  b.bin'] : []);
  }
});

test('포인터로 되돌리기: 가지 바꿈·이름 바꿈·새 원본 커밋·git-lfs 로 채움·하위 폴더에서는 고친 내용을 포인터로 덮지 않고 남김', T, async () => {
  const off = ['-c', 'filter.lfs.process=', '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false'];
  const big = { 'sub/a.bin': bytes(4000), 'have.bin': bytes(4000) };
  const cases = {
    'git-lfs 로 채움': (d, repo) => { write(d, 'sub/a.bin', big['sub/a.bin']); execFileSync('git', ['update-index', '-q', '--refresh', '--stdin'], { cwd: d, input: 'sub/a.bin\n' }); rmSync(objectOf(repo, big['sub/a.bin']), { force: true }); },
    '가지를 바꿨다 돌아옴': (d) => { g(d, ...off, 'checkout', '-qb', 'other'); g(d, ...off, 'rm', '-q', 'sub/a.bin'); g(d, ...off, 'commit', '-qm', 'x'); g(d, ...off, 'checkout', '-q', '-'); },
    '다른 원본을 커밋': (d, repo) => { const body = bytes(4500); write(d, 'sub/a.bin', body); g(d, 'add', 'sub/a.bin'); g(d, 'commit', '-qm', 'new'); rmSync(objectOf(repo, body)); },
    '이름 바꿈': (d) => g(d, ...off, 'mv', 'sub/a.bin', 'sub/b.bin'),
  };
  for (const [why, work] of Object.entries(cases)) {
    const repo = lfsRepo({ big, commit: true });
    rmSync(objectOf(repo, big['sub/a.bin']));
    const rec = await openSpace(repo);
    work(rec.dir, repo);
    const name = why === '이름 바꿈' ? 'sub/b.bin' : 'sub/a.bin', mine = bytes(5000);
    write(rec.dir, name, mine);
    const left = (e) => e.code === 'review_no_original';
    if (why === '이름 바꿈') { // 크게 고치면 git 은 새 파일로 봐요: 이름을 묻고 휴지통으로
      const { act, trashed, asked } = pane({ path: rec.dir, rec });
      await act('revert', name);
      assert.deepEqual([asked, trashed, existsSync(join(rec.dir, name)), existsSync(join(rec.dir, 'sub/a.bin'))], [['file'], [join(rec.dir, name)], false, false]);
      continue;
    }
    await assert.rejects(pane({ path: rec.dir, rec }).act('revert', name), left, why);
    await assert.rejects(pane({ path: join(rec.dir, 'sub'), rec }).act('revert', 'a.bin'), left, why);
    assert.ok(has(rec.dir, name, mine), why);
  }
  // 하위 폴더로 연 창: 채워진 적이 없으면 작업 공간일 때만 포인터로
  const repo = lfsRepo({ big, commit: true });
  rmSync(objectOf(repo, big['sub/a.bin']));
  const rec = await openSpace(repo);
  write(rec.dir, 'sub/a.bin', 'x');
  await assert.rejects(pane(join(rec.dir, 'sub')).act('revert', 'a.bin'), (e) => e.code === 'review_no_original');
  assert.ok(has(rec.dir, 'sub/a.bin', 'x'));
  await pane({ path: join(rec.dir, 'sub'), rec }).act('revert', 'a.bin');
  assert.ok(has(rec.dir, 'sub/a.bin', pointer(big['sub/a.bin'])));
});

test('모두 담기: LFS 를 담은 뒤 인덱스가 잠깐 잠겨도 나머지를 마저 담음. 오래 잠기거나 다른 까닭이면 알림', T, async () => {
  for (const hold of [300, 60_000, 0]) {
    const repo = lfsRepo({ big: { 'a.bin': bytes(4000) }, commit: true });
    const lock = join(repo, '.git/index.lock');
    write(repo, 'a.bin', bytes(5000));
    write(repo, 'README.md', 'ho\n');
    let hit = 0;
    const run = async (cwd, args, o) => {
      if (!args.includes('add')) return runGit(cwd, args, o);
      hit += 1;
      if (!hold) return { code: 128, out: '', err: 'fatal: no', over: false };
      if (hit === 1) { writeFileSync(lock, ''); setTimeout(() => rmSync(lock, { force: true }), hold).unref(); }
      return runGit(cwd, args, o);
    };
    const from = Date.now();
    const go = pane(repo, run).act('stageAll');
    if (hold === 300) await go; else await assert.rejects(go, (e) => e.code === 'review_git');
    assert.ok(Date.now() - from < 15_000);
    assert.equal(hit === 1, !hold);
    assert.equal(existsSync(lock), hold === 60_000, '남의 잠금은 지우지 않음');
    rmSync(lock, { force: true });
    if (hold === 300) assert.deepEqual(status(repo), ['M  README.md', 'M  a.bin']);
  }
});
