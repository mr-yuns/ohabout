// 서버 보관(docs/e2ee-design.md 0절): 방 서버는 잠긴 글과 첨부를 방이 삭제될 때까지 갖고 있습니다.
// 보관 기한(예전의 ROOM_KEEP_DAYS, 30일)은 없어졌습니다: 오래된 글도, 방에서 나가거나 계정이 중지돼도, 구성원이 없는 보관된 방도 내용이 남습니다.
// 내용을 지우는 것은 글쓴이의 글 지우기, 방 삭제, 1:1 대화를 둘 다 나갔을 때(dmClear.test.js)뿐입니다.
// 서버에 실제로 남은 것은 DB 와 디스크를 직접 보고, 풀리는지는 앱과 같은 암호 코드(support/)로 확인합니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { appClient, fileTransport, PROTO } from './support/client.js';
import { configFromEnv, createRoomServer } from '../src/server.js';

const DAY = 864e5;
let srv, base, dir;
const start = async () => {
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
};
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-keep-'));
  await start();
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
// 보관소가 없는 앱 흉내: 서버가 주는 잠긴 값을 풀어서만 봅니다(새 기기와 같음).
const call = appClient(rawCall, { files: fileTransport(() => base) });
const filesOnDisk = () => {
  const out = [];
  const walk = (p) => { for (const n of readdirSync(p)) { const f = join(p, n); if (statSync(f).isDirectory()) walk(f); else out.push(f); } };
  walk(join(dir, 'files'));
  return out;
};
const sealedCount = (roomId) => srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND kind != 'system' AND deleted = 0 AND body != ''").get(roomId).n;

const P = {};
const T = {};
const orgApprovers = new Map();

test('준비: 두 사람이 비공개 방에서 글·첨부·판정·AI 지침을 남김', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜']]) {
    const email = key === 'b' ? 'b@gmail.com' : `${key}@example.com`;
    const made = await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
    if (key !== 'a') {
      const domain = email.split('@')[1];
      if (made.user.approvalBy === 'org') {
        const approver = orgApprovers.get(domain);
        assert.ok(approver, `회사 ${domain} 승인자가 없습니다.`);
        const approved = await rawCall('PATCH', `/api/org/users/${made.user.id}`, { status: 'active', spaceKeys: [] }, approver.token);
        assert.equal(approved.status, 200);
      } else {
        const approved = await rawCall('POST', `/api/admin/users/${made.user.id}`, { status: 'active', orgAdmin: false }, P.a.token);
        assert.equal(approved.status, 200);
      }
    }
    const out = await call('POST', '/api/login', { email, password: 'password-test-1' });
    assert.equal(out.status, 200, JSON.stringify(out));
    P[key] = { id: out.user.id, token: out.token };
    if (out.user.orgAdmin) orgApprovers.set(email.split('@')[1], P[key]);
  }
  await rawCall('GET', `/api/users?q=${encodeURIComponent('b@gmail.com')}`, undefined, P.a.token);
  await rawCall('GET', `/api/users?q=${encodeURIComponent('c@example.com')}`, undefined, P.a.token);
  T.room = (await call('POST', '/api/rooms', { title: '보관 방', visibility: 'private', role: '기획', ai: 'claude', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token)).room.id;
  await rawCall('POST', `/api/rooms/${T.room}/members`, { userId: P.b.id }, P.a.token);
  await rawCall('POST', `/api/rooms/${T.room}/members`, { userId: P.c.id }, P.a.token);
  for (const k of ['b', 'c']) await call('POST', `/api/rooms/${T.room}/join`, { role: '개발', ai: 'claude' }, P[k].token);
  const room = `/api/rooms/${T.room}`;
  const file = await call.content(P.a.token).uploadFile(T.room, Buffer.from('첨부 내용'), { name: '자료.txt', mime: 'text/plain' });
  T.file = file.id;
  T.chat = (await call('POST', `${room}/messages`, { body: '오래된 글', files: [file.id] }, P.a.token)).messages[0];
  T.question = (await call('POST', `${room}/messages`, { kind: 'question', body: '질문입니다', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  [T.draft, T.request] = (await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: T.question.id, body: '답입니다', meta: { title: '답 제목' } }, P.b.token)).messages;
  await call('POST', `${room}/decisions`, { requestId: T.request.id, outcome: 'conditional', note: '승인 메모' }, P.b.token);
  await call('PATCH', room, { aiGuide: '이 방의 지침' }, P.a.token);
  assert.equal(filesOnDisk().length, 1);
  T.sealed = sealedCount(T.room);
  assert.ok(T.sealed >= 5);
});

