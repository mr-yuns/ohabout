// 끝난 로그인의 까닭: 먼저 끝난 로그인(비밀번호를 바꿈, 날짜가 지남)도 나중에 계정이 지워지거나 사용이 중지되면 그 까닭으로 올려 써, 꺼져 있던 폰이 남긴 글을 지울 수 있는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { openDb, sessionKey } from '../src/db.js';
import { appClient, PROTO_HEADER } from './support/client.js';

const PASS = 'ended-session-fixture-1', NEXT = 'ended-session-fixture-2', DAY = 864e5;
const hash = (token) => createHash('sha256').update(token).digest('hex');

async function setup(t, options = {}) {
  let skew = 0;
  const srv = createRoomServer({ rateLimit: false, accountDeletionEnabled: true, publicEmailDomains: ['example.invalid'], mailer: { send: async () => {} }, clock: () => Date.now() + skew, ...options });
  await new Promise((done) => srv.server.listen(0, '127.0.0.1', done));
  let closed = false;
  const close = async () => { if (closed) return; closed = true; await srv.close(); srv.db.close(); };
  t.after(close);
  const origin = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw);
  await app('POST', '/api/signup', { email: 'admin@example.invalid', password: PASS, name: '운영자' });
  const admin = await app('POST', '/api/login', { email: 'admin@example.invalid', password: PASS });
  let n = 0;
  const person = async () => {
    const email = `ended-${n += 1}@example.invalid`;
    const { user } = await app('POST', '/api/signup', { email, password: PASS, name: '사람' });
    if (user.status !== 'active') assert.equal((await app('POST', `/api/admin/users/${user.id}`, { status: 'active' }, admin.token)).status, 200);
    const login = async (password = PASS) => (await app('POST', '/api/login', { email, password })).token;
    return { id: user.id, email, login };
  };
  const reason = async (token) => (await raw('GET', '/api/me', undefined, token)).error?.detail?.reason;
  const asked = async (...tokens) => { const { reasons } = await raw('POST', '/api/session-ends', { sessions: tokens.map(hash) }); return tokens.map((x) => reasons[hash(x)]); };
  const changePassword = async (token) => assert.equal((await app('PATCH', '/api/me', { currentPassword: PASS, newPassword: NEXT }, token)).status, 200);
  const disable = async (id) => assert.equal((await app('POST', `/api/admin/users/${id}`, { status: 'disabled' }, admin.token)).status, 200);
  const rows = (id) => srv.db.prepare('SELECT token, reason, user_id FROM ended_sessions WHERE user_id = ?').all(id);
  return { srv, raw, app, admin, person, reason, asked, changePassword, disable, rows, close, later: (ms) => { skew = ms; } };
}

test('비밀번호를 바꿔 먼저 끝난 로그인도 계정 삭제·사용 중지 뒤에는 그 까닭으로 알려 주고, 지운 계정의 번호는 남기지 않는다', async (t) => {
  const s = await setup(t);
  for (const [want, end] of [['disabled', s.disable], ['account_deleted', (id) => s.srv.eraseAccount(id)]]) {
    const me = await s.person(), away = await me.login(), here = await me.login();
    await s.changePassword(here);
    assert.equal(await s.reason(away), 'password_changed');
    await end(me.id);
    assert.deepEqual([await s.reason(away), await s.reason(here), ...await s.asked(away, here)], [want, want, want, want]);
    assert.equal(s.rows(me.id).length, want === 'disabled' ? 2 : 0);
  }
});

test('날짜가 지나 끝난 로그인은 만료로만 보이다가, 치운 뒤에라도 계정이 지워지면 삭제로 알려 준다', async (t) => {
  const s = await setup(t);
  for (const purged of [true, false]) {
    const me = await s.person(), away = await me.login();
    s.srv.db.prepare("UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ?").run(me.id);
    if (purged) { s.srv.purge(); assert.equal(s.srv.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(me.id).n, 0); }
    assert.deepEqual([await s.reason(away), ...await s.asked(away)], [undefined, undefined]);
    s.srv.eraseAccount(me.id);
    assert.deepEqual([await s.reason(away), ...await s.asked(away)], ['account_deleted', 'account_deleted']);
  }
});

