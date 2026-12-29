import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';
import { until } from './support/until.mjs';

const TEST_PASSWORD = 'invite-test-password';
const DEFAULT_DATE = Date.parse('2026-11-27T00:00:00.000Z');
const DAY_MS = 86_400_000;

async function setup(t, { signupCode = false, realClock = false } = {}) {
  let currentTime = DEFAULT_DATE;
  const codes = new Map();
  const server = createRoomServer({
    rateLimit: false,
    ...(realClock ? {} : { clock: () => currentTime }), // realClock: 채널에 남는 나감 글의 시각과 견주는 시험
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
  const missing = await accept('x'.repeat(43), stranger.token);
  assert.deepEqual([wrongAccount.error.detail, missing.error.detail], [{ reason: 'account' }, { reason: 'ended' }]);
  assert.deepEqual({ ...wrongAccount.error, detail: null }, { ...missing.error, detail: null }, '까닭 칸 말고는 없는 링크와 같음');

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
  assert.deepEqual(await accept(issued.token, recipient.token), missing);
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
  // canReissue: 다시 복사하려면 새로 만들어야 하는 줄에서, 이 사람이 만들 수 있는지(만들 수 없으면 앱이 [복사]를 두지 않아요)
  const inviter = await active('inviter@example.com');
  assert.equal((await call('POST', `/api/spaces/${space.id}/members`, { userId: inviter.user.id }, member.token)).status, 200);
  const own = await newRoom({ spaceId: space.id }, inviter.token);
  assert.equal((await call('POST', `/api/rooms/${own.id}/members`, { userId: member.user.id }, inviter.token)).status, 200);
  const outside = await raw('POST', links(own), { email: 'outside@example.com' }, member.token);
  const inside = await raw('POST', links(own), { email: futureMember.user.email }, member.token);
  const rights = async (token) => Object.fromEntries((await raw('GET', links(own), null, token)).invites.map((x) => [x.id, x.canReissue]));
  assert.deepEqual(await rights(member.token), { [outside.invite.id]: true, [inside.invite.id]: true });
  assert.deepEqual(await rights(inviter.token), { [outside.invite.id]: false, [inside.invite.id]: true }, '채널을 만들었지만 워크스페이스 관리자가 아닌 사람');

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
  const expired = await raw('POST', links(room), { email: 'later@example.com' }, owner.token); // 수락하면 같은 사람의 남은 링크는 사용 중지돼서 다른 사람으로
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

test('내보낸 사람은 남은 초대 링크로 비공개 채널에 다시 들어오지 못하고, 새로 만든 링크로는 들어온다', async (t) => {
  const { raw, call, owner, active, room: newRoom, accept } = await setup(t);
  const room = await newRoom();
  const guest = await active('guest@example.com');
  const other = await active('other@example.com');
  const issue = async (email = guest.user.email, extra = {}) => { const r = await raw('POST', links(room), { email, ...extra }, owner.token); assert.equal(r.status, 200); return r; };
  const statusOf = async (link) => (await raw('GET', links(room), null, owner.token)).invites.find((x) => x.id === link.invite.id).status;
  const seen = async () => (await raw('GET', `/api/rooms/${room.id}`, null, guest.token)).status;
  const kick = async () => assert.equal((await call('DELETE', `/api/rooms/${room.id}/members/${guest.user.id}`, null, owner.token)).status, 200);

  // 새로 만들어도 먼저 보낸 링크는 그대로 쓸 수 있어요(말없이 죽지 않게)
  const first = await issue();
  const second = await issue(guest.user.email, { role: 'QA' });
  const others = await issue(other.user.email);
  assert.deepEqual([await statusOf(first), await statusOf(second)], ['active', 'active']);

  // 하나로 참여하면 같은 사람의 남은 링크도 함께 끝나요(다른 사람 것은 그대로)
  assert.equal((await accept(first.token, guest.token)).status, 200);
  assert.deepEqual([await statusOf(first), await statusOf(second), await statusOf(others)], ['accepted', 'revoked', 'active']);
  await kick();
  assert.equal(await seen(), 404);
  for (const link of [first, second]) assert.equal((await accept(link.token, guest.token)).error?.code, 'invalid_invite');
  assert.equal(await seen(), 404);

  // 내보낸 뒤 새로 만든 링크로는 들어와요
  const again = await issue();
  assert.equal((await accept(again.token, guest.token)).status, 200);
  assert.equal(await seen(), 200);

  // 구성원일 때 만든 링크: 내보낼 때 사용 중지돼요
  const spare = await issue();
  await kick();
  assert.equal(await statusOf(spare), 'revoked');
  assert.equal((await accept(spare.token, guest.token)).error?.code, 'invalid_invite');
  assert.equal(await seen(), 404);

  // 스스로 나갈 때도 같아요
  assert.equal((await accept((await issue()).token, guest.token)).status, 200);
  const left = await issue();
  assert.equal((await call('POST', `/api/rooms/${room.id}/leave`, {}, guest.token)).status, 200);
  assert.equal((await accept(left.token, guest.token)).error?.code, 'invalid_invite');
  assert.equal(await statusOf(others), 'active');
});

test('워크스페이스에서 내보낸 사람은 그 안의 어느 채널 초대 링크로도 다시 들어오지 못한다', async (t) => {
  const { raw, call, active, room: newRoom, accept } = await setup(t);
  const lead = await active('lead@example.com');
  const guest = await active('guest@example.com');
  const { space } = await call('POST', '/api/spaces', { name: '출시 팀' }, lead.token);
  const { space: apart } = await call('POST', '/api/spaces', { name: '다른 팀' }, lead.token);
  const joined = await newRoom({ spaceId: space.id }, lead.token);
  const never = await newRoom({ spaceId: space.id }, lead.token);
  const outside = await newRoom({ spaceId: apart.id }, lead.token);
  const issue = async (room) => { const r = await raw('POST', links(room), { email: guest.user.email }, lead.token); assert.equal(r.status, 200); return r.token; };
  assert.equal((await accept(await issue(joined), guest.token)).status, 200);
  const left = [await issue(joined), await issue(never)]; // never: 아직 들어가 본 적 없는 채널
  const elsewhere = await issue(outside);

  assert.equal((await call('DELETE', `/api/spaces/${space.id}/members/${guest.user.id}`, null, lead.token)).status, 200);
  for (const token of left) assert.equal((await accept(token, guest.token)).error?.code, 'invalid_invite');
  assert.equal((await call('GET', '/api/spaces', null, guest.token)).spaces.some((x) => x.id === space.id), false);
  assert.equal((await accept(elsewhere, guest.token)).status, 200, '다른 워크스페이스의 링크는 그대로');
  assert.equal((await accept(await issue(never), guest.token)).status, 200, '내보낸 뒤 새로 만든 링크로는 들어와요');
});

test('계정을 지우면 그 이메일의 초대 링크도 없어져 같은 이메일로 다시 가입해도 들어오지 못한다', async (t) => {
  const { server, raw, owner, active, room: newRoom, accept } = await setup(t);
  const room = await newRoom();
  await active('mate@example.com'); // 이 회사의 관리자(먼저 들어온 사람)
  const guest = await active('guest@example.com');
  const issue = async () => (await raw('POST', links(room), { email: guest.user.email }, owner.token)).token;
  assert.equal((await accept(await issue(), guest.token)).status, 200);
  const spare = await issue();
  server.eraseAccount(guest.user.id);
  assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM room_invite_links WHERE email = ?').get(guest.user.email).n, 0);
  const back = await active('guest@example.com');
  assert.equal((await accept(spare, back.token)).error?.code, 'invalid_invite');
});

test('서버를 켤 때 이미 참여한 사람에게 남은 예전 링크를 사용 중지한다', async (t) => {
  const { server, raw, owner, active, room: newRoom, accept, moveTime } = await setup(t);
  const room = await newRoom();
  const guest = await active('guest@example.com');
  const issue = async (email) => (await raw('POST', links(room), { email }, owner.token)).invite.id;
  const used = await raw('POST', links(room), { email: guest.user.email }, owner.token);
  const old = await issue(guest.user.email);
  const other = await issue('other@example.com');
  moveTime(1000);
  assert.equal((await accept(used.token, guest.token)).status, 200);
  server.db.prepare('UPDATE room_invite_links SET revoked_at = NULL WHERE id = ?').run(old); // 이 고침 전의 서버가 남긴 모양
  moveTime(2000);
  const fresh = await issue(guest.user.email); // 참여한 뒤에 만든 것은 그대로
  server.purge(true);
  const status = Object.fromEntries((await raw('GET', links(room), null, owner.token)).invites.map((x) => [x.id, x.status]));
  assert.deepEqual([status[used.invite.id], status[old], status[other], status[fresh]], ['accepted', 'revoked', 'active', 'active']);
});

test('이미 참여한 사람이 끝난 링크를 눌러도 그 채널을 연다. 구성원이 아니면 지금처럼 막는다', async (t) => {
  const { server, raw, call, owner, active, room: newRoom, accept, moveTime } = await setup(t);
  const room = await newRoom();
  const guest = await active('guest@example.com');
  const other = await active('other@example.com');
  const issue = async () => { const r = await raw('POST', links(room), { email: guest.user.email }, owner.token); assert.equal(r.status, 200); return r; };
  const [used, second] = [await issue(), await issue()];
  const opened = { status: 200, roomId: room.id, spaceId: room.spaceId };
  assert.deepEqual(await accept(used.token, guest.token), opened);
  const notes = () => server.db.prepare('SELECT count(*) AS n FROM messages WHERE room_id = ?').get(room.id).n;
  const had = notes();
  assert.deepEqual(await accept(second.token, guest.token), opened, '참여하면서 사용 중지된 둘째 링크');
  const stopped = await issue();
  assert.equal((await raw('DELETE', `${links(room)}/${stopped.invite.id}`, null, owner.token)).status, 200);
  assert.deepEqual(await accept(stopped.token, guest.token), opened, '관리자가 사용 중지한 링크');
  const late = await issue();
  moveTime(7 * DAY_MS);
  assert.deepEqual(await accept(late.token, guest.token), opened, '기간이 지난 링크');
  assert.equal(notes(), had, '들어왔다는 줄을 또 남기지 않음');
  for (const link of [used, second, stopped, late]) assert.equal((await accept(link.token, other.token)).error?.code, 'invalid_invite', '다른 이메일');
  assert.equal((await call('DELETE', `/api/rooms/${room.id}/members/${guest.user.id}`, null, owner.token)).status, 200);
  for (const link of [used, second, stopped, late]) assert.equal((await accept(link.token, guest.token)).error?.code, 'invalid_invite', '내보낸 뒤');
});

test('서버를 켤 때 이미 내보낸 사람에게 남은 예전 링크를 사용 중지한다. 다시 부르려고 만든 링크와 새 손님 것은 그대로', async (t) => {
  const { server, raw, call, owner, active, room: newRoom, accept } = await setup(t, { realClock: true });
  const lead = await active('lead@example.com');
  const who = {};
  for (const n of ['late', 'direct', 'open', 'space', 'stay', 'back', 'idle', 'maker', 'halted']) who[n] = await active(`${n}@example.com`);
  const ok = (r) => { assert.equal(r.status ?? 200, 200, JSON.stringify(r)); return r; };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 4)); // 만든 시각이 서로 다르게
  const made = {};
  const issue = async (name, room, email, by = owner) => { await tick(); made[name] = ok(await raw('POST', links(room), { email: `${email}@example.com` }, by.token)); await tick(); return made[name]; };
  const kick = async (room, n, by = owner) => ok(await call('DELETE', `/api/rooms/${room.id}/members/${who[n].user.id}`, null, by.token));
  const add = async (room, n, by = owner) => ok(await call('POST', `/api/rooms/${room.id}/members`, { userId: who[n].user.id, role: '' }, by.token));

  // 채널에서 내보낸 사람
  const room = await newRoom();
  ok(await accept((await issue('쓴 링크', room, 'late')).token, who.late.token));
  await issue('끊음: 링크로 참여한 뒤 내보내기 전에 만든 것', room, 'late');
  await issue('끊음: 직접 초대로 들어온 사람', room, 'direct');
  await add(room, 'direct');
  const open = await newRoom();
  ok(await call('PATCH', `/api/rooms/${open.id}`, { visibility: 'public' }, owner.token));
  await issue('끊음: 공개 채널에 스스로 참여한 사람', open, 'open');
  ok(await call('POST', `/api/rooms/${open.id}/join-public`, {}, who.open.token));
  await kick(room, 'late'); await kick(room, 'direct'); await kick(open, 'open');
  await issue('그대로: 내보낸 뒤 다시 부르려고 만든 것', room, 'late');

  // 워크스페이스에서 내보낸 사람: 들어간 적 없는 다른 채널의 링크까지
  const { space } = ok(await call('POST', '/api/spaces', { name: '출시 팀' }, lead.token));
  const [first, never] = [await newRoom({ spaceId: space.id }, lead.token), await newRoom({ spaceId: space.id }, lead.token)];
  for (const n of ['space', 'stay', 'back', 'idle']) ok(await call('POST', `/api/spaces/${space.id}/members`, { userId: who[n].user.id }, lead.token));
  for (const n of ['space', 'stay', 'back']) await add(first, n, lead);
  await issue('끊음: 워크스페이스에서 내보낸 사람의 들어간 적 없는 채널', never, 'space', lead);
  await issue('그대로: 다른 채널만 나간 사람', never, 'stay', lead);
  await issue('그대로: 내보냈다가 다시 넣은 사람', never, 'back', lead);
  await issue('그대로: 새 손님', never, 'fresh', lead);
  await kick(first, 'stay', lead);
  for (const n of ['space', 'back']) ok(await call('DELETE', `/api/spaces/${space.id}/members/${who[n].user.id}`, null, lead.token));
  ok(await call('POST', `/api/spaces/${space.id}/members`, { userId: who.back.user.id }, lead.token));
  await issue('그대로: 워크스페이스에서 내보낸 뒤 다시 부르려고 만든 것', never, 'space', lead);

  // 링크를 만든 사람이 채널에서 빠지거나 계정이 멈춤
  for (const n of ['maker', 'halted']) { await add(room, n); await issue(`끊음: 만든 사람이 없음 ${n}`, room, `for-${n}`, who[n]); }
  await kick(room, 'maker');
  server.db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(who.halted.user.id);

  const clean = () => {
    server.db.exec('UPDATE room_invite_links SET revoked_at = NULL WHERE accepted_at IS NULL'); // 이 고침 전의 서버가 남긴 모양
    server.purge(true);
    return Object.entries(made).filter(([name]) => name !== '쓴 링크').map(([name, x]) => [name, server.db.prepare('SELECT revoked_at FROM room_invite_links WHERE id = ?').get(x.invite.id).revoked_at !== null]);
  };
  for (const [name, off] of clean()) assert.equal(off, name.startsWith('끊음'), name);

  // 나감 글 하나의 meta 가 깨져 있으면 그 글만 건너뛰고 나머지는 끊어요
  const name = '끊음: 공개 채널에 스스로 참여한 사람';
  server.db.prepare("UPDATE messages SET meta = 'x' WHERE room_id = ? AND kind = 'system' AND json_extract(meta, '$.event') = 'member_removed'").run(open.id);
  for (const [was, off] of clean()) assert.equal(off, was.startsWith('끊음') && was !== name, was);
});

test('링크를 만든 사람이 채널에서 빠졌어도 이미 구성원인 사람이 누르면 채널을 연다. 구성원이 아니면 막고, 만든 사람이 돌아와도 링크는 되살아나지 않는다', async (t) => {
  const { raw, call, owner, active, room: newRoom, accept } = await setup(t, { realClock: true });
  const room = await newRoom();
  const maker = await active('maker@example.com');
  const guest = await active('guest@example.com');
  const other = await active('other@example.com');
  const add = async (who) => assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: who.user.id, role: '' }, owner.token)).status, 200);
  const statusOf = async (id) => (await raw('GET', links(room), null, owner.token)).invites.find((x) => x.id === id).status;
  await add(maker);
  const forGuest = await raw('POST', links(room), { email: guest.user.email }, maker.token);
  const forOther = await raw('POST', links(room), { email: other.user.email }, maker.token);
  await add(guest);
  assert.equal((await call('DELETE', `/api/rooms/${room.id}/members/${maker.user.id}`, null, owner.token)).status, 200);
  assert.deepEqual(await accept(forGuest.token, guest.token), { status: 200, roomId: room.id, spaceId: room.spaceId });
  assert.equal(await statusOf(forGuest.invite.id), 'revoked', '만든 사람이 빠질 때 이미 끝남');
  assert.equal((await accept(forOther.token, other.token)).error?.code, 'invalid_invite');
  assert.equal(await statusOf(forOther.invite.id), 'revoked');
  await add(maker);
  assert.equal((await accept(forOther.token, other.token)).error?.code, 'invalid_invite');
  assert.equal((await raw('GET', links(room), null, maker.token)).invites.find((x) => x.id === forOther.invite.id).status, 'revoked');
});

