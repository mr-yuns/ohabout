import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

const TEST_PASSWORD = 'invite-test-password';
const DEFAULT_DATE = Date.parse('2026-11-27T00:00:00.000Z');
const DAY_MS = 86_400_000;

async function setup(t, { signupCode = false } = {}) {
  let currentTime = DEFAULT_DATE;
  const codes = new Map();
  const server = createRoomServer({
    rateLimit: false,
    clock: () => currentTime,
    signupCode,
    onBootstrapCode: ({ email, code }) => codes.set(email, code),
    mailer: { send: async ({ to, subject }) => codes.set(to, subject.match(/\d{6}$/)?.[0]) },
  });
  t.after(() => server.close());
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...await res.json() };
  };
  const call = appClient(raw);
  const signup = (email, code) => call('POST', '/api/signup', { email, name: email.split('@')[0], password: TEST_PASSWORD, code });
  async function verificationCode(email) {
    const response = await raw('POST', '/api/signup/code', { email });
    assert.equal(response.status, 200);
    assert.match(codes.get(email), /^\d{6}$/);
    return codes.get(email);
  }
  const login = (email) => call('POST', '/api/login', { email, password: TEST_PASSWORD });
  const ownerEmail = 'owner@example.com';
  assert.equal((await signup(ownerEmail, signupCode ? await verificationCode(ownerEmail) : undefined)).status, 200);
  const owner = await login(ownerEmail);
  assert.equal(owner.status, 200);

  async function register(email, code = undefined) {
    const result = await signup(email, code);
    assert.equal(result.status, 200);
    return result.user;
  }

  async function approve(user) {
    const res = companyAdminToken
      ? await raw('PATCH', `/api/org/users/${user.id}`, { status: 'active', spaceKeys: [] }, companyAdminToken)
      : await call('POST', `/api/admin/users/${user.id}`, { status: 'active', orgAdmin: false }, owner.token);
    assert.equal(res.status, 200);
  }

  let companyAdminToken = null;

  async function active(email) {
    const user = await register(email);
    await approve(user);
    const result = await login(email);
    assert.equal(result.status, 200);
    if (!companyAdminToken) companyAdminToken = result.token;
    return result;
  }

  async function room({ spaceId } = {}, token = owner.token) {
    const res = await call('POST', '/api/rooms', { title: '출시 준비', kind: 'feature', spaceId }, token);
    assert.equal(res.status, 200);
    return res.room;
  }

  const accept = (token, session) => raw('POST', '/api/invite-links/accept', { token }, session);

  return {
    server, origin, raw, call, owner, signup, verificationCode, register, approve, active, login, room, accept,
    moveTime: (ms) => { currentTime = DEFAULT_DATE + ms; },
  };
}

const links = (room) => `/api/rooms/${room.id}/invite-links`;

