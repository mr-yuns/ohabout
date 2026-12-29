// 얼굴 번호(faceV): 사진·색·상태 메시지가 바뀔 때마다 오르고, 사람을 싣는 모든 답·소식에 함께 실려요(2026-12-27). 앱은 번호가 큰 쪽을 새 얼굴로 봐요(app/src/lib/profiles.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { openDb } from '../src/db.js';
import { appClient, openSocket, PROTO_HEADER } from './support/client.js';

const PNG = (s) => `data:image/png;base64,${Buffer.from(s).toString('base64')}`;
/** 답 안의 사람 줄(사진 번호를 실은 줄) 가운데 그 사람 것 */
const rowsOf = (x, id, out = []) => {
  if (Array.isArray(x)) for (const v of x) rowsOf(v, id, out);
  else if (x && typeof x === 'object') {
    if ('photoV' in x && (x.userId ?? x.id) === id) out.push(x);
    for (const v of Object.values(x)) rowsOf(v, id, out);
  }
  return out;
};

async function world(t, options = {}) {
  const srv = createRoomServer({ allowedDomain: 'corp.example', rateLimit: false, backupDir: '', ...options });
  let open = true;
  const close = async () => { if (open) { open = false; await srv.close(); if (options.dbPath) srv.db.close(); } };
  t.after(close);
  await new Promise((ok) => srv.server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, ...await r.json() };
  };
  const call = appClient(raw, { approve: 'grant' });
  const join1 = async (email, name) => { const { user } = await call('POST', '/api/signup', { email, name, password: 'fixture-password' }); return user; };
  const login = async (email) => (await call('POST', '/api/login', { email, password: 'fixture-password' })).token;
  return { srv, base, call, join: join1, login, close };
}

test('얼굴이 바뀔 때만 오르고, 사람을 싣는 답과 소식마다 같은 번호가 실려요', async (t) => {
  const { srv, base, call, join: signup, login } = await world(t);
  const boss = await signup('boss@corp.example', '대표');
  const B = await login(boss.email);
  await call('PATCH', '/api/admin/settings', { signupApproval: false }, B);
  const yuna = await signup('yuna@corp.example', '최유나');
  if (yuna.status !== 'active') await call('POST', `/api/admin/users/${yuna.id}`, { status: 'active' }, B);
  const Y = await login(yuna.email);
  const space = (await call('GET', '/api/spaces', undefined, B)).spaces[0].id;
  const room = (await call('POST', '/api/rooms', { title: '디자인', kind: 'chat', spaceId: space }, B)).room.id;
  await call('POST', `/api/rooms/${room}/members`, { userId: yuna.id }, B);
  const dm = (await call('POST', '/api/dm', { userId: yuna.id }, B)).room.id;
  const ws = await openSocket(WebSocket, base, B);
  t.after(() => ws.close());

  let v = (await call('GET', '/api/me', undefined, Y)).user.faceV;
  assert.equal(v, 0);
  let photoV;
  for (const [what, up] of [[{ tone: 3 }, true], [{ tone: 3 }, false], [{ name: '최유나', title: '디자이너' }, false], [{ statusText: '회의 중' }, true], [{ photo: PNG('a') }, true], [{ photo: PNG('a') }, false], [{ photo: '' }, true], [{ photo: PNG('b'), tone: null, statusText: '' }, true]]) {
    const saved = (await call('PATCH', '/api/me', what, Y)).user;
    assert.ok(up ? saved.faceV > v : saved.faceV === v, JSON.stringify(what));
    ({ faceV: v, photoV } = saved);
  }

  srv.db.prepare('UPDATE users SET org_admin = 1 WHERE id = ?').run(boss.id); // /api/org 의 구성원은 회사 관리자에게만
  const answers = {};
  for (const [token, paths] of [[Y, ['/api/me']], [B, [
    '/api/rooms', `/api/rooms/${room}`, `/api/rooms/${room}?members=lite&latest=1`, `/api/rooms/${room}/members`, `/api/rooms/${room}/members?fields=mention`, `/api/rooms/${room}/members?ids=${yuna.id}`,
    `/api/rooms/${dm}`, '/api/users?q=', `/api/users?q=&spaceId=${space}`, `/api/users?q=${yuna.email}`, `/api/online?all=1&members=1`, `/api/online?spaceId=${space}&members=1&limit=50`, `/api/online?spaceId=${space}&members=1&ids=${yuna.id}`,
    `/api/spaces/${space}/members`, '/api/admin/users', '/api/org',
  ]]]) for (const path of paths) answers[path] = await call('GET', path, undefined, token);
  const heard = ws.events.filter((m) => m.type === 'event' && m.event === 'member.changed' && m.data.member?.userId === yuna.id);
  answers['member.changed'] = heard.at(-1);
  const same = (path, r) => {
    const rows = rowsOf(r, yuna.id);
    assert.ok(rows.length, `${path}: 사람 줄이 없음`);
    for (const row of rows) assert.deepEqual([row.faceV, row.photoV, row.tone], [v, photoV, null], path);
  };
  for (const [path, r] of Object.entries(answers)) same(path, r);
  const seq = heard.filter((m) => m.roomId === room).map((m) => m.data.member.faceV);
  assert.deepEqual(seq, [...seq].sort((a, b) => a - b), '소식의 번호는 온 차례대로 올라요');
  assert.equal(rowsOf(ws.events[0], boss.id)[0].faceV, 0, '다시 이어질 때의 내 정보(hello)');

  const page = await call('GET', `/api/rooms/${room}/members?limit=1`, undefined, B);
  same('구성원 다음 쪽', await call('GET', `/api/rooms/${room}/members?limit=1&cursor=${encodeURIComponent(page.next)}`, undefined, B));
  srv.db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(dm, yuna.id);
  same('구성원 줄이 없는 1:1 상대', (await call('GET', '/api/rooms', undefined, B)).rooms.find((r) => r.id === dm));
  // 300명이 넘는 방은 핵심 구성원(역할 있는 사람 등)만 실어요
  const at = new Date().toISOString();
  const addUser = srv.db.prepare("INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, created_at) VALUES (?, ?, 'x', 'x', 1, ?, 'x', ?, 'x', 'active', ?)");
  const addMember = srv.db.prepare("INSERT INTO members (room_id, user_id, role, ai, last_read_id, joined_at, from_id) VALUES (?, ?, '', 'none', 0, ?, 0)");
  for (let i = 0; i < 300; i++) addMember.run(room, addUser.run(`m${i}@corp.example`, `사람${i}`, `k${i}`, `s${i}`, at).lastInsertRowid, at);
  srv.db.prepare("UPDATE members SET role = 'dev' WHERE room_id = ? AND user_id = ?").run(room, yuna.id);
  const lite = await call('GET', `/api/rooms/${room}?members=lite&latest=1`, undefined, B);
  assert.ok(lite.membersLite);
  same('큰 방의 핵심 구성원', lite);
});

