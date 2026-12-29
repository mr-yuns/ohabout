// 변경 사항 창의 바꾸는 동작이 도중에 멈출 때: 두 번 누름, 쓸 수 없는 git 폴더, 휴지통으로 옮긴 뒤의 실패. 커밋이 필요한 것은 lfsReview.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { reviewAct, runGit } from '../electron/gitReview.mjs';
import { lockedOut, unreadOut } from '../electron/lfsFiles.mjs';
import { isLocalError } from '../electron/localError.mjs';
import { BASE, bytes, g, lfsRepo, lfsSetup, write } from './fixtures/lfsRepo.mjs';

const T = { timeout: 60_000 };
let n = 0;
const trashBox = () => { const box = join(BASE, `trash${n += 1}`); mkdirSync(box); const moved = []; return { moved, trash: async (p) => { moved.push(p.split('/').at(-1)); renameSync(p, join(box, String(moved.length))); } }; };
const later = () => { let done; const p = new Promise((r) => { done = r; }); return { p, done }; };

test('되돌리기를 두 번 누르면 확인 창은 하나. 끝난 뒤에는 다시 할 수 있고, 다른 파일은 막지 않음', T, async () => {
  const repo = lfsRepo();
  for (const f of ['a.txt', 'b.txt']) write(repo, f, '1\n');
  const { moved, trash } = trashBox();
  const asked = [];
  const answer = later();
  const act = (path, confirm = async (x) => { asked.push(x.name); return answer.p; }) => reviewAct(repo, { scope: 'uncommitted', action: 'revert', path }, { confirm, trash });
  const both = [act('a.txt'), act('a.txt')]; // 어느 것이 먼저 저장소를 열지는 정해져 있지 않아요
  assert.deepEqual(await Promise.race(both), { cancelled: true }, '하나는 답을 기다리지 않고 끝남');
  const other = act('b.txt', async () => false);
  assert.deepEqual(await other, { cancelled: true });
  answer.done(false);
  assert.deepEqual(await Promise.all(both), [{ cancelled: true }, { cancelled: true }]);
  assert.deepEqual([asked, moved], [['a.txt'], []]);
  assert.deepEqual(await act('a.txt', async () => true), { ok: true }, '그만둔 뒤 다시');
  assert.deepEqual(moved, ['a.txt']);
  await assert.rejects(act('a.txt', async () => true), (e) => e.code === 'review_changed', '실패해도 표시가 남지 않음');
  await assert.rejects(act('a.txt', async () => true), (e) => e.code === 'review_changed');
});

test('휴지통으로 옮긴 뒤 실패하면 옮긴 것이 휴지통에 있다고 알림', T, async () => {
  const repo = lfsRepo({ plain: { 'new.txt': 'n\n' } });
  const { moved, trash } = trashBox();
  const broken = (cwd, args, o) => (args.includes('rm') ? Promise.resolve({ code: 1, out: '', err: 'fatal: x', over: false }) : runGit(cwd, args, o));
  const revert = (more) => reviewAct(repo, { scope: 'uncommitted', action: 'revert', path: 'new.txt' }, { confirm: async () => true, trash, ...more });
  await assert.rejects(revert({ run: broken }), (e) => isLocalError(e) && e.code === 'review_git' && e.message === 'git이 변경을 적용하지 못했어요. 휴지통에 있는 파일: new.txt');
  assert.deepEqual(moved, ['new.txt']);
  // 하나도 옮기지 못했으면 휴지통 이야기를 하지 않음
  write(repo, 'new.txt', 'n\n');
  await assert.rejects(revert({ trash: async () => { throw new Error('no trash'); } }), (e) => !/휴지통에 있는/.test(e.message));
});

test('git 폴더에 쓸 수 없으면 그 까닭을 바로 알리고 휴지통으로도 옮기지 않음', T, async () => {
  const big = { 'a.bin': bytes(900) };
  const repo = lfsRepo({ big, plain: { 'new.txt': 'n\n' } });
  lfsSetup({ config: 'required', program: true });
  write(repo, 'b.txt', '1\n');
  write(repo, 'b.bin', bytes(500));
  const { moved, trash } = trashBox();
  const act = (action, path) => reviewAct(repo, { scope: 'uncommitted', action, path }, { confirm: async () => true, trash });
  const denied = (e) => isLocalError(e) && e.code === 'review_no_write' && e.message === '이 폴더에 쓸 수 없어요. 폴더 권한을 확인해 주세요.';
  rmSync(join(repo, '.git/lfs/tmp'), { recursive: true, force: true });
  chmodSync(join(repo, '.git/lfs'), 0o555);
  chmodSync(join(repo, '.git'), 0o555);
  try {
    const from = Date.now();
    await assert.rejects(act('stage', 'b.txt'), denied);
    await assert.rejects(act('stage', 'b.bin'), denied, 'LFS 파일');
    await assert.rejects(act('unstage', 'new.txt'), denied);
    await assert.rejects(act('revert', 'new.txt'), denied);
    assert.ok(Date.now() - from < 8000, '잠긴 것으로 보고 기다리지 않음');
    assert.deepEqual([moved, existsSync(join(repo, 'new.txt'))], [[], true]);
  } finally { chmodSync(join(repo, '.git'), 0o755); chmodSync(join(repo, '.git/lfs'), 0o755); }
  assert.match(g(repo, 'ls-files'), /new\.txt/);
});

test('읽을 수 없는 파일을 담으면 쓸 수 없다고 하지 않고 그 이름을 알림', T, async () => {
  const repo = lfsRepo();
  lfsSetup({ config: 'required', program: true });
  for (const f of ['읽기 b.txt', 'c.txt']) write(repo, f, '1\n');
  write(repo, 'd.bin', bytes(300));
  const act = (action, path) => reviewAct(repo, { scope: 'uncommitted', action, path }, { confirm: async () => true });
  const unread = (name) => (e) => isLocalError(e) && e.code === 'review_unread' && e.message === `읽을 수 없는 파일이 있어 담지 못했어요: ${name}`;
  chmodSync(join(repo, '읽기 b.txt'), 0);
  try {
    await assert.rejects(act('stage', '읽기 b.txt'), unread('읽기 b.txt'));
    await assert.rejects(act('stageAll'), unread('읽기 b.txt'));
  } finally { chmodSync(join(repo, '읽기 b.txt'), 0o644); }
  chmodSync(join(repo, 'd.bin'), 0);
  try { await assert.rejects(act('stage', 'd.bin'), unread('d.bin'), 'LFS 파일'); } finally { chmodSync(join(repo, 'd.bin'), 0o644); }
  await act('stageAll');
  assert.deepEqual(unreadOut('error: open("a/b"): Permission denied\nerror: unable to index file \'a/b\'\nfatal: updating files failed'), ['a/b']);
  assert.deepEqual(unreadOut('error: open("/r/.git/objects/x"): Permission denied\nfatal: Unable to create \'/r/.git/index.lock\': Permission denied'), []);
});

test('인덱스가 잠겨 실패한 것과 쓸 수 없어 실패한 것을 가림', () => {
  assert.equal(lockedOut("fatal: Unable to create '/r/.git/index.lock': File exists.\n\nAnother git process seems to be running"), true);
  for (const why of ['Permission denied', 'Read-only file system', 'Operation not permitted']) assert.equal(lockedOut(`fatal: Unable to create '/r/.git/index.lock': ${why}`), false, why);
  assert.equal(lockedOut('fatal: pathspec'), false);
});
