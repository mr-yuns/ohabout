// 공개 채널(docs/features.md "여러 사람이 함께 쓸 때"): 채널을 만들 때 공개·비공개(기본)를 고릅니다.
//   · 공개 채널은 같은 워크스페이스 구성원이 둘러보기 목록에서 찾아 스스로 들어옵니다. 들어온 사람은 초대받은 사람과 같은 구성원이고,
//     메시지를 여는 데 필요한 것은 초대할 때처럼 이미 있는 구성원의 앱이 건넵니다(서버는 새 구성원의 앱에 알리기만 함).
//   · 비공개 채널은 초대받은 사람만: 목록에도 나오지 않고 스스로 들어갈 수도 없습니다.
//   · 열쇠는 어느 채널이든 구성원마다 잠급니다. 열쇠를 알려 주는 길은 공개 채널도 'private'(열쇠 구조)로 알려 옛 앱이 공간 열쇠를 쓰지 않게 합니다.
//   · 서버를 다시 켜도 새 공개 채널은 공개로 남습니다(옛 공개 방 전환은 공간 열쇠로 잠긴 방에만).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, fileTransport, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

const worlds = new Set();
afterEach(async () => { for (const w of worlds) await w.stop(); });

async function world() {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-public-'));
  const w = { dir, srv: null, base: '' };
  w.raw = async (method, path, body, token) => {
    const res = await fetch(w.base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...JSON.parse(await res.text()) };
  };
  w.start = async () => {
    w.srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
    await new Promise((r) => w.srv.server.listen(0, '127.0.0.1', r));
    w.base = `http://127.0.0.1:${w.srv.server.address().port}`;
  };
  const close = async () => {
    if (w.srv?.server.listening) await w.srv.close();
    if (w.srv?.db.isOpen) w.srv.db.close();
  };
  w.restart = async () => { await close(); await w.start(); };
  w.stop = async () => { await close(); rmSync(dir, { recursive: true, force: true }); worlds.delete(w); };
  worlds.add(w);
  await w.start();
  return w;
}

const PASSWORD = 'password-test-1';
// 첫 사람은 서버 관리자, 둘째는 회사 관리자(팀 워크스페이스를 만듦), 나머지는 회사 관리자가 승인합니다.
async function signUp(w, call, keys) {
  const P = {};
  for (const key of keys) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name: key.toUpperCase(), password: PASSWORD });
    const first = Object.values(P)[0];
    if (first) {
      const id = (await call('GET', '/api/admin/users', null, first.token)).users.find((u) => u.email === `${key}@example.com`).id;
      if (Object.keys(P).length === 1) await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, first.token);
      else assert.equal((await w.raw('PATCH', `/api/org/users/${id}`, { status: 'active' }, P[keys[1]].token)).status, 200);
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: PASSWORD });
    P[key] = { id: out.user.id, token: out.token };
  }
  await call.syncAll();
  return P;
}

// a: 서버 관리자, b: 팀 워크스페이스를 만든 회사 관리자, c: 팀 구성원, d: 팀에 없는 사람(전체 워크스페이스에만)
async function setup() {
  const w = await world();
  const call = appClient(w.raw, { files: fileTransport(() => w.base), approve: 'grant' });
  const P = await signUp(w, call, ['a', 'b', 'c', 'd']);
  const team = (await call('POST', '/api/spaces', { name: 'Team' }, P.b.token)).space;
  assert.ok(team);
  assert.equal((await call('POST', `/api/spaces/${team.id}/members`, { userId: P.c.id }, P.b.token)).status, 200);
  await call.syncAll();
  return { w, call, P, team };
}
const texts = async (call, room, who) => (await call('GET', `/api/rooms/${room}`, null, who.token)).messages.filter((m) => m.kind === 'chat').map((m) => m.body);
const say = async (call, room, who, body) => {
  const out = await call('POST', `/api/rooms/${room}/messages`, { body }, who.token);
  assert.equal(out.status, 200, JSON.stringify(out.error));
};

test('만들기: 기본은 비공개, 공개를 고를 수 있고 그 밖의 값은 거절', async () => {
  const { w, call, P, team } = await setup();
  const plain = await call('POST', '/api/rooms', { title: 'Default', spaceId: team.id, ai: 'none' }, P.b.token);
  assert.equal(plain.room.visibility, 'private');
  const pub = await call('POST', '/api/rooms', { title: 'Open', visibility: 'public', spaceId: team.id, ai: 'none' }, P.b.token);
  assert.equal(pub.room.visibility, 'public');
  const bad = await w.raw('POST', '/api/rooms', { title: 'Odd', visibility: 'everyone', spaceId: team.id, ai: 'none' }, P.b.token);
  assert.deepEqual([bad.status, bad.error.code], [400, 'bad_visibility']);
  // 목록 줄에도 공개 범위가 실림
  const row = (await call('GET', '/api/rooms', null, P.b.token)).rooms.find((r) => r.id === pub.room.id);
  assert.equal(row.visibility, 'public');
  // 열쇠를 알려 주는 길은 공개 채널도 'private'(열쇠 구조: 구성원마다)
  assert.equal((await call('GET', `/api/rooms/${pub.room.id}/keys/members`, null, P.b.token)).visibility, 'private');
  assert.ok((await call('GET', '/api/keys', null, P.b.token)).rooms.filter((r) => r.roomId === pub.room.id).every((r) => r.visibility === 'private'));
});

