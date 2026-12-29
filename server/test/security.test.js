// G015 보안 검토에서 나온 방 서버 문제를 고친 뒤의 시험.
// 문제마다(H1·H2·M1~M5·L1~L12) 검토 때의 재현 방법을 그대로 써서, 이제는 막히는지 확인합니다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { appClient, e2ee, PROTO_HEADER } from './support/client.js';
import { backupDay, configFromEnv, createRoomServer } from '../src/server.js';
import { until } from './support/until.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 와야 하는 것은 정한 시간만 자지 않고 올 때까지 기다려요(바쁜 컴퓨터에서 늦게 와도 실패하지 않게).
const soon = (closed) => Promise.race([closed, wait(10_000).then(() => 'timeout')]);
// 도중에 실패한 시험이 연 서버도 닫아요. 남아 있으면 이 파일이 끝나지 않아 전체 시험이 멈춰요.
const opened = new Set();
after(async () => { for (const srv of opened) if (srv.server.listening) await srv.close(); });
const tmp = (name) => mkdtempSync(join(tmpdir(), `room-sec-${name}-`));

async function start(options = {}) {
  const srv = createRoomServer({ rateLimit: false, ...options });
  opened.add(srv);
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  // 앱이 하듯 비밀번호를 로그인용 값으로 바꿔 보냅니다(support/client.js).
  const call = appClient(async (method, path, body, token, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined || body === null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    return { status: res.status, ...(await res.json().catch(() => ({}))) };
  });
  // 첫 사람은 관리자, 나머지는 승인까지 해 둡니다.
  const people = {};
  const join_ = async (key, name = key) => {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (people.admin) {
      const all = (await call('GET', '/api/admin/users', null, people.admin.token)).users;
      await call('POST', `/api/admin/users/${all.find((u) => u.email === `${key}@example.com`).id}`, { status: 'active', orgAdmin: false }, people.admin.token);
    }
    const r = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    people[key] = { token: r.token, id: r.user.id };
    return people[key];
  };
  await join_('admin', '관리자');
  const room = async (token, extra = {}) => (await call('POST', '/api/rooms', { title: '시험방', ...extra }, token)).room.id;
  const upload = (roomId, token, bytes, headers = {}) => fetch(`${base}/api/rooms/${roomId}/files`, {
    method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'a.txt', Authorization: `Bearer ${token}`, ...headers }, body: Buffer.alloc(bytes, 97),
  }).then(async (res) => ({ status: res.status, ...(await res.json()) }));
  // 주소에 token 이 있으면 앱처럼 붙습니다: 주소에는 토큰을 싣지 않고, 붙은 뒤 첫 메시지로 인증합니다(주소에 토큰을 실은 연결은 서버가 받지 않음).
  // token 이 없는 주소는 그대로 붙습니다(인증 전 소켓을 보는 시험용).
  const socket = (query = '', options = {}) => new Promise((resolve, reject) => {
    const params = new URLSearchParams(String(query).replace(/^\?/, ''));
    const token = params.get('token');
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws${token ? '' : query}`, options);
    s.events = [];
    s.closed = new Promise((r) => s.on('close', (code) => { s.closeCode = code; r(code); }));
    s.on('message', (raw) => s.events.push(JSON.parse(raw)));
    s.on('open', () => { if (token) s.send(JSON.stringify({ type: 'auth', token, proto: Number(params.get('proto')) || 0 })); resolve(s); });
    s.on('error', reject);
  });
  return { srv, base, call, join: join_, people, room, upload, socket };
}

// 헤더를 마음대로 넣어 보내는 요청(fetch 는 Host 를 바꿀 수 없어서 http 로 직접 보냄)
function raw(base, { method = 'GET', path = '/', headers = {}, chunks = null } = {}) {
  return new Promise((resolve) => {
    const u = new URL(base);
    const req = http.request({ host: u.hostname, port: u.port, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', (e) => resolve({ status: 0, error: e.code }));
    for (const c of chunks || []) req.write(c);
    req.end();
  });
}

test('M1 첨부 올리기: 임시 파일로 흘려 쓰고, 한도를 넘으면 바로 그만 받고 지움', async () => {
  const filesDir = tmp('files');
  const t = await start({ filesDir, limits: { fileMax: 64 * 1024 } });
  const roomId = await t.room(t.people.admin.token);
  const ok = await t.upload(roomId, t.people.admin.token, 1000);
  assert.equal(ok.status, 200);
  assert.equal(readFileSync(join(filesDir, String(roomId), ok.file.id), 'utf8').length, 1000);
  // 크기를 알리지 않고(chunked) 한도보다 크게 보내면 413, 받다 만 파일은 남지 않음
  const big = await raw(t.base, { method: 'POST', path: `/api/rooms/${roomId}/files`, headers: { Authorization: `Bearer ${t.people.admin.token}`, 'Content-Type': 'text/plain' }, chunks: Array.from({ length: 5 }, () => Buffer.alloc(40 * 1024, 98)) });
  assert.equal(big.status, 413); // 연결이 끊기는 것이 아니라 사유가 와야 함
  assert.match(big.text, /file_too_large/);
  await wait(50);
  assert.deepEqual(readdirSync(join(filesDir, '.tmp')), []);
  assert.equal(readdirSync(join(filesDir, String(roomId))).length, 1);
  assert.equal(t.srv.db.prepare('SELECT COUNT(*) AS n FROM files').get().n, 1);
  // 크기를 미리 알린 큰 파일은 받기 전에 거절
  assert.equal((await t.upload(roomId, t.people.admin.token, 65 * 1024)).error.code, 'file_too_large');
  await t.srv.close();
});

test('M1 첨부 올리기 제한: 1분에 올리는 수, 1시간 총량, 붙이지 않은 파일 수를 넘으면 이유를 알려 거절', async () => {
  // (가) 1분에 올리는 수
  let t = await start({ rateLimit: true, limits: { uploadsPerMinute: 3 } });
  let roomId = await t.room(t.people.admin.token);
  for (let i = 0; i < 3; i += 1) assert.equal((await t.upload(roomId, t.people.admin.token, 10)).status, 200);
  let over = await t.upload(roomId, t.people.admin.token, 10);
  assert.equal(over.status, 429);
  assert.equal(over.error.code, 'upload_limited');
  assert.match(over.error.message, /1분에 3개/);
  await t.srv.close();
  // (나) 1시간 총량
  t = await start({ rateLimit: true, limits: { uploadBytesPerHour: 3000 } });
  roomId = await t.room(t.people.admin.token);
  assert.equal((await t.upload(roomId, t.people.admin.token, 2000)).status, 200);
  over = await t.upload(roomId, t.people.admin.token, 2000);
  assert.equal(over.status, 429);
  assert.match(over.error.message, /1시간에 .*까지 올릴 수 있어요/);
  await t.srv.close();
  // (다) 글에 붙이지 않은 파일 수: 넘으면 거절, 붙인 파일을 빼면(DELETE) 다시 올릴 수 있음
  t = await start({ limits: { pendingFiles: 2 } });
  roomId = await t.room(t.people.admin.token);
  const first = await t.upload(roomId, t.people.admin.token, 10);
  await t.upload(roomId, t.people.admin.token, 10);
  over = await t.upload(roomId, t.people.admin.token, 10);
  assert.equal(over.status, 429);
  assert.equal(over.error.code, 'too_many_pending');
  const other = await t.join('other');
  assert.equal((await t.call('DELETE', `/api/rooms/${roomId}/files/${first.file.id}`, null, other.token)).status, 404); // 남의 파일은 못 지움
  assert.equal((await t.call('DELETE', `/api/rooms/${roomId}/files/${first.file.id}`, null, t.people.admin.token)).status, 200);
  assert.equal((await t.upload(roomId, t.people.admin.token, 10)).status, 200);
  await t.srv.close();
});

test('기존 첨부가 있는 DB를 열면 파일을 보존하고 새 재시도 식별자만 추가', async () => {
  const dir = tmp('upload-migration');
  const path = join(dir, 'rooms.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE files (id TEXT PRIMARY KEY, room_id INTEGER NOT NULL, size INTEGER NOT NULL,
    uploaded_by INTEGER NOT NULL, message_id INTEGER, created_at TEXT NOT NULL);
    INSERT INTO files (id,room_id,size,uploaded_by,created_at) VALUES ('old',7,50,2,'2026-11-17');`);
  old.close();
  const { openDb } = await import('../src/db.js');
  for (let i = 0; i < 2; i++) {
    const db = openDb(path);
    try {
      const file = db.prepare('SELECT id,size,upload_id FROM files WHERE id=?').get('old');
      assert.deepEqual([file.id, file.size, file.upload_id], ['old', 50, null]);
      assert.ok(db.prepare("PRAGMA index_list('files')").all().some(index => index.name === 'files_upload' && index.unique));
    } finally { db.close(); }
  }
});

