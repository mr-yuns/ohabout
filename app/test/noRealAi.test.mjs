// 시험 준비 파일(ci/no-real-ai.mjs)이 설치된 진짜 AI 프로그램을 막는지. 여기서도 진짜는 띄우지 않아요:
// 임시 폴더 밖에 있는 것으로 보이게 한 가짜 codex 를 쓰고, 띄워졌으면 자국(ran)이 남아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AI_PROGRAMS, NEEDS_REAL } from '../../ci/no-real-ai.mjs';
import { AGENT_PLATFORMS, platformCommands } from '../electron/agentPlatforms.mjs';

const TMPDIR_FILE = new URL('../../ci/test-tmpdir.mjs', import.meta.url).href;
const root = mkdtempSync(join(tmpdir(), 'no-ai-'));
const inner = join(root, 'tmp'), bin = join(root, 'bin'), ran = join(root, 'ran');
for (const d of [inner, bin]) mkdirSync(d);
const program = (dir, name) => { const p = join(dir, name); writeFileSync(p, `#!/bin/sh\necho x >> '${ran}'\n`); chmodSync(p, 0o755); return p; };
const installed = program(bin, 'codex'), fake = program(inner, 'codex');

/** 그 글의 시험 파일 하나를 준비 파일과 함께 돌림. TMPDIR 를 안쪽 폴더로 두어 bin 은 설치된 자리로 보여요 */
function run(body, file = join(inner, `t${Math.random().toString(36).slice(2)}.test.mjs`)) {
  writeFileSync(file, `import { test } from 'node:test'; import cp, { spawn, spawnSync, execFile, execFileSync, exec, execSync } from 'node:child_process';\nconst wait = (ms) => new Promise((r) => setTimeout(r, ms));\n${body}`);
  const { NODE_TEST_CONTEXT: _in, ...env } = process.env; // 이 시험 안에서 도는 시험으로 보이지 않게
  const r = spawnSync(process.execPath, ['--import', TMPDIR_FILE, '--test', '--test-reporter=tap', file], { env: { ...env, TMPDIR: inner, PATH: `${bin}:${env.PATH}` }, encoding: 'utf8', timeout: 60000 });
  return { ok: r.status === 0, out: r.stdout + r.stderr };
}

test('막는 이름은 앱이 아는 에이전트의 실행 파일 전부와 같음', () => {
  assert.deepEqual([...AI_PROGRAMS].sort(), [...new Set(AGENT_PLATFORMS.flatMap((p) => platformCommands(p.id)))].sort());
});

test('시험은 모두 준비 파일을 거치고, 풀어 둔 것은 Codex 샌드박스 시험 하나와 그 명령뿐', () => {
  assert.deepEqual([...NEEDS_REAL], [['app/test/security.test.mjs', ['sandbox']]]);
  for (const pkg of ['app', 'server', 'mobile']) assert.match(JSON.parse(readFileSync(new URL(`../../${pkg}/package.json`, import.meta.url), 'utf8')).scripts.test, /--import \.\.\/ci\/test-tmpdir\.mjs/, pkg);
  assert.match(readFileSync(new URL('../../ci/test-tmpdir.mjs', import.meta.url), 'utf8'), /^import '\.\/no-real-ai\.mjs';/m);
});

for (const [name, call] of [
  ['spawn', `spawn(${JSON.stringify(installed)}, ['app-server'])`],
  ['PATH 의 이름', `spawn('codex', ['app-server'])`],
  ['execFile', `execFile(${JSON.stringify(installed)}, ['--version'], () => {})`],
  ['spawnSync', `spawnSync(${JSON.stringify(installed)}, [])`],
  ['execFileSync', `execFileSync('codex', { encoding: 'utf8' })`],
  ['exec', `exec('cd / && codex exec hi')`],
  ['execSync', `execSync('codex exec hi')`],
  ['감싼 실행', `spawn('/usr/bin/env', [${JSON.stringify(installed)}, 'app-server'])`],
  ['로그인 셸', `spawn('/bin/sh', ['-lc', 'exec codex app-server'])`],
  ['따로 띄운 확인용 프로세스', `if (spawnSync(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(`import { spawn } from 'node:child_process'; try { spawn(${JSON.stringify(installed)}, []); } catch {}`)}]).status !== 0) throw new Error('ERR_REAL_AI')`],
]) test(`${name}: 앱이 오류를 삼켜도 그 시험이 떨어지고 띄워지지 않음`, () => {
  const r = run(`test('삼킴', async () => { try { ${call}; } catch (e) { if (e.message === 'ERR_REAL_AI') throw e; } await wait(100); });`);
  assert.equal(r.ok, false, r.out);
  assert.match(r.out, /not ok 1 - 삼킴[\s\S]*ERR_REAL_AI/);
  assert.equal(existsSync(ran), false);
});

