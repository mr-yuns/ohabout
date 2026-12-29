// 서비스 봇 폴더(electron/serviceBots/home.mjs)와 코드 일(worktree.mjs): 진입 파일·기억 보관·되돌리기·잠근 실행 기록, 실제 git 으로 worktree → 커밋 → push → PR(가짜 gh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SvcHome, agentsText, withPurpose } from '../electron/serviceBots/home.mjs';
import { blankMemory } from '../electron/serviceBots/memoryUpkeep.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { branchOf, closeWorktree, finishWorktree, openWorktree, prOf, SVC_BRANCH_RE } from '../electron/serviceBots/worktree.mjs';
import { cleanSettings } from '../electron/serviceBots/policy.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'svc-home-'));
const homeOf = (root, user = 7) => new SvcHome({
  root: () => root, server: () => 'https://ohabout.example', userId: () => user,
  seal: (botId, kind, bytes) => Buffer.from(`${botId}|${kind}|${bytes.toString('base64')}`), // 시험용 "잠금"(봇·종류를 묶음)
  open: (botId, kind, blob) => { const [b, k, data] = blob.toString().split('|'); if (Number(b) !== botId || k !== kind) throw new Error('다른 줄'); return Buffer.from(data, 'base64'); },
});

test('봇 폴더: 서버·사람·봇마다 따로, SOUL·MEMORY 는 처음만 만들고 AGENTS·CLAUDE·플랫폼 진입 파일은 늘 다시 써요', () => {
  const root = tmp();
  const home = homeOf(root);
  const bot = { id: 3, name: 'CI 지킴이' };
  const dir = home.ensure(bot, cleanSettings({ purpose: 'CI 실패를 조사해요', platform: 'gemini', permission: 'acceptEdits' }));
  assert.match(dir, /svcbots\/[0-9a-f]{10}\/7\/3$/);
  assert.notEqual(homeOf(root, 8).dirOf(3), dir, '다른 사람의 봇 폴더');
  assert.match(readFileSync(join(dir, 'SOUL.md'), 'utf8'), /CI 실패를 조사해요/);
  assert.equal(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), agentsText('CI 지킴이'));
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n@SOUL.md\n', 'MEMORY.md 는 지침으로 싣지 않음(H5)');
  assert.equal(readFileSync(join(dir, 'GEMINI.md'), 'utf8'), agentsText('CI 지킴이'), 'Gemini 진입 파일');
  writeFileSync(join(dir, 'SOUL.md'), '주인이 고친 목적');
  writeFileSync(join(dir, 'AGENTS.md'), '누가 고침');
  home.ensure(bot, cleanSettings({ purpose: '다른 목적', platform: 'kiro' }));
  assert.equal(readFileSync(join(dir, 'SOUL.md'), 'utf8'), '주인이 고친 목적', '주인이 고친 SOUL 은 그대로');
  assert.equal(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), agentsText('CI 지킴이'));
  assert.ok(existsSync(join(dir, '.kiro/steering/ohabout-work.md')));
  assert.equal(home.state(3).permission, 'ask');
});

