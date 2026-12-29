import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, '..', 'core', 'i18n');
const COPY = path.join(here, '..', '..', 'server', 'src', 'i18n');

function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, base));
    else out.push(path.relative(base, full));
  }
  return out.sort();
}

test('server/src/i18n 은 app/core/i18n 과 같은 파일·같은 내용', () => {
  assert.ok(fs.existsSync(COPY), 'server/src/i18n 사본이 있어야 해요');
  const src = walk(SRC);
  assert.ok(src.length > 0);
  assert.deepEqual(walk(COPY), src, '사본의 파일 목록이 원본과 같아야 해요');
  for (const f of src) {
    assert.ok(fs.readFileSync(path.join(SRC, f)).equals(fs.readFileSync(path.join(COPY, f))), `${f} 내용이 달라요`);
  }
});