test('응답을 다시 요청하면 같은 파일을 반환하고 사용자·채널·암호문이 다르면 분리', async (t) => {
  const env = await start({ limits: { pendingFiles: 2 } });
  t.after(() => env.srv.close());
  const owner = env.people.admin;
  const member = await env.join('member');
  const roomId = await env.room(owner.token, { invite: [{ userId: member.id }] });
  const otherRoom = await env.room(owner.token);
  const body = Buffer.from('same ciphertext');
  const digest = crypto.createHash('sha256').update(body).digest('hex');
  const put = async (rid = roomId, token = owner.token, data = body, key = digest) => {
    const res = await fetch(`${env.base}/api/rooms/${rid}/files`, { method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-Upload-Id': key }, body: data });
    return { status: res.status, ...(await res.json()) };
  };
  const [first, repeat] = await Promise.all([put(), put()]);
  assert.equal(first.status, 200);
  assert.equal(repeat.file.id, first.file.id);
  const separate = await put(otherRoom);
  assert.notEqual(separate.file.id, first.file.id);
  // 같은 사람의 pending 한도가 꽉 찼어도 이미 저장한 파일의 응답은 다시 받을 수 있습니다.
  assert.equal((await put()).file.id, first.file.id);
  const mismatch = await put(roomId, owner.token, Buffer.alloc(body.length, 0));
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.error.code, 'upload_mismatch');
  assert.equal(env.srv.db.prepare('SELECT COUNT(*) AS n FROM files WHERE room_id = ?').get(roomId).n, 1);
  const theirs = await put(roomId, member.token);
  assert.notEqual(theirs.file.id, first.file.id);
  assert.equal((await env.upload(roomId, member.token, 10)).status, 200); // 이전 앱은 헤더 없이 업로드합니다.
  assert.equal((await env.call('DELETE', `/api/rooms/${roomId}/files/${first.file.id}`, null, owner.token)).status, 200);
  assert.notEqual((await put()).file.id, first.file.id);
});

test('M1 서버 전체 첨부 상한: 넘으면 507 로 거절하고 /api/health 에 표시', async () => {
  const t = await start({ limits: { filesTotalBytes: 5000 } });
  const roomId = await t.room(t.people.admin.token);
  assert.equal((await t.upload(roomId, t.people.admin.token, 4800)).status, 200);
  assert.deepEqual((await t.call('GET', '/api/admin/health', null, t.people.admin.token)).warnings.map((w) => w.code).filter((c) => c.startsWith('files')), ['files_nearly_full']);
  const logged = [];
  const original = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  const over = await t.upload(roomId, t.people.admin.token, 500);
  console.error = original;
  assert.equal(over.status, 507);
  assert.equal(over.error.code, 'storage_full');
  assert.ok(logged.some((l) => l.includes('ROOM_FILES_MAX_MB')), '관리자가 알 수 있게 로그에 남김');
  await t.srv.close();
});

test('M2 프록시 뒤 접속 주소: X-Forwarded-For 의 앞쪽(클라이언트가 적은 값)을 바꿔도 로그인 잠금·가입 제한이 걸림', async () => {
  const t = await start({ rateLimit: true, trustProxy: 1, allowedDomain: 'example.com' });
  // 프록시는 진짜 주소(10.0.0.7)를 맨 뒤에 붙입니다. 공격자는 앞의 값을 매번 바꿉니다.
  const tries = [];
  for (let i = 0; i < 10; i += 1) tries.push((await t.call('POST', '/api/login', { email: 'admin@example.com', password: 'wrong-pass' }, null, { 'X-Forwarded-For': `10.9.${i}.1, 10.0.0.7` })).status);
  assert.deepEqual(tries.slice(0, 8), Array(8).fill(401));
  assert.deepEqual(tries.slice(8), [429, 429]);
  const signups = [];
  for (let i = 0; i < 7; i += 1) signups.push((await t.call('POST', '/api/signup', { email: `s${i}@example.com`, name: `사람${i}`, password: 'password-test-1' }, null, { 'X-Forwarded-For': `10.8.${i}.1, 10.0.0.9` })).status);
  assert.deepEqual(signups, [200, 200, 200, 200, 200, 429, 429]);
  await t.srv.close();
});

test('M2 직접 연결이면 X-Forwarded-For 를 무시: TRUST_PROXY 가 없거나, 접속 상대가 믿는 프록시가 아닐 때', async () => {
  for (const options of [{ trustProxy: 0 }, { trustProxy: 1, trustedProxies: ['192.0.2.1'] }]) {
    const warn = console.warn;
    console.warn = () => {};
    const t = await start({ rateLimit: true, ...options });
    const tries = [];
    for (let i = 0; i < 10; i += 1) tries.push((await t.call('POST', '/api/login', { email: 'admin@example.com', password: 'wrong-pass' }, null, { 'X-Forwarded-For': `10.9.${i}.1` })).status);
    console.warn = warn;
    assert.deepEqual(tries.slice(8), [429, 429], JSON.stringify(options));
    assert.deepEqual(t.srv.db.prepare('SELECT DISTINCT ip FROM login_failures').all().map((r) => r.ip), ['127.0.0.1']);
    await t.srv.close();
  }
});

test('M3 로그아웃·세션 만료 뒤 소켓: 바로 끊기고, 그 뒤 비공개 방의 글을 받지 않음', async () => {
  const t = await start();
  const b = await t.join('b');
  const roomId = await t.room(t.people.admin.token, { visibility: 'private', members: [{ userId: b.id }] });
  await t.call('POST', `/api/rooms/${roomId}/members`, { userId: b.id }, t.people.admin.token);
  const s = await t.socket(`?token=${b.token}&proto=3`);
  await wait(30);
  assert.equal((await t.call('POST', '/api/logout', null, b.token)).status, 200);
  assert.equal(await s.closed, 4401);
  assert.equal((await t.call('GET', '/api/me', null, b.token)).status, 401);
  const before = s.events.length;
  await t.call('POST', `/api/rooms/${roomId}/messages`, { body: '로그아웃 뒤에 올린 비공개 글' }, t.people.admin.token);
  await wait(50);
  assert.equal(s.events.length, before);
  // 세션이 만료되면(30일) 주기 점검이 소켓을 끊음
  const again = (await t.call('POST', '/api/login', { email: 'b@example.com', password: 'password-test-1' })).token;
  const s2 = await t.socket(`?token=${again}&proto=3`);
  await wait(30);
  t.srv.db.prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').run(new Date(Date.now() - 1000).toISOString(), b.id);
  t.srv.checkSessions();
  assert.equal(await s2.closed, 4401);
  // 세션 줄이 지워진 경우(시간마다 도는 정리)도 같음
  const third = (await t.call('POST', '/api/login', { email: 'b@example.com', password: 'password-test-1' })).token;
  const s3 = await t.socket(`?token=${third}&proto=3`);
  await wait(30);
  t.srv.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(b.id);
  t.srv.checkSessions();
  assert.equal(await s3.closed, 4401);
  await t.srv.close();
});

test('M3 주기 점검: 따로 부르지 않아도 정해진 간격으로 세션을 확인해 끊음', async () => {
  const t = await start({ sessionCheckMs: 40 });
  const s = await t.socket(`?token=${t.people.admin.token}&proto=3`);
  t.srv.db.prepare('DELETE FROM sessions').run();
  assert.equal(await soon(s.closed), 4401);
  await t.srv.close();
});

test('M4 세션 토큰: DB 에는 SHA-256 만 있고, 예전 DB 의 원문 토큰은 시작할 때 한 번 바뀌며 로그인은 유지됨', async () => {
  const dbPath = join(tmp('db'), 'rooms.db');
  let t = await start({ dbPath, backupDir: '' });
  const token = t.people.admin.token;
  const rows = () => t.srv.db.prepare('SELECT token FROM sessions').all().map((r) => r.token);
  assert.ok(rows().length > 0);
  assert.ok(rows().every((x) => x.startsWith('sha256:') && !x.includes(token)), 'DB 에 원문 토큰이 없음');
  // 예전 서버가 만든 DB 처럼 원문 토큰으로 되돌려 놓고 다시 엽니다.
  const legacyToken = crypto.randomBytes(32).toString('hex');
  t.srv.db.prepare('UPDATE sessions SET token = ?').run(legacyToken);
  await t.srv.close();
  t.srv.db.close();
  const srv = createRoomServer({ dbPath, rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const stored = srv.db.prepare('SELECT token FROM sessions').all().map((r) => r.token);
  assert.deepEqual(stored, [`sha256:${crypto.createHash('sha256').update(legacyToken).digest('hex')}`]);
  // 앱이 가지고 있던 원문 토큰으로 그대로 로그인 상태(API·소켓 모두)
  const me = await (await fetch(`${base}/api/me`, { headers: { ...PROTO_HEADER, Authorization: `Bearer ${legacyToken}` } })).json();
  assert.equal(me.user.email, 'admin@example.com');
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token: legacyToken, proto: 3 })));
  const hello = await new Promise((r) => s.on('message', (m) => r(JSON.parse(m))));
  assert.equal(hello.type, 'hello');
  s.close();
  // DB 에 적힌 값(해시)을 토큰으로 내밀어도 들어올 수 없음
  assert.equal((await fetch(`${base}/api/me`, { headers: { ...PROTO_HEADER, Authorization: `Bearer ${stored[0]}` } })).status, 401);
  assert.equal((await fetch(`${base}/api/me`, { headers: { ...PROTO_HEADER, Authorization: `Bearer ${stored[0].slice(7)}` } })).status, 401);
  await srv.close();
  srv.db.close();
  // 한 번 더 열어도 그대로(두 번 바꾸지 않음)
  const again = createRoomServer({ dbPath, rateLimit: false, backupDir: '' });
  assert.deepEqual(again.db.prepare('SELECT token FROM sessions').all().map((r) => r.token), stored);
  await again.close();
});

