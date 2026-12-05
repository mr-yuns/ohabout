// 한 Mac 에서 여러 계정을 번갈아 로그아웃·로그인할 때 "방 서버의 열쇠 기억이 이 Mac 의 것과 달라요" 확인 창(trust-broken)이 뜨지 않는지.
// 앱처럼 열쇠 보관소(KeyVault) 하나를 계정이 바뀌어도 그대로 씁니다(main.mjs: open → … → lock).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../../server/src/server.js';
import * as e2ee from '../electron/e2ee.mjs';
import * as account from '../electron/account.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { TrustStore } from '../electron/trustStore.mjs';
import { ROOM_PROTO } from '../electron/connection.mjs';

const N = { N: e2ee.KDF_MIN_N, minN: e2ee.KDF_MIN_N };
let srv, base;
before(async () => {
  srv = createRoomServer({ rateLimit: false, publicEmailDomains: ['example.com'] });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(() => srv.close());

function fakeSafe() {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => true, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') };
}
const tmp = () => mkdtempSync(join(tmpdir(), 'ohabout-switch-'));
const db = (sql, ...args) => srv.db.prepare(sql).all(...args);
const run = (sql, ...args) => srv.db.prepare(sql).run(...args);
const raw = async (method, path, body, token = '') => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.error?.message || '오류'), { status: res.status, code: json.error?.code });
  return json;
};

// Mac 한 대: 열쇠 보관소 하나를 계정이 바뀌어도 계속 씁니다. hook 으로 열쇠 기억 올리기를 실패시키거나 붙잡아 둘 수 있습니다.
function mac() {
  const m = { dir: tmp(), token: '', broken: [], problems: [], hook: null, user: null, malformedTrustVersion: false };
  m.trustStore = new TrustStore({ dir: join(m.dir, 'trust'), safeStorage: fakeSafe() });
  m.api = async (method, path, body) => {
    const token = m.token;
    if (m.hook) await m.hook(method, path, body);
    const result = await raw(method, path, body, token);
    if (m.malformedTrustVersion && method === 'POST' && path === '/api/keys/trust') return { ...result, version: result.version + 1 };
    return result;
  };
  m.vault = new KeyVault({ api: m.api, delayMs: 0, jitterMs: 0 });
  m.vault.on('trust-broken', (info) => m.broken.push({ user: m.user?.id, ...info }));
  m.vault.on('problem', (e) => m.problems.push(e?.code || e?.message));
  m.vault.on('ask', (a) => { m.asks = [...(m.asks || []), a]; });
  m.content = new Content({ vault: m.vault, api: m.api, resyncGapMs: 0 });
  m.req = (method, path, body) => m.content.request(method, path, body);
  // 로그인(main.mjs 의 auth:login → startSession 순서): 토큰을 비우고 로그인한 뒤 열쇠 보관소를 열고, 토큰을 넣고 맞춤
  m.start = async (email, password, { sync = true } = {}) => {
    m.token = '';
    const r = await account.login(m.api, { email, password }, N);
    m.user = r.user;
    m.vault.open({ userId: r.user.id, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey, local: m.trustStore.scope(base, r.user.id) });
    m.token = r.token;
    if (sync) await m.vault.sync();
    return m;
  };
  // 로그아웃(main.mjs 의 endSession): 열쇠를 지우고 토큰을 비움
  m.stop = () => {
    m.content.forget?.();
    m.vault.lock();
    m.token = '';
  };
  return m;
}

const pw = (k) => `${k}-password-123`;
const email = (k) => `${k}@example.com`;
let admin;
const U = {};
async function signup(k, name) {
  const r = await account.signup((method, path, body) => raw(method, path, body), { email: email(k), name, title: '', password: pw(k) }, N);
  if (r.user.status === 'pending') await admin.req('POST', `/api/admin/users/${r.user.id}`, { status: 'active', orgAdmin: false });
  U[k] = r.user.id;
  return r.user.id;
}