test('초대받은 이메일로 로그인하면 한 번만 채널에 들어가고 다시 수락해도 같은 방으로 이동한다', async (t) => {
  const { server, raw, call, owner, active, room: newRoom, accept } = await setup(t);
  const room = await newRoom();
  const recipient = await active('recipient@example.com');
  const stranger = await active('stranger@example.com');
  const issued = await call('POST', links(room), { email: ' Recipient@Example.com ', role: ' QA ' }, owner.token);
  assert.equal(issued.status, 200);
  assert.match(issued.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(issued.invite.email, 'recipient@example.com');
  assert.equal(issued.invite.role, 'QA');
  assert.equal(issued.invite.createdAt, '2026-11-27T00:00:00.000Z');
  assert.equal(issued.invite.expiresAt, '2026-12-04T00:00:00.000Z');
  assert.equal(issued.invite.status, 'active');
  const before = await raw('GET', links(room), null, owner.token);
  assert.deepEqual(before.invites, [issued.invite]);
  assert.ok(!JSON.stringify(before).includes(issued.token));
  const digest = server.db.prepare('SELECT token_hash FROM room_invite_links WHERE id = ?').get(issued.invite.id);
  assert.equal(digest.token_hash, createHash('sha256').update(issued.token).digest('hex'));

  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, recipient.token)).status, 404);
  assert.equal((await accept(issued.token)).status, 401);
  const wrongAccount = await accept(issued.token, stranger.token);
  assert.equal(wrongAccount.status, 404);
  assert.equal(wrongAccount.error.code, 'invalid_invite');
  assert.deepEqual(wrongAccount, await accept('x'.repeat(43), stranger.token));

  const [first, retry] = await Promise.all([call('POST', '/api/invite-links/accept', { token: issued.token }, recipient.token), accept(issued.token, recipient.token)]);
  assert.deepEqual(first, { status: 200, roomId: room.id, spaceId: room.spaceId });
  assert.deepEqual(retry, first);
  const snapshot = await call('GET', `/api/rooms/${room.id}`, null, recipient.token);
  assert.equal(snapshot.me.role, 'QA');
  assert.equal(snapshot.me.ai, 'none');
  assert.equal(snapshot.members.filter((member) => member.userId === recipient.user.id).length, 1);
  const entryNotes = server.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND author_id = ? AND json_extract(meta, '$.event') = 'member_join'").get(room.id, recipient.user.id);
  assert.equal(entryNotes.n, 1);
  const listed = await raw('GET', links(room), null, owner.token);
  assert.equal(listed.invites[0].status, 'accepted');
  assert.equal(listed.invites[0].acceptedAt, '2026-11-27T00:00:00.000Z');
  await call('POST', `/api/rooms/${room.id}/leave`, {}, recipient.token);
  assert.deepEqual(await accept(issued.token, recipient.token), wrongAccount);
  assert.equal((await raw('GET', `/api/rooms/${room.id}`, null, recipient.token)).status, 404);
});

test('회수와 만료는 방의 정보를 반환하거나 구성원으로 추가하지 않는다', async (t) => {
  const { raw, owner, active, room: newRoom, accept, moveTime } = await setup(t);
  const room = await newRoom();
  const recipient = await active('recipient@example.com');
  const expired = await raw('POST', links(room), { email: recipient.user.email }, owner.token);
  const revoked = await raw('POST', links(room), { email: recipient.user.email }, owner.token);
  assert.equal(expired.status, 200);
  assert.equal(revoked.status, 200);
  const path = `${links(room)}/${revoked.invite.id}`;
  const revocation = await raw('DELETE', path, null, owner.token);
  assert.deepEqual(revocation, { status: 200, ok: true,
    invite: { ...revoked.invite, status: 'revoked', revokedAt: revoked.invite.createdAt } });
  const closed = await accept(revoked.token, recipient.token);
  assert.equal(closed.error?.code, 'invalid_invite');
  moveTime(7 * DAY_MS);
  assert.deepEqual(await accept(expired.token, recipient.token), closed);
  assert.equal((await raw('GET', `/api/rooms/${room.id}`, null, recipient.token)).status, 404);
  const { invites } = await raw('GET', links(room), null, owner.token);
  assert.equal(invites.find((invite) => invite.id === revoked.invite.id).status, 'revoked');
  assert.equal(invites.find((invite) => invite.id === expired.invite.id).status, 'expired');
});

test('새 가입자는 관리자 승인 뒤에만 초대를 수락할 수 있다', async (t) => {
  const { raw, call, owner, signup, verificationCode, register, approve, login, room: newRoom, accept } = await setup(t, { signupCode: true });
  const room = await newRoom();
  const email = 'new@example.com';
  const issued = await raw('POST', links(room), { email }, owner.token);
  assert.equal(issued.status, 200);
  assert.equal((await signup(email)).error?.code, 'bad_code');
  const joined = await register(email, await verificationCode(email));
  assert.equal(joined.status, 'pending');
  assert.equal((await login(email)).error?.code, 'pending');
  assert.equal((await accept(issued.token)).status, 401);
  assert.equal((await raw('GET', links(room), null, owner.token)).invites[0].status, 'active');

  await approve(joined);
  const recipient = await login(email);
  assert.equal(recipient.status, 200);
  assert.equal((await raw('GET', `/api/rooms/${room.id}`, null, recipient.token)).status, 404);
  assert.deepEqual(await accept(issued.token, recipient.token), { status: 200, roomId: room.id, spaceId: room.spaceId });
  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, recipient.token)).status, 200);
});

