// 서버 보관에서의 매일 백업(docs/e2ee-design.md 0절, server/src/backupWorker.js).
//   · DB 사본에는 글의 잠긴 본문이 그대로 들어갑니다(서버가 대화의 원본이므로 사본으로 되돌려도 대화가 남게). 평문은 없습니다.
//   · 첨부는 <백업 폴더>/files/<방>/<파일 번호> 로 새 파일만 복사합니다.
//   · 줄이 사라진 첨부(글 지움·방 삭제)는 사본에 .gone-<날짜> 꼬리를 붙여 두었다가 남기는 날 수(backupKeep) 뒤에 지웁니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, fileTransport, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { pruneDeploymentBackups } from '../src/backupRetention.js';

let srv, base, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-bak-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: join(dir, 'backups'), backupKeep: 3 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await srv.backupIdle();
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
const call = appClient(rawCall, { files: fileTransport(() => base) });
const saved = (roomId) => { try { return readdirSync(join(dir, 'backups', 'files', String(roomId))).sort(); } catch { return null; } };
const T = {};

test('준비: 혼자 쓰는 방에 글과 첨부', async () => {
  await call('POST', '/api/signup', { email: 'a@example.com', name: '가온', password: 'password-test-1' });
  T.token = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' })).token;
  T.room = (await call('POST', '/api/rooms', { title: '백업 방', ai: 'none' }, T.token)).room.id;
  T.f1 = (await call.content(T.token).uploadFile(T.room, Buffer.from('첫 첨부의 내용'), { name: '첫째.txt', mime: 'text/plain' })).id;
  T.m1 = (await call('POST', `/api/rooms/${T.room}/messages`, { body: '백업에 잠긴 채 들어갈 글', files: [T.f1] }, T.token)).messages[0].id;
});

test('DB 사본: 잠긴 본문이 들어 있고 무결성 확인을 통과하며, 평문은 어디에도 없음', async () => {
  const file = await srv.backupNow('2026-01-01');
  const live = srv.db.prepare('SELECT body FROM messages WHERE id = ?').get(T.m1).body;
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal(copy.prepare('SELECT body FROM messages WHERE id = ?').get(T.m1).body, live);
  assert.match(live, /^v1\./);
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  copy.close();
  const bytes = readFileSync(file);
  for (const plain of ['백업에 잠긴 채 들어갈 글', '첫 첨부의 내용', '첫째.txt']) assert.ok(!bytes.includes(Buffer.from(plain)), plain);
  const health = await rawCall('GET', '/api/health');
  assert.deepEqual([(await rawCall('GET', '/api/admin/health', null, T.token)).lastBackupOk, health.keeps, health.problems.includes('backup_failed')], [true, true, false]);
});

test('첨부 백업: 서버의 잠긴 바이트 그대로 복사하고, 다음 날에는 새 파일만 복사', async () => {
  assert.deepEqual(saved(T.room), [T.f1]);
  const copy1 = join(dir, 'backups', 'files', String(T.room), T.f1);
  assert.ok(readFileSync(copy1).equals(readFileSync(join(dir, 'files', String(T.room), T.f1))));
  assert.ok(!readFileSync(copy1).includes(Buffer.from('첫 첨부의 내용')));
  assert.equal(statSync(copy1).mode & 0o777, 0o600);
  const before1 = statSync(copy1).mtimeMs;
  T.f2 = (await call.content(T.token).uploadFile(T.room, Buffer.from('둘째 첨부'), { name: '둘째.txt', mime: 'text/plain' })).id;
  T.m2 = (await call('POST', `/api/rooms/${T.room}/messages`, { body: '둘째 글', files: [T.f2] }, T.token)).messages[0].id;
  await new Promise((r) => setTimeout(r, 20));
  await srv.backupNow('2026-01-02');
  assert.deepEqual(saved(T.room), [T.f1, T.f2].sort());
  assert.equal(statSync(copy1).mtimeMs, before1, '이미 있는 사본은 다시 복사하지 않음');
});

