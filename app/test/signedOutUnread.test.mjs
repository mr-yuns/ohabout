// 설정을 읽지 못하는 동안 [로그아웃]한 로그인은 설정이 다시 읽혀도, 앱을 껐다 켜도 되살아나지 않아요. 그 뒤에 로그인한 계정은 같은 계정이어도 그대로예요.
// main.mjs 는 그대로 읽어 올 수 없어 그 글을 꺼내 진짜 설정·열쇠 파일 모듈과 돌려요. 여기서 보지 않는 것은 아무 일도 하지 않는 것으로 채워요.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as e2ee from '../core/e2ee.mjs';
import * as scope from '../electron/accountScope.mjs';
import * as heldMod from '../electron/heldLogins.mjs';
import { KeyStore, restoreSaved } from '../electron/keyStore.mjs';
import { LeftLogins } from '../electron/leftLogins.mjs';
import { runLogout } from '../electron/logoutAsk.mjs';
import { plainStorage } from '../electron/plainStorage.mjs';
import * as saved from '../electron/savedAccounts.mjs';
import { seatOwners } from '../electron/seatOwners.mjs';
import { unreadable } from './support/unreadable.mjs';

const HOME = 'https://www.ohabout.com', dir = { now: '' };
const flip = (b) => Buffer.from(b).map((x) => x ^ 0x5a);
globalThis.__leftDir = () => dir.now;
globalThis.__leftSafe = { isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'keychain', encryptStringAsync: async (t) => flip(Buffer.from(t)), decryptStringAsync: async (r) => ({ result: flip(r).toString() }) };
registerHooks({
  resolve: (s, c, next) => (s === 'electron' ? { url: 'ohabout-test:electron-left', shortCircuit: true } : next(s, c)),
  load: (url, c, next) => (url === 'ohabout-test:electron-left'
    ? { format: 'module', shortCircuit: true, source: 'export const app = { getPath: () => globalThis.__leftDir(), isPackaged: true, whenReady: async () => {} }; export const safeStorage = globalThis.__leftSafe; export default { app, safeStorage };' }
    : next(url, c)),
});

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (from, to) => { const i = main.indexOf(from), j = main.indexOf(to, i); assert.ok(i > 0 && j > i, from); return main.slice(i, j); };
const code = [
  cut('let sessionBase = null;', 'const accountIdOf'),
  cut('function dropAccount(', '// 만료를 안 뒤에'),
  cut('async function startSession(', '// 이 Mac 에서 Claude'),
  cut('let resuming = null;', '// 비밀번호는 방 서버로'),
  cut('function recoveryConnection(', 'function recoveryInput('),
  cut("handle('auth:forget'", "handle('conn:state'"),
  main.match(/^ *store\.onLeft\([^\n]*/m)?.[0] || '',
  'handlers.signIn = startSession;',
].join('\n');
const nothing = new Proxy(function () {}, { get: (_t, k) => (k === 'then' || typeof k === 'symbol' ? undefined : nothing), apply: () => nothing });
const pairs = new Map();
const keysFor = (id) => { if (!pairs.has(id)) pairs.set(id, { ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() }); const k = pairs.get(id); return { ...k, privateKey: Buffer.from(k.privateKey), signKey: Buffer.from(k.signKey) }; };
const person = (id) => ({ id, email: `u${id}@one.test`, name: `이름${id}` });
const idOf = (id) => `${HOME}\n${id}`;
const keyName = (id) => `account-${createHash('sha256').update(idOf(id)).digest('hex').slice(0, 24)}.key`;
const cfg = () => join(dir.now, 'config.json'), mark = () => `${cfg()}.signed-out`;
const marked = () => { try { lstatSync(mark()); return true; } catch { return false; } };
const settle = async (m) => { for (let i = 0; i < 4; i += 1) { await new Promise((r) => setTimeout(r, 2)); await m.store.settled(); } };
let runs = 0;

/** 앱을 한 번 켬. live: 서버에 살아 있는 로그인(토큰 → 번호) */
async function boot(live) {
  const { store } = await import(`../electron/store.mjs?left${runs += 1}`);
  store.get('deviceId');
  const safeStorage = plainStorage(), m = { store, live, at: {}, handlers: {} };
  const keyStore = new KeyStore({ file: join(dir.now, 'session-key.bin'), safeStorage });
  const accountKeys = (id) => new KeyStore({ file: join(dir.now, `account-${createHash('sha256').update(id).digest('hex').slice(0, 24)}.key`), safeStorage });
  const leftLogins = new LeftLogins({ read: () => store.raw('leftLogins'), write: (v) => store.set('leftLogins', v), post: async (l) => { if (m.off) throw new Error('network'); live.delete(l.token); return 200; }, later: () => ({ failed() {}, done() {} }) });
  const accounts = saved.savedAccounts(store, { left: (a) => void leftLogins.end(a) });
  const orchestrator = { me: null, epoch: 1, setUser(u) { this.me = u; }, handledKey: () => 'h' };
  const conn = { token: '', configure(o) { Object.assign(this, o); }, connect() {}, async api(_m, path) {
    const id = live.get(this.token);
    if (!id) throw Object.assign(new Error('401'), { status: 401 });
    return path === '/api/me' ? { user: person(id) } : keysFor(id);
  } };
  const env = {
    ...scope, ...saved, ...heldMod, runLogout, restoreSaved, store, keyStore, accountKeys, leftLogins, accounts, orchestrator, conn, handlers: m.handlers,
    accountList: accounts.list, putAccount: accounts.put, held: heldMod.heldLogins(store), accountIdOf: (b, id) => `${b}\n${id}`, scopeBaseFor: () => HOME, resolveKeep: () => true,
    openServerScope: async () => { m.at.scope?.(); return HOME; }, closeScheduled: () => m.at.put?.(), seats: seatOwners(store, dir.now), app: { getPath: () => dir.now }, hasUnsent: () => false,
    handle: (k, f) => { m.handlers[k] = f; }, askOnce: (_what, ask) => ask(), wipedSeats: new Set(), localError: (x) => new Error(x), t: (k) => k, confirmBox: async () => ({ ok: true }), leavingWork: async () => ({ n: 0 }),
    vault: { open() {}, unlocked: false }, startKeys: null, keepPurge: { purgeOnStart: async () => {} }, accountDeletion: { peek: async () => [] }, shouldCheckOnStart: () => false, oldKeys: false, later() {},
    soloStore: { all: () => [], setScope() {} }, scheduled: { open: async () => true },
  };
  new Function('env', `with (env) { ${code} }`)(new Proxy(env, { has: (o, k) => typeof k === 'string' && (k in o || !(k in globalThis)), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : nothing), set: (o, k, v) => { o[k] = v; return true; } }));
  await store.openSecrets(); void leftLogins.flush(); // openKeysAtStart·startMain
  return Object.assign(m, { orchestrator, restore: async () => (await m.handlers['auth:restore']({ sender: {} })).status, forget: () => m.handlers['auth:forget'](),
    signIn: async (id, token) => { live.set(token, id); await m.handlers.signIn(token, person(id), keysFor(id)); await settle(m); },
    rows: () => accounts.kept().map((a) => a.userId), files: () => readdirSync(dir.now).filter((f) => f.endsWith('.key') || f === 'session-key.bin').sort() });
}
/** 1번으로 로그인한 채 껐고, 2번도 목록에 있는 Mac. parked: 1번을 세워 둔 적이 있어 그 열쇠 파일이 있음 */
async function seed(parked = true) {
  dir.now = mkdtempSync(join(tmpdir(), 'ohabout-left-'));
  const live = new Map(), m = await boot(live), box = (id) => new KeyStore({ file: join(dir.now, keyName(id)), safeStorage: plainStorage() }).save({ serverUrl: HOME, userId: id, ...keysFor(id) });
  await m.signIn(2, 'tok-2'); await box(2); m.store.set('token', ''); m.orchestrator.me = null;
  await m.signIn(1, 'tok-1'); if (parked) await box(1);
  assert.deepEqual([m.store.get('token'), m.rows(), [...live.keys()]], ['tok-1', [2, 1], ['tok-2', 'tok-1']]);
  return live;
}
/** 못 읽은 채 켜서 연결 화면에서 [로그아웃] */
async function left(live, back) {
  const m = await boot(live);
  assert.equal(await m.restore(), 'offline');
  assert.equal(await m.forget(), true);
  assert.ok(marked() || back === null);
  return m;
}
const outNow = async (m, live, name) => {
  await settle(m);
  assert.deepEqual([m.store.get('token'), m.rows(), m.files(), [...live.keys()], marked(), m.store.get('signedOut')], ['', [2], [keyName(2)], ['tok-2'], false, undefined], name);
  assert.equal(m.store.get('accounts')[0].token, 'tok-2', '남은 계정은 비밀번호 없이 고를 수 있게 풀려 있음');
};

