// Git LFS 파일의 채우기와 견주기(lfsFiles.mjs). 커밋 없이 인덱스와 트리만으로 봐요. 작업 공간까지 이은 시험은 lfsWorkspace.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { reviewAct, reviewDiff, reviewList } from '../electron/gitReview.mjs';
import { countSpecs, feed, fillLfs, lfsDiff, numstatWithLfs, ownScript, parsePointer, planLfs, readyFiles, restoreLfs, samePointer, stageLfs, steadyIndex, unstagedLfs } from '../electron/lfsFiles.mjs';
import { gitPath } from '../electron/gitSandbox.mjs';
import { guardEnv } from '../electron/workspaceGit.mjs';
import { BASE, LFS_LOG, bytes, g, lfsRepo, lfsSetup, objectAt, oidOf, pointer, write } from './fixtures/lfsRepo.mjs';

const T = { timeout: 60_000 };
// 막 꺼낸 작업 폴더처럼 부르는 자리(필터를 모두 끈 보호 환경)
const at = (repo) => ({ cwd: repo, env: guardEnv(process.env, ['lfs']) });
const fill = (repo, more = {}) => fillLfs(at(repo), { common: join(repo, '.git'), ...more });
const changed = (m) => [...m].filter(([, x]) => !x.same).map(([name]) => name).sort();
const rows = (repo) => g(repo, 'status', '--porcelain').split('\n').filter(Boolean);
const has = (repo, name, body) => readFileSync(join(repo, name)).equals(Buffer.from(body));

test('포인터 읽기: 규격 그대로인 것만. 확장 줄·다른 판·CRLF·남는 줄·큰 글은 포인터가 아님', () => {
  const b = Buffer.from('abc');
  assert.deepEqual(parsePointer(Buffer.from(pointer(b))), { oid: oidOf(b), size: 3 });
  const p = pointer(b);
  for (const bad of ['', p.slice(0, -1), p.replace('oid', 'ext-0-x sha256:' + 'a'.repeat(64) + '\noid'), p.replace('git-lfs', 'hawser'), p.replaceAll('\n', '\r\n'), `${p}x\n`, p.replace('size 3', 'size 03'), p.replace('size 3', 'size -3'), p + ' '.repeat(1024)]) {
    assert.equal(parsePointer(Buffer.from(bad)), null, JSON.stringify(bad.slice(0, 90)));
  }
});

test('채우기: 이름의 공백·한글, 하위 폴더의 .gitattributes, 실행 권한. 채운 뒤에는 어떤 git 이 보아도 바뀐 것이 없음(git-lfs 가 없어도, 부르지도 않음)', T, async () => {
  const big = { 'a.bin': bytes(300_000), '한글 폴더/그림 파일.bin': bytes(5000), 'sub/x.dat': bytes(9000), 'sub/run.bin': bytes(700) };
  const repo = lfsRepo({ big, plain: { 'sub/.gitattributes': '*.dat filter=lfs -text\n', 'x.dat': 'plain\n' } });
  chmodSync(join(repo, 'sub/run.bin'), 0o755);
  g(repo, 'add', '.');
  const index = g(repo, 'ls-files', '-s');
  assert.deepEqual(await fill(repo), { total: 4, filled: 4, settled: 4 });
  for (const [name, body] of Object.entries(big)) assert.ok(has(repo, name, body), name);
  assert.equal(lstatSync(join(repo, 'sub/run.bin')).mode & 0o777, 0o755);
  assert.ok(has(repo, 'x.dat', 'plain\n'));
  assert.ok(![...readdirSync(repo), ...readdirSync(BASE)].some((n) => n.startsWith('.ohabout-lfs')), '임시 폴더를 남기지 않음');
  assert.equal(g(repo, 'ls-files', '-s'), index, '인덱스의 모드와 개체는 그대로');
  assert.equal((await lfsDiff(at(repo))).size, 0, '필터를 끈 git 도 바뀐 것으로 보지 않아 앱이 큰 파일을 읽지 않음');
  for (const setup of [{ config: 'required', program: true }, { config: 'required' }, { config: 'optional' }, {}]) {
    lfsSetup(setup);
    assert.ok(rows(repo).every((l) => /^A  /.test(l)), JSON.stringify(setup));
    g(repo, 'add', '-A');
    assert.equal(g(repo, 'ls-files', '-s'), index, `${JSON.stringify(setup)} git add -A 도 그대로`);
  }
  assert.equal(readFileSync(LFS_LOG, 'utf8'), '', 'git-lfs 를 부르지 않음');
  // 고친 것은 LFS 를 아는 git 에 바뀐 것으로 보임
  lfsSetup({ config: 'required', program: true });
  writeFileSync(join(repo, 'a.bin'), bytes(300_000));
  assert.deepEqual(rows(repo).filter((l) => l[1] === 'M'), ['AM a.bin']);
});

