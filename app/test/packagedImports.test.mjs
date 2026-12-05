// 묶은 앱(app.asar)에는 package.json 의 build.files 에 적은 파일만 들어가요.
// 메인 프로세스(electron/boot.cjs → main.mjs)가 상대 경로로 불러오는 파일이 그 목록 밖에 있으면,
// 개발 실행에서는 멀쩡해도 설치본은 켜지지 못해요(1.0.38: electron/remoteAi.mjs → src/lib/aiParts.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).build.files.filter((g) => !g.startsWith('!'));
const included = (rel) => files.some((g) => (g.endsWith('/**') ? rel.startsWith(g.slice(0, -2)) : rel === g));
const IMPORT = /(?:import|export)\s[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

test('메인 프로세스가 불러오는 파일은 모두 묶음(build.files)에 들어가요', () => {
  const seen = new Set();
  const outside = [];
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const rel = relative(root, file);
    assert.ok(existsSync(file), `없는 파일을 불러와요: ${rel}`);
    if (!included(rel)) outside.push(rel);
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT)) walk(resolve(dirname(file), m[1] || m[2] || m[3]));
  };
  // boot.cjs 는 main.mjs 를 경로를 조립해 불러와서(import(pathToFileURL(...))) 둘 다 시작점으로 둬요.
  walk(resolve(root, 'electron/boot.cjs'));
  walk(resolve(root, 'electron/main.mjs'));
  assert.ok(seen.size > 20, '메인 프로세스 파일을 따라가지 못했어요');
  assert.deepEqual(outside, [], `package.json build.files 에 넣어 주세요: ${outside.join(', ')}`);
});
