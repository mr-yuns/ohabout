import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';

async function waitForEvent(socket, match) {
  for (let i = 0; i < 200; i++) {
    if (socket.events.some(match)) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('상태 변경 이벤트를 받지 못했습니다.');
}
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

test('채널 AI 멘션 상태는 검토·게시·거절을 구분하고 기기 정보는 공개하지 않는다', async t => {
  const server = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise(resolve => server.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const call = appClient(async (method, path, body, token) => {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, ...await response.json() };
  });
  t.after(() => server.close());

  const password = 'mention-status-pass-1';
  await call('POST', '/api/signup', { email: 'status-owner@example.com', name: '방장', password });
  await call('POST', '/api/signup', { email: 'status-target@example.com', name: '대상', password });
  const ownerLogin = await call('POST', '/api/login', { email: 'status-owner@example.com', password });
  for (const user of (await call('GET', '/api/admin/users', null, ownerLogin.token)).users.filter(item => item.status === 'pending')) {
    await call('POST', `/api/admin/users/${user.id}`, { status: 'active', orgAdmin: false }, ownerLogin.token);
  }
  const targetLogin = await call('POST', '/api/login', { email: 'status-target@example.com', password });
  const targetId = (await call('GET', '/api/users?q=', null, ownerLogin.token)).users.find(item => item.email === 'status-target@example.com').id;
  const room = (await call('POST', '/api/rooms', { title: '멘션 상태', ai: 'codex', role: '방장', invite: [{ userId: targetId }] }, ownerLogin.token)).room;
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude', role: '개발' }, targetLogin.token);

  let targetSocket = await openSocket(WebSocket, base, targetLogin.token);
  const ownerSocket = await openSocket(WebSocket, base, ownerLogin.token);
  t.after(() => { targetSocket.close(); ownerSocket.close(); });
  const path = `/api/rooms/${room.id}/messages`;
  const ownerId = ownerLogin.user.id;
  const sourceRequest = { kind: 'chat', body: '검토 후 답해 주세요.', clientId: 'mention-retry-once', meta: { aiMentions: [targetId] } };
  const statusEvent = (id, aiStatus, mentionStatus) => event =>
    event.roomId === room.id && event.event === 'member.status' && event.data.userId === id &&
    event.data.aiStatus === aiStatus && event.data.aiMentionStatus === mentionStatus;
  const report = async (socket, id, aiStatus, mentionStatus, ad = {}) => {
    ownerSocket.events.length = 0;
    socket.send(JSON.stringify({ type: 'ai_status', roomId: room.id, status: aiStatus, ...ad }));
    await waitForEvent(ownerSocket, statusEvent(id, aiStatus, mentionStatus));
  };
  const targetAd = { mentionProvider: 'claude', mentionDevice: 'review-device', mentionStatus: 'online' };
  // 방장의 AI 는 예전에 연결한 모델(llm)이었는데, 그 모델을 없애 Codex 로 시험합니다.
  await report(ownerSocket, ownerId, 'online', 'online', { mentionProvider: 'codex', mentionDevice: 'owner-device', mentionStatus: 'online' });
  // 구버전처럼 일반 상태만 보내도 구성원과 발신자 모두 호출 불가로 봅니다.
  await report(targetSocket, targetId, 'online', 'offline');
  const roomState = await call('GET', `/api/rooms/${room.id}`, null, ownerLogin.token);
  const target = roomState.members.find(member => member.userId === targetId);
  assert.deepEqual([target.aiStatus, target.aiMentionStatus], ['online', 'offline']);
  const group = { ...sourceRequest, meta: { aiMentions: [ownerId, targetId] } };
  const rejected = await call('POST', path, group, ownerLogin.token);
  assert.equal(rejected.error.code, 'ai_mention_not_ready');
  assert.deepEqual(rejected.error.detail.userIds, [targetId]);
  assert.deepEqual((await call('GET', '/api/ai/mentions/pending', null, ownerLogin.token)).items, []);

  await report(targetSocket, targetId, 'online', 'online', targetAd);
  await report(targetSocket, targetId, 'online', 'offline', { ...targetAd, mentionProvider: 'codex' });
  ownerSocket.events.length = 0;
  const unavailable = await call('POST', path, sourceRequest, ownerLogin.token);
  assert.equal(unavailable.status, 409);
  assert.equal(unavailable.error.code, 'ai_mention_not_ready');
  // 이전 상태 이벤트를 이미 소비했습니다. 전송 거절 자체로 다시 도착해야 합니다.
  await waitForEvent(ownerSocket, statusEvent(targetId, 'online', 'offline'));

  targetSocket.close();
  await waitForEvent(ownerSocket, statusEvent(targetId, 'offline', 'offline'));
  targetSocket = await openSocket(WebSocket, base, targetLogin.token);
  await report(targetSocket, targetId, 'online', 'busy', { ...targetAd, mentionStatus: 'busy' });
  const source = await call('POST', path, sourceRequest, ownerLogin.token);
  assert.equal(source.status, 200);
  const repeated = await call('POST', path, sourceRequest, ownerLogin.token);
  assert.equal(repeated.repeated, true);
  assert.equal(repeated.messages[0].id, source.messages[0].id);
  const sourceId = source.messages[0].id;
  const claimPath = `/api/rooms/${room.id}/messages/${sourceId}/ai-mention-claim`;
  const pending = await call('GET', '/api/ai/mentions/pending', null, targetLogin.token);
  assert.deepEqual(pending.items.map(item => item.messageId), [sourceId]);

  assert.equal((await call('POST', claimPath, { device: 'review-device' }, targetLogin.token)).ok, true);
  await waitForEvent(targetSocket, event => event.event === 'message.updated' && event.data.meta?.aiMentionStates?.[targetId] === 'working');
  let snapshot = await call('GET', `/api/rooms/${room.id}/messages/${sourceId}`, null, ownerLogin.token);
  assert.equal(snapshot.message.meta.aiMentionStates[String(targetId)], 'working');
  assert.equal(snapshot.message.meta.aiMentionClaims, undefined);

  const review = await call('POST', claimPath, { device: 'review-device', review: true }, targetLogin.token);
  assert.equal(review.state, 'review');
  snapshot = await call('GET', `/api/rooms/${room.id}/messages/${sourceId}`, null, ownerLogin.token);
  assert.equal(snapshot.message.meta.aiMentionStates[String(targetId)], 'review');
  assert.equal((await call('GET', '/api/ai/mentions/pending', null, targetLogin.token)).items.length, 0);
  assert.equal((await call('POST', claimPath, { device: 'other-device' }, targetLogin.token)).error.code, 'claimed');

  const answer = await call('POST', `/api/rooms/${room.id}/messages`, {
    kind: 'chat', asAi: true, body: '검토한 답입니다.', clientId: `ai-mention-${sourceId}-${targetId}`,
    aiMentionDevice: 'review-device', aiMentionRevision: 0, meta: { aiMentionReplyTo: sourceId },
  }, targetLogin.token);
  assert.equal(answer.status, 200);
  snapshot = await call('GET', `/api/rooms/${room.id}/messages/${sourceId}`, null, ownerLogin.token);
  assert.equal(snapshot.message.meta.aiMentionStates[String(targetId)], 'answered');
  assert.doesNotMatch(JSON.stringify(snapshot.message), /review-device|other-device/);

  const declined = await call('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '거절할 호출', meta: { aiMentions: [targetId] } }, ownerLogin.token);
  const declinedId = declined.messages[0].id;
  const declinedPath = `/api/rooms/${room.id}/messages/${declinedId}/ai-mention-claim`;
  assert.equal((await call('POST', declinedPath, { device: 'review-device' }, targetLogin.token)).ok, true);
  assert.equal((await call('POST', declinedPath, { device: 'review-device', dismiss: true }, targetLogin.token)).dismissed, true);
  assert.equal((await call('GET', '/api/ai/mentions/pending', null, targetLogin.token)).items.some(item => item.messageId === declinedId), false);
  const declinedAnswer = await call('POST', `/api/rooms/${room.id}/messages`, {
    kind: 'chat', asAi: true, body: '거절 후 답변', clientId: `ai-mention-${declinedId}-${targetId}`,
    aiMentionDevice: 'review-device', aiMentionRevision: 0, meta: { aiMentionReplyTo: declinedId },
  }, targetLogin.token);
  assert.ok(['ai_mention_closed','ai_mention_claim_expired'].includes(declinedAnswer.error.code));
  const failed=await call('POST', `/api/rooms/${room.id}/messages`,{body:'실패한 호출',meta:{aiMentions:[targetId]}},ownerLogin.token);
  const failedPath=`/api/rooms/${room.id}/messages/${failed.messages[0].id}`;
  await call('POST',failedPath+'/ai-mention-claim',{device:'review-device'},targetLogin.token);
  assert.equal((await call('POST',failedPath+'/ai-mention-claim',{device:'review-device',failed:true},targetLogin.token)).state,'failed');
  assert.equal((await call('GET',failedPath,null,ownerLogin.token)).message.meta.aiMentionStates[targetId],'failed');
  assert.equal((await call('POST',failedPath+'/ai-mention-claim',{device:'review-device'},targetLogin.token)).closed,true);
  assert.deepEqual((await call('GET','/api/ai/mentions/pending',null,targetLogin.token)).items,[]);
  // 1.0.25에서 작성된 원문의 메타에는 상태가 없습니다. 서버를 다시 열어 답변 영수증으로 복원합니다.
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-mention-migration-'));
  const file = join(dir, 'rooms.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  server.db.prepare("UPDATE messages SET meta=json_remove(meta,'$.aiMentionStates') WHERE id=?").run(sourceId);
  server.db.prepare('VACUUM INTO ?').run(file);
  const migrated = openDb(file);
  try {
    const meta = JSON.parse(migrated.prepare('SELECT meta FROM messages WHERE id=?').get(sourceId).meta);
    assert.equal(meta.aiMentionStates[targetId], 'answered');
  } finally { migrated.close(); }

  // 1.0.29가 만든 이중 인코딩 문자열과 이미 정상인 상태 객체를 함께 복구하고, 두 수신자 상태를 보존합니다.
  server.db.prepare(`UPDATE messages SET meta=json_set(meta,
    '$.aiMentions', json_array(?, ?),
    '$.aiMentionStates', json_quote(json_object(printf('%d', ?), 'answered', printf('%d', ?), 'pending')))
    WHERE id=?`).run(ownerId, targetId, ownerId, targetId, sourceId);
  const normalMeta = JSON.stringify({ aiMentions: [targetId], aiMentionStates: { [targetId]: 'review' } });
  server.db.prepare('UPDATE messages SET meta=? WHERE id=?').run(normalMeta, declinedId);
  const file2 = join(dir, 'rooms-double.db');
  server.db.prepare('VACUUM INTO ?').run(file2);
  const second = openDb(file2);
  try {
    const rows = second.prepare('SELECT id, meta FROM messages WHERE id IN (?, ?) ORDER BY id').all(sourceId, declinedId);
    const migratedPair = JSON.parse(rows.find(row => row.id === sourceId).meta).aiMentionStates;
    const preserved = JSON.parse(rows.find(row => row.id === declinedId).meta).aiMentionStates;
    assert.deepEqual(migratedPair, { [ownerId]: 'answered', [targetId]: 'pending' });
    assert.deepEqual(preserved, { [targetId]: 'review' });
  } finally { second.close(); }
  const third = openDb(file2);
  try {
    const meta = JSON.parse(third.prepare('SELECT meta FROM messages WHERE id=?').get(sourceId).meta);
    assert.deepEqual(meta.aiMentionStates, { [ownerId]: 'answered', [targetId]: 'pending' });
  } finally { third.close(); }

});
