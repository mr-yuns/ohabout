// 종단간 암호화 1단계의 서버 쪽 시험: 잠긴 공간·방 열쇠를 보관하고 건네주는 API 의 규칙과 권한.
// 열쇠를 만들고 잠그고 푸는 일은 앱이 하므로, 여기서는 앱과 같은 암호 코드(support/e2ee.mjs)로 앱을 흉내 냅니다.
// 앱의 열쇠 계층(app/electron/keys.mjs)을 실제 서버에 붙인 시험은 app/test/keys.test.mjs 에 있습니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { appClient, e2ee, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { openDb } from '../src/db.js';

let srv, base;
const T = {};
const ID = {};
const S = {};
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const call = appClient(rawCall, { auto: false }); // 열쇠 API를 한 단계씩 직접 부릅니다.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ws = (token) => new Promise((resolve) => {
  // 앱처럼 주소에 토큰을 싣지 않고 붙은 뒤 첫 메시지로 인증합니다(주소에 토큰을 실은 연결은 서버가 받지 않음). hello 가 오면 연결된 것입니다.
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); s.events.push(m); if (m.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: Number(PROTO) })));
});
const keyEvents = (s) => s.events.filter((e) => String(e.type).startsWith('keys.'));
const mine = (who) => call.vault(T[who]); // 그 사람의 앱이 가진 내 열쇠
// 앱이 하는 일: 열쇠를 받는 사람의 공개 열쇠로 잠그고, 건네는 사람(by)의 서명 열쇠로 서명합니다.
// 서명에는 대상(공간·방)과 번호, 받는 사람과 그 공개 열쇠, 건네는 사람, 앞 번호와의 이음(prev·proof), 잠긴 값이 모두 들어갑니다.
function grantRow(kind, targetId, version, key, to, by, link = { prev: 0, proof: '' }) {
  const wrapped = e2ee.sealKey(key, to.publicKey, e2ee.keyContext[kind](targetId, version));
  const sig = e2ee.sign(mine(by).signKey, e2ee.grantMessage.user({ kind, targetId, version, userId: to.userId, publicKey: to.publicKey, by: ID[by], prev: link.prev, proof: link.proof, wrapped }));
  return { wrapped, sig, ...(link.prev ? link : {}) };
}
const sealFor = (kind, targetId, version, key, members, by, link) => members.map((m) => ({ userId: m.userId, ...grantRow(kind, targetId, version, key, m, by, link) }));
const person = (who) => ({ userId: ID[who], publicKey: mine(who).publicKey });
// 공간 열쇠로 잠근 방 열쇠(예전의 공개 방 구조): 서버가 더는 받지 않는 것을 확인할 때만 만듭니다.
function sharedRow(roomId, version, key, spaceId, spaceKeyVersion, spaceKey, by, link = { prev: 0, proof: '' }) {
  const wrapped = e2ee.wrapKey(key, spaceKey, e2ee.keyContext.roomBySpace(roomId, version, spaceId, spaceKeyVersion));
  const sig = e2ee.sign(mine(by).signKey, e2ee.grantMessage.shared({ roomId, version, spaceId, spaceKeyVersion, by: ID[by], prev: link.prev, proof: link.proof, wrapped }));
  return { spaceKeyVersion, wrapped, sig, ...(link.prev ? link : {}) };
}
// 앞 번호의 열쇠로 만든 증거(새 번호를 만든 사람이 앞 번호의 열쇠를 알고 있었다는 것)
const linkOf = (kind, targetId, version, prev, prevKey, key) => ({ prev, proof: e2ee.chainProof(prevKey, { kind, targetId, version, prev }, key) });
const myKeys = async (who) => call('GET', '/api/keys', null, T[who]);