test('인덱스가 잠겨 있거나 저장소의 info/attributes 가 앞서면 기록만 맞추지 않음: 채운 것은 그대로이고 인덱스와 잠금을 건드리지 않음', T, async () => {
  const body = bytes(4000);
  for (const [name, text] of [['index.lock', ''], ['info/attributes', '*.bin filter=lfs -text\n']]) {
    const repo = lfsRepo({ big: { 'a.bin': body } });
    write(join(repo, '.git'), name, text);
    const index = readFileSync(join(repo, '.git', 'index'));
    assert.deepEqual(await fill(repo), { total: 1, filled: 1, settled: 0 }, name);
    assert.ok(has(repo, 'a.bin', body));
    assert.ok(readFileSync(join(repo, '.git', 'index')).equals(index));
    assert.equal(readFileSync(join(repo, '.git', name), 'utf8'), text);
    assert.equal((await lfsDiff(at(repo))).get('a.bin').same, true, '앱은 내용을 견줘 그대로로 봄');
    await readyFiles({ ...at(repo), filters: ['lfs', 'other'] }, { common: join(repo, '.git'), since: Date.now() }); // 던지지 않음
  }
});

test('기록 맞추기의 답은 git 에 적힌 포인터 그대로: 개체를 바꿔 보이게 하는 refs/replace 를 따르지 않음', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(4000) }, plain: { 'evil.txt': 'evil\n' } });
  const index = g(repo, 'ls-files', '-s');
  g(repo, 'replace', '-f', g(repo, 'rev-parse', ':a.bin').trim(), g(repo, 'rev-parse', ':evil.txt').trim());
  assert.equal((await fill(repo)).settled, 1);
  assert.equal(g(repo, 'ls-files', '-s'), index);
});

test('기록 맞추기의 스크립트: 다른 파일로 바뀌었거나(실행 파일·링크) 다른 이름이 더 있으면 쓰지도 실행하게 두지도 않고 던짐', T, async () => {
  const dir = join(BASE, 'script');
  mkdirSync(dir);
  const file = join(dir, 'clean');
  const mine = await ownScript(file, '#!one\n');
  assert.equal((await ownScript(file, '#!two two\n', mine)).ino, mine.ino, '같은 파일을 고쳐 씀(macOS 가 다시 검사하지 않게)');
  await ownScript(file, '#!3\n', mine);
  assert.equal(readFileSync(file, 'utf8'), '#!3\n');
  assert.equal(lstatSync(file).mode & 0o777, 0o700);
  await assert.rejects(ownScript(file, 'x'), '처음은 새로 만들 때만');
  const other = join(dir, 'other');
  copyFileSync('/usr/bin/true', other);
  const was = readFileSync(other);
  linkSync(file, join(dir, 'twin'));
  await assert.rejects(ownScript(file, '#!4\n', mine));
  for (const put of [() => copyFileSync(other, file), () => symlinkSync(other, file), () => linkSync(other, file)]) {
    rmSync(file);
    put();
    await assert.rejects(ownScript(file, '#!4\n', mine));
    assert.ok(readFileSync(other).equals(was), '바뀐 파일에 쓰지 않음');
  }
});

test('풀리지 않은 채 막 꺼낸 다른 필터의 파일(git-crypt 등): 손대지 않으면 git add -A 가 다시 잠가 담지 않음', T, async () => {
  const lock = join(BASE, 'lock.sh');
  writeFileSync(lock, '#!/bin/sh\necho AGAIN\ncat\n', { mode: 0o755 });
  const repo = lfsRepo({ plain: { '.gitattributes': 'secret.txt filter=crypt\n', 'secret.txt': 'LOCKED\n' } });
  const index = g(repo, 'ls-files', '-s');
  lfsSetup({ extra: `[filter "crypt"]\n\tclean = '${lock}'\n\tsmudge = cat\n\trequired = true\n` });
  const env = guardEnv(process.env, ['crypt']);
  rmSync(join(repo, 'secret.txt'));
  execFileSync('git', ['checkout-index', '-f', '-u', 'secret.txt'], { cwd: repo, env });
  await steadyIndex({ cwd: repo, env }, Date.now());
  assert.ok(rows(repo).includes('A  secret.txt'));
  g(repo, 'add', '-A');
  assert.equal(g(repo, 'ls-files', '-s'), index);
});

