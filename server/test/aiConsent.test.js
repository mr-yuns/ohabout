import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_PLATFORM_IDS } from '../../app/electron/agentPlatforms.mjs';
import { CONSENT_PROVIDERS } from '../src/aiConsent.mjs';
import { newSalt } from '../src/games/index.mjs';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

let srv, base, owner, peer, roomId, other;
const path = '/api/me/ai-consents';
const empty = { status: 200, authors: [], callers: [], serviceCallers: [], workspaceCallers: [], gameAuthors: [] };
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
  // files: 폰 새 작업에 첨부한 파일(그림 밖, PH-018 후속)
  for (const scope of ['ask', 'private', 'images', 'files', 'rewrite']) {
    assert.equal((await allow(peer, grant(scope))).status, 200);
  }
  assert.equal((await allow(peer, grant('rewrite'))).grants.length, 5);
  assert.deepEqual(await get(peer, '/api/me/settings'), before);
  assert.deepEqual(await get(owner), { status: 200, grants: [] });
  assert.deepEqual(await view(owner), empty);
  assert.equal((await put(peer, { ...grant('ask'), allowed: false })).grants.length, 4);
  assert.deepEqual(await put(peer, { clear: true }), { status: 200, grants: [] });
  assert.deepEqual(await get(peer), { status: 200, grants: [] });
});

