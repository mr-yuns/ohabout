// 채팅방 봇(server/src/roomBot.js, 채널마다 하나): 경로·권한(관리자·구성원·밖의 사람), 상한, 지난 열쇠·판 번호, 서버가 올리는 봇 글
// (입장 인사·60초 합치기·나감 문구·문구 매크로 답), 에이전트 매크로 표지, 봇 끔·다이렉트 메시지, 서버에는 잠긴 값만 남는지, 방·계정 지우기 정리.
// 시험은 앱처럼(support/client.js) 평문으로 보내고 평문으로 확인해요. 서버에 무엇이 남는지는 DB 를 직접 봐요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, fileTransport, openSocket } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { eraseAccountData } from '../src/db.js';
import { ROOM_MACROS_MAX } from '../src/roomBot.js';
import { until as waitFor } from './support/until.mjs';

let srv, base;
const P = {};
const sockets = [];
const PASSWORD = 'password-test-1';
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base), approve: 'grant' });

// a: 서버 관리자, b: 회사 관리자(나머지를 승인), m: 채널을 만드는 사람(채널 관리자), u: 구성원, o: 채널 밖의 사람, n1~n5: 새로 들어오는 사람
const KEYS = ['a', 'b', 'm', 'u', 'o', 'n1', 'n2', 'n3', 'n4', 'n5'];
before(async () => {
  srv = createRoomServer({ rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  for (const key of KEYS) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name: key.toUpperCase(), password: PASSWORD });
    if (P.a) {
      const id = (await call('GET', '/api/admin/users', null, P.a.token)).users.find((x) => x.email === `${key}@example.com`).id;
      if (!P.b) await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, P.a.token);
      else assert.equal((await rawCall('PATCH', `/api/org/users/${id}`, { status: 'active' }, P.b.token)).status, 200);
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: PASSWORD });
    P[key] = { id: out.user.id, token: out.token };
  }
  await call.syncAll();
});
after(async () => {
  for (const s of sockets) s.close();
  await srv.close();
});

const GREETING = '{name}님, 반가워요! 공지부터 읽어 주세요.';
const FAREWELL = '{name}님, 또 만나요.';
const MACRO_TEXT = '회의는 매주 화요일 10시예요.';
async function mkRoom(title, { history = true, visibility = 'private', invite = ['u'] } = {}) {
  const made = await call('POST', '/api/rooms', { title, visibility, invite: invite.map((k) => ({ userId: P[k].id })) }, P.m.token);
  assert.equal(made.status, 200, JSON.stringify(made.error));
  if (!history) assert.equal((await call('PATCH', `/api/rooms/${made.room.id}`, { historyVisible: false }, P.m.token)).status, 200);
  await call.syncAll();
  return made.room.id;
}
const botPath = (room) => `/api/rooms/${room}/bot`;
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.error)); return r; };
const setBot = (room, body, who = 'm') => call('PATCH', botPath(room), body, P[who].token);
const addItem = (room, body, who = 'm') => call('POST', `${botPath(room)}/items`, body, P[who].token);
const editItem = (room, iid, body, who = 'm') => call('PATCH', `${botPath(room)}/items/${iid}`, body, P[who].token);
async function invite(room, key, by = 'm') {
  ok(await call('POST', `/api/rooms/${room}/members`, { userId: P[key].id }, P[by].token));
  await call.syncAll();
}
// 그 사람이 받는 채팅방 봇 글(풀린 것)
async function botPosts(room, who, event = null) {
  const { messages } = ok(await call('GET', `/api/rooms/${room}`, null, P[who].token));
  return messages.filter((x) => x.kind === 'system' && x.meta?.event === 'room_bot' && (!event || x.meta.roomBot?.event === event));
}
// 켜진 봇과 입장·나감 항목을 갖춘 채널
async function readyRoom(title, opts = {}) {
  const room = await mkRoom(title, opts);
  ok(await setBot(room, { on: true, name: '안내 도우미' }));
  const join = ok(await addItem(room, { kind: 'join', text: GREETING })).item;
  const leave = ok(await addItem(room, { kind: 'leave', text: FAREWELL })).item;
  return { room, join, leave };
}

