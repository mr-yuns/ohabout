// 팀 공간 시험: 기존 DB 옮기기, 공간별로 나뉘는 방·사람·접속·찾기, 비구성원 차단, 공간 관리자 권한, 1:1 대화, 공간 지우기
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient, e2ee, fileTransport, TEST_KDF_N } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const S = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false, presenceAwayMs: 0, presencePerMin: 1000 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  // 플랫폼 관리자, 회사 관리자, 회사 구성원, 외부인
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '플랫폼 관리자', password: 'password-test-1' });
  await call('POST', '/api/signup', { email: 'back@example.com', name: '회사 관리자', password: 'password-test-2' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.admin)).users.filter((u) => u.status === 'pending' && u.email === 'back@example.com')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: true }, T.admin);
  await call('POST', '/api/signup', { email: 'pub@example.com', name: '한퍼블', password: 'password-test-2' });
  await call('POST', '/api/signup', { email: 'out@gmail.com', name: '외부인', password: 'password-test-2' });
  for (const k of ['back', 'pub', 'out']) T[k] = (await call('POST', '/api/login', { email: `${k}@${k === 'out' ? 'gmail.com' : 'example.com'}`, password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/org/pending', null, T.back)).users) {
    const approved = await rawCall('PATCH', `/api/org/users/${u.id}`, { status: 'active' }, T.back);
    assert.equal(approved.status, 200, JSON.stringify(approved));
  }
  for (const u of (await call('GET', '/api/admin/users', null, T.admin)).users.filter((u) => u.status === 'pending')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: false }, T.admin);
  const pubLogin = await call('POST', '/api/login', { email: 'pub@example.com', password: 'password-test-2' });
  assert.equal(pubLogin.status, 200, JSON.stringify(pubLogin));
  T.pub = pubLogin.token;
  T.out = (await call('POST', '/api/login', { email: 'out@gmail.com', password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
  ID.out = srv.db.prepare('SELECT id FROM users WHERE email = ?').get('out@gmail.com').id;
  S.all = (await call('GET', '/api/spaces', null, T.admin)).spaces[0].id;
});
after(() => srv.close());

// 앱이 하듯 비밀번호를 로그인용 값으로 바꿔 보냅니다(support/client.js).
const call = appClient(rawCall, { files: fileTransport(() => base) });
async function rawCall(method, path, body, token, at = base) {
  const res = await fetch(at + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token, viewing) => new Promise((resolve) => {
  // 앱처럼 주소에 토큰을 싣지 않고 붙은 뒤 첫 메시지로 인증합니다(주소에 토큰을 실은 연결은 서버가 받지 않음). hello 가 오면 연결된 것입니다.
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') { if (viewing) s.send(JSON.stringify({ type: 'view', roomId: viewing })); resolve(s); }
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rooms = async (token) => (await call('GET', '/api/rooms', null, token)).rooms;
const spaces = async (token) => (await call('GET', '/api/spaces', null, token)).spaces;
// 앱이 하듯 파일을 새 열쇠로 잠가 올립니다(이름·종류는 서버로 가지 않고, 붙인 글 안에 잠겨 들어감).
const upload = (token, roomId, name, text) => call.content(token).uploadFile(roomId, Buffer.from(text), { name, mime: 'text/plain' });

test('기존 DB 옮기기: 공간이 없던 DB 를 열면 전체 공간이 생기고 사용자·방·1:1 대화가 모두 그 안에 들어감', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-old-'));
  const path = join(dir, 'rooms.db');
  // 팀 공간이 들어가기 전 모양의 DB 를 직접 만듭니다(spaces 표도, rooms.space_id 도 없음).
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta VALUES ('schema_version', '2');
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
      login_hash TEXT NOT NULL, kdf_salt TEXT NOT NULL, kdf_n INTEGER NOT NULL, public_key TEXT NOT NULL, enc_private_key TEXT NOT NULL, sign_public_key TEXT NOT NULL, enc_sign_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
      must_change INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE rooms (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'discussion',
      visibility TEXT NOT NULL DEFAULT 'public', stage TEXT, archived INTEGER NOT NULL DEFAULT 0, created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, dm_key TEXT);
    CREATE TABLE members (room_id INTEGER NOT NULL REFERENCES rooms(id), user_id INTEGER NOT NULL REFERENCES users(id), role TEXT NOT NULL DEFAULT '',
      ai TEXT NOT NULL DEFAULT 'none', ai_status TEXT NOT NULL DEFAULT 'offline', last_read_id INTEGER NOT NULL DEFAULT 0, joined_at TEXT NOT NULL,
      PRIMARY KEY (room_id, user_id));
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id INTEGER NOT NULL REFERENCES rooms(id), kind TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES users(id), author_is_ai INTEGER NOT NULL DEFAULT 0, author_role TEXT, target_user_id INTEGER, parent_id INTEGER,
      body TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', deleted INTEGER NOT NULL DEFAULT 0, edited_at TEXT, created_at TEXT NOT NULL);
  `);
  const t = '2026-01-01T00:00:00.000Z';
  // 계정은 앱이 가입할 때 올리는 값 그대로 넣습니다(로그인용 값의 해시, 소금값·세기, 공개 열쇠 두 개, 잠긴 개인 열쇠 두 개).
  const addUser = old.prepare('INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const [email, name, status, admin] of [['a@example.com', '가', 'active', 1], ['b@example.com', '나', 'active', 0], ['c@example.com', '다', 'pending', 0]]) {
    const up = (await e2ee.passwordBundle('password-test-1', { N: TEST_KDF_N })).upload;
    addUser.run(email, name, `sha256:${crypto.createHash('sha256').update(up.loginKey).digest('hex')}`, up.kdfSalt, up.kdfN, up.publicKey, up.encPrivateKey, up.signPublicKey, up.encSignKey, status, admin, t);
  }
  old.exec(`
    INSERT INTO rooms (title, visibility, created_by, created_at, updated_at) VALUES ('예전 공개 방', 'public', 1, '${t}', '${t}');
    INSERT INTO rooms (title, visibility, created_by, created_at, updated_at) VALUES ('예전 비공개 방', 'private', 1, '${t}', '${t}');
    INSERT INTO rooms (title, kind, visibility, created_by, created_at, updated_at, dm_key) VALUES ('', 'dm', 'private', 1, '${t}', '${t}', '1:2');
    INSERT INTO members (room_id, user_id, joined_at) VALUES (1, 1, '${t}'), (2, 1, '${t}'), (3, 1, '${t}'), (3, 2, '${t}');
  `);
  old.close();

  const open = async () => {
    const s = createRoomServer({ dbPath: path, rateLimit: false });
    await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
    return s;
  };
  let s = await open();
  let at = `http://127.0.0.1:${s.server.address().port}`;
  const a = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' }, null, at)).token;
  const b = (await call('POST', '/api/login', { email: 'b@example.com', password: 'password-test-1' }, null, at)).token;
  const mine = (await call('GET', '/api/spaces', null, a, at)).spaces;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].name, '전체 워크스페이스');
  assert.equal(mine[0].isDefault, true);
  assert.deepEqual(mine[0].memberIds.sort(), [1, 2]); // 승인 대기 중인 사람은 세지 않음(표에는 들어가 있음)
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM space_members').get().n, 3);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM rooms WHERE space_id IS NULL').get().n, 0);
  // 방·글·1:1 대화가 그대로 보임
  const listA = (await call('GET', '/api/rooms', null, a, at)).rooms;
  assert.deepEqual(listA.map((r) => r.title).sort(), ['나', '예전 공개 방', '예전 비공개 방']);
  assert.ok(listA.every((r) => r.spaceId === mine[0].id));
  const listB = (await call('GET', '/api/rooms', null, b, at)).rooms;
  assert.deepEqual(listB.map((r) => r.title).sort(), ['가']); // 예전 공개 방도 구성원이 아니면 목록에 없음(초대 전용으로 바뀜)
  assert.equal(s.db.prepare('SELECT visibility FROM rooms WHERE id = 1').get().visibility, 'private');
  // 옮긴 방에서 글을 쓰고 읽을 수 있음(글 표는 내용을 잠그는 새 모양으로 다시 만들어짐).
  // 열쇠가 하나도 없던 DB 라 먼저 접속한 가의 앱이 열쇠를 만들고, 나에게는 가가 화면에서 확인한 뒤에 건넵니다(가는 나에게 열쇠를 건넨 적이 없음).
  call.approve = 'grant';
  await call.syncAll();
  await call('POST', '/api/rooms/1/join', { ai: 'none' }, b, at);
  await call('POST', '/api/rooms/1/messages', { body: '옮긴 뒤에 쓴 글' }, a, at);
  await call('POST', '/api/rooms/3/messages', { body: '옮긴 뒤의 1:1 글' }, a, at);
  assert.equal((await call('GET', '/api/rooms/1', null, b, at)).messages.at(-1).body, '옮긴 뒤에 쓴 글');
  assert.equal((await call('GET', '/api/rooms/3', null, b, at)).messages.at(-1).body, '옮긴 뒤의 1:1 글');
  call.approve = null;
  await s.close();
  // 다시 열어도 전체 공간은 하나이고, 구성원도 그대로
  s = await open();
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM spaces').get().n, 1);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM space_members').get().n, 3);
  await s.close();
});

