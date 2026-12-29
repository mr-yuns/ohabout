// t('키', { 자리표시자 }) 호출이 사전의 {자리표시자}를 모두 채우는지 소스에서 미리 잡는다(빠지면 화면에 "{total}" 이나 "NaN" 이 보임).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';

const require = createRequire(import.meta.url);
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const roots = ['../src', '../../mobile/src'].map((p) => new URL(p, import.meta.url).pathname);
const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? (d.name === 'node_modules' ? [] : walk(path.join(dir, d.name))) : /\.(jsx?|mjs)$/.test(d.name) ? [path.join(dir, d.name)] : [])) : []);
function flatten(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flatten(v, key));
    else out[key] = v;
  }
  return out;
}
const flat = { ko: flatten(ko), en: flatten(en) };
// 문자열 값은 {이름}, 함수 값은 숫자로 쓰는 p.이름(plural·number 에 넘기는 것)이 꼭 필요한 자리예요.
const needed = (v) => {
  if (typeof v === 'string') return [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (typeof v === 'function') return [...String(v).matchAll(/h\.(?:plural|number)\(\s*p\.(\w+)/g)].map((m) => m[1]);
  return [];
};

test('t 호출이 사전의 자리표시자를 모두 채운다(ko·en)', () => {
  const bad = [];
  let checked = 0;
  for (const file of roots.flatMap(walk)) {
    const code = fs.readFileSync(file, 'utf8');
    if (!/\bt(Now)?\(/.test(code)) continue;
    let ast;
    try { ast = parse(code, { sourceType: 'module', plugins: ['jsx'], errorRecovery: true }); } catch { continue; }
    traverse(ast, {
      CallExpression(p) {
        const c = p.node.callee;
        if (c.type !== 'Identifier' || !['t', 'tNow'].includes(c.name)) return;
        const [k, params] = p.node.arguments;
        if (!k || k.type !== 'StringLiteral' || !/^[a-z][A-Za-z0-9]*\./.test(k.value)) return;
        if (!(k.value in flat.ko)) return;
        if (params && params.type !== 'ObjectExpression') return;
        if (params?.properties.some((x) => x.type === 'SpreadElement')) return;
        const given = new Set((params?.properties || []).map((x) => x.key?.name ?? x.key?.value));
        checked += 1;
        for (const loc of ['ko', 'en']) {
          for (const name of needed(flat[loc][k.value])) {
            if (!given.has(name)) bad.push(`${path.relative(path.resolve(import.meta.dirname, '../..'), file)}:${p.node.loc.start.line} ${k.value} (${loc}) 빠진 자리표시자 {${name}}`);
          }
        }
      },
    });
  }
  assert.ok(checked > 500, `검사한 호출 ${checked}`);
  assert.deepEqual([...new Set(bad)], []);
});
