// 옛 서비스 봇(PR #9 토큰 봇)과 웹훅 중계(hooks/)를 없앤 뒤의 방 서버(서비스 봇 v2 설계안 8.1, 9절 PR 6):
//   · 옛 경로(/api/rooms/:id/bots·/api/bot/events)는 없어요(404). 옛 봇 토큰으로는 들어올 수 없어요(401).
//   · 사용 중인 데이터가 있으면 DB 변경 전에 중단해요. 이전 서버에서 봇을 뺀 DB는 남은 빈 사건 표를 정리해요.
//   · 옛 봇이 쓴 글은 그대로 남고 authorBot 이 붙어 화면이 "옛 서비스 봇"으로 보여요(이름도 그대로).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { appClient, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { assertLegacyBotsRetired, openDb, sessionKey } from '../src/db.js';

let srv, base, dir, dbPath;
const start = async () => {
  srv = createRoomServer({ dbPath, rateLimit: false, backupDir: '', allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
};
async function raw(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(raw);
const T = {}, ID = {};
const BOT_TOKEN = 'a'.repeat(64); // 옛 봇 토큰의 서버 몫(옛 앱은 hbot1. 토큰 안에 이 값을 넣었음)
let room, human, legacy, botId, keyBefore;

// 옛 DB 를 흉내 내요: 옛 열·표를 만들고, 살아 있는 옛 봇(토큰·구성원·열쇠 줄·사건)과 그 봇이 쓴 글을 넣어요.
function plantLegacyBot(file) {
  const db = new DatabaseSync(file);
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  for (const [name, type] of [['bot_by', 'INTEGER'], ['bot_token', 'TEXT'], ['bot_key_from', 'INTEGER NOT NULL DEFAULT 0'], ['bot_kind', "TEXT NOT NULL DEFAULT 'notify'"]]) {
    if (!cols.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_bot_token ON users(bot_token) WHERE bot_token IS NOT NULL');
  db.exec('CREATE TABLE IF NOT EXISTS bot_events (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id INTEGER NOT NULL, room_id INTEGER NOT NULL, message_id INTEGER NOT NULL, kind TEXT NOT NULL, author_id INTEGER NOT NULL, created_at TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS bot_wakes (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id INTEGER NOT NULL, room_id INTEGER NOT NULL, message_id INTEGER NOT NULL, at TEXT NOT NULL)');
  // 줄을 복사해 열 목록이 바뀌어도 시험이 따라가게 해요(id 는 새로, 바꿀 값만 덮어씀)
  const copy = (table, where, args, over) => {
    const names = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name).filter((n) => !(n === 'id' && table !== 'members'));
    const vals = names.map((n) => (n in over ? '?' : n));
    const params = names.filter((n) => n in over).map((n) => over[n]);
    return db.prepare(`INSERT INTO ${table} (${names.join(', ')}) SELECT ${vals.join(', ')} FROM ${table} WHERE ${where}`).run(...params, ...args);
  };
  const bot = Number(copy('users', 'id = ?', [ID.peer], { email: 'bot-0011223344556677@bot.invalid', name: '배포 알림', password_hash: '!', is_admin: 0 }).lastInsertRowid);
  db.prepare("UPDATE users SET bot_room = ?, bot_by = ?, bot_token = ?, bot_key_from = 1, bot_kind = 'chat', status = 'active' WHERE id = ?").run(room, ID.me, sessionKey(BOT_TOKEN), bot);
  copy('members', 'room_id = ? AND user_id = ?', [room, ID.me], { user_id: bot, role: '' });
  copy('room_keys', 'room_id = ? AND user_id = ?', [room, ID.me], { user_id: bot });
  const msg = Number(copy('messages', 'id = ?', [human], { author_id: bot }).lastInsertRowid);
  db.prepare("INSERT INTO bot_events (bot_id, room_id, message_id, kind, author_id, created_at) VALUES (?, ?, ?, 'mention', ?, '2026-11-30T00:00:00Z')").run(bot, room, human, ID.me);
  db.prepare("INSERT INTO bot_wakes (bot_id, room_id, message_id, at) VALUES (?, ?, ?, '2026-11-30T00:00:00Z')").run(bot, room, human);
  db.prepare('UPDATE rooms SET key_stale = 0 WHERE id = ?').run(room);
  keyBefore = db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(room).key_version;
  db.close();
  return { bot, msg };
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-legacy-bots-'));
  dbPath = join(dir, 'rooms.db');
  await start();
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${pending.id}`, { status: 'active' }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '배포', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.peer);
  const posted = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '사람 글' }, T.me);
  assert.equal(posted.status, 200, JSON.stringify(posted.error));
  human = posted.messages[0].id;
  await srv.close();
  srv.db.close();
  ({ bot: botId, msg: legacy } = plantLegacyBot(dbPath));
  // 이전 버전에서 관리자가 봇을 빼기 전/후 두 가지 DB를 남겨요.
  const fixture = new DatabaseSync(dbPath);
  fixture.prepare("INSERT INTO key_requests (kind, target_id, user_id, created_at) VALUES ('room', ?, ?, 'fixture')").run(room, botId);
  fixture.prepare('VACUUM INTO ?').run(join(dir, 'active.db'));
  fixture.prepare("UPDATE users SET status = 'disabled', bot_token = NULL WHERE id = ?").run(botId);
  fixture.exec('DELETE FROM bot_events; DELETE FROM bot_wakes');
  for (const table of ['members', 'room_keys', 'key_requests']) fixture.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(botId);
  fixture.prepare('UPDATE rooms SET key_stale = 1 WHERE id = ?').run(room);
  fixture.close();
  await start();
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
});
after(async () => {
  await srv.close();
  srv.db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('옛 봇 경로는 없어요: 봇 만들기·고치기·빼기와 사건 받기·알리기 모두 404', async () => {
  for (const [method, path, body] of [
    ['POST', `/api/rooms/${room}/bots`, { name: '새 봇', kind: 'notify', publicKey: 'x', signPublicKey: 'x' }],
    ['PATCH', `/api/rooms/${room}/bots/${botId}`, { name: '바꾼 봇' }],
    ['DELETE', `/api/rooms/${room}/bots/${botId}`, null],
    ['GET', '/api/bot/events?after=0&wait=0', null],
    ['POST', '/api/bot/events/ack', { upTo: 1 }],
  ]) {
    const r = await raw(method, path, body, T.me);
    assert.equal(r.status, 404, `${method} ${path}`);
    assert.equal(r.error.code, 'not_found', `${method} ${path}`);
  }
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM users WHERE name = '새 봇'").get().n, 0, '봇 계정이 생기지 않음');
});

test('옛 봇 토큰으로는 들어올 수 없어요(401), 봇 계정은 비밀번호로도 로그인하지 못해요', async () => {
  for (const [method, path] of [['GET', '/api/me'], ['GET', '/api/keys'], ['GET', `/api/rooms/${room}/messages/${legacy}`], ['POST', `/api/rooms/${room}/messages`]]) {
    const r = await raw(method, path, method === 'POST' ? { kind: 'chat', body: 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', keyVersion: 1 } : null, BOT_TOKEN);
    assert.equal(r.status, 401, `${method} ${path}`);
  }
  assert.equal((await raw('POST', '/api/login', { email: 'bot-0011223344556677@bot.invalid', loginKey: 'x'.repeat(43) })).status, 401);
});

test('활성 #9 DB는 모든 잔여 종류를 알리고 저널 모드와 DB 파일까지 보존해요', () => {
  const active = join(dir, 'active.db');
  const before = readFileSync(active);
  assert.throws(() => openDb(active), (error) => {
    for (const label of ['토큰', '미종료 계정', '채널 구성원', '방 열쇠', '열쇠 요청', '대기 사건', '깨운 글 기록']) {
      assert.ok(error.message.includes(label + ' 1건'), error.message);
    }
    assert.ok(!error.message.includes(BOT_TOKEN));
    return true;
  });
  assert.deepEqual(readFileSync(active), before);
});

test('옛 봇이 이미 빠졌어도 남은 사건이나 깨운 글 한 건이면 시작을 막아요', () => {
  for (const table of ['bot_events', 'bot_wakes']) {
    const file = join(dir, table + '.db');
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE ${table} (id INTEGER); INSERT INTO ${table} VALUES (1)`);
    db.close();
    const before = readFileSync(file);
    assert.throws(() => openDb(file), /옛 서비스 봇/);
    assert.deepEqual(readFileSync(file), before);
  }
});

test('옛 서버에서 봇을 빼고 다시 열면 빈 사건 표를 정리하고 글쓴이를 보존해요', () => {
  const bot = srv.db.prepare('SELECT * FROM users WHERE id = ?').get(botId);
  assert.equal(bot.status, 'disabled');
  assert.equal(bot.bot_token, null);
  assert.equal(bot.bot_room, room, '옛 글 표시에 쓰는 채널 표시는 남음');
  assert.equal(bot.name, '배포 알림', '이름도 남음(옛 글의 글쓴이)');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM members WHERE user_id = ?').get(botId).n, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE user_id = ?').get(botId).n, 0);
  // 봇이 알던 방 열쇠는 바꿔야 함: 정리가 "바꿔야 함"으로 두고, 다시 로그인한 구성원의 앱이 곧바로 새 번호를 만들어요
  const r = srv.db.prepare('SELECT key_stale, key_version FROM rooms WHERE id = ?').get(room);
  assert.ok(r.key_stale === 1 || r.key_version > keyBefore, `방 열쇠 ${keyBefore} → ${r.key_version}, stale ${r.key_stale}`);
  for (const t of ['bot_events', 'bot_wakes']) assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?").get(t).n, 0, t);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'users_bot_token'").get().n, 0);
  // 여러 번 해도 같아요(서버를 켤 때마다 불림)
  assert.doesNotThrow(() => assertLegacyBotsRetired(srv.db));
  assert.equal(srv.db.prepare('SELECT status FROM users WHERE id = ?').get(botId).status, 'disabled');
});

