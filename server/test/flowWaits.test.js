// flowWaits (code-only option of createRoomServer, used by the flow simulator): the advance waits the server uses for /api/my-turn
// and the stage/advance permission. Default servers keep the normal waits (2 minutes for the first stage right after the channel is made).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';

async function firstStageUntil(options) {
  const srv = createRoomServer({ rateLimit: false, ...options });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw, { files: fileTransport(() => base) });
  try {
    await call('POST', '/api/signup', { email: 'owner@example.com', name: 'Owner', password: 'password-test-1' });
    const token = (await call('POST', '/api/login', { email: 'owner@example.com', password: 'password-test-1' })).token;
    const made = await call('POST', '/api/rooms', { title: 'Waits', kind: 'feature', visibility: 'private', stages: [{ label: 'Review' }, { label: 'Build' }, { label: 'Done' }] }, token);
    assert.equal(made.status, 200);
    const room = made.room;
    await call('POST', `/api/rooms/${room.id}/join`, { role: 'Lead', ai: 'claude' }, token);
    await call('POST', `/api/rooms/${room.id}/stage/pass`, { stageId: room.stages[0].id, byAi: true }, token);
    const row = (await call('GET', '/api/my-turn', null, token)).advances.find((x) => x.roomId === room.id);
    assert.equal(row?.pending, true);
    return Date.parse(row.until) - Date.parse(room.createdAt);
  } finally {
    await srv.close();
  }
}

test('flowWaits.firstMs shortens the first-stage wait; without it the server keeps 2 minutes', async () => {
  assert.equal(await firstStageUntil({}), 2 * 60e3);
  assert.equal(await firstStageUntil({ flowWaits: { firstMs: 15e3 } }), 15e3);
});
