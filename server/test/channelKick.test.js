// 채널 관리자가 구성원 내보내기(DELETE /api/rooms/:id/members/:userId).
//   · 채널 관리자(만든 사람·공간 관리자·서버 관리자·회사 관리자)이면서 그 채널의 구성원이어야 해요. 일반 구성원은 403.
//   · 자기 자신(나가기를 써요)·채널을 만든 사람·구성원이 아닌 사람은 거절, 1:1 대화·보관된 채널도 거절.
//   · 빠진 사람은 구성원이 아니고, 그 사람의 앱과 채널에 member.changed(removed)가 가고, 그 사람 몫의 열쇠 줄이 지워져요.
//   · 채널에는 "내보냈어요" 안내 줄(meta.event member_removed, by)이 남고, 감사 기록에 남아요.
//   · 방 스냅숏의 canManageMembers 로 화면이 관리자에게만 [내보내기]를 보여요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { appClient, fileTransport, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-kick-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '', publicEmailDomains: ['example.com'] }) // 공용 메일: 서버 관리자가 바로 승인(회사 관리자 없음);
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token, lang = '') {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(lang ? { 'Content-Language': lang } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base), store: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ws = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); s.events.push(m); if (m.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: Number(PROTO) })));
});
const kick = (roomId, userId, who) => call('DELETE', `/api/rooms/${roomId}/members/${userId}`, null, P[who].token);
const snap = (roomId, who) => call('GET', `/api/rooms/${roomId}?limit=5`, null, P[who].token);
const memberIds = (roomId) => srv.db.prepare('SELECT user_id FROM members WHERE room_id = ? ORDER BY user_id').all(roomId).map((r) => r.user_id);

const P = {};
const T = {};

test('준비: 서버 관리자(가온)와 일반 사용자 셋, 다솜이 만든 비공개 채널과 1:1 대화', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜'], ['d', '라온']]) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (key !== 'a') {
      const id = (await call('GET', '/api/admin/users', null, P.a.token)).users.find((u) => u.email === `${key}@example.com`).id;
      const ok = await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: false }, P.a.token);
      assert.equal(ok.status, 200, JSON.stringify(ok));
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  T.room = (await call('POST', '/api/rooms', { title: '배포 준비', visibility: 'private', ai: 'none', invite: [{ userId: P.a.id }, { userId: P.b.id }, { userId: P.d.id }] }, P.c.token)).room.id;
  for (const k of ['a', 'b', 'd']) await call('POST', `/api/rooms/${T.room}/join`, { ai: 'none' }, P[k].token);
  T.dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
  await call.syncAll();
  assert.deepEqual(memberIds(T.room), [P.a.id, P.b.id, P.c.id, P.d.id].sort((x, y) => x - y));
});

test('스냅숏: 만든 사람·서버 관리자에게만 canManageMembers, 1:1 대화는 늘 false', async () => {
  assert.equal((await snap(T.room, 'c')).canManageMembers, true); // 만든 사람
  assert.equal((await snap(T.room, 'a')).canManageMembers, true); // 서버 관리자(전체 워크스페이스)
  assert.equal((await snap(T.room, 'b')).canManageMembers, false);
  assert.equal((await snap(T.room, 'd')).canManageMembers, false);
  assert.equal((await snap(T.dm, 'a')).canManageMembers, false);
});

test('거절: 일반 구성원 403, 자기 자신·만든 사람·구성원 아닌 사람, 1:1 대화', async () => {
  const normal = await kick(T.room, P.b.id, 'd');
  assert.deepEqual([normal.status, normal.error.code], [403, 'not_room_manager']);
  assert.match(normal.error.message, /관리자/);
  const self = await kick(T.room, P.c.id, 'c');
  assert.deepEqual([self.status, self.error.code], [400, 'kick_self']);
  const creator = await kick(T.room, P.c.id, 'a');
  assert.deepEqual([creator.status, creator.error.code], [403, 'kick_creator']);
  const stranger = await kick(T.room, 99999, 'c');
  assert.deepEqual([stranger.status, stranger.error.code], [404, 'not_room_member']);
  const dm = await kick(T.dm, P.b.id, 'a');
  assert.deepEqual([dm.status, dm.error.code], [400, 'dm_room']);
  // 채널의 구성원이 아닌 사람은 관리자라도 안 돼요(다른 채널의 구성원 목록을 보지 않음)
  const outside = (await call('POST', '/api/rooms', { title: '혼자 채널', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }] }, P.b.token)).room.id;
  await call('POST', `/api/rooms/${outside}/join`, { ai: 'none' }, P.b.token);
  assert.equal((await kick(outside, P.b.id, 'a')).status, 403);
  // 영어로 부르면 영어 까닭(사전 errors.not_room_manager)
  const en = await rawCall('DELETE', `/api/rooms/${T.room}/members/${P.b.id}`, null, P.d.token, 'en');
  assert.equal(en.error.message, 'Only the channel creator or an admin can remove members.');
  assert.deepEqual(memberIds(T.room), [P.a.id, P.b.id, P.c.id, P.d.id].sort((x, y) => x - y)); // 아무도 빠지지 않음
});