test('견주기: 고친 것은 크기가 같아도 바뀐 것, 고친 때만 바뀐 것은 그대로, 실행 권한이 바뀌면 바뀐 것, 지운 것도 나옴', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(4000), 'b.bin': bytes(4000), 'c.bin': bytes(4000), 'd.bin': bytes(4000), 'e.bin': bytes(4000) } });
  assert.equal((await fill(repo)).settled, 5);
  writeFileSync(join(repo, 'a.bin'), bytes(4000));
  utimesSync(join(repo, 'b.bin'), 1e9, 1e9);
  chmodSync(join(repo, 'c.bin'), 0o755);
  rmSync(join(repo, 'd.bin'));
  rmSync(join(repo, 'e.bin'));
  symlinkSync('b.bin', join(repo, 'e.bin'));
  assert.deepEqual(changed(await lfsDiff(at(repo))), ['a.bin', 'c.bin', 'd.bin', 'e.bin']);
  // 고친 뒤 고친 때를 되돌려 놓아도 알아봄(기억은 상태가 바뀐 때까지 봐요)
  const b = join(repo, 'b.bin');
  const body = readFileSync(b);
  assert.equal(await samePointer(b, parsePointer(Buffer.from(pointer(body)))), true);
  writeFileSync(b, bytes(4000));
  utimesSync(b, 1e9, 1e9);
  assert.equal(await samePointer(b, parsePointer(Buffer.from(pointer(body)))), false);
});

test('개체가 없거나 깨진 것(내용·크기 다름, 링크)은 포인터 그대로 두고 나머지만 채움', T, async () => {
  const big = { 'good.bin': bytes(4000), 'gone.bin': bytes(4001), 'bad.bin': bytes(4002), 'short.bin': bytes(4003), 'link.bin': bytes(4004) };
  const repo = lfsRepo({ big });
  const of = (name) => objectAt(join(repo, '.git', 'lfs'), big[name]);
  rmSync(of('gone.bin'));
  writeFileSync(of('bad.bin'), bytes(4002));
  writeFileSync(of('short.bin'), 'x');
  renameSync(of('link.bin'), join(BASE, 'moved'));
  symlinkSync(join(BASE, 'moved'), of('link.bin'));
  assert.deepEqual(await fill(repo), { total: 5, filled: 1, settled: 1 });
  for (const [name, body] of Object.entries(big)) assert.ok(has(repo, name, name === 'good.bin' ? body : pointer(body)), name);
  assert.deepEqual(changed(await lfsDiff(at(repo))), [], '포인터로 남은 것도 바뀐 것이 아님');
  // 사람이나 에이전트가 나중에 받아 오면(git lfs pull) 그대로인 것으로 봄
  writeFileSync(join(repo, 'gone.bin'), big['gone.bin']);
  assert.deepEqual(changed(await lfsDiff(at(repo))), []);
});

test('lfs.storage 를 바꾼 저장소: 절대 경로와 공통 git 폴더 안의 상대 경로', T, async () => {
  for (const [set, dir] of [[join(BASE, 'my store'), join(BASE, 'my store')], ['other/lfs', '']]) {
    const body = bytes(2000);
    const repo = lfsRepo({ big: { 'a.bin': body }, store: dir || join(BASE, 'tmp-store') });
    if (!dir) { rmSync(join(repo, '.git', set), { recursive: true, force: true }); write(join(repo, '.git', set, 'objects', oidOf(body).slice(0, 2), oidOf(body).slice(2, 4)), oidOf(body), body); }
    lfsSetup({ extra: `[lfs]\n\tstorage = "${set}"\n` });
    assert.deepEqual(await fill(repo), { total: 1, filled: 1, settled: 1 }, set);
    assert.ok(has(repo, 'a.bin', body));
  }
});

test('위 폴더가 링크로 바뀌었으면 밖에 쓰지 않음. 내용이 같은 파일이 여럿이어도, 복제할 수 없어도 채움', T, async () => {
  const body = bytes(3000);
  const repo = lfsRepo({ big: { 'sub/a.bin': body, 'b.bin': body, 'c.bin': body } });
  renameSync(join(repo, 'sub'), join(BASE, 'outside'));
  symlinkSync(join(BASE, 'outside'), join(repo, 'sub'));
  const clone = async () => { throw Object.assign(new Error('x'), { code: 'ENOTSUP' }); };
  assert.deepEqual(await fill(repo, { clone }), { total: 3, filled: 2, settled: 2 });
  assert.equal(readFileSync(join(BASE, 'outside', 'a.bin'), 'utf8'), pointer(body));
  assert.ok(has(repo, 'b.bin', body) && has(repo, 'c.bin', body));
});

