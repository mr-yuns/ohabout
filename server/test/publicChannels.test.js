// 공개 채널(docs/features.md "여러 사람이 함께 쓸 때"): 채널을 만들 때 공개·비공개(기본)를 고릅니다.
//   · 공개 채널은 같은 워크스페이스 구성원이 둘러보기 목록에서 찾아 스스로 들어옵니다. 들어온 사람은 초대받은 사람과 같은 구성원이고,
//     메시지를 여는 데 필요한 것은 구성원의 앱이 워크스페이스 열쇠로 잠가 미리 올려 둔 줄(room_open_keys)로 스스로 얻습니다: 아무도 켜져 있지 않아도, 묻지 않고 엽니다.
//   · 비공개 채널은 초대받은 사람만: 목록에도 나오지 않고 스스로 들어갈 수도 없습니다.
//   · 열쇠는 어느 채널이든 구성원마다 잠급니다(공개 채널은 위의 한 줄이 더 있음). 열쇠를 알려 주는 길은 공개 채널도 'private'(열쇠 구조)로 알려 옛 앱이 공간 열쇠를 쓰지 않게 합니다.
//   · 서버를 다시 켜도 새 공개 채널은 공개로 남습니다(옛 공개 방 전환은 공간 열쇠로 잠긴 방에만).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, e2ee, fileTransport, PROTO, ACK } from './support/client.js';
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

