import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createKeepPurge, resolveKeep } from '../electron/keepLogin.mjs';
import { checkWaiting } from '../src/lib/authWait.js';
import { SearchIndex } from '../electron/searchIndex.mjs';
import { onFakeTime } from './support/fakeTime.mjs';

// main.mjs 의 계정 목록·열쇠·토큰을 흉내 내는 작은 Mac: 로그인(startSession)·계정 바꾸기(parkSession + 복원)·끄기·켜기를 같은 규칙으로 돌립니다.
function mac(initial = {}) {
  const m = { accounts: initial.accounts || [], token: initial.token || '', keyFiles: new Set(initial.keyFiles || []), mainKey: initial.mainKey ?? !!initial.token, current: null, logouts: [] };
  const put = (a) => { m.accounts = [...m.accounts.filter((x) => x.id !== a.id), a]; };
  const purge = createKeepPurge({
    list: () => m.accounts,
    drop: (id) => { m.accounts = m.accounts.filter((a) => a.id !== id); m.keyFiles.delete(id); },
    token: () => m.token,
    forgetCurrent: () => { m.mainKey = false; m.token = ''; },
    logout: async (a) => { m.logouts.push(a.id); },
  });
  Object.assign(m, {
    purge,
    login(id, token, keep) { m.token = token; m.mainKey = true; m.current = { id, keep: resolveKeep(keep, m.accounts.find((a) => a.id === id)) }; put({ id, token, keep: m.current.keep }); },
    park() { put({ ...m.accounts.find((a) => a.id === m.current.id), keep: m.current.keep }); m.keyFiles.add(m.current.id); m.token = ''; m.mainKey = false; m.current = null; },
    switchTo(id) { const t = m.accounts.find((a) => a.id === id); m.token = t.token; m.mainKey = true; m.current = { id, keep: resolveKeep(undefined, t) }; put({ ...t, keep: m.current.keep }); },
    async quit() { await purge.logoutAll(); purge.dropLocal(); },
  });
  return m;
}

test('A(유지 끔) → 계정 바꾸기 → B(유지 켬): 끌 때 B 는 남고 A 만 지워져요', async () => {
  const m = mac();
  m.login('A', 'tokA', false);
  m.park();
  assert.equal(m.accounts.find((a) => a.id === 'A').keep, false, '세워 둘 때도 A 의 keep 이 이어져요');
  m.login('B', 'tokB', true);
  await m.quit();
  assert.deepEqual(m.accounts.map((a) => a.id), ['B']);
  assert.equal(m.token, 'tokB');
  assert.equal(m.mainKey, true);
  assert.deepEqual(m.logouts, ['A']);
  assert.equal(m.keyFiles.has('A'), false);
});

test('계정 바꾸기로 돌아와도 그 계정의 keep 을 이어 가요(A 유지 끔 → B → 다시 A 로 전환 → 끄면 A 가 지워짐)', async () => {
  const m = mac();
  m.login('A', 'tokA', false);
  m.park();
  m.login('B', 'tokB', true);
  m.park();
  m.switchTo('A');
  assert.equal(m.current.keep, false);
  await m.quit();
  assert.deepEqual(m.accounts.map((a) => a.id), ['B']);
  assert.equal(m.token, '', '지금 계정이던 A 의 저장된 토큰도 지워요');
  assert.equal(m.mainKey, false);
});

test('유지를 켠 지금 계정과 세워 둔 계정은 끄고 켜도 그대로예요', async () => {
  const m = mac();
  m.login('A', 'tokA', true);
  m.park();
  m.login('B', 'tokB'); // keep 을 정하지 않은 경로(복원)도 유지로
  await m.quit();
  assert.deepEqual(m.accounts.map((a) => a.id).sort(), ['A', 'B']);
  assert.equal(m.token, 'tokB');
  assert.deepEqual(await m.purge.purgeOnStart(), []);
  assert.deepEqual(m.logouts, []);
});

test('세워 둔 계정만 keep=false 이고 지금 계정은 유지: 끌 때 세워 둔 계정만 지워요', async () => {
  const m = mac();
  m.login('A', 'tokA', true);
  m.park();
  m.login('B', 'tokB', false);
  m.park();
  m.switchTo('A');
  await m.quit();
  assert.deepEqual(m.accounts.map((a) => a.id), ['A']);
  assert.equal(m.token, 'tokA');
  assert.equal(m.keyFiles.has('B'), false);
});

