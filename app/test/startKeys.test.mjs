// 켤 때 키체인을 기다리는 길(main.mjs openKeysAtStart). main.mjs 는 그대로 읽어 올 수 없어 그 함수의 글만 꺼내 진짜 모듈들과 함께 돌려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { adoptKeychainFiles, hasKeychainFiles, plainStorage } from '../electron/plainStorage.mjs';
import { safeBox } from '../electron/keyStore.mjs';
import { lateLogin, waitAtMost } from '../electron/savedAccounts.mjs';
import { heldTimers } from './support/heldTimers.mjs';
import { until } from './support/until.mjs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const WAIT = 40;
const from = main.indexOf('const KEYCHAIN_START_MS = ');
const code = main.slice(from, main.indexOf('\n}\n', from) + 3).replace('const KEYCHAIN_START_MS = 3e3;', `const KEYCHAIN_START_MS = ${WAIT};`);
const pause = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const held = () => { let open; let fail; const p = new Promise((ok, no) => { open = ok; fail = no; }); return { p, open, fail }; };

/** ask: 키체인의 답(Promise) · old: 예전 형식의 로그인 열쇠 파일이 있음 */
function boot({ ask = Promise.resolve(), old = false, tokens = () => ask } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-start-'));
  const login = join(dir, 'session-key.bin');
  if (old) writeFileSync(login, 'v10옛 열쇠'); else writeFileSync(join(dir, 'storage-v2'), '2\n');
  const did = [];
  const orchestrator = { me: null };
  const env = {
    app: { getPath: () => dir }, orchestrator, waitAtMost, adoptKeychainFiles, hasKeychainFiles, safeBox,
    store: { openSecrets: async () => { await tokens(); return { plain: 0, opened: 1, failed: 0 }; } },
    keychainStorage: { decryptString: async () => { await ask; return '옛 열쇠'; } },
    appLog: { info() {}, warn() {} }, leftLogins: { flush: async () => { did.push('flush'); } },
    lateSignIn: lateLogin({ waiting: () => !orchestrator.me, resume: () => did.push('resume') }),
  };
  const run = new Function(...Object.keys(env), `${code}\nreturn { start: openKeysAtStart, moving: () => oldKeys };`)(...Object.values(env));
  return { ...run, did, dir, login, orchestrator, lateSignIn: env.lateSignIn, isNew: () => readFileSync(login, 'utf8') === 'HDL1:옛 열쇠' };
}

test('키체인이 바로 답하면 기다림 없이 끝나고, 늦은 이어 가기는 부르지 않음(옮길 파일이 있어도)', async (t) => {
  const waits = heldTimers(t, WAIT);
  for (const old of [false, true]) {
    const b = boot({ old });
    let started = false;
    void b.start().then(() => { started = true; });
    await until(() => started, '정해 둔 시간을 채우지 않음');
    assert.equal(waits.size, 0, '걸어 둔 기다림도 남지 않음');
    await pause(20);
    assert.deepEqual([b.did, b.moving()], [[], false]);
    if (old) assert.ok(b.isNew());
  }
});

test('답이 없으면 정해 둔 시간만 기다리고 창을 열며, 두 일이 겹쳐도 한 번만 기다림. 늦게 답하면 다 옮긴 뒤 한 번 이어 감', async (t) => {
  const waits = heldTimers(t, WAIT);
  const q = held();
  const b = boot({ ask: q.p, old: true });
  let started = false;
  void b.start().then(() => { started = true; });
  await pause(20);
  assert.deepEqual([started, waits.size], [false, 1]);
  waits.fire();
  await until(() => started, '한 번만 기다림');
  assert.equal(b.moving(), true, '그동안 로그인을 되살리지 않음');
  assert.equal(b.isNew(), false);
  assert.deepEqual(b.did, []);
  q.open();
  await until(() => b.did.length === 2, '이어 감');
  await pause(20);
  assert.deepEqual([b.did, b.moving(), b.isNew()], [['flush', 'resume'], false, true]);
});

test('묻는 사이 다른 계정으로 로그인하면 늦은 답이 끼어들지 않고, 하던 로그인도 끝까지 기다림', async () => {
  const q = held();
  const b = boot({ ask: q.p, old: true });
  await b.start();
  const typing = held();
  const signing = b.lateSignIn.during(async () => { await typing.p; b.orchestrator.me = { id: 2 }; });
  q.open();
  await pause(20);
  assert.deepEqual([b.moving(), b.isNew()], [true, false], '로그인이 끝나기를 기다림');
  typing.open();
  await signing;
  await until(() => b.did.length, '늦은 답 뒤의 일');
  await pause(20);
  assert.deepEqual([b.did, b.isNew(), existsSync(join(b.dir, 'storage-v2'))], [['flush'], false, false], '다음에 켤 때 옮김');
});

test('늦게 거절해도 이어 가기를 한 번 불러 화면이 지금 상태를 다시 봄', async () => {
  const q = held();
  const b = boot({ ask: q.p, tokens: () => q.p });
  await b.start();
  q.fail(new Error('거절'));
  await until(() => b.did.length === 2, '이어 감');
  await pause(20);
  assert.deepEqual([b.did, b.moving()], [['flush', 'resume'], false]);
});

test('켤 때는 이 길로만 풀고, 되살리기는 켤 때의 기다림을 이어 기다리며 옮기는 동안 열쇠 파일을 읽지 않음', async () => {
  assert.match(main, /const KEYCHAIN_START_MS = 3e3;/);
  const ready = main.slice(main.indexOf('app.whenReady().then(async () => {'));
  assert.ok(ready.indexOf('seats.sweep()') > 0 && ready.indexOf('seats.sweep()') < ready.indexOf('await openKeysAtStart();'), '앞사람의 남은 자료는 로그인보다 먼저 지워요');
  assert.match(ready, /\n  void relinkLeft\(\);/, '옮긴 작업 폴더를 알리지 못했으면 켤 때 다시 알려요(켜기를 기다리게 하지 않음)');
  assert.match(main, /\n  beforeOpen: \(\) => relinkLeft\(\),/, '작업 공간을 열기 전에도 먼저 알려요');
  assert.ok(ready.indexOf('await openKeysAtStart();') > 0 && ready.indexOf('await openKeysAtStart();') < ready.indexOf('startMain();'));
  assert.doesNotMatch(ready, /openSecrets\(\)|adoptKeychainFiles\(/);
  const restore = main.slice(main.indexOf("handle('auth:restore'"), main.indexOf('const authApi'));
  assert.match(restore, /^handle\('auth:restore', async \(event\) => \{\n\s*await startKeys;/);
  const guard = restore.indexOf("if (oldKeys) return { status: 'sealed' }");
  assert.ok(guard > 0 && guard < restore.indexOf('keysAtStart(') && guard < restore.indexOf('restoreSaved('));
  assert.equal(await safeBox(plainStorage()).open(Buffer.from('HDL1:x')), 'x');
});