test('경로·권한: 구성원은 읽기만, 관리자만 켜고 고치고, 밖의 사람은 채널이 있는지도 모름. 실시간 알림으로 다시 읽음', async () => {
  const room = await mkRoom('봇 권한');
  const s = await openSocket(WebSocket, base, P.u.token);
  sockets.push(s);
  const first = ok(await call('GET', botPath(room), null, P.u.token));
  assert.deepEqual(first.bot, { on: false, name: '', rev: 0, canEdit: false, updatedAt: null });
  assert.deepEqual(first.items, []);
  assert.equal(ok(await call('GET', botPath(room), null, P.m.token)).bot.canEdit, true, '채널을 만든 사람');
  assert.equal((await call('GET', botPath(room), null, P.o.token)).status, 404, '채널 밖의 사람');
  assert.equal((await setBot(room, { on: true }, 'o')).status, 404);
  const denied = await setBot(room, { on: true }, 'u');
  assert.deepEqual([denied.status, denied.error.code], [403, 'not_owner']);
  assert.equal((await addItem(room, { kind: 'join', text: GREETING }, 'u')).status, 403);
  // 이름: 한 줄, 30자까지(앞뒤 빈칸은 다듬음), 빈 값은 앱이 기본 이름으로 그림
  assert.equal((await setBot(room, { name: '줄\n바꿈' })).error.code, 'bad_room_bot_name');
  assert.equal((await setBot(room, { name: '가'.repeat(31) })).error.code, 'bad_room_bot_name');
  assert.equal((await setBot(room, { on: 'yes' })).error.code, 'bad_room_bot');
  const on = ok(await setBot(room, { on: true, name: '  안내   도우미 ' }));
  assert.deepEqual([on.bot.on, on.bot.name, on.bot.rev], [true, '안내 도우미', 1]);
  // baseRev(읽은 판)를 주면 그사이 바뀐 이름을 덮지 않아요. 주지 않는 예전 앱은 전처럼 저장
  const late = await setBot(room, { name: '다른 이름', baseRev: 0 });
  assert.deepEqual([late.status, late.error.code, late.error.detail?.rev], [409, 'room_bot_stale', 1]);
  assert.equal(ok(await call('GET', botPath(room), null, P.m.token)).bot.name, '안내 도우미');
  assert.equal(ok(await setBot(room, { name: '안내 도우미', baseRev: 1 })).bot.rev, 1, '같은 이름이면 판도 그대로');
  await waitFor(() => s.events.some((e) => e.event === 'room.bot.changed' && e.roomId === room), '봇 바뀜 알림');
  // 항목: 관리자가 잠가 올리고 구성원이 풀어 읽음
  const join = ok(await addItem(room, { kind: 'join', text: GREETING })).item;
  assert.deepEqual([join.kind, join.mode, join.on, join.rev, join.text, join.sealedBy], ['join', 'text', true, 1, GREETING, P.m.id]);
  assert.equal(join.sealed, undefined, '푼 항목에는 잠긴 값이 없음');
  const macro = ok(await addItem(room, { kind: 'macro', name: '/회의', desc: '  회의 시간\n안내 ', text: MACRO_TEXT })).item;
  assert.deepEqual([macro.name, macro.desc, macro.mode], ['회의', '회의 시간 안내', 'text']);
  const seen = ok(await call('GET', botPath(room), null, P.u.token));
  assert.deepEqual(seen.items.map((it) => [it.kind, it.text, it.name]), [['join', GREETING, undefined], ['macro', MACRO_TEXT, '회의']]);
  assert.ok(seen.bot.rev >= 3, '항목이 바뀔 때마다 판이 오름');
  // 입장·나감은 하나씩, 모양이 맞지 않는 값은 거절
  assert.equal((await addItem(room, { kind: 'join', text: '또 인사' })).error.code, 'room_bot_item_exists');
  assert.equal((await addItem(room, { kind: 'join', mode: 'agent', text: '봇이 인사' })).error.code, 'bad_room_bot');
  assert.equal((await addItem(room, { kind: 'macro', name: '띄어 쓴 이름', text: 'x' })).error.code, 'bad_room_macro_name', '앱이 보내기 전에 막음');
  assert.equal((await addItem(room, { kind: 'leave', text: '   ' })).error.code, 'empty');
  assert.equal((await addItem(room, { kind: 'leave', text: '가'.repeat(2001) })).error.code, 'too_long');
  // 잠기지 않은 값은 서버가 받지 않음(앱이 아니라 직접 보낸 요청)
  const plain = await rawCall('POST', `${botPath(room)}/items`, { kind: 'leave', sealed: '평문 문구', keyVersion: 1 }, P.m.token);
  assert.deepEqual([plain.status, plain.error.code], [400, 'not_sealed']);
  // 지우기: 구성원은 못 하고 관리자는 함
  assert.equal((await call('DELETE', `${botPath(room)}/items/${macro.id}`, null, P.u.token)).status, 403);
  const gone = ok(await call('DELETE', `${botPath(room)}/items/${macro.id}`, null, P.m.token));
  assert.deepEqual(gone.items.map((it) => it.id), [join.id]);
  assert.equal((await call('DELETE', `${botPath(room)}/items/${macro.id}`, null, P.m.token)).error.code, 'no_room_bot_item');
  // 서버 관리자(전체 워크스페이스의 채널)도 채널 관리자예요. 구성원이어야 읽고 고쳐요.
  await invite(room, 'a');
  assert.equal(ok(await call('GET', botPath(room), null, P.a.token)).bot.canEdit, true);
});