for (const parked of [true, false]) {
  test(`설정이 같은 실행에서 다시 읽힘(${parked ? '계정을 바꾼 적 있음' : '없음'}): 토큰·목록의 줄·열쇠 파일·서버의 로그인이 모두 끝나요`, async () => {
    const live = await seed(parked), before = readFileSync(cfg()), back = unreadable(cfg());
    let m; try { m = await left(live); } finally { back(); }
    assert.ok(readFileSync(cfg()).equals(before), '읽지 못한 파일은 덮지 않음');
    m.store.get('token'); await outNow(m, live);
    const again = await boot(live);
    assert.equal(await again.restore(), 'none'); await outNow(again, live, '다시 켜도');
  });
}

test('비밀번호 재설정은 로그아웃한 뒤 설정이 다시 읽혀도 이어져요', async () => {
  const live = await seed(), back = unreadable(cfg());
  let m; try { m = await left(live); } finally { back(); }
  await m.handlers['auth:recoveryStart']({ serverUrl: HOME, email: 'u1@one.test' });
});

test('읽히기 전에 앱을 끔: 다음에 켤 때 같은 결과. 표시에는 비밀값이 없고, 그때도 못 읽으면 읽힐 때 해요', async () => {
  for (const runsShut of [0, 1]) {
    const live = await seed(); let back = unreadable(cfg());
    try {
      await left(live);
      assert.ok(!/tok-|ss1:/.test(readlinkSync(mark())));
      for (let i = 0; i < runsShut; i += 1) { const m = await left(live); back(); m.store.get('token'); await outNow(m, live, '두 번째 실행에서 읽힘'); }
    } finally { back(); }
    const m = await boot(live);
    assert.equal(await m.restore(), 'none'); assert.equal(m.orchestrator.me, null);
    await outNow(m, live, `못 읽은 실행 ${runsShut + 1}`);
  }
});