before(async () => {
  srv = createRoomServer({ rateLimit: false, publicEmailDomains: ['example.com'] });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  // 관리자, 윤백엔드, 한퍼블, 외부인(뒤의 시험에서 승인)
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  for (const [email, name] of [['back@example.com', '윤백엔드'], ['pub@example.com', '한퍼블'], ['out@example.com', '외부인']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  ID.admin = srv.db.prepare('SELECT id FROM users WHERE email = ?').get('admin@example.com').id;
  ID.back = srv.db.prepare('SELECT id FROM users WHERE email = ?').get('back@example.com').id;
  ID.pub = srv.db.prepare('SELECT id FROM users WHERE email = ?').get('pub@example.com').id;
  ID.out = srv.db.prepare('SELECT id FROM users WHERE email = ?').get('out@example.com').id;
  S.home = (await call('GET', '/api/spaces', null, T.admin)).spaces[0].id;
});
after(() => srv.close());

test('공간 열쇠: 열쇠가 없을 때만 처음 만들 수 있고, 올리는 사람 것과 올리는 사람의 서명이 꼭 있어야 함', async () => {
  const first = await myKeys('admin');
  // members: 그 공간의 구성원 번호(승인 전·중지된 계정 포함). 앱이 "이 열쇠를 건넨 사람이 구성원인지" 볼 때 씁니다.
  assert.deepEqual(first.spaces, [{ spaceId: S.home, isDefault: true, version: 0, stale: false, members: [ID.admin, ID.back, ID.pub, ID.out], keys: [] }]);
  assert.equal(first.publicKey, mine('admin').publicKey);
  assert.equal(first.signPublicKey, mine('admin').signPublicKey);
  assert.deepEqual([first.waiting, first.trust], [[], null]);
  const info = await call('GET', `/api/spaces/${S.home}/keys/members`, null, T.admin);
  assert.deepEqual(info.members, [{ userId: ID.admin, name: '관리자', publicKey: mine('admin').publicKey, signPublicKey: mine('admin').signPublicKey, signupGrant: true, has: [] }]); // 승인 전의 사람은 받는 사람이 아님. signupGrant: 가입이 확인됐고 아직 받지 못함
  S.homeKey = e2ee.newKey();
  const good = sealFor('space', S.home, 1, S.homeKey, info.members, 'admin');
  const put = (body) => call('POST', `/api/spaces/${S.home}/keys`, body, T.admin);
  assert.equal((await put({ version: 2, keys: good })).error.code, 'key_conflict'); // 번호는 지금 번호 + 1
  assert.equal((await put({ version: 1, keys: [] })).error.code, 'bad_keys'); // 올리는 사람 것이 없음
  assert.equal((await put({ version: 1, keys: [{ userId: ID.admin, wrapped: 'not-wrapped', sig: good[0].sig }] })).error.code, 'bad_keys');
  assert.equal((await put({ version: 1, keys: [...good, ...good] })).error.code, 'bad_keys'); // 같은 사람이 두 번
  assert.equal((await put({ version: 1, keys: [...good, { ...good[0], userId: 9999 }] })).error.code, 'bad_key_target'); // 구성원이 아닌 사람
  // 서명이 없거나, 다른 번호·다른 사람용으로 만든 서명을 옮겨 붙인 것은 받지 않음
  assert.equal((await put({ version: 1, keys: [{ userId: ID.admin, wrapped: good[0].wrapped }] })).error.code, 'bad_keys');
  assert.equal((await put({ version: 1, keys: sealFor('space', S.home, 2, S.homeKey, info.members, 'admin') })).error.code, 'bad_keys');
  assert.equal((await put({ version: 1, keys: [{ userId: ID.admin, ...grantRow('space', S.home, 1, S.homeKey, { userId: ID.back, publicKey: mine('admin').publicKey }, 'admin') }] })).error.code, 'bad_keys');
  assert.equal((await put({ version: 1, keys: [{ ...good[0], wrapped: e2ee.sealKey(e2ee.newKey(), mine('admin').publicKey, e2ee.keyContext.space(S.home, 1)) }] })).error.code, 'bad_keys'); // 서명한 뒤 잠긴 값을 바꿈
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM space_keys').get().n, 0); // 거절된 것은 하나도 남지 않음
  assert.deepEqual(await put({ version: 1, keys: good }), { status: 200, version: 1 });
  assert.equal((await put({ version: 2, keys: sealFor('space', S.home, 2, S.homeKey, info.members, 'admin') })).error.code, 'key_current'); // 바꿀 일이 없으면 새 번호를 받지 않음
  assert.equal((await put({ version: 1, keys: good })).error.code, 'key_conflict');
  const now = (await myKeys('admin')).spaces[0];
  assert.equal(now.version, 1);
  // 잠긴 값과 함께 건넨 사람·서명·앞 번호와의 이음이 옴(앱이 확인)
  assert.deepEqual(now.keys, [{ version: 1, wrapped: good[0].wrapped, by: ID.admin, sig: good[0].sig, prev: 0, proof: '', held: false }]);
  // 확인값(held): 가진 사람이 지금 번호의 자기 줄에만 붙이고, 구성원에게는 증거를 읽을 때만 보임
  const held = e2ee.holdProof(S.homeKey, { kind: 'space', targetId: S.home, version: 1, userId: ID.admin, publicKey: mine('admin').publicKey, signPublicKey: mine('admin').signPublicKey });
  const hold = (body, who = 'admin') => call('POST', '/api/keys/held', { kind: 'space', targetId: S.home, version: 1, held, ...body }, T[who]);
  assert.equal((await hold({ held: 'x' })).error.code, 'bad_keys');
  assert.equal((await hold({ held: [held] })).error.code, 'bad_keys');
  assert.equal((await hold({ version: 2 })).error.code, 'bad_keys');
  assert.equal((await hold({ kind: 'room', targetId: 9999 })).status, 404);
  assert.equal((await hold({})).status, 200);
  assert.equal((await myKeys('admin')).spaces[0].keys[0].held, true);
  const seen = async (query) => (await call('GET', `/api/spaces/${S.home}/keys/members${query}`, null, T.admin)).members.map((m) => m.held);
  assert.deepEqual([await seen('?evidence=1'), await seen('')], [[held], [undefined]]);
  // 묶음: 볼 수 없는 곳과 지금 번호가 아닌 것은 건너뛰고 나머지를 적음. 100개까지
  srv.db.prepare('UPDATE space_keys SET held = NULL').run();
  const row = { kind: 'space', targetId: S.home, version: 1, held }, put100 = (list) => call('POST', '/api/keys/held', { list }, T.admin);
  assert.equal((await put100([{ ...row, targetId: 9999 }, { ...row, version: 2 }, { kind: 'room', targetId: 9999, version: 1, held }])).status, 200);
  assert.equal((await myKeys('admin')).spaces[0].keys[0].held, false);
  for (const list of [Array(101).fill(row), [{ ...row, held: 'x' }], [{ ...row, held: [held] }], [null], 'x']) assert.equal((await put100(list)).error.code, 'bad_keys');
  assert.equal((await put100([{ ...row, targetId: 9999 }, row])).status, 200);
  assert.deepEqual(await seen('?evidence=1'), [held]);
  assert.deepEqual(e2ee.openKey(now.keys[0].wrapped, mine('admin').privateKey, e2ee.keyContext.space(S.home, 1)), S.homeKey);
  // 서버에는 잠긴 것만 있음
  const dump = JSON.stringify(srv.db.prepare('SELECT * FROM space_keys').all());
  assert.ok(!dump.includes(S.homeKey.toString('base64url')) && !dump.includes(S.homeKey.toString('hex')));
});

test('가입 승인·열쇠 요청·건네주기: 구성원끼리만, 자기가 받은 번호만, 서명이 맞아야 하고, 받은 것은 덮어쓰지 않음', async () => {
  const context = e2ee.keyContext.space(S.home, 1);
  const bundle = async (id) => (await call('GET', `/api/keys/users?ids=${id}`, null, T.admin)).users[0];
  // 승인하면서 전체 공간 열쇠를 함께 올림(윤백엔드). 받는 사람의 공개 열쇠 두 개(대화용·서명용)는 서버가 알려 줌
  const back = await bundle(ID.back);
  assert.deepEqual(Object.keys(back).sort(), ['id', 'name', 'publicKey', 'signPublicKey']);
  const toBack = { userId: ID.back, publicKey: back.publicKey };
  assert.equal((await call('POST', `/api/admin/users/${ID.back}`, { status: 'active', spaceKeys: [{ version: 2, ...grantRow('space', S.home, 2, S.homeKey, toBack, 'admin') }] }, T.admin)).error.code, 'bad_keys'); // 없는 번호
  assert.equal((await call('POST', `/api/admin/users/${ID.back}`, { status: 'active', orgAdmin: false, spaceKeys: [{ version: 1, ...grantRow('space', S.home, 1, S.homeKey, toBack, 'admin') }] }, T.admin)).status, 200);
  T.back = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).token;
  const got = (await myKeys('back')).spaces[0].keys[0];
  assert.deepEqual(e2ee.openKey(got.wrapped, mine('back').privateKey, context), S.homeKey);
  assert.equal(got.by, ID.admin);
  assert.ok(e2ee.verify(mine('admin').signPublicKey, e2ee.grantMessage.user({ kind: 'space', targetId: S.home, version: 1, userId: ID.back, publicKey: mine('back').publicKey, by: ID.admin, wrapped: got.wrapped }), got.sig));
  // 열쇠 없이 승인(한퍼블): 승인 전에는 요청할 수 없고, 승인 뒤에 요청하면 열쇠를 가진 구성원에게 알림이 감
  const sAdmin = await ws(T.admin);
  await call('POST', `/api/admin/users/${ID.pub}`, { status: 'active', orgAdmin: false }, T.admin);
  T.pub = (await call('POST', '/api/login', { email: 'pub@example.com', password: 'password-test-2' })).token;
  const sPub = await ws(T.pub);
  const pubSpace = (await myKeys('pub')).spaces[0];
  assert.deepEqual([pubSpace.version, pubSpace.stale, pubSpace.keys], [1, false, []]);
  // 가입 당시 열쇠가 확인된 기본 공간의 첫 요청은 기존 구성원의 추가 확인을 기다리지 않습니다.
  assert.deepEqual(await call('POST', '/api/keys/requests', { kind: 'space', targetId: S.home }, T.pub), { status: 200, pending: true, missing: [1], review: false });
  assert.deepEqual((await myKeys('pub')).waiting, [{ kind: 'space', targetId: S.home, review: false }]);
  assert.equal((await call('POST', '/api/keys/requests', { kind: 'space', targetId: 9999 }, T.pub)).error.code, 'no_key_target');
  assert.equal((await call('POST', '/api/keys/requests', { kind: 'room', targetId: 1 }, T.pub)).error.code, 'no_key_target');
  await wait(40);
  assert.deepEqual(keyEvents(sAdmin), [{ type: 'keys.request', kind: 'space', targetId: S.home, userId: ID.pub }]);
  // 열쇠를 가진 사람에게만 요청이 보임(요청한 사람의 공개 열쇠 묶음, 못 받은 번호, 화면에 보일 이름, 그 사람이 이미 받은 열쇠 줄)
  assert.ok(Array.isArray((await myKeys('back')).requests));
  assert.deepEqual((await myKeys('pub')).requests, []);
  // 건네주기: 구성원이 아닌 사람(승인 전의 외부인)에게, 또는 구성원이 아닌 사람이 줄 수는 없음
  const forPub = (by, version = 1, key = S.homeKey) => ({ version, ...grantRow('space', S.home, version, key, person('pub'), by) });
  const grant = (token, body) => call('POST', '/api/keys/grants', { kind: 'space', targetId: S.home, ...body }, token);
  assert.equal((await grant(T.back, { userId: ID.out, keys: [forPub('back')] })).error.code, 'bad_key_target');
  assert.equal((await grant(T.back, { userId: ID.back, keys: [forPub('back')] })).error.code, 'bad_key_target'); // 나 자신에게
  assert.equal((await grant(T.back, { userId: ID.pub, keys: [forPub('back', 3)] })).error.code, 'bad_keys');
  assert.equal((await grant(T.back, { userId: ID.pub, keys: [] })).error.code, 'bad_keys');
  // 서명이 없거나, 다른 사람이 서명한 것을 내 이름으로 올릴 수 없음
  assert.equal((await grant(T.back, { userId: ID.pub, keys: [{ version: 1, wrapped: forPub('back').wrapped }] })).error.code, 'bad_keys');
  assert.equal((await grant(T.back, { userId: ID.pub, keys: [forPub('admin')] })).error.code, 'bad_keys');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?').get(ID.pub).n, 0);
  assert.deepEqual(await grant(T.back, { userId: ID.pub, keys: [forPub('back')] }), { status: 200, added: 1, missing: [] });
  await wait(40);
  assert.deepEqual(keyEvents(sPub), [{ type: 'keys.changed', kind: 'space', targetId: S.home }]);
  const pubKey = (await myKeys('pub')).spaces[0].keys[0];
  assert.deepEqual(e2ee.openKey(pubKey.wrapped, mine('pub').privateKey, context), S.homeKey);
  assert.equal(pubKey.by, ID.back); // 누가 건넸는지가 함께 옴
  assert.deepEqual((await myKeys('admin')).requests, []); // 다 받았으면 요청이 지워짐
  assert.deepEqual((await myKeys('pub')).waiting, []);
  // 이미 받은 번호를 다시(다른 값으로) 올려도 덮어쓰지 않음
  assert.equal((await grant(T.admin, { userId: ID.pub, keys: [forPub('admin', 1, e2ee.newKey())] })).added, 0);
  assert.deepEqual(e2ee.openKey((await myKeys('pub')).spaces[0].keys[0].wrapped, mine('pub').privateKey, context), S.homeKey);
  // 받았지만 쓸 수 없는 번호(broken)는 지우고 다시 요청할 수 있음. 한 번 받은 적이 있어도 지금 가진 줄이 없으면 확인 표시가 붙음
  assert.deepEqual(await call('POST', '/api/keys/requests', { kind: 'space', targetId: S.home, broken: [1] }, T.pub), { status: 200, pending: true, missing: [1], review: true });
  assert.equal((await grant(T.admin, { userId: ID.pub, keys: [forPub('admin')] })).added, 1);
  // 남의 공개 열쇠는 공간을 함께 쓰는 사람의 것만(서버 관리자는 승인할 사람의 것도)
  assert.deepEqual((await call('GET', `/api/keys/users?ids=${ID.out},${ID.admin},abc`, null, T.back)).users.map((u) => u.id), [ID.admin]);
  assert.deepEqual((await call('GET', `/api/keys/users?ids=${ID.out}`, null, T.admin)).users.map((u) => u.id), [ID.out]);
  sAdmin.close(); sPub.close();
});

test('열쇠 요청의 "확인을 기다리는 중" 표시: 열쇠를 가진 구성원의 앱이 남기고, 요청한 사람의 앱이 읽음', async () => {
  // 외부인을 열쇠 없이 승인하고, 외부인의 앱이 전체 공간 열쇠를 요청함
  await call('POST', `/api/admin/users/${ID.out}`, { status: 'active', orgAdmin: false }, T.admin);
  T.out = (await call('POST', '/api/login', { email: 'out@example.com', password: 'password-test-2' })).token;
  await call('POST', '/api/keys/requests', { kind: 'space', targetId: S.home }, T.out);
  srv.db.prepare("UPDATE key_requests SET review = 0 WHERE user_id = ?").run(ID.out);
  const sOut = await ws(T.out);
  assert.equal((await call('POST', '/api/keys/requests/review', { kind: 'space', targetId: 9999, userId: ID.out }, T.back)).error.code, 'no_key_target');
  assert.equal((await call('POST', '/api/keys/requests/review', { kind: 'space', targetId: S.home, userId: ID.out }, T.back)).status, 200);
  await wait(40);
  assert.deepEqual(keyEvents(sOut), [{ type: 'keys.changed', kind: 'space', targetId: S.home }]);
  assert.deepEqual((await myKeys('out')).waiting, [{ kind: 'space', targetId: S.home, review: true }]);
  // 이미 남긴 표시를 다시 남기거나(다른 구성원의 앱), 그대로인 요청을 다시 보내면 아무에게도 알리지 않음(S2P-09: 함께 기다리는 앱들이 서로를 깨움)
  const sBack = await ws(T.back);
  await call('POST', '/api/keys/requests/review', { kind: 'space', targetId: S.home, userId: ID.out }, T.back);
  for (let i = 0; i < 3; i += 1) await call('POST', '/api/keys/requests', { kind: 'space', targetId: S.home }, T.out);
  await wait(40);
  assert.deepEqual([keyEvents(sOut).length, keyEvents(sBack)], [1, []]);
  sBack.close();
  // 표시는 안내일 뿐: 열쇠는 여전히 건네는 사람의 앱이 서명해 올려야만 생김
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?').get(ID.out).n, 0);
  assert.equal((await call('POST', '/api/keys/grants', { kind: 'space', targetId: S.home, userId: ID.out, keys: [{ version: 1, ...grantRow('space', S.home, 1, S.homeKey, person('out'), 'back') }] }, T.back)).added, 1);
  for (const [viewer, target] of [['back', 'admin'], ['back', 'pub'], ['admin', 'pub'], ['admin', 'out']]) {
    assert.ok((await call('GET', `/api/users?q=${target}%40example.com`, null, T[viewer])).users.some((person) => person.id === ID[target]));
  }
  sOut.close();
});

test('방 열쇠: 모든 방이 구성원마다 잠근 것만 받고(공간 열쇠로 잠근 것은 받지 않음), 구성원이 아니면 올리지도 받지도 못함', async () => {
  const snap = await call('POST', '/api/rooms', { title: '비공개', visibility: 'private', invite: [{ userId: ID.admin }] }, T.back);
  assert.equal(snap.status, 200, snap.error?.message);
  const roomId = snap.room.id;
  S.room = roomId;
  const info = await call('GET', `/api/rooms/${roomId}/keys/members`, null, T.admin);
  assert.deepEqual({ ...info, members: info.members.map((m) => m.userId) }, { status: 200, roomId, spaceId: S.home, visibility: 'private', version: 0, stale: false, spaceKeyVersion: 1, spaceStale: false, heldByOthers: false, members: [ID.admin, ID.back] });
  S.roomKey = e2ee.newKey();
  const context = e2ee.keyContext.room(roomId, 1);
  const good = sealFor('room', roomId, 1, S.roomKey, info.members, 'admin');
  const put = (token, body) => call('POST', `/api/rooms/${roomId}/keys`, body, token);
  assert.equal((await put(T.pub, { version: 1, keys: good })).status, 404); // 참여자가 아님
  assert.equal((await call('GET', `/api/rooms/${roomId}/keys/members`, null, T.pub)).status, 404);
  assert.equal((await put(T.admin, { version: 1, keys: [...good, { ...good[0], userId: ID.pub }] })).error.code, 'bad_key_target'); // 참여자가 아닌 사람용
  assert.equal((await put(T.admin, { version: 1, keys: good.filter((k) => k.userId !== ID.admin) })).error.code, 'bad_keys'); // 올리는 사람 것이 없음
  assert.equal((await put(T.admin, { version: 1, shared: sharedRow(roomId, 1, S.roomKey, S.home, 1, S.homeKey, 'admin') })).error.code, 'bad_keys'); // 비공개 방을 공간 열쇠로
  assert.equal((await put(T.admin, { version: 1, keys: sealFor('room', roomId, 1, S.roomKey, info.members, 'back') })).error.code, 'bad_keys'); // 남이 서명한 것을 내가 올림
  assert.equal((await put(T.admin, { version: 1, keys: sealFor('space', roomId, 1, S.roomKey, info.members, 'admin') })).error.code, 'bad_keys'); // 공간 열쇠용 서명을 방 열쇠 자리에
  assert.deepEqual(await put(T.admin, { version: 1, keys: good, held: ['h'.repeat(43)] }), { status: 200, version: 1 }); // 모양이 틀린 확인값은 적지 않고 넘어감
  const backRoom = (await myKeys('back')).rooms.find((r) => r.roomId === roomId);
  assert.deepEqual({ ...backRoom, keys: backRoom.keys.length }, { roomId, spaceId: S.home, visibility: 'private', joined: true, version: 1, stale: false, members: [ID.admin, ID.back], keys: 1, shared: [] });
  assert.deepEqual(e2ee.openKey(backRoom.keys[0].wrapped, mine('back').privateKey, context), S.roomKey);
  assert.equal((await myKeys('pub')).rooms.some((r) => r.roomId === roomId), false); // 볼 수 없는 방은 목록에도 없음
  // 초대하면서 방 열쇠를 함께 올림
  const forPub = (version) => ({ version, ...grantRow('room', roomId, version, S.roomKey, person('pub'), 'admin') });
  assert.equal((await call('POST', `/api/rooms/${roomId}/members`, { userId: ID.pub, keys: [forPub(5)] }, T.admin)).error.code, 'bad_keys');
  assert.equal((await call('POST', `/api/rooms/${roomId}/members`, { userId: ID.pub, keys: [forPub(1)] }, T.admin)).status, 200);
  assert.deepEqual(e2ee.openKey((await myKeys('pub')).rooms.find((r) => r.roomId === roomId).keys[0].wrapped, mine('pub').privateKey, context), S.roomKey);
  // 확인값 묶음: 구성원이면 받은 사람도 자기 줄에 적고, 방에서 빠진 사람은 자기 줄이 남아 있어도 적지 못함
  const heldOf = () => srv.db.prepare('SELECT held FROM room_keys WHERE room_id = ? AND user_id = ?').get(roomId, ID.pub).held, value = 'h'.repeat(43);
  const mark = () => call('POST', '/api/keys/held', { list: [{ kind: 'room', targetId: roomId, version: 1, held: value }] }, T.pub);
  const mem = srv.db.prepare('SELECT * FROM members WHERE room_id = ? AND user_id = ?').get(roomId, ID.pub), cols = Object.keys(mem);
  srv.db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(roomId, ID.pub);
  assert.deepEqual([(await mark()).status, heldOf()], [200, null]);
  srv.db.prepare(`INSERT INTO members (${cols}) VALUES (${cols.map(() => '?')})`).run(...Object.values(mem));
  assert.deepEqual([(await mark()).status, heldOf()], [200, value]);
  // who=번호: 그 사람과, 그 사람에게 열쇠를 건넨 사람을 거슬러 올라간 구성원만 줌(한 사람의 증거만 볼 때). 구성원이 아닌 번호면 비고, 이상한 값이면 모두
  const kin = async (who, path = `rooms/${roomId}`) => (await call('GET', `/api/${path}/keys/members?evidence=1&who=${who}`, null, T.back)).members.map((m) => m.userId);
  assert.deepEqual(await kin(ID.pub), [ID.pub, ID.admin]);
  assert.deepEqual([await kin(ID.admin), await kin(ID.out), (await kin('x')).length], [[ID.admin], [], 3]);
  assert.deepEqual(await kin(ID.out, `spaces/${S.home}`), [ID.out, ID.back, ID.admin]);
  // 공개 채널도 열쇠는 구성원마다 잠금: 공간 열쇠로 잠근 줄(shared)만 올리거나 예전 공개 방의 history 를 실으면 서명이 맞아도 받지 않음(함께 올리는 것은 publicChannels.test.js)
  const made = (await call('POST', '/api/rooms', { title: '공개', visibility: 'public' }, T.back)).room;
  assert.equal(made.visibility, 'public');
  assert.equal((await call('GET', `/api/rooms/${made.id}/keys/members`, null, T.back)).visibility, 'private'); // 열쇠 구조는 늘 구성원마다
  const open = made.id;
  const openKey = e2ee.newKey();
  const putOpen = (token, body) => call('POST', `/api/rooms/${open}/keys`, body, token);
  const shared = sharedRow(open, 1, openKey, S.home, 1, S.homeKey, 'back');
  assert.equal((await putOpen(T.back, { version: 1, shared })).error.code, 'bad_keys');
  assert.equal((await putOpen(T.back, { version: 1, keys: sealFor('room', open, 1, openKey, [person('back')], 'back'), history: [{ version: 1, ...shared }] })).error.code, 'bad_keys');
  // 방에 들어오지 않은 공간 구성원은 올리지도, 받을 사람 목록을 보지도, 목록에서 그 방을 보지도 못함
  assert.equal((await putOpen(T.pub, { version: 1, keys: sealFor('room', open, 1, openKey, [person('pub')], 'pub') })).status, 404);
  assert.equal((await call('GET', `/api/rooms/${open}/keys/members`, null, T.pub)).status, 404);
  assert.deepEqual(await putOpen(T.back, { version: 1, keys: sealFor('room', open, 1, openKey, [person('back')], 'back') }), { status: 200, version: 1 });
  for (const who of ['admin', 'pub']) assert.equal((await myKeys(who)).rooms.some((r) => r.roomId === open), false);
  const seen = (await myKeys('back')).rooms.find((r) => r.roomId === open);
  assert.deepEqual([seen.visibility, seen.members, seen.shared, seen.keys.length], ['private', [ID.back], [], 1]);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = 0').get(open).n, 0);
  S.open = open;
  S.openKey = openKey;
});

test('참여자가 빠지면 새 열쇠가 필요하다고 표시하고 알림, 빠진 사람은 열쇠를 받지도 올리지도 못함', async () => {
  const sBack = await ws(T.back);
  await call('POST', `/api/rooms/${S.room}/leave`, {}, T.pub);
  await wait(40);
  assert.deepEqual(keyEvents(sBack), [{ type: 'keys.changed', kind: 'room', targetId: S.room }]);
  assert.equal((await myKeys('back')).rooms.find((r) => r.roomId === S.room).stale, true);
  assert.equal((await myKeys('pub')).rooms.some((r) => r.roomId === S.room), false);
  // 나간 사람 몫으로 서버에 있던 잠긴 열쇠 줄은 지워지고, 나간 사람은 그 방의 열쇠를 요청할 수도 없음
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(S.room, ID.pub).n, 0);
  assert.deepEqual([(await call('POST', '/api/keys/requests', { kind: 'room', targetId: S.room }, T.pub)).status, srv.db.prepare("SELECT COUNT(*) AS n FROM key_requests WHERE kind = 'room' AND target_id = ?").get(S.room).n], [404, 0]);
  const next = e2ee.newKey();
  S.roomKey2 = next;
  const link = linkOf('room', S.room, 2, 1, S.roomKey, next);
  const members = (await call('GET', `/api/rooms/${S.room}/keys/members`, null, T.back)).members;
  assert.deepEqual(members.map((m) => [m.userId, m.has]), [[ID.admin, [1]], [ID.back, [1]]]);
  assert.equal((await call('POST', `/api/rooms/${S.room}/keys`, { version: 2, keys: sealFor('room', S.room, 2, next, [person('pub')], 'pub', link) }, T.pub)).status, 404);
  assert.equal((await call('POST', `/api/rooms/${S.room}/keys`, { version: 2, keys: [...sealFor('room', S.room, 2, next, members, 'back', link), { userId: ID.pub, ...grantRow('room', S.room, 2, next, person('pub'), 'back', link) }] }, T.back)).error.code, 'bad_key_target');
  assert.equal((await call('POST', '/api/keys/grants', { kind: 'room', targetId: S.room, userId: ID.pub, keys: [{ version: 1, ...grantRow('room', S.room, 1, S.roomKey, person('pub'), 'back') }] }, T.back)).error.code, 'bad_key_target');
  // 앞 번호와의 이음(prev·proof)은 서명에 묶여 있어, 올린 뒤에 떼거나 바꿀 수 없음. 앞 번호는 새 번호보다 작아야 함
  const sealed = sealFor('room', S.room, 2, next, members, 'back', link);
  assert.equal((await call('POST', `/api/rooms/${S.room}/keys`, { version: 2, keys: sealed.map(({ prev, proof, ...k }) => k) }, T.back)).error.code, 'bad_keys');
  assert.equal((await call('POST', `/api/rooms/${S.room}/keys`, { version: 2, keys: sealFor('room', S.room, 2, next, members, 'back', { prev: 2, proof: link.proof }) }, T.back)).error.code, 'bad_keys');
  assert.deepEqual(await call('POST', `/api/rooms/${S.room}/keys`, { version: 2, keys: sealed }, T.back), { status: 200, version: 2 });
  const adminRoom = (await myKeys('admin')).rooms.find((r) => r.roomId === S.room);
  assert.deepEqual([adminRoom.version, adminRoom.stale, adminRoom.keys.map((k) => [k.version, k.by, k.prev])], [2, false, [[1, ID.admin, 0], [2, ID.back, 1]]]);
  assert.equal(adminRoom.keys[1].proof, link.proof);
  // 옛 앱이 공개로 만든 방도 같음: 누가 나가면 그 사람 몫의 열쇠 줄을 지우고 다음 글부터 새 열쇠를 쓰게 함
  assert.equal((await call('POST', `/api/rooms/${S.open}/members`, { userId: ID.pub, keys: [{ version: 1, ...grantRow('room', S.open, 1, S.openKey, person('pub'), 'back') }] }, T.back)).status, 200);
  assert.equal((await myKeys('pub')).rooms.find((r) => r.roomId === S.open).keys.length, 1);
  await call('POST', `/api/rooms/${S.open}/leave`, {}, T.pub);
  assert.equal((await myKeys('back')).rooms.find((r) => r.roomId === S.open).stale, true);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(S.open, ID.pub).n, 0);
  assert.equal((await myKeys('pub')).rooms.some((r) => r.roomId === S.open), false);
  const stale = e2ee.encryptText(S.openKey, JSON.stringify({ text: '나간 사람이 아는 열쇠로 쓴 글' }), { roomId: S.open, kind: 'msg.chat', keyVersion: 1 });
  assert.equal((await call('POST', `/api/rooms/${S.open}/messages`, { body: stale, keyVersion: 1 }, T.back)).error.code, 'key_stale');
  sBack.close();
});

