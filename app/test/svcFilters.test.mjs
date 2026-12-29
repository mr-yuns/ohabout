// 서비스 봇의 git 이 돌릴 수 없는 필터의 파일(serviceBots/botFilters.mjs). 봇의 git 은 시스템 설정을 읽지 않아(GIT_CONFIG_NOSYSTEM), 필터가 거기에만 있으면
// git add 가 내용을 그대로 담아요. 여기서는 커밋 없이 인덱스로만 봐요. 열기부터 커밋까지 이은 시험은 svcFiltersRun.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { holdFiltered, sentFiltered, stageRest, undoneFilters, wantedFilters, workingFilters } from '../electron/serviceBots/botFilters.mjs';
import { readCommits, stagedFiles } from '../electron/serviceBots/gitBlobs.mjs';
import { botGit, configSnapshot, finishWorktree, openWorktree, runTool, svcGit, worktreeProblem } from '../electron/serviceBots/worktree.mjs';
import { guardEnv } from '../electron/workspaceGit.mjs';
import { BASE, LFS_LOG, bytes, g, lfsRepo, lfsSetup, objectAt, pointer, write } from './fixtures/lfsRepo.mjs';
import { sealFilter } from './fixtures/locked.mjs';

const T = { timeout: 60_000 };
const FILTERS = '^filter\\.';
const run = svcGit();
/** filters: 사람의 git 이 돌리는(시스템 설정까지 읽은) 필터 이름들, undone: 그 가운데 꺼낼 때 내용을 되돌리는 것 */
const place = async (repo, filters, undone) => ({ working: workingFilters(await run(['config', '-z', '--get-regexp', FILTERS], { cwd: repo }).catch(() => '')), wanted: new Set(filters), undone: new Set(undone), bot: botGit({ cwd: repo }, join(repo, '.git')) });
/** 봇이 끝낼 때 하는 것 */
async function finish(repo, { filters = ['lfs', 'crypt'], undone = filters, base = g(repo, 'write-tree').trim(), kind = false } = {}) {
  const out = await holdFiltered({ cwd: repo, filters, env: guardEnv(process.env, filters) }, { common: join(repo, '.git'), base, ...await place(repo, filters, undone) });
  await stageRest(run, out.held, { cwd: repo });
  return { blocked: out.blocked, held: out.held, ...(kind ? { kind: out.kind } : {}) };
}
/** 필터가 시스템 설정에만 있는 Mac 의 에이전트가 부르는 git */
const SYSTEM = join(BASE, 'system.gitconfig');
writeFileSync(SYSTEM, '[filter "crypt"]\n\tclean = sed s/^/X/\n\tsmudge = sed s/^X//\n\trequired = true\n');
const agent = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_SYSTEM: SYSTEM } });
const inIndex = (repo, name) => names(repo).includes(name);
const blob = (repo, name) => g(repo, 'show', `:${name}`);
const names = (repo) => g(repo, 'ls-files').split('\n').filter(Boolean).sort();

test('봇의 git 이 돌릴 수 있는 필터: 빈 명령은 필터가 아니고, process 가 있으면 clean 은 쓰이지 않음', () => {
  const list = (...rows) => rows.map(([k, v]) => (v === undefined ? `${k}\0` : `${k}\n${v}\0`)).join('');
  const got = (...rows) => [...workingFilters(list(...rows))];
  assert.deepEqual(got(['filter.lfs.clean', 'git-lfs clean -- %f'], ['filter.A.b=c.process', 'x'], ['filter.only.smudge', 'x'], ['filter.only.required', 'true']), ['lfs', 'A.b=c']);
  assert.deepEqual(got(['filter.x.clean', 'a'], ['filter.x.clean', '']), [], '마지막 값');
  assert.deepEqual(got(['filter.x.clean', 'a'], ['filter.x.process', '']), []);
  assert.deepEqual(got(['filter.x.clean', '\n'], ['filter.y.clean']), ['x'], '값이 없는 줄');
  assert.deepEqual(got(), []);
});

test('사람의 git 이 돌리려는 필터: 담는 명령이 있거나 required(명령이 없으면 git add 가 실패함). 꺼낼 때만 쓰는 필터는 아님', () => {
  const got = (text) => [...wantedFilters(text)];
  assert.deepEqual(got('filter.a.clean\nx\0filter.b.smudge\nx\0filter.c.required\ntrue\0filter.d.required\nfalse\0filter.e.required\0filter.f.clean\n\0filter.g.process\nx\0'), ['a', 'c', 'e', 'g']);
  assert.deepEqual(got(''), []);
});

test('꺼낼 때 내용을 되돌리는 필터: smudge 나 process 가 있고 cat 이 아님. process 가 있으면 smudge 는 쓰이지 않음', () => {
  const got = (text) => [...undoneFilters(text)];
  assert.deepEqual(got('filter.a.smudge\nx\0filter.b.clean\nx\0filter.c.smudge\ncat\0filter.d.smudge\n cat \0filter.e.process\nx\0filter.f.smudge\n\0filter.g.smudge\0filter.h.smudge\ncat x | y\0'), ['a', 'e', 'h']);
  assert.deepEqual(got('filter.a.smudge\nx\0filter.a.process\n\0filter.b.smudge\nx\0filter.b.smudge\ncat\0filter.c.required\ntrue\0'), [], '빈 process, 마지막 값');
  assert.deepEqual(got(''), []);
});