test('shares only member IDs for each exact provider, room and purpose, with immediate revocation', async () => {
  await allow(peer, grant('context', roomId));
  await allow(owner, grant('bot', roomId));
  await allow(peer, grant('service', roomId));
  await allow(owner, grant('workspace', roomId));
  await allow(peer, grant('bot', roomId, 'codex'));
  assert.deepEqual(await view(owner), { status: 200, authors: [peer.id], callers: [owner.id], serviceCallers: [peer.id], workspaceCallers: [owner.id], gameAuthors: [] });
  assert.deepEqual(await view(peer, roomId, 'codex'), { ...empty, callers: [peer.id] });
  assert.deepEqual(await view(owner, other), empty);
  await put(peer, { ...grant('context', roomId), allowed: false });
  assert.deepEqual((await view(owner)).authors, []);
  await put(peer, { clear: true });
  assert.deepEqual(await view(owner), { ...empty, callers: [owner.id], workspaceCallers: [owner.id], gameAuthors: [] });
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

const spaceGrant = (scope, spaceId, provider = 'claude') => ({ provider, scope, spaceId, version: 1 });
const spaceOf = (rid) => srv.db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(rid).space_id;

test('space grants cover only current and future joined channels, never DMs or context', async () => {
  const spaceId = spaceOf(roomId);
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  const scopes = ['bot', 'service', 'workspace', 'game'];
  for (const scope of scopes) {
    const g = spaceGrant(scope, spaceId);
    const out = await app('PUT', path, { ...g, allowed: true }, peer.token);
    assert.equal(out.status, 200);
    assert.deepEqual(out.grants.find((x) => x.scope === scope), { ...g, roomIds: [roomId] });
  }
  const expected = { ...empty, callers: [peer.id], serviceCallers: [peer.id], workspaceCallers: [peer.id], gameAuthors: [peer.id] };
  assert.deepEqual(await view(owner), expected);
  assert.deepEqual(await view(owner, other), empty);
  assert.deepEqual(await view(owner, dm), empty);
  assert.deepEqual(await view(owner, roomId, 'codex'), empty);
  const future = (await app('POST', '/api/rooms', { title: 'Future', visibility: 'private', spaceId, invite: [{ userId: peer.id }] }, owner.token)).room.id;
  assert.deepEqual(await view(owner, future), expected);
  for (const g of (await get(peer)).grants) assert.deepEqual(g.roomIds, [roomId, future]);
  assert.equal((await app('POST', `/api/rooms/${future}/leave`, {}, peer.token)).status, 200);
  assert.deepEqual(await view(owner, future), empty);
  for (const g of (await get(peer)).grants) assert.deepEqual(g.roomIds, [roomId]);
  await put(peer, { clear: true });
  assert.deepEqual(await view(owner), empty);
});

const batch = (target, allowed) => ({ changes: ['bot', 'service', 'workspace', 'game'].map((scope) => ({ ...target, scope, allowed })) });

test('a channel opt-out splits a space into current channels only, preserving other choices and DMs', async () => {
  const spaceId = spaceOf(roomId);
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  const g = spaceGrant('bot', spaceId);
  const r = grant('bot', roomId);
  const separate = [grant('bot', dm), grant('context', roomId), grant('bot', roomId, 'codex'), grant('service')];
  for (const choice of separate) await allow(owner, choice);
  await allow(owner, r);
  const all = await allow(owner, g);
  assert.ok(!all.grants.some((x) => x.roomId === roomId && x.provider === 'claude' && x.scope === 'bot'));
  assert.deepEqual((await allow(owner, r)).grants, all.grants);
  const split = await put(owner, { ...r, allowed: false });
  assert.equal(split.status, 200);
  const others = all.grants.find((x) => x.spaceId === spaceId).roomIds.filter((id) => id !== roomId);
  assert.deepEqual(new Set(split.grants), new Set([...separate, ...others.map((id) => grant('bot', id))]));
  assert.deepEqual((await get(owner)).grants, split.grants);
  assert.deepEqual(await view(owner), { ...empty, authors: [owner.id] });
  assert.deepEqual(await view(owner, other), { ...empty, callers: [owner.id] });
  assert.deepEqual(await view(owner, dm), { ...empty, callers: [owner.id] });
  const future = (await app('POST', '/api/rooms', { title: 'New channel', visibility: 'private', spaceId }, owner.token)).room.id;
  assert.deepEqual(await view(owner, future), empty);
  const revoked = await put(owner, { ...g, allowed: false });
  assert.deepEqual(new Set(revoked.grants), new Set(separate));
  assert.deepEqual(await view(owner, other), empty);
  assert.deepEqual(await view(owner, dm), { ...empty, callers: [owner.id] });
});

test('one batch updates four purposes and applies per-purpose overrides atomically', async () => {
  const g = spaceGrant('bot', spaceOf(roomId));
  const r = grant('bot', roomId);
  const full = { ...empty, callers: [owner.id], serviceCallers: [owner.id], workspaceCallers: [owner.id], gameAuthors: [owner.id] };
  const all = await app('PUT', path, batch(g, true), owner.token);
  assert.equal(all.grants.length, 4);
  assert.deepEqual(await view(owner), full);
  const partial = batch(r, false);
  partial.changes[1].allowed = true;
  assert.equal((await put(owner, partial)).status, 200);
  assert.deepEqual(await view(owner), { ...empty, serviceCallers: [owner.id] });
  assert.deepEqual(await view(owner, other), full);
  assert.deepEqual((await get(owner)).grants.filter((x) => x.spaceId).map((x) => x.scope), ['service']);
  assert.equal((await put(owner, batch(r, false))).status, 200);
  assert.deepEqual(await view(owner), empty);
  assert.deepEqual(await view(owner, other), full);
  assert.ok((await get(owner)).grants.every((x) => !('spaceId' in x)));
  assert.equal((await put(owner, batch(g, true))).grants.length, 4);
  assert.deepEqual(await view(owner), full);
  assert.deepEqual(await put(owner, batch(g, false)), { status: 200, grants: [] });
});

const multi = (target, allowed, providers = ['codex', 'claude']) => ({
  changes: providers.flatMap((provider) => batch({ ...target, provider }, allowed).changes),
});

test('all selectable platforms fit a single batch and can be restored after a large split', async () => {
  assert.deepEqual(new Set(CONSENT_PROVIDERS), new Set(CHAT_PLATFORM_IDS));
  const space = spaceGrant('bot', spaceOf(roomId));
  const choices = multi(space, true, CHAT_PLATFORM_IDS);
  assert.equal(choices.changes.length, CHAT_PLATFORM_IDS.length * 4);
  for (let i = 0; i < 4; i++) {
    const room = await app('POST', '/api/rooms', { title: 'Selection ' + i, visibility: 'private', spaceId: space.spaceId }, owner.token);
    assert.equal(room.status, 200);
  }
  const full = await app('PUT', path, choices, owner.token);
  assert.equal(full.status, 200);
  assert.equal(full.grants.length, choices.changes.length);
  const target = grant('bot', roomId);
  const split = await put(owner, multi(target, false, CHAT_PLATFORM_IDS));
  assert.equal(split.status, 200);
  assert.ok(split.grants.length >= choices.changes.length * 5);
  assert.equal(split.grants.length, (full.grants[0].roomIds.length - 1) * choices.changes.length);
  assert.ok(split.grants.every((g) => g.roomId && g.roomId !== roomId));
  const restored = await put(owner, multi(target, true, CHAT_PLATFORM_IDS));
  assert.equal(restored.status, 200);
  assert.equal(restored.grants.length, split.grants.length + choices.changes.length);
  for (const provider of CHAT_PLATFORM_IDS) {
    assert.deepEqual(await view(owner, roomId, provider), {
      ...empty, callers: [owner.id], serviceCallers: [owner.id], workspaceCallers: [owner.id], gameAuthors: [owner.id],
    });
  }
  assert.equal((await put(owner, choices)).grants.length, choices.changes.length);
  assert.deepEqual(await put(owner, multi(space, false, CHAT_PLATFORM_IDS)), { status: 200, grants: [] });
});

test('different platforms can opt in and out independently with the same purpose', async () => {
  const scope = grant('game', roomId);
  await allow(peer, scope);
  const changes = [{ ...scope, allowed: false }, { ...scope, provider: 'codex', allowed: true }];
  assert.deepEqual((await put(peer, { changes })).grants, [grant('game', roomId, 'codex')]);
  assert.deepEqual(await view(owner), empty);
  assert.deepEqual((await view(owner, roomId, 'codex')).gameAuthors, [peer.id]);
  assert.equal((await put(peer, { changes: [...changes, { ...changes[1], allowed: false }] })).status, 400);
  assert.deepEqual((await view(owner, roomId, 'codex')).gameAuthors, [peer.id]);
});

test('context batches are room-only and separate from game batches, including direct conversations', async () => {
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  const selected = (scope, target) => CHAT_PLATFORM_IDS.map((provider) => ({ ...grant(scope, target, provider), allowed: true }));
  for (const target of [roomId, dm]) {
    const context = selected('context', target);
    const games = selected('game', target);
    assert.equal((await put(peer, { changes: [...context, ...games] })).status, 400);
    assert.equal((await put(peer, { changes: [...games, ...context] })).status, 400);
    assert.deepEqual(await view(owner, target), empty);
    assert.equal((await put(peer, { changes: context })).status, 200);
    assert.deepEqual(await view(owner, target), { ...empty, authors: [peer.id] });
    assert.equal((await put(peer, { changes: games })).status, 200);
    assert.deepEqual(await view(owner, target, 'codex'), { ...empty, authors: [peer.id], gameAuthors: [peer.id] });
  }
  const invalid = CHAT_PLATFORM_IDS.map((provider) => ({ ...spaceGrant('context', spaceOf(roomId), provider), allowed: true }));
  assert.equal((await put(peer, { changes: invalid })).status, 400);
});

test('invalid or mixed batches reject the entire operation', async () => {
  const g = { ...spaceGrant('bot', spaceOf(roomId)), allowed: false };
  const r = { ...grant('game', roomId), allowed: true };
  const original = await allow(peer, spaceGrant('bot', spaceOf(roomId)));
  for (const changes of [[], {}, null, [g, null], [g, g], [g, r], [r, { ...r, scope: 'workspace', roomId: other }],
    [g, { ...g, provider: 'unknown', scope: 'game' }], [g, { ...g, allowed: true }], [r, { ...r, scope: 'context' }], [{ ...r, roomId: null, scope: 'service' }],
    [g, { ...g, scope: 'service', allowed: 1 }], [g, { ...g, scope: 'game', roomIds: [] }], [g, g, g, g, g]]) {
    assert.equal((await put(peer, { changes })).status, 400, JSON.stringify(changes));
    assert.deepEqual(await get(peer), original);
  }
  assert.equal((await put(peer, { changes: [g], clear: true })).status, 400);
  assert.equal((await put(peer, batch(grant('bot', other), true))).status, 404);
  assert.deepEqual(await get(peer), original);
});

test('a storage error during a multi-channel split rolls the entire batch back', async () => {
  const g = spaceGrant('bot', spaceOf(roomId));
  const original = await put(owner, multi(g, true));
  const trigger = `CREATE TEMP TRIGGER reject_split BEFORE INSERT ON user_settings
    WHEN NEW.key = 'ai-consent:${other}' BEGIN SELECT RAISE(ABORT, 'split failure'); END`;
  srv.db.exec(trigger);
  try {
    const failed = await put(owner, multi(grant('bot', roomId), false));
    assert.equal(failed.status, 500);
    assert.deepEqual(await get(owner), original);
    assert.deepEqual((await view(owner, roomId)).callers, [owner.id]);
    assert.deepEqual((await view(owner, other)).gameAuthors, [owner.id]);
  } finally {
    srv.db.exec('DROP TRIGGER reject_split');
  }
});

test('revocation can split at the grant limit without losing existing access or granting future access', async () => {
  const g = spaceGrant('bot', spaceOf(roomId));
  const r = grant('bot', roomId);
  const additional = await app('POST', '/api/rooms', { title: 'Limit', visibility: 'private', spaceId: g.spaceId }, owner.token);
  assert.equal(additional.status, 200);
  await allow(owner, g);
  for (let i = 0; i < 255; i++) assert.equal((await allow(owner, grant('ask', null, 'p' + i))).status, 200);
  const mixed = { changes: [{ ...r, allowed: false }, { ...r, scope: 'game', allowed: true }] };
  assert.equal((await put(owner, mixed)).status, 409);
  assert.deepEqual(await view(owner), { ...empty, callers: [owner.id] });
  const split = await put(owner, { ...r, allowed: false });
  assert.equal(split.status, 200);
  assert.ok(split.grants.length > 256);
  assert.ok(split.grants.every((x) => !('spaceId' in x)));
  assert.deepEqual(await view(owner), empty);
  assert.deepEqual(await view(owner, other), { ...empty, callers: [owner.id] });
  assert.equal((await allow(owner, r)).status, 409);
  assert.equal((await put(owner, { ...g, allowed: false })).grants.length, 255);
  assert.deepEqual(await view(owner, other), empty);
});

test('rejects untrusted channel lists, ambiguous scopes and stale space memberships', async () => {
  const spaceId = spaceOf(roomId);
  const g = spaceGrant('bot', spaceId);
  for (const change of [{ scope: 'context' }, { scope: 'ask' }, { scope: 'private' }, { scope: 'images' }, { scope: 'rewrite' },
    { roomId }, { roomId: null }, { roomIds: [roomId] }, { spaceId: null }, { spaceId: 0 }, { spaceId: String(spaceId) }, { version: 2 }]) {
    assert.equal((await allow(peer, { ...g, ...change })).status, 400);
  }
  await allow(peer, g);
  const stored = srv.db.prepare('SELECT key, value FROM user_settings WHERE user_id = ? AND key GLOB ?').get(peer.id, 'ai-consent:space:*');
  const value = JSON.parse(stored.value);
  assert.deepEqual(value.grants, [g]);
  for (const patch of [{ spaceJoined: 'old' }, { grants: [spaceGrant('context', spaceId)] }, { grants: [grant('bot', roomId)] }]) {
    srv.db.prepare('UPDATE user_settings SET value = ? WHERE user_id = ? AND key = ?').run(JSON.stringify({ ...value, ...patch }), peer.id, stored.key);
    assert.deepEqual((await get(peer)).grants, []);
    assert.deepEqual(await view(owner), empty);
  }
});

test('space membership is required, leaving and rejoining the space expires its grants only', async () => {
  const at = new Date().toISOString();
  const spaceId = Number(srv.db.prepare("INSERT INTO spaces (name, description, is_default, created_by, created_at, org) VALUES ('Second', '', 0, ?, ?, '')").run(owner.id, at).lastInsertRowid);
  srv.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 1, ?)').run(spaceId, owner.id, at);
  const g = spaceGrant('workspace', spaceId);
  assert.equal((await allow(peer, g)).status, 404);
  const add = () => app('POST', `/api/spaces/${spaceId}/members`, { userId: peer.id }, owner.token);
  assert.equal((await add()).status, 200);
  assert.deepEqual((await allow(peer, g)).grants, [{ ...g, roomIds: [] }]);
  const second = (await app('POST', '/api/rooms', { title: 'Team', spaceId, visibility: 'private', invite: [{ userId: peer.id }] }, owner.token)).room.id;
  assert.deepEqual(await view(owner, second), { ...empty, workspaceCallers: [peer.id] });
  assert.deepEqual(await view(owner), empty);
  await allow(peer, grant('bot', roomId));
  const left = await raw('DELETE', `/api/spaces/${spaceId}/members/${peer.id}`, undefined, peer.token);
  assert.equal(left.status, 200, JSON.stringify(left.error));
  assert.equal((await add()).status, 200);
  assert.deepEqual((await get(peer)).grants, [grant('bot', roomId)]);
  assert.equal((await app('POST', `/api/rooms/${second}/members`, { userId: peer.id }, owner.token)).status, 200);
  assert.deepEqual(await view(owner, second), empty);
});

test('space game grants notify once per effective transition, including split and clear', async () => {
  const baseRoom = `/api/rooms/${roomId}`;
  const game = { type: 'twenty', topic: 'animals', config: {}, referee: owner.id };
  const opened = await app('POST', baseRoom + '/messages', { kind: 'chat', body: '', game }, owner.token);
  assert.equal(opened.status, 200, JSON.stringify(opened.error));
  const gamePath = baseRoom + '/games/' + opened.messages[0].id;
  assert.equal((await app('POST', gamePath + '/join', {}, peer.token)).status, 200);
  const started = await app('POST', gamePath + '/start', { salt: newSalt() }, owner.token);
  assert.equal(started.game.consentRequired, true);
  const current = async () => (await get(owner, gamePath)).game;
  const g = spaceGrant('game', spaceOf(roomId));
  const r = grant('game', roomId);
  await allow(owner, g);
  const active = await current();
  assert.ok(active.v > started.game.v && !active.consentRequired);
  assert.equal((await get(owner, gamePath + '/job')).job.task, 'make_twenty');
  await allow(owner, r);
  await put(owner, { ...grant('game', other), allowed: false });
  assert.equal((await current()).v, active.v);
  await put(owner, multi(r, false));
  assert.equal((await current()).v, active.v + 1);
  assert.equal((await get(owner, gamePath + '/job')).job, null);
  await put(owner, multi(g, true));
  assert.equal((await current()).v, active.v + 2);
  await put(owner, { clear: true });
  assert.equal((await current()).v, active.v + 3);
  assert.equal((await get(owner, gamePath + '/job')).job, null);
  assert.equal((await app('POST', gamePath + '/end', {}, owner.token)).status, 200);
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