test('비정상 종료(끌 때 정리가 돌지 않음) 뒤 시작: 켜는 처음에 keep=false 계정을 지우고 비밀번호 없이 들어가지 않아요', async () => {
  const m = mac({ accounts: [{ id: 'A', token: 'tokA', keep: false }, { id: 'B', token: 'tokB', keep: true }, { id: 'C', token: 'tokC', keep: false }], token: 'tokA', keyFiles: ['A', 'B', 'C'] });
  const gone = await m.purge.purgeOnStart();
  assert.deepEqual(gone.map((a) => a.id), ['A', 'C']);
  assert.equal(m.token, '', 'auth:restore 가 읽을 저장된 토큰이 없어요');
  assert.equal(m.mainKey, false);
  assert.deepEqual(m.accounts.map((a) => a.id), ['B']);
  assert.deepEqual([...m.keyFiles], ['B']);
  assert.deepEqual(m.logouts.sort(), ['A', 'C'], '서버 로그아웃을 시도해요');
  assert.deepEqual(await m.purge.purgeOnStart(), [], '두 번째 호출(계정 추가 중 등)은 아무것도 지우지 않아요');
});

test('서버 로그아웃이 실패하거나 멈춰도 지우는 건 끝나요', () => onFakeTime(async () => {
  const accounts = [{ id: 'A', token: 'tokA', keep: false }];
  let dropped = [];
  const purge = createKeepPurge({ list: () => accounts, drop: (id) => dropped.push(id), token: () => '', forgetCurrent() {}, logout: () => new Promise(() => {}) });
  const started = Date.now();
  await purge.purgeOnStart.call(purge); // 멈춘 로그아웃은 짧은 기한 뒤 넘어가요
  assert.deepEqual(dropped, ['A']);
  assert.ok(Date.now() - started <= 2210, `${Date.now() - started}ms`);
  const failing = createKeepPurge({ list: () => accounts, drop() {}, token: () => '', forgetCurrent() {}, logout: async () => { throw new Error('offline'); } });
  await failing.logoutAll();
}));

test('승인 대기 5초 확인: 화면에서 정한 keep 을 로그인에 그대로 넘겨요', async () => {
  const seen = [];
  const room = { login: async (email, password, keep) => { seen.push(keep); if (seen.length === 1) throw Object.assign(new Error('x'), { code: 'pending' }); return { id: 1 }; } };
  assert.deepEqual(await checkWaiting(room, { email: 'a@b.c', password: 'pw' }, false), { wait: true });
  assert.deepEqual(await checkWaiting(room, { email: 'a@b.c', password: 'pw' }, false), { user: { id: 1 } });
  assert.deepEqual(seen, [false, false]);
  const refused = await checkWaiting({ login: async () => { throw Object.assign(new Error('거부'), { code: 'disabled' }); } }, {}, true);
  assert.equal(refused.error.code, 'disabled');
});

test('시작 때 토큰이 없을 때: 지운 계정의 찾기 색인만 지우고 저장된 다른 계정 색인은 남아요', () => {
  const dir = mkdtempSync(join(tmpdir(), 'search-'));
  const scope = (base, user) => join(dir, createHash('sha256').update(base).digest('hex').slice(0, 16), String(user));
  for (const [b, u] of [['s1', 1], ['s1', 2], ['s2', 7]]) { mkdirSync(scope(b, u), { recursive: true }); writeFileSync(join(scope(b, u), 'index.log'), 'x'); }
  const search = new SearchIndex({ dir, safeStorage: {} });
  search.wipeExcept([{ base: 's1', userId: 2 }, { base: 's2', userId: 7 }]);
  assert.equal(existsSync(scope('s1', 1)), false);
  assert.equal(existsSync(scope('s1', 2)), true);
  assert.equal(existsSync(scope('s2', 7)), true);
  search.wipeExcept([]);
  assert.equal(existsSync(scope('s2', 7)), false);
});

test('preload → main 으로 keep 이 이어져요(로그인·재설정·복구·기기 승인)', () => {
  const pre = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  for (const name of ['login', 'resetFinish', 'recoveryFinish', 'deviceRecoveryFinish']) assert.match(pre, new RegExp(`${name}: \\([^)]*keep = true\\) => call\\('[^']+', \\{[^}]*keep`));
});
