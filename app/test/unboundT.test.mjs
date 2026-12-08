// 번역 함수 t 가 묶이지 않은 채 쓰이면(ReferenceError) 화면이 통째로 무너지므로, 소스를 읽어 미리 잡는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const roots = ['../src', '../../mobile/src'].map((p) => new URL(p, import.meta.url).pathname);
const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? (d.name === 'node_modules' ? [] : walk(path.join(dir, d.name))) : /\.(jsx?|mjs)$/.test(d.name) ? [path.join(dir, d.name)] : [])) : []);

test('t 를 쓰는 모든 자리에서 t 가 묶여 있다', () => {
  const bad = [];
  for (const file of roots.flatMap(walk)) {
    const code = fs.readFileSync(file, 'utf8');
    if (!/\bt\b/.test(code)) continue;
    let ast;
    try { ast = parse(code, { sourceType: 'module', plugins: ['jsx'], errorRecovery: true }); } catch { continue; }
    traverse(ast, {
      ReferencedIdentifier(p) {
        if (p.node.name !== 't' || p.scope.hasBinding('t', true)) return;
        bad.push(`${path.relative(path.resolve(import.meta.dirname, '../..'), file)}:${p.node.loc.start.line}`);
      },
    });
  }
  assert.deepEqual(bad, [], `t 가 묶이지 않음:\n${bad.join('\n')}`);
});
