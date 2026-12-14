// 사람 찾기 GET /api/users: 기본은 50명, limit 로 더 받을 수 있고(최대 LIM.usersListMax, 기본 500) 보이는 범위는 같음, 한 사람이 1분에 부르는 횟수 제한
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, token;
before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  token = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  for (let i = 0; i < 59; i += 1) await call('POST', '/api/signup', { email: `u${String(i).padStart(2, '0')}@example.com`, name: `사용자${String(i).padStart(2, '0')}`, password: 'password-test-2' });
  const pending = (await call('GET', '/api/admin/users', null, token)).users.filter((u) => u.status === 'pending');
  await call('POST', `/api/admin/users/${pending[0].id}`, { status: 'active', orgAdmin: true }, token);
  const companyToken = (await call('POST', '/api/login', { email: 'u00@example.com', password: 'password-test-2' })).token;
  for (const u of pending.slice(1)) await rawCall('PATCH', `/api/org/users/${u.id}`, { status: 'active', spaceKeys: [] }, companyToken);
});
after(() => srv.close());

const call = appClient(rawCall);
async function rawCall(method, path, body, tok) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}

test('limit 가 없으면 예전처럼 50명까지, limit 를 주면 모두(60명)', async () => {
  assert.equal((await call('GET', '/api/users?q=', null, token)).users.length, 50);
  assert.equal((await call('GET', '/api/users?q=&limit=2000', null, token)).users.length, 60);
  assert.equal((await call('GET', '/api/users?q=&limit=5', null, token)).users.length, 5);
});

test('limit 가 잘못되면(0·음수·글자) 기본 50, 검색어는 그대로 적용', async () => {
  for (const bad of ['0', '-3', 'abc', '']) assert.equal((await call('GET', `/api/users?q=&limit=${bad}`, null, token)).users.length, 50, bad);
  const hit = (await call('GET', '/api/users?q=사용자07&limit=2000', null, token)).users;
  assert.deepEqual(hit.map((u) => u.email), ['u07@example.com']);
});

test('공간 범위(spaceId)에도 limit 가 적용되고, 같은 사람 범위를 돌려줌', async () => {
  const spaces = (await call('GET', '/api/spaces', null, token)).spaces;
  const all = spaces.find((s) => s.isDefault);
  const some = (await call('GET', `/api/users?q=&spaceId=${all.id}&limit=2000`, null, token)).users;
  assert.ok(some.length >= 59);
  const def = (await call('GET', `/api/users?q=&spaceId=${all.id}`, null, token)).users;
  assert.equal(def.length, 50);
});

test('한 번에 받는 수는 상한(usersListMax)까지, 1분에 부르는 횟수(usersPerMinute)를 넘으면 429', async () => {
  const s2 = createRoomServer({ rateLimit: true, allowedDomain: 'example.com', limits: { usersListMax: 10, usersPerMinute: 3 } });
  await new Promise((r) => s2.server.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.server.address().port}`;
  const raw2 = async (method, path, body, tok) => {
    const res = await fetch(b2 + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const c2 = appClient(raw2);
  try {
    await c2('POST', '/api/signup', { email: 'boss@example.com', name: '보스', password: 'password-test-1' });
    const tok = (await c2('POST', '/api/login', { email: 'boss@example.com', password: 'password-test-1' })).token;
    // 같은 회사 사람 12명을 DB 에 바로 넣음(가입·승인을 되풀이하면 가입 횟수 제한에 걸려서)
    const cols = s2.db.prepare('PRAGMA table_info(users)').all().map((c) => c.name).filter((c) => !['id', 'email', 'name', 'is_admin'].includes(c));
    const copy = s2.db.prepare(`INSERT INTO users (email, name, is_admin, ${cols.join(', ')}) SELECT ?, ?, 0, ${cols.join(', ')} FROM users WHERE email = 'boss@example.com'`);
    for (let i = 0; i < 12; i += 1) copy.run(`p${i}@example.com`, `사람${i}`);
    assert.equal((await raw2('GET', '/api/users?q=&limit=2000', null, tok)).users.length, 10);
    assert.equal((await raw2('GET', '/api/users?q=', null, tok)).status, 200);
    assert.equal((await raw2('GET', '/api/users?q=', null, tok)).status, 200);
    const many = await raw2('GET', '/api/users?q=', null, tok);
    assert.equal(many.status, 429);
    assert.equal(many.error.code, 'too_fast');
  } finally {
    await s2.close();
  }
});
