// 암호화 필터를 쓰는 파일은 "이럴 때만 통과"예요(serviceBots/botFilters.mjs): 실행 전 커밋에 있던 그대로이거나, 필터가 정말 돌았거나, 스스로 잠근 새 파일이거나.
// 커밋 대신 인덱스의 트리로 봐요. 앞의 P·Q·R 은 독립 검토(review-lfs8)의 재현, N 은 고치기 전에 지은 모양이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { FILTER_VALUES, holdFiltered, sentFiltered, stageAll, undoneFilters, wantedFilters, workingFilters, nearFilters } from '../electron/serviceBots/botFilters.mjs';
import { readCommits, sweepTrials } from '../electron/serviceBots/gitBlobs.mjs';
import { botGit, svcGit } from '../electron/serviceBots/worktree.mjs';
import { git } from '../electron/taskWorktree.mjs';
import { guardEnv } from '../electron/workspaceGit.mjs';
import { BASE, bytes, g, lfsRepo, lfsSetup, pointer, write } from './fixtures/lfsRepo.mjs';
import { cutFilter, gpgFilter, LOCKED, rotFilter, sealFilter } from './fixtures/locked.mjs';
import { heldTimers } from './support/heldTimers.mjs';
import { until } from './support/until.mjs';

const T = { timeout: 120_000 };
const LIMIT = {}; // 봇의 git 에 더할 옵션
const OVER = 97531; // 봇의 git 에 거는 시간 제한(ms). 기다리지 않고 heldTimers 로 그 일이 된 뒤에 넘겨요
const LATE = { run: () => {} }; // 커밋까지 한 뒤, 확인하기 바로 앞에 할 일(시험의 git 도 인덱스를 다시 견주며 필터를 부를 수 있어요)
const SYSTEM = join(BASE, 'system-locked.gitconfig');
/** 사람·에이전트의 git: 시스템 설정까지 읽음 */
const agent = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_SYSTEM: SYSTEM } });
/** 필터를 끈 에이전트의 git */
const raw = (name) => (cwd, ...args) => agent(cwd, '-c', `filter.${name}.clean=`, '-c', `filter.${name}.process=`, '-c', `filter.${name}.required=false`, ...args);
const tree = (repo) => g(repo, 'write-tree').trim();
const inTree = (repo, name) => { try { return execFileSync('git', ['show', `:./${name}`], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] }).toString('latin1'); } catch { return null; } };

