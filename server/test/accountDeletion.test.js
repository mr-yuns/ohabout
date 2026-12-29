import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { configFromEnv, createRoomServer } from '../src/server.js';
import * as storage from '../src/db.js';
import { issueDescription } from '../src/gitlab.js';
import { appClient, e2ee, openSocket, PROTO_HEADER } from './support/client.js';

const PREVIEW = '/api/me/account-deletion';
const PROOFS = '/api/me/deleted-author-proofs';
const password = 'account-deletion-fixture';
const recoveryScript = fileURLToPath(new URL('../src/recoverAccountDeletions.js', import.meta.url));

async function serve(t, options) {
  const server = createRoomServer({ rateLimit: false, ...options });
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    await server.close();
    if (options?.dbPath) server.db.close();
  }
  t.after(close);
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(url + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, ...await res.json() };
  };
  return { server, raw, url, close };
}

async function setup(t, options) {
  const started = await serve(t, options);
  const { raw } = started;
  const call = appClient(raw, { approve: 'grant', store: true });
  async function signup(email) {
    const registered = await call('POST', '/api/signup', { email, name: email.split('@')[0], password });
    assert.equal(registered.status, 200);
    return registered.user;
  }
  async function login(email) {
    const loggedIn = await call('POST', '/api/login', { email, password });
    assert.equal(loggedIn.status, 200);
    return loggedIn;
  }
  const orgAdmins = new Map();
  const owner = await login((await signup('owner@gmail.com')).email);
  async function colleague(email, roles = {}) {
    const person = await signup(email);
    const domain = email.slice(email.lastIndexOf('@') + 1);
    if (person.approvalBy === 'org') {
      const approver = orgAdmins.get(domain);
      assert.ok(approver, `회사 ${domain}의 승인자를 찾지 못했어요.`);
      const result = await raw('PATCH', `/api/org/users/${person.id}`, { status: 'active', spaceKeys: [] }, approver.token);
      assert.equal(result.status, 200);
    } else {
      await updateUser(person.id, { status: 'active', orgAdmin: false, ...roles });
    }
    const logged = await login(email);
    // 공개 사용자도 방 초대·공간 구성원 조회 전에 앱의 최근 사용자 조회로 가시성을 확보합니다.
    await raw('GET', `/api/users?q=${encodeURIComponent(email)}`, undefined, owner.token);
    if (logged.user.orgAdmin) orgAdmins.set(domain, logged);
    return logged;
  }
  async function updateUser(id, changes) {
    const result = await call('POST', `/api/admin/users/${id}`, changes, owner.token);
    assert.equal(result.status, 200);
  }
  async function workspace(name) {
    const result = await call('POST', '/api/spaces', { name }, owner.token);
    assert.equal(result.status, 200);
    return result.space;
  }
  return { ...started, call, owner, colleague, signup, login, updateUser, workspace };
}

async function confirmBody(raw, call, signedIn, entered = password) {
  const { user, token } = signedIn;
  const prelogin = await raw('POST', '/api/prelogin', { email: user.email });
  const { loginKey } = await e2ee.derivePasswordKeys(entered, prelogin.kdfSalt, prelogin.kdfN);
  const { serverId } = await raw('GET', '/api/health');
  const requestId = randomUUID();
  const text = JSON.stringify(['ohabout/account-deletion/sign/v1', serverId, user.id, requestId]);
  return { requestId, currentLoginKey: loginKey, deletionSig: e2ee.sign(call.vault(token).signKey, text) };
}

async function proofLookup(raw, signedIn) {
  const { serverId } = await raw('GET', '/api/health');
  const text = JSON.stringify(['ohabout/account-deletion/lookup/v1', serverId, signedIn.user.id, signedIn.keys.signPublicKey]);
  return e2ee.sha256Hex(text);
}

test('삭제된 계정의 다른 기기는 접속해 있었든 꺼져 있었든 만료가 아니라 삭제로 끝난 것을 안다', async (t) => {
  const { raw, call, url, owner, colleague, login } = await setup(t, { accountDeletionEnabled: true });
  const user = await colleague('told@example.com');
  const { room } = await call('POST', '/api/rooms', { title: '함께', invite: [{ userId: user.user.id }] }, owner.token);
  assert.equal((await raw('POST', `/api/rooms/${room.id}/members`, { userId: user.user.id }, owner.token)).status, 200);
  const [online, away] = [await login(user.user.email), await login(user.user.email)];
  const closed = once(await openSocket(WebSocket, url, online.token), 'close');
  assert.equal((await raw('POST', PREVIEW, await confirmBody(raw, call, user), user.token)).state, 'server_removed');
  const [code, text] = await closed;
  assert.deepEqual([code, String(text)], [4401, 'account_deleted']);
  for (const { token } of [online, away]) {
    const late = await raw('GET', '/api/me', undefined, token);
    assert.deepEqual([late.status, late.error.code, late.error.detail], [401, 'unauthorized', { reason: 'account_deleted' }]);
  }
});

