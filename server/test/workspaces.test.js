// 작업 공간 서버 줄(docs/features.md "작업 공간"): sealed 만 저장(평문은 있음·상태·플랫폼), 주인만 읽고 씀(다른 사람 줄이 보이지 않음),
// 구성원이 아니면 거절, 판 번호 409, 앞머리 확인, 저절로 생기지 않음(대화·봇 호출로는 줄이 없음), workspace.changed 는 내 연결에만, 나가면·지우면 줄도 지움, 기능 표시.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';
import { generateKeyPair, generateSignKeyPair } from './support/e2ee.mjs';

let srv, base, call, raw;
const T = {};
const ID = {};
let room, other;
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
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료'], ['third', '삼구성']]) {
    await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  }
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  // 회사의 최초 신청자(이동료)는 앱 관리자가 승인하면 회사 관리자가 되고, 그 뒤의 사람은 회사 관리자가 승인해요
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.filter((u) => u.status === 'pending');
  const first = pending.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${first.id}`, { status: 'active', orgAdmin: true }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  const third = pending.find((u) => u.email === 'third@example.com');
  assert.equal((await raw('PATCH', `/api/org/users/${third.id}`, { status: 'active', spaceKeys: [] }, T.peer)).status, 200);
  T.third = (await call('POST', '/api/login', { email: 'third@example.com', password: 'password-third-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '작업 공간 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }, { userId: ID.third }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  other = (await call('POST', '/api/rooms', { title: '다른 대화', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${other}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${other}/join`, { ai: 'codex', role: '기획' }, T.peer);
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

const sealed = (rev, fill = 'A') => `s1.ws.${rev}.v1.${fill.repeat(43)}.${fill.repeat(16)}.${fill.repeat(64)}.v1.${fill.repeat(16)}.${fill.repeat(80)}`;
const path = (r = room) => `/api/rooms/${r}/workspace`;

test('기능 표시와 저절로 생기지 않음: 대화를 만들고 글을 써도 작업 공간 줄이 없음', async () => {
  const meInfo = await call('GET', '/api/me', null, T.me);
  assert.equal(meInfo.features?.workspaces ?? meInfo.user?.features?.workspaces, true);
  await call('POST', `/api/rooms/${room}/messages`, { body: 'x' }, T.me).catch(() => {});
  assert.deepEqual(await call('GET', path(), null, T.me), { status: 200, exists: false, rev: 0 });
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_workspaces').get().n, 0);
});