test('전체 공간: 가입한 사람 모두가 들어 있고, 고치거나 지우거나 나갈 수 없음. 새 가입자는 전체 공간에만', async () => {
  for (const k of ['admin', 'back', 'pub']) {
    const listResponse = await call('GET', '/api/spaces', null, T[k]);
    assert.ok(listResponse.spaces, `${k}: token=${String(T[k]).slice(0, 12)} ${JSON.stringify(listResponse)}`);
    const list = listResponse.spaces;
    assert.equal(list.length, 1);
    assert.equal(list[0].name, '전체 워크스페이스');
    assert.equal(list[0].canManage, false);
    assert.equal(list[0].memberCount, 4); // 회사와 상관없이 가입한 사람 모두
  }
  assert.equal((await spaces(T.out))[0].memberCount, 4);
  assert.equal((await call('PATCH', `/api/spaces/${S.all}`, { name: '바꾼 이름' }, T.admin)).error.code, 'default_space');
  assert.equal((await call('POST', `/api/spaces/${S.all}/delete`, { confirm: true }, T.admin)).error.code, 'default_space');
  assert.equal((await call('DELETE', `/api/spaces/${S.all}/members/${ID.back}`, null, T.back)).error.code, 'default_space');
  assert.equal((await call('DELETE', `/api/spaces/${S.all}/members/${ID.back}`, null, T.admin)).error.code, 'default_space');
  assert.equal((await call('POST', `/api/spaces/${S.all}/members`, { userId: ID.back }, T.admin)).error.code, 'default_space');

  await call('POST', '/api/signup', { email: 'new@example.com', name: '새사람', password: 'password-test-3' });
  const pending = (await call('GET', '/api/admin/users', null, T.admin)).users.find((u) => u.email === 'new@example.com');
  assert.equal((await spaces(T.back))[0].memberCount, 4); // 승인 전에는 세지 않음
  const freshApproval = await rawCall('PATCH', `/api/org/users/${pending.id}`, { status: 'active' }, T.back);
  assert.equal(freshApproval.status, 200, JSON.stringify(freshApproval));
  T.fresh = (await call('POST', '/api/login', { email: 'new@example.com', password: 'password-test-3' })).token;
  ID.fresh = pending.id;
  assert.deepEqual((await spaces(T.fresh)).map((s) => s.name), ['전체 워크스페이스']);
  assert.equal((await spaces(T.back))[0].memberCount, 5);
  // 설정 › 사용자 관리: 사용자마다 속한 공간이 보임
  const users = (await call('GET', '/api/admin/users', null, T.admin)).users;
  assert.deepEqual(users.find((u) => u.id === ID.fresh).spaces.map((s) => s.name), ['전체 워크스페이스']);
});

