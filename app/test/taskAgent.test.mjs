// 옛 "내 AI에게 맡기기"의 작업용 worktree(taskWorktree.mjs) 시험: 업데이트 전에 남은 옛 폴더 지우기·앱을 켤 때 정리. 만들기는 5단계에서 지워 시험 도우미(support/oldTaskWorktree.mjs)가 옛 앱처럼 만들어요.
// 맡긴 일을 실제로 돌리던 규칙(읽기 명령 판별·정책·훅·Claude·Codex 실행 옵션·승인 요청)은 3b 검토 G4 에서 그 실행 갈래와 함께 없앴어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TaskWorktrees, worktreeName } from '../electron/taskWorktree.mjs';
import { oldTaskWorktree, touchOldTaskWorktree } from './support/oldTaskWorktree.mjs';

function gitRepo() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-wt-')));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' } }).trim();
  g('init', '-q', '-b', 'main');
  mkdirSync(join(repo, 'app'));
  writeFileSync(join(repo, 'app', 'a.js'), 'one\n');
  g('add', '.');
  g('commit', '-q', '-m', 'one');
  return { base, repo, g };
}

test('옛 작업용 worktree 지우기: 업데이트 전에 남은 폴더(원래 체크아웃은 그대로)를 worktree 목록·ohabout 참조까지 정리하고, 앱 폴더 밖은 지우지 않음', async () => {
  const { base, repo, g } = gitRepo();
  try {
    writeFileSync(join(repo, 'app', 'a.js'), 'dirty\n'); // 커밋하지 않은 변경
    const root = join(base, 'task-worktrees');
    const place = oldTaskWorktree(root, 7, 'e-1', join(repo, 'app'));
    assert.equal(place.dir, join(root, worktreeName(7, 'e-1')));
    assert.equal(place.cwd, join(place.dir, 'app'));
    assert.equal(readFileSync(join(place.cwd, 'a.js'), 'utf8'), 'one\n');
    assert.ok(g('worktree', 'list').includes(place.dir));
    execFileSync('git', ['update-ref', 'refs/ohabout/pr-9', 'HEAD'], { cwd: place.dir }); // 옛 내 AI 가 받아 둔 참조
    const wt = new TaskWorktrees(root);
    assert.equal(typeof wt.ensure, 'undefined', '새로 만드는 길은 없음(5단계)');
    await wt.remove(7, 'e-1');
    assert.equal(existsSync(place.dir), false);
    assert.ok(!g('worktree', 'list').includes(place.dir), 'worktree 목록에서도 정리');
    assert.equal(g('for-each-ref', 'refs/ohabout/'), '', 'ohabout 참조 정리');
    assert.equal(g('status', '--porcelain'), 'M app/a.js', '원래 체크아웃은 그대로');
    assert.equal(await wt.removeDir(repo), false, '앱 폴더 밖은 지우지 않음');
    assert.ok(existsSync(repo));
    assert.equal(await wt.remove(7, 'missing'), true, '없는 폴더는 아무것도 하지 않음');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('옛 작업용 worktree 정리: 앱을 켤 때 오래 쓰지 않은 것만 지움', async () => {
  const { base, repo } = gitRepo();
  try {
    let now = Date.now();
    const root = join(base, 'task-worktrees');
    const wt = new TaskWorktrees(root, { now: () => now });
    const a = oldTaskWorktree(root, 1, 'old', repo, { at: now });
    const b = oldTaskWorktree(root, 1, 'new', repo, { at: now });
    now += 2 * 864e5;
    touchOldTaskWorktree(b.dir, { top: b.top, roomId: '1', entryId: 'new', made: now - 2 * 864e5, used: now }); // 옛 앱이 다시 씀
    now += 2 * 864e5;
    assert.equal(await wt.sweep(), 1);
    assert.equal(existsSync(a.dir), false);
    assert.equal(existsSync(b.dir), true);
    utimesSync(b.dir, new Date(0), new Date(0));
    assert.equal(await wt.sweep({ keep: () => true }), 0, '남길 것은 남김');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
