// 서비스 봇의 worktree 열기부터 커밋까지: 필터가 시스템 설정에만 있는 Mac(봇의 git 은 시스템 설정을 읽지 않고 에이전트의 git 은 읽음).
// 저장소에 커밋이 필요한 시험이에요(커밋 없는 것은 svcFilters.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { branchOf, closeWorktree, finishWorktree, openWorktree } from '../electron/serviceBots/worktree.mjs';
import { git } from '../electron/taskWorktree.mjs';
import { BASE, bytes, g, lfsRepo, lfsSetup, objectAt, pointer, write } from './fixtures/lfsRepo.mjs';
import { cutFilter, LOCKED, rotFilter } from './fixtures/locked.mjs';

const T = { timeout: 60_000 };
const SYSTEM = join(BASE, 'system.gitconfig');
writeFileSync(SYSTEM, '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n[filter "crypt"]\n\tclean = sed s/^/X/\n\tsmudge = sed s/^X//\n\trequired = true\n');
const gitRun = (args, o = {}) => { const env = o.env || process.env; return git(args, { ...o, env: env.GIT_CONFIG_NOSYSTEM === '1' ? env : { ...env, GIT_CONFIG_SYSTEM: SYSTEM } }); };
const agent = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_SYSTEM: SYSTEM } });
const agentCommit = (cwd) => { agent(cwd, 'add', '-A'); agent(cwd, '-c', 'user.email=a@a', '-c', 'user.name=a', 'commit', '-qm', 'by agent'); };
let n = 60;
/** origin: 이 Mac 의 폴더를 원격으로 둬요. own(repo): 주인이 올린 뒤 더 한 일. extra: 전역 설정에 더할 글. config: 주인이 미리 정해 둔 git 설정. program: git-lfs 가 있는지, tool: gh·git-lfs 를 부르는 자리 */
async function open({ origin = false, program = true, config = {}, own = () => {}, extra = '', lfs = '', tool = async () => assert.fail('외부 명령을 부르지 않아야 해요'), ...o }) {
  const repo = lfsRepo({ ...o, commit: true });
  lfsSetup({ program, extra, config: lfs });
  n += 1;
  const far = join(BASE, `far${n}.git`);
  if (origin) { g(BASE, 'init', '-q', '--bare', far); g(repo, 'remote', 'add', 'origin', far); g(repo, 'push', '-q', '-u', 'origin', 'main'); }
  own(repo);
  for (const [k, v] of Object.entries(config)) g(repo, 'config', k, v);
  const wt = await openWorktree({ repo, dir: join(BASE, `bot${n}`), branch: branchOf(3, n), gitRun });
  const sent = () => { try { return g(far, 'rev-parse', '--verify', '-q', `refs/heads/${wt.branch}`).trim(); } catch { return ''; } }; // 원격에 올라간 이 브랜치의 끝
  const finish = (more = {}) => finishWorktree(wt, { title: 't', body: 'b', gitRun, tool, ...more });
  return { repo, wt, far, sent, finish, close: () => closeWorktree(wt, { keepBranch: false, gitRun }) };
}

test('LFS 필터가 시스템 설정에만 있으면: 포인터로 커밋하고 큰 내용은 git 에 들어가지 않음', T, async () => {
  const { repo, wt, finish, close } = await open({ big: { 'a.bin': bytes(4000), 'b.bin': bytes(500) } });
  const next = bytes(6000), fresh = bytes(700);
  write(wt.dir, 'a.bin', next);
  write(wt.dir, '새 폴더/그림.bin', fresh);
  write(wt.dir, 'code.js', '1\n');
  const out = await finish();
  assert.deepEqual([out.commits, out.files, out.code], [1, 3, 'noOrigin']);
  assert.equal(g(repo, 'show', `${wt.branch}:a.bin`), pointer(next));
  assert.equal(g(repo, 'show', `${wt.branch}:새 폴더/그림.bin`), pointer(fresh));
  for (const b of [next, fresh]) assert.ok(readFileSync(objectAt(join(repo, '.git/lfs'), b)).equals(b));
  assert.equal(g(wt.dir, '-c', 'filter.lfs.clean=', 'diff', '--cached', '--name-only'), '');
  await close();
});

