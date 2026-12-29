// 한 묶음 안에 같은 이름을 두 번 적으면 뒤의 것이 앞의 것을 말없이 덮어요(가지를 합칠 때 저절로 생겨요).
// 특히 사전에서는 넘긴 이름이 화면에 나오지 않는 문제가 돼요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const files = ['app/core', 'app/electron', 'app/src', 'app/test', 'mobile/src', 'mobile/test', 'server/src', 'server/test'].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((x) => x.isFile() && /\.(mjs|js|jsx)$/.test(x.name) && !x.parentPath.includes('node_modules') && !relative(root, x.parentPath).split('/').some((d) => d.startsWith('.'))) // 점으로 시작하는 폴더는 다른 시험이 잠깐 만드는 것
    .map((x) => join(x.parentPath, x.name)));

test('한 묶음에 같은 이름을 두 번 적지 않아요(사전·화면·서버)', async () => {
  assert.ok(files.length > 500, String(files.length));
  const dup = [];
  for (const file of files) {
    const { warnings } = await transform(readFileSync(file, 'utf8'), { loader: 'jsx', logLevel: 'silent' });
    for (const w of warnings) if (w.id === 'duplicate-object-key') dup.push(`${relative(root, file)}:${w.location.line} ${w.text}`);
  }
  assert.deepEqual(dup, []);
});