test('팀 공간 만들기: 회사 관리자만 회사 공간을 만들고, 비구성원은 공간이 있는지도 모름', async () => {
  assert.equal((await call('POST', '/api/spaces', { name: '플랫폼팀' }, T.out)).status, 403);
  assert.equal((await call('POST', '/api/spaces', { name: ' ' }, T.back)).error.code, 'bad_name');
  const sAdmin = await ws(T.back);
  const sBack = await ws(T.pub);
  const made = await call('POST', '/api/spaces', { name: '플랫폼팀', description: '플랫폼 개발' }, T.back);
  assert.equal(made.status, 200);
  S.team = made.space.id;
  assert.equal(made.space.isAdmin, true);
  assert.equal(made.space.canManage, true);
  assert.deepEqual(made.space.memberIds, [ID.back]);
  assert.equal((await call('POST', '/api/spaces', { name: '플랫폼팀' }, T.back)).error.code, 'space_exists');
  await wait(60);
  assert.ok(sAdmin.events.some((e) => e.type === 'spaces.changed' && e.spaceId === S.team));
  assert.ok(!sBack.events.some((e) => e.type === 'spaces.changed')); // 구성원이 아닌 사람에게는 알리지 않음
  assert.deepEqual((await spaces(T.back)).map((s) => s.name), ['전체 워크스페이스', '플랫폼팀']);
  assert.deepEqual((await spaces(T.admin)).map((s) => s.name), ['전체 워크스페이스']);
  for (const path of [`/api/spaces/${S.team}/members`, `/api/spaces/${S.team}/candidates?q=`, `/api/users?q=&spaceId=${S.team}`, `/api/online?spaceId=${S.team}`]) {
    assert.equal((await call('GET', path, null, T.pub)).status, 404, path);
  }
  assert.equal((await call('PATCH', `/api/spaces/${S.team}`, { name: '몰래' }, T.pub)).status, 404);
  assert.equal((await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.back }, T.pub)).status, 404);
  assert.equal((await call('GET', '/api/admin/spaces', null, T.pub)).status, 403);
  sAdmin.close(); sBack.close();
});