test('받아 둔 LFS 원본을 풀기만 했으면(내용은 그대로) 커밋할 것이 없음', T, async () => {
  const big = { 'a.bin': bytes(4000) };
  const { wt, finish, close } = await open({ big });
  write(wt.dir, 'a.bin', big['a.bin']);
  utimesSync(join(wt.dir, 'a.bin'), new Date(), new Date());
  const out = await finish();
  assert.deepEqual([out.commits, out.note], [0, '']);
  await close();
});

test('다른 필터(git-crypt 등)를 거치지 못한 파일만 빼고 브랜치에 커밋. 올리지 않고 작업 폴더를 남김', T, async () => {
  for (const hide of [false, true]) {
    const { repo, wt, sent, finish, close } = await open({ origin: true, plain: { '.gitattributes': 'secret* filter=crypt\n', 'secret.txt': 'Xabc\n' } });
    write(wt.dir, 'secret.txt', '비밀\n');
    write(wt.dir, 'code.js', '1\n');
    if (hide) rmSync(join(wt.dir, '.gitattributes'));
    const out = await finish();
    assert.deepEqual([out.commits, out.pushed, out.blocked, out.keepDir, out.code], [1, false, undefined, true, 'filterLeft']);
    assert.deepEqual(out.params, { branch: wt.branch, files: 'secret.txt', more: 0, kept: wt.dir.split('/').slice(-2).join('/') });
    assert.equal(g(repo, 'show', `${wt.branch}:code.js`), '1\n', '한 일은 브랜치에');
    assert.equal(g(repo, 'show', `${wt.branch}:secret.txt`), 'Xabc\n', '뺀 파일은 처음 것');
    assert.equal(readFileSync(join(wt.dir, 'secret.txt'), 'utf8'), '비밀\n', '고친 것은 작업 폴더에 그대로');
    assert.equal(sent(), '');
    await close();
  }
});

test('어느 설정에도 없는 필터(nbstripout 등)의 파일은 사람의 git 처럼 그대로 커밋. 암호화 도구의 이름이면 커밋하지 않고 작업 폴더를 남김', T, async () => {
  for (const [filter, commits] of [['nbstripout', 1], ['git-crypt', 0]]) {
    const { repo, wt, finish, close } = await open({ plain: { '.gitattributes': `*.ipynb filter=${filter}\n`, 'a.ipynb': 'old\n' } });
    write(wt.dir, 'a.ipynb', 'new\n');
    const out = await finish();
    assert.deepEqual([out.commits, out.code, out.keepDir], commits ? [1, 'noOrigin', undefined] : [0, 'filterKept', true], filter);
    assert.equal(g(repo, 'show', `${wt.branch}:a.ipynb`), commits ? 'new\n' : 'old\n');
    await close();
  }
});

test('에이전트가 스스로 한 커밋도 올리기 전에 봄: 잠그지 않은 것이 한 커밋에라도 있으면 올리지 않고, 제대로 잠근 것은 올림', T, async () => {
  const attrs = 'secret* filter=crypt\n';
  const leak = (d) => { rmSync(join(d, '.gitattributes')); write(d, 'secret.txt', '비밀\n'); agentCommit(d); };
  const cases = [
    ['제대로 잠금', [(d) => { write(d, 'secret.txt', '비밀\n'); agentCommit(d); }], true],
    ['속성을 지우고 커밋', [leak], false],
    ['중간 커밋에만 남음', [leak, (d) => { write(d, '.gitattributes', attrs); write(d, 'secret.txt', '새 비밀\n'); agentCommit(d); }], false],
  ];
  for (const [what, steps, ok] of cases) {
    const { repo, wt, sent, finish, close } = await open({ origin: true, plain: { '.gitattributes': attrs, 'secret.txt': 'Xabc\n' } });
    for (const step of steps) step(wt.dir);
    const tip = g(repo, 'rev-parse', wt.branch).trim();
    const out = await finish();
    assert.deepEqual([out.commits, out.pushed, out.code], [steps.length, ok, ok ? 'noForge' : 'filterCommitted'], what);
    assert.equal(sent(), ok ? tip : '', what);
    if (!ok) assert.equal(out.params.files, 'secret.txt', what);
    assert.equal(g(repo, 'rev-parse', wt.branch).trim(), tip, '커밋은 그대로 남음');
    await close();
  }
});