test('건네주기: 자기가 받지 않은 번호의 열쇠는 남에게 건넬 수 없음', async () => {
  // 한퍼블을 다시 초대(1번 열쇠만 받음). 2번은 받지 않았으므로 남에게 건넬 수 없음
  await call('POST', `/api/rooms/${S.room}/members`, { userId: ID.pub, keys: [{ version: 1, ...grantRow('room', S.room, 1, S.roomKey, person('pub'), 'admin') }] }, T.admin);
  await call('POST', `/api/rooms/${S.room}/members`, { userId: ID.out }, T.admin);
  const junk = { version: 2, ...grantRow('room', S.room, 2, e2ee.newKey(), person('out'), 'pub') };
  assert.equal((await call('POST', '/api/keys/grants', { kind: 'room', targetId: S.room, userId: ID.out, keys: [junk] }, T.pub)).error.code, 'bad_keys');
  assert.equal((await call('POST', '/api/keys/grants', { kind: 'room', targetId: S.room, userId: ID.out, keys: [{ version: 1, ...grantRow('room', S.room, 1, S.roomKey, person('out'), 'pub') }] }, T.pub)).added, 1);
  assert.deepEqual(srv.db.prepare('SELECT version FROM room_keys WHERE room_id = ? AND user_id = ?').all(S.room, ID.out).map((r) => r.version), [1]);
  // "받은 열쇠를 쓸 수 없어요"를 되풀이해 알리는 것은 횟수를 둠(남의 앱을 바쁘게 만들지 못하게)
  await call('POST', `/api/rooms/${S.room}/leave`, {}, T.out);
  await call('POST', `/api/rooms/${S.room}/leave`, {}, T.pub);
});