test('둘러보기와 들어가기: 공개 채널만 보이고 들어갈 수 있음, 비공개·다른 워크스페이스 사람은 거절, 들어온 사람은 아무도 묻거나 건네지 않아도 메시지를 읽음', async () => {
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
  // 자기 몫의 줄이 아직 없어도 바로 읽음. 그 뒤에 구성원(b)의 앱이 자기 몫도 건네고, 아무에게도 묻지 않음
  const own = () => w.srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(open, P.c.id).n;
  assert.equal(own(), 0);
  assert.deepEqual(await texts(call, open, P.c), ['before join']);
  await call.syncAll();
  assert.equal(own(), 1);
  assert.deepEqual(call.asks.filter((a) => a.kind === 'room'), []);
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
  // 공개 줄은 room_keys 의 0 줄이 아니라 따로 둠: 0 줄이 있으면 서버를 켤 때(옛 서버로 되돌려도) 비공개로 바뀜
  assert.equal(w.srv.db.prepare('SELECT COUNT(*) AS n FROM room_open_keys WHERE room_id = ?').get(open).n, 1);
  assert.equal(w.srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = 0').get().n, 0);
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

test('공개 줄 올리기: 공개 채널의 구성원이 가진 번호만, 지금 워크스페이스 열쇠로, 자기 서명으로. 쓸 수 있는 줄은 덮지 않음', async () => {
  const { w, call, P, team } = await setup();
  const make = async (visibility) => (await call('POST', '/api/rooms', { title: visibility, visibility, spaceId: team.id, ai: 'none' }, P.b.token)).room.id;
  const open = await make('public'), priv = await make('private');
  await call.syncAll();
  const vault = (who) => call.keys(who.token), rows = (room) => w.srv.db.prepare('SELECT * FROM room_open_keys WHERE room_id = ?').all(room);
  const row = (room, who, { version = 1, spaceKeyVersion = 1, by = who.id } = {}) => {
    const wrapped = e2ee.wrapKey(vault(P.b).roomKeys.get(room).get(1), vault(P.b).spaceKeys.get(team.id).get(1), e2ee.keyContext.roomBySpace(room, version, team.id, spaceKeyVersion));
    const sig = e2ee.sign(call.vault(who.token).signKey, e2ee.grantMessage.shared({ roomId: room, version, spaceId: team.id, spaceKeyVersion, by, prev: 0, proof: '', wrapped }));
    return { version, spaceKeyVersion, wrapped, sig, prev: 0, proof: '' };
  };
  const put = async (room, who, key) => { const out = await w.raw('POST', `/api/rooms/${room}/keys/open`, { keys: [key] }, who.token); return out.error?.code || out.added; };
  // 앱이 채널을 만들며 이미 올림. 쓸 수 있는 줄은 다시 올려도 그대로
  const [first] = rows(open);
  assert.deepEqual([first.version, first.space_key_version, first.created_by], [1, 1, P.b.id]);
  assert.equal(await put(open, P.b, row(open, P.b)), 0);
  assert.deepEqual(rows(open), [first]);
  // 비공개 채널에는 올릴 수 없고, 새 번호에 실어도 받지 않음. 구성원이 아니면 없는 채널과 같은 답
  assert.equal(await put(priv, P.b, row(priv, P.b)), 'key_conflict');
  assert.equal(await put(open, P.c, row(open, P.c)), 'no_room');
  assert.deepEqual(rows(priv), []);
  w.srv.db.prepare('DELETE FROM room_open_keys').run();
  assert.equal(await put(open, P.b, row(open, P.b, { version: 2 })), 'bad_keys'); // 아직 없는 번호
  assert.equal(await put(open, P.b, row(open, P.b, { spaceKeyVersion: 2 })), 'space_key_stale'); // 지금 워크스페이스 열쇠가 아님
  assert.equal(await put(open, P.b, row(open, P.c, { by: P.b.id })), 'bad_keys'); // 남의 서명
  w.srv.db.prepare('UPDATE spaces SET key_stale = 1 WHERE id = ?').run(team.id);
  assert.equal(await put(open, P.b, row(open, P.b)), 'space_key_stale'); // 누가 빠져 바꿔야 하는 워크스페이스 열쇠
  w.srv.db.prepare('UPDATE spaces SET key_stale = 0 WHERE id = ?').run(team.id);
  // 자기 몫도 공개 줄도 받은 적 없는 번호는 올리지 못함
  await call('POST', `/api/rooms/${open}/join-public`, {}, P.c.token);
  w.srv.db.prepare('DELETE FROM room_open_keys').run();
  w.srv.db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(open, P.c.id);
  assert.equal(await put(open, P.c, row(open, P.c)), 'bad_keys');
  assert.equal(await put(open, P.b, row(open, P.b)), 1);
  // 비공개로 바뀐 채널: 공개였던 번호의 줄을 못 쓰게 됐을 때 다시 잠그는 것만 받고, 줄이 없던 번호는 받지 않음
  const mode = (value) => w.srv.db.prepare('UPDATE rooms SET visibility = ? WHERE id = ?').run(value, open);
  mode('private');
  assert.equal(await put(open, P.b, row(open, P.b)), 0);
  w.srv.db.prepare("UPDATE room_open_keys SET signer_key = 'old' WHERE room_id = ?").run(open);
  assert.equal(await put(open, P.b, row(open, P.b)), 1);
  w.srv.db.prepare('DELETE FROM room_open_keys').run();
  assert.equal(await put(open, P.b, row(open, P.b)), 'key_conflict');
  mode('public');
  assert.equal(await put(open, P.b, row(open, P.b)), 1);
  // 채널을 지우면 함께 지움
  await call('POST', `/api/rooms/${open}/leave`, {}, P.c.token);
  assert.equal(rows(open).length, 1);
  const gone = await w.raw('DELETE', `/api/rooms/${open}`, { title: 'public' }, P.b.token);
  assert.equal(gone.status, 200, JSON.stringify(gone.error));
  assert.deepEqual(rows(open), []);
});

test('공개 줄이 안 열린다고 알린 사람은 그 번호를 채우지 못하고, 자기 몫을 받은 사람만 채우거나(안 열리는 줄) 한 번 바꿈(내 열쇠와 다른 줄)', async () => {
  const { w, call, P, team } = await setup(), db = w.srv.db;
  const room = (await call('POST', '/api/rooms', { title: 'open', visibility: 'public', spaceId: team.id, ai: 'none' }, P.b.token)).room.id;
  await call('POST', `/api/rooms/${room}/join-public`, {}, P.c.token);
  await call.syncAll();
  const row = () => db.prepare('SELECT * FROM room_open_keys WHERE room_id = ?').get(room), says = () => db.prepare('SELECT user_id AS id, how FROM room_open_says WHERE room_id = ? ORDER BY user_id').all(room).map((x) => ({ ...x }));
  const key = (who) => {
    const wrapped = e2ee.wrapKey(e2ee.newKey(), call.keys(P.b.token).spaceKeys.get(team.id).get(1), e2ee.keyContext.roomBySpace(room, 1, team.id, 1));
    return { version: 1, spaceKeyVersion: 1, wrapped, prev: 0, proof: '', sig: e2ee.sign(call.vault(who.token).signKey, e2ee.grantMessage.shared({ roomId: room, version: 1, spaceId: team.id, spaceKeyVersion: 1, by: who.id, prev: 0, proof: '', wrapped })) };
  };
  const put = async (who, more = {}) => (await w.raw('POST', `/api/rooms/${room}/keys/open`, { keys: [key(who)], ...more }, who.token)).added;
  const report = (who) => w.raw('POST', '/api/keys/requests', { kind: 'room', targetId: room, broken: [1] }, who.token);
  const ownRow = (who) => !!db.prepare('SELECT 1 FROM room_keys WHERE room_id = ? AND user_id = ?').get(room, who.id);
  // 내 열쇠와 다른 줄: 자기 몫을 받은 C 가 B 의 줄을 바꾸는 것은 번호마다 한 번, 자기가 올린 줄은 바꾸지 않음
  assert.deepEqual([ownRow(P.c), await put(P.c), await put(P.c, { differs: true }), row().created_by, await put(P.c, { differs: true })], [true, 0, 1, P.c.id, 0]);
  assert.deepEqual([await put(P.b, { differs: true }), row().created_by], [1, P.b.id]);
  assert.deepEqual([await put(P.c, { differs: true }), await put(P.b, { differs: true })], [0, 0]);
  assert.deepEqual(says(), [{ id: P.b.id, how: 'fix' }, { id: P.c.id, how: 'fix' }]);
  // 안 열린다고 알림: 한 사람의 말은 한 번만 듣고, 알린 사람과 자기 몫이 없는 사람은 채우지 못함
  db.prepare('DELETE FROM room_open_says').run();
  db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, P.c.id);
  assert.equal(await put(P.c, { differs: true }), 0, '자기 몫이 없으면 바꾸지 못해요');
  await report(P.c);
  assert.deepEqual([row().bad, says(), await put(P.c), await put(P.c, { differs: true })], [1, [{ id: P.c.id, how: 'bad' }], 0, 0]);
  db.prepare('DELETE FROM room_open_says').run();
  assert.equal(await put(P.c), 0, '알린 기록이 없어도 자기 몫이 없으면 안 열리는 줄을 채우지 못해요');
  await report(P.c);
  const mine = db.prepare('SELECT * FROM room_keys WHERE room_id = ? AND user_id = ?').get(room, P.b.id), names = Object.keys(mine);
  db.prepare(`INSERT INTO room_keys (${names}) VALUES (${names.map(() => '?')})`).run(...names.map((k) => (k === 'user_id' ? P.c.id : mine[k])));
  assert.equal(await put(P.c), 0, '알린 사람은 그 뒤에 자기 몫을 받아도 채우지 못해요');
  db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, P.c.id);
  assert.deepEqual([await put(P.b), row().bad], [1, 0]);
  await report(P.c);
  assert.equal(row().bad, 0, '고친 줄을 되풀이해 망가뜨리지 못해요');
  // 지금 번호를 만든 사람의 확인값도 줌: 자기 몫이 있어도, 안 열린다고 알린 줄에도(가짜 내 몫을 앱이 가려내게). 공개 줄이 없으면 내 몫에 붙임
  const shared = async (who) => (await w.raw('GET', '/api/keys?people=0', null, who.token)).rooms.find((r) => r.roomId === room).shared[0];
  const maker = (await shared(P.c)).maker;
  assert.deepEqual([maker.userId, typeof maker.held, typeof maker.publicKey, typeof maker.signPublicKey, (await shared(P.b)).maker], [P.b.id, 'string', 'string', 'string', maker]);
  db.prepare('UPDATE room_open_keys SET bad = 1 WHERE room_id = ?').run(room);
  assert.deepEqual([(await shared(P.c)).bad, (await shared(P.c)).maker], [true, maker]);
  const mineOf = async (who) => (await w.raw('GET', '/api/keys?people=0', null, who.token)).rooms.find((r) => r.roomId === room).keys[0];
  assert.equal((await mineOf(P.b)).maker, undefined);
  db.prepare('DELETE FROM room_open_keys WHERE room_id = ?').run(room);
  assert.deepEqual((await mineOf(P.b)).maker, maker);
  // 기기를 옮기며 자기 줄을 스스로 다시 서명한 구성원은 만든 사람이 아님: 먼저 생긴 줄을 봄
  db.prepare(`INSERT INTO room_keys (${names}) VALUES (${names.map(() => '?')})`).run(...names.map((k) => (k === 'user_id' || k === 'created_by' ? P.a.id : k === 'created_at' ? new Date(Date.parse(mine.created_at) + 1000).toISOString() : mine[k])));
  assert.ok(P.a.id < P.b.id);
  assert.equal((await mineOf(P.b)).maker.userId, P.b.id);
  // 만든 사람이 기기를 옮겨 자기 줄이 새로 생겨도, 가장 먼저 생긴 줄을 만든 사람이라 그대로예요(같은 시각이면 먼저 넣은 줄)
  const later = (ms, who) => db.prepare('UPDATE room_keys SET created_at = ? WHERE room_id = ? AND user_id = ?').run(new Date(Date.parse(mine.created_at) + ms).toISOString(), room, who);
  db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, P.a.id);
  for (const [who, by] of [[P.c.id, P.b.id], [P.a.id, P.a.id]]) db.prepare(`INSERT INTO room_keys (${names}) VALUES (${names.map(() => '?')})`).run(...names.map((k) => (k === 'user_id' ? who : k === 'created_by' ? by : mine[k])));
  later(2000, P.b.id);
  assert.deepEqual((await mineOf(P.b)).maker, maker);
  later(1000, P.a.id);
  assert.deepEqual((await mineOf(P.b)).maker, maker);
  db.prepare('DELETE FROM room_keys WHERE room_id = ? AND user_id = ?').run(room, P.c.id);
  later(0, P.b.id);
  // 만든 사람이 비밀번호를 다시 정해 자기 줄이 지워졌거나(함께 넣은 다른 줄은 남음) 확인값이 없어도, 뒤에 생긴 줄을 만든 사람의 것으로 치지 않음
  db.prepare('UPDATE room_keys SET held = NULL WHERE room_id = ? AND user_id = ?').run(room, P.b.id);
  assert.equal((await mineOf(P.b)).maker, undefined);
  db.prepare('UPDATE room_keys SET held = ?, user_id = ? WHERE room_id = ? AND user_id = ?').run(mine.held, P.c.id, room, P.b.id);
  assert.equal((await mineOf(P.c)).maker, undefined);
});

