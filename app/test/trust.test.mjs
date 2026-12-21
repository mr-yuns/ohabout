// 보안 검토 반영 확인: "서버에 접속한 사람도, ohabout 관리자도 대화를 읽을 수 없어야 한다"를 깨던 길들이 막혔는지 실제 방 서버에 붙여 봅니다.
// 방 서버는 이 저장소의 server/ 를 메모리 DB 로 띄우고, 공격자는 서버 관리자 계정과 DB 를 직접 고치는 손(srv.db)을 함께 가집니다.
//   높음 1  관리자가 비밀번호 재설정으로 남의 대화를 읽는 길        → keys.test.mjs 의 "비밀번호 재설정(높음 1)", recovery.test.mjs
//   높음 2  서버 관리자가 팀 공간에 스스로 들어가 열쇠를 받는 길      → 이 파일
//   높음 3  DB 에 쓸 수 있는 사람이 자기가 아는 열쇠를 끼워 넣는 길   → 이 파일
//   중간 4  열쇠 번호가 되돌아가 빠진 사람이 아는 열쇠를 다시 쓰는 것 → 이 파일
//   중간 5  같은 방 안에서 잠긴 글을 맞바꿔 글쓴이가 바뀌어 보이는 것 → 이 파일
//   중간 8  낮은 차수 공개 열쇠 하나가 새 열쇠 만들기를 막는 것       → 이 파일
import { test as nodeTest, before, after } from 'node:test';
const test = (name, fn) => nodeTest(name, { concurrency: false }, fn);
import assert from 'node:assert/strict';
import { createRoomServer } from '../../server/src/server.js';
import * as e2ee from '../electron/e2ee.mjs';
import * as account from '../electron/account.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { ROOM_PROTO } from '../electron/connection.mjs';

const N = { N: e2ee.KDF_MIN_N, minN: e2ee.KDF_MIN_N };
let srv, base;
const P = {};
const T = {};

before(async () => {
  srv = createRoomServer({ rateLimit: false, publicEmailDomains: ['gmail.com'] });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  for (const p of Object.values(P)) p?.vault?.lock();
  await srv.close();
});

const db = (sql, ...args) => srv.db.prepare(sql).all(...args);
const run = (sql, ...args) => srv.db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
// 서버는 공간 구성원 목록을 메모리에 잠깐 기억해 둡니다. DB 를 직접 고친 뒤에는 서버를 다시 켠 것과 같게 그 기억을 비웁니다
// (계정 상태를 그대로 다시 저장하는 관리 요청이 그 기억을 비웁니다).
const serverRestarted = () => P.admin.api('POST', `/api/admin/users/${P.admin.user.id}`, { status: 'active' });

// 앱 하나: 방 서버 연결 + 열쇠 보관소 + 내용 계층. 사람의 확인이 필요한 물음은 asks 에 쌓이고, 시험이 answer 로 답하기 전에는 아무것도 건네지 않습니다.
function client() {
  const c = { token: '', asks: [], problems: [], events: [] };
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
  c.vault.on('problem', (e) => c.problems.push(e));
  c.vault.on('ask', (ask) => c.asks.push(ask));
  for (const name of ['trust-broken', 'key-changed']) c.vault.on(name, () => c.events.push(name));
  c.content = new Content({ vault: c.vault, api: c.api, resyncGapMs: 0 });
  c.req = (method, path, body) => c.content.request(method, path, body);
  return c;
}
async function login(c, email, password) {
  c.token = '';
  const r = await account.login(c.api, { email, password }, N);
  c.token = r.token;
  c.user = r.user;
  c.password = password;
  c.vault.open({ userId: r.user.id, serverId: (await c.api('GET', '/api/health')).serverId, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey });
  await c.vault.sync();
  return c;
}
async function signup(key, name) {
  const c = client();
  const domain = key === 'admin' || key === 'd' || key === 'z' ? 'gmail.com' : 'example.com';
  const email = `${key}@${domain}`;
  const password = `${key}-password-123`;
  const r = await account.signup(c.api, { email, name, title: '', password }, N);
  if (r.user.status === 'pending') {
    if (key === 'b') await P.admin.req('POST', `/api/admin/users/${r.user.id}`, { status: 'active', orgAdmin: true });
    else if (key === 'd' || key === 'z') await P.admin.req('POST', `/api/admin/users/${r.user.id}`, { status: 'active', orgAdmin: false });
    else await P.b.api('PATCH', `/api/org/users/${r.user.id}`, { status: 'active' });
  }
  P[key] = await login(c, email, password);
  return P[key];
}
const syncAll = async (...who) => { for (let i = 0; i < 3; i += 1) for (const p of who) await p.vault.sync(); };
const chats = (snap) => snap.messages.filter((m) => m.kind === 'chat').map((m) => `${m.authorName}: ${m.body}${m.locked ? `[${m.locked}]` : ''}`);
// 방 핵심의 열쇠는 Uint8Array 입니다(Node 의 Buffer 도 Uint8Array).
const sameKey = (a, b) => a instanceof Uint8Array && b instanceof Uint8Array && Buffer.from(a).equals(b);
// DB 에 쓸 수 있는 사람이 하는 일: 자기가 아는 열쇠(evil)를 한 사람용으로 잠가 방 열쇠 표에 끼워 넣습니다. signer 를 주면 그 사람의 서명 열쇠로 서명합니다.
function plantRoomKey(roomId, version, to, evil, { signer = null, by = to.user.id, prev = 0, proof = '' } = {}) {
  const wrapped = e2ee.sealKey(evil, to.vault.me.publicKey, e2ee.keyContext.room(roomId, version));
  const sig = signer
    ? e2ee.sign(signer.vault.me.signKey, e2ee.grantMessage.user({ kind: 'room', targetId: roomId, version, userId: to.user.id, publicKey: to.vault.me.publicKey, by, prev, proof, wrapped }))
    : 'A'.repeat(86);
  run('INSERT OR REPLACE INTO room_keys (room_id, version, user_id, space_key_version, wrapped, created_by, sig, prev, proof, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)', roomId, version, to.user.id, wrapped, by, sig, prev, proof, now());
}
const roomVersion = (roomId) => db('SELECT key_version FROM rooms WHERE id = ?', roomId)[0].key_version;

