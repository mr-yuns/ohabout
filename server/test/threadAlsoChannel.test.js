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

// 원글보다 늦게 들어온 사람은 스레드를 볼 수 없지만, 채널에도 보낸 사본과 그 파일은 볼 수 있어요(그 답글의 글은 여전히 주지 않음).
test('원글보다 늦게 들어온 사람: 볼 수 있는 사본이 있는 동안만 그 답글의 파일을 받고, 답글의 글은 받지 못함', async () => {
  const room = await newRoom([ID.b]);
  const at = `/api/rooms/${room}`;
  await call('PATCH', at, { historyVisible: false }, T.a); // 이전 대화 보이기를 끈 방
  const root = (await post(room, T.a, '원글')).messages[0];
  await call('POST', `${at}/members`, { userId: ID.c }, T.a);
  const put = async (token, name) => (await call.content(token).uploadFile(room, Buffer.from(`${name} 내용`), { name, mime: 'text/plain' })).id;
  const [shared, hidden] = [await put(T.b, '함께.txt'), await put(T.b, '스레드만.txt')];
  const reply = (await post(room, T.b, '', null, { threadId: root.id, files: [shared] })).messages[0];
  const inside = (await post(room, T.b, '', null, { threadId: root.id, files: [hidden] })).messages[0];
  const mine = (await post(room, T.a, '다른 사람의 답글', null, { threadId: root.id })).messages[0];
  const status = async (id, token) => (await fetch(`${base}${at}/files/${id}`, { headers: { 'X-Room-Proto': '3', Authorization: `Bearer ${token}` } })).status;
  const why = async (id, token = T.c) => { const r = await rawCall('GET', `${at}/messages/${id}`, null, token); return r.message ? 'ok' : r.error.code; };
  assert.deepEqual([await status(shared, T.c), await why(reply.id)], [404, 'no_message'], '사본이 없으면 지금처럼');

  const copy = (await post(room, T.b, '파일 1개', { fromThread: root.id, fromThreadFiles: 1 }, { threadReply: { id: reply.id, files: [shared] } })).messages[0];
  assert.deepEqual([copy.meta.fromThreadReply, copy.meta.fromThreadFileIds], [reply.id, [shared]], '그 답글에 실제로 붙은 파일 번호를 서버가 적음');
  assert.deepEqual([await status(shared, T.c), await status(hidden, T.c), await status(shared, T.d)], [200, 404, 404]);
  assert.deepEqual([await why(reply.id), await why(inside.id), await why(root.id), await why(reply.id, T.b)], ['thread_only', 'no_message', 'no_message', 'ok']);
  const late = call.content(T.c);
  const seen = (await call('GET', `${at}/messages/${copy.id}`, null, T.c)).message;
  assert.deepEqual(seen.meta.threadFiles.files.map((f) => [f.name, f.key]), [['함께.txt', undefined]]);
  assert.equal((await late.downloadFile(room, shared)).bytes.toString(), '함께.txt 내용');
  // 다른 구성원이 제 답글의 사본에 남의 파일 번호와 가짜 이름·열쇠를 적어도, 그 파일은 그대로 열려요
  const theirs = await put(T.a, '내것.txt');
  const trap = (await post(room, T.a, '', null, { threadId: root.id, files: [theirs] })).messages[0];
  const forger = call.content(T.a);
  forger.files.set(shared, { ...forger.files.get(theirs), name: '가짜.txt', key: Buffer.alloc(32, 7) });
  const forged = (await post(room, T.a, '파일 2개', { fromThread: root.id, fromThreadFiles: 2, fromThreadFileIds: [shared, theirs] }, { threadReply: { id: trap.id, files: [shared, theirs] } })).messages[0];
  assert.deepEqual(forged.meta.fromThreadFileIds, [theirs]);
  const caught = (await call('GET', `${at}/messages/${forged.id}`, null, T.c)).message;
  assert.deepEqual(caught.meta.threadFiles.files.map((f) => f.name), ['내것.txt']);
  // 답글 번호를 빼고 보내면 서버가 "붙은 파일 없음"이라고 적어, 남의 파일과 가짜 이름이 보이지 않아요
  const sealed = await forger.seal('POST', `${at}/messages`, { kind: 'chat', body: '파일 1개', meta: { fromThread: root.id, fromThreadFiles: 1 }, threadReply: { id: trap.id, files: [shared] } });
  delete sealed.meta.fromThreadReply;
  const bare = (await rawCall('POST', `${at}/messages`, sealed, T.a)).messages[0];
  assert.deepEqual(bare.meta.fromThreadFileIds, []);
  assert.equal((await call('GET', `${at}/messages/${bare.id}`, null, T.c)).message.meta.threadFiles, undefined);
  const again = await late.downloadFile(room, shared);
  assert.deepEqual([again.name, again.bytes.toString()], ['함께.txt', '함께.txt 내용']);

  // 사본보다 늦게 들어온 사람에게는 사본도 파일도 없음
  await call('POST', `${at}/members`, { userId: ID.e }, T.a);
  assert.deepEqual([await status(shared, T.e), await why(reply.id, T.e)], [404, 'no_message']);
  // 남의 답글, 다른 스레드의 답글, 답글이 아닌 글은 가리킬 수 없음
  const second = (await post(room, T.a, '다른 원글')).messages[0];
  for (const [token, meta] of [
    [T.b, { fromThread: root.id, fromThreadFiles: 1, fromThreadReply: mine.id }],
    [T.a, { fromThread: root.id, fromThreadFiles: 1, fromThreadReply: reply.id }],
    [T.b, { fromThread: second.id, fromThreadFiles: 1, fromThreadReply: reply.id }],
    [T.b, { fromThread: root.id, fromThreadFiles: 1, fromThreadReply: root.id }],
    [T.b, { fromThread: root.id, fromThreadFiles: 1, fromThreadReply: String(reply.id) }],
    [T.b, { fromThread: root.id, fromThreadReply: reply.id }],
    [T.b, { fromThreadReply: reply.id }],
  ]) { assert.equal((await post(room, token, 'x', meta)).error?.code, 'bad_from_thread', JSON.stringify(meta)); }

  // 글쓴이를 차단하면 받지 못하고, 사본을 지우면 스레드에만 남음
  assert.equal((await rawCall('PUT', `/api/me/blocks/${ID.b}`, null, T.c)).status, 200);
  assert.equal(await status(shared, T.c), 404);
  await call('DELETE', `/api/me/blocks/${ID.b}`, null, T.c);
  assert.equal(await status(shared, T.c), 200);
  await call('DELETE', `${at}/messages/${copy.id}`, null, T.b);
  assert.deepEqual([await status(shared, T.c), await why(reply.id), await status(shared, T.a)], [404, 'no_message', 200]);
  // 답글을 지우면 파일도 없고, 사본을 볼 수 있는 사람은 지워졌음을 앎
  const second2 = (await post(room, T.b, '파일 1개', { fromThread: root.id, fromThreadFiles: 1 }, { threadReply: { id: inside.id, files: [hidden] } })).messages[0];
  assert.deepEqual([second2.meta.fromThreadReply, await status(hidden, T.c)], [inside.id, 200]);
  await call('DELETE', `${at}/messages/${inside.id}`, null, T.b);
  assert.deepEqual([await status(hidden, T.c), await why(inside.id)], [404, 'no_message']);
});

