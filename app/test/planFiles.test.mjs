// 바뀐 파일의 수·[변경 보기]·[되돌리기]가 같은 목록을 쓰는지(S2A-13): 플랫폼이 자기 폴더에 적는 계획 파일은 모두에서 빠지고, 저장소 밖이라도 시킨 파일은 모두에 남아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveFeed } from '../electron/ai/feed.mjs';
import { finishTool, refOf, showTool } from '../electron/ai/claude.mjs';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { isPlanFile } from '../electron/planFiles.mjs';
import { undoKeeper } from '../electron/undo.mjs';
import { reviewListIn } from '../electron/gitReview.mjs';
import { reviewRemoteList } from '../electron/remoteReview.mjs';
import { changedFiles, runCounts, undoScope } from '../src/lib/aiParts.js';
import { turnFiles } from '../src/lib/review.js';

const PLAN = join(homedir(), '.claude', 'plans', 'exitplanmode-mighty-nautilus.md');

test('계획 파일: 플랫폼 폴더의 plans 바로 아래 md 만. 저장소의 plans 폴더와 그 폴더에서 일할 때의 파일은 사람의 것', () => {
  const at = (path, cwd = '/w/shop', env = {}) => isPlanFile(path, cwd, { home: '/h', env });
  assert.equal(at('/h/.claude/plans/a.md'), true);
  assert.equal(at('/cfg/plans/a.md', '/w/shop', { CLAUDE_CONFIG_DIR: '/cfg' }), true);
  for (const f of ['.codex', '.gemini', '.local/share/opencode']) assert.equal(at(`/h/${f}/plans/a.md`), true, `다른 플랫폼의 폴더도: ${f}`);
  for (const path of ['/h/.codex/worktrees/ab12/shop/docs/plans/q3.md', '/h/.claude/skills/release/plans/template.md', '/h/.claude/plans/old/a.md', '/h/.gemini/tmp/1/plans/a.md']) assert.equal(at(path), false, `정해진 자리가 아님: ${path}`);
  assert.equal(at('/h/.claude/CLAUDE.md'), false, '시킨 설정 파일');
  assert.equal(at('/h/.claude/plans/a.sh'), false);
  assert.equal(at('/w/shop/.claude/plans/a.md'), false, '저장소 안');
  assert.equal(at('/w/shop/plans/a.md'), false);
  assert.equal(at('/h/notes/plans/a.md'), false, '참고 폴더');
  assert.equal(at('/h/.claude/plans/a.md', '/h/.claude'), false, '그 폴더에서 일하는 중');
  assert.equal(at('/h/.claude/plans/../CLAUDE.md'), false);
  assert.equal(at(''), false);
  assert.equal(at('plans/a.md'), false);
});

test('Claude: 계획 파일은 바뀐 파일·되돌리기·참고 자료에 없고, 저장소 밖의 시킨 파일은 세 곳에 모두 있다', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plan-files-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'work'), out = join(root, 'ref', 'note.md');
  mkdirSync(cwd); mkdirSync(join(root, 'ref'));
  const feed = liveFeed(null);
  const keeper = undoKeeper(join(root, 'undo'), 'room1', { cwd });
  const write = (id, path, real = true) => {
    showTool(feed, id, 'Write', { file_path: path, content: '글\n' }, false, [], '', { live: true, cwd });
    keeper.keep(path, { completionExpected: true, edit: id });
    if (real) writeFileSync(path, '글\n');
    keeper.finished(path, id);
    finishTool(feed, { tool_use_id: id, content: 'File created' }, null, { status: 'done' });
  };
  write('p', PLAN, false); // 실제 홈에는 쓰지 않아요
  write('a', join(cwd, 'q1.txt'));
  write('b', out);
  const parts = keeper.mark(feed.parts());
  const card = changedFiles(parts).files;
  assert.deepEqual(card.map((f) => f.path), [join(cwd, 'q1.txt'), out]);
  const step = parts.find((p) => p.id === 'p');
  assert.deepEqual([step.kind, step.status, step.target], ['tool', 'done', 'exitplanmode-mighty-nautilus.md'], '한 일로는 남음');
  assert.equal(step.group, 'other', '파일 고침으로 세지 않음');
  assert.deepEqual(runCounts(parts).kinds, [['mcp', 1], ['edit', 2]]);
  const undo = keeper.save('x');
  assert.deepEqual(undo.files, ['q1.txt', 'note.md']);
  assert.equal(undoScope(undo, card).n, 2);
  assert.equal(refOf('Read', { file_path: PLAN }, cwd), null);
  assert.deepEqual(refOf('Read', { file_path: out }, cwd), ['file', 'note.md']);
  // [변경 보기]: 고른 폴더 안의 것은 git 이, 어느 폴더에도 없는 것은 그 경로를 따로 알려 줘 창이 이 차례의 기록으로 그려요
  const turn = turnFiles([{ type: 'ai', parts }]);
  const list = await reviewListIn([cwd], { folder: 0, scope: 'turn', paths: turn.map((f) => f.path) });
  assert.deepEqual(list.outside, [out]);
  assert.equal('outside' in reviewRemoteList(list), false, '폴더 밖의 경로는 폰에 보내지 않음');
  assert.equal('outside' in await reviewListIn([cwd], { folder: 0, scope: 'uncommitted' }), false);
});

test('ACP: 계획 파일의 diff 는 고친 파일이 아니라 도구 한 줄, 읽은 계획도 참고 자료가 아니다', () => {
  const feed = liveFeed(null);
  const route = updateTranslator(feed, { cwd: '/w/shop' });
  const plan = join(homedir(), '.gemini', 'plans', 'a.md');
  route({ sessionUpdate: 'tool_call', toolCallId: '1', kind: 'edit', title: 'Write a.md', status: 'completed', locations: [{ path: plan }], content: [{ type: 'diff', path: plan, oldText: null, newText: '계획' }] });
  route({ sessionUpdate: 'tool_call', toolCallId: '2', kind: 'read', title: 'Read a.md', status: 'completed', locations: [{ path: plan }] });
  route({ sessionUpdate: 'tool_call', toolCallId: '3', kind: 'edit', title: 'Edit x', status: 'completed', content: [{ type: 'diff', path: '/ref/x.md', oldText: 'a', newText: 'b' }] });
  assert.deepEqual(changedFiles(feed.parts()).files.map((f) => f.path), ['/ref/x.md']);
  assert.deepEqual([feed.parts().find((p) => p.id === '1').kind, feed.parts().find((p) => p.id === '1').group], ['tool', 'other']);
  assert.deepEqual(feed.refs(), []);
});

test('되돌리기 보관을 만드는 자리가 모두 작업 폴더를 넘긴다', () => {
  const src = (f) => readFileSync(new URL(`../electron/${f}`, import.meta.url), 'utf8');
  for (const f of ['orchestrator.mjs', 'soloRunner.mjs']) assert.match(src(f), /const keeper = [^\n]*undoKeeper\([^\n]*, \{ cwd, wrote: [^\n}]+, owner: [^\n}]+ \}\)/, f);
  assert.match(src('orchestrator.mjs'), /onEdit: \(path, options\) => \{ if \(!isPlanFile\(path, cwd\)\) this\.bgEdit/, '차례 사이의 고침도');
});