const brokenOn = (m) => m.broken.map((b) => `${b.user}:${b.reason}`);
const serverTrust = (id) => db('SELECT version, blob FROM key_trust WHERE user_id = ?', id)[0] || null;
const failTrust = async (method, path) => { if (path === '/api/keys/trust') throw Object.assign(new Error('방 서버에 연결할 수 없어요.'), { code: 'offline' }); };
// 새 사람을 가입시키고, Mac m 에 로그인해 있는 사람이 그 사람과 비공개 방을 만듦(서로의 열쇠를 처음 받아 열쇠 기억이 바뀜)
async function meetNew(m, k) {
  await signup(k, k);
  const room = (await m.req('POST', '/api/rooms', { title: `${k} 와`, visibility: 'private', role: '', ai: 'none', invite: [{ userId: U[k] }] })).room.id;
  await m.vault.sync();
  return room;
}

test('준비: 관리자와 a·b 가 가입(관리자는 다른 Mac)', async () => {
  const am = mac();
  await account.signup((method, path, body) => raw(method, path, body), { email: 'admin@example.com', name: '관리자', title: '', password: 'admin-password-123' }, N);
  await am.start('admin@example.com', 'admin-password-123');
  admin = am;
  await signup('a', '가람');
  await signup('b', '보람');
});

test('한 Mac 에서 a·b 를 번갈아 로그인하며 서로의 열쇠를 받고 방을 만듦: 확인 창이 뜨지 않음', async () => {
  const m = mac();
  await m.start(email('a'), pw('a'));
  const room = (await m.req('POST', '/api/rooms', { title: 'a와 b', visibility: 'private', role: '', ai: 'none', invite: [{ userId: U.b }] })).room.id;
  await m.req('POST', `/api/rooms/${room}/messages`, { body: 'a 의 글' });
  m.stop();
  for (let i = 0; i < 4; i += 1) {
    await m.start(email('b'), pw('b'));
    await m.vault.sync();
    m.stop();
    await m.start(email('a'), pw('a'));
    await m.vault.sync();
    m.stop();
  }
  assert.deepEqual(brokenOn(m), []);
});

test('처음 로그인에서 열쇠 기억 올리기가 실패한 채 로그아웃 → 다른 계정 → 다시 로그인: 묻지 않고 이 Mac 의 사본을 다시 올림', async () => {
  const m = mac();
  await signup('first', '처음');
  m.hook = failTrust;
  await m.start(email('first'), pw('first'));
  const room = await meetNew(m, 'first-peer');
  assert.equal(serverTrust(U.first), null); // 서버에는 아직 없음
  const kept = await m.trustStore.scope(base, U.first).load();
  assert.deepEqual([kept.version, kept.pending, !!kept.trust.acc[`r:${room}`]], [0, true, true]); // 올리지 못한 변경만 있음
  m.stop();
  m.hook = null;
  await m.start(email('a'), pw('a'));
  m.stop();
  // 고치기 전: 여기서 missing 으로 멈춰 "이 Mac 의 열쇠 기억으로 이어 갈까요?"를 물었음
  await m.start(email('first'), pw('first'));
  assert.deepEqual(brokenOn(m), []);
  assert.equal(m.vault.roomState(room), 'ready');
  const up = serverTrust(U.first);
  assert.ok(e2ee.openTrust(m.vault.me.privateKey, U.first, up.version, up.blob).acc[`r:${room}`]); // 사본의 내용이 서버에 올라감
  const after = await m.trustStore.scope(base, U.first).load();
  assert.deepEqual([after.version, after.pending], [up.version, false]);
  m.stop();
});

