// 폰 다리(src/bridge/session.js): 로그인·다시 열기·로그아웃·세션 끝과 기기 보관소, 앞·뒤 view, 요청 통로.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { t } from '../../app/core/i18n/index.mjs';
import { MobileRoom } from '../src/bridge/session.js';
import { DEFAULT_SERVER } from '../src/bridge/csp.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure, tick } from './support/fakes.mjs';

// 가짜 소켓은 스스로 열리지 않아, 닫지 않으면 10초 뒤부터 다시 붙기를 끝없이 되풀이해 시험이 끝나지 않아요.
const rooms = new Set();
after(() => { for (const room of rooms) room.conn.disconnect(); });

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
  rooms.add(room);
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

test('꺼져 있던 사이 끝난 로그인은 서버가 알려 준 까닭을 함께 돌려주고, 폰도 까닭마다 맞는 글을 보여 줍니다(QA MR-08·PA7-28)', async () => {
  const first = await setup();
  await first.room.login('a@example.com', 'correct-horse-1');
  const [token] = first.server.sessions.keys();
  first.server.sessions.clear();
  first.server.ended.set(token, 'password_recovered');
  const again = await setup({ secure: first.secure, server: first.server, prefs: first.prefs });
  assert.deepEqual(await again.room.restore(), { status: 'expired', reason: 'password_recovered' });
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  for (const [reason, key, word] of [['password_changed', 'passwordChanged', '다른 기기에서 비밀번호를 바꿔'], ['password_recovered', 'passwordRecovered', '비밀번호를 새로 정해서'], ['password_reset', 'passwordReset', '관리자가 비밀번호를 재설정했어요'], ['disabled', 'disabled', '사용을 중지했어요']]) {
    assert.ok(app.includes(`${reason}: 'alerts.notice.${key}'`), reason);
    assert.ok(t(`alerts.notice.${key}`).includes(word), key);
  }
});

