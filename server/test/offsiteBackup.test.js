import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createRoomServer } from '../src/server.js';
import { openAccountDeletionJournal } from '../src/accountDeletion.js';
import { appClient, e2ee, fileTransport, PROTO_HEADER } from './support/client.js';

const tool = new URL('../src/offsiteBackup.js', import.meta.url).pathname;
const available = ['gpg', 'tar'].every((cmd) => spawnSync(cmd, ['--version']).status === 0);
const run = (...args) => new Promise((resolve) => {
  execFile(process.execPath, ['--no-warnings', tool, ...args], { encoding: 'utf8', timeout: 30_000 },
    (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
});

test('외부 백업은 DB·첨부·복구 키·삭제 기록을 함께 잠그고 온전한 사본만 새 폴더로 복원한다', {
  skip: available ? false : 'GnuPG와 tar가 설치된 운영 환경에서 실행',
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-offsite-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'live');
  const outside = join(root, 'outside');
  mkdirSync(outside);
  const dbPath = join(source, 'rooms.db');
  const srv = createRoomServer({ dbPath, accountDeletionEnabled: true, backupDir: '' });
  t.after(async () => { await srv.close(); srv.db.close(); });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + srv.server.address().port;
  const raw = async (method, path, body, token) => {
    const response = await fetch(origin + path, { method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw, { files: fileTransport(() => origin), approve: 'grant' });
  const user = { email: 'backup-test@gmail.com', name: 'Backup fixture', password: 'offsite-test-fixture' };
  assert.equal((await app('POST', '/api/signup', user)).status, 200);
  const { token } = await app('POST', '/api/login', user);
  const author = { ...user, email: 'erased@gmail.com', name: '탈퇴할 시험 계정' };
  const registered = await app('POST', '/api/signup', author);
  assert.equal(registered.status, 200);
  assert.equal((await app('POST', '/api/admin/users/' + registered.user.id, { status: 'active', orgAdmin: false }, token)).status, 200);
  const login = await app('POST', '/api/login', author);
  assert.equal(login.status, 200);
  const lookup = await app('GET', `/api/users?q=${encodeURIComponent(author.email)}`, undefined, token);
  assert.ok(lookup.users.some((person) => person.id === login.user.id));
  const { room } = await app('POST', '/api/rooms', { title: '격리 사본', invite: [{ userId: login.user.id }] }, token);
  await app.syncAll();
  const upload = await app.content(token).uploadFile(room.id, Buffer.from('encrypted attachment fixture'), { name: 'fixture.txt', mime: 'text/plain' });
  assert.equal((await app('POST', `/api/rooms/${room.id}/messages`, { body: '첨부 확인', files: [upload.id] }, token)).status, 200);
  const removedUpload = await app.content(login.token).uploadFile(room.id, Buffer.from('remove attachment'), { name: 'erased.txt', mime: 'text/plain' });
  const authored = await app('POST', `/api/rooms/${room.id}/messages`, { body: '탈퇴 후 없어질 글', files: [removedUpload.id] }, login.token);
  assert.equal(authored.status, 200);
  const exported = await raw('POST', '/api/feedback', { kind: 'issue', title: '외부 전송한 시험 글', body: '격리 시험 설명' }, login.token);
  assert.equal(exported.status, 200);
  srv.db.prepare('UPDATE feedback SET issue_url = ?, issue_tries = 1 WHERE id = ?')
    .run('https://gitlab.example.invalid/demo/project/-/issues/1', exported.id);
  const feedback = await raw('POST', '/api/feedback', { kind: 'issue', title: '시험 개선 요청', body: '시험 설명' }, token);
  assert.equal(feedback.status, 200);
  const feedbackBytes = Buffer.from('plain feedback test fixture');
  const feedbackPath = join('feedback', String(feedback.id), 'fixture-document');
  mkdirSync(join(source, 'feedback', String(feedback.id)), { recursive: true });
  writeFileSync(join(source, feedbackPath), feedbackBytes);
  srv.db.prepare('INSERT INTO feedback_files (id, feedback_id, name, mime, size, path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('fixture-document', feedback.id, 'fixture.txt', 'text/plain', feedbackBytes.length, feedbackPath, new Date().toISOString());
  const fixture = '시험 데이터의 복구 기준';
  srv.db.prepare("INSERT INTO meta (key, value) VALUES ('offsite_fixture', ?)").run(fixture);
  const key = join(root, 'backup-key');
  const wrong = join(root, 'wrong-key');
  for (const path of [key, wrong]) writeFileSync(path, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
  const archive = join(outside, 'backup.tar.gpg');
  const sequenceAtBackup = srv.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'messages'").get().seq;
  const saved = await run('create', source, archive, key);
  assert.equal(saved.status, 0, saved.stderr);
  assert.match(saved.stdout, /첨부 3개/);
  assert.ok(!readFileSync(archive).includes(Buffer.from(fixture)));
  assert.ok(!readFileSync(archive).includes(feedbackBytes));
  assert.notEqual((await run('create', source, archive, key)).status, 0);
  const rejected = join(root, 'rejected');
  assert.notEqual((await run('restore', archive, rejected, wrong)).status, 0);
  assert.equal(existsSync(rejected), false);
  const altered = join(outside, 'incomplete.tar.gpg');
  writeFileSync(altered, readFileSync(archive).subarray(0, -20));
  assert.notEqual((await run('restore', altered, rejected, key)).status, 0);
  assert.equal(existsSync(rejected), false);
  const target = join(root, 'restored');
  const missingJournal = await run('restore', archive, target, key);
  assert.notEqual(missingJournal.status, 0);
  assert.match(missingJournal.stderr, /최신 삭제 기록/);
  assert.equal(existsSync(target), false);
  const oldJournal = join(outside, 'older-deletions.gpg');
  assert.equal((await run('journal', source, oldJournal, key)).status, 0);
  const other = join(root, 'other-server');
  const foreign = createRoomServer({ dbPath: join(other, 'rooms.db'), accountDeletionEnabled: true, backupDir: '' });
  await foreign.close();
  foreign.db.close();
  const unrelated = join(outside, 'unrelated-deletions.gpg');
  assert.equal((await run('journal', other, unrelated, key)).status, 0);
  const foreignRestore = await run('restore', archive, rejected, key, '--deletion-journal', unrelated);
  assert.notEqual(foreignRestore.status, 0);
  assert.match(foreignRestore.stderr, /서버 번호/);
  assert.equal(existsSync(rejected), false);
  const result = await run('restore', archive, target, key, '--deletion-journal', oldJournal);
  assert.equal(result.status, 0, result.stderr);
  const db = new DatabaseSync(join(target, 'rooms.db'), { readOnly: true });
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'offsite_fixture'").get()?.value, fixture);
  const restoredSequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'messages'").get().seq;
  db.close();
  assert.equal(restoredSequence, sequenceAtBackup + 1_000_000);
  assert.deepEqual(readFileSync(join(target, 'rooms.db.signup-grant.key')), readFileSync(dbPath + '.signup-grant.key'));
  assert.ok(existsSync(join(target, 'account-deletions-rooms.db.sqlite')));
  const attached = join('files', String(room.id), upload.id);
  const bytes = readFileSync(join(source, attached));
  assert.deepEqual(readFileSync(join(target, attached)), bytes);
  assert.deepEqual(readFileSync(join(target, feedbackPath)), feedbackBytes);
  const linked = join(outside, 'linked.tar.gpg');
  const moved = join(outside, 'copied-files');
  renameSync(join(source, 'files'), moved);
  symlinkSync(moved, join(source, 'files'));
  assert.notEqual((await run('create', source, linked, key)).status, 0);
  assert.equal(existsSync(linked), false);
  rmSync(join(source, 'files'));
  renameSync(moved, join(source, 'files'));

  const requestId = randomUUID();
  const { serverId } = await raw('GET', '/api/health');
  const { kdfSalt, kdfN } = await raw('POST', '/api/prelogin', { email: author.email });
  const { loginKey } = await e2ee.derivePasswordKeys(author.password, kdfSalt, kdfN);
  const signed = JSON.stringify(['ohabout/account-deletion/sign/v1', serverId, login.user.id, requestId]);
  const deleted = await raw('POST', '/api/me/account-deletion', { requestId, currentLoginKey: loginKey,
    deletionSig: e2ee.sign(app.vault(login.token).signKey, signed) }, login.token);
  assert.equal(deleted.state, 'server_removed');
  const latest = join(outside, 'latest-deletions.gpg');
  assert.equal((await run('journal', source, latest, key)).status, 0);
  const liveJournal = openAccountDeletionJournal(dbPath, serverId, { required: true, proofKey: readFileSync(dbPath + '.signup-grant.key') });
  const external = { request_id: requestId, feedback_id: exported.id };
  try {
    assert.equal(liveJournal.confirmExternalAttachments(external).changes, 1);
    const checked = join(outside, 'backup-after-attachment-check.tar.gpg');
    assert.equal((await run('create', source, checked, key)).status, 0);
    const earlierCheck = await run('restore', checked, rejected, key, '--deletion-journal', latest);
    assert.notEqual(earlierCheck.status, 0);
    assert.match(earlierCheck.stderr, /이전 삭제 기록/);
    assert.equal(existsSync(rejected), false);
    liveJournal.finishExternalErasure(external, 'removed', '');
  } finally { liveJournal.close(); }
  const renewed = join(outside, 'backup-after-delete.tar.gpg');
  assert.equal((await run('create', source, renewed, key)).status, 0);
  const olderCleanup = await run('restore', renewed, rejected, key, '--deletion-journal', latest);
  assert.notEqual(olderCleanup.status, 0);
  assert.match(olderCleanup.stderr, /이전 삭제 기록/);
  assert.equal(existsSync(rejected), false);
  const regressed = await run('restore', renewed, rejected, key, '--deletion-journal', oldJournal);
  assert.notEqual(regressed.status, 0);
  assert.match(regressed.stderr, /이전 삭제 기록/);
  assert.equal(existsSync(rejected), false);
  const completed = join(outside, 'completed-deletions.gpg');
  assert.equal((await run('journal', source, completed, key)).status, 0);
  const restoredCompleted = join(root, 'restored-cleanup-completed');
  const completedRestore = await run('restore', renewed, restoredCompleted, key, '--deletion-journal', completed);
  assert.equal(completedRestore.status, 0, completedRestore.stderr);
  const completedJournal = new DatabaseSync(join(restoredCompleted, 'account-deletions-rooms.db.sqlite'), { readOnly: true });
  try {
    assert.deepEqual({ ...completedJournal.prepare('SELECT state, issue_url, attachments_checked FROM account_deletion_feedback WHERE request_id = ? AND feedback_id = ?').get(requestId, exported.id) },
      { state: 'removed', issue_url: '', attachments_checked: 1 });
  } finally { completedJournal.close(); }
  const restoredOld = join(root, 'restored-old-with-deletions');
  const replayed = await run('restore', archive, restoredOld, key, '--deletion-journal', latest);
  assert.equal(replayed.status, 0, replayed.stderr);
  const replayDb = new DatabaseSync(join(restoredOld, 'rooms.db'), { readOnly: true });
  try {
    assert.equal(replayDb.prepare('SELECT status FROM users WHERE id = ?').get(login.user.id).status, 'deleted');
    assert.equal(replayDb.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(login.user.id).n, 0);
    assert.deepEqual({ ...replayDb.prepare('SELECT body, deleted FROM messages WHERE id = ?').get(authored.messages[0].id) }, { body: '', deleted: 1 });
  } finally { replayDb.close(); }
  assert.equal(existsSync(join(restoredOld, 'files', String(room.id), removedUpload.id)), false);
  assert.deepEqual(readFileSync(join(restoredOld, attached)), bytes);
  const missing = join(outside, 'missing.tar.gpg');
  rmSync(join(source, attached));
  assert.notEqual((await run('create', source, missing, key)).status, 0);
  assert.equal(existsSync(missing), false);
  assert.notEqual((await run('restore', archive, target, key)).status, 0);
});
