// Piece 4 task 1: the per-person sealed key `style:mine` (user_sealed). The server never reads the content.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call;
const T = {};
const ID = {};
let room;
const sockets = [];

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const k of ['me', 'peer', 'outsider']) {
    await call('POST', '/api/signup', { email: `${k}@example.com`, name: `user ${k}`, password: `password-${k}-1` });
  }
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.filter((u) => u.status === 'pending');
  const first = pending.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${first.id}`, { status: 'active', orgAdmin: true }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  const out = pending.find((u) => u.email === 'outsider@example.com');
  assert.equal((await call('PATCH', `/api/org/users/${out.id}`, { status: 'active', spaceKeys: [] }, T.peer)).status, 200);
  T.outsider = (await call('POST', '/api/login', { email: 'outsider@example.com', password: 'password-outsider-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: 'style test', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

const body = (kind, rev, fill = 'A') => `s1.${kind}.${rev}.v1.${fill.repeat(43)}.${fill.repeat(16)}.${fill.repeat(64)}.v1.${fill.repeat(16)}.${fill.repeat(80)}`;
const KEY = 'style:mine';

test('style:mine round trip: empty, put, stale, and the change notice reaches only my sockets without a body', async () => {
  assert.deepEqual(await call('GET', `/api/me/sealed/${KEY}`, null, T.me), { status: 200, key: KEY, rev: 0, body: null, updatedAt: null });
  const mine = await openSocket(WebSocket, base, T.me);
  const theirs = await openSocket(WebSocket, base, T.peer);
  sockets.push(mine, theirs);
  const got = { me: [], peer: [] };
  mine.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'sealed.changed') got.me.push(x); });
  theirs.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'sealed.changed') got.peer.push(x); });
  const put1 = await call('PUT', `/api/me/sealed/${KEY}`, { baseRev: 0, body: body('style', 1) }, T.me);
  assert.equal(put1.status, 200, JSON.stringify(put1.error));
  assert.equal(put1.rev, 1);
  const stale = await call('PUT', `/api/me/sealed/${KEY}`, { baseRev: 0, body: body('style', 1, 'B') }, T.me);
  assert.equal(stale.status, 409);
  assert.equal(stale.error.code, 'stale');
  assert.equal(stale.error.detail.rev, 1);
  assert.equal(stale.error.detail.body, body('style', 1));
  assert.equal((await call('PUT', `/api/me/sealed/${KEY}`, { baseRev: 1, body: body('style', 2) }, T.me)).rev, 2);
  assert.deepEqual((await call('GET', '/api/me/sealed?prefix=style:', null, T.me)).items.map((x) => [x.key, x.rev]), [[KEY, 2]]);
  for (let n = 0; n < 50 && got.me.length < 2; n++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(got.me.map((x) => x.rev), [1, 2]);
  assert.ok(got.me.every((x) => x.key === KEY && x.body === undefined && typeof x.updatedAt === 'string'));
  assert.equal(got.peer.length, 0);
});

test('another user cannot read my style:mine; each user reads their own row only', async () => {
  assert.equal((await call('GET', `/api/me/sealed/${KEY}`, null, T.peer)).rev, 0);
  assert.equal((await call('PUT', `/api/me/sealed/${KEY}`, { baseRev: 0, body: body('style', 1, 'C') }, T.peer)).rev, 1);
  assert.equal((await call('GET', `/api/me/sealed/${KEY}`, null, T.me)).body, body('style', 2));
  assert.equal((await call('GET', `/api/me/sealed/${KEY}`, null, T.peer)).body, body('style', 1, 'C'));
  assert.equal((await call('GET', `/api/me/sealed/${KEY}`, null, T.outsider)).body, null);
});

test('only the name mine is accepted for style, and the body kind must be style', async () => {
  for (const bad of ['style:other', 'style:12', 'style:Mine']) {
    assert.equal((await call('GET', `/api/me/sealed/${bad}`, null, T.me)).status, 404, bad);
    const put = await call('PUT', `/api/me/sealed/${bad}`, { baseRev: 0, body: body('style', 1) }, T.me);
    assert.equal(put.status, 404, bad);
    assert.equal(put.error.code, 'unknown_sealed');
  }
  const wrong = await call('PUT', `/api/me/sealed/${KEY}`, { baseRev: 2, body: body('botmem', 3) }, T.me);
  assert.equal(wrong.status, 400);
  assert.equal(wrong.error.code, 'bad_sealed');
});

test('botmem rules are unchanged: non-member 403, bad room id 404, member ok', async () => {
  const bm = (n) => `botmem:${n}`;
  assert.equal((await call('PUT', `/api/me/sealed/${bm(room)}`, { baseRev: 0, body: body('botmem', 1) }, T.outsider)).status, 403);
  assert.equal((await call('PUT', '/api/me/sealed/botmem:0', { baseRev: 0, body: body('botmem', 1) }, T.me)).status, 404);
  assert.equal((await call('PUT', '/api/me/sealed/botmem:abc', { baseRev: 0, body: body('botmem', 1) }, T.me)).status, 404);
  assert.equal((await call('PUT', `/api/me/sealed/${bm(room)}`, { baseRev: 0, body: body('botmem', 1) }, T.me)).rev, 1);
  assert.equal((await call('PUT', `/api/me/sealed/${bm(room)}`, { baseRev: 1, body: body('style', 2) }, T.me)).error.code, 'bad_sealed');
});