test('준비: 관리자·나래·다온·둘째 관리자가 가입하고, 나래와 다온만의 비공개 방과 팀 공간을 만듦', async () => {
  await signup('admin', '관리자');
  const b = await signup('b', '나래');
  const c = await signup('c', '다온');
  const d = await signup('d', '둘째 관리자');
  await P.admin.api('POST', `/api/admin/users/${d.user.id}`, { isAdmin: true });
  // 관리자가 들어 있지 않은 비공개 방
  T.room = (await b.req('POST', '/api/rooms', { title: '둘만의 방', visibility: 'private', role: '', ai: 'none', invite: [{ userId: c.user.id }] })).room.id;
  await b.req('POST', `/api/rooms/${T.room}/messages`, { body: '나래의 비밀 글' });
  await c.vault.sync();
  await c.req('POST', `/api/rooms/${T.room}/messages`, { body: '다온의 비밀 글' });
  assert.deepEqual(chats(await b.req('GET', `/api/rooms/${T.room}`)), ['나래: 나래의 비밀 글', '다온: 다온의 비밀 글']);
  assert.equal((await P.admin.api('GET', `/api/rooms/${T.room}`).catch((e) => e)).status, 404);
  // 팀 공간: 관리자가 만들고 다온을 공간 관리자로 넣은 뒤 나감. 다온이 공개 방을 만들어 글을 씀
  T.space = (await b.req('POST', '/api/spaces', { name: '팀 공간' })).space.id;
  await b.req('POST', `/api/spaces/${T.space}/members`, { userId: c.user.id, isAdmin: true });
  await c.vault.sync();
  T.pub = (await c.req('POST', '/api/rooms', { title: '팀 공개 방', visibility: 'public', spaceId: T.space, role: '', ai: 'none' })).room.id;
  await c.req('POST', `/api/rooms/${T.pub}/messages`, { body: '팀 공간 공개 방의 글' });
});

