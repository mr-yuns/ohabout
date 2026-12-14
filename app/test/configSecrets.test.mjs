// 보안 검토 4: 설정 파일(config.json)의 로그인 토큰을 키체인(safeStorage)으로 잠가 두는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfigSecrets, isSealed, viewValue, SEALED_HEAD } from '../electron/configSecrets.mjs';

// 키체인 대신 쓰는 가짜(글자를 뒤섞어 평문이 그대로 남지 않게). fail 이면 풀기를 거절(키체인 접근 거절과 같음).
function fakeSafe({ available = true, fail = false } = {}) {
  const flip = (buf) => Buffer.from([...buf].map((b) => b ^ 0x5a));
  return {
    isAsyncEncryptionAvailable: async () => available,
    getSelectedStorageBackend: () => 'unknown',
    encryptStringAsync: async (text) => flip(Buffer.from(String(text), 'utf8')),
    decryptStringAsync: async (buf) => { if (fail) throw new Error('denied'); return { result: flip(buf).toString('utf8'), shouldReEncrypt: false }; },
  };
}

const dir = mkdtempSync(join(tmpdir(), 'ohabout-config-'));
globalThis.__ohaboutFakeSafe = fakeSafe();
registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'electron' ? { url: 'ohabout-test:electron-safe', shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    return url === 'ohabout-test:electron-safe'
      ? { format: 'module', source: `export const app = { getPath: () => ${JSON.stringify(dir)}, isPackaged: false, whenReady: () => Promise.resolve() }; export const safeStorage = globalThis.__ohaboutFakeSafe;`, shortCircuit: true }
      : next(url, context);
  },
});

test('예전 판의 평문 토큰은 켤 때 잠가 다시 쓰고, 새 토큰은 평문으로 디스크에 남지 않음(메모리에서는 그대로 씀)', async () => {
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ serverUrl: 'http://localhost:4610', token: 'tok-AAAA', accounts: [{ id: 'a', userId: 1, token: 'tok-BBBB' }, { id: 'b', userId: 2 }] }));
  const { store } = await import('../electron/store.mjs');
  assert.equal(store.get('token'), 'tok-AAAA');
  const r = await store.openSecrets();
  assert.deepEqual([r.plain, r.failed], [2, 0]);
  const disk = () => readFileSync(join(dir, 'config.json'), 'utf8');
  assert.ok(!disk().includes('tok-AAAA') && !disk().includes('tok-BBBB'), '평문 토큰이 남지 않음');
  const saved = JSON.parse(disk());
  assert.ok(isSealed(saved.token) && isSealed(saved.accounts[0].token));
  assert.equal(saved.accounts[1].token, undefined); // 토큰 없는 항목은 그대로
  assert.equal(saved.serverUrl, 'http://localhost:4610'); // 다른 값은 그대로
  assert.equal(store.get('token'), 'tok-AAAA');
  assert.equal(store.get('accounts')[0].token, 'tok-BBBB');
  // 새 로그인: 잠그기 전에는 칸을 비워 쓰고, 잠근 뒤 다시 씀
  store.set('token', 'tok-CCCC');
  assert.ok(!disk().includes('tok-CCCC'));
  await store.settled();
  assert.ok(!disk().includes('tok-CCCC') && isSealed(JSON.parse(disk()).token));
  assert.equal(store.get('token'), 'tok-CCCC');
  // 다른 설정을 바꿔도 토큰은 잠근 채
  store.set('lastEmail', 'me@example.com');
  await store.settled();
  assert.ok(isSealed(JSON.parse(disk()).token));
});

test('잠가 둔 토큰은 다음에 켤 때 풀리고, 풀지 못하면 지우지 않고 로그인하지 않은 것으로 보임', async () => {
  const seed = createConfigSecrets(fakeSafe());
  const data = { token: 'tok-1', accounts: [{ id: 'a', token: 'tok-2' }] };
  const { out, pending } = seed.diskCopy(data);
  assert.deepEqual([out.token, out.accounts[0].token], ['', '']); // 아직 잠그지 못한 값은 비워 씀
  await seed.seal(pending);
  const disk = seed.diskCopy(data).out;
  assert.ok(isSealed(disk.token) && disk.token.startsWith(SEALED_HEAD) && !disk.token.includes('tok-1'));
  // 다음 켬: 풀림
  const next = createConfigSecrets(fakeSafe());
  const opened = structuredClone(disk);
  assert.deepEqual(await next.openAll(opened), { plain: 0, opened: 2, failed: 0 });
  assert.deepEqual([opened.token, opened.accounts[0].token], ['tok-1', 'tok-2']);
  assert.equal(next.diskCopy(opened).out.token, disk.token); // 다시 쓸 때 같은 잠근 값(다시 잠그지 않음)
  // 키체인 접근을 거절함: 잠긴 값을 그대로 두고, 화면에는 빈 토큰
  const warns = [];
  const denied = createConfigSecrets(fakeSafe({ fail: true }), { warn: (m) => warns.push(m) });
  const kept = structuredClone(disk);
  assert.deepEqual(await denied.openAll(kept), { plain: 0, opened: 0, failed: 2 });
  assert.equal(kept.token, disk.token);
  assert.equal(viewValue('token', kept.token), '');
  assert.equal(viewValue('accounts', kept.accounts)[0].token, '');
  assert.equal(denied.diskCopy(kept).out.token, disk.token); // 디스크에서도 지우지 않음
  assert.ok(warns.length >= 1);
});

test('키체인을 쓸 수 없는 Mac 은 예전처럼 평문(0600)으로 두고 앱 기록에 한 번 남김', async () => {
  const warns = [];
  const off = createConfigSecrets(fakeSafe({ available: false }), { warn: (m) => warns.push(m) });
  const data = { token: 'tok-9' };
  const first = off.diskCopy(data);
  assert.deepEqual(first.pending, ['tok-9']); // 확인 전에는 비워 씀
  await off.seal(first.pending);
  assert.equal(off.mode(), 'off');
  assert.equal(off.diskCopy(data).out.token, 'tok-9');
  await off.seal(['tok-9']);
  assert.equal(warns.length, 1);
  // safeStorage 가 없는 경우(시험의 가짜 Electron 등)도 같음
  const none = createConfigSecrets(undefined);
  await none.seal(['x']);
  assert.equal(none.diskCopy({ token: 'x' }).out.token, 'x');
  // 화면에 돌려주는 값: 평문은 그대로
  assert.equal(viewValue('token', 'tok-9'), 'tok-9');
  assert.equal(viewValue('serverUrl', 'ss1:abc'), 'ss1:abc'); // 토큰이 아닌 칸은 건드리지 않음
});