test('삭제 확정은 본인 확인과 최신 관리자 인계를 검사하고 요청 계정의 세션과 소켓을 끊는다', async (t) => {
  const { raw, call, url, owner, colleague, login, updateUser } = await setup(t, { accountDeletionEnabled: true });
  const user = await colleague('confirm@example.com', { isAdmin: true });
  const second = await login(user.user.email);
  const socket = await openSocket(WebSocket, url, second.token);
  const disconnected = once(socket, 'close');
  const confirm = await confirmBody(raw, call, user);
  assert.equal((await raw('POST', PREVIEW, confirm)).status, 401);
  assert.equal((await raw('POST', PREVIEW, { ...confirm, currentPassword: password }, user.token)).status, 426);
  const wrong = await confirmBody(raw, call, user, 'wrong-account-fixture');
  assert.equal((await raw('POST', PREVIEW, wrong, user.token)).error?.code, 'bad_password');
  assert.equal((await raw('GET', '/api/me', undefined, second.token)).status, 200);
  assert.deepEqual((await raw('GET', PREVIEW, undefined, user.token)).handoffs, []);
  await updateUser(owner.user.id, { isAdmin: false });
  const blocked = await raw('POST', PREVIEW, confirm, user.token);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.error?.code, 'account_deletion_handoff');
  assert.equal((await raw('GET', '/api/me', undefined, user.token)).status, 200);
  assert.equal((await call('POST', `/api/admin/users/${owner.user.id}`, { isAdmin: true }, user.token)).status, 200);

  const other = await confirmBody(raw, call, owner);
  const wrongSignature = await raw('POST', PREVIEW, { ...confirm, deletionSig: other.deletionSig }, user.token);
  assert.equal(wrongSignature.error?.code, 'bad_deletion_signature');
  assert.equal((await raw('POST', PREVIEW, { ...confirm, requestId: randomUUID() }, user.token)).error?.code, 'bad_deletion_signature');
  assert.equal((await raw('GET', '/api/me', undefined, user.token)).status, 200);
  const lookup = await proofLookup(raw, user);
  assert.deepEqual((await raw('POST', PROOFS, { lookups: [lookup] }, owner.token)).proofs, []);

  const accepted = { status: 200, requestId: confirm.requestId, state: 'server_removed' };
  assert.deepEqual(await raw('POST', PREVIEW, confirm, user.token), accepted);
  assert.equal((await disconnected)[0], 4401);
  assert.deepEqual(await raw('POST', PREVIEW, { requestId: confirm.requestId }, user.token), accepted);
  assert.equal((await raw('POST', PREVIEW, { requestId: confirm.requestId }, second.token)).status, 401);
  assert.equal((await raw('POST', PREVIEW, { ...confirm, requestId: randomUUID() }, user.token)).status, 401);
  assert.equal((await raw('GET', '/api/me', undefined, second.token)).status, 401);
  assert.equal((await raw('GET', '/api/me', undefined, owner.token)).status, 200);
  assert.equal((await raw('POST', PROOFS, { lookups: [lookup] }, user.token)).status, 401);
  const proof = { userId: user.user.id, requestId: confirm.requestId, signature: confirm.deletionSig };
  assert.deepEqual(await raw('POST', PROOFS, { lookups: ['a'.repeat(64), lookup, lookup] }, owner.token), { status: 200, proofs: [proof] });
});