test('높음 2: 구성원이 아닌 서버 관리자는 팀 공간에 스스로 들어갈 수 없고, DB 로 끼워 넣어도 사람이 승인하지 않으면 열쇠를 받지 못함', async () => {
  const { c, d } = P;
  // (가) 방 서버 API: 서버 관리자여도 구성원이 아니면 스스로 들어가거나 남을 넣을 수 없음
  await assert.rejects(d.api('POST', `/api/spaces/${T.space}/members`, { userId: d.user.id }), { status: 404, code: 'no_space' });
  await assert.rejects(d.api('POST', `/api/spaces/${T.space}/members`, { userId: P.b.user.id }), { status: 404, code: 'no_space' });
  assert.equal((await d.api('GET', `/api/rooms/${T.pub}`).catch((e) => e)).status, 404);
  // (나) 서버(DB)에 손을 댈 수 있는 사람이 공간 구성원 표에 직접 끼워 넣음: 공간에 들어와도 방은 초대받은 구성원만 보므로 방이 보이지 않음
  run('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)', T.space, d.user.id, now());
  await serverRestarted();
  c.asks.length = 0;
  await syncAll(d, c);
  assert.equal((await d.api('GET', `/api/rooms/${T.pub}`).catch((e) => e)).code, 'no_room');
  await assert.rejects(d.api('POST', `/api/rooms/${T.pub}/join`, { ai: 'none' }), { status: 403, code: 'invite_only' });
  // 방 구성원 표에도 끼워 넣음: 방은 보이지만 열쇠가 없어 글을 풀지 못함
  run("INSERT INTO members (room_id, user_id, role, ai, ai_status, last_read_id, joined_at) VALUES (?, ?, '', 'none', 'offline', 0, ?)", T.pub, d.user.id, now());
  await serverRestarted();
  await syncAll(d, c);
  const seen = await d.req('GET', `/api/rooms/${T.pub}`);
  assert.equal(seen.keyState, 'waiting');
  assert.ok(chats(seen).every((line) => line.endsWith('[waiting]')) && !JSON.stringify(seen).includes('팀 공간 공개 방의 글'), chats(seen).join(' / '));
  assert.equal(db('SELECT COUNT(*) AS n FROM space_keys WHERE space_id = ? AND user_id = ?', T.space, d.user.id)[0].n, 0);
  // 열쇠를 가진 다온의 앱은 자동으로 건네지 않고 화면에 물음: 다온은 이 공간의 열쇠를 둘째 관리자에게 건넨 적이 없음
  const ask = c.asks.find((a) => a.kind === 'space' && a.targetId === T.space && a.userId === d.user.id);
  assert.deepEqual([ask.type, ask.reason, ask.name], ['grant', 'new', '둘째 관리자']);
  // 다온이 거절하면 끝까지 받지 못함(같은 열쇠로는 다시 묻지도 않음)
  c.vault.answer(ask.id, 'deny');
  await syncAll(d, c);
  assert.equal((await d.req('GET', `/api/rooms/${T.pub}`)).keyState, 'waiting');
  assert.equal(c.asks.filter((a) => a.kind === 'space' && a.userId === d.user.id).length, 1);
  assert.equal(db('SELECT COUNT(*) AS n FROM space_keys WHERE space_id = ? AND user_id = ?', T.space, d.user.id)[0].n, 0);
  // 거절 되돌리기(설정 › 계정의 [다시 확인]): 거절 기록만 지워 같은 요청을 다시 물을 뿐, 사람이 승인하기 전에는 건네지 않음(판단 규칙 그대로)
  assert.ok(c.vault.deniedAsks().some((x) => x.id === ask.id && x.type === 'grant' && x.name === '둘째 관리자'));
  assert.equal(c.vault.undeny(ask.id), true);
  assert.equal(c.vault.undeny(ask.id), false); // 이미 되돌림
  assert.ok(!c.vault.deniedAsks().some((x) => x.id === ask.id));
  await syncAll(d, c);
  assert.equal(c.asks.filter((a) => a.kind === 'space' && a.userId === d.user.id).length, 2); // 다시 물음
  assert.ok(c.vault.pendingAsks().some((a) => a.id === ask.id));
  assert.equal((await d.req('GET', `/api/rooms/${T.pub}`)).keyState, 'waiting');
  assert.equal(db('SELECT COUNT(*) AS n FROM space_keys WHERE space_id = ? AND user_id = ?', T.space, d.user.id)[0].n, 0);
  c.vault.answer(ask.id, 'deny'); // 다시 거절하면 다시 묻지 않음
  await syncAll(d, c);
  assert.equal(c.asks.filter((a) => a.kind === 'space' && a.userId === d.user.id).length, 2);
  // 끼워 넣은 사람이 스스로 새 공간 열쇠를 만들어 올려도(구성원이므로 서버는 받음) 다른 구성원의 글은 그 열쇠로 잠기지 않음:
  // 공간 열쇠를 바꿀 일이 없으면 서버가 받지 않고, 받더라도 앞 번호의 열쇠와 이어지지 않아 다른 앱이 버림(아래 높음 3)
  run('DELETE FROM space_members WHERE space_id = ? AND user_id = ?', T.space, d.user.id);
  await serverRestarted();
});