test('열쇠 기억이 서버에 있는 계정: 새 사람의 열쇠를 받은 직후 올리기가 실패하거나 도는 중에 로그아웃해도, 번갈아 다시 로그인하면 묻지 않음', async () => {
  const m = mac();
  // (가) 올리기 실패 뒤 로그아웃
  await m.start(email('a'), pw('a'));
  const v0 = serverTrust(U.a).version;
  m.hook = failTrust;
  const room = await meetNew(m, 'peer1');
  assert.equal(serverTrust(U.a).version, v0);
  const kept = await m.trustStore.scope(base, U.a).load();
  assert.deepEqual([kept.version, kept.pending], [v0, true]);
  m.stop();
  m.hook = null;
  await m.start(email('b'), pw('b'));
  m.stop();
  await m.start(email('a'), pw('a'));
  assert.deepEqual(brokenOn(m), []);
  assert.ok(serverTrust(U.a).version > v0);
  assert.ok(e2ee.openTrust(m.vault.me.privateKey, U.a, serverTrust(U.a).version, serverTrust(U.a).blob).users[U.peer1]);
  assert.equal(m.vault.roomState(room), 'ready');
  // (나) 올리는 도중 로그아웃(요청은 로그아웃 뒤에 서버에 닿음)
  let release;
  m.hook = async (method, path) => { if (path === '/api/keys/trust') await new Promise((r) => { release = r; }); };
  const busy = (async () => { await signup('peer2', 'peer2'); await m.req('POST', '/api/rooms', { title: 'peer2', visibility: 'private', role: '', ai: 'none', invite: [{ userId: U.peer2 }] }).catch(() => {}); })();
  for (const end = Date.now() + 15000; !release && Date.now() < end;) await new Promise((r) => setTimeout(r, 10)); // CI 에서 느려도 넉넉히(최대 15초), 멈추면 곧바로
  assert.ok(release, '올리기가 시작됨');
  m.stop();
  m.hook = null;
  release();
  await busy;
  await m.start(email('b'), pw('b'));
  m.stop();
  await m.start(email('a'), pw('a'));
  assert.deepEqual(brokenOn(m), []);
  m.stop();
  // (다) 처음 로그인하는 b 와 a 가 서로의 열쇠를 처음 받는 순서를 바꿔 가며 몇 번 더
  for (let i = 0; i < 3; i += 1) {
    for (const k of ['b', 'a']) {
      m.hook = i % 2 ? failTrust : null;
      await m.start(email(k), pw(k));
      await m.vault.sync();
      m.stop();
    }
  }
  m.hook = null;
  for (const k of ['a', 'b']) { await m.start(email(k), pw(k)); m.stop(); }
  assert.deepEqual(brokenOn(m), []);
});

test('사람이 "이어 가기"를 고른 뒤 올리기가 실패한 채 로그아웃해도, 다음 로그인에서 같은 것을 다시 묻지 않음', async () => {
  const m = mac();
  await m.start(email('a'), pw('a'));
  const confirmed = serverTrust(U.a).version;
  m.stop();
  run('DELETE FROM key_trust WHERE user_id = ?', U.a); // 서버가 지움
  await m.start(email('a'), pw('a'));
  assert.deepEqual(brokenOn(m), [`${U.a}:missing`]);
  m.hook = failTrust;
  assert.equal(m.vault.resetTrust(), true);
  await m.vault.sync();
  assert.equal(serverTrust(U.a), null);
  m.stop();
  m.hook = null;
  m.broken.length = 0;
  // 고치기 전: 사본에 번호 0 + 내용이 적혀 로그인할 때마다 missing 으로 다시 물었음
  await m.start(email('a'), pw('a'));
  assert.deepEqual(brokenOn(m), []);
  assert.ok(serverTrust(U.a).version >= 1);
  assert.ok(confirmed > 0);
  m.stop();
});

