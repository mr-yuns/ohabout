// 글 고치기로 AI 다시 부르기: 앱이 aiMentions 를 보내면 새 글과 같은 확인을 거쳐 새 판(body_rev)에 호출을 다시 걸고,
// 보내지 않으면(옛 앱·폰 앱) 지금처럼 호출을 지웁니다. 이미 답한 AI 도 고친 판에 다시 답할 수 있고, 앞 판의 늦은 답은 거절됩니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import WebSocket from 'ws';
import { appClient, openSocket } from './support/client.js';

test('고친 글의 AI 호출: 다시 걸기·이미 답한 AI 재호출·권한 없는 AI 거부·옛 앱처럼 안 보내면 지움·새로 부른 사람 알림', async t => {
  const srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  async function raw(method, path, body, token) {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, ...(await response.json()) };
  }
  const call = appClient(raw);
  t.after(() => srv.close());
  await call('POST', '/api/signup', { email: 'edit-owner@example.com', name: '방장', password: 'edit-owner-pass-1' });
  await call('POST', '/api/signup', { email: 'edit-target@example.com', name: '대상', password: 'edit-target-pass-1' });
  const owner = (await call('POST', '/api/login', { email: 'edit-owner@example.com', password: 'edit-owner-pass-1' })).token;
  for (const user of (await call('GET', '/api/admin/users', null, owner)).users.filter(u => u.status === 'pending')) await call('POST', `/api/admin/users/${user.id}`, { status: 'active', orgAdmin: false }, owner);
  const target = (await call('POST', '/api/login', { email: 'edit-target@example.com', password: 'edit-target-pass-1' })).token;
  const targetId = (await call('GET', '/api/users?q=', null, owner)).users.find(u => u.email === 'edit-target@example.com').id;
  const room = (await call('POST', '/api/rooms', { title: '고친 글 멘션', visibility: 'private', ai: 'none', invite: [{ userId: targetId }] }, owner)).room;
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude', role: '개발' }, target);
  const ownerId = (await call('GET', `/api/rooms/${room.id}`, null, owner)).me.userId;
  const sockets = [];
  t.after(() => sockets.forEach(s => s.close()));
  async function advertise(token, id, provider, device) {
    const socket = await openSocket(WebSocket, base, token);
    sockets.push(socket);
    socket.send(JSON.stringify({ type: 'ai_status', roomId: room.id, status: 'online', mentionStatus: 'online', mentionProvider: provider, mentionDevice: device }));
    for (let n = 0; n < 100; n++) {
      const { members } = await call('GET', `/api/rooms/${room.id}`, null, owner);
      if (members.some(m => m.userId === id && m.aiMentionStatus === 'online')) return socket;
      await new Promise(r => setTimeout(r, 10));
    }
    assert.fail('연결된 기기가 멘션 가능 상태가 되지 않았습니다.');
  }
  const targetSocket = await advertise(target, targetId, 'claude', 'edit-device');
  const messages = `/api/rooms/${room.id}/messages`;
  const pendingFor = async token => (await call('GET', '/api/ai/mentions/pending', null, token)).items.map(item => item.messageId);
  const read = async (id, token = owner) => (await call('GET', `${messages}/${id}`, null, token)).message;
  const answer = (id, revision) => call('POST', messages, { kind: 'chat', asAi: true, body: `판 ${revision} 답`, clientId: `ai-mention-${id}-${targetId}`,
    aiMentionDevice: 'edit-device', aiMentionRevision: revision, meta: { aiMentionReplyTo: id } }, target);

  // 처음 부른 AI 가 답을 올립니다(판 0). 앱처럼 "@대상님의 AI"는 사람 멘션으로 보내지 않습니다(mentions: []).
  const sourceId = (await call('POST', messages, { kind: 'chat', body: '@대상님의 AI 맛집 알려 줘', mentions: [], meta: { aiMentions: [targetId] } }, owner)).messages[0].id;
  assert.equal((await call('POST', `${messages}/${sourceId}/ai-mention-claim`, { device: 'edit-device' }, target)).revision, 0);
  assert.equal((await answer(sourceId, 0)).status, 200);
  assert.equal((await read(sourceId)).meta.aiMentionStates[targetId], 'answered');
  assert.deepEqual(await pendingFor(target), []);

  // 고친 글이 같은 AI 를 다시 부르면 새 판에서 다시 기다리고(이미 답한 AI 도), 받는 앱이 푼 글에도 호출이 보입니다.
  const edited = await call('PATCH', `${messages}/${sourceId}`, { body: '@대상님의 AI 점심 맛집 알려 줘', expectedBodyRev: 0, mentions: [], aiMentions: [targetId] }, owner);
  assert.equal(edited.status, 200, edited.error?.message);
  assert.equal(edited.message.bodyRev, 1);
  assert.deepEqual(edited.message.meta.aiMentions, [targetId]);
  assert.equal(edited.message.meta.aiMentionStates[targetId], 'pending');
  assert.deepEqual((await read(sourceId, target)).meta.aiMentions, [targetId]);
  assert.deepEqual(await pendingFor(target), [sourceId]);
  // 앞 판(0)에 대한 늦은 답은 판 번호가 달라 거절되고, 새 판(1)을 맡아 올린 답은 새 글로 올라갑니다(앞 판 답의 재전송으로 보지 않음).
  assert.equal((await answer(sourceId, 0)).error.code, 'ai_mention_changed');
  assert.equal((await call('POST', `${messages}/${sourceId}/ai-mention-claim`, { device: 'edit-device' }, target)).revision, 1);
  const second = await answer(sourceId, 1);
  assert.equal(second.status, 200);
  assert.equal(second.repeated, undefined);
  assert.equal(second.messages[0].body, '판 1 답');
  assert.equal((await read(sourceId)).meta.aiMentionStates[targetId], 'answered');
  assert.deepEqual(await pendingFor(target), []);

  // 옛 앱·폰 앱처럼 aiMentions 를 보내지 않고 고치면 호출을 지웁니다. 사람을 새로 부르면 그 사람에게만 멘션 알림이 갑니다.
  const before = targetSocket.events.length;
  const plain = await call('PATCH', `${messages}/${sourceId}`, { body: '@대상 맛집은 내가 찾을게요', expectedBodyRev: 1, mentions: [targetId] }, owner);
  assert.equal(plain.status, 200, plain.error?.message);
  assert.equal(plain.message.meta.aiMentions, undefined);
  assert.equal(plain.message.meta.aiMentionStates, undefined);
  assert.deepEqual(plain.message.meta.mentions, [targetId]);
  await new Promise(r => setTimeout(r, 80));
  assert.equal(targetSocket.events.slice(before).filter(e => e.type === 'notify' && e.kind === 'mention' && e.messageId === sourceId).length, 1);
  assert.deepEqual(await pendingFor(target), []);

  // AI 를 연결하지 않은 구성원의 AI 는 부를 수 없고, 거절되면 글도 바뀌지 않습니다.
  const noAi = await call('PATCH', `${messages}/${sourceId}`, { body: '@방장님의 AI 도와줘', expectedBodyRev: 2, aiMentions: [ownerId] }, owner);
  assert.equal(noAi.error.code, 'ai_mention_unavailable');
  assert.equal((await read(sourceId)).bodyRev, 2);
  // 이 글 뒤에 AI 를 연결한 사람의 AI 는 이 글을 읽을 수 없어 부를 수 없습니다(새 글은 부를 수 있음).
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'codex', role: '운영' }, owner);
  await advertise(owner, ownerId, 'codex', 'owner-device');
  const late = await call('PATCH', `${messages}/${sourceId}`, { body: '@방장님의 AI 도와줘', expectedBodyRev: 2, aiMentions: [ownerId] }, owner);
  assert.equal(late.error.code, 'ai_mention_unavailable');
  assert.equal((await read(sourceId)).bodyRev, 2);
  const fresh = (await call('POST', messages, { kind: 'chat', body: '@방장님의 AI 새 글', meta: { aiMentions: [ownerId] } }, owner)).messages[0];
  assert.deepEqual(fresh.meta.aiMentions, [ownerId]);
  // 빈 목록을 보내면 호출을 지우고, 보낸 대상은 새 판에서 다시 기다립니다(둘 다 같은 글에서).
  const both = await call('PATCH', `${messages}/${fresh.id}`, { body: '@대상님의 AI 새 글 고침', expectedBodyRev: 0, aiMentions: [targetId] }, owner);
  assert.deepEqual(both.message.meta.aiMentions, [targetId]);
  const cleared = await call('PATCH', `${messages}/${fresh.id}`, { body: '부르지 않아요', expectedBodyRev: 1, aiMentions: [] }, owner);
  assert.equal(cleared.message.meta.aiMentions, undefined);

  // 서버도 직접 확인합니다(앱의 내용 계층을 거치지 않은 요청): 질문 글은 AI 를 부를 수 없습니다.
  const question = (await call('POST', messages, { kind: 'question', body: '질문이에요', targetUserId: targetId }, owner)).messages[0];
  assert.equal((await raw('PATCH', `${messages}/${question.id}`, { body: '질문 고침', aiMentions: [targetId] }, owner)).error.code, 'bad_ai_mentions');
  // AI 가 쓴 글은 이제 본문 자체를 고칠 수 없어(메시지 수정 규칙 A) AI 호출을 보기 전에 ai_not_editable 로 거절됩니다(예전에는 ai_mention_chain).
  assert.equal((await raw('PATCH', `${messages}/${second.messages[0].id}`, { body: 'AI 글 고침', aiMentions: [ownerId] }, target)).error.code, 'ai_not_editable');
  assert.equal((await raw('PATCH', `${messages}/${sourceId}`, { body: '모양이 틀림', aiMentions: ['x'] }, owner)).error.code, 'bad_ai_mentions');
});