test('링크를 만든 사람의 계정이나 채널이 지워져도 남는 것 없이 끝난다', async (t) => {
  const { server, raw, call, owner, active, room: newRoom, accept } = await setup(t, { realClock: true });
  const [room, solo] = [await newRoom(), await newRoom()], maker = await active('maker@example.com'), other = await active('other@example.com');
  const count = () => server.db.prepare('SELECT COUNT(*) AS n FROM room_invite_links').get().n;
  for (const r of [room, solo]) assert.equal((await call('POST', `/api/rooms/${r.id}/members`, { userId: maker.user.id, role: '' }, owner.token)).status, 200);
  const { token } = await raw('POST', links(room), { email: other.user.email }, maker.token);
  for (const by of [owner, maker]) await raw('POST', links(solo), { email: other.user.email }, by.token);
  assert.equal(count(), 3);
  assert.equal((await call('DELETE', `/api/rooms/${solo.id}/members/${maker.user.id}`, null, owner.token)).status, 200);
  assert.equal((await call('DELETE', `/api/rooms/${solo.id}`, null, owner.token)).status, 200);
  assert.equal(count(), 1);
  assert.equal(server.eraseAccount(maker.user.id, Date.now()), true);
  assert.equal(count(), 0);
  assert.equal((await accept(token, other.token)).error?.code, 'invalid_invite');
  assert.deepEqual(server.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('차단한 사람은 내가 만든 링크로 들어오지 못하고 없는 링크와 똑같은 답을 받는다. 다른 사람의 링크와 이미 구성원인 것은 그대로이고, 풀면 다시 된다', async (t) => {
  const { raw, call, owner, active, room: newRoom, accept } = await setup(t);
  const room = await newRoom();
  const maker = await active('maker@example.com');
  const guest = await active('guest@example.com');
  assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: maker.user.id, role: '' }, owner.token)).status, 200);
  const issue = async (by, where = room) => (await raw('POST', links(where), { email: guest.user.email }, by.token)).token;
  const block = async (method) => assert.equal((await raw(method, `/api/me/blocks/${guest.user.id}`, null, maker.token)).status, 200);
  const opened = { status: 200, roomId: room.id, spaceId: room.spaceId };
  const mine = await issue(maker);
  const missing = await accept('x'.repeat(43), guest.token);
  await block('PUT');
  assert.deepEqual(await accept(mine, guest.token), missing);
  assert.equal((await raw('GET', links(room), null, maker.token)).invites[0].status, 'active', '차단했다는 흔적을 남기지 않음');
  await block('DELETE');
  const second = await newRoom();
  assert.equal((await call('POST', `/api/rooms/${second.id}/members`, { userId: maker.user.id, role: '' }, owner.token)).status, 200);
  const later = await issue(maker, second);
  assert.deepEqual(await accept(mine, guest.token), opened, '풀면 다시 됨');
  await block('PUT');
  assert.deepEqual(await accept(mine, guest.token), opened, '이미 구성원');
  assert.deepEqual(await accept(later, guest.token), missing);
  assert.equal((await accept(await issue(owner, second), guest.token)).status, 200, '다른 사람이 만든 링크');
});

