// 같은 폴더에서 함께 돈 다른 작업의 고침을 이 작업의 "바뀐 파일"에 세지 않음(S2A 어색한 것 2).
// 파일 도구가 남긴 기록(undo.mjs)으로 처음부터 끝까지 이어지는 것만 빼고, 되돌리기가 만지는 파일은 그대로예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { folderChanges, snapshotFolder, toolFiles } from '../electron/folderChanges.mjs';
import { undoKeeper, undoRestore } from '../electron/undo.mjs';
import { ToolWrites } from '../electron/toolWrites.mjs';

// 작업 둘이 한 폴더를 써요: mine 이 보는 작업, other 가 함께 도는 작업
async function world(run, { git = '' } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ohabout-writes-')), undo = mkdtempSync(path.join(os.tmpdir(), 'ohabout-writes-undo-'));
  const at = (name) => path.join(dir, name), put = (name, text) => writeFileSync(at(name), text);
  try {
    put('mine.js', 'a\n'); put('theirs.js', 'one\n'); put('both.js', 'x\n'); put('gone.js', 'bye\n');
    if (git) {
      const g = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore' });
      g('init', '-q'); g('add', '-A');
      if (git === 'commit') g('commit', '-qm', 'first');
    }
    const writes = new ToolWrites();
    const task = (owner) => {
      const keeper = undoKeeper(undo, 'solo', { cwd: dir, wrote: writes.by(owner) });
      let n = 0;
      return { keeper, edit(name, text) {
        const edit = `${owner}-${++n}`;
        keeper.keep(at(name), { completionExpected: true, edit });
        if (text === null) rmSync(at(name)); else put(name, text);
        keeper.finished(at(name), edit);
        return { id: edit, kind: 'diff', file: name, path: at(name), status: 'done', added: 1, removed: 1 };
      } };
    };
    const mine = task('solo:claude:me'), other = task('solo:codex:them');
    const others = writes.others('solo:claude:me', writes.now());
    const before = await snapshotFolder(dir);
    const names = async (parts = []) => (await folderChanges(before, { ...toolFiles(parts), others })).map((p) => p.file).sort();
    await run({ dir, undo, at, put, mine, other, names, before, writes });
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(undo, { recursive: true, force: true }); }
}

for (const git of ['', 'add', 'commit']) {
  test(`다른 작업의 도구가 고친·만든·지운 파일은 세지 않고, 주인을 모르는 파일은 그대로 셈(${{ add: '아직 커밋이 없는 git 저장소', commit: 'git 저장소' }[git] || '보통 폴더'})`, () => world(async ({ put, mine, other, names, undo, at }) => {
    const part = mine.edit('mine.js', 'b\n');
    other.edit('theirs.js', 'two\n');
    other.edit('theirs.js', 'three\n'); // 두 번 고쳐도 이어져요
    other.edit('new.test.js', 'made\n');
    other.edit('gone.js', null);
    put('shell.txt', '누가 만들었는지 모름\n');
    assert.deepEqual(await names([part]), ['shell.txt']);
    // 되돌리기는 이 작업의 도구가 고친 파일만 만져요
    const saved = mine.keeper.save('turn');
    assert.deepEqual(saved.files, ['mine.js']);
    assert.equal(undoRestore(undo, saved.id), 1);
    assert.equal(readFileSync(at('mine.js'), 'utf8'), 'a\n');
    assert.equal(readFileSync(at('theirs.js'), 'utf8'), 'three\n', '다른 작업의 고침은 그대로');
  }, { git }));
}

test('다른 작업이 고친 파일을 이 작업의 명령도 바꿨으면 셈(앞이든 뒤든 사이든)', () => world(async ({ put, other, names }) => {
  other.edit('theirs.js', 'two\n'); put('theirs.js', 'two 그리고 명령\n'); // 뒤에 바꿈
  put('both.js', '명령이 먼저\n'); other.edit('both.js', '그다음 도구\n'); // 앞에 바꿈
  other.edit('mine.js', 'b\n'); put('mine.js', 'c\n'); other.edit('mine.js', 'd\n'); // 사이에 바꿈
  assert.deepEqual(await names(), ['both.js', 'mine.js', 'theirs.js']);
}));

test('이 차례보다 먼저 한 고침이나 이 작업의 고침으로는 빼지 않음', () => world(async ({ put, mine, other, names, writes, dir, at }) => {
  mine.edit('theirs.js', 'two\n');
  assert.deepEqual(await names(), ['theirs.js'], '도구가 알리지 못한 내 고침은 셈');
  // 앞 차례에 다른 작업이 A→B 로 고쳤다가 되돌아온 뒤, 이번에는 이 작업의 명령이 A→B 로 바꿈
  other.edit('both.js', 'y\n');
  put('both.js', 'x\n');
  const next = writes.others('solo:claude:me', writes.now()), snap = await snapshotFolder(dir);
  put('both.js', 'y\n');
  const later = new Date(Date.now() + 5000); utimesSync(at('both.js'), later, later);
  assert.deepEqual((await folderChanges(snap, { others: next })).map((p) => p.file), ['both.js']);
}));

test('거절됐거나 누가 썼는지 분명하지 않은 고침은 적지 않음', () => world(async ({ put, other, names, at }) => {
  other.keeper.keep(at('theirs.js'), { completionExpected: true, edit: 'no' });
  other.keeper.keep(at('theirs.js'), { edit: 'no', dropped: 'denied' });
  put('theirs.js', '명령이 바꿈\n');
  other.keeper.keep(at('both.js'), { completionExpected: true, edit: 'twice' });
  put('both.js', '사이에 바뀜\n');
  other.keeper.keep(at('both.js'), { completionExpected: true, edit: 'twice' }); // 같은 고침을 또 알렸는데 그사이 바뀜
  put('both.js', '끝\n'); other.keeper.finished(at('both.js'), 'twice');
  assert.deepEqual(await names(), ['both.js', 'theirs.js']);
}));

test('기억하는 파일 수에는 끝이 있음', () => {
  const w = new ToolWrites();
  for (let i = 0; i < 2100; i++) w.by('a')(`/f${i}`, 'x', 'y');
  assert.equal(w.files.size, 2000);
  assert.equal(w.others('b', 0)('/f0', 'x', 'y'), false);
  assert.equal(w.others('b', 0)('/f2099', 'x', 'y'), true);
});