test('오래된 글도 지우지 않음: 400일 전 글로 만들고 매시 정리를 돌려도 본문과 첨부가 그대로이고 풀림', async () => {
  const old = new Date(Date.now() - 400 * DAY).toISOString();
  srv.db.prepare('UPDATE messages SET created_at = ? WHERE room_id = ?').run(old, T.room);
  srv.db.prepare('UPDATE files SET created_at = ? WHERE room_id = ?').run(old, T.room);
  srv.purge();
  assert.equal(sealedCount(T.room), T.sealed);
  assert.equal(filesOnDisk().length, 1);
  // 서버가 주는 값 그대로: 잠긴 본문이 있고 "내용이 지워진 글" 표시가 없음
  const raw = await rawCall('GET', `/api/rooms/${T.room}`, null, P.b.token);
  const row = raw.messages.find((m) => m.id === T.chat.id);
  assert.ok(row.body.startsWith('v1.'));
  assert.equal(row.purged, undefined);
  assert.ok(!JSON.stringify(raw).includes('오래된 글'), '서버에는 잠긴 값만 있음');
  // 앱이 풀면 글·첨부·판정·지침이 모두 보임
  const snap = await call('GET', `/api/rooms/${T.room}`, null, P.b.token);
  assert.deepEqual([snap.messages.find((m) => m.id === T.chat.id).body, snap.messages.find((m) => m.id === T.chat.id).locked], ['오래된 글', undefined]);
  assert.equal(snap.room.aiGuide, '이 방의 지침');
  assert.deepEqual(snap.decisions.map((d) => [d.title, d.note]), [['답 제목', '승인 메모']]);
  const got = await call.content(P.b.token).downloadFile(T.room, T.file);
  assert.deepEqual([got.bytes.toString(), got.name], ['첨부 내용', '자료.txt']);
});

test('서버를 다시 켜도(시작 때의 정리) 그대로', async () => {
  await srv.close();
  await start();
  assert.equal(sealedCount(T.room), T.sealed);
  assert.equal(filesOnDisk().length, 1);
  assert.equal((await call('GET', `/api/rooms/${T.room}/messages/${T.chat.id}`, null, P.c.token)).message.body, '오래된 글');
});

test('방에서 나가거나 계정이 중지돼도 그 방의 글과 첨부는 남음', async () => {
  assert.equal((await call('POST', `/api/rooms/${T.room}/leave`, {}, P.c.token)).ok, true);
  assert.equal(sealedCount(T.room), T.sealed);
  await call('POST', `/api/admin/users/${P.b.id}`, { status: 'disabled' }, P.a.token);
  srv.purge();
  assert.equal(sealedCount(T.room), T.sealed);
  assert.equal(filesOnDisk().length, 1);
  await call('POST', `/api/admin/users/${P.b.id}`, { status: 'active', orgAdmin: false }, P.a.token);
  P.b.token = (await call('POST', '/api/login', { email: 'b@gmail.com', password: 'password-test-1' })).token;
  await call.syncAll();
  // 다시 로그인한 나래(보관소 없음)가 중지돼 있던 동안에도 남아 있던 글을 풂
  assert.equal((await call('GET', `/api/rooms/${T.room}/messages/${T.chat.id}`, null, P.b.token)).message.body, '오래된 글');
});

test('글쓴이가 지운 글은 본문과 첨부가 서버에서 지워짐(남기는 삭제)', async () => {
  const room = `/api/rooms/${T.room}`;
  const file = await call.content(P.a.token).uploadFile(T.room, Buffer.from('지울 첨부'), { name: '지움.txt', mime: 'text/plain' });
  const m = (await call('POST', `${room}/messages`, { body: '지울 글', files: [file.id] }, P.a.token)).messages[0];
  assert.equal(filesOnDisk().length, 2);
  assert.equal((await call('DELETE', `${room}/messages/${m.id}`, null, P.a.token)).message.deleted, true);
  assert.equal(srv.db.prepare('SELECT body FROM messages WHERE id = ?').get(m.id).body, '');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM files WHERE id = ?').get(file.id).n, 0);
  assert.equal(filesOnDisk().length, 1);
});

