// Why a channel is gone, told only to the person it is gone for (GET /api/me/left-rooms): left | removed | deleted.
// Leaving together with the workspace is not listed, and neither is a channel the person is in again.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

let srv, base;
const P = {};
async function raw(method, path, body, token) {
  const res = await fetch(base + path, {
    method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...await res.json() };
}
const app = appClient(raw);
const ok = async (...args) => { const r = await app(...args); assert.equal(r.status, 200, JSON.stringify(r)); return r; };
const left = async (who) => (await ok('GET', '/api/me/left-rooms', null, P[who].token)).rooms.map((r) => { assert.ok(Date.parse(r.at)); return [r.roomId, r.why]; });
const make = async (title, spaceId, invite = ['b']) => {
  const { id } = (await ok('POST', '/api/rooms', { title, visibility: 'private', ai: 'none', spaceId, invite: invite.map((k) => ({ userId: P[k].id })) }, P.a.token)).room;
  return id;
};

before(async () => {
  srv = createRoomServer({ dbPath: ':memory:', rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  for (const k of ['a', 'b', 'c']) {
    const { user } = await app('POST', '/api/signup', { email: `${k}@example.com`, name: k, password: 'password-test-1' });
    if (k !== 'a') srv.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(user.id);
    else srv.db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(user.id);
    P[k] = { id: user.id, token: (await ok('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-1' })).token };
  }
});
after(() => srv.close());

test('left, removed and deleted channels are told only to that person, until they are back', async () => {
  const one = await make('one'), two = await make('two'), three = await make('three', undefined, []);
  assert.deepEqual(await left('b'), []);
  await ok('POST', `/api/rooms/${one}/leave`, {}, P.b.token);
  await ok('DELETE', `/api/rooms/${two}/members/${P.b.id}`, null, P.a.token);
  assert.deepEqual(await left('b'), [[one, 'left'], [two, 'removed']]);
  assert.deepEqual([await left('a'), await left('c')], [[], []]);
  await ok('DELETE', `/api/rooms/${three}`, null, P.a.token);
  assert.deepEqual(await left('a'), [[three, 'deleted']]);
  assert.ok(!Object.keys((await ok('GET', '/api/me/settings', null, P.b.token)).settings).includes('left-rooms'));
  await ok('POST', `/api/rooms/${two}/members`, { userId: P.b.id }, P.a.token);
  assert.deepEqual(await left('b'), [[one, 'left']]);
  assert.equal((await app('GET', '/api/me/left-rooms')).status, 401);
});

test('leaving with the workspace or a deleted workspace is not listed, even after an earlier removal', async () => {
  const { space } = await ok('POST', '/api/spaces', { name: 'Shop' }, P.a.token);
  await ok('POST', `/api/spaces/${space.id}/members`, { userId: P.c.id }, P.a.token);
  const id = await make('shop', space.id, ['c']);
  await ok('DELETE', `/api/rooms/${id}/members/${P.c.id}`, null, P.a.token);
  assert.deepEqual(await left('c'), [[id, 'removed']]);
  await ok('POST', `/api/rooms/${id}/members`, { userId: P.c.id }, P.a.token);
  await ok('POST', `/api/spaces/${space.id}/delete`, { confirm: true }, P.a.token);
  assert.deepEqual(await left('c'), [], 'workspace deleted');
  await ok('POST', `/api/spaces/${space.id}/restore`, {}, P.a.token);
  await ok('DELETE', `/api/spaces/${space.id}/members/${P.c.id}`, null, P.a.token);
  assert.deepEqual(await left('c'), [], 'out of the workspace');
});