test('방 참가자는 자기 초대만 관리하고 팀 공간 밖의 사람 추가는 실제 공간 관리자에게만 허용한다', async (t) => {
  const { raw, call, owner, active, room: newRoom, accept } = await setup(t);
  const member = await active('member@example.com');
  const guest = await active('guest@example.com');
  const futureMember = await active('future@example.com');
  const result = await call('POST', '/api/spaces', { name: '출시 팀' }, member.token);
  assert.equal(result.status, 200);
  const { space } = result;
  for (const user of [futureMember.user]) {
    const added = await call('POST', `/api/spaces/${space.id}/members`, { userId: user.id }, member.token);
    assert.equal(added.status, 200);
  }
  const room = await newRoom({ spaceId: space.id }, member.token);
  const anotherRoom = await newRoom({ spaceId: space.id }, member.token);
  const direct = await call('POST', `/api/rooms/${room.id}/members`, { userId: futureMember.user.id }, member.token);
  assert.equal(direct.status, 200);

  const ownerInvite = await raw('POST', links(room), { email: guest.user.email }, member.token);
  const memberInvite = await raw('POST', links(room), { email: futureMember.user.email }, futureMember.token);
  assert.equal(ownerInvite.status, 200);
  assert.equal(memberInvite.status, 200);
  assert.equal((await raw('POST', links(room), { email: guest.user.email }, futureMember.token)).status, 403);
  assert.deepEqual((await raw('GET', links(room), null, futureMember.token)).invites.map(({ id }) => id), [memberInvite.invite.id]);
  const hidden = await raw('DELETE', `${links(room)}/${ownerInvite.invite.id}`, null, futureMember.token);
  assert.equal(hidden.status, 404);
  assert.equal((await raw('GET', links(room), null, guest.token)).status, 404);
  assert.equal((await raw('GET', links(room), null, member.token)).invites.length, 2);

  const added = await accept(ownerInvite.token, guest.token);
  assert.deepEqual(added, { status: 200, roomId: room.id, spaceId: room.spaceId });
  const guestSpace = (await call('GET', '/api/spaces', null, guest.token)).spaces.find((item) => item.id === space.id);
  assert.equal(guestSpace.isAdmin, false);
  assert.equal((await raw('GET', `/api/rooms/${anotherRoom.id}`, null, guest.token)).status, 404);
  await call('DELETE', `/api/spaces/${space.id}/members/${futureMember.user.id}`, null, member.token);
  assert.equal((await accept(memberInvite.token, futureMember.token)).error?.code, 'invalid_invite');
});

test('채널 구성원 저장이 실패하면 팀 공간 추가와 초대 소비도 되돌아간다', async (t) => {
  const { server, raw, call, owner, active, room: newRoom, accept } = await setup(t);
  const guest = await active('guest@example.com');
  const recipient = await active('recipient@example.com');
  const { space } = await call('POST', '/api/spaces', { name: '출시 팀' }, guest.token);
  const room = await newRoom({ spaceId: space.id }, guest.token);
  const issued = await raw('POST', links(room), { email: recipient.user.email }, guest.token);
  assert.equal(issued.status, 200);

  // 실제 DB 쓰기 실패를 이 시험의 데이터베이스에만 재현합니다.
  server.db.exec(`CREATE TRIGGER invite_member_test_failure BEFORE INSERT ON members
    WHEN NEW.room_id = ${room.id} AND NEW.user_id = ${recipient.user.id}
    BEGIN SELECT RAISE(ABORT, 'invite_membership_test_failure'); END`);
  assert.equal((await accept(issued.token, recipient.token)).status, 500);
  assert.equal((await call('GET', '/api/spaces', null, recipient.token)).spaces.some((item) => item.id === space.id), false);
  assert.equal((await raw('GET', links(room), null, guest.token)).invites[0].status, 'active');

  server.db.exec('DROP TRIGGER invite_member_test_failure');
  assert.deepEqual(await accept(issued.token, recipient.token), { status: 200, roomId: room.id, spaceId: space.id });
});