test('sealed 만 저장하고 주인만 씀: 판 번호·409·앞머리·상태·플랫폼 확인, 다른 사람에게 보이지 않음, 알림은 내 연결에만', async () => {
  const mine = await openSocket(WebSocket, base, T.me);
  const theirs = await openSocket(WebSocket, base, T.peer);
  sockets.push(mine, theirs);
  const got = { me: [], peer: [] };
  mine.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'workspace.changed') got.me.push(x); });
  theirs.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'workspace.changed') got.peer.push(x); });
  const put1 = await call('PUT', path(), { baseRev: 0, state: 'working', platform: 'kiro', sealed: sealed(1) }, T.me);
  assert.equal(put1.status, 200, JSON.stringify(put1.error));
  assert.equal(put1.rev, 1);
  const row = srv.db.prepare('SELECT * FROM room_workspaces WHERE room_id = ? AND user_id = ?').get(room, ID.me);
  assert.deepEqual([row.state, row.platform, row.rev, row.sealed], ['working', 'kiro', 1, sealed(1)]);
  assert.deepEqual(Object.keys(row).sort(), ['platform', 'rev', 'room_id', 'sealed', 'state', 'updated_at', 'user_id'], '경로·브랜치·세션 칸이 없음');
  // 평문 경로·이름을 넣어도 받지 않음(잠근 값만)
  for (const bad of ['/Users/me/repo', 's1.botmem.2.x.x.x.x.x.x.x', sealed(1), `s1.ws.2.${'A'.repeat(17000)}`, 42]) {
    assert.equal((await call('PUT', path(), { baseRev: 1, state: 'idle', platform: 'kiro', sealed: bad }, T.me)).error.code, 'bad_sealed', String(bad).slice(0, 30));
  }
  assert.equal((await call('PUT', path(), { baseRev: 1, state: 'sleeping', platform: 'kiro', sealed: sealed(2) }, T.me)).error.code, 'bad_state');
  assert.equal((await call('PUT', path(), { baseRev: 1, state: 'idle', platform: '../x', sealed: sealed(2) }, T.me)).error.code, 'bad_platform');
  assert.equal((await call('PUT', path(), { baseRev: -1, state: 'idle', platform: 'kiro', sealed: sealed(0) }, T.me)).error.code, 'bad_rev');
  const stale = await call('PUT', path(), { baseRev: 0, state: 'idle', platform: 'kiro', sealed: sealed(1, 'B') }, T.me);
  assert.equal(stale.status, 409);
  assert.equal(stale.error.code, 'stale');
  assert.equal(stale.error.detail.rev, 1);
  assert.equal((await call('PUT', path(), { baseRev: 1, state: 'idle', platform: 'claude', sealed: sealed(2) }, T.me)).rev, 2);
  // 다른 사람은 내 줄을 읽지 못하고(자기 줄만), 자기 줄은 따로
  assert.deepEqual(await call('GET', path(), null, T.peer), { status: 200, exists: false, rev: 0 });
  assert.equal((await call('PUT', path(), { baseRev: 0, state: 'idle', platform: 'codex', sealed: sealed(1, 'C') }, T.peer)).rev, 1);
  const mineNow = await call('GET', path(), null, T.me);
  assert.deepEqual([mineNow.exists, mineNow.rev, mineNow.platform, mineNow.sealed], [true, 2, 'claude', sealed(2)]);
  for (let n = 0; n < 50 && got.me.length < 2; n++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(got.me.map((x) => [x.roomId, x.rev, x.state]), [[room, 1, 'working'], [room, 2, 'idle']]);
  assert.ok(got.me.every((x) => x.sealed === undefined), '알림에 잠긴 값을 싣지 않음');
  assert.ok(got.peer.every((x) => x.rev === 1 && x.platform === 'codex'), '다른 사람 연결에는 내 알림이 가지 않음');
});

test('구성원이 아니면 거절, 없는 대화는 404, 서비스 봇 거절', async () => {
  const solo = (await call('POST', '/api/rooms', { title: '혼자', visibility: 'private', ai: 'claude' }, T.me)).room.id;
  await call('POST', `/api/rooms/${solo}/join`, { ai: 'claude', role: '개발' }, T.me);
  for (const [m, b] of [['GET', null], ['PUT', { baseRev: 0, state: 'idle', platform: 'kiro', sealed: sealed(1) }], ['DELETE', null]]) {
    const r = await call(m, path(solo), b, T.third);
    assert.ok([403, 404].includes(r.status), `${m} ${r.status}`);
  }
  assert.equal((await call('GET', path(999999), null, T.me)).status, 404);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_workspaces WHERE room_id = ?').get(solo).n, 0);
});

test('닫기(DELETE)는 내 줄만 지우고 알림, 대화에서 나가면 그 사람 줄도 지움', async () => {
  assert.equal((await call('PUT', path(other), { baseRev: 0, state: 'idle', platform: 'kiro', sealed: sealed(1) }, T.me)).status, 200);
  assert.equal((await call('PUT', path(other), { baseRev: 0, state: 'idle', platform: 'kiro', sealed: sealed(1) }, T.peer)).status, 200);
  assert.deepEqual(await call('DELETE', path(other), null, T.me), { status: 200, deleted: true });
  assert.deepEqual(await call('DELETE', path(other), null, T.me), { status: 200, deleted: false });
  assert.equal((await call('GET', path(other), null, T.peer)).exists, true);
  const left = await call('POST', `/api/rooms/${other}/leave`, {}, T.peer);
  if (left.status === 200) assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_workspaces WHERE room_id = ? AND user_id = ?').get(other, ID.peer).n, 0);
  else assert.fail(`나가기 실패 ${left.status} ${JSON.stringify(left.error)}`);
});