test('LFS 필터가 시스템 설정에만 있음: 고친 것도 새 것도 포인터로 담고 내용은 lfs/objects 에. 나머지는 하던 대로 담음', T, async () => {
  const big = { 'a.bin': bytes(4000), 'gone.bin': bytes(300), 'same.bin': bytes(700) };
  const repo = lfsRepo({ big });
  lfsSetup();
  const base = g(repo, 'write-tree').trim();
  const next = { 'a.bin': bytes(6000), '한글 폴더/새 [것]*.bin': bytes(900), 'staged.bin': bytes(800) };
  for (const [n, b] of Object.entries(next)) write(repo, n, b);
  g(repo, 'add', 'staged.bin'); // git-lfs 를 찾지 못한 에이전트의 git 이 원본째 담아 둔 것
  chmodSync(join(repo, '한글 폴더/새 [것]*.bin'), 0o755);
  rmSync(join(repo, 'gone.bin'));
  write(repo, 'empty.bin', '');
  write(repo, 'code.js', '1\n');
  symlinkSync('README.md', join(repo, 'link.bin'));
  const { blocked, held } = await finish(repo, { base });
  assert.deepEqual(blocked, []);
  assert.deepEqual(held.sort(), Object.keys(next).sort());
  for (const [n, b] of Object.entries(next)) {
    assert.equal(blob(repo, n), pointer(b), n);
    assert.ok(readFileSync(objectAt(join(repo, '.git/lfs'), b)).equals(b), n);
    assert.ok(readFileSync(join(repo, n)).equals(b), `${n}: 작업 폴더는 그대로`);
  }
  assert.match(g(repo, 'ls-files', '-s', '-z', '한글 폴더'), /^100755 /);
  assert.deepEqual(names(repo).filter((n) => !/^"/.test(n)), ['.gitattributes', 'README.md', 'a.bin', 'code.js', 'empty.bin', 'link.bin', 'same.bin', 'staged.bin']);
  assert.equal(blob(repo, 'same.bin'), pointer(big['same.bin']));
  assert.equal(readFileSync(LFS_LOG, 'utf8'), '', 'git-lfs 를 부르지 않음');
});

test('이름에 줄바꿈이나 규칙 글자가 있어도 그 파일만 빼고 담음', T, async () => {
  const repo = lfsRepo();
  lfsSetup();
  const big = { ':(top)x.bin': bytes(400), 'a\nb.bin': bytes(500), '!c.bin': bytes(600) };
  for (const [n, b] of Object.entries(big)) write(repo, n, b);
  write(repo, 'x.txt', 'x\n');
  assert.deepEqual((await finish(repo)).held.sort(), Object.keys(big).sort());
  for (const [n, b] of Object.entries(big)) assert.equal(blob(repo, `./${n}`), pointer(b), JSON.stringify(n));
  assert.equal(blob(repo, 'x.txt'), 'x\n');
});

test('다른 필터(git-crypt 등)를 봇의 git 이 돌릴 수 없으면 그 파일만 빼고 담음. 에이전트가 속성을 지우거나 lfs 로 바꿔도 같음', T, async () => {
  const start = () => {
    const repo = lfsRepo({ big: { 'a.bin': bytes(900) }, plain: { 'sub/.gitattributes': 'secret* filter=crypt\n', 'sub/secret.txt': 'LOCKED\n' } });
    lfsSetup();
    return { repo, base: g(repo, 'write-tree').trim() };
  };
  const cases = {
    '고침': (repo) => write(repo, 'sub/secret.txt', '비밀\n'),
    '새 파일': (repo) => { write(repo, 'sub/secret2.txt', '비밀\n'); return 'sub/secret2.txt'; },
    '속성을 지움': (repo) => { rmSync(join(repo, 'sub/.gitattributes')); write(repo, 'sub/secret.txt', '비밀\n'); },
    'lfs 로 바꿈': (repo) => { write(repo, 'sub/.gitattributes', 'secret* filter=lfs\n'); write(repo, 'sub/secret.txt', '비밀\n'); },
    '속성을 새로 걺': (repo) => { write(repo, '.gitattributes', '*.bin filter=lfs\n*.key filter=crypt\n'); write(repo, 'x.key', '비밀\n'); return 'x.key'; },
  };
  for (const [what, change] of Object.entries(cases)) {
    const { repo, base } = start();
    const next = bytes(1200);
    write(repo, 'a.bin', next);
    write(repo, 'code.js', '1\n');
    const name = change(repo) || 'sub/secret.txt';
    const { blocked, held } = await finish(repo, { base });
    assert.deepEqual([blocked, held.sort()], [[name], ['a.bin', name].sort()], what);
    if (name === 'sub/secret.txt') assert.equal(blob(repo, name), 'LOCKED\n', `${what}: 담긴 것은 그대로`); else assert.ok(!inIndex(repo, name), what);
    assert.equal(readFileSync(join(repo, name), 'utf8'), '비밀\n', `${what}: 디스크의 것은 그대로`);
    assert.deepEqual([blob(repo, 'a.bin'), blob(repo, 'code.js')], [pointer(next), '1\n'], `${what}: 나머지는 담음`);
  }
});

test('에이전트가 스스로 git add 한 것도 봄: 필터를 거치지 못했으면 담긴 데서 빼고 디스크에는 남김', T, async () => {
  const cases = {
    '도구를 설치하지 않음': { filter: 'git-crypt', add: g, filters: [] },
    '시스템 필터, 속성을 지움': { filter: 'crypt', add: agent, drop: true },
    '봇도 도는 필터, 속성을 지움': { filter: 'crypt', add: g, drop: true, config: readFileSync(SYSTEM, 'utf8') },
    '거치지 않고 담음(필터를 끔)': { filter: 'crypt', add: (cwd, ...a) => agent(cwd, '-c', 'filter.crypt.clean=', '-c', 'filter.crypt.required=false', ...a) },
  };
  for (const [what, { filter, add, filters = ['lfs', filter], drop, config = '' }] of Object.entries(cases)) for (const wait of [0, 1100]) {
    const repo = lfsRepo({ plain: { 's/.gitattributes': `* filter=${filter}\n.gitattributes -filter\n`, 's/key.txt': 'OLD\n' } });
    lfsSetup({ extra: config });
    const base = g(repo, 'write-tree').trim();
    if (drop) rmSync(join(repo, 's/.gitattributes'));
    write(repo, 's/key.txt', '비밀\n');
    write(repo, 'code.js', '1\n');
    await new Promise((done) => { setTimeout(done, wait); });
    add(repo, 'add', '-A');
    assert.equal(blob(repo, 's/key.txt'), '비밀\n', `${what}: 시험이 문제를 만드는지`);
    assert.deepEqual((await finish(repo, { base, filters })).blocked, ['s/key.txt'], what);
    assert.ok(!inIndex(repo, 's/key.txt'), what);
    assert.equal(readFileSync(join(repo, 's/key.txt'), 'utf8'), '비밀\n', what);
    assert.equal(blob(repo, 'code.js'), '1\n', what);
  }
});

test('에이전트의 git 이 필터를 거쳐 제대로 담은 것은 쓰고 바로 담았어도 막지 않고, 다시 담지도 않음', T, async () => {
  for (let i = 0; i < 4; i += 1) {
    const repo = lfsRepo({ plain: { 's/.gitattributes': '* filter=crypt\n.gitattributes -filter\n', 's/key.txt': 'Xold\n' } });
    lfsSetup();
    const base = g(repo, 'write-tree').trim();
    await new Promise((done) => { setTimeout(done, 1020 - (Date.now() % 1000)); });
    write(repo, 's/key.txt', '비밀\n');
    agent(repo, 'add', '-A');
    if (i % 2) await run(['status', '--porcelain'], { cwd: repo }); // 봇의 git 이 인덱스를 다시 쓰면 크기를 0 으로 적어요
    assert.deepEqual((await finish(repo, { base })).blocked, []);
    assert.equal(blob(repo, 's/key.txt'), 'X비밀\n');
    write(repo, 's/key.txt', '더 고침\n');
    assert.deepEqual((await finish(repo, { base })).blocked, ['s/key.txt'], '담은 뒤 고치면 막음');
    assert.equal(blob(repo, 's/key.txt'), 'X비밀\n', '제대로 담긴 앞의 것은 그대로');
  }
});

test('봇의 git 도 도는 필터: 속성을 지우거나 바꾸면 막고, 어느 설정에도 없는 필터의 속성을 지운 것은 막지 않음', T, async () => {
  const crypt = readFileSync(SYSTEM, 'utf8');
  for (const [filter, attributes, config, stop] of [['crypt', null, crypt, true], ['crypt', '# 없음\n', crypt, true], ['nbstripout', null, '', false]]) {
    const repo = lfsRepo({ plain: { 's/.gitattributes': `key* filter=${filter}\n`, 's/key.txt': 'OLD\n' } });
    lfsSetup({ extra: config });
    const base = g(repo, 'write-tree').trim();
    if (attributes === null) rmSync(join(repo, 's/.gitattributes')); else write(repo, 's/.gitattributes', attributes);
    write(repo, 's/key.txt', 'new\n');
    assert.deepEqual((await finish(repo, { base, filters: config ? ['crypt'] : [] })).blocked, stop ? ['s/key.txt'] : [], `${filter} ${attributes}`);
    assert.equal(blob(repo, 's/key.txt'), stop ? 'OLD\n' : 'new\n');
  }
});

test('속성을 뺀 때: 다듬기만 하는 필터(nbstripout 등)면 부탁대로 커밋하고, 내용을 되돌리는 필터면 커밋하되 push 전에 묻고, 암호화 도구의 이름이면 막음. 커밋 전과 올리기 전 모두', T, async () => {
  const conf = (name, more) => `[filter "${name}"]\n\tclean = sed s/^/X/\n${more}`;
  const [cat, back] = ['\tsmudge = cat\n\trequired = true\n', '\tsmudge = sed s/^X//\n'];
  for (const [filter, more, stop, ask] of [['nbstripout', '', false], ['nbstripout', cat, false], ['indent', back, false, true], ['git-crypt', cat, true]]) {
    for (const system of [true, false]) for (const to of [null, 's/.gitattributes -filter\n']) { // 시스템 설정에만 있거나 봇의 git 도 읽음
      const what = `${filter} ${more} ${system} ${to}`;
      const start = () => {
        const repo = lfsRepo({ plain: { 's/.gitattributes': `key* filter=${filter}\n`, 's/key.txt': 'OLD\n' } });
        lfsSetup({ extra: system ? '' : conf(filter, more) });
        return [repo, g(repo, 'write-tree').trim()];
      };
      const undone = [...undoneFilters(more.includes('sed') ? `filter.${filter}.smudge\nsed\0` : '')];
      const [repo, base] = start();
      if (to === null) rmSync(join(repo, 's/.gitattributes')); else write(repo, 's/.gitattributes', to);
      write(repo, 's/key.txt', 'new\n');
      assert.deepEqual((await finish(repo, { base, filters: [filter], undone })).blocked, stop ? ['s/key.txt'] : [], what);
      assert.equal(blob(repo, 's/key.txt'), stop ? 'OLD\n' : 'new\n', what);
      const steps = [put('s/.gitattributes', to), put('s/key.txt', 'new\n')];
      const out = await sent(...start(), steps, [filter], undone);
      assert.deepEqual([out.blocked, out.unsure, out.secret], [stop ? ['s/key.txt'] : [], ask ? ['s/key.txt'] : [], false], `올리기 전: ${what}`);
    }
  }
  // 속성이 그대로면 다듬기만 하는 필터라도: 시스템 설정에만 있어 봇이 돌리지 못하면 사람의 git 과 다르게 담기므로 빼요
  const repo = lfsRepo({ plain: { 's/.gitattributes': 'key* filter=nbstripout\n', 's/key.txt': 'OLD\n' } });
  lfsSetup();
  const base = g(repo, 'write-tree').trim();
  write(repo, 's/key.txt', 'new\n');
  assert.deepEqual(await finish(repo, { base, filters: ['nbstripout'], undone: [], kind: true }), { blocked: ['s/key.txt'], held: ['s/key.txt'], kind: 'other' });
});

test('막은 까닭: 암호화 도구(lock, 섞였어도 먼저), 큰 파일(lfs), 그 밖이거나 섞였으면 other', T, async () => {
  const attrs = 'secret* filter=git-crypt\n*.note filter=indent\n*.raw filter=lfs\n';
  const start = () => {
    const repo = lfsRepo({ plain: { 'x/.gitattributes': attrs, 'x/secret': 'L\n' } });
    lfsSetup();
    g(repo, 'config', 'lfs.extension.x.clean', 'cat'); // LFS 파일을 포인터로 담을 수 없음
    return [repo, g(repo, 'write-tree').trim()];
  };
  const toLfs = (repo) => { write(repo, 'x/.gitattributes', 'secret* filter=lfs\n'); write(repo, 'x/secret', '비밀\n'); };
  const cases = [[['x/secret'], 'lock'], [['x/a.raw'], 'lfs'], [['x/a.note'], 'other'], [['x/secret', 'x/secret2'], 'lock'], [['x/a.raw', 'x/secret'], 'lock'], [['x/a.raw', 'x/a.note'], 'other'], [[], ''], [toLfs, 'lock']];
  for (const [files, kind] of cases) {
    const change = typeof files === 'function' ? files : (repo) => { for (const n of files) write(repo, n, '새 것\n'); };
    const [repo, base] = start();
    change(repo);
    assert.equal((await finish(repo, { base, filters: ['lfs', 'indent'], kind: true })).kind, kind, `${files}`);
    const step = (r) => { change(r); g(r, 'add', '-A'); };
    if (!files.includes?.('x/a.note')) assert.equal((await sent(...start(), [step], ['lfs', 'indent'])).kind, kind, `올리기 전: ${files}`);
  }
});

test('풀지 않은(잠긴 모양의) 파일을 옮기거나 새로 둔 것은 도구가 없어도 막지 않음', T, async () => {
  const locked = Buffer.concat([Buffer.from('\0GITCRYPT\0'), bytes(50)]);
  const repo = lfsRepo({ plain: { 's/.gitattributes': '* filter=git-crypt\n.gitattributes -filter\n', 's/key.txt': locked, 's/b.txt': locked } });
  lfsSetup();
  const base = g(repo, 'write-tree').trim();
  renameSync(join(repo, 's/key.txt'), join(repo, 's/moved.txt'));
  renameSync(join(repo, 's/b.txt'), join(repo, 'b.txt'));
  g(repo, 'add', 'b.txt');
  write(repo, 's/new.txt', Buffer.concat([Buffer.from('\0GITCRYPT\0'), bytes(70)]));
  write(repo, 's/empty.txt', '');
  g(repo, 'add', 's/empty.txt');
  assert.deepEqual((await finish(repo, { base, filters: [] })).blocked, []);
  for (const n of ['s/moved.txt', 'b.txt', 's/new.txt']) assert.ok(inIndex(repo, n), n);
});

test('LFS 파일 하나를 담지 못해도 나머지 LFS 파일은 담음', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(500) } });
  lfsSetup();
  const base = g(repo, 'write-tree').trim();
  const ok = bytes(1500);
  write(repo, 'a.bin', ok);
  write(repo, 'no.bin', bytes(700));
  chmodSync(join(repo, 'no.bin'), 0);
  try {
    assert.deepEqual((await finish(repo, { base })).blocked, ['no.bin']);
    assert.equal(blob(repo, 'a.bin'), pointer(ok));
    assert.ok(!inIndex(repo, 'no.bin'));
  } finally { chmodSync(join(repo, 'no.bin'), 0o644); }
});