test('비구성원 차단: 팀 공간의 방·글·스레드·첨부·찾기·이벤트를 어떤 경로로도 볼 수 없음', async () => {
  const sBack = await ws(T.pub);
  const sAdmin = await ws(T.back);
  // 공간 구성원이 아닌 사람은 초대해도 들어가지 않고, 그 공간에 방을 만들 수도 없음
  const snap = await call('POST', '/api/rooms', { title: '플랫폼 공개 방', visibility: 'public', spaceId: S.team }, T.back);
  assert.equal(snap.room.spaceId, S.team);
  assert.deepEqual(snap.members.map((m) => m.userId), [ID.back]);
  T.teamRoom = snap.room.id;
  assert.equal((await call('POST', '/api/rooms', { title: '몰래 만든 방', spaceId: S.team }, T.pub)).error.code, 'bad_space'); // 없는 공간과 같은 답(400)
  assert.equal((await call('POST', `/api/rooms/${T.teamRoom}/members`, { userId: ID.pub }, T.pub)).error.code, 'no_room');
  const file = await upload(T.back, T.teamRoom, '설계.txt', '플랫폼 설계 비밀');
  const root = (await call('POST', `/api/rooms/${T.teamRoom}/messages`, { kind: 'chat', body: '플랫폼 배포 계획 공유해요', files: [file.id] }, T.back)).messages[0];
  await call('POST', `/api/rooms/${T.teamRoom}/messages`, { kind: 'chat', body: '플랫폼 댓글', threadId: root.id }, T.back);

  // 방 목록에 없음
  assert.ok((await rooms(T.back)).some((r) => r.id === T.teamRoom));
  assert.ok(!(await call('GET', '/api/rooms?archived=1', null, T.back)).rooms.some((r) => r.id === T.teamRoom));
  // 방을 직접 불러도 있는지조차 알 수 없음
  const R = `/api/rooms/${T.teamRoom}`;
  const tries = [
    ['GET', R], ['GET', `${R}?before=999999`], ['GET', `${R}/threads/${root.id}`], ['GET', `${R}/pins`],
    ['POST', `${R}/join`, { ai: 'none' }], ['POST', `${R}/messages`, { kind: 'chat', body: '들어왔어요' }],
    ['POST', `${R}/messages/${root.id}/reactions`, { emoji: '👍' }], ['PATCH', R, { title: '바꿈' }],
  ];
  for (const [method, path, body] of tries) {
    const r = await call(method, path, body, T.pub);
    assert.ok([403, 404].includes(r.status), `${method} ${path} → ${r.status}`);
    assert.ok(!JSON.stringify(r).includes('플랫폼'), `${method} ${path} 가 내용을 흘림`);
  }
  assert.equal((await call('GET', R, null, T.pub)).status, 404);
  assert.equal((await fetch(`${base}${R}/files/${file.id}`, { headers: { Authorization: `Bearer ${T.pub}` } })).status, 404);
  assert.equal((await fetch(`${base}${R}/files`, { method: 'POST', headers: { Authorization: `Bearer ${T.pub}`, 'Content-Type': 'application/octet-stream' }, body: 'x' })).status, 404);
  // 내 차례·방 목록 같은 모아 보기에도 그 공간의 글이 섞여 오지 않음(서버의 글 찾기는 없어짐)
  assert.ok(!JSON.stringify(await call('GET', '/api/my-turn', null, T.pub)).includes(`"roomId":${T.teamRoom}`));
  assert.ok((await rooms(T.back)).some((r) => r.id === T.teamRoom && r.last.body === '플랫폼 배포 계획 공유해요'));
  // 이벤트: 방을 "보는 중"으로 걸어도 새 글·입력 중·목록 변경이 오지 않음
  sBack.send(JSON.stringify({ type: 'view', roomId: T.teamRoom }));
  await wait(40);
  sBack.events.length = 0;
  await call('POST', `${R}/messages`, { kind: 'chat', body: '플랫폼 새 글' }, T.back);
  sAdmin.send(JSON.stringify({ type: 'typing', roomId: T.teamRoom }));
  await call('PATCH', R, { description: '플랫폼 설명 바꿈' }, T.back);
  await call('POST', '/api/rooms', { title: '플랫폼 둘째 방', visibility: 'public', spaceId: S.team }, T.back);
  await wait(80);
  assert.deepEqual(sBack.events.filter((e) => e.type !== 'presence'), []);
  sBack.close(); sAdmin.close();
});

test('구성원으로 넣으면 보임: 공간별 방 목록·사람 찾기·접속 중인 사람·찾기', async () => {
  const sBack = await ws(T.pub);
  const added = await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.pub }, T.back);
  assert.deepEqual(added.members.map((m) => m.id).sort(), [ID.back, ID.pub].sort());
  await wait(60);
  assert.ok(sBack.events.some((e) => e.type === 'notify' && e.kind === 'space_added' && e.spaceName === '플랫폼팀'));
  assert.ok(sBack.events.some((e) => e.type === 'spaces.changed' && e.spaceId === S.team));
  assert.ok(sBack.events.some((e) => e.type === 'rooms.changed'));
  assert.deepEqual((await spaces(T.back)).map((s) => s.name), ['전체 워크스페이스', '플랫폼팀']);
  // 여러 공간에 속한 사람의 방 목록: 두 공간의 방이 공간 번호와 함께 옴
  const everyone = await call('POST', '/api/rooms', { title: '모두의 방', visibility: 'public', spaceId: S.all }, T.pub);
  T.allRoom = everyone.room.id;
  // 공간에 들어와도 방은 초대받아야 보임(옛 앱이 공개로 만든 방도 같음)
  const list = await rooms(T.back);
  assert.ok(!list.some((r) => r.id === T.allRoom));
  assert.equal((await call('GET', `/api/rooms/${T.teamRoom}`, null, T.back)).status, 200);
  assert.ok(!(await rooms(T.pub)).some((r) => r.spaceId === S.team));
  // 구성원이 초대하면 방 목록에 공간 번호와 함께 오고, 글을 쓰고 이벤트를 받음
  assert.equal((await call('POST', `/api/rooms/${T.teamRoom}/members`, { userId: ID.pub }, T.back)).status, 200);
  assert.equal((await rooms(T.back)).find((r) => r.id === T.teamRoom).spaceId, S.team);
  assert.equal((await call('POST', `/api/rooms/${T.teamRoom}/join`, { ai: 'none' }, T.back)).me.userId, ID.back);
  sBack.events.length = 0;
  await call('POST', `/api/rooms/${T.teamRoom}/messages`, { kind: 'chat', body: '플랫폼 환영해요' }, T.back);
  await wait(60);
  assert.ok(sBack.events.some((e) => e.event === 'message.created' && e.roomId === T.teamRoom));
  // 사람 찾기·초대 대상은 그 공간 구성원 안에서만
  assert.deepEqual((await call('GET', `/api/users?q=&spaceId=${S.team}`, null, T.back)).users.map((u) => u.id).sort(), [ID.back, ID.pub].sort());
  assert.equal((await call('GET', `/api/users?q=&spaceId=${S.all}`, null, T.back)).users.length, 5); // 전체 워크스페이스는 외부 메일 사람까지 모두
  assert.equal((await call('POST', `/api/rooms/${T.teamRoom}/members`, { userId: ID.pub }, T.back)).status, 200);
  assert.equal((await call('POST', `/api/rooms/${T.teamRoom}/messages`, { kind: 'question', body: '질문', targetUserId: ID.pub }, T.back)).status, 200);
  // 접속 중인 사람: 그 공간 구성원만
  const sPub = await ws(T.pub);
  await wait(40);
  const onTeam = await call('GET', `/api/online?spaceId=${S.team}`, null, T.back);
  assert.deepEqual(onTeam.users.map((u) => u.id), [ID.pub]);
  assert.equal(onTeam.total, 2);
  const onAll = await call('GET', `/api/online?spaceId=${S.all}`, null, T.back);
  assert.deepEqual(onAll.users.map((u) => u.id).sort(), [ID.pub].sort());
  assert.equal(onAll.total, 5);
  // all=1: 내가 속한 모든 워크스페이스를 합쳐서 셈(화면의 "전체 워크스페이스" 보기는 모든 워크스페이스의 채널을 함께 보여 줌, 2026-12-16)
  const onMine = await call('GET', '/api/online?all=1', null, T.back);
  assert.deepEqual(onMine.users.map((u) => u.id), [ID.pub]);
  assert.equal(onMine.total, 5);
  assert.deepEqual((await call('GET', '/api/online?all=1&presence=1', null, T.back)).users.map((u) => u.id), [ID.pub]);
  // 두 공간의 방에 쓴 글이 각 방의 마지막 글로 보임(다른 구성원의 앱이 풀어서). 초대받으면 그 전의 글도 보임(이전 대화 보이기, 기본 켬)
  await call('POST', `/api/rooms/${T.allRoom}/messages`, { kind: 'chat', body: '들어오기 전의 인사' }, T.pub);
  assert.equal((await rooms(T.back)).find((r) => r.id === T.allRoom), undefined);
  await call('POST', `/api/rooms/${T.allRoom}/members`, { userId: ID.back }, T.pub);
  await call('POST', `/api/rooms/${T.allRoom}/join`, { ai: 'none' }, T.back);
  assert.equal((await rooms(T.back)).find((r) => r.id === T.allRoom).last.body, '들어오기 전의 인사');
  await call('POST', `/api/rooms/${T.allRoom}/messages`, { kind: 'chat', body: '환영 인사는 여기서' }, T.pub);
  const mine = await rooms(T.back);
  assert.equal(mine.find((r) => r.id === T.allRoom).last.body, '환영 인사는 여기서');
  assert.equal(mine.find((r) => r.id === T.allRoom).spaceId, S.all);
  assert.equal(mine.find((r) => r.id === T.teamRoom).spaceId, S.team);
  sBack.close(); sPub.close();
});