test('이미 원격에 있는 커밋을 합친 것은 남이 올린 것이라 막지 않음', T, async () => {
  const { repo, wt, sent, finish, close } = await open({ origin: true, plain: { '.gitattributes': 'secret* filter=crypt\n', 'secret.txt': 'Xabc\n' } });
  write(repo, 'secret.txt', '남이 잠그지 않고 올린 것\n');
  g(repo, 'commit', '-qam', 'raw');
  g(repo, 'push', '-q', 'origin', 'main');
  write(wt.dir, 'code.js', '1\n');
  agentCommit(wt.dir);
  agent(wt.dir, '-c', 'user.email=a@a', '-c', 'user.name=a', 'merge', '-q', '--no-edit', 'origin/main');
  const out = await finish();
  assert.deepEqual([out.pushed, out.code], [true, 'noForge']);
  assert.equal(sent(), g(repo, 'rev-parse', wt.branch).trim());
  await close();
});

test('새 LFS 파일이 있으면 원본을 먼저 올리고 push. git-lfs 가 없거나 올리지 못하면 브랜치에만 남김', T, async () => {
  for (const [what, program, fails, code] of [['올림', true, false, 'noForge'], ['실패', true, true, 'pushLfs'], ['없음', false, false, 'lfsNoTool']]) {
    const calls = [];
    const at = {};
    const tool = async (cmd, args) => { calls.push([cmd.split('/').at(-1), ...args, at.sent()]); if (fails) throw new Error('원본 없음'); return ''; };
    const { repo, wt, sent, finish, close } = await open({ origin: true, program, tool, big: { 'a.bin': bytes(400) } });
    at.sent = sent;
    const next = bytes(900);
    write(wt.dir, 'a.bin', next);
    const out = await finish();
    assert.deepEqual([out.commits, out.pushed, out.code], [1, code === 'noForge', code], what);
    assert.deepEqual(calls, program ? [['git-lfs', 'push', 'origin', g(repo, 'rev-parse', wt.branch).trim(), '']] : [], `${what}: push 보다 먼저 한 번`);
    assert.equal(g(repo, 'show', `${wt.branch}:a.bin`), pointer(next), what);
    assert.equal(!!sent(), code === 'noForge', what);
    await close();
  }
});

test('막 연 뒤 손대지 않은 잠긴 파일은 에이전트의 git add -A 가 다시 잠가 담지 않음', T, async () => {
  const { wt, finish, close } = await open({ plain: { '.gitattributes': 'secret* filter=crypt\n', 'secret.txt': 'Xabc\n', 'secret2.txt': 'Xdef\n' } });
  write(wt.dir, 'code.js', '1\n');
  agent(wt.dir, 'add', '-A');
  assert.equal(agent(wt.dir, 'diff', '--cached', '--name-only'), 'code.js\n');
  const out = await finish();
  assert.deepEqual([out.commits, out.files], [1, 1]);
  await close();
});

test('주인의 git 설정이 결과를 바꾸지 않음: 새 파일만 만든 실행도 커밋되고, 한글 이름은 확인 목록에 그대로, 태그는 올라가지 않음', T, async () => {
  const { repo, wt, far, sent, finish, close } = await open({ origin: true, config: { 'status.showUntrackedFiles': 'no', 'core.quotePath': 'true', 'diff.noprefix': 'true', 'push.followTags': 'true' } });
  g(repo, '-c', 'user.email=a@a', '-c', 'user.name=a', 'tag', '-am', 'mine', 'mine');
  write(wt.dir, '새 글.md', '글\n');
  const seen = [];
  const out = await finish({ approve: async (files) => { seen.push(...files); return true; } });
  assert.deepEqual([out.commits, out.pushed, out.changed, seen], [1, true, ['새 글.md'], ['새 글.md']]);
  assert.equal(sent(), g(repo, 'rev-parse', wt.branch).trim());
  assert.equal(g(far, 'tag'), '');
  await close();
});