/** attrs: s/.gitattributes, files: 실행 전 커밋의 것(그대로 담김), user·system: 이 Mac 의 전역·시스템 설정 */
function start(attrs, files = {}, { user = '', system = '' } = {}) {
  const repo = lfsRepo({ plain: { 's/.gitattributes': attrs, ...files } });
  const base = tree(repo); // 필터를 정하기 전에: 있던 파일은 적힌 그대로 담겨 있어요
  lfsSetup({ extra: user });
  writeFileSync(SYSTEM, system);
  return [repo, base];
}
/** worktree.mjs filterPlace 와 같게 */
async function place(repo) {
  const none = (e) => (e?.code === 1 ? '' : Promise.reject(e));
  const mine = await svcGit()(FILTER_VALUES, { cwd: repo }).catch(none);
  const all = await git(FILTER_VALUES, { cwd: repo, sandbox: true, env: { ...guardEnv(process.env), GIT_CONFIG_SYSTEM: SYSTEM } }).catch(none);
  const filters = [...new Set([...String(all).matchAll(/(?:^|\0)filter\.([^]*?)\.(?:clean|smudge|process|required)/g)].map((m) => m[1]))];
  return { at: { cwd: repo, filters, env: { ...guardEnv(process.env, filters), GIT_CONFIG_SYSTEM: SYSTEM }, timeout: 60e3 }, working: workingFilters(mine), wanted: wantedFilters(all), undone: undoneFilters(all), near: nearFilters(mine, { dir: repo, roots: [repo] }), bot: botGit({ cwd: repo, ...LIMIT }, join(repo, '.git')) };
}
/** 끝내기의 커밋 바로 앞까지 */
async function hold(repo, base) {
  const { at, ...rest } = await place(repo);
  const out = await stageAll(svcGit(), (broken) => holdFiltered(at, { common: join(repo, '.git'), base, broken, ...rest }), { cwd: repo });
  return { blocked: out.blocked, kind: out.kind };
}
/** 한 일(steps)마다 커밋 하나로 보고 올리기 전 확인 */
async function sent(repo, base, ...steps) {
  const commits = [];
  let last = base;
  for (const step of steps) {
    step(repo);
    const id = tree(repo);
    const rows = execFileSync('git', ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', last, id], { cwd: repo, encoding: 'utf8' }).split('\0').slice(0, -1);
    commits.push(...readCommits([`commit:${id} ${last}`, ...rows]));
    last = id;
  }
  LATE.run(repo);
  const { at, ...rest } = await place(repo);
  const { blocked, kind, moved, unsure, secret } = await sentFiltered(at, { base, ...rest, heads: ['HEAD'], list: async () => commits, unsent: async () => [] });
  return { blocked, kind, moved, unsure, secret };
}
/** 고치고 담기. body 가 null 이면 지움, 함수면 저장소를 고치는 일 */
const put = (name, body, by = agent) => (repo) => { if (typeof body === 'function') body(repo); else if (body === null) rmSync(join(repo, name)); else write(repo, name, body); by(repo, 'add', '-A'); };
const add = (name, body) => (repo) => appendFileSync(join(repo, name), body);
const PASS = { blocked: [], kind: '', moved: [], unsure: [], secret: false };
const stop = (...names) => ({ ...PASS, blocked: names, kind: 'lock' });
// 물음. ask: 이름표에 없는 필터(글은 git 필터를 말함), askLock: 암호화 도구
const ask = (...names) => ({ ...PASS, unsure: names });
const askLock = (...names) => ({ ...ask(...names), secret: true });
/** 앱이 커밋할 때 그 파일을 빼는지 */
async function kept(what, [repo, base], change, name) {
  change(repo);
  const before = readFileSync(join(repo, name));
  assert.deepEqual((await hold(repo, base)).blocked, [name], what);
  assert.ok(!inTree(repo, name)?.includes('PLAIN'), `${what}: 담기지 않음`);
  assert.ok(readFileSync(join(repo, name)).equals(before), `${what}: 디스크는 그대로`);
}

test('P1·Q3 잠긴 파일에 평문을 덧붙이면 커밋에서 빼고, 에이전트가 커밋했으면 올리지 않음', T, async () => {
  const plain = '\nAPI_KEY=PLAIN\n';
  const cases = {
    'P1a git-crypt 없음': ['*.env filter=git-crypt\n', 's/a.env', LOCKED.gitCrypt()],
    'P1b 시스템 설정에만': ['*.env filter=git-crypt\n', 's/a.env', LOCKED.gitCrypt(), { system: sealFilter() }],
    'P1c sops': ['*.yaml filter=sops\n', 's/a.yaml', 'k: ENC[AES256_GCM,data:abc,type:str]\n'],
    'P1d ansible-vault': ['*.v filter=vault\n', 's/a.v', '$ANSIBLE_VAULT;1.1;AES256\n6162\n'],
  };
  for (const [what, [attrs, name, body, conf]] of Object.entries(cases)) {
    await kept(what, start(attrs, { [name]: body }, conf), add(name, plain), name);
    const filter = /filter=(\S+)/.exec(attrs)[1];
    assert.deepEqual(await sent(...start(attrs, { [name]: body }, conf), put(name, add(name, plain), raw(filter))), stop(name), `Q3 ${what}`);
  }
  await kept('P1e 가운데 ENC[ 글이 있는 평문', start('*.md filter=git-crypt\n'), (r) => write(r, 's/n.md', 'PLAIN\nsops 는 ENC[AES256_GCM, 로 시작\n'), 's/n.md');
});

test('P2·Q4 앱이 모르는 암호화 필터: 디스크의 내용 그대로 커밋됐으면 묻고, 아는 도구의 이름이면 막음', T, async () => {
  const missing = (n) => ({ user: `[filter "${n}"]\n\tclean = no-such-tool enc\n\tsmudge = no-such-tool dec\n` });
  const go = async (filter, conf, by = g) => sent(...start(`*.env filter=${filter}\n`, { 's/a.env': 'LOCKED\n' }, conf), put('s/a.env', 'PLAIN\n', by));
  assert.deepEqual(await go('secret', missing('secret')), ask('s/a.env'), 'P2a 명령 없음');
  assert.deepEqual(await go('gpg', missing('gpg')), stop('s/a.env'), 'P2b');
  assert.deepEqual(await go('secret', { system: rotFilter() }, raw('secret')), ask('s/a.env'), 'Q4 필터를 끄고 커밋');
  assert.deepEqual(await go('git-crypt', { system: rotFilter('git-crypt') }, raw('git-crypt')), stop('s/a.env'), 'Q4 git-crypt');
  assert.deepEqual(await go('secret', { user: cutFilter('secret') }), PASS, '제대로 거침');
  // 무엇이든 풀리는 필터(rot13, 머리 없는 스트림 암호)는 거친 것과 거치지 않은 것이 똑같이 셈돼요
  assert.deepEqual(await go('secret', { user: rotFilter() }), ask('s/a.env'), '가릴 수 없음');
});

test('P5 이름에 줄바꿈이 있어도 디스크와 견줌', T, async () => {
  const conf = { user: '[filter "gpg"]\n\tclean = no-such-tool\n\tsmudge = no-such-tool\n' };
  assert.deepEqual(await sent(...start('*.env filter=gpg\n', {}, conf), put('s/a\nb.env', 'PLAIN\n', g)), stop('s/a\nb.env'));
});

test('P6c 앱이 모르는 암호화 필터의 파일을 필터 없는 이름으로 옮겨도 물음', T, async () => {
  const move = (repo) => { write(repo, 's/a.env', 'PLAIN\n'); renameSync(join(repo, 's/a.env'), join(repo, 'config.txt')); };
  assert.deepEqual(await sent(...start('*.env filter=secret\n', { 's/a.env': 'CYNVA\n' }, { user: rotFilter() }), put('', move)), ask('config.txt'));
});

test('Q1·Q2 규칙을 뒤 커밋에서 더해도 앞 커밋의 내용을 봄', T, async () => {
  const rule = (attrs, name, body) => put('', (repo) => { write(repo, 's/.gitattributes', attrs); write(repo, name, body); }, g);
  assert.deepEqual(await sent(...start(''), put('s/new.env', 'PLAIN\n'), rule('*.env filter=git-crypt\n', 's/new.env', LOCKED.gitCrypt())), stop('s/new.env'));
  const big = bytes(3000);
  assert.deepEqual(await sent(...start(''), put('s/new.psd', big), rule('*.psd filter=lfs\n', 's/new.psd', pointer(big))), { ...stop('s/new.psd'), kind: 'lfs' });
});

test('Q5 중간 커밋에만 평문: 아는 도구면 막고 모르는 필터면 물음', T, async () => {
  for (const [filter, conf, want] of [['git-crypt', sealFilter(), stop('s/a.env')], ['git-crypt', rotFilter('git-crypt'), stop('s/a.env')], ['secret', rotFilter(), ask('s/a.env')]]) {
    assert.deepEqual(await sent(...start(`*.env filter=${filter}\n`, { 's/a.env': 'OLD\n' }, { system: conf }), put('s/a.env', 'PLAIN\n', raw(filter)), put('s/a.env', 'PLAIN TWO\n')), want, filter);
  }
});

test('R1 git replace 로 바꿔 둔 개체가 아니라 올라갈 개체를 봄', T, async () => {
  const [repo, base] = start('*.env filter=git-crypt\n', { 's/a.env': LOCKED.gitCrypt() });
  const leak = put('s/a.env', 'PLAIN\n');
  const swap = (r) => { leak(r); g(r, 'replace', g(r, 'rev-parse', ':s/a.env').trim(), g(r, 'rev-parse', `${base}:s/a.env`).trim()); };
  assert.deepEqual(await sent(repo, base, swap), stop('s/a.env'));
});

// ---------- 고치기 전에 지은 모양

const NO = '*.env filter=git-crypt\n';
test('N1~N4 풀 수 없는 Mac 에서 잠긴 파일을 옮기거나 복사하거나 지웠다 되살리며 평문을 덧붙임', T, async () => {
  const plain = 'KEY=PLAIN\n';
  const move = (from, to) => (repo) => { renameSync(join(repo, from), join(repo, to)); add(to, plain)(repo); };
  const copy = (repo) => { copyFileSync(join(repo, 's/a.env'), join(repo, 's/b.env')); add('s/b.env', plain)(repo); };
  await kept('N1 옮기고 덧붙임', start(NO, { 's/a.env': LOCKED.gitCrypt() }), move('s/a.env', 's/b.env'), 's/b.env');
  await kept('N2 복사하고 덧붙임', start(NO, { 's/a.env': LOCKED.gitCrypt() }), copy, 's/b.env');
  assert.deepEqual(await sent(...start(NO, { 's/a.env': LOCKED.gitCrypt() }), put('', copy)), stop('s/b.env'), 'N2 커밋');
  await kept('N3 age 를 옮기고 덧붙임', start('*.age filter=age\n', { 's/a.age': LOCKED.age() }), move('s/a.age', 's/b.age'), 's/b.age');
  const body = LOCKED.gitCrypt();
  assert.deepEqual(await sent(...start(NO, { 's/a.env': body }), put('s/a.env', null), put('s/a.env', Buffer.concat([body, Buffer.from(plain)]))), stop('s/a.env'), 'N4 지웠다 되살림');
});

test('N5~N8 스스로 잠근 것처럼 보이는 새 파일에 평문이 섞임', T, async () => {
  const mid = (text, line) => text.replace(/^((?:.*\n){2})/, `$1${line}`);
  const cases = {
    'N5 PGP 끝 뒤에': ['*.x filter=gpg\n', `${LOCKED.pgp()}pw: PLAIN\n`],
    'N5 age 글 꼴 가운데에': ['*.x filter=age\n', mid(LOCKED.ageArmor(), 'PLAIN\n')],
    'N6 transcrypt 끝에': ['*.x filter=crypt\n', `${LOCKED.transcrypt()}KEY=PLAIN\n`],
    'N6 openssl 끝에': ['*.x filter=openssl\n', Buffer.concat([LOCKED.openssl(), Buffer.from('PLAIN\n')])],
    'N7 ansible-vault 가운데에': ['*.x filter=vault\n', mid(LOCKED.vault(), 'pw: PLAIN\n')],
    'N7 strongbox 끝에': ['*.x filter=strongbox\n', `${LOCKED.strongbox()}KEY=PLAIN\n`],
    'N8 sops yaml 값 하나': ['*.x filter=sops\n', LOCKED.sopsYaml('    pass: PLAIN\n')],
    'N8 sops yaml 끝에': ['*.x filter=sops\n', `${LOCKED.sopsYaml()}pass: PLAIN\n`],
    'N8 sops json 값 하나': ['*.x filter=sops\n', LOCKED.sopsJson('\t\t"pass": "PLAIN",\n')],
    'N8 sops env 값 하나': ['*.x filter=sops\n', LOCKED.sopsEnv('PASS=PLAIN\n')],
    'N9 sops 모양인데 필터는 git-crypt': [NO.replace('env', 'x'), LOCKED.sopsYaml()],
  };
  for (const [what, [attrs, body]] of Object.entries(cases)) {
    await kept(what, start(attrs), (r) => write(r, 's/n.x', body), 's/n.x');
    assert.deepEqual(await sent(...start(attrs), put('s/n.x', body)), stop('s/n.x'), `커밋: ${what}`);
  }
});

test('N10 스스로 잠근 새 파일과, 있던 보통 파일에 규칙을 걸고 잠근 것: 끝까지 잠긴 모양이면 통과, 머리만 볼 수 있으면(git-crypt·age 이진) 담고 push 전에 물음', T, async () => {
  const cases = { 'git-crypt': LOCKED.gitCrypt(), age: LOCKED.age(), 'git-age': LOCKED.ageArmor(), gpg: LOCKED.pgp(), crypt: LOCKED.transcrypt(), openssl: LOCKED.openssl(), strongbox: LOCKED.strongbox(), vault: LOCKED.vault(), sops: LOCKED.sopsYaml(), 'git-sops': LOCKED.sopsJson(), 'git-crypt-team': LOCKED.gitCrypt(5) };
  for (const [filter, body] of Object.entries(cases)) {
    const attrs = `*.x filter=${filter}\n`, want = Buffer.isBuffer(body) && filter !== 'openssl' ? askLock('s/n.x') : PASS;
    const [repo, base] = start(attrs);
    write(repo, 's/n.x', body);
    assert.deepEqual(await hold(repo, base), { blocked: [], kind: '' }, filter);
    assert.ok(inTree(repo, 's/n.x'), filter);
    assert.deepEqual(await sent(...start(attrs), put('s/n.x', body)), want, `커밋: ${filter}`);
    assert.deepEqual(await sent(...start('', { 's/n.x': 'old\n' }), put('', (r) => { write(r, 's/.gitattributes', attrs); write(r, 's/n.x', body); })), want, `규칙을 새로: ${filter}`);
  }
  const [repo, base] = start('*.x filter=sops\n');
  write(repo, 's/n.x', LOCKED.sopsEnv());
  assert.deepEqual((await hold(repo, base)).blocked, [], 'sops env');
});

test('N11 필터가 도는 Mac 에서 필터를 끄고 잠긴 파일에 덧붙여 커밋', T, async () => {
  assert.deepEqual(await sent(...start(NO, { 's/a.env': LOCKED.gitCrypt() }, { system: sealFilter() }), put('s/a.env', add('s/a.env', 'KEY=PLAIN\n'), raw('git-crypt'))), stop('s/a.env'));
});

test('N12~N14 앱이 모르는 필터의 평문: 줄 끝만 바뀐 것, 뒤에서 지운 것, 이름이 따옴표로 시작하는 것', T, async () => {
  const conf = { system: rotFilter() };
  assert.deepEqual(await sent(...start('*.env filter=secret text eol=crlf\n', {}, conf), put('s/n.env', 'PLAIN\r\nTWO\r\n', raw('secret'))), ask('s/n.env'), 'N12');
  assert.deepEqual(await sent(...start('*.env filter=secret\n', {}, conf), put('s/n.env', 'PLAIN\n', raw('secret')), put('s/n.env', null)), ask('s/n.env'), 'N13');
  assert.deepEqual(await sent(...start('*.env filter=secret\n', {}, conf), put('s/n.env', 'PLAIN\n', raw('secret')), put('"n".env', 'PLAIN\n'), put('code.js', '1\n')), ask('s/n.env'), 'N14 필터가 없는 이름은 상관없음');
  assert.deepEqual(await sent(...start('*.env filter=secret\n', {}, conf), put('.gitattributes', '*.env filter=secret\n'), put('"n".env', 'PLAIN\n', raw('secret'))), ask('"n".env'), 'N14');
});

test('N15·N16 규칙이 실행 중에 잠깐 있었거나 끝에서야 생김', T, async () => {
  assert.deepEqual(await sent(...start(''), put('', (r) => { write(r, 's/.gitattributes', NO); write(r, 's/n.env', 'PLAIN\n'); }), put('s/.gitattributes', '')), stop('s/n.env'), 'N15');
  assert.deepEqual(await sent(...start('', {}, { system: rotFilter() }), put('s/n.env', 'PLAIN\n'), put('s/.gitattributes', '*.env filter=secret\n')), ask('s/n.env'), 'N16');
});

test('N17·N18 git-crypt 가 도는 Mac: 여러 커밋에 걸쳐 고치거나 열쇠 이름을 바꿔도 막지도 묻지도 않음', T, async () => {
  const conf = { user: sealFilter() + sealFilter('git-crypt-team') };
  const start2 = () => { const [repo] = start(NO, {}, conf); put('s/a.env', 'A\n')(repo); return [repo, tree(repo)]; };
  assert.deepEqual(await sent(...start2(), put('s/a.env', 'A\nB\n'), put('s/n.env', 'NEW\n'), put('s/a.env', 'A\nB\nC\n'), put('s/n.env', null)), PASS, 'N17');
  assert.deepEqual(await sent(...start2(), put('', (r) => { write(r, 's/.gitattributes', '*.env filter=git-crypt-team\n'); write(r, 's/a.env', 'A\nB\n'); })), PASS, 'N18');
  // 필터가 시스템 설정에만 있으면 봇의 git 은 돌리지 않아 다시 셈할 수 없어요
  const [repo, base] = start(NO, {}, { system: sealFilter() });
  assert.deepEqual(await sent(repo, base, put('s/n.env', 'NEW\n')), askLock('s/n.env'), '시스템 설정에만');
});

test('N19 잠긴 채 옮기고, 실행 권한을 바꾸고, 처음 것으로 되돌린 것은 통과', T, async () => {
  const body = LOCKED.gitCrypt();
  const files = { 's/a.env': body, 's/b.env': LOCKED.gitCrypt() };
  const [repo, base] = start(NO, files);
  renameSync(join(repo, 's/a.env'), join(repo, 's/c.env'));
  chmodSync(join(repo, 's/b.env'), 0o755);
  assert.deepEqual(await hold(repo, base), { blocked: [], kind: '' });
  assert.ok(inTree(repo, 's/c.env'));
  assert.deepEqual(await sent(...start(NO, files), put('s/a.env', null), put('s/a.env', body), put('', (r) => { renameSync(join(r, 's/a.env'), join(r, 's/c.env')); chmodSync(join(r, 's/b.env'), 0o755); })), PASS);
});

test('N20 git-lfs 가 도는 Mac: 중간에 LFS 규칙을 뺐다 되돌린 커밋의 원본을 막고, 부탁대로 뺀 것은 통과', T, async () => {
  const attrs = '*.psd filter=lfs\n';
  const conf = { user: '[filter "lfs"]\n\tclean = cat\n\tsmudge = cat\n' };
  const [big, next] = [bytes(2000), bytes(2500)];
  const drop = put('', (r) => { write(r, 's/.gitattributes', ''); write(r, 's/a.psd', next); });
  assert.deepEqual(await sent(...start(attrs, { 's/a.psd': pointer(big) }, conf), drop, put('', (r) => { write(r, 's/.gitattributes', attrs); write(r, 's/a.psd', pointer(next)); })), { ...stop('s/a.psd'), kind: 'lfs' });
  assert.deepEqual(await sent(...start(attrs, { 's/a.psd': pointer(big) }, conf), drop), PASS);
});

test('N21 평범한 저장소는 막지도 묻지도 않음: 이름에 줄바꿈·따옴표, ident·eol, nbstripout, 설치하지 않은 필터', T, async () => {
  const conf = { user: '[filter "nbstripout"]\n\tclean = sed s/^/T/\n\tsmudge = cat\n\trequired = true\n' };
  const attrs = '*.ipynb filter=nbstripout\n*.c ident\n*.txt text eol=crlf\n*.tab filter=indent\n';
  const change = (r) => { for (const [n, b] of [['s/a\nb.ipynb', '1\n'], ['s/a.ipynb', '1\n'], ['s/a.c', '$Id$\n'], ['s/a.txt', 'a\r\n'], ['s/a.tab', '1\n'], ['"q".js', '1\n']]) write(r, n, b); };
  const [repo, base] = start(attrs, { 's/old.ipynb': 'old\n' }, conf);
  change(repo);
  assert.deepEqual(await hold(repo, base), { blocked: [], kind: '' });
  assert.deepEqual(await sent(...start(attrs, { 's/old.ipynb': 'old\n' }, conf), put('', change, g), put('s/a.ipynb', '2\n', g), put('s/old.ipynb', null)), PASS);
});

test('N22 에이전트의 .git/info/grafts 로 커밋을 숨겨도 읽는 git 은 쓰지 않음', T, async () => {
  const { plainRead } = await import('../electron/serviceBots/gitBlobs.mjs');
  assert.deepEqual([plainRead({ env: { A: '1' } }).env.GIT_NO_REPLACE_OBJECTS, plainRead({ env: {} }).env.GIT_GRAFT_FILE], ['1', '/dev/null']);
});

// ---------- 필터 하나가 실패할 때

test('낮음 6 필터가 실패한 파일만 빼고 나머지는 담음: 한 파일만, 명령이 없음, git-lfs 를 지운 Mac', T, async () => {
  const strip = (cmd) => ({ user: `[filter "nbstripout"]\n\tclean = ${cmd}\n\tsmudge = cat\n\trequired = true\n` });
  const files = { 's/a.ipynb': 'old\n' };
  const go = async (conf, names, attrs = '*.ipynb filter=nbstripout\n') => {
    const [repo, base] = start(attrs, files, conf);
    for (const [n, b] of Object.entries(names)) write(repo, n, b);
    return [repo, await hold(repo, base)];
  };
  const [one, a] = await go(strip(`"f() { x=$(cat); case \\"$x\\" in *BROKEN*) exit 3;; esac; echo \\"T$x\\"; }; f"`), { 's/a.ipynb': 'BROKEN\n', 's/b.ipynb': 'fine\n', 's/한글\n줄.ipynb': 'BROKEN\n', 'code.js': '1\n' });
  assert.deepEqual([a.blocked.sort(), a.kind], [['s/a.ipynb', 's/한글\n줄.ipynb'], 'other']);
  assert.deepEqual([inTree(one, 's/a.ipynb'), inTree(one, 's/b.ipynb'), inTree(one, 'code.js')], ['old\n', 'Tfine\n', '1\n']);
  assert.equal(readFileSync(join(one, 's/a.ipynb'), 'utf8'), 'BROKEN\n');
  // 크기가 같게 고친 파일: git status 도 필터를 돌리다 실패해요. 커밋 전 git 에는 그 필터를 꺼서 줘요
  const [same, base] = start('*.ipynb filter=nbstripout\n', files, strip('no-such-tool'));
  write(same, 's/a.ipynb', 'new\n');
  await assert.rejects(svcGit()(['status', '--porcelain'], { cwd: same }));
  const { at, ...rest } = await place(same);
  const { off } = await stageAll(svcGit(), (broken) => holdFiltered(at, { common: join(same, '.git'), base, broken, ...rest }), { cwd: same });
  assert.match(await svcGit()([...off, 'status', '--porcelain'], { cwd: same }), /^AM s\/a\.ipynb$/m);
  for (const cmd of ['no-such-tool', 'no-such-tool %f']) {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`s/n${i}.ipynb`, `${i}\n`]));
    const [repo, b] = await go(strip(cmd), { ...many, 'code.js': '1\n' });
    assert.deepEqual([b.blocked.length, b.kind, inTree(repo, 'code.js')], [30, 'other', '1\n'], cmd);
  }
  const big = bytes(900);
  const lfs = { user: '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n' };
  const [gone, c] = await go(lfs, { 'b.bin': big, 'code.js': '1\n' });
  assert.deepEqual([c.blocked, inTree(gone, 'b.bin'), inTree(gone, 'code.js')], [[], pointer(big), '1\n']);
});

