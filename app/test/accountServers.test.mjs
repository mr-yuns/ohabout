// 계정 바꾸기와 서버 주소: 저장된 지난 로그인(토큰)이 다른 서버로 나가지 않아요. main.mjs 는 그대로 읽어 올 수 없어 account:switch 와 auth:restore 의 글을 꺼내 진짜 모듈들과 돌려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAccountSwitch } from '../electron/accountSwitch.mjs';
import { generateKeyPair, generateSignKeyPair } from '../electron/e2ee.mjs';
import { NO_RETURN, heldLogins } from '../electron/heldLogins.mjs';
import { KeyStore, restoreSaved } from '../electron/keyStore.mjs';
import { plainStorage } from '../electron/plainStorage.mjs';
import { SEALED_HEAD, isSealed } from '../electron/configSecrets.mjs';
import * as saved from '../electron/savedAccounts.mjs';
import { cardName, ownName } from '../src/lib/profileEdit.js';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (from, to) => { const i = main.indexOf(from); const j = main.indexOf(to, i); assert.ok(i > 0 && j > i, from); return main.slice(i, j); };
const code = [
  cut('async function forgetLoginOf(', '// 잠긴 로그인을 풀어요'),
  cut('let resuming = null;', '// 비밀번호는 방 서버로'),
  cut("handle('account:switch', ", '// 세워 둔 계정을 이 Mac 에서 빼기'),
].join('\n');
const ONE = 'https://one.test', TWO = 'https://two.test';
const SEALED = `${SEALED_HEAD}AAAA`; // 풀지 못한 토큰
const keysFor = () => { const box = generateKeyPair(), sign = generateSignKeyPair(); return { publicKey: box.publicKey, privateKey: box.privateKey, signPublicKey: sign.signPublicKey ?? sign.publicKey, signKey: sign.signKey ?? sign.privateKey }; };
const copy = (k) => ({ ...k, privateKey: Buffer.from(k.privateKey), signKey: Buffer.from(k.signKey) });

/**
 * 로그인한 사람 없이 A(첫 서버)의 지난 로그인이 남은 Mac. B 는 둘째 서버의 계정.
 * live: 서버에 살아 있는 토큰 · bKeys: 이 Mac 에 B 의 열쇠가 있는지 · serverKeys: 서버가 아는 열쇠(기본은 이 Mac 의 것)
 * breaks: 새 계정을 여는 데 실패함
 */
