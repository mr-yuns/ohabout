import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyUndoFiles } from '../electron/undoCopy.mjs';
import { writePicked } from '../electron/dialogText.mjs';
import { isLocalError, saidError } from '../electron/localError.mjs';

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

test('사람이 고른 자리(USB 등)에 쓰다 공간이 부족하면 Mac 의 공간을 비우라고 하지 않고, 그 저장이 안 됐다고 말함', async () => {
  for (const code of ['ENOSPC', 'EDQUOT']) {
    const full = () => { throw Object.assign(new Error(`${code}: no space left on device, write`), { code, syscall: 'write' }); };
    const e = await writePicked(full).catch((x) => x);
    assert.deepEqual([e.message, e.code, isLocalError(e)], ['디스크 공간이 부족해 파일을 저장하지 못했어요.', 'save_failed', true]);
    try { full(); } catch (raw) { assert.doesNotMatch(saidError(raw), /Mac/, '작업 폴더가 외장 디스크일 수 있어 공통 글도 어느 디스크인지 말하지 않음'); }
  }
  assert.equal(await writePicked(async () => 'ok'), 'ok');
  // 저장할 곳을 묻는 요청은 모두 이 길로 씀
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const asks = main.split(/\n(?=handle\(|async function |function )/).filter((part) => /await askSavePath\(|copyUndoFiles\(/.test(part));
  assert.equal(asks.length, 8);
  for (const part of asks) { assert.match(part, /await writePicked\(\(\) => /); assert.doesNotMatch(part, /\n  (?:const saved = )?(?:writeFileSync|copyFileSync|copyUndoFiles)\(/, part.slice(0, 60)); }
});