test('줄 세기: LFS 파일은 빼고 바이너리 줄로, 속성만 lfs 로 바꾼 보통 파일은 그대로 세어 숨길 수 없음', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(3000), 'b.bin': bytes(3000) }, plain: { 'code.js': '1\n', '한 글.txt': '1\n' } });
  const tree = g(repo, 'write-tree').trim();
  await fill(repo);
  writeFileSync(join(repo, 'a.bin'), 'x\ny\n');
  utimesSync(join(repo, 'b.bin'), 1e9, 1e9);
  writeFileSync(join(repo, 'code.js'), '1\n2\n3\n');
  writeFileSync(join(repo, '한 글.txt'), '1\n2\n');
  writeFileSync(join(repo, '.gitattributes'), '* filter=lfs\n');
  const lfs = await lfsDiff(at(repo), { rev: tree });
  assert.deepEqual([...lfs].map(([name, x]) => [name, !!x.pointer, x.same]).sort(), [['.gitattributes', false, false], ['a.bin', true, false], ['b.bin', true, true], ['code.js', false, false], ['한 글.txt', false, false]]);
  const count = async (spec) => g(repo, 'diff', '--numstat', '-z', tree, ...spec);
  assert.deepEqual((await numstatWithLfs(lfs, count)).split('\0').filter(Boolean).sort(), ['-\t-\ta.bin', '1\t0\t한 글.txt', '1\t1\t.gitattributes', '2\t0\tcode.js']);
  assert.equal(await numstatWithLfs(lfs, async () => null), null);
  assert.equal(countSpecs(new Map()), null, 'LFS 파일이 없으면 하던 대로');
  // 담은 것끼리(--cached): 새 포인터도 LFS 파일로 봄
  write(repo, 'new.bin', pointer(bytes(10)));
  g(repo, 'add', 'new.bin');
  assert.deepEqual([...await lfsDiff(at(repo), { rev: tree, cached: true })].map(([name, x]) => [name, !!x.pointer, x.same]), [['new.bin', true, false]]);
});

test('저장소가 아니면 비어 있고, 시간 안에 답을 듣지 못하면 던짐', T, async () => {
  assert.equal((await lfsDiff({ cwd: BASE, env: guardEnv(process.env) }, { rev: 'HEAD' })).size, 0);
  const repo = lfsRepo({ big: { 'a.bin': bytes(100) } });
  // 아무도 쓰지 않는 파이프를 설정으로 읽게 해, 답하지 않는 git 을 만들어요
  const silent = join(BASE, 'silent.config');
  execFileSync('mkfifo', [silent]);
  await assert.rejects(lfsDiff({ ...at(repo), pre: ['-c', `include.path=${silent}`], timeout: 300 }), (e) => e.code === 'git_unread');
});

test('에이전트가 쓸 수 있는 설정·속성에 명령을 넣어도 채우기와 견주기는 실행하지 않음', T, async () => {
  const body = bytes(4000);
  const repo = lfsRepo({ big: { 'a.bin': body } });
  const pwn = join(BASE, 'PWNED');
  const sh = `sh -c 'touch ${pwn}; cat'`;
  appendFileSync(join(repo, '.git', 'config'), `\n[filter "lfs"]\n\tclean = "${sh}"\n\tsmudge = "${sh}"\n\tprocess = "${sh}"\n\trequired = true\n[lfs "extension.e"]\n\tclean = "${sh}"\n\tsmudge = "${sh}"\n\tpriority = 0\n[lfs "customtransfer.t"]\n\tpath = ${pwn}\n[lfs]\n\tstandalonetransferagent = t\n`);
  write(repo, '.lfsconfig', `[lfs]\n\tstorage = ${BASE}\n[lfs "extension.f"]\n\tsmudge = "${sh}"\n`);
  writeFileSync(join(repo, '.gitattributes'), '* filter=lfs\n');
  assert.deepEqual(await fill(repo), { total: 3, filled: 1, settled: 1 }); // 속성만 lfs 인 보통 파일 둘은 그대로
  assert.ok(has(repo, 'a.bin', body));
  utimesSync(join(repo, 'a.bin'), 1e9, 1e9);
  assert.equal((await lfsDiff(at(repo))).get('a.bin').same, true);
  // 목록을 읽은 뒤 에이전트가 필터를 더한 때(끄지 못한 필터): Seatbelt 가 막아요
  if (process.platform === 'darwin') { utimesSync(join(repo, 'a.bin'), 1e9 + 9, 1e9 + 9); await lfsDiff({ cwd: repo, env: guardEnv(process.env) }).catch(() => {}); }
  assert.equal(existsSync(pwn), false);
  try { g(repo, 'add', '--renormalize', 'a.bin'); } catch { /* cat 은 filter-process 답을 하지 못해 실패로 끝나요 */ }
  assert.equal(existsSync(pwn), true, '대조: 보호 없는 git 은 실행함');
});

// ---------- 변경 사항 창의 담기·빼기·되돌리기

const act = (repo) => ({ ...at(repo), root: repo, filters: ['lfs'], timeout: 60_000 });
const stage = (repo, names, more = {}) => stageLfs(act(repo), { common: join(repo, '.git'), root: repo, names, ...more });
const indexed = (repo, name) => execFileSync('git', ['cat-file', 'blob', `:${name}`], { cwd: repo, encoding: 'utf8', env: guardEnv(process.env) });
const objectOf = (repo, body) => objectAt(join(repo, '.git', 'lfs'), body);
const sizeIn = (repo, name) => Number(/size: (\d+)/.exec(g(repo, 'ls-files', '--debug', '--', name))[1]); // 인덱스에 적힌 크기

