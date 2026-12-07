import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO_HEADER, TEST_KDF_N } from '../../../server/test/support/client.js';
import { DEFAULT_SERVER } from '../../src/bridge/csp.js';
import { MobileRoom } from '../../src/bridge/session.js';
import { submitOwnMessageChange } from '../../src/ui/messageEdit.js';
import { findRoomMessageBatch } from '../../src/ui/roomSearch.js';
import { memoryBackends, memoryPrefs, memorySecure } from '../support/fakes.mjs';

const requireServer = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = requireServer('ws');
const PASSWORD = 'mobile-message-edit-local-test';

async function until(check) {
  for (let count = 0; count < 120; count++) {
    if (check()) return;
    await wait(15);
  }
  assert.fail('로컬 서버 소켓 사건을 받지 못했어요.');
}

test('모바일의 본문·답글 수정과 서명 삭제가 다른 구성원의 스레드와 채널에 반영된다', async (t) => {
  const srv = createRoomServer({ rateLimit: false });
  const phones = [];
  t.after(async () => {
    try { await Promise.all(phones.map((phone) => phone.logout())); }
    finally { await srv.close(); }
  });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const socketOrigin = origin.replace(/^http/, 'ws');

  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const ownerEmail = 'edit-owner@example.com';
  const peerEmail = 'edit-peer@example.com';
  const signup = (email, name) => call('POST', '/api/signup', { email, name, password: PASSWORD });
  assert.equal((await signup(ownerEmail, '작성자')).status, 200);
  const admin = await call('POST', '/api/login', { email: ownerEmail, password: PASSWORD });
  assert.equal(admin.status, 200);
  const registered = await signup(peerEmail, '동료');
  assert.equal(registered.status, 200);
  assert.equal((await call('POST', `/api/admin/users/${registered.user.id}`, { status: 'active', orgAdmin: false }, admin.token)).status, 200);

  class LocalSocket extends WebSocket {
    constructor(url) {
      const { protocol, host, pathname, search } = new URL(url);
      assert.equal(protocol, 'wss:');
      assert.equal(host, new URL(DEFAULT_SERVER).host);
      super(socketOrigin + pathname + search);
    }
  }
  let loseDeletionResponse = false;
  let beforeNextMessageWrite = null;
  const transmittedDeletions = [];
  const phoneFor = async (email) => {
    const backends = memoryBackends();
    const phone = new MobileRoom({
      secure: memorySecure(), prefs: memoryPrefs(), openBackend: backends.open, dropBackend: backends.drop,
      kdf: { minN: TEST_KDF_N }, WebSocket: LocalSocket, deviceName: () => '로컬 시험 iPhone',
      fetch: async (url, init) => {
        const { origin: target, pathname, search } = new URL(url);
        assert.equal(target, DEFAULT_SERVER);
        if (init.method === 'PATCH' && pathname.includes('/messages/') && beforeNextMessageWrite) {
          const beforeWrite = beforeNextMessageWrite;
          beforeNextMessageWrite = null;
          await beforeWrite();
        }
        const response = await fetch(origin + pathname + search, init);
        if (email === ownerEmail && init.method === 'PATCH' && pathname.includes('/messages/')) {
          const body = JSON.parse(init.body);
          if (body.remove) {
            transmittedDeletions.push({ status: response.status, signed: typeof body.deleteSig === 'string' && body.deleteSig.length > 0 });
            if (loseDeletionResponse) {
              loseDeletionResponse = false;
              throw new TypeError('로컬 시험에서 응답을 잃었어요.');
            }
          }
        }
        return response;
      },
    });
    phones.push(phone);
    await phone.login(email, PASSWORD);
    await until(() => phone.connected);
    return phone;
  };

  const owner = await phoneFor(ownerEmail);
  const peer = await phoneFor(peerEmail);
  const { room } = await owner.api('POST', '/api/rooms', {
    title: '로컬 메시지 수정', kind: 'discussion', invite: [{ userId: peer.user.id }],
  });
  const roomPath = `/api/rooms/${room.id}`;
  const posted = await owner.api('POST', roomPath + '/messages', { kind: 'chat', body: '원문' });
  const root = posted.messages.find((message) => message.kind === 'chat');
  const file = await owner.uploadFile(room.id, new TextEncoder().encode('실제 첨부'), { name: '자료.txt', mime: 'text/plain' });
  const reply = (await owner.api('POST', roomPath + '/messages', { kind: 'chat', body: '답글', threadId: root.id, files: [file.id] })).messages[0];
  const threadPath = roomPath + '/threads/' + root.id;
  const initial = await peer.api('GET', threadPath);
  assert.equal(initial.root.body, '원문');
  assert.equal(initial.replies[0].body, '답글');
  assert.equal(initial.replies[0].meta.files[0].name, '자료.txt');

  const updates = [];
  peer.on('event', (event) => {
    if (event.type === 'event' && event.roomId === room.id && event.event === 'message.updated') updates.push(event.data);
  });
  const change = (message, mode, text) => submitOwnMessageChange(owner, {
    roomId: room.id, userId: owner.user.id, canWrite: true, message, mode, text,
  });

  const revised = await change(root, 'edit', '수정한 원문');
  const revisedReply = await change(reply, 'edit', '수정한 답글');
  assert.equal(revised.bodyRev, root.bodyRev + 1);
  assert.equal(revisedReply.meta.files[0].id, file.id);
  await until(() => updates.some((message) => message.id === root.id && message.body === '수정한 원문')
    && updates.some((message) => message.id === reply.id && message.body === '수정한 답글'));
  const revisedThread = await peer.api('GET', threadPath);
  assert.equal(revisedThread.root.body, '수정한 원문');
  assert.equal(revisedThread.replies[0].body, '수정한 답글');
  assert.equal(new TextDecoder().decode((await peer.downloadFile(room.id, file.id)).bytes), '실제 첨부');

  await assert.rejects(peer.api('PATCH', roomPath + '/messages/' + root.id, { body: '남의 글을 바꿈' }), { code: 'not_author' });
  await assert.rejects(peer.api('DELETE', roomPath + '/messages/' + root.id), { code: 'not_author' });
  loseDeletionResponse = true;
  await assert.rejects(change(revisedReply, 'delete'), { code: 'offline' });
  await until(() => updates.some((message) => message.id === reply.id && message.deleted));
  await until(() => updates.some((message) => message.id === root.id && !message.thread?.count));
  assert.equal((await change(revisedReply, 'delete')).deleted, true);
  assert.deepEqual(transmittedDeletions, [{ status: 200, signed: true }]);

  const removedThread = await peer.api('GET', threadPath);
  assert.equal(removedThread.replies[0].deleted, true);
  assert.equal(removedThread.replies[0].body, '');
  assert.ok(!removedThread.replies[0].meta.files?.length);
  const channel = await peer.api('GET', roomPath);
  assert.equal(channel.messages.find((message) => message.id === root.id).body, '수정한 원문');
  assert.equal(channel.messages.find((message) => message.id === root.id).thread?.count || 0, 0);

  await t.test('암호화된 방과 스레드에서 오래된 본문을 찾고 선택한 위치로 읽는다', async () => {
    const makeMessage = (body, threadId = undefined) => owner.api('POST', roomPath + '/messages', { kind: 'chat', body, threadId });
    const oldReply = (await makeMessage('스레드 고유 검색어', root.id)).messages[0];
    for (let i = 0; i < 61; i++) await makeMessage('채널 최신 메시지 ' + i);
    for (let i = 0; i < 202; i++) await makeMessage('스레드 최신 답글 ' + i, root.id);

    const encrypted = await raw('GET', threadPath + '?around=' + oldReply.id + '&limit=1', undefined, admin.token);
    assert.equal(encrypted.status, 200);
    assert.ok(!JSON.stringify(encrypted).includes('스레드 고유 검색어'));
    const found = await findRoomMessageBatch(peer, { roomId: room.id, query: '수정한 원문' });
    assert.deepEqual(found.hits.map((hit) => hit.id), [root.id]);
    const threadOptions = { roomId: room.id, threadId: root.id, query: '스레드 고유 검색어' };
    const initialPage = await findRoomMessageBatch(peer, threadOptions);
    assert.deepEqual(initialPage.hits, []);
    assert.ok(initialPage.before);
    const olderPage = await findRoomMessageBatch(peer, { ...threadOptions, before: initialPage.before });
    assert.deepEqual(olderPage.hits.map((hit) => hit.id), [oldReply.id]);
    const around = await peer.api('GET', threadPath + '?around=' + oldReply.id + '&limit=40');
    assert.equal(around.replies.find((message) => message.id === oldReply.id).body, '스레드 고유 검색어');
    assert.equal(around.hasNewer, true);
  });

  await t.test('두 기기에서 같은 글을 바꾸면 최신 판을 덮거나 지우지 않는다', async () => {
    const otherDevice = await phoneFor(ownerEmail);
    const path = roomPath + '/messages/' + root.id;
    assert.equal((await otherDevice.api('GET', path)).message.body, revised.body);
    beforeNextMessageWrite = () => otherDevice.api('PATCH', path, { body: '다른 기기의 최신 수정' });
    await assert.rejects(change(revised, 'edit', '이전 판을 기준으로 한 수정'), { code: 'message_changed' });
    const afterEdit = (await peer.api('GET', path)).message;
    assert.equal(afterEdit.body, '다른 기기의 최신 수정');
    assert.equal(afterEdit.bodyRev, revised.bodyRev + 1);

    beforeNextMessageWrite = () => otherDevice.api('PATCH', path, { body: '삭제 전에 저장한 수정' });
    await assert.rejects(change(afterEdit, 'delete'), { code: 'message_changed' });
    const afterDelete = (await peer.api('GET', path)).message;
    assert.equal(afterDelete.deleted, false);
    assert.equal(afterDelete.body, '삭제 전에 저장한 수정');
  });
});
