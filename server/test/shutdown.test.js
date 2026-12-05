import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket, PROTO_HEADER } from './support/client.js';

test('서버 종료는 연결된 앱의 오프라인 상태 기록까지 기다립니다', async () => {
  const service = createRoomServer({ rateLimit: false });
  let socket;
  let socketClosed;
  let closed = false;
  try {
    await new Promise(resolve => service.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${service.server.address().port}`;
    const api = appClient(async (method, path, body, token) => {
      const response = await fetch(origin + path, {
        method,
        headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, ...await response.json() };
    });
    const account = { email: 'shutdown@example.invalid', name: '종료 시험', password: 'password-test-1' };
    assert.equal((await api('POST', '/api/signup', account)).status, 200);
    const auth = await api('POST', '/api/login', account);
    const created = await api('POST', '/api/rooms', { title: '종료 시험방' }, auth.token);
    assert.equal(created.status, 200);
    socket = await openSocket(WebSocket, origin, auth.token);
    socketClosed = once(socket, 'close');
    service.db.prepare("UPDATE members SET ai_status = 'online' WHERE user_id = ?").run(auth.user.id);
    const status = service.db.prepare('SELECT ai_status FROM members WHERE room_id = ? AND user_id = ?');

    await service.close();
    closed = true;
    assert.equal(status.get(created.room.id, auth.user.id).ai_status, 'offline');
  } finally {
    if (!closed) await service.close();
    await socketClosed;
    service.db.close();
  }
});