test('수락한 구성원은 방 열쇠를 따로 받고 이전 대화 범위는 수락 시점에 정해진다', async (t) => {
  const { raw, call, owner, active, room: newRoom, accept } = await setup(t);
  const room = await newRoom();
  const recipient = await active('recipient@example.com');
  const issued = await raw('POST', links(room), { email: recipient.user.email }, owner.token);
  assert.equal(issued.status, 200);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { historyVisible: false }, owner.token)).status, 200);
  const old = await call('POST', `/api/rooms/${room.id}/messages`, { body: '수락 전 대화' }, owner.token);
  assert.equal(old.status, 200);
  assert.equal((await accept(issued.token, recipient.token)).status, 200);
  const after = await call('POST', `/api/rooms/${room.id}/messages`, { body: '수락 후 대화' }, owner.token);
  assert.equal(after.status, 200);
  const request = () => call('GET', `/api/rooms/${room.id}`, null, recipient.token);
  assert.ok((await request()).messages.find((message) => message.id === after.messages[0].id)?.locked);

  call.approve = 'grant';
  await call.syncAll();
  const snapshot = await request();
  assert.equal(snapshot.messages.find((message) => message.id === after.messages[0].id)?.body, '수락 후 대화');
  assert.ok(!snapshot.messages.some((message) => message.id === old.messages[0].id));
});

