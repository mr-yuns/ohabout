import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER } from '../../../server/test/support/client.js';
import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS, isTerminalPlatform } from '../../../app/electron/agentPlatforms.mjs';
import { hasGrant, readGrants } from '../../../app/src/lib/botConsent.js';
import { installConsent } from '../../src/ui/aiConsent.js';

test('mobile and desktop share permissions, except for excluded channels and new memberships after a split', async (t) => {
  const srv = createRoomServer({ dbPath: ':memory:', backupDir: '', rateLimit: false });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  t.after(() => srv.close());
  const base = 'http://127.0.0.1:' + srv.server.address().port;
  const app = appClient(async (method, path, body, token) => {
    const res = await fetch(base + path, {
      method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body),
    });
    return { status: res.status, ...await res.json() };
  });
  const account = { email: 'workspace@example.invalid', password: 'only-for-local-testing' };
  await app('POST', '/api/signup', { ...account, name: 'Test' });
  const login = async () => {
    const { user, token } = await app('POST', '/api/login', account);
    return { user, epoch: 1, api: async (method, path, body) => {
      const res = await app(method, path, body, token);
      assert.ok(res.status >= 200 && res.status < 300, method + ' ' + path + ' ' + res.status);
      return res;
    } };
  };
  const phone = await login();
  const mac = await login();
  const create = async title => (await phone.api('POST', '/api/rooms', { title, visibility: 'private' })).room;
  const first = await create('One');
  const second = await create('Two');
  const spaceId = first.spaceId;
  assert.ok(spaceId > 0);
  const scopes = ['bot', 'game', 'service', 'workspace'];
  const choices = (target, allowed) => CHAT_PLATFORM_IDS.flatMap(provider =>
    scopes.map(scope => ({ ...target, provider, scope, version: 1, allowed })));
  const grant = (room, provider = 'claude', scope = 'bot') => ({ provider, scope, roomId: room.id, version: 1 });
  const verify = (rows, room, expected) => {
    for (const g of choices({ roomId: room.id }, true)) assert.equal(hasGrant(rows, g), expected);
    for (const { id } of AGENT_PLATFORMS) {
      assert.equal(hasGrant(rows, grant(room, id, 'context')), false);
      if (isTerminalPlatform(id)) {
        for (const scope of scopes) assert.equal(hasGrant(rows, grant(room, id, scope)), false);
      } else {
        assert.equal(hasGrant(rows, grant(room, id)), expected, id);
      }
    }
  };
  let prompts = 0, posts = 0;
  const uninstall = installConsent(phone, phone.user.id, prompt => {
    if (prompt?.posts === 'only') { posts++; prompt.answer('request'); } // the call is allowed; only my messages in the channel are asked, once
    else if (prompt) { prompts++; prompt.answer(false); }
  }, () => assert.fail('lookup failed'), id => [first, second].find(r => r.id === id));
  t.after(uninstall);
  await readGrants(phone.api, { changes: choices({ spaceId }, true) });
  const third = await create('Third');
  const all = await readGrants(mac.api);
  for (const room of [first, second, third]) verify(all, room, true);
  for (const provider of CHAT_PLATFORM_IDS) {
    for (const scope of scopes) assert.equal(await phone.requestAiConsent([grant(second, provider, scope)]), true);
  }
  for (const provider of CHAT_PLATFORM_IDS) assert.equal(await phone.requestAiConsent([grant(second, provider)]), true);
  assert.deepEqual([prompts, posts], [0, CHAT_PLATFORM_IDS.length]);
  await readGrants(mac.api, { changes: choices({ roomId: first.id }, false) });
  const fourth = await create('Fourth');
  const rows = await readGrants(phone.api);
  assert.equal(rows.some(g => g.spaceId === spaceId), false);
  for (const room of [first, fourth]) verify(rows, room, false);
  for (const room of [second, third]) verify(rows, room, true);
  assert.equal(await phone.requestAiConsent([grant(first)]), false);
  assert.equal(await phone.requestAiConsent([grant(second, 'codex', 'game')]), true);
  assert.equal(prompts, 1);
  const restored = await readGrants(phone.api, { changes: choices({ roomId: first.id }, true) });
  verify(restored, first, true);
  verify(restored, fourth, false);
  const cleared = await readGrants(mac.api, { changes: choices({ spaceId }, false) });
  assert.equal(cleared.length, 0);
});