test('M5 백업: 하루에 한 번 온전한 DB 사본을 날짜 이름으로 두고 14일이 지난 사본을 정리함, 끌 수 있음', async () => {
  const dir = tmp('backup');
  const dbPath = join(dir, 'rooms.db');
  const t = await start({ dbPath });
  const backups = join(dir, 'backups');
  // 날짜 이름은 한국 시각 새벽 4시에 바뀝니다(backupDay). 사본은 듣기 시작한 뒤 작업 스레드에서 만듭니다.
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  assert.equal(backupDay(), today);
  await t.srv.backupIdle();
  assert.ok(existsSync(join(backups, `rooms-${today}.db`)), '시작할 때(듣기 시작한 뒤) 오늘 사본을 만듦');
  await t.join('late'); // 사본을 만든 뒤에 생긴 변경(WAL 에만 있을 수 있음)
  const date = (ago) => new Date(Date.parse(`${today}T00:00:00Z`) - ago * 864e5).toISOString().slice(0, 10);
  const file = await t.srv.backupNow(date(1));
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual(copy.prepare('SELECT email FROM users ORDER BY id').all().map((u) => u.email), ['admin@example.com', 'late@example.com']);
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  copy.close();
  for (const d of [13, 14, 20]) writeFileSync(join(backups, `rooms-${date(d)}.db`), 'x');
  await t.srv.backupNow();
  const left = readdirSync(backups).filter((n) => n !== 'files').sort(); // files 는 첨부 백업 폴더
  assert.deepEqual(left, [date(13), date(1), today].map((day) => `rooms-${day}.db`));
  const health = await t.call('GET', '/api/admin/health', null, t.people.admin.token);
  assert.equal(health.lastBackup, today);
  assert.equal(health.lastBackupOk, true);
  await t.srv.close();
  // 끄면 만들지 않음
  const dir2 = tmp('backup-off');
  const off = createRoomServer({ dbPath: join(dir2, 'rooms.db'), backupDir: '' });
  assert.equal(await off.backupNow(), null);
  assert.ok(!existsSync(join(dir2, 'backups')));
  await off.close();
});

// openssl 없이 자체 서명 인증서(ECDSA P-256, CN=localhost, 하루짜리)를 만듭니다. X.509(DER)를 손으로 조립해 개인 키로 서명합니다.
function selfSignedCert() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const len = (n) => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]));
  const tlv = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
  const seq = (...parts) => tlv(0x30, ...parts);
  const oid = (hex) => tlv(0x06, Buffer.from(hex, 'hex'));
  const time = (d) => tlv(0x17, Buffer.from(`${d.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`)); // UTCTime: YYMMDDHHMMSSZ
  const name = seq(tlv(0x31, seq(oid('550403'), tlv(0x0c, Buffer.from('localhost'))))); // CN=localhost
  const algorithm = seq(oid('2a8648ce3d040302')); // ecdsa-with-SHA256
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), // 버전 3
    tlv(0x02, Buffer.concat([Buffer.from([1]), crypto.randomBytes(8)])), // 일련번호
    algorithm,
    name, // 발급자(자기 자신)
    seq(time(new Date(Date.now() - 3600e3)), time(new Date(Date.now() + 86400e3))),
    name, // 주체
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const der = seq(tbs, algorithm, tlv(0x03, Buffer.from([0]), crypto.sign('sha256', tbs, privateKey)));
  const cert = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return { cert, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

test('H1 HTTPS: 인증서와 키를 주면 HTTPS 로 뜨고(소켓 포함), 없으면 HTTP 로 뜨며 "서버 주소가 http://로 시작해요" 경고를 표시(대화 내용은 잠겨서 오간다는 것도 함께)', async () => {
  const plain = await start();
  const health = await plain.call('GET', '/api/health');
  assert.equal(health.encrypted, false);
  const detail = await plain.call('GET', '/api/admin/health', null, plain.people.admin.token);
  assert.ok(detail.warnings.some((w) => w.code === 'no_tls' && w.message === '지금 서버에 접속하는 주소가 https://가 아닌 http://로 시작해요. 로그인 정보가 노출될 수 있어요.'));
  await plain.srv.close();
  // 앞단 프록시가 HTTPS 로 내주는 경우(PUBLIC_URL 이 https)는 암호화된 것으로 봄
  const proxied = await start({ publicUrl: 'https://room.example.com' });
  assert.equal((await proxied.call('GET', '/api/health')).encrypted, true);
  await proxied.srv.close();
  assert.throws(() => createRoomServer({ tls: { cert: '/x/cert.pem' } }), /둘 다/);

  // 시험용 자체 서명 인증서는 Node 만으로 만듭니다(openssl 이 없는 CI 컨테이너에서도 건너뛰지 않게).
  const dir = tmp('tls');
  const pair = selfSignedCert();
  assert.equal(new crypto.X509Certificate(pair.cert).subject, 'CN=localhost');
  writeFileSync(join(dir, 'cert.pem'), pair.cert);
  writeFileSync(join(dir, 'key.pem'), pair.key);
  const srv = createRoomServer({ rateLimit: false, tls: { cert: join(dir, 'cert.pem'), key: join(dir, 'key.pem') } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const port = srv.server.address().port;
  const request = appClient((method, path, body, token) => new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port, method, path, rejectUnauthorized: false, headers: { 'Content-Type': 'application/json', ...PROTO_HEADER, ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, ...JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  }));
  const h = await request('GET', '/api/health');
  assert.equal(h.encrypted, true);
  await request('POST', '/api/signup', { email: 'tls@example.com', name: '보안', password: 'password-test-1' });
  const { token } = await request('POST', '/api/login', { email: 'tls@example.com', password: 'password-test-1' });
  assert.deepEqual((await request('GET', '/api/admin/health', null, token)).warnings.filter((w) => w.code === 'no_tls'), []); // 첫 가입자는 관리자
  const s = new WebSocket(`wss://127.0.0.1:${port}/ws`, { rejectUnauthorized: false });
  const hello = await new Promise((resolve, reject) => {
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: '3' })));
    s.on('message', (m) => resolve(JSON.parse(m)));
    s.on('error', reject);
  });
  assert.equal(hello.type, 'hello');
  s.close();
  // 같은 포트에 평문 HTTP 로는 말이 통하지 않음
  const viaHttp = await raw(`http://127.0.0.1:${port}`, { path: '/api/health' });
  assert.notEqual(viaHttp.status, 200);
  // 설치 스크립트에는 https 주소가 들어감
  const script = await new Promise((resolve) => https.get({ host: '127.0.0.1', port, path: '/install.sh', rejectUnauthorized: false, headers: { Host: 'room.example.com' } }, (res) => { let x = ''; res.on('data', (c) => { x += c; }); res.on('end', () => resolve(x)); }));
  assert.match(script, /SERVER="https:\/\/room\.example\.com"/);
  await srv.close();
});

