// 열쇠 기억·서명 열쇠·첨부·보관소 복구 확인(앱 쪽). 서버와 앱 흉내를 함께 보는 시험은 server/test/review2.test.js 에 있습니다.
//   높음 1  열쇠 기억을 이 Mac 에도 두고(trustStore.mjs), 앱을 다시 켰을 때 서버의 기억이 없어졌거나 옛 값이면 멈춤
//   중간 4  예전 서명 열쇠는 그 열쇠가 바뀌기 전의 번호에만 씀
//   낮음 1  받은 첨부가 파일 열쇠로 풀리는지 확인한 뒤에만 받았다고 알림
//   낮음 2  대화 보관소의 기록이 깨지면 깨진 파일을 남기고, 뒤의 묶음은 살림
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../../server/src/server.js';
import * as e2ee from '../electron/e2ee.mjs';
import * as account from '../electron/account.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { TrustStore } from '../electron/trustStore.mjs';
import { ChatStore } from '../electron/chatStore.mjs';
import { ROOM_PROTO } from '../electron/connection.mjs';

const N = { N: e2ee.KDF_MIN_N, minN: e2ee.KDF_MIN_N };
let srv, base;
before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(() => srv.close());

// Electron safeStorage 를 흉내 냅니다(키체인 열쇠 대신 고정 열쇠로 XOR. 잠근 값에 원문이 그대로 남지 않는 것만 같습니다).
function fakeSafe({ available = true } = {}) {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => available, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') };
}
const tmp = () => mkdtempSync(join(tmpdir(), 'ohabout-trust-'));
const db = (sql, ...args) => srv.db.prepare(sql).all(...args);
const run = (sql, ...args) => srv.db.prepare(sql).run(...args);

