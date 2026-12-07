// 사용자별 설정(GET /api/me/settings · PUT /api/me/settings/:key): 로그인, 허용한 키, 값 검사, 마지막에 쓴 것이 이김, 다른 기기에 알림, 본인만
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'a@example.com', name: '가나', password: 'password-test-1' });
  await call('POST', '/api/signup', { email: 'b@example.com', name: '다라', password: 'password-test-2' });
  T.a = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.a)).users.filter((u) => u.status === 'pending')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: false }, T.a);
  T.b = (await call('POST', '/api/login', { email: 'b@example.com', password: 'password-test-2' })).token;
  T.a2 = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-1' })).token; // 같은 사람의 다른 기기
});
after(() => srv.close());

const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token) => new Promise((resolve) => {
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); s.events.push(m); if (m.type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('로그인한 사람만 읽고 쓰고, 처음에는 가입할 때 적은 onboarding 말고는 비어 있음', async () => {
  assert.equal((await call('GET', '/api/me/settings')).status, 401);
  assert.equal((await call('PUT', '/api/me/settings/favoritePeople', { value: [] })).status, 401);
  assert.deepEqual(Object.keys((await call('GET', '/api/me/settings', null, T.a)).settings), ['onboarding']);
});

test('가입하면 onboarding { v: 1, done: false } 가 함께 저장돼요(키가 없는 계정은 앱이 기존 계정으로 봄)', async () => {
  const got = (await call('GET', '/api/me/settings', null, T.a)).settings.onboarding;
  assert.deepEqual(got.value, { v: 1, profile: false, look: false, done: false, at: '' });
  assert.ok(got.updatedAt);
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.b)).settings.onboarding.value.done, false);
});

test('허용한 키(favoritePeople·chatGroups)만 받고 모르는 키는 404', async () => {
  for (const key of ['favoritePeople', 'chatGroups']) {
    const value = [];
    const rr = await call('PUT', `/api/me/settings/${key}`, { value }, T.a);
    assert.equal(rr.status, 200, key + JSON.stringify(rr));
  }
  for (const key of ['labsWork', 'compactChat', 'push', 'defaultAi']) {
    const r = await call('PUT', `/api/me/settings/${key}`, { value: true }, T.a);
    assert.equal(r.status, 404, key);
    assert.equal(r.error.code, 'unknown_setting');
  }
});

test('값 검사: 종류가 틀리면 400, 목록은 정리해 저장(중복·잘못된 값 제거, 이름 20자, 상한)', async () => {
  for (const [key, value] of [['favoritePeople', 'x'], ['favoritePeople', { a: 1 }], ['chatGroups', true], ['chatGroups', null]]) {
    const r = await call('PUT', `/api/me/settings/${key}`, { value }, T.a);
    assert.equal(r.status, 400, `${key}=${JSON.stringify(value)}`);
    assert.equal(r.error.code, 'bad_setting');
  }
  assert.equal((await call('PUT', '/api/me/settings/favoritePeople', {}, T.a)).status, 400); // 값 없음
  const fav = await call('PUT', '/api/me/settings/favoritePeople', { value: [3, 3, 'a', -1, 2.5, 7] }, T.a);
  assert.deepEqual(fav.value, [3, 7]);
  const many = await call('PUT', '/api/me/settings/favoritePeople', { value: Array.from({ length: 600 }, (_, i) => i + 1) }, T.a);
  assert.equal(many.value.length, 500);
  const groups = await call('PUT', '/api/me/settings/chatGroups', { value: [
    { id: 'a', name: ` ${'ㄱ'.repeat(30)} `, roomIds: [1, 1, 'x', 4] }, { id: 'a', name: '중복', roomIds: [] }, { id: '전체', name: '안 됨' }, { id: 'b', name: '  ' }, null, { id: 'c', name: '팀' },
  ] }, T.a);
  assert.deepEqual(groups.value, [{ id: 'a', name: 'ㄱ'.repeat(20), roomIds: [1, 4] }, { id: 'c', name: '팀', roomIds: [] }]);
  const fifty = await call('PUT', '/api/me/settings/chatGroups', { value: Array.from({ length: 60 }, (_, i) => ({ id: `g${i}`, name: `그룹${i}`, roomIds: [] })) }, T.a);
  assert.equal(fifty.value.length, 50);
  const big = await call('PUT', '/api/me/settings/chatGroups', { value: Array.from({ length: 50 }, (_, i) => ({ id: `g${i}`, name: `그룹${i}`, roomIds: Array.from({ length: 500 }, (_, k) => i * 1000 + k + 1) })) }, T.a);
  assert.equal(big.status, 400); // 64KB 넘음
});

