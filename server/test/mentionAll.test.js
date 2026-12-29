// 전체 언급(@ALL) 시험: 본문은 잠겨 있어 앱이 meta.mentionAll 로 알리고, 서버는 글을 받을 수 있는 구성원 전원(글쓴이 빼고)을 불린 사람으로 다룹니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'a@example.com', name: '가나', password: 'password-test-1' });
  T.a = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' })).token;
  for (const key of ['b', 'c', 'd', 'e']) {
    const email = `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name: `사용자${key}`, password: 'password-test-2' });
    const approved = key === 'b'
      ? await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, T.a)
      : await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, T.b);
    assert.equal(approved.status, 200, approved.error?.message);
    T[key] = (await call('POST', '/api/login', { email, password: 'password-test-2' })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.a)).users) ID[u.email.split('@')[0]] = u.id;
});
after(() => srv.close());

const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') resolve(s);
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const newRoom = async (invite) => (await call('POST', '/api/rooms', { title: `전체 언급 ${Math.random()}`, visibility: 'private', invite: invite.map((userId) => ({ userId })) }, T.a)).room.id;
const post = (roomId, token, body, meta, extra = {}) => call('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body, ...(meta ? { meta } : {}), ...extra }, token);
const mentionsOf = (s) => s.events.filter((e) => e.type === 'notify' && e.kind === 'mention');

test('전체 언급: 글을 받을 수 있는 구성원 전원에게 멘션 알림이 가고, 글쓴이와 구성원이 아닌 사람은 빠지며, 글에는 표시만 남음', async () => {
  const room = await newRoom([ID.b, ID.c]);
  const [sa, sb, sc, sd] = [await ws(T.a), await ws(T.b), await ws(T.c), await ws(T.d)];
  const m = (await post(room, T.a, '@ALL 모여 주세요', { mentionAll: true })).messages[0];
  await wait(80);
  assert.equal(m.meta.mentionAll, true);
  assert.equal(m.meta.mentions, undefined); // 사람 번호를 풀어 넣지 않음
  for (const s of [sb, sc]) assert.equal(mentionsOf(s).filter((n) => n.messageId === m.id).length, 1);
  assert.equal(mentionsOf(sa).length, 0); // 글쓴이
  assert.equal(mentionsOf(sd).length, 0); // 구성원이 아님
  // 표시가 없으면 본문에 @ALL 이 있어도 알리지 않음(서버는 본문을 읽지 않음)
  await post(room, T.a, '@ALL 표시 없음');
  await wait(60);
  assert.equal(mentionsOf(sb).length, 1);
  // 알림을 끈 방에서도 멘션은 오고, 알림에는 muted 표시가 붙음(앱이 기존 규칙대로 알림)
  await call('PATCH', `/api/rooms/${room}/prefs`, { muted: true }, T.c);
  await post(room, T.a, '@ALL 한 번 더', { mentionAll: true });
  await wait(60);
  assert.equal(mentionsOf(sc).length, 2);
  assert.equal(mentionsOf(sc)[1].muted, true);
  for (const s of [sa, sb, sc, sd]) s.close();
});

test('전체 언급: 구성원이 아닌 사람은 보낼 수 없고, 값은 불리언만 받음', async () => {
  const room = await newRoom([ID.b]);
  assert.equal((await post(room, T.d, '@ALL', { mentionAll: true })).status, 404);
  for (const bad of ['true', 1, {}, [true]]) {
    const r = await post(room, T.a, '@ALL', { mentionAll: bad });
    assert.equal(r.status, 400);
    assert.equal(r.error.code, 'bad_mention_all');
  }
  // false 는 그냥 일반 글
  const plain = (await post(room, T.a, '평범한 글', { mentionAll: false })).messages[0];
  assert.equal(plain.meta.mentionAll, undefined);
});

test('전체 언급: 한 사람이 한 방에서 1분에 3번까지, 넘으면 400 과 짧은 안내(다른 방과 다른 사람은 따로 셈)', async () => {
  const room = await newRoom([ID.b]);
  const other = await newRoom([ID.b]);
  for (let i = 0; i < 3; i++) assert.equal((await post(room, T.a, '@ALL', { mentionAll: true })).status, 200);
  const over = await post(room, T.a, '@ALL 또', { mentionAll: true });
  assert.equal(over.status, 400);
  assert.equal(over.error.code, 'mention_all_too_fast');
  assert.equal(over.error.message, '잠시 뒤에 다시 멘션해 주세요.');
  // 거절된 글은 올라가지 않음
  assert.equal((await call('GET', `/api/rooms/${room}`, null, T.a)).messages.length, 3);
  assert.equal((await post(other, T.a, '@ALL', { mentionAll: true })).status, 200); // 다른 방
  assert.equal((await post(room, T.b, '@ALL', { mentionAll: true })).status, 200); // 다른 사람
  assert.equal((await post(room, T.a, '표시 없는 글')).status, 200); // 표시가 없으면 제한과 무관
});

test('전체 언급: 나중에 들어온 사람은 그 전의 글로 알림도 안 읽음도 받지 않고, 스레드 댓글은 참여하지 않은 사람에게도 안 읽음으로 셈', async () => {
  const room = await newRoom([ID.b]);
  await post(room, T.a, '@ALL 먼저 쓴 글', { mentionAll: true });
  const invited = await call('POST', `/api/rooms/${room}/members`, { userId: ID.e }, T.a);
  assert.equal(invited.status, 200);
  const se = await ws(T.e);
  await wait(60);
  assert.equal(mentionsOf(se).length, 0);
  const row = async (token) => (await call('GET', '/api/rooms', null, token)).rooms.find((r) => r.id === room);
  assert.equal((await row(T.e)).unread, 0);
  // 들어온 뒤의 원글에 단 전체 언급 댓글: 원글을 쓰지 않은 사람도 안 읽음으로 셈
  const fresh = (await post(room, T.a, '들어온 뒤의 원글')).messages[0];
  await call('POST', `/api/rooms/${room}/read`, { lastId: fresh.id }, T.e);
  await call('POST', `/api/rooms/${room}/read`, { lastId: fresh.id }, T.b);
  const before = (await row(T.e)).unread;
  const reply = (await post(room, T.a, '@ALL 댓글', { mentionAll: true }, { threadId: fresh.id })).messages[0];
  await wait(60);
  assert.equal((await row(T.e)).unread, before + 1);
  assert.equal((await row(T.b)).unread, 1);
  assert.equal(mentionsOf(se).filter((n) => n.messageId === reply.id && n.threadId === fresh.id).length, 1);
  se.close();
});

test('전체 언급을 고쳐 넣으면 처음 켜질 때만 모두에게 알리고, 고쳐 빼면 표시를 지움(보내지 않으면 그대로)', async () => {
  const room = await newRoom([ID.b, ID.c]);
  const [sb, sc] = [await ws(T.b), await ws(T.c)];
  const m = (await post(room, T.a, '그냥 글')).messages[0];
  const edit = (body, extra = {}) => call('PATCH', `/api/rooms/${room}/messages/${m.id}`, { body, ...extra }, T.a);
  const on = (await edit('@ALL 확인 부탁', { mentionAll: true })).message;
  await wait(80);
  assert.equal(on.meta.mentionAll, true);
  for (const s of [sb, sc]) assert.equal(mentionsOf(s).filter((n) => n.messageId === m.id).length, 1);
  await edit('@ALL 확인 부탁해요', { mentionAll: true }); // 이미 켜져 있으면 다시 알리지 않음
  await wait(60);
  for (const s of [sb, sc]) assert.equal(mentionsOf(s).filter((n) => n.messageId === m.id).length, 1);
  assert.equal((await edit('오타만 고침')).message.meta.mentionAll, true); // 값을 보내지 않으면 그대로
  const off = (await edit('전체 멘션 뺌', { mentionAll: false })).message;
  assert.equal(off.meta.mentionAll, undefined);
  await edit('@ALL 다시 넣음', { mentionAll: true }); // 뺐다가 다시 넣어도 그 글에서는 다시 알리지 않음
  await wait(60);
  for (const s of [sb, sc]) assert.equal(mentionsOf(s).filter((n) => n.messageId === m.id).length, 1);
  sb.close(); sc.close();
});