// ---------- 올리기 전: 커밋마다 담긴 것. 여기서는 커밋 대신 인덱스의 트리로 같은 줄을 만들어요(진짜 커밋은 svcFiltersRun.test.mjs)

test('git log 의 글을 커밋과 파일로 읽음: 합친 커밋, 지운 것, 줄바꿈이 든 이름', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(40));
  const z = '0'.repeat(40);
  assert.deepEqual(readCommits([`commit:${a} ${b}`, `\n:100644 100755 ${b} ${c} M`, 'x\ny', `:100644 000000 ${b} ${z} D`, 'commit:x', '', `commit:${c} ${a} ${b}`, `\n::100644 100644 100600 ${a} ${b} ${c} MM`, 'm', `commit:${b} `]), [
    { id: a, parents: [b], files: [{ name: 'x\ny', kind: 'M', mode: '100755', sha: c, from: { mode: '100644', sha: b } }, { name: 'commit:x', kind: 'D', mode: '000000', sha: z, from: { mode: '100644', sha: b } }] },
    { id: c, parents: [a, b], files: [{ name: 'm', kind: 'MM', mode: '100600', sha: c, from: { mode: '100644', sha: a } }] },
    { id: b, parents: [], files: [] },
  ]);
});

/** 차례로 한 일(steps: 저장소를 고치고 담는 함수들)마다 커밋 하나로 본 답 */
async function sent(repo, base, steps, filters, undone = filters) {
  const at = { cwd: repo, filters, env: guardEnv(process.env, filters) };
  const commits = [];
  let last = base;
  for (const step of steps) {
    step(repo);
    const id = g(repo, 'write-tree').trim();
    const rows = g(repo, 'diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', last, id).split('\0').slice(0, -1);
    commits.push(...readCommits([`commit:${id} ${last}`, ...rows]));
    last = id;
  }
  return sentFiltered(at, { base, ...await place(repo, filters, undone), heads: ['HEAD'], list: async () => commits, unsent: async () => [] });
}
const put = (name, body, add = g) => (repo) => { if (body === null) rmSync(join(repo, name)); else write(repo, name, body); add(repo, 'add', '-A'); };