test('다른 사람의 링크로 참여해 함께 끝난 내 링크는 사용 중지됨이 아니라 참여 완료로 보인다', async (t) => {
  const { server, raw, call, owner, active, room: newRoom, accept, moveTime } = await setup(t);
  const room = await newRoom();
  const maker = await active('maker@example.com');
  const guest = await active('guest@example.com');
  assert.equal((await call('POST', `/api/rooms/${room.id}/members`, { userId: maker.user.id, role: '' }, owner.token)).status, 200);
  const mine = await raw('POST', links(room), { email: guest.user.email }, maker.token);
  const stopped = await raw('POST', links(room), { email: guest.user.email }, maker.token);
  assert.equal((await raw('DELETE', `${links(room)}/${stopped.invite.id}`, null, maker.token)).status, 200);
  const other = await raw('POST', links(room), { email: guest.user.email }, owner.token);
  moveTime(1000);
  assert.equal((await accept(other.token, guest.token)).status, 200);
  const joined = '2026-11-27T00:00:01.000Z';
  const seen = async (who) => (await raw('GET', links(room), null, who.token)).invites.map((x) => [x.id, x.status, x.acceptedAt, x.revokedAt]);
  const made = [[stopped.invite.id, 'revoked', null, '2026-11-27T00:00:00.000Z'], [mine.invite.id, 'accepted', joined, null]];
  assert.deepEqual(await seen(maker), made, '내가 사용 중지한 것은 그대로');
  assert.deepEqual((await seen(owner)).map((x) => x[1]), ['accepted', 'revoked', 'revoked'], '관리자에게는 누구의 링크로 참여했는지 그대로');
  assert.equal((await raw('DELETE', `${links(room)}/${mine.invite.id}`, null, maker.token)).invite.status, 'accepted', '그사이 참여한 것을 사용 중지해도');

  server.db.prepare('UPDATE room_invite_links SET revoked_at = NULL WHERE id = ?').run(mine.invite.id); // 예전 서버가 남긴 모양
  moveTime(5000);
  server.purge(true);
  assert.deepEqual(await seen(maker), made);
});

