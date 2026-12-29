import { dirname, join, relative, sep } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { t } from '../core/i18n/index.mjs';

// 보관한 원본들 사이의 상대 경로를 유지합니다. 같은 이름의 파일도 어떤 폴더에 있었는지 알아볼 수 있습니다.
export function copyUndoFiles(destination, record) {
  const originals = record.filter(file => file.existed);
  if (!originals.length) return { folder: null, files: [] };
  let root = dirname(originals[0].path);
  for (const file of originals) {
    while (relative(root, file.path).startsWith('..' + sep) || relative(root, file.path) === '..') root = dirname(root);
  }
  const folder = mkdtempSync(join(destination, `${t('desktop.dialog.undoFolder')}-`));
  const files = [];
  try {
    for (const original of originals) {
      const name = relative(root, original.path);
      const target = join(folder, name);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, Buffer.from(original.content, 'base64'), { flag: 'wx', mode: 0o600 });
      files.push(name);
    }
    return { folder, files };
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}