test('마지막에 쓴 것이 이김: updatedAt 이 늘 늦어지고, 읽으면 마지막 값. baseUpdatedAt 이 옛것이면 stale 표시', async () => {
  const first = await call('PUT', '/api/me/settings/favoritePeople', { value: [1] }, T.a);
  const second = await call('PUT', '/api/me/settings/favoritePeople', { value: [2], baseUpdatedAt: first.updatedAt }, T.a2);
  assert.ok(second.updatedAt > first.updatedAt);
  assert.equal(second.stale, false);
  const third = await call('PUT', '/api/me/settings/favoritePeople', { value: [3], baseUpdatedAt: first.updatedAt }, T.a); // 앞선 기기가 모르고 고침
  assert.equal(third.stale, true);
  assert.ok(third.updatedAt > second.updatedAt);
  const got = (await call('GET', '/api/me/settings', null, T.a2)).settings;
  assert.deepEqual(got.favoritePeople, { value: [3], updatedAt: third.updatedAt });
});

test('본인만: 다른 사람의 설정은 보이지도 바뀌지도 않음', async () => {
  await call('PUT', '/api/me/settings/favoritePeople', { value: [5] }, T.a);
  assert.deepEqual(Object.keys((await call('GET', '/api/me/settings', null, T.b)).settings), ['onboarding']); // 가입 때 적은 것뿐
  await call('PUT', '/api/me/settings/favoritePeople', { value: [9] }, T.b);
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.a)).settings.favoritePeople.value, [5]);
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.b)).settings.favoritePeople.value, [9]);
});

test('쓰면 같은 사람의 모든 연결에 settings.changed 가 가고, 다른 사람에게는 가지 않음', async () => {
  const [mine, other, stranger] = [await ws(T.a), await ws(T.a2), await ws(T.b)];
  const r = await call('PUT', '/api/me/settings/chatGroups', { value: [{ id: 'x', name: '팀', roomIds: [1] }] }, T.a);
  await wait(80);
  const changed = (s) => s.events.filter((e) => e.type === 'settings.changed');
  assert.deepEqual(changed(other), [{ type: 'settings.changed', key: 'chatGroups', value: [{ id: 'x', name: '팀', roomIds: [1] }], updatedAt: r.updatedAt }]);
  assert.equal(changed(mine).length, 1); // 쓴 기기도 받음(같은 updatedAt 이라 무시할 수 있음)
  assert.equal(changed(stranger).length, 0);
  assert.equal((await call('PUT', '/api/me/settings/nope', { value: 1 }, T.a)).status, 404);
  await wait(40);
  assert.equal(changed(other).length, 1); // 거절된 쓰기는 알리지 않음
  for (const s of [mine, other, stranger]) s.close();
});

test('쓰기 횟수 제한: 1분에 60번까지(rateLimit 를 켠 서버)', async () => {
  const limited = createRoomServer({ rateLimit: true, allowedDomain: 'example.com' });
  await new Promise((r) => limited.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${limited.server.address().port}`;
  try {
    // 가입·로그인은 서버를 따로 열어 검증하기 번거로우니, 인증 없이도 거절 순서를 보는 대신 같은 서버에 로그인해 쓴다.
    const c = appClient(async (method, path, body, token) => {
      const res = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, ...(await res.json()) };
    });
    await c('POST', '/api/signup', { email: 'z@example.com', name: '제로', password: 'password-test-1' });
    const token = (await c('POST', '/api/login', { email: 'z@example.com', password: 'password-test-1' })).token;
    let last;
    for (let i = 0; i < 61; i += 1) last = await c('PUT', '/api/me/settings/favoritePeople', { value: [i % 2] }, token);
    assert.equal(last.status, 429);
    assert.equal(last.error.code, 'too_fast');
  } finally { limited.close(); }
});

test('onboarding(처음 설정 진행): 정리해 저장하고 다른 기기에 알리며, 모양이 틀리면 400', async () => {
  assert.equal((await call('PUT', '/api/me/settings/onboarding', { value: 'done' }, T.b)).status, 400);
  assert.equal((await call('PUT', '/api/me/settings/onboarding', { value: [true] }, T.b)).status, 400);
  const ok = await call('PUT', '/api/me/settings/onboarding', { value: { v: 9, profile: true, look: 'x', done: true, at: '2026-12-06T01:02:03.000Z', extra: 1 } }, T.b);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.value, { v: 1, profile: true, look: false, done: true, at: '2026-12-06T01:02:03.000Z' });
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.b)).settings.onboarding.value, ok.value);
  // 본인만: 다른 사람의 값은 바뀌지 않음(가입 때 적은 그대로)
  assert.equal((await call('GET', '/api/me/settings', null, T.a)).settings.onboarding.value.done, false);
});
