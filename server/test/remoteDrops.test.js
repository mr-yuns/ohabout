// 폰 → 내 Mac 에이전트 첨부(POST·GET·DELETE /api/me/drops, docs/remote-ai.md): 같은 사람만 받고 지울 수 있고,
// 크기·개수 한도 안에서만 받으며, 받아 가지 않은 것은 정한 시간이 지나면 지워져요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';

async function setup(limits = {}, { rateLimit = false } = {}) {
  const srv = createRoomServer({ rateLimit, limits });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, ...(text ? JSON.parse(text) : {}) };
  };
  const call = appClient(raw);
  const a = await call('POST', '/api/signup', { email: 'a@example.com', name: '가온', password: 'password-test-1' });
  const adminToken = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1', device: 'admin-setup' })).token;
  const b = await call('POST', '/api/signup', { email: 'b@example.com', name: '나래', password: 'password-test-1' });
  await call('POST', `/api/admin/users/${b.user.id}`, { status: 'active', orgAdmin: false }, adminToken);
  const login = async (key, client = 'mac', device = '') => (await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1', ...(client === 'mobile' ? { client, device } : { device: device || 'Mac' }) })).token;
  const put = async (token, bytes) => {
    const res = await fetch(`${base}/api/me/drops`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: bytes });
    return { status: res.status, ...(await res.json()) };
  };
  const get = async (token, id) => {
    const res = await fetch(`${base}/api/me/drops/${id}`, { headers: { Authorization: `Bearer ${token}` } });
    return { status: res.status, bytes: res.ok ? new Uint8Array(await res.arrayBuffer()) : null, json: res.ok ? null : await res.json(), headers: res.headers };
  };
  const del = async (token, id) => (await fetch(`${base}/api/me/drops/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })).status;
  return { srv, base, login, put, get, del, stop: () => srv.close() };
}

test('폰이 올린 것을 같은 사람의 Mac 이 그대로 받고 지우면 다시 받을 수 없어요. 다른 사람은 번호를 알아도 받거나 지울 수 없어요', async () => {
  const t = await setup();
  try {
    const phone = await t.login('a', 'mobile', 'iPhone');
    const mac = await t.login('a', 'mac', 'MacBook');
    const other = await t.login('b', 'mac', 'B Mac');
    const bytes = new Uint8Array(300 * 1024).map((_, i) => (i * 7) & 255);
    const up = await t.put(phone, bytes);
    assert.equal(up.status, 200);
    assert.match(up.drop.id, /^[0-9a-f]{32}$/);
    assert.equal(up.drop.size, bytes.length);
    const theirs = await t.get(other, up.drop.id);
    assert.equal(theirs.status, 404);
    assert.equal(await t.del(other, up.drop.id), 200); // 다른 사람이 지워도(자기 폴더만 봄) 내 것은 남아요
    const got = await t.get(mac, up.drop.id);
    assert.equal(got.status, 200);
    assert.deepEqual(got.bytes, bytes);
    assert.equal(got.headers.get('content-type'), 'application/octet-stream');
    assert.equal(got.headers.get('cache-control'), 'no-store');
    assert.equal(await t.del(mac, up.drop.id), 200);
    assert.equal((await t.get(mac, up.drop.id)).status, 404);
    assert.equal(await t.del(mac, up.drop.id), 200); // 두 번 지워도 괜찮아요(폰·Mac 이 함께 지울 수 있음)
  } finally { await t.stop(); }
});

test('로그인하지 않았거나 모양이 틀린 번호·빈 본문·너무 큰 파일은 받지 않아요', async () => {
  const t = await setup({ dropMax: 1024 });
  try {
    const phone = await t.login('a', 'mobile', 'iPhone');
    assert.equal((await t.put('', new Uint8Array(10))).status, 401);
    assert.equal((await t.put(phone, new Uint8Array(0))).status, 400);
    const big = await t.put(phone, new Uint8Array(2048));
    assert.equal(big.status, 413);
    assert.equal(big.error.code, 'file_too_large');
    for (const id of ['a'.repeat(31), 'A'.repeat(32), '..%2F..%2Fetc']) assert.notEqual((await t.get(phone, id)).status, 200); // 번호 모양(소문자 16진 32자)이 아니면 이 길이 아니에요
  } finally { await t.stop(); }
});

test('받아 가지 않은 것은 한 사람이 정한 수까지만 두고, 정한 시간이 지나면 지워져요', async () => {
  const t = await setup({ dropsLive: 2, dropKeepMs: 150 });
  try {
    const phone = await t.login('a', 'mobile', 'iPhone');
    const other = await t.login('b', 'mobile', 'B phone');
    const one = await t.put(phone, new Uint8Array(10).fill(1));
    const two = await t.put(phone, new Uint8Array(10).fill(2));
    assert.equal(one.status, 200);
    assert.equal(two.status, 200);
    const full = await t.put(phone, new Uint8Array(10).fill(3));
    assert.equal(full.status, 429);
    assert.equal(full.error.code, 'too_many_pending');
    assert.equal((await t.put(other, new Uint8Array(10))).status, 200); // 다른 사람의 수와 따로 셈
    await new Promise((r) => setTimeout(r, 250));
    const again = await t.put(phone, new Uint8Array(10).fill(4)); // 올리기마다 지난 것을 먼저 치워요
    assert.equal(again.status, 200);
    assert.equal((await t.get(phone, one.drop.id)).status, 404);
    assert.equal((await t.get(phone, two.drop.id)).status, 404);
    assert.equal((await t.get(phone, again.drop.id)).status, 200);
  } finally { await t.stop(); }
});

test('서버가 이 길을 안다고 /api/health 에 알리고(drops), 크기를 알리지 않은 올리기도 받는 동안 1시간 양을 세요', async () => {
  const t = await setup({ dropBytesPerHour: 1000 }, { rateLimit: true });
  try {
    assert.equal((await (await fetch(`${t.base}/api/health`)).json()).drops, true);
    const phone = await t.login('a', 'mobile', 'iPhone');
    const chunked = (n) => new ReadableStream({ start(c) { for (let i = 0; i < n; i += 1) c.enqueue(new Uint8Array(100)); c.close(); } });
    const post = async (n) => { const res = await fetch(`${t.base}/api/me/drops`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${phone}` }, body: chunked(n), duplex: 'half' }); return { status: res.status, ...(await res.json()) }; };
    assert.equal((await post(6)).status, 200);
    const over = await post(6);
    assert.equal(over.status, 429);
    assert.equal(over.error.code, 'upload_limited');
  } finally { await t.stop(); }
});