test('높음 3: DB 에 끼워 넣은 열쇠는 쓰이지 않음(서명 없음 / 구성원으로 끼어든 관리자의 서명 / 줄 바꿔치기 / 번호 되돌리기)', async () => {
  const { admin, b, c } = P;
  const evil = Buffer.alloc(32, 7); // 공격자가 아는 열쇠
  const readableByEvil = (row) => { try { return e2ee.decryptText(evil, row.body, { roomId: T.room, kind: 'msg.chat', keyVersion: row.key_version }); } catch { return null; } };
  const lastRow = () => db('SELECT id, body, key_version FROM messages WHERE room_id = ? ORDER BY id DESC LIMIT 1', T.room)[0];

  // (가) 서명이 없는(엉터리 서명의) 열쇠를 다음 번호로 끼워 넣고 번호를 올림. 고치기 전에는 앱이 이 열쇠를 "지금 열쇠"로 써서 이후 글이 공격자에게 읽혔음
  let v = roomVersion(T.room);
  for (const to of [b, c]) plantRoomKey(T.room, v + 1, to, evil);
  run('UPDATE rooms SET key_version = ? WHERE id = ?', v + 1, T.room);
  await syncAll(b, c);
  assert.ok(!sameKey(b.vault.roomKeys.get(T.room).get(v + 1), evil) && !sameKey(c.vault.roomKeys.get(T.room).get(v + 1), evil));
  await b.req('POST', `/api/rooms/${T.room}/messages`, { body: '끼워 넣은 뒤 나래가 쓴 비밀 글' });
  assert.equal(readableByEvil(lastRow()), null); // DB 만으로는 풀리지 않음
  assert.ok(lastRow().key_version > v + 1); // 끼워 넣은 번호를 버리고 새 번호의 열쇠(앞 번호와 이어진 것)를 만들어 씀
  assert.equal(chats(await c.req('GET', `/api/rooms/${T.room}`)).at(-1), '나래: 끼워 넣은 뒤 나래가 쓴 비밀 글');

  // (나) 가장 센 경우: 모두가 열쇠를 기억하고 있는 서버 관리자가 DB 로 이 방의 참여자가 된 뒤, 자기 서명 열쇠로 제대로 서명한 열쇠를 다음 번호로 끼워 넣음.
  //      서명도 맞고 서버도 참여자라고 하지만, 앞 번호의 열쇠를 모르는 사람이 만든 열쇠라 앞 번호와 이어지지 않아 받아들이지 않음
  run('INSERT INTO members (room_id, user_id, role, ai, ai_status, last_read_id, joined_at) VALUES (?, ?, ?, ?, ?, 0, ?)', T.room, admin.user.id, '', 'none', 'offline', now());
  v = roomVersion(T.room);
  for (const to of [b, c]) plantRoomKey(T.room, v + 1, to, evil, { signer: admin, by: admin.user.id });
  run('UPDATE rooms SET key_version = ? WHERE id = ?', v + 1, T.room);
  await syncAll(b, c);
  assert.ok(!b.vault.roomKeys.get(T.room).has(v + 1) && !c.vault.roomKeys.get(T.room).has(v + 1));
  assert.equal(b.vault.roomState(T.room), 'waiting'); // 서버가 말하는 지금 번호의 열쇠를 믿을 수 없으므로 쓰지 않음
  const before = lastRow().id;
  await assert.rejects(b.req('POST', `/api/rooms/${T.room}/messages`, { body: '보내지 않는 글' }), { code: 'key_waiting' });
  assert.equal(lastRow().id, before); // 공격자의 열쇠로 잠긴 글이 나가지 않음
  //      앞 번호와 이어진 것처럼 증거를 지어내도(앞 번호의 열쇠 없이는 만들 수 없음) 버리고, 내 줄을 지워 다시 받음
  const fake = e2ee.chainProof(Buffer.alloc(32, 9), { kind: 'room', targetId: T.room, version: v + 1, prev: v }, evil);
  for (const to of [b, c]) plantRoomKey(T.room, v + 1, to, evil, { signer: admin, by: admin.user.id, prev: v, proof: fake });
  await syncAll(b, c);
  assert.ok([...b.vault.roomKeys.get(T.room).values()].every((k) => !sameKey(k, evil)));
  assert.ok(b.problems.some((e) => e.code === 'key_unlinked'));
  //      끼워 넣은 줄이 버려진 뒤 앱이 새 열쇠를 만듦: 끼어든 관리자용으로는 잠그지 않음(누가 열쇠를 건넸는지 확인되지 않는 참여자)
  await b.req('POST', `/api/rooms/${T.room}/messages`, { body: '관리자가 끼어든 뒤에 쓴 글' });
  assert.equal(readableByEvil(lastRow()), null);
  assert.equal(db('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?', T.room, admin.user.id)[0].n, 0);
  //      끼어든 관리자의 앱이 열쇠를 요청해도 자동으로 건네지 않고 화면에 물음
  for (const p of [b, c]) p.asks.length = 0;
  await syncAll(admin, b, c);
  assert.ok(b.asks.some((a) => a.kind === 'room' && a.targetId === T.room && a.userId === admin.user.id && a.reason === 'new'));
  assert.equal(admin.vault.roomState(T.room), 'waiting');
  assert.deepEqual(chats(await admin.req('GET', `/api/rooms/${T.room}`)).filter((line) => !line.endsWith('[waiting]')), []);
  run('DELETE FROM members WHERE room_id = ? AND user_id = ?', T.room, admin.user.id);
  run("DELETE FROM key_requests WHERE user_id = ?", admin.user.id);
  await syncAll(b, c);

  // (다) 새 Mac 에서 로그인: 지금 번호의 내 줄을 공격자의 열쇠로 바꿔치기해 두어도, 전에 받아들인 열쇠의 지문(내 열쇠 기억)과 달라 쓰지 않음
  v = roomVersion(T.room);
  const good = Buffer.from(b.vault.roomKeys.get(T.room).get(v));
  plantRoomKey(T.room, v, b, evil, { signer: admin, by: admin.user.id });
  const fresh = await login(client(), 'b@example.com', b.password);
  assert.ok(!sameKey(fresh.vault.roomKeys.get(T.room)?.get(v), evil));
  assert.ok(fresh.problems.some((e) => e.code === 'key_mismatch'));
  await syncAll(c, fresh); // 열쇠를 가진 다온의 앱이 다시 건네줌(나래는 다온이 전에 열쇠를 받은 것을 확인한 같은 열쇠의 구성원)
  assert.ok(sameKey(fresh.vault.roomKeys.get(T.room).get(v), good));
  fresh.vault.lock();
  await b.vault.sync();

  // (라) 서버가 지금 번호를 낮춤(나간 사람이 아는 예전 열쇠를 다시 쓰게 하려는 것): 앱은 자기가 아는 번호보다 낮으면 그 열쇠로 잠그지 않음
  run('UPDATE rooms SET key_version = 1 WHERE id = ?', T.room);
  await b.vault.sync();
  assert.equal(b.vault.roomState(T.room), 'waiting');
  const last = lastRow().id;
  await assert.rejects(b.req('POST', `/api/rooms/${T.room}/messages`, { body: '예전 열쇠로는 보내지 않는 글' }), { code: 'key_rollback' });
  assert.equal(lastRow().id, last);
  run('UPDATE rooms SET key_version = ? WHERE id = ?', v, T.room);
  await syncAll(b, c);
  assert.equal(b.vault.roomState(T.room), 'ready');
});

