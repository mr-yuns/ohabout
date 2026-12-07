// 서비스 봇 글의 이름 표시(서비스 봇 v2, 표시 고침): 서버가 만드는 요약·알림이 봇 글을 주인의 "○○님의 봇"·별칭이 아니라 봇 이름으로 실어요.
// - 대화 목록 마지막 글(GET /api/rooms): meta.svcBot 이 실리고 주인 별칭(authorBotAlias)은 싣지 않음, 앱 내용 계층이 줄인 사본에 svcName 을 실음
// - 글 하나(GET …/messages/:id, 폰 잠금 화면 미리보기가 씀)·실시간 새 글 이벤트: 별칭 없음
// - 고정 글(pins): svcName
// - 알림(소켓 notify·폰 푸시 문구): from = 봇 이름, fromBot·fromSvc, 문구 "서비스 봇 ‘CI 지킴이’가 내 메시지에 답장했어요"
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer, PUSH_TEXT } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, raw;
const T = {};
const ID = {};
let room;
const sockets = [];

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', serviceBots: true });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const peer = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${peer.id}`, { status: 'active' }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '이름 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  // 주인에게 사람의 봇 별칭이 있어도 서비스 봇 글에는 쓰이지 않아야 해요
  assert.equal((await call('PUT', '/api/me/bot', { alias: '도우미' }, T.me)).bot.name, '도우미');
  ID.guard = (await call('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: 'mac-a' }, T.me)).bot.id;
  assert.equal((await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.guard }, T.me)).status, 200);
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

async function waitFor(pred, what) {
  for (let n = 0; n < 300; n++) { const v = pred(); if (v) return v; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail(`${what} 을(를) 받지 못했어요`);
}

test('서비스 봇 글: 목록 마지막 글·글 하나·새 글 이벤트에 주인 별칭이 실리지 않고, 알림은 봇 이름·fromSvc', async () => {
  const s = await openSocket(WebSocket, base, T.peer);
  sockets.push(s);
  const asked = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '빌드가 깨졌어요' }, T.peer)).messages[0];
  const out = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '원인을 찾았어요', meta: { svcBot: { id: ID.guard }, replyTo: asked.id } }, T.me);
  assert.equal(out.status, 200, JSON.stringify(out.error));
  const botMsg = out.messages[0];

  const created = await waitFor(() => s.events.find((e) => e.event === 'message.created' && e.data?.id === botMsg.id), '새 글 이벤트');
  assert.equal(created.data.authorBotAlias, undefined, '서비스 봇 글에는 주인 별칭을 싣지 않음');
  assert.equal(created.data.meta.svcBot.name, 'CI 지킴이');
  const note = await waitFor(() => s.events.find((e) => e.type === 'notify' && e.kind === 'reply' && e.messageId === botMsg.id), '답장 알림');
  assert.equal(note.from, 'CI 지킴이');
  assert.equal(note.fromBot, true);
  assert.equal(note.fromSvc, true);
  assert.equal(PUSH_TEXT.reply(note), '서비스 봇 ‘CI 지킴이’가 내 메시지에 답장했어요');
  assert.equal(PUSH_TEXT.chat({ from: '봇방', fromBot: true, fromSvc: true }), '서비스 봇 ‘봇방’이 메시지를 보냈어요', '받침에 맞는 조사');

  // 사람의 봇 글은 그대로 별칭
  const personal = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '사람의 봇 답', meta: { replyTo: asked.id } }, T.me)).messages[0];
  const pNote = await waitFor(() => s.events.find((e) => e.type === 'notify' && e.kind === 'reply' && e.messageId === personal.id), '사람의 봇 답장 알림');
  assert.equal(pNote.from, '도우미');
  assert.equal(pNote.fromSvc, undefined);

  // 글 하나(폰 잠금 화면 미리보기)
  const one = await raw('GET', `/api/rooms/${room}/messages/${botMsg.id}`, null, T.peer);
  assert.equal(one.message.authorBotAlias, undefined);
  assert.equal(one.message.meta.svcBot.name, 'CI 지킴이');
  assert.equal((await raw('GET', `/api/rooms/${room}/messages/${personal.id}`, null, T.peer)).message.authorBotAlias, '도우미');

  // 마지막 글을 봇 글로 되돌려 대화 목록을 봐요: 서버 원문에는 meta.svcBot, 앱 내용 계층이 줄인 사본에는 svcName
  const again = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '다시 돌렸어요', meta: { svcBot: { id: ID.guard } } }, T.me)).messages[0];
  const rawList = await raw('GET', '/api/rooms', null, T.peer);
  const rawLast = rawList.rooms.find((r) => r.id === room).last;
  assert.equal(rawLast.id, again.id);
  assert.equal(rawLast.authorBotAlias, undefined);
  assert.equal(rawLast.meta.svcBot.name, 'CI 지킴이');
  const opened = (await call('GET', '/api/rooms', null, T.peer)).rooms.find((r) => r.id === room).last;
  assert.equal(opened.svcName, 'CI 지킴이');
  assert.equal(opened.authorBotAlias, undefined);
  assert.equal(opened.authorName, '나주인');

  // 고정 글
  const pinned = await call('POST', `/api/rooms/${room}/messages/${again.id}/pin`, { on: true }, T.peer);
  assert.equal(pinned.status, 200, JSON.stringify(pinned.error));
  const pin = pinned.pins.find((p) => p.messageId === again.id);
  assert.equal(pin.svcName, 'CI 지킴이');
  await call('POST', `/api/rooms/${room}/messages/${personal.id}/pin`, { on: true }, T.peer);
  const pins = (await call('GET', `/api/rooms/${room}`, null, T.peer)).pins;
  assert.equal(pins.find((p) => p.messageId === personal.id).svcName, undefined, '사람의 봇 글은 svcName 없음');
  assert.equal(pins.find((p) => p.messageId === again.id).svcName, 'CI 지킴이');
});
