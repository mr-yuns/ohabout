import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

async function fixture(t) {
  const server = createRoomServer({ rateLimit: false });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  const raw = async (method, route, payload, token) => {
    const response = await fetch(origin + route, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw);
  const password = 'ohabout-block-local-2026';
  async function join(name, admin, domain = 'example.com') {
    const email = name + '@' + domain;
    const signed = await app('POST', '/api/signup', { email, name, password });
    assert.equal(signed.status, 200);
    if (admin) assert.equal((await app('POST', '/api/admin/users/' + signed.user.id, { status: 'active', orgAdmin: false }, admin.token)).status, 200);
    const login = await app('POST', '/api/login', { email, password });
    assert.equal(login.status, 200);
    return login;
  }
  const owner = await join('block-owner');
  const peer = await join('block-peer', owner);
  const outsider = await join('block-outsider', owner, 'other.example.com');
  const room = await app('POST', '/api/rooms', { title: '공동 대화', invite: [{ userId: peer.user.id }] }, owner.token);
  assert.equal(room.status, 200);
  const dm = await app('POST', '/api/dm', { userId: peer.user.id }, owner.token);
  assert.equal(dm.status, 200);
  await app.syncAll();
  return { server, app, raw, owner, peer, outsider, dm: dm.room, channel: room.room };
}

test('차단은 본인 목록에만 표시되고 양쪽의 직접 메시지를 막는다', async (t) => {
  const { server, app, raw, owner, peer, outsider, dm } = await fixture(t);
  const path = '/api/me/blocks';
  const pair = path + '/' + peer.user.id;
  assert.equal((await raw('GET', path)).status, 401);
  assert.equal((await raw('PUT', path + '/' + owner.user.id, undefined, owner.token)).error?.code, 'block_self');
  assert.equal((await raw('PUT', path + '/' + 999999, undefined, owner.token)).status, 404, '없는 사용자는 차단할 수 없음');
  // 승인 대기·중지된 계정은 전체 워크스페이스 구성원 줄이 남아 있어도 보이지 않으므로 차단할 수 없음
  for (const status of ['pending', 'disabled']) {
    server.db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, outsider.user.id);
    assert.equal((await raw('PUT', path + '/' + outsider.user.id, undefined, owner.token)).status, 404, status);
  }
  server.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(outsider.user.id);
  // 전체 워크스페이스에서는 다른 회사 사람도 보이므로 차단할 수 있음
  assert.equal((await raw('PUT', path + '/' + outsider.user.id, undefined, owner.token)).status, 200);
  assert.equal((await raw('DELETE', path + '/' + outsider.user.id, undefined, owner.token)).status, 200);
  const saved = await raw('PUT', pair, undefined, owner.token);
  assert.equal(saved.status, 200);
  assert.deepEqual(await raw('PUT', pair, undefined, owner.token), saved);
  assert.deepEqual((await raw('GET', path, undefined, owner.token)).items.map(x => x.userId), [peer.user.id]);
  assert.deepEqual((await raw('GET', path, undefined, peer.token)).items, []);
  for (const [from, to] of [[owner, peer], [peer, owner]]) {
    assert.equal((await app('POST', '/api/dm', { userId: to.user.id }, from.token)).error?.code, 'dm_unavailable');
    assert.equal((await app('GET', '/api/rooms/' + dm.id, undefined, from.token)).room.dmUnavailable, true);
    assert.equal((await app('POST', '/api/rooms/' + dm.id + '/messages', { body: '차단 뒤 새 글' }, from.token)).error?.code, 'dm_unavailable');
    assert.equal((await raw('POST', '/api/rooms/' + dm.id + '/files', undefined, from.token)).error?.code, 'dm_unavailable');
  }
  assert.equal((await raw('DELETE', pair, undefined, owner.token)).status, 200);
  assert.equal((await app('GET', '/api/rooms/' + dm.id, undefined, peer.token)).room.dmUnavailable, false);
  assert.equal((await raw('DELETE', pair, undefined, owner.token)).status, 200);
  assert.equal((await app('POST', '/api/rooms/' + dm.id + '/messages', { body: '차단 해제 뒤 새 글' }, peer.token)).status, 200);
});

test('차단한 사람 또는 차단 대상이 탈퇴하면 연결을 정리한다', async (t) => {
  const { server, raw, owner, peer } = await fixture(t);
  const path = '/api/me/blocks';
  assert.equal((await raw('PUT', path + '/' + peer.user.id, undefined, owner.token)).status, 200);
  assert.equal(server.eraseAccount(peer.user.id), true);
  assert.deepEqual((await raw('GET', path, undefined, owner.token)).items, []);
});