test('방 목록 한 번에 내 모든 공간의 방이 옴: 속하지 않은 공간의 방은 오지 않고, 같은 공간이어도 초대받은 방만 보임', async () => {
  const z = (await call('POST', '/api/spaces', { name: 'Z팀' }, T.back)).space;
  const open = (await call('POST', '/api/rooms', { title: 'Z 공개', visibility: 'public', spaceId: z.id }, T.back)).room.id;
  const secret = (await call('POST', '/api/rooms', { title: 'Z 비공개', visibility: 'private', spaceId: z.id }, T.back)).room.id;
  const mine = await rooms(T.back);
  assert.deepEqual([...new Set(mine.map((r) => r.spaceId))].sort(), [S.all, S.team, z.id].sort()); // 전체·팀·Z 공간의 방이 한 번에 옴
  assert.equal(mine.find((r) => r.id === open).spaceId, z.id);
  assert.ok(mine.some((r) => r.id === secret)); // 공간 관리자는 공간의 방을 볼 수 있음
  assert.ok((await rooms(T.back)).some((r) => r.id === secret));
  const outsider = await rooms(T.out);
  assert.ok(!outsider.some((r) => r.spaceId === z.id)); // 속하지 않은 Z 공간의 방은 오지 않음
  await call('DELETE', `/api/spaces/${z.id}/members/${ID.back}`, null, T.back);
  assert.ok((await rooms(T.back)).some((r) => r.spaceId === z.id)); // 만든 사람의 방 기록은 유지됨
  assert.equal((await call('POST', `/api/spaces/${z.id}/delete`, { confirm: true }, T.back)).ok, true); // 뒤의 시험에 남지 않게 정리
});