test('H2·L5 내려받기와 설치 스크립트: 서명 파일을 내주고, Host·X-Forwarded-Proto 로 주소를 끼워 넣을 수 없음', async () => {
  const dir = tmp('downloads');
  writeFileSync(join(dir, 'app.zip'), 'zip');
  const signedBytes = JSON.stringify({ version: '9.9.9', file: 'app.zip', arch: 'arm64', sha256: 'x' }) + '\n';
  writeFileSync(join(dir, 'version.json'), signedBytes);
  writeFileSync(join(dir, 'secret.txt'), '내주면 안 되는 파일');
  let t = await start({ downloadDir: dir, trustProxy: 1 });
  assert.equal(await (await fetch(t.base + '/download/version.json')).text(), signedBytes);
  assert.equal((await raw(t.base, { path: '/download/version.json.sig' })).status, 404); // 서명 파일이 없으면 없는 경로
  writeFileSync(join(dir, 'version.json.sig'), 'c2lnbmF0dXJl');
  const sig = await raw(t.base, { path: '/download/version.json.sig' });
  assert.equal(sig.status, 200);
  assert.equal(sig.text, 'c2lnbmF0dXJl');
  for (const path of ['/download/secret.txt', '/download/../secret.txt', '/download/version.json.sig/../secret.txt']) assert.notEqual((await raw(t.base, { path })).status, 200);
  // 검토 때의 재현: Host 와 X-Forwarded-Proto 에 명령·태그를 넣어 보냄
  const evilProto = await raw(t.base, { path: '/install.sh', headers: { Host: 'room.example', 'X-Forwarded-Proto': '$(touch /tmp/pwned)' } });
  assert.match(evilProto.text, /SERVER="http:\/\/room\.example"/);
  assert.ok(!evilProto.text.includes('pwned'));
  const evilPage = await raw(t.base, { path: '/', headers: { Host: 'room.example', 'X-Forwarded-Proto': '<img src=x onerror=alert(1)>' } });
  assert.ok(!evilPage.text.includes('onerror'));
  for (const Host of ['evil.example/$(id)', 'a b', '"; rm -rf ~ #', 'x<y']) {
    const r = await raw(t.base, { path: '/install.sh', headers: { Host } });
    assert.ok(r.status === 400 || r.status === 0, `이상한 Host 는 거절: ${Host} → ${r.status}`);
    assert.ok(!(r.text || '').includes('SERVER='));
  }
  // 믿는 프록시가 https 라고 알려 주면 https 주소
  assert.match((await raw(t.base, { path: '/install.sh', headers: { Host: 'room.example', 'X-Forwarded-Proto': 'https' } })).text, /SERVER="https:\/\/room\.example"/);
  await t.srv.close();
  // PUBLIC_URL 이 있으면 Host 가 무엇이든 그 주소만 들어감
  t = await start({ downloadDir: dir, publicUrl: 'https://room.corp.example/' });
  const fixed = await raw(t.base, { path: '/install.sh', headers: { Host: 'evil.example:9999' } });
  assert.match(fixed.text, /SERVER="https:\/\/room\.corp\.example"/);
  assert.ok(!fixed.text.includes('evil.example'));
  const home = await raw(t.base, { path: '/install', headers: { Host: 'evil.example' } });
  assert.ok(home.text.includes('https://room.corp.example/install.sh'));
  assert.ok(!home.text.includes('evil.example'));
  await t.srv.close();
  // ALLOWED_HOSTS 를 정하면 다른 이름으로 온 요청은 421
  const strict = createRoomServer({ allowedHosts: ['room.corp.example'] });
  await new Promise((r) => strict.server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${strict.server.address().port}`;
  assert.equal((await raw(at, { path: '/api/health', headers: { Host: 'evil.example' } })).status, 421);
  assert.equal((await raw(at, { path: '/api/health', headers: { Host: 'room.corp.example' } })).status, 200);
  await strict.close();
});

test('L1 계정 단위 잠금: 주소를 바꿔 가며 틀리면 처음 보는 주소 묶음마다 2번씩만, 아주 많이 틀리면 모두 막음', async () => {
  const t = await start({ trustProxy: 1, limits: { accountFailures: 12, accountFailuresHard: 20 } });
  const login = (ip) => t.call('POST', '/api/login', { email: 'admin@example.com', password: 'wrong-pass' }, null, { 'X-Forwarded-For': ip });
  const tries = [];
  for (let i = 0; i < 4; i += 1) for (let k = 0; k < 3; k += 1) tries.push((await login(`10.1.${i}.1`)).status);
  assert.deepEqual(tries, Array(12).fill(401));
  // 계정 단위 상한(12)을 넘은 뒤: 이미 2번 넘게 틀린 주소는 막히고, 처음 보는 주소는 2번까지
  assert.equal((await login('10.1.0.1')).status, 429);
  assert.deepEqual([await login('10.2.0.1'), await login('10.2.0.1'), await login('10.2.0.1')].map((r) => r.status), [401, 401, 429]);
  // IPv6 는 /64 묶음 하나로 셈(주소만 바꿔서는 더 못 함)
  assert.deepEqual([await login('2001:db8:5:6::1'), await login('2001:db8:5:6::2'), await login('2001:db8:5:6::3')].map((r) => r.status), [401, 401, 429]);
  // 틀린 횟수가 20번에 이르면 처음 보는 주소도 모두 막음
  for (let i = 0; i < 4; i += 1) await login(`10.3.${i}.1`);
  assert.equal((await login('10.4.0.1')).status, 429);
  await t.srv.close();
});

test('L2 객체가 아닌 JSON 본문: 500 과 스택 로그 대신 400', async () => {
  const t = await start();
  const logged = [];
  const original = console.error;
  console.error = (...a) => logged.push(a);
  const results = [];
  for (const body of ['null', '[1,2]', '"글"', '7', 'true']) {
    for (const path of ['/api/login', '/api/signup']) results.push(await t.call('POST', path, body));
    // 로그인한 뒤의 요청은 앱이 객체가 아닌 본문을 보내지 않으므로(내용 계층이 막음), 서버가 스스로 막는지는 직접 보냅니다.
    results.push(await fetch(`${t.base}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', Authorization: `Bearer ${t.people.admin.token}` }, body }).then(async (res) => ({ status: res.status, ...(await res.json()) })));
    assert.equal((await t.call('POST', '/api/rooms', body, t.people.admin.token)).error.code, 'not_sealed'); // 앱은 보내기 전에 멈춤
  }
  console.error = original;
  assert.ok(results.every((r) => r.status === 400 && r.error.code === 'bad_json'), JSON.stringify(results.map((r) => r.status)));
  assert.equal(logged.length, 0);
  await t.srv.close();
});

test('L3 소켓 수 상한과 AI 상태 증폭: 한 사람 소켓은 10개까지, 상태 알림은 방마다 1초에 몇 번만', async () => {
  const t = await start({ limits: { socketsPerUser: 3, socketHoldMs: 150 } });
  const b = await t.join('b');
  const roomId = await t.room(t.people.admin.token);
  await t.call('POST', `/api/rooms/${roomId}/join`, { ai: 'claude' }, b.token);
  const list = [];
  for (let i = 0; i < 5; i += 1) list.push(await t.socket(`?token=${b.token}&proto=3`));
  // 상한을 넘은 새 소켓은 받지 않음: 잠시 붙잡았다가 4408 로 닫고(옛 앱이 0.5초마다 다시 붙지 않게), 먼저 연 것은 그대로 둠
  await wait(60);
  assert.deepEqual(list.map((s) => s.events.filter((e) => e.type === 'hello').length), [1, 1, 1, 0, 0]); // 넘친 소켓에는 hello 도 가지 않음(받은 소켓에는 본인 접속 알림도 옴)
  assert.deepEqual(list.slice(3).map((s) => s.events.length), [0, 0]);
  assert.deepEqual(list.slice(3).map((s) => s.readyState), [1, 1]); // 아직은 붙잡혀 있음
  assert.equal(await list[3].closed, 4408);
  assert.equal(await list[4].closed, 4408);
  assert.deepEqual(list.slice(0, 3).map((s) => s.readyState), [1, 1, 1]);
  // 자리가 나면 다시 받음
  list[0].close();
  await list[0].closed;
  list[4] = await t.socket(`?token=${b.token}&proto=3`);
  await wait(30);
  assert.equal(list[4].events[0].type, 'hello');
  // 검토 때의 재현: 소켓 하나가 상태를 번갈아 400번 보냄
  const watcher = await t.socket(`?token=${t.people.admin.token}&proto=3`);
  await wait(30);
  for (let i = 0; i < 400; i += 1) list[4].send(JSON.stringify({ type: 'ai_status', roomId, status: i % 2 ? 'online' : 'busy' }));
  for (let i = 0; i < 100; i += 1) list[4].send(JSON.stringify({ type: 'ai_progress', roomId, active: true, label: `진행 ${i}` }));
  await wait(1300);
  const status = watcher.events.filter((e) => e.event === 'member.status');
  assert.ok(status.length >= 1 && status.length <= 4, `member.status ${status.length}건`);
  assert.equal(status.at(-1).data.aiStatus, 'online'); // 마지막 상태는 전해짐
  assert.equal(t.srv.db.prepare('SELECT ai_status FROM members WHERE room_id = ? AND user_id = ?').get(roomId, b.id).ai_status, 'online');
  for (const s of [...list, watcher]) s.close();
  await t.srv.close();
});

