import assert from 'node:assert/strict';
import test from 'node:test';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

test('room-wide unanswered decisions outlive the message window and respect each viewer and recipient', async (t) => {
  const srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.invalid' });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  t.after(() => srv.close());
  const origin = 'http://127.0.0.1:' + srv.server.address().port;
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { 'Content-Type': 'application/json', ...PROTO_HEADER,
      ...(token && { Authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
    return { ...await res.json(), status: res.status };
  };
  const api = appClient(raw);
  const adminProfile = { name: 'Admin', email: 'admin@example.invalid', password: 'test-password-admin' };
  await api('POST', '/api/signup', adminProfile);
  const admin = (await api('POST', '/api/login', adminProfile)).token;
  const users = [];
  for (const name of ['River', 'Oak', 'Ash', 'Elm']) {
    const profile = { name, email: name + '@example.invalid', password: 'test-password-' + name };
    const { user } = await api('POST', '/api/signup', profile);
    const approved = users.length
      ? await raw('PATCH', '/api/org/users/' + user.id, { status: 'active' }, users[0].token)
      : await api('POST', '/api/admin/users/' + user.id, { status: 'active' }, admin);
    assert.equal(approved.status, 200, approved.error?.message);
    users.push({ id: user.id, token: (await api('POST', '/api/login', profile)).token });
  }
  const [author, oak, ash, late] = users;
  const { room } = await api('POST', '/api/rooms', { title: 'Response coverage', kind: 'feature', visibility: 'private',
    invite: [{ userId: oak.id }, { userId: ash.id }] }, author.token);
  const path = '/api/rooms/' + room.id;
  for (const u of [oak, ash]) assert.equal((await api('POST', path + '/join', {ai: 'none', role: 'Support'}, u.token)).status, 200);
  const ask = async (body, targets) => {
    const r = await api('POST', path + '/messages', { kind: 'question', targetUserIds: targets, body, meta: { needsDecision: true } }, author.token);
    assert.equal(r.status, 200, r.error?.message);
    return r.messages[0];
  };
  const first = await ask('Which terms apply to a service interruption?', [oak.id, ash.id]);
  for (let i = 0; i < 52; i++) await api('POST', path + '/messages', { kind: 'chat', body: 'Update ' + i }, author.token);
  const page = await api('GET', path + '?latest=1&limit=50', undefined, oak.token);
  assert.ok(!page.messages.some(m => m.id === first.id));
  const pending = u => api('GET', path + '/pending-decision-questions', undefined, u.token);
  const seen = await pending(oak);
  assert.equal(seen.status, 200);
  assert.equal(seen.questions[0].body, first.body);
  assert.deepEqual(seen.questions[0].awaitingUserIds.sort(), [oak.id, ash.id].sort());
  const wire = await raw('GET', path + '/pending-decision-questions', undefined, author.token);
  assert.ok(!JSON.stringify(wire).includes(first.body), 'public server returns sealed message content');
  assert.equal((await pending(late)).status, 403);
  await api('PATCH', path, { historyVisible: false }, author.token);
  await api('POST', path + '/members', { userId: late.id }, author.token);
  await api('POST', path + '/join', {ai: 'none', role: 'Support'}, late.token);
  assert.deepEqual((await pending(late)).questions, [], 'late joiner cannot see old questions');
  assert.equal((await api('PUT', '/api/me/blocks/' + author.id, undefined, oak.token)).status, 200);
  assert.deepEqual((await pending(oak)).questions, []);
  await api('DELETE', '/api/me/blocks/' + author.id, undefined, oak.token);
  const answer = await api('POST', path + '/messages', { kind: 'chat', body: 'Offer an extension.', threadId: first.id }, oak.token);
  assert.equal(answer.status, 200);
  const approval = answer.messages.find(m => m.kind === 'decision_request');
  assert.deepEqual((await pending(author)).questions[0].awaitingUserIds, [ash.id]);
  assert.equal((await api('POST', path + '/decisions', { requestId: approval.id, outcome: 'approve' }, oak.token)).status, 200);
  assert.deepEqual((await pending(author)).questions[0].awaitingUserIds, [ash.id]);
  await api('POST', path + '/messages', { kind: 'chat', body: 'Apply the existing criteria.', threadId: first.id }, ash.token);
  assert.deepEqual((await pending(author)).questions, []);
  for (let i = 0; i < 51; i++) await ask('Check policy ' + i, [oak.id]);
  const recent = await pending(author);
  assert.equal(recent.questions.length, 50);
  assert.equal(recent.hasMore, true);
  assert.equal(recent.questions[0].body, 'Check policy 50');
  const deleted = recent.questions[0].id;
  assert.equal((await api('DELETE', path + '/messages/' + deleted, undefined, author.token)).status, 200);
  const final = await pending(author);
  assert.equal(final.hasMore, false);
  assert.ok(final.questions.every(m => m.id !== deleted));
});