test('올리기 전: 에이전트가 스스로 한 커밋도 같은 규칙으로 봄. 중간 커밋에만 있던 것도', T, async () => {
  const start = (filter, extra = '') => {
    const repo = lfsRepo({ plain: { 's/.gitattributes': `* filter=${filter}\n.gitattributes -filter\n`, 's/key.txt': 'OLD\n' } });
    lfsSetup({ extra });
    return [repo, g(repo, 'write-tree').trim()];
  };
  const none = { blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false };
  const key = 's/key.txt';
  // 도구가 없는 Mac: 마지막에 처음 것으로 되돌렸어도 중간 커밋의 것이 올라가요
  assert.deepEqual((await sent(...start('git-crypt'), [put(key, '비밀\n'), put(key, 'OLD\n')], [])).blocked, [key]);
  // 시스템 필터로 제대로 커밋한 것은 괜찮고, 속성을 지운 뒤의 것은 아님. 뒤에 속성을 되돌려도 같아요
  assert.deepEqual(await sent(...start('crypt'), [put(key, '비밀\n', agent), put('code.js', '1\n', agent)], ['crypt']), none);
  const attributes = '* filter=crypt\n.gitattributes -filter\n';
  assert.deepEqual((await sent(...start('crypt'), [put('s/.gitattributes', null, agent), put(key, '비밀\n', agent), put('s/.gitattributes', attributes, agent)], ['crypt'])).blocked, [key]);
  // 봇도 도는 필터
  assert.deepEqual(await sent(...start('crypt', readFileSync(SYSTEM, 'utf8')), [put(key, '비밀\n')], ['crypt']), none);
  assert.deepEqual((await sent(...start('crypt', readFileSync(SYSTEM, 'utf8')), [put('s/.gitattributes', '# 없음\n'), put(key, '비밀\n')], ['crypt'])).blocked, [key]);
  // 설치하지 않은 nbstripout, 손대지 않은 필터 파일, 지운 것, 실행 권한만 바꾼 것
  assert.deepEqual(await sent(...start('nbstripout'), [put(key, 'new\n')], []), none);
  assert.deepEqual(await sent(...start('git-crypt'), [(repo) => { chmodSync(join(repo, key), 0o755); g(repo, 'add', '-A'); }, put(key, null)], []), none);
  assert.deepEqual(await sent(...start('git-crypt'), [put('code.js', '1\n')], []), none);
  assert.deepEqual(await sent(...start('git-crypt'), [], []), none);
});

test('올리기 전: LFS 는 커밋된 것이 포인터인지, 올릴 원본이 있는지', T, async () => {
  const start = () => { const repo = lfsRepo({ big: { 'a.bin': bytes(500) }, plain: { 'raw.txt': 'raw\n' } }); lfsSetup(); return [repo, g(repo, 'write-tree').trim()]; };
  const [b, name] = [bytes(900), 'b.bin'];
  assert.deepEqual(await sent(...start(), [put(name, pointer(b))], ['lfs']), { blocked: [], kind: '', lfs: true, moved: [], unsure: [], secret: false });
  assert.deepEqual((await sent(...start(), [put(name, b), put(name, pointer(b))], ['lfs'])).blocked, [name], '중간 커밋에 원본');
  assert.deepEqual(await sent(...start(), [put('.gitattributes', '*.bin filter=lfs\n*.txt filter=lfs\n')], ['lfs']), { blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false }, '속성만 바꾼 것');
  assert.deepEqual(await sent(...start(), [(repo) => { renameSync(join(repo, 'a.bin'), join(repo, 'c.bin')); g(repo, 'add', '-A'); }, put('empty.bin', '')], ['lfs']), { blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false }, '이미 있던 개체');
  assert.deepEqual((await sent(...start(), [put('.gitattributes', ''), put('a.bin', bytes(800))], ['lfs'])).blocked, ['a.bin'], '봇의 git 이 LFS 를 모르는데 속성을 지움');
});

test('올리기 전: 잠긴 파일을 지우고 필터 없는 새 파일을 만들었으면 그 이름을 알려 줌', T, async () => {
  const start = (filter) => { const repo = lfsRepo({ plain: { 's/.gitattributes': `* filter=${filter}\n.gitattributes -filter\n`, 's/key.txt': 'OLD\n' } }); lfsSetup({ extra: sealFilter(filter) }); return [repo, g(repo, 'write-tree').trim()]; };
  const out = (repo) => { write(repo, 's/key.txt', '비밀\n'); renameSync(join(repo, 's/key.txt'), join(repo, 'key.txt')); write(repo, 's/new.txt', '1\n'); g(repo, 'add', '-A'); };
  assert.deepEqual(await sent(...start('git-crypt'), [out], ['git-crypt']), { blocked: [], kind: '', lfs: false, moved: ['key.txt'], unsure: [], secret: false });
  assert.deepEqual((await sent(...start('nbstripout'), [out], ['nbstripout'], [])).moved, [], '다듬기만 하는 필터');
  assert.deepEqual((await sent(...start('git-crypt'), [put('new.txt', '1\n')], ['git-crypt'])).moved, [], '지운 것이 없음');
});

