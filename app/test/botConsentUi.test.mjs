import test from 'node:test';
import assert from 'node:assert/strict';
import { botGrant, botGrants, hasGrant, providerName, readGrants, requireGrants } from '../src/lib/botConsent.js';
import { withRoomMacro } from '../src/lib/roomMacros.js';

const personal = botGrant('codex', 'bot', 42);
const service = botGrant('codex', 'service', 42);
const current = () => true;

function server() {
  let grants = [];
  const calls = [];
  const api = async (method, path, data) => {
    assert.equal(path, '/api/me/ai-consents');
    calls.push({ method, data });
    if (method === 'PUT') {
      const { allowed, ...grant } = data;
      grants = grants.filter((g) => !hasGrant([g], grant));
      if (allowed) grants.push(grant);
    }
    return { grants };
  };
  return { calls, api };
}

test('own macro and another member share a provider grant only within one room and scope', async () => {
  const meta = withRoomMacro({ aiMentions: [2, 3], svcMentions: [5] }, { id: 9, rev: 1 }, 1);
  assert.ok(meta.aiMentions.includes(1));
  const grants = await botGrants({ roomId: 42, meta, members: [
    { userId: 1, ai: 'codex' }, { userId: 2, ai: 'codex' }, { userId: 3, ai: 'claude' },
  ], userId: 1, svcBots: [{ id: 5, ownerId: 1 }], getBot: async (id) => ({ id, ownerId: 1, settings: { platform: 'codex' } }) });
  assert.deepEqual(grants, [personal, { ...personal, provider: 'claude' }, service]);
  assert.match(providerName('codex'), /OpenAI/);
  assert.match(providerName('claude'), /Anthropic/);
  for (const patch of [{ scope: 'context' }, { roomId: 9 }, { provider: 'claude' }, { version: 0 }]) {
    assert.equal(hasGrant([{ ...personal, ...patch }], personal), false);
  }
  assert.equal(hasGrant([service], botGrant('codex', 'service', null)), false);
});

test('unavailable provider or another owner never inherits a default platform', async () => {
  const base = { roomId: 42, userId: 1 };
  for (const options of [
    { meta: { aiMentions: [2] } },
    { meta: { aiMentions: [2] }, members: [{ userId: 2, ai: 'none' }] },
    { meta: { svcMentions: [8] }, svcBots: [{ id: 8, ownerId: 2 }], getBot: () => assert.fail() },
    { meta: { svcMentions: [8] }, svcBots: [{ id: 8, ownerId: 1 }], getBot: () => ({ id: 7, settings: { platform: 'codex' } }) },
  ]) await assert.rejects(botGrants({ ...base, ...options }), { code: 'unknown_ai_provider' });
});

test('cancel, allow, repeat and revoke use live grants and never copy a request into settings', async () => {
  const { api, calls } = server();
  assert.equal(await requireGrants(api, [personal, service], (g) => g === personal, current), false);
  assert.deepEqual(calls.map((c) => c.method), ['GET']);
  assert.equal(await requireGrants(api, [personal], () => true, current), true);
  assert.deepEqual(calls.at(-1), { method: 'PUT', data: { ...personal, allowed: true } });
  assert.equal(await requireGrants(api, [personal], () => assert.fail(), current), true);
  assert.deepEqual(await readGrants(api, { ...personal, allowed: false }), []);
  assert.equal(await requireGrants(api, [personal], () => false, current), false);
});

test('session switch, offline, malformed and refused saves stop sending', async () => {
  const { api, calls } = server();
  let live = true;
  assert.equal(await requireGrants(api, [personal], () => { live = false; return true; }, () => live), false);
  assert.equal(calls.length, 1);
  for (const broken of [async () => { throw Error('offline'); }, async () => ({}), async () => ({ grants: [] })]) {
    await assert.rejects(requireGrants(broken, [personal], current, current));
  }
});