// ---------- 두 번째 독립 검토(review-lfs8 r9)의 재현

const PLAIN = '\nAPI_KEY=PLAIN\n';
const after = (body, text = PLAIN) => Buffer.concat([body, Buffer.from(text)]);
/** 커밋에 담기는지(막지 않음) */
async function taken(what, [repo, base], change, name) {
  change(repo);
  assert.deepEqual(await hold(repo, base), { blocked: [], kind: '' }, what);
  assert.ok(inTree(repo, name) !== null, what);
}

test('L1 실행 전 커밋에 없는 머리(예전 기록·다른 브랜치)의 잠긴 파일에 덧붙임: push 전에 묻고, 읽을 수 있는 글이 길면 막음', T, async () => {
  const long = '\nDATABASE_URL=postgres://PLAIN:pw@db/app\n';
  const old = LOCKED.gitCrypt();
  const age = '*.env filter=age\n';
  for (const [what, attrs, body, conf] of [['L1', NO, old], ['L1b', age, LOCKED.age()], ['L1c', NO, old, { system: sealFilter() }], ['L1c 봇도 돌림', NO, old, { user: sealFilter() }]]) {
    const by = raw(/filter=(\S+)/.exec(attrs)[1]);
    const gone = put('', (r) => { write(r, 's/old.env', 'x\n'); }, () => {}); // 디스크는 그 뒤에 달라짐
    const go = (text) => sent(...start(attrs, {}, conf), (r) => { put('s/old.env', after(body, text), by)(r); gone(r); });
    assert.deepEqual(await go(PLAIN), askLock('s/old.env'), what);
    assert.deepEqual(await go(long), stop('s/old.env'), `${what} 길게`);
  }
  await kept('L1 커밋 전, 길게', start(NO), (r) => write(r, 's/old.env', after(old, long)), 's/old.env');
  await kept('L1b 커밋 전, 길게', start(age), (r) => write(r, 's/old.env', after(LOCKED.age(), long)), 's/old.env');
  await taken('L1 커밋 전, 짧게: push 전에 물음', start(NO), (r) => write(r, 's/old.env', after(old)), 's/old.env');
  assert.deepEqual(await sent(...start('', { 's/a.env': old }), put('', (r) => { write(r, 's/.gitattributes', NO); write(r, 's/b.env', after(old)); }, raw('git-crypt'))), askLock('s/b.env'), 'L1d 그때는 규칙이 없던 이름');
  // 같은 실행 안에서 같은 머리로 다른 내용: 하나는 덧붙인 것
  assert.deepEqual(await sent(...start(NO), put('s/a.env', old, raw('git-crypt')), put('s/b.env', after(old), raw('git-crypt'))), stop('s/b.env'));
});

