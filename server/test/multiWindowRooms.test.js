// 서버 쪽 확인: 창 여러 개가 보는 방(view 의 roomIds)과 워크스페이스 관리자 번호(adminIds). 앱 쪽은 app/test/detachedWindows.test.mjs 에 있습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';

// 서버 하나와 사람들(첫 사람이 관리자).
async function setup(names) {
  const srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const P = {};
  let first = null;
  let orgAdmin = null;
  for (const [key, name] of names) {
    const made = await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (first) {
      if (!orgAdmin) {
        await call('POST', `/api/admin/users/${made.user.id}`, { status: 'active', orgAdmin: true }, P[first].token);
        orgAdmin = key;
      } else {
        const approved = await raw('PATCH', `/api/org/users/${made.user.id}`, { status: 'active' }, P[orgAdmin].token);
        assert.equal(approved.status, 200, JSON.stringify(approved));
      }
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
    first ||= key;
  }
  await call.syncAll();
  return { srv, base, call, P, stop: () => srv.close() };
}
function socket(base, token) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    const got = [];
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: PROTO })));
    s.on('message', (raw) => { const m = JSON.parse(raw); got.push(m); if (m.type === 'hello') resolve({ s, got }); });
    s.on('error', reject);
  });
}
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const typingRooms = (sock) => sock.got.filter((m) => m.type === 'event' && m.event === 'typing').map((m) => m.roomId);

test('view 의 roomIds: 앞에 있지 않은 창이 보는 방에도 입력 중이 오고, 구성원이 아닌 방·예전 앱(roomId 만)은 그대로', async () => {
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']]);
  const { call, P } = t;
  try {
    const mk = async (title, invite) => (await call('POST', '/api/rooms', { title, visibility: 'private', role: '', ai: 'none', invite: invite.map((k) => ({ userId: P[k].id })) }, P.a.token)).room.id;
    const front = await mk('앞 창', ['b']);
    const side = await mk('옆 창', ['b']);
    const other = await mk('안 보는 방', ['b']);
    const notMine = (await call('POST', '/api/rooms', { title: '다온의 방', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.c.token)).room.id;
    await call.syncAll();
    const sa = await socket(t.base, P.a.token);
    const sb = await socket(t.base, P.b.token);
    // 가온의 앱: 주 창은 '앞 창', 별도 창은 '옆 창'. 구성원이 아닌 방 번호를 섞어 보내도 받지 않음
    sa.s.send(JSON.stringify({ type: 'view', roomId: front, roomIds: [front, side, notMine] }));
    await settle();
    for (const room of [front, side, other, notMine]) sb.s.send(JSON.stringify({ type: 'typing', roomId: room }));
    await settle();
    assert.deepEqual(typingRooms(sa).sort(), [front, side].sort());
    // 예전 앱처럼 roomId 만 보내면 그 방만 봄(옆 창 목록은 비움)
    sa.got.length = 0;
    sa.s.send(JSON.stringify({ type: 'view', roomId: other }));
    await settle();
    for (const room of [front, side, other]) sb.s.send(JSON.stringify({ type: 'typing', roomId: room }));
    await settle();
    assert.deepEqual(typingRooms(sa), [other]);
    // 앞 창이 홈(0)이어도 옆 창의 방은 계속 받음. 방에서 나가면 그 방은 더 받지 않음
    sa.got.length = 0;
    sa.s.send(JSON.stringify({ type: 'view', roomId: 0, roomIds: [side] }));
    await settle();
    sb.s.send(JSON.stringify({ type: 'typing', roomId: side }));
    await settle();
    assert.deepEqual(typingRooms(sa), [side]);
    await call('POST', `/api/rooms/${side}/leave`, {}, P.a.token);
    sa.got.length = 0;
    sb.s.send(JSON.stringify({ type: 'typing', roomId: side }));
    await settle();
    assert.deepEqual(typingRooms(sa), []);
    sa.s.close();
    sb.s.close();
  } finally { await t.stop(); }
});

test('view 의 roomIds: 새로 보기 시작한 옆 창의 방에도 지금 진행 중인 AI 줄을 바로 알려 줌', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  const { call, P } = t;
  try {
    const room = (await call('POST', '/api/rooms', { title: '진행', visibility: 'private', role: '', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
    await call.syncAll();
    const sb = await socket(t.base, P.b.token);
    sb.s.send(JSON.stringify({ type: 'ai_progress', roomId: room, label: '파일을 읽는 중', active: true }));
    await settle();
    const sa = await socket(t.base, P.a.token);
    sa.s.send(JSON.stringify({ type: 'view', roomId: 0, roomIds: [room] }));
    await settle();
    const lines = sa.got.filter((m) => m.type === 'event' && m.event === 'ai.progress' && m.roomId === room);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].data.userId, P.b.id);
    sa.s.close();
    sb.s.close();
  } finally { await t.stop(); }
});

test('관리자용 워크스페이스 목록의 adminIds: 쓸 수 있는 관리자만, 마지막 관리자를 사용 중지하면 비고 지정하면 다시 생김', async () => {
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']]);
  const { call, P } = t;
  try {
    const space = (await call('POST', '/api/spaces', { name: '디자인팀' }, P.b.token)).space.id;
    for (const k of ['a', 'c']) await call('POST', `/api/spaces/${space}/members`, { userId: P[k].id }, P.b.token);
    const row = async () => (await call('GET', '/api/org/spaces', null, P.b.token)).spaces.find((s) => s.id === space);
    assert.deepEqual((await row()).admins, ['나래']);
    // 나래를 관리자로 정하고 가온은 관리자에서 빠짐 → 나래가 유일한 관리자
    await call('PATCH', `/api/spaces/${space}/members/${P.c.id}`, { isAdmin: true }, P.b.token);
    await call('PATCH', `/api/spaces/${space}/members/${P.b.id}`, { isAdmin: false }, P.b.token);
    assert.deepEqual((await row()).admins, ['다온']);
    // 나래를 사용 중지하면 관리자가 없어짐(이름 목록 admins 와 같은 규칙)
    await call('POST', `/api/admin/users/${P.c.id}`, { status: 'disabled' }, P.a.token);
    assert.deepEqual((await row()).admins, []);
    // 서버 관리자가 구성원 가운데 한 사람(다온)을 관리자로 지정
    const r = await call('PATCH', `/api/spaces/${space}/members/${P.a.id}`, { isAdmin: true }, P.b.token);
    assert.ok(r.members.some((m) => m.id === P.a.id && m.spaceAdmin));
    assert.deepEqual((await row()).admins, ['가온']);
  } finally { await t.stop(); }
});