test('담기: git 에는 포인터만, 내용은 lfs/objects 에. LFS 를 아는 git 의 git add 와 인덱스가 같고, 담은 뒤에는 어떤 git 이 보아도 담지 않은 변경이 없음', T, async () => {
  const big = { 'a.bin': bytes(4000), 'run.bin': bytes(500) };
  const now = { 'a.bin': bytes(300_000), 'new.bin': bytes(5000), '한글 폴더/새 그림.bin': bytes(700), 'twin.bin': null };
  now['twin.bin'] = now['new.bin'];
  const [repo, twin] = [lfsRepo({ big }), lfsRepo({ big })];
  for (const dir of [repo, twin]) {
    for (const [name, body] of Object.entries(big)) write(dir, name, body);
    for (const [name, body] of Object.entries(now)) write(dir, name, body);
    chmodSync(join(dir, 'run.bin'), 0o755);
  }
  const names = [...Object.keys(now), 'run.bin'];
  assert.deepEqual(await stage(repo, names), []);
  for (const [name, body] of Object.entries({ ...now, 'run.bin': big['run.bin'] })) {
    assert.equal(indexed(repo, name), pointer(body), name);
    assert.ok(readFileSync(objectOf(repo, body)).equals(body), name);
    assert.ok(has(repo, name, body), `${name} 작업 폴더의 파일은 그대로`);
  }
  assert.deepEqual(readdirSync(join(repo, '.git', 'lfs', 'tmp')), [], '임시 파일을 남기지 않음');
  lfsSetup({ config: 'required', program: true });
  g(twin, 'add', ...names);
  const index = g(twin, 'ls-files', '-s');
  assert.equal(g(repo, 'ls-files', '-s'), index);
  writeFileSync(LFS_LOG, '');
  for (const setup of [{ config: 'required', program: true }, { config: 'required' }, {}]) {
    lfsSetup(setup);
    assert.ok(rows(repo).every((l) => /^A  /.test(l)), JSON.stringify(setup));
  }
  assert.equal(readFileSync(LFS_LOG, 'utf8'), '');
});

test('담기: 빈 파일과 이미 포인터인 글은 그대로 담을 것으로 돌려주고, 복제하거나 기록을 맞출 수 없어도, 다시 담아도 담음', T, async () => {
  const repo = lfsRepo();
  const body = bytes(900);
  for (const [name, x] of [['empty.bin', ''], ['pointer.bin', pointer(bytes(10))], ['a.bin', body]]) write(repo, name, x);
  const go = () => stage(repo, ['empty.bin', 'pointer.bin', 'a.bin'], { clone: async () => { throw new Error('x'); } });
  assert.deepEqual(await go(), ['empty.bin', 'pointer.bin']);
  assert.deepEqual(await go(), ['empty.bin', 'pointer.bin'], '이미 담은 것을 다시 담아도 기다리지 않음');
  assert.equal(indexed(repo, 'a.bin'), pointer(body));
  // 저장소의 info/attributes 가 앞서 기록을 맞추지 못해도 담음. 실행 권한을 보지 않는 저장소는 담긴 모드 그대로
  write(join(repo, '.git'), 'info/attributes', '*.bin filter=lfs\n');
  g(repo, 'config', 'core.fileMode', 'false');
  const next = bytes(900);
  write(repo, 'a.bin', next);
  chmodSync(join(repo, 'a.bin'), 0o755);
  await stage(repo, ['a.bin']);
  assert.equal(indexed(repo, 'a.bin'), pointer(next));
  assert.match(g(repo, 'ls-files', '-s', 'a.bin'), /^100644 /);
  assert.ok(readFileSync(objectOf(repo, body)).equals(body));
});

test('담지 않음: 확장 명령이 필요한 저장소, 저장소 설정이 밖을 가리키는 lfs.storage, 개체 폴더나 위 폴더가 링크, 잠긴 인덱스. 인덱스와 밖은 그대로', T, async () => {
  const outside = join(BASE, 'outside-store');
  mkdirSync(outside);
  const tries = {
    'lfs_unable 확장': (repo) => appendFileSync(join(repo, '.git', 'config'), '[lfs "extension.e"]\n\tclean = cat\n'),
    'lfs_unable 저장소의 storage': (repo) => appendFileSync(join(repo, '.git', 'config'), `[lfs]\n\tstorage = ${outside}\n`),
    'lfs_unable 개체 폴더 링크': (repo) => { mkdirSync(join(repo, '.git', 'lfs')); symlinkSync(outside, join(repo, '.git', 'lfs', 'objects')); },
    'lfs_unable lfs 폴더 링크': (repo) => symlinkSync(outside, join(repo, '.git', 'lfs')),
    'lfs_changed 위 폴더 링크': (repo) => { renameSync(join(repo, 'sub'), join(outside, 'sub')); symlinkSync(join(outside, 'sub'), join(repo, 'sub')); },
    'undefined 잠금': (repo) => write(join(repo, '.git'), 'index.lock', ''),
  };
  for (const [what, set] of Object.entries(tries)) {
    const repo = lfsRepo();
    write(repo, 'sub/a.bin', bytes(900));
    set(repo);
    const index = readFileSync(join(repo, '.git', 'index'));
    await assert.rejects(stage(repo, ['sub/a.bin']), (e) => String(e.code) === what.split(' ')[0], what);
    assert.ok(readFileSync(join(repo, '.git', 'index')).equals(index), what);
    assert.deepEqual(readdirSync(outside).filter((n) => n !== 'sub'), [], what);
  }
  // 사용자의 전역 설정이 정한 곳에는 담음
  const repo = lfsRepo();
  const body = bytes(900);
  write(repo, 'a.bin', body);
  lfsSetup({ extra: `[lfs]\n\tstorage = "${join(BASE, 'global store')}"\n` });
  await stage(repo, ['a.bin']);
  assert.ok(readFileSync(objectAt(join(BASE, 'global store'), body)).equals(body));
});

