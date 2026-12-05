import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { DEFAULT_SERVER } from '../../src/bridge/csp.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { createInviteFlow } from '../../src/ui/inviteFlow.js';
import { fakeSockets, memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';

const PASSWORD = 'local-invite-test-password';

test('iPhone 통로로 가입 승인을 거친 초대 대상이 올바른 공간과 방에 역할을 갖고 참여한다', async (t) => {
  const srv = createRoomServer({ rateLimit: false });
  let room;
  t.after(async () => {
    try { await room?.logout(); } finally { await srv.close(); }
  });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;

  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const signup = async (email, name) => {
    const res = await call('POST', '/api/signup', { email, name, password: PASSWORD });
    assert.equal(res.status, 200);
    return res.user;
  };
  const approve = (user, token) => call('POST', `/api/admin/users/${user.id}`, { status: 'active', orgAdmin: false }, token);
  const approveOrg = (user, token) => raw('PATCH', `/api/org/users/${user.id}`, { status: 'active', spaceKeys: [] }, token);

  const bootstrapEmail = 'bootstrap@gmail.com';
  const issuerEmail = 'issuer@example.com';
  const wrongEmail = 'wrong@example.com';
  const recipientEmail = 'recipient@example.com';
  await signup(bootstrapEmail, '앱 관리자');
  const appAdmin = await call('POST', '/api/login', { email: bootstrapEmail, password: PASSWORD });
  assert.equal(appAdmin.status, 200);
  const issuerCandidate = await signup(issuerEmail, '방 관리자');
  assert.equal((await approve(issuerCandidate, appAdmin.token)).status, 200);
  const issuer = await call('POST', '/api/login', { email: issuerEmail, password: PASSWORD });
  assert.equal(issuer.status, 200);
  const wrong = await signup(wrongEmail, '다른 계정');
  assert.equal((await approveOrg(wrong, issuer.token)).status, 200);
  const recipient = await signup(recipientEmail, '초대 대상');

  const { space, status } = await call('POST', '/api/spaces', { name: '시험 워크스페이스' }, issuer.token);
  assert.equal(status, 200);
  const created = await call('POST', '/api/rooms', { kind: 'feature', title: '화면 문구 바꾸기', spaceId: space.id }, issuer.token);
  assert.equal(created.status, 200);
  const roomId = created.room.id;
  const issued = await raw('POST', `/api/rooms/${roomId}/invite-links`, { email: recipientEmail, role: 'QA' }, issuer.token);
  assert.equal(issued.status, 200);

  const secure = memorySecure();
  const backends = memoryBackends();
  room = new MobileRoom({
    kdf: { minN: TEST_KDF_N },
    secure, prefs: memoryPrefs(), openBackend: backends.open, dropBackend: backends.drop,
    deviceName: () => '시험 iPhone', WebSocket: fakeSockets().FakeSocket,
    fetch: (url, init) => {
      const { origin: expected, pathname, search } = new URL(url);
      assert.equal(expected, DEFAULT_SERVER);
      return fetch(origin + pathname + search, init);
    },
  });

  let state;
  const navigated = [];
  const flow = createInviteFlow(room, (next) => { state = next; });
  flow.open(`ohabout://invite/${issued.token}`);
  await assert.rejects(room.login(recipientEmail, PASSWORD), { code: 'pending' });
  assert.equal(state.pending, true);

  await room.login(wrongEmail, PASSWORD);
  await flow.accept(room.user.id, (result) => navigated.push(result));
  assert.equal(state.problem, 'invalid_invite');
  assert.deepEqual(navigated, []);
  await flow.switchAccount(room.user.id);
  assert.equal(room.user, null);

  assert.equal((await approveOrg(recipient, issuer.token)).status, 200);
  await room.login(recipientEmail, PASSWORD);
  await flow.accept(room.user.id, (result) => navigated.push(result));
  assert.deepEqual(navigated, [{ roomId, spaceId: space.id }]);
  assert.equal(state.pending, false);
  const actual = await room.api('GET', `/api/rooms/${roomId}`);
  assert.equal(actual.room.title, '화면 문구 바꾸기');
  assert.equal(actual.room.spaceId, space.id);
  assert.equal(actual.me.role, 'QA');

  await assert.rejects(room.api('PATCH', `/api/org/admins/${wrong.id}`, { sub: true }), { code: 'not_org_admin' });
  await room.logout();
  await room.login(issuerEmail, PASSWORD);
  const granted = await room.api('PATCH', `/api/org/admins/${recipient.id}`, { sub: true });
  assert.equal(granted.user.orgRole, 'sub');
  const transferred = await room.api('PATCH', `/api/org/admins/main/${recipient.id}`, {});
  assert.equal(transferred.user.orgRole, 'main');
  assert.equal((await room.api('GET', '/api/org')).me.orgRole, null);
});