test('상한: 매크로는 30개까지', async () => {
  const room = await mkRoom('매크로 상한');
  for (let i = 0; i < ROOM_MACROS_MAX; i++) ok(await addItem(room, { kind: 'macro', name: `m${i}`, text: `문구 ${i}` }));
  const over = await addItem(room, { kind: 'macro', name: 'over', text: '넘침' });
  assert.deepEqual([over.status, over.error.code], [409, 'too_many_room_macros']);
  assert.equal(ok(await call('GET', botPath(room), null, P.u.token)).items.length, ROOM_MACROS_MAX);
});

test('지난 열쇠·판 번호: 지금 열쇠가 아니면 key_stale, 판이 다르면 room_bot_stale. 문구 하나만 고쳐도 나머지 칸과 항목 식별자는 그대로', async () => {
  const room = await mkRoom('봇 판 번호');
  const macro = ok(await addItem(room, { kind: 'macro', name: '규칙', desc: '채널 규칙', text: '서로 존중해요.' })).item;
  const stale = await editItem(room, macro.id, { baseRev: 5, on: false });
  assert.deepEqual([stale.status, stale.error.code, stale.error.detail?.rev], [409, 'room_bot_stale', 1]);
  const edited = ok(await editItem(room, macro.id, { baseRev: 1, text: '서로 존중하고 존댓말을 써요.' })).item;
  assert.deepEqual([edited.rev, edited.name, edited.desc, edited.text, edited.uid], [2, '규칙', '채널 규칙', '서로 존중하고 존댓말을 써요.', macro.uid]);
  const toggled = ok(await editItem(room, macro.id, { baseRev: 2, on: false, mode: 'agent', sort: 3 })).item;
  assert.deepEqual([toggled.rev, toggled.on, toggled.mode, toggled.sort, toggled.text], [3, false, 'agent', 3, '서로 존중하고 존댓말을 써요.']);
  assert.equal((await editItem(room, macro.id, { baseRev: 3, sort: -1 })).error.code, 'bad_room_bot');
  // 지난 번호의 열쇠로 잠근 값(직접 보낸 요청): 서버가 돌려보내요
  const roomKey = srv.db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(room).key_version;
  const fake = `v1.${'A'.repeat(16)}.${'A'.repeat(40)}`;
  const old = await rawCall('POST', `${botPath(room)}/items`, { kind: 'join', sealed: fake, keyVersion: roomKey + 1 }, P.m.token);
  assert.deepEqual([old.status, old.error.code], [409, 'key_stale']);
  const oldEdit = await rawCall('PATCH', `${botPath(room)}/items/${macro.id}`, { baseRev: 3, sealed: fake, keyVersion: roomKey - 1 }, P.m.token);
  assert.deepEqual([oldEdit.status, oldEdit.error.code], [409, 'key_stale']);
  // 서버가 항목의 잠긴 값을 다른 종류의 항목으로 옮겨 붙이면 앱이 풀지 않아요(종류가 잠긴 안에 묶임)
  const join = ok(await addItem(room, { kind: 'join', text: GREETING })).item;
  const row = srv.db.prepare('SELECT sealed FROM room_bot_items WHERE id = ?').get(macro.id);
  srv.db.prepare('UPDATE room_bot_items SET sealed = ? WHERE id = ?').run(row.sealed, join.id);
  const swapped = ok(await call('GET', botPath(room), null, P.u.token)).items.find((it) => it.id === join.id);
  assert.deepEqual([swapped.locked, swapped.text], ['failed', '']);
});