test('보안 확인은 그대로: 같은 계정에서 서버가 이 Mac 이 확인한 번호보다 뒤로 가면(지움·되돌림) 아직 올리지 못한 변경이 있어도 물음', async () => {
  const m = mac();
  await m.start(email('b'), pw('b'));
  const old = serverTrust(U.b); // 옛 값(진짜로 내가 올렸던 것)
  await meetNew(m, 'peer3'); // 서버 번호가 올라감
  const confirmed = serverTrust(U.b).version;
  assert.ok(confirmed > old.version);
  // 아직 올리지 못한 변경을 남긴 채 로그아웃
  m.hook = failTrust;
  await meetNew(m, 'peer4');
  const kept = await m.trustStore.scope(base, U.b).load();
  assert.deepEqual([kept.version, kept.pending], [confirmed, true]);
  m.stop();
  m.hook = null;
  // (가) 서버가 옛 값으로 되돌림
  run('UPDATE key_trust SET version = ?, blob = ? WHERE user_id = ?', old.version, old.blob, U.b);
  await m.start(email('b'), pw('b'));
  assert.deepEqual(brokenOn(m), [`${U.b}:rollback`]);
  assert.equal(m.vault.roomKeys.size, 0);
  m.stop();
  // (나) 서버가 지움
  run('DELETE FROM key_trust WHERE user_id = ?', U.b);
  m.broken.length = 0;
  await m.start(email('b'), pw('b'));
  assert.deepEqual(brokenOn(m), [`${U.b}:missing`]);
  assert.equal(serverTrust(U.b), null); // 멈춘 동안 아무것도 올리지 않음
  m.stop();
  // (다) 앱이 켜져 있는 동안 서버가 지우고, 다시 올리기가 실패한 채 로그아웃해도 확인한 번호는 내려가지 않아 다음 로그인에서 물음
  m.broken.length = 0;
  run('INSERT INTO key_trust (user_id, version, blob, updated_at) VALUES (?, ?, ?, ?)', U.b, old.version, old.blob, new Date().toISOString());
  await m.start(email('b'), pw('b')); // 되돌린 값이라 물음 → 이어 가기로 서버를 고침
  m.vault.resetTrust();
  await m.vault.sync();
  const now = serverTrust(U.b).version;
  run('DELETE FROM key_trust WHERE user_id = ?', U.b);
  m.hook = failTrust;
  await m.vault.sync();
  m.stop();
  m.hook = null;
  m.broken.length = 0;
  assert.equal((await m.trustStore.scope(base, U.b).load()).version, now);
  await m.start(email('b'), pw('b'));
  assert.deepEqual(brokenOn(m), [`${U.b}:missing`]);
  m.stop();
});

test('옛 모양의 사본(pending 칸 없음)이 번호 0 인데 내용이 있고 서버에 기억이 없으면 예전처럼 물음', async () => {
  const m = mac();
  await signup('legacy', '옛사본');
  m.hook = failTrust;
  await m.start(email('legacy'), pw('legacy'));
  await meetNew(m, 'legacy-peer');
  const scope = m.trustStore.scope(base, U.legacy);
  const kept = await scope.load();
  const { pending, ...oldShape } = kept;
  assert.equal(pending, true);
  scope.save(oldShape);
  m.stop();
  m.hook = null;
  await m.start(email('legacy'), pw('legacy'));
  assert.deepEqual(brokenOn(m), [`${U.legacy}:missing`]);
  m.stop();
});

test('세션 중 서버가 열쇠 기억을 지워 낮은 번호로 다시 올려도 확인한 번호는 내려가지 않아, 다음 로그인에서 rollback 으로 멈춤', async () => {
  const m = mac();
  await signup('wipe', '지움');
  await m.start(email('wipe'), pw('wipe'));
  await meetNew(m, 'wipe-peer1');
  await meetNew(m, 'wipe-peer2');
  const confirmed = serverTrust(U.wipe).version;
  assert.ok(confirmed > 1);
  run('DELETE FROM key_trust WHERE user_id = ?', U.wipe); // 세션 중 서버가 지움
  await m.vault.sync(); // 묻지 않고 이 앱의 기억을 다시 올림(낮은 번호)
  assert.ok(serverTrust(U.wipe).version < confirmed);
  assert.equal(m.vault.trustConfirmed, confirmed);
  m.stop();
  assert.equal((await m.trustStore.scope(base, U.wipe).load()).version, confirmed);
  await m.start(email('wipe'), pw('wipe'));
  assert.deepEqual(brokenOn(m), [`${U.wipe}:rollback`]);
  m.stop();
});

