import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, fileTransport, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-moderation-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base) });
const P = {};
let room;
const count = (room) => srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND kind = 'chat'").get(room).n;

test('준비: 두 사람과 방 하나', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래']]) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (key !== 'a') await call('POST', `/api/admin/users/${(await call('GET', '/api/admin/users', null, P.a.token)).users.find((u) => u.email === `${key}@example.com`).id}`, { status: 'active', orgAdmin: false }, P.a.token);
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  room = (await call('POST', '/api/rooms', { title: '보내기 시험', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
  assert.ok(room);
  await call('POST', `/api/rooms/${room}/join`, { role: 'QA', ai: 'none' }, P.b.token);
});

test('local checks stop channel, DM, reply, edit, bot and file posts before publication', async () => {
  const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
  for (const id of [room, dm]) {
    const path = `/api/rooms/${id}/messages`;
    const client = call.content(P.a.token);
    const file = await client.uploadFile(id, Buffer.from('89504e470d0a1a0a', 'hex'), { name: 'test.png', mime: 'image/png' });
    const clean = (await call('POST', path, { body: 'safe', files: [file.id] }, P.a.token)).messages[0];
    const before = count(id);
    const bad = 'I will kill you';
    for (const fields of [{ body: bad }, { body: bad, threadId: clean.id }, { body: bad, asAi: true }, { body: 'summary', asAi: true, relay: { original: bad } }]) {
      assert.equal((await call('POST', path, fields, P.a.token)).error.code, 'blocked_threat');
    }
    assert.equal((await call('PATCH', path + '/' + clean.id, { body: bad }, P.a.token)).error.code, 'blocked_threat');
    assert.equal((await call('POST', `/api/rooms/${id}/bot/items`, { kind: 'join', text: bad }, P.a.token)).error.code, 'blocked_threat');
    await assert.rejects(client.uploadFile(id, Buffer.from(bad), { name: 'note.txt', mime: 'text/plain' }), { code: 'blocked_threat' });
    assert.equal(count(id), before);
    const seen = await call('GET', path + '/' + clean.id, null, P.b.token);
    assert.equal(seen.message.body, 'safe');
    assert.equal(seen.message.meta.files[0].name, 'test.png');
  }
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM files').get().n, 2);
});