test('뺀 뒤: 인덱스의 크기 칸이 0 으로 남지 않아 git 이 큰 파일을 읽지 않음. 개체와 작업 폴더는 그대로', T, async () => {
  const big = { 'same.bin': bytes(4000), 'edited.bin': bytes(4000), 'gone.bin': bytes(4000), '[a]*.bin': bytes(4000) };
  const repo = lfsRepo({ big });
  const index = g(repo, 'ls-files', '-s');
  const now = { ...big, 'edited.bin': bytes(6000) };
  for (const [name, body] of Object.entries(now)) write(repo, name, body);
  rmSync(join(repo, 'gone.bin'));
  for (const name of Object.keys(big)) g(repo, 'update-index', '--cacheinfo', `100644,${g(repo, 'rev-parse', `:${name}`).trim()},${name}`); // git reset 이 남기는 모습
  assert.equal(sizeIn(repo, 'edited.bin'), 0);
  await unstagedLfs(act(repo), { common: join(repo, '.git'), root: repo, gitDir: join(repo, '.git'), names: Object.keys(big) });
  assert.equal(g(repo, 'ls-files', '-s'), index);
  assert.equal(sizeIn(repo, 'same.bin'), 4000);
  assert.equal(sizeIn(repo, ':(literal)[a]*.bin'), 4000);
  assert.equal(sizeIn(repo, 'edited.bin'), pointer(big['edited.bin']).length);
  for (const [name, body] of Object.entries(now)) if (name !== 'gone.bin') assert.ok(has(repo, name, body), name);
  assert.equal(existsSync(join(repo, 'gone.bin')), false);
});

test('되돌리기: 받아 둔 원본으로. 원본이 없거나 깨졌으면 아무것도 바꾸지 않고 멈춤', T, async () => {
  const big = { 'a.bin': bytes(4000), 'sub/run.bin': bytes(900), 'gone.bin': bytes(800) };
  const repo = lfsRepo({ big });
  chmodSync(join(repo, 'sub/run.bin'), 0o755);
  g(repo, 'add', '.');
  const tree = g(repo, 'write-tree').trim();
  const index = g(repo, 'ls-files', '-s');
  rmSync(objectOf(repo, big['gone.bin']));
  const common = join(repo, '.git');
  const names = ['a.bin', 'sub/run.bin'];
  const plan = () => planLfs(act(repo), { common, rev: tree, names: [...names, 'README.md'] });
  assert.deepEqual((await planLfs(act(repo), { common, rev: tree, names: Object.keys(big) })).missing, ['gone.bin']);
  const restore = async () => { for (const n of names) write(repo, n, pointer(big[n])); chmodSync(join(repo, 'sub/run.bin'), 0o755); }; // git restore 가 하는 일
  const edit = () => { for (const n of names) write(repo, n, 'edited'); };
  edit();
  const { files, missing } = await plan();
  assert.deepEqual([files.map((f) => f.name), missing], [names, []]);
  await restoreLfs(act(repo), { common, root: repo, near: common, files, restore });
  for (const n of names) assert.ok(has(repo, n, big[n]), n);
  assert.equal(lstatSync(join(repo, 'sub/run.bin')).mode & 0o777, 0o755);
  assert.equal(g(repo, 'ls-files', '-s'), index);
  lfsSetup({ config: 'required', program: true });
  assert.ok(rows(repo).every((l) => /^A  /.test(l)), '되돌린 뒤 바뀐 것이 없음');
  edit();
  const before = (await plan()).files;
  writeFileSync(objectOf(repo, big['sub/run.bin']), bytes(900)); // 크기는 같고 내용이 깨짐
  assert.deepEqual([(await plan()).files.map((f) => f.name), (await plan()).missing], [['a.bin'], ['sub/run.bin']]);
  let ran = false;
  await assert.rejects(restoreLfs(act(repo), { common, root: repo, near: common, files: before, restore: async () => { ran = true; } }), (e) => e.code === 'lfs_missing');
  assert.equal(ran, false);
  for (const n of names) assert.ok(has(repo, n, 'edited'), n);
  assert.deepEqual(readdirSync(common).filter((n) => n.startsWith('.ohabout')), []);
});

