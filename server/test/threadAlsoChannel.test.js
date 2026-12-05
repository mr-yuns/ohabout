// 스레드 답글을 채널에도 올리기: 같은 글을 채널 본문에 한 번 더 보내고 meta.fromThread(원글 번호)만 표시해요. 서버는 본문을 읽지 않아요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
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

const call = appClient(rawCall, { files: fileTransport(() => base) });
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

test('스레드 답글을 채널에도: 채널 글에 fromThread 표시가 남고, 잘못된 원글·답글 안에서는 거절', async () => {
  const room = await newRoom([ID.b]);
  const root = (await post(room, T.a, '원글')).messages[0];
  const reply = (await post(room, T.b, '답글', null, { threadId: root.id })).messages[0];
  assert.equal(reply.threadId, root.id);
  const copy = (await post(room, T.b, '답글', { fromThread: root.id })).messages[0];
  assert.equal(copy.meta.fromThread, root.id);
  assert.equal(copy.threadId, null); // 채널 본문에 보임
  const timeline = (await call('GET', `/api/rooms/${room}`, null, T.a)).messages || [];
  assert.ok(timeline.some((m) => m.id === copy.id));
  const bad = await rawCall('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: 'x', meta: { fromThread: 999999 } }, T.b);
  assert.equal(bad.status, 400);
  const inThread = await rawCall('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: 'x', threadId: root.id, meta: { fromThread: root.id } }, T.b);
  assert.equal(inThread.status, 400);
  const other = await newRoom([]);
  const cross = await rawCall('POST', `/api/rooms/${other}/messages`, { kind: 'chat', body: 'x', meta: { fromThread: root.id } }, T.a);
  assert.equal(cross.status, 400);
});

test('스레드 답글에 첨부가 있으면: 같은 파일을 사본에 다시 붙이면 거절, 사본에는 파일 수(fromThreadFiles)만 표시', async () => {
  const room = await newRoom([ID.b]);
  const root = (await post(room, T.a, '원글')).messages[0];
  const fileId = (await call.content(T.b).uploadFile(room, Buffer.from('첨부 내용'), { name: '표.txt', mime: 'text/plain' })).id;
  const reply = (await post(room, T.b, '파일을 올려요', null, { threadId: root.id, files: [fileId] })).messages[0];
  assert.equal(reply.threadId, root.id);
  // 이미 답글에 붙은 파일은 사본에 다시 붙일 수 없어요.
  const again = await rawCall('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: 'x', files: [fileId], meta: { fromThread: root.id } }, T.b);
  assert.equal(again.status, 400);
  assert.equal(again.error?.code, 'bad_file');
  const copy = (await post(room, T.b, '파일을 올려요', { fromThread: root.id, fromThreadFiles: 1 })).messages[0];
  assert.equal(copy.meta.fromThread, root.id);
  assert.equal(copy.meta.fromThreadFiles, 1);
  assert.equal(copy.meta.files, undefined);
  for (const bad of [0, -1, 99, 1.5, '2']) {
    const r = await rawCall('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: 'x', meta: { fromThread: root.id, fromThreadFiles: bad } }, T.b);
    assert.equal(r.status, 400, `fromThreadFiles ${bad}`);
  }
  const lone = await rawCall('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: 'x', meta: { fromThreadFiles: 1 } }, T.b);
  assert.equal(lone.status, 400); // 원글 표시 없이는 받지 않음
});