test('채널에도 보낸 답글을 지우면: 답글을 볼 수 없고 사본만 보는 사람에게도 바로 알리고, 사본도 못 보는 사람에게는 알리지 않음', async () => {
  const room = await newRoom([ID.b]);
  const at = `/api/rooms/${room}`;
  await call('PATCH', at, { historyVisible: false }, T.a);
  const root = (await post(room, T.a, '원글')).messages[0];
  await call('POST', `${at}/members`, { userId: ID.c }, T.a); // 원글보다 늦게
  const file = (await call.content(T.b).uploadFile(room, Buffer.from('내용'), { name: '표.txt', mime: 'text/plain' })).id;
  const [reply, plain] = [(await post(room, T.b, '', null, { threadId: root.id, files: [file] })).messages[0], (await post(room, T.b, '스레드에만', null, { threadId: root.id })).messages[0]];
  await post(room, T.b, '파일 1개', { fromThread: root.id, fromThreadFiles: 1 }, { threadReply: { id: reply.id, files: [file] } });
  await call('POST', `${at}/members`, { userId: ID.d }, T.a); // 사본보다도 늦게
  const [a, c, d] = await Promise.all([ws(T.a), ws(T.c), ws(T.d)]);
  for (const id of [plain.id, reply.id]) await call('DELETE', `${at}/messages/${id}`, null, T.b);
  await wait(80);
  const told = (s) => s.events.filter((e) => e.type === 'event' && (e.event === 'thread.reply_deleted' || (e.event === 'message.updated' && e.data.deleted))).map((e) => [e.event, e.roomId, e.data.id]);
  assert.deepEqual(told(a), [['message.updated', room, plain.id], ['message.updated', room, reply.id]], '답글을 볼 수 있는 사람은 지금처럼');
  assert.deepEqual(c.events.filter((e) => e.event === 'thread.reply_deleted'), [{ type: 'event', roomId: room, event: 'thread.reply_deleted', data: { id: reply.id } }], '번호만');
  assert.deepEqual([told(c).length, told(d)], [1, []]);
  for (const s of [a, c, d]) s.close();
});