test('공간 관리자 권한: 구성원 넣기·빼기, 관리자 지정·해제, 이름·설명 고치기. 마지막 관리자는 못 나감', async () => {
  // 그냥 구성원은 관리할 수 없음
  assert.equal((await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.out }, T.pub)).error.code, 'not_space_admin');
  assert.equal((await call('PATCH', `/api/spaces/${S.team}`, { name: '내 맘대로' }, T.pub)).error.code, 'not_space_admin');
  assert.equal((await call('DELETE', `/api/spaces/${S.team}/members/${ID.back}`, null, T.pub)).error.code, 'not_space_admin');
  assert.equal((await call('GET', `/api/spaces/${S.team}/candidates?q=`, null, T.pub)).error.code, 'not_space_admin');
  // 구성원 목록은 구성원이면 볼 수 있음
  const view = await call('GET', `/api/spaces/${S.team}/members`, null, T.pub);
  assert.equal(view.space.canManage, false);
  assert.deepEqual(view.members.filter((m) => m.spaceAdmin).map((m) => m.id), [ID.back]);
  // 마지막 관리자는 나가거나 관리자에서 내려올 수 없음
  assert.equal((await call('DELETE', `/api/spaces/${S.team}/members/${ID.back}`, null, T.back)).error.code, 'last_space_admin');
  assert.equal((await call('PATCH', `/api/spaces/${S.team}/members/${ID.back}`, { isAdmin: false }, T.back)).error.code, 'last_space_admin');
  // 회사 관리자가 구성원을 공간 관리자로 지정하면 그 구성원도 관리할 수 있음
  await call('PATCH', `/api/spaces/${S.team}/members/${ID.pub}`, { isAdmin: true }, T.back);
  assert.equal((await spaces(T.pub)).find((s) => s.id === S.team).canManage, true);
  const cands = (await call('GET', `/api/spaces/${S.team}/candidates?q=`, null, T.back)).users.map((u) => u.id);
  assert.ok(!cands.includes(ID.pub) && !cands.includes(ID.back));
  // 공간 관리자가 된 구성원은 같은 회사 사람을 넣고 뺄 수 있음. 회사 워크스페이스에는 다른 회사 사람을 넣을 수 없음
  assert.equal((await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.out }, T.pub)).error.code, 'org_space_member');
  assert.equal((await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.fresh }, T.pub)).status, 200);
  assert.equal((await call('DELETE', `/api/spaces/${S.team}/members/${ID.fresh}`, null, T.pub)).ok, true);
  assert.ok(!(await call('GET', `/api/spaces/${S.team}/candidates?q=`, null, T.back)).users.some((u) => u.id === ID.out), '후보에도 다른 회사 사람은 없음');
  assert.equal((await call('PATCH', `/api/spaces/${S.team}`, { name: '플랫폼 1팀', description: '고친 설명' }, T.back)).space.name, '플랫폼 1팀');
  assert.equal((await spaces(T.pub)).find((s) => s.id === S.team).description, '고친 설명');
  // 공간을 지우는 것은 서버 관리자만
  assert.equal((await call('POST', `/api/spaces/${S.team}/delete`, { confirm: true }, T.admin)).status, 404);
  // 관리자 해제
  await call('PATCH', `/api/spaces/${S.team}/members/${ID.pub}`, { isAdmin: false }, T.back);
  assert.equal((await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.out }, T.pub)).error.code, 'not_space_admin');
  // 사용자 관리 화면용 목록
  const orgSpaces = (await call('GET', '/api/org/spaces', null, T.back)).spaces;
  assert.equal(orgSpaces.find((s) => s.id === S.team).name, '플랫폼 1팀');
  assert.equal((await call('GET', '/api/admin/spaces', null, T.admin)).spaces.some((s) => s.id === S.team), false);
});

test('구성원에서 빼거나 스스로 나가면: 공간·방이 사라지고 이벤트도 끊김. 글은 남음', async () => {
  // 한퍼블이 방에 들어가 AI 를 켜고, 판정 요청을 받은 상태를 만들지는 않고 참여만 확인
  await call('POST', `/api/rooms/${T.teamRoom}/join`, { ai: 'none' }, T.pub);
  const priv = await call('POST', '/api/rooms', { title: '플랫폼 비공개 방', visibility: 'private', spaceId: S.team, invite: [{ userId: ID.pub }] }, T.back);
  await call('POST', `/api/rooms/${priv.room.id}/messages`, { kind: 'chat', body: '한퍼블이 쓴 글' }, T.pub);
  const sPub = await ws(T.pub, T.teamRoom);
  const sAdmin = await ws(T.back, T.teamRoom);
  await wait(40);
  // 스스로 나가기
  assert.equal((await call('DELETE', `/api/spaces/${S.team}/members/${ID.pub}`, null, T.pub)).ok, true);
  await wait(60);
  assert.ok(sPub.events.some((e) => e.type === 'spaces.changed' && e.removed));
  assert.ok(sAdmin.events.some((e) => e.event === 'member.changed' && e.data.left === ID.pub));
  // 빠진 사람에게만 "워크스페이스와 함께"를 알려요: 그 사람의 앱이 쓰던 글과 보내지 못한 글을 남겨 둠. 남은 사람이 받는 것과 채널에서만 나간 것은 지금 그대로
  const leftOf = (s) => s.events.filter((e) => e.event === 'member.changed' && e.data.left === ID.pub).map((e) => [e.roomId, e.data.space]);
  assert.deepEqual(leftOf(sPub).sort(), [[T.teamRoom, true], [priv.room.id, true]].sort());
  assert.deepEqual(new Set(leftOf(sAdmin).map(([, space]) => space)), new Set([undefined]));
  assert.deepEqual((await spaces(T.pub)).map((s) => s.name), ['전체 워크스페이스']);
  assert.ok(!(await rooms(T.pub)).some((r) => r.spaceId === S.team));
  assert.equal((await call('GET', `/api/rooms/${T.teamRoom}`, null, T.pub)).status, 404);
  assert.equal((await call('GET', `/api/rooms/${priv.room.id}`, null, T.pub)).status, 404);
  assert.equal((await call('POST', `/api/rooms/${priv.room.id}/messages`, { kind: 'chat', body: '아직 쓸 수 있나' }, T.pub)).status, 404);
  assert.equal((await call('POST', `/api/rooms/${priv.room.id}/read`, { all: true }, T.pub)).status, 403);
  sPub.events.length = 0;
  await call('POST', `/api/rooms/${T.teamRoom}/messages`, { kind: 'chat', body: '나간 뒤의 글' }, T.back);
  await call('POST', `/api/rooms/${priv.room.id}/messages`, { kind: 'chat', body: '나간 뒤의 비공개 글' }, T.back);
  await wait(60);
  assert.deepEqual(sPub.events.filter((e) => e.type !== 'presence'), []);
  // 방 참여자 목록에서도 빠지고, 쓴 글은 그대로 남음
  const snap = await call('GET', `/api/rooms/${priv.room.id}`, null, T.back);
  assert.deepEqual(snap.members.map((m) => m.userId), [ID.back]);
  assert.ok(snap.messages.some((m) => m.body === '한퍼블이 쓴 글'));
  // 공간 관리자가 빼기
  const removed = await call('DELETE', `/api/spaces/${S.team}/members/${ID.pub}`, null, T.back);
  assert.ok([200, 404].includes(removed.status));
  assert.equal((await call('GET', `/api/rooms/${T.teamRoom}`, null, T.back)).status, 200);
  assert.deepEqual((await call('GET', `/api/spaces/${S.team}/members`, null, T.back)).members.map((m) => m.id), [ID.back]);
  // 빠진 사람을 새 채널에 함께 초대하면 채널은 만들고 그 사람만 건너뛰어요. 답의 구성원에 그 사람이 없고, 한 명씩 하는 초대는 까닭을 말해요
  // (앱은 이 둘로 누구를 왜 초대하지 못했는지 알려요, app/src/lib/addEach.js inviteLeft)
  const made = await call('POST', '/api/rooms', { title: '빠진 사람과 새 채널', visibility: 'private', spaceId: S.team, invite: [{ userId: ID.pub }] }, T.back);
  assert.deepEqual([made.status, made.members.map((m) => m.userId)], [200, [ID.back]]);
  const alone = await call('POST', `/api/rooms/${made.room.id}/members`, { userId: ID.pub }, T.back);
  assert.deepEqual([alone.status, alone.error.code], [400, 'not_in_space']);
  sPub.close(); sAdmin.close();
});