test('재설정 뒤 새 서명은 새 열쇠를 신뢰한 기기에만 적용하고 예전 열쇠로는 확인 대기만 알린다', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-rotation-restore-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dbPath = join(root, 'rooms.db');
  const backup = join(root, 'pre-reset.db');
  const { raw, call, owner, colleague, server, close } = await setup(t, { dbPath, backupDir: '', accountDeletionEnabled: true });
  const author = await colleague('rotated-author@gmail.com');
  const reader = await colleague('older-reader@gmail.com');
  const olderLookup = await proofLookup(raw, author);
  const { room } = await call('POST', '/api/rooms', {
    title: '재설정 뒤 작성자 확인', invite: [{ userId: author.user.id }, { userId: reader.user.id }],
  }, owner.token);
  assert.equal((await raw('POST', `/api/rooms/${room.id}/members`, { userId: author.user.id }, owner.token)).status, 200);
  assert.equal((await raw('POST', `/api/rooms/${room.id}/members`, { userId: reader.user.id }, owner.token)).status, 200);
  const path = `/api/rooms/${room.id}/messages`;
  const posted = await call('POST', path, { kind: 'chat', body: '이전에 받아 둔 자료' }, author.token);
  assert.equal(posted.status, 200);
  const message = posted.messages[0].id;
  await call.syncAll();
  for (const person of [owner, reader]) {
    const read = await call('GET', `${path}/${message}`, undefined, person.token);
    assert.equal(read.message.body, '이전에 받아 둔 자료');
    assert.equal(call.keys(person.token).rememberedSigningKey(author.user.id), author.keys.signPublicKey);
  }
  server.db.prepare('VACUUM INTO ?').run(backup);
  call.approve = null;
  const temporary = await call('POST', `/api/admin/users/${author.user.id}/reset-password`, {}, owner.token);
  assert.equal(temporary.status, 200);
  const changedPassword = 'changed-after-account-fixture';
  const changed = await call('POST', '/api/password/reset-finish', {
    email: author.user.email, tempPassword: temporary.tempPassword, newPassword: changedPassword,
  });
  assert.equal(changed.status, 200);
  const newLookup = await proofLookup(raw, changed);
  assert.notEqual(newLookup, olderLookup);
  assert.deepEqual((await raw('POST', PROOFS, { lookups: [olderLookup, newLookup] }, reader.token)).proofs, []);

  await call.keys(changed.token).sync();
  await call.keys(owner.token).sync();
  // 이메일로 확인하고 다시 정한 사람의 새 열쇠는 묻지 않고 받아들여요. 그 뒤로 접속하지 않은 reader 는 아직 예전 열쇠를 알아요.
  assert.equal(call.keys(owner.token).rememberedSigningKey(author.user.id), changed.keys.signPublicKey);
  assert.equal(call.keys(reader.token).rememberedSigningKey(author.user.id), author.keys.signPublicKey);

  const confirm = await confirmBody(raw, call, changed, changedPassword);
  assert.equal((await raw('POST', PREVIEW, confirm, changed.token)).state, 'server_removed');
  const { serverId } = await raw('GET', '/api/health');
  const out = await raw('POST', PROOFS, { lookups: [olderLookup, 'b'.repeat(64)] }, reader.token);
  assert.deepEqual(out, { status: 200, proofs: [], unverified: [olderLookup] });
  const current = await raw('POST', PROOFS, { lookups: [newLookup] }, reader.token);
  assert.deepEqual(current.proofs, [{ userId: author.user.id, requestId: confirm.requestId, signature: confirm.deletionSig }]);
  assert.equal(current.unverified, undefined);
  const older = call.content(reader.token);
  assert.deepEqual(await older.reconcileDeletedAuthors(serverId), { authors: [], removed: [], unverified: [author.user.id] });
  assert.deepEqual(await older.reconcileDeletedAuthors(serverId), { authors: [], removed: [] });
  assert.equal(call.store(reader.token).get(room.id, message).text, '이전에 받아 둔 자료');
  assert.equal(call.keys(reader.token).rememberedSigningKey(author.user.id), author.keys.signPublicKey);
  const confirmed = await call.content(owner.token).reconcileDeletedAuthors(serverId);
  assert.deepEqual([confirmed.authors, confirmed.removed.map((m) => m.id), confirmed.unverified], [[author.user.id], [message], undefined]);
  assert.equal(call.store(owner.token).get(room.id, message), null);

  await close();
  for (const suffix of ['-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
  copyFileSync(backup, dbPath);
  const restored = await serve(t, { dbPath, backupDir: '', accountDeletionEnabled: false });
  assert.equal((await restored.raw('GET', '/api/me', undefined, author.token)).status, 401);
  assert.deepEqual(await restored.raw('POST', PROOFS, { lookups: [olderLookup] }, reader.token), out);
  assert.deepEqual((await restored.raw('POST', PROOFS, { lookups: [newLookup] }, reader.token)).proofs, current.proofs);
});

test('DB 쓰기에 실패한 삭제 요청은 재접속을 차단하고 과거 사본을 복원해도 먼저 적용된다', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-delete-restore-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dbPath = join(root, 'rooms.db');
  const backup = join(root, 'before-deletion.db');
  const setupOptions = { dbPath, backupDir: '', accountDeletionEnabled: true };
  const { server, raw, call, close, owner, colleague } = await setup(t, setupOptions);
  const user = await colleague('recover@example.com');
  const { room } = await call('POST', '/api/rooms', { title: '복원 시험', invite: [{ userId: user.user.id }] }, owner.token);
  assert.equal((await raw('POST', `/api/rooms/${room.id}/members`, { userId: user.user.id }, owner.token)).status, 200);
  const msgPath = `/api/rooms/${room.id}/messages`;
  const own = await call('POST', msgPath, { kind: 'chat', body: '복원 이후에도 지울 글' }, user.token);
  const peer = await call('POST', msgPath, { kind: 'chat', body: '복원 이후에도 남길 글' }, owner.token);
  assert.equal(own.status, 200);
  assert.equal(peer.status, 200);
  const filesDir = join(root, 'files', String(room.id));
  mkdirSync(filesDir, { recursive: true });
  const deletedFile = join(filesDir, 'delete-before-start');
  const sharedFile = join(filesDir, 'keep-before-start');
  writeFileSync(deletedFile, 'author encrypted fixture');
  writeFileSync(sharedFile, 'peer encrypted fixture');
  const registerFile = server.db.prepare('INSERT INTO files(id, room_id, size, uploaded_by, message_id, created_at) VALUES (?, ?, 1, ?, ?, ?)');
  registerFile.run('delete-before-start', room.id, user.user.id, own.messages[0].id, '2026-11-27T10:00:00.000Z');
  registerFile.run('keep-before-start', room.id, owner.user.id, peer.messages[0].id, '2026-11-27T10:00:00.000Z');
  server.db.prepare('VACUUM INTO ?').run(backup);
  server.db.exec(`CREATE TRIGGER erasure_write_problem BEFORE UPDATE OF status ON users
    WHEN NEW.status = 'deleted' BEGIN SELECT RAISE(ABORT, 'fixture primary write'); END;`);

  const confirm = await confirmBody(raw, call, user);
  const lookup = await proofLookup(raw, user);
  const pending = await raw('POST', PREVIEW, confirm, user.token);
  assert.deepEqual(pending, { status: 200, requestId: confirm.requestId, state: 'processing' });
  assert.ok((await raw('GET', '/api/health')).problems.includes('account_deletion_pending'));
  assert.equal((await raw('GET', '/api/me', undefined, user.token)).status, 401);
  await assert.rejects(openSocket(WebSocket, `http://127.0.0.1:${server.server.address().port}`, user.token), { code: 4401 });
  assert.equal((await call('POST', '/api/login', { email: user.user.email, password })).status, 401);

  await close();
  for (const suffix of ['-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
  copyFileSync(backup, dbPath);
  const recovery = (mode) => spawnSync(process.execPath, ['--no-warnings', recoveryScript, mode], {
    encoding: 'utf8', env: { ...process.env, ROOM_DB: dbPath, ROOM_FILES: join(root, 'files') },
  });
  assert.equal(recovery('--state').stdout.trim(), 'required');
  const applied = recovery('--apply');
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /삭제 기록과 첨부 정리를 반영/);
  assert.equal(existsSync(deletedFile), false);
  assert.equal(existsSync(sharedFile), true);
  const beforeStart = storage.openDb(dbPath);
  assert.equal(beforeStart.prepare('SELECT status FROM users WHERE id = ?').get(user.user.id).status, 'deleted');
  beforeStart.close();
  const restored = await serve(t, { ...setupOptions, accountDeletionEnabled: false });
  assert.equal((await restored.raw('GET', '/api/health')).accountDeletion, undefined);
  assert.equal((await restored.raw('GET', '/api/me', undefined, user.token)).status, 401);
  assert.equal((await restored.raw('GET', '/api/me', undefined, owner.token)).status, 200);
  const reader = appClient(restored.raw);
  const signedIn = await reader('POST', '/api/login', { email: owner.user.email, password });
  assert.equal((await reader('GET', `${msgPath}/${peer.messages[0].id}`, undefined, signedIn.token)).message.body, '복원 이후에도 남길 글');
  const erased = await restored.raw('GET', `${msgPath}/${own.messages[0].id}`, undefined, owner.token);
  assert.equal(erased.message.deleted, true);
  assert.equal(erased.message.body, '');
  assert.deepEqual(await restored.raw('POST', PROOFS, { lookups: [lookup] }, owner.token), {
    status: 200, proofs: [{ userId: user.user.id, requestId: confirm.requestId, signature: confirm.deletionSig }],
  });
  await restored.close();

  copyFileSync(backup, dbPath);
  const keyPath = dbPath + '.signup-grant.key';
  rmSync(keyPath);
  const missingKey = recovery('--apply');
  assert.equal(missingKey.status, 1);
  assert.match(missingKey.stderr, /원래 서버 키/);
  assert.equal(existsSync(keyPath), false);
  let unexpectedlyStarted;
  try {
    assert.throws(() => { unexpectedlyStarted = createRoomServer(setupOptions); }, /삭제 기록을 확인할 서버 키가 필요해요/);
    assert.equal(existsSync(keyPath), false);
  } finally {
    if (unexpectedlyStarted) {
      await unexpectedlyStarted.close();
      unexpectedlyStarted.db.close();
    }
  }
});

test('동료 기기에 남은 본문과 첨부는 같은 서버의 원 작성자 서명을 확인한 뒤에만 지운다', async (t) => {
  const { raw, call, owner, colleague } = await setup(t, { accountDeletionEnabled: true });
  const author = await colleague('cached-author@gmail.com');
  const { room } = await call('POST', '/api/rooms', { title: '동료 사본 확인', invite: [{ userId: author.user.id }] }, owner.token);
  const path = `/api/rooms/${room.id}/messages`;
  const own = await call('POST', path, { kind: 'chat', body: '지울 원문' }, author.token);
  const other = await call('POST', path, { kind: 'chat', body: '남길 원문' }, owner.token);
  assert.equal(own.status, 200);
  assert.equal(other.status, 200);
  const target = own.messages[0].id;
  const keep = other.messages[0].id;
  await call.keys(owner.token).sync();
  assert.equal((await call('GET', `${path}/${target}`, undefined, owner.token)).message.body, '지울 원문');
  const stored = call.store(owner.token);
  const content = call.content(owner.token);
  const attached = { id: 'synthetic-cache-file' };
  stored.put(room.id, target, { ...stored.get(room.id, target), files: [attached] });
  stored.writeFile(attached.id, new Uint8Array([1, 2, 3]));
  const proof = await confirmBody(raw, call, author);
  const accepted = await raw('POST', PREVIEW, proof, author.token);
  assert.equal(accepted.state, 'server_removed');
  const { serverId } = await raw('GET', '/api/health');
  const load = content.api;
  content.api = async (method, resource, body) => {
    const out = await load(method, resource, body);
    if (resource === PROOFS) for (const entry of out.proofs) entry.signature = 'A'.repeat(86);
    return out;
  };
  assert.deepEqual(await content.reconcileDeletedAuthors(serverId), { authors: [], removed: [] });
  assert.ok(stored.get(room.id, target));
  assert.ok(stored.hasFile(attached.id));
  content.api = load;
  assert.deepEqual(await content.reconcileDeletedAuthors('another-test-server-id'), { authors: [], removed: [] });
  const result = await content.reconcileDeletedAuthors(serverId);
  assert.deepEqual(result.authors, [author.user.id]);
  assert.deepEqual(result.removed.map(({ id }) => id), [target]);
  assert.equal(stored.get(room.id, target), null);
  assert.equal(stored.hasFile(attached.id), false);
  assert.equal(stored.get(room.id, keep).text, '남길 원문');
});

test('배포 설정은 계정 삭제 접수를 기본으로 끄고 1로 지정했을 때 켠다', () => {
  assert.equal(configFromEnv({}).options.accountDeletionEnabled, false);
  assert.equal(configFromEnv({ ROOM_ACCOUNT_DELETION: '0' }).options.accountDeletionEnabled, false);
  assert.equal(configFromEnv({ ROOM_ACCOUNT_DELETION: '1' }).options.accountDeletionEnabled, true);
  assert.throws(() => configFromEnv({ ROOM_ACCOUNT_DELETION: 'yes' }), /ROOM_ACCOUNT_DELETION/);
});

test('공개용 개선 요청은 외부 이슈에 참조만 보내고 기존 이슈 삭제 실패는 재시도한다', async (t) => {
  const requests = [];
  const repository = '/repos/test/ohabout';
  let externalAvailable = false;
  let missing = false;
  const legacyUrl = 'https://github.com/test/ohabout/issues/18';
  const stub = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const path = new URL(req.url, 'http://test').pathname;
    const admin = req.headers.authorization === 'Bearer mock-delete-admin';
    requests.push({ path, method: req.method, body, admin });
    let status = 200;
    let value;
    if (path === `${repository}/issues` && req.method === 'GET') value = [];
    else if (path === `${repository}/issues` && req.method === 'POST') value = { number: 19, html_url: 'https://github.com/test/ohabout/issues/19' };
    else if (path === repository && admin) value = { full_name: 'test/ohabout', permissions: { admin: true } };
    else if (path === `${repository}/issues/18` && admin && !missing) {
      value = { number: 18, node_id: 'ohabout-legacy-issue', labels: [{ name: 'ohabout-feedback' }], body: '시험 과거 본문\n| ohabout 요청 번호 | ohabout-feedback-91 |' };
    } else if (path === '/graphql' && admin && externalAvailable) {
      missing = true;
      value = { data: { deleteIssue: { clientMutationId: body.variables.request } } };
    } else { status = path === '/graphql' ? 503 : 404; value = {}; }
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  });
  t.after(() => new Promise((done) => stub.close(done)));
  await new Promise((done) => stub.listen(0, '127.0.0.1', done));
  const root = mkdtempSync(join(tmpdir(), 'ohabout-delete-export-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let time = Date.now();
  const options = { dbPath: join(root, 'rooms.db'), backupDir: '', accountDeletionEnabled: true, clock: () => time,
    github: { repo: 'test/ohabout', api: `http://127.0.0.1:${stub.address().port}`, token: 'mock-create', erasureToken: 'mock-delete-admin' },
  };
  const { server, owner, call, raw, close, colleague } = await setup(t, options);
  const author = await colleague('external-cleanup@gmail.com');
  const original = server.db.prepare(`INSERT INTO feedback (id, user_id, kind, title, body, created_at, issue_state, issue_iid, issue_url, issue_tries)
    VALUES (91, ?, 'issue', '이전 제목', '이전 본문', ?, 'created', 18, ?, 1)`);
  original.run(author.user.id, new Date(time).toISOString(), legacyUrl);
  const sent = await raw('POST', '/api/feedback', { kind: 'issue', title: '개인 제목', body: '개인 본문', os: 'macOS secret' }, owner.token);
  assert.equal(sent.status, 200);
  time += 11 * 60e3;
  await server.gitlabTick();
  const outgoing = requests.find((row) => row.path === `${repository}/issues` && row.method === 'POST');
  assert.ok(outgoing);
  assert.doesNotMatch(JSON.stringify(outgoing.body), /개인 제목|개인 본문|macOS secret|owner@example.com/);
  assert.match(outgoing.body.body, new RegExp(`ohabout-feedback-${sent.id}`));
  assert.ok(!outgoing.admin);

  const confirm = await confirmBody(raw, call, author);
  assert.equal((await raw('POST', PREVIEW, confirm, author.token)).state, 'server_removed');
  assert.ok((await raw('GET', '/api/health')).problems.includes('account_deletion_external_pending'));
  await server.gitlabTick();
  assert.equal(missing, false);
  assert.ok((await raw('GET', '/api/health')).problems.includes('account_deletion_external_pending'));
  const attempts = () => requests.filter((row) => row.path === '/graphql').length;
  assert.equal(attempts(), 1);
  await close();
  const resumed = await serve(t, { ...options, accountDeletionEnabled: false });
  assert.ok((await resumed.raw('GET', '/api/health')).problems.includes('account_deletion_external_pending'));
  externalAvailable = true;
  await resumed.server.gitlabTick();
  assert.equal(attempts(), 1);
  time += 60 * 60e3;
  await resumed.server.gitlabTick();
  assert.equal(attempts(), 2);
  assert.equal(missing, true);
  assert.ok(!(await resumed.raw('GET', '/api/health')).problems.includes('account_deletion_external_pending'));
  assert.equal((await resumed.raw('GET', '/api/me', undefined, author.token)).status, 401);
});

test('출시용 GitLab 연동은 본문과 첨부 이름을 보내거나 프로젝트에 파일을 올리지 않는다', async (t) => {
  const requests = [];
  const stub = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const path = new URL(req.url, 'http://test').pathname;
    requests.push({ method: req.method, path, data: Buffer.concat(chunks).toString() });
    const result = req.method === 'GET' ? [] : { iid: 8, web_url: 'https://example.invalid/test/ohabout/-/issues/8' };
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
  });
  t.after(() => new Promise((done) => stub.close(done)));
  await new Promise((done) => stub.listen(0, '127.0.0.1', done));
  let time = Date.now();
  const { server, raw, owner } = await setup(t, { accountDeletionEnabled: true, clock: () => time,
    gitlab: { url: `http://127.0.0.1:${stub.address().port}`, project: 'test/ohabout', token: 'mock-gitlab' },
  });
  const sent = await raw('POST', '/api/feedback', { kind: 'request', title: '개인 제목', body: '개인 본문' }, owner.token);
  assert.equal(sent.status, 200);
  server.db.prepare(`INSERT INTO feedback_files (id, feedback_id, name, mime, size, path, created_at)
    VALUES ('feedback-test-private', ?, '비공개 첨부.png', 'image/png', 1, '', ?)`).run(sent.id, new Date(time).toISOString());
  time += 11 * 60e3;
  await server.gitlabTick();
  assert.ok(requests.some(({ method, path }) => method === 'POST' && path.endsWith('/issues')));
  assert.ok(requests.every(({ path, data }) => !path.endsWith('/uploads') && !/개인 제목|개인 본문|비공개 첨부/.test(data)));
  assert.equal(server.db.prepare('SELECT issue_iid FROM feedback WHERE id = ?').get(sent.id).issue_iid, 8);
});