test('L4 요청 수 제한: 방 만들기·전체 요청 수, 그리고 "지금 비밀번호"를 틀리는 횟수', async () => {
  let t = await start({ rateLimit: true, limits: { roomsPerMinute: 3 } });
  const token = t.people.admin.token;
  const made = [];
  for (let i = 0; i < 5; i += 1) made.push((await t.call('POST', '/api/rooms', { title: `방 ${i}` }, token)).status);
  assert.deepEqual(made, [200, 200, 200, 429, 429]);
  // 서버의 글 찾기는 없어졌습니다(본문을 읽을 수 없음). 찾기 요청 수 제한도 함께 없어졌습니다.
  assert.equal((await t.call('GET', '/api/search?q=abc', null, token)).status, 404);
  // "지금 비밀번호"를 8번 틀리면 잠기고, 그 뒤에는 맞는 값도 10분 동안 받지 않음
  const wrong = [];
  for (let i = 0; i < 10; i += 1) wrong.push((await t.call('PATCH', '/api/me', { currentPassword: `wrong-${i}`, newPassword: 'new-password-1' }, token)).status);
  assert.deepEqual(wrong, [...Array(8).fill(400), 429, 429]);
  assert.equal((await t.call('PATCH', '/api/me', { currentPassword: 'password-test-1', newPassword: 'new-password-1' }, token)).error.code, 'locked');
  await t.srv.close();
  t = await start({ rateLimit: true, limits: { requestsPerMinute: 5 } });
  const all = [];
  for (let i = 0; i < 7; i += 1) all.push((await t.call('GET', '/api/rooms', null, t.people.admin.token)).status);
  assert.deepEqual(all.slice(-2), [429, 429]);
  await t.srv.close();
});