// Mac 한 대(앱 데이터 폴더 dir). 앱을 켜서 로그인하면(start) 열쇠 보관소가 이 Mac 에 둔 열쇠 기억의 사본을 함께 씁니다.
function mac(dir = tmp(), safeStorage = fakeSafe()) {
  const m = { dir, trustStore: new TrustStore({ dir: join(dir, 'trust'), safeStorage }) };
  m.start = async (email, password, how = 'login', extra = {}) => {
    const c = { token: '', asks: [], broken: [], problems: [] };
    c.api = async (method, path, body) => {
      const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, ...(c.token ? { Authorization: `Bearer ${c.token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw Object.assign(new Error(json.error?.message || '오류'), { status: res.status, code: json.error?.code });
      return json;
    };
    const r = how === 'reset' ? await account.finishReset(c.api, { email, tempPassword: extra.tempPassword, newPassword: password }, N) : await account.login(c.api, { email, password }, N);
    c.token = r.token;
    c.user = r.user;
    c.vault = new KeyVault({ api: c.api, delayMs: 0, jitterMs: 0 });
    c.vault.on('ask', (a) => c.asks.push(a));
    c.vault.on('trust-broken', (info) => c.broken.push(info));
    c.vault.on('problem', (e) => c.problems.push(e));
    c.content = new Content({ vault: c.vault, api: c.api, resyncGapMs: 0 });
    c.req = (method, path, body) => c.content.request(method, path, body);
    c.vault.open({ userId: r.user.id, serverId: (await c.api('GET', '/api/health')).serverId, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey, local: m.trustStore.scope(base, r.user.id) });
    await c.vault.sync();
    return c;
  };
  return m;
}
const P = {};
const M = {};
async function signup(key, name) {
  const domain = key === 'b' ? 'gmail.com' : 'example.com';
  const email = `${key}@${domain}`;
  const api = async (method, path, body) => (await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO }, body: JSON.stringify(body) })).json();
  const r = await account.signup(api, { email, name, title: '', password: `${key}-password-123` }, N);
  if (r.user.approvalBy === 'org') await P.b.api('PATCH', `/api/org/users/${r.user.id}`, { status: 'active' });
  else if (r.user.status === 'pending') await P.admin.req('POST', `/api/admin/users/${r.user.id}`, { status: 'active' });
  M[key] = mac();
  P[key] = await M[key].start(email, `${key}-password-123`);
  return P[key];
}
const syncAll = async (...who) => { for (let i = 0; i < 3; i += 1) for (const p of who) await p.vault.sync(); };

test('이 Mac 의 열쇠 기억 사본: 잠겨서 저장되고, 로그아웃해도 남으며, "내 자료 지우기"로만 지워짐', async () => {
  const dir = tmp();
  const store = new TrustStore({ dir, safeStorage: fakeSafe() });
  const scope = store.scope('http://room.test', 3);
  assert.equal(await scope.load(), null); // 저장한 적 없음
  const data = { version: 4, publicKey: 'my-public-key', trust: { users: { 7: { cur: ['their-public-key', 'their-sign-key'], old: [] } }, holders: {}, acc: { 'r:5': { 1: 'fingerprint-1' } }, denied: {} } };
  assert.equal(scope.save(data), true);
  const files = readdirSync(TrustStore.scopeDir(dir, 'http://room.test', 3)).sort();
  assert.deepEqual(files, ['key.bin', 'trust.bin']);
  for (const f of files) {
    const raw = readFileSync(join(TrustStore.scopeDir(dir, 'http://room.test', 3), f));
    for (const text of ['their-public-key', 'fingerprint-1', 'my-public-key']) assert.ok(!raw.includes(Buffer.from(text)), `${f} ${text}`);
  }
  // 앱을 다시 켬(새 TrustStore): 그대로 읽힘. 다른 계정·다른 서버의 것은 따로
  const again = new TrustStore({ dir, safeStorage: fakeSafe() });
  assert.deepEqual(await again.scope('http://room.test', 3).load(), data);
  assert.equal(await again.scope('http://room.test', 4).load(), null);
  assert.equal(await again.scope('http://other.test', 3).load(), null);
  // 다른 계정의 파일을 가져다 놓으면 풀리지 않음(사용자 번호가 함께 묶여 있음)
  const four = again.scope('http://room.test', 4);
  await four.load();
  four.save({ ...data, version: 9 });
  writeFileSync(join(TrustStore.scopeDir(dir, 'http://room.test', 4), 'trust.bin'), readFileSync(join(TrustStore.scopeDir(dir, 'http://room.test', 3), 'trust.bin')));
  assert.equal(await again.scope('http://room.test', 4).load(), null);
  // 키체인을 쓸 수 없는 Mac: 아무것도 두지 않음
  const none = new TrustStore({ dir: tmp(), safeStorage: fakeSafe({ available: false }) }).scope('http://room.test', 3);
  assert.equal(await none.load(), null);
  assert.equal(none.save(data), false);
  // "이 Mac 에서 내 자료 지우기"
  again.wipe('http://room.test', 3);
  assert.equal(existsSync(TrustStore.scopeDir(dir, 'http://room.test', 3)), false);
});

test('준비: 관리자·나래·다온이 가입하고 비공개 방에서 이야기함', async () => {
  M.admin = mac();
  const api = async (method, path, body) => (await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO }, body: JSON.stringify(body) })).json();
  await account.signup(api, { email: 'admin@example.com', name: '관리자', title: '', password: 'admin-password-123' }, N);
  P.admin = await M.admin.start('admin@example.com', 'admin-password-123');
  const [b, c] = [await signup('b', '나래'), await signup('c', '다온')];
  await b.api('GET', '/api/users?q=c@example.com');
  await c.api('GET', '/api/users?q=b@gmail.com');
  P.room = (await b.req('POST', '/api/rooms', { title: '둘만의 방', visibility: 'private', role: '', ai: 'none', invite: [{ userId: c.user.id }] })).room.id;
  await b.req('POST', `/api/rooms/${P.room}/messages`, { body: '나래의 글' });
  await syncAll(b, c);
  assert.equal(c.vault.roomState(P.room), 'ready');
  // 다온의 Mac 에 열쇠 기억의 사본이 있음(서버에 있는 순서 번호와 같은 번호로)
  const kept = await M.c.trustStore.scope(base, c.user.id).load();
  assert.equal(kept.version, db('SELECT version FROM key_trust WHERE user_id = ?', c.user.id)[0].version);
  assert.ok(kept.trust.acc[`r:${P.room}`][1]);
  assert.equal(kept.publicKey, c.vault.me.publicKey);
});

test('높음 1: 같은 Mac 에서 앱을 다시 켰을 때 서버의 열쇠 기억이 지워졌거나 옛 값이면 멈추고, 이 Mac 의 기억으로 이어 감. 새 Mac 은 서버의 기억을 믿을 수밖에 없음', async () => {
  const c = P.c;
  // 새 방의 서명 이력으로 저장된 순서를 한 번 더 올려 롤백을 시험합니다.
  await c.req('POST', '/api/rooms', { title: '복구 시험 보조 방', visibility: 'private', invite: [{ userId: P.b.user.id }] });
  await syncAll(c, P.b);
  const good = db('SELECT version, blob FROM key_trust WHERE user_id = ?', c.user.id)[0];
  const privateKey = Buffer.from(c.vault.me.privateKey);
  c.vault.lock(); // 앱을 끔(로그아웃해도 이 Mac 의 사본은 남음)
  // (가) 서버가 기억을 지움
  run('DELETE FROM key_trust WHERE user_id = ?', c.user.id);
  let again = await M.c.start('c@example.com', 'c-password-123');
  assert.deepEqual(again.broken, [{ reason: 'missing', local: true }]);
  assert.deepEqual([again.vault.trustBroken, again.vault.roomKeys.size, again.vault.roomState(P.room)], [true, 0, 'waiting']);
  assert.equal(db('SELECT COUNT(*) AS n FROM key_trust WHERE user_id = ?', c.user.id)[0].n, 0); // 멈춘 동안에는 서버에 아무것도 올리지 않음
  again.vault.lock();
  // (나) 서버가 옛 값으로 되돌림(순서 번호가 이 Mac 이 아는 것보다 낮음)
  const old = e2ee.sealTrust(privateKey, c.user.id, 1, { v: 1, users: {}, holders: {}, acc: {}, denied: {} }); // 방이 생기기 전의 빈 기억(백업 사본에 있던 옛 값)
  run('INSERT INTO key_trust (user_id, version, blob, updated_at) VALUES (?, 1, ?, ?)', c.user.id, old, new Date().toISOString());
  assert.ok(good.version > 1);
  again = await M.c.start('c@example.com', 'c-password-123');
  assert.deepEqual(again.broken, [{ reason: 'rollback', local: true }]);
  assert.equal(again.vault.roomKeys.size, 0);
  // 사람이 이어 가기로 함: 이 Mac 의 기억을 쓰고(서버 값으로 덮지 않음), 서버에 다시 올림
  assert.equal(again.vault.resetTrust(), true);
  await again.vault.sync();
  assert.equal(again.vault.roomState(P.room), 'ready');
  assert.ok(again.vault.trust.acc[`r:${P.room}`][1]);
  assert.ok(again.vault.trust.users[P.b.user.id]);
  const back = db('SELECT version, blob FROM key_trust WHERE user_id = ?', c.user.id)[0];
  assert.ok(e2ee.openTrust(again.vault.me.privateKey, c.user.id, back.version, back.blob).acc[`r:${P.room}`]);
  // (다) 다시 켜면 아무 일 없음(서버와 이 Mac 이 맞음)
  again.vault.lock();
  again = await M.c.start('c@example.com', 'c-password-123');
  assert.deepEqual([again.broken, again.vault.roomState(P.room)], [[], 'ready']);
  // (라) 새 Mac(이 Mac 에 기억이 전혀 없음): 서버의 기억을 믿고 시작할 수밖에 없음(멈추지 않음). 설계안 7절에 적은 한계
  const fresh = await mac().start('c@example.com', 'c-password-123');
  assert.deepEqual([fresh.broken, fresh.vault.roomState(P.room)], [[], 'ready']);
  fresh.vault.lock();
  // (마) 키체인을 쓸 수 없는 Mac: 이 Mac 에 기억을 둘 수 없어 새 Mac 과 같음
  const noKeychain = mac(tmp(), fakeSafe({ available: false }));
  const plain = await noKeychain.start('c@example.com', 'c-password-123');
  assert.deepEqual([plain.broken, readdirSync(noKeychain.dir)], [[], []]);
  plain.vault.lock();
  P.c = again;
});

test('높음 1: 내 비밀번호를 재설정한 뒤에는(서버가 내 예전 기억을 지움) 멈추지 않고, 이 Mac 에 둔 기억을 이어 씀', async () => {
  const { admin, b } = P;
  const pinned = Object.keys(b.vault.trust.users).sort();
  const fp = b.vault.trust.acc[`r:${P.room}`][1];
  M.b.oldSignKey = Buffer.from(b.vault.me.signKey); // 뒤의 시험에서 "새어 나간 예전 서명 열쇠"로 씀
  b.vault.lock();
  const temp = await account.tempPassword(N);
  await admin.api('POST', `/api/admin/users/${b.user.id}/reset-password`, temp.upload);
  const again = await M.b.start('b@gmail.com', 'b-new-password-456', 'reset', { tempPassword: temp.tempPassword });
  assert.deepEqual(again.broken, []);
  // 다른 사람의 열쇠와, 전에 받아들였던 방 열쇠의 지문을 잊지 않음: 다른 구성원이 건네줄 때 같은 열쇠인지 견줌
  assert.deepEqual(Object.keys(again.vault.trust.users).sort(), pinned);
  assert.equal(again.vault.trust.acc[`r:${P.room}`][1], fp);
  P.b = again;
});

test('중간 4: 예전 서명 열쇠는 그 열쇠가 바뀌기 전의 번호를 확인하는 데만 쓰고, 바뀐 뒤의 번호에는 받아 주지 않음', async () => {
  const { b, c } = P;
  const oldSign = db('SELECT sig, version, created_by FROM room_keys WHERE room_id = ? AND user_id = ? ORDER BY version', P.room, c.user.id);
  assert.deepEqual(oldSign.map((r) => [r.version, r.created_by]), [[1, b.user.id]]); // 다온의 1번 줄은 나래가 예전 서명 열쇠로 서명해 건넨 것
  // 예전 기기가 서명한 교체 증명을 사용할 때만 다온이 나래의 새 공개 정보를 신뢰합니다.
  await syncAll(c, b);
  for (const ask of c.asks.filter(a => a.userId === b.user.id)) assert.equal(c.vault.answer(ask.id, 'grant'), false);
  const transition = { serverId: (await c.api('GET', '/api/health')).serverId, userId: b.user.id,
    publicKey: b.vault.me.publicKey, signPublicKey: b.vault.me.signPublicKey, expiresAt: new Date(Date.now() + 60_000).toISOString() };
  transition.signature = e2ee.sign(M.b.oldSignKey, e2ee.replacementProofText(transition));
  run('UPDATE users SET key_replacement_proof=? WHERE id=?', JSON.stringify(transition), b.user.id);
  await syncAll(c, b);
  assert.equal(b.vault.roomState(P.room), 'ready');
  const cur = db('SELECT key_version AS v FROM rooms WHERE id = ?', P.room)[0].v;
  assert.equal(cur, 2);
  const kept = c.vault.trust.users[b.user.id];
  assert.equal(kept.old[0][2][`r:${P.room}`], 2); // 승인할 때의 방 열쇠 번호까지만 예전 서명 열쇠를 받아 줌
  // 새 Mac 에서 로그인해도 1번 줄(예전 서명 열쇠로 서명됨)은 계속 확인됨
  const fresh = await mac().start('c@example.com', 'c-password-123');
  assert.deepEqual([...fresh.vault.roomKeys.get(P.room).keys()].sort(), [1, 2]);
  fresh.vault.lock();
  // 나래의 예전 열쇠가 새어 나간 경우: 예전 개인 열쇠로 2번까지의 방 열쇠를 알고, 예전 서명 열쇠로 서명할 수 있는 사람이
  // 앞 번호와 올바르게 이어진 3번 열쇠를 만들어 다온용으로 끼워 넣음(나래는 지금도 구성원). 고치기 전에는 예전 서명 열쇠를 계속 믿어 받아들였음
  const oldSignKey = M.b.oldSignKey;
  const evil = Buffer.alloc(32, 5);
  const proof = e2ee.chainProof(c.vault.roomKeys.get(P.room).get(2), { kind: 'room', targetId: P.room, version: 3, prev: 2 }, evil);
  const wrapped = e2ee.sealKey(evil, c.vault.me.publicKey, e2ee.keyContext.room(P.room, 3));
  const sig = e2ee.sign(oldSignKey, e2ee.grantMessage.user({ kind: 'room', targetId: P.room, version: 3, userId: c.user.id, publicKey: c.vault.me.publicKey, by: b.user.id, prev: 2, proof, wrapped }));
  run('INSERT INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, 3, ?, NULL, ?, ?, ?, 2, ?, ?)', P.room, c.user.id, wrapped, b.user.id, sig, proof, new Date().toISOString());
  run('UPDATE rooms SET key_version = 3 WHERE id = ?', P.room);
  await c.vault.sync();
  assert.ok(![...c.vault.roomKeys.get(P.room).values()].some((k) => Buffer.from(k).equals(evil)));
  // 같은 줄을 나래의 지금 서명 열쇠로 서명했다면(진짜 나래가 만든 것) 받아들임: 막은 것은 예전 서명 열쇠뿐
  const sent = (await c.req('POST', `/api/rooms/${P.room}/messages`, { body: '예전 서명 열쇠로 끼워 넣은 뒤 다온이 쓴 글' })).messages[0];
  const row = db('SELECT body, key_version FROM messages WHERE id = ?', sent.id)[0];
  assert.throws(() => e2ee.decryptText(evil, row.body, { roomId: P.room, kind: 'msg.chat', keyVersion: row.key_version }));
  assert.ok(row.key_version > 3);
});

test('낮음 1: 받은 첨부는 그 글의 파일 열쇠로 풀리는 것만 이 Mac 의 사본으로 받아 둠', async () => {
  const dir = tmp();
  const store = new ChatStore({ dir, safeStorage: fakeSafe(), flushMs: 5 });
  await store.open('http://room.test', 1);
  const pair = e2ee.generateKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() });
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  const server = new Map();
  let serve = 'real';
  const content = new Content({
    vault, store, api: async () => ({ members: [] }),
    upload: async (path, bytes) => { server.set('f1', Buffer.from(bytes)); return { file: { id: 'f1' } }; },
    download: async () => ({ bytes: serve === 'real' ? server.get('f1') : Buffer.alloc(server.get('f1').length, 3) }),
  });
  await content.uploadFile(7, Buffer.from('첨부 내용'), { name: 'a.txt', mime: 'text/plain' });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { body: '첨부가 붙은 글', files: ['f1'] });
  const row = { id: 9, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: sent.body, bodyRev: 0, meta: { files: [{ id: 'f1', size: 40 }] } };
  // 서버가 엉뚱한 바이트를 줌: 글을 풀며 첨부를 미리 받아 두려 하지만, 풀리지 않는 바이트는 사본으로 두지 않음
  serve = 'junk';
  assert.equal(content.openMessage(row).body, '첨부가 붙은 글');
  await content.keeping;
  assert.equal(store.hasFile('f1'), false);
  // 진짜 바이트를 받으면 받아 둠
  serve = 'real';
  content.openMessage(row);
  await content.keeping;
  assert.equal(store.hasFile('f1'), true);
  store.close();
});

test('낮음 2: 대화 보관소의 기록 가운데 묶음이 깨져도 뒤의 묶음은 살리고, 깨진 파일은 옆에 남겨 둠', async () => {
  const dir = tmp();
  const open = async () => { const s = new ChatStore({ dir, safeStorage: fakeSafe(), flushMs: 5 }); await s.open('http://room.test', 1); return s; };
  let store = await open();
  const scope = ChatStore.scopeDir(dir, 'http://room.test', 1);
  const log = join(scope, 'chats.log');
  const sizes = [];
  for (const [id, text] of [[1, '첫 묶음의 글'], [2, '둘째 묶음의 글'], [3, '셋째 묶음의 글']]) {
    store.put(5, id, { by: 1, mid: `m${id}`, rev: 0, text });
    store.flush(); // 묶음 하나씩
    sizes.push(readFileSync(log).length);
  }
  store.close();
  // 둘째 묶음의 가운데를 망가뜨림(길이 값은 멀쩡함)
  const raw = readFileSync(log);
  raw[sizes[0] + 4 + 20] ^= 0xff;
  writeFileSync(log, raw);
  store = await open();
  // 고치기 전: 깨진 묶음에서 멈춰 셋째 글까지 잃고, 깨진 파일을 덮어썼음
  assert.deepEqual([store.get(5, 1)?.text, store.get(5, 2), store.get(5, 3)?.text], ['첫 묶음의 글', null, '셋째 묶음의 글']);
  const broken = readdirSync(scope).filter((n) => n.startsWith('chats.log.broken-'));
  assert.equal(broken.length, 1);
  assert.deepEqual(readFileSync(join(scope, broken[0])), raw); // 깨진 파일 그대로
  assert.equal(store.persistent, true);
  store.close();
  // 머리 글자가 다른 파일도 남겨 두고 새로 시작. 남기는 수는 세 개까지
  for (let i = 0; i < 4; i += 1) {
    writeFileSync(log, Buffer.from(`깨진 기록 ${i}`));
    await new Promise((r) => setTimeout(r, 5));
    store = await open();
    store.close();
  }
  assert.equal(readdirSync(scope).filter((n) => n.startsWith('chats.log.broken-')).length, 3);
});