test('열쇠 번호는 내려가지 않음: 지금 번호의 줄이 모두 사라지면 번호를 되돌리지 않고 "바꿔야 함"으로 보고 새 번호를 만들게 함', async () => {
  // 방(S.room)의 지금 번호는 2 이고, 2번은 관리자와 윤백엔드만 가짐. 두 사람의 2번 줄이 사라져도(풀리지 않는다고 알림) 번호는 2 그대로
  for (const who of ['admin', 'back']) await call('POST', '/api/keys/requests', { kind: 'room', targetId: S.room, broken: [2] }, T[who]);
  assert.deepEqual(srv.db.prepare('SELECT DISTINCT version FROM room_keys WHERE room_id = ?').all(S.room).map((r) => r.version), [1]);
  const state = (await myKeys('admin')).rooms.find((r) => r.roomId === S.room);
  assert.deepEqual([state.version, state.stale], [2, true]); // 1 로 되돌아가지 않음
  assert.equal(srv.db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(S.room).key_version, 2);
  // 1번(방을 나간 한퍼블·외부인도 아는 열쇠)으로 잠근 글은 받지 않음
  const body = e2ee.encryptText(S.roomKey, JSON.stringify({ text: '되돌아간 번호로 쓴 글' }), { roomId: S.room, kind: 'msg.chat', keyVersion: 1 });
  assert.equal((await call('POST', `/api/rooms/${S.room}/messages`, { body, keyVersion: 1 }, T.admin)).error.code, 'key_stale');
  // 같은 번호(2)를 다시 쓸 수 없고, 새 열쇠는 늘 더 큰 번호(3)
  const members = [person('admin'), person('back')];
  const key3 = e2ee.newKey();
  const link = linkOf('room', S.room, 3, 1, S.roomKey, key3);
  assert.equal((await call('POST', `/api/rooms/${S.room}/keys`, { version: 2, keys: sealFor('room', S.room, 2, key3, members, 'admin') }, T.admin)).error.code, 'key_conflict');
  assert.deepEqual(await call('POST', `/api/rooms/${S.room}/keys`, { version: 3, keys: sealFor('room', S.room, 3, key3, members, 'admin', link) }, T.admin), { status: 200, version: 3 });
  const done = (await myKeys('back')).rooms.find((r) => r.roomId === S.room);
  assert.deepEqual([done.version, done.stale, done.keys.map((k) => k.version)], [3, false, [1, 3]]);
  S.roomKey3 = key3;
});

