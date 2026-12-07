import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyUndoFiles } from '../electron/undoCopy.mjs';

test('되돌리기 충돌 때 이전 원본만 새 폴더에 따로 저장하고 원본은 건드리지 않는다', () => {
  const root = mkdtempSync(join(tmpdir(), 'undo-copy-'));
  try {
    const saved = copyUndoFiles(root, [
      { path: '/a/계획.md', existed: true, content: Buffer.from('이전 계획').toString('base64') },
      { path: '/b/계획.md', existed: true, content: Buffer.from('다른 이전 계획').toString('base64') },
      { path: '/c/새 파일.txt', existed: false },
    ]);
    assert.equal(saved.files.length, 2);
    assert.deepEqual(saved.files, ['a/계획.md', 'b/계획.md']);
    assert.equal(readFileSync(join(saved.folder, 'a', '계획.md'), 'utf8'), '이전 계획');
    assert.equal(readFileSync(join(saved.folder, 'b', '계획.md'), 'utf8'), '다른 이전 계획');
    assert.deepEqual(copyUndoFiles(root, [{path:'/c/새 파일.txt',existed:false}]), {folder:null, files:[]});
    assert.equal(readdirSync(root).length, 1, '작업 전에 파일이 없으면 빈 폴더도 만들지 않음');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
