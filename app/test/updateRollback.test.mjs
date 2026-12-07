// 안정화: 업데이트 되돌리기. 바꿔 넣은 뒤 옛 앱(.old)을 남기고, 새 앱이 켜지지 않으면 .old 로 되돌리며,
// 지금 앱이 끝나지 않으면(끄기 취소) 끝없이 기다리지 않고, 디스크 가득 같은 실패는 짧은 우리말로 알립니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SWAP_SCRIPT, friendlyUpdateError, swapArgs } from '../electron/update.mjs';

const { ROLLBACK_SCRIPT, rollbackArgs } = createRequire(import.meta.url)('../electron/rollback.cjs');
const mac = process.platform === 'darwin';
const make = (path, v) => { mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'v'), v); return path; };
const noOpen = (script) => script.replace(/open -- "\$(bundle|target)"/g, ':');

test('되돌리기: 새 앱을 .failed 로 치우고 .old 를 제자리에 돌려놓음(경로는 인자로만)', { skip: !mac }, () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-rollback-'));
  try {
    const bundle = make(join(root, 'Apps $(x)', 'ohabout.app'), 'new-broken');
    make(`${bundle}.old`, 'old-good');
    const args = rollbackArgs({ pid: 999999, bundle });
    assert.deepEqual(args.slice(2), ['ohabout-rollback', '999999', bundle]);
    assert.ok(!ROLLBACK_SCRIPT.includes('$(') && !ROLLBACK_SCRIPT.includes('ohabout'));
    execFileSync('/bin/bash', ['-c', noOpen(ROLLBACK_SCRIPT), ...args.slice(2)]);
    assert.equal(readFileSync(join(bundle, 'v'), 'utf8'), 'old-good');
    assert.equal(readFileSync(join(`${bundle}.failed`, 'v'), 'utf8'), 'new-broken');
    assert.ok(!existsSync(`${bundle}.old`));
    // .old 가 없으면 아무것도 바꾸지 않음
    let failed = false;
    try { execFileSync('/bin/bash', ['-c', noOpen(ROLLBACK_SCRIPT), ...args.slice(2)], { stdio: 'ignore' }); } catch { failed = true; }
    assert.ok(failed);
    assert.equal(readFileSync(join(bundle, 'v'), 'utf8'), 'old-good');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('이름이 다른 이전 앱에서 ohabout으로 업데이트한 첫 실행이 실패하면 이전 번들을 되돌린다', { skip: !mac }, () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-swap-name-'));
  try {
    const bundle = make(join(root, 'previous.app'), 'old-good');
    const target = join(root, 'ohabout.app');
    const dir = join(root, 'download');
    const fresh = make(join(dir, 'ohabout.app'), 'new-broken');
    const args = swapArgs({ pid: 999999, bundle, target, fresh, dir });
    execFileSync('/bin/bash', ['-c', noOpen(SWAP_SCRIPT), ...args.slice(2)], { stdio: 'ignore' });
    assert.ok(!existsSync(bundle));
    assert.equal(readFileSync(join(target, 'v'), 'utf8'), 'new-broken');
    assert.equal(readFileSync(join(`${target}.old`, 'v'), 'utf8'), 'old-good');

    const previous = rollbackArgs({ pid: 999999, bundle: target });
    execFileSync('/bin/bash', ['-c', noOpen(ROLLBACK_SCRIPT), ...previous.slice(2)], { stdio: 'ignore' });
    assert.equal(readFileSync(join(target, 'v'), 'utf8'), 'old-good');
    assert.equal(readFileSync(join(`${target}.failed`, 'v'), 'utf8'), 'new-broken');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('다른 이름의 앱 또는 복구 사본이 있는 경로는 그대로 두고 기존 앱을 유지한다', { skip: !mac }, () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-swap-conflict-'));
  try {
    const bundle = make(join(root, 'Collab Room.app'), 'old-good');
    const target = join(root, 'ohabout.app');
    const dir = join(root, 'download');
    for (const occupied of [target, `${target}.old`]) {
      make(occupied, 'existing');
      const fresh = make(join(dir, 'ohabout.app'), 'new');
      const args = swapArgs({ pid: 999999, bundle, target, fresh, dir });
      execFileSync('/bin/bash', ['-c', noOpen(SWAP_SCRIPT), ...args.slice(2)], { stdio: 'ignore' });
      assert.equal(readFileSync(join(bundle, 'v'), 'utf8'), 'old-good');
      assert.equal(readFileSync(join(occupied, 'v'), 'utf8'), 'existing');
      rmSync(occupied, { recursive: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('바꿔 넣기: 지금 앱이 끝나지 않으면 끝없이 기다리지 않고 그만둠(임시 폴더만 지우고 앱은 그대로)', { skip: !mac }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-swapwait-'));
  const alive = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
  try {
    const cur = make(join(root, 'ohabout.app'), 'old');
    const dir = join(root, 'new');
    const fresh = make(join(dir, 'ohabout.app'), 'new');
    // 60초(0.3초 × 200번)를 기다리지 않게 횟수만 줄여 돌립니다.
    const script = noOpen(SWAP_SCRIPT).replace('"$n" -ge 200', '"$n" -ge 3');
    const args = swapArgs({ pid: alive.pid, bundle: cur, fresh, dir });
    let code = 0;
    try { execFileSync('/bin/bash', ['-c', script, ...args.slice(2)], { stdio: 'ignore', timeout: 10000 }); } catch (e) { code = e.status; }
    assert.equal(code, 1);
    assert.equal(readFileSync(join(cur, 'v'), 'utf8'), 'old'); // 바꾸지 않음
    assert.ok(!existsSync(dir)); // 받은 새 앱(임시 폴더)은 지움
  } finally {
    alive.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

test('업데이트 실패 문구: 디스크 가득·권한은 짧은 우리말, 우리말 안내는 그대로, 모르는 영어 원문은 보이지 않음', () => {
  assert.equal(friendlyUpdateError(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })), '디스크 공간이 부족해 새 버전을 설치하지 못했어요. 공간을 비운 뒤 다시 시도해 주세요.');
  assert.equal(friendlyUpdateError(new Error('Command failed: ditto -x -k app.zip app\nditto: No space left on device')), '디스크 공간이 부족해 새 버전을 설치하지 못했어요. 공간을 비운 뒤 다시 시도해 주세요.');
  assert.equal(friendlyUpdateError(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })), '앱 폴더를 바꿀 권한이 없어 새 버전을 설치하지 못했어요.');
  assert.equal(friendlyUpdateError(new Error('받는 중에 연결이 끊겼어요. 다시 해 주세요.')), '받는 중에 연결이 끊겼어요. 다시 해 주세요.');
  assert.equal(friendlyUpdateError(new Error('unexpected end of central directory')), '새 버전을 설치하지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
});