test('공간에서 빠지면 공간 열쇠를 바꾸게 하고, 그 사람이 있던 방마다 방 열쇠도 바꾸게 하며 빠진 사람 몫의 방 열쇠 줄을 지움(방 열쇠는 공간 열쇠와 따로)', async () => {
  for (const [role, name] of [['lead', '회사 관리자'], ['peer', '팀 구성원']]) {
    const account = { email: `${role}@company.test`, name, password: 'workspace-key-test' };
    const { user } = await call('POST', '/api/signup', account);
    const approved = role === 'lead'
      ? await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, T.admin)
      : await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, T.lead);
    assert.equal(approved.status, 200, approved.error?.message);
    const login = await call('POST', '/api/login', account);
    assert.equal(login.status, 200, login.error?.message);
    T[role] = login.token;
    ID[role] = user.id;
  }
  const created = await call('POST', '/api/spaces', { name: '기획팀' }, T.lead);
  assert.equal(created.status, 200, created.error?.message);
  const space = created.space;
  const key1 = e2ee.newKey();
  const all = [person('lead'), person('peer')];
  assert.equal((await call('POST', `/api/spaces/${space.id}/keys`, { version: 1, keys: sealFor('space', space.id, 1, key1, all, 'lead') }, T.lead)).error.code, 'bad_key_target'); // 아직 구성원이 아닌 사람
  assert.equal((await call('POST', `/api/spaces/${space.id}/keys`, { version: 1, keys: sealFor('space', space.id, 1, key1, all.slice(0, 1), 'lead') }, T.lead)).version, 1);
  // 공간에 넣으면서 공간 열쇠를 함께 올림
  assert.equal((await call('POST', `/api/spaces/${space.id}/members`, { userId: ID.peer, keys: [{ version: 1, ...grantRow('space', space.id, 1, key1, person('peer'), 'lead') }] }, T.lead)).status, 200);
  assert.deepEqual((await myKeys('peer')).spaces.find((s) => s.spaceId === space.id).keys.map((k) => k.version), [1]);
  assert.equal((await call('GET', `/api/spaces/${space.id}/keys/members`, null, T.pub)).status, 404); // 구성원이 아니면 공간이 있는지도 모름
  // evidence=1: 각자가 받은 열쇠 줄(누가 건넸는지와 그 서명)도 줌. 앱이 "내가 아는 구성원에게서 열쇠를 받은 사람"인지 확인하는 데 씀
  const withRows = (await call('GET', `/api/spaces/${space.id}/keys/members?evidence=1`, null, T.lead)).members;
  assert.deepEqual(withRows.map((m) => [m.userId, m.rows.map((r) => [r.version, r.by])]), [[ID.lead, [[1, ID.lead]]], [ID.peer, [[1, ID.lead]]]]);
  const room = (await call('POST', '/api/rooms', { title: '팀 방', visibility: 'public', spaceId: space.id, invite: [{ userId: ID.peer }] }, T.lead)).room.id;
  const roomKey1 = e2ee.newKey();
  assert.equal((await call('POST', `/api/rooms/${room}/keys`, { version: 1, shared: sharedRow(room, 1, roomKey1, space.id, 1, key1, 'lead') }, T.lead)).error.code, 'bad_keys'); // 공간 열쇠로 잠근 방 열쇠는 받지 않음
  assert.equal((await call('POST', `/api/rooms/${room}/keys`, { version: 1, keys: sealFor('room', room, 1, roomKey1, all, 'lead') }, T.lead)).version, 1);
  assert.equal((await call('DELETE', `/api/spaces/${space.id}/members/${ID.peer}`, null, T.lead)).status, 200);
  const state = await myKeys('lead');
  assert.equal(state.spaces.find((s) => s.spaceId === space.id).stale, true);
  assert.equal(state.rooms.find((r) => r.roomId === room).stale, true);
  // 빠진 사람: 공간도 방도 열쇠 목록에 없고, 방 열쇠 줄은 지워졌으며, 열쇠를 요청하거나 받을 사람 목록을 볼 수 없음
  const gone = await myKeys('peer');
  assert.deepEqual([gone.spaces.some((s) => s.spaceId === space.id), gone.rooms.some((r) => r.roomId === room)], [false, false]);
  assert.deepEqual(srv.db.prepare('SELECT user_id FROM room_keys WHERE room_id = ? ORDER BY user_id').all(room).map((r) => r.user_id), [ID.lead]);
  assert.equal((await call('POST', '/api/keys/requests', { kind: 'room', targetId: room }, T.peer)).status, 404);
  assert.equal((await call('GET', `/api/rooms/${room}/keys/members`, null, T.peer)).status, 404);
  // 방 열쇠는 공간 열쇠와 따로 바꿈(공간 열쇠를 먼저 바꾸지 않아도 됨). 빠진 사람용으로는 잠글 수 없음
  const roomKey2 = e2ee.newKey();
  const roomLink = linkOf('room', room, 2, 1, roomKey1, roomKey2);
  assert.equal((await call('POST', `/api/rooms/${room}/keys`, { version: 2, keys: sealFor('room', room, 2, roomKey2, all, 'lead', roomLink) }, T.lead)).error.code, 'bad_key_target');
  assert.equal((await call('POST', `/api/rooms/${room}/keys`, { version: 2, keys: sealFor('room', room, 2, roomKey2, all.slice(0, 1), 'lead', roomLink) }, T.lead)).version, 2);
  const key2 = e2ee.newKey();
  const spaceLink = linkOf('space', space.id, 2, 1, key1, key2);
  assert.equal((await call('POST', `/api/spaces/${space.id}/keys`, { version: 2, keys: sealFor('space', space.id, 2, key2, all, 'lead', spaceLink) }, T.lead)).error.code, 'bad_key_target'); // 빠진 사람용
  assert.equal((await call('POST', `/api/spaces/${space.id}/keys`, { version: 2, keys: sealFor('space', space.id, 2, key2, all.slice(0, 1), 'lead', spaceLink) }, T.lead)).version, 2);
  const done = await myKeys('lead');
  assert.deepEqual([done.spaces.find((s) => s.spaceId === space.id).stale, done.rooms.find((r) => r.roomId === room).stale], [false, false]);
  assert.deepEqual(done.rooms.find((r) => r.roomId === room).keys.map((k) => [k.version, k.by, k.prev]), [[1, ID.lead, 0], [2, ID.lead, 1]]);
  assert.deepEqual(done.rooms.find((r) => r.roomId === room).shared, []);
});

test('열쇠 기억 맡기기: 서버는 잠긴 값만 보관하고, 다른 기기가 먼저 고쳤으면 덮어쓰지 않음', async () => {
  const me = mine('admin');
  const put = (body, who = 'admin') => call('POST', '/api/keys/trust', body, T[who]);
  const blob = (seq, value) => e2ee.sealTrust(me.privateKey, ID.admin, seq, value);
  assert.equal((await put({ base: 0, blob: 'plain text' })).error.code, 'bad_keys'); // 잠긴 모양이 아님
  assert.equal((await put({ base: 3, blob: blob(4, {}) })).error.code, 'trust_conflict'); // 아직 없는데 순서 번호를 줌
  assert.deepEqual(await put({ base: 0, blob: blob(1, { users: { 7: 'secret-pin' } }) }), { status: 200, version: 1 });
  const stored = (await myKeys('admin')).trust;
  assert.equal(stored.version, 1);
  assert.deepEqual(e2ee.openTrust(me.privateKey, ID.admin, 1, stored.blob), { users: { 7: 'secret-pin' } });
  assert.ok(!JSON.stringify(srv.db.prepare('SELECT * FROM key_trust').all()).includes('secret-pin')); // 서버에는 잠긴 값만
  // 다른 기기가 읽은 뒤 내가 먼저 고쳤으면(순서 번호가 다름) 거절하고 지금 값을 돌려줌
  assert.deepEqual(await put({ base: 1, blob: blob(2, { n: 2 }) }), { status: 200, version: 2 });
  const late = await put({ base: 1, blob: blob(2, { n: 'late' }) });
  assert.equal(late.error.code, 'trust_conflict');
  assert.equal(late.error.detail.trust.version, 2);
  assert.deepEqual(e2ee.openTrust(me.privateKey, ID.admin, 2, late.error.detail.trust.blob), { n: 2 });
  // 순서 번호를 바꿔 끼우거나(예전 값을 새 번호로) 남의 것을 내 것으로 주면 앱이 풀지 못함
  assert.throws(() => e2ee.openTrust(me.privateKey, ID.admin, 3, late.error.detail.trust.blob), { code: 'decrypt_failed' });
  assert.throws(() => e2ee.openTrust(mine('back').privateKey, ID.back, 2, late.error.detail.trust.blob), { code: 'decrypt_failed' });
  assert.equal((await myKeys('back')).trust, null); // 사람마다 따로
  srv.db.prepare('DELETE FROM key_trust').run(); // 뒤의 시험은 앱의 열쇠 계층을 쓰지 않으므로 지워 둡니다.
});