test('입장 인사: 들어온 사람이 받고(이전 메시지 보이기 끔), 앞 인사를 볼 수 없는 다음 사람에게는 새 인사. 기존 "채널에 들어왔어요" 줄도 그대로', async () => {
  const { room, join } = await readyRoom('인사 숨김', { history: false });
  await invite(room, 'n1');
  const mine = await botPosts(room, 'n1', 'join');
  assert.equal(mine.length, 1, '들어온 사람이 자기 인사를 받음');
  assert.deepEqual(mine[0].meta.roomBot, { event: 'join', item: join.id, people: [{ id: P.n1.id, name: 'N1' }], botName: '안내 도우미', text: GREETING });
  assert.equal(mine[0].authorId, P.n1.id);
  assert.equal(mine[0].body, '채널에 들어와 채널 봇이 인사했어요.', '옛 앱이 그리는 저장 평문');
  const joinLines = (await call('GET', `/api/rooms/${room}`, null, P.m.token)).messages.filter((x) => x.kind === 'system' && x.meta?.event === 'member_join');
  assert.equal(joinLines.length, 1, '안내 줄은 그대로 남음');
  // 다음 사람은 앞 인사를 받을 수 없으니(시작점 뒤의 글만) 60초 안이라도 새 인사를 받아요
  await invite(room, 'n2');
  const second = await botPosts(room, 'n2', 'join');
  assert.deepEqual(second.map((x) => x.meta.roomBot.people.map((p) => p.id)), [[P.n2.id]]);
  assert.equal((await botPosts(room, 'm', 'join')).length, 2);
});

test('입장 인사 합치기: 60초 안에 같은 문구로 들어오면 앞 인사에 사람을 더하고, 60초가 지나거나 문구가 바뀌면 새 인사. 공개 채널에 스스로 들어와도 인사', async () => {
  const { room, join } = await readyRoom('인사 합치기', { visibility: 'public' });
  const s = await openSocket(WebSocket, base, P.m.token);
  sockets.push(s);
  await invite(room, 'n1');
  await invite(room, 'n2');
  let posts = await botPosts(room, 'n2', 'join');
  assert.equal(posts.length, 1, '인사는 하나');
  assert.deepEqual(posts[0].meta.roomBot.people, [{ id: P.n1.id, name: 'N1' }, { id: P.n2.id, name: 'N2' }]);
  await waitFor(() => s.events.some((e) => e.event === 'message.updated' && e.data?.id === posts[0].id), '합친 인사의 고침 알림');
  // 60초가 지나면 새 인사
  srv.db.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 61e3).toISOString(), posts[0].id);
  ok(await call('POST', `/api/rooms/${room}/join-public`, null, P.n3.token));
  await call.syncAll();
  posts = await botPosts(room, 'n3', 'join');
  assert.deepEqual(posts.map((x) => x.meta.roomBot.people.map((p) => p.id)), [[P.n1.id, P.n2.id], [P.n3.id]]);
  assert.equal(posts[1].meta.roomBot.text, GREETING, '들어온 사람이 풀어 읽음');
  // 관리자가 문구를 고친 뒤에 들어오면 새 인사(이미 올린 인사는 그때 문구 그대로)
  ok(await editItem(room, join.id, { baseRev: join.rev, text: '새 인사예요.' }));
  await invite(room, 'n4');
  posts = await botPosts(room, 'm', 'join');
  assert.deepEqual(posts.map((x) => x.meta.roomBot.text), [GREETING, GREETING, '새 인사예요.']);
});

