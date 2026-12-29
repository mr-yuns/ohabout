// 코드가 부르는 문구 열쇠가 사전에 있는지: 없으면 화면에 'nav.search.notFound' 같은 열쇠 이름이 그대로 보여요(2026-12-23 네 곳에서 나왔음).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ko from '../core/i18n/ko/index.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (
  e.name === 'node_modules' || e.name === 'i18n' || e.name.startsWith('.') ? []
    : e.isDirectory() ? files(path.join(dir, e.name)) : /\.(jsx?|mjs|cjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));
const has = (key) => key.split('.').reduce((v, k) => v?.[k], ko) !== undefined;

test('코드에 적힌 문구 열쇠는 모두 사전에 있어요', () => {
  const missing = [];
  let seen = 0;
  for (const dir of ['app/src', 'app/core', 'app/electron', 'mobile/src', 'server/src']) {
    for (const file of files(path.join(root, dir))) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\b(?:t|tNow|tSlots)\((?:t, )?'([a-z][A-Za-z]*(?:\.\w+)+)'/g)) {
        seen += 1;
        if (!has(m[1])) missing.push(`${path.relative(root, file)}:${text.slice(0, m.index).split('\n').length} ${m[1]}`);
      }
    }
  }
  assert.ok(seen > 5000, `열쇠를 찾는 식이 맞는지(${seen})`);
  assert.deepEqual(missing, []);
});
