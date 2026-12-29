// 방 변경(PATCH)에서 바뀌는 값이 없으면 갱신 시각(updated_at)을 그대로 둡니다(보관함 순서가 이유 없이 올라가지 않게).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, token;
const call = appClient(async (method, path, body, auth) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
});

before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  // 가입할 때의 이름도 같은 규칙(cleanName)으로 정리합니다.
  await call('POST', '/api/signup', { email: 'dev@example.com', name: '👩‍💻 김개발', password: 'password-test-1' });
  token = (await call('POST', '/api/login', { email: 'dev@example.com', password: 'password-test-1' })).token;
});
after(() => srv.close());

test('같은 보관 요청을 다시 보내도 갱신 시각이 그대로', async () => {
  const room = (await call('POST', '/api/rooms', { title: '보관 시험', visibility: 'private' }, token)).room;
  await call('PATCH', `/api/rooms/${room.id}`, { archived: true }, token);
  const row = async () => (await call('GET', '/api/rooms?archived=1', null, token)).rooms.find((r) => r.id === room.id);
  const first = (await row())?.updatedAt;
  assert.ok(first);
  await new Promise((r) => setTimeout(r, 20));
  await call('PATCH', `/api/rooms/${room.id}`, { archived: true }, token);
  assert.equal((await row()).updatedAt, first);
});

test('이름이 한도보다 긴 글자 하나여도 빈 값이 되지 않음', async () => {
  const name = (await call('PATCH', '/api/me', { name: 'a' + '́'.repeat(40) }, token)).user?.name;
  assert.ok(name && name.length > 0 && name.length <= 30, JSON.stringify(name));
});
