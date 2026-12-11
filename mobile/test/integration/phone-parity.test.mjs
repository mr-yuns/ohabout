// 폰 기능 맞추기: 폰(방 관리자)이 초대 링크를 만들어 다른 사람이 받고, 북마크는 글 번호만 저장하고, 사다리는 잠겨 올라가고, 상태 메시지가 저장돼요. 실제 서버·실제 폰 다리, 화면만 없음.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { DEFAULT_SERVER } from '../../src/bridge/csp.js';
import { createI18n } from '../../../app/core/i18n/index.mjs';
import { postWorkspaceDecision } from '../../src/ui/workspaceDecision.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { inviteTokenFromUrl, makeInviteLink } from '../../../app/core/inviteLinks.mjs';
import { makeRungs } from '../../../app/core/ladder.mjs';
import { fakeSockets, memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';

const PASSWORD = 'phone-parity-test-password';

async function provisionChannel(t) {
  const srv = createRoomServer({ rateLimit: false });
  let phone;
  t.after(async () => { try { await phone?.logout(); } finally { await srv.close(); } });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const signup = async (email, name) => { const res = await call('POST', '/api/signup', { email, name, password: PASSWORD }); assert.equal(res.status, 200); return res.user; };

  await signup('bootstrap@gmail.com', '앱 관리자');
  const appAdmin = await call('POST', '/api/login', { email: 'bootstrap@gmail.com', password: PASSWORD });
  const issuerUser = await signup('issuer@example.com', '방 관리자');
  assert.equal((await call('POST', `/api/admin/users/${issuerUser.id}`, { status: 'active', orgAdmin: false }, appAdmin.token)).status, 200);
  const issuer = await call('POST', '/api/login', { email: 'issuer@example.com', password: PASSWORD });
  const recipientUser = await signup('recipient@example.com', '초대 대상');
  assert.equal((await raw('PATCH', `/api/org/users/${recipientUser.id}`, { status: 'active', spaceKeys: [] }, issuer.token)).status, 200);
  const { space } = await call('POST', '/api/spaces', { name: '시험 워크스페이스' }, issuer.token);
  const created = await call('POST', '/api/rooms', { kind: 'feature', title: '화면 문구 바꾸기', spaceId: space.id }, issuer.token);
  assert.equal(created.status, 200);
  const roomId = created.room.id;

  const makePhone = () => {
    const backends = memoryBackends();
    return new MobileRoom({
      kdf: { minN: TEST_KDF_N }, secure: memorySecure(), prefs: memoryPrefs(), openBackend: backends.open, dropBackend: backends.drop,
      deviceName: () => '시험 iPhone', WebSocket: fakeSockets().FakeSocket,
      fetch: (url, init) => { const { origin: expected, pathname, search } = new URL(url); assert.equal(expected, DEFAULT_SERVER); return fetch(origin + pathname + search, init); },
    });
  };
  phone = makePhone();
  const prefs = phone.prefs;
  await phone.login('issuer@example.com', PASSWORD);

  return { phone, call, raw, issuer, recipientUser, issuerUser, roomId, spaceId: space.id, prefs, makePhone };
}

test('폰에서 초대 링크 만들기·북마크·사다리·상태 메시지가 실제 서버와 맞물려요', async (t) => {
  const { phone, call, raw, issuer, recipientUser, roomId, prefs } = await provisionChannel(t);

  // 상태 메시지: 서버 프로필 값(Mac 설정과 같은 칸)
  const me = await phone.api('PATCH', '/api/me', { name: '방 관리자', title: '', statusText: '  회의 중 · 15시 이후 답해요  ' });
  assert.equal(me.user.statusText, '회의 중 · 15시 이후 답해요');

  // 초대 링크: 폰이 만들고, 받는 사람이 받아요. 링크는 만들 때만 오고 목록에는 주소가 없어요.
  const issued = await phone.api('POST', `/api/rooms/${roomId}/invite-links`, { email: 'recipient@example.com', role: 'QA' });
  const link = makeInviteLink(issued.token);
  assert.equal(inviteTokenFromUrl(link), issued.token);
  const listed = await phone.api('GET', `/api/rooms/${roomId}/invite-links`);
  assert.equal(listed.invites.length, 1);
  assert.ok(!JSON.stringify(listed).includes(issued.token), '목록에는 링크가 없어요');
  const recipient = await call('POST', '/api/login', { email: 'recipient@example.com', password: PASSWORD });
  assert.equal((await call('POST', '/api/invite-links/accept', { token: inviteTokenFromUrl(link) }, recipient.token)).status, 200);
  const joined = await call('GET', `/api/rooms/${roomId}`, undefined, recipient.token);
  assert.equal(joined.me.role, 'QA');
  const again = await phone.api('POST', `/api/rooms/${roomId}/invite-links`, { email: 'other@example.com', role: '' });
  const revoked = await phone.api('DELETE', `/api/rooms/${roomId}/invite-links/${again.invite.id}`);
  assert.equal(revoked.invite.status, 'revoked');

  // 북마크: 글 번호만 폰에 두고 본문은 목록을 열 때 서버에서 받아 풀어요.
  const posted = await phone.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '북마크할 비밀 글', clientId: 'c-bookmark-1' });
  const messageId = posted.messages[0].id;
  await phone.bookmarks.set(roomId, messageId, true);
  assert.equal(phone.bookmarks.has(roomId, messageId), true);
  const saved = [...prefs.map.values()].join('');
  assert.ok(!saved.includes('북마크할 비밀 글'), '폰 저장소에는 본문이 없어요');
  const items = await phone.bookmarks.list();
  assert.equal(items.length, 1);
  assert.equal(items[0].body, '북마크할 비밀 글');
  assert.equal(items[0].roomTitle, '화면 문구 바꾸기');
  await phone.bookmarks.set(roomId, messageId, false);
  assert.deepEqual(await phone.bookmarks.list(), []);

  // 사다리: 폰이 올리면 서버에는 잠긴 채로 가고, 읽는 쪽 화면에는 사다리로 보여요.
  const ladder = { title: '커피 살 사람', players: ['방 관리자', '비밀이름'], results: ['당첨', '꽝'], ...makeRungs(2, () => 0.2) };
  const sent = await phone.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '', ladder, clientId: 'c-ladder-1' });
  assert.equal(sent.messages[0].meta.ladder.players[1], '비밀이름');
  const rawRoom = await raw('GET', `/api/rooms/${roomId}`, undefined, issuer.token);
  assert.ok(!JSON.stringify(rawRoom).includes('비밀이름'), '서버는 사다리 내용을 몰라요');
  const read = await phone.api('GET', `/api/rooms/${roomId}`);
  assert.deepEqual(read.messages.find((m) => m.id === sent.messages[0].id).meta.ladder.results.slice().sort(), ['꽝', '당첨']);
});