test('둘러보기와 들어가기: 공개 채널만 보이고 들어갈 수 있음, 비공개·다른 워크스페이스 사람은 거절, 들어온 사람은 구성원의 앱이 건넨 것으로 메시지를 읽음', async () => {
  const { w, call, P, team } = await setup();
  const priv = (await call('POST', '/api/rooms', { title: 'Secret', spaceId: team.id, ai: 'none' }, P.b.token)).room.id;
  const open = (await call('POST', '/api/rooms', { title: 'Open', description: 'For everyone', visibility: 'public', spaceId: team.id, ai: 'none' }, P.b.token)).room.id;
  await call.syncAll();
  await say(call, open, P.b, 'before join');

  // c: 팀 구성원이라 공개 채널만 보임(비공개는 없음)
  const list = (await call('GET', `/api/spaces/${team.id}/public-rooms`, null, P.c.token)).rooms;
  assert.deepEqual(list.map((r) => [r.id, r.title, r.description, r.memberCount]), [[open, 'Open', 'For everyone', 1]]);
  // 이미 구성원인 사람에게는 나오지 않음
  assert.deepEqual((await call('GET', `/api/spaces/${team.id}/public-rooms`, null, P.b.token)).rooms, []);
  // d: 팀 워크스페이스 구성원이 아님 → 목록·들어가기 모두 거절
  assert.equal((await w.raw('GET', `/api/spaces/${team.id}/public-rooms`, null, P.d.token)).status, 404);
  const outsider = await w.raw('POST', `/api/rooms/${open}/join-public`, {}, P.d.token);
  assert.deepEqual([outsider.status, outsider.error.code], [404, 'no_room']);
  // 비공개 채널은 스스로 들어갈 수 없음(없는 채널과 같은 응답)
  const refused = await w.raw('POST', `/api/rooms/${priv}/join-public`, {}, P.c.token);
  assert.deepEqual([refused.status, refused.error.code], [404, 'no_room']);
  assert.equal((await w.raw('POST', `/api/rooms/${priv}/join`, { ai: 'none' }, P.c.token)).error.code, 'invite_only');

  // 공개 채널 들어가기 → 구성원
  const joined = await call('POST', `/api/rooms/${open}/join-public`, {}, P.c.token);
  assert.equal(joined.status, 200, JSON.stringify(joined.error));
  assert.ok(joined.members.some((m) => m.userId === P.c.id));
  assert.equal((await call('GET', '/api/rooms', null, P.c.token)).rooms.find((r) => r.id === open)?.joined, true);
  assert.deepEqual((await call('GET', `/api/spaces/${team.id}/public-rooms`, null, P.c.token)).rooms, []);
  // 다시 눌러도(다른 기기) 그대로
  assert.equal((await call('POST', `/api/rooms/${open}/join-public`, {}, P.c.token)).status, 200);
  // 들어오기 전에는 이 채널을 여는 것이 없음 → 새 구성원의 앱이 요청하고, 구성원(b)의 앱이 건넴(초대 때와 같은 길)
  assert.equal(w.srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(open, P.c.id).n, 0);
  await call.syncAll();
  assert.ok(w.srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(open, P.c.id).n > 0);
  // 처음 보는 구성원에게 건네는 것이라, 건네는 쪽 앱은 사람에게 한 번 물음(이 시험은 '건네기'로 답해 둠)
  assert.ok(call.asks.some((a) => a.type === 'grant' && a.kind === 'room' && a.targetId === open && a.userId === P.c.id));
  await say(call, open, P.b, 'after join');
  await say(call, open, P.c, 'hello from c');
  // 이전 메시지 보이기(기본 켬)라 들어오기 전 메시지도 읽음
  assert.deepEqual(await texts(call, open, P.c), ['before join', 'after join', 'hello from c']);
  assert.deepEqual(await texts(call, open, P.b), ['before join', 'after join', 'hello from c']);
  // 들어온 사실이 채널에 한 줄 남음
  assert.ok((await call('GET', `/api/rooms/${open}`, null, P.b.token)).messages.some((m) => m.kind === 'system' && m.meta?.event === 'member_join' && m.authorId === P.c.id));

  // 1:1 대화는 공개가 될 수 없고 들어갈 수도 없음
  const dm = (await call('POST', '/api/dm', { userId: P.c.id }, P.b.token)).room.id;
  assert.equal((await w.raw('POST', `/api/rooms/${dm}/join-public`, {}, P.a.token)).status, 404);
  assert.equal((await w.raw('PATCH', `/api/rooms/${dm}`, { visibility: 'public' }, P.b.token)).status, 400);
});