test('로그아웃은 있던 로그인일 때만 적고, 다시 묻기는 해시만 받아 끝난 까닭만 말한다', async (t) => {
  const s = await setup(t);
  const me = await s.person(), token = await me.login(), live = await me.login();
  assert.equal((await s.raw('POST', '/api/logout', undefined, token)).status, 200);
  assert.equal(await s.reason(token), 'logout');
  const count = () => s.srv.db.prepare('SELECT COUNT(*) AS n FROM ended_sessions').get().n, before = count();
  for (const x of ['x'.repeat(43), token]) await s.raw('POST', '/api/logout', undefined, x);
  assert.equal(count(), before);
  assert.deepEqual(await s.asked(token, live, 'x'.repeat(43)), ['logout', undefined, undefined]);
  for (const sessions of [[token], [sessionKey(token)], 'x', undefined, [null, 7]]) assert.deepEqual((await s.raw('POST', '/api/session-ends', { sessions })).reasons, {});
  assert.equal((await s.raw('GET', '/api/me', undefined, hash(token))).status, 401);
});

test('까닭은 30일까지(지우게 하는 까닭은 1년), 사람마다 최근 200줄까지: 한 사람이 되풀이해도 다른 사람의 까닭은 남는다', async (t) => {
  const s = await setup(t);
  const me = await s.person(), away = await me.login();
  await s.changePassword(await me.login());
  const put = s.srv.db.prepare('INSERT INTO ended_sessions (token, reason, at, user_id) VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 260; i += 1) put.run(`sha256:${i}`, 'logout', new Date(Date.now() + i).toISOString(), 9999);
  s.srv.purge();
  assert.deepEqual([s.rows(9999).length, s.rows(9999).some((r) => r.token === 'sha256:0'), await s.reason(away)], [200, false, 'password_changed']);
  s.later(31 * DAY); s.srv.purge();
  assert.deepEqual([s.rows(9999).length, await s.reason(away)], [0, undefined]);
});

test('user_id 칸이 없던 DB도 그대로 열리고, 그 칸을 모르는 서버로 되돌려 적은 줄이 섞여도 된다', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ended-')), dbPath = join(dir, 'room.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const old = openDb(dbPath);
  old.exec('DROP TABLE ended_sessions; CREATE TABLE ended_sessions (token TEXT PRIMARY KEY, reason TEXT NOT NULL, at TEXT NOT NULL); CREATE INDEX ended_sessions_at ON ended_sessions(at)');
  const put = 'INSERT OR REPLACE INTO ended_sessions (token, reason, at) VALUES (?, ?, ?)';
  old.prepare(put).run(sessionKey('old'), 'password_changed', new Date().toISOString());
  old.close();
  const s = await setup(t, { dbPath, backupDir: '' });
  assert.equal(await s.reason('old'), 'password_changed');
  s.srv.db.prepare(put).run(sessionKey('back'), 'device_removed', new Date().toISOString());
  s.srv.purge();
  assert.deepEqual(await s.asked('old', 'back'), ['password_changed', 'device_removed']);
  await s.close();
  openDb(dbPath).close();
});

test('기록이 상한을 넘치면 스스로 로그아웃한 것과 날짜가 지난 것부터 지우고, 내보냄·사용 중지·삭제는 마지막까지 둔다', async (t) => {
  const s = await setup(t);
  const put = s.srv.db.prepare('INSERT INTO ended_sessions (token, reason, at) VALUES (?, ?, ?)'), at = (i) => new Date(Date.now() - 1e8 + i).toISOString();
  s.srv.db.exec('DELETE FROM ended_sessions; BEGIN');
  for (const [i, reason] of ['device_removed', 'disabled', 'account_deleted', 'password_changed'].entries()) put.run(`old-${reason}`, reason, at(i)); // 가장 오래된 것
  for (let i = 0; i < 100010; i += 1) put.run(`new-${i}`, i % 2 ? 'logout' : 'expired', at(100 + i));
  s.srv.db.exec('COMMIT'); s.srv.purge();
  const left = s.srv.db.prepare('SELECT token FROM ended_sessions').all().map((r) => r.token);
  assert.deepEqual([left.length, left.filter((x) => x.startsWith('old-')).length, left.includes('new-0'), left.includes('new-100009')], [100000, 4, false, true]);
});
