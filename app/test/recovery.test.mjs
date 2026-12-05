// 종단간 암호화 3단계: 비밀번호 재설정 뒤 복구(docs/e2ee-design.md 4절 "비밀번호를 잊었을 때", 9절).
// 실제 방 서버(메모리 DB)에 앱의 계층(account·keys·content·keyStore·찾기)을 붙여, 재설정한 사람의 앱과 다른 구성원의 앱이 하는 일을 그대로 봅니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../../server/src/server.js';
import * as e2ee from '../electron/e2ee.mjs';
import * as account from '../electron/account.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { KeyStore, restoreSaved } from '../electron/keyStore.mjs';
import { ROOM_PROTO } from '../electron/connection.mjs';
import { SearchIndex } from '../electron/searchIndex.mjs';
import { SearchFill } from '../electron/searchFill.mjs';

const N = { N: e2ee.KDF_MIN_N, minN: e2ee.KDF_MIN_N };
let srv, base;
const P = {};
const T = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  for (const p of Object.values(P)) { p.fill?.stop(); p.index?.close(); p.vault?.lock(); }
  await srv.close();
});

// Electron safeStorage 를 흉내 냅니다(키체인 열쇠 대신 고정 열쇠로 XOR).
function fakeSafeStorage() {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => true, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') };
}
// 앱 하나(Mac 한 대): 방 서버 연결 + 열쇠 보관소 + 내용 계층 + 이 Mac 의 개인 열쇠 보관소 + 찾기
function mac() {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-recovery-'));
  const c = { token: '', dir };
  c.api = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, ...(c.token ? { Authorization: `Bearer ${c.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw Object.assign(new Error(json.error?.message || '오류'), { status: res.status, code: json.error?.code });
    return json;
  };
  c.vault = new KeyVault({ api: c.api, delayMs: 0, jitterMs: 0 });
  c.vault.on('problem', () => {});
  // 사람의 확인이 필요한 물음(메인 프로세스가 확인 창으로 띄우는 것). 시험이 answer 로 답하기 전에는 아무것도 건네지 않습니다.
  c.asks = [];
  c.vault.on('ask', (ask) => c.asks.push(ask));
  c.keyStore = new KeyStore({ file: join(dir, 'session-key.bin'), safeStorage: fakeSafeStorage() });
  c.index = new SearchIndex({ dir: join(dir, 'search'), safeStorage: fakeSafeStorage() });
  c.content = new Content({ vault: c.vault, api: c.api, resyncGapMs: 0, onMessages: (list) => c.index.put(list) });
  c.fill = new SearchFill({ index: c.index, request: (method, path) => c.content.request(method, path), roomReady: (id) => c.vault.roomState(id) === 'ready', gapMs: 0 });
  c.req = (method, path, body) => c.content.request(method, path, body);
  // 로그인한 직후 메인 프로세스가 하는 일(startSession): 열쇠를 열고, 이 Mac 에 잠가 두고, 찾기 색인을 엶
  c.start = async (r) => {
    c.token = r.token;
    c.user = r.user;
    c.vault.open({ userId: r.user.id, serverId: (await c.api('GET', '/api/health')).serverId, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey });
    assert.equal(await c.keyStore.save({ serverUrl: base, userId: r.user.id, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey }), true);
    await c.vault.sync();
    await c.index.open(base, r.user.id);
    return c;
  };
  return c;
}
async function signup(key, name, domain = 'example.com') {
  const c = mac();
  const email = `${key}@${domain}`;
  const r = await account.signup(c.api, { email, name, title: '', password: `${key}-password-123` }, N);
  if (r.user.status === 'pending') {
    if (r.user.approvalBy === 'org') await P.a.api('PATCH', `/api/org/users/${r.user.id}`, { status: 'active' });
    else await P.a.req('POST', `/api/admin/users/${r.user.id}`, { status: 'active' });
  }
  P[key] = await c.start(await account.login(c.api, { email, password: `${key}-password-123` }, N));
  return P[key];
}
const db = (sql, ...args) => srv.db.prepare(sql).all(...args);
const SECRET = { shared: '재설정 전에 나눈 계약 금액 이야기', mine: '나래가 재설정 전에 올린 일정', solo: '혼자만 있던 방의 메모', pub: '공개 방에 적은 공지 초안', gone: '중지된 다솜과 나눈 이야기' };

test('준비: 두 방(하나는 옛 앱이 공개로 만든 방)에서 이야기하고, 나래는 혼자만 있는 방·곧 중지될 사람과의 방도 씀', async () => {
  const a = await signup('a', '가온');
  const b = await signup('b', '나래', 'gmail.com');
  const c = await signup('c', '다솜');
  await a.api('GET', '/api/users?q=b@gmail.com');
  await c.api('GET', '/api/users?q=b@gmail.com');
  T.home = db('SELECT id FROM spaces WHERE is_default = 1')[0].id;
  T.shared = (await a.req('POST', '/api/rooms', { title: '계약 방', visibility: 'private', role: '기획', ai: 'none', invite: [{ userId: b.user.id }] })).room.id;
  await b.vault.sync();
  await a.req('POST', `/api/rooms/${T.shared}/messages`, { body: SECRET.shared });
  await b.req('POST', `/api/rooms/${T.shared}/messages`, { body: SECRET.mine });
  T.solo = (await b.req('POST', '/api/rooms', { title: '나래의 메모', visibility: 'private', role: '개발', ai: 'none' })).room.id;
  await b.req('POST', `/api/rooms/${T.solo}/messages`, { body: SECRET.solo });
  // 옛 앱이 공개로 만든 방: 서버는 초대 전용으로 만들고, 나래는 초대받아 들어옴
  T.pub = (await a.req('POST', '/api/rooms', { title: '공지 방', visibility: 'public', role: '기획', ai: 'none', invite: [{ userId: b.user.id }] })).room.id;
  await b.vault.sync();
  await b.req('POST', `/api/rooms/${T.pub}/join`, { role: '개발', ai: 'none' });
  await a.req('POST', `/api/rooms/${T.pub}/messages`, { body: SECRET.pub });
  // 다솜과 둘이 쓰는 방. 다솜의 계정은 곧 중지됨(열쇠를 건네줄 수 없게 됨)
  T.gone = (await c.req('POST', '/api/rooms', { title: '다솜과의 방', visibility: 'private', role: '기획', ai: 'none', invite: [{ userId: b.user.id }] })).room.id;
  await b.vault.sync();
  await c.req('POST', `/api/rooms/${T.gone}/messages`, { body: SECRET.gone });
  await a.api('POST', `/api/admin/users/${c.user.id}`, { status: 'disabled' });
  c.vault.lock();
  assert.equal((await b.req('GET', `/api/rooms/${T.shared}`)).messages.filter((m) => m.kind === 'chat').length, 2);
  for (const id of [T.shared, T.solo, T.pub, T.gone]) assert.equal(b.vault.roomState(id), 'ready');
  // 나래의 앱은 이 Mac(예전 Mac)에 개인 열쇠를 키체인으로 잠가 두었음
  assert.equal(existsSync(b.keyStore.file), true);
});

test('재설정 전에 다른 Mac 에 남아 있던 키체인 보관 열쇠는 쓰이지 않고, 다시 로그인하게 됨', async () => {
  const { a, b } = P;
  // 재설정 전: 앱을 다시 열면 저장된 로그인과 열쇠로 그대로 이어 감
  const live = await restoreSaved({ keyStore: b.keyStore, serverUrl: base, api: b.api });
  assert.equal(live.status, 'ok');
  assert.equal(live.user.id, b.user.id);
  // 관리자가 나래의 비밀번호를 재설정(임시 비밀번호는 관리자의 앱이 만들고, 서버에는 그 로그인용 값만 감)
  const temp = await account.tempPassword(N);
  T.temp = temp.tempPassword;
  await a.api('POST', `/api/admin/users/${b.user.id}/reset-password`, temp.upload);
  // 예전 Mac 의 앱을 다시 엶: 로그인이 끝나 있어(401) 저장해 둔 열쇠를 쓰지 않고 지움 → 로그인 화면으로
  assert.deepEqual(await restoreSaved({ keyStore: b.keyStore, serverUrl: base, api: b.api }), { status: 'expired' });
  assert.equal(existsSync(b.keyStore.file), false);
  b.fill.stop();
  b.index.close({ wipe: true }); // 로그인이 끝나면 그 Mac 의 찾기 색인도 지움(main.mjs 의 forgetKeys)
  const oldKeys = { publicKey: b.vault.me.publicKey, privateKey: Buffer.from(b.vault.me.privateKey), signPublicKey: b.vault.me.signPublicKey, signKey: Buffer.from(b.vault.me.signKey) };
  b.vault.lock();

  // 새 비밀번호를 정함: 새 열쇠 쌍이 생기고, 예전 공개 열쇠로 잠겨 있던 내 몫의 공간·방 열쇠는 서버에서 지워짐
  const c = mac();
  const r = await account.finishReset(c.api, { email: 'b@gmail.com', tempPassword: T.temp, newPassword: 'b-new-password-456' }, N);
  assert.notEqual(r.publicKey, oldKeys.publicKey);
  assert.notEqual(r.signPublicKey, oldKeys.signPublicKey);
  assert.equal(db('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ?', b.user.id)[0].n, 0);
  assert.equal(db('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?', b.user.id)[0].n, 0);
  P.b = await c.start(r);

  // 또 다른 Mac 에 예전 열쇠가 남아 있고 그 Mac 의 로그인이 (어떻게든) 살아 있다고 해도: 서버의 지금 공개 열쇠와 달라 쓰지 않고 지움
  const stale = mac();
  stale.token = r.token;
  await stale.keyStore.save({ serverUrl: base, userId: b.user.id, ...oldKeys });
  assert.deepEqual(await restoreSaved({ keyStore: stale.keyStore, serverUrl: base, api: stale.api }), { status: 'locked' });
  assert.equal(existsSync(stale.keyStore.file), false);
  T.oldKeys = oldKeys;
  // 서버에 닿지 못한 것(오프라인)은 저장값을 그대로 두고 다시 시도
  const offline = mac();
  await offline.keyStore.save({ serverUrl: base, userId: b.user.id, publicKey: P.b.vault.me.publicKey, privateKey: Buffer.from(P.b.vault.me.privateKey), signPublicKey: P.b.vault.me.signPublicKey, signKey: Buffer.from(P.b.vault.me.signKey) });
  assert.deepEqual(await restoreSaved({ keyStore: offline.keyStore, serverUrl: base, api: async () => { throw Object.assign(new Error('연결 끊김'), { code: 'offline' }); } }), { status: 'offline' });
  assert.equal(existsSync(offline.keyStore.file), true);
});

test('재설정 뒤: 다른 구성원이 있는 방은 "열쇠를 기다리는 중"이고 누가 확인해 줘야 하는지 알 수 있으며, 그 방의 글은 찾기에도 나오지 않음', async () => {
  const { b } = P;
  for (const id of [T.shared, T.pub, T.gone]) assert.equal(b.vault.roomState(id), 'waiting');
  const snap = await b.req('GET', `/api/rooms/${T.shared}`);
  assert.equal(snap.keyState, 'waiting');
  const chats = snap.messages.filter((m) => m.kind === 'chat');
  assert.equal(chats.length, 2);
  for (const m of chats) assert.deepEqual([m.body, m.locked], ['', 'waiting']);
  // 누가 확인해 주면 받는지: 열쇠를 가진 다른 구성원(모든 방이 같음).
  // review: 그 사람이 화면에서 확인(승인)해야 받는다는 표시(열쇠 쌍이 바뀌었으므로 자동으로 오지 않음)
  assert.deepEqual(await b.vault.waitingFor(T.shared), { scope: 'room', making: false, names: ['가온'], review: true });
  assert.deepEqual(await b.vault.waitingFor(T.pub), { scope: 'room', making: false, names: ['가온'], review: true });
  // 서버에는 열쇠 요청이 남아 있음(열쇠를 가진 구성원이 확인하면 그 앱이 건네줌)
  const waiting = db('SELECT kind, target_id AS id FROM key_requests WHERE user_id = ?', b.user.id).map((x) => `${x.kind}:${x.id}`);
  for (const want of [`room:${T.shared}`, `room:${T.gone}`, `space:${T.home}`]) assert.ok(waiting.includes(want), `${want} 요청이 없음: ${waiting}`);
  // 지난 글 채우기는 열쇠가 없는 방을 건너뛰고, 그 방들의 글은 찾기에 나오지 않음
  await b.fill.start();
  for (const text of [SECRET.shared, SECRET.mine, SECRET.pub, SECRET.gone]) assert.deepEqual(b.index.search(text.slice(0, 8)), []);
  // 열쇠가 없는 방에는 쓸 수도 없음
  await assert.rejects(b.req('POST', `/api/rooms/${T.shared}/messages`, { body: '아직 못 씀' }), { code: 'key_waiting' });
});

test('복구: 사람의 확인만으로는 풀리지 않고 기존 기기의 서명을 검증하면 지난 글과 검색이 복구된다', async () => {
  const { a, b } = P;
  // 열쇠를 가진 구성원(가온)의 앱이 접속해 몇 번을 맞춰도 건네지 않음: 나래의 열쇠가 가온이 기억해 둔 것과 달라 가온의 화면에 확인이 뜸
  for (let i = 0; i < 2; i += 1) { await a.vault.sync(); await b.vault.sync(); }
  for (const id of [T.shared, T.pub]) assert.equal(b.vault.roomState(id), 'waiting');
  assert.equal(db('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ?', b.user.id)[0].n - db('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ? AND room_id = ?', b.user.id, T.solo)[0].n, 0);
  assert.deepEqual(a.vault.changedUsers(), [{ userId: b.user.id, name: '나래' }]);
  const asks = a.asks.filter((x) => x.userId === b.user.id);
  assert.deepEqual(asks.map((x) => [x.type, x.reason, x.kind, x.targetId, x.targetName, x.name, x.email]).sort(),
    [['grant', 'changed', 'room', T.shared, '계약 방', '나래', 'b@gmail.com'], ['grant', 'changed', 'room', T.pub, '공지 방', '나래', 'b@gmail.com'], ['grant', 'changed', 'space', T.home, '전체 워크스페이스', '나래', 'b@gmail.com']].sort());
  for (const text of [SECRET.shared, SECRET.mine, SECRET.pub]) assert.deepEqual(b.index.search(text.slice(0, 8)), []);
  for (const ask of asks) assert.equal(a.vault.answer(ask.id, 'grant'), false);
  const proof = {
    serverId: (await a.api('GET', '/api/health')).serverId, userId: b.user.id,
    publicKey: b.vault.me.publicKey, signPublicKey: b.vault.me.signPublicKey,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const canonical = e2ee.replacementProofText(proof);
  // 서버가 교체와 함께 기존 기기의 서명을 공개한 이후의 클라이언트 동작을 대조합니다.
  const publish = signature => srv.db.prepare('UPDATE users SET key_replacement_proof = ? WHERE id = ?')
    .run(JSON.stringify({ ...proof, signature }), b.user.id);
  publish(e2ee.sign(T.oldKeys.signKey, canonical));
  await a.vault.sync(); await b.vault.sync();
  assert.equal(b.vault.roomState(T.shared), 'ready');
  for (let i = 0; i < 2; i += 1) { await a.vault.sync(); await b.vault.sync(); }
  assert.equal(b.vault.roomState(T.shared), 'ready');
  assert.equal(b.vault.roomState(T.pub), 'ready');
  const snap = await b.req('GET', `/api/rooms/${T.shared}`);
  assert.equal(snap.keyState, 'ready');
  assert.deepEqual(snap.messages.filter((m) => m.kind === 'chat').map((m) => [m.body, m.locked]), [[SECRET.shared, undefined], [SECRET.mine, undefined]]);
  assert.equal((await b.req('GET', `/api/rooms/${T.pub}`)).messages.find((m) => m.kind === 'chat').body, SECRET.pub);
  // 건네받은 열쇠는 새 공개 열쇠로 잠겨 있어, 예전 개인 열쇠(다른 Mac 에 남아 있던 것)로는 풀리지 않음
  const granted = db('SELECT wrapped, version AS v FROM room_keys WHERE room_id = ? AND user_id = ?', T.shared, b.user.id);
  assert.ok(granted.length > 0);
  for (const k of granted) {
    assert.throws(() => e2ee.openKey(k.wrapped, T.oldKeys.privateKey, e2ee.keyContext.room(T.shared, k.v)));
    assert.equal(e2ee.openKey(k.wrapped, b.vault.me.privateKey, e2ee.keyContext.room(T.shared, k.v)).length, 32);
  }
  // 다시 쓸 수 있고, 상대도 읽음
  const sent = (await b.req('POST', `/api/rooms/${T.shared}/messages`, { body: '재설정 뒤에 쓴 글' })).messages[0];
  assert.equal((await a.req('GET', `/api/rooms/${T.shared}/messages/${sent.id}`)).message.body, '재설정 뒤에 쓴 글');
  // 열쇠가 온 뒤: 지난 글을 받아 찾기 색인에 넣음
  await b.fill.start('keys');
  assert.equal(b.index.search('계약 금액').length, 1);
  assert.equal(b.index.search('올린 일정').length, 1);
  assert.equal(b.index.search('공지 초안').length, 1);
});

test('되살릴 수 없는 것: 혼자만 있던 방의 지난 글은 열 수 없는 글로 남고, 열쇠를 가진 사람이 없는 방은 계속 기다림', async () => {
  const { a, b } = P;
  // (가) 혼자만 있던 비공개 방: 서버에 남은 열쇠가 없어, 나래의 앱이 새 열쇠를 만들어 방을 다시 씀. 번호는 되돌아가지 않아 새 열쇠는 2번.
  //      지난 글은 잃은 열쇠(1번)로 잠겨 있어 "열 수 없는 글"로 남고(기다려도 돌아오지 않음), 찾기에도 없음
  assert.equal(b.vault.roomState(T.solo), 'ready');
  assert.deepEqual(db('SELECT version FROM room_keys WHERE room_id = ?', T.solo).map((x) => x.version), [2]);
  assert.equal(db('SELECT key_version FROM rooms WHERE id = ?', T.solo)[0].key_version, 2);
  const solo = await b.req('GET', `/api/rooms/${T.solo}`);
  assert.deepEqual(solo.messages.filter((m) => m.kind === 'chat').map((m) => [m.body, m.locked]), [['', 'failed']]);
  const again = (await b.req('POST', `/api/rooms/${T.solo}/messages`, { body: '재설정 뒤 새로 쓰는 메모' })).messages[0];
  assert.equal(again.body, '재설정 뒤 새로 쓰는 메모');
  assert.deepEqual(b.index.search('혼자만 있던'), []);
  assert.ok(!db('SELECT body FROM messages WHERE room_id = ?', T.solo).some((m) => m.body.includes('메모')));

  // (나) 열쇠를 가진 상대의 계정이 중지된 방: 건네줄 사람이 없어 계속 기다림
  assert.equal(b.vault.roomState(T.gone), 'waiting');
  assert.deepEqual(await b.vault.waitingFor(T.gone), { scope: 'room', making: false, names: [], review: true });
  // 다른 구성원의 앱이 몇 번을 접속해도 그대로이고, 글은 풀리지 않으며 찾기에도 없음
  for (let i = 0; i < 2; i += 1) { await a.vault.sync(); await b.vault.sync(); }
  await b.fill.start('keys');
  for (const [id, text] of [[T.gone, SECRET.gone]]) {
    assert.equal(b.vault.roomState(id), 'waiting');
    const snap = await b.req('GET', `/api/rooms/${id}`);
    assert.equal(snap.keyState, 'waiting');
    assert.deepEqual(snap.messages.filter((m) => m.kind === 'chat').map((m) => [m.body, m.locked]), [['', 'waiting']]);
    assert.deepEqual(b.index.search(text.slice(0, 8)), []);
  }
});