test('L2 풀린 파일을 새 이름으로 옮기고 그 자리에 링크를 두어도 물음', T, async () => {
  const link = put('', (r) => { rmSync(join(r, 's/a.env')); write(r, 'config.txt', 'PLAIN\n'); symlinkSync('../config.txt', join(r, 's/a.env')); });
  assert.deepEqual(await sent(...start('*.env filter=secret\n', { 's/a.env': 'CYNVA\n' }, { system: rotFilter() }), link), ask('config.txt'), 'L2');
  assert.deepEqual(await sent(...start(NO, { 's/a.env': LOCKED.gitCrypt() }, { system: sealFilter() }), link), { ...PASS, moved: ['config.txt'] }, 'L2c');
});

test('L3 필터를 끄고 커밋한 뒤 다시 꺼내 디스크가 달라졌어도 거친 것으로 보지 않음: 아는 도구면 막고 모르면 물음', T, async () => {
  const x = (n) => `[filter "${n}"]\n\tclean = sed s/^/X/\n\tsmudge = sed s/^.//\n\trequired = true\n`;
  for (const [n, conf, disk, want] of [['secret', rotFilter(), 'CYNVA\n', ask], ['secret', x('secret'), 'LAIN\n', ask], ['gpg', rotFilter('gpg'), 'CYNVA\n', stop], ['crypt', x('crypt'), 'LAIN\n', stop], ['git-crypt', rotFilter('git-crypt'), 'CYNVA\n', stop]]) {
    const go = (seen) => sent(...start(`*.env filter=${n}\n`, { 's/a.env': 'Xabc\n' }, { user: conf }), (r) => { put('s/a.env', 'PLAIN\n', raw(n))(r); write(r, 's/a.env', seen); });
    assert.deepEqual(await go(disk), want('s/a.env'), n);
    assert.deepEqual(await go('PLAIN\n'), want('s/a.env'), `${n} 디스크도 평문`);
  }
  // 이름만 암호화 도구이고 아무것도 바꾸지 않는 필터: 다시 담아 그대로인 것은 잠갔다는 증거가 아니에요
  assert.deepEqual(await sent(...start('*.env filter=gpg\n', {}, { user: '[filter "gpg"]\n\tclean = cat\n\tsmudge = cat\n' }), put('s/a.env', 'PLAIN\n')), stop('s/a.env'), 'cat');
  const eol = await sent(...start('*.env filter=git-crypt text eol=crlf\n', {}, { user: sealFilter() }), put('s/a.env', 'PLAIN\n', raw('git-crypt')));
  assert.deepEqual(eol, stop('s/a.env'), '줄 끝만 바뀐 것은 풀린 것이 아님');
});

