// 비밀번호 재설정 뒤 복구(종단간 암호화 3단계, docs/e2ee-design.md 4절 "비밀번호를 잊었을 때"·9절)
// 재설정하면 서버는 그 사람의 로그인을 모두 끝내고, 새 비밀번호를 정할 때 예전 공개 열쇠로 잠긴 그 사람 몫의 열쇠를 지웁니다.
// 지난 대화는 열쇠를 가진 다른 구성원이 화면에서 확인(승인)하고, 그 앱이 새 공개 열쇠로 다시 잠가 건네줄 때 돌아옵니다.
// 자동으로는 건네지 않습니다(관리자가 재설정한 뒤 임시 비밀번호로 본인 대신 들어와 열쇠를 받는 길을 막음). 서버는 아무것도 풀지 않습니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
before(async () => {
  // 회사 fixture(a)는 내부 도메인, 재설정 대상(b)은 공개 메일 계정으로 분리합니다.
  // 앱 관리자의 임시 비밀번호 재설정은 회사 계정에 허용하지 않는 정책을 검증합니다.
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(() => srv.close());

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const call = appClient(rawCall);
const db = (sql, ...args) => srv.db.prepare(sql).all(...args);
const P = {};
const T = {};
const chats = (snap) => snap.messages.filter((m) => m.kind === 'chat').map((m) => [m.body, m.locked || '']);

test('준비: 두 사람이 비공개 방에서 이야기하고, 나래는 혼자만 있는 방에도 글을 씀', async () => {
  for (const [key, name, email] of [['a', '가온', 'a@company.test'], ['b', '나래', 'b@gmail.com']]) {
    const made = await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
    if (key !== 'a') await call('POST', `/api/admin/users/${made.user.id}`, { status: 'active', orgAdmin: false }, P.a.token);
    const out = await call('POST', '/api/login', { email, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  // 서로 다른 회사/공개 메일 경계에서는 정확한 이메일 조회가 명시적 초대 권한을 만듭니다.
  await call('GET', '/api/users?q=b@gmail.com', null, P.a.token);
  T.shared = (await call('POST', '/api/rooms', { title: '계약 방', visibility: 'private', role: '기획', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
  await call('POST', `/api/rooms/${T.shared}/messages`, { body: '재설정 전에 가온이 쓴 글' }, P.a.token);
  await call('POST', `/api/rooms/${T.shared}/messages`, { body: '재설정 전에 나래가 쓴 글' }, P.b.token);
  T.solo = (await call('POST', '/api/rooms', { title: '나래의 메모', visibility: 'private', role: '개발', ai: 'none' }, P.b.token)).room.id;
  await call('POST', `/api/rooms/${T.solo}/messages`, { body: '혼자만 있던 방의 메모' }, P.b.token);
  assert.deepEqual(chats(await call('GET', `/api/rooms/${T.shared}`, null, P.b.token)), [['재설정 전에 가온이 쓴 글', ''], ['재설정 전에 나래가 쓴 글', '']]);
});

test('재설정: 로그인이 모두 끝나고, 새 비밀번호를 정하면 예전 공개 열쇠로 잠긴 내 몫의 열쇠가 서버에서 지워짐', async () => {
  const before = db('SELECT public_key FROM users WHERE id = ?', P.b.id)[0].public_key;
  assert.ok(db('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ?', P.b.id)[0].n >= 2);
  const reset = await call('POST', `/api/admin/users/${P.b.id}/reset-password`, {}, P.a.token);
  // 다른 Mac 에 남아 있던 로그인(토큰)은 더 쓸 수 없음 → 그 Mac 의 앱은 저장해 둔 열쇠를 지우고 로그인 화면으로 감(앱 시험 recovery.test.mjs)
  assert.equal((await rawCall('GET', '/api/me', null, P.b.token)).status, 401);
  assert.equal((await rawCall('GET', '/api/keys', null, P.b.token)).status, 401);
  // 재설정만 한 때에는 아직 열쇠가 남아 있음(새 비밀번호를 정하기 전까지는 누가 재설정했는지 본인이 확인할 수 있어야 하므로 지우지 않음)
  assert.ok(db('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ?', P.b.id)[0].n >= 2);
  const done = await call('POST', '/api/password/reset-finish', { email: 'b@gmail.com', tempPassword: reset.tempPassword, newPassword: 'new-password-test-2' });
  assert.ok(done.token);
  P.b = { id: P.b.id, token: done.token };
  assert.notEqual(db('SELECT public_key FROM users WHERE id = ?', P.b.id)[0].public_key, before);
  // 서버에 남은 내 몫의 열쇠는 새 열쇠 쌍으로 만든 것뿐(혼자만 있던 방에 앱이 새로 만든 열쇠). 다른 구성원이 있는 방의 열쇠는 요청으로 남음
  assert.deepEqual(db('SELECT room_id FROM room_keys WHERE user_id = ?', P.b.id).map((r) => r.room_id), [T.solo]);
  assert.equal(db('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?', P.b.id)[0].n, 0);
  assert.ok(db("SELECT 1 FROM key_requests WHERE kind = 'room' AND target_id = ? AND user_id = ?", T.shared, P.b.id).length === 1);
});

test('복구: 일반 구성원의 승인만으로는 검증되지 않은 교체 열쇠를 건네지 않음', async () => {
  // 가온의 앱이 아직 접속하지 않음: 글은 잠긴 채로 오고, 나래의 앱은 풀지 못함
  const waiting = await call.content(P.b.token).request('GET', `/api/rooms/${T.shared}`);
  assert.equal(waiting.keyState, 'waiting');
  assert.deepEqual(chats(waiting), [['', 'waiting'], ['', 'waiting']]);
  // 가온의 앱이 접속해 열쇠를 맞춰도 건네지 않음: 나래의 열쇠가 가온이 기억해 둔 것과 다르므로 가온의 화면에 확인이 뜸
  // (재설정한 관리자가 임시 비밀번호로 본인 대신 여기까지 왔을 수 있으므로, 사람이 본인에게 확인한 뒤에 건넴)
  await call.syncAll();
  assert.equal((await call.content(P.b.token).request('GET', `/api/rooms/${T.shared}`)).keyState, 'waiting');
  assert.equal(db('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?', T.shared, P.b.id)[0].n, 0);
  assert.equal(db('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?', P.b.id)[0].n, 0);
  const asks = call.asks.filter((x) => x.token === P.a.token && x.userId === P.b.id);
  assert.deepEqual(asks.map((x) => [x.type, x.reason, x.kind, x.name]).sort(), [['grant', 'changed', 'room', '나래'], ['grant', 'changed', 'space', '나래']]);
  // 서버의 요청에는 "사람의 확인을 기다리는 중" 표시가 붙어, 나래의 화면이 누구를 기다리는지 안내함
  assert.deepEqual(await call.keys(P.b.token).waitingFor(T.shared), { scope: 'room', making: false, names: ['가온'], review: true });
  // 가온이 거절하면 같은 열쇠로는 다시 묻지 않고, 열쇠도 가지 않음
  const roomAsk = asks.find((x) => x.kind === 'room');
  call.keys(P.a.token).answer(roomAsk.id, 'deny');
  await call.syncAll();
  assert.equal(db('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?', T.shared, P.b.id)[0].n, 0);
  assert.equal(call.asks.filter((x) => x.token === P.a.token && x.userId === P.b.id && x.kind === 'room').length, 1);
  // 가온이 공간 열쇠 요청을 승인해도, 교체 증명이 없는 새 열쇠는 건네지 않음.
  call.keys(P.a.token).answer(asks.find((x) => x.kind === 'space').id, 'grant');
  await call.syncAll();
  assert.equal(db('SELECT COUNT(*) AS n FROM space_keys WHERE user_id = ?', P.b.id)[0].n, 0);
  assert.equal((await call.content(P.b.token).request('GET', `/api/rooms/${T.shared}`)).keyState, 'waiting');
  assert.equal(db("SELECT COUNT(*) AS n FROM key_requests WHERE kind = 'room' AND target_id = ? AND user_id = ?", T.shared, P.b.id)[0].n, 1);
  assert.ok(!JSON.stringify(db('SELECT body FROM messages WHERE room_id = ?', T.shared)).includes('재설정 전에'));
});

test('혼자만 있던 방: 지난 글은 되살릴 수 없고(열 수 없는 글), 새 번호의 새 열쇠로 새 글은 쓸 수 있음', async () => {
  // 서버에 그 방의 열쇠 줄이 하나도 남지 않았지만 번호는 되돌아가지 않음: 새 열쇠는 2번(1번을 다시 쓰지 않음)
  assert.equal(db('SELECT key_version FROM rooms WHERE id = ?', T.solo)[0].key_version, 2);
  assert.deepEqual(db('SELECT version, user_id FROM room_keys WHERE room_id = ?', T.solo).map((r) => [r.version, r.user_id]), [[2, P.b.id]]);
  const solo = await call('GET', `/api/rooms/${T.solo}`, null, P.b.token);
  assert.equal(solo.keyState, 'ready');
  assert.deepEqual(chats(solo), [['', 'failed']]); // 1번 열쇠는 어디에도 없음: 기다리는 중이 아니라 열 수 없는 글. 몇 번을 맞춰도 그대로
  await call.syncAll();
  assert.deepEqual(chats(await call('GET', `/api/rooms/${T.solo}`, null, P.b.token)), [['', 'failed']]);
  const again = await call('POST', `/api/rooms/${T.solo}/messages`, { body: '재설정 뒤의 새 메모' }, P.b.token);
  assert.equal(again.messages[0].body, '재설정 뒤의 새 메모');
  assert.equal(db('SELECT key_version FROM messages WHERE id = ?', again.messages[0].id)[0].key_version, 2);
  assert.deepEqual(chats(await call('GET', `/api/rooms/${T.solo}`, null, P.b.token)), [['', 'failed'], ['재설정 뒤의 새 메모', '']]);
});