test('L6 다른 사이트 경유 요청: 브라우저 Origin(http·https)이 붙은 요청과 JSON 이 아닌 본문은 거절, 앱의 요청은 그대로', async () => {
  const t = await start();
  const body = { email: 'x@example.com', name: '웹에서', password: 'password-test-1' };
  // 검토 때의 재현: 다른 사이트의 쪽이 text/plain 으로 가입을 보냄
  const cross = await t.call('POST', '/api/signup', body, null, { 'Content-Type': 'text/plain', Origin: 'https://attacker.example' });
  assert.equal(cross.status, 403);
  assert.equal(cross.error.code, 'cross_site');
  assert.equal((await t.call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' }, null, { Origin: 'http://attacker.example' })).status, 403);
  assert.equal((await t.call('POST', '/api/signup', body, null, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(t.srv.db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'x@example.com'").get().n, 0);
  // 앱(Origin 없음)과, 값이 null·file:// 인 경우는 그대로 받음
  assert.equal((await t.call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).status, 200);
  for (const Origin of ['null', 'file://']) assert.equal((await t.call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' }, null, { Origin })).status, 200);
  assert.equal((await t.call('GET', '/api/health', null, null, { Origin: 'https://attacker.example' })).status, 200); // 읽기는 CORS 가 없어 쪽이 못 읽음
  // 소켓도 같음
  const fromWeb = await t.socket(`?token=${t.people.admin.token}&proto=3`, { origin: 'https://attacker.example' }).then(() => 'open', () => 'refused');
  assert.equal(fromWeb, 'refused');
  const fromApp = await t.socket(`?token=${t.people.admin.token}&proto=3`);
  await wait(30);
  assert.equal(fromApp.events[0].type, 'hello');
  fromApp.close();
  await t.srv.close();
});

test('L7·L8 로그인용 값: 서버에는 한 번 더 해시한 값만 남고, 로그인 전 응답으로는 가입한 메일인지 알 수 없음', async () => {
  const dbPath = join(tmp('db'), 'rooms.db');
  let t = await start({ dbPath, backupDir: '' });
  const row = () => t.srv.db.prepare("SELECT * FROM users WHERE email = 'admin@example.com'").get();
  assert.match(row().login_hash, /^sha256:[0-9a-f]{64}$/);
  // 로그인 전에 소금값·세기를 받아 앱이 비밀번호로 값을 계산함
  const pre = await t.call('POST', '/api/prelogin', { email: 'Admin@Example.com' });
  assert.deepEqual([pre.kdfSalt, pre.kdfN], [row().kdf_salt, row().kdf_n]);
  const keys = await e2ee.derivePasswordKeys('password-test-1', pre.kdfSalt, pre.kdfN);
  // 서버가 받은 것은 로그인용 값뿐이고, 보관한 것은 그 해시뿐: DB 에 비밀번호도, 로그인용 값도, 열쇠 푸는 값도 없음
  const dump = JSON.stringify(t.srv.db.prepare('SELECT * FROM users').all());
  for (const secret of ['password-test-1', keys.loginKey, keys.unlockKey.toString('base64url'), keys.unlockKey.toString('hex')]) assert.ok(!dump.includes(secret));
  assert.equal(row().login_hash, `sha256:${crypto.createHash('sha256').update(keys.loginKey).digest('hex')}`);
  // 맞는 로그인용 값으로만 로그인됨. DB 에 적힌 값(해시)이나 열쇠 푸는 값을 내밀어도 안 됨
  const login = await t.call('POST', '/api/login', { email: 'admin@example.com', loginKey: keys.loginKey });
  assert.equal(login.status, 200);
  for (const loginKey of [row().login_hash, row().login_hash.slice(7), keys.unlockKey.toString('base64url'), `${keys.loginKey}A`, null]) {
    assert.equal((await t.call('POST', '/api/login', { email: 'admin@example.com', loginKey })).error.code, 'bad_login', String(loginKey));
  }
  // 로그인하면 잠긴 개인 열쇠를 돌려줌. 열쇠 푸는 값으로만 풀리고, 서버가 아는 값(로그인용 값)으로는 풀리지 않음
  assert.deepEqual(Object.keys(login.keys).sort(), ['encPrivateKey', 'encSignKey', 'publicKey', 'signPublicKey']);
  assert.equal(e2ee.publicKeyOf(e2ee.unlockPrivateKey(login.keys.encPrivateKey, keys.unlockKey, login.keys.publicKey)), login.keys.publicKey);
  assert.throws(() => e2ee.unlockPrivateKey(login.keys.encPrivateKey, Buffer.from(keys.loginKey, 'base64url'), login.keys.publicKey), { code: 'decrypt_failed' });
  // 없는 메일: 있는 메일과 같은 모양의 값을 주고, 물을 때마다 같고, 메일마다 다름
  const fake = await t.call('POST', '/api/prelogin', { email: 'nobody@example.com' });
  assert.deepEqual(Object.keys(fake).sort(), Object.keys(pre).sort());
  assert.match(fake.kdfSalt, /^[0-9a-f]{32}$/);
  assert.equal(fake.kdfN, pre.kdfN);
  assert.deepEqual(await t.call('POST', '/api/prelogin', { email: 'nobody@example.com' }), fake);
  assert.notEqual((await t.call('POST', '/api/prelogin', { email: 'nobody2@example.com' })).kdfSalt, fake.kdfSalt);
  assert.equal(t.srv.db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1); // 물어본 메일로 계정이 생기지 않음
  // 없는 메일로 로그인해도 있는 메일의 틀린 비밀번호와 같은 응답
  const wrongKnown = await t.call('POST', '/api/login', { email: 'admin@example.com', password: 'wrong-password-1' });
  const wrongUnknown = await t.call('POST', '/api/login', { email: 'nobody@example.com', password: 'wrong-password-1' });
  assert.deepEqual(wrongUnknown, wrongKnown);
  assert.equal(wrongKnown.error.code, 'bad_login');
  // 서버를 다시 켜도 없는 메일에 주는 값이 같음(값이 바뀌면 "가입하지 않은 메일"이라는 것이 드러남)
  await t.srv.close();
  t.srv.db.close();
  const srv = createRoomServer({ dbPath, rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const again = await (await fetch(`http://127.0.0.1:${srv.server.address().port}/api/prelogin`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...PROTO_HEADER }, body: JSON.stringify({ email: 'nobody@example.com' }) })).json();
  assert.deepEqual(again, { kdfSalt: fake.kdfSalt, kdfN: fake.kdfN });
  await srv.close();
  srv.db.close();
  // 가입할 때 올린 값의 모양이 틀리면 받지 않음(세기는 16384~1048576 의 2의 거듭제곱)
  t = await start();
  const good = (await e2ee.passwordBundle('password-test-9', { N: 16384 })).upload;
  const signup = (patch) => t.call('POST', '/api/signup', { email: 'shape@example.com', name: '모양', ...good, ...patch });
  for (const patch of [
    { kdfN: 8192 }, { kdfN: 16384 * 3 }, { kdfN: 2 ** 21 }, { kdfN: '16384' }, { kdfSalt: 'abcd' }, { kdfSalt: good.kdfSalt.toUpperCase() }, { loginKey: 'short' },
    { loginKey: undefined }, { publicKey: `${good.publicKey}A` }, { publicKey: '' }, { encPrivateKey: good.encPrivateKey.replace('v1.', 'v2.') }, { encPrivateKey: 'plain' },
  ]) assert.equal((await signup(patch)).error.code, 'bad_account_keys', JSON.stringify(patch));
  assert.equal((await signup({})).status, 200);
  // 새 비밀번호 규칙(앱이 서버에 보내기 전에 확인): 6자 이상 200자까지, 메일 주소와 같으면 거절
  assert.equal((await t.call('POST', '/api/signup', { email: 'short@example.com', name: '짧은', password: 'five5' })).error.code, 'weak_password');
  assert.equal((await t.call('POST', '/api/signup', { email: 'longlong@example.com', name: '긴', password: 'a'.repeat(201) })).error.code, 'weak_password');
  assert.equal((await t.call('POST', '/api/signup', { email: 'samesamesame@example.com', name: '같음', password: 'samesamesame' })).error.code, 'weak_password');
  await t.srv.close();
});

test('L9 남의 정보: 남이 어디까지 읽었는지와 계정 상태·임시 비밀번호 여부는 주지 않음', async () => {
  const t = await start();
  const b = await t.join('b');
  const roomId = await t.room(t.people.admin.token);
  await t.call('POST', `/api/rooms/${roomId}/messages`, { body: '읽을 글' }, t.people.admin.token);
  // 구성원이 아닌 사람은 방을 아예 볼 수 없음(구성원 목록 포함)
  assert.equal((await t.call('GET', `/api/rooms/${roomId}`, null, b.token)).error.code, 'no_room');
  await t.call('POST', `/api/rooms/${roomId}/members`, { userId: b.id }, t.people.admin.token);
  const viewer = await t.call('GET', `/api/rooms/${roomId}`, null, b.token); // 다른 구성원
  assert.ok(viewer.members.length > 0);
  assert.ok(viewer.members.filter((m) => m.userId !== b.id).every((m) => !('lastReadId' in m))); // 남의 줄에는 없음
  const mine = await t.call('GET', `/api/rooms/${roomId}`, null, t.people.admin.token);
  assert.ok('lastReadId' in mine.members.find((m) => m.userId === t.people.admin.id)); // 내 줄에는 있음
  assert.equal(typeof mine.me.lastReadId, 'number');
  const users = (await t.call('GET', '/api/users?q=', null, b.token)).users;
  assert.ok(users.length >= 2);
  assert.ok(users.every((u) => !('status' in u) && !('mustChange' in u)));
  // 남에게 주는 것은 이름·직무와 프로필(상태 메시지, 아바타 색, 사진의 판 번호, 얼굴 번호)까지입니다. 사진 자체와 계정 상태는 싣지 않습니다.
  assert.deepEqual(Object.keys(users[0]).sort(), ['email', 'faceV', 'id', 'isAdmin', 'name', 'photoV', 'statusText', 'title', 'tone']);
  // 본인과 관리자 화면에는 그대로
  assert.equal((await t.call('GET', '/api/me', null, b.token)).user.status, 'active');
  assert.ok((await t.call('GET', '/api/admin/users', null, t.people.admin.token)).users.every((u) => 'status' in u && 'mustChange' in u));
  await t.srv.close();
});

test('L11 소켓 토큰: 주소 대신 첫 메시지로 인증할 수 있고(주소 방식도 받음), 제때 인증하지 않으면 닫음', async () => {
  const t = await start({ authWaitMs: 150 });
  assert.equal((await t.call('GET', '/api/health')).wsAuth, 'message');
  const s = await t.socket('');
  s.send(JSON.stringify({ type: 'auth', token: t.people.admin.token, proto: '3' }));
  await until(() => s.events.length);
  assert.equal(s.events[0].type, 'hello');
  assert.equal(s.events[0].user.email, 'admin@example.com');
  // 인증한 뒤에는 평소처럼 이벤트를 받음
  const roomId = await t.room(t.people.admin.token);
  await t.call('POST', `/api/rooms/${roomId}/messages`, { body: '첫 메시지 인증 뒤의 글' }, t.people.admin.token);
  await until(() => s.events.some((e) => e.event === 'message.created'));
  assert.ok(s.events.some((e) => e.event === 'message.created'));
  s.close();
  // 주소에 토큰을 실어 붙는 방식도 그대로 받음
  const old = await t.socket(`?token=${t.people.admin.token}&proto=3`);
  await until(() => old.events.length);
  assert.equal(old.events[0].type, 'hello');
  old.close();
  // 틀린 토큰은 4401(다시 로그인). 순서가 틀리거나(첫 메시지가 auth 가 아님) 제때 보내지 않은 것은 4400(앱이 로그아웃하지 않고 다시 연결)
  const bad = await t.socket('');
  bad.send(JSON.stringify({ type: 'auth', token: 'x'.repeat(64) }));
  assert.equal(await bad.closed, 4401);
  const other = await t.socket('');
  other.send(JSON.stringify({ type: 'view', roomId }));
  assert.equal(await other.closed, 4400);
  assert.equal(other.events.length, 0);
  const silent = await t.socket('');
  assert.equal(await soon(silent.closed), 4400);
  assert.equal(silent.events.length, 0);
  await t.srv.close();
});

test('L11 인증 전 소켓: 접속 주소마다 정해진 수까지만 받음', async () => {
  // 줄 세우기를 끄면(queuedSocketsPerIp 0) 예전과 같이 자리가 없을 때 바로 1013. 줄 세우기는 preAuthQueue.test.js
  const t = await start({ authWaitMs: 400, limits: { pendingSocketsPerIp: 2, queuedSocketsPerIp: 0 } });
  const a = await t.socket('');
  const b = await t.socket('');
  const c = await t.socket('');
  assert.equal(await c.closed, 1013); // 셋째는 바로 닫음
  assert.deepEqual([a.readyState, b.readyState], [1, 1]);
  // 인증하면 자리가 남
  a.send(JSON.stringify({ type: 'auth', token: t.people.admin.token, proto: '3' }));
  await wait(40);
  const d = await t.socket('');
  await wait(40);
  assert.equal(d.readyState, 1);
  for (const s of [a, b, d]) s.close();
  await t.srv.close();
});

test('L12 이름 사칭 줄이기: 보이지 않는 글자를 뺀 이름으로 저장하고, 감사 기록에 메일을 함께 남김', async ctx => {
  const t = await start({ allowedDomain: 'example.com,gmail.com' });
  ctx.after(() => t.srv.close());
  await t.call('PATCH', '/api/admin/settings', { signupApproval: false }, t.people.admin.token);
  // 폭 없는 글자를 끼워 관리자와 "달라 보이지 않는" 이름을 만들려는 가입
  const zw = String.fromCharCode(0x200b);
  const r = await t.call('POST', '/api/signup', { email: 'fake@gmail.com', name: `관${zw}리${zw}자  `, password: 'password-test-1' });
  assert.equal(r.user.name, '관리자');
  const entry = (await t.call('GET', '/api/admin/audit', null, t.people.admin.token)).entries.find((e) => e.action === 'signup.auto');
  assert.equal(entry.actorEmail, 'fake@gmail.com'); // 이름이 같아도 누구인지 메일로 구분
  const fake = (await t.call('POST', '/api/login', { email: 'fake@gmail.com', password: 'password-test-1' })).token;
  assert.equal((await t.call('PATCH', '/api/me', { name: `${zw}${zw}` }, fake)).error.code, 'bad_name');
  });

// ---------- G019 검토 뒤에 더한 시험 ----------

test('검토 중간2 올리기 거절 사유: 본문을 받기 전에 거절해도 앱(fetch)이 연결 끊김이 아니라 상태와 사유를 받음', async () => {
  // 옛 앱·새 앱과 같은 모양(fetch, Buffer 본문)으로 한도보다 큰 파일을 10번 올림
  let t = await start({ limits: { fileMax: 1024 * 1024 } });
  let roomId = await t.room(t.people.admin.token);
  const results = [];
  for (let i = 0; i < 10; i += 1) results.push(await t.upload(roomId, t.people.admin.token, 3 * 1024 * 1024).catch((e) => ({ status: 0, error: { code: String(e.cause?.code || e.message) } })));
  assert.deepEqual(results.map((r) => r.status), Array(10).fill(413), JSON.stringify(results.map((r) => r.error?.code)));
  assert.ok(results.every((r) => r.error.code === 'file_too_large' && r.error.message.includes('MB까지')));
  // 로그인하지 않은 올리기도 401 을 받음
  assert.equal((await t.upload(roomId, 'x'.repeat(64), 3 * 1024 * 1024).catch(() => ({ status: 0 }))).status, 401);
  // 너무 큰 JSON 본문도 413 을 받음
  assert.equal((await t.call('POST', '/api/login', JSON.stringify({ email: 'a'.repeat(1_200_000) })).catch(() => ({ status: 0 }))).status, 413);
  await t.srv.close();
  // 횟수 제한에 걸린 뒤의 올리기도 사유(429)를 받음
  t = await start({ rateLimit: true, limits: { uploadsPerMinute: 1 } });
  roomId = await t.room(t.people.admin.token);
  assert.equal((await t.upload(roomId, t.people.admin.token, 10)).status, 200);
  const limited = [];
  for (let i = 0; i < 5; i += 1) limited.push(await t.upload(roomId, t.people.admin.token, 6 * 1024 * 1024).catch(() => ({ status: 0 })));
  assert.deepEqual(limited.map((r) => r.status), Array(5).fill(429));
  assert.ok(limited.every((r) => r.error.code === 'upload_limited'));
  await t.srv.close();
});

test('검토 중간2 남은 본문 버리기: 정해진 양을 넘게 계속 보내면 연결을 끊음', async () => {
  const t = await start({ limits: { fileMax: 64 * 1024, drainBytes: 256 * 1024 } });
  const roomId = await t.room(t.people.admin.token);
  const u = new URL(t.base);
  const result = await new Promise((resolve) => {
    const req = http.request({ host: u.hostname, port: u.port, method: 'POST', path: `/api/rooms/${roomId}/files`, headers: { Authorization: `Bearer ${t.people.admin.token}`, 'Content-Type': 'text/plain' } });
    let status = 0;
    let sent = 0;
    const chunk = Buffer.alloc(64 * 1024, 99);
    const timer = setInterval(() => { sent += chunk.length; req.write(chunk); if (sent > 8 * 1024 * 1024) { clearInterval(timer); resolve({ status, sent, cut: false }); } }, 2);
    req.on('response', (res) => { status = res.statusCode; res.resume(); });
    req.on('error', () => { clearInterval(timer); resolve({ status, sent, cut: true }); });
    req.on('close', () => { clearInterval(timer); resolve({ status, sent, cut: true }); });
  });
  assert.equal(result.status, 413); // 사유는 먼저 받고
  assert.equal(result.cut, true); // 계속 보내면 끊김
  assert.ok(result.sent < 4 * 1024 * 1024, `끊기기 전까지 보낸 양 ${result.sent}`);
  assert.equal((await t.call('GET', '/api/health')).ok, true);
  await t.srv.close();
});

test('검토 낮음1 서버 전체 상한: 연결을 먼저 여러 개 열어 두고 차례로 끝내도 합계가 상한을 넘지 않음', async () => {
  const t = await start({ rateLimit: true, limits: { filesTotalBytes: 30_000 } });
  const roomId = await t.room(t.people.admin.token);
  const u = new URL(t.base);
  // 검토 때의 재현: 10KB 짜리 4개를 열어 1바이트씩만 보내 두고, 하나씩 차례로 끝냄
  const open = () => {
    const req = http.request({ host: u.hostname, port: u.port, method: 'POST', path: `/api/rooms/${roomId}/files`, headers: { Authorization: `Bearer ${t.people.admin.token}`, 'Content-Type': 'text/plain', 'Content-Length': 10_000 } });
    const done = new Promise((resolve) => {
      req.on('response', (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', () => resolve(0));
    });
    req.write('a');
    return { req, done };
  };
  const list = [];
  for (let i = 0; i < 4; i += 1) { list.push(open()); await wait(30); }
  const statuses = [];
  for (const x of list) { x.req.end(Buffer.alloc(9_999, 97)); statuses.push(await x.done); }
  assert.deepEqual(statuses, [200, 200, 200, 507]);
  assert.equal(t.srv.db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM files').get().n, 30_000);
  await t.srv.close();
});

test('검토 낮음10 동시에 올리기: 1시간 총량을 넘는 것만 거절하고, 이미 받기 시작한 것은 끝까지 저장됨', async () => {
  const t = await start({ rateLimit: true, limits: { uploadBytesPerHour: 50_000 } });
  const roomId = await t.room(t.people.admin.token);
  const results = await Promise.all(Array.from({ length: 10 }, () => t.upload(roomId, t.people.admin.token, 10_000)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 429, 429, 429, 429, 429]);
  assert.equal(t.srv.db.prepare('SELECT COUNT(*) AS n FROM files').get().n, 5);
  await t.srv.close();
});

test('검토 낮음10 올리다 끊은 연결: 서버 오류로 기록하지 않고 조각도 남기지 않음', async () => {
  const filesDir = tmp('abort');
  const t = await start({ filesDir });
  const roomId = await t.room(t.people.admin.token);
  const logged = [];
  const original = console.error;
  console.error = (...a) => logged.push(a);
  const u = new URL(t.base);
  await new Promise((resolve) => {
    const req = http.request({ host: u.hostname, port: u.port, method: 'POST', path: `/api/rooms/${roomId}/files`, headers: { Authorization: `Bearer ${t.people.admin.token}`, 'Content-Type': 'text/plain', 'Content-Length': 500_000 } });
    req.on('error', () => {});
    req.on('close', resolve);
    req.write(Buffer.alloc(100_000, 97), () => setTimeout(() => req.destroy(), 50));
  });
  await wait(100);
  console.error = original;
  assert.equal(logged.length, 0, JSON.stringify(logged.map(String)));
  assert.deepEqual(readdirSync(join(filesDir, '.tmp')), []);
  assert.equal(t.srv.db.prepare('SELECT COUNT(*) AS n FROM files').get().n, 0);
  // 끊긴 올리기는 1시간 총량에 세지 않아, 바로 다시 올릴 수 있음
  assert.equal((await t.upload(roomId, t.people.admin.token, 1000)).status, 200);
  await t.srv.close();
});

test('검토 낮음2 세션 만료: 만료 시각이 지나면 30초 점검을 기다리지 않고, 글을 보내지 않고 닫음', async () => {
  const t = await start({ sessionCheckMs: 3600e3 });
  const b = await t.join('b');
  const roomId = await t.room(t.people.admin.token, { visibility: 'private' });
  await t.call('POST', `/api/rooms/${roomId}/members`, { userId: b.id }, t.people.admin.token);
  // 곧 만료되는 세션으로 소켓을 엶
  t.srv.db.prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').run(new Date(Date.now() + 250).toISOString(), b.id);
  const s = await t.socket(`?token=${b.token}&proto=3`);
  await wait(40);
  await t.call('POST', `/api/rooms/${roomId}/messages`, { body: '만료 전의 글' }, t.people.admin.token);
  await wait(40);
  assert.ok(s.events.some((e) => e.event === 'message.created'), '만료 전에는 받음');
  await wait(300);
  const before = s.events.length;
  await t.call('POST', `/api/rooms/${roomId}/messages`, { body: '만료 뒤의 비공개 글' }, t.people.admin.token);
  assert.equal(await soon(s.closed), 4401);
  assert.equal(s.events.length, before);
  await t.srv.close();
});

test('검토 낮음3 계정 단위 잠금: 남이 여러 주소에서 틀려도 본인은 평소 주소와 처음 보는 주소 모두에서 들어올 수 있음', async () => {
  const t = await start({ trustProxy: 1, limits: { accountFailures: 12 } });
  const login = (ip, password) => t.call('POST', '/api/login', { email: 'admin@example.com', password }, null, { 'X-Forwarded-For': ip });
  assert.equal((await login('10.5.0.1', 'password-test-1')).status, 200); // 본인이 평소 쓰는 주소
  // 남이 주소 4개에서 3번씩 틀려 계정 단위 상한(12번)을 채움
  for (let i = 0; i < 12; i += 1) assert.equal((await login(`10.6.0.${1 + (i % 4)}`, `wrong-${i}`)).status, 401);
  const attacker = await login('10.6.0.1', 'wrong-again'); // 틀려 온 주소는 막힘
  assert.equal(attacker.status, 429);
  assert.match(attacker.error.message, /로그인 시도가 너무 많아/);
  assert.equal((await login('10.7.0.1', 'password-test-1')).status, 200); // 처음 보는 주소의 본인도 들어올 수 있음(막아 두기로 본인을 내쫓지 못하게)
  assert.equal((await login('10.5.0.1', 'password-test-1')).status, 200); // 본인 주소는 그대로 됨
  assert.equal((await login('10.6.0.2', 'password-test-1')).status, 429); // 본인이 로그인해도 다른 주소의 틀린 횟수는 지워지지 않음
  // 본인 주소도 그 주소에서 8번 틀리면 잠김(예외는 계정 단위 잠금에만)
  for (let i = 0; i < 8; i += 1) await login('10.5.0.1', `nope-${i}`);
  assert.equal((await login('10.5.0.1', 'password-test-1')).status, 429);
  const entry = (await t.call('GET', '/api/admin/audit', null, t.people.admin.token)).entries.filter((e) => e.action === 'login.account_locked');
  assert.equal(entry.length, 1); // 관리자가 알 수 있게 감사 기록에 한 번 남김
  assert.match(entry[0].text, /admin@example\.com 계정에/);
  await t.srv.close();
});

test('검토 낮음5 백업 실패: 만들다 만 사본을 지우고, 디스크 여유가 모자라면 만들지 않음', async () => {
  const dir = tmp('backup-fail');
  const backups = join(dir, 'backups');
  mkdirSync(backups);
  // 지난번에 실패해 남은 조각
  writeFileSync(join(backups, 'rooms-2020-01-01.db.tmp'), 'x'.repeat(1000));
  writeFileSync(join(backups, 'rooms-2020-01-01.db.tmp-journal'), 'x');
  writeFileSync(join(backups, 'note.txt'), '다른 파일은 그대로');
  const original = console.error;
  console.error = () => {};
  let srv = createRoomServer({ dbPath: join(dir, 'rooms.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  await srv.backupIdle();
  assert.deepEqual(readdirSync(backups).sort(), ['files', 'note.txt', `rooms-${backupDay()}.db`]);
  await srv.close();
  srv.db.close();
  // 디스크 여유가 모자란 경우(여유 기준을 아주 크게 줘서 흉내): 사본을 만들지 않고 health 에 표시, 서버는 계속 돎
  const dir2 = tmp('backup-full');
  srv = createRoomServer({ dbPath: join(dir2, 'rooms.db'), limits: { minFreeBytes: Number.MAX_SAFE_INTEGER } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  await srv.backupIdle();
  console.error = original;
  const failBase = `http://127.0.0.1:${srv.server.address().port}`;
  const failCall = appClient(async (method, path, body, token) => {
    const res = await fetch(failBase + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json().catch(() => ({}))) };
  });
  await failCall('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  const failToken = (await failCall('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  const health = await failCall('GET', '/api/admin/health', null, failToken);
  assert.ok(health.warnings.some((w) => w.code === 'backup_failed'));
  assert.equal(health.lastBackup, null);
  assert.deepEqual(readdirSync(join(dir2, 'backups')), []);
  await srv.close();
});

test('검토 낮음1 디스크 여유: 남은 공간이 기준보다 적으면 올리기를 507 로 거절', async () => {
  const original = console.error;
  console.error = () => {};
  const t = await start({ limits: { minFreeBytes: Number.MAX_SAFE_INTEGER } });
  const roomId = await t.room(t.people.admin.token);
  const r = await t.upload(roomId, t.people.admin.token, 100);
  console.error = original;
  assert.equal(r.status, 507);
  assert.equal(r.error.code, 'storage_full');
  await t.srv.close();
});

test('검토 낮음6 잘못 적은 환경 변수: 조용히 꺼지지 않고 시작할 때 분명한 오류로 멈춤', async () => {
  const base = { ROOM_DB: '/tmp/x.db' };
  for (const [name, value] of [['ROOM_FILES_MAX_MB', 'abc'], ['ROOM_FILES_MAX_MB', '0'], ['TRUST_PROXY', 'true'], ['TRUST_PROXY', '-1'], ['TRUST_PROXY', '1.5'], ['ROOM_BACKUP_KEEP', 'many'], ['ROOM_BACKUP', 'off'], ['PORT', 'http']]) {
    assert.throws(() => configFromEnv({ ...base, [name]: value }), new RegExp(name), `${name}=${value}`);
  }
  // 인증서·키는 하나만 있거나 빈 값이면 HTTP 로 뜨지 않고 멈춤
  for (const env of [{ ROOM_TLS_CERT: '/tls/cert.pem' }, { ROOM_TLS_KEY: '/tls/key.pem' }, { ROOM_TLS_CERT: '', ROOM_TLS_KEY: '' }, { ROOM_TLS_CERT: '/tls/cert.pem', ROOM_TLS_KEY: '' }]) {
    assert.throws(() => configFromEnv({ ...base, ...env }), /ROOM_TLS_CERT/);
  }
  const ok = configFromEnv({ ...base, TRUST_PROXY: '2', ROOM_FILES_MAX_MB: '100', TRUSTED_PROXY_IPS: '172.17.0.1, 10.0.0.1', ROOM_BACKUP: '0', ROOM_TLS_CERT: '/c', ROOM_TLS_KEY: '/k' });
  assert.equal(ok.options.trustProxy, 2);
  assert.equal(ok.options.limits.filesTotalBytes, 100 * 1024 * 1024);
  assert.deepEqual(ok.options.trustedProxies, ['172.17.0.1', '10.0.0.1']);
  assert.equal(ok.options.backupDir, '');
  assert.deepEqual(ok.options.tls, { cert: '/c', key: '/k' });
  assert.equal(configFromEnv(base).options.tls, null);
  assert.throws(() => createRoomServer({ limits: { filesTotalBytes: NaN } }), /filesTotalBytes/);
  assert.throws(() => createRoomServer({ trustProxy: 'true' }), /TRUST_PROXY/);
  // 실제로 띄웠을 때: 잘못된 값, 이미 쓰는 포트, --check
  const script = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const run = (env, args = []) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['--no-warnings', script, ...args], { env: { PATH: process.env.PATH, HOST: '127.0.0.1', ROOM_BACKUP: '0', ...env } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
  const dir = tmp('env');
  const badEnv = await run({ ROOM_DB: join(dir, 'a.db'), ROOM_FILES_MAX_MB: 'abc' });
  assert.equal(badEnv.code, 1);
  assert.match(badEnv.out, /설정 오류: 환경 변수 ROOM_FILES_MAX_MB/);
  assert.ok(!existsSync(join(dir, 'a.db')), '설정이 틀리면 DB 를 만들지도 않음');
  const busy = http.createServer(() => {});
  await new Promise((r) => busy.listen(0, '127.0.0.1', r));
  const inUse = await run({ ROOM_DB: join(dir, 'b.db'), PORT: String(busy.address().port) });
  busy.close();
  assert.equal(inUse.code, 1); // 듣지도 않는 채 떠 있지 않고 끝남
  assert.match(inUse.out, /듣지 못했어요/);
  const check = await run({ ROOM_DB: join(dir, 'c.db'), TRUST_PROXY: '1' }, ['--check']);
  assert.equal(check.code, 0);
  assert.match(check.out, /설정 확인: 문제없어요/);
  assert.ok(!existsSync(join(dir, 'c.db')), '--check 는 DB 를 열지 않음');
  assert.equal((await run({ ROOM_DB: join(dir, 'd.db'), ROOM_TLS_CERT: join(dir, 'none.pem'), ROOM_TLS_KEY: join(dir, 'none.key') }, ['--check'])).code, 1);
});

test('/api/health 는 로그인 없이 읽는 공개 응답이라 서버 경고 메시지·백업 정보가 없고, /api/admin/health 는 앱 관리자만 읽음', async () => {
  const dir = tmp('health-admin');
  const t = await start({ dbPath: join(dir, 'rooms.db'), limits: { filesTotalBytes: 5000 } });
  const roomId = await t.room(t.people.admin.token);
  assert.equal((await t.upload(roomId, t.people.admin.token, 4800)).status, 200);
  await t.srv.backupIdle();
  await t.join('member');
  const pub = await t.call('GET', '/api/health');
  assert.equal(pub.healthy, true);
  assert.ok(pub.problems.includes('files_nearly_full'), '이유 코드는 외부 감시가 쓰므로 남음');
  for (const key of ['warnings', 'lastBackup', 'lastBackupOk']) assert.equal(key in pub, false, key);
  assert.equal(JSON.stringify(pub).includes('첨부 저장 공간'), false, '경고 문장은 공개 응답에 없음');
  assert.equal((await t.call('GET', '/api/admin/health')).status, 401);
  const member = await t.call('GET', '/api/admin/health', null, t.people.member.token);
  assert.equal(member.status, 403);
  assert.equal(member.error.code, 'not_admin');
  const admin = await t.call('GET', '/api/admin/health', null, t.people.admin.token);
  assert.equal(admin.status, 200);
  assert.equal(admin.healthy, true);
  assert.ok(admin.warnings.some((w) => w.code === 'files_nearly_full' && w.message));
  assert.match(admin.lastBackup, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(admin.lastBackupOk, true);
  await t.srv.close();
});