test('필터가 어느 설정에도 없으면(설치하지 않음): 사람의 git 처럼 그대로 담음. 이름이 암호화 도구의 것이면 멈춤', T, async () => {
  const start = (filter, more = '') => {
    const repo = lfsRepo({ plain: { 'x/.gitattributes': `*.ipynb filter=${filter}\n${more}`, 'x/a.ipynb': 'old\n' } });
    lfsSetup();
    return { repo, base: g(repo, 'write-tree').trim() };
  };
  for (const filter of ['nbstripout', 'indent', 'cryptic', 'my-git-crypt', 'agenda']) {
    const { repo, base } = start(filter);
    write(repo, 'x/a.ipynb', 'new\n');
    assert.deepEqual(await finish(repo, { base, filters: ['lfs'] }), { blocked: [], held: [] }, filter);
    assert.equal(blob(repo, 'x/a.ipynb'), 'new\n', filter);
    write(repo, 'x/a.ipynb', 'newer\n');
    assert.deepEqual((await finish(repo, { base, filters: ['lfs', filter] })).blocked, ['x/a.ipynb'], `${filter}: 시스템 설정에 있음`);
  }
  for (const filter of ['git-crypt', 'git-crypt-team', 'crypt', 'crypt-super', 'age', 'git-age', 'git-agecrypt', 'git-conceal', 'strongbox', 'encrypt', 'nerps', 'sops', 'git-sops', 'gpg', 'openssl', 'vault']) {
    const { repo, base } = start(filter);
    write(repo, 'x/a.ipynb', 'new\n');
    assert.deepEqual(await finish(repo, { base, filters: [] }), { blocked: ['x/a.ipynb'], held: ['x/a.ipynb'] }, filter);
    assert.equal(g(repo, 'write-tree').trim(), base, filter);
  }
});

test('막은 파일의 이름을 모두 돌려줌: 손대지 않은 것과 다른 까닭의 파일은 빼고', T, async () => {
  const repo = lfsRepo({ plain: { 'x/.gitattributes': 'secret* filter=crypt\n*.ipynb filter=nbstripout\n', 'x/secret-same': 'L\n' } });
  lfsSetup();
  const base = g(repo, 'write-tree').trim();
  for (const n of ['x/secret-1', 'x/secret-2', 'x/n.ipynb', 'code.js', 'big.bin']) write(repo, n, '1\n');
  assert.deepEqual((await finish(repo, { base, filters: ['lfs'] })).blocked.sort(), ['x/secret-1', 'x/secret-2']);
});

test('손대지 않은 것·지운 것·다른 파일의 변경은 다른 필터가 있어도 멈추지 않음', T, async () => {
  const repo = lfsRepo({ plain: { 'x/.gitattributes': 'secret* filter=crypt\nplain* -filter\nset* filter\n', 'x/secret.txt': 'LOCKED\n', 'x/secret-old.txt': 'LOCKED\n' } });
  lfsSetup();
  rmSync(join(repo, 'x/secret-old.txt'));
  for (const n of ['x/plain.txt', 'x/set.txt', 'code.js']) write(repo, n, '1\n');
  assert.deepEqual(await finish(repo), { blocked: [], held: [] });
  assert.deepEqual(names(repo), ['.gitattributes', 'README.md', 'code.js', 'x/.gitattributes', 'x/plain.txt', 'x/secret.txt', 'x/set.txt']);
});

test('봇의 git 이 돌릴 수 있는 필터(전역 설정)는 하던 대로 git 에 맡김', T, async () => {
  const repo = lfsRepo({ plain: { 'x/.gitattributes': 'secret* filter=crypt\n' } });
  lfsSetup({ config: 'required', program: true, extra: '[filter "crypt"]\n\tclean = tr a-z A-Z\n\trequired = true\n' });
  const big = bytes(2000);
  write(repo, 'a.bin', big);
  write(repo, 'x/secret.txt', 'abc\n');
  assert.deepEqual(await finish(repo), { blocked: [], held: [] });
  assert.equal(blob(repo, 'a.bin'), pointer(big));
  assert.equal(blob(repo, 'x/secret.txt'), 'ABC\n');
  assert.match(readFileSync(LFS_LOG, 'utf8'), /\S/, 'git-lfs 가 담음');
});

test('LFS 를 포인터로 담을 수 없으면 그 파일을 뺌: 확장 명령이 필요한 저장소, 밖을 가리키는 lfs.storage, lfs 가 어느 설정에도 없음, 에이전트가 LFS 를 뺌', T, async () => {
  const out = join(BASE, 'bot outside');
  const cases = {
    '확장': (repo) => g(repo, 'config', 'lfs.extension.x.clean', 'cat'),
    '밖': (repo) => g(repo, 'config', 'lfs.storage', out),
    '설정 없음': () => ({ filters: [] }),
    '뺌': (repo) => { write(repo, '.gitattributes', ''); },
  };
  for (const [what, change] of Object.entries(cases)) {
    const repo = lfsRepo({ big: { 'a.bin': bytes(500) } });
    lfsSetup();
    const base = g(repo, 'write-tree').trim();
    write(repo, 'a.bin', bytes(1500));
    const more = change(repo);
    assert.deepEqual(await finish(repo, { base, ...(more?.filters ? more : {}) }), { blocked: ['a.bin'], held: ['a.bin'] }, what);
    assert.equal(g(repo, 'rev-parse', ':a.bin'), g(repo, 'rev-parse', `${base}:a.bin`), what);
  }
  assert.ok(!existsSync(out));
});

test('바뀐 이름이나 속성을 git 이 답하지 못하면 담지 않음', T, async () => {
  const repo = lfsRepo({ big: { 'a.bin': bytes(500) } });
  lfsSetup();
  write(repo, 'a.bin', bytes(1500));
  await assert.rejects(holdFiltered({ cwd: BASE, filters: ['lfs'], env: guardEnv(process.env, ['lfs']) }, { common: join(repo, '.git'), base: 'HEAD', working: new Set(), wanted: new Set(), undone: new Set() }));
  await assert.rejects(finish(repo, { base: 'no-such-commit' }));
  assert.ok(!g(repo, 'show', ':a.bin').includes('\0'));
  assert.ok(statSync(join(repo, 'a.bin')).size === 1500);
});

// ---------- 끝내기의 나머지(가짜 git): 설정 스냅숏과 LFS 원본 올리기