test('내보내기: 빠진 사람은 구성원이 아니고, 알림(removed)·안내 줄·감사 기록·열쇠 줄 정리', async () => {
  assert.ok(srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(T.room, P.d.id).n > 0); // 내보내기 전에는 라온 몫의 열쇠 줄이 있음
  const sD = await ws(P.d.token);
  const sB = await ws(P.b.token);
  const out = await kick(T.room, P.d.id, 'c');
  assert.equal(out.status, 200);
  assert.deepEqual(out.members.map((m) => m.userId).sort((x, y) => x - y), [P.a.id, P.b.id, P.c.id].sort((x, y) => x - y));
  await wait(60);
  // 빠진 사람과 남은 사람 모두 member.changed(left·removed)를 받음
  const changed = (s) => s.events.find((e) => e.type === 'event' && e.event === 'member.changed' && e.roomId === T.room && e.data?.left === P.d.id);
  assert.deepEqual(changed(sD).data, { left: P.d.id, memberCount: 3, removed: true });
  assert.deepEqual(changed(sB).data, { left: P.d.id, memberCount: 3, removed: true });
  assert.ok(sD.events.some((e) => e.type === 'rooms.changed'));
  sD.close();
  sB.close();
  // 빠진 사람은 구성원이 아니고 목록에서도 빠짐
  assert.ok(!memberIds(T.room).includes(P.d.id));
  assert.equal((await call('GET', '/api/rooms', null, P.d.token)).rooms.some((r) => r.id === T.room), false);
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages`, { body: '아직 있나요?' }, P.d.token)).status, 404); // 구성원이 아닌 사람에게는 채널이 없는 것과 같은 답
  // 그 사람 몫의 열쇠 줄은 지워지고 방은 새 열쇠가 필요하다고 표시(다음 글부터 새 열쇠)
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(T.room, P.d.id).n, 0);
  // 안내 줄: 글쓴이는 빠진 사람, 내보낸 사람은 meta.by
  const line = srv.db.prepare("SELECT author_id, body, meta FROM messages WHERE room_id = ? AND kind = 'system' ORDER BY id DESC LIMIT 1").get(T.room);
  assert.equal(line.author_id, P.d.id);
  assert.deepEqual(JSON.parse(line.meta), { event: 'member_removed', by: { id: P.c.id, name: '다솜' } });
  // 감사 기록
  const audit = srv.db.prepare("SELECT actor_id, target_id, detail FROM audit WHERE action = 'room.member_remove'").all().map((r) => ({ ...r }));
  assert.deepEqual(audit, [{ actor_id: P.c.id, target_id: P.d.id, detail: '배포 준비' }]);
  // 다시 내보내면 이미 구성원이 아님
  assert.equal((await kick(T.room, P.d.id, 'c')).error.code, 'not_room_member');
});

test('서버 관리자도 내보낼 수 있고, 보관된 채널에서는 안 됨', async () => {
  assert.equal((await kick(T.room, P.b.id, 'a')).status, 200);
  assert.deepEqual(memberIds(T.room), [P.a.id, P.c.id].sort((x, y) => x - y));
  // 다시 초대해 둔 뒤 보관하면 내보낼 수 없음(스냅숏의 canManageMembers 도 false)
  await call('POST', `/api/rooms/${T.room}/members`, { userId: P.b.id }, P.c.token);
  await call.syncAll();
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { archived: true }, P.c.token)).status, 200);
  assert.equal((await snap(T.room, 'c')).canManageMembers, false);
  const archived = await kick(T.room, P.b.id, 'c');
  assert.deepEqual([archived.status, archived.error.code], [409, 'archived']);
});
