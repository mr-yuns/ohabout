// 변경 사항 창의 git(gitReview.mjs): diff·묶음 해석, 묶음 지문 확인, 패치 만들기, 경로 지키기(밖·링크·.git), 범위마다 목록·diff·바꾸기,
// 화면에서 온 요청 확인과 main.mjs·preload 의 통로. 실제 git 으로 임시 저장소를 만들어 확인해요(끝나면 지움).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedHunk, buildPatch, guardPath, hunkHash, parseDiff, parseNameStatusZ, parseNumstatZ, parseStatusZ, reviewAct, reviewActIn, reviewDiff, reviewDiffIn, reviewInput, reviewList, reviewListIn, reviewPath, reviewRef, withConfig } from '../electron/gitReview.mjs';
import { reviewRevertText } from '../electron/dialogText.mjs';
import { setLocale } from '../core/i18n/index.mjs';

// 이 파일의 git 은 사용자의 실제 git 설정을 읽거나 바꾸지 않게 임시 HOME 으로 격리해요.
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-review-home-')));
Object.assign(process.env, { HOME, XDG_CONFIG_HOME: join(HOME, '.config'), GIT_CONFIG_GLOBAL: join(HOME, '.gitconfig') });
writeFileSync(join(HOME, '.gitconfig'), '');
const made = [];
after(() => { for (const d of [...made, HOME]) rmSync(d, { recursive: true, force: true }); });

const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();
const T = { timeout: 120_000 };
const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n') + '\n';

function repo({ commit = true } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-review-')));
  made.push(base);
  const dir = join(base, 'repo');
  mkdirSync(dir);
  g(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), lines(20, (i) => `line ${i}`));
  writeFileSync(join(dir, 'b.txt'), 'bee\n');
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'sub', 'c.txt'), 'see\n');
  if (commit) { g(dir, 'add', '.'); g(dir, 'commit', '-qm', 'init'); }
  return { base, dir };
}
// 휴지통 대신: 옮긴 파일을 base/trash 아래에 모아 둠
const trashIn = (base) => { const box = join(base, 'trash'); mkdirSync(box, { recursive: true }); const moved = []; return { moved, trash: async (p) => { moved.push(p); renameSync(p, join(box, `${moved.length}-${p.split('/').pop()}`)); } }; };
const yes = async () => true;
const no = async () => false;

// ---------- 순수 해석

test('parseDiff: 파일 머리·묶음·줄 수·"No newline" 표시, buildPatch 는 머리 + 그 묶음', () => {
  const text = [
    'diff --git a/x.txt b/x.txt', 'index 1..2 100644', '--- a/x.txt', '+++ b/x.txt',
    '@@ -1,3 +1,3 @@ top', ' a', '-b', '+B', ' c',
    '@@ -10,2 +10,3 @@', ' j', '-k', '+K', '+L',
    '\\ No newline at end of file',
    'diff --git a/y.bin b/y.bin', 'index 3..4 100644', 'Binary files a/y.bin and b/y.bin differ', '',
  ].join('\n');
  const files = parseDiff(text);
  assert.equal(files.length, 2);
  assert.equal(files[0].head.length, 4);
  assert.deepEqual(files[0].hunks.map((h) => [h.oldStart, h.oldLines, h.newStart, h.newLines, h.lines.length]), [[1, 3, 1, 3, 4], [10, 2, 10, 3, 5]]);
  assert.equal(files[0].hunks[1].lines.at(-1), '\\ No newline at end of file');
  assert.equal(files[1].binary, true);
  assert.equal(files[1].hunks.length, 0);
  assert.equal(buildPatch(files[0], files[0].hunks[1]), 'diff --git a/x.txt b/x.txt\nindex 1..2 100644\n--- a/x.txt\n+++ b/x.txt\n@@ -10,2 +10,3 @@\n j\n-k\n+K\n+L\n\\ No newline at end of file\n');
  // 문맥 줄이 "diff --git" 처럼 보여도 묶음 안이면 본문(줄 수로 끝을 셈)
  const tricky = parseDiff('diff --git a/z b/z\n--- a/z\n+++ b/z\n@@ -1,2 +1,2 @@\n-diff --git a/q b/q\n+x\n ok\n');
  assert.equal(tricky.length, 1);
  assert.equal(tricky[0].hunks[0].lines.length, 3);
});