test('내 작업 공간 줄 목록(GET /api/me/workspaces): 구성원인 대화의 내 줄만, 다른 사람 줄은 없음', async () => {
  const mine = await call('GET', '/api/me/workspaces', null, T.me);
  assert.equal(mine.status, 200);
  assert.ok(mine.rows.every((r) => Number.isSafeInteger(r.roomId) && typeof r.sealed === 'string' && r.rev >= 1));
  assert.deepEqual(mine.rows.map((r) => r.roomId).sort(), srv.db.prepare('SELECT room_id FROM room_workspaces WHERE user_id = ? ORDER BY room_id').all(ID.me).map((r) => r.room_id).sort());
  const peer = await call('GET', '/api/me/workspaces', null, T.peer);
  assert.ok(peer.rows.every((r) => srv.db.prepare('SELECT 1 FROM room_workspaces WHERE room_id = ? AND user_id = ?').get(r.roomId, ID.peer)));
});

test('빈도 제한: 지우기(DELETE)도 쓰기(PUT)와 같은 규칙을 함께 써요', async () => {
  const s2 = createRoomServer({ rateLimit: true, allowedDomain: 'example.com' });
  await new Promise((r) => s2.server.listen(0, '127.0.0.1', r));
  try {
    const b2 = `http://127.0.0.1:${s2.server.address().port}`;
    const raw2 = async (method, p, body, token) => {
      const res = await fetch(b2 + p, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, ...(await res.json()) };
    };
    const c2 = appClient(raw2);
    await c2('POST', '/api/signup', { email: 'rl@example.com', name: '빈도', password: 'password-rl-1' });
    const tok = (await c2('POST', '/api/login', { email: 'rl@example.com', password: 'password-rl-1' })).token;
    const r2 = (await c2('POST', '/api/rooms', { title: '빈도', visibility: 'private', ai: 'claude' }, tok)).room.id;
    await c2('POST', `/api/rooms/${r2}/join`, { ai: 'claude', role: '개발' }, tok);
    let last = null;
    for (let i = 0; i < 241; i += 1) last = await c2('DELETE', `/api/rooms/${r2}/workspace`, null, tok);
    assert.equal(last.status, 429);
    assert.equal((await c2('PUT', `/api/rooms/${r2}/workspace`, { baseRev: 0, state: 'idle', platform: 'kiro', sealed: sealed(1) }, tok)).status, 429, 'PUT 과 같은 몫');
  } finally { s2.close(); }
});

test('상태 waiting(3a-2: 승인·확인 카드·[시작] 대기)을 받아 평문 상태로 두고, 모르는 상태는 거절', async () => {
  await call('DELETE', path(other), null, T.me).catch(() => {});
  const cur = await call('GET', path(other), null, T.me);
  const put = await call('PUT', path(other), { baseRev: cur.rev || 0, state: 'waiting', platform: 'kiro', sealed: sealed((cur.rev || 0) + 1) }, T.me);
  assert.equal(put.status, 200);
  const row = await call('GET', path(other), null, T.me);
  assert.deepEqual([row.exists, row.state], [true, 'waiting']);
  const bad = await raw('PUT', path(other), { baseRev: row.rev, state: 'sleeping', platform: 'kiro', sealed: sealed(row.rev + 1) }, T.me);
  assert.equal(bad.status, 400);
  assert.equal((await call('GET', path(other), null, T.me)).state, 'waiting', '거절한 값으로 바뀌지 않음');
  await call('DELETE', path(other), null, T.me);
});
