import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_PLATFORM_IDS } from '../../app/electron/agentPlatforms.mjs';
import { CONSENT_PROVIDERS } from '../src/aiConsent.mjs';
import { readConsents, readGrants, requireGrants } from '../../app/src/lib/botConsent.js';
import { newSalt } from '../src/games/index.mjs';
import WebSocket from 'ws';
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
// An answer also carries what was withdrawn, as the reading does.
const given = ({ revoked, everywhere, tells, auto, together, allowAll, ...answer }) => { assert.deepEqual([tells, auto, together, allowAll], [true, true, true, true]); return answer; };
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
  for (const user of [owner, peer]) assert.deepEqual(given(await put(user, { clear: true })), { status: 200, grants: [] });
  srv.db.prepare("DELETE FROM user_settings WHERE key IN ('ai-work-revoked', 'ai-everywhere-revoked')").run(); // clearing also turns off every work area and every bot
});

test('requires authentication, current membership and explicit choices, even with a configured AI', async () => {
  assert.equal((await raw('GET', path)).status, 401);
  assert.equal((await raw('PUT', path, { clear: true })).status, 401);
  assert.equal((await view({}, roomId)).status, 401);
  assert.deepEqual(await view(peer), empty);
  assert.equal((await view(peer, other)).status, 404);
  assert.equal((await allow(peer, grant('bot', other))).status, 404);
  assert.equal((await allow(peer, { ...grant('ask'), userId: owner.id })).status, 400);
  assert.deepEqual(await get(owner), { status: 200, grants: [], everywhere: [], tells: true, auto: true, together: true, allowAll: true });
});