test('초대를 쓸 수 없는 까닭: 끝난 링크와 다른 이메일의 링크를 가려 주고, 이미 쓴 링크인지는 다른 이메일에 알리지 않는다', async (t) => {
  const { raw, owner, active, room: newRoom, accept, moveTime } = await setup(t);
  const room = await newRoom();
  const guest = await active('guest@example.com');
  const other = await active('other@example.com');
  const issue = () => raw('POST', links(room), { email: guest.user.email }, owner.token);
  const reason = async (token, who) => {
    const { status, error } = await accept(token, who.token);
    assert.deepEqual([status, error?.code], [404, 'invalid_invite'], '옛 앱이 보는 답은 그대로');
    return error.detail?.reason;
  };
  const revoked = await issue();
  assert.equal((await raw('DELETE', `${links(room)}/${revoked.invite.id}`, null, owner.token)).status, 200);
  assert.equal(await reason(revoked.token, guest), 'ended');
  assert.equal(await reason(revoked.token, other), 'ended', '계정을 바꿔도 소용없음');
  assert.equal(await reason('x'.repeat(43), guest), 'ended', '없는 링크');
  const live = await issue();
  assert.equal(await reason(live.token, other), 'account');
  assert.equal((await accept(live.token, guest.token)).status, 200);
  assert.equal(await reason(live.token, other), 'account', '초대받은 사람이 들어왔는지 드러나지 않음');
  const late = await raw('POST', links(await newRoom()), { email: guest.user.email }, owner.token);
  moveTime(7 * DAY_MS);
  assert.equal(await reason(late.token, guest), 'ended');
  assert.equal(await reason(late.token, other), 'ended');
});