test('서버에 닿지 못하면 끝낼 로그인으로 적어 두었다가 다음에 끝내요. 비운 것을 적지 못하면(디스크 가득) 표시를 남겨 다음에 켤 때 다시 해요', async () => {
  let live = await seed(), back = unreadable(cfg());
  let m; try { m = await left(live); } finally { back(); }
  m.off = true; m.store.get('token'); await settle(m);
  assert.deepEqual([[...live.keys()], m.store.get('leftLogins')], [['tok-2', 'tok-1'], [{ serverUrl: HOME, token: 'tok-1' }]]);
  await outNow(await boot(live), live);

  live = await seed(); back = unreadable(cfg());
  try { m = await left(live); } finally { back(); }
  const real = fs.writeFileSync; fs.writeFileSync = (p, ...a) => { if (String(p) === `${cfg()}.tmp`) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return real(p, ...a); }; syncBuiltinESMExports();
  try { assert.equal(m.store.get('token'), ''); assert.ok(marked()); } finally { fs.writeFileSync = real; syncBuiltinESMExports(); }
  const next = await boot(live);
  assert.equal(await next.restore(), 'none'); await outNow(next, live);
});

test('표시를 적지 못해도 같은 실행에서는 되살아나지 않아요', async () => {
  const live = await seed(), back = unreadable(cfg()), real = fs.symlinkSync;
  fs.symlinkSync = () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); }; syncBuiltinESMExports();
  let m; try { m = await left(live, null); assert.equal(marked(), false); } finally { fs.symlinkSync = real; syncBuiltinESMExports(); back(); }
  m.store.get('token'); await outNow(m, live);
});

test('로그아웃한 뒤 앱을 켜 둔 채 설정 파일이 다른 것(2번이 로그인한 채)으로 바뀌면 그 로그인은 그대로예요', async () => {
  const live = await seed(), was = JSON.parse(readFileSync(cfg(), 'utf8')), files = [keyName(1), keyName(2)].sort(), back = unreadable(cfg());
  let m; try { m = await left(live); fs.writeFileSync(cfg(), JSON.stringify({ ...was, token: was.accounts.find((a) => a.userId === 2).token })); } finally { back(); }
  m.store.get('token'); await settle(m); await m.store.openSecrets();
  assert.deepEqual([m.store.get('token'), m.rows(), m.files().filter((f) => f.startsWith('account-')), live.has('tok-2')], ['tok-2', [2, 1], files, true]);
});

// 표시가 나중의 로그인을 건드리지 않는지: 같은 계정(1)·목록의 다른 계정(2)·새 계정(3) × 설정이 읽히는 때
for (const id of [1, 2, 3]) {
  for (const when of ['끝내 못 읽음', '로그인하기 전', '로그인하는 중', '목록에 적은 직후']) {
    test(`로그아웃한 뒤 ${id}번 계정으로 다시 로그인(설정이 읽힌 때: ${when}): 그 로그인은 그대로이고, 옛 표시가 남아 있어도 로그아웃되지 않아요`, async () => {
      const live = await seed(); let back = unreadable(cfg());
      try {
        const m = await left(live), text = readlinkSync(mark());
        if (when === '로그인하기 전') back();
        if (when === '로그인하는 중') m.at.scope = back;
        if (when === '목록에 적은 직후') m.at.put = back;
        await m.signIn(id, 'tok-new'); back(); await settle(m);
        const others = when === '끝내 못 읽음' ? [] : [2].filter((x) => x !== id);
        const check = (x, name) => assert.deepEqual([x.store.get('token'), x.orchestrator.me?.id, x.rows().sort(), live.get('tok-new'), marked()], ['tok-new', id, [...others, id].sort(), id, false], name);
        check(m, '그 실행');
        if (when !== '끝내 못 읽음') assert.equal(live.has('tok-1'), false, '옛 로그인은 서버에서도 끝남');
        symlinkSync(text, mark()); // 표시를 지우기 직전에 꺼짐
        const next = await boot(live);
        assert.equal(await next.restore(), 'ok'); await settle(next); check(next, '다시 켬');
      } finally { back(); }
    });
  }
}
