import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

let srv, base, owner, peer, roomId, other;
const path = '/api/me/ai-consents';
const empty = { status: 200, authors: [], callers: [], serviceCallers: [], workspaceCallers: [] };
async function raw(method, path, body, token) {
  const response = await fetch(base + path, {
    method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  return { status: response.status, ...await response.json() };
}
const app = appClient(raw);
const get = (user, resource = path) => raw('GET', resource, undefined, user.token);
const put = (user, body) => raw('PUT', path, body, user.token);
const view = (user, id = roomId, provider = 'claude') => get(user, `/api/rooms/${id}/ai-consents?provider=${provider}`);
const grant = (scope, id = null, provider = 'claude') => ({ provider, scope, roomId: id, version: 1 });
const allow = (user, g) => put(user, { ...g, allowed: true });

before(async () => {
  srv = createRoomServer({ dbPath: ':memory:', rateLimit: false, backupDir: '' });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  async function account(name) {
    const credentials = { email: `${name}@example.com`, password: 'password-test-1' };
    const { user } = await app('POST', '/api/signup', { ...credentials, name });
    if (owner) await app('POST', `/api/admin/users/${user.id}`, { status: 'active' }, owner.token);
    const login = await app('POST', '/api/login', credentials);
    assert.equal(login.status, 200);
    return { id: user.id, token: login.token };
  }
  owner = await account('owner');
  peer = await account('peer');
  const create = async (invite) => (await app('POST', '/api/rooms', { title: 'Consent', visibility: 'private', ai: 'claude', invite }, owner.token)).room.id;
  roomId = await create([{ userId: peer.id }]);
  other = await create([]);
});
after(() => srv.close());
beforeEach(async () => {
  for (const user of [owner, peer]) assert.deepEqual(await put(user, { clear: true }), { status: 200, grants: [] });
});

test('requires authentication, current membership and explicit choices, even with a configured AI', async () => {
  assert.equal((await raw('GET', path)).status, 401);
  assert.equal((await raw('PUT', path, { clear: true })).status, 401);
  assert.equal((await view({}, roomId)).status, 401);
  assert.deepEqual(await view(peer), empty);
  assert.equal((await view(peer, other)).status, 404);
  assert.equal((await allow(peer, grant('bot', other))).status, 404);
  assert.equal((await allow(peer, { ...grant('ask'), userId: owner.id })).status, 400);
  assert.deepEqual(await get(owner), { status: 200, grants: [] });
});

test('personal grants stay private, idempotent and separate from settings sync', async () => {
  const before = await get(peer, '/api/me/settings');
  for (const scope of ['ask', 'private', 'images', 'rewrite']) {
    assert.equal((await allow(peer, grant(scope))).status, 200);
  }
  assert.equal((await allow(peer, grant('rewrite'))).grants.length, 4);
  assert.deepEqual(await get(peer, '/api/me/settings'), before);
  assert.deepEqual(await get(owner), { status: 200, grants: [] });
  assert.deepEqual(await view(owner), empty);
  assert.equal((await put(peer, { ...grant('ask'), allowed: false })).grants.length, 3);
  assert.deepEqual(await put(peer, { clear: true }), { status: 200, grants: [] });
  assert.deepEqual(await get(peer), { status: 200, grants: [] });
});

test('shares only member IDs for each exact provider, room and purpose, with immediate revocation', async () => {
  await allow(peer, grant('context', roomId));
  await allow(owner, grant('bot', roomId));
  await allow(peer, grant('service', roomId));
  await allow(owner, grant('workspace', roomId));
  await allow(peer, grant('bot', roomId, 'codex'));
  assert.deepEqual(await view(owner), { status: 200, authors: [peer.id], callers: [owner.id], serviceCallers: [peer.id], workspaceCallers: [owner.id] });
  assert.deepEqual(await view(peer, roomId, 'codex'), { ...empty, callers: [peer.id] });
  assert.deepEqual(await view(owner, other), empty);
  await put(peer, { ...grant('context', roomId), allowed: false });
  assert.deepEqual((await view(owner)).authors, []);
  await put(peer, { clear: true });
  assert.deepEqual(await view(owner), { ...empty, callers: [owner.id], workspaceCallers: [owner.id] });
});

test('rejects ambiguous or unsupported grants and provider lookups', async () => {
  const g = grant('ask');
  for (const provider of ['none', 'llm', 'internal', 'constructor', 'ClaUde', 'a_b', 'a'.repeat(41), '', 5]) {
    assert.equal((await allow(peer, { ...g, provider })).status, 400);
    assert.equal((await view(owner, roomId, provider)).status, 400);
  }
  assert.equal((await view(owner, roomId, 'codex&provider=claude')).status, 400);
  for (const change of [{ scope: 'other' }, { scope: 'context' }, { version: 2 }, { version: '1' }, { roomId }, { roomId: undefined },
    { allowed: 'true' }, { allowed: undefined }, { clear: true }, ...[0, -1, 1.2, '1', 2 ** 53].map((roomId) => ({ roomId, scope: 'service' }))]) {
    assert.equal((await put(peer, { ...g, allowed: true, ...change })).status, 400);
  }
  assert.deepEqual((await get(peer)).grants, []);
});

test('leaving and rejoining never restores room grants, personal choices survive', async () => {
  await allow(peer, grant('ask'));
  await allow(peer, grant('context', roomId));
  assert.equal((await app('POST', `/api/rooms/${roomId}/leave`, {}, peer.token)).status, 200);
  assert.deepEqual(await view(owner), empty);
  assert.equal((await app('POST', `/api/rooms/${roomId}/members`, { userId: peer.id }, owner.token)).status, 200);
  assert.deepEqual(await view(peer), empty);
  assert.deepEqual((await get(peer)).grants, [grant('ask')]);
});

test('clearing a direct conversation revokes its grants despite persistent membership', async () => {
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  assert.equal((await allow(peer, grant('bot', dm))).status, 200);
  assert.equal((await raw('POST', `/api/rooms/${dm}/clear`, {}, peer.token)).status, 200);
  assert.deepEqual(await view(owner, dm), empty);
});

test('bounded storage permits repeats and revocation at the limit', async () => {
  for (let i = 0; i < 256; i++) assert.equal((await allow(peer, grant('ask', null, 'p' + i))).status, 200);
  assert.equal((await allow(peer, grant('ask', null, 'p0'))).status, 200);
  assert.equal((await allow(peer, grant('ask'))).status, 409);
  assert.equal((await put(peer, { ...grant('ask', null, 'p0'), allowed: false })).grants.length, 255);
  assert.equal((await allow(peer, grant('ask'))).status, 200);
});

test('personal service access cannot authorize a channel or direct conversation', async () => {
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  assert.deepEqual(await allow(peer, grant('service')), { status: 200, grants: [grant('service')] });
  assert.deepEqual(await view(owner), empty);
  assert.deepEqual(await view(owner, dm), empty);
  await allow(peer, grant('service', roomId));
  assert.deepEqual(await view(owner), { ...empty, serviceCallers: [peer.id] });
  assert.deepEqual(await view(owner, dm), empty);
  await put(peer, { ...grant('service', roomId), allowed: false });
  assert.deepEqual((await get(peer)).grants, [grant('service')]);
  assert.deepEqual(await view(owner), empty);
});

test('old versions, damaged records and previous memberships fail closed', async () => {
  const row = srv.db.prepare('UPDATE user_settings SET value = ? WHERE user_id = ? AND key = ?');
  const key = 'ai-consent:' + roomId;
  await allow(peer, grant('context', roomId));
  const original = JSON.parse(srv.db.prepare('SELECT value FROM user_settings WHERE user_id = ? AND key = ?').get(peer.id, key).value);
  for (const bad of ['{', JSON.stringify({ ...original, joined: 'prior' }), JSON.stringify({ ...original, spaceJoined: 'prior' }),
    JSON.stringify({ ...original, grants: [{ ...grant('context', roomId), version: 0 }] })]) {
    row.run(bad, peer.id, key);
    assert.deepEqual(await view(owner), empty);
    assert.deepEqual((await get(peer)).grants, []);
  }
});

test('app content transport grants and revokes consent over HTTP', async () => {
  const choice = grant('service', roomId);
  const update = (body) => app('PUT', path, body, peer.token);
  assert.deepEqual(await update({ ...choice, allowed: true }), { status: 200, grants: [choice] });
  assert.deepEqual((await view(owner)).serviceCallers, [peer.id]);
  assert.deepEqual(await update({ ...choice, allowed: false }), { status: 200, grants: [] });
  assert.deepEqual(await view(owner), empty);
  await update({ ...choice, allowed: true });
  assert.deepEqual(await update({ clear: true }), { status: 200, grants: [] });
  assert.deepEqual(await view(owner), empty);
});

test('account deletion removes all consent records and invalidates the old session', async () => {
  await allow(peer, grant('context', roomId));
  await allow(peer, grant('ask'));
  assert.equal((await get(peer)).grants.length, 2);
  assert.equal(srv.eraseAccount(peer.id, new Date().toISOString()), true);
  assert.equal((await get(peer)).status, 401);
  assert.deepEqual(await view(owner), empty);
  assert.equal(srv.db.prepare('SELECT count(*) AS n FROM user_settings WHERE user_id = ?').get(peer.id).n, 0);
});