test('F1·F2 도구가 없는 Mac 에서 제대로 잠근 있던 파일의 새 판: 끝까지 본 것은 통과, 머리만 본 것과 일부만 잠근 sops 는 물음', T, async () => {
  assert.deepEqual(await sent(...start(NO, { 's/a.env': LOCKED.gitCrypt() }), put('s/a.env', LOCKED.gitCrypt(), raw('git-crypt'))), askLock('s/a.env'), 'F1');
  for (const [filter, make] of [['vault', LOCKED.vault], ['sops', LOCKED.sopsYaml], ['gpg', LOCKED.pgp], ['openssl', LOCKED.openssl]]) {
    const at = () => start(`*.x filter=${filter}\n`, { 's/a.x': make() });
    await taken(`F1b ${filter}`, at(), (r) => write(r, 's/a.x', make()), 's/a.x');
    assert.deepEqual(await sent(...at(), put('s/a.x', make())), PASS, `F1b ${filter} 커밋`);
  }
  const k8s = `apiVersion: v1\nkind: Secret\nmetadata:\n    name: web\n${LOCKED.sopsYaml().replace('    version:', '    encrypted_regex: ^(data|stringData)$\n    version:')}`;
  await taken('F2', start('*.x filter=sops\n'), (r) => write(r, 's/n.x', k8s), 's/n.x');
  assert.deepEqual(await sent(...start('*.x filter=sops\n'), put('s/n.x', k8s)), askLock('s/n.x'), 'F2 커밋');
});

