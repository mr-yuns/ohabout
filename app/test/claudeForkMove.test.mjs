// 작업 공간의 사본 폴더에서 만든 Claude 세션을 복사하면, 복사한 것은 이어 갈 폴더의 세션이에요: 사본이 없어진 뒤에도 읽기·이름·다시 복사·삭제가 그 폴더로 돼요.
// 실제 SDK 를 쓰되 설정 폴더는 임시 폴더예요(토큰을 쓰지 않는 파일 일만).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'fork-move-')));
const configDir = process.env.CLAUDE_CONFIG_DIR = join(base, 'cfg');
const claude = await import('../electron/ai/claude.mjs');
const { projectDirName } = await import('../electron/sessionFiles.mjs');

test('이어 갈 폴더의 자리로 옮기지 못해도 복사는 되고, 링크 너머에는 쓰지 않아요', async () => {
  const from = join(base, 'one'), to = join(base, 'two'), away = join(base, 'away'), projects = join(configDir, 'projects');
  for (const p of [from, to, away, join(projects, projectDirName(from))]) mkdirSync(p, { recursive: true });
  symlinkSync(away, join(projects, projectDirName(to)));
  const sid = crypto.randomUUID(), uuid = crypto.randomUUID();
  writeFileSync(join(projects, projectDirName(from), `${sid}.jsonl`), `${JSON.stringify({ parentUuid: null, isSidechain: false, userType: 'external', cwd: from, sessionId: sid, version: '2.1.0', type: 'user', message: { role: 'user', content: '안녕' }, uuid, timestamp: '2026-12-29T00:00:00.000Z' })}\n`);
  const id = await claude.forkClaudeSession(sid, { dir: from, to });
  assert.ok(existsSync(join(projects, projectDirName(from), `${id}.jsonl`)));
  assert.deepEqual(readdirSync(away), []);
});

test('작업 공간 사본에서 복사한 Claude 세션: 이어 갈 폴더의 자리에 있고, 사본이 없어져도 읽기·이름·다시 복사·삭제가 돼요', async (t) => {
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const folder = join(base, 'repo'), copy = join(base, 'workspaces', 'room-1', 'repo');
  const projects = join(configDir, 'projects'), place = (p) => join(projects, projectDirName(p));
  for (const p of [folder, copy, place(copy)]) mkdirSync(p, { recursive: true });
  const sid = crypto.randomUUID(), [u1, u2] = [crypto.randomUUID(), crypto.randomUUID()];
  const row = (uuid, parentUuid, type, content) => JSON.stringify({ parentUuid, isSidechain: false, userType: 'external', cwd: copy, sessionId: sid, version: '2.1.0', type, message: { role: type, content }, uuid, timestamp: '2026-12-29T00:00:00.000Z' });
  writeFileSync(join(place(copy), `${sid}.jsonl`), `${row(u1, null, 'user', '안녕')}\n${row(u2, u1, 'assistant', [{ type: 'text', text: '네' }])}\n`);
  const at = (id) => readdirSync(projects).filter((d) => existsSync(join(projects, d, `${id}.jsonl`)));

  const id = await claude.forkClaudeSession(sid, { dir: copy, to: folder, title: '복사' });
  assert.deepEqual([at(id), at(sid)], [[projectDirName(folder)], [projectDirName(copy)]], '원래 세션은 그대로');
  rmSync(join(base, 'workspaces'), { recursive: true });
  assert.equal((await claude.claudeSessionMessages(id, folder)).length, 2);
  await claude.renameClaudeSession(id, '새 이름', folder);
  assert.equal(await claude.claudeSessionTitle(id, folder), '새 이름');
  const again = await claude.forkClaudeSession(id, { dir: folder });
  assert.deepEqual(at(again), [projectDirName(folder)]);
  await claude.deleteClaudeSession(id, folder);
  assert.deepEqual([at(id), at(again), at(sid)], [[], [projectDirName(folder)], [projectDirName(copy)]], '그 세션만 삭제');
});