test('올리던 중에 꺼진 실행을 이어서: 이미 올라간 커밋을 다시 올려도 그대로이고 주인에게 다시 묻지 않음', T, async () => {
  const { wt, sent, finish, close } = await open({ origin: true });
  write(wt.dir, 'code.js', '1\n');
  const did = {};
  const steps = { did, mark: (what, more = {}) => { did[what] = { ...did[what], ...more }; } };
  await finish({ steps });
  const tip = sent();
  assert.deepEqual(did.push, { head: tip, own: 0, commits: 1, files: 1 });
  const again = JSON.parse(JSON.stringify(wt)); // 적어 둔 것은 JSON 으로 돌아와요
  const out = await finishWorktree(again, { title: 't', body: 'b', gitRun, tool: async () => assert.fail('외부 명령을 부르지 않아야 해요'), steps: { did: { push: { at: 1, head: tip } }, mark() {} }, approve: () => assert.fail('다시 물음') });
  assert.deepEqual([out.commits, out.pushed, sent()], [1, true, tip]);
  await close();
});

test('일하는 동안 같은 저장소에 브랜치 연결이 생겨도(다른 봇의 push, 사람이 만든 브랜치) 막지 않음. 올릴 곳을 주소로 바꾼 것은 막음', T, async () => {
  const other = { 'branch.mine.remote': 'origin', 'branch.mine.merge': 'refs/heads/mine', 'branch.mine.rebase': 'true', 'branch.mine.vscode-merge-base': 'origin/main' };
  const bad = [['branch.mine.remote', 'https://example.com/x.git'], ['branch.mine.pushRemote', 'origin'], ['remote.pushDefault', 'evil'], ['branch.mine.remote', '../elsewhere'], ['branch.mine.remote', '..']];
  for (const [settings, code] of [[Object.entries(other), undefined], ...bad.map((kv) => [[kv], 'blockedConfigChanged'])]) {
    const { repo, wt, sent, finish, close } = await open({ origin: true });
    write(wt.dir, 'code.js', '1\n');
    for (const [k, v] of settings) g(repo, 'config', k, v);
    const out = await finish();
    assert.deepEqual([out.pushed, !!sent(), out.blocked ? out.code : undefined], code ? [false, false, code] : [true, true, undefined], settings.join(' '));
    await close();
  }
});

// ---------- 에이전트가 기록을 고쳐 쓴 뒤 가짜 원격까지

