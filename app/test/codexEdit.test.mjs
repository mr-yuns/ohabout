import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 가짜 codex app-server(test/support/fake-codex.cjs)로 실제 runCodex 를 돌립니다: 파일을 고치는 알림이 와도
// 답은 Codex 가 쓴 글이어야 하고, 고치기 전 내용이 보관되어 되돌릴 수 있어야 합니다.
// 이 Mac 에 진짜 codex 가 설치돼 있어도 그것을 띄우지 않게, 실행 파일의 위치를 가짜로 직접 정해 둡니다(setLocation).
test('Codex 가 파일을 고쳐도 답은 그대로 받고, 고치기 전 내용으로 되돌릴 수 있음', () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-home-'));
  try {
    const bin = join(home, '.local', 'bin');
    const work = join(home, 'work');
    mkdirSync(bin, { recursive: true });
    mkdirSync(work);
    // 지금 시험을 돌리는 node 로 가짜 서버를 띄우는 한 줄짜리 실행 파일(PATH 에 node 가 없어도 돌게).
    const fake = join(bin, 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    writeFileSync(join(work, 'a.txt'), 'old');
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const script = `
      import { readFileSync, writeFileSync } from 'node:fs';
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(join(home, '.local', 'bin', 'codex'))});
      const { runCodex } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      const { undoKeeper, undoRestore } = await import(${JSON.stringify(`${app}undo.mjs`)});
      const keeper = undoKeeper(${JSON.stringify(join(home, 'undo'))});
      const feed = [];
      let started, completed;
      const r = await runCodex({ mode: 'chat', cwd: ${JSON.stringify(work)}, prompt: 'x', system: '', askApproval: async () => 'deny',
        onEdit(path, options) { started = options?.completionExpected; keeper.keep(path, options); },
        onEditDone(path) { completed = readFileSync(path, 'utf8'); keeper.finished(path); writeFileSync(path,'다른 세션의 편집'); },
        onPart: (p) => feed.push(p) });
      const saved = keeper.save('c1');
      const after = readFileSync(${JSON.stringify(join(work, 'a.txt'))}, 'utf8');
      let conflict;
      try { undoRestore(${JSON.stringify(join(home, 'undo'))}, saved.id); } catch (e) { conflict = e.code; }
      writeFileSync(${JSON.stringify(join(work,'a.txt'))}, 'new');
      const count = undoRestore(${JSON.stringify(join(home, 'undo'))}, saved.id);
      console.log(JSON.stringify({ text: r.text, parts: r.parts, files: saved?.files, after, count, started, completed, conflict, restored: readFileSync(${JSON.stringify(join(work, 'a.txt'))}, 'utf8') }));
      process.exit(0);`;
    const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: work, FAKE_CODEX_MODE: 'edit-finish' }, encoding: 'utf8', timeout: 20000 });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout.trim().split('\n').at(-1));
    assert.equal(out.text, '진짜 답');
    assert.deepEqual(out.files, ['a.txt']);
    assert.deepEqual([out.started, out.completed, out.after, out.conflict], [true, 'new', '다른 세션의 편집', 'undo_conflict']);
    assert.equal(out.count, 1);
    assert.equal(out.restored, 'old');
    // 고친 파일은 diff 조각 하나로 남습니다(파일 이름, 넣은·지운 줄 수, diff).
    assert.deepEqual(out.parts.map(({ kind, file, added, removed, diff, status }) => ({ kind, file, added, removed, diff, status })), [{ kind: 'diff', file: 'a.txt', added: 1, removed: 1, diff: '@@ -1 +1 @@\n-old\n+new\n', status: 'done' }]);
  } finally {
    // 치우기는 되는 데까지만 합니다(치우다 난 오류가 위의 확인 결과를 가리지 않게).
    try { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});