test('중간 4: 지금 번호의 열쇠 줄이 사라져도 번호가 되돌아가지 않고, 방을 나간 사람이 아는 예전 열쇠를 다시 쓰지 않음', async () => {
  const { admin, b, c } = P;
  const room = (await b.req('POST', '/api/rooms', { title: '셋이 쓰던 방', visibility: 'private', role: '', ai: 'none', invite: [{ userId: b.user.id }, { userId: c.user.id }] })).room.id;
  await b.req('POST', `/api/rooms/${room}/messages`, { body: '셋이 있을 때 글' });
  await syncAll(admin, b, c);
  const leaked = Buffer.from(c.vault.roomKeys.get(room).get(1)); // 곧 나갈 다온이 알고 있는 1번 열쇠
  // 나래의 계정이 잠시 중지된 사이 다온이 방을 나가고, 관리자의 앱이 새 열쇠(2번)를 만듦(중지된 계정은 받는 사람에서 빠짐)
  await c.api('POST', `/api/rooms/${room}/leave`, {});
  await b.req('POST', `/api/rooms/${room}/messages`, { body: '다온이 나간 뒤 글(2번 열쇠)' });
  assert.deepEqual(db('SELECT version, user_id FROM room_keys WHERE room_id = ? AND version = 2', room).map((r) => r.user_id), [b.user.id]);
  // 관리자가 2번을 나래에게 건네기 전에 관리자의 2번 줄이 사라짐(관리자의 비밀번호 재설정과 같은 효과: 서버에 2번의 줄이 하나도 남지 않음)
  run('DELETE FROM room_keys WHERE room_id = ? AND version = 2', room);
  // 고치기 전: 서버가 지금 번호를 "남은 줄의 가장 큰 번호"(1)로 봐서, 나래의 새 글이 다온이 아는 1번 열쇠로 잠겼음
  assert.equal(roomVersion(room), 2); // 번호는 그대로 2
  const again = await login(client(), 'b@example.com', b.password);
  const sent = (await again.req('POST', `/api/rooms/${room}/messages`, { body: '번호가 되돌아가지 않은 뒤 나래가 쓴 글' })).messages[0];
  const row = db('SELECT body, key_version FROM messages WHERE id = ?', sent.id)[0];
  assert.equal(row.key_version, 3); // 2번을 다시 쓰지도, 1번으로 돌아가지도 않고 새 번호
  assert.throws(() => e2ee.decryptText(leaked, row.body, { roomId: room, kind: 'msg.chat', keyVersion: row.key_version }), { code: 'decrypt_failed' });
  // 3번은 나래가 가진 1번과 이어져 있어, 1번을 가진 관리자의 앱이 받아들임
  await b.vault.sync();
  assert.equal((await b.req('GET', `/api/rooms/${room}/messages/${sent.id}`)).message.body, '번호가 되돌아가지 않은 뒤 나래가 쓴 글');
  // 계정이 중지될 때 나래의 예전 로그인은 끝났습니다. 뒤의 시험은 새로 로그인한 앱을 씁니다.
  b.vault.lock();
  P.b = again;
});