test('공개 줄이 있는 방을 앞 판의 서버로 되돌려도 지울 수 있고, 그렇지 않던 표는 켤 때 줄을 지키며 옮김', async () => {
  const { w, call, P, team } = await setup();
  const make = async (title) => (await call('POST', '/api/rooms', { title, visibility: 'public', spaceId: team.id, ai: 'none' }, P.b.token)).room.id;
  const one = await make('one'), two = await make('two');
  await call.syncAll();
  const rows = () => w.srv.db.prepare('SELECT * FROM room_open_keys ORDER BY room_id').all().map((r) => ({ ...r })), before = rows();
  assert.deepEqual(before.map((r) => r.room_id), [one, two]);
  // 먼저 만들었던 모양(ON DELETE 없음)으로 되돌린 뒤 서버를 다시 켜요.
  const sql = w.srv.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'room_open_keys'").get().sql;
  assert.match(sql, /ON DELETE CASCADE/);
  w.srv.db.exec(`ALTER TABLE room_open_keys RENAME TO x_next; ${sql.replace(' ON DELETE CASCADE', '').replace('room_open_keys_next', 'room_open_keys')}; INSERT INTO room_open_keys SELECT * FROM x_next; DROP TABLE x_next`);
  assert.equal(w.srv.db.prepare('PRAGMA foreign_key_list(room_open_keys)').all().find((k) => k.table === 'rooms').on_delete, 'NO ACTION');
  for (let i = 0; i < 2; i += 1) {
    await w.restart();
    assert.equal(w.srv.db.prepare('PRAGMA foreign_key_list(room_open_keys)').all().find((k) => k.table === 'rooms').on_delete, 'CASCADE');
    assert.deepEqual(rows(), before);
  }
  // 새 표들을 모르는 서버가 방을 지우는 순서대로
  const db = w.srv.db, fresh = ['room_open_keys', 'room_open_says'];
  db.prepare("INSERT INTO room_open_says VALUES (?, 1, ?, 'bad')").run(one, P.c.id);
  db.exec('BEGIN; PRAGMA defer_foreign_keys = ON');
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    if (!fresh.includes(name) && db.prepare(`PRAGMA table_info(${name})`).all().some((c) => c.name === 'room_id')) try { db.prepare(`DELETE FROM ${name} WHERE room_id = ?`).run(one); } catch { /* 찾기 표 */ }
  }
  db.prepare('DELETE FROM rooms WHERE id = ?').run(one);
  db.exec('COMMIT');
  assert.deepEqual([rows().map((r) => r.room_id), db.prepare('SELECT COUNT(*) AS n FROM room_open_says').get().n], [[two], 0]);
});