test('공동 채널에서는 숨긴 글의 본문·공지·미리보기·읽지 않은 수를 거르고 다른 사용자의 답글은 유지한다', async (t) => {
  const { app, raw, owner, peer, channel, dm } = await fixture(t);
  const route = '/api/rooms/' + channel.id;
  const post = (token, body, rest = {}) => app('POST', route + '/messages', { body, ...rest }, token);
  const old = (await post(owner.token, '내가 작성한 이전 메시지')).messages[0];
  const hidden = (await post(peer.token, '@block-owner 숨길 채널 메시지', { mentions: [owner.user.id] })).messages[0];
  const visibleReply = (await post(owner.token, '다른 사람이 남긴 답글', { threadId: hidden.id })).messages[0];
  await post(peer.token, '@block-owner 숨길 스레드 답글', { threadId: hidden.id, mentions: [owner.user.id] });
  const knownDm = (await app('POST', '/api/rooms/' + dm.id + '/messages', { body: '기존 1:1 기록' }, peer.token)).messages[0];
  assert.equal((await app('POST', route + '/messages/' + hidden.id + '/pin', { on: true }, peer.token)).status, 200);

  const rooms = async () => (await app('GET', '/api/rooms', undefined, owner.token)).rooms.find((item) => item.id === channel.id);
  assert.equal((await rooms()).unread, 2);
  const pair = '/api/me/blocks/' + peer.user.id;
  assert.equal((await raw('PUT', pair, undefined, owner.token)).status, 200);
  const current = await app('GET', route, undefined, owner.token);
  assert.equal(current.status, 200);
  assert.equal(current.firstUnreadId, null);
  assert.equal(current.unreadCount, 0);
  assert.deepEqual(current.pins, []);
  const marker = current.messages.find((m) => m.id === hidden.id);
  assert.equal(marker.blockedByViewer, true);
  assert.equal(marker.body, '');
  assert.deepEqual(marker.meta, {});
  assert.equal(marker.thread.count, 1);
  assert.equal(marker.thread.unread, 0);
  const thread = await app('GET', route + '/threads/' + hidden.id, undefined, owner.token);
  assert.equal(thread.root.blockedByViewer, true);
  assert.equal(thread.replies.find((r) => r.id === visibleReply.id).body, visibleReply.body);
  assert.ok(thread.replies.some((r) => r.blockedByViewer && r.body === ''));
  const direct = await app('GET', route + '/messages/' + hidden.id, undefined, owner.token);
  assert.equal(direct.message.blockedByViewer, true);
  assert.equal(direct.message.body, '');
  assert.equal((await rooms()).unread, 0);
  assert.equal((await rooms()).mentions, 0);
  assert.equal((await rooms()).last.id, old.id);
  assert.equal((await app('GET', '/api/me/badge', undefined, owner.token)).n, 0);
  const dmHistory = await app('GET', '/api/rooms/' + dm.id, undefined, owner.token);
  assert.equal(dmHistory.messages.find((r) => r.id === knownDm.id).body, knownDm.body);
  assert.equal((await raw('DELETE', pair, undefined, owner.token)).status, 200);
  assert.equal((await app('GET', route + '/messages/' + hidden.id, undefined, owner.token)).message.body, hidden.body);
  assert.equal((await rooms()).unread, 2);
});

test('차단한 작성자가 올린 질문은 내 차례와 자동 조사 대기에서 빠진다', async (t) => {
  const { app, raw, owner, peer, channel } = await fixture(t);
  const route = '/api/rooms/' + channel.id;
  const posted = await app('POST', route + '/messages', { kind: 'question', targetUserId: owner.user.id, body: '받아둔 질문' }, peer.token);
  assert.equal(posted.status, 200);
  assert.equal((await app('GET', route + '/open-questions', undefined, owner.token)).questions.length, 1);
  assert.equal((await app('GET', '/api/my-turn', undefined, owner.token)).questions.length, 1);
  assert.equal((await raw('PUT', '/api/me/blocks/' + peer.user.id, undefined, owner.token)).status, 200);
  assert.deepEqual((await app('GET', route + '/open-questions', undefined, owner.token)).questions, []);
  assert.deepEqual((await app('GET', '/api/my-turn', undefined, owner.token)).questions, []);
});