test('구성원이 없는 보관된 방: 서버를 다시 켜도 내용이 남고, 다시 열면 풀림', async () => {
  // 혼자 쓰던 방의 주인이 팀 공간에서 빠지면 방이 구성원 0명으로 보관됩니다. 예전에는 받을 사람이 없어 시작 때 내용을 비웠습니다.
  // 공개 메일 사람과 함께 쓰는 공간이라 여러 회사 프로젝트로 만듭니다(회사 워크스페이스에는 같은 회사 사람만 들어감).
  const everyone = (await call('GET', '/api/spaces', null, P.c.token)).spaces.find((x) => x.isDefault).id;
  const space = (await call('POST', '/api/spaces', { name: '보관 공간', parentId: everyone, project: true }, P.c.token)).space.id;
  await rawCall('GET', `/api/users?q=${encodeURIComponent('b@gmail.com')}`, undefined, P.c.token);
  const addedB = await rawCall('POST', `/api/spaces/${space}/members`, { userId: P.b.id }, P.c.token);
  assert.equal(addedB.status, 200, JSON.stringify(addedB));
  await call.syncAll();
  const created = await call('POST', '/api/rooms', { title: '혼자 방', spaceId: space, ai: 'none' }, P.b.token);
  assert.equal(created.status, 200, created.error?.message);
  const roomId = created.room.id;
  const file = await call.content(P.b.token).uploadFile(roomId, Buffer.from('혼자 방 첨부'), { name: '혼자.txt', mime: 'text/plain' });
  const m = (await call('POST', `/api/rooms/${roomId}/messages`, { body: '혼자 쓴 글', files: [file.id] }, P.b.token)).messages[0];
  assert.equal((await call('DELETE', `/api/spaces/${space}/members/${P.b.id}`, null, P.c.token)).status, 200);
  assert.deepEqual([srv.db.prepare('SELECT COUNT(*) AS n FROM members WHERE room_id = ?').get(roomId).n, srv.db.prepare('SELECT archived FROM rooms WHERE id = ?').get(roomId).archived], [0, 1]);
  await srv.close();
  await start();
  srv.purge();
  assert.ok(srv.db.prepare('SELECT body FROM messages WHERE id = ?').get(m.id).body.startsWith('v1.'));
  assert.equal(srv.db.prepare('SELECT size FROM files WHERE id = ?').get(file.id).size > 0, true);
  // 만든 사람이 공간에 돌아와 방을 다시 엶: 이전 글과 첨부가 풀림
  assert.equal((await call('POST', `/api/spaces/${space}/members`, { userId: P.b.id }, P.c.token)).status, 200);
  await call.syncAll();
  const opened = await call('POST', `/api/rooms/${roomId}/reopen`, {}, P.b.token);
  assert.equal(opened.status, 200);
  await call.syncAll();
  // 다시 연 사람은 처음 글부터 봄(이전 대화 보이기, 기본 켬). 안 읽은 글로 쏟아지지는 않음
  assert.deepEqual(opened.messages.filter((x) => x.kind === 'chat').map((x) => x.body), ['혼자 쓴 글']);
  assert.equal(opened.unreadCount, 0);
  assert.equal((await call.content(P.b.token).downloadFile(roomId, file.id)).bytes.toString(), '혼자 방 첨부');
});

test('더는 쓰지 않는 설정: ROOM_KEEP_DAYS·ROOM_ACK_REQUIRE 는 읽지 않고(잘못된 값이어도 멈추지 않음) 시작할 때 한 줄 알림', async () => {
  const conf = configFromEnv({ ROOM_DB: '/tmp/x.db', ROOM_KEEP_DAYS: '30', ROOM_ACK_REQUIRE: '1' });
  assert.deepEqual(conf.unused, ['ROOM_KEEP_DAYS', 'ROOM_ACK_REQUIRE']);
  assert.equal('keepDays' in conf.options, false);
  assert.equal('ackHeader' in conf.options, false);
  assert.deepEqual(configFromEnv({ ROOM_DB: '/tmp/x.db', ROOM_KEEP_DAYS: 'abc' }).unused, ['ROOM_KEEP_DAYS']);
  assert.deepEqual(configFromEnv({ ROOM_DB: '/tmp/x.db' }).unused, []);
  const probe = http.createServer(() => {});
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = String(probe.address().port);
  await new Promise((r) => probe.close(r));
  const d = mkdtempSync(join(tmpdir(), 'ohabout-keep-env-'));
  const script = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const child = spawn(process.execPath, ['--no-warnings', script], { env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: port, ROOM_BACKUP: '0', ROOM_DB: join(d, 'a.db'), ROOM_KEEP_DAYS: '30' } });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  for (let i = 0; i < 80 && !/unused_setting/.test(out); i += 1) await new Promise((r) => setTimeout(r, 100));
  child.kill('SIGKILL');
  rmSync(d, { recursive: true, force: true });
  const line = out.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l?.msg === 'unused_setting');
  assert.ok(line, out);
  assert.equal(line.name, 'ROOM_KEEP_DAYS');
  assert.match(line.action, /더는 쓰지 않는 설정/);
});