test('나감 문구: 남은 사람이 받고, 60초 안이면 앞 글에 더해요. 봇이나 항목이 꺼져 있으면 아무것도 올리지 않아요', async () => {
  const { room, leave } = await readyRoom('나감', { invite: ['u', 'n1', 'n2', 'n3'] });
  ok(await call('POST', `/api/rooms/${room}/leave`, null, P.n1.token));
  ok(await call('POST', `/api/rooms/${room}/leave`, null, P.n2.token));
  let posts = await botPosts(room, 'u', 'leave');
  assert.equal(posts.length, 1);
  assert.deepEqual([posts[0].meta.roomBot.text, posts[0].meta.roomBot.people.map((p) => p.id), posts[0].body], [FAREWELL, [P.n1.id, P.n2.id], '채널에서 나가 채널 봇이 인사했어요.']);
  assert.equal((await call('GET', `/api/rooms/${room}`, null, P.u.token)).messages.filter((x) => x.meta?.event === 'member_leave').length, 2, '나감 안내 줄은 그대로');
  // 나감 항목을 끄면 올리지 않음
  ok(await editItem(room, leave.id, { baseRev: leave.rev, on: false }));
  ok(await call('POST', `/api/rooms/${room}/leave`, null, P.n3.token));
  assert.equal((await botPosts(room, 'u', 'leave')).length, 1);
  // 봇을 끄면 입장 인사도 올리지 않음
  ok(await setBot(room, { on: false }));
  await invite(room, 'n5');
  assert.equal((await botPosts(room, 'u', 'join')).length, 0);
  assert.equal((await botPosts(room, 'n5', 'join')).length, 0);
});

test('문구 매크로: 사람 글 바로 뒤에 서버가 봇 글로 답해요. 스레드·모양이 다른 값·꺼진 매크로·꺼진 봇·다른 채널의 항목은 거절', async () => {
  const room = await mkRoom('문구 매크로');
  ok(await setBot(room, { on: true, name: '' }));
  const macro = ok(await addItem(room, { kind: 'macro', name: '회의', desc: '회의 시간', text: MACRO_TEXT })).item;
  const sent = ok(await call('POST', `/api/rooms/${room}/messages`, { body: '/회의', clientId: 'macro-once-1', meta: { roomMacro: { item: macro.id } } }, P.u.token));
  assert.equal(sent.messages.length, 2, '사람 글과 봇 답');
  const [mine, reply] = sent.messages;
  assert.deepEqual([mine.kind, mine.body, mine.meta.roomMacro], ['chat', '/회의', { item: macro.id }]);
  assert.deepEqual([reply.kind, reply.authorId, reply.meta.event], ['system', P.u.id, 'room_bot']);
  assert.deepEqual(reply.meta.roomBot, { event: 'macro', item: macro.id, people: [{ id: P.u.id, name: 'U' }], botName: '', replyTo: mine.id, text: MACRO_TEXT, name: '회의', desc: '회의 시간' });
  // 다른 구성원도 풀어 읽고, 같은 clientId 로 다시 보내면 같은 두 글을 돌려줌(두 번 답하지 않음)
  assert.equal((await botPosts(room, 'm', 'macro'))[0].meta.roomBot.text, MACRO_TEXT);
  const again = ok(await call('POST', `/api/rooms/${room}/messages`, { body: '/회의', clientId: 'macro-once-1', meta: { roomMacro: { item: macro.id } } }, P.u.token));
  assert.deepEqual(again.messages.map((x) => x.id), [mine.id, reply.id]);
  assert.equal((await botPosts(room, 'm', 'macro')).length, 1);
  // 거절: 스레드 댓글, 모양이 다름, 없는 항목·꺼진 항목·꺼진 봇
  const thread = await call('POST', `/api/rooms/${room}/messages`, { body: '/회의', threadId: mine.id, meta: { roomMacro: { item: macro.id } } }, P.u.token);
  assert.deepEqual([thread.status, thread.error.code], [400, 'bad_room_macro']);
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { body: '/회의', meta: { roomMacro: { item: macro.id, extra: 1 } } }, P.u.token)).error.code, 'bad_room_macro');
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { body: '/회의', meta: { roomMacro: { item: 999999 } } }, P.u.token)).error.code, 'room_macro_off');
  ok(await editItem(room, macro.id, { baseRev: macro.rev, on: false }));
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { body: '/회의', meta: { roomMacro: { item: macro.id } } }, P.u.token)).error.code, 'room_macro_off');
  ok(await editItem(room, macro.id, { baseRev: macro.rev + 1, on: true }));
  ok(await setBot(room, { on: false }));
  const off = await call('POST', `/api/rooms/${room}/messages`, { body: '/회의', meta: { roomMacro: { item: macro.id } } }, P.u.token);
  assert.deepEqual([off.status, off.error.code], [409, 'room_macro_off']);
  assert.equal((await botPosts(room, 'm', 'macro')).length, 1, '거절된 매크로는 글도 답도 없음');
  // 다른 채널의 항목 번호로는 부를 수 없음
  const other = await mkRoom('다른 채널');
  ok(await setBot(other, { on: true }));
  assert.equal((await call('POST', `/api/rooms/${other}/messages`, { body: '/회의', meta: { roomMacro: { item: macro.id } } }, P.u.token)).error.code, 'room_macro_off');
});

