// 폰 다리(src/bridge/session.js): 로그인·다시 열기·로그아웃·세션 끝과 기기 보관소, 앞·뒤 view, 요청 통로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MobileRoom } from '../src/bridge/session.js';
import { DEFAULT_SERVER } from '../src/bridge/csp.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure, tick } from './support/fakes.mjs';

async function setup({ prefs = memoryPrefs(), secure = memorySecure(), server = null, preview = null } = {}) {
  server ||= fakeServer();
  if (!server.ready) { await server.addUser('a@example.com', 'correct-horse-1'); server.ready = true; }
  const sockets = fakeSockets();
  const backends = memoryBackends();
  const pushCalls = [];
  const push = { start: async (api) => { pushCalls.push('start'); push.api = api; }, stop: async () => { pushCalls.push('stop'); } };
  const room = new MobileRoom({
    secure, prefs, push, preview, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: sockets.FakeSocket, kdf: { N, minN: N },
  });
  return { room, server, sockets, backends, secure, prefs, pushCalls };
}

test('로그인은 client mobile 과 기기 이름·설치 번호를 싣고, 토큰·열쇠·보관소 열쇠를 기기 보관소에 둡니다', async () => {
  const { room, server, secure, pushCalls, prefs } = await setup();
  const user = await room.login('a@example.com', 'correct-horse-1');
  assert.equal(user.email, 'a@example.com');
  const login = server.calls.find((c) => c.path === '/api/login');
  assert.equal(login.body.client, 'mobile');
  assert.equal(login.body.device, '시험 iPhone');
  assert.equal(login.body.password, undefined, '비밀번호는 서버로 보내지 않습니다');
  // 설치 번호(감사 P2-2): 추측할 수 없는 무작위 값을 기기 설정에 두고, 로그아웃 뒤 다시 로그인해도 같은 값
  assert.match(login.body.install, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(prefs.get(`installTag:${new URL(DEFAULT_SERVER).origin}`), login.body.install, '서버 주소(origin)마다 따로 둠(감사 참고 B)');
  assert.equal(prefs.get('installTag'), null, '옛 단일 번호는 쓰지 않음');
  const saved = JSON.parse(secure.map.get('session'));
  assert.equal(saved.serverUrl, DEFAULT_SERVER);
  assert.equal(saved.userId, user.id);
  assert.ok(saved.token && saved.privateKey && saved.signKey && saved.storeKey);
  assert.ok(room.vault.unlocked);
  assert.deepEqual(pushCalls, ['start']);
  await room.logout();
  await room.login('a@example.com', 'correct-horse-1');
  assert.equal(server.calls.filter((c) => c.path === '/api/login').at(-1).body.install, login.body.install);
});

test('다시 열면 비밀번호 없이 이어 갑니다', async () => {
  const first = await setup();
  await first.room.login('a@example.com', 'correct-horse-1');
  const again = await setup({ secure: first.secure, server: first.server });
  const r = await again.room.restore();
  assert.equal(r.status, 'ok');
  assert.ok(again.room.vault.unlocked);
  assert.equal(again.server.calls.filter((c) => c.path === '/api/login').length, 1, '다시 열 때 로그인하지 않습니다');
});

test('다른 서버 주소에 저장한 로그인은 이어 가지 않습니다', async () => {
  const first = await setup();
  await first.room.login('a@example.com', 'correct-horse-1');
  const saved = JSON.parse(first.secure.map.get('session'));
  await first.secure.set('session', JSON.stringify({ ...saved, serverUrl: 'https://old.example.com' }));
  const updated = await setup({ secure: first.secure, server: first.server });
  assert.equal((await updated.room.restore()).status, 'none');
  assert.equal(updated.room.serverUrl, 'https://www.ohabout.com');
});

test('푸시에서 연 대화는 지금 폰의 계정과 로그인 세션이 모두 맞을 때만 엽니다', async () => {
  const { room, server } = await setup();
  await server.addUser('b@example.com', 'correct-horse-2');
  const a = await room.login('a@example.com', 'correct-horse-1');
  const first = { roomId: 9, recipientId: a.id, notificationSession: a.notificationSession };
  assert.equal(room.matchesPushTarget(first), true);
  assert.equal(room.matchesPushTarget({ roomId: 9 }), false);

  await room.park();
  assert.equal(room.matchesPushTarget(first), false);
  const b = await room.login('b@example.com', 'correct-horse-2');
  assert.equal(room.matchesPushTarget(first), false, '같은 방에 있는 다른 계정에서 이전 알림을 열지 않습니다');
  assert.equal(room.matchesPushTarget({ ...first, recipientId: b.id, notificationSession: b.notificationSession }), true);
  await room.logout();
  const again = await room.login('a@example.com', 'correct-horse-1');
  assert.equal(room.matchesPushTarget(first), false, '같은 이메일로 다시 로그인해도 이전 세션의 알림을 열지 않습니다');
  assert.equal(room.matchesPushTarget({ ...first, notificationSession: again.notificationSession }), true);
});

test('계정 전환 중 보호 저장소 정리가 끝나기 전에는 이전 알림을 열 수 없습니다', async () => {
  let release, entered;
  const begin = new Promise((r) => { entered = r; });
  const hold = new Promise((r) => { release = r; });
  let calls = 0;
  const preview = {
    update: async () => true,
    clear: async () => { if (++calls === 2) { entered(); await hold; } },
  };
  const { room } = await setup({ preview });
  const user = await room.login('a@example.com', 'correct-horse-1');
  const target = { roomId: 9, recipientId: user.id, notificationSession: user.notificationSession };
  const parking = room.park();
  await begin;
  assert.equal(room.matchesPushTarget(target), false);
  assert.equal(room.user.id, user.id, '정리가 끝날 때까지 현재 화면 세션을 닫지 않습니다');
  release();
  await parking;
  assert.equal(room.user, null);
});

test('다시 열 때 세션이 끝나 있으면(401) 기기 보관소와 사본을 지웁니다', async () => {
  const first = await setup();
  const user = await first.room.login('a@example.com', 'correct-horse-1');
  first.server.sessions.clear();
  const again = await setup({ secure: first.secure, server: first.server });
  again.backends.dbs = first.backends.dbs;
  const r = await again.room.restore();
  assert.equal(r.status, 'expired');
  assert.equal(first.secure.map.has('session'), false);
  assert.ok(again.backends.dropped.some((n) => n.startsWith(`ohabout-chats-${user.id}@`)));
});

test('공개 열쇠가 바뀌었으면(관리자 재설정) 이어 가지 않고 지웁니다', async () => {
  const first = await setup();
  await first.room.login('a@example.com', 'correct-horse-1');
  first.server.rotateKeys('a@example.com');
  const again = await setup({ secure: first.secure, server: first.server });
  assert.equal((await again.room.restore()).status, 'locked');
  assert.equal(first.secure.map.has('session'), false);
  assert.ok(again.server.calls.some((c) => c.path === '/api/logout'));
});

test('서버에 닿지 않으면 저장값을 남기고 offline', async () => {
  const first = await setup();
  await first.room.login('a@example.com', 'correct-horse-1');
  first.server.down = true;
  const again = await setup({ secure: first.secure, server: first.server });
  assert.equal((await again.room.restore()).status, 'offline');
  assert.equal(first.secure.map.has('session'), true);
});

test('저장해 둔 서버가 운영 서버가 아니면 이어 가지 않습니다(예전에 다른 서버로 로그인한 기기)', async () => {
  const first = await setup();
  await first.room.login('a@example.com', 'correct-horse-1');
  const saved = JSON.parse(first.secure.map.get('session'));
  first.secure.map.set('session', JSON.stringify({ ...saved, serverUrl: 'https://other.example.com' }));
  const again = await setup({ secure: first.secure, server: first.server, prefs: memoryPrefs({ server: 'https://other.example.com' }) });
  assert.equal(again.room.serverUrl, DEFAULT_SERVER, '예전에 저장한 서버 주소는 쓰지 않음');
  assert.equal((await again.room.restore()).status, 'none');
  assert.equal(first.secure.map.has('session'), false);
});

test('로그아웃: 알림 등록을 먼저 지우고 서버 세션을 끝낸 뒤 기기의 값과 사본을 지웁니다', async () => {
  const { room, server, secure, backends, pushCalls } = await setup();
  const user = await room.login('a@example.com', 'correct-horse-1');
  room.store.put(1, 5, { by: user.id, mid: 'm1', rev: 0, text: '안녕' });
  await room.store.flush();
  const chats = [...backends.dbs.keys()].find((n) => n.startsWith('ohabout-chats-'));
  assert.equal(backends.dbs.get(chats).size, 1);
  await room.logout();
  assert.deepEqual(pushCalls, ['start', 'stop']);
  assert.ok(server.calls.some((c) => c.path === '/api/logout'));
  assert.equal(secure.map.has('session'), false);
  assert.ok(backends.dropped.includes(chats));
  assert.equal(room.vault.unlocked, false);
  assert.equal(room.user, null);
});

test('소켓이 4401 로 닫히면 세션을 끝내고 지웁니다', async () => {
  const { room, secure, sockets } = await setup();
  await room.login('a@example.com', 'correct-horse-1');
  const reasons = [];
  room.on('expired', (r) => reasons.push(r));
  await tick();
  await tick();
  const ws = sockets.list.at(-1);
  ws.fire('close', { code: 4401, reason: 'unauthorized' });
  for (let i = 0; i < 5; i += 1) await tick();
  assert.deepEqual(reasons, ['unauthorized']);
  assert.equal(secure.map.has('session'), false);
  assert.equal(room.vault.unlocked, false);
});

test('뒤로 가면 view 를 비우고(background), 앞에 오면 보던 방을 다시 알립니다', async () => {
  const { room, sockets } = await setup();
  await room.login('a@example.com', 'correct-horse-1');
  for (let i = 0; i < 3; i += 1) await tick();
  const ws = sockets.list.at(-1);
  ws.open();
  room.view(12);
  room.background();
  room.foreground();
  const views = ws.sent.filter((m) => m.type === 'view');
  assert.deepEqual(views.slice(-3), [
    { type: 'view', roomId: 12 },
    { type: 'view', roomId: null, background: true },
    { type: 'view', roomId: 12 },
  ]);
  assert.deepEqual(ws.sent[0], { type: 'auth', token: room.conn.token, proto: '3', presenceBatch: true });
});

test('요청 통로: 주소 모양을 확인하고, 알림 설정은 바로, 그 밖의 본문은 잠그는 규칙을 거칩니다', async () => {
  const { room, server } = await setup();
  await room.login('a@example.com', 'correct-horse-1');
  await assert.rejects(room.api('GET', 'https://evil.example/api/me'), { code: 'bad_input' });
  await assert.rejects(room.api('GET', '/api/../me'), { code: 'bad_input' });
  const out = await room.api('PATCH', '/api/me/push-prefs', { scope: 'all' });
  assert.equal(out.prefs.scope, 'all');
  assert.ok(server.calls.some((c) => c.method === 'PATCH' && c.path === '/api/me/push-prefs'));
  // 잠그는 규칙에도 허용 목록에도 없는 본문은 보내지 않습니다.
  await assert.rejects(room.api('POST', '/api/whatever', { text: '평문' }), { code: 'not_sealed' });
  assert.equal(server.calls.some((c) => c.path === '/api/whatever'), false);
});

test('로그인 전에는 방 요청을 보내지 않고, 서버 주소를 바꾸는 길은 없습니다', async () => {
  const { room } = await setup();
  await assert.rejects(room.api('GET', '/api/rooms'), { code: 'locked' });
  assert.equal(room.setServer, undefined);
  assert.equal(room.serverUrl, DEFAULT_SERVER);
});

test('가입: 인증번호 6자리를 싣고, 비밀번호 대신 로그인용 값과 잠근 열쇠를 올립니다', async () => {
  const { room, server } = await setup();
  await assert.rejects(room.signup({ email: 'n@example.com', name: '새사람', password: 'long-password-1', code: '12' }), { code: 'bad_code' });
  const out = await room.signup({ email: 'n@example.com', name: '새사람', password: 'long-password-1', code: '123 456' });
  assert.equal(out.user.status, 'pending');
  const sent = server.calls.find((c) => c.path === '/api/signup').body;
  assert.equal(sent.code, '123456');
  assert.equal(sent.password, undefined);
  assert.ok(sent.loginKey && sent.encPrivateKey && sent.publicKey);
  // 서버가 알려 준 최소 길이(10자)보다 짧으면 앱이 막습니다.
  await assert.rejects(room.signup({ email: 'm@example.com', name: '짧음', password: 'short1', code: '123456' }), { code: 'weak_password' });
});

test('알림(notify)은 풀어서, 이벤트는 내용 계층을 거쳐 화면에 넘깁니다', async () => {
  const { room } = await setup();
  await room.login('a@example.com', 'correct-horse-1');
  const got = [];
  room.on('event', (m) => got.push(m));
  room.on('notify', (m) => got.push(m));
  room.conn.emit('message', { type: 'read', roomId: 3, lastId: 9 });
  room.conn.emit('message', { type: 'org_pending', count: 2, name: '새사람' });
  for (let i = 0; i < 3; i += 1) await tick();
  assert.deepEqual(got[0], { type: 'read', roomId: 3, lastId: 9 });
  assert.equal(got[1].type, 'notify');
  assert.equal(got[1].kind, 'org_pending');
});

test('키체인에 쓰지 못해도(서명 없는 빌드 등) 이번 실행은 메모리로 이어 가고 알립니다', async () => {
  const secure = memorySecure();
  secure.set = async () => { throw Object.assign(new Error('An OS error occurred (-34018)'), { code: '-34018' }); };
  const { room } = await setup({ secure });
  const notices = [];
  room.on('notice', (t) => notices.push(t));
  const user = await room.login('a@example.com', 'correct-horse-1');
  assert.equal(user.email, 'a@example.com');
  assert.equal(room.remembered, false);
  assert.ok(room.vault.unlocked);
  assert.match(notices[0], /저장하지 못했어요/);
});

test('계정 전환: 지금 계정을 서버 로그아웃 없이 세워 두고, 다른 계정을 더하고, 비밀번호 없이 오가며, 빼면 그 로그인을 끝냄', async () => {
  const { room, server, secure, backends, pushCalls } = await setup();
  await server.addUser('b@example.com', 'correct-horse-2');
  const a = await room.login('a@example.com', 'correct-horse-1');
  assert.deepEqual((await room.accounts()).map((x) => [x.email, x.current]), [['a@example.com', true]]);
  // 다른 계정 추가: 세워 두면 로그인 화면(user null), 서버 로그아웃 없음, 사본은 남음
  const users = [];
  room.on('user', (u) => users.push(u && u.email));
  await room.park();
  assert.equal(room.user, null);
  assert.deepEqual(users, [null]);
  assert.equal(server.calls.filter((c) => c.path === '/api/logout').length, 0, '세워 둘 때는 서버에서 로그아웃하지 않음');
  assert.equal(secure.map.has('session'), false);
  assert.ok(!backends.dropped.some((n) => n.startsWith(`ohabout-chats-${a.id}@`)), '대화 사본은 남김');
  assert.ok(pushCalls.includes('stop'), '세워 둔 계정은 폰 알림을 끔');
  const b = await room.login('b@example.com', 'correct-horse-2');
  const list = await room.accounts();
  assert.deepEqual(list.map((x) => [x.email, x.current]), [['b@example.com', true], ['a@example.com', false]]);
  assert.equal(JSON.stringify(list).includes('token'), false, '목록에 토큰을 싣지 않음');
  // a 로 전환: 비밀번호 없이, b 는 세워 둠
  const logins = server.calls.filter((c) => c.path === '/api/login').length;
  const r = await room.switchTo(list[1].key);
  assert.equal(r.status, 'ok');
  assert.equal(room.user.id, a.id);
  assert.ok(room.vault.unlocked);
  assert.equal(server.calls.filter((c) => c.path === '/api/login').length, logins, '전환할 때 로그인하지 않음');
  assert.deepEqual((await room.accounts()).map((x) => [x.email, x.current]), [['a@example.com', true], ['b@example.com', false]]);
  // 세워 둔 b 를 빼면 서버의 그 로그인을 끝내고 사본도 지움
  const bKey = (await room.accounts())[1].key;
  assert.equal(await room.forgetParked(bKey), true);
  assert.ok(server.calls.some((c) => c.path === '/api/logout'), '뺀 계정은 서버에서 로그아웃');
  assert.ok(backends.dropped.some((n) => n.startsWith(`ohabout-chats-${b.id}@`)));
  assert.deepEqual((await room.accounts()).map((x) => x.email), ['a@example.com']);
  // 세워 둔 계정의 로그인이 끝나 있으면 expired 로 알리고 목록에서 뺌
  await room.park();
  await room.login('b@example.com', 'correct-horse-2');
  const aKey = (await room.accounts()).find((x) => !x.current).key;
  server.sessions.clear();
  const gone = await room.switchTo(aKey).catch((e) => ({ status: e.code }));
  assert.equal(gone.status, 'expired');
  assert.equal(room.user, null, '로그인 화면으로');
  assert.deepEqual((await room.accounts()).map((x) => [x.email, x.current]), [['b@example.com', false]], '끝난 a 는 빠지고, 전환 전에 세워 둔 b 는 남음');
});

test('세워 둔 계정의 로그인이 끝났는지 저장된 토큰으로 가볍게 확인하고, 토큰은 밖으로 내지 않음', async () => {
  const { room, server } = await setup();
  await server.addUser('b@example.com', 'correct-horse-2');
  await room.login('a@example.com', 'correct-horse-1');
  await room.park();
  await room.login('b@example.com', 'correct-horse-2');
  const aKey = (await room.accounts()).find((x) => !x.current).key;
  assert.deepEqual(await room.accountsExpired(), {}, '로그인이 살아 있으면 표시하지 않음');
  server.sessions.delete([...server.sessions.keys()][0]); // 먼저 만든 a 의 세션만 끝냄
  const out = await room.accountsExpired();
  assert.deepEqual(out, { [aKey]: true });
  assert.equal(JSON.stringify(out).includes('token'), false);
  assert.ok((await room.accounts()).some((x) => x.key === aKey), '표시만 하고 목록에서는 빼지 않음');
});