test('링크로 스스로 들어온 사람에게는 초대 알림을 보내지 않고 목록만 다시 읽게 한다. 남이 직접 넣은 것은 알린다', async (t) => {
  const { origin, raw, call, owner, active, room: newRoom, accept } = await setup(t);
  const guest = await active('guest@example.com');
  const heard = [];
  const ws = new WebSocket(`${origin.replace('http', 'ws')}/ws`);
  t.after(() => ws.close());
  await new Promise((resolve, reject) => {
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: guest.token, proto: PROTO_HEADER['X-Room-Proto'] }));
    ws.onmessage = ({ data }) => { const m = JSON.parse(data); heard.push(m); if (m.type === 'hello') resolve(); };
    ws.onerror = reject;
  });
  const byLink = await newRoom();
  const { token } = await raw('POST', links(byLink), { email: guest.user.email }, owner.token);
  heard.length = 0;
  assert.equal((await accept(token, guest.token)).status, 200);
  await until(() => heard.some((m) => m.type === 'rooms.changed'));
  const direct = await newRoom();
  assert.equal((await call('POST', `/api/rooms/${direct.id}/members`, { userId: guest.user.id, role: '' }, owner.token)).status, 200);
  await until(() => heard.some((m) => m.type === 'notify' && m.kind === 'invited'));
  assert.deepEqual(heard.filter((m) => m.kind === 'invited').map((m) => m.roomId), [direct.id]);
});