test('시험이 끝난 뒤에 띄우려 해도 시험 파일이 실패함', () => {
  const r = run(`test('먼저 끝남', () => {}); process.on('exit', () => { try { spawnSync('codex', []); } catch {} });`);
  assert.equal(r.ok, false, r.out);
  assert.equal(existsSync(ran), false);
});

test('풀어 둔 시험 파일도 적어 둔 명령만 됨', () => {
  const dir = join(inner, 'app', 'test'); mkdirSync(dir, { recursive: true });
  const at = (args) => run(`test('x', async () => { try { spawnSync(${JSON.stringify(installed)}, ${JSON.stringify(args)}); } catch {} await wait(50); });`, join(dir, 'security.test.mjs')).ok;
  assert.equal(at(['app-server']), false);
  assert.equal(existsSync(ran), false);
  assert.equal(at(['sandbox', '--', '/bin/ls']), true);
  assert.equal(readFileSync(ran, 'utf8'), 'x\n');
  rmSync(ran);
});

test('임시 폴더의 가짜, 위치만 찾기, 없는 경로, node 로 가는 링크는 그대로 됨', () => {
  symlinkSync(process.execPath, join(inner, 'claude'));
  const r = run(`import { strict as assert } from 'node:assert'; import { promisify } from 'node:util';
    test('가짜', async () => {
      assert.equal(spawnSync(${JSON.stringify(fake)}, []).status, 0);
      assert.match(execFileSync('/bin/sh', ['-c', 'command -v codex'], { encoding: 'utf8' }), /codex/);
      assert.equal(spawnSync('/fake/claude', []).error.code, 'ENOENT');
      assert.equal(spawnSync(${JSON.stringify(join(inner, 'claude'))}, ['-e', '']).status, 0);
      assert.equal((await promisify(execFile)('/bin/echo', ['hi'])).stdout, 'hi\\n');
      assert.equal((await promisify(exec)('echo codex')).stdout, 'codex\\n');
    });`);
  assert.equal(r.ok, true, r.out);
  assert.equal(readFileSync(ran, 'utf8'), 'x\n');
});

test('실제 설치 모양: 이름이 버전인 실행 파일, node 로 도는 시작 파일, 임시 폴더에서 진짜로 가는 링크', () => {
  const versions = join(root, 'claude', 'versions'), pkg = join(root, 'node_modules', '@openai', 'codex', 'bin');
  for (const d of [versions, pkg]) mkdirSync(d, { recursive: true });
  const v = program(versions, '2.1.400'), js = program(pkg, 'codex.js');
  const link = join(inner, 'my-agent'); symlinkSync(v, link);
  const r = run(`import { strict as assert } from 'node:assert'; import { realAiIn } from ${JSON.stringify(new URL('../../ci/no-real-ai.mjs', import.meta.url).href)};
    test('찾음', () => {
      for (const x of [[${JSON.stringify(v)}], [process.execPath, [${JSON.stringify(js)}]], [${JSON.stringify(link)}], ['/usr/bin/sandbox-exec', ['-p', '(version 1)', ${JSON.stringify(installed)}]]]) assert.notEqual(realAiIn(...x), '', x.flat().join(' '));
      for (const x of [['git', ['log', 'codex']], ['/bin/sh', ['-c', 'echo codex; command -v claude']], [process.execPath, ['fake-codex.cjs']]]) assert.equal(realAiIn(...x), '', x.flat().join(' '));
    });`);
  assert.equal(r.ok, true, r.out);
});