test('중간 5: 같은 방 안에서 잠긴 글을 맞바꾸거나 베껴 넣으면 "열 수 없는 글"이 됨(글쓴이가 바뀌어 보이지 않음)', async () => {
  const { c } = P;
  await P.admin.api('POST', `/api/admin/users/${P.b.user.id}`, { status: 'active' });
  const b = await login(client(), 'b@example.com', P.b.password);
  P.b = b;
  const mine = (await b.req('POST', `/api/rooms/${T.room}/messages`, { body: '나래: 이 계약은 반대합니다' })).messages[0];
  const yours = (await c.req('POST', `/api/rooms/${T.room}/messages`, { body: '다온: 이 계약에 찬성합니다' })).messages[0];
  const body = (id) => db('SELECT body FROM messages WHERE id = ?', id)[0].body;
  const [bodyMine, bodyYours] = [body(mine.id), body(yours.id)];
  const view = async (who, id) => { const m = (await who.req('GET', `/api/rooms/${T.room}/messages/${id}`)).message; return [m.authorName, m.body, m.locked || '']; };
  // 같은 방·같은 종류·같은 열쇠 번호라 고치기 전에는 맞바꿔도 풀렸고, 나래가 찬성하고 다온이 반대한 것처럼 보였음
  run('UPDATE messages SET body = ? WHERE id = ?', bodyYours, mine.id);
  run('UPDATE messages SET body = ? WHERE id = ?', bodyMine, yours.id);
  for (const who of [b, c]) {
    assert.deepEqual(await view(who, mine.id), ['나래', '', 'failed']);
    assert.deepEqual(await view(who, yours.id), ['다온', '', 'failed']);
  }
  run('UPDATE messages SET body = ? WHERE id = ?', bodyMine, mine.id);
  run('UPDATE messages SET body = ? WHERE id = ?', bodyYours, yours.id);
  assert.deepEqual(await view(c, mine.id), ['나래', '나래: 이 계약은 반대합니다', '']);
  // 같은 사람의 글을 다른 자리에 베껴 넣음(같은 글 식별자가 한 방에 두 번): 뒤의 것은 열 수 없는 글
  const copy = Number(run("INSERT INTO messages (room_id, kind, author_id, body, key_version, meta, created_at) SELECT room_id, kind, author_id, body, key_version, '{}', ? FROM messages WHERE id = ?", now(), mine.id).lastInsertRowid);
  const snap = await c.req('GET', `/api/rooms/${T.room}`);
  assert.deepEqual(snap.messages.filter((m) => [mine.id, copy].includes(m.id)).map((m) => [m.id, m.body, m.locked || '']), [[mine.id, '나래: 이 계약은 반대합니다', ''], [copy, '', 'failed']]);
  run('DELETE FROM messages WHERE id = ?', copy);
  // 글을 고치면 같은 식별자에 고친 횟수만 올라가고, 그대로 열림
  await b.req('PATCH', `/api/rooms/${T.room}/messages/${mine.id}`, { body: '나래: 이 계약은 조건부로 찬성합니다' });
  assert.deepEqual(await view(c, mine.id), ['나래', '나래: 이 계약은 조건부로 찬성합니다', '']);
  const key = b.vault.roomKeys.get(T.room).get(roomVersion(T.room));
  const inside = JSON.parse(e2ee.decryptText(key, body(mine.id), { roomId: T.room, kind: 'msg.chat', keyVersion: roomVersion(T.room) }));
  assert.deepEqual([inside.by, inside.rev, typeof inside.mid], [b.user.id, 1, 'string']);
  // 서버가 평문 meta 에 제목·조사한 곳을 적어 넣어도 화면으로 가지 않음(잠긴 덩어리에서 나온 값만 씀)
  run("UPDATE messages SET meta = ? WHERE id = ?", JSON.stringify({ title: '서버가 지어낸 제목', sources: '서버가 지어낸 출처', note: '서버가 지어낸 메모' }), mine.id);
  const opened = (await c.req('GET', `/api/rooms/${T.room}/messages/${mine.id}`)).message;
  assert.deepEqual([opened.meta.title, opened.meta.sources, opened.meta.note], [undefined, undefined, undefined]);
});