test('옛 봇이 쓴 글은 남고 authorBot 이 붙어요(목록·한 글·대화 목록 마지막 글), 사람 글에는 없어요', async () => {
  const page = await raw('GET', `/api/rooms/${room}`, null, T.peer);
  assert.equal(page.status, 200);
  const old = page.messages.find((m) => m.id === legacy);
  assert.ok(old, '옛 글이 목록에 있음');
  assert.equal(old.authorBot, true);
  assert.equal(old.authorName, '배포 알림');
  assert.equal(page.messages.find((m) => m.id === human).authorBot, undefined);
  assert.ok(!page.members.some((m) => m.userId === botId), '구성원 목록에는 없음');
  assert.ok(page.members.every((m) => m.bot === undefined && m.botKind === undefined), '구성원 줄에 옛 봇 값이 없음');
  const one = await raw('GET', `/api/rooms/${room}/messages/${legacy}`, null, T.peer);
  assert.equal(one.message.authorBot, true);
  const rooms = await raw('GET', '/api/rooms', null, T.peer);
  assert.equal(rooms.rooms.find((r) => r.id === room).last.authorBot, true, '대화 목록의 마지막 글');
  // 앱의 내용 계층을 거쳐도 표시가 남아요(화면은 이 값으로 "옛 서비스 봇"을 붙임)
  const decoded = await call('GET', `/api/rooms/${room}`, null, T.peer);
  assert.equal(decoded.messages.find((m) => m.id === legacy).authorBot, true);
});

test('사람이 혼자 남은 채널은 옛 봇 때문에 막히지 않아요(구성원 수는 사람 줄만)', async () => {
  assert.equal((await raw('GET', '/api/rooms', null, T.me)).rooms.find((r) => r.id === room).memberCount, 2);
});