test('에이전트 매크로: 판 번호와 부른 사람의 봇 호출을 확인해 표지만 남기고 봇 글은 올리지 않아요', async () => {
  const room = await mkRoom('에이전트 매크로');
  ok(await setBot(room, { on: true }));
  const macro = ok(await addItem(room, { kind: 'macro', mode: 'agent', name: '요약', desc: '최근 메시지 요약', text: '최근 메시지를 세 줄로 요약해 주세요.' })).item;
  ok(await call('POST', `/api/rooms/${room}/join`, { ai: 'claude' }, P.u.token));
  const s = await openSocket(WebSocket, base, P.u.token);
  sockets.push(s);
  s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online', mentionStatus: 'online', mentionProvider: 'claude', mentionDevice: 'macro-device' }));
  for (let n = 0; n < 100; n++) {
    const { members } = await call('GET', `/api/rooms/${room}`, null, P.m.token);
    if (members.some((x) => x.userId === P.u.id && x.aiMentionStatus === 'online')) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  const noBot = await call('POST', `/api/rooms/${room}/messages`, { body: '/요약', meta: { roomMacro: { item: macro.id, rev: macro.rev } } }, P.u.token);
  assert.deepEqual([noBot.status, noBot.error.code], [400, 'room_macro_needs_bot']);
  const oldRev = await call('POST', `/api/rooms/${room}/messages`, { body: '/요약', meta: { roomMacro: { item: macro.id, rev: macro.rev + 1 }, aiMentions: [P.u.id] } }, P.u.token);
  assert.deepEqual([oldRev.status, oldRev.error.code, oldRev.error.detail?.rev], [409, 'room_macro_changed', macro.rev]);
  const sent = ok(await call('POST', `/api/rooms/${room}/messages`, { body: '/요약 결정 사항 위주로', meta: { roomMacro: { item: macro.id, rev: macro.rev }, aiMentions: [P.u.id] } }, P.u.token));
  assert.equal(sent.messages.length, 1, '봇 글은 서버가 올리지 않음');
  assert.deepEqual(sent.messages[0].meta.roomMacro, { item: macro.id, rev: macro.rev });
  assert.deepEqual(sent.messages[0].meta.aiMentions, [P.u.id], '부른 사람의 봇이 맡음');
  assert.equal((await botPosts(room, 'm')).length, 0);
});

test('다이렉트 메시지에는 채팅방 봇이 없어요', async () => {
  const dm = await call('POST', '/api/dm', { userId: P.u.id }, P.m.token);
  assert.equal(dm.status, 200, JSON.stringify(dm.error));
  const id = dm.room.id;
  await call.syncAll();
  const read = await call('GET', botPath(id), null, P.m.token);
  assert.deepEqual([read.status, read.error.code], [400, 'dm_room']);
  assert.equal((await setBot(id, { on: true })).error.code, 'dm_room');
  assert.equal((await call('POST', `/api/rooms/${id}/messages`, { body: '/회의', meta: { roomMacro: { item: 1 } } }, P.m.token)).error.code, 'bad_room_macro');
});

test('서버에는 잠긴 값만: 문구·매크로 이름·설명이 DB 어디에도 평문으로 없어요', async () => {
  const { room } = await readyRoom('평문 없음');
  const SECRET = { text: '비밀 문구 SECRET-TEXT-비밀7731표지', name: '비밀매크로7731', desc: '비밀 설명 SECRET-DESC-비밀7731표지' };
  const macro = ok(await addItem(room, { kind: 'macro', ...SECRET })).item;
  ok(await call('POST', `/api/rooms/${room}/messages`, { body: '/비밀매크로7731', meta: { roomMacro: { item: macro.id } } }, P.u.token));
  await invite(room, 'n1');
  const tables = srv.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  for (const table of tables) {
    for (const row of srv.db.prepare(`SELECT * FROM "${table}"`).all()) {
      const flat = JSON.stringify(row);
      for (const v of [...Object.values(SECRET), GREETING, '비밀7731표지']) assert.ok(!flat.includes(v), `${table} 에 평문 ${v}`);
    }
  }
  // 봇 글은 항목의 잠긴 값을 복사해 둬요(나중에 고쳐도 이미 올린 글은 그때 문구)
  const post = srv.db.prepare("SELECT meta FROM messages WHERE room_id = ? AND json_extract(meta, '$.roomBot.event') = 'macro'").get(room);
  const stored = JSON.parse(post.meta).roomBot;
  assert.equal(stored.sealed, srv.db.prepare('SELECT sealed FROM room_bot_items WHERE id = ?').get(macro.id).sealed);
  assert.deepEqual(stored.people, [P.u.id], 'DB 에는 사람 번호만(이름은 내보낼 때 붙임)');
  ok(await editItem(room, macro.id, { baseRev: macro.rev, text: '고친 문구' }));
  assert.equal((await botPosts(room, 'm', 'macro'))[0].meta.roomBot.text, SECRET.text);
});

test('정리: 채널을 지우면 봇 설정·항목도 지우고, 계정을 지우면 그 사람이 잠근 항목을 지우고 이름 표시를 비워요', async () => {
  // 채널 지우기(혼자 남은 채널만 지울 수 있음)
  const solo = await mkRoom('혼자 채널', { invite: [] });
  ok(await setBot(solo, { on: true, name: '봇' }));
  ok(await addItem(solo, { kind: 'join', text: GREETING }));
  ok(await call('DELETE', `/api/rooms/${solo}`, null, P.m.token));
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_bots WHERE room_id = ?').get(solo).n, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_bot_items WHERE room_id = ?').get(solo).n, 0);
  // 계정 지우기: 서버 관리자 a 가 채널 관리자로 항목을 잠가 둔 뒤 계정을 지움
  const room = await mkRoom('계정 지우기', { invite: ['u', 'a'] });
  ok(await setBot(room, { on: true }, 'a'));
  const mine = ok(await addItem(room, { kind: 'join', text: GREETING }, 'a')).item;
  const theirs = ok(await addItem(room, { kind: 'leave', text: FAREWELL }, 'm')).item;
  ok(await editItem(room, theirs.id, { baseRev: theirs.rev, sort: 2 }, 'a'));
  assert.equal(eraseAccountData(srv.db, P.a.id, new Date().toISOString(), Buffer.alloc(32, 7)), true);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_bot_items WHERE id = ?').get(mine.id).n, 0, '지운 사람이 잠근 문구');
  const kept = { ...srv.db.prepare('SELECT created_by, updated_by, sealed_by FROM room_bot_items WHERE id = ?').get(theirs.id) };
  assert.deepEqual(kept, { created_by: P.m.id, updated_by: null, sealed_by: P.m.id });
  assert.equal(srv.db.prepare('SELECT updated_by FROM room_bots WHERE room_id = ?').get(room).updated_by, null);
});
