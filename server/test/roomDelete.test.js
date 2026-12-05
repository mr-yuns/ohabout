// 방 삭제(docs/features.md "여러 사람이 함께 쓸 때").
//   · 마지막 구성원은 방을 나갈 수 없습니다(공개·비공개·보관된 방 모두 409 last_member, 1:1 대화 제외). 나가기가 경고 없이 삭제가 되지 않게, 삭제는 DELETE 로만 합니다.
//   · DELETE /api/rooms/:id 는 그 방의 구성원이 나 혼자일 때만 됩니다. 보관된 방도 지울 수 있고, 1:1 대화는 지울 수 없습니다.
//   · 삭제는 방과 방에 딸린 모든 줄, 디스크의 첨부를 지웁니다. 다른 방의 줄은 그대로입니다.
//   · 그 방의 구성원(지운 사람)에게 rooms.changed 의 removed(deleted: true)로 알리고 mine 을 붙입니다. 구성원이 아닌 사람에게는 알리지 않습니다.
//   · 구성원이 한 명도 없는 방(예전 자료)은 누구의 목록에도 없고, 서버를 켤 때의 정리(purgeEmpty)가 지웁니다(자세한 시험은 inviteOnly.test.js).
//   · 누가 지웠든 감사 기록에 남깁니다.
//   · 올리던 첨부가 방 삭제와 겹치면 서버 디스크에 파일을 남기지 않고 404 로 거절합니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { appClient, fileTransport, openSocket, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-roomdelete-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const count = (sql, ...args) => srv.db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get(...args).n;
const listed = async (who, roomId, archived = false) => (await call('GET', `/api/rooms${archived ? '?archived=1' : ''}`, null, P[who].token)).rooms.some((r) => r.id === roomId);
const newRoom = async (who, title, visibility, invite = []) => {
  const id = (await call('POST', '/api/rooms', { title, visibility, ai: 'none', invite: invite.map((k) => ({ userId: P[k].id })) }, P[who].token)).room.id;
  for (const k of invite) await call('POST', `/api/rooms/${id}/join`, { ai: 'none' }, P[k].token);
  return id;
};
const removedEvents = (socket, roomId) => socket.events.filter((e) => e.type === 'rooms.changed' && e.removed === roomId);

// 방을 가리키는 표와, 그 방의 줄을 세는 조건
const MSG = 'SELECT id FROM messages WHERE room_id = ?';
const ROOM_TABLES = {
  rooms: 'rooms WHERE id = ?',
  members: 'members WHERE room_id = ?',
  messages: 'messages WHERE room_id = ?',
  artifacts: 'artifacts WHERE room_id = ?',
  tasks: 'tasks WHERE room_id = ?',
  stage_passes: 'stage_passes WHERE room_id = ?',
  decisions: 'decisions WHERE room_id = ?',
  files: 'files WHERE room_id = ?',
  pins: 'pins WHERE room_id = ?',
  room_prefs: 'room_prefs WHERE room_id = ?',
  room_keys: 'room_keys WHERE room_id = ?',
  key_requests: "key_requests WHERE kind = 'room' AND target_id = ?",
  reactions: `reactions WHERE message_id IN (${MSG})`,
  receipts: `receipts WHERE message_id IN (${MSG})`,
  thread_reads: `thread_reads WHERE thread_id IN (${MSG})`,
};
const rowsOf = (roomId) => Object.fromEntries(Object.entries(ROOM_TABLES).map(([name, where]) => [name, count(where, roomId)]));
// 방에 딸린 표마다 한 줄 이상 있게 채웁니다. 글과 첨부는 API 로, 나머지는 DB 에 바로 넣습니다(표마다 올리는 길이 달라 시험을 짧게).
async function fillRoom(roomId, who) {
  const me = P[who];
  const file = await call.content(me.token).uploadFile(roomId, Buffer.from('첨부 내용'), { name: 'a.txt', mime: 'text/plain' });
  const m = (await call('POST', `/api/rooms/${roomId}/messages`, { body: '첨부가 있는 글', files: [file.id] }, me.token)).messages[0];
  const t = new Date().toISOString();
  const run = (sql, ...args) => srv.db.prepare(sql).run(...args);
  run('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)', m.id, me.id, '👍', t);
  run('INSERT OR REPLACE INTO pins (message_id, room_id, pinned_by, created_at) VALUES (?, ?, ?, ?)', m.id, roomId, me.id, t);
  run('INSERT OR REPLACE INTO receipts (message_id, user_id, body_rev, created_at) VALUES (?, ?, 0, ?)', m.id, me.id, t);
  run('INSERT OR REPLACE INTO thread_reads (user_id, thread_id, last_read_id) VALUES (?, ?, ?)', me.id, m.id, m.id);
  run('INSERT OR REPLACE INTO room_prefs (user_id, room_id, favorite, muted) VALUES (?, ?, 1, 0)', me.id, roomId);
  run("INSERT INTO artifacts (room_id, body, key_version, updated_by, updated_at) VALUES (?, 'x', 1, ?, ?)", roomId, me.id, t);
  run("INSERT INTO tasks (room_id, stage_id, owner_id, body, key_version, created_at, updated_at) VALUES (?, 's1', ?, 'x', 1, ?, ?)", roomId, me.id, t, t);
  run("INSERT INTO stage_passes (room_id, stage_id, user_id, body, key_version, created_at) VALUES (?, 's1', ?, 'x', 1, ?)", roomId, me.id, t);
  run("INSERT INTO decisions (room_id, request_id, body, key_version, outcome, decided_by, created_at) VALUES (?, ?, '', 0, 'closed', ?, ?)", roomId, m.id, me.id, t);
  run("INSERT OR IGNORE INTO key_requests (kind, target_id, user_id, review, created_at) VALUES ('room', ?, ?, 0, ?)", roomId, me.id, t);
  if (!count('room_keys WHERE room_id = ?', roomId)) run("INSERT INTO room_keys (room_id, version, user_id, wrapped, created_by, sig, created_at) VALUES (?, 1, ?, 'w', ?, 's', ?)", roomId, me.id, me.id, t);
  return { file, path: join(dir, 'files', String(roomId), file.id) };
}

