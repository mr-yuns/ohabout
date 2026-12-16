// 새 글 이벤트(broadcastMessage)의 차단 처리: 받는 사람마다 묻던 차단 관계를 한 번에 읽도록 바꾼 뒤에도
// 글쓴이를 차단한 사람에게는 가린 글이, 그 밖의 사람에게는 그대로의 글이 가고, 스레드 원글 요약은 보는 사람 기준으로 다시 셈.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO, PROTO_HEADER } from './support/client.js';

async function fixture(t) {
  const server = createRoomServer({ rateLimit: false });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  const raw = async (method, route, payload, token) => {
    const response = await fetch(origin + route, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw);
  const join = async (name) => {
    const email = name + '@example.com';
    const password = 'ohabout-broadcast-local-2026';
    const signed = await app('POST', '/api/signup', { email, name, password });
    server.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(signed.user.id);
    return app('POST', '/api/login', { email, password });
  };
  const a = await join('bc-a');
  const b = await join('bc-b');
  const c = await join('bc-c');
  const room = (await app('POST', '/api/rooms', { title: 'broadcast', invite: [{ userId: b.user.id }, { userId: c.user.id }] }, a.token)).room;
  await app.syncAll();
  const listen = (token) => new Promise((resolve, reject) => {
    const ws = new WebSocket(origin.replace('http', 'ws') + '/ws');
    const got = [];
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token, proto: PROTO })));
    ws.on('message', (raw) => { const m = JSON.parse(raw); got.push(m); if (m.type === 'hello') resolve({ ws, got }); });
    ws.on('error', reject);
    t.after(() => ws.close());
  });
  return { app, raw, a, b, c, room, listen };
}
const until = async (fn) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(fn()); };

test('새 글 이벤트: 차단한 사람에게만 가려서 보내고, 스레드 원글 요약은 보는 사람 기준', async (t) => {
  const { app, raw, a, b, c, room, listen } = await fixture(t);
  const route = '/api/rooms/' + room.id;
  assert.equal((await raw('PUT', '/api/me/blocks/' + c.user.id, undefined, a.token)).status, 200); // a 가 c 를 차단
  const sa = await listen(a.token);
  const sb = await listen(b.token);
  const created = (s, id) => s.got.find((m) => m.event === 'message.created' && m.data.id === id)?.data;
  // c 가 쓴 글: a 에게는 가린 글, b 에게는 그대로
  const byC = (await app('POST', route + '/messages', { body: 'from c' }, c.token)).messages.at(-1);
  await until(() => created(sa, byC.id) && created(sb, byC.id));
  assert.equal(created(sa, byC.id).concealed, true);
  assert.equal(created(sa, byC.id).body, '');
  assert.equal(created(sb, byC.id).concealed, undefined);
  assert.notEqual(created(sb, byC.id).body, '');
  // b 의 원글에 c 가 단 댓글: 원글 요약(threadRoot.thread)은 a 에게는 c 의 댓글을 세지 않고, b 에게는 셈
  const root = (await app('POST', route + '/messages', { body: 'root by b' }, b.token)).messages.at(-1);
  const reply = (await app('POST', route + '/messages', { kind: 'chat', threadId: root.id, body: 'reply by c' }, c.token)).messages.at(-1);
  await until(() => created(sa, reply.id) && created(sb, reply.id));
  assert.equal(created(sa, reply.id).concealed, true);
  assert.equal(created(sa, reply.id).threadRoot?.thread ?? null, null, 'a 에게는 보이는 댓글이 없음');
  assert.equal(created(sb, reply.id).threadRoot.thread.count, 1);
  // 차단하지 않은 사람의 댓글은 둘 다 그대로
  const replyB = (await app('POST', route + '/messages', { kind: 'chat', threadId: root.id, body: 'reply by b' }, b.token)).messages.at(-1);
  await until(() => created(sa, replyB.id));
  assert.equal(created(sa, replyB.id).concealed, undefined);
  assert.equal(created(sa, replyB.id).threadRoot.thread.count, 1);
});