test('되돌리기: 이름이 CR 로 끝나거나 줄바꿈이 든 파일도 받아 둔 원본을 찾음', T, async () => {
  const big = { 'sub/icon\r': bytes(2000), 'sub/a\nb': bytes(1000), 'sub/plain': bytes(500) };
  const repo = lfsRepo({ big, plain: { 'sub/.gitattributes': '* filter=lfs -text\n.gitattributes -filter\n' } });
  const tree = g(repo, 'write-tree').trim();
  const names = Object.keys(big);
  const { files, missing } = await planLfs(act(repo), { common: join(repo, '.git'), rev: tree, names });
  assert.deepEqual([files.map((f) => [f.name, f.oid]).sort(), missing], [names.map((n) => [n, oidOf(big[n])]).sort(), []]);
});

test('변경 사항 창(아직 커밋이 없는 저장소): LFS 파일은 포인터로 담고, 다른 필터의 파일은 담지도 묶음으로 바꾸지도 않음', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(900) }, plain: { '.gitattributes': '*.bin filter=lfs -text\nsecret* filter=crypt\n', 'secret.txt': 'LOCKED\n' } });
  lfsSetup({ config: 'required', extra: '[filter "crypt"]\n\tclean = no-such-program\n\tsmudge = no-such-program\n\trequired = true\n' });
  const locked = g(repo, 'rev-parse', ':secret.txt');
  const now = { 'a.bin': bytes(5000), 'new.bin': bytes(6000), 'secret.txt': 'PLAIN one\n', 'secret-new.txt': 'PLAIN two\n', 'code.js': '1\n' };
  for (const [name, body] of Object.entries(now)) write(repo, name, body);
  const go = (action, path, more = {}) => reviewAct(repo, { scope: 'uncommitted', action, ...(path ? { path } : {}), ...more });
  const blocked = (e) => e.code === 'review_inert';
  await go('stage', 'new.bin');
  assert.equal(indexed(repo, 'new.bin'), pointer(now['new.bin']));
  await assert.rejects(go('stage', 'secret.txt'), blocked);
  await assert.rejects(go('stage', 'secret-new.txt'), blocked);
  const d = await reviewDiff(repo, { scope: 'uncommitted', path: 'secret.txt' });
  assert.equal(d.whole, true);
  const h = d.parts.find((p) => p.part === 'unstaged').hunks[0];
  await assert.rejects(go('stageHunk', 'secret.txt', { hunk: 0, hash: h.hash }), blocked);
  await assert.rejects(go('revertHunk', 'secret.txt', { hunk: 0, hash: h.hash }), blocked);
  assert.equal((await reviewDiff(repo, { scope: 'uncommitted', path: 'README.md' })).whole, undefined);
  await go('stageAll');
  assert.equal(indexed(repo, 'a.bin'), pointer(now['a.bin']));
  assert.equal(indexed(repo, 'code.js'), '1\n');
  assert.equal(g(repo, 'rev-parse', ':secret.txt'), locked);
  assert.equal(g(repo, 'ls-files', 'secret-new.txt'), '');
  assert.equal(readFileSync(join(repo, 'secret.txt'), 'utf8'), now['secret.txt']);
  const list = (await reviewList(repo, { scope: 'uncommitted' })).files;
  assert.deepEqual(list.filter((f) => f.unstaged).map((f) => f.path).sort(), ['secret-new.txt', 'secret.txt']);
  await assert.rejects(go('stageAll'), blocked, '담을 수 있는 것이 없으면 알려요');
  await go('unstage', 'new.bin');
  assert.equal(g(repo, 'ls-files', 'new.bin'), '');
  assert.ok(has(repo, 'new.bin', now['new.bin']));
});

