// 봇 부르기를 맡은 Mac 의 마지막 소식이 맡아 둔 시간(25분)을 조금 넘겨 올 때: 부른 사람이 계속 기다리지 않게 받아요. 다른 Mac 이 이어 맡았으면 받지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { PROTO_HEADER, appClient, openSocket } from './support/client.js';

async function setup(t) {
  const server = createRoomServer({ rateLimit: false, backupDir: '', requestLog: 'off', allowedDomain: 'example.com' });
  t.after(() => server.close());
  await new Promise((ok) => server.server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const call = appClient(async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...await res.json() };
  });
  const password = 'mention-late-pass-1';
  for (const name of ['caller', 'owner']) await call('POST', '/api/signup', { email: `${name}@example.com`, name, password });
  const caller = await call('POST', '/api/login', { email: 'caller@example.com', password });
  for (const u of (await call('GET', '/api/admin/users', null, caller.token)).users.filter((x) => x.status === 'pending')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active' }, caller.token);
  const login = () => call('POST', '/api/login', { email: 'owner@example.com', password });
  const macs = { old: await login(), other: await login() };
  const owner = macs.old.user.id;
  const room = (await call('POST', '/api/rooms', { title: '늦은 소식', invite: [{ userId: owner }] }, caller.token)).room;
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude' }, macs.old.token);
  for (const [device, { token }] of Object.entries(macs)) {
    const socket = await openSocket(WebSocket, base, token);
    t.after(() => socket.close());
    socket.send(JSON.stringify({ type: 'ai_status', roomId: room.id, status: 'online', mentionProvider: 'claude', mentionDevice: device, mentionStatus: 'online' }));
  }
  const path = `/api/rooms/${room.id}/messages`;
  for (let i = 0; i < 200 && (await call('GET', `/api/rooms/${room.id}`, null, caller.token)).members.find((m) => m.userId === owner).aiMentionStatus !== 'online'; i++) await new Promise((ok) => { setTimeout(ok, 10); });
  const claim = (id, device, action = {}) => call('POST', `${path}/${id}/ai-mention-claim`, { device, ...action }, macs[device].token);
  return {
    claim,
    // 부르고, old 가 맡은 지 minutes 분이 지난 호출
    async called(minutes) {
      const sent = await call('POST', path, { kind: 'chat', body: '봇에게', meta: { aiMentions: [owner] } }, caller.token);
      assert.equal(sent.status, 200, JSON.stringify(sent));
      const { id } = sent.messages[0];
      assert.equal((await claim(id, 'old')).state, 'working');
      this.age(id, minutes);
      return id;
    },
    age: (id, minutes) => server.db.prepare(`UPDATE messages SET meta = json_set(meta, '$.aiMentionClaims.${owner}.at', ?) WHERE id = ?`).run(new Date(Date.now() - minutes * 60e3).toISOString(), id),
    answer: (id, device) => call('POST', path, { kind: 'chat', asAi: true, body: '늦은 답', clientId: `ai-mention-${id}-${owner}`, aiMentionDevice: device, aiMentionRevision: 0, meta: { aiMentionReplyTo: id } }, macs[device].token),
    state: async (id) => (await call('GET', `${path}/${id}`, null, caller.token)).message.meta.aiMentionStates[owner],
    pending: async () => (await call('GET', '/api/ai/mentions/pending', null, macs.other.token)).items.map((x) => x.messageId),
  };
}

test('25분을 조금 넘긴 실패·답하지 않음·답도 받아서, 부른 사람의 화면이 기다림으로 남지 않아요', async (t) => {
  const f = await setup(t);
  const failed = await f.called(40);
  assert.equal(await f.state(failed), 'pending');
  assert.equal((await f.claim(failed, 'old', { failed: true })).state, 'failed');
  assert.equal(await f.state(failed), 'failed');
  const declined = await f.called(26);
  assert.equal((await f.claim(declined, 'old', { dismiss: true })).state, 'declined');
  const answered = await f.called(40);
  assert.equal((await f.answer(answered, 'old')).status, 200);
  assert.equal(await f.state(answered), 'answered');
  const released = await f.called(40);
  assert.equal((await f.claim(released, 'old', { release: true })).released, true);
  assert.deepEqual(await f.pending(), [released], '끝난 호출은 다른 Mac 이 다시 맡지 않음');
});

test('다른 Mac 이 이어 맡았거나 한참 지난 소식, 맡음을 이어 가는 알림은 전처럼 받지 않아요', async (t) => {
  const f = await setup(t);
  const taken = await f.called(30);
  assert.equal((await f.claim(taken, 'other')).state, 'working');
  for (const action of [{ failed: true }, { dismiss: true }, { release: true }]) assert.equal((await f.claim(taken, 'old', action)).error.code, 'claimed');
  assert.equal((await f.answer(taken, 'old')).error.code, 'ai_mention_claim_expired');
  assert.equal(await f.state(taken), 'working');
  const long = await f.called(51);
  assert.equal((await f.claim(long, 'old', { failed: true })).error.code, 'claimed');
  assert.equal((await f.answer(long, 'old')).error.code, 'ai_mention_claim_expired');
  const kept = await f.called(26);
  for (const action of [{ review: true }, { waiting: true }]) assert.equal((await f.claim(kept, 'old', action)).error.code, 'claimed');
  assert.deepEqual(await f.pending(), [long, kept], '기한이 지난 호출은 다른 Mac 이 바로 맡을 수 있음');
});