test('hunkHash: 경로·종류·머리·본문이 같아야 같은 지문(16자), addedHunk 는 새 파일 전체', () => {
  const h = { header: '@@ -1 +1 @@', lines: ['-a', '+b'] };
  const a = hunkHash('x.txt', 'unstaged', h);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(hunkHash('x.txt', 'unstaged', { ...h }), a);
  assert.notEqual(hunkHash('y.txt', 'unstaged', h), a);
  assert.notEqual(hunkHash('x.txt', 'staged', h), a);
  assert.notEqual(hunkHash('x.txt', 'unstaged', { ...h, lines: ['-a', '+c'] }), a);
  assert.deepEqual(addedHunk('one\ntwo\n'), { header: '@@ -0,0 +1,2 @@', oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+one', '+two'] });
  assert.deepEqual(addedHunk('x').lines, ['+x', '\\ No newline at end of file']);
  assert.equal(addedHunk(''), null);
});

test('parseStatusZ·parseNumstatZ·parseNameStatusZ: 이름 바꾸기와 빈칸·바이너리', () => {
  const st = parseStatusZ('M  a.txt\0R  new name.txt\0old.txt\0?? n.txt\0');
  assert.deepEqual([...st.keys()], ['a.txt', 'new name.txt', 'n.txt']);
  assert.equal(st.get('new name.txt').orig, 'old.txt');
  assert.equal(st.get('n.txt').x, '?');
  const num = parseNumstatZ('3\t1\ta.txt\0-\t-\tb.bin\0' + '2\t0\t\0old.txt\0new.txt\0');
  assert.deepEqual(num.get('a.txt'), { added: 3, removed: 1, binary: false });
  assert.deepEqual(num.get('b.bin'), { added: 0, removed: 0, binary: true });
  assert.deepEqual(num.get('new.txt'), { added: 2, removed: 0, binary: false, old: 'old.txt' });
  const ns = parseNameStatusZ('M\0a.txt\0R087\0old.txt\0new.txt\0D\0gone.txt\0');
  assert.deepEqual(Object.fromEntries(ns), { 'a.txt': { status: 'M' }, 'new.txt': { status: 'R', old: 'old.txt' }, 'gone.txt': { status: 'D' } });
  const env = withConfig({ GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'a', GIT_CONFIG_VALUE_0: '1', GIT_CONFIG_KEY_1: 'b', GIT_CONFIG_VALUE_1: '2' }, [['c', '3']]);
  assert.equal(env.GIT_CONFIG_COUNT, '3');
  assert.equal(env.GIT_CONFIG_KEY_2, 'c');
});

// ---------- 화면에서 온 요청 확인

test('reviewInput: 폴더 번호·범위·경로·기준 브랜치·묶음 번호·지문을 확인하고, 범위마다 할 수 있는 일만 받음', () => {
  assert.deepEqual(reviewInput({ scope: 'uncommitted' }), { folder: 0, scope: 'uncommitted' });
  assert.deepEqual(reviewInput({ folder: 2, scope: 'branch', base: 'origin/main', path: 'src/a.js', extra: 1 }), { folder: 2, scope: 'branch', base: 'origin/main', path: 'src/a.js' });
  assert.deepEqual(reviewInput({ scope: 'turn', paths: ['/abs/x.js', 'y.js'] }).paths, ['/abs/x.js', 'y.js']);
  for (const bad of [null, [], 'x', { scope: 'all' }, { scope: 'staged', folder: 6 }, { scope: 'staged', folder: -1 }, { scope: 'staged', folder: 1.5 }, { scope: 'staged', folder: '0' },
    { scope: 'turn', paths: 'a' }, { scope: 'turn', paths: Array.from({ length: 201 }, () => 'a') }, { scope: 'turn', paths: [''] }, { scope: 'turn', paths: ['a\0b'] },
    { scope: 'branch', base: '--output=/tmp/x' }, { scope: 'branch', base: 'a..b' }, { scope: 'branch', base: 'x y' }]) assert.throws(() => reviewInput(bad), (e) => e.code === 'review_input', JSON.stringify(bad));
  for (const p of ['/etc/passwd', '../x', 'a/../b', './a', 'a//b', 'a/', '.git/config', 'sub/.GIT/hooks/x', 'a\0b', '', 'x'.repeat(4097)]) assert.throws(() => reviewPath(p), undefined, p);
  assert.equal(reviewPath('.github/x.yml'), '.github/x.yml');
  assert.equal(reviewRef('feature/x-1.2'), 'feature/x-1.2');
  // 바꾸는 요청
  const hunk = { scope: 'uncommitted', action: 'revertHunk', path: 'a.txt', hunk: 0, hash: '0123456789abcdef' };
  assert.deepEqual(reviewInput(hunk, { act: true }), { folder: 0, ...hunk });
  for (const bad of [{ ...hunk, action: 'commit' }, { ...hunk, hash: 'XYZ' }, { ...hunk, hash: undefined }, { ...hunk, hunk: -1 }, { ...hunk, hunk: '0' }, { ...hunk, path: undefined }, { scope: 'uncommitted', action: 'stage' }]) {
    assert.throws(() => reviewInput(bad, { act: true }), (e) => e.code === 'review_input');
  }
  assert.throws(() => reviewInput({ scope: 'branch', action: 'stageAll' }, { act: true }), /보기만|바꿀 수 없어요/);
  assert.throws(() => reviewInput({ scope: 'staged', action: 'revert', path: 'a.txt' }, { act: true }), /바꿀 수 없어요/);
  assert.deepEqual(reviewInput({ scope: 'staged', action: 'unstageAll' }, { act: true }), { folder: 0, scope: 'staged', action: 'unstageAll' });
});

// ---------- 실제 저장소

test('uncommitted: 바뀐·지운·새·이름 바꾼 파일, 스테이징 여부와 +/−, 파일 diff 는 스테이징됨·스테이징 안 됨 두 묶음', T, async () => {
  const { dir } = repo();
  writeFileSync(join(dir, 'a.txt'), lines(20, (i) => (i === 2 ? 'LINE 2' : i === 18 ? 'LINE 18' : `line ${i}`)));
  g(dir, 'add', 'a.txt');
  writeFileSync(join(dir, 'a.txt'), lines(20, (i) => (i === 2 ? 'LINE 2' : i === 18 ? 'LINE 18' : i === 10 ? 'LINE 10' : `line ${i}`)));
  rmSync(join(dir, 'b.txt'));
  writeFileSync(join(dir, 'new.txt'), 'n1\nn2\n');
  g(dir, 'mv', 'sub/c.txt', 'sub/moved.txt');
  const list = await reviewList(dir, { scope: 'uncommitted' });
  assert.equal(list.git, true);
  assert.equal(list.branch, 'main');
  const by = Object.fromEntries(list.files.map((f) => [f.path, f]));
  assert.deepEqual(Object.keys(by).sort(), ['a.txt', 'b.txt', 'new.txt', 'sub/moved.txt']);
  assert.deepEqual([by['a.txt'].status, by['a.txt'].staged, by['a.txt'].unstaged, by['a.txt'].added, by['a.txt'].removed], ['modified', true, true, 3, 3]);
  assert.equal(by['b.txt'].status, 'deleted');
  assert.deepEqual([by['new.txt'].status, by['new.txt'].added, by['new.txt'].staged], ['untracked', 2, false]);
  assert.deepEqual([by['sub/moved.txt'].status, by['sub/moved.txt'].old], ['renamed', 'sub/c.txt']);
  assert.ok(!('top' in by['a.txt']), '저장소 기준 경로는 화면에 주지 않음');
  const d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  assert.deepEqual(d.parts.map((p) => [p.part, p.hunks.length]), [['staged', 2], ['unstaged', 1]]);
  assert.match(d.parts[1].hunks[0].hash, /^[0-9a-f]{16}$/);
  assert.ok(d.parts[1].hunks[0].lines.includes('+LINE 10'));
  const n = await reviewDiff(dir, { scope: 'uncommitted', path: 'new.txt' });
  assert.deepEqual(n.parts, [{ part: 'untracked', hunks: [{ header: '@@ -0,0 +1,2 @@', oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+n1', '+n2'], hash: n.parts[0].hunks[0].hash }] }]);
  await assert.rejects(reviewDiff(dir, { scope: 'uncommitted', path: 'nope.txt' }), (e) => e.code === 'review_changed');
  // 새 파일: NUL 이 있으면 바이너리, 상한을 넘으면 "너무 커요"(원격처럼 상한을 작게 줄 수 있음), 고친 파일도 diff 가 상한을 넘으면 같음
  writeFileSync(join(dir, 'blob.bin'), Buffer.from([1, 0, 2, 3]));
  assert.deepEqual(await reviewDiff(dir, { scope: 'uncommitted', path: 'blob.bin' }), { path: 'blob.bin', status: 'untracked', binary: true, parts: [] });
  assert.equal((await reviewList(dir, { scope: 'uncommitted' })).files.find((f) => f.path === 'blob.bin').binary, true);
  assert.equal((await reviewDiff(dir, { scope: 'uncommitted', path: 'new.txt' }, { max: 3 })).tooLarge, true);
  assert.equal((await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' }, { max: 40 })).tooLarge, true);
  // 스테이징됨 범위: 인덱스 vs HEAD 만
  const staged = await reviewList(dir, { scope: 'staged' });
  assert.deepEqual(staged.files.map((f) => f.path).sort(), ['a.txt', 'sub/moved.txt']);
  const sd = await reviewDiff(dir, { scope: 'staged', path: 'a.txt' });
  assert.deepEqual(sd.parts.map((p) => [p.part, p.hunks.length]), [['staged', 2]]);
});

test('묶음 스테이지·스테이지 취소·되돌리기: 지문이 같을 때만, 되돌리기는 확인을 거침', T, async () => {
  const { dir } = repo();
  writeFileSync(join(dir, 'a.txt'), lines(20, (i) => (i === 2 ? 'LINE 2' : i === 18 ? 'LINE 18' : `line ${i}`)));
  let d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  const [first, second] = d.parts[0].hunks;
  // 지문이 다르면 아무것도 하지 않음
  await assert.rejects(reviewAct(dir, { scope: 'uncommitted', action: 'stageHunk', path: 'a.txt', hunk: 0, hash: second.hash }), (e) => e.code === 'review_changed');
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
  // 첫 묶음만 스테이지
  assert.deepEqual(await reviewAct(dir, { scope: 'uncommitted', action: 'stageHunk', path: 'a.txt', hunk: 0, hash: first.hash }), { ok: true });
  assert.match(g(dir, 'diff', '--cached'), /\+LINE 2/);
  assert.doesNotMatch(g(dir, 'diff', '--cached'), /LINE 18/);
  // 다시 읽으면 스테이징됨 1·스테이징 안 됨 1
  d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  assert.deepEqual(d.parts.map((p) => [p.part, p.hunks.length]), [['staged', 1], ['unstaged', 1]]);
  // 스테이지 취소
  await reviewAct(dir, { scope: 'staged', action: 'unstageHunk', path: 'a.txt', hunk: 0, hash: d.parts[0].hunks[0].hash });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
  // 되돌리기: 거절하면 그대로, 확인하면 작업 트리에서 그 묶음만 되돌림
  d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  const last = d.parts[0].hunks[1];
  const asked = [];
  assert.deepEqual(await reviewAct(dir, { scope: 'uncommitted', action: 'revertHunk', path: 'a.txt', hunk: 1, hash: last.hash }, { confirm: async (i) => { asked.push(i); return false; } }), { cancelled: true });
  assert.deepEqual(asked, [{ kind: 'hunk', name: 'a.txt' }]);
  assert.match(readFileSync(join(dir, 'a.txt'), 'utf8'), /LINE 18/);
  assert.deepEqual(await reviewAct(dir, { scope: 'uncommitted', action: 'revertHunk', path: 'a.txt', hunk: 1, hash: last.hash }, { confirm: yes }), { ok: true });
  const now = readFileSync(join(dir, 'a.txt'), 'utf8');
  assert.match(now, /LINE 2\n/);
  assert.doesNotMatch(now, /LINE 18/);
  // 확인 없이(confirm 없음) 되돌리지 않음
  d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  assert.deepEqual(await reviewAct(dir, { scope: 'uncommitted', action: 'revertHunk', path: 'a.txt', hunk: 0, hash: d.parts[0].hunks[0].hash }), { cancelled: true });
  assert.match(readFileSync(join(dir, 'a.txt'), 'utf8'), /LINE 2\n/);
});

test('파일 스테이지·스테이지 취소·되돌리기: 새 파일은 휴지통으로, 지운 파일·이름 바꾼 파일은 HEAD 로', T, async () => {
  const { base, dir } = repo();
  writeFileSync(join(dir, 'a.txt'), 'changed\n');
  rmSync(join(dir, 'b.txt'));
  writeFileSync(join(dir, 'new.txt'), 'fresh\n');
  g(dir, 'mv', 'sub/c.txt', 'sub/moved.txt');
  const { moved, trash } = trashIn(base);
  await reviewAct(dir, { scope: 'uncommitted', action: 'stage', path: 'new.txt' });
  assert.match(g(dir, 'diff', '--cached', '--name-only'), /new\.txt/);
  await reviewAct(dir, { scope: 'uncommitted', action: 'unstage', path: 'new.txt' });
  assert.doesNotMatch(g(dir, 'diff', '--cached', '--name-only'), /new\.txt/);
  const asked = [];
  const confirm = async (i) => { asked.push(i); return true; };
  await reviewAct(dir, { scope: 'uncommitted', action: 'revert', path: 'new.txt' }, { confirm, trash });
  assert.equal(existsSync(join(dir, 'new.txt')), false);
  assert.deepEqual(moved, [join(dir, 'new.txt')]);
  assert.deepEqual(asked[0], { kind: 'file', name: 'new.txt', fresh: true });
  await reviewAct(dir, { scope: 'uncommitted', action: 'revert', path: 'b.txt' }, { confirm, trash });
  assert.equal(readFileSync(join(dir, 'b.txt'), 'utf8'), 'bee\n');
  await reviewAct(dir, { scope: 'uncommitted', action: 'revert', path: 'sub/moved.txt' }, { confirm, trash });
  assert.equal(readFileSync(join(dir, 'sub', 'c.txt'), 'utf8'), 'see\n');
  assert.equal(existsSync(join(dir, 'sub', 'moved.txt')), false);
  assert.equal(moved.length, 2, '이름 바꾼 새 이름도 휴지통으로');
  assert.deepEqual((await reviewList(dir, { scope: 'uncommitted' })).files.map((f) => f.path), ['a.txt']);
  // 모두 스테이지 → 모두 스테이지 취소 → 모두 되돌리기(한 번 묻고 개수를 알림)
  writeFileSync(join(dir, 'z.txt'), 'z\n');
  await reviewAct(dir, { scope: 'uncommitted', action: 'stageAll' });
  assert.deepEqual(g(dir, 'diff', '--cached', '--name-only').split('\n'), ['a.txt', 'z.txt']);
  await reviewAct(dir, { scope: 'staged', action: 'unstageAll' });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
  asked.length = 0;
  await reviewAct(dir, { scope: 'uncommitted', action: 'revertAll' }, { confirm, trash });
  assert.deepEqual(asked, [{ kind: 'all', n: 2, fresh: true }]);
  assert.equal(g(dir, 'status', '--porcelain'), '');
  // 보기만 하는 범위
  await assert.rejects(reviewAct(dir, { scope: 'branch', action: 'stageAll' }), (e) => e.code === 'review_read_only');
});

test('커밋이 아직 없는 저장소: 빈 트리와 견주고, 되돌리면 인덱스에서 빼고 휴지통으로', T, async () => {
  const { base, dir } = repo({ commit: false });
  g(dir, 'add', 'a.txt');
  const list = await reviewList(dir, { scope: 'uncommitted' });
  assert.equal(list.head, false);
  const by = Object.fromEntries(list.files.map((f) => [f.path, f]));
  assert.deepEqual([by['a.txt'].status, by['a.txt'].staged, by['a.txt'].added], ['added', true, 20]);
  assert.equal(by['b.txt'].status, 'untracked');
  const d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  assert.equal(d.parts[0].part, 'staged');
  await reviewAct(dir, { scope: 'staged', action: 'unstage', path: 'a.txt' });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
  g(dir, 'add', 'a.txt');
  const { moved, trash } = trashIn(base);
  await reviewAct(dir, { scope: 'uncommitted', action: 'revert', path: 'a.txt' }, { confirm: yes, trash });
  assert.deepEqual(moved, [join(dir, 'a.txt')]);
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
});

test('turn·branch 범위와 하위 폴더: 이번 차례 파일만, 기준 브랜치의 갈라진 곳과 견줌, 폴더 밖 변경은 빼고 경로는 폴더 기준', T, async () => {
  const { dir } = repo();
  g(dir, 'checkout', '-q', '-b', 'feat');
  writeFileSync(join(dir, 'sub', 'c.txt'), 'see more\n');
  g(dir, 'commit', '-qam', 'feat');
  writeFileSync(join(dir, 'a.txt'), 'a changed\n');
  writeFileSync(join(dir, 'b.txt'), 'b changed\n');
  const turn = await reviewList(dir, { scope: 'turn', paths: [join(dir, 'a.txt'), 'nope.txt'] });
  assert.deepEqual(turn.files.map((f) => f.path), ['a.txt']);
  const br = await reviewList(dir, { scope: 'branch' });
  assert.equal(br.base, 'main');
  assert.deepEqual(br.bases, ['main']);
  assert.deepEqual(br.files.map((f) => f.path), ['a.txt', 'b.txt', 'sub/c.txt']);
  const bd = await reviewDiff(dir, { scope: 'branch', path: 'sub/c.txt' });
  assert.deepEqual(bd.parts.map((p) => p.part), ['branch']);
  assert.ok(bd.parts[0].hunks[0].lines.includes('+see more'));
  // 하위 폴더를 작업 폴더로: 그 밖(a.txt·b.txt)은 보이지 않고 경로는 폴더 기준
  const sub = join(dir, 'sub');
  writeFileSync(join(sub, 'c.txt'), 'see again\n');
  const inner = await reviewList(sub, { scope: 'uncommitted' });
  assert.deepEqual(inner.files.map((f) => f.path), ['c.txt']);
  const d = await reviewDiff(sub, { scope: 'uncommitted', path: 'c.txt' });
  await reviewAct(sub, { scope: 'uncommitted', action: 'stageHunk', path: 'c.txt', hunk: 0, hash: d.parts[0].hunks[0].hash });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), 'sub/c.txt');
  await reviewAct(sub, { scope: 'uncommitted', action: 'stageAll' });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), 'sub/c.txt', '모두 스테이지도 폴더 안만');
  // 저장소가 아니면 git:false, 폴더가 없으면 none
  const plain = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-review-plain-')));
  made.push(plain);
  assert.deepEqual(await reviewList(plain, { scope: 'uncommitted' }), { git: false });
  assert.deepEqual(await reviewListIn([], { folder: 0, scope: 'uncommitted' }), { folders: [], git: false, none: true });
  const two = await reviewListIn([dir, plain], { folder: 1, scope: 'uncommitted' });
  assert.deepEqual([two.folders.map((f) => f.name), two.git], [['repo', plain.split('/').pop()], false]);
  await assert.rejects(reviewDiffIn([dir], { folder: 3, scope: 'uncommitted', path: 'a.txt' }), (e) => e.code === 'review_no_folder');
  await assert.rejects(reviewActIn([], { folder: 0, scope: 'uncommitted', action: 'stageAll' }), (e) => e.code === 'review_no_folder');
});

test('경로 지키기: 폴더 밖을 가리키는 링크·링크 폴더 아래·폴더 밖 경로는 거절하고, 링크 내용은 읽지 않음', T, async () => {
  const { base, dir } = repo();
  const outside = join(base, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), 'top secret\n');
  symlinkSync(join(outside, 'secret.txt'), join(dir, 'leak.txt'));
  symlinkSync(outside, join(dir, 'linkdir'));
  const list = await reviewList(dir, { scope: 'uncommitted' });
  assert.deepEqual(list.files.map((f) => f.path).sort(), ['leak.txt', 'linkdir']);
  const leak = await reviewDiff(dir, { scope: 'uncommitted', path: 'leak.txt' }).catch((e) => e);
  assert.equal(leak.code, 'review_outside', '밖을 가리키는 링크는 내용을 읽지 않음');
  const { moved, trash } = trashIn(base);
  await assert.rejects(reviewAct(dir, { scope: 'uncommitted', action: 'revert', path: 'leak.txt' }, { confirm: yes, trash }), (e) => e.code === 'review_outside');
  await assert.rejects(reviewAct(dir, { scope: 'uncommitted', action: 'stage', path: 'leak.txt' }), (e) => e.code === 'review_outside');
  assert.deepEqual(moved, []);
  assert.equal(readFileSync(join(outside, 'secret.txt'), 'utf8'), 'top secret\n');
  const repoInfo = { dir, real: dir, top: dir, prefix: '' };
  await assert.rejects(guardPath(repoInfo, 'linkdir/secret.txt'), (e) => e.code === 'review_outside');
  await assert.rejects(guardPath(repoInfo, '.git/config'), (e) => e.code === 'review_input');
  await assert.rejects(guardPath({ ...repoInfo, prefix: 'sub/' }, 'a.txt'), (e) => e.code === 'review_outside');
  assert.deepEqual(await guardPath(repoInfo, 'gone/deep/x.txt'), { abs: join(dir, 'gone/deep/x.txt'), exists: false });
  // 안을 가리키는 링크는 괜찮음
  symlinkSync(join(dir, 'b.txt'), join(dir, 'inner.txt'));
  assert.equal((await guardPath(repoInfo, 'inner.txt')).exists, true);
});

test('저장소 설정이 고른 필터·외부 diff 를 돌리지 않음', T, async () => {
  const { base, dir } = repo();
  const mark = join(base, 'PWNED');
  writeFileSync(join(dir, '.gitattributes'), '*.txt filter=evil diff=evil\n');
  g(dir, 'config', 'filter.evil.clean', `touch ${mark}; cat`);
  g(dir, 'config', 'filter.evil.smudge', `touch ${mark}; cat`);
  g(dir, 'config', 'diff.evil.textconv', `touch ${mark}; cat`);
  g(dir, 'config', 'diff.external', `touch ${mark}; true`);
  g(dir, 'config', 'core.fsmonitor', `touch ${mark}; true`);
  g(dir, 'config', 'diff.noprefix', 'true');
  writeFileSync(join(dir, 'a.txt'), 'evil change\n');
  const d = await reviewDiff(dir, { scope: 'uncommitted', path: 'a.txt' });
  assert.ok(d.parts[0].hunks.length > 0);
  await reviewAct(dir, { scope: 'uncommitted', action: 'stageHunk', path: 'a.txt', hunk: 0, hash: d.parts[0].hunks[0].hash });
  await reviewAct(dir, { scope: 'uncommitted', action: 'revert', path: 'a.txt' }, { confirm: yes, trash: async () => {} });
  assert.equal(existsSync(mark), false);
  // 견줌: 같은 저장소에서 보통의 git(보호 없음)은 그 필터를 돌림(이 시험이 실제로 막는 것을 확인)
  writeFileSync(join(dir, 'a.txt'), 'plain git\n');
  g(dir, 'add', 'a.txt');
  assert.equal(existsSync(mark), true);
});

test('reviewRevertText: 질문 한 줄 + "되돌릴 수 없어요", 새 파일이면 휴지통 줄, 빨간 [되돌리기] (ko·en)', () => {
  try {
    const f = reviewRevertText({ kind: 'file', name: 'src/deep/cart.js', fresh: true });
    assert.equal(f.message, '‘deep/cart.js’의 변경을 되돌릴까요?\n되돌릴 수 없어요.\n새 파일은 휴지통으로 옮겨요.', '위 폴더 한 단계까지');
    assert.deepEqual([f.approve, f.danger], ['되돌리기', true]);
    assert.equal(reviewRevertText({ kind: 'hunk', name: 'a.js' }).message, '‘a.js’에서 이 부분을 되돌릴까요?\n되돌릴 수 없어요.');
    assert.equal(reviewRevertText({ kind: 'all', n: 3 }).message.split('\n')[0], '파일 3개의 변경을 모두 되돌릴까요?');
    setLocale('en');
    assert.equal(reviewRevertText({ kind: 'all', n: 1 }).message, 'Revert all changes to 1 file?\nThis can’t be undone.');
    assert.equal(reviewRevertText({ kind: 'file', name: 'x‮.js' }).approve, 'Revert');
    assert.ok(!reviewRevertText({ kind: 'file', name: 'x‮.js' }).message.includes('‮'), '글자 방향 문자는 지움');
  } finally { setLocale('ko'); }
});

test('main.mjs·preload: ai:review*·solo:review* 를 gitInfo 옆에 두고, 같은 확인(roomNo·soloNo)과 쓰기 확인(needUser·확인 창·휴지통)', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  const at = (s) => main.indexOf(s);
  assert.ok(at("handle('ai:reviewList'") > at("handle('ai:gitInfo'") && at("handle('ai:reviewList'") - at("handle('ai:gitInfo'") < 6000, 'ai:gitInfo 바로 뒤');
  assert.ok(at("handle('solo:reviewList'") > at("handle('solo:gitInfo'") && at("handle('solo:reviewList'") - at("handle('solo:gitInfo'") < 2000, 'solo:gitInfo 바로 뒤');
  assert.match(main, /handle\('ai:reviewAct', async \(rawRoom, raw\) => \{ needUser\(\); const roomId = roomNo\(rawRoom\); return reviewActIn\(reviewRoomDirs\(roomId\), reviewInput\(raw, \{ act: true \}\), reviewWrite\); \}\);/);
  assert.match(main, /const reviewSoloDirs = async \(rawKey\) => \{ needUser\(\); const c = await orchestrator\.solo\.fileContext\(soloNo\(rawKey\)\)/);
  assert.match(main, /const reviewWrite = \{ confirm: async \(info\) => \(reviewConfirmNative\(info\) \? reviewNative\(reviewRevertText\(info\)\) : \(await confirmBox\(reviewRevertText\(info\)\)\)\.ok\), trash: \(path\) => shell\.trashItem\(path\), known: reviewGitDirs \};/);
  assert.match(main, /reviewListIn\(reviewRoomDirs\(roomId\), reviewInput\(raw\), \{ known: reviewGitDirs \}\)/, '처음 본 git 폴더를 기억·확인');
  assert.match(main, /reviewListIn\(await reviewSoloDirs\(rawKey\), req, \{ known: reviewGitDirs \}\)/);
  assert.match(main, /const reviewNative = async \(text\) => \{[\s\S]{0,400}dialog\.showMessageBox\(win, opts\)[\s\S]{0,80}\.response === 1;\n\};/, '모두 되돌리기·새 파일 되돌리기는 macOS 대화 상자');
  assert.match(main, /reviewRoomDirs = \(roomId\) => \{\n  const folder = store\.room\(roomId\)\.folder;\n  if \(!orchestrator\.me \|\| !folder \|\| orchestrator\.folderState\(roomId\) !== 'ok'\) return \[\];/);
  assert.match(main, /const work = ws\?\.mode === 'worktree' && ws\.cwd \? \{ path: ws\.cwd, rec: ws \} : orchestrator\.chatLocal\(roomId\)\.folder \|\| folder;\n  return \[work, \.\.\.orchestrator\.extraFolders\(roomId\)\]\.slice\(0, REVIEW_FOLDERS_MAX\);/, '작업 공간이 있으면 그 작업 폴더(worktree 는 레코드와 함께)');
  for (const name of ['List', 'Diff', 'Act']) {
    assert.match(preload, new RegExp(`aiReview${name}: \\(roomId, req\\) => call\\('ai:review${name}', roomId, req\\)`));
    assert.match(preload, new RegExp(`soloReview${name}: \\(key, req\\) => call\\('solo:review${name}', key, req\\)`));
  }
  assert.doesNotMatch(main, /'(flow|tasks):review(List|Diff|Act)'/); // 변경 사항 창 통로는 흐름 세션의 flow:·tasks: 이름공간을 쓰지 않음(그쪽 flow:review* 는 흐름 협의 기능)
  assert.ok(preload.indexOf('aiReviewList') - preload.indexOf('aiGitInfo') < 200);
});