test('에이전트가 쓸 수 있는 설정·속성에 명령을 넣어도 담기·빼기·되돌리기는 실행하지 않음', T, async () => {
  const body = bytes(4000);
  const repo = lfsRepo({ big: { 'a.bin': body } });
  const pwn = join(BASE, 'PWNED-ACT');
  const sh = `sh -c 'touch ${pwn}; cat'`;
  appendFileSync(join(repo, '.git', 'config'), `\n[filter "lfs"]\n\tclean = "${sh}"\n\tsmudge = "${sh}"\n\tprocess = "${sh}"\n\trequired = true\n[lfs "customtransfer.t"]\n\tpath = ${pwn}\n[lfs]\n\tstandalonetransferagent = t\n[core]\n\tfsmonitor = "touch ${pwn}"\n`);
  write(repo, '.lfsconfig', `[lfs]\n\tstorage = ${BASE}\n[lfs "extension.f"]\n\tclean = "${sh}"\n`);
  write(repo, '.git/hooks/post-index-change', `#!/bin/sh\ntouch ${pwn}\n`);
  chmodSync(join(repo, '.git/hooks/post-index-change'), 0o755);
  const next = bytes(5000);
  write(repo, 'a.bin', next);
  await reviewAct(repo, { scope: 'uncommitted', action: 'stage', path: 'a.bin' });
  assert.equal(indexed(repo, 'a.bin'), pointer(next));
  await unstagedLfs(act(repo), { common: join(repo, '.git'), root: repo, gitDir: join(repo, '.git'), names: ['a.bin'] });
  const { files } = await planLfs(act(repo), { common: join(repo, '.git'), rev: '', names: ['a.bin'] });
  assert.equal(files.length, 1);
  await restoreLfs(act(repo), { common: join(repo, '.git'), root: repo, near: join(repo, '.git'), files, restore: async () => write(repo, 'a.bin', pointer(next)) });
  assert.ok(has(repo, 'a.bin', next));
  assert.equal(existsSync(pwn), false);
  try { g(repo, 'add', '--renormalize', 'a.bin'); } catch { /* 필터의 답이 규격과 달라 실패로 끝나요 */ }
  assert.equal(existsSync(pwn), true, '대조: 보호 없는 git 은 실행함');
});

test('기록 맞추기: 다른 git 이 먼저 맞춘 파일은 git 이 필터를 부르지 않음. 오래 기다리지 않고 끝내며 인덱스와 잠금은 그대로', T, async () => {
  const big = { 'a.bin': bytes(4000) };
  const repo = lfsRepo({ big });
  assert.equal((await fill(repo)).settled, 1); // 이미 맞은 파일
  await new Promise((next) => { setTimeout(next, 1100); });
  const sha = g(repo, 'rev-parse', ':a.bin').trim();
  const index = readFileSync(join(repo, '.git/index'));
  const dir = mkdtempSync(join(BASE, 'feed-'));
  const from = Date.now();
  const got = await feed({ ...act(repo), timeout: 60_000 }, { script: join(dir, 'clean'), git: gitPath(), files: [{ name: 'a.bin', oid: oidOf(big['a.bin']), size: 4000, sha }], until: Date.now() + 30_000 });
  assert.equal(got.drop?.name, 'a.bin');
  assert.ok(Date.now() - from < 15_000);
  assert.equal(existsSync(join(repo, '.git/index.lock')), false);
  assert.ok(readFileSync(join(repo, '.git/index')).equals(index));
});

test('기록 맞추기: 추적 사건을 내지 않는 git 이면 5초 안에 그만두고 잠금을 남기지 않음', T, async () => {
  const big = { 'a.bin': bytes(4000) };
  const repo = lfsRepo({ big });
  write(repo, 'a.bin', big['a.bin']);
  utimesSync(join(repo, 'a.bin'), new Date(Date.now() - 5000), new Date(Date.now() - 5000));
  const from = Date.now();
  const got = await feed({ ...act(repo), timeout: 60_000 }, { script: join(mkdtempSync(join(BASE, 'feed-')), 'clean'), git: gitPath(), files: [{ name: 'a.bin', oid: oidOf(big['a.bin']), size: 4000, sha: g(repo, 'rev-parse', ':a.bin').trim() }], until: Date.now() + 30_000, trace: '0' });
  assert.deepEqual([got.n, got.mute, got.drop?.name], [0, true, 'a.bin']);
  assert.ok(Date.now() - from < 10_000, `${Date.now() - from}`);
  assert.equal(existsSync(join(repo, '.git/index.lock')), false);
});

test('기록 맞추기: 속성은 맞출 파일에만 걸려, 같은 초에 쓰인 다른 파일의 기록은 그대로. 이름에 무늬 글자가 있어도 그 파일만', T, async () => {
  const names = ['a b.bin', '!x.bin', '#y.bin', '"q".bin', 'st*r.bin', 'b[1].bin', 'back\\s.bin', 'new\nline.bin', ' lead.bin', '한글.bin', 'q?.bin', 'dir [x]/in*.bin'];
  const big = Object.fromEntries(names.map((n) => [n, bytes(3000)]));
  const none = { 'stXr.bin': pointer(bytes(3000)), 'b1.bin': pointer(bytes(3000)), 'qq.bin': pointer(bytes(3000)) }; // 원본이 없는 것
  await new Promise((next) => { setTimeout(next, 1005 - (Date.now() % 1000)); });
  const repo = lfsRepo({ big, plain: { ...none, 'k.txt': 'k\n' } });
  assert.deepEqual(await fill(repo), { total: names.length + 3, filled: names.length, settled: names.length });
  assert.deepEqual([...Object.keys(none), 'k.txt', 'README.md'].filter((n) => sizeIn(repo, n) === 0), []);
});