test('GitLab 첨부를 지운 뒤 이슈 삭제 응답이 끊기면 재시작 뒤 기록으로 삭제를 확인한다', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-gitlab-erasure-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let time = Date.now();
  let issueUrl;
  let attachmentGone = false;
  let issueGone = false;
  const events = [];
  const uploadPath = '/uploads/648d97c6eef5fc5df8d1004565b3ee5a/fixture.png';
  const provider = '/api/v4/projects/team%2Fohabout';
  const body = '기존 개선 요청 본문';
  const stub = createServer((req, res) => {
    const path = new URL(req.url, 'http://test').pathname;
    const json = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (path.startsWith('/repos/')) return json([]);
    if (req.headers['private-token'] !== 'mock-gitlab-erase') return json({}, 403);
    if (path === provider && req.method === 'GET') {
      return json({ web_url: issueUrl.replace('/-/issues/9', ''), permissions: { project_access: { access_level: 50 } } });
    }
    if (path === '/api/v4/version') return json({ version: '18.10.0' });
    if (path === `${provider}/issues/9` && req.method === 'GET') {
      if (issueGone) return json({}, 404);
      return json({
        iid: 9, web_url: issueUrl, labels: ['ohabout-feedback'],
        description: issueDescription({ id: 91, body }, [{ name: '시험.png', mime: 'image/png', url: uploadPath }]),
      });
    }
    if (path === provider + uploadPath && req.method === 'DELETE') {
      events.push('attachment');
      attachmentGone = true;
      return res.writeHead(204).end();
    }
    if (path === `${provider}/issues/9` && req.method === 'DELETE') {
      events.push('issue');
      issueGone = attachmentGone;
      return res.destroy();
    }
    return json({}, 404);
  });
  t.after(() => new Promise((done) => stub.close(done)));
  await new Promise((done) => stub.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${stub.address().port}`;
  issueUrl = `${url}/team/ohabout/-/issues/9`;
  const options = { dbPath: join(root, 'rooms.db'), backupDir: '', accountDeletionEnabled: true, clock: () => time,
    github: { repo: 'current/ohabout', token: 'mock-github', api: url },
    gitlab: { url, project: 'team/ohabout', token: 'mock-gitlab', erasureToken: 'mock-gitlab-erase' },
  };
  const { server, call, raw, close, colleague } = await setup(t, options);
  const author = await colleague('legacy-export@gmail.com');
  server.db.prepare(`INSERT INTO feedback (id, user_id, kind, title, body, created_at, issue_state, issue_iid, issue_url, issue_tries)
    VALUES (91, ?, 'issue', '이전 개선 요청', ?, ?, 'created', 9, ?, 1)`).run(author.user.id, body, new Date(time).toISOString(), issueUrl);
  server.db.prepare(`INSERT INTO feedback_files (id, feedback_id, name, mime, size, path, created_at)
    VALUES ('fixture', 91, '시험.png', 'image/png', 1, '', ?)`).run(new Date(time).toISOString());
  const confirm = await confirmBody(raw, call, author);
  assert.equal((await raw('POST', PREVIEW, confirm, author.token)).state, 'server_removed');
  await server.gitlabTick();
  assert.deepEqual(events, ['attachment', 'issue']);
  assert.equal(issueGone, true);
  assert.ok((await raw('GET', '/api/health')).problems.includes('account_deletion_external_pending'));
  await close();

  time += 3600e3;
  const restored = await serve(t, { ...options, accountDeletionEnabled: false });
  await restored.server.gitlabTick();
  assert.deepEqual(events, ['attachment', 'issue']);
  assert.ok(!(await restored.raw('GET', '/api/health')).problems.includes('account_deletion_external_pending'));
});

test('삭제 전 확인에는 로그인한 본인의 인계 항목만 표시하고 계정이나 세션을 바꾸지 않는다', async (t) => {
  const { raw, owner, colleague, updateUser } = await setup(t);
  const member = await colleague('member@example.net');
  assert.equal((await raw('GET', PREVIEW)).status, 401);
  assert.deepEqual(await raw('GET', PREVIEW, undefined, owner.token), {
    status: 200, handoffs: [{ kind: 'server' }],
  });
  assert.deepEqual(await raw('GET', `${PREVIEW}?userId=${owner.user.id}`, undefined, member.token), {
    status: 200, handoffs: [],
  });
  assert.equal((await raw('GET', '/api/me', undefined, owner.token)).user.isAdmin, true);
  await updateUser(member.user.id, { isAdmin: true });
  assert.deepEqual(await raw('GET', PREVIEW, undefined, owner.token), { status: 200, handoffs: [] });
});

test('다른 구성원이 남는 워크스페이스의 마지막 활성 관리자에게 인계를 표시한다', async (t) => {
  const { raw, call, owner, colleague, updateUser } = await setup(t);
  const member = await colleague('member@example.com', { isAdmin: true });
  // 회사 워크스페이스에는 같은 회사 사람만 들어가므로, 공개 메일 소유자와 함께 쓰는 공간은 여러 회사 프로젝트로 만듭니다.
  const everyone = (await raw('GET', '/api/spaces', undefined, member.token)).spaces.find((x) => x.isDefault).id;
  const createWorkspace = async (name) => {
    const result = await raw('POST', '/api/spaces', { name, parentId: everyone, project: true }, member.token);
    assert.equal(result.status, 200);
    return result.space;
  };
  const shared = await createWorkspace('함께 쓰는 공간');
  await createWorkspace('개인 공간');
  const hidden = await createWorkspace('보관 공간');
  await raw('GET', `/api/users?q=${encodeURIComponent(owner.user.email)}`, undefined, member.token);
  for (const space of [shared, hidden]) {
    const added = await raw('POST', `/api/spaces/${space.id}/members`, { userId: owner.user.id }, member.token);
    assert.equal(added.status, 200);
    assert.equal((await raw('PATCH', `/api/spaces/${space.id}/members/${owner.user.id}`, { isAdmin: true }, member.token)).status, 200);
    assert.equal((await raw('PATCH', `/api/spaces/${space.id}/members/${member.user.id}`, { isAdmin: false }, member.token)).status, 200);
  }
  assert.equal((await raw('POST', `/api/spaces/${hidden.id}/delete`, { confirm: true }, owner.token)).status, 200); // 프로젝트 공간은 회사 관리자가 아니라 공간 관리자가 지움

  const preview = () => raw('GET', PREVIEW, undefined, owner.token);
  const needsHandoff = { status: 200, handoffs: [{ kind: 'workspace', spaceId: shared.id, name: '함께 쓰는 공간' }] };
  assert.deepEqual(await preview(), needsHandoff);

  const promote = await raw('PATCH', `/api/spaces/${shared.id}/members/${member.user.id}`, { isAdmin: true }, owner.token);
  assert.equal(promote.status, 200);
  assert.deepEqual(await preview(), { status: 200, handoffs: [] });
  await updateUser(member.user.id, { status: 'disabled' });
  assert.deepEqual(await preview(), { status: 200, handoffs: [{ kind: 'server' }, ...needsHandoff.handoffs] });
});

test('공유 회사의 대표 관리자 인계는 같은 회사에 새 대표를 지정하면 해소된다', async (t) => {
  const { raw, colleague, owner, signup, login, updateUser } = await setup(t);
  const lead = await colleague('lead@example.org', { orgAdmin: true });
  assert.deepEqual(await raw('GET', PREVIEW, undefined, lead.token), { status: 200, handoffs: [] });
  const pending = await signup('coworker@example.org');
  assert.deepEqual(await raw('GET', PREVIEW, undefined, lead.token), {
    status: 200, handoffs: [{ kind: 'organization', domain: 'example.org' }],
  });
  const approved = await raw('PATCH', `/api/org/users/${pending.id}`, { status: 'active' }, lead.token);
  assert.equal(approved.status, 200);
  await login(pending.email);
  assert.deepEqual(await raw('GET', PREVIEW, undefined, lead.token), {
    status: 200, handoffs: [{ kind: 'organization', domain: 'example.org' }],
  });
  assert.equal((await raw('PATCH', `/api/org/admins/main/${pending.id}`, {}, lead.token)).status, 200);
  assert.deepEqual(await raw('GET', PREVIEW, undefined, lead.token), { status: 200, handoffs: [] });
  assert.equal((await raw('GET', '/api/me', undefined, owner.token)).status, 200);
});

test('계정 자료 삭제는 작성자 자료와 로그인 수단만 지우고 함께 쓰는 방과 상대의 자료를 보존한다', async (t) => {
  const { server, raw, call, owner, colleague, login, signup } = await setup(t);
  const user = await colleague('leaving@gmail.com');
  const peerSession = await login(user.user.email);
  const humanId = user.user.id;
  const db = server.db;
  const { room } = await call('POST', '/api/rooms', {
    title: '함께 쓰는 대화', invite: [{ userId: humanId }],
  }, owner.token);
  assert.equal((await raw('POST', `/api/rooms/${room.id}/members`, { userId: humanId }, owner.token)).status, 200);
  assert.ok(room?.id);
  const listPath = `/api/rooms/${room.id}/messages`;
  const posted = await call('POST', listPath, { kind: 'chat', body: '삭제할 원문' }, user.token);
  assert.equal(posted.status, 200, JSON.stringify(posted.error));
  const parent = posted.messages?.[0];
  assert.ok(parent?.id);
  const reply = (await call('POST', listPath, { kind: 'chat', body: '남길 답글', threadId: parent.id }, owner.token)).messages?.[0];
  assert.ok(reply?.id);
  const snapshot = db.prepare('SELECT body FROM messages WHERE id = ?').get(reply.id).body;
  const insertFile = db.prepare('INSERT INTO files(id, room_id, size, uploaded_by, message_id, created_at) VALUES (?, ?, 5, ?, ?, ?)');
  const at = '2026-11-27T10:00:00.000Z';
  insertFile.run('departed-file', room.id, humanId, parent.id, at);
  insertFile.run('peer-file', room.id, owner.user.id, reply.id, at);
  const { lastInsertRowid: feedbackId } = db.prepare(`INSERT INTO feedback(user_id, kind, title, body, created_at, issue_url)
    VALUES (?, 'bug', '개인 의견', '삭제 대상 의견', ?, 'https://example.invalid/issues/18')`).run(humanId, at);
  db.prepare(`INSERT INTO feedback_files(id, feedback_id, name, mime, size, path, created_at)
    VALUES ('feedback-file', ?, '자료.txt', 'text/plain', 5, 'feedback-file', ?)`).run(feedbackId, at);
  const { token: phoneToken } = await login(user.user.email);
  const session = db.prepare('SELECT token FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(humanId).token;
  db.prepare("INSERT INTO push_devices(user_id, session_key, platform, token, created_at, last_seen) VALUES (?, ?, 'ios', 'fixture-push', ?, ?)").run(humanId, session, at, at);
  db.prepare("INSERT INTO user_settings(user_id, key, value, updated_at) VALUES (?, 'people', '{}', ?)").run(humanId, at);
  const oldSigner = db.prepare('SELECT sign_public_key FROM users WHERE id = ?').get(humanId).sign_public_key;
  const oldKeyCount = db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(room.id, owner.user.id).n;
  assert.ok(oldKeyCount > 0);

  assert.equal(server.eraseAccount(humanId, at), true);
  assert.equal(server.eraseAccount(humanId, at), false);
  assert.equal((await raw('GET', '/api/me', undefined, user.token)).status, 401);
  assert.equal((await raw('GET', '/api/me', undefined, peerSession.token)).status, 401);
  assert.equal((await raw('GET', '/api/me', undefined, phoneToken)).status, 401);
  assert.equal((await call('POST', '/api/login', { email: user.user.email, password })).status, 401);
  const retained = db.prepare('SELECT * FROM users WHERE id = ?').get(humanId);
  assert.equal(retained.status, 'deleted');
  assert.equal(retained.name, '삭제된 계정');
  assert.ok(!JSON.stringify(retained).includes(user.user.email));
  assert.equal(retained.sign_public_key, oldSigner);
  for (const col of ['login_hash', 'kdf_salt', 'enc_private_key', 'enc_sign_key', 'photo', 'title', 'status_text']) assert.equal(retained[col], '', col);
  assert.ok(retained.profile_v > 0, '얼굴 번호는 되돌아가지 않아요(앱이 기억한 옛 얼굴이 더 새것으로 보이지 않게)');
  const listed = await raw('GET', '/api/admin/users', undefined, owner.token);
  assert.ok(listed.users.every(({ id }) => id !== humanId));
  assert.equal((await raw('POST', `/api/admin/users/${humanId}`, { status: 'active' }, owner.token)).status, 404);

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices WHERE user_id = ?').get(humanId).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_settings WHERE user_id = ?').get(humanId).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM members WHERE room_id = ?').get(room.id).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(room.id, owner.user.id).n, oldKeyCount);
  assert.equal(db.prepare('SELECT key_stale FROM rooms WHERE id = ?').get(room.id).key_stale, 1);
  assert.deepEqual({ ...db.prepare('SELECT deleted, body, meta FROM messages WHERE id = ?').get(parent.id) }, { deleted: 1, body: '', meta: '{}' });
  assert.deepEqual({ ...db.prepare('SELECT thread_id, body FROM messages WHERE id = ?').get(reply.id) }, { thread_id: parent.id, body: snapshot });
  assert.deepEqual(db.prepare('SELECT id FROM files WHERE room_id = ?').all(room.id).map((row) => row.id), ['peer-file']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM feedback WHERE user_id = ?').get(humanId).n, 0);
  assert.deepEqual(db.prepare('SELECT kind, scope_id, file_id FROM account_deletion_files ORDER BY kind').all().map(Object.values), [
    ['feedback', Number(feedbackId), 'feedback-file'], ['room', room.id, 'departed-file'],
  ]);
  assert.deepEqual(db.prepare('SELECT feedback_id, issue_url FROM account_deletion_feedback_exports').all().map(Object.values), [
    [Number(feedbackId), 'https://example.invalid/issues/18'],
  ]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.notEqual((await signup(user.user.email)).id, humanId);
});

test('삭제 계정이 많아져도 가입하지 않은 주소에 유효한 소금값과 로그인 계산 세기를 반환한다', async (t) => {
  const { server, raw, owner, colleague } = await setup(t);
  const at = '2026-11-27T10:00:00.000Z';
  for (const name of ['first', 'second']) {
    const person = await colleague(`${name}@example.net`);
    assert.equal(server.eraseAccount(person.user.id, at), true);
  }
  const reference = await raw('POST', '/api/prelogin', { email: owner.user.email });
  const missing = await raw('POST', '/api/prelogin', { email: 'unknown@example.org' });
  assert.equal(reference.status, 200);
  assert.equal(missing.status, 200);
  assert.ok(reference.kdfN > 0);
  assert.equal(missing.kdfN, reference.kdfN);
  assert.match(missing.kdfSalt, /^[a-f0-9]{32}$/);
});

test('계정 삭제 도중 DB 쓰기가 실패하면 로그인과 설정을 비롯한 변경을 함께 되돌린다', async (t) => {
  const { server, raw, colleague } = await setup(t);
  const user = await colleague('leaving@gmail.com');
  const db = server.db;
  db.exec(`CREATE TRIGGER fail_erasure BEFORE UPDATE OF status ON users
    WHEN NEW.status = 'deleted' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
  const at = '2026-11-27T10:00:00.000Z';
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM user_settings WHERE user_id = ?').get(user.user.id).n;
  const signedUp = count(); // 가입할 때 서버가 적은 onboarding 도 설정 한 줄
  db.prepare("INSERT INTO user_settings(user_id, key, value, updated_at) VALUES (?, 'people', '{}', ?)").run(user.user.id, at);
  assert.throws(() => server.eraseAccount(user.user.id, at), /fixture failure/);
  assert.equal((await raw('GET', '/api/me', undefined, user.token)).status, 200);
  assert.equal(count(), signedUp + 1);
});