test('two roles can publish a decision request, review and reply at its revision, and read the resulting decision', async (t) => {
  const { phone, call, raw, issuer, issuerUser, recipientUser, roomId, spaceId, makePhone } = await provisionChannel(t);
  const recipientRoom = makePhone();
  t.after(() => recipientRoom.logout());
  const recipientLogin = await call('POST', '/api/login', {email: 'recipient@example.com', password: PASSWORD});
  assert.equal(recipientLogin.status, 200);
  assert.equal((await call('POST', `/api/spaces/${spaceId}/members`, { userId: recipientUser.id }, issuer.token)).status, 200);
  assert.equal((await call('POST', `/api/rooms/${roomId}/members`, { userId: recipientUser.id, role: 'QA' }, issuer.token)).status, 200);
  await recipientRoom.login('recipient@example.com', PASSWORD);
  await recipientRoom.vault.sync();
  await phone.vault.sync();
  await recipientRoom.vault.sync();
  const loc = createI18n('en').t;
  const request = { room: phone, meId: issuerUser.id, epoch: phone.epoch, roomId, recipient: recipientUser.id,
    text: 'Can we defer the optional policy?', clientId: crypto.randomUUID(), t: loc };
  const q = await postWorkspaceDecision(request);
  assert.equal(q.kind, 'question'); assert.equal(q.meta.needsDecision, true);
  const same = await postWorkspaceDecision(request);
  assert.equal(same.id, q.id, 'retrying the original post cannot create another question');
  await phone.vault.sync(); await recipientRoom.vault.sync();
  assert.equal((await recipientRoom.api('GET', `/api/rooms/${roomId}/messages/${q.id}`)).message.body, request.text);
  const reply = await postWorkspaceDecision({ room: recipientRoom, meId: recipientUser.id, epoch: recipientRoom.epoch, roomId,
    review: { questionId: q.id, questionRev: q.bodyRev }, text: 'Yes, defer it for this release.', clientId: crypto.randomUUID(), t: loc });
  assert.equal(reply.threadId, q.id);
  const snap = await phone.api('GET', `/api/rooms/${roomId}`);
  const decisionRequest = snap.messages.find((m) => m.kind === 'decision_request' && m.meta?.questionId === q.id);
  assert.ok(decisionRequest, 'the reviewed reply creates a linked decision request');
  const owner = decisionRequest.targetUserId === issuerUser.id ? phone : recipientRoom;
  await owner.api('POST', `/api/rooms/${roomId}/decisions`, { requestId: decisionRequest.id, outcome: 'approve', note: 'Agreed.' });
  const { decisions } = await phone.api('GET', `/api/rooms/${roomId}/decisions/export?requestId=${decisionRequest.id}`);
  const result = decisions.find((d) => d.requestId === decisionRequest.id);
  assert.equal(result.outcome, 'approve'); assert.equal(result.question.id, q.id); assert.equal(result.answer.id, reply.id);
  const finalRequest = await postWorkspaceDecision({
    ...request, text: 'Should the handbook include the seven-day exception?', clientId: crypto.randomUUID(),
  });
  const approved = {
    room: recipientRoom, meId: recipientUser.id, epoch: recipientRoom.epoch, roomId,
    review: { questionId: finalRequest.id, questionRev: finalRequest.bodyRev },
    text: 'Add the seven-day exception to the handbook.', clientId: crypto.randomUUID(), confirmDecision: true, t: loc,
  };
  const finalAnswer = await postWorkspaceDecision(approved);
  const replay = await postWorkspaceDecision(approved);
  assert.equal(replay.id, finalAnswer.id);
  assert.equal(finalAnswer.threadId, finalRequest.id);
  const agreed = (await phone.api('GET', `/api/rooms/${roomId}/decisions/export`)).decisions
    .filter(d => d.question?.id === finalRequest.id);
  assert.equal(agreed.length, 1, 'one confirmation creates one decision, including a retry');
  assert.equal(agreed[0].outcome, 'approve');
  assert.equal(agreed[0].answer.body, approved.text);
  const stored = JSON.stringify(await raw('GET', `/api/rooms/${roomId}`, undefined, issuer.token));
  assert.ok(!stored.includes(request.text) && !stored.includes(approved.text), 'private channel content stays encrypted');
});