test('들어가기 전에 채널 이름을 주는 것은 지금 쓸 수 있는 링크를 받은 그 사람에게만', async (t) => {
  const { origin, raw, call, owner, active, accept, moveTime } = await setup(t);
  const title = '🚀 Launch <b>plan</b> & 2027 출시 준비를 함께하는 아주 긴 이름의 채널';
  const { room } = await call('POST', '/api/rooms', { title, kind: 'feature' }, owner.token);
  const [recipient, stranger] = [await active('recipient@example.com'), await active('stranger@example.com')];
  const open = (token, session) => raw('POST', '/api/invite-links/open', { token }, session);
  const issue = async () => (await call('POST', links(room), { email: recipient.user.email }, owner.token));
  const link = await issue();
  assert.deepEqual([(await open(link.token, recipient.token)).title, (await open(link.token, recipient.token)).roomId], [title, room.id], '글자 그대로');
  const nothing = (answer, why) => { assert.ok(![200].includes(answer.status), why); assert.ok(!JSON.stringify(answer).includes('Launch'), why); };
  nothing(await open(link.token), '로그인하지 않음');
  nothing(await open(link.token, stranger.token), '다른 이메일의 계정');
  nothing(await open('x'.repeat(43), recipient.token), '없는 링크');
  nothing(await open(link.invite.id, recipient.token), '링크 번호');
  nothing(await open(room.id, recipient.token), '채널 번호');
  // 앱 없이 여는 초대 페이지에는 이름이 없음(주소의 # 뒤는 서버로 오지 않아 서버도 모름)
  const page = await fetch(`${origin}/invite`);
  assert.ok(page.ok && !(await page.text()).includes('Launch'));

  const revoked = await issue();
  await raw('DELETE', `${links(room)}/${revoked.invite.id}`, null, owner.token);
  nothing(await open(revoked.token, recipient.token), '사용 중지한 링크');
  // 만든 사람이 채널에서 빠지면 그 링크로는 이름도 알 수 없음
  const maker = await active('maker@example.com');
  await call('POST', `/api/rooms/${room.id}/members`, { userId: maker.user.id }, owner.token);
  const theirs = await call('POST', links(room), { email: recipient.user.email }, maker.token);
  assert.equal((await open(theirs.token, recipient.token)).title, title);
  await call('POST', `/api/rooms/${room.id}/leave`, {}, maker.token);
  nothing(await open(theirs.token, recipient.token), '만든 사람이 빠진 링크');
  moveTime(7 * DAY_MS);
  nothing(await open(link.token, recipient.token), '기한이 지난 링크');
  moveTime(0);
  // 채널 이름을 바꾸면 지금 이름
  await raw('PATCH', `/api/rooms/${room.id}`, { title: '바뀐 이름' }, owner.token);
  assert.equal((await open(link.token, recipient.token)).title, '바뀐 이름');
  await accept(link.token, recipient.token);
  await call('POST', `/api/rooms/${room.id}/leave`, {}, recipient.token);
  const used = await open(link.token, recipient.token);
  assert.deepEqual([used.status, used.title], [404, undefined], '이미 쓴 링크');
});