test('처음 열쇠를 받는 기존 구성원도 탈퇴 전에 받은 열쇠를 열고 탈퇴 계정 없이 다음 열쇠를 만든다', async (t) => {
  const { server, raw, call, owner, colleague } = await setup(t);
  const departing = await colleague('departing@gmail.com');
  await raw('GET', `/api/users?q=${encodeURIComponent(owner.user.email)}`, undefined, departing.token);
  const created = await call('POST', '/api/rooms', { title: '서명 검증 대화', invite: [{ userId: owner.user.id }] }, departing.token);
  assert.equal(created.status, 200);
  const roomId = created.room.id;
  assert.equal((await raw('POST', `/api/rooms/${roomId}/members`, { userId: owner.user.id }, departing.token)).status, 200);
  const path = `/api/rooms/${roomId}/messages`;
  const posted = await call('POST', path, { kind: 'chat', body: '남아야 하는 동료의 기록' }, owner.token);
  assert.equal(posted.status, 200);
  const unrelated = await colleague('out-of-room@gmail.com');
  const late = await colleague('unopened@gmail.com');
  await raw('GET', `/api/users?q=${encodeURIComponent(late.user.email)}`, undefined, departing.token);
  const added = await call('POST', `/api/rooms/${roomId}/members`, { userId: late.user.id }, departing.token);
  assert.equal(added.status, 200);

  const row = server.db.prepare('SELECT version, wrapped, created_by FROM room_keys WHERE room_id = ? AND user_id = ?');
  const grant = row.get(roomId, late.user.id);
  assert.equal(grant.created_by, departing.user.id);
  assert.match(grant.wrapped, /.+/);
  const at = '2026-11-27T10:00:00.000Z';
  assert.equal(server.eraseAccount(departing.user.id, at), true);

  const fetchRoom = async (token) => (await raw('GET', '/api/keys', undefined, token)).rooms.find((room) => room.roomId === roomId);
  const recent = await fetchRoom(late.token);
  assert.ok(!recent.members.includes(departing.user.id));
  assert.ok(recent.keys.find((key) => key.version === grant.version)?.historicalSigner);

  const replaceWrapped = server.db.prepare('UPDATE room_keys SET wrapped = ? WHERE room_id = ? AND user_id = ? AND version = ?');
  replaceWrapped.run(grant.wrapped + 'A', roomId, late.user.id, grant.version);
  assert.equal((await fetchRoom(late.token)).keys.find((key) => key.version === grant.version)?.historicalSigner, undefined);
  replaceWrapped.run(grant.wrapped, roomId, late.user.id, grant.version);
  assert.equal(await fetchRoom(unrelated.token), undefined);

  const legacy = await raw('POST', '/api/keys/requests', { kind: 'room', targetId: roomId, broken: [grant.version] }, late.token);
  assert.equal(legacy.status, 200);
  assert.equal(row.get(roomId, late.user.id).wrapped, grant.wrapped);
  const notFromDeparted = await raw('POST', '/api/keys/requests', { kind: 'room', targetId: roomId }, departing.token);
  assert.equal(notFromDeparted.status, 401);
  const grantPath = '/api/keys/grants';
  const fromDeparted = await raw('POST', grantPath, { kind: 'room', targetId: roomId, userId: late.user.id }, departing.token);
  assert.equal(fromDeparted.status, 401);
  const toDeparted = await raw('POST', grantPath, { kind: 'room', targetId: roomId, userId: departing.user.id }, late.token);
  assert.equal(toDeparted.error?.code, 'bad_key_target');

  const fresh = appClient(raw, { mac: false });
  const signedIn = await fresh('POST', '/api/login', { email: late.user.email, password });
  assert.equal(signedIn.status, 200);
  const previous = await fresh('GET', `${path}/${posted.messages[0].id}`, undefined, signedIn.token);
  assert.equal(previous.message.body, '남아야 하는 동료의 기록');
  assert.equal(previous.message.locked, undefined);
  await fresh.keys(signedIn.token).sync();
  const current = await fetchRoom(signedIn.token);
  assert.ok(current.version > grant.version);
  assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM room_keys WHERE room_id = ? AND user_id = ?').get(roomId, departing.user.id).n, 0);
  const next = await fresh('POST', path, { kind: 'chat', body: '탈퇴 후 첫 대화' }, signedIn.token);
  assert.equal(next.status, 200, JSON.stringify(next.error));
});

