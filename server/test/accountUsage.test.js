// 계정에 남긴 사용 한도(PUT /api/me/settings/aiUsage): 잠긴 글만 받음, 더 새로 읽은 값이 이김(기기 시계와 상관없이), 지우기, 본인만.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const file = join(mkdtempSync(join(tmpdir(), 'usage-')), 'room.db');
const T = {};
const KEY = '/api/me/settings/aiUsage';
const MIN = 60e3;
const sealed = (mark) => `s1.usage.1766545200000.v1.${mark}.b.c.v1.d.e`;
before(async () => {
  srv = createRoomServer({ dbPath: file, rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  for (const [email, name] of [['a@example.com', '가나'], ['b@example.com', '다라']]) await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
  const login = async (email) => (await call('POST', '/api/login', { email, password: 'password-test-1' })).token;
  T.a = await login('a@example.com');
  for (const u of (await call('GET', '/api/admin/users', null, T.a)).users.filter((u) => u.status === 'pending')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: false }, T.a);
  T.b = await login('b@example.com');
});
after(() => srv.close());
const call = appClient(async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, ...(await res.json()) };
});
const put = (mark, chosenAgo, more = {}) => call('PUT', KEY, { value: { body: mark && sealed(mark) }, chosenAgo, ...more }, T.a);
const read = async (token = T.a) => (await call('GET', '/api/me/settings', null, token)).settings.aiUsage;
const rows = () => { const db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare("SELECT key, value FROM user_settings WHERE key LIKE '%aiUsage'").all(); } finally { db.close(); } };

test('잠긴 글만 받고 모르는 칸은 버려요. 본인만 읽고, 서버에 남는 것은 잠긴 글과 읽은 때뿐', async () => {
  for (const value of [undefined, null, [], {}, { body: '42%' }, { platforms: [{ id: 'claude', used: 42 }] }, { body: sealed('x').replace('usage', 'memo') }]) assert.equal((await call('PUT', KEY, { value }, T.a)).status, 400, JSON.stringify(value));
  const r = await call('PUT', KEY, { value: { body: sealed('one'), email: 'a@example.com', plan: 'max' }, chosenAgo: 2 * MIN, by: 'mac' }, T.a);
  assert.deepEqual([r.status, r.value, r.stale], [200, { body: sealed('one') }, false]);
  const got = await read();
  assert.deepEqual(got.value, { body: sealed('one') });
  assert.equal(Date.parse(got.updatedAt) - Date.parse(got.chosenAt), 2 * MIN);
  assert.equal(await read(T.b), undefined);
  assert.doesNotMatch(JSON.stringify(rows()), /example\.com|max|mac/);
  assert.equal((await call('PUT', KEY, { value: { body: sealed('x') } })).status, 401);
});

test('더 새로 읽은 값이 이기고, 진 쪽은 지금 값을 받으며 알림도 가지 않아요. 같은 때(기본 플랫폼만 바뀜)는 나중 것', async () => {
  await put('two', 10 * MIN);
  assert.equal((await read()).value.body, sealed('one'), '10분 전에 읽은 값은 2분 전 값을 덮지 못함');
  const socket = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  const events = [];
  await new Promise((ready) => {
    socket.on('message', (raw) => { const m = JSON.parse(raw); events.push(m); if (m.type === 'hello') ready(); });
    socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token: T.a, proto: 3 })));
  });
  const lost = await put('two', 10 * MIN);
  assert.deepEqual([lost.status, lost.stale, lost.value], [200, true, { body: sealed('one') }]);
  const won = await put('three', MIN);
  assert.equal(won.stale, false);
  assert.equal((await put('four', MIN + 5000)).stale, false, '요청이 오가는 시간만큼의 차이');
  assert.equal((await put('five', 0)).stale, false);
  assert.equal((await read()).chosenAt, undefined);
  assert.equal((await put('six', MIN)).stale, true, '읽은 때가 따로 없는 값은 올린 때로 견줌');
  await new Promise((r) => setTimeout(r, 80));
  const heard = events.filter((e) => e.type === 'settings.changed');
  assert.deepEqual(heard.map((e) => [e.key, e.value.body]), ['three', 'four', 'five'].map((m) => ['aiUsage', sealed(m)]));
  assert.deepEqual([heard[0].updatedAt, Date.parse(heard[0].updatedAt) - Date.parse(heard[0].chosenAt)], [won.updatedAt, MIN]);

  // 지우기: 그사이 다른 Mac 이 올렸으면 두고, 아니면 줄째 지우고 알려요
  const kept = await put('', 0, { baseUpdatedAt: won.updatedAt });
  assert.deepEqual([kept.stale, kept.value.body], [true, sealed('five')]);
  const gone = await put('', 0, { baseUpdatedAt: kept.updatedAt });
  assert.deepEqual([gone.status, gone.stale, gone.value], [200, false, null]);
  assert.equal(await read(), undefined);
  assert.deepEqual(rows(), []);
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual([events.at(-1).key, events.at(-1).value], ['aiUsage', null]);
  assert.equal((await put('', 0)).status, 200, '없는 것을 지워도 그대로');
  assert.equal((await put('old', 3 * 24 * 60 * MIN)).stale, false, '지운 뒤에는 옛 값도 받음');
  socket.close();
});

test('서버 시계가 뒤로 간 뒤에 읽은 값도 남아요(앞날로 적힌 옛 값에 지지 않음)', async () => {
  await put('before', 0);
  const { updatedAt } = await read();
  const db = new DatabaseSync(file); try { db.prepare("UPDATE user_settings SET updated_at = ? WHERE key = 'aiUsage' AND updated_at = ?").run(new Date(Date.parse(updatedAt) + 10 * MIN).toISOString(), updatedAt); } finally { db.close(); }
  assert.deepEqual([(await put('after', 1000)).stale, (await read()).value.body], [false, sealed('after')]);
  assert.equal((await put('older', MIN)).stale, true, '더 먼저 읽은 값은 여전히 짐');
  await put('now', 0); // 잇달아 저장해 조금 앞선 것은 앞날로 보지 않음
  const near = new DatabaseSync(file); try { near.prepare("UPDATE user_settings SET updated_at = ? WHERE key = 'aiUsage'").run(new Date(Date.now() + 900).toISOString()); } finally { near.close(); }
  assert.deepEqual([(await put('older', MIN)).stale, (await read()).value.body], [true, sealed('now')]);
});