test('첨부 백업은 보통 파일만 복사: 심볼릭 링크는 따라가지 않고, 번호 모양이 아닌 줄은 건너뜀', async () => {
  // 서버 폴더 밖의 파일을 가리키는 링크가 첨부 자리에 놓여 있고(서버 디스크를 조작), DB 의 파일 번호가 경로처럼 생긴 경우
  const secret = join(dir, 'outside-secret.txt');
  writeFileSync(secret, '백업 폴더로 복사되면 안 되는 파일');
  const at = new Date().toISOString();
  const me = srv.db.prepare('SELECT id FROM users LIMIT 1').get().id;
  srv.db.prepare('INSERT INTO files (id, room_id, size, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?)').run('linked', T.room, 10, me, at);
  symlinkSync(secret, join(dir, 'files', String(T.room), 'linked'));
  srv.db.prepare('INSERT INTO files (id, room_id, size, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?)').run('../../outside-secret.txt', T.room, 10, me, at);
  await srv.backupNow('2025-12-31');
  assert.deepEqual(saved(T.room), [T.f1, T.f2].sort());
  assert.ok(!existsSync(join(dir, 'backups', 'outside-secret.txt')));
  srv.db.prepare("DELETE FROM files WHERE id IN ('linked', '../../outside-secret.txt')").run();
  rmSync(join(dir, 'files', String(T.room), 'linked'), { force: true });
});

test('글을 지우면 그 첨부의 사본은 바로 지우지 않고 표시해 두었다가 남기는 날 수 뒤에 지움', async () => {
  await call('DELETE', `/api/rooms/${T.room}/messages/${T.m1}`, null, T.token);
  await srv.backupNow('2026-01-03');
  assert.deepEqual(saved(T.room), [`${T.f1}.gone-2026-01-03`, T.f2].sort());
  await srv.backupNow('2026-01-05');
  assert.deepEqual(saved(T.room), [`${T.f1}.gone-2026-01-03`, T.f2].sort(), '이틀 뒤에는 아직 남음(3일 치 DB 사본이 그 첨부를 가리킬 수 있음)');
  await srv.backupNow('2026-01-06');
  assert.deepEqual(saved(T.room), [T.f2]);
});

test('방을 삭제하면 그 방의 첨부 사본과 오래된 DB 사본을 보존 기간에 맞춰 정리한다', async () => {
  assert.equal((await call('DELETE', `/api/rooms/${T.room}`, null, T.token)).deleted, true);
  assert.ok(!existsSync(join(dir, 'files', String(T.room))));
  await srv.backupNow('2026-01-07');
  assert.deepEqual(saved(T.room), [`${T.f2}.gone-2026-01-07`]);
  await srv.backupNow('2026-01-10');
  assert.equal(saved(T.room), null, '빈 방 폴더도 지움');
  const left = readdirSync(join(dir, 'backups')).sort();
  // 백업이 없던 날짜를 건너뛰어도 지난 사본을 보존 기간 너머로 남기지 않습니다.
  assert.ok(left.includes('files') && left.includes('rooms-2026-01-10.db') && !left.includes('rooms-2026-01-07.db') && !left.includes('rooms-2026-01-01.db'), left.join(' '));
});