test('삭제할 첨부를 디스크에서 지우고 실패한 파일만 남겨 재시도한다', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-account-file-fixture-'));
  const filesDir = join(root, 'files');
  const feedbackDir = join(root, 'feedback');
  const dbPath = join(root, 'rooms.db');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(filesDir, '3'), { recursive: true });
  mkdirSync(join(feedbackDir, '5', 'retry-file'), { recursive: true });
  writeFileSync(join(filesDir, '3', 'gone-file'), 'encrypted fixture');
  writeFileSync(join(filesDir, '3', 'keep-file'), 'other content');
  const db = storage.openDb(dbPath);
  db.exec(`INSERT INTO account_deletion_files (kind, scope_id, file_id) VALUES
    ('room', 3, 'gone-file'), ('room', 3, 'already-missing'), ('feedback', 5, 'retry-file')`);

  assert.equal(typeof storage.drainAccountDeletionFiles, 'function');
  assert.deepEqual(storage.drainAccountDeletionFiles(db, filesDir, feedbackDir), { removed: 2, pending: 1 });
  assert.ok(!existsSync(join(filesDir, '3', 'gone-file')));
  assert.ok(existsSync(join(filesDir, '3', 'keep-file')));
  db.close();

  rmSync(join(feedbackDir, '5', 'retry-file'), { recursive: true });
  writeFileSync(join(feedbackDir, '5', 'retry-file'), 'fixture');
  const reopened = storage.openDb(dbPath);
  t.after(() => reopened.close());
  assert.deepEqual(storage.drainAccountDeletionFiles(reopened, filesDir, feedbackDir), { removed: 1, pending: 0 });
  assert.ok(!existsSync(join(feedbackDir, '5', 'retry-file')));
});