test('재설정으로 열쇠 쌍이 바뀌면 예전 공개 열쇠로 잠긴 열쇠와 열쇠 기억은 지워지고, 다시 요청해 받음', async () => {
  await call('POST', '/api/keys/trust', { base: 0, blob: e2ee.sealTrust(mine('back').privateKey, ID.back, 1, {}) }, T.back);
  await call('POST', '/api/keys/pins', { base: 0, blob: e2ee.sealPins(mine('back').privateKey, ID.back, 1, { v: 1, fp: {} }) }, T.back);
  const keysAt = () => srv.db.prepare('SELECT keys_seq, key_previous FROM users WHERE id = ?').get(ID.back);
  const seqBefore = srv.db.prepare('SELECT MAX(keys_seq) AS n FROM users').get().n;
  const reset = await call('POST', `/api/admin/users/${ID.back}/reset-password`, {}, T.admin);
  const before = mine('back');
  T.back = (await call('POST', '/api/password/reset-finish', { email: 'back@example.com', tempPassword: reset.tempPassword, newPassword: 'password-test-22' })).token;
  assert.notEqual(mine('back').publicKey, before.publicKey);
  assert.notEqual(mine('back').signPublicKey, before.signPublicKey); // 서명 열쇠도 새로 만듦
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?').get(ID.back).n + srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ?').get(ID.back).n, 0);
  const state = await myKeys('back');
  assert.deepEqual(state.spaces.find((s) => s.spaceId === S.home).keys, []);
  assert.equal(state.trust, null); // 예전 열쇠로 잠근 열쇠 기억은 풀 수 없으므로 서버가 지움
  assert.equal((await call('GET', '/api/keys?people=0', null, T.back)).pins, null); // 미리 기억(지문 기록)도 같이 지움
  assert.equal(keysAt().keys_seq, seqBefore + 1, '열쇠가 바뀐 순번을 하나 올림(다른 사람의 앱이 since 로 받음, 시각이 아님)');
  assert.equal(keysAt().key_previous, null, '증거 없이 바꾸면 앞 열쇠 묶음을 남기지 않음');
  // 열쇠가 바뀐 사람의 요청: 서버는 요청을 전할 뿐이고, 건넬지는 열쇠를 가진 구성원의 앱이 정함
  assert.deepEqual(await call('POST', '/api/keys/requests', { kind: 'room', targetId: S.room }, T.back), { status: 200, pending: true, missing: [1, 3], review: false });
  assert.deepEqual((await myKeys('admin')).requests, [{
    kind: 'room', targetId: S.room, userId: ID.back, publicKey: mine('back').publicKey, signPublicKey: mine('back').signPublicKey, missing: [1, 3],
    name: '윤백엔드', email: 'back@example.com', targetName: '비공개', review: false, evidence: [],
    // 이메일 인증번호로 본인을 확인했고 전에 있던 채널이라, 구성원의 앱이 묻지 않고 다시 건네요(keyRestore.js)
    restore: { how: 'mail' }, restoreHere: true,
  }]);
  // 예전 서명 열쇠로 서명한 것은 더 받지 않음(서버는 지금 계정의 공개 서명 열쇠로 확인)
  const stale = e2ee.sealKey(S.roomKey, mine('admin').publicKey, e2ee.keyContext.room(S.room, 1));
  const oldSig = e2ee.sign(before.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: S.room, version: 1, userId: ID.admin, publicKey: mine('admin').publicKey, by: ID.back, wrapped: stale }));
  srv.db.prepare('INSERT INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, created_at) VALUES (?, 1, ?, NULL, ?, ?, ?, ?)').run(S.room, ID.back, 'v1.a.b.c', ID.back, 'x'.repeat(86), 't'); // 윤백엔드가 1번을 가진 것처럼
  assert.equal((await call('POST', '/api/keys/grants', { kind: 'room', targetId: S.room, userId: ID.pub, keys: [{ version: 1, wrapped: stale, sig: oldSig }] }, T.back)).error.code, 'bad_key_target');
  srv.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(S.room, ID.back);
});