async function mac({ breaks = false, live = ['tok-a', 'tok-b'], bKeys = true, bHeld = false, token = 'tok-a', serverUrl = ONE, only = '', serverKeys = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-servers-'));
  const safeStorage = plainStorage();
  const file = (id) => join(dir, `account-${createHash('sha256').update(id).digest('hex').slice(0, 24)}.key`);
  const accountKeys = (id) => new KeyStore({ file: file(id), safeStorage });
  const keyStore = new KeyStore({ file: join(dir, 'session-key.bin'), safeStorage });
  const keys = { a: keysFor(), b: keysFor() };
  const A = { id: `${ONE}\n1`, base: ONE, serverUrl: ONE, userId: 1, email: 'a@one.test', name: 'A', token: token || 'tok-a' };
  const B = { id: `${TWO}\n2`, base: TWO, serverUrl: TWO, userId: 2, email: 'b@two.test', name: 'B', token: 'tok-b' };
  if (only !== 'noKeys') await keyStore.save({ serverUrl: ONE, userId: 1, ...copy(keys.a) });
  if (bKeys) await accountKeys(B.id).save({ serverUrl: TWO, userId: 2, ...copy(keys.b) });
  const data = { token, serverUrl, lastEmail: A.email, accounts: bHeld ? [A] : [A, B] };
  const wrote = []; // 디스크에 적힌 순간마다의 주소와 토큰
  const store = { unread: () => false, lostAccounts: () => false, raw: (k) => data[k], get: (k) => (k === 'token' && isSealed(data.token) ? '' : k === 'accounts' ? data.accounts.map((a) => (isSealed(a.token) ? { ...a, token: '' } : a)) : data[k]), set: (k, v) => { data[k] = v; wrote.push([data.serverUrl, data.token]); } };
  store.setNow = store.set;
  if (bHeld) heldLogins(store).put(B, true);
  const sent = [];
  const ask = async (at, tok, path) => {
    if (tok) sent.push(`${tok} ${at}${path.split('?')[0]}`);
    const [who, home] = { 'tok-a': ['a', ONE], 'tok-b': ['b', TWO] }[tok] || [];
    if (!who || home !== at || !live.includes(tok)) throw Object.assign(new Error('401'), { status: 401, code: 'unauthorized', detail: { reason: 'expired' } });
    if (path === '/api/me') return { user: { id: who === 'a' ? 1 : 2, email: who === 'a' ? A.email : B.email } };
    const k = serverKeys[who] || keys[who];
    return { publicKey: k.publicKey, signPublicKey: k.signPublicKey };
  };
  class Connection { serverUrl = ''; token = ''; configure(o) { Object.assign(this, o); } api(_m, path) { return ask(this.serverUrl, this.token, path); } }
  const conn = new Connection(); conn.configure({ serverUrl });
  const accounts = saved.savedAccounts(store);
  const held = heldLogins(store);
  const orchestrator = { me: null, epoch: 1 };
  const handlers = {};
  const out = []; // 서버에서 끝낸 로그인
  const nothing = () => {};
  const env = {
    ...saved, NO_RETURN, runAccountSwitch, restoreSaved, Connection, store, conn, accounts, held, orchestrator, keyStore, accountKeys, accountList: accounts.list,
    handle: (k, f) => { handlers[k] = f; }, cleanText: (v) => v, localError: (m) => new Error(m), t: (k) => k, confirmBox: async () => ({ ok: true }), switchAsk: nothing,
    activeAccountId: () => (orchestrator.me ? (orchestrator.me.id === 1 ? A.id : B.id) : null), openLogins: async () => {}, leftLogins: { flush: async () => {} },
    parkSession: async () => { if (orchestrator.me) { orchestrator.me = null; orchestrator.epoch += 1; store.set('token', ''); } }, endSession: async () => { orchestrator.me = null; store.set('token', ''); }, logoutParked: async (a) => { out.push(`${a.token} ${a.serverUrl}`); },
    startSession: async (tok, user) => { if (breaks) throw new Error('열지 못함'); orchestrator.me = user; orchestrator.epoch += 1; conn.configure({ token: tok }); },
    endAccount: (id) => { accounts.drop(id); accountKeys(id).clear(); }, endStoredLogin: () => { store.set('token', ''); keyStore.clear(); }, appLog: { error: nothing },
    startKeys: null, keepPurge: { purgeOnStart: async () => {} }, later: nothing, lookEnds: nothing, vault: {}, windowRoom: nothing, accountDeletion: { peek: async () => [] }, shouldCheckOnStart: () => false,
    search: { wipeExcept: nothing }, oldKeys: false, scopeBaseFor: (_s, url) => url, setOutdated: nothing, wipeLeft: nothing, wipedSeats: new Set(), accountIdOf: (base, id) => `${base}\n${id}`, reviewDrafts: {},
  };
  new Function(...Object.keys(env), code)(...Object.values(env));
  return { A, B, data, sent, conn, out, wrote, orchestrator, has: (id) => existsSync(id ? file(id) : join(dir, 'session-key.bin')),
    pick: (id, opts) => handlers['account:switch'](id, { asked: true, ...opts }), restore: () => handlers['auth:restore']({ sender: {} }),
    strayed: () => sent.filter((x) => x.startsWith('tok-a') && x.includes(TWO)), apart: () => wrote.filter(([url, tok]) => url === TWO && tok && tok !== 'tok-b') };
}

test('지난 로그인이 남은 화면에서 다른 서버의 끝난 계정을 고름: 주소를 옮기지 않고 지난 로그인으로 이어 감. 알림의 [다시 로그인]은 그 서버로 감', async () => {
  for (const o of [{ live: ['tok-a'] }, { bKeys: false }]) { // 로그인이 끝남, 이 Mac 에 열쇠만 없음
    const m = await mac(o);
    const r = await m.pick(m.B.id);
    assert.deepEqual([r.resume, m.data.serverUrl, m.data.lastEmail], [true, ONE, 'a@one.test']);
    assert.deepEqual([(await m.restore()).status, m.orchestrator.me.id], ['ok', 1]);
    assert.deepEqual(await m.pick(null, { relogin: { email: r.email, serverUrl: r.serverUrl } }), { status: 'none', email: 'b@two.test', serverUrl: TWO });
    assert.deepEqual([m.strayed(), m.apart(), m.data.accounts.some((a) => a.id === m.A.id)], [[], [], true]);
  }
});

test("지난 로그인이 남은 화면에서 다른 서버의 '다시 로그인' 줄을 고름: 지난 로그인은 목록의 줄로 두고(열쇠도) 자리를 비운 뒤 주소를 옮김", async () => {
  for (const token of ['tok-a', SEALED]) {
    const m = await mac({ bHeld: true, token });
    assert.deepEqual(await m.pick(m.B.id), { status: 'none', email: 'b@two.test', serverUrl: TWO });
    assert.deepEqual([m.data.token, m.has(), m.has(m.A.id), m.apart()], ['', false, true, []]);
    if (token === SEALED) { m.data.accounts = m.data.accounts.map((a) => ({ ...a, token: 'tok-a' })); }
    assert.equal((await m.restore()).status, 'none', '다시 켜도 다른 서버에 묻지 않음');
    assert.deepEqual([(await m.pick(m.A.id)).status, m.orchestrator.me.id, m.data.serverUrl, m.strayed()], ['ok', 1, ONE, []], '고르면 비밀번호 없이 이어짐');
  }
  const same = await mac({ bHeld: true }); same.data.held[0].serverUrl = ONE;
  assert.deepEqual(await same.pick(same.B.id), { status: 'none', email: 'b@two.test', serverUrl: ONE, kept: true }, '풀지 못한 로그인이 자리에 남아 있음을 화면에 알려요');
  assert.equal(same.data.token, 'tok-a', '같은 서버면 지난 로그인을 건드리지 않음');
});

test('지난 로그인만 풀리지 않은 채 다른 서버의 끝난 계정을 고름: 주소와 토큰이 어긋난 채 남지 않음', async () => {
  const m = await mac({ live: ['tok-a'], token: SEALED });
  const r = await m.pick(m.B.id);
  assert.deepEqual([r.status, !!r.resume, m.data.serverUrl, m.data.lastEmail, m.data.token, m.has(m.A.id)], ['expired', false, TWO, 'b@two.test', '', true]);
  assert.deepEqual(m.apart(), []);
});

test('다른 서버의 산 계정으로 바꾸는 틈에 꺼져도, 앞 로그인의 토큰과 새 주소가 함께 적힌 순간이 없음', async () => {
  const m = await mac();
  assert.equal((await m.pick(m.B.id)).status, 'ok');
  assert.deepEqual([m.orchestrator.me.id, m.data.serverUrl, m.data.token, m.has(m.A.id)], [2, TWO, 'tok-b', true]);
  assert.deepEqual([m.apart(), m.strayed()], [[], []]);
});

test('예전 판이 주소만 옮겨 적은 파일로 켬: 그 토큰을 보내지 않고 목록의 줄로 둠', async () => {
  const m = await mac({ serverUrl: TWO });
  assert.deepEqual([(await m.restore()).status, m.sent, m.data.token], ['none', [], '']);
  assert.deepEqual([(await m.pick(m.A.id)).status, m.data.serverUrl, m.strayed()], ['ok', ONE, []]);
});

test('주소를 바꾸는 길은 하나뿐이에요(한 줄 설치는 토큰을 먼저 버림)', () => {
  assert.equal(main.match(/store\.set\('serverUrl'/g).length, 2);
  assert.match(main, /store\.set\('token', ''\);\n\s*store\.set\('serverUrl', url\);/);
  assert.equal(main.match(/await moveServer\(/g).length, 3);
});

test('고른 계정이 지난 로그인의 주인인데 이 Mac 에 열쇠가 없음: 자리만 비워 이어 가지 않고, 목록과 서버의 로그인은 그대로', async () => {
  const m = await mac({ only: 'noKeys' });
  const r = await m.pick(m.A.id);
  assert.deepEqual([r.status, r.noKeys, !!r.resume, m.data.token], ['locked', true, false, '']);
  assert.deepEqual([m.data.accounts.map((a) => a.token), m.out], [['tok-a', 'tok-b'], []]);
});

test('고른 계정의 열쇠가 서버와 다름: 목록에서 빼고 서버의 로그인도 그 서버에서 끝냄', async () => {
  const m = await mac({ serverKeys: { b: keysFor() } });
  assert.equal((await m.pick(m.B.id)).status, 'locked');
  assert.deepEqual([m.data.accounts.map((a) => a.id), m.out], [[m.A.id], [`tok-b ${TWO}`]]);
  const ended = await mac({ live: ['tok-a'] });
  await ended.pick(ended.B.id);
  assert.deepEqual(ended.out, [], '이미 끝난 로그인은 다시 끝내지 않음');
});

/** App.jsx 의 계정 바꾸기를 그대로 떼어, 메인의 답을 받은 화면의 설정(주소)을 봐요 */
async function screenAfter(m, id, user) {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const fn = app.slice(app.indexOf('  async function switchAccount(id'), app.indexOf('  switchAccountRef.current = switchAccount;'));
  let config = { serverUrl: m.data.serverUrl };
  let answer = null;
  const quiet = { hold() {}, release() {} };
  const env = {
    user, config, switchingAccount: false, sealedLogin: false, switchAsking: {}, switchingRef: {}, connectedRef: {}, switchAccountRef: {}, shared: quiet, sendLine: quiet, tNow: (k) => k, cantReturn: () => false, goneNotice: (k) => k, cardName, ownName,
    window: { room: { switchAccountAsk: async () => true, accounts: async () => [], switchAccount: async (...a) => (answer = await m.pick(...a)) } },
    setConfig: (f) => { config = f(config); }, ...Object.fromEntries(['notify', 'setSwitchingAccount', 'setSealedLogin', 'setAuthNotice', 'settleHeldDrafts', 'setAddFrom', 'resetSession', 'resumeLogin', 'setUser'].map((k) => [k, () => {}])),
  };
  await new Function(...Object.keys(env), `${fn}\nreturn switchAccount;`)(...Object.values(env))(id);
  return { answer, config };
}

test('다른 서버의 계정을 열다 실패해도 화면과 메인의 주소가 같음(어긋나면 다시 로그인한 뒤 보내기가 모두 거절됨)', async () => {
  for (const signedIn of [true, false]) { // 쓰던 계정에서 바꿈, 로그인 화면에서 고름
    const m = await mac({ breaks: true });
    if (signedIn) m.orchestrator.me = { id: 1 };
    const { answer, config } = await screenAfter(m, m.B.id, signedIn ? { id: 1 } : null);
    assert.deepEqual([answer.status, !!answer.resume, m.orchestrator.me], ['failed', false, null]);
    assert.deepEqual([m.conn.serverUrl, m.data.serverUrl, config.serverUrl], [TWO, TWO, TWO], signedIn ? '쓰던 계정에서' : '로그인 화면에서');
  }
  const ok = await mac();
  assert.deepEqual([(await screenAfter(ok, ok.B.id, null)).config.serverUrl, ok.conn.serverUrl], [TWO, TWO]);
});
