// 답하지 못한 봇 호출 다시 부르기(그 줄 끝의 ↻, POST /api/rooms/:id/messages/:mid/bot-again): 부른 사람만, 실패한 호출만, 한 번만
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
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const peer = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  await call('POST', `/api/admin/users/${peer.id}`, { status: 'active', orgAdmin: true }, T.me);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '다시 부르기', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  const s = await openSocket(WebSocket, base, T.peer);
  sockets.push(s);
  s.send(JSON.stringify({ type: 'ai_status', roomId: room, status: 'online', mentionStatus: 'online', mentionProvider: 'codex', mentionDevice: 'mac-peer', botMention: true, botChain: true }));
  for (let n = 0; n < 200; n++) {
    if ((await call('GET', `/api/rooms/${room}`, null, T.me)).members.find((m) => m.userId === ID.peer)?.aiMentionStatus === 'online') return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('동료 봇이 켜지지 않음');
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

const message = async (id) => (await call('GET', `/api/rooms/${room}/messages/${id}`, null, T.me)).message;
const claim = (id, more = {}) => call('POST', `/api/rooms/${room}/messages/${id}/ai-mention-claim`, { device: 'mac-peer', ...more }, T.peer);
const again = (id, userId, token = T.me) => call('POST', `/api/rooms/${room}/messages/${id}/bot-again`, { userId }, token);
const failed = async (reason = '') => {
  const m = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '동료 봇, 정리해 줘', meta: { aiMentions: [ID.peer] } }, T.me)).messages[0];
  assert.equal((await claim(m.id)).status, 200);
  assert.equal((await claim(m.id, { failed: true, ...(reason ? { reason } : {}) })).status, 200);
  assert.equal((await message(m.id)).meta.aiMentionStates[ID.peer], 'failed');
  return m.id;
};

test('이 서버는 다시 부르기를 할 수 있다고 알려요(옛 서버에서는 앱이 ↻를 보이지 않게)', async () => {
  assert.equal((await call('GET', '/api/me', null, T.me)).user.features.botAgain, true);
});

test('실패한 호출을 부른 사람이 다시 부르면 까닭이 지워지고 대기로 돌아가 봇이 답할 수 있어요', async () => {
  const id = await failed('owner_busy');
  assert.equal((await message(id)).meta.aiMentionFailures[ID.peer], 'owner_busy');
  assert.ok(!(await call('GET', '/api/ai/mentions/pending', null, T.peer)).items.some((x) => x.messageId === id));
  assert.deepEqual(await again(id, ID.peer), { status: 200, ok: true, again: true });
  const m = await message(id);
  assert.equal(m.meta.aiMentionStates[ID.peer], 'pending');
  assert.equal(m.meta.aiMentionFailures, undefined);
  assert.equal(m.meta.aiMentionFailedOn, undefined);
  assert.ok((await call('GET', '/api/ai/mentions/pending', null, T.peer)).items.some((x) => x.messageId === id), '봇의 Mac 이 다시 맡을 목록에');
  const lease = await claim(id);
  assert.equal(lease.state, 'working');
  const sent = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '정리했어요', meta: { aiMentionReplyTo: id, replyTo: id }, aiMentionDevice: 'mac-peer', aiMentionRevision: lease.revision, clientId: `ai-mention-${id}-${ID.peer}` }, T.peer);
  assert.equal(sent.status, 200, JSON.stringify(sent.error));
  assert.equal((await message(id)).meta.aiMentionStates[ID.peer], 'answered');
});

test('파일만 빼고 다시 부르면 그 글에 끈 표시가 남아요(false 만, 다시 부른 때만)', async () => {
  const send = (id, body) => call('POST', `/api/rooms/${room}/messages/${id}/bot-again`, { userId: ID.peer, ...body }, T.me);
  for (const [files, want] of [[false, false], [true, undefined], ['', undefined]]) {
    const id = await failed();
    assert.equal((await send(id, { files })).again, true);
    assert.equal((await message(id)).meta.aiFiles, want, JSON.stringify(files));
    if (want !== undefined) continue;
    assert.equal((await send(id, { files: false })).again, false, '기다리는 호출은 건드리지 않음');
    assert.equal((await message(id)).meta.aiFiles, undefined);
  }
});

test('두 번 눌러도 한 번만 다시 부르고, 답했거나 기다리는 호출은 건드리지 않아요', async () => {
  const id = await failed();
  const calls = () => srv.db.prepare('SELECT COUNT(*) AS n FROM bot_calls WHERE message_id = ?').get(id).n;
  const before = calls();
  const r = await Promise.all([again(id, ID.peer), again(id, ID.peer)]);
  assert.deepEqual(r.map((x) => x.again).sort(), [false, true]);
  assert.equal(calls(), before + 1, '사용 기록도 한 번');
  await claim(id);
  assert.equal((await again(id, ID.peer)).again, false);
  assert.equal((await message(id)).meta.aiMentionStates[ID.peer], 'working', '일하는 중인 호출은 그대로');
  assert.equal((await again(id, ID.me)).again, false, '부르지 않은 봇');
  assert.equal((await again(id, 'x')).again, false);
});

test('부른 사람만 다시 부를 수 있고, 이제 읽지 못하는 글은 다시 부르지 않아요', async () => {
  const id = await failed();
  assert.equal((await again(id, ID.peer, T.peer)).status, 404, '남이 부른 호출');
  const start = (n) => srv.db.prepare('UPDATE members SET from_id = ? WHERE room_id = ? AND user_id = ?').run(n, room, ID.me);
  const was = srv.db.prepare('SELECT from_id AS n FROM members WHERE room_id = ? AND user_id = ?').get(room, ID.me).n;
  start(id); // 나갔다 다시 들어온 사람
  try { assert.deepEqual([(await call('GET', `/api/rooms/${room}/messages/${id}`, null, T.me)).status, (await again(id, ID.peer)).status], [404, 404]); } finally { start(was); }
  assert.equal((await message(id)).meta.aiMentionStates[ID.peer], 'failed', '실패한 채로 남음');
});