test('1:1 대화: 두 사람 사이에 하나, 전체 공간에 저장되고 함께 있는 공간에서 찾을 수 있음', async () => {
  const dm = await call('POST', '/api/dm', { userId: ID.pub }, T.back);
  assert.equal(dm.room.kind, 'dm');
  assert.equal(dm.room.spaceId, S.all);
  assert.equal((await call('POST', '/api/dm', { userId: ID.back }, T.pub)).room.id, dm.room.id);
  await call('POST', `/api/rooms/${dm.room.id}/messages`, { kind: 'chat', body: '점심 같이 드실래요' }, T.back);
  // 1:1 대화는 전체 공간에 있고, 상대가 풀어 읽음
  await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.back }, T.back);
  assert.equal((await rooms(T.pub)).find((r) => r.id === dm.room.id).last.body, '점심 같이 드실래요');
  // 한퍼블도 팀 공간에 들어와도 대화는 그대로 하나
  await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.pub }, T.back);
  assert.equal((await rooms(T.pub)).filter((r) => r.kind === 'dm').length, 1);
  // 팀 공간에서 빠져도 1:1 대화는 남음
  await call('DELETE', `/api/spaces/${S.team}/members/${ID.pub}`, null, T.back);
  assert.equal((await call('GET', `/api/rooms/${dm.room.id}`, null, T.pub)).messages.length, 1);
  // 다른 사람은 볼 수 없음
  assert.equal((await call('GET', `/api/rooms/${dm.room.id}`, null, T.out)).status, 404);
});

test('접속 알림: 같은 공간을 하나도 함께 쓰지 않는 사람에게는 가지 않음', async () => {
  // 전체 공간이 있어 평소에는 모두가 서로를 보므로, 실제 경로로 외부인을 만들어요: 다른 회사의 회사 전용 계정(전체 공간에 없고 자기 회사 워크스페이스만 씀).
  await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.pub }, T.back);
  const domain = 'isolated.example.net';
  const owner = await call('POST', '/api/signup', { email: `boss@${domain}`, name: '격리대표', password: 'password-test-3' });
  assert.equal((await rawCall('POST', `/api/admin/users/${owner.user.id}`, { status: 'active', orgAdmin: true }, T.admin)).status, 200);
  const ownerToken = (await call('POST', '/api/login', { email: `boss@${domain}`, password: 'password-test-3' })).token;
  assert.equal((await call('PUT', '/api/org/home', { name: 'Isolated' }, ownerToken)).error, undefined);
  const staff = await call('POST', '/api/signup', { email: `staff@${domain}`, name: '격리직원', password: 'password-test-3' });
  assert.equal((await rawCall('PATCH', `/api/org/users/${staff.user.id}`, { status: 'active' }, ownerToken)).status, 200);
  assert.equal((await rawCall('PATCH', `/api/org/users/${staff.user.id}/scope`, { companyOnly: true }, ownerToken)).status, 200);
  const outId = staff.user.id;
  const outToken = (await call('POST', '/api/login', { email: `staff@${domain}`, password: 'password-test-3' })).token;
  const sOut = await ws(outToken);
  const sPub = await ws(T.pub);
  await wait(40);
  const sBack = await ws(T.back);
  // 컴퓨터가 바쁘면 알림이 늦게 와요: 정해 둔 시간 대신 올 때까지 기다려요(최대 5초)
  const told = async (online) => { for (let i = 0; i < 250 && !sPub.events.some((e) => e.type === 'presence' && e.userId === ID.back && !!e.online === online); i += 1) await wait(20); return sPub.events.some((e) => e.type === 'presence' && e.userId === ID.back && !!e.online === online); };
  assert.ok(await told(true));
  await wait(40);
  assert.ok(!sOut.events.some((e) => e.type === 'presence' && e.userId !== outId)); // 본인 것만 받음(본인 기기도 자기 접속 표시를 받음)
  // 프로필의 한 사람 묻기도 같은 규칙: 함께 쓰는 공간이 없으면 알려 주지 않음
  assert.deepEqual((await call('GET', `/api/online?userId=${ID.back}`, null, outToken)).users, []);
  assert.deepEqual((await call('GET', `/api/online?userId=${ID.back}`, null, T.pub)).users.map((u) => u.id), [ID.back]);
  sBack.close();
  assert.ok(await told(false));
  await wait(40);
  assert.ok(!sOut.events.some((e) => e.type === 'presence' && e.userId !== outId));
  sOut.close(); sPub.close();
});