test('공개 범위 바꾸기: 만든 사람·관리자만 바꾸고(구성원은 403), 구성원이 아니면 거절. 보관한 채널은 둘러보기·들어가기에서 빠짐', async () => {
  const { w, call, P, team } = await setup();
  const room = (await call('POST', '/api/rooms', { title: 'Switch', spaceId: team.id, ai: 'none', invite: [{ userId: P.c.id }] }, P.b.token)).room.id;
  await call.syncAll();
  // 구성원이 아닌 사람(팀 관리자 b 가 만든 방이지만 a 는 팀에 없음)
  assert.equal((await w.raw('PATCH', `/api/rooms/${room}`, { visibility: 'public' }, P.a.token)).status, 404);
  assert.equal((await w.raw('PATCH', `/api/rooms/${room}`, { visibility: 'open' }, P.c.token)).error.code, 'bad_visibility');
  // 초대받은 구성원 c 는 바꿀 수 없음(만든 사람·관리자만, 2026-12-13 소유자 결정). 앱이 칸을 잠그는 값도 false
  const denied = await w.raw('PATCH', `/api/rooms/${room}`, { visibility: 'public' }, P.c.token);
  assert.deepEqual([denied.status, denied.error.code], [403, 'not_owner']);
  assert.equal((await call('GET', `/api/rooms/${room}`, null, P.c.token)).canEditContext, false);
  assert.equal((await call('GET', `/api/rooms/${room}`, null, P.b.token)).canEditContext, true);
  // 만든 사람 b 가 공개로
  const made = await call('PATCH', `/api/rooms/${room}`, { visibility: 'public' }, P.b.token);
  assert.equal(made.room.visibility, 'public');
  const line = (await call('GET', `/api/rooms/${room}`, null, P.b.token)).messages.find((m) => m.kind === 'system' && m.meta?.event === 'visibility');
  assert.equal(line?.meta.public, true);
  // 같은 값을 다시 보내면 줄을 더 남기지 않음
  await call('PATCH', `/api/rooms/${room}`, { visibility: 'public' }, P.b.token);
  assert.equal((await call('GET', `/api/rooms/${room}`, null, P.b.token)).messages.filter((m) => m.meta?.event === 'visibility').length, 1);
  // 비공개로 되돌리면 목록에서 빠짐
  const other = (await call('POST', '/api/rooms', { title: 'Other', visibility: 'public', spaceId: team.id, ai: 'none' }, P.b.token)).room.id;
  await call('PATCH', `/api/rooms/${room}`, { visibility: 'private' }, P.b.token);
  // 보관한 공개 채널은 목록에 없고, 들어가기는 보관됐다고 거절
  await call('PATCH', `/api/rooms/${other}`, { archived: true }, P.b.token);
  assert.deepEqual((await call('GET', `/api/spaces/${team.id}/public-rooms`, null, P.c.token)).rooms, []);
  const archived = await w.raw('POST', `/api/rooms/${other}/join-public`, {}, P.c.token);
  assert.deepEqual([archived.status, archived.error.code], [400, 'archived']);
});

test('서버를 다시 켜도 새 공개 채널은 공개로 남음(옛 공개 방 전환은 공간 열쇠로 잠긴 방에만)', async () => {
  const { w, call, P, team } = await setup();
  const open = (await call('POST', '/api/rooms', { title: 'Stay open', visibility: 'public', spaceId: team.id, ai: 'none' }, P.b.token)).room.id;
  await call.syncAll();
  await say(call, open, P.b, 'kept');
  const state = () => ({ ...w.srv.db.prepare('SELECT visibility, key_stale AS stale, key_version AS version FROM rooms WHERE id = ?').get(open) });
  assert.deepEqual(state(), { visibility: 'public', stale: 0, version: 1 });
  await w.restart();
  assert.deepEqual(state(), { visibility: 'public', stale: 0, version: 1 });
  await w.restart();
  assert.deepEqual(state(), { visibility: 'public', stale: 0, version: 1 });
  // 다시 켠 뒤에도 둘러보고 들어가 읽을 수 있음
  const call2 = appClient(w.raw, { files: fileTransport(() => w.base), approve: 'grant' });
  const b = await call2('POST', '/api/login', { email: 'b@example.com', password: PASSWORD });
  const c = await call2('POST', '/api/login', { email: 'c@example.com', password: PASSWORD });
  assert.deepEqual((await call2('GET', `/api/spaces/${team.id}/public-rooms`, null, c.token)).rooms.map((r) => r.id), [open]);
  assert.equal((await call2('POST', `/api/rooms/${open}/join-public`, {}, c.token)).status, 200);
  await call2.syncAll();
  assert.deepEqual(await texts(call2, open, { token: c.token }), ['kept']);
  assert.ok(b.token);
});