test('쓸 수 없는 공개 열쇠(차수가 낮은 점)는 가입·재설정에서 받지 않음', async () => {
  const raw = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const up = (await e2ee.passwordBundle('password-test-9', { N: e2ee.KDF_MIN_N })).upload;
  const hex = (h) => Buffer.from(h, 'hex').toString('base64url');
  const lowX = ['00'.repeat(32), '01' + '00'.repeat(31), 'e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'];
  for (const [i, key] of lowX.entries()) {
    const r = await raw('/api/signup', { email: `low${i}@example.com`, name: '낮은차수', ...up, publicKey: hex(key) });
    assert.deepEqual([r.status, r.error.code], [400, 'weak_account_keys'], key);
  }
  const lowEd = ['01' + '00'.repeat(31), '00'.repeat(32), 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05'];
  for (const [i, key] of lowEd.entries()) {
    const r = await raw('/api/signup', { email: `lowsig${i}@example.com`, name: '낮은차수', ...up, signPublicKey: hex(key) });
    assert.deepEqual([r.status, r.error.code], [400, 'weak_account_keys'], key);
  }
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM users WHERE email LIKE 'low%'").get().n, 0);
  // 서명 열쇠가 빠진 가입(서명 열쇠를 모르는 옛 앱)은 모양 오류
  const { signPublicKey, encSignKey, ...old } = up;
  assert.equal((await raw('/api/signup', { email: 'nosign@example.com', name: '옛 앱', ...old })).error.code, 'bad_account_keys');
  // 재설정을 끝낼 때도 같음
  const reset = await call('POST', `/api/admin/users/${ID.pub}/reset-password`, {}, T.admin);
  const temp = await e2ee.derivePasswordKeys(reset.tempPassword, (await raw('/api/prelogin', { email: 'pub@example.com' })).kdfSalt, e2ee.KDF_MIN_N);
  const bad = await raw('/api/password/reset-finish', { email: 'pub@example.com', tempLoginKey: temp.loginKey, ...up, publicKey: hex(lowX[0]) });
  assert.deepEqual([bad.status, bad.error.code], [400, 'weak_account_keys']);
  assert.equal(srv.db.prepare('SELECT must_change FROM users WHERE id = ?').get(ID.pub).must_change, 1); // 재설정은 끝나지 않음
});

test('소켓: 주소에 토큰을 실어 붙는 연결은 받지 않음(첫 메시지로 인증하는 방식만)', async () => {
  const closed = await new Promise((resolve) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${T.admin}&proto=${PROTO}`);
    s.on('close', (code, reason) => resolve([code, String(reason)]));
    s.on('message', () => resolve(['message']));
  });
  assert.deepEqual(closed, [4400, 'token_in_url']);
  const s = await ws(T.admin); // 첫 메시지로 인증하면 붙음
  assert.equal(s.events[0].type, 'hello');
  s.close();
});

test('계정 표: 종단간 암호화 전의 계정이 남은 DB 는 열지 않고, 계정이 없으면 새 모양으로 다시 만듦', () => {
  const OLD_USERS = `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL, salt TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);`;
  const make = (withUser) => {
    const path = join(mkdtempSync(join(tmpdir(), 'room-pre-e2ee-')), 'rooms.db');
    const old = new DatabaseSync(path);
    old.exec(OLD_USERS);
    if (withUser) old.exec("INSERT INTO users (email, name, password_hash, salt, status, is_admin, created_at) VALUES ('a@b.c', '가', 'x', 'y', 'active', 1, 't')");
    old.close();
    return path;
  };
  assert.throws(() => openDb(make(true)), /종단간 암호화를 넣기 전에 만든 계정/);
  const db = openDb(make(false));
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  for (const c of ['login_hash', 'kdf_salt', 'kdf_n', 'public_key', 'enc_private_key', 'sign_public_key', 'enc_sign_key', 'must_change']) assert.ok(cols.includes(c), c);
  assert.ok(!cols.includes('password_hash') && !cols.includes('salt'));
  for (const t of ['space_keys', 'room_keys', 'key_requests', 'key_trust']) assert.ok(db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  assert.ok(db.prepare('PRAGMA table_info(rooms)').all().some((c) => c.name === 'key_stale'));
  assert.ok(db.prepare('PRAGMA table_info(spaces)').all().some((c) => c.name === 'key_stale'));
  for (const t of ['rooms', 'spaces']) assert.ok(db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'key_version'), t);
  for (const t of ['space_keys', 'room_keys']) for (const c of ['sig', 'prev', 'proof']) assert.ok(db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c), `${t}.${c}`);
  db.close();
});

test('열쇠 표: 서명 열쇠를 넣기 전의 계정·열쇠가 남은 DB 는 열지 않고, 비어 있으면 새 모양으로 다시 만듦', () => {
  const OLD = `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
      login_hash TEXT NOT NULL, kdf_salt TEXT NOT NULL, kdf_n INTEGER NOT NULL, public_key TEXT NOT NULL, enc_private_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE space_keys (space_id INTEGER NOT NULL, version INTEGER NOT NULL, user_id INTEGER NOT NULL, wrapped TEXT NOT NULL, created_by INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (space_id, version, user_id));
    CREATE TABLE room_keys (room_id INTEGER NOT NULL, version INTEGER NOT NULL, user_id INTEGER NOT NULL, space_key_version INTEGER, wrapped TEXT NOT NULL, created_by INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (room_id, version, user_id));`;
  const make = (rows) => {
    const path = join(mkdtempSync(join(tmpdir(), 'room-pre-sign-')), 'rooms.db');
    const old = new DatabaseSync(path);
    old.exec(OLD);
    old.exec(rows);
    old.close();
    return path;
  };
  assert.throws(() => openDb(make("INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, status, is_admin, created_at) VALUES ('a@b.c', '가', 'h', 's', 16384, 'p', 'e', 'active', 1, 't')")), /서명 열쇠를 넣기 전에 만든 계정이나 열쇠/);
  assert.throws(() => openDb(make("INSERT INTO room_keys VALUES (1, 1, 1, NULL, 'w', 1, 't')")), /서명 열쇠를 넣기 전에 만든 계정이나 열쇠/);
  const db = openDb(make(''));
  assert.ok(db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'sign_public_key'));
  assert.ok(db.prepare('PRAGMA table_info(room_keys)').all().some((c) => c.name === 'sig'));
  db.close();
});

// 열쇠 목록(keysFor)은 공간 구성원을 공간마다 한 번만 읽고 people 을 한 번에 읽어요(설계 H6-0). 결과는 예전 식(방마다 공간 구성원을 다시 읽고 사람마다 읽음)과
// 바이트 단위로 같아야 해요: 구성원 번호의 순서, 공간에서 빠진 방 구성원 빼기, 중지된 계정 포함, people 의 열쇠·이름·재설정 증거.
test('열쇠 목록: 공간·방 구성원과 people 이 예전 식으로 계산한 값과 바이트 단위로 같음', async () => {
  const db = srv.db;
  const at = new Date().toISOString();
  const space = Number(db.prepare("INSERT INTO spaces (name, created_at) VALUES ('keys-memo', ?)").run(at).lastInsertRowid);
  const join = db.prepare('INSERT OR IGNORE INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)');
  for (const id of [ID.pub, ID.admin, ID.back]) join.run(space, id, at); // 넣은 순서가 번호 순서와 다르게
  const room = db.prepare("INSERT INTO rooms (title, kind, visibility, created_by, created_at, updated_at, space_id) VALUES (?, 'discussion', 'private', ?, ?, ?, ?)");
  const member = db.prepare('INSERT OR IGNORE INTO members (room_id, user_id, joined_at) VALUES (?, ?, ?)');
  const rooms = [];
  for (let i = 0; i < 12; i++) {
    const id = Number(room.run(`memo ${i}`, ID.admin, at, at, space).lastInsertRowid);
    rooms.push(id);
    member.run(id, ID.admin, at);
    if (i % 2) member.run(id, ID.back, at);
    if (i % 3 === 0) member.run(id, ID.out, at); // 공간 구성원이 아닌 방 구성원: members 에서 빠져야 함
    if (i % 4 === 0) member.run(id, ID.pub, at);
  }
  // 재설정 증거가 있는 사람과 중지된 계정(구성원 번호·people 에 그대로 남음)
  const proof = { serverId: 'srv', userId: ID.pub, publicKey: 'p', signPublicKey: 's', expiresAt: at, signature: 'sig' };
  db.prepare('UPDATE users SET key_replacement_proof = ? WHERE id = ?').run(JSON.stringify(proof), ID.pub);
  const backStatus = db.prepare('SELECT status FROM users WHERE id = ?').get(ID.back).status;
  db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(ID.back);
  try {
    const got = await myKeys('admin');
    // 예전 식 그대로
    const spaceAll = (id) => db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(id).map((r) => r.user_id);
    for (const s of got.spaces) assert.equal(JSON.stringify(s.members), JSON.stringify(spaceAll(s.spaceId)), `space ${s.spaceId}`);
    for (const r of got.rooms) {
      const inside = new Set(spaceAll(r.spaceId));
      const want = db.prepare('SELECT user_id, from_id FROM members WHERE room_id = ?').all(r.roomId).map((x) => x.user_id).filter((id) => inside.has(id));
      assert.equal(JSON.stringify(r.members), JSON.stringify(want), `room ${r.roomId}`);
    }
    assert.ok(rooms.every((id) => got.rooms.some((r) => r.roomId === id)), '새 방이 모두 목록에 있음');
    assert.ok(got.rooms.filter((r) => rooms.includes(r.roomId)).every((r) => !r.members.includes(ID.out)), '공간에서 빠진 방 구성원은 빠짐');
    const people = {};
    for (const id of new Set([...got.spaces, ...got.rooms].flatMap((t) => t.members || []))) {
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      let extra = {};
      if (u?.key_replacement_proof) try { extra = { replacementProof: JSON.parse(u.key_replacement_proof) }; } catch {}
      if (u && id !== ID.admin) people[id] = { publicKey: u.public_key, signPublicKey: u.sign_public_key, name: u.name, ...extra };
    }
    assert.equal(JSON.stringify(got.people), JSON.stringify(people));
    assert.deepEqual(got.people[ID.pub].replacementProof, proof);
    assert.ok(got.people[ID.back], '중지된 계정도 people 에 있음');
  } finally {
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(backStatus, ID.back);
    db.prepare('UPDATE users SET key_replacement_proof = NULL WHERE id = ?').run(ID.pub);
  }
});

// 설계 H6(P8): /api/keys?people=0 은 people 만 빼고(대신 건넨 사람 묶음·peopleAt·지문 기록) 나머지는 같고, /api/keys/people 의 쪽을 모으면 people 과 같음.
// 사람 범위는 people 과 같아요(같은 공간·방 구성원). 매개변수 없는 /api/keys 는 예전 그대로예요.
test('P8 구성원 열쇠: people=0·/api/keys/people 쪽·since·ids·범위·only=self', async () => {
  for (const who of ['admin', 'back']) {
    const old = await myKeys(who);
    const lean = await call('GET', '/api/keys?people=0', null, T[who]);
    assert.ok(!('pins' in old) && !('peopleNeeded' in old) && 'people' in old, '매개변수 없으면 예전 칸 그대로');
    assert.ok(!('people' in lean));
    const { people, status, ...rest } = old;
    const { peopleNeeded, peopleAt, pins, status: st2, restore, unopened, ...leanRest } = lean;
    assert.deepEqual(unopened, [], '못 여는 상대는 이메일로 확인하지 않은 사람에게만');
    assert.deepEqual(restore, who === 'back' ? { how: 'mail' } : undefined, '내 열쇠가 바뀐 까닭은 새 경로에만');
    const same = (x) => JSON.stringify(x, (k, v) => (['fresh', 'open', 'newcomers', 'dm'].includes(k) ? undefined : v)); // fresh(새 방에서 만든 사람을 기다릴 남은 시간)는 읽을 때마다 줄고, 나머지(공개 채널에서 앱이 할 일)는 새 경로에만 있어요
    assert.equal(same(leanRest), same(rest), `${who}: people 말고는 같은 값`);
    for (const [id, b] of Object.entries(peopleNeeded)) assert.deepEqual(b, people[id], `peopleNeeded 는 people 의 일부(${id})`);
    const by = new Set([...lean.spaces, ...lean.rooms].flatMap((t) => [...t.keys, ...(t.shared || [])].map((k) => k.by)).filter((id) => people[id]));
    assert.deepEqual(Object.keys(peopleNeeded).map(Number).sort(), [...by].sort(), '건넨 사람만');
    const ats = srv.db.prepare(`SELECT MAX(keys_seq) AS at FROM users WHERE id IN (${Object.keys(people).join(',') || 0})`).get().at;
    // peopleAt 은 서버만 푸는 값(순번을 드러내지 않음, 보안 재검토 LOW-A). 범위에 사람이 있으면 순번이 0 이어도 줌(MEDIUM-A)
    if (ats === null || ats === undefined) assert.equal(peopleAt, null);
    else assert.match(peopleAt, /^k2\.[A-Za-z0-9_-]{58}$/);
    assert.equal(pins, null);
    // 한 명씩 쪽으로 받아 모으면 people 과 같음(번호 순, next 는 지난 쪽의 마지막 번호)
    const got = {};
    let after = 0;
    for (let n = 0; n < 20; n++) {
      const page = await call('GET', `/api/keys/people?limit=1&after=${after}`, null, T[who]);
      for (const { id, replacementPrevious, restore, ...b } of page.people) got[id] = b; // 둘은 새 경로에만 있는 칸
      if (!page.hasMore) { assert.equal(page.next, null); break; }
      assert.equal(page.next, page.people.at(-1).id);
      after = page.next;
    }
    assert.deepEqual(Object.keys(got).map(Number), Object.keys(people).map(Number).sort((a, b) => a - b));
    for (const id of Object.keys(people)) assert.deepEqual(got[id], people[id]);
    assert.deepEqual(await call('GET', '/api/keys?only=self', null, T[who]), { status: 200, publicKey: old.publicKey, signPublicKey: old.signPublicKey });
  }
  // since: 그때 이후 열쇠가 바뀐 사람만. ids: 그 사람들만(범위 밖·나·없는 번호는 빠짐)
  const at = (id) => srv.db.prepare('SELECT keys_seq FROM users WHERE id = ?').get(id).keys_seq;
  const keep = at(ID.pub);
  const cursor = async () => encodeURIComponent((await call('GET', '/api/keys?people=0', null, T.admin)).peopleAt);
  srv.db.prepare('UPDATE users SET keys_seq = 999998 WHERE id = ?').run(ID.pub);
  try {
    const before = await cursor();
    srv.db.prepare('UPDATE users SET keys_seq = 999999 WHERE id = ?').run(ID.pub);
    const now = await cursor();
    assert.notEqual(before, now);
    assert.deepEqual((await call('GET', `/api/keys/people?since=${before}`, null, T.admin)).people.map((r) => r.id), [ID.pub]);
    assert.deepEqual((await call('GET', `/api/keys/people?since=${now}`, null, T.admin)), { status: 200, people: [], next: null, hasMore: false });
    // 순번이 받은 값보다 작아짐(되돌린 DB): 처음부터 다시 받으라고 알림
    srv.db.prepare('UPDATE users SET keys_seq = 999990 WHERE id = ?').run(ID.pub);
    assert.equal((await call('GET', `/api/keys/people?since=${now}`, null, T.admin)).reset, true);
  } finally {
    srv.db.prepare('UPDATE users SET keys_seq = ? WHERE id = ?').run(keep, ID.pub);
  }
  assert.deepEqual((await call('GET', `/api/keys/people?ids=${ID.out},${ID.admin},999999`, null, T.admin)).people.map((r) => r.id), [ID.out]);
  // 범위 밖: 어느 공간도 함께 쓰지 않는 사람은 ids 로 물어도, 끝까지 받아도 나오지 않음
  await call('POST', '/api/signup', { email: 'loner@example.com', name: '혼자', password: 'password-test-3' });
  const loner = srv.db.prepare('SELECT id FROM users WHERE email = ?').get('loner@example.com').id;
  srv.db.prepare('DELETE FROM space_members WHERE user_id = ?').run(loner);
  srv.db.prepare('DELETE FROM members WHERE user_id = ?').run(loner);
  assert.deepEqual((await call('GET', `/api/keys/people?ids=${loner}`, null, T.admin)).people, []);
  assert.ok(!(await call('GET', '/api/keys/people', null, T.admin)).people.some((r) => r.id === loner));
  assert.ok(!(loner in (await myKeys('admin')).people));
  // 잘못된 값
  assert.equal((await call('GET', '/api/keys/people?after=-1', null, T.admin)).error.code, 'bad_cursor');
  // 서버가 준 값이 아니면(글자·시각·숫자 순번·남의 값) 처음부터 다시 받으라고 알림
  const others = encodeURIComponent((await call('GET', '/api/keys?people=0', null, T.back)).peopleAt);
  for (const since of ['yesterday', '2026-12-22T00:00:00.000Z', '999998', others]) {
    assert.deepEqual(await call('GET', `/api/keys/people?since=${since}`, null, T.admin), { status: 200, people: [], next: null, hasMore: false, reset: true }, since);
  }
  assert.equal((await call('GET', `/api/keys/people?since=${'k'.repeat(201)}`, null, T.admin)).error.code, 'bad_keys');
  // 새 계정은 만들 때 순번을 하나 올림(시각이 아니라 순서만 드러남)
  const top = srv.db.prepare('SELECT MAX(keys_seq) AS n FROM users').get().n;
  await call('POST', '/api/signup', { email: 'seq@example.com', name: '순번', password: 'password-test-4' });
  assert.equal(srv.db.prepare('SELECT keys_seq FROM users WHERE email = ?').get('seq@example.com').keys_seq, top + 1);
  assert.equal((await call('GET', `/api/keys/people?ids=${Array.from({ length: 101 }, (_, i) => i + 1).join(',')}`, null, T.admin)).error.code, 'bad_keys');
  assert.equal((await call('GET', '/api/keys/people?ids=1,,2', null, T.admin)).error.code, 'bad_keys');
  assert.equal((await call('GET', '/api/keys/people')).status, 401);
});

test('P8 지문 기록 맡기기: 열쇠 기억과 따로 잠긴 값만 보관하고, 다른 기기가 먼저 고쳤으면 덮어쓰지 않음', async () => {
  const me = mine('admin');
  const put = (body, who = 'admin') => call('POST', '/api/keys/pins', body, T[who]);
  const blob = (seq, value) => e2ee.sealPins(me.privateKey, ID.admin, seq, value);
  assert.equal((await put({ base: 0, blob: 'plain text' })).error.code, 'bad_keys');
  assert.equal((await put({ base: 3, blob: blob(4, {}) })).error.code, 'pins_conflict');
  const fp = 'a'.repeat(32);
  assert.deepEqual(await put({ base: 0, blob: blob(1, { v: 1, fp: { [ID.back]: fp } }) }), { status: 200, version: 1 });
  const lean = await call('GET', '/api/keys?people=0', null, T.admin);
  assert.equal(lean.pins.version, 1);
  assert.equal(lean.trust, null, '열쇠 기억과 따로');
  assert.deepEqual(e2ee.openPins(me.privateKey, ID.admin, 1, lean.pins.blob), { v: 1, fp: { [ID.back]: fp } });
  assert.ok(!JSON.stringify(srv.db.prepare('SELECT * FROM key_pins').all()).includes(fp), '서버에는 잠긴 값만');
  assert.ok(!('pins' in (await myKeys('admin'))), '매개변수 없는 /api/keys 에는 싣지 않음');
  assert.deepEqual(await put({ base: 1, blob: blob(2, { v: 1, fp: {} }) }), { status: 200, version: 2 });
  const late = await put({ base: 1, blob: blob(2, { n: 'late' }) });
  assert.equal(late.error.code, 'pins_conflict');
  assert.equal(late.error.detail.pins.version, 2);
  // 순서 번호를 바꿔 끼우거나, 열쇠 기억(trust)으로 잠근 것을 지문 기록으로 넘기거나, 남의 것을 주면 앱이 풀지 못함
  assert.throws(() => e2ee.openPins(me.privateKey, ID.admin, 3, late.error.detail.pins.blob), { code: 'decrypt_failed' });
  assert.throws(() => e2ee.openPins(me.privateKey, ID.admin, 1, e2ee.sealTrust(me.privateKey, ID.admin, 1, {})), { code: 'decrypt_failed' });
  assert.throws(() => e2ee.openTrust(me.privateKey, ID.admin, 2, late.error.detail.pins.blob), { code: 'decrypt_failed' });
  assert.throws(() => e2ee.openPins(mine('back').privateKey, ID.back, 2, late.error.detail.pins.blob), { code: 'decrypt_failed' });
  assert.equal((await call('GET', '/api/keys?people=0', null, T.back)).pins, null, '사람마다 따로');
  srv.db.prepare('DELETE FROM key_pins').run();
});

// 보안 재검토 MEDIUM-B: /api/keys/people 의 범위 기억은 그 사람의 공간 구성원이 바뀌면 바로 버려요(범위가 먼저, 15초를 기다리지 않음).
test('P8 구성원 열쇠 범위 기억: 공간 구성원이 바뀌면 바로 따라감(회사 전용으로 묶기·다시 열기)', async () => {
  const ids = async () => (await call('GET', '/api/keys/people', null, T.admin)).people.map((r) => r.id);
  if ((await rawCall('PATCH', `/api/org/users/${ID.peer}/scope`, { companyOnly: true }, T.lead)).status !== 200) {
    assert.equal((await call('PUT', '/api/org/home', { name: 'Company' }, T.lead)).status, 200);
  }
  await rawCall('PATCH', `/api/org/users/${ID.peer}/scope`, { companyOnly: false }, T.lead);
  assert.ok((await ids()).includes(ID.peer), '전체 워크스페이스를 함께 써서 범위에 듦');
  assert.equal((await rawCall('PATCH', `/api/org/users/${ID.peer}/scope`, { companyOnly: true }, T.lead)).status, 200);
  assert.ok(!(await ids()).includes(ID.peer), '회사 전용으로 묶으면 바로 빠짐');
  assert.equal((await rawCall('PATCH', `/api/org/users/${ID.peer}/scope`, { companyOnly: false }, T.lead)).status, 200);
  assert.ok((await ids()).includes(ID.peer), '다시 열면 바로 듦');
  // 기억한 범위가 늘 새로 계산한 범위(/api/keys 의 people)와 같은지: 계정 중지·다시 쓰기, 상관없는 공간 만들기 뒤에도
  const truth = async () => Object.keys((await myKeys('admin')).people).map(Number).sort((x, y) => x - y);
  const same = async (label) => assert.deepEqual(await ids(), await truth(), label);
  await ids();
  assert.equal((await call('POST', `/api/admin/users/${ID.peer}`, { status: 'disabled' }, T.admin)).status, 200);
  await same('계정 중지 뒤');
  const back = await call('POST', `/api/admin/users/${ID.peer}`, { status: 'active' }, T.admin);
  assert.equal(back.status, 200, back.error?.message);
  await same('다시 쓰게 한 뒤');
  assert.equal((await call('POST', '/api/spaces', { name: '상관없는 공간' }, T.lead)).status, 200);
  await same('상관없는 공간을 만든 뒤');
});