test('같은 날의 DB 백업이 이미 있어도 만료된 DB와 첨부 사본만 정리한다', async () => {
  const backupRoot = join(dir, 'backups');
  const archive = join(backupRoot, 'files', '30001');
  mkdirSync(archive, { recursive: true });
  const old = join(backupRoot, 'rooms-2026-01-07.db');
  const within = join(backupRoot, 'rooms-2026-01-08.db');
  const odd = join(backupRoot, 'rooms-2026-02-30.db');
  writeFileSync(old, 'stale DB fixture');
  writeFileSync(old + '-wal', 'stale WAL fixture');
  writeFileSync(within, 'in-range DB fixture');
  writeFileSync(odd, 'invalid backup date fixture');
  writeFileSync(join(archive, 'old-file.gone-2026-01-07'), 'expired');
  writeFileSync(join(archive, 'new-file.gone-2026-01-08'), 'retained');
  writeFileSync(join(archive, 'source-removed'), 'was live in this day');
  const outside = join(dir, 'outside-archive');
  mkdirSync(outside);
  writeFileSync(join(outside, 'unrelated.gone-2026-01-07'), 'unrelated');
  symlinkSync(outside, join(backupRoot, 'files', '30002'));
  assert.ok(await srv.backupNow('2026-01-10'));
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(old + '-wal'), false);
  assert.equal(existsSync(within), true);
  assert.equal(existsSync(odd), true);
  assert.equal(existsSync(join(archive, 'old-file.gone-2026-01-07')), false);
  assert.equal(existsSync(join(archive, 'new-file.gone-2026-01-08')), true);
  assert.equal(existsSync(join(archive, 'source-removed.gone-2026-01-10')), true);
  assert.equal(readFileSync(join(outside, 'unrelated.gone-2026-01-07'), 'utf8'), 'unrelated');
});

test('새 DB 사본을 만들 수 없어도 보존 기간이 지난 일일 DB와 첨부 백업은 남기지 않는다', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-retention-disk-'));
  const service = createRoomServer({ dbPath: join(root, 'rooms.db'), backupKeep: 3, limits: { minFreeBytes: Number.MAX_SAFE_INTEGER } });
  t.after(async () => { await service.close(); service.db.close(); rmSync(root, { recursive: true, force: true }); });
  const backups = join(root, 'backups');
  const files = join(backups, 'files', '1');
  mkdirSync(files, { recursive: true });
  const old = join(backups, 'rooms-2026-01-02.db');
  const recent = join(backups, 'rooms-2026-01-03.db');
  const attachment = join(files, 'old.gone-2026-01-02');
  writeFileSync(old, 'expired');
  writeFileSync(recent, 'keep');
  writeFileSync(attachment, 'expired');
  assert.equal(await service.backupNow('2026-01-05'), null);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(attachment), false);
  assert.equal(existsSync(recent), true);
});

test('배포 사본은 시간 기준으로 만료되며 최근 사본과 수동 파일·심볼릭 링크를 보존한다', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-deploy-retention-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const make = (name) => {
    const folder = join(root, name);
    mkdirSync(folder);
    writeFileSync(join(folder, 'rooms.db'), 'backup fixture');
    return folder;
  };
  const oldDeploy = make('pre-deploy-20260107-120000');
  const oldFailed = make('failed-20260106-180000-2');
  const outside = make('operator-hold');
  const untouched = make('pre-deploy-20260107-120001');
  const badDate = make('pre-deploy-20260230-235959');
  const recent = make('failed-20260109-103000');
  writeFileSync(join(oldDeploy, 'rooms.db.signup-grant.key'), 'old fixture secret');
  for (const name of ['rooms.db.svc-secret.key', 'rooms.db.svc-secret.key.next']) writeFileSync(join(oldDeploy, name), 'test key');
  writeFileSync(join(oldFailed, 'keep.txt'), 'operator evidence');
  symlinkSync(outside, join(root, 'pre-deploy-20260101-120000'));
  symlinkSync(join(outside, 'rooms.db'), join(oldFailed, 'online-snapshot.db'));

  const now = Date.parse('2026-01-10T12:00:00.000Z');
  assert.equal(pruneDeploymentBackups(root, { now, keepDays: 3 }), 5);
  assert.ok(!existsSync(oldDeploy));
  assert.ok(!existsSync(join(oldFailed, 'rooms.db')));
  assert.equal(readFileSync(join(oldFailed, 'keep.txt'), 'utf8'), 'operator evidence');
  assert.ok(existsSync(join(outside, 'rooms.db')));
  assert.ok(existsSync(join(untouched, 'rooms.db')));
  assert.ok(existsSync(join(badDate, 'rooms.db')));
  assert.ok(existsSync(join(recent, 'rooms.db')));
});
