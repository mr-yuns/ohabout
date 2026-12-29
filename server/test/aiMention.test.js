import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import WebSocket from 'ws';
import { appClient, openSocket } from './support/client.js';

test('연결된 구성원의 AI 멘션은 본인 AI를 포함해 claim하고 답변 중복을 막는다', async t => {
  const srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const call = appClient(async (method, path, body, token) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, ...(await response.json()) };
  });
  t.after(() => srv.close());
  await call('POST', '/api/signup', { email: 'mention-owner@example.com', name: '방장', password: 'mention-owner-pass-1' });
  await call('POST', '/api/signup', { email: 'mention-target@example.com', name: '대상', password: 'mention-target-pass-1' });
  const owner = (await call('POST', '/api/login', { email: 'mention-owner@example.com', password: 'mention-owner-pass-1' })).token;
  for (const user of (await call('GET', '/api/admin/users', null, owner)).users.filter(u => u.status === 'pending')) await call('POST', `/api/admin/users/${user.id}`, { status: 'active', orgAdmin: false }, owner);
  const target = (await call('POST', '/api/login', { email: 'mention-target@example.com', password: 'mention-target-pass-1' })).token;
  const targetId = (await call('GET', '/api/users?q=', null, owner)).users.find(u => u.email === 'mention-target@example.com').id;
  const room = (await call('POST', '/api/rooms', { title: '멘션', visibility: 'private', ai: 'none', invite: [{ userId: targetId }] }, owner)).room;
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude', role: '개발' }, target);
  const sockets = [];
  async function advertise(token, id, provider, device) {
    const socket = await openSocket(WebSocket, base, token);
    sockets.push(socket);
    socket.send(JSON.stringify({ type:'ai_status', roomId:room.id, status:'online', mentionStatus:'online', mentionProvider:provider, mentionDevice:device }));
    for (let n=0;n<100;n++) {
      const {members}=await call('GET',`/api/rooms/${room.id}`,null,owner);
      if (members.some(m=>m.userId===id && m.aiMentionStatus==='online')) return socket;
      await new Promise(r=>setTimeout(r,10));
    }
    assert.fail('연결된 기기가 멘션 가능 상태가 되지 않았습니다.');
  }
  t.after(()=>sockets.forEach(s=>s.close()));
  const offline = await call('POST',`/api/rooms/${room.id}/messages`,{body:'오프라인 대상',meta:{aiMentions:[targetId]}},owner);
  assert.equal(offline.error.code,'ai_mention_not_ready');
  assert.equal(offline.error.message,'봇 주인의 Mac이 꺼져 있어 지금은 부를 수 없어요.');
  await advertise(target,targetId,'claude','mention-test-device');
  const sent = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '연결된 AI에게 물어봐요.', meta: { aiMentions: [targetId] } }, owner);
  assert.equal(sent.status, 200);
  const sourceId = sent.messages[0].id;
  const pending = await call('GET', '/api/ai/mentions/pending', null, target);
  assert.equal(pending.status, 200);
  assert.deepEqual(pending.items.map(item => item.messageId), [sourceId]);
  assert.equal((await call('POST', `/api/rooms/${room.id}/messages/${sourceId}/ai-mention-claim`, { device: 'mention-test-device' }, target)).ok, true);
  assert.equal((await call('POST', `/api/rooms/${room.id}/messages/${sourceId}/ai-mention-claim`, { device: 'second-device' }, target)).error.code, 'claimed');
  const badDevice = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', asAi: true, body: '위조 기기', clientId: `ai-mention-${sourceId}-${targetId}`, aiMentionDevice: 'second-device', aiMentionRevision: 0, meta: { aiMentionReplyTo: sourceId } }, target);
  assert.equal(badDevice.error.code, 'ai_mention_claim_expired');
  const badRevision = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', asAi: true, body: '오래된 답', clientId: `ai-mention-${sourceId}-${targetId}`, aiMentionDevice: 'mention-test-device', aiMentionRevision: 1, meta: { aiMentionReplyTo: sourceId } }, target);
  assert.equal(badRevision.error.code, 'ai_mention_changed');
  const badClient = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', asAi: true, body: '다른 재시도 번호', clientId: 'not-ai-mention', aiMentionDevice: 'mention-test-device', aiMentionRevision: 0, meta: { aiMentionReplyTo: sourceId } }, target);
  assert.equal(badClient.error.code, 'bad_ai_mention_client');
  const answer = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', asAi: true, body: '연결된 AI 답변입니다.', clientId: `ai-mention-${sourceId}-${targetId}`, aiMentionDevice: 'mention-test-device', aiMentionRevision: 0, meta: { aiMentionReplyTo: sourceId } }, target);
  assert.equal(answer.status, 200);
  const repeated = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', asAi: true, body: '연결된 AI 답변입니다.', clientId: `ai-mention-${sourceId}-${targetId}`, aiMentionDevice: 'mention-test-device', aiMentionRevision: 0, meta: { aiMentionReplyTo: sourceId } }, target);
  assert.equal(repeated.repeated, true);
  assert.equal((await call('GET', '/api/ai/mentions/pending', null, target)).items.length, 0);
  const selfCall = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '내 AI도 불러요.', meta: { aiMentions: [targetId] } }, target);
  assert.equal(selfCall.status, 200);
  assert.ok((await call('GET', '/api/ai/mentions/pending', null, target)).items.some(item => item.messageId === selfCall.messages[0].id));
  assert.equal((await call('POST', `/api/rooms/${room.id}/messages/${selfCall.messages[0].id}/ai-mention-claim`, { device: 'mention-test-device' }, target)).ok, true);
  assert.equal((await call('POST', `/api/rooms/${room.id}/messages/${selfCall.messages[0].id}/ai-mention-claim`, { device: 'mention-test-device', dismiss: true }, target)).dismissed, true);
  assert.equal((await call('GET', '/api/ai/mentions/pending', null, target)).items.some(item => item.messageId === selfCall.messages[0].id), false);
  const ownerId = (await call('GET', '/api/rooms/' + room.id, null, owner)).me.userId;
  const messages = `/api/rooms/${room.id}/messages`;
  const pendingFor = async token => (await call('GET', '/api/ai/mentions/pending', null, token)).items;
  const disabled = await call('POST', messages, {body:'질문',meta:{aiMentions:[ownerId]}},target);
  assert.equal(disabled.error.code,'ai_mention_unavailable');
  await call('POST', `/api/rooms/${room.id}/join`, {ai:'codex',role:'운영'},owner);
  await advertise(owner,ownerId,'codex','first-owner-device');
  const group = await call('POST', messages, {body:'두 담당자에게 질문',meta:{aiMentions:[ownerId,targetId]}},owner);
  const groupId = group.messages[0].id, claimPath = messages + '/' + groupId + '/ai-mention-claim';
  assert.deepEqual(await pendingFor(target), [{roomId:room.id,messageId:groupId}]);
  await call('POST', claimPath, {device:'first-owner-device'},owner);
  await call('POST', claimPath, {device:'mention-test-device'},target);
  assert.equal((await call('GET',messages+'/'+groupId,null,target)).message.meta.aiMentionClaims,undefined);
  await call('POST', claimPath, {device:'first-owner-device',dismiss:true},owner);
  assert.deepEqual(await pendingFor(owner),[]);
  assert.deepEqual(await pendingFor(target),[]);
  assert.equal((await call('GET',messages+'/'+groupId,null,target)).message.meta.aiMentionStates[targetId], 'working');
  await call('PATCH',messages+'/'+groupId,{body:'수정한 일반 글'},owner);
  assert.deepEqual(await pendingFor(target),[]);
  const invalidated=await call('POST',messages,{body:'수정 전 답변',asAi:true,clientId:`ai-mention-${groupId}-${targetId}`,
    aiMentionDevice:'mention-test-device',aiMentionRevision:0,meta:{aiMentionReplyTo:groupId}},target);
  assert.equal(invalidated.error.code,'ai_mention_changed');

});
