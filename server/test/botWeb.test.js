// 봇이 답을 준비하며 웹을 찾는 중임을 그 방을 보는 화면에만 알림(bot_progress → bot.progress)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { until } from './support/until.mjs';

async function setup(count) {
  const srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const call = appClient(async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  });
  const people = [];
  for (let i = 0; i < count; i++) {
    const made = await call('POST', '/api/signup', { email: `p${i}@example.com`, name: `사람${i}`, password: 'password-test-1' });
    srv.db.prepare("UPDATE users SET status = 'active', org_admin = ? WHERE id = ?").run(i ? 0 : 1, made.user.id);
    if (i) await call('PATCH', `/api/org/users/${made.user.id}`, { status: 'active', spaceKeys: [] }, people[0].token);
    const out = await call('POST', '/api/login', { email: `p${i}@example.com`, password: 'password-test-1' });
    people.push({ id: out.user.id, token: out.token });
  }
  await call.syncAll();
  return { base, call, people, stop: () => srv.close() };
}
function socket(base, token, hello = {}) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    const got = [];
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: PROTO, ...hello })));
    s.on('message', (raw) => { const m = JSON.parse(raw); got.push(m); if (m.type === 'hello') resolve({ s, got, send: (o) => s.send(JSON.stringify(o)), web: () => got.filter((x) => x.event === 'bot.progress').map((x) => x.data) }); });
    s.on('error', reject);
  });
}
const settle = () => new Promise((r) => setTimeout(r, 150));

test('봇이 웹을 찾는 중: 보는 화면에만, 늦게 연 화면에도, 앱이 꺼지면 거두고, 찾는 말은 싣지 않아요', async () => {
  const t = await setup(3);
  const [a, b, out] = t.people;
  try {
    const room = (await t.call('POST', '/api/rooms', { title: '검토', visibility: 'private', role: '', ai: 'none', invite: [{ userId: b.id }] }, a.token)).room.id;
    await t.call.syncAll();
    await t.call('POST', `/api/rooms/${room}/join`, { ai: 'claude' }, b.token);
    const sa = await socket(t.base, a.token), sb = await socket(t.base, b.token), away = await socket(t.base, a.token), stranger = await socket(t.base, out.token);
    sa.send({ type: 'view', roomId: room });
    stranger.send({ type: 'view', roomId: room });
    await settle();
    sb.send({ type: 'bot_progress', roomId: room, messageId: 41, web: true, query: '비밀 검색어' });
    await until(() => sa.web().length === 1);
    assert.deepEqual(sa.web(), [{ userId: b.id, messageId: 41, web: true }]);
    // 방을 뒤늦게 보기 시작한 화면
    away.send({ type: 'view', roomId: room });
    await until(() => away.web().length === 1);
    assert.deepEqual(away.web(), [{ userId: b.id, messageId: 41, web: true }]);
    // 모양이 다른 값·구성원이 아닌 사람·폰이 보낸 것은 받지 않음
    const phone = await socket(t.base, b.token, { client: 'mobile' });
    for (const messageId of [0, -1, 1.5, '41', null]) sb.send({ type: 'bot_progress', roomId: room, messageId, web: true });
    stranger.send({ type: 'bot_progress', roomId: room, messageId: 42, web: true });
    phone.send({ type: 'bot_progress', roomId: room, messageId: 43, web: true });
    await settle();
    assert.equal(sa.web().length, 1);
    sb.send({ type: 'bot_progress', roomId: room, messageId: 41, web: false });
    await until(() => sa.web().length === 2);
    assert.deepEqual(sa.web().at(-1), { userId: b.id, messageId: 0, web: false });
    // 찾는 도중에 앱이 꺼짐
    sb.send({ type: 'bot_progress', roomId: room, messageId: 44, web: true });
    await until(() => sa.web().at(-1).web === true);
    sb.s.close();
    await until(() => sa.web().at(-1).web === false);
    assert.deepEqual(stranger.web(), [], '구성원이 아닌 사람에게는 가지 않음');
    for (const x of [sa, away, stranger, phone]) x.s.close();
  } finally { await t.stop(); }
});