test('초대 안내는 로그인 없이 열리고 브라우저에 초대 값을 되돌려 주지 않는다', async (t) => {
  const { origin } = await setup(t);
  const token = 'x'.repeat(43);
  const response = await fetch(origin + '/invite#' + token, { headers: { 'accept-language': 'ko' } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('vary'), /Accept-Language/);
  assert.match(response.headers.get('content-type'), /text\/html/i);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(response.headers.has('content-security-policy'));
  const html = await response.text();
  assert.ok(!html.includes(token));
  assert.equal(html.match(/ohabout:\/\/invite\//g).length, 1);
  assert.match(html, /<title>채널 초대 · Oh! About<\/title>/);
  assert.match(html, /<h1>Oh! About 채널 초대<\/h1>/);
  assert.match(html, /Oh! About에서 열기/);
  assert.doesNotMatch(html, /이전 버전|id="legacy"/);
  assert.match(html, /<html lang="ko">/);
  // 언어는 주소에 담을 수 없어(앱이 만든 /invite#토큰) 쿠키 → 브라우저 언어로 정해요. 아무 정보가 없으면 영어예요.
  for (const headers of [{}, { 'accept-language': 'fr-FR,fr;q=0.9' }, { cookie: 'ohabout_lang=en', 'accept-language': 'ko' }]) {
    const english = await (await fetch(origin + '/invite', { headers })).text();
    assert.match(english, /<html lang="en">/);
    assert.match(english, /<title>Channel invite · Oh! About<\/title>/);
    assert.match(english, /Open in Oh! About/);
    assert.match(english, /aria-label="Oh! About home"/);
    assert.doesNotMatch(english.replace(/<style>[\s\S]*?<\/style>/, ''), /[가-힣]/);
  }
  const cookieKo = await (await fetch(origin + '/invite', { headers: { cookie: 'ohabout_lang=ko' } })).text();
  assert.match(cookieKo, /<title>채널 초대 · Oh! About<\/title>/);
});

test('유효한 링크는 방마다 50개까지 발급하고 회수하면 자리를 비운다', async (t) => {
  const { raw, owner, room: newRoom } = await setup(t);
  const room = await newRoom();
  const otherRoom = await newRoom();
  const issue = (where) => raw('POST', links(where), { email: 'recipient@example.com' }, owner.token);
  const issued = await Promise.all(Array.from({ length: 51 }, () => issue(room)));
  assert.equal(issued.filter((result) => result.status === 200).length, 50);
  const refused = issued.find((result) => result.status !== 200);
  assert.equal(refused.status, 429);
  assert.equal(refused.error.code, 'too_many_invite_links');
  assert.equal((await issue(otherRoom)).status, 200);

  const first = issued.find((result) => result.status === 200);
  const revoked = await raw('DELETE', `${links(room)}/${first.invite.id}`, null, owner.token);
  assert.equal(revoked.invite?.status, 'revoked');
  assert.equal((await issue(room)).status, 200);
});

test('최근 목록이 100행을 넘으면 오래된 활성 링크를 먼저 포함한다', async (t) => {
  const { raw, owner, room: newRoom } = await setup(t);
  const room = await newRoom();
  const issue = () => raw('POST', links(room), { email: 'recipient@example.com' }, owner.token);
  const active = await issue();
  const revoked = [];
  for (let i = 0; i < 101; i += 1) {
    const row = await issue();
    assert.equal(row.status, 200);
    assert.equal((await raw('DELETE', `${links(room)}/${row.invite.id}`, null, owner.token)).status, 200);
    revoked.push(row.invite.id);
  }
  const { invites } = await raw('GET', links(room), null, owner.token);
  assert.deepEqual(invites.map(({ id }) => id), [active.invite.id, ...revoked.slice(-99).reverse()]);
});

test('정기 정리는 수락·회수 또는 만료부터 30일 지난 링크 기록을 지운다', async (t) => {
  const { server, raw, owner, active, room: newRoom, accept, moveTime } = await setup(t);
  const room = await newRoom();
  const recipient = await active('recipient@example.com');
  const issue = () => raw('POST', links(room), { email: recipient.user.email }, owner.token);
  const accepted = await issue();
  const revoked = await issue();
  const expired = await issue();
  assert.equal((await accept(accepted.token, recipient.token)).status, 200);
  assert.equal((await raw('DELETE', `${links(room)}/${revoked.invite.id}`, null, owner.token)).status, 200);

  const persistedIds = () => server.db.prepare('SELECT id FROM room_invite_links ORDER BY id').all().map(({ id }) => id);
  moveTime(30 * DAY_MS - 1);
  server.purge();
  assert.deepEqual(persistedIds(), [accepted.invite.id, revoked.invite.id, expired.invite.id]);
  moveTime(30 * DAY_MS);
  server.purge();
  assert.deepEqual(persistedIds(), [expired.invite.id]);
  moveTime(36 * DAY_MS);
  const fresh = await issue();
  assert.equal(fresh.status, 200);
  moveTime(37 * DAY_MS);
  server.purge();
  assert.deepEqual(persistedIds(), [fresh.invite.id]);
});

test('수락과 동시에 회수하면 DELETE는 실제 최종 상태를 돌려준다', async (t) => {
  const { raw, owner, active, room: newRoom, accept } = await setup(t);
  const room = await newRoom();
  const recipient = await active('recipient@example.com');
  const issued = await raw('POST', links(room), { email: recipient.user.email }, owner.token);
  const remove = () => raw('DELETE', `${links(room)}/${issued.invite.id}`, null, owner.token);
  const [joined, deleted] = await Promise.all([accept(issued.token, recipient.token), remove()]);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.ok, true);
  assert.equal(deleted.invite?.status, joined.status === 200 ? 'accepted' : 'revoked');
  assert.deepEqual(deleted.invite, (await raw('GET', links(room), null, owner.token)).invites[0]);

  const accepted = await raw('POST', links(room), { email: recipient.user.email }, owner.token);
  assert.equal((await accept(accepted.token, recipient.token)).status, 200);
  const after = await raw('DELETE', `${links(room)}/${accepted.invite.id}`, null, owner.token);
  assert.equal(after.invite?.status, 'accepted');
  assert.equal(after.invite?.revokedAt, null);
});
