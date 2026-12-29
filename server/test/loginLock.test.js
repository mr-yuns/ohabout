import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

test('로그인을 여러 번 틀려 막히면 남은 초(detail.retryAfter)를 알려 줌', async (t) => {
  const server = createRoomServer({ rateLimit: false });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  const raw = async (method, route, payload) => {
    const response = await fetch(origin + route, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload) });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw);
  const email = 'lock-user@example.com';
  assert.equal((await app('POST', '/api/signup', { email, name: '잠금 시험', password: 'ohabout-lock-local-2026' })).status, 200);
  let last;
  for (let i = 0; i < 9; i++) last = await app('POST', '/api/login', { email, password: 'wrong-password-' + i });
  assert.equal(last.status, 429);
  assert.equal(last.error.code, 'locked');
  assert.ok(Number.isInteger(last.error.detail?.retryAfter) && last.error.detail.retryAfter > 0 && last.error.detail.retryAfter <= 600, JSON.stringify(last.error));
});
