// 앱 본체(electron/**/*.mjs)의 문법을 모두 봅니다. main.mjs 처럼 Electron 안에서만 켜지는 파일은 다른 시험이 불러오지 않아,
// 같은 이름을 두 번 선언해 앱이 켜지지 않는 실수가 시험을 모두 통과했어요.
// node --check 와 같은 V8 의 모듈 구문 검사(vm.SourceTextModule: 읽기만 하고 실행·불러오기는 하지 않음)를 프로세스 하나에서 파일마다 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHECK = `
  const { readFileSync } = require('node:fs');
  const { SourceTextModule } = require('node:vm');
  const files = JSON.parse(readFileSync(0, 'utf8'));
  const bad = [];
  for (const file of files) {
    try { new SourceTextModule(readFileSync(file, 'utf8').replace(/^#!.*/, ''), { identifier: file }); }
    catch (error) { bad.push({ file, error: String(error.message) }); }
  }
  process.stdout.write(JSON.stringify({ count: files.length, bad }));
`;

/** 파일들의 모듈 문법을 봄. @returns {{ count: number, bad: { file: string, error: string }[] }} */
function checkSyntax(files) {
  const run = spawnSync(process.execPath, ['--no-warnings', '--experimental-vm-modules', '-e', CHECK], { input: JSON.stringify(files), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr || String(run.error));
  const { count, bad } = JSON.parse(run.stdout);
  // 몇째 줄인지는 떨어진 파일만(앞의 다섯까지) node --check 로 다시 읽어요
  return { count, bad: bad.map((b, i) => (i < 5 ? { ...b, error: spawnSync(process.execPath, ['--check', b.file], { encoding: 'utf8' }).stderr || b.error } : b)) };
}

test('앱 본체의 모든 파일이 문법에 맞음(같은 이름을 두 번 선언하면 앱이 켜지지 않음)', () => {
  const root = fileURLToPath(new URL('../electron/', import.meta.url));
  const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.mjs') && !f.split('/').includes('node_modules')).map((f) => join(root, f));
  assert.ok(files.includes(join(root, 'main.mjs')) && files.some((f) => f.slice(root.length).includes('/')), 'main.mjs 와 아래 폴더까지 봄');
  const { count, bad } = checkSyntax(files);
  assert.equal(count, files.length);
  assert.equal(bad.length, 0, bad.map((b) => b.error).join('\n\n'));
});

test('같은 이름을 두 번 선언하거나 구문이 깨진 글은 떨어지고, 맞는 글은 실행하지 않고 통과함', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-syntax-'));
  const put = (name, text) => { const file = join(dir, name); writeFileSync(file, text); return file; };
  try {
    const twice = put('twice.mjs', "import { app } from 'electron';\nconst askPlace = () => app;\nfunction later() {}\nconst askPlace = 1;\n");
    const imported = put('imported.mjs', "import { join } from 'node:path';\nfunction join() {}\n");
    const broken = put('broken.mjs', 'export const a = {;\n');
    const good = put('good.mjs', "#!/usr/bin/env node\nimport { app } from 'electron';\nawait app.whenReady();\nthrow new Error(import.meta.url);\n");
    const { count, bad } = checkSyntax([twice, imported, broken, good]);
    assert.equal(count, 4);
    assert.deepEqual(bad.map((b) => b.file), [twice, imported, broken]);
    assert.match(bad[0].error, /twice\.mjs:4[\s\S]*'askPlace' has already been declared/, '어느 파일 몇째 줄인지 알려 줌');
    assert.match(bad[1].error, /'join' has already been declared/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
