// 답하는 중인 봇 멈추기(상태 줄의 [멈추기], POST /api/rooms/:id/messages/:mid/bot-stop): 부른 사람과 봇 주인만, 늦게 온 답은 받지 않음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, raw, room;
const T = {};
const ID = {};
const sockets = [];

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료'], ['third', '박셋째']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const users = (await call('GET', '/api/admin/users', null, T.me)).users;
  for (const k of ['peer', 'third']) {
    const { id } = users.find((u) => u.email === `${k}@example.com`);
    // 회사의 첫 신청자는 앱 관리자가, 그다음 사람은 그 회사 관리자가 승인해요
    const r = await (k === 'peer' ? call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, T.me) : raw('PATCH', `/api/org/users/${id}`, { status: 'active', spaceKeys: [] }, T.peer));
    assert.equal(r.status, 200, JSON.stringify(r));
    T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: `password-${k}-1` })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '멈추기', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }, { userId: ID.third }] }, T.me)).room.id;
  const ai = { me: 'claude', peer: 'codex', third: 'gemini' };
  for (const k of Object.keys(ai)) await call('POST', `/api/rooms/${room}/join`, { ai: ai[k], role: '개발' }, T[k]);
  for (const k of ['peer', 'third']) {
    const s = await openSocket(WebSocket, base, T[k]);
    sockets.push(s);
    s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online', mentionStatus: 'online', mentionProvider: ai[k], mentionDevice: `mac-${k}`, botMention: true, botChain: true }));
  }
  for (let n = 0; n < 200; n++) {
    const { members } = await call('GET', `/api/rooms/${room}`, null, T.me);
    if (['peer', 'third'].every((k) => members.find((m) => m.userId === ID[k])?.aiMentionStatus === 'online')) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('봇이 켜지지 않음');
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

const states = async (id) => (await call('GET', `/api/rooms/${room}/messages/${id}`, null, T.me)).message.meta.aiMentionStates;
const claim = (id, k, more = {}) => call('POST', `/api/rooms/${room}/messages/${id}/ai-mention-claim`, { device: `mac-${k}`, ...more }, T[k]);
const stop = (id, k, userId) => call('POST', `/api/rooms/${room}/messages/${id}/bot-stop`, userId === undefined ? {} : { userId }, T[k]);
const ask = async (...bots) => {
  const r = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '봇, 정리해 줘', meta: { aiMentions: bots.map((k) => ID[k]) } }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r));
  return r.messages[0];
};
const answer = (m, k) => call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '정리했어요', meta: { aiMentionReplyTo: m.id, replyTo: m.id }, aiMentionDevice: `mac-${k}`, aiMentionRevision: m.bodyRev || 0, clientId: `ai-mention-${m.id}-${ID[k]}` }, T[k]);

test('이 서버는 멈추기를 할 수 있다고 알려요(옛 서버에서는 앱이 단추를 보이지 않게)', async () => {
  assert.equal((await call('GET', '/api/me', null, T.me)).user.features.botStop, true);
});

test('부른 사람이 멈추면 답하던 봇이 모두 멈추고, 늦게 온 답은 올라가지 않아요', async () => {
  const m = await ask('peer', 'third');
  assert.equal((await claim(m.id, 'peer')).state, 'working');
  const r = await stop(m.id, 'me');
  assert.deepEqual([r.status, r.stopped], [200, 2], '맡은 것과 기다리던 것 모두');
  assert.deepEqual(await states(m.id), { [ID.peer]: 'stopped', [ID.third]: 'stopped' });
  const late = await answer(m, 'peer');
  assert.equal(late.status, 409);
  assert.deepEqual([(await claim(m.id, 'peer')).closed, (await claim(m.id, 'third')).closed], [true, true], '다시 맡지 않음');
  assert.ok(!(await call('GET', '/api/ai/mentions/pending', null, T.third)).items.some((x) => x.messageId === m.id));
  assert.equal((await stop(m.id, 'me')).stopped, 0, '두 번 눌러도 그대로');
});

test('봇 주인은 자기 봇만 멈추고(거절과 같이 닫힘), 다른 구성원은 멈출 수 없어요', async () => {
  const m = await ask('peer', 'third');
  await claim(m.id, 'peer');
  assert.equal((await stop(m.id, 'peer')).stopped, 1);
  assert.deepEqual(await states(m.id), { [ID.peer]: 'declined', [ID.third]: 'pending' });
  const mine = await ask('peer');
  assert.equal((await stop(mine.id, 'third')).stopped, 0, '부른 사람도 봇 주인도 아님');
  assert.equal((await stop(mine.id, 'third', ID.peer)).stopped, 0);
  assert.deepEqual(await states(mine.id), { [ID.peer]: 'pending' });
});

test('고른 봇 하나만 멈출 수 있고, 이미 답한 것은 바뀌지 않아요', async () => {
  const m = await ask('peer', 'third');
  await claim(m.id, 'peer');
  await claim(m.id, 'third');
  assert.equal((await answer(m, 'third')).status, 200);
  assert.equal((await stop(m.id, 'me', ID.peer)).stopped, 1);
  assert.deepEqual(await states(m.id), { [ID.peer]: 'stopped', [ID.third]: 'answered' });
});

test('공유 전 검토나 주인의 확인을 기다리는 부르기도 부른 사람이 멈출 수 있고, 멈춘 뒤에는 답이 올라가지 않아요', async () => {
  for (const wait of ['review', 'waiting']) {
    const m = await ask('peer');
    await claim(m.id, 'peer');
    await claim(m.id, 'peer', { [wait]: true });
    assert.deepEqual(await states(m.id), { [ID.peer]: wait });
    assert.equal((await stop(m.id, 'third')).stopped, 0, '다른 구성원');
    assert.equal((await stop(m.id, 'me', ID.peer)).stopped, 1);
    assert.deepEqual(await states(m.id), { [ID.peer]: 'stopped' });
    assert.notEqual((await answer(m, 'peer')).status, 200);
  }
});

test('보내기를 허용하지 않아 답하지 못한 까닭(consent_off)을 남기고, 부른 사람이 다시 부를 수 있어요', async () => {
  const m = await ask('peer');
  await claim(m.id, 'peer');
  await claim(m.id, 'peer', { failed: true, reason: 'consent_off' });
  const { meta } = (await call('GET', `/api/rooms/${room}/messages/${m.id}`, null, T.me)).message;
  assert.deepEqual([meta.aiMentionStates[ID.peer], meta.aiMentionFailures[ID.peer]], ['failed', 'consent_off']);
  assert.equal((await call('POST', `/api/rooms/${room}/messages/${m.id}/bot-again`, { userId: ID.peer }, T.me)).again, true);
});