/** 봇의 Mac 이 켜졌는지(대화마다). off: 꺼짐 */
const mac = async (roomId, on = true) => {
  sockets[0].send(JSON.stringify({ type: 'ai_status', roomId, status: on ? 'online' : 'offline', mentionStatus: on ? 'online' : 'offline', mentionProvider: 'codex', mentionDevice: 'mac-peer', botMention: true, botChain: true }));
  for (let n = 0; n < 200; n++) {
    if (((await call('GET', `/api/rooms/${roomId}`, null, T.me)).members.find((m) => m.userId === ID.peer)?.aiMentionStatus === 'online') === on) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`동료 봇이 ${on ? '켜지지' : '꺼지지'} 않음`);
};
const isFailed = (id) => assert.equal(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(id).meta).aiMentionStates[ID.peer], 'failed', '실패한 채로 남음');

test('봇 주인의 Mac 이 꺼져 있으면 처음 부를 때처럼 막고, 켜지면 다시 부를 수 있어요', async () => {
  const id = await failed();
  await mac(room, false);
  assert.equal((await again(id, ID.peer)).error?.code, 'ai_mention_not_ready');
  isFailed(id);
  await mac(room);
  assert.equal((await again(id, ID.peer)).again, true);
});

test('게임 스레드에서 쓰러진 사람은 처음 부를 때처럼 다시 부르지 못해요', async () => {
  const root = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '마피아' }, T.me)).messages[0].id;
  const id = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', threadId: root, body: '동료 봇, 누굴까', meta: { aiMentions: [ID.peer] } }, T.me)).messages[0].id;
  await claim(id);
  await claim(id, { failed: true });
  srv.db.prepare("INSERT INTO games (message_id, room_id, type, status, phase, created_by, created_at, seed_hash, seed, state) VALUES (?, ?, 'mafia', 'running', 'day-1', ?, 'x', 'x', 'x', ?)").run(root, room, ID.me, JSON.stringify({ alive: [ID.peer] }));
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', threadId: root, body: '나도', meta: {} }, T.me)).error?.code, 'game_thread_closed');
  assert.equal((await again(id, ID.peer)).error?.code, 'game_thread_closed');
  isFailed(id);
  srv.db.prepare('DELETE FROM games WHERE message_id = ?').run(root);
  assert.equal((await again(id, ID.peer)).again, true);
});

test('1:1 에서 차단되면 다시 부르거나 글을 고쳐 불러도 주인의 AI 가 맡지 않아요. 맡아 둔 일은 끝낼 수 있어요', async () => {
  const dm = (await call('POST', '/api/dm', { userId: ID.peer }, T.me)).room.id;
  await call('POST', `/api/rooms/${dm}/join`, { ai: 'codex', role: '' }, T.peer);
  await mac(dm);
  const at = (id, more = {}) => call('POST', `/api/rooms/${dm}/messages/${id}/ai-mention-claim`, { device: 'mac-peer', ...more }, T.peer);
  const ask = async () => { const r = await call('POST', `/api/rooms/${dm}/messages`, { kind: 'chat', body: '봇아', meta: { aiMentions: [ID.peer] } }, T.me); assert.equal(r.status, 200, JSON.stringify(r.error)); return r.messages[0].id; };
  const [lost, working, waiting] = [await ask(), await ask(), await ask()];
  await at(lost);
  await at(lost, { failed: true });
  await at(working);
  const block = (on) => call(on ? 'PUT' : 'DELETE', `/api/me/blocks/${ID.me}`, null, T.peer);
  assert.equal((await block(true)).status, 200);
  try {
    assert.equal((await call('POST', `/api/rooms/${dm}/messages`, { kind: 'chat', body: '또', meta: { aiMentions: [ID.peer] } }, T.me)).error?.code, 'dm_unavailable');
    assert.equal((await call('POST', `/api/rooms/${dm}/messages/${lost}/bot-again`, { userId: ID.peer }, T.me)).error?.code, 'dm_unavailable');
    isFailed(lost);
    await call('PATCH', `/api/rooms/${dm}/messages/${waiting}`, { body: '고쳐 부르기', aiMentions: [ID.peer] }, T.me); // 차단되기 전에 쓴 글을 고쳐 다시 부름
    assert.deepEqual([(await at(waiting)).status, (await at(lost)).state], [404, 'failed']);
    assert.equal((await at(working, { failed: true })).status, 200, '하던 일은 끝내야 "하는 중"에 남지 않음');
    isFailed(working);
  } finally { await block(false); }
  assert.equal((await at(waiting)).state, 'working');
});

test('봇이 꺼졌거나 껐다 켠 뒤에는 앞의 글로 다시 부르지 않아요(대기로 남지 않게)', async () => {
  const id = await failed();
  await call('POST', `/api/rooms/${room}/join`, { ai: 'none', role: '기획' }, T.peer);
  assert.equal((await again(id, ID.peer)).error?.code, 'ai_mention_unavailable');
  isFailed(id);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  await mac(room);
  assert.equal((await again(id, ID.peer)).error?.code, 'ai_mention_unavailable');
  isFailed(id);
  assert.equal((await claim(id)).status, 404, '맡을 수 없는 글');
});