test('계정 삭제는 사람마다 하나인 style:mine 잠긴 값도 지운다', async (t) => {
  const { raw, call, server, colleague } = await setup(t, { accountDeletionEnabled: true });
  const user = await colleague('style@example.com');
  const sealed = `s1.style.1.v1.${'A'.repeat(43)}.${'A'.repeat(16)}.${'A'.repeat(64)}.v1.${'A'.repeat(16)}.${'A'.repeat(80)}`;
  assert.equal((await raw('PUT', '/api/me/sealed/style:mine', { baseRev: 0, body: sealed }, user.token)).status, 200);
  const count = () => server.db.prepare('SELECT COUNT(*) AS n FROM user_sealed WHERE user_id = ? AND key = ?').get(user.user.id, 'style:mine').n;
  assert.equal(count(), 1);
  assert.equal((await raw('POST', PREVIEW, await confirmBody(raw, call, user), user.token)).status, 200);
  assert.equal(count(), 0);
});

test('삭제하는 사람이 받은 열린 상담 요청은 방을 나갈 때처럼 닫는다', async (t) => {
  const { raw, call, owner, colleague, server } = await setup(t, { accountDeletionEnabled: true });
  const target = await colleague('consult-target@gmail.com');
  const { room } = await call('POST', '/api/rooms', { title: '상담 받은 사람 삭제', kind: 'feature', invite: [{ userId: target.user.id }] }, owner.token);
  const keyVersion = server.db.prepare('SELECT key_version AS k FROM rooms WHERE id = ?').get(room.id).k;
  const sealed = `v1.${'A'.repeat(15)}Q.${'B'.repeat(40)}`; // 서버는 잠긴 모양만 봅니다.
  const asked = await raw('POST', `/api/rooms/${room.id}/messages`, { kind: 'question', body: sealed, keyVersion, targetUserId: target.user.id, meta: { needsDecision: true, consult: { v: 1, n: 2 } } }, owner.token);
  assert.equal(asked.status, 200, JSON.stringify(asked.error));
  const qid = asked.messages[0].id;
  const metaOf = () => JSON.parse(server.db.prepare('SELECT meta FROM messages WHERE id = ?').get(qid).meta);
  assert.equal(metaOf().closed, undefined);
  assert.equal((await raw('POST', PREVIEW, await confirmBody(raw, call, target), target.token)).state, 'server_removed');
  assert.equal(metaOf().closed, true);
  const closed = server.db.prepare("SELECT COUNT(*) AS n FROM decisions d JOIN messages m ON m.id = d.request_id WHERE m.room_id = ? AND m.kind = 'decision_request' AND d.outcome = 'closed'").get(room.id).n;
  assert.equal(closed, 1);
});