test('중간 8: 낮은 차수의 공개 열쇠를 가진 참여자가 있어도 새 열쇠 만들기가 멈추지 않고, 나머지 참여자는 받음', async () => {
  const { admin, c } = P;
  await admin.api('POST', `/api/admin/users/${P.b.user.id}`, { status: 'active' });
  const b = await login(client(), 'b@example.com', P.b.password);
  P.b = b;
  const z = await signup('z', '영');
  const room = (await b.req('POST', '/api/rooms', { title: '넷이 쓰는 방', visibility: 'private', role: '', ai: 'none', invite: [{ userId: admin.user.id }, { userId: b.user.id }, { userId: c.user.id }, { userId: z.user.id }] })).room.id;
  await syncAll(b, c, z);
  // 영의 공개 열쇠가 0(낮은 차수의 점)으로 바뀜. 가입·재설정으로는 서버가 받지 않으므로(서버 시험) DB 를 직접 고친 경우
  assert.equal(e2ee.isPublicKey(Buffer.alloc(32).toString('base64url')), false);
  assert.throws(() => e2ee.sealKey(e2ee.newKey(), Buffer.alloc(32).toString('base64url'), 'room:1:v1'));
  run('UPDATE users SET public_key = ? WHERE id = ?', Buffer.alloc(32).toString('base64url'), z.user.id);
  // 다온이 방을 나가 열쇠를 바꿔야 함. 고치기 전에는 영의 열쇠로 잠그다 실패해 새 열쇠가 끝내 만들어지지 않았음
  await c.api('POST', `/api/rooms/${room}/leave`, {});
  await b.req('POST', `/api/rooms/${room}/messages`, { body: '다온이 나간 뒤 글' });
  assert.equal(roomVersion(room), 2);
  // 전체 워크스페이스에서는 회사와 상관없이 보여 앱 관리자(공개 메일)도 초대되어 열쇠를 받음. 영(낮은 차수의 열쇠)만 받지 못함
  assert.deepEqual(db('SELECT user_id FROM room_keys WHERE room_id = ? AND version = 2 ORDER BY user_id', room).map((r) => r.user_id), [admin.user.id, b.user.id].sort((x, y) => x - y));
  await b.vault.sync();
  assert.equal(chats(await b.req('GET', `/api/rooms/${room}`)).at(-1), '나래: 다온이 나간 뒤 글');
  run('UPDATE users SET public_key = ? WHERE id = ?', z.vault.me.publicKey, z.user.id);
});

test('열쇠 기억: 서버가 바꿔 친 기억은 풀리지 않고, 빈 기억으로 조용히 시작하지 않음(사람이 새로 만들기 전에는 받지도 건네지도 않음)', async () => {
  const { c } = P;
  await P.admin.api('POST', `/api/admin/users/${P.b.user.id}`, { status: 'active' });
  const b = await login(client(), 'b@example.com', P.b.password);
  P.b = b;
  const mine = db('SELECT version, blob FROM key_trust WHERE user_id = ?', b.user.id)[0];
  assert.ok(mine.version >= 1);
  // 서버에 있는 것은 잠긴 값뿐: 다른 사람의 공개 열쇠도, 방 번호도 그대로 보이지 않음
  assert.ok(!mine.blob.includes(c.vault.me.publicKey));
  // 다른 사람의 기억으로 바꿔 치기(모양은 맞음)
  run('UPDATE key_trust SET blob = (SELECT blob FROM key_trust WHERE user_id = ?) WHERE user_id = ?', c.user.id, b.user.id);
  const fresh = client();
  await login(fresh, 'b@example.com', b.password);
  assert.deepEqual(fresh.events, ['trust-broken']);
  assert.equal(fresh.vault.trustBroken, true);
  assert.equal(fresh.vault.roomKeys.size + fresh.vault.spaceKeys.size, 0); // 서버가 주는 열쇠를 처음 본 값으로 믿고 받지 않음
  assert.equal(fresh.vault.roomState(T.room), 'waiting');
  await assert.rejects(fresh.req('POST', `/api/rooms/${T.room}/messages`, { body: '보내지 않는 글' }), { code: 'key_waiting' });
  assert.equal(db('SELECT blob FROM key_trust WHERE user_id = ?', b.user.id)[0].blob, db('SELECT blob FROM key_trust WHERE user_id = ?', c.user.id)[0].blob); // 덮어쓰지도 않음
  // 사람이 "새로 만들기"를 고르면: 빈 기억으로 시작해 서버의 값을 덮어쓰고, 처음부터 다시 받음
  assert.equal(fresh.vault.resetTrust(), true);
  await syncAll(fresh, c);
  for (const ask of [...c.asks, ...fresh.asks].filter((item) => item.userId === fresh.user.id && item.reason === 'new')) (c.asks.includes(ask) ? c.vault : fresh.vault).answer(ask.id, 'grant');
  await syncAll(fresh, c);
  assert.equal(fresh.vault.trustBroken, false);
  assert.equal(fresh.vault.roomState(T.room), 'ready');
  const stored = db('SELECT version, blob FROM key_trust WHERE user_id = ?', b.user.id)[0];
  assert.ok(e2ee.openTrust(fresh.vault.me.privateKey, b.user.id, stored.version, stored.blob).acc[`r:${T.room}`]);
  fresh.vault.lock();
  // 이미 기억을 읽어 둔 앱은 서버의 값이 바뀌어도 자기 기억을 쓰고, 서버의 값을 다시 덮어씀
  run("UPDATE key_trust SET blob = ? WHERE user_id = ?", `v1.${'A'.repeat(16)}.${'A'.repeat(40)}`, c.user.id);
  run('UPDATE key_trust SET version = version + 1 WHERE user_id = ?', c.user.id);
  const known = Object.keys(c.vault.trust.users).length;
  await c.vault.sync();
  assert.equal(c.vault.trustBroken, false);
  assert.equal(Object.keys(c.vault.trust.users).length, known);
  const repaired = db('SELECT version, blob FROM key_trust WHERE user_id = ?', c.user.id)[0];
  assert.equal(Object.keys(e2ee.openTrust(c.vault.me.privateKey, c.user.id, repaired.version, repaired.blob).users).length, known);
  await b.vault.sync();
});

