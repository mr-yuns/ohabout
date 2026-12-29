// 이어 만든 사전 이름(t(`a.b.${x}`)): 그 묶음이 사전에 정말 있는지. 이름을 통째로 적지 않아 "안 쓰는 글"로 보여 지워지기 쉬워요(2026-12-23, GitHub 만들기 창의 권한 세 줄이 빈 채로 나왔어요).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (['node_modules', 'i18n', 'dist'].includes(name)) return [];
  return statSync(path).isDirectory() ? walk(path) : /\.(jsx?|mjs)$/.test(name) ? [path] : [];
});
const has = (dict, prefix) => {
  const parts = prefix.split('.');
  const start = parts.pop();
  const group = parts.reduce((o, p) => (o && typeof o === 'object' ? o[p] : undefined), dict);
  return !!group && typeof group === 'object' && Object.keys(group).some((k) => k.startsWith(start));
};

test('이어 만든 사전 이름의 묶음이 ko·en 에 모두 있어요(Mac·폰·서버)', () => {
  const missing = [];
  let seen = 0;
  for (const file of ['app/src', 'app/electron', 'app/core', 'mobile/src', 'server/src'].flatMap((d) => walk(join(root, d)))) {
    if (file.endsWith('mailTemplates.js')) continue; // html`…` 은 사전이 아니에요
    for (const m of readFileSync(file, 'utf8').matchAll(/\b(?:t|tr|tNow|tTable)\(\s*(?:[^'"`(),]+\?\s*)?`([a-zA-Z][a-zA-Z0-9_]*\.[a-zA-Z0-9_.]*)\$\{/g)) {
      seen += 1;
      for (const [lang, dict] of [['ko', ko], ['en', en]]) if (!has(dict, m[1])) missing.push(`${lang} ${m[1]}… (${file.slice(root.length)})`);
    }
  }
  assert.ok(seen > 200, `너무 적게 찾았어요: ${seen}`);
  assert.deepEqual(missing, []);
  assert.equal(has(ko, 'bots.svcGh.can.'), true);
  assert.equal(has(ko, 'bots.svcGh.nope.'), false);
});