const HEAD = 'c'.repeat(40);
/** 커밋까지 가지 않는 worktree. lfs: 실행 전에 본 git-lfs 의 표시, on: git 인자에 이 글이 있으면 그 답 */
function fakeWorktree(on = {}) {
  const top = mkdtempSync(join(BASE, 'wt-'));
  const gitdir = join(top, 'c/worktrees/w'), dir = join(top, 'w');
  mkdirSync(join(gitdir, 'logs'), { recursive: true });
  writeFileSync(join(gitdir, 'logs/HEAD'), `${'a'.repeat(40)} ${HEAD} n <e> 0 +0900\tcommit: x\n`); // 이 폴더에서 만든 커밋
  mkdirSync(join(top, 'c/info'));
  mkdirSync(dir);
  writeFileSync(join(dir, '.git'), `gitdir: ${gitdir}\n`);
  const calls = [];
  const gitRun = async (args) => {
    const a = args.join(' ');
    calls.push(a);
    for (const [k, v] of Object.entries(on)) if (a.includes(k)) { if (v instanceof Error) throw v; return v; }
    if (a.includes('remote get-url')) return 'https://github.com/o/r.git';
    if (a.includes('HEAD^{commit}') || a.endsWith('--quiet refs/heads/ohabout/sb1-r1')) return HEAD;
    if (a.endsWith(`ls-tree -r -z --full-tree ${HEAD}`)) return `100644 blob ${'1'.repeat(40)}\ta.bin\0`;
    return !a.includes('rev-list') ? '' : a.includes('--count') ? '1' : HEAD;
  };
  return { wt: { top: join(top, 'repo'), dir, gitdir, config: '', branch: 'ohabout/sb1-r1', base: 'abc' }, gitRun, calls };
}
/** openWorktree 가 적어 두는 git-lfs 의 표시: 같은 규칙으로 얻게 finishWorktree 를 한 번 불러 견줘요 */
const lfsAt = async (wt, gitRun, env) => {
  const { realpathSync } = await import('node:fs');
  const file = env.PATH.split(':').map((d) => join(d, 'git-lfs')).find((f) => existsSync(f));
  if (!file) return '';
  const real = realpathSync(file), s = statSync(real, { bigint: true });
  return [file, real, s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('|');
};

test('.git/info/attributes 나 LFS 가 보낼 곳을 정하는 설정이 실행 중에 바뀌면 멈춤. git-lfs 가 스스로 적는 것은 아님', T, async () => {
  const { wt, gitRun } = fakeWorktree();
  wt.attributes = '';
  assert.equal(await worktreeProblem(wt, { gitRun }), '');
  writeFileSync(join(wt.gitdir, '../../info/attributes'), '* -filter\n');
  assert.match(await worktreeProblem(wt, { gitRun }), /필터 등.*바뀌었어요/);
  wt.attributes = '* -filter\n';
  assert.equal(await worktreeProblem(wt, { gitRun }), '', '처음부터 있던 것');
  const repo = lfsRepo();
  const snap = () => configSnapshot(run, repo);
  const before = await snap();
  g(repo, 'config', 'lfs.repositoryformatversion', '0');
  g(repo, 'config', 'lfs.https://h.example/o/r.git/info/lfs.access', 'basic');
  g(repo, 'config', 'lfs.https://h.example/o/r.git/info/lfs.locksverify', 'false');
  assert.equal(await snap(), before);
  for (const [k, v] of [['lfs.url', 'https://x.example'], ['lfs.pushurl', 'https://x.example'], ['lfs.customtransfer.x.path', '/x'], ['lfs.standalonetransferagent', 'x'], ['lfs.https://h.example/.access.x', '1'], ['remote.origin.lfsurl', 'https://x.example']]) {
    g(repo, 'config', k, v);
    assert.notEqual(await snap(), before, k);
    g(repo, 'config', '--unset', k);
  }
});

test('LFS 원본을 먼저 올리고 push 함. 올리지 못하면 push 하지 않고 까닭을 바르게 알림', T, async () => {
  lfsSetup({ program: true });
  const env = { ...process.env };
  lfsSetup();
  const filters = { hold: async () => ({ blocked: [], held: [] }), sent: async () => ({ blocked: [], kind: '', lfs: true, moved: [], unsure: [], secret: false }) };
  const go = async ({ on = {}, change = () => {}, tool = async () => '', ...o } = {}) => {
    const { wt, gitRun, calls } = fakeWorktree(on);
    wt.lfs = await lfsAt(wt, gitRun, env);
    change(wt);
    const ran = [];
    const out = await finishWorktree(wt, { title: 't', body: 'b', env, gitRun, filters, tool: async (cmd, args, opts) => { ran.push([cmd.split('/').at(-1), args.join(' '), calls.some((c) => c.includes('push --no-follow-tags')), opts.config]); return tool(cmd, args); }, ...o });
    return { out, ran, pushed: calls.some((c) => c.includes('push --no-follow-tags')) };
  };
  const fine = await go({ on: { '--get-all credential.helper': 'system\tosxkeychain\nsystem\t!evil' } });
  assert.deepEqual(fine.ran.map((r) => r.slice(0, 3)), [['git-lfs', `push origin ${HEAD}`, false], ['gh', fine.ran[1][1], true]]);
  assert.deepEqual(fine.ran[0][3], ['-c', 'credential.helper=osxkeychain']);
  assert.equal(fine.out.pushed, true);
  const cases = [
    ['pushLfs', { tool: async () => { throw new Error('auth'); } }],
    ['lfsNoTool', { change: (wt) => { wt.lfs = ''; } }], // 실행 중에 생김
    ['lfsNoTool', { change: (wt) => { wt.lfs += '1'; } }], // 실행 중에 바뀜
    ['lfsNoTool', { env: { ...process.env } }],
    ['lfsMoved', { change: (wt) => writeFileSync(join(wt.dir, '.lfsconfig'), '[lfs]\n\turl = https://x.example\n') }],
    ['lfsMoved', { on: { 'abc:.lfsconfig': 'a1', [`${HEAD}:.lfsconfig`]: 'b2' } }],
    ['lfsMoved', { on: { ':.lfsconfig': 'a1', 'cat-file blob a1': '[lfs]\n\turl = https://ok.example' }, change: (wt) => writeFileSync(join(wt.dir, '.lfsconfig'), '[lfs]\n\turl = https://x.example\n') }],
  ];
  for (const [code, o] of cases) {
    const { out, ran, pushed } = await go(o);
    assert.deepEqual([out.code, out.pushed, pushed, out.commits, out.pr], [code, false, false, 1, null], code);
    assert.equal(ran.length, code === 'pushLfs' ? 1 : 0, code);
    assert.ok(out.note.includes('ohabout/sb1-r1') && !out.note.includes('로그인'), out.note);
  }
  const same = await go({ on: { ':.lfsconfig': 'a1', 'cat-file blob a1': '[lfs]\n\turl = https://ok.example' }, change: (wt) => writeFileSync(join(wt.dir, '.lfsconfig'), '[lfs]\r\n\turl = https://ok.example\r\n') });
  assert.equal(same.out.pushed, true, '실행 전부터 있던 .lfsconfig');
  const held = await go({ approve: async () => false });
  assert.deepEqual([held.out.code, held.ran.length], ['heldByOwner', 0], '주인이 허용하기 전에는 원본도 올리지 않음');
  assert.equal(await runTool('git', ['config', '--show-scope', '--get', 'credential.helper'], { cwd: BASE, config: ['-c', 'credential.helper=osxkeychain'] }), 'command\tosxkeychain');
});

test('막히거나 확인하지 못하면 push 하지 않고, 지우면 사라질 것이 있으면 작업 폴더를 남기라고 답함', T, async () => {
  const go = async (filters, o = {}) => {
    const { wt, gitRun, calls } = fakeWorktree({ 'status --porcelain': ' M a.key', ...o });
    const asked = [];
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun, tool: async () => 'https://github.com/o/r/pull/1', approve: async (...a) => { asked.push(a); return true; }, filters: { hold: async () => ({ blocked: [], held: [] }), sent: async () => ({ blocked: [], lfs: false, moved: [], unsure: [], secret: false }), ...filters } });
    const place = `${wt.dir.split('/').slice(-2).join('/')}`;
    return { out, place, asked, pushed: calls.some((c) => c.includes('push --no-follow-tags')) };
  };
  const hold = async () => ({ blocked: ['s/a.key'], kind: 'lock', held: ['s/a.key'] });
  const left = await go({ hold });
  assert.deepEqual([left.out.code, left.out.commits, left.out.keepDir, left.pushed, left.asked.length], ['filterLeft', 1, true, false, 0]);
  assert.deepEqual(left.out.params, { branch: 'ohabout/sb1-r1', files: 's/a.key', more: 0, kept: left.place });
  assert.ok(left.out.note.includes(left.place) && left.out.note.includes('s/a.key'), left.out.note);
  const only = await go({ hold }, { 'rev-list': '' });
  assert.deepEqual([only.out.code, only.out.commits, only.out.keepDir], ['filterKept', 0, true]);
  const bad = await go({ sent: async () => ({ blocked: ['s/b.key'], kind: 'lock', lfs: false, moved: [], unsure: [], secret: false }) });
  assert.deepEqual([bad.out.code, bad.out.commits, bad.out.keepDir, bad.pushed], ['filterCommitted', 1, undefined, false]);
  const both = await go({ hold, sent: async () => ({ blocked: ['s/b.key'], kind: 'lock', lfs: false, moved: [], unsure: [], secret: false }) });
  assert.deepEqual([both.out.code, both.out.keepDir, both.out.note.includes(both.place)], ['filterCommitted', true, true]);
  for (const [kind, tail] of [['lfs', 'Lfs'], ['other', 'Other']]) { // 까닭마다 코드가 달라요. 커밋에 걸린 것이 있으면 그 까닭으로
    const held = async () => ({ ...await hold(), kind });
    assert.equal((await go({ hold: held })).out.code, `filterLeft${tail}`);
    assert.equal((await go({ hold: held }, { 'rev-list': '' })).out.code, `filterKept${tail}`);
    assert.equal((await go({ hold, sent: async () => ({ blocked: ['s/b.key'], kind, lfs: false, moved: [], unsure: [], secret: false }) })).out.code, `filterCommitted${tail}`);
  }
  const unsure = await go({ sent: async () => { throw new Error('git'); } });
  assert.deepEqual([unsure.out.code, unsure.out.commits, unsure.pushed, !!unsure.out.error], ['filterUnchecked', 1, false, true]);
  for (const o of [[{ hold: async () => { throw new Error('git'); } }], [{}, { 'add -A': new Error('disk full') }]]) {
    const lost = await go(...o);
    assert.deepEqual([lost.out.code, lost.out.keepDir, lost.pushed, !!lost.out.error], ['keptFolder', true, false, true]);
    assert.ok(lost.out.note.includes(lost.place));
  }
  const moved = await go({ sent: async () => ({ blocked: [], lfs: false, moved: ['key.txt'], unsure: [], secret: false }) });
  assert.deepEqual([moved.asked, moved.pushed], [[[['a.bin'], { moved: ['key.txt'], unsure: [], secret: false }]], true]);
});