test('공간 지우기: 방이 남아 있으면 확인을 받고, 지우면 접근만 막고 데이터는 남김. 되살리면 그대로 돌아옴', async () => {
  // 공간에 다시 들어온 윤백엔드는 방에도 다시 초대받아야 봄
  assert.equal((await call('GET', `/api/rooms/${T.teamRoom}`, null, T.back)).status, 200);
  await call('POST', `/api/rooms/${T.teamRoom}/members`, { userId: ID.back }, T.back);
  const sBack = await ws(T.back, T.teamRoom);
  await wait(40);
  const before = srv.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ?').get(T.teamRoom).n;
  assert.ok(before > 0);
  const refused = await call('POST', `/api/spaces/${S.team}/delete`, {}, T.back);
  assert.equal(refused.error.code, 'has_rooms');
  // 확인 창이 말한 수보다 채널이 늘었으면 확인했어도 한 번 더 물어요(모르고 닫는 채널이 없게). 줄었거나 같으면 그대로 지워요
  const n = refused.error.params?.rooms ?? srv.db.prepare("SELECT COUNT(*) AS n FROM rooms WHERE space_id = ? AND kind != 'dm'").get(S.team).n;
  const grown = await call('POST', `/api/spaces/${S.team}/delete`, { confirm: true, rooms: n - 1 }, T.back);
  assert.deepEqual([grown.status, grown.error?.code], [409, 'has_rooms']);
  assert.match(grown.error.message, new RegExp(`${n}개`));
  assert.equal((await call('POST', `/api/spaces/${S.team}/delete`, { confirm: true, rooms: n }, T.back)).ok, true);
  await wait(60);
  assert.ok(sBack.events.some((e) => e.type === 'spaces.changed' && e.removed));
  // 구성원이던 사람도, 서버 관리자도 방을 볼 수 없음
  for (const k of ['admin', 'back']) {
    assert.deepEqual((await spaces(T[k])).map((s) => s.name), ['전체 워크스페이스']);
    assert.ok(!(await rooms(T[k])).some((r) => r.spaceId === S.team));
    assert.equal((await call('GET', `/api/rooms/${T.teamRoom}`, null, T[k])).status, 404);
    assert.equal((await call('POST', `/api/rooms/${T.teamRoom}/messages`, { kind: 'chat', body: '지운 뒤' }, T[k])).status, 404);
    assert.ok(!JSON.stringify(await call('GET', '/api/my-turn', null, T[k])).includes(`"roomId":${T.teamRoom}`));
    assert.equal((await call('GET', `/api/spaces/${S.team}/members`, null, T[k])).status, 404);
  }
  assert.equal((await call('POST', `/api/spaces/${S.team}/members`, { userId: ID.out }, T.back)).status, 404);
  // 데이터는 그대로 남아 있고, 관리자 목록에 "지움"으로 보임
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ?').get(T.teamRoom).n, before);
  const row = (await call('GET', '/api/org/spaces', null, T.back)).spaces.find((s) => s.id === S.team);
  assert.ok(row.deletedAt);
  assert.ok(row.roomCount >= 2);
  // 같은 이름으로 새 공간을 만들 수 있고, 그동안에는 되살릴 수 없음
  const again = await call('POST', '/api/spaces', { name: '플랫폼 1팀' }, T.back);
  assert.equal((await call('POST', `/api/spaces/${S.team}/restore`, {}, T.back)).error.code, 'space_exists');
  assert.equal((await call('POST', `/api/spaces/${again.space.id}/delete`, {}, T.back)).ok, true); // 방이 없으면 확인 없이 지움
  // 되살리기
  assert.equal((await call('POST', `/api/spaces/${S.team}/restore`, {}, T.back)).status, 200);
  assert.equal((await call('POST', `/api/spaces/${S.team}/restore`, {}, T.admin)).status, 404);
  assert.ok((await rooms(T.back)).some((r) => r.id === T.teamRoom));
  assert.equal((await call('GET', `/api/rooms/${T.teamRoom}`, null, T.back)).status, 200);
  sBack.close();
});