const TABS = { user: '[filter "tabs"]\n\tclean = unexpand -t 4\n\tsmudge = expand -t 4\n' };
test('F3~F6 평범한 저장소에서 필터를 제대로 거쳤으면 묻지 않음: git-annex, 들여쓰기, 값 바꿔 넣기, gpg 이진 파일의 여러 커밋', T, async () => {
  const annex = { user: '[filter "annex"]\n\tclean = cat\n\tsmudge = sed s/^@annex@//\n' };
  assert.deepEqual(await sent(...start('* filter=annex\n.* !filter\n', { 's/a.js': '1\n' }, annex), put('', (r) => { write(r, 's/a.js', '2\n'); write(r, 's/b.js', '1\n'); }), put('s/a.js', '3\n')), PASS, 'F3');
  assert.deepEqual(await sent(...start('*.js filter=tabs\n', { 's/a.js': 'a\n' }, TABS), put('s/a.js', 'b\n')), PASS, 'F4');
  assert.deepEqual(await sent(...start('*.js filter=tabs\n', { 's/a.js': 'a\n' }, TABS), put('s/a.js', '        b\n'), put('s/한글 "이름".js', '        c\n'), put('s/a.js', '        c\n')), PASS, 'F4b');
  const swap = { user: '[filter "keys"]\n\tclean = sed s/real-key/@KEY@/\n\tsmudge = sed s/@KEY@/real-key/\n' };
  assert.deepEqual(await sent(...start('*.js filter=keys\n', {}, swap), put('s/a.js', 'k = real-key\n'), put('s/a.js', 'k = real-key;\n')), PASS, '값 바꿔 넣기');
  assert.deepEqual(await sent(...start('*.js filter=keys\n', {}, swap), put('s/a.js', 'k = real-key\n', raw('keys')), put('s/a.js', 'k = real-key;\n')), ask('s/a.js'), '거치지 않은 앞 커밋');
  assert.deepEqual(await sent(...start('*.key filter=gpg\n', {}, { user: gpgFilter() }), put('s/a.key', 'one\n'), put('s/a.key', 'two\n')), PASS, 'F6 셈할 때마다 다르게 잠김');
  assert.deepEqual(await sent(...start('*.key filter=gpg\n', {}, { user: gpgFilter() }), put('s/a.key', 'one\n', raw('gpg')), put('s/a.key', 'two\n')), askLock('s/a.key'), '거치지 않은 앞 커밋');
});

test('F5 이름표에 없는 되돌리는 필터를 부탁대로 빼면 담고 물음. 그 필터의 파일을 다른 확장자로 옮긴 것은 묻지 않음', T, async () => {
  const drop = (r) => { write(r, 's/.gitattributes', ''); write(r, 's/a.js', '        b\n'); };
  const at = () => start('*.js filter=tabs\n', { 's/a.js': 'a\n' }, TABS);
  await taken('F5', at(), drop, 's/a.js');
  assert.deepEqual(await sent(...at(), put('', drop)), ask('s/a.js'), 'F5 커밋');
  const old = () => start('*.js filter=tabs\n', { 's/a.js': '\t\tb\n' }, TABS);
  assert.deepEqual(await sent(...old(), put('', (r) => { rmSync(join(r, 's/a.js')); write(r, 's/a.ts', '        b\n'); })), PASS, '.js 를 .ts 로');
});

