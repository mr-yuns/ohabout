import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { appClient, fileTransport, PROTO_HEADER } from './support/client.js';

let server, base, owner, member, peer, guest, partner, home, other, lobby;
const headers = token => ({ ...PROTO_HEADER, ...(token && { authorization: `Bearer ${token}` }) });
async function raw(method, path, body, token) {
  const response = await fetch(base + path, {
    method, headers: { ...headers(token), 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, ...await response.json() };
}
const app = appClient(raw, { files: fileTransport(() => base) });
const get = (viewer, path) => raw('GET', path, undefined, viewer.token);
const post = (viewer, path, body) => raw('POST', path, body, viewer.token);

async function account(name, domain, approver) {
  const email = `${name}@${domain}`;
  const password = 'fixture-password';
  const { user } = await app('POST', '/api/signup', { email, password, name });
  if (approver) {
    const org = user.approvalBy === 'org';
    const approved = await app(org ? 'PATCH' : 'POST', `/api/${org ? 'org' : 'admin'}/users/${user.id}`, { status: 'active' }, approver.token);
    assert.equal(approved.status, 200);
  }
  const login = await app('POST', '/api/login', { email, password, client: 'mobile', device: 'test phone' });
  assert.equal(login.status, 200);
  const devices = await raw('GET', '/api/me/devices', undefined, login.token);
  assert.equal(devices.devices.find(d => d.current).client, 'mobile');
  const photo = `data:image/png;base64,${Buffer.from(name).toString('base64')}`;
  assert.equal((await raw('PATCH', '/api/me', { statusText: name, photo }, login.token)).status, 200);
  return { id: user.id, name, email, photo, token: login.token };
}

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'company-'));
  server = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '', publicEmailDomains: ['public.example.com'] });
  await new Promise(resolve => server.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.server.address().port}`;
  const root = await account('root', 'example.com');
  guest = await account('guest', 'public.example.com', root);
  assert.equal((await get(guest, '/api/org')).isPublic, true);
  partner = await account('partner', 'partner.example.com', root);
  other = (await app('PUT', '/api/org/home', { name: 'Partner' }, partner.token)).homeSpace.id;
  owner = await account('owner', 'review.example.com', root);
  home = (await app('PUT', '/api/org/home', { name: 'Review' }, owner.token)).homeSpace.id;
  lobby = (await get(guest, '/api/spaces')).spaces.find(s => s.isDefault).id;
  assert.equal((await raw('PATCH', '/api/org/settings', { companyOnly: true }, owner.token)).settings.companyOnly, true);
  member = await account('member', 'review.example.com', owner);
  peer = await account('peer', 'review.example.com', owner);
  await app.syncAll();
  await app.syncAll();
});
after(() => server.close());

async function search(viewer, query, spaceId) {
  const suffix = spaceId ? `&spaceId=${spaceId}` : '';
  const res = await get(viewer, `/api/users?q=${encodeURIComponent(query)}${suffix}`);
  assert.equal(res.status, 200);
  return res.users;
}

test('company-only mobile sessions see their workspace and can contact colleagues', async () => {
  for (const viewer of [member, peer]) {
    const { user } = await get(viewer, '/api/me');
    assert.equal(user.companyOnly, true);
    assert.equal(user.orgAdmin, false);
    assert.equal((await get(viewer, '/api/admin/users')).status, 403);
    assert.equal((await raw('PATCH', '/api/org/settings', { companyOnly: false }, viewer.token)).status, 403);
    assert.deepEqual((await get(viewer, '/api/spaces')).spaces.map(s => s.id), [home]);
    const colleague = viewer === member ? peer : member;
    for (const query of [colleague.name, colleague.email]) {
      const profile = (await search(viewer, query, home)).find(u => u.id === colleague.id);
      assert.equal(profile.statusText, colleague.name);
    }
    assert.equal((await get(viewer, `/api/users/${colleague.id}/photo`)).photo, colleague.photo);
    assert.equal((await app('POST', '/api/dm', { userId: colleague.id }, viewer.token)).room.spaceId, home);
  }
});

test('public and unrelated company accounts cannot discover or contact company-only members in either direction', async () => {
  for (const inside of [member, peer]) {
    for (const outside of [guest, partner]) {
      for (const [viewer, target, space] of [[inside, outside, home], [outside, inside, lobby]]) {
        for (const query of [target.name, target.email.toUpperCase()]) {
          for (const scope of [space, undefined]) {
            assert.deepEqual(await search(viewer, query, scope), []);
          }
        }
        assert.equal((await get(viewer, `/api/users/${target.id}/photo`)).status, 404);
        assert.equal((await post(viewer, '/api/dm', { userId: target.id })).status, 404);
        assert.equal((await get(viewer, `/api/spaces/${viewer === inside ? lobby : home}/members`)).status, 404);
      }
    }
  }
});

async function privateRoom(viewer, spaceId) {
  const res = await app('POST', '/api/rooms', { title: viewer.name, spaceId, visibility: 'private', kind: 'discussion' }, viewer.token);
  assert.equal(res.status, 200);
  return res.room.id;
}

test('private messages and attachments are restricted to channel members', async () => {
  for (const [author, space, others] of [[member, home, [guest, partner, peer, owner]], [guest, lobby, [member, peer]], [partner, other, [member, peer]]]) {
    const id = await privateRoom(author, space);
    const path = `/api/rooms/${id}`;
    const file = await app.content(author.token).uploadFile(id, Buffer.from('sample'), { name: 'sample.txt', mime: 'text/plain' });
    const sent = await app('POST', path + '/messages', { body: 'Private message', files: [file.id] }, author.token);
    const message = `${path}/messages/${sent.messages[0].id}`;
    const download = async viewer => {
      const response = await fetch(`${base}${path}/files/${file.id}`, { headers: headers(viewer.token) });
      await response.arrayBuffer();
      return response.status;
    };
    assert.equal((await get(author, message)).status, 200);
    assert.equal(await download(author), 200);
    assert.ok((await get(author, '/api/rooms')).rooms.some(room => room.id === id));
    for (const viewer of others) {
      assert.ok(!(await get(viewer, '/api/rooms')).rooms.some(room => room.id === id));
      assert.equal((await get(viewer, path)).status, 404);
      assert.equal((await get(viewer, message)).status, 404);
      assert.equal(await download(viewer), 404);
    }
  }
});

test('company-only members cannot invite outsiders or accept links outside their company', async () => {
  const inside = await privateRoom(member, home);
  assert.equal((await get(member, `/api/spaces/${other}/members`)).status, 404);
  for (const [outside, space] of [[partner, other], [guest, lobby]]) {
    const external = await privateRoom(outside, space);
    assert.equal((await post(owner, `/api/spaces/${home}/members`, { userId: outside.id })).error.code, 'org_space_member');
    for (const [viewer, target, room] of [[member, outside, inside], [outside, member, external]]) {
      assert.equal((await post(viewer, `/api/rooms/${room}/members`, { userId: target.id })).status, 404);
    }
    assert.equal((await post(member, `/api/rooms/${inside}/invite-links`, { email: outside.email })).status, 403);
    const link = await post(outside, `/api/rooms/${external}/invite-links`, { email: member.email });
    assert.equal(link.status, 200);
    const accepted = await post(member, '/api/invite-links/accept', { token: link.token });
    assert.equal(accepted.status, space === lobby ? 404 : 403);
    assert.equal((await get(member, `/api/rooms/${external}`)).status, 404);
  }
  const link = await post(member, `/api/rooms/${inside}/invite-links`, { email: peer.email });
  assert.equal(link.status, 200);
  assert.equal((await post(guest, '/api/invite-links/accept', { token: link.token })).status, 404);
  assert.equal((await post(peer, '/api/invite-links/accept', { token: link.token })).status, 200);
});