test('앞 계정의 맞추기가 끝나기 전에 잠그고 다른 계정으로 열면, 새 계정의 맞추기가 옛 promise 에 묻히지 않고 실제로 돎', async () => {
  const m = mac();
  await m.start(email('a'), pw('a'), { sync: false });
  let release;
  m.hook = async () => { m.hook = null; await new Promise((r) => { release = r; }); };
  const old = m.vault.sync();
  for (const end = Date.now() + 15000; !release && Date.now() < end;) await new Promise((r) => setTimeout(r, 10)); // CI 에서 느려도 넉넉히(최대 15초), 멈추면 곧바로
  assert.ok(release, '앞 계정의 맞추기가 요청 도중에 멈춰 있음');
  m.stop();
  await m.start(email('b'), pw('b'), { sync: false });
  const fresh = m.vault.sync();
  assert.notEqual(fresh, old);
  release();
  await fresh;
  await old.catch(() => {});
  assert.equal(m.vault.me.userId, U.b);
  assert.ok(m.vault.trust, '새 계정의 열쇠 기억을 읽음');
  assert.ok(m.vault.trustVersion > 0);
  assert.deepEqual(brokenOn(m), []);
  m.stop();
});

test('열쇠 기억 확인 창의 답은 물었을 때와 같은 계정(사용자·서버)일 때만 씀', async () => {
  const { trustAnswerApplies } = await import('../electron/keys.mjs');
  const asked = { userId: 'u1', serverUrl: 'https://a' };
  assert.equal(trustAnswerApplies(asked, { userId: 'u1', serverUrl: 'https://a' }), true);
  assert.equal(trustAnswerApplies(asked, { userId: 'u2', serverUrl: 'https://a' }), false);
  assert.equal(trustAnswerApplies(asked, { userId: 'u1', serverUrl: 'https://b' }), false);
  assert.equal(trustAnswerApplies(asked, { userId: undefined, serverUrl: 'https://a' }), false); // 로그아웃 뒤
  assert.equal(trustAnswerApplies({ userId: undefined, serverUrl: 'https://a' }, { userId: undefined, serverUrl: 'https://a' }), false);
});

test('이미 알려진 변경 열쇠(seen)는 확인 번호 없이 승인할 수 없다', async () => {
  const { KeyVault } = await import('../electron/keys.mjs');
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => ({ version: 1 }), delayMs: 0, jitterMs: 0 });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, signPublicKey: sign.signPublicKey, signKey: sign.signKey });
  vault.trust = { users: {}, holders: {}, acc: {}, denied: {}, left: {} };
  vault.asks.set('seen-key', { id: 'seen-key', type: 'trust', reason: 'seen', userId: 2, name: '바뀐 구성원', bundle: { publicKey: pair.publicKey, signPublicKey: sign.signPublicKey } });
  assert.equal(vault.answer('seen-key', 'grant'), false);
  assert.ok(vault.asks.has('seen-key'));
  assert.equal(vault.trust.users[2], undefined);
  vault.lock();
});

test('구성원 확인 기록의 응답 순서가 누락·불일치하면 확인 번호를 올리지 않고 다시 올릴 대기로 둠', async () => {
  const m = mac();
  await m.start(email('a'), pw('a'));
  const before = serverTrust(U.a).version;
  m.malformedTrustVersion = true;
  await meetNew(m, 'bad-trust-version-peer');
  const kept = await m.trustStore.scope(base, U.a).load();
  assert.ok(serverTrust(U.a).version > before); // 서버는 요청을 처리했지만 응답 계약 불일치가 먼저 문제로 기록됨
  assert.ok(m.problems.includes('trust_version'));
  assert.ok(kept.version <= serverTrust(U.a).version, '서버가 확인한 적 없는 순서를 로컬에 기록하지 않습니다.');
  m.stop();
});

test('오래 쓴 계정의 확인 기록 순번도 다음 로그인에서 보존한다', async () => {
  const m = mac();
  await signup('long-use', '오래 쓴 계정');
  await m.start(email('long-use'), pw('long-use'));
  const scope = m.trustStore.scope(base, U['long-use']);
  const kept = await scope.load();
  m.stop();
  scope.save({ ...kept, version: 100001, pending: false });
  await m.start(email('long-use'), pw('long-use'));
  assert.deepEqual(brokenOn(m), [`${U['long-use']}:rollback`]);
  m.stop();
});