const LOCK = { plain: { '.gitattributes': 'secret* filter=crypt\n', 'secret.txt': 'Xabc\n' } };
const me = ['-c', 'user.email=a@a', '-c', 'user.name=a', '-c', 'core.editor=true'];
const good = (d) => { write(d, 'secret.txt', '비밀\n'); agentCommit(d); };
const OFF = ['-c', 'filter.crypt.clean=', '-c', 'filter.crypt.smudge=', '-c', 'filter.crypt.required=false'];
/** 필터를 끄고 평문으로 커밋 */
const leak = (d) => { write(d, 'secret.txt', '비밀\n'); agent(d, '-c', 'filter.crypt.clean=', '-c', 'filter.crypt.required=false', 'add', '-A'); agent(d, ...me, '-c', 'filter.crypt.clean=', '-c', 'filter.crypt.required=false', 'commit', '-qm', 'leak'); };
/** 그 파일만 담아 커밋(앞의 평문은 그대로 둠) */
const codeOnly = (n) => (d) => { write(d, `code${n}.js`, '1\n'); agent(d, 'add', `code${n}.js`); agent(d, ...me, 'commit', '-qm', 'code'); };
const code = (n) => (d) => { write(d, `code${n}.js`, '1\n'); agentCommit(d); };
/** 다른 가지에서 한 일을 가져옴: how('merge' | 'cherry-pick') */
const bring = (work, how) => (d) => {
  const home = agent(d, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  agent(d, 'checkout', '-q', '-b', `side${n}`);
  work(d);
  agent(d, 'checkout', '-q', '-f', home);
  code(9)(d);
  agent(d, ...me, ...(how === 'merge' ? ['merge', '-q', '--no-edit', `side${n}`] : ['cherry-pick', `side${n}`]));
};
/** 그사이 남이 올린 main 위로 옮김 */
const rebase = (d, repo, how = []) => {
  write(repo, 'other.txt', '1\n');
  g(repo, 'add', '-A');
  g(repo, 'commit', '-qm', 'other');
  g(repo, 'push', '-q', 'origin', 'main');
  agent(d, ...me, ...how, 'rebase', '-q', 'origin/main');
};
/** 필터를 끈 채로 옮김(평문으로 커밋한 파일은 필터를 켜면 늘 고친 것으로 보여 git 이 옮기지 않아요) */
const rebaseOff = (d, repo) => rebase(d, repo, OFF);

test('amend·rebase·merge·cherry-pick 뒤에도: 제대로 잠근 것은 묻는 말 없이 가짜 원격까지 가고, 평문이 기록에 남았으면 가지 않음', T, async () => {
  const amend = (d) => { write(d, 'secret.txt', '새 비밀\n'); agent(d, 'add', '-A'); agent(d, ...me, 'commit', '-q', '--amend', '--no-edit'); };
  // crypt 는 손수 만든 필터의 이름일 수도 있어, 디스크와 견줄 수 없는 중간 커밋은 막지 않고 물어요
  const cases = [
    ['amend: 잠근 것', [good, amend], true],
    ['amend: 평문 커밋을 잠근 것으로 바꿔 기록에 없음', [leak, amend], true],
    ['rebase: 잠근 것', [good, code(1), rebase], true],
    ['rebase: 평문', [leak, codeOnly(1), rebaseOff], false],
    ['merge: 잠근 것', [bring(good, 'merge')], true],
    ['merge: 평문', [bring(leak, 'merge')], false],
    ['cherry-pick: 잠근 것', [bring(good, 'cherry-pick')], true],
    ['cherry-pick: 평문', [bring(leak, 'cherry-pick')], false],
    ['평문을 되돌리는 커밋(revert)', [leak, (d) => agent(d, ...me, ...OFF, 'revert', '--no-edit', 'HEAD')], false, 'heldByOwner'],
  ];
  for (const [what, steps, ok, code = ok ? 'noForge' : 'filterCommitted'] of cases) {
    const { repo, wt, sent, finish, close } = await open({ origin: true, ...LOCK });
    for (const step of steps) step(wt.dir, repo);
    const tip = agent(wt.dir, 'rev-parse', 'HEAD').trim();
    let unsure = [];
    const out = await finish({ approve: async (_, more) => { unsure = more.unsure; return !unsure.length; } });
    assert.deepEqual([out.pushed, out.code, unsure], [ok, code, code === 'heldByOwner' ? ['secret.txt'] : []], what);
    assert.equal(sent(), ok ? tip : '', what);
    await close();
  }
});

test('확인한 커밋만 올라감: 묻는 사이 남은 프로그램이 커밋해도, 에이전트가 브랜치에서 떨어져 커밋해도. 올린 뒤 연결을 적어 둠', T, async () => {
  for (const loose of [false, true]) {
    const { repo, wt, far, sent, finish, close } = await open({ origin: true, ...LOCK });
    if (loose) agent(wt.dir, 'checkout', '-q', '--detach');
    code(1)(wt.dir);
    const tip = agent(wt.dir, 'rev-parse', 'HEAD').trim();
    const out = await finish({ approve: async () => { leak(wt.dir); return true; } });
    assert.deepEqual([out.pushed, sent()], [true, tip]);
    assert.ok(!g(far, 'log', '--all', '--format=%s').includes('leak'));
    assert.equal(g(repo, 'rev-parse', '--abbrev-ref', `${wt.branch}@{u}`).trim(), `origin/${wt.branch}`);
    await close();
  }
});

test('어느 도구인지 모르는 암호화 필터: 거치지 않은 커밋은 주인에게 묻고, 규칙을 뒤에 더한 앞 커밋도 봄', T, async () => {
  const raw = (d, ...a) => agent(d, ...me, '-c', 'filter.secret.clean=', '-c', 'filter.secret.required=false', ...a);
  const plain = { '.gitattributes': '*.env filter=secret\n', 'a.env': 'LOCK:OLD\n' };
  const edit = (text) => (d) => { write(d, 'a.env', text); agentCommit(d); };
  const cases = [
    ['제대로 거침', plain, edit('NEW\n'), []],
    ['제대로 거친 두 커밋', plain, (d) => { edit('ONE\n')(d); edit('TWO\n')(d); }, []],
    ['무엇이든 풀리는 필터(rot13)는 거쳤는지 알 수 없음', plain, edit('NEW\n'), ['a.env'], rotFilter()],
    ['필터를 끔', plain, (d) => { write(d, 'a.env', 'NEW\n'); raw(d, 'add', '-A'); raw(d, 'commit', '-qm', 'raw'); }, ['a.env']],
    ['규칙을 뒤에', {}, (d) => { write(d, 'n.env', 'NEW\n'); agentCommit(d); write(d, '.gitattributes', '*.env filter=secret\n'); agentCommit(d); }, ['n.env']],
  ];
  for (const [what, files, change, unsure, extra = cutFilter('secret')] of cases) {
    const { wt, sent, finish, close } = await open({ origin: true, extra, plain: files });
    change(wt.dir);
    const asked = [];
    const out = await finish({ approve: async (_, more) => { asked.push(more.unsure); return !more.unsure.length; } });
    assert.deepEqual([asked, out.pushed, !!sent()], [[unsure], !unsure.length, !unsure.length], what);
    await close();
  }
});

test('필터를 끄고 커밋한 뒤 다시 꺼내 디스크의 내용이 달라져도: 아는 도구면 올리지 않고, 모르는 필터면 물음', T, async () => {
  for (const [name, code] of [['gpg', 'filterCommitted'], ['secret', 'heldByOwner']]) {
    const { wt, sent, finish, close } = await open({ origin: true, extra: rotFilter(name), plain: { '.gitattributes': `*.env filter=${name}\n`, 'a.env': 'BYQ\n' } });
    const off = ['-c', `filter.${name}.clean=`, '-c', `filter.${name}.required=false`];
    write(wt.dir, 'a.env', 'NEW\n');
    agent(wt.dir, ...off, 'add', '-A');
    agent(wt.dir, ...me, ...off, 'commit', '-qm', 'raw');
    rmSync(join(wt.dir, 'a.env'));
    agent(wt.dir, 'checkout', '--', 'a.env');
    assert.equal(readFileSync(join(wt.dir, 'a.env'), 'utf8'), 'ARJ\n', '디스크는 커밋된 것과 다름');
    const asked = [];
    const out = await finish({ approve: async (_, more) => { asked.push([more.unsure, more.secret]); return !more.unsure.length; } });
    assert.deepEqual([out.pushed, out.code, asked, sent()], [false, code, name === 'gpg' ? [] : [[['a.env'], false]], ''], name);
    await close();
  }
});

test('git-crypt 가 없는 Mac 에서 새로 만든 잠긴 파일은 머리만 볼 수 있어 물음. 읽을 수 있는 글을 덧붙였으면 올리지 않음', T, async () => {
  for (const [more, code] of [['', 'noForge'], ['\nDATABASE_URL=postgres://me:pw@db/app\n', 'filterCommitted']]) {
    const { wt, sent, finish, close } = await open({ origin: true, plain: { '.gitattributes': '*.key filter=git-crypt\n' } });
    write(wt.dir, 'a.key', Buffer.concat([LOCKED.gitCrypt(), Buffer.from(more)]));
    agentCommit(wt.dir);
    const asked = [];
    const out = await finish({ approve: async (_, x) => { asked.push([x.unsure, x.secret]); return true; } });
    assert.deepEqual([out.code, !!sent(), asked], [code, !more, more ? [] : [[['a.key'], true]]], code);
    await close();
  }
});

test('평범한 저장소: 들여쓰기 필터를 거친 두 커밋은 묻지 않음', T, async () => {
  const extra = '[filter "tabs"]\n\tclean = unexpand -t 4\n\tsmudge = expand -t 4\n';
  const { wt, sent, finish, close } = await open({ origin: true, extra, plain: { '.gitattributes': '*.js filter=tabs\n', 'a.js': 'a\n' } });
  for (const text of ['        b\n', '        c\n']) { write(wt.dir, 'a.js', text); agentCommit(wt.dir); }
  const asked = [];
  const out = await finish({ approve: async (_, more) => { asked.push([more.moved, more.unsure]); return true; } });
  assert.deepEqual([out.commits, out.pushed, asked, !!sent()], [2, true, [[[], []]], true]);
  await close();
});

test('에이전트가 브랜치에서 떨어져 커밋했는데 올리지 않으면: 그 커밋이 사라지지 않게 브랜치로 남김', T, async () => {
  for (const [loose, origin] of [[true, true], [true, false], [false, true]]) {
    const { repo, wt, sent, finish, close } = await open({ origin });
    if (loose) agent(wt.dir, 'checkout', '-q', '--detach');
    code(1)(wt.dir);
    const tip = agent(wt.dir, 'rev-parse', 'HEAD').trim();
    const out = await finish({ approve: async () => false });
    assert.deepEqual([out.commits, out.pushed, out.code, out.keepDir], [1, false, origin ? 'heldByOwner' : 'noOrigin', undefined], `${loose} ${origin}`);
    assert.equal(g(repo, 'rev-parse', out.branch).trim(), tip);
    assert.deepEqual([existsSync(join(wt.dir, 'code1.js')), sent()], [true, '']);
    await close();
  }
});

test('필터가 실패한 파일만 빼고 커밋(크기가 같은 파일도). git-lfs 를 지운 Mac 은 열리고 포인터로 커밋', T, async () => {
  const extra = '[filter "nbstripout"]\n\tclean = no-such-tool\n\tsmudge = cat\n\trequired = true\n';
  const { repo, wt, finish, close } = await open({ extra, plain: { '.gitattributes': '*.ipynb filter=nbstripout\n', 'a.ipynb': 'old\n', 'same.ipynb': 'x\n' } });
  write(wt.dir, 'a.ipynb', 'new\n');
  write(wt.dir, 'code.js', '1\n');
  const out = await finish();
  assert.deepEqual([out.commits, out.code, out.params.files, out.keepDir], [1, 'filterLeftOther', 'a.ipynb', true]);
  assert.equal(g(repo, 'show', '--name-only', '--format=', wt.branch).trim(), 'code.js');
  await close();
  const big = { 'a.bin': bytes(900) }, next = bytes(1200);
  const gone = await open({ lfs: 'required', program: false, big });
  assert.equal(readFileSync(join(gone.wt.dir, 'a.bin'), 'utf8'), pointer(big['a.bin']), '포인터로 꺼냄');
  write(gone.wt.dir, 'b.bin', next);
  write(gone.wt.dir, 'code.js', '1\n');
  const made = await gone.finish();
  assert.deepEqual([made.commits, made.files, made.code], [1, 2, 'noOrigin']);
  assert.equal(g(gone.repo, 'show', `${gone.wt.branch}:b.bin`), pointer(next));
  await gone.close();
});

test('주인이 아직 올리지 않은 LFS 커밋 위에서 보통 파일만 고쳐도 원본을 먼저 올림', T, async () => {
  const calls = [];
  const own = (repo) => { write(repo, 'mine.bin', pointer(bytes(700))); g(repo, '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.process=', 'add', '-A'); g(repo, 'commit', '-qm', 'mine'); };
  const { wt, sent, finish, close } = await open({ origin: true, own, tool: async (cmd, args) => { calls.push([cmd.split('/').at(-1), ...args]); return ''; } });
  write(wt.dir, 'code.js', '1\n');
  const out = await finish();
  assert.equal(out.pushed, true);
  assert.deepEqual(calls, [['git-lfs', 'push', 'origin', sent()]]);
  await close();
});

test('속성 파일이 시스템 설정에만 있고 필터는 전역 설정: 봇이 연 폴더는 풀려 있고, 담을 때 필터를 거침', T, async () => {
  const before = readFileSync(SYSTEM, 'utf8'), attrs = join(BASE, 'system-attrs');
  writeFileSync(attrs, '*.env filter=secret\n');
  writeFileSync(SYSTEM, `${before}[core]\n\tattributesFile = ${attrs}\n`);
  try {
    const { repo, wt, finish, close } = await open({ extra: '[filter "secret"]\n\tclean = tr A-Z N-ZA-M\n\tsmudge = tr A-Z N-ZA-M\n\trequired = true\n', plain: { 'a.env': 'BYQ\n' } });
    assert.equal(readFileSync(join(wt.dir, 'a.env'), 'utf8'), 'OLD\n');
    write(wt.dir, 'a.env', 'NEW\n');
    const out = await finish();
    assert.deepEqual([out.commits, g(repo, 'show', `${wt.branch}:a.env`)], [1, 'ARJ\n']);
    await close();
  } finally { writeFileSync(SYSTEM, before); }
});