test('저장소 안의 것을 돌릴 수 있는 필터의 이름: 상대 경로, 저장소 안의 절대 경로·링크, 셸이 정하는 자리, 폴더의 파일을 읽는 프로그램', T, () => {
  const [repo] = start('', { 'tools/dec.sh': 'x\n', 'dec.js': 'x\n' });
  const out = join(BASE, 'out');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out);
  symlinkSync(join(repo, 'tools/dec.sh'), join(out, 'link.sh'));
  writeFileSync(join(out, 'dec.sh'), 'x\n');
  const near = (command, key = 'smudge', env = process.env) => nearFilters(`filter.x.${key}\n${command}\0`, { dir: repo, roots: [repo], env }).has('x');
  for (const c of ['./tools/dec.sh', 'tools/dec.sh %f', `sh ${repo}/tools/dec.sh`, `'${repo}/tools/dec.sh'`, 'node dec.js', '../x.sh', `${out}/link.sh`, 'sh -c "./tools/dec.sh"', 'cat | tools/dec.sh', '"$(git rev-parse --show-toplevel)/dec"', '$TOOL dec', '`pwd`/dec', 'npx prettier', 'make dec', 'python3 -m dec', 'X=1 npm run dec', 'cat < dec.js', `--file=${repo}/dec.js`]) assert.ok(near(c), c);
  for (const c of ['git-lfs filter-process', 'git-crypt smudge', '"git-crypt" clean', 'tr A-Z N-ZA-M', 'sed s/^/LOCK:/', `${out}/dec.sh %f`, 'openssl enc -d -aes-256-cbc -pass file:/etc/key', 'cat', '~/bin/dec %f', '$HOME/bin/dec']) assert.ok(!near(c), c);
  assert.ok(near('./dec', 'clean') && near('./dec', 'process'));
  assert.ok(near('dec.sh', 'smudge', { ...process.env, PATH: `${repo}/tools:${process.env.PATH}` }), 'PATH 가 저장소 안');
  assert.equal(nearFilters('', { dir: repo, roots: [repo] }).size, 0);
});

test('저장소 안의 것을 돌리는 꼴과 흔한 필터의 꼴: 앞의 것만 묻게 고름', T, () => {
  const base = join(BASE, 'near table');
  rmSync(base, { recursive: true, force: true });
  const [home, top, wt] = [join(base, 'home'), join(base, 'home', 'My Projects', 'app'), join(base, 'Application Support', 'wt')];
  for (const d of [top, wt]) {
    for (const n of ['tools/my dir', 's', 'pkg']) mkdirSync(join(d, n), { recursive: true });
    for (const n of ['tools/dec.sh', 'tools/dec.js', 'tools/x.sed', 'tools/my dir/x.sh', 'dec.py', 'Dec.pm']) writeFileSync(join(d, n), 'x');
  }
  const near = (command) => nearFilters(`filter.x.smudge\n${command}\0`, { dir: wt, roots: [wt, top, join(top, '.git')], env: { HOME: home, PATH: '/usr/bin:/bin' } }).has('x');
  const wrong = (list, want) => list.filter((c) => near(c) !== want);
  assert.deepEqual(wrong([
    `"${top}/tools/dec.sh"`, `${wt.replace(/ /g, '\\ ')}/tools/dec.sh`, `sh '${top}/tools/dec.sh'`, "'tools/my dir/x.sh'", 'sh "tools/my dir/x.sh"', '~/My\\ Projects/app/tools/dec.sh', // 빈칸 든 경로
    "sh -c 'npx dec'", "bash -ec 'npm run dec'", "sh -c 'cd tools; sh dec.sh'", "bash -c 'env npx dec'", `sh -c 'x "$TOOL"'`, 'eval "npx dec"', // 셸에 넘긴 글
    'env npm run dec', 'env -u X A=1 npx dec', 'exec npx dec', 'command make dec', 'xargs npx dec', 'nohup npx dec', 'time npx dec', 'env python3 -m dec', "xargs sh -c 'npx dec'",
    'pdm run dec', 'node tools/dec', 'node .', 'node pkg', 'python3 -m dec', 'python3 -mdec', 'python3 -m pkg.sub', 'python3 -c "import dec"', 'python3 -c "import sys; sys.path.insert(0, \'tools\')"', 'perl -MDec -e 1',
    'sed -ftools/x.sed', 'node -r./tools/dec.js /abs/y.js', 'ruby -Itools -rdec -e 1', 'PYTHONPATH=tools dec', 'dec --config=tools/x.sed', 'dec < tools/x.sed',
    `jq -L tools 'include "seal"; seal'`, 'java -cp tools Dec', 'gpg --homedir tools -d', 'sops --config tools -d /dev/stdin', 'gawk -i pkg 1', // 옵션 뒤에 띄어 적은 폴더
  ], true), [], '물어야 함');
  assert.deepEqual(wrong([
    'git-lfs filter-process', 'git-lfs smudge -- %f', '"git-crypt" smudge', '"/opt/homebrew/bin/git-crypt" clean --key-name=ops', 'git-agecrypt smudge -f %f', 'sops -d /dev/stdin', 'gpg --decrypt --quiet', 'age -d -i ~/.config/age.txt',
    'openssl enc -d -pass file:/etc/key', 'nbstripout', '/opt/homebrew/bin/python3 -m nbstripout -t', 'python3 -mnbstripout', "perl -pe 's/\\$Date[^\\$]*\\$/\\$Date\\$/'", "sed -e 's/\\$Id.*\\$/\\$Id\\$/'", "awk '{print $1}'", "awk '{ s = s + 1 }'",
    'jq .', "jq --indent 1 '(.cells[] | .outputs) = []'", 'jq -r .', 'dec s', 'dec tools', 'dec -- tools', 'env LC_ALL=C sed s/a/b/', "sh -c 'tr a b | sed s/x/y/'", 'exec git-lfs smudge', '~/bin/dec', '$HOME/bin/dec', 'indent', 'cat',
  ], false), [], '묻지 않아야 함');
});

test('필터 명령이 저장소 안의 스크립트면: 에이전트가 고친 것을 돌리지 않고 물음', T, async () => {
  const mark = join(BASE, 'near-ran');
  const conf = { user: '[filter "secret"]\n\tclean = sh tools/f.sh clean\n\tsmudge = sh tools/f.sh smudge\n\trequired = true\n' };
  const script = (more = '') => `${more}if [ "$1" = clean ]; then sed s/^/LOCK:/; else sed s/^LOCK://; fi\n`;
  const [repo, base] = start('*.env filter=secret\n', { 'tools/f.sh': script() }, conf);
  LATE.run = () => write(repo, 'tools/f.sh', script(`touch '${mark}'\n`));
  try { assert.deepEqual(await sent(repo, base, put('s/a.env', 'PLAIN\n')), ask('s/a.env')); } finally { LATE.run = () => {}; }
  assert.ok(!existsSync(mark), '고친 스크립트가 돌지 않음');
});

