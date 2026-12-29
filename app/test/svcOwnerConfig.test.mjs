// 주인의 git 설정이 서비스 봇의 커밋·push 결과를 바꾸지 않는지(serviceBots/worktree.mjs).
// git 은 메모리 가짜예요(폴더와 관리 폴더는 진짜). 진짜 git 의 것은 svcFiltersRun.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { branchOf, finishWorktree, openWorktree } from '../electron/serviceBots/worktree.mjs';
import { memGit } from './fixtures/memGit.mjs';

const RUN = 12;
const branch = branchOf(3, RUN);
function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'svc-rerun-')));
  const top = join(root, 'repo');
  mkdirSync(top);
  const git = memGit(top);
  const dir = join(root, 'bot', 'worktrees', String(RUN));
  return { git, dir, open: () => openWorktree({ repo: top, dir, branch, gitRun: git.gitRun }) };
}
test('주인의 git 설정이 결과를 바꾸지 않아요: 새 파일·한글 이름이 확인 목록에 그대로, 태그와 하위 모듈은 올리지 않음', async () => {
  const { git, open } = setup();
  git.hideNew = true;
  const wt = await open();
  writeFileSync(join(wt.dir, '새 글.md'), '글\n');
  const seen = [];
  const r = await finishWorktree(wt, { title: 't', body: 'b', gitRun: git.gitRun, tool: async () => 'https://github.com/o/r/pull/1', approve: async (files) => { seen.push(...files); return true; }, filters: { hold: async () => ({ blocked: [], kind: '', held: [] }), sent: async () => ({ blocked: [], kind: '', lfs: false, moved: [] }) } });
  assert.deepEqual([seen, r.changed, r.pr?.number], [['새 글.md'], ['새 글.md'], 1]);
  const push = git.calls.find((c) => c.startsWith('push'));
  assert.match(push, /^push --no-follow-tags --recurse-submodules=no origin [0-9a-f]+:refs\/heads\/ohabout\//);
});