test('이 번호가 없던 자료를 열면 0 부터이고, 있던 사진·색은 그대로예요', async (t) => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'face-')), 'rooms.db');
  const first = await world(t, { dbPath });
  await first.join('boss@corp.example', '대표');
  const { photoV } = (await first.call('PATCH', '/api/me', { tone: 2, photo: PNG('a') }, await first.login('boss@corp.example'))).user;
  await first.close();
  const old = new DatabaseSync(dbPath);
  old.exec('ALTER TABLE users DROP COLUMN profile_v'); // 1.0.97 까지의 표
  old.close();
  openDb(dbPath).close();
  const again = await world(t, { dbPath });
  const { user } = await again.call('GET', '/api/me', undefined, await again.login('boss@corp.example'));
  assert.deepEqual([user.faceV, user.photoV, user.tone], [0, photoV, 2]);
  assert.ok((await again.call('PATCH', '/api/me', { tone: 4 }, await again.login('boss@corp.example'))).user.faceV > 0);
});

test('서버를 백업으로 되돌려도, 그 뒤에 바꾼 얼굴과 사진의 번호는 전에 나간 번호보다 커요', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'face-'));
  const [dbPath, backup] = [join(dir, 'rooms.db'), join(dir, 'backup.db')];
  const save = async (w, b) => (await w.call('PATCH', '/api/me', b, await w.login('boss@corp.example'))).user;
  const first = await world(t, { dbPath });
  await first.join('boss@corp.example', '대표');
  await save(first, { photo: PNG('a') });
  await first.close();
  copyFileSync(dbPath, backup);
  const later = await world(t, { dbPath });
  for (const s of 'bcde') await save(later, { photo: PNG(s) });
  const seen = await save(later, { tone: 1 }); // 켜 둔 앱이 기억하는 마지막 번호
  await later.close();
  const restored = await world(t, { dbPath: backup });
  const now = await save(restored, { photo: PNG('z') });
  assert.ok(now.faceV > seen.faceV && now.photoV > seen.photoV);
});