test('앱을 지웠다 다시 깔았으면(설정은 없고 기기 보관소만 남음) 끝난 로그인을 알리지 않아요. 지우는 일은 같고, 로그인한 뒤에는 다시 알려요', async () => {
  const first = await setup();
  await first.room.login('a@example.com', 'correct-horse-1');
  first.server.sessions.clear();
  first.server.down = true;
  const prefs = memoryPrefs();
  const start = () => setup({ secure: first.secure, server: first.server, prefs });
  assert.equal((await (await start()).room.restore()).status, 'offline');
  first.server.down = false; // 처음에 서버에 닿지 않아 다시 켜도 새로 깐 것을 알아요
  const again = await start();
  const out = await again.room.restore();
  assert.deepEqual([out.status, out.fresh], ['expired', true]);
  assert.equal(first.secure.map.has('session'), false);
  assert.match(readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8'), /setNotice\(\(r\.status === 'expired' \|\| r\.status === 'locked'\) && !r\.fresh \?/);
  await again.room.login('a@example.com', 'correct-horse-1');
  first.server.sessions.clear();
  const later = await (await start()).room.restore();
  assert.deepEqual([later.status, later.fresh], ['expired', undefined]);
});

test('새로 깐 앱에서도 보안에 관한 까닭은 알려요: 말하지 않는 것은 그냥 끝난 로그인뿐', async () => {
  for (const [reason, quiet] of [[undefined, true], ['expired', true], ['unauthorized', true], ['device_removed'], ['password_changed'], ['password_recovered'], ['password_reset'], ['disabled'], ['account_deleted']]) {
    const first = await setup();
    await first.room.login('a@example.com', 'correct-horse-1');
    const [token] = first.server.sessions.keys();
    first.server.sessions.clear();
    if (reason) first.server.ended.set(token, reason);
    const out = await (await setup({ secure: first.secure, server: first.server })).room.restore();
    assert.deepEqual([out.status, out.reason, out.fresh], ['expired', reason, quiet], String(reason));
    assert.equal(first.secure.map.has('session'), false, '지우는 일은 같음');
  }
});

test('1.0.97 에서 계정을 바꿔 쓰던 사람은 새로 깐 것으로 보지 않아요: 이메일은 비었고 주인은 적히지 않았지만 설치 번호가 있음', async () => {
  for (const reason of [undefined, 'device_removed', 'password_changed']) {
    const first = await setup();
    await first.room.login('a@example.com', 'correct-horse-1');
    const [token] = first.server.sessions.keys(), { origin } = new URL(DEFAULT_SERVER);
    // 1.0.97 이 남긴 모양: 로그인할 때 installTag:<origin> 을, 계정을 세울 때(park) lastEmail 을 '' 로 적음. prefOwners·freshInstall 은 그 판에 없음
    const prefs = memoryPrefs();
    prefs.set(`installTag:${origin}`, first.prefs.get(`installTag:${origin}`));
    prefs.set('lastEmail', '');
    first.server.sessions.clear();
    if (reason) first.server.ended.set(token, reason);
    const out = await (await setup({ secure: first.secure, server: first.server, prefs })).room.restore();
    assert.deepEqual([out.status, out.reason, out.fresh], ['expired', reason, undefined], String(reason));
    assert.ok(!prefs.get('freshInstall'));
  }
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

test('PA7-08 끊긴 채 로그아웃해도 이 폰은 바로 비우고, 이어지면 서버의 로그인도 스스로 끝낸다', async () => {
  const { room, server, secure, prefs } = await setup();
  const user = await room.login('a@example.com', 'correct-horse-1');
  const { token } = JSON.parse(secure.map.get('session'));
  prefs.set(`shared.${user.id}`, '{"values":{"chatGroups":[{"id":"g","name":"비밀 그룹","roomIds":[1]}]}}');
  prefs.set(`recentRooms:${user.id}`, '[1,2]');
  prefs.set('lastEmail', 'other@example.com'); // 계정을 바꿔 쓰던 폰
  server.down = true;
  await room.logout();
  assert.equal(room.user, null);
  assert.equal(secure.map.has('session'), false);
  assert.ok(!prefs.get(`shared.${user.id}`), '대화 그룹 이름이 남지 않아요');
  assert.ok(!prefs.get(`recentRooms:${user.id}`), '최근 대화가 남지 않아요');
  assert.equal(prefs.get('lastEmail'), 'a@example.com', '로그인 화면에는 방금 나간 계정');
  const said = () => server.calls.filter((c) => c.path === '/api/logout' && c.token === token).length;
  assert.equal(said(), 0);
  server.down = false;
  room.foreground();
  for (let i = 0; i < 20 && !said(); i += 1) await tick();
  assert.equal(said(), 1);
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal([...secure.map.values()].join().includes(token), false, '끝낸 뒤에는 적어 둔 것도 지워요');
  room.foreground();
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(said(), 1, '한 번만 끝내요');
});

test('끝내지 못한 로그인 둘을 함께 적어도 하나도 잃지 않고, 모두 끝나면 다시 하는 간격이 처음으로 돌아간다', async () => {
  const { room, server, secure } = await setup();
  await server.addUser('b@example.com', 'correct-horse-2');
  await room.login('a@example.com', 'correct-horse-1');
  await room.park();
  await room.login('b@example.com', 'correct-horse-2');
  const parked = (await room.accounts()).find((a) => !a.current);
  let done = 0;
  const wasDone = room.leftAgain.done;
  room.leftAgain.done = () => { done += 1; wasDone(); };
  // 보관소가 느린 폰: 읽고 쓰는 사이에 다른 끝내기가 끼어들어요
  for (const k of ['get', 'set']) { const was = secure[k].bind(secure); secure[k] = async (...a) => { await tick(); return was(...a); }; }
  server.down = true;
  await Promise.all([room.forgetParked(parked.key), room.logout()]);
  assert.equal(JSON.parse(secure.map.get('left')).length, 2);
  server.down = false;
  room.foreground();
  for (let i = 0; i < 80 && secure.map.has('left'); i += 1) await tick();
  assert.equal(secure.map.has('left'), false);
  for (let i = 0; i < 20 && !done; i += 1) await tick();
  assert.ok(done >= 1);
});

test('로그아웃 확인이 물을 것: 이 폰에만 있는 쓰던 글과 북마크', async () => {
  const { room, prefs } = await setup();
  const user = await room.login('a@example.com', 'correct-horse-1');
  assert.deepEqual(room.onlyHere(), { drafts: false, bookmarks: false });
  room.drafts.attach('chat:9/0', { read: () => ({ text: '쓰던 글' }), clear() {} });
  room.drafts.touch('chat:9/0', false);
  assert.equal(room.onlyHere().drafts, true, '아직 저장하기 전의 글도');
  await room.drafts.flush();
  assert.equal(room.onlyHere().drafts, true);
  prefs.set(`bookmarks:${room.serverUrl}#${user.id}`, '[{"roomId":9,"messageId":1}]');
  assert.deepEqual(room.onlyHere(), { drafts: true, bookmarks: true });
  room.drafts.touch('chat:9/0', true);
  assert.equal(room.onlyHere().drafts, false);
  // 서비스 봇 [지금 하기]의 번호만 남은 자리는 쓰던 글이 아니에요
  let note = { now: { askId: 'n1', at: 1, after: 0 } };
  room.drafts.attach('svc:1', { read: () => ({ text: '', note }), clear() {} });
  room.drafts.touch('svc:1', false);
  assert.equal(room.onlyHere().drafts, false);
  await room.drafts.flush();
  assert.equal(room.onlyHere().drafts, false);
  note = { ...note, svc: [{ askId: 'a1', text: '보내지 못한 글' }] };
  room.drafts.touch('svc:1', false);
  assert.equal(room.onlyHere().drafts, true);
  await room.drafts.flush();
  assert.equal(room.onlyHere().drafts, true);
  room.drafts.touch('svc:1', true);
  await room.logout();
  assert.deepEqual(room.onlyHere(), { drafts: false, bookmarks: false });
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
  // 봇·작업 화면: 뒤에 있는 동안에는 싣지 않고, 앞에 오면 다시 실어요. 새 화면이 먼저 알린 뒤 앞 화면이 늦게 거둬도 새것이 남아요
  ws.sent.length = 0;
  room.view(0);
  const bot = { mac: 'a'.repeat(24), botId: 3 };
  const task = { mac: 'a'.repeat(24), solo: 'solo:claude:k1' };
  const leaveBot = room.see(bot);
  room.background();
  room.foreground();
  const leaveTask = room.see(task);
  leaveBot();
  leaveTask();
  assert.deepEqual(ws.sent.filter((m) => m.type === 'view'), [
    { type: 'view', roomId: 0 },
    { type: 'view', roomId: 0, seeing: bot },
    { type: 'view', roomId: null, background: true },
    { type: 'view', roomId: 0, seeing: bot },
    { type: 'view', roomId: 0, seeing: task },
    { type: 'view', roomId: 0 },
  ]);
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
  assert.match(notices[0], /저장하지 못해/);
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
  assert.deepEqual(list.map((x) => 'tone' in x), [true, true], '앱 안과 같은 색으로 그리게 고른 색도 함께');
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
});

// QA PA7-05·PA7-07: 새 계정이 정말 열린 뒤에만 자리를 바꿔요. 실패하면 쓰던 계정과 목록이 그대로여야 해요.
async function twoAccounts() {
  const made = await setup();
  await made.server.addUser('b@example.com', 'correct-horse-2');
  await made.room.login('a@example.com', 'correct-horse-1');
  await made.room.park();
  const b = await made.room.login('b@example.com', 'correct-horse-2');
  const aKey = (await made.room.accounts()).find((x) => !x.current).key;
  const users = [];
  made.room.on('user', (u) => users.push(u && u.email));
  return { ...made, b, aKey, users };
}

test('끊긴 채 계정을 바꾸면 쓰던 계정을 그대로 쓰고, 두 계정의 로그인이 모두 남는다', async () => {
  const { room, server, secure, b, aKey, users, pushCalls } = await twoAccounts();
  const saved = secure.map.get('session');
  const pushes = pushCalls.length;
  server.down = true;
  assert.deepEqual(await room.switchTo(aKey), { status: 'offline', email: 'a@example.com', stayed: true });
  assert.equal(room.user.id, b.id);
  assert.ok(room.vault.unlocked);
  assert.equal(secure.map.get('session'), saved, '쓰던 계정의 저장된 로그인도 그대로');
  assert.deepEqual(users, [], '로그인 화면으로 나갔다 오지 않음');
  assert.equal(pushCalls.length, pushes, '폰 알림도 그대로');
  assert.deepEqual((await room.accounts()).map((x) => [x.email, x.current]), [['b@example.com', true], ['a@example.com', false]]);
  server.down = false;
  assert.equal((await room.switchTo(aKey)).status, 'ok');
  assert.deepEqual((await room.accounts()).map((x) => [x.email, x.current]), [['a@example.com', true], ['b@example.com', false]]);
});

test('로그인이 끝난 계정으로 바꾸면 쓰던 계정을 그대로 두고 까닭과 이메일을 돌려주며, 끝난 계정은 사본과 토큰을 지우고 목록에는 다시 로그인할 줄로 남는다', async () => {
  const { room, server, backends, b, aKey, users } = await twoAccounts();
  const [aToken] = server.sessions.keys();
  server.sessions.delete(aToken);
  server.ended.set(aToken, 'password_recovered');
  assert.deepEqual(await room.switchTo(aKey), { status: 'expired', reason: 'password_recovered', email: 'a@example.com', stayed: true });
  assert.equal(room.user.id, b.id);
  assert.deepEqual(users, []);
  assert.deepEqual((await room.accounts()).map((x) => [x.email, x.current, x.ended]), [['b@example.com', true, undefined], ['a@example.com', false, true]]);
  assert.deepEqual(await room.switchTo(aKey), { status: 'expired', email: 'a@example.com', stayed: true }, '남은 줄을 눌러도 바뀌지 않음');
  assert.ok(backends.dropped.some((n) => n.startsWith('ohabout-chats-1@')), '끝난 계정의 대화 사본은 지움');
  // 이어서 다시 로그인하러 가면 그 이메일을 채워 둬요.
  await room.park({ email: 'a@example.com' });
  assert.equal(room.prefs.get('lastEmail'), 'a@example.com');
});

test('열쇠가 바뀐 계정으로는 바꾸지 않고 그 로그인만 서버에서 끝낸다', async () => {
  const { room, server, b, aKey } = await twoAccounts();
  const [aToken] = server.sessions.keys();
  server.rotateKeys('a@example.com');
  assert.deepEqual(await room.switchTo(aKey), { status: 'locked', email: 'a@example.com', stayed: true });
  assert.equal(room.user.id, b.id);
  assert.deepEqual(server.calls.filter((c) => c.path === '/api/logout').map((c) => c.token), [aToken]);
});

test('로그인 화면에서 끊긴 채 저장된 계정을 눌러도 목록에서 사라지지 않는다', async () => {
  const { room, server, aKey } = await twoAccounts();
  await room.park();
  server.down = true;
  assert.deepEqual(await room.switchTo(aKey), { status: 'offline', email: 'a@example.com', stayed: false });
  assert.equal(room.user, null);
  assert.deepEqual((await room.accounts()).map((x) => x.email).sort(), ['a@example.com', 'b@example.com']);
  server.down = false;
  assert.equal((await room.switchTo(aKey)).status, 'ok');
});

test('새 계정을 여는 중에 실패하면 쓰던 계정으로 돌아가고 두 로그인을 모두 남긴다', async () => {
  const { room, secure, backends, b, aKey } = await twoAccounts();
  const open = backends.open.bind(backends);
  room.openBackend = (n) => { if (n.startsWith('ohabout-chats-1@')) throw new Error('보관소를 열지 못함'); return open(n); };
  await assert.rejects(room.switchTo(aKey), /보관소를 열지 못함/);
  assert.equal(room.user?.id, b.id);
  assert.equal(JSON.parse(secure.map.get('session')).userId, b.id);
  assert.deepEqual((await room.accounts()).map((x) => [x.email, x.current]), [['b@example.com', true], ['a@example.com', false]]);
});

// 새 계정을 여는 데 실패한 순간 끊기기까지 하면, 쓰던 계정의 로그인이 지금 자리와 세워 둔 자리 두 곳에 남아요.
const twinLogin = async () => {
  const t = await twoAccounts();
  const { room, server, secure, backends, b, aKey } = t;
  const open = backends.open.bind(backends);
  room.openBackend = (n) => { if (!n.startsWith('ohabout-chats-1@')) return open(n); server.down = true; throw new Error('보관소를 열지 못함'); };
  await assert.rejects(room.switchTo(aKey), /보관소를 열지 못함/);
  room.openBackend = open;
  server.down = false;
  assert.equal((await room.restore()).status, 'ok');
  assert.equal(room.user.id, b.id);
  assert.ok(JSON.parse(secure.map.get('parked')).some((x) => x.userId === b.id), '두 자리에 남은 때');
  return t;
};

test('로그아웃하거나 로그인이 끝나면 세워 둔 자리에 남은 같은 계정도 지워, 비밀번호 없이 다시 들어갈 수 없다', async () => {
  for (const end of ['logout', 'expire']) {
    const { room, secure, b } = await twinLogin();
    await room[end]();
    assert.equal(room.user, null);
    assert.equal(secure.map.has('session'), false);
    const left = [...secure.map.values()].map((v) => JSON.parse(v)).flat().filter((x) => x.userId === b.id);
    assert.deepEqual(left.map((x) => Object.keys(x).sort()), end === 'expire' ? [['at', 'email', 'end', 'listed', 'name', 'serverUrl', 'tone', 'userId']] : [], `${end}: 토큰과 열쇠가 남지 않음`);
    assert.deepEqual((await room.accounts()).map((x) => [x.email, x.ended]), [['a@example.com', undefined], ...(end === 'expire' ? [['b@example.com', true]] : [])], `${end}: 다른 계정은 그대로`);
    await assert.rejects(room.switchTo(`x|${b.id}`));
  }
});

test('스스로 로그아웃하는 동안 서버가 연결을 먼저 끊어도 로그인이 끝났다고 알리지 않아요', async () => {
  const { room } = await setup();
  await room.login('a@example.com', 'correct-horse-1');
  const said = [], api = room.conn.api.bind(room.conn);
  room.on('expired', (reason) => said.push(reason));
  room.conn.api = async (method, path, ...rest) => {
    const out = await api(method, path, ...rest);
    if (path === '/api/logout') { room.conn.emit('unauthorized', 'unauthorized'); await new Promise((r) => setTimeout(r, 20)); } // 서버는 답하면서 실시간 연결을 끊어요
    return out;
  };
  await room.logout();
  assert.deepEqual(said, []);
  assert.equal(room.user, null);
  await room.login('a@example.com', 'correct-horse-1');
  room.conn.emit('unauthorized', 'password_changed');
  for (let i = 0; i < 50 && !said.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(said, ['password_changed'], '다시 로그인한 뒤 서버가 끊으면 그대로 알려요');
});

test('세워 둔 계정으로 다시 로그인하면 세워 뒀던 옛 로그인을 서버에서 끝내고, 로그아웃하면 지금 로그인도 끝낸다', async () => {
  const { room, server } = await setup();
  const a = await room.login('a@example.com', 'correct-horse-1');
  await room.park();
  await room.login('a@example.com', 'correct-horse-1');
  const outs = () => server.calls.filter((c) => c.path === '/api/logout').length;
  assert.equal(outs(), 1, '로그인하면서 바로');
  assert.equal(server.sessions.size, 1, '지금 로그인은 그대로');
  await room.logout();
  assert.equal(outs(), 2);
  assert.deepEqual(await room.accounts(), []);
  assert.ok(a.id);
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