test('a service grant remembers that automations were asked about too, and an older choice never takes that away', async () => {
  const marked = (g) => ({ ...g, auto: true });
  const { spaceId } = srv.db.prepare('SELECT space_id AS spaceId FROM rooms WHERE id = ?').get(roomId);
  const space = { provider: 'claude', scope: 'service', spaceId, version: 1 };
  const kept = async (user = owner) => (await get(user)).grants.map(({ roomIds, ...g }) => g);
  // Personal: an app that knows the mark adds it once, and an older app that allows again keeps it.
  assert.deepEqual((await allow(owner, grant('service'))).grants, [grant('service')]);
  assert.deepEqual((await allow(owner, marked(grant('service')))).grants, [marked(grant('service'))]);
  assert.deepEqual((await allow(owner, grant('service'))).grants, [marked(grant('service'))]);
  // Withdrawing needs no mark, and it does not come back by allowing without one.
  assert.deepEqual((await put(owner, { ...grant('service'), allowed: false })).grants, []);
  assert.deepEqual((await allow(owner, grant('service'))).grants, [grant('service')]);
  await put(owner, { clear: true });
  // Only for a service grant that is being allowed.
  for (const bad of [{ ...marked(grant('service')), allowed: false }, { ...marked(grant('bot', roomId)), allowed: true }, { ...grant('service'), auto: false, allowed: true }, { ...grant('service'), auto: 1, allowed: true }]) {
    assert.equal((await put(owner, bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(await kept(), []);
  // A space choice without the mark keeps the marked channel apart, one with the mark covers it.
  await allow(owner, marked(grant('service', roomId)));
  await allow(owner, space);
  assert.deepEqual(new Set(await kept()), new Set([marked(grant('service', roomId)), space]));
  await allow(owner, marked(space));
  assert.deepEqual(await kept(), [marked(space)]);
  await allow(owner, space);
  assert.deepEqual(await kept(), [marked(space)]);
  // Splitting the space keeps what each remaining channel had.
  await put(owner, { ...grant('service', roomId), allowed: false });
  const rest = await kept();
  assert.ok(rest.length && rest.every((g) => g.auto === true && g.roomId && g.roomId !== roomId), JSON.stringify(rest));
  // Asking about one channel inside an unmarked space marks that channel only.
  await put(owner, { clear: true });
  await allow(owner, space);
  await allow(owner, marked(grant('service', roomId)));
  assert.deepEqual(new Set(await kept()), new Set([space, marked(grant('service', roomId))]));
  await put(owner, { ...space, allowed: false });
  assert.deepEqual(await kept(), [], 'withdrawing the space covers its channels');
  // The room sees who allowed service bots exactly as before.
  await allow(owner, marked(grant('service', roomId)));
  assert.deepEqual(await view(peer), { ...empty, serviceCallers: [owner.id] });
});

test('personal grants stay private, idempotent and separate from settings sync', async () => {
  const before = (await get(peer, '/api/me/settings')).settings; // now(서버 시계)는 읽을 때마다 달라요
  // files: 폰 새 작업에 첨부한 파일(그림 밖, PH-018 후속)
  for (const scope of ['ask', 'private', 'images', 'files', 'rewrite']) {
    assert.equal((await allow(peer, grant(scope))).status, 200);
  }
  assert.equal((await allow(peer, grant('rewrite'))).grants.length, 5);
  assert.deepEqual((await get(peer, '/api/me/settings')).settings, before);
  assert.deepEqual(await get(owner), { status: 200, grants: [], everywhere: [], tells: true, auto: true, together: true, allowAll: true });
  assert.deepEqual(await view(owner), empty);
  assert.equal((await put(peer, { ...grant('ask'), allowed: false })).grants.length, 4);
  assert.deepEqual(given(await put(peer, { clear: true })), { status: 200, grants: [] });
  assert.deepEqual((await get(peer)).grants, []);
});

test('tells only the member when an ask grant was withdrawn, until they allow it again', async () => {
  const revoked = async (user = owner) => { const rows = (await get(user)).revoked?.filter((r) => r.scope === 'ask'); return rows?.length ? rows : undefined; };
  assert.equal(await revoked(), undefined, 'never allowed is not withdrawn');
  await put(owner, { ...grant('ask'), allowed: false });
  assert.equal(await revoked(), undefined);
  for (const provider of ['claude', 'codex']) await allow(owner, grant('ask', null, provider));
  await allow(owner, grant('private'));
  assert.equal(await revoked(), undefined);
  await put(owner, { ...grant('private'), allowed: false });
  assert.equal(await revoked(), undefined, 'other work is told apart');
  await put(owner, { ...grant('ask'), allowed: false });
  const [first, ...rest] = await revoked();
  assert.deepEqual([first.provider, first.scope, rest.length], ['claude', 'ask', 0]);
  assert.ok(Date.parse(first.at) <= Date.now());
  await put(owner, { ...grant('ask'), allowed: false });
  await allow(owner, grant('rewrite'));
  assert.deepEqual(await revoked(), [first], 'repeats and other changes keep the time');
  const hadPeer = await revoked(peer);
  await put(owner, { clear: true });
  assert.deepEqual((await revoked()).map((r) => r.provider).sort(), ['claude', 'codex'], 'revoking everything counts too');
  assert.deepEqual(await revoked(peer), hadPeer);
  for (const provider of ['claude', 'codex']) await allow(owner, grant('ask', null, provider));
  assert.equal(await revoked(), undefined);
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
  assert.deepEqual(given(await allow(peer, grant('service'))), { status: 200, grants: [grant('service')] });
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
  assert.deepEqual(given(await update({ ...choice, allowed: true })), { status: 200, grants: [choice] });
  assert.deepEqual((await view(owner)).serviceCallers, [peer.id]);
  assert.deepEqual(given(await update({ ...choice, allowed: false })), { status: 200, grants: [] });
  assert.deepEqual(await view(owner), empty);
  await update({ ...choice, allowed: true });
  assert.deepEqual(given(await update({ clear: true })), { status: 200, grants: [] });
  assert.deepEqual(await view(owner), empty);
});

const spaceGrant = (scope, spaceId, provider = 'claude') => ({ provider, scope, spaceId, version: 1 });
const spaceOf = (rid) => srv.db.prepare('SELECT space_id FROM rooms WHERE id = ?').get(rid).space_id;

test('space grants cover only current and future joined channels, never DMs', async () => {
  const spaceId = spaceOf(roomId);
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  const scopes = ['bot', 'service', 'workspace', 'game', 'context'];
  for (const scope of scopes) {
    const g = spaceGrant(scope, spaceId);
    const out = await app('PUT', path, { ...g, allowed: true }, peer.token);
    assert.equal(out.status, 200);
    assert.deepEqual(out.grants.find((x) => x.scope === scope), { ...g, roomIds: [roomId] });
  }
  const expected = { ...empty, authors: [peer.id], callers: [peer.id], serviceCallers: [peer.id], workspaceCallers: [peer.id], gameAuthors: [peer.id] };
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
  assert.deepEqual(given(await put(owner, batch(g, false))), { status: 200, grants: [] });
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
  assert.deepEqual(given(await put(owner, multi(space, false, CHAT_PLATFORM_IDS))), { status: 200, grants: [] });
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

test('context batches are separate from game batches, including direct conversations, and cover a workspace', async () => {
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
  const whole = CHAT_PLATFORM_IDS.map((provider) => ({ ...spaceGrant('context', spaceOf(roomId), provider), allowed: true }));
  assert.equal((await put(peer, { changes: whole })).status, 200);
  assert.deepEqual((await get(peer)).grants.filter((g) => g.scope === 'context' && g.roomId === roomId), [], 'the workspace row replaces the channel row');
  assert.deepEqual((await view(owner)).authors, [peer.id]);
});

const both = (target) => ({ changes: ['bot', 'context'].map((scope) => ({ ...target, scope, allowed: true })) });
const offPosts = async (user) => ((await get(user)).revoked || []).filter((g) => g.scope === 'context').map((g) => g.roomIds || g.roomId);

test('one decision allows calling a bot and my posts together, in a channel, a direct conversation or a workspace', async () => {
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  for (const target of [roomId, dm]) {
    const out = await put(peer, both(grant('bot', target)));
    assert.equal(out.status, 200);
    assert.equal(out.together, true);
    assert.deepEqual(await view(owner, target), { ...empty, authors: [peer.id], callers: [peer.id] });
  }
  for (const scope of ['game', 'service', 'workspace']) {
    assert.equal((await put(peer, { changes: [...both(grant('bot', roomId)).changes, { ...grant(scope, roomId), allowed: true }] })).status, 400, scope);
  }
  await put(peer, { clear: true });
  assert.equal((await put(peer, both(spaceGrant('bot', spaceOf(roomId))))).status, 200);
  assert.deepEqual(await view(owner), { ...empty, authors: [peer.id], callers: [peer.id] });
  assert.deepEqual(await view(owner, dm), empty, 'never a direct conversation');
  assert.equal((await put(peer, { changes: CHAT_PLATFORM_IDS.flatMap((provider) => both(grant('bot', roomId, provider)).changes) })).status, 200);
});

test('turning my posts off is remembered: a later decision about a bot never turns them back on, a choice about my posts does', async () => {
  await put(peer, both(grant('bot', roomId)));
  await put(peer, { ...grant('context', roomId), allowed: false });
  assert.deepEqual(await offPosts(peer), [roomId]);
  assert.deepEqual(await view(owner), { ...empty, callers: [peer.id] });
  await put(peer, both(grant('bot', roomId)));
  assert.deepEqual(await view(owner), { ...empty, callers: [peer.id] });
  assert.deepEqual(await offPosts(peer), [roomId]);
  await allow(peer, grant('context', roomId));
  assert.deepEqual(await offPosts(peer), []);
  assert.deepEqual((await view(owner)).authors, [peer.id]);
  // Answered "only my request" before my posts were ever allowed.
  await put(peer, { clear: true });
  await put(peer, { ...grant('context', roomId), allowed: false });
  assert.deepEqual(await offPosts(peer), [roomId]);
  // Turning everything off keeps that choice, and adds none of its own: the next question names my posts again.
  await allow(peer, grant('context', roomId, 'codex'));
  await put(peer, { clear: true });
  assert.deepEqual(((await get(peer)).revoked || []).filter((g) => g.scope === 'context').map((g) => [g.provider, g.roomId]), [['claude', roomId]]);
});

test('allowing a whole workspace leaves out the channels where my posts were turned off', async () => {
  const spaceId = spaceOf(roomId);
  const out = await put(owner, both(spaceGrant('bot', spaceId)));
  const rooms = out.grants.find((g) => g.scope === 'context').roomIds;
  assert.ok(rooms.length >= 2 && rooms.includes(roomId));
  await put(owner, { ...grant('context', roomId), allowed: false }); // splits the workspace row
  const again = await put(owner, both(spaceGrant('bot', spaceId)));
  assert.equal(again.status, 200);
  assert.deepEqual(new Set(again.grants.filter((g) => g.scope === 'context').map((g) => g.roomId)), new Set(rooms.filter((id) => id !== roomId)));
  assert.ok(again.grants.some((g) => g.scope === 'bot' && g.spaceId === spaceId));
  assert.deepEqual(await view(owner), { ...empty, callers: [owner.id] });
  assert.deepEqual(await view(owner, other), { ...empty, authors: [owner.id], callers: [owner.id] });
  // Turned off for the whole workspace: nothing is added, not even in a channel joined later.
  await put(owner, { ...spaceGrant('context', spaceId), allowed: false });
  const later = (await app('POST', '/api/rooms', { title: 'Later', visibility: 'private', spaceId }, owner.token)).room.id;
  await put(owner, both(spaceGrant('bot', spaceId)));
  assert.deepEqual((await get(owner)).grants.filter((g) => g.scope === 'context'), []);
  assert.ok((await offPosts(owner)).flat().includes(later));
  await allow(owner, spaceGrant('context', spaceId));
  assert.deepEqual(await offPosts(owner), []);
  assert.deepEqual((await view(owner, later)).authors, [owner.id]);
});

test('a channel where my posts were turned off keeps that choice while the member is away, also when the whole workspace is allowed', async () => {
  const spaceId = spaceOf(roomId);
  const away = (await app('POST', '/api/rooms', { title: 'Away', visibility: 'private', spaceId, invite: [{ userId: peer.id }] }, owner.token)).room.id;
  await put(peer, both(grant('bot', away)));
  await put(peer, { ...grant('context', away), allowed: false });
  assert.equal((await app('POST', `/api/rooms/${away}/leave`, {}, peer.token)).status, 200);
  assert.equal((await put(peer, both(spaceGrant('bot', spaceId)))).status, 200);
  assert.deepEqual((await view(owner)).authors, [peer.id], 'the channels the member is in now are allowed');
  const back = await app('POST', `/api/rooms/${away}/members`, { userId: peer.id }, owner.token);
  assert.equal(back.status, 200, JSON.stringify(back));
  assert.deepEqual(await view(owner, away), { ...empty, callers: [peer.id] }, 'still off after returning');
  await allow(peer, grant('context', away));
  assert.deepEqual((await view(owner, away)).authors, [peer.id]);
});

test('invalid or mixed batches reject the entire operation', async () => {
  const g = { ...spaceGrant('bot', spaceOf(roomId)), allowed: false };
  const r = { ...grant('game', roomId), allowed: true };
  const original = await allow(peer, spaceGrant('bot', spaceOf(roomId)));
  for (const changes of [[], {}, null, [g, null], [g, g], [g, r], [r, { ...r, scope: 'workspace', roomId: other }],
    [g, { ...g, provider: 'unknown', scope: 'game' }], [g, { ...g, allowed: true }], [r, { ...r, scope: 'context' }], [{ ...r, roomId: null, scope: 'service' }],
    [g, { ...g, scope: 'service', allowed: 1 }], [g, { ...g, scope: 'game', roomIds: [] }], [g, g, g, g, g]]) {
    assert.equal((await put(peer, { changes })).status, 400, JSON.stringify(changes));
    assert.deepEqual((await get(peer)).grants, original.grants);
  }
  assert.equal((await put(peer, { changes: [g], clear: true })).status, 400);
  assert.equal((await put(peer, batch(grant('bot', other), true))).status, 404);
  assert.deepEqual((await get(peer)).grants, original.grants);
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
    assert.deepEqual((await get(owner)).grants, original.grants);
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
  for (const change of [{ scope: 'ask' }, { scope: 'private' }, { scope: 'images' }, { scope: 'rewrite' },
    { roomId }, { roomId: null }, { roomIds: [roomId] }, { spaceId: null }, { spaceId: 0 }, { spaceId: String(spaceId) }, { version: 2 }]) {
    assert.equal((await allow(peer, { ...g, ...change })).status, 400);
  }
  await allow(peer, g);
  const stored = srv.db.prepare('SELECT key, value FROM user_settings WHERE user_id = ? AND key GLOB ?').get(peer.id, 'ai-consent:space:*');
  const value = JSON.parse(stored.value);
  assert.deepEqual(value.grants, [g]);
  for (const patch of [{ spaceJoined: 'old' }, { grants: [spaceGrant('ask', spaceId)] }, { grants: [grant('bot', roomId)] }]) {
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

test('tells the member which work grants were withdrawn: per person, per channel and for a whole space', async () => {
  const work = async (provider, user = peer) => ((await get(user)).revoked || []).filter((r) => r.provider === provider).map(({ at, ...r }) => { assert.ok(Date.parse(at) <= Date.now()); return r; });
  const mine = (scope) => grant(scope, null, 'cursor');
  const theirs = await work('cursor', owner);
  await put(peer, { ...mine('private'), allowed: false });
  assert.deepEqual(await work('cursor'), [], 'never allowed is not withdrawn');
  for (const scope of ['private', 'images', 'service']) assert.equal((await allow(peer, mine(scope))).status, 200);
  await put(peer, { ...mine('service'), allowed: false });
  await put(peer, { ...mine('private'), allowed: false });
  assert.deepEqual(new Set(await work('cursor')), new Set([mine('private'), mine('service')]), 'a service bot also runs on its own schedule');
  await allow(peer, mine('service'));
  assert.deepEqual(await work('cursor'), [mine('private')]);
  await allow(peer, mine('private'));
  assert.deepEqual(await work('cursor'), []);
  await put(peer, { clear: true });
  assert.deepEqual((await work('cursor')).filter((r) => r.scope !== 'workspace').map((r) => r.scope).sort(), ['images', 'private', 'service']);
  srv.db.prepare("DELETE FROM user_settings WHERE key = 'ai-work-revoked'").run(); // clearing also turned off the work areas of the other workspaces

  // A channel of a space, then the whole space, then one channel allowed again.
  const make = async (title) => (await app('POST', '/api/rooms', { title, visibility: 'private' }, peer.token)).room;
  const a = await make('A'), b = await make('B');
  const space = { provider: 'kiro', scope: 'workspace', spaceId: a.spaceId, version: 1 };
  const at = (id) => grant('workspace', id, 'kiro');
  assert.equal((await allow(peer, space)).status, 200);
  assert.deepEqual(await work('kiro'), []);
  await put(peer, { ...at(a.id), allowed: false });
  assert.deepEqual(await work('kiro'), [at(a.id)]);
  await put(peer, { ...space, allowed: false });
  const covers = async () => { const [row, ...rest] = await work('kiro'); assert.deepEqual([row.spaceId, rest.length], [a.spaceId, 0]); return row.roomIds; };
  assert.deepEqual((await covers()).filter((id) => [a.id, b.id].includes(id)).sort(), [a.id, b.id].sort());
  const c = await make('C');
  assert.ok((await covers()).includes(c.id), 'a channel joined later');
  await allow(peer, at(b.id));
  assert.ok(!(await covers()).includes(b.id));
  await put(peer, { ...at(b.id), allowed: false });
  assert.ok((await work('kiro')).some((r) => r.roomIds?.includes(b.id)));
  await allow(peer, space);
  assert.deepEqual(await work('kiro'), []);
  assert.deepEqual(await work('cursor', owner), theirs, 'nobody else is told');
});

test('a work area sends without a question, so turning it off is recorded even when it was never allowed', async () => {
  srv.db.prepare("DELETE FROM user_settings WHERE key = 'ai-work-revoked'").run(); // rows left by the tests above
  const off = async (user = peer) => ((await get(user)).revoked || []).filter((r) => r.scope !== 'ask').map(({ at, roomIds, ...r }) => r);
  const a = (await app('POST', '/api/rooms', { title: 'Open A', visibility: 'private' }, peer.token)).room;
  const b = (await app('POST', '/api/rooms', { title: 'Open B', visibility: 'private' }, peer.token)).room;
  const one = grant('workspace', a.id, 'grok'), whole = { provider: 'grok', scope: 'workspace', spaceId: a.spaceId, version: 1 };
  assert.deepEqual(await off(), []);
  const answer = await put(peer, { ...one, allowed: false });
  assert.deepEqual([answer.grants.filter((g) => g.provider === 'grok'), answer.revoked.filter((r) => r.scope !== 'ask').map(({ at, ...r }) => r), answer.tells], [[], [one], true], 'the answer already says it is off');
  await put(peer, { ...one, allowed: false });
  assert.deepEqual(await off(), [one]);
  assert.equal((await allow(peer, one)).status, 200);
  assert.deepEqual(await off(), [], 'on again');
  await put(peer, { changes: ['bot', 'service', 'workspace', 'game'].map((scope) => ({ ...whole, scope, allowed: false })) });
  assert.deepEqual(await off(), [whole], 'the purposes that ask first are not recorded');
  assert.ok((await get(peer)).revoked.find((r) => r.spaceId)?.roomIds.includes(b.id));
  assert.deepEqual(await off(owner), [], 'nobody else is touched');
  await allow(peer, whole);
  assert.deepEqual(await off(), []);
  await put(peer, { clear: true });
  const all = (await get(peer)).revoked.filter((r) => r.scope === 'workspace');
  assert.deepEqual([CONSENT_PROVIDERS.every((p) => all.some((r) => r.provider === p && r.roomIds?.includes(b.id))), all.every((r) => r.spaceId)], [true, true], 'revoking everything leaves no work area on');
});

test('revoking everything also turns off work areas in direct messages, until each is allowed again there', async () => {
  srv.db.prepare("DELETE FROM user_settings WHERE key = 'ai-work-revoked'").run(); // rows left by the tests above
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room;
  const here = grant('workspace', dm.id), whole = { provider: 'claude', scope: 'workspace', spaceId: dm.spaceId, version: 1 };
  // The same reading as the Mac app: a space row is off in the rooms it lists (app/electron/sendConsent.mjs).
  const isOff = async (id, provider = 'claude', user = peer) => ((await get(user)).revoked || []).some((r) => r.scope === 'workspace' && r.provider === provider && (r.spaceId ? r.roomIds.includes(id) : r.roomId === id));
  const channel = (await app('POST', '/api/rooms', { title: 'Beside', visibility: 'private' }, peer.token)).room;
  assert.equal(channel.spaceId, dm.spaceId);
  await put(peer, { ...whole, allowed: false });
  assert.deepEqual([await isOff(channel.id), await isOff(dm.id)], [true, false], 'the switch of a space leaves direct messages alone, as it says');
  await put(peer, { clear: true });
  for (const provider of CONSENT_PROVIDERS) assert.deepEqual([await isOff(channel.id, provider), await isOff(dm.id, provider)], [true, true], provider);
  assert.equal(await isOff(dm.id, 'claude', owner), false, 'nobody else is touched');
  assert.ok(!JSON.stringify((await get(peer)).revoked).includes('"dms"'), 'the mark stays on the server');
  assert.deepEqual(given(await put(peer, { clear: true })), { status: 200, grants: [] });
  assert.equal(await isOff(dm.id), true, 'twice is the same');

  // Allowing it in that conversation only.
  await allow(peer, here);
  assert.deepEqual([await isOff(channel.id), await isOff(dm.id), await isOff(dm.id, 'codex')], [true, false, true]);
  await put(peer, { ...here, allowed: false });
  assert.equal(await isOff(dm.id), true);

  // The switch of the space says nothing about direct messages, so turning it on leaves them off.
  await allow(peer, whole);
  assert.deepEqual([await isOff(channel.id), await isOff(dm.id)], [false, true]);
  await allow(peer, here);
  assert.equal(await isOff(dm.id), false);
  await put(peer, { ...whole, allowed: false });
  assert.deepEqual([await isOff(channel.id), await isOff(dm.id)], [true, false]);
});

test('withdrawing the last service bot grant of a provider also stops its runs outside channels, however the channels go away', async () => {
  srv.db.prepare("DELETE FROM user_settings WHERE key = 'ai-work-revoked'").run(); // rows left by the tests above
  const off = async (provider = 'claude') => ((await get(peer)).revoked || []).filter((r) => r.provider === provider && r.scope === 'service').map(({ at, ...r }) => r);
  const own = grant('service');
  const outside = async (provider) => (await off(provider)).filter((r) => r.roomId === null);
  const withdraw = (g) => put(peer, { ...g, allowed: false });
  const room = async (title) => (await app('POST', '/api/rooms', { title, visibility: 'private', invite: [{ userId: peer.id }] }, owner.token)).room;
  const leave = async (id) => assert.equal((await app('POST', `/api/rooms/${id}/leave`, {}, peer.token)).status, 200);
  const a = (await room('A')).id, b = (await room('B')).id, c = (await room('C')).id;

  // Leaving is not withdrawing, even when nothing is left.
  await allow(peer, grant('service', a));
  await allow(peer, grant('service', b));
  await withdraw(grant('service', a));
  assert.deepEqual(await off(), [grant('service', a)], 'B is still allowed');
  await leave(b);
  assert.deepEqual(await outside(), []);
  await withdraw(grant('service', c));
  assert.deepEqual(await outside(), [], 'nothing was allowed');

  // The last one withdrawn: stays after leaving the channel, until that provider is allowed anywhere.
  await allow(peer, grant('service', c));
  await allow(peer, grant('service', c, 'codex'));
  await withdraw(grant('service', c));
  assert.deepEqual([await outside(), await outside('codex')], [[own], []]);
  await leave(c);
  assert.deepEqual(await off(), [grant('service', a), own]);
  await allow(peer, grant('service', a, 'codex'));
  assert.deepEqual(await outside(), [own], 'another provider');
  await allow(peer, grant('service', a));
  assert.deepEqual(await off(), []);

  // Everything at once, then the channel is deleted.
  const d = (await app('POST', '/api/rooms', { title: 'D', visibility: 'private' }, peer.token)).room.id;
  await allow(peer, grant('service', d));
  await put(peer, { clear: true });
  assert.equal((await app('DELETE', `/api/rooms/${d}`, null, peer.token)).status, 200);
  assert.deepEqual([await outside(), await outside('codex')], [[own], [grant('service', null, 'codex')]]);

  // A whole space counts as one place.
  const e = await room('E');
  const space = { provider: 'claude', scope: 'service', spaceId: e.spaceId, version: 1 };
  await allow(peer, space);
  assert.deepEqual(await outside(), []);
  await withdraw(grant('service', e.id));
  assert.deepEqual(await outside(), [], 'the other channels of the space stay allowed');
  await allow(peer, space);
  await withdraw(space);
  assert.deepEqual(await outside(), [own]);

  // The personal grant withdrawn on its own stays withdrawn until it is allowed itself.
  await allow(peer, own);
  await allow(peer, grant('service', e.id));
  await withdraw(own);
  assert.deepEqual(await outside(), [own]);
  await withdraw(grant('service', e.id));
  await allow(peer, grant('service', e.id));
  assert.deepEqual(await outside(), [own]);
  await allow(peer, own);
  assert.deepEqual(await outside(), []);
  await withdraw(grant('service', e.id));
  assert.deepEqual(await outside(), [], 'the personal grant is left');
  await withdraw(own);
  assert.deepEqual(await outside(), [own]);
  await allow(peer, grant('service', e.id));
  assert.deepEqual(await outside(), [], 'it was the last one, so any place counts');
});

test('withdrawing a channel bot is recorded for its channel only, and never for a member who did not choose', async () => {
  const off = async (user = peer) => ((await get(user)).revoked || []).filter((r) => r.scope === 'bot').map(({ at, ...r }) => r);
  const bot = grant('bot', roomId);
  await put(peer, { ...bot, allowed: false });
  assert.deepEqual(await off(), [], 'nothing was allowed');
  await allow(peer, bot);
  await allow(peer, grant('bot', roomId, 'codex'));
  await put(peer, { ...bot, allowed: false });
  assert.deepEqual([await off(), await off(owner)], [[bot], []]);
  assert.deepEqual((await get(peer)).everywhere, [], 'one channel does not reach the others');
  assert.ok(!JSON.stringify(await view(owner)).includes('revoked'), 'the channel does not see it');
  await allow(peer, bot);
  assert.deepEqual(await off(), []);
  // A channel taken out of a whole workspace is turned off, the others stay allowed.
  const { room } = await app('POST', '/api/rooms', { title: 'Bot off', visibility: 'private', invite: [{ userId: peer.id }] }, owner.token);
  const space = { provider: 'claude', scope: 'bot', spaceId: room.spaceId, version: 1 };
  await allow(peer, space);
  await put(peer, { ...grant('bot', room.id), allowed: false });
  assert.deepEqual(await off(), [grant('bot', room.id)]);
  await allow(peer, space);
  assert.deepEqual(await off(), []);
  await put(peer, { ...space, allowed: false });
  assert.ok((await get(peer)).revoked.find((r) => r.scope === 'bot' && r.spaceId === room.spaceId).roomIds.includes(room.id));
});

test('withdrawing the bot home or everything is told apart from withdrawing one channel, until it is allowed everywhere again', async () => {
  const wide = async (user = peer) => (await get(user)).everywhere.map((r) => `${r.scope}:${r.provider}`).sort();
  const own = grant('service');
  const withdraw = (g) => put(peer, { ...g, allowed: false });
  await withdraw(own);
  assert.deepEqual(await wide(), [], 'nothing was allowed');
  // The last channel withdrawn on its own also stops runs outside channels, but it is not everywhere.
  await allow(peer, grant('service', roomId));
  await withdraw(grant('service', roomId));
  assert.ok((await get(peer)).revoked.some((r) => r.scope === 'service' && r.roomId === null));
  assert.deepEqual(await wide(), []);
  // The bot home: that provider only, and a channel allowed again leaves the others covered.
  await allow(peer, own);
  await allow(peer, grant('service', null, 'codex'));
  await withdraw(own);
  assert.deepEqual(await wide(), ['service:claude']);
  await allow(peer, grant('service', roomId));
  assert.deepEqual(await wide(), ['service:claude']);
  await allow(peer, own);
  assert.deepEqual(await wide(), []);
  // Everything: every provider and both kinds of bot.
  await put(peer, { clear: true });
  assert.equal((await wide()).length, CONSENT_PROVIDERS.length * 2);
  assert.deepEqual(await wide(owner), [], 'only the member');
  await allow(peer, own);
  assert.deepEqual((await wide()).filter((x) => x.endsWith(':claude')), ['bot:claude']);
  await put(peer, { allow: ['claude'] });
  assert.deepEqual((await wide()).filter((x) => x.endsWith(':claude')), []);
  assert.ok((await wide()).includes('bot:codex'), 'another provider keeps its choice');
  // Another server version may leave its own rows: a live grant wins, and an older personal row counts only when it is known to come from the bot home.
  const save = (name, rows) => srv.db.prepare('INSERT OR REPLACE INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)').run(peer.id, name, rows, new Date().toISOString());
  save('ai-everywhere-revoked', JSON.stringify([{ provider: 'claude', scope: 'service', version: 1, at: 'x' }]));
  assert.deepEqual(await wide(), []);
  save('ai-everywhere-revoked', '{broken');
  save('ai-work-revoked', JSON.stringify([{ ...grant('service', null, 'grok'), at: 'x' }, { ...grant('service', null, 'kiro'), at: 'x', all: true }]));
  assert.deepEqual(await wide(), ['service:grok']);
});

test('a changed grant tells only the devices of that member, without contents', async () => {
  const open = (user) => new Promise((resolve) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    s.heard = [];
    s.on('message', (text) => { const m = JSON.parse(text); if (m.type === 'consents.changed') s.heard.push(m); if (m.type === 'hello') resolve(s); });
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token: user.token, proto: Number(PROTO_HEADER['X-Room-Proto']) })));
  });
  srv.db.prepare("DELETE FROM user_settings WHERE key = 'ai-work-revoked'").run(); // rows left by the tests above
  const phone = await open(peer), mac = await open(peer), someone = await open(owner);
  const told = async (what) => {
    await what();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual([someone.heard, mac.heard], [[], phone.heard]);
    for (const m of phone.heard) assert.deepEqual(m, { type: 'consents.changed' });
    mac.heard = [];
    return phone.heard.splice(0).length;
  };
  try {
    assert.equal(await told(() => allow(peer, grant('private'))), 1);
    assert.equal(await told(() => allow(peer, grant('private'))), 0, 'nothing changed');
    assert.equal(await told(() => put(peer, { ...grant('private'), allowed: false })), 1);
    assert.equal(await told(() => allow(peer, grant('nothing'))), 0, 'refused');
    assert.equal(await told(() => put(peer, { clear: true })), 1, 'work areas too');
    assert.equal(await told(() => put(peer, { clear: true })), 0, 'nothing left to turn off');
    srv.db.prepare("DELETE FROM user_settings WHERE key = 'ai-work-revoked'").run(); // a withdrawn space row would count below

    // Leaving a channel drops its grants. Joining one that a withdrawn space row covers counts too.
    const { room } = await app('POST', '/api/rooms', { title: 'Left', visibility: 'private', invite: [{ userId: peer.id }] }, owner.token);
    await allow(peer, grant('workspace', room.id));
    assert.equal(await told(() => app('DELETE', `/api/rooms/${room.id}/members/${peer.id}`, null, owner.token)), 2, 'the grant above and the removal');
    const invite = async () => app('POST', '/api/rooms', { title: 'Joined', visibility: 'private', invite: [{ userId: peer.id }] }, owner.token);
    assert.equal(await told(invite), 0);
    const space = { provider: 'claude', scope: 'workspace', spaceId: room.spaceId, version: 1 };
    await allow(peer, space);
    await put(peer, { ...space, allowed: false });
    let joined;
    assert.equal(await told(async () => { joined = (await invite()).room; }), 3, 'two changes and the new channel');
    assert.ok((await get(peer)).revoked.some((r) => r.roomIds?.includes(joined.id)));
  } finally { for (const s of [phone, mac, someone]) s.terminate(); }
});

test('every grant the apps save can be withdrawn just as the permission lists show it', async () => {
  // Both apps change permissions only through botConsent.js: this is what they really send, and the server that really answers.
  const api = async (method, resource, body) => {
    const { status, ...answer } = await raw(method, resource, body, peer.token);
    if (status !== 200) throw Object.assign(new Error(JSON.stringify(answer.error)), { status });
    return answer;
  };
  const { spaceId } = srv.db.prepare('SELECT space_id AS spaceId FROM rooms WHERE id = ?').get(roomId);
  const inSpace = (scope) => ({ provider: 'claude', scope, spaceId, version: 1 });
  const bare = ({ roomIds, ...g }) => g;
  const only = async (wanted) => assert.deepEqual((await readGrants(api)).map(bare), wanted);
  const personal = ['ask', 'private', 'images', 'files', 'rewrite', 'service'].map((scope) => grant(scope));
  const room = ['context', 'bot', 'service', 'workspace', 'game'].map((scope) => grant(scope, roomId));
  const space = ['context', 'bot', 'service', 'workspace', 'game'].map(inSpace);
  const marked = (g) => (g.scope === 'service' ? { ...g, auto: true } : g);
  const fresh = () => srv.db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key GLOB 'ai-*'").run(peer.id); // a channel switched off before stays off when a bot is allowed later

  for (const g of [...personal, ...room, ...space]) {
    const name = `${g.scope} ${g.spaceId ? 'space' : g.roomId ? 'room' : 'personal'}`;
    await readGrants(api); // the app reads the list before it changes it, and learns here that this server keeps the mark
    await readGrants(api, { ...g, allowed: true });
    await only([marked(g)]);
    const [listed] = await readGrants(api);
    await readGrants(api, { ...listed, allowed: false });
    await only([]);
  }
  // The board switches several at once, both ways.
  for (const several of [space.filter((g) => g.scope !== 'context'), space.filter((g) => ['bot', 'context'].includes(g.scope))]) {
    fresh();
    await readGrants(api, { changes: several.map((g) => ({ ...g, allowed: true })) });
    assert.equal((await readGrants(api)).length, several.length);
    await readGrants(api, { changes: (await readGrants(api)).map((g) => ({ ...g, allowed: false })) });
    await only([]);
  }
  // What the question itself saves: a call with my posts and its files, for the channel or for the workspace.
  for (const [answer, target] of [[true, { roomId }], [{ spaceId }, { spaceId }]]) {
    fresh();
    const wanted = ['service', 'bot'].map((scope) => grant(scope, roomId));
    assert.equal(await requireGrants(api, wanted, async () => answer, () => true), true);
    const rows = await readGrants(api);
    assert.ok(rows.some((g) => g.scope === 'service' && g.auto === true && Object.entries(target).every(([k, v]) => g[k] === v)), JSON.stringify(rows));
    assert.ok(rows.some((g) => g.scope === 'context'), 'my posts are asked for together with the bot');
    for (const g of rows) await readGrants(api, { ...g, allowed: false });
    await only([]);
  }
  // Withdrawing one channel out of a workspace grant leaves the other channels, still marked.
  await readGrants(api, { ...inSpace('service'), allowed: true });
  await readGrants(api, { ...grant('service', roomId), allowed: false });
  const { grants, revoked } = await readConsents(api);
  assert.ok(!grants.some((g) => g.roomId === roomId || g.roomIds?.includes(roomId)), JSON.stringify(grants));
  assert.ok(!revoked.length || revoked.every((g) => g.scope !== 'ask'));
});

test('allowing everything covers every purpose, workspace and direct message of the named platforms, and undoes what was turned off', async () => {
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  const spaceId = spaceOf(roomId);
  await put(peer, { ...grant('private'), allowed: true });
  await put(peer, { ...grant('context', roomId), allowed: false });
  await put(peer, { ...grant('game', roomId, 'grok'), allowed: true });
  await put(peer, { clear: true });
  const { grants, revoked = [], status } = await put(peer, { allow: ['claude', 'codex'] });
  assert.equal(status, 200);
  assert.deepEqual(revoked.filter((g) => ['claude', 'codex'].includes(g.provider)), [], 'nothing of theirs is left as withdrawn');
  assert.ok(revoked.some((g) => g.provider === 'grok' && g.scope === 'workspace'), 'another platform keeps its choice');
  assert.ok(grants.every((g) => ['claude', 'codex'].includes(g.provider)));
  for (const provider of ['claude', 'codex']) {
    const mine = grants.filter((g) => g.provider === provider);
    const scopes = (test) => mine.filter(test).map((g) => g.scope).sort();
    assert.deepEqual(scopes((g) => g.roomId === null), ['ask', 'files', 'images', 'private', 'rewrite', 'service']);
    for (const at of [(g) => g.spaceId === spaceId, (g) => g.roomId === dm]) assert.deepEqual(scopes(at), ['bot', 'context', 'game', 'service', 'workspace']);
    assert.ok(mine.filter((g) => g.scope === 'service').every((g) => g.auto), 'automations too');
    for (const id of [roomId, dm]) assert.deepEqual(await view(owner, id, provider), { status: 200, authors: [peer.id], callers: [peer.id], serviceCallers: [peer.id], workspaceCallers: [peer.id], gameAuthors: [peer.id] });
  }
  assert.deepEqual((await put(peer, { allow: ['codex', 'claude'] })).grants.length, grants.length, 'again changes nothing');
  assert.equal((await put(peer, { clear: true })).grants.length, 0);
});

test('allowing everything takes known platforms only, and nothing else in the same request', async () => {
  for (const body of [{ allow: [] }, { allow: 'claude' }, { allow: ['nope'] }, { allow: ['claude', 'claude'] }, { allow: null }, { allow: ['claude'], clear: true }, { allow: ['claude'], ...grant('ask') }]) {
    assert.equal((await put(peer, body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual((await get(peer)).grants, []);
});

test('allowing everything leaves room for later choices however many direct messages there are', async () => {
  const add = srv.db.prepare("INSERT INTO rooms (title, kind, space_id, created_by, created_at, updated_at) SELECT 'dm', kind, space_id, created_by, created_at, updated_at FROM rooms WHERE id = ?");
  const join = srv.db.prepare('INSERT INTO members (room_id, user_id, joined_at) VALUES (?, ?, 1)');
  const dm = (await app('POST', '/api/dm', { userId: peer.id }, owner.token)).room.id;
  const made = [];
  try {
    for (let i = 0; i < 300; i++) { const id = Number(add.run(dm).lastInsertRowid); made.push(id); join.run(id, peer.id); }
    const all = await put(peer, { allow: ['claude'] });
    assert.equal(all.status, 200);
    assert.ok(all.grants.filter((g) => made.includes(g.roomId)).length === 1500);
    assert.equal((await allow(peer, grant('ask', null, 'codex'))).status, 200);
  } finally {
    await put(peer, { clear: true });
    for (const id of made) { srv.db.prepare('DELETE FROM members WHERE room_id = ?').run(id); srv.db.prepare('DELETE FROM rooms WHERE id = ?').run(id); }
  }
});

test('allowing everything past the limit saves nothing, and a workspace that was left or deleted is never included', async () => {
  const add = srv.db.prepare("INSERT INTO spaces (name, created_by, created_at) VALUES ('many', ?, '2026-01-01')");
  const join = srv.db.prepare("INSERT INTO space_members (space_id, user_id, joined_at) VALUES (?, ?, '2026-01-01')");
  const made = [];
  try {
    for (let i = 0; i < 257; i++) { const id = Number(add.run(owner.id).lastInsertRowid); made.push(id); if (i) join.run(id, peer.id); }
    await allow(peer, grant('ask'));
    const before = await get(peer);
    assert.equal((await put(peer, { allow: ['claude'] })).status, 409);
    assert.deepEqual(await get(peer), before);
    const [gone] = made.splice(1, 1);
    for (const id of made.splice(3)) { srv.db.prepare('DELETE FROM space_members WHERE space_id = ?').run(id); srv.db.prepare('DELETE FROM spaces WHERE id = ?').run(id); }
    srv.db.prepare("UPDATE spaces SET deleted_at = '2026-01-02' WHERE id = ?").run(gone);
    const { status, grants } = await put(peer, { allow: ['claude'] });
    assert.equal(status, 200);
    const spaces = new Set(grants.map((g) => g.spaceId).filter(Boolean));
    assert.deepEqual([made[0], gone, made[1], made[2]].map((id) => spaces.has(id)), [false, false, true, true], 'not joined, deleted, joined, joined');
    made.push(gone);
  } finally {
    await put(peer, { clear: true });
    for (const id of made) { srv.db.prepare('DELETE FROM space_members WHERE space_id = ?').run(id); srv.db.prepare('DELETE FROM spaces WHERE id = ?').run(id); }
  }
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