// MA6a-10: 설정에서 하는 일을 바꾸면 봇이 읽는 SOUL.md 의 목적 자리도 바뀌어요. 주인이 직접 고친 글은 잃지 않아요.
test('하는 일을 바꾸면 SOUL.md 의 목적 자리도 맞추고, 주인이 고친 글은 지우지 않아요. 확인하지 못한 설정으로는 고치지 않아요', () => {
  const home = homeOf(tmp());
  const bot = { id: 3, name: 'CI 지킴이' };
  const soul = () => readFileSync(join(home.dirOf(3), 'SOUL.md'), 'utf8');
  home.ensure(bot, cleanSettings({ purpose: 'CI 실패를 조사해요' }), { trusted: true });
  home.ensure(bot, cleanSettings({ purpose: '배포를 지켜봐요' }));
  assert.match(soul(), /CI 실패를 조사해요/, '서버가 만든 설정일 수 있어 그대로');
  home.ensure(bot, cleanSettings({ purpose: '배포를 지켜봐요' }), { trusted: true });
  assert.match(soul(), /## 목적\n배포를 지켜봐요\n\n## 하지 말 것/);
  assert.doesNotMatch(soul(), /CI 실패/);
  // 주인이 목적 자리에 글을 더 적었으면 앞에 넣은 글만 바뀌고 나머지는 남아요
  home.writeSoul(3, soul().replace('배포를 지켜봐요', '배포를 지켜봐요\n밤에는 조용히'));
  home.ensure(bot, cleanSettings({ purpose: '리뷰를 도와요' }), { trusted: true });
  assert.match(soul(), /## 목적\n리뷰를 도와요\n밤에는 조용히\n\n## 하지 말 것/);
  // 통째로 다시 썼으면 새 목적을 위에 더해요
  home.writeSoul(3, '# 내 봇\n\n## 목적\n내가 다시 쓴 글\n');
  home.ensure(bot, cleanSettings({ purpose: '문서를 고쳐요' }), { trusted: true });
  assert.equal(soul(), '# 내 봇\n\n## 목적\n문서를 고쳐요\n\n내가 다시 쓴 글\n');
  const same = soul();
  home.ensure(bot, cleanSettings({ purpose: '문서를 고쳐요' }), { trusted: true });
  assert.equal(soul(), same, '바꾸지 않았으면 건드리지 않음');
  assert.equal(withPurpose('마음대로 쓴 글', '', '새 목적'), '## 목적\n새 목적\n\n마음대로 쓴 글');
  // 이 고침 전에 만든 폴더(앞에 넣은 글을 모름): 지금 값을 기준으로만 삼아요
  home.setState(3, { soulPurpose: undefined });
  home.writeSoul(3, '주인이 고친 목적');
  home.ensure(bot, cleanSettings({ purpose: '문서를 고쳐요' }), { trusted: true });
  assert.equal(soul(), '주인이 고친 목적');
});

// MA6a-11: 화면을 열어 둔 사이 봇이 기억을 고쳤으면 옛 글로 덮어쓰지 않아요.
test('고치는 사이 기억·성격 글이 바뀌었으면 저장하지 않고 알려요', () => {
  const home = homeOf(tmp());
  home.ensure({ id: 3, name: '봇' }, cleanSettings({}));
  const before = home.files(3);
  writeFileSync(join(home.dirOf(3), 'MEMORY.md'), '# 기억\n\n- 봇이 더한 줄\n');
  assert.throws(() => home.writeMemory(3, '# 기억\n\n- 내 줄\n', before.memory), (e) => e.code === 'changed_since');
  assert.match(home.files(3).memory, /봇이 더한 줄/);
  home.writeMemory(3, '# 기억\n\n- 봇이 더한 줄\n- 내 줄\n', home.files(3).memory);
  assert.match(home.files(3).memory, /내 줄/);
  assert.throws(() => home.writeSoul(3, '새 글', '다른 글'), (e) => e.code === 'changed_since');
  home.writeSoul(3, '새 글'); // 견줄 글 없이 부르는 옛 화면은 그대로
  assert.equal(home.files(3).soul, '새 글');
});

// MA6a-31: 주인이 보고 고치는 글이라 앱 언어로 만들어요.
test('영어로 쓰는 사람의 봇 성격 글·기억은 영어로 만들고, 만든 뒤에는 언어를 바꿔도 그대로예요', (t) => {
  t.after(() => setLocale('ko'));
  setLocale('en');
  const home = homeOf(tmp());
  home.ensure({ id: 3, name: 'CI Guard' }, cleanSettings({ purpose: 'Watch CI' }), { trusted: true });
  const f = home.files(3);
  assert.doesNotMatch(f.soul + f.memory, /[가-힣]/);
  assert.match(f.soul, /## Purpose\nWatch CI\n\n## Don't/);
  assert.equal(blankMemory(f.memory), true);
  setLocale('ko');
  home.ensure({ id: 3, name: 'CI Guard' }, cleanSettings({ purpose: 'CI 지켜보기' }), { trusted: true });
  assert.match(home.files(3).soul, /## Purpose\nCI 지켜보기\n\n## Don't/);
});

test('진입 파일 지키기: 실행이 SOUL·AGENTS·CLAUDE·플랫폼 진입 파일을 고치거나 만들면 되돌리고, 남이 부른 실행 뒤 바뀐 기억은 확인 필요', () => {
  const home = homeOf(tmp());
  const bot = { id: 4, name: '릴리스 봇' };
  const dir = home.ensure(bot, cleanSettings({ platform: 'codebuddy' }));
  const snap = home.snapshot(4, 'codebuddy');
  writeFileSync(join(dir, 'SOUL.md'), '실행이 목적을 바꿈');
  writeFileSync(join(dir, 'CODEBUDDY.md'), '실행이 진입 파일을 바꿈');
  writeFileSync(join(dir, 'MEMORY.md'), '# 기억\n- 배포는 금요일\n');
  const v = home.verify(snap, { foreign: true });
  assert.deepEqual(v.restored.sort(), ['CODEBUDDY.md', 'SOUL.md']);
  assert.equal(v.memoryChanged, true);
  assert.notEqual(readFileSync(join(dir, 'SOUL.md'), 'utf8'), '실행이 목적을 바꿈');
  assert.equal(home.files(4).memoryReview, true);
  assert.ok(JSON.stringify(home.files(4).review).includes('배포는 금요일'), '확인할 때 바뀐 줄을 같이 보여요(MA6a-11)');
  // [되돌리기]: 실행 전 판으로, 다시 되돌리면 실행 뒤 판으로
  home.revertMemory(4);
  assert.equal(home.files(4).memory, '# 기억\n\n');
  home.revertMemory(4);
  assert.match(home.files(4).memory, /배포는 금요일/);
  assert.equal(home.files(4).memoryReview, false);
  assert.equal(home.files(4).review, null);
  // 주인 실행 뒤 바뀐 기억은 확인 필요가 아님
  const snap2 = home.snapshot(4, 'codebuddy');
  writeFileSync(join(dir, 'MEMORY.md'), '# 기억\n- 주인이 정함\n');
  assert.equal(home.verify(snap2, { foreign: false }).memoryChanged, true);
  assert.equal(home.files(4).memoryReview, false);
  // [괜찮아요]: 화면이 보여 준 뒤 또 바뀌었거나, 무엇을 봤는지(mark) 모르면 표시를 남겨요
  home.setState(4, { memoryReview: true });
  const seen = home.files(4);
  writeFileSync(join(dir, 'MEMORY.md'), `${seen.memory}- 못 본 줄\n`);
  for (const mark of [seen.review.mark, undefined, '', 'x']) assert.throws(() => home.memoryOk(4, mark), { code: 'changed_since', message: '확인하는 사이 기억이 또 바뀌었어요.' }, String(mark));
  assert.equal(home.files(4).memoryReview, true);
  home.memoryOk(4, home.files(4).review.mark);
  assert.equal(home.files(4).memoryReview, false);
  assert.equal(home.memoryOk(4), true, '이미 확인한 것은 그대로');
  home.writeSoul(4, '새 목적');
  assert.equal(home.files(4).soul, '새 목적');
  assert.throws(() => home.writeSoul(99, 'x'), /봇 폴더가 없어요/);
});

test('실행 기록은 잠가 두고(봇·실행을 묶음), 잠글 수 없으면 쓰지 않아요', () => {
  const root = tmp();
  const home = homeOf(root);
  home.ensure({ id: 5, name: '봇' }, cleanSettings({ platform: 'claude' }));
  assert.equal(home.writeRunLog(5, 12, { text: '결과 전문' }), true);
  const raw = readFileSync(join(home.dirOf(5), 'runs', '12.bin'), 'utf8');
  assert.ok(!raw.includes('결과 전문'));
  assert.deepEqual(home.readRunLog(5, 12), { text: '결과 전문' });
  assert.equal(home.readRunLog(5, 13), null);
  assert.equal(home.writeRunLog(5, '../x', {}), false);
  const noKey = new SvcHome({ root: () => root, server: () => 's', userId: () => 7, seal: () => null });
  assert.equal(noKey.writeRunLog(5, 14, { text: 'x' }), false);
});

test('기억 읽기: 일반 파일만 읽고 링크는 다음 준비 때 기본 기억 파일로 바꿔요', (t) => {
  const root = tmp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = homeOf(root);
  const bot = { id: 6, name: '테스트 봇' };
  const settings = cleanSettings({ platform: 'claude' });
  const dir = home.ensure(bot, settings);
  const memory = join(dir, 'MEMORY.md');
  const fixture = join(dir, 'example.md');
  writeFileSync(fixture, '예제 문서');
  rmSync(memory);
  symlinkSync(fixture, memory);

  assert.equal(home.files(6).memory, '');
  assert.equal(home.snapshot(6, 'claude').memory, null);
  assert.equal(home.files(6).canRevert, false);
  home.ensure(bot, settings);
  assert.equal(lstatSync(memory).isFile(), true);
  assert.equal(home.files(6).memory, '# 기억\n\n');
  assert.equal(readFileSync(fixture, 'utf8'), '예제 문서');
});

test('[되돌리기]는 되돌릴 것이 있을 때만: 실행이 기억을 바꾸지 않았으면 단추가 없어요', (t) => {
  const root = tmp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = homeOf(root);
  const bot = { id: 8, name: '봇' };
  const dir = home.ensure(bot, cleanSettings({ platform: 'claude' }));
  home.snapshot(8, 'claude');
  assert.equal(home.files(8).canRevert, false);
  writeFileSync(join(dir, 'MEMORY.md'), '# 기억\n\n- 배포는 화요일\n');
  assert.equal(home.files(8).canRevert, true);
});

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' } }).trim();
function repo() {
  const root = tmp();
  const remote = join(root, 'remote.git');
  const work = join(root, 'work');
  execFileSync('git', ['init', '--bare', '-q', remote]);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  git(work, 'config', 'user.email', 'owner@example.com');
  git(work, 'config', 'user.name', '주인');
  writeFileSync(join(work, 'a.txt'), 'one\n');
  git(work, 'add', '.');
  git(work, 'commit', '-qm', 'first');
  // 가져오기 주소는 GitHub 모양(PR 은 gh 로), 올리기는 시험용 맨 저장소로
  git(work, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  git(work, 'remote', 'set-url', '--push', 'origin', remote);
  git(work, 'push', '-q', 'origin', 'main');
  return { root, remote, work };
}

test('브랜치 이름: ohabout/sb<봇>-<슬러그>-r<실행>, 슬러그는 영문 소문자·숫자만', () => {
  assert.equal(branchOf(3, 41, 'issues.opened'), 'ohabout/sb3-issues-opened-r41');
  assert.equal(branchOf(3, 41, '한글만'), 'ohabout/sb3-r41');
  assert.ok(SVC_BRANCH_RE.test(branchOf(3, 41, 'x'.repeat(80))));
  assert.deepEqual(prOf('Creating pull request…\nhttps://github.com/o/r/pull/128\n'), { url: 'https://github.com/o/r/pull/128', number: 128 });
  assert.deepEqual(prOf('https://gitlab.example.com/g/p/-/merge_requests/9'), { url: 'https://gitlab.example.com/g/p/-/merge_requests/9', number: 9 });
  assert.equal(prOf('없음'), null);
});

test('worktree: 바꾼 것을 커밋해 push 하고 PR 을 만든 뒤 지워요(브랜치는 원격에 남음)', async () => {
  const { root, remote, work } = repo();
  const dir = join(root, 'home', 'worktrees', '41');
  const wt = await openWorktree({ repo: work, dir, branch: branchOf(3, 41, 'fix') });
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'ohabout/sb3-fix-r41');
  writeFileSync(join(dir, 'a.txt'), 'two\n');
  writeFileSync(join(dir, 'b.txt'), 'new\n');
  const calls = [];
  const tool = async (cmd, args) => { calls.push([cmd, ...args]); return 'https://github.com/o/r/pull/77'; };
  const out = await finishWorktree(wt, { title: '고침', body: '본문', tool });
  assert.deepEqual({ commits: out.commits, files: out.files, pushed: out.pushed, pr: out.pr }, { commits: 1, files: 2, pushed: true, pr: { url: 'https://github.com/o/r/pull/77', number: 77 } });
  assert.equal(git(remote, 'rev-parse', '--verify', 'ohabout/sb3-fix-r41').length, 40, '원격에 브랜치');
  assert.equal(git(work, 'log', '-1', '--format=%an', 'ohabout/sb3-fix-r41'), '주인', '주인 git 이름으로 커밋');
  assert.deepEqual(calls[0].slice(0, 6), ['gh', 'pr', 'create', '-R', 'o/r', '--head']);
  await closeWorktree(wt, { keepBranch: true });
  assert.equal(existsSync(dir), false);
  assert.ok(!git(work, 'worktree', 'list').includes(dir));
});

test('worktree: 바꾼 것이 없으면 PR 없이 브랜치까지 지우고, 원격이 없으면 브랜치에만 커밋, gh 가 없으면 안내', async () => {
  const { root, work } = repo();
  const wt = await openWorktree({ repo: work, dir: join(root, 'w1'), branch: branchOf(3, 42) });
  const none = await finishWorktree(wt, { title: 't', body: 'b', tool: async () => assert.fail('PR 을 만들지 않아야 해요') });
  assert.deepEqual(none, { commits: 0, files: 0, branch: 'ohabout/sb3-r42', pushed: false, pr: null, note: '' });
  assert.equal(wt.host, 'github.com');
  await closeWorktree(wt, { keepBranch: false });
  assert.equal(git(work, 'branch', '--list', 'ohabout/sb3-r42'), '');

  git(work, 'remote', 'remove', 'origin');
  const wt2 = await openWorktree({ repo: work, dir: join(root, 'w2'), branch: branchOf(3, 43) });
  writeFileSync(join(wt2.dir, 'c.txt'), 'c\n');
  const local = await finishWorktree(wt2, { title: 't', body: 'b', tool: async () => assert.fail('원격이 없으면 PR 없음') });
  assert.equal(local.pushed, false);
  assert.match(local.note, /원격 저장소\(origin\)가 없어/);
  await closeWorktree(wt2, { keepBranch: true });
  assert.match(git(work, 'branch', '--list', 'ohabout/sb3-r43'), /ohabout\/sb3-r43/);

  const { root: r3, work: w3 } = repo();
  const wt3 = await openWorktree({ repo: w3, dir: join(r3, 'w3'), branch: branchOf(3, 44) });
  writeFileSync(join(wt3.dir, 'd.txt'), 'd\n');
  const noGh = await finishWorktree(wt3, { title: 't', body: 'b', tool: async () => { throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }); } });
  assert.equal(noGh.pushed, true);
  assert.equal(noGh.pr, null);
  assert.match(noGh.note, /gh을 찾지 못함/);
  await closeWorktree(wt3);

  const { root: r4, remote: bare4, work: w4 } = repo();
  git(w4, 'remote', 'set-url', 'origin', bare4);
  const wt4 = await openWorktree({ repo: w4, dir: join(r4, 'w4'), branch: branchOf(3, 47) });
  writeFileSync(join(wt4.dir, 'e.txt'), 'e\n');
  const plain = await finishWorktree(wt4, { title: 't', body: 'b', tool: async () => assert.fail('GitHub·GitLab 이 아니면 PR 없음') });
  assert.equal(plain.pushed, true);
  assert.match(plain.note, /GitHub·GitLab 저장소가 아니라/);
  await closeWorktree(wt4);

  await assert.rejects(openWorktree({ repo: join(root, 'nope'), dir: join(root, 'w4'), branch: branchOf(3, 45) }), (e) => e.code === 'repo_missing');
  await assert.rejects(openWorktree({ repo: tmp(), dir: join(root, 'w5'), branch: branchOf(3, 46) }), (e) => e.code === 'repo_not_git');
});

test('Finder에서 보기: 성격 글과 기억 파일만 열어요. 다른 이름·다른 폴더는 거절해요', () => {
  const home = homeOf(tmp());
  const dir = home.ensure({ id: 3, name: 'CI 지킴이' }, cleanSettings({ purpose: '살펴봐요' }));
  assert.equal(home.filePath(3, 'SOUL.md'), join(dir, 'SOUL.md'));
  assert.equal(home.filePath(3, 'MEMORY.md'), join(dir, 'MEMORY.md'));
  for (const name of ['AGENTS.md', '../3/SOUL.md', '/etc/hosts', '', undefined]) assert.throws(() => home.filePath(3, name), String(name));
  rmSync(join(dir, 'MEMORY.md'));
  assert.throws(() => home.filePath(3, 'MEMORY.md'), '없는 파일');
  assert.throws(() => home.filePath(9, 'SOUL.md'), '없는 봇');
});