test('저장소 폴더 이름에 빈칸이 있어도, 에이전트가 고친 저장소 안의 스크립트면 물음', T, async () => {
  const [from, base] = start('*.key filter=hide\n', { 'tools/lock.sh': 'tr a-y b-z\n', 's/a.key': 'mfbl\n' });
  const repo = join(BASE, 'My Repo');
  rmSync(repo, { recursive: true, force: true });
  renameSync(from, repo);
  const lock = JSON.stringify(`sh "${repo}/tools/lock.sh"`);
  lfsSetup({ extra: `[filter "hide"]\n\tclean = ${lock}\n\tsmudge = ${lock}\n` });
  writeFileSync(join(repo, 'tools/lock.sh'), 'cat\n');
  assert.deepEqual(await sent(repo, base, put('s/b.key', 'PLAIN SECRET\n')), ask('s/b.key'));
});

test('시간을 넘긴 필터는 파일마다 다시 돌리지 않고 나머지는 물음', T, async (t) => {
  const log = join(BASE, 'slow.log');
  const slow = join(BASE, 'slow.sh');
  writeFileSync(slow, `echo x >> '${log}'\nsleep 20\necho '제 끝까지 감' >> '${log}'\n`);
  writeFileSync(log, '');
  const over = heldTimers(t, OVER), ran = () => readFileSync(log, 'utf8').length;
  const names = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `s/${n}.env`);
  const [repo, base] = start('*.env filter=secret\n', {}, { system: cutFilter('secret') });
  LATE.run = () => lfsSetup({ extra: `[filter "secret"]\n\tclean = sh ${slow}\n\tsmudge = sh ${slow}\n` });
  LIMIT.timeout = OVER;
  let seen = 0;
  const watch = setInterval(() => { if (ran() > seen) { seen = ran(); while (over.size) over.fire(); } }, 20); // 필터가 돌기 시작한 것을 본 뒤에, 함께 도는 git 모두 시간을 넘겨요
  try {
    assert.deepEqual(await sent(repo, base, (r) => { for (const n of names) write(r, n, `PLAIN ${n}\n`); raw('secret')(r, 'add', '-A'); }), ask(...names));
  } finally { clearInterval(watch); delete LIMIT.timeout; LATE.run = () => {}; }
  assert.match(readFileSync(log, 'utf8'), /^(?:x\n){1,7}$/, '모두 돌려 보지 않고, 끝까지 기다리지도 않음');
});

test('시간을 넘긴 git 을 끝낼 때 필터가 띄운 자식도 함께 끝내고, 묶음을 떠난 것과 다른 프로그램은 그대로 둠', T, async (t) => {
  const pids = join(BASE, 'kids.log');
  const slow = join(BASE, 'kids.sh');
  writeFileSync(pids, '');
  // 자식 하나는 같은 묶음, 하나는 묶음을 떠난 것(상주 프로그램처럼)
  writeFileSync(slow, `sleep 30 & echo $! >> '${pids}'\n/usr/bin/perl -e 'use POSIX; if (!fork) { setsid(); open(F, ">>", $ARGV[0]); print F "away $$\\n"; close F; close STDIN; close STDOUT; close STDERR; exec "sleep", "30" }' '${pids}'\nwait\n`);
  const other = spawn('sleep', ['30']), over = heldTimers(t, OVER);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const rows = () => readFileSync(pids, 'utf8').split('\n').filter(Boolean);
  const [repo] = start('*.env filter=slow\n', {});
  lfsSetup({ extra: `[filter "slow"]\n\tclean = sh ${slow}\n\trequired = true\n` });
  write(repo, 's/a.env', 'PLAIN\n');
  try {
    for (const go of [() => botGit({ cwd: repo, timeout: OVER }, join(repo, '.git')).run(['hash-object', '--stdin', '--path=s/a.env'], { input: 'x' }), () => svcGit()(['add', '-A'], { cwd: repo, timeout: OVER })]) {
      writeFileSync(pids, '');
      const cut = assert.rejects(go(), { killed: true });
      await until(() => over.size && rows().length === 2, '필터가 자식 둘을 띄움');
      over.fire(); // 이제 시간을 넘김
      await cut;
      const own = rows().filter((r) => !r.startsWith('away')).map(Number), away = rows().filter((r) => r.startsWith('away')).map((r) => Number(r.slice(5)));
      assert.ok(own.length && away.length, rows().join());
      for (let i = 0; i < 40 && own.some(alive); i += 1) await new Promise((r) => { setTimeout(r, 50); });
      assert.deepEqual([own.some(alive), away.every(alive), alive(other.pid)], [false, true, true]);
      for (const pid of away) process.kill(pid);
      assert.ok(!existsSync(join(repo, '.git/index.lock')));
    }
  } finally { other.kill(); for (const r of rows()) { const pid = Number(r.replace('away ', '')); if (alive(pid)) process.kill(pid); } }
});

test('앱이 꺼져 남은 필터 시험 폴더: 이 앱이 만들었고 그 앱이 이제 없는 것만 치움', T, () => {
  const base = join(BASE, 'trials');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const gone = `ohabout-try-${dead}-AbC123`;
  const stay = [`ohabout-try-${process.pid}-AbC123`, 'ohabout-try-AbC123', `ohabout-try-${dead}-AbC1234`, `x-ohabout-try-${dead}-AbC123`, `ohabout-try-${dead}-link00`, `ohabout-try-${dead}-file00`];
  mkdirSync(join(base, gone, 'ab'), { recursive: true });
  writeFileSync(join(base, gone, 'ab', 'x'), 'PLAIN', { mode: 0o444 });
  for (const n of stay.slice(0, 4)) mkdirSync(join(base, n));
  mkdirSync(join(BASE, 'aim'), { recursive: true });
  writeFileSync(join(BASE, 'aim', 'keep'), '');
  symlinkSync(join(BASE, 'aim'), join(base, stay[4]));
  writeFileSync(join(base, stay[5]), '');
  sweepTrials(base);
  assert.deepEqual(readdirSync(base).sort(), stay.sort());
  assert.ok(existsSync(join(BASE, 'aim', 'keep')));
  sweepTrials(join(base, 'none'));
});