const P = {};

test('준비: 세 사람(가온은 서버 관리자)', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜']]) {
    const email = `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
    if (key === 'b') assert.equal((await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, P.a.token)).status, 200);
    if (key === 'c') assert.equal((await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, P.b.token)).status, 200);
    const out = await call('POST', '/api/login', { email, password: 'password-test-1' });
    assert.equal(out.status, 200, out.error?.message);
    P[key] = { id: out.user.id, token: out.token };
  }
});

test('DELETE: 구성원이 나 혼자일 때만, 구성원만, 1:1 대화는 안 됨', async () => {
  const room = await newRoom('b', '둘이 있는 방', 'private', ['c']);
  const refused = await rawCall('DELETE', `/api/rooms/${room}`, null, P.b.token);
  assert.deepEqual([refused.status, refused.error.code, refused.error.message], [409, 'has_members', '다른 구성원이 있는 채널은 삭제할 수 없어요.']);
  assert.equal((await rawCall('DELETE', `/api/rooms/${room}`, null, P.a.token)).status, 403); // 구성원이 아님
  // 한 사람이 나가도(마지막이 아님) 방은 남고, 혼자 남은 사람은 지울 수 있음
  assert.deepEqual(await rawCall('POST', `/api/rooms/${room}/leave`, {}, P.c.token), { status: 200, ok: true });
  assert.equal(count('rooms WHERE id = ?', room), 1);
  assert.deepEqual(await rawCall('DELETE', `/api/rooms/${room}`, null, P.b.token), { status: 200, ok: true, deleted: true });
  assert.equal(count('rooms WHERE id = ?', room), 0);
  assert.equal((await rawCall('GET', `/api/rooms/${room}`, null, P.b.token)).status, 404);
  assert.equal((await rawCall('DELETE', `/api/rooms/${room}`, null, P.b.token)).status, 403); // 이미 없는 방

  const dm = (await call('POST', '/api/dm', { userId: P.c.id }, P.b.token)).room.id;
  const dmOut = await rawCall('DELETE', `/api/rooms/${dm}`, null, P.b.token);
  assert.deepEqual([dmOut.status, dmOut.error.code], [400, 'dm_room']);
  assert.equal(count('rooms WHERE id = ?', dm), 1);
});

test('삭제: 방에 딸린 표가 모두 비고 디스크의 첨부도 지워짐, 다른 방은 그대로', async () => {
  const room = await newRoom('b', '지울 방', 'private');
  const other = await newRoom('b', '남길 방', 'private');
  const gone = await fillRoom(room, 'b');
  const kept = await fillRoom(other, 'b');
  const before = rowsOf(room);
  for (const [name, n] of Object.entries(before)) assert.ok(n > 0, `${name} 표에 지울 방의 줄이 있어야 해요`);
  const otherBefore = rowsOf(other);
  assert.equal(existsSync(gone.path), true);

  assert.equal((await rawCall('DELETE', `/api/rooms/${room}`, null, P.b.token)).deleted, true);
  assert.deepEqual(rowsOf(room), Object.fromEntries(Object.keys(ROOM_TABLES).map((name) => [name, 0])));
  assert.equal(existsSync(gone.path), false);
  assert.equal(existsSync(join(dir, 'files', String(room))), false); // 그 방의 첨부 폴더
  assert.deepEqual(rowsOf(other), otherBefore);
  assert.equal(existsSync(kept.path), true);
  assert.equal(await listed('b', room), false);
  assert.equal(srv.db.prepare('PRAGMA foreign_key_check').all().length, 0);
});

test('마지막 구성원은 나갈 수 없음(공개·비공개·보관된 방): 방과 자료가 그대로이고, 삭제는 DELETE 로만', async () => {
  const LAST = [409, 'last_member', '마지막 구성원이라 나갈 수 없어요.'];
  const refuse = async (room, who) => {
    const out = await rawCall('POST', `/api/rooms/${room}/leave`, {}, P[who].token);
    return [out.status, out.error?.code, out.error?.message];
  };
  const priv = await newRoom('b', '혼자 쓰던 비공개 방', 'private');
  const filled = await fillRoom(priv, 'b');
  const rows = rowsOf(priv);
  assert.deepEqual(await refuse(priv, 'b'), LAST);
  assert.deepEqual(rowsOf(priv), rows); // 한 줄도 지워지지 않음
  assert.equal(existsSync(filled.path), true);
  assert.equal(await listed('b', priv), true);
  // 옛 앱이 공개로 만든 방도 같음: 다른 구성원이 나간 뒤 혼자 남은 사람도 나갈 수 없음(구성원이 아닌 사람의 목록에는 없음)
  const pub = await newRoom('b', '혼자 남은 공개 방', 'public', ['c']);
  assert.deepEqual(await rawCall('POST', `/api/rooms/${pub}/leave`, {}, P.c.token), { status: 200, ok: true });
  assert.deepEqual(await refuse(pub, 'b'), LAST);
  assert.deepEqual([await listed('a', pub), await listed('c', pub), await listed('b', pub)], [false, false, true]);
  // 보관된 방도 같음
  const arch = await newRoom('b', '보관한 방', 'private');
  await rawCall('PATCH', `/api/rooms/${arch}`, { archived: true }, P.b.token);
  assert.deepEqual(await refuse(arch, 'b'), LAST);
  assert.equal(count('rooms WHERE id = ?', arch), 1);
  for (const room of [priv, pub, arch]) assert.equal((await rawCall('DELETE', `/api/rooms/${room}`, null, P.b.token)).deleted, true);
});

test('삭제를 알림: 지운 사람(구성원)에게만 가고, 구성원이 아닌 사람·나간 사람에게는 가지 않음(옛 공개 방·보관된 방도)', async () => {
  const sa = await openSocket(WebSocket, base, P.a.token);
  const sb = await openSocket(WebSocket, base, P.b.token);
  const sc = await openSocket(WebSocket, base, P.c.token);
  try {
    const priv = await newRoom('b', '알림: 비공개 방', 'private');
    await fillRoom(priv, 'b');
    assert.deepEqual(await rawCall('DELETE', `/api/rooms/${priv}`, null, P.b.token), { status: 200, ok: true, deleted: true });
    assert.equal(Object.values(rowsOf(priv)).reduce((x, y) => x + y, 0), 0);
    // 옛 앱이 공개로 만든 방: 구성원이 아닌 사람은 보겠다고 해도(view) 목록에도 알림에도 없습니다.
    const pub = await newRoom('b', '알림: 공개 방', 'public', ['c']);
    sa.send(JSON.stringify({ type: 'view', roomId: pub }));
    await rawCall('POST', `/api/rooms/${pub}/leave`, {}, P.c.token);
    assert.equal(await listed('a', pub), false);
    // 스스로 다시 들어올 수 없고, 구성원이 다시 초대해 그사이 누가 들어와 있으면 삭제를 거절합니다.
    assert.equal((await rawCall('POST', `/api/rooms/${pub}/join`, { ai: 'none' }, P.c.token)).error.code, 'invite_only');
    await rawCall('POST', `/api/rooms/${pub}/members`, { userId: P.c.id }, P.b.token);
    assert.equal((await rawCall('DELETE', `/api/rooms/${pub}`, null, P.b.token)).error.code, 'has_members');
    await rawCall('POST', `/api/rooms/${pub}/leave`, {}, P.c.token);
    assert.deepEqual(await rawCall('DELETE', `/api/rooms/${pub}`, null, P.b.token), { status: 200, ok: true, deleted: true });
    assert.equal(await listed('a', pub), false);
    const arch = await newRoom('b', '알림: 보관한 방', 'private');
    await rawCall('PATCH', `/api/rooms/${arch}`, { archived: true }, P.b.token);
    assert.equal((await rawCall('DELETE', `/api/rooms/${arch}`, null, P.b.token)).deleted, true);
    assert.equal(await listed('b', arch, true), false);
    await wait(80);
    assert.deepEqual(removedEvents(sb, priv), [{ type: 'rooms.changed', removed: priv, deleted: true, mine: true }]);
    assert.deepEqual([removedEvents(sa, priv), removedEvents(sc, priv)], [[], []]);
    assert.deepEqual(removedEvents(sb, pub), [{ type: 'rooms.changed', removed: pub, deleted: true, mine: true }]);
    for (const s of [sa, sc]) assert.deepEqual(removedEvents(s, pub), []);
    assert.deepEqual(sa.events.filter((e) => e.roomId === pub || e.room?.id === pub), []);
    assert.deepEqual(removedEvents(sb, arch), [{ type: 'rooms.changed', removed: arch, deleted: true, mine: true }]);
  } finally {
    for (const s of [sa, sb, sc]) s.close();
  }
});

test('감사 기록: 누가 지웠든 남김(서버 관리자가 아닌 구성원도)', async () => {
  const before = count("audit WHERE action = 'room.delete'");
  const room = await newRoom('b', '나래가 지운 방', 'private');
  await rawCall('DELETE', `/api/rooms/${room}`, null, P.b.token);
  const row = srv.db.prepare("SELECT * FROM audit WHERE action = 'room.delete' ORDER BY id DESC").get();
  assert.deepEqual([count("audit WHERE action = 'room.delete'"), row.actor_id, row.detail], [before + 1, P.b.id, '나래가 지운 방']);
  const mine = await newRoom('a', '관리자의 방', 'private');
  await rawCall('DELETE', `/api/rooms/${mine}`, null, P.a.token);
  assert.equal(count("audit WHERE action = 'room.delete'"), before + 2);
  const shown = (await call('GET', '/api/admin/audit', null, P.a.token)).entries.filter((x) => x.action === 'room.delete').map((x) => x.text);
  assert.ok(shown.some((t) => /^가온 님이 ‘.+’ 워크스페이스의 채널 ‘관리자의 방’을 삭제했어요\.$/.test(t)));
  assert.ok(shown.some((t) => /^나래 님이 ‘.+’ 워크스페이스의 채널 ‘나래가 지운 방’을 삭제했어요\.$/.test(t)));
  // 거절된 나가기·삭제는 남기지 않음
  const kept = await newRoom('b', '남는 방', 'private');
  await rawCall('POST', `/api/rooms/${kept}/leave`, {}, P.b.token);
  assert.equal(count("audit WHERE action = 'room.delete'"), before + 2);
});

test('구성원이 없는 방(예전 자료): 누구의 목록에도 없고 다시 들어갈 길도 없으며, 서버를 켤 때의 정리가 방과 자료를 지움', async () => {
  const pub = await newRoom('b', '아무도 없는 방', 'public');
  const filled = await fillRoom(pub, 'b');
  const kept = await newRoom('b', '구성원이 있는 방', 'private');
  // 예전 서버에서 모두 나가 구성원이 0명이 된 방을 흉내 냅니다(지금은 마지막 구성원이 나갈 수 없음).
  srv.db.prepare('DELETE FROM members WHERE room_id = ?').run(pub);
  for (const who of ['a', 'b', 'c']) {
    assert.equal(await listed(who, pub), false);
    assert.equal((await rawCall('POST', `/api/rooms/${pub}/join`, { ai: 'none' }, P[who].token)).error.code, 'invite_only');
    assert.equal((await rawCall('GET', `/api/rooms/${pub}`, null, P[who].token)).status, 404);
  }
  const messages = count('messages WHERE room_id = ?', pub);
  assert.ok(messages > 0);
  // 서버를 켤 때 하는 정리(createRoomServer 가 한 번 부름): 방·딸린 줄·디스크의 첨부를 모두 지우고 개수만 돌려줌
  assert.deepEqual(srv.purgeEmpty(), { rooms: 1, messages, failed: 0 });
  assert.equal(Object.values(rowsOf(pub)).reduce((x, y) => x + y, 0), 0);
  assert.equal(existsSync(filled.path), false);
  assert.equal(count('rooms WHERE id = ?', kept), 1);
  assert.deepEqual(srv.purgeEmpty(), { rooms: 0, messages: 0, failed: 0 });
});

test('올리던 첨부가 방 삭제와 겹침: 404 로 거절하고 서버 디스크에 파일을 남기지 않음', async () => {
  const room = await newRoom('b', '올리는 중에 지운 방', 'private');
  const port = srv.server.address().port;
  // 느린 올리기: 본문의 앞부분만 보내고 멈춘 사이에 방을 삭제합니다.
  const req = http.request({
    host: '127.0.0.1', port, method: 'POST', path: `/api/rooms/${room}/files`,
    headers: { Authorization: `Bearer ${P.b.token}`, 'Content-Type': 'application/octet-stream', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, 'Content-Length': 2000 },
  });
  const done = new Promise((resolve, reject) => {
    req.on('error', reject);
    req.on('response', (res) => { let text = ''; res.on('data', (c) => (text += c)); res.on('end', () => resolve({ status: res.statusCode, ...JSON.parse(text) })); });
  });
  req.write(Buffer.alloc(1000, 1));
  await wait(150);
  assert.equal((await rawCall('DELETE', `/api/rooms/${room}`, null, P.b.token)).deleted, true);
  req.end(Buffer.alloc(1000, 2));
  const out = await done;
  assert.deepEqual([out.status, out.error.code], [404, 'no_room']);
  assert.equal(existsSync(join(dir, 'files', String(room))), false);
  assert.equal(count('files WHERE room_id = ?', room), 0);
  assert.deepEqual(readdirSync(join(dir, 'files', '.tmp')).filter((n) => n.endsWith('.part')), []); // 받던 임시 파일도 남지 않음
  // 다른 방의 올리기는 그대로 됨
  const other = await newRoom('b', '올리기가 되는 방', 'private');
  const file = await call.content(P.b.token).uploadFile(other, Buffer.from('내용'), { name: 'a.txt', mime: 'text/plain' });
  assert.equal(existsSync(join(dir, 'files', String(other), file.id)), true);
});

test('올리는 사이에 방에서 나갔으면 거절하고 파일을 남기지 않음', async () => {
  const room = await newRoom('b', '올리는 중에 나간 방', 'private', ['c']);
  const port = srv.server.address().port;
  const req = http.request({
    host: '127.0.0.1', port, method: 'POST', path: `/api/rooms/${room}/files`,
    headers: { Authorization: `Bearer ${P.c.token}`, 'Content-Type': 'application/octet-stream', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, 'Content-Length': 2000 },
  });
  const done = new Promise((resolve, reject) => {
    req.on('error', reject);
    req.on('response', (res) => { let text = ''; res.on('data', (c) => (text += c)); res.on('end', () => resolve({ status: res.statusCode, ...JSON.parse(text) })); });
  });
  req.write(Buffer.alloc(1000, 1));
  await wait(150);
  await rawCall('POST', `/api/rooms/${room}/leave`, {}, P.c.token);
  req.end(Buffer.alloc(1000, 2));
  const out = await done;
  assert.ok(out.status >= 400 && out.status < 500, `4xx 여야 해요: ${out.status}`);
  assert.equal(count('files WHERE room_id = ?', room), 0);
  assert.equal(existsSync(join(dir, 'files', String(room))) ? readdirSync(join(dir, 'files', String(room))).length : 0, 0);
});

test('구성원이 들어오고 나갈 때 알림에 구성원 수를 실음(열어 두지 않은 방의 목록 줄도 맞추게)', async () => {
  const sb = await openSocket(WebSocket, base, P.b.token);
  try {
    const room = await newRoom('b', '구성원 수 알림', 'public');
    const counts = () => sb.events.filter((e) => e.type === 'event' && e.roomId === room && e.event === 'member.changed').map((e) => [e.data.left ?? e.data.member.userId, e.data.memberCount]);
    await rawCall('POST', `/api/rooms/${room}/members`, { userId: P.c.id }, P.b.token); // 초대받아 들어옴
    await rawCall('POST', `/api/rooms/${room}/join`, { ai: 'claude' }, P.c.token); // 역할·AI 만 바꿈: 수는 그대로
    await rawCall('POST', `/api/rooms/${room}/leave`, {}, P.c.token);
    await wait(80);
    assert.deepEqual(counts(), [[P.c.id, 2], [P.c.id, 2], [P.c.id, 1]]);
  } finally {
    sb.close();
  }
});