test('낮음 4: 서버가 터무니없이 큰 열쇠 번호나 목록을 줘도 앱이 멈추지 않음', async () => {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const huge = { spaceId: 1, isDefault: true, version: Number.MAX_SAFE_INTEGER, stale: false, members: [1], keys: Array.from({ length: 50000 }, (x, i) => ({ version: i + 1, wrapped: 'v1.a.b.c', by: 1, sig: 'x', prev: 0, proof: '' })) };
  const posted = [];
  const vault = new KeyVault({
    api: async (method, path, body) => {
      if (method === 'GET' && /^\/api\/keys(\?|$)/.test(path)) return { spaces: [huge], rooms: [{ roomId: 5, spaceId: 1, visibility: 'private', joined: true, version: 2 ** 40, stale: false, members: [1], keys: [], shared: [] }], requests: [], waiting: [], trust: null };
      posted.push([method, path, body]);
      if (path === '/api/keys/requests') return { pending: true, missing: [], review: false };
      return { version: 1 };
    },
    delayMs: 0, jitterMs: 0,
  });
  vault.on('problem', () => {});
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  const started = Date.now();
  await vault.sync();
  assert.ok(Date.now() - started < 5000, `맞추는 데 ${Date.now() - started}ms`);
  // 범위를 벗어난 번호는 최초 생성 상태(0)와 구분해 열쇠 발급·재요청도 하지 않습니다.
  assert.deepEqual([vault.spaces.get(1).version, vault.rooms.get(5).version], [null, null]);
  assert.deepEqual(posted.filter(([, path]) => path !== '/api/keys/trust'), []);
  assert.equal(vault.roomState(5), 'waiting');
  vault.lock();
});

test('낮음 1: 방 서버가 알려 준 비밀번호 계산 세기가 앱의 기본 세기보다 낮으면 로그인하지 않음', async () => {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push(path);
    if (path === '/api/prelogin') return { kdfSalt: e2ee.newSalt(), kdfN: e2ee.KDF_MIN_N }; // 서버(나 중간에서 응답을 바꾸는 사람)가 세기를 낮춰 줌
    throw new Error(`불리면 안 됨: ${path} ${JSON.stringify(body)}`);
  };
  await assert.rejects(account.login(api, { email: 'a@example.com', password: 'my-password-1234' }), { code: 'weak_kdf' });
  await assert.rejects(account.finishReset(api, { email: 'a@example.com', tempPassword: 'temp-password-1', newPassword: 'my-password-1234' }), { code: 'weak_kdf' });
  await assert.rejects(account.passwordChange(api, { email: 'a@example.com', currentPassword: 'my-password-1234', newPassword: 'my-password-5678', privateKey: e2ee.generateKeyPair().privateKey, signKey: e2ee.generateSignKeyPair().signKey }), { code: 'weak_kdf' });
  assert.deepEqual([...new Set(calls)], ['/api/prelogin']); // 약한 세기로 계산한 로그인용 값이 서버로 나가지 않음
  for (const kdfN of [undefined, '131072', e2ee.KDF_N - 1]) {
    await assert.rejects(account.login(async () => ({ kdfSalt: e2ee.newSalt(), kdfN }), { email: 'a@example.com', password: 'my-password-1234' }), { code: 'weak_kdf' });
  }
});
