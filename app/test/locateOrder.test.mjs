// 보안 검토 5: AI CLI 를 찾는 차례. 시스템 폴더 → 로그인 셸의 PATH → 홈 아래 흔한 설치 폴더(PATH 에 없을 때만).
// 홈 아래 폴더는 내 계정으로 도는 프로그램이 아무 파일이나 넣을 수 있어, 사용자가 PATH 로 고른 실행 파일보다 앞세우지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { locate, locateMany, forgetLocations, unlistedDir } from '../electron/ai/locate.mjs';

const root = mkdtempSync(join(tmpdir(), 'ohabout-locate-'));
const exe = (dir, name) => { mkdirSync(dir, { recursive: true }); const p = join(dir, name); writeFileSync(p, '#!/bin/sh\n'); chmodSync(p, 0o755); return p; };
// 가짜 로그인 셸: PATH 를 FAKE_PATH 로 바꿔 받은 명령을 그대로 돌림(-lc·-ilc 다음 글자)
const shell = join(root, 'fake-shell');
writeFileSync(shell, '#!/bin/sh\nexport PATH="$FAKE_PATH"\nshift\nexec /bin/sh -c "$1"\n');
chmodSync(shell, 0o755);

function withEnv(env, fn) {
  const old = { HOME: process.env.HOME, SHELL: process.env.SHELL, FAKE_PATH: process.env.FAKE_PATH };
  Object.assign(process.env, env);
  forgetLocations();
  return Promise.resolve(fn()).finally(() => { for (const [k, v] of Object.entries(old)) { if (v == null) delete process.env[k]; else process.env[k] = v; } forgetLocations(); });
}

test('PATH 에 있는 실행 파일을 홈 아래 ~/.local/bin·~/.bun/bin 의 같은 이름보다 먼저 씀(하나·여럿 찾기 모두)', async () => {
  const home = join(root, 'home1');
  const name = 'ohabout-locate-t1';
  const other = 'ohabout-locate-t2';
  exe(join(home, '.local/bin'), name);
  exe(join(home, '.bun/bin'), other);
  const real = exe(join(root, 'usual/bin'), name);
  const real2 = exe(join(root, 'usual/bin'), other);
  await withEnv({ HOME: home, SHELL: shell, FAKE_PATH: `${join(root, 'usual/bin')}:/usr/bin:/bin` }, async () => {
    assert.equal(await locate(name), real);
    forgetLocations();
    const many = await locateMany([name, other]);
    assert.deepEqual([many.get(name), many.get(other)], [real, real2]);
  });
});

test('PATH 에 없으면 홈 아래 흔한 설치 폴더에서 찾음(Claude 기본 설치 ~/.local/bin/claude 그대로)', async () => {
  const home = join(root, 'home2');
  const name = 'ohabout-locate-t3';
  const local = exe(join(home, '.local/bin'), name);
  const cargo = exe(join(home, '.cargo/bin'), 'ohabout-locate-t4');
  await withEnv({ HOME: home, SHELL: shell, FAKE_PATH: '/usr/bin:/bin' }, async () => {
    assert.equal(await locate(name), local);
    forgetLocations();
    const many = await locateMany([name, 'ohabout-locate-t4', 'ohabout-locate-none']);
    assert.deepEqual([many.get(name), many.get('ohabout-locate-t4'), many.get('ohabout-locate-none')], [local, cargo, null]);
  });
});

test('찾은 폴더가 설치 안내서에 없는, 내 계정이 쓸 수 있는 폴더면 알아봄(쓰기는 막지 않고 앱 기록에만 남김)', () => {
  const o = { home: '/Users/u', writable: () => true };
  for (const p of ['/opt/homebrew/bin/codex', '/usr/local/bin/codex', '/Users/u/.local/bin/claude', '/Users/u/.claude/local/claude', '/Users/u/.nvm/versions/node/v22.1.0/bin/codex',
    '/Users/u/.volta/bin/codex', '/Users/u/.bun/bin/x', '/Users/u/.cargo/bin/x', '/Users/u/Library/pnpm/x', '/Users/u/.asdf/shims/x']) assert.equal(unlistedDir(p, o), '', p);
  assert.equal(unlistedDir('/Users/u/Downloads/codex', o), '/Users/u/Downloads');
  assert.equal(unlistedDir('/Users/u/.local/bin/sub/codex', o), '/Users/u/.local/bin/sub');
  assert.equal(unlistedDir('/usr/bin/git', { home: '/Users/u', writable: () => false }), ''); // 쓸 수 없는 폴더는 그대로
  assert.equal(unlistedDir('', o), '');
});