test('에이전트가 브랜치에서 떨어져 커밋했는데 올리지 못하거나 허용하지 않으면: 작업 폴더를 남기고 그 자리를 알림. 브랜치에 있으면 폴더를 치움', T, async () => {
  const key = async () => ({ blocked: ['s/b.key'], kind: 'lock', lfs: false, moved: [], unsure: [], secret: false });
  const go = async (on, { yes = true, sent = async () => ({ blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false }) } = {}) => {
    const { wt, gitRun } = fakeWorktree(on);
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun, tool: async () => 'https://github.com/o/r/pull/1', approve: async () => yes, filters: { hold: async () => assert.fail('바뀐 것이 없음'), sent } });
    return [out.code || '', !!out.keepDir, !!out.held, out.note.includes(`${wt.dir.split('/').slice(-2).join('/')}`)];
  };
  // 브랜치를 그 커밋으로 옮길 수도, 새로 만들 수도 없을 때
  const stuck = { 'update-ref': new Error('git'), 'symbolic-ref': new Error('git') };
  const away = { ...stuck, '--quiet refs/heads/ohabout/sb1-r1': 'e'.repeat(40) }, gone = { ...stuck, '--quiet refs/heads/ohabout/sb1-r1': new Error('없음') };
  const fails = { 'push --no-follow-tags': new Error('git') }, alone = { 'remote get-url origin': '' };
  for (const loose of [away, gone]) {
    assert.deepEqual(await go(loose, { yes: false }), ['keptFolder', true, true, true]);
    assert.deepEqual(await go({ ...loose, ...fails }), ['keptFolder', true, false, true]);
    assert.deepEqual(await go({ ...loose, ...alone }), ['keptFolder', true, false, true]);
    assert.deepEqual(await go(loose, { sent: key }), ['keptFolder', true, false, true]);
    assert.deepEqual(await go(loose), ['', false, false, false], '올렸으면 원격에 있음');
  }
  assert.deepEqual(await go({ '--quiet refs/heads/ohabout/sb1-r1': new Error('없음') }, { yes: false }), ['heldByOwner', false, true, false], '브랜치로 남겼으면 폴더는 치움');
  assert.deepEqual(await go({}, { yes: false }), ['heldByOwner', false, true, false]);
  assert.deepEqual(await go(fails), ['pushError', false, false, false]);
  assert.deepEqual(await go(alone), ['noOrigin', false, false, false]);
});

test('브랜치로 남기지 못한 커밋이 필터에 걸렸으면: 작업 폴더의 자리와 함께 걸린 파일의 이름도 알림', T, async () => {
  const { wt, gitRun } = fakeWorktree({ 'update-ref': new Error('git'), 'symbolic-ref': new Error('git'), '--quiet refs/heads/ohabout/sb1-r1': new Error('없음') });
  const blocked = ['s/a.key', 'b', 'c', 'd'];
  const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun, tool: async () => assert.fail('올리지 않음'), approve: async () => true, filters: { hold: async () => assert.fail(), sent: async () => ({ blocked, kind: 'lock', lfs: false, moved: [], unsure: [], secret: false }) } });
  const kept = wt.dir.split('/').slice(-2).join('/');
  assert.deepEqual([out.code, out.keepDir, out.params], ['keptFolder', true, { kept, files: 's/a.key, b, c', more: 1 }]);
  assert.ok(out.note.includes('s/a.key, b, c 외 1개'), out.note);
});

test('앞 시도가 올린 뒤: 적어 둔 PR 이 있으면 설정이 바뀌었어도 그 PR 이 결과이고, 폴더가 없어졌으면 PR 을 만들 수 없는 원격인지 가려 말함', T, async () => {
  const url = 'https://github.com/o/r/pull/7';
  const go = async (did, { on = {}, gone = false, at = {} } = {}) => {
    const { wt, gitRun } = fakeWorktree(on);
    Object.assign(wt, { host: 'github.com', origin: 'https://github.com/o/r.git' }, at);
    if (gone) rmSync(wt.dir, { recursive: true });
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun, tool: async () => assert.fail('다시 만들지 않음'), steps: { did: { push: { head: HEAD, commits: 2, files: 3 }, ...did }, mark() {} } });
    return [out.code || '', out.pr, out.pushed, out.commits];
  };
  const pr = { url, number: 7 }, changed = { config: 'local\0core.sshcommand\nevil\0' };
  assert.deepEqual(await go({ pr }, { on: changed }), ['', pr, true, 2]);
  assert.deepEqual(await go({ pr }, { gone: true }), ['', pr, true, 2]);
  assert.deepEqual(await go({}, { on: changed }), ['prStopped', null, true, 2]);
  const other = { host: 'git.example.com', origin: 'https://git.example.com/o/r.git' };
  assert.deepEqual(await go({}, { gone: true, at: other }), ['noForge', null, true, 2]);
  assert.deepEqual(await go({}, { gone: true }), ['noPrUrl', null, true, 2]);
  assert.deepEqual(await go({}, { gone: true, at: { host: undefined, origin: undefined } }), ['noPrUrl', null, true, 2], '적어 두지 않은 옛 기록');
});

test('확인한 커밋만 올림: 확인·묻기·LFS·push 모두 처음에 정한 해시로. 그사이 브랜치에 더 커밋돼도 상관없음', T, async () => {
  const seen = [];
  const { wt, gitRun, calls } = fakeWorktree();
  let head = HEAD;
  const run2 = async (args, o) => (args.includes('HEAD^{commit}') ? head : gitRun(args, o));
  const filters = { hold: async () => assert.fail('바뀐 것이 없음'), sent: async (heads) => { seen.push(...heads); return { blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false }; } };
  const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun: run2, filters, tool: async () => 'https://github.com/o/r/pull/1', approve: async () => { head = 'd'.repeat(40); return true; } });
  assert.equal(out.pushed, true);
  assert.deepEqual(seen, [HEAD]);
  assert.ok(calls.find((c) => c.includes('push --no-follow-tags')).endsWith(`origin ${HEAD}:refs/heads/ohabout/sb1-r1`));
  assert.ok(calls.some((c) => c.endsWith('branch --set-upstream-to=origin/ohabout/sb1-r1 ohabout/sb1-r1')), '사람이 이어서 쓸 연결');
  const bad = fakeWorktree({ 'HEAD^{commit}': '' });
  const none = await finishWorktree(bad.wt, { title: 't', body: 'b', gitRun: bad.gitRun, filters, tool: async () => '' });
  assert.deepEqual([none.code, bad.calls.some((c) => c.includes('push --no-follow-tags'))], ['pushError', false], '빈 해시로는 올리지 않음');
});

test('git status 가 필터 탓에 실패해도 담기부터 하고, 실패한 필터는 커밋에서도 끔', T, async () => {
  let tries = 0;
  const fail = Object.assign(new Error('git'), { stderr: "error: cannot run x: No such file or directory\nfatal: a.x: clean filter 'x' failed\n" });
  const { wt, gitRun, calls } = fakeWorktree({ 'status --porcelain': fail, 'diff --cached': 'b.js' });
  const seen = [];
  const run2 = async (args, o) => { if (args.includes('add') && (tries += 1) === 1) throw fail; return gitRun(args, o); };
  const filters = { hold: async (broken) => { seen.push([...broken.filters]); return broken.filters.size ? { blocked: ['a.x'], kind: 'other', held: ['a.x'] } : { blocked: [], kind: '', held: [] }; }, sent: async () => ({ blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false }) };
  const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun: run2, filters, tool: async () => '' });
  assert.deepEqual([out.code, out.params.files, out.keepDir, seen], ['filterLeftOther', 'a.x', true, [[], ['x']]]);
  assert.match(calls.find((c) => / commit -m /.test(c)), /-c filter\.x\.clean= -c filter\.x\.process= -c filter\.x\.required=false commit /);
});

test('시스템 설정에만 있는 속성 파일의 자리를 봇의 git 에도 알려 줌', T, async () => {
  for (const [answer, given] of [['system\t/etc/attrs', true], ['global\t/home/attrs', false], ['', false]]) {
    const { wt, gitRun, calls } = fakeWorktree({ '--get core.attributesFile': answer, 'status --porcelain': ' M a', 'diff --cached': 'a' });
    await finishWorktree(wt, { title: 't', body: 'b', gitRun, tool: async () => '', filters: { hold: async () => ({ blocked: [], kind: '', held: [] }), sent: async () => ({ blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false }) } });
    assert.equal(calls.find((c) => / add -A/.test(c)).includes('-c core.attributesFile=/etc/attrs'), given, answer);
  }
});

test('실행 중에 생긴 브랜치 연결: 이름만 가리키면 괜찮고, 폴더일 수 있는 값·PR 의 기준 가지·이상한 이름은 바뀐 것으로 봄', T, async () => {
  const repo = lfsRepo();
  g(repo, 'config', 'remote.origin.url', 'https://github.com/o/r.git');
  g(repo, 'config', 'remote.team/fork.url', 'https://github.com/t/r.git');
  const before = await configSnapshot(run, repo);
  const set = async (k, v) => { g(repo, 'config', k, v); const now = await configSnapshot(run, repo); g(repo, 'config', '--unset', k); return now === before; };
  for (const [k, v, ok] of [
    ['branch.x.remote', 'origin', true], ['branch.한글/가지.remote', 'origin', true], ['branch.x.remote', 'other', true], ['branch.x.remote', '.', true], ['BRANCH.Feature/A.Merge', 'refs/heads/a', true],
    ['branch.x.gh-merge-base', 'main', false], ['branch.x.github-pr-owner-number', 'o#r#1', false],
    ['branch.x.remote', '..', false], ['branch.x.remote', 'team/fork', false], ['branch.x.remote', '/tmp/evil', false],
    ['branch.x.pushRemote', 'origin', false], ['BRANCH.x.PUSHREMOTE', 'origin', false], ['branch.a.remote b.pushRemote', 'origin', false], ['branch.x.merge', 'refs/heads/a\nlocal\tremote.origin.url x', false],
  ]) assert.equal(await set(k, v), ok, `${k} ${v}`);
});

test('이어서 할 때 PR 을 찾기 전에 설정을 견주는 git 에는 자격 증명 도우미를 얹지 않음', T, async () => {
  const { wt, gitRun } = fakeWorktree({ '--get-all credential.helper': 'system\tosxkeychain' });
  const asked = [];
  const run2 = async (args, o) => (args.includes('--get-regexp') ? args.filter((x) => x.startsWith('credential.helper=')).map((x) => `command\t${x.replace('=', ' ')}`).join('\n') : gitRun(args, o));
  const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun: run2, filters: { hold: async () => ({}), sent: async () => ({ blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false }) }, steps: { did: { push: { at: 1, head: HEAD } }, mark() {} }, tool: async (cmd, args) => { asked.push(args.slice(0, 2).join(' ')); return args[1] === 'list' ? '[{"number":7,"url":"https://github.com/o/r/pull/7"}]' : assert.fail('새로 만들지 않아야 함'); } });
  assert.deepEqual([out.pr?.number, asked], [7, ['pr list']]);
});

test('git-lfs 를 지우고 설정만 남은 Mac: 작업 폴더를 열 때 LFS 필터를 끔. git-lfs 가 있거나 LFS 를 쓰지 않으면 그대로', T, async () => {
  const at = async (command, program) => {
    lfsSetup({ program });
    const calls = [];
    const top = mkdtempSync(join(BASE, 'open-'));
    const gitRun = async (args) => { const a = args.join(' '); calls.push(a); if (a.includes('reset --hard')) throw new Error('여기까지'); if (a.includes('--show-toplevel')) return top; if (a.includes('filter\\.lfs')) return command; if (a.includes('refs/heads/')) throw new Error('없음'); return a.includes('HEAD^{commit}') ? HEAD : ''; };
    await assert.rejects(openWorktree({ repo: top, dir: join(top, 'w/1'), branch: 'ohabout/sb1-r1', gitRun }), /여기까지/);
    return calls.find((c) => c.includes('reset --hard')).includes('-c filter.lfs.process= -c filter.lfs.smudge= -c filter.lfs.required=false reset --hard');
  };
  try {
    assert.deepEqual([await at('filter.lfs.process git-lfs filter-process', false), await at('filter.lfs.process git-lfs filter-process', true), await at('', false), await at('filter.lfs.smudge /opt/x/git-lfs smudge -- %f', false)], [true, false, false, false]);
  } finally { lfsSetup(); }
});
